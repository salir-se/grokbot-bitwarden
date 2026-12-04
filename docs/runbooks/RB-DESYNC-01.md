# RB-DESYNC-01: Noise Desync, Epoch Mismatch & Lost Submission Recovery

**Alert rules covered:** `SLO-FILL-CREDENTIAL-BURN`, `ALERT-PROTOCOL-REPLAY-OR-UNKNOWN-DROP` (see [SLO Burn-Rate Alert Rules](../../infra/alerts/slo-burn-rate.json))
**Applies to:** `fill-executor` (opaque Fill Controller & Browser Host), `browser-receiver` (MV3 Extension Credential Receiver), `ap-relay`

---

## 1. Purpose and Governing Boundaries

In `grokbot-bitwarden`, approved Bitwarden logins decrypt only inside the restricted Extension Credential Receiver under an authoritative `Noise_NNpsk2` session, bound to a single connection epoch, Chrome tab/document generation, and exact HTTPS origin. Because replaying an uncertain form submission could double-submit credentials or insert them into a navigated page, the system fences stale epochs and fails closed rather than retrying blindly:

- **Restart & epoch fencing:** When the authoritative receiver transport or Fill Controller restarts, old transport epochs and pending protocol request IDs are fenced and transitioned to terminal unavailable states without re-requesting credentials automatically ([`FR-26`](../spec/04-requirements.md#41-functional-requirements-fr)).
- **Lost submission acknowledgments:** Before any submit action occurs, the controller commits unique operation intent; if the acknowledgment is lost and submission may have happened, the grant is consumed and returns `SUBMISSION_UNKNOWN` without automatic retry ([`SEC-19`](../spec/04-requirements.md#43-security-requirements-sec)). **Never treat `submitted` as `signed in`.**
- **Protocol hardening:** Unknown Agent Access message types and replayed Noise frames are dropped and counted ([`NFR-11`](../spec/04-requirements.md#42-non-functional-requirements-nfr), `T-SEC-04`).

---

## 2. Triggers

- **Page:** `SLO-FILL-CREDENTIAL-BURN` — `fill_credential_failed` error rate (`FILL_FAILED`, `SUBMISSION_UNKNOWN`, `HOST_MISMATCH`, `GRANT_GONE`) or `latency_ms` (> 4,000 ms p95 / 15,000 ms hard timeout, [`NFR-2`](../spec/04-requirements.md#42-non-functional-requirements-nfr)) burns budget.
- **Ticket:** `ALERT-PROTOCOL-REPLAY-OR-UNKNOWN-DROP` — `protocol_unknown_message_dropped` or `noise_replay_dropped` exceeds 25 events in 15 minutes.

---

## 3. Triage Steps

1. **Classify the failure code in sanitized telemetry (`error_code` and `event`):**
   - `SUBMISSION_UNKNOWN`: Submission intent was committed, and either MV3 suspension, browser crash, or transport drop prevented receipt confirmation.
   - `noise_replay_dropped` / `PROTOCOL_ERROR`: Out-of-order, replayed, or stale-nonce `XChaCha20-Poly1305` frame (`Noise_NNpsk2` desync).
   - `GRANT_GONE` / `HOST_MISMATCH`: Stale epoch, wrong conversation/agent/browser tuple, or page navigation/redirect changed origin before input.
   - `protocol_unknown_message_dropped`: Peer sent an unallowlisted Agent Access message type (`NFR-11`).
2. **Check whether MV3 receiver suspension or host restart occurred:**
   - Inspect `fill-executor` / `browser-host` health and check whether Chrome terminated/restarted the MV3 service worker mid-operation.
   - Verify no second controller instance holds a competing transport epoch for the same `connection_id` (violating the single-writer epoch rule in [Architecture §7.2](../spec/07-architecture.md)).
3. **Check cleanup & quarantine state:**
   - If cleanup acknowledgment was unverified after possible input, verify the Browser Broker kept observation exclusion and target quarantine active rather than releasing screenshots/DOM to the agent ([`SEC-8`](../spec/04-requirements.md#43-security-requirements-sec)).

---

## 4. Recovery Actions

1. **For `SUBMISSION_UNKNOWN`:**
   - **Do NOT replay the operation or extend the grant TTL.** The grant must remain consumed (`next_action: ask_user`).
   - Direct the user to verify the target website state manually or via a fresh redacted observation check after target cleanup/quarantine completes.
2. **For `noise_replay_dropped` / `noise_desync`:**
   - Fence the old receiver epoch in `PresenceBindingDurableObject` (incrementing `generation` with a new `epoch` and fresh `relay_session`) and invalidate stale receiver grants.
   - Trigger a clean `Noise_NNpsk2` re-handshake using the encrypted connection key material (or require owner re-pairing if Noise state consistency cannot be verified; see [Extension and Key-Bootstrap Recovery](./extension-and-key-bootstrap-recovery.md)).
   - Never restore an old Noise nonce counter from a backup snapshot.
3. **For `protocol_unknown_message_dropped` spikes:**
   - Verify the connected `UserClient` version matches pinned `bitwarden/agent-access` v0.11.0 compatibility expectations; check whether an incompatible client upgrade introduced unsupported frames.
4. **For `HOST_MISMATCH` / `GRANT_GONE` spikes:**
   - Confirm whether web page redirects or prompt-injection attempts targeted an off-origin URL (`SEC-6`, `SEC-13`); verify no login values were typed into the replacement target.

---

## 5. Verification

- Confirm no duplicate form submissions or reconstructed credential payloads occurred in `key-authority` witness logs or `fill-executor` receipts.
- Confirm `SLO-FILL-CREDENTIAL-BURN` returns below threshold and `noise_replay_dropped` stops incrementing after epoch rotation.
- Confirm affected browser contexts with unverified cleanup were discarded/quarantined before agent control resumed.
