# MVP Scope Slicing, Phased Execution Roadmap & Owner Decision Register

> **Historical — not maintained.** Moved from `docs/brainstorming/03-mvp-slicing-roadmap-and-decisions.md` to the [archive](../README.md) on 2026-12-07. It records the state when it was written and is not updated; use the [documentation hub](../../README.md) for current documents.

> **Frameworks Applied:** Two-Way/One-Way Door, Now/Next/Later, Phased Decomposition (Layer 4.5), Tier-Based Testing (Layer 5), Decision Gates & Rollback Strategy (Layer 7)  
> **Date:** 2026-12-02

---

## 1. Two-Way Door vs. One-Way Door Classification

Calibrating decision rigor to reversibility prevents analysis paralysis on easy-to-change choices while protecting irreversible security and contract boundaries.

| Decision | Type | Why | Required Rigor |
|----------|------|-----|----------------|
| **CDP & Fill Executor Isolation (`A-1` / `G-09`)** | **One-Way Door (Type 1)** | A security breach via Shell-to-CDP password theft destroys user trust and creates regulatory/DPA liability. | Mandatory Gate 0 red-team spike (`T-SEC-05` / `T-SEC-05b`) + formal security sign-off before Phase 1. |
| **Tool Surface & `entry_id` Prefix (`bwg_`, `06-tool-contracts.md`)** | **One-Way Door (Type 1)** | Publicly consumed by `sign-in` / `vault` skills and agents; breaking changes require coordinated prompt/skill migrations. | Lock JSON Schemas + golden contract tests early; strictly additive changes to `FillCredential`. |
| **F1 Plaintext Transit Disclosure / DPA (`ADR-2`, `G-13`)** | **One-Way Door (Type 1)** | Legal/privacy commitment to users; cannot retroactively disclose after GA. | Legal review during Gate 0; explicit Connect card disclosure from Day 1. |
| **Fill Executor Language (Rust vs. Node/Go)** | **One-Way Door (Type 1)** | Switching later means rewriting `ap-client` bindings, `zeroize` guarantees, and CDP driver. | Choose **Rust** up front (native `ap-client` crate + deterministic `zeroize` for `T-SEC-09`). |
| **Self-Hosted `ap-relay` with `PeerStatus` (`R-01/A`)** | **Two-Way Door (Type 2)** | `relay_url` is configurable per connection (`FR-22`); can point to Bitwarden's managed relay later or fall back to unmodified `ap-relay` (`R-01/B`). | Ship fast behind `AgentAccessTransport`; no need to wait for Bitwarden SLA. |
| **Promoting TOTP RFC 6238 to MVP (`R-04/A`)** | **Two-Way Door (Type 2)** | Purely additive `mode: "totp_only"` in `FillCredential`, zero protocol/DB schema changes (`has_totp` already in `credential_grant`). | Pull into MVP (or MVP+1) immediately. |
| **MVP Scale Target (500–1k vs. 10k Sharded, `R-04/B`)** | **Two-Way Door (Type 2)** | Schema is already keyed by `connection_id`; horizontal sharding can be added when Beta approaches 500 concurrent connections. | Defer sharding to Post-Beta; save 2–3 weeks. |
| **Technical Beta Positioning & Copy (`R-03/A`)** | **Two-Way Door (Type 2)** | Feature-flagged (`credential_provider_bitwarden`), UI copy and opt-in cohort are trivially adjustable. | Ship as "Bitwarden (CLI Beta)" first; broaden when `#166` lands. |
| **Bitwarden Secrets Manager for shared bots (`R-05/A`)** | **Two-Way Door (Type 2)** | Independent product (`bws`), free tier, isolated from Agent Access login flow. | Validate and run in parallel now. |

---

## 2. Recommended MVP Scope Re-Slicing (Now / Next / Later)

Comparing Spec v2's current phase boundaries against our 7-layer analysis yields **four concrete scope adjustments**:

### NOW — Revised MVP (Technical Beta, Flagged Opt-In)
- **Keep from Spec v2 MVP:**
  - `CredentialProvider` abstraction (`FR-23`) + `AgentAccessTransport` wrapper (`R-1`)
  - `GetCredentialProviderStatus`, `RequestBitwardenConnect` (PSK token only), `SetBitwardenPreference`, `RequestBitwardenLogins`, `FillCredential` (`auto`, `username_only`, `password_only`)
  - Isolated **Rust** Fill Executor (F1 behind `FillBackend` with F2 slot) + host-only CDP isolation (`G-09`)
  - Self-hosted hardened `ap-relay` with `PeerStatus` / rate limiting (`R-01/A`, `G-01`, `G-14`)
  - Settings page (plain text "Bitwarden" + generic icon + trademark notice per `G-13`), Audit log (`FR-20`), Disconnect (`FR-13`), chat token redaction (`SEC-5`, `G-07`), all `T-SEC-*` hard gates
- **PULL INTO MVP (High-Value Additions):**
  1. **TOTP RFC 6238 Fill (`FR-17`, `R-04/A`):** `bitwarden.rs` already returns raw `login.totp` on Free accounts (`G-03`). Adding local RFC 6238 computation (~2–3 days in Rust) prevents MVP from failing on 2FA-protected developer sites (GitHub, AWS, Cloudflare).
  2. **Technical Beta Onboarding UX (`R-03/A`):** OS-detected one-line `aac listen --relay ...` command, Linux ARM64 warning (`#165`), client-side PSK format check, and visual separation of verified `website_origin` vs AI-generated `reason` on the companion card (Threat T-4).
  3. **Strict Password-Field Input-Type Guard (Threat T-2) & Permanent Password Masking (Threat T-6):** Never type passwords into non-password inputs; mask `input[type="password"]` unconditionally in screenshots/DOM snapshots.
- **TRIM / DEFER FROM MVP (Right-Sizing):**
  1. **Defer 10k-connection horizontal sharding (`NFR-7`, `R-04/B`):** Target 500–1,000 single-region connections for Technical Beta (keep `connection_id` partitioning ready).
  2. **Re-baseline Connect KPI (`§3.6`):** Change `Connect completion rate >= 70%` to **`>= 70% among opted-in CLI Beta users`** (and track general-audience connect rate only after native UserClient `#166` ships).
  3. **Document `aac v0.11.0` Known Limits (`G-02`):** Explicitly document single-URI (`uris[0]`) and `ambiguous`/`locked` → `CREDENTIAL_NOT_FOUND` degradation in Beta release notes while pursuing upstream PRs (`R-06/A`).

### PARALLEL TRACK (Independent of SpaceXSI Native Build)
- **Shared Bot Machine Secrets via Bitwarden Secrets Manager (`R-05/A`, `ADR-5`):** Activate free tier (2 users, 3 projects, 3 machine accounts) for shared bot/API headless tokens using `bws` env injection. Zero dependency on alpha `agent-access` or SpaceXSI engineering.

### NEXT — P2 (Post-Beta Expansion, 4–8 Weeks After MVP)
- **Upstream PRs (`R-06/A`):** Fix `bitwarden.rs` multi-URI & `bw list items` ambiguity (`G-02`), `#161` hang, `#162` reboot desync; propose `purpose` metadata & `PeerStatus` for `protocol-v1`.
- **Rendezvous-code pairing** with mandatory 6-hex fingerprint check (`FR-4`).
- **Multiple connections per user** (`FR-18`: "Personal" + "Shared bot").
- **Pre-flight attended routine pings** (`R-05/B`) so users can open `aac listen` before the 180 s timer starts.
- **`RequestBitwardenSaveLogin` (`FR-16`):** Only once upstream `D-3` (`credential-create`) ships.
- **Conditional (`R-03/B`):** If Beta demand is high AND Bitwarden `#166` has no ETA, evaluate a thin open-source desktop tray wrapper around `aac listen`.

### LATER — P3 (Enterprise & Ecosystem)
- **F2 Migration (`ADR-2`):** Switch `FillBackend` from F1 to Bitwarden's browser extension autofill once `#167` ships (eliminating plaintext transit through SpaceXSI infra).
- **Org/collection scoping & per-agent allow-lists (`FR-19`).**
- **Passkeys (WebAuthn assertion via UserClient)** & Bitwarden-side approval policy engine (`A-8`).
- **Third Provider Onboarding (`G5`, `R-06/B`):** Dashlane or KeePassXC via the shared `CredentialProvider` + `AgentAccessTransport` interfaces.

---

## 3. Phased Execution Plan, Validation Tiers & Decision Gates (Layers 4.5, 5 & 7)

**Sequencing Strategy:** *High-Risk First (Fail Fast)* at Gate 0 to validate the `A-1`/`G-09` kill-switch before committing Phase 1 engineering, followed by *Dependency-Driven* vertical slices.

```mermaid
flowchart LR
  G0["Phase 0 / Gate 0<br/>Kill-Switch Spikes<br/>(1 week)"] --> P1["Phase 1: Core Pipe<br/>Relay + Rust Executor +<br/>Keychain Tools (3 weeks)"]
  P1 --> G1{"Gate 1<br/>Security & E2E"}
  G1 -->|GO| P2["Phase 2: Dogfood &<br/>Technical Beta<br/>(2 weeks)"]
  G1 -->|NO-GO| R0["Rollback / Redesign"]
  P2 --> G2{"Gate 2<br/>Beta KPIs"}
  G2 -->|GO| P3["Phase 3: P2 Expansion<br/>& Upstream PRs"]
  G2 -->|PAUSE| INV["Investigate UX /<br/>Relay Friction"]
```

### Phase 0: Kill-Switch Validation & Alignment (Duration: 1 Week | Effort: ~5 eng-days)
- **Segments:**
  1. **Tier 2 Security Spike (`R-02/A`):** Prototype host-only CDP socket isolation on real Grok Bot box; run `T-SEC-05` & `T-SEC-05b` red-team checks.
  2. **Tier 1 Relay Spike (`R-01/A`):** Add `PeerStatus` frame to local `ap-relay`; verify stock `aac listen v0.11.0` compatibility.
  3. **Tier 1 TOTP Verification (`R-04/A`):** Confirm Free Bitwarden account + `aac listen` returns raw `login.totp` (Base32 & `otpauth://`).
  4. **Legal/DPA & Upstream Outreach (`G-13`, `R-06/A`):** Start SpaceXSI legal review for F1 transient plaintext DPA disclosure; contact Bitwarden `agent-access` maintainers regarding `#166`/`#167` roadmap and `D-6` trademark clearance.
- **Gate 0 (End of Week 1 — Owner: SpaceXSI Security Lead + Engineering Lead):**
  - ✅ **GO:** `T-SEC-05` & `T-SEC-05b` pass (0 Shell-to-CDP/memory exfil paths) AND Legal confirms DPA path is viable AND `ap-relay` `PeerStatus` works with stock `aac v0.11.0`.
  - ⏳ **PAUSE:** Box topology needs a 1–2 week CDP proxy refactor before Phase 1.
  - ❌ **NO-GO:** CDP cannot be isolated from agent Shell → **STOP F1**; remain on Interim Plan (`ADR-6`) + Secrets Manager (`R-05/A`) until Bitwarden ships F2 (`#167`).

### Phase 1: Core Pipe, Tools & Security Gates (Duration: 3–4 Weeks | Prerequisite: Gate 0 = GO)
- **Segments:**
  - `S1.1` Hardened self-hosted `ap-relay` with `PeerStatus`, rate limiting, `65,535 B` cap, Prometheus metrics (`R-01/A`).
  - `S1.2` Rust Fill Executor (`ap-client`, `zeroize`, `PR_SET_DUMPABLE=0`, CDP `Input.insertText` + Shadow DOM, strict password-input guard, RFC 6238 TOTP, independent `tokio::time::timeout` mitigating `#161`).
  - `S1.3` `CredentialProvider` abstraction (`FR-23`), DB schema (`§7.2`), KMS envelope encryption (`ADR-3`), `cursor.keychain` tools (`06-tool-contracts.md`), `sign-in` / `vault` skill updates, chat token redaction (`G-07`).
  - `S1.4` Connect card (CLI Beta wizard), companion approval card (verified origin vs AI reason), Settings page + Audit Log (`§6.8`), `login-lab` + Fake UserClient CI suite (`09-test-plan.md`).
- **Gate 1 (End of Phase 1 — Owner: Security Reviewer + QA Lead):**
  - ✅ **GO:** 100% MVP `T-*` tests green; `T-SEC-01` (0 canary leaks), `T-SEC-05/05b`, `T-SEC-06`, `T-SEC-07`, `T-SEC-09` pass; 1Password golden regression suite 100% green; 24 h rekey soak test passes.
  - ❌ **NO-GO:** Any `T-SEC-*` failure or 1Password regression → block Stage 0 rollout until fixed.

### Phase 2: Internal Dogfood & Opt-In Technical Beta (Duration: 2 Weeks | Prerequisite: Gate 1 = GO)
- **Rollout:** Stage 0 (Vault Owner + internal SpaceXSI team, sample vault → real vaults) → Stage 1 (opt-in Beta for users who express Bitwarden interest, capped at 500 connections).
- **Monitoring Frequency:** Daily for Week 1, twice-weekly for Week 2.
- **Baselines & Gate 2 (End of Week 2 of Beta — Owner: Product + Eng Lead):**

| Metric | Target (GO) | PAUSE (Investigate) | NO-GO (Rollback) |
|--------|-------------|---------------------|------------------|
| Secret leakage (`T-SEC-01` / prod canary) | **0** (hard gate) | N/A | **>= 1** → Immediate Kill (Option A) |
| CLI Beta connect completion rate | **>= 70%** | 45% – 69% | **< 45%** |
| Approval → Fill submitted rate (supported sites, incl. TOTP) | **>= 90%** | 75% – 89% | **< 75%** |
| Platform overhead (approval → submitted p95) | **<= 4 s** | 4 s – 8 s | **> 8 s** |
| Fallback to Secure Form task completion | **>= 95%** | 85% – 94% | **< 85%** |
| Support tickets per 100 connections | **< 5** | 5 – 12 | **> 12** |

### Rollback Playbook (Layer 7)
- **Option A — Immediate Kill (< 5 minutes):** Flip global feature flag `credential_provider_bitwarden = false`. Blocks all new requests, immediately zeroizes all in-memory grants in Fill Executor, routes `GetCredentialProviderStatus` cleanly to `onepassword` / `secure_form`. No DB rollback needed (all schema changes are additive).
- **Option B — Pause & Iterate (1 week):** Keep existing Beta connections working, disable `offer_connect:bitwarden` for new users while fixing onboarding copy, relay stability, or SPA fill heuristics.
- **Option C — Pivot (2+ weeks):** Sunset F1 Fill Executor if an unmitigable CDP/security flaw or upstream abandonment occurs; keep `CredentialProvider` abstraction (`FR-23`) for future providers and return users to `ADR-6` interim flows.

---

## 4. Open Decision Questions for the Owner (Owner & SpaceXSI)

Because this brainstorming pass ran autonomously, the following **7 explicit decisions** require Owner / SpaceXSI confirmation before Phase 1 begins:

| # | Decision Question | Recommended Default | Trade-Off / Impact | Owner |
|---|-------------------|---------------------|--------------------|-------|
| **D-Q1** | **Promote TOTP RFC 6238 (`FR-17`) into MVP?** | **YES (`R-04/A`)** — +2–3 days effort, unlocks 2FA logins for Free & Paid Bitwarden accounts with zero protocol dependency. | Leaving it in P2 causes MVP to stall on GitHub/AWS/Cloudflare 2FA prompts. | Owner / SpaceXSI PM |
| **D-Q2** | **Approve "Technical / CLI Beta" positioning & re-baselined KPIs?** | **YES (`R-03/A`)** — label as CLI Beta until Bitwarden `#166` ships; measure `>= 70%` connect rate on opted-in CLI users. | Launching to general consumers on `aac listen` risks <15% connect rate and support overload. | SpaceXSI PM |
| **D-Q3** | **Confirm Rust for Fill Executor & per-box vs. sharded topology?** | **Rust + per-box host-side sidecar** (or tightly isolated single-region service for Beta, deferring 10k sharding per `R-04/B`). | Rust eliminates GC memory-retention risks (`T-SEC-09`) and embeds `ap-client` natively. | SpaceXSI Eng / Sec |
| **D-Q4** | **Approve self-hosted hardened `ap-relay` with `PeerStatus` (`R-01/A`)?** | **YES** — baseline MVP on SpaceXSI-hosted Apache-2.0 `ap-relay` with `PeerStatus` + rate limiting. | Alternative (`R-01/B`) saves ~1 week but sacrifices `user_client_online` and causes 180 s hangs when offline. | SpaceXSI Infra |
| **D-Q5** | **Proceed with Gate 0 CDP isolation spike (`R-02/A`) before full commitment?** | **YES (mandatory)** — 3-day red-team test of `T-SEC-05` / `T-SEC-05b`. | Prevents building the entire stack on an unverified `A-1` isolation assumption. | SpaceXSI Security |
| **D-Q6** | **Kick off Bitwarden Secrets Manager free tier for shared bot secrets now (`R-05/A`)?** | **YES** — parallel independent track for shared bot/API headless secrets (`ADR-5`). | Unblocks shared headless workflows immediately without waiting for SpaceXSI or weakening `SEC-2`. | Owner |
| **D-Q7** | **Initiate SpaceXSI Legal/DPA review (`G-13`) + Bitwarden outreach (`D-6`, `#166`/`#167`) now?** | **YES** — attach `10-interim-and-feature-request.md` + `bitwarden-grokbot-spec.md`; use generic key icon + plain text "Bitwarden" in MVP until `D-6` signed. | Avoids last-minute legal/trademark block at Beta launch. | Owner / SpaceXSI Legal |
