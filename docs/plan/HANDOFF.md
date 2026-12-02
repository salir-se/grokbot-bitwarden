# Session Handoff — `salir-se/grokbot-bitwarden` (`@salir/gbb`)

**Checkpoint:** 2026-12-02. **Verified foundation merges:** protocol `aa40d0e`, MCP `ea88344`, repository `4b9fba1`; relay `0c5ec1d`.

Read [AGENTS.md](../../AGENTS.md), the [revised PR train](pr-train-roadmap.md), and the [Grok Bot connection guide](../grokbot-connection-guide.md) first. The user explicitly authorized this delivery integrator to merge the PRs in dependency order after local and exact-commit CI verification; no additional merge approval is pending for this train. No production service, personal vault, native provider, or marketplace listing was activated.

## 1. Current Delivery Checkpoint

The previous wave is merged: [PR #6, common validators](https://github.com/salir-se/grokbot-bitwarden/pull/6), [PR #7, MCP companion](https://github.com/salir-se/grokbot-bitwarden/pull/7), and [PR #5, fake client/login lab](https://github.com/salir-se/grokbot-bitwarden/pull/5). Their clean, merged temporary worktrees were removed.

| PR | Integration status and evidence |
| --- | --- |
| [#8 — protocol codec](https://github.com/salir-se/grokbot-bitwarden/pull/8) | Merged at `aa40d0e`. Source-pinned v0.11.0 protocol, bounded CBOR/JSON, independent oracle and license-gate fixes. Independent bug hunt reported no additional confirmed issue. |
| [#9 — MCP setup and bounds](https://github.com/salir-se/grokbot-bitwarden/pull/9) | Merged at `ea88344`. Runnable Worker facade, guidance-only status, setup instructions and Markdown hook matching. Streamed request input is capped at 64 KiB before JSON parsing, including chunked/false-length/multibyte/error paths. |
| [#10 — SQLite / D1 metadata](https://github.com/salir-se/grokbot-bitwarden/pull/10) | Merged at `4b9fba1`. Owner/CAS/TTL/outbox/revocation contracts against real local D1 and SQLite. Bug fixes recheck independent revocation before approval and erase the pairing PSK only on a winning completion write. Combined tree: 167 pass, two optional integrations skipped. |
| [#11 — bounded relay](https://github.com/salir-se/grokbot-bitwarden/pull/11) | Merged at `0c5ec1d` after verified branch `dc5d4a4`. Known-dead slot reclamation survives unrelated probe failure; async proof/admission cannot resurrect closed or timed-out sockets; cleanup handles late RPC completion; pending frame work is bounded to 16. Combined tree: 216 pass, two optional integrations skipped, 98.54% functions / 98.88% lines. Actual local workerd bidirectional routing and deployment dry-run pass. |

Protocol → MCP → repository → relay is the verified merge order. Each branch was synchronized to its prerequisites, shared manifests/exports were combined, the lockfile was regenerated and frozen installation checked. Full local format/typecheck/coverage/documentation/Mermaid/license/SOPS/audit checks, normal Git commit/push hooks and full CI on the exact branch commit precede each merge. Full CI is also run on merged main. `workflow_dispatch` now supports a full manual run when automatic scheduling is absent; cancelled duplicate runs do not substitute for a successful run.

Independent integration checks additionally confirmed MCP/Worker bundles exclude Bun-only SQLite imports, Drizzle migrations remain consistent, and immutable `0001` retains its original hash. Optional fixture lanes still skip when their environments are absent. Subsequently, root verified main `775ef5b` with the official SHA-verified `aac v0.11.0` RemoteClient and an owned pinned-digest loopback Vaultwarden `/alive` fixture: 221 passed, no skips/failures, 1,498 assertions. The AAC test is RemoteClient-to-synthetic-responder compatibility, and Vaultwarden evidence is only health smoke; neither proves a real UserClient/vault journey, fresh approval or production isolation. CI now enforces the released AAC fixture separately.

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
   - Stage 2 `RequestBitwardenLogins` (`item_ref` + `website`) still requires fresh explicit human approval (`SEC-2`) before releasing one item for a workflow-bound Grant (`bwg_<ULID>`) under its original absolute TTL; every new release needs a new approval.
6. **Code Intelligence MCP:** [`.mcp.json`](../../.mcp.json) configures `codedb mcp` (`CODEDB_TOOLS_PROFILE=full`, `CODEDB_NO_TELEMETRY=1`).
7. **Security Audit Status:** All 4 confirmed foundation findings (`FIND-01..04`) from [`docs/security-audit/design-and-foundation-verification.md`](../security-audit/design-and-foundation-verification.md) are **Remediated**. Four runtime/cloud boundaries (`NV-01..04`) remain `needs_validation` until their respective services are built/deployed.

---

## 3. Next Actions

1. Use the current merged checkpoint and its settled CI results. Normal Git hooks ran on commits and pushes; never use hook bypasses. The setup PR also fixes the docs hook to cover Markdown directly under `docs/` and the repository root.
2. For subsequent train slices, follow the current user authorization, fetch main, and validate the combined dependency lockfile, shared license checker, package exports, and migrations. Retain active worktrees while their PRs remain open.
3. Follow the user-requested v4 extension target: PR-05 presence/retention stays independent; new PR-08a qualifies managed-browser/MV3/browser-codec/key bootstrap, PR-08 implements receiver protocol/keys and opaque controller grants, PR-09 extension fill/receipts and broker observation control, PR-10 opted-in receiver metadata discovery, PR-11 actual receiver canary/compatibility/failure E2E, PR-12 telemetry/support/runbooks/RC. Protocol primitives and local integration tests do not close native production gates.

## 4. Important Verification Limits

- Root verified official `aac` v0.11.0 RemoteClient against the synthetic relay responder after checking its release archive checksum; CI runs that required peer check. Foundation main `775ef5b` also passed 221 tests, 0 skips/failures and 1,498 assertions with this binary and an owned pinned Vaultwarden fixture. Vaultwarden evidence is `/alive` health only, not a credential journey. Real UserClient/fresh-human-approval and real-vault filling remain unverified. Tests and CI remain Bun.
- Upstream persisted Noise state omits replay history; the application must revalidate active request IDs after restart. JavaScript buffer wiping does not prove process-wide heap erasure.
- Real local workerd tests verify platform bindings; actual host hibernation eviction, live WAF/rate/cost behavior, production IAM, and recovery operations are not established by constructor-restoration fixtures.
- A signed-in Grok Bot connection, public tunnel, plugin submission, interactive Connect Card, live-vault status lookup, and native Bitwarden registration remain unverified or unimplemented. Current companion tools provide non-secret guidance and redaction, not vault access.
- The 1Password reference uses approved-item delivery to an extension in the hosted browser. Bitwarden's equivalent browser-fill bridge is tracked by [upstream #167](https://github.com/bitwarden/agent-access/issues/167), still open at this checkpoint. The requested target now makes the restricted managed extension the Agent Access RemoteClient/decryptor and transient secret owner; the host package is an opaque Fill Controller. Stock support is unverified; qualify either supported upstream capabilities or a reviewed project receiver with sample items. A normal unlocked extension is a different trust model; no automatic F1 fallback exists.

## 5. Cloudflare Compromise Analysis Checkpoint

A dedicated sub-agent analyzed account takeover, D1/KV read/write access, malicious Workers, malicious open-source/build code, and executor compromise. These are threat scenarios and prioritized recommendations, not claims of deployed defenses:

- **Read-only D1/KV theft:** metadata and encrypted key blobs are exposed. Protection of ciphertext depends on keeping KMS authority and executor identity beyond the compromised Cloudflare trust domain.
- **D1/KV writes or snapshot rollback:** attackers can forge grant/owner/status records or resurrect revoked records. CAS handles ordinary concurrency, not database administrators. Independent revocation authority and authorization at actual secret use remain necessary; the repository port defaults to fail-closed but no external authority service was deployed.
- **Malicious Worker or full Cloudflare administrator:** assume access to all assigned bindings, runtime secrets, mutable flags, routing and account-local controls. In-account segmentation limits partial compromise; it cannot protect against the same full administrator. A compromised pairing UI or Worker could also steal a PSK before encryption if the token crosses that boundary; the planned secure-ingress path is not yet verified. See [Workers bindings](https://developers.cloudflare.com/workers/runtime-apis/bindings/) and [runtime secrets](https://developers.cloudflare.com/workers/configuration/secrets/).
- **Malicious repository/dependency/build code:** code inherits its process permissions. The current deploy workflow runs install/verification in the same job that later receives the Cloudflare token. Recommended follow-up: fresh protected promotion job, reviewed artifact digest, and no production identity in build/test execution.
- **Receiver or key-bootstrap authority compromise:** approved plaintext and live session keys may be exposed. In the v4 target the host controller holds opaque operations only; this does not remove extension/browser or provisioning compromise risk. A zero-plaintext-to-model contract does not make the trusted fill process immune to malicious code; isolate workloads, restrict egress, and minimize credential scope/lifetime.

Before first real-vault activation, review the proposal to require externally administered KMS/receiver bootstrap identity rather than the Cloudflare Secrets Store beta path in the infrastructure ADR; bind decryption to owner/connection/purpose/key version; establish out-of-account revocation/recovery/audit and an independent emergency stop; and protect production promotion. These recommendations require owner review; no account policies were modified.

## 6. External Settings and Activation Gates

- Main had no classic branch protection or applicable branch rules when read during this session; no CODEOWNERS file was present. A workflow environment name alone does not establish protected-environment reviewers. Verify and configure these separately with the owner before relying on them for release authorization.
- No staging Cloudflare account IDs or D1/KV IDs were provisioned. Existing placeholders are not deployed resources. Keep operator secrets encrypted using the [secrets runbook](../../secrets/README.md).
- Native activation still needs a confirmed platform integration contract, independent fresh-human-approval evidence, browser/executor isolation, and residency/privacy/legal sign-off. The user's reference to the 1Password architecture does not silently waive the existing per-release approval requirement; 1Password's Grok Bot product permits reuse of approved logins for up to 30 days.

## 7. Requested extension target and implementation debt

The [v4 extension profile](../spec/13-extension-autofill-profile.md) and [Proposed ADR-016](../adr/0016-extension-backed-approved-item-autofill.md) own the requested architecture direction. The receiver decrypts approved items and fills/cleans within the managed Chromium extension. The Bun host controller keeps opaque grants/receipts and privileged observation control. Private CDP reaches the extension worker and trusted metadata but never carries credentials or types passwords. Cloudflare stays blind relay/metadata/companion; Bitwarden stays PSK/Noise, not 1Password OAuth/enclave cryptography.

Accepted ADR-010–014 bodies remain immutable. ADR-016 on acceptance supersedes only affected host-secret/raw-input and raw discovery-mapping clauses. The original implementation stubs, especially `FillBackend.fill(request, credential: SecretBytes)`, are unchanged implementation debt, not extension support. Bun remains build/test/host tooling; browser code must execute without Bun/Node globals. Any receiver package, schema/interface revisions or persisted fields require their own tested implementation PR and additive immutable migrations.

Proceed now with bounded sample capability/contract work. Require real extension install/update/coexistence, private-channel artifact/session identity, MV3 lifetime, browser-safe codec interoperability, receiver-only key bootstrap and fresh approval proof before production commitments. Missing capabilities yield `FEATURE_UNAVAILABLE`; unsupported approval policy yields `APPROVAL_POLICY_UNVERIFIED`. Keep native activation off. Current branch-specific PR evidence must be rechecked by the root integrator before publication; no future PR number or URL is inferred.


## PR-08a receiver capability checkpoint (prepared for review)

Branch `codex/receiver-capability-proof` reuses the clean extension-flow worktree and synchronizes to main `8bd27b8` (managed presence/retention included). The new browser receiver package builds a synthetic-only MV3 artifact with no page-input/storage/native messaging surface. Real local Chromium 159 and existing Worker/DO relay exercise signed auth, pinned Noise/CBOR, encrypted sample grants, independent request contexts, numeric Chrome tab IDs and actual ServiceWorker stop/start with new epoch. Build identity is a receipt, not attestation; private CDP does not make the trusted host cryptographically unable to inspect browser memory. Production bootstrap and all filling remain unavailable. Read the [capability matrix](../spec/13-extension-autofill-profile.md#136-pr-08a-capability-evidence-and-unavailable-production-surfaces) before planning PR-08/09.

After main synchronization and the independently reviewed strict-grant-ID repair, local PR-08a verification with the downloaded pinned Chrome archive and official `AAC_BIN`: **277 passed, 1 skipped, 0 failed, 1,833 assertions**. The sole skip is the unconfigured Vaultwarden `/alive` fixture; the real AAC and required Chromium/MV3 tests ran. Overall function/line coverage is 97.61% / 98.13%; the receiver is 88.89% / 95.06%. Format, typecheck, generated-spec/docs/Mermaid, license, SOPS, dependency audit and workflow lint checks passed. These are local results; CI/publication is still pending.

The repository is already public and private vulnerability reporting was verified enabled by root. Release workflow automation currently lacks permission to create release PRs; `v0.1.0-rc.1` policy and complete artifact/release pipeline remain pending. No new PR URL, production activation or real-vault approval evidence is inferred from this local capability work.
