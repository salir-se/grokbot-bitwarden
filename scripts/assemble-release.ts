import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import {
  chmod,
  copyFile,
  lstat,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve, sep } from "node:path";

import { bundledNotices } from "../packages/browser-receiver/build-hosted.ts";
import { buildReceiver } from "../packages/browser-receiver/build.ts";
import { buildController } from "../packages/fill-executor/build.ts";
import { buildAuthority, REQUIRED_AUTHORITY_MIGRATIONS } from "../packages/key-authority/build.ts";
import { validatePluginBundle } from "./check-plugin-bundle.ts";
import { createDeterministicZip, type ZipEntryInput } from "./deterministic-zip.ts";
import {
  BUN_OFFICIAL_UPSTREAM_ZIPS,
  generateThirdPartyNotices,
  loadReleaseLicenseDataset,
  type SbomArtifactTarget,
  writeAllSboms,
} from "./generate-sbom.ts";

// Re-exported for existing callers; the writer itself lives in a dependency-free module.
export { crc32, createDeterministicZip, type ZipEntryInput } from "./deterministic-zip.ts";

export type ReleaseArchTarget = "linux-x64" | "linux-arm64";

export interface ElfSummary {
  readonly format: "ELF64";
  readonly endianness: "little";
  readonly machine: "x86-64" | "aarch64" | "unknown";
  readonly machineCode: number;
}

export interface AssembleReleaseOptions {
  readonly outDir: string;
  readonly rootDir?: string | undefined;
  readonly targets?: readonly ReleaseArchTarget[] | undefined;
  readonly x64RuntimePath?: string | undefined;
  readonly arm64RuntimePath?: string | undefined;
  readonly sourceSha?: string | undefined;
  readonly timestamp?: string | undefined;
  readonly skipSmoke?: boolean | undefined;
  readonly verifyNotices?: boolean | undefined;
}

export interface AssembleReleaseResult {
  readonly outDir: string;
  readonly sourceSha: string;
  readonly targets: readonly ReleaseArchTarget[];
  readonly checksumsPath: string;
  readonly provenancePath: string;
  readonly receiverZipPath: string;
  readonly pluginZipPath: string;
  readonly inventories: readonly string[];
  readonly sboms: readonly string[];
  readonly fileChecksums: Readonly<Record<string, string>>;
}

export function sha256Hex(data: Uint8Array | string): string {
  return createHash("sha256").update(data).digest("hex");
}

export async function sha256File(path: string): Promise<{ size: number; sha256: string }> {
  const bytes = new Uint8Array(await readFile(path));
  return { size: bytes.byteLength, sha256: sha256Hex(bytes) };
}

export async function parseElfSummary(filePath: string): Promise<ElfSummary> {
  const handle = await Bun.file(filePath).slice(0, 24).arrayBuffer();
  const bytes = new Uint8Array(handle);
  if (
    bytes.byteLength < 20 ||
    bytes[0] !== 0x7f ||
    bytes[1] !== 0x45 ||
    bytes[2] !== 0x4c ||
    bytes[3] !== 0x46 ||
    bytes[4] !== 2 ||
    bytes[5] !== 1
  ) {
    throw new Error(`Invalid ELF64 little-endian binary: ${filePath}`);
  }
  const view = new DataView(handle);
  const machineCode = view.getUint16(18, true);
  const machine = machineCode === 0x3e ? "x86-64" : machineCode === 0xb7 ? "aarch64" : "unknown";
  return { format: "ELF64", endianness: "little", machine, machineCode };
}

async function collectRegularFilesSorted(baseDir: string, currentDir = baseDir): Promise<string[]> {
  const entries = (await readdir(currentDir, { withFileTypes: true })).sort((a, b) =>
    a.name.localeCompare(b.name),
  );
  const results: string[] = [];
  for (const entry of entries) {
    const abs = join(currentDir, entry.name);
    const stat = await lstat(abs);
    if (stat.isSymbolicLink()) {
      throw new Error(`Refusing symlink in release input directory: ${abs}`);
    }
    if (entry.isDirectory()) {
      results.push(...(await collectRegularFilesSorted(baseDir, abs)));
    } else if (entry.isFile()) {
      results.push(relative(baseDir, abs).split(sep).join("/"));
    }
  }
  return results.sort();
}

async function resolveSourceSha(rootDir: string, explicit?: string): Promise<string> {
  if (explicit) {
    if (!/^[0-9a-f]{40}$/.test(explicit)) {
      throw new Error(`Invalid sourceSha: ${explicit}`);
    }
    return explicit;
  }
  const envSha = process.env.GITHUB_SHA;
  if (envSha && /^[0-9a-f]{40}$/.test(envSha)) {
    return envSha;
  }
  try {
    const child = Bun.spawn(["git", "rev-parse", "HEAD"], {
      cwd: rootDir,
      stdout: "pipe",
      stderr: "pipe",
      timeout: 5_000,
    });
    const [out, code] = await Promise.all([new Response(child.stdout).text(), child.exited]);
    const trimmed = out.trim();
    if (code === 0 && /^[0-9a-f]{40}$/.test(trimmed)) {
      return trimmed;
    }
  } catch {
    // Fall through to deterministic synthetic hash when running outside a git checkout.
  }
  return "0".repeat(40);
}

function hostMatchesTarget(target: ReleaseArchTarget): boolean {
  if (process.platform !== "linux") return false;
  if (target === "linux-x64") return process.arch === "x64";
  return process.arch === "arm64";
}

async function runNoPathBinarySmoke(controllerBin: string, authorityBin: string) {
  const emptyCwd = await mkdtemp(join(tmpdir(), "gbb-release-smoke-"));
  try {
    const cleanEnv = { PATH: "", APP_ENV: "local", CONFIG_PROFILE: "local" };

    const ctrl = Bun.spawn([controllerBin, "--help"], {
      cwd: emptyCwd,
      env: cleanEnv,
      stdout: "pipe",
      stderr: "pipe",
      timeout: 10_000,
    });
    const [ctrlOut, ctrlErr, ctrlExit] = await Promise.all([
      new Response(ctrl.stdout).text(),
      new Response(ctrl.stderr).text(),
      ctrl.exited,
    ]);
    if (ctrlExit !== 0 || ctrlErr !== "" || !ctrlOut.includes("gbb-controller:")) {
      throw new Error(`Controller empty-PATH smoke failed (exit=${ctrlExit})`);
    }

    const auth = Bun.spawn([authorityBin, "--remote", "unsupported"], {
      cwd: emptyCwd,
      env: cleanEnv,
      stdout: "pipe",
      stderr: "pipe",
      timeout: 10_000,
    });
    const [authOut, authErr, authExit] = await Promise.all([
      new Response(auth.stdout).text(),
      new Response(auth.stderr).text(),
      auth.exited,
    ]);
    if (authExit !== 1 || authOut !== "" || authErr !== "key-authority: ERROR\n") {
      throw new Error(`Authority empty-PATH fail-closed smoke failed (exit=${authExit})`);
    }

    return {
      verified: true,
      host_arch: `${process.platform}-${process.arch}`,
      empty_path: true,
      no_source_tree_cwd: true,
      controller_help_exit: ctrlExit,
      authority_fail_closed_exit: authExit,
    };
  } finally {
    await rm(emptyCwd, { recursive: true, force: true });
  }
}

function resolveRuntimeCachePath(target: ReleaseArchTarget): string | undefined {
  if (target === "linux-x64" && process.platform === "linux" && process.arch === "x64") {
    return process.execPath;
  }
  const home = process.env.HOME;
  if (!home) return undefined;
  const cached = join(
    home,
    ".bun/install/cache",
    `bun-linux-${target === "linux-arm64" ? "aarch64" : "x64"}-v1.4.5`,
  );
  return existsSync(cached) ? cached : undefined;
}

export async function assembleRelease(
  options: AssembleReleaseOptions,
): Promise<AssembleReleaseResult> {
  const rootDir = resolve(options.rootDir ?? resolve(import.meta.dir, ".."));
  const outDir = resolve(options.outDir);
  const targets: readonly ReleaseArchTarget[] =
    options.targets && options.targets.length > 0 ? options.targets : ["linux-x64", "linux-arm64"];
  const sourceSha = await resolveSourceSha(rootDir, options.sourceSha);
  const timestamp = options.timestamp ?? "2026-12-03T00:00:00Z";

  await rm(outDir, { recursive: true, force: true });
  await mkdir(outDir, { recursive: true });

  const dataset = await loadReleaseLicenseDataset(rootDir);
  const expectedNotices = generateThirdPartyNotices(dataset);
  const repoNoticesPath = join(rootDir, "packaging/adr-0022/THIRD_PARTY_NOTICES.txt");
  if (options.verifyNotices !== false) {
    const actualNotices = await readFile(repoNoticesPath, "utf8").catch(() => "");
    if (actualNotices !== expectedNotices) {
      throw new Error(
        "THIRD_PARTY_NOTICES.txt drifted from bun-1.4.5-runtime-candidate-inputs.json / bun.lock",
      );
    }
  }

  const [lockStats, rootPkgStats, ctrlBuildStats, authBuildStats, recvBuildStats] =
    await Promise.all([
      sha256File(join(rootDir, "bun.lock")),
      sha256File(join(rootDir, "package.json")),
      sha256File(join(rootDir, "packages/fill-executor/build.ts")),
      sha256File(join(rootDir, "packages/key-authority/build.ts")),
      sha256File(join(rootDir, "packages/browser-receiver/build.ts")),
    ]);

  const inventories: string[] = [];

  for (const target of targets) {
    const targetDir = join(outDir, target);
    await mkdir(targetDir, { recursive: true });
    const compileTarget = target === "linux-x64" ? "bun-linux-x64" : "bun-linux-arm64";
    const compileExecutablePath =
      target === "linux-x64" ? options.x64RuntimePath : options.arm64RuntimePath;

    const controllerPath = join(targetDir, "gbb-controller");
    const authorityPath = join(targetDir, "gbb-authority");

    await buildController(controllerPath, {
      target: compileTarget,
      ...(compileExecutablePath ? { compileExecutablePath } : {}),
    });
    await buildAuthority(authorityPath, {
      target: compileTarget,
      ...(compileExecutablePath ? { compileExecutablePath } : {}),
    });
    await chmod(controllerPath, 0o755);
    await chmod(authorityPath, 0o755);

    const [ctrlStats, authStats, ctrlElf, authElf] = await Promise.all([
      sha256File(controllerPath),
      sha256File(authorityPath),
      parseElfSummary(controllerPath),
      parseElfSummary(authorityPath),
    ]);

    const expectedElfMachine = target === "linux-x64" ? "x86-64" : "aarch64";
    if (ctrlElf.machine !== expectedElfMachine || authElf.machine !== expectedElfMachine) {
      throw new Error(
        `Unexpected ELF machine for ${target}: controller=${ctrlElf.machine}, authority=${authElf.machine}`,
      );
    }

    const effectiveRuntimePath = compileExecutablePath ?? resolveRuntimeCachePath(target);
    const effectiveRuntimeDigest = effectiveRuntimePath
      ? (await sha256File(effectiveRuntimePath)).sha256
      : null;

    const smoke =
      !options.skipSmoke && hostMatchesTarget(target)
        ? await runNoPathBinarySmoke(controllerPath, authorityPath)
        : {
            verified: false,
            status: options.skipSmoke ? "skipped_by_flag" : "pending_native_target_runner",
            elf_machine: expectedElfMachine,
            cross_compiled_from: `${process.platform}-${process.arch}`,
          };

    const inventory = {
      format_version: 1,
      artifact_target: target,
      generated_at: timestamp,
      bun: {
        version: dataset.bunInputs.bun.version,
        revision: "1.4.5+a7733435c",
        source_pin: dataset.bunInputs.bun.source_pin,
        upstream_runtime_zip: BUN_OFFICIAL_UPSTREAM_ZIPS[target],
        compile_runtime_sha256: effectiveRuntimeDigest,
      },
      platform: {
        os: "linux",
        arch: target === "linux-x64" ? "x64" : "arm64",
        libc: "gnu",
        cpu_baseline: target === "linux-x64" ? "x86-64-v2" : "armv8-a",
      },
      compile_flags: ["--compile", `--target=${compileTarget}`],
      source_inputs: {
        source_sha: sourceSha,
        bun_lock_sha256: lockStats.sha256,
        root_package_json_sha256: rootPkgStats.sha256,
        controller_build_script_sha256: ctrlBuildStats.sha256,
        authority_build_script_sha256: authBuildStats.sha256,
      },
      binaries: [
        {
          name: "gbb-controller",
          path: `${target}/gbb-controller`,
          roles: ["controller", "browser-host"],
          size: ctrlStats.size,
          sha256: ctrlStats.sha256,
          elf: ctrlElf,
        },
        {
          name: "gbb-authority",
          path: `${target}/gbb-authority`,
          roles: ["key-authority"],
          size: authStats.size,
          sha256: authStats.sha256,
          elf: authElf,
          embedded_migrations: [...REQUIRED_AUTHORITY_MIGRATIONS],
        },
      ],
      no_system_bun_execution: smoke,
      sboms: {
        spdx: `sbom-${target}.spdx.json`,
        cyclonedx: `sbom-${target}.cdx.json`,
      },
      notices: "adr-0022/THIRD_PARTY_NOTICES.txt",
      track1_gate_status: {
        credential_provider_bitwarden_default: false,
        gates_a_to_c_attested: false,
        publication_authorized: false,
      },
    };

    const inventoryPath = join(outDir, `artifact-inventory-${target}.json`);
    await writeFile(inventoryPath, JSON.stringify(inventory, null, 2) + "\n");
    inventories.push(inventoryPath);
  }

  // Build deterministic browser receiver MV3 ZIP (JS-only, zero private authority roots/Bun runtime)
  const receiverScratch = await mkdtemp(join(tmpdir(), "gbb-release-receiver-"));
  const receiverZipPath = join(outDir, "gbb-browser-receiver-mv3.zip");
  try {
    await buildReceiver(receiverScratch);
    await copyFile(join(rootDir, "LICENSE"), join(receiverScratch, "LICENSE"));
    await copyFile(join(rootDir, "NOTICE"), join(receiverScratch, "NOTICE"));
    await writeFile(join(receiverScratch, "THIRD_PARTY_NOTICES.txt"), await bundledNotices());
    const receiverFiles = await collectRegularFilesSorted(receiverScratch);
    const receiverEntries: ZipEntryInput[] = [];
    const entryInventory: Array<{ path: string; size: number; sha256: string }> = [];

    for (const rel of receiverFiles) {
      const data = new Uint8Array(await readFile(join(receiverScratch, rel)));
      receiverEntries.push({ path: rel, data, mode: 0o644 });
      entryInventory.push({ path: rel, size: data.byteLength, sha256: sha256Hex(data) });
    }

    const receipt = JSON.parse(
      await readFile(join(receiverScratch, "build-receipt.json"), "utf8"),
    ) as {
      profile: string;
      production: boolean;
      worker_sha256: string;
      artifact_sha256: string;
    };
    if (receipt.production !== false || receipt.profile !== "local-synthetic-v1") {
      throw new Error(
        "Receiver release ZIP must not contain private authority roots or prod flags",
      );
    }

    const receiverZipBytes = createDeterministicZip(receiverEntries);
    await writeFile(receiverZipPath, receiverZipBytes);

    const receiverInventoryPath = join(outDir, "artifact-inventory-browser-receiver.json");
    await writeFile(
      receiverInventoryPath,
      JSON.stringify(
        {
          format_version: 1,
          artifact_target: "browser-receiver-mv3",
          generated_at: timestamp,
          source_sha: sourceSha,
          build_script_sha256: recvBuildStats.sha256,
          zip_path: "gbb-browser-receiver-mv3.zip",
          zip_size: receiverZipBytes.byteLength,
          zip_sha256: sha256Hex(receiverZipBytes),
          build_profile: receipt.profile,
          production: receipt.production,
          worker_sha256: receipt.worker_sha256,
          artifact_sha256: receipt.artifact_sha256,
          embeds_bun_runtime: false,
          contains_private_authority_roots: false,
          entries: entryInventory,
          sboms: {
            spdx: "sbom-browser-receiver-mv3.spdx.json",
            cyclonedx: "sbom-browser-receiver-mv3.cdx.json",
          },
        },
        null,
        2,
      ) + "\n",
    );
    inventories.push(receiverInventoryPath);
  } finally {
    await rm(receiverScratch, { recursive: true, force: true });
  }

  // Validate and build deterministic Grok Companion plugin ZIP
  const pluginDir = join(rootDir, "plugins/grok-bitwarden");
  const pluginCheck = await validatePluginBundle(pluginDir, {
    rootPackageJsonPath: join(rootDir, "package.json"),
  });
  if (!pluginCheck.ok) {
    throw new Error(
      `Plugin bundle validation failed: ${pluginCheck.issues.map((i) => `${i.code}:${i.file}`).join(", ")}`,
    );
  }

  const pluginFiles = await collectRegularFilesSorted(pluginDir);
  const pluginEntries: ZipEntryInput[] = [
    { path: "NOTICE", data: new Uint8Array(await readFile(join(rootDir, "NOTICE"))), mode: 0o644 },
    {
      path: "LICENSE",
      data: new Uint8Array(await readFile(join(rootDir, "LICENSE"))),
      mode: 0o644,
    },
    {
      path: "THIRD_PARTY_NOTICES.txt",
      data: new TextEncoder().encode(expectedNotices),
      mode: 0o644,
    },
  ];
  const pluginEntryInventory = pluginEntries.map(({ path, data }) => ({
    path,
    size: data.byteLength,
    sha256: sha256Hex(data),
  }));
  for (const rel of pluginFiles) {
    const data = new Uint8Array(await readFile(join(pluginDir, rel)));
    pluginEntries.push({ path: rel, data, mode: 0o644 });
    pluginEntryInventory.push({ path: rel, size: data.byteLength, sha256: sha256Hex(data) });
  }
  const pluginZipBytes = createDeterministicZip(pluginEntries);
  const pluginZipPath = join(outDir, "grok-bitwarden-plugin.zip");
  await writeFile(pluginZipPath, pluginZipBytes);

  const pluginManifest = JSON.parse(
    await readFile(join(pluginDir, ".cursor-plugin/plugin.json"), "utf8"),
  ) as {
    name: string;
    version: string;
    track: string;
    qualificationStatus: string;
  };
  const pluginInventoryPath = join(outDir, "artifact-inventory-plugin.json");
  await writeFile(
    pluginInventoryPath,
    JSON.stringify(
      {
        format_version: 1,
        artifact_target: "grok-bitwarden-plugin",
        generated_at: timestamp,
        source_sha: sourceSha,
        plugin_name: pluginManifest.name,
        version: pluginManifest.version,
        track: pluginManifest.track,
        qualificationStatus: pluginManifest.qualificationStatus,
        zip_path: "grok-bitwarden-plugin.zip",
        zip_size: pluginZipBytes.byteLength,
        zip_sha256: sha256Hex(pluginZipBytes),
        embeds_bun_runtime: false,
        entries: pluginEntryInventory,
        sboms: {
          spdx: "sbom-grok-bitwarden-plugin.spdx.json",
          cyclonedx: "sbom-grok-bitwarden-plugin.cdx.json",
        },
      },
      null,
      2,
    ) + "\n",
  );
  inventories.push(pluginInventoryPath);

  // Write SPDX 2.3 and CycloneDX 1.5 SBOMs
  const sbomTargets: SbomArtifactTarget[] = [
    ...targets,
    "browser-receiver-mv3",
    "grok-bitwarden-plugin",
  ];
  const sboms = await writeAllSboms(outDir, dataset, sbomTargets, timestamp);

  // Stage ADR-0022 corresponding-source / retention bundle
  const adrOutDir = join(outDir, "adr-0022");
  await mkdir(adrOutDir, { recursive: true });
  await writeFile(join(adrOutDir, "THIRD_PARTY_NOTICES.txt"), expectedNotices);
  const retentionCopies: ReadonlyArray<readonly [string, string]> = [
    ["packaging/adr-0022/official-icu-correspondence.json", "official-icu-correspondence.json"],
    ["packaging/adr-0022/relink-retention-manifest.json", "relink-retention-manifest.json"],
    [
      "docs/analysis/bun-1.4.5-runtime-candidate-inputs.json",
      "bun-1.4.5-runtime-candidate-inputs.json",
    ],
    [
      "docs/analysis/bun-1.4.5-runtime-relink-evidence.json",
      "bun-1.4.5-runtime-relink-evidence.json",
    ],
  ];
  for (const [srcRel, destName] of retentionCopies) {
    await copyFile(join(rootDir, srcRel), join(adrOutDir, destName));
  }

  // Generate provenance.intoto.jsonl binding all artifacts
  const preProvenanceFiles = await collectRegularFilesSorted(outDir);
  const subjects: Array<{ name: string; digest: { sha256: string } }> = [];
  for (const rel of preProvenanceFiles) {
    const stats = await sha256File(join(outDir, rel));
    subjects.push({ name: rel, digest: { sha256: stats.sha256 } });
  }

  const provenanceStatement = {
    _type: "https://in-toto.io/Statement/v1",
    subject: subjects,
    predicateType: "https://slsa.dev/provenance/v1",
    predicate: {
      buildDefinition: {
        buildType: "https://salir.se/grokbot-bitwarden/release-assembly/v1",
        externalParameters: {
          targets,
          sourceSha,
          track1CredentialProviderBitwardenEnabledDefault: false,
          track1GatesAttested: false,
        },
        resolvedDependencies: [
          {
            uri: `git+https://github.com/salir-se/grokbot-bitwarden@${sourceSha}`,
            digest: { sha1: sourceSha },
          },
          ...targets.map((target) => ({
            uri: `pkg:generic/bun@${dataset.bunInputs.bun.version}+${dataset.bunInputs.bun.source_pin.slice(0, 9)}?target=${target}`,
            digest: { sha256: BUN_OFFICIAL_UPSTREAM_ZIPS[target].sha256 },
          })),
        ],
      },
      runDetails: {
        builder: {
          id: process.env.GITHUB_WORKFLOW_REF
            ? `https://github.com/${process.env.GITHUB_WORKFLOW_REF}`
            : "local://scripts/assemble-release.ts",
        },
        metadata: {
          startedOn: timestamp,
          finishedOn: timestamp,
          adr0022RetentionBundle: "adr-0022/relink-retention-manifest.json",
        },
      },
    },
  };
  const provenancePath = join(outDir, "provenance.intoto.jsonl");
  await writeFile(provenancePath, JSON.stringify(provenanceStatement) + "\n");

  // Compute canonical CHECKSUMS.sha256 across all files (including provenance.intoto.jsonl)
  const allFiles = (await collectRegularFilesSorted(outDir)).filter(
    (rel) => rel !== "CHECKSUMS.sha256",
  );
  const fileChecksums: Record<string, string> = {};
  const checksumLines: string[] = [];
  for (const rel of allFiles) {
    const { sha256 } = await sha256File(join(outDir, rel));
    fileChecksums[rel] = sha256;
    checksumLines.push(`${sha256}  ${rel}`);
  }
  const checksumsPath = join(outDir, "CHECKSUMS.sha256");
  await writeFile(checksumsPath, checksumLines.join("\n") + "\n");

  return {
    outDir,
    sourceSha,
    targets,
    checksumsPath,
    provenancePath,
    receiverZipPath,
    pluginZipPath,
    inventories,
    sboms,
    fileChecksums,
  };
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  let outDir = resolve(import.meta.dir, "../.output/release");
  let targets: ReleaseArchTarget[] | undefined;
  let x64RuntimePath: string | undefined;
  let arm64RuntimePath: string | undefined;
  let sourceSha: string | undefined;
  let timestamp: string | undefined;
  let skipSmoke = false;

  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    if (arg === "--out" && args[i + 1]) outDir = resolve(args[++i]!);
    else if (arg.startsWith("--out=")) outDir = resolve(arg.slice("--out=".length));
    else if (arg === "--targets" && args[i + 1]) {
      targets = args[++i]!.split(",").filter(Boolean) as ReleaseArchTarget[];
    } else if (arg.startsWith("--targets=")) {
      targets = arg.slice("--targets=".length).split(",").filter(Boolean) as ReleaseArchTarget[];
    } else if (arg === "--x64-runtime" && args[i + 1]) x64RuntimePath = resolve(args[++i]!);
    else if (arg.startsWith("--x64-runtime="))
      x64RuntimePath = resolve(arg.slice("--x64-runtime=".length));
    else if (arg === "--arm64-runtime" && args[i + 1]) arm64RuntimePath = resolve(args[++i]!);
    else if (arg.startsWith("--arm64-runtime="))
      arm64RuntimePath = resolve(arg.slice("--arm64-runtime=".length));
    else if (arg === "--source-sha" && args[i + 1]) sourceSha = args[++i]!;
    else if (arg.startsWith("--source-sha=")) sourceSha = arg.slice("--source-sha=".length);
    else if (arg === "--timestamp" && args[i + 1]) timestamp = args[++i]!;
    else if (arg.startsWith("--timestamp=")) timestamp = arg.slice("--timestamp=".length);
    else if (arg === "--skip-smoke") skipSmoke = true;
    else {
      console.error(`Unsupported argument: ${arg}`);
      process.exit(1);
    }
  }

  if (targets?.some((t) => t !== "linux-x64" && t !== "linux-arm64")) {
    console.error("Supported targets are linux-x64 and linux-arm64.");
    process.exit(1);
  }

  const result = await assembleRelease({
    outDir,
    targets,
    x64RuntimePath,
    arm64RuntimePath,
    sourceSha,
    timestamp,
    skipSmoke,
  });
  console.log(
    `OK: Assembled release (${result.targets.join(", ")}) at ${result.outDir} (${Object.keys(result.fileChecksums).length} files checksummed).`,
  );
}
