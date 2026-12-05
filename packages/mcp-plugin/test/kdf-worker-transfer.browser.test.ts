import { expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { buildKdfWorkerScript } from "../../../scripts/build-pairing-app.ts";
import { launchChromium } from "../../fill-executor/src/chromium-pipe.ts";

test("the actual KDF worker transfers its key, wipes its password and completes without detached-buffer errors", async () => {
  // Given: the real bundled worker with test-only ownership observations and no live account.
  const bundle = await buildKdfWorkerScript();
  const workerScript = `
const send = self.postMessage.bind(self);
let ownedPassword;
self.addEventListener("message", (event) => { ownedPassword = event.data.password; });
self.addEventListener("unhandledrejection", (event) => {
  event.preventDefault();
  send({ probe: "unhandled_rejection" });
});
self.postMessage = (reply, transfer) => {
  send(reply, transfer);
  send({
    probe: "ownership", id: reply.id,
    passwordWiped: ownedPassword.every((byte) => byte === 0),
    senderDetached: reply.ok ? reply.masterKey.buffer.byteLength === 0 : null,
  });
  setTimeout(() => send({ probe: "settled", id: reply.id }), 25);
};
${bundle}`;
  const scratch = await mkdtemp(join(tmpdir(), "gbb-kdf-transfer-"));
  let browser: Awaited<ReturnType<typeof launchChromium>> | undefined;
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(request) {
      return new URL(request.url).pathname === "/kdf.js"
        ? new Response(workerScript, { headers: { "content-type": "application/javascript" } })
        : new Response("<!doctype html><title>KDF transfer fixture</title>", {
            headers: { "content-type": "text/html" },
          });
    },
  });
  try {
    const extension = join(scratch, "extension");
    await mkdir(extension);
    await writeFile(
      join(extension, "manifest.json"),
      JSON.stringify({ manifest_version: 3, name: "KDF transfer fixture", version: "0.0.1" }),
    );
    browser = await launchChromium(extension, join(scratch, "profile"));
    const page = await browser.call("Target.createTarget", { url: "about:blank" });
    const attached = await browser.call("Target.attachToTarget", {
      targetId: page.targetId,
      flatten: true,
    });
    await browser.call("Page.enable", {}, attached.sessionId);
    await browser.call("Page.navigate", { url: server.url.href }, attached.sessionId);
    const deadline = Date.now() + 5000;
    let loaded = false;
    while (Date.now() < deadline) {
      try {
        const result = await browser.call(
          "Runtime.evaluate",
          {
            expression: `location.origin === ${JSON.stringify(server.url.origin)}`,
            returnByValue: true,
          },
          attached.sessionId,
        );
        if (result.result.value === true) {
          loaded = true;
          break;
        }
      } catch {
        // Chrome may still be replacing the initial document.
      }
      await Bun.sleep(10);
    }
    expect(loaded).toBe(true);

    // When: the page sends successful and refused derivations through actual transferable buffers.
    const outcome = await browser.call(
      "Runtime.evaluate",
      {
        expression: `new Promise((resolve) => {
        const worker = new Worker("/kdf.js");
        const observations = { replies: [], ownership: [], errors: [] };
        const timeout = setTimeout(() => { worker.terminate(); resolve({ timedOut: true }); }, 5000);
        const request = (id) => {
          const password = new TextEncoder().encode("correct horse battery staple 24");
          worker.postMessage({id, password, salt: "owner@example.com", config: {kdf: 0, iterations: id === 3 ? 100 : 5000, memoryMiB: null, parallelism: null}}, [password.buffer]);
        };
        worker.onerror = (event) => { event.preventDefault(); observations.errors.push("worker_error"); };
        worker.onmessage = ({ data }) => {
          if (data.probe === "unhandled_rejection") observations.errors.push(data.probe);
          else if (data.probe === "ownership") observations.ownership.push(data);
          else if (data.probe === "settled") {
            if (data.id < 3) request(data.id + 1);
            else { clearTimeout(timeout); worker.terminate(); resolve(observations); }
          } else if (data.ok) {
            const hex = Array.from(data.masterKey, (byte) => byte.toString(16).padStart(2, "0")).join("");
            observations.replies.push({ id: data.id, correct: hex === "b0f1e81dafa927fbfdfe934e046517cb02178707784bde4bda6a2dac8c8fe7d6" });
            data.masterKey.fill(0);
          } else observations.replies.push({ id: data.id, code: data.code });
        };
        request(1);
      })`,
        awaitPromise: true,
        returnByValue: true,
      },
      attached.sessionId,
      6500,
    );

    // Then: the receiver owns valid keys, the worker owns no password/key copy, and no cleanup throws.
    const result = outcome.result.value;
    expect(result.replies).toEqual([
      { id: 1, correct: true },
      { id: 2, correct: true },
      { id: 3, code: "KDF_PRELOGIN_DOWNGRADE" },
    ]);
    expect(result.errors).toEqual([]);
    expect(result.ownership).toEqual([
      { probe: "ownership", id: 1, passwordWiped: true, senderDetached: true },
      { probe: "ownership", id: 2, passwordWiped: true, senderDetached: true },
      { probe: "ownership", id: 3, passwordWiped: true, senderDetached: null },
    ]);
  } finally {
    await browser?.stop();
    server.stop(true);
    await rm(scratch, { recursive: true, force: true });
  }
}, 15000);
