import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { hashBytes, metadataBytes } from "@salir/gbb-common/browser";

import { buildReceiver } from "../build.ts";

test("pins the entire selected-origin fill artifact and declares only its reviewed browser powers", async () => {
  // Given: a local receiver build contains only public authority roots and one explicitly selected HTTPS origin.
  const scratch = await mkdtemp(join(tmpdir(), "gbb-fill-artifact-"));
  const authority = {
    authority_id: crypto.randomUUID(),
    signing_public_key: btoa("\0".repeat(32)),
    sealing_public_key: btoa("\0".repeat(65)),
  };
  try {
    // When: the actual browser bundles, manifest and content-script resources are built.
    const directory = await buildReceiver(join(scratch, "fill"), {
      authority,
      fillOrigins: ["https://login.example.test:8443"],
    });
    const receipt = await Bun.file(join(directory, "build-receipt.json")).json();
    const manifest = await Bun.file(join(directory, "manifest.json")).json();

    // Then: every executable/manifest/probe byte is covered by the pinned full-artifact digest.
    expect(Object.keys(receipt.resources).sort()).toEqual([
      "content-script.js",
      "manifest.json",
      "probe.html",
      "worker.js",
    ]);
    for (const [name, digest] of Object.entries(receipt.resources)) {
      expect(hashBytes(new Uint8Array(await Bun.file(join(directory, name)).arrayBuffer()))).toBe(
        digest as string,
      );
    }
    expect(receipt.artifact_sha256).toBe(hashBytes(metadataBytes(receipt.resources)));
    expect(receipt.worker_sha256).toBe(receipt.resources["worker.js"]);
    expect(receipt.artifact_sha256).not.toBe(receipt.worker_sha256);
    expect(manifest.permissions).toEqual([
      "tabs",
      "webNavigation",
      "declarativeNetRequest",
      "webRequest",
    ]);
    expect(manifest.host_permissions).toEqual([
      "http://127.0.0.1/*",
      "https://login.example.test/*",
    ]);
    expect(manifest.content_scripts).toEqual([
      {
        matches: ["https://login.example.test/*"],
        js: ["content-script.js"],
        all_frames: true,
        run_at: "document_idle",
      },
    ]);

    // And: default non-fill proof builds gain no content scripts, and unsafe or production-like origins fail closed.
    const proof = await buildReceiver(join(scratch, "proof"));
    const proofManifest = await Bun.file(join(proof, "manifest.json")).json();
    expect(proofManifest.permissions).toBeUndefined();
    expect(proofManifest.content_scripts).toBeUndefined();
    for (const fillOrigins of [
      ["http://example.test"],
      ["https://localhost"],
      ["https://example.test/path"],
      ["https://example.test", "https://example.test"],
    ]) {
      await expect(
        buildReceiver(join(scratch, "invalid"), { authority, fillOrigins }),
      ).rejects.toThrow("Receiver fill origins invalid");
    }
    await expect(
      buildReceiver(join(scratch, "unsealed"), { fillOrigins: ["https://example.test"] }),
    ).rejects.toThrow("Receiver fill origins invalid");
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}, 5000);
