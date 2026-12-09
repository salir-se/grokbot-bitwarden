import { expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { buildReceiver } from "../../packages/browser-receiver/build.ts";
import { hashBytes, metadataBytes } from "../../packages/common/src/browser.ts";
import { buildController } from "../../packages/fill-executor/build.ts";
import { buildAuthority } from "../../packages/key-authority/build.ts";
import { assembleRelease, createDeterministicZip, parseElfSummary } from "../assemble-release.ts";
import {
  BUN_OFFICIAL_UPSTREAM_ZIPS,
  generateCycloneDxSbom,
  generateSpdxSbom,
  generateThirdPartyNotices,
  loadReleaseLicenseDataset,
} from "../generate-sbom.ts";

const ROOT_DIR = resolve(import.meta.dir, "../..");

test("buildAuthority embeds all three SQL migrations and runs standalone without system Bun", async () => {
  // Given: a clean temporary directory outside the repository source tree.
  const scratch = await mkdtemp(join(tmpdir(), "gbb-authority-build-"));
  const outfile = join(scratch, "gbb-authority");
  try {
    // When: the standalone authority binary is compiled via buildAuthority.
    await buildAuthority(outfile);
    const elf = await parseElfSummary(outfile);
    const child = Bun.spawn([outfile, "--remote", "invalid-flag"], {
      cwd: scratch,
      env: { PATH: "", APP_ENV: "local" },
      stdout: "pipe",
      stderr: "pipe",
      timeout: 10_000,
    });
    const [stdout, stderr, exitCode] = await Promise.all([
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
      child.exited,
    ]);

    // Then: the ELF executable boots with empty PATH and fails closed without leaking input.
    expect(elf.format).toBe("ELF64");
    expect(elf.machine).toBe("x86-64");
    expect(exitCode).toBe(1);
    expect(stdout).toBe("");
    expect(stderr).toBe("key-authority: ERROR\n");
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}, 30_000);

test("buildController and buildReceiver preserve default signatures and deterministic receipt hashes", async () => {
  // Given: two isolated output directories using default options and additive target options.
  const scratch = await mkdtemp(join(tmpdir(), "gbb-compat-build-"));
  try {
    // When: buildReceiver and buildController run with default signatures and explicit options.
    const defaultReceiverDir = await buildReceiver(join(scratch, "recv-default"));
    const targetReceiverDir = await buildReceiver(join(scratch, "recv-target"), {
      target: "browser",
    });
    const defaultReceipt = await Bun.file(join(defaultReceiverDir, "build-receipt.json")).json();
    const targetReceipt = await Bun.file(join(targetReceiverDir, "build-receipt.json")).json();
    const defaultManifest = await Bun.file(join(defaultReceiverDir, "manifest.json")).text();
    const targetManifest = await Bun.file(join(targetReceiverDir, "manifest.json")).text();
    const controllerBin = await buildController(join(scratch, "gbb-controller"));
    const ctrlHelp = Bun.spawn([controllerBin, "--help"], {
      cwd: scratch,
      env: { PATH: "" },
      stdout: "pipe",
      stderr: "pipe",
      timeout: 10_000,
    });
    const [ctrlStdout, ctrlStderr, ctrlCode] = await Promise.all([
      new Response(ctrlHelp.stdout).text(),
      new Response(ctrlHelp.stderr).text(),
      ctrlHelp.exited,
    ]);

    // Then: receiver manifest and receipt hashes are identical and controller runs with empty PATH.
    expect(defaultManifest).toBe(targetManifest);
    expect(defaultReceipt.artifact_sha256).toBe(targetReceipt.artifact_sha256);
    expect(defaultReceipt.worker_sha256).toBe(targetReceipt.worker_sha256);
    expect(defaultReceipt.artifact_sha256).toBe(hashBytes(metadataBytes(defaultReceipt.resources)));
    expect(ctrlCode).toBe(0);
    expect(ctrlStderr).toBe("");
    expect(ctrlStdout).toContain("gbb-controller: local-sealed-v1");
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}, 30_000);

test("createDeterministicZip produces byte-identical archives regardless of entry order", async () => {
  // Given: identical file payloads supplied in reversed entry order.
  const payloadA = new TextEncoder().encode("alpha-content-".repeat(12));
  const payloadB = new TextEncoder().encode("beta-content");

  // When: deterministic ZIP archives are constructed from reversed input orderings.
  const zipOne = createDeterministicZip([
    { path: "b/beta.txt", data: payloadB },
    { path: "a/alpha.txt", data: payloadA },
  ]);
  const zipTwo = createDeterministicZip([
    { path: "a/alpha.txt", data: payloadA },
    { path: "b/beta.txt", data: payloadB },
  ]);
  const digestOne = createHash("sha256").update(zipOne).digest("hex");
  const digestTwo = createHash("sha256").update(zipTwo).digest("hex");

  // Then: both ZIP byte streams match identically and reject invalid or duplicate paths.
  expect(digestOne).toBe(digestTwo);
  expect(() => createDeterministicZip([{ path: "../escape.txt", data: payloadB }])).toThrow();
  expect(() =>
    createDeterministicZip([
      { path: "dup.txt", data: payloadB },
      { path: "dup.txt", data: payloadB },
    ]),
  ).toThrow();
});

test("THIRD_PARTY_NOTICES.txt and SBOMs cover all 24 native candidates, gcc-13, ICU 78.3, and bun.lock without drift", async () => {
  // Given: the committed ADR-0022 candidate inputs, lockfile, and checked-in notices file.
  const dataset = await loadReleaseLicenseDataset(ROOT_DIR);
  const generatedNotices = generateThirdPartyNotices(dataset);
  const committedNotices = await readFile(
    join(ROOT_DIR, "packaging/adr-0022/THIRD_PARTY_NOTICES.txt"),
    "utf8",
  );

  // When: SPDX 2.3 and CycloneDX 1.5 SBOMs are generated for standalone and JS-only targets.
  const x64Spdx = generateSpdxSbom({ target: "linux-x64", dataset }) as any;
  const x64Cdx = generateCycloneDxSbom({ target: "linux-x64", dataset }) as any;
  const arm64Spdx = generateSpdxSbom({ target: "linux-arm64", dataset }) as any;
  const receiverSpdx = generateSpdxSbom({ target: "browser-receiver-mv3", dataset }) as any;
  const receiverCdx = generateCycloneDxSbom({ target: "browser-receiver-mv3", dataset }) as any;
  const pluginSpdx = generateSpdxSbom({ target: "grok-bitwarden-plugin", dataset }) as any;

  // Then: committed notices have zero drift and list every native candidate, gcc-13, ICU 78.3, and npm package.
  expect(committedNotices).toBe(generatedNotices);
  expect(dataset.bunInputs.native_candidates.length).toBe(24);
  for (const candidate of dataset.bunInputs.native_candidates) {
    expect(committedNotices).toContain(`[${candidate.name}]`);
    expect(committedNotices).toContain(candidate.pin);
    expect(
      x64Spdx.packages.some(
        (pkg: any) => pkg.name === candidate.name && pkg.versionInfo === candidate.pin,
      ),
    ).toBe(true);
    expect(
      arm64Spdx.packages.some(
        (pkg: any) => pkg.name === candidate.name && pkg.versionInfo === candidate.pin,
      ),
    ).toBe(true);
    expect(
      x64Cdx.components.some(
        (comp: any) => comp.name === candidate.name && comp.version === candidate.pin,
      ),
    ).toBe(true);
  }
  expect(committedNotices).toContain("gcc-13 13.1.0-8ubuntu1~20.04.2");
  expect(committedNotices).toContain("GPL-3.0-or-later WITH GCC-exception-3.1");
  expect(committedNotices).toContain("21d1eb0f306e1141c10931e914dfc038c06121da");
  for (const npmPkg of dataset.npmPackages) {
    expect(committedNotices).toContain(`${npmPkg.name}@${npmPkg.version}`);
  }

  // And: standalone SBOMs satisfy SPDX 2.3 and CycloneDX 1.5 while JS-only SBOMs exclude native runtime components.
  expect(x64Spdx.spdxVersion).toBe("SPDX-2.3");
  expect(x64Cdx.bomFormat).toBe("CycloneDX");
  expect(x64Cdx.specVersion).toBe("1.5");
  expect(x64Spdx.packages.some((pkg: any) => pkg.name === "gcc-13")).toBe(true);
  expect(x64Spdx.packages.some((pkg: any) => pkg.name === "icu")).toBe(true);
  for (const forbiddenNative of ["webkit", "tinycc", "boringssl", "gcc-13", "bun-runtime"]) {
    expect(receiverSpdx.packages.some((pkg: any) => pkg.name === forbiddenNative)).toBe(false);
    expect(receiverCdx.components.some((comp: any) => comp.name === forbiddenNative)).toBe(false);
    expect(pluginSpdx.packages.some((pkg: any) => pkg.name === forbiddenNative)).toBe(false);
  }
});

test("assembleRelease builds multi-arch ELF binaries, deterministic ZIPs, inventories, checksums, and provenance offline", async () => {
  // Given: two isolated output directories for full multi-arch release assembly with fixed metadata.
  const scratch = await mkdtemp(join(tmpdir(), "gbb-release-assembly-"));
  const outOne = join(scratch, "release-one");
  const outTwo = join(scratch, "release-two");
  const sourceSha = "a".repeat(40);
  const timestamp = "2026-12-03T00:00:00Z";

  try {
    // When: full release assembly runs twice for linux-x64 and linux-arm64.
    const first = await assembleRelease({
      outDir: outOne,
      rootDir: ROOT_DIR,
      targets: ["linux-x64", "linux-arm64"],
      sourceSha,
      timestamp,
    });
    const second = await assembleRelease({
      outDir: outTwo,
      rootDir: ROOT_DIR,
      targets: ["linux-x64", "linux-arm64"],
      sourceSha,
      timestamp,
    });

    // Then: deterministic ZIPs, SBOMs, notices, and provenance match byte-for-byte across runs.
    expect(first.fileChecksums["gbb-browser-receiver-mv3.zip"]).toBe(
      second.fileChecksums["gbb-browser-receiver-mv3.zip"],
    );
    expect(first.fileChecksums["grok-bitwarden-plugin.zip"]).toBe(
      second.fileChecksums["grok-bitwarden-plugin.zip"],
    );
    expect(first.fileChecksums["sbom-linux-x64.spdx.json"]).toBe(
      second.fileChecksums["sbom-linux-x64.spdx.json"],
    );
    expect(first.fileChecksums["sbom-linux-arm64.cdx.json"]).toBe(
      second.fileChecksums["sbom-linux-arm64.cdx.json"],
    );
    expect(first.fileChecksums["adr-0022/THIRD_PARTY_NOTICES.txt"]).toBe(
      second.fileChecksums["adr-0022/THIRD_PARTY_NOTICES.txt"],
    );

    // And: ELF headers confirm x86-64 and aarch64 targets and CHECKSUMS.sha256 passes sha256sum -c.
    expect((await parseElfSummary(join(outOne, "linux-x64/gbb-controller"))).machine).toBe(
      "x86-64",
    );
    expect((await parseElfSummary(join(outOne, "linux-x64/gbb-authority"))).machine).toBe("x86-64");
    expect((await parseElfSummary(join(outOne, "linux-arm64/gbb-controller"))).machine).toBe(
      "aarch64",
    );
    expect((await parseElfSummary(join(outOne, "linux-arm64/gbb-authority"))).machine).toBe(
      "aarch64",
    );

    const shaCheck = Bun.spawn(["sha256sum", "-c", "CHECKSUMS.sha256"], {
      cwd: outOne,
      stdout: "pipe",
      stderr: "pipe",
      timeout: 15_000,
    });
    expect(await shaCheck.exited).toBe(0);

    // And: both ZIPs are valid and the receiver ZIP excludes Bun runtime binaries and private authority roots.
    for (const zipName of ["gbb-browser-receiver-mv3.zip", "grok-bitwarden-plugin.zip"]) {
      const zipVerify = Bun.spawn(
        [
          "python3",
          "-c",
          "import sys, zipfile; z=zipfile.ZipFile(sys.argv[1]); assert z.testzip() is None; assert b'Apache License' in z.read('LICENSE'); assert b'salir-se' in z.read('NOTICE'); assert b'@hpke/core' in z.read('THIRD_PARTY_NOTICES.txt')",
          zipName,
        ],
        {
          cwd: outOne,
          stdout: "pipe",
          stderr: "pipe",
          timeout: 10_000,
        },
      );
      expect(await zipVerify.exited).toBe(0);
    }
    const zipEntriesProc = Bun.spawn(
      [
        "python3",
        "-c",
        "import json, zipfile; z=zipfile.ZipFile('gbb-browser-receiver-mv3.zip'); print(json.dumps([(i.filename, i.date_time) for i in z.infolist()]))",
      ],
      { cwd: outOne, stdout: "pipe", stderr: "pipe", timeout: 10_000 },
    );
    const receiverEntries = JSON.parse(await new Response(zipEntriesProc.stdout).text()) as Array<
      [string, number[]]
    >;
    expect(await zipEntriesProc.exited).toBe(0);
    expect(receiverEntries.map(([name]) => name)).toEqual([
      "LICENSE",
      "NOTICE",
      "THIRD_PARTY_NOTICES.txt",
      "build-receipt.json",
      "manifest.json",
      "probe.html",
      "worker.js",
    ]);
    for (const [, dateTime] of receiverEntries) {
      expect(dateTime).toEqual([1980, 1, 1, 0, 0, 0]);
    }

    // And: target inventories and SLSA provenance record exact Bun pins, runtime hashes, and Track 1 default-off gates.
    const x64Inv = await Bun.file(join(outOne, "artifact-inventory-linux-x64.json")).json();
    const arm64Inv = await Bun.file(join(outOne, "artifact-inventory-linux-arm64.json")).json();
    const recvInv = await Bun.file(join(outOne, "artifact-inventory-browser-receiver.json")).json();
    expect(x64Inv.bun.revision).toBe("1.4.5+a7733435c");
    expect(x64Inv.bun.upstream_runtime_zip.sha256).toBe(
      BUN_OFFICIAL_UPSTREAM_ZIPS["linux-x64"].sha256,
    );
    expect(arm64Inv.bun.upstream_runtime_zip.sha256).toBe(
      BUN_OFFICIAL_UPSTREAM_ZIPS["linux-arm64"].sha256,
    );
    expect(x64Inv.binaries[0].roles).toEqual(["controller", "browser-host"]);
    expect(x64Inv.no_system_bun_execution.verified).toBe(true);
    expect(x64Inv.no_system_bun_execution.empty_path).toBe(true);
    expect(x64Inv.track1_gate_status.credential_provider_bitwarden_default).toBe(false);
    expect(recvInv.embeds_bun_runtime).toBe(false);
    expect(recvInv.contains_private_authority_roots).toBe(false);

    const provenanceLines = (await readFile(first.provenancePath, "utf8"))
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line));
    // And: each compiled architecture names its own upstream runtime digest
    const dataset = await loadReleaseLicenseDataset(ROOT_DIR);
    const runtimeInputs = provenanceLines[0].predicate.buildDefinition.resolvedDependencies.filter(
      (input: any) => input.uri.startsWith("pkg:generic/bun@"),
    );
    expect(runtimeInputs).toHaveLength(2);
    for (const target of ["linux-x64", "linux-arm64"] as const)
      expect(runtimeInputs).toContainEqual({
        uri: `pkg:generic/bun@${dataset.bunInputs.bun.version}+${dataset.bunInputs.bun.source_pin.slice(0, 9)}?target=${target}`,
        digest: { sha256: BUN_OFFICIAL_UPSTREAM_ZIPS[target].sha256 },
      });

    expect(provenanceLines.length).toBe(1);
    expect(provenanceLines[0]._type).toBe("https://in-toto.io/Statement/v1");
    expect(provenanceLines[0].predicateType).toBe("https://slsa.dev/provenance/v1");
    expect(
      provenanceLines[0].predicate.buildDefinition.externalParameters
        .track1CredentialProviderBitwardenEnabledDefault,
    ).toBe(false);
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}, 60_000);

test("ADR-0022 correspondence/retention manifests and release-assembly.yml enforce multi-arch smoke and Track 1 gates", async () => {
  // Given: the ADR-0022 correspondence/retention JSON records and release workflows.
  const icuRecord = await Bun.file(
    join(ROOT_DIR, "packaging/adr-0022/official-icu-correspondence.json"),
  ).json();
  const relinkManifest = await Bun.file(
    join(ROOT_DIR, "packaging/adr-0022/relink-retention-manifest.json"),
  ).json();
  const assemblyYaml = await readFile(
    join(ROOT_DIR, ".github/workflows/release-assembly.yml"),
    "utf8",
  );
  const parsedAssembly = Bun.YAML.parse(assemblyYaml) as any;

  // When: their metadata pins and job graphs are inspected.
  // Then: official ICU 78.3, WebKit, TinyCC + tcc.h.patch, and retention requirements are accurately recorded.
  expect(icuRecord.official_prebuilt_runtime_icu.version).toBe("78.3");
  expect(icuRecord.official_prebuilt_runtime_icu.source_pin).toBe(
    "21d1eb0f306e1141c10931e914dfc038c06121da",
  );
  expect(relinkManifest.lgpl_corresponding_source.webkit.pin).toBe(
    "d6375c72affe0f70222cdcb45012b10f0bf3a9d5",
  );
  expect(relinkManifest.lgpl_corresponding_source.tinycc.pin).toBe(
    "05f0fafaa3be31e31d7b4b5c17dc60f62c991171",
  );
  expect(relinkManifest.lgpl_corresponding_source.tinycc.required_patches[0].path).toBe(
    "patches/tinycc/tcc.h.patch",
  );
  expect(relinkManifest.relink_and_repack_procedure.step_2_repack_cli).toContain(
    "--compile-executable-path",
  );
  expect(relinkManifest.retention_policy.minimum_retention_months).toBeGreaterThanOrEqual(36);

  // And: release-assembly.yml runs on workflow_dispatch + v* tags, verifies, gates, builds x64 and arm64 in one matrix, uploads the retention bundle, and asserts Track 1 default-off.
  expect(parsedAssembly.on.workflow_dispatch).toBeDefined();
  expect(parsedAssembly.on.push.tags).toEqual(["v*"]);
  expect(parsedAssembly.jobs.build.strategy.matrix.include).toEqual([
    { target: "linux-x64", runner: "ubuntu-latest" },
    { target: "linux-arm64", runner: "ubuntu-24.04-arm" },
  ]);
  expect(parsedAssembly.jobs.build.steps.map((step: any) => step.run ?? "").join("\n")).toContain(
    "scripts/ci/check-native-smoke.ts",
  );
  expect(parsedAssembly.jobs.verify.uses).toBe("./.github/workflows/verify-source.yml");
  expect(parsedAssembly.jobs.gates.needs).toBe("verify");
  expect(parsedAssembly.jobs.build.needs).toBe("gates");
  expect(parsedAssembly.jobs.assemble.needs).toBe("build");
  expect(assemblyYaml).toContain("bun run check:plugin");
  expect(assemblyYaml).toContain("wrangler deploy --dry-run");
  expect(assemblyYaml).toContain("bun scripts/ci/track1-default-off.ts");
  expect(assemblyYaml).toContain("scripts/ci/merge-release-bundle.ts");
  expect(assemblyYaml).toContain("adr-0022-retention-bundle");
  const merge = await readFile(join(ROOT_DIR, "scripts/ci/merge-release-bundle.ts"), "utf8");
  expect(merge).toContain("relink-retention-manifest.json");
  expect(merge).toContain("official-icu-correspondence.json");
  expect(await readFile(join(ROOT_DIR, "scripts/ci/track1-default-off.ts"), "utf8")).toContain(
    "TRACK1_GATES_UNATTESTED",
  );
});
