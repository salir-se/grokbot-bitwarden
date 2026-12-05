import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { hashBytes, metadataBytes } from "@salir/gbb-common/browser";

import { buildHostedReceiver } from "../build-hosted.ts";

test("the installable enrollment artifact has no secret-bearing public bridge or unqualified browser powers", async () => {
  // Given: a clean destination for the hosted receiver's extension files.
  const scratch = await mkdtemp(join(tmpdir(), "gbb-hosted-artifact-"));
  try {
    // When: its real bundled worker and popup are built.
    const directory = await buildHostedReceiver(join(scratch, "extension"));
    const manifest = await Bun.file(join(directory, "manifest.json")).json();
    const receipt = await Bun.file(join(directory, "build-receipt.json")).json();

    // Then: Chrome can load it with only self-hosted code and its own popup.
    expect(manifest.manifest_version).toBe(3);
    expect(manifest.background).toEqual({ service_worker: "background.js", type: "module" });
    expect(manifest.action.default_popup).toBe("popup.html");
    expect(manifest.permissions).toBeUndefined();
    expect(manifest.host_permissions).toBeUndefined();
    expect(manifest.content_scripts).toBeUndefined();
    expect(manifest.externally_connectable).toBeUndefined();
    expect(manifest.web_accessible_resources).toBeUndefined();
    expect(manifest.content_security_policy.extension_pages).toContain("script-src 'self'");
    expect(manifest.content_security_policy.extension_pages).toContain("connect-src 'none'");

    // And: the receipt covers every shipped byte and truthfully declares the unqualified fill boundary.
    expect(receipt.profile).toBe("hosted-receiver-enrollment-v1");
    expect(receipt.credential_fill_available).toBe(false);
    expect(Object.keys(receipt.resources).sort()).toEqual([
      "LICENSE",
      "THIRD_PARTY_NOTICES.txt",
      "background.js",
      "manifest.json",
      "popup.css",
      "popup.html",
      "popup.js",
    ]);
    expect(await Bun.file(join(directory, "LICENSE")).text()).toContain("Apache License");
    const notices = await Bun.file(join(directory, "THIRD_PARTY_NOTICES.txt")).text();
    expect(notices).toContain("@hpke/core");
    expect(notices).toContain("@hpke/common");
    expect(notices).toContain("@noble/hashes");
    for (const [name, digest] of Object.entries(receipt.resources)) {
      expect(hashBytes(new Uint8Array(await Bun.file(join(directory, name)).arrayBuffer()))).toBe(
        digest as string,
      );
    }
    expect(receipt.artifact_sha256).toBe(hashBytes(metadataBytes(receipt.resources)));
    const popup = await Bun.file(join(directory, "popup.html")).text();
    expect(popup).toContain('id="enrollment-offer"');
    expect(popup).toContain('aria-live="polite"');
    expect(popup).toContain("Protected fill unavailable");
    const worker = await Bun.file(join(directory, "background.js")).text();
    expect(worker).not.toContain("__gbbReceiverProof");
    expect(worker).not.toMatch(/localStorage|sessionStorage|indexedDB|chrome\.storage/);
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
});
