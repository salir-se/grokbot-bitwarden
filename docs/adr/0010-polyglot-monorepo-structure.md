# ADR-010: Polyglot Monorepo Architecture for Core Crates, Test Harnesses, and Companion Plugin

**Date**: 2026-12-02
**Status**: Accepted
**Technology Radar**: ADOPT
**Supersedes**: None
**Superseded by**: None

## Context and Problem Statement

The `grokbot-bitwarden` project spans multiple tightly coupled components:
- **Rust services & libraries**: hardened `ap-relay` (`ADR-007`), isolated `fill-executor` (`ADR-002`, `ADR-008`), shared protocol/crypto/ULID/TOTP types, and `fake-user-client` (FUC) for protocol testing.
- **TypeScript / Node.js packages**: Track 2 public Grok Bot MCP companion plugin (`plugin.json`, `mcp.json`, `SKILL.md`, Streamable HTTP server, `ui://` MCP App), `login-lab` HTTPS test site, and Playwright E2E + k6 load test suites.
- **Shared contracts & documentation**: JSON Schemas (`06-tool-contracts.md`), gRPC Protobuf definitions (`BitwardenProvider ↔ Fill Executor`), database migrations (`07-architecture.md` §7.2), IaC (`OpenTofu`/`Helm`), and the `docs/` specification/ADR/Well-Architected suite.

Splitting these into multiple repositories early would create version-skew friction between wire contracts, JSON Schemas, tests, and Rust/TypeScript implementations, slowing down iteration and complicating atomic contract changes.

## Decision Drivers

- **Atomic Contract Evolution**: Changes to JSON Schemas, Protobuf definitions, error codes, or `ap-relay` presence frames must update producers, consumers, and contract tests in a single PR.
- **Single-Laptop Local-First Ergonomics (`ADR-011`)**: Cloning one repository must be sufficient to boot and test the entire stack locally.
- **License Governance (`WA-SEC-06`, Marketplace Rules)**: Enforcing permissive-only licenses (Apache-2.0 / MIT / BSD; zero GPL/AGPL/LGPL) across both Rust and TypeScript is simpler and auditable from one root CI policy.
- **Optimal CI Execution Time (`ADR-012`)**: Monorepo layout must support clean path-based filtering so doc-only or single-language PRs skip unrelated builds.

## Considered Options

### Option 1: Single Polyglot Monorepo — Cargo Workspace + pnpm Workspace (Chosen)
- **Pros**: Atomic PRs across `proto/`, `schemas/`, Rust crates, TypeScript packages, and `docs/`; unified `justfile` developer experience; single license/security CI policy; zero cross-repo version pinning overhead.
- **Cons**: Requires disciplined path filtering in GitHub Actions (`ADR-012`) and clear top-level directory boundaries so Rust and Node toolchains do not bleed into each other.

### Option 2: Multi-Repo Split (`ap-relay`, `fill-executor`, `mcp-plugin`, `spec`)
- **Pros**: Independent release lifecycles and smaller individual checkouts.
- **Cons**: Constant contract drift between `schemas/`, `proto/`, `fake-user-client`, and `login-lab`; multi-PR dance for every protocol or schema change; harder local-first setup.

## Decision

We will organize the entire project in a **single polyglot monorepo** at `salir-se/grokbot-bitwarden` combining a root **Rust Cargo workspace** (`Cargo.toml`) and a **pnpm TypeScript workspace** (`pnpm-workspace.yaml`), with shared contracts and documentation at the root:

```text
grokbot-bitwarden/
├── .agents/skills/          # Installed project skills (adr-architect, brainstorming, well-architected, etc.)
├── .github/workflows/       # Path-filtered CI/CD & release-please workflows (ADR-012)
├── crates/                  # Rust Cargo workspace (Apache-2.0, zero GPL/AGPL)
│   ├── common/              # Shared ULIDs (bwc_/bwr_/bwg_/bwa_), error codes, TOTP RFC 6238, eTLD+1
│   ├── ap-relay/            # Hardened Agent Access relay + managed presence profile (ADR-007)
│   ├── fill-executor/       # Isolated Fill Executor daemon + local/cloud KMS + CDP driver (ADR-002/008)
│   └── fake-user-client/    # Scriptable Protocol v0 UserClient for CI & local dev (FUC)
├── packages/                # pnpm TypeScript workspace (MIT/Apache-2.0)
│   ├── login-lab/           # Local HTTPS test site (/simple, /two-step, /spa, /otp, /picker, etc.)
│   ├── mcp-plugin/          # Optional Track 2 public Grok Bot Streamable HTTP MCP + ui:// companion
│   └── e2e-tests/           # Playwright browser E2E + canary leak & contract tests
├── proto/                   # gRPC Protobuf contracts (BitwardenProvider <-> Fill Executor)
├── schemas/                 # Canonical JSON Schemas (draft 2020-12) extracted from 06-tool-contracts.md
├── migrations/              # PostgreSQL 16+ schema & pg_partman migrations
├── infra/                   # Local Docker Compose (ADR-011) + production OpenTofu/Helm
├── tests/load/              # k6 load & 24 h soak test scripts
├── docs/                    # Spec pack (spec/), ADRs (adr/), brainstorming/, analysis/, well-architected/
├── Cargo.toml               # Rust workspace root + workspace dependencies
├── deny.toml                # cargo-deny license (Apache-2.0/MIT/BSD only) & advisory policy
├── pnpm-workspace.yaml      # TypeScript workspace root
└── justfile                 # Unified local-first task runner (ADR-011)
```

## Consequences

### Positive Consequences
- Single `git clone` provides full code, contracts, test harnesses, and specification history.
- Schema and Protobuf contract drift is caught immediately on every PR.
- Unified `deny.toml` + `pnpm` license checks enforce zero GPL/AGPL/LGPL across the entire codebase.

### Negative Consequences
- Developers working only on TypeScript or only on docs still clone the full repo (mitigated by keeping binaries/assets out of git and using path-filtered CI).
- Must maintain clean version tagging for release artifacts (handled via `release-please` in `ADR-012`).

## Implementation Requirements

### Immediate Tasks
- [ ] Create root `Cargo.toml` workspace, `deny.toml`, `pnpm-workspace.yaml`, and `justfile` when scaffolding Phase 1.
- [ ] Extract canonical JSON Schemas from `docs/spec/06-tool-contracts.md` into `schemas/` and wire contract tests against them.
- [ ] Define `proto/fill_executor.proto` as the typed mTLS boundary (`INV-7`).

## Related ADRs
- [ADR-011](./0011-local-first-single-laptop-runtime.md) — Local-first single-laptop execution inside this monorepo.
- [ADR-012](./0012-github-actions-cicd-and-release-cycle.md) — Path-filtered CI/CD and release strategy for this monorepo.
- [ADR-001](./0001-agent-access-protocol-transport.md), [ADR-002](./0002-fill-executor-and-backend-abstraction.md), [ADR-007](./0007-self-hosted-hardened-ap-relay-with-presence.md).
