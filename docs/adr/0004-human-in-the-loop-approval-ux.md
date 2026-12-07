# ADR-004: Human-in-the-Loop Approval UX via Bitwarden UserClient and Companion Card

**Date**: 2026-12-02
**Status**: Proposed
**Revision**: DRAFT v3 alignment; proposed behavior, not an accepted decision or production authorization.
**Technology Radar**: TRIAL
**Supersedes**: None
**Superseded by**: In part by Proposed [ADR-029](0029-browser-session-primary-and-local-cli-access.md) for CLI-first onboarding, and by Accepted [ADR-033](0033-owner-approval-modes-and-time-boxed-allowances.md) for the fresh-approval-per-release clause while an owner-set allowance is active.

## Context and Problem Statement

A core security guarantee of the Bitwarden integration is that every credential release is explicitly approved just-in-time by the human on a device the agent cannot control (D2 / SEC-2). While Agent Access protocol v0 delegates the approval prompt to the `UserClient` (which holds the unlocked vault), primary-source research exposed three UX and protocol realities that must be designed around:
1. **No Purpose Metadata in Protocol v0 (R-7 / D-3)**: Protocol v0's `CredentialRequest` carries only `requestId` and `query` (`domain`/`search`/`id`) — it has no `purpose`, `goal`, or `reason` field, leaving the user without task context inside the Bitwarden prompt.
2. **CLI-Only UserClient Today (G-04 / A-3 / `#166`)**: No native Bitwarden desktop or mobile approval UI has shipped yet; only the `aac listen` CLI TUI exists (which also panics under headless `systemd`/LaunchAgent, `#147`–`#149`, `#156`, `#163`). Although `listen.rs` already includes an interactive in-memory `ApprovalCache` (`AutoApprove { minutes }`), there is no headless or persistent approval policy for unattended routines (A-8).
3. **One-Request/One-Response & Multi-Device Fan-Out (G-05)**: Protocol v0 processes one credential per request, so Grok Bot batches of 1–5 logins must be dispatched individually, and multi-device UserClient fan-out requires deterministic first-terminal-response-wins handling.

Additionally, Grok Bot must ensure prompt-injection resilience on any user-facing approval text (SEC-14) and comply with Bitwarden's Trademark & Brand Guidelines (G-13), which prohibit bundling the Bitwarden logo/shield without written agreement.

## Decision Drivers

- **Out-of-Band Human Approval (D2 / SEC-2)**: Approval must occur exclusively in the user's Bitwarden UserClient where the vault is unlocked — never via an approve button inside Grok Bot chat.
- **Decision Context & Transparency (R-7 / SEC-14)**: Users must clearly see which website and task reason triggered each approval request, rendered safely as plain text without markup or clickable links.
- **1Password UX Parity (D6)**: Batch requests (1–5 logins), non-blocking turn resumption, companion progress display, and deterministic fallback to Secure Form must feel familiar to 1Password users.
- **Headless Routine Clarity (D3 / FR-21 / G-20)**: Unattended routines must fail cleanly with `APPROVAL_TIMEOUT` rather than receiving silent cached grants, and routine authors must be warned upfront via `requires_human_approval: true`.
- **Brand & Legal Compliance (R-10 / G-13)**: Nominative text references ("Bitwarden") are permitted, but logo/shield assets must not be bundled without written partner clearance (D-6).

## Considered Options

### Option 1: Bitwarden UserClient Approval + Grok Bot Plain-Text Companion Card (Chosen)
- **Pros**: Enforces true out-of-band human-in-the-loop security; companion card compensates for missing v0 `purpose` metadata and provides a Cancel action (`pending -> cancelled`, G-16); cleanly scales from `aac listen` CLI today to native Bitwarden desktop/mobile apps when `#166` ships; zero auto-approval risk in Grok Bot.
- **Cons**: MVP audience is restricted to technical users running `aac listen` until Bitwarden ships native UI (`#166`); unattended routines stall until 180 s timeout unless a human is present; batch requests require up to 5 separate prompts in Bitwarden.

### Option 2: In-Chat "Approve" Button in Grok Bot UI
- **Pros**: Unified UX inside Grok Bot; works on mobile/web immediately without needing a native Bitwarden approval app.
- **Cons**: Fundamentally breaks out-of-band trust because Grok Bot cannot unlock or authorize the user's vault without holding vault credentials; violates D2/SEC-2 and exposes approval to UI/session compromise on the agent side.

### Option 3: Domain-Based Auto-Approval Cache Inside Grok Bot
- **Pros**: Eliminates repeated prompts and allows unattended routines to sign in automatically.
- **Cons**: Violates SEC-2 (per-item JIT approval) and requires caching credentials beyond FR-9 TTL or bypassing human consent; creates severe blast radius if an agent is prompt-injected on a trusted domain.

## Decision

We will require **all credential approvals to occur exclusively in the Bitwarden UserClient**, paired with a **read-only Grok Bot companion chat card** that supplies task context and cancellation control without ever offering an "Approve" button.

Specifically:
1. **Companion Card & Plain-Text Sanitization (SEC-14, G-13, G-16)**: When `RequestBitwardenLogins` creates 1–5 pending grants, Grok Bot renders a companion card (*"Waiting for approval in Bitwarden for `<host>`: `<reason>`"*) with progress `n of m` and a **Cancel** button (transitioning grants to `cancelled`, included in the §6.4 approval note `state` enum). All `goal` (<= 140 chars) and `reason` (<= 100 chars) strings are rendered as plain text (no Markdown/HTML/links). UI uses plain text "Bitwarden" with a generic key/vault icon until D-6 trademark approval is signed.
2. **Individual Protocol Requests & Deduplication (FR-7, G-05)**: Each login in a 1–5 item batch is sent as a separate `credential-request` (max 5 concurrent) so each item is approved individually. Under multi-device UserClient fan-out, the first terminal response wins and subsequent responses for that `proto_request_id` are dropped and zeroized.
3. **Timeout, Deny, and Fallback Semantics (NFR-4, FR-15)**: Default timeout is 180 s (enforced by Fill Executor, 30–600 s system-configurable, never agent-configurable) with no auto-retry. User denial (`APPROVAL_DENIED`) is final for the task; the agent must not re-ask and instead falls back to Secure Form per the `sign-in` skill.
4. **Routines & Future Policy Engine (FR-21, G-20)**: `GetCredentialProviderStatus` exposes `requires_human_approval: true` for Bitwarden MVP so routine definitions record `requires_attendance: true` and warn owners. Grok Bot will never implement auto-approval; unattended policies are deferred to P3 if Bitwarden ships a UserClient-side policy engine.
5. **MVP Target Audience Scope (G-04)**: Document clearly that MVP targets technical users running `aac listen` (macOS arm64/x86_64, Linux x86_64, Windows x86_64; Linux ARM64 requires source build per `#165`) until Bitwarden ships native desktop/mobile approval (`#166`).

## Consequences

### Positive Consequences
- **Out-of-Band Decision Boundary**: Decisions occur on the device holding the unlocked vault; satisfying fresh-human consent still requires the release gate below and is not implied by device location.
- **Compensates for Protocol v0 Gap**: The companion card restores user visibility into *why* an agent is requesting a login before Bitwarden adds native `purpose` metadata.
- **Predictable Agent Fallback**: Explicit `APPROVAL_DENIED`, `APPROVAL_TIMEOUT`, and `cancelled` terminal states drive >= 95% fallback completion via Secure Form.

### Negative Consequences
- **CLI Friction in MVP (D-2 / `#166`)**: Requiring `aac listen` in a terminal limits MVP adoption to technical users until Bitwarden delivers native desktop/mobile approval prompts.
- **Unattended Routine Limitation (R-4)**: Scheduled routines requiring Bitwarden logins will time out after 180 s when no human is available.
- **Multi-Prompt Fatigue on Batches**: Requesting 5 logins requires 5 separate confirmations in the Bitwarden client.

### Neutral Consequences
- **Forward Compatibility with Upstream `purpose` Field**: Once Bitwarden adds `purpose` to `CredentialRequest` (D-3), Grok Bot will populate it directly from the validated `goal`/`reason` fields alongside the companion card.
- **UserClient-Side `ApprovalCache` Conflict**: Stock `aac listen` can release a cached approval without a new prompt. This conflicts with SEC-2 even though the cache is user-controlled. Protocol v0 does not carry trustworthy evidence distinguishing a fresh prompt from policy/cache approval. Onboarding instructions, companion cards, rate limits, and quick-response timing cannot prove fresh approval. Production remains disabled until a reviewed UserClient/transport arrangement demonstrably enforces a fresh explicit human decision for each release; sample-only protocol work can proceed.

## Implementation Requirements

### Immediate Tasks
- [ ] Security owner validates a pinned UserClient arrangement that enforces fresh per-request human decisions; record review evidence and negative tests for timed-cache/policy bypass before production activation. No such validation is asserted by this draft.
- [ ] Build companion approval card UI showing `n of m` progress, plain-text `host`/`reason` (SEC-14), generic icon + "Bitwarden" text (G-13), and Cancel button.
- [ ] Add `"cancelled"` to the approval note `results[].state` enum (§6.4, G-16) and `"requires_human_approval": true` to `GetCredentialProviderStatus` (§6.1, G-20).
- [ ] Enforce 180 s Fill Executor approval timer, no auto-retry on deny, and `sign-in` skill fallback routing to Secure Form.
- [ ] Document `aac listen` platform support and Linux ARM64 build-from-source caveat (`#165`) in Connect instructions.

### Future Considerations
- [ ] Populate native `purpose` metadata in `CredentialRequest` when Bitwarden ships protocol support (D-3).
- [ ] Track `bitwarden/agent-access#166` (native desktop/mobile approval) and update Connect card onboarding instructions once available.
- [ ] Evaluate P3 unattended routine support if Bitwarden ships a persistent UserClient policy engine.

## Related Decisions

- **ADR-001**: Base Credential Release on Bitwarden Agent Access Protocol v0 - Defines the one-request/one-response `credential-request` protocol and multi-device fan-out model.
- **ADR-002**: Isolated Fill Executor Behind FillBackend Interface - Enforces the independent 180 s approval timeout and zeroizes credentials on cancel/deny.
- **ADR-006**: Interim Credential Handling Strategy - Provides the immediate workflow for non-technical users until native UserClient approval (`#166`) ships.
- **ADR-007**: Self-Hosted Hardened `ap-relay` with Peer-Presence Extension - Enables immediate `USER_CLIENT_OFFLINE` feedback instead of a 180 s silent wait when the UserClient is closed.
- **ADR-009**: Multi-Provider `CredentialProvider` Abstraction - Surfaces `requires_human_approval` and unified approval note envelopes across providers.

## References

- [Bitwarden Agent Access Issue #166: Mobile/web approval without persistent Terminal](https://github.com/bitwarden/agent-access/issues/166)
- [Bitwarden Agent Access `listen.rs` (`ApprovalCache`)](https://github.com/bitwarden/agent-access/blob/main/crates/ap-cli/src/command/listen.rs)
- [Bitwarden Brand & Trademark Guidelines](https://bitwarden.com/brand/)
- [Spec Pack: `08-adrs.md` (ADR-4), `06-tool-contracts.md` (§6.4, §6.8), `11-gap-analysis-and-research.md` (G-04, G-05, G-13, G-16, G-20)](../spec/11-gap-analysis-and-research.md)

---

*Establishes out-of-band Bitwarden UserClient approval paired with a plain-text Grok Bot companion card as the mandatory human-in-the-loop approval architecture.*
