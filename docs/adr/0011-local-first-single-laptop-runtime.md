# ADR-011: Local-First Single-Laptop Execution Architecture

**Date**: 2026-12-02
**Status**: Accepted
**Technology Radar**: ADOPT
**Supersedes**: None
**Superseded by**: None

## Context and Problem Statement

Production deployment of `grokbot-bitwarden` involves cloud KMS (`ADR-003`), multi-AZ Valkey (`WA-REL-02`), PostgreSQL 16+ (`WA-PERF-03`), hardened `ap-relay` (`ADR-007`), an isolated Fill Executor (`ADR-002`, `ADR-008`), and a Chromium browser. If running or testing the system requires live cloud accounts, remote KMS keys, or external relays, developer iteration stalls, security tests (`T-SEC-01`, `T-SEC-05b`) become painful to run locally, and offline/laptop development becomes impossible.

At the same time, local-dev conveniences (such as a software KMS mock or in-memory relay backplane) must **never** be activatable in production or weaken security invariants (`SEC-1..19`, `INV-1..10`).

## Decision Drivers

- **Zero-Cloud Laptop Bootability**: Any developer on a single macOS or Linux laptop (16 GB RAM) must be able to run the full Connect → Request → Approve → Fill → Audit → Canary-Scan flow end-to-end with one command (`mise run dev`) and zero cloud credentials.
- **Production Parity via Adapter Interfaces**: Local and production modes execute the exact same TypeScript protocol, Noise cryptography, state machines, and browser fill code, swapping only infrastructure adapters.
- **Fail-Closed Production Safety**: Local-only dev adapters (`LocalDevKms`, plaintext `ws://` dev relay) must hard-fail if `NODE_ENV=production` / `GROKBOT_ENV=production`.
- **Fast Feedback Loop**: `mise run test` (`bun test`) runs unit + protocol + canary tests in `< 2 s`; full Docker Compose stack boots in `< 15 s`.

## Considered Options

### Option 1: Hexagonal TypeScript Adapter Interfaces + `mise` Tasks + Docker Compose (Chosen)
- **Pros**: Two local tiers — **Tier 0 zero-Docker** (`bun:sqlite` + in-memory relay backplane + `LocalDevKms` booting in `< 2 s`) and **Tier 1 full stack** (`docker compose -f infra/compose.local.yaml` with PostgreSQL 16 + Valkey 8); identical Bun business logic in dev and prod; clean runtime guards block dev mocks in production.
- **Cons**: Requires maintaining `LocalDevKms` and `InMemoryBackplane` alongside cloud/Valkey implementations.

### Option 2: Cloud-Dev / Remote Sandbox Only
- **Pros**: No local mocks needed.
- **Cons**: Violates local-first principle; requires cloud IAM/credentials per developer; breaks offline work and slows test loops.

## Decision

We adopt a **"Local-First" execution principle**: every component in the Bun monorepo (`ADR-010`) MUST be runnable and testable on a single developer laptop without cloud accounts or external network dependencies.

1. **Pluggable TypeScript Adapter Interfaces:**
   - `KmsProvider`: `LocalDevKms` (ephemeral random 32-byte `Uint8Array` key in RAM; **hard-rejected if `GROKBOT_ENV=production`**) vs. `CloudKmsProvider` (AWS/GCP KMS in prod).
   - `RelayTransport`: `Cloudflare Durable Objects` (`wrangler dev` locally and Cloudflare Edge in prod — zero Valkey/Redis needed, `ADR-013`) + `Bun.serve` fallback for unit tests.
   - `MetadataStore`: **SQLite everywhere** — `bun:sqlite` / `wrangler d1 --local` on the laptop, **Cloudflare D1** in production (1:1 SQL dialect parity, zero PostgreSQL needed).
   - `BrowserTransport`: local Chromium CDP over Unix domain socket (`/tmp/grokbot-dev-cdp.sock`) matching the host-only Unix socket contract of `ADR-008`.
2. **Zero-Docker Default + Optional E2E Vault (via `mise.toml` tasks):**
   - **Default — Zero-Docker (`mise run test` / `wrangler dev`):** Runs `ap-relay` (local Durable Objects + D1 + KV via `wrangler dev`), `mcp-plugin`, `fill-executor` (`LocalDevKms` + `bun:sqlite`), `fake-user-client`, and `login-lab` natively on the laptop in `< 2 s` with **no Postgres, no Valkey, and no Docker**.
   - **Optional Real-Vault E2E (`mise run dev:e2e`):** `docker compose -f infra/compose.local.yaml up -d` starts a single ~20 MB `Vaultwarden` container (`127.0.0.1:8088`) for real `bw` CLI + `aac listen` E2E tests against a throwaway vault.
3. **Sample-Data-Only Real-Vault Lab:** Developers testing with real `aac listen` locally MUST use the local `Vaultwarden` container or `aac listen --provider example` (`ADR-006`).

## Consequences

### Positive Consequences
- Instant onboarding: `git clone` → `mise install && bun install && mise run check` works on any laptop in under a minute.
- Security tests (`T-SEC-01` canary leak, `T-SEC-04` replay, `T-SEC-05b` CDP isolation) run locally before every PR.
- Zero external cloud bills during development.

### Negative Consequences
- Must maintain `SqliteStore` / `InMemoryBackplane` / `LocalDevKms` adapters alongside production Postgres / Valkey / Cloud KMS adapters.

## Implementation Requirements

### Immediate Tasks
- [x] Configure `mise.toml` tasks (`lint`, `fmt`, `typecheck`, `test`, `check`, `dev:infra`, `dev:down`).
- [x] Add `infra/compose.local.yaml` (PostgreSQL 16 + Valkey 8).
- [ ] Enforce fail-closed production guard rejecting `LocalDevKms` and `ws://` when `GROKBOT_ENV=production`.

## Related ADRs
- [ADR-010](./0010-polyglot-monorepo-structure.md) — Bun + TypeScript monorepo managed by `mise`.
- [ADR-012](./0012-github-actions-cicd-and-release-cycle.md) — CI runs `mise run check` and Tier 1 E2E.
- [ADR-003](./0003-kms-envelope-encryption-pairing-session-keys.md), [ADR-007](./0007-self-hosted-hardened-ap-relay-with-presence.md), [ADR-008](./0008-browser-cdp-control-plane-isolation.md).
