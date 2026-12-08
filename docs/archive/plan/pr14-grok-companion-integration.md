# PR-14 — Authenticated Grok Bot companion integration

> **Historical — not maintained.** Moved from `docs/plan/pr14-grok-companion-integration.md` to the [archive](../README.md) on 2026-12-07. It records the state when it was written and is not updated; use the [documentation hub](../../README.md) for current documents.

**Product priority update:** [the selected browser-session/local-CLI journey](../../architecture/browser-session-access.md) is the primary target. This PR-14 document retains the earlier metadata-only lane; it is not the complete primary journey or permission to expose native commands. The separate access-coordination profile needs source/account/receiver contracts, browser vault-client and live-lease qualification, then real Grok delivery/continuation evidence. Implementation remains paused.

Date: 2026-12-03.

Status: documentation plan only. The owner has paused implementation; this document does not resume it or authorize deployment, marketplace submission, account changes, tags or releases. US-25 is reserved for this workstream; release acceptance uses US-24 separately. The canonical requirements are GCI-01 through GCI-14 in [requirements](../../spec/04-requirements.md), with the corresponding story in [acceptance criteria](../../spec/05-user-stories-acceptance.md). The [roadmap](../../plan/pr-train-roadmap.md) owns ordering, and [Proposed ADR-028](../../adr/0028-authenticated-grok-companion-integration.md) records the companion boundary. Proposed decisions do not amend Accepted ADR bodies.

## Starting point and evidence

The existing [MCP package](../../../packages/mcp-plugin/README.md) provides bounded Streamable HTTP protocol handling, guidance and leaked-token rejection. Its public endpoint is unauthenticated; `bitwarden_connection_status` currently renders caller-supplied state guidance. There is no plugin archive, account OAuth service, trusted live owner-status adapter or real Grok Bot installation evidence. A successful local `initialize` or `/health` response proves neither a working account integration nor vault connectivity.

PR-09 and PR-10 are merged through main `223e55c`, with [exact-main CI 47058514169](https://github.com/salir-se/grokbot-bitwarden/actions/runs/47058514169) green. Their local managed receiver/fixture evidence does not establish hosted Grok Bot support, real-vault approval or companion authentication.

The [six-repository reference review](../../analysis/grok-integration-reference-review.md) owns pinned source and license evidence. This plan takes bounded ideas from each without treating a README, manifest or vendor page as proof of platform acceptance:

| Reference | Useful idea | Boundary retained here |
|---|---|---|
| `nessielabs/nessie-grokbot` | Thin `.cursor-plugin/plugin.json`, root MCP configuration and task-specific skills | Its package does not prove a server OAuth implementation; our authentication and host compatibility need independent tests. |
| `deni0107/botpeek` | An explicit local status/attention diagnostic with a clear freshness limit | Accessibility observations and cached heuristics are not owner identity, vault state, approval or delivery proof. No credential-bearing accessibility adapter. |
| `jexmarc/grokbot-telegram` | Durable pending/sent/ambiguous delivery records and bounded notifications | Shared-header inbound identity or reusable reply capabilities cannot substitute for owner/context authorization or one-shot Bitwarden approval. |
| `RealDragonJT/grok-discord-bridge` | Explicit owner/role policy and a small adapter boundary | Static bot tokens, unconstrained capabilities and retryable side effects are not copied as our trust or replay policy. No generic bot executor. |
| `GMusliaj/grok-codex-gateway` | Separate local/cloud setup, intent-bound retry IDs, bounded job state and a diagnostic entry point | We do not expose Shell/Codex execution, model-selected write/network privileges or raw job outputs. |
| `rthomas24/grok-bot-mcp` | Small tool surface, plugin/skill manifests, serialized UI operations and actionable permission diagnostics | macOS UI/clipboard automation and instruction-only approval are not native fill, a supported Grok API or a secret-safe cancellation receipt. |

Only exact reviewed components may be reused with their notices. A repository's permissive source license does not establish all dependency/artifact licenses or Grok marketplace eligibility. No third-party installation, execution or source reuse is authorized by this plan.

## Contract and trust boundary

The companion remains Track 2: the existing guide/status/scrub tools plus strictly allowlisted owned live health/status and metadata progress/diagnostics. MCP discovery lists these tools; it is not native Bitwarden item discovery. Cancellation covers only the companion’s own bounded metadata wait/subscription. This slice adds no MCP `requestLogins`, fill, save, secret accessor or native management operation. It cannot pair a vault, collect a PSK/rendezvous value, request/release credentials, fill forms, inject secrets, expose native grants, or proxy a private authority/Broker/CDP endpoint. Cancelling a metadata wait does not cancel/retract credential effects or reissue native requests. Native credential requests, receiver memory and fresh Bitwarden approval remain in Track 1. OAuth consent, connector installation, a model confirmation, a chat choice and a successful transport login are never Bitwarden credential-release approval.

An authenticated transport must resolve the owner on the server. Tenant/owner, connection and every applicable conversation/agent/browser/epoch/operation scope must come from verified credentials and trusted server context. `_meta`, tool arguments, opaque IDs and host headers alone are not authorization. OAuth owner identity alone, caller `_meta`, `clientInfo` and caller conversation IDs do not establish trusted native actor/browser/epoch context. If a target host supplies no independently verifiable full context, stay within separately classified safe owner-level metadata and public guidance; refuse privileged forwarding. Future native operations remain separately qualified Track 1 capabilities with full trusted actor/browser/epoch binding and fresh Bitwarden approval. Do not silently downgrade an owner-bound operation to caller-asserted status or borrow another context's pending work.

Public inputs and outputs use strict runtime parsers, fixed error codes and byte/item/depth/time/rate bounds. Production fields, limits and schemas must be registered before implementation rather than inferred from a reference repository. Live status reports source, sample time, expiry and unavailable/unknown outcomes without claiming vault unlock, real human approval or site authentication. Diagnostic text cannot be a general transcript or arbitrary file reader. Existing redaction is defense in depth, not permission to accept secrets; use trusted metadata projections and reject prohibited input without echo.

Account access/refresh tokens, static development bearer tokens, pairing material, vault values and session/authority keys must never appear in tool arguments/results, skills, prompts, copied commands, URLs, logs, traces, screenshots or retained model artifacts. Login occurs through a qualified browser/account flow with server-side credential custody, bounded sessions and revocation. Any secret-bearing interaction requires a separately reviewed non-model ingress; a `ui://` card alone does not establish that boundary.

Local development is a separate explicit profile. Bind only `127.0.0.1` and/or `::1`; require an explicit private bearer credential, exact Host/Origin checks and trusted owner scope. Reject unexpected/duplicate headers, query credentials, wildcard origins and non-loopback binds. Tokens stay in private operator configuration and are read by a trusted client transport, never pasted into chat. Cloud or tunnel access requires HTTPS with normal certificate validation and the reviewed cloud authentication path; publishing a tunnel is not authorization. Neither local mode nor a tunnel exposes private UDS, Browser Host management, CDP or credential operations.

## Phases and dependency gates

Paths below are concrete intended implementation ownership, not files claimed to exist. Reuse existing protocol helpers and the current Cloudflare Worker entry; avoid a second MCP server stack. A new workspace package requires its own C4 README. Each implementation slice uses failing-first BDD tests, the coverage floor and normal hooks, with PRD/acceptance/configuration changes in the same PR.

### PR-14a — Thin package and fixture contracts

**Entry:** implementation explicitly resumed; reviewed requirements, source comparison and Proposed ADR-028 available. This slice may run in parallel with PR-11/12/13 because it makes no authenticated runtime or publication available.

**Files:** `plugins/grok-bitwarden/.cursor-plugin/plugin.json`, `plugins/grok-bitwarden/mcp.json`, `plugins/grok-bitwarden/skills/bitwarden-companion/SKILL.md`, plugin README; `packages/mcp-plugin/test/plugin-package.test.ts` and `tool-contracts.test.ts`. Select the exact supported host manifest variant from current primary platform evidence; do not claim a Claude manifest proves Grok compatibility.

**Work:** package only the non-secret tools and safe setup/diagnostic skills; list scope and unavailable native actions. Validate files, relative paths, variable syntax, no embedded credentials, exact tool schemas/annotations and archived contents. Use synthetic fixtures for the proposed account/context contracts; do not create an enabled flag or install a plugin into an account.

**Exit:** deterministic, inspectable package and fixture contract tests pass (`T-GCI-01`, `T-GCI-06`, `T-GCI-08`, `T-GCI-13`). Metadata states “unqualified” for actual installation/authentication. No marketplace listing or service endpoint is inferred.

### PR-14b — Account authentication and live owned metadata

**Entry:** PR-14a contract review, chosen hosted identity provider/callback/resource configuration and an explicit credential-custody/provisioning design. Missing credentials or target-host identity evidence are gates, not fabricated fixture claims. Isolated fixture-authentication code/tests may be prepared in parallel; account activation cannot.

**Files:** `packages/mcp-plugin/src/auth.ts`, `metadata-port.ts`, existing `protocol.ts`, `tools.ts`, `worker.ts` and Wrangler configuration; `auth.contract.test.ts`, `owned-status.integration.test.ts`; related schemas/environment registry/package README and operator runbook. Any persistence change needs an additive immutable migration.

**Work:** qualify OAuth protected-resource/authorization discovery, PKCE/resource/audience/issuer/callback handling, token lifecycle and account logout against the actual host's supported flow. Resolve trusted owner and the applicable verified context before owned health/status, metadata diagnostics or metadata-wait cancellation; enforce scopes at execution and publication after awaited reads. Provide real metadata through a narrow read-only projection of an independently authenticated source, with freshness/unknown semantics; retire the caller-supplied state as evidence of live status. If the deployment cannot establish that source or context, refuse owned operations. Keep public guidance separate.

**Exit:** real local Worker/auth/source integration covers owner isolation, token expiry/revocation, missing/malformed credentials and context, stale/unavailable status and late completion (`T-GCI-02`, `T-GCI-03`, `T-GCI-05` through `T-GCI-10`, `T-GCI-12`). A stub identity provider can qualify contracts only; real account OAuth still awaits PR-14d evidence. No native capability is enabled.

### PR-14c — Explicit bounded local development metadata adapter

**Entry:** PR-14b ownership/projection contract reviewed and local scope recorded. Packaging/auth fixtures may be prepared earlier; a listener is not enabled until its registered configuration and any new flag's actual cleanup/graduation issue exist.

**Files:** `packages/mcp-plugin/src/local-metadata-adapter.ts`, a dedicated local entry, `local-metadata-adapter.integration.test.ts`, local configuration schema, package README and a local setup runbook.

**Work:** expose only the same allowlisted metadata tools through an authenticated loopback adapter. Use a private operator-configured bearer and owner mapping, strict origin/Host validation, fixed bounds and normal TLS verification for upstream HTTPS. No arbitrary path/URL, process invocation, UI scripting, generic JSON passthrough or connection to private Broker/CDP management. A laptop cannot serve a cloud caller through its own `localhost`; document the separately reviewed HTTPS tunnel route and its authentication. Keep synthetic local fixtures visibly distinct from real data.

**Exit:** actual loopback server tests prove authorized metadata success plus IPv4/IPv6 binding, foreign owner/context, DNS-rebinding/Origin, query-token, size/rate/deadline and upstream-failure refusal (`T-GCI-03` through `T-GCI-06`, `T-GCI-09`, `T-GCI-10`, `T-GCI-12`, `T-GCI-13`). Default deployment stays unchanged/off; no public bind or tunnel is created by tests.

### PR-14d — Actual Grok Bot compatibility and reviewable candidate

**Entry:** PR-14a/b/c exact artifacts pass local review; PR-11 security and PR-12 operational gates are satisfied; separate authorization exists for an owned real account smoke. Publication follows the artifact-specific gates below: static plugin-only review does not depend on native runtime qualification; a combined/native candidate retains PR-13. Implementation resumption alone does not authorize external messages, marketplace submission or deployment.

**Files:** `packages/e2e-tests/test/grok-companion.outcome.test.ts`, a bounded smoke runner, non-secret capability/evidence manifest and a companion installation/recovery runbook. Store private test credentials outside evidence and Git.

**Work:** install the exact package through the actually supported Grok Bot route; perform real authentication, MCP discovery, live own-account health/status, a bounded metadata wait/subscription and its cancellation. Do not invoke a credential request, fill, save or native management operation. Record host/version/account class, manifest/artifact checksums, transport/profile, tested tool versions and fixed outcomes. Prove another owner/context is denied, tokens remain outside model artifacts, expired/revoked access stops new work and interrupted work is not replayed. A connector created manually is not evidence that archive installation or marketplace review passed; record each separately. Local fixtures remain supporting evidence.

**Exit:** required real-host evidence for `T-GCI-14`, immutable host/profile qualification in `T-GCI-13` and the applicable security/recovery cases pass on the exact candidate; any unavailable host/API step remains an explicit open gate. Finish independent code/security/bug-hunter review, full local checks, normal hooks and exact-source CI. Static plugin-only publication requires review of its exact source/dependencies, notices, package integrity, authentication, host registration/compatibility evidence and explicit owner/platform approval. A combined/native candidate additionally requires PR-13 target-runtime inventory, notices/source/relink materials, provenance and release qualification; plugin evidence never qualifies that native/runtime closure. No tag, release, upload or marketplace submission is authorized by this plan.

### PR-14e — Optional metadata-only notifications

**Entry:** core PR-14d is qualified and the owner separately selects this phase. Confirm an actual supported delivery mechanism; do not infer webhooks/notifications from manifest fields. New flag/configuration and a real tracking issue must exist before runtime enablement.

**Files:** `packages/mcp-plugin/src/notifications.ts`, additive delivery-state storage if needed, `notifications.outcome.test.ts`, schema/configuration and notification/recovery runbook.

**Work:** explicit owner opt-in, allowlisted destination and bound opaque operation/event identity; bounded queue/retention/rate/deadline, durable deduplication and pending/sent/ambiguous state. A timeout after possible send is ambiguous and must not automatically retry. Messages contain only an allowlisted metadata projection, never pairing material, vault titles/values, tokens or copied chats. Notification receipt does not prove human reading or approval; replies cannot release credentials. No unsolicited messages are sent during tests.

**Exit:** actual selected transport fixture and opt-out/revoke/race/ambiguous-delivery cases pass `T-GCI-11`, with disclosure, retry/outcome, recovery and update controls from `T-GCI-06`, `T-GCI-09`, `T-GCI-10`, `T-GCI-12` and `T-GCI-13`; a real host delivery smoke requires separate authorization. Core delivery remains complete without this optional phase; unsupported notifications stay off.

## Acceptance test inventory

The following inventory preserves the one-to-one canonical mapping: GCI-01 through GCI-14 ↔ AC-25.1 through AC-25.14 ↔ T-GCI-01 through T-GCI-14. Observable outcomes are copied from [the canonical test plan](../../spec/09-test-plan.md#companion-integration-qualification--proposed); the phase column adds execution sequencing only. US-25 owns the acceptance cases. Existing native recovery tests support the boundary assertions without adding any companion native command.

| Test | Required observable outcome | Trace | Phase |
| --- | --- | --- | --- |
| T-GCI-01 | Package version/integrity checks reject embedded secrets, stale skill/config combinations and unreviewed update targets. | GCI-01 / AC-25.1 | 14a |
| T-GCI-02 | Selected auth-profile fixtures reject missing/expired/wrong-issuer/wrong-resource/insufficient-scope tokens, including expiry/revocation during awaited reads before publication; public health leaks no account metadata. | GCI-02 / AC-25.2 | 14b/d |
| T-GCI-03 | Two-owner and forged actor/session/reference cases never cross the server-derived ownership boundary. | GCI-03 / AC-25.3 | 14b/c/d |
| T-GCI-04 | Local Host/Origin/capability/operation negatives fail closed; cloud route absence is not reported as a successful local connection. | GCI-04 / AC-25.4 | 14c/d |
| T-GCI-05 | The public companion refuses native commands both without native proof and with otherwise valid native proof, producing zero credential dispatch, key release or browser effect. | GCI-05 / AC-25.5 | 14b/c/d |
| T-GCI-06 | Canary and token traps cover all integration arguments/results/progress/log/trace/card/transcript paths, including error and malicious unknown fields. | GCI-06 / AC-25.6 | 14a–e |
| T-GCI-07 | OAuth/chat/AX/webhook/delivery proofs, cached approval and prior runs cannot satisfy fresh per-release Bitwarden approval. | GCI-07 / AC-25.7 | 14b/d |
| T-GCI-08 | Missing secure ingress refuses token collection and never invokes chat, CLI-argument or URL-based pairing fallback. | GCI-08 / AC-25.8 | 14a/b/d |
| T-GCI-09 | Exact retries, conflicting-intent retries, cancellation and delayed events retain durable identity and dispatch no duplicate credential work. | GCI-09 / AC-25.9 | 14b/c/d/e |
| T-GCI-10 | UI/routine acceptance cannot claim delivery, approval, fill completion or sign-in without the corresponding evidence; unknown outcomes remain explicit. | GCI-10 / AC-25.10 | 14b/c/d/e |
| T-GCI-11 | Optional notification expiry, destination substitution, sender/group confusion, replay and ambiguous delivery are tested independently of credential authority. | GCI-11 / AC-25.11 | 14e (optional) |
| T-GCI-12 | Reconnect/restart/appDB restore and lost receipts retain the original grant deadline, independent witness and quarantine; no replay occurs. | GCI-12 / AC-25.12 | 14b/c/d/e |
| T-GCI-13 | Tampered/mutable update and incompatible host/profile cases fail qualification without silently changing Agent Access or MCP versions. | GCI-13 / AC-25.13 | 14a/c/d/e |
| T-GCI-14 | The exact installed candidate passes real Grok discovery/auth/re-auth/status/isolation/wait-cancellation smoke with sanitized evidence and explicit unsupported native/publication claims. | GCI-14 / AC-25.14 | 14d |

## Rollback, review and outstanding decisions

Disabling the companion or revoking account access fences new protected work, invalidates the relevant transport sessions/capabilities and stops notification enqueue. Bound operations retain their original deadlines; no restart, retry ID or reinstallation resurrects authority or extends expiry. Preserve metadata-only terminal/ambiguous records under the reviewed retention policy; do not label missing acknowledgments cancelled, not-sent or erased. Uninstall removes only companion artifacts, never silently disconnects a vault or alters native grants through public MCP.

Before runtime work begins, record the actual host installation format and auth contract, trusted identity/context source, permitted live metadata schema/bounds, credential custody, provider configuration and any required flags/issues. Account provisioning, external callback/host access and real Grok compatibility cannot be closed by fixture success. Marketplace acceptance and native platform access remain independent gates. Static plugin-only publication needs its own source/dependency/notices/integrity/authentication/host-registration review and explicit approval; it neither claims native qualification nor inherits native artifacts by association. Combined/native candidate publication preserves PR-11 → PR-12 → PR-13, including runtime/material qualification. Original native activation gates and the implementation pause remain intact. No publication is authorized for either artifact class.
