# `@salir/gbb-fake-user-client`

Deterministic Fake UserClient (`FUC`) fixtures for protocol, security and E2E testing. The original `FakeUserClient` exposes in-process test methods. The separate `ManagedFixturePeer` implements our own explicitly versioned `gbb-managed-discovery-v1` payloads over the pinned Noise transport; it does not add discovery to stock Agent Access clients.

> **Important:** Passing Fake UserClient tests verifies protocol, state-machine, and security-guardrail behavior, but never substitutes for real Bitwarden fresh-approval policy validation (`SEC-2`).

## Responsibilities

1. **Deterministic Approval Behavior Modes (`FakeUserClient`)**: Simulates `"approve"`, `"deny"`, `"timeout"`, `"locked"`, `"ambiguous"`, `"not_found"`, and `"auto_approve_cached"` (explicitly returning `freshHumanApproval: false` / `approvalSource: "cached"` to verify `SEC-2` rejection of cached approvals).
2. **In-Memory Secret Vault (`SecretBytes`)**: Stores synthetic and canary credentials (`createCanaryVaultItem`) exclusively in `SecretBytes` buffers, clones buffers on approval, and wipes all held secrets via `zeroizeAll()`.
3. **Managed `credential-discover` Extension (`handleDiscoverItems`)**: Returns only `{ internalItemId, name, hosts }` (capped at 10 items, never leaking usernames, passwords, TOTP seeds, or notes) and supports `supportsDiscovery: false` to simulate stock Protocol v0 `aac listen` v0.11.0 (`FEATURE_UNAVAILABLE`).
4. **Encrypted managed fixture peer (`src/managed-peer.ts`)**: Negotiates our own profile and performs bounded metadata search inside existing opaque encrypted envelopes. Exact selection reuses upstream `query: {id: ...}`. Its private owner interface lists bounded pending metadata with an opaque decision reference, never a raw vault ID or credential. Only a matching one-shot decision for the request, nonce, scope and selection can release that item. Denial, timeout, cancellation, lock and close invalidate pending decisions. Registrable discovery hosts never widen the item's exact recorded HTTPS destination.

The managed fixture has no cached or automatic approval path. Its response says `decisionSource: "explicit-owner-fixture"`; that is protocol/test evidence, not proof of a physical human approving a release in real Bitwarden. `production` and `fresh_approval_verified` remain `false`. Its owner interface belongs only on the private test-control pipe, never the ordinary controller socket. Passing a real encrypted component test still does not establish a complete compiled browser/authority/discovery/fill journey.

## Architecture Overview (C4 Component View)

```mermaid
flowchart TB
  classDef comp fill:#85BBF0,stroke:#5D82A8,color:#000000
  classDef dep fill:#438DD5,stroke:#2E6295,color:#FFFFFF
  classDef consumer fill:#999999,stroke:#6B6B6B,color:#FFFFFF

  subgraph FUC["Container: packages/fake-user-client (@salir/gbb-fake-user-client)"]
    CLIENT["[Component] FakeUserClient\nDeterministic approval modes + discovery toggle"]:::comp
    VAULT["[Component] In-Memory Vault\nSecretBytes canary items + zeroizeAll()"]:::comp
    CANARY["[Component] createCanaryVaultItem\nSynthetic CNRY-* generator"]:::comp
  end

  COMMON["[Library] packages/common\nSecretBytes, ERROR_CODES, RequestId"]:::dep
  FE["[Container] packages/fill-executor\nTransport & Grant Vault Tests"]:::consumer
  E2E["[Container] packages/e2e-tests\nCanary & Security Regression Suite"]:::consumer

  CLIENT --> VAULT
  CANARY --> VAULT
  VAULT --> COMMON
  FE --> CLIENT
  E2E --> CLIENT
```

## How We Test It

```bash
# Run only this package's unit & security tests with coverage
bun test --coverage packages/fake-user-client

# Run full monorepo verification
bun run verify
```

### Coverage Scope (`test/fuc.test.ts`)

- All seven approval modes (`approve`, `auto_approve_cached`, `deny`, `timeout`, `locked`, `ambiguous`, `not_found`).
- Multi-item ambiguity detection and `itemId` disambiguation.
- Managed `credential-discover` metadata-only projection, 10-item cap, truncation reporting, `locked` handling, and `supportsDiscovery: false` (`FEATURE_UNAVAILABLE`).
- Complete `SecretBytes` wiping via `zeroizeAll()` and post-wipe throw protection.

`test/managed-peer.test.ts` uses real Noise encryption and decryption for capability/search/targeted-release messages. It verifies private pending metadata, exact one-shot owner decisions, replay and foreign-scope rejection, denial/timeout/cancellation, locked state, and exact-origin refusal for another subdomain or port. The codec's independent contract tests reject malformed and secret-bearing extra fields. Full PR10 integration is tracked separately in the [discovery handoff](../../docs/archive/plan/pr10-discovery-module-handoff.md).
