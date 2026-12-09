import { expect, test } from "bun:test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import {
  assemblePublicPackages,
  PUBLIC_PACKAGE_NAMES,
  smokePublicPackage,
} from "../public-packages.ts";
import {
  buildStagingWorkerConfig,
  publishStagingWorkers,
  STAGING_WORKER_NAMES,
} from "../publish-staging-workers.ts";

const root = resolve(import.meta.dir, "../..");

test("three public packages are assembled, smoked, and staged with OIDC", async () => {
  // Given: the repository version and the real npm release workflow
  const version = JSON.parse(readFileSync(join(root, "package.json"), "utf8")).version as string;
  const workflow = await Bun.file(join(root, ".github/workflows/npm-release.yml")).text();
  const stageRoot = await mkdtemp(join(tmpdir(), "gbb-public-packages-"));

  // When: the three packages are packed and the workflow text is read
  const packed = await assemblePublicPackages({ version, repoRoot: root, stageRoot });
  // Then: Chrome gets a numeric version while owners retain the full release label
  const extension = packed.find((entry) => entry.kind === "extension")!;
  const manifest = JSON.parse(readFileSync(join(extension.packageDir, "manifest.json"), "utf8"));
  expect(manifest.version).toBe(version.split("-")[0]);
  expect(manifest.version_name).toBe(version);
  const plugin = packed.find((entry) => entry.kind === "mcp")!;
  expect(readFileSync(join(plugin.packageDir, "README.md"), "utf8")).toContain(
    "@salir/grokbot-bitwarden-mcp",
  );

  // And: every distributed package preserves the project's required attribution
  for (const entry of packed)
    expect(readFileSync(join(entry.packageDir, "NOTICE"), "utf8")).toContain(
      "Copyright 2026 salir-se",
    );

  const smoked = [];
  for (const entry of packed) smoked.push(await smokePublicPackage(entry.tarball));
  await rm(stageRoot, { recursive: true, force: true });

  // Then: mcp, the browser extension, and the cli each smoke-test before they are staged with OIDC
  expect(packed.map((entry) => entry.name)).toEqual([...PUBLIC_PACKAGE_NAMES]);
  expect(smoked.map((entry) => entry.name)).toEqual([...PUBLIC_PACKAGE_NAMES]);
  expect(workflow).not.toMatch(/NPM_TOKEN|NPM_CONFIG_TOKEN|NPM_PUBLISH_TOKEN|secrets\./);
  expect(workflow).toContain("id-token: write");
  expect(workflow).toContain("ubuntu-24.04");
  for (const name of PUBLIC_PACKAGE_NAMES) {
    const file = name.replace("@", "").replace("/", "-");
    expect(workflow).toContain(`npm stage publish ".output/public-npm/`);
    expect(workflow).toContain(`${file}-$VERSION.tgz"`);
  }
  const smokeAt = workflow.indexOf("Smoke-test the public npm packages");
  const publishAt = workflow.indexOf("Stage on npm with OIDC for human approval");
  expect(smokeAt).toBeGreaterThan(0);
  expect(publishAt).toBeGreaterThan(smokeAt);
});

test("the cli, mcp descriptor, and extension service worker agree across two reads", async () => {
  // Given: the packed public packages
  const version = JSON.parse(readFileSync(join(root, "package.json"), "utf8")).version as string;
  const stageRoot = await mkdtemp(join(tmpdir(), "gbb-public-consumer-"));
  const packed = await assemblePublicPackages({ version, repoRoot: root, stageRoot });

  // When: a consumer outside the package's own suite reads each artifact twice
  const results = [];
  for (const entry of packed) results.push(await smokePublicPackage(entry.tarball));
  await rm(stageRoot, { recursive: true, force: true });
  const cli = results.find((entry) => entry.kind === "cli");
  const mcp = results.find((entry) => entry.kind === "mcp");
  const extension = results.find((entry) => entry.kind === "extension");

  // Then: both reads match, the version is public, and no credential material is present
  expect(cli?.reads).toEqual([cli?.reads[0], cli?.reads[0]]);
  expect(String(cli?.reads[0])).toContain(version);
  expect(String(cli?.reads[0])).not.toMatch(/password|token|secret|PRIVATE KEY/i);
  expect(mcp?.reads[0]).toEqual(mcp?.reads[1]);
  expect(mcp?.reads[0]).toMatchObject({
    kind: "mcp",
    name: "@salir/grokbot-bitwarden-mcp",
    version,
    secretHandling: "none",
  });
  expect(JSON.stringify(mcp?.reads[0])).not.toMatch(/password|session|seed|PRIVATE KEY/i);
  expect(extension?.reads).toEqual([
    { loaded: true, manifestVersion: 3 },
    { loaded: true, manifestVersion: 3 },
  ]);
});

test("local staging publication names only the staging workers and keeps closed flags closed", () => {
  // Given: staging resource ids supplied to the local publisher
  const shared = {
    accountId: "a".repeat(32),
    databaseId: "11111111-1111-4111-8111-111111111111",
    namespaceId: "b".repeat(32),
    bundleDir: "/bundles",
  };

  // When: the deploy configuration for both workers is built
  const configs = STAGING_WORKER_NAMES.map((name) =>
    buildStagingWorkerConfig({
      ...shared,
      name,
    }),
  );

  // Then: only the staging pair is named, and presence, oauth, and the tail worker stay off
  expect(configs.map((config) => config.name)).toEqual([...STAGING_WORKER_NAMES]);
  const text = JSON.stringify(configs);
  expect(text).not.toContain("production");
  expect(text).not.toContain("tail_consumers");
  expect(text).not.toContain("credential_provider_bitwarden");
  expect(text).not.toMatch(/oauth|OIDC|client_secret/i);
  expect(text).toContain('"PRESENCE_AUDIENCE":""');
  expect(text).toContain('"PRESENCE_CONTROLLERS":"{}"');

  // And: the companion binds the access page Durable Object, and the relay binds only its own
  const [relay, companion] = configs;
  expect(companion?.durable_objects).toEqual({
    bindings: [{ name: "PAIRING_SESSIONS", class_name: "PairingSessionDurableObject" }],
  });
  expect(companion?.migrations).toEqual([
    { tag: "v1-pairing-sessions", new_sqlite_classes: ["PairingSessionDurableObject"] },
  ]);
  expect(JSON.stringify(relay?.durable_objects)).not.toContain("PAIRING_SESSIONS");
});

test("the local staging command deploys the staging pair without a dry run or the token", async () => {
  // Given: staging resource ids and a stand-in for Wrangler
  const calls: string[][] = [];
  const token = "staging-token-fixture";
  const bundle = await mkdtemp(join(tmpdir(), "gbb-staging-bundles-"));

  // When: the local publisher runs
  const published = await publishStagingWorkers({
    sourceSha: "a".repeat(40),
    env: {
      CLOUDFLARE_API_TOKEN: token,
      CLOUDFLARE_ACCOUNT_ID: "a".repeat(32),
      CLOUDFLARE_D1_DATABASE_ID: "11111111-1111-4111-8111-111111111111",
      CLOUDFLARE_STATUS_KV_ID: "b".repeat(32),
    },
    prepareBundles: async (dir) => {
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, "ap-relay.mjs"), "export default {}\n");
      writeFileSync(join(dir, "mcp-plugin.mjs"), "export default {}\n");
    },
    run: async (args) => {
      calls.push(args);
      return { exitCode: 0, output: `Deployed ${args.at(-1)}` };
    },
  });
  await rm(bundle, { recursive: true, force: true });

  // Then: both staging workers are published for real, and the token stays out of the summary
  expect(published.workers).toEqual([...STAGING_WORKER_NAMES]);
  expect(calls).toHaveLength(2);
  for (const args of calls) {
    expect(args).toContain("deploy");
    expect(args).toContain("--no-bundle");
    expect(args).not.toContain("--dry-run");
  }
  expect(published.summary).toContain("grokbot-bitwarden-ap-relay-staging");
  expect(published.summary).toContain("grokbot-bitwarden-mcp-plugin-staging");
  expect(published.summary).not.toContain(token);
  expect(JSON.stringify(published.configs)).not.toContain("production");
});

test.each(["0.0.0-rc.1", "65536.1.1", "1.65536.1", "1.1.65536"])(
  "refuses an unrepresentable Chrome version before preparing packages: %s",
  async (version) => {
    // Given: a release version that Chrome cannot load
    // When: a maintainer prepares the public package set
    // Then: it refuses the version before creating any artifacts
    await expect(assemblePublicPackages({ version })).rejects.toThrow("Invalid extension version");
  },
);
