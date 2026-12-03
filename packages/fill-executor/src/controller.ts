import {
  type AuthorityPublicConfiguration,
  type BootstrapCapsuleBody,
  type CheckpointSubmission,
  createGrantId,
  createRequestId,
  deriveReceiverRequestId,
  ERROR_CODES,
  type ErrorCode,
  type FillBinding,
  fillIntentDigest,
  type FillWitnessStatus,
  isCanonicalUuid,
  isValidPrefixedId,
  normalizeHttpsOrigin,
  parseFillBinding,
  parseFillPermit,
  parseFillReceipt,
  parsePreparedFill,
  publicFillResult,
  redactLeakedTokens,
  type SignedBootstrapCapsule,
  type SignedCheckpointAck,
  type SignedFillPermit,
  type SignedFillReceipt,
  type SignedLiveLease,
  type SignedPreparedFill,
  validateFillCredentialInput,
  validateRequestBitwardenLoginsInput,
  verifyMetadata,
} from "@salir/gbb-common";
import type {
  DiscoveryAuthorizationResult,
  SignedDiscoveryAuthorizationRequest,
} from "@salir/gbb-common/browser";
import {
  managedScopeDigest,
  parseDiscoveryAuthorizationEnvelope,
  parseDiscoveryAuthorizationRequestEnvelope,
  parseDiscoveryOutput,
  validateSearchBitwardenItemsInput,
} from "@salir/gbb-common/browser";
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
  reserveFill(reference: string, prepared: SignedPreparedFill): Promise<SignedFillPermit>;
  finishFill(reference: string, receipt: SignedFillReceipt): Promise<{ recorded: true }>;
  fillWitness(user: string, connection: string, entry: string): Promise<FillWitnessStatus>;
  discoveryRevision?(user: string, connection: string): Promise<{ revision: number }>;
  authorizeDiscovery?(
    reference: string,
    request: SignedDiscoveryAuthorizationRequest,
  ): Promise<DiscoveryAuthorizationResult>;
  status(user: string, connection: string): Promise<"active" | "revoked" | "unknown">;
  revoke(
    reference: string,
    generation: number,
  ): Promise<{ revoked: true; generation: number; cleanup_pending: boolean }>;
}
interface ControllerTiming {
  monotonic(): number;
  delay(milliseconds: number): Promise<void>;
  repeat(callback: () => Promise<void>, milliseconds: number): () => void;
}
const runtimeTiming: ControllerTiming = {
  monotonic: () => performance.now(),
  delay: (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds)),
  repeat(callback, milliseconds) {
    const timer = setInterval(() => {
      void callback();
    }, milliseconds);
    return () => clearInterval(timer);
  },
};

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
  timing?: Partial<ControllerTiming>;
}
type Reply = { ok: boolean; [key: string]: unknown };
type Tracked = {
  managed?: boolean;
  itemRef?: string;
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
  error: {
    code: error instanceof Refused ? error.code : "FEATURE_UNAVAILABLE",
    ...(error instanceof Refused && error.code === "SUBMISSION_UNKNOWN"
      ? { next_action: "ask_user" }
      : {}),
  },
});

/** Local production-shaped opaque orchestration. This class has no credential/key unwrap or raw typing API. */
export class OpaqueController {
  readonly #options: ControllerOptions;
  readonly #timing: ControllerTiming;
  readonly #journal: { repository: CredentialRepository; close(): void };
  readonly #contexts = new Map<string, OwnerContext>();
  readonly #tracked = new Map<string, Tracked>();
  readonly #retryAuthorizations = new Map<string, number>();
  readonly #fillBrowsers = new Set<string>();
  readonly #fillTasks = new Set<Promise<Reply>>();
  #evidence: ReceiverSessionInput | undefined;
  #capsule: BootstrapCapsuleBody | undefined;
  #pendingCheckpoint: CheckpointSubmission | undefined;
  #epoch = "";
  #connected = false;
  #fillAvailable = false;
  #discoveryAvailable = false;
  #fenced = false;
  #closed = false;
  #closing: Promise<void> | undefined;
  #renewing = false;
  #queued = 0;
  #queue = Promise.resolve();
  #cancelRenewal: (() => void) | undefined;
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
    this.#timing = {
      monotonic: options.timing?.monotonic ?? runtimeTiming.monotonic,
      delay: options.timing?.delay ?? runtimeTiming.delay,
      repeat: options.timing?.repeat ?? runtimeTiming.repeat,
    };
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
      fill: this.#fillAvailable && this.#connected && !this.#fenced && !this.#closed,
      discovery: this.#discoveryAvailable && this.#connected && !this.#fenced && !this.#closed,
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
    this.#fillAvailable = capabilities.fill === true;
    this.#discoveryAvailable = capabilities.discovery === true;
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
    this.#cancelRenewal = this.#timing.repeat(async () => {
      const tasks: Promise<unknown>[] = [this.#renew()];
      if ([...this.#tracked.values()].some((entry) => entry.state === "pending"))
        tasks.push(
          this.#serial(async () => {
            await this.#pollAll();
            return { ok: true };
          }),
        );
      await Promise.all(tasks);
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
    this.#discoveryAvailable = state.discovery === true;
    if (state.receiver_epoch !== this.#epoch) refuse("GRANT_GONE");
    if (Number(state.checkpoint_seq) > Number(state.checkpoint_acked_seq)) {
      const exported = await this.#call({ operation: "exportCheckpoint" });
      await this.#commit(exported.checkpoint as CheckpointSubmission);
    }
  }
  async #discoveryRevision() {
    if (!this.#options.authority.discoveryRevision || !this.#options.authority.authorizeDiscovery)
      refuse("FEATURE_UNAVAILABLE");
    const result = await this.#options.authority.discoveryRevision(
      this.#options.user_id,
      this.#options.connection_id,
    );
    if (
      this.#fenced ||
      this.#closed ||
      !Number.isSafeInteger(result.revision) ||
      result.revision < 1
    )
      refuse("FEATURE_UNAVAILABLE");
    return result.revision;
  }
  async #discoveryStep(
    owner: OwnerContext,
    operation_id: string,
  ): Promise<{
    state: Record<string, unknown>;
    progressed: boolean;
    authorizationExpiresAt?: number;
    operationExpiresAt?: number;
  }> {
    const context = this.#context(owner);
    const state = await this.#call({ operation: "pollDiscovery", context, operation_id });
    if (!state.check || state.state !== "pending") return { state, progressed: false };
    const request = parseDiscoveryAuthorizationRequestEnvelope(state.check),
      body = request.body;
    if (
      body.authority_id !== this.#options.authority.configuration.authority_id ||
      body.enrollment_ref !== this.#options.enrollment_ref ||
      body.user_id !== owner.userId ||
      body.connection_id !== this.#options.connection_id ||
      body.receiver_epoch !== this.#epoch ||
      body.generation !== this.#capsule?.generation ||
      body.operation_id !== operation_id ||
      body.scope_digest !== managedScopeDigest(context)
    )
      refuse("PROTOCOL_ERROR");
    await this.#checkpoint();
    let authorization: DiscoveryAuthorizationResult;
    try {
      if (!this.#options.authority.authorizeDiscovery) refuse("FEATURE_UNAVAILABLE");
      authorization = await this.#options.authority.authorizeDiscovery(
        this.#options.enrollment_ref,
        request,
      );
    } catch {
      authorization = { denied: "FEATURE_UNAVAILABLE" };
    }
    if (this.#fenced || this.#closed) refuse("NOT_CONNECTED");
    await this.#call({
      operation: "answerDiscoveryAuthorization",
      context,
      operation_id,
      authorization,
    });
    const expiry =
      "body" in authorization
        ? parseDiscoveryAuthorizationEnvelope(authorization).body.expires_at
        : undefined;
    return {
      state: { ok: true, state: "pending" },
      progressed: true,
      ...(expiry === undefined
        ? {}
        : { authorizationExpiresAt: expiry, operationExpiresAt: body.operation_expires_at }),
    };
  }
  async #advanceManaged(owner: OwnerContext, operation_id: string) {
    for (let count = 0; count < 24; count++) {
      const current = await this.#discoveryStep(owner, operation_id);
      if (!current.progressed) return current.state;
      await this.#timing.delay(1);
    }
    refuse("PROTOCOL_ERROR");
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
      this.#cancelRenewal?.();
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
    if (
      raw &&
      typeof raw === "object" &&
      !Array.isArray(raw) &&
      (raw as Record<string, unknown>).operation === "fill"
    ) {
      const task = this.#fill(raw).catch(failure);
      this.#fillTasks.add(task);
      try {
        return await task;
      } finally {
        this.#fillTasks.delete(task);
      }
    }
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
      if (operation === "search") {
        const value = exact(raw, ["operation", "context_ref", "input"]),
          owner = this.#owner(value.context_ref);
        const input = validateSearchBitwardenItemsInput(value.input);
        if (!input.ok) refuse(input.code);
        if (input.value.connection_id && input.value.connection_id !== this.#options.connection_id)
          refuse("NOT_CONNECTED");
        await this.#live();
        const revision = await this.#discoveryRevision(),
          host_intent_id = crypto.randomUUID();
        const operation_id = deriveReceiverRequestId(this.#context(owner), host_intent_id);
        const searchBudgetMs = 5000,
          pollIntervalMs = 5;
        const deadline = this.#now() + searchBudgetMs;
        const monotonicDeadline = this.#timing.monotonic() + searchBudgetMs;
        const maximumPolls = Math.ceil(searchBudgetMs / pollIntervalMs) + 1;
        let publicationExpiresAt: number | undefined;
        const started = await this.#call({
          operation: "startDiscovery",
          context: this.#context(owner),
          input: input.value,
          host_intent_id,
          policy_revision: revision,
        });
        if (started.operation_id !== operation_id) refuse("PROTOCOL_ERROR");
        for (
          let count = 0;
          count < maximumPolls &&
          this.#now() < deadline &&
          this.#timing.monotonic() < monotonicDeadline;
          count++
        ) {
          const current = await this.#discoveryStep(owner, operation_id);
          if (
            current.authorizationExpiresAt !== undefined &&
            current.operationExpiresAt !== undefined
          )
            publicationExpiresAt = Math.min(
              deadline,
              current.authorizationExpiresAt,
              current.operationExpiresAt,
            );
          if (current.state.state === "complete") {
            await this.#live();
            if (this.#owner(value.context_ref) !== owner) refuse("GRANT_GONE");
            if (
              publicationExpiresAt === undefined ||
              this.#now() >= publicationExpiresAt ||
              this.#timing.monotonic() >= monotonicDeadline
            )
              refuse("FEATURE_UNAVAILABLE");
            return { ...parseDiscoveryOutput(current.state.result) };
          }
          if (current.state.state === "error") {
            const code = current.state.code;
            refuse(
              typeof code === "string" && ERROR_CODES.includes(code as ErrorCode)
                ? (code as ErrorCode)
                : "FEATURE_UNAVAILABLE",
            );
          }
          await this.#timing.delay(pollIntervalMs);
        }
        refuse("USER_CLIENT_OFFLINE");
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
          if (login.keywords || login.repick) {
            grants.push({
              entry_id: createGrantId(this.#now()),
              website: normalized.origin,
              state: "error",
              error: { code: "FEATURE_UNAVAILABLE" },
            });
            continue;
          }
          const pending = [...this.#tracked.values()].find(
            (item) =>
              item.contextRef === value.context_ref &&
              item.origin === normalized.origin &&
              item.itemRef === login.item_ref &&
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
          const host_intent_id = crypto.randomUUID();
          const protocol_request_id = deriveReceiverRequestId(this.#context(owner), host_intent_id);
          const reserved = await this.#journal.repository.createGrant(owner, {
            entryId: entry_id,
            requestId: request_id,
            connectionId: this.#options.connection_id,
            websiteOrigin: normalized.origin,
            queryKind: login.item_ref ? "item_ref" : "domain",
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
            ...(login.item_ref ? { managed: true, itemRef: login.item_ref } : {}),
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
              operation: login.item_ref ? "beginManagedRequest" : "beginRequest",
              context: this.#context(owner),
              website: normalized.origin,
              entry_id,
              host_intent_id,
              ...(login.item_ref
                ? { item_ref: login.item_ref, policy_revision: await this.#discoveryRevision() }
                : {}),
            });
            if (login.item_ref) {
              const managed = await this.#advanceManaged(owner, protocol_request_id);
              if (managed.state === "error") {
                const code = managed.code;
                refuse(
                  typeof code === "string" && ERROR_CODES.includes(code as ErrorCode)
                    ? (code as ErrorCode)
                    : "FEATURE_UNAVAILABLE",
                );
              }
            }
            grants.push({ entry_id, website: normalized.origin, state: "pending" });
          } catch (error) {
            const code = error instanceof Refused ? error.code : "FEATURE_UNAVAILABLE";
            const terminal =
              login.item_ref && code === "APPROVAL_DENIED"
                ? "denied"
                : login.item_ref && code === "APPROVAL_TIMEOUT"
                  ? "timed_out"
                  : login.item_ref && code === "CREDENTIAL_NOT_FOUND"
                    ? "not_found"
                    : "error";
            await this.#journal.repository.transitionGrant(owner, entry_id, 1, {
              state: terminal,
              errorCode: code,
              now: this.#iso(),
            });
            tracked.state = terminal;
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
        if (!tracked || tracked.contextRef !== value.context_ref) {
          const recovered = await this.#recoverNotification(owner, value.entry_id);
          if ((recovered?.error as { code?: string } | undefined)?.code === "SUBMISSION_UNKNOWN")
            return recovered!;
          refuse("GRANT_GONE");
        }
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
          this.#cancelRenewal?.();
          void this.#revokeReceiver();
        }
        return { ok: true, cancelled: true, cleanup_pending };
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
  async #fill(raw: unknown): Promise<Reply> {
    const encoded = JSON.stringify(raw);
    if (
      !encoded ||
      new TextEncoder().encode(encoded).length > 8192 ||
      redactLeakedTokens(encoded).matched
    )
      refuse();
    const value = exact(raw, ["operation", "context_ref", "input"]);
    const owner = this.#owner(value.context_ref),
      contextRef = String(value.context_ref);
    const parsed = validateFillCredentialInput(value.input);
    if (!parsed.ok) refuse(parsed.code);
    const input = parsed.value;
    let row = await this.#journal.repository.getGrant(owner, input.entry_id);
    if (!row) refuse("GRANT_GONE");
    if (row.errorCode === "SUBMISSION_UNKNOWN") refuse("SUBMISSION_UNKNOWN");
    const witness = await this.#options.authority.fillWitness(
      owner.userId,
      this.#options.connection_id,
      input.entry_id,
    );
    let previous: string | null = null;
    if (witness.state !== "none") {
      const prior = parsePreparedFill(witness.prepared);
      if (
        prior.body.entry_id !== input.entry_id ||
        prior.body.context.user_id !== owner.userId ||
        prior.body.context.connection_id !== this.#options.connection_id ||
        prior.body.context.conversation_id !== owner.conversationId ||
        prior.body.context.agent_id !== owner.agentId ||
        prior.body.context.browser_id !== owner.browserId
      )
        refuse("GRANT_GONE");
      const receipt = witness.receipt ? parseFillReceipt(witness.receipt) : null;
      if (witness.state === "pending" || !receipt || receipt.body.submission === "unknown") {
        const code = prior.body.submit ? "SUBMISSION_UNKNOWN" : "FILL_FAILED";
        await this.#journal.repository.fenceFillGrant(owner, input.entry_id, code, this.#iso());
        refuse(code);
      }
      if (
        witness.state !== "finished" ||
        (receipt.body.effect !== "none" && receipt.body.continuation !== "password")
      )
        refuse("GRANT_GONE");
      previous = prior.body.operation_id;
    }
    if (input.mode !== "login") refuse("FEATURE_UNAVAILABLE");
    if (row.state === "pending" || row.state === "pending_creation") refuse("GRANT_PENDING");
    if (row.state === "expired") refuse("GRANT_EXPIRED");
    if (row.state !== "granted") refuse("GRANT_GONE");
    const tracked = this.#tracked.get(input.entry_id);
    if (!tracked || tracked.contextRef !== contextRef) refuse("GRANT_GONE");
    const normalized = normalizeHttpsOrigin(input.site);
    if (!normalized.ok) refuse(normalized.code);
    if (normalized.origin !== tracked.origin) refuse("HOST_MISMATCH");
    const epoch = this.#epoch;
    const ensureLive = () => {
      if (
        this.#closed ||
        this.#fenced ||
        !this.#connected ||
        this.#epoch !== epoch ||
        this.#contexts.get(contextRef) !== owner
      )
        refuse("GRANT_GONE");
      if (!tracked.expiresAt || Date.parse(tracked.expiresAt) <= this.#now())
        refuse("GRANT_EXPIRED");
    };
    const key = JSON.stringify([owner.userId, owner.browserId]);
    if (this.#fillBrowsers.has(key)) refuse("FILL_IN_PROGRESS");
    this.#fillBrowsers.add(key);
    const operationId = crypto.randomUUID();
    const context = this.#context(owner);
    let acquired = false,
      reserved = false,
      dispatched = false,
      finished = false;
    let prepared: SignedPreparedFill | undefined;
    let result: Reply | undefined;
    let error: unknown;
    let cleanup = "unconfirmed";
    try {
      const snapshot = await this.#snapshot(tracked);
      if (snapshot.state !== "granted")
        refuse(snapshot.state === "expired" ? "GRANT_EXPIRED" : "GRANT_GONE");
      ensureLive();
      const capabilities = await this.#call({ operation: "getCapabilities" });
      ensureLive();
      if (capabilities.fill !== true) refuse("FEATURE_UNAVAILABLE");
      const locked = await this.#call({
        operation: "acquireFill",
        context,
        operation_id: operationId,
        site: normalized.origin,
      });
      acquired = true;
      ensureLive();
      const binding: FillBinding = parseFillBinding({
        version: 1,
        purpose: "fill_intent",
        operation_id: operationId,
        previous_operation_id: previous,
        context,
        entry_id: tracked.entryId,
        protocol_request_id: tracked.protocolRequestId,
        expires_at_ms: Date.parse(tracked.expiresAt!),
        target: locked.target,
        submit: input.submit,
      });
      if (binding.target.origin !== tracked.origin) refuse("HOST_MISMATCH");
      const response = await this.#call({ operation: "prepareFill", binding });
      prepared = parsePreparedFill(response.prepared);
      if (
        fillIntentDigest(prepared.body) !==
        fillIntentDigest({ ...binding, stage: prepared.body.stage, fields: prepared.body.fields })
      )
        refuse("PROTOCOL_ERROR");
      ensureLive();
      row = (await this.#journal.repository.getGrant(owner, tracked.entryId))!;
      if (!row || row.state !== "granted" || row.expiresAt !== tracked.expiresAt)
        refuse("GRANT_GONE");
      if (
        !(await this.#journal.repository.reserveFillOperation(
          owner,
          row.revision,
          prepared,
          this.#iso(),
        ))
      )
        refuse("FILL_IN_PROGRESS");
      reserved = true;
      ensureLive();
      const permit = parseFillPermit(
        await this.#options.authority.reserveFill(this.#options.enrollment_ref, prepared),
      );
      if (
        !verifyMetadata(
          this.#options.authority.configuration.signing_public_key,
          permit.body,
          permit.signature,
        ) ||
        permit.body.operation_id !== operationId ||
        permit.body.intent_sha256 !== fillIntentDigest(prepared.body) ||
        permit.body.enrollment_ref !== this.#options.enrollment_ref ||
        permit.body.generation !== this.#capsule?.generation ||
        permit.body.authority_id !== this.#options.authority.configuration.authority_id ||
        permit.body.expires_at_ms <= this.#now()
      )
        refuse("PROTOCOL_ERROR");
      ensureLive();
      dispatched = true;
      const responseFill = await this.#call({ operation: "fillGrantedLogin", prepared, permit });
      const receipt = parseFillReceipt(responseFill.receipt);
      if (
        receipt.body.operation_id !== operationId ||
        receipt.body.intent_sha256 !== fillIntentDigest(prepared.body)
      )
        refuse("PROTOCOL_ERROR");
      const recorded = await this.#options.authority.finishFill(
        this.#options.enrollment_ref,
        receipt,
      );
      if (recorded.recorded !== true) refuse("PROTOCOL_ERROR");
      if (!(await this.#journal.repository.finishFillOperation(owner, receipt, this.#iso())))
        refuse("FILL_FAILED");
      finished = true;
      cleanup = receipt.body.cleanup;
      const current = await this.#journal.repository.getGrant(owner, tracked.entryId);
      if (current) tracked.state = current.state;
      if (current?.errorCode === "SUBMISSION_UNKNOWN") refuse("SUBMISSION_UNKNOWN");
      ensureLive();
      if (receipt.body.error_code) refuse(receipt.body.error_code);
      if (receipt.body.cleanup === "unconfirmed") refuse("FILL_FAILED");
      result = { ...publicFillResult(receipt.body) };
    } catch (caught) {
      error = caught;
      if (dispatched && !finished) {
        const code = input.submit ? "SUBMISSION_UNKNOWN" : "FILL_FAILED";
        await this.#journal.repository
          .fenceFillGrant(owner, input.entry_id, code, this.#iso())
          .catch(() => {});
        tracked.state = "consumed";
        error = new Refused(code);
      }
      if (acquired && prepared && !finished) {
        try {
          const cleaned = await this.#call({
            operation: "cleanupFill",
            context,
            operation_id: operationId,
          });
          cleanup = String(cleaned.cleanup);
          if (cleaned.receipt) {
            const receipt = parseFillReceipt(cleaned.receipt);
            if (
              receipt.body.operation_id !== operationId ||
              receipt.body.intent_sha256 !== fillIntentDigest(prepared.body)
            )
              refuse("PROTOCOL_ERROR");
            await this.#options.authority.finishFill(this.#options.enrollment_ref, receipt);
            await this.#journal.repository.finishFillOperation(owner, receipt, this.#iso());
          }
        } catch {
          /* Missing proof preserves the independent witness and requires quarantine. */
        }
      }
    } finally {
      if (reserved && !finished)
        await this.#journal.repository
          .abandonFillOperation(owner, operationId, this.#iso())
          .catch(() => {});
      if (acquired) {
        try {
          const released = await this.#call({
            operation: "releaseFill",
            context,
            operation_id: operationId,
            cleanup,
          });
          if (released.control_safe !== true || released.quarantined === true) {
            result = undefined;
            error ??= new Refused("FILL_FAILED");
          }
        } catch {
          result = undefined;
          error ??= new Refused("FILL_FAILED");
        }
      }
      this.#fillBrowsers.delete(key);
    }
    if (error) throw error;
    ensureLive();
    if (!result) refuse("FILL_FAILED");
    return result;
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
    if (tracked.managed) await this.#advanceManaged(tracked.owner, tracked.protocolRequestId);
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
                    [
                      "USER_CLIENT_LOCKED",
                      "PROTOCOL_ERROR",
                      "FEATURE_DISABLED",
                      "FEATURE_UNAVAILABLE",
                      "GRANT_GONE",
                      "HOST_MISMATCH",
                      "USER_CLIENT_OFFLINE",
                      "RATE_LIMITED",
                    ].includes(String((result.error as Record<string, unknown>).code))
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
    if (row.state === "granted" && row.connectionId === this.#options.connection_id) {
      const witness = await this.#options.authority.fillWitness(
        owner.userId,
        this.#options.connection_id,
        entryId,
      );
      if (witness.state !== "none") {
        const prepared = parsePreparedFill(witness.prepared).body;
        if (
          prepared.entry_id !== entryId ||
          prepared.context.user_id !== owner.userId ||
          prepared.context.connection_id !== this.#options.connection_id ||
          prepared.context.conversation_id !== owner.conversationId ||
          prepared.context.agent_id !== owner.agentId ||
          prepared.context.browser_id !== owner.browserId
        )
          refuse("GRANT_GONE");
        const receipt = witness.receipt ? parseFillReceipt(witness.receipt) : null;
        if (witness.state === "pending" || receipt?.body.submission === "unknown") {
          await this.#journal.repository.fenceFillGrant(
            owner,
            entryId,
            prepared.submit ? "SUBMISSION_UNKNOWN" : "FILL_FAILED",
            this.#iso(),
          );
          row = (await this.#journal.repository.getGrant(owner, entryId))!;
        }
      }
    }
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
    this.#cancelRenewal?.();
    this.#closing = (async () => {
      await this.#queue;
      this.#cancelRenewal?.();
      await this.#revokeReceiver();
      await Promise.allSettled([...this.#fillTasks]);
      this.#contexts.clear();
      this.#tracked.clear();
      this.#journal.close();
    })();
    return this.#closing;
  }
}
