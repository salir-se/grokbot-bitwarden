# ADR-017: Local MV3 receiver capability proof before production bootstrap

**Date**: 2026-12-02
**Status**: Proposed — bounded implementation authorized; production capability remains gated.
**Technology Radar**: TRIAL
**Supersedes**: None; qualifies the extension target in ADR-016.
**Superseded by**: None

## Context and decision drivers

The extension target needs evidence that the pinned codec runs in Chromium, receives encrypted items and survives worker replacement before production receiver estimates are credible. The existing codec used Node Buffer and its Bun tests alone did not establish browser compatibility.

Drivers are real browser execution, metadata-only controller commands, explicit key ownership, bounded inputs/state, reproducible local tests without accounts, and preserving fresh approval/production gates. No proprietary 1Password code is reused.

## Options

1. **Chosen: local synthetic-only MV3 artifact with inherited private CDP pipe.** Reuses the real shared codec and relay, isolates receiver memory and proves forced worker lifecycle. Public fixture keys and trusted DevTools power cannot qualify production secrecy or approval.
2. **Manifest/virtual worker mocks only.** Smaller but cannot establish browser imports, actual MV3 startup or relay interoperability.
3. **Implement external KMS and real vault ingress immediately.** Could qualify more boundaries but combines unresolved authority/channel decisions with a browser proof and expands the reviewed slice.

## Decision and consequences

Add `@salir/gbb-common/browser` and `@salir/gbb-browser-receiver`. Bundle with Bun for Chromium, while host/build/test tooling stays Bun. The proof uses receiver-internal published keys and refuses production bootstrap, real-key parameters and all form input. One user/connection owns a transport epoch; independent conversation/agent/browser contexts own grants. Strict commands, byte/queue/state bounds, origin checks, timeout/expiry and stale-epoch fencing apply even in the proof.

The trusted test supervisor controls the extension worker through inherited DevTools pipes. This removes a public debugging port and restricts the normal facade to JSON commands, but does not prevent that privileged host from exercising DevTools power. Production artifact/channel integrity, agent namespace isolation, secure PSK ingress and external-authority receiver key delivery need their own reviewed protocol and evidence in PR-08. A build label or unsigned unpacked extension is not attestation.

Actual Chromium plus the local relay tests encrypted synthetic requests, metadata-only receipts, context separation, numeric Chrome tab identity and forced ServiceWorker stop/start with new epoch. It does not claim natural idle suspension, Grok Bot deployment, extension coexistence, live UserClient approval or credential filling. PR-09 must implement input/cleanup with observation exclusion before real-vault activation.

## Verification

- Browser-targeted independent vectors run without Bun, Buffer or process globals.
- Unit negatives cover unknown/extra/oversized commands, owner/context/epoch substitutions, URI policy, terminal capacity, ingress overflow and stale/duplicate replies.
- Chromium outcome uses real Worker/DO routing and forced MV3 termination/start; old handles fail and a fresh encrypted request succeeds.
- Full native format/type/test/coverage/docs/license/secrets/audit gates precede publication; production gates remain unresolved.

## References

- [Extension target and activation evidence](0016-extension-backed-approved-item-autofill.md)
- [Receiver responsibilities and tested limits](../../packages/browser-receiver/README.md)
- [Chrome extension end-to-end testing and worker lifetime caveats](https://developer.chrome.com/docs/extensions/how-to/test/end-to-end-testing)
- [Chrome DevTools ServiceWorker protocol](https://chromedevtools.github.io/devtools-protocol/tot/ServiceWorker/)
- [Pinned CredentialData source](https://github.com/bitwarden/agent-access/blob/3b000d15af71be5ddcf8893b099f3a66d386be9d/crates/ap-client/src/types.rs)
