# Operator GA & Deployment Execution Checklists

**Applies to:** Live Cloudflare, GitHub governance, feature-flag issue registration, Track 1 Gates A–C sign-off, and `v0.1.0` release tag/publication (operator-executed actions outside repo-local CI).
**Related docs:** [Verified Worker Promotion](./verified-worker-promotion.md) · [Track 2 Deployment Runbook](./track2-companion-deployment-and-grok-verification.md) · [Capability Support Matrix](./capability-support-matrix.md)

---

## 1. Cloudflare Infrastructure Provisioning (`staging` & `production`)

Complete these steps separately for `staging` and `production` (never combine staging and production environments in one `mise` invocation per [Environment & Secrets](../architecture/environment-and-secrets.md#never-combine-staging-and-production)):

- [ ] **Create Cloudflare D1 database:** `grokbot-bitwarden-db-staging` / `grokbot-bitwarden-db-production` (with explicit EU/US jurisdiction hint per `NFR-12`). Record UUID in GitHub Environment variable `CLOUDFLARE_D1_DATABASE_ID`.
- [ ] **Apply immutable D1 SQL migrations separately before Worker promotion:**
  ```bash
  MISE_ENV=staging mise exec -- wrangler d1 migrations apply grokbot-bitwarden-db-staging --remote
  ```
  Verify `migrations/` history matches cleanly without modifying `0001_initial_schema.sql` ([Verified Worker Promotion](./verified-worker-promotion.md#separate-sql-migration-procedure)).
- [ ] **Create Cloudflare KV namespace:** `STATUS_KV` (`retention:last-run` job health only). Record 32-hex ID in GitHub Environment variable `CLOUDFLARE_STATUS_KV_ID`.
- [ ] **Configure Cloudflare mTLS & Access policy for `POST /control/presence`:**
  - Enable Cloudflare Client Certificates / mTLS on the `ap-relay` hostname so `request.cf.tlsClientAuth` (`certPresented: "1"`, `certVerified: "SUCCESS"`, `certRevoked: "0"`, `certFingerprintSHA256`) is populated at the edge.
  - Set GitHub Environment variables `PRESENCE_AUDIENCE` (exact canonical `https://` origin) and `PRESENCE_CONTROLLERS` (JSON map `{ "<controller_id>": { "public_key": "...", "cert_sha256": "...", "users": [...] } }`, zero private keys).
- [ ] **Provision SOPS-encrypted operator secrets (`.env.global.enc.json`, `.env.staging.enc.json`, `.env.production.enc.json`, `.env.ci.enc.json`):**
  - Store `CLOUDFLARE_API_TOKEN`, `AXIOM_API_TOKEN`, and external Cloud KMS credentials (`staging` / `production` keys strictly separate).
  - Verify `bun run check:secrets` passes with zero plaintext files.
- [ ] **Deploy & attach standalone Tail Worker (`packages/ap-relay/src/tail-worker.ts`):**
  - Deploy `grokbot-bitwarden-tail-<env>` and attach as Tail Consumer to both `grokbot-bitwarden-ap-relay-<env>` and `grokbot-bitwarden-mcp-plugin-<env>`.
  - Load [SLO Burn-Rate Alert Rules](../../infra/alerts/slo-burn-rate.json) into Axiom / alerting backend and test paging for `ALERT-CANARY-SCRUBBER-HIT` ([RB-CANARY-01](./RB-CANARY-01.md)).

---

## 2. GitHub Repository & Environment Governance

Verify these controls using GitHub Settings or `gh api` before promoting or tagging `v0.1.0`:

- [ ] **Verify `.github/CODEOWNERS` teams exist:** Confirm `@salir-se/maintainers`, `@salir-se/security`, and `@salir-se/platform` team slugs exist in the `salir-se` GitHub organization.
- [ ] **Enable branch protection / ruleset on `main`:**
  - Require pull requests with at least 1–2 approvals and `require_code_owner_reviews: true`.
  - Require status checks (`code-check`, `docs-check`, E2E where configured) to pass before merge.
  - Restrict force pushes and deletions.
- [ ] **Verify `can_approve_pull_request_reviews` & self-review prevention:**
  - Confirm GitHub Actions cannot approve pull requests (`default_workflow_permissions: read`, `can_approve_pull_request_reviews: false` at repo/org settings).
  - Verify both `staging` and `production` GitHub Environments have **Required reviewers** enabled and **`prevent_self_review: true`** (`deploy.yml` queries the GitHub Environments API and aborts promotion if `prevent_self_review !== true`).
- [x] **Register feature-flag tracking issues:**
  - `credential_provider_bitwarden`: [#24](https://github.com/salir-se/grokbot-bitwarden/issues/24), with the [registration and graduation checklist](../reference/feature-flags/credential-provider-bitwarden.md).
  - `allow_item_name_discovery`: [#26](https://github.com/salir-se/grokbot-bitwarden/issues/26), with the [registration and graduation checklist](../reference/feature-flags/allow-item-name-discovery.md).
- [ ] **Open the `local_cli_source` tracking issue** before any code reads the flag, then link it from its [registration and graduation checklist](../reference/feature-flags/local-cli-source.md).

---

## 3. Track 1 Native Activation Gates A–C Sign-Off

Keep `CREDENTIAL_PROVIDER_BITWARDEN_ENABLED=false` across staging and production until **all** items below are signed off with recorded evidence:

- [ ] **Gate A (Platform & Product Baseline):** SpaceXSI first-party platform/Broker API approval recorded; upstream `#166` (native Bitwarden UserClient approval UI) and `#167` (approved-item remote fill) or approved managed receiver profile signed off.
- [ ] **Gate B (Security & Interoperability):**
  - Fresh explicit human approval enforced and attested (`NV-01`..`NV-04`, closing `SEC-2`; stock `aac` timed auto-approval cache rejected with `APPROVAL_POLICY_UNVERIFIED`).
  - `packages/e2e-tests` security canary & lifecycle suite (`PR-11`) passes with zero leaked canary secrets (`T-SEC-01..19`).
  - Browser CDP control-plane isolation (`ADR-0008`), extension fill fencing, and provisional `SEC-11` denial policy signed off by Security Lead.
- [ ] **Gate C (Data Handling, Privacy & Recovery):**
  - External FIPS 140-3 HSM Cloud KMS provisioned and verified (`ADR-0003`, zero `LocalDevKms` in production).
  - Data residency (`NFR-12`), DPA/privacy disclosures, 5 s live disconnect cleanup (`FR-13`), and D1 restore revocation reconciliation (`RB-KMS-01`) verified.

---

## 4. `v0.1.0` Release Qualification & Tagging Steps

Execute only after all repo-local gates and `PR-11`/`PR-12`/`PR-13`/`PR-14` artifacts are merged to `main`:

- [ ] **Full local & CI gate green on exact `main` commit SHA:**
  ```bash
  bun install --frozen-lockfile
  bun run format:check
  bun run verify
  bun run audit
  actionlint
  ```
- [ ] **Verify release assembly & ADR-0022 qualification artifacts:**
  - Confirm multi-arch target inventories (`linux-x64`, `linux-arm64`), `gbb-browser-receiver-mv3.zip`, `grok-bitwarden-plugin.zip`, SPDX/CycloneDX SBOMs, `THIRD_PARTY_NOTICES.txt`, official ICU 78.3 correspondence, relink retention bundle, `CHECKSUMS.sha256`, and `provenance.intoto.jsonl` are generated and verified, and that the release page publishes them packaged as described in [release asset names](../architecture/release-candidates.md#release-asset-names).
  - Confirm `CREDENTIAL_PROVIDER_BITWARDEN_ENABLED` remains `"false"` by default in released artifacts unless Gates A–C are explicitly closed.
- [ ] **Verify Cloudflare Workers promotion (`deploy.yml`):**
  - Dispatch `dry_run=true` on exact `main` SHA, verify `manifest_sha256`, then dispatch `dry_run=false` for `staging` and `production` after required reviewer approval.
- [ ] **Run Track 2 live Grok Bot smoke (`T-GCI-14`):**
  - Complete [Track 2 Deployment & Grok Verification Runbook](./track2-companion-deployment-and-grok-verification.md) and archive sanitized evidence.
- [ ] **Tag and publish `v0.1.0`:**
  - Create signed tag `v0.1.0` on the verified `main` commit and publish release artifacts + retention bundle per operator release authorization.
