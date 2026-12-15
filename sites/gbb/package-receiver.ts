import { lstat, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { buildHostedReceiver } from "../../packages/browser-receiver/build-hosted.ts";
import receiverManifest from "../../packages/browser-receiver/package.json";
import {
  hashBytes,
  metadataBytes,
  MIN_HOSTED_RECEIVER_VERSION,
} from "../../packages/common/src/browser.ts";
import { createDeterministicZip, type ZipEntryInput } from "../../scripts/deterministic-zip.ts";
import { receiverDownloadPaths } from "./src/content.ts";

/** Staging distribution only: package the actual trusted runtime, never the older npm scaffold. */
export async function packageReceiver(
  sourceSha: string,
  serviceOrigin: string,
): Promise<{ zip: Uint8Array; receipt: string; zipPath: string; receiptPath: string }> {
  if (!/^[a-f0-9]{40}$/.test(sourceSha)) throw new Error("INVALID_RECEIVER_SOURCE");
  const paths = receiverDownloadPaths(sourceSha);
  const scratch = await mkdtemp(join(tmpdir(), "gbb-hosted-package-"));
  try {
    const directory = await buildHostedReceiver(join(scratch, "extension"), {
      serviceOrigin,
      sourceSha,
    });
    const built = await Bun.file(join(directory, "build-receipt.json")).json();
    if (
      built.profile !== "trusted-hosted-receiver-v1" ||
      built.version !== receiverManifest.version ||
      built.source_sha !== sourceSha ||
      built.credential_fill_available !== true ||
      !built.resources ||
      typeof built.resources !== "object" ||
      Array.isArray(built.resources) ||
      !Object.hasOwn(built.resources, "LICENSE") ||
      !Object.hasOwn(built.resources, "NOTICE") ||
      !Object.hasOwn(built.resources, "THIRD_PARTY_NOTICES.txt") ||
      built.artifact_sha256 !== hashBytes(metadataBytes(built.resources))
    )
      throw new Error("INVALID_RECEIVER_RECEIPT");
    const entries: ZipEntryInput[] = [];
    for (const name of Object.keys(built.resources).sort()) {
      if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(name) || name === "build-receipt.json")
        throw new Error("INVALID_RECEIVER_RESOURCE");
      const path = join(directory, name);
      if (!(await lstat(path)).isFile()) throw new Error("INVALID_RECEIVER_RESOURCE");
      const bytes = new Uint8Array(await Bun.file(path).arrayBuffer());
      if (hashBytes(bytes) !== built.resources[name]) throw new Error("INVALID_RECEIVER_RESOURCE");
      entries.push({ path: name, data: bytes, mode: 0o644 });
    }
    const embedded = new TextEncoder().encode(
      JSON.stringify({ ...built, source_sha: sourceSha, service_origin: serviceOrigin }, null, 2) +
        "\n",
    );
    entries.push({ path: "build-receipt.json", data: embedded, mode: 0o644 });
    const zip = createDeterministicZip(entries);
    const receipt =
      JSON.stringify(
        {
          profile: "trusted-hosted-distribution-v1",
          channel: "staging",
          minimum_version: MIN_HOSTED_RECEIVER_VERSION,
          source_sha: sourceSha,
          service_origin: serviceOrigin,
          version: built.version,
          zip_filename: paths.zipFilename,
          receipt_filename: paths.receiptFilename,
          zip_sha256: hashBytes(zip),
          receipt_sha256: hashBytes(embedded),
          artifact_sha256: built.artifact_sha256,
          resources: built.resources,
        },
        null,
        2,
      ) + "\n";
    return { zip, receipt, zipPath: paths.zipPath, receiptPath: paths.receiptPath };
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}
