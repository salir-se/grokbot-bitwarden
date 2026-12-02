import { describe, expect, test } from "bun:test";

import {
  createConnectionId,
  createGrantId,
  createItemRef,
  sanitizeDiscoveryItemName,
  validateFillCredentialInput,
  validateRequestBitwardenLoginsInput,
  validateSearchBitwardenItemsInput,
} from "../src/index.ts";

describe("validateSearchBitwardenItemsInput (schemas/search-bitwarden-items.schema.json, SEC-20)", () => {
  test("accepts a valid query with default limit and optional connection_id", () => {
    // Given
    const connectionId = createConnectionId();
    const input = { query: "github", connection_id: connectionId };

    // When
    const result = validateSearchBitwardenItemsInput(input);

    // Then
    expect(result).toEqual({
      ok: true,
      value: {
        query: "github",
        connection_id: connectionId,
        limit: 5,
      },
    });
  });

  test("rejects short queries, wildcards, whitespace-only queries, out-of-range limits, bad connection_id, and unknown keys", () => {
    // Given
    const invalidCases: unknown[] = [
      null,
      "not-an-object",
      [],
      {},
      { query: "a" },
      { query: "a".repeat(81) },
      { query: "   " },
      { query: "\u0000\u0001" },
      { query: "\u200B\u200B" },
      { query: "git\u202Ehub" },
      { query: "git*" },
      { query: "*" },
      { query: "github", limit: 0 },
      { query: "github", limit: 11 },
      { query: "github", limit: 2.5 },
      { query: "github", connection_id: "bwg_not_a_connection" },
      { query: "github", extra: true },
    ];

    // When & Then
    for (const bad of invalidCases) {
      const result = validateSearchBitwardenItemsInput(bad);
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.code).toBe("INVALID_ARGUMENT");
      }
    }
  });
});

describe("validateRequestBitwardenLoginsInput (schemas/request-bitwarden-logins.schema.json)", () => {
  test("accepts a valid login request with optional item_ref, keywords, and repick", () => {
    // Given
    const connectionId = createConnectionId();
    const itemRef = createItemRef();
    const input = {
      goal: "Sign in to billing portal",
      connection_id: connectionId,
      logins: [
        {
          website: "https://billing.example.com/login",
          reason: "Download monthly invoice",
          item_ref: itemRef,
          keywords: ["billing", "prod"],
          repick: true,
        },
      ],
    };

    // When
    const result = validateRequestBitwardenLoginsInput(input);

    // Then
    expect(result).toEqual({
      ok: true,
      value: {
        goal: "Sign in to billing portal",
        connection_id: connectionId,
        logins: [
          {
            website: "https://billing.example.com/login",
            reason: "Download monthly invoice",
            item_ref: itemRef,
            keywords: ["billing", "prod"],
            repick: true,
          },
        ],
      },
    });
  });

  test("returns INSECURE_ORIGIN when any login website uses non-HTTPS or disallowed host", () => {
    // Given
    const input = {
      goal: "Sign in",
      logins: [
        {
          website: "http://example.com/login",
          reason: "Test",
        },
      ],
    };

    // When
    const result = validateRequestBitwardenLoginsInput(input);

    // Then
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe("INSECURE_ORIGIN");
    }
  });

  test("rejects invalid goal, empty/oversized logins, invalid item_ref/keywords, and unknown keys", () => {
    // Given
    const validLogin = { website: "https://example.com/login", reason: "Sign in" };
    const invalidCases: unknown[] = [
      null,
      { goal: "", logins: [validLogin] },
      { goal: "   ", logins: [validLogin] },
      { goal: "g".repeat(141), logins: [validLogin] },
      { goal: "ok", connection_id: "invalid", logins: [validLogin] },
      { goal: "ok", logins: [] },
      { goal: "ok", logins: Array.from({ length: 6 }, () => validLogin) },
      { goal: "ok", logins: ["not-an-object"] },
      { goal: "ok", logins: [{ website: "HTTPS://example.com/login", reason: "ok" }] },
      { goal: "ok", logins: [{ website: "https:example.com", reason: "ok" }] },
      { goal: "ok", logins: [{ website: "\nhttps://example.com/login\n", reason: "ok" }] },
      { goal: "ok", logins: [{ website: "https://example.com", reason: "" }] },
      { goal: "ok", logins: [{ website: "https://example.com", reason: "r".repeat(101) }] },
      {
        goal: "ok",
        logins: [{ website: "https://example.com", reason: "ok", item_ref: "bwg_wrong" }],
      },
      {
        goal: "ok",
        logins: [{ website: "https://example.com", reason: "ok", keywords: [] }],
      },
      {
        goal: "ok",
        logins: [
          {
            website: "https://example.com",
            reason: "ok",
            keywords: ["1", "2", "3", "4", "5", "6"],
          },
        ],
      },
      {
        goal: "ok",
        logins: [{ website: "https://example.com", reason: "ok", keywords: [""] }],
      },
      {
        goal: "ok",
        logins: [{ website: "https://example.com", reason: "ok", repick: "yes" }],
      },
      {
        goal: "ok",
        logins: [{ website: "https://example.com", reason: "ok", extra: 1 }],
      },
      { goal: "ok", logins: [validLogin], unexpected: true },
    ];

    // When & Then
    for (const bad of invalidCases) {
      const result = validateRequestBitwardenLoginsInput(bad);
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.code).toBe("INVALID_ARGUMENT");
      }
    }
  });
});

describe("validateFillCredentialInput (schemas/fill-credential.schema.json)", () => {
  test("accepts a valid fill input and applies default mode and submit", () => {
    // Given
    const entryId = createGrantId();
    const input = {
      entry_id: entryId,
      site: "https://accounts.example.com/login",
    };

    // When
    const result = validateFillCredentialInput(input);

    // Then
    expect(result).toEqual({
      ok: true,
      value: {
        entry_id: entryId,
        site: "https://accounts.example.com/login",
        mode: "login",
        submit: true,
      },
    });
  });

  test("accepts explicit mode and submit flags", () => {
    // Given
    const input = {
      entry_id: "entry_123",
      site: "https://accounts.example.com/2fa",
      mode: "totp_only",
      submit: false,
    };

    // When
    const result = validateFillCredentialInput(input);

    // Then
    expect(result).toEqual({
      ok: true,
      value: {
        entry_id: "entry_123",
        site: "https://accounts.example.com/2fa",
        mode: "totp_only",
        submit: false,
      },
    });
  });

  test("rejects insecure sites with INSECURE_ORIGIN and invalid fields or unknown keys with INVALID_ARGUMENT", () => {
    // Given
    const insecureSite = validateFillCredentialInput({
      entry_id: "entry_123",
      site: "https://127.0.0.1/login",
    });

    const invalidCases: unknown[] = [
      null,
      { entry_id: "", site: "https://example.com" },
      { entry_id: "e".repeat(65), site: "https://example.com" },
      { entry_id: "entry_1", site: "not-a-url" },
      { entry_id: "entry_1", site: "HTTPS://example.com/login" },
      { entry_id: "entry_1", site: "https:example.com" },
      { entry_id: "entry_1", site: "\nhttps://example.com/login\n" },
      { entry_id: "entry_1", site: "https://example.com", mode: "autofill_all" },
      { entry_id: "entry_1", site: "https://example.com", submit: "true" },
      { entry_id: "entry_1", site: "https://example.com", unknown: 1 },
    ];

    // When & Then
    expect(insecureSite.ok).toBe(false);
    if (!insecureSite.ok) {
      expect(insecureSite.code).toBe("INSECURE_ORIGIN");
    }

    for (const bad of invalidCases) {
      const result = validateFillCredentialInput(bad);
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.code).toBe("INVALID_ARGUMENT");
      }
    }
  });
});

describe("sanitizeDiscoveryItemName (NV-03, ADR-014, SEC-20)", () => {
  test("strips ASCII/Unicode control chars and bidi overrides, collapses newlines, trims, and caps at 120 chars", () => {
    // Given
    const dirty = "  \u0000Acme\r\nAdmin\tPortal\u0007\u202E\u0085  ";
    const overlong = `${"A".repeat(150)}`;

    // When
    const cleaned = sanitizeDiscoveryItemName(dirty);
    const truncated = sanitizeDiscoveryItemName(overlong);

    // Then
    expect(cleaned).toBe("Acme Admin Portal");
    expect(truncated.length).toBe(120);
    expect(truncated).toBe("A".repeat(120));
  });
});
