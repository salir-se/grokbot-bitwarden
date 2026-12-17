# `@salir/gbb-common`

Shared domain primitives, typed metadata storage, and vetted security controls for every package in the `grokbot-bitwarden` monorepo ([Security Principle #1](../../docs/architecture/security-principles.md)).

## Responsibilities

1. **Opaque Prefixed Identifiers (`src/ids.ts`)**: Generates and validates Crockford Base32 ULIDs (`bwc_` connection, `bwr_` request, `bwg_` grant, `bwi_` item reference per `ADR-014`, `bwa_` audit event) per [`06-tool-contracts.md` §6.9](../../docs/spec/06-tool-contracts.md). Never exposes Bitwarden `credentialId` handles (`SEC-1`).
2. **Canonical Error & Action Contracts (`src/errors.ts`)**: Single source of truth for `ERROR_CODES`, `NEXT_ACTIONS`, and `KeychainError` (`06-tool-contracts.md` §6.0).
3. **Non-Serializable Secret Buffers (`src/secret.ts`)**: `SecretBytes` wraps `Uint8Array` with `[REDACTED]` `toString()`/`toJSON()` and explicit `.zeroize()` wiping (`INV-3`, `ADR-010`).
4. **Leaked-Token Redaction (`src/redaction.ts`)**: Deterministic detectors for 129-char `PskToken`, 11-char `RendezvousCode` (when connect card is active), and 88-char `BW_SESSION` Base64 keys (`SEC-5`, `G-07`, `T-SEC-03`).
5. **HTTPS Origin & eTLD+1 Guard (`src/origin.ts`)**: Normalizes strict `https://` origins, rejects non-HTTPS schemes, embedded userinfo, IPv4/IPv6 literals, localhost, and malformed URLs (`SEC-6`, `E-18`), and matches eTLD+1 registrable domains including multi-part public suffixes (`SEC-7`).
6. **RFC 6238 TOTP Engine (`src/totp.ts`)**: Classifies raw Base32 seeds and `otpauth://totp/...` URIs into `SecretBytes` without leaking seeds in errors/logs, and generates 6- or 8-digit TOTP codes using built-in Web Crypto HMAC-SHA1/256/512 (`G-03`, `SEC-1`).
7. **Tool Input Validators & Discovery Sanitizer (`src/validators.ts`)**: Zero-dependency runtime validators synced to [`schemas/*.schema.json`](../../schemas/README.md) (`SearchBitwardenItems`, `RequestBitwardenLogins`, `FillCredential`) plus `sanitizeDiscoveryItemName` (`NV-03`, `ADR-014`, `SEC-20`).
8. **SQLite / Cloudflare D1 Repository**: The [repository module](src/repository/README.md) provides the canonical Drizzle schema, owner-bound metadata reads, CAS key/state writes, atomic outbox/revocation changes, independent restore fencing and bounded retention. Bun-only adapters are separate package subpaths; root helper imports do not load Drizzle or `bun:sqlite`.
9. **Pinned Protocol v0 Codec (`src/cbor.ts`, `src/noise.ts`, `src/protocol.ts`)**: Classical `Noise_NNpsk2_25519_ChaChaPoly_SHA256` handshake, custom XChaCha20-Poly1305 transport, bounded deterministic CBOR, Ed25519 relay authentication and encrypted application JSON envelopes. Uses exact MIT-licensed `@noble/*` dependencies. See [wire details and verification limits](../../docs/architecture/protocol-v0-codec.md), including source pin, COSE quirks and owned-secret lifecycle.
10. **Private fill metadata (`src/fill.ts`)**: Strict prepared-operation, independent permit and cleanup/receipt shapes, canonical intent digests and exact public success projection. Parse helpers do not verify signatures or authorize input; authority/receiver/Broker perform those checks. No credential values or DOM selectors belong to this contract.
11. **SEC-1 Structured Telemetry & OTLP Formatter (`src/telemetry.ts`, subpath `@salir/gbb-common/telemetry`)**: Strictly allowlists non-secret metadata fields (`event`, `service`, `timestamp`, `gen_ai.conversation.id`, `gen_ai.tool.call.id`, `connection_id`, `entry_id`, `request_id`, `outcome`, `error_code`, `latency_ms`, `drop_reason`), strips unknown attributes, normalizes control characters, scrubs leaked pairing/session/canary tokens via `redactLeakedTokens`, and formats OTLP log payloads (`formatOtlpLogRecord`, `emitTelemetry`, `emitTelemetryBatch`). Single-event and batched exports share endpoint validation, timeouts and fixed failure metadata. Deliberately excluded from `src/browser.ts`.
12. **Zero-Dependency Runtime Configuration & Track 1 Feature-Flag Gate (`src/config.ts`, subpath `@salir/gbb-common/config`)**: Strict TypeScript runtime configuration validator (`parseRuntimeConfig`, `isBitwardenProviderEnabled`, `validatePresenceConfiguration`) enforcing `CREDENTIAL_PROVIDER_BITWARDEN_ENABLED` default `false` (`FR-1`) and blocking `production` Track 1 enablement unless Track 1 Activation Gates A–C (`#166`, `#167`, external production KMS, `NV-01..04`) are attested (`TRACK1_GATES_UNATTESTED`). Deliberately excluded from `src/browser.ts`.
13. **User-side unlock boundary (`src/access-unlock.ts`)**: `decideBitwardenRelease` and `selectLongTermCli` allow a release only while one current owner-webpage or explicitly selected long-term CLI proof is present. Retained records, MCP tokens, and reconnects cannot yield a secret or a new release. Hardware key, Google authentication, and Bitwarden Authenticator are reserved kinds and are refused without a provider call (`UL-01`..`UL-06`). Deliberately excluded from `src/browser.ts`.
14. **Owner approval modes (`src/approval-policy.ts`)**: Pure decision module for the three owner-selected modes on the access page — ask every time (default), allow all for a while (exactly ten minutes, one hour, or one day), and allow all until disconnect. `decideApproval` skips the owner prompt only while an allowance is active; `grantTimedAllowance`, `grantUntilDisconnect`, `stopAllowance`, `endAllOnDisconnect`, `restoreApprovalPolicy` (original absolute expiry survives a reload) and `mergeApprovalPolicies` (highest revision wins; equal revisions converge to the more restrictive state) manage the plain-JSON policy. Any wrong-shaped input — corrupt storage, non-finite or fractional time, unknown duration — fails closed to ask every time. An allowance only skips prompts: it never creates or extends access, and an access refusal from `decideBitwardenRelease` always wins. Zero imports; browser-safe through the `./browser` entrypoint (`ADR-033`).
15. **Bitwarden client primitives (`src/bitwarden/`, subpath `@salir/gbb-common/bitwarden`)**: Pure, browser-safe key and wire-format layer for signing a person into Bitwarden and unlocking a **v1** vault in transient page memory (see [the module slice description](../../docs/architecture/bitwarden-client-primitives.md)). Prelogin replies become validated KDF configs (below-official-minimum values are refused as a possible downgrade), the master key derives with WebCrypto PBKDF2 or a caller-injected Argon2id function (never imported here), `stretchMasterKey` is expand-only HKDF-SHA256, and `deriveLoginCredential` is the one-iteration PBKDF2 hash. EncStrings parse strictly; type 2 decrypts AES-256-CBC + HMAC-SHA256 with the MAC verified before decryption, types 3–6 decrypt RSA-2048 OAEP with a non-extractable per-hash imported PKCS#8 key, and types 0 (no MAC) and 7 (COSE, v2 accounts) are refused with fixed codes. `unlockFromTokenResponse` unwraps the user key and RSA private key in memory, `decryptCipherFields` decrypts personal item fields (organization items and per-item keys are refused), `buildTokenRequestBody`/`classifyTokenFailure` cover the identity token round trip with the official `cli` client id and our `grokbot-bitwarden` client name in exactly one place, second factors are limited to authenticator (0) and e-mail (1), and `wipeBytes`/`wipeSymmetricKey`/`wipeUnlock` are best-effort wiping helpers. Every refusal carries a fixed `BitwardenCryptoError` code and a fixed message; secrets never appear in error text. The module performs no network, storage or DOM access; the page performs every request.

`src/discovery.ts` adds the strict public discovery projection/parser and private-host-to-public-domain helper. It rejects credential-bearing unknown fields and returns fresh bounded metadata copies. It is browser-safe through the `./browser` entrypoint and contains no raw vault-ID mapping, opt-in authority, quota backend or protocol adapter. Those boundaries remain receiver-owned and unwired in this module slice; see the [PR10 handoff](../../docs/archive/plan/pr10-discovery-module-handoff.md).

## Architecture Overview (C4 Component View)

```mermaid
flowchart TB
  classDef shared fill:#438DD5,stroke:#2E6295,color:#FFFFFF
  classDef comp fill:#85BBF0,stroke:#5D82A8,color:#000000
  classDef consumer fill:#999999,stroke:#6B6B6B,color:#FFFFFF

  subgraph COMMON["Container / Library: packages/common (@salir/gbb-common)"]
    IDS["[Component] ids.ts\nPrefixed ULIDs (bwc_/bwr_/bwg_/bwi_/bwa_)"]:::comp
    ERR["[Component] errors.ts\nERROR_CODES, NEXT_ACTIONS, KeychainError"]:::comp
    SEC["[Component] secret.ts\nSecretBytes (Uint8Array + .zeroize())"]:::comp
    RED["[Component] redaction.ts\nSEC-5 PSK / Rendezvous / BW_SESSION scrubber"]:::comp
    ORG["[Component] origin.ts\nHTTPS Origin Normalizer & eTLD+1 Matcher"]:::comp
    TOTP["[Component] totp.ts\nRFC 6238 TOTP Parser & Web Crypto HMAC"]:::comp
    VAL["[Component] validators.ts\nTool Schema Validators & Name Sanitizer"]:::comp
    PROT["[Component] cbor/noise/protocol.ts\nPinned v0 Wire Codec & Authentication"]:::comp
    TELEM["[Component] telemetry.ts\nSEC-1 Allowlisted Telemetry & OTLP"]:::comp
    CFG["[Component] config.ts\nRuntime Config & Track 1 Gates A-C"]:::comp
    ACCESS["[Component] access-unlock.ts\nUser-side unlock boundary"]:::comp
    APPROVAL["[Component] approval-policy.ts\nOwner approval modes & allowances"]:::comp
    BW["[Component] src/bitwarden/\nBrowser-safe Bitwarden key & wire-format layer"]:::comp
  end

  RELAY["[Container] packages/ap-relay\nCloudflare Worker + Durable Objects"]:::consumer
  FE["[Container] packages/fill-executor\nHost-Side Isolated Fill Daemon"]:::consumer
  MCP["[Container] packages/mcp-plugin\nTrack 2 Streamable HTTP MCP"]:::consumer
  E2E["[Container] packages/e2e-tests\nBrowserHost + Canary Harness"]:::consumer

  RELAY --> IDS
  RELAY --> ERR
  RELAY --> PROT
  RELAY --> TELEM
  RELAY --> APPROVAL
  FE --> IDS
  FE --> ERR
  FE --> SEC
  FE --> RED
  FE --> ORG
  FE --> TOTP
  FE --> VAL
  FE --> PROT
  FE --> TELEM
  FE --> CFG
  FE --> ACCESS
  MCP --> ACCESS
  MCP --> ERR
  MCP --> RED
  MCP --> VAL
  MCP --> TELEM
  E2E --> IDS
  E2E --> SEC
  E2E --> RED
  E2E --> ORG
  E2E --> TOTP
  E2E --> CFG
```

## How We Test It

Tests follow [`docs/architecture/testing-strategy.md`](../../docs/architecture/testing-strategy.md) (Bun native test runner, atomic order-independent tests, `< 300 ms` budget, zero console output on pass):

```bash
# Run only this package's unit & security tests
bun test packages/common

# Run native Bun format check, typecheck, coverage tests, docs/Mermaid, licenses & secrets
bun run verify
```

### Current Test Coverage

- **`test/common.test.ts`**: Prefixed ULID generation/validation (`§6.9`), `SecretBytes` redaction/zeroization (`INV-3`, `SEC-1`), and `redactLeakedTokens` (`SEC-5`, `T-SEC-03`).
- **`test/schemas.test.ts`**: Contract sync between `ERROR_CODES`, `NEXT_ACTIONS`, prefixed ULIDs, and `schemas/*.schema.json`.
- **`test/origin.test.ts`**: Strict HTTPS origin normalization, non-HTTPS/userinfo/IP/localhost/malformed rejection (`SEC-6`, `E-18`, `T-SEC-02`), eTLD+1 multi-part suffix extraction, and domain/origin matchers (`SEC-7`).
- **`test/totp.test.ts`**: Raw Base32 and `otpauth://totp` parsing into `SecretBytes`, no-leak negative cases, and full RFC 6238 Appendix B test vectors for SHA-1, SHA-256, and SHA-512 (`G-03`, `SEC-1`).
- **`test/validators.test.ts`**: Strict schema validation for `SearchBitwardenItems`, `RequestBitwardenLogins`, and `FillCredential`, plus `sanitizeDiscoveryItemName` control-char/newline stripping and 120-char truncation (`NV-03`, `ADR-014`, `SEC-20`).

- **`test/protocol.test.ts`**: Source-pinned independent vectors, CBOR bounds/ambiguity, PSK sequencing, COSE authentication, forged-frame state isolation, replay, clock/rekey boundaries and secret-wrapped persistence.
- **`test/protocol.aac.integration.test.ts`**: Optional real `aac` 0.11.0 local-only encrypted exchange; reports a skip when `AAC_BIN` is absent. This does not prove fresh human approval.
- **`test/telemetry.test.ts`**: `SEC-1` allowlisted telemetry fields, unknown-attribute stripping, control-character normalization, canary/token scrubbing, OTLP log formatting, and alert-event synchronization with `infra/alerts/slo-burn-rate.json`.
- **`test/config.test.ts`**: Zero-dependency `parseRuntimeConfig` and `isBitwardenProviderEnabled` tests verifying `CREDENTIAL_PROVIDER_BITWARDEN_ENABLED` defaults to `false` and production Track 1 activation fails closed with `TRACK1_GATES_UNATTESTED` until Gates A–C are attested.
- **`test/access-unlock.test.ts`**: `decideBitwardenRelease` and `selectLongTermCli` cover stored-state refusal, webpage withdrawal, the five-second abrupt-loss ceiling, submitted-login retention, explicit CLI selection, and reserved unlock-kind refusal (`UL-01`..`UL-06`).
- **`test/approval-policy.test.ts`**: The approval-mode decision module covers active/expired allowance boundaries (exact expiry, one millisecond either side), reloads that never extend a time-boxed allowance, disconnect clearing everything, fail-closed behavior on corrupt policies and unusable clocks, request fields that cannot influence the decision, revision/merge convergence, composition where an access refusal wins over any allowance, and a source scan proving the module has no imports (`ADR-033`).
- **`test/bitwarden/*.test.ts`**: The Bitwarden client primitives are proven against independent `node:crypto` oracles (PBKDF2, expand-only HKDF, login credential, AES-256-CBC + HMAC, RSA-OAEP types 3–6) plus negative coverage: MAC verified before decryption, every unsupported EncString type, prelogin minimum/maximum refusal, missing Argon2id injection, every token-failure classification, organization/per-item-key refusal, wiping helpers, error messages that never contain secrets, and a source scan proving the module imports nothing outside itself.
- **`test/bitwarden/unlock.outcome.test.ts`** (integration layer, gated on `E2E_VAULTWARDEN_URL`): the full sequence against a real local Vaultwarden — two-phase disposable-account registration, prelogin, derivation, token, in-memory unlock, item creation, sync and decryption — for a PBKDF2 account and for an Argon2id account switched through the authenticated KDF endpoint, with hash-wasm's Argon2id injected. Nothing secret is printed.

## Storage component boundary

```mermaid
flowchart LR
  CALLER["Authenticated backend / executor"] --> REPO["CredentialRepository
Owner + version checks"]
  REPO --> SQLITE["Bun SQLite adapter
Drizzle transaction"]
  REPO --> D1["Cloudflare D1 adapter
Native atomic batch"]
  REPO --> AUTH["Independent revocation authority
Missing evidence fails closed"]
  SQLITE --> DB["Metadata + encrypted key rows"]
  D1 --> DB
```

Storage integration tests live in `test/repository/`. They run one contract against SQLite and real local Wrangler/workerd D1 bindings, exercise real snapshot restoration, and verify immutable migrations, indexes and retention. These tests use synthetic encrypted bytes only; no live vault or Cloudflare account is required.

## Browser protocol subpath

`extension-delivery.ts` adds source-signed HPKE selected-item envelopes bound to one connection, source generation, receiver epoch, approval request, single operation, actual browser target, exact field mask, and an absolute lifetime of at most five seconds. Receiver-offer fingerprints include the epoch. `DeliveryInbox` snapshots signed ciphertext before asynchronous work, reserves replay state before decrypting, and refuses after revocation or expiry. These primitives do not establish browser observation isolation or qualify a deployed receiver. Tests cover encryption, substitution, mutation during decrypt, replay, expiry, and revocation.

`@salir/gbb-common/browser` exports the pinned protocol/CBOR/Noise, owned secret buffers, opaque IDs, shared origin checks, the pure approval-policy decision module and the Bitwarden client primitives (`src/bitwarden/`, WebCrypto-only, Argon2id injected by the caller) without host repository adapters, `telemetry`, `config`, or Bun/Node imports. Encoding uses browser APIs and audited noble utilities. The original host entrypoints and wire bytes are unchanged. `test/browser.test.ts` builds the subpath for a browser and checks independent vectors with Bun, Buffer and process absent; the managed [receiver proof](../browser-receiver/README.md) additionally runs it in real Chromium. This does not certify a production browser receiver or fresh human approval.

## Receiver bootstrap and metadata pointer

The browser-safe subpath exports recipient HPKE, signed metadata, a monotonic-anchored live-lease guard and epoch/full-context-bound UUIDv8 correlation. It deliberately excludes host SQLite adapters and key-authority persistence. Browser VM and actual MV3 tests verify Web APIs rather than inferring browser support from Bun.

Generated additive migration `0004_receiver_session.sql` stores only authority/artifact/epoch/checkpoint pointer metadata. The repository checks independent authority plus current receiver evidence before live activation/use; no row by itself authorizes unwrap or recovery. Epoch rotation fences old grants/pending work and preserves uncertain submission as `SUBMISSION_UNKNOWN`. Shared real SQLite/D1 tests cover migration/CAS/outbox/restore, explicit denial/pause policy and loss of independent authority. Legacy encrypted-key compatibility APIs remain for existing callers; the local native controller never manufactures ciphertext rows as readiness evidence. See [sealed enrollment decision](../../docs/adr/0020-independent-receiver-enrollment-and-live-leases.md).

## Staging hosted browser contracts

The teaching command accepts only an exact origin and a validated viewport point with a proposed field role. A highlight acknowledgement is a separate result and cannot complete preparation or delivery. The receiver alone handles review and local example storage.

`hosted-delivery.ts` defines strict owner/receiver commands, code-derived enrollment grants/receipts and automatic exact-key acknowledgement, transient source identity, opaque field discovery/selection, bounded intents and fixed outcomes. Unknown fields, inconsistent role masks, malformed keys/fingerprints and mismatched shapes refuse. Browser and Worker code import the same browser-safe contracts; source/recipient private keys and raw vault item IDs are not protocol fields. `extension-delivery.ts` remains the signed HPKE envelope primitive and enforces a final binding of at most five seconds. A human intent's 180-second lifetime does not extend that delivery window.

`bun test packages/common/test/hosted-delivery.test.ts packages/common/test/hosted-enrollment.test.ts packages/common/test/extension-delivery.test.ts` checks these seams without Chrome or a vault. Passing codec/crypto tests is not hosted deployment, production Grok authentication or protected browser qualification. The [staging decision](../../docs/adr/0042-staging-hosted-owner-extension-transport.md) records the trusted control plane; the [owner-approved hosted refinement](../../docs/adr/0045-hosted-fill-allowances-and-account-discovery.md) permits explicitly enabled current fill allowances; the stronger native profile remains separate.

## Saved URI eligibility

`bitwarden/uri-match.ts` consumes decrypted owner-only `{uri, match}` rules. Discovery and sealing use the same matcher: Default (`null`) and Base domain (`0`) use this companion's Base domain behavior, Host (`1`) compares hostname plus port, and Never (`5`) refuses. Starts with (`2`), Exact (`3`) and Regular expression (`4`) refuse because the receiver attests only an origin. This does not import another client's custom default setting. MIT-licensed `tldts` is pinned to 7.6.6 and includes private suffixes; destination input remains bound to its exact HTTPS origin. Names never authorize a match, and missing requested fields cannot be borrowed from another item.

On the [shared organization domains](../../docs/adr/0044-saved-uri-policy-for-owner-selected-logins.md#decision) for Okta and OneLogin, Default and Base domain require the same hostname and port as Host. The rule applies before showing an account and before encrypting its selected fields. Run `bun test packages/common/test/bitwarden/uri-match.test.ts packages/mcp-plugin/test/unlock-controller.test.ts` to check sibling organizations, public portals and changed ports.

Run `bun test packages/common/test/bitwarden/uri-match.test.ts packages/common/test/bitwarden/unlock.test.ts packages/common/test/origin.test.ts` for structured metadata, policies, malformed inputs and public/private suffix boundaries. [The URI-policy decision](../../docs/adr/0044-saved-uri-policy-for-owner-selected-logins.md) explains the supported subset. The [single-code decision](../../docs/adr/0043-single-code-enrollment-and-shared-connection-status.md) defines one 120-second enrollment authority from code acceptance; this is separate from URI eligibility and fresh per-fill Allow.

The strict hosted account contract carries only bounded temporary handles, generic/explicit owner aliases and field-role capabilities. It rejects credential-bearing unknown properties, duplicate handles, inconsistent counts and malformed authority. `test/hosted-accounts.test.ts` exercises these metadata boundaries; actual handle mappings and allowance checks remain in the current owner source and hosted hub.

## Shared owner-source engines

`@salir/gbb-common/owner-source` exports the shared headless owner session, 1500 ms heartbeat, approval-policy view and classic unlock controller. The page keeps its DOM/storage adapter; the CLI supplies a private terminal and fixed cloud transport. The CLI variant fences generation changes and reconnects when acknowledgements stop, while the page retains its dedicated-worker heartbeat. The isolated KDF implementation is shared through `@salir/gbb-common/owner-source/kdf-worker`. Existing browser/session/unlock tests exercise the same code; CLI PTY, clock-boundary and packed Docker tests cover its adapters. Decision-only CLI access never opens a hosted credential-delivery source.
