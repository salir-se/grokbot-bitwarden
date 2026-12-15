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

describe("opaque references for the agent", () => {
  test("each kind of reference has its own public prefix and cannot stand in for another", () => {
    // Given: one connection, request, Grant, Item Reference and audit event.
    const references = [
      ["connection", "bwc_", createConnectionId()],
      ["request", "bwr_", createRequestId()],
      ["grant", "bwg_", createGrantId()],
      ["itemRef", "bwi_", createItemRef()],
      ["audit", "bwa_", createAuditEventRef()],
    ] as const;

    // When: a tool receives a reference from any stage of the same journey.
    for (const [kind, prefix, reference] of references) {
      // Then: it follows the published format and is accepted only for its intended purpose.
      expect(reference.slice(0, 4)).toBe(prefix);
      expect(reference.slice(4)).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}$/);
      for (const [expectedKind] of references) {
        expect(isValidPrefixedId(expectedKind, reference)).toBe(kind === expectedKind);
      }
    }
  });

  test("a mistyped Grant handle cannot identify a credential release", () => {
    // Given: a well-formed handle and a lookalike with a letter outside the ULID alphabet.
    const valid = "bwg_01ARZ3NDEKTSV4RRFFQ69G5FAV";

    // When: the caller substitutes I for 1 or drops a character.
    // Then: only the intact handle passes validation.
    expect(isValidPrefixedId("grant", valid)).toBe(true);
    expect(isValidPrefixedId("grant", valid.replace("1", "I"))).toBe(false);
    expect(isValidPrefixedId("grant", valid.slice(0, -1))).toBe(false);
    expect(isValidPrefixedId("grant", "bwg_not-a-valid-ulid")).toBe(false);
  });
});

describe("credential lifetime", () => {
  test("diagnostics cannot reveal credentials while they are still usable", () => {
    // Given: the receiver holds a credential for an approved operation.
    const secret = SecretBytes.fromUtf8("CNRY-super-secret-password-99");
    try {
      // When: the value is rendered for text, JSON or interactive diagnostics.
      // Then: every representation hides both the text and the underlying bytes.
      expect(String(secret)).toBe("[REDACTED]");
      expect(JSON.stringify({ secret })).toBe('{"secret":"[REDACTED]"}');
      expect(Bun.inspect(secret)).toBe("[REDACTED]");
    } finally {
      secret.zeroize();
    }
  });

  test("cleanup wipes borrowed credential bytes and refuses further access", () => {
    // Given: a fill operation still has a view of the credential.
    const original = Uint8Array.of(7, 8, 9);
    const secret = SecretBytes.fromBytes(original);
    const borrowed = secret.expose((bytes) => bytes);
    expect(borrowed).toEqual(original);

    // When: cleanup runs and is retried after the operation has ended.
    secret.zeroize();
    secret.zeroize();

    // Then: no stale view or fresh request can recover the credential.
    expect(borrowed).toEqual(Uint8Array.of(0, 0, 0));
    expect(secret.isZeroized).toBe(true);
    expect(secret.byteLength).toBe(0);
    expect(() => secret.expose(() => {})).toThrow("already been zeroized");

    // And: cleanup only modifies the receiver's own copy.
    expect(original).toEqual(Uint8Array.of(7, 8, 9));
  });
});

describe("redaction before sharing a message", () => {
  test("a repeated pairing token is hidden everywhere without losing the surrounding message", () => {
    // Given: a message accidentally includes the same pairing token twice.
    const token = `${"a".repeat(64)}_${"f".repeat(64)}`;

    // When: the message is prepared for sharing.
    const result = redactLeakedTokens(`first ${token}, retry ${token}`);

    // Then: both copies disappear and the owner can still see what happened.
    expect(result.matched).toBe(true);
    expect(result.matchedKinds).toEqual(["psk_token"]);
    expect(result.redacted).toBe("first [REDACTED_PSK_TOKEN], retry [REDACTED_PSK_TOKEN]");
  });

  test("codes are private during pairing and ordinary text outside it", () => {
    // Given: either capitalization could be a rendezvous code or an ordinary reference.
    for (const message of ["Code ABC-123-XYZ", "Code abc-123-xyz"]) {
      // When: the same message appears with and without an active connection card.
      const active = redactLeakedTokens(message, { connectCardActive: true });
      const inactive = redactLeakedTokens(message, {
        connectCardActive: false,
      });

      // Then: only the active pairing flow masks it.
      expect(active.matched).toBe(true);
      expect(active.matchedKinds).toEqual(["rendezvous_code"]);
      expect(active.redacted).toBe("Code [REDACTED_RENDEZVOUS_CODE]");
      expect(inactive).toEqual({
        matched: false,
        matchedKinds: [],
        redacted: message,
      });
    }
  });

  test("session keys remain private even when the first character is + or /", () => {
    // Given: a Bitwarden session key pasted after a variable name or a space.
    for (const [label, first] of [
      ["BW_SESSION=", "A"],
      ["BW_SESSION=", "+"],
      ["key ", "/"],
    ] as const) {
      const session = `${first}${"A".repeat(85)}==`;

      // When: the message is scanned outside pairing.
      const result = redactLeakedTokens(label + session);

      // Then: the entire key is hidden, including a leading punctuation character.
      expect(result.matched).toBe(true);
      expect(result.matchedKinds).toEqual(["bw_session"]);
      expect(result.redacted).toBe(label + "[REDACTED_BW_SESSION]");
    }
  });
});
