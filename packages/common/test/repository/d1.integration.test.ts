// Integration lane: real local Wrangler/workerd D1 bindings, not a fake transaction implementation.
import { afterAll, beforeAll } from "bun:test";
import { resolve } from "node:path";

import { drizzle } from "drizzle-orm/d1";

import { startLocalWrangler } from "../../../../scripts/test/wrangler-harness.ts";
import { createD1Repository } from "../../src/repository/d1.ts";
import { repositoryContract } from "./contract.ts";

let runtime: Awaited<ReturnType<typeof startLocalWrangler>>;
beforeAll(async () => {
  runtime = await startLocalWrangler(resolve(import.meta.dir, "worker/wrangler.toml"));
}, 30_000);
afterAll(async () => {
  if (runtime) await runtime.stop();
});

repositoryContract(
  "D1 shared repository contract",
  async (
    options = {
      revocations: {
        async status() {
          return "active";
        },
      },
    },
  ) => {
    const queries: string[] = [];
    const batches: number[] = [];
    const call = async (mode: string, statements: Array<{ source: string; params: unknown[] }>) => {
      const response = await fetch(runtime.url, {
        method: "POST",
        body: JSON.stringify({ mode, queries: statements }, (_, value) =>
          value instanceof Uint8Array ? { blob: Array.from(value) } : value,
        ),
      });
      if (!response.ok) throw new Error("LOCAL_D1_QUERY_FAILED");
      return response.json();
    };
    class Statement {
      constructor(
        readonly source: string,
        readonly params: unknown[] = [],
      ) {}
      bind(...params: unknown[]) {
        return new Statement(this.source, params);
      }
      async all() {
        return await call("all", [this]);
      }
    }
    const binding = {
      prepare(source: string) {
        queries.push(source);
        return new Statement(source);
      },
      async batch(statements: Statement[]) {
        batches.push(statements.length);
        return await call("batch", statements);
      },
    };
    await call(
      "batch",
      [
        "DROP TRIGGER IF EXISTS reject_outbox",
        "DELETE FROM credential_notification",
        "DELETE FROM credential_grant",
        "DELETE FROM connection_key_material",
        "DELETE FROM provider_connection",
        "DELETE FROM credential_audit",
        "DELETE FROM provider_preference",
        "DELETE FROM revoked_connection_ids",
      ].map((source) => ({ source, params: [] })),
    ).catch(async () => {
      const folder = resolve(import.meta.dir, "../../../../migrations");
      for (const file of Array.from(new Bun.Glob("*.sql").scanSync(folder)).sort()) {
        const source = (await Bun.file(resolve(folder, file)).text()).replace(/--[^\n]*/g, "");
        await call(
          "batch",
          source
            .split(";")
            .map((part) => part.trim())
            .filter(Boolean)
            .map((source) => ({ source, params: [] })),
        );
      }
    });
    queries.length = 0;
    batches.length = 0;
    return {
      repository: createD1Repository(drizzle(binding), options),
      queries,
      batches,
      async execute(source) {
        await call("exec", [{ source, params: [] }]);
      },
      async count(table) {
        const result = (await call("all", [
          { source: `SELECT count(*) AS count FROM "${table}"`, params: [] },
        ])) as { results: Array<{ count: number }> };
        return result.results[0]!.count;
      },
    };
  },
);
