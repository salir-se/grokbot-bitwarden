#!/usr/bin/env bun
/**
 * Assembles the three public npm packages: mcp, browser extension, and cli.
 * Packing runs from the CLI or from assemblePublicPackages. Importing this
 * file does not pack.
 */

import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import vm from "node:vm";

import { bundledNotices } from "../packages/browser-receiver/build-hosted.ts";
import { validatePluginBundle } from "./check-plugin-bundle.ts";

export const NPM_PUBLIC_REGISTRY = "https://registry.npmjs.org";

/** npm trusted publishing requires this repository URL to stay unchanged. */
export const NPM_REPOSITORY_URL = "git+https://github.com/salir-se/grokbot-bitwarden.git";

const PROTECTED_PREFIXES = ["secrets/", ".secrets/", "packages/", "packaging/"] as const;
const NATIVE_BINARY_NAMES = new Set(["gbb-controller", "gbb-authority"]);
const VERSION_PATTERN = /^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)(-[0-9A-Za-z.-]+)?$/;
const SENSITIVE_TEXT = [
  /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/,
  /NPM_TOKEN\s*=/,
  /credential_provider_bitwarden"\s*:\s*true/,
];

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

export const PUBLIC_PACKAGE_NAMES = [
  "@salir/grokbot-bitwarden-mcp",
  "@salir/grokbot-bitwarden-extension",
  "@salir/grokbot-bitwarden-cli",
] as const;

export type PublicPackageKind = "mcp" | "extension" | "cli";

export interface PublicPackageSpec {
  kind: PublicPackageKind;
  name: (typeof PUBLIC_PACKAGE_NAMES)[number];
}

export const PUBLIC_PACKAGES: readonly PublicPackageSpec[] = [
  { kind: "mcp", name: "@salir/grokbot-bitwarden-mcp" },
  { kind: "extension", name: "@salir/grokbot-bitwarden-extension" },
  { kind: "cli", name: "@salir/grokbot-bitwarden-cli" },
];

export interface AssembledPublicPackage {
  kind: PublicPackageKind;
  name: string;
  packageDir: string;
  tarball: string;
}

export interface AssemblePublicPackagesOptions {
  version: string;
  repoRoot?: string;
  stageRoot?: string;
}

export interface PublicPackageSmoke {
  kind: PublicPackageKind;
  name: string;
  version: string;
  reads: readonly unknown[];
}

const TEXT_EXTENSIONS = new Set([".json", ".md", ".txt", ".js", ""]);

function readRootVersion(repoRoot: string): string {
  const parsed = JSON.parse(readFileSync(join(repoRoot, "package.json"), "utf8")) as {
    version?: unknown;
  };
  if (typeof parsed.version !== "string") throw new Error("package.json has no version");
  return parsed.version;
}

function publicManifest(spec: PublicPackageSpec, version: string): Record<string, unknown> {
  const base = {
    name: spec.name,
    version,
    description:
      spec.kind === "mcp"
        ? "Non-secret Bitwarden MCP companion for Grok Bot and Cursor."
        : spec.kind === "extension"
          ? "Non-secret Manifest V3 descriptor only. No website discovery or autofill."
          : "Preview decision-only owner source with explicit page handoff, terminal approval modes and bounded reconnect.",
    type: "module",
    license: "Apache-2.0",
    repository: { type: "git", url: NPM_REPOSITORY_URL },
    publishConfig: { registry: NPM_PUBLIC_REGISTRY, access: "public" },
  };

  if (spec.kind === "cli") {
    return {
      ...base,
      bin: { "grokbot-bitwarden": "./bin/grokbot-bitwarden.js" },
      files: ["bin", "README.md", "LICENSE", "NOTICE", "THIRD_PARTY_NOTICES.txt"],
      engines: { bun: ">=1.4.5" },
    };
  }

  if (spec.kind === "extension") {
    return {
      ...base,
      files: ["manifest.json", "background.js", "README.md", "LICENSE", "NOTICE"],
    };
  }

  return {
    ...base,
    exports: { ".": "./index.js" },
    files: [
      ".cursor-plugin",
      "assets",
      "skills",
      "mcp.json",
      "index.js",
      "README.md",
      "LICENSE",
      "NOTICE",
    ],
  };
}

async function copyPackageSources(
  spec: PublicPackageSpec,
  repoRoot: string,
  packageDir: string,
  version: string,
): Promise<void> {
  const license = join(repoRoot, "LICENSE");
  if (!existsSync(license)) throw new Error("LICENSE is missing");

  if (spec.kind === "mcp") {
    const pluginDir = join(repoRoot, "plugins/grok-bitwarden");
    execFileSync("cp", ["-a", `${pluginDir}/.`, packageDir]);
    execFileSync("cp", [
      "-a",
      join(repoRoot, "packages/mcp-plugin/companion/index.js"),
      packageDir,
    ]);
  } else if (spec.kind === "extension") {
    const extensionDir = join(repoRoot, "packages/browser-receiver/extension");
    const manifest = JSON.parse(readFileSync(join(extensionDir, "manifest.json"), "utf8")) as {
      version?: string;
      version_name?: string;
    };
    manifest.version = numericExtensionVersion(version);
    manifest.version_name = version;
    writeFileSync(join(packageDir, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);
    execFileSync("cp", ["-a", join(extensionDir, "background.js"), packageDir]);
    writeFileSync(
      join(packageDir, "README.md"),
      "# Grok Bot Bitwarden extension\n\nThis package is a non-secret Manifest V3 descriptor only. " +
        "It cannot pair, read vault data, discover login fields or fill credentials.\n\n" +
        "For a trusted staging browser, obtain the separate `trusted-hosted-receiver-v1` archive " +
        "and matching build receipt from your staging operator. " +
        "The GitHub release receiver ZIP is for local synthetic tests only.\n",
    );
  } else {
    const binDir = join(packageDir, "bin");
    mkdirSync(binDir, { recursive: true });
    rmSync(join(binDir, "kdf-worker.js"), { force: true });
    const worker = await Bun.build({
      entrypoints: [join(repoRoot, "packages/cli/src/kdf-worker.ts")],
      target: "bun",
      format: "esm",
      minify: false,
    });
    if (!worker.success || worker.outputs.length !== 1) throw new Error("CLI_BUILD_FAILED");
    const built = await Bun.build({
      entrypoints: [join(repoRoot, "packages/cli/src/index.ts")],
      target: "bun",
      format: "esm",
      minify: false,
      define: { GBB_CLI_KDF_WORKER: JSON.stringify(await worker.outputs[0]!.text()) },
    });
    if (!built.success || built.outputs.length !== 1) throw new Error("CLI_BUILD_FAILED");
    writeFileSync(join(binDir, "grokbot-bitwarden.js"), await built.outputs[0]!.text(), {
      mode: 0o755,
    });
    writeFileSync(
      join(packageDir, "THIRD_PARTY_NOTICES.txt"),
      await bundledNotices([{ name: "hash-wasm", base: join(repoRoot, "packages/common") }]),
    );
    execFileSync("cp", ["-a", join(repoRoot, "packaging/public-cli/README.md"), packageDir]);
  }

  execFileSync("cp", ["-a", license, join(packageDir, "LICENSE")]);
  execFileSync("cp", ["-a", join(repoRoot, "NOTICE"), join(packageDir, "NOTICE")]);
  writeFileSync(
    join(packageDir, "package.json"),
    `${JSON.stringify(publicManifest(spec, version), null, 2)}\n`,
  );
}

function assertPackageTree(packageDir: string): string[] {
  const files = listPackageFiles(packageDir);
  const problems = [
    ...findProtectedTarballPaths(files).map((file) => `protected content path shipped: ${file}`),
    ...findDisallowedTarballEntries(files).map((file) => `disallowed package entry: ${file}`),
  ];
  const sensitive = findSensitivePackageText(
    files
      .filter((file) => {
        const dot = file.lastIndexOf(".");
        const extension = dot >= 0 ? file.slice(dot).toLowerCase() : "";
        return TEXT_EXTENSIONS.has(extension) || file === "LICENSE";
      })
      .map((file) => ({ path: file, text: readFileSync(join(packageDir, file), "utf8") })),
  ).map((file) => `sensitive package text: ${file}`);
  const all = [...problems, ...sensitive];
  if (all.length > 0) throw new Error(all.join(", "));
  return files;
}

function packDirectory(packageDir: string): string {
  const packedName =
    execFileSync("bun", ["pm", "pack", "--quiet"], {
      cwd: packageDir,
      encoding: "utf8",
    })
      .trim()
      .split("\n")
      .at(-1) ?? "";
  const tarball = packedName.startsWith("/") ? packedName : join(packageDir, packedName);
  if (!packedName || !existsSync(tarball)) throw new Error("bun pm pack did not produce a tarball");
  return tarball;
}

async function assertPluginContract(packageDir: string, version: string): Promise<void> {
  const plugin = await validatePluginBundle(packageDir, { expectedVersion: version });
  if (!plugin.ok) {
    throw new Error(
      `plugin contract failed: ${plugin.issues.map((issue) => issue.code).join(", ")}`,
    );
  }
}

function numericExtensionVersion(version: string): string {
  const numeric = normalizeVersion(version).split("-")[0]!;
  if (numeric.split(".").some((part) => Number(part) > 65535) || numeric === "0.0.0")
    throw new Error("Invalid extension version");
  return numeric;
}

/** Packs mcp, the browser extension, and the cli at the repository version. */
export async function assemblePublicPackages(
  options: AssemblePublicPackagesOptions,
): Promise<AssembledPublicPackage[]> {
  const version = normalizeVersion(options.version);
  numericExtensionVersion(version);
  const repoRoot = options.repoRoot ?? resolve(import.meta.dir, "..");
  const rootVersion = readRootVersion(repoRoot);
  if (rootVersion !== version) {
    throw new Error(`Requested version ${version} does not match package.json (${rootVersion})`);
  }

  const stageRoot = options.stageRoot ?? join(repoRoot, ".output/public-npm");
  rmSync(stageRoot, { recursive: true, force: true });
  const packed: AssembledPublicPackage[] = [];

  for (const spec of PUBLIC_PACKAGES) {
    const packageDir = join(stageRoot, spec.kind, "package");
    mkdirSync(packageDir, { recursive: true });
    await copyPackageSources(spec, repoRoot, packageDir, version);
    assertPackageTree(packageDir);
    if (spec.kind === "mcp") await assertPluginContract(packageDir, version);
    packed.push({
      kind: spec.kind,
      name: spec.name,
      packageDir,
      tarball: packDirectory(packageDir),
    });
  }

  return packed;
}

function loadExtensionWorker(source: string): { loaded: true; manifestVersion: 3 } {
  if (/\b(?:module|require)\b/.test(source)) {
    throw new Error("extension service worker references a Node loader");
  }
  const sandbox: Record<string, unknown> = { window: {} };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(source, sandbox, { timeout: 1_000 });
  const loaded = sandbox.__gbbExtension as { secretHandling?: string } | undefined;
  if (!loaded || loaded.secretHandling !== "none") {
    throw new Error("extension service worker did not publish a non-secret descriptor");
  }
  return { loaded: true, manifestVersion: 3 };
}

function runCli(packageDir: string): string {
  const bin = join(packageDir, "bin", "grokbot-bitwarden.js");
  const child = Bun.spawnSync(["bun", bin, "--version"], { stdout: "pipe", stderr: "pipe" });
  if (child.exitCode !== 0) throw new Error("cli exited non-zero");
  return new TextDecoder().decode(child.stdout);
}

/** Extracts one public tarball and reads its consumer-facing output twice. */
export async function smokePublicPackage(
  tarball: string,
  expected?: { name: string; version: string },
): Promise<PublicPackageSmoke> {
  if (!existsSync(tarball)) throw new Error(`tarball not found: ${tarball}`);
  const dest = await mkdtemp(join(tmpdir(), "gbb-public-npm-"));
  try {
    execFileSync("tar", ["-xzf", tarball, "-C", dest], { stdio: "ignore" });
    const packageDir = existsSync(join(dest, "package", "package.json"))
      ? join(dest, "package")
      : dest;
    const manifest = JSON.parse(readFileSync(join(packageDir, "package.json"), "utf8")) as {
      name?: string;
      version?: string;
      private?: unknown;
    };
    assertPackageTree(packageDir);
    const spec = PUBLIC_PACKAGES.find((entry) => entry.name === manifest.name);
    if (!spec || manifest.private !== undefined || typeof manifest.version !== "string") {
      throw new Error("public package manifest was not one of the three publishable names");
    }
    if (expected && (expected.name !== spec.name || expected.version !== manifest.version)) {
      throw new Error("public package identity mismatch");
    }

    if (spec.kind === "cli") {
      const first = runCli(packageDir);
      const second = runCli(packageDir);
      if (first !== second || !first.includes(manifest.version)) {
        throw new Error("cli stdout was not stable or did not include its version");
      }
      return {
        kind: spec.kind,
        name: spec.name,
        version: manifest.version,
        reads: [first, second],
      };
    }

    if (spec.kind === "mcp") {
      await assertPluginContract(packageDir, manifest.version);
      const imported = (await import(pathToFileURL(join(packageDir, "index.js")).href)) as {
        mcpCompanionDescriptor: () => {
          kind: string;
          secretHandling: string;
          name: string;
          version: string;
        };
      };
      const first = imported.mcpCompanionDescriptor();
      const second = imported.mcpCompanionDescriptor();
      if (
        JSON.stringify(first) !== JSON.stringify(second) ||
        first.secretHandling !== "none" ||
        first.kind !== spec.kind ||
        first.name !== spec.name ||
        first.version !== manifest.version
      ) {
        throw new Error("mcp descriptor was not a stable non-secret companion");
      }
      return {
        kind: spec.kind,
        name: spec.name,
        version: manifest.version,
        reads: [first, second],
      };
    }

    const extensionManifest = JSON.parse(
      readFileSync(join(packageDir, "manifest.json"), "utf8"),
    ) as {
      manifest_version?: number;
      name?: string;
      version?: string;
      version_name?: string;
      background?: { service_worker?: string };
    };
    const descriptorKeys = [
      "manifest_version",
      "name",
      "description",
      "version",
      "version_name",
      "background",
    ];
    if (
      extensionManifest.manifest_version !== 3 ||
      typeof extensionManifest.name !== "string" ||
      !extensionManifest.name.trim() ||
      extensionManifest.version !== numericExtensionVersion(manifest.version) ||
      extensionManifest.version_name !== manifest.version ||
      extensionManifest.background?.service_worker !== "background.js" ||
      Object.keys(extensionManifest.background).length !== 1 ||
      Object.keys(extensionManifest).some((key) => !descriptorKeys.includes(key))
    ) {
      throw new Error(
        "extension descriptor must be a version-matched, permission-free Manifest V3 package",
      );
    }
    const source = readFileSync(join(packageDir, "background.js"), "utf8");
    return {
      kind: spec.kind,
      name: spec.name,
      version: manifest.version,
      reads: [loadExtensionWorker(source), loadExtensionWorker(source)],
    };
  } finally {
    await rm(dest, { recursive: true, force: true });
  }
}

/** CLI entry. `build` packs the three packages. `smoke` checks the packed tarballs. */
export async function runPublicPackagesCli(
  argv: readonly string[],
  repoRoot = resolve(import.meta.dir, ".."),
  report: (message: string) => void = console.error,
): Promise<number> {
  try {
    const command = argv[0];
    const versionFlag = argv.indexOf("--version");
    const version = versionFlag >= 0 ? (argv[versionFlag + 1] ?? "") : readRootVersion(repoRoot);
    if (command === "build") {
      const packed = await assemblePublicPackages({ version, repoRoot });
      for (const entry of packed) console.log(`[public-package] ${entry.tarball}`);
      return 0;
    }
    if (command === "smoke") {
      const stageRoot = join(repoRoot, ".output/public-npm");
      const releaseVersion = normalizeVersion(version);
      for (const spec of PUBLIC_PACKAGES) {
        const packageDir = join(stageRoot, spec.kind, "package");
        const file = spec.name.replace("@", "").replace("/", "-");
        const tarball = join(packageDir, `${file}-${releaseVersion}.tgz`);
        const smoked = await smokePublicPackage(tarball, {
          name: spec.name,
          version: releaseVersion,
        });
        console.log(`[public-smoke] ${smoked.name}@${smoked.version}`);
      }
      return 0;
    }
    throw new Error("Usage: public-packages.ts <build|smoke> --version <X.Y.Z>");
  } catch (error) {
    report(error instanceof Error ? error.message : String(error));
    return 1;
  }
}

if (import.meta.main) {
  process.exitCode = await runPublicPackagesCli(process.argv.slice(2));
}
