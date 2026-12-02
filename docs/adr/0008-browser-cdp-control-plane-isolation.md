# ADR-008: Managed browser and extension control-plane isolation

**Date**: 2026-12-02
**Status**: Proposed
**Revision**: DRAFT v4 target alignment; direction requested by the user, production activation unapproved.
**Technology Radar**: TRIAL
**Supersedes**: None
**Superseded by**: Proposed [ADR-016](0016-extension-backed-approved-item-autofill.md) for affected credential-placement choices; no acceptance implied.

## Context and Problem Statement

The v3 F1 proposal isolated CDP so a host daemon could type credential values without agent interception. Raw CDP password typing is no longer the baseline. Its underlying threat remains: agent Shell, generic CDP, page listeners, DOM and screenshot access can expose a credential after an extension fills it.

Extension installation alone does not establish secrecy. The hosted browser and receiver remain Grok Bot infrastructure, and a full unlocked vault client could expose substantially more than one approved item.

## Decision Drivers

- Fresh human approval for each release, no standing approval cache.
- No credential plaintext in host orchestration, backend or model outputs.
- Authenticated owner/browser/session binding and exact origin enforcement.
- Original TTL, single-dispatch fill and conservative restart/revocation handling.
- Reusable Cloudflare relay/metadata and pinned Bitwarden PSK/Noise protocol.
- Capability evidence before production schedule or activation claims.

## Considered Options

1. **Restricted receiver and opaque controller (chosen target):** removes host credential handling; requires managed extension, key bootstrap and isolation evidence.
2. **Host decrypts, extension only fills:** reuses v3 key/transport code but violates the chosen host-plaintext boundary; requires a separate explicit decision.
3. **Raw CDP F1 or waiting only for stock support:** the former diverges from the requested flow; the latter needlessly blocks sample receiver/contract work. Neither is the delivery baseline.

## Decision

Keep browser/CDP/profile/extension controls outside agent Shell and generic tool access. Only the authenticated host Fill Controller and Browser Broker may reach the managed receiver's private control channel and trusted browser metadata. Private CDP can control the extension worker but must never carry credential values or execute password typing. Page scripts and arbitrary extension messages cannot invoke privileged commands.

The broker establishes exclusive control and suppresses screenshot, DOM, accessibility and event observations before secret input. The receiver binds each operation to authenticated owner/session epoch, a real Chrome tab ID, document generation, frame and exact HTTPS origin; a CDP target ID is not a Chrome tab ID. Revalidate before each input/submit and stop on navigation, expiry or revocation.

Keep values sensitive while residue remains, including `submit:false` and failures. Resume inspection only after a bounded cleanup receipt; if receiver loss prevents verification, quarantine or discard the affected browser context. Report only bounded outcomes. `submitted` does not prove the website signed in. Existing 1Password and Vault behavior must not regress.

## Consequences

The host API becomes smaller and uses opaque grants and receipts. Extension packaging, browser-safe protocol code, key bootstrap and observation isolation become explicit dependencies. The extension still handles plaintext inside the hosted browser; no claim of enclave-equivalent or whole-infrastructure secrecy is made. Local fixtures can proceed while real-vault activation remains disabled.

## Implementation Requirements

- [ ] Prove supported hosted-browser extension install/update/coexistence and private worker control.
- [ ] Deny Shell, profile, raw CDP, extension-debug and page-message access to privileged receiver operations.
- [ ] Test races involving navigation, focus, concurrent fills/observations, expiry, disconnect and worker loss.
- [ ] Run real receiver canaries across model-visible screenshots, DOM, accessibility, events, diagnostics and persistent artifacts.

## Related Decisions and References

- [ADR-016: extension-backed approved-item target](0016-extension-backed-approved-item-autofill.md) records the current direction and accepted clauses requiring supersession on acceptance.
- [Extension profile](../spec/13-extension-autofill-profile.md) owns operations, requirements and activation evidence.
- [Pinned transport](0001-agent-access-protocol-transport.md) retains Bitwarden PSK/Noise; [human approval](0004-human-in-the-loop-approval-ux.md) remains per release.
- [Cloudflare hosting](0013-cloudflare-first-production-infrastructure.md) remains the blind relay/metadata plane; its accepted body is immutable.
- [Provider dispatch](0009-credential-provider-abstraction-and-dispatch.md) keeps existing opaque tool handles.
