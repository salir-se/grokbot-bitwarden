# ADR-032: Anonymous session-secret control, with a proposed Bitwarden passkey mode

**Date**: 2026-12-04
**Status**: Proposed
**Technology Radar**: ASSESS
**Supersedes**: None
**Superseded by**: In part by Accepted [ADR-033](0033-owner-approval-modes-and-time-boxed-allowances.md) for the fresh-approval-per-release clause while an owner-set allowance is active.

## Context and Problem Statement

The access page reached from the three-minute phone link is controlled by an unguessable session address. The browser stores that address locally, a WebSocket tracks open copies, and a handoff QR changes every 30 seconds so a second browser can join without publishing the long-term address. Opening the address does not log in to Bitwarden, unlock the vault, finish two-sided confirmation, or approve a credential release.

That is anonymous session-secret mode. The connector does not know which Bitwarden account is present. Anyone who later obtains the session address has the same control as the owner: they can open the page. A screenshot of the address bar, a synced browser profile, or a copied bootstrap link is enough. Closing the page withdraws new releases only while this mode has no stronger check.

The owner asked for more control than that bearer address. Bitwarden already has a login passkey that can authenticate the account and, when the authenticator supports the WebAuthn PRF extension and the owner enabled vault encryption for that passkey, decrypt the vault without typing the master password. That ceremony is a candidate for binding the access page to the Vault Owner. It is not built here.

Bitwarden documents three different passkey features. Only the login-and-unlock passkey is the candidate. A passkey saved inside the vault is for signing in to other sites. A FIDO2 credential used as two-step login is an extra step after the master password, and some authenticators cannot be both the login passkey and the two-step key. This product's Noise pairing token and a `BW_SESSION` value are neither of those passkeys. The access page is not an official Bitwarden OAuth consent screen.

## Decision Drivers

- **Owner control**: A leaked page address must not be enough to unlock or approve once a stronger mode exists.
- **Anonymous first step**: The phone-link page can be specified and tested before any Bitwarden account is bound.
- **No new cryptography**: Vault decryption stays inside Bitwarden's own client. This repository does not invent a KDF, PRF unwrap, or passkey protocol.
- **Secret boundary**: Passkey private keys, PRF output, the master password, the vault key, and session tokens stay off MCP, Grok Bot, chat, and Cloudflare.
- **Fresh approval**: Logging in or unlocking is only a prerequisite. Each credential release still needs its own human approval.
- **Honest product names**: Login passkeys, stored passkeys, and two-step security keys stay distinct.
- **Small current step**: The three-minute link, IndexedDB, WebSocket, and rotating handoff QR do not gain a passkey dependency.

## Considered Options

### Option 1: Keep the anonymous session address, and add Bitwarden's login passkey later (Proposed)

- **Pros**: The current page step stays testable. A later mode can require the owner's authenticator before unlock or approval. Revoking that passkey in Bitwarden withdraws future unlocks even if the page address leaked. Decryption remains Bitwarden's.
- **Cons**: Login with a passkey bypasses Bitwarden's own two-step login. PRF support differs by authenticator, so some owners still type a master password locally. The account must already have a master password, and an organization policy that requires single sign-on hides the passkey login. The mode needs a qualified browser client and must not be advertised early.

### Option 2: Register a new passkey for this product's own site

- **Pros**: A WebAuthn assertion on `gbb.salir.one` would reject a stolen URL without waiting for Bitwarden client qualification.
- **Cons**: It proves possession of a credential for our site, not possession of the Bitwarden account. Owners would reasonably confuse it with their Bitwarden passkey. Storing that credential inside the same vault creates a circle: the vault must already be unlocked to use the key that is supposed to unlock it.

### Option 3: Treat the page address as the permanent control

- **Pros**: No authenticator, no Bitwarden login, and no extra ceremony on the phone.
- **Cons**: The address is a bearer secret. The owner cannot name the Bitwarden account, cannot revoke a leaked address from Bitwarden's settings, and cannot stop a second browser that learned the address.

## Decision

Anonymous session-secret mode is the current access-page control. The unguessable session address is the only secret between the connector and the owner. The public install page does not list it. The rotating handoff QR carries a short-lived join code, not that address. Grok Bot is instructed not to repeat the address in chat. Opening the address does not unlock Bitwarden.

Passkey-controlled mode is proposed and is not implemented. When it is separately qualified, the owner's browser completes Bitwarden's official login-passkey ceremony before the page can unlock the vault or approve a release. If that passkey was created with vault encryption and the authenticator supports PRF, Bitwarden's client decrypts the vault locally. If it does not, Bitwarden asks for the master password locally. This product never receives the passkey private key, the PRF output, the master password, the vault key, or a Bitwarden session token.

A passkey login or vault unlock does not approve a credential release, does not mean the destination website is signed in, and does not finish two-sided confirmation. The authenticated Grok Bot account and the Vault Owner still confirm one fresh challenge. Each release still needs a fresh approval. Close, Disconnect, lock, and the five-second lease after the last accepted liveness proof continue to stop new releases. A handoff QR may open the page shell on a second browser; that browser must present the passkey before it becomes a live source.

Until that qualification exists, a release that depends on a hardware key, Google authentication, or Bitwarden Authenticator is still refused, and this product does not call those providers. No Bitwarden SDK, feature flag, or passkey ceremony is added by this record.

## Consequences

### Positive Consequences

- The phone-link step can ship its tests without claiming that a Bitwarden identity is bound.
- A later passkey mode gives the owner a revoke path in Bitwarden that a copied URL cannot satisfy.
- Vault decryption stays in the browser client the owner already trusts for Bitwarden login.

### Negative Consequences

- Anonymous mode remains weak against anyone who learns the session address.
- Bitwarden's passkey login skips two-step login. Owners who wanted that second step still have it only when they are not using the login passkey.
- PRF is not universal. A passkey can authenticate and still leave the vault locked until the master password is entered locally.
- Qualifying the official client is a prerequisite. A homegrown unwrap would violate the decision.

### Neutral Consequences

- Stored passkeys and FIDO2 two-step keys remain Bitwarden product features and are not this mode.
- The current public companion still returns guidance, redaction, and, when the page step is deployed, the anonymous link. It does not unlock a vault.

## Implementation Requirements

### Immediate Tasks

- [x] Record anonymous session-secret mode as the current access-page control in the product requirements, acceptance stories, and this decision.
- [ ] Keep passkey-controlled mode out of the install page, the pairing reply, and any deployed Worker until the qualification below exists.

### Future Considerations

- [ ] Qualify Bitwarden's web login-passkey ceremony, including a PRF-capable authenticator and an authenticator without PRF, on a disposable account. Do not add an unreviewed SDK or a custom key-derivation step.
- [ ] Prove that a copied session address can open only the page shell, and that unlock and approval wait for a successful Bitwarden passkey assertion in that browser.
- [ ] Prove that the assertion, PRF output, master password, vault key, and session token are absent from MCP results, logs, URLs, and chat.
- [ ] Prove that passkey login and vault unlock do not satisfy fresh per-release approval and do not mark a destination site signed in.

## Related Decisions

- **ADR-004**: Fresh human approval stays the authority for each release. A passkey unlock is not that approval.
- **ADR-014**: Metadata and permission-gated release stay separate. Passkey control does not return a secret through MCP.
- **ADR-028**: The public companion stays non-secret until a later profile is qualified.
- **ADR-029**: The owner page remains the default source, and the local CLI remains the explicit persistent source. This decision adds the control strength of that page, not a new source.

## References

- [Log in and unlock with passkeys](https://bitwarden.com/help/login-with-passkeys/)
- [Autofill passkeys, including the three passkey features](https://bitwarden.com/help/storing-passkeys/)
- [Passkey two-step login](https://bitwarden.com/help/setup-two-step-login-fido/)
- [Passkeys for decryption (PRF)](https://contributing.bitwarden.com/architecture/deep-dives/passkeys/implementations/relying-party/prf)

---

*Anonymous session-secret mode is the current access-page control. A Bitwarden login passkey is the proposed stronger control and is not implemented.*
