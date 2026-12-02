# ADR-016: Extension-backed approved-item autofill with an opaque host controller

**Date**: 2026-12-02
**Status**: Proposed — architecture direction requested by the user; capability contracts and production activation remain unapproved.
**Technology Radar**: TRIAL
**Supersedes**: Proposed ADR-002's F1-first choice and the credential-placement portions of Proposed ADR-003/008/009. On acceptance, supersedes only the host-credential/raw-input assumptions in Accepted ADR-010/011/012/013 and raw discovery-mapping placement in Accepted ADR-014; unrelated accepted decisions remain intact.
**Superseded by**: None

## Context and Problem Statement

The previous plan treated isolated host-side CDP password typing as the first implementation and extension filling as a future migration. The user requested analysis of the downloaded 1Password extension and Bell, then a Bitwarden specification and plan following that flow. Static inspection and pinned open-source code confirm request/approval/status/opaque-reference/extension-fill orchestration. They do not prove that the stock Bitwarden extension supplies an equivalent interface or that Grok Bot admits third-party native providers.

The public MCP companion cannot supply this privileged browser boundary. Browser DOM access remains a credential exposure surface even when the extension performs the fill. The new target must preserve fresh per-release approval, isolation, origin/document binding, crash recovery and clear distinction between submitting a form and being signed in. It must not import 1Password's OAuth/enclave design, 30-day grant reuse or proprietary implementation into Bitwarden.

## Decision Drivers

- **Reference fidelity:** credential values stay within the trusted receiver/fill component, while the host orchestration API uses opaque references and bounded outcomes.
- **Model isolation:** keep secrets and privileged browser/extension access beyond generic tools, Shell and page observations.
- **Fresh approval:** preserve one fresh user decision per credential release despite provider/client cache capabilities.
- **Reusable foundations:** retain Cloudflare relay/metadata, pinned Agent Access wire code, repository CAS/outbox and fake-client/login-lab fixtures.
- **Explicit feasibility:** prove managed extension loading, worker access, browser-compatible protocol execution and key bootstrap before committing a production schedule.
- **Small delivery slices:** build sample-only contracts now; do not wait indefinitely for an upstream extension API or silently fall back to host password typing.
- **Bun-first tooling:** use Bun for builds/tests and host services; extension code executes in Chromium's JavaScript/MV3 runtime and must not assume Bun/Node globals.

## Considered Options

### Option 1: Restricted extension receiver and opaque host controller (Chosen target)
- **Pros:** follows the reference operation boundary, removes approved credential plaintext from controller/backend processes, reuses Bitwarden's open release protocol and preserves public tools.
- **Cons:** requires a reviewed managed receiver, browser-safe codec, session/key bootstrap, artifact identity and observation isolation; no production capability is assumed today.

### Option 2: Host decrypts approved items and sends values to a fill-only companion extension
- **Pros:** reuses the previous host transport/RAM-vault plan and can simplify a sample laboratory bridge.
- **Cons:** host orchestration still handles approved plaintext; this does not satisfy the chosen secret-placement target. It is not an implicit fallback and would need a separate explicit decision before real-vault use.

### Option 3: Keep raw CDP input as the first implementation
- **Pros:** avoids an extension artifact and reuses an isolated browser input mechanism.
- **Cons:** diverges from the requested reference flow and retains custom secret-bearing form mechanics; it is no longer the baseline.

### Option 4: Wait exclusively for an upstream Bitwarden remote-fill API
- **Pros:** may delegate receiver/fill maintenance to the provider when a supported API exists.
- **Cons:** upstream issue #167 is open with no verified delivery contract; this need not block sample receiver and contract work.

## Decision

We will specify **Option 1** as the primary target: the Extension Credential Receiver owns Agent Access credential decryption, transient grant memory and actual fill/cleanup. The host-side `packages/fill-executor` becomes the Fill Controller and retains privileged orchestration and browser-broker responsibilities using opaque handles. Cloudflare remains the blind relay and metadata/companion plane. The receiver is inside the hosted browser, so the design does not claim plaintext is absent from all Grok Bot infrastructure.

The [extension profile](../spec/13-extension-autofill-profile.md) defines project-owned internal operations, receiver/browser/session ownership, lifecycle and testable requirements. These operations are not fabricated Bitwarden endpoints. Before real-vault activation, obtain supported platform APIs and validate either upstream receiver support or the managed project receiver's release profile. Preserve existing tool contracts and errors; schedule additive schema/interface changes in the implementation PRs. Existing stubs still accept `SecretBytes` in `FillBackend.fill`; they must be migrated and callers tested before claiming the profile is implemented.

Accepted ADR files remain immutable. Their unaffected Bun, local-first, CI, Cloudflare and metadata-discovery decisions continue to govern. This proposed record documents the requested new target and the exact clauses requiring formal supersession on acceptance, rather than rewriting historical decisions.

## Consequences

### Positive Consequences
- Raw password typing and credential payloads are removed from the planned host orchestration API.
- The request/status/grant/fill flow is explicit and independently testable, including negative capability and crash cases.
- Completed/open protocol, repository, relay and companion PRs remain useful without being presented as native autofill.

### Negative Consequences
- Browser extension packaging, permissions, service-worker lifetime, key bootstrap and platform integration become first-class delivery dependencies.
- Extension execution inside the browser still requires an external trusted broker and cannot establish model secrecy by itself.
- Native production scheduling remains blocked until capability and security evidence exists.

### Neutral Observations
- Bitwarden continues using its own PSK/Noise release protocol; there is no requirement to reproduce 1Password OAuth, KMS topology or confidential-computing service.
- One fresh approval may cover stages of the same single login workflow under the original TTL, but no later credential release or routine can reuse that approval.

## Implementation Requirements

### Immediate Tasks
- [ ] Prove the hosted-browser/receiver capability profile and browser-compatible pinned protocol with synthetic items.
- [ ] Define authenticated controller-to-receiver commands and receipts; migrate `FillBackend` away from plaintext arguments.
- [ ] Implement receiver-only transient grants, request/status correlation and independent revoke/restore fencing.
- [ ] Implement extension input/cleanup with broker observation exclusion and canary tests before real-vault access.
- [ ] Keep raw-CDP password typing and full-vault extension login unavailable as implicit fallbacks.

### Future Considerations
- [ ] Substitute a verified upstream Bitwarden receiver when its API can satisfy the same profile.
- [ ] Retain TOTP, multi-step workflows and account creation phase commitments with explicit capability tests.

## Related Decisions

- [Protocol transport](0001-agent-access-protocol-transport.md) supplies the retained pinned wire protocol.
- [Previous F1/F2 choice](0002-fill-executor-and-backend-abstraction.md) records the replaced ordering.
- [Key envelopes](0003-kms-envelope-encryption-pairing-session-keys.md) need receiver-specific bootstrap and external authority review.
- [Human approval](0004-human-in-the-loop-approval-ux.md) remains mandatory for each release.
- [Browser isolation](0008-browser-cdp-control-plane-isolation.md) remains necessary for extension and DOM observation control.
- [Provider dispatch](0009-credential-provider-abstraction-and-dispatch.md) keeps existing opaque tool handles.
- [Bun workspace](0010-polyglot-monorepo-structure.md), [local development](0011-local-first-single-laptop-runtime.md), [CI](0012-github-actions-cicd-and-release-cycle.md), [Cloudflare hosting](0013-cloudflare-first-production-infrastructure.md), and [metadata discovery](0014-metadata-discovery-vs-permission-gated-secret-release.md) retain their unrelated decisions.

## References

- [Reference analysis and binary provenance](../analysis/extension-autofill-reference-analysis.md)
- [1Password extension API](https://www.1password.dev/agentic-autofill/partners/extension-api)
- [Browserbase integration guide](https://docs.browserbase.com/integrations/1password/agentic-autofill)
- [Pinned Bell implementation and disabled status](https://github.com/browserbase/bell-stack/blob/b68d31789a8e2277ca23723df7dbe914a7063ec9/docs/onepassword.md)
- [Bitwarden approved browser-fill request](https://github.com/bitwarden/agent-access/issues/167)
