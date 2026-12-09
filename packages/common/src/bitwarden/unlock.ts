/**
 * Vault unlocking for Bitwarden v1 accounts: unwrapping the user symmetric key
 * and the RSA private key from a token response, and decrypting personal vault
 * item fields with the user key.
 *
 * The token response carries the user symmetric key wrapped under the stretched
 * master key (`Key`) and the RSA-2048 private key wrapped under the user key
 * (`PrivateKey`). Nothing here is persisted and nothing is invented
 * cryptographically: keys exist only in the caller's memory, and the wiping
 * helpers are best effort.
 *
 * Personal items are encrypted with the user key. Organization items need the
 * organisation key and per-item cipher keys need their own key; both are
 * refused with a fixed code instead of being guessed at.
 *
 * This module is pure browser-safe WebCrypto: no imports besides the module's
 * own files, no I/O, no DOM, no host-runtime APIs.
 */

import {
  type BitwardenRsaPrivateKey,
  type BitwardenSymmetricKey,
  decryptWithSymmetricKey,
  importRsaPrivateKeyPkcs8,
  splitSymmetricKey,
} from "./enc-string.ts";
import { BitwardenCryptoError } from "./errors.ts";
import { stretchMasterKey } from "./kdf.ts";
import type { BitwardenUriRule } from "./uri-match.ts";
import { wipeBytes, wipeSymmetricKey } from "./wipe.ts";

/** The unlocked vault keys; the caller owns and wipes them. */
export interface BitwardenUnlock {
  readonly userKey: BitwardenSymmetricKey;
  /** Non-extractable RSA private key; null when the token response carries none. */
  readonly rsaPrivateKey: BitwardenRsaPrivateKey | null;
}

/** Decrypted personal item fields; every value is vault content and must never be logged. */
export interface BitwardenCipherFields {
  readonly name: string | null;
  readonly username: string | null;
  readonly password: string | null;
  readonly totp: string | null;
  readonly notes: string | null;
  readonly uris: readonly string[];
  readonly uriRules: readonly BitwardenUriRule[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

/** Generates a fresh UUID device identifier from WebCrypto. */
export function generateBitwardenDeviceIdentifier(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  bytes[6] = (bytes[6]! & 0x0f) | 0x40;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0"));
  return (
    hex.slice(0, 4).join("") +
    "-" +
    hex.slice(4, 6).join("") +
    "-" +
    hex.slice(6, 8).join("") +
    "-" +
    hex.slice(8, 10).join("") +
    "-" +
    hex.slice(10, 16).join("")
  );
}

/**
 * Unwraps the user symmetric key and RSA private key from a token response
 * using the master key. The stretched master key is wiped after use; the
 * returned keys belong to the caller and must be wiped when done.
 */
export async function unlockFromTokenResponse(
  tokenResponse: unknown,
  masterKey: Uint8Array,
): Promise<BitwardenUnlock> {
  if (
    !isRecord(tokenResponse) ||
    typeof tokenResponse.Key !== "string" ||
    tokenResponse.Key.length === 0
  ) {
    throw new BitwardenCryptoError("KEY_INVALID");
  }
  const privateKeyEnc =
    typeof tokenResponse.PrivateKey === "string" && tokenResponse.PrivateKey.length > 0
      ? tokenResponse.PrivateKey
      : null;
  if (!(masterKey instanceof Uint8Array) || masterKey.length !== 32) {
    throw new BitwardenCryptoError("KEY_INVALID");
  }

  const stretched = await stretchMasterKey(masterKey);
  const masterSymmetric = splitSymmetricKey(stretched);
  try {
    const userKeyBytes = await decryptWithSymmetricKey(tokenResponse.Key, masterSymmetric);
    try {
      if (userKeyBytes.length !== 64) {
        throw new BitwardenCryptoError("KEY_INVALID");
      }
      const userKey = splitSymmetricKey(userKeyBytes);
      try {
        let rsaPrivateKey: BitwardenRsaPrivateKey | null = null;
        if (privateKeyEnc !== null) {
          const pkcs8 = await decryptWithSymmetricKey(privateKeyEnc, userKey);
          try {
            rsaPrivateKey = await importRsaPrivateKeyPkcs8(pkcs8);
          } finally {
            wipeBytes(pkcs8);
          }
        }
        return { userKey, rsaPrivateKey };
      } catch (error) {
        wipeSymmetricKey(userKey);
        throw error;
      }
    } finally {
      wipeBytes(userKeyBytes);
    }
  } finally {
    wipeSymmetricKey(masterSymmetric);
    wipeBytes(stretched);
  }
}

async function decryptField(
  value: unknown,
  userKey: BitwardenSymmetricKey,
): Promise<string | null> {
  if (value === null || value === undefined) {
    return null;
  }
  if (typeof value !== "string") {
    throw new BitwardenCryptoError("ENC_STRING_INVALID");
  }
  if (value.trim().length === 0) {
    return null;
  }
  const bytes = await decryptWithSymmetricKey(value, userKey);
  const text = new TextDecoder().decode(bytes);
  bytes.fill(0);
  return text;
}

/**
 * Decrypts the known fields of a personal vault item with the user key.
 * Organization items (which need the organisation key) and items carrying
 * their own per-item key are refused with a fixed code instead of misusing
 * the user key.
 */
export async function decryptCipherFields(
  cipher: unknown,
  userKey: BitwardenSymmetricKey | null,
): Promise<BitwardenCipherFields> {
  if (!userKey) {
    throw new BitwardenCryptoError("KEY_INVALID");
  }
  if (!isRecord(cipher)) {
    throw new BitwardenCryptoError("CIPHER_UNSUPPORTED");
  }
  if (typeof cipher.key === "string" && cipher.key.length > 0) {
    throw new BitwardenCryptoError("CIPHER_UNSUPPORTED");
  }
  if (typeof cipher.organizationId === "string" && cipher.organizationId.length > 0) {
    throw new BitwardenCryptoError("CIPHER_UNSUPPORTED");
  }

  const login = isRecord(cipher.login) ? cipher.login : {};
  const uris: string[] = [];
  const uriRules: BitwardenUriRule[] = [];
  if (Array.isArray(login.uris)) {
    for (const entry of login.uris) {
      if (isRecord(entry)) {
        const uri = await decryptField(entry.uri, userKey);
        if (uri !== null) {
          const match = entry.match ?? null;
          if (
            match !== null &&
            match !== 0 &&
            match !== 1 &&
            match !== 2 &&
            match !== 3 &&
            match !== 4 &&
            match !== 5
          )
            throw new BitwardenCryptoError("CIPHER_UNSUPPORTED");
          uris.push(uri);
          uriRules.push({ uri, match });
        }
      }
    }
  }

  return {
    name: await decryptField(cipher.name, userKey),
    username: await decryptField(login.username, userKey),
    password: await decryptField(login.password, userKey),
    totp: await decryptField(login.totp, userKey),
    notes: await decryptField(cipher.notes, userKey),
    uris,
    uriRules,
  };
}
