# `@grokbot-bitwarden/fake-user-client`

Deterministic in-memory Fake UserClient (`FUC`) test harness implementing the UserClient side of Bitwarden Agent Access Protocol v0 and the managed `credential-discover` extension (`ADR-014` / `FR-28` / `SEC-20`) for automated protocol, security, and E2E testing.

> **Important:** Passing Fake UserClient tests verifies protocol, state-machine, and security-guardrail behavior, but never substitutes for real Bitwarden fresh-approval policy validation (`SEC-2`).

## Responsibilities

1. **Deterministic Approval Behavior Modes (`FakeUserClient`)**: Simulates `"approve"`, `"deny"`, `"timeout"`, `"locked"`, `"ambiguous"`, `"not_found"`, and `"auto_approve_cached"` (explicitly returning `freshHumanApproval: false` / `approvalSource: "cached"` to verify `SEC-2` rejection of cached approvals).
2. **In-Memory Secret Vault (`SecretBytes`)**: Stores synthetic and canary credentials (`createCanaryVaultItem`) exclusively in `SecretBytes` buffers, clones buffers on approval, and wipes all held secrets via `zeroizeAll()`.
3. **Managed `credential-discover` Extension (`handleDiscoverItems`)**: Returns only `{ internalItemId, name, hosts }` (capped at 10 items, never leaking usernames, passwords, TOTP seeds, or notes) and supports `supportsDiscovery: false` to simulate stock Protocol v0 `aac listen` v0.11.0 (`FEATURE_UNAVAILABLE`).

## Architecture Overview (C4 Component View)

```mermaid
flowchart TB
  classDef comp fill:#85BBF0,stroke:#5D82A8,color:#000000
  classDef dep fill:#438DD5,stroke:#2E6295,color:#FFFFFF
  classDef consumer fill:#999999,stroke:#6B6B6B,color:#FFFFFF

  subgraph FUC["Container: packages/fake-user-client (@grokbot-bitwarden/fake-user-client)"]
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
