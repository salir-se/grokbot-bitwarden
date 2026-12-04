# Bitwarden client primitives (browser key and wire-format layer)

Date: 2026-12-04. Implemented module slice. This document describes what the Bitwarden client primitives in [`packages/common/src/bitwarden/`](../../packages/common/src/bitwarden/index.ts) implement, what they deliberately refuse, and where their limits are. The primary journey and its security contract are defined in [browser-session access](browser-session-access.md); the researched login sequence this module follows is [the login and origin analysis](../analysis/bitwarden-browser-login-and-origin.md).

## What this layer is

A pure, browser-safe module set — `@salir/gbb-common/bitwarden` (also re-exported from the root and `./browser` entry points) — that gives the access page every cryptographic step of signing a person into Bitwarden and unlocking a **v1 (classic) account** inside browser memory. The module performs **no** network calls, **no** storage, and **no** DOM access. It uses WebCrypto through `globalThis.crypto` and browser base64 only, and it has no runtime dependency: an Argon2id implementation is always **injected by the caller** (the owner approved `hash-wasm`, MIT-licensed, for the page), so nothing here loads WebAssembly or requires a CSP relaxation by itself.

```mermaid
flowchart TB
  PAGE["Access page caller<br/>fetches, injects Argon2id, holds keys in memory"]
  subgraph MOD["Module: src/bitwarden"]
    PRE["prelogin parse<br/>and KDF validation"]
    KDF["master key, stretch,<br/>login credential"]
    ENC["EncString parse and<br/>MAC-then-decrypt"]
    UNL["user key and RSA<br/>private key unwrap"]
    ITEM["cipher field<br/>decryption"]
    REQ["token request body<br/>and failure classes"]
    WIPE["best-effort wiping"]
  end
  VAULT[("Bitwarden or<br/>Vaultwarden server")]
  PAGE -->|"prelogin reply"| PRE
  PAGE -->|"password + salt"| KDF
  PAGE -->|"Key, PrivateKey"| ENC
  PAGE -->|"cipher JSON"| ITEM
  PAGE -->|"status + body"| REQ
  KDF --> UNL --> WIPE
  ENC --> UNL
  PAGE <-->|"HTTPS only, outside the module"| VAULT
```

## Implemented

- **Prelogin → KDF config.** `parsePreloginReply` validates the reply of `POST {identity}/accounts/prelogin/password` (top-level fields first, nested `kdfSettings` as fallback). Values below the official clients' prelogin minimums — PBKDF2 below 5,000 iterations; Argon2id below 2 iterations, 16 MiB, or 1 lane — are refused as a possible pre-login downgrade. Values above the ranges real vaults and official clients produce (PBKDF2 above 2,000,000 iterations; Argon2id above 1,024 iterations, 1,024 MiB, or 16 lanes) are refused so a hostile reply cannot make the page run an unbounded derivation. The newer `salt` reply field is deliberately ignored, like the official clients outside their feature flag; the salt is always the trimmed, lower-cased account e-mail.
- **Key chain.** `deriveMasterKey` (WebCrypto PBKDF2-SHA256, or the injected Argon2id function with exactly the validated parameters), `stretchMasterKey` (expand-only HKDF-SHA256 with the master key as PRK, `"enc" || "mac"` — implemented as the RFC 5869 HMAC block loop because WebCrypto's HKDF always extracts first), and `deriveLoginCredential` (base64 of one-iteration PBKDF2-SHA256 over the master key with the password as salt). The credential is itself a bearer credential; callers must never log it.
- **EncString handling.** `parseEncString` validates the `"<type>.<base64 pieces>"` shape strictly. `decryptWithSymmetricKey` handles type 2 (AES-256-CBC + HMAC-SHA256 over `iv || ciphertext`) and verifies the MAC **before** any decryption attempt, with a constant-time comparison. `decryptWithRsaKey` handles types 3–6 (RSA-2048 OAEP with SHA-256 or SHA-1); the PKCS#8 private key is imported twice (once per hash), non-extractable and decrypt-only, because WebCrypto binds the OAEP hash at import. Types 5/6 carry a MAC piece whose wrapping key belongs to the wrapping ceremony, not the token response; the piece is tolerated but not verified, and RSA ciphertext integrity rests on the OAEP padding check, matching the official clients' legacy path.
- **Unlock.** `unlockFromTokenResponse` unwraps the user symmetric key (64 bytes, AES + HMAC halves) from the token response's `Key` with the stretched master key, then the RSA-2048 private key from `PrivateKey` with the user key. The stretched master key is wiped after use; returned keys are owned copies the caller must wipe (`wipeUnlock`, `wipeSymmetricKey`, `wipeBytes` — best effort, never proof of heap erasure).
- **Item decryption.** `decryptCipherFields` decrypts the name, notes, username, password, TOTP seed and URI list of a **personal** item with the user key. Empty-string and absent fields come back as null.
- **Token request and failure classes.** `buildTokenRequestBody` builds the form body with the constants defined in exactly one place: `client_id=cli` (official cli client id), `Bitwarden-Client-Name`/device identity `grokbot-bitwarden`, version `0.1.0`, device type 14, scope `api offline_access`, plus optional `twoFactorToken`/`twoFactorProvider`/`twoFactorRemember` and `newDeviceOtp` resubmission fields. `classifyTokenFailure` sorts a 400 body into: second factor required (reporting which providers), new-device verification required, SSO required, invalid credentials, other — in the same precedence the official clients use. `generateBitwardenDeviceIdentifier` mints the stable per-browser UUID from WebCrypto.

## Deliberately refused (fixed codes, fail-closed)

| Refusal | Code | Why |
| --- | --- | --- |
| EncString type 0 (AES-CBC, no MAC) | `ENC_TYPE_LEGACY_UNSUPPORTED` | Data cannot be authenticated. |
| EncString type 7 (COSE, v2 accounts) | `ENC_TYPE_COSE_UNSUPPORTED` | Version 2 accounts (created during/after November 2026) are out of scope for this version. |
| Any other EncString type (e.g. 1, 8) | `ENC_TYPE_UNSUPPORTED` | Not part of the supported wire surface. |
| Prelogin below official minimums | `KDF_PRELOGIN_DOWNGRADE` | Possible pre-login downgrade attack. |
| Argon2id required without injected function | `ARGON2ID_UNAVAILABLE` | No silent fallback to PBKDF2; nothing is invented cryptographically. |
| Second factor other than authenticator (0) or e-mail (1) | `SECOND_FACTOR_UNSUPPORTED` | Owner-approved provider limit; Duo, YubiKey, WebAuthn are refused. |
| Organization items and per-item cipher keys | `CIPHER_UNSUPPORTED` | They need the organisation or item key; refusing beats misusing the user key. |
| Malformed shapes everywhere | `ENC_STRING_INVALID`, `KEY_INVALID`, `TOKEN_REQUEST_INVALID`, … | Every error carries a fixed code and a fixed message; input values, key material, ciphertext and vault content never appear in an error message. |

The full code list lives in `BITWARDEN_ERROR_CODES` (`src/bitwarden/errors.ts`) and `BitwardenCryptoError` carries the code for page-level flow decisions.

## Limits

- **v1 accounts only.** Accounts created during/after November 2026 (XAES-GCM/COSE type 7, ML-DSA-44 signature keys) cannot sign in to their vault data with this module; they are refused with `ENC_TYPE_COSE_UNSUPPORTED`.
- **Organisation items are not decryptable yet.** Reading a shared item additionally needs the organisation key (RSA-unwrapped from the profile); that unwrap is implemented (RSA types 3–6), but the org-key plumbing and org-item decryption are not wired yet.
- **Keys live only in page memory.** No vault-unlocking material is ever persisted — no local/session storage, IndexedDB, Cache Storage, or service workers. Wiping is best effort and does not prove complete JavaScript heap erasure.
- **The module does not talk to the network.** The page (or a relay built by another workstream) performs every HTTP request; the module validates replies and produces request bodies.
- **Second factors:** authenticator app and e-mail only, as owner-approved on 2026-12-04. Recovery codes and WebAuthn ceremonies are not implemented.
- **New-device verification** is classified (`new_device_verification_required`) and the page must resend the same token request with `newDeviceOtp` and the same device identifier; the OTP itself arrives by e-mail outside this module.
- **MAC pieces of EncString types 5/6 are tolerated, not verified** (see above).

## How it is tested

- **Unit layer** (`packages/common/test/bitwarden/*.test.ts`): every primitive is checked against an independent `node:crypto` oracle — PBKDF2, expand-only HKDF, the login credential, AES-256-CBC + HMAC encryption for EncStrings, and RSA-OAEP wrapping for types 3–6. Negative coverage: corrupt MAC rejected before decryption, every unsupported EncString type, minimum-KDF downgrade refusal, maximum-KDF refusal, missing Argon2id injection, every failure classification, token-request validation, org/per-item-key refusal, wiping helpers, and a source scan proving the module imports nothing outside itself (so `hash-wasm` can never sneak in at runtime). A dedicated test asserts no secret ever appears in an error message.
- **Integration layer** (`packages/common/test/bitwarden/unlock.outcome.test.ts`, gated on `E2E_VAULTWARDEN_URL` like the rest of the pyramid): the whole sequence against a real local Vaultwarden — two-phase registration of a disposable account, prelogin, derivation, token, in-memory unlock, item creation, sync, and decryption of the item's fields — for a PBKDF2 account and for an Argon2id account that is switched through the authenticated KDF endpoint, with hash-wasm's Argon2id injected. Passwords, tokens and decrypted content are never printed.
