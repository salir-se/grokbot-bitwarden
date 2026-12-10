# `@salir/gbb-ap-relay`

Cloudflare Worker relay for the **Track 1 native provider**. Signed upstream-v0 authentication and blind forwarding are joined by PR-05 managed presence and bounded retention Cron. Real-vault production activation remains disabled.

## Responsibilities and protocol boundary

The public Worker accepts WebSocket upgrades at `/ws` or `/`, plus read-only `/health`. Each connection receives a random 32-byte challenge. The relay verifies the released client's COSE-wrapped Ed25519 response and derives its fingerprint from the raw public key. A URL fingerprint or supplied `source` never establishes identity; forwarded sources come from authenticated state.

The wire reference is [upstream v0.11.0 commit `3b000d1`](https://github.com/bitwarden/agent-access/tree/3b000d15af71be5ddcf8893b099f3a66d386be9d): outer frames are JSON text with numeric byte arrays; COSE identity/proof fields contain CBOR. The pinned implementation uses `crv=-8` and signs the raw challenge rather than a standard COSE Sig_structure. Those quirks are intentional compatibility requirements. The checked-in auth vector is independently source-derived, not captured from a live `aac` run.

Only opaque payloads are forwarded. No Noise keys, credentials, payloads, or raw frames are logged or persisted. An offline destination receives the stock protocol's silent-drop behavior. Binary WebSocket frames, unsupported messages and rendezvous requests are rejected; PSK-token pairing does not require relay rendezvous operations.

## Architecture overview (C4 component view)

```mermaid
flowchart LR
  classDef comp fill:#85BBF0,stroke:#5D82A8,color:#000000
  classDef cont fill:#438DD5,stroke:#2E6295,color:#FFFFFF
  classDef ext fill:#999999,stroke:#6B6B6B,color:#FFFFFF
  C["[System] UserClient / RemoteClient\nReleased Agent Access v0 peers"]:::ext
  T["[System] Trusted controller\nmTLS + Ed25519 + pre-stream checks"]:::ext
  subgraph RELAY["Container: packages/ap-relay (Cloudflare Worker + Durable Objects)"]
    W["[Component] worker.ts\n/ws, /health, /control/presence, daily Cron"]:::comp
    G["[Component] ConnectionGatewayDurableObject\nOne hibernating socket per connection"]:::comp
    IP["[Component] PeerRelayDurableObject (ip:…)\nShared IP caps + counters"]:::comp
    S["[Component] PeerRelayDurableObject (sender)\nVerified membership + rate"]:::comp
    D["[Component] PeerRelayDurableObject (destination)\nAt most five registrations"]:::comp
    B["[Component] PresenceBindingDurableObject\nLease + revocation + fatigue/loop guard"]:::comp
    R["[Component] Recipient gateway\nConnectionGatewayDurableObject"]:::comp
  end
  P["[System] Recipient peer"]:::ext
  DB[("[Container] D1\nRetention batches")]:::cont
  KV[("[Container] KV\nJob health only")]:::cont
  C --> W
  T --> W
  W --> G
  G --> IP
  G --> S
  S --> D
  W --> B
  S --> B
  B --> D
  D --> R
  R --> P
  W --> DB
  W --> KV
```

The extra gateway preserves the released shared URL because identity is unknown at upgrade time; the socket cannot migrate to its fingerprint coordinator afterward. Fingerprint coordinators retain the accepted `idFromName(fingerprint)` topology. See [the gateway design and trade-offs](../../docs/adr/0015-authenticated-relay-connection-gateways.md). Binding-only routes cannot be reached through the public Worker. This internal boundary trusts deployed Cloudflare code and does not survive account-admin code replacement by itself.

## Bounds and lifecycle

- Opaque decoded payload: **1–65,535 bytes**. JSON envelope: **263,164 UTF-8 bytes**; the larger allowance covers numeric-byte encoding and routing metadata. `/health` reports both limits.
- At most **5 sockets per fingerprint**, **20 per IP**, including unauthenticated sockets in the IP count.
- Challenge response deadline: **5 seconds**, checked on messages and by a persisted alarm.
- **Provisional deployment defaults:** 60 connection admissions/IP/minute, 600 protocol messages/IP/minute and 120 protocol messages/fingerprint/minute. These fixed windows start with the first counted event; they are relay abuse limits, not the provider's 20 credential-requests/hour policy.
- A connection retains at most 16 pending client messages (including the active one); overflow and oversized envelopes are rejected before queueing. This provisional abuse bound limits raw-frame retention while coordinator calls stall; internal deliveries remain reentrant.
- Authentication is complete only after fingerprint registration finishes within the original five-second deadline. Async verification/admission/registration recheck current socket state; late registrations are released, closed attachments stay terminal, and admission failures close accepted sockets with a fixed failure response.
- Attachments preserve verified identity/deadline/authentication completion; coordinator storage preserves membership and budgets. Clock-controlled tests reconstruct both classes with that state. Temporary binding failures retain uncertain slots; confirmed closed sockets are removed, and healthy fan-out continues after one recipient fails.

Only bounded in-flight presence queries use timers after authentication; there is no keepalive timer. Native WebSocket ping/pong is handled by Cloudflare. Actual host idle eviction/resumption and production capacity/latency remain unverified. Gateway allocation precedes IP admission; production WAF and billing controls remain an activation prerequisite. Earlier topology cost estimates are not validated here.

## How it is tested

```bash
# Unit/protocol plus real Wrangler/workerd Worker/DO outcome tests
bun test packages/ap-relay --coverage

# Explicit local-only execution; no cloud credentials or remote deployment
wrangler dev --config packages/ap-relay/wrangler.toml --var APP_ENV:local

# Bundle validation without deploying
wrangler deploy --dry-run --config packages/ap-relay/wrangler.toml
```

Wrangler/workerd exercises the actual Worker and DO handlers for standard-URL signed authentication, cross-fingerprint delivery/source-spoof rejection, a maximum-size payload, and five-socket fan-out/reconnect. Unit tests cover malformed/late auth, replay, IP/fingerprint budget persistence, reconstructed attachments, abnormal close and dead-recipient cleanup. They use synthetic keys/payloads only.

The Workers compatibility date is `2025-07-01`, supported by the local workerd runtime. Wrangler is the existing mise-managed CLI tool, not a bundled runtime dependency; the test harness starts a real local Worker and removes its temporary state afterward. Wrangler defaults `APP_ENV` to `production`, whose upgrade route returns 503; only an explicit local override enables sample relay execution. Cron requires provisioned D1/KV bindings; repository placeholders are for local execution. No remote deployment, real `aac` session, or live-vault test is claimed by this package's synthetic outcomes.

The repository intentionally does not depend on Miniflare: current versions pull non-permitted native/image or renderer dependencies. The existing Wrangler operator-tool boundary provides real workerd integration without weakening repository dependency-license enforcement.

## Managed presence: private registration, canonical WebSocket queries

The roadmap's authenticated HTTP endpoint is `POST /control/presence` for trusted-controller registration/revocation; **presence queries remain the unchanged §7.8 WebSocket frames**. No public HTTP fingerprint lookup or new upstream UserClient API exists. Controller authentication requires [Cloudflare runtime mTLS metadata](https://developers.cloudflare.com/ssl/client-certificates/troubleshooting/) (`request.cf.tlsClientAuth`, presented, `SUCCESS`, not revoked) plus an Ed25519 signature. Client certificate headers are ignored.

Deployment-only `PRESENCE_CONTROLLERS` maps each controller ID to `{public_key: <base64 Ed25519 public key>, cert_sha256: <exact 64-lowercase-hex runtime certificate fingerprint>, users: [<exact allowed authenticated user IDs>]}`. `PRESENCE_AUDIENCE` is this deployment's exact HTTPS origin. Empty defaults deny all control. Private controller keys/certificates stay in the operator's approved secret store, never in this public root configuration or client/model arguments. Configuration is not an external root against a full Cloudflare administrator; no account policies were deployed here. Owner-list size, provisioning and regional 10k capacity remain unvalidated; do not remove owner scoping to fit configuration limits.

Sign the UTF-8 bytes `POST\n/control/presence\n<AUDIENCE>\n<lowercase SHA256(exact raw JSON body)>`, placing the 64-byte signature in standard base64 `X-Relay-Signature`. Before streaming the body, `controlPresence` validates HTTP `POST`, runtime mTLS (`request.cf.tlsClientAuth`) plus configured `PRESENCE_*` bindings, `Content-Type: application/json`, `Content-Length` (non-digits return 403; `> 8,192` returns 413 without reading the stream), and `X-Relay-Signature` base64 format (`/^[A-Za-z0-9+/]{86}==$/`; missing or malformed returns 403 without reading the stream). The strict version-1 JSON body contains `version`, `action` (`register|revoke|guard_check|guard_outcome|guard_policy|guard_diagnostics`), `controller_id`, `user_id`, `connection_id` (`bwc_`), millisecond `issued_at`, unique `nonce`, and `audience`, plus action-specific fields (`register`/`revoke` add `receiver` and `peer` fingerprints, `epoch`, `relay_session`, positive `generation`, `expires_at`). Strings/integers are type-checked without coercion. Epoch/nonce use 16–128 ASCII letters/digits/underscore/hyphen; controller IDs use 1–64; user IDs use at most 256 characters. Body ceiling is 8,192 actual streamed bytes. Commands must be issued within ±30 seconds; leases expire within 90 seconds of server time. Accepted presence commands return empty 204; guard actions return JSON 200 (or 400 on invalid internal guard payload); invalid/replayed/unauthorized commands empty 403, oversized bodies 413, conflicting receiver ownership 409, unknown session-proof reachability 503. Rejected control data is never reflected.

## Approval-fatigue, deduplication, loop guard, and kill switch

`PresenceBindingDurableObject` exposes authenticated internal guard routes (`POST /guard/check`, `POST /guard/outcome`, `POST /guard/policy`, `POST /guard/diagnostics`) alongside `/control` and `/query`. All guard state (`killSwitch`, `quietHours`, `denialBackoff:<scope>`, `req:<request_id>`, `idem:<idempotency_key>`, `loopWindow`, `dropCounters`) lives in separate Durable Object storage keys outside the 90-second `binding` lease so policy, backoff, counters, and request history survive lease expiry, renewal, explicit revocation, and generation rotation.

Every guard route receives the complete signed command. Inside one explicit storage transaction within the concurrency block, it verifies the exact registered controller/user/connection/audience tuple and a signed time within thirty seconds. Accepted nonces persist through reconstruction until their complete validity horizon ends, including future-issued commands; 128 ordinary live nonce slots refuse new admission without evicting valid replay evidence. One additional slot is reserved for activating the owner kill switch, so ordinary command pressure cannot prevent a stop. Clearing the switch requires ordinary capacity; if all 129 slots are occupied, the switch is already active and further commands are refused. A revoked binding rejects new guard checks, while its registered owner can still record outcomes, change policy and inspect diagnostics. These owner operations retain authentication and replay checks after presence-lease expiry. Nonce reservation and guard writes commit or roll back together. A failed storage write preserves the prior nonce budget and guard state, so the exact command can retry within its original signed validity window. A committed command remains single-use even if its response is lost.

- **Kill switch (`killSwitch`):** Owner-controlled `{ active, reason, activatedAt, activatedBy }`; rejects requests immediately with `KILL_SWITCH_ACTIVE` (`isSafeToRetry: false`).
- **Fail-closed quiet hours (`quietHours`):** UTC minute-of-day window (`0..1439`, normal `start < end` or midnight wrap-around `start > end`); malformed or corrupt stored configuration fails closed as `QUIET_HOURS_ACTIVE` (`isSafeToRetry: false`).
- **Canonical SHA-256 `idempotency_key` & persisted `req:<request_id>` deduplication:** `canonicalRequestFingerprint(intent)` hashes recursive key-sorted UTF-8 JSON of `{ user_id, connection_id, conversation_id, agent_id, browser_id, operation, target_origin, item_ref_or_query_hash }`. Matching key/ID + matching intent returns the stored outcome (approved, denied, or dropped) without re-dispatch; fingerprint mismatch rejects with `IDEMPOTENCY_CONFLICT` (`isSafeToRetry: false`). Request and idempotency history are bounded at 1,024 entries without pruning active policy/backoff/counter keys.
- **Sliding-window loop guard (`loopWindow`):** Caps attempts at 5 per 60 s per target origin/scope and 10 per 60 s per connection (`LOOP_GUARD_TRIGGERED`, `isSafeToRetry: false`).
- **Post-denial exponential backoff (`denialBackoff:<scope>`):** `backoffUntil = now + min(600_000, 15_000 * 2^(consecutiveDenials - 1))`; retries before `backoffUntil` fail with `RATE_LIMITED` (`isSafeToRetry: true`, `retry_after_s`). Explicit owner approval clears backoff for that scope. Outcomes and diagnostics remove idle scope records only after ten minutes since the last denial and after its backoff expires; active backoffs remain intact.
- **Drop counters & explicit `isSafeToRetry`:** Tracks `kill_switch`, `quiet_hours`, `idempotency_mismatch`, `loop_guard`, `post_denial_backoff`, and `duplicate_request`. Every error envelope sets `isSafeToRetry: true` only for transient availability/backoff codes (`RATE_LIMITED`, `RELAY_UNAVAILABLE`, `USER_CLIENT_OFFLINE`, `USER_CLIENT_LOCKED`, `SOURCE_UNAVAILABLE`) and `false` for all non-retryable rejections.

`relay_session = lowercase SHA256(the 32-byte AuthChallenge)` binds controller approval to one actual receiver socket whose authentication and registration completed. The receiver derives it from the ordinary challenge and supplies it to its authenticated controller. No extra upstream authentication frame is added. Connection authority lives in `PresenceBindingDurableObject`; the receiver fingerprint coordinator keeps an index only. It cannot grant access without current connection authority. Renewal uses the same generation/epoch/session and a fresh nonce, normally every 45 seconds. Explicit whole-connection rotation requires a higher generation, new epoch and fresh authenticated relay session. Revocation fences immediately in the authority; durable generation/revocation evidence is never pruned with the lease. A stale command cannot revive it. Revocation does not claim cryptographic deletion of backups. Controller key/certificate retirement requires explicit connection revocation or waiting out existing leases before removing the old root; coordinated rotation/deployed identity policy remains an operational gate.

Control delivery can be uncertain: authority may commit before its receiver index or HTTP acknowledgment completes. A missing acknowledgment or 409 is not proof of rollback. Recovery may retry the same authorized registration tuple/generation with a fresh nonce and current timestamps; it must not rotate the epoch or repeat a credential release blindly. A terminal revocation keeps its fence even if its reply is lost. An index conflict remains denied until ownership/provisioning is corrected; it never falls back to a public lookup.

The authenticated receiver queries only its bound peer. Existing 600/IP/minute and 120/fingerprint/minute budgets include presence; registration/renewal allows at most 60/connection/60 seconds. Matching monotonic revocation remains available at admission exhaustion, with ownership/generation/replay checks and bounded nonce storage intact. Query IDs are 1–96 ASCII letters/digits/underscore/hyphen, deduplicated for 90 seconds in bounded gateway storage (256 entries). Unauthorized queries close with fixed 1008 and no peer lookup. Peer liveness comes from its globally addressed fingerprint coordinator, not a local isolate map. At most five gateway probes run in parallel with a two-second overall deadline; any verified live socket proves online, all confirmed closed/absent proves offline, and uncertainty yields no response. The whole query chain has a four-second server deadline, including authority RPCs; late success/denial cannot emit a response or close the socket. Receiver query deadline/cache expiry remains 5/90 seconds; presence is never proof of vault unlock, fresh approval, or key authority.

## Retention Cron and evidence limits

The daily `0 4 * * *` handler repeatedly calls the shared real D1 repository in batches of at most 50 rows per table until no full batch remains: audit older than 90 days, terminal grants older than 30 days (notification rows cascade), and retired key-free connection metadata older than 24 hours. Failed `unconnected` pairings older than 24 hours are tombstoned and removed only when they have no key or receiver-session row, allowing their labels to be reused. Active grants and append-only revocation evidence survive. Each batch commits independently; a later failure keeps earlier progress for the next run. Local tests drain 151 expired audit rows and check failure after partial progress; deployed scheduling/capacity and a production retention SLA remain unqualified. `STATUS_KV` stores only `retention:last-run` with timestamp/counts and a two-day TTL; it is job health, not the 45-second presence cache or an authorization source. Failures invalidate stale job health where possible, log fixed event metadata, and fail the scheduled event. No raw SQL/binding exception reaches logs.

Actual local Wrangler/workerd tests exercise canonical presence and tenant isolation with synthetic identities, native D1 purge and KV metadata. The local-only test entry injects synthetic trusted CF metadata; the deployed Worker has no such bypass. These tests do not establish real edge certificate issuance/revocation, deployed Access policy, browser receiver support, host eviction, native approval or production capacity. Promotion must retain all three DO exports/bindings and migrations (`v1`, `v2-connection-gateway`, `v3-presence-binding`), Cron, D1/KV and default-deny trust variables; native `APP_ENV=production` remains closed until separate gates are satisfied.

Tail telemetry exports at most 100 sanitized events per OTLP request, sharing the common endpoint validation, timeout and fixed failure behavior. The six-event regression uses one request; a 201-event test uses three and counts only successfully exported events. This is local call-count evidence, not a production throughput claim.
