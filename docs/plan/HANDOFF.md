# Session Handoff — `salir-se/grokbot-bitwarden` (`@salir/gbb`)

**Handoff Date:** 2026-12-02
**Repository:** `git@github.com:salir-se/grokbot-bitwarden.git` (public, Apache-2.0)
**Local Workspace:** `/home/developer/github/bitwarden-grokbot`
**`main` HEAD at Handoff:** `9206447` (plus this handoff commit)

> **Read First on Resume:** [`AGENTS.md`](../../AGENTS.md) and [`docs/plan/pr-train-roadmap.md`](./pr-train-roadmap.md).

---

## 1. Where We Are Right Now

The full architectural specification, engineering standards, Cloudflare-first design, security verification, monorepo foundation, and **first 3 parallel PRs** of the 12-PR train are complete and CI-green.

### Open GitHub Pull Requests (All `MERGEABLE`, All CI Checks `SUCCESS`)

| PR | Branch | Worktree | Scope | Coverage (Funcs / Lines) | Bug-Hunter Audit |
|---|---|---|---|---|---|
| **[#6 — PR-01](https://github.com/salir-se/grokbot-bitwarden/pull/6)** | `feat/pr-01-common-origin-totp-validators` | `/home/developer/github/wt-pr-01` | `@salir/gbb-common`: HTTPS origin/eTLD+1 guard (`origin.ts`), RFC 6238 TOTP engine (`totp.ts`), runtime schema validators (`validators.ts`) | 100.0% / 97.2–98.2% (46 pass) | 7/7 verified bugs fixed + regression tests |
| **[#7 — PR-06](https://github.com/salir-se/grokbot-bitwarden/pull/7)** | `feat/pr-06-mcp-plugin-streamable-http` | `/home/developer/github/wt-pr-06` | `@salir/gbb-mcp-plugin`: Track 2 Cloudflare Workers Streamable HTTP MCP (`initialize`, `tools/list`, `tools/call`) + `SEC-5` token redaction | 100.0% / 100.0% (44 pass) | 7/7 verified bugs fixed + regression tests |
| **[#5 — PR-07](https://github.com/salir-se/grokbot-bitwarden/pull/5)** | `feat/pr-07-fake-user-client-and-login-lab` | `/home/developer/github/wt-pr-07` | `@salir/gbb-fake-user-client` (7 FUC modes + `credential-discover`) & `@salir/gbb-login-lab` (standard/SPA/TOTP/security-trap HTML server) | 100.0% / 100.0% (38 pass) | 3/3 verified bugs fixed + regression tests |

---

## 2. Locked Decisions & Conventions (Do Not Deviate Silently)

1. **Monorepo Package Namespace:** `@salir/gbb` root, `@salir/gbb-<pkg>` for all workspace packages (`common`, `ap-relay`, `fill-executor`, `mcp-plugin`, `e2e-tests`, `fake-user-client`, `login-lab`).
2. **Toolchain & Task Runner Split:**
   - **`mise` ([`.mise.toml`](../../.mise.toml)):** Guarantees pinned tool installation (`bun 1.4.5`, `sops`, `age`, `lefthook`, `actionlint`, `wrangler`) and env vars on folder enter/trust locally and via `jdx/mise-action` in CI. Reserve `mise run <task>` for non-Bun tool/infra orchestration (`hooks:install`, `secrets:keygen`, `dev:e2e`, `dev:down`, `codedb:index`).
   - **`package.json` `scripts` + direct `bun`:** Primary task automation (`bun run format`, `bun run verify`, `bun run test`, `bun run test:e2e`, `bun run audit`, `bun run check:docs`, `bun run check:licenses`, `bun run check:secrets`). Zero Biome, Prettier, ESLint, or `tsc`.
3. **Database Schema & Migrations (`PR-03` Decision — Newly Adopted):**
   - Use **Drizzle ORM (`drizzle-orm`) + Drizzle Kit (`drizzle-kit`)** (Apache-2.0, permissive license) following `salir-se/salir`'s [`database-migrations.md`](../architecture/database-migrations.md) expand → migrate → contract pattern.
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

## 3. Exact Next Steps to Resume

### Step 1 — Merge the 3 Ready PRs & Clean Up Worktrees
1. Review and merge PRs **#6 (`PR-01`)**, **#7 (`PR-06`)**, and **#5 (`PR-07`)** on GitHub.
2. Pull `main` and remove the 3 temporary worktrees:
   ```bash
   git checkout main && git pull --ff-only origin main
   git worktree remove /home/developer/github/wt-pr-01
   git worktree remove /home/developer/github/wt-pr-06
   git worktree remove /home/developer/github/wt-pr-07
   git worktree prune
   ```

### Step 2 — Launch the Next Parallel PR Wave (Isolated `git worktree`s + `/bug-hunter`)
Once #6, #7, and #5 are merged, the following PRs can start in parallel (or `PR-02` + `PR-03` first, then `PR-04`):

1. **`PR-02` (`feat/pr-02-protocol-v0-noise-cbor`) — `@salir/gbb-common`:**
   - Implement Agent Access Protocol v0 wire codec (`Noise_NNpsk2` + `XChaCha20-Poly1305`, Ed25519 signing, deterministic CBOR) using permissive-licensed `@noble/*` packages + checked-in golden vectors aligned to `bitwarden/agent-access` v0.11.0 + optional local `aac` smoke test when `AAC_BIN` is set.
2. **`PR-03` (`feat/pr-03-d1-sqlite-repository`) — Drizzle ORM + `migrations/` + `@salir/gbb-common`:**
   - Add `drizzle-orm` + `drizzle-kit` (verify Apache-2.0 via `bun run check:licenses`), define the TypeScript SQLite/D1 schema (`provider_connection`, `connection_key_material`, `credential_grant`, `credential_notification`, `credential_audit`, `revoked_connection_ids`), configure `drizzle.config.ts` pointing at `migrations/`, and implement the typed repository with optimistic concurrency (`state_version`), transactional outbox inserts, revocation restore fencing, and batched 90-day/30-day retention purges tested via `drizzle-orm/bun-sqlite`.
3. **`PR-04` (`feat/pr-04-ap-relay-durable-object`) — `@salir/gbb-ap-relay`:**
   - Implement `PeerRelayDurableObject` using Cloudflare WebSocket Hibernation API with blind ciphertext forwarding, 65,535-byte frame ceiling, per-IP/per-fingerprint rate limits, and `<= 5` connections/fingerprint fan-out cap (local-first via `wrangler dev` / Miniflare).

### Step 3 — Remaining PR Train (Waves 2–4 → `v0.1.0-rc.1`)
- `PR-05` (`ap-relay` authenticated `PeerStatus` via Cloudflare Access mTLS + Ed25519 + daily D1 retention Cron)
- `PR-08` (`fill-executor` `KmsProvider`, `AgentAccessTransport` with hard timeouts, Grant RAM Vault)
- `PR-09` (`fill-executor` `FillBackend` F1 raw minimal CDP client + broker masking)
- `PR-10` (`SearchBitwardenItems` Stage 1 discovery + `allow_item_name_discovery` cleanup issue)
- `PR-11` (`e2e-tests` full Vaultwarden + `login-lab` + `FUC` + Flashwright canary regression suite)
- `PR-12` (`SEC-1`-safe Tail Worker / OTel telemetry, 5 incident runbooks, `wrangler deploy --dry-run`, `v0.1.0-rc.1` gate)

---

## 4. External Gates & Repo Settings Still Pending (Outside Code)
- **GitHub Repo UI:** Verify branch protection on `main` requires `CI` checks (`release-please` branch already created on origin, confirming PR creation permission works).
- **Cloudflare Staging Account:** When ready for live staging deploys, provide `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN` (encrypt in `secrets/staging.enc.json` via `sops` + `.secrets/age.key`, and replace placeholder D1/KV IDs in `packages/ap-relay/wrangler.toml`).
- **Production Activation Blockers:** SpaceXSI native provider access + Firecracker CDP isolation (`ADR-008`), verified fresh-human approval UserClient profile (`SEC-2` / `RES-01`), and Bitwarden trademark/DPA clearance (`D-6`, `G-13`).
