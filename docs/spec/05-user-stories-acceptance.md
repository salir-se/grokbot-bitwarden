# 5. User stories and acceptance criteria

Format: Given / When / Then. IDs `US-n` and `AC-n.m`. Phase in brackets. "Fixture" names are defined in `09-test-plan.md`.

### Track 2 companion connection clarification (2026-12-02)

- Given the configured MCP Worker entry, when the local Cloudflare runtime starts, then `/health`, MCP initialization, tool discovery, and a synthetic companion tool call succeed without invalid service-export errors.
- Given a hosted endpoint or a developer's HTTPS tunnel, when the user adds its full `/mcp` URL as a Grok Bot custom connector, then in-app tool discovery and invocation are the required connection evidence; a health check alone is insufficient. **In-app validation remains pending.**
- Given only the companion connector, when the user reads setup instructions, then they are told that no archive upload, native Bitwarden Settings entry, secure pairing card, or native browser autofill is supplied by this connection. The current unauthenticated endpoint accepts only synthetic non-secret demonstrations.
- Given either pairing guidance or a caller-supplied connection state, when the companion returns its result, then it marks the response as guidance only, native autofill unavailable, and any supplied state as unverified rather than reporting a live vault connection.
- Given a public MCP request, when its streamed body crosses 65,536 UTF-8 bytes, then the Worker cancels reading and returns a fixed HTTP 413 error without echoing any request field, even when Content-Length is absent or understated. A valid request exactly at the limit succeeds, including a multibyte character split across chunks; an unreadable or invalid UTF-8 body receives a fixed HTTP 400 error.

Decision status: **DRAFT v4 — proposed acceptance specification.** Target scenarios remain verification obligations; local executable qualification and its limits are recorded in US-20, section 13.7 and the handoff. Production scenarios assume the SEC-2 approval-profile gate has been satisfied; stock `aac` tests use sample credentials and establish compatibility limitations only. Native scenarios use the [receiver-owned credential and opaque-controller profile](13-extension-autofill-profile.md); the local sealed implementation covers only the bounded surfaces recorded in section 13.7, with production/fill gates still open.

### Relay lifecycle regression acceptance

- Given verification or registration is pending, When the socket closes or its original authentication deadline expires, Then late completions cannot reopen it or retain a fingerprint reservation.
- Given IP admission fails after a socket is accepted, When the upgrade finishes, Then the socket is closed and the caller receives a fixed unavailable response.
- Given a coordinator call is stalled, When more than 16 client messages are pending on one connection, Then the relay closes that connection before retaining another frame; internal delivery remains reentrant.

## US-1 Connect Bitwarden [M]
As an owner, I want to connect Bitwarden once so agents can sign in with my approval.
- AC-1.1 Given Bitwarden is not connected and the user said they use Bitwarden, When the agent calls `RequestBitwardenConnect`, Then a Connect card is shown, the tool returns `{ok:true,status:"card_shown"}` and the turn is NOT ended.
- AC-1.2 Given the card is shown and the managed relay has a fresh authenticated online presence result, When the user starts the UserClient, pastes the PSK token in the secure field and submits, Then the Noise handshake completes, connection state becomes `connected`, the agent is auto-resumed, and status reports `user_client_online:true`. With a healthy stock relay without presence, pairing still succeeds and status reports `user_client_online:null`; no synchronous presence call is required.
- AC-1.3 Given a connection already exists in state `connected`, When `RequestBitwardenConnect` is called, Then no card is shown and result is `{ok:true,status:"already_connected"}`.
- AC-1.4 Given the token is invalid/expired, When submitted, Then card shows an error, state returns to `unconnected`, audit has `connect_failed` with code `PAIRING_FAILED`, and no key material remains.
- AC-1.5 Given the user pasted the token in chat, Then the message is redacted from transcript, `connect` is not attempted with it, and the agent tells the user to generate a new token and use the card.
- AC-1.6 Given `declined` preference true, When connect succeeds, Then `declined` becomes false.

- AC-1.7 Given invalid-token pairing left an `unconnected` metadata row, When the owner retries with a new valid token, Then the same owner-bound row is reused with fresh keys/generation, no uniqueness error occurs, and late responses from the abandoned attempt cannot complete pairing.

## US-2 Status check [M]
As an agent, I need routing guidance at a sign-in page.
- AC-2.1 Given bitwarden connected & online, 1Password not connected, When `GetCredentialProviderStatus` is called, Then `route` = `use_provider:bitwarden`.
- AC-2.2 Given both connected and preferred_provider=bitwarden, Then route = `use_provider:bitwarden`; if preferred is null, Then route = `use_provider:onepassword` (existing behaviour wins).
- AC-2.3 Given bitwarden connected but UserClient offline, Then bitwarden state `degraded`, guidance `wait_user_client`, route falls to `secure_form` unless 1Password usable.
- AC-2.4 Given nothing connected and no preference, When status is requested, Then route=`offer_connect:bitwarden` only if the user previously stated they use Bitwarden and did not decline; otherwise route=`secure_form` (there is no separate `offer` field).
- AC-2.5 The result never contains usernames, titles, sites, fingerprints, tokens (schema test + canary).
- AC-2.6 Latency p95 <= 300 ms with 1000 concurrent calls.

## US-3 Request logins [M]
- AC-3.1 Given connected+online and the sign-in page open at `https://accounts.example.com/login`, When `RequestBitwardenLogins{goal, logins:[{website:"https://accounts.example.com", reason}]}` is called, Then result is `status:"pending_approval"` with one `entry_id` `bwg_*` in state `pending`, and one `credential-request` with `query.domain="accounts.example.com"` is sent.
- AC-3.2 Given 6 logins, Then `INVALID_ARGUMENT` (max 5) and nothing is sent.
- AC-3.3 Given a `website` that is not https, Then `INSECURE_ORIGIN`.
- AC-3.4 Given the active tab host differs from `website` host and was not navigated to in this task, Then `HOST_MISMATCH` (SEC-13).
- AC-3.5 Given the Fake UserClient explicitly returns ambiguity, Then grant state `ambiguous`, code `CREDENTIAL_AMBIGUOUS`, and the agent may retry with keywords producing a `search` query. Given stock `aac v0.11.0` returns not-found for multiple matches, Then expose `CREDENTIAL_NOT_FOUND`; the adapter SHALL NOT claim it recovered ambiguity from a collapsed error (G-02).
- AC-3.6 Given 3 pending requests exist, Then new request returns `RATE_LIMITED` with `retry_after_s`.

## US-4 Approve / deny in Bitwarden [M]
- AC-4.1 Given a pending request, When the user approves in a validated UserClient profile, Then within NFR-1 the grant becomes `granted`, the receiver holds the credential in transient memory and the controller receives only its correlated opaque grant/expiry, and its metadata-only approval notification is queued immediately without waiting for other grants; fields follow §6.4 and include no credential values.
- AC-4.2 When the user denies, Then grant `denied`, code `APPROVAL_DENIED`; the agent MUST NOT re-request the same site in the same task without the user asking; audit records `denied`.
- AC-4.3 When no response in 180 s, Then `timed_out`, code `APPROVAL_TIMEOUT`, request abandoned (new `requestId` needed to retry [V protocol 5.3]).
- AC-4.4 Given a batch of 3 where user approves 2 and denies 1, Then each decision emits its own notification and the approved grants can be filled while others remain pending; a batch summary is optional and cannot delay individual notifications.
- AC-4.5 Given the item is not found, Then `CREDENTIAL_NOT_FOUND`.
- AC-4.6 Given a UserClient explicitly reports locked, Then `USER_CLIENT_LOCKED` and the agent advises the user to unlock or falls back. Given stock `aac v0.11.0` has a cached invalid session and reports not-found, Then `CREDENTIAL_NOT_FOUND`; do not promise an unlock prompt or infer vault state (G-02).
- AC-4.7 Given an approval timeout of 600 s, When one grant is approved at time 0 and another remains pending, Then the first grant's notification is delivered independently; at its 300 s TTL it expires even though the batch is unfinished, and any delayed notification reports the current expired revision.
- AC-4.8 Given a notification is delivered twice or an older revision arrives after expiry, When the runtime processes it, Then one logical update is applied and an expired/revoked grant is not presented as usable.

## US-5 Fill and submit [M]
- AC-5.1 Given grant `granted`, active tab origin == grant origin, form present, When `FillCredential{entry_id, site}`, Then the form is filled and submitted, result `{ok:true,submitted:true,fields_filled:["username","password"]}` and the result contains no values.
- AC-5.2 Given the page requires username first then password (two-step), When canonical `mode:"login"` privately selects and acknowledges the clean username stage before the password stage, Then each stage is a distinct single-dispatch receiver operation chained under the original absolute TTL; password completion consumes the grant. There are no public stage/completion flags, additional credential releases or approval reuse between stages.
- AC-5.3 Given active tab origin != grant origin, Then `HOST_MISMATCH`, nothing typed, grant unchanged.
- AC-5.4 Given page is a method picker ("Continue with Google"), Then `UNSUPPORTED_PAGE` with `next_action:"request_box_help"`.
- AC-5.5 Given no password field found within 5 s, Then `NO_LOGIN_FORM`.
- AC-5.6 Given submission is known not to have been attempted or accepted, When a fill ends with `submitted:false`, Then inserted credential values are cleared before agent inspection resumes, fields_filled names may be listed, and masking still applies to retained values. If an attempted submit has an uncertain outcome, Then return `SUBMISSION_UNKNOWN` and AC-5.10 applies.
- AC-5.7 Given the sign-in is accepted by the site, the tool still reports only `submitted:true` (not signed-in); agent verifies by page state.
- AC-5.8 After password/login completion, `submit:false`, or unsafe partial input, the receiver discards its owned credential buffer and entry_id becomes `consumed`; a second fill returns `GRANT_GONE`. A possible submission with a lost receipt remains `SUBMISSION_UNKNOWN`. This does not claim process-wide heap erasure.
- AC-5.9 Given two simultaneous fills reference one grant or browser target, When the first acquires the operation lock, Then the second returns `FILL_IN_PROGRESS` and only one input/submit sequence occurs; disconnect or expiry during the first prevents subsequent input.
- AC-5.10 Given the submit action was dispatched and its acknowledgment is lost, When the call times out or the controller/receiver fails, Then the grant is consumed and the result/reconciled notification is `SUBMISSION_UNKNOWN`; an owner-authorized repeat call returns the same error with `next_action:ask_user`, not `GRANT_GONE` or a re-request instruction. No automatic submission retry occurs.
- AC-5.11 Given the page changes document, frame or focused input after validation, When typing would begin, Then the old operation is fenced off and no credential is inserted into the replacement target.
- AC-5.12 Given an owner-scoped durable `SUBMISSION_UNKNOWN` result and a missing, wrong-build or restarted receiver, When the owner-authorized call is repeated, Then the Tool Service returns the stored `SUBMISSION_UNKNOWN` with `next_action:ask_user` before receiver capability/epoch/expiry checks, performs no receiver operation, and does not recommend Secure Form or another credential request. A foreign caller still receives `GRANT_GONE` without learning that result.

## US-6 Grant expiry [M]
- AC-6.1 Given a grant older than TTL, Then `GRANT_EXPIRED`; credential already zeroized (verified by memory-scan test); agent calls `RequestBitwardenLogins` again.
- AC-6.2 Given receiver or controller restarted between grant and fill without unresolved submission intent, Then `GRANT_GONE`; unresolved submission intent instead follows AC-5.10.
- AC-6.3 Given the conversation ended, Then all its grants are zeroized within 60 s.
- AC-6.4 Given pending and granted metadata existed before a receiver/controller restart, When reconciliation runs, Then pending requests become unavailable and lost granted credentials return `GRANT_GONE` unless unresolved submission intent requires `SUBMISSION_UNKNOWN`; notifications reflect current state, old receiver epochs are fenced and no request is resent.

## US-7 Disconnect / revoke [M]
- AC-7.1 Given connected with cleanup acknowledgments available, When the user clicks Disconnect in Settings, Then new work is fenced immediately and within 5 s state becomes `disconnected`, keys are deleted, receiver grants zeroized, audit records `disconnected` and status shows `not_connected`; missing acknowledgment follows AC-7.5.
- AC-7.2 Given the user stops/revokes in Bitwarden (UserClient removes pairing), When the next request fails authentication 3 times, Then state `revoked`, status guidance `reconnect`, user notified once.
- AC-7.3 Given revoked, When `RequestBitwardenLogins` is called, Then `CONNECTION_REVOKED`.
- AC-7.4 Disconnect never requires an agent tool; agents asked to disconnect reply with the settings path (mirrors 1Password).

- AC-7.5 Given the receiver/controller is unreachable during Disconnect, When 5 s elapse without verified cleanup, Then requests/fills remain fenced, Settings reports cleanup pending, the missed deadline raises an alert, and no success/verified-erasure result is returned. The operation completes only after acknowledged cleanup; restored records cannot clear the fence implicitly.

## US-8 Sign-up with generated password saved to Bitwarden [P2]
- AC-8.1 Given connected, D-3 available and a versioned create protocol is approved, When `RequestBitwardenSaveLogin{site, username_ref, password_rules, collection_hint}` is called with an owner-bound Secure Form reference, Then the receiver resolves the username through reviewed receiver-only secure ingress and generates a password meeting rules, the UserClient asks the user to approve creating the item, and on confirmed creation a metadata event reports outcome `created` with the grant in state `granted`; tool input/output contains neither credential value.
- AC-8.2 Then `FillCredential{entry_id, mode:"fill_new_password"}` fills username + password (+ confirm-password field if present) and submits.
- AC-8.3 Given a generated password has never been submitted, When an authorized regeneration request is made, Then replacement requires the P2 protocol's approved vault-update behavior and a new human approval. Given any submission was attempted, including an uncertain result, Then refuse regeneration with `SIGNUP_ALREADY_COMPLETED` and ask the user to resolve the account state; page text alone cannot prove that no account exists. This code means regeneration is no longer safe, not proof of completed registration.
- AC-8.4 Given D-3 unavailable, Then `FEATURE_UNAVAILABLE` and `next_action:"use_vault_save_login"`.
- AC-8.5 Given the user denies the save, nothing is created and no password is typed.

## US-9 TOTP fill [P2]
- AC-9.1 Given a granted credential with `totp` (pre-computed 6–8 digit code, `otpauth://` URI, or bare Base32 secret — G-03) and a page asking for a code, When `FillCredential{mode:"totp_only"}`, Then the current code is typed and submitted; result has no code.
- AC-9.2 Given no TOTP on the item or an unrecognized `totp` string format, Then fail closed with `TOTP_UNAVAILABLE` (never type raw seed strings into the form).
- AC-9.3 Given an `otpauth://` URI or bare Base32 secret, Then the receiver computes the code locally using RFC 6238 (defaulting to SHA-1, 6 digits, 30 s step for bare Base32); if less than 3 s remain in the window it waits for the next window.

## US-10 Self-hosted / EU server [M]
- AC-10.1 Given the user's Bitwarden client is configured for a self-hosted or EU server, When pairing and approving, Then behaviour is identical; Grok Bot stores no vault server URL (field `server_env` null).
- AC-10.2 Given a custom relay URL is configured (`relay_url`), Then the receiver connects to it using TLS (`wss://`) only.
- AC-10.3 Given the relay is unreachable, Then state `degraded`, error `RELAY_UNAVAILABLE`, and automatic reconnect with backoff.

## US-11 Multiple accounts [P2]
- AC-11.1 Given two connections ("Personal", "Salir bot"), When `RequestBitwardenLogins` omits `connection_id`, Then `CONNECTION_AMBIGUOUS` with labels.
- AC-11.2 Given `connection_id` is given, Then the request goes only to that connection.
- AC-11.3 Disconnecting one leaves the other intact.

## US-12 Routine / headless run [M]
- AC-12.1 Given a scheduled routine needs a login and no human is available, When `RequestBitwardenLogins` is called, Then after NFR-4 timeout the result is `APPROVAL_TIMEOUT` and the routine's fallback path (message the user / skip) runs; no credential was released.
- AC-12.2 Given UserClient offline at call time (when relay presence extension is active per G-01), Then immediate `USER_CLIENT_OFFLINE` (no wait) with `retryable:true`; on stock Protocol v0 relay without presence, degrades to `APPROVAL_TIMEOUT` with guidance to check UserClient.
- AC-12.3 Given a routine ran yesterday with an approval, Then today it requires a new approval (no cross-run grant reuse).
- AC-12.4 Status for routines says whether a human-approval path exists; the routine author is warned at creation if it depends on Bitwarden (provider requires attendance).

## US-13 Preference [M]
- AC-13.1 When user says "I don't use Bitwarden", agent calls `SetBitwardenPreference{declined:true}`; status then has guidance `do_not_offer`.
- AC-13.2 Setting is per user across devices.
- AC-13.3 Given both providers are usable, When the owner selects Bitwarden in Settings, Then exactly one per-user preference is stored and status routes to Bitwarden; clearing the choice restores the existing 1Password tie-breaker. Another user's preference and an agent's tool parameters cannot alter the choice.
- AC-13.4 Given the provisional SEC-11 policy fixture, When five distinct denials occur in a sliding 600 s window, Then new requests return `RATE_LIMITED` with remaining `retry_after_s` for a 600 s pause and the owner is notified once. Duplicate events do not increment the count; timeout/not-found/locked errors do not count. At expiry or an authenticated owner Resume, the pause and count clear; an agent cannot resume it.

## US-14 Audit [M]
- AC-14.1 After a full flow (connect, request, approve, fill, disconnect) the audit log contains exactly the events in `07-architecture.md` 7.6 with no secret fields.
- AC-14.2 The user can view the log in Settings; entries older than 90 days are deleted.

## US-15 Security regression [M]
- AC-15.1 The canary test (T-SEC-01) shows zero occurrences of canary secrets in agent-visible channels across all flows, including failure and crash paths.
- AC-15.2 Agent attempts to read controller/receiver memory, browser profile or privileged channel via Shell fail (T-SEC-05).
- AC-15.3 A malicious page that instructs the agent to request a login for another domain is blocked (T-SEC-06).
- AC-15.4 Given a grant owned by another user, conversation or agent, When fill, repick or cancel references its ID, Then `GRANT_GONE` and no request/input/state change or foreign metadata occurs; an inaccessible connection returns `NOT_CONNECTED`.
- AC-15.5 Given a credential remains in an input after `submit:false`, failed submission or a fill exception, When screenshots, DOM or accessibility snapshots are requested before/during/after fill, Then values are redacted; if cleanup fails, document inspection remains withheld until the affected document is discarded.
- AC-15.6 Given a password-like text/search input, textarea, hidden/disabled field or GET-method credential form, When fill is requested, Then `UNSUPPORTED_PAGE` and no credential is typed or sent. A cross-origin form destination returns `HOST_MISMATCH`; a non-HTTPS destination returns `INSECURE_ORIGIN`, also before input. A same-origin HTTPS POST is not rejected merely because its body uses ordinary form encoding.
- AC-15.7 Given a stock or unknown UserClient profile with timed auto-approval available, When native real-vault activation is evaluated, Then activation remains disabled; a request reaching the unsupported profile returns `APPROVAL_POLICY_UNVERIFIED`. A fake client returning `approved:true` does not prove a fresh human action.
- AC-15.8 Given output text contains a canary credential value, When the receiver serializes metadata, Then it rejects the output locally with fixed error text; controller/backend traffic contains neither the value nor a credential dictionary, and backend allow-list validation rejects an injected extra field.
- AC-15.9 Given a denial for an origin in the current task, When an agent or page requests it again without fresh direct user authorization, Then no new protocol request is sent; trusted direct user authorization permits a new request ID and approval flow.

## US-16 Find Bitwarden login by name and use it on a web page [P2] (ADR-014)
As a Grok Bot user, I want to ask Grok Bot to find a matching login in my Bitwarden vault by name or site and use it on a specific web page, so that Grok Bot can locate the right credential without ever reading or accessing the secret until I explicitly approve the release.

- AC-16.1 Given a connection with default settings (`allow_item_name_discovery: false`), When the agent calls `SearchBitwardenItems`, Then the Tool Service returns `FEATURE_DISABLED` without querying the UserClient.
- AC-16.2 Given `allow_item_name_discovery: true` on a connection paired with a UserClient that supports `credential-discover`, When the agent calls `SearchBitwardenItems{query:"acme"}`, Then the response contains at most 10 items, each strictly shaped as `{ item_ref: "bwi_<ULID>", name, hosts[] }` with zero usernames, passwords, TOTP, notes, URI paths/queries, or raw Bitwarden `credentialId` (verified by T-SEC-01 canary test).
- AC-16.3 Given `allow_item_name_discovery: true` on a stock Protocol v0 UserClient (`aac listen` v0.11.0 without `credential-discover`), When the agent calls `SearchBitwardenItems`, Then the Tool Service returns `FEATURE_UNAVAILABLE` and the agent falls back to `RequestBitwardenLogins` using `website` and `keywords`.
- AC-16.4 Given an `item_ref` returned by `SearchBitwardenItems`, When the agent navigates to the target web page and calls `RequestBitwardenLogins` with `{ website, reason, item_ref }`, Then the receiver resolves `item_ref` internally to the target item, requests fresh explicit human approval in Bitwarden (`SEC-2`), and upon approval issues a workflow-bound Grant (`bwg_<ULID>`, default 300 s, maximum 900 s original absolute TTL); `FillCredential` clears DOM residue after each step and discards the receiver item on completion or expiry.
- AC-16.5 Given an `item_ref` from another user, conversation, or agent, or an expired `item_ref` (`> 300 s`), When passed to `RequestBitwardenLogins`, Then the Tool Service rejects the item without leaking existence or metadata; and if `website` fails `SEC-6`/`SEC-7` origin validation, the receiver discards the credential with `HOST_MISMATCH` even when `item_ref` matched.

## US-17 Local authenticated relay [M / PR-04]
- AC-17.1 Given two synthetic Ed25519 peers using the unchanged `/ws` URL, When each signs its own relay challenge and sends an opaque message, Then the recipient receives the exact payload and verified sender fingerprint across the real Worker and fingerprint coordinators; a supplied source field does not override authentication.
- AC-17.2 Given a decoded payload of 65,535 bytes, When it is carried in the larger upstream JSON envelope, Then it is forwarded intact; malformed byte values, oversized payloads, oversized envelopes and pre-authentication sends close the session without reflecting input into diagnostics.
- AC-17.3 Given five live authenticated sockets for one fingerprint, When a sixth authenticates, Then it is closed; after a prior socket closes, a replacement can register. The independent IP admission actor counts unverified sockets toward the twenty/IP cap.
- AC-17.4 Given saved socket attachments and coordinator budgets, When gateway/coordinator instances are reconstructed, Then authentication and rate usage remain enforced. This scenario verifies state restoration; deployed host eviction requires a separate run before any production hibernation claim.
- AC-17.5 Given a timed-out challenge, replayed proof or unauthenticated Send, When its gateway handles the event/alarm, Then it closes without creating a verified fingerprint registration. Alarm diagnostics contain only the stable event name and active-socket count.
- AC-17.6 Given one temporarily unreachable fan-out target, When another healthy socket shares the destination fingerprint, Then the healthy socket still receives the payload and uncertain reachability does not free an active slot. Confirmed dead sockets are removed, including failed socket sends and abnormal closes.
- AC-17.7 Given default or production relay configuration, When a WebSocket upgrade is requested, Then the router returns 503; explicit local configuration enables synthetic relay testing only. Public requests cannot reach internal admission, registration or delivery routes.

## US-18 Extension-owned approved-item autofill [M; TOTP/create/discovery remain P2]
As an owner, I want my approved Bitwarden login filled by a restricted browser receiver while the agent and host controller receive only bounded metadata.

These scenarios implement [the proposed extension profile](13-extension-autofill-profile.md#134-requirements-and-acceptance-mapping). They are planned acceptance obligations, not executed results; US-17 covers the merged relay slice.

- AC-18.1 Given a missing, wrong-build, incompatible or failed-initialization receiver, When a new credential request or live fill dispatch is attempted, Then `FEATURE_UNAVAILABLE` is returned before credential release/input, and no raw-CDP, CLI-output or full-vault extension fallback starts. A repeated call for durable submission uncertainty follows AC-5.12 before this capability gate.
- AC-18.2 Given two agents of one owner with distinct authenticated conversation/browser contexts and a reviewed multiplexing capability, When they request through the user's single connection, Then one authoritative user/connection transport/key epoch serves independent isolated receiver subcontexts and grants with no copied Noise state or implicit ownership transfer. Each request/fill checks its full owner tuple and subcontext; model-chosen contexts, substituted artifacts and stale epochs fail closed. Actual managed-browser multiplexing, key bootstrap and private-channel/tab/observation isolation require recorded evidence; absence returns `FEATURE_UNAVAILABLE`, not a per-bot connection or silently serialized MVP.
- AC-18.3 Given one synthetic item freshly approved in the UserClient, When the receiver decrypts it, Then only the receiver/browser fill boundary holds values; controller, backend, relay, tool and model captures contain only allowed opaque grant, absolute expiry and outcome metadata.
- AC-18.4 Given a timed-cache, standing, replayed or wrong-request approval, When release authorization is evaluated, Then the profile refuses it with `APPROVAL_POLICY_UNVERIFIED`; each new release or routine requires a new human decision.
- AC-18.5 Given duplicate, reordered, foreign or obsolete-epoch decisions, When status/notifications are processed, Then only matching full owner tuple/subcontext/request/entry/transport-epoch/current revisions change state; final states stop automatic polling/re-requesting, and denial still requires fresh direct owner authorization before retry.
- AC-18.6 Given concurrent screenshots, DOM/accessibility snapshots, event listeners, Shell/profile access or CDP attachment attempts, When fill starts, Then the broker excludes those observations before receiver input and retains exclusion until cleanup is verified.
- AC-18.7 Given a live grant and original absolute expiry, When each receiver input/submit is attempted, Then session epoch, real Chrome tab ID, document generation, frame, exact HTTPS origin, safe fields and form destination are revalidated. Only a privately chained clean acknowledged username stage retains the released item for the same login workflow under that deadline; navigation, focus, revoke and expiry races cannot redirect input.
- AC-18.8 Given a unique fill operation, When dispatch is attempted, Then durable intent precedes dispatch and receiver replay returns its recorded bounded outcome or an unavailable result without repeated input/submit. If submission may have occurred and acknowledgment is lost, Then the grant is consumed with `SUBMISSION_UNKNOWN`/`ask_user`, including after restart; no automatic retry occurs.
- AC-18.9 Given `submit:false`, rejected/SPA submission, hidden residual fields, cleanup failure or worker loss, When the operation ends, Then inspection resumes only after inserted values are confirmed cleared; unavailable cleanup receipts keep observations blocked and teardown causes browser quarantine/discard rather than model control.
- AC-18.10 Given two live receiver subcontexts, When one completes, expires, is cancelled, ends its conversation or loses only its operation context/browser, Then only its items/references/request IDs are invalidated and the other subcontext's grants, transport ownership and observation fences remain independent. When whole-connection disconnect/revoke or authoritative receiver transport/controller restart occurs, Then every subcontext in that epoch is fenced before further work. No plaintext is restored from storage; remote cleanup uncertainty retains only minimal encrypted recovery material and never reports verified erasure.
- AC-18.11 Given a receiver receipt reporting submission, When the Tool Service returns the result, Then only allow-listed outcomes are returned and neither receipt nor `submitted:true` claims sign-in; a subsequent site-specific check verifies authentication after cleanup.
- AC-18.12 Given metadata discovery enabled under its existing P2 capability, When an item is found/selected, Then raw mappings remain receiver-only, existing opt-in/10-item/30-query-hour/300-second ownership rules apply, and selection bypasses neither fresh approval nor origin checks.


## PR-08a qualification evidence for US-18

The local proof implements a bounded portion of AC-18.1/2/3/5/10: browser-safe codec execution, explicit unsupported capabilities, strict opaque commands, per-grant context checks, transient sample-item receipt and forced authoritative worker restart. It also distinguishes a real numeric Chrome tab ID from its CDP target string. It does **not** close production capability/approval/bootstrap gates or AC-18.6..9/11's actual fill, observation exclusion, durable submission and cleanup requirements. Its synthetic grant state is not evidence of a human decision. Required automated local outcome: two encrypted sample requests across actual MV3 stop/start, old epoch/handle rejected, separate contexts isolated, and zero canary credential values in controller receipts. Tests require Chromium and fail rather than silently skip when it is missing.

## US-19 Managed presence and bounded retention [M]

- AC-19.1 Given no Cloudflare-verified client certificate, an unknown certificate/controller, invalid signature or an owner outside the configured allowlist, When controller registration is attempted, Then no binding is installed and no peer existence is disclosed; caller-supplied certificate headers do not establish mTLS.
- AC-19.2 Given a valid controller command, When it registers its receiver/peer/connection/epoch, Then registration requires that exact receiver's completed Ed25519 authentication and `SHA256(AuthChallenge)` relay-session binding; a socket alone or a different session hash is insufficient.
- AC-19.3 Given registered receiver authority, When its canonical `PeerStatus` query names the paired peer, Then the reply preserves profile/request ID/fingerprint and reports `online:true` if any verified gateway is live, `online:false` only for confirmed absence, and no response for unknown reachability. An unregistered peer query closes with fixed policy code 1008 without querying that peer.
- AC-19.4 Given a stalled gateway or authority RPC, When presence or session proof is checked, Then at most five gateway probes run concurrently with a two-second overall probe deadline and each complete receiver query has a four-second server deadline inside the five-second client deadline. A healthy gateway may establish presence immediately; uncertainty cannot block subsequent receiver traffic, and late positive/denied results cannot send a reply or close the socket.
- AC-19.5 Given a 90-second binding lease, When it expires, is revoked, or its whole-connection epoch is explicitly replaced, Then old receiver sessions cannot query. Revocation generation survives lease expiry/reconstruction; renewal preserves generation/epoch/session, rotation requires a higher generation and fresh epoch/authenticated relay session, and no operation subcontext implicitly rotates the connection.
- AC-19.6 Given repeated control nonces, query IDs or exhausted budgets, When a command/query arrives, Then replay/budget limits are enforced across reconstruction: 60 registration/renewal commands/connection/60 seconds, existing IP/fingerprint message budgets, bounded 90-second query-ID history and an 8-KiB streamed control-body ceiling. A matching fresh monotonic revocation remains available at registration-budget exhaustion; ownership, generation and replay checks still apply and nonce storage remains bounded.
- AC-19.7 Given retained D1 metadata, When the actual daily scheduled handler runs, Then it deletes at most 50 selected rows per retained table in one native repository batch, preserves active grants/revocation evidence, cascades outbox cleanup for deleted grants, and writes only retention timestamp/counts to KV with a two-day TTL. Storage/cache failures expose fixed metadata errors, invalidate stale job health where possible, and never leak SQL or bindings. Repeated ticks safely continue remaining batches; this does not implement a 45-second presence cache.
- AC-19.8 Given production defaults or missing provisioning/activation evidence, When native use is attempted, Then WebSocket upgrades remain disabled and empty controller trust configuration grants no authority. Local synthetic tests are explicitly distinguished from real Cloudflare mTLS deployment and real-vault approval evidence.

## Operator acceptance: verified Worker promotion

- Given the default dry-run, When verification executes, Then no deployment environment, reviewer approval, environment resource variables or Cloudflare token is needed; synthetic IDs do not claim real provisioning.
- Given reviewed Worker sources, When a dry-run build completes, Then a manifest binds the exact source SHA, two fixed standalone bundles, sizes and SHA-256 digests without deployment credentials.
- Given tampered, foreign-SHA, extra-file, symlink, escaped-path, duplicate or wrong-size artifacts, When the actual workflow verifier runs, Then it rejects before generating usable promotion configs or receiving a deployment token.
- Given a real publication request, When main/caller SHA/digest, environment IDs or required-reviewer/self-review protection do not match, Then publication fails closed.
- Given a verified artifact, When the fresh job publishes, Then it runs no repository install/test/build or artifact-supplied hook, uses pinned Wrangler with workflow-owned configs and `--no-bundle`, retains native activation OFF and performs no implicit remote SQL migration.
- Given merged managed presence and retention handlers, When trusted promotion configs are generated, Then all three DO classes/migrations, D1/KV and daily Cron are preserved; presence roots default deny and are accepted only from validated selected-environment variables. Incomplete/malformed roots, private-key fields, noncanonical/non-HTTPS audience and duplicate JSON keys are rejected; dry-run always emits no presence authority.
- Given a fresh runner with separate workspace and toolchain directories, When shared promotion setup runs, Then the actual toolchain directory contains the pinned Node/Wrangler configuration, installation and final commands use that directory, and trust is limited to the generated toolchain while project environment export remains disabled.

## Developer workflow — offline secret scanners

As a contributor, I want normal commits and pushes to reject accidental credentials before publication without transmitting or exposing candidates.

- Given a synthetic credential staged in Git, including a formatter-restaged file, When normal pre-commit runs, Then both real pinned scanners block it and output contains no candidate or candidate-bearing filename. Untracked content and unstaged working-tree bytes are excluded by the scanner.
- Given a credential in an outgoing intermediate commit, merge-only change or commit message, When pre-push runs with actual Git ref stdin, Then it blocks even if the current tree is clean; new branches scan all reachable history, while deleted refs add no content.
- Given unavailable tools, malformed reports, unknown remote ancestry or a scanner error, When a hook runs, Then it fails closed with fixed status/counts and no raw diagnostics.
- Given a published fixture allowance, When its rule, path or candidate value changes, Then the changed finding blocks. A staged symlink is scanned as target text without reading its external target. Private TMPDIR scratch state is cleaned after each run.

- Given malformed indexed source or credential-bearing unstaged diagnostics, When a hook check fails, Then both output streams stay private and later checks do not run. Native staged formatting preserves unstaged edits, respects configured ignores and temporary Git indexes, and never follows working-tree symlink targets.

Evidence is the installed-hook and real-scanner outcomes plus failure/allowance tests; see [scanner architecture and limitations](../adr/0019-offline-secret-scanners-in-git-hooks.md). These checks do not replace fresh human approval or runtime canary gates.

## Maintainer workflow — first-candidate proposals

As a maintainer, I want a reviewed draft candidate proposal before any public binary or extension publication.

- Given an empty manifest and no recorded release, When the actual pinned upstream strategy runs, Then it proposes `0.1.0-rc.1` as a draft; a recorded RC advances only its canonical positive counter for fixes, features and breaking inputs.
- Given a stable/different-window manifest, unsupported policy shape, human `Release-As` footer or applicable merged-PR override, When qualification runs, Then it blocks. The actual supported CLI SHALL prove that a workflow-owned frozen RC wins even if mutable metadata supplies a stable override after read-only validation.
- Given tampered/extra/symlink tool inputs, a stale main SHA, failed tool installation or CLI error, When a proposal is attempted, Then it fails with fixed diagnostics. Source checkout/tests and tool installation SHALL run without write identity; only the final tool-only step receives that identity.
- Given the current GitHub bot-PR restriction, When the write step reaches PR creation, Then the permission failure remains visible and no setting changes automatically. Given passing local qualification, Then no real GitHub write is inferred from synthetic SCM evidence.
- Given the proposal-only pipeline, When it succeeds, Then it creates/updates only a draft RC PR and no tag, GitHub Release or public asset. Publishing, stable graduation and native activation require their separate artifact/security approvals; only the qualified proposal command may run.

[The candidate runbook](../architecture/release-candidates.md) records the current restriction, exact tool qualification and remaining publication gates.

## Release acceptance — complete standalone artifact inventory

These are publication-readiness requirements; no binary publication job is implemented by this documentation change.

- Given a standalone Bun executable and a passing npm license report, When release readiness is reviewed, Then the npm result alone does not close licensing: the actual embedded runtime and architecture-specific artifact inventory must also be qualified.
- Given an incomplete notice/source/relink package, When a binary release is proposed, Then publication remains pending; the owner-selected qualification direction does not make an incomplete package ready for distribution.
- Given the browser receiver ZIP or a separately installed development tool, When inventories are prepared, Then their actual distributed contents are recorded separately rather than inheriting an executable's or development tool's license conclusion.
- Given the owner-selected narrow runtime exception, When a maintainer reviews its scope, Then it applies only to actual native components embedded by pinned Bun 1.4.5 in the standalone controller/Browser Host and authority executables, conditional on completed qualification; application/npm dependencies, receiver contents, unrelated runtimes and unreviewed upgrades are excluded.
- Given the current runtime proposal, When a maintainer reads its status, Then it identifies the exact verified inputs, outstanding evidence and recorded owner selection without altering accepted architecture records or the npm dependency allowlist, and does not treat the repository decision as a waiver of external marketplace terms.

Evidence and limits are recorded in the [standalone distribution report](../analysis/standalone-bun-runtime-distribution.md) and [proposed decision](../adr/0022-standalone-runtime-distribution-policy.md).

## US-20 Functional local receiver enrollment and opaque controller [M]

- AC-20.1 Given separately launched local authority and Browser Host roles, When management provisions random pairing material and enrolls the actual receiver recipient/artifact, Then ordinary controller commands cannot provision, enroll, change trust roots or receive plaintext keys; a controller-supplied recipient is refused.
- AC-20.2 Given a signed recipient-bound capsule, When any signature, owner, connection, epoch, nonce, recipient, generation, purpose, version or deadline changes, Then opening fails without readiness or fallback. A consumed or expired offer cannot mint another capsule.
- AC-20.3 Given an opened capsule, When the initial receiver-signed encrypted Noise checkpoint is committed, Then the authority atomically removes persisted PSK/cached capsule and returns a signed acknowledgment; readiness is false until acknowledgment. A lost acknowledgment retries that checkpoint exactly.
- AC-20.4 Given a live receiver, When controller or authority disappears, Then its monotonic live-use deadline fences it within at most five seconds of its last accepted lease. Replayed leases, expired-epoch renewal and wall-clock rollback cannot extend permission. Positive authority, receiver or metadata replies arriving after a local fence cannot bootstrap, renew, restore readiness or project a live grant; shutdown admits no new commands and shares one cleanup completion.
- AC-20.5 Given one user/connection and independently authorized conversation/agent/browser subcontexts, When requests are reserved, granted, denied, expired or cancelled, Then owner-bound state/outbox revisions remain independent; repeated pending requests reuse their handle and final decisions stop polling. A denied origin cannot be automatically re-requested; one direct owner authorization permits one fresh request only. Non-denial errors do not increment the five-denial pause policy. Context cancellation invalidates its reference and commits grant fences before remote teardown; possible submission remains terminal uncertainty. If receiver cleanup acknowledgment or local CAS is unavailable, the local profile reports cleanup uncertainty and fences the entire connection rather than preserving cancelled work. Confirmed cancellation remains confined to its context.
- AC-20.6 Given cancelled/terminal or evicted grant metadata, When intent/public handles are reused, Then the epoch refuses reuse. After management-approved new-epoch recovery of the same Noise keys, an actual delayed old encrypted approval cannot grant a new context even if the caller repeats its old intent.
- AC-20.7 Given a restored application database, When the independent authority is revoked or unavailable, Then no bootstrap, live grant or new request is authorized by the restored pointer. A GRANTED projection requires the independently tracked receiver approval, original expiry, entry/public-request/wire-request identity, connection and origin after all awaited reads; forged or extended mutable rows are fenced. The original deadline is rechecked immediately before projection, and expiry cannot erase durable possible-submission uncertainty. Epoch rotation fences old pending/granted work while preserving terminal `SUBMISSION_UNKNOWN` without replay. Owner-bound terminal outbox metadata remains deliverable after controller replacement or another context’s live-authority failure; orphaned live rows never become usable grants.
- AC-20.8 Given an unavailable remote cleanup path, When disconnect starts, Then durable local revocation precedes remote cleanup and the result preserves `cleanup_pending` without verified-erasure claims. Independent authority revoke stays available with corrupt source ciphertext or clock evidence.
- AC-20.9 Given actual standalone binaries executed from empty scratch without system Bun/source SQL, When the complete local Chromium/Worker journey runs, Then request/status/events/cancel/recovery/disconnect work and sample credentials/PSK/raw item IDs are absent from ordinary controller IPC, logs and application SQLite. Separate authority management/receiver memory are explicitly outside that ordinary interface capture.
- AC-20.10 Given production configuration or a fill request on the original non-fill PR-08 artifact, When that slice is invoked, Then production is refused and its fill remains `FEATURE_UNAVAILABLE`. A separately qualified local fill artifact belongs to PR-09; PR-08 success does not claim stock fresh approval, hosted Grok Bot installation, observation exclusion, sign-in or permission to distribute the compiled runtime.

## US-21 Local receiver login fill with safe operation recovery [M]

These are PR-09 acceptance obligations; implementation and combined qualification are tracked separately.

- AC-21.1 Given canonical `FillCredential` input, When the caller omits mode/submit, Then `login`/`true` apply, `site` remains required, unknown draft stage/completion flags are rejected and public success contains exactly `ok`, `submitted`, `fields_filled`. P2 modes remain unavailable.
- AC-21.2 Given a separately managed fresh local target, When it is first navigated, Then verified tab-scoped exact-origin network rules and additive CSP precede website scripts; actual Chrome tab/frame/document identity comes from the restricted extension sender. Existing/unfenced targets or reused fill profiles cannot be adopted. Unique visible same-origin child forms and bounded open Shadow DOM are supported with actual child/document identity; unsafe ancestors/overlap/focus, ambiguity, transformed frames and closed roots fail without input.
- AC-21.3 Given a bound approved grant, When each input/submit is attempted, Then the receiver rechecks the exact owner/context, wire request, original expiry, receiver epoch, signed independent permit, live lease, target, focus, form and destination. The host interface never receives credential values or performs raw typing. Given a page instruction requesting a different site, Then the fill-enabled request boundary refreshes its owned target and returns `HOST_MISMATCH` before any peer credential request or approval.
- AC-21.4 Given two fills or a fill and generic browser work, When they target the same managed browser, Then only one operation owns it and prior observation/input work is quiesced before credential effects. Other independently owned targets remain independent; long fill execution cannot block cancellation/revocation behind the controller serial queue.
- AC-21.5 Given actual native POST, same-origin AJAX or a delayed SPA form, When the released sample item is filled, Then real HTTPS request counters and bounded receiver metadata establish submission action. Serializing form data alone, a failed/ambiguous request or a mismatched document cannot produce `submitted:true`; no result claims signed in.
- AC-21.6 Given a username-first workflow, When its clean acknowledged stage progresses to the password form, Then only the exact chained receiver operation may continue on the retained fenced target with the same item/original expiry. Generic observations/input remain withheld and no new credential release occurs.
- AC-21.7 Given `submit:false`, partial failure, expiry or cancellation, When cleanup finishes, Then inserted DOM values/attributes are cleared or the document is confirmed destroyed. Possible submission with a missing receipt remains `SUBMISSION_UNKNOWN`; uncertain cleanup/destruction cannot reopen browser control.
- AC-21.8 Given a page that copies input into text/title/console, When input may have occurred, Then raw DOM/AX/screenshot/Runtime results remain withheld even after input fields are cleared. Final completion requires verified target discard; an intermediate username stage retains exclusion. Given a close acknowledgment with the tab still present, Then observations remain withheld while valid presence is checked for at most a provisional one second within the existing six-second request bound; only actual absence completes release, and uncertainty stays quarantined. No process-wide heap erasure or comprehensive page-memory redaction is claimed.
- AC-21.9 Given duplicate operations, lost receipts or receiver loss, When recovery runs, Then stored metadata is deduplicated and no input/submit is replayed. Restoring an actual application snapshot from before the operation cannot remove the independent witness: status/fill still report terminal uncertainty where submission was possible.
- AC-21.10 Given forged signatures, mismatched intents/fields, old epochs, extended expiry, cancelled contexts or changed documents, When a private permit/receipt is processed, Then no new input is authorized. Terminal witness and operation metadata remain recoverable, and abandoned old locks do not permanently block a fresh authorized epoch.
- AC-21.11 Given a fresh local fenced page, When it tries new dedicated/shared/service workers, popups or hostile submit/formdata/AJAX destinations, Then enforced browser policy blocks the tested escapes before input is permitted. Missing enforcement fails closed. This does not claim arbitrary non-HTTP transport or compromised-host containment.
- AC-21.12 Given actual compiled authority/controller/Browser Host processes, a real local Worker relay, genuine HTTPS and canary samples, When the complete native/AJAX/multi-step journey and failure cases run, Then ordinary IPC, logs and application files contain no sample credentials, notes, raw item IDs or pairing keys. Local proof does not qualify real Grok Bot registration, browser/Shell isolation, fresh UserClient approval or production activation.
