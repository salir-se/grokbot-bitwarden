import { expect, spyOn, test } from "bun:test";
import { mkdir, mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { buildFromArguments, buildWorkerArtifacts } from "../build-worker-artifacts.ts";
import { promotionVerifierCommand } from "./promotion-verifier.ts";

test("builds real Workers and the staging install site, validates their manifest and dry-runs the exact no-bundle promotion configs", async () => {
  // Given: the real configured Worker sources and a pinned local Wrangler, without a deployment token
  const scratch = await mkdtemp(join(tmpdir(), "gbb-worker-build-"));
  const sourceSha = "a".repeat(40);
  const artifact = join(scratch, "artifact");
  const config = join(scratch, "config");
  await mkdir(config);
  try {
    // When: credentialless bundling produces fixed artifacts and the actual workflow verifier consumes them
    const result = await buildWorkerArtifacts(
      resolve(import.meta.dir, "../.."),
      artifact,
      sourceSha,
    );
    const githubOutput = join(scratch, "github-output");
    const repeated = await buildFromArguments([sourceSha, join(scratch, "repeated")], githubOutput);
    expect(repeated.manifestSha256).toBe(result.manifestSha256);
    expect(await readFile(githubOutput, "utf8")).toBe(`manifest_sha256=${result.manifestSha256}\n`);
    expect((await readdir(artifact)).sort()).toEqual([
      "ap-relay.mjs",
      "install-assets",
      "install-site.mjs",
      "manifest.json",
      "mcp-plugin.mjs",
    ]);
    // And: the access-page footer is stamped from this artifact's source, not a mutable endpoint.
    expect((await readFile(join(artifact, "mcp-plugin.mjs"), "utf8")).includes(sourceSha)).toBe(
      true,
    );
    const child = Bun.spawn(promotionVerifierCommand, {
      stdout: "pipe",
      stderr: "pipe",
      env: {
        ...process.env,
        ARTIFACT_DIR: artifact,
        CONFIG_DIR: config,
        SOURCE_SHA: sourceSha,
        EXPECTED_MANIFEST_SHA256: result.manifestSha256,
        DRY_RUN: "true",
        TARGET_ENV: "staging",
        SOURCE_REF: "refs/heads/main",
        CF_ACCOUNT_ID: "",
        CF_D1_ID: "",
        CF_KV_ID: "",
      },
    });
    expect(await child.exited).toBe(0);

    // Then: all three exact verified bundles deploy-dry-run with trusted configs and no build hooks or credentials
    for (const worker of ["ap-relay", "mcp-plugin", "install-site"]) {
      const configFile = join(config, `${worker}.json`);
      const settings = JSON.parse(await readFile(configFile, "utf8"));
      if (worker === "install-site") expect(settings.assets.binding).toBe("ASSETS");
      else expect(settings.vars.APP_ENV).toBe(worker === "mcp-plugin" ? "staging" : "production");
      const deployment = Bun.spawn(
        ["wrangler", "deploy", "--no-bundle", "--dry-run", "--config", configFile],
        {
          cwd: scratch,
          stdout: "pipe",
          stderr: "pipe",
          env: { ...process.env, CLOUDFLARE_API_TOKEN: "", WRANGLER_SEND_METRICS: "false" },
        },
      );
      const output = new Response(deployment.stdout).text();
      const errors = new Response(deployment.stderr).text();
      const exit = await deployment.exited;
      if (exit !== 0) throw new Error(`Dry-run failed: ${await output} ${await errors}`);
      expect(exit).toBe(0);
      await Promise.all([output, errors]);
    }
  } finally {
    // And: no temporary bundles, config or local Worker state remains
    await rm(scratch, { recursive: true, force: true });
  }
}, 30_000);

test("refuses an invalid source identity or nonempty artifact directory before replacing artifacts", async () => {
  // Given: an existing reviewed artifact and an invalid source identity
  const scratch = await mkdtemp(join(tmpdir(), "gbb-worker-preserve-"));
  const artifact = join(scratch, "artifact");
  await mkdir(artifact);
  const existing = join(artifact, "manifest.json");
  await Bun.write(existing, "reviewed");
  const spawn = spyOn(Bun, "spawn").mockImplementation(() => {
    throw new Error("UNEXPECTED_BUILD_PROCESS");
  });
  try {
    // When: a caller supplies a malformed SHA or tries to overwrite that artifact directory
    await expect(buildFromArguments([])).rejects.toThrow("Usage:");
    await expect(
      buildWorkerArtifacts(resolve(import.meta.dir, "../.."), artifact, "main"),
    ).rejects.toThrow("INVALID_SOURCE_SHA");
    await expect(
      buildWorkerArtifacts(resolve(import.meta.dir, "../.."), artifact, "a".repeat(40)),
    ).rejects.toThrow("ARTIFACT_DIRECTORY_NOT_EMPTY");

    // Then: the earlier artifact is preserved instead of silently relabelled or replaced
    expect(await readFile(existing, "utf8")).toBe("reviewed");
    expect(spawn).not.toHaveBeenCalled();
  } finally {
    spawn.mockRestore();
    // And: temporary fixture data is removed
    await rm(scratch, { recursive: true, force: true });
  }
}, 10_000);
