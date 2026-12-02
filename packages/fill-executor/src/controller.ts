import {
  type AuthorityPublicConfiguration,
  type BootstrapCapsuleBody,
  type CheckpointSubmission,
  createGrantId,
  createRequestId,
  deriveReceiverRequestId,
  ERROR_CODES,
  type ErrorCode,
  isCanonicalUuid,
  isValidPrefixedId,
  normalizeHttpsOrigin,
  redactLeakedTokens,
  type SignedBootstrapCapsule,
  type SignedCheckpointAck,
  type SignedLiveLease,
  validateRequestBitwardenLoginsInput,
  verifyMetadata,
} from "@salir/gbb-common";
import type {
  CredentialRepository,
  OwnerContext,
  ReceiverSessionInput,
  RepositoryOptions,
} from "@salir/gbb-common/repository";

import { localOnly } from "./private-ipc.ts";

export interface ReceiverBridgePort {
  command(command: unknown): Promise<Record<string, unknown>>;
}
export interface KeyAuthorityPort {
  readonly configuration: AuthorityPublicConfiguration;
  issueCapsule(reference: string): Promise<SignedBootstrapCapsule>;
  issueLease(reference: string): Promise<SignedLiveLease>;
  checkpoint(submission: CheckpointSubmission): Promise<SignedCheckpointAck>;
  status(user: string, connection: string): Promise<"active" | "revoked" | "unknown">;
  revoke(
    reference: string,
    generation: number,
  ): Promise<{ revoked: true; generation: number; cleanup_pending: boolean }>;
}
export interface ControllerOptions {
  profile: "local-sealed-v1";
  user_id: string;
  connection_id: string;
  enrollment_ref: string;
  artifact_sha256: string;
  authority: KeyAuthorityPort;
  bridge: ReceiverBridgePort;
  journal(options: RepositoryOptions): { repository: CredentialRepository; close(): void };
  now?: () => number;
}
type Reply = { ok: boolean; [key: string]: unknown };
type Tracked = {
  owner: OwnerContext;
  contextRef: string;
  origin: string;
  requestId: string;
  protocolRequestId: string;
  entryId: string;
  state: string;
  expiresAt?: string;
};
type StoredGrant = NonNullable<Awaited<ReturnType<CredentialRepository["getGrant"]>>>;
function grantMetadata(row: StoredGrant): Reply {
  return {
    ok: true,
    entry_id: row.entryId,
    request_id: row.requestId,
    state: row.state,
    revision: row.revision,
    ...(row.expiresAt ? { expires_at: row.expiresAt } : {}),
    ...(row.errorCode
      ? {
          error: {
            code: ERROR_CODES.includes(row.errorCode as ErrorCode)
              ? row.errorCode
              : "PROTOCOL_ERROR",
            ...(row.errorCode === "SUBMISSION_UNKNOWN" ? { next_action: "ask_user" } : {}),
          },
        }
      : {}),
  };
}
class Refused extends Error {
  constructor(readonly code: ErrorCode) {
    super(code);
  }
}
function refuse(code: ErrorCode = "INVALID_ARGUMENT"): never {
  throw new Refused(code);
}
function exact(value: unknown, fields: string[]): Record<string, unknown> {
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    Object.keys(value).length !== fields.length ||
    fields.some((key) => !Object.hasOwn(value, key))
  )
    refuse();
  return value as Record<string, unknown>;
}
const text = (value: unknown) => {
  if (typeof value !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(value)) refuse();
  return value;
};
const failure = (error: unknown): Reply => ({
  ok: false,
  error: { code: error instanceof Refused ? error.code : "FEATURE_UNAVAILABLE" },
});

/** Local production-shaped orchestration. This class has no credential/key unwrap or form-input API. */
export class OpaqueController {
  readonly #options: ControllerOptions;
  readonly #journal: { repository: CredentialRepository; close(): void };
  readonly #contexts = new Map<string, OwnerContext>();
  readonly #tracked = new Map<string, Tracked>();
  readonly #retryAuthorizations = new Map<string, number>();
  #evidence: ReceiverSessionInput | undefined;
  #capsule: BootstrapCapsuleBody | undefined;
  #pendingCheckpoint: CheckpointSubmission | undefined;
  #epoch = "";
  #connected = false;
  #fenced = false;
  #closed = false;
  #closing: Promise<void> | undefined;
  #renewing = false;
  #queued = 0;
  #queue = Promise.resolve();
  #timer: ReturnType<typeof setInterval> | undefined;
  constructor(options: ControllerOptions) {
    if (options.profile !== "local-sealed-v1") refuse("FEATURE_UNAVAILABLE");
    try {
      localOnly();
    } catch {
      refuse("FEATURE_UNAVAILABLE");
    }
    if (
      !options.user_id ||
      !isValidPrefixedId("connection", options.connection_id) ||
      !isCanonicalUuid(options.enrollment_ref) ||
      !/^[a-f0-9]{64}$/.test(options.artifact_sha256)
    )
      refuse();
    this.#options = { ...options };
    this.#journal = options.journal({
      relayProfile: "local",
      deniedRetries: {
        consume: async (owner, connection, origin) => {
          const key = JSON.stringify([owner.userId, connection, owner.conversationId, origin]);
          const expires = this.#retryAuthorizations.get(key);
          this.#retryAuthorizations.delete(key);
          return expires !== undefined && expires > this.#now();
        },
      },
      revocations: { status: (user, connection) => options.authority.status(user, connection) },
      receiverSessions: {
        authorize: async (user, connection, session) => {
          if (
            user !== options.user_id ||
            connection !== options.connection_id ||
            !this.#evidence ||
            this.#fenced ||
            this.#closed
          )
            return "unknown";
          if (
            Object.entries(this.#evidence).some(
              ([key, value]) =>
                key !== "now" && (session as unknown as Record<string, unknown>)[key] !== value,
            )
          )
            return "unknown";
          const status = await options.authority.status(user, connection);
          return this.#fenced || this.#closed ? "unknown" : status;
        },
      },
    });
  }
  get management() {
    return Object.freeze({
      authorizeRetry: (input: unknown) => {
        const value = exact(input, ["context_ref", "website"]);
        const owner = this.#owner(value.context_ref);
        if (typeof value.website !== "string") refuse();
        const origin = normalizeHttpsOrigin(value.website);
        if (!origin.ok) refuse(origin.code);
        for (const [key, expiry] of this.#retryAuthorizations)
          if (expiry <= this.#now()) this.#retryAuthorizations.delete(key);
        if (this.#closed || this.#fenced || this.#retryAuthorizations.size >= 64)
          refuse("NOT_CONNECTED");
        this.#retryAuthorizations.set(
          JSON.stringify([
            owner.userId,
            this.#options.connection_id,
            owner.conversationId,
            origin.origin,
          ]),
          this.#now() + 30000,
        );
        return { authorized: true };
      },
      resumeRequests: async () => ({
        resumed: await this.#journal.repository.resumeRequests(
          this.#options.user_id,
          this.#options.connection_id,
          this.#iso(),
        ),
      }),
      openContext: (input: unknown) => {
        const value = exact(input, ["conversation_id", "agent_id", "browser_id"]);
        if (this.#closed || this.#contexts.size >= 64) refuse("RATE_LIMITED");
        const reference = crypto.randomUUID();
        this.#contexts.set(
          reference,
          Object.freeze({
            userId: this.#options.user_id,
            conversationId: text(value.conversation_id),
            agentId: text(value.agent_id),
            browserId: text(value.browser_id),
          }),
        );
        return reference;
      },
    });
  }
  #now() {
    return (this.#options.now ?? Date.now)();
  }
  #iso() {
    return new Date(this.#now()).toISOString();
  }
  #health(): Reply {
    return {
      ok: true,
      profile: "local-sealed-v1",
      ready: this.#connected && !this.#fenced && !this.#closed,
      production: false,
      fresh_approval_verified: false,
      fill: false,
      discovery: false,
      presence_verified: false,
    };
  }
  async #serial(action: () => Promise<Reply>): Promise<Reply> {
    if (this.#closed) return failure(new Refused("NOT_CONNECTED"));
    if (this.#queued >= 16) return failure(new Refused("RATE_LIMITED"));
    this.#queued++;
    const task = this.#queue.then(action);
    this.#queue = task.then(
      () => {},
      () => {},
    );
    try {
      return await task;
    } catch (error) {
      return failure(error);
    } finally {
      this.#queued--;
    }
  }
  connect(): Promise<Reply> {
    return this.#serial(() => this.#connect());
  }
  async #connect(): Promise<Reply> {
    if (this.#connected && !this.#fenced) return this.#health();
    if (this.#fenced) refuse("NOT_CONNECTED");
    await this.#authority();
    const existing = await this.#journal.repository.getConnection(
      this.#options.user_id,
      this.#options.connection_id,
    );
    if (
      existing &&
      (existing.disconnectRequestedAt || ["revoked", "disconnected"].includes(existing.state))
    )
      refuse("CONNECTION_REVOKED");
    const capabilities = await this.#call({ operation: "getCapabilities" });
    if (
      capabilities.profile !== "local-sealed-v1" ||
      capabilities.artifact_sha256 !== this.#options.artifact_sha256 ||
      capabilities.production !== false
    )
      refuse("FEATURE_UNAVAILABLE");
    if (this.#pendingCheckpoint && this.#capsule) {
      if (capabilities.receiver_epoch !== this.#epoch) refuse("NOT_CONNECTED");
      const lease = await this.#options.authority.issueLease(this.#options.enrollment_ref);
      if (this.#fenced || this.#closed) refuse("NOT_CONNECTED");
      await this.#call({ operation: "renewLease", lease });
      await this.#commit(this.#pendingCheckpoint);
      this.#markConnected();
      return this.#health();
    }
    const capsule = await this.#options.authority.issueCapsule(this.#options.enrollment_ref);
    const body = capsule.body;
    if (
      !verifyMetadata(
        this.#options.authority.configuration.signing_public_key,
        body,
        capsule.signature,
      ) ||
      body.user_id !== this.#options.user_id ||
      body.connection_id !== this.#options.connection_id ||
      body.enrollment_ref !== this.#options.enrollment_ref ||
      body.receiver_epoch !== capabilities.receiver_epoch ||
      body.expires_at <= this.#now()
    )
      refuse("FEATURE_UNAVAILABLE");
    this.#capsule = { ...body };
    this.#epoch = body.receiver_epoch;
    const lease = await this.#options.authority.issueLease(this.#options.enrollment_ref);
    if (this.#fenced || this.#closed) refuse("NOT_CONNECTED");
    const bootstrap = await this.#call({ operation: "beginBootstrap", capsule, lease });
    await this.#commit(bootstrap.checkpoint as CheckpointSubmission);
    this.#markConnected();
    return this.#health();
  }
  #markConnected() {
    if (this.#fenced || this.#closed) refuse("NOT_CONNECTED");
    this.#connected = true;
    this.#timer = setInterval(() => {
      void this.#renew();
      if ([...this.#tracked.values()].some((entry) => entry.state === "pending"))
        void this.#serial(async () => {
          await this.#pollAll();
          return { ok: true };
        });
    }, 2000);
  }
  async #authority() {
    const status = await this.#options.authority.status(
      this.#options.user_id,
      this.#options.connection_id,
    );
    if (status !== "active")
      refuse(status === "revoked" ? "CONNECTION_REVOKED" : "FEATURE_UNAVAILABLE");
  }
  async #live() {
    if (!this.#connected || this.#fenced || this.#closed) refuse("NOT_CONNECTED");
    await this.#authority();
    if (this.#fenced || this.#closed) refuse("NOT_CONNECTED");
  }
  async #call(command: unknown): Promise<Record<string, unknown>> {
    const reply = await this.#options.bridge.command(command);
    if (reply.ok !== true) {
      const code = (reply.error as { code?: unknown } | undefined)?.code;
      refuse(
        typeof code === "string" && ERROR_CODES.includes(code as ErrorCode)
          ? (code as ErrorCode)
          : "FEATURE_UNAVAILABLE",
      );
    }
    return reply;
  }
  async #commit(submission: CheckpointSubmission) {
    const capsule = this.#capsule;
    if (
      !capsule ||
      submission.enrollment_ref !== capsule.enrollment_ref ||
      submission.receiver_epoch !== this.#epoch ||
      submission.generation !== capsule.generation
    )
      refuse("PROTOCOL_ERROR");
    this.#pendingCheckpoint = submission;
    const ack = await this.#options.authority.checkpoint(submission);
    if (
      !verifyMetadata(
        this.#options.authority.configuration.signing_public_key,
        ack.body,
        ack.signature,
      ) ||
      ack.body.enrollment_ref !== capsule.enrollment_ref ||
      ack.body.receiver_epoch !== this.#epoch ||
      ack.body.generation !== capsule.generation ||
      ack.body.state_seq !== submission.state_seq ||
      ack.body.nonce !== submission.nonce ||
      ack.body.expires_at <= this.#now()
    )
      refuse("PROTOCOL_ERROR");
    const ready = await this.#call({ operation: "ackCheckpoint", ack });
    if (
      ready.ready !== true ||
      ready.receiver_epoch !== this.#epoch ||
      typeof ready.receiver_fingerprint !== "string" ||
      typeof ready.relay_session !== "string"
    )
      refuse("NOT_CONNECTED");
    this.#evidence = {
      receiverEpoch: this.#epoch,
      enrollmentRef: capsule.enrollment_ref,
      authorityId: this.#options.authority.configuration.authority_id,
      authorityGeneration: capsule.generation,
      artifactSha256: this.#options.artifact_sha256,
      receiverFingerprint: ready.receiver_fingerprint,
      peerFingerprint: capsule.peer_fingerprint,
      relaySession: ready.relay_session,
      checkpointSeq: ack.body.state_seq,
      checkpointDigest: ack.body.state_digest,
      now: this.#iso(),
    };
    const repository = this.#journal.repository;
    let connection = await repository.getConnection(
      this.#options.user_id,
      this.#options.connection_id,
    );
    if (!connection) {
      await repository.createConnection(this.#options.user_id, {
        connectionId: this.#options.connection_id,
        label: "Local receiver",
        relayUrl: capsule.relay_url,
        now: this.#iso(),
      });
      connection = await repository.getConnection(
        this.#options.user_id,
        this.#options.connection_id,
      );
    }
    if (
      !connection ||
      connection.relayUrl !== capsule.relay_url ||
      !(await repository.activateReceiverSession(
        this.#options.user_id,
        this.#options.connection_id,
        connection.stateVersion,
        this.#evidence,
      ))
    )
      refuse("CONNECTION_REVOKED");
    this.#pendingCheckpoint = undefined;
  }
  async #checkpoint() {
    if (this.#pendingCheckpoint) await this.#commit(this.#pendingCheckpoint);
    const state = await this.#call({ operation: "getCapabilities" });
    if (state.receiver_epoch !== this.#epoch) refuse("GRANT_GONE");
    if (Number(state.checkpoint_seq) > Number(state.checkpoint_acked_seq)) {
      const exported = await this.#call({ operation: "exportCheckpoint" });
      await this.#commit(exported.checkpoint as CheckpointSubmission);
    }
  }
  async #renew() {
    if (this.#renewing || this.#fenced || this.#closed || !this.#connected) return;
    this.#renewing = true;
    try {
      const lease = await this.#options.authority.issueLease(this.#options.enrollment_ref);
      if (this.#fenced || this.#closed) return;
      await this.#call({ operation: "renewLease", lease });
    } catch {
      this.#fenced = true;
      clearInterval(this.#timer);
      void this.#revokeReceiver();
    } finally {
      this.#renewing = false;
    }
  }
  #owner(reference: unknown): OwnerContext {
    if (typeof reference !== "string") refuse("GRANT_GONE");
    const owner = this.#contexts.get(reference);
    if (!owner) refuse("GRANT_GONE");
    return owner;
  }
  #context(owner: OwnerContext) {
    return {
      user_id: owner.userId,
      connection_id: this.#options.connection_id,
      conversation_id: owner.conversationId,
      agent_id: owner.agentId,
      browser_id: owner.browserId,
      receiver_epoch: this.#epoch,
    };
  }
  async dispatch(raw: unknown): Promise<Reply> {
    return this.#serial(async () => {
      const json = JSON.stringify(raw);
      if (!json || new TextEncoder().encode(json).length > 8192 || redactLeakedTokens(json).matched)
        refuse();
      if (!raw || typeof raw !== "object" || Array.isArray(raw)) refuse();
      const operation = (raw as Record<string, unknown>).operation;
      if (operation === "health") {
        exact(raw, ["operation"]);
        return this.#health();
      }
      if (operation === "connect") {
        exact(raw, ["operation"]);
        return this.#connect();
      }
      if (operation === "request") {
        const value = exact(raw, ["operation", "context_ref", "input"]);
        const owner = this.#owner(value.context_ref);
        await this.#live();
        const parsed = validateRequestBitwardenLoginsInput(value.input);
        if (!parsed.ok) refuse(parsed.code);
        if (
          parsed.value.connection_id &&
          parsed.value.connection_id !== this.#options.connection_id
        )
          refuse("NOT_CONNECTED");
        const request_id = createRequestId(this.#now());
        const grants = [];
        for (const login of parsed.value.logins) {
          const normalized = normalizeHttpsOrigin(login.website);
          if (!normalized.ok) refuse(normalized.code);
          const pending = [...this.#tracked.values()].find(
            (item) =>
              item.contextRef === value.context_ref &&
              item.origin === normalized.origin &&
              item.state === "pending",
          );
          if (pending) {
            grants.push({
              entry_id: pending.entryId,
              website: normalized.origin,
              state: "pending",
            });
            continue;
          }
          const entry_id = createGrantId(this.#now());
          if (login.item_ref || login.keywords || login.repick) {
            grants.push({
              entry_id,
              website: normalized.origin,
              state: "error",
              error: { code: "FEATURE_UNAVAILABLE" },
            });
            continue;
          }
          const host_intent_id = crypto.randomUUID();
          const protocol_request_id = deriveReceiverRequestId(this.#context(owner), host_intent_id);
          const reserved = await this.#journal.repository.createGrant(owner, {
            entryId: entry_id,
            requestId: request_id,
            connectionId: this.#options.connection_id,
            websiteOrigin: normalized.origin,
            reason: login.reason,
            protoRequestId: protocol_request_id,
            now: this.#iso(),
          });
          if (!reserved) {
            grants.push({
              entry_id,
              website: normalized.origin,
              state: "error",
              error: {
                code:
                  (await this.#journal.repository.requestAdmission(
                    owner,
                    this.#options.connection_id,
                    normalized.origin,
                    this.#iso(),
                  )) ?? "RATE_LIMITED",
              },
            });
            continue;
          }
          const tracked: Tracked = {
            owner,
            contextRef: String(value.context_ref),
            origin: normalized.origin,
            requestId: request_id,
            protocolRequestId: protocol_request_id,
            entryId: entry_id,
            state: "pending",
          };
          this.#tracked.set(entry_id, tracked);
          try {
            if (this.#fenced) refuse("NOT_CONNECTED");
            await this.#call({
              operation: "beginRequest",
              context: this.#context(owner),
              website: normalized.origin,
              entry_id,
              host_intent_id,
            });
            grants.push({ entry_id, website: normalized.origin, state: "pending" });
          } catch (error) {
            await this.#journal.repository.transitionGrant(owner, entry_id, 1, {
              state: "error",
              errorCode: error instanceof Refused ? error.code : "FEATURE_UNAVAILABLE",
              now: this.#iso(),
            });
            tracked.state = "error";
            grants.push({
              entry_id,
              website: normalized.origin,
              state: "error",
              error: { code: error instanceof Refused ? error.code : "FEATURE_UNAVAILABLE" },
            });
          }
        }
        if (!grants.some((entry) => entry.state === "pending"))
          return { ok: false, error: grants[0]?.error ?? { code: "INVALID_ARGUMENT" } };
        return {
          ok: true,
          request_id,
          status: "pending_approval",
          approval_timeout_s: 180,
          grants,
        };
      }
      if (operation === "status") {
        const value = exact(raw, ["operation", "context_ref", "entry_id"]);
        const owner = this.#owner(value.context_ref);
        if (typeof value.entry_id !== "string" || !isValidPrefixedId("grant", value.entry_id))
          refuse();
        const row = await this.#journal.repository.getGrant(owner, value.entry_id);
        if (!row) refuse("GRANT_GONE");
        if (row.errorCode === "SUBMISSION_UNKNOWN")
          return {
            ok: true,
            entry_id: value.entry_id,
            state: "consumed",
            error: { code: "SUBMISSION_UNKNOWN", next_action: "ask_user" },
          };
        const tracked = this.#tracked.get(value.entry_id);
        if (!tracked || tracked.contextRef !== value.context_ref) refuse("GRANT_GONE");
        if (tracked.state === "pending") await this.#poll(tracked);
        return this.#snapshot(tracked);
      }
      if (operation === "events") {
        const value = exact(raw, ["operation", "context_ref"]);
        const owner = this.#owner(value.context_ref);
        await this.#pollAll();
        const pending = await this.#journal.repository.pendingNotifications(owner);
        const events = [];
        for (const event of pending) {
          const tracked = this.#tracked.get(event.entryId);
          if (tracked && tracked.contextRef !== value.context_ref) continue;
          try {
            const snapshot = tracked
              ? await this.#snapshot(tracked)
              : await this.#recoverNotification(owner, event.entryId);
            if (snapshot) events.push({ event_id: event.eventId, ...snapshot });
          } catch {
            // Withhold unsafe live state without stranding another terminal receipt; nothing is acknowledged.
          }
        }
        return { ok: true, events };
      }
      if (operation === "ackEvent") {
        const value = exact(raw, ["operation", "context_ref", "event_id"]);
        const owner = this.#owner(value.context_ref);
        if (typeof value.event_id !== "string" || value.event_id.length > 200) refuse();
        return {
          ok: true,
          acknowledged: await this.#journal.repository.acknowledgeNotification(
            owner,
            value.event_id,
            this.#iso(),
          ),
        };
      }
      if (operation === "cancel") {
        const value = exact(raw, ["operation", "context_ref"]);
        const owner = this.#owner(value.context_ref);
        this.#contexts.delete(String(value.context_ref));
        let cleanup_pending = false;
        try {
          for (const tracked of this.#tracked.values())
            if (tracked.contextRef === value.context_ref) {
              tracked.state = "cancelled";
              const row = await this.#journal.repository.getGrant(owner, tracked.entryId);
              if (row && ["pending", "granted"].includes(row.state)) {
                const uncertain =
                  row.submissionIntentAt !== null &&
                  (!row.submissionOutcome || row.submissionOutcome === "pending");
                const changed = await this.#journal.repository.transitionGrant(
                  owner,
                  tracked.entryId,
                  row.revision,
                  {
                    state: uncertain
                      ? "consumed"
                      : row.state === "pending"
                        ? "cancelled"
                        : "revoked",
                    errorCode: uncertain ? "SUBMISSION_UNKNOWN" : "GRANT_GONE",
                    now: this.#iso(),
                  },
                );
                if (!changed) refuse("GRANT_GONE");
              }
            }
          await this.#call({ operation: "cancelSubcontext", context: this.#context(owner) });
        } catch {
          cleanup_pending = true;
          this.#fenced = true;
          clearInterval(this.#timer);
          void this.#revokeReceiver();
        }
        return { ok: true, cancelled: true, cleanup_pending };
      }

      if (operation === "fill") {
        const value = exact(raw, ["operation", "context_ref", "entry_id"]);
        const owner = this.#owner(value.context_ref);
        const row =
          typeof value.entry_id === "string"
            ? await this.#journal.repository.getGrant(owner, value.entry_id)
            : null;
        if (!row) refuse("GRANT_GONE");
        if (row.errorCode === "SUBMISSION_UNKNOWN")
          return { ok: false, error: { code: "SUBMISSION_UNKNOWN", next_action: "ask_user" } };
        refuse("FEATURE_UNAVAILABLE");
      }
      if (operation === "disconnect") {
        exact(raw, ["operation"]);
        this.#fenced = true;
        const row = await this.#journal.repository.getConnection(
          this.#options.user_id,
          this.#options.connection_id,
        );
        if (row)
          await this.#journal.repository.revokeConnection(
            this.#options.user_id,
            this.#options.connection_id,
            row.stateVersion,
            "user_disconnect",
            this.#iso(),
          );
        // Metadata revocation commits first; unavailable remote work cannot roll it back.
        await this.#revokeReceiver();
        let cleanup_pending = true;
        if (this.#capsule) {
          try {
            const result = await this.#options.authority.revoke(
              this.#options.enrollment_ref,
              this.#capsule.generation,
            );
            cleanup_pending = result.cleanup_pending;
          } catch {
            /* Independent lease expiry still fences the receiver; cleanup remains pending. */
          }
        }
        return { ok: true, revoked: true, cleanup_pending };
      }
      refuse();
    });
  }
  async #pollAll() {
    for (const tracked of this.#tracked.values())
      if (tracked.state === "pending") {
        try {
          await this.#poll(tracked);
        } catch {
          // Failed live reconciliation cannot authorize work or strand another context's terminal outbox.
        }
      }
  }
  async #poll(tracked: Tracked) {
    await this.#live();
    await this.#checkpoint();
    const result = await this.#call({
      operation: "getRequestStatus",
      context: this.#context(tracked.owner),
      entry_id: tracked.entryId,
    });
    const state = result.state;
    if (state === "pending") return;
    if (
      ![
        "granted",
        "denied",
        "timed_out",
        "expired",
        "cancelled",
        "error",
        "not_found",
        "ambiguous",
      ].includes(String(state))
    )
      refuse("PROTOCOL_ERROR");
    const row = await this.#journal.repository.getGrant(tracked.owner, tracked.entryId);
    if (!row) return;
    const mapped =
      state === "granted"
        ? "granted"
        : state === "denied"
          ? "denied"
          : state === "timed_out"
            ? "timed_out"
            : state === "cancelled"
              ? "cancelled"
              : state === "not_found"
                ? "not_found"
                : state === "ambiguous"
                  ? "ambiguous"
                  : "error";
    const errorCode: ErrorCode | undefined =
      state === "denied"
        ? "APPROVAL_DENIED"
        : state === "timed_out"
          ? "APPROVAL_TIMEOUT"
          : state === "granted"
            ? undefined
            : state === "not_found"
              ? "CREDENTIAL_NOT_FOUND"
              : state === "ambiguous"
                ? "CREDENTIAL_AMBIGUOUS"
                : state === "error" &&
                    result.error &&
                    typeof result.error === "object" &&
                    ["USER_CLIENT_LOCKED", "PROTOCOL_ERROR"].includes(
                      String((result.error as Record<string, unknown>).code),
                    )
                  ? (result.error as { code: ErrorCode }).code
                  : "GRANT_GONE";
    if (
      await this.#journal.repository.transitionGrant(tracked.owner, tracked.entryId, row.revision, {
        state: mapped,
        ...(mapped === "granted" ? { expiresAt: String(result.expires_at) } : {}),
        ...(errorCode ? { errorCode } : {}),
        now: this.#iso(),
      })
    ) {
      tracked.state = String(state);
      if (typeof result.expires_at === "string") tracked.expiresAt = result.expires_at;
    }
  }
  async #snapshot(tracked: Tracked): Promise<Reply> {
    let row = await this.#journal.repository.getGrant(tracked.owner, tracked.entryId);
    if (!row) refuse("GRANT_GONE");
    if (row.state === "granted") {
      if (tracked.expiresAt && Date.parse(tracked.expiresAt) <= this.#now())
        return this.#expireSnapshot(tracked, row);
      else {
        await this.#live();
        const cap = await this.#call({ operation: "getCapabilities" });
        if (cap.receiver_epoch !== this.#epoch || cap.ready !== true) {
          await this.#journal.repository.transitionGrant(
            tracked.owner,
            tracked.entryId,
            row.revision,
            { state: "revoked", errorCode: "GRANT_GONE", now: this.#iso() },
          );
        }
      }
      row = (await this.#journal.repository.getGrant(tracked.owner, tracked.entryId))!;
    }
    if (row.state === "granted") {
      if (this.#fenced || this.#closed) refuse("NOT_CONNECTED");
      if (
        tracked.state !== "granted" ||
        !tracked.expiresAt ||
        row.expiresAt !== tracked.expiresAt ||
        row.entryId !== tracked.entryId ||
        row.requestId !== tracked.requestId ||
        row.protoRequestId !== tracked.protocolRequestId ||
        row.connectionId !== this.#options.connection_id ||
        row.websiteOrigin !== tracked.origin
      ) {
        const fenced = await this.#recoverNotification(tracked.owner, tracked.entryId);
        if (!fenced) refuse("GRANT_GONE");
        tracked.state = String(fenced.state);
        return { ...fenced, entry_id: tracked.entryId, request_id: tracked.requestId };
      }
      if (Date.parse(tracked.expiresAt) <= this.#now()) return this.#expireSnapshot(tracked, row);
    }
    return grantMetadata(row);
  }
  async #expireSnapshot(tracked: Tracked, row: StoredGrant): Promise<Reply> {
    const uncertain =
      row.submissionIntentAt !== null &&
      (!row.submissionOutcome || row.submissionOutcome === "pending");
    await this.#journal.repository.transitionGrant(tracked.owner, tracked.entryId, row.revision, {
      state: uncertain ? "consumed" : "expired",
      errorCode: uncertain ? "SUBMISSION_UNKNOWN" : "GRANT_EXPIRED",
      now: this.#iso(),
    });
    const terminal = await this.#journal.repository.getGrant(tracked.owner, tracked.entryId);
    if (!terminal || ["pending", "pending_creation", "granted"].includes(terminal.state))
      refuse("GRANT_EXPIRED");
    tracked.state = terminal.state;
    return {
      ...grantMetadata(terminal),
      entry_id: tracked.entryId,
      request_id: tracked.requestId,
      expires_at: tracked.expiresAt,
    };
  }
  async #recoverNotification(owner: OwnerContext, entryId: string): Promise<Reply | null> {
    let row = await this.#journal.repository.getGrant(owner, entryId);
    if (!row) return null;
    if (["pending", "pending_creation", "granted"].includes(row.state)) {
      const uncertain =
        row.submissionIntentAt !== null &&
        (!row.submissionOutcome || row.submissionOutcome === "pending");
      await this.#journal.repository.transitionGrant(owner, entryId, row.revision, {
        state: uncertain ? "consumed" : row.state === "granted" ? "revoked" : "error",
        errorCode: uncertain ? "SUBMISSION_UNKNOWN" : "GRANT_GONE",
        now: this.#iso(),
      });
      row = await this.#journal.repository.getGrant(owner, entryId);
      if (!row || ["pending", "pending_creation", "granted"].includes(row.state)) return null;
    }
    return grantMetadata(row);
  }

  async #revokeReceiver() {
    if (this.#epoch)
      try {
        await this.#call({
          operation: "revokeSession",
          user_id: this.#options.user_id,
          connection_id: this.#options.connection_id,
          receiver_epoch: this.#epoch,
        });
      } catch {
        /* Lease independently fences an unreachable receiver by its original deadline. */
      }
  }
  async close() {
    if (this.#closing) return this.#closing;
    this.#closed = true;
    this.#fenced = true;
    this.#retryAuthorizations.clear();
    clearInterval(this.#timer);
    this.#closing = (async () => {
      await this.#queue;
      clearInterval(this.#timer);
      await this.#revokeReceiver();
      this.#contexts.clear();
      this.#tracked.clear();
      this.#journal.close();
    })();
    return this.#closing;
  }
}
