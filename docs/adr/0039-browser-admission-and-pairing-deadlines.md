# ADR-039: Browser admission and fixed pairing deadlines

**Date**: 2026-12-05
**Status**: Proposed; owner requirements and ten-minute duration selected, implementation authorized
**Technology Radar**: TRIAL
**Supersedes**: None; records a proposed refinement of earlier page-control assumptions
**Superseded by**: None

## Context and Problem Statement

The access page originally treated knowledge of its long-lived address as sufficient control. A copied URL could therefore open another browser, including after the owner's last tab closed. A rotating handoff QR did not add protection while the same long-lived address admitted any visitor. Keeping an unfinished setup page open could also preserve the attempt indefinitely despite the separate short-lived bootstrap link and confirmation code.

The owner requested browser/device admission, a visible overall setup deadline, a copyable short-lived invitation, and reusable login → Disconnect → login interaction. The owner selected a fixed ten-minute window starting at first claim and ending only when Grok Bot confirms the six-digit code. Closing or refreshing a page, renewing a code, scanning a QR or disconnecting an account that has never been bound must not restart that window. After a previously bound account is disconnected, a new ten-minute verification window is allowed on the retained page.

These requirements are authorized for implementation; this architectural record remains Proposed. Accepted records describing two-sided confirmation, browser-local unlock and owner approval modes remain immutable. This refinement adds admission and expiry checks around those mechanisms; it does not qualify hosted credential filling, a passkey signer, API-key unlock, a persistent local CLI, self-hosted connection routing or USB-key removal control.

## Decision Drivers

- **Browser continuity**: Tabs and reconnects in an admitted browser should work without reopening a public admission path.
- **Bounded setup**: Activity must not keep an unfinished pairing alive beyond ten minutes.
- **Explicit handoff**: A different browser must obtain a current invitation, even if it already knows the long-lived page address.
- **Server authority**: HTTP, WebSocket and internal MCP paths must enforce expiry independently of a visible countdown.
- **Revocation**: Expiry must invalidate pending unlock work and erase both server-side control state and reachable page-owned secrets.
- **Minimal infrastructure**: Reuse the Durable Object's state, hibernating sockets and earliest-deadline alarm without a new feature flag or service.
- **Honest scope**: Browser admission identifies possession of a cookie, not a physical device or a Bitwarden account.

## Considered Options

### Option 1: Per-room browser cookie, one-time invitations and a fixed setup deadline (Chosen)

- **Pros**: Reuses browser cookie transport for tabs and redirects, blocks URL-only access in another browser, and bounds unfinished setup with server checks and one alarm.
- **Cons**: Cookie loss requires a fresh invitation or pairing. An attacker who steals the cookie or redeems a live invitation can still become admitted; this is not hardware identity.

### Option 2: Bearer page address with a rolling inactivity deadline

- **Pros**: Simple to share and recover; requires no browser cookie.
- **Cons**: Copying the address admits another browser, while polling or refresh can extend incomplete setup indefinitely. It does not satisfy the selected requirements.

### Option 3: Account login or device-bound passkey before every page visit

- **Pros**: Could provide stronger account or authenticator identity and explicit recovery policies.
- **Cons**: Adds a separate identity and enrollment system. The proposed Bitwarden login-passkey mode is unqualified and cannot be substituted with this product's own passkey without a new decision.

## Decision

We will admit the first claiming browser with a separate opaque cookie for each room. Its name is `__Host-gbb-browser-<session-token>` and its attributes are `Path=/; Secure; HttpOnly; SameSite=Lax`, with no Domain attribute. Lax permits cross-site top-level returns and claim redirects; WebSocket upgrades independently require an Origin matching the request origin. Store only SHA-256 cookie hashes in the room and bind socket attachments to admitted hashes. Do not expose cookie values in tool results, page JavaScript, logs or diagnostics. Admission persists independently of the open-socket count; browsers that reject cookies fail closed.

The admitted browser may reload, reconnect and open additional tabs. A different browser presenting only the page URL or a WebSocket URL receives HTTP 409. It can join with the current thirty-second handoff QR or the equivalent short invitation link. Reading the QR image does not consume admission. A new browser's redemption consumes and rotates the invitation before asynchronous persistence, issues its own cookie and respects a maximum of sixteen admitted browsers. Opening a current invitation from an already admitted browser only redirects; it does not consume another slot. Legacy rows without admission proof are revoked and require fresh pairing rather than being grandfathered into URL-only access.

At first claim, persist an absolute deadline of 600,000 milliseconds. Until successful Grok Bot confirmation, refresh, polls, sockets, code renewal, handoff and an unbound Account Disconnect cannot extend it. Successful confirmation clears it, so active and suspended completed connections are not killed by the original setup deadline. Account Disconnect after a completed binding starts one new ten-minute window and clears the old binding; repeated disconnects while unbound keep that same window.

Check expiry at HTTP, socket and internal MCP entrypoints, after awaited hashing before a decision can succeed, and through an alarm scheduled for the earliest pending deadline. At expiry, permanently revoke with `terminalReason: "pairing_expired"`, clear account/binding/challenge, requests, allowances, handoff and browser admission, notify and close sockets, and answer the page with HTTP 410 requiring a new pairing. The UI shows the server's remaining setup time, locks locally when its countdown reaches zero during transport loss, and prevents queued unlock/bind work from restoring expired access. Client timers supplement rather than replace server enforcement.

The page exposes a keyboard-accessible QR copy action for the current invitation URL, a thirty-second invitation ring/countdown, the overall setup countdown, and centered connection status and Disconnect controls. Neither the copy action nor a QR carries the long-lived page address. Both public page footers show an immutable build label using the package version and eight-character source commit; a development fallback is labeled honestly. Rendering never fetches a current remote commit and never claims the stamp proves a clean working tree or a qualified release.

## Consequences

### Positive Consequences

- A copied long-lived address alone no longer admits another browser.
- Ten-minute setup expiry applies even while sockets poll, after hibernation, or while hashing is pending.
- Separate countdowns explain invitation validity, confirmation-code validity and total setup time.
- The reusable account card keeps its existing fresh-unlock and confirmation requirements.

### Negative Consequences

- Cookie clearing, a private-browsing context or an unadmitted device requires another current invitation or a fresh pairing.
- A live invitation remains an admission capability; its one-time, thirty-second lifetime reduces but does not eliminate interception risk.
- The client cannot force an offline or frozen remote page to erase memory immediately; server refusal and local expiry remain independent safeguards.
- A successful website sign-in cannot be undone by this connection's Disconnect or expiry.

### Neutral Consequences

- There is no new feature flag, and browser admission does not authorize credential release.
- The bootstrap link is valid for three minutes unopened; its admitted-browser retry window is five minutes after claim. The handoff lasts thirty seconds, an individual confirmation code lasts 120 seconds within the setup window, and the no-open-copy idle lifetime is 24 hours. None replaces or extends the ten-minute unfinished-setup deadline.

## Implementation Requirements

### Immediate Tasks

- Verify cookie-aware tabs/reconnects, foreign-browser refusal, one-time invitations, admission limits and legacy fail-closed recovery.
- Verify exact deadline boundaries, hibernation, after-hash expiry, earliest-alarm ordering, completed-session exemptions and bound-versus-unbound Account Disconnect.
- Verify offline UI expiry, queued-work fencing, current-invitation copying and both footer stamps in actual Chromium.
- Preserve the KDF worker regression: transferring a result detaches its sender buffer, so cleanup must not wipe that detached view; the worker's password input is wiped in `finally`.

### Future Considerations

- Qualify stronger account/passkey identity separately; do not treat cookie admission as its implementation.
- Keep production fill, local unlock alternatives, self-hosted routing and hardware cutoff behind their existing qualification boundaries.

## Related Decisions

- Browser-owned temporary access and optional persistent local availability remain separate source modes: [browser and CLI source decision](0029-browser-session-primary-and-local-cli-access.md).
- The earlier address-only control and later Bitwarden login-passkey proposal provide historical context: [anonymous control and passkey proposal](0032-anonymous-session-and-bitwarden-passkey-control.md).
- Connection confirmation still requires the owner-read code: [two-sided binding decision](0035-two-sided-binding-confirmation-code.md).
- Vault unlock and key custody stay in the owner's browser: [page-unlock decision](0036-unlocking-bitwarden-on-the-access-page.md).
- Allowances skip only the prompt and cannot extend access: [owner request and mode decision](0037-owner-verified-login-requests-and-approval-modes.md).
- Encrypted delivery still requires independently protected browser integration: [selected-item delivery proposal](0038-owner-signed-extension-delivery.md).

## References

- [Pairing admission and deadline requirements](../spec/04-requirements.md#419-browser-admission-and-fixed-pairing-deadlines)
- [Owner acceptance scenarios](../spec/05-user-stories-acceptance.md#us-41-admit-browsers-and-finish-setup-within-ten-minutes-m)
- [Account-card lifecycle](../spec/04-requirements.md#418-reusable-account-card-and-connected-only-access-controls)

---

This proposal bounds unfinished pairing and browser admission while preserving independent vault unlock and credential-release authority.
