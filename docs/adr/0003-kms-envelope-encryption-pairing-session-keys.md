# ADR-003: Receiver-bound bootstrap and encrypted connection keys

**Date**: 2026-12-02
**Status**: Proposed
**Revision**: DRAFT v4 target alignment; direction requested by the user, production activation unapproved.
**Technology Radar**: TRIAL
**Supersedes**: None
**Superseded by**: Proposed [ADR-016](0016-extension-backed-approved-item-autofill.md) for affected credential-placement choices; no acceptance implied.

## Context and Problem Statement

The v3 proposal placed KMS unwrap permission and active Agent Access keys in the host Fill Executor. That placement is historical. Persistent identity seeds, pairing PSKs and Noise state still need a secure owner, encrypted persistence and independent restore/revocation authority, but moving credential decryption into an extension requires a separately reviewed bootstrap path.

Changing the fill boundary does not by itself prove browser key custody, artifact identity or safe MV3 restart behavior. A mutable D1 authorization row is insufficient authority to unwrap a key.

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

The Extension Credential Receiver is the target Agent Access endpoint and approved-item decryptor. The Fill Controller and Cloudflare services must not gain approved credential plaintext by provisioning or recovering that endpoint. Specify and validate secure PSK ingress, receiver identity/artifact pinning, owner/connection/purpose/key-version-bound envelopes, and how usable session keys reach only the managed receiver before real-vault use. Production KMS identity and persistence remain capability gates, not an already implemented browser API.

Retain encrypted connection metadata/key envelopes where configured, per-connection CAS/state versions, post-handshake PSK erasure, fail-closed desynchronization/re-pairing and regional storage. Retain the five-second live revocation goal: fence new use before cleanup; if cleanup is unconfirmed, report pending and preserve only minimal encrypted recovery material needed to finish revocation. Never describe deleting live rows as backup destruction. Recovery requires independently authoritative revocation evidence outside the restored snapshot; unknown authority fences use.

The historical key-lifecycle concerns still apply in the qualified receiver implementation: erase persisted `psk_enc` after a successful Noise handshake, never reuse the PSK to conceal a rolled-back session, and map unrecoverable Noise desynchronization to revocation/re-pairing (`noise_desync`, surfaced as `reconnect_required`). A transient KMS outage is not proof of revocation; refuse operations requiring unavailable key recovery without inventing credential access or erasure success. Pin actual rekey/codec behavior to the released protocol rather than copying the old host implementation mechanically.

A receiver/controller restart fences old grants and protocol request IDs. Credential payloads are never reconstructed from storage. `SecretBytes` remains useful for existing key code and fixtures; it does not prove complete Chromium heap erasure. No requirement here imports 1Password OAuth, Nitro Enclaves or its KMS topology into Bitwarden.

## Consequences

The host API becomes smaller and uses opaque grants and receipts. Extension packaging, browser-safe protocol code, key bootstrap and observation isolation become explicit dependencies. The extension still handles plaintext inside the hosted browser; no claim of enclave-equivalent or whole-infrastructure secrecy is made. Local fixtures can proceed while real-vault activation remains disabled.

## Implementation Requirements

- [ ] Prove secure token ingress and context-bound receiver key bootstrap with synthetic material.
- [ ] Verify browser-compatible crypto/codec imports and MV3 suspension/restart with the pinned relay protocol.
- [ ] Specify external KMS identity, envelope ownership and independently authoritative revoke/restore fencing.
- [ ] Test outage, desync, late responses, key deletion and recovery without host credential plaintext.

## Related Decisions and References

- [ADR-016: extension-backed approved-item target](0016-extension-backed-approved-item-autofill.md) records the current direction and accepted clauses requiring supersession on acceptance.
- [Extension profile](../spec/13-extension-autofill-profile.md) owns operations, requirements and activation evidence.
- [Pinned transport](0001-agent-access-protocol-transport.md) retains Bitwarden PSK/Noise; [human approval](0004-human-in-the-loop-approval-ux.md) remains per release.
- [Cloudflare hosting](0013-cloudflare-first-production-infrastructure.md) remains the blind relay/metadata plane; its accepted body is immutable.
- [Provider dispatch](0009-credential-provider-abstraction-and-dispatch.md) keeps existing opaque tool handles.
