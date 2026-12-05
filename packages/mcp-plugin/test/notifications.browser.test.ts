import { expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { buildNotificationWorkerScript } from "../../../scripts/build-pairing-app.ts";
import { launchChromium } from "../../fill-executor/src/chromium-pipe.ts";

test("a real service worker handles synthetic push/click metadata without sending a provider push or OS notification", async () => {
  // Given: a real local worker registration, with OS notification/focus replaced only in the probe.
  const token = "abcdefghijklmnopqrstuv";
  const ownerPath = `/pair/s.${token}`;
  const bundle = await buildNotificationWorkerScript();
  const probe = `
self.__notices = []; self.__opened = []; self.__focused = 0; self.__rejectFocus = false;
self.registration.showNotification = async (title, options) => { self.__notices.push({title, options}); };
const actualClients = self.clients.matchAll.bind(self.clients);
self.clients.matchAll = async (options) => (await actualClients(options)).map(client => ({
  url: client.url, focus: async () => { self.__focused++; if(self.__rejectFocus) throw new Error("Window closed"); }, postMessage: client.postMessage.bind(client)
}));
self.clients.openWindow = async path => { self.__opened.push(path); return null; };
${bundle}`;
  let expired = false;
  let resolutions = 0;
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(request) {
      const path = new URL(request.url).pathname;
      if (path === "/pair/sw.js")
        return new Response(probe, {
          headers: {
            "content-type": "application/javascript",
            "service-worker-allowed": "/pair/",
            "cache-control": "no-store",
          },
        });
      if (path === "/pair/notifications/resolve/" + token) {
        resolutions++;
        return expired
          ? new Response(null, { status: 404 })
          : Response.json({ path: ownerPath, requestId: `r.${token}` });
      }
      return new Response(
        '<!doctype html><title>Synthetic notification fixture</title><script>window.__messages=[];navigator.serviceWorker.addEventListener("message",e=>window.__messages.push(e.data));</script>',
        {
          headers: { "content-type": "text/html" },
        },
      );
    },
  });
  const scratch = await mkdtemp(join(tmpdir(), "gbb-notification-worker-"));
  let browser: Awaited<ReturnType<typeof launchChromium>> | undefined;
  try {
    const extension = join(scratch, "extension");
    await mkdir(extension);
    await writeFile(
      join(extension, "manifest.json"),
      JSON.stringify({
        manifest_version: 3,
        name: "Notification synthetic fixture",
        version: "0.0.1",
      }),
    );
    browser = await launchChromium(extension, join(scratch, "profile"));
    const target = await browser.call("Target.createTarget", { url: "about:blank" });
    const attached = await browser.call("Target.attachToTarget", {
      targetId: target.targetId,
      flatten: true,
    });
    await browser.call("Page.enable", {}, attached.sessionId);
    await browser.call("Page.navigate", { url: server.url.origin + ownerPath }, attached.sessionId);
    const evaluate = async (expression: string, sessionId = attached.sessionId) =>
      (
        await browser!.call(
          "Runtime.evaluate",
          { expression, awaitPromise: true, returnByValue: true },
          sessionId,
        )
      ).result.value;
    const wait = async (condition: () => Promise<boolean>) => {
      const deadline = Date.now() + 5000;
      while (Date.now() < deadline) {
        if (await condition()) return;
        await Bun.sleep(10);
      }
      throw new Error("NOTIFICATION_BROWSER_DEADLINE");
    };
    await wait(async () => (await evaluate("Array.isArray(window.__messages)")) === true);
    expect(
      await evaluate(
        `navigator.serviceWorker.register('/pair/sw.js', {scope:'/pair/'}).then(()=>navigator.serviceWorker.ready).then(()=>true)`,
      ),
    ).toBe(true);
    let workerTarget = "";
    await wait(async () => {
      const targets = await browser!.call("Target.getTargets");
      const found = targets.targetInfos.find(
        (info: { type: string; url: string }) =>
          info.type === "service_worker" && info.url === server.url.origin + "/pair/sw.js",
      );
      workerTarget = found?.targetId ?? "";
      return workerTarget.length > 0;
    });
    const worker = await browser.call("Target.attachToTarget", {
      targetId: workerTarget,
      flatten: true,
    });
    const dispatch = (type: "push" | "notificationclick", payload: string) =>
      evaluate(
        `(async()=>{
      const event = new Event(${JSON.stringify(type)}); let pending = Promise.resolve();
      event.waitUntil = value => { pending = value; };
      ${type === "push" ? `event.data={json:()=>(${payload})};` : `event.notification={data:(${payload}),close(){}};`}
      self.dispatchEvent(event); await pending; return true;
    })()`,
        worker.sessionId,
      );

    // When: a synthetic valid push and click execute in that actual worker.
    await dispatch("push", JSON.stringify({ v: 1, intent: token }));
    await dispatch("notificationclick", JSON.stringify({ intent: token }));
    await wait(async () => (await evaluate("window.__messages.length === 1")) === true);

    // Then: generic notification metadata and cookie-protected resolution lead to an opaque page hint.
    expect(
      await evaluate(
        `self.__notices.length===1 && self.__notices[0].options.data.intent===${JSON.stringify(token)} && Object.keys(self.__notices[0].options.data).length===1`,
        worker.sessionId,
      ),
    ).toBe(true);
    expect(await evaluate("self.__focused === 1", worker.sessionId)).toBe(true);
    expect(
      await evaluate(
        `window.__messages[0].channel==='gbb.notifications' && window.__messages[0].requestId===${JSON.stringify(`r.${token}`)}`,
      ),
    ).toBe(true);
    expect(resolutions).toBe(1);

    // And: a window discarded after resolution opens the already validated owner page instead of another room.
    await evaluate("self.__rejectFocus = true", worker.sessionId);
    await dispatch("notificationclick", JSON.stringify({ intent: token }));
    expect(
      await evaluate(
        `self.__opened.length===1 && self.__opened[0]===${JSON.stringify(ownerPath + `#request-r.${token}`)}`,
        worker.sessionId,
      ),
    ).toBe(true);
    expect(await evaluate("window.__messages.length === 1")).toBe(true);

    // And: extra payload fields are ignored and an expired click opens only neutral resume.
    await dispatch("push", JSON.stringify({ v: 1, intent: token, extra: true }));
    expect(await evaluate("self.__notices.length === 1", worker.sessionId)).toBe(true);
    expired = true;
    await dispatch("notificationclick", JSON.stringify({ intent: token }));
    expect(
      await evaluate(
        `self.__opened.length===2 && self.__opened[1]==='/pair/resume'`,
        worker.sessionId,
      ),
    ).toBe(true);
  } finally {
    await browser?.stop();
    server.stop(true);
    await rm(scratch, { recursive: true, force: true });
  }
}, 20_000);
