#!/usr/bin/env bun
/**
 * Assembles the public Track 2 companion as `@salir/grokbot-bitwarden`.
 *
 * The tarball contains the plugin bundle and the Apache-2.0 license. It omits
 * `private: true` so the npm CLI can publish it. Packing runs only from the CLI
 * or from `assembleNpmPackage`; importing this module from a test does not pack.
 */

import { execFileSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";

import { validatePluginBundle } from "./check-plugin-bundle.ts";

/** Published under the GitHub organization's npm scope. */
export const NPM_PACKAGE_NAME = "@salir/grokbot-bitwarden";

export const NPM_PUBLIC_REGISTRY = "https://registry.npmjs.org";

/** npm trusted publishing requires this repository URL to stay unchanged. */
export const NPM_REPOSITORY_URL = "git+https://github.com/salir-se/grokbot-bitwarden.git";

export const PACKAGE_STAGE_DIR = ".output/grokbot-bitwarden-npm";

/** Files the published tarball must contain. Paths are package-relative. */
export const REQUIRED_PACKAGE_FILES = [
  ".cursor-plugin/plugin.json",
  "mcp.json",
  "skills/bitwarden-companion/SKILL.md",
  "assets/logo.png",
  "README.md",
  "LICENSE",
  "package.json",
] as const;

const PROTECTED_PREFIXES = ["secrets/", ".secrets/", "packages/", "packaging/"] as const;

const NATIVE_BINARY_NAMES = new Set(["gbb-controller", "gbb-authority"]);

const TEXT_EXTENSIONS = new Set([".json", ".md", ".txt", ".yml", ".yaml", ""]);

const VERSION_PATTERN = /^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)(-[0-9A-Za-z.-]+)?$/;

const SENSITIVE_TEXT = [
  /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/,
  /NPM_TOKEN\s*=/,
  /credential_provider_bitwarden"\s*:\s*true/,
];

export interface PublishablePackageJson {
  name: string;
  version: string;
  description: string;
  keywords: string[];
  type: "module";
  license: string;
  repository: { type: "git"; url: string };
  homepage: string;
  bugs: { url: string };
  files: string[];
  publishConfig: { registry: string; access: "public" };
  /** Absent on purpose: npm refuses to publish a private package. */
  private?: undefined;
}

export interface AssembledNpmPackage {
  packageDir: string;
  tarball: string;
  files: string[];
}

export interface AssembleNpmPackageOptions {
  version: string;
  repoRoot?: string;
  pluginDir?: string;
  stageRoot?: string;
  licensePath?: string;
}

/** Validates a package version. A leading `v` is removed. Prereleases stay local-only. */
export function normalizeVersion(raw: string): string {
  const trimmed = raw.trim();
  const candidate = trimmed.startsWith("v") ? trimmed.slice(1) : trimmed;

  if (!VERSION_PATTERN.test(candidate)) {
    throw new Error(
      `Invalid package version: ${JSON.stringify(trimmed)} (expected X.Y.Z or vX.Y.Z)`,
    );
  }

  return candidate;
}

/** Builds the publishable manifest. The `private` field is omitted. */
export function buildPackageJson(version: string): PublishablePackageJson {
  return {
    name: NPM_PACKAGE_NAME,
    version,
    description:
      "Track 2 non-secret Bitwarden companion for Grok Bot and Cursor: setup guidance, log scrubbing, and bounded metadata diagnostics.",
    keywords: ["bitwarden", "grok-bot", "mcp", "cursor"],
    type: "module",
    license: "Apache-2.0",
    repository: { type: "git", url: NPM_REPOSITORY_URL },
    homepage: "https://github.com/salir-se/grokbot-bitwarden#readme",
    bugs: { url: "https://github.com/salir-se/grokbot-bitwarden/issues" },
    files: [".cursor-plugin", "assets", "skills", "mcp.json", "README.md", "LICENSE"],
    publishConfig: { registry: NPM_PUBLIC_REGISTRY, access: "public" },
  };
}

/** Returns protected repository paths that must not appear in the tarball. */
export function findProtectedTarballPaths(files: readonly string[]): string[] {
  return files.filter(
    (file) =>
      file.endsWith(".enc.json") ||
      PROTECTED_PREFIXES.some((prefix) => file === prefix.slice(0, -1) || file.startsWith(prefix)),
  );
}

/** Returns installed dependencies and native controller binaries. */
export function findDisallowedTarballEntries(files: readonly string[]): string[] {
  return files.filter((file) => {
    const base = file.slice(file.lastIndexOf("/") + 1);

    return (
      file === "node_modules" ||
      file.startsWith("node_modules/") ||
      file.startsWith(".github/") ||
      file.endsWith(".node") ||
      NATIVE_BINARY_NAMES.has(base)
    );
  });
}

/** Returns each required companion file absent from the staged list. */
export function missingRequiredPackageFiles(files: readonly string[]): string[] {
  return REQUIRED_PACKAGE_FILES.filter((required) => !files.includes(required));
}

/** Returns paths whose text carries a private key, an npm token, or native-provider enablement. */
export function findSensitivePackageText(
  entries: readonly { path: string; text: string }[],
): string[] {
  return entries
    .filter((entry) => SENSITIVE_TEXT.some((pattern) => pattern.test(entry.text)))
    .map((entry) => entry.path);
}

/** Recursively lists files under `dir` as package-relative paths. */
export function listPackageFiles(dir: string): string[] {
  const files: string[] = [];

  const walk = (relative: string): void => {
    const full = join(dir, relative);

    if (statSync(full).isDirectory()) {
      for (const entry of readdirSync(full)) {
        walk(relative.length > 0 ? `${relative}/${entry}` : entry);
      }
      return;
    }

    files.push(relative);
  };

  walk("");
  return files.sort();
}

function assertNoSymlinks(dir: string): void {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);

    if (entry.isSymbolicLink() || lstatSync(full).isSymbolicLink()) {
      throw new Error(`symlink refused: ${entry.name}`);
    }

    if (entry.isDirectory()) assertNoSymlinks(full);
  }
}

function isTextPath(file: string): boolean {
  const dot = file.lastIndexOf(".");
  const extension = dot >= 0 ? file.slice(dot).toLowerCase() : "";
  return TEXT_EXTENSIONS.has(extension) || file === "LICENSE" || file === "NOTICE";
}

function readRootVersion(repoRoot: string): string {
  const path = join(repoRoot, "package.json");
  const parsed = JSON.parse(readFileSync(path, "utf8")) as { version?: unknown };

  if (typeof parsed.version !== "string") {
    throw new Error("package.json has no version");
  }

  return parsed.version;
}

/** Copies the companion, writes the public manifest, and packs that directory. */
export async function assembleNpmPackage(
  options: AssembleNpmPackageOptions,
): Promise<AssembledNpmPackage> {
  const version = normalizeVersion(options.version);
  const repoRoot = options.repoRoot ?? resolve(import.meta.dir, "..");
  const rootVersion = readRootVersion(repoRoot);

  if (rootVersion !== version) {
    throw new Error(`Requested version ${version} does not match package.json (${rootVersion})`);
  }

  const pluginDir = options.pluginDir ?? join(repoRoot, "plugins/grok-bitwarden");
  const licensePath = options.licensePath ?? join(repoRoot, "LICENSE");
  const stageRoot = options.stageRoot ?? join(repoRoot, PACKAGE_STAGE_DIR);
  const packageDir = join(stageRoot, "package");

  if (!existsSync(pluginDir)) throw new Error(`plugin directory is missing: ${pluginDir}`);
  if (!existsSync(licensePath)) throw new Error(`LICENSE is missing: ${licensePath}`);
  assertNoSymlinks(pluginDir);

  rmSync(stageRoot, { recursive: true, force: true });
  mkdirSync(packageDir, { recursive: true });
  cpSync(pluginDir, packageDir, { recursive: true, dereference: true });
  cpSync(licensePath, join(packageDir, "LICENSE"));
  writeFileSync(
    join(packageDir, "package.json"),
    `${JSON.stringify(buildPackageJson(version), null, 2)}\n`,
  );

  const files = listPackageFiles(packageDir);
  const protectedPaths = findProtectedTarballPaths(files);
  const disallowed = findDisallowedTarballEntries(files);
  const missing = missingRequiredPackageFiles(files);
  const sensitive = findSensitivePackageText(
    files.filter(isTextPath).map((file) => ({
      path: file,
      text: readFileSync(join(packageDir, file), "utf8"),
    })),
  );

  if (protectedPaths.length > 0) {
    throw new Error(`protected content path shipped: ${protectedPaths.join(", ")}`);
  }

  if (disallowed.length > 0) {
    throw new Error(`disallowed package entry: ${disallowed.join(", ")}`);
  }

  if (missing.length > 0) {
    throw new Error(`required file missing: ${missing.join(", ")}`);
  }

  if (sensitive.length > 0) {
    throw new Error(`sensitive package text: ${sensitive.join(", ")}`);
  }

  const plugin = await validatePluginBundle(packageDir, { expectedVersion: version });

  if (!plugin.ok) {
    throw new Error(
      `plugin contract failed: ${plugin.issues.map((issue) => issue.code).join(", ")}`,
    );
  }

  const packedName =
    execFileSync("bun", ["pm", "pack", "--quiet"], {
      cwd: packageDir,
      encoding: "utf8",
    })
      .trim()
      .split("\n")
      .at(-1) ?? "";
  const tarball = packedName.startsWith("/") ? packedName : join(packageDir, packedName);

  if (!packedName || !existsSync(tarball)) {
    throw new Error("bun pm pack did not produce a tarball");
  }

  return { packageDir, tarball, files };
}

/** CLI entry. Returns a process status and writes the tarball path. */
export async function runBuildCli(
  argv: readonly string[],
  repoRoot = resolve(import.meta.dir, ".."),
  report: (message: string) => void = console.error,
): Promise<number> {
  try {
    const index = argv.indexOf("--version");
    const raw = index >= 0 ? (argv[index + 1] ?? "") : "";
    const packed = await assembleNpmPackage({ version: raw, repoRoot });
    console.log(`[npm-package] ${packed.tarball}`);
    return 0;
  } catch (error) {
    report(error instanceof Error ? error.message : String(error));
    return 1;
  }
}

if (import.meta.main) {
  process.exitCode = await runBuildCli(process.argv.slice(2));
}
