# Credential metadata repository

This module stores connection/grant/audit/operation metadata and legacy encrypted session material. It does not decrypt keys or credentials, release items or type into browsers. The additive local fill journal records owner-bound intents/receipts transactionally; independent authority witnesses outside application snapshots remain required. Production approval, platform isolation and backup policy gates stay separate.

## Driver boundaries

- Import `@salir/gbb-common/repository/sqlite` and `.../sqlite-migrations` only on Bun hosts. Initialize `drizzle(client)` from `drizzle-orm/bun-sqlite`, run `migrateSqlite(db, migrationsFolder)`, then construct the repository.
- Workers import `@salir/gbb-common/repository/d1` and initialize `drizzle(env.DB)` from `drizzle-orm/d1`. The D1 adapter compiles the shared parameterized SQL with Drizzle's SQLite dialect and submits multi-statement changes through one native D1 `batch`, which rolls back on statement failure. Separate awaited statements are not treated as a transaction.
- The root `@salir/gbb-common` export deliberately does not import these adapters or Drizzle. Browser-independent helpers retain their existing dependency boundary.

## Repository contract

Connection writes compare `state_version`; grant writes compare `revision`. A fresh internal `write_token` ties dependent key/outbox SQL to the winning write, so a stale CAS cannot attach its payload to another writer's version. Those tokens are concurrency metadata, not authorization. Grant access checks the complete authenticated user/conversation/agent/browser tuple. Connections, preferences and audit queries are owner-scoped.

Approval requires an absolute expiry after approval time and no more than 900 seconds later. Later steps preserve that original expiry. Terminal grant states cannot reopen. Pending/acknowledged submit metadata remains distinguishable during revocation, so known outcomes are not relabeled uncertain.

Key writes accept encrypted non-empty byte arrays, never plaintext strings. A winning transition to `connected` or `degraded` clears the pairing PSK atomically, including activation of already-persisted Noise keys without a replacement key payload. A stale connection version cannot clear another writer's pairing material. Metadata input rejects unknown properties and wrong runtime types. Database exceptions are replaced with fixed `STORAGE_ERROR` messages without SQL/bindings or provider text. The caller must continue to keep credential values out of the allowed descriptive metadata fields; the repository never receives a credential dictionary and cannot recognize an arbitrary secret disguised as a reason.

`revocations.status(userId, connectionId)` must consult an independently authoritative record outside the database being restored. Only `active` permits session-key reads and live connection/grant creation writes. Missing, unknown, revoked or failed evidence fences use. The local append-only tombstone is an additional check; an old snapshot's empty ledger is never proof of an active session. Metadata reads (including `getGrant` and pending outbox snapshots) remain available for recovery diagnosis; stored `state:granted` is never proof of live usability. The notification dispatcher must recheck recovery authority, approval policy and absolute expiry before announcing a usable grant. Every live grant/submit-step transition independently revalidates the authority; terminal cleanup remains available during an authority outage. This port does not assert that a production authority is already provisioned.

Revocation atomically records the local tombstone, removes live key rows, invalidates active grants, writes their outbox changes, and audits the revocation. Same-label reconnect uses a new connection ID: its creation may remove only the owner's key-free, fenced terminal metadata whose revocation is already recorded, preserving retained grants via `ON DELETE SET NULL`, audit references and the append-only ledger. This cleanup is within the existing 24-hour metadata-removal bound, not a bypass of revocation.

`purgeRetained(now, batchSize)` removes at most `batchSize` rows per table (default 50, accepted range 1–100): audit older than 90 days; terminal grants/outbox older than 30 days; fenced, key-free terminal connection metadata older than 24 hours. Failed `unconnected` pairings older than 24 hours are fenced in the append-only revocation ledger and removed in the same transaction only when key and receiver-session rows are absent. Active grants are excluded even when old. Revocation evidence is never purged here. Calling this primitive does not authorize or implement a production retention Cron; that belongs to the later relay scheduling work.

## Verification

The shared contract runs against actual in-memory SQLite and local workerd D1 through the approved Wrangler CLI; its forwarding fixture is never a deployment entrypoint. It checks owner/CAS/transaction/outbox rules, TTL, preferences/audit/retention/reconnect and fill claims/receipts. Concurrent grant/browser fill claims admit one winner; receipt/state/outbox updates are atomic. Epoch rotation/revoke preserves possible submission while releasing obsolete local intent locks. Snapshot tests demonstrate independent revocation/effect authority rather than treating restored metadata as permission. Migration tests preserve the initial SQL hash, replay the additive chain, compare schema columns and inspect query plans.

```bash
bun test packages/common/test/repository
bun run db:check
bun run format
bun run verify
bun run audit
```

The root override pins only `@esbuild-kit/core-utils>esbuild` to `0.25.12`, the patched version already resolved for Drizzle Kit. Its deprecated TypeScript loader otherwise pulls `0.18.20`, affected by [the esbuild development-server advisory](https://github.com/advisories/GHSA-67mh-4wv8-2f99). Keep the override until the upstream loader dependency is removed or patched; migration generation and loader transforms are verified with this resolution. It does not change the separate `tsx` dependency.
