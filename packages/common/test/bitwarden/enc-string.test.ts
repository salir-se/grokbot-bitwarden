import { describe, expect, test } from "bun:test";
import {
  constants as rsaConstants,
  createCipheriv,
  createDecipheriv,
  createHmac,
  createPublicKey,
  generateKeyPairSync,
  publicEncrypt,
  randomBytes,
} from "node:crypto";

import {
  BitwardenCryptoError,
  type BitwardenEncString,
  decodeBase64,
  decryptWithRsaKey,
  decryptWithSymmetricKey,
  encodeBase64,
  importRsaPrivateKeyPkcs8,
  parseEncString,
  splitSymmetricKey,
} from "../../src/bitwarden/index.ts";

function b64(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString("base64");
}

function hmac(macKey: Uint8Array, input: Uint8Array): Uint8Array {
  return new Uint8Array(
    createHmac("sha256", Buffer.from(macKey)).update(Buffer.from(input)).digest(),
  );
}

/** Independent type-2 encryption oracle: AES-256-CBC with the first half, HMAC-SHA256 over iv||ct with the second. */
async function encryptType2(
  userKey: Uint8Array,
  plaintext: Uint8Array,
  iv?: Uint8Array,
): Promise<string> {
  const ivBytes = iv ?? randomBytes(16);
  const cipher = createCipheriv(
    "aes-256-cbc",
    Buffer.from(userKey.subarray(0, 32)),
    Buffer.from(ivBytes),
  );
  const ciphertext = Buffer.concat([cipher.update(Buffer.from(plaintext)), cipher.final()]);
  const macInput = Buffer.concat([Buffer.from(ivBytes), ciphertext]);
  return `2.${b64(new Uint8Array(ivBytes))}|${b64(new Uint8Array(ciphertext))}|${b64(hmac(userKey.subarray(32), macInput))}`;
}

describe("EncString parsing and shape validation", () => {
  test("parses a well-formed type 2 EncString into its pieces", () => {
    // Given: an EncString in the canonical type 2 wire format
    const value = "2.dGVzdA==|dGVzdDEyMw==|dGVzdG1hYw==";

    // When: the string is parsed
    const parsed = parseEncString(value);

    // Then: the type and the three base64 pieces are exposed
    expect(parsed.type).toBe(2);
    expect(parsed.pieces.length).toBe(3);
    expect(parsed.pieces[0]).toBe("dGVzdA==");
  });

  test("refuses malformed EncStrings with a fixed code", () => {
    // Given: strings with no type separator, a non-numeric or zero-padded type, or no pieces
    const malformed = [
      "",
      "no-separator",
      ".dGVzdA==",
      "x.dGVzdA==",
      "02.dGVzdA==",
      "2.",
      "2.|YQ==|Zg==",
      "2.WQ==|",
      "2.!!!|YQ==|Zg==",
      "2.abc",
    ];

    // When: each string is parsed
    // Then: the fixed invalid-format code is thrown and the input never appears in the message
    for (const value of malformed) {
      try {
        parseEncString(value);
        throw new Error("expected refusal for " + value);
      } catch (error) {
        expect((error as BitwardenCryptoError).code).toBe("ENC_STRING_INVALID");
        expect(error).toBeInstanceOf(BitwardenCryptoError);
        if (value.length > 0) {
          expect((error as Error).message).not.toContain(value);
        }
      }
    }
  });

  test("refuses the legacy no-MAC type 0 with its fixed code", async () => {
    // Given: a legacy type 0 EncString without authentication
    const value = "0.dGVzdA==|dGVzdA==";

    // When: an attempt is made to decrypt it with a symmetric key
    // Then: the fixed legacy-type code is thrown
    try {
      parseEncString(value);
      const key = splitSymmetricKey(randomBytes(64));
      await decryptWithSymmetricKey(value, key);
      throw new Error("expected refusal");
    } catch (error) {
      expect((error as BitwardenCryptoError).code).toBe("ENC_TYPE_LEGACY_UNSUPPORTED");
    }
  });

  test("refuses the COSE type 7 used by v2 accounts with its fixed code", async () => {
    // Given: a type 7 COSE EncString from a v2 account
    const value = "7.aGVsbG8=";

    // When: an attempt is made to decrypt it with a symmetric key
    // Then: the fixed COSE-type code is thrown
    try {
      parseEncString(value);
      const key = splitSymmetricKey(randomBytes(64));
      await decryptWithSymmetricKey(value, key);
      throw new Error("expected refusal");
    } catch (error) {
      expect((error as BitwardenCryptoError).code).toBe("ENC_TYPE_COSE_UNSUPPORTED");
    }
  });

  test("refuses every other unimplemented encryption type with a fixed code", async () => {
    // Given: type 1 (AES-128-CBC) and a made-up type number
    const values = ["1.dGVzdA==|dGVzdA==|dGVzdA==", "8.dGVzdA=="];

    // When: each is decrypted with a symmetric key
    // Then: the generic unsupported-type code is thrown
    for (const value of values) {
      try {
        const key = splitSymmetricKey(randomBytes(64));
        await decryptWithSymmetricKey(value, key);
        throw new Error("expected refusal for " + value);
      } catch (error) {
        expect((error as BitwardenCryptoError).code).toBe("ENC_TYPE_UNSUPPORTED");
      }
    }
  });
});

describe("base64 helpers", () => {
  test("refuses empty and malformed base64 with a fixed code", () => {
    // Given: an empty string, a string of the wrong length, and one with illegal characters
    const bad = ["", "abc", "a===", "!!!="];

    // When: each is decoded
    // Then: the fixed invalid-base64 code is thrown
    for (const value of bad) {
      try {
        decodeBase64(value);
        throw new Error("expected refusal for " + value);
      } catch (error) {
        expect((error as BitwardenCryptoError).code).toBe("BASE64_INVALID");
      }
    }
  });

  test("maps a base64 decoder failure to the fixed code without leaking the input", () => {
    // Given: a base64 decoder that throws (engine-level refusal)
    const original = globalThis.atob;
    globalThis.atob = () => {
      throw new Error("decoder failure");
    };

    // When: a well-formed value is decoded through the failing decoder
    // Then: the fixed invalid-base64 code is thrown and the decoder is restored
    try {
      try {
        decodeBase64("dGVzdA==");
        throw new Error("expected refusal");
      } catch (error) {
        expect((error as BitwardenCryptoError).code).toBe("BASE64_INVALID");
        expect((error as Error).message).not.toContain("dGVzdA==");
      }
    } finally {
      globalThis.atob = original;
    }
  });

  test("round-trips bytes through encode and decode", () => {
    // Given: random bytes
    const bytes = new Uint8Array(randomBytes(64));

    // When: they are encoded and decoded again
    // Then: the decoded bytes match the originals
    expect(b64(decodeBase64(encodeBase64(bytes)))).toBe(b64(bytes));
  });
});

describe("AES-256-CBC + HMAC-SHA256 decryption (type 2)", () => {
  test("decrypts exactly like the independent node:crypto oracle", async () => {
    // Given: a random 64-byte symmetric key and a payload encrypted by the oracle
    const userKey = new Uint8Array(randomBytes(64));
    const plaintext = new TextEncoder().encode("oracle-check-vault-item-name");
    const encString = await encryptType2(userKey, plaintext);
    const key = splitSymmetricKey(userKey);

    // When: the EncString is decrypted with the symmetric key
    const decrypted = await decryptWithSymmetricKey(encString, key);

    // Then: the plaintext matches byte for byte
    expect(Buffer.from(decrypted).toString("utf8")).toBe("oracle-check-vault-item-name");
  });

  test("verifies the MAC before decrypting: a corrupted ciphertext fails as MAC mismatch, not as a padding error", async () => {
    // Given: a valid EncString whose ciphertext byte is flipped so that decryption alone would fail on padding
    const userKey = new Uint8Array(randomBytes(64));
    const encString = await encryptType2(userKey, new TextEncoder().encode("mac-first-probe"));
    const parsed = parseEncString(encString);
    const corrupted = atob(parsed.pieces[1]!);
    const flipped = String.fromCharCode(corrupted.charCodeAt(0) ^ 1) + corrupted.slice(1);
    const tampered = `2.${parsed.pieces[0]}|${btoa(flipped)}|${parsed.pieces[2]}`;

    // When: the tampered EncString is decrypted
    // Then: the MAC check rejects it before any decryption is attempted
    try {
      await decryptWithSymmetricKey(tampered, splitSymmetricKey(userKey));
      throw new Error("expected MAC refusal");
    } catch (error) {
      expect((error as BitwardenCryptoError).code).toBe("MAC_MISMATCH");
    }
  });

  test("rejects a wrong MAC and a wrong key with the fixed MAC code", async () => {
    // Given: a valid EncString with one MAC bit flipped, and the same EncString checked under an unrelated key
    const userKey = new Uint8Array(randomBytes(64));
    const otherKey = new Uint8Array(randomBytes(64));
    const encString = await encryptType2(userKey, new TextEncoder().encode("tamper-probe"));
    const parsed = parseEncString(encString);
    const macBytes = Buffer.from(atob(parsed.pieces[2]!), "binary");
    macBytes[0] = macBytes[0]! ^ 0x01;
    const flippedMac = `2.${parsed.pieces[0]}|${parsed.pieces[1]}|${btoa(macBytes.toString("binary"))}`;

    // When: each variant is decrypted
    // Then: both fail with the fixed MAC-mismatch code
    try {
      await decryptWithSymmetricKey(flippedMac, splitSymmetricKey(userKey));
      throw new Error("expected MAC refusal");
    } catch (error) {
      expect((error as BitwardenCryptoError).code).toBe("MAC_MISMATCH");
    }
    try {
      await decryptWithSymmetricKey(encString, splitSymmetricKey(otherKey));
      throw new Error("expected MAC refusal");
    } catch (error) {
      expect((error as BitwardenCryptoError).code).toBe("MAC_MISMATCH");
    }
  });

  test("rejects a truncated MAC piece by length before comparing", async () => {
    // Given: an EncString whose MAC piece decodes to fewer than 32 bytes
    const userKey = new Uint8Array(randomBytes(64));
    const parsed = parseEncString(
      await encryptType2(userKey, new TextEncoder().encode("short-mac")),
    );
    const tampered = `2.${parsed.pieces[0]}|${parsed.pieces[1]}|${btoa("short")}`;

    // When: it is decrypted
    // Then: the MAC mismatch code is thrown
    try {
      await decryptWithSymmetricKey(tampered, splitSymmetricKey(userKey));
      throw new Error("expected MAC refusal");
    } catch (error) {
      expect((error as BitwardenCryptoError).code).toBe("MAC_MISMATCH");
    }
  });

  test("refuses an IV that is not 16 bytes and ciphertext that is not block-aligned", async () => {
    // Given: an EncString with a 15-byte IV and one with a non-block-aligned ciphertext, both with valid MACs
    const userKey = new Uint8Array(randomBytes(64));
    const key = splitSymmetricKey(userKey);
    const shortIv = randomBytes(15);
    const ivInput = new Uint8Array(15);
    ivInput.set(shortIv);
    const macShort = hmac(userKey.subarray(32), ivInput);
    const badIv = `2.${b64(shortIv)}|${b64(randomBytes(16))}|${b64(macShort)}`;
    const badCt = `2.${b64(randomBytes(16))}|${b64(randomBytes(15))}|${b64(hmac(userKey.subarray(32), new Uint8Array(31).fill(1)))}`;

    // When: each is decrypted
    // Then: the fixed invalid-format code is thrown
    for (const encString of [badIv, badCt]) {
      try {
        await decryptWithSymmetricKey(encString, key);
        throw new Error("expected refusal");
      } catch (error) {
        expect((error as BitwardenCryptoError).code).toBe("ENC_STRING_INVALID");
      }
    }
  });

  test("refuses to decrypt type 2 with a wrongly split symmetric key", async () => {
    // Given: a symmetric key built from a 32-byte buffer
    const shortKey = new Uint8Array(randomBytes(32));

    // When: the key is split
    // Then: the fixed invalid-key code is thrown
    expect(() => splitSymmetricKey(shortKey)).toThrow(BitwardenCryptoError);
    try {
      splitSymmetricKey(shortKey);
      throw new Error("expected refusal");
    } catch (error) {
      expect((error as BitwardenCryptoError).code).toBe("KEY_INVALID");
    }
  });
});

describe("RSA-OAEP decryption (types 3 to 6)", () => {
  const { publicKey, privateKey } = generateKeyPairSync("rsa", {
    modulusLength: 2048,
    publicKeyEncoding: { type: "spki", format: "der" },
    privateKeyEncoding: { type: "pkcs8", format: "der" },
  });
  const publicCryptoKey = createPublicKey({ key: publicKey, format: "der", type: "spki" });

  function rsaEncrypt(hash: "sha256" | "sha1", plaintext: Uint8Array): string {
    const ciphertext = publicEncrypt(
      { key: publicCryptoKey, padding: rsaConstants.RSA_PKCS1_OAEP_PADDING, oaepHash: hash },
      Buffer.from(plaintext),
    );
    return b64(new Uint8Array(ciphertext));
  }

  async function imported() {
    return importRsaPrivateKeyPkcs8(new Uint8Array(privateKey));
  }

  test("imports a PKCS#8 private key and decrypts a type 3 (OAEP-SHA-256) EncString", async () => {
    // Given: a type 3 EncString produced by the node:crypto oracle
    const plaintext = new TextEncoder().encode("rsa-sha256-payload");
    const encString = `3.${rsaEncrypt("sha256", plaintext)}`;

    // When: the PKCS#8 key is imported and the EncString decrypted
    const decrypted = await decryptWithRsaKey(encString, await imported());

    // Then: the plaintext matches
    expect(Buffer.from(decrypted).toString("utf8")).toBe("rsa-sha256-payload");
  });

  test("decrypts a type 4 (OAEP-SHA-1) EncString", async () => {
    // Given: a type 4 EncString produced by the oracle
    const plaintext = new TextEncoder().encode("rsa-sha1-payload");
    const encString = `4.${rsaEncrypt("sha1", plaintext)}`;

    // When: it is decrypted with the imported key
    const decrypted = await decryptWithRsaKey(encString, await imported());

    // Then: the plaintext matches
    expect(Buffer.from(decrypted).toString("utf8")).toBe("rsa-sha1-payload");
  });

  test("decrypts type 5 and 6 EncStrings that carry a tolerated MAC piece", async () => {
    // Given: type 5 and 6 EncStrings whose MAC piece is present but whose wrapping key is not held by this client
    const plaintext = new TextEncoder().encode("rsa-mac-variant-payload");
    const enc5 = `5.${rsaEncrypt("sha256", plaintext)}|${b64(randomBytes(32))}`;
    const enc6 = `6.${rsaEncrypt("sha1", plaintext)}|${b64(randomBytes(32))}`;
    const rsa = await imported();

    // When: each is decrypted
    // Then: the plaintext matches for both hash variants
    expect(Buffer.from(await decryptWithRsaKey(enc5, rsa)).toString("utf8")).toBe(
      "rsa-mac-variant-payload",
    );
    expect(Buffer.from(await decryptWithRsaKey(enc6, rsa)).toString("utf8")).toBe(
      "rsa-mac-variant-payload",
    );
  });

  test("refuses RSA decryption with the wrong private key", async () => {
    // Given: a type 3 EncString wrapped for a different key pair
    const other = generateKeyPairSync("rsa", {
      modulusLength: 2048,
      publicKeyEncoding: { type: "spki", format: "der" },
      privateKeyEncoding: { type: "pkcs8", format: "der" },
    });
    const plaintext = new TextEncoder().encode("cross-key-payload");
    const encString = `3.${rsaEncrypt("sha256", plaintext)}`;
    const wrongKey = await importRsaPrivateKeyPkcs8(new Uint8Array(other.privateKey));

    // When: it is decrypted with the wrong private key
    // Then: the fixed RSA failure code is thrown
    try {
      await decryptWithRsaKey(encString, wrongKey);
      throw new Error("expected refusal");
    } catch (error) {
      expect((error as BitwardenCryptoError).code).toBe("RSA_DECRYPT_FAILED");
    }
  });

  test("refuses a null symmetric key, a wrong piece count, and a padding failure after a valid MAC", async () => {
    // Given: no key at all, a type 2 string with only two pieces, and a valid-MAC ciphertext
    // whose final padding byte is forced outside the PKCS#7 range by changing the preceding CBC block.
    const userKey = new Uint8Array(randomBytes(64));
    const key = splitSymmetricKey(userKey);
    const iv = randomBytes(16);
    const cipher = createCipheriv(
      "aes-256-cbc",
      Buffer.from(userKey.subarray(0, 32)),
      Buffer.from(iv),
    );
    const plaintext = Buffer.from("padding-probe-payload".repeat(4), "utf8");
    const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
    // And: XOR changes the known final padding byte from 1..16 to 239..254, so refusal is deterministic.
    const previousBlockLastByte = ciphertext.length - 17;
    ciphertext[previousBlockLastByte] = ciphertext[previousBlockLastByte]! ^ 0xff;
    const macInput = Buffer.concat([Buffer.from(iv), ciphertext]);
    const badPadding = `2.${b64(new Uint8Array(iv))}|${b64(new Uint8Array(ciphertext))}|${b64(hmac(userKey.subarray(32), macInput))}`;

    // When: each decryption is attempted
    // Then: each refusal carries its fixed code
    try {
      await decryptWithSymmetricKey(badPadding, null);
      throw new Error("expected refusal");
    } catch (error) {
      expect((error as BitwardenCryptoError).code).toBe("KEY_INVALID");
    }
    try {
      await decryptWithSymmetricKey("2.dGVzdA==|dGVzdA==", key);
      throw new Error("expected refusal");
    } catch (error) {
      expect((error as BitwardenCryptoError).code).toBe("ENC_STRING_INVALID");
    }
    try {
      await decryptWithSymmetricKey(badPadding, key);
      throw new Error("expected refusal");
    } catch (error) {
      expect((error as BitwardenCryptoError).code).toBe("DECRYPT_FAILED");
    }
  });

  test("refuses to decrypt RSA-encrypted EncStrings handed to the symmetric decryptor", async () => {
    // Given: a type 3 EncString and a symmetric key
    const encString = `3.${rsaEncrypt("sha256", new TextEncoder().encode("mismatched-key-type"))}`;
    const symmetric = splitSymmetricKey(randomBytes(64));

    // When: the symmetric decryptor is used
    // Then: the fixed unsupported-type code is thrown
    try {
      await decryptWithSymmetricKey(encString, symmetric);
      throw new Error("expected refusal");
    } catch (error) {
      expect((error as BitwardenCryptoError).code).toBe("ENC_TYPE_UNSUPPORTED");
    }
  });

  test("refuses RSA decryption without a key, symmetric types on the RSA path, and legacy/COSE types there too", async () => {
    // Given: no RSA key; a type 2 string; a legacy type 0 string; and a COSE type 7 string
    const rsa = await imported();
    const enc3 = `3.${rsaEncrypt("sha256", new TextEncoder().encode("path-probe"))}`;

    // When: each is handed to the RSA decryptor
    // Then: each refusal carries its fixed code
    try {
      await decryptWithRsaKey(enc3, null);
      throw new Error("expected refusal");
    } catch (error) {
      expect((error as BitwardenCryptoError).code).toBe("RSA_KEY_INVALID");
    }
    try {
      await decryptWithRsaKey("2.dGVzdA==|dGVzdA==|dGVzdA==", rsa);
      throw new Error("expected refusal");
    } catch (error) {
      expect((error as BitwardenCryptoError).code).toBe("ENC_TYPE_UNSUPPORTED");
    }
    try {
      await decryptWithRsaKey("0.dGVzdA==|dGVzdA==", rsa);
      throw new Error("expected refusal");
    } catch (error) {
      expect((error as BitwardenCryptoError).code).toBe("ENC_TYPE_LEGACY_UNSUPPORTED");
    }
    try {
      await decryptWithRsaKey("7.aGVsbG8=", rsa);
      throw new Error("expected refusal");
    } catch (error) {
      expect((error as BitwardenCryptoError).code).toBe("ENC_TYPE_COSE_UNSUPPORTED");
    }
  });

  test("refuses RSA EncStrings with the wrong piece count and rejects garbage PKCS#8 input", async () => {
    // Given: a type 3 EncString with two pieces, and a corrupt PKCS#8 blob
    const badPieces = `3.${b64(randomBytes(8))}|${b64(randomBytes(8))}`;

    // When: the first is decrypted with an imported key and the second import is attempted
    // Then: the fixed invalid-format and invalid-key codes are thrown
    try {
      await decryptWithRsaKey(badPieces, await imported());
      throw new Error("expected refusal");
    } catch (error) {
      expect((error as BitwardenCryptoError).code).toBe("ENC_STRING_INVALID");
    }
    try {
      await importRsaPrivateKeyPkcs8(new Uint8Array(randomBytes(64)));
      throw new Error("expected refusal");
    } catch (error) {
      expect((error as BitwardenCryptoError).code).toBe("RSA_KEY_INVALID");
    }
    try {
      await importRsaPrivateKeyPkcs8(new Uint8Array(0));
      throw new Error("expected refusal");
    } catch (error) {
      expect((error as BitwardenCryptoError).code).toBe("RSA_KEY_INVALID");
    }
  });

  test("round-trips a type 2 EncString back to the oracle cipher for comparison", async () => {
    // Given: an oracle-produced type 2 EncString decrypted by the module
    const userKey = new Uint8Array(randomBytes(64));
    const plaintext = new TextEncoder().encode("symmetric-roundtrip");
    const encString = await encryptType2(userKey, plaintext);
    const decrypted = await decryptWithSymmetricKey(encString, splitSymmetricKey(userKey));

    // When: the same plaintext is re-encrypted with node:crypto using the module's IV
    const parsed: BitwardenEncString = parseEncString(encString);
    const iv = Buffer.from(atob(parsed.pieces[0]!), "binary");
    const decipher = createDecipheriv("aes-256-cbc", Buffer.from(userKey.subarray(0, 32)), iv);
    const oraclePlain = Buffer.concat([
      decipher.update(Buffer.from(atob(parsed.pieces[1]!), "binary")),
      decipher.final(),
    ]);

    // Then: the module result and the oracle result are the same bytes
    expect(Buffer.from(decrypted).equals(oraclePlain)).toBe(true);
  });
});
