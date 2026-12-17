# ADR-044: Preserve saved URI policy when selecting and sealing Bitwarden logins

**Date**: 2026-12-05
**Status**: Proposed; owner authorized implementation and staging qualification
**Technology Radar**: TRIAL
**Supersedes**: None; refines the Proposed staging profile only
**Superseded by**: None

## Context and Problem Statement

A login saved for one Docker subdomain may legitimately be used on another when its Bitwarden URI rule uses Default or Base domain. The staging owner matcher previously required exact origin and lost each saved URI's match mode. Inferring a site from an item name or borrowing TOTP from another entry would conceal this defect and weaken the selected-item boundary.

The receiver attests an exact HTTPS origin, not the current full URL path. The source can therefore evaluate Base domain and Host rules, but cannot faithfully evaluate Starts with, Exact URL or Regular expression rules. Discovery and sealing must use the same policy so an item cannot become eligible through one path after being refused by the other. Registrable-domain comparison also needs the full public suffix list, including private suffixes.

## Decision Drivers

- **Saved-policy fidelity**: Keep each decrypted URI and its numeric match mode together.
- **One eligibility rule**: Discovery and final sealing must agree.
- **Sufficient evidence**: Refuse rules requiring URL information the receiver does not attest.
- **Tenant isolation**: Private suffixes must prevent unrelated hosted tenants from sharing a registrable domain.
- **Selected-item consent**: Required fields must exist in the exact locally chosen item.
- **Dependency discipline**: Use one pinned permissively licensed parser rather than maintaining a suffix subset.

## Considered Options

### Option 1: Structured URI rules with supported origin-based modes (Chosen)

- **Pros**: Supports common subdomain logins, preserves Host/Never restrictions and fails closed for unsupported policies.
- **Cons**: Refuses legitimate path-sensitive rules until full target-URL attestation is available.

### Option 2: Exact-origin matching for every saved URI

- **Pros**: Simple and easy to explain.
- **Cons**: Rejects intended Base domain matches and fails to represent users' saved policies.

### Option 3: Ignore saved match modes or infer domains from item names

- **Pros**: May find more apparent matches.
- **Cons**: Overrides Never/Host, guesses authorization from display text and can release a different item than the owner intended.

## Decision

We will retain owner-local structured `{uri, match}` metadata during vault decryption and apply the same matcher in discovery and final sealing. Default (`null`) uses this companion's Base domain behavior, as does Base domain (`0`). The companion does not import another Bitwarden client's custom default setting. Host (`1`) compares hostname and port. Never (`5`) refuses. Starts with (`2`), Exact (`3`) and Regular expression (`4`) refuse because an origin alone cannot prove their full-URL condition. Missing, malformed and unsupported URI rules cannot authorize a login.

On 17 December 2026 the owner approved an exception for organization sign-in on shared identity providers. Separate customers can occupy sibling hosts under one registrable domain. For `onelogin.com` and the [Okta organization domains](https://login.okta.com/auth/) (`okta.com`, `okta-emea.com`, `okta-gov.com`, `okta.mil`, `oktapreview.com`), including their subdomains, we apply Host matching to Default and Base domain rules as well. This limits both discovery and sealing. Other modes keep their existing restrictions. A separate custom domain outside those suffixes still follows the saved policy. The popup accepts a user-entered address so the owner source never has to disclose a list of saved organization URLs to the receiver or agent.

We will use MIT-licensed `tldts` pinned to `7.6.4`, including the full private public-suffix list. Saved web URIs may omit a scheme or use HTTP for matching, but the actual destination remains a validated exact HTTPS origin. Host policy remains port-sensitive; matching a base domain does not relax the final receiver's exact origin/tab/frame/document binding.

The locally selected item must contain every requested nonempty field. Names are display text only. A second saved URI with Default/Base domain may make a login eligible even if its first URI does not; a URI-free entry cannot qualify from its title. A selected entry without TOTP cannot satisfy TOTP, and another entry's seed is never combined with it. Multiple eligible items still require explicit owner choice and each actual release still needs fresh Allow fill.

## Consequences

### Positive Consequences

- **Useful subdomain support**: A saved Hub URI can authorize a Docker login origin under its Base domain rule.
- **Consistent refusal**: Discovery and sealing enforce the same policy and requested roles.
- **Broader suffix correctness**: Public and private hosted-domain boundaries use one reviewed parser.

### Negative Consequences

- **Partial compatibility**: Three path-dependent saved modes remain unavailable.
- **Default limitation**: Per-client custom default preferences are not synchronized into this companion.
- **Dependency maintenance**: The pinned parser and suffix data require reviewed upgrades and bundled notices.

### Neutral Consequences

- Owner-local matching metadata never becomes MCP item discovery or a credential-release grant.
- The destination origin remains exact even when saved-item eligibility uses Base domain.
- Local matcher/Docker evidence is distinct from Bitwarden Cloud or a real public website's authentication.

## Implementation Requirements

### Immediate Tasks

- [x] Preserve supported numeric URI policy metadata through personal-item decryption.
- [x] Reuse the matcher for finding and sealing items; cover multiple URIs, malformed values, private suffixes, Host ports and Never.
- [x] Pin `tldts` and keep its permissive license/notice qualification in the existing gate.
- [ ] Record the deployed revision's real-vault hosted journey with multi-URI username/password and missing-TOTP refusal.

### Future Considerations

- [ ] Add path-sensitive policy modes only with a reviewed full-URL attestation contract.
- [ ] Qualify importing a user's actual default URI preference before claiming full client preference parity.

## Related Decisions

- [Page-local vault unlock](0036-unlocking-bitwarden-on-the-access-page.md): keeps decrypted URI metadata in the owner's browser; accepted body remains unchanged.
- [Owner-signed selected-item delivery](0038-owner-signed-extension-delivery.md): seals only approved fields of the chosen item.
- [Staging hosted transport](0042-staging-hosted-owner-extension-transport.md): this refinement replaces its blanket exact-origin eligibility rule, not its exact destination binding.
- [Single-code enrollment](0043-single-code-enrollment-and-shared-connection-status.md): setup authority remains separate from item eligibility and release consent.

## References

- [Saved URI matcher](../../packages/common/src/bitwarden/uri-match.ts)
- [Origin and private suffix validation](../../packages/common/src/origin.ts)
- [Owner discovery and sealing](../../packages/mcp-plugin/pairing-app/unlock/controller.ts)
- [URI policy regression suite](../../packages/common/test/bitwarden/uri-match.test.ts)

---

*Saved URI rules determine item eligibility consistently; the selected item's fields and exact receiving origin remain independently enforced.*
