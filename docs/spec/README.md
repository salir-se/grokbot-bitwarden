# Bitwarden native credential-provider integration for Grok Bot: spec pack

**Primary user journey:** [browser-session temporary access, optional persistent local CLI](../architecture/browser-session-access.md). The owner selected this direction on 2026-12-03. It supersedes mandatory CLI/manual-token onboarding and the exclusively metadata-only future journey, while preserving the metadata-only companion as a limited profile. Browser vault-client compatibility, trusted two-sided account/receiver binding, fresh release approval and native browser isolation/continuation remain qualification obligations. Current runtime and deployment remain unchanged.

Status: DRAFT v4 (extension-backed approved-item flow). Date: 2026-12-07. Owner: Oleksandr Kucherenko.
Scope: target specification. Protocol, repository, relay and non-secret companion foundations exist; the functional local sealed receiver/controller is described in [13.7](13-extension-autofill-profile.md#137-functional-local-sealed-profile). Bounded local protected-fill and managed-discovery evidence exists; production platform/key/approval, hosted fill and normal post-login continuation remain unqualified. The requirements-resolution and bug-hunter authoring skills are installed separately; their installation does not implement this integration.

## Hosted staging refinement

The owner-selected [single-code setup/shared-status decision](../adr/0043-single-code-enrollment-and-shared-connection-status.md) and [saved-URI policy decision](../adr/0044-saved-uri-policy-for-owner-selected-logins.md) refine only the trusted hosted staging profile. One accepted code authorizes one receiver for 120 seconds from acceptance; automatic receipt/pin validation and own-key acknowledgement replace a second comparison. Grok Bot and the hosted control plane, including first-recipient selection, are trusted; this is not extension/host attestation or independent malicious-agent/service protection. Same-connection copies share Connected/Disconnect status without sharing private keys. Fresh local Allow fill and exact receiving-origin binding remain mandatory. Component/local Docker evidence exists; the new revision still requires deployed staging and actual phone/Grok qualification. The protected native target below retains its independent gates.

## Authority and delivery boundary

This pack specifies the primary browser-session/local-CLI access journey plus its proposed native receiver delivery boundary. The Cloudflare-hosted webpage and authenticated MCP can coordinate access; actual secret-safe browser fill still requires qualified Grok Bot platform context and receiver support. The existing public guidance companion and the earlier proposed metadata-only profile remain limited scopes. A public MCP connection alone cannot claim native credential-fill parity.

The user's hard constraints remain binding: no password/TOTP/key exposure to the model, fresh explicit per-item human approval, and no regression of existing 1Password/Vault behavior. The proposed design cannot weaken those constraints. The user requested the extension-backed architecture direction. The detailed receiver/platform contracts remain proposed; Accepted ADR-010..014 retain their unaffected decisions and their bodies remain immutable. Proposed ADR-016 records the clauses requiring supersession. No production readiness is inferred.

For implementing and reviewing this draft, `04` defines requirements, `06` defines interfaces, `07` defines lifecycle, and `05`/`09` define verification. They must agree; a conflict is an unresolved defect, not permission to choose the weaker statement. `12` records recommended resolutions and gates; [13](13-extension-autofill-profile.md) defines the current extension receiver/controller profile and acceptance mapping. `11` preserves historical v1/v2 findings; brainstorming and the platform analysis supply evidence/options, not automatic scope changes. The single-file document is a generated copy of this pack.

The draft baseline retains TOTP and account creation in P2, Secrets Manager in P3, and the existing 10k-connections-per-region capacity target. The technical-CLI onboarding limitation is explicit. Brainstorming proposals to change those phase/capacity decisions remain pending, rather than silently becoming requirements.

**Production activation is blocked** until the three decision bundles in [12 — Requirements resolution](12-requirements-resolution.md) are closed with evidence. In particular, stock Agent Access v0 cannot prove a response followed a fresh human decision instead of the client's approval cache. Documentation, mocks, schema checks, and sample-data isolation experiments can proceed without weakening SEC-2.

## Files (read in this order)

| # | File | Contents |
|---|------|----------|
| 0 | README.md (this file) | Implementer brief, conventions, facts vs assumptions |
| 1 | 01-references.md | Verified documentation links (404s dropped) |
| 2 | 02-current-state.md | How the 1Password integration works today; Salir/Bitwarden setup today |
| 3 | 03-prd.md | Problem, goals, personas, phases, metrics, risks, dependencies, open questions |
| 4 | 04-requirements.md | FR-/NFR-/SEC- numbered requirements |
| 5 | 05-user-stories-acceptance.md | User stories with Given/When/Then |
| 6 | 06-tool-contracts.md | Exact tool contracts (JSON Schemas), error codes, sign-in skill change |
| 7 | 07-architecture.md | Components, data model, sequence diagrams (mermaid), state machines, invariants, edge cases |
| 8 | 08-adrs.md | Pointer to the [ADR index](../adr/README.md) and the meaning of short references such as ADR-3 |
| 9 | 09-test-plan.md | Test plan, fixtures, security tests, definition-of-done checklist |
| 10 | 10-interim-and-feature-request.md | Interim plan without SpaceXAI and the feature-request text |
| 11 | 11-gap-analysis-and-research.md | Historical v1/v2 gap analysis (G-01..G-21) and source research |
| 12 | 12-requirements-resolution.md | Resolution ledger, evidence, execution order and activation gates |
| 13 | 13-extension-autofill-profile.md | Receiver-owned secrets, opaque controller operations, capability proof and acceptance mapping |

The single-file concatenation of all of these is [bitwarden-grokbot-spec.md](../bitwarden-grokbot-spec.md).

---

## Implementer brief

### Goal
Add Bitwarden as a second native credential provider in Grok Bot, following the 1Password request/approval/opaque-grant/extension-fill control flow, while retaining Bitwarden protocol and fresh per-release approval:
the user connects Bitwarden once, the agent asks for the logins a task needs, the user approves each one in Bitwarden,
and the credential is filled and submitted into the sign-in page in the box browser. **Grok Bot-controlled outputs never disclose credential values; passwords, TOTP material, and keys never reach the model.** Destination websites may display the username after submission, as explicitly scoped by SEC-8 and T-SEC-01. The provider tools return only grant metadata, states, and submission outcomes.

### Constraints (hard)
1. **Zero secret exposure to the model.** No tool result, log line visible to the agent, error message, chat card, memory entry, or transcript may contain a credential value or pairing/session key. See SEC-1..SEC-12 in `04-requirements.md` and invariants in `07-architecture.md`.
2. **Per-item human approval** in a Bitwarden client, every time a credential is released (just-in-time). No standing "approve all".
3. **Mirror the 1Password tool surface** (names, semantics, result style) so the `sign-in` skill and existing agents need minimal change. Exact contracts: `06-tool-contracts.md`.
4. **Existing tool and skill behaviour must not regress**: 1Password and Grok Bot Vault flows keep working unchanged; `FillCredential` stays backward-compatible (only optional fields added).
5. **Base protocol = Bitwarden Agent Access (protocol v0, early alpha).** Where v0 lacks something (structured errors, purpose metadata, writes), this spec says so and defines a degraded behaviour. Do not invent Bitwarden server endpoints.
6. **No interaction with a user's Bitwarden vault server by Grok Bot.** Grok Bot talks only to the Agent Access relay; the vault server (US cloud, EU cloud, or self-hosted) is touched only by the user's Bitwarden client. [Inferred from protocol, see A-4.]
7. Approved credentials live only in transient memory of the restricted Extension Credential Receiver, under the original hard TTL. The host Fill Controller, Cloudflare backend and model receive only opaque handles and bounded outcomes. No credential payload is persisted. The receiver runs inside the hosted browser; it is not outside all Grok Bot infrastructure.

### Definition of done
- All FR-/NFR-/SEC- items marked MVP in `04-requirements.md` are implemented.
- Every acceptance criterion `AC-*` in `05-user-stories-acceptance.md` for phase MVP passes as an automated test (test IDs in `09-test-plan.md`).
- The canary secret test (T-SEC-01) passes: a known canary password is run through connect, request, approve, fill, failure, and disconnect, and is found nowhere in model-visible output, logs, DB, metrics, or transcripts.
- `sign-in` skill updated per `06-tool-contracts.md` section 7, with 1Password-first/Bitwarden-first ordering driven by user preference.
- Settings page shows connection state, last used, audit log, and Disconnect.
- Runbook and feature flag `credential_provider_bitwarden` (default off) in place; rollout checklist in `09-test-plan.md` section 9 satisfied.

### Out of scope
- Writing a new vault client or replacing the upstream credential-release protocol. Reuse `bitwarden/agent-access`; the proposed hardened relay build and executor-only presence extension are explicitly scoped by ADR-007 and section 7.8, subject to compatibility verification.
- Reading or exporting the full vault, or unprompted/bulk listing of all item titles or sites to the agent. *(Opted-in, query-scoped metadata-only name discovery via `SearchBitwardenItems` is governed separately by `FR-28`, `SEC-20`, and [ADR-014](../adr/0014-metadata-discovery-vs-permission-gated-secret-release.md).)*
- Passkey (WebAuthn) support, SSH keys, cards, identities in MVP (P3 / future).
- Secrets Manager for website logins (it is a machine-secret product; only ADR-5 touches it, phase P3).
- Changing how the Grok Bot Vault or 1Password integration work.
- Bitwarden Public API (organization admin) automation.
- Replacing the Salir-specific Telegram/Discord secret handling (covered only as interim guidance).

---

## Conventions

Evidence tags used throughout:

| Tag | Meaning |
|-----|---------|
| **[V]** | Verified against a primary source this session (link given). |
| **[D]** | Documented in Grok Bot's own tool schemas or skills (`sign-in`, `vault`), read this session. |
| **[A]** | Assumption or inference. Must be validated by the implementer or by SpaceXAI/Bitwarden before relying on it. Each has an ID `A-n`. |

Keywords MUST / SHOULD / MAY follow RFC 2119. New behavioral requirements use EARS (`When`/`While`/`If ... then`, a named responsible component, and `SHALL`). Resolution status and evidence tier appear outside the requirement sentence. `SHALL` expresses draft behavior, not stakeholder approval. `RESOLVED` means the specification ambiguity has a concrete resolution; it does not mean implemented or tested. `PROVISIONAL` identifies a reversible proposed default; `APPROVAL_REQUIRED` and `BLOCKED_SCOPE_ONLY` identify the affected activation boundary. Evidence tiers A/B/C/D are defined in section 12 and are distinct from the historical [A] assumption tag.

### Assumptions register (validated 2026-12-02; see `11-gap-analysis-and-research.md`)

| ID | Assumption | Status / If false |
|----|------------|-------------------|
| A-1 | The platform can install a reviewed restricted receiver in the hosted browser and supply an isolated host controller/private extension channel and observation broker. | **Must validate in PR-08a.** No public MCP configuration proves native installation, co-loading, private CDP or receiver isolation. If unavailable, return `FEATURE_UNAVAILABLE` and keep native access off. |
| A-2 | The Agent Access **relay** is available for production use (hosted by Bitwarden or self-hostable by SpaceXAI). | **Resolved [V] (G-04):** Default relay `wss://ap.lesspassword.dev` is explicitly *"not hardened for production"*. `ap-relay` is Apache-2.0, so **SpaceXAI-hosted hardened relay** is the MVP baseline (D-1). |
| A-3 | A Bitwarden client able to act as Agent Access **UserClient** with a native approval prompt exists or will exist for desktop/mobile. | **False today [V] (G-04):** Confirmed by open issue #166 (2026-11-30). Only `aac listen` CLI TUI exists (no Linux ARM64 binary, #165). MVP targets technical users running `aac listen`. |
| A-4 | In Agent Access mode Grok Bot never contacts the vault server; server environment (US/EU/self-hosted) is a UserClient concern. | **Confirmed [V].** Field `server_env` kept NULL/reserved. |
| A-5 | 1Password Agentic Autofill exposes request/status/fill on its extension worker, and Bell orchestrates opaque references. | **Confirmed by static/pinned-source inspection.** Live hosted compatibility and complete internal security are not proved; see [reference analysis](../analysis/extension-autofill-reference-analysis.md). |
| A-6 | A supported stock Bitwarden approved-item remote-fill API has not been established. | [Issue #167](https://github.com/bitwarden/agent-access/issues/167) remains open. The primary target is a qualified managed receiver; an upstream implementation can substitute if it meets the same profile. No automatic raw-CDP fallback. |
| A-7 | Agent Access v0 has no write operations (credential-create/update). | **Confirmed [V]:** Listed under `protocol-v0.md` §5.4 Open items. |
| A-8 | Every successful response proves a fresh human approval. | **False / activation gate (RES-01):** `aac listen` has an interactive in-memory `ApprovalCache` (`AutoApprove { minutes }`); protocol v0 does not distinguish cached from fresh approval. A visible chat card, low request rate, or fast/slow response is not proof. Routines remain attended; production activation requires a validated enforcement mechanism preserving SEC-2. |
| A-9 | Free Bitwarden accounts work with `bw` and thus with Agent Access. | **Confirmed [V] (G-03):** Works for logins AND raw `login.totp` extraction (`bitwarden.rs` uses `bw get item`, not Premium-only `bw get totp`). |
| A-10 | Bitwarden cloud rate limits are unverified. | **Resolved [V] (G-14):** Bitwarden does not publish numeric ceilings; returns `HTTP 429` without rate-limit headers. SpaceXAI must add rate limits to its self-hosted `ap-relay`. |

### Glossary
- **Provider**: a password manager integration (`onepassword`, `bitwarden`).
- **Connection**: the paired Grok Bot <-> Bitwarden UserClient relationship (a Noise session + identity).
- **UserClient**: the Bitwarden-side peer that holds the (unlocked) vault and prompts the human. [V protocol-v0]
- **RemoteClient**: the Grok Bot-side peer that requests credentials. [V protocol-v0]
- **Fill Controller**: host-side orchestration and observation fencing in the existing `fill-executor` package; opaque commands only.
- **Extension Credential Receiver**: restricted browser runtime acting as RemoteClient, holding transient grants and performing fill/cleanup. It is not a full-vault client.
- **Grant**: Grok Bot's record that a specific login was approved for a specific website, addressed by an opaque `entry_id`.
- **entry_id**: opaque grant handle returned to the agent: `bwg_` + ULID. Never a Bitwarden item id.

## Companion integration planning update

The proposed [authenticated companion design](../architecture/grok-companion-integration.md), [reference review](../analysis/grok-integration-reference-review.md) and [PR-14 plan](../archive/plan/pr14-grok-companion-integration.md) add testable metadata-only integration obligations without changing native approval or secret ownership. GCI-01..14, US-25 and T-GCI-01..14 are proposed requirements/tests, not implementation evidence. Accepted ADR bodies and existing native schemas remain unchanged.
