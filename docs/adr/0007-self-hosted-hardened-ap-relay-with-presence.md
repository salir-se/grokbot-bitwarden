# ADR-007: Self-Hosted Hardened `ap-relay` with Peer-Presence Extension and Rate Limiting

**Date**: 2026-12-02
**Status**: Proposed
**Technology Radar**: TRIAL
**Supersedes**: None
**Superseded by**: None

## Context and Problem Statement

Bitwarden Agent Access (ADR-001) uses a WebSocket relay (`ap-relay`) to route end-to-end encrypted Noise NNpsk2 frames between the Grok Bot Fill Executor (`RemoteClient`) and the user's Bitwarden `UserClient`. Initial specification drafts assumed a production-grade Bitwarden-hosted relay existed (Assumption A-2 / Dependency D-1) and that Grok Bot could detect whether a user's Bitwarden client was online via a 45 s heartbeat (`FR-2`, `NFR-5`, `AC-2.3`, `AC-12.2`).

Primary-source inspection of `bitwarden/agent-access` (`protocol-v0.md` §3, `crates/ap-relay/README.md`, `crates/ap-relay-protocol/src/messages.rs`, `crates/ap-cli/src/command/mod.rs`) uncovered **three critical infrastructure gaps**:
1. **Default Relay Is Non-Production (G-04)**: `DEFAULT_RELAY_URL = "wss://ap.lesspassword.dev"` is a demo instance whose README explicitly warns: *"This relay is not hardened for production. There are known reliability & safety improvements to be made."*
2. **Peer-Online Detection Is Impossible in Stock v0 (G-01)**: WebSocket ping/pong frames only check Executor-to-Relay liveness (`CLIENT_INACTIVITY_TIMEOUT = 120 s`), there is no E2E `ping`/`pong` message in Protocol v0, and stock `ap-relay` **silently drops** `Send` messages addressed to an offline peer with only a log warning. On stock `ap-relay`, Grok Bot cannot populate `user_client_online` or return immediate `USER_CLIENT_OFFLINE` — offline clients stall silently for 180 s until `APPROVAL_TIMEOUT`.
3. **No Built-In Rate Limiting (G-14 / A-10)**: While Grok Bot never hits Bitwarden Cloud APIs (whose rate limits are unpublished `HTTP 429` without headers), stock `ap-relay` has no per-IP connection caps, per-fingerprint message rate limits, or abuse protection.

Because `bitwarden/agent-access` is licensed under **Apache License 2.0**, SpaceXAI can operate and harden its own regional `ap-relay` cluster while preserving full wire compatibility with stock `aac listen` clients and allowing users to configure an alternate `relay_url` (FR-22).

## Decision Drivers

- **Production Reliability & SLA (D-1 / NFR-5 / NFR-7)**: Must support 10k concurrent WebSocket connections per region with predictable uptime, keepalives (45 s < 120 s timeout), and exponential reconnect backoff (1–60 s).
- **Immediate Offline Peer Detection (G-01 / AC-2.3 / AC-12.2)**: Agents and users need immediate `USER_CLIENT_OFFLINE` feedback (< 300 ms cached status in `GetCredentialProviderStatus`) rather than waiting 180 s for silent timeouts.
- **DoS & Abuse Protection (G-14 / NFR-6)**: Relay must enforce per-IP WebSocket connection caps, per-fingerprint message rate limits, and `MAX_NOISE_MESSAGE_SIZE` (65,535 B) payload limits.
- **Zero Plaintext Exposure**: Relay sees only Ed25519-authenticated ciphertext envelopes; compromising the relay must never reveal credentials or Noise session keys.
- **Regional Data Residency & Flexibility (FR-22 / NFR-12)**: Support regional SpaceXAI relay endpoints by default while keeping `relay_url` configurable per connection for enterprise/self-hosted users.
- **Cost Optimization & Open-Source Reuse**: Fork/build directly from Apache-2.0 `crates/ap-relay` rather than designing a custom relay protocol from scratch.

## Considered Options

### Option 1: SpaceXAI-Operated Hardened `ap-relay` (Apache-2.0) with Backwards-Compatible Presence Extension (Chosen)
- **Pros**: Eliminates dependency on non-production `wss://ap.lesspassword.dev`; enables immediate `user_client_online` status and `USER_CLIENT_OFFLINE` error reporting via `PeerStatus` / `DeliveryFailed` relay frames without breaking stock `aac listen` UserClients; adds production rate limiting, metrics, TLS termination, and regional residency; supports graceful fallback (`user_client_online: null`) when a user configures a third-party stock relay.
- **Cons**: SpaceXAI owns 24/7 relay operations, on-call, and upstream rebase maintenance; requires users running `aac listen` to pass `--relay wss://<spacexai-relay>` (shown in the Connect card instructions).

### Option 2: Use Bitwarden's Default Demo Relay (`wss://ap.lesspassword.dev`)
- **Pros**: Zero infrastructure to deploy or operate; works with stock `aac listen` without a `--relay` flag.
- **Cons**: Explicitly documented by Bitwarden as *"not hardened for production"*; no SLA, no rate limiting, no regional data residency, and silently drops offline-peer messages (breaking `FR-2`, `AC-2.3`, `AC-12.2`). Classified as HOLD.

### Option 3: Build a Proprietary SpaceXAI Relay Protocol from Scratch
- **Pros**: Full control over presence, delivery receipts, and auth semantics.
- **Cons**: Breaks compatibility with Bitwarden's `aac listen` CLI and future native Bitwarden desktop/mobile UserClients (`#166`); violates the spec's hard out-of-scope constraint against inventing a new protocol.

## Decision

We will elevate a **SpaceXAI-operated, hardened build of Apache-2.0 `ap-relay`** to the **baseline MVP infrastructure** (deployed per Grok Bot region, configurable via `provider_connection.relay_url` per FR-22) and add two backwards-compatible extensions plus production hardening:

1. **Peer-Presence & Offline Delivery Notification (G-01)**: Add an optional relay frame `PeerStatus(fingerprint) -> PeerStatusResponse { online: bool }` (or `DeliveryFailed { destination, reason: "offline" }` on `Send`) consumed only by the Grok Bot Fill Executor. Stock `aac listen` UserClients require zero changes; they simply connect with `--relay wss://relay.<region>.grokbot...`. When a connection uses an external stock relay lacking this extension, the Fill Executor gracefully degrades: `GetCredentialProviderStatus` sets `user_client_online: null`, `degraded` reflects relay connectivity only, and offline peers surface as `APPROVAL_TIMEOUT`.
2. **Production Rate Limiting & Payload Caps (G-14, NFR-6)**: Enforce per-IP WebSocket connection limits, per-fingerprint message rate limits aligned with NFR-6 (e.g., burst headroom above 20 `credential-request`/hour), and strict `MAX_NOISE_MESSAGE_SIZE` (65,535 B) frame enforcement.
3. **Observability & Hardening (NFR-5, NFR-9)**: Add Prometheus metrics (active connections, dropped offline frames, rate-limit hits, handshake latency), structured metadata-only logs (no payloads), TLS 1.3 termination, and horizontal scaling for >= 10k connections/region (NFR-7).
4. **Upstream Contribution**: Propose the `PeerStatus` / `DeliveryFailed` relay extension and an E2E `ping`/`pong` `ProtocolMessage` upstream to `bitwarden/agent-access` for protocol v1.

```json
// Backwards-compatible relay extension frames (Executor <-> SpaceXAI ap-relay only)
{ "type": "PeerStatus", "fingerprint": "<64-hex-userclient-pubkey-sha256>" }
{ "type": "PeerStatusResponse", "fingerprint": "<64-hex>", "online": true }
{ "type": "DeliveryFailed", "destination": "<64-hex>", "reason": "offline" }
```

## Consequences

### Positive Consequences
- **Production-Grade Availability**: Removes the single biggest external operational blocker (D-1 / A-2) and supports 10k connections/region with proper TLS, monitoring, and DDoS throttling.
- **Restores Full Spec Compliance (G-01)**: Enables cached `user_client_online: boolean` in `GetCredentialProviderStatus` (<= 300 ms, NFR-3) and immediate `USER_CLIENT_OFFLINE` errors (`AC-2.3`, `AC-12.2`).
- **Zero Impact on E2E Security**: Relay remains cryptographically blind to credentials (Noise NNpsk2 ciphertext only).
- **Zero UserClient Forking**: Works with unmodified upstream `aac listen` binaries.

### Negative Consequences
- **Operational & On-Call Burden**: SpaceXAI must deploy, monitor, patch, and scale regional `ap-relay` instances.
- **Extra CLI Flag for Users**: MVP users running `aac listen` must pass `--relay wss://<spacexai-relay>` (mitigated by providing a copy-paste command in the Connect card).
- **Upstream Fork Drift**: Custom presence frames and rate limiting must be rebased when tracking upstream `bitwarden/agent-access` releases.

### Neutral Consequences
- **Stock Relay Fallback Preserved**: Users pointing `relay_url` at a custom or future Bitwarden-hosted production relay still work seamlessly with `user_client_online: null`.
- **Demo Relay Classified as HOLD**: `wss://ap.lesspassword.dev` is disallowed in production environments.

## Implementation Requirements

### Immediate Tasks
- [ ] Fork/vendor Apache-2.0 `crates/ap-relay` pinned to the same commit as ADR-001.
- [ ] Implement `PeerStatus` / `DeliveryFailed` extension frames, per-IP connection limits, per-fingerprint message rate limits, and 65,535 B payload enforcement.
- [ ] Deploy regional `ap-relay` services with TLS 1.3, 45 s keepalive verification, Prometheus metrics, and runbook alerts.
- [ ] Implement graceful stock-relay fallback (`user_client_online: null`) in Fill Executor when a custom `relay_url` does not advertise presence support.

### Future Considerations
- [ ] Submit PR/RFC for `PeerStatus` / `DeliveryFailed` and E2E `ping`/`pong` upstream to `bitwarden/agent-access`.
- [ ] Re-evaluate switching default `relay_url` if Bitwarden launches a production-hardened, SLA-backed relay in the future.

## Related Decisions

- **ADR-001**: Base Credential Release on Bitwarden Agent Access Protocol v0 - Defines the Noise NNpsk2 protocol carried over this relay.
- **ADR-003**: KMS Envelope Encryption for Pairing and Noise Session Keys - Supplies the Ed25519 identity key used by the Fill Executor to authenticate with the relay.
- **ADR-004**: Human-in-the-Loop Approval UX - Relies on peer-presence detection to tell users immediately when their Bitwarden client is offline.
- **ADR-009**: Multi-Provider `CredentialProvider` Abstraction - Surfaces `user_client_online` and `degraded` health state through `GetCredentialProviderStatus`.

## References

- [Agent Access `ap-relay` README ("not hardened for production")](https://github.com/bitwarden/agent-access/blob/main/crates/ap-relay/README.md)
- [Agent Access Protocol v0 (§3 Relay & §3.3 Silent Drop on Offline Peer)](https://github.com/bitwarden/agent-access/blob/main/protocol-v0.md)
- [Agent Access Apache-2.0 License](https://github.com/bitwarden/agent-access/blob/main/LICENSE.txt)
- [Spec Pack: `11-gap-analysis-and-research.md` (G-01, G-04, G-14)](../../bitwarden-grokbot/11-gap-analysis-and-research.md)

---

*Establishes a SpaceXAI-operated, hardened Apache-2.0 `ap-relay` with backwards-compatible peer-presence and rate-limiting extensions as the MVP relay baseline.*
