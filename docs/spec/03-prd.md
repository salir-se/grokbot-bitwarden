# 3. Product Requirements Document (PRD)

**Primary product journey selected on 2026-12-03:** temporary access through our hosted webpage is the default. The user unlocks Bitwarden in the page, confirms the exact Grok Bot connection from both sides, leaves the page connected while needed and disconnects/closes it to withdraw access. A local CLI is an optional persistent-availability source, not default setup. No default local install, CLI/container or manual token copying is required. [The primary design](../architecture/browser-session-access.md) and [BSA-01..12](04-requirements.md#45-primary-browser-session-and-local-cli-access) define bounded close/liveness semantics, source-side browser custody and unchanged fresh per-release approval. The journey is selected; implementation, actual host integration and the browser UserClient approval surface remain unqualified.

The access decision also checks a user-side unlock boundary. Closing the owner webpage, locking the vault, or withdrawing the unlock proof stops new releases. An abrupt loss with no event expires authority within five seconds of the last accepted proof. An already submitted website login stays submitted. The local CLI applies only after the owner explicitly selects it; that selection fences the webpage first. The CLI still cannot release without a current user-side unlock proof. Hardware key, Google authentication, and Bitwarden Authenticator are reserved unlock kinds and are not implemented. [UL-01..06](04-requirements.md#46-user-side-unlock-boundary) and [US-28](05-user-stories-acceptance.md#us-28-control-bitwarden-access-from-the-owner-webpage-m) state that check. It does not replace BSA-01..12.
Status: **DRAFT v4 target proposal**. No ADR acceptance, product approval, platform commitment, or production activation is implied. The baseline below preserves TOTP in P2 and the existing 10k-connections-per-region NFR; brainstorming alternatives remain unapproved.

Relay reliability correction: the local relay enforces its original five-second authentication deadline through admission, proof verification and registration; a disconnected session cannot be revived by a late completion. Coordinator outages fail the upgrade safely, and at most 16 pending client messages are retained per connection before a fixed policy close. This resource bound is provisional; native production activation remains gated.

## 3.1 Problem
Users who keep their logins in Bitwarden cannot let Grok Bot sign in for them without either pasting passwords (unsafe), re-entering them in a Secure Form (friction), or duplicating them in the Grok Bot Vault. 1Password users have an approval-gated native extension fill flow; its reusable approvals are not the fresh-per-release policy required here. Bitwarden's open-source user base (including this owner, whose bot already has a Bitwarden org) has none. Bitwarden's own MCP server returns secrets to the model, which is not acceptable.

## 3.2 Goals
- G1. Bitwarden users sign in through Grok Bot with per-login approval and zero secret exposure to the model.
- G2. Parity with 1Password tool surface and UX so agents, skills, and users need no new concepts.
- G3. Works for free Bitwarden accounts, EU cloud, and self-hosted servers without Grok Bot code changes (server choice is client-side).
- G4. Revocable, auditable, least-privilege (one credential per approval, TTL-bound).
- G5. Provide a clean provider abstraction so a third provider (e.g. Dashlane, listed as a protocol contributor) can be added.

## 3.3 Non-goals
- Not a Bitwarden vault browser/manager inside Grok Bot.
- Not unattended, approval-free access (violates G4). The owner-approved modes of [ADR-033](../adr/0033-owner-approval-modes-and-time-boxed-allowances.md) refine this without re-opening it: an allowance the owner sets on the access page — exactly ten minutes, one hour, or one day, or until disconnect — skips prompts only while it is active and only while the page is open and unlocked. Every release still passes the release boundary, an access refusal always wins, ask-every-time stays the default, and routines still receive no implicit grants (FR-21).
- Not storing Bitwarden master passwords, vault API keys, or `BW_SESSION` unlock tokens in Grok Bot. Agent Access identity/Noise keys are a different category and follow ADR-3.
- Not replacing Grok Bot Vault.

## 3.4 Personas
| Persona | Needs |
|---------|-------|
| Owner (Oleksandr) | Connect once from the phone/desktop; approve sign-ins; see what was used; disconnect anytime; keep Bitwarden as source of truth |
| Agent / bot (Grok Bot main agent, Marketing - Distro Bot, routines) | Know whether Bitwarden can be used; request logins in batch; fill without seeing secrets; clear errors to fall back to Secure Form |
| Organization admin (Salir bot org owner) | Limit which collection(s) an agent connection may reach (P3); understand free-plan limits; revoke |
| Security reviewer | Verifiable invariants, audit trail, threat model |
| Grok Bot support/on-call | Observable state machine, error codes, runbook |

## 3.5 Scope phases

| Phase | Included | Depends on |
|-------|----------|-----------|
| **MVP (P1)** | Browser-session default connection with two-sided confirmation and managed secure pairing where required; optional local CLI source for persistent availability; status/health, preference, request 1-5 logins with per-login approval in Bitwarden UserClient, fill+submit username/password into box browser, disconnect from settings, audit log, revocation, errors/fallbacks, feature flag | D-1 relay, D-2 fresh-approval profile, A-1 managed receiver/controller capability proof |
| **P2** | Save generated password to Bitwarden on sign-up (needs credential-create), TOTP fill, rendezvous-code pairing UX with handshake-fingerprint check, multi-connection | Writes depend on D-3; TOTP has no write-protocol dependency and remains P2 by current draft scope |
| **P3** | Collection/org scoping of connections, per-agent allow-lists, Secrets Manager for machine secrets (ADR-5), passkeys (WebAuthn assertion via UserClient), approval-policy engine for trusted routines | Bitwarden features; SpaceXAI routine model |

## 3.6 Success metrics
| Metric | Target |
|--------|--------|
| Secret leakage incidents (canary hits in model-visible channels) | 0 (hard gate) |
| Connect completion rate (card shown -> CONNECTED) | >= 70% |
| Request -> approval success (excluding user deny) | >= 90% |
| Fill submitted rate after grant (supported pages) | >= 90% |
| Median human approval latency | tracked, no target (human-bound) |
| Platform overhead approval->submitted | p95 <= 4 s |
| Fallback to Secure Form after Bitwarden failure completes the task | >= 95% |
| Support tickets per 100 connections | < 5 |

## 3.7 Risks
| ID | Risk | Likelihood | Impact | Mitigation |
|----|------|-----------|--------|-----------|
| R-1 | Agent Access is early alpha; protocol breaking changes | High | High | Pin versions, wrap behind `AgentAccessTransport` interface, contract tests against repo's example provider, track upstream |
| R-2 | Approved plaintext exists in the hosted receiver and destination page; compromised browser controls can expose it | Inherent boundary | Critical | [Extension profile](13-extension-autofill-profile.md): receiver-only transient payloads, opaque host API, broker exclusion, exact-origin/document binding, cleanup/quarantine and canary proof. No claim of zero plaintext anywhere in hosted infrastructure. |
| R-3 | Agent Shell/CDP or an untrusted replacement extension bypasses receiver isolation | Unvalidated | Critical | Qualify reviewed artifact, private worker channel, browser process/profile isolation and observation exclusion before real-vault use; T-SEC-05/05b and AC-18.1..18.10. |
| R-4 | UserClient offline/locked -> poor UX for routines | High | Medium | Clear errors, status shows `user_client_online`, fallback to Secure Form |
| R-5 | Relay is demo-grade, SPOF, metadata exposure | Medium | Medium | Dependency D-1; configurable relay URL; relay sees only ciphertext (V protocol) |
| R-6 | Rendezvous MITM (24-bit fingerprint) | Low | High | PSK default; fingerprint check mandatory in rendezvous (P2) |
| R-7 | No purpose metadata in v0 approval prompt: user can't see why | High | Medium | Show companion Grok Bot card with goal/reason; request Bitwarden add purpose field (open item in protocol) |
| R-8 | Pairing token (PSK) leaked via chat | Medium | High | Token entered only in card secure field, never chat; short expiry; rotate on connect |
| R-9 | Host-binding bypass (fill into wrong site / iframe) | Low | Critical | Exact-origin check, top-frame only, https only (SEC-6) |
| R-10 | Branding/legal: using Bitwarden name/logo | Low | Low | Follow Bitwarden brand guidelines; "Bitwarden" nominative use |

## 3.8 Dependencies
| ID | Dependency | Owner | Status |
|----|-----------|-------|--------|
| D-1 | Production-grade Agent Access relay (hosted or self-hosted) | SpaceXAI Infra | Proposed self-hosted hardened relay; §7.8 profile and operation unvalidated. Demo relay prohibited for production. |
| D-2 | UserClient arrangement enforcing fresh explicit approval for every release | SpaceXAI Security / Bitwarden | BLOCKED_SCOPE_ONLY: stock CLI is usable for sample protocol experiments; v0 cannot prove fresh-human rather than cache/policy approval (ADR-4). |
| D-3 | Credential create/update in protocol; structured errors; purpose metadata | Bitwarden | Listed as open items in protocol v0 [V] |
| D-4 | Host controller, managed restricted receiver and private browser/worker control | SpaceXSI platform owner | Unverified; PR-08a capability proof precedes receiver/fill implementation scheduling. |
| D-5 | Card/UI framework for Connect card with secure field and Settings page | SpaceXAI | Exists for 1Password [D] |
| D-6 | Brand/partner approval from Bitwarden to be listed as integration | SpaceXAI/Bitwarden | Open |

## 3.9 Open questions (updated 2026-12-02; see `11-gap-analysis-and-research.md`)
1. **Native UserClient (D-2):** No desktop/mobile approval UI has shipped yet (open request `bitwarden/agent-access#166`, 2026-11-30). The default product target is now our browser-owned vault client, with local CLI as an optional persistent source. Neither that browser client nor official mobile/desktop approval support is qualified; the earlier `aac listen` path remains a technical compatibility candidate, not required default setup.
2. **Production relay (D-1):** Bitwarden's default relay (`wss://ap.lesspassword.dev`) is explicitly *"not hardened for production"* (`ap-relay/README.md`). Baseline MVP on a **SpaceXAI-operated, hardened fork/build of Apache-2.0 `ap-relay`** with peer-presence & rate limiting (G-01, G-04, G-14).
3. **Managed receiver capability (A-6):** No stock Bitwarden API was established; upstream #167 remains open. Qualify a reviewed project-owned receiver or a supported upstream implementation against [profile 13](13-extension-autofill-profile.md). Sample bridge work proceeds now; lack of support returns `FEATURE_UNAVAILABLE`, not raw-CDP password typing.
4. **Fresh approval (A-8 / SEC-2):** Timed `ApprovalCache` is incompatible with the hard per-release human-approval requirement. Stock v0 provides no trustworthy fresh-prompt provenance. Recommend retaining SEC-2 and blocking production activation until a reviewed UserClient arrangement enforces it; sample-only mocks and protocol work can proceed. Disabling a cache by instruction alone does not close this gate.
5. **Multiple connections per user:** MVP = 1 active, schema supports N (no external blocker).
6. **Connection scope (per user vs per bot):** Proposed MVP = one connection per authenticated user, available to that user's bots; each grant is separately bound to its originating conversation/agent/browser context and is not transferable between bots. Platform confirmation gates activation, not specification or mock work.
7. **Privacy and key bootstrap:** Confirm receiver/browser memory handling, external KMS identity, private session-key bootstrap, residency, retention and restore/revocation. The host controller/backend must not receive credential payloads. Hosted-browser plaintext is disclosed honestly; no heap-erasure guarantee is assumed.
8. **TOTP format (Resolved [V], G-03):** `bitwarden.rs` returns raw `login.totp` verbatim (bare Base32 secret, `otpauth://`, or `steam://`) via `bw get item` — **works on Free Bitwarden accounts**. The restricted receiver MUST classify and compute codes for all formats and fail closed on unrecognized values.


## 3.10 Delivery gates and proposed baseline

This pack specifies **Track 1, a native first-party/partner proposal**. Public MCP/plugin packaging does not grant access to native credential-provider registration or the isolated browser control plane. A non-secret Track 2 companion is optional and is not an alternate implementation of the native fill promise. The platform analysis is a source-backed design input, not a platform commitment or an independently validated runtime contract.

**Companion discovery clarification (2026-12-04):** The implemented Track 2 endpoint is configured by HTTPS `/mcp` URL in Grok Bot's custom connector dialog. Developers can expose a local Worker through a tunnel; marketplace publication is a separate reviewed distribution path. The current service supplies guidance, redaction, and a secret access page reached from a three-minute phone link. That page is anonymous session-secret mode: the unguessable address is the only control, and it does not identify a Bitwarden account. A Bitwarden login passkey is a proposed later control that would run in the owner's browser before unlock or approval. It is not available. The service does not unlock Bitwarden or look up a vault. The owner-approved binding ceremony of 2026-12-04 is implemented on the page: after the owner unlocks Bitwarden there and presses **Approve Grok Bot**, the page shows a fresh six-digit code for two minutes, the owner reads it to Grok Bot, and Grok Bot confirms it with `bitwarden_pairing_confirm` — the session binds only when both sides have confirmed the same code, every refused attempt looks identical, and Disconnect revokes the page for good. If the code expires or the attempts run out, the owner presses **Show a new code** on the still-open, still-unlocked page and reads the fresh one; no reload, no second unlock. The ceremony completes only once the separate Bitwarden unlock work lands; until then the page says plainly that unlock is not available and offers no way to pretend to unlock. Its Cloudflare runtime entry must load successfully without exposing library constants as service entrypoints. See the [connection guide](../grokbot-connection-guide.md), [ADR-032](../adr/0032-anonymous-session-and-bitwarden-passkey-control.md), and [ADR-035](../adr/0035-two-sided-binding-confirmation-code.md).

The public companion limits each request to 65,536 actual UTF-8 bytes, including its JSON envelope, before parsing or scanning it. Oversized streamed uploads are cancelled with a fixed, non-reflecting HTTP 413 response; unreadable or invalid UTF-8 bodies receive HTTP 400. Content-Length is not trusted as the input-size authority.

| Gate | Recommended resolution / evidence | Work permitted now | Owner and trigger |
|------|-----------------------------------|--------------------|-------------------|
| Fresh approval and isolation | Retain SEC-2; reject timed-cache releases. Existing draft constraints (C) and the documented upstream policy/cache path (B) show the gap; no reviewed enforcement arrangement exists in this repository. | Sample-vault mocks, contract tests, isolation prototype. No production credential releases. | Security lead + Bitwarden/client maintainer; before any real-vault pilot. |
| Platform and data lifecycle | Obtain native registration/browser-control ownership, validate the extension/broker isolation in profile 13, and approve live-key/backup/restore handling. The source PDF is evidence of a reported architecture (C), not partner authorization. | Draft APIs, fake platform adapter, schema/lifecycle verification. | Platform engineering + security/privacy owners; before production connection creation. |
| Product and operations baseline | Keep current phases and 10k regional NFR as proposed; do not silently adopt brainstorming TOTP-to-MVP, 500–1k scale, Rust, or per-box topology recommendations. Validate the managed relay profile before enabling it. | Implementable draft and measurement plans; optional scope alternatives documented separately. | Product + infrastructure leads; before the implementation baseline is accepted. |

Proposed EARS requirements (status is metadata, not approval):

- **PRD-G1 — BLOCKED_SCOPE_ONLY; evidence B/C:** If fresh per-release human approval has not been validated for the selected client arrangement, then the Credential Tool Service SHALL refuse production Bitwarden credential requests.
- **PRD-G2 — PROVISIONAL; evidence C:** While native platform registration and isolated browser-control access remain unconfirmed, the Integration Test Harness SHALL execute credential-flow tests against sample credentials and fake platform adapters only.
- **PRD-G3 — PROVISIONAL; evidence C:** When the product owner accepts an implementation baseline, the Specification Maintainer SHALL record its phases, scale target, decision owner, date, and superseded proposals in the specification resolution register.
- **PRD-G4 — APPROVAL_REQUIRED; evidence C:** Before production connection creation is enabled, the Release Controller SHALL require recorded security/privacy approval of live-key deletion, backup retention, and restore fencing.

Verification: given an unvalidated client or missing platform/data-policy gate, when production activation is attempted, then no real-vault request or connection is created; sample-only tests remain executable. Inspection of the accepted baseline must identify an owner/date and leave rejected brainstorming proposals non-normative. No such activation or acceptance test has been executed by this documentation pass.

## 3.11 PR-04 local relay delivery

The local Track 1 relay now accepts the released client's shared WebSocket URL, verifies its signed challenge response and forwards opaque payloads across per-fingerprint coordinators. A hibernating per-connection gateway is necessary because the peer identity is unknown when the socket opens; [the proposed gateway refinement](../adr/0015-authenticated-relay-connection-gateways.md) preserves the accepted fingerprint topology.

Local limits distinguish the 65,535-byte decoded Noise payload from its JSON envelope. The implementation enforces five sockets/fingerprint and twenty/IP, plus explicitly provisional per-minute abuse budgets documented in the package README. These controls do not establish fresh human approval, private presence, production scale or resistance to malicious Cloudflare account administrators. Production upgrades remain disabled. Local Wrangler/workerd outcomes cover real handler wiring, payload preservation and fan-out limits; actual host idle eviction/resumption remains a deployment validation task.

## 3.12 Extension-backed delivery direction

The requested target follows 1Password/Bell orchestration while keeping Bitwarden PSK/Noise and fresh user approval: request → approval → opaque grant → restricted extension fill → bounded receipt → separate website verification. The host `fill-executor` package becomes an opaque Fill Controller; approved payloads and raw item mappings belong in the receiver. [Profile 13](13-extension-autofill-profile.md) and [ADR-016](../adr/0016-extension-backed-approved-item-autofill.md) define the target, failure cases and capability gate. The former plaintext-argument interface is removed by the local opaque-controller implementation in 3.15; raw-CDP password typing remains superseded and cannot serve as a fallback or production completion claim.

## 3.13 PR-05 managed presence and retention

The managed relay implements the private controller registration/revocation path and the unchanged [receiver presence frames](07-architecture.md#78-managed-relay-presence-profile-v1). Registration requires both Cloudflare runtime-verified mTLS metadata and a configured controller's Ed25519 signature, scoped to its exact allowed user IDs, connection, receiver, authenticated relay session and transport epoch. Public certificate headers and mutable D1/KV state cannot authorize queries. Presence is checked through the paired fingerprint's coordinator across gateways; unreachability is unknown, never proof of offline. Production WebSocket upgrades remain disabled.

The daily scheduled handler executes one bounded native D1 repository purge for the existing 90-day audit, 30-day terminal-grant and 24-hour retired-connection policies. Its KV time/count record reports retention-job health only, not receiver presence or authorization. Local workerd outcomes use synthetic identities, local D1/KV and an isolated fixture that injects trusted runtime certificate metadata. They do not prove deployed Cloudflare certificate policy, real-client presence interoperability, managed receiver support, load/cost, or native activation. Large controller-owner allowlists, trust-root rotation and 10k regional capacity still require provisioning and deployment validation; no smaller supported capacity is inferred.

## 3.14 PR-08a local receiver capability proof

A project-owned synthetic-only MV3 artifact now runs the pinned Agent Access codec in Chromium without Bun/Node globals, authenticates to the local Worker/DO relay and retains approved sample items in receiver memory behind opaque status handles. One user/connection owns one transport epoch; conversation/agent/browser contexts have independent grants. The proof checks strict commands, shared origin policy, ingress/receipt bounds, expiry, context isolation and forced worker stop/start. Its private host supervisor uses an inherited DevTools pipe and never sends credential values through its command facade.

This is local capability evidence, not production key custody or native autofill. Published fixture keys are receiver-internal test inputs; real PSK ingress/external-authority delivery, artifact/channel attestation, fresh UserClient human approval, Grok Bot installation/coexistence, browser observation isolation and form input remain unavailable/gated. `fillGrantedLogin` and production bootstrap fail closed. See [the proof package](../../packages/browser-receiver/README.md) and [ADR-017](../adr/0017-local-mv3-receiver-capability-proof.md).

## Verified Worker promotion boundary

Operator deployment now builds and verifies the real Worker artifacts without Cloudflare credentials, then validates the fixed files/source/digests in a fresh environment-selected job. Real publication requires reviewed main SHA and manifest digest, safe resource IDs and a required-reviewer rule preventing self-review. Configurations are workflow-owned, Wrangler is pinned and runs `--no-bundle`, and only the final publication step receives the token. Default dry-run is credentialless and runs without a protected deployment environment or its variables; it validates synthetic IDs, not real provisioning. Only publication attaches the chosen protected environment. Remote SQL migration is a separate reviewed operation. This prepares infrastructure promotion, not native activation or a standalone binary release. See the [runbook](../runbooks/verified-worker-promotion.md) and [Proposed ADR-018](../adr/0018-verified-worker-artifact-promotion.md).

The fixed relay template retains all three merged DO classes/migrations, D1/KV and daily retention Cron. Presence authority defaults deny; real promotion may use strictly validated public controller roots and exact HTTPS audience only from the selected environment's variables. Dry-run always emits no presence authority. Neither artifact-provided configuration nor unverified certificate headers supply that authority, and native upgrades remain disabled.

Fresh promotion setup SHALL place its fixed Node/Wrangler tool configuration in the actual installation/execution directory and scope trust to that generated directory. Tool selection SHALL work independently of repository configuration and project environment export.

## Repository secret-scanning safeguards

When a developer commits, the repository SHALL run pinned Gitleaks and TruffleHog against the final added/modified staged file blobs after formatter restaging. When a developer pushes, it SHALL scan every outgoing changed blob and commit message, including merge-only changes and all reachable history for new branches. Missing/erroring scanners SHALL block; no provider verification, update check or candidate-bearing output is permitted. Reviewed allowances SHALL match scanner, rule, exact path and candidate digest. This developer safeguard does not approve native activation or change application dependency licensing; the separately installed TruffleHog development executable has the explicitly requested narrow exception described in [the proposed scanner decision](../adr/0019-offline-secret-scanners-in-git-hooks.md).

## First-candidate proposal policy

When release automation plans a candidate, it SHALL permit only `0.1.0-rc.N` with a canonical positive integer counter, beginning at `0.1.0-rc.1` from an empty manifest. It SHALL reject stable/different-window versions and human/configuration `Release-As` overrides, including applicable merged-PR override blocks. Only the workflow may freeze the validated next candidate for the pinned proposal CLI. A read-only qualification job SHALL precede a fresh tool-only write job; the token SHALL appear only in its final proposal step, without project execution or lifecycle scripts.

The current workflow SHALL create/update draft proposals only, with GitHub release creation disabled. It SHALL expose failures rather than mask the current repository bot-PR permission restriction. This preparation SHALL NOT publish tags, Releases, binary/extension assets, deploy resources or approve native activation. Artifact publication, version graduation and real-vault use remain separately reviewed gates. See [policy and operator procedure](../architecture/release-candidates.md).

## Standalone binary distribution readiness

Before a standalone executable is considered ready for publication, its review SHALL cover the embedded runtime as well as npm dependencies, with target-specific identities, complete artifact inventory, applicable notices/source materials and bound build/test provenance. The existing npm license gate SHALL NOT be described as proof of the complete executable's licensing. The owner selected qualification of a narrow exception for native components embedded by pinned Bun 1.4.5 in the standalone controller/Browser Host and authority executables, subject to the [runtime policy's outstanding qualification conditions](../adr/0022-standalone-runtime-distribution-policy.md). Publication SHALL remain pending until those conditions are met. Application/npm dependencies, receiver contents, unrelated runtimes, unreviewed upgrades and external marketplace restrictions remain outside this exception. Local source implementation and compiled functional tests can continue.

## 3.15 PR-08 functional local sealed receiver and controller

The local native stack now provides a compiled host controller and independently managed Browser Host/key-authority roles, rather than a plaintext `FillBackend` stub. Management provisions random pairing keys, independently enrolls the receiver's nonexportable public recipient and pins its artifact. Ordinary controller commands carry only signed sealed bootstrap/checkpoint state, leases and bounded grant metadata. A local sample task can request, approve/deny, inspect status/events, cancel its own context, recover the transport after restart and disconnect. Cancellation fences its context/grants before remote teardown; if acknowledgment is unavailable, the local profile reports cleanup pending and fences the shared connection instead of keeping cancelled work live. Confirmed cancellation remains confined to its context. Filling and observation exclusion remain PR-09; production activation remains gated.

Proposed local behavior: readiness requires independent committed checkpoint acknowledgment and a live permit of at most five seconds. Controller/authority partition cannot extend that deadline. Durable request reservation precedes sending an epoch/context-bound wire ID; delayed old responses cannot grant a new context after same-key transport recovery. Application database restore cannot supply independent authority. Explicit denial blocks automatic same-conversation/origin retry; only a separate direct owner management authorization permits one new request, which still needs a new human decision. Existing five-denial/600-second pause defaults remain provisional. See [sealed bootstrap decision](../adr/0020-independent-receiver-enrollment-and-live-leases.md) and [local profile contract](13-extension-autofill-profile.md#137-functional-local-sealed-profile).

The local prototype does not establish a real Bitwarden UserClient decision, Grok Bot platform registration, authenticated mTLS, production KMS or protected browser observations. [Official hosting documentation](https://docs.grok.com/grok-bot/security#hosting) offers hosted cloud execution, not a self-host/BYO Grok Bot image; local containers/browser fixtures are not real Grok Bot qualification. No AppImage installation or automation is part of this implementation. The existing native feature flag stays off; `local-sealed-v1` is an explicit test profile rather than a production bypass.

## 3.16 PR-09 local receiver fill and protected operation receipts

The next local slice turns an approved sample grant into actual receiver-only input on a managed HTTPS document. Public `FillCredential` retains required `site`, default `mode:"login"`/`submit:true` and exactly `{ok,submitted,fields_filled}` success output. Login stage selection is private. A clean acknowledged username stage may continue to password entry with the same item and original deadline; password completion or a non-submitting fill consumes it. TOTP and password creation remain unavailable P2 capabilities.

Before a fill-enabled profile sends any credential request to the paired peer, the Broker SHALL refresh its live management-owned target and require its exact HTTPS origin to match the requested site. An off-target prompt-injection request returns `HOST_MISMATCH` before approval or peer dispatch; absent/stale targets fail unavailable and an active/tainted target remains excluded. The authority records an independent pre-effect witness before issuing a short fill permit. Application snapshots cannot erase this evidence or make a possible submission replayable. The Broker binds an actual Chrome tab/frame/document and establishes input/observation exclusion before preparation; receiver-only input independently checks the permit, live lease, expiry, context and safe form destination before each effect. Cancellation/revocation remains actionable while execution awaits a receipt.

For the local qualification, management must create a fresh target and install verified exact-origin network/CSP fences before its first website script. Native and same-origin AJAX acknowledgment uses receiver-internal request metadata, never intercepted bodies/headers or host credential delivery. After possible input the local Broker withholds raw observations and generic input. It may retain that fenced target solely for a chained username/password workflow, then must verify final target discard; uncertain cleanup/destruction remains quarantined. When Chrome acknowledges target closure before tab removal is visible, the local Broker SHALL continue checking actual tab absence under a provisional one-second monotonic confirmation budget within the unchanged six-second host request bound. An acknowledgment alone never proves discard; failed/malformed lookup or persistent presence keeps quarantine. `submitted` is not signed in, and this policy does not supply normal hosted Grok Bot post-login browsing continuity.

Status: the targeted compiled HTTPS journey passed 96 assertions, with separate actual DOM/Broker outcomes and reciprocal review. Combined latest-main full gates passed; root independent closure and normal hooks remain required before the source commit. The [local fill decision](../adr/0023-local-receiver-fill-and-independent-effect-witness.md) and [private profile contract](13-extension-autofill-profile.md#138-local-fill-operation-profile) record the exact scope. Production activation, real UserClient fresh approval, platform registration/isolation and artifact publication retain their separate gates.

## Local managed metadata discovery (PR-10)

The local native profile adds a working two-stage discovery path without changing the existing P2 product classification or the public MCP companion. The owner must explicitly configure the actual paired peer for our `gbb-managed-discovery-v1` profile through independent trusted management. Stock or unconfigured clients remain unavailable and receive no speculative extension frames. An explicitly configured but disabled profile returns `FEATURE_DISABLED` before querying the peer.

Search publishes only at most ten opaque references, sanitized names and registrable hosts. Raw IDs remain volatile in the extension receiver, fully bound to the user/connection/conversation/agent/browser/epoch and an original absolute lifetime of at most 300 seconds. A persistent independent authority enforces at most 30 query attempts per rolling hour across contexts, restarts and re-enrollment; an application flag or restored controller journal cannot authorize or reset it.

Selecting an opaque reference still requires a separate exact-item request and the existing exact-origin fill guards. Our managed release nests the pinned upstream `query:{id}` shape in one correlated custom request/reply; it never substitutes a domain query. The test peer requires an explicit one-shot owner-fixture decision and attests only that scripted protocol event. Every fixture keeps `production:false` and `fresh_approval_verified:false`. Real Bitwarden fresh-human approval and hosted Grok Bot capability remain independent activation gates.

Fresh receiver-signed nonces bind authority checks before and after asynchronous peer work. Permits last at most five seconds and never extend an original operation deadline. Opt-out/revoke invalidate pending work and old mappings on observation; the authority transaction defines the short lease's linearization point, so a change immediately after issuance is not promised to cancel an already issued check instantaneously. Unknown authority or cleanup refuses further disclosure and preserves explicit uncertainty. See [the managed discovery decision](../adr/0025-local-managed-discovery-and-targeted-release.md) and [implementation/evidence handoff](../plan/pr10-discovery-module-handoff.md).

## Authenticated Grok Bot companion integration — proposed

The next companion vertical packages a versioned plugin manifest, MCP configuration and skill, authenticates the account, and demonstrates installation, tool discovery and actual owned connection status in a real Grok Bot account. The existing public companion is guidance-only; hosted OAuth, an installed plugin, a local metadata adapter and live account status are not implemented by this specification update. Native production remains gated.

The companion authenticates access to non-secret metadata. It adds no MCP login-request, fill, save, vault-value, arbitrary Shell/CDP or native-management tool. A local adapter exposes only reviewed health/status operations; it cannot expose the private Browser Host socket or choose a browser target. A hosted client needs a verified reachable HTTPS route; a loopback listener alone does not establish cloud connectivity. Successful account login or a notification reply does not authorize credential release.

The user experience distinguishes connector authentication, Bitwarden pairing, approval pending, fresh Bitwarden approval, fill submission and uncertain completion. Pairing/session material enters only an independently qualified secure path directly to its permitted secret owner. If that path is unavailable, the companion supplies non-secret instructions and refuses secret collection. Chat buttons, OAuth consent and desktop Accessibility automation cannot approve in Bitwarden. Only current independently validated Bitwarden-side approval can support the existing origin/context/epoch-bound receiver grant.

The [integration design](../architecture/grok-companion-integration.md), [draft decision](../adr/0028-authenticated-grok-companion-integration.md) and [PR-14 plan](../plan/pr14-grok-companion-integration.md) define this proposed work. The native MVP still requires multi-site orchestration, concurrent isolated contexts and usable post-login continuation; current single-target discard is local evidence, not a smaller replacement product requirement.

The same public companion can be packed as `@salir/grokbot-bitwarden`. The first registry publication is three distinct packages from the same OpenID Connect job: `@salir/grokbot-bitwarden-mcp` (the companion plus a non-secret descriptor), `@salir/grokbot-bitwarden-extension` (a Manifest V3 package whose service worker does not read vault data), and `@salir/grokbot-bitwarden-cli` (a command that prints its published version). A GitHub-hosted job smoke-tests those tarballs and publishes them when a maintainer pushes a stable `vX.Y.Z` tag, or recovers an existing tag through workflow dispatch. The workflow filename is `npm-release.yml`. Maintainer setup is in the [npm trusted publishing runbook](../architecture/npm-trusted-publishing.md) and [ADR-030](../adr/0030-npm-trusted-publishing.md). Draft `0.1.0-rc.N` proposals and `credential_provider_bitwarden` stay on their existing gates.

Staging Workers are `grokbot-bitwarden-ap-relay-staging` and `grokbot-bitwarden-mcp-plugin-staging`. `bun run deploy:staging` publishes that pair from a maintainer machine. `.github/workflows/deploy.yml` publishes the same pair from `main` when `environment` is `staging` and `dry_run` is false. Presence audience and controllers stay empty, MCP OAuth stays unset, and the Tail Worker stays detached. Production Workers are not that target.

The public install page is [https://gbb.salir.one](https://gbb.salir.one). It is a Bun React page. A visitor copies a Grok Bot custom connector whose server URL is [https://gbb.salir.one/mcp](https://gbb.salir.one/mcp), and copies `bunx @salir/grokbot-bitwarden-cli` so Bun installs that package and runs it on their machine. The page states that the companion does not read a Bitwarden vault and that the command prints `grokbot-bitwarden-cli 0.1.0` and does not unlock Bitwarden. Search and answer-engine metadata use the same facts. The install page and the access pages link to Buy me a coffee at [https://buymeacoffee.com/salir](https://buymeacoffee.com/salir). This page is not the browser-session vault client in the primary journey. A pairing link that has been opened leads to the same page address for five more minutes, and a page that nobody has kept open for 24 hours stops working.

Because Bitwarden Cloud's CORS allow-list rejects our page's origin, the access page reaches the Bitwarden cloud servers only through the Worker's fixed vault relay — three allow-listed calls to the US and EU regions under a closed header policy, best-effort per-address limits, and no storage, logging, or retries — as the owner approved in [ADR-034](../adr/0034-narrow-vault-relay-for-the-access-page.md); the master password and vault keys stay in the owner's browser, and if Bitwarden ever admits our origin the relay is retired for the direct path.
