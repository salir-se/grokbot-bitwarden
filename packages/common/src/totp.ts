/**
 * RFC 6238 / RFC 4226 TOTP input classifier and code generator using Web Crypto HMAC (G-03, SEC-1).
 * Always stores decoded secret keys in SecretBytes and never includes raw seeds in errors or logs.
 */

import { SecretBytes } from "./secret.ts";

export type TotpAlgorithm = "SHA-1" | "SHA-256" | "SHA-512";
export type TotpDigits = 6 | 8;
export type TotpInputKind = "raw_base32" | "otpauth_uri";

export interface ParsedTotpConfig {
  readonly kind: TotpInputKind;
  readonly secret: SecretBytes;
  readonly algorithm: TotpAlgorithm;
  readonly digits: TotpDigits;
  readonly periodSec: number;
}

export interface TotpGenerateOptions {
  readonly timestampMs?: number;
  readonly periodSec?: number;
  readonly digits?: TotpDigits;
  readonly algorithm?: TotpAlgorithm;
}

const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const MIN_RAW_BASE32_LENGTH = 16;
const PRECOMPUTED_TOTP_CODE_RE = /^[0-9]{6,8}$/;
const MIN_PERIOD_SEC = 1;
const MAX_PERIOD_SEC = 300;
const MAX_UINT64 = 0xffff_ffff_ffff_ffffn;

interface DecodeBase32Options {
  readonly strict: boolean;
  readonly minLength: number;
}

function decodeBase32ToSecretBytes(rawBase32: string, options: DecodeBase32Options): SecretBytes {
  const stripped = options.strict ? rawBase32 : rawBase32.replace(/[\s-]+/g, "");
  const cleaned = stripped.replace(/=+$/g, "").toUpperCase();

  if (cleaned.length === 0) {
    throw new Error("TOTP secret must not be empty");
  }

  if (cleaned.length < options.minLength) {
    throw new Error("TOTP secret is too short to be a valid Base32 seed");
  }

  const out = new Uint8Array(Math.floor((cleaned.length * 5) / 8));
  let bits = 0;
  let value = 0;
  let outIndex = 0;

  try {
    for (let i = 0; i < cleaned.length; i++) {
      const ch = cleaned[i];
      const idx = ch === undefined ? -1 : BASE32_ALPHABET.indexOf(ch);
      if (idx === -1) {
        throw new Error("TOTP secret contains invalid Base32 characters");
      }

      value = (value << 5) | idx;
      bits += 5;

      if (bits >= 8) {
        bits -= 8;
        out[outIndex] = (value >>> bits) & 0xff;
        outIndex += 1;
      }
    }

    if (outIndex === 0) {
      throw new Error("TOTP secret decoded to zero bytes");
    }

    return SecretBytes.fromBytes(out.subarray(0, outIndex));
  } finally {
    out.fill(0);
  }
}

function parseAlgorithmParam(raw: string | null): TotpAlgorithm {
  if (raw === null || raw === "") {
    return "SHA-1";
  }

  switch (raw.toUpperCase()) {
    case "SHA1":
    case "SHA-1":
      return "SHA-1";
    case "SHA256":
    case "SHA-256":
      return "SHA-256";
    case "SHA512":
    case "SHA-512":
      return "SHA-512";
    default:
      throw new Error("Unsupported TOTP HMAC algorithm");
  }
}

function parseDigitsParam(raw: string | null): TotpDigits {
  if (raw === null || raw === "") {
    return 6;
  }

  if (raw === "6") {
    return 6;
  }

  if (raw === "8") {
    return 8;
  }

  throw new Error("TOTP digits must be 6 or 8");
}

function parsePeriodParam(raw: string | null): number {
  if (raw === null || raw === "") {
    return 30;
  }

  if (!/^\d+$/.test(raw)) {
    throw new Error("TOTP period must be a positive integer");
  }

  const parsed = Number.parseInt(raw, 10);
  if (!Number.isSafeInteger(parsed) || parsed < MIN_PERIOD_SEC || parsed > MAX_PERIOD_SEC) {
    throw new Error("TOTP period is out of allowed range");
  }

  return parsed;
}

function parseTotpString(trimmed: string): ParsedTotpConfig {
  if (trimmed.length === 0) {
    throw new Error("TOTP input must not be empty");
  }

  if (trimmed.includes("://")) {
    let uri: URL;
    try {
      uri = new URL(trimmed);
    } catch {
      throw new Error("Malformed TOTP URI");
    }

    if (uri.protocol !== "otpauth:" || uri.hostname.toLowerCase() !== "totp") {
      throw new Error("Only otpauth://totp URIs are supported");
    }

    const secretParam = uri.searchParams.get("secret");
    if (secretParam === null || secretParam.trim().length === 0) {
      throw new Error("TOTP URI is missing required secret parameter");
    }

    const algorithm = parseAlgorithmParam(uri.searchParams.get("algorithm"));
    const digits = parseDigitsParam(uri.searchParams.get("digits"));
    const periodSec = parsePeriodParam(uri.searchParams.get("period"));
    const secret = decodeBase32ToSecretBytes(secretParam, { strict: true, minLength: 1 });

    return {
      kind: "otpauth_uri",
      secret,
      algorithm,
      digits,
      periodSec,
    };
  }

  const compact = trimmed.replace(/[\s-]+/g, "");
  if (PRECOMPUTED_TOTP_CODE_RE.test(compact)) {
    throw new Error("Pre-computed numeric TOTP codes are not valid TOTP seeds");
  }

  const secret = decodeBase32ToSecretBytes(trimmed, {
    strict: false,
    minLength: MIN_RAW_BASE32_LENGTH,
  });

  return {
    kind: "raw_base32",
    secret,
    algorithm: "SHA-1",
    digits: 6,
    periodSec: 30,
  };
}

export function parseTotpInput(raw: SecretBytes | string): ParsedTotpConfig {
  if (raw instanceof SecretBytes) {
    return raw.expose((bytes) => parseTotpString(new TextDecoder().decode(bytes).trim()));
  }

  return parseTotpString(raw.trim());
}

export async function generateTotpCode(
  secret: SecretBytes,
  options?: TotpGenerateOptions,
): Promise<string> {
  const timestampMs = options?.timestampMs ?? Date.now();
  const periodSec = options?.periodSec ?? 30;
  const digits = options?.digits ?? 6;
  const algorithm = options?.algorithm ?? "SHA-1";

  if (!Number.isFinite(timestampMs) || timestampMs < 0 || timestampMs > Number.MAX_SAFE_INTEGER) {
    throw new Error(
      "timestampMs must be a finite integer-range value between 0 and MAX_SAFE_INTEGER",
    );
  }

  if (!Number.isInteger(periodSec) || periodSec < MIN_PERIOD_SEC || periodSec > MAX_PERIOD_SEC) {
    throw new Error("periodSec must be an integer between 1 and 300");
  }

  if (digits !== 6 && digits !== 8) {
    throw new Error("digits must be 6 or 8");
  }

  if (secret.isZeroized) {
    throw new Error("SecretBytes has already been zeroized");
  }

  if (secret.byteLength === 0) {
    throw new Error("TOTP secret must not be empty");
  }

  const counter = BigInt(Math.floor(timestampMs / 1000)) / BigInt(periodSec);
  if (counter > MAX_UINT64) {
    throw new Error("TOTP counter exceeds 64-bit unsigned integer range");
  }

  const keyCopy = secret.expose((bytes) => {
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    return copy;
  });

  const counterBuffer = new ArrayBuffer(8);
  const counterView = new DataView(counterBuffer);
  counterView.setBigUint64(0, counter, false);

  let macBytes: Uint8Array | undefined;
  try {
    const hmacKey = await crypto.subtle.importKey(
      "raw",
      keyCopy,
      { name: "HMAC", hash: algorithm },
      false,
      ["sign"],
    );

    const signature = await crypto.subtle.sign("HMAC", hmacKey, counterBuffer);
    macBytes = new Uint8Array(signature);

    const offset = (macBytes[macBytes.length - 1] ?? 0) & 0x0f;
    const binary =
      (((macBytes[offset] ?? 0) & 0x7f) << 24) |
      (((macBytes[offset + 1] ?? 0) & 0xff) << 16) |
      (((macBytes[offset + 2] ?? 0) & 0xff) << 8) |
      ((macBytes[offset + 3] ?? 0) & 0xff);

    const otp = binary % 10 ** digits;
    return otp.toString().padStart(digits, "0");
  } finally {
    keyCopy.fill(0);
    macBytes?.fill(0);
  }
}
