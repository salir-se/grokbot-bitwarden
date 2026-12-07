# Bitwarden Native Credential-Provider for Grok Bot — Brainstorming & Validation Summary

> **Historical — not maintained.** Moved from `docs/brainstorming/README.md` to the [archive](../README.md) on 2026-12-07. It records the state when it was written and is not updated; use the [documentation hub](../../README.md) for current documents.

> **Framework:** AI Brainstorming Orchestrator v5.0 (7 Concurrent Validation Layers)  
> **Target Spec:** `bitwarden-grokbot/` Spec Pack v2 (`README.md`, `02`–`11`, including gap analysis `G-01`–`G-21`)  
> **Date:** 2026-12-02

---

## Orchestrator Session Snapshot

```
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
📥 IDEAS CATALOGED (6 Roots | 16 Branches | 22 Total Nodes)
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

🔥 TOP QUICK WINS (DO FIRST)
✅ [R-04/B] "Right-size MVP NFRs (defer 10k sharding; document aac v0.11.0 quirks)"
   Confidence: HIGH | Terrain: SHORTCUT | Value: 144.0 (QUICK WIN)
✅ [R-02/A] "Pre-MVP CDP & Executor Isolation Spike (A-1 / G-09 Kill-Switch Gate 0)"
   Confidence: HIGH | Terrain: SHORTCUT | Value: 88.9 (QUICK WIN — GATE 0)
✅ [R-03/A] "Scope MVP as Technical CLI Beta + One-Line Guided Setup Card"
   Confidence: HIGH | Terrain: SHORTCUT | Value: 85.3 (QUICK WIN)
✅ [R-04/A] "Promote TOTP RFC 6238 Fill (FR-17) into MVP (Free Accounts via G-03)"
   Confidence: HIGH | Terrain: SHORTCUT | Value: 72.0 (QUICK WIN)

⭐ PROVEN PRIORITIES (MVP CORE & PARALLEL TRACKS)
✅ [R-05/A] "Parallel Track: Bitwarden Secrets Manager (bws) for Salir Machine Secrets"
   Confidence: HIGH | Terrain: BRIDGE   | Value: 42.0 (PROVEN PRIORITY)
✅ [R-06/B] "Clean CredentialProvider + AgentAccessTransport Abstraction (G5)"
   Confidence: HIGH | Terrain: BRIDGE   | Value: 32.0 (PROVEN PRIORITY)
✅ [R-01/A] "Self-Hosted Hardened ap-relay + PeerStatus & Rate-Limiting"
   Confidence: HIGH | Terrain: BRIDGE   | Value: 27.0 (PROVEN PRIORITY)
✅ [R-02/B] "Rust F1 Fill Executor behind FillBackend (with F2 Slot & DPA)"
   Confidence: MED  | Terrain: BRIDGE   | Value: 15.0 (PROVEN PRIORITY — IF GATE 0 GO)

🚀 BIG BETS (POST-BETA / PARALLEL IF VALIDATED)
⏳ [R-06/A] "Upstream PR Bundle (G-02 multi-URI/bw-list, #161, #162) + Fork Fallback"
   Confidence: MED  | Terrain: BRIDGE   | Value: 11.2 (BIG BET)
⏳ [R-03/B] "Thin Desktop Tray Wrapper for aac listen (if Bitwarden #166 stalls)"
   Confidence: MED  | Terrain: CONDITIONAL | Value: 10.8 (BIG BET — DEFER)

❌ BLOCKED / AVOID
⛔ [R-03/C] Ship CLI-only aac listen to general consumers (Value: 2.5 — AVOID)
⛔ [R-01/C] Wait for Bitwarden managed relay (Value: 2.0 — BLOCKED)
⛔ [R-02/C] Wait for Bitwarden browser extension fill API #167 (Value: 0.9 — BLOCKED)
⛔ [R-04/C] Force P2 SaveLogin writes into MVP without D-3 (Value: 0.7 — BLOCKED)
⛔ [R-05/C] Grok Bot-side auto-approve cache for routines (Value: 0.48 — FORBIDDEN/SEC-2)

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
📊 TREE STATUS & VALIDATION HEALTH
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

Roots: 6 | Branches: 16 | Total: 22
Layer completion: L1-4.5 ✅ (100%) | L5-6 ✅ (82%) | L7 ✅ (64%)
Validation Health (L5+): 82% (Target: >60%)

💾 Session complete — ready for Owner & SpaceXAI Gate 0 review
```

---

## Executive Summary: 6 Highest-Leverage Findings

1. **CDP Isolation (`A-1` / `G-09`) is an Unvalidated Kill-Switch — Run a 3-Day Gate 0 Spike First (`R-02/A`):**  
   Even with process-level isolation on the Fill Executor, if the agent's Shell can reach the box browser's CDP control plane (`localhost:9222`), a prompt-injected agent can attach a DOM listener and steal passwords mid-fill. Run `T-SEC-05` + `T-SEC-05b` on the real box topology *before* writing Phase 1 code.
2. **Pull TOTP RFC 6238 Fill (`FR-17`) into MVP (`R-04/A`):**  
   Gap analysis `G-03` proved `bitwarden.rs` already returns raw `login.totp` verbatim on **Free** Bitwarden accounts (no Premium and no `D-3` protocol change required). Keeping TOTP in P2 will cause MVP logins to hit a 2FA brick wall on GitHub, AWS, and Cloudflare, whereas implementing RFC 6238 + fail-closed classification in a **Rust** Fill Executor takes only ~2–3 days.
3. **Mandate Rust for the Fill Executor & Address 7 Second-Order Threats (`02-deep-analysis-and-stress-tests.md`):**  
   Writing the Fill Executor in Rust natively embeds `ap-client` without FFI overhead and makes `T-SEC-09` (`zeroize` + `mlock` + no GC heap copies) actually enforceable. Additional hardening needed: strict `type="password"` input guard (Threat T-2), permanent password masking in screenshots/DOM (Threat T-6), and visual separation of verified `website_origin` vs. quoted AI-generated `reason` on the companion card (Threat T-4).
4. **Reframe MVP Explicitly as "Technical / CLI Beta" (`R-03/A`):**  
   With `aac listen` as the only UserClient (`#166`) and no Linux ARM64 binary (`#165`), the PRD's `>= 70%` connect rate and `< 5 tickets / 100 connections` targets will fail catastrophically if exposed to general consumers. Position MVP as an opt-in Technical Beta with an OS-detected one-line `aac listen --relay ...` launcher, and defer general-audience rollout until `#166` lands (or a thin tray wrapper `R-03/B` is validated).
5. **Self-Host Hardened `ap-relay` (`R-01/A`) and Defer Premature 10k Sharding (`R-04/B`):**  
   Baseline MVP on SpaceXAI's own Apache-2.0 `ap-relay` with backwards-compatible `PeerStatus` / rate limiting (resolving `G-01` & `G-14`), but right-size Beta scale to 500–1,000 single-region connections (saving 2–3 weeks while keeping `connection_id` partitioning ready).
6. **Decouple Salir Machine Secrets Immediately (`R-05/A`):**  
   Do not wait for P3 to solve Salir's headless Telegram/Discord tokens. Activate Bitwarden Secrets Manager's free tier (3 machine accounts) with `bws` env injection as an independent parallel track now.

---

## Navigation Index

| Document | Contents |
|----------|----------|
| [01-session-state-and-idea-tree.md](./01-session-state-and-idea-tree.md) | Persistent Session State YAML, Mermaid Idea Tree, Master Value & Terrain Matrix, and full 7-Layer analysis for Roots `R-01`–`R-06`. |
| [02-deep-analysis-and-stress-tests.md](./02-deep-analysis-and-stress-tests.md) | 5W1H / JTBD / HMW persona analysis, Pre-Mortem & Murder Board (6 failure modes), 7 second-order security threats beyond `G-01`–`G-21`, Six Thinking Hats, Force Field Analysis, and SCAMPER UX ideation. |
| [03-mvp-slicing-roadmap-and-decisions.md](./03-mvp-slicing-roadmap-and-decisions.md) | Two-Way vs. One-Way Door classification, Revised MVP vs. P2/P3 scope slicing (Now/Next/Later), Phased Execution Plan with Tier 1–4 tests, GO/PAUSE/NO-GO Decision Gates, Rollback Playbook, and 7 Open Decision Questions (`D-Q1`–`D-Q7`) for the Owner & SpaceXAI. |
