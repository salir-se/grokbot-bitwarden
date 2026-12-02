# 11. Gap Analysis, Research Findings, and Spec Remediation

Date: 2026-12-02.
Historical scope: this chapter records the v1/v2 audit and recommendations. Its quoted defects and proposed fixes are not a current completion report. The v3 [resolution ledger](12-requirements-resolution.md) records remaining contradictions, adopted draft contracts, and production gates; in particular, fresh per-item human approval is not guaranteed by stock Agent Access v0.
**Dated supersession pointer (2026-12-02):** the user-requested [v4 extension profile](13-extension-autofill-profile.md), [ADR-016](../adr/0016-extension-backed-approved-item-autofill.md) and [revised delivery plan](../plan/pr-train-roadmap.md) replace the historical F1-first/host-plaintext placement discussed here. Keep this chapter's original source observations and findings as evidence; statements recommending F1 or claiming extension-fill availability are not the current delivery contract. The target receiver owns Agent Access decryption/transient items; host control remains opaque. Browser capability, key bootstrap, fresh approval, observation isolation and restore evidence remain gates, with no automatic F1 fallback. See the [static reference report](../analysis/extension-autofill-reference-analysis.md) for what the later artifact/Bell inspection did and did not verify.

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
- **Option A (Self-hosted SpaceXAI relay — recommended for MVP):** Since `ap-relay` is Apache-2.0 and not production-hardened anyway (see G-04), SpaceXAI should operate its own relay and add two backwards-compatible extensions: (1) a `PeerStatus(fingerprint) -> PeerStatusResponse { online: bool }` relay frame (or `DeliveryFailed { destination, reason: "offline" }` on `Send`), and/or (2) propose an E2E `ping`/`pong` `ProtocolMessage` upstream to `bitwarden/agent-access` v1.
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
- **License:** Apache License 2.0 (`LICENSE.txt`) — permissive for SpaceXAI to embed the SDK and self-host/harden `ap-relay`.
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
- **DPA / Privacy (Open Question #7):** Because ADR-2 F1 transiently handles plaintext credentials in Grok Bot's Fill Executor (unlike 1Password's extension-only fill), SpaceXAI's privacy policy / DPA must disclose ephemeral in-memory processing of third-party credentials (zero retention, zero logging, zero LLM exposure) before GA.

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
- Add relay-side rate limiting (per-IP WebSocket connection limit, per-fingerprint message rate limit, max payload size = `MAX_NOISE_MESSAGE_SIZE` 65,535 B) to SpaceXAI's self-hosted `ap-relay` requirements.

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
| **A-2** | Production Agent Access relay available | **FALSE today (G-04)** | Default `wss://ap.lesspassword.dev` is explicitly non-production (`ap-relay/README.md`). SpaceXAI must self-host hardened Apache-2.0 `ap-relay`. |
| **A-3** | Native desktop/mobile UserClient exists | **FALSE today (G-04)** | Confirmed by open issue #166 (2026-11-30). Only `aac listen` CLI TUI exists. MVP UX is CLI-only. |
| **A-4** | Grok Bot never contacts Bitwarden vault server | **CONFIRMED [V]** | Verified in `protocol-v0.md` and `bitwarden.rs`: vault server is strictly a UserClient (`bw`) concern. |
| **A-5** | 1Password uses Agentic Autofill via extension | **CONFIRMED [V]** | Verified via 1Password for Agents docs: 1Password browser extension injects credentials directly; LLM stays blind. |
| **A-6** | Bitwarden extension has no remote agent-fill API | **CONFIRMED [V]** | Confirmed by open issue #167 (2026-11-30) and Bitwarden native messaging docs (biometrics IPC only). ADR-2 F1 is required for MVP. |
| **A-7** | Agent Access v0 has no write operations | **CONFIRMED [V]** | `protocol-v0.md` §5.4 lists `credential-create`/`credential-update` as unimplemented open items. |
| **A-8** | No headless approval without Bitwarden policy engine | **PARTIALLY UPDATED [V]** | `listen.rs` has an interactive in-memory `ApprovalCache` (`AutoApprove { minutes }`), but no headless/CLI/persistent mode yet (issues #147–#149, #156, #163). |
| **A-9** | Free Bitwarden accounts work with `bw` & Agent Access | **CONFIRMED [V] (incl. TOTP!)** | `bitwarden.rs` uses `bw get item` (not `bw get totp`), so Free accounts work for logins AND raw `login.totp` extraction (G-03). |
| **A-10** | Bitwarden rate limits unverified | **RESOLVED [V] (G-14)** | Bitwarden does not publish numeric ceilings; returns `HTTP 429` without rate-limit headers. Irrelevant to Grok Bot directly (A-4), but SpaceXAI must add rate limits to its relay. |

### Open Questions (`03-prd.md` §3.9)

| # | Question | Research Resolution |
|---|----------|---------------------|
| 1 | Native Bitwarden UserClient (desktop/mobile) timeline? | No shipped UI or announced date; open request #166 (2026-11-30). Plan MVP around `aac listen`. |
| 2 | Production Bitwarden relay with SLA? | None today (`wss://ap.lesspassword.dev` is dev/demo only). Plan for SpaceXAI-hosted Apache-2.0 `ap-relay`. |
| 3 | Bitwarden browser extension external fill API? | Does not exist; open request #167 (2026-11-30). Keep ADR-2 F1 with F2 slot. |
| 4 | Approval policy for unattended routines? | In-TUI time-bounded `ApprovalCache` exists in `listen.rs`, but no headless/persistent policy yet (#147–#149, #163). Routines remain attended in MVP. |
| 5 | Multiple connections per user? | Keep MVP = 1 active, schema ready for N (no external blocker). |
| 6 | Connection scope (per user vs per bot)? | SpaceXAI product decision; MVP per-user with `agent_id` in audit log remains sound. |
| 7 | Legal/DPA acceptability of transient plaintext in Fill Executor? | SpaceXAI legal decision; requires explicit privacy/DPA disclosure (G-13) and strict adherence to `INV-1..10` + `G-09`. |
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
