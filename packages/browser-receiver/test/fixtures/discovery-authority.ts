import { Database } from "bun:sqlite";

import { isCanonicalUuid, type RequestScope } from "@salir/gbb-common/browser";

import type { DiscoveryPolicy } from "../../src/discovery.ts";

/** Test authority only. It proves the port's durable contract, not production authentication or deployment. */
export function openDiscoveryAuthorityFixture(
  path: string,
  owner: RequestScope,
  clock: () => number,
) {
  const db = new Database(path, { create: true, strict: true });
  db.exec(`PRAGMA busy_timeout=5000;
    CREATE TABLE IF NOT EXISTS discovery_policy(user_id TEXT NOT NULL,connection_id TEXT NOT NULL,epoch TEXT NOT NULL,revision INTEGER NOT NULL,opted_in INTEGER NOT NULL,last_clock INTEGER NOT NULL,PRIMARY KEY(user_id,connection_id));
    CREATE TABLE IF NOT EXISTS discovery_query(request_id TEXT PRIMARY KEY,user_id TEXT NOT NULL,connection_id TEXT NOT NULL,scope TEXT NOT NULL,policy_revision INTEGER NOT NULL,created_ms INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS discovery_query_window ON discovery_query(user_id,connection_id,created_ms);`);
  db.query("INSERT OR IGNORE INTO discovery_policy VALUES(?,?,?,1,1,?)").run(
    owner.user_id,
    owner.connection_id,
    owner.receiver_epoch,
    clock(),
  );
  type PolicyRow = { epoch: string; revision: number; opted_in: number; last_clock: number };
  const state = (scope: Readonly<RequestScope>) => {
    if (
      scope.user_id !== owner.user_id ||
      scope.connection_id !== owner.connection_id ||
      scope.receiver_epoch !== owner.receiver_epoch
    )
      return null;
    return db
      .query<PolicyRow, [string, string]>(
        "SELECT epoch,revision,opted_in,last_clock FROM discovery_policy WHERE user_id=? AND connection_id=?",
      )
      .get(scope.user_id, scope.connection_id);
  };
  const validClock = (now: number, row: PolicyRow | null) =>
    !!row && Number.isSafeInteger(now) && now >= row.last_clock;
  const inspect = db.transaction((scope: Readonly<RequestScope>): DiscoveryPolicy => {
    const row = state(scope);
    const now = clock();
    if (!validClock(now, row) || !row || row.epoch !== scope.receiver_epoch)
      return {
        active: false,
        opted_in: false,
        capability: "unknown",
        revision: row?.revision ?? 1,
      };
    db.query("UPDATE discovery_policy SET last_clock=? WHERE user_id=? AND connection_id=?").run(
      now,
      scope.user_id,
      scope.connection_id,
    );
    return {
      active: true,
      opted_in: row.opted_in === 1,
      capability: "managed-discovery-v1",
      revision: row.revision,
    };
  });
  const reserve = db.transaction(
    (request: {
      scope: Readonly<RequestScope>;
      request_id: string;
      policy_revision: number;
    }): "reserved" | "limited" | "unavailable" => {
      const row = state(request.scope);
      const now = clock();
      if (
        !row ||
        !validClock(now, row) ||
        row.epoch !== request.scope.receiver_epoch ||
        row.opted_in !== 1 ||
        row.revision !== request.policy_revision ||
        !isCanonicalUuid(request.request_id)
      )
        return "unavailable";
      db.query("UPDATE discovery_policy SET last_clock=? WHERE user_id=? AND connection_id=?").run(
        now,
        request.scope.user_id,
        request.scope.connection_id,
      );
      db.query(
        "DELETE FROM discovery_query WHERE user_id=? AND connection_id=? AND created_ms<=?",
      ).run(request.scope.user_id, request.scope.connection_id, now - 3600000);
      const scope = JSON.stringify([
        request.scope.user_id,
        request.scope.connection_id,
        request.scope.conversation_id,
        request.scope.agent_id,
        request.scope.browser_id,
        request.scope.receiver_epoch,
      ]);
      const previous = db
        .query<{ scope: string; policy_revision: number }, [string]>(
          "SELECT scope,policy_revision FROM discovery_query WHERE request_id=?",
        )
        .get(request.request_id);
      if (previous)
        return previous.scope === scope && previous.policy_revision === request.policy_revision
          ? "reserved"
          : "unavailable";
      const count = db
        .query<{ count: number }, [string, string]>(
          "SELECT count(*) AS count FROM discovery_query WHERE user_id=? AND connection_id=?",
        )
        .get(request.scope.user_id, request.scope.connection_id)!.count;
      if (count >= 30) return "limited";
      db.query("INSERT INTO discovery_query VALUES(?,?,?,?,?,?)").run(
        request.request_id,
        request.scope.user_id,
        request.scope.connection_id,
        scope,
        request.policy_revision,
        now,
      );
      return "reserved";
    },
  );
  let closed = false;
  return {
    ports: {
      policy: { inspect: async (scope: Readonly<RequestScope>) => inspect.immediate(scope) },
      quota: {
        reserve: async (request: Parameters<typeof reserve>[0]) => reserve.immediate(request),
      },
    },
    setOptIn(enabled: boolean) {
      db.query(
        "UPDATE discovery_policy SET opted_in=?,revision=revision+1 WHERE user_id=? AND connection_id=?",
      ).run(Number(enabled), owner.user_id, owner.connection_id);
    },
    close() {
      if (!closed) {
        db.close();
        closed = true;
      }
    },
  };
}
