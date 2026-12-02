import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";

import type { AuthorityPublicConfiguration } from "@salir/gbb-common/browser";

export async function buildReceiver(
  outdir = resolve(import.meta.dir, "dist"),
  options: { authority?: AuthorityPublicConfiguration; buildId?: string } = {},
) {
  const result = await Bun.build({
    entrypoints: [join(import.meta.dir, "src/worker.ts")],
    target: "browser",
    format: "esm",
    outdir,
    naming: "worker.js",
    minify: false,
    define: { GBB_LOCAL_CONFIG: JSON.stringify(options) },
  });
  if (!result.success) throw new Error("Receiver browser build failed");
  const manifest = {
    manifest_version: 3,
    name: "Bitwarden Receiver Local Synthetic Proof",
    version: "0.1.0",
    background: { service_worker: "worker.js", type: "module" },
    host_permissions: ["http://127.0.0.1/*"],
    content_security_policy: {
      extension_pages: "script-src 'self'; object-src 'none'; connect-src ws://127.0.0.1:*",
    },
  };
  await mkdir(outdir, { recursive: true });
  await writeFile(
    join(outdir, "probe.html"),
    "<!doctype html><title>Local receiver capability proof</title>\n",
  );
  await writeFile(join(outdir, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
  const worker = await Bun.file(join(outdir, "worker.js")).arrayBuffer();
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", worker));
  await writeFile(
    join(outdir, "build-receipt.json"),
    JSON.stringify(
      {
        profile: options.authority ? "local-sealed-v1" : "local-synthetic-v1",
        ...(options.authority ? { authority_id: options.authority.authority_id } : {}),
        production: false,
        worker_sha256: Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join(""),
      },
      null,
      2,
    ) + "\n",
  );
  return outdir;
}
if (import.meta.main) await buildReceiver();
