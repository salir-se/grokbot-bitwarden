import { expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { type ReceiverDevRuntime, startReceiverDevSession } from "../dev-hosted-extension.ts";

test("hot rebuild reuses one owned browser, mounted extension and target while replacing the worker", async () => {
  // Given: a dedicated development workspace and a private supervisor with observable lifecycle calls.
  const workspace = await mkdtemp(join(tmpdir(), "gbb-dev-loop-test-"));
  let builds = 0,
    launches = 0,
    runners = 0,
    reloads = 0,
    stops = 0,
    worker = 1;
  const runtime: ReceiverDevRuntime = {
    build: async (directory) => {
      builds++;
      await mkdir(directory, { recursive: true });
      await writeFile(
        join(directory, "manifest.json"),
        JSON.stringify({ name: "Grok Bot Bitwarden Receiver", version: `0.1.${builds}` }),
      );
    },
    runner: async (directory) => {
      runners++;
      return {
        root: directory,
        env: { CHROMIUM_BIN: join(directory, "chromium"), TMPDIR: directory },
        stop: async () => {
          stops++;
        },
      };
    },
    launch: async (_extension, profile) => {
      launches++;
      await writeFile(join(profile, "Preferences"), "private development profile fixture");
      return {
        async call(method, parameters) {
          const args = parameters as any;
          if (method === "Target.getTargets")
            return {
              targetInfos: [
                { targetId: `worker-${worker}`, url: "chrome-extension://receiver/background.js" },
              ],
            };
          if (method === "Target.attachToTarget") return { sessionId: args.targetId };
          if (method === "Runtime.evaluate" && args.expression.includes("getManifest"))
            return {
              result: { value: { name: "Grok Bot Bitwarden Receiver", version: `0.1.${builds}` } },
            };
          if (method === "Runtime.evaluate" && args.expression.includes("reload")) {
            worker++;
            return {};
          }
          if (method === "Target.createTarget") return { targetId: "owned-target" };
          if (method === "Page.reload") reloads++;
          return {};
        },
        worker: async () => {
          throw new Error("No proof facade");
        },
        dispatch: async () => {
          throw new Error("No public facade");
        },
        stop: async () => {
          stops++;
        },
      };
    },
  };
  let session: Awaited<ReturnType<typeof startReceiverDevSession>> | undefined;
  try {
    session = await startReceiverDevSession({ workspace }, runtime);
    const first = session.state();
    // When: source changes rebuild and reload that live extension twice.
    const second = await session.reload();
    await session.reload();
    // Then: no browser/profile installation loop occurs, and only the owned target reloads.
    expect([runners, launches, builds, reloads]).toEqual([1, 1, 3, 2]);
    expect(second.targetId).toBe(first.targetId);
    expect(second.extensionId).toBe(first.extensionId);
    expect(second.workerTargetId).not.toBe(first.workerTargetId);
    expect(second.version).toBe("0.1.2");
    const profile = session.profileDirectory;
    expect(await Bun.file(join(profile, "Preferences")).exists()).toBe(true);
    await session.stop();
    await session.stop();
    // And: stopping removes the private profile, keeps the public mounted build and cleans each runtime once.
    expect(stops).toBe(2);
    expect(await Bun.file(join(profile, "Preferences")).exists()).toBe(false);
    expect(await Bun.file(join(workspace, "extension/manifest.json")).exists()).toBe(true);
    await expect(session.reload()).rejects.toThrow("RECEIVER_DEV_STOPPED");
  } finally {
    await session?.stop();
    await rm(workspace, { recursive: true, force: true });
  }
});
