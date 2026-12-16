import { expect, test } from "bun:test";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { startHttpsLoginLab } from "../../login-lab/src/https-fixture.ts";
import { buildHostedReceiver } from "../build-hosted.ts";
import { launchChromium } from "./chromium.ts";

async function until<T>(check: () => Promise<T | undefined>): Promise<T> {
  const end = Date.now() + 5000;
  do {
    const value = await check();
    if (value !== undefined) return value;
    await Bun.sleep(30);
  } while (Date.now() < end);
  throw Error("Preview did not become ready");
}

test("only the owner's action popup highlights live fields and explains each block locally", async () => {
  // Given: an unpaired receiver, a disposable HTTPS page and a mix of login and unrelated controls.
  const scratch = await mkdtemp(join(tmpdir(), "gbb-preview-"));
  const lab = await startHttpsLoginLab();
  let browser: Awaited<ReturnType<typeof launchChromium>> | undefined;
  try {
    const extension = await buildHostedReceiver(join(scratch, "extension"), {
      sourceSha: "a".repeat(40),
    });
    const profile = join(scratch, "profile");
    await mkdir(profile);
    browser = await launchChromium(extension, profile, undefined, {
      hosts: ["login.example.test"],
      spki: lab.spki,
    });
    const attach = async (targetId: string) =>
      (await browser!.call("Target.attachToTarget", { targetId, flatten: true })).sessionId;
    const evaluate = async (session: string, expression: string) => {
      const result = await browser!.call(
        "Runtime.evaluate",
        { expression, returnByValue: true, awaitPromise: true },
        session,
      );
      if (result.exceptionDetails) throw Error("Preview browser action failed");
      return result.result.value;
    };
    const { targetId } = await browser.call("Target.createTarget", {
      url: lab.origin + "/standard",
    });
    const tab = await attach(targetId);
    await browser.call("Target.activateTarget", { targetId });
    await until(
      async () =>
        (await evaluate(tab, "location.protocol==='https:' && document.readyState==='complete'")) ||
        undefined,
    );
    await evaluate(
      tab,
      `(()=>{
      document.body.innerHTML='<form method="post"><input autocomplete="username" value="private-fixture"><input type="hidden" name="password"></form><form><input type="password"></form><form method="post"><input autocomplete="one-time-code"><button formmethod="get">Other</button></form><input name="search">';
      window.effects=0;
      for(const event of ['input','change','submit']) document.addEventListener(event,()=>window.effects++);
      window.postMessage('gbb-preview-show','*');
    })()`,
    );
    const worker = await until(async () => {
      const { targetInfos } = await browser!.call("Target.getTargets");
      for (const t of targetInfos) {
        if (
          t.type !== "service_worker" ||
          !t.url.startsWith("chrome-extension://") ||
          !t.url.endsWith("/background.js")
        )
          continue;
        // Chrome may list the worker before its extension APIs are initialized.
        const sessionId = await attach(t.targetId);
        if (
          (await evaluate(sessionId, "globalThis.chrome?.runtime?.getManifest?.()?.name")) ===
          "Grok Bot Bitwarden Receiver"
        )
          return { sessionId, url: new URL("popup.html", t.url).href };
        await browser!.call("Target.detachFromTarget", { sessionId });
      }
      return undefined;
    });
    const marker = "document.querySelector('[data-gbb-field-preview]')";
    expect(await evaluate(tab, "!!" + marker)).toBe(false);

    // When: the owner opens the real action popup and asks to see identified fields.
    await evaluate(worker.sessionId, "chrome.action.openPopup().then(()=>true)");
    const popup = await until(async () => {
      const { targetInfos } = await browser!.call("Target.getTargets");
      const item = targetInfos.find((t: any) => t.url === worker.url);
      return item ? await attach(item.targetId) : undefined;
    });
    await until(
      async () =>
        (await evaluate(popup, "!!document.getElementById('installed-build')?.textContent").catch(
          () => false,
        )) || undefined,
    );
    expect(await evaluate(popup, "!!document.getElementById('preview-fields')")).toBe(true);
    // And: a synthetic button event cannot request a preview.
    await evaluate(popup, "document.getElementById('preview-fields').click()");
    expect(await evaluate(tab, "!!" + marker)).toBe(false);
    const click = async (id = "preview-fields") => {
      const point = await evaluate(
        popup,
        `(()=>{const b=document.getElementById('${id}');b.scrollIntoView({block:'center'});const r=b.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()`,
      );
      for (const type of ["mousePressed", "mouseReleased"])
        await browser!.call(
          "Input.dispatchMouseEvent",
          { type, ...point, button: "left", clickCount: 1 },
          popup,
        );
    };
    await click();
    const status = await until(
      async () =>
        await evaluate(popup, "document.querySelector('#preview-status').innerText || undefined"),
    );

    // Then: only recognized roles and fixed reasons appear. A blocked field never gains permission.
    expect(status).toContain("Username · Selectable");
    expect(status).toContain("Password · Form lacks POST");
    expect(status).toContain("One-time code · Submission override");
    expect(status).not.toContain("private-fixture");
    expect(
      await evaluate(
        tab,
        `(()=>{const m=${marker};return !!m && !m.shadowRoot && getComputedStyle(m).pointerEvents==='none' && m.inert && !m.textContent && !window.effects && document.querySelector('input').value==='private-fixture'})()`,
      ),
    ).toBe(true);

    // And: hiding, changing the page and dismissing the overlay leave the login untouched.
    await click("preview-hide");
    await until(async () => (await evaluate(tab, "!" + marker)) || undefined);
    for (const action of [
      "document.querySelector('input').type='hidden'",
      "window.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'}))",
    ]) {
      await click();
      await until(async () => (await evaluate(tab, "!!" + marker)) || undefined);
      await evaluate(tab, action);
      await until(async () => (await evaluate(tab, "!" + marker)) || undefined);
    }
    // And: an inaccessible field gets a reason in the popup but no misleading on-page outline.
    await evaluate(
      tab,
      `document.body.innerHTML='<form method="post" aria-hidden="true"><input autocomplete="username"></form>'`,
    );
    await click();
    await until(
      async () =>
        (await evaluate(
          popup,
          "document.querySelector('#preview-status').innerText.includes('Hidden from accessibility tools')",
        )) || undefined,
    );
    expect(await evaluate(tab, "!!" + marker)).toBe(false);

    // And: a fresh preview disappears at the deadline even when the owner does nothing.
    await evaluate(tab, "document.querySelector('form').removeAttribute('aria-hidden')");
    await click();
    await until(async () => (await evaluate(tab, "!!" + marker)) || undefined);
    await browser.call("Emulation.setVirtualTimePolicy", { policy: "advance", budget: 16000 }, tab);
    await until(async () => (await evaluate(tab, "!" + marker)) || undefined);
    expect(await evaluate(tab, "window.effects")).toBe(0);
    expect(lab.counters.posts).toBe(0);
  } finally {
    await browser?.stop();
    await lab.stop();
    await rm(scratch, { recursive: true, force: true });
  }
}, 25000);
