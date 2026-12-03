#!/usr/bin/env bun
/**
 * Inspects the packed `@salir/grokbot-bitwarden` tarball before publication.
 *
 * The check extracts that tarball, confirms the public manifest, and runs the
 * Track 2 plugin contract. Registry publication stays in the hosted OIDC job.
 */

import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import {
  findDisallowedTarballEntries,
  findProtectedTarballPaths,
  listPackageFiles,
  missingRequiredPackageFiles,
  NPM_PACKAGE_NAME,
  NPM_PUBLIC_REGISTRY,
  NPM_REPOSITORY_URL,
  PACKAGE_STAGE_DIR,
  type PublishablePackageJson,
} from "./build-npm-package.ts";
import { type PluginBundleValidationResult, validatePluginBundle } from "./check-plugin-bundle.ts";

export interface NpmPackageInspection {
  manifest: PublishablePackageJson & { private?: unknown };
  files: string[];
  plugin: PluginBundleValidationResult;
}

function stagedPackageDir(dest: string): string {
  if (existsSync(join(dest, "package", "package.json"))) return join(dest, "package");
  if (existsSync(join(dest, "package.json"))) return dest;
  throw new Error("packed tarball has no package.json");
}

/** Extracts one tarball and checks the companion contract. The extract is removed. */
export async function inspectNpmPackage(tarball: string): Promise<NpmPackageInspection> {
  if (!existsSync(tarball)) throw new Error(`tarball not found: ${tarball}`);

  const dest = await mkdtemp(join(tmpdir(), "gbb-npm-smoke-"));

  try {
    execFileSync("tar", ["-xzf", tarball, "-C", dest], { stdio: "ignore" });
    const packageDir = stagedPackageDir(dest);
    const manifest = JSON.parse(
      readFileSync(join(packageDir, "package.json"), "utf8"),
    ) as NpmPackageInspection["manifest"];
    const files = listPackageFiles(packageDir);
    const problems = [
      ...findProtectedTarballPaths(files).map((file) => `protected content path shipped: ${file}`),
      ...findDisallowedTarballEntries(files).map((file) => `disallowed package entry: ${file}`),
      ...missingRequiredPackageFiles(files).map((file) => `required file missing: ${file}`),
    ];

    if (manifest.name !== NPM_PACKAGE_NAME) problems.push("package name");
    if (manifest.private !== undefined) problems.push("private flag");
    if (manifest.publishConfig?.access !== "public") problems.push("public access");
    if (manifest.publishConfig?.registry !== NPM_PUBLIC_REGISTRY) problems.push("registry");
    if (manifest.repository?.url !== NPM_REPOSITORY_URL) problems.push("repository URL");

    if (problems.length > 0) {
      throw new Error(`npm package smoke failed: ${problems.join(", ")}`);
    }

    const plugin = await validatePluginBundle(packageDir, {
      expectedVersion: manifest.version,
    });

    if (!plugin.ok) {
      throw new Error(
        `plugin contract failed: ${plugin.issues.map((issue) => issue.code).join(", ")}`,
      );
    }

    return { manifest, files, plugin };
  } finally {
    await rm(dest, { recursive: true, force: true });
  }
}

function findDefaultTarball(repoRoot: string): string {
  const packDir = join(repoRoot, PACKAGE_STAGE_DIR, "package");

  if (!existsSync(packDir)) {
    throw new Error(`no packed tarball directory at ${packDir}`);
  }

  const tarballs = readdirSync(packDir)
    .filter((file) => file.endsWith(".tgz"))
    .sort();
  const newest = tarballs.at(-1);

  if (!newest) throw new Error(`no .tgz in ${packDir}`);
  return join(packDir, newest);
}

/** CLI entry. Returns a process status after inspecting the packed tarball. */
export async function runSmokeCli(
  argv: readonly string[],
  repoRoot = resolve(import.meta.dir, ".."),
  report: (message: string) => void = console.error,
): Promise<number> {
  try {
    const requested = argv[0] && !argv[0].startsWith("-") ? argv[0] : findDefaultTarball(repoRoot);
    const inspected = await inspectNpmPackage(requested);
    console.log(`[npm-smoke] ${inspected.manifest.name}@${inspected.manifest.version}`);
    return 0;
  } catch (error) {
    report(error instanceof Error ? error.message : String(error));
    return 1;
  }
}

if (import.meta.main) {
  process.exitCode = await runSmokeCli(process.argv.slice(2));
}
