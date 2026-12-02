# Session Handoff — `salir-se/grokbot-bitwarden` (`@salir/gbb`)

**Checkpoint:** 2026-12-02. **Base main:** `7fd0a67850713759d2a05991d43f963e7e3c8651`.

Read [AGENTS.md](../../AGENTS.md), the [approved PR train](pr-train-roadmap.md), and the [Grok Bot connection guide](../grokbot-connection-guide.md) first. New PRs require user review before merging or branching dependent work from them. No production service, personal vault, native provider, or marketplace listing was activated.

## 1. Current Delivery Checkpoint

The previous wave is merged: [PR #6, common validators](https://github.com/salir-se/grokbot-bitwarden/pull/6), [PR #7, MCP companion](https://github.com/salir-se/grokbot-bitwarden/pull/7), and [PR #5, fake client/login lab](https://github.com/salir-se/grokbot-bitwarden/pull/5). Their clean, merged temporary worktrees were removed.

| Current PR | Branch and active worktree | Scope and evidence |
| --- | --- | --- |
| [#8 — PR-02](https://github.com/salir-se/grokbot-bitwarden/pull/8) | `feat/pr-02-protocol-v0-noise-cbor`; `/home/developer/.codex/worktrees/pr02-protocol/bitwarden-grokbot` | Pinned released v0.11.0 codec, independent fixture oracle and provenance, auth/CBOR/Noise/transport, license-gate repair. Independent review completed. 122 passed, 2 optional integrations skipped; 99.88% functions / 97.64% lines. |
| [#10 — PR-03](https://github.com/salir-se/grokbot-bitwarden/pull/10) | `feat/pr-03-d1-sqlite-repository`; `/home/developer/.codex/worktrees/pr03-repository/bitwarden-grokbot` | Drizzle repositories/migrations, owner isolation, atomic CAS/outbox, absolute TTL, revocation restore fencing, retention. Shared SQLite and actual local D1 contracts. Independent approval-after-revocation finding fixed. 131 passed, 1 optional Vaultwarden skip; repository 100% functions / 98.25% lines. |
| [#11 — PR-04](https://github.com/salir-se/grokbot-bitwarden/pull/11) | `feat/pr-04-ap-relay-durable-object`; `/home/developer/.codex/worktrees/provided-skills/bitwarden-grokbot` | Stock `/ws` compatibility through hibernatable connection gateways and per-fingerprint coordinators; Proposed ADR-015. Actual local workerd forwarding/limits and deployment dry-run verified. Independent liveness-probe/slot-reclamation finding fixed and rechecked. 137 passed, 1 optional Vaultwarden skip; 99.45% functions / 98.80% lines. |
| [#9 — MCP setup correction](https://github.com/salir-se/grokbot-bitwarden/pull/9) | `codex/grokbot-connection-guide`; `/home/developer/.codex/worktrees/grokbot-connection-guide/bitwarden-grokbot` | Corrected discovery/hosting/registration/local-development instructions, runnable Worker entry, guidance-only MCP results, Markdown hook matching. 96 passed, 1 optional Vaultwarden skip. Actual Wrangler health/initialize/tools-list/tool-call smoke and independent review passed. |

These counts apply to each PR's isolated branch, not to an untested combined tree. Check current GitHub checks and revisions before merging. Merge PR-02 before PR-03, then PR-04; PR #9 is independent. Reconcile shared manifest/lock/export edits and run full verification after each merge.

## 2. Locked Decisions & Conventions (Do Not Deviate Silently)

1. **Monorepo Package Namespace:** `@salir/gbb` root, `@salir/gbb-<pkg>` for all workspace packages (`common`, `ap-relay`, `fill-executor`, `mcp-plugin`, `e2e-tests`, `fake-user-client`, `login-lab`).
2. **Toolchain & Task Runner Split:**
   - **`mise` ([`.mise.toml`](../../.mise.toml)):** Manages tool installation and environment variables locally and via `jdx/mise-action` in CI. Bun is pinned to `1.4.5`; `sops`, `age`, `lefthook`, `actionlint`, and `wrangler` currently track `latest`. Reserve `mise run <task>` for non-Bun tool/infra orchestration (`hooks:install`, `secrets:keygen`, `dev:e2e`, `dev:down`, `codedb:index`).
   - **`package.json` `scripts` + direct `bun`:** Primary task automation (`bun run format`, `bun run verify`, `bun run test`, `bun run test:e2e`, `bun run audit`, `bun run check:docs`, `bun run check:licenses`, `bun run check:secrets`). Zero Biome, Prettier, ESLint, or `tsc`.
3. **Database Schema & Migrations (`PR-03` Decision — Newly Adopted):**
   - Use **Drizzle ORM (`drizzle-orm`, Apache-2.0) + Drizzle Kit (`drizzle-kit`, MIT)** (permissive licenses verified in installed manifests) following `salir-se/salir`'s [`database-migrations.md`](../architecture/database-migrations.md) expand → migrate → contract pattern.
   - Define the canonical SQLite/D1 schema in TypeScript (`drizzle-orm/sqlite-core`), generate immutable SQL migrations under `migrations/` via `drizzle-kit generate`, execute locally with `drizzle-orm/bun-sqlite`, and in Cloudflare Workers with `drizzle-orm/d1` + `wrangler d1 migrations apply`.
4. **Testing & Quality Standards ([`AGENTS.md`](../../AGENTS.md)):**
   - Strong TDD with Cucumber-style business-language comments: `// Given: {description}`, `// When: {description}`, `// Then: {description}`, `// And: {description}` with blank lines between logical steps.
   - Hard coverage floor **>= 85%** enforced in [`.bunfig.toml`](../../.bunfig.toml) and `bun run test`; target **>= 95%**.
   - Every Mermaid diagram validated via `pele` (`bun run check:docs`); every GitHub workflow validated via `actionlint` (in `.lefthook.yml` and `ci.yml`).
   - Run `/bug-hunter` subagents on every PR before merge.
5. **Two-Stage Metadata Discovery (`ADR-014` / `US-16`):**
   - Stage 1 `SearchBitwardenItems` (opt-in per connection, default `false`, max 10 items, `<= 30` queries/h) returns only `{ item_ref: "bwi_<ULID>", name, hosts[] }`.
   - Stage 2 `RequestBitwardenLogins` (`item_ref` + `website`) still requires fresh explicit human approval (`SEC-2`) before releasing a single-use Grant (`bwg_<ULID>`).
6. **Code Intelligence MCP:** [`.mcp.json`](../../.mcp.json) configures `codedb mcp` (`CODEDB_TOOLS_PROFILE=full`, `CODEDB_NO_TELEMETRY=1`).
7. **Security Audit Status:** All 4 confirmed foundation findings (`FIND-01..04`) from [`docs/security-audit/design-and-foundation-verification.md`](../security-audit/design-and-foundation-verification.md) are **Remediated**. Four runtime/cloud boundaries (`NV-01..04`) remain `needs_validation` until their respective services are built/deployed.

---

## 3. Next Actions

1. Review the current PRs and their settled CI results. Normal Git hooks ran on commits and pushes; never use hook bypasses. The setup PR also fixes the docs hook to cover Markdown directly under `docs/` and the repository root.
2. Merge only after user review, fetch the resulting main, and validate the combined dependency lockfile, shared license checker, package exports, and migrations. Retain active worktrees while their PRs remain open.
3. Resume dependent steps: PR-05 authenticated presence/retention cron; PR-08 KMS/transport/RAM grants; PR-09 isolated browser fill; PR-10 metadata discovery; PR-11 canary E2E; PR-12 telemetry/runbooks/RC. Protocol primitives and local integration tests do not close native production gates.

## 4. Important Verification Limits

- Protocol fixtures use an independent Node/OpenSSL oracle aligned to released v0.11.0 source, not a captured `aac` run. `AAC_BIN` is absent, so real upstream interoperability remains unverified. Tests and CI remain Bun.
- Upstream persisted Noise state omits replay history; the application must revalidate active request IDs after restart. JavaScript buffer wiping does not prove process-wide heap erasure.
- Real local workerd tests verify platform bindings; actual host hibernation eviction, live WAF/rate/cost behavior, production IAM, and recovery operations are not established by constructor-restoration fixtures.
- A signed-in Grok Bot connection, public tunnel, plugin submission, interactive Connect Card, live-vault status lookup, and native Bitwarden registration remain unverified or unimplemented. Current companion tools provide non-secret guidance and redaction, not vault access.
- The 1Password reference uses approved-item delivery to an extension in the hosted browser. Bitwarden's equivalent browser-fill bridge is tracked by [upstream #167](https://github.com/bitwarden/agent-access/issues/167), still open at this checkpoint. The existing FillBackend design preserves the extension migration path; a normal unlocked extension is a different trust model.

## 5. Cloudflare Compromise Analysis Checkpoint

A dedicated sub-agent analyzed account takeover, D1/KV read/write access, malicious Workers, malicious open-source/build code, and executor compromise. These are threat scenarios and prioritized recommendations, not claims of deployed defenses:

- **Read-only D1/KV theft:** metadata and encrypted key blobs are exposed. Protection of ciphertext depends on keeping KMS authority and executor identity beyond the compromised Cloudflare trust domain.
- **D1/KV writes or snapshot rollback:** attackers can forge grant/owner/status records or resurrect revoked records. CAS handles ordinary concurrency, not database administrators. Independent revocation authority and authorization at actual secret use remain necessary; the repository port defaults to fail-closed but no external authority service was deployed.
- **Malicious Worker or full Cloudflare administrator:** assume access to all assigned bindings, runtime secrets, mutable flags, routing and account-local controls. In-account segmentation limits partial compromise; it cannot protect against the same full administrator. A compromised pairing UI or Worker could also steal a PSK before encryption if the token crosses that boundary; the planned secure-ingress path is not yet verified. See [Workers bindings](https://developers.cloudflare.com/workers/runtime-apis/bindings/) and [runtime secrets](https://developers.cloudflare.com/workers/configuration/secrets/).
- **Malicious repository/dependency/build code:** code inherits its process permissions. The current deploy workflow runs install/verification in the same job that later receives the Cloudflare token. Recommended follow-up: fresh protected promotion job, reviewed artifact digest, and no production identity in build/test execution.
- **Executor or external KMS identity compromise:** approved plaintext and live session keys may be exposed. A zero-plaintext-to-model contract does not make the trusted fill process immune to malicious code; isolate workloads, restrict egress, and minimize credential scope/lifetime.

Before first real-vault activation, review the proposal to require externally administered KMS/executor identity rather than the Cloudflare Secrets Store beta path in the infrastructure ADR; bind decryption to owner/connection/purpose/key version; establish out-of-account revocation/recovery/audit and an independent emergency stop; and protect production promotion. These recommendations require owner review; no account policies were modified.

## 6. External Settings and Activation Gates

- Main had no classic branch protection or applicable branch rules when read during this session; no CODEOWNERS file was present. A workflow environment name alone does not establish protected-environment reviewers. Verify and configure these separately with the owner before relying on them for release authorization.
- No staging Cloudflare account IDs or D1/KV IDs were provisioned. Existing placeholders are not deployed resources. Keep operator secrets encrypted using the [secrets runbook](../../secrets/README.md).
- Native activation still needs a confirmed platform integration contract, independent fresh-human-approval evidence, browser/executor isolation, and residency/privacy/legal sign-off. The user's reference to the 1Password architecture does not silently waive the existing per-release approval requirement; 1Password's Grok Bot product permits reuse of approved logins for up to 30 days.
