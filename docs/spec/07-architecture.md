# 7. Architecture, data, flows, state machines, invariants

**Primary source architecture:** [the owner-page/local-CLI design](../architecture/browser-session-access.md) makes the open browser page the default vault client and the CLI an optional persistent source. Cloudflare hosts the page, MCP and metadata/routing; it receives no independent vault-unlocking capability. The native receiver/controller diagrams below remain the secret-safe destination boundary, not a requirement to install a CLI for temporary access.

Status: **DRAFT v4 proposal**. These designs resolve internal contract gaps; production controls remain proposed rather than owner-approved. Section 13.7 records the implemented local sealed prototype and its limits. The [extension profile](13-extension-autofill-profile.md) and [proposed receiver decision](../adr/0016-extension-backed-approved-item-autofill.md) define the target; the requirements-resolution ledger (section 12) records release gates. The legacy host-plaintext `FillBackend` interface is removed; this does not establish production platform, approval or input-isolation support.

## 7.0 Primary owner-source lifecycle

The default owner source is a page-owned Bitwarden vault client. The optional CLI implements the same source role when the owner needs availability without an open page. The source session has its own confirmed principal/scope/generation, distinct from MCP authentication, receiver transport epoch and per-login grants. Only the authenticated live source can sign release/liveness proof; Worker metadata cannot keep a vault unlocked or extend that authority.

Temporary source access is `disconnected -> awaiting_confirmation -> active`; observed closure or Disconnect revokes/fences it, and missing source proof suspends it at the original lease expiry. Re-enable, reload/history restore, reconnect or mode transfer establishes a fresh generation after explicit owner action. One source owns a connection at a time; independent native operation contexts retain their existing isolation. Old grants/approvals do not cross generations.

Usable effect authority is bounded by the minimum of source lease, original credential-grant expiry and operation permit. Existing independent pre-effect witnesses, uncertain-submission outcomes and observation quarantine remain authoritative. Closing the page withdraws further vault access; it does not retract a completed website effect or invalidate website cookies. The provisional five-second liveness ceiling, two-sided enrollment and honest close/background semantics are specified in [the primary design](../architecture/browser-session-access.md#access-lifecycle-and-close-semantics).

## 7.1 Components

| Component / trust boundary | Responsibility | Data crossing its boundary |
| --- | --- | --- |
| Agent / `computerUse` | Task intent and later website verification | Existing public tool handles and allowed observations only |
| Cloudflare Tool Service / BitwardenProvider / D1/KV | Owner authorization, routing, metadata state/outbox/audit | Opaque handles, bounded outcomes and encrypted key envelopes only |
| Host Fill Controller + Browser Broker (`packages/fill-executor`) | Capability/channel identity, operation intent, target binding and observation exclusion | Authenticated opaque receiver commands/receipts, never credential values |
| Restricted Extension Credential Receiver | Agent Access RemoteClient, Noise state/decryption, transient items, raw discovery mappings, form fill and cleanup | Ciphertext to relay; metadata to controller; approved input only to bound destination form |
| Owner-side vault client: open access page by default, local CLI optionally | Vault authentication/unlock, selection, fresh human approval and source-signed live authority; browser profile unqualified | One approved item through E2E transport; no cloud vault-unlocking capability |
| External key authority | Receiver bootstrap/unwrap authorization independent of mutable cloud metadata | Reviewed receiver-bound key delivery; production mechanism gated |

```mermaid
flowchart LR
  subgraph AG["Agent trust domain - untrusted for secrets"]
    LLM[Agent / LLM]
    SK[computerUse subagent]
  end
  subgraph CF["Cloudflare metadata and companion plane"]
    TS["Tool Service - cursor.keychain"]
    PR[CredentialProvider registry]
    BP[BitwardenProvider]
    CS[(Connection and encrypted key envelopes)]
    GS[(Grant metadata and outbox)]
    AU[(Audit Log)]
    CARD[Card / Settings UI]
    RELAY[[Blind WebSocket relay]]
  end
  subgraph HOST["Trusted host control plane"]
    FC[Fill Controller]
    BROKER[Browser Broker - observation exclusion]
  end
  subgraph BR["Managed browser - agent cannot access private profile/control"]
    RX[Restricted Extension Credential Receiver]
    MEM[(Transient approved items and raw mappings)]
    PAGE[Bound page document and frame]
  end
  KMS[External key authority - bootstrap gated]
  UC["Owner UserClient - vault unlock and fresh approval"]
  VS[(Bitwarden server - US / EU / self-hosted)]
  LLM --> TS
  SK --> BROKER
  TS --> PR --> BP
  BP --> CS
  BP --> GS
  BP --> AU
  CARD --> BP
  BP <-->|Opaque operations and metadata| FC
  FC <-->|Authenticated private commands and receipts| RX
  FC --> BROKER
  BROKER --> PAGE
  RX <--> MEM
  RX -->|Receiver internal fill and cleanup| PAGE
  RX <-->|Noise ciphertext| RELAY
  RELAY <-->|Noise ciphertext| UC
  UC <--> VS
  KMS -.->|Reviewed receiver only key delivery| RX
```

Boundaries: the agent cannot read controller/receiver memory, browser profile or private CDP/extension channel (SEC-3). The receiver and UserClient exchange pinned `Noise_NNpsk2_25519_ChaChaPoly_SHA256` handshake messages and custom XChaCha20-Poly1305 transport ciphertext through the blind relay. Grok Bot never contacts the vault server directly (A-4). The receiver is inside the hosted browser and therefore still inside Grok Bot infrastructure; approved plaintext is confined to that receiver/browser fill boundary, not the host controller or Cloudflare services. The controller may reach the extension worker and trusted tab metadata over private CDP, but sends no password-typing arguments. A standard full-vault extension login, CLI credential stdout and raw-CDP password input are not implicit fallbacks.

## 7.2 Data model

The following SQL is a **conceptual metadata illustration**, not executable SQLite/D1 migrations or a claim that the extension profile is implemented. Actual migrations remain immutable implementation artifacts under `migrations/`. Metadata stays in the user region; `*_enc` denotes envelope-encrypted connection keys. Receiver identity/session epoch and unique operation-intent/receipt metadata require planned additive migrations and repository contracts in the relevant implementation PRs; no runtime schema is changed by this document. Credential payloads and raw item mappings are never DB columns. External key-bootstrap authorization is independent of these rows, as required by 13.3.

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
  query_kind      text NOT NULL,                    -- 'domain'|'search'|'id'|'item_ref'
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

Receiver-owned structures (never persisted; illustrative internal types, not public tool parameters):
```text
transportSession: { userId, connectionId, receiverIdentity, epoch } // one authoritative transport/key state
receiverContexts: Map<context_id, { owner:{userId,conversationId,agentId,browserId}, transportEpoch }>
grants: Map<entry_id, { context_id, owner, transportEpoch, credential: SecretItemBuffers, origin, absoluteExpiry, documentBinding, usedFields, newLoginContext? }>
activeRequests: Map<proto_request_id, { entry_id, context_id, owner, transportEpoch }>
rawItemMappings: Map<item_ref, { credentialId, context_id, owner, transportEpoch, absoluteExpiry }>
operationReceipts: Map<operation_id, { context_id, owner, transportEpoch, boundedNonsecretOutcome }>
```
Controller/Broker structures contain only opaque `entry_id`/`item_ref`/subcontext identifiers, owner/browser context, authoritative connection transport epoch, real Chrome tab ID/document/frame/origin binding, exclusive operation ownership, durable intent and bounded receipts. The runtime authenticates each subcontext's full owner tuple; model arguments cannot choose one. They do not contain `SecretItemBuffers`, raw item IDs or credential comparison dictionaries. Per-subcontext operation history may disappear on teardown; its old identifiers then remain unavailable and cannot be replayed into another context. Authoritative transport teardown fences the whole epoch.

Receiver memory handling uses non-serializable owned secret buffers and best-effort explicit wiping; unused `notes` are discarded immediately. Browser code cannot assume Bun/Node globals or host `mlock`/`PR_SET_DUMPABLE` APIs. Validate Chromium process/profile isolation, crash-dump/debug restrictions and memory-canary behavior in the supported deployment. No claim of complete JavaScript heap erasure follows from `.fill(0)` or dropping references. Host `SecretBytes` remains useful for existing key primitives and fixtures, but the selected target does not put approved item payloads in the host process.

PSK and key bootstrap: secure card ingress must deliver pairing material only through a reviewed receiver-bound channel. Receiver-generated identity/Noise state may be persisted only as encrypted envelopes under the approved external key policy. Bootstrap, endpoint pinning, per-owner/context key binding and receiver-only unwrap delivery remain explicit production gates; a Cloudflare administrator or mutable D1 authorization row is not an external root of authority. After paired state and encrypted Noise state commit, erase PSK (`psk_enc = NULL`); re-pairing requires a new token. This remains Bitwarden PSK/Noise, not the reference provider's OAuth protocol.

Lifecycle: create `pairing` metadata without keys. Reviewed secure token submission creates the encrypted key child; commit `connected` only with receiver capability/epoch binding, non-null peer fingerprint and persisted identity/Noise envelopes. Pairing failure deletes the key child; owner retry reuses the failed metadata row with fresh keys and pairing generation. Disconnect records `disconnect_requested_at` before asynchronous work, fences requests and old receiver epochs, abandons active protocol IDs, cancels broker input and instructs receiver cleanup/key deletion within 5 s. If controller or receiver cannot acknowledge, keep browser access fenced/quarantined and report cleanup pending with an alert, not verified erasure. Retain only minimal encrypted recovery material needed to complete revocation. Clear the operation marker only after acknowledged cleanup and disconnected-state commit; it is not a new connection-health state.

Retention remains a proposed policy, not an authorized deletion job: audit 90 days; grant metadata/outbox 30 days; strip connection metadata within 24 h of disconnect. A separate ID-only tombstone (connection_id, user_id, disconnected_at) may remain for 30 days; delete the main row with grant `connection_id` set NULL, preserving grant ownership fields. Audit records have no required foreign key to deleted connections. Do not retain duplicate key-bearing copies in tombstones.

Deleting the live key row does **not** prove erasure from DB backups. Backup retention and cryptographic erasure require security/data-owner approval before production. A restore must fence all restored credentials/connections until reconciled with an independent disconnect/revocation record; absent that record, require re-pairing before serving any restored connection. No claim of five-second backup erasure is made.

Single-writer rule: assign one authoritative receiver transport/key epoch per user-owned connection, serving separately authenticated isolated operation subcontexts for its conversations/agents/browsers. Each request/grant and raw mapping belongs to exactly one full owner tuple/subcontext; one controller/Broker operation owns each browser/grant. Concurrent subcontexts do not duplicate Noise state, open additional relay transports or implicitly transfer ownership. Cancellation or loss of one subcontext fences only its work; whole-connection disconnect/revoke or authoritative epoch loss fences all subcontexts. Actual managed-browser multiplexing, private-channel identity and cross-browser tab/observation isolation must be proven; an incapable runtime returns `FEATURE_UNAVAILABLE` rather than silently serializing the preserved concurrent-agent MVP or requiring per-bot connections. Transfer the authoritative epoch only after the previous transport/controller is fenced from relay and browser input; a DB lease alone is insufficient. Transfer encrypted Noise state only through reviewed receiver key bootstrap, never by returning plaintext keys/items to the host controller. If fencing or secure key recovery is uncertain, require re-pairing instead of starting two owners. Persist metadata intent before dispatch; receiver operation IDs permit a recorded bounded receipt or an unavailable result, never duplicate input/submit. MV3 suspension/restart, partition and ownership-transfer tests are activation gates.

Notifications: state/revision and `credential_notification` insertion share a DB transaction. Deliver one change without waiting for sibling grants; dispatch reloads current state and absolute expiry, emits only metadata, and retries with the same event id. Consumers ignore stale revisions. Expire credentials against receiver monotonic deadlines and original absolute expiry; delivery, worker suspension and wall-clock changes never extend TTL. Authoritative transport/controller recovery first fences old messages and pending request IDs in every subcontext of its epoch; isolated subcontext/browser loss fences only that subcontext. On recovery, an affected active grant with `submission_outcome:pending` and persisted submission intent becomes `consumed` with `SUBMISSION_UNKNOWN`, even if dispatch cannot be proved; already terminal grants remain immutable and acknowledged earlier multi-step submissions are not reclassified as uncertain; other lost receiver grants become `revoked`/`GRANT_GONE` and pending requests become `error`/`GRANT_GONE`. Reconcile these records before allowing fills; no credential state is reconstructed from metadata.

## 7.3 Sequence flows

All flows are proposed receiver-profile behavior; sample fixtures can exercise the contracts now, while real-vault use requires the capability, fresh-approval and key-bootstrap gates in chapter 13. Internal adapter operations are project-owned, not new upstream Bitwarden endpoints.

### 7.3.1 Native adapter pairing (PSK transport; default product onboarding uses the access page)

```mermaid
sequenceDiagram
  autonumber
  participant U as User
  participant UC as Bitwarden UserClient
  participant A as Agent
  participant TS as Tool Service
  participant BP as BitwardenProvider
  participant C as Host Fill Controller
  participant E as Restricted receiver
  participant R as Relay
  A->>TS: GetCredentialProviderStatus
  TS-->>A: route offer_connect:bitwarden
  A->>TS: RequestBitwardenConnect{label}
  TS->>BP: createPendingConnection
  BP->>C: Validate receiver capability and trusted browser context
  C->>E: getCapabilities via authenticated private channel
  E-->>C: Build readiness and restricted profile metadata
  BP-->>TS: Card spec with secure token field
  TS-->>A: card_shown - turn continues
  U->>UC: Unlock and create pairing token
  U->>E: Secure token via reviewed receiver-only ingress
  E->>R: WS connect and Ed25519 challenge response
  E->>R: Send handshake-init and psk_id to paired fingerprint
  R->>UC: Relay ciphertext
  UC-->>R: handshake-response
  R-->>E: Relay ciphertext
  E-->>BP: Paired receipt and receiver-bound encrypted key envelopes
  BP->>BP: Commit connected epoch and clear declined
  E->>E: Erase transient PSK after paired-state commit
  BP-->>A: credential_provider_connected resume event
  A->>TS: GetCredentialProviderStatus
  TS-->>A: route use_provider:bitwarden
```

A usable connection additionally requires reviewed artifact/channel identity and external key authorization; an extension name, successful Noise handshake or mutable metadata alone is insufficient. Secure card ingress and receiver bootstrap are planned capabilities, not implemented platform APIs.

### 7.3.2 Request + approve + fill

```mermaid
sequenceDiagram
  autonumber
  participant A as Agent
  participant TS as Tool Service
  participant BP as BitwardenProvider
  participant C as Host Fill Controller and Broker
  participant E as Restricted receiver
  participant UC as UserClient
  participant U as User
  participant BR as Bound browser document
  A->>C: Open sign-in page through brokered computerUse
  A->>TS: RequestBitwardenLogins{goal, logins[{website,reason}]}
  TS->>BP: Authorize context and validate host limits and approval profile
  BP->>BP: Create pending grant metadata and audit request
  BP-->>A: request_id and pending entry_id values
  BP->>U: Metadata-only waiting companion card
  BP->>C: beginRequest with authenticated context and opaque IDs
  C->>E: Request bound to owner browser session and epoch
  E->>UC: E2E credential-request with domain query and requestId
  UC->>U: Fresh human item-selection prompt
  U->>UC: Approve this release
  UC-->>E: Encrypted credential-response
  E->>E: Validate active request epoch and credential origin
  E->>E: Hold released item under original absolute TTL
  E-->>C: Correlated opaque grant and absolute expiry
  C-->>BP: Metadata receipt only
  BP->>BP: Commit granted revision and outbox atomically
  BP-->>A: Current per-grant approval notification
  A->>TS: FillCredential{entry_id, site}
  TS->>C: Authorize and claim grant and browser operation
  C->>C: Commit unique intent and exclude agent observations
  C->>E: fillGrantedLogin opaque operation and trusted target binding
  E->>E: Revalidate epoch TTL document origin fields and destination
  E->>BR: Receiver-internal input and requested single submit
  E->>BR: Clear inserted values and verify cleanup
  E->>E: Consume item or retain clean username-stage item
  E-->>C: Bounded outcome and cleanup receipt
  C->>C: Validate receipt then resume observations or quarantine
  C-->>BP: submitted and allow-listed outcome fields
  BP-->>A: ok and submitted and fields_filled
  A->>C: Separate site-specific signed-in verification
```

The controller commits potential-submission intent before dispatching a submitting operation. Receiver duplicates return a recorded bounded receipt or an unavailable result, never repeat input or submission. Lost acknowledgment after possible submit consumes the grant with `SUBMISSION_UNKNOWN`; unknown cleanup withholds inspection and receiver teardown requires browser quarantine/discard. A clean acknowledged username stage may privately retain only this released item for the next password stage of the same origin-bound workflow under its unchanged expiry; every later release needs a fresh approval. The canonical public tool has no stage or completion flag.

### 7.3.3 Denied / timeout / offline

```mermaid
sequenceDiagram
  participant A as Agent
  participant BP as BitwardenProvider
  participant C as Host Fill Controller
  participant E as Restricted receiver
  participant UC as UserClient
  A->>BP: RequestBitwardenLogins
  alt Managed presence is authenticated online:false
    BP-->>A: USER_CLIENT_OFFLINE with wait_user_client
  else User denies
    C->>E: beginRequest for current epoch
    E->>UC: E2E credential-request
    UC-->>E: Encrypted rejection
    E-->>C: Correlated denied metadata
    C-->>BP: Final denial receipt
    BP-->>A: denied and APPROVAL_DENIED
  else No answer within approval deadline
    C->>E: Abandon requestId and fence its response
    BP-->>A: timed_out and APPROVAL_TIMEOUT
  end
  A->>A: Use separate Secure Form fallback
```

Unknown stock-relay presence is `null`, not proof of offline; a request can time out normally. Controller and receiver independently enforce the original 180 s default approval deadline (configured 30..600 s), including worker suspension. Status polling stops at final states; denial cannot trigger another request without fresh direct owner authorization.

Protocol v0 error mapping remains bounded: lower-case free-form provider errors and match `reject|denied|declin` to `APPROVAL_DENIED`, `not found|no match` to `CREDENTIAL_NOT_FOUND`, `ambiguous|multiple` to `CREDENTIAL_AMBIGUOUS`, `locked` to `USER_CLIENT_LOCKED`, and `forbidden|unauthor` to the auth-failure counter; other errors become `PROTOCOL_ERROR`. Never return the raw error. Stock `aac v0.11.0` can collapse multiple matches and invalid cached sessions to not-found; do not infer unavailable distinctions or an unlock prompt. A future structured upstream enum requires compatibility review before replacing this mapping.

### 7.3.4 Disconnect / revoke

```mermaid
sequenceDiagram
  participant U as User
  participant UI as Settings UI
  participant BP as BitwardenProvider
  participant C as Host Fill Controller and Broker
  participant E as Restricted receiver
  U->>UI: Disconnect Bitwarden
  UI->>BP: Owner-authorized disconnect
  BP->>BP: Commit disconnect fence before asynchronous cleanup
  BP->>C: Fence epoch and cancel browser input
  C->>E: revokeSession and discard transient grants
  alt Cleanup acknowledged within 5 seconds
    E-->>C: Bounded cleanup acknowledgment
    C-->>BP: Cleanup verified
    BP->>BP: Delete live keys and commit disconnected audit
    BP-->>UI: Disconnected
  else Cleanup unavailable or uncertain
    C->>C: Keep browser fenced or quarantined
    BP->>BP: Keep revocation recovery fence and raise alert
    BP-->>UI: Cleanup pending - no erasure claim
  end
```

Restore reconciliation uses an independent revocation authority; restored rows cannot clear the fence. Minimal encrypted recovery material retained for remote cleanup is unavailable for new credential requests. Live-key deletion is not backup erasure.

### 7.3.5 Sign-up save (P2)

```mermaid
sequenceDiagram
  participant A as Agent
  participant BP as BitwardenProvider
  participant C as Host Fill Controller
  participant E as Restricted receiver
  participant UC as UserClient
  participant U as User
  A->>BP: RequestBitwardenSaveLogin{site, username_ref, password_rules}
  BP->>C: Authorize opaque secure reference and P2 capability
  C->>E: Resolve through reviewed receiver-only ingress and generate
  E->>UC: Approved versioned P2 create request - requires D-3
  UC->>U: Approve creating item and choose collection
  U->>UC: Fresh approval
  UC-->>E: Encrypted confirmed creation
  E-->>C: Created outcome and opaque granted reference
  C-->>BP: Metadata only
  BP-->>A: created outcome with granted new_login entry_id
  A->>BP: FillCredential{entry_id, mode:fill_new_password}
  BP->>C: Ordinary intent and observation-exclusion path
  C->>E: Opaque target-bound fill operation
  E->>E: Fill submit and cleanup under ordinary grant rules
```

The item stays after submission. `created` is a vault-write outcome, not a grant state. `regenerate_for` is allowed only before any submission intent; once a submit may have occurred, return `SIGNUP_ALREADY_COMPLETED` and ask the user to verify account state. The receiver/controller do not infer nonexistence of a remote account from page text. Replacement additionally requires approved protocol write/update semantics; otherwise `FEATURE_UNAVAILABLE`, no overwrite. Password generation and raw item IDs stay receiver-internal; neither the model nor host controller receives them.

### 7.3.6 Headless routine
Same as 7.3.2 with `agent_id`=routine; no human -> `APPROVAL_TIMEOUT`. The routine definition stores `requires_attendance: true` when it uses Bitwarden. Prior-run approvals and receiver grants never become standing release permission.

## 7.4 State machines

### 7.4.1 Connection

```mermaid
stateDiagram-v2
  [*] --> pairing: RequestBitwardenConnect (card shown)
  pairing --> awaiting_verification: rendezvous code entered (P2)
  awaiting_verification --> connected: fingerprint confirmed and handshake and receiver profile ok
  pairing --> connected: PSK handshake and reviewed receiver profile ok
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
Rules: a non-null `disconnect_requested_at` fences requests/fills with `CONNECTION_REVOKED` and status guidance `unavailable`, regardless of pairing health. Only `connected` with current initialized receiver/session epoch, reviewed key authority, verified fresh-approval enforcement and no denial pause accepts real-vault requests; unverified enforcement returns `APPROVAL_POLICY_UNVERIFIED` and is a production activation blocker. Paused connections return `RATE_LIMITED` with remaining `retry_after_s`; pause does not change pairing health. Only an authenticated user-owner Settings action or expiry clears the pause; see 6.8. Otherwise only `connected` accepts new credential requests; `degraded` returns `USER_CLIENT_OFFLINE`/`RELAY_UNAVAILABLE`; entering `revoked`/`disconnected` zeroizes grants; internal state `revoked` (including `noise_desync`) is surfaced as `state: "reconnect_required"` in `GetCredentialProviderStatus` (G-11). On transient KMS failure, a live receiver may continue using its cached Noise state only while the reviewed key policy still confirms its authority; unknown revocation/authorization keeps work fenced. Cold-start KMS failure returns `INTERNAL` (`retryable:true`) without transitioning to `revoked` (G-11). No keys or credential payloads are exported to the controller as a recovery fallback. Missing/incompatible receiver capability instead returns `FEATURE_UNAVAILABLE`. Transition table is exhaustive; any other transition is a bug and MUST raise an alert.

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
  pending --> error: protocol/origin/other/controller or receiver loss
  pending --> cancelled: user cancels / conversation ends / disconnect
  granted --> consumed: workflow complete, submission uncertain, or unsafe partial fill
  granted --> expired: TTL
  granted --> revoked: disconnect / revoke / conversation end / controller or receiver loss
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
Terminal states are immutable. **First-terminal-response-wins (G-05):** because the relay fans out `Send` to all connected devices sharing a UserClient fingerprint (`protocol-v0.md` §3.3), once a grant leaves `pending`, the receiver removes `proto_request_id` from its active map and silently discards any subsequent `credential-response` for that `proto_request_id`. `granted --> granted` is allowed after a clean acknowledged username stage within the same origin-bound login workflow; it retains the already released item under the original absolute TTL, not standing permission to fetch it again. Each stage has a distinct single-dispatch operation ID and an exact recorded predecessor. Receiver/controller restart invalidates the old epoch and its pending protocol IDs before recovery. No credential payload or raw item mapping is restored from storage. Password/login completion and `submit:false` consume the item; there are no public `complete`, `username_only` or `password_only` parameters. `FILL_IN_PROGRESS` is transient exclusive ownership, not a grant state. A submission with uncertain acknowledgement consumes the grant and returns `SUBMISSION_UNKNOWN`; never replay automatically. A `FillCredential` on any non-`granted` state returns the matching error (`GRANT_PENDING`, `GRANT_GONE`, `GRANT_EXPIRED`, `APPROVAL_DENIED`...).

## 7.5 Security invariants (testable)

| ID | Invariant |
|----|-----------|
| INV-1 | `credential_grant`, `credential_audit`, logs and metrics never contain a credential field value, UserClient item id, item title or URI path/query. Tool results have the same prohibition except the explicitly opted-in `SearchBitwardenItems` projection may return its sanitized display `name` and registrable `hosts[]` under SEC-20; this exception permits no secret/raw ID or item-title persistence/logging. |
| INV-2 | The host controller/Broker, receiver memory/profile and browser CDP/extension control plane are inaccessible to agent tools. A private worker-control channel is not a generic CDP proxy; no credential values enter its commands or receipts (SEC-3, SEC-9). |
| INV-3 | Receiver credential buffers expire at their original TTL (<=900 s); conversation-end fences use immediately and clears buffers within AC-6.3. Complete/terminal states discard receiver buffers; browser residue must be cleared or observation remains blocked/quarantined under 6.5. |
| INV-4 | Each input and submit is bound to the current receiver session/epoch, real Chrome tab, document generation, frame and exact HTTPS grant origin; replacement targets never inherit authorization. |
| INV-5 | One fresh approval releases one item for one request/login workflow. A privately chained clean acknowledged username stage retains that item under its original TTL; every new release requires a new protocol request ID and fresh approval. |
| INV-6 | The pairing token/PSK/identity seed are write-only in every API and UI, encrypted at rest, deleted on disconnect. |
| INV-7 | Receiver outputs to controller/backend use only the allow-listed metadata schema (state, opaque references, expiry, submission/cleanup outcome, field names and error codes). Values and value-comparison dictionaries remain receiver-internal. |
| INV-8 | Prompt/page content cannot change `website`, `entry_id`, or the target of a fill: the tool service binds them from validated parameters and browser state only. |
| INV-9 | Broker observation exclusion begins before input and includes screenshots, DOM/value attributes, accessibility and events. Filled fields remain sensitive until confirmed cleared or their document is destroyed; unknown cleanup withholds inspection and receiver teardown quarantines/discards the browser context. |
| INV-10 | No approved credential payload or raw item mapping is persisted, serialized into diagnostics or written through heap/core/browser-profile dumps. Encrypted connection-key envelopes have the separate SEC-4 lifecycle; receiver memory cleanup is tested without claiming total JavaScript heap erasure. |
| INV-11 | Live fill, repick and Cancel verify the authenticated user/conversation/agent/browser tuple, isolated receiver subcontext and current authoritative transport epoch; entry IDs never authorize access by possession alone. Owner-authorized durable `SUBMISSION_UNKNOWN` replay is a metadata-only lookup and retains the 6.5 precedence exception before epoch/capability checks. |
| INV-12 | One authoritative transport/key epoch owns a user connection and serves independently authenticated isolated subcontexts; one controller/Broker operation owns each browser/grant. Subcontext operations do not transfer transport ownership or invalidate another live context. Whole-connection ownership transfer fences previous owners first; durable unique intent precedes dispatch and replay never repeats input/submit. |

## 7.6 Audit event types
`connect_started`, `connect_succeeded`, `connect_failed`, `heartbeat_lost`, `heartbeat_restored`, `revoked`, `disconnected`, `request_created`, `request_approved`, `request_denied`, `request_timed_out`, `request_failed`, `fill_attempted`, `fill_submitted`, `fill_failed`, `fill_submission_unknown`, `grant_expired`, `grant_revoked`, `save_requested` (P2), `save_created` (P2), `preference_changed`, `request_cancelled`, `requests_paused`, `requests_resumed`. Fields only those in `credential_audit`.

## 7.7 Edge cases and required behaviour

| # | Case | Required behaviour |
|---|------|--------------------|
| E-1 | Login page on `accounts.example.com`, item saved under `example.com` | Query `domain` = `accounts.example.com`; UserClient responder normalizes (eTLD+1) per vendor policy [V]; receiver check SEC-7 uses registrable domain (note G-02: `aac` v0.11.0 `bitwarden.rs` returns only `uris[0]`, so multi-URI items across different registrable domains fail SEC-7 until upstream returns the matched URI) |
| E-2 | Two-step (identifier-first) login | Use canonical `mode:"login"` for each step; private stage selection chains a clean acknowledged username phase to the next password phase, retaining only the same item/original expiry. Password completion consumes it and every operation is single-dispatch. |
| E-3 | Page loads form late/SPAs | Wait up to 5 s for form via MutationObserver; else `NO_LOGIN_FORM` |
| E-4 | Page redirects to another origin between grant and fill | `HOST_MISMATCH`, grant stays until TTL |
| E-5 | Login inside same-origin iframe | Allowed; cross-origin iframe -> `UNSUPPORTED_PAGE` |
| E-6 | CAPTCHA after submit | `submitted:true`; agent handles per sign-in skill (captcha/hand-off) |
| E-7 | Password field with `maxlength` smaller than password | Fill fails -> `FILL_FAILED`; agent advises user (cannot be fixed by agent) |
| E-8 | TOTP window about to roll | Wait for next window (AC-9.3) |
| E-9 | UserClient replies after TTL/abandon | Drop (unknown/abandoned `requestId`), count metric |
| E-10 | Replay or out-of-window message | Dropped by Noise replay window (`MAX_MESSAGE_AGE` = 86,400 s / 24 h past; `CLOCK_SKEW_TOLERANCE` = 60 s future [V]) and counted. Because `seen_nonces` is in-memory only and cleared on restart, the receiver also rejects any `credential-response` whose `requestId` is not in its active pending map (G-06). |
| E-11 | 24 h rekey boundary | Automatic rekey chain [V]; if gap > 1024 intervals (`MAX_REKEY_GAP`) or `c < recv_rekey_counter` -> `Desynchronized` -> transition to `revoked` (`revoke_reason: "noise_desync"`, surfaced as `reconnect_required` since PSK is deleted after pairing, G-11) |
| E-12 | Receiver/MV3 or controller crash/restart | Authoritative transport/controller loss fences every subcontext in its epoch; isolated operation-context/browser loss fences only that context without transferring transport ownership. For affected grants consume unresolved submission intent as SUBMISSION_UNKNOWN, preserve known outcomes/terminal states, and reconcile other lost pending/granted grants to error/revoked with GRANT_GONE and notifications. Never restore credential payloads/raw mappings; recover encrypted connection state only through reviewed receiver-bound key authority or require re-pairing. Unknown document cleanup quarantines/discards the affected browser context before agent control |
| E-13 | Two agents request same site concurrently | One user-owned connection/transport epoch serves independent authenticated receiver subcontexts and grants/approvals; no merge, copied Noise state or cross-agent repick/cancel. Distinct browsers may proceed independently; fills sharing a browser serialize with FILL_IN_PROGRESS. Whole disconnect fences all subcontexts. Multiplexing/isolation proof is a capability gate, not a silently serialized MVP |
| E-14 | User approves after the conversation ended | Credential dropped immediately; audit `request_failed` |
| E-15 | Token pasted in chat | Redact, reject, instruct to regenerate (SEC-5) |
| E-16 | Clock skew > 60 s | Messages rejected [V]; surface `PROTOCOL_ERROR` and metric `clock_skew` |
| E-17 | Both 1Password and Bitwarden connected | Routing per 6.1 algorithm |
| E-18 | Non-https site, localhost, IP literal | `INSECURE_ORIGIN` |
| E-19 | User revokes pairing in Bitwarden only | Detected by auth failures -> `revoked` (FR-14) |
| E-20 | Free-plan org with a single collection | No impact; MVP does not use collections |


## 7.8 Managed relay presence profile v1

Status: **Custom Grok Bot profile; local implementation tested, production qualification pending**, not an upstream Agent Access capability. PR-05 adds private registration, canonical queries and retention Cron; synthetic local workerd tests verify handler wiring, tenant rejection and native D1/KV behavior. They do not prove deployed mTLS, receiver integration, regional scale or native activation. Production relay selection stays gated on stock-`aac` interoperability and relay security review.

The receiver, orchestrated by its trusted controller, uses this profile only for an explicitly configured, operator-controlled relay endpoint whose deployment advertises profile `grokbot-presence-v1` in its trusted configuration. A third-party relay defaults to stock v0; do not send speculative extension frames to discover support. No extension frame is sent to unmodified UserClients. `DeliveryFailed` and E2E ping are deferred; this version uses presence queries only.

Proposed JSON frames on the authenticated receiver-to-managed-relay connection (wire fields unchanged):
```json
{ "type": "PeerStatus", "profile": "grokbot-presence-v1", "request_id": "<opaque-query-id>", "fingerprint": "<paired-peer-fingerprint>" }
```
```json
{ "type": "PeerStatusResponse", "profile": "grokbot-presence-v1", "request_id": "<same-query-id>", "fingerprint": "<same-peer-fingerprint>", "online": true }
```

The relay authenticates the receiver's Ed25519 relay identity and authorizes queries only for its paired UserClient binding registered by the trusted controller/control plane. Private `POST /control/presence` implements registration/revocation, **not an HTTP presence query**. It requires both Cloudflare runtime `request.cf.tlsClientAuth` certificate verification (`certPresented:"1"`, `certVerified:"SUCCESS"`, `certRevoked:"0"`) and Ed25519 proof. Caller-supplied certificate headers do not establish this identity. Deployment-only `PRESENCE_CONTROLLERS` maps each controller ID to a public Ed25519 key, exact runtime SHA256 certificate fingerprint and exact allowed authenticated user IDs; empty configuration denies all commands. `PRESENCE_AUDIENCE` is the exact deployment HTTPS origin. D1/KV and model arguments cannot establish controller authority. Provisioning large owner lists, certificate lifecycle and account-admin resistance remain deployment gates, not measured 10k-capacity evidence.

The exact signed transcript is UTF-8 `POST\n/control/presence\n<AUDIENCE>\n<lowercase SHA256(exact raw JSON body)>`; `X-Relay-Signature` contains the 64-byte signature in standard base64. The strict body has exactly `version:1`, `action:register|revoke`, `controller_id`, `user_id`, `connection_id`, `receiver`, `peer`, `epoch`, `relay_session`, `generation`, `issued_at`, `expires_at`, `nonce`, `audience`. Fingerprints/session are 64 lowercase hex characters; connection uses `bwc_` plus Crockford ULID; epoch/nonce are 16–128 ASCII letters/digits/underscore/hyphen; controller ID is 1–64 of those characters; user ID is a nonempty string of at most 256 characters. Generation is a positive safe integer and timestamps are integer milliseconds. No string coercion or extra fields are allowed. Commands must be issued within ±30 seconds and lease expiry must be after server time and no more than 90 seconds ahead; actual streamed body is limited to 8,192 bytes. Success is empty 204; invalid/replayed/unauthorized commands empty 403, oversized body 413, receiver-index conflict 409, unknown session-proof reachability 503; rejected data is never reflected.

`relay_session` is lowercase SHA256 of the receiver's ordinary random 32-byte `AuthChallenge`, available to that receiver and its authenticated private controller. The gateway persists this hash and its completed-authentication marker in the hibernation attachment. Registration probes exactly that authenticated receiver session through its fingerprint coordinator; an allocated socket, unfinished registration or another session's hash is insufficient. No new upstream authentication or UserClient frames are introduced.

`PresenceBindingDurableObject`, addressed by connection ID, stores the authoritative controller/user/receiver/peer/epoch/session tuple, lease, monotonic generation and revocation evidence. The receiver fingerprint coordinator stores an index only; every query revalidates current connection authority, including after awaited liveness work. Same-generation renewal requires the same tuple and a fresh nonce, normally every 45 seconds. Explicit whole-connection rotation requires higher generation, new epoch and a fresh authenticated relay session; an operation subcontext never rotates it implicitly. Revoke must match the existing tuple and fences its authority immediately. Lease expiry does not prune generation/revocation evidence, preventing old registrations from reviving a retired epoch. No cryptographic backup-erasure claim follows. Removing controller trust requires prior explicit revocation or waiting out existing leases; removing a config root alone does not retract already issued authority.

Authority can commit before receiver-index installation or an HTTP acknowledgment completes. A timeout/conflict is not proof of rollback: recovery may retry the same authorized registration tuple/generation with fresh nonce/timestamps, without implicit epoch rotation or credential replay. Persistent index ownership conflicts remain denied pending corrected provisioning; lost revocation acknowledgment does not remove its terminal fence.

Registration/renewal is limited to 60 per connection per rolling 60 seconds with bounded replay nonce history. Matching fresh monotonic revocation remains available after admission exhaustion while preserving owner/generation/replay checks. Query IDs use 1–96 ASCII letters/digits/underscore/hyphen, deduplicated for 90 seconds with at most 256 entries in durable gateway storage. Existing 600 messages/IP/minute and 120/fingerprint/minute budgets include queries. A request outside the binding closes with fixed policy code 1008, no presence result and no lookup of the unauthorized peer. Generic public fingerprint-presence lookup remains prohibited.

Only a response matching an outstanding query ID, authenticated relay session, current receiver epoch and paired fingerprint updates the receiver/controller metadata cache. The controller rejects receipts from stale/replaced receivers. Presence does not attest fresh approval or extend key authorization. `online:true` means at least one authenticated peer socket is live on the relay cluster, not that the vault is unlocked or approval is possible. Refresh every 45 s; a response ages out after 90 s (derived from the existing 45 s/two-miss policy). Query deadline is 5 s **provisional engineering default**; on deadline/malformed response or relay reconnection discard cached presence and expose `user_client_online:null`. A genuine authenticated `online:false` yields `degraded`/`USER_CLIENT_OFFLINE`; unknown presence does not assert offline and a request may time out normally. Relay connectivity failure still yields `RELAY_UNAVAILABLE`. Status performs no synchronous peer request.

Presence uses the globally addressed fingerprint Durable Object and at most five authenticated gateway probes, not a local isolate map. Probes run in parallel with a two-second overall deadline: any verified live session proves online; only all confirmed closed/absent proves offline; temporary errors/timeouts remain unknown. The complete receiver query chain has a four-second server deadline inside the five-second receiver deadline. This includes authority RPCs/body reads; late success/denial cannot reply or close the socket, and subsequent ordinary relay messages proceed. Local workerd outcomes span separate gateway/fingerprint actors, but actual host eviction and regional 10k load/cost remain unmeasured; no regional scale or immediate offline guarantee is inferred.

The daily `0 4 * * *` scheduled handler invokes the shared D1 repository purge once with batch size 50 per selected retained table: audit older than 90 days, terminal grants older than 30 days and key-free revoked/disconnected connection metadata older than 24 hours. Native D1 batch atomicity and grant/outbox cascading apply; active grants and append-only revocation evidence remain. Further daily ticks continue any backlog; production scheduling and backlog-clearance SLA require measurement. KV `retention:last-run` stores timestamp/counts only with a two-day TTL, invalidated on failed runs where possible; it is job health, never the 45-second presence cache or authorization. Errors expose fixed metadata, never raw SQL or binding diagnostics.

Status: **PROVISIONAL**.
- **CT-PRESENCE-1:** If a presence reply does not match the outstanding query, authenticated relay session and registered peer binding, then the Extension Credential Receiver shall discard it without changing cached peer state.
- **CT-PRESENCE-2:** If the presence cache is older than 90 s, then the status service shall report `user_client_online:null` until a valid reply arrives.

Verification: fake managed-relay tests cover stale/wrong-session/old-epoch replies, controller/receiver substitution, unauthorized peer probes, deadline expiry and false-vs-unknown status; compatibility tests connect unmodified `aac listen` and prove it receives no extension frames; a two-instance test places paired peers on different nodes and verifies shared presence/routing before horizontal deployment.

PR-05 evidence: unit tests cover controller signature/runtime-certificate provenance, signed malformed field types, session/epoch/replay/lease/revocation fencing, admission exhaustion and bounded stalled RPCs. Actual local Wrangler/workerd tests exercise canonical presence, tenant rejection and D1/KV Cron outcomes. Their isolated test entry injects synthetic runtime certificate metadata; the production Worker has no such path. Real edge mTLS/Access provisioning, receiver/controller operation, stock-client presence interoperability and capacity remain explicitly unverified. Production native WebSocket upgrades remain disabled.

## 7.9 Local managed discovery profile

`gbb-managed-discovery-v1` is our explicitly versioned local peer extension, not an upstream Agent Access capability. Trusted independent owner management opts in the actual paired fingerprint before any extension traffic. Stock/unconfigured profiles remain unavailable without speculative capability probes. The separate public MCP companion does not acquire vault access.

Custom strict JSON payloads stay inside unchanged authenticated Noise transport and opaque v0 credential request/response envelopes. Their common binding includes profile, request UUID, receiver epoch, full scope digest, policy revision and timestamp. A nonce-correlated capability exchange precedes bounded `credential-discover` traffic. The inner payload limit is 24,000 bytes so tested worst-case Noise/CBOR/base64 expansion fits the unchanged 65,535-byte transport limit. Metadata truncation reports `truncated:true`; it never silently widens the transport budget.

The receiver maps raw IDs to full-scope opaque references in volatile memory only. Names and hosts reject known raw-ID echoes. A receiver-only guard also checks all held grant/staged values before initial publication and every cached poll, without a host/backend dictionary. Arbitrary sensitive hints in item names cannot be generally detected; explicit consent remains necessary. The independent authority stores owner policy and an atomic rolling 30-attempt/hour ledger using additive immutable authority migration `0003`. Reservations survive contexts, reopen and re-enrollment; failed attempts are not refunded. Only expired attempts are purged in bounded batches. Clock discontinuity retains an irreversible refusal fence. This independent ledger is excluded from controller snapshot recovery and does not claim arbitrary coordinated rollback detection.

Ordinary host IPC relays only strict search/selection commands, public projection and receiver-signed authorization challenges. Each fresh challenge binds owner, connection, epoch, enrollment, generation, paired peer, revision, full scope, operation, unpredictable check nonce and original deadline. A signed permit lasts at most five seconds. The authority transaction is its policy linearization point; opt-out immediately afterward does not retroactively revoke a short check already issued. The receiver rechecks after awaited negotiation/search/release, and the controller checks original/permit deadlines after its final await before public publication. Missing evidence refuses disclosure.

A selected release is one correlated `credential-release` request containing exact origin, approval nonce and the pinned upstream `credential_request` with `query:{id}`. The reply must match its full binding and selected-ID digest. Registrable search hosts cannot widen the peer's actual stored exact HTTPS destination. Only the private peer management fixture can supply its explicit one-shot decision; it has no cached or automatic approval path. Scripted success retains `production:false` and `fresh_approval_verified:false`. Unknown cancellation/authority cleanup remains unknown; old references and delayed replies cannot resurrect cancelled work.

The [implementation decision](../adr/0025-local-managed-discovery-and-targeted-release.md), [handoff](../plan/pr10-discovery-module-handoff.md) and [consent/profile graduation issue](https://github.com/salir-se/grokbot-bitwarden/issues/26) record remaining qualification. Physical-human approval in real Bitwarden, hosted platform support and production activation are separate gates.

## Proposed authenticated companion control plane

The [proposed companion decision](../adr/0028-authenticated-grok-companion-integration.md) separates three authorities: companion account access, metadata delivery, and native Bitwarden credential release. The MCP Worker authenticates and authorizes safe metadata operations; an explicitly enabled local adapter can expose reviewed controller health/status through a separate authenticated facade. The native controller/Broker management sockets are never published as MCP endpoints. The existing encrypted Agent Access transport is not repurposed as a generic command tunnel.

Only the restricted receiver decrypts approved items and performs credential input. The first-party native runtime still supplies the complete trusted context and browser/receiver identity; no OAuth claim or chat interaction manufactures those capabilities. Missing platform integration or fresh approval evidence keeps native activation unavailable. This control-plane proposal neither moves the receiver outside the hosted browser nor narrows multi-site/post-login requirements to the current single-target local proof.

Metadata operations reuse existing state/outbox/audit primitives. Notification acceptance, downstream delivery, actual Bitwarden approval, receiver fill receipts and website authentication are separate evidence. Stable owner/context/intent/event/revision binding prevents a duplicate notification or reconnect from becoming a fresh native request. Old grant expiry, revocation and independent pre-effect witnesses survive connector retries, cancelled waits and application-only restore. Browser observation withholding/quarantine remains enforced after possible input.

The local facade binds explicit loopback addresses with private transport authentication and validated Host/Origin policy. Cloud access requires a reviewed reachable HTTPS deployment/tunnel; loopback alone is not cloud connectivity. OAuth, bridge and bot credentials stay in their respective private authentication domains. Notification routes use server-selected destinations and bounded delivery authority, never the chat author or group membership as credential approval. Delivery capabilities never enter the model-facing tool schema.

A real-client qualification record must identify the installed plugin and server versions, auth/transport profile, actual route and observed state transitions using sanitized receipts. An installed plugin, healthy endpoint or screenshot of a dismissed question cannot certify native browser control, fresh approval, complete erasure or published-runtime qualification.
