# `@salir/gbb-e2e-tests`

End-to-end, real-vault, browser-fill, lifecycle-recovery, and security-canary verification harness for `grokbot-bitwarden` ([`09-test-plan.md`](../../docs/spec/09-test-plan.md), [`testing-strategy.md`](../../docs/architecture/testing-strategy.md)).

## Responsibilities

1. **Canary & Security Regression Suite (`test/security-canary.e2e.test.ts`)**:
   - **`T-SEC-01` Canary Password + TOTP Zero-Leak**: Runs distinct `CNRY-<random>` passwords and TOTP seeds (`JBSWY3DPEHPK3PXP` + computed 6-digit RFC 6238 code) via `FakeUserClient` + `ap-relay` + restricted Chromium MV3 `BrowserHost` / `Receiver` + `OpaqueController` + `LocalKeyAuthority` against `login-lab`, asserting zero canary occurrences across tool outputs, private IPC wire frames, CDP events, SQLite DB tables/files, and transcripts.
   - **`T-SEC-06` Prompt-Injection Host-Mismatch Trap**: Exercises `login-lab`'s `/trap/prompt-injection` and cross-origin traps, proving `HOST_MISMATCH` rejection before any peer/UserClient request or browser input.
   - **`SEC-11` Denial-Pause Rate Limiting**: Triggers five consecutive explicit `FakeUserClient` denials to verify `RATE_LIMITED` pause enforcement, bounded 600 s expiry, and owner `resumeRequests()`.
   - **`SEC-2` `APPROVAL_POLICY_UNVERIFIED` Gate**: Verifies stock/cached/unverified approval profiles (`auto_approve_cached` / `fresh_approval_verified: false`) reject fail-closed with `APPROVAL_POLICY_UNVERIFIED` (`next_action: "use_secure_form"`) and zeroize returned secrets without dispatching fills.
2. **Lifecycle & Recovery Suite (`test/lifecycle-recovery.e2e.test.ts`)**:
   - **`T-EXP-04` MV3 Service Worker Suspension / Restart**: Forces real Chromium MV3 service worker termination/restart via CDP and verifies old epochs and old grants are fenced without reconstructing secrets from storage.
   - **Polling Stop Conditions**: Verifies automatic and explicit status polling stops immediately on final approval, denial, revocation, or timeout.
   - **Wrong Artifact / Epoch / Owner Rejection**: Verifies fail-closed rejection on hash/authority mismatch before browser launch and `401`/`403` on bad tokens, stale epochs, or foreign owners.
   - **`T-FIL-10` Lost Fill Acknowledgment (`SUBMISSION_UNKNOWN`)**: Drops the fill receipt after browser submission and verifies `SUBMISSION_UNKNOWN` / `ask_user` persists across SQLite snapshot restoration without replay.
   - **`T-SEC-10` / `T-SEC-15` Cleanup Quarantine**: Verifies unconfirmed target destruction keeps browser observations (`dom`, `screenshot`, `accessibility`) and generic browser input quarantined.
3. **Real-Vault & Schema Smoke Checks (`test/e2e-smoke.test.ts`, `test/migrations.test.ts`)**: Exercises SQLite/D1 migrations and optional self-hosted **Vaultwarden** container health/config checks gated on `E2E_VAULTWARDEN_URL` (`infra/compose.local.yaml`, `127.0.0.1:8088`).
4. **CI/CD E2E Lane**: Executed on demand, on PRs labeled `run-e2e`, and nightly via [`.github/workflows/e2e.yml`](../../.github/workflows/e2e.yml) with pinned Chrome for Testing (`setup-cft`). Disposable Vaultwarden stays local and is not a production Bitwarden vault.

## Architecture Overview (C4 Deployment / E2E Topology)

```mermaid
flowchart LR
  classDef runner fill:#1168BD,stroke:#0B4884,color:#FFFFFF
  classDef sut fill:#438DD5,stroke:#2E6295,color:#FFFFFF
  classDef ext fill:#999999,stroke:#6B6B6B,color:#FFFFFF

  subgraph E2E_NODE["E2E Harness: packages/e2e-tests (Bun Test + BrowserHost CDP)"]
    SEC["[Component] security-canary.e2e.test.ts\nT-SEC-01, T-SEC-06, SEC-11, SEC-2"]:::runner
    LIFE["[Component] lifecycle-recovery.e2e.test.ts\nT-EXP-04, T-FIL-10, T-SEC-10/15, stop polls"]:::runner
  end

  subgraph SUT["Local System Under Test (Zero Cloud Required)"]
    COMMON["[Library] packages/common\nTOTP, Noise, SQLite Repo, Redaction"]:::sut
    RELAY["[Worker] packages/ap-relay\nwrangler dev (Local Durable Objects)"]:::sut
    CTRL["[Controller] packages/fill-executor\nOpaqueController + BrowserHost CDP"]:::sut
    RCV["[Extension] packages/browser-receiver\nRestricted Chromium MV3 Receiver"]:::sut
    AUTH["[Authority] packages/key-authority\nLocalKeyAuthority + Fill Witness"]:::sut
    FUC["[Fixture] packages/fake-user-client\nCanary Vault + Approval Policy Modes"]:::sut
    LAB["[Fixture] packages/login-lab\nLocal HTTP/HTTPS Sign-In & Trap Server"]:::sut
    VW[("[Container] Vaultwarden Alpine\n127.0.0.1:8088 (E2E_VAULTWARDEN_URL)")]:::ext
  end

  SEC --> COMMON
  LIFE --> COMMON
  SEC --> CTRL
  LIFE --> CTRL
  CTRL --> RELAY
  CTRL --> RCV
  CTRL --> AUTH
  RELAY --> FUC
  RCV --> LAB
  SEC -.->|"Gated on E2E_VAULTWARDEN_URL"| VW
```

## How We Test It

```bash
# 1. Run the PR-11 E2E & security regression suite locally (no Docker required)
bun test packages/e2e-tests

# 2. Start the optional local self-hosted Vaultwarden E2E container (127.0.0.1:8088)
mise run dev:e2e

# 3. Run the full E2E suite including Vaultwarden checks (sets E2E_VAULTWARDEN_URL)
bun run test:e2e

# 4. Tear down the E2E container when finished
mise run dev:down
```

- During fast workspace verification (`bun run verify` / `bun test`), tests gated on `E2E_VAULTWARDEN_URL` skip cleanly while the full local BrowserHost/Chromium/Wrangler/FUC security and lifecycle tests execute end-to-end.
- In GitHub Actions, [`.github/workflows/e2e.yml`](../../.github/workflows/e2e.yml) provisions pinned Chrome for Testing (`./.github/actions/setup-cft`), starts Vaultwarden (`--wait`), runs `bun run test:e2e` and both disposable Docker vault journeys, and cleans up both containers and `CHROMIUM_FIXTURE_DIR` in `if: always()`.

## Test execution and timings

The required CI pyramid now runs browser, security canary and chaos cases as independent jobs, with Vaultwarden probes provisioned in the integration lane. The browser lane and the shared source verification workflow require the two Docker vault journeys. The scheduled/manual E2E workflow remains additional qualification. `bun run test` executes the complete serial inventory; scoped `test:<layer>` commands and `.output/test-performance/` evidence expose every result above 100 ms. The load/soak job explicitly reports that its suite is not implemented.

## Isolated hosted delivery qualification

The trusted hosted profile has its small unit/browser suites beside their production packages, so installation, fake browser APIs, real page layouts/frames, pairing, consent, encrypted delivery and receipt/lifecycle failures can be repeated independently. Use the [command and evidence matrix](../../docs/architecture/testing-strategy.md#hosted-delivery-tests-run-the-smallest-relevant-slice-first) before running a full journey.

`bun run test:docker-vault` runs the existing real-vault actor/driver qualification. `bun run test:docker-hosted` instead composes the actual owner page, local Worker/DO, metadata MCP and installable trusted receiver through their network channels, with real disposable Vaultwarden and Docker Chrome. Both require the preprovisioned immutable images and owned cleanup documented in [the Docker decision](../../docs/adr/0041-trusted-agent-browser-docker-qualification.md). Ordinary test runs may skip opt-in scenarios; a skip is no execution evidence, and the dedicated runner fails on missing prerequisites.

`bun run test:docker-oidc` runs the entire local hosted journey with an additional [disposable Keycloak provider](../login-lab/README.md), separate OTP page and independently checked application session. The dedicated command requires an executed passing OIDC case and refuses deployed overrides.

These use scripted owner decisions and local website/upstream fixtures. Record deployed staging separately at the actual source/build/extension revision. Physical phone notification receipt, actual Grok installation and live public website authentication need their own observations. Input success, form submission and signed-in state are distinct. The trusted-browser profile does not satisfy protected native observation-isolation canaries, which remain required for that separate profile.

### Public-page visual regressions

`test/install-layout.browser.test.ts` serves the actual default/staging install builds and compares their connection heroes and setup sections to reviewed PNG baselines with pinned Docker Chrome and bundled fonts at desktop and mobile dimensions. It checks column placement, bounded preview height, overflow, full copied text and real keyboard scrolling. Two additional cases render the actual access-page HTML, style, fonts and local logo with a deterministic connected/pending-request DOM fixture; they check approval placement, centered connection controls and the device card. This fixture does not unlock a vault or qualify authentication, QR redemption or transport. One browser process serves all six cases. See the [site's local commands and baseline policy](../../sites/gbb/README.md#rendered-layout-regressions); physical-device compatibility remains a separate check.

The hosted Docker journey additionally discovers two matching Bitwarden accounts using temporary metadata-only handles, selects the item containing TOTP, exercises manual and one-hour automatic fills, checks read-only automatic activity and verifies Stop restores explicit consent. Versioned receiver filenames and installed build display have separate packaging and Docker popup checks for fast iteration.
