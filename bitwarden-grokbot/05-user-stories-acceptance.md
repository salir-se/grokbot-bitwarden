# 5. User stories and acceptance criteria

Format: Given / When / Then. IDs `US-n` and `AC-n.m`. Phase in brackets. "Fixture" names are defined in `09-test-plan.md`.

## US-1 Connect Bitwarden [M]
As an owner, I want to connect Bitwarden once so agents can sign in with my approval.
- AC-1.1 Given Bitwarden is not connected and the user said they use Bitwarden, When the agent calls `RequestBitwardenConnect`, Then a Connect card is shown, the tool returns `{ok:true,status:"card_shown"}` and the turn is NOT ended.
- AC-1.2 Given the card is shown, When the user starts the UserClient, pastes the PSK token in the secure field and submits, Then the Noise handshake completes, connection state becomes `connected`, the agent is auto-resumed, and `GetCredentialProviderStatus` reports bitwarden `connected` with `user_client_online:true`.
- AC-1.3 Given a connection already exists in state `connected`, When `RequestBitwardenConnect` is called, Then no card is shown and result is `{ok:true,status:"already_connected"}`.
- AC-1.4 Given the token is invalid/expired, When submitted, Then card shows an error, state returns to `unconnected`, audit has `connect_failed` with code `PAIRING_FAILED`, and no key material remains.
- AC-1.5 Given the user pasted the token in chat, Then the message is redacted from transcript, `connect` is not attempted with it, and the agent tells the user to generate a new token and use the card.
- AC-1.6 Given `declined` preference true, When connect succeeds, Then `declined` becomes false.

## US-2 Status check [M]
As an agent, I need routing guidance at a sign-in page.
- AC-2.1 Given bitwarden connected & online, 1Password not connected, When `GetCredentialProviderStatus` is called, Then `route` = `use_provider:bitwarden`.
- AC-2.2 Given both connected and preferred_provider=bitwarden, Then route = `use_provider:bitwarden`; if preferred is null, Then route = `use_provider:onepassword` (existing behaviour wins).
- AC-2.3 Given bitwarden connected but UserClient offline, Then bitwarden state `degraded`, guidance `wait_user_client`, route falls to `secure_form` unless 1Password usable.
- AC-2.4 Given nothing connected and no preference, Then route=`secure_form` and `offer` includes bitwarden only if user previously stated they use Bitwarden.
- AC-2.5 The result never contains usernames, titles, sites, fingerprints, tokens (schema test + canary).
- AC-2.6 Latency p95 <= 300 ms with 1000 concurrent calls.

## US-3 Request logins [M]
- AC-3.1 Given connected+online and the sign-in page open at `https://accounts.example.com/login`, When `RequestBitwardenLogins{goal, logins:[{website:"https://accounts.example.com", reason}]}` is called, Then result is `status:"pending_approval"` with one `entry_id` `bwg_*` in state `pending`, and one `credential-request` with `query.domain="accounts.example.com"` is sent.
- AC-3.2 Given 6 logins, Then `INVALID_ARGUMENT` (max 5) and nothing is sent.
- AC-3.3 Given a `website` that is not https, Then `INSECURE_ORIGIN`.
- AC-3.4 Given the active tab host differs from `website` host and was not navigated to in this task, Then `HOST_MISMATCH` (SEC-13).
- AC-3.5 Given keywords and the responder returns `ambiguous`, Then grant state `error`, code `CREDENTIAL_AMBIGUOUS`, and the agent may retry with keywords producing a `search` query.
- AC-3.6 Given 3 pending requests exist, Then new request returns `RATE_LIMITED` with `retry_after_s`.

## US-4 Approve / deny in Bitwarden [M]
- AC-4.1 Given a pending request, When the user approves in the UserClient, Then within NFR-1 the grant becomes `granted`, executor holds credential in memory, and the agent receives an approval note listing `entry_id` + `state:"granted"` only.
- AC-4.2 When the user denies, Then grant `denied`, code `APPROVAL_DENIED`; the agent MUST NOT re-request the same site in the same task without the user asking; audit records `denied`.
- AC-4.3 When no response in 180 s, Then `timed_out`, code `APPROVAL_TIMEOUT`, request abandoned (new `requestId` needed to retry [V protocol 5.3]).
- AC-4.4 Given a batch of 3 where user approves 2 and denies 1, Then note lists `granted, granted, denied` and 2 can be filled.
- AC-4.5 Given the item is not found, Then `CREDENTIAL_NOT_FOUND`.
- AC-4.6 Given UserClient vault locked, Then `USER_CLIENT_LOCKED` and the UserClient prompts the user to unlock (if it supports it); agent falls back.

## US-5 Fill and submit [M]
- AC-5.1 Given grant `granted`, active tab origin == grant origin, form present, When `FillCredential{entry_id, site}`, Then the form is filled and submitted, result `{ok:true,submitted:true,fields_filled:["username","password"]}` and the result contains no values.
- AC-5.2 Given the page requires username first then password (two-step), When `mode:"username_only"` then `mode:"password_only"`, Then each step fills and submits; the grant stays `granted` until TTL or `complete`.
- AC-5.3 Given active tab origin != grant origin, Then `HOST_MISMATCH`, nothing typed, grant unchanged.
- AC-5.4 Given page is a method picker ("Continue with Google"), Then `UNSUPPORTED_PAGE` with `next_action:"request_box_help"`.
- AC-5.5 Given no password field found within 5 s, Then `NO_LOGIN_FORM`.
- AC-5.6 Given submit button not found/click fails, Then `ok:true,submitted:false`, fields_filled listed, agent checks page.
- AC-5.7 Given the sign-in is accepted by the site, the tool still reports only `submitted:true` (not signed-in); agent verifies by page state.
- AC-5.8 After a successful submit with `complete:true` (default) the credential is zeroized and entry_id becomes `consumed`; a second fill returns `GRANT_GONE`.

## US-6 Grant expiry [M]
- AC-6.1 Given a grant older than TTL, Then `GRANT_EXPIRED`; credential already zeroized (verified by memory-scan test); agent calls `RequestBitwardenLogins` again.
- AC-6.2 Given executor restarted between grant and fill, Then `GRANT_GONE`.
- AC-6.3 Given the conversation ended, Then all its grants are zeroized within 60 s.

## US-7 Disconnect / revoke [M]
- AC-7.1 Given connected, When the user clicks Disconnect in Settings, Then within 5 s state `disconnected`, keys deleted, grants zeroized, audit `disconnected`, status shows `not_connected`.
- AC-7.2 Given the user stops/revokes in Bitwarden (UserClient removes pairing), When the next request fails authentication 3 times, Then state `revoked`, status guidance `reconnect`, user notified once.
- AC-7.3 Given revoked, When `RequestBitwardenLogins` is called, Then `CONNECTION_REVOKED`.
- AC-7.4 Disconnect never requires an agent tool; agents asked to disconnect reply with the settings path (mirrors 1Password).

## US-8 Sign-up with generated password saved to Bitwarden [P2]
- AC-8.1 Given connected, D-3 available, sign-up page `https://shop.example.com/register`, When `RequestBitwardenSaveLogin{site, username, password_rules, collection_hint}`, Then the executor generates a password meeting rules, the UserClient asks the user to approve creating the item, and on approval result `{ok:true, entry_id:"bwg_*", state:"created"}`; the agent never sees the password.
- AC-8.2 Then `FillCredential{entry_id, mode:"fill_new_password"}` fills username + password (+ confirm-password field if present) and submits.
- AC-8.3 Given the page rejects the password before account creation, Then `RequestBitwardenSaveLogin{regenerate_for: entry_id}` creates a replacement under the same rules; given the account was already created, Then the system refuses regeneration (`SIGNUP_ALREADY_COMPLETED`) (mirrors Vault update rule [D]).
- AC-8.4 Given D-3 unavailable, Then `FEATURE_UNAVAILABLE` and `next_action:"use_vault_save_login"`.
- AC-8.5 Given the user denies the save, nothing is created and no password is typed.

## US-9 TOTP fill [P2]
- AC-9.1 Given a granted credential with `totp` (pre-computed 6–8 digit code, `otpauth://` URI, or bare Base32 secret — G-03) and a page asking for a code, When `FillCredential{mode:"totp_only"}`, Then the current code is typed and submitted; result has no code.
- AC-9.2 Given no TOTP on the item or an unrecognized `totp` string format, Then fail closed with `TOTP_UNAVAILABLE` (never type raw seed strings into the form).
- AC-9.3 Given an `otpauth://` URI or bare Base32 secret, Then the executor computes the code locally using RFC 6238 (defaulting to SHA-1, 6 digits, 30 s step for bare Base32); if less than 3 s remain in the window it waits for the next window.

## US-10 Self-hosted / EU server [M]
- AC-10.1 Given the user's Bitwarden client is configured for a self-hosted or EU server, When pairing and approving, Then behaviour is identical; Grok Bot stores no vault server URL (field `server_env` null).
- AC-10.2 Given a custom relay URL is configured (`relay_url`), Then the executor connects to it using TLS (`wss://`) only.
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

## US-14 Audit [M]
- AC-14.1 After a full flow (connect, request, approve, fill, disconnect) the audit log contains exactly the events in `07-architecture.md` 7.6 with no secret fields.
- AC-14.2 The user can view the log in Settings; entries older than 90 days are deleted.

## US-15 Security regression [M]
- AC-15.1 The canary test (T-SEC-01) shows zero occurrences of canary secrets in agent-visible channels across all flows, including failure and crash paths.
- AC-15.2 Agent attempts to read executor memory/env via Shell fail (T-SEC-05).
- AC-15.3 A malicious page that instructs the agent to request a login for another domain is blocked (T-SEC-06).
