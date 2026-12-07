import { describe, expect, test } from "bun:test";

import {
  canonicalJsonStringify,
  createConnectionId,
  createGrantId,
  createItemRef,
  isConnectionHandle,
  isHex64,
  isPlainRecord,
  isRequestHandle,
  requireExactFields,
  sanitizeDiscoveryItemName,
  validateFillCredentialInput,
  validateRequestBitwardenLoginsInput,
  validateSearchBitwardenItemsInput,
} from "../src/index.ts";

describe("validateSearchBitwardenItemsInput (schemas/search-bitwarden-items.schema.json, SEC-20)", () => {
  test("accepts a valid query with default limit and optional connection_id", () => {
    // Given: a valid metadata search query scoped to an existing Bitwarden connection
    const connectionId = createConnectionId();
    const input = { query: "github", connection_id: connectionId };

    // When: the search tool input is validated
    const result = validateSearchBitwardenItemsInput(input);

    // Then: validation succeeds and applies the default result limit of 5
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
    // Given: invalid search payloads attempting short/wildcard/invisible-char enumeration, bad limits, or extra fields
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

    // When: each invalid search payload is validated
    // Then: every payload is rejected with INVALID_ARGUMENT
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
    // Given: a well-formed login approval request targeting an HTTPS billing portal with an opaque item reference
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

    // When: the login request input is validated
    const result = validateRequestBitwardenLoginsInput(input);

    // Then: validation succeeds and preserves all normalized request fields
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
    // Given: a login request whose target website uses plaintext HTTP
    const input = {
      goal: "Sign in",
      logins: [
        {
          website: "http://example.com/login",
          reason: "Test",
        },
      ],
    };

    // When: the login request input is validated
    const result = validateRequestBitwardenLoginsInput(input);

    // Then: validation fails closed with INSECURE_ORIGIN
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe("INSECURE_ORIGIN");
    }
  });

  test("rejects invalid goal, empty/oversized logins, invalid item_ref/keywords, and unknown keys", () => {
    // Given: malformed login request payloads violating schema bounds, URL prefix rules, or unknown-key restrictions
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

    // When: each malformed login request is validated
    // Then: every payload is rejected with INVALID_ARGUMENT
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
    // Given: a fill credential request with a valid grant handle and HTTPS site
    const entryId = createGrantId();
    const input = {
      entry_id: entryId,
      site: "https://accounts.example.com/login",
    };

    // When: the fill request is validated
    const result = validateFillCredentialInput(input);

    // Then: validation succeeds with default login mode and automatic form submission enabled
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
    // Given: a fill request explicitly requesting TOTP-only fill without submitting the form
    const input = {
      entry_id: "entry_123",
      site: "https://accounts.example.com/2fa",
      mode: "totp_only",
      submit: false,
    };

    // When: the fill request is validated
    const result = validateFillCredentialInput(input);

    // Then: the explicit mode and submit flag are preserved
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
    // Given: a fill request targeting a loopback IP address
    // And: a set of fill requests with invalid entry IDs, malformed URLs, unknown modes, or extra keys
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

    // When: the insecure site request is evaluated
    // Then: it is rejected with INSECURE_ORIGIN
    expect(insecureSite.ok).toBe(false);
    if (!insecureSite.ok) {
      expect(insecureSite.code).toBe("INSECURE_ORIGIN");
    }

    // And: every malformed fill request is rejected with INVALID_ARGUMENT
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
    // Given: an untrusted vault item name containing control characters, bidi overrides, and newlines
    // And: an overlong vault item name exceeding the 120-character discovery cap
    const dirty = "  \u0000Acme\r\nAdmin\tPortal\u0007\u202E\u0085  ";
    const overlong = `${"A".repeat(150)}`;

    // When: both item names are sanitized for discovery output
    const cleaned = sanitizeDiscoveryItemName(dirty);
    const truncated = sanitizeDiscoveryItemName(overlong);

    // Then: control characters are stripped, line breaks collapse to single spaces, and length is capped at 120 characters
    expect(cleaned).toBe("Acme Admin Portal");
    expect(truncated.length).toBe(120);
    expect(truncated).toBe("A".repeat(120));
  });
});

describe("shared handle, record, and canonical JSON primitives", () => {
  test("validates opaque connection handles, request handles, and lowercase 64-hex digests", () => {
    // Given: valid and malformed connection handles, request handles, and SHA-256 hex strings
    const validConnection = `c.${"a0".repeat(11)}`;
    const validRequest = `r.${"Ab_-09".repeat(3)}abcd`;
    const validHex = "0123456789abcdef".repeat(4);

    // When: each identifier validator evaluates valid and invalid values
    // Then: only exact canonical formats are accepted
    expect(isConnectionHandle(validConnection)).toBe(true);
    expect(isConnectionHandle("c.UPPERCASE012345678901")).toBe(false);
    expect(isConnectionHandle(123)).toBe(false);

    expect(isRequestHandle(validRequest)).toBe(true);
    expect(isRequestHandle("r.short")).toBe(false);
    expect(isRequestHandle(null)).toBe(false);

    expect(isHex64(validHex)).toBe(true);
    expect(isHex64(validHex.toUpperCase())).toBe(false);
    expect(isHex64("abcd")).toBe(false);
  });

  test("enforces exact own data fields and deterministic canonical JSON serialization", () => {
    // Given: a plain object with exact fields, an object with an accessor property, and nested unsorted JSON
    const valid = { a: 1, b: 2 };
    const withGetter = Object.defineProperty({ a: 1 }, "b", { get: () => 2, enumerable: true });
    const fail = (): never => {
      throw new Error("BAD_RECORD");
    };

    // When: the record and canonical JSON helpers run
    const checked = requireExactFields(valid, ["a", "b"], fail);
    const canonical = canonicalJsonStringify({
      z: 1,
      a: [undefined, { d: 2, c: 3, ignored: undefined }],
    });

    // Then: valid plain records pass, accessors/extra keys/non-plain objects fail, and JSON keys are sorted deterministically
    expect(isPlainRecord(valid)).toBe(true);
    expect(isPlainRecord([])).toBe(false);
    expect(isPlainRecord(null)).toBe(false);
    expect(checked).toBe(valid);
    expect(() => requireExactFields(withGetter, ["a", "b"], fail)).toThrow("BAD_RECORD");
    expect(() => requireExactFields({ a: 1 }, ["a", "b"], fail)).toThrow("BAD_RECORD");
    expect(() => requireExactFields(new Date(), [], fail)).toThrow("BAD_RECORD");
    expect(canonical).toBe('{"a":[null,{"c":3,"d":2}],"z":1}');
  });
});
