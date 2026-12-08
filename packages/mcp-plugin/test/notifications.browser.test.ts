import { expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { buildNotificationWorkerScript } from "../../../scripts/build-pairing-app.ts";
import { launchChromium } from "../../fill-executor/src/chromium-pipe.ts";

test("a real service worker displays native Chrome notifications in foreground and background and routes synthetic clicks", async () => {
  // Given: a real local worker registration and native notifications, with only click focus instrumented.
  const token = "abcdefghijklmnopqrstuv";
  const ownerPath = `/pair/s.${token}`;
  const bundle = await buildNotificationWorkerScript();
  const probe = `
self.__opened = []; self.__focused = 0; self.__rejectFocus = false;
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
    await browser.call("Browser.grantPermissions", {
      origin: server.url.origin,
      permissions: ["notifications"],
    });
    const target = await browser.call("Target.createTarget", {
      url: "about:blank",
    });
    const attached = await browser.call("Target.attachToTarget", {
      targetId: target.targetId,
      flatten: true,
    });
    await browser.call("Page.enable", {}, attached.sessionId);
    await browser.call("Page.navigate", { url: server.url.origin + ownerPath }, attached.sessionId);
    const evaluate = async (expression: string, sessionId = attached.sessionId) => {
      const result = await browser!.call(
        "Runtime.evaluate",
        { expression, awaitPromise: true, returnByValue: true },
        sessionId,
      );
      if (result.exceptionDetails) throw new Error("NOTIFICATION_BROWSER_EVALUATION");
      return result.result.value;
    };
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

    // When: a valid synthetic push reaches the actual worker while its owner page is visible.
    await browser.call("Page.bringToFront", {}, attached.sessionId);
    await wait(async () => (await evaluate("document.visibilityState")) === "visible");
    expect(await evaluate("Notification.permission")).toBe("granted");
    await dispatch("push", JSON.stringify({ v: 1, intent: token }));
    expect(
      await evaluate(
        "self.registration.getNotifications().then(items => items.length)",
        worker.sessionId,
      ),
    ).toBe(1);
    expect(
      await evaluate(
        `self.registration.getNotifications().then(items => items[0].title === 'Grokbot Bitwarden' && items[0].body.includes('needs your decision') && items[0].data.intent === ${JSON.stringify(token)} && Object.keys(items[0].data).length === 1)`,
        worker.sessionId,
      ),
    ).toBe(true);
    await dispatch("notificationclick", JSON.stringify({ intent: token }));
    await wait(async () => (await evaluate("window.__messages.length === 1")) === true);

    // Then: generic notification metadata and cookie-protected resolution lead to an opaque page hint.
    expect(
      await evaluate(
        `self.registration.getNotifications().then(items => items.length===1 && items[0].data.intent===${JSON.stringify(token)} && Object.keys(items[0].data).length===1)`,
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
    await evaluate(
      "self.registration.getNotifications().then(items => items.forEach(item => item.close()))",
      worker.sessionId,
    );
    await dispatch("push", JSON.stringify({ v: 1, intent: token, extra: true }));
    expect(
      await evaluate(
        "self.registration.getNotifications().then(items => items.length === 0)",
        worker.sessionId,
      ),
    ).toBe(true);

    // And: a background owner page still gets a real informational notification without a decision prompt.
    await browser.call("Target.createTarget", { url: "about:blank" });
    await wait(async () => (await evaluate("document.visibilityState")) === "hidden");
    await evaluate(
      "self.registration.getNotifications().then(items => items.forEach(item => item.close()))",
      worker.sessionId,
    );
    await dispatch("push", JSON.stringify({ v: 1, intent: token, informational: true }));
    expect(
      await evaluate(
        `self.registration.getNotifications().then(items => items.length === 1 && items[0].body.includes('allowed by your access setting'))`,
        worker.sessionId,
      ),
    ).toBe(true);

    // And: revoked permission rejects display and never creates a notification record.
    await evaluate(
      "self.registration.getNotifications().then(items => items.forEach(item => item.close()))",
      worker.sessionId,
    );
    await browser.call("Browser.setPermission", {
      origin: server.url.origin,
      permission: { name: "notifications" },
      setting: "denied",
    });
    await expect(dispatch("push", JSON.stringify({ v: 1, intent: token }))).rejects.toThrow(
      "NOTIFICATION_BROWSER_EVALUATION",
    );
    expect(
      await evaluate(
        "self.registration.getNotifications().then(items => items.length)",
        worker.sessionId,
      ),
    ).toBe(0);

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
