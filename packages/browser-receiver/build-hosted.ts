import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";

import { hashBytes, metadataBytes, receiverSupported } from "@salir/gbb-common/browser";

import { GBB_ICONS } from "../mcp-plugin/src/gbb-brand.ts";
import packageManifest from "./package.json";

/** Preserve the complete permissive notices for the bundled cryptography and suffix dependencies. */
export async function bundledNotices(
  extra: Array<{ name: string; base: string }> = [],
): Promise<string> {
  const pending = ["@hpke/core", "@noble/ciphers", "@noble/curves", "@noble/hashes", "tldts"].map(
    (name) => ({ name, base: resolve(import.meta.dir, "../common") }),
  );
  pending.push(...extra);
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

/** Builds the trusted ordinary-browser receiver with public, source-bound installation identity. */
export async function buildHostedReceiver(
  outdir = resolve(import.meta.dir, "../../.output/hosted-extension"),
  options: { serviceOrigin?: string; sourceSha?: string } = {},
) {
  const sourceSha =
    options.sourceSha ??
    Bun.spawnSync(["git", "rev-parse", "HEAD"], {
      cwd: import.meta.dir,
      stdout: "pipe",
      stderr: "ignore",
    })
      .stdout.toString()
      .trim();
  if (!/^[a-f0-9]{40}$/.test(sourceSha)) throw new Error("INVALID_RECEIVER_SOURCE");
  const version = packageManifest.version;
  if (!receiverSupported(version) || version.split(".").length !== 3)
    throw new Error("INVALID_RECEIVER_VERSION");
  const versionName = `${packageManifest.version} (${sourceSha.slice(0, 8)})`;
  const serviceOrigin = options.serviceOrigin ?? "https://gbb.salir.one";
  const origin = new URL(serviceOrigin);
  if (
    origin.origin !== serviceOrigin ||
    origin.username ||
    origin.password ||
    origin.search ||
    origin.hash ||
    !(
      origin.protocol === "https:" ||
      (origin.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(origin.hostname))
    )
  )
    throw new Error("Hosted receiver origin refused");
  const socketOrigin = serviceOrigin.replace(/^https:/, "wss:").replace(/^http:/, "ws:");
  await mkdir(outdir, { recursive: true });
  const built = await Bun.build({
    entrypoints: [join(import.meta.dir, "src/hosted-worker.ts")],
    target: "browser",
    format: "esm",
    outdir,
    naming: "background.js",
    minify: true,
    define: {
      GBB_HOSTED_SERVICE_ORIGIN: JSON.stringify(serviceOrigin),
      GBB_HOSTED_SOURCE_SHA: JSON.stringify(sourceSha),
    },
  });
  if (!built.success) throw new Error("Hosted receiver build failed");
  const content = await Bun.build({
    entrypoints: [join(import.meta.dir, "src/hosted-content.ts")],
    target: "browser",
    format: "iife",
    outdir,
    naming: "content.js",
    minify: true,
  });
  if (!content.success) throw new Error("Hosted receiver content build failed");
  const popup = await Bun.build({
    entrypoints: [join(import.meta.dir, "hosted-extension/popup.js")],
    target: "browser",
    format: "esm",
    outdir,
    naming: "popup.js",
    minify: true,
  });
  if (!popup.success) throw new Error("Hosted receiver popup build failed");
  for (const name of ["popup.html", "popup.css"]) {
    await writeFile(
      join(outdir, name),
      (await readFile(join(import.meta.dir, "hosted-extension", name), "utf8")).replaceAll(
        "__GBB_SERVICE_ORIGIN__",
        serviceOrigin,
      ),
    );
  }
  await writeFile(join(outdir, "icon.png"), Buffer.from(GBB_ICONS["128"], "base64"));
  for (const size of [16, 32, 48, 128] as const)
    await writeFile(join(outdir, `icon-${size}.png`), Buffer.from(GBB_ICONS[size], "base64"));
  const manifest = {
    manifest_version: 3,
    incognito: "not_allowed",
    name: "Grok Bot Bitwarden Receiver",
    icons: { 16: "icon-16.png", 32: "icon-32.png", 48: "icon-48.png", 128: "icon-128.png" },
    version,
    version_name: versionName,
    description:
      "Fill authorized Bitwarden fields in a trusted agent browser. Your access page controls access.",
    minimum_chrome_version: "116",
    permissions: ["tabs", "webNavigation", "alarms", "browsingData"],
    host_permissions:
      origin.protocol === "http:"
        ? ["https://*/*", `http://${origin.hostname}/*`]
        : ["https://*/*"],
    content_scripts: [
      { matches: ["https://*/*"], js: ["content.js"], all_frames: true, run_at: "document_idle" },
    ],
    background: { service_worker: "background.js", type: "module" },
    action: {
      default_popup: "popup.html",
      default_title: "Grok Bot Bitwarden Receiver",
      default_icon: {
        16: "icon-16.png",
        32: "icon-32.png",
        48: "icon-48.png",
        128: "icon-128.png",
      },
    },
    content_security_policy: {
      extension_pages: `default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src ${serviceOrigin} ${socketOrigin}; object-src 'none'; base-uri 'none'`,
    },
  };
  await writeFile(join(outdir, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
  await writeFile(
    join(outdir, "LICENSE"),
    await readFile(resolve(import.meta.dir, "../../LICENSE")),
  );
  await writeFile(join(outdir, "NOTICE"), await readFile(resolve(import.meta.dir, "../../NOTICE")));
  await writeFile(join(outdir, "THIRD_PARTY_NOTICES.txt"), await bundledNotices());
  const resources: Record<string, string> = {};
  for (const name of [
    "LICENSE",
    "NOTICE",
    "THIRD_PARTY_NOTICES.txt",
    "background.js",
    "content.js",
    "icon.png",
    "icon-16.png",
    "icon-32.png",
    "icon-48.png",
    "icon-128.png",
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
        profile: "trusted-hosted-receiver-v1",
        version: packageManifest.version,
        source_sha: sourceSha,
        credential_fill_available: true,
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
