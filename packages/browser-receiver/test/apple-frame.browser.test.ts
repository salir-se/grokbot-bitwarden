import { expect, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { buildProbe } from "../../../scripts/website-smoke.ts";
import { startHttpsLoginLab } from "../../login-lab/src/https-fixture.ts";
import { launchChromium } from "./chromium.ts";

test("Apple account discovery binds only a visible labelled identifier in the approved direct frame", async () => {
  // Given: two local HTTPS origins and an inactive password beside an accessible account step.
  const dir = await mkdtemp(join(tmpdir(), "gbb-apple-"));
  let writes = 0,
    unexpected = 0;
  const lab = await startHttpsLoginLab({
    providerPage(request) {
      const u = new URL(request.url);
      if (request.method !== "GET") unexpected++;
      const mode = u.pathname.slice(1);
      if (mode === "written" || mode === "unexpected") {
        if (mode === "written") writes++;
        else unexpected++;
        return new Response(null, { status: 204 });
      }
      const iframe =
        '<iframe style="border:0;width:580px;height:340px" src="https://other.example.test:' +
        u.port +
        "/" +
        mode +
        '"></iframe>';
      const input =
        '<div><span aria-hidden="true" id="hint">Email or Phone Number</span><input id="account-entry" required autocomplete="off" type="text" aria-labelledby="hint"></div>';
      const password =
        '<div aria-hidden="true"><input type="password" autocomplete="current-password"></div>';
      const form =
        mode === "conflict"
          ? input.replace("Email or Phone Number", "Recovery code")
          : mode === "duplicate"
            ? input + '<span id="hint">Username</span>'
            : mode === "ambiguous"
              ? input + input.replace("account-entry", "account-other")
              : mode === "foreign"
                ? '<input autocomplete="username"><input type="password">'
                : input + password;
      let body = form;
      if (u.hostname === "login.example.test" && mode !== "standalone") {
        body =
          mode === "nested"
            ? '<iframe src="/nest"></iframe>'
            : mode === "two"
              ? iframe + iframe
              : mode === "sandbox"
                ? iframe.replace("<iframe", '<iframe sandbox="allow-scripts allow-same-origin"')
                : iframe;
        body = '<div style="margin-left:40px;transform:translateX(-40px)">' + body + "</div>";
        if (mode === "covered") body += '<div style="position:fixed;inset:0"></div>';
      }
      if (mode === "visible") body = body.replaceAll('aria-hidden="true"', "");
      return new Response(
        `<!doctype html><link rel="icon" href="data:,">${body}
 <script>
 const field=document.querySelector('[type=text]');
 if(field&&location.pathname==="/changed")field.onfocus=()=>document.getElementById("hint").textContent="Search";
 document.addEventListener("input",e=>{if(e.target===field&&e.target.value.length===36)fetch("/written");else fetch("/unexpected")})
 </script>`,
        { headers: { "Content-Type": "text/html", "Cache-Control": "no-store" } },
      );
    },
  });
  let browser: Awaited<ReturnType<typeof launchChromium>> | undefined;
  try {
    const child = lab.origin.replace("login.", "other.");
    const extension = join(dir, "extension");
    await buildProbe(extension);
    // Substitute only the two exact origins in the disposable test build.
    for (const [name, file] of [
      ["worker.js", "fixtures/apple-worker.ts"],
      ["content.js", "../src/hosted-content.ts"],
    ] as const) {
      const result = await Bun.build({
        entrypoints: [join(import.meta.dir, file)],
        target: "browser",
        format: "iife",
      });
      expect(result.success).toBe(true);
      const source = (await result.outputs[0]!.text())
        .replaceAll("https://account.apple.com", lab.origin)
        .replaceAll("https://idmsa.apple.com", child)
        .replaceAll("background.js", "worker.js");
      await writeFile(join(extension, name), source);
    }
    const chrome = (browser = await launchChromium(extension, join(dir, "profile"), undefined, {
      hosts: ["login.example.test", "other.example.test"],
      spki: lab.spki,
    }));
    const { sessionId: worker } = await chrome.worker();
    const { targetId } = await chrome.call("Target.createTarget", { url: "about:blank" });
    await chrome.call("Target.activateTarget", { targetId });
    const { sessionId } = await chrome.call("Target.attachToTarget", { targetId, flatten: true });
    const read = async (expression: string) =>
      (await chrome.call("Runtime.evaluate", { expression, returnByValue: true }, sessionId)).result
        .value;
    const open = async (mode: string) => {
      await chrome.call("Page.navigate", { url: lab.origin + "/" + mode }, sessionId);
      for (let i = 0; i < 100; i++) {
        if (
          await read(`location.pathname==="/${mode}"&&document.readyState==="complete"`).catch(
            () => false,
          )
        )
          return;
        await Bun.sleep(25);
      }
      throw Error("LAB_LOAD_FAILED");
    };
    const ask = (kind: string) => chrome.dispatch(worker, kind);
    // When: the same field is checked directly and inside the trusted panel.
    await open("standalone");
    expect(await ask("discover")).toEqual({ target: lab.origin, chain: [lab.origin] });
    await open("approved");
    const expected = { target: child, chain: [lab.origin, child] };
    expect(await ask("prepare")).toEqual(expected);
    // Then: no writes before approval, and exactly one after it.
    expect(writes).toBe(0);
    expect(await ask("fill")).toBe("username");
    for (let i = 0; i < 40 && !writes; i++) await Bun.sleep(25);
    expect(writes).toBe(1);
    // And: ambiguous, hidden, sandboxed or unrelated fields receive no handles.
    for (const mode of [
      "covered",
      "conflict",
      "duplicate",
      "ambiguous",
      "foreign",
      "nested",
      "two",
      "sandbox",
      "visible",
    ]) {
      await open(mode);
      expect(await ask("discover"), mode).toBe("none");
    }
    // And: changed labels, overlays and replaced documents invalidate prepared input.
    for (const mode of ["changed", "overlay", "replaced", "moved"]) {
      await open(mode);
      expect(await ask("prepare")).toEqual(expected);
      if (mode === "moved") await read('document.querySelector("iframe").style.marginTop="10px"');
      if (mode === "overlay")
        await read(
          'document.body.insertAdjacentHTML("beforeend",\'<div style="position:fixed;inset:0"></div>\')',
        );
      if (mode === "replaced") {
        await read('document.querySelector("iframe").src="/replacement"');
        await Bun.sleep(120);
      }
      expect(await ask("fill"), mode).toBe("refused");
    }
    expect(writes).toBe(1);
    expect(unexpected).toBe(0);
  } finally {
    await browser?.stop();
    await lab.stop();
    await rm(dir, { recursive: true, force: true });
  }
}, 30000);
