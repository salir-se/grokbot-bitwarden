# ADR-043: One confirmation code for hosted enrollment and shared connection status

**Date**: 2026-12-05
**Status**: Proposed; owner authorized implementation and staging qualification
**Technology Radar**: TRIAL
**Supersedes**: None; refines the Proposed staging profile only
**Superseded by**: None

## Context and Problem Statement

The phone journey asked the owner to unlock Bitwarden, relay a six-digit code, then compare a long receiving-browser fingerprint and approve again. The owner selected code acceptance as the single human binding ceremony. They trust Grok Bot and the hosted control plane to select the first receiving browser. The product must keep credentials out of MCP/chat without suggesting that this ceremony authenticates a browser independently of those trusted parties.

Several access pages can belong to the same paired connection through tabs or QR admission. Showing login on a passive copy while another copy supplies vault access confuses connection status with local key custody. All copies need the shared Connected/Disconnect card, while only a locally unlocked source can match items or seal credentials. Neither this refinement nor sharing status changes the stronger native isolation profile or the accepted historical confirmation decision.

## Decision Drivers

- **One understandable setup**: Successful acceptance of the six-digit code completes human confirmation.
- **Bounded enrollment**: Confirmation authorizes exactly one recipient within a fixed 120-second window.
- **Explicit trust**: The selected Grok runtime and hosted control plane determine the first recipient.
- **Local custody**: Shared status must never distribute vault keys or pretend a passive controller is unlocked.
- **Fresh release consent**: Each fill still needs local Allow fill, regardless of setup or allowances.
- **Recoverable retries**: Repeated installation instructions must reuse the current invitation without renewing authority.

## Considered Options

### Option 1: Single-code enrollment with automatic key acknowledgement (Chosen)

- **Pros**: Removes the second comparison ceremony, preserves exact recipient binding and has an explicit one-use deadline.
- **Cons**: Relies on the trusted agent/control plane to deliver the invitation to the intended first browser.

### Option 2: Manual full-fingerprint comparison on both devices

- **Pros**: Gives an attentive owner a separate opportunity to compare recipient identity.
- **Cons**: Adds substantial phone friction and does not by itself attest the extension or protect against the trusted service serving malicious owner code.

### Option 3: Enroll any receiver whenever the vault is unlocked

- **Pros**: Simplifies reconnect and installation ordering.
- **Cons**: Creates standing replacement authority unrelated to an explicit ceremony and permits late or substituted recipients.

## Decision

We will mint one enrollment grant only after the current six-digit challenge is accepted successfully. It binds the confirmation identity, connection, account revision and original acceptance time. Its expiry is exactly 120 seconds after acceptance. `bitwarden_browser_pair` may issue one short-lived invitation from that grant; retries reuse the same invitation and deadline. Enrollment consumes the grant before recipient activation. The grant/receipt and exact receiver offer bind the recipient epoch and public key. The extension acknowledges its own key automatically; the owner page validates the receipt and pins it automatically. No manual fingerprint comparison or Approve browser action remains.

The raw invitation is retained by the trusted hosted control plane only to support retries until use or expiry, then cleared; reset also clears it. It is not a vault key or release approval. A consumed or expired grant, receiver reset/loss or replacement requires a fresh code ceremony, currently reached by Disconnect and reconnecting Bitwarden. Reconnect and retries cannot silently extend the grant. Private recipient keys and owner signing keys remain transient in their respective browsers.

Copies of one connection show Connected when the authoritative room reports an unlocked source, including `unlocked`, `awaiting_confirmation` and `active`. A passive copy states that another page holds the vault access; it does not derive keys or send an unlock report. Its background/lock path withdraws only its own source. Account Disconnect from any copy fences local work and resets all copies to login under a new revision. Unrelated connections never inherit that status or authority. A locally locked copy cannot Allow a credential release.

This profile trusts Grok Bot, its browser/runtime and the hosted control plane, including the first agent-selected recipient. There is no extension/host attestation or independent protection against a malicious agent/service. Signed recipient ciphertext protects the selected payload in transit; it does not make an untrusted destination page or privileged agent browser unable to observe inserted values. Fresh local Allow fill remains mandatory for each release.

## Consequences

### Positive Consequences

- **Less phone friction**: One code ceremony replaces a second manual comparison.
- **Bounded authority**: Retry, hibernation and concurrent enrollment cannot create a second grant or extend its original deadline.
- **Consistent status**: Every admitted copy can see and disconnect its own shared connection.

### Negative Consequences

- **Trusted first recipient**: An agent or service that misroutes enrollment is outside this profile's protection.
- **Fresh setup after reset**: Receiver replacement requires another code instead of automatic vault-unlocked enrollment.
- **Source availability**: A remote Connected card does not provide local keys or local release capability.

### Neutral Consequences

- Shared connection metadata is distinct from key sharing and per-fill consent.
- Protected native enrollment/isolation requirements remain separate.
- Current staging implementation must be deployed and tested at its actual revision before claiming live qualification.

## Implementation Requirements

### Immediate Tasks

- [x] Bind a strict enrollment grant/receipt to code acceptance, revision, exact recipient offer and original expiry.
- [x] Serialize enrollment and preserve confirmation/grant consistency across asynchronous storage and room reconstruction.
- [x] Remove manual comparison controls and automatically validate both ends' receipt/key acknowledgement.
- [x] Cover shared cards, passive-copy locking, global reset and stale snapshots with client and real Chrome regressions.
- [ ] Qualify the deployed one-code journey and the actual phone/Grok interaction separately.

### Future Considerations

- [ ] Revisit authenticated recipient selection if the product adopts an untrusted-agent/service threat model.
- [ ] Qualify receiver replacement UX without creating standing enrollment authority.

## Related Decisions

- [Historical two-sided code binding](0035-two-sided-binding-confirmation-code.md): accepted body remains unchanged; its code becomes the sole human ceremony in this hosted refinement.
- [Browser admission and setup deadlines](0039-browser-admission-and-pairing-deadlines.md): QR admission adds a copy, not a new receiver grant or source key.
- [Mobile continuity](0040-mobile-confirmation-and-opt-in-web-push.md): preserves the original pending challenge without vault persistence.
- [Staging hosted transport](0042-staging-hosted-owner-extension-transport.md): retains selected-item encryption and fresh local Allow fill under explicit browser/service trust.

## References

- [Canonical enrollment grant and receipt](../../packages/common/src/hosted-delivery.ts)
- [Room confirmation authority](../../packages/mcp-plugin/src/pairing-room.ts)
- [Hosted enrollment serialization](../../packages/mcp-plugin/src/hosted-delivery.ts)
- [Shared card regression](../../packages/mcp-plugin/test/pairing-page.browser.test.ts)

---

*One accepted code authorizes one bounded hosted receiver enrollment; shared status never shares vault custody.*
