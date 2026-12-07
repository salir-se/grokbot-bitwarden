# RB-RELAY-01: Relay Availability, Presence, Tail Worker & Retention Cron

**Alert rules covered:** `SLO-RELAY-AUTH-AVAILABILITY-BURN`, `SLO-STATUS-LATENCY-BURN`, `SLO-HEARTBEAT-LOSS-BURN`, `ALERT-RETENTION-CRON-FAILURE`, `ALERT-RETENTION-CRON-SILENCE` (see [SLO Burn-Rate Alert Rules](../../infra/alerts/slo-burn-rate.json))
**Applies to:** `ap-relay` (`grokbot-bitwarden-ap-relay`) and standalone Tail Worker (`packages/ap-relay/src/tail-worker.ts`)

---

## 1. Purpose and Governing Boundaries

The `ap-relay` Cloudflare Worker handles encrypted `Noise_NNpsk2` transport forwarding across `UserClient` and `RemoteClient` peers using Durable Objects WebSocket Hibernation, private controller-signed presence leases, and daily D1 retention purges. Because availability and latency regressions directly break credential approvals and status checks, operators monitor relay error budget burn (requiring 99.9% relay auth availability and cached status latency at or below 300 ms p95, [`NFR-3`, `NFR-5`](../spec/04-requirements.md#42-non-functional-requirements-nfr)), heartbeat loss (`NFR-9`), and daily retention Cron execution ([ADR-013](../adr/0013-cloudflare-first-production-infrastructure.md)).

**Critical operational boundary:** In production, `ap-relay` rejects WebSocket upgrades (`HTTP 503`) unless Track 1 native activation is explicitly authorized (`APP_ENV` and Track 1 Gates A–C). Presence checks (`PeerStatus`) prove transport reachability only—they never prove Bitwarden vault unlock, fresh human approval, or key authority.

---

## 2. Triggers

- **Page:** `SLO-RELAY-AUTH-AVAILABILITY-BURN` — `relay_auth_failed`, `relay_auth_deadline_checked`, or `worker_invocation_failed` exceeds 14.4× (5m/1h) or 6.0× (30m/6h) error budget burn.
- **Page:** `SLO-HEARTBEAT-LOSS-BURN` — `peer_heartbeat_missed` exceeds 14.4× (5m/1h) or 3.0× (1h/12h) burn.
- **Page:** `ALERT-RETENTION-CRON-FAILURE` — `relay_retention_failed` event observed from daily `0 4 * * *` Cron trigger.
- **Page:** `ALERT-RETENTION-CRON-SILENCE` — no `relay_retention_completed` event observed within 26 hours.
- **Ticket:** `SLO-STATUS-LATENCY-BURN` — `provider_status_checked` latency (`latency_ms`) exceeds 300 ms p95 budget burn.

---

## 3. Triage Steps

1. **Check public health and Worker deployment status:**
   - Query `GET https://<relay-host>/health` and verify `ok: true`, `service: "ap-relay"`, `protocol: "agent-access-v0"`, and `maxNoisePayloadBytes: 65535`.
   - Confirm no unauthorized change replaced the verified Worker bundle or Durable Object bindings (`PEER_RELAY_DO`, `CONNECTION_GATEWAY_DO`, `PRESENCE_BINDING_DO`). See [Verified Worker Promotion Runbook](./verified-worker-promotion.md).
2. **Inspect sanitized telemetry (never raw logs or request headers):**
   - Filter structured logs from `packages/ap-relay/src/tail-worker.ts` by `service: "ap-relay"` and `event` (`relay_auth_failed`, `peer_heartbeat_missed`, `relay_retention_failed`, `worker_invocation_failed`).
   - Confirm zero plaintext secrets appear in telemetry; if `canary_scrubber_triggered` appears, escalate immediately to [RB-CANARY-01](./RB-CANARY-01.md).
3. **Check presence control (`POST /control/presence`) vs WebSocket `PeerStatus`:**
   - Verify `PRESENCE_AUDIENCE` matches the exact canonical `https://` origin of the deployment and `PRESENCE_CONTROLLERS` matches active controller Ed25519 keys and `cert_sha256` fingerprints (Cloudflare mTLS `request.cf.tlsClientAuth`).
   - If `403` spikes occur on `/control/presence`, inspect whether a controller certificate or Ed25519 key rotated without updating GitHub Environment variables.
   - If `413` spikes occur on `/control/presence`, confirm callers are within the 8,192-byte streamed ceiling and sending valid base64 `x-relay-signature` headers.
4. **Check D1 / KV health for retention Cron alerts:**
   - Inspect `STATUS_KV` key `retention:last-run` (`at`, `counts`: `{ audit, grants, connections }`). Note that `STATUS_KV` stores retention-job health only, never peer presence or authorization.
   - Confirm D1 binding `DB` is reachable and all migrations in `migrations/` are applied.

---

## 4. Recovery & Standalone Tail Worker Attachment

### A. Recovering Relay Availability / Presence Degradations

1. If a controller key/cert mismatch causes `403` denials on `/control/presence`, update `PRESENCE_CONTROLLERS` in the protected GitHub Environment (`staging` or `production`) and re-run verified Worker promotion ([`deploy.yml`](../../.github/workflows/deploy.yml)). Never put private keys in `PRESENCE_CONTROLLERS`. A `staging` re-run also republishes the install site at `https://gbb.salir.one` from the same source; that is expected.
2. If WebSocket admission caps (`20` sockets/IP, `5` sockets/fingerprint) or IP rate limits (`60` connects/min, `600` msgs/min) are triggered by abuse, verify Cloudflare WAF/DDoS rules and DO alarm cleanup (`AUTH_TIMEOUT_MS = 5000 ms`).
3. If `peer_heartbeat_missed` correlates with Cloudflare edge incidents, `UserClient` and `RemoteClient` reconnect automatically with exponential backoff (`1..60 s`) while `PeerStatus` reports `online: false` or unknown (`null` in `user_client_online`) without inventing false online states.

### B. Recovering Retention Cron Failure or Silence

1. Verify D1 binding health and run a read-only schema check against the target D1 database.
2. Confirm no schema drift occurred; follow the separate SQL migration procedure in [Verified Worker Promotion](./verified-worker-promotion.md#separate-sql-migration-procedure) before applying any additive migration.
3. Verify the next scheduled `0 4 * * *` tick emits `relay_retention_completed` and refreshes `STATUS_KV` key `retention:last-run` (48-hour TTL). Active grants and `revoked_connection_ids` tombstones must remain intact.

### C. Deploying and Attaching the Standalone Tail Worker

To preserve the fixed promotion artifact (`ap-relay.mjs`, `mcp-plugin.mjs`, the staging install site's `install-site.mjs` and its hashed `install-assets/` inventory) verified by `scripts/test/worker-promotion.test.ts`, `packages/ap-relay/src/tail-worker.ts` is deployed and attached independently as a Cloudflare Tail Consumer:

1. Deploy `packages/ap-relay/src/tail-worker.ts` as `grokbot-bitwarden-tail-<environment>` using a dedicated operator Wrangler config with `AXIOM_DATASET` and optional SOPS-decrypted `AXIOM_API_TOKEN` (`wrangler deploy --secrets-file`).
2. Attach `grokbot-bitwarden-tail-<environment>` as the Tail Consumer on both `grokbot-bitwarden-ap-relay-<environment>` and `grokbot-bitwarden-mcp-plugin-<environment>`.
3. Verify `tail()` emits allowlisted JSON only (`TELEMETRY_ALLOWED_FIELDS`) and strips headers, URLs, and exception stacks.

---

## 5. Verification

- `GET /health` returns HTTP `200` with expected protocol metadata.
- `SLO-RELAY-AUTH-AVAILABILITY-BURN` and `SLO-HEARTBEAT-LOSS-BURN` burn rates return below `1.0`.
- `STATUS_KV` key `retention:last-run` reflects a recent `at` timestamp and `relay_retention_completed` appears in Tail Worker output.
- Local verification baseline passes: `bun test packages/ap-relay`.
