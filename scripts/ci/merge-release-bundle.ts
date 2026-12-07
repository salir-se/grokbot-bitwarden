/**
 * Release assembly: merge the x64 and arm64 build outputs into one release bundle.
 *
 * 1. Refuse an architecture whose inventory lost the no-system-Bun smoke or Track 1 default-off.
 * 2. Copy binaries, shared ZIPs, inventories, SBOMs and ADR-0022 records into `merged`, flat:
 *    every file name is its release asset name, so two assets can never share one
 *    (`linux-x64/gbb-controller` becomes `gbb-controller-linux-x64`).
 * 3. Write an in-toto/SLSA provenance statement over every merged file.
 * 4. Write CHECKSUMS.sha256 over every file (provenance included); it verifies a folder of
 *    downloaded release assets as it is.
 * 5. Copy the ADR-0022 retention records, checksums and provenance into `retention`.
 *
 * Usage: SOURCE_SHA=<sha> WORKFLOW_REF=<ref> \
 *   bun scripts/ci/merge-release-bundle.ts <x64-dir> <arm64-dir> <merged-dir> <retention-dir>
 */
import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { copyFile, mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

/** ADR-0022 records the x64 build writes under `adr-0022/`. */
export const ADR_0022_RECORDS = [
  "THIRD_PARTY_NOTICES.txt",
  "official-icu-correspondence.json",
  "relink-retention-manifest.json",
  "bun-1.4.5-runtime-candidate-inputs.json",
  "bun-1.4.5-runtime-relink-evidence.json",
] as const;

export const RETENTION_FILES = [
  ...ADR_0022_RECORDS,
  "CHECKSUMS.sha256",
  "provenance.intoto.jsonl",
] as const;

/** Architecture-independent assets are built once, on x64. */
const SHARED_FROM_X64 = [
  /^gbb-browser-receiver-mv3\.zip$/,
  /^grok-bitwarden-plugin\.zip$/,
  /^artifact-inventory-browser-receiver\.json$/,
  /^artifact-inventory-plugin\.json$/,
  /^sbom-browser-receiver-mv3\./,
  /^sbom-grok-bitwarden-plugin\./,
];

export interface MergeOptions {
  x64: string;
  arm64: string;
  merged: string;
  retention: string;
  sourceSha: string;
  workflowRef: string;
}

const sha256 = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

async function digests(directory: string) {
  const result: Array<{ name: string; sha256: string }> = [];
  for (const name of (await readdir(directory)).sort())
    result.push({ name, sha256: sha256(new Uint8Array(await readFile(join(directory, name)))) });
  return result;
}

export async function mergeReleaseBundle(options: MergeOptions) {
  const { x64, arm64, merged, retention } = options;
  const sources = { "linux-x64": x64, "linux-arm64": arm64 };

  // 1. Both architectures must still carry their release guarantees.
  for (const [arch, directory] of Object.entries(sources)) {
    const inventory = JSON.parse(
      await readFile(join(directory, `artifact-inventory-${arch}.json`), "utf8"),
    );
    if (inventory.no_system_bun_execution?.verified !== true)
      throw new Error(`Missing verified no-system-Bun execution attestation for ${arch}`);
    if (
      inventory.track1_gate_status?.credential_provider_bitwarden_default !== false ||
      inventory.track1_gate_status?.gates_a_to_c_attested !== false
    )
      throw new Error(`Track 1 gate status violated in ${arch} inventory`);
  }

  // 2. Copy per-architecture and shared assets into one flat folder. An exclusive copy refuses
  //    a name that is already taken, so a later file can never replace an earlier asset.
  await mkdir(merged, { recursive: true });
  await mkdir(retention, { recursive: true });
  const copy = (from: string, name: string) =>
    copyFile(from, join(merged, name), constants.COPYFILE_EXCL);
  for (const [arch, directory] of Object.entries(sources)) {
    const binaries = await readdir(join(directory, arch));
    if (!binaries.length) throw new Error(`Missing binaries for ${arch}`);
    for (const binary of binaries.sort())
      await copy(join(directory, arch, binary), `${binary}-${arch}`);
    const names = (await readdir(directory)).filter(
      (name) => name === `artifact-inventory-${arch}.json` || name.startsWith(`sbom-${arch}.`),
    );
    if (!names.some((name) => name.startsWith("sbom-")))
      throw new Error(`Missing SBOM for ${arch}`);
    for (const name of names) await copy(join(directory, name), name);
  }
  const x64Names = await readdir(x64);
  for (const pattern of SHARED_FROM_X64) {
    const matches = x64Names.filter((name) => pattern.test(name));
    if (!matches.length)
      throw new Error(`Missing shared release asset ${pattern.source} in x64 output`);
    for (const name of matches) await copy(join(x64, name), name);
  }
  // copyFile fails loudly when a record is missing.
  for (const record of ADR_0022_RECORDS) await copy(join(x64, "adr-0022", record), record);

  // 3. Provenance over every merged file.
  const provenance = {
    _type: "https://in-toto.io/Statement/v1",
    subject: (await digests(merged)).map(({ name, sha256 }) => ({ name, digest: { sha256 } })),
    predicateType: "https://slsa.dev/provenance/v1",
    predicate: {
      buildDefinition: {
        buildType: "https://salir.se/grokbot-bitwarden/release-assembly/v1",
        externalParameters: {
          sourceSha: options.sourceSha,
          targets: ["linux-x64", "linux-arm64"],
          track1CredentialProviderBitwardenEnabledDefault: false,
          track1GatesAttested: false,
        },
      },
      runDetails: {
        builder: { id: `https://github.com/${options.workflowRef}` },
        metadata: { adr0022RetentionBundle: "relink-retention-manifest.json" },
      },
    },
  };
  await writeFile(join(merged, "provenance.intoto.jsonl"), JSON.stringify(provenance) + "\n");

  // 4. Checksums over everything, provenance included.
  const checksums = (await digests(merged)).map(({ name, sha256 }) => `${sha256}  ${name}`);
  await writeFile(join(merged, "CHECKSUMS.sha256"), checksums.join("\n") + "\n");

  // 5. Retention copies.
  for (const file of RETENTION_FILES) await copyFile(join(merged, file), join(retention, file));

  return { files: checksums.length };
}

if (import.meta.main) {
  const [x64, arm64, merged, retention] = process.argv.slice(2);
  const { SOURCE_SHA: sourceSha, WORKFLOW_REF: workflowRef } = process.env;
  if (!x64 || !arm64 || !merged || !retention || !sourceSha || !workflowRef) {
    console.error(
      "Usage: SOURCE_SHA=... WORKFLOW_REF=... merge-release-bundle.ts <x64> <arm64> <merged> <retention>",
    );
    process.exit(2);
  }
  const { files } = await mergeReleaseBundle({
    x64,
    arm64,
    merged,
    retention,
    sourceSha,
    workflowRef,
  });
  console.log(`Merged release bundle: ${files} files checksummed, provenance written`);
}
