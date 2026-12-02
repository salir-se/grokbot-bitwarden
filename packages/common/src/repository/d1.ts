import type { SQL } from "drizzle-orm";
import type { drizzle, DrizzleD1Database } from "drizzle-orm/d1";
import { SQLiteAsyncDialect } from "drizzle-orm/sqlite-core";

import { CredentialRepository, type RepositoryOptions } from "./repository.ts";

export function createD1Repository(
  db: DrizzleD1Database & { $client: ReturnType<typeof drizzle>["$client"] },
  options: RepositoryOptions = {},
) {
  const dialect = new SQLiteAsyncDialect();
  return new CredentialRepository(
    {
      async all<T>(statement: SQL) {
        return await db.all<T>(statement);
      },
      async batch(statements) {
        // D1 transactions must use its native batch; Drizzle 0.45's raw queries are not batchable.
        const prepared = statements.map((statement) => {
          const query = dialect.sqlToQuery(statement);
          return db.$client.prepare(query.sql).bind(...query.params);
        });
        const results = await db.$client.batch(prepared);
        return results.map((result: { results: unknown[] }) => result.results);
      },
    },
    options,
  );
}
