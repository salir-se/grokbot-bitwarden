import { expect, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { buildHostedReceiver } from "../../packages/browser-receiver/build-hosted.ts";
import {
  type ChromiumTransport,
  launchChromium,
} from "../../packages/fill-executor/src/chromium-pipe.ts";
import { type ReceiverDevState, startReceiverDevSession } from "../dev-hosted-extension.ts";
import { createDockerChromiumRunner } from "../docker-chromium.ts";

async function offer(browser: ChromiumTransport, state: ReceiverDevState) {
  const { sessionId } = await browser.call("Target.attachToTarget", {
    targetId: state.workerTargetId,
    flatten: true,
  });
  const opened = await browser.call(
    "Runtime.evaluate",
    {
      expression: "chrome.action.openPopup().then(()=>true)",
      awaitPromise: true,
      returnByValue: true,
    },
    sessionId,
  );
  if (opened.exceptionDetails) throw new Error("DEV_POPUP_UNAVAILABLE");
  const end = Date.now() + 5000;
  while (Date.now() < end) {
    const { targetInfos } = await browser.call("Target.getTargets");
    const popup = targetInfos.find(
      (target: any) => target.url === `chrome-extension://${state.extensionId}/popup.html`,
    );
    if (popup) {
      const { sessionId: popupSession } = await browser.call("Target.attachToTarget", {
        targetId: popup.targetId,
        flatten: true,
      });
      try {
        const result = await browser.call(
          "Runtime.evaluate",
          {
            expression:
              "chrome.runtime.sendMessage({channel:'gbb-hosted-receiver-v1',kind:'offer'})",
            awaitPromise: true,
            returnByValue: true,
          },
          popupSession,
        );
        if (result.result?.value?.ok) {
          const marker = await browser.call(
            "Runtime.evaluate",
            { expression: "document.body.dataset.devBuild", returnByValue: true },
            popupSession,
          );
          await browser.call("Target.closeTarget", { targetId: popup.targetId });
          await browser.call("Target.detachFromTarget", { sessionId }).catch(() => {});
          return { ...result.result.value.offer, dev_build: marker.result.value };
        }
      } catch {
        /* Wait for Chrome's popup and recipient generation. */
      }
    }
    await Bun.sleep(20);
  }
  throw new Error("DEV_POPUP_UNAVAILABLE");
}

test.skipIf(process.env.GBB_DOCKER_DEV_SESSION !== "1")(
  "one Docker dev browser hot-loads rebuilt source while replacing all receiver keys",
  async () => {
    // Given: an explicitly requested dev-loop proof with its own stable mount and actual Docker Chrome.
    const workspace = await mkdtemp(join(tmpdir(), "gbb-dev-docker-proof-"));
    let browser: ChromiumTransport | undefined;
    let builds = 0,
      launches = 0,
      runners = 0;
    let session: Awaited<ReturnType<typeof startReceiverDevSession>> | undefined;
    try {
      session = await startReceiverDevSession(
        { workspace },
        {
          build: async (directory, serviceOrigin) => {
            await buildHostedReceiver(directory, { serviceOrigin });
            const popup = await Bun.file(join(directory, "popup.html")).text();
            await writeFile(
              join(directory, "popup.html"),
              popup.replace("<body>", `<body data-dev-build="${++builds}">`),
            );
          },
          runner: async (directory) => {
            runners++;
            return createDockerChromiumRunner({ workspace: directory });
          },
          launch: async (...args) => {
            launches++;
            browser = await launchChromium(...args);
            return browser;
          },
        },
      );
      const before = session.state();
      const firstOffer = await offer(browser!, before);
      // When: the same mounted extension is rebuilt and chrome.runtime.reload replaces its live worker.
      const after = await session.reload();
      const secondOffer = await offer(browser!, after);
      // Then: Chrome and its owned target persist, the new source is loaded, and old enrollment cannot survive.
      expect([runners, launches, builds]).toEqual([1, 1, 2]);
      expect(after.extensionId).toBe(before.extensionId);
      expect(after.targetId).toBe(before.targetId);
      expect(after.workerTargetId).not.toBe(before.workerTargetId);
      expect(secondOffer.dev_build).toBe("2");
      expect(secondOffer.receiver_epoch).not.toBe(firstOffer.receiver_epoch);
      expect(secondOffer.recipient_public_key).not.toBe(firstOffer.recipient_public_key);
      await session.stop();
      expect(await Bun.file(join(workspace, "extension/manifest.json")).exists()).toBe(true);
    } finally {
      await session?.stop();
      await rm(workspace, { recursive: true, force: true });
    }
  },
  30_000,
);
