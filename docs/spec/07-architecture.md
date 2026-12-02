# 7. Architecture, data, flows, state machines, invariants

Status: **DRAFT v3 proposal**. These designs resolve internal contract gaps; they are not implemented or owner-approved production controls. The requirements-resolution ledger (section 12) records release gates.

## 7.1 Components

```mermaid
flowchart LR
  subgraph AG["Agent trust domain (untrusted for secrets)"]
    LLM[Agent / LLM]
    SK[computerUse subagent]
  end
  subgraph GB["Grok Bot backend (trusted)"]
    TS["Tool Service<br/>cursor.keychain"]
    PR[CredentialProvider registry]
    BP[BitwardenProvider]
    CS[(Connection Store)]
    GS[("Grant Store - metadata only")]
    AU[(Audit Log)]
    CARD[Card/Settings UI service]
  end
  subgraph IS["Isolated trust domain (agent cannot read)"]
    FE["Fill Executor<br/>= Agent Access RemoteClient<br/>+ browser fill driver"]
    MEM[("In-memory credential vault, TTL")]
  end
  BR["Box browser<br/>top-frame tab"]
  RELAY[["Agent Access relay<br/>wss, sees ciphertext only"]]
  UC["Bitwarden UserClient<br/>unlocked vault + approval UI"]
  VS[("Bitwarden vault server<br/>US / EU / self-hosted")]
  LLM --> TS
  SK --> BR
  TS --> PR --> BP
  BP --> CS
  BP --> GS
  BP --> AU
  BP <--> FE
  FE <--> RELAY <--> UC
  UC <--> VS
  FE --> BR
  CARD --> BP
```

Boundaries: (1) Agent cannot read FE memory/process (A-1, SEC-3). (2) FE <-> UC is end-to-end encrypted Noise NNpsk2 with XChaCha20-Poly1305 [V protocol-v0]; the relay never sees plaintext. (3) Grok Bot never talks to the vault server [A-4].
Credential plaintext is confined to the Fill Executor and the destination browser during input; backend services never hold it. `BitwardenProvider` handles only metadata (ids, states, hosts, outcomes).

## 7.2 Data model

All tables in the Grok Bot primary DB, per user region. Types in SQL-ish notation. `*_enc` = envelope encrypted with a per-connection data key wrapped by KMS.

```sql
-- metadata row exists before pairing; key material has a separate removable lifecycle
CREATE TABLE provider_connection (
  connection_id        text PRIMARY KEY,            -- bwc_<ULID>
  user_id              text NOT NULL,
  provider             text NOT NULL CHECK (provider = 'bitwarden'),
  label                text NOT NULL,               -- <=40 chars
  state                text NOT NULL,               -- see 7.4.1
  pairing_method       text NOT NULL,               -- 'psk_token' | 'rendezvous'
  relay_url            text NOT NULL,               -- wss://...
  server_env           text NULL,                   -- reserved (A-4), normally NULL
  peer_fingerprint     text NULL,                   -- unknown before secure token submission; cleared at tombstoning
  disconnect_requested_at timestamptz NULL,          -- fences use until cleanup is verified
  paused_until         timestamptz NULL,            -- denial protection; independent of connection state
  allowed_agent_ids    text[] NULL,                 -- P3
  allowed_domains      text[] NULL,                 -- P3
  created_at           timestamptz NOT NULL,
  paired_at            timestamptz NULL,
  last_seen_at         timestamptz NULL,            -- last heartbeat/ack from peer
  last_used_at         timestamptz NULL,
  auth_fail_count      int NOT NULL DEFAULT 0,
  revoked_at           timestamptz NULL,
  revoke_reason        text NULL
);
CREATE UNIQUE INDEX ON provider_connection (user_id, label) WHERE state <> 'disconnected';
-- MVP invariant: one pending/usable connection; revise this index only when FR-18 ships.
CREATE UNIQUE INDEX provider_connection_one_active_mvp ON provider_connection (user_id, provider)
  WHERE state IN ('pairing', 'awaiting_verification', 'connected', 'degraded');

CREATE TABLE provider_connection_key (
  connection_id text PRIMARY KEY REFERENCES provider_connection ON DELETE CASCADE,
  wrapped_dek bytea NOT NULL,                      -- KMS-wrapped per-connection data key
  remote_identity_enc bytea NOT NULL,
  psk_enc bytea NULL,                              -- delete after paired state committed
  noise_state_enc bytea NULL                       -- absent until handshake completes
);

CREATE TABLE provider_preference (
  user_id text NOT NULL, provider text NOT NULL,
  declined boolean NOT NULL DEFAULT false,
  uses_provider boolean NOT NULL DEFAULT false,
  preferred boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL,
  PRIMARY KEY (user_id, provider)
);
CREATE UNIQUE INDEX provider_preference_one_preferred ON provider_preference (user_id) WHERE preferred;

-- metadata only. NEVER credential values, item ids, usernames, titles.
CREATE TABLE credential_grant (
  entry_id        text PRIMARY KEY,                 -- bwg_<ULID>
  request_id      text NOT NULL,                    -- bwr_<ULID>
  connection_id   text NULL REFERENCES provider_connection ON DELETE SET NULL,
  user_id         text NOT NULL,
  conversation_id text NOT NULL,
  agent_id        text NOT NULL,
  browser_id      text NOT NULL,                    -- trusted runtime identity, not agent input
  revision        bigint NOT NULL DEFAULT 1,
  submission_intent_at timestamptz NULL,             -- retained: any attempt makes regeneration unsafe
  submission_outcome text NULL,                     -- pending | acknowledged | not_submitted
  website_origin  text NOT NULL,                    -- https://host[:port]
  reason          text NOT NULL,                    -- <=100, plain text
  query_kind      text NOT NULL,                    -- 'domain'|'search'|'id'
  state           text NOT NULL,                    -- see 7.4.2
  error_code      text NULL,
  proto_request_id text NOT NULL,                   -- uuid sent as requestId in Agent Access
  requested_at    timestamptz NOT NULL,
  decided_at      timestamptz NULL,
  expires_at      timestamptz NULL,                 -- credential TTL end
  consumed_at     timestamptz NULL,
  has_totp        boolean NOT NULL DEFAULT false,   -- boolean only
  kind            text NOT NULL DEFAULT 'login'     -- 'login'|'new_login' (P2)
);
CREATE INDEX ON credential_grant (conversation_id);
CREATE INDEX ON credential_grant (state, expires_at);

-- Transactional metadata-only delivery; never credentials or serialized provider frames.
CREATE TABLE credential_notification (
  event_id text PRIMARY KEY,
  entry_id text NOT NULL REFERENCES credential_grant ON DELETE CASCADE,
  revision bigint NOT NULL,
  delivered_at timestamptz NULL,
  UNIQUE(entry_id, revision)
);

CREATE TABLE credential_audit (
  event_id bigserial PRIMARY KEY, event_ref text NOT NULL,   -- bwa_<ULID>
  at timestamptz NOT NULL, user_id text NOT NULL,
  connection_id text NULL, entry_id text NULL, request_id text NULL,
  agent_id text NULL, conversation_id text NULL,
  website_host text NULL,
  type text NOT NULL,                                       -- see 7.6
  outcome text NOT NULL, error_code text NULL
);
```

In-memory structure inside the Fill Executor (never persisted):
```
grants: Map<entry_id, { credential: {username?, password?, totp?, uri?, credentialId?, notes?}, owner:{userId,conversationId,agentId,browserId}, origin, expiresAt, usedFields:Set, newLoginContext?:{secureUsernameRef,generationRules,site} }>
activeRequests: Map<proto_request_id, entry_id>
fillOwnership: exclusive grant + browser operation (one owner per browser)
```
Memory handling: typed as non-serializable secret buffers; zeroize on drop; swap and core dumps disabled (`mlock`/`PR_SET_DUMPABLE=0` or runtime equivalent); `notes` field discarded immediately on receipt (not needed).

Notes on PSK: the PSK token is entered once, used for the NNpsk2 handshake [V], then SHOULD be deleted (`psk_enc = NULL`) once `noise_state_enc` is persisted; re-pairing requires a new token.

Lifecycle: create the metadata row in `pairing` without keys; secure token submission creates the encrypted key child. Commit successful `connected` state only with non-null peer fingerprint and persisted identity/Noise state, then erase PSK. Pairing failure deletes the key child; an owner-authorized retry reuses that failed metadata row with fresh keys and a new pairing generation, avoiding owner/label uniqueness conflicts. Disconnect records `disconnect_requested_at` before any asynchronous work. Disconnect/revoke first fences the connection against new operations, invalidates active protocol IDs, cancels broker input, zeroizes live buffers, and deletes the key child within the existing 5 s target; if an executor cannot acknowledge, prevent its browser access and report disconnect still pending rather than falsely reporting erasure complete. This is a visible miss of the 5 s requirement, with an alert; it is not successful erasure or an approved waiver. The pending marker is operation metadata, not a connection-health state; status guidance is unavailable and all request/fill paths reject it until verified completion. Clear the marker only after cleanup and the disconnected transition commit.

Retention remains a proposed policy, not an authorized deletion job: audit 90 days; grant metadata/outbox 30 days; strip connection metadata within 24 h of disconnect. A separate ID-only tombstone (connection_id, user_id, disconnected_at) may remain for 30 days; delete the main row with grant `connection_id` set NULL, preserving grant ownership fields. Audit records have no required foreign key to deleted connections. Do not retain duplicate key-bearing copies in tombstones.

Deleting the live key row does **not** prove erasure from DB backups. Backup retention and cryptographic erasure require security/data-owner approval before production. A restore must fence all restored credentials/connections until reconciled with an independent disconnect/revocation record; absent that record, require re-pairing before serving any restored connection. No claim of five-second backup erasure is made.

Single-writer rule: assign one executor owner per connection and one browser operation owner. Transfer ownership only after the previous executor is fenced from relay/browser access; a DB lease alone is insufficient if an expired owner can still emit input. Persist changed Noise state before handing ownership over; if safe recovery cannot be established, mark reconnect required instead of starting two owners. The platform-specific fencing mechanism must pass crash/partition tests before activation.

Notifications: state/revision and `credential_notification` insertion share a DB transaction. Deliver one change without waiting for sibling grants; dispatch reloads current state and absolute expiry, emits only metadata, and retries with the same event id. Consumers ignore stale revisions. Expire credentials against executor monotonic deadlines; delivery and wall-clock changes never extend TTL. On executor recovery, an active grant with `submission_outcome:pending` and persisted submission intent becomes `consumed` with `SUBMISSION_UNKNOWN`, even if dispatch cannot be proved; already terminal grants remain immutable and acknowledged earlier multi-step submissions are not reclassified as uncertain; other lost granted buffers become `revoked`/`GRANT_GONE` and pending requests become `error`/`GRANT_GONE`. Reconcile these records before allowing fills; no credential state is reconstructed from metadata.

## 7.3 Sequence flows

### 7.3.1 Connect (PSK token)

```mermaid
sequenceDiagram
  autonumber
  participant U as User
  participant UC as Bitwarden UserClient (aac listen)
  participant A as Agent
  participant TS as Tool Service
  participant BP as BitwardenProvider
  participant FE as Fill Executor
  participant R as Relay
  A->>TS: GetCredentialProviderStatus
  TS-->>A: route offer_connect:bitwarden
  A->>TS: RequestBitwardenConnect{label}
  TS->>BP: createPendingConnection
  BP-->>TS: card spec (secure token field)
  TS-->>A: {ok,status:card_shown}  (turn continues)
  U->>UC: start UserClient, unlock, create pairing token
  U->>BP: submit token via card secure field (never via chat)
  BP->>FE: pair(token, connection_id)
  FE->>R: WS connect + challenge/sign (Ed25519)
  FE->>R: Send(handshake-init, psk_id) to UC fingerprint
  R->>UC: relay
  UC-->>R: handshake-response
  R-->>FE: relay
  FE-->>BP: paired(peer_fingerprint, noise_state)
  BP->>BP: persist encrypted, state=connected, clear declined
  BP-->>A: resume event credential_provider_connected
  A->>TS: GetCredentialProviderStatus
  TS-->>A: route use_provider:bitwarden
```

### 7.3.2 Request + approve + fill

```mermaid
sequenceDiagram
  autonumber
  participant A as Agent
  participant TS as Tool Service
  participant BP as BitwardenProvider
  participant FE as Fill Executor
  participant UC as UserClient
  participant U as User
  participant BR as Box browser
  A->>BR: open sign-in page (computerUse)
  A->>TS: RequestBitwardenLogins{goal, logins[{website,reason}]}
  TS->>BP: authenticate context, validate host binding SEC-13, limits, approval policy
  BP->>BP: create grants state=pending, audit request
  BP-->>A: {ok, request_id, grants[{entry_id,state:pending}]}
  BP->>U: companion card "Waiting for approval in Bitwarden for host"
  BP->>FE: send credential-request{query:{domain}, requestId}
  FE->>UC: E2E credential-request
  UC->>U: prompt (approve? which item?)
  U->>UC: approve
  UC-->>FE: credential-response{credential, requestId}
  FE->>FE: verify requestId, origin vs credential.uri (SEC-7), store in memory TTL
  FE-->>BP: granted(entry_id) metadata only
  BP->>BP: transaction state=granted, expires_at, revision + outbox event
  BP-->>A: per-grant credential_approval{event_id, results:[state,revision]}
  A->>TS: FillCredential{entry_id, site}
  TS->>BP: fill(entry_id)
  BP->>FE: fill
  FE->>BR: claim browser + grant, mask, pin document, revalidate, fill, submit once, clear residue
  FE->>FE: zeroize (complete=true)
  FE-->>BP: submitted
  BP-->>A: {ok, submitted:true, fields_filled}
  A->>BR: verify page state (signed in?)
```

### 7.3.3 Denied / timeout / offline

```mermaid
sequenceDiagram
  participant A as Agent
  participant BP as BitwardenProvider
  participant FE as Fill Executor
  participant UC as UserClient
  A->>BP: RequestBitwardenLogins
  alt peer offline at call time
    BP-->>A: ok:false USER_CLIENT_OFFLINE (retryable, wait_user_client)
  else user denies
    FE->>UC: credential-request
    UC-->>FE: error user-rejected (or free-text error mapped)
    BP-->>A: note state=denied, APPROVAL_DENIED
  else no answer 180 s
    BP->>FE: abandon requestId
    BP-->>A: note state=timed_out, APPROVAL_TIMEOUT
  end
  A->>A: fall back to Secure Form (sign-in skill step 3)
```

Protocol v0 error mapping (errors are free-form strings [V]; until structured errors exist): lower-case, match substrings `reject|denied|declin` -> `APPROVAL_DENIED`; `not found|no match` -> `CREDENTIAL_NOT_FOUND`; `ambiguous|multiple` -> `CREDENTIAL_AMBIGUOUS`; `locked` -> `USER_CLIENT_LOCKED`; `forbidden|unauthor` -> auth-fail counter++; anything else -> `PROTOCOL_ERROR`. Replace with enum when Bitwarden ships it (`not-found, ambiguous, user-rejected, locked, forbidden, internal` per editor note).

### 7.3.4 Disconnect / revoke

```mermaid
sequenceDiagram
  participant U as User
  participant UI as Settings UI
  participant BP as BitwardenProvider
  participant FE as Fill Executor
  U->>UI: Disconnect Bitwarden
  UI->>BP: disconnect(connection_id)
  BP->>FE: close session, zeroize all grants of connection
  FE-->>BP: done
  BP->>BP: delete keys/noise state, state=disconnected, audit
  BP-->>UI: ok (<=5 s)
```

### 7.3.5 Sign-up save (P2)

```mermaid
sequenceDiagram
  participant A as Agent
  participant BP as BitwardenProvider
  participant FE as Fill Executor
  participant UC as UserClient
  participant U as User
  participant BR as Box browser
  A->>BP: RequestBitwardenSaveLogin{site, username_ref, password_rules}
  BP->>FE: resolve owner-bound secure username_ref, generate(rules)
  FE->>UC: credential-create{uri, username, password, collection_hint} (needs D-3)
  UC->>U: approve creating item?
  U->>UC: approve (choose collection)
  UC-->>FE: created{credentialId}
  BP-->>A: save outcome created, grant state=granted, kind=new_login
  A->>BP: FillCredential{entry_id, mode: fill_new_password}
  FE->>BR: fill username + password + confirm, submit
```
The item stays after submission. `created` is a vault-write outcome, not a grant state. `regenerate_for` is allowed only before any submission intent; once a submit may have occurred, return `SIGNUP_ALREADY_COMPLETED` and ask the user to verify account state. The executor does not infer nonexistence of a remote account from page text. Replacement additionally requires approved protocol write/update semantics; otherwise `FEATURE_UNAVAILABLE`, no overwrite.

### 7.3.6 Headless routine
Same as 7.3.2 with `agent_id`=routine; no human -> `APPROVAL_TIMEOUT`. The routine definition stores `requires_attendance: true` when it uses Bitwarden (so the owner is warned).

## 7.4 State machines

### 7.4.1 Connection

```mermaid
stateDiagram-v2
  [*] --> pairing: RequestBitwardenConnect (card shown)
  pairing --> awaiting_verification: rendezvous code entered (P2)
  awaiting_verification --> connected: fingerprint confirmed + handshake ok
  pairing --> connected: PSK handshake ok
  pairing --> unconnected: token invalid/expired/timeout (10 min)
  unconnected --> pairing: owner retries same metadata row, fresh keys/generation
  unconnected --> disconnected: owner cancel/disconnect
  pairing --> disconnected: owner cancel/disconnect
  awaiting_verification --> disconnected: owner cancel/disconnect
  awaiting_verification --> unconnected: verification fails/expires
  connected --> degraded: 2 missed heartbeats / relay down / peer offline
  degraded --> connected: peer back, heartbeat ok
  connected --> revoked: 3 consecutive auth failures / peer says forbidden / Noise Desynchronized
  degraded --> revoked: same
  connected --> disconnected: user Disconnect
  degraded --> disconnected: user Disconnect
  revoked --> disconnected: user Disconnect or cleanup
  revoked --> pairing: user re-pairs
  disconnected --> [*]
```
Rules: a non-null `disconnect_requested_at` fences requests/fills with `CONNECTION_REVOKED` and status guidance `unavailable`, regardless of pairing health. Only `connected` with verified fresh-approval enforcement and no denial pause accepts real-vault requests; unverified enforcement returns `APPROVAL_POLICY_UNVERIFIED` and is a production activation blocker. Paused connections return `RATE_LIMITED` with remaining `retry_after_s`; pause does not change pairing health. Only an authenticated user-owner Settings action or expiry clears the pause; see 6.8. Otherwise only `connected` accepts new credential requests; `degraded` returns `USER_CLIENT_OFFLINE`/`RELAY_UNAVAILABLE`; entering `revoked`/`disconnected` zeroizes grants; internal state `revoked` (including `noise_desync`) is surfaced as `state: "reconnect_required"` in `GetCredentialProviderStatus` (G-11). On transient KMS failure: live connections continue using cached in-memory Noise state; cold-start KMS failure returns `INTERNAL` (`retryable: true`) without transitioning to `revoked` (G-11). Transition table is exhaustive; any other transition is a bug and MUST raise an alert.

### 7.4.2 Grant

```mermaid
stateDiagram-v2
  [*] --> pending: RequestBitwardenLogins validated
  [*] --> pending_creation: P2 SaveLogin validated
  pending_creation --> granted: approved vault write, kind=new_login
  pending_creation --> denied: save rejected
  pending_creation --> timed_out: save timeout
  pending_creation --> error: write unavailable/failure
  pending_creation --> cancelled: user cancel/conversation end/disconnect
  pending --> granted: credential-response ok + origin check ok
  pending --> denied: user-rejected
  pending --> timed_out: 180 s
  pending --> not_found: no match
  pending --> ambiguous: multiple matches
  pending --> error: protocol/origin/other/executor loss
  pending --> cancelled: user cancels / conversation ends / disconnect
  granted --> consumed: complete=true, submission uncertain, or unsafe partial fill
  granted --> expired: TTL
  granted --> revoked: disconnect / revoke / conversation end / executor loss
  denied --> [*]
  timed_out --> [*]
  not_found --> [*]
  ambiguous --> [*]
  error --> [*]
  cancelled --> [*]
  consumed --> [*]
  expired --> [*]
  revoked --> [*]
```
Terminal states are immutable. **First-terminal-response-wins (G-05):** because the relay fans out `Send` to all connected devices sharing a UserClient fingerprint (`protocol-v0.md` §3.3), once a grant leaves `pending`, `Fill Executor` removes `proto_request_id` from its active map and silently drops (and zeroizes) any subsequent `credential-response` for that `proto_request_id`. `granted --> granted` is allowed after a successfully completed `complete:false` step (multi-step), TTL not extended. Explicit `complete:true` consumes username-only too; omitted `complete` defaults false only for username-only. `FILL_IN_PROGRESS` is transient exclusive ownership, not a grant state. A submission with uncertain acknowledgement consumes the grant and returns `SUBMISSION_UNKNOWN`; never replay automatically. A `FillCredential` on any non-`granted` state returns the matching error (`GRANT_PENDING`, `GRANT_GONE`, `GRANT_EXPIRED`, `APPROVAL_DENIED`...).

## 7.5 Security invariants (testable)

| ID | Invariant |
|----|-----------|
| INV-1 | `credential_grant`, `credential_audit`, logs, metrics and all tool results never contain a credential field value, UserClient item id, item title, or URI path/query. |
| INV-2 | The Fill Executor process AND the box browser's CDP control plane are not readable/reachable by the agent's tools (separate uid/namespace; no shared FS; no ptrace; no env sharing; CDP isolated on host-only socket/namespace, G-09). |
| INV-3 | Credential executor buffers expire by their original TTL (<= 900 s); conversation-end notification fences further use immediately and clears buffers within the specified cleanup deadline (AC-6.3). Every terminal state zeroizes buffers; browser residue follows 6.5 cleanup/redaction rules. |
| INV-4 | A fill only happens when active-tab origin == `website_origin` of the grant (scheme, host, port) and scheme is https. |
| INV-5 | One approval releases exactly one credential for one request; the executor never re-sends a request without a new `proto_request_id` and new approval. |
| INV-6 | The pairing token/PSK/identity seed are write-only in every API and UI, encrypted at rest, deleted on disconnect. |
| INV-7 | Executor outputs to the backend are limited to an allow-list schema (`granted|denied|...`, `submitted`, `fields_filled`, error codes). |
| INV-8 | Prompt/page content cannot change `website`, `entry_id`, or the target of a fill: the tool service binds them from validated parameters and browser state only. |
| INV-9 | Redaction starts before credential input; password inputs remain redacted in screenshots, DOM/value attributes and accessibility snapshots outside fill windows. Any field receiving credential material remains sensitive until cleared or its document is destroyed; if redaction/cleanup cannot be confirmed, withhold snapshots of that document. |
| INV-10 | No code path writes executor memory to disk (core dumps off, no debug dumps, no heap snapshot endpoints in prod). |
| INV-11 | Fill, repick and Cancel verify the authenticated user/conversation/agent/browser tuple; entry IDs never authorize access by possession alone. |
| INV-12 | One executor owns a connection and one operation owns a browser/grant; a stale owner is fenced before ownership transfer. |

## 7.6 Audit event types
`connect_started`, `connect_succeeded`, `connect_failed`, `heartbeat_lost`, `heartbeat_restored`, `revoked`, `disconnected`, `request_created`, `request_approved`, `request_denied`, `request_timed_out`, `request_failed`, `fill_attempted`, `fill_submitted`, `fill_failed`, `fill_submission_unknown`, `grant_expired`, `grant_revoked`, `save_requested` (P2), `save_created` (P2), `preference_changed`, `request_cancelled`, `requests_paused`, `requests_resumed`. Fields only those in `credential_audit`.

## 7.7 Edge cases and required behaviour

| # | Case | Required behaviour |
|---|------|--------------------|
| E-1 | Login page on `accounts.example.com`, item saved under `example.com` | Query `domain` = `accounts.example.com`; UserClient responder normalizes (eTLD+1) per vendor policy [V]; executor check SEC-7 uses registrable domain (note G-02: `aac` v0.11.0 `bitwarden.rs` returns only `uris[0]`, so multi-URI items across different registrable domains fail SEC-7 until upstream returns the matched URI) |
| E-2 | Two-step (identifier-first) login | Use `mode:"username_only"` with `complete:false`, then `password_only` |
| E-3 | Page loads form late/SPAs | Wait up to 5 s for form via MutationObserver; else `NO_LOGIN_FORM` |
| E-4 | Page redirects to another origin between grant and fill | `HOST_MISMATCH`, grant stays until TTL |
| E-5 | Login inside same-origin iframe | Allowed; cross-origin iframe -> `UNSUPPORTED_PAGE` |
| E-6 | CAPTCHA after submit | `submitted:true`; agent handles per sign-in skill (captcha/hand-off) |
| E-7 | Password field with `maxlength` smaller than password | Fill fails -> `FILL_FAILED`; agent advises user (cannot be fixed by agent) |
| E-8 | TOTP window about to roll | Wait for next window (AC-9.3) |
| E-9 | UserClient replies after TTL/abandon | Drop (unknown/abandoned `requestId`), count metric |
| E-10 | Replay or out-of-window message | Dropped by Noise replay window (`MAX_MESSAGE_AGE` = 86,400 s / 24 h past; `CLOCK_SKEW_TOLERANCE` = 60 s future [V]) and counted. Because `seen_nonces` is in-memory only and cleared on restart, Fill Executor also rejects any `credential-response` whose `requestId` is not in its active pending map (G-06). |
| E-11 | 24 h rekey boundary | Automatic rekey chain [V]; if gap > 1024 intervals (`MAX_REKEY_GAP`) or `c < recv_rekey_counter` -> `Desynchronized` -> transition to `revoked` (`revoke_reason: "noise_desync"`, surfaced as `reconnect_required` since PSK is deleted after pairing, G-11) |
| E-12 | Executor crash/restart | Fence old owner; consume an active grant with unresolved submission intent as SUBMISSION_UNKNOWN; preserve known outcomes and terminal states; reconcile other lost pending grants to error/GRANT_GONE and live granted grants to revoked/GRANT_GONE with state notifications; recover connection keys only from provider_connection_key, or require re-pairing if fencing/state recovery is uncertain |
| E-13 | Two agents request same site concurrently | Separate owner-bound grants and approvals; no merge or cross-agent repick; browser fills serialize with FILL_IN_PROGRESS on contention |
| E-14 | User approves after the conversation ended | Credential dropped immediately; audit `request_failed` |
| E-15 | Token pasted in chat | Redact, reject, instruct to regenerate (SEC-5) |
| E-16 | Clock skew > 60 s | Messages rejected [V]; surface `PROTOCOL_ERROR` and metric `clock_skew` |
| E-17 | Both 1Password and Bitwarden connected | Routing per 6.1 algorithm |
| E-18 | Non-https site, localhost, IP literal | `INSECURE_ORIGIN` |
| E-19 | User revokes pairing in Bitwarden only | Detected by auth failures -> `revoked` (FR-14) |
| E-20 | Free-plan org with a single collection | No impact; MVP does not use collections |


## 7.8 Managed relay presence profile v1

Status: **PROVISIONAL, custom Grok Bot design**, not an upstream Agent Access capability. Evidence tier C: derives the smallest query-based extension from G-01/ADR-007; wire compatibility and scale are unvalidated. Production relay selection stays gated on a stock-`aac` interoperability test and relay security review.

The executor uses this profile only for an explicitly configured, operator-controlled relay endpoint whose deployment advertises profile `grokbot-presence-v1` in its trusted configuration. A third-party relay defaults to stock v0; do not send speculative extension frames to discover support. No extension frame is sent to unmodified UserClients. `DeliveryFailed` and E2E ping are deferred; this version uses presence queries only.

Proposed JSON frames on the authenticated executor-to-managed-relay connection:
```json
{ "type": "PeerStatus", "profile": "grokbot-presence-v1", "request_id": "<opaque-query-id>", "fingerprint": "<paired-peer-fingerprint>" }
```
```json
{ "type": "PeerStatusResponse", "profile": "grokbot-presence-v1", "request_id": "<same-query-id>", "fingerprint": "<same-peer-fingerprint>", "online": true }
```

The relay authenticates the executor identity using existing relay authentication and authorizes queries only for that connection's paired peer binding registered by the trusted control plane. A request outside the binding is rejected without revealing peer existence. The binding is removed on disconnect/revoke; a generic public fingerprint-presence lookup is not allowed. The concrete binding-registration mechanism is a build-time security prerequisite, not assumed available in upstream v0.

Only a response matching an outstanding query ID, authenticated relay session and paired fingerprint updates the cache. `online:true` means at least one authenticated peer socket is live on the relay cluster, not that the vault is unlocked or approval is possible. Refresh every 45 s; a response ages out after 90 s (derived from the existing 45 s/two-miss policy). Query deadline is 5 s **provisional engineering default**; on deadline/malformed response or relay reconnection discard cached presence and expose `user_client_online:null`. A genuine authenticated `online:false` yields `degraded`/`USER_CLIENT_OFFLINE`; unknown presence does not assert offline and a request may time out normally. Relay connectivity failure still yields `RELAY_UNAVAILABLE`. Status performs no synchronous peer request.

A single relay instance is the first interoperability test. Multiple instances must either share authenticated fingerprint-to-live-socket presence and routing, or route each paired executor/UserClient to the same instance; enable neither regional scale claims nor immediate offline guarantees until that topology is tested. A local-only socket map is insufficient for cluster-wide `online:false`.

Status: **PROVISIONAL**.
- **CT-PRESENCE-1:** If a presence reply does not match the outstanding query, authenticated relay session and registered peer binding, then the Fill Executor shall discard it without changing cached peer state.
- **CT-PRESENCE-2:** If the presence cache is older than 90 s, then the status service shall report `user_client_online:null` until a valid reply arrives.

Verification: fake managed-relay tests cover stale/wrong-session replies, unauthorized peer probes, deadline expiry and false-vs-unknown status; compatibility tests connect unmodified `aac listen` and prove it receives no extension frames; a two-instance test places paired peers on different nodes and verifies shared presence/routing before horizontal deployment.
