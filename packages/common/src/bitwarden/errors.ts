/**
 * Fixed error codes for the Bitwarden client primitives.
 *
 * Every refusal carries one stable code and one fixed message. Input values,
 * key material, ciphertext, and vault content never appear in an error
 * message, so errors are safe to show on the access page and in diagnostics.
 */

export const BITWARDEN_ERROR_CODES = [
  "KDF_PRELOGIN_INVALID",
  "KDF_PRELOGIN_DOWNGRADE",
  "KDF_TYPE_UNSUPPORTED",
  "ARGON2ID_UNAVAILABLE",
  "ARGON2ID_FAILED",
  "KEY_INVALID",
  "BASE64_INVALID",
  "ENC_STRING_INVALID",
  "ENC_TYPE_LEGACY_UNSUPPORTED",
  "ENC_TYPE_COSE_UNSUPPORTED",
  "ENC_TYPE_UNSUPPORTED",
  "MAC_MISMATCH",
  "DECRYPT_FAILED",
  "RSA_KEY_INVALID",
  "RSA_DECRYPT_FAILED",
  "CIPHER_UNSUPPORTED",
  "TOKEN_REQUEST_INVALID",
  "SECOND_FACTOR_UNSUPPORTED",
] as const;

export type BitwardenErrorCode = (typeof BITWARDEN_ERROR_CODES)[number];

const FIXED_MESSAGES: Record<BitwardenErrorCode, string> = {
  KDF_PRELOGIN_INVALID:
    "The prelogin reply is malformed or outside the supported key-derivation range",
  KDF_PRELOGIN_DOWNGRADE:
    "The key-derivation parameters are below the official client minimums and may be a downgrade attack",
  KDF_TYPE_UNSUPPORTED: "This key-derivation type is not supported by this client",
  ARGON2ID_UNAVAILABLE:
    "Argon2id key derivation was required but no Argon2id function was injected",
  ARGON2ID_FAILED: "The injected Argon2id function failed or returned the wrong output length",
  KEY_INVALID: "A cryptographic key or derivation input has the wrong shape or length",
  BASE64_INVALID: "A base64 value is malformed",
  ENC_STRING_INVALID: "The encrypted string is malformed",
  ENC_TYPE_LEGACY_UNSUPPORTED:
    "Encrypted string type 0 is refused because it cannot be authenticated",
  ENC_TYPE_COSE_UNSUPPORTED:
    "Encrypted string type 7 (COSE, v2 accounts) is not supported by this version",
  ENC_TYPE_UNSUPPORTED: "This encrypted string type is not supported by this client",
  MAC_MISMATCH: "The message authentication code does not match; the data was not decrypted",
  DECRYPT_FAILED: "Decryption failed after a successful MAC verification",
  RSA_KEY_INVALID: "The RSA private key could not be imported",
  RSA_DECRYPT_FAILED: "RSA decryption failed",
  CIPHER_UNSUPPORTED: "This vault item cannot be decrypted with the user key alone",
  TOKEN_REQUEST_INVALID: "The token request input is malformed",
  SECOND_FACTOR_UNSUPPORTED:
    "A second-factor provider that this client does not support was offered or requested",
};

export class BitwardenCryptoError extends Error {
  readonly code: BitwardenErrorCode;

  constructor(code: BitwardenErrorCode) {
    super(FIXED_MESSAGES[code]);
    this.name = "BitwardenCryptoError";
    this.code = code;
  }
}

export function isBitwardenCryptoError(value: unknown): value is BitwardenCryptoError {
  return value instanceof BitwardenCryptoError;
}
