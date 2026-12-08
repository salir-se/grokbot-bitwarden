# RB-KILL-01: Emergency Stop, Global Kill Switch & Revoke Spike Response

**Alert rules covered:** `ALERT-REVOKE-SPIKE`, `ALERT-DISCONNECT-CLEANUP-MISS` (see [SLO Burn-Rate Alert Rules](../../infra/alerts/slo-burn-rate.json))
**Applies to:** `ap-relay`, `fill-executor`, `browser-receiver`, `key-authority`, `mcp-plugin`

---

## 1. Purpose and Governing Boundaries

Operators must be able to halt Track 1 native Bitwarden credential-provider dispatch and Track 2 companion metadata operations immediately when abuse, authentication anomalies, or cleanup failures occur:

- **Global feature flag (`credential_provider_bitwarden`) — specified, not yet a runtime fence:** `FR-1` specifies this default-off flag as the global kill switch. Today only configuration validation and CI read it; no running service checks it, so setting `CREDENTIAL_PROVIDER_BITWARDEN_ENABLED=false` on a live host does **not** stop new requests. Use the relay and key-authority fences in §4.A. [Issue #24](https://github.com/salir-se/grokbot-bitwarden/issues/24) tracks making it a real runtime fence or removing it ([status](../reference/feature-flags/credential-provider-bitwarden.md#2-current-implementation-status-as-of-2026-12-05)).
- **5-second disconnect & fence guarantee (`FR-13`, `SEC-10`):** Disconnect/revoke must fence new work immediately and instruct receiver key/grant deletion within 5 seconds. If receiver cleanup acknowledgment fails or times out, the system must retain the fence, keep browser access quarantined, and alert (`disconnect_cleanup_missed`) rather than falsely reporting erasure success.
- **Session invalidation & denial protection (`FR-14`, `SEC-11`):** 3 consecutive UserClient authentication failures transition the connection to `revoked`; 5 distinct denials in 600 s trigger a 600 s connection pause (`RATE_LIMITED`).

---

## 2. Triggers

- **Page:** `ALERT-REVOKE-SPIKE` — `connection_revoked` (`CONNECTION_REVOKED`, `PAIRING_FAILED`) exceeds 10 events in 10 minutes (`FR-14`).
- **Page:** `ALERT-DISCONNECT-CLEANUP-MISS` — `disconnect_cleanup_missed` fires when receiver cleanup/key erasure exceeds the 5,000 ms deadline (`FR-13`).
- **Manual:** Security/platform operator invokes emergency stop due to upstream incident, `RB-CANARY-01`, or compromised controller/receiver build.

---

## 3. Triage Steps

1. **For `ALERT-REVOKE-SPIKE`:**
   - Check whether revocations are concentrated on one `UserClient` endpoint/version (e.g., upstream `bitwarden/agent-access` outage or expired session tokens triggering the `FR-14` 3-failure rule) or spread across multiple tenants/controllers.
   - Verify whether `PRESENCE_CONTROLLERS` or controller mTLS certificates were recently rotated or revoked.
2. **For `ALERT-DISCONNECT-CLEANUP-MISS`:**
   - Inspect `connection_id` and `latency_ms` in sanitized telemetry.
   - Determine whether the managed browser host or MV3 extension receiver was unreachable (`T-REV-05`) during disconnect.
   - Verify that the connection fence (`disconnect_requested_at` / `revoked: true` in `PresenceBindingDurableObject` and `key-authority`) remained intact.

---

## 4. Emergency Stop & Recovery Procedures

### A. Global Emergency Kill Switch (Track 1 Native Provider)

> **Do not rely on the environment flag to stop live traffic.** `CREDENTIAL_PROVIDER_BITWARDEN_ENABLED` is not evaluated by any running service yet (see §1). The steps below are the fences that actually reject new work.

1. **Fence impacted connections at the relay:** dispatch signed `POST /control/presence` (`action: "revoke"`) for each impacted connection, so subsequent work is rejected with `CONNECTION_REVOKED`.
2. **For a whole owner, activate the per-owner kill switch** (`killSwitch` in `PresenceBindingDurableObject`, where deployed). Subsequent work is rejected with `KILL_SWITCH_ACTIVE`.
3. **Revoke the enrollment in `key-authority`** (management `revoke` with `{enrollment_ref, expected_generation}`; see the [key-authority README](../../packages/key-authority/README.md)), so no new capsule, live lease or fill permit is issued even if the relay is bypassed. Exact retries return the existing terminal generation.
4. **If controller compromise is suspected,** remove the compromised controller entry from `PRESENCE_CONTROLLERS` in the protected GitHub Environment and re-promote `ap-relay` via [`deploy.yml`](../../.github/workflows/deploy.yml) with `dry_run=false`.
5. **Keep configuration fail-closed:** leave `CREDENTIAL_PROVIDER_BITWARDEN_ENABLED=false` in every environment. This prevents future activation but does not stop current work.

### B. Track 2 Companion Emergency Stop

1. Revoke OAuth client/issuer trust or unbind `MCP_OAUTH_ISSUER` / `MCP_COMPANION_METADATA_SERVICE` in the `mcp-plugin` environment so owned metadata tools fail closed (`HTTP 401` / `SOURCE_UNAVAILABLE`).
2. If running the local metadata adapter, stop the loopback process and set `MCP_LOCAL_ADAPTER_ENABLED=false` and rotate `MCP_LOCAL_ADAPTER_TOKEN`.

### C. Recovering `ALERT-DISCONNECT-CLEANUP-MISS`

1. Confirm the connection remains fenced (`CONNECTION_REVOKED`) in D1/`key-authority` and `PresenceBindingDurableObject` so late receiver or UserClient frames are dropped (`SEC-10`).
2. Confirm the affected browser context/profile is quarantined or terminated so any transient receiver grant cannot be used or inspected.
3. Only after browser teardown or verified receiver wipe acknowledgment arrives, clear the pending cleanup marker—preserving `revoked_connection_ids` tombstone evidence for 30 days.

---

## 5. Verification

- New Track 1 calls for fenced owners/connections return `KILL_SWITCH_ACTIVE` (owner kill switch) or `CONNECTION_REVOKED` (revoked connection). Do not expect `FEATURE_DISABLED` from the environment flag until issue #24 adds a runtime evaluation point.
- Zero un-fenced grants survive across controller restart or browser reconnect (`T-REV-05`).
- `ALERT-REVOKE-SPIKE` and `ALERT-DISCONNECT-CLEANUP-MISS` clear and remain quiet for at least 30 minutes before lifting incident status.
