import { expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { startHttpsLoginLab } from "../../login-lab/src/https-fixture.ts";
import { launchChromium } from "./chromium.ts";

test("the actual extension fills role-selected fields and exposes the ordinary-browser observation limit", async () => {
  // Given: an actual MV3 content script, isolated HTTPS fixture and privileged test supervisor.
  const scratch = await mkdtemp(join(tmpdir(), "gbb-extension-fields-"));
  const lab = await startHttpsLoginLab();
  let browser: Awaited<ReturnType<typeof launchChromium>> | undefined;
  try {
    const extension = join(scratch, "extension");
    await mkdir(extension);
    for (const [file, name] of [
      ["extension-fields-worker.ts", "worker.js"],
      ["extension-fields-content.ts", "content.js"],
    ] as const) {
      const build = await Bun.build({
        entrypoints: [join(import.meta.dir, "fixtures", file)],
        outdir: extension,
        naming: name,
        target: "browser",
        format: "iife",
      });
      expect(build.success).toBe(true);
    }
    await writeFile(
      join(extension, "manifest.json"),
      JSON.stringify({
        manifest_version: 3,
        name: "Extension field component proof",
        version: "0.1.0",
        permissions: ["tabs"],
        host_permissions: ["https://login.example.test/*"],
        background: { service_worker: "worker.js" },
        content_scripts: [{ matches: ["https://login.example.test/*"], js: ["content.js"] }],
      }),
    );
    browser = await launchChromium(extension, join(scratch, "profile"), undefined, {
      hosts: ["login.example.test", "other.example.test"],
      spki: lab.spki,
    });
    const worker = await browser.worker();
    const run = async (scenario: string) => {
      const url = lab.origin + "/standard?case=" + crypto.randomUUID();
      const { targetId } = await browser!.call("Target.createTarget", { url });
      try {
        await browser!.call("Target.activateTarget", { targetId });
        return await browser!.dispatch(worker.sessionId, { origin: lab.origin, url, scenario });
      } finally {
        await browser!.call("Target.closeTarget", { targetId });
      }
    };

    // When: a permitted operation fills username, password and TOTP in their real fields.
    const filled = await run("normal");

    // Then: roles are filled, but page observers demonstrate why a trusted observation broker is required.
    expect(filled).toEqual({
      ok: true,
      fields: ["username", "password", "totp"],
      matched: true,
      page_observer_saw_input: true,
    });

    // When: fields, destinations or live authorization are unsafe.
    for (const scenario of [
      "text-password",
      "hidden",
      "cross-action",
      "clobbered-action",
      "ambiguous",
      "revoked",
    ]) {
      const refused = await run(scenario);

      // Then: every field remains untouched.
      expect(refused.ok).toBe(false);
      expect(refused.input_count).toBe(0);
    }
  } finally {
    await browser?.stop();
    await lab.stop();
    await rm(scratch, { recursive: true, force: true });
  }
}, 30_000);
