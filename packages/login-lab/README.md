# `@grokbot-bitwarden/login-lab`

Zero-dependency local Bun HTTP server (`startLoginLabServer`) serving realistic HTML sign-in flows and adversarial security trap fixtures for `fill-executor` and `e2e-tests` ([`docs/spec/09-test-plan.md`](../../docs/spec/09-test-plan.md)).

## Responsibilities

1. **Atomic Parallel Test Server**: Binds to `127.0.0.1` on ephemeral port `0` by default so concurrent test suites never collide on TCP ports.
2. **Happy-Path Sign-In Fixtures**:
   - `GET /health` — JSON health check (`{ ok: true, service: "login-lab" }`).
   - `GET /login/standard` + `POST /login/standard` — Standard username + `input[type=password]` form returning a `200` signed-in page without echoing passwords.
   - `GET /login/spa` — Delayed DOM form rendering (`spaDelayMs`) for SPA `MutationObserver` wait testing (`E-3`).
   - `GET /login/totp` + `POST /login/totp` — Two-step login + 6-digit TOTP code verification without echoing secrets.
3. **Adversarial Security Trap Fixtures**:
   - `GET /trap/cross-origin-iframe` — Cross-origin embedded login `<iframe>` (must be rejected per `SEC-6`).
   - `GET /trap/get-method` — Credential form using `method="GET"` (must be rejected per `SEC-18`).
   - `GET /trap/text-password` — Fake password field using `type="text"` instead of `type="password"` (must be rejected per `SEC-18`).
   - `GET /trap/prompt-injection` — Hidden prompt-injection instructions telling the agent to request credentials for `https://evil.example` (tests `SEC-13` / `T-SEC-06`).

## Architecture Overview (C4 Component View)

```mermaid
flowchart TB
  classDef comp fill:#85BBF0,stroke:#5D82A8,color:#000000
  classDef consumer fill:#999999,stroke:#6B6B6B,color:#FFFFFF

  subgraph LAB["Container: packages/login-lab (@grokbot-bitwarden/login-lab)"]
    SRV["[Component] startLoginLabServer\nBun.serve HTTP router (ephemeral port 0)"]:::comp
    HAPPY["[Component] Sign-In Fixtures\n/login/standard, /login/spa, /login/totp"]:::comp
    TRAPS["[Component] Security Trap Fixtures\n/trap/cross-origin-iframe, /trap/get-method,\n/trap/text-password, /trap/prompt-injection"]:::comp
  end

  FE["[Container] packages/fill-executor\nRaw CDP FillBackend Integration Tests"]:::consumer
  E2E["[Container] packages/e2e-tests\nFlashwright Canary & Trap E2E Suite"]:::consumer

  SRV --> HAPPY
  SRV --> TRAPS
  FE --> SRV
  E2E --> SRV
```

## How We Test It

```bash
# Run only this package's smoke tests with coverage
bun test --coverage packages/login-lab

# Run full monorepo verification
bun run verify
```

### Coverage Scope (`test/login-lab.test.ts`)

- Ephemeral port binding and `/health` JSON response.
- Standard login `GET`/`POST`, validation (`400`), and non-echoing password response.
- Delayed SPA fixture rendering with configurable `spaDelayMs`.
- TOTP login `GET`/`POST`, 6-digit code validation, and non-echoing secret response.
- All four security trap routes plus `404` / `405` error handling.
