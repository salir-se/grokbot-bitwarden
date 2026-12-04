/**
 * Bitwarden EncString parsing and decryption for v1 accounts.
 *
 * Wire format: `"<typeNumber>.<base64 pieces joined by "|">"`. Type 2 is the
 * workhorse (AES-256-CBC + HMAC-SHA256 over iv||ciphertext, encrypt-then-MAC);
 * the MAC is always verified before any decryption is attempted. Types 3-6 are
 * RSA-2048 OAEP with SHA-256 or SHA-1, with or without a tolerated MAC piece.
 * Type 0 (no MAC) and type 7 (COSE, v2 accounts) are refused with fixed codes,
 * as is every other type.
 *
 * This module is pure: no imports, no I/O, no DOM, no host-runtime APIs. It
 * uses WebCrypto through `globalThis.crypto` and browser base64 only.
 */

import { BitwardenCryptoError } from "./errors.ts";
import { asCryptoBuffer, encodeBase64Bytes } from "./kdf.ts";

/** A parsed EncString: the numeric type and its validated base64 pieces. */
export interface BitwardenEncString {
  readonly type: number;
  readonly pieces: readonly string[];
}

/** A 64-byte symmetric key split into its AES (32) and HMAC (32) halves. */
export interface BitwardenSymmetricKey {
  readonly encKey: Uint8Array;
  readonly macKey: Uint8Array;
}

/** The imported PKCS#8 RSA private key, once per OAEP hash, non-extractable. */
export interface BitwardenRsaPrivateKey {
  readonly sha1: CryptoKey;
  readonly sha256: CryptoKey;
}

const MAX_ENC_STRING_LENGTH = 1_048_576;
const BASE64_PATTERN = /^[A-Za-z0-9+/]*={0,2}$/;
const TYPE_PATTERN = /^(0|[1-9][0-9]*)$/;

/** Strict padded-base64 validation and decode; the input never appears in errors. */
export function decodeBase64(value: string): Uint8Array {
  if (value.length === 0 || value.length % 4 !== 0 || !BASE64_PATTERN.test(value)) {
    throw new BitwardenCryptoError("BASE64_INVALID");
  }
  let binary: string;
  try {
    binary = atob(value);
  } catch {
    throw new BitwardenCryptoError("BASE64_INVALID");
  }
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index++) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}

export { encodeBase64Bytes as encodeBase64 };

/** Parses and shape-validates an EncString without decrypting anything. */
export function parseEncString(value: string): BitwardenEncString {
  if (typeof value !== "string" || value.length === 0 || value.length > MAX_ENC_STRING_LENGTH) {
    throw new BitwardenCryptoError("ENC_STRING_INVALID");
  }
  const separator = value.indexOf(".");
  if (separator <= 0) {
    throw new BitwardenCryptoError("ENC_STRING_INVALID");
  }
  const header = value.slice(0, separator);
  if (!TYPE_PATTERN.test(header)) {
    throw new BitwardenCryptoError("ENC_STRING_INVALID");
  }
  const pieces = value.slice(separator + 1).split("|");
  if (pieces.length === 0 || (pieces.length === 1 && pieces[0] === "")) {
    throw new BitwardenCryptoError("ENC_STRING_INVALID");
  }
  for (const piece of pieces) {
    if (piece.length === 0 || piece.length % 4 !== 0 || !BASE64_PATTERN.test(piece)) {
      throw new BitwardenCryptoError("ENC_STRING_INVALID");
    }
  }
  return { type: Number(header), pieces };
}

/** Splits a 64-byte symmetric key into owned AES and HMAC halves. */
export function splitSymmetricKey(bytes: Uint8Array): BitwardenSymmetricKey {
  if (!(bytes instanceof Uint8Array) || bytes.length !== 64) {
    throw new BitwardenCryptoError("KEY_INVALID");
  }
  return {
    encKey: new Uint8Array(bytes.subarray(0, 32)),
    macKey: new Uint8Array(bytes.subarray(32, 64)),
  };
}

function constantTimeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let index = 0; index < a.length; index++) {
    diff |= (a[index] ?? 0) ^ (b[index] ?? 0);
  }
  return diff === 0;
}

async function hmacSha256(macKey: Uint8Array, data: Uint8Array): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey(
    "raw",
    asCryptoBuffer(macKey),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  return new Uint8Array(await crypto.subtle.sign("HMAC", key, asCryptoBuffer(data)));
}

function concatBytes(first: Uint8Array, second: Uint8Array): Uint8Array {
  const joined = new Uint8Array(first.length + second.length);
  joined.set(first, 0);
  joined.set(second, first.length);
  return joined;
}

async function decryptAesCbc(
  encKey: Uint8Array,
  iv: Uint8Array,
  ciphertext: Uint8Array,
): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey("raw", asCryptoBuffer(encKey), "AES-CBC", false, [
    "decrypt",
  ]);
  return new Uint8Array(
    await crypto.subtle.decrypt(
      { name: "AES-CBC", iv: asCryptoBuffer(iv) },
      key,
      asCryptoBuffer(ciphertext),
    ),
  );
}

function parsedOrThrow(encString: string | BitwardenEncString): BitwardenEncString {
  return typeof encString === "string" ? parseEncString(encString) : encString;
}

/**
 * Decrypts a type 2 EncString with a 64-byte symmetric key. The HMAC is
 * verified over iv||ciphertext before the AES key touches the data, so a
 * corrupted MAC never leads to a decryption attempt.
 */
export async function decryptWithSymmetricKey(
  encString: string | BitwardenEncString,
  key: BitwardenSymmetricKey | null,
): Promise<Uint8Array> {
  if (!key) {
    throw new BitwardenCryptoError("KEY_INVALID");
  }
  const parsed = parsedOrThrow(encString);
  if (parsed.type === 0) {
    throw new BitwardenCryptoError("ENC_TYPE_LEGACY_UNSUPPORTED");
  }
  if (parsed.type === 7) {
    throw new BitwardenCryptoError("ENC_TYPE_COSE_UNSUPPORTED");
  }
  if (parsed.type !== 2) {
    throw new BitwardenCryptoError("ENC_TYPE_UNSUPPORTED");
  }
  if (parsed.pieces.length !== 3) {
    throw new BitwardenCryptoError("ENC_STRING_INVALID");
  }
  const iv = decodeBase64(parsed.pieces[0]!);
  const ciphertext = decodeBase64(parsed.pieces[1]!);
  const mac = decodeBase64(parsed.pieces[2]!);
  if (iv.length !== 16 || ciphertext.length === 0 || ciphertext.length % 16 !== 0) {
    throw new BitwardenCryptoError("ENC_STRING_INVALID");
  }

  const expected = await hmacSha256(key.macKey, concatBytes(iv, ciphertext));
  const matches = constantTimeEqual(expected, mac);
  expected.fill(0);
  if (!matches) {
    throw new BitwardenCryptoError("MAC_MISMATCH");
  }

  try {
    return await decryptAesCbc(key.encKey, iv, ciphertext);
  } catch {
    throw new BitwardenCryptoError("DECRYPT_FAILED");
  }
}

/**
 * Imports a PKCS#8 RSA-2048 private key for OAEP decryption. WebCrypto binds
 * the OAEP hash at import time, so the same DER is imported once per hash;
 * both resulting keys are non-extractable and usable only for decryption.
 */
export async function importRsaPrivateKeyPkcs8(pkcs8: Uint8Array): Promise<BitwardenRsaPrivateKey> {
  if (!(pkcs8 instanceof Uint8Array) || pkcs8.length === 0) {
    throw new BitwardenCryptoError("RSA_KEY_INVALID");
  }
  const der = asCryptoBuffer(pkcs8);
  try {
    const sha256 = await crypto.subtle.importKey(
      "pkcs8",
      der,
      { name: "RSA-OAEP", hash: "SHA-256" },
      false,
      ["decrypt"],
    );
    const sha1 = await crypto.subtle.importKey(
      "pkcs8",
      der,
      { name: "RSA-OAEP", hash: "SHA-1" },
      false,
      ["decrypt"],
    );
    return { sha1, sha256 };
  } catch {
    throw new BitwardenCryptoError("RSA_KEY_INVALID");
  }
}

/**
 * Decrypts an RSA-2048 OAEP EncString (types 3-6) with the imported private
 * key. Types 5 and 6 carry a MAC piece whose wrapping key is part of the
 * wrapping ceremony, not of the token response; the piece is tolerated but
 * cannot be verified here, so RSA ciphertext integrity rests on the OAEP
 * padding check, as in the official clients' legacy path.
 */
export async function decryptWithRsaKey(
  encString: string | BitwardenEncString,
  key: BitwardenRsaPrivateKey | null,
): Promise<Uint8Array> {
  if (!key) {
    throw new BitwardenCryptoError("RSA_KEY_INVALID");
  }
  const parsed = parsedOrThrow(encString);
  if (parsed.type === 0) {
    throw new BitwardenCryptoError("ENC_TYPE_LEGACY_UNSUPPORTED");
  }
  if (parsed.type === 7) {
    throw new BitwardenCryptoError("ENC_TYPE_COSE_UNSUPPORTED");
  }
  const layout: Partial<Record<number, { hash: "sha1" | "sha256"; pieces: number }>> = {
    3: { hash: "sha256", pieces: 1 },
    4: { hash: "sha1", pieces: 1 },
    5: { hash: "sha256", pieces: 2 },
    6: { hash: "sha1", pieces: 2 },
  };
  const variant = layout[parsed.type];
  if (!variant) {
    throw new BitwardenCryptoError("ENC_TYPE_UNSUPPORTED");
  }
  if (parsed.pieces.length !== variant.pieces) {
    throw new BitwardenCryptoError("ENC_STRING_INVALID");
  }
  const ciphertext = asCryptoBuffer(decodeBase64(parsed.pieces[0]!));
  try {
    const algorithm = { name: "RSA-OAEP" } as const;
    return new Uint8Array(await crypto.subtle.decrypt(algorithm, key[variant.hash], ciphertext));
  } catch {
    throw new BitwardenCryptoError("RSA_DECRYPT_FAILED");
  }
}
