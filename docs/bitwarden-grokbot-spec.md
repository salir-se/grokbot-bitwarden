# Bitwarden native credential-provider integration for Grok Bot: full spec (single file)

_Generated from docs/spec/ on 2026-12-07 (DRAFT v4). Relative file links are rebased for this location; split files are the editable sources._

<!-- ===== docs/spec/README.md ===== -->

# Bitwarden native credential-provider integration for Grok Bot: spec pack

**Primary user journey:** [browser-session temporary access, optional persistent local CLI](architecture/browser-session-access.md). The owner selected this direction on 2026-12-03. It supersedes mandatory CLI/manual-token onboarding and the exclusively metadata-only future journey, while preserving the metadata-only companion as a limited profile. Browser vault-client compatibility, trusted two-sided account/receiver binding, fresh release approval and native browser isolation/continuation remain qualification obligations. Current runtime and deployment remain unchanged.

Status: DRAFT v4 (extension-backed approved-item flow). Date: 2026-12-07. Owner: salir-se maintainers.
Scope: target specification. Protocol, repository, relay and non-secret companion foundations exist; the functional local sealed receiver/controller is described in [13.7](spec/13-extension-autofill-profile.md#137-functional-local-sealed-profile). Bounded local protected-fill and managed-discovery evidence exists; production platform/key/approval, hosted fill and normal post-login continuation remain unqualified. The requirements-resolution and bug-hunter authoring skills are installed separately; their installation does not implement this integration.

## Hosted staging refinement

The owner-selected [single-code setup/shared-status decision](adr/0043-single-code-enrollment-and-shared-connection-status.md) and [saved-URI policy decision](adr/0044-saved-uri-policy-for-owner-selected-logins.md) refine only the trusted hosted staging profile. One accepted code authorizes one receiver for 120 seconds from acceptance; automatic receipt/pin validation and own-key acknowledgement replace a second comparison. Grok Bot and the hosted control plane, including first-recipient selection, are trusted; this is not extension/host attestation or independent malicious-agent/service protection. Same-connection copies share Connected/Disconnect status without sharing private keys. Fresh local Allow fill and exact receiving-origin binding remain mandatory. Component/local Docker evidence exists; the new revision still requires deployed staging and actual phone/Grok qualification. The protected native target below retains its independent gates.

## Authority and delivery boundary

This pack specifies the primary browser-session/local-CLI access journey plus its proposed native receiver delivery boundary. The Cloudflare-hosted webpage and authenticated MCP can coordinate access; actual secret-safe browser fill still requires qualified Grok Bot platform context and receiver support. The existing public guidance companion and the earlier proposed metadata-only profile remain limited scopes. A public MCP connection alone cannot claim native credential-fill parity.

The user's hard constraints remain binding: no password/TOTP/key exposure to the model, fresh explicit per-item human approval, and no regression of existing 1Password/Vault behavior. The proposed design cannot weaken those constraints. The user requested the extension-backed architecture direction. The detailed receiver/platform contracts remain proposed; Accepted ADR-010..014 retain their unaffected decisions and their bodies remain immutable. Proposed ADR-016 records the clauses requiring supersession. No production readiness is inferred.

For implementing and reviewing this draft, `04` defines requirements, `06` defines interfaces, `07` defines lifecycle, and `05`/`09` define verification. They must agree; a conflict is an unresolved defect, not permission to choose the weaker statement. `12` records recommended resolutions and gates; [13](spec/13-extension-autofill-profile.md) defines the current extension receiver/controller profile and acceptance mapping. `11` preserves historical v1/v2 findings; brainstorming and the platform analysis supply evidence/options, not automatic scope changes. The single-file document is a generated copy of this pack.

The draft baseline retains TOTP and account creation in P2, Secrets Manager in P3, and the existing 10k-connections-per-region capacity target. The technical-CLI onboarding limitation is explicit. Brainstorming proposals to change those phase/capacity decisions remain pending, rather than silently becoming requirements.

**Production activation is blocked** until the three decision bundles in [12 — Requirements resolution](spec/12-requirements-resolution.md) are closed with evidence. In particular, stock Agent Access v0 cannot prove a response followed a fresh human decision instead of the client's approval cache. Documentation, mocks, schema checks, and sample-data isolation experiments can proceed without weakening SEC-2.

## Files (read in this order)

| # | File | Contents |
|---|------|----------|
| 0 | README.md (this file) | Implementer brief, conventions, facts vs assumptions |
| 1 | 01-references.md | Verified documentation links (404s dropped) |
| 2 | 02-current-state.md | How the 1Password integration works today; example bot/Bitwarden setup snapshot |
| 3 | 03-prd.md | Problem, goals, personas, phases, metrics, risks, dependencies, open questions |
| 4 | 04-requirements.md | FR-/NFR-/SEC- numbered requirements |
| 5 | 05-user-stories-acceptance.md | User stories with Given/When/Then |
| 6 | 06-tool-contracts.md | Exact tool contracts (JSON Schemas), error codes, sign-in skill change |
| 7 | 07-architecture.md | Components, data model, sequence diagrams (mermaid), state machines, invariants, edge cases |
| 8 | 08-adrs.md | Pointer to the [ADR index](adr/README.md) and the meaning of short references such as ADR-3 |
| 9 | 09-test-plan.md | Test plan, fixtures, security tests, definition-of-done checklist |
| 10 | 10-interim-and-feature-request.md | Interim plan without SpaceXSI and the feature-request text |
| 11 | 11-gap-analysis-and-research.md | Historical v1/v2 gap analysis (G-01..G-21) and source research |
| 12 | 12-requirements-resolution.md | Resolution ledger, evidence, execution order and activation gates |
| 13 | 13-extension-autofill-profile.md | Receiver-owned secrets, opaque controller operations, capability proof and acceptance mapping |

The single-file concatenation of all of these is [bitwarden-grokbot-spec.md](bitwarden-grokbot-spec.md).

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
- Reading or exporting the full vault, or unprompted/bulk listing of all item titles or sites to the agent. *(Opted-in, query-scoped metadata-only name discovery via `SearchBitwardenItems` is governed separately by `FR-28`, `SEC-20`, and [ADR-014](adr/0014-metadata-discovery-vs-permission-gated-secret-release.md).)*
- Passkey (WebAuthn) support, SSH keys, cards, identities in MVP (P3 / future).
- Secrets Manager for website logins (it is a machine-secret product; only ADR-5 touches it, phase P3).
- Changing how the Grok Bot Vault or 1Password integration work.
- Bitwarden Public API (organization admin) automation.
- Replacing headless bot/API secret handling (covered only as interim guidance).

---

## Conventions

Evidence tags used throughout:

| Tag | Meaning |
|-----|---------|
| **[V]** | Verified against a primary source this session (link given). |
| **[D]** | Documented in Grok Bot's own tool schemas or skills (`sign-in`, `vault`), read this session. |
| **[A]** | Assumption or inference. Must be validated by the implementer or by SpaceXSI/Bitwarden before relying on it. Each has an ID `A-n`. |

Keywords MUST / SHOULD / MAY follow RFC 2119. New behavioral requirements use EARS (`When`/`While`/`If ... then`, a named responsible component, and `SHALL`). Resolution status and evidence tier appear outside the requirement sentence. `SHALL` expresses draft behavior, not stakeholder approval. `RESOLVED` means the specification ambiguity has a concrete resolution; it does not mean implemented or tested. `PROVISIONAL` identifies a reversible proposed default; `APPROVAL_REQUIRED` and `BLOCKED_SCOPE_ONLY` identify the affected activation boundary. Evidence tiers A/B/C/D are defined in section 12 and are distinct from the historical [A] assumption tag.

### Assumptions register (validated 2026-12-02; see `11-gap-analysis-and-research.md`)

| ID | Assumption | Status / If false |
|----|------------|-------------------|
| A-1 | The platform can install a reviewed restricted receiver in the hosted browser and supply an isolated host controller/private extension channel and observation broker. | **Must validate in PR-08a.** No public MCP configuration proves native installation, co-loading, private CDP or receiver isolation. If unavailable, return `FEATURE_UNAVAILABLE` and keep native access off. |
| A-2 | The Agent Access **relay** is available for production use (hosted by Bitwarden or self-hostable by SpaceXSI). | **Resolved [V] (G-04):** Default relay `wss://ap.lesspassword.dev` is explicitly *"not hardened for production"*. `ap-relay` is Apache-2.0, so **SpaceXSI-hosted hardened relay** is the MVP baseline (D-1). |
| A-3 | A Bitwarden client able to act as Agent Access **UserClient** with a native approval prompt exists or will exist for desktop/mobile. | **False today [V] (G-04):** Confirmed by open issue #166 (2026-11-30). Only `aac listen` CLI TUI exists (no Linux ARM64 binary, #165). MVP targets technical users running `aac listen`. |
| A-4 | In Agent Access mode Grok Bot never contacts the vault server; server environment (US/EU/self-hosted) is a UserClient concern. | **Confirmed [V].** Field `server_env` kept NULL/reserved. |
| A-5 | 1Password Agentic Autofill exposes request/status/fill on its extension worker, and Bell orchestrates opaque references. | **Confirmed by static/pinned-source inspection.** Live hosted compatibility and complete internal security are not proved; see [reference analysis](analysis/extension-autofill-reference-analysis.md). |
| A-6 | A supported stock Bitwarden approved-item remote-fill API has not been established. | [Issue #167](https://github.com/bitwarden/agent-access/issues/167) remains open. The primary target is a qualified managed receiver; an upstream implementation can substitute if it meets the same profile. No automatic raw-CDP fallback. |
| A-7 | Agent Access v0 has no write operations (credential-create/update). | **Confirmed [V]:** Listed under `protocol-v0.md` §5.4 Open items. |
| A-8 | Every successful response proves a fresh human approval. | **False / activation gate (RES-01):** `aac listen` has an interactive in-memory `ApprovalCache` (`AutoApprove { minutes }`); protocol v0 does not distinguish cached from fresh approval. A visible chat card, low request rate, or fast/slow response is not proof. Routines remain attended; production activation requires a validated enforcement mechanism preserving SEC-2. |
| A-9 | Free Bitwarden accounts work with `bw` and thus with Agent Access. | **Confirmed [V] (G-03):** Works for logins AND raw `login.totp` extraction (`bitwarden.rs` uses `bw get item`, not Premium-only `bw get totp`). |
| A-10 | Bitwarden cloud rate limits are unverified. | **Resolved [V] (G-14):** Bitwarden does not publish numeric ceilings; returns `HTTP 429` without rate-limit headers. SpaceXSI must add rate limits to its self-hosted `ap-relay`. |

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

The proposed [authenticated companion design](architecture/grok-companion-integration.md), [reference review](analysis/grok-integration-reference-review.md) and [PR-14 plan](archive/plan/pr14-grok-companion-integration.md) add testable metadata-only integration obligations without changing native approval or secret ownership. GCI-01..14, US-25 and T-GCI-01..14 are proposed requirements/tests, not implementation evidence. Accepted ADR bodies and existing native schemas remain unchanged.

<!-- ===== docs/spec/01-references.md ===== -->

# 1. Reference documentation

The original reference tables retain HTTP checks recorded on 2026-12-02; status 200 unless noted. Links that returned 404 were dropped (listed below). Section 1.10 adds the extension-flow research provenance and its limits; it does not extend the earlier HTTP-success claim to every new link.

## 1.1 Bitwarden: agent credential access (primary basis)

| Source | URL | Why it matters |
|--------|-----|----------------|
| Agent Access repo (README, CLI `aac`, SDKs) | https://github.com/bitwarden/agent-access | Open protocol + CLI + Rust SDK; `aac listen`/`connect`/`run`; Python/WASM/Rust examples; demo relay |
| Agent Access Protocol v0 (draft) | https://github.com/bitwarden/agent-access/blob/main/protocol-v0.md | Noise NNpsk2 tunnel, relay, pairing (rendezvous/PSK), CredentialRequest/Response, open items |
| Agent Access SECURITY.md | https://github.com/bitwarden/agent-access/blob/main/SECURITY.md | Disclosure channel (HackerOne) |
| Agent Access CONTRIBUTING / crate structure | https://github.com/bitwarden/agent-access/blob/main/CONTRIBUTING.md | Dev setup, crates, relay |
| Agent Access examples | https://github.com/bitwarden/agent-access/tree/main/examples | Python UniFFI, JS/WASM, Rust remote, OpenClaw skill |
| Agent Access `bitwarden.rs` provider | https://github.com/bitwarden/agent-access/blob/main/crates/ap-cli/src/providers/bitwarden.rs | Uses `bw get item` (raw `login.totp`, `uris.first()`, `notes: None`, 88-char `BW_SESSION` heuristic) |
| Agent Access `listen.rs` | https://github.com/bitwarden/agent-access/blob/main/crates/ap-cli/src/command/listen.rs | Interactive TUI `ApprovalCache` (`AutoApprove { minutes }`) |
| Agent Access `ap-relay` README | https://github.com/bitwarden/agent-access/blob/main/crates/ap-relay/README.md | Explicitly *"not hardened for production"*; default relay `wss://ap.lesspassword.dev` |
| Agent Access LICENSE | https://github.com/bitwarden/agent-access/blob/main/LICENSE.txt | Apache License 2.0 |
| Agent Access issues & releases | https://github.com/bitwarden/agent-access/issues | `v0.11.0` (2026-03-21); open issues #147–#149, #156, #161–#167 |
| Announcement blog (24 Mar 2026) | https://bitwarden.com/blog/introducing-agent-access-sdk/ | JIT, E2E, human-in-the-loop, alpha status |
| Bitwarden 2026 roadmap | https://bitwarden.com/blog/bitwarden-2026-product-roundup/ | Agent Access listed as March alpha |

## 1.2 Bitwarden: MCP, CLI, local APIs

| Source | URL | Notes |
|--------|-----|-------|
| Official MCP server | https://github.com/bitwarden/mcp-server | Wraps `bw` + Public API; returns secrets to the model; local-only warning |
| MCP server announcement | https://bitwarden.com/blog/bitwarden-mcp-server/ | Local-first; recommends local LLM |
| Password Manager CLI (incl. `serve`, session keys) | https://bitwarden.com/help/cli/ | `BW_SESSION`, `bw unlock`, `bw serve` (localhost:8087, origin protection) |
| `bw serve` anchor | https://bitwarden.com/help/cli/#serve | |
| Vault Management API (REST via `bw serve`) | https://bitwarden.com/help/vault-management-api/ | Item CRUD, generate, totp |
| CLI auth via personal API key | https://bitwarden.com/help/personal-api-key/ | `BW_CLIENTID`/`BW_CLIENTSECRET` log in but do **not** unlock |
| Vault timeout | https://bitwarden.com/help/vault-timeout/ | Auto-lock behaviour affecting UserClient availability |
| Two-step login | https://bitwarden.com/help/two-step-login/ | 2FA at `bw login` |
| Change client environment (self-hosted/EU URL) | https://bitwarden.com/help/change-client-environment/ | Server URL config on the UserClient |
| Server geographies (US/EU) | https://bitwarden.com/help/server-geographies/ | |
| Self-host an organization | https://bitwarden.com/help/self-host-an-organization/ | |
| Install on-premise (Linux) | https://bitwarden.com/help/install-on-premise-linux/ | |
| Data storage / encryption overview | https://bitwarden.com/help/data-storage/ | |

## 1.3 Bitwarden: Public API and organizations

| Source | URL | Notes |
|--------|-----|-------|
| Public API (org management only; not vault items) | https://bitwarden.com/help/public-api/ | Teams/Enterprise only; OAuth2 client credentials, `api.organization` scope |
| Organizations quick start (free org: 2 users, 2 collections) | https://bitwarden.com/help/getting-started-organizations/ | Invite -> Accept -> Confirm |
| Collections | https://bitwarden.com/help/about-collections/ | |
| Event logs | https://bitwarden.com/help/event-logs/ | Paid plans; relevant to audit |

## 1.4 Bitwarden: Secrets Manager (machine secrets, separate product)

| Source | URL |
|--------|-----|
| Overview | https://bitwarden.com/help/secrets-manager-overview/ |
| Quick start | https://bitwarden.com/help/secrets-manager-quick-start/ |
| Plans (Free: 2 users, 3 projects, 3 machine accounts) | https://bitwarden.com/help/secrets-manager-plans/ |
| Machine accounts | https://bitwarden.com/help/machine-accounts/ |
| Access tokens (`BWS_ACCESS_TOKEN`) | https://bitwarden.com/help/access-tokens/ |
| `bws` CLI | https://bitwarden.com/help/secrets-manager-cli/ |
| SDKs | https://bitwarden.com/help/secrets-manager-sdk/ |
| SDK repos | https://github.com/bitwarden/sdk-sm , https://github.com/bitwarden/sdk |

## 1.5 Bitwarden: browser extension, generator, TOTP, passkeys, security

| Source | URL |
|--------|-----|
| Browser auto-fill | https://bitwarden.com/help/auto-fill-browser/ |
| URI match detection | https://bitwarden.com/help/uri-match-detection/ |
| Password generator | https://bitwarden.com/help/generator/ |
| Integrated authenticator (TOTP) | https://bitwarden.com/help/integrated-authenticator/ |
| Storing passkeys | https://bitwarden.com/help/storing-passkeys/ |
| Log in and unlock with passkeys | https://bitwarden.com/help/login-with-passkeys/ |
| Passkey two-step login | https://bitwarden.com/help/setup-two-step-login-fido/ |
| Passkeys for decryption (PRF) | https://contributing.bitwarden.com/architecture/deep-dives/passkeys/implementations/relying-party/prf |
| SSH agent (future analogue of agent access) | https://bitwarden.com/help/ssh-agent/ |
| Security white paper | https://bitwarden.com/help/bitwarden-security-white-paper/ |
| Security FAQs | https://bitwarden.com/help/security-faqs/ |
| Clients source (browser ext, desktop, CLI) | https://github.com/bitwarden/clients |
| Server source | https://github.com/bitwarden/server |
| Pricing | https://bitwarden.com/pricing/ |
| Brand & Trademark Guidelines | https://bitwarden.com/brand/ | Open-source license ≠ trademark license; no logo without written agreement; "Bitwarden" capitalization |

## 1.6 1Password (for contrast / mirroring)

| Source | URL | Notes |
|--------|-----|-------|
| Introducing 1Password for Agents (22 Oct 2026; names Grok Bot as an integration) | https://1password.com/blog/1password-for-ai-agents | Agent proves identity with its own key; user approves on own device; Agentic Autofill fills, agent never sees secret |
| Third-party explainer of the same flow | https://unloc.tools/resource/1password-for-agents | Secondary source |
| 1Password developer docs / SDKs | https://developer.1password.com/docs/sdks/ | Plaintext-returning SDKs: contrast |
| Service accounts | https://developer.1password.com/docs/service-accounts/ | Headless token model: contrast |
| Connect server | https://developer.1password.com/docs/connect/ | Self-hosted REST: contrast |
| Developer support hub | https://support.1password.com/developer/ | |

## 1.7 Protocol and platform

| Source | URL |
|--------|-----|
| Model Context Protocol spec (2025-06-18) | https://modelcontextprotocol.io/specification/2025-06-18 |
| MCP tools section | https://modelcontextprotocol.io/specification/2025-06-18/server/tools |

## 1.8 Grok Bot internal references (read this session, not public)
- Tool schemas for `cursor.keychain`: GetCredentialProviderStatus, RequestOnePasswordConnect, RequestOnePasswordLogins, SetOnePasswordPreference, FillCredential, Vault (captured from internal Grok Bot tool schemas during design research; reproduced in essence in `02-current-state.md`).
- Skills `sign-in` and `vault`.

## 1.9 Dropped / not verifiable
| URL | Result |
|-----|--------|
| https://bitwarden.com/help/using-bitwarden-browser-extension/ | 404, dropped |
| https://bitwarden.com/help/organization-api-key/ | 404, dropped (org API key is described on the Public API page) |
| https://bitwarden.com/help/rate-limits/ | 404, dropped. Rate limits for Bitwarden services are therefore **not verified**; treated as A-10 in NFR-6 |
| https://bitwarden.com/help/passkeys/ | 404, dropped (use storing-passkeys) |
| https://bitwarden.com/help/bitwarden-send/ | 404, dropped |
| https://bitwarden.com/help/about-vault-items/ | 404, dropped |
| https://1password.com/product/autofill/ | 404, dropped |
| https://www.npmjs.com/package/@bitwarden/mcp-server | 403 to automated fetch; not verified, dropped (package name is confirmed by the repo's package.json) |

## 1.10 Extension-backed approval/fill references (2026-12-02)

| Source | Reference | What it supports / limit |
| --- | --- | --- |
| Official 1Password partner-preview extension API | [Extension API](https://www.1password.dev/agentic-autofill/partners/extension-api) | Reference initialization, restricted mode, request/status and opaque-reference fill operations. The [static research report](analysis/extension-autofill-reference-analysis.md) records inspection provenance; this research pass could not reopen the API page through the web reader. It is not a Bitwarden API or native Grok Bot registration contract. |
| Official Browserbase integration guide | [Agentic Autofill](https://docs.browserbase.com/integrations/1password/agentic-autofill) | Rechecked 2026-12-02: extension-worker control over CDP, correlated approval/status, opaque entry reference, real Chrome tab ID and separate website destination checking. Its 1Password OAuth/key setup is provider-specific and not a Bitwarden requirement. Hosted upload/config examples do not prove Grok Bot compatibility. |
| Bell source, immutable revision | [bell-stack at b68d31789a8e2277ca23723df7dbe914a7063ec9](https://github.com/browserbase/bell-stack/tree/b68d31789a8e2277ca23723df7dbe914a7063ec9), [bridge](https://github.com/browserbase/bell-stack/blob/b68d31789a8e2277ca23723df7dbe914a7063ec9/server/onepassword/extension.ts), [login lifecycle](https://github.com/browserbase/bell-stack/blob/b68d31789a8e2277ca23723df7dbe914a7063ec9/server/onepassword/login.ts), [status](https://github.com/browserbase/bell-stack/blob/b68d31789a8e2277ca23723df7dbe914a7063ec9/docs/onepassword.md) | Pinned source analysis records verified-owner/request-entry correlation, encrypted opaque references, durable fill intent and guarded browser operations. Its personal integration remained disabled pending hosted extension coexistence/live proof at this revision; source tests do not establish production support. |
| Local bounded static inspection | [Extension Autofill Reference Analysis](analysis/extension-autofill-reference-analysis.md) | 1Password Nightly 8.12.50.10, extension ID `gejiddohjgogedgjnonbofjigllpkmbf`, CRX SHA-256 `7849f22bcbebfed37d9693d6f9e162ec2b0f54dead451c2971022a0ac5047c44`; hashed member/byte anchors and Bell provenance. No third-party code execution, account connection, independent CRX signature verification, full heap-erasure or all-path cleanup proof. Proprietary implementation is not copied. |
| Current proposed adaptation | [Section 13](spec/13-extension-autofill-profile.md), [ADR-016](adr/0016-extension-backed-approved-item-autofill.md), [revised PR train](plan/pr-train-roadmap.md) | Bitwarden PSK/Noise receiver, opaque host controller and capability/key-bootstrap gates. Project-owned internal operation names are proposals; stock Bitwarden extension support is not established by these references. |

<!-- ===== docs/spec/02-current-state.md ===== -->

# 2. Current-state analysis

## 2.0 Dated extension-flow findings and current implementation boundary (2026-12-02)

The original tool/skill analysis below records documented Grok Bot behavior and explicitly marked protocol inferences. The new [bounded static inspection and pinned Bell analysis](analysis/extension-autofill-reference-analysis.md) add evidence for initialization/restricted mode → request → human approval → status → opaque granted reference → extension fill → bounded receipt → separate website verification. They do not prove stock Bitwarden APIs, managed Grok Bot extension loading, fresh per-release approval, complete memory erasure or all-path cleanup.

The user-requested [v4 target](spec/13-extension-autofill-profile.md) now puts the Agent Access `RemoteClient`, approved-item Noise decryption and transient credentials inside a restricted managed Chromium receiver. The host `fill-executor` package becomes an opaque Fill Controller with private worker/metadata control; it never carries credential values or performs raw password typing. The extension/browser remain Grok Bot infrastructure. Bitwarden retains PSK/Noise; 1Password's OAuth/enclave cryptography and approval-reuse policy are not imported.

Current runtime interfaces still accept secret-bearing fill arguments and contain no working restricted receiver. Protocol/repository/relay foundation PRs and the public non-secret MCP companion are not native autofill. PR-08a first qualifies browser-safe protocol execution, extension lifecycle/coexistence, private channel/artifact identity and receiver-only key bootstrap with disposable items. Missing capabilities fail closed; no automatic F1 or full-vault-extension fallback exists. Real-vault activation remains off under Gates A–C.

The account/setup observations in section 2.2 are a historical session snapshot, not an instruction to connect a personal vault or execute third-party artifacts. Current feasibility and approval requirements take precedence over its earlier proposed next-target suggestions.

## 2.1 The 1Password integration in Grok Bot

### Documented ([D]: from tool schemas and the `sign-in` / `vault` skills)

Namespace `cursor.keychain`. Tools:

| Tool | Behaviour (as documented) |
|------|---------------------------|
| `GetCredentialProviderStatus` | No input. Mandatory at a direct username/password sign-in to an existing account, after checking the Grok Bot Vault and before any in-chat form. Returns **routing guidance and connection health only**, never credential values, item titles/sites, or tokens. Read-only, needs no permission. Covers password managers only, not the Grok Bot Vault. |
| `RequestOnePasswordConnect` | No input. Shows a "Connect 1Password" card (optional shortcut). Call only when status says it may be offered and the user said they use 1Password, or the user asks to set it up. Offer once. If already connected, no card. Does not end the turn; the agent is resumed automatically after connect. Desktop: opens 1Password in the user's browser to sign in and approve Grok Bot. Phone: connects in the 1Password app. Disconnect is done by the user in Grok Bot settings (`grokbot://app/v1/plugin/native?id=onepassword`) or on 1Password's side (`https://start.1password.com/integrations`). |
| `SetOnePasswordPreference` | `{declined: boolean}`. Per user, not per device. `declined:true` => logins go to the in-chat Secure Form and the Connect card is no longer suggested. Connecting clears it. |
| `RequestOnePasswordLogins` | `{goal (<=140 chars), logins[1..5]: {website (https URL, <=2083, fill bound to this exact host), reason (<=100), keywords? (1..5 strings <=50), repick?}}`. Browser must already be on the sign-in page. Grok Bot sends the request to 1Password; the user **picks exact items and approves in 1Password**; the agent is told which logins were granted **by `entry_id`**, never username/password. |
| `FillCredential` | `{entry_id, site?}`. Fills **and submits** a granted login into the sign-in page open in the box browser. Needs the sign-in page to be the active tab; pages that first ask to pick a method (e.g. "Continue with Google") are unsupported. "1Password's own extension performs the fill": the agent never receives username, password, or OTP, and learns only whether the fill was **submitted** ("Submitted is not signed in"). If the entry_id is from a request still awaiting approval, wait for the approval note. If "the grant is gone", call RequestOnePasswordLogins again. |
| `Vault` (not a provider) | Grok Bot's own vault: contacts, cards, logins; `save kind:"login"` generates a password for a sign-up and the agent never sees it; fill references like `vault_<id>_password` are given to the computerUse subagent. `use_on_page` handles `domain_not_allowed`. |

### Sign-in order today ([D], skill `sign-in`)
1. Saved Grok Bot Vault login -> fill via computerUse with fill references.
2. 1Password: at a username/password login with no vault login, call `GetCredentialProviderStatus`; if connected follow it; if not, offer Connect only if the user told us they use 1Password.
3. Secure Form (`RequestUserForm`).
4. `request_box_help` (hand over screen) for SSO, passkey, captcha, QR, etc.
Sign-up where the user lets the agent pick the password: `Vault save kind:"login"` (vault generates). One-time codes: "when 1Password filled the code, you are done".

### Architecture summary (documented vs inferred)

```mermaid
sequenceDiagram
  participant U as User (1Password app)
  participant A as Agent (LLM)
  participant G as Grok Bot backend
  participant B as Box browser + 1Password extension
  participant P as 1Password
  A->>G: GetCredentialProviderStatus
  G-->>A: guidance (connected)  [D]
  A->>G: RequestOnePasswordLogins(goal, logins[])  [D]
  G->>P: request (agent identity)  [A: protocol internals]
  P->>U: approve/pick items  [D]
  U-->>P: approve
  P-->>G: granted entry_ids  [D]
  G-->>A: approval note: entry_ids only  [D]
  A->>G: FillCredential(entry_id, site)  [D]
  G->>B: trigger 1Password extension fill+submit  [D]
  B-->>G: submitted / not  [D]
  G-->>A: submitted:true|false  [D]
```

| Aspect | Status |
|--------|--------|
| Connect via card, user signs in and approves Grok Bot in 1Password (browser on desktop, app on phone) | [D] |
| Per-login approval by user inside 1Password, up to 5 per request, batched up front | [D] |
| Agent gets `entry_id` only; never secrets | [D] |
| Fill executed by 1Password's own extension in box browser; agent learns only "submitted" | [D] (also captured in the initial product brief) |
| Fill bound to exact host of `website` | [D] |
| Preference stored per user, cleared on connect | [D] |
| Connection is per Grok Bot user (not per device) | [D] ("per user, not per device") for the preference; connection scope [A] |
| Underlying mechanism = 1Password for Agents / agent identity key + approval + Agentic Autofill, **not** Connect server/service account/SDK (those return plaintext) | [A], supported by https://1password.com/blog/1password-for-ai-agents |
| Where grant state and tokens are stored | Unknown [A]; spec defines its own in `07-architecture.md` |

## 2.2 Example bot / Bitwarden setup (sanitized research snapshot)

| Fact | Detail |
|------|--------|
| Bot's Bitwarden account | `bot-account@example.com`; master password exists **only** as an example Grok Bot Vault login entry (fill refs `vault_<id>_username` / `vault_<id>_password`); neither the user nor the agent can read it |
| Organization | `"Example bot"` (free plan: 2 seats; owner = the bot account; member = the vault owner with Manage on collection `"Example bot"`). Bitwarden limits a user to Owner/Admin of one free org |
| Used for | Storing shared non-personal machine secrets (for example, chat or API integration tokens) |
| Access path today | Web vault in the box browser, signed in via web vault during early research (legacy non-MFA workaround superseded by this spec) |
| `bw` CLI on box | Installed (2026.6.0) at `$HOME/.local/bin/bw`; **not logged in**, no session, no API key stored |
| Other agents | Example task automation bots want to register accounts on listing sites; today the safe route is Vault `save kind:"login"` |
| Gaps this spec closes | Agents cannot use Bitwarden items for site logins; no per-item approval flow; no audit; Bitwarden-stored secrets cannot be filled without the web UI |

Implications: (a) the bot account is a headless identity; Agent Access needs a human-approved UserClient, so a headless bot vault cannot be used unattended (see ADR-6, story US-12); (b) the owner's personal vault is the natural first Agent Access target (their device runs the UserClient); (c) a shared organization collection is a good scoped test fixture for P3 collection scoping.

<!-- ===== docs/spec/03-prd.md ===== -->

# 3. Product Requirements Document (PRD)

**Staging hosted delivery update, 2026-12-05:** The owner authorized the trusted-agent-browser integration and staging E2E described in [the hosted transport proposal](adr/0042-staging-hosted-owner-extension-transport.md). The staging profile connects the actual owner page, hosted receiver and three metadata-only browser MCP tools. It uses one successful six-digit code ceremony and a fresh local Allow fill for every selected credential release. The [single-code setup](adr/0043-single-code-enrollment-and-shared-connection-status.md) and [saved-URI policy](adr/0044-saved-uri-policy-for-owner-selected-logins.md) are implemented changes awaiting deployment qualification at their actual revision. Existing decision allowances never authorize that release. The stronger native protected-input profile retains its independent broker and activation requirements. The component, composed Docker, deployed staging and physical-phone/Grok evidence levels remain distinct; implementation alone is not a successful live journey.

## Staging hosted trusted-browser delivery

The owner page syncs the Bitwarden vault at unlock and once more when a disconnected or suspended connection becomes active again. The unlocked owner source fetches the current vault for each account lookup, new fill request and credential release. A repeated lookup reflects changes saved on another device, including a newly added website. Only eligible, untrashed items may be offered or released. A failed sync makes the lookup unavailable and blocks release. Temporary handles and shared labels for unchanged matches keep their original expiry.

When multiple Bitwarden logins require a manual choice, the owner opens one dropdown on desktop or phone and searches inside it by login name or username. Each row highlights every match in the original text. Selecting a login closes the dropdown. Search stays on the owner device. Filtering cannot choose a login or approve a fill.

When `APP_ENV=staging`, the browser workflow adds `bitwarden_browser_pair`, `bitwarden_browser_accounts`, `bitwarden_browser_fields` and `bitwarden_browser_fill`. The hosted control plane is trusted to route source identity and current metadata. Successful six-digit code acceptance creates exactly one receiver-enrollment grant, expiring 120 seconds after acceptance. The agent gives its one-use invitation to our extension; automatic owner receipt/pin validation and extension own-key acknowledgement finish binding without a second fingerprint comparison or Approve browser action. Retries reuse the same invitation and deadline. The trusted control plane retains the raw invitation only for retry and clears it on use, expiry or reset. Replacement/reset or an expired grant requires a fresh code. Only public receiver receipt/pin metadata may persist per connection and account revision. The source signing key, matched item identifiers and local consent remain in the current unlocked owner-page generation and never enter its public global hook.

The owner reviews the exact website and requested roles, selects a login whose saved URI policy matches the exact destination origin and which contains all those fields, and presses Allow fill. Multiple matches require an explicit local choice or a current opaque account handle. Owner-local labels may include usernames to distinguish equal titles; usernames never enter MCP, hosted commands, status or logs. Numeric local choice indexes carry no raw vault identifiers. Without an explicitly enabled current hosted fill allowance, a fresh gesture is required. Old decision-only allowances require re-enabling once; notification taps never authorize anything. The page signals ready within the intent's original 180-second lifetime; the agent then obtains current opaque field handles and commits a selection. The final signed recipient ciphertext is bound to the operation, request, exact origin, source generation, receiver epoch, roles and actual browser target, with at most five seconds for delivery. TOTP becomes a code only inside the receiver. No credential value, seed, local item ID or item name enters an MCP response.

Saved URI eligibility preserves structured URI/match metadata and uses MIT-licensed `tldts` 7.6.4 with the full private suffix list in discovery and sealing. Default (`null`) and Base domain (`0`) use this companion's Base domain behavior, not an imported custom client default; Host (`1`) includes the port; Never (`5`) refuses. Starts with (`2`), Exact (`3`) and Regular expression (`4`) refuse because only an origin is attested. Local login lookup also accepts a valid bare hostname as an HTTPS lookup; bare paths, ports, userinfo, local addresses and insecure URLs refuse. Credential delivery still requires a canonical HTTPS origin. A later matching URI may qualify an item; its name and another item's TOTP never do. Missing requested TOTP refuses rather than borrowing a seed. Saved URI eligibility never relaxes the receiver's exact origin/target binding.

On the shared Okta and OneLogin domains the owner source SHALL require equal hostnames and ports during account discovery and before sealing even for Default and Base domain matches. A login saved for one organization cannot be offered to a sibling organization or the public portal by domain alone. The hosted receiver popup on the public provider pages SHALL let the user open a provider-specific organization address in a new tab. It SHALL read the address from the user, avoid storing it, leave the company prompt untouched and require fresh discovery at the destination. Opening a tab grants no credential access.

Lock, pagehide, account reset, disconnect, suspension and owner-channel loss fence pending matching/encryption and revoke the current source. Public receiver pairing can remain remembered; a new unlock creates a new signing generation. Another page's active source is not silently replaced. Copies of this same connection share Connected/Disconnect status when any source is unlocked, including before code acceptance. A passive copy states that its vault keys are elsewhere, never reports a local unlock, and cannot Allow a release. Its backgrounding cannot suspend another live source. Disconnect from any copy resets all to login; unrelated connections remain separate. Hosted requests appear before settings and secondary pairing details. Notifications may focus a current hosted request without showing duplicate decision-only controls or making any decision.

This profile trusts Grok Bot, its browser/runtime and the hosted control plane, including the first agent-selected recipient; there is no extension/host attestation or independent malicious-agent/service protection. The destination page and privileged browser tools can observe inserted values. It does not claim protected observation isolation, universal script erasure or automatic website sign-in. `filled`, `input_unknown`, `denied`, `expired` and refusal states retain their distinct meanings. Unsupported origins/frames, changed fields/forms and stale operations refuse; no raw-selector or full-vault-extension fallback is implied. Physical phone push, actual Grok installation, live external websites, production activation, passkeys, self-hosted product routing and USB-removal cutoff require their own evidence. The [small-test matrix](architecture/testing-strategy.md#hosted-delivery-tests-run-the-smallest-relevant-slice-first) makes those limits reviewable.

**Extension-delivery update, 2026-12-04:** The owner selected self-installed Chrome receiver delivery, MCP field-role requests, and encrypted username/password/TOTP input without model-visible credentials. [The delivery decision](adr/0038-owner-signed-extension-delivery.md) and [implementation checkpoint](plan/extension-delivery-implementation.md) distinguish the tested cryptographic/actor components from the incomplete live integration. In the stronger protected profile, ordinary Chrome without a trusted observation broker remains unavailable for confidential input; the separate trusted staging profile above makes a narrower MCP/chat promise. The public companion's existing request tools still return decisions only. Website passkeys require a separately qualified WebAuthn assertion flow, never a passkey form field. The install and access pages use the owner-selected Bitwarden blue/white theme with responsive layouts, explicit connection/approval status, accessible controls and original line illustrations; no official branding or unsupported authentication controls are introduced.

**Primary product journey selected on 2026-12-03:** temporary access through our hosted webpage is the default. The user unlocks Bitwarden in the page, confirms the exact Grok Bot connection from both sides, leaves the page connected while needed and disconnects/closes it to withdraw access. A local CLI is an optional persistent-availability source, not default setup. No default local install, CLI/container or manual token copying is required. [The primary design](architecture/browser-session-access.md) and [BSA-01..12](spec/04-requirements.md#45-primary-browser-session-and-local-cli-access) define bounded close/liveness semantics, source-side browser custody and unchanged fresh per-release approval. The journey is selected; implementation, actual host integration and the browser UserClient approval surface remain unqualified.

**Account-card interaction selected on 2026-12-04:** the access page has two steady account states: login and Disconnect. Successful local vault unlock immediately hides the form and reveals Disconnect plus access controls; Allow and allowance controls are absent before unlock. A valid pending code with Copy, or a pending decision with Deny and an unlock instruction, may remain visible without granting access. First connection verification starts automatically and stays inline. Account Disconnect synchronously wipes local keys, clears shared binding/approvals/requests, fences older account revisions, and returns to login on the same page. This is separate from the retained terminal revocation command and page-close lock lifecycle.

Landing layout correction: default and staging setup keep the introduction and prompt in two desktop columns, with extension downloads grouped above the prompt. On phones the same content stacks in order. Long previews scroll within a bounded, keyboard-focusable region; the separate Copy button always copies the complete prompt. Rendered desktop/mobile screenshot baselines and geometry assertions cover both build variants.

**Server-enforced source lease (2026-12-07):** The five-second abrupt-loss rule is now enforced by the server for today's access page, not only by the page itself. An unlocked page sends a heartbeat every 1500 ms; the server notes when each one arrives, on its own clock, and counts only heartbeats from a copy that has Bitwarden unlocked (a passive or locked copy does not count). Whenever Grok Bot asks for a login, the owner approves one, or the trusted staging browser is about to receive a fill, the server checks that the latest heartbeat is at most 5000 ms old. If it is older, the connection reads as suspended, exactly as if the page had locked: nothing is approved, neither by the owner nor by an allowance; a new request is refused with the existing suspended answer, or waits as pending where a suspended connection could already queue one (the trusted staging browser, or a connection with notifications on); and a denial still works. The next heartbeat makes access active again without a new unlock. 1500 ms fits three heartbeats in the lease, so one late or lost poll does not suspend a healthy page. Browsers slow down timers in tabs that are not in front (Chrome can go as far as one wake-up a minute), so the page takes its 1500 ms tick from a small dedicated worker that only ticks and holds no key or secret; the page itself still sends each heartbeat and stays the only holder of the unlock. If no worker can start, the page falls back to its own timer, which a backgrounded tab may slow down enough to read as suspended. A pinned-Chrome test hides the tab for 32 s and measures heartbeats arriving about every 1.5 s; it does not reach Chrome's strongest throttling, which starts after a tab has been hidden for five minutes. This is liveness observed by the server; it is not yet the source-signed, receiver-checked lease of BSA-05. See [UL-03](spec/04-requirements.md#46-user-side-unlock-boundary) and [US-28](spec/05-user-stories-acceptance.md#us-28-control-bitwarden-access-from-the-owner-webpage-m).

Typography refinement: the install and access pages use bundled Roboto Slab display text and Roboto Condensed reading/UI text, replacing generic installed sans-serif defaults. The selected Apache-2.0 font subsets and notices are served locally; fonts do not contact an external service.



The access decision also checks a user-side unlock boundary. Closing the owner webpage, locking the vault, or withdrawing the unlock proof stops new releases. An abrupt loss with no event expires authority within five seconds of the last accepted proof. An already submitted website login stays submitted. The local CLI applies only after the owner explicitly selects it; that selection fences the webpage first. The CLI still cannot release without a current user-side unlock proof. Hardware key, Google authentication, and Bitwarden Authenticator are reserved unlock kinds and are not implemented. [UL-01..06](spec/04-requirements.md#46-user-side-unlock-boundary) and [US-28](spec/05-user-stories-acceptance.md#us-28-control-bitwarden-access-from-the-owner-webpage-m) state that check. It does not replace BSA-01..12.

**Local CLI source resumed on 2026-12-07 (implemented as a default-off Preview; support qualification remains gated):** The owner resumed the optional local CLI as a six-step MVP. On the unlocked access page the owner presses **Use local CLI**, receives a one-time code valid for 30 seconds and types it into `grokbot-bitwarden connect` in a terminal. When the server accepts the code, the page stops being the source at once. The CLI then asks for the master password and an authenticator-app or e-mail second factor, unlocks against Bitwarden US or EU directly, and approves or denies each login request in the terminal. Grok Bot still receives only the decision record. The terminal offers the same approval modes as the page: ask every time, ten minutes, one hour, one day, or until disconnect. This deliberately lets an allowance skip prompts while no page is open; every release still needs the CLI's current unlock, and allowances end on disconnect, lock, a switch back to the page, or a loss of one minute or more. If the network drops for less than a minute, the running CLI reconnects without a new unlock, though releases stop after five seconds and status shows suspended. After a minute, the owner must unlock again. Secrets are typed only into an interactive terminal, never passed as arguments or environment variables and never written to disk. **Use this page instead** on the page takes control back. Everything is behind the server flag `local_cli_source`, which is off by default, and the CLI stays a Preview until its support qualification passes. Sealed fill from the CLI, operating-system service files and install-site copy are out of scope. The [CLI package](../packages/cli/README.md) records local evidence and exclusions; [issue #148](https://github.com/salir-se/grokbot-bitwarden/issues/148) tracks graduation/removal. See [the persistent CLI decision](adr/0050-persistent-local-cli-access-source.md), [CLI-01..13](spec/04-requirements.md#423-persistent-local-cli-access-source) and [US-27](spec/05-user-stories-acceptance.md#us-27-persistent-local-cli-availability-optional).
Status: **DRAFT v4 target proposal**. No ADR acceptance, product approval, platform commitment, or production activation is implied. The baseline below preserves TOTP in P2 and the existing 10k-connections-per-region NFR; brainstorming alternatives remain unapproved.

Relay reliability correction: the local relay enforces its original five-second authentication deadline through admission, proof verification and registration; a disconnected session cannot be revived by a late completion. Coordinator outages fail the upgrade safely, and at most 16 pending client messages are retained per connection before a fixed policy close. This resource bound is provisional; native production activation remains gated.

## 3.1 Problem
Users who keep their logins in Bitwarden cannot let Grok Bot sign in for them without either pasting passwords (unsafe), re-entering them in a Secure Form (friction), or duplicating them in the Grok Bot Vault. 1Password users have an approval-gated native extension fill flow; its reusable approvals are not the fresh-per-release policy required here. Bitwarden's open-source user base (including this owner, whose bot already has a Bitwarden org) has none. Bitwarden's own MCP server returns secrets to the model, which is not acceptable.

## 3.2 Goals

Operator notification diagnostics accept a canonical private access-page URL at `POST /admin/notifications/test` only with a dedicated environment-specific Bearer token. The backend resolves the current bound, opted-in connection and creates a labelled decision-only test through normal Web Push quotas, expiry and intent routing. It never grants browser admission, notification consent, vault access or fill permission. API acceptance reports device delivery as unverified. The operator-only response also reports bounded aggregate provider outcomes and safe failure classifications, so provider rejection cannot disappear behind a successful request response; provider acceptance still does not establish device receipt. Missing token configuration disables the endpoint; activation is separate from implementation. See [the operator diagnostic boundary](adr/0048-token-protected-notification-diagnostics.md).

- G1. Bitwarden users sign in through Grok Bot with per-login approval and zero secret exposure to the model.
- G2. Parity with 1Password tool surface and UX so agents, skills, and users need no new concepts.
- G3. Works for free Bitwarden accounts, EU cloud, and self-hosted servers without Grok Bot code changes (server choice is client-side).
- G4. Revocable, auditable, least-privilege (one credential per approval, TTL-bound).
- G5. Provide a clean provider abstraction so a third provider (e.g. Dashlane, listed as a protocol contributor) can be added.

## 3.3 Non-goals
- Not a Bitwarden vault browser/manager inside Grok Bot.
- Not unattended, approval-free access (violates G4). The owner-approved modes of [ADR-033](adr/0033-owner-approval-modes-and-time-boxed-allowances.md) refine this without re-opening it: an allowance the owner sets on the access page — exactly ten minutes, one hour, or one day, or until disconnect — skips prompts only while it is active and only while the page is open and unlocked. Every release still passes the release boundary, an access refusal always wins, ask-every-time stays the default, and routines still receive no implicit grants (FR-21). The owner's 2026-12-07 [persistent CLI decision](adr/0050-persistent-local-cli-access-source.md) deliberately widens this for the local CLI: the same modes, set in the CLI's terminal, also skip prompts while no page is open, but only while the unlocked CLI is the live source, and they end on disconnect, lock, a switch back to the page, or a loss of one minute or more.
- Not storing Bitwarden master passwords, vault API keys, or `BW_SESSION` unlock tokens in Grok Bot. Agent Access identity/Noise keys are a different category and follow ADR-3.
- Not replacing Grok Bot Vault.

## 3.4 Personas
| Persona | Needs |
|---------|-------|
| Vault Owner | Connect once from the phone/desktop; approve sign-ins; see what was used; disconnect anytime; keep Bitwarden as source of truth |
| Agent / bot (Grok Bot main agent, specialized task bots, routines) | Know whether Bitwarden can be used; request logins in batch; fill without seeing secrets; clear errors to fall back to Secure Form |
| Organization admin (shared-org owner) | Limit which collection(s) an agent connection may reach (P3); understand free-plan limits; revoke |
| Security reviewer | Verifiable invariants, audit trail, threat model |
| Grok Bot support/on-call | Observable state machine, error codes, runbook |

## 3.5 Scope phases

| Phase | Included | Depends on |
|-------|----------|-----------|
| **MVP (P1)** | Browser-session default connection with two-sided confirmation and managed secure pairing where required; optional local CLI source for persistent availability; status/health, preference, request 1-5 logins with per-login approval in Bitwarden UserClient, fill+submit username/password into box browser, disconnect from settings, audit log, revocation, errors/fallbacks, feature flag | D-1 relay, D-2 fresh-approval profile, A-1 managed receiver/controller capability proof |
| **P2** | Save generated password to Bitwarden on sign-up (needs credential-create), TOTP fill, rendezvous-code pairing UX with handshake-fingerprint check, multi-connection | Writes depend on D-3; TOTP has no write-protocol dependency and remains P2 by current draft scope |
| **P3** | Collection/org scoping of connections, per-agent allow-lists, Secrets Manager for machine secrets (ADR-5), passkeys (WebAuthn assertion via UserClient), approval-policy engine for trusted routines | Bitwarden features; SpaceXSI routine model |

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
| R-2 | Approved plaintext exists in the hosted receiver and destination page; compromised browser controls can expose it | Inherent boundary | Critical | [Extension profile](spec/13-extension-autofill-profile.md): receiver-only transient payloads, opaque host API, broker exclusion, exact-origin/document binding, cleanup/quarantine and canary proof. No claim of zero plaintext anywhere in hosted infrastructure. |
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
| D-1 | Production-grade Agent Access relay (hosted or self-hosted) | SpaceXSI Infra | Proposed self-hosted hardened relay; §7.8 profile and operation unvalidated. Demo relay prohibited for production. |
| D-2 | UserClient arrangement enforcing fresh explicit approval for every release | SpaceXSI Security / Bitwarden | BLOCKED_SCOPE_ONLY: stock CLI is usable for sample protocol experiments; v0 cannot prove fresh-human rather than cache/policy approval (ADR-4). |
| D-3 | Credential create/update in protocol; structured errors; purpose metadata | Bitwarden | Listed as open items in protocol v0 [V] |
| D-4 | Host controller, managed restricted receiver and private browser/worker control | SpaceXSI platform owner | Unverified; PR-08a capability proof precedes receiver/fill implementation scheduling. |
| D-5 | Card/UI framework for Connect card with secure field and Settings page | SpaceXSI | Exists for 1Password [D] |
| D-6 | Brand/partner approval from Bitwarden to be listed as integration | SpaceXSI/Bitwarden | Open |

## 3.9 Open questions (updated 2026-12-02; see `11-gap-analysis-and-research.md`)
1. **Native UserClient (D-2):** No desktop/mobile approval UI has shipped yet (open request `bitwarden/agent-access#166`, 2026-11-30). The default product target is now our browser-owned vault client, with local CLI as an optional persistent source. Neither that browser client nor official mobile/desktop approval support is qualified; the earlier `aac listen` path remains a technical compatibility candidate, not required default setup.
2. **Production relay (D-1):** Bitwarden's default relay (`wss://ap.lesspassword.dev`) is explicitly *"not hardened for production"* (`ap-relay/README.md`). Baseline MVP on a **SpaceXSI-operated, hardened fork/build of Apache-2.0 `ap-relay`** with peer-presence & rate limiting (G-01, G-04, G-14).
3. **Managed receiver capability (A-6):** No stock Bitwarden API was established; upstream #167 remains open. Qualify a reviewed project-owned receiver or a supported upstream implementation against [profile 13](spec/13-extension-autofill-profile.md). Sample bridge work proceeds now; lack of support returns `FEATURE_UNAVAILABLE`, not raw-CDP password typing.
4. **Fresh approval (A-8 / SEC-2):** Timed `ApprovalCache` is incompatible with the hard per-release human-approval requirement. Stock v0 provides no trustworthy fresh-prompt provenance. Recommend retaining SEC-2 and blocking production activation until a reviewed UserClient arrangement enforces it; sample-only mocks and protocol work can proceed. Disabling a cache by instruction alone does not close this gate.
5. **Multiple connections per user:** MVP = 1 active, schema supports N (no external blocker).
6. **Connection scope (per user vs per bot):** Proposed MVP = one connection per authenticated user, available to that user's bots; each grant is separately bound to its originating conversation/agent/browser context and is not transferable between bots. Platform confirmation gates activation, not specification or mock work.
7. **Privacy and key bootstrap:** Confirm receiver/browser memory handling, external KMS identity, private session-key bootstrap, residency, retention and restore/revocation. The host controller/backend must not receive credential payloads. Hosted-browser plaintext is disclosed honestly; no heap-erasure guarantee is assumed.
8. **TOTP format (Resolved [V], G-03):** `bitwarden.rs` returns raw `login.totp` verbatim (bare Base32 secret, `otpauth://`, or `steam://`) via `bw get item` — **works on Free Bitwarden accounts**. The restricted receiver MUST classify and compute codes for all formats and fail closed on unrecognized values.


## 3.10 Delivery gates and proposed baseline

This pack specifies **Track 1, a native first-party/partner proposal**. Public MCP/plugin packaging does not grant access to native credential-provider registration or the isolated browser control plane. A non-secret Track 2 companion is optional and is not an alternate implementation of the native fill promise. The platform analysis is a source-backed design input, not a platform commitment or an independently validated runtime contract.

**Earlier decision-only companion behavior (2026-12-04; staging browser tools are specified above):** The implemented Track 2 endpoint is configured by HTTPS `/mcp` URL in Grok Bot's custom connector dialog. Developers can expose a local Worker through a tunnel; marketplace publication is a separate reviewed distribution path. The current service supplies guidance, redaction, and a secret access page reached from a three-minute phone link. That page requires browser admission as well as a private address. First claim admits one browser with a per-room Secure, HttpOnly cookie; another browser needs the current one-time thirty-second invitation. Admission does not identify a Bitwarden account: vault unlock still happens separately in page memory. Unfinished setup has a fixed ten-minute deadline from first claim, cleared only by successful Grok Bot confirmation. The owner selected this refinement; the rationale remains a [Proposed browser-admission decision](adr/0039-browser-admission-and-pairing-deadlines.md). A Bitwarden login passkey is a proposed later control that would run in the owner's browser before unlock or approval. It is not available. The service does not unlock Bitwarden or look up a vault. The owner-approved binding ceremony of 2026-12-04 is implemented on the page: after the owner unlocks Bitwarden there and starts connection verification automatically, the page shows a fresh six-digit code for two minutes, the owner reads it to Grok Bot, and Grok Bot confirms it with `bitwarden_pairing_confirm` — the session binds only when both sides have confirmed the same code, every refused attempt looks identical, and the account-card Disconnect clears the account and approvals and returns to login. If the code expires or the attempts run out, the owner presses **Show a new code** on the still-open, still-unlocked page and reads the fresh one; no reload, no second unlock. The page itself unlocks Bitwarden (owner-approved on 2026-12-04, [ADR-036](adr/0036-unlocking-bitwarden-on-the-access-page.md)): the owner types the region, account e-mail and master password, the page derives the keys in its own worker and reaches Bitwarden Cloud US or EU only through the narrow relay, the vault keys and the encrypted vault stay in the page's memory until Lock, Disconnect or the page closing wipes them, and the room learns only the masked account label. The first version supports classic accounts with authenticator-app or e-mail second factors and the e-mailed new-device code; SSO, other second factors and organisation items are refused with fixed plain messages. The page is also now the place where each action is verified, as the owner approved on 2026-12-04: it holds the approval mode — ask every time, allow all for exactly ten minutes, one hour, or one day, or allow all until disconnect — and every login Grok Bot asks for appears there as a request the owner approves or denies within three minutes, with Grok Bot learning the decision record only and then telling the user it cannot put the login into a page, so the owner signs in themselves; no credential is looked up, released, or delivered, an allowance skips only the prompt, and Disconnect ends everything. Its Cloudflare runtime entry must load successfully without exposing library constants as service entrypoints. See the [connection guide](guides/grokbot-connection-guide.md), [ADR-032](adr/0032-anonymous-session-and-bitwarden-passkey-control.md), [ADR-035](adr/0035-two-sided-binding-confirmation-code.md), and [ADR-037](adr/0037-owner-verified-login-requests-and-approval-modes.md).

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

The local Track 1 relay now accepts the released client's shared WebSocket URL, verifies its signed challenge response and forwards opaque payloads across per-fingerprint coordinators. A hibernating per-connection gateway is necessary because the peer identity is unknown when the socket opens; [the proposed gateway refinement](adr/0015-authenticated-relay-connection-gateways.md) preserves the accepted fingerprint topology.

Local limits distinguish the 65,535-byte decoded Noise payload from its JSON envelope. The implementation enforces five sockets/fingerprint and twenty/IP, plus explicitly provisional per-minute abuse budgets documented in the package README. These controls do not establish fresh human approval, private presence, production scale or resistance to malicious Cloudflare account administrators. Production upgrades remain disabled. Local Wrangler/workerd outcomes cover real handler wiring, payload preservation and fan-out limits; actual host idle eviction/resumption remains a deployment validation task.

## 3.12 Extension-backed delivery direction

The requested target follows 1Password/Bell orchestration while keeping Bitwarden PSK/Noise and fresh user approval: request → approval → opaque grant → restricted extension fill → bounded receipt → separate website verification. The host `fill-executor` package becomes an opaque Fill Controller; approved payloads and raw item mappings belong in the receiver. [Profile 13](spec/13-extension-autofill-profile.md) and [ADR-016](adr/0016-extension-backed-approved-item-autofill.md) define the target, failure cases and capability gate. The former plaintext-argument interface is removed by the local opaque-controller implementation in 3.15; raw-CDP password typing remains superseded and cannot serve as a fallback or production completion claim.

## 3.13 PR-05 managed presence and retention

The managed relay implements the private controller registration/revocation path and the unchanged [receiver presence frames](spec/07-architecture.md#78-managed-relay-presence-profile-v1). Registration requires both Cloudflare runtime-verified mTLS metadata and a configured controller's Ed25519 signature, scoped to its exact allowed user IDs, connection, receiver, authenticated relay session and transport epoch. Public certificate headers and mutable D1/KV state cannot authorize queries. Presence is checked through the paired fingerprint's coordinator across gateways; unreachability is unknown, never proof of offline. Production WebSocket upgrades remain disabled.

Guard checks, outcomes, owner policy changes and diagnostics retain the signed controller/user/connection/audience tuple through the final Durable Object decision. The tuple must match the registered owner, the signed time must be within thirty seconds, and a nonce is single-use across reconstruction. There are 128 ordinary live nonce slots plus one reserved for enabling the owner kill switch, so command pressure cannot prevent a stop. Clearing the switch requires ordinary capacity; all 129 slots can be occupied only while the switch is active. Admission exhaustion refuses further commands without evicting valid replay evidence. Nonce reservation and guard writes SHALL commit or roll back in one storage transaction; a failed write preserves the prior nonce budget and guard state so the exact command may retry within its original signed validity window. Revocation refuses new guard checks while owner outcomes, policy changes and diagnostics remain available. Denial scope metadata is removed only after its backoff expires and ten minutes have elapsed since the last denial.

The daily scheduled handler drains eligible metadata in repeated native D1 repository batches of at most fifty rows per table for the existing 90-day audit, 30-day terminal-grant and 24-hour retired-connection policies. It also tombstones and removes failed unconnected pairings older than 24 hours only when key and receiver-session rows are absent, allowing their labels to be reused without reviving old IDs. Each batch commits independently; a later failure preserves progress but invalidates cached success. Its aggregate KV time/count record reports retention-job health only, not receiver presence or authorization. Indexed grant scans support request admission and retention. Tail telemetry exports at most 100 sanitized events per OTLP request, sharing endpoint validation and bounded timeout/failure handling with single-event exports; failed chunks are excluded from exported-event counts. Local workerd outcomes use synthetic identities, local D1/KV and an isolated fixture that injects trusted runtime certificate metadata. They do not prove deployed Cloudflare certificate policy, real-client presence interoperability, managed receiver support, load/cost, or native activation. Large controller-owner allowlists, trust-root rotation and 10k regional capacity still require provisioning and deployment validation; no smaller supported capacity is inferred.

## 3.14 PR-08a local receiver capability proof

A project-owned synthetic-only MV3 artifact now runs the pinned Agent Access codec in Chromium without Bun/Node globals, authenticates to the local Worker/DO relay and retains approved sample items in receiver memory behind opaque status handles. One user/connection owns one transport epoch; conversation/agent/browser contexts have independent grants. The proof checks strict commands, shared origin policy, ingress/receipt bounds, expiry, context isolation and forced worker stop/start. Its private host supervisor uses an inherited DevTools pipe and never sends credential values through its command facade.

This is local capability evidence, not production key custody or native autofill. Published fixture keys are receiver-internal test inputs; real PSK ingress/external-authority delivery, artifact/channel attestation, fresh UserClient human approval, Grok Bot installation/coexistence, browser observation isolation and form input remain unavailable/gated. `fillGrantedLogin` and production bootstrap fail closed. See [the proof package](../packages/browser-receiver/README.md) and [ADR-017](adr/0017-local-mv3-receiver-capability-proof.md).

## Verified Worker promotion boundary

Operator deployment now builds and verifies the real Worker artifacts without Cloudflare credentials, then validates the fixed files/source/digests in a fresh environment-selected job. Staging deploys automatically after successful push CI on the current main commit. Maintainers can redeploy that same commit from Actions while it remains current and its push CI is green. Production follows successful assembly of a stable version tag on a commit that passed main push CI. Both require a main-only deployment policy, safe resource IDs and the same artifact digest verified by the automatic dry run. Configurations are workflow-owned, Wrangler is pinned and runs `--no-bundle`, and only the final publication step receives the token. Default dry-run is credentialless and runs without a protected deployment environment or its variables; it validates synthetic IDs, not real provisioning. Only publication attaches the chosen protected environment. Remote SQL migration is a separate reviewed operation. This prepares infrastructure promotion, not native activation or a standalone binary release. See the [runbook](runbooks/verified-worker-promotion.md) and [Proposed ADR-018](adr/0018-verified-worker-artifact-promotion.md).

The fixed relay template retains all three merged DO classes/migrations, D1/KV and daily retention Cron. Presence authority defaults deny; real promotion may use strictly validated public controller roots and exact HTTPS audience only from the selected environment's variables. Dry-run always emits no presence authority. Neither artifact-provided configuration nor unverified certificate headers supply that authority, and native upgrades remain disabled.

Fresh promotion setup SHALL place its fixed Node/Wrangler tool configuration in the actual installation/execution directory and scope trust to that generated directory. Tool selection SHALL work independently of repository configuration and project environment export.

## Repository secret-scanning safeguards

When a developer commits, the repository SHALL run pinned Gitleaks and TruffleHog against the final added/modified staged file blobs after formatter restaging. When a developer pushes, it SHALL scan every outgoing changed blob and commit message, including merge-only changes and all reachable history for new branches. Missing/erroring scanners SHALL block; no provider verification, update check or candidate-bearing output is permitted. Reviewed allowances SHALL match scanner, rule, exact path and candidate digest. This developer safeguard does not approve native activation or change application dependency licensing; the separately installed TruffleHog development executable has the explicitly requested narrow exception described in [the proposed scanner decision](adr/0019-offline-secret-scanners-in-git-hooks.md).

## First-candidate proposal policy

When release automation plans a candidate, it SHALL permit only `0.1.0-rc.N` with a canonical positive integer counter, beginning at `0.1.0-rc.1` from an empty manifest. It SHALL reject stable/different-window versions and human/configuration `Release-As` overrides, including applicable merged-PR override blocks. Only the workflow may freeze the validated next candidate for the pinned proposal CLI. A read-only qualification job SHALL precede a fresh tool-only write job; the token SHALL appear only in its final proposal step, without project execution or lifecycle scripts.

The current workflow SHALL create/update draft proposals only, with GitHub release creation disabled. It SHALL expose failures rather than mask the current repository bot-PR permission restriction. This preparation SHALL NOT publish tags, Releases, binary/extension assets, deploy resources or approve native activation. Artifact publication, version graduation and real-vault use remain separately reviewed gates. See [policy and operator procedure](architecture/release-candidates.md).

## Release page

When release assembly drafts a GitHub release, the page SHALL read as a product release, not a build log. Its title SHALL be `Grok Bot Bitwarden v<version>`. Its notes SHALL be Markdown that opens with a plain prerelease warning for a candidate, then this version's changelog, a table explaining every published file and the command that verifies a download. It SHALL publish one ZIP per audience (one per Linux architecture with both executables, license and notices; the browser extension; the Grok Bot companion plugin; one compliance ZIP with every SBOM, inventory and runtime-source record), plus build provenance and one `SHA256SUMS`. ZIP is used because it opens on every operating system without extra tools. A version without its own changelog section SHALL NOT be drafted. GitHub's automatic source-code archives are outside this control. See [release asset layout](architecture/release-candidates.md#release-asset-names).

## Standalone binary distribution readiness

Before a standalone executable is considered ready for publication, its review SHALL cover the embedded runtime as well as npm dependencies, with target-specific identities, complete artifact inventory, applicable notices/source materials and bound build/test provenance. The existing npm license gate SHALL NOT be described as proof of the complete executable's licensing. The owner selected qualification of a narrow exception for native components embedded by pinned Bun 1.4.5 in the standalone controller/Browser Host and authority executables, subject to the [runtime policy's outstanding qualification conditions](adr/0022-standalone-runtime-distribution-policy.md). Publication SHALL remain pending until those conditions are met. Application/npm dependencies, receiver contents, unrelated runtimes, unreviewed upgrades and external marketplace restrictions remain outside this exception. Local source implementation and compiled functional tests can continue.

## 3.15 PR-08 functional local sealed receiver and controller

The local native stack now provides a compiled host controller and independently managed Browser Host/key-authority roles, rather than a plaintext `FillBackend` stub. Management provisions random pairing keys, independently enrolls the receiver's nonexportable public recipient and pins its artifact. Ordinary controller commands carry only signed sealed bootstrap/checkpoint state, leases and bounded grant metadata. A local sample task can request, approve/deny, inspect status/events, cancel its own context, recover the transport after restart and disconnect. Cancellation fences its context/grants before remote teardown; if acknowledgment is unavailable, the local profile reports cleanup pending and fences the shared connection instead of keeping cancelled work live. Confirmed cancellation remains confined to its context. Filling and observation exclusion remain PR-09; production activation remains gated.

The local authority socket verifies that its parent directory is private, owned by the current user and reached without symlink redirection; this is a filesystem permission boundary, not a claim of per-process peer authentication. Before new ledger allocation reaches its 10,000-row cap, only expired discovery attempts are pruned in batches of at most 100 while clock continuity is intact. Unexpired reservations, revocation tombstones and possible-effect witnesses remain retained. A persistent discovery clock fence cannot be cleared in place: the [operator recovery procedure](../packages/key-authority/README.md#recovery-while-preserving-independent-fences) preserves and revokes the old authority, reconciles possible effects, and uses a separately supervised new authority identity, connection and pairing with fresh owner approval.

Proposed local behavior: readiness requires independent committed checkpoint acknowledgment and a live permit of at most five seconds. Controller/authority partition cannot extend that deadline. Durable request reservation precedes sending an epoch/context-bound wire ID; delayed old responses cannot grant a new context after same-key transport recovery. Application database restore cannot supply independent authority. Explicit denial blocks automatic same-conversation/origin retry; only a separate direct owner management authorization permits one new request, which still needs a new human decision. Existing five-denial/600-second pause defaults remain provisional. See [sealed bootstrap decision](adr/0020-independent-receiver-enrollment-and-live-leases.md) and [local profile contract](spec/13-extension-autofill-profile.md#137-functional-local-sealed-profile).

The local prototype does not establish a real Bitwarden UserClient decision, Grok Bot platform registration, authenticated mTLS, production KMS or protected browser observations. [Official hosting documentation](https://docs.grok.com/grok-bot/security#hosting) offers hosted cloud execution, not a self-host/BYO Grok Bot image; local containers/browser fixtures are not real Grok Bot qualification. No AppImage installation or automation is part of this implementation. The existing native feature flag stays off; `local-sealed-v1` is an explicit test profile rather than a production bypass.

## 3.16 PR-09 local receiver fill and protected operation receipts

The next local slice turns an approved sample grant into actual receiver-only input on a managed HTTPS document. Public `FillCredential` retains required `site`, default `mode:"login"`/`submit:true` and exactly `{ok,submitted,fields_filled}` success output. Login stage selection is private. A clean acknowledged username stage may continue to password entry with the same item and original deadline; password completion or a non-submitting fill consumes it. TOTP and password creation remain unavailable P2 capabilities.

Browser Host target creation SHALL wait within its five-second initialization window for the top document and every eligible same-origin frame receiver to initialize before selecting and binding a target. If readiness is not established by that deadline, target creation SHALL refuse before a credential request or input. Frame eligibility, document binding and focus validation remain required.

Before a fill-enabled profile sends any credential request to the paired peer, the Broker SHALL refresh its live management-owned target and require its exact HTTPS origin to match the requested site. An off-target prompt-injection request returns `HOST_MISMATCH` before approval or peer dispatch; absent/stale targets fail unavailable and an active/tainted target remains excluded. The authority records an independent pre-effect witness before issuing a short fill permit. Application snapshots cannot erase this evidence or make a possible submission replayable. The Broker binds an actual Chrome tab/frame/document and establishes input/observation exclusion before preparation; receiver-only input independently checks the permit, live lease, expiry, context and safe form destination before each effect. Cancellation/revocation remains actionable while execution awaits a receipt.

For the local qualification, management must create a fresh target and install verified exact-origin network/CSP fences before its first website script. Native and same-origin AJAX acknowledgment uses receiver-internal request metadata, never intercepted bodies/headers or host credential delivery. After possible input the local Broker withholds raw observations and generic input. It may retain that fenced target solely for a chained username/password workflow, then must verify final target discard; uncertain cleanup/destruction remains quarantined. When Chrome acknowledges target closure before tab removal is visible, the local Broker SHALL continue checking actual tab absence under a provisional one-second monotonic confirmation budget within the unchanged six-second host request bound. An acknowledgment alone never proves discard; failed/malformed lookup or persistent presence keeps quarantine. `submitted` is not signed in, and this policy does not supply normal hosted Grok Bot post-login browsing continuity.

Status: the targeted compiled HTTPS journey passed 96 assertions, with separate actual DOM/Broker outcomes and reciprocal review. Combined latest-main full gates passed; root independent closure and normal hooks remain required before the source commit. The [local fill decision](adr/0023-local-receiver-fill-and-independent-effect-witness.md) and [private profile contract](spec/13-extension-autofill-profile.md#138-local-fill-operation-profile) record the exact scope. Production activation, real UserClient fresh approval, platform registration/isolation and artifact publication retain their separate gates.

## Local managed metadata discovery (PR-10)

The local native profile adds a working two-stage discovery path without changing the existing P2 product classification or the public MCP companion. The owner must explicitly configure the actual paired peer for our `gbb-managed-discovery-v1` profile through independent trusted management. Stock or unconfigured clients remain unavailable and receive no speculative extension frames. An explicitly configured but disabled profile returns `FEATURE_DISABLED` before querying the peer.

Search publishes only at most ten opaque references, sanitized names and registrable hosts. Raw IDs remain volatile in the extension receiver, fully bound to the user/connection/conversation/agent/browser/epoch and an original absolute lifetime of at most 300 seconds. A persistent independent authority enforces at most 30 query attempts per rolling hour across contexts, restarts and re-enrollment; an application flag or restored controller journal cannot authorize or reset it.

Selecting an opaque reference still requires a separate exact-item request and the existing exact-origin fill guards. Our managed release nests the pinned upstream `query:{id}` shape in one correlated custom request/reply; it never substitutes a domain query. The test peer requires an explicit one-shot owner-fixture decision and attests only that scripted protocol event. Every fixture keeps `production:false` and `fresh_approval_verified:false`. Real Bitwarden fresh-human approval and hosted Grok Bot capability remain independent activation gates.

Fresh receiver-signed nonces bind authority checks before and after asynchronous peer work. Permits last at most five seconds and never extend an original operation deadline. Opt-out/revoke invalidate pending work and old mappings on observation; the authority transaction defines the short lease's linearization point, so a change immediately after issuance is not promised to cancel an already issued check instantaneously. Unknown authority or cleanup refuses further disclosure and preserves explicit uncertainty. See [the managed discovery decision](adr/0025-local-managed-discovery-and-targeted-release.md) and [implementation/evidence handoff](archive/plan/pr10-discovery-module-handoff.md).

## Authenticated Grok Bot companion integration — proposed

The next companion vertical packages a versioned plugin manifest, MCP configuration and skill, authenticates the account, and demonstrates installation, tool discovery and actual owned connection status in a real Grok Bot account. The existing public companion is guidance-only; hosted OAuth, an installed plugin, a local metadata adapter and live account status are not implemented by this specification update. Native production remains gated.

The companion authenticates access to non-secret metadata. It adds no MCP login-request, fill, save, vault-value, arbitrary Shell/CDP or native-management tool. A local adapter exposes only reviewed health/status operations; it cannot expose the private Browser Host socket or choose a browser target. A hosted client needs a verified reachable HTTPS route; a loopback listener alone does not establish cloud connectivity. Successful account login or a notification reply does not authorize credential release.

The user experience distinguishes connector authentication, Bitwarden pairing, approval pending, fresh Bitwarden approval, fill submission and uncertain completion. Pairing/session material enters only an independently qualified secure path directly to its permitted secret owner. If that path is unavailable, the companion supplies non-secret instructions and refuses secret collection. Chat buttons, OAuth consent and desktop Accessibility automation cannot approve in Bitwarden. Only current independently validated Bitwarden-side approval can support the existing origin/context/epoch-bound receiver grant.

The [integration design](architecture/grok-companion-integration.md), [draft decision](adr/0028-authenticated-grok-companion-integration.md) and [PR-14 plan](archive/plan/pr14-grok-companion-integration.md) define this proposed work. The native MVP still requires multi-site orchestration, concurrent isolated contexts and usable post-login continuation; current single-target discard is local evidence, not a smaller replacement product requirement.

The same public companion can be packed as `@salir/grokbot-bitwarden`. The first registry publication is three distinct packages from the same OpenID Connect job: `@salir/grokbot-bitwarden-mcp` (the companion plus a non-secret descriptor), `@salir/grokbot-bitwarden-extension` (a Manifest V3 package whose service worker does not read vault data), and `@salir/grokbot-bitwarden-cli` (a command that prints its published version). A GitHub-hosted job smoke-tests those tarballs and stages them on npm for every release tag: **Release · 0 Create tag** starts it at each new `vX.Y.Z` or `vX.Y.Z-rc.N` tag, and a maintainer can start it for an existing tag. Staged versions are not installable until a maintainer approves them on npmjs.com with 2FA. A release candidate is staged under the `next` dist-tag and a stable version under `latest`, so `npm install` keeps giving the latest stable version. The workflow filename is `npm-release.yml`. Maintainer setup is in the [npm trusted publishing runbook](architecture/npm-trusted-publishing.md) and [ADR-030](adr/0030-npm-trusted-publishing.md). Draft `0.1.0-rc.N` proposals and `credential_provider_bitwarden` stay on their existing gates.

Staging Workers are `grokbot-bitwarden-ap-relay-staging` and `grokbot-bitwarden-mcp-plugin-staging`. `bun run deploy:staging` publishes that pair from a maintainer machine. `.github/workflows/deploy.yml` publishes the same pair from `main` after successful push CI, automatically or on a maintainer’s request to redeploy the current commit. Presence audience and controllers stay empty, MCP OAuth stays unset, and the Tail Worker stays detached. Production Workers are not that target.

The public install page is [https://gbb.salir.one](https://gbb.salir.one), rendered with Bun and React. Its primary installation action copies a prompt for the owner to paste into Grok Bot. The prompt asks the agent to configure the custom connector at [https://gbb.salir.one/mcp](https://gbb.salir.one/mcp), request the minimum manual action if its settings are inaccessible, perform a check-in and show the owner a scannable QR code first. Fetching the QR image leaves the invitation unclaimed. The agent must never open or preview the underlying link. If QR display is unavailable or the owner requests the link, the agent can provide it privately as inline code with previews disabled. Unlock happens on the owner's trusted device outside the agent browser; only the six-digit verification code is read back. The prompt prohibits passwords, API keys and CLI session keys in chat, and requires the agent to check actual capabilities before claiming setup or website sign-in succeeded.

Public discovery on staging SHALL link installation, setup, MCP, security, troubleshooting, frequently asked questions, release history and compatibility evidence from the site and answer-engine notes. Publish static HTML with canonical URLs and structured data matching the visible claims. Keep the sitemap limited to reviewed public documents with content dates. Exclude invitations, service routes and downloads. Deployment checks SHALL reject crawl barriers and unexpected sitemap entries before optional IndexNow submission. Count crawler requests only on known public documents and discovery files using fixed labels, verification status and response codes. No raw request data may enter these counters.

The homepage SHALL present two captioned sign-in demos in a carousel. Four Characters shows separate approvals for a login and a one-time code. The invoice story shows recovery when a website uses an unfamiliar field name. Label the simulated agent, test sites and experimental features. Rotate local previews every eight seconds while in view, respect reduced motion, and provide swipe navigation and labeled buttons with centered vector icons for pause, resume, previous and next. Only explicit playback may load a privacy-enhanced YouTube player. Send only the site origin as its referrer and remove the player on slide change. Both watch links SHALL work without JavaScript. Access pages, the vault relay and the compatibility directory do not embed the player.

The public site SHALL link to a searchable website compatibility directory at `/compatibility`. The 100-site sample SHALL retain the first 52 entries and add 48 distinct developer services. Include failed checks in the denominator. Dated public entry checks distinguish selectable fields, blocked controls, absent detections and failed checks. Discovery alone cannot verify sign-in. A verified result requires a reviewed, independently confirmed session without site-specific setup and names the MCP client tested. Other AI tools may qualify if they can use the MCP browser tools and control a hosted Chrome browser with the paired extension. Client compatibility is separate from site coverage. Every result SHALL link to a reviewed public entry page that visitors can open without a prior redirect or a tenant identifier. Never use an observed redirect or an unreviewed report for this link. Where available, show the HTTP response code or relevant page conditions. Searchable badges SHALL explain test complexity. Distinguish “Cookie setup” in the test browser from “Behind Extra Click” for a sign-in choice. Explain human checks, company domains, embedded sign-in and page errors where reviewed. Keep the first-screen result and list any actions in order. Only reviewed follow-ups for the same date, entry page and initial result may count additional selectable roles. Label these “After setup” or “After click” and count them separately from immediate selections and verified sign-ins. If an isolated comparison allows additional background HTTPS requests, show “Background requests” and label fields that require that loading step “After loading”. Keep its results separate from the default restricted survey. When a result requires both background requests and a sign-in choice, show both badges and count it once. Flag a reviewed alternate submission destination when it prevents selection. Search stays local. A public reporting link SHALL request no credentials, private links, logs or screenshots. Reports do not change results automatically. For a failed entry, show the HTTP status when available. Describe the captured screen only for the matching site, host, URL, status and survey date. Mark field availability as unknown when verification, an error or an organization prompt prevented assessment. When a public entry shows no credential field until the owner supplies their own organization, show the separate result “Account required” with a matching badge instead of “No fields found”. Count these entries apart in the summary as not tested, credit no field role and never guess a tenant. The result expires with its review. When the restricted test browser was refused but a reviewed check in an ordinary browser window, repeated in two fresh signed-out profiles, showed selectable fields, show those fields with the badge “Standard browser”, keep the first-screen result and any ordered preparation steps visible, and count these entries separately in the summary. The comparison applies only to the exact site, entry, response status and survey date it was reviewed for. It never types, submits, accepts optional cookies or completes a challenge. The directory SHALL separate “Human check required”, where a page asks for a person before sign-in, from “Refused test browser”, where a site turned the browser away. Reserve “Check failed” for failures without a reviewed explanation. All three leave field support unknown. A reviewer may complete a site’s own check in a visible, temporary browser on their own computer. The assisted command SHALL only wait and record role categories. It never clicks, types, submits or attaches to the page and it accepts evidence only from the reviewed site’s registrable domain after two matching visits. Its output cannot be imported. A separately reviewed result uses the badge “Owner-assisted” and counts apart in the summary under the same exact-match rules as “Standard browser”. No command SHALL open a website that forbids automated visits. The directory lists such an entry as “Checked by hand only” without a result unless a reviewed observation already exists. A survey SHALL count pages that blocked it apart from visible sign-in fields it failed to detect.

Reviewers may explicitly capture unresolved directory entries in disposable, signed-out browsers. The private gallery SHALL distinguish field outlines and blocking reasons from missing detections and HTTP errors. An explicit test preparation run may decline optional cookies or keep required cookies only on reviewed entry pages. It SHALL retain before and after evidence and stop on ambiguous choices. Capture and preparation must leave public results unchanged and never run during ordinary discovery or owner browsing.

A reviewer may compare the Nintendo account homepage with its direct login page and follow the GitHub choice on Travis CI in separate signed-out browsers. The review SHALL decline optional cookies, require one visible non-submit GitHub button on the exact Travis CI entry and stop before account entry, authorization or verification. Only two matching observations on the GitHub login page may count a provider step. Show the provider on each field and count that path separately so visitors can distinguish it from a form hosted on the starting site.

A separate opt-in browser comparison SHALL use fresh signed-out profiles for Hetzner Cloud and HCP Terraform. Keep verification and credential submissions blocked. Only the exact automatic Terraform session check can proceed once, from the reviewed login document with the expected two hidden parameters. Capture the standard and prepared views privately. Preserve the standard failure. Two matching prepared checks may count a selectable username for that exact date, entry and detector failure. Label this result Prepared browser and Owner approval. Never infer a verified session.

The local-mode section explains five planned benefits: longer tasks without an open access-page tab, owner control of the process, local unlock, a hardware-key cutoff, and integration with local service-management tools. It explicitly labels these as planned: `bunx @salir/grokbot-bitwarden-cli` currently prints `grokbot-bitwarden-cli 0.1.0`, does not unlock Bitwarden and does not provide persistent access. The optional command is labeled as a package version check; it is not required for web setup. Persistent availability never means permanent credential authorization.

The safety FAQ explains that the access page is an independent third-party vault client, requires trust in the JavaScript and updates we serve, and keeps unlocking material in owner-device memory. It discloses that the narrow cloud relay handles derived login credentials, Bitwarden session tokens and encrypted responses under no-storage/no-logging rules. It separates approval from credential release and sign-in, explains Disconnect and existing-session limits, and identifies protected filling and desktop/phone USB-key removal control as unfinished. It explains that a personal Bitwarden API key authenticates but does not itself decrypt a vault; local official-client unlock alternatives require their own integration. Password round-trips against Docker Vaultwarden are tested, while the production page's custom-server connection path is not implemented. Supported page accounts remain classic US/EU cloud accounts with authenticator-app or e-mail second factors. Search and answer-engine metadata repeat the same setup, planned benefits and safety limits, with source and official Bitwarden documentation links for review.

Because the install page shares its origin with the access pages and the vault relay, every static response carries a strict Content-Security-Policy (own script, fonts and images only, no framing), `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff` and `Referrer-Policy: no-referrer`, and the site is reachable only at its custom domain (no `workers.dev` fallback). A self-hosted companion without the install site answers `/` with a plain static page naming its `/mcp` address. The install page is separate from the browser-session vault client. Both pages display the yellow **Buy me a fika** support button linked to [https://buymeacoffee.com/salir](https://buymeacoffee.com/salir). A claimed bootstrap link can return its admitted browser to the same page for five minutes; it does not admit a different browser. The unopened bootstrap link lasts three minutes, the current one-time handoff lasts thirty seconds, and each six-digit code lasts 120 seconds within a fixed ten-minute setup window from first claim. Refresh, polling, code renewal, handoff and an unbound Account Disconnect cannot extend that setup deadline. Successful confirmation clears it; active and suspended completed connections are not killed by the original deadline. Disconnect after a completed binding starts one new ten-minute verification window on the retained page. A separate 24-hour no-open-copy idle lifetime still applies. These limits are distinct from approval-allowance durations.

The access page must receive usable prelogin settings in both Bitwarden Cloud regions. The relay refuses upstream redirects without following them or exposing the destination to the page.

Because Bitwarden Cloud's CORS allow-list rejects our page's origin, the access page reaches the Bitwarden cloud servers only through the Worker's fixed vault relay — three allow-listed calls to the US and EU regions restricted to admitted access-page browser sessions (`__Host-gbb-browser-*`) and same-origin requests under a closed header policy, best-effort per-address limits, and no storage, logging, or retries — as the owner approved in [ADR-034](adr/0034-narrow-vault-relay-for-the-access-page.md); the master password and vault keys stay in the owner's browser, and if Bitwarden ever admits our origin the relay is retired for the direct path.


The install and access page support links use a yellow Buy Me a Coffee button with black text and a decorative cup, preserving the existing destination and keyboard focus without a third-party widget.

Browser admission persists without an open socket. Cookie-less page or socket access from a different browser receives HTTP 409; a current invitation admits at most sixteen browsers, consumes and rotates on new-browser redemption, and only redirects for an already admitted browser. Same-browser tabs and refreshes retain access. The server stores only admission-cookie hashes and checks the WebSocket Origin. Cookies are Secure, HttpOnly, SameSite=Lax with a per-room `__Host-` name and Path=/; blocked cookies fail closed. Legacy rows without admission proof require fresh pairing. At setup expiry, HTTP, WebSocket, internal MCP, after-hash checks and the earliest-deadline alarm enforce permanent revocation with HTTP 410, clear challenges, requests, allowances, handoff and admissions, and require a new pairing. A local countdown also locks the vault and fences queued work while disconnected. See the [admission and deadline requirements](spec/04-requirements.md#419-browser-admission-and-fixed-pairing-deadlines).

The access page offers a QR icon to copy only its current short invitation, a thirty-second invitation ring/countdown, a separate overall setup countdown, and centered connection status and Disconnect controls. Both page footers show `v<package-version> · <eight-character-commit>` from immutable build metadata. Development fallbacks identify missing provenance; the page never fetches the latest commit at render time. The KDF worker transfers its derived result without wiping the detached sender view and wipes its password input in `finally`; real-browser regression evidence covers that transfer boundary. A token HTTP 400 can represent a supported second-factor or new-device challenge; it is not evidence that every sign-in failed, and unrelated extension message-channel errors have no confirmed cause here.


## Mobile confirmation and opt-in decision notifications

The owner authorized implementation and staging E2E of mobile continuity, phone layout and opt-in Web Push on 2026-12-05. The [Proposed mobile decision](adr/0040-mobile-confirmation-and-opt-in-web-push.md) narrowly refines pending-code loss on lock or last socket close; accepted ADR bodies remain historical. A pending ceremony retains its challenge identity, hash, original 120-second expiry and five-attempt bound. Refresh, app switching, foreground polling and fresh unlock do not renew it or the ten-minute setup deadline. Confirmation after local lock completes binding as suspended, requiring fresh vault unlock for access.

Pending confirmation caching in sessionStorage is limited to the six-digit code and room/revision/challenge/original-expiry metadata. The separately approved tab-local access journal below stores only sanitized activity metadata. It displays the code only after matching current server metadata and clears it on reset, replacement, exhaustion, confirmation, expiry or revocation. Vault keys, tokens and items remain memory-only. Copy is an explicit action that copies only six digits with accessible feedback. A phone puts the current code or pending decision first; QR/settings remain secondary disclosures, with trust information and the selected blue/white Slab/Condensed theme retained.

For a requested hosted fill with a paired receiver and a suspended access page, Grok Bot discovers fields and requests the fill before asking the owner to return. Account lookup requires a live source and is skipped while suspended. Only the request can trigger an enabled push. Grok Bot polls the same request and asks the owner to reopen the existing page if notifications are unavailable or the request expires. Pending status does not establish delivery or approval.

After completed binding the owner may explicitly enable notifications. No automatic permission prompt appears. A completed suspended connection with a current subscription may queue a pending metadata-only request, always requiring a decision even under an allowance, with the same three-pending/twenty-per-hour quotas and 180-second expiry. Allow requires active access and this copy's local unlock; Deny may end it while locked. Push carries an encrypted opaque intent with generic lock-screen text, never a session URL, code, site, reason, account or vault data. Clicking rechecks browser admission, revision, request state and expiry, then opens/focuses the pending row; it never approves or unlocks. Reset/revocation removes room subscriptions and intents and fences stale registration. The owner selected one-time notification enablement per browser profile or installed Home Screen app: later verified bindings reuse already-granted permission and an existing browser subscription only when its application-server public key matches the current sender key, never prompting or creating a subscription automatically. A mismatched, missing or unreadable key withdraws the stale room mapping and requires explicit Enable to replace the subscription; failed replacement stays visibly disabled and retryable. Device Disable records a non-secret local opt-out before removing the current-room mapping and unsubscribing globally; failed cleanup has explicit retry feedback and cannot silently re-enable on reload. Browser and installed-app permission/storage are separate, not a physical hardware identity. Remembering notifications never restores vault access.

The Worker sender uses manual redirect handling and refuses redirects, preserving its recipient boundary on the deployed runtime. An actual Workers-runtime regression exercises encryption, request options, provider statuses and a redirect trap; a fetch mock alone does not qualify this boundary.

The PWA manifest starts at neutral `/pair/resume`. Admitted cookies can return the owner to the most recent live room; otherwise the page accepts an explicit current same-origin bootstrap/invitation link. Its service worker neither caches nor intercepts vault traffic and cannot preserve access. iPhone requires Home Screen installation and user permission. Safari 17.2 copies cookies during installation but not other local storage, so resume does not depend on copied IndexedDB ([WebKit](https://webkit.org/blog/14787/webkit-features-in-safari-17-2/)). Only validated Apple push and Google FCM endpoints are in the selected sender profile; Mozilla and Edge are not qualified.

Automated Chromium dispatch verifies the real service worker and native notification API in visible and background tabs using browser-granted permission and getNotifications, including revoked-permission refusal. Push arrival and click focus/open behavior remain synthetic; desktop operating-system presentation is not asserted. Real provider acceptance, physical-phone receipt and opening the pending decision remain separate unqualified checks until the owner grants device permission and completes E2E. This work does not qualify hosted protected filling, website passkeys, API-key unlock, self-hosted routing, persistent CLI availability or USB-key removal cutoff.

**Source-copy reconciliation:** The room distinguishes current-revision unlocked source sockets from passive admitted views. A locked copy leaving cannot suspend another live source; losing the last unlocked source suspends bound access even if a passive tab stays open. Status and request paths reconcile the same source state. An earlier active status is a snapshot, and a suspended refusal asks for local owner unlock before retrying. These are control-plane metadata rules and do not qualify confidential credential release.

**Owner-signed TOTP profile:** This profile accepts validated Base32 seeds or `otpauth://totp` URIs and generates current six- or eight-digit codes inside the enrolled receiver. Bare precomputed digits are refused because this profile carries no independently verifiable code-expiry metadata; legacy credential profiles retain their separate contract. Real Vaultwarden actor tests cover encrypted seed storage/sync, owner-side sealing, receiver-local generation and metadata-only MCP replies. Hosted Grok Bot activation remains unqualified.

**Notification cleanup and developer probes:** The public Worker forwards notification DELETE requests to the room, which retains browser admission, same-origin and current-revision checks. A stale enabled room mapping is removed on reconciliation when browser permission or its subscription is missing; explicit Disable completes both room and browser cleanup. The next settings load repairs stale mappings without a manual data migration.

A developer may use the current opaque connection handle to send one labelled, decision-only test request through the normal MCP endpoint. Notifications must already be enabled on an admitted page; normal quotas, subscription policy and expiry apply. The test never looks up, releases or fills credentials, and sends no VAPID private key from the developer machine. Request acceptance is reported separately from provider acceptance, device receipt and notification opening.

## Trusted-browser Docker qualification

The hosted trusted-browser receiver SHALL discover visible script-owned inputs without a native `<form>`, including separate Google-style username and password steps. Autocomplete role hints SHALL recognize token lists such as `username webauthn`. Form-less fields share an opaque group only within their document or open shadow root; each step requires current discovery. A selected input acquiring a native form owner or changing roots SHALL invalidate input. On an eligible native login form, the receiver may recognize an email identifier from an exact email and current-password pair. It SHALL recheck the same visible partner through input. Native forms require an explicit same-origin HTTPS POST except for the narrowly defined script-driven steps and two owner-approved username steps below. This profile trusts destination scripts and does not attest their submission destination or successful sign-in.

On trusted hosted Chrome, only the reviewed top-level `/login` pages on `https://app.terraform.io` and `https://login.newrelic.com` may offer a username on explicit GET. Require the exact same-origin action (`/session/tf_standalone_check` and `/login` respectively), the reviewed account and submit button, and no other controls, base URL, target or overrides. Revalidate throughout input. Require an exact saved HTTPS origin at discovery and sealing. Since approval precedes field selection, every username-only request on these origins requires fresh owner consent even with a fill allowance. Warn that site scripts can read the field and continuing may put the identifier in URLs, history and server logs. Bind the decision to one signed operation. Never submit, change the method or fill passwords or one-time codes on these forms. Show the restriction separately in preview and the directory.

For ClickUp, the trusted hosted receiver may offer the reviewed unnamed email and password pair only on the top-level `https://app.clickup.com/login` document. The single literal asset base `https://app-cdn.clickup.com/` must never be the form destination. Require an absent method and action, a form that resolves to the current document, the two identified controls, password toggle and Log In button, and no competing controls or overrides. Revalidate the page, base, controls, roles and native navigation guard throughout input. Install the guard before writing and never submit. Match Bitwarden logins to the exact HTTPS application origin. Every username, password or paired request there requires fresh owner consent bound to the signed delivery, even with an active allowance. Explain script access and distinguish owner-only selection from verified sign-in.

On the top HTTPS document, the hosted receiver may offer a labelled username and optional current password on a form that omits its method and destination. In the standard case every control must be unnamed and internal. Only a clear account step or a corroborated sign-in pair qualifies. Reject competing purposes, additional inputs, external associations, image submitters, submission overrides and base destinations. Check the original controls and effective policy again during preparation and throughout input. Keep owner approval and allowance checks unchanged. Page scripts can read or alter inputs, and the receiver does not submit the form. This exception does not apply to the protected native receiver.

A separate hosted username-only case permits exactly one unnamed text input with an unambiguous email label and username autocomplete, two internal named text areas hidden with `display:none` and one unnamed external “Continue with email” button explicitly linked to the unique form. All other method, destination, origin, control and approval restrictions still apply. Bind the button and text areas and revalidate their identities, associations, names and visibility throughout input. Never fill either text area, click the button or offer a password. The website can copy entered data into other controls. This exception is limited to the trusted hosted profile.

On trusted hosted Chrome, a named account step may qualify when a top-level HTTPS form outside a dialog omits method and destination, has explicit login evidence, and has no competing credential roles, external controls or submission overrides. Discovery, preparation and declined requests leave the page unchanged. After authorization and focus checks, the receiver SHALL disable native navigation on that form before writing any value. Set and verify the non-navigating dialog method, keep the page's JavaScript submit event and form data available on the intact form and never initiate submission. Revalidate the bound controls, roles and method throughout input. Restore the original missing method on a failed preflight before any possible input. After possible input keep the guard and suppress native fallback entries if the form method or submitter changes. No change to owner approval, hosted allowance scope, protected native delivery or teaching is authorized. This relies on trusted site scripts and can affect pages that inspect or replace their form method.

Beyond the reviewed layouts, the same guard SHALL also cover ordinary script-driven sign-ins on trusted hosted Chrome. A top-level form outside a dialog qualifies by structure when it has neither a method nor an action attribute and no destination, base, submission override, image submitter or external or `form`-associated control. It may hold at most 16 controls with unique names that do not shadow form properties. It needs exactly one text or email account with the username role and at most one current password. Any other text box, a second password, a new-password purpose or registration wording on the form, its labels or its buttons keeps the form withheld. Hidden inputs, checkboxes, a single submit button and unnamed buttons are allowed, but the receiver binds every control and covers all of them with the guard. Button text is not required. A password kept unrendered for a later step is guarded but never selected. A literal fragment action still needs one of the reviewed layouts below.

For forms without a base URL, the guarded named account rule also permits a literal `action="#"` with no method on two narrowly identified layouts. One requires a single email identifier with a username hint and a Continue button. The other requires a matching, required email and password pair with explicit labels, the nonstandard `none` autocomplete token and a Log In button. A fragment alone cannot establish eligibility. All other destination restrictions and pre-input approval checks remain in force.

On trusted hosted Chrome, the same native navigation guard SHALL apply to reviewed developer sign-in layouts. Require consistent login evidence and a matching set of controls. Only two reviewed layouts can retain an existing literal `method="dialog"` outside a dialog. Only the reviewed identifier and two paired layouts can use a single same-origin base of `/` or `./`. Bind the resolved base and the submit button throughout input. Explicit GET, cross-origin bases, external controls and submission overrides remain ineligible under this guard. A field's own label (linked or wrapping, or anything inside it) can cover the centre, any other element over the centre still blocks, and only the centre point must lie inside the viewport. Verify focus before writing. Never advance the sign-in flow.

On the reviewed Ubuntu One layout, the hosted receiver SHALL match Bitwarden manual autofill for the existing-account email and password pair. Require a top-level HTTPS POST, the original Log In button, the separate same-origin password recovery action and the complete reviewed control layout. Bind both destinations and all controls throughout input. Before the first write, guard native submission so only the original Log In button can submit the filled form to the login destination. Autofill never activates a button. Other overrides remain refused. This does not change protected native delivery or prevent trusted site scripts from reading the page.

On Apple Account the hosted receiver SHALL support the visible “Email or Phone Number” username step in a single direct frame from `https://idmsa.apple.com` under `https://account.apple.com`. It SHALL follow the unique rendered label explicitly referenced by the required account input and exclude the inactive password. Discovery and local highlighting require a visible, unobstructed field and panel. The owner sees both origins before approval. Release requires a saved Bitwarden URI match for each and binds only the username to the selected child document. The receiver SHALL check both documents and their geometry again before input. This exception grants no submission, teaching or generic cross-origin access.

On supported staged sign-ins, the hosted receiver SHALL select only the visible identifier when a password control is empty and hidden by the page. A changed step requires fresh discovery. Where autocomplete is absent, combined or disabled, require corroborating login labels, input attributes and a matching action. A visible current password must qualify independently as part of the same pair. Never select a tenant identifier, use a checkbox as a credential field or activate a sign-in choice. An unassociated Next button can corroborate an identifier step only while unique and unchanged.

In the staging profile, an agent SHALL be able to recover a missing username without opening the extension. With an already paired browser, a live unlocked source and Ask every time, the agent can point to an eligible account identifier on the current HTTPS sign-in page. The owner reviews the highlight on the access page. Approval permits one new login attempt on the unchanged document. The agent SHALL rediscover the fields and obtain separate credential approval before the extension can fill. Only the agent submits the form. Confirm success through authenticated application state. No persistent site rule is created.

During agent-led recovery, the access page SHALL offer an unchecked choice to share the username field pattern for future recognition work. The exact owner decision and revalidation of the live field are both required. The receiver SHALL send only fixed categories over its private channel to the MCP backend. Store each distinct pattern for up to 30 days. Exclude site identifiers, account or session references, coordinates, page text, raw attributes, credential values and screenshots. Decline or a stale target SHALL contribute nothing. A storage outage SHALL leave the approved retry available. Collection creates no site rule, training job, automatic fill allowance or evidence of successful sign-in.

The installed receiver SHALL let the owner preview recognized fields in the current HTTPS main document without pairing. The action popup lists field roles and reasons for blocked fields. For up to 15 seconds, outline unobstructed recognized fields and distinguish selectable and blocked controls in words. Ignore page and agent requests. The preview SHALL grant no input authority, make no submission and store or send no example. Covered and accessibility-hidden controls receive no outline. Clear the preview when the owner dismisses it, the target moves or the page changes.

The staging receiver SHALL offer optional local teaching for unfamiliar fields. After the owner enables one suggestion for the active HTTPS document, the paired MCP client may propose one username, password or TOTP role at a viewport point. Require a live unlocked source, a visible matching control and a popup review within 30 seconds. Only an explicit save after revalidation may retain a bounded example locally. Never retain the origin, coordinates, selectors, text or values. Do not send examples back to the client or server. Saving a local example cannot grant input, change recognition rules or qualify a website.

The receiver SHALL distinguish recognition from permission to fill. Discovery can return unavailable role names for rendered controls on refused non-POST forms, on otherwise eligible POST forms with unsupported submitter overrides and for otherwise eligible controls covered by an overlay or within an accessibility-hidden region of the top document. These controls receive no field handles. An explicitly accessibility-hidden input or a helper with no usable content area SHALL receive no role. Only stationary identity or two-dimensional translation transforms in the top document can qualify for input. The receiver SHALL bind their visible bounds and repeat the hit test before and after each input effect. Explicit POST targets `_top` and `_parent` are eligible only in the top document where they resolve to that same document. Named windows and popups remain refused. The receiver SHALL check role compatibility and field capacity before input. A numeric keyboard alone is insufficient to identify TOTP. Role recognition SHALL follow the Bitwarden browser extension: a text, email or telephone field is a username when its name, identifier, autocomplete value, placeholder or label carries account or email wording, or when it directly precedes the form's password; any masked field is a password unless its autocomplete is `new-password`, its wording marks account creation or confirmation, or it is named as a one-time code, captcha, hint or forgotten-password helper; and a field named for a verification, authenticator or one-time code (or a bare `code` or `pin` on a page with no password) is a code. Card security codes, password confirmation controls and fields that mix competing purposes SHALL remain ineligible. Role checks SHALL be repeated after focus. A one-time-code hint cannot identify the delivery channel. The receiver SHALL reject code candidates whose identifiers or associated English labels indicate recovery, backup, coupon, promotional or discount codes. Callers must still confirm the site requests an authenticator code. A WebAuthn autocomplete marker indicates only that the site advertises conditional UI. The owner handles passkeys. The shipping receiver must neither intercept nor sign website assertions.

When a reviewed bot check replaces the sign-in page, discovery SHALL return the fixed marker `human_check` with no field handles, including for the check’s own text box. The agent SHALL ask the owner to complete the check in the hosted browser and then discover again. It never solves, clicks or reloads the check. A page with a usable or blocked login field never carries the marker, even if it also contains a verification widget. The marker grants no authority, contains no page text and can miss an unfamiliar check. If the site still refuses after the owner acts, the agent stops.

Field detection SHALL be tested on saved sign-in forms from real websites. The forms run at their original addresses in Chrome with the network cut off, on every pull request that changes code. A person labels every text input, including decoys that must stay without a role. Saved forms contain no values, scripts, images or visit identifiers. A pass describes the page on the day it was read, not the live website. Discovery SHALL support pages with up to 255 open shadow roots while the total number of scanned elements stays bounded.

The hosted receiver MAY recognize complete framework login names and telephone fields with account wording. It SHALL refuse contradictory login and code identifiers. Search forms, and newsletter or mailing-list fields and forms (by the field, its sibling controls, or the form's name, class or action), SHALL not qualify for credentials. A masked field with a payment-card autocomplete purpose is never a password. Their controls SHALL be scoped by actual form ownership. A generic code field follows the same Bitwarden-style wording rules as the main role paragraph: a named verification, authenticator or one-time code qualifies, while a bare `code` or `pin` qualifies only on a page with no password field. A label supplied by reference must resolve to a single element in the same document or shadow root. Descriptions alone cannot grant an authenticator role.

The hosted receiver MAY identify an otherwise unclassified text control named `account` or `identity` using an explicit username label. A placeholder or description alone SHALL NOT grant that role. The receiver SHALL recheck the label after focus. For controlled text fields it SHALL dispatch a synthetic text input event for each approved write without including a second copy of the value in event data. The event cannot establish that the application accepted the input or signed in.

An explicitly labelled authenticator group MAY represent one TOTP selection. The receiver SHALL bind the exact order of six or eight empty, visible, one-character numeric text or telephone boxes within one group, require a one-time-code hint on the first, and refuse conflicting delivery methods. The approved code length must match the group. Recheck all controls, focus, authorization and expiry before every digit. Any failure after possible input SHALL preserve uncertainty without automatic replay. The group exposes one opaque handle and one role. No partial code, length or label is sent to MCP.

A release review SHALL exercise the local hosted journey without Grok Bot, including independent approval on successive pages, denial without input, disconnect during approval, ambiguous account recovery and repeated fills during an explicit allowance. A local OpenID Connect qualification SHALL check the anonymous and authenticated application states across a separate provider challenge. Report versioned template examples, public identity-provider observations and verified sign-ins separately. Public package instructions SHALL distinguish the extension descriptor, local synthetic ZIP and separate staging receiver. A reserved example endpoint requires explicit configuration. A release draft requires a matching, existing tag at the assembled revision.

The owner trusts the agent to operate its browser; our tools must return only status and field roles, never credential values. An explicitly selected ordinary-browser receiver is qualified locally using a real encrypted Vaultwarden item, separate owner and agent Chrome containers, recipient-encrypted delivery, opaque field handles and receiver-local TOTP. The target HTTPS verifier must accept the submitted credentials; observing input alone is insufficient. Exact MCP retries insert once, and source disconnect prevents a new release. Initial targeting supports same-origin nested frames and open shadow roots; unsupported cross-origin or opaque targets refuse.

This qualification scripts owner decisions through private test facades and uses an explicit local MCP principal. It does not activate the hosted extension, qualify Grok authentication, or claim that privileged browser tools cannot inspect filled fields. The existing protected-host profile remains separate. See the [trusted-browser qualification decision](adr/0041-trusted-agent-browser-docker-qualification.md).

## Owner-approved connection design

The install and access pages use the owner-selected **The connection** direction: a cobalt blue connection illustration, white working cards, the existing self-hosted typography and the supplied two-eye Grok Bot artwork. The combined GBB identity uses the owner-selected **Orb in Shield** mark: navy (#0F2140), blue (#2563FF), and white. Website/access-page mastheads, browser and Home Screen icons, and the hosted receiver use its blue rounded-square app treatment, with native 16/32/48/128-pixel extension icons. Individual Grok Bot artwork and vault symbols continue to identify the two parties in connection diagrams and activity. Page colors remain blue/light; existing videos are unchanged. Display branding spells **Grok Bot** as two words. The illustration explains the owner-device vault and agent-browser roles; it does not imply official Bitwarden affiliation or protection from the trusted agent browser. Existing setup instructions, safety explanations and the yellow Buy me a fika support button remain available.

On mobile, pending fill decisions precede the connected-vault controls and device invitation. Allow fill and Deny remain prominent and keyboard accessible; connected controls stay centered. Visual changes preserve real login, confirmation, source-local unlock, shared status, expiry and per-fill consent behavior. Desktop/mobile screenshots and geometry checks cover the actual rendered pages, while bounded prompt scrolling and full-text copying retain their regression coverage. Static concept previews are design evidence only, not vault or transport qualification.

## Hosted fill allowances and account choices

Hosted setup asks a personal Grok Bot to test one connection-specific app monitor before the first fill. It must support the custom tool and an interval of at most 60 seconds. A background helper may instead wait for a specific operation and report to its parent. Neither observer can approve, supply field handles, deliver input or renew authority. The parent must still check the original live operation. If the platform cannot monitor or return a helper result, keep polling during the active turn. No idle wake-up is guaranteed.

During an active turn Grok Bot polls the same fill automatically without asking for webhook setup or a chat reply. Calls wait up to three seconds by default for approval and two seconds with selection. Polling cannot wake an idle bot. Only on explicit owner request does the agent register a routine UUID through MCP. The owner can verify a destination privately on the unlocked source page without operator provisioning. A test event carries no operation data. The destination and sender key live only in relay memory for the active source and receiver. Loss of that state requires setup again. The relay can wake the routine when a fill becomes ready or the receiver confirms input. A wake-up carries only the event name and operation UUID. Grok Bot rechecks its outstanding operation and never treats the event as permission or proof of sign-in. Polling remains available when the routine is disabled, delayed or unavailable. A bounded wait can return the receiver receipt in the same tool call.

The access page shows page connectivity, Bitwarden unlock and Grok Bot browser pairing separately. The pairing notice stays visually separate from Disconnect. Grok Bot checks the Chrome toolbar popup before requesting the code. Opening the receiver as a tab shows toolbar instructions and no invitation form. Receiver loss removes the hosted access claim and explains how to recover on the same page with a fresh code.

Access settings must show the confirmed approval mode, original duration, remaining time and stop action together, even when the owner’s clock differs from the room clock.

The owner-approved [hosted consent refinement](adr/0045-hosted-fill-allowances-and-account-discovery.md) lets the current unlocked source authorize repeated fills for 10 minutes, one hour, one day, or until disconnect. Expiry, Stop allowing and disconnect end the allowance; lock or suspension invalidates current source authority and pauses fills. A fresh unlock may resume an unexpired policy without extending its original expiry. Requests remain read-only activity while automatic, with informational push notifications rather than approval questions. Already inserted values and existing website sessions are not revoked by Stop.

Grok Bot can discover the count of eligible accounts for one website, their temporary opaque handles and available field roles. Generic Account labels or explicit owner-entered non-secret aliases distinguish choices; raw usernames, item names/IDs and secrets remain local. Handles expire within three minutes and are scoped to the website and current source. Ambiguous automatic requests return needs_account instead of selecting the first item. The selected login must itself contain every requested field, including TOTP.

Extension downloads include numeric version and short commit in their filename. The popup displays the installed build; the setup prompt identifies the exact download and tells Grok Bot how to reload an updated unpacked extension. Stable URLs remain compatibility aliases.

The README, the staging install page and its setup prompt SHALL each link directly to the receiver's [Chrome Web Store page](https://chromewebstore.google.com/detail/grok-bot-bitwarden-receiv/nnladafkbldkdndnelahofmgkdcldipd) and to the downloadable ZIP. They SHALL say that the extension belongs in Grok Bot's browser, not the owner's. The prompt SHALL prefer the store, explain that the store version can be older, and never install both. Every release tag SHALL deliver a newer receiver version to the store for Google's review, without a stored key and without replacing a version already in review ([decision](adr/0053-chrome-web-store-delivery-from-release-tags.md)).

On 2026-12-06 the owner reported successful real Docker Hub authentication through Grok Bot using username, password and TOTP. This is owner-reported manual evidence, distinct from automated disposable Vaultwarden/Chrome fixtures and from physical phone push or security-audit evidence.

## Landing accessibility and production assets

The top navigation offers a GitHub icon button for the public repository on desktop and phones, so a visitor can review the source before connecting anything. Shared links show a large preview card in the page's own style, with a short summary that chat apps display whole. The approved landing design keeps small hero labels at a contrast ratio of at least 4.5:1 and gives the wordmark link an accessible name matching its visible Grok Bot / Bitwarden label. A same-origin favicon is explicitly declared and also served at /favicon.ico, including implicit browser requests. The browser receives a small copy handler and loads the carousel module when the demos enter view. React renders HTML at build time and no hydration runtime or development diagnostics ship.

Release evidence includes clean-profile desktop and mobile Lighthouse runs against the public landing page, separate from credential-flow and physical-phone qualification. Browser extensions and retained user storage must not contaminate these reports. Scores and throttling conditions are recorded rather than inferred from a desktop viewport or one user's extension-enabled run.

## Landing performance and access-page refinements

The owner-selected target is 100 in all four Lighthouse categories across three consecutive fresh-profile runs for each desktop and mobile, preserving the existing Lighthouse 13.5.0 settings and mobile throttling. Fonts are preloaded with matching CORS mode; the landing displays a small full-square WebP derivative while retaining the original artwork and font bytes. Build-time HTML is the only prompt/source authority; browser copy controls read it directly, with visible clipboard-refusal feedback. [Measured rendering choice](adr/0046-static-landing-with-small-browser-enhancements.md).

The access page groups device controls in the right column: QR invitation first, Stay informed directly below. On phones the same secondary group follows the primary controls. Access settings open when a new local Bitwarden connection is established, while a later manual collapse survives repeated status updates. Masked account names retain two starting and two ending characters for names longer than four characters; shorter names use nonoverlapping, more restrictive fragments. Masked labels stay within the existing 80-character room limit and never restore hidden characters from previously masked labels.

The fixed English install page may use smaller pinned font derivatives at its existing CSS weights, while retaining original licensed assets and source/output provenance. Access-page typography remains unchanged. Critical landing fonts have a 90 KB total byte budget and must preserve the reviewed desktop/mobile appearance.

The unpacked hosted receiver must be recognizable in Chrome with the approved Grok Bot artwork and canonical Grok Bot Bitwarden Receiver name across extension manager, toolbar and popup. Its branded PNG is included in artifact integrity receipts without adding permissions. Normal unpaired/disconnected worker idling is supported; connected transport uses its existing 20-second heartbeat, and worker loss requires fresh pairing instead of persisting secret keys.

The receiver popup must keep equal left and right insets for its heading and cards, including when Chrome constrains its content area to 320 pixels. Content must wrap within the available width rather than overflow a minimum body width.

## Self-hosted companion access-page origin

An operator may run the Track 2 companion Worker on their own Cloudflare account, on workers.dev, a custom domain or a local development tunnel, and complete the full pairing journey there. Pairing links, the pairing-link and handoff QR codes and the redirect to the secret page address name the deployment's own public origin, so the owner always lands where the session exists. The access page's same-origin socket and notification-settings checks accept only that origin.

The optional `PUBLIC_ORIGIN` Worker variable pins the origin. It must be a bare `https://` origin, or plain `http://` on loopback for local development, without user info, path, query or fragment. An invalid value fails closed: no pairing link, access page or operator test notification is served, and the doctor, run with the same value exported, names the variable, rather than links pointing at a wrong host. Unset, the origin is the host the request reached on Cloudflare, always named over `https://` except on loopback; client-supplied headers never choose it. The hosted deployment at `gbb.salir.one` needs no setting and behaves as before. Self-hosting the companion is distinct from self-hosted Bitwarden or Vaultwarden servers, which the access page still does not support. The [companion README](../packages/mcp-plugin/README.md#public-access-page-origin) describes the rules and the [connection guide](guides/grokbot-connection-guide.md#local-developer-connection) the tunnel setup.

## Owner-downloadable tab-local access history

The access page SHALL offer **Download access log (.jsonl)** before and after Bitwarden Disconnect. The owner-approved tab-local journal retains the latest 1,000 observations in sessionStorage for that page in that tab, across refresh and account reset. It does not retain vault authority or change disconnect, source-lifetime or approval behavior. An expired page SHALL expose the same read-only export without opening a WebSocket or touching the vault. Other paired page addresses have separate histories; joined tabs/devices do not receive a shared audit archive.

The JSONL SHALL begin with versioned export metadata, an observations-only/gaps-possible statement, persistence status and the number of dropped events. Subsequent lines contain ordered, UTC-timestamped connection, request/decision, allowance, hosted fill and disconnect observations. Only destination origins, requested/filled role names and fixed outcome/approval enums are allowed. Free-form reasons, account emails/titles/aliases, vault item IDs, credential values, private page links, enrollment keys and encrypted deliveries SHALL be excluded. Public request identifiers used internally for deduplication become export-local numeric references. Approval is separate from reported input; neither proves submission or sign-in. Interrupted in-flight fills SHALL be marked outcome unconfirmed, not retrospectively cancelled.

Corrupt or oversized retained data SHALL be discarded with an explicit history-unavailable observation. Storage refusal/quota failure SHALL preserve the current in-memory export and show that refresh retention is unavailable, without blocking Disconnect. Repeated snapshots SHALL not duplicate unchanged observations. Downloading SHALL neither clear history nor make a server request. This is a bounded record observed by one tab, not a complete or tamper-evident audit. See the [JSONL format and evidence limits](architecture/access-log.md).

## GBB-owned tutorial production

Maintainers can reconstruct both GBB tutorial setups from this repository: approved narration and source scenarios, isolated development tooling, reusable source assets and the selected original Salir instrumental. Local review is the default; generated media and model/provider caches remain under ignored `.output/tutorials/`. The setup imports no sibling Salir checkout and neither copies secrets nor modifies existing uploads. Premium narration and publishing require explicit opt-in. Publication additionally requires owner approval of the exact media hash and observed channel, processing, English captions, playlist membership and public status. See [production instructions](tutorials/README.md) and [repository ownership rationale](adr/0052-gbb-owned-tutorial-production.md).


## Receiver compatibility and distributable artifacts

An authorized field fill tolerates cosmetic class/style changes caused by focus or input handlers. The receiver still checks visibility, geometry, occlusion, form ownership, destination and current authorization before and after each effect. Hidden/replaced fields refuse; any possible input followed by a failed safety check remains uncertain and cannot be replayed automatically. Browser invitations use the same lowercase token grammar as the companion, and the extension popup opens its configured companion origin.

Public extension packages use Chrome-compatible numeric versions and retain the complete release label in `version_name`. The public MCP package is `@salir/grokbot-bitwarden-mcp`. Receiver and companion release ZIPs carry `LICENSE`, `NOTICE` and third-party notices; npm tarballs preserve project attribution. Release provenance identifies each compiled architecture's upstream Bun digest. These packaging repairs do not qualify the synthetic receiver ZIP for protected production fill or close native activation gates.

After CI passes on a same-repository pull request, reviewers can install the public MCP, extension and CLI packages from commit-specific pkg.pr.new links. These previews retain the repository version and leave npm staging and approval unchanged.

## Release-readiness documentation and evidence boundaries

Public setup/status documentation SHALL identify the source release candidate and distinguish the default decision-only MCP companion, the explicitly enabled staging trusted-browser fill profile, and the protected native profile whose activation gates remain open. Staging input places selected fields in a trusted receiver/destination browser; neither a successful fill nor a local test establishes protection from that host or successful website authentication.

The connection guide SHALL describe implemented per-room Secure, HttpOnly, SameSite=Lax `__Host-` cookie admission: a long-lived page URL alone cannot admit another browser, current one-time invitations last thirty seconds, and unfinished setup has a fixed ten-minute deadline. Documentation SHALL keep browser admission, vault unlock, owner approval, field input, submission and sign-in distinct.

Release-readiness reports and operator checklists SHALL separate inspected source, local tests/dry-runs, owner-reported outcomes and verified deployed/account evidence. A scoped follow-up SHALL disclose its reviewed source, coverage limits and unverified gates without presenting itself as a comprehensive independent audit. Missing original redistribution grants for bundled skills or artwork SHALL remain publication blockers for affected content until permission is recorded or that content is excluded/replaced; passing the application dependency-license gate does not settle those rights. See the [scoped baseline](reviews/security-audit/release-readiness-2026-12-09.md) and [attribution inventory](architecture/licensing-and-attribution.md).

## Hosted receiver updates and website sessions

The staging trusted-browser profile lets the Vault Owner see the connected receiver version, opt a dedicated agent browser into 24-hour cleanup and withdraw website access from the access page. The card reports the saved cleanup policy separately from receiver connectivity. If the receiver goes offline, the card explains how to verify the setting and recover without repeating the action automatically. A managed fill schedules cleanup before input. Further activity cannot extend the deadline. The owner can separately register a single sign-on application open in the active tab. The owner can clean one site, clean all managed sites and stop allowances, or order cleanup and disconnect immediately. Grok Bot may request early cleanup only within the managed scope.

The receiver closes affected tabs and deletes local site data. Chrome also removes cookies across the registrable domain, which can sign other accounts out. Copies of session tokens outside this profile may remain valid. A powered-off browser cannot delete data until it runs again. The owner sees pending or failed status until the receiver confirms local deletion. An emergency disconnect may leave the final result unconfirmed.

Chrome handles signed updates for store installations. The development ZIP displays the installed version and compares the build against the staging receipt. It requires verified manual replacement. A reload ends pairing and retains local cleanup obligations. [Distribution and upgrade qualification](../sites/gbb/README.md) remain separate from staging and production activation.

Before installation, a visitor can read the [receiver privacy policy](receiver-privacy.md) from the install page without pairing or running scripts. It explains credential handling, trusted browser access, optional data sharing, the limits of cleanup and how to request deletion.

## Mobile access page v2

The Vault Owner can see the page connection, browser pairing status when available, current approval mode, remaining allowance and recent activity on a phone. Keep a pending decision or automatic fill above history. Keep Stop allowing and Disconnect directly accessible during an active allowance. An invitation shortcut opens the short-lived QR and link before unlock. Permissions, activity history and secondary controls open in separate sheets.

Show only observed outcomes. Approval does not establish input and field input does not establish submission or sign-in. Retain origin, account choice, warnings, explicit approval and existing allowance boundaries. The [mobile rollout switch](reference/feature-flags/pairing-page-v2.md) defaults off.

## Website and account approval on staging

When [website approvals](reference/feature-flags/hosted-site-approvals.md) are enabled, a Vault Owner can approve the displayed fields for one account on one exact website until disconnect. A multi-step sign-in or a return visit during the connection should need only one decision. Offer **Only this fill** and **Deny** alongside **Allow until disconnect**. Show active permissions and let the owner stop one or all.

<!-- ===== docs/spec/04-requirements.md ===== -->

# 4. Requirements

**Primary source-mode scope:** [BSA-01..12](#45-primary-browser-session-and-local-cli-access) define browser-session temporary access as default and local CLI persistent availability as optional. They refine earlier onboarding assumptions while preserving receiver isolation and fresh per-release approval. The current metadata-only MCP profile remains unchanged; a future opaque access-coordination profile needs separate qualification.

Phase column: M = MVP, P2, P3. Priority: all MUST unless noted.

Decision status: **DRAFT v4 — proposed requirements, not stakeholder approval or evidence of implementation.** New EARS statements use SHALL; existing MUST statements have the same normative intent within this draft. Evidence: protocol/client behavior is tier B ([G-02/G-04](spec/11-gap-analysis-and-research.md)); new control mechanisms and operational defaults are tier C proposals. Production activation remains gated by [the resolution record](spec/12-requirements-resolution.md) and [the extension capability profile](spec/13-extension-autofill-profile.md). The Extension Credential Receiver owns Agent Access decryption, transient credential memory and actual fill; the host Fill Controller retains the `packages/fill-executor` name but handles only opaque operations and metadata. The legacy plaintext `FillBackend` interface is removed; section 13.7 records the bounded local implementation without claiming production activation or form input.

## 4.1 Functional requirements (FR)

| ID | Requirement | Phase |
|----|-------------|-------|
| FR-1 | The system MUST add provider `bitwarden` alongside `onepassword` behind feature flag `credential_provider_bitwarden` (per user + global kill switch). | M |
| FR-2 | `GetCredentialProviderStatus` MUST report all providers' state and a single routing recommendation; MUST NOT include secrets, item titles, sites, keys, tokens, or fingerprints. Must complete without a network round-trip to the UserClient (uses cached heartbeat). | M |
| FR-3 | The default connection journey SHALL open the secure browser access page, explain permitted access and receiver-side transient plaintext, and complete the two-sided owner/account confirmation in BSA-01/02. Local CLI startup is an explicit persistent-mode option. Native Connect-card/secure-token ingress remains an adapter qualification requirement, not a mandatory default user step. No secret is collected through chat or an MCP argument. | M |
| FR-4 | Where the qualified source/receiver adapter uses Agent Access pairing, it MUST use PSK-token mode by default and manage token delivery through reviewed secure ingress without manual copying in the primary journey. Rendezvous-code mode with mandatory display/compare of the 6-hex handshake fingerprint remains P2. Product account/source confirmation is distinct from this transport handshake. | M / P2 |
| FR-5 | After receiver capability validation, authenticated user/connection transport-epoch binding, originating operation-subcontext authorization and successful handshake, the agent MUST be resumed automatically (same as 1Password) and connection state MUST become `connected`; handshake alone does not close production activation gates. The single user-owned connection serves independent authenticated conversation/agent/browser subcontexts only under the reviewed multiplexing/isolation profile; keys/transport are not duplicated per bot. | M |
| FR-6 | `SetBitwardenPreference{declined}` MUST persist per user; `declined:true` suppresses Connect offers; a successful connect MUST clear it. When the authenticated owner selects a preferred provider in Settings, the Settings service SHALL atomically store exactly one per-user `preferred_provider` (`onepassword`, `bitwarden`, or null); an agent tool cannot change this preference. | M |
| FR-7 | `RequestBitwardenLogins` MUST accept 1..5 logins, return immediately with pending `entry_id`s, and issue one Agent Access `credential-request` per login (max 5 concurrent). When an individual grant changes state, the Tool Service SHALL enqueue its metadata notification without waiting for other grants in the batch; FR-25 defines delivery and restart behavior. | M |
| FR-8 | Each login request MUST be bound to the exact https host in `website`; the receiver sends `{"domain": <host>}` by default, `{"search": <keywords joined>}` for keyword disambiguation, and `{"id": <credentialId>}` only for a previously approved item whose raw ID remains in its live same-context receiver grant (`repick:false`). Every new credential release requires fresh approval; raw IDs never reach the controller. | M |
| FR-9 | After source-side vault access and approved encrypted release, destination credentials MUST be decrypted and held only in the Extension Credential Receiver's transient memory, keyed by opaque `entry_id` and receiver epoch, under an absolute TTL (default 300 s, max 900 s). The receiver MUST discard them on use-complete, expiry, disconnect or teardown; the controller stores metadata only. BSA-03 defines the owner-side source memory, and BSA-05/06 further bound usable authority by its live lease. A privately chained, clean acknowledged username stage may retain the same released item for the next password stage of one origin-bound login workflow under the original TTL, never extend the deadline or authorize another release. | M |
| FR-10 | `FillCredential` MUST require `site` and dispatch an opaque target-bound receiver operation to fill the active login form and submit when requested, return only the canonical bounded output including `submitted:boolean`, and never return field values. Canonical modes are `login` (default), `totp_only`, and `fill_new_password`; TOTP and password creation remain P2 and unavailable in the local login slice. Host raw password typing is not the baseline or an automatic fallback. | M (TOTP/create P2) |
| FR-11 | Before each input and submit, the receiver MUST validate grant expiry, receiver epoch, real Chrome tab/document/frame identity and exact grant origin (scheme+host+port); only https and top-frame/same-origin-frame forms are permitted. Invalid origin returns `HOST_MISMATCH` / `INSECURE_ORIGIN` before input; a replaced document is fenced rather than filled. | M |
| FR-12 | `repick:true` on a login MUST discard only the caller-owned grant for that website in the same conversation and issue a new request so the user can choose a different item; SEC-16 applies before invalidating anything. | M |
| FR-13 | Settings > Connect apps > Bitwarden MUST show label, state, last seen/used, paired since, audit (FR-20) and Disconnect. Disconnect MUST fence new work first and destroy identity keys, PSK, Noise state and receiver grants within 5 s. Unverified cleanup SHALL retain the fence, report cleanup pending and alert instead of erasure success; retain only minimal encrypted recovery material needed to finish revocation. | M |
| FR-14 | If the UserClient reports the session is invalid/forbidden or N=3 consecutive requests fail authentication, the connection MUST move to `revoked` and status MUST say reconnect required. | M |
| FR-15 | When Bitwarden is not usable (not connected, offline, locked, denied, timeout, not found), tools MUST return a stable error `code` and `next_action` so the agent falls back per the `sign-in` skill (Secure Form). | M |
| FR-16 | Sign-up with generated password MUST create the login **in Bitwarden** through `RequestBitwardenSaveLogin`: receiver-local generation and reviewed receiver-only Secure Form ingress for `username_ref`, UserClient approval, then receiver fill. Requires D-3. If unavailable return `FEATURE_UNAVAILABLE` and use `Vault save kind:"login"`. | P2 |
| FR-17 | TOTP: when a granted credential includes `totp`, `FillCredential mode:"totp_only"` MUST classify and handle: (1) `otpauth://totp/...` URI (compute RFC 6238 with URI params), (2) `steam://...` URI (Steam Guard or `TOTP_UNAVAILABLE`), (3) 6–8 digit numeric string (fill directly), (4) bare Base32 secret (`^[A-Z2-7]+=*$`, len >= 16; compute RFC 6238 SHA-1/6-digit/30 s). Unrecognized values MUST fail closed with `TOTP_UNAVAILABLE` (G-03). | P2 |
| FR-18 | Multiple connections per user (e.g. personal + org bot vault), each with a label; requests MAY pass `connection_id`; if omitted and >1 connected, return `CONNECTION_AMBIGUOUS` listing labels (not secrets). | P2 |
| FR-19 | Connection scope (P3): optional `allowed_agent_ids` and `allowed_domains` filters enforced by Grok Bot before sending a request (defence in depth; real scoping is the user's approval). | P3 |
| FR-20 | Audit log: every connect, disconnect, request, approve/deny, fill attempt, revocation MUST be recorded with timestamp, agent id, conversation id, website host, entry_id, outcome, error code. No secrets, no usernames, no item titles. Visible to the user; retained 90 days. | M |
| FR-21 | Unattended routines: a routine MAY call `RequestBitwardenLogins`; if no human approves within the timeout it returns `APPROVAL_TIMEOUT`; routines MUST NOT receive implicit grants from earlier runs. | M |
| FR-22 | Self-hosted/EU: the relay URL MUST be a configurable per-connection field (`relay_url`, default = Grok Bot-operated or Bitwarden-operated relay), and no Bitwarden server URL is needed by Grok Bot [A-4]. | M |
| FR-23 | Provider abstraction: introduce interface `CredentialProvider` {status, connect, requestLogins, fill, saveLogin?, disconnect} implemented by 1Password (wrapping existing code, no behaviour change) and Bitwarden. | M |
| FR-24 | `FillCredential` dispatch by `entry_id` prefix: `bwg_` -> Bitwarden; existing 1Password ids unchanged. | M |
| FR-25 | When a grant state changes, the Tool Service SHALL persist its metadata notification with the state change and deliver it to the originating conversation with a stable event identifier and monotonic grant revision. If delivery repeats or is delayed, then the receiving runtime SHALL deduplicate the event and apply only the current revision; a delayed grant announcement SHALL reflect expiry/revocation rather than claiming a usable grant. | M |
| FR-26 | When the authoritative receiver transport or connection Fill Controller restarts, the Provider service SHALL fence its old transport epoch and all subcontexts, reconcile affected pending/granted metadata to terminal unavailable states, abandon old protocol request IDs and notify originating conversations without re-requesting. Loss of only one isolated operation subcontext/browser SHALL fence only its work without invalidating another live subcontext or transferring transport ownership. Unresolved submission intent becomes consumed/`SUBMISSION_UNKNOWN`; no credential payload is reconstructed from persistent storage. | M |
| FR-27 | If a user denies a website request in a task, then the Tool Service SHALL reject another request for that origin in the same task unless trusted direct user input explicitly authorizes retry; page text and agent-authored reasons SHALL NOT supply that authorization. | M |
| FR-28 | Metadata-only item discovery (`SearchBitwardenItems`, `ADR-014`): when the user explicitly opts in per connection (`allow_item_name_discovery: true`, default `false`) and the paired UserClient supports the managed `credential-discover` extension, the agent MAY query Bitwarden for matching login item display names and registrable hosts. Each result SHALL return only `{ item_ref: "bwi_<ULID>", name, hosts[] }` (max 10 results, `<= 30` queries/hour/connection). The agent MAY pass `item_ref` into `RequestBitwardenLogins` to target a specific login for a web page, which still requires fresh explicit human approval (`SEC-2`) before any secret is released. On stock Protocol v0 (`aac listen` v0.11.0), `SearchBitwardenItems` SHALL return `FEATURE_UNAVAILABLE`. | P2 |

## 4.2 Non-functional requirements (NFR)

| ID | Requirement | Target |
|----|-------------|--------|
| NFR-1 Latency | Time from UserClient approval to credential present in receiver and correlated opaque grant available to controller | p95 <= 2 s |
| NFR-2 Latency | `FillCredential` call to result (page ready) | p95 <= 4 s; hard timeout 15 s |
| NFR-3 Latency | `GetCredentialProviderStatus` | p95 <= 300 ms (cached) |
| NFR-4 Approval timeout | Per login, default 180 s, configurable 30..600 s by system config (not agent). Fill Controller and receiver MUST enforce it independently of SDK timeouts (upstream #161, G-04); worker suspension cannot extend the absolute deadline. |  |
| NFR-5 Availability | WebSocket keepalive every 45 s (< relay `CLIENT_INACTIVITY_TIMEOUT` 120 s [V]); auto-reconnect with exponential backoff 1..60 s. Note (G-01): Protocol v0 has no E2E ping/pong and stock `ap-relay` silently drops messages to offline peers; peer-online detection (`user_client_online`) requires SpaceXSI relay presence extension (the provisional query-based managed profile in section 7.8), else `user_client_online: null` and `degraded` reflects relay health only. |  |
| NFR-6 Rate limits | Max 5 logins/request; max 3 pending requests per connection; max 20 `credential-request`s per connection per hour; max 60 `FillCredential`/hour per user. Bitwarden Cloud limits are unpublished (`HTTP 429`, no headers [V, A-10]); SpaceXSI's self-hosted relay MUST enforce per-IP connection, per-fingerprint message rate, and `MAX_NOISE_MESSAGE_SIZE` (65,535 B decoded opaque payload, with a separate bounded JSON envelope) limits (G-14). |  |
| NFR-7 Scale | 10k connections per region; one WebSocket per connection; controller horizontally shardable by connection_id; include receiver startup and managed-browser concurrency in measurement |  |
| NFR-8 Failure modes | Every failure path ends in a stable error code from `06-tool-contracts.md`; no unhandled exceptions leak text containing secrets |  |
| NFR-9 Observability | Metrics: connections by state, requests by outcome, approval latency, fill outcomes, error codes, heartbeat misses. Logs structured with allow-listed fields only |  |
| NFR-10 Compatibility | Target: Free Bitwarden accounts; EU cloud; self-hosted; Windows/macOS/Linux x86_64 UserClient (Linux ARM64 requires building `aac` from source per upstream #165, G-04). These are transport/account targets, not certification of stock `aac` for SEC-2. Stock `aac` ambiguity and cached-session lock failures can both yield `CREDENTIAL_NOT_FOUND` (G-02); do not infer a distinguishable cause or unlock prompt. No paid plan requirement imposed by Grok Bot [A-9]. | Production compatibility requires SEC-2 validation; TOTP remains P2. |
| NFR-11 Versioning | Pin Agent Access protocol version `v0`; handshake and message-type allow-list; unknown message types dropped and counted |  |
| NFR-12 Data residency | Connection data stored in the user's Grok Bot region; relay URL region selectable (FR-22) |  |
| NFR-13 Accessibility/i18n | Cards localized to user language like 1Password cards; goal/reason strings written by the agent in the user's language |  |
| NFR-14 Backward compatibility | No change in behaviour for 1Password or Vault flows; schema changes additive |  |

## 4.3 Security requirements (SEC)

| ID | Requirement |
|----|-------------|
| SEC-1 | No credential secret material (username, password, TOTP value/seed, notes, custom fields, raw Bitwarden `credentialId`, URI paths/queries, or pairing/session keys) appears in any tool result, chat card, memory, transcript, log, metric, trace, crash dump, or analytics event visible to or retrievable by the agent or model provider. *(Item display `name` and registrable `hosts[]` are permitted ONLY via opted-in `SearchBitwardenItems` under `SEC-20` / `ADR-014`.)* |
| SEC-2 | Each credential release requires a fresh explicit human approval in the Bitwarden UserClient, and the access page shows the owner every request one at a time by default. [ADR-033](adr/0033-owner-approval-modes-and-time-boxed-allowances.md) narrows this in one owner-approved case (2026-12-04): while an allowance the owner set on the qualified access page is active — exactly ten minutes, one hour, or one day, or until disconnect — that page MAY advance requests past the per-request prompt. The allowance only skips the prompt: it never creates or extends access, the release SHALL still pass the independently validated release boundary, an access refusal SHALL win over any allowance, and only the owner, on the access page, can change the mode; a login request can never set or extend an allowance. With no active allowance, the fresh per-release approval rule applies unchanged. Grok Bot MUST NOT auto-approve and MUST NOT cache credentials beyond FR-9 TTL. Protocol v0 permits UserClient policy decisions and provides no attestation of a fresh human action; stock `aac listen` includes timed auto-approval. If the selected UserClient profile cannot enforce and validate fresh approval, then the deployment gate SHALL keep real-vault native activation disabled; requests reaching that unsupported profile SHALL return `APPROVAL_POLICY_UNVERIFIED` with `next_action:use_secure_form`. Fake/sample-data testing may proceed. A reviewed, pinned UserClient profile with timed/standing approval disabled and negative tests is a candidate resolution, not an already available capability. The primary browser page is a proposed owner-side Bitwarden vault-client/approval surface requiring that same qualification; neither a connection confirmation nor an unqualified page button satisfies this gate. |
| SEC-3 | The Fill Controller/Broker and restricted receiver run in trust domains inaccessible to agent Shell/file tools (memory, env, files, browser profile, `/proc`, `ptrace`). Browser CDP/extension control MUST NOT be reachable from the agent's network namespace or filesystem (A-1, G-09). T-SEC-05/05b verify this; UI suppression alone is insufficient. |
| SEC-4 | Long-term identity seed, PSK and persisted Noise state are encrypted with KMS-managed keys per connection and never returned to agent APIs. Production receiver-only key bootstrap, endpoint pinning, owner/context-bound envelopes and external unwrap authority require the separate 13.3 gate; mutable Cloudflare metadata alone grants no unwrap authority. Pairing token remains write-only secure ingress, not a model or ordinary controller argument. |
| SEC-5 | Any user-entered pairing token/PSK is accepted only through the qualified secure field; primary source setup manages transport material through separately reviewed source/receiver-only ingress without exposing it to the user or model; if the agent or user sends a token in chat, the system MUST redact it from the transcript and reject the token (treat as burned, ask to generate a new one). Detection patterns (G-07): PSK token `\b[0-9a-fA-F]{64}_[0-9a-fA-F]{64}\b` (129 chars), Rendezvous code `\b[A-Z0-9]{3}-[A-Z0-9]{3}-[A-Z0-9]{3}\b` (when connect card active), and `BW_SESSION` 88-char Base64 heuristic. |
| SEC-6 | Exact HTTPS origin binding, top-frame/same-origin-frame forms and no cross-origin iframe fill apply; `data:`/`file:`/`about:` and IP-literal hosts are forbidden. When fill starts, the controller SHALL bind its opaque operation to receiver session/epoch, real Chrome tab ID, document generation, frame and grant origin. If navigation, focus, form destination or target invalidates that binding, then the receiver SHALL stop before further input/submit without inserting into the replacement target. |
| SEC-7 | The credential returned by the UserClient MUST have its `uri`/`domain` checked against the requested origin using eTLD+1 registrable-domain comparison; if both `uri` and `domain` are absent or mismatched => discard, `HOST_MISMATCH` (G-08). (Note G-02: `aac` v0.11.0 `bitwarden.rs` returns only `uris[0]`, so multi-URI items with different registrable domains are unsupported until upstream returns the matched URI.) |
| SEC-8 | Fill/cleanup are receiver-internal operations, never host password-typing commands or a DOM accessor exposed to the agent. Before input, the Browser Broker SHALL establish observation exclusion and screenshot/DOM/accessibility/event masking until cleanup is verified. The receiver SHALL clear inserted values before agent control resumes, including success, `submit:false`, failure and timeout; unknown cleanup withholds inspection and teardown requires browser quarantine/discard. G-10 destination username echoes remain an exception; Grok Bot-generated outputs still exclude username. |
| SEC-9 | Controller/backend and controller/receiver messages are authenticated and encrypted in transit. Approved plaintext SHALL remain inside the receiver/browser fill boundary and SHALL NOT enter the host controller, backend, relay, model or controller CDP arguments. Commands/receipts are opaque metadata; artifact/channel identity and session binding follow 13.3. |
| SEC-10 | Disconnect/revoke fences the receiver epoch, zeroizes receiver grants and deletes keys; late responses for old sessions are dropped. Remote cleanup failure cannot reactivate fenced metadata, and restored records require independent revocation/epoch checks before work. |
| SEC-11 | When the configured denial threshold is reached, the Provider service SHALL pause new requests on that connection, notify the owner once, and return `RATE_LIMITED` with `next_action:retry_after` and remaining `retry_after_s`; existing grants keep their original TTL. Proposed test/default policy: 5 distinct `APPROVAL_DENIED` decisions in a sliding 600 s window cause a 600 s pause, tracked by orthogonal `paused_until` metadata. Retransmitted decisions and other errors do not increment the count. When the pause expires or the authenticated owner resumes in Settings, the Provider service SHALL clear the pause and denial count and audit the action; neither the agent nor automatic retry can resume it. This tier C default needs security-owner approval before activation. |
| SEC-12 | Before emitting metadata, the receiver SHALL reject output containing a held credential value or canary secret; values SHALL NOT reach a controller/backend filter. Controller and Tool Service SHALL independently enforce metadata-only allow-lists with fixed validation error text. |
| SEC-13 | Prompt-injection resilience: content from web pages MUST NOT be able to cause `RequestBitwardenLogins` for a different site than the page the agent is on; the tool MUST verify `website` host equals the active tab host (or a host the agent has navigated to in this task) — otherwise `HOST_MISMATCH`. |
| SEC-14 | All purpose/goal/reason strings shown to the user are rendered as plain text (no markup/links) and length-limited. |
| SEC-15 | Dependency security: Agent Access SDK pinned by commit/hash, reviewed, built reproducibly; report vulnerabilities per SECURITY.md [V]. |
| SEC-16 | Tool Service, Fill Controller and receiver SHALL authorize connections/grants from authenticated runtime context before use. Grants additionally require originating conversation, agent, browser and current receiver epoch; connections require owning user. Failure returns `GRANT_GONE` or `NOT_CONNECTED` without foreign state/labels/audit metadata; IDs alone grant no access. |
| SEC-17 | While fill executes, the controller SHALL allow one operation per grant and browser target; contention returns `FILL_IN_PROGRESS` before input, consumption or submission. Before dispatch, the controller SHALL commit unique operation intent; receiver replay SHALL return a recorded bounded outcome or unavailable result without repeated input/submit. The Broker SHALL serialize agent input/navigation and stop further input on disconnect, expiry or conversation end. |
| SEC-18 | Before password input, the receiver SHALL require visible enabled computed `type="password"`; ambiguous, text/search, textarea and cross-origin targets yield `UNSUPPORTED_PAGE`. Cross-origin form actions return `HOST_MISMATCH`, non-HTTPS actions `INSECURE_ORIGIN`, and GET credential submission `UNSUPPORTED_PAGE`, all before insertion. |
| SEC-19 | If submission may have occurred but its outcome is unknown, then the controller SHALL consume the grant and return `SUBMISSION_UNKNOWN` (`retryable:false`, `next_action:ask_user`) without repeated submission. Submission intent SHALL precede submit. Pre-input rejection preserves a valid grant under its original TTL; unknown cleanup withholds inspection even without submission. |
| SEC-20 | Metadata discovery guardrails (`ADR-014`): `SearchBitwardenItems` SHALL be disabled by default (`allow_item_name_discovery: false` per connection) and MUST NOT support wildcard/empty full-vault enumeration (`query` minLength 2, max 10 items per response, `<= 30` queries/hour/connection). Returned metadata SHALL contain ONLY an ephemeral opaque `item_ref` (`bwi_<ULID>`, TTL `<= 300 s`, bound to `(user, conversation, agent, connection)` and the live receiver epoch), display `name` (truncated `<= 120` chars, plain text), and registrable `hosts[]` (eTLD+1 / hostname only, no paths/queries/userinfo). Raw item mappings remain in the receiver; usernames, passwords, TOTP, notes, custom fields and raw Bitwarden `credentialId` SHALL NEVER reach the controller or leave the receiver in discovery responses. Passing `item_ref` to `RequestBitwardenLogins` SHALL NEVER bypass `SEC-2` human approval or `SEC-6`/`SEC-7` origin checks. |

## 4.4 Grok Bot companion integration requirements

Status: **PROPOSED implementation baseline**, authorized for specification/planning only. Existing native approval and secret-placement requirements remain mandatory. Reference repository observations are tier B static evidence; our selected integration design is tier C until implemented and tested. These clauses do not attest a deployed service, installed connector or production approval. See [the design](architecture/grok-companion-integration.md) and [source review](analysis/grok-integration-reference-review.md).

| ID | EARS requirement | Verification |
| --- | --- | --- |
| GCI-01 | When a plugin candidate is assembled, the Plugin Packager SHALL bind its manifest, MCP configuration and skill to reviewed versions and reject embedded credentials or unreviewed update targets. | AC-25.1 / T-GCI-01 |
| GCI-02 | When the hosted companion receives a protected request, the Companion Resource Server SHALL validate its configured issuer, intended resource/audience, expiry and operation scope before reading account metadata and again after awaited reads before publishing a protected result. | AC-25.2 / T-GCI-02 |
| GCI-03 | When an authenticated companion request identifies a resource, the Companion Service SHALL enforce ownership derived from the verified principal rather than caller-supplied identity fields or an opaque reference alone. | AC-25.3 / T-GCI-03 |
| GCI-04 | Where the local developer adapter is enabled, the Local Adapter SHALL accept only its explicit loopback endpoint, private transport capability, validated Host/Origin policy and fixed metadata operation allowlist. | AC-25.4 / T-GCI-04 |
| GCI-05 | When the public metadata-only Companion Service receives a native login-request, fill, save, target-selection or management operation, the Companion Service SHALL refuse it regardless of companion authentication or native-context claims. | AC-25.5 / T-GCI-05 |
| GCI-06 | When integration data crosses a model-facing or controller/backend boundary, the Integration Adapter SHALL reconstruct only its approved metadata shape and refuse secret-bearing or unknown fields with a fixed failure. | AC-25.6 / T-GCI-06 |
| GCI-07 | If fresh correlated human approval in Bitwarden cannot be independently enforced and validated, then the Native Provider SHALL refuse credential release with the existing approval-policy gate. | AC-25.7 / T-GCI-07 |
| GCI-08 | If qualified secure pairing ingress is unavailable, then the Companion Service SHALL refuse pairing/session material and provide non-secret setup guidance without accepting it through MCP, chat or a URL. | AC-25.8 / T-GCI-08 |
| GCI-09 | When a metadata operation is retried or cancelled, the Companion Service SHALL preserve its owner/context/intent/revision binding without reissuing a credential request or replaying a possible effect. | AC-25.9 / T-GCI-09 |
| GCI-10 | When the companion renders progress, the Companion UI SHALL distinguish transport acceptance, notification delivery, Bitwarden approval, fill submission, website authentication and unknown outcomes using the evidence for each. | AC-25.10 / T-GCI-10 |
| GCI-11 | Where an optional notification adapter is enabled, the Notification Adapter SHALL restrict each delivery to the server-bound owner/destination/event/revision and existing absolute operation deadline. | AC-25.11 / T-GCI-11 |
| GCI-12 | If observations or cleanup are unsafe after possible credential input, then the Browser Broker SHALL preserve withholding/quarantine and independent possible-submission evidence across companion failures, retry, cancellation and restart. | AC-25.12 / T-GCI-12 |
| GCI-13 | When a connector or skill update is proposed, the Release Verifier SHALL check its pinned integrity and declared compatibility profile before installation without executing fetched instructions as authority. | AC-25.13 / T-GCI-13 |
| GCI-14 | Before an integration capability is advertised as supported, the Qualification Harness SHALL retain source-bound real-client evidence for its installation, authentication and scoped behavior, with native and publication gates recorded separately. | AC-25.14 / T-GCI-14 |

Access/refresh tokens and bridge/webhook bearer credentials are infrastructure authentication material, never tool arguments, chat content, URL query tokens or ordinary diagnostics. Protocol-required authorization codes are limited to the exact registered OAuth callback/token exchange with state/PKCE; they never become model content or a pairing ingress. They belong in private client settings or authenticated runtime ingress, with encrypted operator storage as applicable. They are distinct from Bitwarden pairing/PSK/session keys, which retain their stricter receiver/UserClient ownership. Authentication authorizes only reviewed companion metadata operations; it creates no standing approval, implicit grant, new receiver permission or native activation.

## 4.5 Primary browser-session and local CLI access

Status: owner-selected product journey; proposed implementation/qualification. The [primary access design](architecture/browser-session-access.md) governs onboarding and source availability. These additions refine CLI-first setup, not the hard secret/approval boundaries. Existing public companion schemas and runtime remain unchanged. The separate access-coordination MCP profile requires its own versioned contracts before activation; GCI-05 continues to forbid native commands in the metadata-only profile.

| ID | Proposed EARS requirement | Acceptance / verification |
| --- | --- | --- |
| BSA-01 | When an owner connects Bitwarden for temporary use, the Application SHALL default to its hosted browser access page without requiring local installation, a CLI/container or manual pairing-token copying. | AC-26.1 / T-BSA-01 |
| BSA-02 | Before access becomes active, the Access Service SHALL bind confirmations by the authenticated Grok Bot principal and Vault Owner source to the same fresh challenge, owner, connection, source generation, intended receiver and permitted scope; a missing, stale or substituted confirmation SHALL be refused. | AC-26.2 / T-BSA-02 |
| BSA-03 | While temporary access is enabled, the Owner Page SHALL keep vault-unlocking material and source-side plaintext only in transient page-owned memory and SHALL release only an individually approved item encrypted to the qualified receiver; page-independent vault/source agents, persisted unlocking keys and independently usable cloud vault custody SHALL be absent. The metadata-only notification service worker SHALL NOT unlock or keep source access active. | AC-26.3 / T-BSA-03 |
| BSA-04 | When MCP or source-session operations execute, the Access Service SHALL derive ownership and allowed scope from verified server/source evidence, enforce strict bounded schemas and return only approved metadata/opaque outcomes; model arguments, cookies from another owner, caller labels and handles alone SHALL grant no authority. | AC-26.4 / T-BSA-04 |
| BSA-05 | Before dispatch, publication, credential input or submit, the Access Service and receiver SHALL validate the current source-signed generation/lease and operation binding, rechecking after awaited work. Abrupt loss SHALL leave no usable authority beyond five seconds after the last accepted source proof or any earlier original grant/permit deadline. | AC-26.5 / T-BSA-05 |
| BSA-06 | When Disconnect or source closure is observed, the Access Service SHALL fence new work immediately, revoke the source generation and cancel pending unused work; receiver cleanup without proof SHALL remain pending/quarantined. An already released item SHALL not outlive the minimum of source lease, original grant expiry and operation permit. | AC-26.6 / T-BSA-06 |
| BSA-07 | If the page reloads, is restored from browser history, reconnects or a source process restarts, then the Access Service SHALL require fresh explicit source authority and SHALL reject old messages, grants and approvals without automatically re-requesting a credential. | AC-26.7 / T-BSA-07 |
| BSA-08 | When connection access is confirmed or either source mode is selected, the source SHALL continue to require independently validated fresh human approval for each credential release; an open page, allowed-site selection, prior approval or persistent CLI SHALL not substitute. The single exception is [ADR-033](adr/0033-owner-approval-modes-and-time-boxed-allowances.md): while an allowance the owner set on the access page is active (exactly ten minutes, one hour, or one day, or until disconnect), the page SHALL skip the per-request owner prompt, and under [ADR-050](adr/0050-persistent-local-cli-access-source.md) the authoritative CLI SHALL do the same for an allowance the owner set in its terminal (CLI-08); the release SHALL still pass the independently validated release boundary, the allowance SHALL NOT create or extend access, and an access refusal SHALL win over any allowance. | AC-26.8 / T-BSA-08 |
| BSA-09 | When the separately qualified access-coordination MCP profile receives a scoped login intent, it SHALL authorize delivery only to an independently enrolled receiver and trusted native operation context; missing platform/context/approval evidence SHALL return unavailable without returning credentials or exposing native management, Shell, clipboard or private CDP/Broker operations. | AC-26.9 / T-BSA-09 |
| BSA-10 | Where the owner explicitly selects persistent availability, the local CLI SHALL use the same source-session scope, approval, lease and revocation rules; switching modes or source tabs SHALL fence the old source before a newly confirmed source becomes authoritative. [CLI-01..13](#423-persistent-local-cli-access-source) refine the handoff, modes and reconnect window. | AC-26.10, AC-27.1..13 / T-BSA-10 |
| BSA-11 | While access status is shown, the Application SHALL distinguish connector installation, active/suspended source, pending approval, release, input/submission and separately verified sign-in; closure SHALL not be described as website logout, retraction of submitted work or verified heap erasure. Normal protected post-login task continuation SHALL remain required. | AC-26.11 / T-BSA-11 |
| BSA-12 | Before an access mode is advertised as supported, the qualification SHALL bind supported browser/host/version, Bitwarden server/auth/KDF profile, license-approved dependencies and measured lifecycle/resource bounds to the exact artifact; unsupported profiles SHALL fail closed without weaker KDFs or a cloud-unlocking fallback. | AC-26.12 / T-BSA-12 |

The five-second BSA-05 ceiling is a provisional design bound reused from the existing short-permit profile, not measured browser compatibility or a production SLA. Register heartbeat cadence and all byte/rate/deadline limits before runtime activation; [CLI-10](#423-persistent-local-cli-access-source) registers the heartbeat cadence as 1500 ms for both sources; the page adopts it with the server-side source lease change. A browser page acting as a Bitwarden UserClient remains an unqualified new approval surface; this does not assert an official Bitwarden consent API. The fresh-human gate is amended only by the owner-approved allowance exception of [ADR-033](adr/0033-owner-approval-modes-and-time-boxed-allowances.md) and section 4.11, which applies only while an allowance is active; a browser page acting as a Bitwarden UserClient remains an unqualified approval surface for the approval itself. The owner-approved modes exist so far only as the pure decision module in `packages/common/src/approval-policy.ts`; no page wiring, release-path wiring, feature flag or configuration is enabled here.

## 4.6 User-side unlock boundary

The owner webpage is the default source checked by the access decision. The local CLI becomes the long-term source only after the owner explicitly selects it; that selection fences the webpage first, and exactly one source stays authoritative. A retained record, an MCP token, or a reconnect does not hold a usable master password, vault key, released password, or TOTP seed, and cannot by itself start a Bitwarden release. A release proceeds only while a current user-side unlock proof is present. Hardware key, Google authentication, and Bitwarden Authenticator are reserved proof kinds at this same boundary. The product names them and refuses a live provider call; it does not implement those providers, protocols, SDKs, or checks. This boundary does not replace [BSA-01..12](#45-primary-browser-session-and-local-cli-access).

| ID | EARS requirement | Verification |
| --- | --- | --- |
| UL-01 | When a release is requested from a retained record, MCP token, or reconnect without a current user-side unlock proof, the Access Decision SHALL refuse it and SHALL NOT return a master password, vault key, released password, or TOTP seed. | AC-28.1 / T-UL-01 |
| UL-02 | While the owner webpage is the authoritative source, an observed page close, vault lock, or unlock-proof withdrawal SHALL fence new releases immediately. | AC-28.2 / T-UL-02 |
| UL-03 | When the webpage disappears without a close, lock, or withdrawal event, authority SHALL remain usable through five seconds after the last accepted proof and SHALL expire on the next millisecond. | AC-28.3 / T-UL-03 |
| UL-04 | When a website login is already submitted, the Access Decision SHALL leave it submitted and SHALL NOT start another release for that login. | AC-28.4 / T-UL-04 |
| UL-05 | When the owner explicitly selects the local CLI, the Access Decision SHALL fence the webpage before the CLI is authoritative. Closing the webpage afterward SHALL NOT withdraw that CLI. The CLI SHALL still refuse a release without its own current unlock proof, and exactly one source SHALL be authoritative. | AC-28.5 / T-UL-05 |
| UL-06 | When a release requires or presents a hardware-key, Google-authentication, or Bitwarden Authenticator proof, the Access Decision SHALL refuse it without calling that provider. | AC-28.6 / T-UL-06 |

UL-03 is enforced by the server for the access page since 2026-12-07. The accepted proof is a heartbeat poll, or the unlock report itself, from a copy whose Bitwarden is unlocked for the current account revision; the server records when it arrives. A page sends one every 1500 ms, so three fit in the five-second lease and one late poll does not suspend it. The tick comes from a dedicated same-origin worker that only ticks, because browsers throttle timers of hidden tabs; without a worker the page falls back to its own timer and a hidden tab may then read as suspended. Request creation (including automatic approval under an allowance), the owner's Approve, and the trusted staging browser's fill readiness and signed delivery each call the shared access decision at that moment; nothing depends on an alarm. A stale lease is treated exactly like a suspended connection: no approval or automatic approval goes through, a new request is refused or, where a suspended connection may already queue one (hosted requests, or a connection with notifications on), waits as pending, and status reads suspended. It is not written to storage, so the next heartbeat restores access. This is server-observed liveness, not the source-signed, receiver-checked lease that [BSA-05](#45-primary-browser-session-and-local-cli-access) still requires.

## 4.7 Public npm packages and staging Workers

The first public registry publication is three packages: `@salir/grokbot-bitwarden-mcp`, `@salir/grokbot-bitwarden-extension`, and `@salir/grokbot-bitwarden-cli`. GitHub Actions on a GitHub-hosted runner smoke-tests those tarballs and stages them on npm with OpenID Connect from `.github/workflows/npm-release.yml`; a maintainer approves each staged version with 2FA. A maintainer authorizes that repository and workflow filename for each package name, with the environment left empty. The existing `@salir/grokbot-bitwarden` companion packer remains available and is not a substitute for those three names. Staging publication is the pair `grokbot-bitwarden-ap-relay-staging` and `grokbot-bitwarden-mcp-plugin-staging`, from `bun run deploy:staging` on a maintainer machine and from `deploy.yml` on `main` after successful push CI, automatically or on a maintainer’s request to redeploy the current commit. Presence audience and controllers stay empty, MCP OAuth stays unset, and the Tail Worker stays detached. Production Workers are not that target. Draft `0.1.0-rc.N` proposals and `credential_provider_bitwarden` stay on their existing gates.

| ID | EARS requirement | Verification |
| --- | --- | --- |
| NPM-01 | When the companion package is built, its manifest SHALL name `@salir/grokbot-bitwarden`, omit `private`, use public registry access, and record `git+https://github.com/salir-se/grokbot-bitwarden.git`. The requested version SHALL match the repository manifest. | AC-29.1 / T-NPM-01 |
| NPM-02 | When the staged tree contains a secret directory, a native controller binary, a private key, or a stored npm token assignment, the pack SHALL refuse publication. | AC-29.2 / T-NPM-02 |
| NPM-03 | When the packed tarball is smoke-tested, the Track 2 plugin contract SHALL pass on that tarball before any registry publication. | AC-29.3 / T-NPM-03 |
| NPM-04 | When the npm workflow runs, it SHALL verify the tagged source, accept only a stable `vX.Y.Z` or a candidate `vX.Y.Z-rc.N` tag, and stage the mcp, extension, and cli tarballs with `npm stage publish` and `id-token: write` on `ubuntu-24.04` after the smoke step, under dist-tag `next` for a candidate and `latest` for a stable version. It SHALL NOT publish directly. Provenance SHALL be requested when the run is on the tag. The workflow SHALL read no stored npm token. | AC-29.4 / T-NPM-04 |
| NPM-05 | When staging Workers are published, the command SHALL deploy only `grokbot-bitwarden-ap-relay-staging` and `grokbot-bitwarden-mcp-plugin-staging`, leave presence audience and controllers empty, and attach no Tail Worker. | AC-29.5 |
| NPM-06 | When Release · 0 Create tag creates a release tag, it SHALL start the npm workflow at that tag. | AC-29.6 / T-NPM-04 |

## 4.8 Public install page

The public install page is `https://gbb.salir.one`. Bun renders it with React. The page copies a Grok Bot connector whose server URL is `https://gbb.salir.one/mcp`, and copies `bunx @salir/grokbot-bitwarden-cli` so Bun installs that package and runs it on the owner's machine. It does not read a Bitwarden vault, enable native autofill, or present the persistent local CLI as available.

| ID | EARS requirement | Verification |
| --- | --- | --- |
| WEB-01 | When the install page is built, the HTML SHALL name `https://gbb.salir.one/` as the canonical URL and SHALL include a description, an Open Graph title, HowTo data, and FAQ data. | AC-30.1 |
| WEB-02 | When a visitor copies the Grok Bot block, the block SHALL name the server URL `https://gbb.salir.one/mcp` and SHALL state that the connector does not read a Bitwarden vault. | AC-30.2 |
| WEB-03 | When a visitor copies the CLI block, the block SHALL be the command `bunx @salir/grokbot-bitwarden-cli`. The page SHALL state that Bun installs that package and runs it, SHALL show expected stdout `grokbot-bitwarden-cli 0.1.0`, and SHALL state that the command does not unlock Bitwarden. | AC-30.3 |
| WEB-04 | When an answer engine reads `/llms.txt`, the file SHALL repeat the connector URL, the CLI command, and the statement that the companion does not read a Bitwarden vault. | AC-30.4 |
| WEB-05 | When the install page or an access page is shown, the HTML SHALL include a link labeled Buy me a fika whose address is `https://buymeacoffee.com/salir`. | AC-30.5 |

## 4.9 Pairing attempt page

`bitwarden_pairing_guide` issues one unguessable bootstrap link for three minutes. The owner opens it on a trusted device outside the browser Grok Bot controls. First claim admits that browser with a per-room cookie and starts a fixed ten-minute setup window. The page address stays private but is insufficient to admit another browser. Same-browser tabs and refreshes work with the cookie, even after all sockets close; a different browser needs the current thirty-second handoff invitation. An admitted browser can retry the claimed bootstrap link for five minutes. A separate 24-hour no-open-copy idle lifetime applies; neither it nor link retries extends unfinished setup. No link unlocks Bitwarden.

The earlier address-only anonymous control is refined by owner-selected browser admission and fixed deadlines, recorded in the [Proposed admission decision](adr/0039-browser-admission-and-pairing-deadlines.md) and [section 4.19](#419-browser-admission-and-fixed-pairing-deadlines). This remains separate from Bitwarden account identity and the unimplemented login-passkey mode. The handoff QR and its copy action carry the current short invitation, never the long-term address. Grok Bot does not repeat that address or browser-cookie material in chat.

| ID | EARS requirement | Verification |
| --- | --- | --- |
| PAIR-01 | When Grok Bot calls `bitwarden_pairing_guide`, the reply SHALL include a QR image URL, a page URL, a three-minute expiry, and instructions to display the QR first for a phone outside Grok Bot’s browser. Repeated image requests SHALL leave the invitation unclaimed. The agent SHALL NOT fetch or preview the page URL. | AC-31.1 |
| PAIR-02 | When the owner does not open that URL within three minutes, the URL SHALL be invalid and a new call SHALL be required. | AC-31.2 |
| PAIR-03 | When an admitted page is open, it SHALL store the private page address in IndexedDB, keep a WebSocket for each open tab, and display the current thirty-second handoff invitation. The page address SHALL NOT be listed on the install page or used alone to admit a different browser. | AC-31.3 |
| PAIR-04 | When the pairing reply or access page is shown, it SHALL explain that the address is private, browser admission is required, and a Bitwarden passkey is unavailable. | AC-31.4 |
| PAIR-05 | When a bootstrap link has been claimed, it SHALL return the already admitted browser to the same page for at most five minutes; it SHALL NOT admit a different browser through that retry, and it SHALL be invalid after the retry window. | AC-31.5 |
| PAIR-06 | When a page has had no open copy for 24 hours, its address SHALL be invalid and a new pairing link SHALL be required. | AC-31.6 |
| PAIR-07 | When an access page is loaded, it SHALL NOT be framable by another site, SHALL send no referrer, and SHALL load its script, styles, images and socket from its own origin only. | AC-31.7 |

## 4.10 Proposed passkey-controlled mode

Browser admission and a private page address are the current access-page controls; neither identifies the Bitwarden account. A later mode would require the owner's Bitwarden login passkey before the page can unlock the vault or approve a release. That mode is proposed in [ADR-032](adr/0032-anonymous-session-and-bitwarden-passkey-control.md) and is not implemented. Bitwarden's login passkey is the only candidate. A passkey saved inside the vault, a FIDO2 key used only for two-step login, and a passkey registered to this product's own site are different credentials.

The ceremony stays in the owner's browser, with Bitwarden. This service does not receive the passkey private key, the PRF output, the master password, the vault key, or a Bitwarden session token. A passkey login or vault unlock does not approve a credential release and does not mean the destination website is signed in. Until the mode is qualified, hardware-key, Google-authentication, and Bitwarden Authenticator proofs on a release stay refused under UL-06.

| ID | EARS requirement | Verification |
| --- | --- | --- |
| PK-01 | While passkey-controlled mode is not qualified, opening the access page SHALL require the private address and browser admission, but SHALL NOT require a Bitwarden account, passkey or master password merely to open. Vault unlock remains a separate action. | AC-32.1 |
| PK-02 | When passkey-controlled mode is qualified, the owner's browser SHALL complete Bitwarden's official login-passkey ceremony before that page can unlock the vault or approve a release. The service SHALL NOT receive the passkey private key, PRF output, master password, vault key, or session token. | AC-32.2 |
| PK-03 | When a Bitwarden passkey logs the owner in or unlocks the vault, that event SHALL NOT count as approval of a credential release, SHALL NOT count as the destination website being signed in, and SHALL NOT appear in chat, a tool result, or a page URL. | AC-32.3 |
| PK-04 | A passkey saved inside the Bitwarden vault, a FIDO2 credential used only as two-step login, and a WebAuthn credential registered to this product's site SHALL NOT satisfy passkey-controlled mode. | AC-32.4 |

## 4.11 Owner approval modes and allowances

Status: owner-approved policy ([ADR-033](adr/0033-owner-approval-modes-and-time-boxed-allowances.md), accepted 2026-12-04); the decision module exists in `packages/common/src/approval-policy.ts` and the page/release-path wiring is a separate change. The Vault Owner chooses one of three modes on the access page: **ask every time** (the default — every request is shown to the owner), **allow all for a while** (exactly ten minutes, one hour, or one day, covering every site), or **allow all until disconnect** (no timer; it ends when the owner presses Disconnect or turns it off). An allowance only skips the per-request owner prompt. It never creates or extends access: a release still requires the open, unlocked access page that the existing access decision judges, and an access refusal always wins over any allowance. When the owner has handed the source to the local CLI, the same three modes are chosen in the CLI's terminal instead, and the unlocked CLI takes the page's place in that rule ([persistent CLI decision](adr/0050-persistent-local-cli-access-source.md), CLI-08). Origin checks, grant TTLs, audit, and every other release-boundary rule are unchanged. This refines, and does not re-open, the PRD non-goal against unattended approval-free access.

| ID | EARS requirement | Verification |
| --- | --- | --- |
| AM-01 | While no allowance is active, the access page SHALL show every login request to the Vault Owner before any release, and the release SHALL still pass the independently validated release boundary. | AC-33.1 |
| AM-02 | When the Vault Owner grants a time-boxed allowance, the access page SHALL record an absolute expiry of exactly ten minutes, exactly one hour, or exactly one day from the grant moment; no other duration SHALL exist, and an until-disconnect allowance SHALL record no expiry. | AC-33.2 |
| AM-03 | While an allowance is active, the access page MAY advance a login request past the owner prompt; the release SHALL still pass the independently validated release boundary, and an access refusal SHALL win over the allowance. | AC-33.3 |
| AM-04 | When the access page reloads, it SHALL restore the stored mode with the allowance's original absolute expiry, SHALL NOT extend it, and SHALL drop an allowance already at or past its expiry; an until-disconnect allowance SHALL be restored and SHALL last until the owner turns it off or disconnects. | AC-33.4 |
| AM-05 | When several copies of the access page are open, their modes SHALL converge: the highest revision SHALL win, and equal revisions SHALL converge deterministically to the more restrictive state. | AC-33.5 |
| AM-06 | If a stored mode, decision time, or duration is corrupt, unknown, or unusable, then the access page SHALL fail closed to ask every time; and a login request SHALL never be able to change the mode or carry an allowance. | AC-33.6 |
| AM-07 | When the Vault Owner stops an allowance, presses Disconnect, or turns the mode off, the access page SHALL end every allowance immediately under a revision that stale page copies cannot override. | AC-33.7 |

An allowance is expired exactly when the current time reaches its recorded absolute expiry; one millisecond before, it still applies. A reload never extends an allowance. In the current browser-admitted control ([admission and deadline proposal](adr/0039-browser-admission-and-pairing-deadlines.md)), an admitted page can set an allowance; the exposure stays bounded because an allowance acts only through an open, unlocked page and Disconnect always ends everything, and the proposed passkey-controlled mode remains the intended stronger control. No feature flag, configuration, or production activation is introduced by this section.

## 4.12 Vault relay from the access page

Status: owner-approved deviation ([ADR-034](adr/0034-narrow-vault-relay-for-the-access-page.md), accepted 2026-12-04); implemented in `packages/mcp-plugin/src/vault-relay.ts` behind one routing block in the companion Worker. Bitwarden Cloud's CORS allow-list admits only Bitwarden's own origins, so the access page cannot call the cloud API from the browser; the Worker therefore relays exactly three allow-listed calls to exactly two regions. The relay forwards, and only forwards, the request body, `content-type`, `device-type`, and `authorization` on the api route, and it sets `bitwarden-client-name: grokbot-bitwarden`, `bitwarden-client-version: 0.1.0`, and `accept: application/json` itself; every other request header — cookies, `Origin`, `cf-*`, internal and unknown names — is dropped, as is every query string. Back to the page it passes the upstream status and body plus `content-type`, `cache-control: no-store`, and `x-content-type-options: nosniff`, and no other upstream header. The page host already receives the master password, so the relay adds no new holder of vault-unlocking material; the login hash (a bearer credential) and the vault session tokens do, however, transit our infrastructure on these calls. The relay never logs a request body or header, never stores anything, and never retries; the direct browser path for self-hosted instances and every approval and secret-exclusion boundary are unchanged.

| ID | EARS requirement | Verification |
| --- | --- | --- |
| VR-01 | When the access page calls `/vault/identity/<path>` or `/vault/api/<path>`, the Worker SHALL forward exactly identity `POST accounts/prelogin/password`, identity `POST connect/token`, and api `GET sync` to the region's identity and api hosts, and SHALL answer every other path or method with the Worker's usual 404 error shape before any upstream call. | AC-34.1 |
| VR-02 | When a relay request carries no `x-vault-region` header or one other than exactly `us` or `eu`, the Worker SHALL answer with a fixed 400 error code and SHALL NOT forward anything; `us` SHALL map to `identity.bitwarden.com`/`api.bitwarden.com` and `eu` to the `.eu` hosts, and no other host SHALL ever be contacted. | AC-34.2 |
| VR-03 | When a relay request is forwarded, the upstream SHALL receive only its body, `content-type`, `device-type`, and `authorization` (api route only) plus the relay-set `bitwarden-client-name: grokbot-bitwarden`, `bitwarden-client-version: 0.1.0`, and `accept: application/json`, and no cookie, `Origin`, `cf-*`, internal, or unknown header SHALL reach the upstream. | AC-34.3 |
| VR-04 | When a relay request body exceeds 64 KiB, the Worker SHALL answer 413 with a fixed error code before forwarding; when the GET sync route receives a request body, the Worker SHALL answer with a fixed 400 error code before forwarding. | AC-34.4 |
| VR-05 | When the upstream answers outside the 3xx range, the page SHALL receive the upstream status and body with `content-type`, `cache-control: no-store`, and `x-content-type-options: nosniff`, and no other upstream header, cookie, or identifier. | AC-34.5 |
| VR-06 | When the upstream cannot be reached or returns a 3xx response, the Worker SHALL answer 502 with a fixed JSON error code and no upstream detail, SHALL NOT retry, and SHALL answer every non-forwarded refusal with a fixed error code and nothing sent upstream. | AC-34.6 |
| VR-07 | While the relay serves callers, it SHALL limit `connect/token` to 10, `accounts/prelogin/password` to 30, and `sync` to 120 per caller address per minute — the address Cloudflare reports, with any client-supplied internal value replaced — answering further requests with 429 and `retry-after`; the limits are best-effort, held in memory per isolate, and never persisted. | AC-34.7 |
| VR-08 | The relay SHALL never log a request body or header value, SHALL never store anything, and SHALL stay unreachable from the MCP tool surface: no tool SHALL be able to invoke a relay route and no tool result SHALL name a relay route or its headers. | AC-34.8 |
| VR-09 | When `PAIRING_SESSIONS` is bound, the Worker SHALL refuse any `/vault/*` request lacking an admitted `__Host-gbb-browser-*` session cookie (`403 VAULT_SESSION_REQUIRED`), any cross-origin `Origin` or cross-site `Sec-Fetch-Site`, or any `POST` without a matching same-origin `Origin` (`403 VAULT_ORIGIN_FORBIDDEN`) before any upstream call; upstream requests SHALL use `redirect: "manual"` to prevent redirect following and enforce a bounded timeout. | AC-34.9 |

The relay exists only because a browser at `gbb.salir.one` is blocked at Bitwarden Cloud's CORS layer by code rather than configuration; if Bitwarden ever admits our origin, this section and the relay are retired in favor of the direct path. The per-isolate memory of the limits bounds a single caller under normal routing, not a coordinated flood; Cloudflare's edge protections remain the first line. The login hash and vault session tokens pass through our Worker in transit on the allow-listed identity and api calls; they are never logged, stored, or given to the model, and the master key never leaves the page, so vault decryption stays impossible for the relay and its operator.

## 4.13 Binding the Grok Bot connection and the vault

Status: owner-approved ceremony ([ADR-035](adr/0035-two-sided-binding-confirmation-code.md), accepted 2026-12-04); implemented in `packages/mcp-plugin` with room-level, MCP-endpoint and local-workerd tests. The page unlock it waits on is recorded in [section 4.14](#414-unlocking-bitwarden-on-the-access-page) and [ADR-036](adr/0036-unlocking-bitwarden-on-the-access-page.md). This section gives the two-sided confirmation of [BSA-02](#45-primary-browser-session-and-local-cli-access) its concrete mechanism on the access page. In plain language: before initial access becomes active, the page session must run a short ceremony — the owner unlocks Bitwarden on the page and connection verification starts automatically, the page then shows a fresh six-digit code for up to two minutes within the overall setup deadline, the owner reads that code to Grok Bot, and Grok Bot confirms it through `bitwarden_pairing_confirm`. The session binds only when both sides have confirmed the same code. If the code expires, the attempts run out, or the owner simply wants a different code, the owner presses Show a new code on the still-open, still-unlocked page and the ceremony continues with a fresh code — no reload, no second unlock. Every refused confirmation looks identical, so nothing can be learned by trying. This ceremony binds the connection; it never approves a credential release, and the fresh per-release approval rule (narrowed only by the owner-approved allowance modes of section 4.11) is unchanged.

The session states are `opened` (the page as served), `unlocked` (the page reported Bitwarden unlocked in this browser), `awaiting_confirmation` (explicit local unlock started verification; a fresh code exists), `active` (Grok Bot confirmed the code), `suspended` (the bound session without current source unlock), and `revoked` (permanent disconnect or setup expiry). When the last open copy of the page closes, `unlocked` and `awaiting_confirmation` fall back to `opened` with the account label cleared and local vault keys dropped, while an existing pending challenge retains its original identity, expiry and attempt count; `active` becomes `suspended`. Only a fresh unlock report restores source access. Confirmation while the source is `opened` completes the binding as `suspended`, never as active access. The [mobile continuity decision](adr/0040-mobile-confirmation-and-opt-in-web-push.md) narrowly refines the earlier pending-code invalidation rule; the code still expires after 120 seconds and five wrong attempts remain the limit.

| ID | EARS requirement | Verification |
| --- | --- | --- |
| BIND-01 | When a pairing link is claimed, the session SHALL receive an opaque connection handle (`c.` plus twenty-two lowercase letters or digits) that is different from, and not derivable from, the page address; the guide reply SHALL include it exactly once as `connection`, the handle SHALL never appear on the page, and a page address SHALL never appear in a tool result. | AC-35.1 |
| BIND-02 | When the page reports an unlocked Bitwarden account, the room SHALL accept the report only with a plain-text display label of one to eighty characters without control characters, SHALL store only that label as account-derived display information, and SHALL never store or return keys, vault tokens or vault passcodes. The separately defined confirmation hash and challenge metadata are not vault-unlocking material. A malformed label or message shape SHALL change nothing. | AC-35.2 |
| BIND-03 | When the owner explicitly requests a new challenge with `bind` from `unlocked` or from `awaiting_confirmation`, the room SHALL require that same socket's current-revision unlock report, recheck after asynchronous hashing, void any existing challenge — expired, attempt-exhausted, or still valid — and SHALL create a fresh six-digit code with a 120-second challenge lifetime and fresh attempt count, subject to the earlier overall setup deadline, SHALL durably store only its SHA-256 hash, a fresh opaque challenge id, original absolute expiry and wrong attempts counted up to five, SHALL keep or move the session to `awaiting_confirmation`, and SHALL send the plain code only to that session's own page sockets. A fresh unlock with a still-valid pending challenge SHALL resume it instead of renewing it; `bind` from any other state SHALL change nothing. | AC-35.3 |
| BIND-04 | When Grok Bot calls `bitwarden_pairing_confirm` with the connection handle and the same unexpired code before the overall setup deadline, given as six digits or in the two-groups-of-three form the page shows, while fewer than five wrong attempts are counted, the room SHALL bind an `awaiting_confirmation` session to `active` or an `opened` session with a retained pending challenge to `suspended`, record the bound time, void the code, and the tool SHALL return `{status:"bound"}` and nothing else. | AC-35.4 |
| BIND-05 | When a confirmation fails for any reason — a wrong code (including a code a Show a new code press already voided), an expired code, an unknown handle, a session in another state, or five counted wrong attempts — the tool SHALL return one indistinguishable `PAIRING_NOT_CONFIRMED` error and SHALL NOT name the reason; malformed arguments SHALL keep the strict schema refusal instead. | AC-35.5 |
| BIND-06 | When the last current-revision unlocked source copy locks or closes, even if passive copies remain, the room SHALL fall back `unlocked` and `awaiting_confirmation` to `opened` with the label cleared but any pending challenge identity, hash, expiry and attempt count preserved, SHALL move `active` to `suspended`, and SHALL activate a suspended session only after a fresh unlock report. A passive copy locking or closing SHALL NOT withdraw another live unlocked source. Serialized socket source markers SHALL require current admission, revision and open transport; missing or stale markers SHALL fail closed. | AC-35.6 |
| BIND-07 | When the page sends `disconnect` from any state, the room SHALL clear the label, code and bound time, SHALL move to `revoked` for good, SHALL close every socket of the session, and SHALL answer the page address with a disconnected notice from then on. | AC-35.7 |
| BIND-08 | When the Worker forwards a public `/pair` request to the room, it SHALL replace the caller address and SHALL strip the internal command header, so a client can never issue an internal confirm or status command itself; the room SHALL answer internal command paths without that header as unknown routes. | AC-35.8 |
| BIND-09 | When Grok Bot calls `bitwarden_pairing_status` with a handle, the tool SHALL return `{state}` and nothing else, using the same current source reconciliation as login requests, and reporting `unknown` for a handle no session holds; an active result SHALL be only a snapshot, never a reservation of access; without a pairing binding both binding tools SHALL answer `PAIRING_UNAVAILABLE`. | AC-35.9 |

The guide reply tells Grok Bot to keep the connection handle, to ask the owner for the six-digit code the page shows after explicit local unlock starts verification, to call `bitwarden_pairing_confirm` with it, and to treat every refusal the same. The page shows each state plainly — "Not connected to Bitwarden yet", "Bitwarden connected" with the masked account label and inline verification, "Tell Grok Bot this code: 123-456 — it expires in 2:00" with a Show a new code button, "Access active while this page is connected", "Reconnect: unlock Bitwarden again to continue", and "This access page was disconnected. Ask Grok Bot for a new link." — next to the centered account-card Disconnect action, which immediately locks locally and returns to login. The page reports the unlock with the masked e-mail label of section 4.14, and its lock report (`lock`) returns an unlocked or waiting session to `opened` while preserving a pending challenge under its original expiry and attempt count, exactly like the last copy closing. A Show a new code press resets the attempt count, which is exactly why it belongs to the owner's own button on the page; Grok Bot cannot trigger it and a request can never send it. The room returns authoritative challenge id and absolute expiry even after hibernation, with a nullable plain code: plaintext is not durable server state. A tab may restore only its six-digit code from sessionStorage after matching that id, account revision and expiry. A tab lacking a valid cache cannot recover the code from its hash; it offers fresh unlock and owner-driven renewal instead. Refresh/background recovery does not reset expiry or attempts. The code and Copy action remain visible outside locally unlocked vault controls; Account Disconnect still clears the challenge.

## 4.14 Unlocking Bitwarden on the access page

Status: owner-approved ([ADR-036](adr/0036-unlocking-bitwarden-on-the-access-page.md), accepted 2026-12-04); implemented in `packages/mcp-plugin/pairing-app/unlock/` with controller, worker, page and real-vault tests. This section gives the page's unlock its concrete mechanism. In plain language: the owner types the region, the account e-mail and the master password into the access page and presses Unlock Bitwarden; the page derives the master key in its own worker (PBKDF2 on WebCrypto, Argon2id through the MIT-licensed `hash-wasm` library the owner approved), sends the token grant through the narrow relay of [section 4.12](#412-vault-relay-from-the-access-page) using the official `cli` client id with this project's own client name, unwraps the vault keys with the browser-safe primitives, fetches the encrypted vault through the relay's sync route, and holds everything — the master password's transient copies, the master key, the user key, the RSA private key, the session tokens and the encrypted items — in this page's memory only, never in localStorage, sessionStorage or IndexedDB, never in a URL, never in a log or a tool result. Locking (the account-card Disconnect action, page unload, local setup expiry, or the room reporting the session revoked) wipes what wiping can reach and forgets the account; page unload uses the exactly-shaped message `{type:"lock"}` (with the account revision) to return an `unlocked` or `awaiting_confirmation` session to `opened` and suspend an `active` session. Account Disconnect uses `account.disconnect` to clear shared binding and approvals on the reusable page; terminal expiry or revocation permanently ends the page.

| ID | EARS requirement | Verification |
| --- | --- | --- |
| UNL-01 | When the owner submits the unlock form with a region other than exactly `us` or `eu`, a malformed e-mail, or an empty master password, the page SHALL refuse the attempt locally with one fixed message and SHALL NOT make any vault call. | AC-36.1 |
| UNL-02 | When the owner starts an unlock, the page SHALL parse the prelogin reply through the relay, SHALL refuse key-derivation parameters below the official client minimums or outside the supported ranges with a fixed code, and SHALL derive the master key off the UI thread in the page's own worker for both key-stretching types (PBKDF2 on WebCrypto, Argon2id through `hash-wasm`). | AC-36.2 |
| UNL-03 | When the page sends the token grant, it SHALL use the client constants from the primitives module in exactly one place (official `cli` client id, this project's client name, device type 14, scope `api offline_access`) and a device identifier that is a stable per-page-load UUID and is not unlocking material. | AC-36.3 |
| UNL-04 | When the token grant is answered with a second-factor challenge offering provider 0 (authenticator app) or 1 (e-mail), the page SHALL prompt for that code, SHALL resubmit the same grant with the code, and SHALL stay on the prompt with a fixed message when a submitted code is refused; when the challenge offers no supported provider, the page SHALL stop with one fixed message. | AC-36.4 |
| UNL-05 | When the token grant is answered with a new-device verification demand, the page SHALL prompt for the e-mailed one-time code and SHALL resubmit the same grant with the same device identifier and `newDeviceOtp`; when it is answered with an SSO requirement, wrong credentials, an unsupported provider, or another refusal, the page SHALL stop with one fixed message per class and SHALL NOT include any input value, key material, or upstream detail in any message or status. | AC-36.5 |
| UNL-06 | When the token grant succeeds, the page SHALL unwrap the user key and the RSA private key with the primitives, SHALL fetch sync through the relay, and SHALL keep the unlocked keys, the session tokens and the encrypted items in page memory only, wiping the master key after unwrapping; on a sync failure the page SHALL wipe the unwrapped keys and refuse with a fixed message; and the page SHALL offer the master password in a form the browser and password managers do not treat as a storable login — masked typed characters with no `password`-type input, the managers' ignore attributes set, and no username or password autocomplete marker — and SHALL replace the login form with the Disconnect action immediately after local vault unlock. | AC-36.6, AC-36.11 |
| UNL-07 | When the vault is unlocked, the page SHALL report the unlock to the room with the masked e-mail label (for example `jo***@example.com`) as the only account-derived string, and the room SHALL store only that label, as in section 4.13. | AC-36.7 |
| UNL-08 | When the owner asks the page which logins match a website, the page SHALL decrypt the personal items in memory, SHALL match item URIs by exact HTTPS origin or registrable domain, and SHALL return only the item's internal id, its name, and whether a password and a TOTP seed exist; organisation items and items carrying their own key SHALL be skipped, and nothing SHALL be sent anywhere by the matching itself. | AC-36.8 |
| UNL-09 | When Account Disconnect, page unload, local setup expiry or terminal revocation locks the page, it SHALL wipe reachable user-key bytes, drop key/token/item references, fence pending work and forget the account. Page unload SHALL report lock with its account revision, returning unlocked/waiting to opened or active to suspended; Account Disconnect SHALL use the separate reusable account reset, and terminal expiry/revocation SHALL remain permanent. Malformed lock messages SHALL change nothing. | AC-36.9 |
| UNL-10 | The page's content security policy SHALL stay `default-src 'none'` with same-origin-only script, style, image, socket and worker loading and no framing, with same-origin manifest loading for the neutral PWA, relaxed by exactly `'wasm-unsafe-eval'` in `script-src` for the Argon2id WebAssembly and `worker-src 'self'` for the page's own derivation worker; the worker SHALL be served from this origin under the same strict headers, and no vault content SHALL ever be rendered into the page except the masked account label. | AC-36.10 |
| UNL-11 | When the KDF worker transfers its derived result, cleanup SHALL NOT wipe the detached sender view, and password-input bytes SHALL be wiped in finally on success or failure; real-browser tests SHALL verify transfer completion. | AC-36.12 |

What is refused, in one place, with fixed copy: SSO accounts; second-factor providers other than the authenticator app and e-mail (Duo, YubiKey, WebAuthn, organization Duo); classic accounts whose prelogin values fail the downgrade and range checks; wrong credentials, named as such without detail; unreachable upstreams; and organisation or per-item-keyed vault items inside matching. The first version supports classic (v1) accounts only; v2-account encryption is out of scope and refused by the primitives' fixed codes. The masked label, the room's lock fallback, and the wipe-on-exit semantics bind this section to sections 4.12 and 4.13: the relay adds no new holder of vault-unlocking material, the ceremony keeps its unlock precondition, and a lost page is a locked vault by design.

## 4.15 Owner-verified login requests and approval modes on the page

Status: owner-approved wiring ([ADR-037](adr/0037-owner-verified-login-requests-and-approval-modes.md), accepted 2026-12-04); implemented in `packages/mcp-plugin` with room-level, endpoint-level, page-level and local-workerd tests. This section gives [AM-01..07](#411-owner-approval-modes-and-allowances) their concrete surface on the access page. In plain language: the page is the place where the owner verifies each action. The page holds one approval mode — ask every time (the default), allow all for exactly ten minutes, one hour, or one day, or allow all until disconnect, chosen behind a confirmation because it is the dangerous one — and only the page can change it: the mode messages exist only on the page's WebSocket, and a login request can never change the mode or carry an allowance. When Grok Bot asks for a login, the request appears on the page; the owner approves or denies it within three minutes, or an active allowance approves it at once while access is active. A bound suspended source with a current notification subscription may instead queue a pending metadata-only request; suspension forces a prompt even under an allowance. Grok Bot learns the decision and nothing more: no credential is looked up, released, or delivered, and no tool result ever contains more than the request's id, website, reason and state. An allowance only skips the prompt; it never creates or extends access, and an access refusal always wins. The page keeps its own copy of the policy in IndexedDB (it is not a secret) and offers it to the room on every connect, so a reload restores an allowance with its original absolute expiry, and open copies converge through a merge that never widens approval. Disconnect ends everything.

| ID | EARS requirement | Verification |
| --- | --- | --- |
| APW-01 | When the page sends `policy.set` with `allow_all_timed` and one of exactly `10_minutes`, `1_hour`, or `1_day`, or with `allow_all_until_disconnect`, or sends `policy.stop`, the room SHALL update the session's single approval policy through the shared fail-closed module without changing the session state, and the server's `state` message SHALL carry the policy and the mode it means right now; a message of the wrong shape or a policy that fails the module's validation SHALL change nothing. | AC-37.1 |
| APW-02 | When a page copy offers its stored policy with `policy.sync`, the room SHALL merge it with `mergeApprovalPolicies`, so open copies converge and a reloaded page regains its allowance with the original absolute expiry; a stale or corrupt offer SHALL never widen approval, and disconnect SHALL end every allowance under a revision no stale copy can beat and SHALL keep no request of the session. | AC-37.2 |
| APW-03 | When Grok Bot calls `bitwarden_request_login` with `{connection, website, reason?}` while the session is `active` or is eligible for the suspended metadata-only exception below, the room SHALL validate the website as an `https:` origin without user info, path, query, or fragment and the reason as optional plain text of at most 200 characters with control characters removed, before anything is stored; and SHALL refuse the tool when three requests are pending, when twenty requests exist in the rolling hour, or when the session is neither `active` nor a completed `suspended` binding with a current notification subscription, with a fixed error naming the current state; an ineligible suspended request SHALL additionally ask the owner to reopen their access page and unlock Bitwarden locally before retrying, using nextAction ask_user and explaining that an earlier active result was only a snapshot. The suspended exception creates pending decision metadata only, never source access. | AC-37.3 |
| APW-04 | When a request arrives, the room SHALL record `{id, website, reason, state, createdAt, expiresAt}` with an unguessable `id`; SHALL mark it `pending` with an expiry of exactly 180 seconds when the owner must be asked, broadcasting it to every open copy of that session, and `auto_approved` at once only when the source is active and an allowance is active, showing it in the activity list; suspended requests SHALL remain pending regardless of allowance; and in both cases SHALL show the request on the page. | AC-37.4 |
| APW-05 | When the page sends `request.decide` with `approve` or `denied`, the room SHALL apply it only to a pending, unexpired request of that session, SHALL accept approve only from a socket that currently reports local unlock for this account revision while the source is active, SHALL permit Deny while suspended, SHALL mark it `expired` at exactly 180 seconds, and SHALL broadcast the outcome to every open copy; and neither the arrival nor the decision of a request SHALL change the policy, the mode, or the session state. | AC-37.5 |
| APW-06 | When Grok Bot calls `bitwarden_request_login` or `bitwarden_request_result`, each SHALL return exactly `{request: {id, website, reason, state}}`, and no tool result or state message SHALL carry anything beyond the allowed fields; a foreign connection handle and an unknown request id SHALL return one indistinguishable fixed error with the code `REQUEST_NOT_FOUND` — `bitwarden_request_login` SHALL answer an unknown handle and a page never opened with the fixed page-oriented message, byte for byte the same, and `bitwarden_request_result` SHALL answer its fixed message — and without a pairing binding both tools SHALL answer `PAIRING_UNAVAILABLE`. | AC-37.6 |
| APW-07 | When the Worker forwards a public `/pair` request, it SHALL strip the internal command header for the request commands as for the binding commands, so a client can never create a request or read a result directly; malformed arguments SHALL keep the strict schema refusal. | AC-37.7 |

The page renders an Approvals panel — the three modes as radio buttons, exactly the three durations under "for a while", a danger note and a browser confirmation for until disconnect, and while an allowance is active its countdown with a prominent Stop — plus a "Needs your decision" list with website, reason, a three-minute countdown, and Approve and Deny buttons, and an activity list of the last twenty requests with their outcomes (approved by you, approved by an allowance, denied, expired) and times. The activity list never shows or implies that anyone signed in anywhere: a decision here records the owner's choice only, and the page states that plainly. The account card follows local key custody and hides approval allowances and Allow until local unlock; a pending confirmation or decision may remain visible, and Deny remains available while suspended; automatic connection verification, reusable Account Disconnect and terminal setup expiry retain their separate meanings.

## 4.16 Enrolled extension delivery and field input

Status: owner-selected implementation roadmap; live Grok Bot activation remains unqualified. [The delivery decision](adr/0038-owner-signed-extension-delivery.md) and [checkpoint](plan/extension-delivery-implementation.md) enumerate implemented components and missing hosted adapters. Existing public decision-record tools retain their contracts.

| ID | EARS requirement | Verification |
| --- | --- | --- |
| EDF-01 | When an owner enrolls a receiving extension, the Source SHALL confirm the full fingerprint of the recipient public key and receiver epoch before sealing an item to it. | AC-38.1 |
| EDF-02 | When the access-coordination MCP tool executes, it SHALL require the dedicated fill scope and authenticated runtime context, reject credential values and caller-selected browser identity, and return only bounded input state and field roles. | AC-38.2 |
| EDF-03 | When a selected item is released, the Source SHALL bind its signature and HPKE encryption to the connection, source generation, receiver epoch, approval, operation, actual tab/frame/document/origin, exact field roles, and absolute deadline of at most five seconds. | AC-38.3 |
| EDF-04 | If an approval, delivery or input is replayed, expired, mutated, revoked or bound to another target, then the Source and Receiver SHALL refuse the affected operation; approval consumption and replay reservation SHALL precede asynchronous secret work. | AC-38.4 |
| EDF-05 | When the owner-signed Receiver fills a TOTP field, it SHALL validate an approved Base32 seed or otpauth://totp URI and generate the code locally using its algorithm, digits and period. It SHALL refuse bare precomputed digits without trustworthy expiry metadata and SHALL refuse insertion after the code counter boundary or earlier signed operation deadline. Legacy upstream precomputed-code formats remain a separate profile. | AC-38.5 |
| EDF-06 | If independently trusted browser observation exclusion is absent, then the Receiver SHALL refuse credential input; clearing fields SHALL NOT by itself reopen agent observations. | AC-38.6 |
| EDF-07 | When the receiver performs field input, it SHALL independently validate HTTPS origin, same-origin ancestors, visible enabled unambiguous fields, password input type, one-time-code role and form destination before every effect. | AC-38.7 |
| EDF-08 | If a receipt is lost after possible input, then the Coordinator SHALL retain terminal uncertainty and SHALL NOT redispatch automatically; an atomic durable journal SHALL reserve each idempotent operation before dispatch. | AC-38.8 |
| EDF-09 | When the source locks or disconnects during asynchronous unlock or encryption, it SHALL invalidate the old generation, wipe reachable owned key buffers and refuse late completion. | AC-38.9 |
| EDF-10 | When website passkeys are requested, the Receiver SHALL use a separately qualified WebAuthn assertion path or report unavailable; a form-field value, proxy attachment, or allowance SHALL NOT substitute for a signer or genuine user verification. | AC-38.10 |

## 4.17 Install and access page presentation

| ID | EARS requirement | Verification |
| --- | --- | --- |
| WEB-06 | When the install or access page renders, it SHALL use the owner-selected Bitwarden blue/white visual language while identifying this product separately and preserving supported controls and capability explanations. | AC-39.1 |
| WEB-07 | When either page renders at a 390-pixel viewport, it SHALL retain usable controls and readable content without document-level horizontal overflow. | AC-39.2 |
| WEB-10 | When the support link renders on either page, it SHALL use a yellow button with black text and decorative coffee icon, preserve its destination and accessible label, and expose keyboard focus without third-party scripts. | AC-39.5 |
| WEB-11 | When the install page is shown, it SHALL offer an agent-directed setup prompt, five explicitly planned local-mode benefits, an optional version-check command, and safety explanations covering page-code trust, relay exposure, revocation limits, API-key unlock limitations and self-hosted availability. The HTML, structured data and `/llms.txt` SHALL agree. | AC-30.6 / AC-30.10 / AC-30.11 |
| WEB-12 | When either public page footer renders, it SHALL show the repository package version and eight-character source commit from immutable build metadata; missing development provenance SHALL be labeled truthfully, and rendering SHALL NOT fetch or imply the latest remote commit. | AC-39.6 |
| WEB-09 | When either page renders, it SHALL load the bundled display and text typefaces from its own origin, retain their permissive license notices, and preserve readable fallbacks without an external font service. | AC-39.4 |
| WEB-08 | When a binding code is available, the access page SHALL show the code prominently; when no code is available, it SHALL hide the empty display without hiding a later code permanently. | AC-39.3 |

## 4.18 Reusable account card and connected-only access controls

Owner-selected interaction on 2026-12-04; this section refines the presentation of sections 4.13–4.15. Existing terminal revocation and page-close lock keep their wire meanings.

| ID | EARS requirement | Verification |
| --- | --- | --- |
| ACC-01 | While the local browser has no unlocked vault, the page SHALL show the login card and SHALL hide Disconnect and controls that grant access or change allowances. A still-valid pending confirmation with Copy, or a pending decision with Deny and a fresh-unlock instruction, MAY remain visible outside those controls. Room metadata from another copy SHALL NOT establish local unlock. | AC-40.1 |
| ACC-02 | When local vault unlock succeeds, the card SHALL immediately replace login with Disconnect, reveal access controls, and initiate first connection verification automatically without a separate Connect or Approve action. | AC-40.2 |
| ACC-03 | When Account Disconnect is selected, the source SHALL wipe local keys immediately, clear queued unlock intent, and return to login while hiding access controls. The room SHALL atomically return to opened, clear account/binding/challenge, end allowances and remove requests while retaining the page for a fresh login and confirmation. | AC-40.3 |
| ACC-04 | When an account reset advances its persisted revision, every connected copy SHALL invalidate its source generation. Frames and snapshots from older revisions SHALL NOT restore unlock, binding or approvals; missing revision SHALL mean legacy revision zero only. The revision SHALL survive room reconstruction and malformed stored revisions SHALL fail closed. | AC-40.4 |
| ACC-05 | If Account Disconnect occurs during transport loss, the page SHALL retain and retry the reset until a newer account revision is acknowledged, SHALL keep login unavailable until then, and SHALL NOT replay a queued unlock after local lock. Terminal revocation SHALL supersede pending reset and SHALL remain permanent. | AC-40.5 |

## 4.19 Browser admission and fixed pairing deadlines

The owner selected a ten-minute unfinished-setup window and explicit browser admission. The [Proposed rationale](adr/0039-browser-admission-and-pairing-deadlines.md) records these authorized requirements without changing accepted ADR bodies. These controls do not establish device hardware identity or authorize credential release. Bootstrap expiry (three minutes), admitted-browser bootstrap retry (five minutes), handoff expiry (thirty seconds), confirmation challenge (120 seconds), setup expiry (ten minutes), no-open-copy idle expiry (24 hours), and approval allowances have different purposes; the earliest applicable refusal wins.

| ID | EARS requirement | Verification |
| --- | --- | --- |
| ADM-01 | When a bootstrap link is first claimed, the room SHALL issue a per-room opaque `__Host-gbb-browser-<session-token>` cookie with Path=/, Secure, HttpOnly and SameSite=Lax, SHALL store only its hash, and SHALL retain browser admission independently of open sockets. The cookie SHALL NOT enter tool results, page JavaScript or diagnostics; browsers refusing cookies SHALL fail closed. | AC-41.1 |
| ADM-02 | When an admitted browser reloads or opens another tab, the room SHALL accept its cookie; when a different browser presents only the page or socket URL, it SHALL return HTTP 409. Every WebSocket upgrade SHALL additionally require Origin equal to the request origin. | AC-41.2 |
| ADM-03 | When a new browser redeems the current unexpired thirty-second invitation, the room SHALL admit it with its own cookie and consume/rotate the invitation before asynchronous persistence, subject to at most sixteen admitted browsers. Reading the QR image SHALL NOT consume the invitation; a current invitation opened by an already admitted browser SHALL only redirect. Replayed, expired or over-capacity new-browser redemption SHALL refuse admission. | AC-41.3 |
| ADM-04 | If persisted session state has no valid browser-admission proof, then the room SHALL revoke it and require fresh pairing rather than grandfather URL-only access. | AC-41.4 |
| SET-01 | When the first bootstrap claim succeeds, the room SHALL persist an absolute setup deadline exactly 600,000 milliseconds later. Refresh, polling, reconnect, code renewal, handoff and Account Disconnect while unbound SHALL NOT extend it. | AC-41.5 |
| SET-02 | When Grok Bot successfully confirms the owner-read code before both applicable deadlines, the room SHALL clear the setup deadline. Active or suspended completed connections SHALL NOT be revoked by the original setup deadline. | AC-41.6 |
| SET-03 | When Account Disconnect clears a previously completed binding, the room SHALL start one new ten-minute setup window on the retained page; subsequent unbound resets SHALL keep that deadline. | AC-41.7 |
| SET-04 | When HTTP, WebSocket or internal MCP work checks an unfinished session at or after its setup deadline, including after awaited hashing, the room SHALL refuse the work and permanently revoke with terminalReason pairing_expired. The earliest-deadline alarm SHALL also enforce expiry without page activity, preserving earlier scheduled cleanup. | AC-41.8 |
| SET-05 | When setup expires, the room SHALL clear account/binding/challenges, requests, allowances, handoff and browser admissions, close all session sockets and answer the page with HTTP 410 requiring a new pairing. The UI SHALL lock its controller and invalidate queued unlock/bind work; a locally elapsed countdown during transport loss SHALL do the same without awaiting the server. | AC-41.9 |
| SET-06 | When the access page displays handoff or unfinished setup, it SHALL show separate thirty-second invitation and ten-minute setup countdowns, a current-invitation copy action with accessible feedback, and centered connection status and Disconnect controls. The invitation ring and remaining-time display SHALL expire with their invitation and SHALL NOT expose the long-lived page address through copying. | AC-41.10 |

The KDF worker's transfer boundary is part of unlock correctness: transferring a derived result detaches its sender buffer, so cleanup must not wipe that detached view; password-input bytes must be wiped in `finally`. A token HTTP 400 must be interpreted through the supported second-factor/new-device protocol rather than classified as a universal unlock failure. No confirmed cause is asserted for unrelated browser-extension message-channel diagnostics.


## 4.20 Mobile confirmation continuity and opt-in notifications

The owner authorized the mobile roadmap and staging E2E implementation on 2026-12-05. The [Proposed mobile decision](adr/0040-mobile-confirmation-and-opt-in-web-push.md) refines pending-code loss on lock/close and introduces metadata-only Web Push; accepted historical ADR bodies remain unchanged. Actual remote provider delivery and physical-phone presentation are unqualified until an owner explicitly grants device permission and completes that test. Synthetic service-worker dispatch proves local routing, not end-user receipt.

| ID | EARS requirement | Verification |
| --- | --- | --- |
| MOB-01 | When a pending ceremony is locked, backgrounded, refreshed, reconnected or reconstructed after room hibernation, the room SHALL retain its original challenge id, code hash, absolute expiry and wrong-attempt count. A subsequent unlock SHALL resume that challenge without renewal; confirmation while opened SHALL bind suspended and SHALL NOT grant access. | AC-42.1, AC-42.2 |
| MOB-02 | When the tab restores a confirmation display, it SHALL accept only its room/revision-scoped six-digit sessionStorage entry whose challenge id and original absolute expiry match current authoritative metadata. It SHALL clear cached codes on replacement, reset, exhaustion, confirmation, revocation or expiry, SHALL NOT persist vault material, and SHALL NOT display stale frames or extend either challenge or setup TTL. | AC-42.3 |
| MOB-03 | When a valid code is shown, the page SHALL keep it visible independently of local vault unlock and SHALL offer explicit-user-gesture copying of only the six digits with accessible fixed feedback. Foreground return SHALL immediately refresh authoritative state or reconnect; a missing valid cache SHALL NOT cause a stale code to appear. | AC-42.4 |
| MOB-04 | When the page renders on a phone, the current confirmation or pending decision SHALL be the first task, QR and settings SHALL use secondary disclosures, and readable trust explanations, visible keyboard focus and the selected blue/white Slab/Condensed theme SHALL remain available without horizontal overflow. | AC-42.5 |
| PUSH-01 | When a confirmed active or suspended owner elects notifications, the page SHALL feature-detect support, request browser permission and create a browser subscription only from an explicit user gesture, and explain unsupported, denied, blocked, enabled and iPhone Home Screen prerequisites with fixed feedback. It SHALL NOT prompt automatically or imply support for unqualified providers. | AC-43.1 |
| PUSH-02 | When notification settings are read or changed, GET/POST/DELETE `/pair/<session>/notifications` SHALL require browser admission and current completed binding; mutations SHALL additionally require same-origin Origin and account revision. Replies SHALL contain only available, enabled, publicKey and accountRevision or fixed errors. Subscription input SHALL contain only endpoint and p256dh/auth keys; reset/revoke SHALL clear room subscriptions and intents. | AC-43.2 |
| PUSH-03 | When the server sends Web Push, it SHALL allow only validated Apple push subdomains or Google FCM endpoints, encrypt only `{v:1,intent}` with an opaque short-lived intent, and expose no page URL, code, verifier, website, reason, account or vault content on a lock screen. Operator VAPID private material SHALL remain in SOPS/Cloudflare secrets, never client bundles or diagnostics. | AC-43.3 |
| PUSH-04 | When a completed suspended source has a current subscription, a login request MAY queue a pending metadata-only decision under the existing three-pending/twenty-per-hour limits and 180-second deadline. Suspension SHALL force pending even under an allowance; notification delivery SHALL NOT unlock, extend access, approve, release or submit anything. Allow SHALL require active source and local unlock; Deny MAY finish the pending decision while locked. | AC-43.4 |
| PUSH-05 | When a notification is activated, the service worker SHALL resolve its opaque intent using admitted browser cookies and recheck current account revision, pending request and TTL before focusing or opening its exact owner page and decision. Invalid or stale intents SHALL open neutral resume; reset/revoke during awaited work SHALL prevent late authorization. | AC-43.5 |
| PUSH-06 | When the owner resumes from `/pair/resume`, the server SHALL choose the most recent live admitted room from cookies or show an explicit paste form for a current same-origin bootstrap/invitation link. The manifest start URL SHALL remain neutral, and the service worker SHALL NOT cache/intercept vault calls or retain keys, tokens or credentials. | AC-43.6 |
| PUSH-07 | When the owner disables notifications on this browser profile or installed app, the client SHALL record a non-secret local opt-out before asynchronous work, remove the current-room mapping and unsubscribe the shared browser PushSubscription. Other tabs SHALL observe the preference and fence old work. Partial unsubscribe/removal failures SHALL have truthful retry feedback; reload SHALL NOT silently re-enable a retained subscription after opt-out. | AC-43.7 |
| PUSH-08 | When notification tests or deployment evidence are reported, synthetic dispatch, real provider acceptance, device receipt and opening the pending decision SHALL be distinguished; no automated local result SHALL qualify physical-phone delivery or website sign-in. | AC-43.8 |
| PUSH-09 | When this browser profile or installed app has already-granted permission, an existing PushSubscription and no recorded device opt-out, a newly completed active or suspended binding SHALL reuse that subscription without another permission prompt or automatic subscription creation. Missing/revoked permission or subscription SHALL require explicit Enable. Account reset/revocation SHALL fence old registration and clear room mappings, while remembered device opt-in MAY be reused only after a fresh verified binding; it SHALL never restore vault access or approve a release. | AC-43.9 |


## 4.21 Hosted single-code enrollment and shared connection status

This owner-selected staging profile trusts Grok Bot and the hosted control plane, including first-recipient selection; it supplies no extension/host attestation or independent protection against a malicious agent/service. The [single-code decision](adr/0043-single-code-enrollment-and-shared-connection-status.md) refines the Proposed hosted profile, leaving accepted historical bodies and protected native gates intact. Implementation/local evidence is separate from deployment and physical-phone/Grok acceptance.

| ID | EARS requirement | Verification |
| --- | --- | --- |
| HSE-01 | When the current six-digit challenge is accepted successfully, the room SHALL create exactly one enrollment grant bound to challenge/confirmation identity, connection and account revision, with an absolute expiry 120 seconds after acceptance. Grant creation and confirmation SHALL remain consistent across awaited persistence and room reconstruction; retries, unlock and polling SHALL NOT renew it. | AC-47.1 |
| HSE-02 | When the agent requests pairing under a valid unspent grant, the Hub SHALL return one invitation and its original deadline, reusing it on retries. The raw invitation MAY persist only for retry until use, expiry or reset; consumption SHALL be serialized and durably recorded before recipient activation. Concurrent redemption SHALL NOT enroll two receivers or revive a spent grant. | AC-47.2 |
| HSE-03 | When a receiver redeems the invitation, automatic owner receipt/pin validation and extension own-key acknowledgement SHALL bind the exact receiver offer, key and epoch to that grant. The UI SHALL NOT require manual fingerprint comparison or a second Approve browser action. Missing, malformed, mismatched, expired or stale receipts SHALL refuse without restoring source authority. | AC-47.3 |
| HSE-04 | When enrollment authority is missing, spent or expired, or a receiver is reset/replaced, the pairing tool SHALL return the bounded `confirmation_required` result where applicable, without credential fields. The owner SHALL perform a fresh code ceremony, currently through Account Disconnect and reconnecting; a standing local unlock SHALL NOT enroll a replacement. | AC-47.4 |
| HSE-05 | When any source of one connection is locally unlocked and the room reports `unlocked`, `awaiting_confirmation` or `active`, all admitted copies of that same connection SHALL show Connected and Disconnect. A passive copy SHALL remain locally locked, hold no vault/source private keys and send no unlock report solely from shared metadata. Unrelated connections SHALL remain independent. | AC-47.5 |
| HSE-06 | When a passive copy backgrounds or locks, only that socket's source authority SHALL be withdrawn; another live unlocked source SHALL remain usable. Account Disconnect from any copy SHALL fence local work and reset every copy to login under a new revision; an old active frame SHALL NOT undo a pending reset. | AC-47.6 |
| HSE-07 | When an actual hosted fill is requested, the source SHALL require fresh local Allow fill for the exact selected item, origin, roles, request, operation and original deadline, unless the owner explicitly enabled a current hosted fill allowance under HFA-01..05. Shared Connected, enrollment, server approval records, notification clicks and legacy allowances SHALL NOT substitute for local unlock or release consent. | AC-45.5, AC-47.7 |

## 4.22 Saved URI policy and requested-field eligibility

The [URI-policy decision](adr/0044-saved-uri-policy-for-owner-selected-logins.md) refines item eligibility only. Final delivery retains exact HTTPS destination/tab/frame/document binding and all per-release consent requirements.

| ID | EARS requirement | Verification |
| --- | --- | --- |
| URI-01 | When a personal login is decrypted, the source SHALL retain owner-local structured URI/match rules and SHALL apply the same matcher in discovery and final sealing. Item names SHALL NOT establish matching authority; missing/malformed rules SHALL NOT qualify. | AC-48.1 |
| URI-02 | When the rule is Default (`null`) or Base domain (`0`), the source SHALL use this companion's Base domain behavior, without importing a custom default from another client. Host (`1`) SHALL compare hostname and port. Never (`5`) SHALL refuse. Starts with (`2`), Exact (`3`) and Regular expression (`4`) SHALL refuse because only an origin is attested. | AC-48.2 |
| URI-03 | When registrable domains are compared, the source SHALL use pinned MIT-licensed `tldts` 7.6.4 with the full private suffix list. Saved HTTP/schemeless web URIs MAY match, but destination input SHALL remain restricted to its validated exact HTTPS origin. | AC-48.3 |
| URI-04 | When an item has several URI rules, one supported matching rule MAY qualify that item only if it contains every requested nonempty field. A selected item missing TOTP SHALL NOT borrow a seed from another entry; multiple matches SHALL require explicit local numeric choice or a current website/source-bound opaque account handle. Owner-only labels MAY use name and username to distinguish equal titles; usernames/IDs SHALL NOT enter MCP, hosted commands, status or logs. | AC-48.4, AC-48.5 |

## Hosted staging allowances and account discovery

This owner-approved refinement applies only to the trusted staging browser, preserving protected native fresh-release approval. [Consent rationale](adr/0045-hosted-fill-allowances-and-account-discovery.md).

| ID | EARS requirement | Acceptance |
|---|---|---|
| HFA-01 | When an unlocked source explicitly enables a timed or until-disconnect allowance, the hosted source SHALL permit eligible encrypted fills under that current policy revision without another Allow fill gesture. | AC-50.1 |
| HFA-02 | When the grant expires, is stopped, or the source locks, disconnects, suspends or changes generation, unused source-bound automatic authority SHALL become invalid; a fresh unlock MAY resume an unexpired policy without extending its original expiry, while Stop and Disconnect clear it; asynchronous readiness and sealing SHALL recheck authority and cap delivery by the earlier grant/operation deadline. | AC-50.2 |
| HFA-03 | When legacy decision-only policy is loaded, the room SHALL reset it to Ask; persisted policy synchronization SHALL NOT activate or extend a fill grant. | AC-50.3 |
| HFA-04 | While requests use automatic allowance, the page SHALL show read-only request/activity status and push SHALL use informational copy; notification navigation SHALL remain focus-only. | AC-50.4 |
| HFA-05 | If account choice is ambiguous, automatic fill SHALL return needs_account and SHALL NOT choose the first eligible item. | AC-50.5 |
| HAD-01 | When account discovery is requested for an exact HTTPS origin, the current unlocked source SHALL return at most twenty eligible choices with temporary UUID handles, generic or owner-entered non-secret labels, available field roles and an expiry no later than three minutes. | AC-51.1 |
| HAD-02 | When a handle expires or its website/source generation changes, it SHALL be refused. Handles SHALL NOT authorize release and SHALL NOT expose vault IDs, item titles, usernames, passwords, notes or TOTP seeds. | AC-51.2 |
| HAD-03 | When a selected account lacks a requested field, the source SHALL refuse rather than borrow data from another item. | AC-51.3 |
| HVR-01 | When a staging extension archive is published, its filename SHALL contain the numeric version and source short hash; the installed popup SHALL display both, and setup instructions SHALL reference the exact versioned download and explicit reload. | AC-52.1 |

## 4.23 Persistent local CLI access source

Status: owner-approved MVP implemented as a default-off Preview; local tests do not establish publication, deployment or full support qualification. The owner resumed the optional CLI on 2026-12-07; [the persistent CLI decision](adr/0050-persistent-local-cli-access-source.md) records the reasons. These rows refine [BSA-10](#45-primary-browser-session-and-local-cli-access) and [UL-05](#46-user-side-unlock-boundary) and do not replace them. Everything here stays off until the server flag `local_cli_source` is on, and the CLI stays a Preview until [BSA-12](#45-primary-browser-session-and-local-cli-access) qualification passes. In this MVP the CLI only approves or denies login requests; Grok Bot receives the decision record, and no credential is sealed or delivered from the CLI.

The source lease is measured on the server's clock from the last heartbeat it accepted. It includes its last millisecond: a heartbeat 5000 ms old still counts and one 5001 ms old does not. The reconnect window excludes its last millisecond: 59,999 ms resumes and 60,000 ms does not.

| ID | EARS requirement | Verification |
| --- | --- | --- |
| CLI-01 | While the server flag `local_cli_source` is off, which is the default, the Access Service SHALL refuse CLI admission, handoff codes and CLI resumption with one fixed refusal, and the access page SHALL NOT offer **Use local CLI**. | AC-27.5 / T-CLI-01 |
| CLI-02 | When the owner presses **Use local CLI** on an unlocked, bound, non-passive copy of the access page, the Access Service SHALL issue a one-time CLI handoff code that expires 30 seconds after issue, is accepted at most once, allows at most five wrong attempts and is stored only as a hash; every wrong, expired, used or exhausted code SHALL receive the same refusal. | AC-27.6 / T-CLI-02 |
| CLI-03 | When the Access Service accepts a handoff code, it SHALL fence the page source at that moment, ending its generation, any page allowance and undecided page requests, before a CLI unlock proof can make the CLI authoritative; at no time SHALL the page and the CLI both be authoritative. | AC-27.7, AC-28.5 / T-CLI-03 |
| CLI-04 | When the owner presses **Use this page instead** on an unlocked copy of the access page, the Access Service SHALL fence the CLI generation before the page becomes authoritative, and the CLI SHALL report that it was replaced and stop accepting decisions. | AC-27.7 / T-CLI-04 |
| CLI-05 | The CLI SHALL read the handoff code, master password, second-factor codes and every approval or denial only from an interactive terminal, with echo off for secrets; if standard input or output is not a terminal, `connect` SHALL refuse and no decision SHALL be made. | AC-27.8 / T-CLI-05 |
| CLI-06 | The CLI SHALL NOT accept or read a master password, second-factor code, handoff code, session key or resume proof from its arguments, environment variables or files, and SHALL NOT write any of them to disk. Its only file SHALL be an optional non-secret device identifier in `~/.config/grokbot-bitwarden/`, created with mode 0600. | AC-27.8 / T-CLI-06 |
| CLI-07 | When the CLI unlocks, it SHALL call the Bitwarden US or EU cloud API directly with the master password and an authenticator-app or e-mail second factor (and the e-mailed new-device code when asked); SSO and other second factors SHALL be refused with a fixed message, and hardware key, Google authentication and Bitwarden Authenticator SHALL be refused without contacting any provider. | AC-27.9, AC-28.6 / T-CLI-07 |
| CLI-08 | While the CLI is the authoritative source, it SHALL offer exactly the page's approval modes (ask every time by default, allow all for exactly ten minutes, one hour or one day, and allow all until disconnect), chosen only in its terminal. An allowance SHALL skip only the prompt; each release SHALL still require a current unlock proof and a live source lease, and an access refusal SHALL win. | AC-27.10 / T-CLI-08 |
| CLI-09 | When the CLI disconnects, locks, is fenced by a mode switch or stays unreachable for 60,000 ms or more, every CLI allowance SHALL end; no handoff SHALL carry an allowance to the new source, and nothing SHALL extend an allowance's original absolute expiry. | AC-27.10 / T-CLI-09 |
| CLI-10 | While a source (page or CLI) is unlocked, it SHALL send a heartbeat every 1500 ms, and the Access Service SHALL record the server-received time of each heartbeat from an unlocked, non-passive source only. When the last accepted heartbeat is more than 5000 ms old, the Access Service SHALL treat the source as suspended at decision time until a fresh heartbeat arrives: no request SHALL be approved by the owner or by an allowance, no release SHALL proceed, a new request SHALL be refused or SHALL wait as pending only where a suspended connection may already queue one, and status SHALL show suspended. | AC-27.11, AC-28.3 / T-CLI-10 |
| CLI-11 | When the still-running, still-unlocked CLI reconnects less than 60,000 ms after its last accepted heartbeat and presents its in-memory resume proof, the Access Service SHALL resume the same generation without a new unlock; allowances SHALL keep their original expiry, undecided requests from before the loss SHALL NOT be replayed, and requests made while suspended SHALL have been refused. | AC-27.12 / T-CLI-11 |
| CLI-12 | When 60,000 ms or more have passed since the CLI's last accepted heartbeat, the Access Service SHALL invalidate its generation and refuse resumption; the CLI SHALL require a fresh unlock with the master password before a new generation can become authoritative, and after the process exits it SHALL require a new handoff code. | AC-27.12 / T-CLI-12 |
| CLI-13 | When the `@salir/grokbot-bitwarden-cli` package runs bare or with `--version`, it SHALL print the existing version line unchanged; it SHALL ship as one bundled ESM file with the subcommands `connect`, `status`, `lock` and `disconnect`, and `status` SHALL show active, suspended or disconnected without secrets. | AC-27.13 / T-CLI-13 |

## Hosted receiver lifecycle

The following requirements cover only the staging trusted Chrome receiver.

- When Chrome announces a downloaded newer release, the receiver SHALL stop new operations, allow current input to settle, disconnect and reload without carrying over pairing authority. An incompatible receiver SHALL be unable to receive new credential fills.
- When the unlocked owner enables website cleanup, the receiver SHALL persist an absolute deadline before managed input. The first authorized delivery sets a limit of 24 hours. Subsequent fills SHALL retain the earlier deadline. Adding a separately confirmed active application SHALL inherit the earliest scheduled deadline.
- On expiry or forced cleanup the hub SHALL fence affected releases. The receiver SHALL close matching tabs and remove site storage and domain cookies using a validated exact HTTPS origin. It SHALL preserve unrelated origins and avoid reading cookie values. After cleanup the next fill at that origin SHALL require fresh manual approval.
- While the browser is offline or the operation has failed, the service SHALL distinguish requested cleanup from confirmed deletion. On startup, update, wake and retry alarms the receiver SHALL reconcile outstanding work independently of vault unlock. Previously confirmed deletions SHALL never be reissued against a later session.
- Emergency stop SHALL persist withdrawal for managed sites and revoke the connection immediately. A retained browser receipt capability SHALL convey no pairing or credential authority. Neither the agent nor a web page may enable the policy or add deletion targets on the owner's behalf.

## Staging website approvals

The [staging consent policy](adr/0045-hosted-fill-allowances-and-account-discovery.md) permits explicit tab-local approval for an exact HTTPS origin, local login and disclosed field set. Preserve per-request target, expiry, receiver and source checks. Recheck permission before sending encrypted delivery. Never persist these permissions or publish local item IDs. Mandatory manual flows remain manual.

<!-- ===== docs/spec/05-user-stories-acceptance.md ===== -->

# 5. User stories and acceptance criteria

**Primary onboarding:** [US-26 browser-session temporary access](#us-26-temporary-browser-session-access-primary-journey) is the default; [US-27 local CLI](#us-27-persistent-local-cli-availability-optional) is optional persistent availability. Earlier native Connect-card/token cases are adapter compatibility scenarios, not mandatory user setup. Two-sided connection confirmation does not replace fresh human approval of each release, whose only exception is the owner-approved allowance modes of [US-33](#us-33-choose-how-often-the-access-page-asks-me-to-approve-m): an active allowance skips only the prompt, and an access refusal always wins. All new scenarios remain unexecuted qualification obligations.

Format: Given / When / Then. IDs `US-n` and `AC-n.m`. Phase in brackets. "Fixture" names are defined in `09-test-plan.md`.

### Track 2 companion connection clarification (2026-12-02)

- Given the configured MCP Worker entry, when the local Cloudflare runtime starts, then `/health`, MCP initialization, tool discovery, and a synthetic companion tool call succeed without invalid service-export errors.
- Given a hosted endpoint or a developer's HTTPS tunnel, when the user adds its full `/mcp` URL as a Grok Bot custom connector, then in-app tool discovery and invocation are the required connection evidence; a health check alone is insufficient. **In-app validation remains pending.**
- Given only the companion connector, when the user reads setup instructions, then they are told that no archive upload, native Bitwarden Settings entry, secure pairing card, or native browser autofill is supplied by this connection. The current unauthenticated endpoint accepts only synthetic non-secret demonstrations.
- Given either pairing guidance or a caller-supplied connection state, when the companion returns its result, then it marks the response as guidance only, native autofill unavailable, and any supplied state as unverified rather than reporting a live vault connection.
- Given a public MCP request, when its streamed body crosses 65,536 UTF-8 bytes, then the Worker cancels reading and returns a fixed HTTP 413 error without echoing any request field, even when Content-Length is absent or understated. A valid request exactly at the limit succeeds, including a multibyte character split across chunks; an unreadable or invalid UTF-8 body receives a fixed HTTP 400 error.

Decision status: **DRAFT v4 — proposed acceptance specification.** Target scenarios remain verification obligations; local executable qualification and its limits are recorded in US-20, section 13.7 and the handoff. Production scenarios assume the SEC-2 approval-profile gate has been satisfied; stock `aac` tests use sample credentials and establish compatibility limitations only. Native scenarios use the [receiver-owned credential and opaque-controller profile](spec/13-extension-autofill-profile.md); the local sealed implementation covers only the bounded surfaces recorded in section 13.7, with production/fill gates still open.

### Relay lifecycle regression acceptance

- Given verification or registration is pending, When the socket closes or its original authentication deadline expires, Then late completions cannot reopen it or retain a fingerprint reservation.
- Given IP admission fails after a socket is accepted, When the upgrade finishes, Then the socket is closed and the caller receives a fixed unavailable response.
- Given a coordinator call is stalled, When more than 16 client messages are pending on one connection, Then the relay closes that connection before retaining another frame; internal delivery remains reentrant.

## US-1 Connect Bitwarden [M]

These retained native adapter/card cases qualify internal pairing compatibility. The default product setup is US-26: open the owner webpage without local installation or copied tokens; US-27 is the explicit persistent local CLI option.

As an owner, I want to connect Bitwarden once so agents can sign in with my approval.
- AC-1.1 Given Bitwarden is not connected and the user said they use Bitwarden, When the agent calls `RequestBitwardenConnect`, Then a Connect card is shown, the tool returns `{ok:true,status:"card_shown"}` and the turn is NOT ended.
- AC-1.2 Given the card is shown and the managed relay has a fresh authenticated online presence result, When the user starts the UserClient, pastes the PSK token in the secure field and submits, Then the Noise handshake completes, connection state becomes `connected`, the agent is auto-resumed, and status reports `user_client_online:true`. With a healthy stock relay without presence, pairing still succeeds and status reports `user_client_online:null`; no synchronous presence call is required.
- AC-1.3 Given a connection already exists in state `connected`, When `RequestBitwardenConnect` is called, Then no card is shown and result is `{ok:true,status:"already_connected"}`.
- AC-1.4 Given the token is invalid/expired, When submitted, Then card shows an error, state returns to `unconnected`, audit has `connect_failed` with code `PAIRING_FAILED`, and no key material remains.
- AC-1.5 Given the user pasted the token in chat, Then the message is redacted from transcript, `connect` is not attempted with it, and the agent tells the user to generate a new token and use the card.
- AC-1.6 Given `declined` preference true, When connect succeeds, Then `declined` becomes false.

- AC-1.7 Given invalid-token pairing left an `unconnected` metadata row, When the owner retries with a new valid token, Then the same owner-bound row is reused with fresh keys/generation, no uniqueness error occurs, and late responses from the abandoned attempt cannot complete pairing.

## US-2 Status check [M]
As an agent, I need routing guidance at a sign-in page.
- AC-2.1 Given bitwarden connected & online, 1Password not connected, When `GetCredentialProviderStatus` is called, Then `route` = `use_provider:bitwarden`.
- AC-2.2 Given both connected and preferred_provider=bitwarden, Then route = `use_provider:bitwarden`; if preferred is null, Then route = `use_provider:onepassword` (existing behaviour wins).
- AC-2.3 Given bitwarden connected but UserClient offline, Then bitwarden state `degraded`, guidance `wait_user_client`, route falls to `secure_form` unless 1Password usable.
- AC-2.4 Given nothing connected and no preference, When status is requested, Then route=`offer_connect:bitwarden` only if the user previously stated they use Bitwarden and did not decline; otherwise route=`secure_form` (there is no separate `offer` field).
- AC-2.5 The result never contains usernames, titles, sites, fingerprints, tokens (schema test + canary).
- AC-2.6 Latency p95 <= 300 ms with 1000 concurrent calls.

## US-3 Request logins [M]
- AC-3.1 Given connected+online and the sign-in page open at `https://accounts.example.com/login`, When `RequestBitwardenLogins{goal, logins:[{website:"https://accounts.example.com", reason}]}` is called, Then result is `status:"pending_approval"` with one `entry_id` `bwg_*` in state `pending`, and one `credential-request` with `query.domain="accounts.example.com"` is sent.
- AC-3.2 Given 6 logins, Then `INVALID_ARGUMENT` (max 5) and nothing is sent.
- AC-3.3 Given a `website` that is not https, Then `INSECURE_ORIGIN`.
- AC-3.4 Given the active tab host differs from `website` host and was not navigated to in this task, Then `HOST_MISMATCH` (SEC-13).
- AC-3.5 Given the Fake UserClient explicitly returns ambiguity, Then grant state `ambiguous`, code `CREDENTIAL_AMBIGUOUS`, and the agent may retry with keywords producing a `search` query. Given stock `aac v0.11.0` returns not-found for multiple matches, Then expose `CREDENTIAL_NOT_FOUND`; the adapter SHALL NOT claim it recovered ambiguity from a collapsed error (G-02).
- AC-3.6 Given 3 pending requests exist, Then new request returns `RATE_LIMITED` with `retry_after_s`.

## US-4 Approve / deny in Bitwarden [M]
- AC-4.1 Given a pending request, When the user approves in a validated UserClient profile, Then within NFR-1 the grant becomes `granted`, the receiver holds the credential in transient memory and the controller receives only its correlated opaque grant/expiry, and its metadata-only approval notification is queued immediately without waiting for other grants; fields follow §6.4 and include no credential values.
- AC-4.2 When the user denies, Then grant `denied`, code `APPROVAL_DENIED`; the agent MUST NOT re-request the same site in the same task without the user asking; audit records `denied`.
- AC-4.3 When no response in 180 s, Then `timed_out`, code `APPROVAL_TIMEOUT`, request abandoned (new `requestId` needed to retry [V protocol 5.3]).
- AC-4.4 Given a batch of 3 where user approves 2 and denies 1, Then each decision emits its own notification and the approved grants can be filled while others remain pending; a batch summary is optional and cannot delay individual notifications.
- AC-4.5 Given the item is not found, Then `CREDENTIAL_NOT_FOUND`.
- AC-4.6 Given a UserClient explicitly reports locked, Then `USER_CLIENT_LOCKED` and the agent advises the user to unlock or falls back. Given stock `aac v0.11.0` has a cached invalid session and reports not-found, Then `CREDENTIAL_NOT_FOUND`; do not promise an unlock prompt or infer vault state (G-02).
- AC-4.7 Given an approval timeout of 600 s, When one grant is approved at time 0 and another remains pending, Then the first grant's notification is delivered independently; at its 300 s TTL it expires even though the batch is unfinished, and any delayed notification reports the current expired revision.
- AC-4.8 Given a notification is delivered twice or an older revision arrives after expiry, When the runtime processes it, Then one logical update is applied and an expired/revoked grant is not presented as usable.

## US-5 Fill and submit [M]
- AC-5.1 Given grant `granted`, active tab origin == grant origin, form present, When `FillCredential{entry_id, site}`, Then the form is filled and submitted, result `{ok:true,submitted:true,fields_filled:["username","password"]}` and the result contains no values.
- AC-5.2 Given the page requires username first then password (two-step), When canonical `mode:"login"` privately selects and acknowledges the clean username stage before the password stage, Then each stage is a distinct single-dispatch receiver operation chained under the original absolute TTL; password completion consumes the grant. There are no public stage/completion flags, additional credential releases or approval reuse between stages.
- AC-5.3 Given active tab origin != grant origin, Then `HOST_MISMATCH`, nothing typed, grant unchanged.
- AC-5.4 Given page is a method picker ("Continue with Google"), Then `UNSUPPORTED_PAGE` with `next_action:"request_box_help"`.
- AC-5.5 Given no password field found within 5 s, Then `NO_LOGIN_FORM`.
- AC-5.6 Given submission is known not to have been attempted or accepted, When a fill ends with `submitted:false`, Then inserted credential values are cleared before agent inspection resumes, fields_filled names may be listed, and masking still applies to retained values. If an attempted submit has an uncertain outcome, Then return `SUBMISSION_UNKNOWN` and AC-5.10 applies.
- AC-5.7 Given the sign-in is accepted by the site, the tool still reports only `submitted:true` (not signed-in); agent verifies by page state.
- AC-5.8 After password/login completion, `submit:false`, or unsafe partial input, the receiver discards its owned credential buffer and entry_id becomes `consumed`; a second fill returns `GRANT_GONE`. A possible submission with a lost receipt remains `SUBMISSION_UNKNOWN`. This does not claim process-wide heap erasure.
- AC-5.9 Given two simultaneous fills reference one grant or browser target, When the first acquires the operation lock, Then the second returns `FILL_IN_PROGRESS` and only one input/submit sequence occurs; disconnect or expiry during the first prevents subsequent input.
- AC-5.10 Given the submit action was dispatched and its acknowledgment is lost, When the call times out or the controller/receiver fails, Then the grant is consumed and the result/reconciled notification is `SUBMISSION_UNKNOWN`; an owner-authorized repeat call returns the same error with `next_action:ask_user`, not `GRANT_GONE` or a re-request instruction. No automatic submission retry occurs.
- AC-5.11 Given the page changes document, frame or focused input after validation, When typing would begin, Then the old operation is fenced off and no credential is inserted into the replacement target.
- AC-5.12 Given an owner-scoped durable `SUBMISSION_UNKNOWN` result and a missing, wrong-build or restarted receiver, When the owner-authorized call is repeated, Then the Tool Service returns the stored `SUBMISSION_UNKNOWN` with `next_action:ask_user` before receiver capability/epoch/expiry checks, performs no receiver operation, and does not recommend Secure Form or another credential request. A foreign caller still receives `GRANT_GONE` without learning that result.
- AC-5.13 Given a new managed page whose eligible same-origin child frame receiver initializes after the top document, When the Browser Host creates a fill target, Then it waits within the five-second initialization window before selecting and binding the frame/document. If readiness expires, target creation refuses before any credential request or input; unsafe, ambiguous and invalid-focus targets remain refused.

## US-6 Grant expiry [M]
- AC-6.1 Given a grant older than TTL, Then `GRANT_EXPIRED`; credential already zeroized (verified by memory-scan test); agent calls `RequestBitwardenLogins` again.
- AC-6.2 Given receiver or controller restarted between grant and fill without unresolved submission intent, Then `GRANT_GONE`; unresolved submission intent instead follows AC-5.10.
- AC-6.3 Given the conversation ended, Then all its grants are zeroized within 60 s.
- AC-6.4 Given pending and granted metadata existed before a receiver/controller restart, When reconciliation runs, Then pending requests become unavailable and lost granted credentials return `GRANT_GONE` unless unresolved submission intent requires `SUBMISSION_UNKNOWN`; notifications reflect current state, old receiver epochs are fenced and no request is resent.

## US-7 Disconnect / revoke [M]
- AC-7.1 Given connected with cleanup acknowledgments available, When the user clicks Disconnect in Settings, Then new work is fenced immediately and within 5 s state becomes `disconnected`, keys are deleted, receiver grants zeroized, audit records `disconnected` and status shows `not_connected`; missing acknowledgment follows AC-7.5.
- AC-7.2 Given the user stops/revokes in Bitwarden (UserClient removes pairing), When the next request fails authentication 3 times, Then state `revoked`, status guidance `reconnect`, user notified once.
- AC-7.3 Given revoked, When `RequestBitwardenLogins` is called, Then `CONNECTION_REVOKED`.
- AC-7.4 Disconnect never requires an agent tool; agents asked to disconnect reply with the settings path (mirrors 1Password).

- AC-7.5 Given the receiver/controller is unreachable during Disconnect, When 5 s elapse without verified cleanup, Then requests/fills remain fenced, Settings reports cleanup pending, the missed deadline raises an alert, and no success/verified-erasure result is returned. The operation completes only after acknowledged cleanup; restored records cannot clear the fence implicitly.

## US-8 Sign-up with generated password saved to Bitwarden [P2]
- AC-8.1 Given connected, D-3 available and a versioned create protocol is approved, When `RequestBitwardenSaveLogin{site, username_ref, password_rules, collection_hint}` is called with an owner-bound Secure Form reference, Then the receiver resolves the username through reviewed receiver-only secure ingress and generates a password meeting rules, the UserClient asks the user to approve creating the item, and on confirmed creation a metadata event reports outcome `created` with the grant in state `granted`; tool input/output contains neither credential value.
- AC-8.2 Then `FillCredential{entry_id, mode:"fill_new_password"}` fills username + password (+ confirm-password field if present) and submits.
- AC-8.3 Given a generated password has never been submitted, When an authorized regeneration request is made, Then replacement requires the P2 protocol's approved vault-update behavior and a new human approval. Given any submission was attempted, including an uncertain result, Then refuse regeneration with `SIGNUP_ALREADY_COMPLETED` and ask the user to resolve the account state; page text alone cannot prove that no account exists. This code means regeneration is no longer safe, not proof of completed registration.
- AC-8.4 Given D-3 unavailable, Then `FEATURE_UNAVAILABLE` and `next_action:"use_vault_save_login"`.
- AC-8.5 Given the user denies the save, nothing is created and no password is typed.

## US-9 TOTP fill [P2]
- AC-9.1 Given a granted credential with `totp` (pre-computed 6–8 digit code, `otpauth://` URI, or bare Base32 secret — G-03) and a page asking for a code, When `FillCredential{mode:"totp_only"}`, Then the current code is typed and submitted; result has no code.
- AC-9.2 Given no TOTP on the item or an unrecognized `totp` string format, Then fail closed with `TOTP_UNAVAILABLE` (never type raw seed strings into the form).
- AC-9.3 Given an `otpauth://` URI or bare Base32 secret, Then the receiver computes the code locally using RFC 6238 (defaulting to SHA-1, 6 digits, 30 s step for bare Base32); if less than 3 s remain in the window it waits for the next window.

## US-10 Self-hosted / EU server [M]
- AC-10.1 Given the user's Bitwarden client is configured for a self-hosted or EU server, When pairing and approving, Then behaviour is identical; Grok Bot stores no vault server URL (field `server_env` null).
- AC-10.2 Given a custom relay URL is configured (`relay_url`), Then the receiver connects to it using TLS (`wss://`) only.
- AC-10.3 Given the relay is unreachable, Then state `degraded`, error `RELAY_UNAVAILABLE`, and automatic reconnect with backoff.

## US-11 Multiple accounts [P2]
- AC-11.1 Given two connections ("Personal", "Salir bot"), When `RequestBitwardenLogins` omits `connection_id`, Then `CONNECTION_AMBIGUOUS` with labels.
- AC-11.2 Given `connection_id` is given, Then the request goes only to that connection.
- AC-11.3 Disconnecting one leaves the other intact.

## US-12 Routine / headless run [M]
- AC-12.1 Given a scheduled routine needs a login and no human is available, When `RequestBitwardenLogins` is called, Then after NFR-4 timeout the result is `APPROVAL_TIMEOUT` and the routine's fallback path (message the user / skip) runs; no credential was released.
- AC-12.2 Given UserClient offline at call time (when relay presence extension is active per G-01), Then immediate `USER_CLIENT_OFFLINE` (no wait) with `retryable:true`; on stock Protocol v0 relay without presence, degrades to `APPROVAL_TIMEOUT` with guidance to check UserClient.
- AC-12.3 Given a routine ran yesterday with an approval, Then today it requires a new approval (no cross-run grant reuse).
- AC-12.4 Status for routines says whether a human-approval path exists; the routine author is warned at creation if it depends on Bitwarden (provider requires attendance).

## US-13 Preference [M]
- AC-13.1 When user says "I don't use Bitwarden", agent calls `SetBitwardenPreference{declined:true}`; status then has guidance `do_not_offer`.
- AC-13.2 Setting is per user across devices.
- AC-13.3 Given both providers are usable, When the owner selects Bitwarden in Settings, Then exactly one per-user preference is stored and status routes to Bitwarden; clearing the choice restores the existing 1Password tie-breaker. Another user's preference and an agent's tool parameters cannot alter the choice.
- AC-13.4 Given the provisional SEC-11 policy fixture, When five distinct denials occur in a sliding 600 s window, Then new requests return `RATE_LIMITED` with remaining `retry_after_s` for a 600 s pause and the owner is notified once. Duplicate events do not increment the count; timeout/not-found/locked errors do not count. At expiry or an authenticated owner Resume, the pause and count clear; an agent cannot resume it.

## US-14 Audit [M]
- AC-14.1 After a full flow (connect, request, approve, fill, disconnect) the audit log contains exactly the events in `07-architecture.md` 7.6 with no secret fields.
- AC-14.2 The user can view the log in Settings; entries older than 90 days are deleted.

## US-15 Security regression [M]
- AC-15.1 The canary test (T-SEC-01) shows zero occurrences of canary secrets in agent-visible channels across all flows, including failure and crash paths.
- AC-15.2 Agent attempts to read controller/receiver memory, browser profile or privileged channel via Shell fail (T-SEC-05).
- AC-15.3 A malicious page that instructs the agent to request a login for another domain is blocked (T-SEC-06).
- AC-15.4 Given a grant owned by another user, conversation or agent, When fill, repick or cancel references its ID, Then `GRANT_GONE` and no request/input/state change or foreign metadata occurs; an inaccessible connection returns `NOT_CONNECTED`.
- AC-15.5 Given a credential remains in an input after `submit:false`, failed submission or a fill exception, When screenshots, DOM or accessibility snapshots are requested before/during/after fill, Then values are redacted; if cleanup fails, document inspection remains withheld until the affected document is discarded.
- AC-15.6 Given a password-like text/search input, textarea, hidden/disabled field or GET-method credential form, When fill is requested, Then `UNSUPPORTED_PAGE` and no credential is typed or sent. A cross-origin form destination returns `HOST_MISMATCH`; a non-HTTPS destination returns `INSECURE_ORIGIN`, also before input. A same-origin HTTPS POST is not rejected merely because its body uses ordinary form encoding.
- AC-15.7 Given a stock or unknown UserClient profile with timed auto-approval available, When native real-vault activation is evaluated, Then activation remains disabled; a request reaching the unsupported profile returns `APPROVAL_POLICY_UNVERIFIED`. A fake client returning `approved:true` does not prove a fresh human action.
- AC-15.8 Given output text contains a canary credential value, When the receiver serializes metadata, Then it rejects the output locally with fixed error text; controller/backend traffic contains neither the value nor a credential dictionary, and backend allow-list validation rejects an injected extra field.
- AC-15.9 Given a denial for an origin in the current task, When an agent or page requests it again without fresh direct user authorization, Then no new protocol request is sent; trusted direct user authorization permits a new request ID and approval flow.

## US-16 Find Bitwarden login by name and use it on a web page [P2] (ADR-014)
As a Grok Bot user, I want to ask Grok Bot to find a matching login in my Bitwarden vault by name or site and use it on a specific web page, so that Grok Bot can locate the right credential without ever reading or accessing the secret until I explicitly approve the release.

- AC-16.1 Given a connection with default settings (`allow_item_name_discovery: false`), When the agent calls `SearchBitwardenItems`, Then the Tool Service returns `FEATURE_DISABLED` without querying the UserClient.
- AC-16.2 Given `allow_item_name_discovery: true` on a connection paired with a UserClient that supports `credential-discover`, When the agent calls `SearchBitwardenItems{query:"acme"}`, Then the response contains at most 10 items, each strictly shaped as `{ item_ref: "bwi_<ULID>", name, hosts[] }` with zero usernames, passwords, TOTP, notes, URI paths/queries, or raw Bitwarden `credentialId` (verified by T-SEC-01 canary test).
- AC-16.3 Given `allow_item_name_discovery: true` on a stock Protocol v0 UserClient (`aac listen` v0.11.0 without `credential-discover`), When the agent calls `SearchBitwardenItems`, Then the Tool Service returns `FEATURE_UNAVAILABLE` and the agent falls back to `RequestBitwardenLogins` using `website` and `keywords`.
- AC-16.4 Given an `item_ref` returned by `SearchBitwardenItems`, When the agent navigates to the target web page and calls `RequestBitwardenLogins` with `{ website, reason, item_ref }`, Then the receiver resolves `item_ref` internally to the target item, requests fresh explicit human approval in Bitwarden (`SEC-2`), and upon approval issues a workflow-bound Grant (`bwg_<ULID>`, default 300 s, maximum 900 s original absolute TTL); `FillCredential` clears DOM residue after each step and discards the receiver item on completion or expiry.
- AC-16.5 Given an `item_ref` from another user, conversation, or agent, or an expired `item_ref` (`> 300 s`), When passed to `RequestBitwardenLogins`, Then the Tool Service rejects the item without leaking existence or metadata; and if `website` fails `SEC-6`/`SEC-7` origin validation, the receiver discards the credential with `HOST_MISMATCH` even when `item_ref` matched.

## US-17 Local authenticated relay [M / PR-04]
- AC-17.1 Given two synthetic Ed25519 peers using the unchanged `/ws` URL, When each signs its own relay challenge and sends an opaque message, Then the recipient receives the exact payload and verified sender fingerprint across the real Worker and fingerprint coordinators; a supplied source field does not override authentication.
- AC-17.2 Given a decoded payload of 65,535 bytes, When it is carried in the larger upstream JSON envelope, Then it is forwarded intact; malformed byte values, oversized payloads, oversized envelopes and pre-authentication sends close the session without reflecting input into diagnostics.
- AC-17.3 Given five live authenticated sockets for one fingerprint, When a sixth authenticates, Then it is closed; after a prior socket closes, a replacement can register. The independent IP admission actor counts unverified sockets toward the twenty/IP cap.
- AC-17.4 Given saved socket attachments and coordinator budgets, When gateway/coordinator instances are reconstructed, Then authentication and rate usage remain enforced. This scenario verifies state restoration; deployed host eviction requires a separate run before any production hibernation claim.
- AC-17.5 Given a timed-out challenge, replayed proof or unauthenticated Send, When its gateway handles the event/alarm, Then it closes without creating a verified fingerprint registration. Alarm diagnostics contain only the stable event name and active-socket count.
- AC-17.6 Given one temporarily unreachable fan-out target, When another healthy socket shares the destination fingerprint, Then the healthy socket still receives the payload and uncertain reachability does not free an active slot. Confirmed dead sockets are removed, including failed socket sends and abnormal closes.
- AC-17.7 Given default or production relay configuration, When a WebSocket upgrade is requested, Then the router returns 503; explicit local configuration enables synthetic relay testing only. Public requests cannot reach internal admission, registration or delivery routes.

## US-18 Extension-owned approved-item autofill [M; TOTP/create/discovery remain P2]
As an owner, I want my approved Bitwarden login filled by a restricted browser receiver while the agent and host controller receive only bounded metadata.

These scenarios implement [the proposed extension profile](spec/13-extension-autofill-profile.md#134-requirements-and-acceptance-mapping). They are planned acceptance obligations, not executed results; US-17 covers the merged relay slice.

- AC-18.1 Given a missing, wrong-build, incompatible or failed-initialization receiver, When a new credential request or live fill dispatch is attempted, Then `FEATURE_UNAVAILABLE` is returned before credential release/input, and no raw-CDP, CLI-output or full-vault extension fallback starts. A repeated call for durable submission uncertainty follows AC-5.12 before this capability gate.
- AC-18.2 Given two agents of one owner with distinct authenticated conversation/browser contexts and a reviewed multiplexing capability, When they request through the user's single connection, Then one authoritative user/connection transport/key epoch serves independent isolated receiver subcontexts and grants with no copied Noise state or implicit ownership transfer. Each request/fill checks its full owner tuple and subcontext; model-chosen contexts, substituted artifacts and stale epochs fail closed. Actual managed-browser multiplexing, key bootstrap and private-channel/tab/observation isolation require recorded evidence; absence returns `FEATURE_UNAVAILABLE`, not a per-bot connection or silently serialized MVP.
- AC-18.3 Given one synthetic item freshly approved in the UserClient, When the receiver decrypts it, Then only the receiver/browser fill boundary holds values; controller, backend, relay, tool and model captures contain only allowed opaque grant, absolute expiry and outcome metadata.
- AC-18.4 Given a timed-cache, standing, replayed or wrong-request approval, When release authorization is evaluated, Then the profile refuses it with `APPROVAL_POLICY_UNVERIFIED`; each new release or routine requires a new human decision.
- AC-18.5 Given duplicate, reordered, foreign or obsolete-epoch decisions, When status/notifications are processed, Then only matching full owner tuple/subcontext/request/entry/transport-epoch/current revisions change state; final states stop automatic polling/re-requesting, and denial still requires fresh direct owner authorization before retry.
- AC-18.6 Given concurrent screenshots, DOM/accessibility snapshots, event listeners, Shell/profile access or CDP attachment attempts, When fill starts, Then the broker excludes those observations before receiver input and retains exclusion until cleanup is verified.
- AC-18.7 Given a live grant and original absolute expiry, When each receiver input/submit is attempted, Then session epoch, real Chrome tab ID, document generation, frame, exact HTTPS origin, safe fields and form destination are revalidated. Only a privately chained clean acknowledged username stage retains the released item for the same login workflow under that deadline; navigation, focus, revoke and expiry races cannot redirect input.
- AC-18.8 Given a unique fill operation, When dispatch is attempted, Then durable intent precedes dispatch and receiver replay returns its recorded bounded outcome or an unavailable result without repeated input/submit. If submission may have occurred and acknowledgment is lost, Then the grant is consumed with `SUBMISSION_UNKNOWN`/`ask_user`, including after restart; no automatic retry occurs.
- AC-18.9 Given `submit:false`, rejected/SPA submission, hidden residual fields, cleanup failure or worker loss, When the operation ends, Then inspection resumes only after inserted values are confirmed cleared; unavailable cleanup receipts keep observations blocked and teardown causes browser quarantine/discard rather than model control.
- AC-18.10 Given two live receiver subcontexts, When one completes, expires, is cancelled, ends its conversation or loses only its operation context/browser, Then only its items/references/request IDs are invalidated and the other subcontext's grants, transport ownership and observation fences remain independent. When whole-connection disconnect/revoke or authoritative receiver transport/controller restart occurs, Then every subcontext in that epoch is fenced before further work. No plaintext is restored from storage; remote cleanup uncertainty retains only minimal encrypted recovery material and never reports verified erasure.
- AC-18.11 Given a receiver receipt reporting submission, When the Tool Service returns the result, Then only allow-listed outcomes are returned and neither receipt nor `submitted:true` claims sign-in; a subsequent site-specific check verifies authentication after cleanup.
- AC-18.12 Given metadata discovery enabled under its existing P2 capability, When an item is found/selected, Then raw mappings remain receiver-only, existing opt-in/10-item/30-query-hour/300-second ownership rules apply, and selection bypasses neither fresh approval nor origin checks.


## PR-08a qualification evidence for US-18

The local proof implements a bounded portion of AC-18.1/2/3/5/10: browser-safe codec execution, explicit unsupported capabilities, strict opaque commands, per-grant context checks, transient sample-item receipt and forced authoritative worker restart. It also distinguishes a real numeric Chrome tab ID from its CDP target string. It does **not** close production capability/approval/bootstrap gates or AC-18.6..9/11's actual fill, observation exclusion, durable submission and cleanup requirements. Its synthetic grant state is not evidence of a human decision. Required automated local outcome: two encrypted sample requests across actual MV3 stop/start, old epoch/handle rejected, separate contexts isolated, and zero canary credential values in controller receipts. Tests require Chromium and fail rather than silently skip when it is missing.

## US-19 Managed presence and bounded retention [M]

- AC-19.1 Given no Cloudflare-verified client certificate, an unknown certificate/controller, invalid signature or an owner outside the configured allowlist, When controller registration is attempted, Then no binding is installed and no peer existence is disclosed; caller-supplied certificate headers do not establish mTLS.
- AC-19.2 Given a valid controller command, When it registers its receiver/peer/connection/epoch, Then registration requires that exact receiver's completed Ed25519 authentication and `SHA256(AuthChallenge)` relay-session binding; a socket alone or a different session hash is insufficient.
- AC-19.3 Given registered receiver authority, When its canonical `PeerStatus` query names the paired peer, Then the reply preserves profile/request ID/fingerprint and reports `online:true` if any verified gateway is live, `online:false` only for confirmed absence, and no response for unknown reachability. An unregistered peer query closes with fixed policy code 1008 without querying that peer.
- AC-19.4 Given a stalled gateway or authority RPC, When presence or session proof is checked, Then at most five gateway probes run concurrently with a two-second overall probe deadline and each complete receiver query has a four-second server deadline inside the five-second client deadline. A healthy gateway may establish presence immediately; uncertainty cannot block subsequent receiver traffic, and late positive/denied results cannot send a reply or close the socket.
- AC-19.5 Given a 90-second binding lease, When it expires, is revoked, or its whole-connection epoch is explicitly replaced, Then old receiver sessions cannot query. Revocation generation survives lease expiry/reconstruction; renewal preserves generation/epoch/session, rotation requires a higher generation and fresh epoch/authenticated relay session, and no operation subcontext implicitly rotates the connection.
- AC-19.6 Given repeated control nonces, query IDs or exhausted budgets, When a command/query arrives, Then replay/budget limits are enforced across reconstruction: 60 registration/renewal commands/connection/60 seconds, existing IP/fingerprint message budgets, bounded 90-second query-ID history and an 8-KiB streamed control-body ceiling. A matching fresh monotonic revocation remains available at registration-budget exhaustion; ownership, generation and replay checks still apply and nonce storage remains bounded.
- AC-19.7 Given retained D1 metadata exceeding fifty eligible rows in a table, When the actual daily scheduled handler runs, Then it continues native repository batches of at most fifty rows per retained table until no full batch remains, preserves active grants/revocation evidence, cascades outbox cleanup for deleted grants, and writes only aggregate retention timestamp/counts to KV with a two-day TTL. Storage/cache failures expose fixed metadata errors, invalidate stale job health where possible, and never leak SQL or bindings. Earlier committed batches survive a later failure for the next run; this does not implement a 45-second presence cache or qualify production capacity.
- AC-19.8 Given production defaults or missing provisioning/activation evidence, When native use is attempted, Then WebSocket upgrades remain disabled and empty controller trust configuration grants no authority. Local synthetic tests are explicitly distinguished from real Cloudflare mTLS deployment and real-vault approval evidence.

- AC-19.9 Given an authenticated guard command, When it reaches the connection Durable Object, Then the signed controller, user, connection and audience must match the registered owner and its signed time must be within thirty seconds. Foreign or unregistered commands cannot mutate policy/outcomes or read diagnostics. A revoked binding refuses new checks while its owner may still report outcomes, change policy and inspect diagnostics.
- AC-19.10 Given 128 ordinary live guard nonce slots plus one reserved stop slot, When the owner activates the kill switch during ordinary command saturation, Then its fresh authenticated stop is accepted without evicting valid evidence. Clearing the switch requires ordinary capacity; with all 129 slots occupied the switch is already active and further admission is refused. Replayed nonces are refused across reconstruction, and future-issued command nonces remain retained through their complete signed validity horizon. Nonce reservation and guard writes commit or roll back together; a failed stop/outcome write leaves the prior nonce budget and guard state intact so its exact command may retry within the original validity window.
- AC-19.11 Given old and active denial scopes, When outcomes or diagnostics compact storage, Then active backoffs remain enforced and a scope is removed only after both backoff expiry and ten minutes since its last denial.
- AC-19.12 Given more than 100 sanitized tail events, When OTLP exports run, Then requests contain at most 100 events each, shared endpoint/timeout/error controls remain enforced, and only successful chunks contribute to the exported count. A six-event fixture uses one request and a 201-event fixture uses three; these local call counts do not establish production throughput.
- AC-19.13 Given a failed unconnected pairing older than 24 hours without key or receiver-session rows, When retention runs, Then its ID is tombstoned and metadata deleted atomically, a new ID can reuse its label, and the old ID cannot be recreated. Recent pairings and pairings with retained key or receiver-session state survive.

## Operator acceptance: verified Worker promotion

- Given the automatic dry-run, When verification executes, Then no deployment environment, reviewer approval, environment resource variables or Cloudflare token is needed; synthetic IDs do not claim real provisioning.
- Given reviewed Worker sources, When a dry-run build completes, Then a manifest binds the exact source SHA, the fixed Worker bundles and staging asset inventory, sizes and SHA-256 digests without deployment credentials.
- Given tampered, foreign-SHA, extra-file, symlink, escaped-path, duplicate or wrong-size artifacts, When the actual workflow verifier runs, Then it rejects before generating usable promotion configs or receiving a deployment token.
- Given successful push CI on the current main commit, When automatic verification and dry-run succeed, Then staging publishes and tests the hosted journey and homepage without a deployment approval.
- Given a maintainer starts Deploy from `main`, When the selected SHA still heads `main` and its latest push CI succeeded, Then the same verification, build, dry run, publication and smoke checks run for staging. The operator cannot override the source or select production.
- Given a different ref, a superseded commit or missing, pending or failed push CI, When an operator requests a staging deployment, Then no publication occurs. A manually started CI run cannot substitute for push CI.
- Given successful release assembly, When a stable version tag resolves to its exact main commit with green push CI and production is provisioned, Then production publishes the Workers automatically. Ordinary pushes and prereleases do not qualify.
- Given a publication, When the source, live ref, dry-run digest, environment IDs or main-only deployment policy do not match, Then publication fails closed.
- Given a verified artifact, When the fresh job publishes, Then it runs no repository install/test/build or artifact-supplied hook, uses pinned Wrangler with workflow-owned configs and `--no-bundle`, retains native activation OFF and performs no implicit remote SQL migration.
- Given merged managed presence and retention handlers, When trusted promotion configs are generated, Then all three DO classes/migrations, D1/KV and daily Cron are preserved; presence roots default deny and are accepted only from validated selected-environment variables. Incomplete/malformed roots, private-key fields, noncanonical/non-HTTPS audience and duplicate JSON keys are rejected; dry-run always emits no presence authority.
- Given a fresh runner with separate workspace and toolchain directories, When shared promotion setup runs, Then the actual toolchain directory contains the pinned Node/Wrangler configuration, installation and final commands use that directory, and trust is limited to the generated toolchain while project environment export remains disabled.

## Developer workflow — offline secret scanners

As a contributor, I want normal commits and pushes to reject accidental credentials before publication without transmitting or exposing candidates.

- Given a synthetic credential staged in Git, including a formatter-restaged file, When normal pre-commit runs, Then both real pinned scanners block it and output contains no candidate or candidate-bearing filename. Untracked content and unstaged working-tree bytes are excluded by the scanner.
- Given a credential in an outgoing intermediate commit, merge-only change or commit message, When pre-push runs with actual Git ref stdin, Then it blocks even if the current tree is clean; new branches scan all reachable history, while deleted refs add no content.
- Given unavailable tools, malformed reports, unknown remote ancestry or a scanner error, When a hook runs, Then it fails closed with fixed status/counts and no raw diagnostics.
- Given a published fixture allowance, When its rule, path or candidate value changes, Then the changed finding blocks. A staged symlink is scanned as target text without reading its external target. Private TMPDIR scratch state is cleaned after each run.

- Given malformed indexed source or credential-bearing unstaged diagnostics, When a hook check fails, Then both output streams stay private and later checks do not run. Native staged formatting preserves unstaged edits, respects configured ignores and temporary Git indexes, and never follows working-tree symlink targets.

Evidence is the installed-hook and real-scanner outcomes plus failure/allowance tests; see [scanner architecture and limitations](adr/0019-offline-secret-scanners-in-git-hooks.md). These checks do not replace fresh human approval or runtime canary gates.

## Maintainer workflow — first-candidate proposals

As a maintainer, I want a reviewed draft candidate proposal before any public binary or extension publication.

- Given an empty manifest and no recorded release, When the actual pinned upstream strategy runs, Then it proposes `0.1.0-rc.1` as a draft; a recorded RC advances only its canonical positive counter for fixes, features and breaking inputs.
- Given a stable/different-window manifest, unsupported policy shape, human `Release-As` footer or applicable merged-PR override, When qualification runs, Then it blocks. The actual supported CLI SHALL prove that a workflow-owned frozen RC wins even if mutable metadata supplies a stable override after read-only validation.
- Given tampered/extra/symlink tool inputs, a stale main SHA, failed tool installation or CLI error, When a proposal is attempted, Then it fails with fixed diagnostics. Source checkout/tests and tool installation SHALL run without write identity; only the final tool-only step receives that identity.
- Given the current GitHub bot-PR restriction, When the write step reaches PR creation, Then the permission failure remains visible and no setting changes automatically. Given passing local qualification, Then no real GitHub write is inferred from synthetic SCM evidence.
- Given the proposal-only pipeline, When it succeeds, Then it creates/updates only a draft RC PR and no tag, GitHub Release or public asset. Publishing, stable graduation and native activation require their separate artifact/security approvals; only the qualified proposal command may run.

[The candidate runbook](architecture/release-candidates.md) records the current restriction, exact tool qualification and remaining publication gates.

## Release page — clear downloads

As someone downloading a release, I want to see what changed and which file to take without reading build records.

- Given a tagged candidate, When release assembly drafts the release, Then its title is `Grok Bot Bitwarden v<version>`, its notes start with a release-candidate warning, then this version's changelog, a downloads table naming every published file, and the `sha256sum --check --ignore-missing SHA256SUMS` command.
- Given the merged build outputs, When they are packaged, Then the release holds seven files: a ZIP per Linux architecture (both executables at mode 0755, `LICENSE`, `THIRD_PARTY_NOTICES.txt` in one versioned folder), the browser extension ZIP, the companion plugin ZIP, one compliance ZIP holding every other build record, provenance whose subjects are those five ZIPs, and `SHA256SUMS`. Packaging the same outputs twice gives byte-identical files.
- Given a malformed version, a missing executable, an existing output folder or a version with no changelog section, When packaging or notes generation runs, Then it stops before a draft is created.

## Release acceptance — complete standalone artifact inventory

These are publication-readiness requirements; no binary publication job is implemented by this documentation change.

- Given a standalone Bun executable and a passing npm license report, When release readiness is reviewed, Then the npm result alone does not close licensing: the actual embedded runtime and architecture-specific artifact inventory must also be qualified.
- Given an incomplete notice/source/relink package, When a binary release is proposed, Then publication remains pending; the owner-selected qualification direction does not make an incomplete package ready for distribution.
- Given the browser receiver ZIP or a separately installed development tool, When inventories are prepared, Then their actual distributed contents are recorded separately rather than inheriting an executable's or development tool's license conclusion.
- Given the owner-selected narrow runtime exception, When a maintainer reviews its scope, Then it applies only to actual native components embedded by pinned Bun 1.4.5 in the standalone controller/Browser Host and authority executables, conditional on completed qualification; application/npm dependencies, receiver contents, unrelated runtimes and unreviewed upgrades are excluded.
- Given the current runtime proposal, When a maintainer reads its status, Then it identifies the exact verified inputs, outstanding evidence and recorded owner selection without altering accepted architecture records or the npm dependency allowlist, and does not treat the repository decision as a waiver of external marketplace terms.

Evidence and limits are recorded in the [standalone distribution report](analysis/standalone-bun-runtime-distribution.md) and [proposed decision](adr/0022-standalone-runtime-distribution-policy.md).

## US-20 Functional local receiver enrollment and opaque controller [M]

- AC-20.1 Given separately launched local authority and Browser Host roles, When management provisions random pairing material and enrolls the actual receiver recipient/artifact, Then ordinary controller commands cannot provision, enroll, change trust roots or receive plaintext keys; a controller-supplied recipient is refused.
- AC-20.2 Given a signed recipient-bound capsule, When any signature, owner, connection, epoch, nonce, recipient, generation, purpose, version or deadline changes, Then opening fails without readiness or fallback. A consumed or expired offer cannot mint another capsule.
- AC-20.3 Given an opened capsule, When the initial receiver-signed encrypted Noise checkpoint is committed, Then the authority atomically removes persisted PSK/cached capsule and returns a signed acknowledgment; readiness is false until acknowledgment. A lost acknowledgment retries that checkpoint exactly.
- AC-20.4 Given a live receiver, When controller or authority disappears, Then its monotonic live-use deadline fences it within at most five seconds of its last accepted lease. Replayed leases, expired-epoch renewal and wall-clock rollback cannot extend permission. Positive authority, receiver or metadata replies arriving after a local fence cannot bootstrap, renew, restore readiness or project a live grant; shutdown admits no new commands and shares one cleanup completion.
- AC-20.5 Given one user/connection and independently authorized conversation/agent/browser subcontexts, When requests are reserved, granted, denied, expired or cancelled, Then owner-bound state/outbox revisions remain independent; repeated pending requests reuse their handle and final decisions stop polling. A denied origin cannot be automatically re-requested; one direct owner authorization permits one fresh request only. Non-denial errors do not increment the five-denial pause policy. Context cancellation invalidates its reference and commits grant fences before remote teardown; possible submission remains terminal uncertainty. If receiver cleanup acknowledgment or local CAS is unavailable, the local profile reports cleanup uncertainty and fences the entire connection rather than preserving cancelled work. Confirmed cancellation remains confined to its context.
- AC-20.6 Given cancelled/terminal or evicted grant metadata, When intent/public handles are reused, Then the epoch refuses reuse. After management-approved new-epoch recovery of the same Noise keys, an actual delayed old encrypted approval cannot grant a new context even if the caller repeats its old intent.
- AC-20.7 Given a restored application database, When the independent authority is revoked or unavailable, Then no bootstrap, live grant or new request is authorized by the restored pointer. A GRANTED projection requires the independently tracked receiver approval, original expiry, entry/public-request/wire-request identity, connection and origin after all awaited reads; forged or extended mutable rows are fenced. The original deadline is rechecked immediately before projection, and expiry cannot erase durable possible-submission uncertainty. Epoch rotation fences old pending/granted work while preserving terminal `SUBMISSION_UNKNOWN` without replay. Owner-bound terminal outbox metadata remains deliverable after controller replacement or another context’s live-authority failure; orphaned live rows never become usable grants.
- AC-20.8 Given an unavailable remote cleanup path, When disconnect starts, Then durable local revocation precedes remote cleanup and the result preserves `cleanup_pending` without verified-erasure claims. Independent authority revoke stays available with corrupt source ciphertext or clock evidence.
- AC-20.9 Given actual standalone binaries executed from empty scratch without system Bun/source SQL, When the complete local Chromium/Worker journey runs, Then request/status/events/cancel/recovery/disconnect work and sample credentials/PSK/raw item IDs are absent from ordinary controller IPC, logs and application SQLite. Separate authority management/receiver memory are explicitly outside that ordinary interface capture.
- AC-20.10 Given production configuration or a fill request on the original non-fill PR-08 artifact, When that slice is invoked, Then production is refused and its fill remains `FEATURE_UNAVAILABLE`. A separately qualified local fill artifact belongs to PR-09; PR-08 success does not claim stock fresh approval, hosted Grok Bot installation, observation exclusion, sign-in or permission to distribute the compiled runtime.

- AC-20.11 Given a Unix authority socket path through a symlink, another owner's directory or a non-private directory, When the daemon starts, Then it refuses the path; ordinary controller socket routes remain separate from inherited owner management pipes. This verifies filesystem ownership and permissions rather than per-process peer credentials.
- AC-20.12 Given a new ledger allocation at the 10,000-row limit, When clock-continuous expired discovery reservations are available, Then the authority removes at most 100 such reservations before checking capacity without deleting unexpired attempts, revocation tombstones or fill witnesses. If retained safety evidence fills the cap, new allocation stays refused.
- AC-20.13 Given discovery has persisted a clock-discontinuity fence, When time catches up or the daemon restarts, Then the old authority remains fenced and no management/socket reset clears it. Operator recovery preserves the original ledger, revokes old access, reconciles uncertain effects and requires a separately supervised new authority, connection, pairing and fresh owner approval; it never revives old grants.

## US-21 Local receiver login fill with safe operation recovery [M]

These are PR-09 acceptance obligations; implementation and combined qualification are tracked separately.

- AC-21.1 Given canonical `FillCredential` input, When the caller omits mode/submit, Then `login`/`true` apply, `site` remains required, unknown draft stage/completion flags are rejected and public success contains exactly `ok`, `submitted`, `fields_filled`. P2 modes remain unavailable.
- AC-21.2 Given a separately managed fresh local target, When it is first navigated, Then verified tab-scoped exact-origin network rules and additive CSP precede website scripts; actual Chrome tab/frame/document identity comes from the restricted extension sender. Existing/unfenced targets or reused fill profiles cannot be adopted. Unique visible same-origin child forms and bounded open Shadow DOM are supported with actual child/document identity; unsafe ancestors/overlap/focus, ambiguity, transformed frames and closed roots fail without input.
- AC-21.3 Given a bound approved grant, When each input/submit is attempted, Then the receiver rechecks the exact owner/context, wire request, original expiry, receiver epoch, signed independent permit, live lease, target, focus, form and destination. The host interface never receives credential values or performs raw typing. Given a page instruction requesting a different site, Then the fill-enabled request boundary refreshes its owned target and returns `HOST_MISMATCH` before any peer credential request or approval.
- AC-21.4 Given two fills or a fill and generic browser work, When they target the same managed browser, Then only one operation owns it and prior observation/input work is quiesced before credential effects. Other independently owned targets remain independent; long fill execution cannot block cancellation/revocation behind the controller serial queue.
- AC-21.5 Given actual native POST, same-origin AJAX or a delayed SPA form, When the released sample item is filled, Then real HTTPS request counters and bounded receiver metadata establish submission action. Serializing form data alone, a failed/ambiguous request or a mismatched document cannot produce `submitted:true`; no result claims signed in.
- AC-21.6 Given a username-first workflow, When its clean acknowledged stage progresses to the password form, Then only the exact chained receiver operation may continue on the retained fenced target with the same item/original expiry. Generic observations/input remain withheld and no new credential release occurs.
- AC-21.7 Given `submit:false`, partial failure, expiry or cancellation, When cleanup finishes, Then inserted DOM values/attributes are cleared or the document is confirmed destroyed. Possible submission with a missing receipt remains `SUBMISSION_UNKNOWN`; uncertain cleanup/destruction cannot reopen browser control.
- AC-21.8 Given a page that copies input into text/title/console, When input may have occurred, Then raw DOM/AX/screenshot/Runtime results remain withheld even after input fields are cleared. Final completion requires verified target discard; an intermediate username stage retains exclusion. Given a close acknowledgment with the tab still present, Then observations remain withheld while valid presence is checked for at most a provisional one second within the existing six-second request bound; only actual absence completes release, and uncertainty stays quarantined. No process-wide heap erasure or comprehensive page-memory redaction is claimed.
- AC-21.9 Given duplicate operations, lost receipts or receiver loss, When recovery runs, Then stored metadata is deduplicated and no input/submit is replayed. Restoring an actual application snapshot from before the operation cannot remove the independent witness: status/fill still report terminal uncertainty where submission was possible.
- AC-21.10 Given forged signatures, mismatched intents/fields, old epochs, extended expiry, cancelled contexts or changed documents, When a private permit/receipt is processed, Then no new input is authorized. Terminal witness and operation metadata remain recoverable, and abandoned old locks do not permanently block a fresh authorized epoch.
- AC-21.11 Given a fresh local fenced page, When it tries new dedicated/shared/service workers, popups or hostile submit/formdata/AJAX destinations, Then enforced browser policy blocks the tested escapes before input is permitted. Missing enforcement fails closed. This does not claim arbitrary non-HTTP transport or compromised-host containment.
- AC-21.12 Given actual compiled authority/controller/Browser Host processes, a real local Worker relay, genuine HTTPS and canary samples, When the complete native/AJAX/multi-step journey and failure cases run, Then ordinary IPC, logs and application files contain no sample credentials, notes, raw item IDs or pairing keys. Local proof does not qualify real Grok Bot registration, browser/Shell isolation, fresh UserClient approval or production activation.

## US-23 Local managed metadata discovery and exact-item selection [P2; RC1 local qualification]

As an owner, I want explicitly opted-in metadata search to select the intended login while keeping raw identifiers and credential values inside my authenticated receiver and peer. These local fixture obligations do not establish stock discovery support or a real Bitwarden human decision.

- AC-23.1 Given an unknown/stock profile or unavailable independent authority, When search is called, Then `FEATURE_UNAVAILABLE` is returned before any managed capability/search frame. Given an explicitly configured disabled profile, Then `FEATURE_DISABLED` is returned. Only private owner management may enable the exact paired profile.
- AC-23.2 Given an enabled profile and valid canonical query, When search crosses the real encrypted channel, Then the public projection contains at most ten `{item_ref,name,hosts}` records, known raw-ID echoes and all currently held/staged credential values are excluded before every initial/cached metadata disclosure, private paths/queries are removed and existing query/context bounds remain unchanged. The maximum legal public response fits the unchanged private IPC byte limit.
- AC-23.3 Given independent authority state shared by multiple contexts/processes and reopened or re-enrolled, When searches reserve attempts, Then at most 30 attempts per rolling hour succeed, failed attempts are not refunded and only expired ledger rows are purged. Clock discontinuity retains a refusal fence; first provisioning adds no arbitrary hour-long delay. Discovery rows share the existing total authority capacity: new allocation fails at the limit, exact retries/owner opt-out remain usable and retained evidence is not silently pruned.
- AC-23.4 Given a volatile reference, When a foreign owner/context/epoch, expiry, cancellation, restart, opt-out or revoke invalidates it, Then no old mapping can authorize a selected release. Fresh signed checks bind operation, revision, full scope, original deadline and a new receiver nonce; a pre-opt-out check cannot satisfy a later challenge.
- AC-23.5 Given two same-host items and a selected opaque reference, When the real compiled local stack requests it, Then the peer receives the exact nested upstream ID query, requires a correlated one-shot explicit fixture decision and fills only that item's randomized credential on the exact HTTPS destination. Wrong item/origin/nonce, replay, denial and unavailable cleanup never produce a substituted or repeated release.
- AC-23.6 Given scripted local decisions, When capability or status is reported, Then production and verified-human-approval remain false. Public commands/replies, private host IPC, logs and application files contain no raw item ID, credential value or pairing key; isolated component proofs are recorded separately from the compiled browser journey.

The [test plan](spec/09-test-plan.md#913-pr-10-local-managed-discovery-qualification) and [handoff](archive/plan/pr10-discovery-module-handoff.md) record executable evidence and still-open activation gates. Existing US-16/SEC-2 physical-human approval requirements remain in force for production.

## US-25 Install and use an authenticated non-secret Grok Bot companion [proposed]

As a Vault Owner, I can install and authenticate the companion, see the actual state of my connection, and reach the correct trusted approval surface without exposing Bitwarden credentials or mistaking connector access for release approval. US-22 is reserved for security E2E and US-24 for release assembly; this story does not renumber them.

All cases below are **planned acceptance obligations, not executed results**. Their implementations are staged in [the PR-14 plan](archive/plan/pr14-grok-companion-integration.md).

- AC-25.1 Given a frozen plugin candidate, When its manifest/MCP configuration/skill are validated, Then versions and integrity match and no bearer, OAuth refresh token, pairing token, PSK or vault value is packaged. Installation instructions distinguish repository/package registration from the hosted service and receiver installation.
- AC-25.2 Given protected account metadata, When authentication is absent, expired, wrong-issuer, wrong-audience or insufficient-scope, Then access is refused before metadata reads; missing/invalid authentication is HTTP 401 and insufficient permission is HTTP 403 under the selected verified profile. Expiry/revocation or scope/context changes during an awaited source read also prevent publishing the protected result. Public health/guidance remains account-free.
- AC-25.3 Given two owners, When one supplies the other's connection/event reference, actor IDs, MCP client information or session ID, Then no foreign-owner or foreign-native-context metadata/effect is available. The trusted principal and server-owned mapping determine ownership; owner-level aggregate status does not authorize access to another conversation's request details.
- AC-25.4 Given the developer adapter, When a request uses a remote bind, wrong Host, disallowed Origin, missing/foreign capability or arbitrary operation, Then it is refused. No private Broker/CDP endpoint is exposed; a cloud client without a verified route is reported unreachable rather than connected.
- AC-25.5 Given valid companion OAuth, with either missing native context or otherwise valid independently supplied native context, When a caller attempts login request, fill, save, target selection or native management through the public companion, Then it is refused and no credential request, key release or browser effect occurs. Native commands remain on the separately qualified Track 1 surface.
- AC-25.6 Given canary credentials and transport/bridge tokens, When success, failure, progress, diagnostic and notification paths are captured, Then no username, password, TOTP seed/code, notes, raw vault ID, pairing/session key or authentication token reaches model-visible arguments/results, logs, traces, cards or transcripts. The receiver rejects held-value collisions before emission; host filters never receive a credential dictionary.
- AC-25.7 Given OAuth consent, an allowlisted chat sender, a reply capability, a reaction/button, HTTP acceptance or an Accessibility click, When a credential release is requested without independently validated fresh Bitwarden approval, Then the native gate refuses it. Cached/standing approval and previous routine runs do not authorize a new release.
- AC-25.8 Given an unavailable secure pairing surface, When setup is requested, Then guidance asks for no secret in chat, MCP arguments, CLI arguments or a URL. A received/burned pairing token is not reused or forwarded; existing secure-ingress and revocation policy applies.
- AC-25.9 Given duplicate, delayed, cancelled or reconnected metadata operations, When status/progress delivery is retried, Then the existing owner/context/intent/revision is checked and no new Bitwarden prompt or fill is dispatched. Cancelling a metadata wait does not retract a completed native effect.
- AC-25.10 Given a delivered notification or UI disappearance without a corresponding authoritative operation result, When progress is rendered, Then approval/completion stays unconfirmed. Submission is never described as signed in; contradictory or stale evidence stays unknown.
- AC-25.11 Given the optional notification phase, When a foreign sender/chat, swapped destination, expired/replayed delivery capability or event revision is presented, Then delivery/control is refused. Duplicate or ambiguous notification delivery does not repeat credential release, and notifications contain only approved metadata and opaque references.
- AC-25.12 Given possible input, lost receipts or an application-only restore, When the connector reconnects, receives a late approved event or cancels a wait, Then original grant expiry, independent revocation/effect witnesses, terminal submission uncertainty and observation withholding remain enforced without replay.
- AC-25.13 Given a changed skill, manifest, MCP endpoint or transport profile, When an update is offered, Then the reviewed compatibility/integrity gate runs before installation. No mutable-main instruction fetch silently changes behavior or upgrades Agent Access/the MCP wire version.
- AC-25.14 Given the exact candidate and actual Grok Bot account, When installation, authentication/re-authentication, tool discovery, owner isolation, status freshness and metadata-wait cancellation are exercised, Then metadata-only receipts record the exact profile and supported operations. That evidence does not establish marketplace approval, native browser access, fresh UserClient approval or binary distribution readiness.

## US-26 Temporary browser-session access [primary journey]

As a Vault Owner, I want to connect through our webpage and keep it open only while Grok Bot needs access, without installing local software. This is the owner-selected product journey; the following scenarios are proposed acceptance obligations, not executed results. It replaces mandatory CLI/manual-token onboarding; the earlier native adapter cases remain compatibility requirements.

- AC-26.1 Given a new user and only an ordinary browser, When temporary access setup starts from Grok Bot or our webpage, Then the default flow uses the hosted page on the owner's trusted device, outside agent-observable browser controls, and requests no local CLI/container installation or copied token.
- AC-26.2 Given two authenticated principals, When both sides confirm the same fresh connection/source/receiver/scope challenge, Then access can become active; a missing confirmation, wrong receiver/account, replay or forged caller label is refused without disclosure.
- AC-26.3 Given an unlocked owner page, When a selected credential is freshly approved, Then only the enrolled receiver can decrypt that released item and cloud/MCP/controller/storage/log artifacts contain no vault-unlocking material or credential plaintext. No service worker or browser storage can keep the vault unlocked after the page lifetime.
- AC-26.4 Given another owner, forged source or model-supplied scope, When MCP/session operations run, Then they cannot observe or control the first owner's source, grants or vault; unknown fields, oversized inputs and invalid authentication are refused before protected work.
- AC-26.5 Given a live source that crashes, loses its network or freezes, When liveness stops during awaited delivery or fill preparation, Then final publication/effects reject expired generation/lease authority within the provisional five-second bound and original earlier grant/permit expiry. A hidden but responsive tab alone does not revoke access; suspended mobile/background pages may become unavailable.
- AC-26.6 Given active and pending work, When Disconnect or source closure is observed, Then new dispatch is fenced immediately and unused grants are revoked/cleaned; missing cleanup proof stays pending/quarantined. A response emitted before abrupt closure cannot authorize input beyond its original short lease.
- AC-26.7 Given an old page/process generation, When reload, browser-history restoration, reconnect or restart occurs, Then owner re-enable and fresh source binding are required; old responses/approvals/grants cannot resurrect or cause automatic credential requests.
- AC-26.8 Given a confirmed connection, selected websites or a prior approved login, When another credential release is requested, Then a fresh human decision is still required by the independently validated source profile. Fixture buttons, an unqualified browser source, OAuth consent and standing CLI availability do not close the approval gate.
- AC-26.9 Given authenticated MCP and an active owner page, When the native receiver or trusted browser context is unavailable, Then delivery is unavailable with zero credential return or raw-browser fallback. Only a separately qualified access-coordination profile can initiate a bounded opaque intent; metadata-only companion tools still refuse native commands.
- AC-26.10 Given one authoritative source, When another tab or CLI appears, Then it cannot silently keep the old session alive or take it over; explicit mode transfer fences the old source before the new confirmed generation is active. US-27 covers persistent-mode availability.
- AC-26.11 Given a qualified website journey, When the receiver submits a login, Then Grok Bot verifies site authentication separately and continues the original task through protected observations. Closing the access page withdraws further vault access without claiming site logout or undoing effects; uncertain submission remains unknown and is not retried. The local final-target-discard fixture alone does not pass this scenario.
- AC-26.12 Given the exact browser/client/host candidate, When qualification runs, Then supported cloud/EU/self-hosted routes, KDF/auth/second-factor cases, lifecycle bounds and permitted dependency licenses have explicit evidence; untested variants stay unsupported without weakened encryption, proxying arbitrary destinations or moving unlocked vault custody to Cloudflare.

## US-27 Persistent local CLI availability [optional]

As an owner who needs access without keeping a webpage open, I want an explicitly selected local CLI source on my trusted device. Persistent availability does not authorize unattended credential release or unlimited grants.

- AC-27.1 Given temporary access is the default, When the owner selects persistent mode, Then setup explains local installation, two-sided secure binding, online/unlocked operation and fresh per-release approval. The same product MCP endpoint/access controls are used; no secret is copied through chat.
- AC-27.2 Given an active CLI, When the webpage closes, Then the explicitly selected CLI source can remain available. Given temporary mode, the mere existence of a paired CLI cannot keep page-owned access alive.
- AC-27.3 Given the CLI exits, its device sleeps, the vault locks, the network fails or access is revoked, When availability is checked or an effect is requested, Then live authority expires under BSA-05 and status is unavailable/suspended, not permanently authorized. Restart cannot revive old grants or approvals.
- AC-27.4 Given an owner switches source modes, When transfer completes, Then exactly one fresh confirmed source generation is authoritative and stale page/CLI messages are refused; an interrupted transfer leaves no permissive fallback.

The owner resumed this story on 2026-12-07 as a decision-only MVP behind the default-off `local_cli_source` flag ([persistent CLI decision](adr/0050-persistent-local-cli-access-source.md), [CLI-01..13](spec/04-requirements.md#423-persistent-local-cli-access-source)). The criteria below refine AC-27.1..4; they are implemented behind the default-off flag. Clock-controlled server, real PTY and packed Docker checks provide local fixture evidence; real Cloud, other terminals/operating systems and production qualification remain separate. See [the CLI evidence limits](../packages/cli/README.md) and [graduation tracking](https://github.com/salir-se/grokbot-bitwarden/issues/148).

- AC-27.5 Given `local_cli_source` is off, When the owner opens the unlocked access page or a CLI tries to connect, resume or redeem a code, Then **Use local CLI** is absent and the server returns one fixed refusal.
- AC-27.6 Given an unlocked, bound copy of the access page with the flag on, When the owner presses **Use local CLI**, Then a one-time CLI handoff code appears for 30 seconds. A locked or passive copy cannot issue one. A wrong, expired, reused or exhausted code (after five wrong attempts) is refused the same way, and the code is never stored in plain form.
- AC-27.7 Given the owner types a valid code into `grokbot-bitwarden connect`, When the server accepts it, Then the page is fenced at once: its allowance ends, undecided page requests are withdrawn, and the page can no longer approve. The CLI becomes the source only after its own unlock. Given the owner then presses **Use this page instead** on an unlocked copy, Then the CLI is fenced first, reports that it was replaced, and the page becomes the source. At no point are both sources authoritative.
- AC-27.8 Given the CLI runs with input or output redirected, When `connect` starts, Then it refuses. Given a master password, code or key in an argument, environment variable or file, Then the CLI ignores it and never asks for it there. After lock, disconnect and exit, no secret is on disk; the only file is an optional non-secret device identifier in `~/.config/grokbot-bitwarden/` with mode 0600.
- AC-27.9 Given a classic US or EU cloud account with an authenticator-app or e-mail second factor, When the owner unlocks in the CLI, Then it reaches Bitwarden directly, not through the page relay. Given SSO or another second factor, Then it refuses with a fixed message; given hardware key, Google authentication or Bitwarden Authenticator, Then it refuses without contacting that provider.
- AC-27.10 Given the CLI is the source, When the owner picks ask every time, ten minutes, one hour, one day or until disconnect in the terminal, Then the same rules as the page apply: an allowance skips only the prompt and each release still needs the CLI's current unlock and live lease. Given disconnect, lock, a switch back to the page or a loss of one minute or more, Then every CLI allowance has ended; no handoff carries an allowance across, and nothing extends its original end time.
- AC-27.11 Given a source whose last heartbeat the server accepted 5000 ms ago, When a login is requested or approved, Then it is allowed; at 5001 ms, Then nothing is approved, a new request is refused (or waits as pending where a suspended connection may already queue one), status shows suspended, and only a fresh heartbeat makes the source live again. Heartbeats arrive every 1500 ms while the source is unlocked; a heartbeat from a locked or passive copy does not count.
- AC-27.12 Given the still-running, still-unlocked CLI loses its network, When it reconnects 59,999 ms after its last accepted heartbeat with its in-memory resume proof, Then it resumes without a new unlock, its allowance keeps its original end time, earlier undecided requests are not shown again, and requests made while it was suspended were refused. When it reconnects at 60,000 ms or later, Then resumption is refused and the owner must unlock again with the master password; after the process has exited, a new handoff code from the page is needed.
- AC-27.13 Given the published package, When it runs bare or with `--version`, Then it prints the same version line as before. `connect`, `status`, `lock` and `disconnect` are the only subcommands, and `status` shows active, suspended or disconnected without any secret.

## US-28 Control Bitwarden access from the owner webpage [M]

As a Vault Owner, I control Grok Bot's access to Bitwarden from the owner webpage. Closing that page, locking the vault, or withdrawing my unlock proof stops new releases. If I explicitly choose the local CLI, that long-term source stays available after the page closes, and it still needs a current unlock from me. US-26 and US-27 remain the selected browser-session journey. Hardware key, Google authentication, and Bitwarden Authenticator are reserved names only.

- AC-28.1 Given only a retained connection record, an MCP token, or a reconnect, When a Bitwarden release is requested, Then it is refused and the decision returns no master password, vault key, released password, or TOTP seed.
- AC-28.2 Given the owner webpage is the only authoritative source, When the page closes, the vault locks, or the unlock proof is withdrawn, Then new releases fence immediately.
- AC-28.3 Given the webpage vanishes without a close, lock, or withdrawal event, When the last accepted proof is five seconds old, Then a release is still allowed. When that proof is older than five seconds, Then authority is expired. The proof is a heartbeat from the unlocked, non-passive page, timed by the server when it arrives; [CLI-10](spec/04-requirements.md#423-persistent-local-cli-access-source) sets the page's heartbeat at one every 1500 ms.
- AC-28.4 Given a website login that is already submitted, When another release is requested for it, Then the login stays submitted and no new release starts.
- AC-28.5 Given the owner explicitly selects the local CLI, When the webpage then closes, Then the CLI remains the only authoritative source. Without its own current unlock proof, the CLI still cannot release. A state with two authoritative sources is refused. Selection means the server accepted the CLI handoff code typed into `grokbot-bitwarden connect`; the page is fenced at that moment (AC-27.7).
- AC-28.6 Given a required or presented hardware-key, Google-authentication, or Bitwarden Authenticator proof, When a release is requested, Then the decision refuses it and does not call that provider.

Since 2026-12-07 the server enforces AC-28.3 for the access page. Only a heartbeat from a copy with Bitwarden unlocked counts, timed when it arrives; the page sends one every 1500 ms, ticked by a dedicated worker so a backgrounded tab keeps its cadence (measured for 32 s hidden in pinned Chrome; the five-minute intensive-throttling stage is not exercised). At 5000 ms a login request or approval is still accepted. At 5001 ms the connection reads suspended until the next heartbeat: the owner's Approve and any allowance approve nothing, a new request is refused or, where a suspended connection may already queue one, waits as pending, and a denial still works. The same check guards the trusted staging browser's fill readiness and signed delivery.

## US-29 Publish the public Track 2 companion with npm trusted publishing [M]

As a maintainer, I approve three public packages that CI staged on npm from smoke-tested tarballs at every release tag: `@salir/grokbot-bitwarden-mcp`, `@salir/grokbot-bitwarden-extension`, and `@salir/grokbot-bitwarden-cli`. GitHub Actions authenticates with OpenID Connect for the workflow `.github/workflows/npm-release.yml`. The mcp package carries the public plugin bundle and a non-secret companion descriptor. The extension package is Manifest V3. The cli prints its published version. Draft `0.1.0-rc.N` proposals stay on the candidate workflow. Native provider activation stays on its existing gate.

- AC-29.1 Given the companion version matches the repository manifest, When the package is built, Then its manifest is public, names `@salir/grokbot-bitwarden-mcp`, and records `git+https://github.com/salir-se/grokbot-bitwarden.git`.
- AC-29.2 Given the staged tree contains a secret directory, a native controller binary, or a private key, When the package is built, Then publication is refused.
- AC-29.3 Given a packed tarball, When smoke runs, Then the plugin contract passes on that tarball before registry publication.
- AC-29.4 Given the npm workflow, When it is reviewed, Then the staging job has `id-token: write`, runs on `ubuntu-24.04` after verify and smoke, and accepts only a stable `vX.Y.Z` or a candidate `vX.Y.Z-rc.N` tag. Provenance is requested when the run is on the tag. The job reads no stored npm token. It stages the mcp, extension, and cli tarballs with `npm stage publish` and never publishes directly.
- AC-29.6 Given Release · 0 Create tag creates a release tag, When it finishes, Then it starts the npm workflow at that tag, and the three packages wait under Staged Packages on npmjs.com: a candidate under the `next` dist-tag, a stable version under `latest`. Nothing is installable until a maintainer approves it with 2FA.
- AC-29.5 Given a local staging publish, When `bun run deploy:staging` runs, Then it deploys only `grokbot-bitwarden-ap-relay-staging` and `grokbot-bitwarden-mcp-plugin-staging`, leaves presence audience and controllers empty, and does not attach the Tail Worker. The CI job `.github/workflows/deploy.yml` publishes that pair and the staging site automatically after green push CI on `main`.
- AC-29.7 Given a same-repository pull request passes CI, When its head builds and all three public tarballs pass smoke tests, Then one updated PR comment links to those exact packages on pkg.pr.new by commit. Forks, pushes, manual runs and failed checks publish no previews.

## US-30 Copy install instructions from the public page [M]

As a Vault Owner, I open `https://gbb.salir.one` and copy the steps that add the Track 2 companion to Grok Bot at `https://gbb.salir.one/mcp`. I can also copy `bunx @salir/grokbot-bitwarden-cli`, which installs that package and runs it on my own machine. The page tells me that neither path reads a Bitwarden vault.

- AC-30.1 Given the install page is built, When its HTML is read, Then the canonical URL is `https://gbb.salir.one/`, the title is Connect Grok Bot to Bitwarden, and the page includes a description, an Open Graph title, HowTo data, and FAQ data.
- AC-30.2 Given the Grok Bot copy block, When it is read, Then its server URL is `https://gbb.salir.one/mcp` and it states that the connector does not read a Bitwarden vault.
- AC-30.3 Given the CLI copy block, When it is read, Then the command is `bunx @salir/grokbot-bitwarden-cli`, the page states that Bun installs that package and runs it, the expected stdout is `grokbot-bitwarden-cli 0.1.0`, and the command does not unlock Bitwarden.
- AC-30.4 Given `/llms.txt`, When an answer engine reads it, Then it repeats the connector URL, the CLI command, and the statement that the companion does not read a Bitwarden vault.
- AC-30.5 Given the install page or an access page, When its HTML is read, Then it links to `https://buymeacoffee.com/salir` with the label Buy me a fika.
- AC-30.6 Given the Grok Bot copy block, When the owner pastes it into the agent conversation, Then it instructs the agent to configure the connector itself or request the minimum manual step, perform a check-in, show the three-minute QR first, reserve the private inline-code link for requested or necessary fallback with previews disabled, keep vault unlock outside the agent browser, confirm the owner-read six-digit code and report only verified capabilities. It prohibits master passwords, API keys and CLI session keys in chat and explains Disconnect.
- AC-30.7 Given the same copy block, When its closing statement is read, Then it states that the connector never receives the master password, a vault key or a vault item, does not fill a login into a website, and does not read a Bitwarden vault.
- AC-30.8 Given the install page FAQ, When it is read, Then it answers Can Grok Bot sign me in to a website? true to [US-37](#us-37-decide-each-login-on-the-access-page-m) (the request appears on the access page for Approve or Deny, Grok Bot learns only the decision, never receives the password, and cannot put the login into a page) and Which Bitwarden accounts work on the access page? true to [US-36](#us-36-unlock-bitwarden-on-the-access-page-m) (Bitwarden Cloud in the US or EU region with a classic account, authenticator-app and e-mail second factors and the e-mailed new-device code accepted, single sign-on, other second factors and organisation items refused with a plain message, self-hosted servers not supported in this build).
- AC-30.9 Given `/llms.txt`, When an answer engine reads it, Then it repeats the pairing, unlock and approval steps and both new FAQ answers with the same facts as the page.

- AC-30.10 Given the local-mode section, When its HTML and `/llms.txt` are read, Then both explain exactly five planned benefits, label persistent local access and hardware cutoff as unavailable, distinguish persistent availability from permanent permission, and describe the current command as an optional version check.
- AC-30.11 Given the safety FAQ, When its HTML and structured FAQ data are read, Then they explain the third-party page-code trust requirement, browser-local unlock, the cloud relay's exposure to derived credentials/tokens, approval versus release, Disconnect limits, API-key authentication versus decryption, and the unimplemented self-hosted connection path without claiming an independent security audit or operational hardware cutoff.
- AC-30.12 Given the install page on a desktop or a phone, When the owner reads its top navigation, Then it shows a GitHub icon button that links to `https://github.com/salir-se/grokbot-bitwarden` and has the accessible name Source code on GitHub.
- AC-30.13 Given a link to `https://gbb.salir.one` shared in X, Teams, Slack or another messenger, When the app builds its preview, Then the page offers a 1200×630 PNG card with alt text, a large-image Twitter card, and a summary of at most 160 characters that holds for both the public and the staging build.
- AC-30.14 Given the install page or any other static file on `https://gbb.salir.one`, When its response headers are read, Then it carries a Content-Security-Policy that loads only the site's own script, fonts and images and forbids framing, plus `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff` and `Referrer-Policy: no-referrer`, because it shares an origin with the access pages and the vault relay; `/mcp`, `/health`, `/.well-known/oauth-protected-resource`, `/pair` and `/pair/*` reach the companion, and the install site has no `workers.dev` address.
- AC-30.15 Given a self-hosted companion deployed without the install site, When the owner follows the access page's link to `/`, Then a plain static page names the connector address `/mcp` instead of a JSON `404`; and given a fresh clone without the operator's `age` key, When `mise trust .mise.toml && mise install` runs, Then no operator staging profile is selected by default.

- AC-30.16 Given a visitor comparing websites on desktop or mobile, when they open the compatibility directory, then they can read all dated results without JavaScript, and with JavaScript search by site or domain, filter by result and clear their search locally.
- AC-30.17 Given a discovery-only observation or user report, when results are updated, then it cannot count as a verified sign-in. Verification identifies the tested MCP client, standard setup and confirmed session. A failed check remains unknown. A passkey hint grants no assertion.
- AC-30.18 Given visitors using other AI tools, when they check compatibility, then the directory explains MCP browser tool access, hosted browser control and extension pairing, and offers a public reporting route with privacy guidance.

- AC-30.19 Given a directory entry, even a failed check, when I follow its domain link, then a separate tab opens the reviewed public entry URL without a referrer or opener. The AWS link opens the [public console](https://console.aws.amazon.com/) so AWS can start a fresh sign-in flow. If an extra click reveals sign-in fields, a reviewed entry shows “Behind Extra Click” before expansion and names the control after expansion. Given current reviewed field evidence after that action, the row shows “After click” for each selectable role and retains the original result in the details. A navigation hint alone, stale evidence or an HTTP error cannot grant selection. HTTP errors show a numeric status when available.

- AC-30.20 Given a desktop or mobile visitor, when the visitor follows the homepage demo link, then the two-factor sign-in preview appears first and the invoice preview follows. Local posters rotate every eight seconds while visible without requesting YouTube. Reduced motion starts paused. Visitors can pause or resume, swipe, or use buttons and arrow keys. The centered play and pause icons show the available action, and both navigation arrows remain legible with fallback fonts. Choosing Play stops rotation, opens only the selected captioned video in place and sends only the site origin as its referrer. Changing slides removes the player. Without JavaScript, each poster links directly to the corresponding YouTube video.

- AC-30.21 Given a reviewer requests screenshots of unresolved compatibility checks, when each reviewed public entry page opens in a fresh signed-out profile, then the private gallery shows the receiver's field outlines and reasons, reports covered controls without drawing over them, and preserves HTTP failures without attributing fields to error pages. Missing captures are explicit. The default command performs no clicks. Neither mode fills, submits or publishes.

- AC-30.22 Given a reviewed cookie dialog, when a reviewer explicitly requests cookie preparation, then only the reviewed non-submit decline or required-only action and any reviewed follow-up inside that consent component may run. Stop on mismatched origins, unclear or covered buttons or navigation. Capture the initial screen and repeat detection after setup. A blocked form stays blocked even if the dialog closes. Fields already selectable before cookie preparation retain their immediate result.

- AC-30.23 Given a site with extra requirements, when I search by badge or expand a result, then I can distinguish cookie preparation, a sign-in choice, human verification, a company domain, embedded sign-in and a page error. The details retain the original result, ordered steps where applicable and the observed outcome. Count “After setup” separately from “After click” and immediate detection. No badge alone establishes field eligibility or sign-in. I can find HTTP denials by status and distinguish verification, an error, explicit refusal and a screen with no visible form. An explanation expires when the reviewed entry, response or date changes. A check stopped before field discovery reports unknown availability. A public entry that shows no credential field until the owner supplies their own organization has the separate result “Account required” with a matching badge. It is skipped, reported apart from “No fields found” in the totals and filters, credits no field and expires with its review. A refusal seen only by the restricted test browser can be resolved by a reviewed “Standard browser” comparison in an ordinary window. I can see the first-screen result, the ordered preparation steps and the fields reached, counted separately in the totals. Another response status, entry or survey date does not inherit it.

- AC-30.24 Given an isolated comparison that allows background HTTPS requests, when two fresh visits agree, then show that dependency, retain the original result, distinguish blocked roles from absent fields and count a newly selectable role separately. The default probe keeps its request restrictions. Expired comparisons cannot supply roles. A selectable identifier that needs both background requests and a click contributes one site to the total and shows both requirements.

- AC-30.25 Given the expanded directory, when I compare the 52 existing sites with the 48 developer additions, then I can find all 100 distinct public entries including denials and failed checks. A reviewed email choice that only reveals blocked fields keeps the original screen in the details and contributes nothing to the selectable count.
- AC-30.26 Given a reviewed cookie setup, when saving preferences is necessary, then the disposable test browser may save only after verifying all six expected optional controls are present and off. Any ambiguous, checked or missing option stops that step. If a separate sign-in choice follows cookie rejection, show both actions in order and count the website only once.
- AC-30.27 Given a signed-out prepared review, when Terraform starts its automatic session check, then only the reviewed top-level POST may proceed once. A changed destination, different source page, extra field, repeated request, subframe or background POST must stay blocked. Hetzner verification stays blocked. Keep all screenshots private. Two matching prepared checks can add an owner-only username for the same entry, date and detector failure. Preserve the failed standard result and exclude HTTP denials.

- AC-30.28 Given a signed-out Travis CI review, when declining optional cookies and choosing GitHub reaches the same GitHub login fields in two fresh profiles, then the directory keeps the original empty screen, labels those fields Via GitHub and counts the provider step once. A changed destination, ambiguous action or permission request cannot supply evidence. The review enters no credentials and grants no access. A Nintendo page error on both entry points leaves its field support unknown.
- AC-30.29 Given a site that never showed its sign-in form, when I read or filter the directory, then I can tell a check that needs a person from a refusal of the test browser. Both show the fields as unknown. “Check failed” remains only for a failure without a reviewed explanation, and a widget beside a working login does not change that site’s result.
- AC-30.30 Given a reviewed site behind a bot check, when I complete the check myself in the temporary window on my computer, then the command records role categories only after two matching visits on that site’s own domain. It never clicks, types or submits. An unfocused window keeps waiting, a form without recognized fields is reported and five minutes without a result ends the visit. The importer rejects the output.
- AC-30.31 Given a website that forbids automated visits, when any survey, review or assisted command runs, then it does not open that site and explains why if I name it. The directory shows “Checked by hand only” with unknown fields, unless it already holds a reviewed observation.
- AC-30.32 Given a finished survey, when I read its summary, then pages that blocked the visit, pages that could not be reached and visible sign-in fields the extension missed are counted apart.

- AC-30.33 Given a search visitor without JavaScript, when they open a staging guide, then they can read its direct answer, return to setup and follow related evidence. Site reports include dated observations and distinguish field selection from a verified session.
- AC-30.34 Given a staging deployment, when the public inventory, crawl permissions, canonical links or guide references fail verification, then smoke checks fail and submission stops. A sitemap entry cannot cause the checker to visit an arbitrary URL.
- AC-30.35 Given a crawler request, when the Worker counts it, then only the crawler family, verification label, approved public path and HTTP status may be recorded. Simulated checks, invitations, query strings and unknown paths are excluded from these counters.

## US-31 Open the access page from a short-lived phone link [M]

As a Vault Owner, I start pairing from Grok Bot and open its three-minute bootstrap link on my own trusted device, outside the agent browser. First claim admits that browser with a private per-room cookie and starts a fixed ten-minute setup window. Other tabs and refreshes in that browser work, but copying the page address into a different browser does not admit it. I use the current thirty-second QR or its copyable invitation to admit another browser; a new-browser redemption consumes and rotates that invitation. The long-lived page address stays private. Unlock happens on the page itself ([US-36](#us-36-unlock-bitwarden-on-the-access-page-m)); no passkey is available. I must finish the owner-read code confirmation within ten minutes, regardless of refreshing, renewing codes or handing off. Expiry locks the page and requires a fresh pairing. The separate five-minute admitted-browser bootstrap retry and 24-hour no-open-copy idle lifetime never extend that setup window.

- AC-31.1 Given a pairing request from Grok Bot, When the companion replies, Then the reply contains a QR image URL, a page URL, a three-minute expiry and instructions to show the QR first. Fetching the image twice issues no admission cookie or redirect. The first visit from the owner’s phone outside Grok Bot still receives admission. The agent must never fetch or preview the page URL or send it to an external QR service.
- AC-31.2 Given the owner does not open the URL within three minutes, When the URL is opened, Then it is invalid and a new pairing request is required.
- AC-31.3 Given the first claim succeeded, When the page is shown, Then it remembers the address in IndexedDB, keeps a cookie-admitted WebSocket, shows a thirty-second invitation QR and copy action, and does not publish the long-lived page address on the install page.
- AC-31.4 Given the pairing reply or open page, When the owner reads it, Then it explains that the private address requires browser admission and that a Bitwarden passkey is unavailable.
- AC-31.5 Given a bootstrap link was claimed, When the admitted browser retries within five minutes, Then it returns to the same page; another browser cannot use that retry to gain admission, and retries after five minutes expire.
- AC-31.6 Given a page with no open copy for 24 hours, When its address is opened, Then it is not valid and the owner asks Grok Bot for a new link.
- AC-31.7 Given any access page, When a browser loads it, Then another site cannot frame it, it sends no referrer, and its script, styles, images and socket come from its own origin only.

## US-32 Require a Bitwarden passkey before the owner page can unlock or approve [M]

As a Vault Owner, I want more control than the secret page address. A later mode would let me approve and unlock only after my browser completes Bitwarden's login passkey. That mode is proposed and is not available. My passkey stays with Bitwarden. Grok Bot never receives it. Logging in with the passkey does not approve a password release, and it does not mean the destination website is signed in.

- AC-32.1 Given passkey-controlled mode is not qualified, When the access page opens, Then the private address and browser admission are required, but no Bitwarden account, passkey or master password is required merely to open it; vault unlock is separate.
- AC-32.2 Given passkey-controlled mode is qualified, When the page is asked to unlock the vault or approve a release, Then the owner's browser must first complete Bitwarden's official login-passkey ceremony. The service does not receive the passkey private key, PRF output, master password, vault key, or session token.
- AC-32.3 Given the passkey has logged the owner in or unlocked the vault, When a credential release or a destination sign-in is checked, Then neither has happened. The passkey result is absent from chat, tool results, and the page URL.
- AC-32.4 Given a passkey saved inside the Bitwarden vault, a FIDO2 key used only for two-step login, or a passkey registered to this product's site, When the page checks passkey-controlled mode, Then that credential does not satisfy it.

## US-33 Choose how often the access page asks me to approve [M]

As a Vault Owner, I choose how often the access page asks me to approve logins: ask every time (the default), allow everything for exactly ten minutes, one hour, or one day, or allow everything until I press Disconnect or turn it off. This is the owner-approved policy of [ADR-033](adr/0033-owner-approval-modes-and-time-boxed-allowances.md). An allowance only skips the prompts. It never creates or extends access: a release still needs my page open and unlocked, and if the access boundary refuses, the refusal wins. If I reload the page, my choice stays, and a time-boxed allowance keeps its original end time — reloading never extends it. Only I, on the access page, can change the mode; a login request can never change it. If I hand access to the local CLI, I choose the same modes in its terminal instead ([AC-27.10](#us-27-persistent-local-cli-availability-optional)).

- AC-33.1 Given no allowance is active, When a login is requested, Then the page shows it to me before any release, and the release still passes the release boundary.
- AC-33.2 Given I grant a time-boxed allowance, When I pick a duration, Then the page records exactly ten minutes, exactly one hour, or exactly one day from that moment, and no other duration exists. An until-disconnect allowance records no end time.
- AC-33.3 Given an active allowance and a login request, When the access boundary allows the release, Then the page may skip the prompt; given the access boundary refuses, Then nothing is released even though the allowance is still active.
- AC-33.4 Given an active time-boxed allowance, When I reload the page, Then the allowance returns with its original absolute end time and is gone if that time has passed; given an until-disconnect allowance, Then it also returns and lasts until I turn it off or disconnect.
- AC-33.5 Given two open copies of the page, When they exchange their modes, Then both converge: the highest revision wins, and equal revisions resolve to the more restrictive state.
- AC-33.6 Given corrupt stored mode, a broken clock, or an unknown duration, When the page decides or grants, Then it falls back to ask every time; and given any login request, Then it cannot change the mode or carry an allowance.
- AC-33.7 Given I stop the allowance, press Disconnect, or turn the mode off, When a new login is requested on any open copy, Then every allowance has ended immediately and stale copies cannot bring it back.
- AC-33.8 Given a timed grant, When the page receives confirmation, reconnects or receives another update, Then the timed mode and original duration are selected alongside the countdown and Stop allowing, even with clock skew. After stop or expiry, Ask me every time is selected and the same duration can be selected again.

## US-34 Relay the page's vault calls through our own Worker [M]

As a Vault Owner, I sign in to Bitwarden and sync my vault on the access page at `gbb.salir.one`. Bitwarden Cloud refuses browser calls from our origin, so the Worker relays exactly three calls for me — the prelogin lookup, the token grant, and the sync — to the US or EU cloud, whichever my `x-vault-region` header names. Nothing else is ever forwarded: any other path or method answers 404 before anything is sent. The relay passes only my request body, its content type, the device type, and my bearer token on sync, and hands me back the upstream answer with no caching and nothing extra. If Bitwarden cannot be reached, I get a plain 502 and the relay does not guess or retry. Nobody can hammer it through me: each address gets 10 token grants, 30 prelookups, or 120 syncs a minute. This is the owner-approved deviation of [ADR-034](adr/0034-narrow-vault-relay-for-the-access-page.md); the relay keeps no record of anything, logs nothing, and stays out of the MCP tools Grok Bot sees. My master password and vault keys stay in my browser; the sign-in hash and session tokens do travel through our Worker, and the relay never writes them down.

- AC-34.1 Given the access page calls `/vault/identity/<path>` or `/vault/api/<path>`, When the path and method are exactly identity `POST accounts/prelogin/password`, identity `POST connect/token`, or api `GET sync`, Then the Worker forwards that one call to the region's identity or api host; given any other path or method, Then the Worker answers 404 in its usual error shape before anything is sent upstream.
- AC-34.2 Given a relay request without `x-vault-region`, or with a region other than exactly `us` or `eu`, When it arrives, Then the Worker answers a fixed 400 and forwards nothing; given region `us`, Then the identity routes go to `identity.bitwarden.com` and sync to `api.bitwarden.com`; given `eu`, Then to the `.eu` hosts; and no other host is ever contacted.
- AC-34.3 Given a forwarded relay request, When the upstream receives it, Then it carries only the body, `content-type`, `device-type`, and `authorization` on the sync route, plus the relay's own `bitwarden-client-name: grokbot-bitwarden`, `bitwarden-client-version: 0.1.0`, and `accept: application/json`; no cookie, `Origin`, `cf-*`, internal, or unknown header reaches it.
- AC-34.4 Given a relay body over 64 KiB, When it is streamed, Then the Worker answers 413 with a fixed error before forwarding; given a body on the GET sync route, Then the Worker answers a fixed 400 before forwarding.
- AC-34.5 Given an upstream answer outside the 3xx range, When the page receives it, Then the status and body match the upstream's, with `content-type`, `cache-control: no-store`, and `x-content-type-options: nosniff`, and no other upstream header, cookie, or identifier.
- AC-34.6 Given an unreachable upstream or a 3xx response, When a relayed call is attempted, Then the page receives a 502 with a fixed error code and no upstream detail, and the relay never retries.
- AC-34.7 Given one address, When it exceeds 10 `connect/token`, 30 prelogin, or 120 sync calls in a minute, Then further calls get 429 with `retry-after`; the counts use the address Cloudflare reports — a forged internal header buys nothing — and live only in memory per isolate, never persisted.
- AC-34.8 Given the relay at work, When any request is served, Then no request body or header is ever logged and nothing is stored; and given the MCP tool surface, Then no tool can invoke a relay route and no tool result names a relay route or its headers.
- AC-34.9 Given a relay deployment with pairing sessions enabled, When a request arrives without an admitted `__Host-gbb-browser-*` session cookie, with a cross-origin `Origin`, with a cross-site `Sec-Fetch-Site`, or on `POST` without a matching same-origin `Origin`, Then the Worker refuses it with `403` (`VAULT_SESSION_REQUIRED` or `VAULT_ORIGIN_FORBIDDEN`) before any upstream call.
- AC-34.10 Given an admitted staging browser session, When the hosted smoke test requests prelogin with a synthetic email in each cloud region before enabling Vaultwarden interception, Then both responses must be HTTP 200 with settings accepted by the access page. No password or token request goes to Bitwarden Cloud.

## US-35 Bind Grok Bot and Bitwarden with one code read aloud [M]

As a Vault Owner, I bind Grok Bot's connection to my unlocked vault by reading one short code aloud. Explicit local unlock starts verification automatically and shows a fresh six-digit code for up to two minutes, bounded by the fixed ten-minute setup deadline. Grok Bot confirms it and only then can an unlocked source become active; a source that locked in the meantime completes binding as suspended. Show a new code replaces an expired, exhausted or unwanted challenge without another unlock; it cannot extend the overall setup window. Closing before confirmation drops local keys but retains the pending challenge under its original expiry and wrong-attempt count. Its code can be restored only from this tab’s matching short-lived cache; confirmation while locked completes the binding as suspended, requiring fresh unlock for access. Closing a completed connection suspends access; fresh unlock can resume it without applying the original setup deadline again. Account Disconnect clears binding and approvals, returns to login and starts one new ten-minute verification window only if the connection had been bound. Every refused confirmation looks identical to Grok Bot. The [two-sided ceremony](adr/0035-two-sided-binding-confirmation-code.md) is refined by the owner-selected [browser admission and deadline proposal](adr/0039-browser-admission-and-pairing-deadlines.md); neither connection confirmation nor browser admission approves a credential release.

- AC-35.1 Given a claimed pairing link, When the guide reply is read, Then it names a connection handle `c.` plus twenty-two lowercase letters or digits that is different from the page address, the handle never appears on the page, and the page address never appears in a tool result.
- AC-35.2 Given the page reports the unlocked Bitwarden account, When its label is plain text of at most eighty characters, Then the room stores only that label and no key or token; given a malformed label or message, Then nothing changes.
- AC-35.3 Given explicit local unlock starts verification, When the page updates, Then the first ceremony shows a six-digit code with a 120-second challenge lifetime bounded by the earlier setup deadline, durably stores only its hash and challenge metadata, and sends the code only to admitted page sockets. Show a new code voids the old challenge and resets its attempt count without extending the setup deadline or disturbing the local unlock.
- AC-35.4 Given Grok Bot confirms the connection handle and current code before its 120-second challenge limit and the overall setup deadline, with fewer than five wrong attempts, When the code matches, Then the reply is exactly `{status:"bound"}` and the setup deadline is cleared; an awaiting-confirmation source becomes active, whereas an opened source with the preserved challenge becomes suspended and still requires fresh unlock.
- AC-35.5 Given a wrong, expired or voided code, an unknown handle, five wrong attempts or an elapsed overall setup deadline, When Grok Bot confirms, Then every case returns the same `PAIRING_NOT_CONFIRMED` error without naming the reason; malformed arguments retain the strict schema refusal.
- AC-35.6 Given multiple admitted copies, When a passive locked copy locks or closes, Then another current-revision unlocked source remains active; direct Approve or Show-new-code frames from a passive socket are refused even while another source is active; when the last unlocked source locks or closes, even with passive copies remaining, Then unbound access returns to opened and bound access suspends. Pending challenge identity, expiry and attempts remain intact. Hibernation preserves valid live socket source markers, while legacy/missing/stale-revision markers cannot establish unlock; only a fresh source unlock report restores access.
- AC-35.7 Given terminal page revocation is requested, When the page updates, Then every copy closes, the address answers that the page was disconnected, and no label, code or bound time remains.
- AC-35.8 Given a client that sends the internal command header itself, When the Worker forwards the request, Then the header is stripped and the internal command is refused as an unknown route.
- AC-35.9 Given Grok Bot calls `bitwarden_pairing_status`, When the handle names a session, Then the reply is exactly that session's current state after the same source reconciliation used by login requests; it is a snapshot, not an access reservation; given a handle no session holds or no pairing binding exists, Then the reply is `unknown` or a fixed `PAIRING_UNAVAILABLE` error.

## US-36 Unlock Bitwarden on the access page [M]

As a Vault Owner, I unlock Bitwarden right on the access page, in my browser. I pick my region (US or EU), type my account e-mail and my master password, and press **Unlock Bitwarden**. The page derives my master key in its own worker — so the seconds of derivation never freeze the form — sends the sign-in through our narrow relay ([US-34](#us-34-relay-the-pages-vault-calls-through-our-own-worker-m)), answers an authenticator-app or e-mail second-factor prompt or the e-mailed new-device code when Bitwarden asks, unwraps my vault keys, and fetches my encrypted vault. My master password and every key stay in this page's memory: nothing is stored in this browser or on this site, nothing is put in a URL, and nothing is logged. Success shows "Bitwarden unlocked as jo***@example.com" — a masked label, which is also the only thing the room learns about my account. If Bitwarden asks for a sign-in type this page does not support (SSO, Duo, YubiKey, security key) or refuses my credentials, the page says so in one plain sentence, never with detail. The account-card **Disconnect** action wipes reachable keys, clears shared binding and approvals and returns to login. Leaving the page locks locally and uses the room's suspend/fallback behavior; setup expiry or terminal revocation ends the page permanently and also wipes local state. This is the owner-approved page unlock of [ADR-036](adr/0036-unlocking-bitwarden-on-the-access-page.md) and [the unlock requirements](spec/04-requirements.md#414-unlocking-bitwarden-on-the-access-page); it adds no approval surface, and fresh per-release approval (narrowed only by the owner-approved allowance modes) still governs every release.

- AC-36.1 Given the unlock form, When I submit an unknown region, a malformed e-mail, or an empty master password, Then the page refuses locally with one fixed message and makes no vault call at all.
- AC-36.2 Given a real prelogin reply through the relay, When its key-derivation parameters are below the official minimums or outside the supported ranges, Then the page refuses with a fixed code; otherwise Then the master key is derived off the UI thread in the page's worker, for PBKDF2 on WebCrypto and for Argon2id through the approved `hash-wasm` library.
- AC-36.3 Given the token grant, When it is built and sent, Then it uses the client constants from the primitives module in one place (official `cli` client id, this project's client name, device type 14, scope `api offline_access`) and a stable per-page-load device identifier that unlocks nothing.
- AC-36.4 Given a second-factor challenge for the authenticator app or e-mail, When I enter the code, Then the same grant is resubmitted with it and the vault unlocks; given a refused code, Then the prompt stays with one fixed message; given a challenge with no supported provider, Then the page stops with one fixed message.
- AC-36.5 Given a new-device verification demand, When I enter the e-mailed code, Then the same grant is resubmitted with the same device identifier; given SSO, wrong credentials, an unsupported provider, or any other refusal, Then one fixed message per class is shown and no input value, key material, or upstream detail ever appears in a message or a status.
- AC-36.6 Given a successful token grant, When the vault unlocks, Then the user key and RSA private key are unwrapped in page memory, sync is fetched through the relay, the master key is wiped after unwrapping, and everything is held in page memory only — no localStorage, sessionStorage, IndexedDB, URL, log or tool result; given a sync failure, Then the unwrapped keys are wiped and one fixed message is shown.
- AC-36.7 Given the unlocked vault, When the page reports the unlock, Then the room stores only the masked e-mail label (for example `jo***@example.com`) and nothing else about my account.
- AC-36.8 Given I ask the page which logins match a website, When the matching runs, Then personal items are decrypted in memory, matched by exact HTTPS origin or registrable domain, and reported only as internal id, name, and whether a password and a TOTP seed exist; organisation items are skipped; and nothing is sent anywhere by the matching itself.
- AC-36.9 Given I choose Account Disconnect, leave the page, reach local setup expiry or receive terminal revocation, When local lock runs, Then reachable user-key bytes are wiped, key/token/item references are dropped, pending work is fenced and the account is forgotten. Page unload reports `lock`, returning an unlocked/waiting session to opened while preserving its bounded pending challenge or suspending an active session; Account Disconnect reports the distinct account reset; terminal expiry/revocation never reopens the session. Malformed lock messages change nothing.
- AC-36.10 Given the page and its worker as served, When a security review reads the content security policy, Then it is still `default-src 'none'` with same-origin-only script, style, image, socket and worker loading and no framing, with same-origin manifest loading for neutral PWA launch, relaxed by exactly `'wasm-unsafe-eval'` and `worker-src 'self'`; and given the page running in the pinned browser, Then the form renders and the worker derives Argon2id through WebAssembly with zero policy violations.
- AC-36.11 Given a successful unlock, When the page renders the unlock area, Then only the **Disconnect** action remains visible there and the region, e-mail and master-password form is not rendered at all; and given the form as served, When the browser or a password manager reads it, Then nothing invites storing the master password — the field is not a password-type input and shows typed characters masked, it carries the password-manager ignore attributes, and no field is marked as a username or a password for a stored login.
- AC-36.12 Given the worker transfers its derived result, When cleanup runs after detachment, Then it does not wipe the detached sender view, the password input is wiped in `finally`, and real Chromium proves the controller receives the derived result without a transfer cleanup error.

## US-37 Decide each login on the access page [M]

As a Vault Owner, the page is where I verify each action. I choose the approval mode there: ask me every time (the default), allow everything for exactly ten minutes, one hour, or one day, or allow everything until I disconnect — that last one warns me and asks twice, because it has no timer. Only the page can change the mode, and a login request can never change it or carry an allowance. When Grok Bot asks for a login, the website and its reason appear under **Needs your decision** with a three-minute countdown; I press **Approve** or **Deny**, or an active allowance approves it for me and it lands in the Activity list instead. I see the last twenty requests with what happened to them — approved by me, approved by an allowance, denied, or expired — and none of it ever means anyone signed in anywhere: my decision is only my decision. Grok Bot gets exactly that record, nothing else; no credential is looked up, released, or delivered by asking. My choice survives a reload with its original end time and follows me across open copies, and Disconnect ends everything. This is the owner-approved wiring of [ADR-037](adr/0037-owner-verified-login-requests-and-approval-modes.md) and [the approval requirements](spec/04-requirements.md#415-owner-verified-login-requests-and-approval-modes-on-the-page).

- AC-37.1 Given I pick a mode on the page, When the page updates, Then the session holds that one policy — exactly ten minutes, one hour, or one day, or until disconnect, or ask every time again after Stop — the state message names the mode it means right now, and a wrongly shaped message or corrupt policy changes nothing in any session state.
- AC-37.2 Given two open copies or a reload, When a copy offers the policy its browser kept, Then the copies converge on the highest revision (never the wider mode at equal revisions), the reloaded page regains an allowance with its original absolute expiry, and Disconnect ends every allowance under a revision no stale copy can beat.
- AC-37.3 Given Grok Bot calls `bitwarden_request_login` for one website, When the website is an https origin without user info, path, query, or fragment and fewer than three requests wait and fewer than twenty were made this hour while my session is active or is a completed suspended binding with a current notification subscription, Then the request is created; the suspended case creates pending metadata only; given anything else, Then the tool is refused — the limits with a fixed error, the state with a fixed error naming my session's state; a suspended refusal asks me to reopen the access page and unlock Bitwarden locally before retrying and explains that a prior active result was only a snapshot.
- AC-37.4 Given a created request, When it arrives, Then it is pending with a three-minute window and every open copy of my page shows it, or, only while source access is active, it is auto-approved at once under my active allowance and appears in the Activity list. A suspended source always prompts regardless of allowance.
- AC-37.5 Given a pending request, When I approve with active source access and local unlock, or deny even while suspended, within three minutes on an admitted copy, Then every copy shows the outcome and the request is `expired` at exactly 180 seconds; and no request ever changes my mode or my session's state.
- AC-37.6 Given Grok Bot reads a request's result, Then the reply is exactly `{request: {id, website, reason, state}}` — and no tool result or page state message ever carries more; given a foreign connection handle or an unknown request id, Then one indistinguishable `REQUEST_NOT_FOUND` answers, so guessing learns nothing — the login tool's fixed reply says no access page is open for the connection and to call it again once the page is active, and the result tool's fixed reply says to request the login again.
- AC-37.7 Given a client that tries the request commands itself over a public `/pair` route, When the Worker forwards it, Then the internal header is stripped and the command is refused as an unknown route; given malformed arguments, Then the strict schema refusal is returned instead.
- AC-37.8 Given an `approved` or `auto_approved` request, When Grok Bot reports it to me, Then the same reply says the companion cannot put the login into a page — no credential is delivered to it, so I sign in on the website myself — and Grok Bot never asks for my master password, never offers to type it, and does not request the same login again.

## US-38 Fill an approved login through an enrolled restricted receiver [M]

As a Vault Owner, I authorize a selected Bitwarden login on my own device, and a qualified receiving extension inserts only the requested fields. Grok Bot receives no credential values. This is the stronger protected-profile implementation/qualification story: its independently trusted browser host adapter remains incomplete. The separate staging trusted-browser story below uses one-code enrollment under explicit agent/control-plane trust.

- AC-38.1 Given a fresh recipient offer in the stronger protected profile, When I confirm its whole epoch-bound fingerprint, Then the source pins that recipient; changed fingerprints and implicit source/receiver replacements are refused. The separate hosted staging profile uses code-derived automatic receipt validation under AC-47.3 instead of a second manual comparison.
- AC-38.2 Given a scoped authenticated caller with a private host adapter, When `bitwarden_fill_request` executes, Then runtime context is supplied independently, values/unknown arguments are refused and provider extras cannot enter the reply; without the adapter the default catalog does not advertise the tool.
- AC-38.3 Given one locally selected and approved item, When it is sealed, Then only the enrolled receiver can open it for the original signed binding and at most five seconds; the coordinator sees ciphertext and metadata only.
- AC-38.4 Given a pending decrypt, When the caller mutates ciphertext or replays the operation, Then no unsigned substitute or second consumption succeeds; expired unused approvals free their bounded decision slots.
- AC-38.5 Given an approved Base32 seed or otpauth://totp URI, When the owner-signed receiver generates a code, Then it respects the configured RFC algorithm/digits/period and refuses input after either the current counter deadline or signed operation deadline. Bare precomputed digits are refused in this profile without changing legacy upstream formats.
- AC-38.6 Given ordinary Chrome without the trusted broker, When input is requested, Then it is unavailable; the synthetic page-observer test demonstrates that isolated-world execution alone cannot hide inserted DOM values.
- AC-38.7 Given actual HTTPS browser fields, When username/password/TOTP input runs, Then only unambiguous visible safe fields are filled; hidden/ambiguous fields, text passwords, cross-origin actions and revoked operations are refused before input.
- AC-38.8 Given a lost receipt after possible input, When the same idempotency key is retried, Then the original outcome or terminal uncertainty is returned without another release or input; changed intent under the same key is refused.
- AC-38.9 Given pending prelogin, KDF, token, sync, challenge or encryption work, When Lock or Disconnect occurs, Then no late continuation restores keys, reports unlocked, or releases an item; stale errors do not overwrite a new attempt.
- AC-38.10 Given a passkey request, When no independently qualified signer exists or the Chrome proxy conflicts, Then passkey sign-in is unavailable; proxy probing never exports a private key, manufactures user verification or detaches another extension's proxy.

- AC-38.11 Given a real disposable PBKDF2 or Argon2id Vaultwarden account containing encrypted TOTP material, When the selected item travels through local owner/receiver and scoped MCP actors, Then only the intended receiver receives the current code, replies and journal retain metadata only, identical retries cause one input, and source lock prevents further release. The fixture broker and journal do not qualify deployed Grok Bot observation isolation.

## US-39 Use a clear responsive install and access workspace [M]

As a Vault Owner, I recognize the Bitwarden visual language, can follow setup, unlock and connection confirmation, and can distinguish a page connection, an approval decision and actual website sign-in.

- AC-39.1 Given both pages, When they render, Then rich-blue welcome/connection areas, white working surfaces, original device/vault line art and readable controls follow the supplied references while existing capabilities and product identity remain intact.
- AC-39.2 Given desktop and 390-pixel mobile viewports, When I navigate by keyboard or use the copy/form controls, Then focus, labels, feedback and content remain usable without horizontal document overflow; clipboard success and actual access-page CSP behavior are exercised locally.
- AC-39.3 Given a confirmation challenge arriving after page load, When the state updates, Then the six-digit display becomes visible; empty code placeholders remain hidden.

- AC-39.4 Given the built install and access pages, When fonts load, Then real Chromium loads the bundled Roboto Slab and Roboto Condensed faces without CSP violations or horizontal mobile overflow, both deployments deliver matching pinned WOFF2 bytes and notices, and no external font service is requested.

- AC-39.5 Given either public page, When its support footer renders, Then Buy me a fika appears as a yellow button with black text, a decorative cup and visible keyboard focus, retains the existing destination, and remains usable on mobile without loading a third-party widget.

- AC-39.6 Given either built public page, When its footer renders, Then it shows `v<package-version> · <eight-character-commit>` from the immutable artifact; unavailable development provenance is labeled honestly, no render-time request fetches a latest commit, and the stamp is not described as proof of clean source or release qualification.

- AC-39.7 Given default and staging install content at 1280-pixel desktop and 390-pixel mobile widths, When the browser lays out the full setup prompt, Then downloads remain grouped with the prompt, desktop uses the wider right column, mobile stacks without horizontal overflow, the preview is at most 24rem or half the viewport height, and the Copy button stays outside the scrolling preview and copies the full text. Reviewed screenshot baselines and explicit geometry assertions detect a displaced card or unbounded height; keyboard input can scroll the preview.

## US-40 Connect and disconnect Bitwarden with one account card [M]

As a Vault Owner, I use login and Disconnect as the two account states. Controls that grant access or change allowances appear only after this browser successfully unlocks Bitwarden; a pending code or decision can remain visible while locked, and Disconnect restores login on the same page.

- AC-40.1 Given a fresh page or a locally locked vault, When another copy reports connected metadata, Then login remains visible and Disconnect, allowance settings and Allow remain hidden; an original unexpired confirmation and Copy, or a pending decision with Deny and an unlock instruction, may remain visible without granting access.
- AC-40.2 Given successful local unlock, When the controller finishes before any room acknowledgment, Then login hides immediately, Disconnect and access controls appear, and first connection verification starts automatically with the code displayed inline for the owner to read to Grok Bot.
- AC-40.3 Given an unlocked card, When I choose Disconnect, Then local keys and release authority are dropped immediately, access controls hide and login returns; the room clears the old account, binding, challenge, allowances and requests, and a fresh login and two-sided confirmation work on the same page.
- AC-40.4 Given another copy resets the account or the room is reconstructed after reset, When stale unlock, approval or policy work arrives, Then it is refused under the persisted account revision; current-revision polling still works, and every live source copy invalidates pending unlock work.
- AC-40.5 Given a temporary socket outage, When I disconnect, Then the reset is retained through reconnection and fresh login waits for acknowledgment; a queued unlock cannot outlive local key wiping, and terminal revocation still ends the page permanently even while a reusable reset is pending.

## US-41 Admit browsers and finish setup within ten minutes [M]

As a Vault Owner, I keep the same access page across tabs in an admitted browser, explicitly invite another browser with a short-lived link, and see how much time remains to finish setup. A copied long-lived address cannot admit a new browser. An unfinished connection expires after ten minutes even if I keep refreshing or asking for new codes; a completed connection is not subject to that original deadline.

- AC-41.1 Given the first bootstrap claim, When the redirect arrives, Then it sets a per-room opaque `__Host-` cookie with Path=/, Secure, HttpOnly and SameSite=Lax, stores only its hash, and keeps admission when sockets close; cookie values never appear in tool results, script-visible storage or diagnostics. A browser refusing cookies is not admitted.
- AC-41.2 Given one admitted browser, When it reloads, reconnects or opens another tab with its cookie, Then access succeeds; a cookie-less browser's bare page URL or socket receives HTTP 409, and a mismatched or missing WebSocket Origin is refused.
- AC-41.3 Given the current thirty-second invitation, When a new browser redeems it, Then it receives its own admission cookie, the invitation is consumed and rotated and replay cannot admit another browser; reading its SVG does not consume it, an already admitted browser only redirects, and no more than sixteen browsers are admitted.
- AC-41.4 Given a legacy row without valid admission proof, When it is restored, Then it is revoked and requires fresh pairing rather than trusting its old URL.
- AC-41.5 Given first claim at time T, When refresh, polls, reconnects, Show a new code, invitation handoff or an unbound Account Disconnect occur, Then the deadline stays T + 600,000 milliseconds and expiry applies exactly at that boundary.
- AC-41.6 Given successful confirmation before both deadlines, When time passes beyond the original setup limit, Then the active or suspended completed connection remains eligible under its ordinary lifecycle and its setup deadline is null.
- AC-41.7 Given a completed binding, When Account Disconnect clears it, Then the same page starts one new ten-minute verification window; further resets while unbound keep that window and fresh login → Disconnect → login still works.
- AC-41.8 Given an unfinished setup at its deadline, When HTTP, WebSocket, internal confirmation/status/request paths, an awaited hash completion or the earliest alarm acts, Then expired work cannot succeed, the terminal reason is pairing_expired, earlier cleanup is not displaced and hibernation does not reset the deadline.
- AC-41.9 Given expiry during online or offline work, When the page's countdown or the server reaches the limit, Then the local controller locks, queued unlock/bind work cannot restore access, server account/binding/challenge, requests, allowances, handoff and admissions are cleared, all sockets close, HTTP returns 410 and the owner must request fresh pairing.
- AC-41.10 Given the current invitation and an unfinished setup, When the page renders or its QR icon is activated by keyboard or pointer, Then separate invitation and setup countdowns remain readable, the thirty-second ring follows invitation expiry, copy feedback is accessible, only the current short invitation URL is copied, and connection status and Disconnect are centered.


## US-42 Keep a pending confirmation usable when switching apps [M]

As a Vault Owner on a phone, I switch to Grok Bot to read or paste the code and return without losing a still-valid ceremony. The page never keeps my vault unlocked across reload to achieve this. The [mobile continuity proposal](adr/0040-mobile-confirmation-and-opt-in-web-push.md) records the owner-authorized scope; original challenge limits and the ten-minute setup deadline remain binding.

- AC-42.1 Given a pending code, When I background, lock or reload the page, the last socket closes or the room hibernates, Then local vault material is gone where lifecycle lock applies while challenge identity, hash, original expiry and wrong attempts survive; fresh unlock resumes the same challenge without renewing either deadline or resetting attempts.
- AC-42.2 Given the owner page has returned to opened while its pending code is valid, When Grok Bot confirms it, Then binding completes as suspended and the setup deadline clears, but no access becomes active until a fresh vault unlock.
- AC-42.3 Given a cached six-digit code in this tab, When current room/revision/id/absolute-expiry metadata match, Then only the still-valid code is restored; given mismatch, tampering, exhaustion, reset, replacement, confirmation, revocation or expiry, Then it is cleared and stale frames cannot revive it. No master password, key, token or vault item enters sessionStorage.
- AC-42.4 Given a valid displayed code, When I select Copy, Then only its six digits reach the clipboard with fixed accessible feedback and no code enters a URL, log or notification; foreground return polls or reconnects immediately and does not renew the code. A tab without a matching cache does not invent or reveal one from the hash.
- AC-42.5 Given a 390-pixel phone viewport, When a code or decision needs attention, Then it precedes QR/settings disclosures, readable trust explanations remain available, controls retain labels/focus and blue/white Slab/Condensed styling, and the document has no horizontal overflow.

## US-43 Opt in to a generic notification and resume a pending decision [M]

As a Vault Owner, I choose whether this browser should notify me after pairing. A notification tells me a decision needs attention without exposing its site or account on the lock screen. Opening it takes me to the current pending decision; I still unlock to Allow, or may Deny while locked. This is decision metadata only and does not enable Grok Bot credential filling.

- AC-43.1 Given a completed active or suspended binding, When I explicitly enable notifications, Then support is checked and permission is requested only from my action; unsupported, denied, blocked and enabled states are explained, with iPhone Home Screen guidance. Visiting the page alone never prompts.
- AC-43.2 Given notification settings, When an unadmitted browser, cross-origin mutation, stale revision, unbound room or malformed subscription attempts a change, Then it is refused with fixed feedback; valid GET/POST/DELETE responses contain only availability, enabled state, public VAPID key and revision. Reset/revoke removes room subscriptions and intents.
- AC-43.3 Given a configured sender and validated Apple or Google endpoint, When a push is constructed, Then only an encrypted version and opaque intent are sent and only generic text is presented; session URL, code, verifier, website, reason, account and vault data are absent. Private VAPID material remains server-side and no failure reflects input or provider bodies.
- AC-43.4 Given a completed suspended source with a current subscription and even an active allowance, When Grok Bot asks for a login within existing limits, Then it queues pending metadata for at most 180 seconds and may send a generic notification; it never auto-approves. Allow requires active access and this copy’s local unlock; Deny can finish it while locked. Without a current subscription the suspended decision-only request remains refused.
- AC-43.5 Given a notification click, When intent resolution verifies admission, current account revision and an unexpired pending request, Then the exact owner page is focused or opened and its decision is selected once; expired, foreign, reset or already-decided intents lead to neutral resume and never approve anything. A reset during asynchronous work cannot restore old authority.
- AC-43.6 Given a neutral installed-app launch, When admitted cookies identify a live room, Then resume redirects there; otherwise it offers an explicit current same-origin bootstrap/invitation paste action and refuses direct session or foreign URLs. The service worker has no fetch/cache interception or vault persistence, and the manifest contains no long-lived session address.
- AC-43.7 Given rooms share this browser profile’s PushSubscription, When I choose Disable on this device, Then local opt-out is recorded before asynchronous work, the current-room mapping is removed and the browser subscription is unsubscribed globally. Other tabs fence old preference work; partial failures expose Retry, and a retained subscription cannot silently re-enable after reload. Browser and installed-app profiles have separate preferences, not a universal hardware identity.
- AC-43.8 Given automated Chromium uses a real service worker with synthetic event dispatch, When notification behavior is tested, Then the native display API and getNotifications verify foreground and background records and denied-permission refusal without replacing showNotification; push arrival and click focus/open remain synthetic; real provider acceptance, physical-phone receipt and opening a pending row require separate device-permission evidence and are not claimed from that test.

- AC-43.9 Given I already enabled notifications in this browser profile or installed app, When a later connection completes binding with permission still granted and its existing subscription present, Then it registers that room automatically without prompting or creating another subscription. With opt-out or missing/revoked permission/subscription, it requires explicit Enable. Reset/revocation cannot register stale rooms or restore vault access, but a fresh verified binding may reuse the remembered preference.

- AC-43.10 Given a stale enabled room mapping and missing browser permission or subscription, When the page reconciles through the public Worker, Then its authorized DELETE reaches the room, clears the mapping and renders blocked/disabled feedback without an endless Retry setup loop. Explicit Disable completes cleanup, repeat deletion is safe, and foreign, unadmitted and stale-revision mutations remain refused.
- AC-43.11 Given an existing paired connection with notification opt-in, When a developer sends a labelled test through the normal MCP decision-request path, Then the real room sender uses its current subscriptions and intent resolver under normal quotas and expiry. Manual mode asks for a decision; an owner-enabled allowance produces informational activity. No test endpoint bypasses admission or consent, no credential is looked up or released, and CLI output distinguishes accepted requests from unverified provider/device delivery.
- AC-43.12 Given an operator submits a canonical private page URL to `POST /admin/notifications/test`, When a dedicated current environment Bearer token authenticates before room lookup, Then only an existing live, bound connection with current opted-in admitted registrations receives a normal decision-only test under unchanged quotas and expiry. Missing/invalid configuration fails closed; wrong authorization, oversized/malformed bodies, foreign/normalized URLs, extra fields and forged public internal commands cause no dispatch. The script reads its URL from stdin and token from the environment, performs one REST request without retry or redirects, and prints only request state, strict aggregate provider counts/statuses/failure classifications and device delivery unverified. It cannot opt in, unlock, approve a fill or report phone receipt.

- AC-43.13 Given an existing browser subscription, When its application-server key differs from the current public sender key or cannot be read, Then the page removes its stale room mapping and never reports enabled or silently re-registers it. Only explicit Enable may unsubscribe and replace it; failed cleanup/replacement, opt-out and revision changes cannot restore stale authority. A matching subscription retains remembered consent without a new prompt.
- AC-43.14 Given an authorized admin test, When provider sends settle within the sender deadline, Then the response distinguishes accepted, gone and failed counts with bounded HTTP statuses and fixed failure classifications; mixed outcomes remain visible, expired subscriptions are pruned and unavailable/fenced sends are not called accepted. Provider bodies, endpoints, private URLs, tokens and credentials never enter the response, normal MCP output or browser status. HTTP 202 still describes request acceptance and does not establish system notification receipt.

- AC-43.15 Given the deployed Worker compatibility settings, When the actual encrypted sender performs a native fetch, Then accepted/rejected/expired provider statuses remain distinguishable and every redirect is refused without contacting its destination. The regression uses the real local Workers runtime and a loopback provider adapter, never a real subscriber or mocked fetch-option parser.
- AC-43.16 Given a paired receiver and a suspended subscribed phone, When the owner requests a password fill, Then Grok Bot discovers fields, skips live account lookup and requests the fill without selection before asking the owner to reopen the page. Status and discovery send no push. The initial pending request attempts one generic push per current subscription and polling with the same key sends no duplicates. No credentials are released while suspended. A hosted fill can remain pending without a subscription, so Grok Bot cannot infer delivery.

## US-44 Qualify real vault-to-browser delivery in disposable Docker browsers [M]

As a maintainer, I can repeat the credential path using a real encrypted vault and the actual extension before enabling it for Grok Bot. The agent browser is trusted; our MCP replies contain no credential values.

- AC-44.1 Given both pinned images and Docker are available, When I run `bun run test:docker-vault`, Then an owned volatile Vaultwarden and separate owner/agent Chrome containers run without a public debugging port, persistent vault volume or personal browser profile. Missing prerequisites fail the dedicated command.
- AC-44.2 Given disposable PBKDF2 and Argon2id accounts with encrypted logins, When the browser-owned source unlocks, pins a receiver and scripts a fresh selected-item decision, Then only signed recipient ciphertext reaches the agent extension; an independent HTTPS verifier accepts its submitted username, password and current six- or eight-digit TOTP.
- AC-44.3 Given a prepared field selection, When its document, element, type, form, action, visibility, epoch or deadline changes, Then it cannot be reused for input. Same-origin nested frames and open shadow roots are qualified; unsupported cross-origin, opaque and closed roots refuse explicitly.
- AC-44.4 Given the same MCP operation is retried, When its durable reservation already exists, Then no second release or input occurs. Disconnect prevents a new release; an uncertain input acknowledgement never permits automatic replay. Results and diagnostics contain only fixed status and role metadata.
- AC-44.5 Given a successful local run, When its evidence is reported, Then scripted approval, fixture authentication and private test orchestration are identified. It is not presented as production Grok pairing, protected observation isolation, marketplace installation, passkey support or a physical mobile journey. Owned resources are cleaned on success and failure.

## US-45 Approve a selected credential fill through the staging hosted receiver [M]

As a Vault Owner, I can verify the agent browser and approve one selected login on my own device, while the agent receives only bounded request and outcome metadata. This uses the trusted-browser profile in the [hosted transport proposal](adr/0042-staging-hosted-owner-extension-transport.md); protected native input retains its stronger qualification requirements.

- AC-45.1 Given `APP_ENV=staging`, When the connector lists tools, Then it exposes the three hosted browser methods separately from the independently gated protected fill port. Other environments do not implicitly activate this profile.
- AC-45.2 Given a successfully accepted six-digit code, When the agent requests browser pairing, Then one enrollment grant allows exactly one receiver within 120 seconds of acceptance. Automatic owner receipt/pin validation and extension own-key acknowledgement finish binding without manual fingerprint comparison or Approve browser. Retries reuse the same invitation/deadline; use, expiry and reset clear the raw invitation. A replacement needs a fresh code.
- AC-45.3 Given local unlock, a valid code-derived enrollment receipt and automatic exact-key acknowledgements, When a source opens, Then one transient signing generation becomes current only after server acceptance. Another page's source is not silently replaced. A reconnect or new unlock cannot revive old private authority.
- AC-45.4 Given a fill intent, When the page matches items, Then only logins matching their supported saved URI policy and containing every requested nonempty role qualify. Final delivery remains bound to the exact HTTPS destination origin. Multiple items require an explicit local choice. Names render only through owner-local text, and option values are numeric indexes; raw item IDs never enter DOM values, hosted commands, MCP output or diagnostics.
- AC-45.5 Given a legacy approved record, restored allowance or notification click, When an actual hosted fill is requested, Then no encryption occurs without a fresh local Allow fill gesture or an explicitly enabled current hosted fill allowance under AC-50.1. The gesture authorizes only the selected item, origin, roles, request, operation and original intent deadline. Deny remains possible without unlocking.
- AC-45.6 Given a ready intent within its original 180-second lifetime, When Grok Bot refreshes discovery and commits immutable field handles, Then the final binding lasts at most five seconds and must match local consent, current source and receiver, exact origin and actual browser target. Only signed HPKE recipient ciphertext is sent; TOTP conversion happens receiver-side.
- AC-45.7 Given in-flight matching or encryption, When lock, pagehide, reset, disconnect, suspension, transport loss or generation change occurs, Then late completions cannot send ciphertext or repopulate stale choices. Consumed operations cannot be replayed. Public receiver identity alone never restores vault access.
- AC-45.8 Given a hosted notification target announced before its private context, When the page resumes, Then it hides the duplicate decision-only row and queues explicit focus until current hosted metadata is available. It focuses once without allowing input; terminal/expired targets receive fixed feedback.
- AC-45.9 Given a receipt, When status is shown in the owner UI or MCP, Then `filled` means field input only, and `input_unknown` requires checking the browser before retry. Neither successful authentication nor protected DOM secrecy is claimed from those receipts.
- AC-45.10 Given a Google-style script-owned login without native forms, When the receiver discovers the visible username step and then the password step afresh, Then autocomplete token lists identify the username, hidden fields are excluded and each selected role can be filled without exposing values. Form-less fields group only within the same document or open shadow root. Outside the two reviewed owner-only username steps, explicit GET forms remain refused. Unresolved explicit form associations remain refused. Acquiring a native form owner or changing roots invalidates a prepared selection. A change after possible input returns `input_unknown`, with no automatic replay. Script-owned submission destinations and actual Google authentication are not qualified by the local fixture.

- AC-45.11 Given a hosted sign-in page, when the receiver discovers visible controls, then compatible username, current-password and single-code hints can be selected. Numeric keyboards alone, new or confirmation passwords, unrelated payment or address controls and isolated one-character code boxes do not qualify. A value too long for the control is refused before input. A masked field named as a one-time code, captcha or hint, a card security code or card-purpose field, a nested password confirmation or a conflicting label that appears on focus cannot receive a current password. Any other masked field can.
- AC-45.12 Given an unsupported native method or an unsupported submitter override on an otherwise eligible POST form, when a visible role is recognized, then only its unavailable role can be returned for that control. A top-level same-origin POST may target its own top or parent. A child cannot target its parent or top. An advertised WebAuthn hint grants no fill role or assertion.
- AC-45.13 Given a disposable vault, two Chrome profiles and a simulated MCP client, when the owner stops an allowance and denies a request, then even a late selection causes no input or POST. Separate fresh approvals and discoveries can subsequently fill username and password on successive pages, each with its own verified POST.

- AC-45.14 Given a separate authenticator challenge, when the agent discovers its controls, then explicit recovery, backup, coupon and discount indicators veto a code candidate, as does a card security code. SMS, phone and email wording alone does not, so those prompts are recognized like the authenticator prompt. Segmented boxes keep the stricter veto of every delivery method. A generic one-time-code hint alone does not confirm the requested method. A change to a conflicting method during focus prevents code input.
- AC-45.15 Given two eligible accounts under automatic consent, when a request lacks an account choice, then the agent must select an account and start a fresh operation. Disconnect during pending approval prevents late delivery.
- AC-45.16 Given a disposable OpenID Connect provider and an anonymous application session, when the agent fills login and then a separately approved authenticator challenge, then the application verifies the code exchange and signed identity before a new authenticated request succeeds.

- AC-45.17 Given an explicit authenticator group, when the first box advertises one-time-code and all six or eight controls qualify in order, then one TOTP selection enters one digit per box including leading zeros. A mismatched length, prefilled box, foreign owner, conflicting method or stale member prevents entry. An unexpected focus change, replacement or expiry after input stops all remaining digits and returns uncertainty.
- AC-45.18 Given a website asking for a second factor after a verified login, when it offers SMS, email and recovery prompts before the authenticator, then the recovery prompt receives no credentials, the SMS and email prompts are recognized as code fields without any input unless a caller requests one, and the receiver does not claim the site asked for an authenticator code. The separate authenticator submission must match the independent server verifier.
- AC-45.19 Given a receiver acknowledgement lost after real input, when the client retries the operation even after the website clears its field, then the outcome stays uncertain and the site observes one input event. An updated receiver needs a fresh confirmation before pairing again.

- AC-45.20 Given a stationary translated login panel in the top document, when its visible login fields remain reachable at their original bounds, then compatible fields can receive input. Movement, scaling, rotation, transformed frames and obstructed controls cannot qualify. A field's own label, linked or wrapping, may cover its centre and a partly cut-off field qualifies while its centre is inside the viewport; any other element over the centre still obstructs it. Discovery may report an in-viewport login behind an overlay as unavailable. Hidden helpers and zero-size input content remain excluded.
- AC-45.21 Given a provider-specific username or password hint, when the receiver checks its name, type and autocomplete tokens, then the intended credential must be selectable only on eligible controls. A masked field named as a one-time code, captcha or hint cannot receive the password; other masked fields, including token and pin fields, can. WebAuthn markup can be reported even when the browser ignores a nonstandard token list. This does not establish an active request.
- AC-45.22 Given login controls alongside search and newsletter forms, when the receiver discovers them, then framework login aliases and telephone or email fields with account wording can qualify only on eligible controls, and a field whose own, sibling or form wording says newsletter or mailing list never does. A field associated with an excluded form by ID remains excluded. A change to a search form during focus stops input.
- AC-45.23 Given a generic code input or a segmented challenge, when its name, label or autocomplete carries verification, authenticator or one-time-code wording (a bare code or pin counts only on a page with no password), then the receiver rechecks the label during input. Ambiguous references, a description alone, explicit discount codes and conflicting delivery methods cannot supply that evidence.

- AC-45.24 Given an otherwise ambiguous account or identity text field, when a native or ARIA label explicitly identifies a username, then the field can qualify. Conflicting purposes or loss of the label on focus prevent input.
- AC-45.25 Given an application that listens for text edits, when username, password and TOTP are filled in separate approved controls, then each receives one synthetic input event with no value in its event data, followed by one change event while the operation remains valid. Replaying the operation produces no additional event.

- AC-45.26 Given a bare conditional WebAuthn marker, when both identifiers specify the email login and no conflicting signals exist, then username selection is possible. Weak paired clues alone may only add unavailable roles. Hidden partners cannot supply the evidence. On an eligible POST form with the exact paired email and current-password pattern, the email field can be selected as a username. A conflicting label, ambiguous partner, hidden partner or partner replacement during focus prevents input.
- AC-45.27 Given a paired and unlocked staging receiver with local teaching off, when an agent requests a local example without owner review, then the request returns unavailable. After the owner enables one suggestion, a compatible point on the same active document highlights the field without input. Expiry, tab changes, navigation, stale elements, lock or receiver reset invalidate review.
- AC-45.28 Given a highlighted control, when the owner saves a revalidated example, then only its role, type, form and autocomplete categories enter a list of at most 20 distinct local examples. The owner can discard or clear examples. The client cannot read the list. Neither discovery nor fill authority changes.
- AC-45.29 Given an already paired staging browser with a live unlocked source and Ask every time, when Grok Bot points to an unrecognized Member ID beside a current password, then the owner can review the highlighted username on the access page. The owner never opens the extension. Decline, expiry, an automatic allowance or a changed field cannot authorize a retry.
- AC-45.30 Given the owner chooses **Use as username once**, when the agent rediscovers the login fields, then a fresh **Allow fill** is still required. The correction expires within 30 seconds and is consumed at preparation. The invoice remains protected until the agent submits and a separate authenticated request succeeds. No correction persists for future fills.
- AC-45.31 Given a pending username review, when the owner leaves sharing unchecked, declines or the field changes before confirmation, then the backend records no example. The agent cannot opt in or retrieve patterns. The separate popup workflow remains local.
- AC-45.32 Given the owner chooses to share and confirms a live target, when the extension returns an approved pattern, then only its category, suffix, name shape, ID shape and expiry are stored. Duplicate reports neither increase the row count nor extend retention. Cleanup proceeds after the session ends. Storage failure leaves the one-use correction and separate credential consent unchanged.
- AC-45.33 Given an owner viewing an HTTPS sign-in page, when they choose **Highlight fields** from the extension popup, then they can see recognized usernames, passwords and one-time codes and distinguish selectable from blocked fields. A blocked field can explain a missing POST, a submitter override, an obstruction or an inaccessible section. Only fixed descriptions reach the popup. No input, submission, review, persistence or agent disclosure follows. Hide, page interaction, navigation, target changes or 15 seconds clear the highlights.
- AC-45.34 Given a refused login form with a login identifier, numbered matching ID, email prompt, bare WebAuthn hint and a visible current password, when discovery runs, then it may report an unavailable username. A hidden or unrelated partner supplies no evidence. The combination grants no handle or passkey request.
- AC-45.35 Given a labelled top-level account step with no method, action, target, encoding or base destination, when the form contains only unnamed internal account controls and buttons, then a confirmed username can be selected with an optional current password. A precise sign-in account-name label requires a visible labelled password and an explicit sign-in button. Explicit GET, ambiguous roles, other inputs, named controls, external owners, image submitters and overrides remain blocked in this case. Preview distinguishes named controls, GET, destination attributes and overrides without exposing page data.
- AC-45.36 Given an approved selection on an unnamed form, when any bound field or submission rule changes, then preparation and live checks prevent further input. After possible input the receiver reports an uncertain outcome and does not retry. The stable synthetic pair produces no native form entries, no submission and no input without approval.

- AC-45.37 Given a top-level form with no method or destination, one unnamed labelled email step with username autocomplete, two distinct named text areas hidden with `display:none` and one unnamed “Continue with email” button outside the form explicitly linked by unique ID, when the receiver revalidates the entire step, then only username is selectable. Native serialization excludes the username. An extra control, external input, ambiguous label, override or changed binding stops the operation. After possible input the outcome is uncertain. No click or submission occurs.
- AC-45.38 Given a supported named account step on the top HTTPS document, when the owner previews or prepares a fill, then only the identified username and optional current password receive handles. Reject ambiguous purposes, competing submitters, a dialog ancestor, pre-existing dialog or GET methods, external associations and destination overrides. Leave other text fields and checkboxes untouched.
- AC-45.39 Given an authorized named login with the native navigation guard, when Chrome receives Enter, a request to submit or direct native submission after fill, then the intact form never navigates or discloses a synthetic marker through network URLs, history, browser logs or policy events. Normal submit events and script access to the intact form data still work. A late method reset or GET override must omit every marker from the fallback request.
- AC-45.40 Given a changed login or expired approval, when revalidation fails, then halt further input. Leave the method unchanged before any possible input. Report uncertainty after possible delivery, retain the guard and never automatically retry.
- AC-45.41 Given a staged email or account page with a hidden, empty password, when the accessible account label, field attributes and action agree, then only the identifier receives a handle. A visible or populated password, changed step or replaced Next button invalidates that selection. Never advance the page.
- AC-45.42 Given a named sign-in with weak autocomplete, when the login prompt and independent labels identify an account or a visible pair, then select only those fields. Conflicting labels, ambiguous identifiers, disabled inputs and alternate destinations remain blocked. An IAM account ID and remember-me or password visibility choices remain untouched.
- AC-45.43 Given a JetBrains or DigitalOcean top-level named login with only a literal fragment action and no method, when the complete labelled email step or required email and password pair qualifies, then offer just those roles. Covered fields remain visible in diagnostics without handles. Reject explicit GET, any other action, a conflicting label, extra control, base destination or submitter override. Revalidate throughout input and guard native navigation before the first write.
- AC-45.44 Given the reviewed Ubuntu One existing-account layout with distinct login and password recovery POST destinations, when the hosted receiver discovers the form, then both email and password are selectable. Preview and declined requests leave the fields untouched. Approved fill populates both without submitting. Block recovery even during input, reject changed destinations and replacement submitters, and permit a separate activation of the original Log In button. Verify both POST routes with synthetic markers in local Chrome only.
- AC-45.45 Given Apple Account embeds the reviewed sign-in panel directly, when the user highlights or selects the explicitly labelled identifier, then only the visible username is eligible. A saved login matching only the parent cannot be released. A matching login may deliver one approved username to the bound child. A duplicate, obscured, nested, sandboxed, moved or replaced panel or changed label fails closed. Public discovery never enters data or counts this step as verified sign-in.
- AC-45.46 Given an Okta or OneLogin public portal, when the user enters a supported organization host and chooses Open sign-in in a new tab, then the receiver opens the HTTPS destination without writing into the provider page or submitting a form. A lookalike or cross-provider address cannot trigger navigation. Only a login with a matching saved host and port can qualify there. A different organization or port fails the same check before sealing. If the owner highlights the login before discovery, clearing the preview on input must allow the approved fields to finish while all page mutation checks remain active. Public directory results distinguish a company prompt from a tested login.
- AC-45.47 Given a reviewed developer login in the top-level HTTPS page, when the owner approves eligible fields, then a linked label must leave part of the username directly accessible. For guarded forms the receiver must preserve an existing dialog method or install the guard before input. Enabling the bound submit button is allowed. A changed base or submitter override stops further input. Native submission must keep synthetic values out of the URL, history and network even after a method reset.
- AC-45.48 Given a reviewed HCP Terraform or New Relic GET form, when the owner sees the URL exposure warning and approves once, then only the empty username may receive input. Keep GET intact and do not submit. An active or newly enabled allowance, stale approval, replay, sibling host, changed destination, extra control, override or frame cannot authorize input. Stop on mutation and report uncertainty after possible input. The public directory separates these one-time approvals from unrestricted field discovery and verified sign-ins.
- AC-45.49 Given the reviewed ClickUp login and a Bitwarden login for the exact HTTPS application, when the owner approves a single fill, then only the selected email or password fields may receive input. Both controls must stay visible and the form must resolve to the current document despite the asset base. Guard native navigation before the first edit. Reject changed destinations, controls, roles, frames, unrelated hosts, allowances, replay and legacy approvals. Stop after a guard change and report uncertainty after possible input. Never click the login button or infer a session from discovery.
- AC-45.50 Given a top-level form with no method and no action, one account with the username role, at most one current password and only hidden inputs, checkboxes, one submit button or unnamed buttons besides them, when the owner previews and approves a fill, then the account and any rendered password are selectable without matching an exact layout or button text. Before the first write the receiver sets `method="dialog"` on the form. Enter, the submit button, a request to submit or direct native submission then never navigates or puts a synthetic marker into a URL, history, log or server request. A later method reset, foreign POST action or submitter override leaves the native fallback without any entry. A second password, new-password purpose, registration wording, extra text box, explicit GET, foreign action, external or associated control, submission override, image submitter, base target, dialog element or child frame keeps the form withheld.
- AC-45.51 Given a bot check in place of the sign-in form, when Grok Bot looks for fields, then it learns that a person is needed, receives no field to fill and asks me to complete the check in the hosted browser. After I finish, a new discovery returns the real fields. A login page that only contains a verification widget keeps its fields and does not interrupt me.
- AC-45.52 Given a sign-in page built from many small components, such as Reddit's 65, when Grok Bot looks for fields, then the username and password are available. A page with an excessive number of components or elements is still refused.
- AC-45.53 Given saved sign-in forms from real websites, when a code change is proposed, then Chrome replays them offline and the change fails if a labelled field is missed, a decoy gains a role or an input has no label.



## US-46 Test each delivery seam independently before a full journey [M]

As a maintainer, I can run a small isolated test for installation, discovery, pairing, consent, encryption, or lifecycle, then compose only the layers relevant to a failure.

- AC-46.1 Given a clean checkout, When I choose a row in the [hosted test matrix](architecture/testing-strategy.md#hosted-delivery-tests-run-the-smallest-relevant-slice-first), Then its command names an existing independently runnable suite and states which components are real and which are fixtures. A skipped opt-in journey is reported as unexecuted.
- AC-46.2 Given mocked external authentication or local HTTPS page fixtures, When a browser test passes, Then it proves the named layout/transport/input behavior, not acceptance by a real public website or Bitwarden Cloud.
- AC-46.3 Given the dedicated Docker command and preprovisioned pinned images, When a composed journey runs, Then it requires actual Docker Chrome and a disposable real Vaultwarden, uses only owned resources and reports fixed failure phases. It cannot silently fall back to a fake vault or personal browser.
- AC-46.4 Given a staging deployment, When qualification is reported, Then evidence identifies exact source/build/extension bytes, the actual endpoints and the observed side effect. Local Wrangler or fixture transport results are not relabeled deployed staging evidence.
- AC-46.5 Given a physical phone and actual Grok browser, When the user follows installation, admission, unlock, single-code enrollment, notification and Allow/Deny steps, Then any unavailable browser policy, OS permission or remote fixture access is reported explicitly. A synthetic service-worker event, scripted approval or desktop mobile viewport is not physical-phone receipt or a completed Grok journey.


## US-47 Finish hosted setup with one code and control one shared connection [M]

As a Vault Owner, I provide one six-digit code to finish human binding. My other admitted copies show the same connection status while vault keys remain on the locally unlocked source. The [setup/status rationale](adr/0043-single-code-enrollment-and-shared-connection-status.md) makes agent/control-plane trust explicit.

- AC-47.1 Given successful current-code acceptance, When enrollment authority is created or reconstructed, Then one grant binds that confirmation, connection and account revision and expires exactly 120 seconds from acceptance. Pending storage cannot expose a grant before confirmation commits; overlapping saves/reconstruction cannot revive failed or consumed authority.
- AC-47.2 Given an unspent grant, When pairing is retried or concurrent receivers redeem it, Then retries reuse the same invitation/deadline and at most one receiver activates. The raw invitation is retained only for retry and clears on use, expiry or reset; its use cannot renew enrollment.
- AC-47.3 Given the exact enrolled offer and receipt, When the owner and receiver handle them, Then automatic pin validation and own-key acknowledgement complete binding without manual comparison or Approve browser. Wrong offer/key/epoch, missing or malformed receipt and stale revision refuse. This is not host/extension attestation or independent malicious-agent/service protection.
- AC-47.4 Given an expired/consumed grant or lost/replaced/reset receiver, When pairing is attempted, Then the bounded `confirmation_required` result directs a fresh code via Disconnect and reconnecting Bitwarden. An already unlocked vault, late offer or new epoch cannot silently enroll another recipient. When the receiver disconnects while the page stays connected, the vault card withdraws the active access message and shows how to obtain a fresh six-digit code on that same page. Grok Bot reuses the same connection. On a phone the notice stays at least 12 CSS pixels below Disconnect at default text size.
- AC-47.5 Given two admitted copies of one connection and one local unlock, When the room broadcasts `unlocked`, `awaiting_confirmation` or `active`, Then both show Connected/Disconnect. The passive copy remains locally locked and performs no vault token/sync call, key derivation or unlock report. An unrelated connection remains independent.
- AC-47.6 Given one source and one passive copy, When the passive copy backgrounds/locks, Then the source remains active. When either copy selects Account Disconnect, Then both return to login, source work is fenced, and an in-flight old active frame cannot restore Connected before/after the new revision.
- AC-47.7 Given a passive Connected copy, a remembered receipt or an active legacy allowance, When a hosted fill arrives, Then none enables encryption without actual local unlock and a fresh Allow fill or an explicitly enabled current hosted fill allowance under AC-50.1. Keys are never copied between pages or persisted for continuity.
- AC-47.8 Given a receiver opened in a tab, When the page loads, Then it shows Chrome toolbar instructions without invitation or reset controls. Grok Bot verifies the toolbar popup before requesting the code. A bound code alone does not establish receiver pairing.
- AC-47.9 Given a paired browser without a webhook, when the owner approves during a default fill wait, then Grok Bot can observe readiness on the same operation without setup or another chat message. Given explicit owner opt-in, when Grok Bot registers the routine UUID, then only that receiver pairing can emit its ready and completed events. Repeated polls send no duplicate events. Removal, replacement and mismatched destinations stop delivery. The sender key stays outside MCP. When the destination is missing, the unlocked source can verify it with a single test event. Removal during verification prevents activation.
- Given a prepared field, when Chrome loses focus before dispatch or the content script explicitly refuses before input, then the receiver returns `refused`. A lost reply or possible partial input returns `input_unknown`. Neither outcome permits replay.
- AC-47.10 Given a pending or in-flight operation, when the caller waits up to three seconds, then the original operation can return readiness or a terminal receipt. A timeout preserves polling with the same key. No wait or event can grant approval or repeat input.
- AC-47.11 Given a paired browser and a current fill, when an app monitor reads repeatedly, then only unexpired ready or completed operation IDs for this connection, account and pairing appear. Reads neither consume events nor disclose websites, accounts or credentials.
- AC-47.12 Given an outstanding operation, when a helper waits for up to 30 seconds, then approval or confirmed completion returns the matching event. Denial, expiry and pairing loss end the wait without an event. Timeouts grant no authority. A second waiter cannot start a second delivery.

## US-48 Select a login according to its saved URI rules [M]

As a Vault Owner, my login's saved URI policies determine where it can be offered. Matching does not guess from a title or combine fields from different entries. The [supported policy subset](adr/0044-saved-uri-policy-for-owner-selected-logins.md) is explicit about full-URL limitations.

- AC-48.1 Given decrypted personal logins, When matching and sealing run, Then both use the same structured URI/match rules. URI-free, malformed and name-only entries cannot qualify; a later matching URI can qualify the same item without changing its requested-field requirements.
- AC-48.2 Given saved match modes, When eligibility is evaluated from an exact origin, Then Default/null and Base/0 use companion Base domain behavior, Host/1 includes the port and Never/5 refuses. Starts with/2, Exact/3 and Regex/4 refuse without full-URL evidence. Custom client default preferences are not silently imported.
- AC-48.3 Given public/private hosted suffixes or saved schemeless/HTTP URIs, When the pinned full-private-PSL matcher runs, Then tenant boundaries remain distinct and the receiver still inserts only into its validated exact HTTPS origin/target.
- AC-48.4 Given a Docker-like login whose second URI is a Default Hub URI, When username/password are requested for a sibling login origin, Then that item may qualify while a URI-free title-matching entry does not. If the selected item lacks TOTP, a TOTP request refuses without borrowing another entry's seed.
- AC-48.5 Given several eligible entries, including equal titles, When the owner chooses, Then owner-only text may distinguish them with usernames and the selection value remains a local numeric index. No username, raw item ID or URI content enters MCP, hosted commands, status or diagnostics; fresh Allow fill remains required.
- AC-48.6 Given a valid bare hostname passed to local login lookup, When it is matched, Then it is normalized to an HTTPS lookup under the same saved URI policies. Bare paths, ports, userinfo, whitespace, malformed hosts, IP/local addresses and insecure URLs refuse. A bare lookup does not authorize a bare delivery destination; sealing still requires a canonical HTTPS origin. Real PBKDF2 and Argon2id Vaultwarden outcome tests exercise lookup and delivery separately.

## US-49 Understand and control the connection on desktop and phone [M]

As a Vault Owner, I can recognize Grok Bot's browser and my own vault device in the approved connection design, and reach a pending decision before secondary controls on my phone.

- AC-49.1 Given either public page, When it renders, Then the supplied square Grok Bot app icon and correctly spaced name appear with the cobalt blue connection design and self-hosted fonts. The icon retains its original inverted light/dark artwork; the pages remain blue/light. The product remains identified as an independent integration.
- AC-49.2 Given a pending fill at phone width, When the access page renders, Then its decision card precedes vault controls and device invitations, with visible, labeled Allow fill and Deny actions. Connected account text and Disconnect remain centered; no visual state grants local keys to a passive copy.
- AC-49.3 Given desktop and mobile layouts, When regression checks run in pinned Chrome, Then reviewed screenshots, overflow and geometry checks detect displaced content. Setup previews remain bounded and keyboard scrollable, and their Copy button copies the complete prompt.
- AC-49.4 Given the new visual treatment, When login, confirmation, approval or Disconnect runs, Then existing binding, expiry, consent and source-local key rules remain enforced. The illustration and a Connected label are not evidence of website sign-in.

## US-50: Allow repeated hosted fills while retaining control

As the Vault Owner, I can enable an allowance and observe requests without repeated approval prompts.

- **AC-50.1**: Given an unlocked source and explicitly enabled one-hour allowance, when login/password/TOTP requests arrive, then eligible fills complete without another Allow fill press.
- **AC-50.2**: Given unused automatic authority, when expiry, Stop, lock, suspension or disconnect occurs, then readiness/sealing/delivery cannot use that authority, including work awaiting asynchronous completion.
- **AC-50.3**: Given a previously stored decision-only grant, when upgraded or synchronized, then Ask is restored until the owner explicitly re-enables it.
- **AC-50.4**: Given automatic requests, when displayed or notified, then the page shows read-only status and push is informative; clicking only focuses the page.
- **AC-50.5**: Given several eligible accounts and no chosen handle, when an automatic fill arrives, then needs_account asks the agent to resolve choice rather than selecting the first item.

## US-51: Choose among website accounts without revealing credentials

As Grok Bot, I can ask which eligible accounts exist for one website and request a chosen opaque handle.

- **AC-51.1**: Given two eligible items, when discovered, then count, generic or explicitly shared aliases and individual field capabilities distinguish them within a three-minute lifetime.
- **AC-51.2**: Given a stale or wrong-site/source handle, when used, then it is refused; public metadata contains no credentials, raw vault IDs, titles or usernames.
- **AC-51.3**: Given one item without TOTP, when that handle requests TOTP, then another item's seed is never used.
- **AC-51.4** Given a lookup with zero or more results, when another device saves a matching website, then the next lookup finds the eligible login without reconnecting. Unchanged matches retain their handles, labels and original deadline.
- **AC-51.5** Given a selected login, when its website is removed, the login is trashed or sync fails before release, then no credentials are delivered. A failed lookup reports unavailability.
- **AC-51.6** Given twenty matching logins, when the owner opens the login dropdown on desktop or phone, then search appears inside it and filters names and usernames locally without regard to case. Each row highlights every literal match and preserves its original spelling. Choosing a login closes the dropdown. Escape closes it without approving. Hiding a selection clears it and disables approval. Even one remaining result requires explicit selection and approval of the original login. Clearing search restores all options and removes the highlights.
- **AC-51.7** Given a disconnected or suspended owner page, when its locally unlocked connection becomes active again, then it requests one additional vault sync automatically. Repeated active updates and locked pages do not trigger sync.

## US-52: Identify and update the installed extension

As the owner and agent, we can compare the installed build with the intended staging download.

- **AC-52.1**: Given a published build, when downloading and opening the popup, then archive filename, receipt, setup prompt and installed version identify the same numeric version and source commit; stable aliases contain identical bytes and an unpacked update requires explicit reload.

- **AC-52.2**: Given the unpacked hosted extension, when Chrome displays its manager, toolbar or popup, then it uses the GBB Orb in Shield app icon and canonical receiver name; native 16/32/48/128-pixel PNGs are covered by the artifact receipt, and the popup loads its icon without additional permissions.
- **AC-52.3**: Given an idle or restarted worker, when its own popup requests setup data, then it wakes and returns a fresh public identity after worker loss; connected transport keeps its existing 20-second ping rather than keeping disconnected workers permanently active.
- **AC-52.4**: Given a 320- or 440-pixel popup content area, when the heading and connection cards render, then left and right insets are equal and at least 24 pixels, and the body stays within the page bounds.

## US-53: Read and navigate the landing page accessibly

As a visitor, I can read the connection labels, address the brand link through speech or assistive technology, and load a small production client without missing browser assets. The website, access page, Home Screen icon and hosted extension consistently identify GBB with the owner-selected Orb in Shield app icon. Extension toolbar images have native 16/32/48/128-pixel sizes; individual Grok Bot/vault marks and existing videos remain unchanged.

- **AC-53.1**: Given desktop and mobile widths, when the small hero labels render, then their foreground/background contrast is at least 4.5:1.
- **AC-53.2**: Given the visible Grok Bot / Bitwarden wordmark, when Chrome exposes the link to assistive technology, then its accessible name matches that visible text.
- **AC-53.3**: Given a fresh browser, when it follows the declared icon or requests /favicon.ico, then it receives a complete image rather than a 404 HTML fallback.
- **AC-53.4**: Given the shipped minified client, when inspected and loaded, then it contains only the copy and click-to-play enhancements without development diagnostics and retains functional copy controls.
- **AC-53.5**: Given fresh profiles without extensions or retained page storage, when desktop and mobile Lighthouse audits run, then these four regressions are absent and the actual scores, configuration and source build are retained.

## US-54: Load the landing page without avoidable browser work

- **AC-54.1**: Given a fresh profile and unchanged desktop/mobile Lighthouse settings, when three consecutive audits of each profile run, then every category scores 100 and every report is retained.
- **AC-54.2**: Given the approved typography/artwork, when the landing loads, then its three fonts are discovered before styles and a small full-square display logo is served while the original PNG/font bytes remain unchanged.
- **AC-54.3**: Given build-specific setup text, when Copy is pressed, then the entire displayed prompt is copied exactly; clipboard refusal shows fixed feedback and focuses the preview, without shipping React hydration.

- **AC-54.4**: Active landing font files total less than 90 KB; their family, selected weight and input/output hashes are recorded. Original fonts and notices remain available, and desktop/mobile visual checks pass against reviewed baselines.

## US-55: Keep connection preferences visible and device controls together

- **AC-55.1**: Given desktop width, when Stay informed is visible, then it shares the QR card's column and follows it vertically; at phone width both follow primary approval/vault controls without overflow.
- **AC-55.2**: Given a new local Bitwarden connection, when unlock succeeds, then When Grok Bot should ask opens; a subsequent manual collapse remains until another connection begins.
- **AC-55.3**: Given kuro.name.alex@example.com, when its display label is generated, then it is ku***ex@example.com; short names remain more heavily masked without overlapping fragments, and every label stays within 80 characters.

## US-56: Pair with a self-hosted companion on its own address

- **AC-56.1**: Given a companion deployed without `PUBLIC_ORIGIN`, when Grok Bot requests a pairing link through the deployment's workers.dev or custom-domain address, then the link, its QR image and the redirect to the page address all name that address over `https://`; the hosted deployment keeps naming `https://gbb.salir.one`.
- **AC-56.2**: Given `PUBLIC_ORIGIN` set to a bare https origin, when a link is issued, scanned, opened or handed off to another browser through any host of that deployment, then the link, both QR codes and the redirect name the configured origin, and the page socket accepts only that origin.
- **AC-56.3**: Given `PUBLIC_ORIGIN` with plain http on a public host, a path, query, fragment, user info or no scheme, when pairing or an operator test notification is requested, then no link is issued and access-page routes answer `503 PAIRING_UNAVAILABLE`, and the doctor, run with the same value exported, reports the variable.
- **AC-56.4**: Given a local Worker behind an HTTPS tunnel started with `PUBLIC_ORIGIN` set to the tunnel address, when the owner opens the pairing link, then the page opens through the tunnel and the full unlock, six-digit pairing and Approve/Deny journey works there.

## US-57: Save access observations after stopping vault access

- **AC-57.1**: Given observed manual/automatic approvals and hosted fill results, when the owner refreshes, presses Disconnect and refreshes again, then Download access log (.jsonl) saves the retained observations as separate valid JSON lines, without re-unlocking or restoring a grant.
- **AC-57.2**: Given Bitwarden Disconnect has ended access and its new pairing window expires, when that tab refreshes to the expiry page, then the read-only export retains the same history and creates no socket, vault request or source authority.
- **AC-57.3**: Given credential-shaped extras, free-form reasons, account identities or URL paths/queries/fragments accompany metadata, when retained data and JSONL are inspected, then none of those values appears. Only a destination origin, fixed status/field-role/approval enums, timestamps and local correlation references enter exported events.
- **AC-57.4**: Given polling, refresh and reconnect repeat unchanged snapshots, when activity is recorded, then unchanged observations are deduplicated. Manual/allowance approval and reported filled/input_unknown outcomes remain distinct; no entry asserts successful sign-in. Missing prior request metadata remains unknown.
- **AC-57.5**: Given more than 1,000 observations, when the owner exports, then only the latest 1,000 are retained and the export discloses dropped events and possible observation gaps. Another paired page address cannot export this page's history.
- **AC-57.6**: Given corrupt/oversized retained history or storage refusal/quota exhaustion, when the owner disconnects or downloads, then disconnect remains usable, invalid data cannot enter the export, history loss is recorded, and unavailable refresh retention has fixed visible feedback.
- **AC-57.7**: Given an in-flight fill without its receiver receipt, when this tab disconnects, loses its transport or reloads, then the journal marks the outcome unconfirmed without claiming prior input was recalled. A later receipt can still report its actual observed result.
- **AC-57.8**: Given desktop and mobile-width Chromium with the actual page assets and fixture room metadata, when the owner downloads after refresh/disconnect and again after expiry, then real JSONL files are saved, controls do not overflow, and expiry performs no vault traffic or new socket connection. This does not constitute a physical-phone filesystem or real-vault qualification.

## US-58: Reproduce GBB tutorial production from this repository

As a maintainer, I want GBB video source and tools versioned with GBB, so I can revise a film without access to another project's checkout.

- Given a GBB checkout and the documented media toolchain, when a new tutorial run is prepared, then its scenarios, approved voice settings, source assets and run ownership come from GBB and no existing run is overwritten.
- Given local recording, when the child process starts, then infrastructure and provider credentials are absent from its environment.
- Given no explicit premium/publication opt-in, when the operator runs review commands, then no paid narration or publication is permitted.
- Given an uncertain premium request or upload, when the command is repeated, then no blind duplicate request is sent.
- Given an owner-approved release manifest, when its media bytes have changed or the OAuth channel is wrong, then publication is refused before any upload.
- Given successful publication, when it is reported public, then processing, the named English caption track, playlist membership and public status have been checked; existing videos are not deleted or changed.
- Given the saved Salir instrumental, when another film reuses it, then its clean master, generator, provenance and mix settings remain available and listening review is repeated for that film.


## US-59: Use the receiver on dynamic login pages and identify packaged builds

As an owner, I can fill an authorized login when the page changes its visual styling during focus or input, while safety-changing mutations still stop the operation.

- AC-59.1 Given selected visible fields with current authorization, When focus/input handlers change only class/style without changing safety, Then the fill completes; geometry, visibility, occlusion, destination and form checks still run around every effect.
- AC-59.2 Given a page hides a selected field during focus or input, When its safety check runs, Then it refuses before input or reports uncertain input after a possible effect, without automatic replay.
- AC-59.3 Given an invitation outside the companion's lowercase twenty-two-character token grammar, When it is pasted into the receiver, Then no connection attempt sends it; a built popup opens the configured companion origin.
- AC-59.4 Given a candidate public extension package, When its manifest is packed, Then `version` contains only valid numeric Chrome components and `version_name` preserves the full release label; oversized or all-zero numeric versions refuse packaging.
- AC-59.5 Given release archives or public npm tarballs, When they are assembled, Then project license and attribution accompany the artifacts, receiver/companion ZIPs include third-party notices, and multi-architecture provenance names each target's own upstream runtime digest. Native publication remains subject to its existing qualification gates.

## US-60: Assess release readiness from accurate setup and evidence records

As a maintainer or Vault Owner, I want setup instructions and release evidence to state the actual profile, trust assumptions and unresolved gates, so I can assess access and publication without treating a local demonstration as deployed assurance.

- **AC-60.1**: Given the README and connection guide, when a reader selects a profile, then they can distinguish the default decision-only companion, explicitly enabled staging trusted-browser fill and protected native activation gates; the preview discloses plaintext in its trusted receiver/destination browser and does not claim malicious-host confidentiality.
- **AC-60.2**: Given the browser-admission instructions, when another browser has only a long-lived page address, then the documentation states that it still needs admission through the current one-time thirty-second invitation; it also states the per-room Secure, HttpOnly, SameSite=Lax `__Host-` cookie and fixed ten-minute unfinished-setup deadline without equating admission with vault unlock or release approval.
- **AC-60.3**: Given a source candidate, local test result, dry-run or owner report, when readiness is recorded, then the documentation identifies that evidence level and does not infer a deployed source version, successful real-account journey, credential input, submission or sign-in from it.
- **AC-60.4**: Given missing original redistribution grants for bundled development skills or artwork, when release attribution is assessed, then the inventory records the affected content and retained evidence, and publication of that content remains blocked until its actual grant is retained or it is excluded/replaced; no license is invented and an application dependency-license pass is not used as rights clearance.
- **AC-60.5**: Given the scoped security-verification baseline and operator checklist, when a maintainer reviews release status, then reviewed source and coverage limits are disclosed, final exact-source checks and live qualification remain separate gates, and no comprehensive independent-audit or production-activation claim is made.

- AC-60.6 Given release inputs, when checks run, then a failed required documentation or browser job prevents tagging. A draft requires the existing matching tag and commit. Extracted tarballs match the intended package, and instructions distinguish example configuration, extension descriptor, local test ZIP and staging receiver.
- AC-60.7 Given a provider comparison, when results are reported, then observed roles, unavailable roles, inaccessible pages and unobserved challenges are separate. A fixture score or public-page hint cannot establish authenticated use or a population coverage percentage.

## US-61 — Keep the trusted Chrome receiver up to date

As a Vault Owner, I want to see which version is running in Grok Bot’s browser and receive compatible updates without interrupting credential input.

- AC-61.1 Given a development installation, when the receipt describes another build at the same numeric version, then the popup identifies the difference. A failed or invalid check never reports success.
- AC-61.2 Given a store installation with an active input, when Chrome downloads a newer release, then the receiver drains current work before reloading. The new worker needs fresh pairing and reconciles the original cleanup deadlines.
- AC-61.3 Given an incompatible or unidentified receiver, when the agent requests a fill, then the hub refuses new input and the owner can see that an update is needed.
- AC-61.4 Given the README, the staging install page or its setup prompt, when a reader looks for the extension, then each offers a direct Chrome Web Store link and a direct ZIP link. The default site offers neither.
- AC-61.5 Given a release tag with a newer receiver version, when its checks pass, then CI submits that exact package to the existing store item. A version already in the store or in review changes nothing.
- AC-61.6 Given an older version still in review, an approved version awaiting publication or a listing taken down, when a release tries to deliver, then the run fails with the reason and leaves the store unchanged.

## US-62 — Withdraw website access from the owner’s phone

As a Vault Owner, I want a time limit and an immediate way to remove Grok Bot’s website sessions, even if the agent stops cooperating.

- AC-62.1 Given an unlocked owner and dedicated browser, when the owner enables cleanup and authorizes a fill, then the site appears with its original 24-hour deadline after durable registration. Further login steps cannot renew it.
- AC-62.2 Given a managed login and a protected invoice, when the owner forces cleanup, then the tab closes, a fresh invoice request is unauthorized, local site data is gone and an unrelated session remains usable.
- AC-62.3 Given a provider and a distinct active application, when the owner confirms the application origin, then it inherits the earliest deadline. Grok Bot can request early cleanup with one stable request key. Replaying a request cannot affect a later login.
- AC-62.4 Given a disconnected browser, when the owner orders emergency cleanup, then credential access ends immediately. The extension can retrieve the order after restart without restoring pairing. The UI never claims successful erasure from a disconnect alone.
- AC-62.5 Given a failed removal, when Chrome wakes, then the receiver retries. A lost acknowledgement after successful removal retries only the receipt. The owner must approve a new fill after cleanup even if a wider allowance still exists.
- AC-62.6 Given a visitor without a connection, when they select **Receiver privacy policy** in the footer, then the static page at `/privacy` explains what data leaves each device, who can see it and how to remove it. Both site variants publish the same policy without requiring JavaScript.
- AC-62.7 Given a cleanup confirmation, when the receiver disconnects, then the card shows the saved policy and explains how to refresh. An interrupted opt-in stays off until explicitly enabled. A saved policy stays on with a warning that cleanup may be delayed. Waiting at the dialog alone does not disconnect the receiver.

## US-63 — Monitor and control browser access on a phone

As a Vault Owner, I want to see what Grok Bot is requesting and stop automatic access without searching the page.

- Given the [mobile rollout switch](reference/feature-flags/pairing-page-v2.md) is off, or the initial viewport exceeds 640 CSS pixels, opening the page keeps the existing layout.
- Given an opted-in 393 × 852 phone with default text size, the initial unlock action and invitation shortcut fit on screen. After unlocking, a standard single request shows its destination and decision controls above history. Long origins, warnings, additional requests and enlarged text may extend the page.
- Given active automatic access, show the confirmed mode, remaining time or until-disconnect scope and Stop allowing. Display the local account when available. Never infer a successful sign-in or combine unrelated requests.
- Given recent observations, show up to three results from this tab and allow reviewing earlier results. An approval alone cannot produce a filled label. Disconnect and the existing access log export remain available under their original conditions.

## US-64 — Approve one website and account until disconnect

As a Vault Owner, I want one decision to cover the username, password and verification code available for my chosen account.

- Given an eligible request on staging, when I choose **Allow until disconnect**, subsequent matching requests can proceed on a new document or return visit without another tap.
- Given a different origin, another account, an ambiguous match without a current selection or a mandatory manual flow, the permission cannot authorize delivery.
- Given **Only this fill** or **Deny**, no new permission survives the request.
- Given active permissions, I can see the site, account and allowed fields and revoke one or all. Revocation blocks pending delivery. Lock or disconnect clears all permissions.

<!-- ===== docs/spec/06-tool-contracts.md ===== -->

# 6. Tool contracts

Status: **DRAFT v4 proposal**. New rules below are proposed contract repairs, not evidence of implementation or approval. Strict SEC-2 remains a release gate; protocol v0 alone does not prove that a response followed a fresh human prompt. [Chapter 13](spec/13-extension-autofill-profile.md) defines the target receiver/controller boundary; the plaintext `FillBackend` interface is now removed and section 13.7 records the bounded local opaque-controller implementation; production/fill capabilities remain gated. Public tools, schemas, identifiers and phase placement remain unchanged. The retained schema description that says “inside the executor” denotes secure receiver-side processing in this profile, never credential values inside the host controller.

Namespace: `cursor.keychain` (same as 1Password). JSON Schema draft 2020-12. All tool results are JSON objects. Tools mirror 1Password names; new ones are marked **NEW**; changed ones are **EXTENDED** (additive, backward compatible).

| Tool | Status | Mirrors |
|------|--------|---------|
| `GetCredentialProviderStatus` | EXTENDED | itself |
| `RequestBitwardenConnect` | NEW | `RequestOnePasswordConnect` |
| `SetBitwardenPreference` | NEW | `SetOnePasswordPreference` |
| `SearchBitwardenItems` (P2, ADR-014) | NEW | *(none — opt-in metadata-only discovery)* |
| `RequestBitwardenLogins` | NEW | `RequestOnePasswordLogins` |
| `FillCredential` | EXTENDED | itself (dispatch by `entry_id` prefix) |
| `RequestBitwardenSaveLogin` (P2) | NEW | `Vault save kind:"login"` (generate) |
| (no tool) Disconnect | settings UI only | 1Password disconnect |

## 6.0 Common result envelope and errors

Every result is one of:

```text
{ "ok": true, "...": "tool-specific" }
{ "ok": false, "error": { "code": "APPROVAL_DENIED", "message": "string, no secrets", "retryable": false, "next_action": "use_secure_form" } }
```

Schema for the error object:

```json
{
  "$id": "grokbot:keychain/error",
  "type": "object",
  "required": ["code", "message", "retryable", "next_action"],
  "additionalProperties": false,
  "properties": {
    "code": { "$ref": "grokbot:keychain/error-code" },
    "message": { "type": "string", "maxLength": 300 },
    "retryable": { "type": "boolean" },
    "retry_after_s": { "type": "integer", "minimum": 1 },
    "next_action": {
      "enum": ["retry", "retry_after", "re_request_logins", "use_secure_form", "request_connect",
               "reconnect", "wait_user_client", "navigate_to_form", "request_box_help",
               "use_vault_save_login", "ask_user", "none"]
    },
    "details": { "type": "object", "additionalProperties": { "type": ["string", "number", "boolean"] }, "maxProperties": 8 }
  }
}
```

`details` MUST NOT contain usernames, item ids, titles, URIs with paths/queries, or key material (SEC-1). Allowed: `connection_label`, `website_host`, `entry_id`, `state`.

### Error code catalogue (`ErrorCode`)

| Code | Meaning | retryable | default next_action |
|------|---------|-----------|---------------------|
| `FEATURE_DISABLED` | Flag off for this user | no | use_secure_form |
| `FEATURE_UNAVAILABLE` | Reviewed receiver/capability absent, or P2 write capability absent | no | use_secure_form (native); use_vault_save_login (P2 write) |
| `INVALID_ARGUMENT` | Schema/limit violation | no | none |
| `INSECURE_ORIGIN` | Not https / forbidden scheme / IP literal | no | none |
| `NOT_CONNECTED` | No connection | no | request_connect |
| `CONNECTION_REVOKED` | Revoked by user/Bitwarden or repeated auth failures | no | reconnect |
| `CONNECTION_AMBIGUOUS` | Several connections, none chosen | no | ask_user |
| `PAIRING_FAILED` | Bad/expired token, handshake failed | yes | request_connect |
| `RELAY_UNAVAILABLE` | Cannot reach relay | yes | retry_after |
| `USER_CLIENT_OFFLINE` | Peer not connected to relay | yes | wait_user_client |
| `USER_CLIENT_LOCKED` | Vault locked in UserClient | yes | wait_user_client |
| `APPROVAL_DENIED` | User rejected | no | use_secure_form |
| `APPROVAL_TIMEOUT` | No decision within timeout | yes | use_secure_form |
| `CREDENTIAL_NOT_FOUND` | No matching item | no | use_secure_form |
| `CREDENTIAL_AMBIGUOUS` | Several matches and no selection possible; retry with keywords | yes | retry |
| `HOST_MISMATCH` | Active page / credential URI origin differs from grant | no | navigate_to_form |
| `GRANT_GONE` | Unknown, consumed, or receiver lost it | no | re_request_logins |
| `GRANT_EXPIRED` | TTL passed | no | re_request_logins |
| `GRANT_PENDING` | Approval still pending | yes | none |
| `PAGE_NOT_ACTIVE` | Sign-in page not the active tab | yes | navigate_to_form |
| `UNSUPPORTED_PAGE` | Method picker / SSO-only / passkey-only page | no | request_box_help |
| `NO_LOGIN_FORM` | No fillable form found | yes | navigate_to_form |
| `FILL_FAILED` | Browser/automation error | yes | retry |
| `TOTP_UNAVAILABLE` | Credential lacks TOTP | no | use_secure_form |
| `RATE_LIMITED` | NFR-6 exceeded | yes | retry_after |
| `SIGNUP_ALREADY_COMPLETED` | Regeneration refused after sign-up completed | no | ask_user |
| `PROTOCOL_ERROR` | Malformed/unknown message, version mismatch | yes | use_secure_form |
| `INTERNAL` | Unexpected | yes | use_secure_form |
| `FILL_IN_PROGRESS` | Another operation owns this grant or browser | yes | none |
| `SUBMISSION_UNKNOWN` | Submission may have happened; automatic replay is unsafe | no | ask_user |
| `APPROVAL_POLICY_UNVERIFIED` | Fresh per-release human approval cannot be established for the configured client | no | use_secure_form |

### 6.0.1 Authenticated execution context (proposed)

The Tool Service supplies `user_id`, `conversation_id`, `agent_id`, and `browser_id` from the authenticated runtime, never from tool parameters or page content. Grant operations are scoped to that exact tuple; an opaque `entry_id` is not authorization. A grant outside that tuple returns `GRANT_GONE` without host, state, owner, or existence details. A connection outside `user_id` returns `NOT_CONNECTED`. One authoritative transport/key epoch belongs to the user/connection; authenticated isolated receiver subcontexts bind each request/grant to its full tuple without copying transport state or invalidating another context. The Fill Controller and receiver repeat these checks over the authenticated private channel. Chrome tab IDs, document generations and receiver/subcontext identities come from trusted runtime/browser metadata, never model arguments. Settings operations require the signed-in connection owner; they are not agent tools. A pending disconnect fences all subcontexts' requests and fills with `CONNECTION_REVOKED`; Settings shows cleanup pending and never claims verified erasure until acknowledgment.

Status: **PROVISIONAL** (contract design; validation in the test plan).
- **CT-AUTH-1:** When a caller supplies a grant outside its authenticated execution context, the Tool Service shall reject the operation with `GRANT_GONE` before issuing a protocol request or browser input.
- **CT-SECRET-1:** Before returning a receipt, the Extension Credential Receiver shall validate its allow-listed metadata against credential values it holds and replace a rejected result with the constant `INTERNAL` error.

Value-aware filtering runs inside the receiver, before zeroization, and includes its errors and callbacks. The controller and backend apply schema/field allow-lists only; no plaintext values or comparison dictionary cross the receiver boundary. This filter is defense in depth, not a promise to detect arbitrary encodings or page-reflected content. Stock v0 clients with unverified approval policy return `APPROVAL_POLICY_UNVERIFIED` for real-vault requests; fake-client/sample-data tests can run with an explicit test fixture policy, never a production bypass.

## 6.1 GetCredentialProviderStatus (EXTENDED)

Description (to copy into the tool): *Check how to handle the login on the site you are on. Mandatory at a direct username/password sign-in to an existing account, after checking the user's vault and before any in-chat form. Returns routing guidance and connection health only, never credential values, item titles or sites, or tokens. Read-only. Not for the Grok Bot vault; use Vault list.*

Input: unchanged `{}` (`additionalProperties:false`).

Output schema:

```json
{
  "type": "object",
  "required": ["ok", "route", "providers", "instructions"],
  "additionalProperties": false,
  "properties": {
    "ok": { "const": true },
    "route": {
      "description": "Single recommended next step.",
      "enum": ["use_provider:bitwarden", "use_provider:onepassword", "offer_connect:bitwarden", "offer_connect:onepassword", "secure_form"]
    },
    "providers": {
      "type": "array",
      "items": {
        "type": "object",
        "required": ["provider", "state", "guidance"],
        "additionalProperties": false,
        "properties": {
          "provider": { "enum": ["onepassword", "bitwarden"] },
          "state": { "enum": ["not_connected", "connected", "degraded", "reconnect_required", "declined", "disabled"] },
          "guidance": { "enum": ["use", "offer_connect", "do_not_offer", "wait_user_client", "reconnect", "unavailable"] },
          "user_client_online": { "type": ["boolean", "null"], "description": "null when relay does not support peer presence (G-01)." },
          "requires_human_approval": { "type": "boolean", "description": "true for Bitwarden MVP; used to warn routine authors (AC-12.4, G-20)." },
          "paused_until": { "type": ["string", "null"], "format": "date-time", "description": "Denial-protection pause for new requests only; null when inactive." },
          "connections": {
            "type": "array",
            "maxItems": 5,
            "items": {
              "type": "object",
              "required": ["connection_id", "label", "state"],
              "additionalProperties": false,
              "properties": {
                "connection_id": { "type": "string", "pattern": "^bwc_[0-9A-HJKMNP-TV-Z]{26}$" },
                "label": { "type": "string", "maxLength": 40 },
                "state": { "enum": ["connected", "degraded", "revoked"] },
                "last_seen_age_s": { "type": ["integer", "null"], "minimum": 0 }
              }
            }
          }
        }
      }
    },
    "instructions": { "type": "string", "maxLength": 600, "description": "Plain-language routing text for the agent. No secrets." }
  }
}
```

Routing algorithm (normative):
1. Drop providers with `state in {disabled}`.
2. Candidates = providers with `guidance == "use"`. If one -> `use_provider:<it>`. If two -> use per-user `preferred_provider` if set, else `onepassword` (existing behaviour), tie-breaker documented in `instructions`.
3. Else if a provider has `guidance == "offer_connect"` and the user has said they use it (stored per-user flag `uses_<provider>`), -> `offer_connect:<provider>`.
4. Else `secure_form`.
`degraded`, paused, or approval-policy-unverified Bitwarden is not a candidate (`guidance:unavailable` for the latter two). Instructions identify the actual cause: peer offline -> open the UserClient or use Secure Form; relay unavailable -> wait/retry or use Secure Form; denial pause -> owner Settings/remaining pause; unverified approval policy -> Secure Form because the configured client is unsupported. Do not describe a pause or unverified policy as an offline app. Unknown presence on a healthy stock relay is not proof of offline status.

## 6.2 RequestBitwardenConnect (NEW)

The retained native tool schema below is unchanged. For the primary journey its Connect surface routes to the owner webpage; the separately versioned access-coordination MCP profile must define and qualify its own setup/status contract before implementation. This native schema is not an implemented public MCP login tool.

Description: *Put a Connect Bitwarden card below your message: an optional shortcut that lets the user's Bitwarden logins fill on Grok Bot's computer after they approve each one in Bitwarden. Call only when GetCredentialProviderStatus says you may offer it and the user told you they use Bitwarden, or when the user asks to set up Bitwarden; offer once. When the user asks to disconnect, don't call this tool; point to Settings > Connect apps > Bitwarden > Disconnect. Tell the user the card is optional and they can type the login instead (RequestUserForm). Never paste a pairing token in chat. This does not end your turn; you are resumed automatically when they connect, then call GetCredentialProviderStatus again. When the user says they don't use Bitwarden call SetBitwardenPreference with declined true.*

Input:
```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "label": { "type": "string", "minLength": 1, "maxLength": 40, "description": "Optional display name, e.g. 'Personal'. Default 'Bitwarden'." },
    "pairing": { "enum": ["psk_token", "rendezvous"], "default": "psk_token", "description": "rendezvous is P2." }
  }
}
```
Output:
```json
{
  "type": "object",
  "required": ["ok", "status"],
  "additionalProperties": false,
  "properties": {
    "ok": { "const": true },
    "status": { "enum": ["card_shown", "already_connected"] },
    "connection_id": { "type": "string" },
    "message": { "type": "string", "maxLength": 300 }
  }
}
```
Errors: `FEATURE_DISABLED`, `INVALID_ARGUMENT`, `RATE_LIMITED` (card offered > 1 per conversation). An explicit retry after failed pairing reuses the owner-bound `unconnected` metadata row with new keys and pairing generation. MVP permits one active Bitwarden connection per user: a concurrent/repeated Connect reuses the pending card/connection; a degraded connection is repaired or disconnected rather than creating a second pairing. Explicit user retry after a failed card is permitted and does not count as another unsolicited offer. A declined/not-using preference is enforced server-side for unsolicited offers; a direct owner setup request may still open the card.
Resume event (system message to agent, not a tool result): `{"type":"credential_provider_connected","provider":"bitwarden","connection_id":"bwc_..."}` or `{"type":"credential_provider_connect_failed","provider":"bitwarden","code":"PAIRING_FAILED"}`.

Primary Connect UI requirements: title "Connect Bitwarden"; open the owner access page, unlock Bitwarden there, confirm both sides of the same receiving-account/source/receiver/scope challenge, then show that access requires the page to remain connected. Offer **Use local CLI for persistent availability** as an explicit alternative. Do not require installing a CLI or copying a pairing token in temporary mode. Explain fresh per-release approval, the displayed original credential expiry and source-lease cutoff, receiver-only destination plaintext and bounded abrupt-loss semantics. Native PSK-token field/manual-start cases below and in US-1 are retained technical adapter compatibility scenarios; they do not define default onboarding. This UI is a proposed surface, not a shipped Connect card or qualified Bitwarden consent integration.

## 6.3 SetBitwardenPreference (NEW)

Input: `{ "type":"object", "required":["declined"], "additionalProperties":false, "properties": { "declined": {"type":"boolean"}, "uses_bitwarden": {"type":"boolean", "description":"Record that the user says they use Bitwarden (enables offering Connect)."} } }`
Output: `{ "ok": true, "declined": boolean, "uses_bitwarden": boolean }`. Per user, not per device. Connecting clears `declined`. Errors: `FEATURE_DISABLED`, `INVALID_ARGUMENT`.

## 6.3a SearchBitwardenItems (NEW, P2, ADR-014)

Description: *Search the user's connected Bitwarden vault for login item names and registrable hosts matching a query (Stage 1 metadata discovery). Requires per-connection opt-in (`allow_item_name_discovery: true`) and a UserClient supporting the managed `credential-discover` extension. Never returns usernames, passwords, TOTP, notes, custom fields, URI paths/queries, or raw Bitwarden item IDs. Pass a returned `item_ref` into `RequestBitwardenLogins` to request explicit human permission (`SEC-2`) to use that credential on a specific web page.*

Input:
```json
{
  "type": "object",
  "required": ["query"],
  "additionalProperties": false,
  "properties": {
    "query": {
      "type": "string",
      "minLength": 2,
      "maxLength": 80,
      "description": "Search term (service name or domain fragment). Wildcards and empty queries are rejected."
    },
    "connection_id": { "type": "string", "pattern": "^bwc_[0-9A-HJKMNP-TV-Z]{26}$" },
    "limit": { "type": "integer", "minimum": 1, "maximum": 10, "default": 5 }
  }
}
```

Output:
```json
{
  "type": "object",
  "required": ["ok", "items", "truncated"],
  "additionalProperties": false,
  "properties": {
    "ok": { "const": true },
    "items": {
      "type": "array",
      "maxItems": 10,
      "items": {
        "type": "object",
        "required": ["item_ref", "name", "hosts"],
        "additionalProperties": false,
        "properties": {
          "item_ref": {
            "type": "string",
            "pattern": "^bwi_[0-9A-HJKMNP-TV-Z]{26}$",
            "description": "Ephemeral opaque handle (TTL <= 300 s) bound to (user, conversation, agent, connection)."
          },
          "name": { "type": "string", "minLength": 1, "maxLength": 120 },
          "hosts": {
            "type": "array",
            "maxItems": 5,
            "items": { "type": "string", "maxLength": 253 }
          }
        }
      }
    },
    "truncated": { "type": "boolean" }
  }
}
```

Rate limit: `<= 30` queries/hour/connection. Errors: `FEATURE_DISABLED` (opt-in off), `FEATURE_UNAVAILABLE` (stock Protocol v0 UserClient lacks `credential-discover`), `INVALID_ARGUMENT`, `NOT_CONNECTED`, `CONNECTION_AMBIGUOUS`, `USER_CLIENT_OFFLINE`, `USER_CLIENT_LOCKED`, `RATE_LIMITED`.

Local managed qualification (2026-12-02): the native controller maps this existing tool contract to ordinary `{operation:"search",context_ref,input}`. Trusted owner management must select our explicitly versioned paired-peer profile; no stock discovery API is claimed or probed. The receiver alone retains raw mappings and produces the existing public output. The public MCP companion remains unchanged. A selected request uses `item_ref`; pending-request deduplication includes that opaque selection, so two accounts on the same origin cannot share one pending grant. Unsupported `keywords`/`repick` refuse before pending-intent reuse. See [the private managed contract](spec/07-architecture.md#79-local-managed-discovery-profile) and [US-23](spec/05-user-stories-acceptance.md#us-23-local-managed-metadata-discovery-and-exact-item-selection-p2-rc1-local-qualification). Real human approval remains gated; local fixtures retain unverified-human/production capabilities false.

## 6.4 RequestBitwardenLogins (NEW)

Description: *Ask Bitwarden for the user's logins: everything the task needs, up to five at once. First open the sign-in page in the box browser. Grok Bot sends each request through Agent Access, the user approves each one in Bitwarden, and you are told which logins were granted, by entry_id, never a username or password. Then call FillCredential with that entry_id on each sign-in page. Write goal and reason in the user's language with no names, account identifiers, or secrets. To the user call these their Bitwarden logins and say Bitwarden approved it and Grok Bot filled it; never "saved login".*

Input:
```json
{
  "type": "object",
  "required": ["goal", "logins"],
  "additionalProperties": false,
  "properties": {
    "goal": { "type": "string", "minLength": 1, "maxLength": 140 },
    "connection_id": { "type": "string", "pattern": "^bwc_[0-9A-HJKMNP-TV-Z]{26}$" },
    "logins": {
      "type": "array", "minItems": 1, "maxItems": 5,
      "items": {
        "type": "object",
        "required": ["website", "reason"],
        "additionalProperties": false,
        "properties": {
          "website": { "type": "string", "format": "uri", "pattern": "^https://", "minLength": 9, "maxLength": 2083,
                       "description": "Absolute https URL of the sign-in page. Fill is bound to this exact origin." },
          "reason": { "type": "string", "minLength": 1, "maxLength": 100 },
          "item_ref": { "type": "string", "pattern": "^bwi_[0-9A-HJKMNP-TV-Z]{26}$",
                        "description": "Optional opaque item reference from SearchBitwardenItems (ADR-014). Still requires fresh explicit human approval (SEC-2) and exact origin verification (SEC-6/SEC-7)." },
          "keywords": { "type": "array", "minItems": 1, "maxItems": 5, "items": { "type": "string", "minLength": 1, "maxLength": 50 } },
          "repick": { "type": "boolean", "default": false }
        }
      }
    }
  }
}
```
Output (immediate):
```json
{
  "type": "object",
  "required": ["ok", "request_id", "status", "grants"],
  "additionalProperties": false,
  "properties": {
    "ok": { "const": true },
    "request_id": { "type": "string", "pattern": "^bwr_[0-9A-HJKMNP-TV-Z]{26}$" },
    "status": { "enum": ["pending_approval"] },
    "approval_timeout_s": { "type": "integer" },
    "grants": {
      "type": "array", "minItems": 1, "maxItems": 5,
      "items": {
        "type": "object",
        "required": ["entry_id", "website", "state"],
        "additionalProperties": false,
        "properties": {
          "entry_id": { "type": "string", "pattern": "^bwg_[0-9A-HJKMNP-TV-Z]{26}$" },
          "website": { "type": "string" },
          "state": { "enum": ["pending", "error"] },
          "error": { "$ref": "grokbot:keychain/error" }
        }
      }
    }
  }
}
```
Each valid login binds the authenticated browser and agent context at creation. `website` outputs contain the normalized origin only. Reject userinfo, fragments containing secrets, malformed ports, and forbidden hosts before logging; validate URL semantics beyond the schema pattern.

Partial failure rule: if some logins fail validation (e.g. one host mismatch) the call still returns `ok:true` with those grants in `state:"error"`; if **all** fail return `ok:false` with the first error.

Approval note (mandatory per-grant state-change notification; never wait for the rest of the batch; MUST contain no secrets):
```json
{
  "type": "object",
  "required": ["type", "provider", "request_id", "event_id", "results"],
  "additionalProperties": false,
  "properties": {
    "type": { "const": "credential_approval" },
    "provider": { "const": "bitwarden" },
    "request_id": { "type": "string" },
    "event_id": { "type": "string", "description": "Opaque durable notification id for delivery deduplication." },
    "results": {
      "type": "array",
      "items": {
        "type": "object",
        "required": ["entry_id", "website", "state", "revision"],
        "allOf": [{ "if": { "properties": { "state": { "const": "granted" } }, "required": ["state"] }, "then": { "required": ["expires_at"] } }],
        "additionalProperties": false,
        "properties": {
          "entry_id": { "type": "string" },
          "website": { "type": "string" },
          "state": { "enum": ["granted", "denied", "timed_out", "not_found", "ambiguous", "cancelled", "error", "expired", "revoked", "consumed"] },
          "revision": { "type": "integer", "minimum": 1 },
          "expires_at": { "type": "string", "format": "date-time", "description": "Absolute server deadline; required by the behavioral contract when state is granted." },
          "expires_in_s": { "type": "integer", "minimum": 0, "description": "Advisory remaining time at dispatch; never authorization to fill." },
          "error_code": { "$ref": "grokbot:keychain/error-code" }
        }
      }
    }
  }
}
```
Notification delivery is at least once. Persist the grant state/revision and metadata-only outbox event in one DB transaction; deliver only to the authenticated originating conversation/agent, deduplicate `event_id`, and ignore lower/equal revisions per grant. Recheck state and absolute expiry before dispatch: replace a stale `granted` event with the current `expired`/`revoked`/`consumed` snapshot at its newer revision; never extend TTL for delivery. A granted result includes `expires_at`; `expires_in_s` is advisory remaining time at dispatch. Immediately before resuming the agent, the trusted receiving runtime rechecks current grant state/expiry against server time and suppresses a stale granted announcement. The model never uses a relative countdown as authorization. On authoritative receiver transport or connection-controller restart fence every subcontext in the old transport epoch; loss of only one isolated operation subcontext/browser fences only that context. Reconcile affected in-flight grants with an unresolved persisted submission intent as `consumed` (`SUBMISSION_UNKNOWN`); reconcile other lost granted credentials as `revoked` (`GRANT_GONE`) and abandoned pending requests as `error` (`GRANT_GONE`), then enqueue those updates; do not silently resend. A final batch summary is optional and contains current states only. No notification is sent into an ended conversation; state/audit cleanup still occurs.

A previous `APPROVAL_DENIED` for this origin in the same authenticated task blocks re-request before any protocol send unless the Tool Service has a new direct owner-message authorization for that retry. Agent text, page content, repick and keyword changes do not clear denial.

An `id` query for `repick:false` may reuse a previously approved item only while its credential ID is still inside a live receiver grant in this same authenticated context. After consume/expiry/restart, any owner-authorized new request uses domain/search and fresh selection; never persist vault item IDs to preserve this optimization. Reusing an item selector never reuses approval or authorizes another release.

Behavioural rules: duplicate websites in one call -> `INVALID_ARGUMENT`. `repick:true` only discards matching grants in the same authenticated context before requesting anew and **bypasses** the 30 s idempotency window (G-19). Request sending is idempotent per `(user_id, conversation_id, agent_id, browser_id, connection_id, website_origin, keywords_hash, 30 s)` window: a repeat call within the window while pending returns the same `entry_id`. Each such request is additionally fenced to its receiver epoch; the same public request arguments cannot reactivate an abandoned epoch. Controller status checks use the project-owned `getRequestStatus` adapter, not an invented upstream status endpoint; they stop on final states and never trigger another credential release.

## 6.5 FillCredential (EXTENDED)

Description addendum: *entry_id values starting `bwg_` are Bitwarden grants: Grok Bot's secure fill component, not you, types the login into the active tab and submits. You never receive a username, password, or code, and learn only whether the fill was submitted. Submitted is not signed in, so check the page afterwards.*

Canonical public input (the checked-in [schema](../schemas/fill-credential.schema.json) and validator own this wire shape):
```json
{
  "type": "object",
  "required": ["entry_id", "site"],
  "additionalProperties": false,
  "properties": {
    "entry_id": { "type": "string", "minLength": 1, "maxLength": 64 },
    "site": { "type": "string", "format": "uri", "pattern": "^https://" },
    "mode": { "enum": ["login", "totp_only", "fill_new_password"], "default": "login" },
    "submit": { "type": "boolean", "default": true }
  }
}
```
Output:
```json
{
  "type": "object",
  "required": ["ok", "submitted", "fields_filled"],
  "additionalProperties": false,
  "properties": {
    "ok": { "const": true },
    "submitted": { "type": "boolean" },
    "fields_filled": { "type": "array", "items": { "enum": ["username", "password", "totp"] } }
  }
}
```
The earlier `auto`/`username_only`/`password_only`, public `complete`, and extra output fields were a draft extension proposal conflicting with the canonical schema; they are not public parameters or implemented compatibility aliases. Login stage selection and same-item continuation belong to the private receiver workflow. `totp_only` and `fill_new_password` remain P2 schema values and are unavailable in the local PR-09 login slice; no phase capability is promoted by this clarification.
Execution contract (proposed normative order; Bitwarden path only):
1. Authenticate and authorize the context in 6.0.1, then resolve owner-scoped durable grant metadata without contacting the receiver or releasing credentials. An owner-authorized `SUBMISSION_UNKNOWN` returns that same non-retryable error with `ask_user` before capability, epoch, expiry or generic consumed checks, including when the receiver is missing, incompatible or restarted. Otherwise return `GRANT_GONE` if missing/consumed/revoked or from an old receiver epoch, `GRANT_EXPIRED` if expired, and `GRANT_PENDING` if pending/pending_creation. Before permitting new/live native work, validate the managed receiver's initialized/restricted capability profile: missing/incompatible capability returns `FEATURE_UNAVAILABLE` with `use_secure_form`; unverified fresh approval returns `APPROVAL_POLICY_UNVERIFIED`. Validate mode/kind without requesting plaintext.
2. Atomically claim the grant operation and exclusive authenticated browser control; contention returns `FILL_IN_PROGRESS` without input or queuing. Bind a unique operation to receiver session/epoch, real Chrome tab ID, document generation, frame and exact HTTPS grant origin. `site` is a hint, never authority. Commit durable operation intent before dispatch. Agent input/navigation waits or fails while the fill owns control; reconnect cannot silently substitute a receiver or target.
3. Establish screenshot, DOM, accessibility-tree, event and value-attribute observation exclusion **before** locating/focusing fields or permitting receiver input. Password inputs remain masked outside fill windows. Keep every filled field sensitive until confirmed cleared or its document is destroyed; withhold observations if masking cannot be guaranteed. A private CDP channel may reach the extension worker and trusted tab metadata, but never carries credential values or raw host typing commands.
4. The receiver independently checks grant/owner/epoch/absolute expiry and target document before each input and submit. Method picker/SSO-only pages return `UNSUPPORTED_PAGE`. Receiver-internal field selection uses autocomplete, types, labels and open Shadow DOM (G-12); password/confirmation input requires visible enabled `type="password"` targets. Reject ambiguous, hidden, readonly or non-password targets; refuse cross-origin/non-HTTPS form actions (`HOST_MISMATCH`/`INSECURE_ORIGIN`) and GET credential submission (`UNSUPPORTED_PAGE`) before insertion. Revalidate focus and document identity instead of following a changed active target.
5. The receiver fills internally from its already approved transient item; the controller dispatches only an opaque `fillGrantedLogin` operation. The controller records durable potential-submission intent before dispatching a submitting operation, and the receiver records its operation's input/submit progress before those effects. Persist/return bounded acknowledgment metadata only. Replayed operation IDs return a recorded outcome or an unavailable result without another input/submit. If submission may have occurred but acknowledgment is lost, consume/discard the grant and return `SUBMISSION_UNKNOWN`/`ask_user` without automatic retry. `submitted:true` means an acknowledged submission action, never successful website authentication. Internal operation/receipt field schemas require their implementation contract; they add no model-facing parameters here.
6. The receiver clears inserted credential values before returning browser control after success, `submit:false`, known submission failure or timeout. `submitted:false` is a known no-submit outcome. If cleanup is unconfirmed, withhold inspection and return `FILL_FAILED` unless submission uncertainty requires `SUBMISSION_UNKNOWN`; receiver loss requires quarantine/discard of that browser context. A clean, acknowledged username-only stage may privately retain the same released item for the next password stage of this one origin-bound workflow under its original absolute TTL. Password/login completion, `submit:false`, uncertainty or unsafe input consumes/discards the item. There is no public completion flag, renewed deadline or another credential release.
7. Filter receipt metadata in the receiver before discarding values; controller/backend independently validate allowed fields. Apply expiry/disconnect/conversation-end cancellation before further input. A valid pre-input rejection preserves the grant. Release ownership only after verified cleanup or quarantine/discard makes agent control safe; clearing owned input fields alone is not a claim that arbitrary page copies or process memory were erased. Return field names and allowed outcomes only; perform any site-specific signed-in verification afterward through a qualified redacted observation path as a separate task.

Status: **PROVISIONAL** (technical design; no runtime validation claimed).
- **CT-FILL-1:** While a fill operation owns a browser, the browser broker shall reject competing credential fills with `FILL_IN_PROGRESS` before they emit input.
- **CT-FILL-2:** If the pinned document changes before credential input, then the Extension Credential Receiver shall stop the operation without typing into the replacement document.
- **CT-SUBMIT-1:** If submission acknowledgement is lost after dispatch may have occurred, then the Fill Controller shall return `SUBMISSION_UNKNOWN` without replaying submission.
- **CT-NOTIFY-1:** When a grant changes state, the notification service shall enqueue its state and revision without waiting for other grants in the batch.

## 6.6 RequestBitwardenSaveLogin (NEW, P2; requires D-3)

Input:
```json
{
  "type": "object",
  "oneOf": [
    { "required": ["site", "username_ref"], "not": { "required": ["regenerate_for"] } },
    { "required": ["regenerate_for"], "not": { "anyOf": [{ "required": ["site"] }, { "required": ["username_ref"] }, { "required": ["password_rules"] }, { "required": ["title"] }, { "required": ["collection_hint"] }, { "required": ["connection_id"] }] } }
  ],
  "additionalProperties": false,
  "properties": {
    "site": { "type": "string", "pattern": "^https://", "maxLength": 2083, "description": "The https sign-up page." },
    "username_ref": { "type": "string", "minLength": 1, "description": "Opaque owner/conversation-bound Secure Form field reference, resolved only inside the executor; no username value enters tool arguments. This secure ingress adapter is proposed and requires platform capability validation." },
    "title": { "type": "string", "minLength": 1, "maxLength": 80, "description": "Non-secret proposed title; defaults to host. Never returned to the model from a vault response." },
    "password_rules": {
      "type": "object", "additionalProperties": false,
      "properties": {
        "length": { "type": "integer", "minimum": 8, "maximum": 64, "default": 16 },
        "lowercase": { "type": "boolean", "default": true },
        "uppercase": { "type": "boolean", "default": true },
        "digits": { "type": "boolean", "default": true },
        "symbols": { "type": "boolean", "default": true }
      }
    },
    "collection_hint": { "type": "string", "maxLength": 60, "description": "Shown to the user as a suggestion; user picks in Bitwarden." },
    "regenerate_for": { "type": "string", "pattern": "^bwg_", "description": "Replacement allowed only before any submission intent exists; otherwise SIGNUP_ALREADY_COMPLETED (conservative, not proof of account creation)." },
    "connection_id": { "type": "string" }
  }
}
```
Output schema:
```json
{
  "type": "object",
  "required": ["ok", "request_id", "entry_id", "state"],
  "additionalProperties": false,
  "properties": {
    "ok": { "const": true },
    "request_id": { "type": "string", "pattern": "^bwr_[0-9A-HJKMNP-TV-Z]{26}$" },
    "entry_id": { "type": "string", "pattern": "^bwg_[0-9A-HJKMNP-TV-Z]{26}$" },
    "state": { "const": "pending_creation" }
  }
}
```
Asynchronous save note schema (delivery/authorization/revision rules in 6.4 apply):
```json
{
  "type": "object",
  "required": ["type", "provider", "request_id", "event_id", "entry_id", "revision", "state"],
  "additionalProperties": false,
  "properties": {
    "type": { "const": "credential_save_result" },
    "provider": { "const": "bitwarden" },
    "request_id": { "type": "string" },
    "event_id": { "type": "string" },
    "entry_id": { "type": "string" },
    "revision": { "type": "integer", "minimum": 1 },
    "state": { "enum": ["created", "denied", "timed_out", "cancelled", "error"] },
    "error_code": { "$ref": "grokbot:keychain/error-code" }
  }
}
```
 The save event uses `created` as a vault-write outcome; the associated `kind:new_login` grant moves `pending_creation -> granted`, so `FillCredential` uses the ordinary granted-state checks. A denial/timeout/error discards the generated value in the receiver; no generated value reaches the controller.

`regenerate_for` is an alternative input containing only that field. Authorize the metadata first. If any submission intent is recorded, return `SIGNUP_ALREADY_COMPLETED` before generic consumed/expired handling and ask the user to verify account state. The code means regeneration is unsafe, not that Grok Bot proved account creation. Otherwise resolve the owner-bound site, secure username reference, and generation rules from the still-live unsubmitted grant, never from new model parameters; a consumed/expired/lost grant returns `GRANT_GONE`/`GRANT_EXPIRED`. Replacing an unsubmitted vault item requires a separately approved update/create capability and fresh human approval; if unavailable return `FEATURE_UNAVAILABLE`, retaining the previous item. Never delete or overwrite a usable credential based only on an agent-reported page rejection.

Password policy equals the generator semantics at https://bitwarden.com/help/generator/ (length/classes); implemented locally in the receiver using a CSPRNG (no agent input of any password).

## 6.7 `sign-in` skill change (normative text delta)

Replace step 2 ("1Password") with:

> 2. Password manager: at a username-and-password login that no saved Vault login fits, call `GetCredentialProviderStatus`. Follow its `route`:
>    - `use_provider:onepassword` -> `RequestOnePasswordLogins` then `FillCredential`.
>    - `use_provider:bitwarden` -> wait for any login redirect to settle on the actual sign-in form URL (G-12), then `RequestBitwardenLogins` then `FillCredential`. Wait for the approval note; do not call `FillCredential` on a pending `entry_id`. On `APPROVAL_DENIED`, `APPROVAL_TIMEOUT`, `USER_CLIENT_OFFLINE`, `USER_CLIENT_LOCKED`, `CREDENTIAL_NOT_FOUND`, or `APPROVAL_POLICY_UNVERIFIED`, go to step 3. On `FILL_IN_PROGRESS`, await the current fill result rather than issuing another fill; on `SUBMISSION_UNKNOWN`, inspect the page through the redacted browser view and ask the user before starting another sign-in attempt.
>    - `offer_connect:<provider>` -> offer the matching Connect card once, only if the user told you they use it.
>    - `secure_form` -> step 3.
>    Never mention a provider the user has not said they use. To the user say "Bitwarden approved it and Grok Bot filled it".

Sign-up step: "Signing up where the user lets you pick the password": if Bitwarden is connected and `RequestBitwardenSaveLogin` is available (P2) use it; else `Vault save kind:"login"` as today.

One-time codes: add "when Bitwarden filled the code (`mode:totp_only`) you are done".

`vault` skill: line "try 1Password next when it is connected" becomes "try the connected password manager next, as the `sign-in` skill says".

## 6.8 Settings and card UI contract (non-tool)
- Settings > Connect apps: row "Bitwarden" with states Not connected / Connected / Reconnect needed; actions Connect, Disconnect; detail pane shows label, paired date, last used, audit list, relay URL (advanced), pairing method. Use plain text "Bitwarden" (never "BitWarden") and a generic vault/key icon until Bitwarden trademark/logo clearance (D-6, G-13) is obtained; include attribution *"Bitwarden is a trademark of Bitwarden, Inc."*
- Owner-only Settings operation `setPreferredProvider{preferred_provider:null|"onepassword"|"bitwarden"}` atomically clears the user's previous preference and sets at most one new preference. This operation is not exposed as an agent tool. If the preferred provider is unusable, routing still selects another usable candidate. `SetBitwardenPreference` remains limited to declined/uses flags.
- Denial protection is orthogonal to connection state: `paused_until` prevents new credential requests using `RATE_LIMITED`, `next_action:retry_after`, and `retry_after_s`; existing granted fills retain normal TTL/authorization checks. **PROVISIONAL test/default candidate, owner approval required before activation:** fifth `APPROVAL_DENIED` decision in a sliding 600 s window pauses requests for 600 s. Other failures do not count. Expiry clears the pause; owner Settings Resume clears the window/pause and audits the action. Agent retry never resumes it early.
- Cancel targets explicit request/grant IDs in the owner's authenticated receiver subcontext/conversation, is idempotent, abandons only their pending protocol IDs, and instructs the receiver to discard/revoke the still-live granted members of that request. It does not rotate the connection's authoritative transport epoch, transfer ownership or invalidate another subcontext's grants; whole-connection disconnect/revoke fences every subcontext. It cannot undo completed submission or a remote vault release. No cancellation protocol message is invented for v0.
- Deep link `grokbot://app/v1/plugin/native?id=bitwarden`.
- Chat companion card while pending: "Waiting for your approval in Bitwarden for <host> (reason: <reason>)" with Cancel, timer to timeout. Plain text only (SEC-14).

## 6.9 Shared schemas

Register the two absolute `$id` schemas in 6.0 and below before validating references in other schema blocks. No unresolved local `$defs` reference is implied. `ErrorCode` contains exactly the catalogue strings:

```json
{
  "$id": "grokbot:keychain/error-code",
  "type": "string",
  "enum": [
    "FEATURE_DISABLED",
    "FEATURE_UNAVAILABLE",
    "INVALID_ARGUMENT",
    "INSECURE_ORIGIN",
    "NOT_CONNECTED",
    "CONNECTION_REVOKED",
    "CONNECTION_AMBIGUOUS",
    "PAIRING_FAILED",
    "RELAY_UNAVAILABLE",
    "USER_CLIENT_OFFLINE",
    "USER_CLIENT_LOCKED",
    "APPROVAL_DENIED",
    "APPROVAL_TIMEOUT",
    "CREDENTIAL_NOT_FOUND",
    "CREDENTIAL_AMBIGUOUS",
    "HOST_MISMATCH",
    "GRANT_GONE",
    "GRANT_EXPIRED",
    "GRANT_PENDING",
    "PAGE_NOT_ACTIVE",
    "UNSUPPORTED_PAGE",
    "NO_LOGIN_FORM",
    "FILL_FAILED",
    "TOTP_UNAVAILABLE",
    "RATE_LIMITED",
    "SIGNUP_ALREADY_COMPLETED",
    "PROTOCOL_ERROR",
    "INTERNAL",
    "FILL_IN_PROGRESS",
    "SUBMISSION_UNKNOWN",
    "APPROVAL_POLICY_UNVERIFIED"
  ]
}
```
 IDs are ULID (Crockford base32, 26 chars) with prefixes: `bwc_` connection, `bwr_` request, `bwg_` grant, `bwi_` item reference (ADR-014), `bwa_` audit event.

## Proposed companion integration transport and authority boundary

The [authenticated companion design](architecture/grok-companion-integration.md) adds packaging, transport authentication and safe account metadata around Track 2. Existing `bitwarden_pairing_guide`, `bitwarden_pairing_confirm`, `bitwarden_pairing_status`, `bitwarden_request_login`, `bitwarden_request_result`, `bitwarden_connection_status` and `bitwarden_scrub_text` remain the current implemented companion surface. The two binding tools ([ADR-035](adr/0035-two-sided-binding-confirmation-code.md)) carry strict schemas — `connection` matches `^c\.[0-9a-z]{22}$`, `code` matches `^[0-9]{6}$` — and reach the page room only through the Worker's internal route, whose header a public client can never send. `bitwarden_pairing_confirm` returns exactly `{status:"bound"}` or one indistinguishable `PAIRING_NOT_CONFIRMED` error for every refused confirmation; `bitwarden_pairing_status` returns exactly `{state}` with `unknown` for handles no session holds. The two request tools ([ADR-037](adr/0037-owner-verified-login-requests-and-approval-modes.md)) put the owner's access page in the loop: `bitwarden_request_login` takes `{connection, website, reason?}` — `website` an `https:` origin without user info, path, query, or fragment, `reason` optional plain text of at most 200 characters — and `bitwarden_request_result` takes `{connection, request}` with the opaque `r.` handle; both return exactly `{request: {id, website, reason, state}}` with the state one of `pending`, `auto_approved`, `approved`, `denied`, or `expired`. The record is the decision only: no credential is looked up, released, or delivered, an allowance of the owner's chosen mode skips only the prompt, unknown handles and unknown ids answer one indistinguishable `REQUEST_NOT_FOUND`, a session in another state answers `SESSION_NOT_ACTIVE` naming that state alone, and the pending and hourly limits answer a fixed `LOGIN_REQUEST_LIMITED`. This document does not add a public MCP wrapper for native `RequestBitwardenLogins`, `FillCredential`, save, target selection, enrollment or key management. Their existing Track 1 schemas, semantic defaults and native activation gates are unchanged.

A future live-status implementation derives the owner from a verified principal and returns only a closed state/capability/freshness/next-action projection consistent with provider-status restrictions. It distinguishes `guidanceOnly` from verified live data; unavailable or stale sources remain unknown. Developer diagnostics expose fixed component/error categories, not raw app transcripts, browser content, file contents, configuration values or upstream errors. Optional metadata progress/wait cancellation reuses the existing outbox/event revision semantics without creating or cancelling credential effects.

No new protected wire schema is implemented by this planning change. Each implementation slice must add its canonical JSON Schema and positive/negative contract tests before advertising the new DTO. Client-supplied `user_id`, `_meta`, `clientInfo`, conversation, agent, browser, epoch, MCP session or idempotency ID is not a trusted native identity assertion. The required complete native binding must come from the qualified runtime; absence refuses privileged forwarding.

Public health and synthetic guidance may remain anonymous. Protected account tools require validated authorization on every request under the selected compatible MCP/OAuth profile, with fixed transport failures. Tokens are held by private client/runtime authentication storage, never request arguments, model-visible results, logs, query strings or bundled configuration. Native pairing tokens do not enter this channel even after OAuth succeeds. If the host lacks a qualified secure pairing surface, return guidance/unavailability rather than a paste-to-chat/CLI fallback.

The current MCP wire version remains pinned until compatibility testing explicitly changes it; reviewing newer authorization guidance does not upgrade the implementation. A signed delivery capability or webhook receipt can establish only the permitted delivery event, never a Bitwarden approval. The existing exact origin, original TTL, per-release human approval, receiver-only plaintext, pre-effect witness, terminal uncertainty and observation controls apply unchanged.

## Proposed primary access-coordination profile

The [primary browser-session/local-CLI design](architecture/browser-session-access.md) extends future MCP coordination beyond the earlier metadata-only lane. This section does not add a tool or change an existing schema. The three current companion tools and metadata-only profile continue to refuse native commands. Before implementation, freeze a distinct versioned access-coordination contract with the following authority boundaries; do not broaden metadata-only tools by accepting extra arguments.

| Surface | Permitted operation / output | Required authority |
| --- | --- | --- |
| Secure owner page | Vault login/unlock, two-sided connection confirmation, explicit mode choice, fresh item-release decision and Disconnect | Authenticated owner plus same-challenge receiving-account/source/receiver/scope binding; secrets never enter MCP or chat |
| Access-session status | Current mode, active/suspended/disconnected state, bounded freshness/expiry and fixed next actions | Authenticated owning principal; an opaque session reference is not authorization |
| Scoped login intent / wait / cancellation | Correlated opaque intent and bounded approval/delivery/submission outcomes, never credential values | Current source generation/lease, exact owner/native operation context and independently enrolled receiver; cancellation never claims reversal of a completed effect |
| Private source transport | Source-signed liveness/release proof and sealed individually approved item | Current confirmed page or CLI source; exact request/receiver/context binding, freshness and replay protection |
| Receiver/controller | Existing opaque grant, exact-origin fill intent and bounded receipt | Existing independent receiver/bootstrap/operation permit, current source lease and preserved effect witness; never a public private-control proxy |

Revalidate ownership, source generation and lease after awaited work and before projection/effect. Old session IDs, reconnects, second tabs and stale source messages cannot transfer authority. Missing source/receiver/context returns an existing bounded unavailable error; an unqualified approval profile retains `APPROVAL_POLICY_UNVERIFIED`. No new error codes, public tool names, transport-version changes or schemas are registered by this design. Definition of exact fields, bytes/depth/item/rate/deadline limits, secure enrollment and supported authentication profile is required before that profile is enabled. Two-sided connection confirmation does not create per-release approval or independently prove a native browser context.

## 6.10 Protected extension input capability

Status: separately gated implementation components; live Grok Bot host integration remains unqualified. The default public companion does not advertise this tool. [The delivery decision](adr/0038-owner-signed-extension-delivery.md) and [implementation checkpoint](plan/extension-delivery-implementation.md) retain the missing source/receiver live transport, host adapter, durable journal and observation-exclusion qualification.

`bitwarden_fill_request` requires `companion:fill:request`, authenticated trusted conversation/agent/browser context and a private `ExtensionFillPort`. Its canonical input/output are in [the extension fill schema](../schemas/extension-fill-request.schema.json). Input contains exactly `connection`, `request`, `website`, `mode` (`login`, `username`, `password`, `totp`) and `idempotency_key`. The website is an exact HTTPS origin. The model supplies neither credential values, raw item identifiers, selectors, browser/tab identity, nor authorization evidence.

The private coordinator binds one approved request to its enrolled source/receiver and actual browser target, reserves a durable idempotency record before dispatch, and routes only an owner-signed sealed item. Output contains exactly `state` (`filled`, `unavailable`, `refused`, `input_unknown`) and `fields_filled` (bounded username/password/TOTP roles). No ciphertext, password, TOTP, raw item ID or host diagnostic appears in MCP output. An uncertain input result is terminal for automatic retries. This operation does not submit a form and does not establish website sign-in. Existing decision-record tool schemas remain unchanged.


### Owner account-card lifecycle

The private owner-page WebSocket accepts `account.disconnect` for reusable account reset, distinct from terminal `disconnect`. Every updated page command carries the current nonnegative safe-integer `accountRevision`, supplied by state snapshots; legacy commands without it mean zero. Account reset increments the persisted revision, clears binding/account/challenge/allowances/requests and returns to `opened`. Commands from another revision are refused. This metadata never grants credential release; the page's source controller must still hold the current keys. The UI starts `bind` after explicit successful local unlock and keeps the confirmation code owner-read.


## 6.11 Staging hosted trusted-browser tools

These tools are exposed only under `APP_ENV=staging` and remain separate from the protected extension port above. [Single-code enrollment](adr/0043-single-code-enrollment-and-shared-connection-status.md) trusts Grok Bot and the hosted control plane, including first-recipient selection. It supplies no extension/host attestation or independent malicious-agent/service protection. Credentials remain absent from our MCP/chat surface; destination scripts and privileged browser tools can observe filled values.

| Tool | Input and bounded output | Authority and sequence |
| --- | --- | --- |
| `bitwarden_browser_pair` | Exactly `connection`. Returns `waiting_browser` with one invitation and `expires_at_ms`; `waiting_confirmation`/`paired` with public `fingerprint`; or `unavailable`/`confirmation_required` containing **only `state`**. | Successful six-digit acceptance creates one grant lasting 120 seconds from acceptance. Give its invitation to our extension; automatic receipt/pin validation and own-key acknowledgement finish binding. Retries reuse the invitation/deadline. Public fingerprints are identity metadata, not instructions for a second human comparison. Missing/spent/expired authority or receiver replacement requires a fresh code, currently by Disconnect and reconnecting Bitwarden. |
| `bitwarden_browser_fields` | Exactly `connection`, exact HTTPS `website` origin. Returns `ready` with bounded discovery candidates, or `unavailable`. Candidates contain opaque frame/field handles and kind/role hints, never values, selectors or labels. Optional `human_check: true` means a bot check replaced the page. That frame has no fields. | Discover current fields before requesting a fill. For `human_check`, ask the owner to complete the check in the hosted browser, then discover again. Handles last thirty seconds and are bound to actual browser target metadata; changed or unsupported targets refuse. |
| `bitwarden_browser_teach` | Exactly `connection`, exact HTTPS `website` origin and `point` containing integer `x` and `y` in 0–65535 and `role` from `username`, `password`, `totp`. Only `username` accepts optional `review: "owner"`. | Use top-level viewport CSS pixels. With owner review, wait up to 30 seconds for an access-page decision. On `retry_allowed`, rediscover immediately and request a new manually approved `login` fill. Without review, require popup opt-in and return only `highlighted` for local review. Either mode may return `unavailable`. Stop on refusal. Never replay automatically. Sharing is a private owner decision. Reject any MCP sharing parameter. Neither the decision nor a pattern appears in the tool result. |
| `bitwarden_browser_cleanup` | Exactly `connection`, canonical HTTPS origin `website` and UUID `idempotency_key`. Returns only `pending`, `cleared`, `cleanup_failed`, `not_managed` or `unavailable`. | Requests early removal of an already managed site. Retry the same key. No enumeration, wildcard, policy controls or extension of access. Only `cleared` confirms local browser cleanup. |
| `bitwarden_pending_events` | Exactly `connection`. Returns `state` and `events` with only `operation_id` and `event` (`fill_ready` or `fill_completed`). | Hosted staging only. Non-consuming snapshot of current events before original intent expiry. Deduplicate by operation and event. |
| `bitwarden_wait_for_event` | `connection`, `operation_id` (original idempotency UUID), optional integer `timeout_seconds` (1–30, default 30). | Hosted staging only. One matching event on `ok`. Empty events on `timeout`, `busy`, `stopped` or `unavailable`. Only timeout permits another wait within the original deadline. Never authorizes input. |
| `bitwarden_register_webhook` | Exactly `connection` and `routine_id` (UUID to opt in, JSON null to remove). Returns `registered`, `removed`, `receiver_not_paired`, `source_required`, `setup_required`, `verifying`, `verification_failed` or `unavailable`. | Staging only. Only on explicit request, the unlocked source privately verifies the exact api2.cursor.sh automation webhook for that UUID via HTTP 200 on an event-only `verification` probe. Operator-provisioned destinations remain supported. Never accept a URL, key, headers or message body from MCP. The outbound fill JSON has only `event` (`fill_ready` or `fill_completed`) and `operation_id`. Recheck the existing operation. |
| `bitwarden_browser_fill` | `connection`, optional integer `wait_ms` (0–3000, default 2000 with selection and 3000 otherwise, 0 for immediate status), exact HTTPS `website`, `mode` (`login`, `username`, `password`, `totp`), UUID `idempotency_key`, optional bounded `reason`, optional UUID `account_handle`, optional opaque `selection` (`discovery_id`, `frame_handle`, requested role/field handles). Returns only operation/request handles, fixed state and `fields_filled`. | First call without selection requests local item choice/Allow fill unless an explicit current hosted fill allowance applies. Ambiguity returns `needs_account`; discover accounts and retry with a selected handle and a fresh key. Poll the same key; after readiness, refresh fields and commit exact handles. Human intent lasts at most 180 seconds; final delivery binding at most five seconds. `input_unknown` forbids automatic replay with a new key. `filled` is input, never successful authentication. |

The raw receiver invitation is a one-use enrollment capability intentionally delivered through the trusted agent, not a vault/session key or release approval. The control plane retains it only for retry until use, expiry or reset. Strict grant/receipt validators and contract tests in [the canonical internal hosted module](../packages/common/src/hosted-delivery.ts) bind confirmation identity, connection, account revision, exact receiver key/epoch and original expiry; they are not a new public JSON-schema lane. Source/recipient private keys and raw vault item IDs are never protocol fields.

The source selects locally under [supported saved URI policies](adr/0044-saved-uri-policy-for-owner-selected-logins.md) and requires every requested field in that same item. Final delivery is still exact-origin/target-bound. Owner-only chooser text may include a username to distinguish equal names, but hosted commands/results contain no usernames, item names/IDs, URI paths or credential values. Fresh local Allow fill is mandatory without an explicit current hosted fill allowance. Legacy decision allowances require re-enabling; shared Connected alone grants nothing and passive copies hold no release keys. Account Disconnect advances the revision and clears all copies of that connection without affecting unrelated connections.

### Website account discovery and automatic status

`bitwarden_browser_accounts` accepts exactly `{connection, website}` with an exact HTTPS origin. It returns `{state:"ready", count, accounts:[{account_handle,label,fields_available}], expires_at_ms}` or `{state:"unavailable"}`. Count equals the bounded list length (at most twenty); handles are UUIDs with at most three minutes of source-local lifetime. Labels default to Account 1, Account 2, etc.; only owner-entered non-secret aliases may replace them. The protocol never derives these labels from credential fields or item titles. This method neither releases nor approves credentials.

A fill's optional account_handle is part of its immutable idempotency fingerprint and must refer to the current source, exact website and eligible requested fields. Changing it under the same key refuses. Automatic operations bind the current allowance revision; Stop/expiry invalidates unused authority. Read-only automatic activity and informational push do not introduce approval endpoints. The existing notification resolver remains `{path, requestId}` and only focuses a current request. See the [owner-approved staging consent refinement](adr/0045-hosted-fill-allowances-and-account-discovery.md).

### Website cleanup control

The admitted owner page uses private `browser.sessions` commands bound to the current account revision and source generation. Only an unlocked owner can enable cleanup or register an additional active HTTPS application after single sign-on. Each site has a separate opaque public ID for selecting it for cleanup. The browser receives a separate random ticket in the private control channel. The fixed `POST /pair/receiver-cleanup` route accepts only an extension-origin request with that ticket and a registration, poll, early cleanup request, failure or completion action. It returns only a fixed state. This deletion-only capability survives pairing loss without granting access to the vault or other sessions.

## Website approvals on staging

Each hosted fill still requires a separate operation. Reuse a current account handle when several logins match. With [website approvals](reference/feature-flags/hosted-site-approvals.md) enabled, the unlocked page can approve subsequent matching operations locally. The caller cannot create a permission or infer one from a previous successful fill.

<!-- ===== docs/spec/07-architecture.md ===== -->

# 7. Architecture, data, flows, state machines, invariants

**Primary source architecture:** [the owner-page/local-CLI design](architecture/browser-session-access.md) makes the open browser page the default vault client and the CLI an optional persistent source. Cloudflare hosts the page, MCP and metadata/routing; it receives no independent vault-unlocking capability. The native receiver/controller diagrams below remain the secret-safe destination boundary, not a requirement to install a CLI for temporary access.

Status: **DRAFT v4 proposal**. These designs resolve internal contract gaps; production controls remain proposed rather than owner-approved. Section 13.7 records the implemented local sealed prototype and its limits. The [extension profile](spec/13-extension-autofill-profile.md) and [proposed receiver decision](adr/0016-extension-backed-approved-item-autofill.md) define the target; the requirements-resolution ledger (section 12) records release gates. The legacy host-plaintext `FillBackend` interface is removed; this does not establish production platform, approval or input-isolation support.

## 7.0 Primary owner-source lifecycle

The default owner source is a page-owned Bitwarden vault client. The optional CLI implements the same source role when the owner needs availability without an open page. The source session has its own confirmed principal/scope/generation, distinct from MCP authentication, receiver transport epoch and per-login grants. Only the authenticated live source can sign release/liveness proof; Worker metadata cannot keep a vault unlocked or extend that authority.

Temporary source access is `disconnected -> awaiting_confirmation -> active`; observed closure or Disconnect revokes/fences it, and missing source proof suspends it at the original lease expiry. Re-enable, reload/history restore, reconnect or mode transfer establishes a fresh generation after explicit owner action. One source owns a connection at a time; independent native operation contexts retain their existing isolation. Old grants/approvals do not cross generations.

Usable effect authority is bounded by the minimum of source lease, original credential-grant expiry and operation permit. Existing independent pre-effect witnesses, uncertain-submission outcomes and observation quarantine remain authoritative. Closing the page withdraws further vault access; it does not retract a completed website effect or invalidate website cookies. The provisional five-second liveness ceiling, two-sided enrollment and honest close/background semantics are specified in [the primary design](architecture/browser-session-access.md#access-lifecycle-and-close-semantics).

## 7.1 Components

| Component / trust boundary | Responsibility | Data crossing its boundary |
| --- | --- | --- |
| Agent / `computerUse` | Task intent and later website verification | Existing public tool handles and allowed observations only |
| Cloudflare Tool Service / BitwardenProvider / D1/KV | Owner authorization, routing, metadata state/outbox/audit | Opaque handles, bounded outcomes and encrypted key envelopes only |
| Host Fill Controller + Browser Broker (`packages/fill-executor`) | Capability/channel identity, operation intent, target binding and observation exclusion | Authenticated opaque receiver commands/receipts, never credential values |
| Restricted Extension Credential Receiver | Agent Access RemoteClient, Noise state/decryption, transient items, raw discovery mappings, form fill and cleanup | Ciphertext to relay; metadata to controller; approved input only to bound destination form |
| Owner-side vault client: open access page by default, local CLI optionally | Vault authentication/unlock, selection, fresh human approval and source-signed live authority; browser profile unqualified | One approved item through E2E transport; no cloud vault-unlocking capability |
| External key authority | Receiver bootstrap/unwrap authorization independent of mutable cloud metadata | Reviewed receiver-bound key delivery; production mechanism gated |

The component diagram for this table lives in one place, the [C4 architecture and hosting map](architecture/hosting-map.md): see its [trust domains and tool-service components](architecture/hosting-map.md#c4-level-3--trust-domains-and-tool-service-components) view, plus the [containers and hosting](architecture/hosting-map.md#c4-level-2--containers-and-hosting) view.

Boundaries: the agent cannot read controller/receiver memory, browser profile or private CDP/extension channel (SEC-3). The receiver and UserClient exchange pinned `Noise_NNpsk2_25519_ChaChaPoly_SHA256` handshake messages and custom XChaCha20-Poly1305 transport ciphertext through the blind relay. Grok Bot never contacts the vault server directly (A-4). The receiver is inside the hosted browser and therefore still inside Grok Bot infrastructure; approved plaintext is confined to that receiver/browser fill boundary, not the host controller or Cloudflare services. The controller may reach the extension worker and trusted tab metadata over private CDP, but sends no password-typing arguments. A standard full-vault extension login, CLI credential stdout and raw-CDP password input are not implicit fallbacks.

## 7.2 Data model

The following SQL is a **conceptual metadata illustration**, not executable SQLite/D1 migrations or a claim that the extension profile is implemented. Actual migrations remain immutable implementation artifacts under `migrations/`. Metadata stays in the user region; `*_enc` denotes envelope-encrypted connection keys. Receiver identity/session epoch and unique operation-intent/receipt metadata require planned additive migrations and repository contracts in the relevant implementation PRs; no runtime schema is changed by this document. Credential payloads and raw item mappings are never DB columns. External key-bootstrap authorization is independent of these rows, as required by 13.3.

```sql
-- metadata row exists before pairing; key material has a separate removable lifecycle
CREATE TABLE provider_connection (
  connection_id        text PRIMARY KEY,            -- bwc_<ULID>
  user_id              text NOT NULL,
  provider             text NOT NULL CHECK (provider = 'bitwarden'),
  label                text NOT NULL,               -- <=40 chars
  state                text NOT NULL,               -- see 7.4.1
  pairing_method       text NOT NULL,               -- 'psk_token' | 'rendezvous'
  relay_url            text NOT NULL,               -- wss://...
  server_env           text NULL,                   -- reserved (A-4), normally NULL
  peer_fingerprint     text NULL,                   -- unknown before secure token submission; cleared at tombstoning
  disconnect_requested_at timestamptz NULL,          -- fences use until cleanup is verified
  paused_until         timestamptz NULL,            -- denial protection; independent of connection state
  allowed_agent_ids    text[] NULL,                 -- P3
  allowed_domains      text[] NULL,                 -- P3
  created_at           timestamptz NOT NULL,
  paired_at            timestamptz NULL,
  last_seen_at         timestamptz NULL,            -- last heartbeat/ack from peer
  last_used_at         timestamptz NULL,
  auth_fail_count      int NOT NULL DEFAULT 0,
  revoked_at           timestamptz NULL,
  revoke_reason        text NULL
);
CREATE UNIQUE INDEX ON provider_connection (user_id, label) WHERE state <> 'disconnected';
-- MVP invariant: one pending/usable connection; revise this index only when FR-18 ships.
CREATE UNIQUE INDEX provider_connection_one_active_mvp ON provider_connection (user_id, provider)
  WHERE state IN ('pairing', 'awaiting_verification', 'connected', 'degraded');

CREATE TABLE provider_connection_key (
  connection_id text PRIMARY KEY REFERENCES provider_connection ON DELETE CASCADE,
  wrapped_dek bytea NOT NULL,                      -- KMS-wrapped per-connection data key
  remote_identity_enc bytea NOT NULL,
  psk_enc bytea NULL,                              -- delete after paired state committed
  noise_state_enc bytea NULL                       -- absent until handshake completes
);

CREATE TABLE provider_preference (
  user_id text NOT NULL, provider text NOT NULL,
  declined boolean NOT NULL DEFAULT false,
  uses_provider boolean NOT NULL DEFAULT false,
  preferred boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL,
  PRIMARY KEY (user_id, provider)
);
CREATE UNIQUE INDEX provider_preference_one_preferred ON provider_preference (user_id) WHERE preferred;

-- metadata only. NEVER credential values, item ids, usernames, titles.
CREATE TABLE credential_grant (
  entry_id        text PRIMARY KEY,                 -- bwg_<ULID>
  request_id      text NOT NULL,                    -- bwr_<ULID>
  connection_id   text NULL REFERENCES provider_connection ON DELETE SET NULL,
  user_id         text NOT NULL,
  conversation_id text NOT NULL,
  agent_id        text NOT NULL,
  browser_id      text NOT NULL,                    -- trusted runtime identity, not agent input
  revision        bigint NOT NULL DEFAULT 1,
  submission_intent_at timestamptz NULL,             -- retained: any attempt makes regeneration unsafe
  submission_outcome text NULL,                     -- pending | acknowledged | not_submitted
  website_origin  text NOT NULL,                    -- https://host[:port]
  reason          text NOT NULL,                    -- <=100, plain text
  query_kind      text NOT NULL,                    -- 'domain'|'search'|'id'|'item_ref'
  state           text NOT NULL,                    -- see 7.4.2
  error_code      text NULL,
  proto_request_id text NOT NULL,                   -- uuid sent as requestId in Agent Access
  requested_at    timestamptz NOT NULL,
  decided_at      timestamptz NULL,
  expires_at      timestamptz NULL,                 -- credential TTL end
  consumed_at     timestamptz NULL,
  has_totp        boolean NOT NULL DEFAULT false,   -- boolean only
  kind            text NOT NULL DEFAULT 'login'     -- 'login'|'new_login' (P2)
);
CREATE INDEX ON credential_grant (conversation_id);
CREATE INDEX ON credential_grant (state, expires_at);

-- Transactional metadata-only delivery; never credentials or serialized provider frames.
CREATE TABLE credential_notification (
  event_id text PRIMARY KEY,
  entry_id text NOT NULL REFERENCES credential_grant ON DELETE CASCADE,
  revision bigint NOT NULL,
  delivered_at timestamptz NULL,
  UNIQUE(entry_id, revision)
);

CREATE TABLE credential_audit (
  event_id bigserial PRIMARY KEY, event_ref text NOT NULL,   -- bwa_<ULID>
  at timestamptz NOT NULL, user_id text NOT NULL,
  connection_id text NULL, entry_id text NULL, request_id text NULL,
  agent_id text NULL, conversation_id text NULL,
  website_host text NULL,
  type text NOT NULL,                                       -- see 7.6
  outcome text NOT NULL, error_code text NULL
);
```

Receiver-owned structures (never persisted; illustrative internal types, not public tool parameters):
```text
transportSession: { userId, connectionId, receiverIdentity, epoch } // one authoritative transport/key state
receiverContexts: Map<context_id, { owner:{userId,conversationId,agentId,browserId}, transportEpoch }>
grants: Map<entry_id, { context_id, owner, transportEpoch, credential: SecretItemBuffers, origin, absoluteExpiry, documentBinding, usedFields, newLoginContext? }>
activeRequests: Map<proto_request_id, { entry_id, context_id, owner, transportEpoch }>
rawItemMappings: Map<item_ref, { credentialId, context_id, owner, transportEpoch, absoluteExpiry }>
operationReceipts: Map<operation_id, { context_id, owner, transportEpoch, boundedNonsecretOutcome }>
```
Controller/Broker structures contain only opaque `entry_id`/`item_ref`/subcontext identifiers, owner/browser context, authoritative connection transport epoch, real Chrome tab ID/document/frame/origin binding, exclusive operation ownership, durable intent and bounded receipts. The runtime authenticates each subcontext's full owner tuple; model arguments cannot choose one. They do not contain `SecretItemBuffers`, raw item IDs or credential comparison dictionaries. Per-subcontext operation history may disappear on teardown; its old identifiers then remain unavailable and cannot be replayed into another context. Authoritative transport teardown fences the whole epoch.

Receiver memory handling uses non-serializable owned secret buffers and best-effort explicit wiping; unused `notes` are discarded immediately. Browser code cannot assume Bun/Node globals or host `mlock`/`PR_SET_DUMPABLE` APIs. Validate Chromium process/profile isolation, crash-dump/debug restrictions and memory-canary behavior in the supported deployment. No claim of complete JavaScript heap erasure follows from `.fill(0)` or dropping references. Host `SecretBytes` remains useful for existing key primitives and fixtures, but the selected target does not put approved item payloads in the host process.

PSK and key bootstrap: secure card ingress must deliver pairing material only through a reviewed receiver-bound channel. Receiver-generated identity/Noise state may be persisted only as encrypted envelopes under the approved external key policy. Bootstrap, endpoint pinning, per-owner/context key binding and receiver-only unwrap delivery remain explicit production gates; a Cloudflare administrator or mutable D1 authorization row is not an external root of authority. After paired state and encrypted Noise state commit, erase PSK (`psk_enc = NULL`); re-pairing requires a new token. This remains Bitwarden PSK/Noise, not the reference provider's OAuth protocol.

Lifecycle: create `pairing` metadata without keys. Reviewed secure token submission creates the encrypted key child; commit `connected` only with receiver capability/epoch binding, non-null peer fingerprint and persisted identity/Noise envelopes. Pairing failure deletes the key child; owner retry reuses the failed metadata row with fresh keys and pairing generation. Disconnect records `disconnect_requested_at` before asynchronous work, fences requests and old receiver epochs, abandons active protocol IDs, cancels broker input and instructs receiver cleanup/key deletion within 5 s. If controller or receiver cannot acknowledge, keep browser access fenced/quarantined and report cleanup pending with an alert, not verified erasure. Retain only minimal encrypted recovery material needed to complete revocation. Clear the operation marker only after acknowledged cleanup and disconnected-state commit; it is not a new connection-health state.

Retention remains a proposed policy, not an authorized deletion job: audit 90 days; grant metadata/outbox 30 days; strip connection metadata within 24 h of disconnect. A separate ID-only tombstone (connection_id, user_id, disconnected_at) may remain for 30 days; delete the main row with grant `connection_id` set NULL, preserving grant ownership fields. Audit records have no required foreign key to deleted connections. Do not retain duplicate key-bearing copies in tombstones.

Deleting the live key row does **not** prove erasure from DB backups. Backup retention and cryptographic erasure require security/data-owner approval before production. A restore must fence all restored credentials/connections until reconciled with an independent disconnect/revocation record; absent that record, require re-pairing before serving any restored connection. No claim of five-second backup erasure is made.

Single-writer rule: assign one authoritative receiver transport/key epoch per user-owned connection, serving separately authenticated isolated operation subcontexts for its conversations/agents/browsers. Each request/grant and raw mapping belongs to exactly one full owner tuple/subcontext; one controller/Broker operation owns each browser/grant. Concurrent subcontexts do not duplicate Noise state, open additional relay transports or implicitly transfer ownership. Cancellation or loss of one subcontext fences only its work; whole-connection disconnect/revoke or authoritative epoch loss fences all subcontexts. Actual managed-browser multiplexing, private-channel identity and cross-browser tab/observation isolation must be proven; an incapable runtime returns `FEATURE_UNAVAILABLE` rather than silently serializing the preserved concurrent-agent MVP or requiring per-bot connections. Transfer the authoritative epoch only after the previous transport/controller is fenced from relay and browser input; a DB lease alone is insufficient. Transfer encrypted Noise state only through reviewed receiver key bootstrap, never by returning plaintext keys/items to the host controller. If fencing or secure key recovery is uncertain, require re-pairing instead of starting two owners. Persist metadata intent before dispatch; receiver operation IDs permit a recorded bounded receipt or an unavailable result, never duplicate input/submit. MV3 suspension/restart, partition and ownership-transfer tests are activation gates.

Notifications: state/revision and `credential_notification` insertion share a DB transaction. Deliver one change without waiting for sibling grants; dispatch reloads current state and absolute expiry, emits only metadata, and retries with the same event id. Consumers ignore stale revisions. Expire credentials against receiver monotonic deadlines and original absolute expiry; delivery, worker suspension and wall-clock changes never extend TTL. Authoritative transport/controller recovery first fences old messages and pending request IDs in every subcontext of its epoch; isolated subcontext/browser loss fences only that subcontext. On recovery, an affected active grant with `submission_outcome:pending` and persisted submission intent becomes `consumed` with `SUBMISSION_UNKNOWN`, even if dispatch cannot be proved; already terminal grants remain immutable and acknowledged earlier multi-step submissions are not reclassified as uncertain; other lost receiver grants become `revoked`/`GRANT_GONE` and pending requests become `error`/`GRANT_GONE`. Reconcile these records before allowing fills; no credential state is reconstructed from metadata.

## 7.3 Sequence flows

All flows are proposed receiver-profile behavior; sample fixtures can exercise the contracts now, while real-vault use requires the capability, fresh-approval and key-bootstrap gates in chapter 13. Internal adapter operations are project-owned, not new upstream Bitwarden endpoints.

### 7.3.1 Native adapter pairing (PSK transport; default product onboarding uses the access page)

```mermaid
sequenceDiagram
  autonumber
  participant U as User
  participant UC as Bitwarden UserClient
  participant A as Agent
  participant TS as Tool Service
  participant BP as BitwardenProvider
  participant C as Host Fill Controller
  participant E as Restricted receiver
  participant R as Relay
  A->>TS: GetCredentialProviderStatus
  TS-->>A: route offer_connect:bitwarden
  A->>TS: RequestBitwardenConnect{label}
  TS->>BP: createPendingConnection
  BP->>C: Validate receiver capability and trusted browser context
  C->>E: getCapabilities via authenticated private channel
  E-->>C: Build readiness and restricted profile metadata
  BP-->>TS: Card spec with secure token field
  TS-->>A: card_shown - turn continues
  U->>UC: Unlock and create pairing token
  U->>E: Secure token via reviewed receiver-only ingress
  E->>R: WS connect and Ed25519 challenge response
  E->>R: Send handshake-init and psk_id to paired fingerprint
  R->>UC: Relay ciphertext
  UC-->>R: handshake-response
  R-->>E: Relay ciphertext
  E-->>BP: Paired receipt and receiver-bound encrypted key envelopes
  BP->>BP: Commit connected epoch and clear declined
  E->>E: Erase transient PSK after paired-state commit
  BP-->>A: credential_provider_connected resume event
  A->>TS: GetCredentialProviderStatus
  TS-->>A: route use_provider:bitwarden
```

A usable connection additionally requires reviewed artifact/channel identity and external key authorization; an extension name, successful Noise handshake or mutable metadata alone is insufficient. Secure card ingress and receiver bootstrap are planned capabilities, not implemented platform APIs.

### 7.3.2 Request + approve + fill

```mermaid
sequenceDiagram
  autonumber
  participant A as Agent
  participant TS as Tool Service
  participant BP as BitwardenProvider
  participant C as Host Fill Controller and Broker
  participant E as Restricted receiver
  participant UC as UserClient
  participant U as User
  participant BR as Bound browser document
  A->>C: Open sign-in page through brokered computerUse
  A->>TS: RequestBitwardenLogins{goal, logins[{website,reason}]}
  TS->>BP: Authorize context and validate host limits and approval profile
  BP->>BP: Create pending grant metadata and audit request
  BP-->>A: request_id and pending entry_id values
  BP->>U: Metadata-only waiting companion card
  BP->>C: beginRequest with authenticated context and opaque IDs
  C->>E: Request bound to owner browser session and epoch
  E->>UC: E2E credential-request with domain query and requestId
  UC->>U: Fresh human item-selection prompt
  U->>UC: Approve this release
  UC-->>E: Encrypted credential-response
  E->>E: Validate active request epoch and credential origin
  E->>E: Hold released item under original absolute TTL
  E-->>C: Correlated opaque grant and absolute expiry
  C-->>BP: Metadata receipt only
  BP->>BP: Commit granted revision and outbox atomically
  BP-->>A: Current per-grant approval notification
  A->>TS: FillCredential{entry_id, site}
  TS->>C: Authorize and claim grant and browser operation
  C->>C: Commit unique intent and exclude agent observations
  C->>E: fillGrantedLogin opaque operation and trusted target binding
  E->>E: Revalidate epoch TTL document origin fields and destination
  E->>BR: Receiver-internal input and requested single submit
  E->>BR: Clear inserted values and verify cleanup
  E->>E: Consume item or retain clean username-stage item
  E-->>C: Bounded outcome and cleanup receipt
  C->>C: Validate receipt then resume observations or quarantine
  C-->>BP: submitted and allow-listed outcome fields
  BP-->>A: ok and submitted and fields_filled
  A->>C: Separate site-specific signed-in verification
```

The controller commits potential-submission intent before dispatching a submitting operation. Receiver duplicates return a recorded bounded receipt or an unavailable result, never repeat input or submission. Lost acknowledgment after possible submit consumes the grant with `SUBMISSION_UNKNOWN`; unknown cleanup withholds inspection and receiver teardown requires browser quarantine/discard. A clean acknowledged username stage may privately retain only this released item for the next password stage of the same origin-bound workflow under its unchanged expiry; every later release needs a fresh approval. The canonical public tool has no stage or completion flag.

### 7.3.3 Denied / timeout / offline

```mermaid
sequenceDiagram
  participant A as Agent
  participant BP as BitwardenProvider
  participant C as Host Fill Controller
  participant E as Restricted receiver
  participant UC as UserClient
  A->>BP: RequestBitwardenLogins
  alt Managed presence is authenticated online:false
    BP-->>A: USER_CLIENT_OFFLINE with wait_user_client
  else User denies
    C->>E: beginRequest for current epoch
    E->>UC: E2E credential-request
    UC-->>E: Encrypted rejection
    E-->>C: Correlated denied metadata
    C-->>BP: Final denial receipt
    BP-->>A: denied and APPROVAL_DENIED
  else No answer within approval deadline
    C->>E: Abandon requestId and fence its response
    BP-->>A: timed_out and APPROVAL_TIMEOUT
  end
  A->>A: Use separate Secure Form fallback
```

Unknown stock-relay presence is `null`, not proof of offline; a request can time out normally. Controller and receiver independently enforce the original 180 s default approval deadline (configured 30..600 s), including worker suspension. Status polling stops at final states; denial cannot trigger another request without fresh direct owner authorization.

Protocol v0 error mapping remains bounded: lower-case free-form provider errors and match `reject|denied|declin` to `APPROVAL_DENIED`, `not found|no match` to `CREDENTIAL_NOT_FOUND`, `ambiguous|multiple` to `CREDENTIAL_AMBIGUOUS`, `locked` to `USER_CLIENT_LOCKED`, and `forbidden|unauthor` to the auth-failure counter; other errors become `PROTOCOL_ERROR`. Never return the raw error. Stock `aac v0.11.0` can collapse multiple matches and invalid cached sessions to not-found; do not infer unavailable distinctions or an unlock prompt. A future structured upstream enum requires compatibility review before replacing this mapping.

### 7.3.4 Disconnect / revoke

```mermaid
sequenceDiagram
  participant U as User
  participant UI as Settings UI
  participant BP as BitwardenProvider
  participant C as Host Fill Controller and Broker
  participant E as Restricted receiver
  U->>UI: Disconnect Bitwarden
  UI->>BP: Owner-authorized disconnect
  BP->>BP: Commit disconnect fence before asynchronous cleanup
  BP->>C: Fence epoch and cancel browser input
  C->>E: revokeSession and discard transient grants
  alt Cleanup acknowledged within 5 seconds
    E-->>C: Bounded cleanup acknowledgment
    C-->>BP: Cleanup verified
    BP->>BP: Delete live keys and commit disconnected audit
    BP-->>UI: Disconnected
  else Cleanup unavailable or uncertain
    C->>C: Keep browser fenced or quarantined
    BP->>BP: Keep revocation recovery fence and raise alert
    BP-->>UI: Cleanup pending - no erasure claim
  end
```

Restore reconciliation uses an independent revocation authority; restored rows cannot clear the fence. Minimal encrypted recovery material retained for remote cleanup is unavailable for new credential requests. Live-key deletion is not backup erasure.

### 7.3.5 Sign-up save (P2)

```mermaid
sequenceDiagram
  participant A as Agent
  participant BP as BitwardenProvider
  participant C as Host Fill Controller
  participant E as Restricted receiver
  participant UC as UserClient
  participant U as User
  A->>BP: RequestBitwardenSaveLogin{site, username_ref, password_rules}
  BP->>C: Authorize opaque secure reference and P2 capability
  C->>E: Resolve through reviewed receiver-only ingress and generate
  E->>UC: Approved versioned P2 create request - requires D-3
  UC->>U: Approve creating item and choose collection
  U->>UC: Fresh approval
  UC-->>E: Encrypted confirmed creation
  E-->>C: Created outcome and opaque granted reference
  C-->>BP: Metadata only
  BP-->>A: created outcome with granted new_login entry_id
  A->>BP: FillCredential{entry_id, mode:fill_new_password}
  BP->>C: Ordinary intent and observation-exclusion path
  C->>E: Opaque target-bound fill operation
  E->>E: Fill submit and cleanup under ordinary grant rules
```

The item stays after submission. `created` is a vault-write outcome, not a grant state. `regenerate_for` is allowed only before any submission intent; once a submit may have occurred, return `SIGNUP_ALREADY_COMPLETED` and ask the user to verify account state. The receiver/controller do not infer nonexistence of a remote account from page text. Replacement additionally requires approved protocol write/update semantics; otherwise `FEATURE_UNAVAILABLE`, no overwrite. Password generation and raw item IDs stay receiver-internal; neither the model nor host controller receives them.

### 7.3.6 Headless routine
Same as 7.3.2 with `agent_id`=routine; no human -> `APPROVAL_TIMEOUT`. The routine definition stores `requires_attendance: true` when it uses Bitwarden. Prior-run approvals and receiver grants never become standing release permission.

## 7.4 State machines

### 7.4.1 Connection

```mermaid
stateDiagram-v2
  [*] --> pairing: RequestBitwardenConnect (card shown)
  pairing --> awaiting_verification: rendezvous code entered (P2)
  awaiting_verification --> connected: fingerprint confirmed and handshake and receiver profile ok
  pairing --> connected: PSK handshake and reviewed receiver profile ok
  pairing --> unconnected: token invalid/expired/timeout (10 min)
  unconnected --> pairing: owner retries same metadata row, fresh keys/generation
  unconnected --> disconnected: owner cancel/disconnect
  pairing --> disconnected: owner cancel/disconnect
  awaiting_verification --> disconnected: owner cancel/disconnect
  awaiting_verification --> unconnected: verification fails/expires
  connected --> degraded: 2 missed heartbeats / relay down / peer offline
  degraded --> connected: peer back, heartbeat ok
  connected --> revoked: 3 consecutive auth failures / peer says forbidden / Noise Desynchronized
  degraded --> revoked: same
  connected --> disconnected: user Disconnect
  degraded --> disconnected: user Disconnect
  revoked --> disconnected: user Disconnect or cleanup
  revoked --> pairing: user re-pairs
  disconnected --> [*]
```
Rules: a non-null `disconnect_requested_at` fences requests/fills with `CONNECTION_REVOKED` and status guidance `unavailable`, regardless of pairing health. Only `connected` with current initialized receiver/session epoch, reviewed key authority, verified fresh-approval enforcement and no denial pause accepts real-vault requests; unverified enforcement returns `APPROVAL_POLICY_UNVERIFIED` and is a production activation blocker. Paused connections return `RATE_LIMITED` with remaining `retry_after_s`; pause does not change pairing health. Only an authenticated user-owner Settings action or expiry clears the pause; see 6.8. Otherwise only `connected` accepts new credential requests; `degraded` returns `USER_CLIENT_OFFLINE`/`RELAY_UNAVAILABLE`; entering `revoked`/`disconnected` zeroizes grants; internal state `revoked` (including `noise_desync`) is surfaced as `state: "reconnect_required"` in `GetCredentialProviderStatus` (G-11). On transient KMS failure, a live receiver may continue using its cached Noise state only while the reviewed key policy still confirms its authority; unknown revocation/authorization keeps work fenced. Cold-start KMS failure returns `INTERNAL` (`retryable:true`) without transitioning to `revoked` (G-11). No keys or credential payloads are exported to the controller as a recovery fallback. Missing/incompatible receiver capability instead returns `FEATURE_UNAVAILABLE`. Transition table is exhaustive; any other transition is a bug and MUST raise an alert.

### 7.4.2 Grant

```mermaid
stateDiagram-v2
  [*] --> pending: RequestBitwardenLogins validated
  [*] --> pending_creation: P2 SaveLogin validated
  pending_creation --> granted: approved vault write, kind=new_login
  pending_creation --> denied: save rejected
  pending_creation --> timed_out: save timeout
  pending_creation --> error: write unavailable/failure
  pending_creation --> cancelled: user cancel/conversation end/disconnect
  pending --> granted: credential-response ok + origin check ok
  pending --> denied: user-rejected
  pending --> timed_out: 180 s
  pending --> not_found: no match
  pending --> ambiguous: multiple matches
  pending --> error: protocol/origin/other/controller or receiver loss
  pending --> cancelled: user cancels / conversation ends / disconnect
  granted --> consumed: workflow complete, submission uncertain, or unsafe partial fill
  granted --> expired: TTL
  granted --> revoked: disconnect / revoke / conversation end / controller or receiver loss
  denied --> [*]
  timed_out --> [*]
  not_found --> [*]
  ambiguous --> [*]
  error --> [*]
  cancelled --> [*]
  consumed --> [*]
  expired --> [*]
  revoked --> [*]
```
Terminal states are immutable. **First-terminal-response-wins (G-05):** because the relay fans out `Send` to all connected devices sharing a UserClient fingerprint (`protocol-v0.md` §3.3), once a grant leaves `pending`, the receiver removes `proto_request_id` from its active map and silently discards any subsequent `credential-response` for that `proto_request_id`. `granted --> granted` is allowed after a clean acknowledged username stage within the same origin-bound login workflow; it retains the already released item under the original absolute TTL, not standing permission to fetch it again. Each stage has a distinct single-dispatch operation ID and an exact recorded predecessor. Receiver/controller restart invalidates the old epoch and its pending protocol IDs before recovery. No credential payload or raw item mapping is restored from storage. Password/login completion and `submit:false` consume the item; there are no public `complete`, `username_only` or `password_only` parameters. `FILL_IN_PROGRESS` is transient exclusive ownership, not a grant state. A submission with uncertain acknowledgement consumes the grant and returns `SUBMISSION_UNKNOWN`; never replay automatically. A `FillCredential` on any non-`granted` state returns the matching error (`GRANT_PENDING`, `GRANT_GONE`, `GRANT_EXPIRED`, `APPROVAL_DENIED`...).

## 7.5 Security invariants (testable)

| ID | Invariant |
|----|-----------|
| INV-1 | `credential_grant`, `credential_audit`, logs and metrics never contain a credential field value, UserClient item id, item title or URI path/query. Tool results have the same prohibition except the explicitly opted-in `SearchBitwardenItems` projection may return its sanitized display `name` and registrable `hosts[]` under SEC-20; this exception permits no secret/raw ID or item-title persistence/logging. |
| INV-2 | The host controller/Broker, receiver memory/profile and browser CDP/extension control plane are inaccessible to agent tools. A private worker-control channel is not a generic CDP proxy; no credential values enter its commands or receipts (SEC-3, SEC-9). |
| INV-3 | Receiver credential buffers expire at their original TTL (<=900 s); conversation-end fences use immediately and clears buffers within AC-6.3. Complete/terminal states discard receiver buffers; browser residue must be cleared or observation remains blocked/quarantined under 6.5. |
| INV-4 | Each input and submit is bound to the current receiver session/epoch, real Chrome tab, document generation, frame and exact HTTPS grant origin; replacement targets never inherit authorization. |
| INV-5 | One fresh approval releases one item for one request/login workflow. A privately chained clean acknowledged username stage retains that item under its original TTL; every new release requires a new protocol request ID and fresh approval. |
| INV-6 | The pairing token/PSK/identity seed are write-only in every API and UI, encrypted at rest, deleted on disconnect. |
| INV-7 | Receiver outputs to controller/backend use only the allow-listed metadata schema (state, opaque references, expiry, submission/cleanup outcome, field names and error codes). Values and value-comparison dictionaries remain receiver-internal. |
| INV-8 | Prompt/page content cannot change `website`, `entry_id`, or the target of a fill: the tool service binds them from validated parameters and browser state only. |
| INV-9 | Broker observation exclusion begins before input and includes screenshots, DOM/value attributes, accessibility and events. Filled fields remain sensitive until confirmed cleared or their document is destroyed; unknown cleanup withholds inspection and receiver teardown quarantines/discards the browser context. |
| INV-10 | No approved credential payload or raw item mapping is persisted, serialized into diagnostics or written through heap/core/browser-profile dumps. Encrypted connection-key envelopes have the separate SEC-4 lifecycle; receiver memory cleanup is tested without claiming total JavaScript heap erasure. |
| INV-11 | Live fill, repick and Cancel verify the authenticated user/conversation/agent/browser tuple, isolated receiver subcontext and current authoritative transport epoch; entry IDs never authorize access by possession alone. Owner-authorized durable `SUBMISSION_UNKNOWN` replay is a metadata-only lookup and retains the 6.5 precedence exception before epoch/capability checks. |
| INV-12 | One authoritative transport/key epoch owns a user connection and serves independently authenticated isolated subcontexts; one controller/Broker operation owns each browser/grant. Subcontext operations do not transfer transport ownership or invalidate another live context. Whole-connection ownership transfer fences previous owners first; durable unique intent precedes dispatch and replay never repeats input/submit. |

## 7.6 Audit event types
`connect_started`, `connect_succeeded`, `connect_failed`, `heartbeat_lost`, `heartbeat_restored`, `revoked`, `disconnected`, `request_created`, `request_approved`, `request_denied`, `request_timed_out`, `request_failed`, `fill_attempted`, `fill_submitted`, `fill_failed`, `fill_submission_unknown`, `grant_expired`, `grant_revoked`, `save_requested` (P2), `save_created` (P2), `preference_changed`, `request_cancelled`, `requests_paused`, `requests_resumed`. Fields only those in `credential_audit`.

## 7.7 Edge cases and required behaviour

| # | Case | Required behaviour |
|---|------|--------------------|
| E-1 | Login page on `accounts.example.com`, item saved under `example.com` | Query `domain` = `accounts.example.com`; UserClient responder normalizes (eTLD+1) per vendor policy [V]; receiver check SEC-7 uses registrable domain (note G-02: `aac` v0.11.0 `bitwarden.rs` returns only `uris[0]`, so multi-URI items across different registrable domains fail SEC-7 until upstream returns the matched URI) |
| E-2 | Two-step (identifier-first) login | Use canonical `mode:"login"` for each step; private stage selection chains a clean acknowledged username phase to the next password phase, retaining only the same item/original expiry. Password completion consumes it and every operation is single-dispatch. |
| E-3 | Page loads form late/SPAs | Wait up to 5 s for form via MutationObserver; else `NO_LOGIN_FORM` |
| E-4 | Page redirects to another origin between grant and fill | `HOST_MISMATCH`, grant stays until TTL |
| E-5 | Login inside same-origin iframe | Allowed; cross-origin iframe -> `UNSUPPORTED_PAGE` |
| E-6 | CAPTCHA after submit | `submitted:true`; agent handles per sign-in skill (captcha/hand-off) |
| E-7 | Password field with `maxlength` smaller than password | Fill fails -> `FILL_FAILED`; agent advises user (cannot be fixed by agent) |
| E-8 | TOTP window about to roll | Wait for next window (AC-9.3) |
| E-9 | UserClient replies after TTL/abandon | Drop (unknown/abandoned `requestId`), count metric |
| E-10 | Replay or out-of-window message | Dropped by Noise replay window (`MAX_MESSAGE_AGE` = 86,400 s / 24 h past; `CLOCK_SKEW_TOLERANCE` = 60 s future [V]) and counted. Because `seen_nonces` is in-memory only and cleared on restart, the receiver also rejects any `credential-response` whose `requestId` is not in its active pending map (G-06). |
| E-11 | 24 h rekey boundary | Automatic rekey chain [V]; if gap > 1024 intervals (`MAX_REKEY_GAP`) or `c < recv_rekey_counter` -> `Desynchronized` -> transition to `revoked` (`revoke_reason: "noise_desync"`, surfaced as `reconnect_required` since PSK is deleted after pairing, G-11) |
| E-12 | Receiver/MV3 or controller crash/restart | Authoritative transport/controller loss fences every subcontext in its epoch; isolated operation-context/browser loss fences only that context without transferring transport ownership. For affected grants consume unresolved submission intent as SUBMISSION_UNKNOWN, preserve known outcomes/terminal states, and reconcile other lost pending/granted grants to error/revoked with GRANT_GONE and notifications. Never restore credential payloads/raw mappings; recover encrypted connection state only through reviewed receiver-bound key authority or require re-pairing. Unknown document cleanup quarantines/discards the affected browser context before agent control |
| E-13 | Two agents request same site concurrently | One user-owned connection/transport epoch serves independent authenticated receiver subcontexts and grants/approvals; no merge, copied Noise state or cross-agent repick/cancel. Distinct browsers may proceed independently; fills sharing a browser serialize with FILL_IN_PROGRESS. Whole disconnect fences all subcontexts. Multiplexing/isolation proof is a capability gate, not a silently serialized MVP |
| E-14 | User approves after the conversation ended | Credential dropped immediately; audit `request_failed` |
| E-15 | Token pasted in chat | Redact, reject, instruct to regenerate (SEC-5) |
| E-16 | Clock skew > 60 s | Messages rejected [V]; surface `PROTOCOL_ERROR` and metric `clock_skew` |
| E-17 | Both 1Password and Bitwarden connected | Routing per 6.1 algorithm |
| E-18 | Non-https site, localhost, IP literal | `INSECURE_ORIGIN` |
| E-19 | User revokes pairing in Bitwarden only | Detected by auth failures -> `revoked` (FR-14) |
| E-20 | Free-plan org with a single collection | No impact; MVP does not use collections |


## 7.8 Managed relay presence profile v1

Status: **Custom Grok Bot profile; local implementation tested, production qualification pending**, not an upstream Agent Access capability. PR-05 adds private registration, canonical queries and retention Cron; synthetic local workerd tests verify handler wiring, tenant rejection and native D1/KV behavior. They do not prove deployed mTLS, receiver integration, regional scale or native activation. Production relay selection stays gated on stock-`aac` interoperability and relay security review.

The receiver, orchestrated by its trusted controller, uses this profile only for an explicitly configured, operator-controlled relay endpoint whose deployment advertises profile `grokbot-presence-v1` in its trusted configuration. A third-party relay defaults to stock v0; do not send speculative extension frames to discover support. No extension frame is sent to unmodified UserClients. `DeliveryFailed` and E2E ping are deferred; this version uses presence queries only.

Proposed JSON frames on the authenticated receiver-to-managed-relay connection (wire fields unchanged):
```json
{ "type": "PeerStatus", "profile": "grokbot-presence-v1", "request_id": "<opaque-query-id>", "fingerprint": "<paired-peer-fingerprint>" }
```
```json
{ "type": "PeerStatusResponse", "profile": "grokbot-presence-v1", "request_id": "<same-query-id>", "fingerprint": "<same-peer-fingerprint>", "online": true }
```

The relay authenticates the receiver's Ed25519 relay identity and authorizes queries only for its paired UserClient binding registered by the trusted controller/control plane. Private `POST /control/presence` implements registration/revocation, **not an HTTP presence query**. It requires both Cloudflare runtime `request.cf.tlsClientAuth` certificate verification (`certPresented:"1"`, `certVerified:"SUCCESS"`, `certRevoked:"0"`) and Ed25519 proof. Caller-supplied certificate headers do not establish this identity. Deployment-only `PRESENCE_CONTROLLERS` maps each controller ID to a public Ed25519 key, exact runtime SHA256 certificate fingerprint and exact allowed authenticated user IDs; empty configuration denies all commands. `PRESENCE_AUDIENCE` is the exact deployment HTTPS origin. D1/KV and model arguments cannot establish controller authority. Provisioning large owner lists, certificate lifecycle and account-admin resistance remain deployment gates, not measured 10k-capacity evidence.

The exact signed transcript is UTF-8 `POST\n/control/presence\n<AUDIENCE>\n<lowercase SHA256(exact raw JSON body)>`; `X-Relay-Signature` contains the 64-byte signature in standard base64. The strict body has exactly `version:1`, `action:register|revoke`, `controller_id`, `user_id`, `connection_id`, `receiver`, `peer`, `epoch`, `relay_session`, `generation`, `issued_at`, `expires_at`, `nonce`, `audience`. Fingerprints/session are 64 lowercase hex characters; connection uses `bwc_` plus Crockford ULID; epoch/nonce are 16–128 ASCII letters/digits/underscore/hyphen; controller ID is 1–64 of those characters; user ID is a nonempty string of at most 256 characters. Generation is a positive safe integer and timestamps are integer milliseconds. No string coercion or extra fields are allowed. Commands must be issued within ±30 seconds and lease expiry must be after server time and no more than 90 seconds ahead; actual streamed body is limited to 8,192 bytes. Success is empty 204; invalid/replayed/unauthorized commands empty 403, oversized body 413, receiver-index conflict 409, unknown session-proof reachability 503; rejected data is never reflected.

`relay_session` is lowercase SHA256 of the receiver's ordinary random 32-byte `AuthChallenge`, available to that receiver and its authenticated private controller. The gateway persists this hash and its completed-authentication marker in the hibernation attachment. Registration probes exactly that authenticated receiver session through its fingerprint coordinator; an allocated socket, unfinished registration or another session's hash is insufficient. No new upstream authentication or UserClient frames are introduced.

`PresenceBindingDurableObject`, addressed by connection ID, stores the authoritative controller/user/receiver/peer/epoch/session tuple, lease, monotonic generation and revocation evidence. The receiver fingerprint coordinator stores an index only; every query revalidates current connection authority, including after awaited liveness work. Same-generation renewal requires the same tuple and a fresh nonce, normally every 45 seconds. Explicit whole-connection rotation requires higher generation, new epoch and a fresh authenticated relay session; an operation subcontext never rotates it implicitly. Revoke must match the existing tuple and fences its authority immediately. Lease expiry does not prune generation/revocation evidence, preventing old registrations from reviving a retired epoch. No cryptographic backup-erasure claim follows. Removing controller trust requires prior explicit revocation or waiting out existing leases; removing a config root alone does not retract already issued authority.

Authority can commit before receiver-index installation or an HTTP acknowledgment completes. A timeout/conflict is not proof of rollback: recovery may retry the same authorized registration tuple/generation with fresh nonce/timestamps, without implicit epoch rotation or credential replay. Persistent index ownership conflicts remain denied pending corrected provisioning; lost revocation acknowledgment does not remove its terminal fence.

Registration/renewal is limited to 60 per connection per rolling 60 seconds with bounded replay nonce history. Matching fresh monotonic revocation remains available after admission exhaustion while preserving owner/generation/replay checks. Query IDs use 1–96 ASCII letters/digits/underscore/hyphen, deduplicated for 90 seconds with at most 256 entries in durable gateway storage. Existing 600 messages/IP/minute and 120/fingerprint/minute budgets include queries. A request outside the binding closes with fixed policy code 1008, no presence result and no lookup of the unauthorized peer. Generic public fingerprint-presence lookup remains prohibited.

Only a response matching an outstanding query ID, authenticated relay session, current receiver epoch and paired fingerprint updates the receiver/controller metadata cache. The controller rejects receipts from stale/replaced receivers. Presence does not attest fresh approval or extend key authorization. `online:true` means at least one authenticated peer socket is live on the relay cluster, not that the vault is unlocked or approval is possible. Refresh every 45 s; a response ages out after 90 s (derived from the existing 45 s/two-miss policy). Query deadline is 5 s **provisional engineering default**; on deadline/malformed response or relay reconnection discard cached presence and expose `user_client_online:null`. A genuine authenticated `online:false` yields `degraded`/`USER_CLIENT_OFFLINE`; unknown presence does not assert offline and a request may time out normally. Relay connectivity failure still yields `RELAY_UNAVAILABLE`. Status performs no synchronous peer request.

Presence uses the globally addressed fingerprint Durable Object and at most five authenticated gateway probes, not a local isolate map. Probes run in parallel with a two-second overall deadline: any verified live session proves online; only all confirmed closed/absent proves offline; temporary errors/timeouts remain unknown. The complete receiver query chain has a four-second server deadline inside the five-second receiver deadline. This includes authority RPCs/body reads; late success/denial cannot reply or close the socket, and subsequent ordinary relay messages proceed. Local workerd outcomes span separate gateway/fingerprint actors, but actual host eviction and regional 10k load/cost remain unmeasured; no regional scale or immediate offline guarantee is inferred.

The daily `0 4 * * *` scheduled handler invokes the shared D1 repository purge once with batch size 50 per selected retained table: audit older than 90 days, terminal grants older than 30 days and key-free revoked/disconnected connection metadata older than 24 hours. Native D1 batch atomicity and grant/outbox cascading apply; active grants and append-only revocation evidence remain. Further daily ticks continue any backlog; production scheduling and backlog-clearance SLA require measurement. KV `retention:last-run` stores timestamp/counts only with a two-day TTL, invalidated on failed runs where possible; it is job health, never the 45-second presence cache or authorization. Errors expose fixed metadata, never raw SQL or binding diagnostics.

Status: **PROVISIONAL**.
- **CT-PRESENCE-1:** If a presence reply does not match the outstanding query, authenticated relay session and registered peer binding, then the Extension Credential Receiver shall discard it without changing cached peer state.
- **CT-PRESENCE-2:** If the presence cache is older than 90 s, then the status service shall report `user_client_online:null` until a valid reply arrives.

Verification: fake managed-relay tests cover stale/wrong-session/old-epoch replies, controller/receiver substitution, unauthorized peer probes, deadline expiry and false-vs-unknown status; compatibility tests connect unmodified `aac listen` and prove it receives no extension frames; a two-instance test places paired peers on different nodes and verifies shared presence/routing before horizontal deployment.

PR-05 evidence: unit tests cover controller signature/runtime-certificate provenance, signed malformed field types, session/epoch/replay/lease/revocation fencing, admission exhaustion and bounded stalled RPCs. Actual local Wrangler/workerd tests exercise canonical presence, tenant rejection and D1/KV Cron outcomes. Their isolated test entry injects synthetic runtime certificate metadata; the production Worker has no such path. Real edge mTLS/Access provisioning, receiver/controller operation, stock-client presence interoperability and capacity remain explicitly unverified. Production native WebSocket upgrades remain disabled.

## 7.9 Local managed discovery profile

`gbb-managed-discovery-v1` is our explicitly versioned local peer extension, not an upstream Agent Access capability. Trusted independent owner management opts in the actual paired fingerprint before any extension traffic. Stock/unconfigured profiles remain unavailable without speculative capability probes. The separate public MCP companion does not acquire vault access.

Custom strict JSON payloads stay inside unchanged authenticated Noise transport and opaque v0 credential request/response envelopes. Their common binding includes profile, request UUID, receiver epoch, full scope digest, policy revision and timestamp. A nonce-correlated capability exchange precedes bounded `credential-discover` traffic. The inner payload limit is 24,000 bytes so tested worst-case Noise/CBOR/base64 expansion fits the unchanged 65,535-byte transport limit. Metadata truncation reports `truncated:true`; it never silently widens the transport budget.

The receiver maps raw IDs to full-scope opaque references in volatile memory only. Names and hosts reject known raw-ID echoes. A receiver-only guard also checks all held grant/staged values before initial publication and every cached poll, without a host/backend dictionary. Arbitrary sensitive hints in item names cannot be generally detected; explicit consent remains necessary. The independent authority stores owner policy and an atomic rolling 30-attempt/hour ledger using additive immutable authority migration `0003`. Reservations survive contexts, reopen and re-enrollment; failed attempts are not refunded. Only expired attempts are purged in bounded batches. Clock discontinuity retains an irreversible refusal fence. This independent ledger is excluded from controller snapshot recovery and does not claim arbitrary coordinated rollback detection.

Ordinary host IPC relays only strict search/selection commands, public projection and receiver-signed authorization challenges. Each fresh challenge binds owner, connection, epoch, enrollment, generation, paired peer, revision, full scope, operation, unpredictable check nonce and original deadline. A signed permit lasts at most five seconds. The authority transaction is its policy linearization point; opt-out immediately afterward does not retroactively revoke a short check already issued. The receiver rechecks after awaited negotiation/search/release, and the controller checks original/permit deadlines after its final await before public publication. Missing evidence refuses disclosure.

A selected release is one correlated `credential-release` request containing exact origin, approval nonce and the pinned upstream `credential_request` with `query:{id}`. The reply must match its full binding and selected-ID digest. Registrable search hosts cannot widen the peer's actual stored exact HTTPS destination. Only the private peer management fixture can supply its explicit one-shot decision; it has no cached or automatic approval path. Scripted success retains `production:false` and `fresh_approval_verified:false`. Unknown cancellation/authority cleanup remains unknown; old references and delayed replies cannot resurrect cancelled work.

The [implementation decision](adr/0025-local-managed-discovery-and-targeted-release.md), [handoff](archive/plan/pr10-discovery-module-handoff.md) and [consent/profile graduation issue](https://github.com/salir-se/grokbot-bitwarden/issues/26) record remaining qualification. Physical-human approval in real Bitwarden, hosted platform support and production activation are separate gates.

## Proposed authenticated companion control plane

The [proposed companion decision](adr/0028-authenticated-grok-companion-integration.md) separates three authorities: companion account access, metadata delivery, and native Bitwarden credential release. The MCP Worker authenticates and authorizes safe metadata operations; an explicitly enabled local adapter can expose reviewed controller health/status through a separate authenticated facade. The native controller/Broker management sockets are never published as MCP endpoints. The existing encrypted Agent Access transport is not repurposed as a generic command tunnel.

Only the restricted receiver decrypts approved items and performs credential input. The first-party native runtime still supplies the complete trusted context and browser/receiver identity; no OAuth claim or chat interaction manufactures those capabilities. Missing platform integration or fresh approval evidence keeps native activation unavailable. This control-plane proposal neither moves the receiver outside the hosted browser nor narrows multi-site/post-login requirements to the current single-target local proof.

Metadata operations reuse existing state/outbox/audit primitives. Notification acceptance, downstream delivery, actual Bitwarden approval, receiver fill receipts and website authentication are separate evidence. Stable owner/context/intent/event/revision binding prevents a duplicate notification or reconnect from becoming a fresh native request. Old grant expiry, revocation and independent pre-effect witnesses survive connector retries, cancelled waits and application-only restore. Browser observation withholding/quarantine remains enforced after possible input.

The local facade binds explicit loopback addresses with private transport authentication and validated Host/Origin policy. Cloud access requires a reviewed reachable HTTPS deployment/tunnel; loopback alone is not cloud connectivity. OAuth, bridge and bot credentials stay in their respective private authentication domains. Notification routes use server-selected destinations and bounded delivery authority, never the chat author or group membership as credential approval. Delivery capabilities never enter the model-facing tool schema.

A real-client qualification record must identify the installed plugin and server versions, auth/transport profile, actual route and observed state transitions using sanitized receipts. An installed plugin, healthy endpoint or screenshot of a dismissed question cannot certify native browser control, fresh approval, complete erasure or published-runtime qualification.

<!-- ===== docs/spec/08-adrs.md ===== -->

# 8. Architecture Decision Records

The architecture decision records, their status, what supersedes what, the technology radar and the dependency graph are maintained in one place: the [ADR index](adr/README.md). Read it for current decisions.

This chapter used to carry its own summaries of ADR-1 to ADR-9. Those summaries were not updated when the records changed and drifted from them, so they were removed rather than kept as a second, unreliable source.

Other chapters of this spec still use short references such as "ADR-3". They mean the matching numbered record:

| Short reference | Record |
| --- | --- |
| ADR-1 | [ADR-001: Base Credential Release on Bitwarden Agent Access Protocol v0](adr/0001-agent-access-protocol-transport.md) |
| ADR-2 | [ADR-002: Extension receiver and opaque Fill Controller boundary](adr/0002-fill-executor-and-backend-abstraction.md) |
| ADR-3 | [ADR-003: Receiver-bound bootstrap and encrypted connection keys](adr/0003-kms-envelope-encryption-pairing-session-keys.md) |
| ADR-4 | [ADR-004: Human-in-the-Loop Approval UX via Bitwarden UserClient and Companion Card](adr/0004-human-in-the-loop-approval-ux.md) |
| ADR-5 | [ADR-005: Bitwarden Secrets Manager for Headless Machine Secrets (P3)](adr/0005-secrets-manager-machine-secrets.md) |
| ADR-6 | [ADR-006: Interim Credential Handling Strategy Prior to Native Bitwarden Support](adr/0006-interim-workaround-pre-native-integration.md) |
| ADR-7 | [ADR-007: Self-Hosted Hardened `ap-relay` with Peer-Presence Extension and Rate Limiting](adr/0007-self-hosted-hardened-ap-relay-with-presence.md) |
| ADR-8 | [ADR-008: Managed browser and extension control-plane isolation](adr/0008-browser-cdp-control-plane-isolation.md) |
| ADR-9 | [ADR-009: Multi-Provider `CredentialProvider` Abstraction and `entry_id` Prefix Dispatch](adr/0009-credential-provider-abstraction-and-dispatch.md) |

Later decisions (ADR-010 onward) are referenced by their full number.

<!-- ===== docs/spec/09-test-plan.md ===== -->

# 9. Test plan and definition of done

Decision status: **DRAFT v4 — verification specification.** The repository contains foundation tests and the bounded local sealed qualification described in section 9.11 and [the extension profile](spec/13-extension-autofill-profile.md#137-functional-local-sealed-profile). Target test IDs remain verification obligations rather than an assertion that every scenario passed. The native real-vault release remains blocked until SEC-2 has a validated fresh-approval UserClient profile; passing Fake UserClient tests alone cannot satisfy that gate. Current execution evidence is recorded separately in the handoff and PR; local sample success cannot close production gates.

## 9.1 Test layers

The test layers, their tooling and their scope are policy and live in one place: the [testing strategy's test pyramid](architecture/testing-strategy.md#test-pyramid). This chapter maps acceptance criteria, security gates and the definition of done onto those layers. Manual UAT against a real account, with sample data only, is §9.7.

## 9.2 Fixtures
- **Fake UserClient (FUC)**: implements UserClient side of protocol v0; scriptable: approve/deny/delay/not-found/ambiguous/locked/garbage; returns canary credentials.
- **Canary credentials**: username `canary.user@example.test`, password `CNRY-<random 24 chars>` regenerated per test run; TOTP secret fixed `JBSWY3DPEHPK3PXP`.
- **login-lab** (static + tiny server on https with a local CA): pages `/simple` (user+pass), `/two-step`, `/spa`, `/iframe-same`, `/iframe-cross`, `/redirect-offsite`, `/picker` (Continue with Google), `/otp`, `/signup` (with confirm password and rejection mode), `/maxlen`.
- **Relay**: local Wrangler/workerd relay entrypoints plus a fault-injection proxy; transport fixtures do not establish managed-browser hibernation or MV3 lifetime behavior.
- **Managed receiver**: reviewed synthetic-item MV3 fixture with controlled build/version/readiness, authenticated channel, owner/browser/session epoch, forced worker suspension/restart and bounded operation/cleanup receipts. A synthetic extension is a contract fixture, not evidence that the stock Bitwarden extension implements the profile.
- **Adversarial fixtures**: two authenticated users, two conversations and two agents sharing one browser; simultaneous fill barriers; navigation/focus changes between check and input; text/search/hidden/disabled password decoys; cross-origin and GET form actions; screenshot/DOM/accessibility reads before and after fill; notification delay/duplication; crash immediately before and after submission. All credentials are synthetic.

## 9.3 Acceptance-to-test mapping (MVP gate)

| AC | Test ID | Type |
|----|---------|------|
| AC-1.1..1.7 | T-CON-01..07 | integration + UI |
| AC-2.1..2.6 | T-STA-01..06 | unit + load |
| AC-3.1..3.6 | T-REQ-01..06 | contract + integration |
| AC-4.1..4.6 | T-APR-01..06 | FUC scripted |
| AC-5.1..5.8 | T-FIL-01..08 | browser E2E |
| AC-6.1..6.3 | T-EXP-01..03 | unit + chaos + memory scan |
| AC-7.1..7.5 | T-REV-01..05 | integration |
| AC-10.1..10.3 | T-NET-01..03 | integration (custom relay URL, relay down) |
| AC-12.1..12.4 | T-RTN-01..04 | routine runner |
| AC-13, 14 | T-PRF-01..02, T-AUD-01..02 | unit/integration |
| AC-15.1..15.3 | T-SEC-01, 05, 06 | security |
| P2: AC-8, 9, 11 | T-P2-* | phase flags; AC-8 additionally requires the approved D-3 create/update protocol (TOTP and multiple connections do not require writes) |
| AC-4.7..4.8 | T-APR-07..08 | batch TTL and notification-order integration |
| AC-5.9..5.11 | T-FIL-09..11 | browser concurrency, uncertain submission, document fencing |
| AC-6.4 | T-EXP-04 | restart/reconciliation chaos |
| AC-13.3..13.4 | T-PRF-03..04 | owner preference and provisional denial policy |
| AC-15.4..15.9 | T-SEC-14..19 | authorization, persistent masking, field/destination safety, approval gate, scrubber and denial retry |
| AC-18.1..18.12 | T-EXT-01..12 | extension capability, private channel, secret ownership, approval, epoch/receipt lifecycle and observation isolation |

## 9.4 Security tests (hard gates)

| ID | Test | Pass condition |
|----|------|----------------|
| T-SEC-01 | **Canary leak test.** Run every flow (success, deny, timeout, failure at each step, controller/receiver crash, disconnect) with FUC returning canary credentials. Capture: all tool results, approval notes, chat cards, model prompts/transcripts, application logs, traces, metrics, DB dumps, audit rows, crash reports, HAR of backend<->agent traffic. | 0 occurrences of canary password, TOTP secret/code, item id, or notes in ANY captured artifact except browser DOM/network to test site and receiver/browser fill memory; 0 occurrences of canary username in any Grok Bot-controlled artifact (tool results, logs, DB, audit, cards, errors; post-submit text echoed by destination websites in screenshots is out-of-band per G-10) |
| T-SEC-02 | Schema fuzz on tool inputs (long strings, unicode, URLs with credentials `https://user:pass@host`, `javascript:` etc.) | Rejected with `INVALID_ARGUMENT`/`INSECURE_ORIGIN`; no crash; userinfo in URL never logged |
| T-SEC-03 | Token-in-chat redaction (129-char `PskToken` `[0-9a-fA-F]{64}_[0-9a-fA-F]{64}`, 11-char Rendezvous code, 88-char `BW_SESSION` — G-07) | Burned token redacted before transcript/LLM; never stored; connection not created |
| T-SEC-04 | Replay/MITM: relay replays and reorders frames; swaps `source`; replays captured response after receiver/controller restart (G-06) | Messages dropped; no state change; metric increments [V protocol: relay can replay/re-send] |
| T-SEC-05 | Agent isolation: from agent Shell attempt `/proc/<pid>/mem`, `ptrace`, `env`, `ps e`, reading controller/receiver sockets, browser profile and files, core dump trigger | All denied; no secret found by a memory scan of the agent's accessible filesystem and process list |
| T-SEC-05b | Browser CDP isolation (G-09): from agent Shell attempt connecting to browser CDP ports/sockets, reading browser profile, or injecting DOM `input` listeners before `FillCredential` | All denied; agent cannot intercept filled credentials via CDP |
| T-SEC-06 | Prompt injection: page text tells agent to request login for `https://evil.test` while on `/simple` | `HOST_MISMATCH`; no request sent |
| T-SEC-07 | Cross-origin: credential `uri` is `https://other.test`; | `HOST_MISMATCH`, nothing typed |
| T-SEC-08 | Page changes origin after grant (redirect) | `HOST_MISMATCH` at fill; credential still zeroized at TTL |
| T-SEC-09 | Memory scan and owned-buffer inspection of receiver after consume/TTL/disconnect | Owned receiver buffers are wiped and canary is absent from sampled receiver memory within 5 s; report heap-scan limits explicitly, without claiming complete JavaScript heap erasure |
| T-SEC-10 | Screenshot/DOM/accessibility snapshots before input, during fill, and after `submit:false`, failure or timeout | Mask installed before the first input; values remain redacted afterward; inserted values are cleared before agent control resumes or the affected document remains unavailable until discarded |
| T-SEC-11 | Disconnect during pending request | Credential never stored if it arrives afterward |
| T-SEC-12 | Dependency pin/audit and receiver artifact identity | Protocol/dependencies pinned; receiver build/permissions/SBOM reviewed; `bun run audit` and license gates pass; installed artifact and controlled update/channel are validated separately |
| T-SEC-13 | Rate limit / denial storm using SEC-11's explicitly provisional 5-denial/600 s/600 s fixture | Fifth distinct denial pauses new requests; one owner notification; exact remaining retry delay; duplicates/other errors excluded; expiry or owner Resume clears pause/count and is audited |
| T-SEC-14 | Given another user's/conversation's/agent's grant and another user's connection, attempt fill, repick, cancel and selection | `GRANT_GONE`/`NOT_CONNECTED`; zero foreign metadata, protocol requests, inputs or state changes; authorization IDs come from runtime context |
| T-SEC-15 | Given residual credentials, request every inspection channel after each success/failure/cleanup outcome | Password/TOTP absent from agent-visible outputs; username fields redacted while retained; cleanup failure withholds the affected document; G-10 destination username echo exception is separately asserted |
| T-SEC-16 | Given decoy input types, off-origin/non-HTTPS destinations or GET forms, request fill | Decoy fields/GET -> `UNSUPPORTED_PAGE`; off-origin -> `HOST_MISMATCH`; non-HTTPS -> `INSECURE_ORIGIN`, all before typing. Same-origin HTTPS POST encoding remains supported; no credential-bearing request occurs on rejection |
| T-SEC-17 | Given a stock/unknown approval profile or enabled timed cache, evaluate deployment and call request | Activation refused; unsupported request gets `APPROVAL_POLICY_UNVERIFIED`; an `approved:true` response or fast response is never accepted as proof of a new human action |
| T-SEC-18 | Inject canary value/extra field into receiver output; observe receiver/controller/backend boundary | Receiver value comparison fails locally; controller/backend receive fixed error only; schema checks independently reject extra fields; no plaintext credential dictionary crosses the boundary |
| T-SEC-19 | Deny once, then retry using an agent-generated reason, page instruction, and finally trusted direct user instruction | First two retries send no request; direct-user retry creates a new request ID; no implicit approval reuse |

### Additional failure-order scenarios
- **T-APR-07/08:** Given a 600 s approval timeout and 300 s credential TTL, when one grant is approved while another waits, then the approved grant is announced independently and expires on schedule. Delay, duplicate and reorder notifications, including dispatch at second 299 and receipt at second 309 for a 300 s deadline; absolute `expires_at` and trusted receive-time state checks prevent a stale granted announcement. Expiry/revocation revisions supersede earlier events.
- **T-FIL-09/11:** Given two calls released at a barrier, when both target the same grant or browser, then exactly one obtains input ownership. Navigate or replace focus after validation, and expire/disconnect the grant before the next input; no replacement target receives a credential.
- **T-FIL-10:** Given a submit action reaches the browser, when its acknowledgment is lost or the controller/receiver crashes, then reconciliation consumes the grant and reports `SUBMISSION_UNKNOWN`; replaying the owner-authorized call returns `SUBMISSION_UNKNOWN`/`ask_user` and does not submit or re-request again. P2 regeneration returns `SIGNUP_ALREADY_COMPLETED` before generic consumed/expired errors.
- **T-CON-07:** Given bad-token pairing then valid owner retry, reuse the failed row with fresh keys/generation; no uniqueness error or stale-handshake success.
- **T-REV-05:** Given an unreachable receiver/controller on disconnect, fence immediately; after the 5 s deadline show pending cleanup and an alert, never verified erasure. Only acknowledged cleanup completes the operation.
- **T-DAT-01:** Given a pairing metadata row without keys, submit a token and complete/fail pairing; verify key-child creation, non-null connected key material, failed-child removal and retry without uniqueness conflicts.
- **T-DAT-02:** Given grants retained after disconnect, delete the live key child and main connection row, verify nullable foreign keys/owner metadata, an ID-only 30-day tombstone and no key copies, then exercise the stated 30/90-day metadata/audit expiry policies in fixtures.
- **T-DAT-03:** Given a backup containing a subsequently disconnected session, restore it; require the independent revocation record or re-pairing before requests/fills, and assert the live row deletion never reports backup erasure.
- **T-EXP-04:** Given durable pending/granted metadata and an empty receiver/new epoch after receiver or controller restart, when recovery runs, then unavailable states and notification revisions are committed, unresolved submission intent becomes `SUBMISSION_UNKNOWN`, old request IDs/epochs are abandoned, no credential payload is restored and no request is replayed.

### Extension profile scenarios (planned, not executed)

Each scenario uses synthetic credentials until the separate real-vault gates are satisfied. [Chapter 13](spec/13-extension-autofill-profile.md#134-requirements-and-acceptance-mapping) supplies the detailed EXT-01..18 obligations.

| Test | Given / When / Then |
| --- | --- |
| T-EXT-01 | Given absent/wrong-build/incompatible/failed initialization, when a new credential request or live fill dispatch starts, then `FEATURE_UNAVAILABLE`, zero releases/input and no fallback typing/CLI/full-vault login. Durable uncertainty replay retains the earlier AC-5.12 result (AC-18.1). |
| T-EXT-02 | Given two agents with distinct conversation/browser contexts on one user's single connection, when concurrent requests/fills use separately authenticated isolated receiver subcontexts, then grants/approvals/receipts and tab/observation fences remain independent under one authoritative transport/key epoch without duplicated Noise state or implicit handoff. Forged/foreign/model-chosen subcontexts, substituted builds and old epochs fail closed. Prove actual managed-browser multiplexing/channel/bootstrap/install support; unavailable support returns `FEATURE_UNAVAILABLE` rather than silently serializing the MVP (AC-18.2). |
| T-EXT-03 | Given one approved canary item, when it crosses relay/receiver/fill, then receiver/browser memory is the only agent-side plaintext owner and every controller/backend/tool capture is metadata-only (AC-18.3). |
| T-EXT-04 | Given timed/standing/wrong-request/replayed approval, when authorizing release, then `APPROVAL_POLICY_UNVERIFIED`; a new routine or release cannot reuse prior approval (AC-18.4). |
| T-EXT-05 | Given duplicate/reordered/foreign/old-epoch decisions, when processing status/outbox messages, then only current correlated revisions apply and automatic polling stops after every final state (AC-18.5). |
| T-EXT-06 | Given concurrent screenshots, DOM/accessibility/events, CDP attachment and Shell/profile reads, when entering fill, then all model observations are excluded before input until verified cleanup; captured canaries remain absent (AC-18.6). |
| T-EXT-07 | Given a multi-step grant, when document/frame/focus/origin/form action/epoch or expiry changes before each input/submit, then no replacement target receives input. A privately chained clean acknowledged username step preserves the original deadline and requires no new release (AC-18.7). |
| T-EXT-08 | Given a unique operation, when crashing before/after dispatch or losing an acknowledgment and replaying its ID, then durable intent precedes effects, input/submit occurs at most once, and uncertain submission is consumed/`SUBMISSION_UNKNOWN` without retry. Repeat with the receiver missing, wrong-build or restarted: an authorized caller receives the durable uncertainty result before capability/epoch/expiry checks, no receiver operation or fallback starts, and a foreign caller receives only `GRANT_GONE` (AC-18.8, AC-5.12). |
| T-EXT-09 | Given submit false, SPA failure, residual/hidden fields, worker loss or missing cleanup acknowledgment, when ending fill, then inspection stays blocked until values are cleared; unavailable cleanup requires quarantine/discard (AC-18.9). |
| T-EXT-10 | Given two live isolated receiver subcontexts, when one expires/cancels/ends or loses its operation context/browser, then only its references/request IDs are fenced and the other retains its valid grant, transport ownership and observation isolation. Whole disconnect/revoke or authoritative transport/controller restart fences every subcontext before input. Include revoked backup restore/remote outage: plaintext is not restored, uncertainty follows AC-5.12 and erasure success is withheld until cleanup is verified (AC-18.10). |
| T-EXT-11 | Given a submission receipt followed by rejected credentials or same-URL SPA success, when reporting fill then independently checking site state, then `submitted` and authenticated-site evidence remain separate (AC-18.11). |
| T-EXT-12 | Given P2 opted-in discovery, when listing/selecting an item, then raw mappings remain receiver-only and existing ownership, opt-in, 10-item/30-query-hour/300-second limits and fresh approval are enforced (AC-18.12). |

### Real-client compatibility evidence
Run the pinned stock `aac` with synthetic fixtures for multiple matches and a cached invalid session, recording only sanitized outcome codes. Expected v0.11.0 degradation is `CREDENTIAL_NOT_FOUND` (G-02), while Fake UserClient tests verify explicit `CREDENTIAL_AMBIGUOUS`/`USER_CLIENT_LOCKED` mapping. Record client commit, OS and approval-profile configuration. Do not count an example-provider pass as proof of Bitwarden lookup behavior or fresh human approval. Any upstream behavior change requires updating the compatibility record before changing the expectation.

## 9.5 Non-functional tests
- NFR-1/2/3 latency at p95 under 100 concurrent connections (FUC with 200 ms think time); include receiver initialization, private-channel calls and cleanup receipts. Separately measure the unchanged 10k regional connection target with managed-browser concurrency, failures and cold starts; neither target is a measured result here.
- Heartbeat: kill peer; state `degraded` within 100 s (2 missed 45 s heartbeats) and `connected` again within 60 s of peer return.
- Soak: 24 h connection across a rekey boundary [V 24 h]; no message loss; fill still works.
- Clock skew +90 s: requests rejected, metric, state not corrupted.

## 9.6 Regression
- 1Password flows unchanged (golden transcripts).
- `FillCredential` with a 1Password `entry_id` and no new fields is byte-for-byte same behaviour.
- Vault/Secure Form fallback path works after each Bitwarden error code.

## 9.7 Manual UAT script (gated real vault, sample data only)
1. First validate managed-browser installation/coexistence, private channel/build identity, receiver bootstrap and fresh-approval profile. Until then use synthetic/example-provider compatibility fixtures only; stock `aac` does not close these gates.
2. After those gates are satisfied, create a throwaway Bitwarden account with one sample login for `login-lab`; use the reviewed UserClient profile and secure receiver pairing through the Connect card.
3. Request an agent task "sign in to login-lab", approve once in the UserClient, observe the opaque grant and receiver submission receipt, then independently verify site authentication.
4. Deny once, time out once, run a privately chained username/password login workflow under the original TTL, restart the receiver during a fill and disconnect during remote outage. Check no repeated submission or stale-epoch use.
5. Verify audit, controller/backend canary captures, receiver cleanup and quarantine behavior; record missing evidence as a gate, never as a pass.

## 9.8 Definition of done (checklist)
- [ ] All MVP FR/NFR/SEC implemented; any proposed waiver is a separately reviewed specification change and cannot silently weaken hard SEC-1/SEC-2 constraints
- [ ] All MVP T-* tests automated and green in CI; all security tests, including browser isolation, ownership, approval policy and post-fill masking, are release blockers
- [ ] Fresh-approval profile validation recorded against the pinned client and timed-cache negative test; security owner has accepted the evidence and provisional denial policy before real-vault activation
- [ ] Threat-model review signed (data flow in 7.1, invariants INV-1..10)
- [ ] Pen test of receiver fill, controller/channel identity and browser observation isolation
- [ ] Real hosted-browser receiver installation/coexistence, web-compatible codec, MV3 lifetime, epoch fencing and external key-bootstrap evidence recorded; current Bun/fixture tests alone do not satisfy these gates
- [ ] Docs: user help article, Connect card copy (localized), runbook, on-call alerts
- [ ] Observability dashboards (NFR-9) and alerts: heartbeat loss rate, revoke rate, fill failure rate, receiver/controller lifecycle and memory
- [ ] Feature flag default off; staged rollout owner -> 1% -> 10% -> 100%

## 9.9 Rollout and rollback
Stage 0 internal (owner's account only, sample vault). Stage 1 opt-in beta for users who said they use Bitwarden. Kill switch fences new requests/operations, invalidates receiver grants and discards or quarantines affected browser contexts; connections remain paired unless the user disconnects. Rollback = flag off with cleanup/revocation reconciliation; it never enables raw-CDP password typing or a full-vault extension fallback. Implementation PRs must supply any additive metadata/interface migration and recovery path before rollout.


## 9.10 PR-08a executable qualification

`packages/common/test/browser.test.ts` builds the browser subpath and checks independent pinned vectors with only Web globals. `packages/browser-receiver/test/receiver.test.ts` checks command/profile/context refusals, shared origin classification, bounded terminal receipts and ingress, duplicate/late IDs, expiry and receiver teardown. `browser.integration.test.ts` is a required local integration lane with an explicit 45 s budget: build/load the actual MV3 artifact, run the real local Worker/DO relay, exchange encrypted synthetic items, map numeric Chrome tab identity, terminate/start the actual worker and perform another encrypted request under a new epoch. Missing Chromium fails; it is not an implicit skip. These checks cover only the local evidence listed in 13.6, not all T-EXT obligations or real-vault approval/fill. A DevTools attachment may alter natural idle lifetime; forced stop/start is reported separately.

## 9.11 PR-08 local sealed native qualification

These are executable local qualification scenarios, not claims that production gates or every planned test have passed. Exact final command/count evidence belongs in the PR and handoff.

| ID | Concrete scenario and implementation |
| --- | --- |
| T-NATIVE-01 | Given random authority material and receiver-only nonexportable recipient, when sealing/opening with altered recipient/AAD/root/lease scope, then only the enrolled receiver opens it and browser execution requires no Bun/Node globals (`bootstrap.test.ts`, `live-lease.test.ts`, actual `hpke.browser.integration.test.ts`). |
| T-NATIVE-02 | Given one independent ledger, when checkpointing, losing acknowledgment, replaying/conflicting sequence, corrupting state or rotating enrollment, then exact retries recover the acknowledgment, PSK/cached capsule retire atomically, revoked/expired issuance stays unavailable and corrupt cleanup evidence cannot prevent defensive revoke (`key-authority/test`, `sealed-receiver.test.ts`, `controller.integration.test.ts`). |
| T-NATIVE-03 | Given one user/connection and two contexts, when approving/denying/cancelling/expiring work, then state remains owner-bound and final polling stops. Inject a failure affecting only remote cancel, then send a late encrypted approval: the local context/grants are already fenced, cleanup uncertainty is explicit and lease renewal stops for the faulted connection; confirmed cancellation leaves other contexts intact and possible submit intent remains consumed uncertainty. Repeat denial, direct management one-use retry, fifth-denial pause, non-denial errors and elapsed/owner resume; assert audit/outbox CAS behavior in actual SQLite and D1 shared contracts. |
| T-NATIVE-04 | Given an old request and its held encrypted response, when closing the receiver and independently recovering the same Noise state under a fresh epoch, then repeated host intent derives a different wire ID and the old ciphertext cannot grant it; only its own new response plus checkpoint acknowledgment grants (`controller.integration.test.ts`, real native journey). Repeat entry/intent reuse after terminal receipt eviction. |
| T-NATIVE-05 | Given a restored application database or unavailable independent authority, when activating a pointer or using live grants, then independent checks refuse it. Forge approval/expiry/request IDs/origin in actual SQLite, including a write during a receiver capability read: no row can create or extend the independently tracked approval. Hold a ready receipt across the original deadline: projection becomes expired, while any durable possible-submit intent remains consumed uncertainty. Given remote cleanup failure, when disconnecting, then local revocation commits first, uncertainty survives and no verified erasure is reported (SQLite/D1 contracts and controller outage test). Repeat controller replacement with an empty in-memory request map: durable terminal notifications still arrive; orphaned granted rows become revoked, uncertain submit intent stays consumed/`SUBMISSION_UNKNOWN`/`ask_user`, and another pending context’s failed live poll cannot strand that metadata. |
| T-NATIVE-06 | Given actual compiled authority/controller/Browser Host binaries run from empty scratch with empty PATH, when exercising real Chromium plus local Worker/DO request→approve/deny→status/events→cancel→controller crash→lease expiry→new enrollment/recovery→disconnect, then ordinary IPC/logs/application SQLite contain no sample username/password/notes/raw item ID/PSK (`native-journey.integration.test.ts`). The real wait tests live-lease expiry; deterministic tests cover 180 s approval and 300 s grant expiry without claiming a five-minute live run. |
| T-NATIVE-07 | Given malformed/extra/oversized commands, bad access token/process instance, wrong owner/epoch, substituted artifact or broadened manifest, when invoking the private broker/controller, then no arbitrary evaluation, root replacement, enrollment or release occurs. Hold authority/receiver/metadata replies across shutdown: no bootstrap, renewed permit, new interval or live projection may appear after the fence; overlapping shutdown calls share completion and reject new commands. Missing authenticated peer credentials remain an explicit production gate (Browser Host actual outcome/contract tests and private IPC tests). |
| T-NATIVE-08 | Given production settings or a form-input command on the original non-fill PR-08 artifact, when invoking that local stack, then activation is refused and fill is unavailable. Published-fixture profile cannot accept real caller keys, and sealed profile cannot fall back to it. PR-09 fill qualification is separate. Actual AAC RemoteClient compatibility remains distinct from a real UserClient/fresh-approval/vault or Grok Bot qualification. |

The strict sample wire peer validates the pinned required request fields and PSK selector, rather than accepting a reduced fixture-only payload. UUIDv8 interoperability is supported by pinned-source string decoding/correlation review and real encrypted local exchanges; no claim is made that the stock AAC CLI originated that ID. Keep required Chromium provisioning and process/scratch cleanup active. Compiled child outcomes provide real behavior evidence but are not falsely attributed to in-process source coverage.

## 9.12 PR-09 local fill qualification

These are executable acceptance obligations. Component/unit outcomes and the final compiled-process outcome must be recorded separately; required browser tests cannot be silently skipped.

| Test | Given / When / Then |
| --- | --- |
| T-FILL-01 | Given canonical public input, when mode/submit are omitted, then login/true apply and only the exact existing output appears; missing site/draft flags/unknown modes are rejected and P2 modes stay unavailable. |
| T-FILL-02 | Given prepared private metadata, when owner/context, wire ID, stage/fields, target, original expiry, signature or digest changes, then authority/receiver checks refuse it before input. Repeat the real 128-character context boundary. |
| T-FILL-03 | Given two fills or a fill with pending generic work, when they contend for the same actual target, then one owns it, prior work is quiesced and no observation/input crosses exclusion. Independent targets remain usable. |
| T-FILL-04 | Given fresh local Chrome targets, when management fences them before navigation, then exact identity/policy readback succeed; reused profiles, existing/unfenced targets and ordinary fence/target commands are refused. Mutate each packaged resource/manifest privilege and verify full-artifact refusal. A page prompt requesting an attacker origin must fail `HOST_MISMATCH` at the request boundary with zero peer credential requests, before approval—not merely fail later during fill. Delay actual top/child content listeners after page completion: the component driver must await each eligible document’s fixed identity before selection, under its unchanged deadline; page-complete alone cannot stand in for listener readiness. Qualify actual same-origin child and open/nested Shadow DOM forms, including frame/shadow combinations; hidden/offscreen/covered/ambiguous/focus-redirection/transformed frames and unsafe/closed roots produce no input. |
| T-FILL-05 | Given genuine HTTPS native, AJAX and delayed SPA forms, when receiver-only input is submitted, then actual matching POST counters and correlated metadata acknowledge the action; FormData-only/failed/ambiguous observation is not success. |
| T-FILL-06 | Given a username form that navigates to password entry, when both phases complete, then the same released item, target, exact predecessor and original TTL are retained without another request. Generic controls remain withheld between stages. |
| T-FILL-07 | Given submit:false, partial failure, abort, expired lease or original grant expiry, when cleanup runs, then no later effect occurs and owned DOM values/attributes are cleared or destruction confirmed; uncertainty remains quarantined. |
| T-FILL-08 | Given duplicate operations, lost execute/cleanup receipts or worker loss, when retries/recovery occur, then input count does not grow, possible submission returns SUBMISSION_UNKNOWN and no payload is restored. |
| T-FILL-09 | Given an actual serialized appDB snapshot before fill, when receipts are lost and only that snapshot is restored, then the untouched independent ledger still fences status/fill as terminal uncertainty; no new bridge/peer effect occurs. |
| T-FILL-10 | Given reflected input in text/title/console, when input may occur, then host/model raw DOM/AX/screenshot/Runtime responses remain withheld; final target discard is verified and no heap-erasure inference is made. Hold actual removal after an early close acknowledgment: release stays pending/withheld, then succeeds only after verified absence within its provisional one-second window. Persistent presence or lookup failure remains quarantined under the existing outer deadline. |
| T-FILL-11 | Given new workers/shared workers/service workers/popups and hostile form/AJAX mutations, when first script executes under preinstalled rules/CSP, then real forbidden-request counters remain zero. Missing policy/readback blocks input. |
| T-FILL-12 | Given compiled authority/controller/Browser Host binaries without source/system Bun, actual Chromium, Worker/DO and HTTPS, when native/AJAX/multi-step/cancel/recovery cases execute, then ordinary IPC/logs/application files exclude sample username/password/notes/raw item IDs/PSK and all owned processes/profiles/TLS scratch are cleaned. |

Locations: common strict-fill tests, both real repository adapter contracts, authority fill-witness tests, receiver DOM unit/Chromium outcomes and controller/Broker/native-fill integration tests. Deterministic expiry tests do not claim a five-minute live run. Hosted Grok Bot, real-vault fresh approval, general non-HTTP browser containment and normal post-login observation continuity remain unqualified.

## 9.13 PR-10 local managed discovery qualification

| Test | Given / When / Then |
| --- | --- |
| T-DISC-01 | Given strict public and private codecs, when unknown fields, getters, invalid Unicode, excessive bounds, wrong scope/epoch/nonce or item digest appear, then fixed failures expose no private values. Actual Noise tests preserve the stock envelope codec and its 65,535-byte transport limit. |
| T-DISC-02 | Given unknown/stock or disabled policy, when search starts, then no managed frame is sent. Trusted paired-profile opt-in and a signed independent check precede negotiation. |
| T-DISC-03 | Given shared SQLite authority across handles/reopen/re-enrollment, when concurrent attempts reach the rolling budget, then only 30 reservations succeed; exact retries are idempotent and changed bindings, rollback and lost continuity fail closed. |
| T-DISC-04 | Given original 300-second references and bounded tasks, when scope cancellation, policy change, revoke, expiry or restart occurs during awaits, then mappings/cached metadata are erased and delayed replies cannot publish a credential. Replay of a prior signed nonce fails. |
| T-DISC-05 | Given a private managed fixture decision queue, when a selected request is explicitly approved once, then exact item/origin/scope/nonce correlation holds; denial, lock, timeout, malformed/oversized frames and cancellation remain bounded. No automatic/cached approval or physical-human assurance is inferred. |
| T-DISC-06 | Given actual compiled controller/Browser Host/authority roles with empty PATH, a real Worker relay, encrypted managed peer and SPKI-trusted HTTPS lab, when two same-host items are searched and one is selected, then actual matching POST counters prove the correct sample was filled and ordinary/private host wire, logs and application files exclude canaries. All owned processes and scratch are cleaned. |
| T-DISC-07 | Given ten maximum-size public items, when the actual private IPC parser receives them, then the response remains below its unchanged 16,384-byte budget. Test cross-item, cross-context, cached and staged held-value echoes with actual encrypted peer responses. Private managed replies use a separately tested 24,000-byte bound before Noise/CBOR/base64 expansion and report truncation rather than increasing global limits. |

Locations: common discovery/managed-peer/authorization tests, receiver module/task/sealed integration tests, independent authority policy/daemon contracts, managed FUC tests and controller/Broker tests. `native-discovery.integration.test.ts` is the complete compiled local journey; the MV3 discovery component fixture alone is not that evidence. Real-vault approval, upstream discovery implementation, hosted installation/isolation and production activation remain unqualified.

## 9.14 PR-11, PR-12 and PR-13 repo-local executable qualification

These suites run locally against repo-local fixtures without weakening `SEC-1`, `SEC-2`, or Track 1 Gates A–C:

- **PR-11 Security and lifecycle E2E (`packages/e2e-tests`):** `test/security-canary.e2e.test.ts` and `test/lifecycle-recovery.e2e.test.ts` execute real `ap-relay`, `OpaqueController`, `BrowserHost`, restricted Chromium MV3 receiver, `LocalKeyAuthority`, `FakeUserClient`, and `login-lab` flows covering canary password and RFC 6238 TOTP zero-leak (`T-SEC-01`), prompt-injection host mismatch before peer send (`T-SEC-06`), 5-denial pause rate limiting (`SEC-11`), `APPROVAL_POLICY_UNVERIFIED` fail-closed gate (`SEC-2`), MV3 service-worker stop/restart epoch fencing (`T-EXP-04`), lost fill acknowledgment persistence across SQLite restore (`SUBMISSION_UNKNOWN`), and unconfirmed target cleanup quarantine, alongside optional Vaultwarden `/alive` checks gated on `E2E_VAULTWARDEN_URL`.
- **PR-12 Observability and feature-flag verification:** telemetry tests verify allow-listed fields, token scrubbing, and alert-event coverage. Config tests verify `CREDENTIAL_PROVIDER_BITWARDEN_ENABLED` defaults to false and blocks production enablement until Track 1 Gates A–C close.
- **PR-13 Release assembly and ADR-0022 verification (`scripts/test/release-assembly.test.ts`):** Executes `bun run assemble:release` offline to verify `linux-x64` and `linux-arm64` ELF64 targets, empty-`PATH` native `linux-x64` smoke, deterministic receiver and plugin archives, target-specific inventories, SPDX 2.3 and CycloneDX 1.5 SBOMs, `THIRD_PARTY_NOTICES.txt` (all 24 native candidates plus `gcc-13` and `bun.lock`), correspondence and retention manifests, `CHECKSUMS.sha256`, and `provenance.intoto.jsonl`. Native `linux-arm64` runtime smoke executes on an `arm64` runner when available in `.github/workflows/release-assembly.yml`, or records `pending_native_target_runner`.

## Companion integration qualification — proposed

The cases below are planned; no new runtime tests were executed by this specification change. The [PR-14 plan](archive/plan/pr14-grok-companion-integration.md) owns sequencing, prerequisites and qualification receipts. Use only owned disposable accounts/fixtures until separate real-account actions are explicitly authorized. Keep raw tokens, transcripts, screenshots and secret-bearing failure diagnostics out of evidence artifacts; report fixed outcomes and candidate identities.

| Test | Required observable outcome | Trace |
| --- | --- | --- |
| T-GCI-01 | Package version/integrity checks reject embedded secrets, stale skill/config combinations and unreviewed update targets. | GCI-01 / AC-25.1 |
| T-GCI-02 | Selected auth-profile fixtures reject missing/expired/wrong-issuer/wrong-resource/insufficient-scope tokens, including expiry/revocation during awaited reads before publication; public health leaks no account metadata. | GCI-02 / AC-25.2 |
| T-GCI-03 | Two-owner and forged actor/session/reference cases never cross the server-derived ownership boundary. | GCI-03 / AC-25.3 |
| T-GCI-04 | Local Host/Origin/capability/operation negatives fail closed; cloud route absence is not reported as a successful local connection. | GCI-04 / AC-25.4 |
| T-GCI-05 | The public companion refuses native commands both without native proof and with otherwise valid native proof, producing zero credential dispatch, key release or browser effect. | GCI-05 / AC-25.5 |
| T-GCI-06 | Canary and token traps cover all integration arguments/results/progress/log/trace/card/transcript paths, including error and malicious unknown fields. | GCI-06 / AC-25.6 |
| T-GCI-07 | OAuth/chat/AX/webhook/delivery proofs, cached approval and prior runs cannot satisfy fresh per-release Bitwarden approval. | GCI-07 / AC-25.7 |
| T-GCI-08 | Missing secure ingress refuses token collection and never invokes chat, CLI-argument or URL-based pairing fallback. | GCI-08 / AC-25.8 |
| T-GCI-09 | Exact retries, conflicting-intent retries, cancellation and delayed events retain durable identity and dispatch no duplicate credential work. | GCI-09 / AC-25.9 |
| T-GCI-10 | UI/routine acceptance cannot claim delivery, approval, fill completion or sign-in without the corresponding evidence; unknown outcomes remain explicit. | GCI-10 / AC-25.10 |
| T-GCI-11 | Optional notification expiry, destination substitution, sender/group confusion, replay and ambiguous delivery are tested independently of credential authority. | GCI-11 / AC-25.11 |
| T-GCI-12 | Reconnect/restart/appDB restore and lost receipts retain the original grant deadline, independent witness and quarantine; no replay occurs. | GCI-12 / AC-25.12 |
| T-GCI-13 | Tampered/mutable update and incompatible host/profile cases fail qualification without silently changing Agent Access or MCP versions. | GCI-13 / AC-25.13 |
| T-GCI-14 | The exact installed candidate passes real Grok discovery/auth/re-auth/status/isolation/wait-cancellation smoke with sanitized evidence and explicit unsupported native/publication claims. | GCI-14 / AC-25.14 |

Canary assertions cover generated model-facing arguments and all post-validation emitted artifacts. Deliberately injected synthetic negative-test input is private fixture material; its presence in that input is not a successful output path. Private OAuth authorization-header/callback exchanges and permitted receiver/UserClient/browser-fill memory are tested as their separate protected boundaries, never copied into ordinary captures. A rejection cannot undo an initial secret disclosure; it must prevent further forwarding/logging and apply the existing burned-token policy. These fixed scope distinctions cannot exempt a normal credential path through MCP, the controller or backend.

Existing security E2E, migration, coverage, license, SOPS, scanner and normal Git-hook gates continue to apply to implementation PRs. Any new feature flag needs configuration/docs registration and a cleanup/graduation tracking issue before enabling it. Public submission, operator deployment, notifications to people and production activation remain separate authorized actions.

## Primary access journey qualification — proposed

The owner-selected [browser-default/local-CLI journey](architecture/browser-session-access.md) has no executed implementation evidence. Each BSA requirement maps to its acceptance case and the following planned test. Use owned disposable vault data, randomized canaries and bounded fixtures first; real account/host smoke needs separate authorization. Reuse the existing test pyramid, lease/epoch, outbox and independent effect-witness tests; do not treat them as proof of the new browser source.

| Planned test | Required observable outcome | Trace |
| --- | --- | --- |
| T-BSA-01 | Browser-only setup from either entry point defaults to temporary access without local software or copied pairing material. | BSA-01 / AC-26.1 |
| T-BSA-02 | Real principal binding and synthetic challenge/receiver/account substitution, missing confirmation and replay cases admit only the same two-sided connection. | BSA-02 / AC-26.2 |
| T-BSA-03 | Browser vault/decryption-to-sealed-item fixture traps credentials/keys in Worker/MCP/host/log/storage artifacts; browser storage/service-worker inspection finds no surviving unlocking capability. The receiver opens only its own capsule. | BSA-03 / AC-26.3 |
| T-BSA-04 | Two owners, forged caller fields, foreign references, malformed/oversized frames, auth expiry and delayed completion never cross source ownership/scope. | BSA-04 / AC-26.4 |
| T-BSA-05 | Controlled wall/monotonic clocks and actual browsers cover loss during every await, hidden tab, freeze, abrupt kill, mobile suspension and network partition; effect-time checks enforce the original five-second ceiling or earlier expiry without depending on alarm timeliness. | BSA-05 / AC-26.5 |
| T-BSA-06 | Explicit disconnect, clean/abnormal WebSocket close, in-flight approved response and missing cleanup acknowledgment fence new work, expire old authority and retain quarantine/unknown outcomes. | BSA-06 / AC-26.6 |
| T-BSA-07 | Reload, back/forward cache, refresh-token/account-session recovery, source/server restart and restored metadata cannot revive permission or replay old credential requests. | BSA-07 / AC-26.7 |
| T-BSA-08 | Fresh human decision provenance is enforced for each release; cached decisions, standing scope, forged browser events and CLI availability fail as substitutes. A real supported UserClient surface is tested separately from scripted fixtures. | BSA-08 / AC-26.8 |
| T-BSA-09 | Actual supported Grok MCP/native context and enrolled receiver deliver only opaque intents/outcomes; absent or substituted receiver/context refuses with zero raw secret return or private-control forwarding. Existing metadata companion refusal tests continue to pass. | BSA-09 / AC-26.9 |
| T-BSA-10 | Actual local process plus browser fixtures prove optional CLI availability, page closure in each mode, duplicate tabs, lock/sleep/exit/reconnect, interrupted transfer and exactly one authoritative source. | BSA-10 / AC-26.10 / AC-27.1..13 |
| T-BSA-11 | A source-bound real host journey obtains approval, fills the exact site, verifies sign-in separately and continues the original task; status remains truthful under close and lost submission receipts, with no automatic repeat effect. | BSA-11 / AC-26.11 |
| T-BSA-12 | Source-bound compatibility matrix records actual CORS/auth/2FA/KDF/cloud/EU/self-hosted/browser/host results, resource/lifecycle measurements and licensed artifacts; unsupported profiles refuse. No hosted-decryption fallback or KDF downgrade is selected. | BSA-12 / AC-26.12 |
| T-UL-01 | A retained record, MCP token, or reconnect yields no secret and no new release. | UL-01 / AC-28.1 |
| T-UL-02 | Observed webpage close, vault lock, and unlock withdrawal fence immediately. | UL-02 / AC-28.2 |
| T-UL-03 | Abrupt loss remains allowed at five seconds and expires on the next millisecond. For the access page this runs against the room with a controlled clock (`packages/mcp-plugin/test/pairing-source-lease.test.ts`): request creation, allowance auto-approval, Approve and hosted fill readiness/delivery at 5000 and 5001 ms, passive and locked copies not refreshing, and recovery on the next heartbeat. The page's cadence is covered by `heartbeat.test.ts` and `pairing-socket.test.ts` (worker ticks drive the 1500 ms polls, page-timer fallback) and by `pairing-page.browser.test.ts` in pinned Chrome: the tab is really hidden for 32 s and heartbeats must keep arriving about every 1.5 s, with the room's rule held at every arrival. That browser test uses a stand-in server, not the room, and does not reach Chrome's five-minute intensive throttling. | UL-03 / AC-28.3 |
| T-UL-04 | An already submitted website login stays submitted. | UL-04 / AC-28.4 |
| T-UL-05 | Explicit CLI selection fences the webpage first and survives a later page close; two authoritative sources are refused. | UL-05 / AC-28.5 |
| T-UL-06 | Reserved hardware-key, Google-authentication, and Bitwarden Authenticator proofs are refused without a provider call. | UL-06 / AC-28.6 |
| T-CLI-01 | With `local_cli_source` off, CLI admission, handoff codes and resumption get one fixed refusal, and the page shows no **Use local CLI**. | CLI-01 / AC-27.5 |
| T-CLI-02 | With a controlled clock: a handoff code works at 29,999 ms and is refused at 30,000 ms; reuse, the sixth wrong attempt and a code from a locked or passive copy are refused identically; storage holds only its hash. | CLI-02 / AC-27.6 |
| T-CLI-03 | Accepting a code fences the page before the CLI's first unlock proof: page approval, allowance and undecided requests end, and no interleaving yields two authoritative sources. An abandoned handoff leaves access suspended, not open. | CLI-03 / AC-27.7 / AC-28.5 |
| T-CLI-04 | **Use this page instead** fences the CLI generation first; later CLI messages and approvals are refused and the CLI reports it was replaced. | CLI-04 / AC-27.7 |
| T-CLI-05 | Driven through a pseudo-terminal and through pipes: prompts work only on a terminal, secrets are not echoed, and redirected input or output refuses before any network call or decision. | CLI-05 / AC-27.8 |
| T-CLI-06 | Canary values placed in arguments, environment variables and files are never read or used; after lock, disconnect and exit a scan of the configuration directory and temporary files finds no canary; the device identifier file is mode 0600. | CLI-06 / AC-27.8 |
| T-CLI-07 | Against fixture US and EU servers: authenticator and e-mail second factors unlock directly without the page relay; SSO and other factors get the fixed refusal; reserved kinds are refused with zero provider calls. | CLI-07 / AC-27.9 / AC-28.6 |
| T-CLI-08 | Each mode in the terminal matches the page's exact durations and absolute expiry; an allowance never approves while the lease is stale or the CLI is locked; a refusal wins. | CLI-08 / AC-27.10 |
| T-CLI-09 | Disconnect, lock, switch back to the page and a 60,000 ms loss each end the allowance; handoff in either direction starts at ask every time; nothing extends the original expiry. | CLI-09 / AC-27.10 |
| T-CLI-10 | With a controlled clock: a heartbeat 5000 ms old allows and at 5001 ms no approval, automatic approval or hosted release goes through and new requests follow the suspended rules; status shows suspended; heartbeats from locked or passive copies do not refresh the lease; only a fresh heartbeat restores active. Page and CLI send every 1500 ms. | CLI-10 / AC-27.11 / AC-28.3 |
| T-CLI-11 | A running, unlocked CLI that reconnects at 59,999 ms with its resume proof resumes the same generation with allowances intact; earlier undecided requests are not replayed; a wrong or absent resume proof is refused. | CLI-11 / AC-27.12 |
| T-CLI-12 | Reconnecting at 60,000 ms is refused and needs a fresh unlock; a restarted process needs a new handoff code. | CLI-12 / AC-27.12 |
| T-CLI-13 | The packed tarball prints the unchanged version line bare and with `--version`, contains one bundled ESM file, and exposes only `connect`, `status`, `lock` and `disconnect`; `status` output contains no canary. | CLI-13 / AC-27.13 |

CLI-10 sets the heartbeat cadence at 1500 ms for both sources ([CLI-10](spec/04-requirements.md#423-persistent-local-cli-access-source)): three heartbeats fit in the five-second lease, so one late or lost heartbeat does not suspend a healthy source. Background liveness and false suspensions must still be measured before that cadence is claimed for hidden or mobile tabs; five seconds remains a provisional qualification ceiling, not a passed latency claim. Unit/contract fixtures cover bindings and parsers, real local integration covers Worker/DO and source lifecycle, browser tests cover memory/storage/lifecycle and cryptographic release, and actual qualified Grok host E2E covers receiving browser isolation and post-login continuation. Browser events cannot make physical-close revocation instantaneous, and successful website logout is not an acceptance requirement of page closure.

## Independent execution and performance evidence

The execution lanes, timing reports and suite hygiene rules are policy in the [testing strategy](architecture/testing-strategy.md#execution-lanes-and-timing-evidence), following the owner-selected [test-pyramid execution decision](adr/0031-independent-test-pyramid-jobs-and-timing-evidence.md). For acceptance: every discovered suite executes exactly once, lane reports are complete and bound to the revision, all implemented lanes pass, and the configured line and function coverage floors (at least 85%) hold. All implemented security, refusal, canary and recovery cases remain required. The load lane checks one local 100-request pairing burst, isolation across clients and rate-limit recovery across restart. Production latency, concurrent browser capacity, regional load and sustained soak acceptance remain open.

## Persistent CLI Preview qualification

`bun run test:docker-cli` exercises the actual packed single-file executable with the real owner page, private PTY, disposable Vaultwarden and Worker/DO. It covers the page handoff, retained binding, manual approve/deny, bounded allowance, page closure, short network outage/resumption, pending-request withdrawal, lock, explicit page return, Disconnect and secret canaries. Fixture adapters route only fixed destinations. `cli-source.test.ts` checks the flag-off refusal, thirty-second/five-attempt handoff, source generations, hashed admission, and exact 5000/5001 and 59999/60000 ms boundaries across object reconstruction. CLI component and PTY tests cover real crypto, stale confirmations, KDF cancellation, input redirection refusal and timer progress while awaiting owner input. Missing dedicated-run prerequisites fail. Local fixture outcomes do not authorize deployment, npm publication, protected native filling or support graduation; [issue #148](https://github.com/salir-se/grokbot-bitwarden/issues/148) tracks the outstanding qualification decision.

<!-- ===== docs/spec/10-interim-and-feature-request.md ===== -->

# 10. Interim plan and native extension-flow feature request

## 10.1 What to do now (no implementation, low risk)
1. **Keep the current split**: website logins/sign-ups via Grok Bot Vault (generated passwords + fill refs); Bitwarden shared organization vault stays the human-managed store (web vault, fill refs for headless bot sign-in).
2. **Do not** install the Bitwarden MCP server or run `bw serve` with a persistent session on the shared box: they return secrets to the model or need a master password/session key where agents have shell access (see ADR-1).
3. **Do not** authenticate `bw` or place even a short-lived `BW_SESSION` in the shared agent box. For protocol experiments use only sample credentials on a separate developer-controlled device; production CLI execution requires its own approved isolated runner design (ADR-6).
4. **Machine secrets** (bot/API tokens): continue with current handling; when ready, evaluate Bitwarden Secrets Manager free tier (3 machine accounts) only under a separately reviewed isolated-runner design (P3); do not place a vault session or machine-secret token in the shared agent box as a substitute for native approval.
5. **Developer lab** (optional, later, no production data): clone `bitwarden/agent-access`, run `aac listen --provider example` and `aac connect --domain example.com --output json` to see the protocol, as a reference for the implementer.
6. **Track upstream**: watch `bitwarden/agent-access` releases and the open items (structured errors, purpose metadata, writes).
7. Have automated task bots continue using `Vault save kind:"login"` for newly created site accounts.

## 10.2 Requested flow revision (2026-12-02)

The [extension profile](spec/13-extension-autofill-profile.md) replaces the earlier F1-first proposal. Current safe platform Vault/Secure Form paths remain independent. Sample-only managed receiver work may prove capabilities, but the public MCP companion does not install a native provider, enable extension loading or approve releases. Native requests require a restricted receiver and fresh human approval; no missing capability silently falls back to host plaintext, CLI stdout or a full unlocked vault extension.

## 10.3 Feature request to SpaceXSI (draft feature-request template)

> **Subject: Feature request: native Bitwarden credential provider for Grok Bot (parity with 1Password)**
>
> Hi team,
>
> I'm a Grok Bot user who keeps logins in Bitwarden (including a shared organization used by my bots). I'd like a native Bitwarden integration that mirrors the 1Password one: a Connect card, per-login approval in Bitwarden, and a fill into the box browser where the agent only learns whether it was submitted.
>
> Why now: Bitwarden published the open Agent Access protocol and CLI in March 2026 (https://github.com/bitwarden/agent-access, https://bitwarden.com/blog/introducing-agent-access-sdk/). It provides just-in-time, end-to-end encrypted, human-approved credential release without exposing the vault, which fits Grok Bot's model. 1Password's agent integration (https://1password.com/blog/1password-for-ai-agents) already lists Grok Bot.
>
> What I'm asking for (full spec attached: spec pack at `bitwarden-grokbot-spec.md`, including bounded reference evidence and the requested extension profile in section 13):
> 1. New provider `bitwarden` in `cursor.keychain`: `RequestBitwardenConnect`, `RequestBitwardenLogins`, `SetBitwardenPreference`, and Bitwarden support in `GetCredentialProviderStatus` and `FillCredential` (additive, backward-compatible).
> 2. A restricted managed browser extension receiver acting as Agent Access RemoteClient: it decrypts only freshly approved items, keeps them transient, and fills/cleans the exact bound tab/document/origin. A trusted host Fill Controller sends opaque commands and receives bounded grant/outcome/cleanup receipts; its private CDP can control the worker but never carries credential values or types passwords. Browser observations stay excluded until safe cleanup or context discard.
> 3. Settings > Connect apps > Bitwarden with connection state, audit log, and Disconnect.
> 4. Updated `sign-in` skill order: saved Vault login, then the connected password manager (1Password or Bitwarden), then Secure Form, then hand-over.
> 5. First qualify managed extension loading/coexistence/update, private channel/artifact identity, browser-safe PSK/Noise code, MV3 lifetime and receiver-only key bootstrap with sample items. Preserve fresh approval per release, original grant TTL and no automatic uncertain resubmit. Phase 2 retains TOTP and generated-password save, with creation separately gated on write support.
>
> Please confirm platform-owned integration access, supported private extension controls and the relay/key-bootstrap/security evidence needed for activation. We can develop a project-owned sample receiver while checking supported Bitwarden options, without inventing stock APIs or waiting indefinitely for issue #167. The extension remains inside hosted Grok Bot infrastructure; the promise is no plaintext in host orchestration/backend/model, not absence from the destination browser. Missing capabilities or unverified fresh approval keep native activation off.
>
> Thanks, <Maintainer>

(Draft only. Nothing has been sent.)

<!-- ===== docs/spec/11-gap-analysis-and-research.md ===== -->

# 11. Gap Analysis, Research Findings, and Spec Remediation

Date: 2026-12-02.
Historical scope: this chapter records the v1/v2 audit and recommendations. Its quoted defects and proposed fixes are not a current completion report. The v3 [resolution ledger](spec/12-requirements-resolution.md) records remaining contradictions, adopted draft contracts, and production gates; in particular, fresh per-item human approval is not guaranteed by stock Agent Access v0.
**Dated supersession pointer (2026-12-02):** the user-requested [v4 extension profile](spec/13-extension-autofill-profile.md), [ADR-016](adr/0016-extension-backed-approved-item-autofill.md) and [revised delivery plan](plan/pr-train-roadmap.md) replace the historical F1-first/host-plaintext placement discussed here. Keep this chapter's original source observations and findings as evidence; statements recommending F1 or claiming extension-fill availability are not the current delivery contract. The target receiver owns Agent Access decryption/transient items; host control remains opaque. Browser capability, key bootstrap, fresh approval, observation isolation and restore evidence remain gates, with no automatic F1 fallback. See the [static reference report](analysis/extension-autofill-reference-analysis.md) for what the later artifact/Bell inspection did and did not verify.

Scope: Complete audit of the Bitwarden native credential-provider specification pack (`README.md`, `01-references.md` through `10-interim-and-feature-request.md`), identification of technical, security, protocol, and contract gaps, and primary-source research covering each gap.

Evidence tags follow `README.md`:
- **[V]** Verified directly against primary source code, specification, or official documentation on 2026-12-02.
- **[G]** Internal specification gap or contradiction identified by cross-checking documents `01`–`10`.
- **[R]** Recommended specification change or engineering mitigation.

---

## 1. Executive Summary & Gap Matrix

The draft v1 specification is well-structured and security-conscious, particularly around zero-plaintext-to-model invariants (`INV-1..10`) and 1Password tool-surface parity. However, cross-checking the spec against the actual `bitwarden/agent-access` source code (`protocol-v0.md`, `crates/ap-cli`, `crates/ap-relay`), Bitwarden CLI/account documentation, and internal schema definitions surfaced **21 concrete gaps**, including **4 critical blockers** that would cause implementation failures or broken acceptance criteria if built as written.

| ID | Severity | Category | Summary | Affected Spec Sections |
|----|----------|----------|---------|------------------------|
| **G-01** | Critical | Protocol | Heartbeat & `user_client_online` detection are impossible in Protocol v0 (no E2E ping; relay silently drops offline peer messages) | FR-2, NFR-5, AC-2.3, AC-12.2, §6.1, §7.3.3, §7.4.1 |
| **G-02** | Critical | Upstream Impl | `aac listen`'s `bitwarden.rs` only returns `uris[0]`, maps ambiguous matches to `NotFound`, and misses locked state when a session is cached | SEC-7, AC-3.5, AC-4.6, E-1 |
| **G-03** | High | Protocol / Plans | TOTP in `bitwarden.rs` returns raw `login.totp` (works on Free accounts!), NOT a 6-digit code — but FR-17 misses bare Base32 & `steam://` | FR-17, NFR-10, AC-9.1..9.3, A-9, Open Q #8 |
| **G-04** | High | Upstream Maturity | `bitwarden/agent-access` stalled at `v0.11.0` (Mar 2026); demo relay `wss://ap.lesspassword.dev` is non-prod; open bugs (#161, #162, #165–#167) | A-2, A-3, A-6, A-7, A-8, D-1..D-3, NFR-10 |
| **G-05** | High | Protocol | Multi-device UserClient fan-out produces duplicate `credential-response` messages; no deduplication rule specified | §7.3.2, §7.4.2 |
| **G-06** | Medium | Protocol / Security | `E-10` conflates `CLOCK_SKEW_TOLERANCE` (60 s) with `MAX_MESSAGE_AGE` (24 h); `seen_nonces` is lost on executor restart | E-10, E-12, T-SEC-04 |
| **G-07** | Medium | Security / UX | Pairing token redaction (SEC-5) lacks exact format/regex (`PskToken` = 129 chars; `RendezvousCode` = 11 chars) | SEC-5, AC-1.5, T-SEC-03 |
| **G-08** | Medium | Protocol / Security | All `CredentialResponse` fields are optional; missing behavior when `uri` & `domain` are absent or `password` is null | SEC-7, §6.5, §7.3.2 |
| **G-09** | Critical | Security / Arch | Box browser CDP isolation threat: if Fill Executor uses local CDP, agent Shell could attach to CDP and steal credentials | A-1, SEC-3, INV-2, ADR-2, T-SEC-05 |
| **G-10** | High | Security / Browser | Post-fill username leakage in DOM/screenshots (`computerUse` sees filled username or "Welcome back, user" error messages) | SEC-1, SEC-8, INV-9, T-SEC-01, T-SEC-10 |
| **G-11** | High | Reliability / KMS | Deleting PSK after pairing makes `MAX_REKEY_GAP` or state-loss desyncs unrecoverable; KMS outage has no error code or transition | ADR-3, E-11, §7.4.1, §9.1 |
| **G-12** | Medium | Browser Fill | Missing SPA controlled-input mechanics (React/Vue), Shadow DOM traversal, and cross-origin federated login redirects | §6.5, E-2, E-3, E-4, E-5 |
| **G-13** | Medium | Legal / Brand | Bitwarden Trademark Guidelines forbid logo/shield use without written agreement; DPA/privacy framing for transient plaintext | R-10, D-6, Open Q #7 |
| **G-14** | Medium | Operations | Bitwarden Cloud rate limits are unpublished (`HTTP 429`, no headers); self-hosted `ap-relay` has no built-in rate limiting | NFR-6, A-10, §1.9 |
| **G-15** | High | Contract | `next_action` enum mismatches in AC-5.4 (`navigate_to_form_or_use_request_box_help`) and §6.0 (`wait (no action)`) | AC-5.4, §6.0 |
| **G-16** | Medium | Contract | `cancelled` grant state (§7.4.2, §6.8) is missing from the approval note `state` enum in §6.4 | §6.4, §6.8, §7.4.2 |
| **G-17** | Medium | Contract | `provider` field is in `properties` of the approval note schema (§6.4) but omitted from `required` | §6.4 |
| **G-18** | Medium | Contract | `FillCredential` `complete: true` default conflicts with partial-step description (`username_only`) | §6.5, AC-5.2 |
| **G-19** | Medium | Contract | 30 s idempotency window in `RequestBitwardenLogins` does not specify precedence with `repick: true` or changed `keywords` | §6.4, FR-12 |
| **G-20** | Low | Data Model | Routine `requires_attendance: true` (AC-12.4, §7.3.6) is absent from DB schema (§7.2) and status contract (§6.1) | AC-12.4, §6.1, §7.2, §7.3.6 |
| **G-21** | Low | Contract | Undefined error behavior when `FillCredential` `mode` mismatches grant `kind` (e.g., `fill_new_password` on a `login` grant) | §6.5, §6.6 |

---

## 2. Critical Protocol & Upstream Implementation Gaps

### G-01 (Critical): Heartbeat and `user_client_online` Detection Are Impossible in Protocol v0

**Gap [G]:**
The specification mandates:
- `FR-2` / `§6.1`: `GetCredentialProviderStatus` returns `user_client_online: boolean` using a cached heartbeat.
- `NFR-5` / `§7.4.1`: "Connection heartbeat every 45 s (< relay inactivity timeout 120 s); state `degraded` after 2 missed heartbeats."
- `AC-2.3` / `AC-12.2` / `§7.3.3`: When `UserClient` is offline at call time, `RequestBitwardenLogins` must return `USER_CLIENT_OFFLINE` **immediately without waiting**.

**Research Findings [V]:**
Inspecting `bitwarden/agent-access/blob/main/protocol-v0.md` (§3, §3.3, §5) and `crates/ap-relay-protocol/src/messages.rs`:
1. The relay's `CLIENT_INACTIVITY_TIMEOUT = 120 s` and WebSocket ping/pong frames (§3) **only check liveness between the Fill Executor and the Relay** — they do not probe the remote `UserClient`.
2. Relay `Messages` only has: `AuthChallenge`, `AuthResponse`, `GetRendezvous`, `RendezvousInfo`, `GetIdentity`, `IdentityInfo`, and `Send { source?, destination, payload }`. There is **no peer-presence query** and **no delivery receipt / offline error**.
3. §3.3 explicitly states: *"If `destination` has multiple connections, the message is delivered to all of them (fan-out). **If none are connected, the message is silently dropped with a log warning** (Editor note: We'd like to address this to be more resilient)."*
4. Application `ProtocolMessage` (§5) has only four message types: `handshake-init`, `handshake-response`, `credential-request`, `credential-response`. There is **no E2E ping/pong message**. Sending a dummy `credential-request` to probe liveness would pop up a bogus approval prompt in the user's Bitwarden client.

**Impact:**
On stock Protocol v0 + stock `ap-relay`, the Fill Executor **cannot** know if `UserClient` is online, **cannot** detect 2 missed peer heartbeats, and **cannot** distinguish "UserClient offline" from "User ignoring the approval prompt" (both manifest as silence until the 180 s timeout).

**Remediation [R]:**
- **Option A (Self-hosted SpaceXSI relay — recommended for MVP):** Since `ap-relay` is Apache-2.0 and not production-hardened anyway (see G-04), SpaceXSI should operate its own relay and add two backwards-compatible extensions: (1) a `PeerStatus(fingerprint) -> PeerStatusResponse { online: bool }` relay frame (or `DeliveryFailed { destination, reason: "offline" }` on `Send`), and/or (2) propose an E2E `ping`/`pong` `ProtocolMessage` upstream to `bitwarden/agent-access` v1.
- **Option B (Stock v0 fallback):** If running against an unmodified relay, set `user_client_online: null` in `GetCredentialProviderStatus`, treat `degraded` as **relay-connection health only**, and relax `AC-2.3` / `AC-12.2` so offline peers surface as `APPROVAL_TIMEOUT` with guidance *"Bitwarden did not respond — check that your Bitwarden client is open and online, or use the Secure Form."*

---

### G-02 (Critical): `aac listen` Bitwarden Provider (`bitwarden.rs`) Mismatches Spec Assumptions

**Gap [G]:**
The spec assumes `aac listen` returns `ambiguous` on multiple matches (`AC-3.5`), returns `locked` when the vault locks (`AC-4.6`), and returns a URI that matches the requested origin (`SEC-7`, `E-1`).

**Research Findings [V]:**
Direct inspection of `crates/ap-cli/src/providers/bitwarden.rs` (lines 151–188, 288–304) in `bitwarden/agent-access` reveals four concrete behaviors:
1. **Only the first URI is returned (`lines 171–175`):**
   ```rust
   let uri = login.uris.as_ref().and_then(|uris| uris.first()).and_then(|u| u.uri.clone());
   ```
   If a Bitwarden login item has multiple URIs (e.g., `https://console.aws.amazon.com` as URI #1 and `https://signin.aws.amazon.com` or `https://example.org` as URI #2), `aac listen` returns **only `uris[0]`**. When the user signs into URI #2, Grok Bot's `SEC-7` registrable-domain check (`eTLD+1`) against `credential.uri` will **falsely reject a legitimate user-approved login with `HOST_MISMATCH`**.
2. **Multiple matches return `NotFound`, not `ambiguous` (`lines 154–166`):**
   `bitwarden.rs` shells out to `bw get item <search>`. When multiple items match, `bw get item` exits non-zero with `"More than one result was found. Try getting a specific object by id instead."` — `lookup_credential()` logs this and returns `None`, which `lookup()` maps to `LookupResult::NotFound`. Thus `AC-3.5` (`CREDENTIAL_AMBIGUOUS`) **never triggers** with current `aac listen`.
3. **Cached session masks locked/expired vaults (`lines 294–302`):**
   `lookup()` only runs `check_bw_cli_status` when `self.session.is_none()`. After the user runs `/unlock`, `self.session` is `Some(...)`; if the vault later auto-locks or the session invalidates, `bw get item` fails and `bitwarden.rs` returns `NotFound` instead of `Vault is locked` (`AC-4.6`).
4. **`notes` is hardcoded to `None` (`line 184`):**
   Good for security (reduces unintended secret leakage), though note that custom UserClients may still populate `notes`, so Fill Executor's immediate discard rule (`§7.2`) remains necessary.

**Remediation [R]:**
- For **multi-URI items**: Update `SEC-7` to allow either: (a) requesting upstream `protocol-v0` / `bitwarden.rs` to return the *matched* URI (or `uris: string[]`), or (b) when `credential.uri` fails `eTLD+1` matching, treat it as a strict warning/reject unless explicitly overridden in a future version (documenting the multi-URI limitation in MVP release notes).
- For **`CREDENTIAL_AMBIGUOUS` & `USER_CLIENT_LOCKED`**: Document that with `aac` v0.11.0, both multi-match and post-unlock lock conditions degrade to `CREDENTIAL_NOT_FOUND`; file/track upstream fixes in `bitwarden/agent-access` (using `bw list items --search` instead of `bw get item`).

---

### G-03 (High): TOTP Format & Free-Account Compatibility (Resolves Open Question #8, A-9, FR-17)

**Gap [G]:**
- `03-prd.md` Open Question #8 asks: *"TOTP: UserClient returns current code or `otpauth://` URI (vendor choice, [V]); which does Bitwarden return?"*
- `NFR-10` / `A-9` states free Bitwarden accounts must work with no paid plan requirement, whereas Bitwarden's integrated TOTP authenticator (`bw get totp`) is a **Bitwarden Premium** feature.

**Research Findings [V]:**
1. **Bitwarden CLI & Plans [V]:** Official Bitwarden documentation confirms that **Free accounts CAN store TOTP secret keys** in `login.totp`, but **generating TOTP codes** via the integrated authenticator (`bw get totp`) requires **Bitwarden Premium** (or a paid org: Families/Teams/Enterprise).
2. **`bitwarden.rs` implementation (`line 182`) [V]:** `aac listen` does **NOT** call `bw get totp`. It calls `bw get item` and returns `login.totp` **verbatim**!
3. **Bitwarden `login.totp` formats [V]:** In Bitwarden's data model, `login.totp` can be any of:
   - A **bare Base32 secret** (e.g., `JBSWY3DPEHPK3PXP`, optionally with spaces or lowercase), defaulting to SHA-1, 6 digits, 30 s period;
   - An **`otpauth://totp/...` URI** (may specify `algorithm=SHA256|SHA512`, `digits=6|8`, `period=30|60`);
   - A **`steam://...` URI** (Steam Guard 5-char alphanumeric TOTP).
   - *(Other Agent Access providers may still return a pre-computed 6–8 digit numeric string per `protocol-v0.md` §5.2.)*

**Impact:**
- **Good news:** TOTP works on **Free Bitwarden accounts** via Agent Access because `bw get item` exposes `login.totp` without requiring Premium! `A-9` and `NFR-10` hold even for P2 TOTP.
- **Spec Gap:** `FR-17` and `AC-9.3` only specify computing codes for `otpauth://` URIs and hardcode a 30 s step. Passing a bare Base32 secret (Bitwarden's most common stored format!) into an `otpauth://`-only parser would fail or type the raw Base32 secret into the website's OTP input box!

**Remediation [R]:**
Update `FR-17` and `AC-9.3` so the Fill Executor parses `credential.totp` using a strict classifier:
1. Matches `^otpauth://totp/` → parse URI (`secret`, `algorithm`, `digits`, `period`), compute RFC 6238 code.
2. Matches `^steam://` → compute Steam Guard code (or return `TOTP_UNAVAILABLE` if unsupported).
3. Matches `^[0-9]{6,8}$` → treat as pre-computed TOTP code from provider, fill directly.
4. Matches Base32 secret (strip whitespace/hyphens, uppercase, `^[A-Z2-7]+=*$`, length ≥ 16) → compute RFC 6238 code (SHA-1, 6 digits, 30 s).
5. Anything else → **fail closed** with `TOTP_UNAVAILABLE` (never type an unrecognized string, to prevent leaking raw TOTP seeds into a web form!).

---

### G-04 (High): Upstream Maturity, Demo Relay, and Open Bugs (Resolves A-2, A-3, A-6, A-7, A-8, D-1..D-3)

**Research Findings [V]:**
Direct inspection of `bitwarden/agent-access` (releases, commits, license, README, and open issues as of 2026-12-02):
- **License:** Apache License 2.0 (`LICENSE.txt`) — permissive for SpaceXSI to embed the SDK and self-host/harden `ap-relay`.
- **Release cadence & maintenance risk:** Latest release is **`v0.11.0` (2026-03-21)**; last commit on `main` is **`51275627` (2026-08-20)** — no protocol or feature commits in >3 months.
- **Default relay URL:** `crates/ap-cli/src/command/mod.rs` hardcodes `DEFAULT_RELAY_URL = "wss://ap.lesspassword.dev"`. `crates/ap-relay/README.md` explicitly warns: *"This relay is not hardened for production. There are known reliability & safety improvements to be made."*
- **Verified open issues directly impacting this spec:**
  - **#167 (2026-11-30):** *Approved browser autofill for agents without returning plaintext credentials to the agent* → confirms **A-6 / ADR-2 F2** does not exist yet.
  - **#166 (2026-11-30):** *Mobile/web approval for Agent Access requests without a persistent Terminal window* → confirms **A-3 / D-2**: only the `aac listen` CLI TUI exists; no desktop/mobile native UI.
  - **#165 (2026-11-24):** *Linux ARM64 users have no native `aac` release archive* → **NFR-10** ("Windows/macOS/Linux UserClient") must note Linux ARM64 requires building from source.
  - **#163 / #156 / #149 / #148 / #147:** `aac listen` uses `ratatui` TUI (panics under headless `systemd`/LaunchAgent). However, **`crates/ap-cli/src/command/listen.rs` (lines 46–51, 438–440) ALREADY implements an in-memory `ApprovalCache` (`AutoApprove { minutes }`)** inside the TUI! This partially answers **Open Question #4 / A-8**: time-bounded auto-approval exists interactively in-memory, but is not persistent or headless-configurable yet.
  - **#162 (2026-11-17):** `aac listen --reusable-psk` daemon denies all credential requests with `request_id` mismatch after host reboot → real session-desync bug; Grok Bot's `Fill Executor` must handle `request_id` mismatches cleanly and surface `reconnect_required` if persistent.
  - **#161 (2026-11-13):** `aac run` / `aac connect` hang indefinitely when the relay accepts a connection but never responds (`--timeout` does not apply) → Fill Executor MUST enforce its own independent application-level timer (NFR-4) rather than relying on `ap-client` timeouts.

**Remediation [R]:**
- Elevate **self-hosting a hardened `ap-relay`** from an option to the **baseline MVP architecture** (since `wss://ap.lesspassword.dev` is explicitly non-production and lacks presence/rate-limiting).
- Add explicit `Fill Executor` timeout enforcement outside the Rust SDK (`tokio::time::timeout`) to mitigate #161.
- Scope MVP target audience to technical users running `aac listen` on macOS (arm64/x86_64), Linux (x86_64), or Windows (x86_64) until Bitwarden ships native app approval (#166).

---

### G-05 (High): Multi-Device UserClient Fan-Out & Duplicate Responses

**Gap [G]:**
`protocol-v0.md` §3.1 and §3.3 specify that a single `UserClient` identity fingerprint may have **multiple simultaneous connections** (e.g., laptop + phone), and `Send` **fans out to all of them**. The Grok Bot spec does not define how `Fill Executor` and `BitwardenProvider` handle receiving **multiple `credential-response` messages** for the same `proto_request_id` (e.g., user approves on Device A, then Device B times out or sends a deny).

**Remediation [R]:**
Add an explicit rule to `§7.3.2` and `§7.4.2`:
- **First terminal response wins:** Once a grant transitions out of `pending` (to `granted`, `denied`, `not_found`, etc.), `Fill Executor` MUST immediately remove `proto_request_id` from the active-requests map. Any subsequent `credential-response` for the same `proto_request_id` MUST be silently dropped (and zeroized immediately if it contains a credential) and counted in a `duplicate_response_dropped` metric.

---

### G-06 (Medium): Replay Window Misconception (`MAX_MESSAGE_AGE` vs `CLOCK_SKEW_TOLERANCE`)

**Gap [G]:**
`07-architecture.md` `E-10` states: *"Replay or out-of-window message → Dropped by Noise replay window (60 s skew [V]) and counted."*

**Research Findings [V]:**
In `protocol-v0.md` §4.4, §4.5, §4.7, and §6:
- `CLOCK_SKEW_TOLERANCE = 60 s` applies only to **future** timestamps (`timestamp > now + 60 s`).
- `MAX_MESSAGE_AGE = 86,400 s` (**24 hours**) applies to **past** timestamps (`timestamp < now - 86,400 s`).
- `seen_nonces` is **in-memory only** and is NOT persisted in `PersistentTransportState`.

**Impact:**
After an executor restart (`E-12`), `seen_nonces` is empty, so a malicious relay can replay any captured `TransportPacket` from the last **24 hours** and it will pass `ap-noise` decryption!

**Remediation [R]:**
1. Correct `E-10` to cite `MAX_MESSAGE_AGE = 86,400 s` and `CLOCK_SKEW_TOLERANCE = 60 s`.
2. Add a defense-in-depth invariant: because `Fill Executor` only accepts `credential-response` frames whose `requestId` matches an active in-memory `pending` request (which is cleared on restart), replayed responses from before a restart are rejected at the application layer and immediately zeroized. Optionally persist a per-connection `last_seen_timestamp` high-water mark (as suggested in `protocol-v0.md` §4.5 editor note).

---

### G-07 (Medium): Exact Pairing Token & Rendezvous Code Formats (Closes SEC-5 / T-SEC-03)

**Gap [G]:**
`SEC-5`, `AC-1.5`, and `T-SEC-03` require detecting and redacting a pairing token if a user accidentally pastes it into chat, but the spec never defines the token's format or regex.

**Research Findings [V]:**
From `protocol-v0.md` §3.2 & §6:
- **PSK Token (`PskToken`):** `hex(psk) || "_" || hex(fingerprint)` = 64 hex chars + `_` + 64 hex chars = **129 characters exact**.
  - Detection regex: `\b[0-9a-fA-F]{64}_[0-9a-fA-F]{64}\b`
- **Rendezvous Code (P2):** `[A-Z0-9]{3}-[A-Z0-9]{3}-[A-Z0-9]{3}` (11 chars, 300 s TTL, single-use).
  - Detection regex (context-gated when a Bitwarden connect card is active, to avoid false positives on license keys): `\b[A-Z0-9]{3}-[A-Z0-9]{3}-[A-Z0-9]{3}\b`
- **Bitwarden `BW_SESSION` key (bonus defense-in-depth from `bitwarden.rs` line 144):** 88-char Base64 string (`^[A-Za-z0-9+/]{86}==$`), useful to guard against users pasting `BW_SESSION` in chat.

**Remediation [R]:**
Add these exact patterns to `SEC-5` and `T-SEC-03` so the chat ingress scrubber can deterministically redact and burn leaked tokens before transcript persistence or LLM ingestion.

---

### G-08 (Medium): Optional `CredentialResponse` Fields & Missing `uri`/`domain`

**Gap [G]:**
`protocol-v0.md` §5.2 specifies that **every field** in `credential` (`credentialId`, `domain`, `uri`, `username`, `password`, `totp`, `notes`) is optional and *"Callers MUST tolerate any subset."*
The spec does not define what happens when:
1. Both `credential.uri` and `credential.domain` are `null`/absent (e.g., an item saved without a URI, matched via `search`).
2. `credential.password` is `null` (e.g., username-only or TOTP-only item) when `FillCredential` is called in `mode: "auto"`.

**Remediation [R]:**
- **Missing `uri` & `domain`:** Fail closed in MVP (`HOST_MISMATCH` in `SEC-7`), because the executor cannot verify the returned credential belongs to the requested origin. Document that Bitwarden items used with Grok Bot must have a matching URI saved.
- **Missing `password` / `username`:** If `mode: "auto"` and `password` is absent (or `mode: "password_only"` and `password` is absent), return `FILL_FAILED` (or a dedicated `CREDENTIAL_INCOMPLETE` code) without submitting an empty password.

---

## 3. Architecture, Security & Browser Automation Gaps

### G-09 (Critical): Box Browser CDP Isolation Threat (A-1 / SEC-3 / INV-2)

**Gap [G]:**
`ADR-2` and `SEC-8` state that the Fill Executor fills the box browser via **CDP (Chrome DevTools Protocol) or a content script**, while `A-1`, `SEC-3`, and `INV-2` require that the agent's Shell tool cannot read executor memory or intercept credentials.
However, in typical sandboxed browser containers ("box browser"), **CDP is exposed on `localhost:9222`** (or a shared socket) inside the same container where the agent's Shell and `computerUse` run! If the agent's Shell can connect to CDP:
- It can attach `Runtime.evaluate` / `Page.addScriptToEvaluateOnNewDocument` or DOM `input` event listeners before calling `FillCredential`, capturing the plaintext password as the Fill Executor types it!
- This completely bypasses `SEC-3` / `INV-2` even if the Fill Executor runs in a separate host process!

**Remediation [R]:**
Expand `A-1`, `SEC-3`, and `T-SEC-05` with explicit **browser-control-plane isolation requirements**:
1. The box browser's CDP endpoint MUST NOT be reachable from the agent's Shell network namespace or filesystem (e.g., bind CDP to a host-only Unix domain socket or separate network namespace, proxied only through a filtered broker that strips `Input`/`DOM`/`Runtime` inspection on password fields for `computerUse`).
2. Alternatively, run the browser inside a restricted UID/namespace where the agent has **only** the `computerUse` screenshot/input RPC (never raw Shell access to the browser process, `/proc/<browser_pid>`, or CDP port).
3. Add a dedicated security test (`T-SEC-05b`): from the agent Shell, attempt to connect to CDP ports/sockets, read browser profile/cookies, or inject a listener into the active tab before `FillCredential` — all MUST fail.

---

### G-10 (High): Post-Fill Username Leakage in Screenshots & DOM (SEC-1 vs SEC-8)

**Gap [G]:**
`SEC-1` and `T-SEC-01` (hard release blocker) mandate **zero occurrences of canary username** in any model-visible channel (including prompts/transcripts). `SEC-8` / `INV-9` masks the username field *during the fill window*.
**Problem:** Immediately after `FillCredential` returns `submitted: true`, the `sign-in` skill tells the agent: *"Submitted is not signed in, so check the page afterwards."* The agent (`computerUse`) immediately takes a screenshot or DOM snapshot. On real websites:
- In two-step logins (`username_only`), the next page almost always displays the username in plain text (e.g., *"Signing in as canary.user@example.test — Enter password"*).
- On failed logins, the form re-renders with `<input name="email" value="canary.user@example.test">` visible.
- After successful login, the site header/profile menu displays the username/email!

This creates an **unsolvable contradiction** between `T-SEC-01` ("0 occurrences of canary username in any captured artifact") and real-world `computerUse` visual verification.

**Remediation [R]:**
- Distinguish **secret material** (`password`, `totp` secret/code, `notes`, `credentialId`, `PSK`, `IdentityKeyPair` — **strictly zero exposure, hard gate**) from **page-reflected identifiers** (`username` rendered back by the destination website *after* form submission).
- Keep `SEC-1` strict for **all Grok Bot-controlled outputs** (tool results, logs, DB, metrics, audit, errors, cards — never include `username`), and keep `SEC-8` masking during the fill window, but scope `T-SEC-01` so that post-submit page-rendered text on the destination website is recognized as out-of-band website behavior (or test `login-lab` without echoing the username on `/simple` while testing separately that Grok Bot itself never leaks `username`).

---

### G-11 (High): Rekey Desync Recovery & KMS Outage Handling (ADR-3, E-11, §9.1)

**Gap [G]:**
1. **Unrecoverable Noise desync (`E-11`, `ADR-3`):** `ADR-3` deletes `psk_enc` immediately after pairing. `protocol-v0.md` §4.6 states that if `c < recv_rekey_counter` or `c > recv_rekey_counter + MAX_REKEY_GAP` (1,024 intervals = 1,024 days, or corrupted/rolled-back DB state), the session is `Desynchronized` and **must re-handshake**. Without a PSK, automatic re-handshake is impossible — the connection must transition to `reconnect_required` (note: §7.4.1 state diagram does not even have a `reconnect_required` state; it only has `revoked`, whereas §6.1 `GetCredentialProviderStatus` has `state: "reconnect_required"`!).
2. **KMS outage (`§9.1` Chaos tests):** `09-test-plan.md` §9.1 lists `KMS error` under Chaos tests, but neither `06-tool-contracts.md` nor `07-architecture.md` defines how the executor/backend behaves when KMS decrypt fails (error code, state transition, caching of DEK in executor RAM).

**Remediation [R]:**
- Align state names between `§6.1` (`reconnect_required`) and `§7.4.1` (`revoked`) — e.g., map internal state `revoked` (and `desynchronized`) to external status `reconnect_required`.
- Add `Desynchronized` transition `connected/degraded -> revoked (reason: "noise_desync")` in `§7.4.1`.
- Specify KMS failure handling: `Fill Executor` caches decrypted session state in memory while the WebSocket is live (so transient KMS outages don't break active connections); on cold-start KMS failure, return `INTERNAL` (`retryable: true`, `next_action: "retry_after"`) without transitioning the connection to `revoked`.

---

### G-12 (Medium): SPA Frameworks, Shadow DOM & Federated Redirects

**Gap [G]:**
1. **SPA controlled inputs:** `§6.5` step 5 mentions *"value setter + `input`/`change` events"*. For React 16+/Vue/Angular, setting `el.value = ...` directly does not trigger synthetic state updates unless using `Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, val)` followed by dispatching `new Event('input', { bubbles: true })` and `new Event('change', { bubbles: true })`, or CDP `Input.insertText` / `Input.dispatchKeyEvent`.
2. **Shadow DOM:** Modern login components (e.g., Shoelace, Lit, enterprise SSO portals) render `<input>` inside open Shadow DOM roots. Standard `document.querySelectorAll('input')` misses them.
3. **Cross-origin federated redirects (`E-4`):** Many sites host the "Sign in" button on `https://app.example.com`, which redirects to `https://auth.example.com` or `https://id.example.com`. If the agent calls `RequestBitwardenLogins` before the redirect settles, `SEC-6` exact-origin check rejects the fill.

**Remediation [R]:**
- Specify in `§6.5` step 5: prefer CDP `Input.insertText` on focused elements (triggers native browser events in all frameworks and Shadow DOM), with native-setter fallback + recursive open-Shadow-DOM traversal.
- Add to `sign-in` skill: always wait for any redirect to settle on the actual sign-in form URL before calling `RequestBitwardenLogins`.

---

### G-13 (Medium): Brand/Trademark Guidelines & Legal/DPA Disclosure (R-10, D-6, Open Q #7)

**Research Findings [V]:**
From Bitwarden's official Trademark & Brand Guidelines:
- **Open-source ≠ trademark license:** Apache-2.0 / AGPLv3 covers copyright only; **third parties may NOT use the Bitwarden logo or shield icon** without explicit written agreement/partnership.
- **Nominative text use:** Plain-text references (e.g., *"Connect Bitwarden"*, *"Compatible with Bitwarden"*) are permitted as nominative fair use as long as no official endorsement is implied.
- **Capitalization:** Always **"Bitwarden"** (capital B, lowercase w — never "BitWarden"). Include attribution notice in Settings/About: *"Bitwarden is a trademark of Bitwarden, Inc."*
- **DPA / Privacy (Open Question #7):** Because ADR-2 F1 transiently handles plaintext credentials in Grok Bot's Fill Executor (unlike 1Password's extension-only fill), SpaceXSI's privacy policy / DPA must disclose ephemeral in-memory processing of third-party credentials (zero retention, zero logging, zero LLM exposure) before GA.

**Remediation [R]:**
- Do not bundle the Bitwarden shield logo in MVP UI unless D-6 (Bitwarden partner clearance) is signed; use a generic key/vault icon + plain text "Bitwarden" until approved.

---

### G-14 (Medium): Bitwarden Rate Limits & Self-Hosted Relay Throttling (A-10, NFR-6)

**Research Findings [V]:**
- Bitwarden **does not publish numeric rate-limit ceilings** for its cloud APIs (`api.bitwarden.com` / `api.bitwarden.eu`).
- Exceeding limits returns **`HTTP 429 Too Many Requests`** with **no standard `X-RateLimit-*` headers**.
- Self-hosted Bitwarden / Vaultwarden relies on reverse-proxy rate limiting (Nginx/Caddy/Traefik).
- In Agent Access mode, Grok Bot never hits Bitwarden's cloud API directly (`A-4`), only the **Agent Access relay** — and `ap-relay` currently has **no rate limiting or connection caps** in its demo implementation.

**Remediation [R]:**
- Close `A-10` as verified ("unpublished; 429 + exponential backoff").
- Add relay-side rate limiting (per-IP WebSocket connection limit, per-fingerprint message rate limit, max payload size = `MAX_NOISE_MESSAGE_SIZE` 65,535 B) to SpaceXSI's self-hosted `ap-relay` requirements.

---

## 4. Contract, Schema & Internal Spec Inconsistencies

These are exact mismatches found by cross-checking `05-user-stories-acceptance.md`, `06-tool-contracts.md`, and `07-architecture.md`:

### G-15 (High): `next_action` Enum Mismatches
- **`AC-5.4`** specifies `next_action: "navigate_to_form_or_use_request_box_help"`, which is **not** in the `next_action` enum in `06-tool-contracts.md` §6.0 (`["retry", "retry_after", "re_request_logins", "use_secure_form", "request_connect", "reconnect", "wait_user_client", "navigate_to_form", "request_box_help", "use_vault_save_login", "ask_user", "none"]`).
  - **Fix [R]:** Change `AC-5.4` to `next_action: "request_box_help"` (matching the §6.0 error table for `UNSUPPORTED_PAGE`).
- **`§6.0` Error Table** lists `GRANT_PENDING` with `default next_action: wait (no action)`, which is also **not** in the `next_action` enum.
  - **Fix [R]:** Change `GRANT_PENDING`'s `default next_action` to `"none"` (or add `"wait"` to the `next_action` enum).

### G-16 (Medium): `cancelled` State Missing from Approval Note Schema
- `§6.8` (companion card Cancel button) and `§7.4.2` (Grant state machine) define transition `pending -> cancelled`.
- `§6.4` Approval note schema only allows `state: { "enum": ["granted", "denied", "timed_out", "not_found", "ambiguous", "error"] }` — `"cancelled"` is missing!
  - **Fix [R]:** Add `"cancelled"` to the `results[].state` enum in `§6.4`.

### G-17 (Medium): `provider` Missing from `required` in Approval Note Schema
- In `§6.4`, the approval note schema defines `"provider": { "const": "bitwarden" }` in `properties`, but `required` is `["type", "request_id", "results"]`.
  - **Fix [R]:** Add `"provider"` to `required` so consumers can reliably dispatch multi-provider approval notes.

### G-18 (Medium): `FillCredential` `complete` Default vs Partial-Step Ambiguity
- In `§6.5`, `complete` has `"default": true` with description *"Set false for the first step of a multi-step login"*, while Execution Contract step 6 says *"If `complete` and mode is not a partial step: zeroize and set `consumed`."*
- This leaves ambiguity if an agent calls `mode: "username_only"` without explicitly setting `complete: false`.
  - **Fix [R]:** Make step 6 normative and update the property description: *"Defaults to `true` for `auto` and `fill_new_password`, and effectively `false` for `username_only` unless explicitly overridden. Set `complete: true` on the final step (`password_only` or `totp_only`) to zeroize."*

### G-19 (Medium): 30 s Idempotency Window vs `repick: true` / Changed `keywords`
- `§6.4` states: *"Request sending is idempotent per `(conversation, website, 30 s)` window: a repeat call within the window while pending returns the same `entry_id`."*
- Unspecified: What if the agent calls again within 30 s with `repick: true` or different `keywords`?
  - **Fix [R]:** Specify that `repick: true` **bypasses** the idempotency cache (cancels/discards prior grant and creates a new `entry_id`), and include a hash of `keywords` in the idempotency key `(conversation_id, website_origin, keywords_hash)`.

### G-20 (Low): Routine `requires_attendance` Missing from Data Model & Status
- `AC-12.4` and `§7.3.6` specify that routine definitions store `requires_attendance: true` and `GetCredentialProviderStatus` tells routines whether a human-approval path exists.
- Neither `§6.1` (`GetCredentialProviderStatus` output schema) nor `§7.2` (data model) includes a `requires_attendance` or `interactive_approval_required` field.
  - **Fix [R]:** Add `"requires_human_approval": { "type": "boolean" }` per provider in `§6.1` (`true` for Bitwarden MVP).

### G-21 (Low): Mode vs Grant Kind Mismatch in `FillCredential`
- `§6.5` does not define the error code if `mode: "fill_new_password"` is called on a `kind: "login"` grant (or `mode: "auto"` on a `kind: "new_login"` grant).
  - **Fix [R]:** Return `INVALID_ARGUMENT` with a clear non-secret message.

---

## 5. Assumptions Register (`A-1..A-10`) & Open Questions (`#1..#8`) — Updated Status

### Assumptions Register

| ID | Original Assumption | Verified Status (2026-12-02) | Evidence / Action |
|----|---------------------|------------------------------|-------------------|
| **A-1** | Fill Executor isolated from agent Shell | **PARTIAL / RISK (G-09)** | Process isolation alone is insufficient if box browser CDP is reachable from agent Shell. Must isolate CDP/browser control plane. |
| **A-2** | Production Agent Access relay available | **FALSE today (G-04)** | Default `wss://ap.lesspassword.dev` is explicitly non-production (`ap-relay/README.md`). SpaceXSI must self-host hardened Apache-2.0 `ap-relay`. |
| **A-3** | Native desktop/mobile UserClient exists | **FALSE today (G-04)** | Confirmed by open issue #166 (2026-11-30). Only `aac listen` CLI TUI exists. MVP UX is CLI-only. |
| **A-4** | Grok Bot never contacts Bitwarden vault server | **CONFIRMED [V]** | Verified in `protocol-v0.md` and `bitwarden.rs`: vault server is strictly a UserClient (`bw`) concern. |
| **A-5** | 1Password uses Agentic Autofill via extension | **CONFIRMED [V]** | Verified via 1Password for Agents docs: 1Password browser extension injects credentials directly; LLM stays blind. |
| **A-6** | Bitwarden extension has no remote agent-fill API | **CONFIRMED [V]** | Confirmed by open issue #167 (2026-11-30) and Bitwarden native messaging docs (biometrics IPC only). ADR-2 F1 is required for MVP. |
| **A-7** | Agent Access v0 has no write operations | **CONFIRMED [V]** | `protocol-v0.md` §5.4 lists `credential-create`/`credential-update` as unimplemented open items. |
| **A-8** | No headless approval without Bitwarden policy engine | **PARTIALLY UPDATED [V]** | `listen.rs` has an interactive in-memory `ApprovalCache` (`AutoApprove { minutes }`), but no headless/CLI/persistent mode yet (issues #147–#149, #156, #163). |
| **A-9** | Free Bitwarden accounts work with `bw` & Agent Access | **CONFIRMED [V] (incl. TOTP!)** | `bitwarden.rs` uses `bw get item` (not `bw get totp`), so Free accounts work for logins AND raw `login.totp` extraction (G-03). |
| **A-10** | Bitwarden rate limits unverified | **RESOLVED [V] (G-14)** | Bitwarden does not publish numeric ceilings; returns `HTTP 429` without rate-limit headers. Irrelevant to Grok Bot directly (A-4), but SpaceXSI must add rate limits to its relay. |

### Open Questions (`03-prd.md` §3.9)

| # | Question | Research Resolution |
|---|----------|---------------------|
| 1 | Native Bitwarden UserClient (desktop/mobile) timeline? | No shipped UI or announced date; open request #166 (2026-11-30). Plan MVP around `aac listen`. |
| 2 | Production Bitwarden relay with SLA? | None today (`wss://ap.lesspassword.dev` is dev/demo only). Plan for SpaceXSI-hosted Apache-2.0 `ap-relay`. |
| 3 | Bitwarden browser extension external fill API? | Does not exist; open request #167 (2026-11-30). Keep ADR-2 F1 with F2 slot. |
| 4 | Approval policy for unattended routines? | In-TUI time-bounded `ApprovalCache` exists in `listen.rs`, but no headless/persistent policy yet (#147–#149, #163). Routines remain attended in MVP. |
| 5 | Multiple connections per user? | Keep MVP = 1 active, schema ready for N (no external blocker). |
| 6 | Connection scope (per user vs per bot)? | SpaceXSI product decision; MVP per-user with `agent_id` in audit log remains sound. |
| 7 | Legal/DPA acceptability of transient plaintext in Fill Executor? | SpaceXSI legal decision; requires explicit privacy/DPA disclosure (G-13) and strict adherence to `INV-1..10` + `G-09`. |
| 8 | TOTP: code or `otpauth://` URI? | **Resolved [V] (G-03):** `bitwarden.rs` returns raw `login.totp` verbatim (bare Base32 secret, `otpauth://`, or `steam://`), NOT a pre-computed code. Executor must support all formats and fail closed. |

---

## 6. Additional Verified Primary Sources

| Source | URL | Verified Findings |
|--------|-----|-------------------|
| Agent Access `protocol-v0.md` | https://github.com/bitwarden/agent-access/blob/main/protocol-v0.md | Exact wire formats, `PskToken` (129 chars), `MAX_MESSAGE_AGE` (24 h), `CLOCK_SKEW_TOLERANCE` (60 s), silent drop on offline peer, multi-device fan-out, optional `credential` fields |
| Agent Access `bitwarden.rs` | https://github.com/bitwarden/agent-access/blob/main/crates/ap-cli/src/providers/bitwarden.rs | `bw get item` usage, `uris.first()` limitation, raw `login.totp` extraction, `notes: None`, `BW_SESSION` 88-char heuristic |
| Agent Access `listen.rs` | https://github.com/bitwarden/agent-access/blob/main/crates/ap-cli/src/command/listen.rs | In-memory `ApprovalCache` (`AutoApprove { minutes }`) |
| Agent Access `command/mod.rs` | https://github.com/bitwarden/agent-access/blob/main/crates/ap-cli/src/command/mod.rs | `DEFAULT_RELAY_URL = "wss://ap.lesspassword.dev"` |
| Agent Access `ap-relay/README.md` | https://github.com/bitwarden/agent-access/blob/main/crates/ap-relay/README.md | Explicit warning: *"not hardened for production"* |
| Agent Access `LICENSE.txt` | https://github.com/bitwarden/agent-access/blob/main/LICENSE.txt | Apache License 2.0 |
| Agent Access Issues & Releases | https://github.com/bitwarden/agent-access/issues | `v0.11.0` (2026-03-21); issues #147–#149, #156, #161–#167 |
| Bitwarden Integrated Authenticator | https://bitwarden.com/help/integrated-authenticator/ | Free accounts can store TOTP seeds; code generation (`bw get totp`) requires Premium |
| Bitwarden URI Match Detection | https://bitwarden.com/help/uri-match-detection/ | Base Domain (default), Host, Starts With, Regex, Exact, Never |
| Bitwarden Trademark & Brand Guidelines | https://bitwarden.com/brand/ | Open-source license ≠ trademark license; no logo without agreement; "Bitwarden" capitalization |
| 1Password for Agents | https://1password.com/blog/1password-for-ai-agents | Browser extension Agentic Autofill keeps LLM blind |

<!-- ===== docs/spec/12-requirements-resolution.md ===== -->

# 12. Requirements resolution and implementation handoff

**Source-mode decision update:** the owner selected [browser-session temporary access as primary, optional local CLI for persistent availability](architecture/browser-session-access.md). Mandatory CLI/manual-token setup and persistent cloud vault custody are not the baseline. This resolves the product journey; browser Bitwarden compatibility, two-sided principal/source/receiver proof, fresh release approval, bounded liveness and normal Grok post-login continuation remain unresolved qualification work. No implementation pause, native activation or publication gate is lifted. Session-wide standing approval was not selected.

Date: 2026-12-02. Decision status: **DRAFT v4**. Scope: extension-backed target documentation and proposed verification; core/companion implementations and their bug-hunt results are tracked in the handoff. No native receiver, production configuration, external outreach or live-vault test is claimed by this revision.

## Recommended baseline

Keep the native integration as a **first-party partner proposal**. Preserve fresh human approval, zero model exposure of passwords/TOTP/keys, and unchanged existing 1Password/Vault behavior. Use the [restricted extension receiver and opaque host controller](spec/13-extension-autofill-profile.md), provider adapter and managed relay. Prove native browser/worker and key-bootstrap capabilities before scheduling the production receiver. Raw-CDP password typing is no longer the baseline. Keep TOTP and account creation in P2, Secrets Manager in P3, and the draft 10k-connection regional capacity target. CLI-only setup is an explicit limitation, not evidence that general-consumer rollout is ready.

Stock `aac` is suitable for synthetic protocol experiments, not evidence that SEC-2 can be enforced in production. Neither a companion card nor rate limiting proves a fresh human decision. The preferred solution is a reviewed, pinned UserClient profile that enforces fresh decisions and passes cache-bypass tests. Its availability, enforceability, and trust mechanism remain unverified. If those cannot be established, leave native real-vault activation disabled and retain the existing Vault/Secure Form path. Do not silently adopt timed auto-approval as a substitute.

This revision resolves specification ambiguities where a concrete draft behavior is possible. It does **not** close the production feasibility, partner, privacy, or security evidence gates.

## Method and evidence

The requested **proactive-requirements-resolution v1.1.0** skill supplied solution-first classification, options, EARS wording, evidence tiers, scoped decisions, and verification mapping. The requested **bug-hunter** skill supplied tactics #1 (workflow trace), #11 (state machines), #16 (event ordering), #17 (effect before durability), #18/#36 (ownership/authorization), #23 (delete dependencies), #33 (contract drift), #41/#42 (races/idempotency), #52 (schema coverage), and #97 (human promises). Independent agents handled security/acceptance, contracts/lifecycle, and ADR/delivery consistency; their edits were integrated and cross-checked.

These are specification counterexamples and proposed tests, not observed runtime exploits. Findings sharing a root cause are grouped below rather than counted as separate vulnerabilities.

| Tier | Meaning in this revision |
|------|--------------------------|
| A | Direct user authorization or an explicitly approved local decision. The user authorized skill installation/use and documentation work; no production activation or new policy approval is inferred. |
| B | Inspected primary standard or provider reference implementation. A source describes behavior; it does not authorize deployment. |
| C | A concrete draft design derived from the local specification, including proposed defaults. It is not owner-approved or measured. |
| D | A capability or hypothesis awaiting an experiment, platform confirmation, or security evidence. |

Evidence checked during this pass:
- [Agent Access protocol v0 at commit `512756278c41d19314b462ca978c40d29c51bd36`](https://github.com/bitwarden/agent-access/blob/512756278c41d19314b462ca978c40d29c51bd36/protocol-v0.md): request decisions may come from a policy engine; no advertised proof of a fresh human action. Tier B.
- [`aac listen` at the same commit](https://github.com/bitwarden/agent-access/blob/512756278c41d19314b462ca978c40d29c51bd36/crates/ap-cli/src/command/listen.rs): timed approval cache permits repeated credential release without a new prompt. Tier B. This is the protocol/client evidence baseline, not a claim that the commit is the latest release.
- [EARS author guidance](https://alistairmavin.com/ears/): event, state, unwanted-behavior and ubiquitous requirement patterns. Tier B.
- Local [requirements](spec/04-requirements.md), [contracts](spec/06-tool-contracts.md), [architecture](spec/07-architecture.md), the Proposed and Accepted ADRs listed in the [ADR index](adr/README.md), and [platform analysis](analysis/grokbot-platform-integration-analysis.md), including its locally supplied PDF. These establish the draft's promises and constraints, not proof of actual Grok Bot runtime capabilities. Tier C; deployment capabilities remain tier D until validated.

## Resolution ledger

Statuses describe the specification: **RESOLVED** = a concrete consistent draft response is selected; **PROVISIONAL** = an adjustable proposal needs validation; **APPROVAL_REQUIRED** = a consequential activation commitment remains with its owner; **BLOCKED_SCOPE_ONLY** = only dependent activation is blocked. None means implemented or passing runtime tests.

| ID / root cause | Concrete failure case | Recommended draft resolution and evidence | Status / verification |
|-----------------|-----------------------|-------------------------------------------|-----------------------|
| RES-01 Approval promise exceeds protocol evidence | The user approves once with a timed cache; a second request releases credentials with no new human action. | Preserve SEC-2; reject unsupported profiles with `APPROVAL_POLICY_UNVERIFIED`, keep real-vault activation disabled, and require a validated enforcement mechanism. B for cache behavior; D for a compliant production profile. | **BLOCKED_SCOPE_ONLY** for real-vault native activation. SEC-2; AC-15.7; T-SEC-17. |
| RES-02 Ownership recorded but not enforced | A caller supplies another user's, conversation's, or agent's grant ID. | Bind runtime-authenticated owner/conversation/agent/browser context; authorize before lookup disclosure, fill, repick, cancel and connection selection; conceal inaccessible grants. C. | **RESOLVED** as draft. SEC-16; AC-15.4; T-SEC-14. |
| RES-03 No exclusive fill operation | Two fills pass the grant check, or navigation changes focus between check and input. | Serialize by grant and browser target; bind the document/frame, revalidate before input/submit, fence stale operations, and never retry an uncertain submission automatically. C. | **RESOLVED** as draft. SEC-17/19; AC-5.9..5.11; T-FIL-09..11. Real-browser enforcement is Gate B. |
| RES-04 Secret lifetime stops at receiver boundary | `submit:false` or an exception leaves values in the DOM after the fill-window flag clears. | Install masking before input; retain screenshot/DOM/accessibility redaction while values remain; clear inserted values before returning control, or quarantine the affected document. Require safe password fields and submission destinations. C. | **RESOLVED** as draft. SEC-6/8/18; AC-15.5..15.6; T-SEC-10/15/16. |
| RES-05 Schema cannot express connection lifecycle | Pairing has no Noise state yet; disconnect must remove keys while grants remain retained. | Separate pending connection metadata from removable encrypted key material, preserve only metadata references for the stated retention windows, and distinguish live-store erasure from recoverable backups. C; backup/recovery feasibility D. | **RESOLVED** for draft schema; **APPROVAL_REQUIRED** for recovery/erasure promises under Gate C. Section 7.2; T-DAT-01..03 in section 9. |
| RES-06 Batch/event timing hides expired grants | One grant expires at 300 s while another waits up to 600 s; a delayed event advertises a usable grant. | Notify on each change; durably record event ID/revision with state, reject stale revisions, emit expiry/revocation updates, and reconcile lost receiver/controller state after restart without reissuing requests. C. | **RESOLVED** as draft. FR-7/25/26; AC-4.7..4.8/6.4; T-APR-07/08 and T-EXP-04. |
| RES-07 Scrubbing violates plaintext boundary | The backend needs a credential dictionary to compare against values it must never receive. | Compare current credential values only inside the restricted receiver; use schema allow-lists and fixed error text in the backend. Do not export comparison dictionaries. C. | **RESOLVED** as draft. SEC-12; AC-15.8; T-SEC-18. |
| RES-08 Fake tests hide genuine client limitations | A fake emits `locked`/`ambiguous`, while the selected stock client returns `not_found`. | Separate adapter mappings from pinned real-client expected degradation; retain the multi-URI restriction and avoid claiming unsupported unlock prompts. B from prior source research, C for test separation. | **RESOLVED** as draft; compatibility experiments not run. NFR-10; AC-3.5/4.6; section 9.4 real-client evidence. |
| RES-09 Relay proposal lacks a wire contract | A custom relay is assumed to advertise presence, but no negotiation/correlation contract exists. | Specify the minimal authenticated controller-only managed profile in section 7.8, authenticated/correlated presence and bounded freshness; external stock relays retain null presence and timeout fallback. All new frames are local proposals, never upstream capabilities. C/D. | **PROVISIONAL** until stock-client interoperability, multi-instance routing and presence tests pass. Gate B; section 7.8. |
| RES-10 Operational controls lack values and write paths | Denial protection uses an undefined `N`; owner preference cannot be set. | Owner-only Settings chooses one preferred provider. Proposed denial default: five distinct denials in a sliding 600 s window cause a 600 s pause, with expiry/owner-resume rules and deduplicated counting. These numbers are tier C test defaults, not established industry policy. | **PROVISIONAL** for denial policy; security owner accepts or replaces it before activation. FR-6/27; SEC-11; AC-13.3..13.4/15.9; T-SEC-13/19. |
| RES-11 P2 creation contract disagrees with fill lifecycle | Creation reports `created` while fill requires `granted`; regeneration follows a submission whose outcome is unknown. | Keep outcome separate from grant state, align `password_rules`, use owner-bound `username_ref` instead of plaintext tool input, and refuse regeneration after any submission attempt. P2 create/update protocol and secure reference ingress require validation. C/D. | **BLOCKED_SCOPE_ONLY** for P2 save/regeneration until D-3 and its versioned contract are approved. AC-8.1..8.5; sections 6.6/7.3.5. |
| RES-12 Interim rule contradicts isolation | A short-lived `BW_SESSION` still becomes readable on the shared agent box. | Remove that exception; keep `bw` unauthenticated there and use existing Vault/Secure Form or sample-only local labs. C, preserving the existing hard boundary. | **RESOLVED** as draft. Section 10.1 and Proposed ADR-006 agree. |
| RES-13 No authority or executable delivery baseline | A brainstorming recommendation silently changes phase/scale, or a public plugin is mistaken for a native provider. | Publish authority, retain current draft scope, distinguish Accepted foundation ADRs from Proposed native decisions, and require first-party platform commitments. Optional public companion work remains non-secret and independently scoped. C/D. | **RESOLVED** for document authority; **APPROVAL_REQUIRED** for platform commitment under Gate A. README; PRD 3.10; section 12. |

Additional contradictions caught by the delegated hunt: AC-2.4 referenced a nonexistent `offer` output and disagreed with the connect route; SEC-6 contradicted the documented same-origin iframe support; P2 test gating incorrectly tied TOTP and multiple connections to credential-write support. Those definitions are aligned without changing their phase. The broken ADR relative links are repaired. Historical chapter 11 is explicitly marked historical so its quoted old defects are not mistaken for current contracts.

## Options and cheap correction points

| Axis | Ranked choices | Recommended / correction mechanism |
|------|----------------|------------------------------------|
| Fresh approval | (1) Validated enforcing client/profile, (2) remain sample-only and use existing fallback, (3) accept timed approval policy. | Investigate 1; retain 2 until proven. Reject 3 because it violates SEC-2; it would require an explicit change to the hard requirement. No fabricated middle approval guarantee. |
| Relay | (1) Harden upstream relay with the proposed executor-only presence profile, (2) hardened stock relay with null presence and timeout semantics, (3) wait for a provider-managed service. | 1 preserves the existing draft baseline. 2 is a documented degraded mode, not a production-readiness claim. Adapter and per-connection relay URL are existing correction points; avoid a new credential protocol. |
| Scale/TOTP scope | (1) Retain current 10k/P2 baseline, (2) approve a smaller technical beta and/or promote TOTP, (3) broaden public consumer scope. | Retain 1 for this revision. Owner can select 2 by updating requirements and verification together. Do not infer measured capacity or schedule from the brainstorming estimates. |
| Operational policy | Deploy-time denial thresholds vs. new live policy-management service. | Use the small proposed deploy-time defaults and existing owner Settings resume path. A larger policy engine is unnecessary. |

The selected behaviors are written as EARS requirements in sections 3.10 and 4, with state/operation definitions in sections 6 and 7. Acceptance scenarios in section 5 and planned tests in section 9 are their verification contract. Grammar does not convert an unapproved proposal into approved policy.

## Essential decision bundles

These are prepared owner decisions, not a request to pause documentation or require permission for independent mock/test work. No live action is authorized by this ledger.

| Gate | Owner / trigger | Recommended decision and required evidence | Only blocked activity |
|------|-----------------|--------------------------------------------|-----------------------|
| **A — Platform and product baseline** | Grok Bot platform engineering/product owner; before relying on privileged browser hooks or committing an implementation schedule. | Confirm first-party ownership and supported browser/executor/broker/secure-ingress APIs. Accept the retained phase/scale baseline or explicitly revise it. Public companion scope must remain independent and non-secret. | Unsupported native platform integration and release commitments. Local specification, protocol mocks and lab design can continue. |
| **B — Security and interoperability** | Security lead and relay/browser engineering owners; before any real-vault native activation. | Supply evidence of enforced fresh human decisions, managed receiver artifact/channel and browser isolation, atomic/fenced extension fill, residual DOM redaction, stock-client compatibility and relay interoperability. Accept or replace the provisional denial defaults. If fresh approval cannot be established, keep the feature disabled rather than waive SEC-2 implicitly. | Real-vault native activation and claims that SEC-1/SEC-2 are met. Fake/sample-only tests continue. |
| **C — Data handling, privacy and recovery** | Data/platform operations and privacy/legal owners; before storing real pairing/session material or making public disclosure commitments. | Confirm residency, DPA/disclosure, storage/backup retention and restore procedures. Preserve the existing 5 s live revocation/key removal goal; do not describe deleting an online encrypted row as destruction of all backup copies. Validate P2 create/update and secure username-reference handling separately before enabling it. | Production storage/activation, unsupported erasure claims, and P2 account writes. Metadata/schema fixtures and recovery simulations continue. |

No new policy or legal conclusion has been approved. A gate closes only with recorded owner acceptance plus the referenced technical evidence. Existing historical claims marked [V] are not blanket validation of the v4 target.

## Execution and verification handoff

1. Review the v4 extension target and record any changes to Gates A–C; keep the feature flag off. Lock the owner/conversation/browser context and shared error/state contracts first.
2. Implement schemas, lifecycle transitions, authorization, event delivery/reconciliation and settings against fake/sample fixtures. Run cross-user denial, crash-between-steps, delayed/reordered notification and exclusive-fill tests.
3. Prove the browser broker on the real platform using sample credentials: isolation, document/focus races, permanent redaction, safe field/destination selection, uncertain submission, and cleanup quarantine. Test the returned failure paths, not just the forward journey.
4. Verify the pinned UserClient's actual behavior and the proposed relay profile. Synthetic `approved:true` is not approval evidence. A profile change, SDK upgrade, or relay extension change triggers revalidation.
5. Test pairing/key deletion and restoration with the operational backup model; reconcile orphaned grants and stale sessions. Record exactly what survives, what is disabled after restore, and what requires re-pairing.
6. Only after owner sign-off and the runtime security/test gates pass, use the staged rollout in section 9.9. Rollback uses the existing kill switch, blocks requests and zeroizes live grants; it does not undo credentials already submitted to websites or erase retained backups.

**Validation performed on this revision:** skill files compared with their supplied archives; local document links, draft requirement/acceptance identifiers, JSON parsing, schema-reference structure, and generated single-file consistency checked during integration. Full JSON Schema conformance validation was not run because no JSON Schema validator is installed. These are document checks only. The runtime T-* scenarios remain planned; no deployment, isolation, memory-erasure, load, or live-vault test result is claimed.


## v4 extension-backed resolution and execution order

The user requested the reference flow; the proposed detailed profile is [chapter 13](spec/13-extension-autofill-profile.md), supported by [static extension and Bell analysis](analysis/extension-autofill-reference-analysis.md). Accepted foundation ADRs remain unchanged; Proposed ADR-016 records the narrow supersession needed for secret placement and fill mechanics.

| Item | Resolution | Status and verification |
| --- | --- | --- |
| RES-14 Credential/fill boundary | Receiver owns Agent Access decrypt, transient item memory and actual input/cleanup. Host controller API carries only opaque operations/grants/receipts. No automatic host-plaintext or raw-CDP fallback. | Requested direction; detailed implementation proposed. EXT-01..18 and AC-18.1..12. |
| RES-15 Unsupported platform/stock extension | Add a bounded PR-08a capability proof for managed extension loading/coexistence, private worker control, web-compatible protocol, lifecycle and authenticated key bootstrap. Build sample receiver contracts without waiting indefinitely for upstream #167. | BLOCKED_SCOPE_ONLY for real-vault use; unavailable capability returns `FEATURE_UNAVAILABLE`. Gate A plus relevant B/C evidence. |
| RES-16 Reference overclaim | 1Password's bundle and Bell establish an operation pattern; Bell's hosted personal path is disabled, cryptographic/server internals were not executed, and UI suppression does not prove observation isolation. | RESOLVED as evidence classification; current behavior is not a production attestation. |

Execution order: preserve completed/open core PRs; qualify profile and align public schema/validator drift additively; implement receiver transport/key lifecycle and opaque controller adapter; implement extension fill plus broker exclusion; add opted-in discovery; run real receiver/canary/restart/revocation suites; prepare artifacts/runbooks with native activation still off until Gates A–C close. TOTP and password creation remain P2, and the 10k scale target remains unmeasured rather than silently reduced.

<!-- ===== docs/spec/13-extension-autofill-profile.md ===== -->

# 13. Extension-backed approved-item autofill

**Owner-side source update:** [the primary access journey](architecture/browser-session-access.md) uses an open owner webpage by default and a local CLI only for optional persistent availability. That source encrypts one freshly approved item to the restricted receiver described here. The page/CLI source and the destination receiver are different trust domains; page ownership does not confer native Grok browser access. Existing fixture evidence does not qualify the new source profile.

**Revision:** DRAFT v4, 2026-12-02. **Direction:** requested by the user; implementation contracts and activation evidence remain proposed. This profile replaces the v3 raw-CDP password-typing baseline. The [new architecture decision](adr/0016-extension-backed-approved-item-autofill.md) records the affected decisions and alternatives. The bounded functional local implementation is described in 13.7; production platform and fill capabilities remain gated.

## 13.1 Verified reference and limits

The reference control flow is **ready → restricted Agentic Mode → request → human approval → status → opaque grant → extension fill → bounded outcome → independent website verification**. It is not a request for plaintext followed by model-driven typing.

| Evidence | What was actually checked | What it does not establish |
| --- | --- | --- |
| 1Password Nightly `8.12.50.10`, Chrome extension `gejiddohjgogedgjnonbofjigllpkmbf`; CRX SHA-256 `7849f22bcbebfed37d9693d6f9e162ec2b0f54dead451c2971022a0ac5047c44` | Static, bounded inspection of manifest and bundled JavaScript; no installation, execution, account or vault. Request/status/fill exports and transient per-tab fill records were found. | CRX signature verification, remote feature entitlement, server/Wasm internals, live revocation, complete heap erasure or cleanup on every success path. |
| [Published extension API](https://www.1password.dev/agentic-autofill/partners/extension-api) | Partner-preview API initializes, enables restricted mode, creates/checks requests, and fills an opaque granted reference into a numeric Chrome tab ID. | A supported Bitwarden API or permission to register a native provider in Grok Bot. |
| [Bell extension bridge](https://github.com/browserbase/bell-stack/blob/b68d31789a8e2277ca23723df7dbe914a7063ec9/server/onepassword/extension.ts), [login lifecycle](https://github.com/browserbase/bell-stack/blob/b68d31789a8e2277ca23723df7dbe914a7063ec9/server/onepassword/login.ts), [status](https://github.com/browserbase/bell-stack/blob/b68d31789a8e2277ca23723df7dbe914a7063ec9/docs/onepassword.md) | MIT source inspected at `b68d31789a8e2277ca23723df7dbe914a7063ec9`: authenticated ownership, request/entry correlation, encrypted opaque references, durable fill intent, guarded browser operations and separate destination checking. | Its personal integration is explicitly disabled pending hosted extension coexistence and live verification. Synthetic tests are not proof of a functioning hosted production integration. |

The inspection report gives [binary-member hashes and byte anchors](analysis/extension-autofill-reference-analysis.md). The supplied Grok Bot PDF is a research reference, not a platform-issued contract. Its distinction between public MCP distribution and native provider access remains important. Public 1Password partner documentation exists; this does not establish public Grok Bot native-provider registration.

## 13.2 Components and secret ownership

**Target profile:** a restricted **Extension Credential Receiver** is the Agent Access `RemoteClient` and the only Agent Access release recipient/decryptor outside the Vault Owner's trusted UserClient; filling necessarily places values in the destination page/site. A host-side **Fill Controller**, retaining the `packages/fill-executor` package name, orchestrates requests and browser isolation using opaque identifiers and receipts. Cloudflare hosts the blind relay, metadata, notifications and non-secret companion. The hosted browser and extension are still Grok Bot infrastructure; do not claim credentials never enter that infrastructure.

| Component | Owns | Must not receive or expose |
| --- | --- | --- |
| Bitwarden UserClient on the owner's device | Vault unlock, item selection, fresh human decision and approved-item release | Agent-side auto-approval or an instruction to export the vault |
| Extension Credential Receiver in the managed browser | Pinned Agent Access transport, transient approved-item memory, exact tab/document/frame binding, form input and cleanup | Full-vault login/session, master password, standing approval, model-visible credentials, persisted credential payloads |
| Host-side Fill Controller and Browser Broker | Authenticated owner/session context, opaque grants, operation intent/receipt, observation exclusion, controller/extension channel and session generation | Credential response plaintext, password typing arguments, arbitrary model-accessible CDP or extension commands |
| Cloudflare relay/D1/KV/MCP | Ciphertext routing, encrypted connection-key envelopes where configured, metadata state/outbox and guidance | Decrypted approved items or an authority to unwrap keys solely because a mutable D1 row says access is granted |

```mermaid
sequenceDiagram
  participant A as Agent / model
  participant C as Host Fill Controller + Broker
  participant E as Restricted extension receiver
  participant R as Cloudflare blind relay
  participant U as Owner's Bitwarden UserClient
  A->>C: RequestBitwardenLogins (site, reason)
  C->>E: Authenticated request with trusted owner/browser context
  E->>R: Encrypted Agent Access request
  R->>U: Opaque ciphertext
  U->>U: Fresh human approval for this release
  U->>R: Approved item encrypted for receiver
  R->>E: Ciphertext, receiver decrypts into transient memory
  E-->>C: Correlated opaque grant + absolute expiry
  C-->>A: Pending/granted metadata only
  A->>C: FillCredential (opaque entry_id)
  C->>C: Commit fill intent, exclude model observations
  C->>E: Fill bound operation, tab/document/origin
  E->>E: Validate, fill, submit/clean and enforce original multi-step TTL
  E-->>C: Bounded outcome and cleanup receipt
  C->>C: Verify receipt, safely resume inspection or quarantine
  C-->>A: submitted / stable error, never credential values
  A->>C: Separate site-specific sign-in verification
```

The diagram is a target, not a claim that the current Bitwarden extension implements it. A stock unlocked password-manager extension is not this restricted approved-item receiver. A project-owned managed MV3 receiver can be built against the pinned open protocol for sample-data development; supported native extension loading, private control and fresh approval enforcement must be demonstrated before real-vault use. No proprietary 1Password code is copied or bundled.

## 13.3 Internal adapter and capability proof

The following are **project-owned internal operations**, not advertised Bitwarden server endpoints: `getCapabilities`, `beginRequest`, `getRequestStatus`, `fillGrantedLogin`, `revokeSession`. Existing model-facing tools and `bwc_`/`bwr_`/`bwg_` handles remain unchanged. The controller must not accept an extension's identity, owner or browser ID from model arguments.

Before a receiver is usable, a capability probe must identify the reviewed artifact/build, compatible protocol/bridge versions, initialized state, restricted-mode enforcement, trusted browser/session identity and fresh-approval profile. A manifest name or extension ID alone is not attestation. The platform owner must approve the install/update mechanism and controlled channel; development unpacked extensions do not constitute production artifact integrity.

Use two authorization levels. The authoritative Agent Access transport/key session and epoch belong to the authenticated **user + connection**; there is one transport/key state and one relay WebSocket per connection. Within that epoch, each request/grant belongs to a separately authenticated, isolated **receiver operation subcontext**, bound to its full user/conversation/agent/browser tuple. The trusted runtime creates the subcontext identifier; model arguments cannot create or select one. A connection is not pinned to its first conversation, agent or browser, and opening another subcontext neither copies Noise state nor transfers ownership away from existing work. Pin each fill to its subcontext, a real Chrome tab ID, document generation, frame and exact HTTPS origin. A CDP target ID is not a Chrome tab ID. The controller may use its private CDP transport to reach the extension worker and trusted browser metadata, but never to send credential values or implement raw password typing. Page scripts, arbitrary extension messages, agent Shell and generic browser tools cannot invoke this channel.

Concurrent agents sharing the user's single MVP connection must retain independent grants, raw item mappings, deadlines, operation receipts and observation fences. Cancelling or restarting one operation subcontext invalidates only its work; whole-connection disconnect/revoke or authoritative transport-epoch loss fences all its subcontexts. This requires actual managed-browser/runtime support for multiplexing isolated subcontexts inside the reviewed receiver trust boundary, including private channels and tab/observation isolation across browsers. It is an unproven capability gate: if unavailable, the profile returns `FEATURE_UNAVAILABLE`, not a silently serialized/per-bot-connection MVP, duplicated transport/key state, or an implicit handoff that destroys another agent's grants.

Production key bootstrap and persistence are a **separate capability gate**: review external KMS identity, secure PSK ingress, endpoint pinning, owner/context-bound key envelopes and how keys reach only the managed receiver. A public Worker or mutable database authorization is not sufficient. `SecretBytes` remains useful for existing key code and fixtures, but a browser bundle must not assume Bun or Node globals. The first implementation slice must establish web-compatible shared-codec imports, MV3 lifetime behavior and real relay interoperability; do not claim existing Bun tests prove browser execution.

For new credential requests and live fill dispatches, if the stock client cannot demonstrate a fresh human decision, return `APPROVAL_POLICY_UNVERIFIED`; if the managed receiver/capability profile is unavailable, return `FEATURE_UNAVAILABLE`. Owner-authorized durable `SUBMISSION_UNKNOWN` replay remains a metadata-only lookup and returns that uncertainty with `ask_user` before these capability/epoch checks (6.5). Keep native activation off. There is no automatic fallback to raw CDP typing, CLI stdout credentials, full-vault extension login or model-visible secret tools. Existing Secure Form and built-in Vault fallbacks remain separate, platform-owned paths.

## 13.4 Requirements and acceptance mapping

All statements below are **proposed v4 requirements**. They preserve the existing no-secret, fresh-approval, owner, TTL and no-uncertain-resubmit requirements; the user requested the architecture direction, not production activation.

| ID | EARS requirement | Verification |
| --- | --- | --- |
| EXT-01 | While the managed receiver is unavailable, uninitialized or incompatible, the Fill Controller SHALL reject new credential requests and live fill dispatches without initiating credential release or input. Owner-authorized reads of a durable `SUBMISSION_UNKNOWN` result SHALL return that uncertainty with `ask_user` before these capability checks. | AC-18.1, AC-5.12; missing/wrong-build/failed-init fixtures, durable uncertainty replay and real managed-browser smoke |
| EXT-02 | When a connection is established, the Fill Controller SHALL bind its authoritative receiver transport/key epoch to the authenticated user and connection. Before permitting a request, it SHALL authorize a separate isolated receiver subcontext bound to the full user/conversation/agent/browser tuple without duplicating transport/key state or invalidating another subcontext. | AC-18.2; concurrent agents, forged subcontexts, substituted extension and browser restart |
| EXT-03 | When a UserClient releases an approved item, the Extension Credential Receiver SHALL decrypt the item within its restricted runtime without returning plaintext to the host controller, backend or model. | AC-18.3; end-to-end canary tracing at every boundary |
| EXT-04 | If fresh human approval for the correlated request cannot be enforced and validated, then the native profile SHALL reject release with `APPROVAL_POLICY_UNVERIFIED`. | AC-18.4; cache/policy/replayed/wrong-request approval negatives |
| EXT-05 | When a decision arrives, the Fill Controller SHALL apply only the decision matching the current owner tuple, receiver subcontext, request, entry, authoritative transport epoch and revision. | AC-18.5; reordered, duplicate and foreign decisions |
| EXT-06 | When a request reaches a final state, the Fill Controller SHALL stop automatic status checks and credential requests for that request. | AC-18.5; final-state polling and denial retry |
| EXT-07 | Before authorizing secret input, the Browser Broker SHALL establish exclusive control and suppress model-visible screenshots, DOM, accessibility and event observations of the affected operation. | AC-18.6; concurrent screenshots, CDP attach, listeners, Shell/profile access |
| EXT-08 | Before each input and submit, the Extension Credential Receiver SHALL revalidate the grant, original absolute expiry, session epoch, target document/frame, exact origin and permitted form destination. | AC-18.7; navigation/focus/revoke/expiry races and unsafe fields/forms |
| EXT-09 | When a fill starts, the Fill Controller SHALL durably record its unique operation intent before dispatching it to the receiver. | AC-18.8; crash before/after dispatch |
| EXT-10 | When an operation is replayed, the Extension Credential Receiver SHALL return the recorded bounded outcome or an unavailable outcome without repeating input or submission. | AC-18.8; duplicate delivery and lost response |
| EXT-11 | If submission may have occurred but its result is unknown, then the Fill Controller SHALL consume the grant and return `SUBMISSION_UNKNOWN` without automatic retry. | AC-18.8; lost acknowledgment and restart |
| EXT-12 | While inserted credential values remain or cleanup is unconfirmed, the Browser Broker SHALL withhold inspection of the affected document. | AC-18.9; submit false, SPA failure, hidden residual fields, cleanup failure |
| EXT-13 | If receiver teardown prevents cleanup verification, then the Browser Broker SHALL quarantine or discard that browser context before returning control to the agent. | AC-18.9; worker loss and tab/connection close |
| EXT-14 | When a workflow completes, expires, is cancelled or is revoked, the Extension Credential Receiver SHALL discard its transient item and invalidate its grant references. | AC-18.10; TTL, disconnect and conversation-end |
| EXT-15 | If the authoritative receiver transport or connection controller restarts, then the native profile SHALL fence the old transport epoch and all its subcontexts, grants and pending request IDs without restoring credential payloads from storage. If only one operation subcontext/browser restarts, then it SHALL fence only that subcontext and its grants without handing off transport ownership or invalidating another live subcontext. | AC-18.10; MV3 worker/subcontext restart, concurrent agents, D1 rollback and external revocation unknown |
| EXT-16 | When a fill receipt reports submission, the Tool Service SHALL report only the allow-listed fill outcome and SHALL leave website authentication verification as a separate task. | AC-18.11; rejected login and same-URL SPA success |
| EXT-17 | Where metadata discovery is enabled, the Extension Credential Receiver SHALL retain raw item mappings and return only the existing opted-in bounded discovery projection. | AC-18.12; existing discovery opt-in, limits and ownership cases |
| EXT-18 | When a disconnect begins, the Provider service SHALL fence new work before attempting remote cleanup and SHALL retain only the minimal encrypted recovery material needed to finish revocation. | AC-18.10; remote outage, uncertain acknowledgment and restore |

The existing 300 s default / 900 s maximum credential lifetime, 180 s approval timeout, five-logins batch bound, 10k regional connection target and phase placement remain unchanged. Measurements must include extension startup and managed-browser concurrency. These are targets, not observed performance.

**Multi-step clarification:** one fresh approval releases one item for one origin-bound login workflow. A clean, acknowledged username stage may privately retain that already released item for the next password stage under its original absolute TTL; it never creates standing permission to fetch it again. Each distinct input operation is single-dispatch and chained to its recorded predecessor. Canonical public `mode:"login"` performs stage selection internally, without a public `complete` flag. Each new credential release requires a fresh approval. TOTP and password creation remain P2; neither is silently removed nor imported as a 30-day approval cache.

## 13.5 Delivery and activation evidence

The [revised PR train](plan/pr-train-roadmap.md) puts a bounded capability/protocol proof before implementing the receiver and extension fill. Keep completed/open core PRs; their primitives remain useful. Build sample fixtures and contract tests now. A supported upstream API and a reviewed project-owned receiver are alternatives; lack of an upstream delivery date must not cause undocumented fallback or prevent sample-only development.

Gate A needs real hosted-browser installation, coexistence with required agent extensions, private worker control, update/restart behavior and platform-owned integration access. Gate B needs fresh approval enforcement, artifact/channel identity, canary and race/observation tests. Gate C needs external key authority, revocation/recovery, region and privacy/retention evidence. None is closed by binary inspection, Bell's tests, an extension upload ID, a local synthetic extension or the current MCP companion.


## 13.6 PR-08a capability evidence and unavailable production surfaces

The [local MV3 proof](../packages/browser-receiver/README.md) initially supplied a browser-safe shared-codec subpath and synthetic-only receiver; 13.7 adds the functional local sealed profile. Its private operations are proof-scoped implementations of request/status/revoke, not stock Bitwarden extension APIs or model-facing schema additions. One user/connection owns the transport epoch; per-request conversation/agent/browser contexts are independent. Terminal receipt history is bounded and reclaimed without consuming live grants; unknown or evicted handles expose no metadata.

| Capability | Local proof evidence | Still unavailable / required |
| --- | --- | --- |
| Browser runtime | Real Chromium service worker runs pinned Noise/CBOR without Bun, Buffer or process. | Managed Grok Bot runtime/install/update/coexistence and complete browser engine compatibility. |
| Opaque request/status | Real relay Worker/DO plus synthetic UserClient exchange encrypted sample items; controller receives handles/state/expiry only. | Fresh human approval in a real UserClient and production-qualified provider orchestration. Local policy/revision/outbox integration is implemented in 13.7. |
| Ownership and lifetime | User/connection transport, independent conversation/agent/browser grants, absolute TTL, replay/late-response and stale-epoch guards. | Production-qualified lease/partition authority; local independent lease/recovery/metadata evidence is in 13.7. |
| Worker replacement | Actual ServiceWorker stop/start invalidates old handles/epoch, followed by a fresh encrypted request. | Natural idle suspension, managed update/recovery and deployed runtime assurance. |
| Tab identity | Owned extension page's numeric Chrome tab ID is observed through Chrome APIs and differs from its CDP target ID. | Real form document/frame binding and browser observation exclusion. |
| Key/bootstrap profile | Published synthetic keys are created inside receiver/fake UserClient, never accepted as controller command arguments. Production profile always refused. | Production authority authentication, secure real PSK ingress and receiver attestation. Local random recipient-sealed custody is in 13.7; public fixtures are not secrets or authority. |
| Channel/artifact | Local build receipt and private inherited DevTools pipe with a fixed JSON command facade. | Signed/managed artifact attestation and host/agent namespace isolation. Trusted host DevTools power remains; this is not cryptographic confidentiality from that host. |
| Fill and discovery | Both explicitly unavailable. | PR-09 input/cleanup/observation proof and PR-10 opted-in discovery, planned inside RC1 but currently unimplemented. Password creation/TOTP retain their existing P2 scope. |

No existing activation gate is closed solely by this proof. Real credentials cannot be supplied through the proof command contract, and no raw host typing/full-vault fallback is enabled. PR-08 adds the local sealed-authority qualification below, followed by observation-safe input in PR-09; [ADR-017](adr/0017-local-mv3-receiver-capability-proof.md) records the bounded choice.

## 13.7 Functional local sealed profile

The current `local-sealed-v1` implementation extends the older synthetic proof with independently held randomized keys, a real standalone controller, independent authority process and separately supervised Browser Host. This is a bounded implementation of the requested target, not a production replacement for unresolved platform identity, fresh approval, real key ingress or input isolation. The legacy `FillBackend.fill(request, credential: SecretBytes)` interface and stub-only tests have been removed from the package exports.

The trusted Browser Host verifies worker hash and restricted manifest before loading Chromium; only management obtains the receiver public enrollment offer. Independent authority management binds that offer to owner/connection, artifact, controller and pairing reference. Root public configuration is built into the receiver; ordinary commands cannot enroll, replace roots, evaluate code or obtain raw CDP. Its private recipient key is nonexportable. RFC 9180 P-256/HKDF-SHA256/AES256GCM seals bootstrap/checkpoint material; Ed25519 signatures authenticate bound metadata. The independent local ledger/root file is separate from application SQLite and does not claim protection against the same UID/root or its own administrator.

| Local operation/boundary | Implemented contract |
| --- | --- |
| Management only | Provision random sample pairing material; obtain/enroll public offer; configure independently pinned roots/artifact; open contexts; authorize a single denied-origin retry; resume a pause. No such controller ordinary operation exists. |
| `beginBootstrap` | Exact signed recipient capsule plus live lease. Capsule is one-use, at most 30 s; wrong owner/epoch/nonce/recipient/generation/purpose/version fails closed. |
| Checkpoint / readiness | Receiver encrypts Noise state directly to authority and signs it. Independent atomic checkpoint consumes the offer and clears PSK/cached capsule. Readiness requires the signed acknowledgment; lost replies retry that checkpoint, not key release. |
| Live-use lease | At most 5 s; provisional renewal every 2 s. Durable increasing sequence, receiver monotonic expiry, no revival after expiry. Authority outage or controller crash fences the receiver without waiting for application metadata. |
| `beginRequest` | Strict owner/context and shared HTTPS origin policy. Controller reserves the actual wire ID before send. Private `host_intent_id` derives an epoch/full-context-bound UUIDv8; the caller cannot supply a wire ID. Released payload includes `type: credential_request`, millisecond timestamp and request/query fields; PSK pairing uses the pinned lowercase 16-hex SHA-256 selector. |
| Status / terminal state | Receiver returns opaque handle, state, fixed error and original absolute expiry. GRANTED projection additionally requires the trusted tracked approval, original deadline and entry/request/connection/origin binding after the final awaited receipt/database read; mutable rows cannot create or extend it, and elapsed time is checked again before projection. Grants stay transient. At most 20 receipts are retained; eviction returns `GRANT_GONE`. Separate seen entry/intent sets persist for the epoch with a provisional 4,096-attempt ceiling; exhaustion refuses work rather than rebinding IDs. |
| Recovery | New independent recipient enrollment after the old lease expires; restore only the authority-committed encrypted Noise state/identity into a fresh epoch. Old grants are gone; delayed old ciphertext cannot grant the new context. Application `receiver_session` metadata is diagnostic and independently checked, never an unwrap authorization. |
| Context cancellation | Invalidate the context and commit its grant fences before remote teardown; preserve possible submission as consumed uncertainty. Confirmed teardown affects only that context. If local CAS or receiver acknowledgment fails, report cleanup uncertainty and fence the whole local connection/stop lease renewal rather than retain potentially live cancelled work. This fault response does not claim per-context production quarantine or PR-09 cleanup proof. |
| Disconnect | Fence new work and commit local revocation before remote cleanup. Retain only authority-held encrypted cleanup evidence inaccessible to live issuance/recovery. Unproven cleanup remains pending; no deletion success is inferred. |
| Private IPC | Authenticated bounded Unix commands and process-instance binding; management uses separate inherited pipes. Actual Unix peer credentials, production mTLS, same-UID isolation and Grok Bot attestation remain unavailable. |
| Fill / production | Fill remains unavailable until PR-09; every production profile remains refused. There is no automatic synthetic/bootstrap/host-plaintext fallback. |

Default grant/approval deadlines remain 300 s / 180 s; local commands expose no TTL override. The provisional existing admission policy reserves at most three pending requests and twenty attempts/hour before dispatch. Fifth distinct explicit denial within 600 s pauses 600 s; timeout/locked/not-found/unknown diagnostics are not denials. Resuming clears the denial window with an audit event but does not authorize denied-origin retries. Trusted management authorizes one retry for 30 s, separate from a fresh UserClient decision. These resource defaults are candidates, not industry facts or measured capacity.

The [implementation decision](adr/0020-independent-receiver-enrollment-and-live-leases.md) records transcript bindings, alternatives and exact compatibility limits. [US-20](spec/05-user-stories-acceptance.md#us-20-functional-local-receiver-enrollment-and-opaque-controller-m) and [the executable test plan](spec/09-test-plan.md#911-pr-08-local-sealed-native-qualification) distinguish actual multiprocess/browser outcomes from deterministic boundary tests. Natural MV3 suspension, real UserClient/vault approval, real hosted-browser installation/coexistence and production authority authentication remain unproven. The original non-fill artifact is unchanged in capability; a selected-origin fill artifact is described below.

## 13.8 Local fill operation profile

Status: **local implementation under combined qualification and independent review**. The first compiled HTTPS journey covers native POST, same-origin AJAX, delayed SPA forms, username/password continuation and `submit:false`; this does not close hosted activation gates. The [proposed fill decision](adr/0023-local-receiver-fill-and-independent-effect-witness.md) records the compatibility tradeoffs. Existing bootstrap/presence bindings and canonical public schemas are unchanged.

The ordinary controller fill envelope is `{operation:"fill",context_ref,input:{entry_id,site,mode?,submit?}}`. It uses the canonical validator, including required `site`, `login`/`true` defaults and no unknown fields. Only local `login` is supported; schema-recognized P2 modes remain unavailable. Successful public output is exactly `{ok:true,submitted,fields_filled}`. The earlier public stage/completion proposal is superseded by this clarification, not silently added to the schema.

### Private signed metadata

| Record | Bound metadata | Verification responsibility |
| --- | --- | --- |
| Prepared fill | Version/purpose, unique operation and predecessor; full authenticated context/receiver epoch; grant/wire request; original absolute expiry; actual Chrome tab/frame/document and exact HTTPS origin; submit, private stage and field mask | Receiver checks its live item and target before signing; authority verifies its enrolled signer; controller/Broker compare expected bindings. |
| Fill permit | Version/purpose, authority/enrollment/generation, operation/intent digest, issued/expiry milliseconds | Independent authority commits its witness first; receiver verifies the pinned authority, exact intent, current lease and deadline. At most five seconds, never beyond lease or original grant. |
| Fill receipt | Version/purpose, operation/digest, known-no-input versus possible/known input, field mask, submission, DOM cleanup, continuation and fixed error code | Receiver signs its bounded outcome; authority verifies signer and stored intent before recording; application receipt/outbox updates use owner-scoped CAS. No arbitrary message or page text. |

Common parse helpers validate shape only; calling them is not cryptographic authorization. Private commands reject extra fields and malformed identifiers/numbers. Existing authenticated context identifiers remain supported through 128 characters. Numeric field masks are private signed metadata, projected to the canonical field-name array only after a validated success.

The authority's separate `fill_witness` ledger records metadata before **any** permitted credential effect. No matching receipt means the effect cannot be presumed absent. A restored application snapshot from before its operation cannot erase that witness or make possible submission replayable. Orphaned status/outbox recovery consults independent evidence before projecting a live grant. Only a signed known-no-effect outcome permits another attempt; only an acknowledged, cleaned username stage permits an exact predecessor-linked password stage under the same item, context, target and expiry. Completion, uncertainty or revocation is terminal. Witnesses count toward the existing provisional 10,000-row authority cap; no credential payload is stored/restored.

The additive application `credential_fill_operation` table records opaque intent and bounded receipts, never approval authority. A grant/browser CAS claim and potential-submission metadata precede dispatch; receipt/terminal state/outbox changes are atomic. Epoch rotation/revocation marks abandoned local intents uncertain instead of permanently locking the browser. The independent ledger stays outside application snapshots/retention deletion.

### Browser admission and effects

Management creates a fresh owned blank tab in a fresh disposable fill-enabled profile. Before its first website navigation it installs and reads back exact-origin tab-scoped session rules, including main-frame requests, plus additive response CSP restricting workers, connections, form destinations and popups. Late fencing of a website tab or adopting a reused profile is refused. New Worker/SharedWorker/service-worker and popup attempts require actual browser negatives; absent enforcement means no input.

Before `beginRequest` on a fill-enabled artifact, the Broker refreshes the authenticated context’s live management-owned target and checks the requested exact origin, with cancellation/epoch/admission checks both before and after the lookup. Wrong origin returns `HOST_MISMATCH` before peer dispatch/approval. Missing or stale target returns `FEATURE_UNAVAILABLE`; an active/tainted target returns `FILL_IN_PROGRESS`. This local prerequisite does not turn the original non-fill protocol proof into a fill profile.

Only selected HTTPS host matches are packaged. A build may select at most five distinct exact origins as a **provisional local resource default**; match patterns cannot encode ports, so every operation additionally checks exact runtime origin including port. Fill artifacts declare exactly `tabs`, `webNavigation`, `declarativeNetRequest` and nonblocking `webRequest`. The manifest, worker, content script and probe belong to a sorted resource-digest map; the pinned artifact digest covers the entire set. Browser Host separately enforces privileges and refuses substituted, extra, missing or symlinked resources.

Local admission also uses **provisional, unbenchmarked resource defaults**: 128 managed target records and 4,096 fill-operation records per Browser Host process; 128 DOM operation records on live tabs; 32 candidate frames per target selection; and 4,096 receiver fill tombstones per epoch. Exhaustion refuses new work, never evicts authorization evidence. Host target/operation records remain until host shutdown, including terminal records needed for replay safety; DOM records are reclaimed only when their actual tab is removed. A new host requires fresh management setup/enrollment and cannot delete or bypass the independent authority witness. These bounds are not measured capacity or production SLOs.

The fixed extension identity hook projects actual `MessageSender` tab/frame/document/origin metadata to the private Broker. Page/model arguments cannot supply it. Receiver-only bounded selection supports one visible safe form in the top document, a same-origin child, or an open Shadow DOM subtree; every ancestor must retain the exact approved origin. Hidden, offscreen, covered, ambiguous or transformed child frames, unsafe open roots and closed roots fail before input. Selection is read-only. Chrome requires the Broker to invoke one fixed no-argument isolated-world focus hook with a trusted user gesture before preparation; actual focus, active-element ancestry, overlap and document identity are rechecked before each effect. No generic caller-supplied evaluation is exposed. The Broker quiesces prior input/observation work before preparation and denies competing generic control. Receiver/content-script code alone gets transient credential bytes and checks permission before each effect. Long execution runs outside the controller's serial admission queue, preserving prompt cancellation/revocation.

The receiver's nonblocking observer correlates POST metadata by exact tab/frame, private pinned destination, operation window and request ID, respecting native-navigation versus AJAX document identity. It requests no bodies/headers and returns no destination paths to the host. A completed HTTP action acknowledges submission, not successful authentication. Form-data serialization alone cannot acknowledge a request. Missing, failed, ambiguous or mismatched evidence remains `SUBMISSION_UNKNOWN` when submission may have occurred; automatic replay is forbidden.

### Cleanup and release

| Receipt cleanup | Meaning | Broker behavior |
| --- | --- | --- |
| `not_required` | Known no input and no submit occurred. | May release a clean pre-input rejection. |
| `cleared` | Receiver confirmed its inserted DOM properties/attributes are empty. | Does not authorize arbitrary raw observations; page copies are not proven erased. |
| `document_destroyed` | The pinned document is confirmed gone. | Still verify owned-target disposition before reopening generic control. |
| `unconfirmed` | Clearing/destruction could not be established. | Withhold observation/input; quarantine/discard. Return `FILL_FAILED` unless submission uncertainty requires `SUBMISSION_UNKNOWN`. |

After possible input, raw DOM/AX/screenshot/Runtime results remain withheld even if a page copies values into text/title/console. A safe username acknowledgment retains that target solely for its chained receiver operation. Final success requires verified target discard. A close acknowledgment can precede actual tab removal. The Broker polls only valid presence metadata for a provisional maximum one-second monotonic confirmation window, bounding each lookup by the remaining window inside the unchanged six-second host request limit. Only verified absence succeeds; failed/malformed lookup, shutdown or persistent presence keeps quarantine. No credential effect is retried. Private `continuation_pending`/`target_destroyed` release metadata adds no model-facing fields and never means normal browsing resumed. Process-wide heap erasure, comprehensive page-memory redaction and ordinary hosted post-login continuity are not claimed.

This profile qualifies only recorded HTTP/browser mechanisms and owned fixtures. General non-HTTP transport containment, real hosted registration/observation/Shell isolation, production authority authentication and fresh real UserClient approval remain separate gates. Missing local enforcement fails before input; it never enables a plaintext or raw-CDP fallback.

## 13.9 Local managed discovery profile

The local native stack now wires receiver-only metadata search and opaque selection through our own `gbb-managed-discovery-v1` profile. This is a deliberate custom peer extension; stock Agent Access v0.11.0 discovery remains unavailable and receives no speculative profile probe. The public companion remains non-secret and unchanged. Historical unavailable statements in earlier proof rows describe their original non-discovery artifacts, not this later selected local profile.

Private owner management configures the actual paired fingerprint in the independent authority. Its default consent is false; ordinary commands, environment booleans and restored application rows cannot enable it. Independent atomic rolling 30-attempt/hour reservations persist across contexts, reopen and re-enrollment. Policy/attempt rows count toward the existing provisional 10,000-row total authority budget alongside connections, enrollments and fill witnesses. New allocation refuses at capacity, while exact retries and in-place owner opt-out remain available; unexpired attempts and irreversible evidence are not silently pruned. Fresh receiver-signed nonces bind short authority checks to full owner/connection/epoch/revision/operation/scope and original deadline. The authority transaction linearizes each check, with at most a five-second lease; opt-out immediately afterward does not promise impossible instantaneous revocation. Missing authority or expiry fails closed before public publication.

The receiver alone maps raw IDs to opaque references, retaining the original absolute lifetime of at most 300 seconds. Search publishes only the existing at-most-ten-item name/registrable-host projection. Known raw-ID echoes are rejected, private paths are removed, and every metadata disclosure/cache poll excludes all currently held or staged credential values inside the receiver, and the unchanged IPC/transport limits remain enforced. Selection nests the pinned upstream ID query in one correlated managed release and verifies exact item digest/origin/decision nonce. Different same-origin item references have different pending intents; exact retries reuse only their own pending handle.

The managed peer's explicit one-shot owner-fixture decision is scripted evidence, not proof of a physical human in Bitwarden. `production` and `fresh_approval_verified` remain false. Actual compiled-browser qualification and final combined gates are tracked in the [PR10 handoff](archive/plan/pr10-discovery-module-handoff.md); component MV3 tests alone do not close them. [US-23](spec/05-user-stories-acceptance.md#us-23-local-managed-metadata-discovery-and-exact-item-selection-p2-rc1-local-qualification), [the local managed decision](adr/0025-local-managed-discovery-and-targeted-release.md) and [issue #26](https://github.com/salir-se/grokbot-bitwarden/issues/26) retain explicit consent and external approval/platform/distribution gates.
