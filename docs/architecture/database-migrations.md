# Database Safety: Expand → Migrate → Contract

Adopted from `salir-se/salir` (`docs/architecture/database-migrations.md`) on 2026-12-02 and tailored to `grokbot-bitwarden`'s **SQLite everywhere** persistence layer (`bun:sqlite` / `wrangler d1 --local` locally, **Cloudflare D1** in production — [ADR-011](../adr/0011-local-first-single-laptop-runtime.md), [ADR-013](../adr/0013-cloudflare-first-production-infrastructure.md)).

Most dangerous backend failures are not from application code; they are from database changes that cannot be rolled back. This rule is non-negotiable for every schema change across `provider_connection`, `connection_key_material`, `provider_preference`, `credential_grant`, `credential_audit`, and `revoked_connection_ids` ([`07-architecture.md` §7.2](../spec/07-architecture.md)).

---

## 1. The Three-Phase Pattern

### Phase 1: Expand — Add new structures without removing old ones
**Safe in Phase 1:**
- Add a nullable column (or a column with a safe default)
- Add a new table (e.g., `connection_key_material`, `revoked_connection_ids`)
- Add an index
- Add a new enum-like text value (when existing readers tolerate unknown values safely)
- Start dual-writing old and new columns
- Keep old readers working unchanged

**Never in Phase 1:**
- Drop a column or table
- Rename a column in place
- Add `NOT NULL` without a default or completed backfill
- Change the meaning of an existing column
- Replace an old table with a new table in one deploy
- Require new data before all old writers have exited

### Phase 2: Migrate — Backfill safely
- **Idempotent:** running the backfill twice produces the exact same database state.
- **Resumable:** if interrupted partway, rerunning picks up cleanly from remaining rows.
- **Small batches:** default batch size `50` (configurable `1–100`) — never lock D1/SQLite for the whole table.
- **Dry-run by default:** every backfill CLI verifies and prints a JSON summary (row counts, conflicts, hashes — **never** encrypted key blobs or secrets per `SEC-1`) unless `--apply` is passed explicitly.
- **Never inside hot request paths:** run via a dedicated migration/backfill CLI or scheduled maintenance job, never inside a Worker fetch handler or tool call.
- **Tested locally first:** replay every migration on a fresh `bun:sqlite` / `wrangler d1 --local` copy before staging or production.

### Phase 3: Contract — Clean up only after the rollback window closes
Only after every deployed Worker and Fill Executor instance reads the new shape and no `N-1` version can be rolled back to:
- Stop dual-writing.
- Remove old read paths and compatibility aliases.
- Drop old columns/tables in a dedicated follow-up migration.

---

## 2. App Rollback Without Database Rollback

**You must always be able to roll back application code without rolling back the database.**

| Combination | Must work? |
|-------------|------------|
| Old app (`N-1`) + old DB | Yes |
| New app (`N`) + expanded DB | Yes |
| Old app (`N-1`) + expanded DB | **Yes — this is the rollback scenario** |
| New app (`N`) + migrated DB | Yes |

**Bad pattern:**
1. Deploy code expecting a renamed column.
2. Rename old column to new column in the same release.
3. Release fails and rolls back → old code crashes because the old column is gone.

**Good pattern:**
1. Add the new column (nullable or defaulted).
2. Deploy code that reads new-or-old and dual-writes.
3. Run the idempotent backfill CLI (`--apply`).
4. Switch reads to the new column and wait for the rollback window to close.
5. Drop the old column in a later Contract PR.

---

## 3. Immutable Committed Migrations (`migrations/`)

- **Committed SQL only:** Never run `drizzle-kit push` (or ad-hoc `ALTER TABLE`) against staging or production Cloudflare D1. All schema and seed changes live as sequential, committed SQL files under `migrations/`.
- **Immutable history:** Once a migration has been applied to staging or production, its SQL bytes and SHA-256 hash are **immutable**. Never edit a historical migration file — always create a forward repair migration.
- **Single SQLite dialect everywhere:** Migrations must be valid SQLite SQL that replays cleanly on both `bun:sqlite` (unit/outcome tests) and Cloudflare D1 (`wrangler d1 migrations apply`).
- **Round-trip verification (`testing-strategy.md` Rule 6):** Every migration PR must include an automated test that applies the full migration chain from scratch onto a fresh `bun:sqlite` database, verifies indexes/constraints/foreign keys, runs the migration a second time as a no-op, and validates read/write round-trips.

---

## 4. Cloudflare D1, Retention Purges & Backup Restore Safety

### 4.1 D1 Time Travel (PITR) & `revoked_connection_ids` (`WA-SEC-05`, Gate C)
- Cloudflare D1 provides **Time Travel** (point-in-time recovery via bookmarks). Always record the current D1 Time Travel bookmark before applying any Contract or destructive migration.
- **Disconnect vs. PITR Resurrection Guard (`RES-05`, `WA-SEC-05`):** Deleting `connection_key_material` on Disconnect satisfies the `<= 5 s` live erasure requirement, but restoring an earlier D1 Time Travel snapshot could reintroduce deleted encrypted key rows. Therefore:
  1. Maintain a separate append-only `revoked_connection_ids` ledger (outside routine table purges).
  2. On every Fill Executor cold start or post-restore reconciliation, check the local ledger AND an independently authoritative revocation record outside the restored snapshot. An empty restored `revoked_connection_ids` table is not evidence that a session remains active; missing or unavailable independent evidence must fence live session-key reads and writes until re-pairing/reconciliation establishes safety.
  3. Never claim that deleting a live encrypted row destroys historical backup/Time Travel snapshots (see [`12-requirements-resolution.md`](../spec/12-requirements-resolution.md) Gate C).

### 4.2 Optimistic Concurrency on `provider_connection` (`WA-REL-03`)
- `provider_connection` carries a monotonic `state_version` integer column updated atomically on Noise transport state writes (`WHERE connection_id = ? AND state_version = ?`) to prevent concurrent executor writers from diverging rekey counters (`noise_desync`).

### 4.3 Retention Purges (Scheduled Cron, Bounded Batches)
- `credential_audit` (90-day retention) and `credential_grant` (30-day retention) are pruned by a scheduled Cloudflare Cron Trigger in bounded batches (e.g., `DELETE ... LIMIT 500` per tick) rather than unbounded table-locking deletes.
- The Cron purge handler must have an outcome test calling `.scheduled()` directly and asserting both expired-row deletion and non-expired-row preservation ([`testing-strategy.md`](./testing-strategy.md) Outcome Rule 5).

---

## 5. Migration Review Checklist

Before merging any PR touching `migrations/` or DB schemas:
- [ ] Follows **Expand → Migrate → Contract** (no in-place rename/drop while `N-1` code may run).
- [ ] Compatible with `Old app + Expanded DB` rollback without DB rollback.
- [ ] Committed SQL file only; no historical migration files modified.
- [ ] Replays cleanly from scratch on `bun:sqlite` and is idempotent on rerun.
- [ ] Backfill scripts (if any) are dry-run by default, batched, resumable, and log zero secrets (`SEC-1`).
- [ ] Preserves `connection_key_material` separation (`RES-05`) and `revoked_connection_ids` restore safety (`WA-SEC-05`).
- [ ] D1 Time Travel bookmark procedure documented for staging/production apply.


## PR-03 implementation boundary

The [typed repository](../../packages/common/src/repository/README.md) implements SQLite/D1 owner isolation, compare-and-swap writes with dependent-write tokens, atomic outbox/revocation batches, restore-authority refusal and bounded retention primitives. The [migration guide](../../migrations/README.md) describes the immutable legacy baseline and duplicate-active-connection preflight. The Cron scheduler and deployed independent authority remain later integration work; these primitives do not activate real-vault production behavior.
