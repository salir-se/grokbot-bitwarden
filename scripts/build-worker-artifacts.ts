import { createHash } from "node:crypto";
import { appendFile, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { buildSite, writeSite } from "../sites/gbb/build.ts";

const WRANGLER_VERSION = "4.170.0";
const sha256 = (data: Uint8Array | string) => createHash("sha256").update(data).digest("hex");

export interface ArtifactFile {
  name: string;
  size: number;
  sha256: string;
}

export interface ArtifactAsset {
  path: string;
  size: number;
  sha256: string;
}

async function command(args: string[], cwd: string): Promise<string> {
  const child = Bun.spawn(args, {
    cwd,
    timeout: 30_000,
    stdout: "pipe",
    stderr: "pipe",
    env: { ...process.env, WRANGLER_SEND_METRICS: "false" },
  });
  const output = new Response(child.stdout).text();
  const errors = new Response(child.stderr).text();
  const [exit, stdout] = await Promise.all([child.exited, output, errors]);
  if (exit !== 0) throw new Error("WORKER_BUILD_FAILED");
  return stdout.trim();
}

/** Every regular file below `directory`, as sorted POSIX paths; anything else is refused. */
async function inventory(directory: string, prefix = ""): Promise<ArtifactAsset[]> {
  const assets: ArtifactAsset[] = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = `${prefix}${entry.name}`;
    if (entry.isDirectory()) {
      assets.push(...(await inventory(join(directory, entry.name), `${path}/`)));
    } else if (entry.isFile()) {
      const bytes = await readFile(join(directory, entry.name));
      assets.push({ path, size: bytes.length, sha256: sha256(bytes) });
    } else throw new Error("INSTALL_SITE_ASSET_NOT_REGULAR");
  }
  return assets.sort((left, right) => (left.path < right.path ? -1 : 1));
}

/**
 * Packages the staging install site from this exact source: its static assets under
 * `install-assets/` and its routing Worker as one self-contained `install-site.mjs`.
 */
export async function buildInstallSiteArtifact(root: string, output: string, sourceSha: string) {
  const assetsDir = join(output, "install-assets");
  await writeSite(await buildSite(sourceSha, { staging: true }), assetsDir);
  const bundled = await Bun.build({
    entrypoints: [join(root, "sites/gbb/src/worker.ts")],
    target: "browser",
    format: "esm",
  });
  if (!bundled.success || bundled.outputs.length !== 1)
    throw new Error("INSTALL_SITE_BUILD_FAILED");
  const code = new Uint8Array(await bundled.outputs[0]!.arrayBuffer());
  const name = "install-site.mjs";
  await writeFile(join(output, name), code);
  const file: ArtifactFile = { name, size: code.length, sha256: sha256(code) };
  return { file, assets: await inventory(assetsDir) };
}

/** The manifest text whose SHA-256 the operator reviews; the workflow verifier parses this shape. */
export function workerManifest(sourceSha: string, files: ArtifactFile[], assets: ArtifactAsset[]) {
  return (
    JSON.stringify({ version: 2, sourceSha, wranglerVersion: WRANGLER_VERSION, files, assets }) +
    "\n"
  );
}

/** Credentialless output: fixed standalone bundles, staging site assets and an exact-source manifest. */
export async function buildWorkerArtifacts(root: string, output: string, sourceSha: string) {
  if (!/^[0-9a-f]{40}$/.test(sourceSha)) throw new Error("INVALID_SOURCE_SHA");
  await mkdir(output, { recursive: true });
  if ((await readdir(output)).length !== 0) throw new Error("ARTIFACT_DIRECTORY_NOT_EMPTY");
  if ((await command(["wrangler", "--version"], root)) !== WRANGLER_VERSION)
    throw new Error("WRANGLER_VERSION_MISMATCH");
  const scratch = await mkdtemp(join(tmpdir(), "gbb-worker-bundle-"));
  try {
    const files: ArtifactFile[] = [];
    for (const worker of ["ap-relay", "mcp-plugin"]) {
      const target = join(scratch, worker);
      await command(
        [
          "wrangler",
          "deploy",
          "--dry-run",
          "--config",
          join(root, `packages/${worker}/wrangler.toml`),
          "--outdir",
          target,
          "--define",
          `GBB_BUILD_SHA:${JSON.stringify(sourceSha)}`,
        ],
        root,
      );
      const bundle = await readFile(join(target, "worker.js"));
      const name = `${worker}.mjs`;
      await writeFile(join(output, name), bundle);
      files.push({ name, size: bundle.length, sha256: sha256(bundle) });
    }
    const site = await buildInstallSiteArtifact(root, output, sourceSha);
    const manifest = workerManifest(sourceSha, [...files, site.file], site.assets);
    await writeFile(join(output, "manifest.json"), manifest);
    return { manifestSha256: sha256(manifest) };
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}

export async function buildFromArguments(args: string[], githubOutput?: string) {
  const [sourceSha, output, extra] = args;
  if (!sourceSha || !output || extra)
    throw new Error("Usage: build-worker-artifacts.ts <source-sha> <empty-output-directory>");
  const result = await buildWorkerArtifacts(
    resolve(import.meta.dir, ".."),
    resolve(output),
    sourceSha,
  );
  if (githubOutput) await appendFile(githubOutput, `manifest_sha256=${result.manifestSha256}\n`);
  return result;
}

if (import.meta.main) {
  try {
    const result = await buildFromArguments(Bun.argv.slice(2), process.env.GITHUB_OUTPUT);
    console.log(`Worker manifest SHA-256: ${result.manifestSha256}`);
  } catch (error) {
    console.error(error instanceof Error ? error.message : "Worker build failed");
    process.exitCode = 1;
  }
}
