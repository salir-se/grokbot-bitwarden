# ADR-009: Multi-Provider `CredentialProvider` Abstraction and `entry_id` Prefix Dispatch

**Date**: 2026-12-02
**Status**: Proposed
**Revision**: DRAFT v4 alignment; extension direction requested, production activation unapproved.
**Technology Radar**: ADOPT
**Supersedes**: None
**Superseded by**: In part by Proposed [ADR-016](0016-extension-backed-approved-item-autofill.md) for affected credential-placement choices; no acceptance implied.

## Context and Problem Statement

Grok Bot currently integrates 1Password as its sole native credential provider via the `cursor.keychain` tool namespace (`GetCredentialProviderStatus`, `RequestOnePasswordConnect`, `RequestOnePasswordLogins`, `SetOnePasswordPreference`, `FillCredential`). Adding Bitwarden introduces a second native provider that must coexist seamlessly with 1Password and the Grok Bot Vault without regressing any existing behavior (NFR-14), while also preparing the platform for future Agent Access-compatible providers such as Dashlane (PRD Goal G5).

Without a unified internal abstraction and deterministic dispatch/routing contract, adding Bitwarden would duplicate tool-service orchestration, fragment error-code handling, create ambiguity when a user connects both 1Password and Bitwarden (E-17), and risk breaking existing `FillCredential` callers. Furthermore, the v2 contract audit (G-15 through G-21) highlighted the need for strict multi-provider envelope discipline — including making `provider` a required field in approval notes (G-17), standardizing the `next_action` enum across all providers (G-15), and exposing `requires_human_approval` per provider for routine safety (G-20).

## Decision Drivers

- **Zero Regression for 1Password & Vault (NFR-14)**: Existing 1Password `entry_id` formats, tool schemas, and `sign-in` skill behavior must remain 100% backward-compatible (additive schema changes only).
- **1Password UX & Tool Parity (D6 / G2)**: Mirroring 1Password tool names (`RequestBitwardenConnect`, `RequestBitwardenLogins`, `SetBitwardenPreference`) and reusing `GetCredentialProviderStatus` and `FillCredential` minimizes prompt/skill complexity.
- **Multi-Provider Extensibility (G5)**: Introducing a clean `CredentialProvider` registry interface allows a third provider (e.g., Dashlane) to plug in without rewriting tool dispatch or routing logic.
- **Deterministic Routing & Tie-Breaking (E-17)**: When multiple providers are enabled or connected, `GetCredentialProviderStatus` must emit a single unambiguous `route` recommendation.
- **Safe Rollout & Kill Switch (FR-1)**: Bitwarden must be gated behind feature flag `credential_provider_bitwarden` (default off, per-user + global kill switch) without affecting 1Password availability.
- **Developer Experience & TypeScript-First Coherence**: Shared tool contracts (`grokbot:keychain/error`), standardized error codes, and typed provider interfaces simplify testing and onboarding.

## Considered Options

### Option 1: `CredentialProvider` Registry Interface + `entry_id` Prefix Dispatch (`bwg_`) + Unified Status Router (Chosen)
- **Pros**: Wraps existing 1Password implementation with zero behavior change; keeps `FillCredential` backward-compatible via deterministic `entry_id` prefix dispatch (`bwg_<ULID>` -> Bitwarden, existing IDs -> 1Password); centralizes multi-provider routing and tie-breaking in `GetCredentialProviderStatus`; cleanly extensible to Dashlane or other providers; isolates Bitwarden behind `credential_provider_bitwarden`.
- **Cons**: Requires maintaining provider-specific connect/request tool names (`RequestBitwarden*` mirroring `RequestOnePassword*`) alongside shared status/fill tools; prefix-based dispatch relies on strict ID namespace discipline so providers never collide.

### Option 2: Separate Standalone `BitwardenFillCredential` Tool (No Shared Abstraction)
- **Pros**: Completely decoupled from 1Password code paths; zero risk of touching `FillCredential`.
- **Cons**: Forces the LLM and `sign-in` skill to branch on provider-specific fill tools; breaks 1Password tool-surface parity (G2); duplicates origin verification, error envelopes, and skill logic for every future provider.

### Option 3: Replace All Tools with Fully Generic `RequestProviderLogins(provider)` Tools Immediately
- **Pros**: Cleanest single tool surface for N providers without `Request<Provider>*` tool proliferation.
- **Cons**: Breaking change to existing 1Password tool schemas (`RequestOnePasswordLogins`, `RequestOnePasswordConnect`, `SetOnePasswordPreference`) and deployed `sign-in` skills; violates NFR-14 backward compatibility.

## Decision

We will introduce an internal **`CredentialProvider` interface and `CredentialProviderRegistry`** inside Grok Bot's `cursor.keychain` Tool Service (FR-23), wrap the existing 1Password integration as `OnePasswordProvider` with zero behavior change, and register `BitwardenProvider` behind the `credential_provider_bitwarden` feature flag (FR-1).

The Bitwarden adapter now delegates to the opaque host Fill Controller and restricted extension receiver in [ADR-016](0016-extension-backed-approved-item-autofill.md) and [section 13](../spec/13-extension-autofill-profile.md). It never passes credential plaintext to the host controller or receives it in adapter results. Capability and approval-profile failures remain explicit; there is no automatic F1 fallback.

Five proposed architectural rules govern multi-provider operation:
1. **`entry_id` Prefix Dispatch (FR-24)**: `FillCredential` inspects `entry_id` to dispatch calls without breaking existing 1Password callers: `^bwg_[0-9A-HJKMNP-TV-Z]{26}$` routes to `BitwardenProvider`, while existing 1Password IDs continue routing unchanged to `OnePasswordProvider`. `FillCredential` adds only optional fields (`mode`, `complete`, with `complete` defaulting to `true` for `auto`/`fill_new_password` and effectively `false` for `username_only`, G-18) and returns `INVALID_ARGUMENT` on `mode`/grant `kind` mismatch (G-21).
2. **Deterministic Status Routing (§6.1, E-17, G-20)**: `GetCredentialProviderStatus` aggregates cached health from all enabled providers (<= 300 ms, NFR-3) and computes a single `route` (`use_provider:<p>`, `offer_connect:<p>`, or `secure_form`): drop `disabled` providers; prefer `guidance == "use"` candidates (breaking 2-provider ties by per-user `preferred_provider`, defaulting to `onepassword` to preserve existing behavior); exclude `degraded` providers from `use` candidates; otherwise offer connect if `uses_<provider>` is set; else `secure_form`. Each provider entry includes `requires_human_approval` (G-20) and `user_client_online` (`boolean | null`, G-01).
3. **Internal Normalization & New Bitwarden Envelopes (§6.0, §6.4)**: Provider adapters normalize errors internally. New Bitwarden results use the strict error and approval schemas in §6; existing 1Password public payloads remain unchanged unless an additive compatibility test proves otherwise. Bitwarden approval notes require `provider`, report each grant decision without waiting for the batch, and carry the lifecycle metadata defined in §6.4.
4. **Authenticated Ownership & Exclusive Fill**: Resolve user, conversation, agent, and browser context from trusted server state. Grant handles are locators, not bearer authorization. Enforce the §6.5 per-grant/per-browser exclusion and submission-uncertainty rules before dispatching an opaque operation to the managed receiver; bind receiver/session epoch from trusted context.
5. **30 s Idempotency & `repick` Precedence (FR-12, G-19)**: `RequestBitwardenLogins` deduplicates repeat pending requests by `(conversation_id, website_origin, keywords_hash)` within 30 s, while `repick: true` bypasses the idempotency cache, discards the prior grant, and issues a new `entry_id`.

```typescript
export interface CredentialProvider {
  readonly id: 'onepassword' | 'bitwarden';
  readonly entryIdPrefix: string; // 'bwg_' for Bitwarden
  getStatus(userId: string): Promise<ProviderStatus>;
  requestConnect(userId: string, params: ConnectParams): Promise<ConnectCardResult>;
  requestLogins(ctx: RequestContext, params: LoginRequestParams): Promise<LoginRequestResult>;
  fill(ctx: FillContext, params: FillParams): Promise<FillResult>;
  saveLogin?(ctx: RequestContext, params: SaveLoginParams): Promise<SaveLoginResult>; // P2
  disconnect(userId: string, connectionId: string): Promise<void>;
}
```

## Consequences

### Positive Consequences
- **Zero 1Password Regression**: Existing 1Password and Grok Bot Vault flows continue operating identically while Bitwarden rolls out safely behind `credential_provider_bitwarden`.
- **Minimal `sign-in` Skill Churn**: Agents follow a single `GetCredentialProviderStatus` -> `Request<Provider>Logins` -> `FillCredential` loop with standardized error fallback to Secure Form.
- **Future-Proof Extensibility**: Adding Dashlane or another Agent Access-compatible provider requires implementing `CredentialProvider` and registering a unique `entry_id` prefix.
- **Consistent Multi-Provider Contracts**: Enforces required `provider` discrimination in approval notes (G-17) and unified `next_action` semantics (G-15).

### Negative Consequences
- **Provider-Named Request Tools**: Retaining `RequestOnePassword*` and adding `RequestBitwarden*` expands the tool list by 3 tools per new provider (plus 1 in P2) until a future major schema version consolidates them.
- **Prefix Discipline Required**: Future providers must reserve distinct `entry_id` prefixes that cannot collide with legacy 1Password IDs.

### Neutral Consequences
- **1Password Tie-Breaker Default**: When a user connects both 1Password and Bitwarden without setting a preference, `onepassword` remains the default tie-breaker to avoid surprising existing users.

## Implementation Requirements

### Immediate Tasks
- [ ] Define `CredentialProvider` TypeScript interface and `CredentialProviderRegistry` in `cursor.keychain` Tool Service.
- [ ] Wrap existing 1Password code in `OnePasswordProvider` with regression test coverage verifying zero behavior change.
- [ ] Implement `entry_id` prefix dispatch (`bwg_`) in `FillCredential`, including `mode`/grant `kind` validation (G-21) and partial-step `complete` semantics (G-18).
- [ ] Implement `GetCredentialProviderStatus` multi-provider router with `credential_provider_bitwarden` feature flag, `preferred_provider` tie-breaking, and `requires_human_approval` (G-20).
- [ ] Enforce contract fixes G-15 (`next_action` enum), G-16 (`cancelled` state), G-17 (`provider` required), and G-19 (`repick` vs 30 s idempotency).

### Future Considerations
- [ ] Update the `sign-in` skill per `06-tool-contracts.md` §7 to consume multi-provider routing recommendations.
- [ ] Evaluate adding a third `CredentialProvider` implementation (e.g., Dashlane) if Agent Access adoption expands.

## Related Decisions

- **ADR-001**: Base Credential Release on Bitwarden Agent Access Protocol v0 - Backs the `BitwardenProvider` implementation registered here.
- **ADR-002**: Opaque Fill Controller and restricted receiver boundary - Orchestrates `BitwardenProvider.fill()` when `FillCredential` dispatches a `bwg_` `entry_id`.
- **ADR-004**: Human-in-the-Loop Approval UX - Defines the approval note states (`cancelled`) and `requires_human_approval` semantics exposed by this contract.
- **ADR-007**: Self-Hosted Hardened `ap-relay` with Peer-Presence Extension - Supplies `user_client_online` health signals aggregated by `GetCredentialProviderStatus`.
- **ADR-008**: Box Browser CDP Control-Plane Isolation - Secures the browser target shared across all registered `CredentialProvider` implementations.

## References

- [Spec Pack: `06-tool-contracts.md` (§6.0–§6.5, §7 `sign-in` Skill)](../spec/06-tool-contracts.md)
- [Spec Pack: `04-requirements.md` (FR-1, FR-2, FR-23, FR-24, NFR-14)](../spec/04-requirements.md)
- [Spec Pack: `11-gap-analysis-and-research.md` (G-15..G-21)](../spec/11-gap-analysis-and-research.md)

---

*Establishes the `CredentialProvider` registry interface, `bwg_` `entry_id` prefix dispatch in `FillCredential`, and deterministic multi-provider routing in `GetCredentialProviderStatus`.*
