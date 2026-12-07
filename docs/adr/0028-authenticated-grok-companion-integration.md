# ADR-028: Authenticated Grok companion integration

**Date**: 2026-12-03
**Status**: Proposed
**Technology Radar**: ASSESS
**Supersedes**: None
**Superseded by**: Proposed [ADR-029](0029-browser-session-primary-and-local-cli-access.md) for the exclusive metadata-only future product direction; this metadata-only profile and its implementation gates remain valid

## Context and Problem Statement

The public MCP companion currently serves non-secret guidance. Its connection-state example is caller-supplied, and it implements neither OAuth endpoints nor an authentication check. Connecting it to actual owner metadata would introduce an authorization boundary that guidance does not need. A plugin manifest, a skill instruction or a successful connector login cannot establish permission to release Bitwarden credentials.

The separate Fill Controller and restricted extension receiver already have scoped lifecycle, independent authority checks and durable recovery mechanisms. Local managed fixtures demonstrate selected workflows, but do not prove fresh human approval in the real Bitwarden `UserClient` or compatibility with the confirmed normal Grok private-browser target. Those activation gates remain open. The [six-repository reference review](../analysis/grok-integration-reference-review.md) supplies packaging, admission and delivery patterns without establishing a native provider registration API.

We need a reviewable companion path that can expose bounded authenticated metadata while preserving the native fill boundary. Remote Grok connectivity, client registration, token storage and the applicable authorization profile require actual compatibility evidence; the current wire constant is `2025-03-26`, while the pinned authorization design reference is `2026-07-28`. Documentation alone must not silently change negotiation or claim production support.

## Decision Drivers

- **Secret isolation**: Passwords, usernames, TOTP seeds, notes, raw vault item IDs and session/pairing keys stay outside model-visible tools, logs, traces and diagnostics.
- **Independent release consent**: Each credential release needs independently verified fresh explicit human approval in Bitwarden; connector authentication cannot substitute.
- **Least privilege**: A companion or optional local bridge exposes only fixed metadata operations and cannot become a browser or command executor.
- **Existing lifecycle**: Reuse scoped controller operations and durable outbox/recovery semantics instead of creating parallel jobs and retry authority.
- **Actual compatibility**: Prove the selected Grok connector and private-browser target, including cancellation, revocation and observation isolation.
- **Operational cost**: Retain the Cloudflare-first companion and host-side controller boundaries; add only the identity and transport components the qualified path needs.
- **Honest delivery**: Distinguish accepted intent, pending approval, uncertain delivery, submission and sign-in; keep unsupported capabilities visibly unavailable.

## Considered Options

### Option 1: Authenticated metadata companion with scoped lifecycle adapters (Proposed choice)

- **Pros**: Adds real owner metadata without granting secret access; fits existing Cloudflare and controller boundaries; permits separate qualification of remote and local transport.
- **Cons**: Requires OAuth/resource authorization, owner binding and end-to-end Grok compatibility work; cannot supply native fill by itself.

### Option 2: Keep the public guidance-only companion

- **Pros**: Small attack surface, no account-data authorization service, accurate behavior can be maintained now.
- **Cons**: Cannot query actual connection state or deliver scoped lifecycle notifications; users perform setup and recovery elsewhere.

### Option 3: General local MCP/Accessibility or command gateway

- **Pros**: Flexible desktop automation and reuse of community adapters for non-secret experiments.
- **Cons**: Broad local control, transcript/clipboard exposure, fragile UI identity and ambiguous effects; incompatible with our credential-release boundary. A generic Codex/job executor adds unnecessary authority.

## Decision

We propose an authenticated Track 2 metadata companion. Retain the guidance-only behavior until its authorization and compatibility gates pass. This ADR does not authorize implementation, resume the paused implementation goal or activate native fill. The proposed public surface is the existing guide/status/scrub tools plus owned live health/status, safe diagnostic/progress metadata and cancellation of a metadata wait/subscription. It adds no MCP login request, fill, save, native-management or credential-value accessor. Scrubbing remains a defense against accidental disclosure, never a request to collect or submit secrets.

OAuth would authorize access to the companion resource; server-side policy would separately bind the authenticated principal to the allowed owner metadata scope. Initial live status is aggregate state/freshness/capability/next-action metadata; it excludes item names/sites, usernames, raw identifiers, fingerprints and secrets. Native request/event details retain their existing full trusted-context requirement rather than becoming visible through account ownership alone. OAuth subject, `_meta`, `clientInfo` and model-supplied conversation/agent/browser identifiers cannot establish a trusted native context. Conversation/tool-call correlation is useful audit context, never proof of owner identity or release approval. Missing native proof refuses privileged operations on the separate Track 1 path; even valid native proof does not add native commands to the public companion.

Use the [2026-07-28 MCP HTTP authorization specification](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization) as a pinned design reference for resource discovery, registration and token handling. Prove the selected profile against the actual Grok client before changing the current wire version. Validate issuer/audience/scope and lifecycle at the server boundary; keep connector credentials outside model-visible content. Select real registration details through verified metadata and platform configuration. No client ID, callback URL or token lifetime is prescribed by this proposal. Static credentials must not be bundled with the plugin.

Metadata adapters must read the existing controller's scoped lifecycle and durable outbox rather than create parallel connection/request state. The controller's connect/request/poll/cancel/disconnect commands remain Track 1 operations behind their original trusted context and independent authority checks; this reuse creates no public native-control proxy. Cancellation exposed by the companion cancels only its metadata wait/subscription. An MCP disconnect is not proof of receiver erasure. Restarts, duplicate calls and uncertain notification delivery must retain safe recovery behavior; delivery retries must never repeat an uncertain credential effect. Do not create a generic job system or Codex executor. If a local metadata bridge is necessary, authenticate it independently, enforce exact transport admission and fixed schemas, and prove how the actual remote client reaches it. Loopback binding alone does not establish remote connectivity or owner authorization. The bridge must never expose arbitrary CDP, Shell, clipboard, transcript or raw browser observation access.

Secure pairing must occur through a separately qualified trusted UI/channel. Pairing secrets, active rendezvous material and session keys must never appear in MCP arguments/results, URLs, logs, diagnostics or transcripts. Companion clicks, chat messages, local Bearer possession, OAuth consent and Accessibility button presses cannot authorize a credential release. Notification or Accessibility delivery is never an approval receipt. Every release still requires independently verified fresh explicit approval by the Vault Owner in the real Bitwarden `UserClient`, plus current receiver/channel/epoch/lease/origin authority. No public companion tool may return credentials or claim native browser fill. Metadata discovery remains a separately opted-in bounded permission, not a grant.

## Consequences

### Positive Consequences

- **Narrow authority**: Connector identity grants bounded metadata access without weakening the receiver or Bitwarden approval boundary.
- **One lifecycle**: Existing durable state and outbox remain the source of recovery and notification truth.
- **Reviewable packaging**: A small manifest and reviewed versioned skill can describe real capabilities without embedded secrets or executable instructions from mutable remote content.

### Negative Consequences

- **Additional identity work**: Authentication, owner mapping, revocation and token lifecycle need implementation and operational ownership.
- **Platform dependency**: Actual Grok connector/private-browser behavior may require platform support unavailable to a public plugin.
- **Restricted automation**: Desktop UI and command shortcuts cannot be used to bypass qualification or complete a secret-bearing workflow.

### Neutral Consequences

- Track 1 native fill and Track 2 public metadata remain separate delivery claims.
- Existing guidance remains available without asserting that caller-supplied state was queried.
- No schema, protocol-version, feature-flag or runtime change is made by this documentation decision.

## Implementation Requirements

### Immediate Tasks

- [ ] Agree the exact metadata operations and authenticated owner/context policy; reject cross-owner scope and forged correlation fields.
- [ ] Qualify discovery/registration, redirects, token lifecycle, revocation, audience/scope enforcement and protocol negotiation on the actual selected Grok host/account; record companion platform evidence before changing the wire version, separately from native browser/approval qualification.
- [ ] Prove that secure setup and pairing secrets cannot enter model-visible or logged surfaces; test malformed input, injected instructions and sensitive metadata before activation.
- [ ] Exercise the controller metadata/outbox adapter across duplicate reads, reconnect, restart, metadata-wait cancellation, terminal races and uncertain notification delivery without introducing native commands or repeating effects.
- [ ] Independently verify fresh per-release approval in the real Bitwarden `UserClient`, including cached/timed auto-approval negatives. Scripted fixtures cannot satisfy this task.
- [ ] Qualify the confirmed normal Grok private-browser target, ownership, receiver identity and observation isolation before any native-fill claim. Preserve platform/product, approval/security and residency activation gates.
- [ ] If a local bridge is required, prove authenticated reachability and fixed metadata-only scope; deny generic CDP, Shell, clipboard and transcript operations.
- [ ] Update canonical requirements, acceptance criteria, configuration and operator guidance together for any authorized implementation; register and track any new flag before use.

### Future Considerations

- [ ] Qualify publication terms, exact dependency licenses, notices and reviewed immutable plugin/skill updates for the selected distribution channel.
- [ ] Evaluate metadata-only notification adapters only after their owner binding, disclosure policy and ambiguous-delivery behavior are verified. Chat approvals remain outside release authority.

## Related Decisions

- [Fresh human approval](0004-human-in-the-loop-approval-ux.md) governs each credential release independently of connector identity.
- [Browser control-plane isolation](0008-browser-cdp-control-plane-isolation.md) keeps general browser control outside the agent-accessible companion boundary.
- [Cloudflare-first infrastructure](0013-cloudflare-first-production-infrastructure.md) separates the hosted companion from host-side browser execution.
- [Two-stage metadata discovery](0014-metadata-discovery-vs-permission-gated-secret-release.md) separates opted-in metadata from permission to release a credential.
- [Restricted extension receiver](0016-extension-backed-approved-item-autofill.md) and [independent enrollment/leases](0020-independent-receiver-enrollment-and-live-leases.md) define secret handling and live authority.
- [Independent effect witnesses](0023-local-receiver-fill-and-independent-effect-witness.md) preserve uncertainty across controller restoration; UI appearance alone is insufficient effect proof.
- [Local managed discovery](0025-local-managed-discovery-and-targeted-release.md) qualifies a local profile without asserting upstream support or real human approval.

## References

- [Pinned six-repository source and license review](../analysis/grok-integration-reference-review.md).
- [MCP authorization, 2026-07-28](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization).
- [Current MCP protocol implementation](../../packages/mcp-plugin/src/protocol.ts) and [guidance-only tools](../../packages/mcp-plugin/src/tools.ts).
- [Current companion connection guide](../guides/grokbot-connection-guide.md).
- [Production activation gates](../spec/12-requirements-resolution.md).

---

*This proposal scopes authenticated companion metadata while retaining independent Bitwarden release approval and unqualified-platform activation gates.*
