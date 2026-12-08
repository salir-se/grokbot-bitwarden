# Feature Flag Registration: `allow_item_name_discovery`

**Flag identifier:** `allow_item_name_discovery` (a per-connection owner consent, not an environment variable)
**Default value:** `false`
**Authoritative store:** independent `key-authority` discovery policy (`setDiscoveryPolicy`, additive migration `0003`). Only trusted owner management can change it.
**Metadata copy:** D1 `connections.allow_item_name_discovery` ([`schema.ts`](../../../packages/common/src/repository/schema.ts)). This copy is informational only and cannot authorize peer traffic or reset the quota.
**Configuration docs:** [Local discovery opt-in registration](../../architecture/environment-configuration.md#local-discovery-opt-in-registration)
**Design decision:** [ADR-0025 — local managed discovery and targeted release](../../adr/0025-local-managed-discovery-and-targeted-release.md)
**Implementation handoff and evidence:** [PR10 discovery handoff](../../archive/plan/pr10-discovery-module-handoff.md)
**Tracking cleanup/graduation issue:** [#26 — Qualify and graduate opted-in managed item discovery](https://github.com/salir-se/grokbot-bitwarden/issues/26)

---

## 1. Purpose and Scope

Discovery lets an agent search the owner's Bitwarden item **names and registrable hosts** so it can choose the right login, without ever seeing usernames, passwords, TOTP seeds, notes or raw vault IDs. Even names and hosts reveal which accounts a person has, so the owner must opt in explicitly for each paired connection. Choosing a result never releases a credential: release still needs its own fresh human approval ([`SEC-2`](../../spec/04-requirements.md), [US-16](../../spec/05-user-stories-acceptance.md), [US-23](../../spec/05-user-stories-acceptance.md)).

## 2. Current Implementation Status (as of 2026-12-05)

| Area | Status |
| --- | --- |
| Default | Off. Unknown or stock profiles fail `FEATURE_UNAVAILABLE` with zero probes; a configured but disabled profile fails `FEATURE_DISABLED`. |
| Consent binding | Owner, connection, actual paired peer fingerprint, profile `gbb-managed-discovery-v1` and a monotonic policy revision, all held by `key-authority`. No HTTP setter, environment variable or model command grants consent. |
| Quota | Independent rolling ledger, at most 30 searches per hour per connection. It survives restart, reopen and re-enrollment, and is never refunded. |
| Authorization | Fresh signed challenge per operation. Permits last at most 5 seconds and never extend the original operation deadline. Checkpoint acknowledgment is required. |
| Output | Bounded `{ item_ref: "bwi_<ULID>", name, hosts[] }` only. Raw IDs stay in receiver memory and are bound to context and epoch. Known held values cannot be echoed. |
| Peer | **Local managed test peer only**, using explicit scripted one-shot fixture decisions. Capabilities stay `production: false` and `fresh_approval_verified: false`. |
| Evidence so far | Local compiled discovery journey and full local gate; see the [handoff](../../archive/plan/pr10-discovery-module-handoff.md#qualification-checkpoint). Exact-source CI publication is still a [remaining gate](../../archive/plan/pr10-discovery-module-handoff.md#remaining-gates). |

The project-managed profile is **not** upstream Bitwarden support. Stock Agent Access (`aac` v0.11.0) has no `credential-discover`, and nothing here may say otherwise.

## 3. Graduation or Removal Criteria (issue #26)

Close [#26](https://github.com/salir-se/grokbot-bitwarden/issues/26) only with a reviewed change backed by evidence from the exact source being shipped. Each line needs linked evidence. Lines marked ⛔ depend on things outside this repository and cannot be met by local fixtures.

### 3.1 Consent and profile binding

- [ ] Owner opt-in and policy revision are bound to the actual paired peer and profile. A different peer needs explicit trusted reconfiguration. Tests cover re-pairing to a new fingerprint.
- [ ] Stock or unconfigured Agent Access stays unavailable **before** any extension traffic (zero speculative probes).
- [ ] No doc, UI copy, capability descriptor or marketplace text advertises the managed profile as upstream Bitwarden support.

### 3.2 Limits that must hold under adversarial timing

Regression tests must prove that none of these can bypass the 30-per-hour quota, the original operation deadline, fresh signed challenges or checkpoint acknowledgment:

- [ ] owner opt-out and revocation during an in-flight search (pending permits and receiver mappings are invalidated)
- [ ] controller, Browser Host or authority restart mid-operation
- [ ] delayed peer replies arriving after the permit or operation deadline
- [ ] duplicate or replayed attempts with the same and with different operation IDs

### 3.3 Privacy

- [ ] Metadata contains only bounded names, registrable hosts and ephemeral `bwi_` references bound to context and epoch.
- [ ] Raw vault IDs, credentials and echoes of held values never leave the receiver. Canary tests (`T-SEC-01`) cover host IPC, logs, traces and application files.
- [ ] A selected item still requires a separate release with its own approval. Selection alone never fills.

### 3.4 Real-world qualification

- [ ] Real compiled browser, peer and authority journeys, privacy and failure regressions, normal commit/push hooks and exact-source CI pass. Record them in the handoff.
- [ ] Publish an updated [capability support matrix](../../runbooks/capability-support-matrix.md) row stating exactly what is supported.
- [ ] ⛔ A real Bitwarden UserClient with discovery support (upstream, or an approved first-party managed receiver).
- [ ] ⛔ Fresh approval by a real person in Bitwarden for the selected-item release (`NV-01`..`NV-04`), not scripted fixture decisions.
- [ ] ⛔ Hosted platform support and production authority authentication (Track 1 Gates A–C, shared with [#24](credential-provider-bitwarden.md#3-graduation-or-removal-criteria-issue-24)).

### 3.5 Update everything together, then decide

- [ ] In one PR, update the configuration docs, PRD ([`03-prd.md`](../../spec/03-prd.md)), acceptance criteria ([`05-user-stories-acceptance.md`](../../spec/05-user-stories-acceptance.md), US-16 and US-23), runbooks and this file.
- [ ] Record the decision: **keep** discovery as a permanent capability controlled by owner consent (opt-in stays explicit and default-off), or **remove** the experimental feature together with its migration and codecs. Graduating never enables discovery silently and never waives fresh approval for credential release. Then close #26.

## 4. Out of Scope

Issue #26 and this document authorize no production activation, marketplace registration, upstream protocol claim or automatic consent change.
