# Primary journey: browser-session access and optional local CLI

**Hosted staging refinement (2026-12-05):** [One accepted six-digit code](../adr/0043-single-code-enrollment-and-shared-connection-status.md) now authorizes exactly one receiver within 120 seconds of acceptance; automatic receipt/pin validation and own-key acknowledgement replace a second human comparison. This profile trusts Grok Bot and the hosted control plane, including first-recipient selection, and supplies no extension/host attestation or independent malicious-agent/service protection. Copies of one connection share Connected/Disconnect status without sharing keys; only the local unlocked source can Allow each selected release. [Saved URI rules](../adr/0044-saved-uri-policy-for-owner-selected-logins.md) govern local eligibility, while receiving-origin binding stays exact. Implementation/local evidence is separate from deployed staging and actual phone/Grok qualification. The protected design below retains its independent authority/isolation requirements.

Date: 2026-12-03; current scope updated 2026-12-05. **Owner-selected browser-source journey, with implemented page controls and separately unqualified receiver delivery.** The page unlock, two-sided confirmation and decision-record requests are implemented under the accepted [confirmation](../adr/0035-two-sided-binding-confirmation-code.md), [unlock](../adr/0036-unlocking-bitwarden-on-the-access-page.md) and [approval-mode](../adr/0037-owner-verified-login-requests-and-approval-modes.md) decisions. Cookie admission and fixed ten-minute setup are recorded in the [owner-selected deadline proposal](../adr/0039-browser-admission-and-pairing-deadlines.md). The owner has authorized mobile continuity, opt-in notifications and staging E2E under the [new mobile proposal](../adr/0040-mobile-confirmation-and-opt-in-web-push.md); this document does not assert staging or physical-phone delivery has passed. Since 2026-12-07 the server enforces the five-second abrupt-loss rule for the page: an unlocked copy sends a heartbeat every 1500 ms (ticked by a dedicated worker so a hidden tab's throttled timers do not stall it, with a page-timer fallback), and once the latest one is more than 5000 ms old the connection is treated as suspended: approvals, automatic approvals and hosted release stop, and new requests follow the existing suspended rules. That is server-observed liveness, not yet the source-signed live lease below. The selected decision-only local CLI is implemented as a default-off Preview, with local fixture checks and [support qualification still gated](../../packages/cli/README.md). Hosted delivery to a qualified protected receiver remains unqualified.

## The user journey

### Temporary access — default

1. In Grok Bot, connect to our hosted MCP endpoint and open the associated access-control webpage. A user who starts on the webpage receives the same account-binding flow.
2. Authenticate the Grok Bot connection and sign in/unlock Bitwarden in the webpage on the owner's trusted device, outside the agent-controlled Grok Bot browser. No local installation, terminal, CLI, container or manually copied pairing token is required.
3. Confirm both sides of the same connection: the authenticated Grok Bot account authorizes the Bitwarden source, and the Vault Owner authorizes that exact receiving account and permitted access on the webpage. Both confirmations bind one fresh challenge, owner, connection, source generation and scope; two unrelated confirmation buttons are insufficient.
4. The page shows **Access active while this page is connected**, the receiving account, permitted scope, pending decisions and a prominent **Disconnect** action. The user leaves it open while Grok Bot works. Switching tabs alone does not withdraw consent.
5. Closing the page, choosing Disconnect, locking the source or losing its live connection withdraws access. Source lock does not itself destroy an unexpired pending confirmation; retaining a code is not retaining vault access. Abrupt loss is detected within the qualified lease bound rather than by a guaranteed browser-close callback.

Connection confirmation is separate from fresh approval for an individual credential release. The existing per-release approval requirement remains binding; the browser client is a proposed UserClient/approval surface requiring independent qualification. It is not a shipped Bitwarden app approval integration. Standing approvals, unattended release and a checkbox granting the whole vault are not introduced by this update.

### Persistent availability — explicit local CLI option

An owner who wants availability without an open page installs the project's local CLI, connects it through the same two-sided account-binding flow and leaves it running on a trusted device. Pairing is managed by the secure flow, without secrets copied through chat. The CLI supplies the vault-client role and live source authorization; the Worker supplies the same MCP endpoint and access controls. Reuse shared browser-safe protocol primitives where practical; an external `bw`/`aac` backend is not prescribed by this design or added as a dependency.

Persistent means available while that process is running, online and authorized to access an unlocked vault. Device sleep, process exit, vault lock, lost connectivity or revocation makes it unavailable. Persistent availability does not create permanent credential grants, remove fresh per-release approval or permit storage of a master password in the cloud. Source recovery must establish a current generation; old grants never revive merely because the CLI restarts.

The owner resumed this mode on 2026-12-07 as a decision-only MVP behind the default-off `local_cli_source` flag; [the persistent CLI decision](../adr/0050-persistent-local-cli-access-source.md) records the handoff, approval modes and reconnect window. Handoff uses a one-time 30-second **CLI handoff code** shown on the unlocked page and typed into `grokbot-bitwarden connect`; the page is fenced when the server accepts it. The CLI then offers the page's approval modes in its terminal, sends a heartbeat every 1500 ms, resumes without a new unlock after a drop shorter than one minute, and needs a fresh unlock after a longer one. **Use this page instead** fences the CLI and returns control to the page. None of this is implemented yet.

Only one source mode controls a connection at a time in the initial design. Switching between page and CLI requires an explicit owner action, old-source fencing and fresh source binding. A second tab cannot silently take ownership or extend the first tab's session. Multiple isolated native operation contexts remain a product requirement; they do not imply multiple concurrent source owners.

## Where the code and secrets live

```mermaid
flowchart LR
  subgraph OWNER["Vault Owner device"]
    P["Open access page - default vault client"]
    C["Local CLI - optional persistent vault client"]
  end
  B["Bitwarden cloud or self-hosted vault"]
  W["Cloudflare Worker - webpage and authenticated MCP"]
  D["Durable Object - source session and routing"]
  G["Grok Bot - opaque requests and results"]
  R["Qualified restricted receiver and host broker"]
  S["Bound destination website"]
  P <-->|"Vault authentication and encrypted sync"| B
  C <-->|"Vault authentication and encrypted sync"| B
  P <-->|"Authenticated live session and sealed item traffic"| D
  C <-->|"Authenticated live session and sealed item traffic"| D
  W <--> D
  G <-->|"MCP metadata and opaque intent"| W
  D <-->|"End-to-end encrypted selected item and signed metadata"| R
  R -->|"Receiver-only credential input"| S
```

The TypeScript Worker hosts the web application and authenticated MCP service. A Durable Object coordinates source generation, owner-bound routing and bounded live presence; D1/KV may retain approved metadata and encrypted transport envelopes. They hold no master password, vault-unlocking key or independently usable decrypted vault. A database row, MCP token or connected WebSocket alone cannot mint source authority.

The owner's page authenticates/synchronizes with Bitwarden, unlocks the vault and performs source-side decryption in transient browser memory. The source page and its login/approval UI must be inaccessible to Grok Bot screenshot, DOM, accessibility, Shell and clipboard tools; opening it inside an agent-controlled browser is not secure setup. The CLI performs that role on the owner's trusted device. Only an individually approved item is sealed to the enrolled destination receiver. Cloudflare forwards ciphertext; the host controller and LLM receive only allowed metadata. The receiver necessarily decrypts that item and the destination website receives inserted values. This is not a claim that plaintext exists nowhere.

No vault-unlocking material or released item is persisted in browser local/session storage, IndexedDB, Cache Storage, service workers, Worker storage, logs, traces or snapshots. The narrow confirmation-code exception below and the owner-approved [tab-local access journal](access-log.md) store no vault material and confer no source authority. The background owner worker, if needed, belongs to the page lifetime; an independently surviving service worker cannot keep access active. Browser history restoration must not revive an old access session. Owned-buffer wiping is best effort, not proof of complete JavaScript heap erasure. The operator still controls the delivered webpage code: this model reduces server custody but does not establish protection from malicious asset replacement or compromised owner devices.

Direct browser authentication/sync, cross-origin policy, KDF formats, second-factor challenges, API changes and SDK licenses require proof against supported Bitwarden targets. The internal Password Manager SDK is not a stable supported public dependency; the public Secrets Manager SDK is a different product. Use existing permissive cryptographic primitives and versioned protocol fixtures; do not invent cryptography, weaken account KDF settings, add an arbitrary HTTP proxy or silently fall back to a hosted unlocked vault. The mobile notification slice separately selects the permissive MIT Web Push encryption dependency; no vault SDK or license exception is introduced by it.

## Access lifecycle and close semantics

The proposed access states are `disconnected`, `awaiting_confirmation`, `active`, `suspended` and `revoked`. These describe the owner-source access session, not a new credential-grant or website-authentication state machine. An authenticated MCP connector may remain installed while access is disconnected or suspended. Current room states are opened, unlocked, awaiting_confirmation, active, suspended and revoked; these are distinct from the qualified future release-lease protocol below.

The security contract uses a **source-signed short live lease**, a unique generation, owner/account/receiver binding, fresh request correlation and expiry checks at dispatch and before each effect. Reuse the existing lease, epoch, outbox, revocation and effect-witness patterns instead of creating another credential job engine. The provisional qualification ceiling is **five seconds after the last accepted source liveness proof**, matching the existing short-permit profile. Browser/background behavior must be measured before that ceiling is advertised; it is not an implemented SLA. Heartbeat cadence is an implementation parameter subordinate to that ceiling and must be registered before activation.

| Event | Required result |
| --- | --- |
| Explicit Disconnect or observed source closure | Fence new work immediately, revoke the access generation, cancel pending unused work and request receiver-grant cleanup. Show cleanup pending if acknowledgment is missing. |
| Browser crash, network partition, laptop sleep or frozen tab | No new source releases are possible; server and receiver independently reject the old generation after the original lease expires. Do not rely on an alarm firing on time to enforce expiry. |
| Tab is merely hidden | Do not revoke solely on visibility. Continue only while authenticated application-level liveness is maintained; a frozen/mobile background page may become suspended. |
| Reload, browser history restore, reconnect or CLI restart | Fresh source authority and explicit owner re-enable; no replay of approvals, automatic credential re-request or resurrection of old grants. The page may resume its original unexpired pending binding challenge, and a completed binding may resume after fresh unlock; neither restores a release grant. |
| Another tab or source attempts takeover | Refuse implicit takeover. Explicit switching fences the old source before the new source can release items. |
| Credential was already released | Its authority is bounded by the minimum of original grant expiry, source lease and operation permit. Recheck after awaits and before input/submit; cleanup uncertainty keeps browser observations fenced. |
| Website submission already happened | Retain its real outcome or `SUBMISSION_UNKNOWN`; never retry automatically. Closing the access page does not undo submission or sign the destination website out. |

Browser close/unload delivery is unreliable, so physical tab closure cannot promise instantaneous remote revocation. A response emitted just before closure can remain in flight until the old permit expires. Describe the UX as access withdrawn on observed closure, with bounded expiry on abrupt loss. A **Disconnect** acknowledgment proves the server fence, not browser heap erasure or website logout.

## MCP and native browser boundary

The existing guidance-only companion and the proposed metadata-only integration remain valid limited profiles. They do not gain credential access from this document. This primary journey adds a proposed **authenticated access-coordination profile**: MCP can correlate a scoped login intent, wait/cancel that intent and return approved opaque outcomes only when the owner session and independently qualified native receiver/context are bound. It never returns a password, raw item ID or vault key, and exposes no arbitrary fill, Shell, clipboard, browser target selection or private Broker/CDP/authority proxy.

This profile intentionally extends the future metadata-only direction in [the earlier companion proposal](../adr/0028-authenticated-grok-companion-integration.md); it requires separate versioned schemas, identity/approval review and negative tests before any tool is added. Native fill retains the existing host/controller and receiver boundary. OAuth subject, MCP `clientInfo`, model-provided IDs and page text cannot establish trusted conversation/agent/browser/epoch identity. Without that identity or a qualified receiver, access coordination refuses delivery and reports unavailable; it must not return credentials to make the journey appear complete.

Secure source enrollment must bind the page/CLI and actual receiver through the two confirmed principals. Session-scoped source signing keys and receiver enrollment prevent mutable server metadata from substituting a receiver or extending the source lease. The exact trusted Grok Bot confirmation surface, enrollment/attestation and browser-safe vault API profile remain qualification work. Our webpage is not an official Bitwarden OAuth consent screen. No stock mobile approval, native provider registration or self-service extension installation is inferred.

## Owner control modes

The access page uses per-room browser admission rather than URL-only control. First claim sets a Secure, HttpOnly, SameSite=Lax `__Host-` cookie; only its hash is stored. Same-browser tabs and refreshes retain admission, while a different browser needs the current one-time thirty-second invitation. Bare session URLs do not admit it. Socket upgrades additionally require exact same-origin Origin. Browser admission is not hardware/account identity and does not unlock, pair or approve a release. Ten-minute unfinished setup starts at first claim and clears only at successful confirmation; refresh, renewal and invitation do not extend it. See the [admission contract](../adr/0039-browser-admission-and-pairing-deadlines.md).

A passkey-controlled mode is proposed in [ADR-032](../adr/0032-anonymous-session-and-bitwarden-passkey-control.md). The owner's browser would complete Bitwarden's official login passkey before the page could unlock the vault or approve a release. With a PRF-capable passkey that the owner enabled for vault encryption, Bitwarden's own client decrypts the vault locally. This product does not receive the passkey private key, PRF output, master password, or vault key, and it does not implement the ceremony. A passkey saved in the vault, or a FIDO2 key used only as two-step login, is not this mode. Passkey login would not replace fresh per-release approval and would not mean the destination website is signed in.

## First website use

Grok Bot opens the requested sign-in site in its qualified browser context, sends a bounded intent, and the owner source presents a fresh item-release decision. The request names the exact destination and receiver/account binding. The source checks the actual vault item and consent, then sends one correlated sealed item. The receiver checks the source generation/lease, exact origin, target and original TTL before filling. Metadata-only progress distinguishes approval pending, delivery, input/submission and separately verified sign-in. The bot then continues the original website task through a qualified observation boundary.

Normal post-login continuation remains required. The current local test's final target discard is supporting isolation evidence, not completion of this user journey. TOTP, save/create, broad discovery and organization-wide policy remain in their existing phases. Explicit session scope must not be presented as cryptographic isolation of the owner's entire unlocked vault; a compromised owner client can access the data available to its Bitwarden account.

## Delivery and acceptance

The canonical requirements are [BSA-01 through BSA-12](../spec/04-requirements.md#45-primary-browser-session-and-local-cli-access), with [US-26](../spec/05-user-stories-acceptance.md#us-26-temporary-browser-session-access-primary-journey) and [US-27](../spec/05-user-stories-acceptance.md#us-27-persistent-local-cli-availability-optional) and [the matching test matrix](../spec/09-test-plan.md#primary-access-journey-qualification--proposed). [The decision record](../adr/0029-browser-session-primary-and-local-cli-access.md) explains the alternatives and affected prior designs.

1. Freeze the two-sided identity, supported vault/auth/KDF profile, approval surface, source lease and receiver-enrollment contracts with synthetic negative fixtures.
2. Qualify the browser vault client and temporary-session lifecycle against an owned disposable vault; add no cloud-held unlocking fallback.
3. Qualify opaque end-to-end Grok intent, sealed receiver delivery, revocation races and usable post-login continuation on the exact supported host. Local/mock evidence cannot substitute.
4. Add the optional local CLI using the same scoped source-session protocol and approval rules; prove restart, mode switching, process loss and device sleep behavior.

The protected receiver and persistent CLI steps remain qualification work; implemented page controls do not establish those capabilities. The owner separately authorized the mobile slice and staging E2E in the [mobile proposal](../adr/0040-mobile-confirmation-and-opt-in-web-push.md). No new feature flag is introduced. Device notification permission remains an explicit owner action, and actual provider/physical-phone delivery must be recorded separately from local synthetic tests.

## Primary-source references and evidence limits

- [Cloudflare Worker WebCrypto](https://developers.cloudflare.com/workers/runtime-apis/web-crypto/) and [WebAssembly](https://developers.cloudflare.com/workers/runtime-apis/webassembly/) provide runtime building blocks, not a tested Bitwarden client.
- [Durable Object WebSockets](https://developers.cloudflare.com/durable-objects/best-practices/websockets/) support routing; a socket open at the edge does not prove that the owner page can still authorize a release.
- [Browser page-lifecycle limitations](https://developer.mozilla.org/en-US/docs/Web/API/Navigator/sendBeacon) explain why unload/close callbacks cannot enforce revocation alone.
- [Bitwarden encryption](https://bitwarden.com/help/what-encryption-is-used/) and [key derivation](https://bitwarden.com/help/kdf-algorithms/) describe client-side vault handling; [the internal SDK warning](https://github.com/bitwarden/sdk-internal) and its license must be checked before reuse.

These sources were inspected during design discussion on 2026-12-03. No real Bitwarden/Grok Bot account journey, browser API compatibility or lease-latency measurement was performed for this update.


## Current account-card interaction

The owner selected two steady account states: login and Disconnect. Controls that grant access or change allowances are hidden before successful local vault unlock and immediately after disconnect. A retained pending code with Copy, or a pending decision with Deny and an unlock instruction, may remain visible without granting access. First connection verification starts automatically after unlock and stays inline. The reusable account disconnect invalidates shared binding, pending approvals and source generations under a persisted account revision; it keeps the page for another login. Terminal revocation and source closure retain their distinct lifecycle semantics.


## Mobile ceremony and notification boundary

Lock or the last socket closing clears the account label and source unlock but preserves a pending challenge's opaque id, hash, original absolute expiry and wrong-attempt count. Server reconstruction exposes only its id, expiry and nullable transient plaintext, never a hash-recovery API. A tab may restore its six-digit code from sessionStorage only after matching the room, account revision, challenge id and original expiry to authoritative state. Reset, renewal, exhaustion, confirmation, revocation and expiry remove the cache; foreground refresh/reconnect cannot extend either deadline. Confirming a retained challenge while opened completes binding as suspended, with no access until fresh unlock. Copy is an explicit six-digit-only gesture. Phone layout puts the current task before QR/settings disclosures.

A notification is a wake-up to a pending metadata decision, not a background source. Explicit opt-in after binding registers a browser subscription through admission- and revision-checked settings. The sender encrypts only an opaque intent using the selected MIT Web Push library. Apple push subdomains and Google FCM endpoints are the selected allow-list; operator VAPID private material stays in SOPS/Cloudflare secrets, never client assets. Push providers receive routing metadata, and the delivered title/body are generic without session URL, code, verifier, site, reason, account or vault content.

A completed suspended connection with a current configured subscription may queue pending metadata under the existing quotas and 180-second deadline. Suspension forces pending despite allowances. Allow requires active access and the local unlocked controller; Deny may finish a request while locked. Clicking resolves the intent with admitted cookies, rechecks pending state, revision and expiry, then focuses/opens the exact pending row. Reset/revocation clears room subscriptions/intents and fences awaited work. Notification opt-in is remembered per browser profile or installed app using already-granted permission and an existing native subscription, reused only after a fresh verified binding. It never prompts or creates a subscription automatically. Device Disable records a non-secret local opt-out, removes the current-room mapping and unsubscribes globally; other tabs fence stale work, failures offer truthful retry, and reload cannot silently re-enable a retained subscription. A browser profile and an installed app may have separate permission/storage. Remembering notifications does not preserve vault access. The original source-lease and encrypted-release qualifications are unchanged.

The `/pair/` service worker has no fetch/cache interception or vault storage. The manifest starts at neutral `/pair/resume`; the server chooses the latest live cookie-admitted room, otherwise an explicit paste form accepts only a current same-origin bootstrap/invitation link. iPhone Home Screen installation and direct user permission are prerequisites ([WebKit Web Push](https://webkit.org/blog/13878/web-push-for-web-apps-on-ios-and-ipados/)). Safari 17.2 copies cookies on installation, but no other local storage; the installed app and browser subsequently have separate storage ([WebKit 17.2](https://webkit.org/blog/14787/webkit-features-in-safari-17-2/)). This is why resume does not depend on copied IndexedDB or a tab's confirmation cache.

Automated Chromium coverage uses a real service worker with synthetic push/click events and local resolver routing; OS presentation/focus/open behavior is explicitly stubbed. Real provider acceptance, physical-phone receipt and opening the owner decision remain unqualified until an owner-permitted device test supplies that evidence. The [mobile requirements](../spec/04-requirements.md#420-mobile-confirmation-continuity-and-opt-in-notifications) and [acceptance scenarios](../spec/05-user-stories-acceptance.md#us-42-keep-a-pending-confirmation-usable-when-switching-apps-m) define the authorized scope.

Current page-source metadata is tracked per admitted live socket and account revision. Passive copies are not unlocked sources. Losing the last source locks/suspends the connection even if passive copies remain; a passive copy cannot lock another source. Status and login-request paths use the same reconciliation and a prior active result is only a snapshot. Each unlocked socket also carries the server-received time of its latest heartbeat, and the freshest one decides whether the source lease is live. These metadata markers do not replace the independently qualified encrypted-release lease.
