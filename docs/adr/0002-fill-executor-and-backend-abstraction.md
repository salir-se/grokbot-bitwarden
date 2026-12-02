# ADR-002: Isolated Fill Executor Behind FillBackend Interface with F2 Extension Migration Path

**Date**: 2026-12-02
**Status**: Proposed
**Revision**: DRAFT v3 alignment; proposed behavior, not an accepted decision or production authorization.
**Technology Radar**: TRIAL
**Supersedes**: None
**Superseded by**: None

## Context and Problem Statement

In Grok Bot's existing 1Password integration, 1Password for Agents relies on 1Password's own browser extension inside the box browser (Agentic Autofill) to inject credentials directly into the web form; plaintext never enters Grok Bot infrastructure. By contrast, Bitwarden Agent Access protocol v0 (ADR-001) delivers the approved credential to the `RemoteClient` process rather than to a browser extension. Primary-source verification confirms that Bitwarden's browser extension has no public API to fill a specific item into a tab on behalf of a remote agent (open upstream request `bitwarden/agent-access#167`, Assumption A-6).

Consequently, Grok Bot must bridge the last mile between the Agent Access `RemoteClient` and the box browser's login form without ever exposing the credential to the LLM, the `computerUse` subagent, or the agent's Shell environment. This introduces a materially larger trust surface than 1Password: plaintext credentials transiently reside in Grok Bot-controlled memory during the fill window.

Further analysis surfaced three critical engineering constraints that directly shape the fill architecture: (1) process isolation of the Fill Executor is insufficient if the box browser's CDP endpoint is reachable from the agent's Shell (G-09, addressed in ADR-008); (2) modern SPA frameworks (React/Vue/Angular) and open Shadow DOM components ignore naive `el.value = ...` mutations (G-12); and (3) while `SEC-1` forbids Grok Bot from ever emitting usernames in tool results, logs, or cards, destination websites routinely echo the username on post-submit pages viewed by `computerUse` screenshots (G-10).

## Decision Drivers

- **Zero Plaintext to Model (D1 / SEC-1 / INV-1)**: Plaintext credentials must never enter LLM context, tool outputs, logs, DB tables, crash dumps, or metrics.
- **Strict Trust-Domain Isolation (SEC-3 / INV-2 / A-1)**: Agent Shell and `computerUse` tools must have zero read/ptrace/network access to the Fill Executor or the browser's CDP control plane.
- **Ephemeral Memory Lifetime (FR-9 / INV-3 / INV-10)**: Credentials exist only in non-serializable, zeroizable RAM inside the Fill Executor (default TTL 300 s, max 900 s), with swap and core dumps disabled (`mlock` / `PR_SET_DUMPABLE=0`).
- **Host-Binding & Origin Integrity (SEC-6 / SEC-7 / INV-4)**: Fills must only occur on exact-origin HTTPS top-frame (or same-origin iframe) login forms matching the grant and the credential's registrable domain (`eTLD+1`).
- **Clean Upgrade Path to Extension Fill (F2)**: Architecture must allow seamless migration to Bitwarden-extension-native autofill if/when `bitwarden/agent-access#167` ships, without changing tool contracts or agent skills.
- **Fill Reliability & Performance (NFR-2 / G-12)**: Achieve >= 90% fill-submitted rate across standard HTML, React/Vue SPAs, multi-step logins, and open Shadow DOM within p95 <= 4 s (hard timeout 15 s).

## Considered Options

### Option 1: Isolated Fill Executor (F1) Behind `FillBackend` Interface with F2 Slot (Chosen)
- **Pros**: Ships today with Agent Access protocol v0; keeps LLM completely blind (`BitwardenProvider` receives only allow-listed metadata `submitted`, `fields_filled`, error codes); supports multi-step logins (`username_only`, `password_only`, `totp_only`) and P2 TOTP computation; clean `FillBackend` abstraction enables drop-in migration to F2 later.
- **Cons**: Larger trust surface than 1Password because plaintext briefly transits Grok Bot infrastructure; requires strict process and CDP isolation (ADR-008), DPA/privacy disclosure (G-13), and ongoing maintenance of form-detection heuristics across SPAs.

### Option 2: Wait for Bitwarden Browser Extension Remote Fill API (F2 Only)
- **Pros**: True trust-surface parity with 1Password (plaintext never touches Grok Bot memory or infrastructure); delegates SPA/Shadow DOM form heuristics to Bitwarden's battle-tested extension.
- **Cons**: Does not exist today (`bitwarden/agent-access#167` opened 2026-11-30 with no committed roadmap); blocks the entire native Bitwarden integration indefinitely.

### Option 3: Pass Approved Credential to `computerUse` Subagent to Type (F3)
- **Pros**: Zero custom form-detection or CDP automation code; leverages existing vision-based typing in `computerUse`.
- **Cons**: Directly exposes plaintext passwords and TOTP secrets to the LLM context, transcripts, and model provider — catastrophic violation of D1, SEC-1, and INV-1. Immediately disqualified.

### Option 4: Environment Injection (`aac run`) Only (F4)
- **Pros**: Supported natively by `aac run` today; keeps secrets out of LLM prompt text for CLI workflows.
- **Cons**: Works only for CLI/API processes on the box, not interactive website login forms in the box browser; cannot satisfy the primary sign-in use case.

## Decision

We will implement **Option 1 (F1: Isolated Fill Executor)** behind an internal **`FillBackend`** interface that reserves a second implementation slot for **Option 2 (F2: Bitwarden Extension Fill)** once `bitwarden/agent-access#167` becomes available. Shipping F1 is **hard-gated** on validating Assumption A-1 and implementing CDP control-plane isolation (ADR-008).

The Fill Executor is a privileged, non-LLM service running in an isolated trust domain (separate UID/namespace, no shared filesystem, `PR_SET_DUMPABLE=0`, `mlock`, no heap-snapshot endpoints). It acts as both the Agent Access `RemoteClient` (ADR-001) and the browser fill driver. `BitwardenProvider` in the Grok Bot backend never receives credential plaintext; executor responses are restricted to an allow-listed schema (`entry_id`, state, `submitted`, `fields_filled`, `error_code`, INV-7).

Key execution rules enforced by the Fill Executor:
- **In-Memory Vault & Zeroization (FR-9, INV-3)**: Store granted credentials in an in-memory map keyed by `entry_id` (`bwg_<ULID>`), immediately discard `notes`, and zeroize buffers on `complete: true`, TTL expiry (default 300 s, max 900 s), conversation end, disconnect, or process exit.
- **Operation Binding**: Resolve grant ownership from authenticated server context; bind the fill to its user, conversation, agent, browser target, and document. Serialize fills per grant and browser target; revalidate origin/document/focus immediately before input. Use the complete authorization and retry rules in `../spec/06-tool-contracts.md`; uncertain submission is never retried automatically.
- **Origin & Frame Verification (FR-11, SEC-6, SEC-7)**: Verify active-tab origin == grant `website_origin` (exact scheme+host+port, HTTPS only, no `data:`/`file:`/`about:` or unapproved IP literals), top-frame or same-origin iframe only, and `eTLD+1` match against `credential.uri`/`domain` (fail closed if absent, G-08).
- **SPA & Shadow DOM Fill Mechanics (G-12)**: Wait up to 5 s via `MutationObserver` for late-rendering forms; focus target inputs and prefer CDP `Input.insertText` (triggers native events across React/Vue/Angular and Shadow DOM), falling back to `HTMLInputElement.prototype` native value setter + bubbling `input`/`change` events with recursive open-Shadow-DOM traversal.
- **Masking & Post-Fill Scope (SEC-8, INV-9, G-10)**: Activate masking before any secret input and retain masking for residual filled values after submit failure or `submit:false`; permanently remove password/TOTP field values from DOM/accessibility snapshots. Clear residual fields when the operation completes or aborts, and fail closed if masking cannot be verified. Recognize that destination websites may echo usernames after form submission (G-10), while maintaining strict zero-leakage of `username` across all Grok Bot-controlled outputs and strict zero-leakage of `password`/`totp`/keys everywhere (T-SEC-01).
- **Transparent Disclosure (FR-3, G-13)**: Explicitly disclose in the Connect card and SpaceXAI privacy/DPA documentation that Grok Bot's fill component briefly handles the credential in memory (zero retention, zero logging, zero LLM exposure).

```typescript
export interface FillBackend {
  readonly kind: 'isolated_executor_f1' | 'bitwarden_extension_f2';
  fill(req: {
    entryId: string;
    expectedOrigin: string;
    mode: 'auto' | 'username_only' | 'password_only' | 'totp_only' | 'fill_new_password';
    complete: boolean;
  }): Promise<FillOutcome>; // Allow-listed metadata only; never credential values
}
```

## Consequences

### Positive Consequences
- **Unblocks MVP Delivery**: Enables native Bitwarden autofill immediately using Agent Access v0 without waiting on Bitwarden extension API changes (`#167`).
- **Zero-LLM-Exposure Guarantee**: Enforces `INV-1..10` with verifiable automated gates (`T-SEC-01` canary test, `T-SEC-05`/`T-SEC-05b` isolation tests).
- **Clean F2 Migration Path**: Abstracting behind `FillBackend` means future adoption of Bitwarden-extension fill requires zero changes to `cursor.keychain` tool contracts or the `sign-in` skill.
- **Multi-Step & TOTP Ready**: Supports `username_only`, `password_only`, `totp_only` (P2), and `fill_new_password` (P2) within a single TTL-bound grant.

### Negative Consequences
- **Expanded Trust Surface (R-2)**: Unlike 1Password, plaintext credentials transiently pass through SpaceXAI-operated memory, requiring a formal security review and privacy/DPA update (G-13) before GA.
- **Form-Heuristic Maintenance Burden**: Grok Bot owns and must maintain login-form detection across SPAs, multi-step flows, and Shadow DOM until F2 replaces F1.
- **Hard Infrastructure Dependency**: Cannot ship unless host/namespace and browser CDP isolation (ADR-008) are verified end-to-end.
- **Crash Volatility (E-12)**: An executor restart drops all in-memory grants (`GRANT_GONE`), requiring the user to re-approve active logins.

### Neutral Consequences
- **Output Scrubber Defense-in-Depth (SEC-12)**: The Fill Executor performs value-aware output checks before emitting metadata and before zeroizing its buffers. The backend performs schema/allow-list validation only; it receives neither credential values nor a value-matching oracle. This check is defense in depth and does not replace browser-output isolation.
- **Trademark Compliance (G-13)**: Connect card uses plain text "Bitwarden" and a generic key/vault icon (no Bitwarden shield logo) unless written partner approval (D-6) is obtained.

## Implementation Requirements

### Immediate Tasks
- [ ] Define `FillBackend` interface and allow-listed `FillOutcome` schema (INV-7).
- [ ] Build isolated Fill Executor service with zeroizing secret buffers, `PR_SET_DUMPABLE=0`, TTL reaper, and `notes` discard.
- [ ] Implement CDP `Input.insertText` + native-setter fallback, open-Shadow-DOM traversal, `MutationObserver` 5 s wait, and pre-input/residual-value masking (SEC-8, G-12).
- [ ] Implement `T-SEC-01` canary leakage suite and `login-lab` form test matrix (standard, 2-step, React SPA, Shadow DOM, cross-origin iframe, `maxlength`).
- [ ] Complete SpaceXAI legal/DPA review for ephemeral in-memory plaintext handling (G-13).

### Future Considerations
- [ ] Implement P2 TOTP classifier (`otpauth://`, bare Base32, 6–8 digit code, `steam://`, fail-closed `TOTP_UNAVAILABLE`, G-03) and CSPRNG password generation for `RequestBitwardenSaveLogin` (FR-16).
- [ ] Track `bitwarden/agent-access#167` and implement `BitwardenExtensionFillBackend` (F2) once Bitwarden exposes an agent-fill extension API, then deprecate F1.

## Related Decisions

- **ADR-001**: Base Credential Release on Bitwarden Agent Access Protocol v0 - Supplies the encrypted credential stream consumed by the Fill Executor.
- **ADR-003**: KMS Envelope Encryption for Pairing and Noise Session Keys - Grants the Fill Executor exclusive decrypt capability for persisted Noise session state.
- **ADR-004**: Human-in-the-Loop Approval UX - Defines the fresh-human-approval release gate; stock v0 response receipt is not evidence that the gate is satisfied.
- **ADR-008**: Box Browser CDP Control-Plane Isolation - Mandatory security prerequisite preventing the agent Shell from intercepting F1 fills via CDP.
- **ADR-009**: Multi-Provider `CredentialProvider` Abstraction - Routes `FillCredential` calls with `bwg_` prefixes to `BitwardenProvider` and its `FillBackend`.

## References

- [Bitwarden Agent Access Issue #167: Approved browser autofill without returning plaintext](https://github.com/bitwarden/agent-access/issues/167)
- [Bitwarden Browser Auto-Fill Documentation](https://bitwarden.com/help/auto-fill-browser/)
- [1Password for Agents (Agentic Autofill Contrast)](https://1password.com/blog/1password-for-ai-agents)
- [Bitwarden Brand & Trademark Guidelines](https://bitwarden.com/brand/)
- [Spec Pack: `07-architecture.md` (§7.5 Invariants), `08-adrs.md` (ADR-2), `11-gap-analysis-and-research.md` (G-09, G-10, G-12, G-13)](../spec/11-gap-analysis-and-research.md)

---

*Establishes an isolated, memory-only Fill Executor (F1) behind a `FillBackend` abstraction as the MVP fill driver while preserving a zero-contract-change migration path to Bitwarden-extension fill (F2).*
