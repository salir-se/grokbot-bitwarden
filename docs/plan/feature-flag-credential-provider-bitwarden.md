# Feature Flag Registration: `credential_provider_bitwarden`

**Flag identifier:** `credential_provider_bitwarden`
**Environment variable:** `CREDENTIAL_PROVIDER_BITWARDEN_ENABLED`
**Default value:** `false` (global kill switch + per-user opt-in, [`FR-1`](../spec/04-requirements.md#41-functional-requirements-fr))
**Configuration registry:** [`.env.example.d/20-feature-flags.env`](../../.env.example.d/20-feature-flags.env)
**Runtime validator:** [`packages/common/src/config.ts`](../../packages/common/src/config.ts) (`parseRuntimeConfig`, `isBitwardenProviderEnabled`)
**Tracking cleanup/graduation issue:** `TODO(#<issue-number>): pending operator execution of gh issue create below`

---

## 1. Purpose and Scope

In `grokbot-bitwarden`, native credential release requires fresh explicit human approval in a Bitwarden client and strict isolation between the agent and any plaintext secrets. This flag gates **Track 1 (First-Party Native Provider)** credential-provider dispatch (`RequestBitwardenLogins`, `FillCredential`, native pairing, and receiver/controller dispatch) behind a fail-closed default-off toggle so incomplete or unattested production environments return `FEATURE_DISABLED` instead of exposing an unverified credential flow ([`04-requirements.md` `FR-1`, `SEC-2`](../spec/04-requirements.md)).

**Track 2 boundary:** The public MCP companion (`packages/mcp-plugin`) provides strictly non-secret guidance, text scrubbing, and owner-scoped metadata diagnostics; enabling or installing the Track 2 companion **never** enables `credential_provider_bitwarden` and never unlocks native browser autofill.

## 2. Graduation and Removal Criteria (Track 1 Gates A–C)

Before graduating `credential_provider_bitwarden` from default-off (`false`) to enabled in staging/production or retiring the flag after GA rollout, all three owner gates recorded in [Requirements Resolution §Essential decision bundles](../spec/12-requirements-resolution.md#essential-decision-bundles) must close with recorded evidence:

1. **Gate A — Platform & Product Baseline:**
   - First-party SpaceXSI ownership and supported hosted browser/Broker/secure-ingress APIs confirmed.
   - Upstream native approval / receiver integration path resolved (`bitwarden/agent-access#166` desktop/mobile approval UI and `#167` approved-item remote fill API, or an approved first-party managed receiver profile).
2. **Gate B — Security & Interoperability:**
   - Fresh human approval attestation verified end-to-end (`NV-01`..`NV-04`, closing `SEC-2` rather than timed auto-approval caches).
   - Receiver artifact/channel integrity, browser CDP control-plane isolation (`ADR-0008`), atomic/fenced extension fill, residual DOM masking, and relay interoperability verified under `PR-11` (`packages/e2e-tests`) and `PR-13` release qualification.
   - Provisional denial-pause policy (`SEC-11`) accepted or replaced by the security owner.
3. **Gate C — Data Handling, Privacy & Recovery:**
   - External FIPS 140-3 HSM Cloud KMS provisioned for production DEK wrapping (`ADR-0003` — `LocalDevKms` hard-rejected in production).
   - Data residency (`NFR-12`), DPA/disclosure, backup retention, 5 s live disconnect cleanup (`FR-13`), and D1 restore revocation reconciliation (`RB-KMS-01`) verified.

Until all three gates are signed off in [`docs/runbooks/operator-ga-checklists.md`](../runbooks/operator-ga-checklists.md), `parseRuntimeConfig` in `packages/common/src/config.ts` hard-rejects `CREDENTIAL_PROVIDER_BITWARDEN_ENABLED=true` in `production` with `TRACK1_GATES_UNATTESTED`.

## 3. Operator Registration Command (`gh issue create`)

An operator with repository triage/write permissions must register the GitHub tracking issue for graduation/cleanup of `credential_provider_bitwarden` and replace the `TODO(#<issue-number>)` placeholder above with the created issue link:

```bash
gh issue create \
  --repo salir-se/grokbot-bitwarden \
  --title "chore(flags): track graduation & removal of credential_provider_bitwarden (Track 1 Gates A-C)" \
  --label "feature-flag,security,track-1" \
  --body "$(cat <<'EOF'
## Feature Flag Tracking: `credential_provider_bitwarden`

- **Env Var:** `CREDENTIAL_PROVIDER_BITWARDEN_ENABLED` (default `"false"`)
- **Registry:** `.env.example.d/20-feature-flags.env`
- **Validator:** `packages/common/src/config.ts` (`parseRuntimeConfig`)
- **Policy:** `AGENTS.md` §1.5 requires every feature flag to have a tracked cleanup/graduation issue.

### Exit / Removal Criteria
- [ ] Gate A: SpaceXSI platform baseline & `#166`/`#167` (or reviewed receiver profile) signed off
- [ ] Gate B: `NV-01..04` fresh human approval attestation, `PR-11` canary suite, and `PR-13` qualification passed
- [ ] Gate C: External FIPS 140-3 Cloud KMS (`ADR-0003`) and `RB-KMS-01` restore reconciliation verified
- [ ] Graduated in production or permanently retired via expand -> migrate -> contract
EOF
)"
```
