# ADR-040: Mobile confirmation continuity and opt-in Web Push

**Date**: 2026-12-05
**Status**: Proposed; owner roadmap selected, implementation and staging E2E authorized
**Technology Radar**: TRIAL
**Supersedes**: Only the pending-code invalidation on source lock/last source close described in ADR-035 and ADR-036 and blind treatment of passive page copies; adds a narrow suspended metadata-request path to ADR-037
**Superseded by**: None

## Context and Problem Statement

On a phone, the owner must switch from the access page to Grok Bot to convey its six-digit confirmation. Backgrounding can suspend a socket, and refreshing drops page memory. Invalidating the pending challenge at either point makes the ordinary pairing journey fail even though its original two-minute lifetime has not elapsed. The owner also requested a Copy action, a phone layout that puts the current task first, and optional notifications that open a pending decision. The owner authorized the presented roadmap and staging E2E implementation by asking to deploy it on staging for testing.

Preserving a pending ceremony must not preserve vault access. The accepted confirmation decision keeps only a code hash durably, limits each challenge to 120 seconds and five wrong attempts, and separates binding from credential release. The accepted unlock decision keeps vault keys and tokens in page memory. The owner-selected admission/deadline design adds browser cookies and a fixed ten-minute unfinished-setup deadline. Those controls remain intact. Accepted historical ADR bodies are not edited; this Proposed record describes the narrowly authorized refinement.

## Decision Drivers

- **Phone continuity**: App switching, refresh and room hibernation should not destroy an unexpired pending ceremony.
- **Bounded recovery**: Neither restoration nor notification may renew challenge expiry, attempts, setup time, approval duration or source access.
- **Local key custody**: A code display may survive a refresh; a vault key, token or decrypted item may not.
- **Explicit choice**: Notifications require a human gesture and browser permission; permission denial must leave pairing and decisions usable.
- **Lock-screen privacy**: A notification must reveal neither the requested site nor a session capability.
- **Honest qualification**: Local service-worker routing, provider acceptance, phone receipt and completed sign-in are separate evidence.

## Considered Options

### Option 1: Bounded tab code cache and opaque opt-in Web Push (Chosen)

- **Pros**: Reuses the existing hash-only challenge and browser admission, survives ordinary refresh in the same tab, and lets a locked owner return to a current decision without a background unlocked vault.
- **Cons**: The six-digit code is readable by same-origin page code until its original expiry. A new tab/device cannot reconstruct plaintext from the server hash. Web Push adds endpoint/key metadata and platform-specific permission requirements.

### Option 2: Regenerate the code on every foreground return and poll only

- **Pros**: Avoids a code cache and push provider integration.
- **Cons**: Invalidates the code while the owner is conveying it and requires watching an open page. Polling still cannot keep a frozen mobile page alive reliably.

### Option 3: Persist the unlocked vault or deliver session links in notifications

- **Pros**: Could resume work without another unlock and route directly without an intent resolver.
- **Cons**: Violates page-memory-only vault custody, places reusable capabilities on lock screens or at push providers, and risks restoring authority after reset. Rejected.

## Decision

### Keep the ceremony; drop source access

Persist an opaque 22-character `confirmationId` alongside the existing code hash, original absolute expiry and wrong-attempt count. Do not persist the plain code on the server or expose its hash. An admitted page receives challenge metadata `{id, code, expiresInMs, expiresAt}`, where `code` is nullable after loss of transient server plaintext. Lock and last-socket-close return unlocked/waiting sessions to `opened`, clear the account label and drop local vault material, but preserve an existing challenge under its original limits. Fresh unlock resumes that challenge; explicit owner renewal replaces it. Exhaustion, renewal, Account Disconnect, terminal revocation, successful confirmation and expiry clear or replace it.

A valid confirmation while the source is `awaiting_confirmation` binds it as `active`. The same valid confirmation after source lock in `opened` binds it as `suspended`, with no access until fresh unlock. Both complete the two-sided binding and clear the unfinished-setup deadline. Existing five-attempt, 120-second and fixed ten-minute limits still apply independently; foreground return, polling, reconnect and cache restoration extend none of them.

The tab may retain only the six-digit confirmation and its room, account revision, challenge identity and original absolute expiry in `sessionStorage`. Display it only after matching current authoritative challenge metadata. A stale snapshot, tampered cache, replaced challenge or old account revision must not restore it. Clear it on reset, replacement, exhaustion, confirmation, revocation or expiry. Do not persist master passwords, keys, session tokens or vault items. A different tab without matching plaintext needs fresh unlock and owner renewal rather than server plaintext recovery. A cache entry is not authority: server-side hash, attempts and expiry decide every confirmation.

Keep the code and explicit Copy action outside the locally unlocked controls. Copy only its six digits on a user gesture and show fixed accessible feedback. On foreground return, refresh state or reconnect immediately. Put the current confirmation or pending decision first on a phone; keep QR/settings in secondary disclosures without removing trust information, keyboard access or the selected blue/white Roboto Slab/Roboto Condensed theme.

### Track each live source copy

An admitted copy is not necessarily an unlocked source. Serialize only a current-revision source marker in its live socket attachment, never vault material. A passive copy locking or closing cannot withdraw another unlocked source. When the last unlocked source locks or closes, downgrade unbound access to opened or bound access to suspended even if passive views remain. Reconcile this same state before status and login requests; hibernation may preserve a legitimate live attachment, while missing, legacy or stale markers fail closed. Approve and Show-new-code require that same socket's current-revision local-unlock report, including rechecks after awaited work; Deny remains available while locked. A prior active status is only a snapshot and cannot reserve later access. A suspended login refusal provides local owner-unlock recovery guidance.

### Notify only a pending decision

Offer explicit opt-in only after a completed active or suspended binding. Feature-detect support and request permission/subscription from a user action, never on page load. Explain denied, blocked, unsupported and enabled states. iPhone/iPad Web Push requires an installed Home Screen web app and direct user interaction for permission; Safari 17.2 copies cookies when creating the Home Screen app, but other local storage is not copied. Resume therefore uses admitted cookies rather than assuming IndexedDB or a tab code cache migrated. Later browser and installed-app storage are separate. See the [WebKit permission guidance](https://webkit.org/blog/13878/web-push-for-web-apps-on-ios-and-ipados/) and [Safari 17.2 storage behavior](https://webkit.org/blog/14787/webkit-features-in-safari-17-2/).

Use GET/POST/DELETE `/pair/<session>/notifications` with browser admission, completed binding and current account revision; require exact same-origin Origin on mutation. The exact successful response is `{available, enabled, publicKey, accountRevision}`. POST accepts only `{accountRevision, subscription: {endpoint, keys: {p256dh, auth}}}`; DELETE accepts only `{accountRevision}`. Return fixed errors without subscription or provider detail. The owner subsequently selected remembered notification opt-in per browser profile or installed Home Screen app. After fresh verified binding, already-granted permission plus an existing browser subscription may be registered for that room without another prompt or automatic subscription creation. Device Disable records a non-secret localStorage opt-out before asynchronous work, removes the current-room mapping and unsubscribes the shared browser subscription globally. Cross-tab preference changes fence old work. Partial failures must be reported with an explicit retry; a retained subscription must not silently re-enable after reload. Device preference survives account reset, but old room work remains fenced and only a new verified binding may reuse it. This is separate from vault access and physical-device identity.

Use the MIT-licensed `@block65/webcrypto-web-push@2.0.0` to encrypt push payloads and sign VAPID requests rather than inventing encryption. Configure `WEB_PUSH_PUBLIC_KEY`, `WEB_PUSH_PRIVATE_KEY` and `WEB_PUSH_SUBJECT`; keep the private key in operator SOPS/Cloudflare secrets, out of browser bundles and diagnostics. Validate subscription endpoint/key input and permit only HTTPS Apple push subdomains or `fcm.googleapis.com` with supported `/wp/` or `/fcm/send/` paths. This selection makes no Mozilla or Edge support claim. Remote sends contain only encrypted `{v:1, intent}` with an opaque short-lived intent. Notification title/body are generic; data and tags contain only the opaque intent, never a page URL, confirmation code, verifier, site, reason, account or vault content.

A completed suspended binding with a current configured subscription may queue a pending metadata-only request within the existing three-pending, twenty-per-hour limits and 180-second request TTL. Always force pending while suspended, including when an allowance is active. The page may Deny while locked; Allow requires active source access and this copy's local vault unlock. Neither queuing nor notification changes session access, policy or any credential-release permission.

On click, the service worker resolves `/pair/notifications/resolve/<intent>` with admitted cookies. The server rechecks current revision, pending request and original request expiry before returning an exact owner path and request id. Focus its matching owner window or open it with a fragment selecting the pending row once. Unknown, expired, reset, revoked or already-decided intents lead to neutral `/pair/resume`. Reset/revocation clears room subscriptions and intents; recheck after asynchronous work so stale completion cannot restore authority. Provider acceptance does not prove receipt or approval.

The manifest and service worker live under `/pair/`, with neutral manifest start URL `/pair/resume`. Resume redirects to the most recent live admitted room identified by cookies; otherwise it offers an explicit same-origin current bootstrap/invitation-link paste form. It refuses direct session URL admission and foreign URLs. Clipboard reads are user-triggered. The service worker has no fetch/cache interception and never holds vault material. Installation and background execution do not keep source access active.

## Consequences

### Positive Consequences

- App switching and refresh no longer force a new still-valid ceremony or tempt persistent vault-key storage.
- The owner can act on a pending decision from an explicitly enabled notification without exposing its destination on a lock screen.
- Account revisions, admission cookies and original deadlines retain authority over cached UI and asynchronous work.

### Negative Consequences

- Same-origin code can read the short-lived tab cache; the delivered page code remains trusted. A compromised owner device is outside this protection.
- Push services receive subscription routing metadata. Platform permission, Home Screen setup, connectivity and OS delivery policy can prevent or delay receipt beyond the request lifetime.
- A new tab, cleared storage or unsupported browser needs ordinary fresh unlock/recovery; no notification promises availability.

### Neutral Consequences

- No new feature flag or credential capability is introduced. Protected Grok Bot filling, website passkeys, API-key unlock, persistent CLI operation, self-hosted routing and USB-key removal cutoff retain their existing unavailable/unqualified status.
- Staging implementation/testing is authorized. Exact staging artifact deployment, remote provider delivery and physical-phone presentation require their own recorded evidence; this ADR does not assert those tests passed.

## Implementation Requirements

### Immediate Tasks

- Test original expiry, attempts, hibernation, account reset, stale frames, cache mismatch and opened-confirmation-to-suspended behavior.
- Test real foreground/reload UI recovery, explicit Copy, phone task ordering and no vault persistence.
- Test strict subscription/endpoint parsing, same-origin admission/revision checks, suspended pending-only requests, allowance refusal while locked, reset races and stale intent resolution.
- Exercise a real Chromium service worker with synthetic push/click dispatch and real local resolver routing, identifying stubbed OS presentation/focus/open behavior explicitly.
- Verify formatting, coverage, types, docs/Mermaid, permissive licenses and offline secret checks before staging publication. Obtain explicit owner-device permission for physical-phone E2E; do not send unsolicited push.

### Future Considerations

- Qualify actual Google/Apple provider acceptance, phone receipt, Home Screen cookie continuity and pending-row opening separately. Automated synthetic dispatch is not equivalent.
- Add another provider only through reviewed endpoint validation and real-browser evidence, without weakening generic payload or source-access boundaries.

## Related Decisions

- Pending confirmation retains its original hash, lifetime and attempt bounds: [two-sided ceremony](0035-two-sided-binding-confirmation-code.md).
- Vault keys and session tokens remain page-memory-only and are dropped on lock: [owner-page unlock](0036-unlocking-bitwarden-on-the-access-page.md).
- Requests still return only decisions; allowances never create access: [owner request modes](0037-owner-verified-login-requests-and-approval-modes.md).
- Cookies admit browsers and unfinished setup has a fixed ten-minute deadline: [admission and deadlines](0039-browser-admission-and-pairing-deadlines.md).
- Receiver secrecy still requires qualified host isolation: [selected-item delivery](0038-owner-signed-extension-delivery.md).

## References

- [Mobile and notification requirements](../spec/04-requirements.md#420-mobile-confirmation-continuity-and-opt-in-notifications)
- [Mobile acceptance](../spec/05-user-stories-acceptance.md#us-42-keep-a-pending-confirmation-usable-when-switching-apps-m) and [notification acceptance](../spec/05-user-stories-acceptance.md#us-43-opt-in-to-a-generic-notification-and-resume-a-pending-decision-m)
- [Browser source architecture](../architecture/browser-session-access.md)
- [Worker responsibilities and test commands](../../packages/mcp-plugin/README.md)
- [Web Push encryption implementation and MIT license](https://github.com/block65/webcrypto-web-push)
