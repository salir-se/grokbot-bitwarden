import { watch } from "node:fs";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";

import { buildHostedReceiver } from "../packages/browser-receiver/build-hosted.ts";
import {
  type ChromiumTransport,
  launchChromium,
  type LocalChromiumNetwork,
} from "../packages/fill-executor/src/chromium-pipe.ts";
import { createDockerChromiumRunner } from "./docker-chromium.ts";

const ROOT = resolve(import.meta.dir, "..");
export interface ReceiverDevRuntime {
  build(directory: string, serviceOrigin: string): Promise<unknown>;
  runner(workspace: string): Promise<{
    root: string;
    env: { CHROMIUM_BIN: string; TMPDIR: string };
    stop(): Promise<void>;
  }>;
  launch(
    extension: string,
    profile: string,
    binary: string,
    network?: LocalChromiumNetwork,
  ): Promise<ChromiumTransport>;
}
interface Worker {
  targetId: string;
  url: string;
  sessionId: string;
  version: string;
}
export interface ReceiverDevState {
  readonly extensionId: string;
  readonly workerTargetId: string;
  readonly targetId: string;
  readonly version: string;
}

async function findWorker(
  browser: ChromiumTransport,
  prior?: Worker,
  wake?: () => Promise<unknown>,
): Promise<Worker> {
  const end = Date.now() + 5000;
  while (Date.now() < end) {
    const { targetInfos } = await browser.call("Target.getTargets");
    for (const target of targetInfos) {
      if (
        !target.url.startsWith("chrome-extension://") ||
        !target.url.endsWith("/background.js") ||
        (prior && (target.url !== prior.url || target.targetId === prior.targetId))
      )
        continue;
      const { sessionId } = await browser.call("Target.attachToTarget", {
        targetId: target.targetId,
        flatten: true,
      });
      try {
        const result = await browser.call(
          "Runtime.evaluate",
          {
            expression:
              "({name:chrome.runtime.getManifest().name,version:chrome.runtime.getManifest().version})",
            returnByValue: true,
          },
          sessionId,
        );
        if (result.result?.value?.name === "Grok Bot Bitwarden Receiver")
          return {
            targetId: target.targetId,
            url: target.url,
            sessionId,
            version: result.result.value.version,
          };
      } catch {
        /* A retiring worker cannot establish readiness. */
      }
      await browser.call("Target.detachFromTarget", { sessionId }).catch(() => {});
    }
    await wake?.().catch(() => {});
    await Bun.sleep(20);
  }
  throw new Error("RECEIVER_DEV_WORKER_UNAVAILABLE");
}

/** Local development supervisor only: one mounted build and one browser across hot reloads. */
export async function startReceiverDevSession(
  options: {
    workspace?: string;
    serviceOrigin?: string;
    targetUrl?: string;
    network?: LocalChromiumNetwork;
  } = {},
  runtime: ReceiverDevRuntime = {
    build: buildHostedReceiverAdapter,
    runner: (workspace) => createDockerChromiumRunner({ workspace }),
    launch: launchChromium,
  },
) {
  await mkdir(options.workspace ?? join(ROOT, ".output/receiver-dev"), {
    recursive: true,
    mode: 0o700,
  });
  const workspace = await realpath(options.workspace ?? join(ROOT, ".output/receiver-dev"));
  const extensionDirectory = join(workspace, "extension");
  const profileDirectory = await mkdtemp(join(workspace, "profile-"));
  // CLI loading alone does not enable Developer mode; Chrome otherwise rejects a later unpacked reload.
  await mkdir(join(profileDirectory, "Default"), { mode: 0o700 });
  await writeFile(
    join(profileDirectory, "Default/Preferences"),
    JSON.stringify({ extensions: { ui: { developer_mode: true } } }),
    { mode: 0o600 },
  );
  let runner: Awaited<ReturnType<ReceiverDevRuntime["runner"]>> | undefined;
  let browser: ChromiumTransport | undefined;
  let worker: Worker;
  let targetId: string;
  let pageSessionId: string;
  let closing = false;
  let stopped: Promise<void> | undefined;
  let queue: Promise<unknown> = Promise.resolve();
  const serviceOrigin = options.serviceOrigin ?? "https://gbb.salir.one";
  const state = (): ReceiverDevState => ({
    extensionId: new URL(worker.url).hostname,
    workerTargetId: worker.targetId,
    targetId,
    version: worker.version,
  });
  const stop = (): Promise<void> =>
    (stopped ??= (async () => {
      closing = true;
      await queue.catch(() => {});
      try {
        await browser?.stop();
      } finally {
        try {
          await runner?.stop();
        } finally {
          await rm(profileDirectory, { recursive: true, force: true });
        }
      }
    })());
  try {
    await runtime.build(extensionDirectory, serviceOrigin);
    runner = await runtime.runner(workspace);
    browser = await runtime.launch(
      extensionDirectory,
      profileDirectory,
      runner.env.CHROMIUM_BIN,
      options.network,
    );
    worker = await findWorker(browser);
    ({ targetId } = await browser.call("Target.createTarget", {
      url: options.targetUrl ?? "about:blank",
    }));
    await browser.call("Target.activateTarget", { targetId });
    ({ sessionId: pageSessionId } = await browser.call("Target.attachToTarget", {
      targetId,
      flatten: true,
    }));
  } catch {
    await stop();
    throw new Error("RECEIVER_DEV_START_FAILED");
  }
  const reload = (): Promise<ReceiverDevState> => {
    if (closing) return Promise.reject(new Error("RECEIVER_DEV_STOPPED"));
    const next = queue
      .catch(() => {})
      .then(async () => {
        if (closing) throw new Error("RECEIVER_DEV_STOPPED");
        await runtime.build(extensionDirectory, serviceOrigin);
        await browser!
          .call("Target.detachFromTarget", { sessionId: worker.sessionId })
          .catch(() => {});
        // Another private inspection can replace Chrome's session attachment; acquire the live one again.
        const current = await findWorker(browser!);
        if (current.url !== worker.url) throw new Error("RECEIVER_DEV_WORKER_UNAVAILABLE");
        worker = current;
        try {
          await browser!.call(
            "Runtime.evaluate",
            { expression: "chrome.runtime.reload()", returnByValue: true },
            worker.sessionId,
          );
        } catch {
          /* Reload may destroy the execution context before it acknowledges. */
        }
        await browser!
          .call("Target.detachFromTarget", { sessionId: worker.sessionId })
          .catch(() => {});
        // Chrome may keep the reloaded worker dormant. An owned extension view supplies a normal wake event.
        const popupURL = new URL("popup.html", worker.url).href;
        const { targetId: wakeTarget } = await browser!.call("Target.createTarget", {
          url: popupURL,
        });
        const { sessionId: wakeSession } = await browser!.call("Target.attachToTarget", {
          targetId: wakeTarget,
          flatten: true,
        });
        try {
          worker = await findWorker(browser!, worker, () =>
            browser!.call("Page.navigate", { url: popupURL }, wakeSession),
          );
        } finally {
          await browser!.call("Target.closeTarget", { targetId: wakeTarget });
        }
        await browser!.call("Target.activateTarget", { targetId });
        await browser!.call("Page.reload", {}, pageSessionId);
        return state();
      });
    queue = next;
    return next;
  };
  return { workspace, extensionDirectory, profileDirectory, state, reload, stop };
}

function buildHostedReceiverAdapter(directory: string, serviceOrigin: string) {
  return buildHostedReceiver(directory, { serviceOrigin });
}

if (import.meta.main) {
  let session: Awaited<ReturnType<typeof startReceiverDevSession>> | undefined;
  const watchers: ReturnType<typeof watch>[] = [];
  let timer: ReturnType<typeof setTimeout> | undefined;
  const input = createInterface({
    input: process.stdin,
    output: process.stdout,
    terminal: process.stdin.isTTY,
  });
  const interrupted = () => input.close();
  process.on("SIGINT", interrupted);
  process.on("SIGTERM", interrupted);
  try {
    session = await startReceiverDevSession();
    const rebuild = () =>
      session!.reload().then(
        () => console.log("Receiver rebuilt and reloaded; pair its new fingerprint again."),
        () => console.error("Receiver rebuild failed; fix the source and retry."),
      );
    const changed = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        void rebuild();
      }, 250);
    };
    for (const path of [
      "packages/browser-receiver/src",
      "packages/browser-receiver/hosted-extension",
      "packages/common/src",
    ])
      watchers.push(watch(join(ROOT, path), { recursive: true }, changed));
    watchers.push(watch(join(ROOT, "packages/browser-receiver/build-hosted.ts"), changed));
    console.log(
      "Receiver Docker dev session ready. Source changes reload automatically; Enter rebuilds, q stops.",
    );
    console.log(`Mounted extension: ${session.extensionDirectory}`);
    for await (const line of input) {
      if (line.trim() === "q" || line.trim() === "stop") break;
      await rebuild();
    }
  } catch {
    console.error("Receiver Docker dev session failed.");
    process.exitCode = 1;
  } finally {
    clearTimeout(timer);
    for (const watcher of watchers) watcher.close();
    input.close();
    process.off("SIGINT", interrupted);
    process.off("SIGTERM", interrupted);
    try {
      await session?.stop();
    } catch {
      console.error("Receiver Docker dev cleanup failed.");
      process.exitCode = 1;
    }
  }
}
