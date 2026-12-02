import { describe, expect, test } from "bun:test";

import { createGrantId, createItemRef, SecretBytes } from "@grokbot-bitwarden/common";

import type { EphemeralItemDiscoveryEntry, FillBackend } from "../src/index.ts";

describe("@grokbot-bitwarden/fill-executor contracts", () => {
  test("FillBackend interface accepts SecretBytes and returns FillOutcome", async () => {
    const stubBackend: FillBackend = {
      backendKind: "f1_host_cdp",
      async fill(_req, credential) {
        expect(credential.byteLength).toBeGreaterThan(0);
        return { submitted: true, fieldsFilled: ["username", "password"] };
      },
    };

    const secret = SecretBytes.fromUtf8("CNRY-fill-contract-test");
    const outcome = await stubBackend.fill(
      {
        entryId: createGrantId(),
        siteOrigin: "https://example.com",
        mode: "login",
        submit: true,
      },
      secret,
    );
    secret.zeroize();

    expect(outcome.submitted).toBe(true);
    expect(secret.isZeroized).toBe(true);
  });

  test("EphemeralItemDiscoveryEntry uses bwi_ ItemRef with hosts only (ADR-014)", () => {
    const entry: EphemeralItemDiscoveryEntry = {
      itemRef: createItemRef(),
      name: "Acme Staging Admin",
      hosts: ["staging.acme.example"],
      expiresAtMs: Date.now() + 300_000,
    };
    expect(entry.itemRef).toStartWith("bwi_");
    expect(entry.hosts).toEqual(["staging.acme.example"]);
  });
});
