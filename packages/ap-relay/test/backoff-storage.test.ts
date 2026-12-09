import { expect, test } from "bun:test";

import {
  BACKOFF_MAX_MS,
  getGuardDiagnostics,
  type GuardStorage,
  recordGuardOutcome,
} from "../src/core/request-guard.ts";

test("backoff cleanup removes idle scopes while preserving active denial protection", async () => {
  // Given: an old denial and a recent denial exist under different login scopes
  const values = new Map<string, unknown>();
  const storage: GuardStorage = {
    async get<T>(key: string) {
      return values.get(key) as T | undefined;
    },
    async put(key, value) {
      values.set(key, value);
    },
    async delete(key) {
      return values.delete(key);
    },
  };
  await recordGuardOutcome(storage, { request_id: "old", outcome: "denied", scope: "old" }, 0);
  await recordGuardOutcome(
    storage,
    { request_id: "active", outcome: "denied", scope: "active" },
    BACKOFF_MAX_MS,
  );

  // When: diagnostics compact denial storage after the maximum idle horizon
  const diagnostic = await getGuardDiagnostics(storage, BACKOFF_MAX_MS + 1);

  // Then: obsolete scope metadata is gone and the live backoff remains enforced
  expect(values.get("backoffScopes")).toEqual(["active"]);
  expect(values.has("denialBackoff:old")).toBe(false);
  expect(diagnostic.activeBackoff.active?.retry_after_s).toBe(15);
});
