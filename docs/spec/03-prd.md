# 3. Product Requirements Document (PRD)

Status: **DRAFT v3 proposal**. No ADR acceptance, product approval, platform commitment, or production activation is implied. The baseline below preserves TOTP in P2 and the existing 10k-connections-per-region NFR; brainstorming alternatives remain unapproved.

Relay reliability correction: the local relay enforces its original five-second authentication deadline through admission, proof verification and registration; a disconnected session cannot be revived by a late completion. Coordinator outages fail the upgrade safely, and at most 16 pending client messages are retained per connection before a fixed policy close. This resource bound is provisional; native production activation remains gated.

## 3.1 Problem
Users who keep their logins in Bitwarden cannot let Grok Bot sign in for them without either pasting passwords (unsafe), re-entering them in a Secure Form (friction), or duplicating them in the Grok Bot Vault. 1Password users already have a native, approve-per-login flow. Bitwarden's open-source user base (including this owner, whose bot already has a Bitwarden org) has none. Bitwarden's own MCP server returns secrets to the model, which is not acceptable.

## 3.2 Goals
- G1. Bitwarden users sign in through Grok Bot with per-login approval and zero secret exposure to the model.
- G2. Parity with 1Password tool surface and UX so agents, skills, and users need no new concepts.
- G3. Works for free Bitwarden accounts, EU cloud, and self-hosted servers without Grok Bot code changes (server choice is client-side).
- G4. Revocable, auditable, least-privilege (one credential per approval, TTL-bound).
- G5. Provide a clean provider abstraction so a third provider (e.g. Dashlane, listed as a protocol contributor) can be added.

## 3.3 Non-goals
- Not a Bitwarden vault browser/manager inside Grok Bot.
- Not unattended, approval-free access (violates G4).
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
| **MVP (P1)** | Connect (PSK token pairing), status/health, preference, request 1-5 logins with per-login approval in Bitwarden UserClient, fill+submit username/password into box browser, disconnect from settings, audit log, revocation, errors/fallbacks, feature flag | D-1 relay, D-2 UserClient with approval prompt, A-1 executor |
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
| R-2 | Plaintext transits Grok Bot infra (Fill Executor), unlike 1Password where the provider's extension fills | Certain | High | ADR-2: isolated executor, memory-only, TTL, no agent access (SEC-*), disclosure in connect card, security review; plan F2 migration |
| R-3 | Agent shell on the box can read process memory/env if executor co-located | Medium | Critical | A-1: run host-side or in isolated sandbox; test T-SEC-05 |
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
| D-4 | Fill Executor host and browser control hook | SpaceXAI | Assumed (A-1) |
| D-5 | Card/UI framework for Connect card with secure field and Settings page | SpaceXAI | Exists for 1Password [D] |
| D-6 | Brand/partner approval from Bitwarden to be listed as integration | SpaceXAI/Bitwarden | Open |

## 3.9 Open questions (updated 2026-12-02; see `11-gap-analysis-and-research.md`)
1. **Native UserClient (D-2):** No desktop/mobile approval UI has shipped yet (open request `bitwarden/agent-access#166`, 2026-11-30). MVP targets technical users on `aac listen`; ask Bitwarden for a roadmap date.
2. **Production relay (D-1):** Bitwarden's default relay (`wss://ap.lesspassword.dev`) is explicitly *"not hardened for production"* (`ap-relay/README.md`). Baseline MVP on a **SpaceXAI-operated, hardened fork/build of Apache-2.0 `ap-relay`** with peer-presence & rate limiting (G-01, G-04, G-14).
3. **Browser extension fill API (A-6):** Does not exist yet (open request `bitwarden/agent-access#167`, 2026-11-30). Keep ADR-2 F1 with F2 slot.
4. **Fresh approval (A-8 / SEC-2):** Timed `ApprovalCache` is incompatible with the hard per-release human-approval requirement. Stock v0 provides no trustworthy fresh-prompt provenance. Recommend retaining SEC-2 and blocking production activation until a reviewed UserClient arrangement enforces it; sample-only mocks and protocol work can proceed. Disabling a cache by instruction alone does not close this gate.
5. **Multiple connections per user:** MVP = 1 active, schema supports N (no external blocker).
6. **Connection scope (per user vs per bot):** Proposed MVP = one connection per authenticated user, available to that user's bots; each grant is separately bound to its originating conversation/agent/browser context and is not transferable between bots. Platform confirmation gates activation, not specification or mock work.
7. **Legal/DPA (G-13):** Confirm SpaceXAI privacy/DPA disclosure for ephemeral in-memory plaintext handling in the Fill Executor (zero retention, zero logging, zero LLM exposure).
8. **TOTP format (Resolved [V], G-03):** `bitwarden.rs` returns raw `login.totp` verbatim (bare Base32 secret, `otpauth://`, or `steam://`) via `bw get item` — **works on Free Bitwarden accounts**. Executor MUST classify and compute codes for all formats and fail closed on unrecognized values.


## 3.10 Delivery gates and proposed baseline

This pack specifies **Track 1, a native first-party/partner proposal**. Public MCP/plugin packaging does not grant access to native credential-provider registration or the isolated browser control plane. A non-secret Track 2 companion is optional and is not an alternate implementation of the native fill promise. The platform analysis is a source-backed design input, not a platform commitment or an independently validated runtime contract.

**Companion discovery clarification (2026-12-02):** The implemented Track 2 endpoint is configured by HTTPS `/mcp` URL in Grok Bot's custom connector dialog. Developers can expose a local Worker through a tunnel; marketplace publication is a separate reviewed distribution path. The current service supplies guidance and redaction, with no authentication, live vault lookup, plugin archive, or secure pairing UI. Its Cloudflare runtime entry must load successfully without exposing library constants as service entrypoints. See the [connection guide](../grokbot-connection-guide.md) for executable local checks and explicit platform gates.

The public companion limits each request to 65,536 actual UTF-8 bytes, including its JSON envelope, before parsing or scanning it. Oversized streamed uploads are cancelled with a fixed, non-reflecting HTTP 413 response; unreadable or invalid UTF-8 bodies receive HTTP 400. Content-Length is not trusted as the input-size authority.

| Gate | Recommended resolution / evidence | Work permitted now | Owner and trigger |
|------|-----------------------------------|--------------------|-------------------|
| Fresh approval and isolation | Retain SEC-2; reject timed-cache releases. Existing draft constraints (C) and the documented upstream policy/cache path (B) show the gap; no reviewed enforcement arrangement exists in this repository. | Sample-vault mocks, contract tests, isolation prototype. No production credential releases. | Security lead + Bitwarden/client maintainer; before any real-vault pilot. |
| Platform and data lifecycle | Obtain native registration/browser-control ownership, validate ADR-008, and approve live-key/backup/restore handling. The source PDF is evidence of a reported architecture (C), not partner authorization. | Draft APIs, fake platform adapter, schema/lifecycle verification. | Platform engineering + security/privacy owners; before production connection creation. |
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
