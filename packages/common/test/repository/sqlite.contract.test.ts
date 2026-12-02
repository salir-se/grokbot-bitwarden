import { Database } from "bun:sqlite";
import { afterEach } from "bun:test";
import { resolve } from "node:path";

import { drizzle } from "drizzle-orm/bun-sqlite";

import { migrateSqlite } from "../../src/repository/sqlite-migrations.ts";
import { createSqliteRepository } from "../../src/repository/sqlite.ts";
import { repositoryContract } from "./contract.ts";

const databases: Database[] = [];
afterEach(() => {
  for (const database of databases.splice(0)) database.close();
});
repositoryContract(
  "SQLite shared repository contract",
  async (
    options = {
      revocations: {
        async status() {
          return "active";
        },
      },
    },
  ) => {
    const client = new Database(":memory:");
    databases.push(client);
    migrateSqlite(drizzle(client), resolve(import.meta.dir, "../../../../migrations"));
    const queries: string[] = [];
    const batches: number[] = [];
    const db = drizzle(client, {
      logger: {
        logQuery(query) {
          queries.push(query);
        },
      },
    });
    const transaction = db.transaction.bind(db);
    db.transaction = ((callback) =>
      transaction((tx) => {
        const all = tx.all.bind(tx);
        let count = 0;
        tx.all = ((statement) => {
          count += 1;
          return all(statement);
        }) as typeof tx.all;
        const result = callback(tx);
        batches.push(count);
        return result;
      })) as typeof db.transaction;
    return {
      repository: createSqliteRepository(db, options),
      queries,
      batches,
      async execute(source) {
        client.exec(source);
      },
      async count(table) {
        return (client.query(`SELECT count(*) AS count FROM "${table}"`).get() as { count: number })
          .count;
      },
    };
  },
);
