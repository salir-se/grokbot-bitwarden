import type { SQL } from "drizzle-orm";
import { sql } from "drizzle-orm";
import type { BunSQLiteDatabase } from "drizzle-orm/bun-sqlite";

import { CredentialRepository, type RepositoryOptions } from "./repository.ts";

export function createSqliteRepository(db: BunSQLiteDatabase, options: RepositoryOptions = {}) {
  db.run(sql`PRAGMA foreign_keys = ON`);
  return new CredentialRepository(
    {
      async all<T>(statement: SQL) {
        return db.all<T>(statement);
      },
      async batch(statements) {
        return db.transaction((tx) => statements.map((statement) => tx.all(statement)));
      },
    },
    options,
  );
}
