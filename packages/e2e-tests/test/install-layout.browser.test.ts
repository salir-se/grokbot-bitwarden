import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";

import { createDockerChromiumRunner } from "../../../scripts/docker-chromium.ts";
import { buildSite, writeSite } from "../../../sites/gbb/build.ts";
import { GROK_CONNECTOR, STAGING_GROK_CONNECTOR } from "../../../sites/gbb/src/content.ts";
import { launchChromium } from "../../fill-executor/src/chromium-pipe.ts";

const root = resolve(import.meta.dir, "../../..");
const snapshots = join(import.meta.dir, "visual-baselines/install-layout");
const evidence = join(root, ".output/ui-review/install-layout");
const update = process.env.GBB_UPDATE_VISUALS === "1";
const deployed = process.env.GBB_VISUAL_BASE_URL;
const sourceSha = Bun.spawnSync(["git", "rev-parse", "HEAD"], {
  cwd: root,
  stdout: "pipe",
  stderr: "ignore",
})
  .stdout.toString()
  .trim();
const cases = [
  { name: "default-desktop", staging: false, width: 1280, height: 900 },
  { name: "staging-desktop", staging: true, width: 1280, height: 900 },
  { name: "default-mobile", staging: false, width: 390, height: 844 },
  { name: "staging-mobile", staging: true, width: 390, height: 844 },
];
let scratch: string;
let runner: Awaited<ReturnType<typeof createDockerChromiumRunner>> | undefined;
let browser: Awaited<ReturnType<typeof launchChromium>> | undefined;
const servers = new Map<boolean, ReturnType<typeof Bun.serve>>();

beforeAll(async () => {
  if (update && process.env.CI === "true")
    throw new Error("Visual baselines cannot be updated in CI");
  if (
    deployed &&
    (deployed !== "https://gbb.salir.one" || update || !/^[a-f0-9]{40}$/.test(sourceSha))
  )
    throw new Error(
      "Deployed visual check requires staging, commit provenance and read-only baselines",
    );
  runner = await createDockerChromiumRunner();
  scratch = await mkdtemp(join(runner.root, "gbb-install-layout-"));
  await mkdir(evidence, { recursive: true });
  if (!deployed)
    for (const staging of [false, true]) {
      const directory = join(scratch, staging ? "staging" : "default");
      await writeSite(await buildSite("a".repeat(40), { staging }), directory);
      servers.set(
        staging,
        Bun.serve({
          hostname: "127.0.0.1",
          port: 0,
          fetch(request) {
            const path = new URL(request.url).pathname;
            if (path === "/") return new Response(Bun.file(join(directory, "index.html")));
            if (path === "/install.js" || /^\/fonts\/[a-z0-9.-]+\.woff2$/.test(path))
              return new Response(Bun.file(join(directory, path.slice(1))));
            return new Response(null, { status: 404 });
          },
        }),
      );
    }
  const extension = join(scratch, "empty-extension");
  await mkdir(extension);
  await writeFile(
    join(extension, "manifest.json"),
    JSON.stringify({ manifest_version: 3, name: "Public layout fixture", version: "0.1.0" }),
  );
  browser = await launchChromium(extension, join(scratch, "profile"), runner.env.CHROMIUM_BIN);
  const fixture = await Bun.file(join(root, ".github/actions/setup-cft/action.yml")).text();
  const version = /chrome-for-testing-public\/([^/]+)\//.exec(fixture)?.[1];
  expect((await browser.call("Browser.getVersion")).product).toBe(`Chrome/${version}`);
}, 30000);

afterAll(async () => {
  try {
    await browser?.stop();
  } finally {
    try {
      await Promise.all([...servers.values()].map((server) => server.stop(true)));
    } finally {
      await runner?.stop();
    }
  }
}, 10000);

async function evaluate(sessionId: string, expression: string) {
  const result = await browser!.call(
    "Runtime.evaluate",
    { expression, awaitPromise: true, returnByValue: true },
    sessionId,
  );
  if (result.exceptionDetails) throw new Error("Layout browser evaluation failed");
  return result.result.value;
}

async function ready(sessionId: string) {
  const end = Date.now() + 5000;
  while (Date.now() < end) {
    if (
      await evaluate(
        sessionId,
        "document.readyState === 'complete' && !!document.querySelector('#grok-bot .copy button')",
      )
    ) {
      await evaluate(
        sessionId,
        "document.fonts.ready.then(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))))",
      );
      return;
    }
    await Bun.sleep(20);
  }
  throw new Error("Layout page did not become ready");
}

async function compareImage(sessionId: string, actual: string, expected: Uint8Array) {
  return evaluate(
    sessionId,
    `(async()=>{
    const decode=async(data)=>{const image=new Image();image.src='data:image/png;base64,'+data;await image.decode();const canvas=document.createElement('canvas');canvas.width=image.width;canvas.height=image.height;const context=canvas.getContext('2d');context.drawImage(image,0,0);return {width:image.width,height:image.height,pixels:context.getImageData(0,0,image.width,image.height).data};};
    const actual=await decode(${JSON.stringify(actual)}),expected=await decode(${JSON.stringify(Buffer.from(expected).toString("base64"))});
    if(actual.width!==expected.width||actual.height!==expected.height)return {sameSize:false,changedRatio:1};
    let changed=0;
    for(let i=0;i<actual.pixels.length;i+=4)if(Math.max(...[0,1,2,3].map(channel=>Math.abs(actual.pixels[i+channel]-expected.pixels[i+channel])))>32)changed++;
    return {sameSize:true,changedRatio:changed/(actual.width*actual.height)};
  })()`,
  );
}

for (const scenario of cases.filter((scenario) => !deployed || scenario.staging)) {
  test(`${scenario.name}: setup remains composed and matches its reviewed visual baseline`, async () => {
    // Given: the actual built page, pinned Chrome, bundled fonts and representative long setup instructions.
    const { targetId } = await browser!.call("Target.createTarget", { url: "about:blank" });
    const { sessionId } = await browser!.call("Target.attachToTarget", { targetId, flatten: true });
    try {
      await browser!.call("Target.activateTarget", { targetId });
      await browser!.call(
        "Emulation.setDeviceMetricsOverride",
        {
          width: scenario.width,
          height: scenario.height,
          deviceScaleFactor: 1,
          mobile: scenario.width < 640,
        },
        sessionId,
      );
      await browser!.call(
        "Emulation.setEmulatedMedia",
        { features: [{ name: "prefers-reduced-motion", value: "reduce" }] },
        sessionId,
      );
      await browser!.call(
        "Page.navigate",
        { url: deployed ?? servers.get(scenario.staging)!.url.href },
        sessionId,
      );
      await ready(sessionId);
      if (deployed)
        expect(
          await evaluate(
            sessionId,
            `document.querySelector('footer').textContent.includes(${JSON.stringify(sourceSha.slice(0, 8))})`,
          ),
        ).toBe(true);

      // When: Chrome lays out the full staging or default content at desktop or phone width.
      const layout = await evaluate(
        sessionId,
        `(()=>{
        const section=document.querySelector('#grok-bot'),intro=section.querySelector('.section-intro'),copy=section.querySelector('.copy'),preview=copy.querySelector('pre'),button=copy.querySelector('button');
        const rect=element=>{const r=element.getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height,right:r.right,bottom:r.bottom};};
        return {section:rect(section),intro:rect(intro),copy:rect(copy),preview:rect(preview),button:rect(button),pageWidth:document.documentElement.scrollWidth,previewScrolls:preview.scrollHeight>preview.clientHeight,previewMaxHeight:getComputedStyle(preview).maxHeight,keyboardPreview:preview.tabIndex===0,cli:Array.from(document.querySelector('#cli').children).slice(0,2).map(rect)};
      })()`,
      );

      // Then: copy controls stay compact, legible and aligned without horizontal overflow or a displaced extra row.
      expect(layout.pageWidth).toBeLessThanOrEqual(scenario.width);
      expect(layout.copy.height).toBeLessThan(600);
      expect(layout.preview.height).toBeLessThanOrEqual(Math.min(384, scenario.height / 2) + 1);
      expect(layout.previewScrolls).toBe(true);
      expect(layout.keyboardPreview).toBe(true);
      expect(layout.button.bottom).toBeLessThanOrEqual(layout.copy.bottom);
      if (scenario.width > 640) {
        expect(layout.copy.x).toBeGreaterThan(layout.intro.right);
        expect(layout.copy.width).toBeGreaterThan(layout.intro.width);
        expect(layout.copy.y - layout.intro.y).toBeLessThan(120);
        expect(Math.abs(layout.cli[0].y - layout.cli[1].y)).toBeLessThan(1);
      } else {
        expect(Math.abs(layout.copy.x - layout.intro.x)).toBeLessThan(1);
        expect(layout.copy.y).toBeGreaterThanOrEqual(layout.intro.bottom);
        expect(layout.cli[1].y).toBeGreaterThanOrEqual(layout.cli[0].bottom);
      }

      // And: the rendered setup surface is compared to a checked-in image, with small antialiasing tolerance.
      const screenshotOptions = {
        format: "png",
        captureBeyondViewport: true,
        clip: {
          x: 0,
          y: Math.floor(layout.section.y),
          width: scenario.width,
          height: Math.ceil(layout.section.height),
          scale: 1,
        },
      };
      const shot = await browser!.call("Page.captureScreenshot", screenshotOptions, sessionId);
      const png = Buffer.from(shot.data, "base64");
      await writeFile(join(evidence, `${scenario.name}.png`), png);
      const baselinePath = join(snapshots, `${scenario.name}.png`);
      const baseline = Bun.file(baselinePath);
      if (update) {
        await mkdir(snapshots, { recursive: true });
        await writeFile(baselinePath, png);
      } else {
        if (!(await baseline.exists()))
          throw new Error(
            `Missing ${scenario.name} visual baseline; review renders before GBB_UPDATE_VISUALS=1`,
          );
        const difference = await compareImage(
          sessionId,
          shot.data,
          new Uint8Array(await baseline.arrayBuffer()),
        );
        expect(difference.sameSize).toBe(true);
        expect(difference.changedRatio).toBeLessThan(0.005);
        if (scenario.name === "staging-desktop") {
          await evaluate(
            sessionId,
            "document.querySelector('#grok-bot .copy').style.transform='translateY(24px)';true",
          );
          const displaced = await browser!.call(
            "Page.captureScreenshot",
            screenshotOptions,
            sessionId,
          );
          const changed = await compareImage(
            sessionId,
            displaced.data,
            new Uint8Array(await baseline.arrayBuffer()),
          );
          expect(changed.sameSize).toBe(true);
          expect(changed.changedRatio).toBeGreaterThan(0.005);
          await evaluate(
            sessionId,
            "document.querySelector('#grok-bot .copy').style.transform='';true",
          );
        }
      }

      // And: scrolling is keyboard accessible and copying always includes the complete instructions.
      await evaluate(
        sessionId,
        "Object.defineProperty(navigator,'clipboard',{value:{writeText:async(text)=>{window.__copiedSetup=text}}});document.querySelector('#grok-bot .copy button').click();true",
      );
      const expected = scenario.staging ? STAGING_GROK_CONNECTOR : GROK_CONNECTOR;
      expect(
        await evaluate(sessionId, `window.__copiedSetup === ${JSON.stringify(expected)}`),
      ).toBe(true);
      await evaluate(sessionId, "document.querySelector('#grok-bot pre').focus();true");
      await browser!.call(
        "Input.dispatchKeyEvent",
        { type: "keyDown", key: "End", code: "End", windowsVirtualKeyCode: 35 },
        sessionId,
      );
      await browser!.call(
        "Input.dispatchKeyEvent",
        { type: "keyUp", key: "End", code: "End", windowsVirtualKeyCode: 35 },
        sessionId,
      );
      const scrollDeadline = Date.now() + 1000;
      while (
        Date.now() < scrollDeadline &&
        !(await evaluate(sessionId, "document.querySelector('#grok-bot pre').scrollTop > 0"))
      )
        await Bun.sleep(20);
      expect(
        await evaluate(sessionId, "document.querySelector('#grok-bot pre').scrollTop > 0"),
      ).toBe(true);
    } finally {
      await browser!.call("Target.closeTarget", { targetId });
    }
  }, 15000);
}
