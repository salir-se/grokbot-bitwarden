# `@salir/gbb-key-authority`

Local development key authority for the `local-sealed-v1` receiver profile. It owns randomized pairing material, recipient enrollment, signed HPKE capsules, five-second live-use leases and independent SQLite generation/revocation/pre-effect witnesses. It is not a production KMS, identity attestation service or fresh-human-approval mechanism. Production settings are refused.

## Responsibilities

- Own local pairing material, recipient enrollment, signed HPKE capsules and five-second live-use leases for the `local-sealed-v1` profile (`src/authority.ts`).
- Keep an independent SQLite ledger of generations, revocations and pre-effect fill witnesses, separate from application storage.
- Serve the controller over a private Unix HTTP socket and trusted management over inherited pipes, as a standalone binary (`src/cli.ts`, `build.ts`).

## Architecture overview (C4 container view)

```mermaid
flowchart LR
  classDef comp fill:#85BBF0,stroke:#5D82A8,color:#000000
  classDef cont fill:#438DD5,stroke:#2E6295,color:#FFFFFF
  classDef ext fill:#999999,stroke:#6B6B6B,color:#FFFFFF
  M["[Person/System] Independently trusted management process"]:::ext
  subgraph KA["packages/key-authority"]
    A["[Container] Local authority daemon\nLocalKeyAuthority + CLI"]:::cont
    L[("[Container] Independent SQLite ledger\nGenerations, sequences and terminal fences")]:::cont
    R[("[Container] Private local root file\nSeparate from application D1/SQLite")]:::cont
  end
  C["[Container] Opaque host controller\npackages/fill-executor"]:::ext
  E["[Container] Independently enrolled receiver\nNonextractable recipient private key"]:::ext
  M -->|"FD 3: bounded NDJSON"| A
  A -->|"FD 4: management responses only"| M
  C -->|"Private Unix HTTP socket"| A
  A --> L
  A --> R
  A -->|"Signed capsule and live lease"| C
  C -->|"Ciphertext and signed metadata only"| E
```

`LocalKeyAuthority.open({directory, now?, cleanupAcknowledged?})` creates a private local state directory, `root.key` and `ledger.sqlite`. Existing state must remain private and readable; a missing/mismatched root or unsupported ledger cannot silently create a replacement. AES-256-GCM encrypts the signing/sealing private keys, receiver identity, PSK and Noise state at rest. The plaintext 32-byte root file is protected by directory/file permissions and belongs to the independent authority, never the application snapshot or controller. Root-file access, a same-UID attacker or root defeats this local boundary. Separate administrator/KMS policies, tamper-resistant rollback authority, secure real PSK ingress and deployed receiver attestation remain unavailable production gates.

Management `provision` generates fresh random PSK and receiver identity material. Its returned `SecretBytes` belongs to the trusted management caller and must be wiped after secure pairing delivery. `enroll` requires the pairing reference, exact owner/connection offer, independently approved full-artifact SHA-256 and controller identity. `build_id` is a label, not attestation; management must independently verify artifact bytes/privileges. No controller HTTP operation can provision, enroll, export keys or confirm the authority's remote cleanup tombstone.

Controller methods `issueCapsule`, `issueLease`, `checkpoint`, `status` and `revoke` expose only ciphertext and bounded signed metadata. Capsule signatures cover the entire body; HPKE AAD omits `sealed`. Capsules bind the enrolled user, connection, epoch, recipient key hash, offer nonce, build label and monotonic generation. They are idempotent while outstanding for 30 seconds; expiry does not mint a replacement. The receiver separately consumes its nonce once. New epochs require explicit management enrollment and the previous live lease's expiry. Lease sequence increases durably across restart, permits last at most five seconds, and an expired epoch cannot renew. Clock rollback against the persisted authority clock fails closed.

The first committed checkpoint consumes its bootstrap offer: the cached capsule and PSK are cleared in the same transaction, and no new capsule may be minted for that enrollment. Rotation/revocation also clear obsolete capsule copies. A missing acknowledgment requires checkpoint/status recovery or explicit new management enrollment, never replaying a consumed bootstrap offer. Defensive revocation remains available during clock rollback, and exact revoke retries return the existing terminal generation.

Checkpoint signatures use the enrolled receiver identity. HPKE hides the Noise state from the host controller; the authority validates the restored state, atomically commits its sequence and encrypted state, and clears the persisted PSK. Equal sequence/digest retries return the original still-valid acknowledgment; conflicting or older state is denied. Recovery capsules contain only the last committed transport state plus receiver identity, with the checkpoint counter preserved. Credential payloads and grants are never stored. Restarted receivers require a new management-approved epoch and cannot restore old grants.

Revocation immediately fences live issuance and increases the durable generation. Completed pairings retain original encrypted cleanup-only identity/Noise sources on the terminal enrollment, inaccessible to capsule, lease or recovery. Revocation does not decrypt these sources: corrupt ciphertext or clock metadata cannot block its terminal fence. Integrity remains unverified and `cleanup_pending` remains true without independent proof. `confirmCleanup` is management-only and the CLI has no such acknowledgment operation. No real remote cleanup adapter, verified erasure or backup deletion is claimed. Reprovision preserves generation and creates fresh pairing material. Each check of the provisional 10,000-row cap first prunes at most 100 expired discovery-attempt rows, but only while the independent discovery clock has continuity. The cap still includes connection, enrollment, fill-witness, discovery-policy and remaining discovery-attempt rows and refuses new work instead of deleting revocation or possible-effect evidence; it is not measured production capacity.

## Independent fill effects

`reserveFill(enrollment_ref,prepared)` verifies the receiver-signed exact owner/epoch/grant/wire/target/deadline/stage binding. It transactionally records a metadata-only witness before signing a fill permit bounded by the current lease and original grant expiry. Repeating the same outstanding operation returns its original permit without extending it. A different operation cannot erase an unresolved witness.

`finishFill(enrollment_ref,receipt)` verifies the retained enrolled public signer and exact intent/operation/field/submission binding. Only a signed known-no-effect outcome permits another attempt, and only a clean acknowledged username stage permits an exact predecessor-linked password continuation under the original context/target/expiry. Terminal completion or uncertainty cannot issue another permit. `fillWitness(user,connection,entry)` returns owner-scoped retained metadata even after defensive revoke/clock failure; none of these methods returns credentials. Application snapshot restoration cannot erase this separate ledger. The additive `0002-fill-witness.sql` migration preserves the original authority migration, and its SQL asset is embedded in actual compiled binaries.

## Local management daemon

```bash
bun run packages/key-authority/src/cli.ts --local --state-dir <private-state-dir> --socket <private-socket-path>
```

Launch through a trusted supervisor with inherited management read FD 3 and write FD 4. Both must be pipes/sockets; absent pipes, production profiles and unsupported arguments fail with a fixed error. The socket parent must be owned by the daemon user, private, and reached at its canonical real path, and the socket path must be unused; the daemon never replaces an existing socket. A stale socket after an unclean exit needs separately reviewed removal after confirming the prior process is gone. Keep state outside application backups and source control (the package's `.local-state/` path is ignored).

Management NDJSON uses a UUID `id` and `operation: provision|enroll|revoke|shutdown`; provisioning PSK is serialized **only to FD 4**. Management input is processed sequentially with a 16-KiB line ceiling. Normal stdout contains one readiness object with the socket path and public configuration. Errors never reflect caller bodies or key material.

The mode-0600 Unix socket accepts only HTTP POST `/capsule`, `/lease`, `/checkpoint`, `/status` and `/revoke`. Capsule/lease take `{enrollment_ref}`; status takes `{user_id,connection_id}`; revoke takes `{enrollment_ref,expected_generation}`. Checkpoint uses the shared signed submission. Bodies are bounded at 16 KiB, body reads at two seconds and concurrent requests at 16; unknown routes and malformed values fail closed. These permissions do not authenticate separate controllers sharing a Unix UID. Remote authority adapters remain unavailable.

## Standalone build (ADR-0022)

`packages/key-authority/build.ts` exports `buildAuthority(outfile?, options?)` and a CLI entrypoint to compile the standalone `gbb-authority` ELF binary using `Bun.build({ target: "bun", compile })` while embedding all three required immutable SQL migrations (`0001-independent-ledger.sql`, `0002-fill-witness.sql`, `0003-discovery-policy-and-quota.sql`):

```bash
# Compile standalone gbb-authority for the host or cross-compile for ADR-0022 targets
bun run packages/key-authority/build.ts --target=bun-linux-x64
bun run packages/key-authority/build.ts --target=bun-linux-arm64 --compile-executable-path=/path/to/bun

# Assemble multi-arch binaries, SBOMs, notices, and ADR-0022 retention bundle
bun run assemble:release
```

Supported additive `BuildAuthorityOptions` are `target` (`"bun-linux-x64" | "bun-linux-arm64"`), `compileExecutablePath` (for custom relinked Bun 1.4.5 runtimes per [ADR-0022](../../docs/adr/0022-standalone-runtime-distribution-policy.md)), and `execArgv`. No source tree or system `bun` installation is required at runtime.

## How it is tested

```bash
bun test packages/key-authority
bun test packages/key-authority/test/daemon.outcome.test.ts
bun test scripts/test/release-assembly.test.ts
```

Tests use randomized disposable material and actual SQLite/Unix HTTP/management pipes. They cover enrollment, sealed/checkpoint signature/state failures, PSK retirement/recovery, expiry/revocation/clock rollback, corruption, cleanup-only retention and management/socket separation. Fill-witness tests cover retained pending evidence across reopen/revoke, forged receipts, bounded permits and exact chained stages. The compiled native HTTPS journey additionally restores an app snapshot from before a lost fill while leaving this ledger untouched. All owned state honors `TMPDIR` and is cleaned. Shared coverage/independent review remain necessary; no package test alone qualifies production. Owned-buffer wiping is not a complete JavaScript heap-erasure claim.

The native compilation outcome builds the actual authority CLI from a disposable source copy, removes that copy and runs the compiled binary's complete management/socket lifecycle from empty scratch. The immutable SQL migration is embedded with Bun's text loader; compiled startup does not depend on a source-tree migration file. Corrupted or noncanonical independent clock metadata is rejected without silently resetting its fence.

## Discovery policy and durable quota

Trusted owner management may call `setDiscoveryPolicy` with the exact owner/connection, `profile:"gbb-managed-discovery-v1"`, `enabled` and `expected_revision`. It binds the actual paired peer and changes a monotonic policy revision. Unknown/unconfigured profiles are unavailable; an explicitly disabled profile is disabled. Neither the ordinary socket nor an application database flag can enable this policy.

The ordinary metadata socket adds `/discovery/revision` (an untrusted revision hint) and `/discovery/authorize` (a receiver-signed challenge). Authorization verifies enrollment, active generation/epoch, paired peer, full scope, operation, fresh nonce, policy revision and original deadline. Its SQLite transaction is the authorization linearization point; permits last at most five seconds. An opt-out just after issuance is not instantaneous cancellation of an existing short lease. The receiver obtains another fresh check after awaited peer work before disclosure.

The additive immutable `0003-discovery-policy-and-quota.sql` stores the policy and rolling 30-search-attempt/hour ledger independently of controller backups. Reservations are atomic, idempotent only for the exact operation binding, survive re-enrollment/reopen and are never refunded. Only expired attempts are purged in batches of at most 100, both before new-row capacity checks and while processing searches. Independent clock discontinuity persists a refusal fence. New owners have no arbitrary waiting period; lost-authority recovery is distinct, and coordinated rollback of all independent evidence is not claimed detectable. All three authority migrations are embedded in compiled startup fixtures.

Discovery shares that existing total row budget: only a new policy or attempt allocates capacity, checked inside its immediate transaction. Connection provisioning also rechecks before its new-row insert after awaiting encryption, so a concurrent discovery allocation cannot overtake the shared limit. Exact reservation retries and owner opt-out update existing evidence at capacity. Exhaustion refuses new allocation; it never silently deletes unexpired attempts, revocation tombstones or fill witnesses. Expired attempt purging remains the bounded rolling-window policy, not a bypass of retention.

## Recovery while preserving independent fences

A clock that moves backward temporarily blocks ordinary issuance until it catches up with the persisted high-water mark. If discovery observes that discontinuity, its separate persisted refusal fence remains set even after time catches up or the daemon restarts. No socket or management operation clears it. Do not edit the clock, delete quota rows, replace the root, restore an older ledger, or remove revoked enrollments/fill witnesses to make the old authority usable: these records prevent replay after application restoration. The existing policy allows deleting only expired discovery reservations while clock continuity is intact; the [independent quota and rollback decision](../../docs/adr/0025-local-managed-discovery-and-targeted-release.md) explains why.

For a fenced authority or a cap filled entirely by retained safety evidence:

1. Stop the old controller and receiver and preserve the original authority directory and root outside application backups. Correct the host clock; keep discovery disabled.
2. Use the existing trusted management revoke operation with the old enrollment reference and expected generation. Revocation still works during clock failure. Retain its result and any `cleanup_pending` evidence; revocation does not prove that the remote source or a destination login session was erased. Independently disable the old source/pairing and resolve any uncertain effect before another attempt.
3. If work must resume, independently supervise a new local authority in a different private directory with a new authority identity, a new connection ID, fresh pairing material and a freshly built/enrolled receiver pinned to the new public configuration. Require new owner opt-in and approval. Do not repoint old application rows, reuse old grants or restore old credential/grant state in the replacement.

This is fresh independently managed provisioning, not an in-place reset or recovery of old access. Preserving the old ledger keeps its revocation and possible-effect history available for reconciliation. In-place clock-fence reset or pruning durable safety evidence requires a separate reviewed recovery-policy decision; neither is enabled by this release-readiness change.
