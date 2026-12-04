# Bitwarden browser login and cross-origin access analysis

Date: 2026-12-04. **Research only.** This document proves protocol and cross-origin facts from official documentation, upstream source pinned to exact commits, and a small set of harmless live measurements. No account was created, no login was attempted, no real credential was transmitted, and no application code was written. The only live calls were: `OPTIONS` CORS preflights, `POST` prelogin probes for an obviously non-existent address at the reserved `example.invalid` domain, and an unauthenticated `GET` to a wrong-path endpoint to reproduce a previous 404. Primary sources: [bitwarden/clients](https://github.com/bitwarden/clients) at `44e7e9727ca78de9ca3e9a7ecea1f187165c8ce1` (tag `cli-v2026.11.1`, released 2026-11-24), [bitwarden/server](https://github.com/bitwarden/server) at `594bc2ee25617001ac0c0420060f8fc5cc723b29` (tag `v2026.11.1`), [dani-garcia/vaultwarden](https://github.com/dani-garcia/vaultwarden) at `6ed6921cc2b0e03b4d74189574d2a5e71c512e97` (tag `1.37.5`), [bitwarden/sdk-internal](https://github.com/bitwarden/sdk-internal) at `b85d693d61c08e7a8773bc4cad5b3a1514784d7a`, and [Bitwarden Help / Security Whitepaper](https://bitwarden.com/help/bitwarden-security-white-paper/) pages retrieved 2026-12-04.

**Answer in one sentence:** the login/unlock sequence is fully documented and every step except Argon2id key derivation can run on plain WebCrypto in a browser — but Bitwarden Cloud's CORS allow-list admits only Bitwarden's own origins, so a page at `https://gbb.salir.one` cannot call the cloud API from the browser at all; direct browser access works only against a self-hosted instance whose operator points the CORS-allowed origin at our page, or through a relay/helper outside the page's origin.

---

## 1. Summary for a non-specialist

Bitwarden never sends your master password to the server. Instead, the client stretches the password with your email address into a "master key", then mixes that master key with the password one more time to produce a hash that acts as the login credential. The server can check that hash but can never decrypt your vault: the vault's actual encryption key travels inside the login response, wrapped in encryption that only the master key can open. Every vault item is encrypted on your device before upload, and sharing (organizations, emergency access) works by wrapping the shared key with each member's public RSA key.

That whole flow can be implemented in a web page with standard browser cryptography — except the newer Argon2id password-stretching step, which browsers do not offer natively and which needs a WebAssembly library. Meanwhile, Bitwarden's servers deliberately refuse cross-origin browser calls from any website except their own web vault. This is why our access page, hosted at `gbb.salir.one`, cannot talk to `api.bitwarden.com` / `identity.bitwarden.com` directly, and why the realistic paths are: our own relay (trust-wise neutral for the master password, but it adds our infrastructure to the session-token path), a self-hosted vault configured to accept our origin, or a local helper program.

One practical confusion worth killing early: Bitwarden Cloud hosts each service on its own hostname. `vault.bitwarden.com` is only the web app. The API lives at `api.bitwarden.com` and the authentication service at `identity.bitwarden.com`, and their paths do **not** start with `/identity` or `/api`. A request like `https://vault.bitwarden.com/identity/accounts/prelogin` correctly answers HTTP 404 — an earlier measurement in this project failed for exactly this reason and should be treated as superseded. The `/identity` and `/api` path prefixes only exist when a client addresses a self-hosted base URL (or a Vaultwarden instance).

## 2. Login and unlock sequence (question 1)

### 2.1 Service URLs

| Service | Bitwarden Cloud US | Bitwarden Cloud EU | Self-hosted (official server) | Vaultwarden |
| --- | --- | --- | --- | --- |
| Identity (login) | `https://identity.bitwarden.com` | `https://identity.bitwarden.eu` | `{base}/identity` | `{base}/identity` |
| API (vault data) | `https://api.bitwarden.com` | `https://api.bitwarden.eu` | `{base}/api` | `{base}/api` |
| Web vault | `https://vault.bitwarden.com` | `https://vault.bitwarden.eu` | `{base}` (or configured vault URI) | `{base}` |

Source: clients `libs/common/src/platform/services/default-environment.service.ts` (region tables; cloud regions use dedicated hostnames, self-hosted derives `getApiUrl() = base + "/api"`, `getIdentityUrl() = base + "/identity"`). Vaultwarden mounts the same handlers under `/identity` and `/api` (`src/api/identity.rs`, `src/api/core/accounts.rs`).

### 2.2 Step 1 — prelogin (fetch KDF parameters)

```
POST {identityUrl}/accounts/prelogin/password
Content-Type: application/json
{"email": "person@example.com"}
```

- Legacy alias `POST {identityUrl}/accounts/prelogin` still exists and behaves identically (server `src/Identity/Controllers/AccountsController.cs`: `[HttpPost("prelogin")]` marked obsolete, `[HttpPost("prelogin/password")]`; clients `libs/common/src/auth/password-prelogin/password-prelogin-api.service.ts` posts to `/accounts/prelogin/password` at the identity URL).
- Response (2026 shape): `{"kdf": 0, "kdfIterations": 600000, "kdfMemory": null, "kdfParallelism": null, "kdfSettings": {"kdfType": 0, "iterations": 600000, "memory": null, "parallelism": null}, "salt": "<email or per-user salt>"}`. `kdf`/`kdfType`: `0` = PBKDF2-SHA256, `1` = Argon2id (clients `libs/legacy-crypto/src/enums/kdf-type.enum.ts`). The `Salt` field is newer and only populated on the new endpoint (server `PasswordPreloginResponseModel`); current clients only trust it behind a feature flag (`PM27060_PasswordPreloginFromSdk`, `password-login.strategy.ts`), otherwise they use the lower-cased email as salt.
- For an unknown email the server returns a plausible default instead of an error, to prevent account enumeration (server: `GetKdfInformationByEmailAsync(...) ?? GetDefaultKdf(...)`). Clients defensively reject prelogin values below hard minimums (PBKDF2 iterations < 5000, Argon2id < 2 iterations / 16 MiB / 1 lane) as "possible pre-login downgrade attack" (clients `libs/legacy-crypto/src/models/kdf-config.ts`).
- No authentication, no `Origin` requirement, and no `Origin`-dependent behavior beyond CORS for browsers. This call is safe to make server-side.

### 2.3 Step 2 — token request (authentication)

```
POST {identityUrl}/connect/token
Content-Type: application/x-www-form-urlencoded; charset=utf-8
Accept: application/json
Device-Type: {int, see below}

grant_type=password
username={email}
password={master password hash, base64 — see 3.2}
scope=api offline_access
client_id={web|browser|desktop|cli}
deviceType={int}
deviceIdentifier={stable per-client UUID}
deviceName={human-readable device name}
```

Conditional fields, all from clients `libs/common/src/auth/models/request/identity-token/*.ts` and `libs/common/src/platform/services/api.service.ts` (`postIdentityToken`):

- `twoFactorToken`, `twoFactorProvider` (int), `twoFactorRemember` (`"1"`/`"0"` — remember-me), present only when resubmitting after a two-factor challenge.
- `newDeviceOtp`, present when resubmitting after new-device verification (§4).
- `authRequest`, for passwordless "log in with device" flows (not relevant to a master-password page).

`client_id` values are the official client types only (`libs/client-type/src/index.ts`: `web`, `browser`, `desktop`, `cli`; `mobile`/`connector` commented out). `Device-Type` is an integer from the clients `DeviceType` enum (0 Android … 27 DuckDuckGoExtension). **There is no `client_id` for third-party web apps**; a custom page would have to impersonate one of the official client types, which is honest to state as such rather than to paper over.

Success (HTTP 200, JSON) — server `BaseRequestValidator.cs` and clients `identity-token.response.ts`:

- `access_token` (JWT, `token_type` `Bearer`), `expires_in` (3600), `refresh_token`, `scope`.
- `Key` — the user symmetric key, encrypted with the master key (EncString, §3.3). Deprecated in favor of `UserDecryptionOptions.MasterPasswordUnlock.MasterKeyEncryptedUserKey` but still sent.
- `PrivateKey` — the user's RSA private key, encrypted with the user symmetric key (EncString).
- `AccountKeys` (newer envelope containing the above).
- `Kdf`, `KdfIterations`, `KdfMemory`, `KdfParallelism` — authoritative KDF parameters.
- `ForcePasswordReset`, `MasterPasswordPolicy`, `UserDecryptionOptions` (hasMasterPassword, keyConnector, masterPassword unlock data).

Failure shapes the client distinguishes (all HTTP 400):

- Body contains `TwoFactorProviders2` (non-empty) plus `TwoFactorProviders` and `SsoEmail2faSessionToken` → two-factor required (§4.1).
- `ErrorModel.Message == "new device verification required"` → new-device verification required (§4.2).
- `SsoOrganizationIdentifier` present → the account must sign in via SSO.

### 2.4 Step 3 — unlock (unwrap the vault keys, client-side only)

With the token response in hand, the client (clients `libs/legacy-crypto/src/services/legacy-compat-key.service.ts`, `default-key-generation.service.ts`, `libs/key-management/src/key.service.ts`):

1. Stretches the master key: `stretched = HKDF-expand-SHA256(masterKey[0..32], "enc", 32) || HKDF-expand-SHA256(masterKey[0..32], "mac", 32)` → 64 bytes (first 32 = AES key, last 32 = HMAC key).
2. Decrypts `Key` (EncString type `2`) with the stretched key → **user symmetric key** (64-byte AES-256-CBC + HMAC-SHA256 key; type `7`/COSE for v2 accounts, §3.3).
3. Decrypts `PrivateKey` (EncString type `2`) with the user key → RSA-2048 private key (PKCS#8 DER). Public key is derived from it, not stored separately.
4. Subsequent unlock-without-server (vault timeout) uses the same unwrapping with a locally remembered master key; the SDK-based unlock path wraps the same data (`SdkUnlockData`, `key.service.ts`).

### 2.5 Step 4 — sync (fetch the encrypted vault)

```
GET {apiUrl}/sync[?excludeDomains=true]
Authorization: Bearer {access_token}
Device-Type: {int}
Bitwarden-Client-Name: {web|browser|cli|...}
Bitwarden-Client-Version: {semver}
```

- Cloud path is `/sync` (server `src/Api/Vault/Controllers/SyncController.cs`, `[Route("sync")]` + `[HttpGet("")]`); self-hosted/Vaultwarden serve it at `{base}/api/sync`. `excludeDomains=true` is used by autofill-capable clients.
- `Bitwarden-Client-Name`, `Bitwarden-Client-Version` (and optional `Bitwarden-Package-Type`) are set by `applyPlatformHeaders` in clients `api.service.ts` on authenticated API calls.
- Response (`sync.response.ts`): `Profile` (user id, email, organizations with each `key` — the org key encrypted to this user), `Folders`, `Collections`, `Ciphers` (every vault item, fully EncString-encrypted, including `organizationId`, `key` per-item overrides), `Organizations`, `Policies`, `Sends`, `Domains`, `unofficialApi` flags. Item decryption: `cipher.key` (if present) is unwrapped with the user or org key, and the result decrypts the item's fields; otherwise the user/org key decrypts directly. All server-side, zero plaintext.

### 2.6 Tokens afterwards

Access tokens expire (3600 s) and are refreshed by resending the same grant or using `refresh_token` with `grant_type=refresh_token`; the clients keep a refresh-token flow (`refreshIdentityToken` → `/connect/token`). A vault session therefore = access token + refresh token + decrypted user key in memory. Locking = dropping the user key from memory.

## 3. Keys and EncString (question 2)

### 3.1 KDF parameters (today)

| | PBKDF2-SHA256 | Argon2id |
| --- | --- | --- |
| Prelogin field names | `Kdf`=0, `KdfIterations` (new: `KdfSettings.Iterations`) | `Kdf`=1, plus `KdfMemory` (MiB), `KdfParallelism` |
| Default (v1 accounts, before Nov 2026) | 600,000 iterations ([KDF help](https://bitwarden.com/help/kdf-algorithms/)) | optional, ranges below |
| Default (v2 accounts, created during/after Nov 2026) | — | 6 iterations, 32 MiB, 4 lanes ([Security Whitepaper](https://bitwarden.com/help/bitwarden-security-white-paper/)) |
| Client-accepted ranges when changing | 600,000–2,000,000 | 2–10 iterations, 16–1024 MiB, 1–16 lanes (clients `kdf-config.ts`) |
| Prelogin minimum accepted | 5000 iterations | 2 iterations, 16 MiB, 1 lane |
| Salt | lower-cased account email (`salt.trim().toLowerCase()`; `makeMasterKey`) | same |
| Browser capability | WebCrypto `deriveBits` | **not available** — needs WebAssembly |

Both settings "exceed OWASP recommendations" per the whitepaper. Changing KDF re-encrypts the protected symmetric key and updates the auth hash but does **not** rotate the user key (no vault re-encryption).

### 3.2 Derivation chain (v1 account, master password login)

From clients code at the pinned commit (`legacy-compat-key.service.ts`, `default-key-generation.service.ts`, `web-crypto-function.service.ts`) — with one honest note: since 2025/2026 the official clients delegate the raw KDF computation to the Rust SDK compiled to WebAssembly (`PureCrypto.derive_kdf_material`), but the inputs/outputs below are the stable wire-compatible contract:

1. **Master key** (32 bytes):
   - PBKDF2: `PBKDF2-SHA256(password_bytes, salt = lowercased email, iterations)` → 32 bytes.
   - Argon2id: `Argon2id(password_bytes, salt = lowercased email, iterations, memory MiB, parallelism)` → 32 bytes.
2. **Master password hash** (what is sent as the token `password` field): `base64(PBKDF2-SHA256(masterKey, password, 1 iteration))`. The whitepaper describes it as "PBKDF2-SHA256 with a payload of the Master Key and a salt of the master password"; the current client code pins exactly 1 iteration (`hashMasterKey`, `legacy-compat-key.service.ts`). The [KDF help page](https://bitwarden.com/help/kdf-algorithms/) separately says "the master password hash has a total default of 700,000 iterations" (600,000 + 100,000) — that accounting does not match the current client code path and is listed under §8 Not verified. Either way, **the value sent to the server is itself a bearer credential**: whoever captures it can authenticate as the user (obtain tokens, read encrypted vault data) without knowing the master password — but cannot decrypt the vault, because decryption needs the master key itself, which is never transmitted.
3. **Stretched master key** (64 bytes) — used only for unwrapping the user key: `HKDF-expand-SHA256(masterKey, "enc", 32) || HKDF-expand-SHA256(masterKey, "mac", 32)`.
4. **User symmetric key** (64 bytes: 32 enc + 32 mac) — decrypted from `Key` with the stretched master key; generated client-side at registration (`PureCrypto.make_aes256_cbc_hmac_key()`).
5. **RSA private key** — decrypted from `PrivateKey` with the user key; **public key** derived from it. Used to unwrap org/provider keys sent to this user.

### 3.3 EncString wire format

From clients `libs/legacy-crypto/src/enums/encryption-type.enum.ts` and `models/enc-string.ts` — `"<typeNumber>.<pieces joined by "|">"`:

| Type | Name | Layout |
| --- | --- | --- |
| `0` | AesCbc256_B64 (legacy, no MAC) | `0.iv\|data` |
| `2` | AesCbc256_HmacSha256_B64 (the workhorse) | `2.iv\|data\|mac` |
| `3` | Rsa2048_OaepSha256_B64 | `3.data` |
| `4` | Rsa2048_OaepSha1_B64 | `4.data` |
| `5` | Rsa2048_OaepSha256_HmacSha256_B64 | `5.data\|mac` |
| `6` | Rsa2048_OaepSha1_HmacSha256_B64 | `6.data\|mac` |
| `7` | CoseEncrypt0 (v2 accounts; COSE envelope) | `7.data` |

For type `2`, encryption is AES-256-CBC with a random 16-byte IV; the MAC is HMAC-SHA256 over `iv || ciphertext` with the key's second 32 bytes (encrypt-then-MAC; decrypt-side verifies the MAC before decrypting). All pieces are base64. **Important version change:** per the whitepaper, accounts created during/after November 2026 ("version 2") encrypt vault data with XAES-GCM (COSE-encoded, type `7`) and additionally hold an ML-DSA-44 post-quantum signature key pair alongside RSA; organization data remains AES-256-CBC-HMAC. A browser client that supports only types `2`/`3`/`4` still reads v1 accounts fully; v2 item decryption needs COSE/CBOR parsing plus the XAES-GCM composition, both implementable in software but with no WebCrypto shortcut.

### 3.4 RSA vs EC, organization and collection keys

- User asymmetric keys are **RSA-2048 OAEP** (SHA-1 variants are the classic default for user-key wrapping, SHA-256 variants exist; both appear in the wire format). There are **no elliptic-curve user key pairs**; the only "new" asymmetric material is ML-DSA-44 (signatures only) in v2 accounts. Official statement: "Bitwarden uses the RSA cryptosystem with OAEP" and post-quantum work is underway to replace RSA ([encryption help](https://bitwarden.com/help/what-encryption-is-used/)).
- **Organization key**: random 64-byte AES-256-CBC-HMAC symmetric key created at org creation; wrapped with RSA-OAEP separately for every member's public key (`makeOrgKey`, `legacy-compat-key.service.ts`; whitepaper "Protected Organization Symmetric Key", one per member, all decrypting to the same key). Delivered to each member via `Profile.Organizations[].key` in the token/profile/sync responses; unwrapped with the member's RSA private key. Provider keys are handled the same way (`providerKeysHelper$`).
- **Collections have no keys.** A collection is metadata (org id, name EncString, groups/users with access); ciphers are encrypted with the **organization key**, and collection membership controls access. Reading one org login therefore needs: user key → RSA private key → org key → cipher.

### 3.5 What WebCrypto can and cannot do

| Protocol step | WebCrypto in a browser | Notes |
| --- | --- | --- |
| PBKDF2-SHA256 (master key) | ✅ | `subtle.deriveBits`; official clients do exactly this (`web-crypto-function.service.ts`) |
| Argon2id (v2 default KDF) | ❌ | Not in WebCrypto. Requires WASM (§5.2) or the GPL-dual-licensed Bitwarden SDK (§5.1) |
| HKDF / HKDF-expand SHA-256 (stretching) | ✅ | `HKDF` is a standard `subtle` algorithm; `hkdfExpand` is implemented as an HMAC loop on top of `HMAC` |
| SHA-256 / HMAC-SHA256 | ✅ | |
| AES-256-CBC + HMAC-SHA256 (EncString type 2) | ✅ | Two separate `subtle` ops (encrypt + verify-then-decrypt); the MAC must be verified before decrypting, as the official `encrypt.service` does |
| AES-256-GCM | ✅ | Needed to build XAES-GCM (v2) from primitives |
| RSA-2048 OAEP (SHA-1 and SHA-256) encrypt/decrypt, key import/generation | ✅ | `subtle.importKey('pkcs8'/'spki')`, `RSA-OAEP`; official clients now route RSA through the Rust SDK, but WebCrypto covers the same operations |
| COSE/CBOR (EncString type 7, v2 accounts) | ❌ (not crypto; JS library work) | CBOR encode/decode is plain software, not WebCrypto; no browser built-in |
| ML-DSA-44 signature keys (v2 accounts) | ❌ today | Not part of stable WebCrypto; would need WASM. Not required for reading an approved login (signature keys sign, they don't decrypt) |
| MD5 (importers only) | ❌ | Not needed for login/unlock/sync |
| CSP impact of the above | — | Pure WebCrypto needs **no** CSP relaxation; WASM needs `script-src 'wasm-unsafe-eval'` (§5.2) |

Bottom line: a from-scratch browser client for **v1** accounts (the majority of accounts today, default until November 2026) is possible with pure WebCrypto. Supporting **v2** accounts additionally requires Argon2id WASM, a COSE/CBOR codec, and an XAES-GCM composition; signing/verifying with ML-DSA is out of scope for reading a login.

## 4. Second factors and new-device verification (question 3)

### 4.1 Two-step login providers

Provider identifiers (`libs/common/src/auth/enums/two-factor-provider-type.ts`, mirrored server-side): `0` Authenticator (TOTP), `1` Email, `2` Duo, `3` YubiKey, `5` Remember (server-internal flag for remembered sessions), `6` OrganizationDuo (org-enforced Duo), `7` WebAuthn (FIDO2 keys), `8` RecoveryCode. U2F (`4`) is deprecated in favor of WebAuthn.

Continuation after a `TwoFactorProviders2` 400 response:

1. The client renders the offered providers; provider-specific data arrives in `TwoFactorProviders2` (e.g., email target hint, WebAuthn assertion options to feed `navigator.credentials.get()`).
2. The user's answer is submitted by **resending the identical token request** with `twoFactorToken=<code>`, `twoFactorProvider=<id>`, `twoFactorRemember="1"|"0"` (clients `TokenRequest.toIdentityToken`). No intermediate session is created — the server only issues tokens after the full grant validates.
3. A recovery code is used as `twoFactorToken` with the recovery provider type.
4. On success the response is the normal token response (§2.3).

This is straightforward to implement for Authenticator and Email; WebAuthn means driving `navigator.credentials` in the page; Duo/YubiKey add their own ceremonies. An account that lost its second factor can only proceed with the recovery code — the page must present that honestly.

### 4.2 New device verification (accounts without two-step login)

Server-side, unknown devices are challenged when the master-password grant is used (server `DeviceValidator.cs`, gated by `globalSettings.EnableNewDeviceVerification`):

1. Client sends the normal token request with a `deviceIdentifier` (a UUID the client generates and keeps stable).
2. If no known device matches that identifier and no 2FA is pending, the server answers HTTP 400 with `ErrorModel.Message == "new device verification required"` **and emails a one-time code scoped to that device identifier** (`SendNewDeviceVerificationEmailAsync`).
3. The client shows the OTP entry (`logInNewDeviceVerification` in `password-login.strategy.ts`) and resends the token request with `newDeviceOtp=<code>` and the **same** `deviceIdentifier`.
4. The validator matches the OTP against the device identifier, then persists the device and proceeds; a separate "new device logged in" notification email follows (unless `DisableEmailNewDevice`).

Client-side consequences for our page: the flow needs e-mail access by the owner, a stable `deviceIdentifier` per browser profile, and tolerance for the challenge appearing on first login and after identifier loss. It is independent of two-step login (a remembered 2FA session and device verification can each fire). SSO-required accounts respond with a different 400 and cannot log in with a master password at all.

## 5. Cross-origin policy and measurements (question 4)

### 5.1 What the server code enforces

Official server (`v2026.11.1`):

- `src/Libraries/GlobalSettingsBridge/ConfigureCorsOptions.cs` registers the default policy: `SetIsOriginAllowed(origin == globalSettings.BaseServiceUri.Vault || origin == "file://" || origin == "bw-desktop-file://bundle" || (!selfHosted && origin == "https://bitwarden.com"))`, with `AllowAnyMethod().AllowAnyHeader().AllowCredentials()`.
- Both `src/Identity/Startup.cs` and `src/Api/Startup.cs` apply `CoreHelpers.IsCorsOriginAllowed` (`src/Core/Utilities/CoreHelpers.cs`), which is the identical allow-list, commented "Web vault / Safari extension origin / Desktop application custom file protocol / Product website".

Vaultwarden (`1.37.5`) implements the same idea in `src/util.rs` (`Cors` fairing): `Access-Control-Allow-Origin` is emitted **only** when the request `Origin` equals `CONFIG.domain_origin()` (the `DOMAIN_ORIGIN` setting, defaulting to the origin of `DOMAIN`), `file://`, `bw-desktop-file://bundle`, or — if SSO is enabled — the SSO authority. Preflight `OPTIONS` always gets a 200 with `Access-Control-Allow-Methods`/`-Headers` echoed, but the allow-origin header is still origin-gated. There is exactly **one** allowed web origin; there is no multi-origin or wildcard option.

### 5.2 Live measurements (2026-12-04, `curl` via HTTP/2; commands shown as run)

| # | Target | `Origin` sent | Observed |
| --- | --- | --- | --- |
| 1 | `OPTIONS https://identity.bitwarden.com/identity/connect/token` | `https://gbb.salir.one` | `HTTP/2 204`, **no** `access-control-*` headers |
| 2 | `OPTIONS https://identity.bitwarden.eu/identity/connect/token` | `https://gbb.salir.one` | `HTTP/2 204`, **no** `access-control-*` headers |
| 3 | `OPTIONS https://identity.bitwarden.com/connect/token` (correct root path) | `https://gbb.salir.one` | `HTTP/2 204`, **no** `access-control-*` headers |
| 4 | `OPTIONS https://identity.bitwarden.com/connect/token` | `https://vault.bitwarden.com` (control) | `204` + `access-control-allow-origin: https://vault.bitwarden.com`, `access-control-allow-credentials: true`, `access-control-allow-methods: POST`, `access-control-allow-headers: content-type`, `vary: Origin` |
| 5 | `OPTIONS https://identity.bitwarden.eu/connect/token` | `https://vault.bitwarden.eu` (control) | `204` + same shape, origin `https://vault.bitwarden.eu` |
| 6 | `OPTIONS https://api.bitwarden.com/sync` | `https://gbb.salir.one` | `204`, **no** CORS headers |
| 7 | `OPTIONS https://api.bitwarden.com/sync` | `https://vault.bitwarden.com` (control) | `204` + ACAO `https://vault.bitwarden.com`, credentials, methods `GET` |
| 8 | `POST https://identity.bitwarden.com/accounts/prelogin/password` body `{"email":"vault-unknown-9f3c1@example.invalid"}`, no Origin | none | `200`, `{"kdf":0,"kdfIterations":5000,...,"kdfSettings":{"kdfType":0,"iterations":5000},"salt":"vault-unknown-9f3c1@example.invalid"}`; headers include a **static** `access-control-allow-origin: https://vault.bitwarden.com` even without a matching request Origin (also observed with `Origin: https://example.com` and with no Origin at all) |
| 9 | Same POST with `Origin: https://gbb.salir.one` | gbb.salir.one | `200`; static ACAO `https://vault.bitwarden.com` — **mismatched** with the request origin, which every browser rejects |
| 10 | `POST https://identity.bitwarden.eu/accounts/prelogin/password`, same body, `Origin: https://gbb.salir.one` | gbb.salir.one | `200`, `kdfIterations: 600000`; **no** CORS headers at all |
| 11 | `POST https://identity.bitwarden.com/accounts/prelogin` (legacy), no Origin | none | `200`, `{"kdf":0,"kdfIterations":600000,"kdfMemory":null,"kdfParallelism":null}` |
| 12 | `OPTIONS https://vault.bitwarden.com/identity/connect/token`, `GET https://vault.bitwarden.com/connect/token` | gbb.salir.one | `204` (bare) / `HTTP 404` — reproduces the earlier project measurement: `vault.bitwarden.com` is the web app host and has no API routes |

Representative commands (all with `-X OPTIONS`/`-X POST`, `--max-time 20`; POST used the harmless `example.invalid` address):

```sh
curl -sS -o /dev/null -D - -X OPTIONS 'https://identity.bitwarden.com/connect/token' \
  -H 'Origin: https://gbb.salir.one' \
  -H 'Access-Control-Request-Method: POST' \
  -H 'Access-Control-Request-Headers: content-type'

curl -sS -X POST 'https://identity.bitwarden.eu/accounts/prelogin/password' \
  -H 'Content-Type: application/json' -H 'Origin: https://gbb.salir.one' \
  --data '{"email":"vault-unknown-9f3c1@example.invalid"}'
```

### 5.3 Reading the results

- For `https://gbb.salir.one` the browser preflight gets no `Access-Control-Allow-Origin`, so `fetch` to any cloud vault endpoint fails before the real request is sent. Even where a stray header appears (measurement 8/9, a static `vault.bitwarden.com` value), the browser requires an exact origin match — with `allow-credentials` in play a mismatch is a hard block. **Bitwarden Cloud US and EU both reject our origin, deterministically, at the CORS layer.** This matches the source allow-list exactly.
- The US "static ACAO on non-preflight responses" quirk does not come from the public policy code shown above (which is origin-evaluating); its injection point (cloud edge/gateway layer) is not visible in the open-source repos — see §8.
- The earlier project measurement's 404 was a wrong-host artifact (measurement 12), not evidence about CORS.
- **What a self-hosted operator can configure:** official server — the CORS origin is `globalSettings.baseServiceUri.vault`; pointing that at the page's origin makes browser calls pass (this URI also names the web vault, so the operator should understand the coupling; there is no separate CORS knob). Vaultwarden — set `DOMAIN`/`DOMAIN_ORIGIN` (`src/config.rs` exposes `domain_origin`, "Domain URL origin"); one origin only, so if the operator also uses that instance's hosted web vault from a different origin, the two uses conflict and only one origin can be allowed at a time. Self-hosting therefore makes browser-direct access possible **by explicit operator choice** — an honest trust signal, because the operator opts in knowingly.

## 6. SDKs, Argon2 candidates and CSP (question 5)

### 6.1 Bitwarden's own SDKs

| Artifact | Licence | Usable here? |
| --- | --- | --- |
| [`bitwarden/sdk-internal`](https://github.com/bitwarden/sdk-internal) (Rust; WASM bindings power the official clients' crypto incl. Argon2id) | `GPL-3.0 OR Bitwarden SDK License v2.0` (dual, at `b85d693d`); README warns verbatim: "The password manager SDK is not intended for public use and is not supported by Bitwarden at this stage… will change without warning" | **No** — not permissive, explicitly unstable |
| [`bitwarden/sdk-sm`](https://github.com/bitwarden/sdk-sm) (Secrets Manager SDK) | Separate supported product for Secrets, not vault items | Wrong API surface for this journey |
| [`bitwarden/clients`](https://github.com/bitwarden/clients) TypeScript | `GPL-3.0 OR Bitwarden License v1.0` (`LICENSE.txt`) | Facts may be learned from it (this document), but **code must not be copied** into this Apache-2.0 repository |
| Officially supported "Password Manager client SDK" for third parties | does not exist publicly | Matches the design note's SDK caution |

### 6.2 Argon2id candidates for browsers

| Library | Licence | Size (measured from npm tarball) | CSP | Notes |
| --- | --- | --- | --- | --- |
| [`hash-wasm@4.13.0`](https://www.npmjs.com/package/hash-wasm) | MIT ✅ | full tarball 541 KB; Argon2 module `dist/argon2.umd.min.js` ≈ 30 KB minified (WASM embedded as base64) | needs `script-src 'wasm-unsafe-eval'` | widely used (~13.7 M monthly downloads); no native deps |
| [`argon2-browser@1.18.0`](https://www.npmjs.com/package/argon2-browser) | MIT ✅ | tarball 45 KB; `argon2.wasm` 25.7 KB / `argon2-simd.wasm` 26.2 KB, bundled JS 45.9 KB | needs `script-src 'wasm-unsafe-eval'` | emscripten build; SIMD variant for faster hashing |

CSP: any `WebAssembly.compile/Module` from JavaScript bytes is blocked unless the page's `Content-Security-Policy` includes `'wasm-unsafe-eval'` in `script-src` ([MDN, script-src](https://developer.mozilla.org/en-US/docs/Web/HTTP/Headers/Content-Security-Policy/script-src)). This is a real, narrow relaxation the page would need for Argon2id — everything else (PBKDF2, HKDF, AES, HMAC, RSA) stays pure WebCrypto with no CSP change. On a Cloudflare Worker, WASM is a first-class runtime feature with no browser CSP involved ([Workers WebAssembly docs](https://developers.cloudflare.com/workers/runtime-apis/webassembly/)) — so Argon2id could also run at the edge if a relay approach is chosen, keeping the page's CSP strict. Both candidate libraries satisfy the repository's permissive-only rule (MIT; BSD/ISC/Apache-2.0 also allowed).

## 7. Options for the page if the cloud rejects our origin (question 6)

**Fact framing first:** whoever serves the page's JavaScript already receives the master password — the owner types it into that page, so the page host is already fully trusted with it. Adding a relay run by the same operator does **not** change who is trusted with the master password. What a relay **does** change: the vault session tokens (access/refresh) and the authentication hash flow through relay infrastructure, so that operator gains (a) the ability to authenticate as the owner to Bitwarden for the session's lifetime — including reading all *ciphertext* and metadata the token can reach — and (b) a vantage point for ciphertext and timing, though still not vault decryption, because the master key and user key never leave the page. The auth hash must be protected in transit (TLS) and never logged; a relay that logs bodies would capture it.

| Option | What it is | Security consequences (honest) | Verdict |
| --- | --- | --- | --- |
| **A. Ask Bitwarden to allow-list the origin** | Request an origin exception or a supported third-party web-client program | None — no new trust. But the allow-list is code, not configuration; there is no public mechanism today, and timelines are outside our control | Right long-term ask; useless as the current plan |
| **B. Narrow relay in our Cloudflare Worker** | The page calls our Worker (same origin, no CORS problem); the Worker forwards a **fixed** set of paths to `identity`/`api` upstreams, server-side | Page host trust unchanged for the master password (they already have it). New exposures: session tokens pass through our infrastructure (impersonation risk if leaked — server access + ciphertext, **not** decryption); auth hash transits the relay (bearer credential — must never be logged); availability and latency now depend on the relay; the relay must be allow-listed by path and method, never a general proxy. Note this repo's guardrail: the design note says do not add an arbitrary HTTP proxy — a narrowly scoped relay is a deviation that must be documented as an explicit, reviewed exception with its own tests, not a generic fetch shim | Only browser-direct-to-cloud path that works today; acceptable **only** with the narrowest scoping plus explicit documentation |
| **C. Local helper (the design's CLI option)** | Vault client runs on the owner's device; the page coordinates | Master password and vault keys never touch our servers at all; no cross-origin problem exists for a native process; tokens stay on the owner's device. Cost: installation and a change to the default journey (page alone can't unlock) | Cleanest trust model; already the designed alternative for persistent use |
| **D. Self-hosted/Vaultwarden targets only** | For owners whose vault is self-hosted: operator sets `baseServiceUri:vault` (official) or `DOMAIN`/`DOMAIN_ORIGIN` (Vaultwarden) to `https://gbb.salir.one`; page talks directly, no relay | Owner opts in knowingly — arguably the strongest consent signal. No relay; tokens go browser↔vault directly. Constraints: one allowed origin per instance (conflicts if they also use that instance's hosted web vault from another origin); does nothing for cloud accounts | Required capability for the self-hosted/Vaultwarden track (A-4/A-9 scope); recommend proving this path first |
| **E. Hybrid** | Relay for cloud accounts (B), direct for configured self-hosted (D), CLI for persistent availability (C) | Sum of the above; each path must be separately qualified | Matches the product's multi-target requirements |

**Recommendation:** prove **D** (self-hosted/Vaultwarden direct, one config line) first because it needs no infrastructure change on our side and gives a clean trust story; implement **B** only if cloud accounts must work from the page, with a path/method allow-list, token-only forwarding, no body logging, and an explicit deviation record; keep **C** as the persistent option it already is; and file **A** in parallel so a supported path may eventually exist. If B is adopted, the page CSP stays strict except for `'wasm-unsafe-eval'` if Argon2id must run in-page — or compute Argon2id in the Worker and keep the page CSP untouched, at the cost of the password transiting the Worker call (which the trust framing above already accepts).

## 8. Not verified

- No request was made from inside a real browser at `gbb.salir.one` (the page does not exist yet); all measurements are `curl`-level. The conclusion rests on the CORS allow-list in source plus preflight behavior, which browsers implement strictly.
- Provenance of the US-only **static** `access-control-allow-origin: https://vault.bitwarden.com` on non-preflight POSTs (measurements 8–9): not locatable in the open-source policy code; likely a cloud edge/gateway behavior. It does not change the outcome (mismatched origin is rejected by browsers) but its injection point is unverified.
- The [KDF help page](https://bitwarden.com/help/kdf-algorithms/) claim that the master password hash totals 700,000 default iterations does not reconcile with the pinned client code (`hashMasterKey` = PBKDF2, 1 iteration over the master key). Older clients used 2 iterations and servers may re-hash locally; the discrepancy is unresolved here.
- US new-endpoint prelogin returned 5,000 iterations for the unknown-address probe while EU and the US legacy endpoint returned 600,000; whether 5,000 is a deliberate anti-enumeration minimum or a transient configuration was not determined. Clients tolerate ≥ 5,000 (their documented prelogin minimum) either way.
- v2 account mechanics (November 2026+): XAES-GCM/COSE `EncString` type `7` layout, `AccountKeys` envelope details, and ML-DSA-44 handling are documented at whitepaper level only; no fixture was decrypted. WebCrypto ML-DSA availability across browsers was not checked.
- Live token/sync responses were never observed (no login attempted); request/response shapes come from client and server code at the pinned commits.
- Vaultwarden CORS was read from source at `1.37.5`, not measured against a live instance.
- Whether Bitwarden would grant an origin exception or third-party web-client status (option A): no public policy or program was found; nothing suggests one exists today.
- Second-factor wire details for Duo/YubiKey/WebAuthn were taken from code and enums; no challenge was exercised.

## 9. References

Upstream source (all file references are at the pinned commits listed in the header):

- Clients: `default-environment.service.ts`, `password-prelogin*` in `libs/common/src/auth/password-prelogin/`, `identity-token/password-token.request.ts`, `identity-token/token.request.ts`, `identity-token.response.ts`, `identity-two-factor.response.ts`, `identity-device-verification.response.ts`, `two-factor-provider-type.ts`, `api.service.ts`, `password-login.strategy.ts`, `legacy-crypto` (`web-crypto-function.service.ts`, `default-key-generation.service.ts`, `legacy-compat-key.service.ts`, `enc-string.ts`, `encryption-type.enum.ts`, `kdf-config.ts`, `kdf-type.enum.ts`), `key.service.ts`, `client-type`. Repository: https://github.com/bitwarden/clients
- Server: `src/Identity/Controllers/AccountsController.cs`, `src/Identity/Models/{Request,Response}/Accounts/PasswordPrelogin*.cs`, `src/Identity/IdentityServer/RequestValidators/{BaseRequestValidator,ResourceOwnerPasswordValidator,DeviceValidator}.cs`, `src/Libraries/GlobalSettingsBridge/ConfigureCorsOptions.cs`, `src/Identity/IdentityServer/VaultCorsPolicyService.cs`, `src/Core/Utilities/CoreHelpers.cs` (`IsCorsOriginAllowed`), `src/Api/Startup.cs`, `src/Api/Vault/Controllers/SyncController.cs`. Repository: https://github.com/bitwarden/server
- Vaultwarden: `src/util.rs` (`Cors`), `src/config.rs` (`domain_origin`), `src/api/identity.rs`, `src/api/core/accounts.rs`, `.env.template`. Repository: https://github.com/dani-garcia/vaultwarden
- SDK licensing: https://github.com/bitwarden/sdk-internal (README warning; LICENSE at `b85d693d`)

Official documentation (retrieved 2026-12-04):

- [Encryption Key Derivation (KDF algorithms)](https://bitwarden.com/help/kdf-algorithms/)
- [Encryption Protocols](https://bitwarden.com/help/what-encryption-is-used/)
- [Bitwarden Security White Paper](https://bitwarden.com/help/bitwarden-security-white-paper/)
- [WebCrypto script-src / 'wasm-unsafe-eval'](https://developer.mozilla.org/en-US/docs/Web/HTTP/Headers/Content-Security-Policy/script-src)
- [Cloudflare Workers WebAssembly](https://developers.cloudflare.com/workers/runtime-apis/webassembly/)
- npm metadata for [hash-wasm](https://www.npmjs.com/package/hash-wasm) and [argon2-browser](https://www.npmjs.com/package/argon2-browser)
