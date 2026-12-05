# Primary journey: browser-session access and optional local CLI

Date: 2026-12-03. **Owner-selected product journey; proposed implementation design.** This update makes temporary browser access the default and a persistent local CLI the optional alternative. It authorizes documentation, not implementation resumption, deployment, account connection or publication. Neither source mode is implemented by the current public MCP companion. **Status 2026-12-04:** the page side of this design is now implemented and deployed, recorded in [ADR-032](../adr/0032-anonymous-session-and-bitwarden-passkey-control.md), [ADR-035](../adr/0035-two-sided-binding-confirmation-code.md), [ADR-036](../adr/0036-unlocking-bitwarden-on-the-access-page.md) and [ADR-037](../adr/0037-owner-verified-login-requests-and-approval-modes.md); the optional local CLI source and delivery to a qualified receiver are not implemented.

## The user journey

### Temporary access — default

1. In Grok Bot, connect to our hosted MCP endpoint and open the associated access-control webpage. A user who starts on the webpage receives the same account-binding flow.
2. Authenticate the Grok Bot connection and sign in/unlock Bitwarden in the webpage on the owner's trusted device, outside the agent-controlled Grok Bot browser. No local installation, terminal, CLI, container or manually copied pairing token is required.
3. Confirm both sides of the same connection: the authenticated Grok Bot account authorizes the Bitwarden source, and the Vault Owner authorizes that exact receiving account and permitted access on the webpage. Both confirmations bind one fresh challenge, owner, connection, source generation and scope; two unrelated confirmation buttons are insufficient.
4. The page shows **Access active while this page is connected**, the receiving account, permitted scope, pending decisions and a prominent **Disconnect** action. The user leaves it open while Grok Bot works. Switching tabs alone does not withdraw consent.
5. Closing the page, choosing Disconnect, locking the source or losing its live connection withdraws access. Abrupt loss is detected within the qualified lease bound rather than by a guaranteed browser-close callback.

Connection confirmation is separate from fresh approval for an individual credential release. The existing per-release approval requirement remains binding; the browser client is a proposed UserClient/approval surface requiring independent qualification. It is not a shipped Bitwarden app approval integration. Standing approvals, unattended release and a checkbox granting the whole vault are not introduced by this update.

### Persistent availability — explicit local CLI option

An owner who wants availability without an open page installs the project's local CLI, connects it through the same two-sided account-binding flow and leaves it running on a trusted device. Pairing is managed by the secure flow, without secrets copied through chat. The CLI supplies the vault-client role and live source authorization; the Worker supplies the same MCP endpoint and access controls. Reuse shared browser-safe protocol primitives where practical; an external `bw`/`aac` backend is not prescribed by this design or added as a dependency.

Persistent means available while that process is running, online and authorized to access an unlocked vault. Device sleep, process exit, vault lock, lost connectivity or revocation makes it unavailable. Persistent availability does not create permanent credential grants, remove fresh per-release approval or permit storage of a master password in the cloud. Source recovery must establish a current generation; old grants never revive merely because the CLI restarts.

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

No vault-unlocking material or released item is persisted in browser local/session storage, IndexedDB, Cache Storage, service workers, Worker storage, logs, traces or snapshots. The background owner worker, if needed, belongs to the page lifetime; an independently surviving service worker cannot keep access active. Browser history restoration must not revive an old access session. Owned-buffer wiping is best effort, not proof of complete JavaScript heap erasure. The operator still controls the delivered webpage code: this model reduces server custody but does not establish protection from malicious asset replacement or compromised owner devices.

Direct browser authentication/sync, cross-origin policy, KDF formats, second-factor challenges, API changes and SDK licenses require proof against supported Bitwarden targets. The internal Password Manager SDK is not a stable supported public dependency; the public Secrets Manager SDK is a different product. Use existing permissive cryptographic primitives and versioned protocol fixtures; do not invent cryptography, weaken account KDF settings, add an arbitrary HTTP proxy or silently fall back to a hosted unlocked vault. No new dependency or license exception is approved here.

## Access lifecycle and close semantics

The proposed access states are `disconnected`, `awaiting_confirmation`, `active`, `suspended` and `revoked`. These describe the owner-source access session, not a new credential-grant or website-authentication state machine. An authenticated MCP connector may remain installed while access is disconnected or suspended.

The security contract uses a **source-signed short live lease**, a unique generation, owner/account/receiver binding, fresh request correlation and expiry checks at dispatch and before each effect. Reuse the existing lease, epoch, outbox, revocation and effect-witness patterns instead of creating another credential job engine. The provisional qualification ceiling is **five seconds after the last accepted source liveness proof**, matching the existing short-permit profile. Browser/background behavior must be measured before that ceiling is advertised; it is not an implemented SLA. Heartbeat cadence is an implementation parameter subordinate to that ceiling and must be registered before activation.

| Event | Required result |
| --- | --- |
| Explicit Disconnect or observed source closure | Fence new work immediately, revoke the access generation, cancel pending unused work and request receiver-grant cleanup. Show cleanup pending if acknowledgment is missing. |
| Browser crash, network partition, laptop sleep or frozen tab | No new source releases are possible; server and receiver independently reject the old generation after the original lease expires. Do not rely on an alarm firing on time to enforce expiry. |
| Tab is merely hidden | Do not revoke solely on visibility. Continue only while authenticated application-level liveness is maintained; a frozen/mobile background page may become suspended. |
| Reload, browser history restore, reconnect or CLI restart | Fresh source generation and explicit owner re-enable/binding; no replay of approvals, automatic credential re-request or resurrection of old grants. |
| Another tab or source attempts takeover | Refuse implicit takeover. Explicit switching fences the old source before the new source can release items. |
| Credential was already released | Its authority is bounded by the minimum of original grant expiry, source lease and operation permit. Recheck after awaits and before input/submit; cleanup uncertainty keeps browser observations fenced. |
| Website submission already happened | Retain its real outcome or `SUBMISSION_UNKNOWN`; never retry automatically. Closing the access page does not undo submission or sign the destination website out. |

Browser close/unload delivery is unreliable, so physical tab closure cannot promise instantaneous remote revocation. A response emitted just before closure can remain in flight until the old permit expires. Describe the UX as access withdrawn on observed closure, with bounded expiry on abrupt loss. A **Disconnect** acknowledgment proves the server fence, not browser heap erasure or website logout.

## MCP and native browser boundary

The existing guidance-only companion and the proposed metadata-only integration remain valid limited profiles. They do not gain credential access from this document. This primary journey adds a proposed **authenticated access-coordination profile**: MCP can correlate a scoped login intent, wait/cancel that intent and return approved opaque outcomes only when the owner session and independently qualified native receiver/context are bound. It never returns a password, raw item ID or vault key, and exposes no arbitrary fill, Shell, clipboard, browser target selection or private Broker/CDP/authority proxy.

This profile intentionally extends the future metadata-only direction in [the earlier companion proposal](../adr/0028-authenticated-grok-companion-integration.md); it requires separate versioned schemas, identity/approval review and negative tests before any tool is added. Native fill retains the existing host/controller and receiver boundary. OAuth subject, MCP `clientInfo`, model-provided IDs and page text cannot establish trusted conversation/agent/browser/epoch identity. Without that identity or a qualified receiver, access coordination refuses delivery and reports unavailable; it must not return credentials to make the journey appear complete.

Secure source enrollment must bind the page/CLI and actual receiver through the two confirmed principals. Session-scoped source signing keys and receiver enrollment prevent mutable server metadata from substituting a receiver or extending the source lease. The exact trusted Grok Bot confirmation surface, enrollment/attestation and browser-safe vault API profile remain qualification work. Our webpage is not an official Bitwarden OAuth consent screen. No stock mobile approval, native provider registration or self-service extension installation is inferred.

## Owner control modes

The access-page step is anonymous session-secret mode. The unguessable session address is the only control. The connector does not know which Bitwarden account is present. Opening that address does not log in, unlock, pair, or approve a release. The handoff QR joins another browser to the same page shell; it does not publish the long-term address.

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

These are documentation sequencing recommendations. Implementation remains paused. There is no new runtime flag, deployed URL, dependency, schema migration or permission grant. Any implementation flag requires its configuration/docs and a real cleanup/graduation issue. Publication and account smoke remain separately authorized actions.

## Primary-source references and evidence limits

- [Cloudflare Worker WebCrypto](https://developers.cloudflare.com/workers/runtime-apis/web-crypto/) and [WebAssembly](https://developers.cloudflare.com/workers/runtime-apis/webassembly/) provide runtime building blocks, not a tested Bitwarden client.
- [Durable Object WebSockets](https://developers.cloudflare.com/durable-objects/best-practices/websockets/) support routing; a socket open at the edge does not prove that the owner page can still authorize a release.
- [Browser page-lifecycle limitations](https://developer.mozilla.org/en-US/docs/Web/API/Navigator/sendBeacon) explain why unload/close callbacks cannot enforce revocation alone.
- [Bitwarden encryption](https://bitwarden.com/help/what-encryption-is-used/) and [key derivation](https://bitwarden.com/help/kdf-algorithms/) describe client-side vault handling; [the internal SDK warning](https://github.com/bitwarden/sdk-internal) and its license must be checked before reuse.

These sources were inspected during design discussion on 2026-12-03. No real Bitwarden/Grok Bot account journey, browser API compatibility or lease-latency measurement was performed for this update.


## Current account-card interaction

The owner selected two steady account states: login and Disconnect. Access controls are hidden before successful local vault unlock and immediately after disconnect. First connection verification starts automatically after unlock and stays inline. The reusable account disconnect invalidates shared binding, pending approvals and source generations under a persisted account revision; it keeps the page for another login. Terminal revocation and source closure retain their distinct lifecycle semantics.
