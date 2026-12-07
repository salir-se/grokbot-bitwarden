import { expect, test } from "bun:test";
import { cpSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import {
  assembleNpmPackage,
  buildPackageJson,
  findDisallowedTarballEntries,
  findProtectedTarballPaths,
  findSensitivePackageText,
  missingRequiredPackageFiles,
  normalizeVersion,
  NPM_PACKAGE_NAME,
  NPM_PUBLIC_REGISTRY,
  NPM_REPOSITORY_URL,
  REQUIRED_PACKAGE_FILES,
  runBuildCli,
} from "../build-npm-package.ts";
import { inspectNpmPackage, runSmokeCli } from "../smoke-npm-package.ts";

const root = resolve(import.meta.dir, "../..");
const repoVersion = (
  JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as { version: string }
).version;

test("a public companion manifest can be published without a private flag", () => {
  // Given: the Track 2 companion version a maintainer asked to pack
  const manifest = buildPackageJson("0.1.0");

  // When: the publishable manifest is built
  // Then: the public registry receives the companion and no private monorepo flag
  expect(manifest.name).toBe(NPM_PACKAGE_NAME);
  expect(manifest.version).toBe("0.1.0");
  expect(manifest.private).toBeUndefined();
  expect(manifest.license).toBe("Apache-2.0");
  expect(manifest.repository).toEqual({ type: "git", url: NPM_REPOSITORY_URL });
  expect(manifest.publishConfig).toEqual({
    registry: NPM_PUBLIC_REGISTRY,
    access: "public",
  });
  expect(JSON.stringify(manifest)).not.toContain("credential_provider_bitwarden");
  expect(JSON.stringify(manifest)).not.toContain("NPM_TOKEN");
});

test("version normalization keeps canonical versions and rejects padded or injected text", () => {
  // Given: versions a release tag or a local pack command might supply
  // When: each value is normalized for the package manifest
  // Then: stable and prerelease forms stay, and unsafe text is refused
  expect(normalizeVersion("v0.1.0")).toBe("0.1.0");
  expect(normalizeVersion(" 0.1.0-rc.1 ")).toBe("0.1.0-rc.1");
  for (const rejected of ["", "1.2", "v01.2.1", "1.2.3; exit 0", "v1.2.1\nexit 0", "latest"]) {
    expect(() => normalizeVersion(rejected)).toThrow(/Invalid package version/);
  }
});

test("the package contract names protected trees, native binaries, and a missing companion file", () => {
  // Given: a file list that mixes the companion with trees that must stay unpublished
  const files = [
    ...REQUIRED_PACKAGE_FILES,
    "secrets/prod.enc.json",
    ".env.global.enc.json",
    ".secrets/age.key",
    "packages/key-authority/src/index.ts",
    "node_modules/leftpad/index.js",
    "gbb-controller",
    "linux/gbb-authority",
  ];

  // When: the contract is applied to that list
  // Then: secrets and native binaries are named, and a complete companion is accepted
  expect(findProtectedTarballPaths(files)).toEqual([
    "secrets/prod.enc.json",
    ".env.global.enc.json",
    ".secrets/age.key",
    "packages/key-authority/src/index.ts",
  ]);
  expect(findDisallowedTarballEntries(files)).toEqual([
    "node_modules/leftpad/index.js",
    "gbb-controller",
    "linux/gbb-authority",
  ]);
  expect(missingRequiredPackageFiles(REQUIRED_PACKAGE_FILES)).toEqual([]);
  expect(missingRequiredPackageFiles(["README.md"])).toContain(".cursor-plugin/plugin.json");
  expect(
    findSensitivePackageText([
      { path: "README.md", text: "-----BEGIN PRIVATE KEY-----\nfixture\n" },
      { path: "note.txt", text: "NPM_TOKEN=fixture" },
    ]),
  ).toEqual(["README.md", "note.txt"]);
});

test("the pack and smoke commands stop when the version or tarball is unusable", async () => {
  // Given: a pack request without a version and a smoke request for an absent file
  // When: each command runs
  // Then: both stop before any registry publication
  const messages: string[] = [];
  const report = (message: string) => {
    messages.push(message);
  };
  expect(await runBuildCli(["--version", ""], root, report)).toBe(1);
  expect(await runSmokeCli(["/no/such/grokbot-bitwarden-package.tgz"], root, report)).toBe(1);
  expect(messages[0]).toContain("Invalid package version");
  expect(messages[1]).toContain("tarball not found");
});

test("assembly refuses a version that disagrees with the repository manifest", async () => {
  // Given: the repository manifest is the version lock
  // When: a pack is requested at a different version
  // Then: nothing is staged for publication
  await expect(assembleNpmPackage({ version: "9.9.9", repoRoot: root })).rejects.toThrow(
    /does not match package.json/,
  );
});

test("assembly refuses a companion tree that contains a protected path", async () => {
  // Given: a copy of the companion with an extra protected directory
  const scratch = await mkdtemp(join(tmpdir(), "gbb-npm-refuse-"));
  const pluginDir = join(scratch, "plugin");
  cpSync(join(root, "plugins/grok-bitwarden"), pluginDir, { recursive: true });
  mkdirSync(join(pluginDir, "secrets"));
  writeFileSync(join(pluginDir, "secrets/note.txt"), "fixture-path-only\n");

  try {
    // When: that tree is assembled
    // Then: the protected path stops the pack
    await expect(
      assembleNpmPackage({
        version: repoVersion,
        repoRoot: root,
        pluginDir,
        stageRoot: join(scratch, "stage"),
      }),
    ).rejects.toThrow(/protected content/);
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
});

test("the repository companion packs into a public tarball that passes its own smoke", async () => {
  // Given: the committed Track 2 plugin and the repository license
  const stage = await mkdtemp(join(tmpdir(), "gbb-npm-package-"));

  try {
    // When: the package is built at the repository version and inspected from the tarball
    const packed = await assembleNpmPackage({
      version: repoVersion,
      repoRoot: root,
      stageRoot: stage,
    });
    const inspected = await inspectNpmPackage(packed.tarball);

    // Then: the tarball is the public companion and contains no private monorepo tree
    expect(packed.tarball.endsWith(`/salir-grokbot-bitwarden-${repoVersion}.tgz`)).toBe(true);
    expect(inspected.manifest.name).toBe(NPM_PACKAGE_NAME);
    expect(inspected.manifest.private).toBeUndefined();
    expect(inspected.manifest.publishConfig).toEqual({
      registry: NPM_PUBLIC_REGISTRY,
      access: "public",
    });
    expect(inspected.plugin.ok).toBe(true);
    expect(
      inspected.files.some((file) => file.startsWith("packages/") || file.startsWith("secrets/")),
    ).toBe(false);
  } finally {
    await rm(stage, { recursive: true, force: true });
  }
}, 30_000);
