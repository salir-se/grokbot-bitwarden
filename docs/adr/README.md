# Architecture Decision Records (ADRs)

The v4 target uses a restricted extension receiver and opaque host Fill Controller. The user requested this direction; capability contracts and production activation remain proposed. ADR-001–009 remain Proposed, ADR-010–014 are Accepted. Technology Radar labels do not change acceptance status.

Accepted bodies remain immutable. On acceptance, ADR-016 supersedes only affected host-secret/raw-input assumptions in ADR-010–013 and raw discovery-mapping placement in ADR-014; unrelated Bun, local-first, CI, Cloudflare and discovery decisions continue to govern. Proposed ADR-002/003/008/009 are aligned to the new target and explicitly identify former F1 material as history.

The owner selected [browser-session temporary access as primary and a local CLI for optional persistent availability](../architecture/browser-session-access.md). Proposed ADR-029 records that source-mode direction and its extension beyond metadata-only future planning. Proposed ADR-032 records the earlier address-only anonymous session-secret control and a Bitwarden login passkey as a later owner-control mode. That passkey mode is not implemented. Accepted foundation bodies remain unchanged; fresh per-release approval, native isolation and publication gates still apply. On 2026-12-04 the owner approved ADR-033: the access page offers ask-every-time (default), allow-all-for-a-while (exactly ten minutes, one hour, or one day), and allow-all-until-disconnect modes. While an owner-set allowance is active it supersedes only the per-release prompt clause of ADR-004/029/032; an allowance never creates or extends access, an access refusal always wins, and with no active allowance the fresh per-release requirement governs unchanged. On the same day the owner approved ADR-034: because Bitwarden Cloud's CORS allow-list rejects our page's origin by code, the companion Worker now relays exactly three allow-listed page calls (identity prelogin, identity token grant, api sync) to the two Bitwarden Cloud regions under a closed header policy, best-effort per-address limits and a never-store, never-log, never-retry discipline. That narrowly supersedes, for those three calls only, the design clauses that forbade adding an HTTP proxy and kept vault connection material out of Cloudflare; the direct browser path for self-hosted instances and every secret boundary stay unchanged. The owner also approved ADR-035: after the owner unlocks Bitwarden on the page, the page shows a fresh six-digit code (the current account card starts verification automatically), and the session binds Grok Bot's connection only when Grok Bot confirms that same code within two minutes and five attempts. On the same day the owner approved ADR-036: the access page now actually unlocks Bitwarden in the owner's browser — the master password and every derived key stay in page memory, the expensive key derivation runs in the page's own Web Worker (Argon2id through the MIT-licensed hash-wasm, the only content-security-policy relaxation being `wasm-unsafe-eval` plus `worker-src 'self'`), the vault is reached exclusively through the narrow relay of ADR-034, and the page refuses SSO, unsupported second factors and organisation items with fixed plain messages. On the same day the owner also approved ADR-037: the page becomes the place where each action is verified — it holds one approval mode (ask every time, allow all for exactly ten minutes, one hour, or one day, or allow all until disconnect) that only the page can change and that survives reloads and converges across open copies, and every login Grok Bot asks for appears there as a request the owner approves or denies, while the tools return the decision record only: no credential is looked up, released, or delivered.

On 2026-12-07 the owner resumed the optional local CLI. The [persistent CLI proposal](0050-persistent-local-cli-access-source.md) records the handoff from the unlocked page with a one-time 30-second code, the page being fenced when the code is accepted, the same approval modes as the page chosen in the terminal, a 1500 ms heartbeat with the five-second lease, and a one-minute reconnect window. While the CLI is the source, it narrowly supersedes the Accepted ADR-033/037 clauses that only the page sets an allowance. Everything is behind the default-off `local_cli_source` flag. By the owner's decision it supersedes the unmerged foreground-CLI design proposed in open [pull request #84](https://github.com/salir-se/grokbot-bitwarden/pull/84); that proposal's draft numbers were never adopted.

The owner selected browser admission and a fixed ten-minute unfinished-setup deadline on 2026-12-05. The [Proposed rationale](0039-browser-admission-and-pairing-deadlines.md) records those authorized requirements: a long-lived URL alone no longer admits another browser, a current invitation admits it once, and successful code confirmation clears the setup deadline. Accepted ADR bodies are unchanged; completed active/suspended connections, vault unlock and credential-release approval retain their separate lifecycles.

The owner also authorized mobile confirmation continuity, task-first phone layout and explicit opt-in notifications, including staging E2E. The [mobile proposal](0040-mobile-confirmation-and-opt-in-web-push.md) preserves original challenge limits and page-memory-only vault custody; generic notifications can open a current pending decision but never approve it. Physical-phone/provider delivery remains unqualified.

The owner-authorized staging profile connects the live owner page and trusted browser receiver through signed recipient ciphertext. Every actual fill still requires a fresh local Allow fill; decision allowances do not authorize credentials. The [staging transport proposal](0042-staging-hosted-owner-extension-transport.md) records its trusted-control-plane assumptions and keeps protected native requirements intact.

The owner selected one accepted six-digit code as the sole hosted human binding ceremony, with a single 120-second recipient-enrollment authority and automatic exact-key acknowledgements. Copies of one connection share Connected/Disconnect status without sharing keys. Saved URI policies now govern both local discovery and sealing. These are [Proposed setup/status](0043-single-code-enrollment-and-shared-connection-status.md) and [URI eligibility](0044-saved-uri-policy-for-owner-selected-logins.md) refinements; Accepted ADR-035 remains unchanged, and deployment/device qualification is separate.

## 1. ADR Index

| ADR | Title | Status | Date | Scope |
|-----|-------|--------|------|-------|
| [ADR-001](./0001-agent-access-protocol-transport.md) | Base Credential Release on Bitwarden Agent Access Protocol v0 | Proposed | 2026-12-02 | Core Transport & Security |
| [ADR-002](./0002-fill-executor-and-backend-abstraction.md) | Extension receiver and opaque Fill Controller boundary | Proposed | 2026-12-02 | Browser Fill & Trust Boundary |
| [ADR-003](./0003-kms-envelope-encryption-pairing-session-keys.md) | Receiver-bound bootstrap and encrypted connection keys | Proposed | 2026-12-02 | Key Management & Resilience |
| [ADR-004](./0004-human-in-the-loop-approval-ux.md) | Human-in-the-Loop Approval UX via Bitwarden UserClient and Companion Card | Proposed | 2026-12-02 | Approval UX & Routines |
| [ADR-005](./0005-secrets-manager-machine-secrets.md) | Bitwarden Secrets Manager for Headless Machine Secrets (P3) | Proposed | 2026-12-02 | P3 Machine Secrets |
| [ADR-006](./0006-interim-workaround-pre-native-integration.md) | Interim Credential Handling Strategy Prior to Native Bitwarden Support | Proposed | 2026-12-02 | Interim Operations |
| [ADR-007](./0007-self-hosted-hardened-ap-relay-with-presence.md) | Self-Hosted Hardened `ap-relay` with Peer-Presence Extension and Rate Limiting | Proposed | 2026-12-02 | Relay Infrastructure (G-01/G-04/G-14) |
| [ADR-008](./0008-browser-cdp-control-plane-isolation.md) | Managed browser and extension control-plane isolation | Proposed | 2026-12-02 | Sandbox Security Gate (G-09) |
| [ADR-009](./0009-credential-provider-abstraction-and-dispatch.md) | Multi-Provider `CredentialProvider` Abstraction and `entry_id` Prefix Dispatch | Proposed | 2026-12-02 | Tool Service & Extensibility |
| [ADR-010](./0010-polyglot-monorepo-structure.md) | Single-Language Bun + TypeScript Monorepo Managed by `mise` | Accepted | 2026-12-02 | Repository & Workspace Structure |
| [ADR-011](./0011-local-first-single-laptop-runtime.md) | Local-First Single-Laptop Execution Architecture | Accepted | 2026-12-02 | Local Dev & Runtime Parity |
| [ADR-012](./0012-github-actions-cicd-and-release-cycle.md) | Optimal-Speed GitHub Actions CI/CD and Clean Release Cycle | Accepted | 2026-12-02 | CI/CD, Security Gates & Releases |
| [ADR-013](./0013-cloudflare-first-production-infrastructure.md) | Cloudflare-First Production Infrastructure (Workers, Durable Objects WebSocket Hibernation, D1, KV) | Accepted | 2026-12-02 | Primary Cloud Infrastructure |
| [ADR-014](./0014-metadata-discovery-vs-permission-gated-secret-release.md) | Two-Stage Metadata Discovery (`SearchBitwardenItems`) vs. Permission-Gated Secret Release (`SEC-2` / `US-16`) | Accepted | 2026-12-02 | Discovery & Permission Boundary |
| [ADR-015](./0015-authenticated-relay-connection-gateways.md) | Hibernating Connection Gateways Before Fingerprint Routing | Accepted (delivered by merged PR #11) | 2026-12-02 | Relay protocol compatibility and socket ownership |
| [ADR-016](0016-extension-backed-approved-item-autofill.md) | Extension-backed approved-item autofill with an opaque host controller | Proposed, requested direction | 2026-12-02 | Receiver secret ownership and delivery revision |
| [ADR-017](./0017-local-mv3-receiver-capability-proof.md) | Local MV3 Receiver Capability Proof Before Production Bootstrap | Proposed | 2026-12-02 | Browser-safe protocol, private proof channel and explicit unavailable production capabilities |
| [ADR-018](0018-verified-worker-artifact-promotion.md) | Verified Worker artifact promotion | Proposed | 2026-12-02 | Credentialless build and isolated publication |
| [ADR-019](0019-offline-secret-scanners-in-git-hooks.md) | Offline secret scanners in Git hooks | Proposed | 2026-12-02 | Staged/history scanning and a specific external development-tool exception |
| [ADR-020](0020-independent-receiver-enrollment-and-live-leases.md) | Independent receiver enrollment, sealed bootstrap and short live-use leases | Proposed, local implementation authorized | 2026-12-02 | Independent authority, receiver key custody and opaque controller lifecycle |
| [ADR-021](0021-proposal-only-release-candidate-policy.md) | Proposal-only release candidate policy | Proposed | 2026-12-02 | Qualified draft RC proposals without publication or permission changes |
| [ADR-022](0022-standalone-runtime-distribution-policy.md) | Standalone runtime distribution policy | Proposed, owner selected narrow qualification | 2026-12-02 | Complete binary inventory and unfinished bundled-runtime qualification |
| [ADR-023](0023-local-receiver-fill-and-independent-effect-witness.md) | Local receiver fill, fenced targets and independent effect witnesses | Proposed, local implementation authorized | 2026-12-02 | Native/AJAX input, restore-safe witnesses and post-input observation withholding |
| [ADR-025](0025-local-managed-discovery-and-targeted-release.md) | Local managed discovery and exact-item release | Proposed, local implementation authorized | 2026-12-02 | Independent consent/quota, receiver-only raw IDs and explicit fixture decisions |
| [ADR-028](0028-authenticated-grok-companion-integration.md) | Authenticated Grok Bot companion integration | Proposed | 2026-12-03 | Metadata-only packaging/authentication/local routing, independent native approval and qualification |
| [ADR-029](./0029-browser-session-primary-and-local-cli-access.md) | Browser-session primary journey and optional local CLI access | Proposed; product direction selected | 2026-12-03 | Owner source, two-sided confirmation, MCP coordination and bounded revocation |
| [ADR-030](0030-npm-trusted-publishing.md) | npm trusted publishing for the public companion | Proposed | 2026-12-03 | OIDC publication of the mcp, browser extension, and cli packages; candidate proposals stay unchanged |
| [ADR-031](0031-independent-test-pyramid-jobs-and-timing-evidence.md) | Independent test pyramid jobs and complete timing evidence | Accepted, owner selected | 2026-12-03 | Parallel test layers, exact combined coverage and every result above 100 ms |
| [ADR-032](./0032-anonymous-session-and-bitwarden-passkey-control.md) | Anonymous session-secret control, with a proposed Bitwarden passkey mode | Proposed | 2026-12-04 | Current page control is the unguessable address; a Bitwarden login passkey is a later control |
| [ADR-033](./0033-owner-approval-modes-and-time-boxed-allowances.md) | Owner approval modes and time-boxed allowances on the access page | Accepted | 2026-12-04 | Owner-set prompt modes bounded by the unchanged release boundary |
| [ADR-034](./0034-narrow-vault-relay-for-the-access-page.md) | Narrow vault relay from the access page to the Bitwarden cloud servers | Accepted | 2026-12-04 | Three fixed page-to-vault paths with a closed header policy; supersedes two design clauses narrowly |
| [ADR-035](./0035-two-sided-binding-confirmation-code.md) | Two-sided binding of the Grok Bot connection and the vault with one fresh code | Accepted | 2026-12-04 | Owner-approved ceremony: the unlocked page shows a fresh code and Grok Bot confirms the same one |
| [ADR-036](./0036-unlocking-bitwarden-on-the-access-page.md) | Unlocking Bitwarden on the access page | Accepted | 2026-12-04 | Page unlock through the narrow relay: keys derived in the page worker, page memory only, wiped on lock; classic accounts with authenticator/e-mail second factors |
| [ADR-037](./0037-owner-verified-login-requests-and-approval-modes.md) | Owner-verified login requests and approval modes on the access page | Accepted | 2026-12-04 | The page holds the owner's mode and every login request; tools return the decision record only |
| [ADR-038](./0038-owner-signed-extension-delivery.md) | Owner-signed selected-item extension delivery | Proposed | 2026-12-04 | Tested delivery components; hosted integration and observation isolation remain unqualified |
| [ADR-039](./0039-browser-admission-and-pairing-deadlines.md) | Browser admission and fixed pairing deadlines | Proposed; owner requirements selected | 2026-12-05 | Cookie-bound browser continuity, one-time thirty-second invitations and a fixed ten-minute setup window |
| [ADR-040](./0040-mobile-confirmation-and-opt-in-web-push.md) | Mobile confirmation continuity and opt-in Web Push | Proposed; owner roadmap and staging selected | 2026-12-05 | Bounded tab code restoration, suspended binding and generic pending-decision notifications |
| [ADR-041](0041-trusted-agent-browser-docker-qualification.md) | Trusted agent browser and Docker credential-delivery qualification | Proposed | 2026-12-05 | Disposable real vault/browser input and explicit trusted-runtime evidence limits |
| [ADR-042](0042-staging-hosted-owner-extension-transport.md) | Staging hosted owner-to-extension credential transport | Proposed; owner roadmap and staging selected | 2026-12-05 | Single-code enrollment, fresh local fill consent, signed delivery and independent test slices |
| [ADR-043](0043-single-code-enrollment-and-shared-connection-status.md) | One confirmation code for hosted enrollment and shared connection status | Proposed; owner direction selected | 2026-12-05 | One 120-second enrollment grant, automatic key acknowledgement and shared status without shared keys |
| [ADR-044](0044-saved-uri-policy-for-owner-selected-logins.md) | Preserve saved URI policy when selecting and sealing logins | Proposed; owner direction selected | 2026-12-05 | Structured URI rules, supported origin-based modes and full private suffix matching |
| [ADR-045](0045-hosted-fill-allowances-and-account-discovery.md) | Owner-authorized hosted fill allowances and private account discovery | Proposed; owner approved implementation and staging qualification | 2026-12-06 | Explicitly enabled current hosted fill allowance and private account choices in the trusted staging profile |
| [ADR-046](0046-static-landing-with-small-browser-enhancements.md) | Static landing HTML with small browser enhancements | Proposed; owner approved implementation and staging qualification | 2026-12-06 | Static landing page with small measured browser enhancements |
| [ADR-048](0048-token-protected-notification-diagnostics.md) | Token-protected notification diagnostics | Proposed; owner roadmap selected | 2026-12-06 | Operator authentication, internal page resolution and normal decision-only Web Push |
| [ADR-049](0049-validated-ci-release-tags.md) | Release tags created by a validated CI workflow | Proposed; owner approved implementation | 2026-12-07 | Dispatched tag creation with SemVer, manifest, ancestry and hotfix-line checks; partly supersedes ADR-021 |
| [ADR-050](0050-persistent-local-cli-access-source.md) | Persistent local CLI access source | Proposed; owner resumed the CLI and approved the MVP | 2026-12-07 | Handoff code, page fenced at selection, page approval modes in the terminal, 1500 ms heartbeat and one-minute reconnect window behind `local_cli_source` |
| [ADR-051](0051-staged-npm-publication-for-every-release-tag.md) | Stage npm packages from CI at every release tag | Proposed; owner approved implementation | 2026-12-07 | Release · 0 starts npm staging at every tag; candidates under `next`, stable under `latest`; a maintainer approves with 2FA; partly supersedes ADR-030 |
| [ADR-052](0052-gbb-owned-tutorial-production.md) | GBB-owned tutorial production | Accepted; isolated developer-tool exception approved | 2026-12-08 | Portable source and isolated review/publication tooling live in GBB; outputs and secrets stay local |

## 2. Technology Radar Summary

The owner selected an authenticated operator diagnostic that resolves a private page link on the server and reuses normal decision-only notifications. It cannot grant admission, opt-in or credential permission. [The operator API decision](0048-token-protected-notification-diagnostics.md) records its dedicated secret, quotas and pending activation.

| ADR | Pattern / ring | Current interpretation |
| --- | --- | --- |
| 001 | Pinned Agent Access v0 / TRIAL | Retain Bitwarden PSK/Noise/CBOR; browser codec execution needs proof. |
| 002 | Opaque controller and restricted receiver / TRIAL | Extension owns credentials; former host F1 is not an implicit fallback. |
| 003 | Receiver-bound key bootstrap / TRIAL | External authority, secure ingress and receiver-only usable keys remain gated. |
| 004 | Fresh human approval / TRIAL | Per release, no standing cache; stock client policy cannot establish this promise. |
| 005 | Machine secrets / ASSESS | Separate P3 scope; does not replace website-login approval. |
| 006 | Platform Secure Form / Vault fallback / ADOPT | Existing platform paths; no shared-box credential extraction. |
| 007 | Managed blind relay and presence / TRIAL | Preserve compatibility and authenticated presence gates. |
| 008 | Browser/extension control and observation isolation / TRIAL | Required even when the extension performs input. |
| 009 | Provider registry and opaque dispatch / ADOPT | Existing 1Password/Vault behavior and tool handles remain compatible. |
| 010 | Bun + TypeScript workspace / ADOPT | Bun builds/tests and host services; proposed extension executes in Chromium MV3 without Bun/Node globals. |
| 011 | Local-first development / ADOPT | Use disposable sample receivers and approved local Wrangler/SQLite boundaries. |
| 012 | GitHub Actions + hooks + release-please / ADOPT | Tests, license/security gates and reviewed promotion remain necessary. |
| 013 | Cloudflare Workers + DO + D1 + KV / ADOPT | Blind relay, metadata and companion stay cloud-first; host controller remains outside agent control. |
| 014 | Opt-in metadata before approval / TRIAL | Preserve bounded disclosure; v4 target keeps raw mappings in receiver. |
| 015 | Hibernating gateway/coordinator topology / TRIAL | Accepted record delivered in PR #11; independent of extension secret placement. |
| 016 | Extension-backed approved-item target / TRIAL | Capability, fresh approval, key custody and observation evidence required before activation. |
| 017 | Local synthetic MV3 capability proof / TRIAL | Browser execution and forced restart evidence do not activate production bootstrap or filling. |
| 018 | Verified immutable Worker artifacts / TRIAL | Fresh promotion runner, exact SHA/digest, workflow-owned configs and separate SQL migration. |
| 019 | Offline development scanners / TRIAL | Qualified hooks scan staged/outgoing Git content; the external-tool exception does not authorize bundling copyleft runtimes. |
| 020 | Independent enrollment and live leases / TRIAL | Functional local process/restore proof; production identity, real approval and input/observation remain gated. |
| 021 | Proposal-only release candidates / TRIAL | Pinned qualified CLI and frozen RC counter; no tag, release asset or automatic permission change. |
| 022 | Standalone runtime redistribution / ASSESS | Owner selected a narrow pinned Bun-runtime exception; complete inventory/source/notice qualification is required before publication. |
| 023 | Fenced local receiver fill / TRIAL | Independent effect witnesses and receiver-only native/AJAX input; retain observation exclusion and discard final targets. |
| 029 | Browser-owned temporary vault source / ASSESS | Owner-selected primary journey; optional persistent CLI, source-signed live leases and separately qualified opaque MCP coordination; no cloud unlocking custody. |
| 030 | npm OIDC for the public companion / TRIAL | Hosted-runner publication of the smoke-tested mcp, extension, and cli packages. Stable graduation stays with the candidate policy. |
| 031 | Independent test jobs / ADOPT | Real security checks remain required; combined coverage uses source-bound function identities and missing load evidence stays explicit. |
| 032 | Bitwarden login passkey as later page control / ASSESS | Address-only control is historical; the owner-selected browser admission is recorded in ADR-039. The passkey ceremony stays in Bitwarden's client and is not implemented. |
| 033 | Owner-set allowance prompt modes / TRIAL | Accepted policy; an active allowance skips only the prompt, the release boundary still applies, and ask-every-time stays the default. |
| 034 | Narrow page-to-vault relay / TRIAL | Accepted policy; three fixed paths, two regions, closed headers and no storage/logging/retries, pending a possible Bitwarden origin exception that would retire it. |
| 035 | Two-sided binding with one fresh code / TRIAL | Accepted ceremony; the unlocked page shows a fresh six-digit code and the connection binds only when Grok Bot confirms the same one. |
| 037 | Owner-verified requests and modes on the page / TRIAL | Accepted wiring; the page holds the mode and each request, an allowance skips only the prompt, and the tools return the decision record only. |
| 038 | Owner-signed encrypted extension delivery / TRIAL | Scoped MCP, transient recipient enrollment, bounded signed envelopes and local TOTP; no unqualified ordinary-browser fill fallback. |
| 039 | Cookie admission and fixed setup deadlines / TRIAL | Per-room browser cookies, one-time invitations and server-enforced expiry; account identity and credential-release gates remain separate. |
| 040 | Mobile ceremony continuity and Web Push / TRIAL | Original challenge preserved without vault persistence; explicitly enabled opaque notifications route only to current pending decisions. |
| 041 | Trusted-browser Docker qualification / TRIAL | Real disposable vault/input composition; scripted local approval does not prove a physical Grok journey. |
| 042 | Staging hosted transport / TRIAL | Actual owner/extension control path with local consent and signed ciphertext; protected native isolation and production gates remain separate. |
| 043 | Single-code enrollment and shared status / TRIAL | One accepted code authorizes one receiver; same-connection copies share status, never keys or local release authority. |
| 044 | Saved URI policy and full private PSL / TRIAL | Default/Base and Host eligibility agree in discovery/sealing; unsupported path modes and missing fields refuse. |
| 050 | Persistent local CLI source / ASSESS | Owner-resumed MVP behind a default-off flag; one authoritative source, server-observed five-second lease and decision-only terminal approvals. |

| 052 | GBB-owned tutorial production / TRIAL | Versioned portable scenarios/assets and explicit review/publishing gates; exact pinned developer-only exceptions are owner-approved; production gates are unchanged. |

## 3. Y-Statement Summaries

- **ADR-001:** To reuse Bitwarden credential release while keeping the relay blind, use pinned Agent Access v0, accepting alpha-client compatibility and fresh-approval limitations.
- **ADR-002:** To follow approved-item extension fill without host credential plaintext, use opaque host orchestration and a restricted receiver, accepting managed-browser capability work.
- **ADR-003:** To persist connection keys without granting mutable database rows decryption authority, qualify receiver-bound encrypted bootstrap and independent revocation, accepting explicit KMS/MV3 recovery dependencies.
- **ADR-004:** To preserve fresh human approval for each release, keep the Bitwarden-side decision authoritative, accepting that stock cached approval remains insufficient evidence.
- **ADR-005:** To support later machine-secret automation, keep Secrets Manager separate from login grants, accepting P3 scope and its own isolation review.
- **ADR-006:** To support users before native access exists, retain existing platform Vault/Secure Form paths and non-production samples, accepting limited capability.
- **ADR-007:** To route ciphertext with abuse protection and managed presence, operate a hardened compatible relay, accepting operational ownership and interoperability gates.
- **ADR-008:** To prevent agent tools from observing extension-filled values, isolate privileged control and broker observations/cleanup, accepting platform engineering dependencies.
- **ADR-009:** To add Bitwarden without changing existing providers, retain provider registry, opaque entry dispatch and deterministic status routing, accepting namespace discipline.
- **ADR-010:** To keep repository tooling coherent, retain the accepted Bun/TypeScript workspace; ADR-016 proposes the explicit Chromium runtime boundary for the receiver.
- **ADR-011:** To develop without cloud credentials, retain local-first adapters and fixtures; ADR-016 proposes replacing host secret-bearing fill with a sample receiver path.
- **ADR-012:** To make changes reviewable and repeatable, retain path-filtered CI, normal hooks and release-please, adapting browser security tests through ADR-016 on acceptance.
- **ADR-013:** To keep edge/relay/metadata cloud-first, retain Workers, Durable Objects, D1 and KV; the requested target changes host credential placement, not these services.
- **ADR-014:** To allow bounded opted-in item discovery without releasing secrets, retain the two-stage permission boundary; target raw mapping custody moves to the receiver.
- **ADR-015:** To preserve shared upstream WebSocket URLs and verified fingerprint routing, the merged relay PR adopts per-connection gateways and fingerprint coordinators, accepting extra routing work.
- **ADR-016:** To follow the reviewed request/approval/status/grant/extension-fill control flow, make the restricted receiver the secret owner and keep the host opaque, accepting capability/key-bootstrap gates and no automatic F1 fallback.

- **ADR-017:** To qualify browser-safe protocol and worker lifecycle before real credential access, add a restricted synthetic receiver and private test pipe, accepting unavailable production bootstrap/fill and later host-isolation evidence.

- **ADR-015**: In the context of authenticating standard relay URLs before a fingerprint is known, we propose hibernating connection gateways plus fingerprint coordinators to preserve released-client compatibility, accepting additional actors and forwarding hops. ADR-015 refines ADR-013 and depends on ADR-007 transport hardening.

- **ADR-018:** To keep deployment identity away from repository dependencies/tests, build without credentials and promote verified bundles on a fresh runner, accepting artifact review, protected-environment and scoped-token requirements.

- **ADR-019:** To reject accidental credentials before publication, scan staged content and outgoing history with qualified offline tools, accepting local execution time and narrowly reviewed public fixtures.
- **ADR-020:** To keep mutable metadata and the ordinary controller from authorizing key use, independently enroll the receiver and require committed checkpoints and short live leases, accepting separate authority supervision and unqualified production identity.
- **ADR-021:** To review the first RC before publication, qualify a pinned proposal-only CLI with a frozen candidate and separate write job, accepting explicit repository permission and artifact-release gates.
- **ADR-022:** To preserve standalone Bun executables, qualify the owner-selected narrow runtime exception separately from npm dependencies and keep binary publication pending, accepting artifact-specific inventory/source/notice work.
- **ADR-023:** To implement restore-safe local fill without host credentials or leaked page copies, use independently witnessed receiver operations and pre-navigation fenced targets, accepting strict site compatibility and final target discard instead of ordinary Grok Bot browsing continuity.

- **ADR-029:** To make temporary setup browser-only and page closure withdraw access, use an owner-page vault client with short source-signed leases and an optional persistent local CLI, accepting browser compatibility, fresh-approval and native delivery qualification. The metadata-only companion remains a limited profile.
- **ADR-030:** To publish the mcp, browser extension, and cli packages without a stored npm token, use GitHub OIDC on the smoke-tested tarballs, accepting a maintainer grant and a separate stable-tag decision.
- **ADR-031:** To optimize each test layer independently, run separate required jobs and join complete timing/coverage evidence, accepting artifact exchange and qualified function-identity collection.
- **ADR-032:** To give the owner more control than a copied page address, record the earlier anonymous session-secret mode and propose Bitwarden's login passkey as a later browser-side control, accepting that the passkey is not implemented and does not approve a release.
- **ADR-033:** To interrupt the owner once instead of once per login, let them set a ten-minute, one-hour, one-day, or until-disconnect allowance on the access page that skips only the prompt, accepting that sign-ins inside the window proceed without a per-login decision while the open, unlocked page and the refusal-wins release boundary remain the real gate.
- **ADR-034:** To let the access page sign the owner into Bitwarden Cloud, whose CORS allow-list rejects our origin, relay exactly three fixed calls to the two cloud regions in our own Worker with a closed header policy, best-effort per-address limits and no storage, logging or retries, accepting that the login hash and vault session tokens transit our infrastructure in transit until a Bitwarden origin exception retires the relay.
- **ADR-035:** To bind one Grok Bot connection to one unlocked vault session, let the page mint a fresh six-digit code the owner reads aloud and let Grok Bot confirm it within two minutes and five attempts, accepting the extra owner step, hash-only storage and one indistinguishable refusal instead of any page-side or tool-side one-sided claim.
- **ADR-037:** To make the page the place each action is verified, keep the owner's approval mode and every login request on the session, let the page merge and restore allowances across copies and reloads, and let the tools return only the decision record, accepting that the owner must watch the page and that its earlier anonymous address-only control is now refined by the owner-selected admission requirements recorded in ADR-039.

- **ADR-038:** To deliver only selected fields without exposing them through MCP, use owner-signed HPKE envelopes and an enrolled restricted receiver with independently protected host integration, accepting that live Grok transport, observation controls and passkey signing remain unqualified.

- **ADR-039:** To admit browsers explicitly and bound unfinished setup, use a per-room HttpOnly cookie, one-time thirty-second invitations and a fixed ten-minute confirmation deadline, accepting cookie-loss recovery, invitation interception risk and separate account identity.
- **ADR-040:** To preserve mobile pairing continuity and request attention, retain only bounded confirmation/public metadata and explicitly enabled notifications, accepting browser-profile admission and separately qualified physical push delivery.
- **ADR-041:** To qualify real encrypted vault-to-browser input locally, use disposable Docker browsers and an independent website verifier, accepting scripted approval and trusted-browser observation limits.
- **ADR-042:** To connect the owner page and installable receiver in staging, use a trusted hosted control plane, single-code bounded receiver enrollment and fresh local per-fill consent, accepting agent/browser trust and separate production/device qualification.

- **ADR-043:** To finish phone setup with one human ceremony, bind one recipient to a grant expiring 120 seconds after code acceptance and automatically acknowledge its key, accepting trusted first-recipient selection and a fresh code on replacement. Same-connection copies share status while keeping private custody local.
- **ADR-044:** To offer logins according to their saved URI policies, preserve structured rules and use one full-private-PSL matcher for discovery and sealing, accepting refusal of modes needing unattested URL paths and a companion-specific Default behavior.
- **ADR-049:** To create release tags that cannot conflict, let one dispatched workflow check SemVer, both manifests, every existing tag's ancestry, hotfix lines and the commit's CI result before a no-checkout job writes the tag, accepting a repository setting that lets the workflow token create tags and a manual npm dispatch for stable versions.
- **ADR-050:** To keep Bitwarden access available without an open tab, let the owner hand the source from the unlocked page to a local CLI with a one-time 30-second code, fence the page at selection, offer the page's approval modes in the terminal and keep a sub-minute reconnect window, accepting that an allowance can now skip prompts while no page is open and that a restarted process needs the page again.

- **ADR-052:** To let GBB maintainers reproduce its films from one checkout, keep source recipes/assets and isolated development tooling in GBB, accepting explicit media-tool setup, local generated artifacts and independent review/publication gates.

## 4. ADR Dependency Graph

```text
ADR-001 pinned Bitwarden PSK/Noise transport
  -> ADR-007 relay/presence -> ADR-015 gateway topology (merged PR #11)
  -> ADR-016 restricted extension receiver and opaque controller
       -> ADR-002 component boundary
       -> ADR-003 receiver-bound keys and independent recovery authority
       -> ADR-004 fresh human approval
       -> ADR-008 browser/control/observation isolation
       -> ADR-009 provider and opaque tool dispatch
Accepted foundations: ADR-010 Bun workspace, ADR-011 local-first,
ADR-012 CI/hooks, ADR-013 Cloudflare, ADR-014 metadata permission boundary.
ADR-016 on acceptance supersedes only their specifically affected clauses.
ADR-012 CI/hooks -> ADR-019 offline development scans
ADR-012 CI/hooks -> ADR-031 independent test jobs and timing evidence
ADR-021 candidate boundary -> ADR-030 public companion npm OIDC
ADR-003 bootstrap + ADR-016 receiver boundary -> ADR-020 independent enrollment and live leases
ADR-012 release evidence -> ADR-021 draft-only candidate proposals
ADR-010 license constraint + ADR-012 release evidence -> ADR-022 runtime distribution proposal
ADR-008 isolation + ADR-016 receiver + ADR-020 independent authority -> ADR-023 fenced local fill
ADR-004 fresh approval + ADR-020 live leases + ADR-028 companion -> ADR-029 browser/CLI sources
ADR-029 owner page -> ADR-032 historical anonymous session secret, Bitwarden login passkey later
ADR-004 fresh approval + ADR-029 owner page -> ADR-033 owner approval modes and allowances
ADR-029 owner page + ADR-013 Cloudflare Worker -> ADR-034 narrow vault relay for the access page
ADR-029 owner page + ADR-032 anonymous session secret -> ADR-035 two-sided binding with one fresh code
ADR-033 owner modes + ADR-035 bound session -> ADR-037 owner-verified requests on the page
ADR-016 receiver + ADR-020 authority + ADR-029 source + ADR-037 decisions -> ADR-038 selected-item delivery
ADR-032 page control + ADR-035 confirmation + ADR-037 state -> ADR-039 browser admission and setup deadlines
ADR-035/036 pending code + ADR-037 decisions + ADR-039 admission -> ADR-040 mobile continuity and opt-in push
ADR-038 selected-item delivery + trusted browser -> ADR-041 Docker qualification
ADR-038 delivery + ADR-039 admission + ADR-040 mobile + ADR-041 evidence -> ADR-042 staging hosted transport
ADR-035 code + ADR-039 copies + ADR-042 trusted profile -> ADR-043 single-code enrollment/shared status
ADR-036 local vault + ADR-042 item eligibility -> ADR-044 saved URI policy/private PSL
ADR-011 local-first + ADR-019 secret-safe tooling -> ADR-052 GBB tutorial source ownership
```

[ADR-017](0017-local-mv3-receiver-capability-proof.md) records the local synthetic receiver capability proof, with production bootstrap/fill still gated. [ADR-018](0018-verified-worker-artifact-promotion.md) proposes verified Worker artifact promotion and a fresh credentialed runner; no production deployment is authorized by its status.

The user-requested offline development safeguard is documented in [ADR-019: Gitleaks and TruffleHog in Git hooks](./0019-offline-secret-scanners-in-git-hooks.md) (**Proposed**). It adds local staged/outgoing-history scanning and a narrow external-development-tool license exception without changing production gates.

The [independent enrollment and live-lease decision](0020-independent-receiver-enrollment-and-live-leases.md) records the functional local receiver/controller profile. The [standalone distribution proposal](0022-standalone-runtime-distribution-policy.md) records the owner-selected narrow runtime qualification and its unfinished publication conditions. The [local receiver fill decision](0023-local-receiver-fill-and-independent-effect-witness.md) records independent pre-effect witnesses, fenced targets and conservative post-input observation withholding; it does not qualify hosted post-login browsing. ADR-024 is reserved for the operational boundary workstream; ADR-025 records the local managed discovery vertical; ADR-026 is reserved for security E2E and ADR-027 for release assembly. The [authenticated companion proposal](0028-authenticated-grok-companion-integration.md) records metadata-only integration; the primary [browser-session/local-CLI decision](0029-browser-session-primary-and-local-cli-access.md) uses ADR-029; the [public companion npm decision](0030-npm-trusted-publishing.md) records OIDC publication of the mcp, browser extension, and cli packages; the [anonymous session and passkey proposal](0032-anonymous-session-and-bitwarden-passkey-control.md) records the earlier bearer-page-address model and the unimplemented Bitwarden login-passkey mode; the [owner-approved approval-mode decision](0033-owner-approval-modes-and-time-boxed-allowances.md) records the accepted ask-every-time/time-boxed/until-disconnect modes with the unchanged release boundary; the [narrow vault relay decision](0034-narrow-vault-relay-for-the-access-page.md) records the accepted page-to-vault relay and the two design clauses it narrowly supersedes; the [owner-approved binding-ceremony decision](0035-two-sided-binding-confirmation-code.md) records the accepted two-sided confirmation of one fresh code on the access page; the [owner-approved page-unlock decision](0036-unlocking-bitwarden-on-the-access-page.md) records the accepted unlocking of Bitwarden in the owner's browser — master password and keys in page memory only, derivation in the page's own worker under the one-token CSP relaxation, classic accounts with authenticator or e-mail second factors, everything else refused plainly; the [owner-verified request decision](0037-owner-verified-login-requests-and-approval-modes.md) records the accepted page-held approval modes and per-login requests with decision-record-only tool results; the [browser-admission and deadline proposal](0039-browser-admission-and-pairing-deadlines.md) records the owner-selected per-browser cookie, one-time invitations and ten-minute unfinished-setup deadline; the [mobile continuity and notification proposal](0040-mobile-confirmation-and-opt-in-web-push.md) records bounded code restoration and opt-in metadata-only push; the [trusted-agent browser qualification proposal](0041-trusted-agent-browser-docker-qualification.md) records the explicit ordinary-browser assurance boundary and disposable Docker vault-to-field test; the [staging hosted transport proposal](0042-staging-hosted-owner-extension-transport.md) records the actual trusted control plane and fresh local per-fill consent; the [single-code/shared-status refinement](0043-single-code-enrollment-and-shared-connection-status.md) records bounded enrollment and shared metadata without key sharing; the [saved-URI refinement](0044-saved-uri-policy-for-owner-selected-logins.md) preserves local item rules; the [validated release tag decision](0049-validated-ci-release-tags.md) lets one dispatched CI workflow create checked `v*` tags; the [persistent local CLI decision](0050-persistent-local-cli-access-source.md) resumes the optional CLI source of ADR-029; the [staged npm decision](0051-staged-npm-publication-for-every-release-tag.md) stages every release tag on npm for approval; next unreserved ADR number: **ADR-053**. ADR-015 was delivered by the merged relay PR and must not be reused. See [ADR conventions](../../.agents/skills/adr-architect/SKILL.md) and the [extension profile](../spec/13-extension-autofill-profile.md) for capability and activation evidence.

The first-candidate automation refinement is recorded in [ADR-021: proposal-only candidate policy](./0021-proposal-only-release-candidate-policy.md) (**Proposed**). It prepares draft RC proposals without approving publication or changing GitHub permissions. [ADR-049](0049-validated-ci-release-tags.md) replaces only its never-tags clause: release tags are created by the validated **Release · 0 Create tag** workflow, while publication stays a human step.

- [ADR-045: Owner-authorized hosted fill allowances and private account discovery](0045-hosted-fill-allowances-and-account-discovery.md) — Proposed; owner-approved staging refinement.

- [ADR-046: Static landing HTML with small browser enhancements](0046-static-landing-with-small-browser-enhancements.md) — Proposed; owner-approved measured performance refinement.

- [ADR-053: Deliver the Chrome receiver to the Web Store from release tags](0053-chrome-web-store-delivery-from-release-tags.md) — Proposed; owner requested implementation.
