import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import { resolve } from "node:path";

import {
  createAuditEventRef,
  createConnectionId,
  createGrantId,
  createRequestId,
} from "@salir/gbb-common";

const MIGRATION_0001 = resolve(import.meta.dir, "../../../migrations/0001_initial_schema.sql");

describe("D1 / SQLite migrations (migrations/0001_initial_schema.sql)", () => {
  test("reapplying the schema preserves revocations and deleting a connection removes its keys", async () => {
    // Given: a connected owner has wrapped keys, a pending request and an audit record.
    const sql = await Bun.file(MIGRATION_0001).text();
    const db = new Database(":memory:");
    try {
      db.exec("PRAGMA foreign_keys = ON;");

      db.exec(sql);

      const now = "2026-01-01T00:00:00.000Z";
      const connId = createConnectionId();
      const reqId = createRequestId();
      const grantId = createGrantId();
      const auditRef = createAuditEventRef();

      db.query(
        `INSERT INTO provider_connection
        (connection_id, user_id, label, state, relay_url, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      ).run(connId, "usr_test_1", "Personal", "connected", "wss://relay.example.com", now, now);

      db.query(
        `INSERT INTO connection_key_material
        (connection_id, kms_key_id, dek_enc, remote_identity_enc, updated_at)
       VALUES (?, 'fixture', X'01', X'02', ?)`,
      ).run(connId, now);

      db.query(
        `INSERT INTO credential_grant
        (entry_id, request_id, connection_id, user_id, conversation_id, agent_id, browser_id,
         website_origin, reason, query_kind, state, proto_request_id, requested_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        grantId,
        reqId,
        connId,
        "usr_test_1",
        "conv_1",
        "agent_1",
        "browser_1",
        "https://example.com",
        "Sign in to Example",
        "item_ref",
        "pending",
        "proto-uuid-1",
        now,
      );

      db.query(
        `INSERT INTO credential_audit (event_ref, at, user_id, connection_id, entry_id, type, outcome)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      ).run(auditRef, now, "usr_test_1", connId, grantId, "request_created", "ok");

      // When: the owner disconnects and deployment retries the migration before cleanup.
      db.query(
        `INSERT INTO revoked_connection_ids (connection_id, user_id, revoked_at, reason)
       VALUES (?, ?, ?, ?)`,
      ).run(connId, "usr_test_1", now, "user_disconnect");

      db.exec(sql);

      // Then: the migration leaves the existing connection and its keys available for cleanup.
      const keys = db.query(
        "SELECT connection_id FROM connection_key_material WHERE connection_id = ?",
      );
      expect(keys.get(connId)).toEqual({ connection_id: connId });
      expect(
        db.query("DELETE FROM provider_connection WHERE connection_id = ?").run(connId).changes,
      ).toBe(1);

      // And: deletion erases the wrapped keys and detaches the pending Grant.
      expect(db.query("SELECT COUNT(*) AS remaining FROM connection_key_material").get()).toEqual({
        remaining: 0,
      });
      expect(
        db.query("SELECT connection_id FROM credential_grant WHERE entry_id = ?").get(grantId),
      ).toEqual({
        connection_id: null,
      });

      // And: the owner's revocation and original audit trail survive that deletion.
      expect(
        db
          .query("SELECT user_id, reason FROM revoked_connection_ids WHERE connection_id = ?")
          .get(connId),
      ).toEqual({ user_id: "usr_test_1", reason: "user_disconnect" });
      expect(
        db.query("SELECT entry_id, type FROM credential_audit WHERE event_ref = ?").get(auditRef),
      ).toEqual({ entry_id: grantId, type: "request_created" });
    } finally {
      db.close();
    }
  });
});
