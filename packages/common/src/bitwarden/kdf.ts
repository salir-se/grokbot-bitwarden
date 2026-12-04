/**
 * Key derivation primitives for Bitwarden v1 accounts (classic master password).
 *
 * The chain mirrors the researched login sequence: the prelogin reply becomes a
 * validated key-derivation config (values below the official clients' prelogin
 * minimums are refused as a possible downgrade), the master key is derived with
 * WebCrypto PBKDF2-SHA256 or an injected Argon2id function, and the stretched
 * master key (HKDF-expand "enc" || HKDF-expand "mac") plus the one-iteration
 * login credential are computed from it.
 *
 * This module is pure: no imports, no I/O, no DOM, no host-runtime APIs. It
 * uses WebCrypto through `globalThis.crypto` only, so it runs in the browser
 * page, in workers, and in tests. The Argon2id function is always injected by
 * the caller; no WebAssembly is loaded or imported here.
 */

import { BitwardenCryptoError } from "./errors.ts";

export type BitwardenKdfType = 0 | 1;

/** A validated key-derivation configuration, as the official clients understand it. */
export interface BitwardenKdfConfig {
  readonly kdf: BitwardenKdfType;
  readonly iterations: number;
  readonly memoryMiB: number | null;
  readonly parallelism: number | null;
}

/**
 * Official prelogin minimums. Anything below is treated as a possible
 * pre-login downgrade attack and refused, exactly like the official clients.
 */
export const PBKDF2_MIN_ITERATIONS = 5_000;
export const ARGON2ID_MIN_ITERATIONS = 2;
export const ARGON2ID_MIN_MEMORY_MIB = 16;
export const ARGON2ID_MIN_PARALLELISM = 1;

/**
 * Supported maxima, matching what real vaults and official clients can
 * produce (client PBKDF2 range up to 2,000,000; Vaultwarden's Argon2id
 * validation envelope). Values above are refused so a hostile prelogin reply
 * cannot make the page burn CPU on an unbounded derivation.
 */
export const PBKDF2_MAX_ITERATIONS = 2_000_000;
export const ARGON2ID_MAX_ITERATIONS = 1024;
export const ARGON2ID_MAX_MEMORY_MIB = 1024;
export const ARGON2ID_MAX_PARALLELISM = 16;

/**
 * The Argon2id primitive the caller injects (a WebAssembly Argon2id library
 * chosen by the embedding application). The output must be exactly 32 bytes;
 * the salt must already be the normalized account e-mail when the caller
 * derives it directly.
 */
export type Argon2idFunction = (
  password: Uint8Array,
  salt: Uint8Array,
  iterations: number,
  memoryMiB: number,
  parallelism: number,
) => Promise<Uint8Array> | Uint8Array;

export function isBitwardenKdfType(value: unknown): value is BitwardenKdfType {
  return value === 0 || value === 1;
}

/** Official-client salt normalization: trimmed, lower-cased e-mail as UTF-8 bytes. */
export function normalizeEmailSalt(email: string): Uint8Array {
  return new TextEncoder().encode(email.trim().toLowerCase());
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function asNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isSafeInteger(value) ? value : null;
}

/** Enforces the supported ranges; below-minimum values are a downgrade signal. */
export function assertUsableKdfConfig(config: BitwardenKdfConfig): void {
  if (!isBitwardenKdfType(config.kdf)) {
    throw new BitwardenCryptoError("KDF_TYPE_UNSUPPORTED");
  }
  if (config.kdf === 0) {
    if (!Number.isSafeInteger(config.iterations)) {
      throw new BitwardenCryptoError("KDF_PRELOGIN_INVALID");
    }
    if (config.iterations < PBKDF2_MIN_ITERATIONS) {
      throw new BitwardenCryptoError("KDF_PRELOGIN_DOWNGRADE");
    }
    if (config.iterations > PBKDF2_MAX_ITERATIONS) {
      throw new BitwardenCryptoError("KDF_PRELOGIN_INVALID");
    }
    return;
  }
  if (!Number.isSafeInteger(config.iterations)) {
    throw new BitwardenCryptoError("KDF_PRELOGIN_INVALID");
  }
  if (config.iterations < ARGON2ID_MIN_ITERATIONS) {
    throw new BitwardenCryptoError("KDF_PRELOGIN_DOWNGRADE");
  }
  if (config.iterations > ARGON2ID_MAX_ITERATIONS) {
    throw new BitwardenCryptoError("KDF_PRELOGIN_INVALID");
  }
  if (!Number.isSafeInteger(config.memoryMiB) || !Number.isSafeInteger(config.parallelism)) {
    throw new BitwardenCryptoError("KDF_PRELOGIN_INVALID");
  }
  if (
    config.memoryMiB! < ARGON2ID_MIN_MEMORY_MIB ||
    config.parallelism! < ARGON2ID_MIN_PARALLELISM
  ) {
    throw new BitwardenCryptoError("KDF_PRELOGIN_DOWNGRADE");
  }
  if (
    config.memoryMiB! > ARGON2ID_MAX_MEMORY_MIB ||
    config.parallelism! > ARGON2ID_MAX_PARALLELISM
  ) {
    throw new BitwardenCryptoError("KDF_PRELOGIN_INVALID");
  }
}

/**
 * Parses and validates a prelogin reply into a key-derivation config. Top-level
 * fields win; the nested `kdfSettings` object is the fallback for newer
 * replies. The `salt` field is deliberately ignored: like the official clients
 * outside their feature flag, this client always derives from the lower-cased
 * account e-mail.
 */
export function parsePreloginReply(reply: unknown): BitwardenKdfConfig {
  if (!isRecord(reply)) {
    throw new BitwardenCryptoError("KDF_PRELOGIN_INVALID");
  }
  const settings = isRecord(reply.kdfSettings) ? reply.kdfSettings : {};
  const pick = (...candidates: unknown[]): number | null => {
    for (const candidate of candidates) {
      const value = asNumber(candidate);
      if (value !== null) return value;
    }
    return null;
  };
  const kdf = pick(reply.kdf, settings.kdfType);
  const iterations = pick(reply.kdfIterations, settings.iterations);
  const memoryMiB = pick(reply.kdfMemory, settings.memory);
  const parallelism = pick(reply.kdfParallelism, settings.parallelism);

  // An absent type or iteration value is a malformed reply; a present but
  // unknown type value is an unsupported key-derivation type.
  if (kdf === null || iterations === null) {
    throw new BitwardenCryptoError("KDF_PRELOGIN_INVALID");
  }
  if (!isBitwardenKdfType(kdf)) {
    throw new BitwardenCryptoError("KDF_TYPE_UNSUPPORTED");
  }
  if (kdf === 0) {
    const config: BitwardenKdfConfig = { kdf, iterations, memoryMiB: null, parallelism: null };
    assertUsableKdfConfig(config);
    return config;
  }
  if (memoryMiB === null || parallelism === null) {
    throw new BitwardenCryptoError("KDF_PRELOGIN_INVALID");
  }
  const config: BitwardenKdfConfig = { kdf, iterations, memoryMiB, parallelism };
  assertUsableKdfConfig(config);
  return config;
}

async function derivePbkdf2Bits(
  password: Uint8Array,
  salt: Uint8Array,
  iterations: number,
): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey("raw", asCryptoBuffer(password), "PBKDF2", false, [
    "deriveBits",
  ]);
  return new Uint8Array(
    await crypto.subtle.deriveBits(
      { name: "PBKDF2", hash: "SHA-256", salt: asCryptoBuffer(salt), iterations },
      key,
      256,
    ),
  );
}

/**
 * WebCrypto typings demand a view over a plain ArrayBuffer; public inputs may
 * be any Uint8Array view (Buffer, subarray). The copy is cheap and keeps the
 * public signatures caller-friendly.
 */
export function asCryptoBuffer(bytes: Uint8Array): Uint8Array<ArrayBuffer> {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy;
}

function assertDerivationInput(bytes: Uint8Array, minLength: number): void {
  if (!(bytes instanceof Uint8Array) || bytes.length < minLength) {
    throw new BitwardenCryptoError("KEY_INVALID");
  }
}

/**
 * Derives the 32-byte master key. PBKDF2-SHA256 runs on WebCrypto; Argon2id
 * runs on the injected function. There is no fallback: an Argon2id account
 * without an injected function is refused with a fixed code.
 */
export async function deriveMasterKey(
  password: Uint8Array,
  salt: Uint8Array | string,
  config: BitwardenKdfConfig,
  argon2id?: Argon2idFunction,
): Promise<Uint8Array> {
  assertUsableKdfConfig(config);
  assertDerivationInput(password, 1);
  const saltBytes = typeof salt === "string" ? normalizeEmailSalt(salt) : salt;
  assertDerivationInput(saltBytes, 1);

  if (config.kdf === 0) {
    return derivePbkdf2Bits(password, saltBytes, config.iterations);
  }

  if (argon2id === undefined) {
    throw new BitwardenCryptoError("ARGON2ID_UNAVAILABLE");
  }
  let output: unknown;
  try {
    output = await argon2id(
      password,
      saltBytes,
      config.iterations,
      config.memoryMiB!,
      config.parallelism!,
    );
  } catch (error) {
    if (error instanceof BitwardenCryptoError) throw error;
    // The injected function's own error text is dropped: it is foreign code
    // and its messages are not guaranteed to be secret-free.
    throw new BitwardenCryptoError("ARGON2ID_FAILED");
  }
  if (!(output instanceof Uint8Array) || output.length !== 32) {
    throw new BitwardenCryptoError("ARGON2ID_FAILED");
  }
  return output;
}

/**
 * Expand-only HKDF-SHA256 (RFC 5869 section 2.3) with the input as PRK.
 * WebCrypto's HKDF always performs extract-then-expand, so the expand-only
 * variant is implemented as the standard HMAC block loop.
 */
export async function hkdfExpandSha256(
  prk: Uint8Array,
  info: Uint8Array | string,
  lengthBytes: number,
): Promise<Uint8Array> {
  assertDerivationInput(prk, 1);
  const infoBytes = typeof info === "string" ? new TextEncoder().encode(info) : info;
  if (
    !(infoBytes instanceof Uint8Array) ||
    !Number.isSafeInteger(lengthBytes) ||
    lengthBytes < 1 ||
    lengthBytes > 255 * 32
  ) {
    throw new BitwardenCryptoError("KEY_INVALID");
  }
  const key = await crypto.subtle.importKey(
    "raw",
    asCryptoBuffer(prk),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const output = new Uint8Array(lengthBytes);
  let block = new Uint8Array(0);
  let counter = 1;
  for (let filled = 0; filled < lengthBytes; counter++) {
    const input = new Uint8Array(block.length + infoBytes.length + 1);
    input.set(block, 0);
    input.set(infoBytes, block.length);
    input[input.length - 1] = counter;
    block = new Uint8Array(await crypto.subtle.sign("HMAC", key, input));
    const take = Math.min(block.length, lengthBytes - filled);
    output.set(block.subarray(0, take), filled);
    filled += take;
  }
  return output;
}

/** Stretches the 32-byte master key into the 64-byte enc||mac unwrapping key. */
export async function stretchMasterKey(masterKey: Uint8Array): Promise<Uint8Array> {
  assertDerivationInput(masterKey, 32);
  if (masterKey.length !== 32) {
    throw new BitwardenCryptoError("KEY_INVALID");
  }
  const enc = await hkdfExpandSha256(masterKey, new TextEncoder().encode("enc"), 32);
  const mac = await hkdfExpandSha256(masterKey, new TextEncoder().encode("mac"), 32);
  const stretched = new Uint8Array(64);
  stretched.set(enc, 0);
  stretched.set(mac, 32);
  enc.fill(0);
  mac.fill(0);
  return stretched;
}

/**
 * Computes the login credential sent as the token request `password` field:
 * base64(PBKDF2-SHA256(masterKey, salt = master password, 1 iteration)).
 * The value is itself a bearer credential; callers must never log it.
 */
export async function deriveLoginCredential(
  masterKey: Uint8Array,
  password: Uint8Array,
): Promise<string> {
  if (!(masterKey instanceof Uint8Array) || masterKey.length !== 32) {
    throw new BitwardenCryptoError("KEY_INVALID");
  }
  assertDerivationInput(password, 1);
  const bits = await derivePbkdf2Bits(masterKey, password, 1);
  const encoded = encodeBase64Bytes(bits);
  bits.fill(0);
  return encoded;
}

const BASE64_CHUNK = 0x1000;

/** Strict padded base64 encoding of bytes, using browser-safe APIs only. */
export function encodeBase64Bytes(bytes: Uint8Array): string {
  let binary = "";
  for (let start = 0; start < bytes.length; start += BASE64_CHUNK) {
    // Typed-array views are ArrayLike<number>; the cast avoids a per-chunk copy.
    const chunk = bytes.subarray(start, start + BASE64_CHUNK) as unknown as number[];
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary);
}
