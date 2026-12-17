# ADR-042: Staging hosted owner-to-extension credential transport

**Date**: 2026-12-05
**Status**: Proposed; owner authorized implementation and staging qualification
**Technology Radar**: TRIAL
**Supersedes**: None
**Superseded by**: None

## Context and Problem Statement

The owner wants Grok Bot to install our Chrome extension, identify the required login fields, ask for a fill through MCP, and receive a bounded result without receiving credentials. The access page is the place to verify the receiving browser, select the local Bitwarden login, allow each actual fill and disconnect. The previous companion recorded approval decisions, and the delivery components encrypted selected fields, but these paths were not connected through the deployed owner page and extension.

The owner selected a trusted-agent-browser profile for this staging work. Grok Bot and the hosted control plane are trusted, including selection of the first invitation recipient. There is no extension/host attestation or independent protection against a malicious agent/service. The agent runtime and destination website can observe values inserted into their browser. This profile therefore promises that our MCP outputs and diagnostics contain no credentials; it does not promise that arbitrary privileged browser tools or destination scripts are unable to observe the DOM. The stronger protected native receiver still requires its independent broker, observation exclusion and cleanup evidence. Its requirements remain intact under [the browser isolation decision](0008-browser-cdp-control-plane-isolation.md) and [the protected extension profile](../spec/13-extension-autofill-profile.md).

The [owner-signed delivery proposal](0038-owner-signed-extension-delivery.md) supplies the selected-item cryptographic boundary. The [trusted-browser Docker proposal](0041-trusted-agent-browser-docker-qualification.md) qualifies disposable local browsers and a real vault. This decision adds an actual staging control path and explicit evidence boundaries. Staging qualification does not itself establish production Grok identity, physical-phone usability or live third-party website compatibility.

## Decision Drivers

- **Local owner consent**: Every actual credential fill must follow a fresh Allow fill action or an explicitly enabled current hosted fill allowance.
- **Selected-item custody**: Raw item identifiers and matching login names stay in the owner browser; only selected fields enter recipient ciphertext.
- **Honest browser trust**: Support the selected trusted profile without fabricating protected-host authority or universal DOM confidentiality.
- **Phone continuity**: Remember verified public receiver identity while retaining vault keys and release authority only in the current unlocked page generation.
- **Bounded operations**: Bind consent, immutable field selection, delivery and receipts to one operation with short original deadlines.
- **Cloudflare integration**: Reuse the staging Worker and Durable Object, typed browser-safe contracts and the existing narrow vault relay.
- **Independent qualification**: Allow installation, discovery, consent, encryption, lifecycle and the composed journey to fail in small independently runnable tests.

## Considered Options

### Option 1: Staging trusted-browser transport with local owner consent (Chosen)

- **Pros**: Exercises the requested installable extension and phone-page workflow, keeps secrets out of our MCP surface, and reuses bounded signed delivery.
- **Cons**: Trusts the served owner JavaScript, the hosted control plane, the agent browser runtime and destination page. Ordinary DOM input provides no protected observation guarantee.

### Option 2: Wait for first-party protected browser integration

- **Pros**: Can satisfy the stronger native profile with independently controlled observation exclusion and cleanup.
- **Cons**: Depends on host/platform capabilities outside the public extension and does not qualify the requested staging install journey today.

### Option 3: Unlock a standard full-vault extension in the agent browser

- **Pros**: Uses the provider's existing website compatibility and familiar extension UI.
- **Cons**: Places the unlocked vault in the agent browser, expands custody beyond one selected item, and does not implement this product's owner-page per-fill release boundary.

## Decision

We will qualify the hosted trusted-browser profile only when the existing `APP_ENV` equals `staging`. Its tools are `bitwarden_browser_pair`, `bitwarden_browser_accounts`, `bitwarden_browser_fields` and `bitwarden_browser_fill`. They carry bounded connection/request/operation handles, exact HTTPS origins, field modes and opaque discovery selections. They return only bounded pairing/discovery/outcome metadata. The independent protected `bitwarden_fill_request` profile and native activation gates retain their own requirements.

The owner-selected [single-code refinement](0043-single-code-enrollment-and-shared-connection-status.md) makes successful six-digit code acceptance the only human binding ceremony. It creates one enrollment grant lasting 120 seconds from acceptance; retries reuse the same one-use invitation and deadline. The owner page automatically validates the exact receiver receipt/pin, and the extension automatically acknowledges its own epoch-bound key. No manual fingerprint comparison or Approve browser action remains. Only public receipt/pin metadata may survive app switching; the raw invitation persists in the trusted control plane solely for retry until use, expiry or reset. Once the vault is unlocked and both sides are confirmed, the page creates a transient signing generation and enrolls that receiver. Exactly one source is current. Another page's current source is not silently replaced. Source identity is trusted control-plane authority; this flow is not an independently authenticated source-key SAS proof against a malicious hosted service.

Every actual fill requires a new local Allow fill gesture unless the owner explicitly enabled a current hosted fill allowance under the [owner-approved consent refinement](0045-hosted-fill-allowances-and-account-discovery.md). The page matches items under their saved supported URI policies, using the same rule during discovery and sealing, and requires every requested role in the selected item. The [saved-URI refinement](0044-saved-uri-policy-for-owner-selected-logins.md) defines companion Base domain default, port-sensitive Host and fail-closed unsupported modes. The destination binding itself remains an exact HTTPS origin. Several eligible items require an explicit local choice or current opaque account handle. Owner-local labels may include usernames to distinguish equal titles; usernames never enter MCP, hosted commands, status or logs. Option values are numeric local indexes; raw item identifiers never become DOM values or hosted command fields. Existing decision records, legacy restored allowances and notification clicks never authorize encryption; a newly enabled current fill allowance is separately revision-bound. Local consent commits the request, operation, origin, roles and original deadline before the page signals ready.

The human decision intent lasts at most 180 seconds. After readiness, the agent obtains current opaque field handles and commits its selection. The final binding has at most five seconds and includes source generation, receiver epoch, operation/request identity and actual browser tab/frame/document/origin. Only signed HPKE recipient ciphertext crosses the hosted delivery channel. TOTP seeds travel only inside that ciphertext and become current codes in the receiver. The browser rechecks its immutable field selection before input. Same-origin nested frames and open shadow roots are supported; unsupported cross-origin, opaque and inaccessible targets refuse.

On 17 December 2026 the owner approved the [Apple Account username step](../spec/03-prd.md#trusted-browser-docker-qualification). Chrome authenticates the direct frame relationship using parent and child document IDs. The account origin remains the consent and cleanup site. The signed binding names the actual child destination. The source checks saved URI rules independently for both origins before sealing. Neither a shared domain nor a model-supplied frame address authorizes delivery. The receiver checks the field inside the child and the corresponding point on the parent. Page scripts on the approved destination can still read the username.

The owner-authorized Google compatibility repair also admits script-owned inputs without a native form. Normal desktop Google sign-in exposes these inputs, whereas its headless-browser fallback uses native forms; testing only the fallback missed the incompatibility. Form-less inputs bind to their actual document or open shadow root, with that root supplying only an opaque grouping handle. They retain exact origin/document, visibility, focus, overlap, role, expiry and one-use checks. A native form association, unresolved explicit `form` attribute or changed root refuses input. Native form fields retain the same-origin explicit POST policy. Requiring a synthetic form would mutate the website's submission behavior; a Google-only exception would leave the same defect on other script-owned login pages. Admitting form-less inputs instead accepts that their JavaScript submission destination cannot be attested, consistent with this profile's existing trust in destination scripts. The protected native profile is unchanged.

```mermaid
flowchart LR
  M["MCP caller"] -->|"Opaque intent and field selection"| H["Staging Worker and Durable Object"]
  H -->|"Status and opaque field handles"| M
  H -->|"Public receiver identity and fill intent"| O["Owner page and local vault controller"]
  O -->|"Signed HPKE ciphertext"| H
  H -->|"Signed HPKE ciphertext"| E["Trusted Chrome receiver"]
  E -->|"Local selected-field input"| W["Destination website"]
```

This delivery channel does not replace the vault relay's separate trust boundary. The accepted [narrow relay policy](0034-narrow-vault-relay-for-the-access-page.md) still permits derived login credentials, vault session tokens and encrypted responses to transit its three fixed US/EU routes under no-storage/no-logging rules. It does not expose those calls through MCP or add public custom-server routing.

## Consequences

### Positive Consequences

- **Reviewable consent**: Browser pairing is separate from vault unlock and every actual credential release.
- **Small credential scope**: One selected item's requested fields are encrypted to one enrolled receiver and one operation.
- **Testable seams**: A failing discovery, pairing or lifecycle case can be repeated without repeating a real-vault journey.
- **Useful phone recovery**: Notifications may focus current hosted metadata; they cannot approve, restore a signing key or unlock the vault.

### Negative Consequences

- **Explicit trust**: The agent browser and website can observe inserted values. Installing this profile does not satisfy protected native secrecy requirements.
- **More owner interaction**: Each fill needs local consent or a current fill allowance; legacy decision allowances cannot skip it. Changed receiver identity requires a fresh code ceremony, never silent enrollment from an already unlocked vault.
- **Ephemeral availability**: Lock, pagehide, reset, disconnect, transport loss and source suspension fence pending matching/encryption and revoke signing authority. New unlock creates a new generation.
- **Compatibility limits**: Unsupported frame boundaries, changed forms/elements and expired selections require new discovery rather than a weaker fallback. Native forms require same-origin POST except for the [owner-approved unnamed login case](../spec/03-prd.md#trusted-browser-docker-qualification). On 2026-12-16 the owner approved selection after synthetic qualification when the top-level form omits method and destination, provides unambiguous login evidence and has no named controls or overrides. After synthetic Chrome tests, the owner also authorized a username-only variant with exactly two hidden named text areas and a single unnamed external “Continue with email” button linked to that unique form. Bind and recheck all four controls. No external input, named credential, password or override qualifies in this variant. Browser form serialization omits the unnamed input but can include the text areas. The trusted website can still read them or change the form. Revalidate throughout input and stop on changes. Form-less fields bind to their document or open shadow root and cannot acquire a native form owner. All fields require untransformed visible ancestors and a focused active tab, and `number` inputs are refused for TOTP; the [receiver limits table](../../packages/browser-receiver/README.md#which-fields-the-hosted-receiver-can-fill) explains each.

### Neutral Consequences

- Pairing may survive source closure through remembered public fingerprint metadata; private receiver keys and epochs remain transient.
- `filled` means the requested fields received input. It does not mean submission or successful website authentication. `input_unknown` requires checking the browser before retrying. Terminal receipts/history remain bounded and exclude credential values and item metadata.
- Disconnect prevents new releases; it does not undo a delivered value, erase destination script copies or end an existing website session.
- Passkey assertions, API-key unlock, product self-hosted vault routing and USB key removal control need separate integration and qualification.

## Implementation Requirements

### Immediate Tasks

- [x] Add strict hosted wire validators, a staging-only hub and metadata-only MCP methods.
- [x] Wire single-code receiver enrollment, saved-URI-policy local login choice and generation-fenced signed delivery without global release methods.
- [x] Build the trusted hosted extension, including field discovery, one-time preparation and bounded receipts.
- [x] Keep decision-only allowances distinct from fresh local credential consent and route hosted notification focus without automatic action.
- [x] Add a composed Docker command for the actual owner page, local Worker/DO and receiver transport with a real disposable vault.
- [ ] Bind deployed staging evidence to the exact source/artifact revision before reporting that environment qualified.
- [ ] Test the actual physical-phone and Grok installation/approval journey separately from scripted browser fixtures.

### Future Considerations

- [ ] Qualify production authentication and platform policy before enabling the staging profile elsewhere.
- [ ] Evaluate supported website/frame coverage from independent outcomes, not from successful local layout fixtures alone.
- [ ] Preserve the stronger native profile's independent broker and observation/cleanup evidence requirements.

## Related Decisions

- [Fresh approval in the native UserClient](0004-human-in-the-loop-approval-ux.md): remains the stronger profile's policy; the staging profile uses explicit local owner-page consent.
- [Browser/control-plane isolation](0008-browser-cdp-control-plane-isolation.md): protected observation requirements remain intact.
- [Cloudflare hosting](0013-cloudflare-first-production-infrastructure.md): supplies the Worker and Durable Object placement.
- [Owner-signed extension delivery](0038-owner-signed-extension-delivery.md): supplies transient source/receiver identity and bounded recipient ciphertext.
- [Browser admission and setup deadlines](0039-browser-admission-and-pairing-deadlines.md): keeps owner admission distinct from pairing and release.
- [Single-code enrollment and shared status](0043-single-code-enrollment-and-shared-connection-status.md): narrows setup to one code ceremony and keeps shared status separate from local custody.
- [Saved URI policy](0044-saved-uri-policy-for-owner-selected-logins.md): refines item eligibility without relaxing exact destination binding.
- [Mobile continuity and opt-in notifications](0040-mobile-confirmation-and-opt-in-web-push.md): permits metadata-only recovery without retaining vault access.
- [Trusted-browser Docker qualification](0041-trusted-agent-browser-docker-qualification.md): provides the local real-vault fixture and explicit evidence limits.

## References

- [Hosted protocol contracts](../../packages/common/src/hosted-delivery.ts)
- [Owner-local orchestration](../../packages/mcp-plugin/pairing-app/hosted-owner.ts)
- [Small-test and composed-journey matrix](../architecture/testing-strategy.md#hosted-delivery-tests-run-the-smallest-relevant-slice-first)

---

*This proposal connects selected-item delivery through staging while keeping local consent, browser trust and qualification evidence explicit.*
