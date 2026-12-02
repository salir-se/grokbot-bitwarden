# 7. Architecture, data, flows, state machines, invariants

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
The Fill Executor is the **only** component that ever holds credential plaintext. `BitwardenProvider` handles only metadata (ids, states, hosts, outcomes).

## 7.2 Data model

All tables in the Grok Bot primary DB, per user region. Types in SQL-ish notation. `*_enc` = envelope encrypted with a per-connection data key wrapped by KMS.

```sql
-- one row per paired Bitwarden UserClient
CREATE TABLE provider_connection (
  connection_id        text PRIMARY KEY,            -- bwc_<ULID>
  user_id              text NOT NULL,
  provider             text NOT NULL CHECK (provider = 'bitwarden'),
  label                text NOT NULL,               -- <=40 chars
  state                text NOT NULL,               -- see 7.4.1
  pairing_method       text NOT NULL,               -- 'psk_token' | 'rendezvous'
  relay_url            text NOT NULL,               -- wss://...
  server_env           text NULL,                   -- reserved (A-4), normally NULL
  remote_identity_enc  bytea NOT NULL,              -- Ed25519 (or ML-DSA-65) key seed, COSE
  peer_fingerprint     text NOT NULL,               -- SHA256(pubkey) hex, UserClient identity
  psk_enc              bytea NULL,                  -- erased after first successful handshake if protocol allows (see notes)
  noise_state_enc      bytea NOT NULL,              -- PersistentTransportState (CBOR) [V protocol: session persistence]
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

CREATE TABLE provider_preference (
  user_id text NOT NULL, provider text NOT NULL,
  declined boolean NOT NULL DEFAULT false,
  uses_provider boolean NOT NULL DEFAULT false,
  preferred boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL,
  PRIMARY KEY (user_id, provider)
);

-- metadata only. NEVER credential values, item ids, usernames, titles.
CREATE TABLE credential_grant (
  entry_id        text PRIMARY KEY,                 -- bwg_<ULID>
  request_id      text NOT NULL,                    -- bwr_<ULID>
  connection_id   text NOT NULL REFERENCES provider_connection,
  user_id         text NOT NULL,
  conversation_id text NOT NULL,
  agent_id        text NOT NULL,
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
grants: Map<entry_id, { credential: {username?, password?, totp?, uri?, credentialId?, notes?}, origin, expiresAt, usedFields:Set }>
```
Memory handling: typed as non-serializable secret buffers; zeroize on drop; swap and core dumps disabled (`mlock`/`PR_SET_DUMPABLE=0` or runtime equivalent); `notes` field discarded immediately on receipt (not needed).

Notes on PSK: the PSK token is entered once, used for the NNpsk2 handshake [V], then SHOULD be deleted (`psk_enc = NULL`) once `noise_state_enc` is persisted; re-pairing requires a new token.

Retention: audit 90 days; grants metadata 30 days; connection rows deleted within 24 h of disconnect (tombstone row with ids only, 30 days, for audit joins).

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
  BP->>BP: persist encrypted; state=connected; clear declined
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
  TS->>BP: validate (host binding SEC-13, limits)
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
  BP->>BP: state=granted, expires_at
  BP-->>A: note credential_approval{results:[granted]}
  A->>TS: FillCredential{entry_id, site}
  TS->>BP: fill(entry_id)
  BP->>FE: fill
  FE->>BR: verify active tab origin; fill; submit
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
  A->>BP: RequestBitwardenSaveLogin{site, username, password rules}
  BP->>FE: generate(rules) (CSPRNG, in memory)
  FE->>UC: credential-create{uri, username, password, collection_hint} (needs D-3)
  UC->>U: approve creating item?
  U->>UC: approve (choose collection)
  UC-->>FE: created{credentialId}
  BP-->>A: entry_id (state created)
  A->>BP: FillCredential{entry_id, mode: fill_new_password}
  FE->>BR: fill username + password + confirm; submit
```
If the account is later confirmed the item stays; if the sign-up fails before account creation the agent may call `regenerate_for`.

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
Rules: only `connected` accepts new credential requests; `degraded` returns `USER_CLIENT_OFFLINE`/`RELAY_UNAVAILABLE`; entering `revoked`/`disconnected` zeroizes grants; internal state `revoked` (including `noise_desync`) is surfaced as `state: "reconnect_required"` in `GetCredentialProviderStatus` (G-11). On transient KMS failure: live connections continue using cached in-memory Noise state; cold-start KMS failure returns `INTERNAL` (`retryable: true`) without transitioning to `revoked` (G-11). Transition table is exhaustive; any other transition is a bug and MUST raise an alert.

### 7.4.2 Grant

```mermaid
stateDiagram-v2
  [*] --> pending: RequestBitwardenLogins validated
  pending --> granted: credential-response ok + origin check ok
  pending --> denied: user-rejected
  pending --> timed_out: 180 s
  pending --> not_found: no match
  pending --> ambiguous: multiple matches
  pending --> error: protocol/origin/other
  pending --> cancelled: user cancels / conversation ends / disconnect
  granted --> consumed: FillCredential complete=true submitted or not
  granted --> expired: TTL
  granted --> revoked: disconnect / revoke / conversation end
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
Terminal states are immutable. **First-terminal-response-wins (G-05):** because the relay fans out `Send` to all connected devices sharing a UserClient fingerprint (`protocol-v0.md` §3.3), once a grant leaves `pending`, `Fill Executor` removes `proto_request_id` from its active map and silently drops (and zeroizes) any subsequent `credential-response` for that `proto_request_id`. `granted --> granted` is allowed while `complete:false` fills (multi-step), TTL not extended. A `FillCredential` on any non-`granted` state returns the matching error (`GRANT_PENDING`, `GRANT_GONE`, `GRANT_EXPIRED`, `APPROVAL_DENIED`...).

## 7.5 Security invariants (testable)

| ID | Invariant |
|----|-----------|
| INV-1 | `credential_grant`, `credential_audit`, logs, metrics and all tool results never contain a credential field value, UserClient item id, item title, or URI path/query. |
| INV-2 | The Fill Executor process AND the box browser's CDP control plane are not readable/reachable by the agent's tools (separate uid/namespace; no shared FS; no ptrace; no env sharing; CDP isolated on host-only socket/namespace, G-09). |
| INV-3 | Credential memory lifetime <= TTL (<= 900 s) and <= conversation lifetime; zeroized on every terminal grant state. |
| INV-4 | A fill only happens when active-tab origin == `website_origin` of the grant (scheme, host, port) and scheme is https. |
| INV-5 | One approval releases exactly one credential for one request; the executor never re-sends a request without a new `proto_request_id` and new approval. |
| INV-6 | The pairing token/PSK/identity seed are write-only in every API and UI, encrypted at rest, deleted on disconnect. |
| INV-7 | Executor outputs to the backend are limited to an allow-list schema (`granted|denied|...`, `submitted`, `fields_filled`, error codes). |
| INV-8 | Prompt/page content cannot change `website`, `entry_id`, or the target of a fill: the tool service binds them from validated parameters and browser state only. |
| INV-9 | While a fill is in progress, agent-visible screenshots/DOM snapshots mask the filled inputs. |
| INV-10 | No code path writes executor memory to disk (core dumps off, no debug dumps, no heap snapshot endpoints in prod). |

## 7.6 Audit event types
`connect_started`, `connect_succeeded`, `connect_failed`, `heartbeat_lost`, `heartbeat_restored`, `revoked`, `disconnected`, `request_created`, `request_approved`, `request_denied`, `request_timed_out`, `request_failed`, `fill_attempted`, `fill_submitted`, `fill_failed`, `grant_expired`, `grant_revoked`, `save_requested` (P2), `save_created` (P2), `preference_changed`. Fields only those in `credential_audit`.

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
| E-12 | Executor crash/restart | In-memory grants lost -> `GRANT_GONE`; connection state recovered from `noise_state_enc` |
| E-13 | Two agents request same site concurrently | Separate grants, separate approvals; not merged |
| E-14 | User approves after the conversation ended | Credential dropped immediately; audit `request_failed` |
| E-15 | Token pasted in chat | Redact, reject, instruct to regenerate (SEC-5) |
| E-16 | Clock skew > 60 s | Messages rejected [V]; surface `PROTOCOL_ERROR` and metric `clock_skew` |
| E-17 | Both 1Password and Bitwarden connected | Routing per 6.1 algorithm |
| E-18 | Non-https site, localhost, IP literal | `INSECURE_ORIGIN` |
| E-19 | User revokes pairing in Bitwarden only | Detected by auth failures -> `revoked` (FR-14) |
| E-20 | Free-plan org with a single collection | No impact; MVP does not use collections |
