# ADR-015: Hibernating Connection Gateways Before Fingerprint Routing

**Date**: 2026-12-02
**Status**: Accepted (2026-12-02; implementation merged in [PR #11](https://github.com/salir-se/grokbot-bitwarden/pull/11))
**Technology Radar**: TRIAL
**Supersedes**: None; implementation refinement of ADR-013
**Superseded by**: None

## Context and Problem Statement

The accepted hosting decision assigns one relay coordinator to each verified fingerprint. Released Agent Access v0.11.0 clients connect to an unchanged relay URL before revealing their public identity: the relay first sends a random challenge, and only the client's signed response establishes its fingerprint. A WebSocket already accepted by one Durable Object cannot be transferred to another object after this exchange.

Routing directly from a client-supplied fingerprint would require a new URL/onboarding convention and must never establish authentication. Keeping all sockets in one global object would discard the accepted fingerprint routing topology. PR-04 needs a local-first implementation that preserves both the released wire protocol and fingerprint coordination.

## Decision Drivers

- **Released-client compatibility**: Preserve `/ws` and root WebSocket URLs and upstream JSON frames.
- **Verified identity**: Derive the address only from a successfully verified Ed25519 challenge response.
- **Consistent fan-out**: Enforce at most five live registrations per fingerprint.
- **Hibernation safety**: Restore socket identity from attachments and rate/member state from Durable Object storage.
- **Bounded scope**: Add no Noise implementation, private presence service, database migration or production activation.

## Considered Options

### Option 1: Per-connection gateway plus per-fingerprint coordinator (Chosen for implementation)
- **Pros**: Keeps the released URL and signed challenge flow; preserves globally consistent fingerprint routing; accepted sockets hibernate.
- **Cons**: Adds a Durable Object per connection, a gateway binding/migration, and extra internal forwarding hops. Earlier cost estimates require remeasurement.

### Option 2: Fingerprint in the initial URL, verified after challenge
- **Pros**: One object can directly accept every socket for that fingerprint.
- **Cons**: Requires client endpoint configuration beyond the released shared relay URL; an unverified hint is insufficient authorization.

### Option 3: One global socket hub
- **Pros**: Minimal cross-object routing.
- **Cons**: Replaces the accepted fingerprint topology and concentrates capacity and availability in one actor.

## Decision

Use `ConnectionGatewayDurableObject` to accept one hibernating WebSocket and issue its random challenge. Verify the pinned upstream COSE-encoded Ed25519 proof, derive SHA-256 of the raw public key, and register the gateway ID with `PeerRelayDurableObject` addressed through `idFromName(fingerprint)`. Independently named IP admission actors enforce shared per-IP bounds. No URL or user-supplied source/header authenticates a peer.

The gateway queues client messages so an immediately following `Send` waits for authentication. Private binding requests remain reentrant, preventing deadlock when peers send concurrently or address themselves. A sender coordinator checks gateway membership and replaces the source from verified registration; a recipient coordinator fans out through private gateway bindings. The public Worker exposes only health and upgrade routes, never internal delivery or registration routes.

Registrations and fixed-window rate counters persist in coordinator storage. Socket attachments retain the public challenge/deadline and authenticated fingerprint across hibernation. Confirmed closed gateways are pruned; temporary reachability failures retain their slots and do not prevent delivery to healthy recipients. Authentication deadlines use alarms, not isolate-resident timers.

This design trusts the deployed Worker/DO code and its private bindings. It does not claim that authentication survives a malicious Cloudflare account administrator replacing code. Noise remains an opaque end-to-end payload; external key authority and host-side execution controls remain separate workstreams.

## Consequences

### Positive Consequences
- Standard URL peers authenticate and exchange opaque payloads across fingerprint coordinators.
- The 65,535-byte decoded payload ceiling is separate from the JSON envelope allowance.
- Socket caps and rate windows do not reset when a coordinator or gateway is reconstructed.

### Negative Consequences
- Extra actors and forwarding calls change the cost/latency model; no 10k-capacity or earlier dollar estimate is validated by PR-04.
- A peer can spend one gateway allocation before IP admission rejects it; production ingress WAF/billing controls still need validation.

### Neutral Consequences
- PR-05 presence/Cron and rendezvous-code pairing are not implemented here.
- `APP_ENV=production` remains blocked; local relay execution requires explicit `APP_ENV=local`.

## Implementation Requirements

- [x] Add gateway binding and additive Durable Object migration.
- [x] Test actual Worker/DO routing, maximum payload and five-socket cap in Wrangler/workerd.
- [x] Test serialized state reconstruction, clock-controlled budgets, auth failure and fan-out cleanup.
- [ ] Verify actual idle eviction/resumption on the deployed Cloudflare runtime; reconstruction tests are not proof of host eviction.
- [ ] Benchmark internal-hop cost/latency and validate production WAF limits before enabling a live relay.

## Related Decisions

- [Cloudflare hosting and fingerprint coordination](0013-cloudflare-first-production-infrastructure.md) — retained topology.
- [Relay hardening and private presence](0007-self-hosted-hardened-ap-relay-with-presence.md) — presence remains a separate slice.
- [Host browser control-plane isolation](0008-browser-cdp-control-plane-isolation.md) — unaffected by relay infrastructure.

## References

- [Pinned v0.11.0 relay handler](https://github.com/bitwarden/agent-access/blob/3b000d15af71be5ddcf8893b099f3a66d386be9d/crates/ap-proxy/src/server/handler.rs)
- [Pinned identity and challenge implementation](https://github.com/bitwarden/agent-access/blob/3b000d15af71be5ddcf8893b099f3a66d386be9d/crates/ap-proxy-protocol/src/auth.rs)
- [Cloudflare WebSocket Hibernation API](https://developers.cloudflare.com/durable-objects/best-practices/websockets/)

*Preserves released-client authentication and fingerprint routing by keeping socket ownership in hibernating connection gateways.*
