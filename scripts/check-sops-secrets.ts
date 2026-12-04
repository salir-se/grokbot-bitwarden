import { existsSync, lstatSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";

import { Glob } from "bun";

const SECRETS_DIR_NAME = "secrets";

/** Root operator secrets are `.env.{environment}.enc.json`. */
export const ROOT_ENV_ENC_NAME = /^\.env\.[a-z0-9]+(?:-[a-z0-9]+)*\.enc\.json$/;
const ALLOWED_PLAINTEXT_PATHS = new Set(["README.md", "example.json"]);
const SOPS_ENC_VALUE_RE = /^ENC\[AES256_GCM,[^\]]+\]$/;

/** True when every non-metadata leaf is an AES-256-GCM SOPS string. */
export function areAllLeafValuesEncrypted(value: unknown, keyPath = ""): boolean {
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
    return entries.every(([key, child]) => {
      if (keyPath === "" && key === "sops") {
        return true;
      }
      return areAllLeafValuesEncrypted(child, keyPath ? `${keyPath}.${key}` : key);
    });
  }
  return false;
}

/** Root `*.enc.json` plus every secrets/ path except the plaintext schema. */
export async function secretFilesToAudit(repoRoot: string): Promise<string[]> {
  const found: string[] = [];
  const secretsDir = join(repoRoot, SECRETS_DIR_NAME);

  if (existsSync(secretsDir)) {
    const glob = new Glob("**/*");
    for await (const relPath of glob.scan({ cwd: secretsDir, dot: true })) {
      const normalized = relPath.replaceAll("\\", "/");
      if (!ALLOWED_PLAINTEXT_PATHS.has(normalized)) {
        found.push(`${SECRETS_DIR_NAME}/${normalized}`);
      }
    }
  }

  for (const name of readdirSync(repoRoot)) {
    if (!name.endsWith(".enc.json")) {
      continue;
    }
    const absolute = join(repoRoot, name);
    if ((await Bun.file(absolute).exists()) && !(await directoryExists(absolute))) {
      found.push(name);
    }
  }

  return found.sort();
}

/** Returns repo-relative paths that are not fully encrypted SOPS JSON. */
export async function unencryptedSecretFiles(repoRoot: string): Promise<string[]> {
  const bad: string[] = [];
  for (const relPath of await secretFilesToAudit(repoRoot)) {
    const absolute = join(repoRoot, relPath);
    const wrongRootName = !relPath.includes("/") && !ROOT_ENV_ENC_NAME.test(relPath);
    if (wrongRootName || isSymlink(absolute) || !(await isValidEncryptedJson(absolute))) {
      bad.push(relPath);
    }
  }
  return bad;
}

function isSymlink(absolutePath: string): boolean {
  try {
    return lstatSync(absolutePath).isSymbolicLink();
  } catch {
    return false;
  }
}

async function isValidEncryptedJson(absolutePath: string): Promise<boolean> {
  if (!absolutePath.endsWith(".enc.json")) {
    return false;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(await Bun.file(absolutePath).text()) as unknown;
  } catch {
    return false;
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    return false;
  }
  const record = parsed as Record<string, unknown>;
  const hasSopsMeta = typeof record.sops === "object" && record.sops !== null;
  return hasSopsMeta && areAllLeafValuesEncrypted(record);
}

async function directoryExists(absolutePath: string): Promise<boolean> {
  try {
    return (await Bun.file(absolutePath).stat()).isDirectory();
  } catch {
    return false;
  }
}

if (import.meta.main) {
  const unencrypted = await unencryptedSecretFiles(resolve(import.meta.dir, ".."));
  if (unencrypted.length > 0) {
    console.error(
      "ERROR: Unencrypted or partially encrypted operator secret file(s) (encrypt with sops):",
    );
    for (const file of unencrypted) {
      console.error(`  - ${file}`);
    }
    process.exit(1);
  }
  console.log("OK: Operator secret files are SOPS-encrypted JSON.");
}
