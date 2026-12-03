import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { areAllLeafValuesEncrypted, unencryptedSecretFiles } from "../check-sops-secrets.ts";

const ENCRYPTED = {
  CLOUDFLARE_API_TOKEN: "ENC[AES256_GCM,data:abc,iv:def,tag:ghi,type:str]",
  sops: { version: "3.9.0" },
};

test("a SOPS file with no secret keys yet is accepted", async () => {
  // Given: the CI store exists before the first shared pipeline secret is added
  const root = mkdtempSync(join(tmpdir(), "gbb-sops-empty-"));
  writeFileSync(join(root, ".env.ci.enc.json"), JSON.stringify({ sops: { version: "3.9.0" } }));

  // When: the audit runs
  const bad = await unencryptedSecretFiles(root);

  // Then: metadata-only encryption is valid
  expect(bad).toEqual([]);
  rmSync(root, { recursive: true, force: true });
});

test("a mixed plaintext leaf is rejected", () => {
  // Given: one encrypted leaf and one plaintext leaf outside sops metadata
  const mixed = { ...ENCRYPTED, CLOUDFLARE_ACCOUNT_ID: "plaintext-account" };

  // When: the leaf walk runs
  // Then: the file is not fully encrypted
  expect(areAllLeafValuesEncrypted(mixed)).toBe(false);
  expect(areAllLeafValuesEncrypted(ENCRYPTED)).toBe(true);
});

test("root encrypted files are audited and the plaintext schema is not", async () => {
  // Given: a checkout with a valid root secret, a plaintext root secret, and the schema
  const root = mkdtempSync(join(tmpdir(), "gbb-sops-"));
  mkdirSync(join(root, "secrets"));
  writeFileSync(join(root, "secrets/README.md"), "# schema\n");
  writeFileSync(join(root, "secrets/example.json"), "{}\n");
  writeFileSync(join(root, "secrets/notes.txt"), "plaintext\n");
  writeFileSync(join(root, ".env.global.enc.json"), JSON.stringify(ENCRYPTED));
  writeFileSync(join(root, ".env.staging.enc.json"), '{"CLOUDFLARE_API_TOKEN":"plaintext"}');
  writeFileSync(join(root, "global.enc.json"), JSON.stringify(ENCRYPTED));
  symlinkSync(".env.global.enc.json", join(root, "linked.enc.json"));

  try {
    // When: the audit runs
    const bad = await unencryptedSecretFiles(root);

    // Then: plaintext, non-json, and symlinks fail, and the schema is ignored
    expect(bad).toEqual([
      ".env.staging.enc.json",
      "global.enc.json",
      "linked.enc.json",
      "secrets/notes.txt",
    ]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
