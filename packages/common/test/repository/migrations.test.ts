import { Database } from "bun:sqlite";
import { afterEach, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { resolve } from "node:path";

import { getTableName } from "drizzle-orm";
import { drizzle } from "drizzle-orm/bun-sqlite";
import { getTableConfig } from "drizzle-orm/sqlite-core";

import { createConnectionId } from "../../src/ids.ts";
import * as schema from "../../src/repository/schema.ts";
import { migrateSqlite } from "../../src/repository/sqlite-migrations.ts";
import { createSqliteRepository } from "../../src/repository/sqlite.ts";
import { connect, grant, keys, now, owner } from "./contract.ts";

const folder = resolve(import.meta.dir, "../../../../migrations");
const initial = await Bun.file(resolve(folder, "0001_initial_schema.sql")).text();
const databases: Database[] = [];
function database() {
  const db = new Database(":memory:");
  databases.push(db);
  db.exec("PRAGMA foreign_keys = ON");
  return db;
}
afterEach(() => {
  for (const db of databases.splice(0)) db.close();
});

describe("immutable migration and recovery integration", () => {
  test("adopts the immutable initial script, adds the canonical schema and replays as a no-op", () => {
    // Given: a fresh SQLite database and the exact already-committed migration history.
    const client = database();
    const db = drizzle(client);
    expect(createHash("sha256").update(initial).digest("hex")).toBe(
      "50f92159ad50bea04f893db459dc5fb1eb087eefd81afb1c05603d7200607215",
    );

    // When: the full Drizzle migration chain is applied twice.
    migrateSqlite(db, folder);
    migrateSqlite(db, folder);

    // Then: every canonical column exists and only six migration entries are recorded.
    for (const table of Object.values(schema)) {
      const config = getTableConfig(table);
      const rows = client.query(`PRAGMA table_info("${config.name}")`).all() as Array<{
        name: string;
      }>;
      expect(rows.map((row) => row.name).sort()).toEqual(
        config.columns.map((column) => column.name).sort(),
      );
      const foreignKeys = client.query(`PRAGMA foreign_key_list("${config.name}")`).all() as Array<{
        table: string;
        on_delete: string;
      }>;
      expect(foreignKeys.map((key) => `${key.table}:${key.on_delete}`).sort()).toEqual(
        config.foreignKeys
          .map(
            (key) =>
              `${getTableName(key.reference().foreignTable)}:${(key.onDelete ?? "no action").toUpperCase()}`,
          )
          .sort(),
      );
    }
    expect(client.query("SELECT count(*) AS count FROM __drizzle_migrations").get()).toEqual({
      count: 6,
    });
    expect(client.query("PRAGMA foreign_key_check").all()).toEqual([]);

    // And: connection, grant-expiry and owner-audit reads use their intended indexes.
    for (const [source, params, index] of [
      [
        "SELECT connection_id FROM provider_connection WHERE user_id = ? AND provider = ? AND state = ?",
        ["owner", "bitwarden", "connected"],
        "idx_provider_connection_user_state",
      ],
      [
        "SELECT entry_id FROM credential_grant WHERE state = ? AND expires_at < ?",
        ["granted", now],
        "idx_credential_grant_state_expires",
      ],
      [
        "SELECT count(*) FROM credential_grant WHERE connection_id = ? AND user_id = ? AND requested_at >= ?",
        ["connection", "owner", now],
        "idx_credential_grant_connection_user_requested",
      ],
      [
        "SELECT entry_id FROM credential_grant WHERE state = ? AND requested_at < ? ORDER BY requested_at, entry_id LIMIT ?",
        ["denied", now, 50],
        "idx_credential_grant_retention",
      ],
      [
        "SELECT event_id FROM credential_audit WHERE user_id = ? ORDER BY at DESC LIMIT ?",
        ["owner", 50],
        "idx_credential_audit_user_at",
      ],
    ] as const) {
      const plan = client.query(`EXPLAIN QUERY PLAN ${source}`).all(...params) as Array<{
        detail: string;
      }>;
      expect(plan.map((row) => row.detail).join(" ")).toContain(index);
    }
  });

  test("refuses an unsafe uniqueness expansion without deleting pre-existing duplicate active connections", () => {
    // Given: an old database predates the one-active-connection index.
    const client = database();
    client.exec(initial);
    const insert = client.query(
      "INSERT INTO provider_connection (connection_id,user_id,label,state,relay_url,created_at,updated_at) VALUES (?,?,?,?,?,?,?)",
    );
    insert.run(createConnectionId(), "owner", "One", "pairing", "wss://relay.test", now, now);
    insert.run(createConnectionId(), "owner", "Two", "pairing", "wss://relay.test", now, now);

    // When: the additive migration preflight discovers both active identities.
    expect(() => migrateSqlite(drizzle(client), folder)).toThrow(
      "MIGRATION_ACTIVE_CONNECTION_CONFLICT",
    );

    // Then: it leaves both rows intact for explicit owner remediation.
    expect(client.query("SELECT count(*) AS count FROM provider_connection").get()).toEqual({
      count: 2,
    });
  });

  test("rejects a changed applied-history hash rather than silently accepting it", () => {
    // Given: migration metadata no longer matches the original applied bytes.
    const client = database();
    const db = drizzle(client);
    migrateSqlite(db, folder);
    client.exec("UPDATE __drizzle_migrations SET hash = 'changed' WHERE created_at = 1");

    // When: startup verifies the migration baseline again.
    expect(() => migrateSqlite(db, folder)).toThrow("MIGRATION_HISTORY_CHANGED");

    // Then: the existing data tables remain available for investigation.
    expect(client.query("SELECT count(*) AS count FROM provider_connection").get()).toEqual({
      count: 0,
    });
  });

  test("fences an actual restored snapshot even when its own revocation table predates disconnect", async () => {
    // Given: a backup contains live keys, then the independent authority records a later disconnect.
    const current = database();
    migrateSqlite(drizzle(current), folder);
    const revoked = new Set<string>();
    const authority = {
      async status(_userId: string, connectionId: string) {
        return revoked.has(connectionId) ? ("revoked" as const) : ("active" as const);
      },
    };
    const repository = createSqliteRepository(drizzle(current), { revocations: authority });
    const connectionId = await connect(repository);
    const pending = await grant(repository, connectionId);
    const backup = current.serialize();
    await repository.revokeConnection(owner.userId, connectionId, 2, "user_disconnect", now);
    revoked.add(connectionId);
    const restored = Database.deserialize(backup);
    databases.push(restored);

    // When: readers attach to that old database with absent or independently revoked recovery evidence.
    const noAuthority = createSqliteRepository(drizzle(restored));
    const authoritative = createSqliteRepository(drizzle(restored), { revocations: authority });
    expect(await noAuthority.readKeyMaterial(owner.userId, connectionId)).toBeNull();
    expect(
      await noAuthority.transitionGrant(owner, pending, 1, {
        state: "granted",
        now,
        expiresAt: "2026-12-02T12:05:00.000Z",
      }),
    ).toBe(false);
    expect(
      await authoritative.transitionGrant(owner, pending, 1, {
        state: "granted",
        now,
        expiresAt: "2026-12-02T12:05:00.000Z",
      }),
    ).toBe(false);
    expect(await authoritative.readKeyMaterial(owner.userId, connectionId)).toBeNull();
    expect(
      await authoritative.updateConnection(
        owner.userId,
        connectionId,
        2,
        { state: "connected", now },
        keys,
      ),
    ).toBe(false);

    // Then: the missing tombstone inside the restored snapshot does not reactivate its encrypted session.
    expect(restored.query("SELECT count(*) AS count FROM revoked_connection_ids").get()).toEqual({
      count: 0,
    });
    expect(restored.query("SELECT count(*) AS count FROM connection_key_material").get()).toEqual({
      count: 1,
    });
  });
});
