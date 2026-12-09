import { getTableColumns, type SQL, sql } from "drizzle-orm";
import type { SQLiteTable } from "drizzle-orm/sqlite-core";

import { ERROR_CODES, type ErrorCode } from "../errors.ts";
import {
  fillIntentDigest,
  parseFillReceipt,
  parsePreparedFill,
  type SignedFillReceipt,
  type SignedPreparedFill,
} from "../fill.ts";
import { createAuditEventRef, isCanonicalUuid, isValidPrefixedId } from "../ids.ts";
import { normalizeHttpsOrigin } from "../origin.ts";
import {
  audit,
  connections,
  fillOperations,
  grants,
  keyMaterial,
  notifications,
  preferences,
  receiverSessions,
  revocations,
} from "./schema.ts";

export interface RepositoryExecutor {
  all<T>(statement: SQL): Promise<T[]>;
  batch(statements: readonly [SQL, ...SQL[]]): Promise<unknown[][]>;
}
export interface OwnerContext {
  userId: string;
  conversationId: string;
  agentId: string;
  browserId: string;
}
export interface ReceiverSessionInput {
  receiverEpoch: string;
  enrollmentRef: string;
  authorityId: string;
  authorityGeneration: number;
  artifactSha256: string;
  receiverFingerprint: string;
  peerFingerprint: string;
  relaySession: string;
  checkpointSeq: number;
  checkpointDigest: string;
  now: string;
}
export interface RepositoryOptions {
  /** Separate trusted direct-owner authorization, consumed once; never supplied by a model tool. */
  deniedRetries?: {
    consume(owner: OwnerContext, connectionId: string, origin: string): Promise<boolean>;
  };
  /** Explicit local qualification only; never permits non-loopback plaintext relays. */
  relayProfile?: "local" | "production";
  /** Independent receiver/authority evidence, never inferred from this database's metadata. */
  receiverSessions?: {
    authorize(
      userId: string,
      connectionId: string,
      session: ReceiverSessionInput,
    ): Promise<"active" | "revoked" | "unknown">;
  };
  /** Must be authoritative outside the database being restored; missing/failed evidence fences live use. */
  revocations?: {
    status(userId: string, connectionId: string): Promise<"active" | "revoked" | "unknown">;
  };
}
export interface EncryptedKeys {
  kmsKeyId: string;
  dekEnc: Uint8Array;
  remoteIdentityEnc: Uint8Array;
  pskEnc?: Uint8Array | null;
  noiseStateEnc?: Uint8Array | null;
}
type Connection = typeof connections.$inferSelect;
type Grant = typeof grants.$inferSelect;
export type GrantState =
  | "pending"
  | "pending_creation"
  | "granted"
  | "denied"
  | "timed_out"
  | "not_found"
  | "ambiguous"
  | "cancelled"
  | "error"
  | "expired"
  | "revoked"
  | "consumed";
export interface ConnectionInput {
  connectionId: string;
  label: string;
  relayUrl: string;
  now: string;
}
export interface ConnectionChange {
  state: "pairing" | "awaiting_verification" | "connected" | "degraded" | "unconnected";
  peerFingerprint?: string;
  now: string;
}
export interface GrantInput {
  entryId: string;
  requestId: string;
  connectionId: string;
  websiteOrigin: string;
  reason: string;
  protoRequestId: string;
  now: string;
  kind?: "login" | "new_login";
  queryKind?: "domain" | "search" | "id" | "item_ref";
}
export interface GrantChange {
  state: Exclude<GrantState, "pending" | "pending_creation">;
  now: string;
  expiresAt?: string;
  errorCode?: ErrorCode;
  submissionOutcome?: "pending" | "acknowledged" | "not_submitted";
}
export interface AuditInput {
  eventRef: string;
  at: string;
  type: string;
  outcome: "ok" | "error";
  connectionId?: string;
  entryId?: string;
  errorCode?: ErrorCode;
}
export class RepositoryError extends Error {
  constructor(readonly code: "INVALID_INPUT" | "STORAGE_ERROR") {
    super(code);
    this.name = "RepositoryError";
  }
}

const terminal = [
  "denied",
  "timed_out",
  "not_found",
  "ambiguous",
  "cancelled",
  "error",
  "expired",
  "revoked",
  "consumed",
];
const connectionFrom: Record<ConnectionChange["state"], readonly string[]> = {
  pairing: ["pairing", "unconnected"],
  awaiting_verification: ["pairing", "awaiting_verification"],
  connected: ["pairing", "awaiting_verification", "connected", "degraded"],
  degraded: ["connected", "degraded"],
  unconnected: ["pairing", "awaiting_verification"],
};
const transitionFrom: Record<GrantChange["state"], readonly string[]> = {
  granted: ["pending", "pending_creation", "granted"],
  denied: ["pending", "pending_creation"],
  timed_out: ["pending", "pending_creation"],
  not_found: ["pending"],
  ambiguous: ["pending"],
  cancelled: ["pending", "pending_creation"],
  error: ["pending", "pending_creation"],
  expired: ["granted"],
  revoked: ["granted"],
  consumed: ["granted"],
};
function validate(
  value: unknown,
  allowed: readonly string[],
  required: readonly string[],
  strings: readonly string[] = allowed,
) {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new RepositoryError("INVALID_INPUT");
  const object = value as Record<string, unknown>;
  if (
    Object.keys(object).some((key) => !allowed.includes(key)) ||
    strings.some((key) => object[key] !== undefined && typeof object[key] !== "string") ||
    required.some((key) => typeof object[key] !== "string" || !(object[key] as string).length)
  )
    throw new RepositoryError("INVALID_INPUT");
}
function timestamp(value: string) {
  if (!Number.isFinite(Date.parse(value)) || new Date(value).toISOString() !== value)
    throw new RepositoryError("INVALID_INPUT");
}
function positive(value: number, max = Number.MAX_SAFE_INTEGER) {
  if (!Number.isSafeInteger(value) || value < 1 || value > max)
    throw new RepositoryError("INVALID_INPUT");
}
function context(owner: OwnerContext) {
  validate(
    owner,
    ["userId", "conversationId", "agentId", "browserId"],
    ["userId", "conversationId", "agentId", "browserId"],
  );
}
function projection(table: SQLiteTable) {
  return sql.join(
    Object.entries(getTableColumns(table)).map(
      ([key, column]) => sql`${column} as ${sql.identifier(key)}`,
    ),
    sql`, `,
  );
}
function connectionScope(userId: string, connectionId: string) {
  if (
    typeof userId !== "string" ||
    !userId ||
    typeof connectionId !== "string" ||
    !isValidPrefixedId("connection", connectionId)
  )
    throw new RepositoryError("INVALID_INPUT");
  return sql`${connections.userId} = ${userId} AND ${connections.connectionId} = ${connectionId}`;
}
function grantScope(owner: OwnerContext) {
  return sql`${grants.userId} = ${owner.userId} AND ${grants.conversationId} = ${owner.conversationId} AND ${grants.agentId} = ${owner.agentId} AND ${grants.browserId} = ${owner.browserId}`;
}
function unrevoked() {
  return sql`${connections.disconnectRequestedAt} IS NULL AND NOT EXISTS (SELECT ${revocations.connectionId} FROM ${revocations} WHERE ${revocations.connectionId} = ${connections.connectionId})`;
}

export class CredentialRepository {
  constructor(
    private readonly executor: RepositoryExecutor,
    private readonly options: RepositoryOptions = {},
  ) {}

  private async all<T>(statement: SQL): Promise<T[]> {
    try {
      return await this.executor.all<T>(statement);
    } catch {
      throw new RepositoryError("STORAGE_ERROR");
    }
  }
  private async batch(statements: readonly [SQL, ...SQL[]]): Promise<unknown[][]> {
    try {
      return await this.executor.batch(statements);
    } catch {
      throw new RepositoryError("STORAGE_ERROR");
    }
  }
  private async authoritative(userId: string, connectionId: string) {
    try {
      return (await this.options.revocations?.status(userId, connectionId)) === "active";
    } catch {
      return false;
    }
  }

  private async receiverAuthorized(
    userId: string,
    connectionId: string,
    row: typeof receiverSessions.$inferSelect,
  ) {
    try {
      const { connectionId: _, updatedAt, ...session } = row;
      return (
        (await this.options.receiverSessions?.authorize(userId, connectionId, {
          ...session,
          now: updatedAt,
        })) === "active"
      );
    } catch {
      return false;
    }
  }
  private async usable(userId: string, connectionId: string) {
    if (!(await this.authoritative(userId, connectionId))) return false;
    const receiver = await this.getReceiverSession(userId, connectionId);
    if (receiver) return this.receiverAuthorized(userId, connectionId, receiver);
    if (this.options.receiverSessions) return false;
    return (
      (
        await this.all(
          sql`SELECT connection_id FROM ${keyMaterial} WHERE connection_id = ${connectionId} AND noise_state_enc IS NOT NULL`,
        )
      ).length === 1
    );
  }
  async getReceiverSession(
    userId: string,
    connectionId: string,
  ): Promise<typeof receiverSessions.$inferSelect | null> {
    return (
      (
        await this.all<typeof receiverSessions.$inferSelect>(
          sql`SELECT ${projection(receiverSessions)} FROM ${receiverSessions} JOIN ${connections} ON ${connections.connectionId} = ${receiverSessions.connectionId} WHERE ${connectionScope(userId, connectionId)}`,
        )
      )[0] ?? null
    );
  }
  /** Atomic readiness metadata and CAS; the independently verified authority remains mandatory. */
  async activateReceiverSession(
    userId: string,
    connectionId: string,
    expectedVersion: number,
    session: ReceiverSessionInput,
  ): Promise<boolean> {
    const stringFields = [
      "receiverEpoch",
      "enrollmentRef",
      "authorityId",
      "artifactSha256",
      "receiverFingerprint",
      "peerFingerprint",
      "relaySession",
      "checkpointDigest",
      "now",
    ];
    validate(
      session,
      [...stringFields, "authorityGeneration", "checkpointSeq"],
      stringFields,
      stringFields,
    );
    positive(expectedVersion);
    positive(session.authorityGeneration);
    positive(session.checkpointSeq);
    timestamp(session.now);
    if (
      ![session.receiverEpoch, session.enrollmentRef].every(isCanonicalUuid) ||
      typeof session.authorityId !== "string" ||
      !/^[A-Za-z0-9_.:-]{1,128}$/.test(session.authorityId) ||
      ![
        session.artifactSha256,
        session.receiverFingerprint,
        session.peerFingerprint,
        session.relaySession,
        session.checkpointDigest,
      ].every((value) => typeof value === "string" && /^[a-f0-9]{64}$/.test(value))
    )
      throw new RepositoryError("INVALID_INPUT");
    const row = { ...session, connectionId, updatedAt: session.now };
    if (
      !(await this.authoritative(userId, connectionId)) ||
      !(await this.receiverAuthorized(userId, connectionId, row))
    )
      return false;
    const token = crypto.randomUUID();
    const changed = sql`EXISTS (SELECT connection_id FROM ${connections} WHERE ${connectionScope(userId, connectionId)} AND write_token = ${token})`;
    const results = await this.batch([
      sql`UPDATE ${connections} SET state = 'connected', state_version = state_version+1, write_token = ${token}, peer_fingerprint = ${session.peerFingerprint}, updated_at = ${session.now} WHERE ${connectionScope(userId, connectionId)} AND state_version = ${expectedVersion} AND state IN ('pairing','awaiting_verification','connected','degraded') AND ${unrevoked()} AND NOT EXISTS (SELECT connection_id FROM ${receiverSessions} WHERE connection_id = ${connectionId} AND (authority_id <> ${session.authorityId} OR authority_generation > ${session.authorityGeneration} OR checkpoint_seq > ${session.checkpointSeq} OR (checkpoint_seq = ${session.checkpointSeq} AND checkpoint_digest <> ${session.checkpointDigest}) OR (authority_generation = ${session.authorityGeneration} AND (receiver_epoch <> ${session.receiverEpoch} OR enrollment_ref <> ${session.enrollmentRef} OR receiver_fingerprint <> ${session.receiverFingerprint} OR relay_session <> ${session.relaySession} OR artifact_sha256 <> ${session.artifactSha256})) OR (authority_generation < ${session.authorityGeneration} AND (receiver_epoch = ${session.receiverEpoch} OR relay_session = ${session.relaySession})))) RETURNING connection_id`,
      sql`UPDATE ${grants} SET state = CASE WHEN submission_intent_at IS NOT NULL AND (submission_outcome IS NULL OR submission_outcome = 'pending') THEN 'consumed' WHEN state IN ('pending','pending_creation') THEN 'error' ELSE 'revoked' END, error_code = CASE WHEN submission_intent_at IS NOT NULL AND (submission_outcome IS NULL OR submission_outcome = 'pending') THEN 'SUBMISSION_UNKNOWN' ELSE 'GRANT_GONE' END, revision = revision+1, write_token = ${token} WHERE connection_id = ${connectionId} AND user_id = ${userId} AND state IN ('pending','pending_creation','granted') AND ${changed} AND EXISTS (SELECT connection_id FROM ${receiverSessions} WHERE connection_id = ${connectionId} AND receiver_epoch <> ${session.receiverEpoch})`,
      sql`UPDATE ${fillOperations} SET state='uncertain',finished_at=${session.now} WHERE state='intent' AND user_id=${userId} AND receiver_epoch<>${session.receiverEpoch} AND entry_id IN (SELECT entry_id FROM ${grants} WHERE connection_id=${connectionId} AND user_id=${userId}) AND ${changed}`,
      sql`INSERT INTO ${notifications} (event_id,entry_id,revision) SELECT ${token} || ':' || entry_id,entry_id,revision FROM ${grants} WHERE connection_id = ${connectionId} AND user_id = ${userId} AND write_token = ${token}`,
      sql`INSERT INTO ${receiverSessions} (connection_id,receiver_epoch,enrollment_ref,authority_id,authority_generation,artifact_sha256,receiver_fingerprint,peer_fingerprint,relay_session,checkpoint_seq,checkpoint_digest,updated_at) SELECT connection_id,${session.receiverEpoch},${session.enrollmentRef},${session.authorityId},${session.authorityGeneration},${session.artifactSha256},${session.receiverFingerprint},${session.peerFingerprint},${session.relaySession},${session.checkpointSeq},${session.checkpointDigest},${session.now} FROM ${connections} WHERE ${connectionScope(userId, connectionId)} AND write_token = ${token} ON CONFLICT(connection_id) DO UPDATE SET receiver_epoch = excluded.receiver_epoch,enrollment_ref = excluded.enrollment_ref,authority_id = excluded.authority_id,authority_generation = excluded.authority_generation,artifact_sha256 = excluded.artifact_sha256,receiver_fingerprint = excluded.receiver_fingerprint,peer_fingerprint = excluded.peer_fingerprint,relay_session = excluded.relay_session,checkpoint_seq = excluded.checkpoint_seq,checkpoint_digest = excluded.checkpoint_digest,updated_at = excluded.updated_at`,
    ]);
    return results[0]!.length === 1;
  }

  async createConnection(userId: string, input: ConnectionInput): Promise<boolean> {
    validate(
      input,
      ["connectionId", "label", "relayUrl", "now"],
      ["connectionId", "label", "relayUrl", "now"],
    );
    timestamp(input.now);
    connectionScope(userId, input.connectionId);
    let relay: URL;
    try {
      relay = new URL(input.relayUrl);
    } catch {
      throw new RepositoryError("INVALID_INPUT");
    }
    if (
      !userId ||
      (relay.protocol !== "wss:" &&
        !(
          this.options.relayProfile === "local" &&
          relay.protocol === "ws:" &&
          relay.hostname === "127.0.0.1" &&
          !!relay.port &&
          !relay.search &&
          !relay.hash &&
          ["/", "/ws"].includes(relay.pathname)
        )) ||
      relay.username ||
      relay.password ||
      input.label.length > 40
    )
      throw new RepositoryError("INVALID_INPUT");
    const result = await this.batch([
      sql`DELETE FROM ${connections} WHERE ${connections.userId} = ${userId} AND label = ${input.label} AND provider = 'bitwarden' AND state IN ('revoked', 'disconnected') AND disconnect_requested_at IS NOT NULL AND NOT EXISTS (SELECT connection_id FROM ${keyMaterial} WHERE ${keyMaterial.connectionId} = ${connections.connectionId}) AND EXISTS (SELECT connection_id FROM ${revocations} WHERE ${revocations.connectionId} = ${connections.connectionId} AND ${revocations.userId} = ${userId}) AND NOT EXISTS (SELECT connection_id FROM ${revocations} WHERE connection_id = ${input.connectionId}) RETURNING connection_id`,
      sql`INSERT INTO ${connections} (connection_id, user_id, label, state, relay_url, created_at, updated_at) SELECT ${input.connectionId}, ${userId}, ${input.label}, 'pairing', ${input.relayUrl}, ${input.now}, ${input.now} WHERE NOT EXISTS (SELECT connection_id FROM ${revocations} WHERE connection_id = ${input.connectionId}) RETURNING connection_id`,
    ]);
    return result[1]!.length === 1;
  }
  async getConnection(userId: string, connectionId: string): Promise<Connection | null> {
    return (
      (
        await this.all<Connection>(
          sql`SELECT ${projection(connections)} FROM ${connections} WHERE ${connectionScope(userId, connectionId)}`,
        )
      )[0] ?? null
    );
  }
  async listConnections(userId: string, limit = 50): Promise<Connection[]> {
    positive(limit, 100);
    return this.all(
      sql`SELECT ${projection(connections)} FROM ${connections} WHERE ${connections.userId} = ${userId} ORDER BY ${connections.createdAt}, ${connections.connectionId} LIMIT ${limit}`,
    );
  }
  async updateConnection(
    userId: string,
    connectionId: string,
    expectedVersion: number,
    change: ConnectionChange,
    keys?: EncryptedKeys,
  ): Promise<boolean> {
    validate(change, ["state", "peerFingerprint", "now"], ["state", "now"]);
    positive(expectedVersion);
    timestamp(change.now);
    if (
      !["pairing", "awaiting_verification", "connected", "degraded", "unconnected"].includes(
        change.state,
      ) ||
      (change.peerFingerprint !== undefined && !/^[a-f0-9]{64}$/i.test(change.peerFingerprint))
    )
      throw new RepositoryError("INVALID_INPUT");
    if (keys) {
      validate(
        keys,
        ["kmsKeyId", "dekEnc", "remoteIdentityEnc", "pskEnc", "noiseStateEnc"],
        ["kmsKeyId"],
        ["kmsKeyId"],
      );
      if (
        ![keys.dekEnc, keys.remoteIdentityEnc].every(
          (value) => value instanceof Uint8Array && value.length > 0,
        ) ||
        [keys.pskEnc, keys.noiseStateEnc].some(
          (value) =>
            value !== undefined &&
            value !== null &&
            (!(value instanceof Uint8Array) || !value.length),
        )
      )
        throw new RepositoryError("INVALID_INPUT");
    }
    if (!(await this.authoritative(userId, connectionId))) return false;
    const token = crypto.randomUUID();
    const receiver = await this.getReceiverSession(userId, connectionId);
    const receiverReady = receiver
      ? await this.receiverAuthorized(userId, connectionId, receiver)
      : false;
    if (receiver && !receiverReady && ["connected", "degraded"].includes(change.state))
      return false;
    const completeKeys = keys
      ? sql`${keys.noiseStateEnc ? 1 : 0}`
      : sql`(${receiverReady ? 1 : 0} OR EXISTS (SELECT connection_id FROM ${keyMaterial} WHERE connection_id = ${connectionId} AND noise_state_enc IS NOT NULL))`;
    const rows: [SQL, ...SQL[]] = [
      sql`UPDATE ${connections} SET state = ${change.state}, state_version = state_version + 1, write_token = ${token}, peer_fingerprint = coalesce(${change.peerFingerprint ?? null}, peer_fingerprint), updated_at = ${change.now} WHERE ${connectionScope(userId, connectionId)} AND state_version = ${expectedVersion} AND state IN (${sql.join(
        connectionFrom[change.state].map((state) => sql`${state}`),
        sql`, `,
      )}) AND ${unrevoked()} AND (${change.state} NOT IN ('connected', 'degraded') OR (${completeKeys} AND coalesce(${change.peerFingerprint ?? null}, peer_fingerprint) IS NOT NULL)) RETURNING state_version`,
    ];
    if (keys)
      rows.push(
        sql`INSERT INTO ${keyMaterial} (connection_id, kms_key_id, dek_enc, remote_identity_enc, psk_enc, noise_state_enc, updated_at) SELECT ${connectionId}, ${keys.kmsKeyId}, ${keys.dekEnc}, ${keys.remoteIdentityEnc}, ${["connected", "degraded"].includes(change.state) ? null : (keys.pskEnc ?? null)}, ${keys.noiseStateEnc ?? null}, ${change.now} FROM ${connections} WHERE ${connectionScope(userId, connectionId)} AND write_token = ${token} ON CONFLICT(connection_id) DO UPDATE SET kms_key_id = excluded.kms_key_id, dek_enc = excluded.dek_enc, remote_identity_enc = excluded.remote_identity_enc, psk_enc = excluded.psk_enc, noise_state_enc = excluded.noise_state_enc, updated_at = excluded.updated_at`,
      );
    else if (["connected", "degraded"].includes(change.state))
      rows.push(
        sql`UPDATE ${keyMaterial} SET psk_enc = NULL WHERE connection_id IN (SELECT connection_id FROM ${connections} WHERE ${connectionScope(userId, connectionId)} AND write_token = ${token})`,
      );
    if (change.state === "unconnected")
      rows.push(
        sql`DELETE FROM ${keyMaterial} WHERE connection_id IN (SELECT connection_id FROM ${connections} WHERE ${connectionScope(userId, connectionId)} AND write_token = ${token})`,
      );
    return (await this.batch(rows))[0]!.length === 1;
  }
  async readKeyMaterial(userId: string, connectionId: string): Promise<EncryptedKeys | null> {
    connectionScope(userId, connectionId);
    if (!(await this.authoritative(userId, connectionId))) return null;
    const row = (
      await this.all<Record<string, unknown>>(
        sql`SELECT ${projection(keyMaterial)} FROM ${keyMaterial} JOIN ${connections} ON ${connections.connectionId} = ${keyMaterial.connectionId} WHERE ${connectionScope(userId, connectionId)} AND ${connections.state} IN ('pairing', 'awaiting_verification', 'connected', 'degraded') AND ${unrevoked()}`,
      )
    )[0];
    if (!row) return null;
    return {
      kmsKeyId: row.kmsKeyId as string,
      dekEnc: new Uint8Array(row.dekEnc as ArrayBuffer),
      remoteIdentityEnc: new Uint8Array(row.remoteIdentityEnc as ArrayBuffer),
      pskEnc: row.pskEnc === null ? null : new Uint8Array(row.pskEnc as ArrayBuffer),
      noiseStateEnc:
        row.noiseStateEnc === null ? null : new Uint8Array(row.noiseStateEnc as ArrayBuffer),
    };
  }
  async createGrant(owner: OwnerContext, input: GrantInput): Promise<boolean> {
    owner = { ...owner };
    input = { ...input };
    context(owner);
    validate(
      input,
      [
        "entryId",
        "requestId",
        "connectionId",
        "websiteOrigin",
        "reason",
        "protoRequestId",
        "now",
        "kind",
        "queryKind",
      ],
      ["entryId", "requestId", "connectionId", "websiteOrigin", "reason", "protoRequestId", "now"],
    );
    timestamp(input.now);
    const normalized = normalizeHttpsOrigin(input.websiteOrigin);
    if (
      !normalized.ok ||
      normalized.origin !== input.websiteOrigin ||
      input.reason.length > 100 ||
      !["login", "new_login"].includes(input.kind ?? "login") ||
      !["domain", "search", "id", "item_ref"].includes(input.queryKind ?? "domain")
    )
      throw new RepositoryError("INVALID_INPUT");
    if (!(await this.usable(owner.userId, input.connectionId))) return false;
    const policy = await this.requestAdmission(
      owner,
      input.connectionId,
      input.websiteOrigin,
      input.now,
    );
    let retryAllowed = false;
    if (policy === "APPROVAL_DENIED") {
      try {
        retryAllowed =
          (await this.options.deniedRetries?.consume(
            owner,
            input.connectionId,
            input.websiteOrigin,
          )) === true;
      } catch {
        return false;
      }
    }
    if (policy && !(policy === "APPROVAL_DENIED" && retryAllowed)) return false;
    const hourCutoff = new Date(Date.parse(input.now) - 3600000).toISOString();
    const pendingCutoff = new Date(Date.parse(input.now) - 180000).toISOString();
    return (
      (
        await this.all(
          sql`INSERT INTO ${grants} (entry_id, request_id, connection_id, user_id, conversation_id, agent_id, browser_id, website_origin, reason, query_kind, state, proto_request_id, requested_at, kind) SELECT ${input.entryId}, ${input.requestId}, ${input.connectionId}, ${owner.userId}, ${owner.conversationId}, ${owner.agentId}, ${owner.browserId}, ${input.websiteOrigin}, ${input.reason}, ${input.queryKind ?? "domain"}, ${input.kind === "new_login" ? "pending_creation" : "pending"}, ${input.protoRequestId}, ${input.now}, ${input.kind ?? "login"} FROM ${connections} WHERE ${connectionScope(owner.userId, input.connectionId)} AND ${connections.state} = 'connected' AND ${unrevoked()} AND (${connections.pausedUntil} IS NULL OR ${connections.pausedUntil} <= ${input.now}) AND (${retryAllowed} OR NOT EXISTS (SELECT entry_id FROM credential_grant d WHERE d.user_id = ${owner.userId} AND d.connection_id = ${input.connectionId} AND d.conversation_id = ${owner.conversationId} AND d.website_origin = ${input.websiteOrigin} AND d.state = 'denied' AND d.error_code = 'APPROVAL_DENIED')) AND (SELECT count(*) FROM ${grants} WHERE connection_id = ${input.connectionId} AND user_id = ${owner.userId} AND requested_at >= ${hourCutoff}) < 20 AND (SELECT count(*) FROM ${grants} WHERE connection_id = ${input.connectionId} AND user_id = ${owner.userId} AND state IN ('pending','pending_creation') AND requested_at > ${pendingCutoff}) < 3 RETURNING entry_id`,
        )
      ).length === 1
    );
  }
  /** Admission metadata never authorizes credential use. Direct-owner retry authorization is separate. */
  async requestAdmission(
    owner: OwnerContext,
    connectionId: string,
    origin: string,
    now: string,
  ): Promise<ErrorCode | null> {
    context(owner);
    timestamp(now);
    const connection = await this.getConnection(owner.userId, connectionId);
    if (!connection || connection.state !== "connected") return "NOT_CONNECTED";
    if (connection.pausedUntil) {
      if (connection.pausedUntil > now) return "RATE_LIMITED";
      await this.resumeRequests(owner.userId, connectionId, now, true);
    }
    const rows = await this.all<{ state: string; errorCode: string | null }>(
      sql`SELECT state, error_code AS errorCode FROM ${grants} WHERE user_id=${owner.userId} AND connection_id=${connectionId} AND conversation_id=${owner.conversationId} AND website_origin=${origin} AND state='denied' AND error_code='APPROVAL_DENIED'`,
    );

    return rows.some((row) => row.errorCode === "APPROVAL_DENIED") ? "APPROVAL_DENIED" : null;
  }
  /** Trusted owner management only; clearing a pause does not authorize denied-origin retries. */
  async resumeRequests(
    userId: string,
    connectionId: string,
    now: string,
    elapsedOnly = false,
  ): Promise<boolean> {
    timestamp(now);
    const token = crypto.randomUUID();
    const changed = sql`EXISTS (SELECT connection_id FROM ${connections} WHERE ${connectionScope(userId, connectionId)} AND write_token=${token})`;
    const result = await this.batch([
      sql`UPDATE ${connections} SET paused_until=NULL,write_token=${token},updated_at=${now} WHERE ${connectionScope(userId, connectionId)} AND paused_until IS NOT NULL AND (${!elapsedOnly} OR paused_until<=${now}) RETURNING connection_id`,
      sql`INSERT INTO ${audit} (event_ref,at,user_id,connection_id,type,outcome) SELECT ${createAuditEventRef()},${now},${userId},${connectionId},'requests_resumed','ok' WHERE ${changed}`,
    ]);
    return result[0]!.length === 1;
  }
  /** Diagnostic metadata only: stored granted state is not proof of current recovery authorization. */
  async getGrant(owner: OwnerContext, entryId: string): Promise<Grant | null> {
    context(owner);
    return (
      (
        await this.all<Grant>(
          sql`SELECT ${projection(grants)} FROM ${grants} WHERE ${grants.entryId} = ${entryId} AND ${grantScope(owner)}`,
        )
      )[0] ?? null
    );
  }
  async transitionGrant(
    owner: OwnerContext,
    entryId: string,
    expectedRevision: number,
    change: GrantChange,
  ): Promise<boolean> {
    owner = { ...owner };
    change = { ...change };
    context(owner);
    validate(
      change,
      ["state", "now", "expiresAt", "errorCode", "submissionOutcome"],
      ["state", "now"],
    );
    positive(expectedRevision);
    timestamp(change.now);
    if (
      !Object.hasOwn(transitionFrom, change.state) ||
      (change.errorCode !== undefined && !ERROR_CODES.includes(change.errorCode)) ||
      (change.submissionOutcome !== undefined &&
        !["pending", "acknowledged", "not_submitted"].includes(change.submissionOutcome))
    )
      throw new RepositoryError("INVALID_INPUT");
    if (change.expiresAt !== undefined) timestamp(change.expiresAt);
    if (
      change.expiresAt !== undefined &&
      (Date.parse(change.expiresAt) <= Date.parse(change.now) ||
        Date.parse(change.expiresAt) - Date.parse(change.now) > 900_000)
    )
      return false;
    if (change.state === "granted") {
      const metadata = await this.getGrant(owner, entryId);
      if (!metadata?.connectionId || !(await this.usable(owner.userId, metadata.connectionId)))
        return false;
    }
    const token = crypto.randomUUID();
    const from = sql.join(
      transitionFrom[change.state].map((state) => sql`${state}`),
      sql`, `,
    );
    const batch = await this.batch([
      sql`UPDATE ${grants} SET state = ${change.state}, revision = revision + 1, write_token = ${token}, error_code = ${change.errorCode ?? null}, expires_at = coalesce(${change.expiresAt ?? null}, expires_at), decided_at = coalesce(decided_at, ${change.now}), consumed_at = CASE WHEN ${change.state} = 'consumed' THEN ${change.now} ELSE consumed_at END, submission_intent_at = CASE WHEN ${change.submissionOutcome ?? null} = 'pending' THEN coalesce(submission_intent_at, ${change.now}) ELSE submission_intent_at END, submission_outcome = coalesce(${change.submissionOutcome ?? null}, submission_outcome) WHERE ${grants.entryId} = ${entryId} AND ${grantScope(owner)} AND revision = ${expectedRevision} AND state IN (${from}) AND (${change.expiresAt ?? null} IS NULL OR expires_at IS NULL OR expires_at = ${change.expiresAt ?? null}) AND (${change.state} <> 'granted' OR coalesce(expires_at, ${change.expiresAt ?? null}) IS NOT NULL) AND (state <> 'granted' OR ${change.state} <> 'granted' OR expires_at > ${change.now}) AND (${change.submissionOutcome ?? null} IS NULL OR ${change.submissionOutcome ?? null} = 'pending' OR submission_intent_at IS NOT NULL) AND (state <> 'granted' OR ${change.state} <> 'granted' OR ${change.submissionOutcome ?? null} IS NOT NULL) AND (${change.state} <> 'granted' OR EXISTS (SELECT connection_id FROM ${connections} WHERE ${connections.connectionId} = ${grants.connectionId} AND ${connections.userId} = ${owner.userId} AND ${unrevoked()})) RETURNING entry_id`,
      sql`INSERT INTO ${notifications} (event_id, entry_id, revision) SELECT ${token}, entry_id, revision FROM ${grants} WHERE ${grants.entryId} = ${entryId} AND ${grantScope(owner)} AND write_token = ${token}`,
      sql`INSERT INTO ${audit} (event_ref,at,user_id,connection_id,entry_id,type,outcome,error_code) SELECT ${createAuditEventRef()},${change.now},${owner.userId},connection_id,entry_id,'approval_denied','error','APPROVAL_DENIED' FROM ${grants} WHERE entry_id=${entryId} AND write_token=${token} AND state='denied' AND error_code='APPROVAL_DENIED'`,
      sql`UPDATE ${connections} SET paused_until=${new Date(Date.parse(change.now) + 600000).toISOString()},write_token=${token},updated_at=${change.now} WHERE ${connections.userId}=${owner.userId} AND (paused_until IS NULL OR paused_until<=${change.now}) AND EXISTS (SELECT entry_id FROM ${grants} WHERE entry_id=${entryId} AND write_token=${token} AND state='denied' AND error_code='APPROVAL_DENIED' AND connection_id=${connections.connectionId}) AND (SELECT count(DISTINCT entry_id) FROM credential_audit d WHERE d.user_id=${owner.userId} AND d.connection_id=${connections.connectionId} AND d.type='approval_denied' AND d.at>=${new Date(Date.parse(change.now) - 600000).toISOString()} AND d.event_id>coalesce((SELECT max(event_id) FROM ${audit} WHERE user_id=${owner.userId} AND connection_id=${connections.connectionId} AND type='requests_resumed'),0))>=5`,
      sql`INSERT INTO ${audit} (event_ref,at,user_id,connection_id,type,outcome) SELECT ${createAuditEventRef()},${change.now},${owner.userId},connection_id,'requests_paused','ok' FROM ${connections} WHERE user_id=${owner.userId} AND write_token=${token}`,
    ]);
    return batch[0]!.length === 1;
  }
  /** Outbox metadata only; dispatch must revalidate approval policy, recovery authority and absolute expiry. */
  async reserveFillOperation(
    owner: OwnerContext,
    expectedRevision: number,
    raw: SignedPreparedFill,
    now: string,
  ): Promise<boolean> {
    context(owner);
    positive(expectedRevision);
    timestamp(now);
    const prepared = parsePreparedFill(raw),
      body = prepared.body;
    if (
      body.context.user_id !== owner.userId ||
      body.context.conversation_id !== owner.conversationId ||
      body.context.agent_id !== owner.agentId ||
      body.context.browser_id !== owner.browserId ||
      body.expires_at_ms <= Date.parse(now) ||
      !(await this.usable(owner.userId, body.context.connection_id))
    )
      return false;
    const token = crypto.randomUUID();
    const results = await this.batch([
      sql`UPDATE ${grants} SET revision=revision+1,write_token=${token},submission_intent_at=CASE WHEN ${body.submit} THEN coalesce(submission_intent_at,${now}) ELSE submission_intent_at END,submission_outcome=CASE WHEN ${body.submit} THEN 'pending' ELSE submission_outcome END WHERE ${grantScope(owner)} AND entry_id=${body.entry_id} AND revision=${expectedRevision} AND state='granted' AND error_code IS NULL AND expires_at=${new Date(body.expires_at_ms).toISOString()} AND expires_at>${now} AND proto_request_id=${body.protocol_request_id} AND website_origin=${body.target.origin} AND connection_id=${body.context.connection_id} AND EXISTS(SELECT connection_id FROM ${receiverSessions} WHERE connection_id=${body.context.connection_id} AND receiver_epoch=${body.context.receiver_epoch}) AND EXISTS(SELECT connection_id FROM ${connections} WHERE ${connectionScope(owner.userId, body.context.connection_id)} AND ${unrevoked()}) AND NOT EXISTS(SELECT operation_id FROM ${fillOperations} WHERE state='intent' AND (entry_id=${body.entry_id} OR (user_id=${owner.userId} AND browser_id=${owner.browserId}))) RETURNING entry_id`,
      sql`INSERT INTO ${fillOperations}(operation_id,entry_id,user_id,conversation_id,agent_id,browser_id,receiver_epoch,grant_revision,intent_digest,prepared,state,created_at) SELECT ${body.operation_id},entry_id,user_id,conversation_id,agent_id,browser_id,${body.context.receiver_epoch},revision,${fillIntentDigest(body)},${JSON.stringify(prepared)},'intent',${now} FROM ${grants} WHERE entry_id=${body.entry_id} AND ${grantScope(owner)} AND write_token=${token}`,
    ]);
    return results[0]!.length === 1;
  }
  async getFillOperation(
    owner: OwnerContext,
    operationId: string,
  ): Promise<typeof fillOperations.$inferSelect | null> {
    context(owner);
    if (!isCanonicalUuid(operationId)) throw new RepositoryError("INVALID_INPUT");
    return (
      (
        await this.all<typeof fillOperations.$inferSelect>(
          sql`SELECT ${projection(fillOperations)} FROM ${fillOperations} WHERE operation_id=${operationId} AND user_id=${owner.userId} AND conversation_id=${owner.conversationId} AND agent_id=${owner.agentId} AND browser_id=${owner.browserId}`,
        )
      )[0] ?? null
    );
  }
  async abandonFillOperation(owner: OwnerContext, operationId: string, now: string): Promise<void> {
    context(owner);
    timestamp(now);
    if (!isCanonicalUuid(operationId)) throw new RepositoryError("INVALID_INPUT");
    await this.batch([
      sql`UPDATE ${fillOperations} SET state='uncertain',finished_at=${now} WHERE operation_id=${operationId} AND user_id=${owner.userId} AND conversation_id=${owner.conversationId} AND agent_id=${owner.agentId} AND browser_id=${owner.browserId} AND state='intent'`,
    ]);
  }
  /** Trusted coordinator-only terminal fence; independent witness evidence survives restoration of this metadata. */
  async fenceFillGrant(
    owner: OwnerContext,
    entryId: string,
    code: "SUBMISSION_UNKNOWN" | "FILL_FAILED",
    now: string,
  ): Promise<void> {
    context(owner);
    timestamp(now);
    if (
      !isValidPrefixedId("grant", entryId) ||
      !["SUBMISSION_UNKNOWN", "FILL_FAILED"].includes(code)
    )
      throw new RepositoryError("INVALID_INPUT");
    const token = crypto.randomUUID();
    await this.batch([
      sql`UPDATE ${grants} SET state='consumed',error_code=${code},revision=revision+1,write_token=${token},consumed_at=coalesce(consumed_at,${now}),submission_intent_at=CASE WHEN ${code}='SUBMISSION_UNKNOWN' THEN coalesce(submission_intent_at,${now}) ELSE submission_intent_at END,submission_outcome=CASE WHEN ${code}='SUBMISSION_UNKNOWN' THEN 'pending' ELSE submission_outcome END WHERE ${grantScope(owner)} AND entry_id=${entryId} AND coalesce(error_code,'')<>'SUBMISSION_UNKNOWN' RETURNING entry_id`,
      sql`UPDATE ${fillOperations} SET state='uncertain',finished_at=${now} WHERE entry_id=${entryId} AND state='intent' AND user_id=${owner.userId} AND conversation_id=${owner.conversationId} AND agent_id=${owner.agentId} AND browser_id=${owner.browserId}`,
      sql`INSERT INTO ${notifications}(event_id,entry_id,revision) SELECT ${token},entry_id,revision FROM ${grants} WHERE entry_id=${entryId} AND ${grantScope(owner)} AND write_token=${token}`,
    ]);
  }
  /** Caller verifies the receiver/authority evidence first; this transaction persists metadata, never approval authority. */
  async finishFillOperation(
    owner: OwnerContext,
    raw: SignedFillReceipt,
    now: string,
  ): Promise<boolean> {
    context(owner);
    timestamp(now);
    const receipt = parseFillReceipt(raw),
      body = receipt.body;
    const operation = await this.getFillOperation(owner, body.operation_id);
    if (!operation || operation.state !== "intent" || operation.intentDigest !== body.intent_sha256)
      return false;
    const prepared = parsePreparedFill(JSON.parse(operation.prepared)).body;
    if (
      (body.fields & prepared.fields) !== body.fields ||
      (!prepared.submit && body.submission !== "not_attempted")
    )
      return false;
    const retained = body.effect === "none" || body.continuation === "password";
    const expired = retained && prepared.expires_at_ms <= Date.parse(now);
    const state = expired ? "expired" : retained ? "granted" : "consumed";
    const error = expired ? "GRANT_EXPIRED" : retained ? null : body.error_code;
    const outcome =
      body.submission === "unknown"
        ? "pending"
        : body.submission === "acknowledged"
          ? "acknowledged"
          : "not_submitted";
    const token = crypto.randomUUID();
    const results = await this.batch([
      sql`UPDATE ${fillOperations} SET state='finished',receipt=${JSON.stringify(receipt)},finished_at=${now} WHERE operation_id=${body.operation_id} AND user_id=${owner.userId} AND conversation_id=${owner.conversationId} AND agent_id=${owner.agentId} AND browser_id=${owner.browserId} AND state='intent' AND EXISTS(SELECT entry_id FROM ${grants} WHERE entry_id=${operation.entryId} AND ${grantScope(owner)} AND state='granted' AND revision=${operation.grantRevision}) RETURNING operation_id`,
      sql`UPDATE ${grants} SET state=${state},error_code=${error},revision=revision+1,write_token=${token},submission_outcome=${outcome},consumed_at=CASE WHEN ${state}='consumed' THEN ${now} ELSE consumed_at END WHERE entry_id=${operation.entryId} AND ${grantScope(owner)} AND state='granted' AND revision=${operation.grantRevision} AND EXISTS(SELECT operation_id FROM ${fillOperations} WHERE operation_id=${body.operation_id} AND receipt=${JSON.stringify(receipt)} AND finished_at=${now}) RETURNING entry_id`,
      sql`INSERT INTO ${notifications}(event_id,entry_id,revision) SELECT ${token},entry_id,revision FROM ${grants} WHERE entry_id=${operation.entryId} AND ${grantScope(owner)} AND write_token=${token}`,
    ]);
    return results[0]!.length === 1 && results[1]!.length === 1;
  }

  /** Outbox metadata only; dispatch must revalidate approval policy, recovery authority and absolute expiry. */
  async pendingNotifications(
    owner: OwnerContext,
    limit = 50,
  ): Promise<
    Array<{
      eventId: string;
      entryId: string;
      revision: number;
      state: string;
      expiresAt: string | null;
    }>
  > {
    context(owner);
    positive(limit, 100);
    return this.all(
      sql`SELECT ${notifications.eventId} AS eventId, ${grants.entryId} AS entryId, ${grants.revision} AS revision, ${grants.state} AS state, ${grants.expiresAt} AS expiresAt FROM ${notifications} JOIN ${grants} ON ${grants.entryId} = ${notifications.entryId} WHERE ${grantScope(owner)} AND ${notifications.deliveredAt} IS NULL ORDER BY ${notifications.eventId} LIMIT ${limit}`,
    );
  }
  async acknowledgeNotification(
    owner: OwnerContext,
    eventId: string,
    now: string,
  ): Promise<boolean> {
    context(owner);
    timestamp(now);
    return (
      (
        await this.all(
          sql`UPDATE ${notifications} SET delivered_at = ${now} WHERE event_id = ${eventId} AND delivered_at IS NULL AND entry_id IN (SELECT entry_id FROM ${grants} WHERE ${grantScope(owner)}) RETURNING event_id`,
        )
      ).length === 1
    );
  }
  async revokeConnection(
    userId: string,
    connectionId: string,
    expectedVersion: number,
    reason: "user_disconnect" | "auth_failure" | "noise_desync",
    now: string,
  ): Promise<boolean> {
    positive(expectedVersion);
    timestamp(now);
    if (!["user_disconnect", "auth_failure", "noise_desync"].includes(reason))
      throw new RepositoryError("INVALID_INPUT");
    const token = crypto.randomUUID();
    const changed = sql`EXISTS (SELECT connection_id FROM ${connections} WHERE ${connectionScope(userId, connectionId)} AND write_token = ${token})`;
    const results = await this.batch([
      sql`UPDATE ${connections} SET state = 'revoked', state_version = state_version + 1, write_token = ${token}, disconnect_requested_at = ${now}, updated_at = ${now} WHERE ${connectionScope(userId, connectionId)} AND state_version = ${expectedVersion} AND state NOT IN ('revoked', 'disconnected') RETURNING connection_id`,
      sql`INSERT INTO ${revocations} (connection_id, user_id, revoked_at, reason) SELECT connection_id, user_id, ${now}, ${reason} FROM ${connections} WHERE ${connectionScope(userId, connectionId)} AND write_token = ${token} ON CONFLICT(connection_id) DO NOTHING`,
      sql`DELETE FROM ${keyMaterial} WHERE connection_id = ${connectionId} AND ${changed}`,
      sql`DELETE FROM ${receiverSessions} WHERE connection_id = ${connectionId} AND ${changed}`,
      sql`UPDATE ${grants} SET state = CASE WHEN submission_intent_at IS NOT NULL AND (submission_outcome IS NULL OR submission_outcome = 'pending') THEN 'consumed' WHEN state IN ('pending', 'pending_creation') THEN 'cancelled' ELSE 'revoked' END, error_code = CASE WHEN submission_intent_at IS NOT NULL AND (submission_outcome IS NULL OR submission_outcome = 'pending') THEN 'SUBMISSION_UNKNOWN' ELSE 'GRANT_GONE' END, revision = revision + 1, write_token = ${token} WHERE connection_id = ${connectionId} AND user_id = ${userId} AND state IN ('pending', 'pending_creation', 'granted') AND ${changed}`,
      sql`UPDATE ${fillOperations} SET state='uncertain',finished_at=${now} WHERE state='intent' AND user_id=${userId} AND entry_id IN (SELECT entry_id FROM ${grants} WHERE connection_id=${connectionId} AND user_id=${userId}) AND ${changed}`,
      sql`INSERT INTO ${notifications} (event_id, entry_id, revision) SELECT ${token} || ':' || entry_id, entry_id, revision FROM ${grants} WHERE connection_id = ${connectionId} AND user_id = ${userId} AND write_token = ${token}`,
      sql`INSERT INTO ${audit} (event_ref, at, user_id, connection_id, type, outcome) SELECT ${createAuditEventRef()}, ${now}, ${userId}, ${connectionId}, 'revoked', 'ok' WHERE ${changed}`,
    ]);
    return results[0]!.length === 1;
  }
  async setPreference(
    userId: string,
    provider: "onepassword" | "bitwarden",
    input: { preferred: boolean; declined: boolean; usesProvider: boolean; now: string },
  ): Promise<void> {
    validate(input, ["preferred", "declined", "usesProvider", "now"], ["now"], ["now"]);
    timestamp(input.now);
    if (
      !["onepassword", "bitwarden"].includes(provider) ||
      !userId ||
      [input.preferred, input.declined, input.usesProvider].some(
        (value) => typeof value !== "boolean",
      )
    )
      throw new RepositoryError("INVALID_INPUT");
    await this.batch([
      sql`UPDATE ${preferences} SET preferred = 0 WHERE user_id = ${userId} AND ${input.preferred}`,
      sql`INSERT INTO ${preferences} (user_id, provider, preferred, declined, uses_provider, updated_at) VALUES (${userId}, ${provider}, ${Number(input.preferred)}, ${Number(input.declined)}, ${Number(input.usesProvider)}, ${input.now}) ON CONFLICT(user_id, provider) DO UPDATE SET preferred = excluded.preferred, declined = excluded.declined, uses_provider = excluded.uses_provider, updated_at = excluded.updated_at`,
    ]);
  }
  async getPreferences(userId: string): Promise<Array<typeof preferences.$inferSelect>> {
    return this.all(
      sql`SELECT ${projection(preferences)} FROM ${preferences} WHERE user_id = ${userId} ORDER BY provider`,
    );
  }
  async appendAudit(userId: string, input: AuditInput): Promise<void> {
    validate(
      input,
      ["eventRef", "at", "type", "outcome", "connectionId", "entryId", "errorCode"],
      ["eventRef", "at", "type", "outcome"],
    );
    timestamp(input.at);
    if (
      !["ok", "error"].includes(input.outcome) ||
      (input.errorCode !== undefined && !ERROR_CODES.includes(input.errorCode))
    )
      throw new RepositoryError("INVALID_INPUT");
    if (input.connectionId && !(await this.getConnection(userId, input.connectionId)))
      throw new RepositoryError("INVALID_INPUT");
    if (
      input.entryId &&
      !(
        await this.all(
          sql`SELECT ${grants.entryId} FROM ${grants} WHERE ${grants.entryId} = ${input.entryId} AND ${grants.userId} = ${userId}`,
        )
      ).length
    )
      throw new RepositoryError("INVALID_INPUT");
    await this.all(
      sql`INSERT INTO ${audit} (event_ref, at, user_id, connection_id, entry_id, type, outcome, error_code) VALUES (${input.eventRef}, ${input.at}, ${userId}, ${input.connectionId ?? null}, ${input.entryId ?? null}, ${input.type}, ${input.outcome}, ${input.errorCode ?? null})`,
    );
  }
  async listAudit(userId: string, limit = 50): Promise<Array<typeof audit.$inferSelect>> {
    positive(limit, 100);
    return this.all(
      sql`SELECT ${projection(audit)} FROM ${audit} WHERE user_id = ${userId} ORDER BY at DESC, event_id DESC LIMIT ${limit}`,
    );
  }
  async purgeRetained(
    now: string,
    batchSize = 50,
  ): Promise<{ audit: number; grants: number; connections: number }> {
    timestamp(now);
    positive(batchSize, 100);
    const date = Date.parse(now);
    const auditBefore = new Date(date - 90 * 86_400_000).toISOString();
    const grantsBefore = new Date(date - 30 * 86_400_000).toISOString();
    const connectionBefore = new Date(date - 86_400_000).toISOString();
    const stalePairing = sql`state = 'unconnected' AND updated_at < ${connectionBefore} AND NOT EXISTS (SELECT connection_id FROM ${keyMaterial} WHERE ${keyMaterial.connectionId} = ${connections.connectionId}) AND NOT EXISTS (SELECT connection_id FROM ${receiverSessions} WHERE ${receiverSessions.connectionId} = ${connections.connectionId})`;
    const results = await this.batch([
      sql`DELETE FROM ${audit} WHERE event_id IN (SELECT event_id FROM ${audit} WHERE at < ${auditBefore} ORDER BY at, event_id LIMIT ${batchSize}) RETURNING event_id`,
      sql`DELETE FROM ${grants} WHERE entry_id IN (SELECT entry_id FROM ${grants} WHERE requested_at < ${grantsBefore} AND state IN (${sql.join(
        terminal.map((state) => sql`${state}`),
        sql`, `,
      )}) ORDER BY requested_at, entry_id LIMIT ${batchSize}) RETURNING entry_id`,
      sql`INSERT OR IGNORE INTO ${revocations} (connection_id, user_id, revoked_at, reason) SELECT connection_id, user_id, ${now}, 'abandoned_pairing' FROM ${connections} WHERE ${stalePairing} ORDER BY updated_at, connection_id LIMIT ${batchSize}`,
      sql`DELETE FROM ${connections} WHERE connection_id IN (SELECT connection_id FROM ${connections} WHERE ((state IN ('revoked', 'disconnected') AND disconnect_requested_at < ${connectionBefore}) OR (${stalePairing} AND EXISTS (SELECT connection_id FROM ${revocations} WHERE ${revocations.connectionId} = ${connections.connectionId} AND ${revocations.userId} = ${connections.userId}))) AND NOT EXISTS (SELECT connection_id FROM ${keyMaterial} WHERE ${keyMaterial.connectionId} = ${connections.connectionId}) ORDER BY coalesce(disconnect_requested_at, updated_at), connection_id LIMIT ${batchSize}) RETURNING connection_id`,
    ]);
    return {
      audit: results[0]!.length,
      grants: results[1]!.length,
      connections: results[3]!.length,
    };
  }
}
