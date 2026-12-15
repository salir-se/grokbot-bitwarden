import { expect, test } from "bun:test";
import { inflateRawSync } from "node:zlib";

import receiverManifest from "../../packages/browser-receiver/package.json";
import { hashBytes } from "../../packages/common/src/browser.ts";
import { packageReceiver } from "./package-receiver.ts";

function files(zip: Uint8Array) {
  const entries = new Map<string, Uint8Array>();
  const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
  let offset = 0;
  while (view.getUint32(offset, true) === 0x04034b50) {
    const method = view.getUint16(offset + 8, true),
      length = view.getUint32(offset + 18, true);
    const nameLength = view.getUint16(offset + 26, true),
      extraLength = view.getUint16(offset + 28, true);
    const name = new TextDecoder().decode(zip.slice(offset + 30, offset + 30 + nameLength));
    const start = offset + 30 + nameLength + extraLength;
    const data = zip.slice(start, start + length);
    entries.set(name, method === 8 ? new Uint8Array(inflateRawSync(data)) : data);
    offset = start + length;
  }
  return entries;
}

test("the staging unpacked ZIP is deterministic and binds every included resource to its source", async () => {
  // Given: a selected staging origin and an exact source revision.
  const sourceSha = "a".repeat(40);
  // When: the actual trusted extension is packaged twice from fresh build directories.
  const first = await packageReceiver(sourceSha, "https://gbb.salir.one");
  const second = await packageReceiver(sourceSha, "https://gbb.salir.one");
  const archived = files(first.zip);
  const receipt = JSON.parse(first.receipt);
  const embedded = JSON.parse(new TextDecoder().decode(archived.get("build-receipt.json")));
  // Then: source and payload hashes bind the ZIP, with no files outside its built receipt.
  expect(hashBytes(first.zip)).toBe(hashBytes(second.zip));
  expect(first.receipt).toBe(second.receipt);
  expect(receipt.source_sha).toBe(sourceSha);
  const archive = `gbb-trusted-receiver-v${receiverManifest.version}-aaaaaaaa`;
  expect(first.zipPath).toBe(`/downloads/${archive}.zip`);
  expect(first.receiptPath).toBe(`/downloads/${archive}.receipt.json`);
  expect(receipt.version).toBe(receiverManifest.version);
  expect(receipt.channel).toBe("staging");
  expect(receipt.minimum_version).toBe("0.2.0");
  expect(receipt.zip_filename).toBe(`${archive}.zip`);
  expect(receipt.receipt_filename).toBe(`${archive}.receipt.json`);
  expect(embedded.version).toBe(receiverManifest.version);
  const manifest = JSON.parse(new TextDecoder().decode(archived.get("manifest.json")));
  expect(manifest.version_name).toBe(`${receiverManifest.version} (aaaaaaaa)`);
  expect(manifest.version).toMatch(/^\d+\.\d+\.\d+$/);
  expect(embedded.source_sha).toBe(sourceSha);
  expect(receipt.zip_sha256).toBe(hashBytes(first.zip));
  expect(receipt.receipt_sha256).toBe(hashBytes(archived.get("build-receipt.json")!));
  expect([...archived.keys()].sort()).toEqual(
    [...Object.keys(embedded.resources), "build-receipt.json"].sort(),
  );
  expect(archived.has("LICENSE")).toBe(true);
  expect(archived.has("NOTICE")).toBe(true);
  expect(archived.has("THIRD_PARTY_NOTICES.txt")).toBe(true);
  for (const [name, digest] of Object.entries(embedded.resources))
    expect(hashBytes(archived.get(name)!)).toBe(digest as string);
  // And: an explicitly different source revision changes the distributable's identity.
  const next = await packageReceiver("b".repeat(40), "https://gbb.salir.one");
  expect(hashBytes(next.zip) === hashBytes(first.zip)).toBe(false);
  expect(next.zipPath).not.toBe(first.zipPath);
  await expect(packageReceiver("main", "https://gbb.salir.one")).rejects.toThrow(
    "INVALID_RECEIVER_SOURCE",
  );
});
