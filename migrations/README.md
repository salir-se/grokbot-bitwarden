# Database Migrations (`migrations/`)

Rollback-safe, immutable SQLite / Cloudflare D1 migrations following [`docs/architecture/database-migrations.md`](../docs/architecture/database-migrations.md) (**Expand → Migrate → Contract**).

## Rules

1. **Never edit an already-applied migration file** — always add a new numbered `NNNN_<description>.sql` file.
2. **SQLite / D1 parity:** Every migration must apply cleanly on both local `bun:sqlite` (verified in `packages/e2e-tests/test/migrations.test.ts`) and Cloudflare D1 (`wrangler d1 migrations apply`).
3. **Zero plaintext secrets:** Only KMS-wrapped key material (`connection_key_material`) and metadata-only audit/grant rows are stored; user passwords and TOTP secrets are NEVER persisted (`SEC-1`, `INV-3`).
4. **Restore safety:** `revoked_connection_ids` is an append-only tombstone table preventing D1 Time Travel restores from resurrecting disconnected connections (`WA-SEC-05`).

## Drizzle schema and immutable baseline

The canonical typed schema is [packages/common/src/repository/schema.ts](../packages/common/src/repository/schema.ts); [drizzle.config.ts](../drizzle.config.ts) generates forward SQLite migrations and `meta/` snapshots/journal. `0001_initial_schema.sql` is preserved byte-for-byte (SHA-256 `50f92159ad50bea04f893db459dc5fb1eb087eefd81afb1c05603d7200607215`). Its imported baseline starts at journal index 1 to preserve existing migration numbering. New migrations are generated with `bun run db:generate --name <description>`; inspect the result for additive-only changes before committing. `bun run db:check` validates the snapshot chain. Never use schema push against deployed databases.

The legacy initial file predates Drizzle statement breakpoints. The Bun-only `migrateSqlite` wrapper executes that trusted script intact, adopts its hash into Drizzle history, checks applied hashes, then delegates forward migrations to Drizzle. Repeated application is a no-op. D1 uses Wrangler's normal committed-SQL migration tracking; do not mix the two tracking systems on one database.

The expansion adds owner preference storage, CAS write-token columns, and the partial one-active-MVP-connection index. The SQLite wrapper rejects pre-existing duplicate active identities with `MIGRATION_ACTIVE_CONNECTION_CONFLICT`; the unique index also fails closed on D1. Before applying that index with Wrangler, run the read-only preflight:

```sql
SELECT user_id, provider, count(*) AS active_count
FROM provider_connection
WHERE state IN ('pairing', 'awaiting_verification', 'connected', 'degraded')
GROUP BY user_id, provider
HAVING count(*) > 1;
```

If it returns rows, stop and have the owner select which connection survives; retire the others through the normal approved disconnect workflow before retrying. Do not delete keys or rewrite identities as an implicit migration cleanup. No migration in this change drops or rebuilds an existing table.

The repository's restore authority must live outside the restored D1/SQLite snapshot. `revoked_connection_ids` alone can itself be rolled back, so absent independent evidence the repository withholds live encrypted session material. Production backup retention and erasure validation remain activation gates; deleting a live key row does not erase backups.
