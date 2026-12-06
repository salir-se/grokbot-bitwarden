# ADR-038: Owner-signed selected-item delivery to an enrolled browser receiver

**Date**: 2026-12-04
**Status**: Proposed; implementation building blocks exist, hosted activation remains unqualified
**Technology Radar**: TRIAL
**Supersedes**: None
**Superseded by**: None

## Context and Problem Statement

The owner demonstrated installation of a Chrome Web Store extension in a Grok Bot browser and selected a journey in which Grok Bot requests field roles through MCP, while an extension receives and inserts encrypted Bitwarden login material. The existing public companion records approvals but delivers no credential. Installation evidence removes one uncertainty; it does not establish a private browser-control channel, trusted operation identity, or exclusion of the model's DOM, screenshot, accessibility, network, and Shell observations.

Chrome content scripts have isolated JavaScript variables but share the destination DOM. A real Chromium component test demonstrates that a page input listener can copy an inserted password. Clearing the input afterward cannot erase those copies. Therefore ordinary extension installation alone cannot satisfy the existing requirement that credentials are unavailable to Grok Bot's observation tools.

The owner approved an implementation roadmap covering receiver installation, pairing, bounded MCP fill requests, encrypted username/password/TOTP delivery, lifecycle tests, and a separate passkey design/proof. No production activation, marketplace publication, or weaker observation boundary is implied.

## Decision Drivers

- **Selected-item custody**: Only the owner's page and enrolled receiver handle the selected plaintext item; the model and coordinator receive metadata.
- **Independent identity**: A source, recipient, conversation, browser, document, and origin cannot be chosen or replaced using model arguments.
- **Revocation**: Lock, disconnect, replacement, expiry, and restart stop outstanding work.
- **Single dispatch**: Retries and lost receipts never cause repeated credential input.
- **Existing cryptography**: Reuse the repository's HPKE, signed metadata, secret buffers, origin checks, and RFC TOTP implementation.
- **Honest capabilities**: An installed artifact, an approval, input, and website sign-in remain separate observations.
- **Deployable review**: UI and cryptographic components can be reviewed while external platform integration is unresolved.

## Considered Options

### Option 1: Enrolled restricted receiver and independently protected host integration (Chosen)

- **Pros**: Preserves approved-item custody, authenticated context, source expiry, and model observation exclusion. Reuses the existing host/receiver trust boundaries.
- **Cons**: A live Grok Bot integration needs a private host adapter and independently enforced browser observation controls. Self-service extension installation supplies neither automatically.

### Option 2: Self-installed extension with ordinary DOM autofill

- **Pros**: Can fill ordinary web forms without a first-party host adapter and can keep credential values out of MCP results.
- **Cons**: Browser automation can read input values or page copies. This fails the selected confidentiality requirement and is not activated for real credentials.

### Option 3: Unlock the official Bitwarden extension in the agent browser

- **Pros**: Reuses Bitwarden's existing form and passkey integration.
- **Cons**: Places whole-vault access in the agent environment and bypasses this product's approved-item delivery boundary. It does not qualify model observation isolation.

## Decision

We implement a separate extension access-coordination capability using owner-signed, HPKE-sealed selected-item envelopes. The binding includes the connection, source generation, receiver epoch, approval request, single operation, actual tab/frame/document/origin, exact field mask, and an absolute lifetime of at most five seconds. Source approval is consumed before asynchronous encryption; receiver replay reservation occurs before asynchronous decryption.

The owner compares the full fingerprint of the receiver offer, including its epoch. The receiver pins the source key through trusted host enrollment. Neither a public popup message nor a model-supplied capability flag can enroll a source or authorize input. The public installable artifact exposes its public offer and reset action only and reports protected fill unavailable. Its current worker has no public bind/fill ingress or network transport.

The optional `bitwarden_fill_request` MCP capability requires `companion:fill:request`, authenticated trusted conversation/agent/browser context, and a private `ExtensionFillPort`. The default public deployment has no such port and does not advertise the tool. A coordinator requires an independently provided atomic durable operation journal and enrolled source/receiver ports; it sees only opaque operation metadata and encrypted envelopes. These ports are integration contracts, not implemented hosted WebSocket or native-host adapters.

The receiver generates TOTP locally from the approved seed with the existing implementation. The DOM engine independently selects unambiguous fields and validates HTTPS origin, same-origin ancestors, field visibility/types, form destination, and live authorization before every effect. It never submits a form through this new role-based input operation. A trusted broker must exclude competing observations and preserve quarantine after possible input; input cleanup alone does not reopen observations.

Website passkeys use WebAuthn requests and assertions, never a form-field value. Their private keys stay owner-side. The current capability probe proves only Chrome proxy attachment/detachment, not a qualified signer; [the website-passkey design](../architecture/website-passkeys.md) records origin, challenge, verification, counter, cancellation, and coexistence requirements.

## Consequences

### Positive Consequences

- The actor-composition integration test exercises MCP authorization, one owner-approved encrypted release, receiver consumption, bounded metadata, idempotent retry, and lost-receipt uncertainty.
- Actual Chromium tests cover extension loading/restart and username/password/TOTP field insertion with unsafe-target refusals.
- Lock during asynchronous Bitwarden work can no longer restore a revoked unlock generation.

### Negative Consequences

- This change does not make ordinary self-installed Grok Bot Chrome a qualified confidential-fill environment.
- The owner-page UI and live transport do not yet invoke the new source delivery session. A real host adapter, durable journal, authenticated enrollment/relay, and post-login continuation remain required.
- The passkey signer, Bitwarden login-passkey ceremony, and Chrome Web Store publication remain unavailable.

### Neutral Consequences

- The existing public decision-record tools and local sealed native receiver retain their contracts.
- The install/access pages use the owner-selected Bitwarden visual theme while keeping this product's own identity and supported controls.

## Implementation Requirements

### Immediate Tasks

- [x] Add source-signed delivery bindings, receiver replay/expiry checks, and source-side selected-item sealing.
- [x] Add authenticated MCP access-coordination and a private actor coordinator with fixed metadata outcomes.
- [x] Build an installable enrollment artifact and exercise real Chrome loading, popup, and restart.
- [x] Exercise selected username/password/TOTP fields in real Chromium and retain the observer-exposure regression.
- [x] Add the separate website-passkey capability probe and design.
- [ ] Implement and qualify live owner-page/receiver enrollment and ciphertext transport.
- [ ] Supply a real private host adapter and independent durable operation journal.
- [ ] Prove Grok Bot observation exclusion, authenticated runtime binding, and protected post-login continuation.
- [ ] Qualify the exact install/update/distribution artifact before marketplace publication or live activation.

### Future Considerations

- Qualify website-passkey assertions separately, preserving genuine user-presence/verification and counters.
- Add supported organization/cipher-key profiles without weakening current refusal behavior.

## Account card refinement selected by the owner

The access page uses login → Disconnect → login as its two steady account states. Local key custody controls the presentation: successful local unlock immediately reveals Disconnect and the access-control card, while a room snapshot alone cannot reveal those controls. Initial connection verification starts automatically and its human-read code stays inline.

The account-card action sends `account.disconnect`, distinct from terminal `disconnect` and page-close `lock`. It clears binding, identity label, challenge, allowances and requests while retaining the reusable page. A persisted `accountRevision` fences old page commands and snapshots and invalidates every current source generation. Missing revision denotes legacy zero; malformed persisted revisions fail closed. Reset intent survives transport reconnection, and the next login waits until it is acknowledged. Terminal revocation cannot be undone by this action.

This owner-selected interaction refines the older separate Lock / Approve / terminal Disconnect presentation; the accepted historical decisions retain their original text. Website credential release and receiver qualification boundaries remain unchanged.

The owner additionally requested distinctive typography: bundled Apache-2.0 Roboto Slab display and Roboto Condensed text faces replace installed-font defaults. The public assets retain source/output hashes and complete notices, and both page builds serve the same bytes from their own origin under the existing CSP boundary.

## Related Decisions

- [Restricted extension custody and opaque controller](0016-extension-backed-approved-item-autofill.md) defines the destination secret boundary.
- [Independent enrollment and live leases](0020-independent-receiver-enrollment-and-live-leases.md) keeps mutable metadata from creating authority.
- [Primary owner-page source journey](0029-browser-session-primary-and-local-cli-access.md) defines temporary access and separate receiver qualification.
- [Owner-controlled allowances](0033-owner-approval-modes-and-time-boxed-allowances.md) may skip a prompt, but never create access or invent WebAuthn verification.
- [Browser-local Bitwarden unlock](0036-unlocking-bitwarden-on-the-access-page.md) owns vault keys and source-side decryption.
- [Decision-record tools](0037-owner-verified-login-requests-and-approval-modes.md) remain separate from credential input.

## References

- [Chrome content-script isolation and shared DOM](https://developer.chrome.com/docs/extensions/develop/concepts/content-scripts)
- [Chrome WebAuthn proxy API](https://developer.chrome.com/docs/extensions/reference/api/webAuthenticationProxy)
- [Web Authentication specification](https://www.w3.org/TR/webauthn-3/)

---

*Encrypted selected-item delivery is implemented as separately gated components; ordinary extension installation is not proof of confidential browser input.*

## Owner-requested TOTP qualification refinement, 2026-12-05

The owner-signed extension-fill profile generates TOTP inside the receiver only from an approved validated Base32 seed or otpauth://totp URI. It refuses bare precomputed digits because this profile has no trustworthy code-expiry metadata; legacy credential profiles retain their independent format contract. Receiver counter/operation deadlines, origin, recipient and single-consumption fences apply. Disposable PBKDF2 and Argon2id Vaultwarden actor tests cover encrypted seed sync, real source unlock and owner signing/HPKE through receiver-local generation and bounded MCP metadata, including idempotency and source lock. These fixture broker/journal tests do not qualify the actual Grok host or public transport.
