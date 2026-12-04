import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";

import { hashBytes, metadataBytes } from "@salir/gbb-common/browser";

/** Preserve the complete permissive notices for the bundled cryptography dependency closure. */
async function bundledNotices(): Promise<string> {
  const pending = ["@hpke/core", "@noble/ciphers", "@noble/curves", "@noble/hashes"].map(
    (name) => ({ name, base: resolve(import.meta.dir, "../common") }),
  );
  const seen = new Set<string>();
  const notices: string[] = [];
  while (pending.length) {
    const dependency = pending.pop()!;
    let directory = dirname(Bun.resolveSync(dependency.name, dependency.base));
    let manifest: {
      name: string;
      version: string;
      license: string;
      dependencies?: Record<string, string>;
    };
    for (;;) {
      const file = Bun.file(join(directory, "package.json"));
      const candidate = (await file.exists()) ? await file.json() : null;
      if (candidate?.name === dependency.name) {
        manifest = candidate;
        break;
      }
      const parent = dirname(directory);
      if (parent === directory) throw new Error("Bundled dependency notices unavailable");
      directory = parent;
    }
    const identity = `${manifest.name}@${manifest.version}`;
    if (seen.has(identity)) continue;
    seen.add(identity);
    if (!["MIT", "Apache-2.0", "BSD-2-Clause", "BSD-3-Clause", "ISC"].includes(manifest.license))
      throw new Error("Bundled dependency license refused");
    const files = (await readdir(directory))
      .filter((name) => /^(?:license|copying)(?:[._-].*)?$/i.test(name))
      .sort();
    if (!files.length) throw new Error("Bundled dependency notices unavailable");
    for (const name of files)
      notices.push(
        `${identity} (${manifest.license})\n${await readFile(join(directory, name), "utf8")}`,
      );
    for (const name of Object.keys(manifest.dependencies ?? {}))
      pending.push({ name, base: directory });
  }
  return notices.join("\n\n---\n\n") + "\n";
}

/** Builds the installable enrollment artifact without granting unqualified fill powers. */
export async function buildHostedReceiver(
  outdir = resolve(import.meta.dir, "../../.output/hosted-extension"),
) {
  await mkdir(outdir, { recursive: true });
  const built = await Bun.build({
    entrypoints: [join(import.meta.dir, "src/hosted-worker.ts")],
    target: "browser",
    format: "esm",
    outdir,
    naming: "background.js",
    minify: true,
  });
  if (!built.success) throw new Error("Hosted receiver build failed");
  for (const name of ["popup.html", "popup.css", "popup.js"]) {
    await writeFile(
      join(outdir, name),
      await readFile(join(import.meta.dir, "hosted-extension", name)),
    );
  }
  const manifest = {
    manifest_version: 3,
    name: "Grokbot Bitwarden Receiver",
    version: "0.1.0",
    description:
      "Public receiver enrollment. Protected browser integration is required before filling.",
    background: { service_worker: "background.js", type: "module" },
    action: { default_popup: "popup.html", default_title: "Bitwarden receiver" },
    content_security_policy: {
      extension_pages:
        "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'none'; object-src 'none'; base-uri 'none'",
    },
  };
  await writeFile(join(outdir, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
  await writeFile(
    join(outdir, "LICENSE"),
    await readFile(resolve(import.meta.dir, "../../LICENSE")),
  );
  await writeFile(join(outdir, "THIRD_PARTY_NOTICES.txt"), await bundledNotices());
  const resources: Record<string, string> = {};
  for (const name of [
    "LICENSE",
    "THIRD_PARTY_NOTICES.txt",
    "background.js",
    "manifest.json",
    "popup.css",
    "popup.html",
    "popup.js",
  ]) {
    resources[name] = hashBytes(new Uint8Array(await Bun.file(join(outdir, name)).arrayBuffer()));
  }
  await writeFile(
    join(outdir, "build-receipt.json"),
    JSON.stringify(
      {
        profile: "hosted-receiver-enrollment-v1",
        credential_fill_available: false,
        artifact_sha256: hashBytes(metadataBytes(resources)),
        resources,
      },
      null,
      2,
    ) + "\n",
  );
  return outdir;
}

if (import.meta.main) await buildHostedReceiver();
