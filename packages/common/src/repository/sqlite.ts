import { Database } from "bun:sqlite";

import type { SQL } from "drizzle-orm";
import { sql } from "drizzle-orm";
import { type BunSQLiteDatabase, drizzle } from "drizzle-orm/bun-sqlite";

import { CredentialRepository, type RepositoryOptions } from "./repository.ts";
import { migrateSqlite } from "./sqlite-migrations.ts";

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

/** Host-side local metadata adapter; production relay validation remains the default. */
export function openSqliteRepository(
  path: string,
  migrationsFolder: string,
  options: RepositoryOptions = {},
) {
  const client = new Database(path, { create: true, strict: true });
  try {
    const db = drizzle(client);
    migrateSqlite(db, migrationsFolder);
    return { repository: createSqliteRepository(db, options), close: () => client.close() };
  } catch (error) {
    client.close();
    throw error;
  }
}
