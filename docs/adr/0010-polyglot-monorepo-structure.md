# ADR-010: Single-Language Bun + TypeScript Monorepo Managed by `mise`

**Date**: 2026-12-02
**Status**: Accepted
**Technology Radar**: ADOPT
**Supersedes**: None
**Superseded by**: None

## Context and Problem Statement

The `grokbot-bitwarden` project spans multiple tightly coupled components:
- **Core protocol & security services**: hardened `ap-relay` (`ADR-007`), isolated `fill-executor` (`ADR-002`, `ADR-008`), shared protocol/crypto/ULID/TOTP/eTLD+1 types, and `fake-user-client` (FUC) for protocol testing.
- **Test harnesses & companion plugin**: `login-lab` HTTPS test site, Track 2 public Grok Bot Streamable HTTP MCP companion plugin (`plugin.json`, `mcp.json`, `SKILL.md`, `ui://` MCP App), and **Flashwright** E2E + k6 load test suites.
- **Shared contracts & documentation**: JSON Schemas (`06-tool-contracts.md`), database migrations (`07-architecture.md` §7.2), local/prod infrastructure (`infra/`), and the `docs/` specification/ADR/Well-Architected suite.

Splitting into multiple repositories or mixing Rust + TypeScript toolchains early adds build friction, slow CI compilation, and contract-drift overhead. Standardizing on **100% Bun + TypeScript** with **`mise`** for tool-version and task management gives one lockfile, one test runner, sub-minute CI, and single-laptop local-first ergonomics (`ADR-011`).

## Decision Drivers

- **Single Toolchain & Atomic Contracts**: One runtime (`bun`), one lockfile (`bun.lock`), native Bun formatting (`bun fmt`), native multi-threaded TypeScript checking (`bun check`), native testing (`bun test`), and one tool/task manager (`mise.toml`) — zero Biome, Prettier, or `tsc` dependencies.
- **Self-Documenting Packages**: Every workspace package under `packages/*` MUST contain a `README.md` documenting its responsibilities, C4 architecture overview (Mermaid), and how it is tested (enforced by `scripts/check-docs-links.ts`).
- **Single-Laptop Local-First Ergonomics (`ADR-011`)**: `mise install && bun install && mise run test` must work out of the box on any laptop with zero Rust/cloud setup.
- **Permissive-License Governance (`WA-SEC-06`, Marketplace Rules)**: Strictly MIT / Apache-2.0 / BSD dependencies (zero GPL/AGPL/LGPL), verified automatically in CI.
- **Optimal CI Execution Time (`ADR-012`)**: Sub-minute PR feedback using `jdx/mise-action` + `bun` caching and path-filtered jobs.

## Considered Options

### Option 1: 100% Bun + TypeScript Monorepo Managed by `mise` (Chosen)
- **Pros**: Single language (`TypeScript` strict mode) and single runtime (`Bun` latest); `Bun.serve` native WebSockets for `ap-relay`; built-in `bun:sqlite` for zero-Docker laptop mode; `bun test` + `bun build --compile` for single-file release binaries; pure-TS audited MIT crypto (`@noble/curves`, `@noble/ciphers`, `@noble/hashes`, `cbor-x`) for Protocol v0; `mise.toml` pins all tools and replaces separate task runners; `< 45 s` PR CI.
- **Cons**: JavaScriptCore is garbage-collected (immutable JS `string`s cannot be deterministically wiped like Rust `zeroize`), requiring strict `Uint8Array` secret buffers with `.fill(0)` + OS/container swap-off/`ulimit -c 0` (`INV-3`/`T-SEC-09`); requires CI interoperability tests against the pinned `aac` binary to prevent Protocol v0 wire drift.

### Option 2: Polyglot Rust (Cargo) + TypeScript (pnpm) Monorepo
- **Pros**: Direct reuse of upstream Rust `ap-client`/`ap-noise` and deterministic Rust `zeroize`.
- **Cons**: Two toolchains, two lockfiles, slower CI builds (3–5 min even with caching), and higher contributor friction. *(Note: `BitwardenProvider ↔ Fill Executor` remains cleanly decoupled behind a typed RPC boundary, so `fill-executor` can be re-implemented in Rust later without changing any other package if hardware-level deterministic wiping becomes mandatory.)*

## Decision

We will organize the entire project in a **single Bun + TypeScript monorepo** at `salir-se/grokbot-bitwarden`, with **`mise.toml`** controlling all pinned tool versions (`bun`, `biome`, etc.) and standardized developer tasks (`mise run lint`, `fmt`, `typecheck`, `test`, `check`, `dev`):

```text
grokbot-bitwarden/
├── .agents/skills/          # Installed project skills
├── .github/workflows/       # Path-filtered CI/CD & release-please workflows (ADR-012)
├── packages/                # Bun workspaces (TypeScript strict, MIT/Apache-2.0 only)
│   ├── common/              # ULIDs (bwc_/bwr_/bwg_/bwa_), ErrorCode, Protocol v0 Noise/CBOR, TOTP RFC 6238, eTLD+1
│   ├── ap-relay/            # Hardened Bun.serve WebSocket relay + managed presence profile (ADR-007)
│   ├── fill-executor/       # Isolated Fill Executor + LocalDevKms/CloudKms + CDP driver + Uint8Array TTL vault
│   ├── fake-user-client/    # Scriptable Protocol v0 UserClient (FUC) for local dev & CI
│   ├── login-lab/           # Local HTTPS test site (/simple, /two-step, /spa, /otp, /picker, etc.)
│   ├── mcp-plugin/          # Optional Track 2 public Grok Bot Streamable HTTP MCP + ui:// companion
│   └── e2e-tests/           # Flashwright browser E2E + T-SEC-01 canary & schema contract tests
├── schemas/                 # Canonical JSON Schemas (draft 2020-12) extracted from 06-tool-contracts.md
├── migrations/              # PostgreSQL 16+ schema & pg_partman migrations
├── infra/                   # Local Docker Compose (ADR-011) + production deployment manifests
├── docs/                    # Spec pack (spec/), ADRs (adr/), brainstorming/, analysis/, well-architected/
├── mise.toml                # Pinned tool versions (bun, lefthook, sops, age) & unified task runner
├── bunfig.toml              # Native Bun formatter (`[fmt]`) & runtime config (zero Biome/tsc)
├── tsconfig.base.json       # Shared strict TypeScript compiler config (consumed by `bun check`)
└── package.json             # Bun workspace root & scripts
```

### Secret-Memory Discipline in Bun/TypeScript
- Plaintext credentials (`password`, `totp`, `psk`, `seed`, `dek`) MUST be stored exclusively in `Uint8Array` buffers (never long-lived JS `string`s) and zeroized via `.fill(0)` on consume, TTL expiry, disconnect, or shutdown (`INV-3`).
- Containers run with swap disabled and `ulimit -c 0` (`INV-10`).

## Consequences

### Positive Consequences
- Single `mise install && bun install` onboarding on macOS and Linux laptops.
- Ultra-fast local and CI execution (`< 45 s` full PR checks).
- Shared TypeScript types between `ap-relay`, `fill-executor`, `fake-user-client`, `login-lab`, and `mcp-plugin`.

### Negative Consequences
- Best-effort heap zeroization compared to Rust (documented in `T-SEC-09`; mitigated by `Uint8Array.fill(0)` and container isolation, with an open RPC boundary if `fill-executor` ever migrates to Rust).
- Protocol v0 wire compatibility must be verified via automated interop tests against pinned `aac` (`v0.11.0`).

## Implementation Requirements

### Immediate Tasks
- [x] Create root `mise.toml`, `package.json` (Bun workspaces), `tsconfig.base.json`, and `biome.json`.
- [ ] Scaffold `packages/common`, `packages/ap-relay`, `packages/fill-executor`, `packages/fake-user-client`, and `packages/login-lab`.
- [ ] Add automated license audit in CI rejecting GPL/AGPL/LGPL packages.

## Related ADRs
- [ADR-011](./0011-local-first-single-laptop-runtime.md) — Local-first single-laptop execution via `mise` + Bun.
- [ADR-012](./0012-github-actions-cicd-and-release-cycle.md) — Path-filtered GitHub Actions CI/CD using `jdx/mise-action` + Bun.
- [ADR-001](./0001-agent-access-protocol-transport.md), [ADR-002](./0002-fill-executor-and-backend-abstraction.md), [ADR-007](./0007-self-hosted-hardened-ap-relay-with-presence.md).
