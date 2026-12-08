/**
 * Release assembly: turn the merged build bundle into the files a release page publishes.
 *
 * The merged bundle (merge-release-bundle.ts) holds about 25 build outputs side by side. People
 * downloading a release need one file per audience, so this step publishes seven:
 *
 *   gbb-<version>-linux-x64.zip          controller + key authority, LICENSE, THIRD_PARTY_NOTICES.txt
 *   gbb-<version>-linux-arm64.zip        the same for arm64
 *   gbb-browser-receiver-<version>.zip   the Extension Credential Receiver (Chromium MV3)
 *   grok-bitwarden-plugin-<version>.zip  the Grok Bot companion plugin
 *   gbb-<version>-compliance.zip         every other merged file: SBOMs, inventories, ADR-0022
 *                                        records, and the bundle's own checksums and provenance
 *   gbb-<version>.intoto.jsonl           provenance whose subjects are the five files above
 *   SHA256SUMS                           checksums of the six files above
 *
 * Every archive is a ZIP, which opens on every operating system without extra tools. They are
 * built with the same reproducible writer as the extension ZIPs (sorted entries, fixed
 * timestamps), and executables keep mode 0755. The merged bundle itself is unchanged and stays
 * the retained evidence.
 *
 * Usage: bun scripts/ci/package-release-assets.ts <merged-dir> <out-dir> <version>
 */
import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { copyFile, mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { createDeterministicZip, type ZipEntryInput } from "../deterministic-zip.ts";

const ARCHES = ["linux-x64", "linux-arm64"] as const;
const BINARIES = ["gbb-controller", "gbb-authority"] as const;
const ZIPS = {
  "gbb-browser-receiver-mv3.zip": (version: string) => `gbb-browser-receiver-${version}.zip`,
  "grok-bitwarden-plugin.zip": (version: string) => `grok-bitwarden-plugin-${version}.zip`,
} as const;
const SEMVER = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z]+(?:\.[0-9A-Za-z]+)*)?$/;

export const publishedAssetNames = (version: string) => [
  ...ARCHES.map((arch) => `gbb-${version}-${arch}.zip`),
  ...Object.values(ZIPS).map((name) => name(version)),
  `gbb-${version}-compliance.zip`,
  `gbb-${version}.intoto.jsonl`,
  "SHA256SUMS",
];

export interface PackageOptions {
  merged: string;
  out: string;
  version: string;
  license: string;
}

const sha256 = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

/** Writes a reproducible ZIP whose entries all sit in one top-level `folder`. */
async function zip(target: string, folder: string, entries: ZipEntryInput[]) {
  const archive = createDeterministicZip(
    entries.map((entry) => ({ ...entry, path: `${folder}/${entry.path}` })),
  );
  await writeFile(target, archive, { flag: "wx" });
}

const bytes = async (path: string) => new Uint8Array(await readFile(path));

export async function packageReleaseAssets(options: PackageOptions) {
  const { merged, out, version, license } = options;
  if (!SEMVER.test(version)) throw new Error("Invalid release version");

  const present = new Set(await readdir(merged));
  const take = (name: string) => {
    if (!present.has(name)) throw new Error(`Missing release file ${name}`);
    present.delete(name);
    return join(merged, name);
  };
  // Fails if `out` exists: a release folder is never merged into an older one.
  await mkdir(out);

  const notices = await bytes(join(merged, "THIRD_PARTY_NOTICES.txt"));
  const licenseText = await bytes(license);
  for (const arch of ARCHES) {
    const folder = `gbb-${version}-${arch}`;
    const entries: ZipEntryInput[] = [
      { path: "LICENSE", data: licenseText },
      { path: "THIRD_PARTY_NOTICES.txt", data: notices },
    ];
    for (const binary of BINARIES)
      entries.push({ path: binary, data: await bytes(take(`${binary}-${arch}`)), mode: 0o755 });
    await zip(join(out, `${folder}.zip`), folder, entries);
  }
  for (const [built, published] of Object.entries(ZIPS))
    await copyFile(take(built), join(out, published(version)), constants.COPYFILE_EXCL);

  // Everything not published on its own travels in the compliance archive.
  const compliance: ZipEntryInput[] = [];
  for (const name of [...present].sort())
    compliance.push({ path: name, data: await bytes(take(name)) });
  await zip(join(out, `gbb-${version}-compliance.zip`), `gbb-${version}-compliance`, compliance);

  const digests = async () => {
    const result: Array<{ name: string; sha256: string }> = [];
    for (const name of (await readdir(out)).sort())
      result.push({ name, sha256: sha256(new Uint8Array(await readFile(join(out, name)))) });
    return result;
  };

  // Provenance for the downloads: the bundle's build parameters, these files as subjects.
  const bundle = JSON.parse(await readFile(join(merged, "provenance.intoto.jsonl"), "utf8"));
  const provenance = {
    ...bundle,
    subject: (await digests()).map(({ name, sha256 }) => ({ name, digest: { sha256 } })),
  };
  await writeFile(join(out, `gbb-${version}.intoto.jsonl`), JSON.stringify(provenance) + "\n", {
    flag: "wx",
  });

  const sums = (await digests()).map(({ name, sha256 }) => `${sha256}  ${name}`);
  await writeFile(join(out, "SHA256SUMS"), sums.join("\n") + "\n", { flag: "wx" });
  return { files: sums.length + 1 };
}

if (import.meta.main) {
  const [merged, out, version] = process.argv.slice(2);
  if (!merged || !out || !version) {
    console.error("Usage: package-release-assets.ts <merged-dir> <out-dir> <version>");
    process.exit(2);
  }
  const { files } = await packageReleaseAssets({
    merged,
    out,
    version,
    license: join(import.meta.dir, "../../LICENSE"),
  });
  console.log(`Packaged ${files} release files for ${version}`);
}
