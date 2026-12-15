# AGENTS.md — Engineering Principles & Working Agreements

This file defines the non-negotiable engineering, testing, security, and communication principles for all humans and AI coding agents working in `salir-se/grokbot-bitwarden`. Read this file **before** planning, writing code, editing documentation, or opening a pull request.

---

## 1. Core Engineering Principles

1. **Strong TDD with BDD-Oriented Tests**
   - Write failing tests first, implement the smallest passing change, then refactor.
   - Choose a concrete failure a user or operator would notice. State what the test adds over existing scenarios, use an independent expectation and check any forbidden side effects. Keep security boundaries mandatory. Use the [unit test selection criteria](docs/architecture/testing-strategy.md#selecting-unit-tests) to prioritize work. Coverage floors are safeguards and carry no selection points.
   - Structure every test around observable behavior using explicit Cucumber-style business-language comments: `// Given: {description}`, `// When: {description}`, `// Then: {description}`, and `// And: {description}` (describing the scenario at a high level in business language, not low-level implementation details).
   - Keep code and tests human-readable: use blank lines to separate logical steps (setup, action, assertion; validation, state transition, output) instead of dense walls of code.

2. **High Code Coverage (>= 85% Hard Floor, >= 95% Target)**
   - Maintain **>= 85%** line and function coverage across all runtime packages as a hard floor (enforced via `.bunfig.toml` and `bun test --coverage`), and strive for **>= 95%** as best effort.
   - Cover negative, boundary, and security failure paths — not just happy paths.

3. **Full Test Pyramid (Unit, Contract, Integration, Smoke, E2E)**
   - Implement the complete pyramid described in [`docs/architecture/testing-strategy.md`](docs/architecture/testing-strategy.md):
     - **Unit tests:** fast, atomic, order-independent (`< 300 ms` suite budget, silent on pass).
     - **Contract tests:** validate TypeScript implementations against canonical JSON Schemas in [`schemas/`](schemas/README.md) and wire protocols.
     - **Integration & migration tests:** verify SQLite/D1 migrations (`migrations/`) and adapter boundaries locally via `bun:sqlite` / `wrangler dev`.
     - **Smoke & E2E tests:** verify end-to-end flows (`packages/e2e-tests`) against self-hosted Vaultwarden + Flashwright + canary secret traps.

4. **DRY / KISS / TDD / BDD / Instrument-Before-Optimize**
   - Prefer simple, explicit code over premature abstractions (**KISS**) and consolidate real shared primitives in `@salir/gbb-common` (**DRY**).
   - Never optimize speculatively: add structured telemetry, timings, or benchmarks first (**instrument-before-optimize**) before introducing complexity.

5. **Documentation & Feature-Flag Hygiene in the Same PR**
   - Any **user-visible change** MUST update the Product Requirements Document ([`docs/spec/03-prd.md`](docs/spec/03-prd.md)) and User Stories & Acceptance Criteria ([`docs/spec/05-user-stories-acceptance.md`](docs/spec/05-user-stories-acceptance.md)) in the **same PR**.
   - Any **new feature flag** is NOT done until it is registered in configuration/docs AND a tracking cleanup issue exists for its removal or graduation.
   - Every workspace package under `packages/*` MUST maintain a `README.md` documenting its responsibilities, C4 Mermaid architecture overview, and how it is tested.

6. **Boy Scout Rule (Bounded Cleanup)**
   - Leave the code immediately in front of you cleaner than you found it (e.g., fix a broken unit test that blocks others' deployments, remove dead local imports, tighten an adjacent assertion).
   - Do **not** refactor unrelated modules unprompted — keep diffs focused and reviewable.

7. **Incident & Bug Fix Strategy (Fix → Prevent → Audit → Recover)**
   - **Fix** the root cause cleanly.
   - **Prevent** recurrence with a targeted regression test and/or automated CI check.
   - **Learn & Sweep:** check the rest of the codebase to confirm the same defect does not repeat elsewhere.
   - **Recover Corrupted State:** repair any corrupted data state either via self-healing logic or a documented manual migration/remediation — **never leave corrupted data behind without a fix**.

8. **Plan Before Building (No Silent Deviations)**
   - For any non-trivial task, present a **coarse-grained roadmap** (what you will do and why) for user approval before writing code.
   - Once approved, execute within those guardrails. If new facts require changing the plan, surface the roadmap change explicitly — never deviate silently.

9. **Explain, Then Reference**
   - In anything written for a person (chat replies, PR bodies, issue comments, review notes), **never cite a rule, decision, requirement, or flag by its identifier alone** (e.g., never write just _"per ADR-014"_ or _"violates SEC-20"_).
   - First explain in plain language **what the rule states and why it matters** for the decision in front of the reader so they can decide without opening another document; **then** give the identifier and clickable link as the reference.

10. **Test Locally First**
    - Always run formatting, typechecking, unit/contract/migration tests (with coverage), doc/Mermaid validation, license checks, and SOPS checks locally (`bun run format && bun run verify`) **before** pushing to a PR or remote branch. Never use CI as your first test runner.

---

## 2. Project-Specific Guardrails

- **Zero Plaintext Secrets to the LLM & Mandatory Human Approval:** Passwords, TOTP seeds, notes, raw Bitwarden item IDs, and session keys must never appear in tool results, logs, traces, transcripts, or diagnostics; protected native credential releases require fresh explicit human approval in Bitwarden; the owner-approved trusted staging profile additionally permits an explicitly enabled current hosted fill allowance, fenced by source lifetime and policy revision ([staging consent scope](docs/adr/0045-hosted-fill-allowances-and-account-discovery.md)) ([`docs/spec/04-requirements.md`](docs/spec/04-requirements.md)).
- **`mise` for Toolchain Guarantee + Direct `bun` as Main Executable:** `mise` automatically installs and activates tools (`bun`, `sops`, `age`, `lefthook`, `wrangler`, pinned Gitleaks and TruffleHog) and environment variables on folder enter/trust and in CI (`jdx/mise-action`). Use **direct `bun` calls** (`bun run format`, `bun run verify`, `bun run test`, `bun run audit`) as the primary executable; reserve `mise run <task>` for non-Bun tool/infra orchestration (`mise run hooks:install`, `mise run secrets:keygen`, `mise run dev:e2e`). Do not introduce Biome, Prettier, ESLint, or `tsc`. Normal pre-commit completes formatter restaging before both offline scanners inspect added/modified staged file blobs; pre-push scans outgoing history/messages with both tools. Formatter and application-check wrappers keep filenames/diagnostics private; ordinary manual commands remain available for private debugging. Never bypass these hooks or enable provider credential verification/update checks in hook scans.
- **Cloudflare-First + Host-Side Fill Executor Boundary:** `ap-relay` (Workers + Durable Objects WebSocket Hibernation), D1/KV metadata, and Track 2 `mcp-plugin` run on Cloudflare; Track 1 `fill-executor` stays host-side on the Firecracker host for browser CDP isolation ([`docs/adr/0013-cloudflare-first-production-infrastructure.md`](docs/adr/0013-cloudflare-first-production-infrastructure.md), [`docs/adr/0008-browser-cdp-control-plane-isolation.md`](docs/adr/0008-browser-cdp-control-plane-isolation.md)).
- **Secrets & Licenses:** Never commit `.secrets/age.key` or plaintext secrets; operator secrets live in SOPS-encrypted `.env.global.enc.json`, `.env.staging.enc.json`, `.env.production.enc.json`, and `.env.ci.enc.json` at the repository root ([`docs/architecture/environment-and-secrets.md`](docs/architecture/environment-and-secrets.md)). Only permissive licenses (Apache-2.0, MIT, BSD, ISC) are allowed in repository/application dependencies. The user explicitly requested TruffleHog: its AGPL-3.0 license is a narrow exception for the separately installed external development scanner only, never imported, bundled or redistributed with app binaries or the extension. Keep the permissive dependency-license gate unchanged. Gitleaks is MIT-licensed. The owner also approved a narrow exception for the private, separately installed video toolchain under `tools/tutorials`, bound to its approved lockfile and exact dependency/license inventory. These tools must never be imported into, bundled with, or redistributed as application, product CLI, Worker or extension artifacts; production license gates remain unchanged. [Video-tool scope and qualification](docs/adr/0052-gbb-owned-tutorial-production.md). [Rationale and scope](docs/adr/0019-offline-secret-scanners-in-git-hooks.md).
- **Canonical Vocabulary & Naming:** Read [`docs/vocabulary/README.md`](docs/vocabulary/README.md) before modifying specs, schemas, UI copy, or code (always capitalize `Bitwarden`, `SpaceXSI`, `Cursor`; never equate `submitted` with `signed in`).
- **Standalone Bun Runtime Qualification:** The owner selected qualification of a narrow exception for native components embedded by pinned Bun 1.4.5 in standalone controller/Browser Host and authority executables. Publication requires complete artifact inventories, applicable notices and corresponding-source/relink materials, retention and bound build/test evidence. This does not exempt application/npm dependencies, receiver contents, other runtimes or unreviewed Bun upgrades, and does not waive external marketplace rules. See the [selected qualification and outstanding conditions](docs/adr/0022-standalone-runtime-distribution-policy.md).
- **Mermaid Diagrams:** Validate every Mermaid diagram locally with `pele` via `bun run check:docs` before committing.

---

## 3. Quick Local Verification Checklist

```bash
# 1. Format with native Bun formatter
bun run format

# 2. Run full local gate (format:check, typecheck, test [--coverage >= 85%], check:docs [pele], check:licenses, check:secrets)
bun run verify

# 3. Run dependency vulnerability audit
bun run audit
```
