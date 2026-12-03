import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { applySeals, planSeals, type SealIo } from "../cf-token-seal.ts";

const root = resolve(import.meta.dir, "../..");

test("plan keeps a new staging value and skips an unchanged production token", () => {
  // Given: OpenTofu created a staging token and has no new production value
  const output = {
    "grokbot-staging": "staging-token-fixture",
    "grokbot-production": null,
  };

  // When: the seal plan is built
  const plans = planSeals(output);

  // Then: only staging is written, and the report never needs the other value
  expect(plans).toEqual([
    {
      deployment: "grokbot-staging",
      file: ".env.staging.enc.json",
      token: "staging-token-fixture",
    },
  ]);
});

test("plan rejects a non-string token without copying the value into the error", () => {
  // Given: a deployment value that is not a token string
  const leaked = "super-secret-fixture";
  const output = { "grokbot-staging": { leaked } };

  // When: the plan reads that output
  // Then: the failure names the deployment and does not repeat the value
  expect(() => planSeals(output)).toThrow(/token value for grokbot-staging is not a string/);
  try {
    planSeals(output);
  } catch (error) {
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).not.toContain(leaked);
  }
});

test("plan rejects an unknown deployment without reading its value", () => {
  // Given: tofu output contains a deployment this repo does not seal
  const output = { "prompt-studio": "unused-fixture" };

  // When: the plan is built
  // Then: the key is refused
  expect(() => planSeals(output)).toThrow(/unexpected token output key: prompt-studio/);
});

test("apply merges the token into the environment file and keeps other keys", async () => {
  // Given: staging already has an unrelated operator key
  const written = new Map<string, Record<string, string>>();
  const io: SealIo = {
    read: async () => ({ AXIOM_DATASET: "grokbot-bitwarden", sops: { mac: "ignore" } }),
    write: async (file, body) => {
      written.set(file, body);
    },
  };

  // When: a new staging token is sealed
  const lines = await applySeals(
    [
      {
        deployment: "grokbot-staging",
        file: ".env.staging.enc.json",
        token: "staging-token-fixture",
      },
    ],
    io,
  );

  // Then: the environment file gains that token and the report names the file only
  expect(written.get(".env.staging.enc.json")).toEqual({
    AXIOM_DATASET: "grokbot-bitwarden",
    CLOUDFLARE_API_TOKEN: "staging-token-fixture",
  });
  expect(lines).toEqual(["sealed .env.staging.enc.json"]);
  expect(lines.join("\n")).not.toContain("staging-token-fixture");
});

test("apply reports when OpenTofu did not mint a new value", async () => {
  // Given: an apply that changed policies but did not create a token
  let writes = 0;
  const io: SealIo = {
    read: async () => ({}),
    write: async () => {
      writes += 1;
    },
  };

  // When: there is nothing to seal
  const lines = await applySeals([], io);

  // Then: existing encrypted files stay untouched
  expect(lines).toEqual(["no new token values"]);
  expect(writes).toBe(0);
});

describe("toolchain pin", () => {
  test("mise requires the same OpenTofu pin Salir uses for state", () => {
    // Given: the project toolchain file
    const mise = readFileSync(resolve(root, ".mise.toml"), "utf8");

    // When: the tools table is read
    // Then: OpenTofu is a required tool at the reviewed 1.12.6 pin
    expect(mise).toContain('opentofu = "1.12.6"');
  });

  test("sops creation rules match root encrypted files", () => {
    // Given: the sops creation rules
    const rules = readFileSync(resolve(root, ".sops.yaml"), "utf8");

    // When: the path rule is read
    // Then: root global, staging, and production files are encrypted
    expect(rules).toContain("^\\.env\\.(global|staging|production|ci)\\.enc\\.json$");
  });
});
