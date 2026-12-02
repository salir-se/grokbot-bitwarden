# `@salir/gbb-key-authority`

Local development key authority for the `local-sealed-v1` receiver profile. It owns randomized pairing material, recipient enrollment, signed HPKE capsules, five-second live-use leases and an independent SQLite generation/revocation ledger. It is not a production KMS, identity attestation service or a fresh-human-approval mechanism. Production environment settings are refused.

```mermaid
flowchart LR
  M["Independently trusted management process"] -->|"FD 3: bounded NDJSON"| A["Local authority daemon"]
  A -->|"FD 4: management responses only"| M
  C["Opaque host controller"] -->|"Private Unix HTTP socket"| A
  A --> L["Independent SQLite ledger\nGenerations, sequences and terminal fences"]
  A --> R["Private local root file\nSeparate from application D1/SQLite"]
  A -->|"Signed capsule and live lease"| C
  C -->|"Ciphertext and signed metadata only"| E["Independently enrolled receiver\nNonextractable recipient private key"]
```

`LocalKeyAuthority.open({directory, now?, cleanupAcknowledged?})` creates a private local state directory, `root.key` and `ledger.sqlite`. Existing state must remain private and readable; a missing/mismatched root or unsupported ledger cannot silently create a replacement. AES-256-GCM encrypts the signing/sealing private keys, receiver identity, PSK and Noise state at rest. The plaintext 32-byte root file is protected by directory/file permissions and belongs to the independent authority, never the application snapshot or controller. Root-file access, a same-UID attacker or root defeats this local boundary. Separate administrator/KMS policies, tamper-resistant rollback authority, secure real PSK ingress and deployed receiver attestation remain unavailable production gates.

Management `provision` generates fresh random PSK and receiver identity material. Its returned `SecretBytes` belongs to the trusted management caller and must be wiped after its secure pairing delivery. `enroll` requires that pairing reference, exact owner/connection offer, independently approved artifact SHA-256 and controller identity. A receiver's `build_id` is a label, not artifact attestation; the management process must verify the actual artifact receipt independently. No controller HTTP operation can provision, enroll, export keys or acknowledge cleanup.

Controller methods `issueCapsule`, `issueLease`, `checkpoint`, `status` and `revoke` expose only ciphertext and bounded signed metadata. Capsule signatures cover the entire body; HPKE AAD omits `sealed`. Capsules bind the enrolled user, connection, epoch, recipient key hash, offer nonce, build label and monotonic generation. They are idempotent while outstanding for 30 seconds; expiry does not mint a replacement. The receiver separately consumes its nonce once. New epochs require explicit management enrollment and the previous live lease's expiry. Lease sequence increases durably across restart, permits last at most five seconds, and an expired epoch cannot renew. Clock rollback against the persisted authority clock fails closed.

The first committed checkpoint consumes its bootstrap offer: the cached capsule and PSK are cleared in the same transaction, and no new capsule may be minted for that enrollment. Rotation/revocation also clear obsolete capsule copies. A missing acknowledgment requires checkpoint/status recovery or explicit new management enrollment, never replaying a consumed bootstrap offer. Defensive revocation remains available during clock rollback, and exact revoke retries return the existing terminal generation.

Checkpoint signatures use the enrolled receiver identity. HPKE hides the Noise state from the host controller; the authority validates the restored state, atomically commits its sequence and encrypted state, and clears the persisted PSK. Equal sequence/digest retries return the original still-valid acknowledgment; conflicting or older state is denied. Recovery capsules contain only the last committed transport state plus receiver identity, with the checkpoint counter preserved. Credential payloads and grants are never stored. Restarted receivers require a new management-approved epoch and cannot restore old grants.

Revocation immediately fences live issuance and increases the durable generation. Completed pairings retain the original encrypted cleanup-only identity/Noise source blobs on the terminal enrollment, inaccessible to capsule, lease or recovery paths. An envelope preserves their owner, connection, epoch, generation and original authenticated-encryption contexts. Revocation does not decrypt these sources: corrupt encrypted material or clock metadata cannot block the atomic terminal fence. Source integrity remains explicitly unverified and `cleanup_pending` remains true without an independently trusted cleanup acknowledgment. `confirmCleanup` is management-only, invokes the injected acknowledgment port and fails closed when absent; the CLI provides no cleanup acknowledgment operation. This package implements no real remote cleanup adapter and makes no verified-erasure or backup-deletion claim. Reprovision after revoke creates fresh pairing material and preserves generation; cleanup tombstones remain independent. A provisional local cap of 10,000 connection/enrollment rows refuses new work instead of deleting revocation evidence. This is not a measured production capacity claim.

## Local management daemon

```bash
bun run packages/key-authority/src/cli.ts --local --state-dir <private-state-dir> --socket <private-socket-path>
```

Launch through a trusted supervisor with inherited management read FD 3 and write FD 4. Both must be pipes/sockets; absent pipes, production profiles and unsupported arguments fail with a fixed error. The socket parent must be private and its path unused; the daemon never replaces an existing socket. A stale socket after an unclean exit needs separately reviewed removal after confirming the prior process is gone. Keep state outside application backups and source control (the package's `.local-state/` path is ignored).

Management NDJSON uses a UUID `id` and `operation: provision|enroll|revoke|shutdown`; provisioning PSK is serialized **only to FD 4**. Management input is processed sequentially with a 16-KiB line ceiling. Normal stdout contains one readiness object with the socket path and public configuration. Errors never reflect caller bodies or key material.

The mode-0600 Unix socket accepts only HTTP POST `/capsule`, `/lease`, `/checkpoint`, `/status` and `/revoke`. Capsule/lease take `{enrollment_ref}`; status takes `{user_id,connection_id}`; revoke takes `{enrollment_ref,expected_generation}`. Checkpoint uses the shared signed submission. Bodies are bounded at 16 KiB, body reads at two seconds and concurrent requests at 16; unknown routes and malformed values fail closed. These permissions do not authenticate separate controllers sharing a Unix UID. Remote authority adapters remain unavailable.

## Verification

```bash
bun test packages/key-authority
bun test packages/key-authority/test/daemon.outcome.test.ts
```

Tests use randomized disposable material and real local SQLite/Unix HTTP/management pipes. They cover foreign enrollment, recipient mismatch, signature/Noise-state failures, checkpoint idempotency, PSK retirement, recovery, expiry, durable revocation, clock rollback, unreadable roots, cleanup-only retention and management/socket separation. All test state is created under `TMPDIR` and removed. Shared full-project coverage and real receiver integration are coordinated by the PR author; these package tests alone do not qualify production activation. Explicit buffer wiping limits owned secret lifetime without proving complete JavaScript heap erasure.

The native compilation outcome builds the actual authority CLI from a disposable source copy, removes that copy and runs the compiled binary's complete management/socket lifecycle from empty scratch. The immutable SQL migration is embedded with Bun's text loader; compiled startup does not depend on a source-tree migration file. Corrupted or noncanonical independent clock metadata is rejected without silently resetting its fence.
