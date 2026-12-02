import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { buildReceiver } from "../build.ts";
import { launchChromium } from "./chromium.ts";

// Outcome test: actual MV3 module execution only; not a managed-client discovery or complete PR10 journey.
// outcome-flags: no runtime feature is wired; trusted fixture ports explicitly supply local test authorization.
test("the receiver-only discovery module executes in MV3 with private mappings and no Bun or Node globals", async () => {
  // Given: an isolated real extension artifact contains only this bounded component fixture.
  const scratch = await mkdtemp(join(tmpdir(), "gbb-discovery-browser-"));
  let browser: Awaited<ReturnType<typeof launchChromium>> | undefined;
  try {
    const extension = await buildReceiver(join(scratch, "extension"));
    const built = await Bun.build({
      entrypoints: [join(import.meta.dir, "fixtures/discovery-worker.ts")],
      target: "browser",
      format: "esm",
      outdir: extension,
      naming: "worker.js",
    });
    expect(built.success).toBe(true);
    browser = await launchChromium(extension, join(scratch, "profile"));
    const worker = await browser.worker();

    // When: randomized private IDs are searched and resolved entirely inside the actual browser worker.
    const outcome = await browser.dispatch(worker.sessionId, { operation: "discoveryProof" });

    // Then: only boolean/count evidence crosses CDP and owner/revocation fences remain enforced.
    expect(outcome).toEqual({
      ok: true,
      items: 1,
      matched: true,
      foreign: true,
      revoked: true,
      privateOutput: false,
      node: "undefined",
      bun: "undefined",
    });
  } finally {
    await browser?.stop();
    await rm(scratch, { recursive: true, force: true });
  }
}, 15000);
