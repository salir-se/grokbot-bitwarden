# PR-Train Implementation Roadmap (`v0.1.0-rc.1`)

**Status:** Approved (aligned via `/grill-me` on 2026-12-02)
**Working Agreements:** [`AGENTS.md`](../../AGENTS.md)
**Target Release Candidate:** `v0.1.0-rc.1` (Track 1 Native Provider Stack + Track 2 Public Cloudflare MCP Companion)

---

## 1. Locked Execution Decisions

These six decisions govern every PR in the train (never deviate silently — surface any change explicitly before coding):

1. **Unified RC Scope:** Deliver **Track 1** (`ap-relay` + `fill-executor` + `e2e-tests`) and **Track 2** (`mcp-plugin`) together in one 12-PR train toward `v0.1.0-rc.1`. Real-vault production activation remains gated behind the feature flag (`credential_provider_bitwarden`, default off) until external fresh-human approval attestation and SpaceXSI platform boundaries are verified.
2. **Real GitHub PR per Step:** Each PR lives on its own branch (`feat/pr-NN-<slug>`), opens a real GitHub Pull Request via `gh pr create`, passes CI + user review, and merges to `main` before dependent PRs branch off it.
3. **Protocol v0 Interop Strategy (`PR-02`):** Implement `Noise_NNpsk2` + `XChaCha20-Poly1305` + CBOR using permissive-licensed `@noble/*` primitives validated against checked-in deterministic golden test vectors from upstream `bitwarden/agent-access` v0.11.0, plus an optional local `aac` smoke test when the binary is present (keeping CI 100% native Bun with zero Rust toolchain overhead).
4. **Local-First Cloudflare Development (Wave 2):** Develop and test `ap-relay` and `mcp-plugin` 100% locally via `wrangler dev` / Miniflare plus `wrangler deploy --dry-run` in CI until Cloudflare Account ID, D1, and KV IDs are provisioned for staging.
5. **Minimal Browser Control Surface (`PR-09` / `PR-11`):** Keep a raw, minimal Chrome DevTools Protocol (CDP) client inside the privileged `packages/fill-executor` daemon (zero Playwright dependency in the secret-holding process), while using Flashwright/Playwright exclusively inside `packages/e2e-tests` to launch and drive test browsers.
6. **Immediate Coverage & Discovery Inclusion:** Enforce the **>= 85% line/function coverage hard floor** (target **>= 95%**) in `mise run check` and CI `code-check` immediately, and include opt-in two-stage metadata discovery (`SearchBitwardenItems` / `PR-10`) inside `v0.1.0-rc.1`.

---

## 2. PR Dependency Graph

```mermaid
flowchart LR
  subgraph W1["Wave 1: Core Security, Crypto & Storage"]
    PR01["PR-01\nOrigin/eTLD+1, TOTP,\nSchema Validators"]
    PR02["PR-02\nNoise NNpsk2 + CBOR\n& Golden Vectors"]
    PR03["PR-03\nD1/SQLite Repo &\nRetention Queries"]
  end

  subgraph W2["Wave 2: Cloudflare Edge (ADR-013)"]
    PR04["PR-04\nap-relay Durable Object\nWebSocket Hibernation"]
    PR05["PR-05\nAuthenticated PeerStatus\n& Retention Cron"]
    PR06["PR-06\nTrack 2 mcp-plugin\nStreamable HTTP"]
  end

  subgraph W3["Wave 3: Host Fill Executor & Harnesses (ADR-008)"]
    PR07["PR-07\nFakeUserClient (FUC)\n& login-lab Fixtures"]
    PR08["PR-08\nKmsProvider, Transport\n& Grant RAM Vault"]
    PR09["PR-09\nFillBackend F1 Raw CDP\n& Broker Masking"]
  end

  subgraph W4["Wave 4: Discovery, Canary E2E & RC"]
    PR10["PR-10\nSearchBitwardenItems\n(ADR-014 / US-16)"]
    PR11["PR-11\nFull Canary & Security\nRegression E2E Suite"]
    PR12["PR-12\nOTel, Runbooks &\nv0.1.0-rc.1 Gate"]
  end

  PR01 --> PR02 --> PR03
  PR03 --> PR04 --> PR05
  PR01 --> PR06
  PR02 --> PR07 --> PR08 --> PR09
  PR03 --> PR08
  PR05 --> PR10
  PR09 --> PR10 --> PR11 --> PR12
  PR06 --> PR12
```

---

## 3. Detailed PR Train Specification

Every PR follows **strong TDD with BDD (`// Given` / `// When` / `// Then`)**, enforces **>= 85% coverage (target >= 95%)**, updates PRD + User Stories in the same PR for any user-visible change, registers cleanup issues for any new feature flag, and passes `mise run fmt && mise run check` locally before pushing.

### Wave 1 — Core Security, Crypto & Storage Primitives

#### `PR-01` — `feat/pr-01-common-origin-totp-validators`
- **Packages:** `packages/common`
- **Deliverables:**
  - Strict HTTPS origin normalizer & eTLD+1 registrable-domain matcher (rejects non-HTTPS, IP literals, `data:`/`file:`/`about:`, embedded userinfo, malformed ports).
  - RFC 6238 TOTP URI/seed classifier & 6-digit code generator using `SecretBytes` (never logs or returns raw seeds).
  - Runtime schema validators synced to [`schemas/*.schema.json`](../../schemas/README.md).
- **Tests:** BDD unit + contract tests (`>= 95%` coverage), negative origin/scheme/TOTP-seed-zeroization cases.

#### `PR-02` — `feat/pr-02-protocol-v0-noise-cbor`
- **Packages:** `packages/common`
- **Deliverables:**
  - Agent Access Protocol v0 wire codec: `Noise_NNpsk2` (`XChaCha20-Poly1305`), Ed25519 identity/challenge signing, and deterministic CBOR framing via permissive-licensed `@noble/*` packages.
  - Checked-in golden test vectors aligned to upstream `bitwarden/agent-access` v0.11.0 + optional local `aac` smoke test when `AAC_BIN` is set.
- **Tests:** Golden-vector contract tests, replay/nonce rejection, malformed CBOR rejection, `SecretBytes` zeroization checks.

#### `PR-03` — `feat/pr-03-d1-sqlite-repository`
- **Packages:** `packages/common`, `migrations/`
- **Deliverables:**
  - Adopt **Drizzle ORM (`drizzle-orm`) + Drizzle Kit (`drizzle-kit`)** (Apache-2.0) following [`docs/architecture/database-migrations.md`](../architecture/database-migrations.md): define the canonical SQLite/D1 schema in TypeScript (`drizzle-orm/sqlite-core`), configure `drizzle.config.ts` targeting `migrations/`, and generate/verify immutable SQL migrations.
  - Typed SQLite/D1 repository (`drizzle-orm/bun-sqlite` locally, `drizzle-orm/d1` on Cloudflare Workers) for `provider_connection`, `connection_key_material`, `credential_grant`, `credential_notification`, `credential_audit`, and `revoked_connection_ids`.
  - Optimistic concurrency (`state_version`) preventing Noise split-brain, transactional notification outbox writes, revocation tombstone fencing, and batched 90-day audit / 30-day grant retention purges.
- **Tests:** In-memory `bun:sqlite` + Drizzle integration tests covering migrations, concurrent transitions, revocation restore fencing, and batched purges.

---

### Wave 2 — Cloudflare Edge Infrastructure

#### `PR-04` — `feat/pr-04-ap-relay-durable-object`
- **Packages:** `packages/ap-relay`
- **Deliverables:**
  - `PeerRelayDurableObject` using Cloudflare WebSocket Hibernation API to forward `Noise_NNpsk2` ciphertext frames blindly.
  - Frame size guard (`65,535 B`), per-IP / per-fingerprint rate limiting, and `<= 5` concurrent connections per fingerprint fan-out cap.
- **Tests:** Unit + local `wrangler dev` / Miniflare integration tests for blind forwarding, frame-size rejection, and fan-out caps.

#### `PR-05` — `feat/pr-05-ap-relay-presence-and-cron`
- **Packages:** `packages/ap-relay`
- **Deliverables:**
  - Managed `PeerStatus` presence endpoint authenticated via Cloudflare Access mTLS + per-executor Ed25519 request signing scoped strictly to paired `(executor, user_client)` tuples.
  - Daily Cloudflare Cron Trigger executing batched D1 retention purges and KV cached status updates.
- **Tests:** Dummy-tenant negative auth tests (Executor A cannot query UserClient B's presence) and Cron purge integration tests.

#### `PR-06` — `feat/pr-06-mcp-plugin-streamable-http`
- **Packages:** `packages/mcp-plugin`
- **Deliverables:**
  - Track 2 non-secret Streamable HTTP MCP endpoints on Cloudflare Workers (pairing guidance, connection status check, `SEC-5` leaked-token redaction on all inputs/outputs).
- **Tests:** Contract, smoke, and leaked-token redaction tests (`T-SEC-03`).

---

### Wave 3 — Isolated Host-Side Fill Executor & Local E2E Harnesses

#### `PR-07` — `feat/pr-07-fake-user-client-and-login-lab`
- **Packages:** `packages/fake-user-client` (new, with C4 `README.md`), `packages/login-lab` (new, with C4 `README.md`)
- **Deliverables:**
  - Deterministic `FakeUserClient` (`FUC`) supporting approve, deny, timeout, locked, ambiguous, and `credential-discover` modes over `ap-relay`.
  - Local `login-lab` test site with standard login, multi-step SPA, TOTP, cross-origin iframe, GET-method form, and prompt-injection traps.
- **Tests:** Fixture smoke tests verifying every `login-lab` trap route and `FUC` response mode.

#### `PR-08` — `feat/pr-08-fill-executor-kms-transport-vault`
- **Packages:** `packages/fill-executor`
- **Deliverables:**
  - `KmsProvider` (1 regional CMK wrapping per-connection DEKs cached in zeroized `SecretBytes` RAM; `LocalDevKms` hard-blocked when `APP_ENV=production`).
  - `AgentAccessTransport` with independent hard timeouts (mitigating upstream `#161` SDK hangs).
  - Owner/conversation/agent-bound Grant RAM Vault with monotonic TTL expiry, restart reconciliation (`SUBMISSION_UNKNOWN` / `GRANT_GONE`), and immediate zeroization on fill/cancel/disconnect.
- **Tests:** BDD unit + restart reconciliation + cross-owner `GRANT_GONE` negative tests.

#### `PR-09` — `feat/pr-09-fill-backend-f1-raw-cdp`
- **Packages:** `packages/fill-executor`
- **Deliverables:**
  - Minimal raw CDP client over Unix socket/WebSocket behind `FillBackend` F1 (`Input.insertText`), enforcing exact HTTPS origin + eTLD+1 checks, visible/enabled `input[type=password]` checks, document/frame pinning, screenshot/DOM masking during fill, concurrent `FILL_IN_PROGRESS` locking, single-submit consumption, and residue clearing on failure.
- **Tests:** Flashwright integration tests against `login-lab` covering happy path, `<= 2.5 s` SPA wait, cross-origin iframe rejection, GET-form rejection, and concurrent fill locking.

---

### Wave 4 — Two-Stage Discovery, Canary E2E & Release Candidate

#### `PR-10` — `feat/pr-10-search-bitwarden-items`
- **Packages:** `packages/fill-executor`, `packages/common`, `docs/spec/`
- **Deliverables:**
  - Opt-in per-connection (`allow_item_name_discovery`, default `false`) `SearchBitwardenItems` returning ephemeral `bwi_<ULID>` handles (`<= 300 s`, max 10 items, `<= 30` queries/h, control-char sanitized `name`, registrable `hosts[]` only) wired into `RequestBitwardenLogins` (`item_ref`) with `FEATURE_UNAVAILABLE` fallback on stock Protocol v0.
  - Feature-flag cleanup issue registered for `allow_item_name_discovery`.
- **Tests:** Full BDD acceptance tests covering `AC-16.1..AC-16.5`.

#### `PR-11` — `feat/pr-11-canary-e2e-security-suite`
- **Packages:** `packages/e2e-tests`
- **Deliverables:**
  - Full automated security regression suite against self-hosted Vaultwarden + `login-lab` + `FUC` + Flashwright: canary password/TOTP zero-leak verification across tool outputs, logs, DB, and transcripts (`T-SEC-01`), prompt-injection host-mismatch trap (`T-SEC-06`), denial-pause rate limiting (`SEC-11`), and `APPROVAL_POLICY_UNVERIFIED` gate verification (`SEC-2`).
- **Tests:** Full `mise run test:e2e` passing locally and in GitHub Actions `e2e.yml`.

#### `PR-12` — `feat/pr-12-observability-runbooks-rc1`
- **Packages:** `packages/ap-relay`, `packages/fill-executor`, `docs/runbooks/`, `.github/workflows/`
- **Deliverables:**
  - `SEC-1`-safe Tail Worker / OpenTelemetry structured telemetry (`gen_ai.conversation.id`, `gen_ai.tool.call.id`), SLO burn-rate alert configs, and the 5 operational runbooks (`RB-RELAY-01`, `RB-DESYNC-01`, `RB-CANARY-01`, `RB-KILL-01`, `RB-KMS-01`).
  - Verified `wrangler deploy --dry-run` in CI and registered cleanup issue for `credential_provider_bitwarden`.
- **Outcome:** Repository ready for `release-please` to cut **`v0.1.0-rc.1`**.
