import { existsSync } from "node:fs";
import { resolve } from "node:path";

import { Glob } from "bun";

const SECRETS_DIR = resolve(import.meta.dir, "../secrets");
const ALLOWED_PLAINTEXT = new Set(["README.md", "example.json"]);

if (!existsSync(SECRETS_DIR)) {
  console.log("OK: secrets/ directory not present.");
  process.exit(0);
}

const unencrypted: string[] = [];
const glob = new Glob("**/*");

for await (const relPath of glob.scan({ cwd: SECRETS_DIR })) {
  const filename = relPath.split("/").pop() ?? relPath;
  if (ALLOWED_PLAINTEXT.has(filename)) {
    continue;
  }

  const absPath = resolve(SECRETS_DIR, relPath);
  const content = await Bun.file(absPath).text();

  // Require SOPS-encrypted JSON format (`secrets/*.enc.json`) with `sops` metadata & AES256_GCM values
  let isValidEncryptedJson = false;
  if (filename.endsWith(".enc.json")) {
    try {
      const parsed = JSON.parse(content) as Record<string, unknown>;
      isValidEncryptedJson =
        typeof parsed === "object" &&
        parsed !== null &&
        typeof parsed.sops === "object" &&
        parsed.sops !== null &&
        content.includes("ENC[AES256_GCM,");
    } catch {
      isValidEncryptedJson = false;
    }
  }

  if (!isValidEncryptedJson) {
    unencrypted.push(`secrets/${relPath}`);
  }
}

if (unencrypted.length > 0) {
  console.error(
    "ERROR: Unencrypted or non-.enc.json file(s) found under secrets/ (encrypt with `sops -e -i`):",
  );
  for (const file of unencrypted) {
    console.error(`  - ${file}`);
  }
  process.exit(1);
}

console.log("OK: All secret files under secrets/ are SOPS-encrypted JSON.");
