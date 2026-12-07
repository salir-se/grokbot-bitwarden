import { expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { buildInstallSiteArtifact, workerManifest } from "../build-worker-artifacts.ts";
import { promotionVerifier } from "./promotion-verifier.ts";

const root = resolve(import.meta.dir, "../..");
const sourceSha = "c".repeat(40);
const digest = (data: Uint8Array | string) => createHash("sha256").update(data).digest("hex");

async function filesUnder(directory: string, prefix = ""): Promise<string[]> {
  const found: string[] = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    if (entry.isDirectory())
      found.push(...(await filesUnder(join(directory, entry.name), `${prefix}${entry.name}/`)));
    else found.push(`${prefix}${entry.name}`);
  }
  return found.sort();
}

test("builds the staging install site from the exact source into a hashed, repeatable inventory", async () => {
  // Given: an empty artifact directory and one exact reviewed source revision
  const scratch = await mkdtemp(join(tmpdir(), "gbb-install-artifact-"));
  try {
    // When: the credentialless build packages the site twice from the same source
    const first = await buildInstallSiteArtifact(root, join(scratch, "first"), sourceSha);
    const second = await buildInstallSiteArtifact(root, join(scratch, "second"), sourceSha);

    // Then: identical sources give an identical worker bundle and asset inventory
    expect(second).toEqual(first);
    expect(first.file.name).toBe("install-site.mjs");
    const paths = first.assets.map((entry) => entry.path);
    expect(paths).toEqual([...paths].sort());

    // And: the inventory is exactly what is on disk, byte for byte
    const assets = join(scratch, "first", "install-assets");
    expect(await filesUnder(assets)).toEqual(paths);
    for (const entry of first.assets) {
      const bytes = await readFile(join(assets, entry.path));
      expect({ path: entry.path, size: bytes.length, sha256: digest(bytes) }).toEqual(entry);
    }

    // And: it is the staging variant of this source, with its stamped receiver download
    expect(paths).toContain("index.html");
    expect(paths).toContain("404.html");
    expect(
      paths.some((path) => /^downloads\/gbb-trusted-receiver-v.+-cccccccc\.zip$/.test(path)),
    ).toBe(true);
  } finally {
    // And: no temporary site build remains
    await rm(scratch, { recursive: true, force: true });
  }
}, 60_000);

test("bundles the site Worker as one self-contained module that routes companion paths", async () => {
  // Given: a packaged install site
  const scratch = await mkdtemp(join(tmpdir(), "gbb-install-worker-"));
  try {
    const built = await buildInstallSiteArtifact(root, scratch, sourceSha);
    const file = join(scratch, built.file.name);
    const code = await readFile(file, "utf8");

    // When: the exact uploaded module handles a connector request and a page request
    const worker = (await import(file)).default;
    const seen: string[] = [];
    const env = {
      MCP: { fetch: async () => (seen.push("MCP"), new Response("mcp")) },
      ASSETS: { fetch: async () => (seen.push("ASSETS"), new Response("page")) },
    };
    await worker.fetch(new Request("https://gbb.salir.one/mcp"), env);
    await worker.fetch(new Request("https://gbb.salir.one/"), env);

    // Then: the module imports nothing, because publication uploads it without bundling
    expect(code).not.toMatch(/^\s*import\s/m);
    expect(built.file).toEqual({
      name: "install-site.mjs",
      size: Buffer.byteLength(code),
      sha256: digest(code),
    });

    // And: the connector reaches the companion while the page is served from static assets
    expect(seen).toEqual(["MCP", "ASSETS"]);
  } finally {
    // And: the temporary bundle is removed
    await rm(scratch, { recursive: true, force: true });
  }
}, 60_000);

test("the workflow verifier accepts the real site inventory with the manifest the build writes", async () => {
  // Given: the real packaged site beside stand-in relay and companion bundles
  const scratch = await mkdtemp(join(tmpdir(), "gbb-install-verify-"));
  const artifact = join(scratch, "artifact");
  const config = join(scratch, "config");
  await mkdir(config);
  try {
    const site = await buildInstallSiteArtifact(root, artifact, sourceSha);
    const files = [];
    for (const name of ["ap-relay.mjs", "mcp-plugin.mjs"]) {
      const code = "export default { fetch() { return new Response('stand-in'); } };\n";
      await writeFile(join(artifact, name), code);
      files.push({ name, size: Buffer.byteLength(code), sha256: digest(code) });
    }
    const manifest = workerManifest(sourceSha, [...files, site.file], site.assets);
    await writeFile(join(artifact, "manifest.json"), manifest);

    // When: the exact Python verifier from the deployment workflow checks it for staging
    const child = Bun.spawn(["python3", "-c", await promotionVerifier()], {
      stdout: "pipe",
      stderr: "pipe",
      env: {
        ...process.env,
        ARTIFACT_DIR: artifact,
        CONFIG_DIR: config,
        SOURCE_SHA: sourceSha,
        EXPECTED_MANIFEST_SHA256: digest(manifest),
        DRY_RUN: "true",
        TARGET_ENV: "staging",
        SOURCE_REF: "refs/heads/main",
        CF_ACCOUNT_ID: "",
        CF_D1_ID: "",
        CF_KV_ID: "",
      },
    });
    const [, , exit] = await Promise.all([
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
      child.exited,
    ]);

    // Then: builder and verifier agree on names, order, bounds and digests
    expect(exit).toBe(0);
    const settings = JSON.parse(await readFile(join(config, "install-site.json"), "utf8"));
    expect(settings.assets.directory).toBe(join(artifact, "install-assets"));
    expect(settings.main).toBe(join(artifact, "install-site.mjs"));
  } finally {
    // And: no temporary artifact or configuration remains
    await rm(scratch, { recursive: true, force: true });
  }
}, 60_000);
