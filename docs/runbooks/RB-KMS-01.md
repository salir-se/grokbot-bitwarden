# RB-KMS-01: KMS Key Failure, Rotation, D1 Restore & Revocation Fencing

**Alert rules covered:** `ALERT-KMS-DEK-FAILURE` (see [SLO Burn-Rate Alert Rules](../../infra/alerts/slo-burn-rate.json))
**Applies to:** `key-authority`, `fill-executor`, `ap-relay` (D1 + `PresenceBindingDurableObject`)

---

## 1. Purpose and Governing Boundaries

Long-term connection cryptographic material (identity seed, PSK, persisted Noise state) is envelope-encrypted per connection using KMS-managed Data Encryption Keys (DEKs) ([`SEC-4`](../spec/04-requirements.md#43-security-requirements-sec), [ADR-0003](../adr/0003-kms-envelope-encryption-pairing-session-keys.md)). Production deployments **must** use an external FIPS 140-3 HSM-backed Cloud KMS over HTTPS (`LocalDevKms` is hard-rejected whenever `APP_ENV=production` or `GROKBOT_ENV=production`, Gate C).

**Backup & restore safety invariant (`T-DAT-03`):** Deleting a live key row removes active use, **not** historical database backups. Restoring a D1/SQLite snapshot from before a disconnect or revocation **must** fence all restored connections and reconcile against the independent authoritative `revoked_connection_ids` record before any credential operation is allowed ([Architecture §7.2](../spec/07-architecture.md)).

---

## 2. Trigger

- **Page:** `ALERT-KMS-DEK-FAILURE` — 3 or more `worker_exception` or `fill_credential_failed` events from `key-authority` within 5 minutes, or unwrap/authority signature errors during bootstrap/key-release.
- **Manual:** Scheduled CMK rotation, Cloud KMS outage, or D1 Time Travel / SQLite backup restore operation.

---

## 3. Triage Steps

1. **Determine KMS failure mode:**
   - **Network/IAM error to external Cloud KMS:** Check HTTPS reachability, TLS 1.3 verification, and KMS IAM key policy / CMK state (disabled, pending deletion, or throttled).
   - **Environment mismatch (`LocalDevKms` rejection):** Confirm `APP_ENV`, `CONFIG_PROFILE`, and `GROKBOT_ENV` are not misconfigured with a local KMS adapter in staging/production.
   - **Corrupt or revoked envelope:** Check whether the `connection_id` exists in `revoked_connection_ids` or `PresenceBindingDurableObject` has `revoked: true`.
2. **Assess blast radius:**
   - Note that active 24-hour Noise rekeys require **zero** KMS calls once a session DEK is cached; KMS errors impact cold starts, new pairings, and receiver key-bootstrap unwraps.

---

## 4. Recovery & D1 Restore Procedures

### A. Recovering External KMS Outages or IAM Failures

1. Verify CMK availability and IAM decrypt/unwrap permissions in the external Cloud KMS console/CLI.
2. Do **not** fall back to `LocalDevKms` or unencrypted key storage under any circumstance.
3. If an IAM credential rotated, update the encrypted secret in the matching root `*.enc.json` via `sops` and redeploy with process-scoped decryption (`wrangler deploy --secrets-file`).
4. Existing connected peers continue until DEK cache eviction or cold start; new pairings return `PAIRING_FAILED` / `INTERNAL` cleanly without leaking key material.

### B. Planned CMK Rotation

1. Create the new CMK version in the external Cloud KMS while keeping the previous CMK version enabled for unwrap (dual-read overlap window).
2. Re-wrap existing per-connection DEK envelopes lazily or via an authorized batch job.
3. Confirm zero unwrap calls still reference the old CMK version before scheduling old CMK version retirement.

### C. D1 Time Travel / Backup Restore Reconciliation (`T-DAT-03`)

Whenever a D1 or SQLite backup is restored:

1. **Fence immediately:** Keep `CREDENTIAL_PROVIDER_BITWARDEN_ENABLED=false` (or fence all restored connections) before serving traffic.
2. **Reconcile against independent revocation authority:**
   - Query the independent `revoked_connection_ids` tombstone store and `PresenceBindingDurableObject` generation state.
   - Mark any connection present in the independent revocation log as `revoked`/`disconnected` and delete its restored encrypted key child row immediately.
   - If independent revocation evidence is unavailable or uncertain for a connection, **fence that connection and require owner re-pairing** rather than trusting the restored snapshot's pre-disconnect state.
3. **Verify Noise state hygiene:** Never resume old Noise nonce counters from a backup snapshot; rotate to a fresh epoch/generation or require re-pairing.

---

## 5. Verification

- Run `bun test packages/common/test/repository/sqlite.contract.test.ts packages/common/test/repository/d1.integration.test.ts` (covers `T-DAT-01..03` restore fencing).
- Verify `ALERT-KMS-DEK-FAILURE` clears and test pairing/unwrap succeeds against the staging KMS CMK.
- Confirm zero `LocalDevKms` references are active in `APP_ENV=production` or `GROKBOT_ENV=production`.
