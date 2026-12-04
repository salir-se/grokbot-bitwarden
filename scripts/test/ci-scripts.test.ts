import { expect, test } from "bun:test";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { checkNativeSmoke } from "../ci/check-native-smoke.ts";
import { formatJobSummary, writeJobSummary } from "../ci/job-summary.ts";
import { mergeReleaseBundle, RETENTION_FILES } from "../ci/merge-release-bundle.ts";
import { track1DefaultOffViolations } from "../ci/track1-default-off.ts";

const root = resolve(import.meta.dir, "../..");

async function scratch<T>(prefix: string, body: (dir: string) => Promise<T>) {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  try {
    return await body(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

async function cli(script: string, args: string[], env: Record<string, string> = {}) {
  const child = Bun.spawn([process.execPath, join(root, "scripts/ci", script), ...args], {
    cwd: root,
    env: { ...process.env, GITHUB_STEP_SUMMARY: "", ...env },
    stdout: "pipe",
    stderr: "pipe",
  });
  const [code, out, err] = await Promise.all([
    child.exited,
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
  ]);
  return { code, text: out + err };
}

test("the Track 1 release gate passes on the real repository and names each broken guarantee", async () => {
  // Given: the repository's documented feature-flag defaults
  const document = await readFile(join(root, ".env.example.d/20-feature-flags.env"), "utf8");

  // When: the gate checks the real defaults
  // Then: nothing is reported
  expect(track1DefaultOffViolations(document)).toEqual([]);

  // And: a documented default of true is reported in plain language
  const flipped = document.replace(
    /^CREDENTIAL_PROVIDER_BITWARDEN_ENABLED=false$/m,
    "CREDENTIAL_PROVIDER_BITWARDEN_ENABLED=true",
  );
  expect(track1DefaultOffViolations(flipped)).toEqual([
    "CREDENTIAL_PROVIDER_BITWARDEN_ENABLED must default to false in .env.example.d/20-feature-flags.env",
  ]);

  // And: the command line reports PASS for the real repository
  expect(await cli("track1-default-off.ts", [])).toEqual({
    code: 0,
    text: "Track 1 default-off and Gates A-C attestation check: PASS\n",
  });
});

test("the native smoke check accepts only an inventory that proves no-system-Bun execution", async () => {
  await scratch("gbb-native-smoke-", async (dir) => {
    // Given: an assembled target directory with its artifact inventory
    const write = (value: unknown) =>
      writeFile(join(dir, "artifact-inventory-linux-x64.json"), JSON.stringify(value));

    // When: the inventory records a verified no-PATH run
    await write({ no_system_bun_execution: { verified: true } });

    // Then: the check passes
    expect(await checkNativeSmoke(dir, "linux-x64")).toBe(true);

    // And: a missing, false or absent attestation fails
    await write({ no_system_bun_execution: { verified: false } });
    expect(await checkNativeSmoke(dir, "linux-x64")).toBe(false);
    await write({});
    expect(await checkNativeSmoke(dir, "linux-x64")).toBe(false);
    expect(await checkNativeSmoke(dir, "linux-arm64")).toBe(false);

    // And: the command line exits non-zero with the target named
    expect(await cli("check-native-smoke.ts", [dir, "linux-x64"])).toEqual({
      code: 1,
      text: "linux-x64: native no-PATH execution smoke was not verified\n",
    });
    await write({ no_system_bun_execution: { verified: true } });
    expect(await cli("check-native-smoke.ts", [dir, "linux-x64"])).toEqual({
      code: 0,
      text: "linux-x64: native no-PATH execution smoke verified\n",
    });
    expect((await cli("check-native-smoke.ts", [dir, "linux-riscv"])).code).toBe(2);
  });
});

async function buildFixture(dir: string, arch: string, inventory: unknown) {
  const out = join(dir, `in-${arch}`);
  await mkdir(join(out, arch), { recursive: true });
  await writeFile(join(out, arch, "gbb-controller"), `controller-${arch}`);
  await writeFile(join(out, `artifact-inventory-${arch}.json`), JSON.stringify(inventory));
  await writeFile(join(out, `sbom-${arch}.spdx.json`), "{}");
  if (arch === "linux-x64") {
    await mkdir(join(out, "adr-0022"));
    for (const file of RETENTION_FILES.filter((name) => name.startsWith("adr-0022/")))
      await writeFile(join(out, file), file);
    for (const file of [
      "gbb-browser-receiver-mv3.zip",
      "grok-bitwarden-plugin.zip",
      "artifact-inventory-browser-receiver.json",
      "artifact-inventory-plugin.json",
      "sbom-browser-receiver-mv3.spdx.json",
      "sbom-grok-bitwarden-plugin.spdx.json",
    ])
      await writeFile(join(out, file), file);
  }
  return out;
}

const goodInventory = {
  no_system_bun_execution: { verified: true },
  track1_gate_status: {
    credential_provider_bitwarden_default: false,
    gates_a_to_c_attested: false,
  },
};

test("the release bundle merge combines both architectures with checksums, provenance and retention copies", async () => {
  await scratch("gbb-merge-", async (dir) => {
    // Given: verified x64 and arm64 build outputs
    const x64 = await buildFixture(dir, "linux-x64", goodInventory);
    const arm64 = await buildFixture(dir, "linux-arm64", goodInventory);
    const merged = join(dir, "merged");
    const retention = join(dir, "retention");

    // When: they are merged into one release bundle
    const result = await mergeReleaseBundle({
      x64,
      arm64,
      merged,
      retention,
      sourceSha: "a".repeat(40),
      workflowRef:
        "salir-se/grokbot-bitwarden/.github/workflows/release-assembly.yml@refs/tags/v0.1.0",
    });

    // Then: both binaries, shared assets and the provenance statement are present
    expect(await readFile(join(merged, "linux-arm64/gbb-controller"), "utf8")).toBe(
      "controller-linux-arm64",
    );
    expect(await readFile(join(merged, "grok-bitwarden-plugin.zip"), "utf8")).toBe(
      "grok-bitwarden-plugin.zip",
    );
    const provenance = JSON.parse(await readFile(join(merged, "provenance.intoto.jsonl"), "utf8"));
    expect(provenance.predicate.buildDefinition.externalParameters.sourceSha).toBe("a".repeat(40));
    expect(provenance.predicate.runDetails.builder.id).toBe(
      "https://github.com/salir-se/grokbot-bitwarden/.github/workflows/release-assembly.yml@refs/tags/v0.1.0",
    );
    expect(provenance.subject.map((entry: any) => entry.name)).not.toContain("CHECKSUMS.sha256");

    // And: every file except the checksum list itself is listed in CHECKSUMS.sha256
    const checksums = await readFile(join(merged, "CHECKSUMS.sha256"), "utf8");
    expect(checksums).toContain("  provenance.intoto.jsonl\n");
    expect(checksums).toContain("  linux-x64/gbb-controller\n");
    expect(result.files).toBe(checksums.trim().split("\n").length);

    // And: the retention bundle holds flat copies of the ADR-0022 records
    for (const file of RETENTION_FILES)
      expect(await Bun.file(join(retention, file.split("/").pop()!)).exists()).toBe(true);
  });
});

test("the release bundle merge refuses an architecture that broke a release guarantee", async () => {
  for (const [label, inventory, message] of [
    [
      "unverified",
      { ...goodInventory, no_system_bun_execution: { verified: false } },
      "Missing verified no-system-Bun execution attestation for linux-arm64",
    ],
    [
      "flag-on",
      {
        ...goodInventory,
        track1_gate_status: { credential_provider_bitwarden_default: true },
      },
      "Track 1 gate status violated in linux-arm64 inventory",
    ],
  ] as const) {
    await scratch(`gbb-merge-${label}-`, async (dir) => {
      // Given: an arm64 build whose inventory breaks a guarantee
      const x64 = await buildFixture(dir, "linux-x64", goodInventory);
      const arm64 = await buildFixture(dir, "linux-arm64", inventory);

      // When: the merge runs
      const merge = mergeReleaseBundle({
        x64,
        arm64,
        merged: join(dir, "merged"),
        retention: join(dir, "retention"),
        sourceSha: "b".repeat(40),
        workflowRef: "ref",
      });

      // Then: it stops and names the architecture and the guarantee
      await expect(merge).rejects.toThrow(message);
    });
  }
});

test("the release bundle merge refuses incomplete build outputs", async () => {
  await scratch("gbb-merge-incomplete-", async (dir) => {
    // Given: complete outputs from which one required file is then removed
    const x64 = await buildFixture(dir, "linux-x64", goodInventory);
    const arm64 = await buildFixture(dir, "linux-arm64", goodInventory);
    const options = { x64, arm64, sourceSha: "d".repeat(40), workflowRef: "ref" };
    const run = (name: string) =>
      mergeReleaseBundle({
        ...options,
        merged: join(dir, name),
        retention: join(dir, `r-${name}`),
      });

    // When: the arm64 SBOM is missing
    await rm(join(arm64, "sbom-linux-arm64.spdx.json"));
    // Then: the merge names it
    await expect(run("a")).rejects.toThrow("Missing SBOM for linux-arm64");

    // When: a shared asset built on x64 is missing
    await writeFile(join(arm64, "sbom-linux-arm64.spdx.json"), "{}");
    await rm(join(x64, "grok-bitwarden-plugin.zip"));
    // Then: the merge names the missing asset
    await expect(run("b")).rejects.toThrow("Missing shared release asset");
  });
});

test("the release bundle merge command line takes its source and builder from the environment", async () => {
  await scratch("gbb-merge-cli-", async (dir) => {
    // Given: verified build outputs and the runner's environment
    const x64 = await buildFixture(dir, "linux-x64", goodInventory);
    const arm64 = await buildFixture(dir, "linux-arm64", goodInventory);
    const args = [x64, arm64, join(dir, "merged"), join(dir, "retention")];

    // When: the command runs with and without its required environment
    const ok = await cli("merge-release-bundle.ts", args, {
      SOURCE_SHA: "c".repeat(40),
      WORKFLOW_REF: "ref",
    });
    const missing = await cli("merge-release-bundle.ts", args.slice(0, 2), {});

    // Then: a valid run reports what it wrote, and missing input is a usage error
    expect(ok.code).toBe(0);
    expect(ok.text).toMatch(/^Merged release bundle: \d+ files checksummed, provenance written\n$/);
    expect(missing.code).toBe(2);
  });
});

test("job summaries show each stage's outcome as a readable table", async () => {
  // Given: the results GitHub reports for a run's jobs
  const markdown = formatJobSummary("CI · Checks", [
    ["Docs", "success"],
    ["Static checks", "failure"],
    ["Tests", "skipped"],
    ["Odd", "cancelled"],
  ]);

  // When: the summary is rendered
  // Then: each stage gets a symbol and the overall verdict is stated first
  expect(markdown).toBe(
    [
      "### CI · Checks: failed",
      "",
      "| Stage | Result |",
      "| --- | --- |",
      "| Docs | ✅ success |",
      "| Static checks | ❌ failure |",
      "| Tests | ⏭️ skipped |",
      "| Odd | ⚠️ cancelled |",
      "",
    ].join("\n"),
  );
  expect(formatJobSummary("Ok", [["A", "success"]])).toStartWith("### Ok: passed\n");

  await scratch("gbb-summary-", async (dir) => {
    // And: the summary is appended to the step-summary file, and printed when there is none
    const file = join(dir, "summary.md");
    await writeJobSummary("Ok", [["A", "success"]], file);
    await writeJobSummary("Ok", [["B", "success"]], file);
    expect((await readFile(file, "utf8")).match(/### Ok/g)?.length).toBe(2);

    const printed = await cli("job-summary.ts", ["Release", "Build=success", "Publish=skipped"]);
    expect(printed.code).toBe(0);
    expect(printed.text).toContain("| Publish | ⏭️ skipped |");
    const written = await cli("job-summary.ts", ["T", "A=failure"], {
      GITHUB_STEP_SUMMARY: file,
    });
    expect(written).toEqual({ code: 0, text: "" });
    expect(await readFile(file, "utf8")).toContain("### T: failed");
    expect((await cli("job-summary.ts", ["T", "no-equals"])).code).toBe(2);
  });
});
