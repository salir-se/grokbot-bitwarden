# ADR-003: KMS Envelope Encryption for Pairing and Noise Session Keys

**Date**: 2026-12-02
**Status**: Proposed
**Revision**: DRAFT v3 alignment; proposed behavior, not an accepted decision or production authorization.
**Technology Radar**: ADOPT
**Supersedes**: None
**Superseded by**: None

## Context and Problem Statement

Establishing and maintaining a persistent Bitwarden Agent Access connection requires storing sensitive cryptographic material per connection: the `RemoteClient` Ed25519 identity key seed (which has no in-protocol key rotation in protocol v0), the transient Pre-Shared Key (PSK) during pairing, and the CBOR-serialized `PersistentTransportState` for the Noise NNpsk2 session (which automatically rekeys every 24 hours). These keys must survive Fill Executor restarts so users are not forced to re-pair on every deployment or container recycle, yet they must be completely inaccessible to the LLM, agent Shell, and even the non-isolated `BitwardenProvider` backend service.

During the v2 gap analysis, three subtle security and reliability edge cases emerged around key lifecycle management:
1. **Unrecoverable Noise Desync (G-11 / E-11)**: Deleting `psk_enc` immediately after pairing improves forward secrecy, but if a connection's rekey counter drifts beyond `MAX_REKEY_GAP` (1,024 intervals) or DB rollback corrupts `noise_state_enc`, the Noise session enters `Desynchronized` and cannot auto-re-handshake without a PSK. The state machine must handle this cleanly by transitioning to `revoked` (`revoke_reason: "noise_desync"`, surfaced externally as `reconnect_required`).
2. **KMS Outage Resilience (G-11)**: A transient cloud KMS outage must not drop live connections or falsely revoke healthy pairings.
3. **Pairing Token Leakage via Chat (G-07 / SEC-5)**: Users may accidentally paste a 129-character `PskToken` (`hex(psk)_hex(fingerprint)`), an 11-character Rendezvous code (`XXX-XXX-XXX`), or an 88-character `BW_SESSION` key into chat instead of the Connect card's secure field; ingress scrubbing must deterministically redact and burn these secrets before persistence or LLM ingestion.

## Decision Drivers

- **Zero Agent & Backend Exposure (SEC-4 / INV-6)**: Cryptographic keys must be write-only in UI/APIs, encrypted at rest, and decryptable only inside the isolated Fill Executor.
- **Minimal Blast Radius**: Compromising the Grok Bot primary database or `BitwardenProvider` service must yield only KMS-wrapped ciphertext, never usable session keys.
- **Session Durability Across Restarts (E-12)**: Connections must automatically recover from Fill Executor crashes/deployments without forcing user re-pairing.
- **Regional Data Residency (NFR-12)**: Connection records and KMS wrapping keys must stay within the user's Grok Bot region.
- **Reliability Under KMS Faults (G-11)**: Transient KMS failures must degrade gracefully without falsely revoking active connections.
- **Deterministic Revocation (FR-13 / SEC-10)**: User Disconnect must destroy identity keys, PSK, and Noise state within <= 5 s.

## Considered Options

### Option 1: Per-Connection KMS Envelope Encryption in Primary DB, Decrypted Only in Fill Executor (Chosen)
- **Pros**: Survives executor restarts cleanly; enforces strict separation of duties (`BitwardenProvider` stores ciphertext + metadata only, Fill Executor holds KMS decrypt IAM permission); supports regional KMS keys (NFR-12) and <= 5 s live-key removal on Disconnect; backup erasure is a separate unresolved policy; well-understood production pattern.
- **Cons**: Introduces cloud KMS operational dependency and IAM complexity; deleting `psk_enc` post-handshake means Noise `Desynchronized` states require user re-pairing (`reconnect_required`); no in-protocol Ed25519 identity rotation in v0.

### Option 2: Keep Identity Keys and Noise State in Fill Executor RAM Only
- **Pros**: Zero database encryption or KMS dependency; zero persistent key material at rest.
- **Cons**: Every executor restart, scaling event, or deployment destroys all user connections, forcing repeated manual re-pairing — unacceptable user experience.

### Option 3: Store Keys in Grok Bot Vault or Box Filesystem
- **Pros**: Reuses existing storage mechanisms without new KMS integration.
- **Cons**: Violates SEC-3/SEC-4/INV-6 because the agent or box environment has access paths to Vault metadata/box files; mixes user-facing login secrets with internal transport identity keys.

### Option 4: Store Keys in HashiCorp Vault / Dedicated External Secret Store
- **Pros**: Built-in secret leasing, audit logging, and key rotation primitives.
- **Cons**: Adds a new stateful infrastructure cluster to operate per region when the primary DB + regional cloud KMS already satisfies envelope encryption with lower operational cost and latency.

## Decision

We will store per-connection cryptographic material (`remote_identity_enc`, transient `psk_enc`, and `noise_state_enc`) in a deletable regional `provider_connection_key` child row using **envelope encryption with a per-connection data encryption key (DEK) wrapped by regional cloud KMS**, granting `kms:Decrypt` permission exclusively to the isolated Fill Executor (ADR-002).

Key lifecycle and resilience rules:
1. **Write-Only Ingress & Chat Redaction (SEC-5, G-07)**: Pairing tokens are accepted solely via the Connect card's secure field. Chat ingress scrubs and burns leaked secrets before transcript persistence or LLM delivery using exact patterns: `PskToken` (`\b[0-9a-fA-F]{64}_[0-9a-fA-F]{64}\b`), context-gated `RendezvousCode` (`\b[A-Z0-9]{3}-[A-Z0-9]{3}-[A-Z0-9]{3}\b`), and `BW_SESSION` (`^[A-Za-z0-9+/]{86}==$`).
2. **Post-Pairing PSK Erasure & Desync Recovery (G-11)**: Once the Noise NNpsk2 handshake succeeds and `noise_state_enc` is persisted, erase `psk_enc` (`NULL`). If a session later hits `Desynchronized` (e.g., gap > `MAX_REKEY_GAP` = 1,024 intervals or state rollback), transition to `revoked` (`revoke_reason: "noise_desync"`), surface `state: "reconnect_required"` in `GetCredentialProviderStatus`, and prompt the user to re-pair.
3. **KMS Fault Tolerance (G-11)**: The Fill Executor caches decrypted Noise session state in memory while the WebSocket is live so transient KMS outages do not interrupt active connections. On cold-start KMS decrypt failure, return `INTERNAL` (`retryable: true`, `next_action: "retry_after"`) without transitioning the connection to `revoked`.
4. **Replay Hardening Across Restarts (G-06)**: Because `ap-noise` keeps `seen_nonces` in RAM only, optionally persist a per-connection `last_seen_timestamp` high-water mark alongside `noise_state_enc` in addition to the active-`requestId` guard in ADR-001.
5. **Disconnect & Retention (FR-13, §7.2)**: Disconnect disables authorization before removing live identity/PSK/Noise/DEK buffers and their live-store encrypted copies within <= 5 s. A `provider_connection` metadata row exists while pairing without inventing a peer fingerprint or Noise state. Its `provider_connection_key` child contains `wrapped_dek` and the encrypted identity; Noise state is nullable until handshake completes. Connected/degraded transitions require the complete child in one transaction. Disconnect deletes the key child, independently of metadata retention. Metadata retention and foreign-key cleanup follow §7.2. Restoring a backup must not reactivate a disconnected connection. Deleting a database ciphertext does not prove cryptographic erasure of backups: backup/key retention and restore exclusion require security-owner approval before production activation.

```sql
-- provider_connection_key child row, deleted on disconnect (full schema in §7.2)
wrapped_dek          bytea NOT NULL,
remote_identity_enc  bytea NOT NULL,
psk_enc              bytea NULL,  -- Pairing only; erased after successful handshake
noise_state_enc      bytea NULL   -- Required by connected/degraded transition, absent before handshake
```

## Consequences

### Positive Consequences
- **Defense-in-Depth Isolation**: A compromise of `BitwardenProvider` or the primary DB exposes zero usable pairing or Noise transport keys.
- **Zero-Friction Restarts**: Executor deployments and horizontal sharding by `connection_id` (NFR-7) recover connections seamlessly from `noise_state_enc`.
- **Live Revocation Semantics**: Authorization is disabled before live keys and grants are removed within <= 5 s. Backup deletion/crypto-erasure is not claimed by this bound and remains a separate release decision.
- **Regional Compliance**: Per-region KMS keys satisfy NFR-12 data residency requirements without cross-region key replication.

### Negative Consequences
- **Manual Re-Pairing on Desync (G-11)**: Erasing `psk_enc` post-handshake trades automatic re-handshake recovery for stronger forward secrecy; any `noise_desync` requires user intervention.
- **KMS Operational Dependency**: Cold-start connection recovery depends on regional KMS availability and strict IAM role separation between `BitwardenProvider` and Fill Executor.
- **No In-Protocol Key Rotation**: Rotating the `RemoteClient` Ed25519 identity key requires full disconnect and re-pair until Agent Access adds identity rotation.

### Neutral Consequences
- **Consistent Pattern for P3 Secrets Manager**: ADR-005 reuses this exact KMS envelope encryption pattern for `BWS_ACCESS_TOKEN`.
- **State Mapping Convention**: Internal connection state `revoked` (including `noise_desync`) maps cleanly to external tool status `reconnect_required`.

## Implementation Requirements

### Immediate Tasks
- [ ] Provision per-region cloud KMS keys with IAM policies restricting `kms:Decrypt` exclusively to the Fill Executor workload identity.
- [ ] Implement envelope encryption/decryption helper for `remote_identity_enc`, `psk_enc`, and `noise_state_enc` with automatic `psk_enc = NULL` erasure post-handshake.
- [ ] Implement chat ingress redaction rules for `PskToken`, `RendezvousCode`, and `BW_SESSION` (SEC-5, G-07, T-SEC-03).
- [ ] Implement in-memory Noise state caching and cold-start `INTERNAL` (`retryable: true`) KMS failure handling (G-11) plus chaos tests (§9.1).

### Future Considerations
- [ ] Persist optional `last_seen_timestamp` high-water mark per connection to tighten post-restart replay defense (G-06).
- [ ] Add automated Ed25519/ML-DSA-65 identity key rotation when Agent Access protocol v1 introduces a rotation flow.

## Related Decisions

- **ADR-001**: Base Credential Release on Bitwarden Agent Access Protocol v0 - Defines the Ed25519 identity, PSK, and Noise `PersistentTransportState` persisted here.
- **ADR-002**: Isolated Fill Executor Behind FillBackend Interface - Holds exclusive KMS decrypt permission and caches decrypted Noise state in memory.
- **ADR-005**: Bitwarden Secrets Manager for Machine Secrets - Reuses this KMS envelope encryption pattern to store `BWS_ACCESS_TOKEN`.
- **ADR-007**: Self-Hosted Hardened `ap-relay` with Peer-Presence Extension - Uses the persisted Ed25519 identity key to authenticate WebSocket connections to the relay.

## References

- [Agent Access Protocol v0: Session Persistence & 24h Rekey](https://github.com/bitwarden/agent-access/blob/main/protocol-v0.md)
- [Spec Pack: `07-architecture.md` (§7.2 Data Model, §7.4.1 Connection State Machine)](../spec/07-architecture.md)
- [Spec Pack: `08-adrs.md` (ADR-3) and `11-gap-analysis-and-research.md` (G-06, G-07, G-11)](../spec/11-gap-analysis-and-research.md)

---

*Establishes regional cloud KMS envelope encryption decrypted solely inside the Fill Executor as the storage standard for pairing tokens, identity keys, and Noise session state.*
