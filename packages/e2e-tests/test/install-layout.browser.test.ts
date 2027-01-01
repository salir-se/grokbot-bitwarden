import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";

import { createDockerChromiumRunner } from "../../../scripts/docker-chromium.ts";
import { buildSite, writeSite } from "../../../sites/gbb/build.ts";
import { GROK_CONNECTOR, stagingGrokConnector } from "../../../sites/gbb/src/content.ts";
import { launchChromium } from "../../fill-executor/src/chromium-pipe.ts";
import { appendLoginChooser } from "../../mcp-plugin/pairing-app/login-chooser.ts";
import { notificationAsset } from "../../mcp-plugin/src/notification-assets.ts";
import { accessPage, pairingAsset } from "../../mcp-plugin/src/pairing-page.ts";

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
let accessServer: ReturnType<typeof Bun.serve> | undefined;
let runner: Awaited<ReturnType<typeof createDockerChromiumRunner>> | undefined;
let browser: Awaited<ReturnType<typeof launchChromium>> | undefined;
const CHROME_START_DEADLINE_MS = 20000;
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
            if (staging && ["/setup", "/compatibility/aws"].includes(path))
              return new Response(Bun.file(join(directory, path.slice(1) + ".html")));
            if (path === "/compatibility")
              return new Response(Bun.file(join(directory, "compatibility.html")));
            if (path === "/compatibility.js")
              return new Response(Bun.file(join(directory, "compatibility.js")));
            if (path === "/") return new Response(Bun.file(join(directory, "index.html")));
            if (
              path === "/gbb-icon.svg" ||
              path === "/brand.png" ||
              path === "/brand-256.webp" ||
              path === "/favicon.ico" ||
              path === "/install.js" ||
              path === "/carousel.js" ||
              path === "/four-characters-preview.webp" ||
              path === "/invoice-preview.webp" ||
              /^\/fonts\/[a-z0-9.-]+\.woff2$/.test(path)
            )
              return new Response(Bun.file(join(directory, path.slice(1))));
            return new Response(null, { status: 404 });
          },
        }),
      );
    }
  if (!deployed)
    accessServer = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch(request) {
        const path = new URL(request.url).pathname;
        if (path === "/pair/visual") return accessPage();
        // This is a deterministic render fixture, not an authenticated source or transport journey.
        if (path === "/pair/app.js")
          return new Response("", { headers: { "content-type": "text/javascript" } });
        if (path === "/pair/visual-qr.svg")
          return new Response(
            '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 25 25"><rect width="25" height="25" fill="white"/><path fill="black" d="M1 1h7v7H1zm16 0h7v7h-7zM1 17h7v7H1zM10 1h3v3h-3zm1 5h4v4h-4zM1 10h4v4H1zm6 0h3v5H7zm6 2h3v3h-3zm5-2h6v4h-6zM10 17h4v7h-4zm7 0h3v3h-3zm4 4h3v3h-3z"/><path fill="white" d="M2 2h5v5H2zm16 0h5v5h-5zM2 18h5v5H2z"/><path fill="black" d="M3 3h3v3H3zm16 0h3v3h-3zM3 19h3v3H3z"/></svg>',
            { headers: { "content-type": "image/svg+xml" } },
          );
        return pairingAsset(path) ?? notificationAsset(path) ?? new Response(null, { status: 404 });
      },
    });
  const extension = join(scratch, "empty-extension");
  await mkdir(extension);
  await writeFile(
    join(extension, "manifest.json"),
    JSON.stringify({ manifest_version: 3, name: "Public layout fixture", version: "0.1.0" }),
  );
  browser = await launchChromium(extension, join(scratch, "profile"), runner.env.CHROMIUM_BIN);
  const fixture = await Bun.file(join(root, ".github/actions/setup-cft/action.yml")).text();
  const version = /chrome-for-testing-public\/([^/]+)\//.exec(fixture)?.[1];
  // launchChromium returns at spawn; a cold start under a loaded lane can outlast the 5 s command default.
  const startup = await browser.call("Browser.getVersion", {}, undefined, CHROME_START_DEADLINE_MS);
  expect(startup.product).toBe(`Chrome/${version}`);
}, 30000);

afterAll(async () => {
  try {
    await browser?.stop();
  } finally {
    try {
      await Promise.all(
        [...servers.values(), ...(accessServer ? [accessServer] : [])].map((server) =>
          server.stop(true),
        ),
      );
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
    const decode=async(data)=>{const image=await createImageBitmap(new Blob([Uint8Array.from(atob(data),c=>c.charCodeAt(0))],{type:'image/png'}));const canvas=document.createElement('canvas');canvas.width=image.width;canvas.height=image.height;const context=canvas.getContext('2d');context.drawImage(image,0,0);const decoded={width:image.width,height:image.height,pixels:context.getImageData(0,0,image.width,image.height).data};image.close();return decoded;};
    const actual=await decode(${JSON.stringify(actual)}),expected=await decode(${JSON.stringify(Buffer.from(expected).toString("base64"))});
    if(actual.width!==expected.width||actual.height!==expected.height)return {sameSize:false,changedRatio:1};
    let changed=0;
    for(let i=0;i<actual.pixels.length;i+=4)if(Math.max(...[0,1,2,3].map(channel=>Math.abs(actual.pixels[i+channel]-expected.pixels[i+channel])))>32)changed++;
    return {sameSize:true,changedRatio:changed/(actual.width*actual.height)};
  })()`,
  );
}

async function snapshot(sessionId: string, name: string, options: object) {
  const shot = await browser!.call("Page.captureScreenshot", options, sessionId);
  const png = Buffer.from(shot.data, "base64");
  await writeFile(join(evidence, `${name}.png`), png);
  return { data: shot.data as string, png, name };
}

async function checkSnapshot(
  sessionId: string,
  shot: { data: string; png: Uint8Array; name: string },
) {
  const path = join(snapshots, `${shot.name}.png`);
  if (update) {
    await mkdir(snapshots, { recursive: true });
    await writeFile(path, shot.png);
    return;
  }
  const baseline = Bun.file(path);
  if (!(await baseline.exists()))
    throw new Error(
      `Missing ${shot.name} visual baseline; inspect the actual render before updating`,
    );
  const difference = await compareImage(
    sessionId,
    shot.data,
    new Uint8Array(await baseline.arrayBuffer()),
  );
  expect(difference.sameSize).toBe(true);
  expect(difference.changedRatio).toBeLessThan(0.005);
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
      // Then: speech controls can address the wordmark using exactly its visible text.
      const { root: document } = await browser!.call("DOM.getDocument", {}, sessionId);
      const { nodeId } = await browser!.call(
        "DOM.querySelector",
        { nodeId: document.nodeId, selector: "a.wordmark" },
        sessionId,
      );
      const { nodes: accessible } = await browser!.call(
        "Accessibility.getPartialAXTree",
        { nodeId },
        sessionId,
      );
      expect(accessible.find((node: any) => node.role?.value === "link")?.name?.value).toBe(
        "Grok Bot / Bitwarden",
      );

      // And: the small hero labels remain readable against the actual blue surface.
      const contrast = await evaluate(
        sessionId,
        `(()=>{
        const luminance=color=>color.match(/[\\d.]+/g).slice(0,3).map(Number).map(v=>{v/=255;return v<=.04045?v/12.92:((v+.055)/1.055)**2.4}).reduce((sum,v,i)=>sum+v*[.2126,.7152,.0722][i],0);
        const background=luminance(getComputedStyle(document.querySelector('.connection-welcome')).backgroundColor);
        return Array.from(document.querySelectorAll('.hero .eyebrow,.route-end>span:last-child,.route-link>span')).map(node=>{const foreground=luminance(getComputedStyle(node).color);return (Math.max(foreground,background)+.05)/(Math.min(foreground,background)+.05)});
      })()`,
      );
      expect(contrast.length).toBe(4);
      expect(contrast.every((ratio: number) => ratio >= 4.5)).toBe(true);

      if (deployed)
        expect(
          await evaluate(
            sessionId,
            `document.querySelector('footer').textContent.includes(${JSON.stringify(sourceSha.slice(0, 8))})`,
          ),
        ).toBe(true);

      // When: Chrome lays out the full staging or default content at desktop or phone width.
      const hero = await evaluate(
        sessionId,
        `(()=>{const hero=document.querySelector('.hero'),r=hero.getBoundingClientRect();return {bottom:r.bottom,brand:!!document.querySelector('.masthead img[src="/gbb-icon.svg"]'),diagram:hero.querySelectorAll('image[href="/brand-256.webp"]').length};})()`,
      );
      const heroShot = await snapshot(sessionId, `${scenario.name}-hero`, {
        format: "png",
        captureBeyondViewport: true,
        clip: { x: 0, y: 0, width: scenario.width, height: Math.ceil(hero.bottom), scale: 1 },
      });
      const layout = await evaluate(
        sessionId,
        `(()=>{
        const section=document.querySelector('#grok-bot'),intro=section.querySelector('.section-intro'),copy=section.querySelector('.copy'),preview=copy.querySelector('pre'),button=copy.querySelector('button');
        const rect=element=>{const r=element.getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height,right:r.right,bottom:r.bottom};};
        return {section:rect(section),intro:rect(intro),copy:rect(copy),preview:rect(preview),button:rect(button),pageWidth:document.documentElement.scrollWidth,previewScrolls:preview.scrollHeight>preview.clientHeight,previewMaxHeight:getComputedStyle(preview).maxHeight,keyboardPreview:preview.tabIndex===0,cli:Array.from(document.querySelector('#cli').children).slice(0,2).map(rect)};
      })()`,
      );

      // Then: copy controls stay compact, legible and aligned without horizontal overflow or a displaced extra row.
      expect(hero.brand).toBe(true);
      expect(hero.diagram).toBeGreaterThan(0);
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

      await checkSnapshot(sessionId, heroShot);

      // And: scrolling is keyboard accessible and copying always includes the complete instructions.
      await evaluate(
        sessionId,
        "Object.defineProperty(navigator,'clipboard',{value:{writeText:async(text)=>{window.__copiedSetup=text}}});document.querySelector('#grok-bot .copy button').click();true",
      );
      const expected = scenario.staging
        ? stagingGrokConnector(deployed ? sourceSha : "a".repeat(40))
        : GROK_CONNECTOR;
      expect(
        await evaluate(sessionId, `window.__copiedSetup === ${JSON.stringify(expected)}`),
      ).toBe(true);
      // And: clipboard refusal has visible feedback and returns focus to the copyable text.
      await evaluate(
        sessionId,
        "Object.assign(navigator.clipboard,{writeText:async()=>{throw new Error('denied')}});document.querySelector('#cli .copy button').click();true",
      );
      expect(
        await evaluate(
          sessionId,
          "document.querySelector('#cli .copy button').textContent.includes('Copy failed')",
        ),
      ).toBe(true);
      expect(
        await evaluate(sessionId, "document.activeElement === document.querySelector('#cli pre')"),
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

      // Given: a visitor with reduced motion follows the demo link without loading YouTube.
      await browser!.call("Network.enable", {}, sessionId);
      await browser!.call("Network.setBlockedURLs", { urls: ["*youtube*"] }, sessionId);
      await evaluate(
        sessionId,
        "document.querySelector('.demo-link').click(); document.querySelector('#demo').scrollIntoView({behavior: 'instant'})",
      );
      const demoDeadline = Date.now() + 4000;
      while (
        Date.now() < demoDeadline &&
        !(await evaluate(
          sessionId,
          "document.querySelector('#demo .demo-count').textContent === '1 / 2'",
        ))
      )
        await Bun.sleep(50);
      expect(
        await evaluate(
          sessionId,
          `!!document.querySelector('#demo [aria-label="Start slideshow"]') && !document.querySelector('iframe')`,
        ),
      ).toBe(true);

      // When: they navigate between the slides and play each preview, with external requests blocked.
      for (const id of ["_19ALsM28sg", "sGkMVsOgnBw"]) {
        const result = await evaluate(
          sessionId,
          `(async () => {
          const preview = document.querySelector('#demo article:not([inert]) a.demo-player');
          await preview.querySelector('img').decode();
          preview.click();
          const frame = document.querySelector('iframe.demo-player');
          return [frame.src, frame.referrerPolicy];
        })()`,
        );

        // Then: each poster opens its own player, and switching removes the previous player.
        expect(result).toEqual([
          `https://www.youtube-nocookie.com/embed/${id}?autoplay=1&playsinline=1`,
          "origin",
        ]);
        expect(
          await evaluate(
            sessionId,
            `document.querySelector('#demo [data-slot="carousel-next"]').click(); !document.querySelector('iframe')`,
          ),
        ).toBe(true);
      }
    } finally {
      await browser!.call("Target.closeTarget", { targetId });
    }
  }, 15000);
}

for (const scenario of cases.filter((entry) => !entry.staging && !deployed)) {
  test(`access-${scenario.width > 640 ? "desktop" : "mobile"}: actual access markup keeps the synthetic pending decision first`, async () => {
    // Given: actual access HTML, styles, CSP and brand assets with no authentication or vault runtime.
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
        { url: new URL("/pair/visual", accessServer!.url).href },
        sessionId,
      );
      const deadline = Date.now() + 5000;
      while (
        !(await evaluate(
          sessionId,
          "document.readyState==='complete' && !!document.querySelector('#hosted-fill-list')",
        ))
      ) {
        if (Date.now() >= deadline) throw new Error("Access render did not become ready");
        await Bun.sleep(20);
      }
      await evaluate(sessionId, "document.fonts.ready");

      // When: bounded synthetic owner-only metadata is shown; no socket, real account, code or release is involved.
      await evaluate(
        sessionId,
        `(()=>{
        const q=s=>document.querySelector(s);
        q('#connection').textContent='Connected';q('#hosted-owner').hidden=false;
        q('#hosted-owner-status').textContent='Browser connected. Every fill needs your approval on this device.';
        q('#unlock-heading').textContent='Bitwarden connected';q('#unlock-form').hidden=true;
        q('#unlock-status').textContent='';q('#disconnect').hidden=false;q('#session').hidden=false;
        q('#binding').textContent='Bitwarden connected on this device';
        if(q('#vault-custody'))q('#vault-custody').hidden=true;
        q('#requests').hidden=true;q('#approvals').hidden=false;
        q('#download-access-log').disabled=false;q('#access-log-status').textContent='History survives refresh and Disconnect in this tab. Download it before closing the tab.';
        q('#notification-panel').hidden=false;q('#notification-button').textContent='Retry notification setup';q('#notification-status').textContent='Notification settings could not be reached. Try again.';
        const row=document.createElement('li');row.id='hosted-request-r.'+'v'.repeat(22);row.tabIndex=-1;
        const add=(tag,text)=>{const node=document.createElement(tag);node.textContent=text;row.appendChild(node);return node;};
        add('h3','https://login.example.com');add('p','Requested fields: username, password, TOTP code');
        add('p','Sign in to Example');add('p','Choose a login, then allow this fill.');
        (${appendLoginChooser.toString()})(row,['Example (owner@example.invalid)','Example (other@example.invalid)'],'0');
        const allow=add('button','Allow fill');allow.type='button';const deny=add('button','Deny');deny.type='button';deny.className='secondary';q('#hosted-fill-list').replaceChildren(row);
        q('#handoff-panel').open=true;q('#handoff').src='/pair/visual-qr.svg';q('#handoff').alt='Synthetic invitation illustration';q('#handoff').hidden=false;
        q('#handoff-countdown').textContent='24s';q('#handoff-progress').setAttribute('stroke-dashoffset','20');q('#copy-invitation').disabled=false;
        if(q('.build-stamp'))q('.build-stamp').textContent='v0.1.0 · visual fixture';
        return new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
      })()`,
      );
      await evaluate(sessionId, "Promise.all(Array.from(document.images,image=>image.decode()))");
      const layout = await evaluate(
        sessionId,
        `(()=>{
        const q=s=>document.querySelector(s),rect=s=>{const r=q(s).getBoundingClientRect();return {x:r.x,y:r.y,right:r.right,bottom:r.bottom,width:r.width,height:r.height};};
        return {width:document.documentElement.scrollWidth,height:document.documentElement.scrollHeight,brand:!!q('.masthead img[src="/pair/icon.svg"]'),request:rect('#hosted-owner'),account:rect('#unlock'),invitation:rect('#handoff-panel'),notifications:rect('#notification-panel'),allow:rect('#hosted-fill-list li > button'),deny:rect('#hosted-fill-list button.secondary'),chooser:rect('#hosted-fill-list .login-picker button'),export:rect('#download-access-log'),log:rect('#access-log'),exportEnabled:!q('#download-access-log').disabled,accessSettingsOpen:q('#access-settings').open,formHidden:q('#unlock-form').hidden,disconnectVisible:!q('#disconnect').hidden};
      })()`,
      );
      const name = `access-${scenario.width > 640 ? "desktop" : "mobile"}`;
      const shot = await snapshot(sessionId, name, {
        format: "png",
        captureBeyondViewport: true,
        clip: { x: 0, y: 0, width: scenario.width, height: layout.height, scale: 1 },
      });

      // Then: branding is present, the pending action precedes account controls, and touch targets stay usable.
      expect(layout.brand).toBe(true);
      expect(layout.width).toBeLessThanOrEqual(scenario.width);
      expect(layout.formHidden && layout.disconnectVisible).toBe(true);
      expect(layout.accessSettingsOpen).toBe(true);
      expect(layout.request.bottom).toBeLessThanOrEqual(layout.account.y);
      expect(layout.allow.height).toBeGreaterThanOrEqual(44);
      expect(layout.deny.height).toBeGreaterThanOrEqual(44);
      expect(layout.chooser.width).toBeLessThanOrEqual(layout.request.width);
      expect(layout.exportEnabled).toBe(true);
      expect(layout.export.height).toBeGreaterThanOrEqual(44);
      expect(layout.export.right).toBeLessThanOrEqual(layout.log.right);
      expect(layout.notifications.y).toBeGreaterThanOrEqual(layout.invitation.bottom);
      if (scenario.width > 640) {
        expect(Math.abs(layout.notifications.x - layout.invitation.x)).toBeLessThan(1);
        expect(layout.invitation.x).toBeGreaterThanOrEqual(layout.request.right);
        expect(Math.abs(layout.invitation.y - layout.request.y)).toBeLessThan(1);
      } else {
        expect(layout.invitation.y).toBeGreaterThanOrEqual(layout.account.bottom);
        expect(layout.allow.bottom).toBeLessThanOrEqual(scenario.height);
      }

      // And: keyboard search stays inside the dropdown and a single result still needs a choice.
      expect(
        await evaluate(
          sessionId,
          `(()=>{
        const picker=document.querySelector('.login-picker'), trigger=picker.querySelector('button');
        const search=picker.querySelector('[role=combobox]');
        const key=key=>search.dispatchEvent(new KeyboardEvent('keydown',{key,bubbles:true,cancelable:true}));
        if(search.getClientRects().length) return false;
        trigger.click();
        if(document.activeElement!==search || !search.getClientRects().length) return false;
        const rows=()=>Array.from(picker.querySelectorAll('[role=option]'));
        const labels=rows().map(row=>row.textContent);
        const filter=value=>{search.value=value;search.dispatchEvent(new Event('input'));};
        filter('eXamPle');
        if(rows().length!==2 || !rows().every((row,i)=>row.textContent===labels[i] &&
          Array.from(row.querySelectorAll('mark'),mark=>mark.textContent).join('|')==='Example|example')) return false;
        filter('.');
        if(!rows().every(row=>row.querySelector('mark')?.textContent==='.')) return false;
        filter('');
        if(picker.querySelector('mark')) return false;
        filter('Other');
        key('Enter');
        if(trigger.value!=='' || picker.querySelectorAll('[role=option]').length!==1) return false;
        key('ArrowDown');key('Enter');
        if(trigger.value!=='1' || document.activeElement!==trigger || search.getClientRects().length) return false;
        trigger.click();key('Escape');
        return !search.getClientRects().length && trigger.value==='1' && document.activeElement===trigger;
      })()`,
        ),
      ).toBe(true);

      // And: reviewed pixels protect this render-only scenario; separate journeys qualify real approval and delivery.
      await checkSnapshot(sessionId, shot);
    } finally {
      await browser!.call("Target.closeTarget", { targetId });
    }
  }, 15000);
}

for (const { width, height, name } of cases.filter((entry) => entry.staging)) {
  test(
    name + " public guides remain readable on a direct visit",
    async () => {
      // Given: a reader arriving directly from a search result
      const { targetId } = await browser!.call("Target.createTarget", { url: "about:blank" });
      const { sessionId } = await browser!.call("Target.attachToTarget", {
        targetId,
        flatten: true,
      });
      try {
        await browser!.call(
          "Emulation.setDeviceMetricsOverride",
          { width, height, deviceScaleFactor: 1, mobile: width < 640 },
          sessionId,
        );
        for (const path of ["/setup", "/compatibility/aws"]) {
          // When: the reader opens a setup guide or an individual compatibility report
          const url = new URL(path, deployed ?? servers.get(true)!.url.href).href;
          await browser!.call("Page.navigate", { url }, sessionId);
          const deadline = Date.now() + 6000;
          while (Date.now() < deadline) {
            if (
              await evaluate(
                sessionId,
                `location.href===${JSON.stringify(url)} && document.readyState==='complete' && !!document.querySelector('article')`,
              ).catch(() => false)
            )
              break;
            await Bun.sleep(50);
          }
          // Then: the article is visible and the page fits the viewport
          expect(await evaluate(sessionId, "location.href")).toBe(url);
          expect(
            await evaluate(
              sessionId,
              "document.fonts.ready.then(()=>document.querySelector('article')?.offsetWidth>0 && document.documentElement.scrollWidth<=innerWidth)",
            ),
          ).toBe(true);
          // And: the reader can get back to the installation instructions
          expect(await evaluate(sessionId, "document.querySelector('nav a')?.pathname")).toBe("/");
        }
      } finally {
        await browser!.call("Target.closeTarget", { targetId });
      }
    },
    20000,
  );
}

if (!deployed)
  for (const { width, height, staging, name } of cases.filter(
    (item) => item.staging === item.width < 640,
  )) {
    test(`${name} compatibility search and disclosure work without sending a query`, async () => {
      // Given: a visitor follows the install page link in a real desktop or mobile browser.
      const { targetId } = await browser!.call("Target.createTarget", { url: "about:blank" });
      const { sessionId } = await browser!.call("Target.attachToTarget", {
        targetId,
        flatten: true,
      });
      try {
        await browser!.call("Target.activateTarget", { targetId });
        await browser!.call(
          "Emulation.setDeviceMetricsOverride",
          { width, height, deviceScaleFactor: 1, mobile: width < 640 },
          sessionId,
        );
        await browser!.call("Page.navigate", { url: servers.get(staging)!.url.href }, sessionId);
        await ready(sessionId);
        expect(
          await evaluate(
            sessionId,
            `(()=>{const a=document.querySelector('.compatibility-link'); const r=a.getBoundingClientRect();return r.width>0&&r.right<=innerWidth})()`,
          ),
        ).toBe(true);
        await evaluate(sessionId, "document.querySelector('.compatibility-link').click();true");
        const deadline = Date.now() + 6000;
        while (Date.now() < deadline) {
          if (
            await evaluate(
              sessionId,
              "document.readyState==='complete' && document.querySelector('#filters')?.hidden===false",
            ).catch(() => false)
          )
            break;
          await Bun.sleep(50);
        }
        expect(await evaluate(sessionId, "location.pathname")).toBe("/compatibility");
        await evaluate(sessionId, "document.fonts.ready.then(()=>true)");
        await snapshot(sessionId, `compatibility-${name}`, { format: "png" });
        expect(
          await evaluate(
            sessionId,
            "document.documentElement.scrollWidth <= document.documentElement.clientWidth",
          ),
        ).toBe(true);
        // When: they look up a domain, open its details and narrow the result by status.
        const result = await evaluate(
          sessionId,
          `(()=>{
        const search=document.querySelector('input'), list=()=>Array.from(document.querySelectorAll('details:not([hidden])'));
        const lookup=q=>{search.value=q;search.dispatchEvent(new Event('input'))};
        const before=performance.getEntriesByType('resource').length;
        lookup('HTTP 403');
        const denials=list().filter(row=>['human','refused'].includes(row.dataset.state)).length;
        lookup('standard browser');
        const standard=list().filter(row=>row.dataset.state==='selectable').length;
        lookup('company domain');
        const organization=list().map(r=>r.querySelector('summary strong').textContent).sort();
        lookup('Background requests');
        const comparison=list().map(r=>r.querySelector('summary strong').textContent).sort();
        lookup('cooKie setup');
        const preparation=list().map(r=>r.querySelector('summary strong').textContent).sort();
        lookup('  GITHUB.COM ');
        const count=list().length;
        const row=list()[0];
        row.querySelector('summary').click();
        const open=row.open;
        const entry=row.querySelector('summary a');
        const link=entry?.href==='https://github.com/login' && entry.target==='_blank' && entry.relList.contains("noreferrer") && entry.getBoundingClientRect().width>0;
        const fits=document.documentElement.scrollWidth<=document.documentElement.clientWidth;
        document.querySelector('[data-filter='+ (row.dataset.state==='human'?'selectable':'human') +']').click();
        const empty=!document.getElementById('no-results').hidden && !list().length;
        document.getElementById('clear-filters').click();
        return {denials,standard,organization,comparison,preparation,count,open,link,fits,empty,reset:search.value==='' && document.activeElement===search && list().length===document.querySelectorAll('details').length,local:location.search===''&&performance.getEntriesByType('resource').length===before};
      })()`,
        );
        // Then: the matching page is readable, an empty view is recoverable and no request carried their search.
        expect(result).toEqual({
          // Earlier refusals are resolved by reviewed ordinary-browser comparisons.
          denials: 3,
          standard: 13,
          organization: ["Okta Developer", "OneLogin"],
          comparison: ["Fastmail", "JetBrains"],
          preparation: ["Aiven", "DigitalOcean", "Facebook", "Heroku", "Red Hat", "Stripe", "Zoom"],
          count: 1,
          open: true,
          link: true,
          fits: true,
          empty: true,
          reset: true,
          local: true,
        });
      } finally {
        await browser!.call("Target.closeTarget", { targetId });
      }
    }, 30000);
  }
