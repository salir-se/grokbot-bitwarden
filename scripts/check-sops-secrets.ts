import { existsSync } from "node:fs";
import { resolve } from "node:path";

import { Glob } from "bun";

const SECRETS_DIR = resolve(import.meta.dir, "../secrets");
const ALLOWED_PLAINTEXT_PATHS = new Set(["README.md", "example.json"]);
const SOPS_ENC_VALUE_RE = /^ENC\[AES256_GCM,[^\]]+\]$/;

function areAllLeafValuesEncrypted(value: unknown, keyPath = ""): boolean {
  if (value === null || value === undefined) {
    return true;
  }
  if (typeof value === "string") {
    return SOPS_ENC_VALUE_RE.test(value);
  }
  if (Array.isArray(value)) {
    return value.every((item, idx) => areAllLeafValuesEncrypted(item, `${keyPath}[${idx}]`));
  }
  if (typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>);
    return entries.every(([k, v]) => {
      // Top-level `sops` key holds SOPS encryption metadata (MAC, age recipients, lastmodified)
      if (keyPath === "" && k === "sops") {
        return true;
      }
      return areAllLeafValuesEncrypted(v, keyPath ? `${keyPath}.${k}` : k);
    });
  }
  // Unencrypted number/boolean scalar outside `sops` metadata is rejected
  return false;
}

if (!existsSync(SECRETS_DIR)) {
  console.log("OK: secrets/ directory not present.");
  process.exit(0);
}

const unencrypted: string[] = [];
const glob = new Glob("**/*");

for await (const relPath of glob.scan({ cwd: SECRETS_DIR, dot: true })) {
  const normalizedRel = relPath.replaceAll("\\", "/");
  if (ALLOWED_PLAINTEXT_PATHS.has(normalizedRel)) {
    continue;
  }

  const absPath = resolve(SECRETS_DIR, relPath);
  const content = await Bun.file(absPath).text();

  // Require SOPS-encrypted JSON (`secrets/*.enc.json`) with `sops` metadata & ALL leaf values AES256_GCM-encrypted
  let isValidEncryptedJson = false;
  if (normalizedRel.endsWith(".enc.json")) {
    try {
      const parsed = JSON.parse(content) as Record<string, unknown>;
      const hasSopsMeta =
        typeof parsed === "object" &&
        parsed !== null &&
        !Array.isArray(parsed) &&
        typeof parsed.sops === "object" &&
        parsed.sops !== null;
      const nonMetaKeys = hasSopsMeta ? Object.keys(parsed).filter((key) => key !== "sops") : [];
      isValidEncryptedJson =
        hasSopsMeta && nonMetaKeys.length > 0 && areAllLeafValuesEncrypted(parsed);
    } catch {
      isValidEncryptedJson = false;
    }
  }

  if (!isValidEncryptedJson) {
    unencrypted.push(`secrets/${normalizedRel}`);
  }
}

if (unencrypted.length > 0) {
  console.error(
    "ERROR: Unencrypted, partially encrypted, or non-.enc.json file(s) found under secrets/ (encrypt with `sops -e -i`):",
  );
  for (const file of unencrypted) {
    console.error(`  - ${file}`);
  }
  process.exit(1);
}

console.log("OK: All secret files under secrets/ are SOPS-encrypted JSON.");
