import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import { resolve } from "node:path";

import {
  createAuditEventRef,
  createConnectionId,
  createGrantId,
  createRequestId,
} from "@grokbot-bitwarden/common";

const MIGRATION_0001 = resolve(import.meta.dir, "../../../migrations/0001_initial_schema.sql");

describe("D1 / SQLite migrations (migrations/0001_initial_schema.sql)", () => {
  test("applies cleanly in-memory, is idempotent, and enforces connection/key/revocation tables", async () => {
    const sql = await Bun.file(MIGRATION_0001).text();
    const db = new Database(":memory:");
    db.exec("PRAGMA foreign_keys = ON;");

    // Apply twice to verify IF NOT EXISTS idempotency
    db.exec(sql);
    db.exec(sql);

    const now = new Date().toISOString();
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

    db.query(
      `INSERT INTO revoked_connection_ids (connection_id, user_id, revoked_at, reason)
       VALUES (?, ?, ?, ?)`,
    ).run(connId, "usr_test_1", now, "user_disconnect");

    const revoked = db
      .query("SELECT connection_id FROM revoked_connection_ids WHERE connection_id = ?")
      .get(connId) as { connection_id: string } | null;
    expect(revoked?.connection_id).toBe(connId);

    db.close();
  });
});
