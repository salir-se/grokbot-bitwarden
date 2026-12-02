import { describe, expect, test } from "bun:test";

import {
  createAuditEventRef,
  createConnectionId,
  createGrantId,
  createItemRef,
  createRequestId,
  isValidPrefixedId,
  redactLeakedTokens,
  SecretBytes,
} from "../src/index.ts";

describe("prefixed ULID generators (§6.9)", () => {
  test("generates valid prefixed ULIDs for all entity kinds", () => {
    expect(isValidPrefixedId("connection", createConnectionId())).toBe(true);
    expect(isValidPrefixedId("request", createRequestId())).toBe(true);
    expect(isValidPrefixedId("grant", createGrantId())).toBe(true);
    expect(isValidPrefixedId("itemRef", createItemRef())).toBe(true);
    expect(isValidPrefixedId("audit", createAuditEventRef())).toBe(true);
  });

  test("rejects wrong prefixes and non-Crockford characters", () => {
    expect(isValidPrefixedId("grant", createConnectionId())).toBe(false);
    expect(isValidPrefixedId("itemRef", createGrantId())).toBe(false);
    expect(isValidPrefixedId("grant", "bwg_not-a-valid-ulid")).toBe(false);
  });
});

describe("SecretBytes (ADR-010, INV-3, SEC-1)", () => {
  test("never leaks value through JSON or string coercion and wipes on zeroize()", () => {
    const canary = "CNRY-super-secret-password-99";
    const secret = SecretBytes.fromUtf8(canary);

    expect(secret.toString()).toBe("[REDACTED]");
    expect(JSON.stringify({ secret })).toBe('{"secret":"[REDACTED]"}');
    expect(Bun.inspect(secret)).toBe("[REDACTED]");
    expect(Bun.inspect(secret)).not.toContain("67, 78");

    let capturedRef: Uint8Array | undefined;
    secret.expose((bytes) => {
      capturedRef = bytes;
      expect(new TextDecoder().decode(bytes)).toBe(canary);
    });

    secret.zeroize();
    expect(secret.isZeroized).toBe(true);
    expect(secret.byteLength).toBe(0);
    expect(capturedRef?.every((b) => b === 0)).toBe(true);
    expect(() => secret.expose(() => {})).toThrow("already been zeroized");
  });
});

describe("redactLeakedTokens (SEC-5, G-07, T-SEC-03)", () => {
  test("detects and redacts 129-char PSK tokens", () => {
    const pskToken = `${"a".repeat(64)}_${"f".repeat(64)}`;
    const result = redactLeakedTokens(`Here is my token: ${pskToken}`);
    expect(result.matched).toBe(true);
    expect(result.matchedKinds).toEqual(["psk_token"]);
    expect(result.redacted).not.toContain(pskToken);
    expect(result.redacted).toContain("[REDACTED_PSK_TOKEN]");
  });

  test("redacts rendezvous code only when connect card is active", () => {
    const msg = "Code ABC-123-XYZ";
    expect(redactLeakedTokens(msg, { connectCardActive: false }).matched).toBe(false);
    const active = redactLeakedTokens(msg, { connectCardActive: true });
    expect(active.matched).toBe(true);
    expect(active.matchedKinds).toEqual(["rendezvous_code"]);
    expect(active.redacted).toBe("Code [REDACTED_RENDEZVOUS_CODE]");
  });

  test("redacts 88-char BW_SESSION Base64 keys including + or / prefixes", () => {
    const bwSession = `${"A".repeat(86)}==`;
    const result = redactLeakedTokens(`BW_SESSION=${bwSession}`);
    expect(result.matched).toBe(true);
    expect(result.matchedKinds).toEqual(["bw_session"]);
    expect(result.redacted).not.toContain(bwSession);

    const plusPrefixed = `+${"B".repeat(85)}==`;
    const plusResult = redactLeakedTokens(`BW_SESSION=${plusPrefixed}`);
    expect(plusResult.matched).toBe(true);
    expect(plusResult.redacted).toBe("BW_SESSION=[REDACTED_BW_SESSION]");

    const slashPrefixed = `/${"C".repeat(85)}==`;
    const slashResult = redactLeakedTokens(`key ${slashPrefixed}`);
    expect(slashResult.matched).toBe(true);
    expect(slashResult.redacted).toBe("key [REDACTED_BW_SESSION]");
  });

  test("redacts lowercase rendezvous codes when connect card is active", () => {
    const result = redactLeakedTokens("code abc-123-xyz", { connectCardActive: true });
    expect(result.matched).toBe(true);
    expect(result.matchedKinds).toEqual(["rendezvous_code"]);
    expect(result.redacted).toBe("code [REDACTED_RENDEZVOUS_CODE]");
  });
});
