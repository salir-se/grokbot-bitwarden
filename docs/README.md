# Documentation Index — Grok Bot Bitwarden Integration

All project documentation lives under `docs/`:

- **[GBB tutorial production](tutorials/README.md)** — Versioned film source, isolated media tooling, reusable music and review/publication boundaries.

- **[Website compatibility handoff](analysis/compatibility-handoff.md)** — Field-selection results for 100 sign-in paths, unresolved screens and next checks.
- **[Extension-delivery checkpoint](plan/extension-delivery-implementation.md)** — Tested components, outstanding hosted adapters, and qualification order.
- **[Website-passkey design](architecture/website-passkeys.md)** — Owner-side signing, trusted browser requests, proxy coexistence, and current unavailable capability.

- **[Project Vocabulary Index](vocabulary/README.md)** — Canonical domain names, naming rules, topic shards (`docs/vocabulary/`), and collision map (adapted from `salir-se/salir`).
- **[Architecture & Hosting Ownership Map](architecture/hosting-map.md)** — C4 Model Mermaid diagrams & ownership matrix showing where our code runs, who hosts each component (Cloudflare vs. SpaceXSI vs. User Device vs. Laptop), and secret boundaries.
- **[Security Audit & Design Verification Report](reviews/security-audit/design-and-foundation-verification.md)** — Boundary-driven security verification using `cloudflare/security-audit-skill` (4 confirmed foundation findings + 4 `needs_validation` runtime/cloud gates).
- **[PR-Train Implementation Roadmap (`v0.1.0-rc.1`)](plan/pr-train-roadmap.md)** — Retained numbered delivery steps plus the new PR-08a capability proof; user-requested extension target, dependency graph and per-PR evidence gates, with native production approval still open.

**Start here for the selected user journey:** [Temporary browser-session access and optional persistent local CLI](architecture/browser-session-access.md). Cloudflare hosts the webpage/authenticated MCP; the open owner page holds vault-unlocking authority. [Proposed ADR-029](adr/0029-browser-session-primary-and-local-cli-access.md), [BSA requirements](spec/04-requirements.md#45-primary-browser-session-and-local-cli-access), [US-26/27](spec/05-user-stories-acceptance.md#us-26-temporary-browser-session-access-primary-journey) and [the test matrix](spec/09-test-plan.md#primary-access-journey-qualification--proposed) distinguish the selected design from implemented support.

## 0. Engineering & Security Standards (`docs/architecture/`)
Adopted from `salir-se/salir` and tailored to `grokbot-bitwarden` (Bun + `mise` + Cloudflare + `sops`/`age` + Flashwright):
- [Environment Configuration Principles](architecture/environment-configuration.md) — `APP_ENV` vs `CONFIG_PROFILE`, `.env.example.d/*.env` registry, `arktype` validation, masking, and expand→migrate→contract rules
- [CI/CD Map](architecture/ci-cd.md) — every workflow, its trigger and job graph, shared setup, failure codes and required status checks
- [Candidate Proposal Runbook](architecture/release-candidates.md) — pinned RC-only draft proposals, repository permission restriction and separate artifact publication gates
- [npm Trusted Publishing](architecture/npm-trusted-publishing.md) — OIDC publication of the mcp, browser extension, and cli packages from `npm-release.yml`
- [Chrome Web Store Publishing](architecture/chrome-web-store-publishing.md) — receiver delivery from release tags, one-time Google setup and recovery
- [Environment & Secrets Runbook](architecture/environment-and-secrets.md) — Project-unique `.secrets/age.key`, `secrets/*.enc.json`, `mise` env switching, `wrangler deploy --secrets-file`, and rotation
- [Security Principles (OWASP ASVS 5.0 / CASA Tier 2)](architecture/security-principles.md) — 8 north-star engineering controls mapped to `packages/common` and `SEC-1..19`
- [Security & Resilience Principle Catalogue (190 principles)](architecture/security-principle-catalogue.md) — ISO 27001 / DORA / NIST CSF v2 / CIS v8 / AI-01..AI-12 reference catalogue (verbatim for `MET-07` traceability)
- [Database Safety: Expand → Migrate → Contract](architecture/database-migrations.md) — Rollback-safe SQLite / Cloudflare D1 migrations, immutable SQL history, D1 Time Travel + `revoked_connection_ids` restore safety, and batched retention purges
- [Testing Strategy](architecture/testing-strategy.md) — Bun test + Flashwright + Vaultwarden pyramid, 8 Outcome Test Rules, atomic order-independence, and 300 ms / silent-pass suite health invariants

## 1. Specification Pack (`docs/spec/`)
- [Specification Overview](spec/README.md) — Implementer brief, constraints, assumptions register, glossary
- [01 — References](spec/01-references.md)
- [02 — Current State](spec/02-current-state.md)
- [03 — PRD](spec/03-prd.md)
- [04 — Requirements (FR / NFR / SEC)](spec/04-requirements.md)
- [05 — User Stories & Acceptance Criteria](spec/05-user-stories-acceptance.md)
- [06 — Tool Contracts & JSON Schemas](spec/06-tool-contracts.md)
- [07 — Architecture, Data Model, Flows & Invariants](spec/07-architecture.md)
- [08 — ADRs (pointer to the ADR index)](spec/08-adrs.md)
- [09 — Test Plan & Definition of Done](spec/09-test-plan.md)
- [10 — Interim Plan & Feature Request](spec/10-interim-and-feature-request.md)
- [11 — Gap Analysis & Primary-Source Research (G-01..G-21)](spec/11-gap-analysis-and-research.md)
- [12 — Requirements Resolution, Traceability & Decision Gates (v4 alignment)](spec/12-requirements-resolution.md)
- [13 — Extension-Backed Approved-Item Autofill](spec/13-extension-autofill-profile.md) — receiver secret ownership, opaque host operations, capability proof and acceptance mapping
- [Single-File Full Specification (generated mirror)](bitwarden-grokbot-spec.md)

The v4 target remains a proposed first-party integration. The functional local profile now implements receiver bootstrap/protocol/grants with a compiled opaque controller and independently managed authority/Browser Host. Form input and browser observation exclusion are PR-09; opt-in discovery is PR-10. The restricted receiver owns approved items; private CDP controls only the extension worker and trusted metadata. No automatic host-plaintext fallback exists. Read the [authority and delivery boundary](spec/README.md#authority-and-delivery-boundary) and [remaining activation gates](spec/12-requirements-resolution.md#essential-decision-bundles) before treating local evidence as production qualification.

## 2. Architecture Decision Records (`docs/adr/`)
Extracted and structured via the `adr-architect` skill:
- [ADR Index, Technology Radar & Dependency Graph](adr/README.md)
- `ADR-001` through `ADR-009` (Proposed — explicit ADRs + triggered architecture ADRs for self-hosted `ap-relay`, browser CDP isolation, and `CredentialProvider` abstraction)
- The [connection-gateway decision](adr/0015-authenticated-relay-connection-gateways.md) is Accepted: it was delivered by [merged relay PR #11](https://github.com/salir-se/grokbot-bitwarden/pull/11).
- [ADR-016 — Extension-backed approved-item target](adr/0016-extension-backed-approved-item-autofill.md) is Proposed: user-requested direction, unapproved production activation. On acceptance it supersedes only affected clauses in immutable Accepted ADRs.
- `ADR-010` through `ADR-014` (Accepted — Bun + TypeScript monorepo via `mise`, local-first single-laptop execution, GitHub Actions CI/CD + `lefthook`, Cloudflare-first production infrastructure, and two-stage metadata discovery vs. permission-gated secret release)

## 3. Archive (historical, not maintained)

Finished handoffs, the early brainstorming analysis and dated snapshots live in the [archive](archive/README.md). They are kept for history and are not updated.

## 4. Platform Integration Analysis (`docs/analysis/`)
- [Grok Bot Platform Integration Analysis](analysis/grokbot-platform-integration-analysis.md) — Analysis of `Grokbot Application Integration Specification.pdf` (1Password Nitro Enclave partner model vs. public MCP + Cursor Plugin framework and direct impact on `grokbot-bitwarden`)

- [Extension Autofill Reference Analysis](analysis/extension-autofill-reference-analysis.md) — bounded static 1Password artifact and pinned Bell evidence, with explicit execution/production limits.
- [Licensing and attribution inventory](architecture/licensing-and-attribution.md) — retained grants, application/development boundaries, and unresolved supplied-artwork and skill redistribution evidence.
- [Release-readiness verification baseline](reviews/security-audit/release-readiness-2026-12-09.md) — scoped source follow-up for the current runtime packages; separate from a comprehensive pentest or deployed assurance.
- [Standalone Runtime Distribution Evidence](analysis/standalone-bun-runtime-distribution.md) — pinned Bun/runtime inventory, owner-selected narrow exception and unfinished publication qualification.
- [Bun 1.4.5 Native Inventory Evidence](analysis/bun-1.4.5-runtime-inventory-evidence.md) — inspected source and license inputs, GNU runtime exception evidence, separate ICU roles and unresolved artifact gates; includes a candidate/input manifest.
- [Bun 1.4.5 Source and Replacement Proof](analysis/bun-1.4.5-runtime-relink-evidence.md) — actual x64 source rebuild, native TinyCC replacement and standalone application outcomes, with hashes and remaining publication gates.
- [Bitwarden Browser Login and Origin Access](analysis/bitwarden-browser-login-and-origin.md) — pinned-source login/unlock protocol, key hierarchy, second factors, cloud CORS measurements for `gbb.salir.one` (both regions), SDK/Argon2 licensing and the relay/self-hosted/CLI options list.

## 5. Reviews (`docs/reviews/`)

The [security audit](reviews/security-audit/design-and-foundation-verification.md) and the Well-Architected review below.

### Well-Architected Framework Review (`docs/reviews/well-architected/`)
Generated via the `well-architected` skill across all 6 cloud-agnostic pillars (43 gaps identified: 23 High, 18 Medium, 2 Low):
- [Executive Dashboard, Cross-Pillar Trade-Offs & Remediation Plan](reviews/well-architected/README.md)
- [01 — Security & Reliability Review](reviews/well-architected/01-security-and-reliability.md) (`WA-SEC-01..10`, `WA-REL-01..08`)
- [02 — Operational Excellence & Performance Efficiency Review](reviews/well-architected/02-operational-excellence-and-performance.md) (`WA-OPS-01..07`, `WA-PERF-01..07`)
- [03 — Cost Optimization & Sustainability Review](reviews/well-architected/03-cost-and-sustainability.md) (`WA-COST-01..06`, `WA-SUS-01..05`)

The archived brainstorming, the audit and the Well-Architected reports preserve evidence from their original scope. Read them with the current [extension profile](spec/13-extension-autofill-profile.md); prior F1/CDP findings and passing foundation checks do not certify the new receiver, fresh human approval or production capability.

## 6. Guides & Operator Runbooks

- [Connecting Grok Bot to This Project](guides/grokbot-connection-guide.md) — how an owner connects Grok Bot to the deployed companion and runs the access-page journey.
- Runbooks (`docs/runbooks/`):
  - [Capability & Support Matrix](runbooks/capability-support-matrix.md)
  - [Operator GA & Deployment Execution Checklists](runbooks/operator-ga-checklists.md)
  - [Track 2 Companion Deployment & Grok Bot Verification](runbooks/track2-companion-deployment-and-grok-verification.md)
  - [Verified Worker promotion and migration prerequisites](runbooks/verified-worker-promotion.md)
  - [Extension Receiver, Key Bootstrap & Emergency-Stop Recovery](runbooks/extension-and-key-bootstrap-recovery.md)
  - [RB-CANARY-01 — Canary scrubber hit and burned token response](runbooks/RB-CANARY-01.md)
  - [RB-DESYNC-01 — Noise desync, epoch mismatch and lost submission recovery](runbooks/RB-DESYNC-01.md)
  - [RB-KILL-01 — Emergency stop, global kill switch and revoke spike response](runbooks/RB-KILL-01.md)
  - [RB-KMS-01 — KMS key failure, rotation, D1 restore and revocation fencing](runbooks/RB-KMS-01.md)
  - [RB-RELAY-01 — Relay availability, presence, Tail Worker and retention Cron](runbooks/RB-RELAY-01.md)

## 7. Package & Tooling READMEs

Each workspace package documents its responsibilities, a C4 overview and how it is tested.

| Path | What it is |
| --- | --- |
| [`packages/ap-relay`](../packages/ap-relay/README.md) | Cloudflare Worker relay for the Track 1 native provider |
| [`packages/browser-receiver`](../packages/browser-receiver/README.md) | Restricted MV3 extension receiver: hosted enrollment artifact and protected input |
| [`packages/common`](../packages/common/README.md) | Shared domain primitives, metadata storage and security controls |
| [`packages/e2e-tests`](../packages/e2e-tests/README.md) | End-to-end, real-vault, browser-fill and security-canary harness |
| [`packages/fake-user-client`](../packages/fake-user-client/README.md) | Deterministic fake Bitwarden user client fixtures for tests |
| [`packages/fill-executor`](../packages/fill-executor/README.md) | Local opaque host controller and Browser Host |
| [`packages/key-authority`](../packages/key-authority/README.md) | Local development key authority for the sealed receiver profile |
| [`packages/login-lab`](../packages/login-lab/README.md) | Local sign-in pages and security trap fixtures |
| [`packages/mcp-plugin`](../packages/mcp-plugin/README.md) | Track 2 MCP companion and access page on Cloudflare Workers |
| [`plugins/grok-bitwarden`](../plugins/grok-bitwarden/README.md) | Companion plugin bundle |
| [`packaging/public-cli`](../packaging/public-cli/README.md) | Public command-line package |
| [`packaging/adr-0022`](../packaging/adr-0022/README.md) | Standalone runtime release qualification and packaging materials |
| [`schemas`](../schemas/README.md) | Canonical tool-contract JSON Schemas |
| [`sites/gbb`](../sites/gbb/README.md) | Install site |
| [`tools/release-please`](../tools/release-please/README.md) | Locked release automation tool |

## 8. Feature-Flag Reference (`docs/reference/feature-flags/`)

- [`allow_item_name_discovery`](reference/feature-flags/allow-item-name-discovery.md) — per-connection owner consent for item-name discovery
- [`credential_provider_bitwarden`](reference/feature-flags/credential-provider-bitwarden.md) — Bitwarden credential provider gate
- [`local_cli_source`](reference/feature-flags/local-cli-source.md) — server switch for the optional local CLI source (documented; code lands with CLI admission)

## Grok Bot companion integration planning

- [Reference implementation review](analysis/grok-integration-reference-review.md) — six pinned projects, verified licenses, reusable patterns and evidence limits.
- [Authenticated companion design](architecture/grok-companion-integration.md) — metadata/authentication/native-release boundaries and planned UX.
- [Proposed architecture decision](adr/0028-authenticated-grok-companion-integration.md) and [PR-14 implementation plan (archived)](archive/plan/pr14-grok-companion-integration.md).

