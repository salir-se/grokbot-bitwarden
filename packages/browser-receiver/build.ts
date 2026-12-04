import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";

import {
  type AuthorityPublicConfiguration,
  hashBytes,
  metadataBytes,
  normalizeHttpsOrigin,
} from "@salir/gbb-common/browser";

export interface BuildReceiverOptions {
  authority?: AuthorityPublicConfiguration;
  buildId?: string;
  fillOrigins?: readonly string[] | undefined;
  target?: "browser";
}

export async function buildReceiver(
  outdir = resolve(import.meta.dir, "dist"),
  options: BuildReceiverOptions = {},
) {
  const fillOrigins = options.fillOrigins ?? [];
  if (
    fillOrigins.length > 5 ||
    new Set(fillOrigins).size !== fillOrigins.length ||
    fillOrigins.some((origin) => {
      const checked = normalizeHttpsOrigin(origin);
      return !checked.ok || checked.origin !== origin;
    }) ||
    (fillOrigins.length > 0 && !options.authority)
  )
    throw new Error("Receiver fill origins invalid");
  const localConfig = {
    ...(options.authority !== undefined ? { authority: options.authority } : {}),
    ...(options.buildId !== undefined ? { buildId: options.buildId } : {}),
    ...(options.fillOrigins !== undefined ? { fillOrigins: options.fillOrigins } : {}),
  };
  await mkdir(outdir, { recursive: true });
  const result = await Bun.build({
    entrypoints: [join(import.meta.dir, "src/worker.ts")],
    target: options.target ?? "browser",
    format: "esm",
    outdir,
    naming: "worker.js",
    minify: false,
    define: { GBB_LOCAL_CONFIG: JSON.stringify(localConfig) },
  });
  if (!result.success) throw new Error("Receiver browser build failed");
  if (fillOrigins.length) {
    const content = await Bun.build({
      entrypoints: [join(import.meta.dir, "src/content-script.ts")],
      target: options.target ?? "browser",
      format: "iife",
      outdir,
      naming: "content-script.js",
      minify: false,
    });
    if (!content.success) throw new Error("Receiver content build failed");
  }
  const matches = [
    ...new Set(fillOrigins.map((origin) => `https://${new URL(origin).hostname}/*`)),
  ].sort();
  const manifest = {
    manifest_version: 3,
    name: "Bitwarden Receiver Local Synthetic Proof",
    version: "0.1.0",
    background: { service_worker: "worker.js", type: "module" },
    host_permissions: ["http://127.0.0.1/*", ...matches],
    ...(fillOrigins.length
      ? {
          permissions: ["tabs", "webNavigation", "declarativeNetRequest", "webRequest"],
          content_scripts: [
            { matches, js: ["content-script.js"], all_frames: true, run_at: "document_idle" },
          ],
        }
      : {}),
    content_security_policy: {
      extension_pages: "script-src 'self'; object-src 'none'; connect-src ws://127.0.0.1:*",
    },
  };
  await writeFile(
    join(outdir, "probe.html"),
    "<!doctype html><title>Local receiver capability proof</title>\n",
  );
  await writeFile(join(outdir, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
  const resources: Record<string, string> = {};
  for (const name of [
    "manifest.json",
    "worker.js",
    "probe.html",
    ...(fillOrigins.length ? ["content-script.js"] : []),
  ].sort())
    resources[name] = hashBytes(new Uint8Array(await Bun.file(join(outdir, name)).arrayBuffer()));
  await writeFile(
    join(outdir, "build-receipt.json"),
    JSON.stringify(
      {
        profile: options.authority ? "local-sealed-v1" : "local-synthetic-v1",
        ...(options.authority ? { authority_id: options.authority.authority_id } : {}),
        production: false,
        worker_sha256: resources["worker.js"],
        artifact_sha256: hashBytes(metadataBytes(resources)),
        resources,
      },
      null,
      2,
    ) + "\n",
  );
  return outdir;
}
if (import.meta.main) await buildReceiver();
