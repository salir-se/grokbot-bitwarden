import { describe, expect, test } from "bun:test";

import { generateTotpCode, parseTotpInput, SecretBytes } from "../src/index.ts";

describe("parseTotpInput (RFC 6238, G-03, SEC-1)", () => {
  test("parses a raw Base32 secret with spaces/lowercase and stores decoded bytes in SecretBytes", () => {
    // Given: a human-formatted raw Base32 TOTP seed with lowercase letters and spaces
    const rawSeed = "jbsw y3dp ehpk 3pxp";

    // When: the TOTP input is classified and parsed
    const parsed = parseTotpInput(rawSeed);

    // Then: it is recognized as a raw Base32 seed with default SHA-1 / 6-digit / 30-second parameters
    expect(parsed.kind).toBe("raw_base32");
    expect(parsed.algorithm).toBe("SHA-1");
    expect(parsed.digits).toBe(6);
    expect(parsed.periodSec).toBe(30);

    // And: the decoded key is stored in a non-serializable SecretBytes buffer that wipes cleanly
    expect(parsed.secret).toBeInstanceOf(SecretBytes);
    expect(parsed.secret.toString()).toBe("[REDACTED]");
    expect(parsed.secret.byteLength).toBe(10);
    expect(parsed.secret.expose((bytes) => Array.from(bytes))).toEqual([
      0x48, 0x65, 0x6c, 0x6c, 0x6f, 0x21, 0xde, 0xad, 0xbe, 0xef,
    ]);

    parsed.secret.zeroize();
    expect(parsed.secret.isZeroized).toBe(true);
  });

  test("parses an otpauth://totp URI from SecretBytes with custom algorithm, digits, and period", () => {
    // Given: an otpauth://totp URI wrapped inside SecretBytes specifying SHA-256, 8 digits, and a 60-second period
    const uri =
      "otpauth://totp/Example:alice@example.com?secret=JBSWY3DPEHPK3PXP&issuer=Example&algorithm=SHA256&digits=8&period=60";
    const wrapped = SecretBytes.fromUtf8(uri);

    // When: the wrapped URI is parsed
    const parsed = parseTotpInput(wrapped);

    // Then: it is classified as an otpauth URI with all custom parameters extracted into SecretBytes
    expect(parsed.kind).toBe("otpauth_uri");
    expect(parsed.algorithm).toBe("SHA-256");
    expect(parsed.digits).toBe(8);
    expect(parsed.periodSec).toBe(60);
    expect(parsed.secret.byteLength).toBe(10);

    wrapped.zeroize();
    parsed.secret.zeroize();
  });

  test("parses an otpauth://totp URI with default params as well as SHA-1 and SHA-512", () => {
    // Given: otpauth://totp URIs using default settings, explicit SHA-1, and explicit SHA-512
    const defaultUri = "otpauth://totp/Example:bob@example.com?secret=JBSWY3DPEHPK3PXP";
    const sha1Uri =
      "otpauth://totp/Example:bob@example.com?secret=JBSWY3DPEHPK3PXP&algorithm=SHA1&digits=6&period=30";
    const sha512Uri =
      "otpauth://totp/Example:bob@example.com?secret=JBSWY3DPEHPK3PXP&algorithm=SHA-512&digits=8&period=45";

    // When: each URI is parsed
    const parsedDefault = parseTotpInput(defaultUri);
    const parsedSha1 = parseTotpInput(sha1Uri);
    const parsedSha512 = parseTotpInput(sha512Uri);

    // Then: each configuration reflects its default or explicit algorithm, digit count, and period
    expect(parsedDefault.algorithm).toBe("SHA-1");
    expect(parsedDefault.digits).toBe(6);
    expect(parsedDefault.periodSec).toBe(30);

    expect(parsedSha1.algorithm).toBe("SHA-1");
    expect(parsedSha1.digits).toBe(6);
    expect(parsedSha1.periodSec).toBe(30);

    expect(parsedSha512.algorithm).toBe("SHA-512");
    expect(parsedSha512.digits).toBe(8);
    expect(parsedSha512.periodSec).toBe(45);

    parsedDefault.secret.zeroize();
    parsedSha1.secret.zeroize();
    parsedSha512.secret.zeroize();
  });

  test("rejects pre-computed numeric TOTP codes, short raw Base32 seeds, and spaces/+ in otpauth secret", () => {
    // Given: pre-computed numeric TOTP codes, under-length raw seeds, and otpauth URIs with space or '+' in secret
    const invalidCases = [
      "234567",
      "12345678",
      "234 567",
      "JBSWY3DP",
      "otpauth://totp/Example:alice@example.com?secret=JBSWY3DP+EHPK3PXP",
      "otpauth://totp/Example:alice@example.com?secret=JBSWY3DP%20EHPK3PXP",
    ];

    // When: each invalid input is passed to the TOTP parser
    // Then: every case fails closed by throwing an error
    for (const bad of invalidCases) {
      expect(() => parseTotpInput(bad)).toThrow();
    }
  });

  test("rejects unsupported otpauth types, invalid parameters, and malformed Base32 without leaking the secret", () => {
    // Given: malformed or unsupported TOTP inputs containing a canary seed value
    const canarySeed = "CNRYSEED234567";
    const invalidInputs = [
      "",
      "   ",
      "====",
      "A",
      "otpauth://[malformed",
      `otpauth://hotp/Example?secret=${canarySeed}`,
      "otpauth://totp/Example?issuer=NoSecret",
      `otpauth://totp/Example?secret=${canarySeed}&algorithm=MD5`,
      `otpauth://totp/Example?secret=${canarySeed}&digits=7`,
      `otpauth://totp/Example?secret=${canarySeed}&period=0`,
      `otpauth://totp/Example?secret=${canarySeed}&period=abc`,
      `otpauth://totp/Example?secret=INVALID!BASE32!${canarySeed}`,
      "steam://JBSWY3DPEHPK3PXP",
      "not-valid-base32-!@#$",
    ];

    // When: each invalid input is rejected by the TOTP parser
    // Then: an error is thrown and the canary seed never appears in any error message
    for (const bad of invalidInputs) {
      let caught: Error | undefined;
      try {
        parseTotpInput(bad);
      } catch (err) {
        caught = err as Error;
      }

      expect(caught).toBeDefined();
      expect(caught?.message).not.toContain(canarySeed);
    }
  });
});

describe("generateTotpCode (RFC 6238 Appendix B official test vectors)", () => {
  // RFC 6238 Appendix B test secrets (ASCII):
  // SHA-1:   "12345678901234567890" (20 bytes)
  // SHA-256: "12345678901234567890123456789012" (32 bytes)
  // SHA-512: "1234567890123456789012345678901234567890123456789012345678901234" (64 bytes)

  test("matches all RFC 6238 Appendix B 8-digit vectors for SHA-1, SHA-256, and SHA-512", async () => {
    // Given: the official RFC 6238 Appendix B test secrets and reference timestamps for SHA-1, SHA-256, and SHA-512
    const sha1Secret = SecretBytes.fromUtf8("12345678901234567890");
    const sha256Secret = SecretBytes.fromUtf8("12345678901234567890123456789012");
    const sha512Secret = SecretBytes.fromUtf8(
      "1234567890123456789012345678901234567890123456789012345678901234",
    );

    const vectors: ReadonlyArray<{
      readonly timeSec: number;
      readonly sha1: string;
      readonly sha256: string;
      readonly sha512: string;
    }> = [
      { timeSec: 59, sha1: "94287082", sha256: "46119246", sha512: "90693936" },
      { timeSec: 1111111109, sha1: "07081804", sha256: "68084774", sha512: "25091201" },
      { timeSec: 1111111111, sha1: "14050471", sha256: "67062674", sha512: "99943326" },
      { timeSec: 1234567890, sha1: "89005924", sha256: "91819424", sha512: "93441116" },
      { timeSec: 2000000000, sha1: "69279037", sha256: "90698825", sha512: "38618901" },
      { timeSec: 20000000000, sha1: "65353130", sha256: "77737706", sha512: "47863826" },
    ];

    try {
      // When: 8-digit TOTP codes are generated for every algorithm and reference timestamp
      // Then: every generated code matches the RFC 6238 specification exactly
      for (const vector of vectors) {
        const timestampMs = vector.timeSec * 1000;

        const codeSha1 = await generateTotpCode(sha1Secret, {
          timestampMs,
          digits: 8,
          algorithm: "SHA-1",
        });
        const codeSha256 = await generateTotpCode(sha256Secret, {
          timestampMs,
          digits: 8,
          algorithm: "SHA-256",
        });
        const codeSha512 = await generateTotpCode(sha512Secret, {
          timestampMs,
          digits: 8,
          algorithm: "SHA-512",
        });

        expect(codeSha1).toBe(vector.sha1);
        expect(codeSha256).toBe(vector.sha256);
        expect(codeSha512).toBe(vector.sha512);
      }
    } finally {
      sha1Secret.zeroize();
      sha256Secret.zeroize();
      sha512Secret.zeroize();
    }
  });

  test("a retry in the next 30-second window gets the new six-digit code immediately", async () => {
    // Given: a login uses default settings and the published RFC 4226 test seed.
    const secret = SecretBytes.fromUtf8("12345678901234567890");

    try {
      // When: a retry crosses the exact boundary between counters 1 and 2.
      const before = await generateTotpCode(secret, { timestampMs: 59_999 });
      const after = await generateTotpCode(secret, { timestampMs: 60_000 });

      // Then: the previous code works through the last millisecond and changes on the boundary.
      expect(before).toBe("287082");
      expect(after).toBe("359152");
    } finally {
      secret.zeroize();
    }
  });

  test("rejects zeroized secrets, empty secrets, and invalid generation options", async () => {
    // Given: a wiped secret, an empty secret, and a valid secret for boundary option checks
    const wiped = SecretBytes.fromUtf8("12345678901234567890");
    wiped.zeroize();

    const empty = SecretBytes.fromBytes(new Uint8Array(0));
    const valid = SecretBytes.fromUtf8("12345678901234567890");

    try {
      // When: TOTP generation is attempted with wiped, empty, or out-of-range inputs
      // Then: each invalid call rejects cleanly
      await expect(generateTotpCode(wiped)).rejects.toThrow("zeroized");
      await expect(generateTotpCode(empty)).rejects.toThrow("empty");
      await expect(generateTotpCode(valid, { timestampMs: -1 })).rejects.toThrow("timestampMs");
      await expect(generateTotpCode(valid, { timestampMs: 1e25 })).rejects.toThrow("timestampMs");
      await expect(generateTotpCode(valid, { periodSec: 0 })).rejects.toThrow("periodSec");
      await expect(generateTotpCode(valid, { digits: 7 as 6 })).rejects.toThrow("digits");

      // And: the maximum safe JavaScript timestamp still produces a valid 6-digit code without wraparound
      expect(await generateTotpCode(valid, { timestampMs: Number.MAX_SAFE_INTEGER })).toMatch(
        /^\d{6}$/,
      );
    } finally {
      empty.zeroize();
      valid.zeroize();
    }
  });
});
