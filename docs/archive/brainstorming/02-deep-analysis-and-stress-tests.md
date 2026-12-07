# Deep Analysis: Personas, Pre-Mortem, Threat Stress-Testing & UX Friction

> **Historical — not maintained.** Moved from `docs/brainstorming/02-deep-analysis-and-stress-tests.md` to the [archive](../README.md) on 2026-12-07. It records the state when it was written and is not updated; use the [documentation hub](../../README.md) for current documents.

> **Frameworks Applied:** 5W1H, JTBD, HMW, Murder Board / Pre-Mortem (Inversion), Six Thinking Hats, Force Field Analysis, SCAMPER  
> **Inputs:** `bitwarden-grokbot/` spec pack v2 (`02`–`11`)

---

## 1. Stakeholder & Persona Deep Dive (5W1H + JTBD + HMW)

### 1.1 Problem Framing (5W1H)
- **Who:** Bitwarden users on Grok Bot (initially technical early adopters like Oleksandr running `aac listen`, plus autonomous bots like Salir and Marketing - Distro Bot).
- **What:** Cannot use Bitwarden as a native, zero-LLM-exposure credential provider; forced to choose between unsafe copy-paste, repetitive Secure Forms, or duplicating logins into Grok Bot Vault.
- **When:** Every time an agent encounters a username/password (or TOTP) sign-in page for an existing account stored in Bitwarden, or registers a new account.
- **Where:** Inside Grok Bot's `cursor.keychain` tool layer, the isolated Fill Executor, the box browser, and the user's Bitwarden UserClient (`aac listen` CLI today).
- **Why:** 1Password users already enjoy seamless Agentic Autofill; Bitwarden has a massive open-source/developer user base (and the owner's own org); Bitwarden's official MCP server leaks secrets to the model (unacceptable).
- **How (Today):** Manual web-vault login via Vault fill refs for Salir org; `Vault save kind:"login"` for Distro Bot; no native Bitwarden provider.

### 1.2 Jobs To Be Done (JTBD) & Hidden Friction by Persona

| Persona | Core JTBD ("When I..., I want to..., so I can...") | Functional / Emotional / Social Need | Unaddressed Friction in Current Spec |
|---------|-----------------------------------------------------|--------------------------------------|--------------------------------------|
| **Technical Owner (Oleksandr / Beta Cohort)** | When my agent hits a login wall, I want to approve the exact Bitwarden item from my own machine without exposing my vault to the LLM, so I keep Bitwarden as my single source of truth. | *Functional:* Fast, reliable login including 2FA.<br>*Emotional:* Confidence that secrets never touch LLM context. | **1.** TOTP is deferred to P2, breaking 2FA logins on GitHub/AWS/Cloudflare.<br>**2.** Multi-URI items fail `SEC-7` (`G-02`).<br>**3.** Must keep a terminal window open running `aac listen` (`#163`, `#166`). |
| **Mainstream Bitwarden User** | When I connect Bitwarden to Grok Bot, I want a 2-click OAuth/app-approval flow like 1Password, so I don't have to touch a terminal. | *Functional:* Zero-CLI setup.<br>*Emotional:* Familiar, trustworthy Bitwarden UI. | **Severe mismatch:** Spec PRD targets `>= 70%` connect rate, but `aac listen` CLI + `bw` CLI + 129-char PSK token will cause >80% abandonment for non-developers. |
| **Autonomous Agent / Routine** | When I need to sign into a site during a task, I want deterministic routing and fast error codes, so I can complete the task or fall back cleanly. | *Functional:* Clear `next_action`, no 180 s black-hole hangs. | **1.** Without self-hosted relay presence (`G-01`), offline UserClient looks identical to slow human.<br>**2.** `aac v0.11.0` maps both "ambiguous" and "locked" to `NotFound` (`G-02`), causing agents to give up or fall back to Secure Form instead of asking the user to unlock or narrow keywords. |
| **Security Reviewer** | When reviewing F1 Fill Executor, I want mathematical/OS proof that a prompt-injected agent cannot steal credentials from memory, CDP, or screenshots. | *Functional:* Verifiable `INV-1..10`, zero-leak canary.<br>*Social:* Defensible threat model for SpaceXAI & DPA. | **1.** CDP isolation (`G-09`) is an unvalidated assumption (`A-1`).<br>**2.** `aac listen`'s built-in `ApprovalCache` (`AutoApprove { minutes }`) can silently weaken `SEC-2` on the user's side.<br>**3.** Multi-tenant Fill Executor becomes a high-value target holding live plaintext for many users. |
| **SpaceXAI Platform / On-Call** | When operating Bitwarden Connect in production, I want clear SLIs, bounded blast radius, and low support volume (`< 5 tickets / 100 connections`). | *Functional:* Observable relay + executor, kill switch. | **1.** Operating a custom fork of alpha `ap-relay` adds on-call burden.<br>**2.** Upstream bugs (`#161` hang, `#162` reboot desync) will generate support tickets that look like Grok Bot bugs. |

### 1.3 Actionable "How Might We" (HMW) Prompts
1. *HMW* prove CDP & Fill Executor isolation (`A-1` / `G-09`) in 3 days before committing weeks of engineering?
2. *HMW* make the CLI-only `aac listen` onboarding feel effortless for technical beta users without over-promising to mainstream consumers?
3. *HMW* unblock 2FA-protected logins (TOTP) in MVP using data `bitwarden.rs` already returns (`G-03`)?
4. *HMW* protect Grok Bot from upstream `bitwarden/agent-access` stagnation without taking on a massive custom protocol maintenance burden?
5. *HMW* give Salir headless machine-secret access *now* without compromising the human-in-the-loop invariant (`SEC-2`)?

---

## 2. Pre-Mortem & Murder Board (Inversion Analysis)

> **Premise:** *It is June 2027 — six months after launching Bitwarden native integration in Grok Bot. The initiative has been rolled back or quietly deprecated. Why did it fail?*

### Attack Phase: 6 Fatal / Severe Failure Modes

| # | Failure Scenario (Pre-Mortem) | Category | Severity | Survival Assessment & Rebuild Mitigation |
|---|-------------------------------|----------|----------|------------------------------------------|
| **MB-1** | **The CDP Side-Channel Incident:** A security researcher (or prompt-injected webpage) uses the agent's Shell tool to connect to `localhost:9222` (or read the Chromium profile / inject a keylogger extension) on the box, capturing plaintext passwords as F1 types them. `T-SEC-01` passed only because the test didn't simulate a Shell-to-CDP attack. | Security / Arch | **FATAL** | **Addressable via Gate 0 (`R-02/A`):** Mandatory pre-MVP red-team spike verifying host-only CDP socket isolation (`T-SEC-05b`). If box topology cannot isolate CDP from Shell, **do not ship F1**. |
| **MB-2** | **The 12% Connect Rate Death Spiral:** Product ships Bitwarden Connect to general users; 85% bounce on the Connect card because they don't know what `bw` CLI or `aac listen` is, or their terminal closes and breaks the connection. Support tickets hit 40 per 100 connections (8x the `< 5` target). | UX / Adoption | **FATAL** | **Addressable via `R-03/A`:** Label MVP explicitly as **"Bitwarden (CLI Beta)"**, gate behind opt-in beta + technical onboarding wizard with one-line copyable command, and defer general-consumer rollout until Bitwarden ships `#166` (or `R-03/B` tray wrapper). |
| **MB-3** | **Upstream Abandonment & Silent Breakage:** `bitwarden/agent-access` stays frozen at `v0.11.0` (or ships a breaking `v1` rewrite with zero migration path). Meanwhile, `#162` (reboot desync) and `G-02` (`uris[0]` false rejects on AWS/Google/Microsoft multi-URI logins) cause 30% of real-world fill attempts to fail. | Vendor / Protocol | **HIGH** | **Addressable via `R-06/A` + `R-01/A`:** Pin protocol `v0` behind `AgentAccessTransport`; submit upstream PRs for `G-02`/`#161`/`#162`; document multi-URI limitation clearly; evaluate maintaining a minimal SpaceXAI `ap-relay` + `aac` patch set if upstream stays silent. |
| **MB-4** | **The "2FA Brick Wall":** Users connect Bitwarden, approve their GitHub/AWS/Cloudflare password, Fill Executor submits it — and then every single login stops at the 2FA screen because TOTP was deferred to P2. Users conclude "Bitwarden integration doesn't actually sign me in" and go back to manual hand-off. | Scope / Product | **HIGH** | **Addressable via `R-04/A`:** Pull TOTP RFC 6238 fill (`FR-17`) into MVP! `G-03` proved it works on Free accounts with zero protocol changes (`D-3` not needed). |
| **MB-5** | **Legal / DPA Hold at Launch Gate:** Engineering finishes MVP, then SpaceXAI Legal blocks launch because (a) F1 handles third-party plaintext credentials in SpaceXAI RAM (unlike 1Password), requiring DPA/privacy policy updates (`G-13`), and (b) the UI designer used the Bitwarden shield SVG without trademark clearance (`D-6`). | Legal / Compliance | **MEDIUM-HIGH** | **Addressable immediately:** Start DPA/privacy review during Gate 0; enforce plain-text "Bitwarden" + generic key icon + trademark attribution in MVP UI (`§6.8`, `G-13`). |
| **MB-6** | **Multi-Tenant Fill Executor Blast Radius:** A memory-safety bug, debug log misconfiguration, or SSRF/RCE in a shared multi-tenant Fill Executor exposes transient plaintext credentials of *other* users currently mid-fill. | Security / Ops | **CRITICAL** | **Addressable via Architecture:** Write Fill Executor in **Rust** (memory-safe, native `ap-client` SDK, `zeroize` crate, no GC heap copies!), disable core dumps (`PR_SET_DUMPABLE=0`), and consider **per-box / per-user isolated executor sidecar** on the host rather than a giant shared multi-tenant process holding all users' live secrets. |

---

## 3. Second-Order Security & Threat-Surface Stress-Testing

Going **beyond** `G-01`–`G-21` in `11-gap-analysis-and-research.md`, here are **7 second-order threats** the spec should address before implementation:

1. **Multi-Tenant vs. Per-Session Executor Blast Radius (New Threat T-1):**
   - `NFR-7` proposes a horizontally sharded Fill Executor handling 10k connections per region. A single process holding decrypted Noise keys and live plaintext passwords for thousands of users is a crown-jewel target.
   - *Recommendation:* Run the Fill Executor in Rust with strict `zeroize` + `secrecy` types, and evaluate **per-box host-side sidecars** (1 executor instance per active user box) so a compromise of one box's executor never touches another user's Noise keys or credentials.
2. **Malicious Page DOM / JS Exfiltration During Fill (New Threat T-2):**
   - `SEC-6` verifies exact origin (`https://target.com`), and `SEC-13` prevents prompt injection from requesting credentials for *other* domains. However, what if `target.com` itself has an XSS or a malicious third-party analytics script (e.g., FullStory / session replay) recording `<input>` events?
   - *Assessment:* Inherent to any browser autofill (including 1Password), *except* that if Fill Executor types into a non-password field by mistake (bad form-field heuristic on an SPA), a password could be typed into a visible search/comment box and captured in screenshots or sent in a GET query!
   - *Recommendation:* Add a **strict input-type invariant** in `FillCredential` (§6.5 step 4): NEVER type `password` into an `<input>` whose computed `type` is not `"password"` (unless explicitly verified as a known toggleable password field, and never into `type="search"` or `<textarea>`).
3. **User-Side `ApprovalCache` Silently Weakening `SEC-2` (New Threat T-3):**
   - `G-04` discovered `aac listen` already has an in-memory `ApprovalCache` (`AutoApprove { minutes }`). If a user enables "Auto-approve for 30 minutes" in `aac listen`, a prompt-injected agent could silently request multiple logins within that window without the user noticing.
   - *Recommendation:* Keep Grok Bot's own rate limits (`NFR-6`: max 3 pending, max 20/hr), strict active-tab host binding (`SEC-13`), and always emit the visible companion chat card + audit log entry even if `UserClient` responds in <100 ms (auto-approved).
4. **Companion Card UI Redress / Phishing via `goal`/`reason` (New Threat T-4):**
   - `SEC-14` mandates plain text (no markup/links) for `goal` and `reason`. Still, a prompt-injected agent could write a deceptive `reason` like *"URGENT: Your Bitwarden session expired, approve to prevent data loss"* while actually requesting a banking login.
   - *Recommendation:* In the companion card (`§6.8`), visually separate **system-verified fields** (bold `website` origin from the validated URL, e.g., `accounts.example.com`) from **agent-supplied text** (muted/quoted `Agent note: "..."` labeled as AI-generated).
5. **DB Backup / Snapshot Rollback Causing Silent Noise Desync (New Threat T-5):**
   - `provider_connection.noise_state_enc` stores the ratcheting `PersistentTransportState` (rekey counter). If Grok Bot's primary DB is restored from a point-in-time backup, `recv_rekey_counter` rolls back, triggering `Desynchronized` (`E-11`, `G-11`) across all active connections simultaneously.
   - *Recommendation:* Document this in the on-call runbook (`§9.8`): a DB point-in-time restore requires users to re-pair (since PSK is deleted per `ADR-3`), and Grok Bot should batch-notify affected users cleanly rather than flooding logs with `PROTOCOL_ERROR`.
6. **Screenshot / Accessibility-Tree Timing Race During Fill (`INV-9`) (New Threat T-6):**
   - `§6.5` step 7 sets a `"fill-in-progress"` flag so screenshot/DOM hooks blank form fields. What if `computerUse` has an in-flight screenshot captured 50 ms *after* `FillCredential` finishes typing but *before* the browser navigates away (especially when `submit: false` or when submit fails with `submitted: false`)?
   - *Recommendation:* Keep password inputs masked (`type="password"` renders dots anyway) and ensure the screenshot hook masks `input[type="password"]` *unconditionally* (not only during `fill-in-progress`) and strips `value` attributes of password fields from all DOM snapshots permanently.
7. **Rust vs. GC Language for Fill Executor (`INV-3`, `T-SEC-09`) (New Threat T-7):**
   - If the Fill Executor is written in Node.js/Go/Python/Java, garbage collection and string interning make `T-SEC-09` ("canary not present in process memory within 5 s") notoriously flaky or impossible to guarantee.
   - *Recommendation:* Explicitly mandate **Rust** for the Fill Executor (it directly embeds `bitwarden/agent-access` Rust crates `ap-client`/`ap-noise` without FFI/WASM serialization overhead AND supports deterministic `zeroize` + `mlock`!).

---

## 4. Six Thinking Hats Evaluation

| Hat | Perspective | Key Insights on Bitwarden Spec v2 |
|-----|-------------|-----------------------------------|
| ⚪ **White (Facts)** | Data & verified evidence | Spec v2 resolved 21 gaps (`G-01`–`G-21`). Verified: `ap-relay` is Apache-2.0 but non-prod; `aac listen` is CLI-only (`#166`), stalled since Aug 2026; Free accounts work for logins AND raw `login.totp` (`G-03`); 1Password already integrates natively with Grok Bot. |
| ❤️ **Red (Emotions)** | Gut reaction & user feelings | Excitement from open-source/privacy-minded developers who refuse to switch to 1Password; anxiety from security reviewers about F1 plaintext transit; frustration from non-technical users if handed a CLI-only setup. |
| ⚫ **Black (Risks)** | Dangers & flaws | CDP isolation (`G-09`) is an existential security risk if unverified. Upstream `agent-access` stagnation (`G-04`) could strand the integration. Missing TOTP in MVP will make real-world logins fail on 2FA sites. |
| 💛 **Yellow (Benefits)** | Value & upside | Unlocks Bitwarden's huge open-source & enterprise user base; zero vault-server integration needed (`A-4` covers US/EU/self-hosted/Vaultwarden for free); `CredentialProvider` + `AgentAccessTransport` positions Grok Bot as multi-provider ready (Dashlane, etc.). |
| 💚 **Green (Creativity)** | Unconventional alternatives | (1) Promote TOTP to MVP (`R-04/A`). (2) Use Rust for Fill Executor so `ap-client` embeds natively with deterministic `zeroize`. (3) Offer a one-click copyable `docker run` or `npx`/`brew` launcher for `aac listen` on the Connect card. (4) Unblock Salir headless secrets immediately via Bitwarden Secrets Manager (`ADR-5`). |
| 🔵 **Blue (Process)** | Governance & next steps | Gate 0 (CDP isolation spike + legal/DPA kickoff + Bitwarden maintainer outreach) MUST precede Phase 1 engineering. Every phase uses explicit GO/PAUSE/NO-GO gates. |

---

## 5. Force Field Analysis (Tug-of-War)

```
DRIVING FORCES (+) [Total: 21]                  RESTRAINING FORCES (-) [Total: 22]
──────────────────────────────────────────────────────────────────────────────────
Strong Bitwarden user demand (5)          → ←   CLI-only UserClient UX cliff (5)
1Password parity & multi-provider (4)     → ←   CDP & F1 plaintext trust surface (5)
Open Apache-2.0 protocol/relay (4)        → ←   Upstream alpha stagnation v0.11.0 (4)
Works on Free/EU/self-hosted (4)          → ←   No production Bitwarden relay (3)
Owner dogfooding & spec readiness (4)     → ←   Legal/DPA + Trademark clearance (3)
                                            ←   Missing P2 writes / TOTP in MVP (2)
──────────────────────────────────────────────────────────────────────────────────
```

**Strategic Leverage (Weakening Restraining Forces is higher ROI than pushing Driving Forces):**
1. **Weaken CLI UX cliff (5 → 2):** Narrow MVP explicitly to Technical Beta + guided one-line launcher (`R-03/A`).
2. **Weaken CDP/F1 risk (5 → 2):** Prove host-only CDP isolation in Gate 0 (`R-02/A`) + implement Fill Executor in Rust (`T-7`).
3. **Weaken Relay gap (3 → 1):** Self-host hardened Apache-2.0 `ap-relay` (`R-01/A`).
4. **Weaken Missing TOTP (2 → 0):** Pull TOTP RFC 6238 fill into MVP (`R-04/A`).

*Result:* Restraining forces drop from **22 → 11**, shifting the balance decisively to **21 vs. 11** in favor of a clean, safe Technical Beta launch.

---

## 6. SCAMPER Ideation on UX Friction & Adoption Barriers

| SCAMPER | Target Element | Concrete Idea | MVP or P2? |
|---------|----------------|---------------|------------|
| **S**ubstitute | Manual `aac listen` CLI flags | Substitute multi-step terminal instructions with a single OS-detected, copyable command (`aac listen --relay wss://relay.grokbot.com`) and a 1-click "Verify Relay Connection" button on the Connect card. | **MVP (`R-03/A`)** |
| **C**ombine | Connect card + OS/Arch check | Combine the Connect card with an automatic OS/architecture check that warns Linux ARM64 users upfront (`#165`) before they waste time looking for a release binary. | **MVP (`R-03/A`)** |
| **A**dapt | Tailscale / SSH onboarding | Adapt Tailscale's ephemeral CLI pairing UX: show a live "Listening for handshake..." spinner on the Connect card and auto-validate the 129-char PSK format client-side before submission. | **MVP (`R-03/A`)** |
| **M**odify | Companion approval card | Modify the companion card (`§6.8`) to visually separate system-verified `website_origin` from quoted AI-generated `reason`, plus a live countdown bar to the 180 s timeout. | **MVP (Threat T-4)** |
| **P**ut to other use | `bitwarden.rs` raw `login.totp` | Put the already-returned `login.totp` field (`G-03`) to immediate use in MVP via local RFC 6238 computation in the Rust Fill Executor — giving Free Bitwarden users native 2FA autofill! | **MVP (`R-04/A`)** |
| **E**liminate | Premature 10k-conn sharding | Eliminate multi-region horizontal sharding from MVP (`NFR-7`) while keeping `connection_id`-keyed DB tables; scale horizontally only when Beta exceeds 500 concurrent connections. | **MVP (`R-04/B`)** |
| **R**everse | Headless routine UX | Reverse the "routine fails silently after 180 s" flow: for attended routines, send a pre-flight ping ("Routine X wants to sign into Y — reply Ready when `aac listen` is open") *before* firing the 180 s approval timer. | **P2 (`R-05/B`)** |
