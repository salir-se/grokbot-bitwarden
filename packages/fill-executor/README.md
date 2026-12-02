# `@grokbot-bitwarden/fill-executor`

Host-side isolated **Bun daemon** acting as the Bitwarden Agent Access `RemoteClient`, holding approved credentials transiently in zeroizable [`SecretBytes`](../common/src/secret.ts) RAM, and injecting credentials into the box browser over a host-only Unix-socket CDP channel ([`ADR-002`](../../docs/adr/0002-fill-executor-and-backend-abstraction.md), [`ADR-008`](../../docs/adr/0008-browser-cdp-control-plane-isolation.md), [`ADR-010`](../../docs/adr/0010-polyglot-monorepo-structure.md)).

## Responsibilities

1. **Zero-Plaintext-to-LLM Boundary (`SEC-1`, `SEC-3`, `INV-1..3`)**: Decrypts `Noise_NNpsk2` `credential-response` frames inside host memory outside the agent Firecracker microVM; zeroizes `SecretBytes` immediately on fill, expiry (`<= 300 s`), cancel, or disconnect.
2. **Pluggable `FillBackend` (`ADR-002`)**: Defines the `FillBackend` contract for MVP **F1** (host-only Unix-socket CDP `Input.insertText` with `SEC-6`/`SEC-7`/`SEC-18` checks) and future **F2** (Bitwarden browser-extension remote-fill API `#167`).
3. **KMS Envelope Unwrap (`ADR-003`)**: Abstracts regional Cloud KMS behind `KmsProvider` (with `LocalDevKms` strictly blocked when `APP_ENV=production`).
4. **Stage 1 Discovery Resolution (`ADR-014`)**: Maps ephemeral `bwi_<ULID>` `item_ref` handles to internal Bitwarden item targets without ever exposing raw `credentialId` or secrets to the LLM.

## Architecture Overview (C4 Component View)

```mermaid
flowchart TB
  classDef host fill:#1168BD,stroke:#0B4884,color:#FFFFFF
  classDef comp fill:#85BBF0,stroke:#5D82A8,color:#000000
  classDef ext fill:#999999,stroke:#6B6B6B,color:#FFFFFF

  RELAY["[Container] packages/ap-relay\nCloudflare Workers + Durable Objects"]:::ext
  KMS["[External] Regional Cloud KMS\n(1 CMK wrapping per-conn DEK)"]:::ext
  BR["[External] Box Browser\n(Isolated PID/Net/Mount NS)"]:::ext

  subgraph FE["Container: packages/fill-executor (Host-Side Bun Daemon)"]
    TRANS["[Component] AgentAccessTransport\nNoise_NNpsk2 + CBOR + Hard Timeouts"]:::comp
    VAULT["[Component] Grant RAM Vault\nSecretBytes + Monotonic TTL + Zeroize"]:::host
    KMS_ADAPT["[Component] KmsProvider\nCloud KMS / LocalDevKms"]:::comp
    BACKEND["[Component] FillBackend (F1 / F2)\nOrigin + eTLD+1 + CDP Input.insertText"]:::comp
  end

  TRANS <-->|"WSS + Noise NNpsk2 E2E"| RELAY
  TRANS --> VAULT
  VAULT --> BACKEND
  KMS_ADAPT --> KMS
  BACKEND <-->|"Host-Only Unix Socket CDP"| BR
```

## How We Test It

```bash
# Unit & contract tests
bun test packages/fill-executor

# Full monorepo check (fmt, typecheck, tests, security & doc gates)
mise run check
```
