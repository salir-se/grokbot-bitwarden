import { expect } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { startHttpsLoginLab } from "../../login-lab/src/https-fixture.ts";
import { launchChromium } from "./chromium.ts";

type RunScenario = (scenario: string, path?: string) => Promise<Record<string, unknown>>;

/** Run fixed extension scenarios against local HTTPS pages in a disposable profile. */
export async function withTrustedFieldsBrowser(
  content:
    | "trusted-fields-content.ts"
    | "teaching-content.ts"
    | "technology-content.ts"
    | "segmented-content.ts"
    | "transform-content.ts",
  exercise: (run: RunScenario) => Promise<void>,
) {
  // Given: actual HTTPS documents and an MV3 extension with normal browser security.
  const scratch = await mkdtemp(join(tmpdir(), "gbb-trusted-fields-"));
  const lab = await startHttpsLoginLab();
  let browser: Awaited<ReturnType<typeof launchChromium>> | undefined;
  try {
    const extension = join(scratch, "extension");
    await mkdir(extension);
    for (const [file, name] of [
      ["trusted-fields-worker.ts", "worker.js"],
      [content, "content.js"],
    ] as const) {
      const built = await Bun.build({
        entrypoints: [join(import.meta.dir, "fixtures", file)],
        outdir: extension,
        naming: name,
        target: "browser",
        format: "iife",
      });
      expect(built.success).toBe(true);
    }
    await writeFile(
      join(extension, "manifest.json"),
      JSON.stringify({
        manifest_version: 3,
        name: "Trusted field handles proof",
        version: "0.1.0",
        permissions: ["tabs", "webNavigation"],
        host_permissions: ["https://login.example.test/*", "https://other.example.test/*"],
        background: { service_worker: "worker.js" },
        content_scripts: [
          {
            matches: ["https://login.example.test/*", "https://other.example.test/*"],
            js: ["content.js"],
            all_frames: true,
          },
        ],
      }),
    );
    browser = await launchChromium(extension, join(scratch, "profile"), undefined, {
      hosts: ["login.example.test", "other.example.test"],
      spki: lab.spki,
    });
    const worker = await browser.worker();
    const run = async (scenario: string, path = "/standard") => {
      const url = lab.origin + path + "?case=" + crypto.randomUUID();
      const { targetId } = await browser!.call("Target.createTarget", { url });
      try {
        await browser!.call("Target.activateTarget", { targetId });
        return await browser!.dispatch(worker.sessionId, { url, scenario });
      } finally {
        await browser!.call("Target.closeTarget", { targetId });
      }
    };

    await exercise(run);
  } finally {
    await browser?.stop();
    await lab.stop();
    await rm(scratch, { recursive: true, force: true });
  }
}
