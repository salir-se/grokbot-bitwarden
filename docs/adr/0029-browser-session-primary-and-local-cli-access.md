# ADR-029: Browser-session primary journey and optional local CLI access

**Date**: 2026-12-03
**Status**: Proposed; product journey selected by the owner, technical qualification pending. The optional CLI clause was resumed by the owner on 2026-12-07 under [ADR-050](0050-persistent-local-cli-access-source.md).
**Technology Radar**: ASSESS
**Supersedes**: Proposed CLI-first onboarding in ADR-001/004 and the exclusive metadata-only future journey in Proposed ADR-028, only for the separately qualified access-coordination profile
**Superseded by**: In part by Accepted [ADR-033](0033-owner-approval-modes-and-time-boxed-allowances.md) for the fresh-approval-per-release clause while an owner-set allowance is active. In part by Proposed [ADR-050](0050-persistent-local-cli-access-source.md) for the deferral of the optional CLI, its handoff and its reconnect rules.

## Context and Problem Statement

The owner wants to open our webpage, authorize their Bitwarden vault for a confirmed Grok Bot connection and keep access available only while that page remains connected. Users needing persistent availability should run a local CLI on a trusted device. Requiring a local command for the default journey adds setup friction; keeping an unlocked vault client on Cloudflare adds avoidable cloud custody and process management.

The existing public MCP endpoint supplies only non-secret guidance. Native local fixtures demonstrate receiver-owned decryption/input and opaque controller boundaries, but neither a supported browser vault client nor actual Grok Bot account/receiver installation. A successful account connection or a page left open cannot prove fresh per-release approval, receiver identity or website sign-in.

Browser close events are unreliable. The design must distinguish explicit revocation, observed disconnect, lease expiry after abrupt loss, already released credentials and already authenticated website sessions. Two-sided account confirmation must bind the same connection, rather than count two unrelated UI clicks.

## Decision Drivers

- **Simple default setup**: No local installation, CLI, container or copied pairing secret for temporary access.
- **Owner-controlled availability**: The open page owns unlocking capability; an optional CLI provides persistent availability.
- **Limited cloud custody**: Cloudflare routes metadata and sealed items without retaining independent vault-decryption ability.
- **Bounded revocation**: Source generations and short signed live leases fence abrupt loss and stale messages.
- **Secret-safe execution**: MCP/model and host controller remain outside the credential plaintext boundary.
- **Truthful consent**: Connection confirmation, per-release human approval and site authentication remain separate evidence.
- **Small implementation**: TypeScript/browser primitives and existing session/lease/outbox/effect mechanisms precede new infrastructure.

## Considered Options

### Option 1: Browser-owned temporary source plus optional local CLI (Selected product direction)

- **Pros**: Matches the requested journey, removes the default installation, keeps unlocking capability on an owner device and supports deliberate disconnect.
- **Cons**: Requires browser Bitwarden/auth/KDF compatibility, qualified approval/enrollment and bounded suspension/close semantics. An open mobile tab is not guaranteed to keep running.

### Option 2: Cloudflare-hosted unlocked vault client

- **Pros**: Can work without an owner page or local process remaining online.
- **Cons**: Gives the service vault-decryption capability, requires a different custody/recovery policy and does not naturally implement page-close withdrawal. Encrypting stored keys does not remove server custody while the service can unwrap them.

### Option 3: Local CLI as mandatory setup for everyone

- **Pros**: Reuses the existing owner-side process model and can remain available without an open page.
- **Cons**: Requires installation and device operation for a temporary task; does not satisfy the selected primary journey.

## Decision

Make browser-session access the default product journey and local CLI availability an explicit optional mode. The detailed [primary access design](../architecture/browser-session-access.md) owns the source boundary and lifecycle. The Worker hosts the webpage and authenticated MCP; the page performs vault login/unlock and releases only individually approved items sealed to a qualified receiver. Durable Objects coordinate metadata, account binding and current source generation. Persistent cloud unlocking material and an automatically surviving browser service worker are excluded.

Two-sided confirmation binds the authenticated Grok Bot principal and Vault Owner source to one fresh challenge, connection, source generation and permitted scope. The proposed browser source must qualify as the trusted Bitwarden vault-client approval surface; this does not assert an official Bitwarden consent API or relax the existing fresh per-release approval requirement. Session-level standing approval remains a separate unapproved policy change.

Require source-signed live leases, receiver/context binding and expiry checks at every final publication/effect boundary. Use five seconds after the last accepted source proof as a provisional qualification ceiling, not a measured SLA. Explicit Disconnect/observed closure fences immediately; abrupt loss expires within that bound. Existing grant/permit expiry can only shorten it. Closing the page cannot undo a submitted login, guarantee remote heap erasure or invalidate destination cookies. Reopening, reconnecting and changing source modes require fresh source authority and cannot replay old grants.

The proposed authenticated access-coordination MCP profile can carry opaque login intents and outcomes after separate schema/identity/approval qualification. It extends the earlier future metadata-only plan; the current public companion remains unchanged. It exposes no credential-returning tool, raw browser control or proxy to private authority/Broker/CDP sockets. Missing native receiver/context support returns unavailable. This source-mode decision does not remove the platform dependency for safe fill and normal post-login continuation.

Accepted foundation ADR bodies are unchanged. The Cloudflare-first infrastructure, Bun/TypeScript tooling, host-isolated controller, per-release approval, immutable migrations, discovery phases and release controls continue to apply. No runtime, dependency, feature flag or production activation changes in this documentation update.

## Consequences

### Positive Consequences

- Temporary users need only our webpage and their Grok Bot connection.
- Cloudflare needs no standing vault-decryption capability, CLI process or container for the selected default.
- The CLI and webpage share access semantics, revocation and encrypted item delivery rather than creating separate credential job engines.

### Negative Consequences

- Browser login/CORS/KDF/second-factor compatibility and asset supply-chain trust need explicit qualification. Operator-controlled frontend code is not an independent hardware trust root.
- Browser suspension may pause access even while the page looks open. Immediate physical-close revocation cannot be promised.
- Hosting an MCP endpoint still does not grant access to Grok Bot's private browser; genuine human approval and post-login continuation remain open gates.

### Neutral Consequences

- Persistent availability describes a running authorized source, not unlimited grants or unattended approval.
- Native schemas and the current three companion tools remain unchanged until a separately reviewed implementation.

## Implementation Requirements

### Immediate Tasks

- [ ] Qualify browser vault authentication/sync/decryption with supported KDF and second-factor profiles, using permitted dependencies and disposable data.
- [ ] Freeze and test two-sided principal/source/receiver binding and versioned opaque MCP coordination before advertising account support.
- [ ] Prove lease expiry, explicit disconnect, background suspension, restart, duplicate tab/mode switching and lost-receipt fencing.
- [ ] Prove real host receiver isolation, genuine fresh human release approval and usable post-login continuation.
- [ ] Implement the optional CLI with the same authority and recovery contract. The owner resumed it on 2026-12-07; [ADR-050](0050-persistent-local-cli-access-source.md) records the MVP scope, handoff, approval modes and reconnect window.

### Future Considerations

- Standing approval or persistent cloud custody requires its own explicit policy decision; neither is implied by persistent CLI mode. [ADR-050](0050-persistent-local-cli-access-source.md) is that explicit decision for owner-set allowances in the CLI; persistent cloud custody remains excluded.
- Any new runtime flag requires registered configuration and a real cleanup/graduation issue before enablement.

## Related Decisions

- [Pinned Agent Access transport](0001-agent-access-protocol-transport.md) supplies a candidate encrypted transport; browser ownership does not prove upstream client support.
- [Fresh per-release approval](0004-human-in-the-loop-approval-ux.md) remains mandatory; the new browser UserClient surface needs qualification.
- [Cloudflare-first hosting](0013-cloudflare-first-production-infrastructure.md) remains the hosting baseline; no cloud vault process is required by this journey.
- [Receiver-owned approved-item fill](0016-extension-backed-approved-item-autofill.md) and [independent live authority](0020-independent-receiver-enrollment-and-live-leases.md) retain their isolation, epoch and expiry boundaries.
- [Independent pre-effect witnesses](0023-local-receiver-fill-and-independent-effect-witness.md) prevent uncertain submission replay; page closure cannot erase their outcomes.
- [Persistent local CLI source](0050-persistent-local-cli-access-source.md) resumes the optional CLI with a handoff code, the page's approval modes and a one-minute reconnect window.
- [Metadata companion integration](0028-authenticated-grok-companion-integration.md) remains the limited profile; this decision proposes a separately qualified access-coordination extension.

## References

- [Primary journey and architecture](../architecture/browser-session-access.md), [canonical requirements](../spec/04-requirements.md#45-primary-browser-session-and-local-cli-access) and [planned verification](../spec/09-test-plan.md#primary-access-journey-qualification--proposed).
- [Cloudflare WebSockets](https://developers.cloudflare.com/durable-objects/best-practices/websockets/) and [browser lifecycle limitations](https://developer.mozilla.org/en-US/docs/Web/API/Navigator/sendBeacon).

---

The owner selected the two access modes; this Proposed ADR records their technical design and unfinished qualification without resuming implementation or approving publication.
