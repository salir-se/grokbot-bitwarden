# `@grokbot-bitwarden/common`

Shared, zero-dependency domain primitives and vetted security controls for every package in the `grokbot-bitwarden` monorepo ([Security Principle #1](../../docs/architecture/security-principles.md)).

## Responsibilities

1. **Opaque Prefixed Identifiers (`src/ids.ts`)**: Generates and validates Crockford Base32 ULIDs (`bwc_` connection, `bwr_` request, `bwg_` grant, `bwi_` item reference per `ADR-014`, `bwa_` audit event) per [`06-tool-contracts.md` §6.9](../../docs/spec/06-tool-contracts.md). Never exposes Bitwarden `credentialId` handles (`SEC-1`).
2. **Canonical Error & Action Contracts (`src/errors.ts`)**: Single source of truth for `ERROR_CODES`, `NEXT_ACTIONS`, and `KeychainError` (`06-tool-contracts.md` §6.0).
3. **Non-Serializable Secret Buffers (`src/secret.ts`)**: `SecretBytes` wraps `Uint8Array` with `[REDACTED]` `toString()`/`toJSON()` and explicit `.zeroize()` wiping (`INV-3`, `ADR-010`).
4. **Leaked-Token Redaction (`src/redaction.ts`)**: Deterministic detectors for 129-char `PskToken`, 11-char `RendezvousCode` (when connect card is active), and 88-char `BW_SESSION` Base64 keys (`SEC-5`, `G-07`, `T-SEC-03`).
5. **Planned Additions**: Protocol v0 `Noise_NNpsk2` + `XChaCha20-Poly1305` + CBOR (`@noble/*`), RFC 6238 TOTP classifier (`G-03`), eTLD+1 matcher (`SEC-7`), and `SEC-1`-safe `@opentelemetry/api` telemetry helpers.

## Architecture Overview (C4 Component View)

```mermaid
flowchart TB
  classDef shared fill:#438DD5,stroke:#2E6295,color:#FFFFFF
  classDef comp fill:#85BBF0,stroke:#5D82A8,color:#000000
  classDef consumer fill:#999999,stroke:#6B6B6B,color:#FFFFFF

  subgraph COMMON["Container / Library: packages/common (@grokbot-bitwarden/common)"]
    IDS["[Component] ids.ts\nPrefixed ULIDs (bwc_/bwr_/bwg_/bwi_/bwa_)"]:::comp
    ERR["[Component] errors.ts\nERROR_CODES, NEXT_ACTIONS, KeychainError"]:::comp
    SEC["[Component] secret.ts\nSecretBytes (Uint8Array + .zeroize())"]:::comp
    RED["[Component] redaction.ts\nSEC-5 PSK / Rendezvous / BW_SESSION scrubber"]:::comp
  end

  RELAY["[Container] packages/ap-relay\nCloudflare Worker + Durable Objects"]:::consumer
  FE["[Container] packages/fill-executor\nHost-Side Isolated Fill Daemon"]:::consumer
  MCP["[Container] packages/mcp-plugin\nTrack 2 Streamable HTTP MCP"]:::consumer
  E2E["[Container] packages/e2e-tests\nFlashwright + Canary Harness"]:::consumer

  RELAY --> IDS
  RELAY --> ERR
  FE --> IDS
  FE --> ERR
  FE --> SEC
  FE --> RED
  MCP --> ERR
  MCP --> RED
  E2E --> IDS
  E2E --> SEC
  E2E --> RED
```

## How We Test It

Tests follow [`docs/architecture/testing-strategy.md`](../../docs/architecture/testing-strategy.md) (Bun native test runner, atomic order-independent tests, `< 300 ms` budget, zero console output on pass):

```bash
# Run only this package's unit & security tests
bun test packages/common

# Run native Bun typecheck + format check + tests across the monorepo
mise run check
```

### Current Test Coverage (`test/common.test.ts`)

- Prefixed ULID generation and strict Crockford Base32 validation (`§6.9`).
- `SecretBytes` redaction under `toString()` / `JSON.stringify()`, byte zeroization on `.zeroize()`, and throw-after-wipe guard (`INV-3`, `SEC-1`).
- `redactLeakedTokens` detection for 129-char `PskToken`, context-gated `RendezvousCode`, and 88-char `BW_SESSION` keys (`SEC-5`, `T-SEC-03`).
