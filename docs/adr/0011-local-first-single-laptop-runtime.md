# ADR-011: Local-First Single-Laptop Execution Architecture

**Date**: 2026-12-02
**Status**: Accepted
**Technology Radar**: ADOPT
**Supersedes**: None
**Superseded by**: None

## Context and Problem Statement

Production deployment of `grokbot-bitwarden` involves cloud KMS (`ADR-003`), multi-AZ Valkey/Redis (`WA-REL-02`), PostgreSQL 16+ (`WA-PERF-03`), hardened `ap-relay` (`ADR-007`), an isolated Fill Executor (`ADR-002`, `ADR-008`), and a Chromium browser. If running or testing the system requires live cloud accounts, remote KMS keys, or external relays, developer iteration stalls, security tests (`T-SEC-01`, `T-SEC-05b`) become painful to run locally, and offline/laptop development becomes impossible.

At the same time, local-dev conveniences (such as a software KMS mock or in-memory relay backplane) must **never** leak into production builds or weaken security invariants (`SEC-1..19`, `INV-1..10`).

## Decision Drivers

- **Zero-Cloud Laptop Bootability**: Any developer on a single macOS or Linux laptop (16 GB RAM) must be able to run the full Connect → Request → Approve → Fill → Audit → Canary-Scan flow end-to-end with one command and zero cloud credentials.
- **Production Parity via Trait Boundaries**: Local and production modes must execute the exact same protocol, Noise cryptography, state machines, and browser fill code, swapping only infrastructure adapters.
- **Fail-Closed Production Safety**: Local-only dev adapters (`LocalDevKms`, self-signed `login-lab` CA) must be impossible to activate accidentally in production.
- **Fast Feedback Loop**: Unit and protocol tests run natively in milliseconds (`cargo nextest`); full E2E stack boots in `< 15 s` locally.

## Considered Options

### Option 1: Hexagonal Adapter Traits + `just` / Docker Compose Local Stack (Chosen)
- **Pros**: Full stack runs on one laptop (both native Rust binaries + lightweight Docker Compose for Postgres/Valkey, or zero-Docker in-memory mode for fast protocol dev); identical Rust business logic in dev and prod; clean compile-time + runtime guards prevent dev mocks in prod.
- **Cons**: Requires maintaining `LocalDevKms` and `InMemoryBackplane` alongside cloud/Valkey implementations.

### Option 2: Cloud-Dev / Remote Sandbox Only (Staging KMS + Remote Relay)
- **Pros**: No local mocks needed.
- **Cons**: Violates local-first principle; requires cloud IAM/credentials per developer; breaks offline work; slows down test loops and risks mixing dev/prod secrets.

## Decision

We adopt a **"Local-First" execution principle**: every component in the monorepo (`ADR-010`) MUST be runnable and testable on a single developer laptop without cloud accounts or external network dependencies.

1. **Pluggable Infrastructure Traits (Production Parity):**
   - `KmsProvider` trait: `LocalDevKms` (ephemeral random 32-byte key in RAM or local dev-only keyfile; **gated behind `#[cfg(feature = "local-dev")]` and rejected if `ENV=production`**) vs. `CloudKmsProvider` (AWS/GCP/Azure KMS in prod).
   - `RelayBackplane` trait: `InMemoryBackplane` (single-process laptop default, zero external deps) vs. `ValkeyBackplane` (multi-AZ production HA, `WA-REL-02`).
   - `BrowserTransport` trait: local Chromium CDP over Unix domain socket (`/tmp/grokbot-dev-cdp.sock`) matching the host-only Unix socket contract of `ADR-008`.
2. **Two Local Execution Tiers (via root `justfile`):**
   - **Tier 0 — Native Zero-Docker (`just dev-fast`):** Runs `ap-relay` (in-memory backplane) + `fill-executor` (`LocalDevKms`, SQLite/in-memory store or local Postgres) + `fake-user-client` + `login-lab` (local HTTPS with ephemeral dev CA) directly on the laptop in `< 3 s`.
   - **Tier 1 — Full Production-Like Local Stack (`just dev-up`):** `docker compose -f infra/compose.local.yaml up` boots PostgreSQL 16 (with `pg_partman` migrations), Valkey 8, `ap-relay`, `fill-executor`, `login-lab`, and optional OpenTelemetry collector (`otel-lgtm` / Jaeger) on one laptop (`< 1.5 GB` total RAM).
3. **Sample-Data-Only Local Real-Vault Lab:** Developers testing with real `aac listen` locally MUST use a throwaway sample vault or `aac listen --provider example` (`ADR-006`), pointed at `ws://127.0.0.1:8080` (dev-only) or local TLS `wss://localhost:8443`.
4. **Hard Production Guard:** Release binaries built by CI (`ADR-012`) MUST compile with `--no-default-features` (excluding `local-dev`), guaranteeing `LocalDevKms` and `ws://` plaintext relay support do not exist in production artifacts.

## Consequences

### Positive Consequences
- Instant onboarding: `git clone` → `just test` / `just dev-up` works on any laptop in minutes.
- Security tests (`T-SEC-01` canary leak, `T-SEC-04` replay, `T-SEC-05b` CDP isolation) run locally before every PR.
- Compile-time feature gating ensures zero risk of `LocalDevKms` leaking into production binaries.

### Negative Consequences
- Slight engineering overhead to maintain trait abstractions (`KmsProvider`, `RelayBackplane`) and `infra/compose.local.yaml`.
- Laptop Linux/macOS differences for `mlock` / `PR_SET_DUMPABLE` require OS-conditional wrappers (strictly enforced on Linux prod, best-effort warning on macOS dev).

## Implementation Requirements

### Immediate Tasks
- [ ] Add root `justfile` with standard targets: `just setup`, `just dev-fast`, `just dev-up`, `just test`, `just test-sec`, `just lint`, `just clean`.
- [ ] Add `infra/compose.local.yaml` (PostgreSQL 16, Valkey 8, `login-lab`, local OTel).
- [ ] Enforce compile-time `#[cfg(feature = "local-dev")]` gating on `LocalDevKms` and non-TLS dev relay URLs.

## Related ADRs
- [ADR-010](./0010-polyglot-monorepo-structure.md) — Monorepo layout supporting one-command local boot.
- [ADR-012](./0012-github-actions-cicd-and-release-cycle.md) — CI verifies both local-dev tests and production `--no-default-features` release builds.
- [ADR-003](./0003-kms-envelope-encryption-pairing-session-keys.md), [ADR-007](./0007-self-hosted-hardened-ap-relay-with-presence.md), [ADR-008](./0008-browser-cdp-control-plane-isolation.md).
