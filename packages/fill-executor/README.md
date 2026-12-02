# `@salir/gbb-fill-executor`

Target responsibility: isolated host-side **Bun Fill Controller** orchestrating a restricted **Extension Credential Receiver** through opaque requests, grants and bounded receipts. The receiver is Agent Access `RemoteClient`, approved-item decryptor and transient secret owner; the host never receives credential payloads or types their values. See the [extension profile](../../docs/spec/13-extension-autofill-profile.md) and [requested architecture direction](../../docs/adr/0016-extension-backed-approved-item-autofill.md).

## Current implementation and debt

This package currently contains interface stubs and contract tests, not a working host controller or extension receiver. `FillBackend.fill(request, credential: SecretBytes)` and its F1/F2 backend-kind union describe the former v3 plan and require migration in PR-08/09. The existing `KmsProvider`/transport declarations do not establish browser-safe key bootstrap or MV3 execution. No runtime or schema is changed by this documentation revision.

## Target responsibilities

- Authenticate owner/conversation/agent/browser context and pin receiver identity/session epoch; capability failures reject native requests before credential release.
- Correlate request/status/entry/revision events, persist fill intent, dispatch an opaque operation once and validate bounded outcomes/cleanup receipts. Uncertain submission returns `SUBMISSION_UNKNOWN` without replay; website sign-in verification remains separate.
- Broker exclusive browser control and suppress model-visible screenshots, DOM, accessibility and event observations before input. Keep inspection blocked until cleanup is verified; receiver loss requires quarantine or context discard.
- Use private CDP only to control the extension worker and trusted browser metadata, never carry credential values or perform password typing. Page scripts, generic tools and Shell cannot invoke this channel.
- Coordinate owner-bound key envelopes, independent revocation/recovery authority and secure receiver bootstrap only after capability qualification. Raw discovery mappings and transient approved items stay in the receiver.

There is no automatic raw-CDP, CLI-stdout or unlocked-full-vault-extension fallback. Unsupported receiver capabilities return `FEATURE_UNAVAILABLE`; unverified fresh approval returns `APPROVAL_POLICY_UNVERIFIED`. Native activation remains off pending Gates A–C. One fresh release may serve stages of the same login workflow under its original TTL; it never grants standing permission for another release.

## Architecture overview

```mermaid
flowchart LR
  AG["Agent: opaque tools"] --> HOST["Host Fill Controller: Bun
Intent, context, receipts"]
  HOST --> BROKER["Trusted Browser Broker
Observation exclusion"]
  HOST <-->|"Private channel: opaque operations"| EXT["Restricted Chromium MV3 receiver
RemoteClient, transient items, fill, cleanup"]
  EXT <-->|"Pinned PSK/Noise ciphertext"| RELAY["Cloudflare blind relay"]
  EXT --> SITE["Bound destination form"]
  AUTH["External key/revocation authority
Bootstrap capability gate"] -.-> EXT
```

Bun builds/tests host and browser-safe TypeScript. The extension executes in Chromium, without Bun/Node globals. Its supported packaging, private channel, artifact identity and key custody must be demonstrated; an extension ID alone is not attestation.

## How it is tested

Current tests verify interface shape only. Planned PR-08a proves browser imports, relay interoperability, managed extension install/coexistence/worker lifecycle and key bootstrap with disposable items. PR-08 covers authenticated opaque commands, correlation, TTL, revocation and restart fences. PR-09/11 exercise actual receiver fill/cleanup, observation races, lost receipts and end-to-end canary absence at host/backend/model/persistence boundaries. Fake-client tests do not establish real fresh approval or production capability.

```bash
bun test packages/fill-executor
bun run format
bun run verify
bun run audit
```
