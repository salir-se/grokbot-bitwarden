import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { Glob } from "bun";

const SECRETS_DIR = resolve(import.meta.dir, "../secrets");
const ALLOWED_PLAINTEXT = new Set(["README.md", "example.env", "example.yaml", "example.json"]);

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

  // SOPS-encrypted files always contain `sops_version=` (dotenv) or `"sops":` / `sops:` + `ENC[AES256_GCM,`
  const hasSopsEnvelope =
    content.includes("ENC[AES256_GCM,") &&
    (content.includes("sops_version=") ||
      content.includes('"sops":') ||
      content.includes("\nsops:"));

  if (!hasSopsEnvelope) {
    unencrypted.push(`secrets/${relPath}`);
  }
}

if (unencrypted.length > 0) {
  console.error("ERROR: Unencrypted file(s) found under secrets/ (encrypt with `sops -e -i`):");
  for (const file of unencrypted) {
    console.error(`  - ${file}`);
  }
  process.exit(1);
}

console.log("OK: All secret files under secrets/ are SOPS-encrypted.");
