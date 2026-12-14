import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";

import { FieldLearningStore } from "../src/field-learning.ts";
import { PairingRoom } from "../src/pairing-room.ts";
import { MemoryRuntime } from "./fixtures/pairing-runtime.ts";

const pattern = { family: "member", suffix: "id", name_shape: "stem", id_shape: "stem" } as const;
const day = 86_400_000;
test("a backend keeps distinct username patterns for up to 30 days without session or site records", () => {
  // Given: the private SQLite store receives owner-approved patterns from multiple sessions.
  const db = new Database(":memory:");
  const sql = {
    exec: (query: string, ...args: (string | number)[]) => db.query(query).all(...args),
  };
  const now = day * 20000 + 1234;
  const store = new FieldLearningStore(sql);
  expect(store.nextExpiry()).toBeNull();

  // When: the same pattern arrives twice and another pattern arrives the following day.
  store.collect(pattern, now);
  store.collect(pattern, now + 900);
  store.collect({ ...pattern, suffix: "number" }, now + day);
  const rows = () => db.query("SELECT * FROM username_patterns_v1 ORDER BY expires_at").all();
  const expiry = day * 20030;
  expect(rows()).toEqual([
    { ...pattern, expires_at: expiry },
    { ...pattern, suffix: "number", expires_at: expiry + day },
  ]);

  // Then: restart preserves the cleanup deadline. Expired samples are removed even without new teaching.
  const resumed = new FieldLearningStore(sql);
  expect(resumed.nextExpiry()).toBe(expiry);
  resumed.prune(expiry - 1);
  expect(rows()).toHaveLength(2);
  resumed.prune(expiry);
  expect(rows()).toHaveLength(1);
  expect(resumed.nextExpiry()).toBe(expiry + day);
  resumed.prune(expiry + day);
  expect(resumed.nextExpiry()).toBeNull();
  expect(rows()).toEqual([]);
  db.close();
});
test("unsafe observations never reach backend storage", () => {
  // Given: a storage boundary with no permission to accept arbitrary data.
  const store = new FieldLearningStore({
    exec: () => {
      throw Error("unexpected SQL");
    },
  });
  // When: a client mixes raw metadata into a pattern.
  const collect = () =>
    store.collect({ ...pattern, origin: "private" } as typeof pattern, Date.now());
  // Then: validation rejects it before SQLite.
  expect(collect).toThrow("REFUSED");
});

test("pruning on a new report preserves the next cleanup deadline", () => {
  // Given: different patterns shared on successive days.
  const db = new Database(":memory:");
  const sql = {
    exec: (query: string, ...args: (string | number)[]) => db.query(query).all(...args),
  };
  const store = new FieldLearningStore(sql);
  store.collect(pattern, day);
  store.collect({ ...pattern, suffix: "number" }, day * 2);

  // When: another report arrives on the first expiration boundary.
  store.collect(pattern, day * 31);

  // Then: the earlier remaining pattern still expires on time.
  expect(store.nextExpiry()).toBe(day * 32);
  db.close();
});

test("even after the last session is gone, the room alarm removes expired training patterns", async () => {
  // Given: the service restarts with a previously stored correction and no sessions.
  const db = new Database(":memory:");
  const sql = {
    exec: (query: string, ...args: (string | number)[]) => db.query(query).all(...args),
  };
  new FieldLearningStore(sql).collect(pattern, day);
  const runtime = new MemoryRuntime();
  Object.assign(runtime.storage, { sql });
  let now = 2 * day;
  const room = new PairingRoom(runtime, { now: () => now, hosted: true });

  // When: a maintenance pass finds only the learning deadline left.
  await room.alarm();
  expect(runtime.alarm).toBe(31 * day);
  now = 31 * day;
  await room.alarm();

  // Then: the sample and its alarm are removed without any further report.
  expect(db.query("SELECT COUNT(*) AS remaining FROM username_patterns_v1").get()).toEqual({
    remaining: 0,
  });
  expect(runtime.alarm).toBeNull();
  db.close();
});
