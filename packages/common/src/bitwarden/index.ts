/**
 * Public surface of the Bitwarden client primitives: the pure, browser-safe
 * key and wire-format layer that lets a page sign a person into Bitwarden and
 * unlock a v1 vault in transient browser memory. Nothing here touches the
 * network, storage, or the DOM; the caller performs every HTTP request and
 * injects any Argon2id implementation from the caller's own dependencies.
 */

export * from "./errors.ts";
export * from "./kdf.ts";
export * from "./enc-string.ts";
export * from "./client.ts";
export * from "./unlock.ts";
export * from "./uri-match.ts";
export * from "./wipe.ts";
