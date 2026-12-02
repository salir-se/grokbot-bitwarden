# 1Password extension and Bell reference analysis

**Date:** 2026-12-02. **Method:** separate sub-agents inspected the downloaded extension, pinned Bell source, and current project contracts. No third-party code was installed or executed, no accounts were connected, and no vault credentials were used. This is source/static evidence, not a penetration test or production certification.

## Decision derived from the evidence

Use the reference operation boundary: **initialize → restricted mode → request → approval → status → opaque grant → extension fill → bounded receipt → separate website verification**. The [v4 extension profile](../spec/13-extension-autofill-profile.md) defines the proposed Bitwarden adaptation. Native Bitwarden protocol/key/bootstrap and Grok Bot integration access must be verified independently; a public MCP connector cannot grant that access.

## Download provenance

| Artifact | Verified local observation |
| --- | --- |
| 1Password Nightly extension | Version `8.12.50.10`, MV3, minimum Chrome `140`, official Nightly extension ID `gejiddohjgogedgjnonbofjigllpkmbf`; downloaded from the Chrome Web Store update service. |
| CRX | 18,638,689 bytes; SHA-256 `7849f22bcbebfed37d9693d6f9e162ec2b0f54dead451c2971022a0ac5047c44`. Signature not independently verified. |
| ZIP payload | 1,050 members, 45,470,459 uncompressed bytes. Static inspection read selected members without executing them. |
| `manifest.json` | Semantic contents match the download receipt; SHA-256 `5b6dd5c24d9311eb95625b07745695503ca86e48e0579129ed7e6d64d18c7532`. |
| `background/background.js` | 3,129,014 bytes; SHA-256 `d6a106ea35cdc205b449cbc0259860cff249167934cd2956978061216d0db242`. |
| `inline/injected.js` | SHA-256 `9dcbc30287db16853744bbfbfc34baa45b7c0ac2e66ff207d7ecf41860101de7`. |
| Preview SDK package | `@1password/sdk@0.0.0-credential-broker-dev-preview.4`; npm metadata declares MIT; tarball integrity checked against npm SHA-512. This client package is not a Grok Bot native provider. |

The proprietary extension is retained only as a local inspection artifact, outside this repository. Do not copy its bundled implementation into this Apache-2.0 project. The [official supported-build/API reference](https://www.1password.dev/agentic-autofill/partners/extension-api) identifies the inspected extension family; binary inspection does not grant partner access or prove current remote feature configuration.

## What the extension demonstrates

Anchors below are **UTF-8 byte offsets** in the exact hashed ZIP member, not source line numbers. Minified identifiers and offsets are version-specific.

| Member / offset | Observed behavior | Adaptation implication |
| --- | --- | --- |
| `background/background.js` 2,869,828 | Public versioned request/status/fill operation table. | Keep an explicit versioned bridge, separate from generic browser automation. |
| Same member 2,860,127 | Request validates connection credentials and a versioned request, then delegates to provider Core. | Authenticate and correlate each request; do not model credential values as tool arguments. |
| Same member 2,861,289 | Status lookup uses the same connection context and returns structured outcomes. | Stop polling after final states; match the requested entry rather than the array position. |
| Same member 2,862,448 | Fill validates an opaque resource reference, real Chrome tab ID, Agentic Mode and allowed website before fetching/filling. | Use trusted tab/document/origin identity and a receiver-held grant; ordinary extension mode is insufficient. |
| Same member 2,854,298 | Per-tab transient lookup fails closed; completion/tab closure removes records. | Keep bounded lifetime and revoke/restart fencing; persistence of a metadata grant is not persistence of a usable credential. |
| Same member 2,814,775 | Failure cleanup clears tracked fields/Core fill state and derived tabs. | Require cleanup receipts and quarantine on uncertainty rather than resuming observations. |
| Same member 2,866,809 | Successful public fill returns `fill_submitted` rather than credential values. | Preserve `submitted != signed in` and perform site verification separately. |
| `inline/injected.js` 361,024 / 376,491 | Tracked inserted fields can be cleared; the handler removes tracked values. | Test residual hidden/SPA fields and interrupted cleanup. |
| Same member 377,989 / 382,143 | Agentic Mode watcher tears down ordinary inline UI. | Restricted mode reduces exposed UI; it is not proof that agent CDP, screenshots or Shell cannot observe secrets. |

API exposure is also subject to initialization and remote feature gates. The bundle contains legacy local reconnect APIs as well as the current versioned API; they must not be conflated. The fresh credential fetch and cleanup paths are visible in JavaScript, but cryptographic internals, server authorization/revocation, 30-day approval expiry and absolute memory erasure are not established by this inspection. The successful path does not directly invoke the same failure cleanup helper, so the bundle alone does not prove that every successful path clears all fields.

## What Bell demonstrates

Pinned source: [`browserbase/bell-stack@b68d31789a8e2277ca23723df7dbe914a7063ec9`](https://github.com/browserbase/bell-stack/tree/b68d31789a8e2277ca23723df7dbe914a7063ec9), [MIT license](https://github.com/browserbase/bell-stack/blob/b68d31789a8e2277ca23723df7dbe914a7063ec9/LICENSE). Selected original source can be studied/adapted with its notices; dependencies and hosted services need their own review.

| Boundary | Source and behavior |
| --- | --- |
| Owner identity | [`config.ts`](https://github.com/browserbase/bell-stack/blob/b68d31789a8e2277ca23723df7dbe914a7063ec9/server/onepassword/config.ts#L13) derives ownership from the verified principal; model arguments cannot select another account. |
| Connection establishment | [`http.ts`](https://github.com/browserbase/bell-stack/blob/b68d31789a8e2277ca23723df7dbe914a7063ec9/server/onepassword/http.ts#L35) captures the integration-key fragment into an authenticated same-origin route and clears the URL; [`oauth.ts`](https://github.com/browserbase/bell-stack/blob/b68d31789a8e2277ca23723df7dbe914a7063ec9/server/onepassword/oauth.ts) binds state/PKCE and single-use token exchange. This is 1Password-specific, not a Bitwarden OAuth requirement. |
| Durable ownership and recovery | [`store.ts`](https://github.com/browserbase/bell-stack/blob/b68d31789a8e2277ca23723df7dbe914a7063ec9/server/onepassword/store.ts#L28) encrypts owner-bound records and serializes token/connection changes. Uncertain token outcomes remain blocked. |
| Request/status correlation | [`login.ts`](https://github.com/browserbase/bell-stack/blob/b68d31789a8e2277ca23723df7dbe914a7063ec9/server/onepassword/login.ts#L75) tracks request/entry/conversation/generation and requires the matching granted entry. An internal completion marker is not the provider's granted resource reference. |
| Actual extension operations | [`extension.ts`](https://github.com/browserbase/bell-stack/blob/b68d31789a8e2277ca23723df7dbe914a7063ec9/server/onepassword/extension.ts#L23) waits for initialization, enables restricted mode and calls request/status/fill in the service worker. Filling uses the opaque resource reference and a unique Chrome tab ID. |
| Fill intent and browser exclusion | [`login.ts`](https://github.com/browserbase/bell-stack/blob/b68d31789a8e2277ca23723df7dbe914a7063ec9/server/onepassword/login.ts#L136), [`browser-policy.ts`](https://github.com/browserbase/bell-stack/blob/b68d31789a8e2277ca23723df7dbe914a7063ec9/server/onepassword/browser-policy.ts#L15) and [`onepassword_login.ts`](https://github.com/browserbase/bell-stack/blob/b68d31789a8e2277ca23723df7dbe914a7063ec9/agent/tools/onepassword_login.ts#L36) establish durable intent/guards and close unsafe browser contexts instead of blindly resubmitting. |
| Website result | [`extension.ts`](https://github.com/browserbase/bell-stack/blob/b68d31789a8e2277ca23723df7dbe914a7063ec9/server/onepassword/extension.ts#L87) separately waits for expected origin/path. That is a destination check, not independent proof of account identity or authorization. |

Bell's [status document](https://github.com/browserbase/bell-stack/blob/b68d31789a8e2277ca23723df7dbe914a7063ec9/docs/onepassword.md) explicitly keeps personal access disabled: the inspected hosted Stagehand/1Password extension combination failed coexistence. Local synthetic extension tests and environment-gated database tests do not establish live hosted compatibility. Logging/recording settings alone do not prove DOM/screenshot masking.

## What changes for Bitwarden

Reuse the orchestration pattern, not provider-specific secrets or code. Keep the existing PSK/Noise protocol, blind relay, owner-context metadata, CAS/outbox, fresh approval, expiry, revocation and no-uncertain-resubmit behavior. Move the planned credential receiver and form fill into a reviewed restricted browser component; keep the host controller's API opaque. The controller's private CDP transport may control the receiver, but must not type or carry passwords.

No stock Bitwarden `createAccessRequest`/`getAccessRequestStatus`/`fillCredential` API was established. [Upstream browser-fill request #167](https://github.com/bitwarden/agent-access/issues/167) remains a dependency to monitor, not a schedule commitment. A project-owned managed receiver can implement the internal contract for sample data. Production requires a reviewed artifact, authenticated channel/key bootstrap, fresh-approval profile and real managed-browser isolation evidence. Do not log a normal full vault into the agent browser as a substitute.

The changed targets and executable acceptance cases are in [the extension profile](../spec/13-extension-autofill-profile.md); the [implementation roadmap](../plan/pr-train-roadmap.md) schedules their capability proof before receiver/fill code. Existing code stubs and immutable database migrations remain historical facts, not evidence that these capabilities exist.
