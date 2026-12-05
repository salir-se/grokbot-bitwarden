import { createHash } from "node:crypto";
import { appendFile, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const WRANGLER_VERSION = "4.170.0";
const sha256 = (data: Uint8Array | string) => createHash("sha256").update(data).digest("hex");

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

/** Credentialless build output contains only fixed standalone bundles and an exact-source manifest. */
export async function buildWorkerArtifacts(root: string, output: string, sourceSha: string) {
  if (!/^[0-9a-f]{40}$/.test(sourceSha)) throw new Error("INVALID_SOURCE_SHA");
  await mkdir(output, { recursive: true });
  if ((await readdir(output)).length !== 0) throw new Error("ARTIFACT_DIRECTORY_NOT_EMPTY");
  if ((await command(["wrangler", "--version"], root)) !== WRANGLER_VERSION)
    throw new Error("WRANGLER_VERSION_MISMATCH");
  const scratch = await mkdtemp(join(tmpdir(), "gbb-worker-bundle-"));
  try {
    const files = [];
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
    const manifest =
      JSON.stringify({ version: 1, sourceSha, wranglerVersion: WRANGLER_VERSION, files }) + "\n";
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
