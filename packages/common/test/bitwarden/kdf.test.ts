import { describe, expect, test } from "bun:test";
import { createHmac, pbkdf2Sync } from "node:crypto";

import {
  ARGON2ID_MAX_ITERATIONS,
  ARGON2ID_MAX_MEMORY_MIB,
  ARGON2ID_MAX_PARALLELISM,
  ARGON2ID_MIN_ITERATIONS,
  ARGON2ID_MIN_MEMORY_MIB,
  ARGON2ID_MIN_PARALLELISM,
  type Argon2idFunction,
  assertUsableKdfConfig,
  BitwardenCryptoError,
  type BitwardenErrorCode,
  type BitwardenKdfConfig,
  deriveLoginCredential,
  deriveMasterKey,
  hkdfExpandSha256,
  normalizeEmailSalt,
  parsePreloginReply,
  PBKDF2_MAX_ITERATIONS,
  PBKDF2_MIN_ITERATIONS,
  stretchMasterKey,
} from "../../src/bitwarden/index.ts";

const PASSWORD_TEXT = "outcome-canary-master-password";
const EMAIL_TEXT = "Owner@Example.invalid";

/** Independent expand-only HKDF oracle (the module must match RFC 5869 expand with PRK = input). */
function hkdfExpandOracle(prk: Uint8Array, info: string, lengthBytes: number): Buffer {
  const infoBytes = Buffer.from(info, "utf8");
  const block = Buffer.concat([infoBytes, Buffer.from([1])]);
  return createHmac("sha256", Buffer.from(prk)).update(block).digest().subarray(0, lengthBytes);
}

/** Independent PBKDF2 master key oracle (Buffer is a Uint8Array subclass). */
function pbkdf2Oracle(password: string, salt: string, iterations: number): Buffer {
  return pbkdf2Sync(password, salt, iterations, 32, "sha256");
}

describe("Bitwarden prelogin parsing", () => {
  test("parses the classic PBKDF2 prelogin reply into a key-derivation config", () => {
    // Given: a prelogin reply in the documented wire shape for a PBKDF2 account
    const reply = {
      kdf: 0,
      kdfIterations: 600_000,
      kdfMemory: null,
      kdfParallelism: null,
      salt: "ignored",
    };

    // When: the reply is parsed into a key-derivation config
    const config = parsePreloginReply(reply);

    // Then: the config carries the PBKDF2 type and iteration count
    expect(config).toEqual({ kdf: 0, iterations: 600_000, memoryMiB: null, parallelism: null });
  });

  test("parses a nested kdfSettings reply for an Argon2id account", () => {
    // Given: a newer prelogin reply that only carries the nested settings object
    const reply = {
      kdf: null,
      kdfIterations: null,
      kdfMemory: null,
      kdfParallelism: null,
      kdfSettings: { kdfType: 1, iterations: 3, memory: 16, parallelism: 2 },
    };

    // When: the reply is parsed into a key-derivation config
    const config = parsePreloginReply(reply);

    // Then: the Argon2id parameters are taken from the nested settings
    expect(config).toEqual({ kdf: 1, iterations: 3, memoryMiB: 16, parallelism: 2 });
  });

  test("refuses an unknown key-derivation type with a fixed code", () => {
    // Given: a prelogin reply announcing an unsupported key-derivation type
    const reply = { kdf: 2, kdfIterations: 600_000, kdfMemory: null, kdfParallelism: null };

    // When: the reply is parsed
    // Then: the refusal carries the fixed unsupported-type code
    expect(() => parsePreloginReply(reply)).toThrow(BitwardenCryptoError);
    try {
      parsePreloginReply(reply);
      throw new Error("expected refusal");
    } catch (error) {
      expect((error as BitwardenCryptoError).code).toBe("KDF_TYPE_UNSUPPORTED");
    }
  });

  test("refuses malformed replies with a fixed code", () => {
    // Given: replies whose iteration values are missing, fractional, or of the wrong type
    const replies = [
      {},
      { kdf: 0 },
      { kdf: 0, kdfIterations: 1.5 },
      { kdf: 0, kdfIterations: "600000" },
      { kdf: 1, kdfIterations: 3, kdfMemory: null, kdfParallelism: 2 },
      { kdf: 1, kdfIterations: 3, kdfMemory: 16, kdfParallelism: null },
      null,
      "600000",
    ];

    // When: each reply is parsed
    // Then: every malformed reply is refused without echoing its content
    for (const reply of replies) {
      try {
        parsePreloginReply(reply);
        throw new Error("expected refusal for " + JSON.stringify(reply));
      } catch (error) {
        expect((error as BitwardenCryptoError).code).toBe("KDF_PRELOGIN_INVALID");
      }
    }
  });

  test("refuses values below the official client minimums as a possible downgrade", () => {
    // Given: prelogin replies below the documented prelogin minimums
    const replies = [
      { kdf: 0, kdfIterations: PBKDF2_MIN_ITERATIONS - 1, kdfMemory: null, kdfParallelism: null },
      {
        kdf: 1,
        kdfIterations: ARGON2ID_MIN_ITERATIONS - 1,
        kdfMemory: 16,
        kdfParallelism: 2,
      },
      {
        kdf: 1,
        kdfIterations: 3,
        kdfMemory: ARGON2ID_MIN_MEMORY_MIB - 1,
        kdfParallelism: 2,
      },
      {
        kdf: 1,
        kdfIterations: 3,
        kdfMemory: 16,
        kdfParallelism: ARGON2ID_MIN_PARALLELISM - 1,
      },
    ];

    // When: each reply is parsed
    // Then: each refusal is the fixed downgrade code
    for (const reply of replies) {
      try {
        parsePreloginReply(reply);
        throw new Error("expected refusal for " + JSON.stringify(reply));
      } catch (error) {
        expect((error as BitwardenCryptoError).code).toBe("KDF_PRELOGIN_DOWNGRADE");
      }
    }
  });

  test("refuses values above the supported ranges with a fixed code", () => {
    // Given: prelogin replies above the ranges real vaults and clients can produce
    const replies = [
      { kdf: 0, kdfIterations: PBKDF2_MAX_ITERATIONS + 1, kdfMemory: null, kdfParallelism: null },
      { kdf: 1, kdfIterations: ARGON2ID_MAX_ITERATIONS + 1, kdfMemory: 16, kdfParallelism: 2 },
      { kdf: 1, kdfIterations: 3, kdfMemory: ARGON2ID_MAX_MEMORY_MIB + 1, kdfParallelism: 2 },
      { kdf: 1, kdfIterations: 3, kdfMemory: 16, kdfParallelism: ARGON2ID_MAX_PARALLELISM + 1 },
    ];

    // When: each reply is parsed
    // Then: each refusal is the fixed invalid-reply code
    for (const reply of replies) {
      try {
        parsePreloginReply(reply);
        throw new Error("expected refusal for " + JSON.stringify(reply));
      } catch (error) {
        expect((error as BitwardenCryptoError).code).toBe("KDF_PRELOGIN_INVALID");
      }
    }
  });
});

describe("Bitwarden master key derivation", () => {
  test("normalizes the e-mail salt the way official clients do", () => {
    // Given: the account e-mail with surrounding whitespace and mixed case
    // When: the salt is normalized
    const salt = normalizeEmailSalt("  Owner@Example.invalid  ");

    // Then: it is the UTF-8 encoding of the trimmed lower-case e-mail
    expect(Buffer.from(salt).toString("utf8")).toBe("owner@example.invalid");
  });

  test("derives the PBKDF2 master key exactly like the independent oracle", async () => {
    // Given: a password, the normalized e-mail salt, and a fast iteration count
    const password = new TextEncoder().encode(PASSWORD_TEXT);
    const salt = normalizeEmailSalt(EMAIL_TEXT);
    const config: BitwardenKdfConfig = {
      kdf: 0,
      iterations: 10_000,
      memoryMiB: null,
      parallelism: null,
    };

    // When: the master key is derived through WebCrypto
    const masterKey = await deriveMasterKey(password, salt, config);

    // Then: it matches the independent node:crypto PBKDF2 oracle byte for byte
    expect(Buffer.from(masterKey).toString("hex")).toBe(
      pbkdf2Oracle(PASSWORD_TEXT, EMAIL_TEXT.trim().toLowerCase(), 10_000).toString("hex"),
    );
    expect(masterKey.length).toBe(32);
  });

  test("derives the master key from a string e-mail salt directly", async () => {
    // Given: the salt passed as the raw e-mail string
    const password = new TextEncoder().encode(PASSWORD_TEXT);
    const config: BitwardenKdfConfig = {
      kdf: 0,
      iterations: 10_000,
      memoryMiB: null,
      parallelism: null,
    };

    // When: the master key is derived
    const masterKey = await deriveMasterKey(password, EMAIL_TEXT, config);

    // Then: the e-mail was normalized internally
    expect(Buffer.from(masterKey).toString("hex")).toBe(
      pbkdf2Oracle(PASSWORD_TEXT, "owner@example.invalid", 10_000).toString("hex"),
    );
  });

  test("derives the Argon2id master key through the injected function with exact parameters", async () => {
    // Given: an injected Argon2id function that records the parameters it receives
    const expected = new Uint8Array(32).fill(0xab);
    const calls: Array<{
      password: Uint8Array;
      salt: Uint8Array;
      iterations: number;
      memoryMiB: number;
      parallelism: number;
    }> = [];
    const argon2id: Argon2idFunction = async (
      password,
      salt,
      iterations,
      memoryMiB,
      parallelism,
    ) => {
      calls.push({
        password: Buffer.from(password),
        salt: Buffer.from(salt),
        iterations,
        memoryMiB,
        parallelism,
      });
      return Uint8Array.from(expected);
    };
    const config: BitwardenKdfConfig = { kdf: 1, iterations: 3, memoryMiB: 16, parallelism: 2 };

    // When: the master key is derived
    const masterKey = await deriveMasterKey(
      new TextEncoder().encode(PASSWORD_TEXT),
      EMAIL_TEXT,
      config,
      argon2id,
    );

    // Then: the output is returned untouched and the exact normalized salt, iterations, memory and lanes were passed
    expect(Buffer.from(masterKey).toString("hex")).toBe(Buffer.from(expected).toString("hex"));
    expect(calls.length).toBe(1);
    const call = calls[0]!;
    expect(Buffer.from(call.password).toString("utf8")).toBe(PASSWORD_TEXT);
    expect(Buffer.from(call.salt).toString("utf8")).toBe("owner@example.invalid");
    expect(call.iterations).toBe(3);
    expect(call.memoryMiB).toBe(16);
    expect(call.parallelism).toBe(2);
  });

  test("refuses Argon2id when no function was injected and never falls back to PBKDF2", async () => {
    // Given: an Argon2id account configuration and no injected function
    const config: BitwardenKdfConfig = { kdf: 1, iterations: 3, memoryMiB: 16, parallelism: 2 };

    // When: the master key derivation is attempted
    // Then: the fixed unavailable code is thrown
    try {
      await deriveMasterKey(new TextEncoder().encode(PASSWORD_TEXT), EMAIL_TEXT, config);
      throw new Error("expected refusal");
    } catch (error) {
      expect((error as BitwardenCryptoError).code).toBe("ARGON2ID_UNAVAILABLE");
    }
  });

  test("maps injected Argon2id failures and wrong-length output to a fixed code without leaking inputs", async () => {
    // Given: an injected function that throws, and one that returns the wrong length
    const config: BitwardenKdfConfig = { kdf: 1, iterations: 3, memoryMiB: 16, parallelism: 2 };
    const failing: Argon2idFunction = async () => {
      throw new Error(`inner failure ${PASSWORD_TEXT}`);
    };
    const short: Argon2idFunction = async () => new Uint8Array(16);

    // When: each derivation is attempted
    // Then: both fail with the fixed Argon2id code and neither message contains the password
    for (const injected of [failing, short]) {
      try {
        await deriveMasterKey(
          new TextEncoder().encode(PASSWORD_TEXT),
          EMAIL_TEXT,
          config,
          injected,
        );
        throw new Error("expected refusal");
      } catch (error) {
        expect((error as BitwardenCryptoError).code).toBe("ARGON2ID_FAILED");
        expect((error as Error).message).not.toContain(PASSWORD_TEXT);
      }
    }
  });

  test("refuses key derivation for a config that fails the minimum checks", async () => {
    // Given: a hand-built config below the official minimums
    const config: BitwardenKdfConfig = {
      kdf: 0,
      iterations: 100,
      memoryMiB: null,
      parallelism: null,
    };

    // When: the master key derivation is attempted
    // Then: the fixed downgrade code is thrown
    try {
      await deriveMasterKey(new TextEncoder().encode(PASSWORD_TEXT), EMAIL_TEXT, config);
      throw new Error("expected refusal");
    } catch (error) {
      expect((error as BitwardenCryptoError).code).toBe("KDF_PRELOGIN_DOWNGRADE");
    }
  });
});

describe("Bitwarden key stretching and login credential", () => {
  test("enforces the supported key-derivation ranges on hand-built configs", () => {
    // Given: configs with an unknown type, a fractional iteration value, and a missing Argon2id parameter
    const configs: unknown[] = [
      { kdf: 2, iterations: 600_000, memoryMiB: null, parallelism: null },
      { kdf: 0, iterations: 1.5, memoryMiB: null, parallelism: null },
      { kdf: 1, iterations: 1.5, memoryMiB: 16, parallelism: 2 },
      { kdf: 1, iterations: 3, memoryMiB: null, parallelism: 2 },
    ];
    const expected: BitwardenErrorCode[] = [
      "KDF_TYPE_UNSUPPORTED",
      "KDF_PRELOGIN_INVALID",
      "KDF_PRELOGIN_INVALID",
      "KDF_PRELOGIN_INVALID",
    ];

    // When: each config is validated
    // Then: the matching fixed code is thrown
    configs.forEach((config, index) => {
      try {
        assertUsableKdfConfig(config as BitwardenKdfConfig);
        throw new Error("expected refusal for " + JSON.stringify(config));
      } catch (error) {
        expect((error as BitwardenCryptoError).code).toBe(expected[index]!);
      }
    });
  });

  test("stretches the master key exactly like the independent HMAC oracle", async () => {
    // Given: a 32-byte master key
    const masterKey = pbkdf2Oracle(PASSWORD_TEXT, "owner@example.invalid", 10_000);

    // When: the master key is stretched
    const stretched = await stretchMasterKey(masterKey);

    // Then: the first and second halves match the independent expand-only HKDF oracle
    expect(stretched.length).toBe(64);
    const encOracle = hkdfExpandOracle(masterKey, "enc", 32);
    const macOracle = hkdfExpandOracle(masterKey, "mac", 32);
    expect(Buffer.from(stretched.subarray(0, 32)).toString("hex")).toBe(encOracle.toString("hex"));
    expect(Buffer.from(stretched.subarray(32)).toString("hex")).toBe(macOracle.toString("hex"));
  });

  test("refuses to stretch a master key that is not 32 bytes", async () => {
    // Given: master keys of the wrong length
    const wrong = [new Uint8Array(31), new Uint8Array(64)];

    // When: each is stretched
    // Then: the fixed invalid-key code is thrown
    for (const masterKey of wrong) {
      try {
        await stretchMasterKey(masterKey);
        throw new Error("expected refusal");
      } catch (error) {
        expect((error as BitwardenCryptoError).code).toBe("KEY_INVALID");
      }
    }
  });

  test("expands more than one HMAC block for a long output", async () => {
    // Given: a 64-byte expansion, which requires two RFC 5869 blocks
    const prk = new Uint8Array(32).fill(7);

    // When: the expansion is computed
    const expanded = await hkdfExpandSha256(prk, "enc", 64);

    // Then: the first block matches the oracle and the second block chains from it
    const t1 = createHmac("sha256", Buffer.from(prk))
      .update(Buffer.concat([Buffer.from("enc"), Buffer.from([1])]))
      .digest();
    const t2 = createHmac("sha256", Buffer.from(prk))
      .update(Buffer.concat([t1, Buffer.from("enc"), Buffer.from([2])]))
      .digest();
    expect(expanded.length).toBe(64);
    expect(Buffer.from(expanded.subarray(0, 32)).toString("hex")).toBe(t1.toString("hex"));
    expect(Buffer.from(expanded.subarray(32)).toString("hex")).toBe(
      t2.subarray(0, 32).toString("hex"),
    );
  });

  test("refuses an expansion with a nonsensical output length", async () => {
    // Given: expansion lengths of zero and beyond the RFC 5869 block limit
    const prk = new Uint8Array(32).fill(7);

    // When: each expansion is attempted
    // Then: the fixed invalid-key code is thrown
    for (const lengthBytes of [0, 255 * 32 + 1]) {
      try {
        await hkdfExpandSha256(prk, "enc", lengthBytes);
        throw new Error("expected refusal for " + String(lengthBytes));
      } catch (error) {
        expect((error as BitwardenCryptoError).code).toBe("KEY_INVALID");
      }
    }
  });

  test("computes the login credential exactly like the independent oracle", async () => {
    // Given: a master key and the master password
    const masterKey = pbkdf2Oracle(PASSWORD_TEXT, "owner@example.invalid", 10_000);
    const password = new TextEncoder().encode(PASSWORD_TEXT);

    // When: the login credential is computed
    const credential = await deriveLoginCredential(masterKey, password);

    // Then: it is base64 of the single-iteration PBKDF2 oracle over the master key with the password as salt
    const oracle = new Uint8Array(pbkdf2Sync(masterKey, password, 1, 32, "sha256"));
    expect(credential).toBe(Buffer.from(oracle).toString("base64"));
  });

  test("refuses a login credential from a master key that is not 32 bytes", async () => {
    // Given: a master key of the wrong length
    const shortMasterKey = new Uint8Array(16);

    // When: the login credential is computed
    // Then: the fixed invalid-key code is thrown
    try {
      await deriveLoginCredential(shortMasterKey, new TextEncoder().encode(PASSWORD_TEXT));
      throw new Error("expected refusal");
    } catch (error) {
      expect((error as BitwardenCryptoError).code).toBe("KEY_INVALID");
    }
  });
});
