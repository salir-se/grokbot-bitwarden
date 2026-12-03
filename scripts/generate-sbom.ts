import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";

import { scanInstalledLicenses } from "./check-licenses.ts";

export interface NativeCandidateInput {
  readonly name: string;
  readonly repo: string;
  readonly pin: string;
  readonly definition_url: string;
  readonly declared_conditions: readonly string[];
  readonly license_route: string;
  readonly bun_patch_paths: readonly string[];
}

export interface CompilerArchiveInput {
  readonly arch: "x64" | "arm64";
  readonly url: string;
  readonly sha256: string;
  readonly bytes: number;
  readonly package_count: number;
  readonly classification: string;
  readonly installation_or_execution: boolean;
}

export interface CompilerPackageInput {
  readonly archive_arch: "x64" | "arm64";
  readonly archive_url: string;
  readonly archive_member: string;
  readonly package: string;
  readonly version: string;
  readonly source_package: string;
  readonly architecture: string;
  readonly sha256: string;
  readonly bytes: number;
  readonly library_members: readonly string[];
  readonly copyright: ReadonlyArray<{
    readonly member: string;
    readonly sha256: string;
    readonly bytes: number;
    readonly classification: string;
  }>;
}

export interface IcuRoleInput {
  readonly role: string;
  readonly version?: string;
  readonly repo?: string;
  readonly source_pin?: string;
  readonly recipe_url?: string;
  readonly source_archive_sha256?: string;
  readonly status: string;
  readonly source_rule_url?: string;
  readonly reported_version?: string;
  readonly reported_major_version?: string;
}

export interface LicenseAndHeaderInput {
  readonly component: string;
  readonly repo: string;
  readonly pin: string;
  readonly path: string;
  readonly url: string;
  readonly sha256: string;
  readonly bytes: number;
  readonly classification: string;
  readonly retrieval?: string;
  readonly git_blob_sha1?: string;
  readonly resolved_path?: string;
  readonly resolved_pin?: string;
}

export interface BunCandidateInputsManifest {
  readonly format_version: number;
  readonly kind: string;
  readonly verified_on: string;
  readonly scope: string;
  readonly is_complete_sbom: boolean;
  readonly proves_binary_retention: boolean;
  readonly bun: {
    readonly version: string;
    readonly source_pin: string;
    readonly license_inventory_url: string;
  };
  readonly native_candidates: readonly NativeCandidateInput[];
  readonly compiler_archives: readonly CompilerArchiveInput[];
  readonly compiler_packages: readonly CompilerPackageInput[];
  readonly icu_roles: readonly IcuRoleInput[];
  readonly license_and_header_inputs: readonly LicenseAndHeaderInput[];
}

export interface LockNpmPackage {
  readonly lockKey: string;
  readonly name: string;
  readonly version: string;
  readonly integrity: string;
  readonly license: string;
  readonly isDevOnly: boolean;
}

export interface ReleaseLicenseDataset {
  readonly rootName: string;
  readonly rootVersion: string;
  readonly rootLicense: string;
  readonly bunInputs: BunCandidateInputsManifest;
  readonly npmPackages: readonly LockNpmPackage[];
  readonly workspacePackages: ReadonlyArray<{
    readonly path: string;
    readonly name: string;
    readonly version: string;
    readonly license: string;
  }>;
}

export const BUN_OFFICIAL_UPSTREAM_ZIPS = {
  "linux-x64": {
    filename: "bun-linux-x64.zip",
    sha256: "94559b3b528995a49452f9f2404cec74f2efd7d06e0a000a8cd214b02c3666eb",
  },
  "linux-arm64": {
    filename: "bun-linux-aarch64.zip",
    sha256: "18656a3bf0ea5641f5796ae4213b75255579a70a0fded2f337933785568cdf84",
  },
} as const;

const KNOWN_OPTIONAL_LOCK_LICENSES: Readonly<Record<string, string>> = {
  fsevents: "MIT",
};

function inferLockPackageLicense(name: string, installedMap: ReadonlyMap<string, string>): string {
  const installed = installedMap.get(name);
  if (installed) {
    return installed;
  }
  if (name.startsWith("@esbuild/")) {
    return "MIT";
  }
  return KNOWN_OPTIONAL_LOCK_LICENSES[name] ?? "UNKNOWN";
}

function splitNameAndVersion(spec: string): { name: string; version: string } {
  const atIndex = spec.lastIndexOf("@");
  if (atIndex <= 0) {
    return { name: spec, version: "0.0.0" };
  }
  return { name: spec.slice(0, atIndex), version: spec.slice(atIndex + 1) };
}

function parseBunLockDependencies(lock: {
  workspaces?: Record<string, { dependencies?: Record<string, string> }>;
  packages?: Record<string, unknown[]>;
}): {
  runtimeNames: Set<string>;
  npmEntries: Array<{
    lockKey: string;
    name: string;
    version: string;
    integrity: string;
  }>;
} {
  const runtimeRootDeps = new Set<string>();
  for (const [wsPath, wsMeta] of Object.entries(lock.workspaces ?? {})) {
    if (wsPath === "") continue;
    for (const depName of Object.keys(wsMeta.dependencies ?? {})) {
      if (!depName.startsWith("@salir/")) {
        runtimeRootDeps.add(depName);
      }
    }
  }

  const pkgRecord = lock.packages ?? {};
  const npmByKey = new Map<
    string,
    { name: string; version: string; integrity: string; deps: string[] }
  >();
  for (const [lockKey, rawTuple] of Object.entries(pkgRecord)) {
    if (!Array.isArray(rawTuple) || typeof rawTuple[0] !== "string") continue;
    if (rawTuple[0].includes("@workspace:")) continue;
    const { name, version } = splitNameAndVersion(rawTuple[0]);
    const meta =
      rawTuple[2] && typeof rawTuple[2] === "object" && !Array.isArray(rawTuple[2])
        ? (rawTuple[2] as { dependencies?: Record<string, string> })
        : {};
    const integrity = typeof rawTuple[3] === "string" ? rawTuple[3] : "";
    npmByKey.set(lockKey, {
      name,
      version,
      integrity,
      deps: Object.keys(meta.dependencies ?? {}),
    });
  }

  const runtimeNames = new Set<string>(runtimeRootDeps);
  const queue = [...runtimeRootDeps];
  while (queue.length > 0) {
    const current = queue.pop()!;
    const entry = npmByKey.get(current);
    if (!entry) continue;
    for (const child of entry.deps) {
      if (!runtimeNames.has(child)) {
        runtimeNames.add(child);
        queue.push(child);
      }
    }
  }

  const npmEntries = [...npmByKey.entries()]
    .map(([lockKey, entry]) => ({
      lockKey,
      name: entry.name,
      version: entry.version,
      integrity: entry.integrity,
    }))
    .sort((a, b) => a.lockKey.localeCompare(b.lockKey));

  return { runtimeNames, npmEntries };
}

export async function loadReleaseLicenseDataset(
  rootDir = resolve(import.meta.dir, ".."),
): Promise<ReleaseLicenseDataset> {
  const rootPkg = (await Bun.file(join(rootDir, "package.json")).json()) as {
    name: string;
    version: string;
    license: string;
  };
  const bunInputs = (await Bun.file(
    join(rootDir, "docs/analysis/bun-1.4.5-runtime-candidate-inputs.json"),
  ).json()) as BunCandidateInputsManifest;
  const lockText = await readFile(join(rootDir, "bun.lock"), "utf8");
  const lock = Bun.JSONC.parse(lockText) as {
    workspaces?: Record<
      string,
      { name?: string; version?: string; dependencies?: Record<string, string> }
    >;
    packages?: Record<string, unknown[]>;
  };

  const nodeModulesDir = join(rootDir, "node_modules");
  const installedMap = new Map<string, string>();
  if (existsSync(nodeModulesDir)) {
    const { packages } = await scanInstalledLicenses(nodeModulesDir);
    for (const pkg of packages) {
      installedMap.set(pkg.name, pkg.license);
    }
  }

  const { runtimeNames, npmEntries } = parseBunLockDependencies(lock);
  const npmPackages: LockNpmPackage[] = npmEntries.map((entry) => ({
    lockKey: entry.lockKey,
    name: entry.name,
    version: entry.version,
    integrity: entry.integrity,
    license: inferLockPackageLicense(entry.name, installedMap),
    isDevOnly: !runtimeNames.has(entry.name),
  }));

  const workspacePackages: Array<{
    path: string;
    name: string;
    version: string;
    license: string;
  }> = [];
  for (const wsPath of Object.keys(lock.workspaces ?? {}).sort()) {
    if (wsPath === "") continue;
    const pkgJson = (await Bun.file(join(rootDir, wsPath, "package.json")).json()) as {
      name: string;
      version: string;
      license?: string;
    };
    workspacePackages.push({
      path: wsPath,
      name: pkgJson.name,
      version: pkgJson.version,
      license: pkgJson.license ?? rootPkg.license,
    });
  }

  return {
    rootName: rootPkg.name,
    rootVersion: rootPkg.version,
    rootLicense: rootPkg.license,
    bunInputs,
    npmPackages,
    workspacePackages,
  };
}

function matchingLicenseInputs(
  candidate: NativeCandidateInput,
  allInputs: readonly LicenseAndHeaderInput[],
): readonly LicenseAndHeaderInput[] {
  return allInputs
    .filter((entry) => entry.repo === candidate.repo && entry.pin === candidate.pin)
    .sort((a, b) => a.path.localeCompare(b.path));
}

export function generateThirdPartyNotices(dataset: ReleaseLicenseDataset): string {
  const lines: string[] = [];
  const { bunInputs, npmPackages, workspacePackages } = dataset;

  lines.push("================================================================================");
  lines.push("THIRD-PARTY SOFTWARE NOTICES AND INFORMATION");
  lines.push(`Product: ${dataset.rootName} v${dataset.rootVersion} (${dataset.rootLicense})`);
  lines.push(
    `Pinned Bun Runtime: ${bunInputs.bun.version}+${bunInputs.bun.source_pin.slice(0, 9)} (${bunInputs.bun.source_pin})`,
  );
  lines.push(`Candidate Input Source: docs/analysis/bun-1.4.5-runtime-candidate-inputs.json`);
  lines.push("================================================================================");
  lines.push("");
  lines.push("ARTIFACT SCOPE NOTICE (ADR-0022):");
  lines.push(
    "- Standalone Linux x64 and Linux arm64 executables (gbb-controller, gbb-authority) embed",
  );
  lines.push(
    "  the pinned Bun 1.4.5 runtime and are covered by Sections 1 through 6 below under the",
  );
  lines.push("  owner-selected narrow runtime qualification (docs/adr/0022).");
  lines.push(
    "- The browser receiver ZIP (gbb-browser-receiver-mv3.zip) and Grok Companion plugin ZIP",
  );
  lines.push(
    "  (grok-bitwarden-plugin.zip) contain JavaScript and static assets only; they do NOT",
  );
  lines.push("  embed Bun, WebKit, TinyCC, BoringSSL, or GNU compiler runtime libraries.");
  lines.push("");

  lines.push("--------------------------------------------------------------------------------");
  lines.push("SECTION 1: WORKSPACE & NPM JAVASCRIPT DEPENDENCIES (bun.lock)");
  lines.push("--------------------------------------------------------------------------------");
  lines.push("");
  lines.push("Workspace Packages:");
  for (const ws of workspacePackages) {
    lines.push(`- ${ws.name}@${ws.version} (${ws.path}) | License: ${ws.license}`);
  }
  lines.push("");
  lines.push(`Locked npm Packages (${npmPackages.length} entries from bun.lock):`);
  for (const pkg of npmPackages) {
    const scopeTag = pkg.isDevOnly ? "dev/tooling" : "runtime";
    lines.push(
      `- ${pkg.lockKey} -> ${pkg.name}@${pkg.version} | License: ${pkg.license} | Scope: ${scopeTag} | Integrity: ${pkg.integrity || "none"}`,
    );
  }
  lines.push("");

  lines.push("--------------------------------------------------------------------------------");
  lines.push(
    `SECTION 2: BUN ${bunInputs.bun.version} EMBEDDED NATIVE CANDIDATES (${bunInputs.native_candidates.length} entries)`,
  );
  lines.push("--------------------------------------------------------------------------------");
  lines.push(`Upstream License Inventory: ${bunInputs.bun.license_inventory_url}`);
  lines.push("");

  const sortedCandidates = [...bunInputs.native_candidates].sort((a, b) =>
    a.name.localeCompare(b.name),
  );
  for (const candidate of sortedCandidates) {
    lines.push(`[${candidate.name}]`);
    lines.push(`  Repository: ${candidate.repo}`);
    lines.push(`  Pinned Commit: ${candidate.pin}`);
    lines.push(`  Build Definition: ${candidate.definition_url}`);
    lines.push(`  License Route: ${candidate.license_route}`);
    if (candidate.declared_conditions.length > 0) {
      lines.push(`  Declared Conditions: ${candidate.declared_conditions.join("; ")}`);
    }
    if (candidate.bun_patch_paths.length > 0) {
      lines.push(`  Bun Patch Paths (${candidate.bun_patch_paths.length}):`);
      for (const patchPath of candidate.bun_patch_paths) {
        lines.push(`    - ${patchPath}`);
      }
    } else {
      lines.push("  Bun Patch Paths: none");
    }
    const legalInputs = matchingLicenseInputs(candidate, bunInputs.license_and_header_inputs);
    if (legalInputs.length > 0) {
      lines.push("  Inspected Legal / Header Texts:");
      for (const legal of legalInputs) {
        lines.push(
          `    - ${legal.path} (${legal.classification}, ${legal.bytes} bytes, sha256=${legal.sha256}): ${legal.url}`,
        );
      }
    }
    lines.push("");
  }

  lines.push("--------------------------------------------------------------------------------");
  lines.push("SECTION 3: OFFICIAL PREBUILT RUNTIME ICU 78.3 (unicode-org/icu)");
  lines.push("--------------------------------------------------------------------------------");
  for (const role of bunInputs.icu_roles) {
    lines.push(`- Role: ${role.role}`);
    if (role.version) lines.push(`  Version: ${role.version}`);
    if (role.repo) lines.push(`  Repository: ${role.repo}`);
    if (role.source_pin) lines.push(`  Source Pin: ${role.source_pin}`);
    if (role.recipe_url) lines.push(`  Recipe URL: ${role.recipe_url}`);
    if (role.source_archive_sha256)
      lines.push(`  Source Archive SHA-256: ${role.source_archive_sha256}`);
    if (role.reported_version) lines.push(`  Reported Version: ${role.reported_version}`);
    if (role.reported_major_version)
      lines.push(`  Reported Major Version: ${role.reported_major_version}`);
    if (role.source_rule_url) lines.push(`  Source Rule URL: ${role.source_rule_url}`);
    lines.push(`  Status: ${role.status}`);
  }
  const icuInputs = bunInputs.license_and_header_inputs.filter((i) =>
    i.component.startsWith("ICU"),
  );
  for (const icuInput of icuInputs) {
    lines.push(
      `  Legal Input: ${icuInput.path} (${icuInput.classification}, ${icuInput.bytes} bytes, sha256=${icuInput.sha256}): ${icuInput.url}`,
    );
    if (icuInput.resolved_path) {
      lines.push(
        `    Resolves pointer -> ${icuInput.resolved_path} @ ${icuInput.resolved_pin ?? icuInput.pin}`,
      );
    }
  }
  lines.push("");

  lines.push("--------------------------------------------------------------------------------");
  lines.push("SECTION 4: GNU COMPILER RUNTIME CANDIDATES (gcc-13 13.1.0-8ubuntu1~20.04.2)");
  lines.push("--------------------------------------------------------------------------------");
  lines.push("License: GPL-3.0-or-later WITH GCC-exception-3.1");
  lines.push(
    "Note: Evaluate GCC Runtime Library Exception 3.1 eligibility conditions per shipped target archive.",
  );
  lines.push("");
  for (const archive of [...bunInputs.compiler_archives].sort((a, b) =>
    a.arch.localeCompare(b.arch),
  )) {
    lines.push(
      `- Archive (${archive.arch}): ${archive.url} (${archive.bytes} bytes, sha256=${archive.sha256}, packages=${archive.package_count})`,
    );
  }
  lines.push("");
  for (const pkg of [...bunInputs.compiler_packages].sort((a, b) =>
    `${a.archive_arch}:${a.package}`.localeCompare(`${b.archive_arch}:${b.package}`),
  )) {
    lines.push(
      `- ${pkg.package} (${pkg.version}, ${pkg.architecture}, source=${pkg.source_package})`,
    );
    lines.push(`  Archive Member: ${pkg.archive_member} (sha256=${pkg.sha256})`);
    if (pkg.library_members.length > 0) {
      lines.push(`  Static Libraries: ${pkg.library_members.join(", ")}`);
    }
    for (const c of pkg.copyright) {
      lines.push(
        `  Package Copyright: ${c.member} (${c.classification}, ${c.bytes} bytes, sha256=${c.sha256})`,
      );
    }
  }
  lines.push("");
  const gccInputs = bunInputs.license_and_header_inputs.filter((i) =>
    i.component.startsWith("GCC"),
  );
  for (const gccInput of gccInputs) {
    lines.push(
      `- Canonical Upstream Text (${gccInput.path}): sha256=${gccInput.sha256} (${gccInput.url})`,
    );
  }
  lines.push("");

  lines.push("--------------------------------------------------------------------------------");
  lines.push("SECTION 5: ADDITIONAL IN-TREE, LLVM FALLBACK & BUN-IN-TREE CREDITS");
  lines.push("--------------------------------------------------------------------------------");
  const extraComponents = bunInputs.license_and_header_inputs.filter(
    (i) =>
      i.component === "Bun-in-tree" ||
      i.component.startsWith("LLVM") ||
      i.component === "WebKit-simdutf",
  );
  for (const item of extraComponents) {
    lines.push(
      `- [${item.component}] ${item.repo}@${item.pin} ${item.path} (${item.classification}, sha256=${item.sha256}): ${item.url}`,
    );
  }
  lines.push("");

  lines.push("--------------------------------------------------------------------------------");
  lines.push("SECTION 6: CORRESPONDING SOURCE & RELINK AVAILABILITY (ADR-0022)");
  lines.push("--------------------------------------------------------------------------------");
  lines.push(
    "Corresponding source pins, patches (including patches/tinycc/tcc.h.patch), official ICU 78.3",
  );
  lines.push(
    "correspondence records, and --compile-executable-path / Bun.build({ compile: { executablePath } })",
  );
  lines.push(
    "relink instructions are retained in packaging/adr-0022/relink-retention-manifest.json and",
  );
  lines.push(
    "packaging/adr-0022/official-icu-correspondence.json, and uploaded alongside release artifacts.",
  );
  lines.push("");

  return lines.join("\n");
}

function spdxSafeId(raw: string): string {
  return raw.replace(/[^A-Za-z0-9.-]/g, "-");
}

function deterministicUuid(seed: string): string {
  const hex = createHash("sha256").update(seed).digest("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

function npmPurl(name: string, version: string): string {
  if (name.startsWith("@")) {
    const [scope, pkg] = name.split("/");
    return `pkg:npm/${encodeURIComponent(scope!)}/${pkg}@${version}`;
  }
  return `pkg:npm/${name}@${version}`;
}

export type SbomArtifactTarget =
  "linux-x64" | "linux-arm64" | "browser-receiver-mv3" | "grok-bitwarden-plugin";

export interface SbomGenerationOptions {
  readonly target: SbomArtifactTarget;
  readonly dataset: ReleaseLicenseDataset;
  readonly timestamp?: string | undefined;
}

function selectRelevantNpmPackages(
  target: SbomArtifactTarget,
  dataset: ReleaseLicenseDataset,
): readonly LockNpmPackage[] {
  if (target === "grok-bitwarden-plugin") {
    return [];
  }
  if (target === "browser-receiver-mv3") {
    const browserDeps = new Set([
      "@hpke/core",
      "@hpke/common",
      "@noble/ciphers",
      "@noble/curves",
      "@noble/hashes",
    ]);
    return dataset.npmPackages.filter((pkg) => browserDeps.has(pkg.name));
  }
  // Standalone Linux executables bundle runtime JS dependencies + workspace packages.
  return dataset.npmPackages.filter((pkg) => !pkg.isDevOnly);
}

function selectRelevantWorkspaces(target: SbomArtifactTarget, dataset: ReleaseLicenseDataset) {
  if (target === "grok-bitwarden-plugin") {
    return [];
  }
  if (target === "browser-receiver-mv3") {
    return dataset.workspacePackages.filter(
      (ws) => ws.name === "@salir/gbb-browser-receiver" || ws.name === "@salir/gbb-common",
    );
  }
  return dataset.workspacePackages.filter(
    (ws) =>
      ws.name === "@salir/gbb-common" ||
      ws.name === "@salir/gbb-fill-executor" ||
      ws.name === "@salir/gbb-key-authority",
  );
}

function shortSpdxLicense(route: string): string {
  if (
    route === "MIT" ||
    route === "Apache-2.0" ||
    route === "BSD-2-Clause" ||
    route === "BSD-3-Clause" ||
    route === "Zlib"
  ) {
    return route;
  }
  if (route.startsWith("MIT OR Apache-2.0")) return "MIT OR Apache-2.0";
  if (route.startsWith("CC0-1.0 OR BSD-2-Clause")) return "CC0-1.0 OR BSD-2-Clause";
  if (route.startsWith("BSD-3-Clause OR GPL-2.0")) return "BSD-3-Clause OR GPL-2.0";
  if (route.includes("LGPL-2.1")) return "LGPL-2.1-or-later";
  if (route.includes("LGPL-2.0")) return "LGPL-2.0-or-later";
  return "NOASSERTION";
}

export function generateSpdxSbom(options: SbomGenerationOptions): Record<string, unknown> {
  const { target, dataset, timestamp = "2026-12-03T00:00:00Z" } = options;
  const isStandalone = target === "linux-x64" || target === "linux-arm64";
  const rootId = "SPDXRef-RootPackage";
  const packages: Array<Record<string, unknown>> = [
    {
      SPDXID: rootId,
      name: `grokbot-bitwarden-${target}`,
      versionInfo: dataset.rootVersion,
      downloadLocation: "NOASSERTION",
      filesAnalyzed: false,
      licenseConcluded: dataset.rootLicense,
      licenseDeclared: dataset.rootLicense,
      copyrightText: "NOASSERTION",
      comment: isStandalone
        ? `Standalone executable bundle for ${target} embedding Bun ${dataset.bunInputs.bun.version}+${dataset.bunInputs.bun.source_pin.slice(0, 9)}`
        : `JavaScript/asset-only bundle (${target}); zero Bun runtime embedded.`,
    },
  ];
  const relationships: Array<Record<string, string>> = [
    {
      spdxElementId: "SPDXRef-DOCUMENT",
      relatedSpdxElement: rootId,
      relationshipType: "DESCRIBES",
    },
  ];

  for (const ws of selectRelevantWorkspaces(target, dataset)) {
    const id = `SPDXRef-Workspace-${spdxSafeId(ws.name)}`;
    packages.push({
      SPDXID: id,
      name: ws.name,
      versionInfo: ws.version,
      downloadLocation: "NOASSERTION",
      filesAnalyzed: false,
      licenseConcluded: ws.license,
      licenseDeclared: ws.license,
      copyrightText: "NOASSERTION",
    });
    relationships.push({
      spdxElementId: rootId,
      relatedSpdxElement: id,
      relationshipType: "CONTAINS",
    });
  }

  for (const npmPkg of selectRelevantNpmPackages(target, dataset)) {
    const id = `SPDXRef-Npm-${spdxSafeId(npmPkg.lockKey)}-${spdxSafeId(npmPkg.version)}`;
    packages.push({
      SPDXID: id,
      name: npmPkg.name,
      versionInfo: npmPkg.version,
      downloadLocation: `https://registry.npmjs.org/${npmPkg.name}/-/${npmPkg.name.split("/").pop()}-${npmPkg.version}.tgz`,
      filesAnalyzed: false,
      licenseConcluded: npmPkg.license,
      licenseDeclared: npmPkg.license,
      copyrightText: "NOASSERTION",
      externalRefs: [
        {
          referenceCategory: "PACKAGE-MANAGER",
          referenceType: "purl",
          referenceLocator: npmPurl(npmPkg.name, npmPkg.version),
        },
      ],
    });
    relationships.push({
      spdxElementId: rootId,
      relatedSpdxElement: id,
      relationshipType: "DEPENDS_ON",
    });
  }

  if (isStandalone) {
    const upstream = BUN_OFFICIAL_UPSTREAM_ZIPS[target];
    const bunId = `SPDXRef-BunRuntime-${spdxSafeId(target)}`;
    packages.push({
      SPDXID: bunId,
      name: "bun-runtime",
      versionInfo: `${dataset.bunInputs.bun.version}+${dataset.bunInputs.bun.source_pin.slice(0, 9)}`,
      downloadLocation: `https://github.com/oven-sh/bun/releases/download/bun-v${dataset.bunInputs.bun.version}/${upstream.filename}`,
      filesAnalyzed: false,
      checksums: [{ algorithm: "SHA256", checksumValue: upstream.sha256 }],
      licenseConcluded: "MIT",
      licenseDeclared: "MIT",
      copyrightText: "NOASSERTION",
      comment: `Embedded Bun ${dataset.bunInputs.bun.version} runtime (${target}, gnu libc).`,
    });
    relationships.push({
      spdxElementId: rootId,
      relatedSpdxElement: bunId,
      relationshipType: "STATIC_LINK",
    });

    for (const candidate of [...dataset.bunInputs.native_candidates].sort((a, b) =>
      a.name.localeCompare(b.name),
    )) {
      const candId = `SPDXRef-Native-${spdxSafeId(candidate.name)}`;
      const license = shortSpdxLicense(candidate.license_route);
      packages.push({
        SPDXID: candId,
        name: candidate.name,
        versionInfo: candidate.pin,
        downloadLocation: `https://github.com/${candidate.repo}/tree/${candidate.pin}`,
        filesAnalyzed: false,
        licenseConcluded: license,
        licenseDeclared: license,
        copyrightText: "NOASSERTION",
        comment:
          candidate.declared_conditions.length > 0
            ? `Conditional (${candidate.declared_conditions.join(", ")}): ${candidate.license_route}`
            : candidate.license_route,
      });
      relationships.push({
        spdxElementId: bunId,
        relatedSpdxElement: candId,
        relationshipType: candidate.declared_conditions.includes("cfg => cfg.windows")
          ? "BUILD_TOOL_OF"
          : "STATIC_LINK",
      });
    }

    const gccArch = target === "linux-x64" ? "x64" : "arm64";
    const gccArchive = dataset.bunInputs.compiler_archives.find((a) => a.arch === gccArch);
    const gccId = `SPDXRef-Native-gcc-13-${gccArch}`;
    packages.push({
      SPDXID: gccId,
      name: "gcc-13",
      versionInfo: "13.1.0-8ubuntu1~20.04.2",
      downloadLocation: gccArchive?.url ?? "NOASSERTION",
      filesAnalyzed: false,
      ...(gccArchive
        ? { checksums: [{ algorithm: "SHA256", checksumValue: gccArchive.sha256 }] }
        : {}),
      licenseConcluded: "GPL-3.0-or-later WITH GCC-exception-3.1",
      licenseDeclared: "GPL-3.0-or-later WITH GCC-exception-3.1",
      copyrightText: "NOASSERTION",
      comment: "libgcc-13-dev, libstdc++-13-dev, gcc-13-base compiler runtime closure",
    });
    relationships.push({
      spdxElementId: bunId,
      relatedSpdxElement: gccId,
      relationshipType: "STATIC_LINK",
    });

    const icuOfficial = dataset.bunInputs.icu_roles.find(
      (r) => r.role === "official prebuilt runtime",
    );
    const icuId = "SPDXRef-Native-icu-78.3";
    packages.push({
      SPDXID: icuId,
      name: "icu",
      versionInfo: icuOfficial?.version ?? "78.3",
      downloadLocation: icuOfficial?.recipe_url ?? "NOASSERTION",
      filesAnalyzed: false,
      ...(icuOfficial?.source_archive_sha256
        ? { checksums: [{ algorithm: "SHA256", checksumValue: icuOfficial.source_archive_sha256 }] }
        : {}),
      licenseConcluded: "Unicode-3.0",
      licenseDeclared: "Unicode-3.0",
      copyrightText: "NOASSERTION",
      comment: `ICU 78.3 pin ${icuOfficial?.source_pin ?? "21d1eb0f306e1141c10931e914dfc038c06121da"}`,
    });
    relationships.push({
      spdxElementId: bunId,
      relatedSpdxElement: icuId,
      relationshipType: "STATIC_LINK",
    });
  }

  return {
    spdxVersion: "SPDX-2.3",
    dataLicense: "CC0-1.0",
    SPDXID: "SPDXRef-DOCUMENT",
    name: `grokbot-bitwarden-${target}-${dataset.rootVersion}`,
    documentNamespace: `https://salir.se/spdx/grokbot-bitwarden/${dataset.rootVersion}/${target}`,
    creationInfo: {
      created: timestamp,
      creators: ["Tool: grokbot-bitwarden-generate-sbom-0.1.0"],
      licenseListVersion: "3.25",
    },
    documentDescribes: [rootId],
    packages,
    relationships,
  };
}

export function generateCycloneDxSbom(options: SbomGenerationOptions): Record<string, unknown> {
  const { target, dataset, timestamp = "2026-12-03T00:00:00Z" } = options;
  const isStandalone = target === "linux-x64" || target === "linux-arm64";
  const rootRef = `pkg:generic/grokbot-bitwarden-${target}@${dataset.rootVersion}`;
  const components: Array<Record<string, unknown>> = [];
  const rootDeps: string[] = [];

  for (const ws of selectRelevantWorkspaces(target, dataset)) {
    const ref = `pkg:generic/${ws.name}@${ws.version}`;
    components.push({
      type: "library",
      "bom-ref": ref,
      name: ws.name,
      version: ws.version,
      licenses: [{ license: { id: ws.license } }],
    });
    rootDeps.push(ref);
  }

  for (const npmPkg of selectRelevantNpmPackages(target, dataset)) {
    const ref = npmPurl(npmPkg.name, npmPkg.version);
    components.push({
      type: "library",
      "bom-ref": ref,
      name: npmPkg.name,
      version: npmPkg.version,
      purl: ref,
      licenses: [{ license: { name: npmPkg.license } }],
    });
    rootDeps.push(ref);
  }

  const dependencies: Array<Record<string, unknown>> = [];

  if (isStandalone) {
    const upstream = BUN_OFFICIAL_UPSTREAM_ZIPS[target];
    const bunRef = `pkg:generic/bun-runtime@${dataset.bunInputs.bun.version}+${dataset.bunInputs.bun.source_pin.slice(0, 9)}?arch=${target}`;
    components.push({
      type: "platform",
      "bom-ref": bunRef,
      name: "bun-runtime",
      version: `${dataset.bunInputs.bun.version}+${dataset.bunInputs.bun.source_pin.slice(0, 9)}`,
      hashes: [{ alg: "SHA-256", content: upstream.sha256 }],
      licenses: [{ license: { id: "MIT" } }],
    });
    rootDeps.push(bunRef);

    const bunChildRefs: string[] = [];
    for (const candidate of [...dataset.bunInputs.native_candidates].sort((a, b) =>
      a.name.localeCompare(b.name),
    )) {
      const ref = `pkg:github/${candidate.repo}@${candidate.pin}#${candidate.name}`;
      components.push({
        type: "library",
        "bom-ref": ref,
        name: candidate.name,
        version: candidate.pin,
        licenses: [{ license: { name: candidate.license_route } }],
        properties: [
          { name: "gbb:native_candidate", value: "true" },
          ...(candidate.declared_conditions.length > 0
            ? [
                {
                  name: "gbb:declared_conditions",
                  value: candidate.declared_conditions.join("; "),
                },
              ]
            : []),
        ],
      });
      bunChildRefs.push(ref);
    }

    const gccArch = target === "linux-x64" ? "x64" : "arm64";
    const gccArchive = dataset.bunInputs.compiler_archives.find((a) => a.arch === gccArch);
    const gccRef = `pkg:deb/ubuntu/gcc-13@13.1.0-8ubuntu1~20.04.2?arch=${gccArch}`;
    components.push({
      type: "library",
      "bom-ref": gccRef,
      name: "gcc-13",
      version: "13.1.0-8ubuntu1~20.04.2",
      ...(gccArchive ? { hashes: [{ alg: "SHA-256", content: gccArchive.sha256 }] } : {}),
      licenses: [{ expression: "GPL-3.0-or-later WITH GCC-exception-3.1" }],
    });
    bunChildRefs.push(gccRef);

    const icuOfficial = dataset.bunInputs.icu_roles.find(
      (r) => r.role === "official prebuilt runtime",
    );
    const icuRef = `pkg:github/unicode-org/icu@${icuOfficial?.source_pin ?? "21d1eb0f306e1141c10931e914dfc038c06121da"}`;
    components.push({
      type: "library",
      "bom-ref": icuRef,
      name: "icu",
      version: icuOfficial?.version ?? "78.3",
      ...(icuOfficial?.source_archive_sha256
        ? { hashes: [{ alg: "SHA-256", content: icuOfficial.source_archive_sha256 }] }
        : {}),
      licenses: [{ license: { id: "Unicode-3.0" } }],
    });
    bunChildRefs.push(icuRef);

    dependencies.push({ ref: bunRef, dependsOn: bunChildRefs });
  }

  dependencies.unshift({ ref: rootRef, dependsOn: rootDeps });

  return {
    bomFormat: "CycloneDX",
    specVersion: "1.5",
    serialNumber: `urn:uuid:${deterministicUuid(`${target}:${dataset.rootVersion}:${dataset.bunInputs.bun.source_pin}`)}`,
    version: 1,
    metadata: {
      timestamp,
      tools: [
        {
          vendor: "salir-se",
          name: "generate-sbom",
          version: dataset.rootVersion,
        },
      ],
      component: {
        type: "application",
        "bom-ref": rootRef,
        name: `grokbot-bitwarden-${target}`,
        version: dataset.rootVersion,
        licenses: [{ license: { id: dataset.rootLicense } }],
      },
    },
    components,
    dependencies,
  };
}

export const ALL_SBOM_TARGETS: readonly SbomArtifactTarget[] = [
  "linux-x64",
  "linux-arm64",
  "browser-receiver-mv3",
  "grok-bitwarden-plugin",
] as const;

export async function writeAllSboms(
  outdir: string,
  dataset: ReleaseLicenseDataset,
  targets: readonly SbomArtifactTarget[] = ALL_SBOM_TARGETS,
  timestamp?: string,
): Promise<string[]> {
  await mkdir(outdir, { recursive: true });
  const written: string[] = [];
  for (const target of targets) {
    const spdxPath = join(outdir, `sbom-${target}.spdx.json`);
    const cdxPath = join(outdir, `sbom-${target}.cdx.json`);
    await writeFile(
      spdxPath,
      JSON.stringify(generateSpdxSbom({ target, dataset, timestamp }), null, 2) + "\n",
    );
    await writeFile(
      cdxPath,
      JSON.stringify(generateCycloneDxSbom({ target, dataset, timestamp }), null, 2) + "\n",
    );
    written.push(spdxPath, cdxPath);
  }
  return written;
}

if (import.meta.main) {
  const rootDir = resolve(import.meta.dir, "..");
  const args = process.argv.slice(2);
  let writeNotices = false;
  let checkNotices = false;
  let outdir: string | undefined;

  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    if (arg === "--write-notices") writeNotices = true;
    else if (arg === "--check-notices") checkNotices = true;
    else if (arg === "--outdir" && args[i + 1]) outdir = resolve(args[++i]!);
    else if (arg.startsWith("--outdir=")) outdir = resolve(arg.slice("--outdir=".length));
    else {
      console.error(`Unsupported argument: ${arg}`);
      process.exit(1);
    }
  }

  const dataset = await loadReleaseLicenseDataset(rootDir);
  const noticesPath = join(rootDir, "packaging/adr-0022/THIRD_PARTY_NOTICES.txt");
  const generatedNotices = generateThirdPartyNotices(dataset);

  if (writeNotices) {
    await mkdir(dirname(noticesPath), { recursive: true });
    await writeFile(noticesPath, generatedNotices);
    console.log(`Wrote ${noticesPath}`);
  }

  if (checkNotices) {
    const existing = await readFile(noticesPath, "utf8").catch(() => "");
    if (existing !== generatedNotices) {
      console.error(
        "ERROR: packaging/adr-0022/THIRD_PARTY_NOTICES.txt drifted from bun-1.4.5-runtime-candidate-inputs.json / bun.lock. Run `bun run scripts/generate-sbom.ts --write-notices`.",
      );
      process.exit(1);
    }
    console.log(
      "OK: packaging/adr-0022/THIRD_PARTY_NOTICES.txt matches candidate inputs and bun.lock.",
    );
  }

  if (outdir) {
    const files = await writeAllSboms(outdir, dataset);
    console.log(`Generated ${files.length} SBOM files in ${outdir}`);
  }

  if (!writeNotices && !checkNotices && !outdir) {
    await writeAllSboms(resolve(rootDir, ".output/sboms"), dataset);
  }
}
