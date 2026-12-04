/**
 * Release assembly: merge the x64 and arm64 build outputs into one release bundle.
 *
 * 1. Refuse an architecture whose inventory lost the no-system-Bun smoke or Track 1 default-off.
 * 2. Copy binaries, shared ZIPs, inventories, SBOMs and ADR-0022 records into `merged`.
 * 3. Write an in-toto/SLSA provenance statement over every merged file.
 * 4. Write CHECKSUMS.sha256 over every file (provenance included).
 * 5. Copy the ADR-0022 retention records, checksums and provenance flat into `retention`.
 *
 * Usage: SOURCE_SHA=<sha> WORKFLOW_REF=<ref> \
 *   bun scripts/ci/merge-release-bundle.ts <x64-dir> <arm64-dir> <merged-dir> <retention-dir>
 */
import { createHash } from "node:crypto";
import { copyFile, cp, mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join, relative, sep } from "node:path";

export const RETENTION_FILES = [
  "adr-0022/THIRD_PARTY_NOTICES.txt",
  "adr-0022/official-icu-correspondence.json",
  "adr-0022/relink-retention-manifest.json",
  "adr-0022/bun-1.4.5-runtime-candidate-inputs.json",
  "adr-0022/bun-1.4.5-runtime-relink-evidence.json",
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

async function walk(directory: string, base = directory): Promise<string[]> {
  const files: string[] = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) files.push(...(await walk(path, base)));
    else if (entry.isFile()) files.push(relative(base, path).split(sep).join("/"));
  }
  return files.sort();
}

async function digests(directory: string) {
  const result: Array<{ name: string; sha256: string }> = [];
  for (const name of await walk(directory))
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

  // 2. Copy per-architecture and shared assets.
  await mkdir(join(merged, "adr-0022"), { recursive: true });
  await mkdir(retention, { recursive: true });
  for (const [arch, directory] of Object.entries(sources)) {
    await cp(join(directory, arch), join(merged, arch), { recursive: true });
    const names = (await readdir(directory)).filter(
      (name) => name === `artifact-inventory-${arch}.json` || name.startsWith(`sbom-${arch}.`),
    );
    if (!names.some((name) => name.startsWith("sbom-")))
      throw new Error(`Missing SBOM for ${arch}`);
    for (const name of names) await copyFile(join(directory, name), join(merged, name));
  }
  const x64Names = await readdir(x64);
  for (const pattern of SHARED_FROM_X64) {
    const matches = x64Names.filter((name) => pattern.test(name));
    if (!matches.length)
      throw new Error(`Missing shared release asset ${pattern.source} in x64 output`);
    for (const name of matches) await copyFile(join(x64, name), join(merged, name));
  }
  await cp(join(x64, "adr-0022"), join(merged, "adr-0022"), { recursive: true });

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
        metadata: { adr0022RetentionBundle: "adr-0022/relink-retention-manifest.json" },
      },
    },
  };
  await writeFile(join(merged, "provenance.intoto.jsonl"), JSON.stringify(provenance) + "\n");

  // 4. Checksums over everything, provenance included.
  const checksums = (await digests(merged)).map(({ name, sha256 }) => `${sha256}  ${name}`);
  await writeFile(join(merged, "CHECKSUMS.sha256"), checksums.join("\n") + "\n");

  // 5. Flat retention copies (copyFile fails loudly when a record is missing).
  for (const file of RETENTION_FILES)
    await copyFile(join(merged, file), join(retention, file.split("/").pop()!));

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
