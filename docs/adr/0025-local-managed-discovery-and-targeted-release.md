# ADR-025: Local managed metadata discovery and exact-item release

**Date**: 2026-12-02
**Status**: Proposed
**Technology Radar**: TRIAL
**Supersedes**: None; implements the local managed extension permitted by ADR-014
**Superseded by**: None

## Context and Problem Statement

The agent needs to distinguish multiple logins for the same website without receiving a username, password or raw vault identifier. The accepted two-stage discovery decision allows query-scoped names and registrable hosts after an owner opts in, then requires a separate permission-gated credential request. Stock Agent Access v0.11.0 has no metadata discovery operation. Reusing an in-process fake method would not establish a working encrypted discovery journey.

The pinned upstream request already supports exact item targeting: `CredentialQuery::Id(String)` serializes as `query: {id: ...}`. However, the stock credential response does not attest a selected item or a fresh physical-human decision. Our local managed fixture must distinguish its own protocol extension and explicit owner test decisions from upstream capabilities and real Bitwarden approval evidence.

The extension receiver owns decrypted credentials and volatile raw-item mappings. The host controller may forward queries, opaque references and metadata results; it must never resolve a raw vault identifier. The existing independent key authority provides the appropriate local trust boundary for owner opt-in, durable quota and revocation continuity across controller journal restoration.

## Decision Drivers

- **Two-stage permission:** Metadata visibility must never authorize a secret release or weaken exact-origin fill guards.
- **Actual compatibility:** Reuse the pinned ID-targeting request and transport primitives while leaving the stock codec unchanged.
- **Honest assurance:** An explicitly scripted fixture decision cannot prove a physical human approved a release in real Bitwarden.
- **Durable privacy limits:** Enforce at most 30 query attempts per rolling hour per connection across contexts, processes, restarts and re-enrollment.
- **Receiver ownership:** Keep raw identifiers and credential values inside the receiver and its authenticated managed peer.
- **Fail-closed lifecycle:** Unknown authority, stale policy, revoked epochs and incomplete cleanup cannot authorize disclosure or renewed access.

## Considered Options

### Option 1: Own local managed peer profile with independent policy and quota (Chosen)

- **Pros:** Delivers a testable complete local vertical, preserves the existing stock codec and keeps trusted policy outside the restored controller journal.
- **Cons:** Requires custom peer, receiver and authority integration; local fixture evidence does not establish upstream support or production approval assurance.

### Option 2: Ship metadata projection without transport and policy wiring

- **Pros:** Small, independently testable receiver component; useful implementation prerequisite.
- **Cons:** Does not make the user-facing search tool work and cannot complete the approved discovery delivery step.

### Option 3: Probe stock clients or substitute a domain query after selecting an item

- **Pros:** Could reuse an existing client without explicit custom profile provisioning.
- **Cons:** Stock clients do not implement metadata discovery; a domain query can select a different login. Speculative extension traffic and silent item substitution are rejected.

## Decision

Use our own explicitly versioned `gbb-managed-discovery-v1` profile for the local managed vertical. Trusted owner management selects that profile for the actual paired peer before sending extension traffic. Missing, unknown and stock profiles return `FEATURE_UNAVAILABLE` without a speculative extension probe. An upstream capability claim must never be inferred from this implementation.

The profile carries strictly validated custom payloads inside the existing authenticated Noise transport and opaque v0 `credential-request` / `credential-response` envelopes. The stock envelope codec remains unchanged. Capability negotiation correlates an unpredictable nonce, operation identifier, receiver epoch, full scope digest and policy revision. Private payloads are capped at 24,000 bytes before tested Noise/CBOR/base64 expansion into the unchanged transport budget. Search uses the existing query and limit bounds, returns at most ten metadata records, and has a bounded whole-operation deadline. The controller rechecks the original operation and current permit expiry after its last await before returning metadata. The receiver projects only opaque `bwi_` references, sanitized names and registrable hosts to the controller. Raw identifiers remain volatile, full-scope bound and subject to their original absolute lifetime of at most 300 seconds.

For a selected reference, only the receiver resolves the identifier. A single correlated managed release request contains the unchanged upstream credential request with `query: {id: ...}`, together with the exact origin, scope, epoch and unpredictable decision nonce. The reply must match all bindings and the selected identifier digest. The peer must verify its actual stored exact HTTPS destination; a registrable discovery host cannot widen eligibility to a different subdomain or port. No domain-only fallback may substitute another item.

The local fixture exposes its pending decision metadata only through its private owner test-control interface. Each explicit decision binds the operation, nonce, scope and opaque selection reference and is usable once. It has no cached or automatic approval path. Replies label this `decisionSource: "explicit-owner-fixture"`. All scripted flows retain `fresh_approval_verified: false` and `production: false`; real Bitwarden approval and production activation remain independently gated.

Extend the independent authority with additive immutable migrations for owner-controlled opt-in, policy revision and the rolling attempt ledger. The existing opt-in defaults to false; [issue #26](https://github.com/salir-se/grokbot-bitwarden/issues/26) tracks consent/profile qualification and eventual cleanup or graduation without automatic activation. Only trusted owner management may enable it. Full owner, connection, epoch, revision and operation binding must be signed and checked before transport use and again after asynchronous negotiation, search and release. A host-supplied boolean cannot authorize disclosure. Revocation and opt-out invalidate pending permits and receiver mappings. Authority unreachability refuses further disclosure and preserves explicit cleanup uncertainty.

Each check uses a fresh receiver-generated nonce, distinct from the stable quota reservation identifier. A previous valid signature cannot satisfy a later post-await check. The signed authorization expires within five seconds and no later than the original operation deadline. Its policy linearization point is the authority transaction that checks the current enabled revision and active enrollment. An opt-out just after that transaction is not an impossible instantaneous revocation of an already issued short lease: the receiver retains cancellation/opt-out fences and obtains a fresh check before publishing awaited data or using a returned credential.

Reserve attempts atomically against the authority's own continuous clock. Count failed attempts, never refund reservations, and retain counts across re-enrollment. Purge only expired attempt rows; preserve irreversible revocation and rollback fences. Discovery policy/attempt rows share the existing provisional 10,000-row total authority cap with connections, enrollments and fill witnesses. Check capacity transactionally before new allocation; exact retries and in-place opt-out remain usable at the limit. This local resource guard is not a measured connection-capacity claim. The independent authority ledger and root must not be restored with the controller journal. Missing continuity or a documented lost-authority recovery requires fail-closed recovery, distinct from first provisioning. Brand-new owners have no arbitrary one-hour waiting period. This design does not claim detection of arbitrary coordinated rollback of the entire authority and all independent evidence.

## Consequences

### Positive Consequences

- A local compiled browser can search, select and fill the intended same-host item through an actual encrypted peer and independent authority.
- Strict public projection and receiver-only mapping preserve the host secret boundary.
- Persistent policy and quota prevent context switching, controller restart or re-enrollment from resetting the hourly privacy limit.

### Negative Consequences

- Custom profile negotiation and policy permits add compatibility and lifecycle responsibilities.
- Names can themselves contain sensitive hints; explicit opt-in and query-scoped limits remain necessary.
- Local scripted success leaves real upstream support, human approval assurance and production deployment unqualified.

### Neutral Consequences

- Discovery changes neither the optional public companion's non-secret role nor the existing browser fill guardrails.
- The receiver's raw mappings intentionally disappear on restart; callers must search again and obtain a new opaque reference.

## Implementation Requirements

- [x] Integrate signed policy/quota permits and trusted owner management with the independent authority.
- [x] Wire receiver lifecycle, transport checkpoints, managed peer and controller search/selection after the local fill foundation is integrated.
- [x] Prove the actual compiled browser → encrypted managed peer → authority → search → opaque selection → one-shot fixture decision → correct-item fill journey.
- [x] Qualify stock refusal with zero extension sends, shared rolling quota, re-enrollment, async opt-out/revoke, wrong item/origin/correlation, failure cleanup and canary boundaries.
- [x] Update current requirements, acceptance criteria and support matrices with the complete vertical; keep Accepted ADR bodies immutable.
- [x] Track policy/profile qualification and eventual cleanup or graduation in a reviewable issue before claiming completion.

## Related Decisions

- [Two-stage metadata discovery](0014-metadata-discovery-vs-permission-gated-secret-release.md) permits bounded opt-in metadata while requiring separate permission for release.
- [Restricted extension receiver](0016-extension-backed-approved-item-autofill.md) defines the receiver's secret boundary and the opaque host controller role.

## References

- [Pinned upstream query variants](https://github.com/bitwarden/agent-access/blob/3b000d15af71be5ddcf8893b099f3a66d386be9d/crates/ap-client/src/types.rs#L19-L27).
- [Pinned credential request and response payloads](https://github.com/bitwarden/agent-access/blob/3b000d15af71be5ddcf8893b099f3a66d386be9d/crates/ap-client/src/types.rs#L222-L242).
- [Pinned caller-provided credential decision](https://github.com/bitwarden/agent-access/blob/3b000d15af71be5ddcf8893b099f3a66d386be9d/crates/ap-client/src/clients/user_client.rs#L1205-L1217).
- [Implementation handoff and remaining gates](../archive/plan/pr10-discovery-module-handoff.md).
