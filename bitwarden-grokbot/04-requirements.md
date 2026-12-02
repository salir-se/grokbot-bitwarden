# 4. Requirements

Phase column: M = MVP, P2, P3. Priority: all MUST unless noted.

## 4.1 Functional requirements (FR)

| ID | Requirement | Phase |
|----|-------------|-------|
| FR-1 | The system MUST add provider `bitwarden` alongside `onepassword` behind feature flag `credential_provider_bitwarden` (per user + global kill switch). | M |
| FR-2 | `GetCredentialProviderStatus` MUST report all providers' state and a single routing recommendation; MUST NOT include secrets, item titles, sites, keys, tokens, or fingerprints. Must complete without a network round-trip to the UserClient (uses cached heartbeat). | M |
| FR-3 | `RequestBitwardenConnect` MUST show a Connect card containing: what Bitwarden will be allowed to do, instructions to start the UserClient, a **secure field** for the pairing token, and a statement that Grok Bot's fill component briefly handles the credential in memory. Card is optional; user can type logins instead. | M |
| FR-4 | Pairing MUST use Agent Access PSK-token mode by default (closes rendezvous MITM, [V] protocol-v0 caveat). Rendezvous-code mode with mandatory display/compare of the 6-hex handshake fingerprint is P2. | M / P2 |
| FR-5 | After successful handshake the agent MUST be resumed automatically (same as 1Password), and the connection state MUST become `connected`. | M |
| FR-6 | `SetBitwardenPreference{declined}` MUST persist per user; `declined:true` suppresses Connect offers; a successful connect MUST clear it. | M |
| FR-7 | `RequestBitwardenLogins` MUST accept 1..5 logins, return immediately with pending `entry_id`s, issue one Agent Access `credential-request` per login (sequentially or in parallel, max 5 concurrent), and deliver an approval note to the agent when all reach a terminal state. | M |
| FR-8 | Each login request MUST be bound to the exact https host given in `website`; the query sent is `{"domain": <host>}` by default, `{"search": <keywords joined>}` when keywords given and domain match is ambiguous, `{"id": <credentialId>}` only for a re-request of a previously approved item in the same conversation (`repick:false`). | M |
| FR-9 | The credential returned by the UserClient MUST be held only in the Fill Executor's memory, keyed by `entry_id`, with TTL (default 300 s, max 900 s) and MUST be zeroized on use-complete, TTL expiry, disconnect, or process shutdown. | M |
| FR-10 | `FillCredential` MUST fill the active top-frame login form in the box browser and submit, return `submitted:boolean`, and never return field values. Supports modes `auto`, `username_only`, `password_only`, `totp_only` for multi-step logins. | M (totp P2) |
| FR-11 | `FillCredential` MUST verify before typing: active tab URL origin equals grant origin exactly (scheme+host+port); scheme is https; target form is in the top frame (or a same-origin frame); otherwise fail with `HOST_MISMATCH` / `INSECURE_ORIGIN` without typing. | M |
| FR-12 | `repick:true` on a login MUST discard the existing grant for that website and issue a new request so the user can choose a different item. | M |
| FR-13 | The Settings > Connect apps > Bitwarden page MUST show: connection label, state, last seen, last used, paired since, audit log (FR-20), and a Disconnect button. Disconnect MUST destroy identity keys, PSK, Noise state, and all in-memory grants within 5 s. | M |
| FR-14 | If the UserClient reports the session is invalid/forbidden or N=3 consecutive requests fail authentication, the connection MUST move to `revoked` and status MUST say reconnect required. | M |
| FR-15 | When Bitwarden is not usable (not connected, offline, locked, denied, timeout, not found), tools MUST return a stable error `code` and `next_action` so the agent falls back per the `sign-in` skill (Secure Form). | M |
| FR-16 | Sign-up with generated password MUST be able to create the login **in Bitwarden** via tool `RequestBitwardenSaveLogin`; password generated inside the Fill Executor (never in the model), approval in UserClient, filled into sign-up form. Requires D-3. If unavailable return `FEATURE_UNAVAILABLE` and agent uses `Vault save kind:"login"`. | P2 |
| FR-17 | TOTP: when a granted credential includes `totp`, `FillCredential mode:"totp_only"` MUST classify and handle: (1) `otpauth://totp/...` URI (compute RFC 6238 with URI params), (2) `steam://...` URI (Steam Guard or `TOTP_UNAVAILABLE`), (3) 6–8 digit numeric string (fill directly), (4) bare Base32 secret (`^[A-Z2-7]+=*$`, len >= 16; compute RFC 6238 SHA-1/6-digit/30 s). Unrecognized values MUST fail closed with `TOTP_UNAVAILABLE` (G-03). | P2 |
| FR-18 | Multiple connections per user (e.g. personal + org bot vault), each with a label; requests MAY pass `connection_id`; if omitted and >1 connected, return `CONNECTION_AMBIGUOUS` listing labels (not secrets). | P2 |
| FR-19 | Connection scope (P3): optional `allowed_agent_ids` and `allowed_domains` filters enforced by Grok Bot before sending a request (defence in depth; real scoping is the user's approval). | P3 |
| FR-20 | Audit log: every connect, disconnect, request, approve/deny, fill attempt, revocation MUST be recorded with timestamp, agent id, conversation id, website host, entry_id, outcome, error code. No secrets, no usernames, no item titles. Visible to the user; retained 90 days. | M |
| FR-21 | Unattended routines: a routine MAY call `RequestBitwardenLogins`; if no human approves within the timeout it returns `APPROVAL_TIMEOUT`; routines MUST NOT receive implicit grants from earlier runs. | M |
| FR-22 | Self-hosted/EU: the relay URL MUST be a configurable per-connection field (`relay_url`, default = Grok Bot-operated or Bitwarden-operated relay), and no Bitwarden server URL is needed by Grok Bot [A-4]. | M |
| FR-23 | Provider abstraction: introduce interface `CredentialProvider` {status, connect, requestLogins, fill, saveLogin?, disconnect} implemented by 1Password (wrapping existing code, no behaviour change) and Bitwarden. | M |
| FR-24 | `FillCredential` dispatch by `entry_id` prefix: `bwg_` -> Bitwarden; existing 1Password ids unchanged. | M |

## 4.2 Non-functional requirements (NFR)

| ID | Requirement | Target |
|----|-------------|--------|
| NFR-1 Latency | Time from UserClient approval to credential present in executor | p95 <= 2 s |
| NFR-2 Latency | `FillCredential` call to result (page ready) | p95 <= 4 s; hard timeout 15 s |
| NFR-3 Latency | `GetCredentialProviderStatus` | p95 <= 300 ms (cached) |
| NFR-4 Approval timeout | Per login, default 180 s, configurable 30..600 s by system config (not by agent). MUST be enforced by Fill Executor independently of `ap-client` SDK timeouts (mitigates upstream #161, G-04). | |
| NFR-5 Availability | WebSocket keepalive every 45 s (< relay `CLIENT_INACTIVITY_TIMEOUT` 120 s [V]); auto-reconnect with exponential backoff 1..60 s. Note (G-01): Protocol v0 has no E2E ping/pong and stock `ap-relay` silently drops messages to offline peers; peer-online detection (`user_client_online`) requires SpaceXAI relay presence extension (`PeerStatus` / `DeliveryFailed`), else `user_client_online: null` and `degraded` reflects relay health only. | |
| NFR-6 Rate limits | Max 5 logins/request; max 3 pending requests per connection; max 20 `credential-request`s per connection per hour; max 60 `FillCredential`/hour per user. Bitwarden Cloud limits are unpublished (`HTTP 429`, no headers [V, A-10]); SpaceXAI's self-hosted relay MUST enforce per-IP connection, per-fingerprint message rate, and `MAX_NOISE_MESSAGE_SIZE` (65,535 B) limits (G-14). | |
| NFR-7 Scale | 10k connections per region; one WebSocket per connection; executor horizontally shardable by connection_id | |
| NFR-8 Failure modes | Every failure path ends in a stable error code from `06-tool-contracts.md`; no unhandled exceptions leak text containing secrets | |
| NFR-9 Observability | Metrics: connections by state, requests by outcome, approval latency, fill outcomes, error codes, heartbeat misses. Logs structured with allow-listed fields only | |
| NFR-10 Compatibility | Free Bitwarden accounts (including TOTP via `bw get item`, G-03); EU cloud; self-hosted; Windows/macOS/Linux x86_64 UserClient (Linux ARM64 requires building `aac` from source per upstream #165, G-04); no paid plan requirement imposed by Grok Bot [A-9] | |
| NFR-11 Versioning | Pin Agent Access protocol version `v0`; handshake and message-type allow-list; unknown message types dropped and counted | |
| NFR-12 Data residency | Connection data stored in the user's Grok Bot region; relay URL region selectable (FR-22) | |
| NFR-13 Accessibility/i18n | Cards localized to user language like 1Password cards; goal/reason strings written by the agent in the user's language | |
| NFR-14 Backward compatibility | No change in behaviour for 1Password or Vault flows; schema changes additive | |

## 4.3 Security requirements (SEC)

| ID | Requirement |
|----|-------------|
| SEC-1 | No credential material (username, password, TOTP value, notes, item id, item title) appears in any tool result, chat card, memory, transcript, log, metric, trace, crash dump, or analytics event visible to or retrievable by the agent or model provider. |
| SEC-2 | Each credential release requires a fresh explicit human approval in the Bitwarden UserClient (protocol is JIT per request [V]). Grok Bot MUST NOT auto-approve and MUST NOT cache credentials beyond FR-9 TTL. |
| SEC-3 | The Fill Executor runs in an isolated trust domain that the agent's Shell/file tools cannot read (process memory, env vars, files, `/proc`, `ptrace`) AND the box browser's CDP control plane MUST NOT be reachable from the agent's Shell network namespace or filesystem (A-1, G-09). Verified by tests T-SEC-05 and T-SEC-05b. |
| SEC-4 | Long-term secrets (identity private key seed, PSK, persisted Noise state) are stored encrypted with a KMS-managed key, per connection, and are never returned to any API consumed by the agent. Pairing token is write-only in the UI. |
| SEC-5 | The pairing token and PSK are accepted only via the card's secure field; if the agent or user sends a token in chat, the system MUST redact it from the transcript and reject the token (treat as burned, ask to generate a new one). Detection patterns (G-07): PSK token `\b[0-9a-fA-F]{64}_[0-9a-fA-F]{64}\b` (129 chars), Rendezvous code `\b[A-Z0-9]{3}-[A-Z0-9]{3}-[A-Z0-9]{3}\b` (when connect card active), and `BW_SESSION` 88-char Base64 heuristic. |
| SEC-6 | Host binding: exact origin match, https only, top-frame login form only, no fill into cross-origin iframes, no fill if the page URL changed between grant and fill to a different origin, no fill on `data:`/`file:`/`about:` or IP-literal hosts unless explicitly allow-listed. |
| SEC-7 | The credential returned by the UserClient MUST have its `uri`/`domain` checked against the requested origin using eTLD+1 registrable-domain comparison; if both `uri` and `domain` are absent or mismatched => discard, `HOST_MISMATCH` (G-08). (Note G-02: `aac` v0.11.0 `bitwarden.rs` returns only `uris[0]`, so multi-URI items with different registrable domains are unsupported until upstream returns the matched URI.) |
| SEC-8 | Fill is performed by synthesizing input in the page via a Grok Bot-controlled CDP/content script, never by exposing a DOM accessor to the agent; the agent's screenshots/DOM snapshots taken during the fill window MUST have password and username fields masked. Note (G-10): destination websites may echo the username after submission; Grok Bot itself MUST still never emit `username` in any tool result, log, DB, card, or audit record (SEC-1). |
| SEC-9 | All executor <-> backend messages are authenticated and encrypted in transit; credentials never cross a process boundary other than executor <-> browser. |
| SEC-10 | Disconnect/revoke zeroizes in-memory grants and deletes keys; subsequent `credential-response` for old sessions is dropped. |
| SEC-11 | Rate limiting and anomaly detection: > N denied requests in 10 min pauses new requests for the connection and notifies the user. |
| SEC-12 | Tool results scrubbed by an output filter that rejects (fails closed) any result containing the canary patterns or the credential values currently held in the executor for that user (defence in depth). |
| SEC-13 | Prompt-injection resilience: content from web pages MUST NOT be able to cause `RequestBitwardenLogins` for a different site than the page the agent is on; the tool MUST verify `website` host equals the active tab host (or a host the agent has navigated to in this task) — otherwise `HOST_MISMATCH`. |
| SEC-14 | All purpose/goal/reason strings shown to the user are rendered as plain text (no markup/links) and length-limited. |
| SEC-15 | Dependency security: Agent Access SDK pinned by commit/hash, reviewed, built reproducibly; report vulnerabilities per SECURITY.md [V]. |
