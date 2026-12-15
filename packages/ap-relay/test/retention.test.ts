import { Database } from "bun:sqlite";
import { expect, spyOn, test } from "bun:test";
import { resolve } from "node:path";

import { migrateSqlite } from "@salir/gbb-common/repository/sqlite-migrations";
import { drizzle } from "drizzle-orm/bun-sqlite";

import worker from "../src/worker.ts";
import { relayFixture } from "./runtime-fixture.ts";

test("scheduled cleanup purges expired audit history while keeping recent owner activity", async () => {
  // Given: more than three batches of expired audit rows and one recent owner action
  const db = new Database(":memory:");
  migrateSqlite(drizzle(db), resolve(import.meta.dir, "../../../migrations"));
  const data = new Map<string, string>();
  const info = spyOn(console, "info").mockImplementation(() => {});
  class Statement {
    constructor(
      readonly source: string,
      readonly params: unknown[] = [],
    ) {}
    bind(...params: unknown[]) {
      return new Statement(this.source, params);
    }
    async all() {
      return { results: db.query(this.source).all(...(this.params as never[])) };
    }
  }
  const env = {
    ...relayFixture().env,
    DB: {
      prepare: (source: string) => new Statement(source),
      batch: async (statements: Statement[]) =>
        db.transaction(() =>
          statements.map((s) => ({ results: db.query(s.source).all(...(s.params as never[])) })),
        )(),
    } as never,
    STATUS_KV: {
      put: async (key: string, value: string, options: { expirationTtl: number }) => {
        expect(options.expirationTtl).toBe(172_800);
        data.set(key, value);
      },
      delete: async (key: string) => {
        data.delete(key);
      },
    } as never,
  };
  try {
    db.query(
      "WITH RECURSIVE n(value) AS (SELECT 1 UNION ALL SELECT value+1 FROM n WHERE value<151) INSERT INTO credential_audit(event_ref,at,user_id,type,outcome) SELECT 'old-'||value,'2000-01-01T00:00:00.000Z','owner','request_created','ok' FROM n",
    ).run();

    db.query(
      "INSERT INTO credential_audit(event_ref,at,user_id,type,outcome) VALUES ('recent','2026-12-02T11:59:00.000Z','owner','request_created','ok')",
    ).run();

    // When: scheduled cleanup processes every batch of expired history
    await worker.scheduled({ scheduledTime: Date.parse("2026-12-02T12:00:00.000Z") }, env);

    // Then: the job records only retention time/counts and emits the same bounded operational event
    expect(JSON.parse(data.get("retention:last-run")!)).toEqual({
      at: "2026-12-02T12:00:00.000Z",
      counts: { audit: 151, grants: 0, connections: 0 },
    });
    expect(info.mock.calls).toEqual([
      [
        JSON.stringify({
          event: "relay_retention_completed",
          audit: 151,
          grants: 0,
          connections: 0,
        }),
      ],
    ]);
    // And: the owner can still review the recent action.
    expect(db.query("SELECT event_ref FROM credential_audit").all()).toEqual([
      { event_ref: "recent" },
    ]);
  } finally {
    info.mockRestore();
    db.close();
  }
});

test("a failed purge and failed KV invalidation still expose only fixed failure metadata", async () => {
  // Given: both the database and status cache fail with synthetic private diagnostics
  const error = spyOn(console, "error").mockImplementation(() => {});
  const env = {
    ...relayFixture().env,
    DB: {
      prepare: () => ({ bind: () => ({}) }),
      batch: async () => {
        throw new Error("CNRY-database-diagnostic");
      },
    } as never,
    STATUS_KV: {
      delete: async () => {
        throw new Error("CNRY-cache-diagnostic");
      },
    } as never,
  };
  try {
    // When: the scheduled handler cannot complete its bounded purge
    await expect(worker.scheduled({ scheduledTime: Date.now() }, env)).rejects.toThrow(
      "RETENTION_FAILED",
    );

    // Then: operational logging carries no raw exception or successful retention status
    expect(error.mock.calls).toEqual([[JSON.stringify({ event: "relay_retention_failed" })]]);
  } finally {
    error.mockRestore();
  }
});

test("a later purge failure clears cached success after earlier batches made progress", async () => {
  // Given: one full batch succeeds before the database fails on the next batch
  const error = spyOn(console, "error").mockImplementation(() => {});
  let batches = 0,
    invalidated = false;
  const statement = {
    bind() {
      return this;
    },
  };
  const env = {
    ...relayFixture().env,
    DB: {
      prepare: () => statement,
      batch: async () => {
        if (++batches > 1) throw new Error("CNRY-later-database-diagnostic");
        return [
          { results: Array.from({ length: 50 }, () => ({})) },
          { results: [] },
          { results: [] },
          { results: [] },
        ];
      },
    } as never,
    STATUS_KV: {
      delete: async () => {
        invalidated = true;
      },
    } as never,
  };
  try {
    // When: retention continues beyond its first successful batch
    await expect(worker.scheduled({ scheduledTime: Date.now() }, env)).rejects.toThrow(
      "RETENTION_FAILED",
    );

    // Then: partial progress is not advertised as a successful completed run
    expect(batches).toBe(2);
    expect(invalidated).toBe(true);
    expect(error.mock.calls).toEqual([[JSON.stringify({ event: "relay_retention_failed" })]]);
  } finally {
    error.mockRestore();
  }
});

test("the Cron entry fails closed without leaking unavailable storage diagnostics", async () => {
  // Given: deployment storage bindings are missing
  const error = spyOn(console, "error").mockImplementation(() => {});
  try {
    // When: the actual scheduled handler runs
    await expect(
      (async () =>
        await (
          worker as unknown as {
            scheduled(event: { scheduledTime: number }, env: object): Promise<void>;
          }
        ).scheduled({ scheduledTime: Date.now() }, {}))(),
    ).rejects.toThrow("RETENTION_FAILED");

    // Then: the observable failure is fixed metadata, never a provider or database exception
    expect(error.mock.calls).toEqual([[JSON.stringify({ event: "relay_retention_failed" })]]);
  } finally {
    error.mockRestore();
  }
});
