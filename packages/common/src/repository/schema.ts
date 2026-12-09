import { desc, sql } from "drizzle-orm";
import {
  blob,
  index,
  integer,
  sqliteTable,
  text,
  unique,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";

export const connections = sqliteTable(
  "provider_connection",
  {
    connectionId: text("connection_id").primaryKey(),
    userId: text("user_id").notNull(),
    provider: text("provider").notNull().default("bitwarden"),
    label: text("label").notNull(),
    writeToken: text("write_token"),
    state: text("state").notNull(),
    stateVersion: integer("state_version").notNull().default(1),
    relayUrl: text("relay_url").notNull(),
    peerFingerprint: text("peer_fingerprint"),
    allowItemNameDiscovery: integer("allow_item_name_discovery").notNull().default(0),
    pausedUntil: text("paused_until"),
    disconnectRequestedAt: text("disconnect_requested_at"),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
    lastUsedAt: text("last_used_at"),
  },
  (table) => [
    unique("provider_connection_user_provider_label").on(table.userId, table.provider, table.label),
    index("idx_provider_connection_user_state").on(table.userId, table.provider, table.state),
    uniqueIndex("idx_provider_connection_one_active_mvp")
      .on(table.userId, table.provider)
      .where(sql`${table.state} IN ('pairing', 'awaiting_verification', 'connected', 'degraded')`),
  ],
);

export const keyMaterial = sqliteTable("connection_key_material", {
  connectionId: text("connection_id")
    .primaryKey()
    .references(() => connections.connectionId, { onDelete: "cascade" }),
  kmsKeyId: text("kms_key_id").notNull(),
  dekEnc: blob("dek_enc", { mode: "buffer" }).notNull(),
  remoteIdentityEnc: blob("remote_identity_enc", { mode: "buffer" }).notNull(),
  pskEnc: blob("psk_enc", { mode: "buffer" }),
  noiseStateEnc: blob("noise_state_enc", { mode: "buffer" }),
  updatedAt: text("updated_at").notNull(),
});

/** Non-secret receiver pointer; never sufficient authority to open keys or use a grant. */
export const receiverSessions = sqliteTable("receiver_session", {
  connectionId: text("connection_id")
    .primaryKey()
    .references(() => connections.connectionId, { onDelete: "cascade" }),
  receiverEpoch: text("receiver_epoch").notNull(),
  enrollmentRef: text("enrollment_ref").notNull(),
  authorityId: text("authority_id").notNull(),
  authorityGeneration: integer("authority_generation").notNull(),
  artifactSha256: text("artifact_sha256").notNull(),
  receiverFingerprint: text("receiver_fingerprint").notNull(),
  peerFingerprint: text("peer_fingerprint").notNull(),
  relaySession: text("relay_session").notNull(),
  checkpointSeq: integer("checkpoint_seq").notNull(),
  checkpointDigest: text("checkpoint_digest").notNull(),
  updatedAt: text("updated_at").notNull(),
});

export const grants = sqliteTable(
  "credential_grant",
  {
    entryId: text("entry_id").primaryKey(),
    requestId: text("request_id").notNull(),
    connectionId: text("connection_id").references(() => connections.connectionId, {
      onDelete: "set null",
    }),
    userId: text("user_id").notNull(),
    conversationId: text("conversation_id").notNull(),
    agentId: text("agent_id").notNull(),
    browserId: text("browser_id").notNull(),
    revision: integer("revision").notNull().default(1),
    writeToken: text("write_token"),
    submissionIntentAt: text("submission_intent_at"),
    submissionOutcome: text("submission_outcome"),
    websiteOrigin: text("website_origin").notNull(),
    reason: text("reason").notNull(),
    queryKind: text("query_kind").notNull(),
    state: text("state").notNull(),
    errorCode: text("error_code"),
    protoRequestId: text("proto_request_id").notNull(),
    requestedAt: text("requested_at").notNull(),
    decidedAt: text("decided_at"),
    expiresAt: text("expires_at"),
    consumedAt: text("consumed_at"),
    hasTotp: integer("has_totp").notNull().default(0),
    kind: text("kind").notNull().default("login"),
  },
  (table) => [
    index("idx_credential_grant_conversation").on(table.conversationId, table.requestedAt),
    index("idx_credential_grant_state_expires").on(table.state, table.expiresAt),
    index("idx_credential_grant_connection_user_requested").on(
      table.connectionId,
      table.userId,
      table.requestedAt,
    ),
    index("idx_credential_grant_connection_user_state_requested").on(
      table.connectionId,
      table.userId,
      table.state,
      table.requestedAt,
    ),
    index("idx_credential_grant_retention").on(table.state, table.requestedAt, table.entryId),
  ],
);

/** Durable opaque intent/receipt metadata; independent authority witnesses protect snapshot rollback. */
export const fillOperations = sqliteTable(
  "credential_fill_operation",
  {
    operationId: text("operation_id").primaryKey(),
    entryId: text("entry_id")
      .notNull()
      .references(() => grants.entryId, { onDelete: "cascade" }),
    userId: text("user_id").notNull(),
    conversationId: text("conversation_id").notNull(),
    agentId: text("agent_id").notNull(),
    browserId: text("browser_id").notNull(),
    receiverEpoch: text("receiver_epoch").notNull(),
    grantRevision: integer("grant_revision").notNull(),
    intentDigest: text("intent_digest").notNull(),
    prepared: text("prepared").notNull(),
    state: text("state").notNull(),
    receipt: text("receipt"),
    createdAt: text("created_at").notNull(),
    finishedAt: text("finished_at"),
  },
  (table) => [
    uniqueIndex("credential_fill_active_browser")
      .on(table.userId, table.browserId)
      .where(sql`${table.state} = 'intent'`),
    uniqueIndex("credential_fill_active_entry")
      .on(table.entryId)
      .where(sql`${table.state} = 'intent'`),
  ],
);

export const notifications = sqliteTable(
  "credential_notification",
  {
    eventId: text("event_id").primaryKey(),
    entryId: text("entry_id")
      .notNull()
      .references(() => grants.entryId, { onDelete: "cascade" }),
    revision: integer("revision").notNull(),
    deliveredAt: text("delivered_at"),
  },
  (table) => [unique("credential_notification_entry_revision").on(table.entryId, table.revision)],
);

export const audit = sqliteTable(
  "credential_audit",
  {
    eventId: integer("event_id").primaryKey({ autoIncrement: true }),
    eventRef: text("event_ref").notNull().unique(),
    at: text("at").notNull(),
    userId: text("user_id").notNull(),
    connectionId: text("connection_id"),
    entryId: text("entry_id"),
    requestId: text("request_id"),
    agentId: text("agent_id"),
    conversationId: text("conversation_id"),
    toolCallId: text("tool_call_id"),
    traceId: text("trace_id"),
    websiteHost: text("website_host"),
    type: text("type").notNull(),
    outcome: text("outcome").notNull(),
    errorCode: text("error_code"),
  },
  (table) => [
    index("idx_credential_audit_user_at").on(table.userId, desc(table.at)),
    index("idx_credential_audit_at").on(table.at),
  ],
);

export const revocations = sqliteTable("revoked_connection_ids", {
  connectionId: text("connection_id").primaryKey(),
  userId: text("user_id").notNull(),
  revokedAt: text("revoked_at").notNull(),
  reason: text("reason").notNull(),
});

export const preferences = sqliteTable(
  "provider_preference",
  {
    userId: text("user_id").notNull(),
    provider: text("provider").notNull(),
    declined: integer("declined").notNull().default(0),
    usesProvider: integer("uses_provider").notNull().default(0),
    preferred: integer("preferred").notNull().default(0),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [
    uniqueIndex("idx_provider_preference_user_provider").on(table.userId, table.provider),
    uniqueIndex("idx_provider_preference_one_preferred")
      .on(table.userId)
      .where(sql`${table.preferred} = 1`),
  ],
);
