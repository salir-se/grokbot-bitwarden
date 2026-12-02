import type { Database } from "bun:sqlite";

import { sql } from "drizzle-orm";
import type { BunSQLiteDatabase } from "drizzle-orm/bun-sqlite";
import { migrate } from "drizzle-orm/bun-sqlite/migrator";
import { readMigrationFiles } from "drizzle-orm/migrator";

/** Adopts the immutable pre-Drizzle script without rewriting its SQL or assuming it has breakpoints. */
export function migrateSqlite(
  db: BunSQLiteDatabase & { $client: Database },
  migrationsFolder: string,
): void {
  const migrations = readMigrationFiles({ migrationsFolder });
  const baseline = migrations[0]!;
  db.$client.transaction(() => {
    db.$client.exec(
      "CREATE TABLE IF NOT EXISTS __drizzle_migrations (id INTEGER PRIMARY KEY AUTOINCREMENT, hash TEXT NOT NULL, created_at NUMERIC)",
    );
    const applied = db.all<{ hash: string; created_at: number }>(
      sql`SELECT hash, created_at FROM __drizzle_migrations`,
    );
    for (const entry of applied) {
      if (
        !migrations.some(
          (migration) =>
            migration.folderMillis === entry.created_at && migration.hash === entry.hash,
        )
      )
        throw new Error("MIGRATION_HISTORY_CHANGED");
    }
    const known = applied.some((entry) => entry.created_at === baseline.folderMillis);
    if (!known) {
      db.$client.exec(baseline.sql.join(";\n"));
      db.run(
        sql`INSERT INTO __drizzle_migrations (hash, created_at) VALUES (${baseline.hash}, ${baseline.folderMillis})`,
      );
    }
  })();
  const duplicate = db.all(
    sql`SELECT user_id FROM provider_connection WHERE state IN ('pairing', 'awaiting_verification', 'connected', 'degraded') GROUP BY user_id, provider HAVING count(*) > 1 LIMIT 1`,
  )[0];
  if (duplicate) throw new Error("MIGRATION_ACTIVE_CONNECTION_CONFLICT");
  migrate(db, { migrationsFolder });
}
