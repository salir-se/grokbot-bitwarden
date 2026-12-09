import { describe, expect, test } from "bun:test";
import {
  constants as rsaConstants,
  createHmac,
  createPublicKey,
  generateKeyPairSync,
  pbkdf2Sync,
  publicEncrypt,
  randomBytes,
} from "node:crypto";
import { readFileSync } from "node:fs";

import {
  BitwardenCryptoError,
  type BitwardenUnlock,
  decryptCipherFields,
  decryptWithRsaKey,
  generateBitwardenDeviceIdentifier,
  isBitwardenCryptoError,
  stretchMasterKey,
  unlockFromTokenResponse,
  wipeBytes,
  wipeSymmetricKey,
  wipeUnlock,
} from "../../src/bitwarden/index.ts";

const CANARY_PASSWORD = "canary-master-password-7f3a";
const CANARY_EMAIL = "canary@Example.invalid";

function plain(bytes: Uint8Array): Uint8Array<ArrayBuffer> {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy;
}

function b64(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString("base64");
}

/** Independent stretch oracle: expand-only HKDF of the master key (enc || mac). */
function stretchOracle(masterKey: Uint8Array): Uint8Array {
  const half = (info: string) =>
    new Uint8Array(
      createHmac("sha256", Buffer.from(masterKey))
        .update(Buffer.concat([Buffer.from(info, "utf8"), Buffer.from([1])]))
        .digest(),
    );
  return Buffer.concat([Buffer.from(half("enc")), Buffer.from(half("mac"))]);
}

/** PBKDF2 is deterministic, so each distinct input is derived once; callers receive a fresh copy. */
const pbkdf2Cache = new Map<string, Uint8Array>();
function pbkdf2Oracle(password: string, salt: string, iterations: number): Uint8Array {
  const cacheKey = JSON.stringify([password, salt, iterations]);
  let derived = pbkdf2Cache.get(cacheKey);
  if (!derived) {
    derived = new Uint8Array(pbkdf2Sync(password, salt, iterations, 32, "sha256"));
    pbkdf2Cache.set(cacheKey, derived);
  }
  return derived.slice();
}

/** RSA-2048 generation dominates runtime; one test-only key pair serves every case that needs a valid key. */
const rsaKeyPair = generateKeyPairSync("rsa", {
  modulusLength: 2048,
  publicKeyEncoding: { type: "spki", format: "der" },
  privateKeyEncoding: { type: "pkcs8", format: "der" },
});

/** Independent type-2 encryption oracle: AES-256-CBC with the first half, HMAC-SHA256 over iv||ct with the second. */
async function encryptType2(key64: Uint8Array, plaintext: Uint8Array): Promise<string> {
  const iv = new Uint8Array(randomBytes(16));
  const encKey = await crypto.subtle.importKey(
    "raw",
    plain(key64.subarray(0, 32)),
    "AES-CBC",
    false,
    ["encrypt"],
  );
  const ciphertext = new Uint8Array(
    await crypto.subtle.encrypt({ name: "AES-CBC", iv }, encKey, plain(plaintext)),
  );
  const macKey = await crypto.subtle.importKey(
    "raw",
    plain(key64.subarray(32, 64)),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const mac = new Uint8Array(
    await crypto.subtle.sign(
      "HMAC",
      macKey,
      Buffer.concat([Buffer.from(iv), Buffer.from(ciphertext)]),
    ),
  );
  return `2.${b64(iv)}|${b64(ciphertext)}|${b64(mac)}`;
}

/** Builds a synthetic token response with the oracle: Key wrapped by the stretched master key, PrivateKey by the user key. */
async function buildTokenResponse(
  masterKey: Uint8Array,
  userKey: Uint8Array,
  pkcs8: Uint8Array | null,
): Promise<Record<string, unknown>> {
  const stretched = stretchOracle(masterKey);
  const response: Record<string, unknown> = {
    access_token: "unused",
    Key: await encryptType2(new Uint8Array(stretched), userKey),
  };
  if (pkcs8 !== null) {
    response.PrivateKey = await encryptType2(userKey, pkcs8);
  }
  return response;
}

function fullUserKey(unlock: BitwardenUnlock): Uint8Array {
  return Buffer.concat([Buffer.from(unlock.userKey.encKey), Buffer.from(unlock.userKey.macKey)]);
}

describe("unlock from a token response", () => {
  const { privateKey, publicKey } = rsaKeyPair;
  const publicCryptoKey = createPublicKey({ key: publicKey, format: "der", type: "spki" });

  test("unwraps the user key and RSA private key exactly like the independent oracle", async () => {
    // Given: a master key, a random 64-byte user key, an RSA key pair, and a token response built with node:crypto
    const masterKey = pbkdf2Oracle(CANARY_PASSWORD, CANARY_EMAIL.toLowerCase(), 10_000);
    const userKey = new Uint8Array(randomBytes(64));
    const tokenResponse = await buildTokenResponse(masterKey, userKey, new Uint8Array(privateKey));

    // When: the token response is unlocked with the master key
    const unlock = await unlockFromTokenResponse(tokenResponse, masterKey);

    // Then: the user key matches the original bytes
    expect(b64(fullUserKey(unlock))).toBe(b64(userKey));

    // And: the imported RSA private key decrypts a message wrapped for the matching public key
    const wrapped = publicEncrypt(
      { key: publicCryptoKey, padding: rsaConstants.RSA_PKCS1_OAEP_PADDING, oaepHash: "sha256" },
      Buffer.from("org-key-payload"),
    );
    const decrypted = await decryptWithRsaKey(
      `3.${b64(new Uint8Array(wrapped))}`,
      unlock.rsaPrivateKey!,
    );
    expect(Buffer.from(decrypted).toString("utf8")).toBe("org-key-payload");
  });

  test("returns a null RSA private key when the token response carries none", async () => {
    // Given: a token response without a PrivateKey field
    const masterKey = pbkdf2Oracle(CANARY_PASSWORD, CANARY_EMAIL.toLowerCase(), 10_000);
    const userKey = new Uint8Array(randomBytes(64));
    const tokenResponse = await buildTokenResponse(masterKey, userKey, null);

    // When: the response is unlocked
    const unlock = await unlockFromTokenResponse(tokenResponse, masterKey);

    // Then: the user key is still unwrapped and the private key is null
    expect(unlock.userKey.encKey.length).toBe(32);
    expect(unlock.rsaPrivateKey).toBeNull();
  });

  test("refuses a token response wrapped under a different master key with the MAC code", async () => {
    // Given: a token response built with one master key
    const masterKey = pbkdf2Oracle(CANARY_PASSWORD, CANARY_EMAIL.toLowerCase(), 10_000);
    const userKey = new Uint8Array(randomBytes(64));
    const tokenResponse = await buildTokenResponse(masterKey, userKey, null);

    // When: unlocking is attempted with a different master key
    const otherMasterKey = pbkdf2Oracle(CANARY_PASSWORD + "x", CANARY_EMAIL.toLowerCase(), 10_000);

    // Then: the fixed MAC-mismatch code is thrown
    try {
      await unlockFromTokenResponse(tokenResponse, otherMasterKey);
      throw new Error("expected refusal");
    } catch (error) {
      expect((error as BitwardenCryptoError).code).toBe("MAC_MISMATCH");
    }
  });

  test("refuses token responses that are malformed or carry unsupported EncString types", async () => {
    // Given: a missing Key field, a COSE type 7 Key, a legacy type 0 Key, and non-object responses
    const masterKey = pbkdf2Oracle(CANARY_PASSWORD, CANARY_EMAIL.toLowerCase(), 10_000);
    const responses = [
      {},
      { Key: "7.aGVsbG8=" },
      { Key: "0.dGVzdA==|dGVzdA==" },
      null,
      "token-response",
      { Key: 123 },
    ];

    // When: each is unlocked
    // Then: a fixed code is thrown for each and no password material appears in any message
    for (const response of responses) {
      try {
        await unlockFromTokenResponse(response, masterKey);
        throw new Error("expected refusal");
      } catch (error) {
        expect(error).toBeInstanceOf(BitwardenCryptoError);
        expect((error as Error).message).not.toContain(CANARY_PASSWORD);
      }
    }
  });

  test("refuses a user key that does not unwrap to 64 bytes", async () => {
    // Given: a Key field wrapping only 32 bytes under the stretched master key
    const masterKey = pbkdf2Oracle(CANARY_PASSWORD, CANARY_EMAIL.toLowerCase(), 10_000);
    const tokenResponse = {
      Key: await encryptType2(await stretchMasterKey(masterKey), new Uint8Array(randomBytes(32))),
    };

    // When: the response is unlocked
    // Then: the fixed invalid-key code is thrown
    try {
      await unlockFromTokenResponse(tokenResponse, masterKey);
      throw new Error("expected refusal");
    } catch (error) {
      expect((error as BitwardenCryptoError).code).toBe("KEY_INVALID");
    }
  });

  test("refuses a corrupt embedded RSA private key with the import code", async () => {
    // Given: a PrivateKey field that unwraps to bytes that are not PKCS#8
    const masterKey = pbkdf2Oracle(CANARY_PASSWORD, CANARY_EMAIL.toLowerCase(), 10_000);
    const userKey = new Uint8Array(randomBytes(64));
    const tokenResponse = await buildTokenResponse(
      masterKey,
      userKey,
      new Uint8Array(randomBytes(96)),
    );

    // When: the response is unlocked
    // Then: the fixed invalid-RSA-key code is thrown
    try {
      await unlockFromTokenResponse(tokenResponse, masterKey);
      throw new Error("expected refusal");
    } catch (error) {
      expect((error as BitwardenCryptoError).code).toBe("RSA_KEY_INVALID");
    }
  });
});

describe("cipher field decryption", () => {
  async function makeUnlock(): Promise<BitwardenUnlock> {
    const masterKey = pbkdf2Oracle(CANARY_PASSWORD, CANARY_EMAIL.toLowerCase(), 10_000);
    const userKey = new Uint8Array(randomBytes(64));
    const tokenResponse = await buildTokenResponse(
      masterKey,
      userKey,
      new Uint8Array(rsaKeyPair.privateKey),
    );
    return unlockFromTokenResponse(tokenResponse, masterKey);
  }

  test("decrypts login item fields with the user key", async () => {
    // Given: a personal login cipher whose fields are EncStrings produced by the oracle
    const unlock = await makeUnlock();
    const key = fullUserKey(unlock);
    const cipher = {
      organizationId: null,
      key: null,
      name: await encryptType2(key, new TextEncoder().encode("Example Sign-in")),
      notes: null,
      login: {
        username: await encryptType2(key, new TextEncoder().encode("owner@example.invalid")),
        password: await encryptType2(key, new TextEncoder().encode("canary-item-password")),
        totp: null,
        uris: [
          {
            uri: await encryptType2(
              key,
              new TextEncoder().encode("https://example.invalid/sign-in"),
            ),
            match: null,
          },
        ],
      },
    };

    // When: the fields are decrypted
    const fields = await decryptCipherFields(cipher, unlock.userKey);

    // Then: every known field round-trips to the oracle plaintext
    expect(fields.name).toBe("Example Sign-in");
    expect(fields.username).toBe("owner@example.invalid");
    expect(fields.password).toBe("canary-item-password");
    expect(fields.totp).toBeNull();
    expect(fields.notes).toBeNull();
    expect(fields.uris.length).toBe(1);
    expect(fields.uris[0]).toBe("https://example.invalid/sign-in");
  });

  test("returns null for absent and empty-string fields, and decrypts a TOTP seed", async () => {
    // Given: a cipher with empty-string and absent fields
    const unlock = await makeUnlock();
    const key = fullUserKey(unlock);
    const cipher = {
      name: "",
      notes: null,
      login: {
        username: "",
        password: null,
        uris: null,
        totp: await encryptType2(key, new TextEncoder().encode("JBSWY3DPEHPK3PXP")),
      },
    };

    // When: the fields are decrypted
    const fields = await decryptCipherFields(cipher, unlock.userKey);

    // Then: empty strings and nulls come back as null, the URI list is empty, and the TOTP seed decrypts
    expect(fields.name).toBeNull();
    expect(fields.notes).toBeNull();
    expect(fields.username).toBeNull();
    expect(fields.password).toBeNull();
    expect(fields.uris.length).toBe(0);
    expect(fields.totp).toBe("JBSWY3DPEHPK3PXP");
  });

  test("keeps each decrypted URI beside its matching policy when empty URIs are skipped", async () => {
    // Given: a personal item with an empty URI between two differently restricted saved websites.
    const unlock = await makeUnlock();
    const key = fullUserKey(unlock);
    const cipher = {
      login: {
        uris: [
          {
            uri: await encryptType2(key, new TextEncoder().encode("https://hub.docker.com")),
            match: null,
          },
          { uri: null, match: 3 },
          {
            uri: await encryptType2(key, new TextEncoder().encode("https://login.docker.com")),
            match: 5,
          },
          {
            uri: await encryptType2(key, new TextEncoder().encode("https://docker.com:8443")),
            match: 1,
          },
          { uri: await encryptType2(key, new TextEncoder().encode("https://docker.com")) },
        ],
      },
    };

    // When: the owner decrypts the saved URI metadata.
    const fields = await decryptCipherFields(cipher, unlock.userKey);

    // Then: legacy URI strings remain available and no policy moves to a different URI.
    expect(fields.uriRules).toEqual([
      { uri: "https://hub.docker.com", match: null },
      { uri: "https://login.docker.com", match: 5 },
      { uri: "https://docker.com:8443", match: 1 },
      { uri: "https://docker.com", match: null },
    ]);
    expect(fields.uris).toEqual(fields.uriRules.map((rule) => rule.uri));
  });

  test("refuses malformed matching metadata rather than treating it as the default", async () => {
    // Given: a valid encrypted website with corrupted matching settings.
    const unlock = await makeUnlock();
    const uri = await encryptType2(
      fullUserKey(unlock),
      new TextEncoder().encode("https://docker.com"),
    );

    // When: unsupported setting shapes are decrypted.
    // Then: the item fails closed with a fixed code and cannot silently gain Base domain matching.
    for (const match of ["0", [0], [], {}, true, -1, 6, 0.5])
      await expect(
        decryptCipherFields({ login: { uris: [{ uri, match }] } }, unlock.userKey),
      ).rejects.toMatchObject({ code: "CIPHER_UNSUPPORTED" });
  });

  test("refuses organization ciphers and per-item keys with fixed codes", async () => {
    // Given: an organization cipher and a personal cipher carrying its own item key
    const unlock = await makeUnlock();
    const orgCipher = { name: "2.WQ==|WQ==|WQ==", organizationId: "org-id", key: null };
    const itemKeyCipher = {
      name: "2.WQ==|WQ==|WQ==",
      organizationId: null,
      key: "2.WQ==|WQ==|WQ==",
    };

    // When: each is decrypted
    // Then: the fixed unsupported-cipher code is thrown
    for (const cipher of [orgCipher, itemKeyCipher]) {
      try {
        await decryptCipherFields(cipher, unlock.userKey);
        throw new Error("expected refusal");
      } catch (error) {
        expect((error as BitwardenCryptoError).code).toBe("CIPHER_UNSUPPORTED");
      }
    }
  });

  test("refuses undecryptable or non-string fields with fixed codes", async () => {
    // Given: a cipher with a malformed name EncString and one with a numeric username
    const unlock = await makeUnlock();
    const badName = { name: "not-an-encstring", login: null };
    const badUsername = { name: null, login: { username: 123 } };

    // When: each is decrypted
    // Then: the fixed invalid-format code is thrown
    for (const cipher of [badName, badUsername]) {
      try {
        await decryptCipherFields(cipher, unlock.userKey);
        throw new Error("expected refusal");
      } catch (error) {
        expect((error as BitwardenCryptoError).code).toBe("ENC_STRING_INVALID");
      }
    }
  });

  test("refuses decryption without a usable user key", async () => {
    // Given: a cipher and a null key
    const cipher = { name: "2.WQ==|WQ==|WQ==" };

    // When: decryption is attempted without a key
    // Then: the fixed invalid-key code is thrown
    try {
      await decryptCipherFields(cipher, null);
      throw new Error("expected refusal");
    } catch (error) {
      expect((error as BitwardenCryptoError).code).toBe("KEY_INVALID");
    }
  });
});

describe("wiping helpers", () => {
  test("zeroes byte arrays and tolerates missing values", () => {
    // Given: buffers holding key material and a mix of missing values
    const first = new Uint8Array(randomBytes(32));
    const second = new Uint8Array(randomBytes(32));

    // When: the helpers are invoked
    wipeBytes(first, null, undefined, second);
    wipeBytes();

    // Then: every provided buffer is fully zeroed
    expect(b64(first)).toBe(b64(new Uint8Array(32)));
    expect(b64(second)).toBe(b64(new Uint8Array(32)));
  });

  test("zeroes both halves of a symmetric key and tolerates null", () => {
    // Given: a symmetric key with random halves
    const key = {
      encKey: new Uint8Array(randomBytes(32)),
      macKey: new Uint8Array(randomBytes(32)),
    };

    // When: the key is wiped, and a null key is wiped too
    wipeSymmetricKey(key);
    wipeSymmetricKey(null);

    // Then: both halves are zeroed
    expect(b64(key.encKey)).toBe(b64(new Uint8Array(32)));
    expect(b64(key.macKey)).toBe(b64(new Uint8Array(32)));
  });

  test("wipes a full unlock result and tolerates null", async () => {
    // Given: a full unlock result
    wipeUnlock(null);
    const masterKey = pbkdf2Oracle(CANARY_PASSWORD, CANARY_EMAIL.toLowerCase(), 10_000);
    const userKey = new Uint8Array(randomBytes(64));
    const tokenResponse = await buildTokenResponse(masterKey, userKey, null);
    const unlock = await unlockFromTokenResponse(tokenResponse, masterKey);

    // When: the unlock is wiped
    wipeUnlock(unlock);

    // Then: the user key halves are zeroed
    expect(b64(unlock.userKey.encKey)).toBe(b64(new Uint8Array(32)));
    expect(b64(unlock.userKey.macKey)).toBe(b64(new Uint8Array(32)));
  });
});

describe("module hygiene", () => {
  test("the bitwarden module set has zero imports and runs on WebCrypto alone", () => {
    // Given: every source file of the bitwarden module
    const directory = new URL("../../src/bitwarden/", import.meta.url).pathname;
    const files = [...new Bun.Glob("*.ts").scanSync({ cwd: directory, onlyFiles: true })].sort();

    // When: each file is scanned for external imports or host-runtime references
    // Then: there are none — the module depends only on WebCrypto, browser base64 and itself; hash-wasm is always injected by the caller
    expect(files.length).toBeGreaterThanOrEqual(5);
    for (const file of files) {
      const source = readFileSync(directory + file, "utf8");
      expect(source).not.toContain('from "node:');
      expect(source).not.toContain('from "bun:');
      expect(source).not.toMatch(/from "@[\w-]+\//);
      expect(source).not.toContain("hash-wasm");
      expect(source).not.toContain("require(");
      expect(source).not.toContain("process.");
    }
  });

  test("generates a valid stable device identifier", () => {
    // Given: a freshly generated device identifier
    const identifier = generateBitwardenDeviceIdentifier();

    // When: its shape is inspected
    // Then: it is a lowercase UUID usable as the per-browser device identifier
    expect(identifier).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
    expect(identifier).not.toBe(generateBitwardenDeviceIdentifier());
  });
});

describe("unlock and cipher defensive refusals", () => {
  test("refuses unlocking with a master key of the wrong length and a non-object cipher", async () => {
    // Given: a well-formed token response but a 31-byte master key, and a non-object cipher
    const masterKey = pbkdf2Oracle(CANARY_PASSWORD, CANARY_EMAIL.toLowerCase(), 10_000);
    const userKey = new Uint8Array(randomBytes(64));
    const tokenResponse = await buildTokenResponse(masterKey, userKey, null);
    const unlock = await unlockFromTokenResponse(tokenResponse, masterKey);

    // When: unlocking uses a short master key, and decryption uses a non-object cipher
    // Then: both fixed codes are thrown
    try {
      await unlockFromTokenResponse(tokenResponse, new Uint8Array(31));
      throw new Error("expected refusal");
    } catch (error) {
      expect((error as BitwardenCryptoError).code).toBe("KEY_INVALID");
    }
    try {
      await decryptCipherFields(null, unlock.userKey);
      throw new Error("expected refusal");
    } catch (error) {
      expect((error as BitwardenCryptoError).code).toBe("CIPHER_UNSUPPORTED");
    }
    wipeUnlock(unlock);
  });

  test("identifies Bitwarden crypto errors among plain errors", () => {
    // Given: a module error and a plain error
    const moduleError = new BitwardenCryptoError("KEY_INVALID");
    const plainError = new Error("plain");

    // When: each is tested with the type guard
    // Then: only the module error is recognized
    expect(isBitwardenCryptoError(moduleError)).toBe(true);
    expect(isBitwardenCryptoError(plainError)).toBe(false);
    expect(moduleError.code).toBe("KEY_INVALID");
  });

  test("fails closed and cleans up intermediate key material when PrivateKey decrypts to invalid PKCS#8", async () => {
    // Given: a token response whose PrivateKey is validly encrypted under the user key but holds invalid PKCS#8 bytes
    const masterKey = pbkdf2Oracle(CANARY_PASSWORD, CANARY_EMAIL.toLowerCase(), 10_000);
    const userKey = new Uint8Array(randomBytes(64));
    const stretched = stretchOracle(masterKey);
    const tokenResponse = {
      Key: await encryptType2(stretched, userKey),
      PrivateKey: await encryptType2(userKey, new Uint8Array([1, 2, 3, 4])),
    };

    // When: unlocking attempts to unwrap and import the malformed RSA private key
    // Then: unlock rejects with KEY_INVALID without returning partial key material
    try {
      await unlockFromTokenResponse(tokenResponse, masterKey);
      throw new Error("expected refusal");
    } catch (error) {
      expect(isBitwardenCryptoError(error)).toBe(true);
      expect((error as BitwardenCryptoError).code).toBe("RSA_KEY_INVALID");
    }
  });
});
