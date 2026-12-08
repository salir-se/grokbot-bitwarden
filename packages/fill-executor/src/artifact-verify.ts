import { constants } from "node:fs";
import { lstat, open, readdir } from "node:fs/promises";
import { join } from "node:path";

import {
  hashBytes,
  isCanonicalUuid,
  isHex64,
  metadataBytes,
  normalizeHttpsOrigin,
  requireExactFields,
} from "@salir/gbb-common";

function fail(): never {
  throw new Error("BROWSER_HOST_UNAVAILABLE");
}

function exact(value: unknown, fields: string[]): asserts value is Record<string, unknown> {
  requireExactFields(value, fields, fail);
}

const digest = (bytes: Uint8Array) => new Bun.CryptoHasher("sha256").update(bytes).digest("hex");

async function privateFile(path: string, maximum: number) {
  const stat = await lstat(path);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size > maximum) fail();
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const bytes = await file.readFile();
    if (bytes.length > maximum) fail();
    return bytes;
  } finally {
    await file.close();
  }
}

function strictJson(bytes: Uint8Array) {
  const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  const value = JSON.parse(text);
  // Builder metadata has no escaped strings; round-tripping also rejects duplicate JSON members.
  if (
    text.includes("\\") ||
    text.replace(/"[^"]*"|\s+/g, (match) => (match.startsWith('"') ? match : "")) !==
      JSON.stringify(value)
  )
    fail();
  return value;
}

/**
 * Independent privilege policy & build-receipt verifier for the sealed browser receiver artifact.
 * Ensures a builder change cannot silently authorize broader browser powers.
 */
export async function verifyReceiverArtifact(
  extension: string,
  expected: string,
  authorityId: string,
): Promise<{ fill: boolean; matches: string[] }> {
  if (!isHex64(expected) || !isCanonicalUuid(authorityId)) fail();
  const directory = await lstat(extension);
  if (!directory.isDirectory() || directory.isSymbolicLink()) fail();
  const receipt = strictJson(await privateFile(join(extension, "build-receipt.json"), 8192));
  exact(receipt, [
    "profile",
    "authority_id",
    "production",
    "worker_sha256",
    "artifact_sha256",
    "resources",
  ]);
  if (
    !receipt.resources ||
    typeof receipt.resources !== "object" ||
    Array.isArray(receipt.resources)
  )
    fail();
  const fill = Object.hasOwn(receipt.resources, "content-script.js");
  const resources = [
    "manifest.json",
    "worker.js",
    "probe.html",
    ...(fill ? ["content-script.js"] : []),
  ].sort();
  exact(receipt.resources, resources);
  const packaged = (await readdir(extension)).sort();
  if (JSON.stringify(packaged) !== JSON.stringify([...resources, "build-receipt.json"].sort()))
    fail();
  for (const name of resources) {
    if (!isHex64(receipt.resources[name])) fail();
    const bytes = await privateFile(join(extension, name), name.endsWith(".js") ? 10000000 : 8192);
    if (digest(bytes) !== receipt.resources[name]) fail();
  }
  if (
    receipt.profile !== "local-sealed-v1" ||
    receipt.authority_id !== authorityId ||
    receipt.production !== false ||
    receipt.worker_sha256 !== receipt.resources["worker.js"] ||
    receipt.artifact_sha256 !== expected ||
    hashBytes(metadataBytes(receipt.resources)) !== expected
  )
    fail();
  const manifest = strictJson(await privateFile(join(extension, "manifest.json"), 8192));
  exact(manifest, [
    "manifest_version",
    "name",
    "version",
    "background",
    "host_permissions",
    "content_security_policy",
    ...(fill ? ["permissions", "content_scripts"] : []),
  ]);
  let matches: string[] = [];
  if (fill) {
    if (!Array.isArray(manifest.content_scripts) || manifest.content_scripts.length !== 1) fail();
    const script = manifest.content_scripts[0];
    exact(script, ["matches", "js", "all_frames", "run_at"]);
    if (
      !Array.isArray(script.matches) ||
      !script.matches.length ||
      script.matches.length > 5 ||
      JSON.stringify(script.js) !== JSON.stringify(["content-script.js"]) ||
      script.all_frames !== true ||
      script.run_at !== "document_idle" ||
      JSON.stringify(manifest.permissions) !==
        JSON.stringify(["tabs", "webNavigation", "declarativeNetRequest", "webRequest"])
    )
      fail();
    matches = script.matches as string[];
    if (
      new Set(matches).size !== matches.length ||
      JSON.stringify([...matches].sort()) !== JSON.stringify(matches) ||
      matches.some((value) => {
        if (typeof value !== "string" || !value.startsWith("https://") || !value.endsWith("/*"))
          return true;
        const origin = value.slice(0, -2);
        const checked = normalizeHttpsOrigin(origin);
        return (
          !checked.ok ||
          checked.origin !== origin ||
          new URL(origin).port !== "" ||
          origin.includes("*")
        );
      })
    )
      fail();
  }
  if (
    manifest.manifest_version !== 3 ||
    typeof manifest.name !== "string" ||
    manifest.name.length > 100 ||
    typeof manifest.version !== "string" ||
    !/^\d+\.\d+\.\d+$/.test(manifest.version) ||
    JSON.stringify(manifest.background) !==
      JSON.stringify({ service_worker: "worker.js", type: "module" }) ||
    JSON.stringify(manifest.host_permissions) !==
      JSON.stringify(["http://127.0.0.1/*", ...matches]) ||
    JSON.stringify(manifest.content_security_policy) !==
      JSON.stringify({
        extension_pages: "script-src 'self'; object-src 'none'; connect-src ws://127.0.0.1:*",
      })
  )
    fail();
  return { fill, matches };
}
