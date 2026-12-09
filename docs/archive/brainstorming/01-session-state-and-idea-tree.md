# Bitwarden Native Credential-Provider for Grok Bot — Session State & 7-Layer Idea Tree

> **Historical — not maintained.** Moved from `docs/brainstorming/01-session-state-and-idea-tree.md` to the [archive](../README.md) on 2026-12-07. It records the state when it was written and is not updated; use the [documentation hub](../../README.md) for current documents.

> **Methodology:** AI Brainstorming Orchestrator v5.0 (7 Concurrent Validation Layers + Path-Based IDs + Terrain Assessment + Value Scoring)  
> **Date:** 2026-12-02  
> **Scope:** Strategic & technical requirements analysis of `bitwarden-grokbot/` spec pack v2 (gap-remediated, `G-01`–`G-21`)  
> **Mode:** Autonomous end-to-end analysis pass (open owner decisions captured in [03-mvp-slicing-roadmap-and-decisions.md](./03-mvp-slicing-roadmap-and-decisions.md))

---

## 1. Persistent Session State (YAML)

```yaml
---
session_id: bw-grokbot-brainstorm-20261202
session_created: 2026-12-02T07:22:13Z
session_updated: 2026-12-02T07:35:00Z

workspace:
  domain: security-infrastructure / ai-agent-platform
  primary_challenge: >
    Deliver native Bitwarden credential-provider parity with 1Password in Grok Bot
    with zero plaintext exposure to the LLM, per-item human approval, and viable UX
    despite alpha upstream maturity (bitwarden/agent-access v0.11.0 stalled since Aug 2026).
  constraints:
    - Hard zero-plaintext-to-LLM invariant (SEC-1..SEC-15, INV-1..INV-10)
    - No Bitwarden browser-extension remote fill API (A-6, #167) -> F1 Fill Executor required
    - No native Bitwarden desktop/mobile UserClient UI yet (A-3, #166) -> aac listen CLI TUI only
    - Default relay wss://ap.lesspassword.dev is non-production (A-2, G-04) -> self-hosted ap-relay required
    - Agent Access v0 has no writes, no E2E ping/pong, no structured errors, no purpose metadata (D-3, G-01)
    - Box browser CDP control plane must be isolated from agent Shell (A-1, G-09)
    - 1Password and Grok Bot Vault flows must not regress (NFR-14)

idea_registry:
  total_roots: 6
  total_branches: 16
  total_ideas: 22

  layer_distribution:
    layer_1_parsed: 22/22 (100%)
    layer_2_validated: 22/22 (100%)
    layer_3_mapped: 22/22 (100%)
    layer_3_5_terraformed: 22/22 (100%)
    layer_4_assessed: 22/22 (100%)
    layer_4_5_decomposed: 12/12 high-effort (100%)
    layer_5_verified: 18/22 (82%)
    layer_6_gaps: 18/22 (82%)
    layer_7_visible: 14/22 (64%)

validation_health: 82%
  # percentage of ideas with Layer 5+ complete (target: >60%)

highest_value_ideas:
  - R-04/B: Value 144.0 (QUICK WIN) — Right-Size MVP NFRs (Defer 10k Sharding; Document aac v0.11.0 Quirks)
  - R-02/A: Value 88.9 (QUICK WIN) — Host-Side CDP Isolation & Pre-MVP Security Spike (A-1 / G-09 Gate 0)
  - R-03/A: Value 85.3 (QUICK WIN) — Narrow MVP Audience & Guided `aac listen` Onboarding Flow
  - R-04/A: Value 72.0 (QUICK WIN) — Promote TOTP RFC 6238 Fill into MVP (Free Accounts Supported via G-03)
  - R-05/A: Value 42.0 (PROVEN PRIORITY) — Parallel Machine-Secrets Track (Bitwarden Secrets Manager for headless bots)
  - R-06/B: Value 32.0 (PROVEN PRIORITY) — Provider-Agnostic `CredentialProvider` + `AgentAccessTransport`
  - R-01/A: Value 27.0 (PROVEN PRIORITY) — Self-Hosted Hardened `ap-relay` with Presence & Rate-Limiting
  - R-02/B: Value 15.0 (PROVEN PRIORITY) — Rust F1 Fill Executor behind `FillBackend` (with F2 Slot & DPA)

ready_for_execution:
  - R-02/A (all 7 layers complete — MUST run as Tier 1/2 kill-switch spike before Phase 1)
  - R-04/A (all 7 layers complete — high-value MVP upgrade)
  - R-03/A (all 7 layers complete — fixes unrealistic 70% connect metric)
  - R-01/A (all 7 layers complete — baseline MVP relay architecture)
  - R-05/A (all 7 layers complete — unblocks headless bot routines immediately)
---
```

---

## 2. Visual Idea Tree

```mermaid
flowchart TD
  ROOT["Bitwarden Native Credential Provider<br/>Grok Bot Spec v2 Analysis"]

  ROOT --> R01["R-01: Relay & Transport Architecture<br/>(G-01, G-04, G-14)"]
  R01 --> R01A["R-01/A: Self-Hosted Hardened ap-relay<br/>+ PeerStatus Extension (PROVEN PRIORITY: 27.0)"]
  R01 --> R01B["R-01/B: Stock Unmodified Relay<br/>+ Degraded Presence (FALLBACK: 31.5)"]
  R01 --> R01C["R-01/C: Wait for Bitwarden Managed Relay<br/>(BLOCKED: 2.0)"]

  ROOT --> R02["R-02: Trust Boundary & Fill Execution<br/>(A-1, ADR-2, G-09, G-10)"]
  R02 --> R02A["R-02/A: Pre-MVP CDP Isolation Spike<br/>+ Host-Only Socket Broker (QUICK WIN: 88.9)"]
  R02 --> R02B["R-02/B: F1 Fill Executor in Isolated Domain<br/>+ FillBackend Slot for F2 (PROVEN PRIORITY: 15.0)"]
  R02 --> R02C["R-02/C: Browser Extension F2-Only<br/>(BLOCKED by #167: 0.9)"]

  ROOT --> R03["R-03: UserClient UX & Onboarding Cliff<br/>(A-3, D-2, R-7, 70% Connect Target)"]
  R03 --> R03A["R-03/A: Technical Beta Scope + Copy-Paste<br/>Setup Wizard & Companion Card (QUICK WIN: 85.3)"]
  R03 --> R03B["R-03/B: Open-Source Desktop Tray Wrapper<br/>around aac listen (BIG BET: 10.8)"]
  R03 --> R03C["R-03/C: Ship to General Consumers on CLI<br/>(AVOID: 2.5)"]

  ROOT --> R04["R-04: MVP Scope Slicing & Parity<br/>(G-02, G-03, G-12, FR-16..18)"]
  R04 --> R04A["R-04/A: Promote TOTP RFC 6238 Fill to MVP<br/>(QUICK WIN: 72.0)"]
  R04 --> R04B["R-04/B: Defer Multi-Region 10k Scale &<br/>Document aac v0.11.0 Quirks (QUICK WIN: 144.0)"]
  R04 --> R04C["R-04/C: Include P2 SaveLogin in MVP<br/>(BLOCKED by D-3: 0.7)"]

  ROOT --> R05["R-05: Headless Routines & Bot Secrets<br/>(A-8, ADR-5, ADR-6, US-12)"]
  R05 --> R05A["R-05/A: Decouple Machine Secrets via<br/>Bitwarden Secrets Manager Free Tier (PROVEN PRIORITY: 42.0)"]
  R05 --> R05B["R-05/B: Attended-Only Routines +<br/>Explicit Approval-Window Scheduling (PROVEN PRIORITY: 18.4)"]
  R05 --> R05C["R-05/C: Grok Bot Side Auto-Approve Cache<br/>(AVOID - Violates SEC-2: 0.48)"]

  ROOT --> R06["R-06: Upstream Risk & Protocol Governance<br/>(R-1, G-02, G-04, Multi-Provider G5)"]
  R06 --> R06A["R-06/A: Upstream PR Bundle + Maintained<br/>SpaceXSI Fork Fallback (BIG BET: 11.2)"]
  R06 --> R06B["R-06/B: CredentialProvider Abstraction<br/>Ready for Dashlane/KeePassXC (PROVEN PRIORITY: 32.0)"]
```

---

## 3. Master Scoring & Terraforming Matrix (Layers 3.5 & 4)

Formula: `VALUE = (Impact × Confidence × Urgency) / (Effort × Risk)` (1–10 scale; if Confidence < 3, multiply by 0.5).

| ID | Initiative / Framing | Terrain | Impact | Conf | Urgency | Effort | Risk | Value | Classification | Decision |
|----|----------------------|---------|--------|------|---------|--------|------|-------|----------------|----------|
| **R-04/B** | Right-size MVP NFRs (defer 10k-conn sharding; document `aac` v0.11.0 quirks) | ✅ SHORTCUT | 8 | 9 | 8 | 2 | 2 | **144.0** | **QUICK WIN** | **DO FIRST** |
| **R-02/A** | Pre-MVP CDP & Executor isolation spike (`T-SEC-05` / `T-SEC-05b`) | ✅ SHORTCUT | 10 | 8 | 10 | 3 | 3 | **88.9** | **QUICK WIN** | **DO FIRST (Gate 0)** |
| **R-03/A** | Scope MVP to Technical Beta + Guided `aac listen` setup card + realistic KPIs | ✅ SHORTCUT | 8 | 8 | 8 | 3 | 2 | **85.3** | **QUICK WIN** | **DO FIRST** |
| **R-04/A** | Pull TOTP RFC 6238 fill into MVP (leveraging G-03 Free-account finding) | ✅ SHORTCUT | 8 | 9 | 6 | 3 | 2 | **72.0** | **QUICK WIN** | **DO FIRST** |
| **R-05/A** | Parallel track: Bitwarden Secrets Manager (`bws`) for shared bot/API secrets | 🏗️ BRIDGE | 8 | 9 | 7 | 4 | 3 | **42.0** | **PROVEN PRIORITY** | **PARALLEL NOW** |
| **R-06/B** | Provider-agnostic `CredentialProvider` + `AgentAccessTransport` abstraction | 🏗️ BRIDGE | 8 | 8 | 6 | 4 | 3 | **32.0** | **PROVEN PRIORITY** | **MVP CORE** |
| **R-01/B** | Stock unmodified relay + `user_client_online: null` degraded mode | ✅ SHORTCUT | 6 | 9 | 7 | 3 | 4 | **31.5** | **FALLBACK** | **BACKUP ESCAPE ROUTE** |
| **R-01/A** | Self-hosted hardened `ap-relay` + `PeerStatus` / rate-limiting | 🏗️ BRIDGE | 9 | 8 | 9 | 6 | 4 | **27.0** | **PROVEN PRIORITY** | **MVP BASELINE** |
| **R-05/B** | Attended routines with scheduled approval windows + explicit warnings | ⏸️ CONDITIONAL | 7 | 7 | 6 | 4 | 4 | **18.4** | **PROVEN PRIORITY** | **MVP / P2** |
| **R-02/B** | F1 Fill Executor (`FillBackend` interface + F2 slot + DPA disclosure) | 🏗️ BRIDGE | 10 | 7 | 9 | 7 | 6 | **15.0** | **PROVEN PRIORITY** | **MVP CORE (if R-02/A GO)** |
| **R-06/A** | Upstream PRs (`bitwarden.rs` multi-URI, `bw list`, #161/#162) + fork policy | 🏗️ BRIDGE | 8 | 6 | 7 | 6 | 5 | **11.2** | **BIG BET** | **PHASE 1 PARALLEL** |
| **R-03/B** | Thin cross-platform desktop tray wrapper for `aac listen` (or Bitwarden partnership) | ⏸️ CONDITIONAL | 9 | 6 | 7 | 7 | 5 | **10.8** | **BIG BET** | **VALIDATE IN BETA** |
| **R-03/C** | Ship CLI-only `aac listen` to general non-technical consumers | ❌ BLOCKED | 4 | 5 | 5 | 4 | 10 | **2.5** | **AVOID** | **DON'T DO** |
| **R-01/C** | Wait for Bitwarden to ship a production SLA relay | ❌ BLOCKED | 6 | 3 | 4 | 9 | 4 | **2.0** | **AVOID** | **PIVOT TO R-01/A** |
| **R-02/C** | Wait for Bitwarden browser extension remote-fill API (F2-only) | ❌ BLOCKED | 9 | 2 | 3 | 10 | 3 | **0.9** *(×0.5)* | **AVOID** | **KEEP F2 SLOT ONLY** |
| **R-04/C** | Force `RequestBitwardenSaveLogin` (P2 writes) into MVP | ❌ BLOCKED | 7 | 2 | 4 | 10 | 4 | **0.7** *(×0.5)* | **AVOID** | **KEEP IN P2** |
| **R-05/C** | Grok Bot-side auto-approve cache for routines | ❌ BLOCKED | 6 | 2 | 4 | 5 | 10 | **0.48** *(×0.5)* | **AVOID** | **FORBIDDEN (SEC-2)** |

> *Classification note:* `R-01/B` scores high (31.5) due to low effort, but `R-01/A` (Impact 9 vs 6) is selected as MVP baseline because it unlocks `user_client_online` presence (`G-01`) and relay rate limiting (`G-14`), keeping `R-01/B` as the zero-cost escape route.

---

## 4. Detailed 7-Layer Node Analysis (Roots `R-01` – `R-06`)

### `[R-01]` Relay & Transport Architecture (Addressing `G-01`, `G-04`, `G-14`)

- **L1 Capture:**
  - *Original:* Spec assumes a production Agent Access relay with 45 s heartbeats and immediate `USER_CLIENT_OFFLINE` detection.
  - *Reframed:* Establish a production-hardened, rate-limited Agent Access relay that gives Grok Bot deterministic peer-presence awareness without breaking Protocol v0 compatibility.
  - *Confidence:* HIGH (primary-source verified in `ap-relay/README.md` and `protocol-v0.md`).
- **L2 Validate (5-Whys):**
  1. *Symptom:* `GetCredentialProviderStatus` cannot report `user_client_online`, and offline UserClients hang for 180 s.
  2. *Pattern:* Stock `ap-relay` silently drops `Send` frames when no destination peer is connected (`protocol-v0.md` §3.3).
  3. *Structural:* Protocol v0 has no E2E `ping/pong` and no relay `PeerStatus` / `DeliveryFailed` frame.
  4. *Systemic:* `bitwarden/agent-access` is an alpha reference implementation (`v0.11.0`) whose relay (`wss://ap.lesspassword.dev`) was built for local demos, not multi-tenant SaaS.
  5. *Incentive:* Bitwarden has not yet prioritized hosting a production SaaS relay while Agent Access is in alpha.
  - *Root Cause Hypothesis H1 (95%):* SpaceXSI cannot depend on Bitwarden's demo relay for availability, presence, or abuse protection.
- **L3 Map (Constraints & Framings):**
  - *Constraints:* Technical (Apache-2.0 Rust relay `ap-relay`, Noise E2E encryption preserved); Market/Vendor (no SLA from Bitwarden); Security (relay sees ciphertext only, but metadata/DoS matters).
  - *Framing A (`R-01/B`, Surface):* Use unmodified `ap-relay` self-hosted, set `user_client_online: null`, accept 180 s timeout on offline peers.
  - *Framing B (`R-01/A`, Structural ⭐):* Self-host hardened `ap-relay` with backwards-compatible `PeerStatus` / `DeliveryFailed` frames + per-IP/per-fingerprint rate limiting + Prometheus metrics.
  - *Framing C (`R-01/C`, Blocked):* Wait for Bitwarden managed relay.
  - *Analogs:* Signal/Matrix relay federation; Tailscale DERP servers (dumb encrypted relays with presence & rate limits).
- **L3.5 Terrain Assessment:**
  - `R-01/A` = **BRIDGE** (1–2 weeks Rust engineering, low ongoing infra cost <\$500/mo for 10k WS connections; ROI > 10x because it unblocks MVP reliability, `G-01`, and `G-14` simultaneously).
- **L4 Score:** `R-01/A` = Impact 9, Conf 8, Urgency 9, Effort 6, Risk 4 → **Value 27.0 (PROVEN PRIORITY)**.
- **L5 Verify (Assumptions & Tests):**
  - *Assumption A-R01-1 (Kill-Switch: No):* Adding `PeerStatus`/`DeliveryFailed` to `ap-relay` does not break unmodified `aac listen` clients (because only the Fill Executor sends `PeerStatus` / consumes `DeliveryFailed`).
  - *Tier 1 Test (4 hours):* Compile `ap-relay` locally, add `PeerStatus` handler, connect stock `aac listen v0.11.0`, verify zero protocol errors.
- **L6 Obstacles & Mitigations:**
  - *Critical:* Users must configure `aac listen --relay wss://relay.grokbot.com` (or equivalent) instead of default `wss://ap.lesspassword.dev`.
  - *Mitigation:* Bake the exact `--relay` flag into the one-line copyable command on the Connect card (`R-03/A`).
- **L7 Monitor & Rollback:**
  - *Gate:* Relay handles 1,000 simulated WS connections with p95 frame latency < 50 ms and enforces `65,535 B` payload cap.
  - *Rollback:* Option A — switch `relay_url` config back to unmodified `ap-relay` and fall back to `R-01/B` (`user_client_online: null`).

---

### `[R-02]` Trust Boundary & Fill Execution (`A-1`, `ADR-2`, `G-09`, `G-10`)

- **L1 Capture:**
  - *Original:* Run a Grok Bot Fill Executor (F1) isolated from the agent Shell to type credentials via CDP while maintaining zero secret exposure to the model.
  - *Reframed:* Prove and enforce a hard cryptographic/OS isolation boundary around both the Fill Executor AND the box browser's CDP control plane before writing feature code.
  - *Confidence:* MEDIUM (depends on SpaceXSI's actual box-browser container architecture — `A-1` is still unvalidated).
- **L2 Validate (5-Whys):**
  1. *Symptom:* Unlike 1Password (extension fills directly), Bitwarden F1 routes plaintext credentials through Grok Bot's Fill Executor.
  2. *Pattern:* Plaintext enters the box browser via CDP/content script.
  3. *Structural:* If the agent's Shell shares a network namespace or filesystem with the browser's CDP port (`localhost:9222`), a prompt-injected agent can attach a DOM listener and exfiltrate passwords (`G-09`).
  4. *Systemic:* "Box" environments for computer-use agents are typically built for convenience (agent + browser co-located in one container).
  5. *Incentive:* Splitting browser control plane from agent Shell adds infra complexity, so teams often overlook CDP as a secret-exfiltration channel.
  - *Root Cause Hypothesis H1 (85%):* CDP isolation (`A-1` / `G-09`) is the single highest-stakes kill-switch in the entire spec.
- **L3 Map (Constraints & Framings):**
  - *Framing A (`R-02/A`, Gate-0 Spike ⭐):* Run a 3-day architecture spike on the real Grok Bot box topology to verify CDP isolation (`T-SEC-05b`) and host-side Fill Executor placement (`T-SEC-05`).
  - *Framing B (`R-02/B`, Structural):* Implement F1 Fill Executor behind `FillBackend` interface with host-only CDP socket proxy, `PR_SET_DUMPABLE=0`, `mlock`, zeroize-on-drop, and DPA disclosure.
  - *Framing C (`R-02/C`, Blocked):* Wait for Bitwarden extension API (`#167`).
- **L3.5 Terrain Assessment:**
  - `R-02/A` = **SHORTCUT** (3 days, <\$5K; prevents \$100K+ sunk cost if `A-1` is false).
  - `R-02/B` = **BRIDGE** (3–4 weeks engineering + security review; conditional on `R-02/A` = GO).
- **L4 Score:**
  - `R-02/A`: Impact 10, Conf 8, Urgency 10, Effort 3, Risk 3 → **Value 88.9 (QUICK WIN — DO FIRST)**.
  - `R-02/B`: Impact 10, Conf 7, Urgency 9, Effort 7, Risk 6 → **Value 15.0 (PROVEN PRIORITY)**.
- **L5 Verify (Assumptions & Tests):**
  - *Kill-Switch Assumption `A-1`:* Agent Shell cannot reach browser CDP, `/proc/<browser_pid>`, or Fill Executor memory.
  - *Tier 2 Test (3 days):* Red-team spike executing `T-SEC-05` and `T-SEC-05b` against a prototype box.
  - *Gate 0:* **GO** = 0 secret-exfiltration paths from Shell; **NO-GO** = Shell can attach to CDP or read browser memory → **STOP** F1 implementation and either re-architect box browser isolation or pivot to Interim Plan (`ADR-6`).
- **L6 Obstacles & Mitigations:**
  - *Critical:* Post-fill username reflection by destination sites (`G-10`) breaks naive `T-SEC-01` assertions; DPA/legal sign-off (`G-13`) required for transient plaintext.
  - *Mitigation:* Already scoped in v2 (`G-10` distinguishes Grok Bot outputs vs out-of-band site echoes); start legal/DPA review in parallel with Gate 0.
- **L7 Monitor & Rollback:**
  - *Rollback:* Global kill switch `credential_provider_bitwarden = false` (<5 min) immediately halts new requests and zeroizes all in-memory grants.

---

### `[R-03]` UserClient UX & The CLI Onboarding Cliff (`A-3`, `D-2`, `R-7`)

- **L1 Capture:**
  - *Original:* PRD sets target `Connect completion rate >= 70%` and Persona 1 wants to "connect once from phone/desktop", while `A-3` confirms only `aac listen` CLI TUI exists today.
  - *Reframed:* Eliminate the mismatch between consumer-grade KPIs/UX expectations and the CLI-only reality of `aac listen v0.11.0`, while designing a friction-minimized onboarding flow for technical early adopters.
  - *Confidence:* HIGH (verified via `bitwarden/agent-access#166` and `#165`).
- **L2 Validate (5-Whys):**
  1. *Symptom:* General Bitwarden users will fail to complete Connect (likely <15% completion, far below the 70% PRD target).
  2. *Pattern:* Connecting requires installing `bw` CLI, logging in, unlocking (`BW_SESSION`), installing `aac`, running `aac listen --relay ...` in a persistent terminal, and pasting a 129-char PSK token.
  3. *Structural:* Bitwarden has not integrated Agent Access into its Desktop, Mobile, or Browser apps (`#166`).
  4. *Systemic:* `aac listen` uses a `ratatui` TUI that panics under background daemons (`systemd`/`launchd`, `#163`) and has no Linux ARM64 binary (`#165`).
  5. *Incentive:* Spec v1 mirrored 1Password's consumer-ready KPIs (`>= 70%`) before discovering `A-3` was false.
  - *Root Cause Hypothesis H1 (90%):* Treating MVP as a general-consumer launch guarantees failure on adoption metrics and support load (`< 5 tickets / 100 connections`).
- **L3 Map (Constraints & Framings):**
  - *Framing A (`R-03/A`, Structural Scope + UX Shortcut ⭐):* Explicitly position MVP as **"Bitwarden Connect (Developer / Technical Beta)"**; provide a one-command copyable launcher on the Connect card (`aac listen --relay wss://...`), OS/arch pre-check (flagging Linux ARM64), instant token format validation in the secure field, and a live companion card showing `goal`/`reason` (`R-7`). Re-baseline MVP target to `>= 70% among opted-in CLI users` (not all Bitwarden users).
  - *Framing B (`R-03/B`, Big Bet — P2/P3):* Build/sponsor a lightweight open-source cross-platform system-tray wrapper around `aac` (macOS menu bar / Windows tray / Linux desktop notifications) if Bitwarden hasn't shipped `#166` within 6 months.
  - *Framing C (`R-03/C`, Avoid):* Roll out to 100% of general Bitwarden users with CLI-only setup.
- **L3.5 Terrain Assessment:**
  - `R-03/A` = **SHORTCUT** (2–3 days UI/copy/product positioning; prevents launch failure & support flood).
  - `R-03/B` = **CONDITIONAL** (4–6 weeks; only build if Beta demand is strong AND Bitwarden `#166` remains unscheduled).
- **L4 Score:**
  - `R-03/A`: Impact 8, Conf 8, Urgency 8, Effort 3, Risk 2 → **Value 85.3 (QUICK WIN)**.
  - `R-03/B`: Impact 9, Conf 6, Urgency 7, Effort 7, Risk 5 → **Value 10.8 (BIG BET — DEFER TO POST-BETA)**.
- **L5 Verify (Assumptions & Tests):**
  - *Assumption A-R03-1:* Technical Bitwarden users can complete `bw` + `aac listen` + PSK pairing in < 5 minutes with the guided Connect card.
  - *Tier 1 Test (4 hours):* Timed dogfooding with 5 technical users (macOS, Linux x86_64, Windows) using `aac listen --provider example` and a mock Connect card.
  - *Gate:* Median time-to-connect <= 5 min, completion >= 80% in dogfood cohort.
- **L6 Obstacles & Mitigations:**
  - *Non-Critical:* Users accidentally paste 129-char PSK token or `BW_SESSION` into chat (`R-8`, `G-07`).
  - *Mitigation:* Chat ingress regex scrubber (`SEC-5` / `T-SEC-03`) + clear visual cue on the Connect card secure input.
- **L7 Monitor & Rollback:**
  - *Metrics:* Card-shown → token-submitted drop-off, `PAIRING_FAILED` rate, median time-to-connect, support tickets per 100 connections.

---

### `[R-04]` MVP Scope Slicing & Feature Right-Sizing (`G-02`, `G-03`, `G-12`, `FR-17`, `NFR-7`)

- **L1 Capture:**
  - *Original:* Spec puts TOTP (`FR-17`) in P2 while demanding 10k-connection sharding (`NFR-7`) and full multi-step login support in MVP.
  - *Reframed:* Re-slice MVP to pull in high-impact, low-effort wins unlocked by v2 research (TOTP RFC 6238 fill) and trim premature MVP over-engineering (10k-connection horizontal sharding).
  - *Confidence:* HIGH (verified `G-03`: `bitwarden.rs` already returns `login.totp` verbatim on Free accounts!).
- **L2 Validate (5-Whys):**
  1. *Symptom:* Many real-world logins (GitHub, AWS, Cloudflare, X, Stripe) require TOTP 2FA immediately after password submit; without TOTP, MVP fails on the exact accounts technical users care about most!
  2. *Pattern:* Spec v1 deferred TOTP to P2 assuming TOTP required Bitwarden Premium or protocol changes (`Open Q #8`, `A-9`).
  3. *Structural:* `G-03` proved `aac listen` already sends raw `login.totp` in Protocol v0 on **Free** accounts.
  4. *Systemic:* Computing RFC 6238 TOTP in the Fill Executor is ~50 lines of standard library / vetted crate code (`totp-rs` / `otpauth`) with zero protocol dependency (`D-3` is NOT required for TOTP!).
  - *Root Cause Hypothesis H1 (95%):* Keeping TOTP in P2 unnecessarily cripples MVP utility for technical users when the incremental effort is ~2–3 days.
- **L3 Map (Constraints & Framings):**
  - *Framing A (`R-04/A`, Quick Win ⭐):* Promote `FR-17` (`mode: "totp_only"`, strict classifier for `otpauth://`, bare Base32, 6–8 digit code, fail-closed on unknown/unsupported `steam://`) from P2 into **MVP** (or MVP+1 Fast-Follow behind the same flag).
  - *Framing B (`R-04/B`, Quick Win ⭐):* Right-size MVP `NFR-7` from "10k connections per region + horizontal sharding" to "500–1,000 connections single-region for Technical Beta" (keep shard-friendly `connection_id` keying in schema so scaling later is a Two-Way Door). Document `aac v0.11.0` limitations (`uris[0]` multi-URI, ambiguous→not_found) in release notes rather than blocking MVP.
  - *Framing C (`R-04/C`, Blocked):* Pull `RequestBitwardenSaveLogin` (P2 writes) into MVP — impossible without `D-3`.
- **L3.5 Terrain Assessment:**
  - `R-04/A` = **SHORTCUT** (2–3 days engineering; unlocks 2FA-protected logins for 100% of Free & Paid Bitwarden users).
  - `R-04/B` = **SHORTCUT** (1 day spec update; saves 2–3 weeks of premature distributed-systems sharding work in MVP).
- **L4 Score:**
  - `R-04/A`: Impact 8, Conf 9, Urgency 6, Effort 3, Risk 2 → **Value 72.0 (QUICK WIN)**.
  - `R-04/B`: Impact 8, Conf 9, Urgency 8, Effort 2, Risk 2 → **Value 144.0 (QUICK WIN)**.
- **L5 Verify:**
  - *Tier 1 Test (2 hours):* Verify `aac listen` with a Free Bitwarden account storing bare Base32 and `otpauth://` TOTP seeds returns `login.totp` verbatim, and unit-test RFC 6238 + fail-closed classifier (`AC-9.1..9.3`).
- **L6 Obstacles & Mitigations:**
  - *Non-Critical:* Clock skew between Fill Executor and TOTP server; `< 3 s` remaining in window.
  - *Mitigation:* NTP-synced executor host + wait-for-next-window rule (`E-8`, `AC-9.3`).
- **L7 Monitor & Rollback:**
  - *Metric:* `fill_submitted` rate on TOTP-protected test flows; `TOTP_UNAVAILABLE` rate.

---

### `[R-05]` Headless Routines & Shared Bot Operations (`A-8`, `ADR-5`, `ADR-6`, `US-12`)

- **L1 Capture:**
  - *Original:* Headless bots need API/chat machine secrets in headless runs, and task automation bots need site logins; Agent Access requires human approval per request.
  - *Reframed:* Decouple headless machine-secret delivery from human-approved website logins so shared bot workflows get immediate value without weakening `SEC-2`.
  - *Confidence:* HIGH (verified Bitwarden Secrets Manager free tier: 2 users, 3 projects, 3 machine accounts).
- **L2 Validate (5-Whys):**
  1. *Symptom:* Headless routines calling Bitwarden Agent Access will stall and hit `APPROVAL_TIMEOUT` (180 s).
  2. *Pattern:* Humans are not sitting at a terminal running `aac listen` when cron routines fire.
  3. *Structural:* Agent Access is intentionally human-in-the-loop (`SEC-2`); machine secrets (shared bot/API tokens) are not website logins.
  4. *Systemic:* Conflating website logins and machine secrets under one Bitwarden integration delays immediate headless operational needs to P3.
- **L3 Map (Constraints & Framings):**
  - *Framing A (`R-05/A`, Parallel Proven Priority ⭐):* Execute `ADR-5` (Bitwarden Secrets Manager free tier + `bws` env injection for shared bot/API secrets) as an **independent, low-effort parallel track** rather than waiting for P3.
  - *Framing B (`R-05/B`, Conditional Bridge):* For website-login routines (`US-12`), enforce `requires_human_approval: true` warnings at routine creation (`AC-12.4`) and allow users to schedule routines during active hours or receive a push/chat notification before the 180 s window starts.
  - *Framing C (`R-05/C`, Avoid):* Add Grok Bot-side auto-approve caching — **FORBIDDEN** (violates `SEC-2`, turns Grok Bot into a standing credential holder).
- **L3.5 Terrain Assessment:**
  - `R-05/A` = **BRIDGE** (3–5 days; uses production-ready Bitwarden Secrets Manager GA product, zero dependency on alpha `agent-access`).
- **L4 Score:**
  - `R-05/A`: Impact 8, Conf 9, Urgency 7, Effort 4, Risk 3 → **Value 42.0 (PROVEN PRIORITY)**.
  - `R-05/B`: Impact 7, Conf 7, Urgency 6, Effort 4, Risk 4 → **Value 18.4 (PROVEN PRIORITY)**.
- **L5 Verify:**
  - *Tier 1 Test (3 hours):* Activate Bitwarden Secrets Manager free tier on the shared bot org (confirm free-plan compatibility), create 1 machine account, test `bws run` env injection into a local script without exposing secrets to LLM output.

---

### `[R-06]` Upstream Risk, Protocol Governance & Multi-Provider Leverage (`R-1`, `G-02`, `G-04`, `G5`)

- **L1 Capture:**
  - *Original:* `bitwarden/agent-access` is at `v0.11.0` (Mar 2026), last commit Aug 2026, with critical open bugs (`#161` hang, `#162` reboot desync, `bitwarden.rs` `uris[0]` & `bw get item` ambiguity).
  - *Reframed:* Insulate Grok Bot from upstream alpha stagnation while preserving multi-provider extensibility (Dashlane, KeePassXC, future Bitwarden v1).
  - *Confidence:* HIGH (commit history and open issues verified in `G-04`).
- **L2 Validate (5-Whys):**
  1. *Symptom:* Key acceptance criteria (`AC-3.5` ambiguous, `AC-4.6` locked, multi-URI `SEC-7`) fail against stock `aac v0.11.0`.
  2. *Pattern:* Upstream `bitwarden/agent-access` has had no feature/protocol commits for >3 months.
  3. *Structural:* Relying passively on upstream fixes creates unbounded schedule risk.
  4. *Systemic:* Open-source alpha projects often stall until a major integrator (like SpaceXSI/Grok Bot) contributes PRs or establishes a partnership.
- **L3 Map (Constraints & Framings):**
  - *Framing A (`R-06/A`, Big Bet):* Submit targeted upstream PRs to `bitwarden/agent-access` (Apache-2.0): (1) `bw list items --search` for real ambiguity/locked detection (`G-02`), (2) return matched URI instead of `uris[0]` (`G-02`), (3) fix `#161` hang and `#162` reboot desync, (4) propose `PeerStatus` / `purpose` field for v1. Maintain a pinned SpaceXSI fork of `ap-client`/`ap-relay` as fallback.
  - *Framing B (`R-06/B`, Proven Priority ⭐):* Keep `CredentialProvider` (`FR-23`) and `AgentAccessTransport` (`R-1`) cleanly abstracted so any Agent Access-compatible provider (e.g., Dashlane, which already contributed to the protocol) plugs in with minimal glue.
- **L3.5 Terrain Assessment:**
  - `R-06/B` = **BRIDGE** (1 week architectural discipline during MVP; high strategic ROI).
  - `R-06/A` = **BRIDGE** (1–2 weeks Rust PRs; de-risks `G-02` and builds Bitwarden partnership goodwill for `D-6` trademark clearance).
- **L4 Score:**
  - `R-06/B`: Impact 8, Conf 8, Urgency 6, Effort 4, Risk 3 → **Value 32.0 (PROVEN PRIORITY)**.
  - `R-06/A`: Impact 8, Conf 6, Urgency 7, Effort 6, Risk 5 → **Value 11.2 (BIG BET)**.
- **L5 Verify:**
  - *Tier 1 Test (2 hours):* Open a partnership/maintainer outreach thread on `bitwarden/agent-access` (or via Bitwarden developer relations alongside `10-interim-and-feature-request.md`) to gauge responsiveness before investing in upstream PRs vs a SpaceXSI fork.
