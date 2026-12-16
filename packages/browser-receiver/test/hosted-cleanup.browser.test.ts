import { expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { startHttpsLoginLab } from "../../login-lab/src/https-fixture.ts";
import { launchChromium } from "./chromium.ts";

test("Chrome removes an authenticated website's HttpOnly cookie and storage, preserving a different domain", async () => {
  // Given: two independent HTTPS websites in a disposable profile.
  const scratch = await mkdtemp(join(tmpdir(), "gbb-cleanup-"));
  let pending = false,
    cleared = false,
    failed = false,
    polled = false;
  const lab = await startHttpsLoginLab({
    async providerPage(request) {
      const path = new URL(request.url).pathname;
      if (path === "/pair/receiver-cleanup") {
        if (
          request.method !== "POST" ||
          request.headers.has("cookie") ||
          request.headers.get("content-type") !== "application/json" ||
          !/^chrome-extension:\/\/[a-p]{32}$/.test(request.headers.get("origin") ?? "")
        )
          return new Response(null, { status: 400 });
        const { action } = await request.json();
        if (action === "poll") polled = true;
        if (action === "cleared") cleared = true;
        if (action === "failed") failed = true;
        return Response.json({ state: cleared ? "cleared" : pending ? "pending" : "scheduled" });
      }
      if (path === "/worker.js")
        return new Response("self.addEventListener('install',()=>self.skipWaiting())", {
          headers: { "content-type": "application/javascript" },
        });
      if (path === "/private") {
        const cookies = request.headers.get("cookie") ?? "";
        const full = cookies.includes("fixture=1") && cookies.includes("chip=1");
        return new Response(null, { status: full ? 200 : cookies ? 403 : 401 });
      }
      const headers = new Headers({
        "content-type": "text/html",
        "cache-control": "no-store",
      });
      if (path === "/start") {
        headers.append("set-cookie", "fixture=1; HttpOnly; Secure; Path=/; Max-Age=300");
        headers.append(
          "set-cookie",
          "chip=1; HttpOnly; SameSite=None; Secure; Partitioned; Path=/; Max-Age=300",
        );
      }
      return new Response("<!doctype html><title>Fixture</title>", {
        headers,
      });
    },
  });
  let browser: Awaited<ReturnType<typeof launchChromium>> | undefined;
  try {
    const extension = join(scratch, "extension");
    await mkdir(extension);
    const other = lab.origin.replace("login.example.test", "workspace.company.test");
    const build = await Bun.build({
      define: { FIXTURE_ORIGIN: JSON.stringify(other) },
      entrypoints: [join(import.meta.dir, "fixtures/cleanup-worker.ts")],
      outdir: extension,
      naming: "worker.js",
      target: "browser",
      format: "iife",
    });
    expect(build.success).toBe(true);
    await writeFile(join(extension, "popup.html"), '<script src="popup.js"></script>');
    await writeFile(
      join(extension, "popup.js"),
      'chrome.runtime.sendMessage({channel:"gbb-cleanup-v1",kind:"list"}).catch(()=>{})',
    );
    await writeFile(
      join(extension, "manifest.json"),
      JSON.stringify({
        manifest_version: 3,
        name: "Website cleanup fixture",
        version: "0.1.0",
        permissions: ["alarms", "tabs", "browsingData"],
        host_permissions: ["https://*/*"],
        background: { service_worker: "worker.js" },
      }),
    );
    browser = await launchChromium(extension, join(scratch, "profile"), undefined, {
      hosts: ["login.example.test", "other.example.test", "workspace.company.test"],
      spki: lab.spki,
    });
    const worker = await browser.worker();
    const inspect = async (url: string) => {
      const { targetId } = await browser!.call("Target.createTarget", { url });
      const { sessionId } = await browser!.call("Target.attachToTarget", {
        targetId,
        flatten: true,
      });
      const check = async () => {
        const result = await browser!.call(
          "Runtime.evaluate",
          {
            expression: `(async()=>{
            if(document.title!=="Fixture")return null;
            if(location.pathname==="/start"){
              localStorage.setItem("fixture","stored");
              sessionStorage.setItem("fixture","stored");
              await navigator.serviceWorker.register("/worker.js");
              await navigator.serviceWorker.ready;
              await new Promise((ok,fail)=>{
                const open=indexedDB.open("fixture",1);
                open.onerror=fail;
                open.onsuccess=()=>{open.result.close();ok()};
              });
              await caches.open("fixture");
              location.hash="checked";
            }
            return [(await fetch("/private")).status,localStorage.length,sessionStorage.length,await caches.has("fixture"),
              (await indexedDB.databases()).length,(await navigator.serviceWorker.getRegistrations()).length];
          })()`,
            awaitPromise: true,
            returnByValue: true,
          },
          sessionId,
        );
        return result.result.value;
      };
      const end = Date.now() + 3000;
      while (Date.now() < end) {
        const result = await check().catch(() => null);
        if (result) return { result, targetId };
        await Bun.sleep(20);
      }
      throw Error("FIXTURE_UNAVAILABLE");
    };
    const sibling = lab.origin.replace("login.example.test", "other.example.test");

    const managed = await inspect(lab.origin + "/start");
    const unrelated = await inspect(other + "/start");
    const shared = await inspect(sibling + "/start");
    expect(shared.result).toEqual([200, 1, 1, true, 1, 1]);
    expect(managed.result).toEqual([200, 1, 1, true, 1, 1]);
    expect(unrelated.result).toEqual([200, 1, 1, true, 1, 1]);
    // And: the credential operation has persisted a site deadline.
    expect(await browser.dispatch(worker.sessionId, { website: lab.origin })).toBe(true);
    expect(polled).toBe(true);
    // When: the owner withdraws access while Chrome reloads the receiver.
    const tab = await browser.call("Target.attachToTarget", {
      targetId: unrelated.targetId,
      flatten: true,
    });
    await browser.call("ServiceWorker.enable", {}, tab.sessionId);
    await browser.call("Target.detachFromTarget", { sessionId: worker.sessionId });
    await browser.call("ServiceWorker.stopAllWorkers", {}, tab.sessionId);
    pending = true;
    await browser.call("Target.createTarget", { url: new URL("popup.html", worker.url).href });
    const deadline = Date.now() + 4000;
    while (!cleared && !failed && Date.now() < deadline) await Bun.sleep(20);
    expect({ cleared, failed }).toEqual({ cleared: true, failed: false });
    // Then: the original site tab closed, its protected route refuses a fresh request and site storage is empty.
    await expect(
      browser.call("Target.getTargetInfo", { targetId: managed.targetId }),
    ).rejects.toThrow();
    expect((await inspect(lab.origin + "/check")).result).toEqual([401, 0, 0, false, 0, 0]);
    // And: the other site, its open tab and its authenticated session remain intact.
    expect(
      (
        await browser.call("Target.getTargetInfo", {
          targetId: unrelated.targetId,
        })
      ).targetInfo.targetId,
    ).toBe(unrelated.targetId);
    expect((await inspect(other + "/check")).result).toEqual([200, 1, 0, true, 1, 1]);
    // And: Chrome drops cookies for the whole registrable domain but keeps sibling-origin storage.
    expect((await inspect(sibling + "/check")).result).toEqual([401, 1, 0, true, 1, 1]);
  } finally {
    await browser?.stop();
    await lab.stop();
    await rm(scratch, { recursive: true, force: true });
  }
}, 30_000);
