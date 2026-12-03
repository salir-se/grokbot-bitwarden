# `@salir/gbb-e2e-tests`

End-to-end, real-vault, browser-fill, and security-canary verification harness for `grokbot-bitwarden` ([`09-test-plan.md`](../../docs/spec/09-test-plan.md), [`testing-strategy.md`](../../docs/architecture/testing-strategy.md)).

## Responsibilities

1. **Real-Vault E2E Verification**: Exercises Bitwarden CLI (`bw`) and Agent Access flows against a disposable local self-hosted **Vaultwarden** container (`infra/compose.local.yaml`, `127.0.0.1:8088`) without touching any production Bitwarden vault.
2. **Browser Fill & Isolation E2E (Flashwright)**: Drives Chromium against local HTTPS `login-lab` pages (`/simple`, `/two-step`, `/spa`, `/iframe-same`, `/iframe-cross`, `/redirect-offsite`, `/picker`, `/otp`, `/signup`, `/maxlen`) to validate `T-FIL-01..11` and `T-SEC-10`.
3. **Security Hard-Gate Assertions (`T-SEC-01..19`)**: Runs canary credentials (`CNRY-<random>`) through full journeys and asserts zero secret leakage across tool results, logs, audit records, and transcripts.
4. **CI/CD E2E Lane**: Executed in the main CI pyramid, with additional qualification for PRs labeled `run-e2e` and nightly via [`.github/workflows/e2e.yml`](../../.github/workflows/e2e.yml).

## Architecture Overview (C4 Deployment / E2E Topology)

```mermaid
flowchart LR
  classDef runner fill:#1168BD,stroke:#0B4884,color:#FFFFFF
  classDef sut fill:#438DD5,stroke:#2E6295,color:#FFFFFF
  classDef ext fill:#999999,stroke:#6B6B6B,color:#FFFFFF

  subgraph E2E_NODE["E2E Harness: packages/e2e-tests (Bun Test + Flashwright)"]
    SPEC["[Component] E2E & Outcome Specs\nCanary scan, Vaultwarden health, Flashwright journeys"]:::runner
  end

  subgraph SUT["Local System Under Test (Zero Cloud Required)"]
    COMMON["[Library] packages/common\nIDs, SecretBytes, Redaction"]:::sut
    VW[("[Container] Vaultwarden Alpine\n127.0.0.1:8088 (infra/compose.local.yaml)")]:::ext
    RELAY["[Planned] packages/ap-relay\nwrangler dev (Local Durable Objects)"]:::sut
    FE["[Planned] packages/fill-executor\nLocalDevKms + Unix-Socket CDP"]:::sut
    LAB["[Planned] packages/login-lab\nLocal HTTPS Test Site"]:::sut
  end

  SPEC -->|"Imports invariants"| COMMON
  SPEC -->|"HTTP /alive & bw CLI fixtures"| VW
  SPEC -.->|"Protocol & replay tests"| RELAY
  SPEC -.->|"Fill & canary assertions"| FE
  SPEC -.->|"Flashwright browser checks"| LAB
```

## How We Test It

```bash
# 1. Start the local self-hosted Vaultwarden E2E container (127.0.0.1:8088)
mise run dev:e2e

# 2. Run the full E2E suite (sets E2E_VAULTWARDEN_URL automatically)
mise run test:e2e

# 3. Tear down the E2E container when finished
mise run dev:down
```

- During fast unit runs (`mise run test` / `bun test`), live-container tests gated on `E2E_VAULTWARDEN_URL` skip cleanly while pure invariant checks still run in `< 10 ms`.
- In GitHub Actions, [`.github/workflows/e2e.yml`](../../.github/workflows/e2e.yml) starts Vaultwarden (`--wait`), runs `mise run test:e2e`, and tears containers down in `if: always()`.

## Test execution and timings

The required CI pyramid now runs browser, security canary and chaos cases as independent jobs, with Vaultwarden probes provisioned in the integration lane. The scheduled/manual E2E workflow remains additional qualification. `bun run test` executes the complete serial inventory; scoped `test:<layer>` commands and `.output/test-performance/` evidence expose every result above 100 ms. The load/soak job explicitly reports that its suite is not implemented.
