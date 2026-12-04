/**
 * Best-effort wiping helpers for byte arrays holding Bitwarden key material.
 *
 * JavaScript cannot guarantee heap erasure: a copy may exist inside an
 * intermediate ArrayBuffer, a JIT register, or a serialized snapshot. What
 * these helpers guarantee is that every buffer handed to them is fully zeroed
 * at the moment of the call, so the window in which key material stays
 * readable in memory is bounded. They are idempotent and tolerate nulls so
 * callers can wipe in `finally` blocks without conditionals.
 *
 * This module is pure: no imports, no I/O, no DOM, no host-runtime APIs.
 */

import type { BitwardenSymmetricKey } from "./enc-string.ts";
import type { BitwardenUnlock } from "./unlock.ts";

/** Fills every provided byte array with zeros; missing values are ignored. */
export function wipeBytes(...values: Array<Uint8Array | null | undefined>): void {
  for (const value of values) {
    if (value instanceof Uint8Array) {
      value.fill(0);
    }
  }
}

/** Zeroes both halves of a symmetric key (AES and HMAC). */
export function wipeSymmetricKey(key: BitwardenSymmetricKey | null | undefined): void {
  if (!key) {
    return;
  }
  wipeBytes(key.encKey, key.macKey);
}

/**
 * Wipes the user key of an unlock result. The RSA private key is a
 * non-extractable CryptoKey; it cannot be zeroized from JavaScript and dies
 * with the page context, which is why it is imported as non-extractable in
 * the first place.
 */
export function wipeUnlock(unlock: BitwardenUnlock | null | undefined): void {
  if (!unlock) {
    return;
  }
  wipeSymmetricKey(unlock.userKey);
}
