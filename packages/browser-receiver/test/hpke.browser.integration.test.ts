import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { buildReceiver } from "../build.ts";
import { launchChromium } from "./chromium.ts";

test("executes the selected HPKE suite with a nonexportable key in an actual MV3 worker", async () => {
  // Given: an isolated browser qualification artifact using the selected pinned HPKE implementation.
  const scratch = await mkdtemp(join(tmpdir(), "gbb-hpke-browser-"));
  let browser: Awaited<ReturnType<typeof launchChromium>> | undefined;
  try {
    const extension = await buildReceiver(join(scratch, "extension"));
    const result = await Bun.build({
      entrypoints: [new URL("./fixtures/hpke-worker.ts", import.meta.url).pathname],
      target: "browser",
      format: "esm",
      outdir: extension,
      naming: "worker.js",
    });
    expect(result.success).toBe(true);
    browser = await launchChromium(extension, join(scratch, "profile"));
    const worker = await browser.worker();

    // When: this browser worker seals randomized bytes and opens them with its enrolled key.
    const outcome = await browser.dispatch(worker.sessionId, { operation: "cryptoProof" });

    // Then: actual WebCrypto succeeds without Node or Bun, and its receiver key remains nonexportable.
    expect(outcome).toEqual({
      ok: true,
      same: true,
      extractable: false,
      node: "undefined",
      bun: "undefined",
    });
  } finally {
    // And: the owned browser profile, process group and artifact are discarded.
    await browser?.stop();
    await rm(scratch, { recursive: true, force: true });
  }
}, 15000);
