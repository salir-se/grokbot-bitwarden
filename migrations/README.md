# Database Migrations (`migrations/`)

Rollback-safe, immutable SQLite / Cloudflare D1 migrations following [`docs/architecture/database-migrations.md`](../docs/architecture/database-migrations.md) (**Expand → Migrate → Contract**).

## Rules

1. **Never edit an already-applied migration file** — always add a new numbered `NNNN_<description>.sql` file.
2. **SQLite / D1 parity:** Every migration must apply cleanly on both local `bun:sqlite` (verified in `packages/e2e-tests/test/migrations.test.ts`) and Cloudflare D1 (`wrangler d1 migrations apply`).
3. **Zero plaintext secrets:** Only KMS-wrapped key material (`connection_key_material`) and metadata-only audit/grant rows are stored; user passwords and TOTP secrets are NEVER persisted (`SEC-1`, `INV-3`).
4. **Restore safety:** `revoked_connection_ids` is an append-only tombstone table preventing D1 Time Travel restores from resurrecting disconnected connections (`WA-SEC-05`).
