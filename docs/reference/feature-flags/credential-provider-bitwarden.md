# Feature Flag Registration: `credential_provider_bitwarden`

**Flag identifier:** `credential_provider_bitwarden`
**Environment variable:** `CREDENTIAL_PROVIDER_BITWARDEN_ENABLED`
**Default value:** `false` (specified as a global kill switch plus per-user opt-in by [`FR-1`](../../spec/04-requirements.md#41-functional-requirements-fr))
**Configuration registry:** [`.env.example.d/20-feature-flags.env`](../../../.env.example.d/20-feature-flags.env)
**Configuration validator:** [`packages/common/src/config.ts`](../../../packages/common/src/config.ts) (`parseRuntimeConfig`, `isBitwardenProviderEnabled`)
**Default-off CI check:** [`scripts/ci/track1-default-off.ts`](../../../scripts/ci/track1-default-off.ts)
**Tracking cleanup/graduation issue:** [#24 — Qualify and graduate the Bitwarden activation gate](https://github.com/salir-se/grokbot-bitwarden/issues/24)

---

## 1. Purpose and Scope

Native credential release must require fresh, explicit human approval in a Bitwarden client, and plaintext secrets must stay out of the agent's reach. The requirements therefore call for this flag to keep **Track 1 (First-Party Native Provider)** credential dispatch off by default and to act as an operator emergency stop ([`04-requirements.md` `FR-1`, `SEC-2`](../../spec/04-requirements.md)).

**Track 2 boundary:** The public MCP companion (`packages/mcp-plugin`) provides only non-secret guidance, text scrubbing, and owner-scoped metadata diagnostics. Enabling or installing it **never** enables `credential_provider_bitwarden` and never unlocks native browser autofill.

## 2. Current Implementation Status (as of 2026-12-05)

The flag is **registered and validated, but not yet a deployed runtime control.** Read this before relying on it in an incident.

| What exists | Where | What it does |
| --- | --- | --- |
| Environment value, default `false` | `.env.example.d/20-feature-flags.env` | Documents the value; CI fails if the default is not `false`. |
| Validator | `parseRuntimeConfig` | Parses the value and rejects `true` in `production` with `TRACK1_GATES_UNATTESTED`. |
| Helper | `isBitwardenProviderEnabled` | Returns the effective value. **Only the CI default-off script calls it.** |

What does **not** exist yet:

- **No runtime evaluation point.** `fill-executor`, `browser-receiver`, `key-authority`, `ap-relay` and `mcp-plugin` do not read this flag. Setting it to `false` on a running host does **not** fence new work or return `FEATURE_DISABLED`.
- **No per-user opt-in store.** The per-user half of `FR-1` is specified but not implemented.
- **No trusted configuration owner.** No service owns changes to the flag at runtime. Ordinary model tools must never be able to change it.

How Track 1 is actually kept off today:

- The local candidate admits work only through an explicitly enrolled sealed profile ([ADR-0020](../../adr/0020-independent-receiver-enrollment-and-live-leases.md)). Its capability records keep `production: false` and `fresh_approval_verified: false`, and the controller and Browser Host refuse any other value.
- Production configuration that enables the flag fails validation with `TRACK1_GATES_UNATTESTED`.
- Emergency stops use the real fences in [RB-KILL-01](../../runbooks/RB-KILL-01.md): relay presence revoke, the per-owner relay kill switch, and key-authority connection revoke.

## 3. Graduation or Removal Criteria (issue #24)

Close [#24](https://github.com/salir-se/grokbot-bitwarden/issues/24) only with a reviewed graduation or removal change backed by evidence from the exact source being shipped. Each line needs linked evidence (PR, CI run, signed checklist entry). None of them can be met by local fixtures alone.

### 3.1 Keep production off until the external gates close

These are the Track 1 owner gates recorded in [Requirements Resolution §Essential decision bundles](../../spec/12-requirements-resolution.md#essential-decision-bundles) and signed off in [`operator-ga-checklists.md` §3](../../runbooks/operator-ga-checklists.md):

- [ ] **Gate A — Platform and product baseline.** First-party SpaceXSI ownership and supported hosted browser/Broker/secure-ingress APIs are confirmed. The upstream native approval and receiver path is resolved: `bitwarden/agent-access#166` (approval UI) and `#167` (approved-item remote fill), or an approved first-party managed receiver profile.
- [ ] **Gate B — Security and interoperability.** Fresh human approval is verified end to end with a real person in Bitwarden (`NV-01`..`NV-04`, closing `SEC-2`), not by scripted fixture decisions or timed approval caches. Receiver and session identity, authority/bootstrap, browser CDP isolation ([ADR-0008](../../adr/0008-browser-cdp-control-plane-isolation.md)), fenced extension fill and relay interoperability are verified by the `PR-11` canary suite and `PR-13` release qualification. The provisional denial-pause policy (`SEC-11`) is accepted or replaced.
- [ ] **Gate C — Data handling, privacy and recovery.** An external FIPS 140-3 HSM Cloud KMS wraps production keys ([ADR-0003](../../adr/0003-kms-envelope-encryption-pairing-session-keys.md); `LocalDevKms` is rejected in production). Data residency (`NFR-12`), DPA/disclosure, backup retention, 5-second disconnect cleanup (`FR-13`) and D1 restore revocation reconciliation ([RB-KMS-01](../../runbooks/RB-KMS-01.md)) are verified.

### 3.2 Make the gate real before anyone depends on it

- [ ] **Owner and evaluation points registered.** Name the trusted configuration owner and list every runtime evaluation point (at least controller admission and Browser Host dispatch) in this document **before** adding any operational global or per-user flag service.
- [ ] **No model control.** Tests prove that no MCP tool, model command, ordinary HTTP endpoint or restored application database row can change the flag.
- [ ] **Fence semantics proven.** Tests prove that turning the gate off fences new work and preserves uncertain in-flight effects (reported as unknown, not as success). Docs and tests keep that fence separate from confirmed receiver erasure, process termination and recovery, which stay with the [RB-KILL-01](../../runbooks/RB-KILL-01.md) revoke fences.

### 3.3 Update everything together, then decide

- [ ] In one PR, update the PRD ([`03-prd.md`](../../spec/03-prd.md)), acceptance criteria ([`05-user-stories-acceptance.md`](../../spec/05-user-stories-acceptance.md)), configuration docs ([`environment-configuration.md`](../../architecture/environment-configuration.md), `.env.example.d/20-feature-flags.env`), the [capability support matrix](../../runbooks/capability-support-matrix.md), [RB-KILL-01](../../runbooks/RB-KILL-01.md) and this file.
- [ ] Record staged rollout and rollback evidence (staging first, then a bounded production cohort, including a rehearsed rollback).
- [ ] Record the decision: **keep** a permanent operational emergency control, or **remove** the temporary rollout gate through expand → migrate → contract. Then close #24.

## 4. Out of Scope

Issue #24 and this document do not authorize deployment, production activation or a new feature-flag service. The current local candidate is sample qualification only.
