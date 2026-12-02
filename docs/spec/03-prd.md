# 3. Product Requirements Document (PRD)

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
- Not storing Bitwarden master passwords, API keys, or session keys in Grok Bot.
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
| **P2** | Save generated password to Bitwarden on sign-up (needs credential-create), TOTP fill, rendezvous-code pairing UX with handshake-fingerprint check, multi-connection | D-3 Agent Access write support, structured errors |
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
| D-1 | Production-grade Agent Access relay (hosted or self-hosted) | Bitwarden / SpaceXAI | Unknown; repo says relay is demo/dev [V] |
| D-2 | UserClient with native approval UI (desktop/mobile/browser) | Bitwarden | Only CLI (`aac listen`) documented [V] |
| D-3 | Credential create/update in protocol; structured errors; purpose metadata | Bitwarden | Listed as open items in protocol v0 [V] |
| D-4 | Fill Executor host and browser control hook | SpaceXAI | Assumed (A-1) |
| D-5 | Card/UI framework for Connect card with secure field and Settings page | SpaceXAI | Exists for 1Password [D] |
| D-6 | Brand/partner approval from Bitwarden to be listed as integration | SpaceXAI/Bitwarden | Open |

## 3.9 Open questions (updated 2026-12-02; see `11-gap-analysis-and-research.md`)
1. **Native UserClient (D-2):** No desktop/mobile approval UI has shipped yet (open request `bitwarden/agent-access#166`, 2026-11-30). MVP targets technical users on `aac listen`; ask Bitwarden for a roadmap date.
2. **Production relay (D-1):** Bitwarden's default relay (`wss://ap.lesspassword.dev`) is explicitly *"not hardened for production"* (`ap-relay/README.md`). Baseline MVP on a **SpaceXAI-operated, hardened fork/build of Apache-2.0 `ap-relay`** with peer-presence & rate limiting (G-01, G-04, G-14).
3. **Browser extension fill API (A-6):** Does not exist yet (open request `bitwarden/agent-access#167`, 2026-11-30). Keep ADR-2 F1 with F2 slot.
4. **Approval policy for routines (A-8):** `aac listen` already has an interactive in-memory `ApprovalCache` (`AutoApprove { minutes }`), but no headless/persistent policy yet (#147–#149, #156, #163). Routines remain attended in MVP.
5. **Multiple connections per user:** MVP = 1 active, schema supports N (no external blocker).
6. **Connection scope (per user vs per bot):** MVP = per user, all bots, with `agent_id` in audit log (confirm with SpaceXAI).
7. **Legal/DPA (G-13):** Confirm SpaceXAI privacy/DPA disclosure for ephemeral in-memory plaintext handling in the Fill Executor (zero retention, zero logging, zero LLM exposure).
8. **TOTP format (Resolved [V], G-03):** `bitwarden.rs` returns raw `login.totp` verbatim (bare Base32 secret, `otpauth://`, or `steam://`) via `bw get item` — **works on Free Bitwarden accounts**. Executor MUST classify and compute codes for all formats and fail closed on unrecognized values.
