import { expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { GBB_ICONS } from "../../mcp-plugin/src/gbb-brand.ts";
import { PAGE_BRAND } from "../../mcp-plugin/src/page-brand.ts";
import { buildHostedReceiver } from "../build-hosted.ts";
import receiverManifest from "../package.json";

// Check the public receipt as a downloader would, independently of the extension build helpers.
const sha256 = (data: Uint8Array | string) => createHash("sha256").update(data).digest("hex");

test("the trusted hosted artifact exposes only its scoped browser and private transport capabilities", async () => {
  // Given: a clean destination for the hosted receiver's extension files.
  const scratch = await mkdtemp(join(tmpdir(), "gbb-hosted-artifact-"));
  try {
    // When: its real bundled worker and popup are built.
    const sourceSha = "a".repeat(40);
    const directory = await buildHostedReceiver(join(scratch, "extension"), { sourceSha });
    const manifest = await Bun.file(join(directory, "manifest.json")).json();
    const receipt = await Bun.file(join(directory, "build-receipt.json")).json();

    // Then: Chrome can load it with only self-hosted code and its own popup.
    expect(manifest.manifest_version).toBe(3);
    expect(manifest.incognito).toBe("not_allowed");
    expect(manifest.version).toBe(receiverManifest.version);
    expect(manifest.version_name).toBe(`${receiverManifest.version} (aaaaaaaa)`);
    expect(receipt.source_sha).toBe(sourceSha);
    expect(receipt.version).toBe(receiverManifest.version);
    await expect(
      buildHostedReceiver(join(scratch, "invalid"), { sourceSha: "main" }),
    ).rejects.toThrow("INVALID_RECEIVER_SOURCE");
    expect(manifest.background).toEqual({ service_worker: "background.js", type: "module" });
    expect(manifest.action.default_popup).toBe("popup.html");
    expect(manifest.name).toBe("Grok Bot Bitwarden Receiver");
    expect(manifest.icons).toEqual({
      16: "icon-16.png",
      32: "icon-32.png",
      48: "icon-48.png",
      128: "icon-128.png",
    });
    expect(manifest.action.default_icon).toEqual(manifest.icons);
    expect(sha256(await Bun.file(join(directory, "icon.png")).bytes())).not.toBe(
      PAGE_BRAND.sourceSha256,
    );
    expect(await Bun.file(join(directory, "icon.png")).bytes()).toEqual(
      Buffer.from(GBB_ICONS["128"], "base64"),
    );
    for (const size of [16, 32, 48, 128] as const) {
      const bytes = Buffer.from(
        await Bun.file(join(directory, manifest.icons[size])).arrayBuffer(),
      );
      expect(bytes).toEqual(Buffer.from(GBB_ICONS[size], "base64"));
      expect(bytes.readUInt32BE(16)).toBe(size);
      expect(bytes.readUInt32BE(20)).toBe(size);
    }
    expect(manifest.permissions).toEqual(["tabs", "webNavigation", "alarms", "browsingData"]);
    expect(manifest.host_permissions).toEqual(["https://*/*"]);
    expect(manifest.minimum_chrome_version).toBe("116");
    expect(manifest.content_scripts).toEqual([
      { matches: ["https://*/*"], js: ["content.js"], all_frames: true, run_at: "document_idle" },
    ]);
    expect(manifest.externally_connectable).toBeUndefined();
    expect(manifest.web_accessible_resources).toBeUndefined();
    expect(manifest.content_security_policy.extension_pages).toContain("script-src 'self'");
    expect(manifest.content_security_policy.extension_pages).toContain("wss://gbb.salir.one");

    // And: the receipt covers every shipped byte and truthfully declares the unqualified fill boundary.
    expect(receipt.profile).toBe("trusted-hosted-receiver-v1");
    expect(receipt.credential_fill_available).toBe(true);
    expect(Object.keys(receipt.resources).sort()).toEqual([
      "LICENSE",
      "NOTICE",
      "THIRD_PARTY_NOTICES.txt",
      "background.js",
      "content.js",
      "icon-128.png",
      "icon-16.png",
      "icon-32.png",
      "icon-48.png",
      "icon.png",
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
    // And: the full private suffix matcher and its dependency retain their published MIT notices.
    expect(notices).toContain("tldts@7.6.6 (MIT)");
    expect(notices).toContain("tldts-core@7.6.6 (MIT)");
    for (const [name, digest] of Object.entries(receipt.resources)) {
      expect(sha256(await Bun.file(join(directory, name)).bytes())).toBe(digest as string);
    }
    const manifestJson = JSON.stringify(receipt.resources, Object.keys(receipt.resources).sort());
    expect(receipt.artifact_sha256).toBe(sha256(manifestJson));
    const popup = await Bun.file(join(directory, "popup.html")).text();
    expect(popup).toContain('src="icon.png"');
    expect(popup).toContain('id="enrollment-offer"');
    expect(popup).toContain('id="installed-build"');
    expect(popup).toContain("Installed build");
    expect(popup).toContain('id="check-updates"');
    expect(popup).toContain('id="website-sessions"');
    expect(popup).toContain('aria-live="polite"');
    expect(popup).toContain('id="invitation"');
    expect(popup).not.toContain('id="confirm"');
    expect(popup).toContain("six-digit confirmation");
    expect(popup).toContain("browser and the website");
    // And: the popup alone offers local review, save, discard and removal.
    for (const id of [
      "teach-enable",
      "teach-save",
      "teach-discard",
      "teach-examples",
      "teach-clear",
    ])
      expect(popup).toContain(`id="${id}"`);
    const popupScript = await Bun.file(join(directory, "popup.js")).text();
    expect(popupScript).toContain("gbb-teaching-v1");
    expect(popupScript).not.toContain("teaching-example.ts");
    const worker = await Bun.file(join(directory, "background.js")).text();
    expect(worker).not.toContain("__gbbReceiverProof");
    // And: the worker keeps managed cleanup deadlines in its dedicated IndexedDB database.
    expect(worker).toContain("gbb-website-cleanup");
    // The deletion API uses localStorage as a boolean data-type key, never a storage API.
    expect(worker).not.toMatch(/localStorage(?!:!0)|sessionStorage|chrome\.storage/);
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
});

test("the receiver popup opens the configured companion origin", async () => {
  // Given: a self-hosted companion origin
  const scratch = await mkdtemp(join(tmpdir(), "gbb-popup-origin-"));
  try {
    // When: the receiver is built for that origin
    const directory = await buildHostedReceiver(scratch, {
      sourceSha: "a".repeat(40),
      serviceOrigin: "https://companion.example.test:8443",
    });
    const popup = await Bun.file(join(directory, "popup.html")).text();

    // Then: setup stays on that deployment
    expect(popup).toContain('href="https://companion.example.test:8443"');
    expect(popup).not.toContain("https://gbb.salir.one");
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
});

test("loopback receiver checks use only the selected dev host and port", async () => {
  // Given: an isolated local hosted test journey.
  const scratch = await mkdtemp(join(tmpdir(), "gbb-loopback-receiver-"));
  try {
    // When: building against a local test service.
    await buildHostedReceiver(scratch, {
      sourceSha: "a".repeat(40),
      serviceOrigin: "http://127.0.0.1:8787",
    });
    const manifest = await Bun.file(join(scratch, "manifest.json")).json();

    // Then: Chrome can contact that host and the CSP confines the receiver to its selected port.
    expect(manifest.host_permissions).toEqual(["https://*/*", "http://127.0.0.1/*"]);
    expect(manifest.content_security_policy.extension_pages).toContain(
      "connect-src http://127.0.0.1:8787 ws://127.0.0.1:8787;",
    );
    expect(manifest.content_scripts[0].matches).toEqual(["https://*/*"]);
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
});
