# Bitwarden native credential-provider integration for Grok Bot: spec pack

Status: DRAFT v2 (gap-remediated) for implementation hand-off. Date: 2026-12-02. Owner: Oleksandr Kucherenko.
Scope: specification only. Nothing in this pack has been implemented, installed, or connected.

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
| 8 | 08-adrs.md | ADR-1..ADR-6 |
| 9 | 09-test-plan.md | Test plan, fixtures, security tests, definition-of-done checklist |
| 10 | 10-interim-and-feature-request.md | Interim plan without SpaceXAI and the feature-request text |
| 11 | 11-gap-analysis-and-research.md | Full gap analysis (G-01..G-21) and primary-source verification |

The single-file concatenation of all of these is `bitwarden-grokbot-spec.md`.

---

## Implementer brief

### Goal
Add Bitwarden as a second native credential provider in Grok Bot, mirroring the 1Password integration 1:1:
the user connects Bitwarden once, the agent asks for the logins a task needs, the user approves each one in Bitwarden,
and the credential is filled and submitted into the sign-in page in the box browser. **The LLM/agent never receives a
username, password, TOTP value, or any other secret.** It learns only grant ids, states, and whether a form was submitted.

### Constraints (hard)
1. **Zero secret exposure to the model.** No tool result, log line visible to the agent, error message, chat card, memory entry, or transcript may contain a credential value or pairing/session key. See SEC-1..SEC-12 in `04-requirements.md` and invariants in `07-architecture.md`.
2. **Per-item human approval** in a Bitwarden client, every time a credential is released (just-in-time). No standing "approve all".
3. **Mirror the 1Password tool surface** (names, semantics, result style) so the `sign-in` skill and existing agents need minimal change. Exact contracts: `06-tool-contracts.md`.
4. **Existing tool and skill behaviour must not regress**: 1Password and Grok Bot Vault flows keep working unchanged; `FillCredential` stays backward-compatible (only optional fields added).
5. **Base protocol = Bitwarden Agent Access (protocol v0, early alpha).** Where v0 lacks something (structured errors, purpose metadata, writes), this spec says so and defines a degraded behaviour. Do not invent Bitwarden server endpoints.
6. **No interaction with a user's Bitwarden vault server by Grok Bot.** Grok Bot talks only to the Agent Access relay; the vault server (US cloud, EU cloud, or self-hosted) is touched only by the user's Bitwarden client. [Inferred from protocol, see A-4.]
7. Credentials live in memory only inside the Fill Executor, with a hard TTL; never written to disk, DB, logs, or crash dumps.

### Definition of done
- All FR-/NFR-/SEC- items marked MVP in `04-requirements.md` are implemented.
- Every acceptance criterion `AC-*` in `05-user-stories-acceptance.md` for phase MVP passes as an automated test (test IDs in `09-test-plan.md`).
- The canary secret test (T-SEC-01) passes: a known canary password is run through connect, request, approve, fill, failure, and disconnect, and is found nowhere in model-visible output, logs, DB, metrics, or transcripts.
- `sign-in` skill updated per `06-tool-contracts.md` section 7, with 1Password-first/Bitwarden-first ordering driven by user preference.
- Settings page shows connection state, last used, audit log, and Disconnect.
- Runbook and feature flag `credential_provider_bitwarden` (default off) in place; rollout checklist in `09-test-plan.md` section 9 satisfied.

### Out of scope
- Writing a new Bitwarden client, relay, or protocol. Reuse `bitwarden/agent-access` (Apache-2.0 per Bitwarden blog) as the protocol/SDK.
- Reading or exporting the full vault; listing item titles or sites to the agent.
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

Keywords MUST / SHOULD / MAY follow RFC 2119.

### Assumptions register (validated 2026-12-02; see `11-gap-analysis-and-research.md`)

| ID | Assumption | Status / If false |
|----|------------|-------------------|
| A-1 | Grok Bot backend can run a privileged, non-LLM **Fill Executor** that controls the box browser (CDP/extension) and is not readable by the agent's Shell tool (separate process/user/namespace or host-side), **including isolating the browser CDP control plane from the agent Shell** (G-09). | **Must validate.** If false, plaintext could be read by the agent via memory or CDP attach; ADR-2 option F2 becomes mandatory, or the feature cannot ship. |
| A-2 | The Agent Access **relay** is available for production use (hosted by Bitwarden or self-hostable by SpaceXAI). | **Resolved [V] (G-04):** Default relay `wss://ap.lesspassword.dev` is explicitly *"not hardened for production"*. `ap-relay` is Apache-2.0, so **SpaceXAI-hosted hardened relay** is the MVP baseline (D-1). |
| A-3 | A Bitwarden client able to act as Agent Access **UserClient** with a native approval prompt exists or will exist for desktop/mobile. | **False today [V] (G-04):** Confirmed by open issue #166 (2026-11-30). Only `aac listen` CLI TUI exists (no Linux ARM64 binary, #165). MVP targets technical users running `aac listen`. |
| A-4 | In Agent Access mode Grok Bot never contacts the vault server; server environment (US/EU/self-hosted) is a UserClient concern. | **Confirmed [V].** Field `server_env` kept NULL/reserved. |
| A-5 | 1Password's integration is built on 1Password for Agents with its browser extension filling (Agentic Autofill); Grok Bot wraps it. | **Confirmed [V].** |
| A-6 | Bitwarden's browser extension has **no public API** for "fill item X into this tab on behalf of a remote agent". | **Confirmed [V] (G-04):** Open issue #167 (2026-11-30). ADR-2 F1 required for MVP; F2 slot retained. |
| A-7 | Agent Access v0 has no write operations (credential-create/update). | **Confirmed [V]:** Listed under `protocol-v0.md` §5.4 Open items. |
| A-8 | Headless approval with no human is not possible without a Bitwarden-side policy engine. | **Partially updated [V] (G-04):** `aac listen` has an interactive in-memory `ApprovalCache` (`AutoApprove { minutes }`) in TUI, but no headless/persistent mode yet (#147–#149, #156, #163). Routines remain attended in MVP. |
| A-9 | Free Bitwarden accounts work with `bw` and thus with Agent Access. | **Confirmed [V] (G-03):** Works for logins AND raw `login.totp` extraction (`bitwarden.rs` uses `bw get item`, not Premium-only `bw get totp`). |
| A-10 | Bitwarden cloud rate limits are unverified. | **Resolved [V] (G-14):** Bitwarden does not publish numeric ceilings; returns `HTTP 429` without rate-limit headers. SpaceXAI must add rate limits to its self-hosted `ap-relay`. |

### Glossary
- **Provider**: a password manager integration (`onepassword`, `bitwarden`).
- **Connection**: the paired Grok Bot <-> Bitwarden UserClient relationship (a Noise session + identity).
- **UserClient**: the Bitwarden-side peer that holds the (unlocked) vault and prompts the human. [V protocol-v0]
- **RemoteClient**: the Grok Bot-side peer that requests credentials. [V protocol-v0]
- **Fill Executor**: new Grok Bot component acting as RemoteClient and filling the browser. Not an LLM tool.
- **Grant**: Grok Bot's record that a specific login was approved for a specific website, addressed by an opaque `entry_id`.
- **entry_id**: opaque grant handle returned to the agent: `bwg_` + ULID. Never a Bitwarden item id.
