# ADR-002: Extension receiver and opaque Fill Controller boundary

**Date**: 2026-12-02
**Status**: Proposed
**Revision**: DRAFT v4 target alignment; direction requested by the user, production activation unapproved.
**Technology Radar**: TRIAL
**Supersedes**: None
**Superseded by**: Proposed [ADR-016](0016-extension-backed-approved-item-autofill.md) for affected credential-placement choices; no acceptance implied.

## Context and Problem Statement

The v3 proposal chose a host-side `RemoteClient` and `SecretBytes` grant vault with raw CDP input (F1), reserving an extension backend (F2). That proposal enlarged the host plaintext trust surface. It is historical context, not the current delivery baseline. The user requested the request/approval/status/opaque-grant/extension-fill control flow reviewed in ADR-016.

A normal unlocked vault extension does not implement a restricted approved-item receiver. Stock Bitwarden remote-fill support is unverified; a project-owned managed receiver can be developed with sample items while platform and fresh-approval gates remain open.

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

The primary target is the restricted **Extension Credential Receiver** acting as Agent Access `RemoteClient`, decrypting approved items and retaining their transient memory inside the managed Chromium extension. The host-side **Fill Controller**, retaining `packages/fill-executor`, receives only opaque grant references and bounded receipts. It may use private CDP to reach the extension worker and trusted browser metadata; it never sends credential values or performs raw password typing.

Keep the model-facing `RequestBitwardenLogins` / `FillCredential` surface and original absolute grant TTL. One fresh approval releases one item for one origin-bound login workflow; intermediate steps may reuse that release only within the original TTL, and each new release needs a fresh approval. Persist operation intent before dispatch, make operations single-dispatch, and return `SUBMISSION_UNKNOWN` without replay after an uncertain submit.

The extension profile owns the target contract. Existing `FillBackend.fill(request, credential: SecretBytes)` and F1/F2 union stubs are implementation debt, not a working extension adapter. Migrate them to opaque commands in the implementation PRs. Unsupported receiver capabilities return `FEATURE_UNAVAILABLE`; unverified fresh approval returns `APPROVAL_POLICY_UNVERIFIED`. There is no automatic F1, CLI-stdout or full-vault-extension fallback.

## Consequences

The host API becomes smaller and uses opaque grants and receipts. Extension packaging, browser-safe protocol code, key bootstrap and observation isolation become explicit dependencies. The extension still handles plaintext inside the hosted browser; no claim of enclave-equivalent or whole-infrastructure secrecy is made. Local fixtures can proceed while real-vault activation remains disabled.

## Implementation Requirements

- [ ] Prove managed-browser installation, coexistence, private worker control, MV3 lifetime and browser-compatible protocol execution before implementation scheduling.
- [ ] Implement authenticated owner/browser/session-epoch commands, correlated request/status/grant receipts and receiver-only transient grants.
- [ ] Preserve exact origin/document/frame checks, exclusive browser control, observation suppression and residual-value quarantine.
- [ ] Test restart, revoke, expiry, lost receipts and no-host-plaintext canaries with the actual receiver.

## Related Decisions and References

- [ADR-016: extension-backed approved-item target](0016-extension-backed-approved-item-autofill.md) records the current direction and accepted clauses requiring supersession on acceptance.
- [Extension profile](../spec/13-extension-autofill-profile.md) owns operations, requirements and activation evidence.
- [Pinned transport](0001-agent-access-protocol-transport.md) retains Bitwarden PSK/Noise; [human approval](0004-human-in-the-loop-approval-ux.md) remains per release.
- [Cloudflare hosting](0013-cloudflare-first-production-infrastructure.md) remains the blind relay/metadata plane; its accepted body is immutable.
- [Provider dispatch](0009-credential-provider-abstraction-and-dispatch.md) keeps existing opaque tool handles.
