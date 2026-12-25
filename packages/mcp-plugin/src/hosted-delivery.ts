import {
  type CleanupState,
  type ExtensionFillBinding,
  extensionReceiverFingerprint,
  hashBytes,
  HOSTED_EVENT_WAIT_SECONDS,
  HOSTED_MAX_OPERATIONS as MAX_OPERATIONS,
  HOSTED_MAX_WAIT_MS,
  type HostedEventResult,
  type HostedEventWait,
  type HostedFillEvent,
  isCanonicalUuid,
  isConnectionHandle,
  isRequestHandle,
  manualFillScope,
  metadataBytes,
  normalizeHttpsOrigin,
  parseExtensionFillBinding,
  parseExtensionReceiverOffer,
  parseSignedExtensionDelivery,
  receiverSupported,
  verifyMetadata,
  type WebhookRegistration,
} from "@salir/gbb-common";

import {
  type FieldRole,
  type FieldSelection,
  HOSTED_ACCOUNT_MS,
  HOSTED_CHANNEL,
  HOSTED_DISCOVERY_MS,
  HOSTED_FIELD_MASKS,
  HOSTED_INTENT_MS,
  HOSTED_MAX_FRAME_BYTES,
  type HostedAccountsResult,
  type HostedDeliveryPort,
  type HostedDiscoveryCandidate,
  type HostedEnrollmentGrant,
  type HostedFieldsResult,
  type HostedFillAllowance,
  type HostedFillCommand,
  type HostedFillIntent,
  type HostedFillMode,
  type HostedFillOutcome,
  type HostedFillState,
  type HostedOwnerCommand,
  type HostedPairResult,
  type HostedReceiverInfo,
  type HostedReceiverResult,
  type HostedSource,
  type HostedTeachingPoint,
  type HostedTeachingResult,
  parseFieldSelection,
  parseHostedAccountsResult,
  parseHostedEnrollmentGrant,
  parseHostedEnrollmentReceipt,
  parseHostedFillAllowance,
  parseHostedOwnerCommand,
  parseHostedReceiverCommand,
  parseHostedReceiverResult,
  parseHostedSource,
  parseHostedTeachingPoint,
  type UsernamePattern,
} from "../../common/src/hosted-delivery.ts";
import { type BrowserAction, BrowserSessions } from "./browser-sessions.ts";
import type { PairingRuntime, PairingSocket } from "./pairing-room.ts";
import { ownerRoutine, type RoutineEvent, type RoutineWebhook } from "./routine-webhook.ts";

export interface HostedDeliveryHooks {
  routine?: RoutineWebhook;
  routinePost?: (request: Request) => Promise<Response>;
  collectPattern?(pattern: UsernamePattern): void;
  owner(socket: PairingSocket): {
    connection: string;
    accountRevision: number;
    bound: boolean;
    unlocked: boolean;
    /** The source lease is live: a proof from this source at most five seconds old (UL-03). */
    sourceLive: boolean;
    sourceGeneration?: number;
  } | null;
  allowance?(connection: string): HostedFillAllowance | null;
  enrollment?(connection: string): HostedEnrollmentGrant | null;
  connection(connection: string): { accountRevision: number; bound: boolean } | null;
  owners(connection: string): PairingSocket[];
  createRequest(
    connection: string,
    website: string,
    reason: string,
    allowanceRevision?: number,
  ): Promise<{ id: string; expires_at_ms: number } | null>;
  automateRequest?(connection: string, id: string, allowanceRevision: number): Promise<void>;
  /** "expired" withdraws an undecided owner request whose hosted operation already ended. */
  decideRequest(
    connection: string,
    id: string,
    decision: "approve" | "denied" | "expired",
  ): Promise<void>;
}
interface Receiver extends HostedReceiverInfo {
  routineBinding?: string;
  socketId: string;
}
interface Source {
  value: HostedSource;
  socketId: string;
}
interface Operation {
  id: string;
  fingerprint: string;
  revision: number;
  requestId: string;
  website: string;
  reason: string;
  mode: HostedFillMode;
  state: HostedFillState;
  expiresAt: number;
  creating: boolean;
  sourceGeneration: string | null;
  receiverEpoch: string | null;
  selection: FieldSelection | null;
  selectionHash: string | null;
  binding: ExtensionFillBinding | null;
  rpcId: string | null;
  accountHandle: string | null;
  allowanceRevision: number | null;
}
interface RecordState {
  version: 1;
  connection: string;
  revision: number;
  invitation: {
    hash: string;
    expiresAt: number;
    raw?: string;
    grant?: HostedEnrollmentGrant;
  } | null;
  spentEnrollmentId: string | null;
  receiver: Receiver | null;
  source: Source | null;
  retiredSources: string[];
  discoveries: HostedDiscoveryCandidate[];
  operations: Operation[];
}
interface ReviewScope {
  source: Source;
  socket: PairingSocket;
  socketId: string;
  revision: number;
  website: string;
  deadline: number;
}
interface PendingReceiverQuery {
  connection: string;
  revision: number;
  socketId: string;
  deadline: number;
  finish(result: HostedReceiverResult | null): void;
}
const INDEX = "hosted-delivery:index";
const key = (connection: string) => `hosted-delivery:${connection}`;
const connectionId = isConnectionHandle;
const requestId = isRequestHandle;
const integer = (value: unknown): value is number =>
  Number.isSafeInteger(value) && Number(value) >= 0;
const roles = ["username", "password", "totp"] as const;
const terminal = (state: HostedFillState) =>
  !["pending", "ready", "preparing", "releasing", "delivering"].includes(state);
const MAX_RETIRED_SOURCES = 128;
/**
 * A finished operation stays answerable to same-key polls for this long after its intent
 * expired. Afterwards it is dropped so a long session never fills its history: a reused key
 * then starts a new intent, which needs fresh owner consent like any other.
 */
const FINISHED_OPERATION_RETENTION_MS = 10 * 60_000;
const comparable = (value: unknown): string => {
  if (Array.isArray(value)) return "[" + value.map(comparable).join(",") + "]";
  if (value && typeof value === "object")
    return (
      "{" +
      Object.keys(value)
        .sort()
        .map(
          (key) => JSON.stringify(key) + ":" + comparable((value as Record<string, unknown>)[key]),
        )
        .join(",") +
      "}"
    );
  return JSON.stringify(value);
};
const selectionHash = (value: unknown) => hashBytes(new TextEncoder().encode(comparable(value)));
const identical = (a: unknown, b: unknown) => selectionHash(a) === selectionHash(b);
const object = (value: unknown): value is { [key: string]: any } =>
  !!value && typeof value === "object" && !Array.isArray(value);
const validOrigin = (value: unknown): value is string => {
  const parsed = typeof value === "string" ? normalizeHttpsOrigin(value) : null;
  return parsed?.ok === true && parsed.origin === value;
};

/** Relay-owned metadata only. Source identity is trusted to this relay; ciphertext is never persisted. */
export class HostedDeliveryHub implements HostedDeliveryPort {
  #index: Promise<string[] | null> | undefined;
  // Private destinations belong to the live source. Never serialize them into a room snapshot.
  readonly #nextProbe = new WeakMap<RecordState, number>();
  readonly #routines = new WeakMap<
    RecordState,
    {
      id: string;
      receiver: Receiver;
      generation: string;
      state: "setup_required" | "verifying" | "verification_failed" | "registered";
      webhook?: RoutineWebhook;
    }
  >();
  readonly #records = new Map<string, Promise<RecordState | null>>();
  readonly #receiverQueries = new Map<string, PendingReceiverQuery>();
  // A review is tied to both live peers. Never persist it in the room snapshot.
  readonly #reviews = new Map<
    string,
    ReviewScope & { record: RecordState; finish(decision: boolean | "share"): void }
  >();
  readonly #retries = new WeakMap<RecordState, ReviewScope & { id: string; prior: Set<string> }>();
  #liveReview(record: RecordState, scope: ReviewScope) {
    return (
      this.now() < scope.deadline &&
      record.source === scope.source &&
      record.receiver?.socketId === scope.socketId &&
      record.revision === scope.revision &&
      this.#sourceSocket(record) === scope.socket &&
      this.hooks.owner(scope.socket)?.sourceLive &&
      !this.#allowance(record)
    );
  }
  #retry(record: RecordState, website: string, operation?: Operation) {
    const scope = this.#retries.get(record);
    if (!scope || website !== scope.website || !this.#liveReview(record, scope)) return {};
    if (operation) {
      if (
        operation.mode !== "login" ||
        operation.allowanceRevision !== null ||
        scope.prior.has(operation.id)
      )
        return {};
      this.#retries.delete(record);
    }
    return { review_id: scope.id };
  }
  readonly #accounts = new Map<
    string,
    {
      connection: string;
      revision: number;
      source: Source;
      socket: PairingSocket;
      deadline: number;
      finish(result: HostedAccountsResult): void;
    }
  >();

  #allowance(record: RecordState): HostedFillAllowance | null {
    try {
      const value = parseHostedFillAllowance(this.hooks.allowance?.(record.connection));
      return value.expires_at_ms === null || this.now() < value.expires_at_ms ? value : null;
    } catch {
      return null;
    }
  }
  #manualScope(operation: Pick<Operation, "website" | "mode">) {
    return manualFillScope(operation.website, HOSTED_FIELD_MASKS[operation.mode]);
  }
  #allowed(record: RecordState, operation: Operation): boolean {
    const access = this.#sessions?.access(record, operation.website);
    return (
      access !== "blocked" &&
      receiverSupported(this.#version(record)) &&
      (operation.allowanceRevision === null ||
        (access !== "manual" &&
          !this.#manualScope(operation) &&
          this.#allowance(record)?.revision === operation.allowanceRevision))
    );
  }
  async policyChanged(connection: string): Promise<void> {
    const record = await this.#record(connection, false);
    if (record) {
      await this.#sync(record);
      const allowance = this.#allowance(record);
      if (allowance && this.#valid(record) && this.#sourceSocket(record)) {
        const promoted = record.operations.filter(
          (operation) =>
            operation.state === "pending" &&
            !operation.creating &&
            operation.allowanceRevision === null &&
            !this.#manualScope(operation) &&
            (!this.#sessions || this.#sessions.access(record, operation.website) === "allowed") &&
            this.now() < operation.expiresAt,
        );
        for (const operation of promoted) {
          operation.allowanceRevision = allowance.revision;
          operation.expiresAt = Math.min(operation.expiresAt, allowance.expires_at_ms ?? Infinity);
        }
        if (promoted.length) {
          await this.#save(record);
          await this.#sync(record);
          for (const operation of promoted)
            if (
              operation.state === "pending" &&
              this.#allowed(record, operation) &&
              this.#sourceSocket(record)
            )
              await this.hooks.automateRequest?.(
                connection,
                operation.requestId,
                allowance.revision,
              );
          await this.#sync(record);
        }
      }
      this.#contexts(record);
    }
  }
  #awaitQuery<TEntry extends { finish(result: TResult): void }, TResult>(
    map: Map<string, TEntry>,
    id: string,
    socket: PairingSocket,
    frame: unknown,
    timeoutMs: number,
    fallback: TResult,
    createEntry: (finish: (result: TResult) => void) => TEntry,
  ): Promise<TResult> {
    return new Promise<TResult>((resolve) => {
      let timer: ReturnType<typeof setTimeout>;
      const finish = (result: TResult) => {
        if (map.get(id)?.finish !== finish) return;
        map.delete(id);
        clearTimeout(timer);
        resolve(result);
      };
      timer = setTimeout(() => finish(fallback), timeoutMs);
      map.set(id, createEntry(finish));
      this.#send(socket, frame);
    });
  }
  #registration(record: RecordState) {
    const setup = this.#routines.get(record);
    return setup &&
      setup.receiver === record.receiver &&
      setup.generation === record.source?.value.generation &&
      this.#sourceSocket(record)
      ? setup
      : undefined;
  }

  async registerWebhook(
    connection: string,
    routineId: string | null,
  ): Promise<WebhookRegistration> {
    const record = await this.#record(connection, false);
    const routine = this.hooks.routine;
    if (!record) return { state: "unavailable" };
    if (!record.receiver || !this.#paired(record))
      return { state: routineId ? "receiver_not_paired" : "unavailable" };
    const receiver = record.receiver;
    if (routineId !== null && routineId !== routine?.id) {
      if (!this.#sessions || !isCanonicalUuid(routineId) || receiver.routineBinding)
        return { state: "unavailable" };
      if (!record.source || !this.#sourceSocket(record)) return { state: "source_required" };
      const active = this.#registration(record);
      if (active && active.id !== routineId) return { state: "unavailable" };
      if (!active)
        this.#routines.set(record, {
          id: routineId,
          receiver,
          generation: record.source.value.generation,
          state: "setup_required",
        });
      this.#showSessions(record);
      return { state: active?.state ?? "setup_required" };
    }
    if (routineId && this.#registration(record)) return { state: "unavailable" };
    this.#routines.delete(record);
    this.#showSessions(record);
    if (routineId === null) delete receiver.routineBinding;
    else receiver.routineBinding = routine!.binding;
    try {
      await this.#save(record);
    } catch {
      delete receiver.routineBinding;
      return { state: "unavailable" };
    }
    if (record.receiver !== receiver || !this.#paired(record)) return { state: "unavailable" };
    return { state: routineId === null ? "removed" : "registered" };
  }

  #notifyRoutine(record: RecordState, operation: Operation, event: RoutineEvent) {
    const privateRoutine = this.#registration(record)?.webhook;
    const routine = privateRoutine ?? this.hooks.routine;
    if (
      !routine ||
      !this.#paired(record) ||
      !record.receiver ||
      (!privateRoutine && record.receiver.routineBinding !== routine.binding) ||
      operation.receiverEpoch !== record.receiver.offer.receiver_epoch ||
      operation.revision !== record.revision
    )
      return;
    // Best effort only. Never hold the five-second input lease open for an external POST.
    const sent = routine.send(event, operation.id).catch(() => false);
    this.runtime.waitUntil?.(sent);
  }

  // At most one parked call per operation. Other callers retain immediate polling semantics.
  readonly #waiters = new Map<Operation, () => void>();
  async waitForChange(
    connection: string,
    initial: HostedFillOutcome,
    ms: number,
  ): Promise<HostedFillOutcome> {
    if (
      !Number.isInteger(ms) ||
      ms <= 0 ||
      ms > HOSTED_MAX_WAIT_MS ||
      terminal(initial.state) ||
      initial.state === "ready" ||
      !initial.request_id
    )
      return initial;
    const record = await this.#record(connection, false);
    const op = record?.operations.find(
      (o) => o.id === initial.operation_id && o.requestId === initial.request_id,
    );
    if (!op || !record || !this.#valid(record))
      return this.#failure(initial.operation_id, "unavailable");
    if (
      terminal(op.state) ||
      op.state === "ready" ||
      this.#waiters.has(op) ||
      this.#waiters.size >= 64
    )
      return this.#outcome(op);
    await this.#wait(op, ms);
    if (!this.#valid(record) || op.revision !== record.revision)
      return this.#failure(initial.operation_id, "unavailable");
    return this.#outcome(op);
  }
  #wait(op: Operation, ms: number) {
    return new Promise<void>((resolve) => {
      const finish = () => {
        clearTimeout(timer);
        this.#waiters.delete(op);
        resolve();
      };
      const timer = setTimeout(finish, ms);
      this.#waiters.set(op, finish);
    });
  }

  // Observers never call fill, create a request, select fields or consume a receipt.
  async events(connection: string, wait?: HostedEventWait): Promise<HostedEventResult> {
    const unavailable: HostedEventResult = { state: "unavailable", events: [] };
    const record = await this.#loadRecord(connection, false);
    if (!record || !this.#paired(record)) return unavailable;
    const receiver = record.receiver!;
    const eventFor = (op: Operation): HostedFillEvent[] => {
      if (
        op.revision !== record.revision ||
        op.receiverEpoch !== receiver.offer.receiver_epoch ||
        this.now() >= op.expiresAt
      )
        return [];
      if (op.state === "filled") return [{ event: "fill_completed", operation_id: op.id }];
      if (this.#current(record, op, "ready")) return [{ event: "fill_ready", operation_id: op.id }];
      return [];
    };
    if (!wait) return { state: "ok", events: record.operations.flatMap(eventFor) };
    const op = record.operations.find((item) => item.id === wait.operation_id);
    if (
      !op ||
      !op.requestId ||
      op.revision !== record.revision ||
      !Number.isInteger(wait.timeout_seconds) ||
      wait.timeout_seconds < 1 ||
      wait.timeout_seconds > HOSTED_EVENT_WAIT_SECONDS
    )
      return unavailable;
    const deadline = Math.min(op.expiresAt, op.binding?.expires_at_ms ?? Infinity);
    if (!terminal(op.state) && op.state !== "ready" && this.now() < deadline) {
      if (this.#waiters.has(op) || this.#waiters.size >= 64) return { state: "busy", events: [] };
      await this.#wait(op, Math.min(wait.timeout_seconds * 1000, deadline - this.now()));
    }
    if (
      this.#retiring.has(connection) ||
      this.#retiredRecords.has(record) ||
      record.receiver !== receiver ||
      !this.#paired(record) ||
      op.revision !== record.revision ||
      !record.operations.includes(op)
    )
      return unavailable;
    const events = eventFor(op);
    if (events.length) return { state: "ok", events };
    return {
      state:
        terminal(op.state) || op.state === "ready" || this.now() >= deadline
          ? "stopped"
          : "timeout",
      events: [],
    };
  }
  async accounts(connection: string, website: string): Promise<HostedAccountsResult> {
    try {
      if (!validOrigin(website) || this.#accounts.size >= 32) return { state: "unavailable" };
      const record = await this.#record(connection, false);
      if (!record || !this.#valid(record)) return { state: "unavailable" };
      const socket = this.#sourceSocket(record),
        source = record.source;
      if (!socket || !source || !this.hooks.owner(socket)?.sourceLive || this.#accounts.size >= 32)
        return { state: "unavailable" };
      const id = crypto.randomUUID(),
        revision = record.revision,
        deadline = this.now() + 5000;
      const result = await this.#awaitQuery(
        this.#accounts,
        id,
        socket,
        {
          channel: HOSTED_CHANNEL,
          kind: "accounts.query",
          accountRevision: revision,
          id,
          website,
          source_generation: source.value.generation,
          expires_at_ms: deadline,
        },
        5000,
        { state: "unavailable" } as HostedAccountsResult,
        (finish) => ({ connection, revision, source, socket, deadline, finish }),
      );
      if (
        !this.#valid(record) ||
        record.revision !== revision ||
        record.source !== source ||
        this.#sourceSocket(record) !== socket ||
        !this.hooks.owner(socket)?.sourceLive ||
        this.now() >= deadline ||
        result.state !== "ready" ||
        result.expires_at_ms <= this.now()
      )
        return { state: "unavailable" };
      return {
        ...result,
        expires_at_ms: Math.min(this.now() + HOSTED_ACCOUNT_MS, result.expires_at_ms),
      };
    } catch {
      return { state: "unavailable" };
    }
  }
  readonly #retiredRecords = new WeakSet<RecordState>();
  readonly #withdrawn = new WeakSet<Operation>();
  readonly #retiring = new Set<string>();
  readonly #enrollmentQueue = new Map<string, Promise<unknown>>();

  async #serializeEnrollment<T>(connection: string, action: () => Promise<T>): Promise<T> {
    const prior = this.#enrollmentQueue.get(connection) ?? Promise.resolve();
    const next = prior.catch(() => {}).then(action);
    this.#enrollmentQueue.set(connection, next);
    try {
      return await next;
    } finally {
      if (this.#enrollmentQueue.get(connection) === next) this.#enrollmentQueue.delete(connection);
    }
  }
  #grant(record: RecordState): HostedEnrollmentGrant | null {
    try {
      const grant = parseHostedEnrollmentGrant(this.hooks.enrollment?.(record.connection));
      return grant.connection === record.connection &&
        grant.account_revision === record.revision &&
        grant.issued_at_ms <= this.now() &&
        this.now() < grant.expires_at_ms &&
        grant.id !== record.spentEnrollmentId
        ? grant
        : null;
    } catch {
      return null;
    }
  }

  constructor(
    private readonly runtime: PairingRuntime,
    private readonly hooks: HostedDeliveryHooks,
    private readonly now = Date.now,
    private readonly random: (size: number) => Uint8Array = (size) =>
      crypto.getRandomValues(new Uint8Array(size)),
  ) {
    if (runtime.storage.sql) this.#sessions = new BrowserSessions(runtime.storage.sql, now);
  }

  readonly #sessions?: BrowserSessions;
  #version(record: RecordState): string | null {
    const socket = this.#receiver(record);
    return socket ? (this.#attachment(socket)?.version ?? null) : null;
  }

  #showSessions(record: RecordState) {
    if (!this.#sessions || !this.#valid(record)) return;
    const setup = this.#registration(record);
    const online = this.#paired(record);
    const view = this.#sessions.view(record);
    for (const socket of this.hooks.owners(record.connection)) {
      const owner = this.hooks.owner(socket);
      if (
        owner?.bound &&
        owner.connection === record.connection &&
        owner.accountRevision === record.revision
      )
        this.#send(socket, {
          type: "browser.sessions",
          accountRevision: record.revision,
          sourceGeneration: owner.sourceGeneration ?? 0,
          online,
          version: online ? this.#version(record) : null,
          ...(setup && socket === this.#sourceSocket(record)
            ? { routine: { id: setup.id, state: setup.state } }
            : {}),
          ...view,
        });
    }
  }

  async #cancelFills(record: RecordState, website?: string) {
    for (const op of record.operations)
      if (!terminal(op.state) && (!website || op.website === website))
        this.#finish(op, op.state === "delivering" ? "input_unknown" : "refused");
    record.discoveries = record.discoveries.filter(
      (d) => website && d.discovery.top_origin !== website,
    );
    this.#send(this.#receiver(record), {
      channel: HOSTED_CHANNEL,
      kind: "cleanup.wake",
      accountRevision: record.revision,
    });
    this.#contexts(record);
    await this.#save(record);
  }

  // Persist the order while the calling page still owns this exact revision.
  // Revocation can retire the connection immediately after this synchronous write.
  emergency(socket: PairingSocket) {
    const owner = this.hooks.owner(socket);
    if (!owner?.bound || !this.#sessions) return false;
    this.#sessions.request({ connection: owner.connection, revision: owner.accountRevision });
    for (const receiver of this.runtime.sockets()) {
      const attachment = this.#attachment(receiver);
      if (
        attachment?.role === "hosted-receiver" &&
        attachment.connection === owner.connection &&
        attachment.accountRevision === owner.accountRevision
      )
        this.#send(receiver, {
          channel: HOSTED_CHANNEL,
          kind: "cleanup.wake",
          accountRevision: owner.accountRevision,
        });
    }
    return true;
  }
  async browserAction(socket: PairingSocket, command: BrowserAction): Promise<boolean> {
    const owner = this.hooks.owner(socket);
    if (!owner?.bound || !this.#sessions) return false;
    const record = await this.#record(owner.connection, false);
    const current = this.hooks.owner(socket);
    if (
      !record ||
      !this.#valid(record) ||
      !current?.bound ||
      owner.accountRevision !== record.revision ||
      current.connection !== owner.connection ||
      current.accountRevision !== record.revision ||
      current.sourceGeneration !== owner.sourceGeneration
    )
      return false;
    if (command.action === "routine.connect" || command.action === "routine.remove") {
      const setup = this.#registration(record);
      if (!setup || setup.id !== command.id || this.#sourceSocket(record) !== socket) return false;
      if (command.action === "routine.remove") {
        this.#routines.delete(record);
        this.#showSessions(record);
        return true;
      }
      if (setup.state === "verifying" || setup.webhook) return false;
      const webhook = ownerRoutine(command, this.hooks.routinePost);
      if (!current.sourceLive || !webhook || this.now() < (this.#nextProbe.get(record) ?? 0)) {
        setup.state = "verification_failed";
        this.#showSessions(record);
        return false;
      }
      this.#nextProbe.set(record, this.now() + 3000);
      setup.state = "verifying";
      this.#showSessions(record);
      const verified = await webhook.verify();
      if (this.#registration(record) !== setup || this.#sourceSocket(record) !== socket)
        return false;
      if (verified && this.hooks.owner(socket)?.sourceLive) {
        setup.webhook = webhook;
        setup.state = "registered";
      } else setup.state = "verification_failed";
      this.#showSessions(record);
      return setup.state === "registered";
    }
    if (command.action === "enable") {
      if (!current.unlocked || !this.#paired(record) || !receiverSupported(this.#version(record)))
        return false;
      this.#sessions.enable(record);
    } else if (command.action === "manage") {
      const view = this.#sessions.view(record);
      const deadline = Math.min(
        ...view.sites.filter((site) => site.state === "scheduled").map((site) => site.expiresAt),
      );
      if (
        !current.unlocked ||
        !this.#paired(record) ||
        !receiverSupported(this.#version(record)) ||
        !view.enabled ||
        !Number.isFinite(deadline) ||
        deadline <= this.now() ||
        !validOrigin(command.website) ||
        view.sites.some((site) => site.website === command.website && site.state !== "cleared")
      )
        return false;
      const expires_at_ms = Math.min(this.now() + HOSTED_DISCOVERY_MS, deadline);
      let cleanup;
      try {
        cleanup = this.#sessions.issue(
          record,
          command.website,
          record.receiver!.offer.receiver_epoch,
          expires_at_ms,
          deadline,
        );
      } catch {
        // The receiver may still be claiming the last available site.
        return false;
      }
      if (!cleanup) return false;
      this.#send(this.#receiver(record), {
        channel: HOSTED_CHANNEL,
        kind: "cleanup.manage",
        accountRevision: record.revision,
        expires_at_ms,
        cleanup,
      });
      return true;
    } else if (command.action !== "refresh") {
      const id = command.action === "clear" ? command.id : undefined;
      const website = id
        ? this.#sessions.view(record).sites.find((entry) => entry.id === id)?.website
        : undefined;
      if (!this.#sessions.request(record, id)) return false;
      await this.#cancelFills(record, website);
      return true;
    }
    this.#showSessions(record);
    return true;
  }

  async cleanup(
    connection: string,
    website: string,
    idempotencyKey: string,
  ): Promise<{ state: CleanupState }> {
    if (!this.#sessions || !validOrigin(website) || !isCanonicalUuid(idempotencyKey))
      return { state: "unavailable" };
    const record = await this.#record(connection, false);
    if (!record || !this.#valid(record)) return { state: "unavailable" };
    const state = this.#sessions.agent(record, website, idempotencyKey);
    if (state === "pending") await this.#cancelFills(record, website);
    return { state };
  }

  async cleanupReceipt(
    token: string,
    action: "register" | "request" | "poll" | "failed" | "cleared",
  ) {
    const result = this.#sessions?.receiver(token, action);
    if (!result) return "unavailable";
    if (result.changed) {
      const record = await this.#record(result.connection, false);
      if (record && this.#valid(record) && record.revision === result.revision) {
        if (result.state === "scheduled") this.#showSessions(record);
        else await this.#cancelFills(record, result.website);
      }
    }
    return result.state;
  }

  canAcceptReceiver(): boolean {
    return (
      this.runtime
        .sockets()
        .filter(
          (other) =>
            this.#attachment(other)?.role === "hosted-receiver-pending" && other.readyState === 1,
        ).length < 32
    );
  }
  openReceiver(socket: PairingSocket): void {
    const pending = this.runtime
      .sockets()
      .filter(
        (other) =>
          this.#attachment(other)?.role === "hosted-receiver-pending" && other.readyState === 1,
      ).length;
    socket.serializeAttachment({ role: "hosted-receiver-pending", expiresAt: this.now() + 5_000 });
    if (pending >= 32) socket.close(1008, "Receiver unavailable");
  }
  ownsSocket(socket: PairingSocket): boolean {
    return ["hosted-receiver", "hosted-receiver-pending"].includes(this.#attachment(socket)?.role);
  }
  #attachment(socket: PairingSocket): any {
    try {
      const value = socket.deserializeAttachment();
      return object(value) ? value : null;
    } catch {
      return null;
    }
  }
  #send(socket: PairingSocket | null, frame: unknown): void {
    if (socket?.readyState !== 1) return;
    try {
      socket.send(JSON.stringify(frame));
    } catch {
      /* Socket loss is reconciled before the next effect. */
    }
  }
  #socketId(socket: PairingSocket): string {
    const attachment = this.#attachment(socket) ?? {};
    if (isCanonicalUuid(attachment.hostedSourceSocketId)) return attachment.hostedSourceSocketId;
    const id = crypto.randomUUID();
    socket.serializeAttachment({ ...attachment, hostedSourceSocketId: id });
    return id;
  }
  #valid(record: RecordState): boolean {
    const current = this.hooks.connection(record.connection);
    return current?.bound === true && current.accountRevision === record.revision;
  }
  #receiver(record: RecordState): PairingSocket | null {
    const receiver = record.receiver;
    if (!receiver) return null;
    return (
      this.runtime.sockets().find((socket) => {
        const a = this.#attachment(socket);
        return (
          socket.readyState === 1 &&
          a?.role === "hosted-receiver" &&
          a.connection === record.connection &&
          a.accountRevision === record.revision &&
          a.socketId === receiver.socketId &&
          a.receiverEpoch === receiver.offer.receiver_epoch
        );
      }) ?? null
    );
  }
  #paired(record: RecordState): boolean {
    return (
      this.#valid(record) &&
      record.receiver?.owner_confirmed === true &&
      record.receiver.receiver_confirmed &&
      this.#receiver(record) !== null
    );
  }
  #sourceSocket(record: RecordState): PairingSocket | null {
    if (!record.source || !this.#paired(record)) return null;
    return (
      this.hooks.owners(record.connection).find((socket) => {
        const owner = this.hooks.owner(socket);
        return (
          socket.readyState === 1 &&
          this.#attachment(socket)?.hostedSourceSocketId === record.source!.socketId &&
          owner?.connection === record.connection &&
          owner.accountRevision === record.revision &&
          owner.bound &&
          owner.unlocked
        );
      }) ?? null
    );
  }
  #current(record: RecordState, operation: Operation, state: HostedFillState): boolean {
    return (
      operation.state === state &&
      this.#allowed(record, operation) &&
      this.#valid(record) &&
      this.#paired(record) &&
      this.#sourceSocket(record) !== null &&
      operation.sourceGeneration === record.source?.value.generation &&
      operation.receiverEpoch === record.receiver?.offer.receiver_epoch &&
      this.now() < operation.expiresAt &&
      (!operation.binding || this.now() < operation.binding.expires_at_ms)
    );
  }
  #outcome(operation: Operation): HostedFillOutcome {
    return {
      operation_id: operation.id,
      request_id: operation.requestId,
      state: operation.state,
      fields_filled:
        operation.state === "filled"
          ? roles.filter((_, index) => (HOSTED_FIELD_MASKS[operation.mode] & (1 << index)) !== 0)
          : [],
    };
  }
  #failure(id: string, state: HostedFillState): HostedFillOutcome {
    return {
      operation_id: isCanonicalUuid(id) ? id : crypto.randomUUID(),
      request_id: "",
      state,
      fields_filled: [],
    };
  }
  #finish(operation: Operation, state: HostedFillState): void {
    operation.state = state;
    operation.creating = false;
    // Terminal receipts retain only replay metadata, not obsolete fields or target descriptions.
    operation.website = "";
    operation.reason = "";
    operation.sourceGeneration = null;
    // A confirmed receipt remains observable only within its original browser pairing.
    if (state !== "filled") operation.receiverEpoch = null;
    operation.selection = null;
    operation.binding = null;
    operation.rpcId = null;
  }
  async #indexValues(): Promise<string[] | null> {
    const loading = (this.#index ??= (async () => {
      const raw = await this.runtime.storage.get(INDEX);
      if (raw === undefined) return [];
      return Array.isArray(raw) &&
        raw.length <= 500 &&
        raw.every(connectionId) &&
        new Set(raw).size === raw.length
        ? [...raw]
        : null;
    })());
    try {
      return await loading;
    } catch (error) {
      if (this.#index === loading) this.#index = undefined;
      throw error;
    }
  }
  async #record(connection: string, create = true): Promise<RecordState | null> {
    const record = await this.#loadRecord(connection, create);
    if (record) await this.#sync(record);
    return record;
  }
  async #loadRecord(connection: string, create: boolean): Promise<RecordState | null> {
    if (
      !connectionId(connection) ||
      this.#retiring.has(connection) ||
      this.hooks.connection(connection) === null
    )
      return null;
    let pending = this.#records.get(connection);
    if (!pending) {
      pending = (async () => {
        const index = await this.#indexValues();
        if (!index) return null;
        const indexed = index.includes(connection);
        if (!indexed) {
          const owner = this.hooks.connection(connection);
          if (!create || !owner?.bound || index.length >= 500) return null;
        }
        const raw = await this.runtime.storage.get(key(connection));
        if (indexed && raw === undefined) return null;
        const current = this.hooks.connection(connection);
        if (!current) return null;
        let record: RecordState;
        let needsSave = raw === undefined;
        if (raw === undefined)
          record = {
            version: 1,
            connection,
            revision: current.accountRevision,
            invitation: null,
            spentEnrollmentId: null,
            receiver: null,
            source: null,
            retiredSources: [],
            discoveries: [],
            operations: [],
          };
        else {
          record = this.#read(raw, connection);
          for (const operation of record.operations) {
            if (operation.state === "delivering") this.#finish(operation, "input_unknown");
            else if (operation.creating || ["preparing", "releasing"].includes(operation.state))
              this.#finish(operation, "refused");
            else continue;
            needsSave = true;
          }
        }
        // Persist crash recovery, but a normal cold monitor read has no write side effects.
        if (needsSave) await this.#save(record);
        if (!indexed && !index.includes(connection)) {
          index.push(connection);
          await this.runtime.storage.put(INDEX, [...index]);
        }
        return record;
      })().catch(() => null);
      this.#records.set(connection, pending);
    }
    const record = await pending;
    if (!record) this.#records.delete(connection);
    return record;
  }
  #read(raw: unknown, connection: string): RecordState {
    if (
      !object(raw) ||
      JSON.stringify(raw).length > 128_000 ||
      raw.version !== 1 ||
      raw.connection !== connection ||
      !integer(raw.revision) ||
      !Array.isArray(raw.operations) ||
      raw.operations.length > MAX_OPERATIONS ||
      !Array.isArray(raw.discoveries) ||
      !Array.isArray(raw.retiredSources) ||
      raw.retiredSources.length > MAX_RETIRED_SOURCES ||
      !raw.retiredSources.every(isCanonicalUuid) ||
      (raw.spentEnrollmentId !== undefined &&
        raw.spentEnrollmentId !== null &&
        !isCanonicalUuid(raw.spentEnrollmentId))
    )
      throw new Error("HOSTED_STATE_REFUSED");
    const record: RecordState = {
      version: 1,
      connection,
      revision: raw.revision,
      invitation: null,
      spentEnrollmentId: raw.spentEnrollmentId ?? null,
      receiver: null,
      source: null,
      retiredSources: [...raw.retiredSources],
      discoveries: [
        ...(
          parseHostedReceiverResult({ candidates: raw.discoveries }) as {
            candidates: readonly HostedDiscoveryCandidate[];
          }
        ).candidates,
      ],
      operations: [],
    };
    if (raw.invitation !== null) {
      if (
        !object(raw.invitation) ||
        !/^[a-f0-9]{64}$/.test(raw.invitation.hash) ||
        !integer(raw.invitation.expiresAt)
      )
        throw new Error("HOSTED_STATE_REFUSED");
      record.invitation = { hash: raw.invitation.hash, expiresAt: raw.invitation.expiresAt };
      if (raw.invitation.grant !== undefined) {
        const grant = parseHostedEnrollmentGrant(raw.invitation.grant);
        if (
          typeof raw.invitation.raw !== "string" ||
          !/^e\.[a-z0-9]{22}\.[A-Za-z0-9_-]{22}$/.test(raw.invitation.raw) ||
          raw.invitation.raw.split(".")[1] !== connection.slice(2) ||
          hashBytes(new TextEncoder().encode(raw.invitation.raw)) !== raw.invitation.hash ||
          grant.connection !== connection ||
          grant.account_revision !== record.revision ||
          grant.expires_at_ms !== raw.invitation.expiresAt ||
          grant.id === record.spentEnrollmentId
        )
          throw new Error("HOSTED_STATE_REFUSED");
        record.invitation = { ...record.invitation, grant, raw: raw.invitation.raw };
      }
    }
    if (raw.receiver !== null) {
      if (
        !object(raw.receiver) ||
        !isCanonicalUuid(raw.receiver.socketId) ||
        typeof raw.receiver.owner_confirmed !== "boolean" ||
        typeof raw.receiver.receiver_confirmed !== "boolean"
      )
        throw new Error("HOSTED_STATE_REFUSED");
      const offer = parseExtensionReceiverOffer(raw.receiver.offer);
      if (extensionReceiverFingerprint(offer) !== raw.receiver.fingerprint)
        throw new Error("HOSTED_STATE_REFUSED");
      record.receiver = {
        offer,
        fingerprint: raw.receiver.fingerprint,
        owner_confirmed: raw.receiver.owner_confirmed,
        receiver_confirmed: raw.receiver.receiver_confirmed,
        socketId: raw.receiver.socketId,
        ...(typeof raw.receiver.routineBinding === "string" &&
        /^[a-f0-9]{64}$/.test(raw.receiver.routineBinding)
          ? { routineBinding: raw.receiver.routineBinding }
          : {}),
        ...(raw.receiver.enrollment === undefined
          ? {}
          : { enrollment: parseHostedEnrollmentReceipt(raw.receiver.enrollment) }),
      };
      if (
        record.receiver.enrollment &&
        (record.receiver.enrollment.connection !== connection ||
          record.receiver.enrollment.account_revision !== record.revision ||
          record.receiver.enrollment.receiver_fingerprint !== record.receiver.fingerprint ||
          record.receiver.enrollment.id !== record.spentEnrollmentId ||
          !record.receiver.owner_confirmed)
      )
        throw new Error("HOSTED_STATE_REFUSED");
    }
    if (raw.source !== null) {
      if (!object(raw.source) || !isCanonicalUuid(raw.source.socketId))
        throw new Error("HOSTED_STATE_REFUSED");
      record.source = { value: parseHostedSource(raw.source.value), socketId: raw.source.socketId };
    }
    for (const value of raw.operations) {
      if (
        !object(value) ||
        !isCanonicalUuid(value.id) ||
        !/^[a-f0-9]{64}$/.test(value.fingerprint) ||
        !integer(value.revision) ||
        !(value.requestId === "" || requestId(value.requestId)) ||
        (value.accountHandle !== undefined &&
          value.accountHandle !== null &&
          !isCanonicalUuid(value.accountHandle)) ||
        (value.allowanceRevision !== undefined &&
          value.allowanceRevision !== null &&
          !integer(value.allowanceRevision)) ||
        !Object.hasOwn(HOSTED_FIELD_MASKS, value.mode) ||
        ![
          "pending",
          "ready",
          "preparing",
          "releasing",
          "delivering",
          "filled",
          "refused",
          "input_unknown",
          "denied",
          "expired",
          "unavailable",
          "needs_account",
        ].includes(value.state) ||
        !integer(value.expiresAt) ||
        typeof value.creating !== "boolean" ||
        (value.sourceGeneration !== null && !isCanonicalUuid(value.sourceGeneration)) ||
        (value.receiverEpoch !== null && !isCanonicalUuid(value.receiverEpoch)) ||
        (value.rpcId !== null && !isCanonicalUuid(value.rpcId)) ||
        (value.selectionHash !== null && !/^[a-f0-9]{64}$/.test(value.selectionHash)) ||
        typeof value.reason !== "string" ||
        value.reason.length > 200 ||
        /[\u0000-\u001f]/.test(value.reason) ||
        !(value.website === "" || validOrigin(value.website))
      )
        throw new Error("HOSTED_STATE_REFUSED");
      record.operations.push({
        id: value.id,
        fingerprint: value.fingerprint,
        revision: value.revision,
        requestId: value.requestId,
        website: value.website,
        reason: value.reason,
        mode: value.mode,
        state: value.state,
        expiresAt: value.expiresAt,
        creating: value.creating,
        sourceGeneration: value.sourceGeneration,
        receiverEpoch: value.receiverEpoch,
        selection: value.selection === null ? null : parseFieldSelection(value.selection),
        selectionHash: value.selectionHash,
        binding: value.binding === null ? null : parseExtensionFillBinding(value.binding),
        rpcId: value.rpcId,
        accountHandle: value.accountHandle ?? null,
        allowanceRevision: value.allowanceRevision ?? null,
      });
    }
    if (
      new Set(record.operations.map((operation) => operation.id)).size !== record.operations.length
    )
      throw new Error("HOSTED_STATE_REFUSED");
    return record;
  }
  async #save(record: RecordState): Promise<void> {
    if (this.#retiredRecords.has(record)) throw new Error("HOSTED_STATE_RETIRED");
    if (new TextEncoder().encode(JSON.stringify(record)).length > 128_000)
      throw new Error("HOSTED_STATE_FULL");
    await this.runtime.storage.put(key(record.connection), structuredClone(record));
  }
  #contexts(record: RecordState): void {
    this.#showSessions(record);
    const receiver = record.receiver
      ? {
          offer: record.receiver.offer,
          fingerprint: record.receiver.fingerprint,
          owner_confirmed: record.receiver.owner_confirmed,
          receiver_confirmed: record.receiver.receiver_confirmed,
          ...(record.receiver.enrollment ? { enrollment: record.receiver.enrollment } : {}),
        }
      : null;
    const source = this.#sourceSocket(record) ? record.source!.value : null;
    // An operation that ended without an owner decision (expired, refused, needs_account,
    // source or receiver loss) must not keep its owner request pending: it would still count
    // against the room's pending and hourly request limits. The room ignores requests that are
    // no longer pending, so repeating this after hibernation changes nothing.
    for (const operation of record.operations) {
      if (terminal(operation.state) || operation.state === "ready")
        this.#waiters.get(operation)?.();
      if (
        terminal(operation.state) &&
        operation.state !== "denied" &&
        operation.requestId &&
        !this.#withdrawn.has(operation)
      ) {
        this.#withdrawn.add(operation);
        void this.hooks
          .decideRequest(record.connection, operation.requestId, "expired")
          .catch(() => {});
      }
    }
    const requests: HostedFillIntent[] = record.operations
      .filter((operation) => !terminal(operation.state) && !operation.creating)
      .map((operation) => ({
        ...this.#outcome(operation),
        ...(operation.accountHandle ? { account_handle: operation.accountHandle } : {}),
        ...(operation.allowanceRevision !== null
          ? { allowance_revision: operation.allowanceRevision }
          : {}),
        website: operation.website,
        reason: operation.reason,
        mode: operation.mode,
        fields: HOSTED_FIELD_MASKS[operation.mode],
        expires_at_ms: operation.expiresAt,
      }));
    for (const socket of this.hooks.owners(record.connection))
      this.#send(socket, {
        channel: HOSTED_CHANNEL,
        kind: "context",
        connection: record.connection,
        accountRevision: record.revision,
        receiver,
        source,
        fill_allowance: this.#allowance(record),
        requests,
        receipts: record.operations
          .filter(
            (operation) => terminal(operation.state) && operation.revision === record.revision,
          )
          .slice(-8)
          .map((operation) => this.#outcome(operation)),
      });
    if (receiver)
      this.#send(this.#receiver(record), {
        channel: HOSTED_CHANNEL,
        kind: "receiver.context",
        connection: record.connection,
        accountRevision: record.revision,
        receiver,
        source,
      });
  }
  #retireSource(record: RecordState): void {
    this.#routines.delete(record);
    if (record.source && !record.retiredSources.includes(record.source.value.generation)) {
      record.retiredSources.push(record.source.value.generation);
      // Keep the newest generations only: a page always opens a fresh random generation, so
      // the window fences replays of recent sources without ending the session at a cap.
      record.retiredSources.splice(0, record.retiredSources.length - MAX_RETIRED_SOURCES);
    }
    record.source = null;
  }
  async #sync(record: RecordState): Promise<void> {
    let changed = false;
    const connection = this.hooks.connection(record.connection);
    const invalid = !connection?.bound || connection.accountRevision !== record.revision;
    const receiverLost = record.receiver !== null && this.#receiver(record) === null;
    const sourceLost = record.source !== null && this.#sourceSocket(record) === null;
    if (invalid || receiverLost) {
      const socket = this.#receiver(record);
      this.#send(socket, {
        channel: HOSTED_CHANNEL,
        kind: "revoke",
        accountRevision: record.revision,
      });
      socket?.close(1000, "Receiver changed");
      changed =
        !!record.invitation ||
        !!record.receiver ||
        !!record.source ||
        record.discoveries.length > 0;
      record.invitation = null;
      record.receiver = null;
      this.#retireSource(record);
      record.discoveries = [];
      for (const operation of record.operations)
        if (!terminal(operation.state)) {
          this.#finish(operation, operation.state === "delivering" ? "input_unknown" : "refused");
          changed = true;
        }
      if (invalid) this.#sessions?.detach(record);
      if (connection && connection.accountRevision !== record.revision) {
        record.revision = connection.accountRevision;
        changed = true;
      }
    } else if (sourceLost) {
      this.#retireSource(record);
      changed = true;
      for (const operation of record.operations)
        if (
          !terminal(operation.state) &&
          (operation.state !== "pending" || operation.allowanceRevision !== null)
        )
          this.#finish(operation, operation.state === "delivering" ? "input_unknown" : "refused");
      // Withdraw receiver authority before waiting for storage; retain the recipient pairing.
      this.#contexts(record);
    }
    for (const pending of this.#reviews.values())
      if (pending.record === record && !this.#liveReview(record, pending)) pending.finish(false);
    const retry = this.#retries.get(record);
    if (retry && !this.#liveReview(record, retry)) this.#retries.delete(record);
    for (const pending of [...this.#accounts.values()])
      if (
        pending.connection === record.connection &&
        (!this.#valid(record) ||
          record.source !== pending.source ||
          this.#sourceSocket(record) !== pending.socket ||
          this.now() >= pending.deadline)
      )
        pending.finish({ state: "unavailable" });
    for (const operation of record.operations)
      if (!terminal(operation.state) && !this.#allowed(record, operation)) {
        this.#finish(operation, operation.state === "delivering" ? "input_unknown" : "refused");
        changed = true;
      }
    const now = this.now();
    if (record.invitation && now >= record.invitation.expiresAt) {
      record.invitation = null;
      changed = true;
    }
    // The receiver acknowledges its own key automatically once the code is accepted. One that
    // has not done so when the code's enrollment window closes never will: release it so the
    // agent sees confirmation_required (a fresh code) instead of waiting_confirmation forever.
    const enrollment = record.receiver?.enrollment;
    if (
      record.receiver &&
      !record.receiver.receiver_confirmed &&
      enrollment &&
      now >= enrollment.expires_at_ms
    ) {
      const socket = this.#receiver(record);
      this.#send(socket, {
        channel: HOSTED_CHANNEL,
        kind: "revoke",
        accountRevision: record.revision,
      });
      socket?.close(1000, "Enrollment expired");
      record.receiver = null;
      this.#retireSource(record);
      record.discoveries = [];
      changed = true;
    }
    const discoveries = record.discoveries.filter(
      (candidate) => now < candidate.discovery.expires_at_ms,
    );
    if (discoveries.length !== record.discoveries.length) {
      record.discoveries = discoveries;
      changed = true;
    }
    for (const operation of record.operations)
      if (
        !terminal(operation.state) &&
        (now >= operation.expiresAt ||
          (operation.binding && now >= operation.binding.expires_at_ms))
      ) {
        this.#finish(
          operation,
          operation.state === "delivering"
            ? "input_unknown"
            : operation.binding
              ? "refused"
              : "expired",
        );
        changed = true;
      }
    if (changed) {
      await this.#save(record);
      this.#contexts(record);
    }
  }

  async pair(connection: string): Promise<HostedPairResult> {
    try {
      return await this.#serializeEnrollment(connection, async (): Promise<HostedPairResult> => {
        const record = await this.#record(connection);
        if (!record || !this.#valid(record)) return { state: "unavailable" };
        await this.#sync(record);
        if (record.receiver)
          return {
            state: this.#paired(record) ? "paired" : "waiting_confirmation",
            fingerprint: record.receiver.fingerprint,
          };
        const grant = this.#grant(record);
        if (!grant) return { state: "confirmation_required" };
        if (!record.invitation?.grant || record.invitation.grant.id !== grant.id) {
          const alphabet = "abcdefghijklmnopqrstuvwxyz0123456789";
          const nonce = Array.from(
            this.random(22),
            (value) => alphabet[value % alphabet.length],
          ).join("");
          if (nonce.length !== 22) return { state: "unavailable" };
          const raw = `e.${connection.slice(2)}.${nonce}`;
          record.invitation = {
            hash: hashBytes(new TextEncoder().encode(raw)),
            raw,
            grant,
            expiresAt: grant.expires_at_ms,
          };
        }
        const invitation = record.invitation;
        await this.#save(record);
        return this.#valid(record) &&
          this.#grant(record)?.id === grant.id &&
          record.invitation === invitation &&
          invitation.raw
          ? {
              state: "waiting_browser",
              invitation: invitation.raw,
              expires_at_ms: invitation.expiresAt,
            }
          : { state: "unavailable" };
      });
    } catch {
      return { state: "unavailable" };
    }
  }
  async #enrollReceiver(
    socket: PairingSocket,
    command: { invitation: string; offer: unknown; version?: string },
  ): Promise<void> {
    const connection = "c." + command.invitation.split(".")[1];
    await this.#serializeEnrollment(connection, async () => {
      const attachment = this.#attachment(socket);
      if (
        socket.readyState !== 1 ||
        attachment?.role !== "hosted-receiver-pending" ||
        !integer(attachment.expiresAt) ||
        this.now() >= attachment.expiresAt
      )
        throw new Error("RECEIVER_REFUSED");
      const record = await this.#record(connection);
      const invitation = record?.invitation;
      const grant = record ? this.#grant(record) : null;
      if (
        !record ||
        !this.#valid(record) ||
        socket.readyState !== 1 ||
        this.now() >= attachment.expiresAt ||
        record.receiver ||
        !invitation?.grant ||
        !grant ||
        invitation.grant.id !== grant.id ||
        this.now() >= invitation.expiresAt ||
        invitation.hash !== hashBytes(new TextEncoder().encode(command.invitation))
      )
        throw new Error("RECEIVER_REFUSED");
      const offer = parseExtensionReceiverOffer(command.offer);
      const fingerprint = extensionReceiverFingerprint(offer);
      const enrollment = parseHostedEnrollmentReceipt({
        ...grant,
        receiver_fingerprint: fingerprint,
        accepted_at_ms: this.now(),
      });
      // Spend the one-code authority durably before any recipient can become pinned.
      record.spentEnrollmentId = grant.id;
      record.invitation = null;
      await this.#save(record);
      if (
        !this.#valid(record) ||
        record.revision !== grant.account_revision ||
        socket.readyState !== 1 ||
        this.now() >= grant.expires_at_ms ||
        this.hooks.enrollment?.(connection)?.id !== grant.id
      )
        throw new Error("RECEIVER_REFUSED");
      const socketId = crypto.randomUUID();
      record.retiredSources = [];
      const receiver: Receiver = {
        offer,
        fingerprint,
        owner_confirmed: true,
        receiver_confirmed: false,
        enrollment,
        socketId,
      };
      // Commit the candidate without making it visible to live-socket authority checks yet.
      await this.#save({ ...record, receiver });
      if (this.#retiredRecords.has(record)) {
        await this.runtime.storage.delete(key(connection));
        throw new Error("HOSTED_STATE_RETIRED");
      }
      if (
        !this.#valid(record) ||
        record.revision !== grant.account_revision ||
        record.spentEnrollmentId !== grant.id ||
        record.receiver ||
        socket.readyState !== 1 ||
        this.now() >= grant.expires_at_ms ||
        this.hooks.enrollment?.(connection)?.id !== grant.id
      ) {
        // A reset or socket loss may have overtaken the candidate write. Preserve the latest state.
        await this.#save(record);
        throw new Error("RECEIVER_REFUSED");
      }
      record.receiver = receiver;
      socket.serializeAttachment({
        role: "hosted-receiver",
        connection,
        accountRevision: record.revision,
        receiverEpoch: offer.receiver_epoch,
        version: command.version ?? null,
        socketId,
      });
      this.#contexts(record);
    });
  }
  async receiverMessage(socket: PairingSocket, raw: unknown): Promise<void> {
    try {
      if (typeof raw === "string") {
        if (new TextEncoder().encode(raw).length > HOSTED_MAX_FRAME_BYTES)
          throw new Error("FRAME_REFUSED");
        raw = JSON.parse(raw);
      }
      const command = parseHostedReceiverCommand(raw);
      const attachment = this.#attachment(socket);
      if (socket.readyState !== 1 || !this.ownsSocket(socket)) return;
      if (command.kind === "receiver.hello") {
        await this.#enrollReceiver(socket, command);
        return;
      }
      if (
        attachment.role !== "hosted-receiver" ||
        command.accountRevision !== attachment.accountRevision
      )
        return;
      const record = await this.#record(attachment.connection, false);
      if (
        !record ||
        !this.#valid(record) ||
        this.#receiver(record) !== socket ||
        command.accountRevision !== record.revision
      )
        return;
      if (command.kind === "ping") {
        this.#send(socket, {
          channel: HOSTED_CHANNEL,
          kind: "pong",
          accountRevision: record.revision,
        });
        return;
      }
      if (command.kind === "receiver.confirm") {
        const enrollment = record.receiver!.enrollment;
        if (
          command.fingerprint !== record.receiver!.fingerprint ||
          (enrollment && this.now() >= enrollment.expires_at_ms)
        )
          return;
        record.receiver = { ...record.receiver!, receiver_confirmed: true };
        await this.#save(record);
        if (this.#valid(record) && this.#receiver(record) === socket) this.#contexts(record);
        return;
      }
      const waiting = this.#receiverQueries.get(command.id);
      if (
        waiting &&
        waiting.connection === record.connection &&
        waiting.revision === record.revision &&
        waiting.socketId === record.receiver!.socketId &&
        this.now() < waiting.deadline
      ) {
        waiting.finish(parseHostedReceiverResult(command.result));
        return;
      }
      const operation = record.operations.find((value) => value.rpcId === command.id);
      if (!operation || !operation.binding) return;
      const result = parseHostedReceiverResult(command.result);
      if (operation.state === "preparing") {
        if (!("prepared" in result) || !this.#current(record, operation, "preparing")) {
          this.#finish(operation, "refused");
          await this.#save(record);
          this.#contexts(record);
          return;
        }
        operation.state = "releasing";
        operation.rpcId = null;
        await this.#save(record);
        if (!this.#current(record, operation, "releasing")) {
          await this.#sync(record);
          return;
        }
        this.#send(this.#sourceSocket(record), {
          channel: HOSTED_CHANNEL,
          kind: "release",
          accountRevision: record.revision,
          binding: operation.binding,
        });
      } else if (operation.state === "delivering") {
        if (!("state" in result) || !this.#current(record, operation, "delivering")) {
          this.#finish(operation, "input_unknown");
        } else {
          const expected = roles.filter(
            (_, index) => (HOSTED_FIELD_MASKS[operation.mode] & (1 << index)) !== 0,
          );
          this.#finish(
            operation,
            result.state === "filled" &&
              !identical([...result.fields_filled].sort(), [...expected].sort())
              ? "input_unknown"
              : result.state,
          );
        }
        await this.#save(record);
        if (this.#outcome(operation).state === "filled")
          this.#notifyRoutine(record, operation, "fill_completed");
        this.#contexts(record);
      }
    } catch {
      socket.close(1008, "Receiver refused");
      await this.closed(socket).catch(() => {});
    }
  }

  /** Shared, ephemeral receiver requests. Only fields() may retain validated discovery results. */
  async #queryReceiver(
    connection: string,
    website: string,
    point?: HostedTeachingPoint,
    decision?: { review_id: string; approved: boolean; share?: true },
  ) {
    if (!validOrigin(website)) return null;
    const record = await this.#record(connection, false);
    if (!record || !this.#paired(record) || this.#receiverQueries.size >= 32) return null;
    const socket = this.#receiver(record)!;
    const source = record.source,
      owner = this.#sourceSocket(record);
    if (
      point?.review &&
      (!source || !owner || !this.hooks.owner(owner)?.sourceLive || this.#allowance(record))
    )
      return null;
    const id = crypto.randomUUID();
    const revision = record.revision,
      socketId = record.receiver!.socketId,
      deadline = this.now() + 5_000;
    const result = await this.#awaitQuery<PendingReceiverQuery, HostedReceiverResult | null>(
      this.#receiverQueries,
      id,
      socket,
      {
        channel: HOSTED_CHANNEL,
        ...(decision
          ? { kind: "teach.resolve", ...decision }
          : point
            ? { kind: "teach", point }
            : { kind: "discover", ...this.#retry(record, website) }),
        accountRevision: revision,
        id,
        website,
        expires_at_ms: deadline,
      },
      5_000,
      null,
      (finish) => ({ connection, revision, socketId, deadline, finish }),
    );
    if (!result) return null;
    await this.#sync(record);
    // Recheck synchronously at each use, including after any storage write.
    const current = () =>
      this.now() < deadline &&
      this.#paired(record) &&
      record.revision === revision &&
      record.receiver?.socketId === socketId;
    return { id, record, result, current, source, owner, socketId, revision };
  }
  async teach(
    connection: string,
    website: string,
    point: HostedTeachingPoint,
  ): Promise<HostedTeachingResult> {
    try {
      const proposal = parseHostedTeachingPoint(point);
      const deadline = this.now() + 30_000;
      const query = await this.#queryReceiver(connection, website, proposal);
      if (!query?.current() || !("highlighted" in query.result)) return { state: "unavailable" };
      if (!proposal.review) return { state: "highlighted" };
      const { id, record, owner, source, socketId, revision } = query;
      if (!owner || !source) return { state: "unavailable" };
      const scope = { source, socket: owner, socketId, revision, website, deadline };
      if (
        !this.#liveReview(record, scope) ||
        this.#reviews.size >= 32 ||
        [...this.#reviews.values()].some((p) => p.record === record)
      )
        return { state: "unavailable" };
      this.#retries.delete(record);
      const decision = await this.#awaitQuery(
        this.#reviews,
        id,
        owner,
        {
          channel: HOSTED_CHANNEL,
          kind: "teach.review",
          accountRevision: revision,
          id,
          website,
          source_generation: source.value.generation,
          expires_at_ms: deadline,
        },
        deadline - this.now(),
        false as boolean | "share",
        (finish) => ({ ...scope, record, finish }),
      );
      if (record.receiver?.socketId !== socketId) return { state: "unavailable" };
      const approved = !!decision && !!this.#liveReview(record, scope);
      const confirmed = await this.#queryReceiver(connection, website, undefined, {
        review_id: id,
        approved,
        ...(approved && decision === "share" ? { share: true } : {}),
      });
      if (
        !approved ||
        !confirmed?.current() ||
        !("reviewed" in confirmed.result) ||
        !this.#liveReview(record, scope)
      )
        return { state: "unavailable" };
      if (decision === "share" && confirmed.result.pattern) {
        try {
          this.hooks.collectPattern?.(confirmed.result.pattern);
        } catch {
          // Optional contributions must never interrupt a retry or produce a diagnostic with field data.
        }
      }
      this.#retries.set(record, {
        ...scope,
        id,
        deadline: this.now() + 30_000,
        prior: new Set(record.operations.map((op) => op.id)),
      });
      return { state: "retry_allowed" };
    } catch {
      return { state: "unavailable" };
    }
  }
  async fields(connection: string, website: string): Promise<HostedFieldsResult> {
    try {
      const query = await this.#queryReceiver(connection, website);
      if (!query?.current() || !("candidates" in query.result)) return { state: "unavailable" };
      const { record, result: parsed } = query;
      if (
        parsed.candidates.some(
          (candidate) =>
            // The common parser has already bound the target to the final chain entry.
            candidate.discovery.top_origin !== website ||
            candidate.discovery.expires_at_ms <= this.now(),
        )
      )
        return { state: "unavailable" };
      const limit = this.now() + HOSTED_DISCOVERY_MS;
      record.discoveries = parsed.candidates.map((candidate) => ({
        ...candidate,
        discovery: {
          ...candidate.discovery,
          expires_at_ms: Math.min(candidate.discovery.expires_at_ms, limit),
        },
      }));
      await this.#save(record);
      if (!query.current()) return { state: "unavailable" };
      return {
        state: "ready",
        candidates: structuredClone(record.discoveries.map((candidate) => candidate.discovery)),
      };
    } catch {
      return { state: "unavailable" };
    }
  }
  #fingerprint(command: HostedFillCommand, revision: number): string {
    return hashBytes(
      metadataBytes({
        website: command.website,
        mode: command.mode,
        reason: command.reason ?? "",
        ...(command.account_handle ? { account_handle: command.account_handle } : {}),
        revision,
      }),
    );
  }
  #select(
    record: RecordState,
    operation: Operation,
    raw: FieldSelection,
  ): { selection: FieldSelection; target: HostedDiscoveryCandidate["target"] } | null {
    try {
      const selection = parseFieldSelection(raw);
      const matches = record.discoveries.filter(
        (candidate) =>
          candidate.discovery.discovery_id === selection.discovery_id &&
          candidate.discovery.top_origin === operation.website &&
          candidate.discovery.expires_at_ms > this.now() &&
          candidate.discovery.frames.some((frame) => frame.frame_handle === selection.frame_handle),
      );
      if (matches.length !== 1) return null;
      const frame = matches[0]!.discovery.frames.find(
        (frame) => frame.frame_handle === selection.frame_handle,
      )!;
      const expected = roles.filter(
        (_, index) => (HOSTED_FIELD_MASKS[operation.mode] & (1 << index)) !== 0,
      );
      if (
        !identical(selection.fields.map((field) => field.role).sort(), [...expected].sort()) ||
        selection.fields.some(
          (field) =>
            !frame.fields.some(
              (candidate) =>
                candidate.field_handle === field.field_handle &&
                candidate.role_hints.includes(field.role),
            ),
        )
      )
        return null;
      return { selection, target: matches[0]!.target };
    } catch {
      return null;
    }
  }
  async fill(command: HostedFillCommand): Promise<HostedFillOutcome> {
    const id = command?.idempotency_key;
    try {
      if (
        !isCanonicalUuid(id) ||
        !connectionId(command.connection) ||
        !validOrigin(command.website) ||
        !Object.hasOwn(HOSTED_FIELD_MASKS, command.mode) ||
        (command.account_handle !== undefined && !isCanonicalUuid(command.account_handle)) ||
        (command.reason !== undefined &&
          (typeof command.reason !== "string" ||
            command.reason.length > 200 ||
            /[\u0000-\u001f]/.test(command.reason)))
      )
        return this.#failure(id, "refused");
      const record = await this.#record(command.connection);
      if (!record) return this.#failure(id, "unavailable");
      let operation = record.operations.find((value) => value.id === id);
      if (operation) {
        if (operation.fingerprint !== this.#fingerprint(command, operation.revision))
          return { ...this.#outcome(operation), state: "conflict", fields_filled: [] };
        if (
          operation.selectionHash &&
          command.selection &&
          operation.selectionHash !== selectionHash(parseFieldSelection(command.selection))
        )
          return { ...this.#outcome(operation), state: "conflict", fields_filled: [] };
        if (operation.state !== "ready") return this.#outcome(operation);
        if (!command.selection) return this.#outcome(operation);
        if (!this.#current(record, operation, "ready")) {
          await this.#sync(record);
          return this.#outcome(operation);
        }
        const selected = this.#select(record, operation, command.selection);
        if (!selected)
          return { ...this.#outcome(operation), state: "needs_fields", fields_filled: [] };
        const now = this.now();
        const scope = this.#manualScope(operation);
        operation.binding = parseExtensionFillBinding({
          version: 1,
          purpose: "extension_fill",
          connection: record.connection,
          source_generation: record.source!.value.generation,
          receiver_epoch: record.receiver!.offer.receiver_epoch,
          operation_id: id,
          request_id: operation.requestId,
          target: selected.target,
          ...(scope ? { [scope]: true } : {}),
          fields: HOSTED_FIELD_MASKS[operation.mode],
          issued_at_ms: now,
          expires_at_ms: Math.min(
            now + 5_000,
            operation.expiresAt,
            operation.allowanceRevision === null
              ? Infinity
              : (this.#allowance(record)?.expires_at_ms ?? Infinity),
          ),
        });
        operation.selection = selected.selection;
        operation.selectionHash = selectionHash(selected.selection);
        operation.state = "preparing";
        operation.rpcId = crypto.randomUUID();
        await this.#save(record);
        if (!this.#current(record, operation, "preparing")) {
          await this.#sync(record);
          return this.#outcome(operation);
        }
        this.#send(this.#receiver(record), {
          channel: HOSTED_CHANNEL,
          kind: "prepare",
          ...this.#retry(record, operation.website, operation),
          accountRevision: record.revision,
          id: operation.rpcId,
          binding: operation.binding,
          selection: operation.selection,
        });
        this.#contexts(record);
        return this.#outcome(operation);
      }
      if (!this.#paired(record) || !receiverSupported(this.#version(record)))
        return this.#failure(id, "unavailable");
      const access = this.#sessions?.access(record, command.website);
      if (access === "blocked") return this.#failure(id, "refused");
      if (
        !record.discoveries.some(
          (candidate) =>
            candidate.discovery.top_origin === command.website &&
            candidate.discovery.expires_at_ms > this.now(),
        )
      )
        return this.#failure(id, "needs_fields");
      const now = this.now();
      record.operations = record.operations.filter(
        (value) =>
          !terminal(value.state) || value.expiresAt + FINISHED_OPERATION_RETENTION_MS > now,
      );
      if (
        record.operations.length >= MAX_OPERATIONS ||
        record.operations.filter((value) => !terminal(value.state)).length >= 3
      )
        return this.#failure(id, "refused");
      const allowance =
        access === "manual" || this.#manualScope(command) ? null : this.#allowance(record);
      if (allowance && !this.#sourceSocket(record)) return this.#failure(id, "unavailable");
      operation = {
        id,
        fingerprint: this.#fingerprint(command, record.revision),
        revision: record.revision,
        requestId: "",
        website: command.website,
        reason: command.reason ?? "",
        mode: command.mode,
        state: "pending",
        expiresAt: Math.min(this.now() + HOSTED_INTENT_MS, allowance?.expires_at_ms ?? Infinity),
        creating: true,
        sourceGeneration: null,
        receiverEpoch: null,
        selection: null,
        selectionHash: null,
        binding: null,
        rpcId: null,
        accountHandle: command.account_handle ?? null,
        allowanceRevision: allowance?.revision ?? null,
      };
      record.operations.push(operation);
      await this.#save(record);
      if (!this.#valid(record) || !this.#paired(record) || !this.#allowed(record, operation)) {
        await this.#sync(record);
        return this.#outcome(operation);
      }
      const request = await this.hooks.createRequest(
        record.connection,
        operation.website,
        operation.reason,
        operation.allowanceRevision ?? undefined,
      );
      if (
        !this.#valid(record) ||
        !this.#paired(record) ||
        !this.#allowed(record, operation) ||
        terminal(operation.state)
      ) {
        await this.#sync(record);
        return this.#outcome(operation);
      }
      if (
        !request ||
        !requestId(request.id) ||
        !integer(request.expires_at_ms) ||
        request.expires_at_ms <= this.now()
      )
        this.#finish(operation, "refused");
      else {
        operation.requestId = request.id;
        operation.expiresAt = Math.min(operation.expiresAt, request.expires_at_ms);
        operation.creating = false;
      }
      await this.#save(record);
      await this.#sync(record);
      this.#contexts(record);
      return this.#outcome(operation);
    } catch {
      return this.#failure(id, "unavailable");
    }
  }
  async ownerMessage(socket: PairingSocket, raw: HostedOwnerCommand): Promise<void> {
    try {
      const command = parseHostedOwnerCommand(raw);
      const admitted = this.hooks.owner(socket);
      if (!admitted || admitted.accountRevision !== command.accountRevision) return;
      const record = await this.#record(admitted.connection, command.kind !== "context");
      const current = this.hooks.owner(socket);
      if (
        !current ||
        current.connection !== admitted.connection ||
        current.accountRevision !== command.accountRevision
      )
        return;
      if (!record) {
        if (command.kind === "context")
          this.#send(socket, {
            channel: HOSTED_CHANNEL,
            kind: "context",
            connection: admitted.connection,
            accountRevision: admitted.accountRevision,
            receiver: null,
            source: null,
            requests: [],
          });
        return;
      }
      if (command.kind === "teach.decision") {
        const pending = this.#reviews.get(command.id);
        if (
          pending &&
          pending.record === record &&
          pending.socket === socket &&
          pending.revision === command.accountRevision &&
          current.bound &&
          current.unlocked &&
          this.#liveReview(record, pending)
        )
          pending.finish(command.approved && command.share === true ? "share" : command.approved);
        return;
      }
      if (command.kind === "accounts.result") {
        const pending = this.#accounts.get(command.id);
        if (
          pending &&
          pending.connection === record.connection &&
          pending.revision === record.revision &&
          pending.socket === socket &&
          pending.source === record.source &&
          this.#sourceSocket(record) === socket &&
          this.now() < pending.deadline
        )
          pending.finish(parseHostedAccountsResult(command.result));
        return;
      }
      if (command.kind === "context") {
        this.#contexts(record);
        return;
      }
      if (!this.#valid(record) || record.revision !== command.accountRevision || !current.bound)
        return;
      if (command.kind === "receiver.approve") {
        if (!record.receiver || command.fingerprint !== record.receiver.fingerprint) return;
        record.receiver = { ...record.receiver, owner_confirmed: true };
        await this.#save(record);
        if (this.#valid(record)) this.#contexts(record);
        return;
      }
      if (command.kind === "source.open") {
        if (!current.unlocked || !this.#paired(record)) return;
        const source = parseHostedSource(command.source),
          socketId = this.#socketId(socket);
        if (
          record.source &&
          (record.source.socketId !== socketId || !identical(record.source.value, source))
        )
          return;
        if (!record.source && record.retiredSources.includes(source.generation)) return;
        record.source = { value: source, socketId };
        await this.#save(record);
        if (this.#valid(record) && this.#sourceSocket(record) === socket)
          await this.policyChanged(record.connection);
        else await this.#sync(record);
        return;
      }
      if (command.kind === "source.close") {
        if (
          record.source?.socketId !== this.#socketId(socket) ||
          record.source.value.generation !== command.generation
        )
          return;
        this.#retireSource(record);
        for (const op of record.operations)
          if (!terminal(op.state) && (op.state !== "pending" || op.allowanceRevision !== null))
            this.#finish(op, op.state === "delivering" ? "input_unknown" : "refused");
        this.#contexts(record);
        await this.#save(record);
        return;
      }
      const operation = record.operations.find((value) => value.id === command.operation_id);
      if (!operation || terminal(operation.state) || operation.creating) return;
      if (command.kind === "fill.account_required") {
        if (
          this.#sourceSocket(record) !== socket ||
          !current.unlocked ||
          !this.#allowed(record, operation) ||
          operation.state !== "pending"
        )
          return;
        this.#finish(operation, "needs_account");
        await this.#save(record);
        this.#contexts(record);
        return;
      }
      if (command.kind === "fill.deny") {
        if (operation.allowanceRevision !== null) return;
        this.#finish(operation, operation.state === "delivering" ? "input_unknown" : "denied");
        await this.#save(record);
        await this.hooks.decideRequest(record.connection, operation.requestId, "denied");
        this.#contexts(record);
        return;
      }
      if (this.#sourceSocket(record) !== socket || !current.unlocked) return;
      // Approval and signed release need a live source lease, checked now, not by an alarm.
      if (
        (command.kind === "fill.ready" || command.kind === "source.delivery") &&
        !current.sourceLive
      )
        return;
      if (command.kind === "fill.ready") {
        if (
          operation.state !== "pending" ||
          this.now() >= operation.expiresAt ||
          !this.#allowed(record, operation) ||
          (operation.allowanceRevision === null
            ? command.allowance_revision !== undefined
            : command.allowance_revision !== operation.allowanceRevision)
        )
          return;
        operation.state = "ready";
        operation.sourceGeneration = record.source!.value.generation;
        operation.receiverEpoch = record.receiver!.offer.receiver_epoch;
        await this.#save(record);
        // Recheck the lease after the awaited save: nothing is approved yet, so a lapse refuses
        // and the saved readiness is replaced by the terminal refusal.
        if (this.#current(record, operation, "ready") && !this.hooks.owner(socket)?.sourceLive) {
          this.#finish(operation, "refused");
          await this.#save(record);
          this.#contexts(record);
          return;
        }
        if (!this.#current(record, operation, "ready")) {
          await this.#sync(record);
          return;
        }
        await this.hooks.decideRequest(record.connection, operation.requestId, "approve");
        if (!this.#current(record, operation, "ready")) await this.#sync(record);
        else {
          this.#contexts(record);
          this.#notifyRoutine(record, operation, "fill_ready");
        }
        return;
      }
      if (command.kind === "source.delivery") {
        if (!this.#current(record, operation, "releasing") || !operation.binding) return;
        const delivery = parseSignedExtensionDelivery(command.delivery);
        if (
          !identical(delivery.body.binding, operation.binding) ||
          delivery.body.recipient_public_key !== record.receiver!.offer.recipient_public_key ||
          !verifyMetadata(record.source!.value.signing_key, delivery.body, delivery.signature)
        ) {
          this.#finish(operation, "refused");
          await this.#save(record);
          this.#contexts(record);
          return;
        }
        operation.state = "delivering";
        operation.rpcId = crypto.randomUUID();
        await this.#save(record);
        // Recheck the lease after the awaited save: nothing has been sent yet, so a lapse refuses.
        if (
          this.#current(record, operation, "delivering") &&
          !this.hooks.owner(socket)?.sourceLive
        ) {
          this.#finish(operation, "refused");
          await this.#save(record);
          this.#contexts(record);
          return;
        }
        if (!this.#current(record, operation, "delivering")) {
          await this.#sync(record);
          return;
        }
        // The last lease check and durable reservation precede dispatch without an await.
        let cleanup;
        try {
          cleanup = this.#sessions?.issue(
            record,
            operation.website,
            record.receiver!.offer.receiver_epoch,
            operation.binding.expires_at_ms,
          );
        } catch {
          this.#finish(operation, "refused");
          await this.#save(record);
          this.#contexts(record);
          return;
        }
        this.#send(this.#receiver(record), {
          channel: HOSTED_CHANNEL,
          kind: "deliver",
          ...(cleanup ? { cleanup } : {}),
          accountRevision: record.revision,
          id: operation.rpcId,
          binding: operation.binding,
          delivery,
        });
        this.#contexts(record);
      }
    } catch {
      /* Foreign data and storage failures never produce a credential-bearing diagnostic. */
    }
  }
  async closed(socket: PairingSocket): Promise<void> {
    const attachment = this.#attachment(socket);
    for (const pending of this.#reviews.values())
      if (pending.socket === socket || pending.socketId === attachment?.socketId)
        pending.finish(false);
    for (const pending of [...this.#accounts.values()])
      if (pending.socket === socket) pending.finish({ state: "unavailable" });
    // Owner-page and unpaired sockets carry no receiver id, and receiver sockets carry no
    // source id. Compare only ids the closing socket actually holds: an absent id must never
    // match a connection that simply has no receiver or source yet.
    const receiverSocket = isCanonicalUuid(attachment?.socketId) ? attachment.socketId : null;
    const sourceSocket = isCanonicalUuid(attachment?.hostedSourceSocketId)
      ? attachment.hostedSourceSocketId
      : null;
    if (!receiverSocket && !sourceSocket) return;
    const index = await this.#indexValues();
    if (!index) return;
    for (const connection of index) {
      const record = await this.#record(connection, false);
      if (!record) continue;
      if (receiverSocket && record.receiver?.socketId === receiverSocket) {
        record.receiver = null;
        this.#retireSource(record);
        record.invitation = null;
        record.discoveries = [];
        for (const op of record.operations)
          if (!terminal(op.state))
            this.#finish(op, op.state === "delivering" ? "input_unknown" : "refused");
        await this.#save(record);
        this.#contexts(record);
      } else if (sourceSocket && record.source?.socketId === sourceSocket) {
        this.#retireSource(record);
        for (const op of record.operations)
          if (!terminal(op.state) && (op.state !== "pending" || op.allowanceRevision !== null))
            this.#finish(op, op.state === "delivering" ? "input_unknown" : "refused");
        this.#contexts(record);
        await this.#save(record);
      }
    }
    for (const pending of [...this.#receiverQueries.values()])
      if (receiverSocket && pending.socketId === receiverSocket) pending.finish(null);
  }
  async invalidate(connection: string): Promise<void> {
    for (const pending of this.#reviews.values())
      if (pending.record.connection === connection) pending.finish(false);
    for (const pending of [...this.#accounts.values()])
      if (pending.connection === connection) pending.finish({ state: "unavailable" });
    const record = await this.#record(connection, false);
    if (!record) return;
    const socket = this.#receiver(record);
    this.#send(socket, {
      channel: HOSTED_CHANNEL,
      kind: "revoke",
      accountRevision: record.revision,
    });
    socket?.close(1000, "Connection changed");
    record.invitation = null;
    record.receiver = null;
    this.#retireSource(record);
    record.discoveries = [];
    for (const op of record.operations)
      if (!terminal(op.state))
        this.#finish(op, op.state === "delivering" ? "input_unknown" : "refused");
    const current = this.hooks.connection(connection);
    if (!current || current.accountRevision !== record.revision) this.#sessions?.detach(record);
    if (current) record.revision = current.accountRevision;
    await this.#save(record);
    this.#contexts(record);
    for (const pending of [...this.#receiverQueries.values()])
      if (pending.connection === connection) pending.finish(null);
  }
  async #forget(connection: string, index: string[]): Promise<void> {
    if (this.#retiring.has(connection)) return;
    this.#retiring.add(connection);
    try {
      this.#sessions?.detachConnection(connection);
      for (const pending of [...this.#accounts.values()])
        if (pending.connection === connection) pending.finish({ state: "unavailable" });
      for (const pending of [...this.#receiverQueries.values()])
        if (pending.connection === connection) pending.finish(null);
      for (const socket of this.runtime.sockets()) {
        const attachment = this.#attachment(socket);
        if (attachment?.role === "hosted-receiver" && attachment.connection === connection) {
          this.#send(socket, {
            channel: HOSTED_CHANNEL,
            kind: "revoke",
            accountRevision: attachment.accountRevision,
          });
          socket.close(1000, "Connection retired");
        }
      }
      const loading = this.#records.get(connection);
      this.#records.delete(connection);
      const record = loading ? await loading : null;
      if (record) {
        this.#retiredRecords.add(record);
        for (const op of record.operations) this.#waiters.get(op)?.();
      }
      await this.runtime.storage.delete(key(connection));
      const position = index.indexOf(connection);
      if (position !== -1) index.splice(position, 1);
      try {
        await this.runtime.storage.put(INDEX, [...index]);
      } catch (error) {
        if (!index.includes(connection)) index.push(connection);
        throw error;
      }
    } finally {
      this.#retiring.delete(connection);
    }
  }
  async sweep(): Promise<void> {
    this.#sessions?.prune();
    const now = this.now();
    for (const pending of [...this.#accounts.values()])
      if (now >= pending.deadline) pending.finish({ state: "unavailable" });
    for (const socket of this.runtime.sockets()) {
      const attachment = this.#attachment(socket);
      if (
        attachment?.role === "hosted-receiver-pending" &&
        integer(attachment.expiresAt) &&
        now >= attachment.expiresAt
      )
        socket.close(1008, "Receiver hello expired");
    }
    const index = await this.#indexValues();
    if (index)
      for (const connection of [...index]) {
        if (this.hooks.connection(connection) === null) await this.#forget(connection, index);
        else await this.#record(connection, false);
      }
    for (const pending of [...this.#receiverQueries.values()])
      if (now >= pending.deadline) pending.finish(null);
  }
  async nextDeadline(): Promise<number | null> {
    const times: number[] = [...this.#accounts.values()].map((value) => value.deadline);
    const retireAt = this.#sessions?.nextExpiry();
    if (retireAt) times.push(retireAt);
    for (const socket of this.runtime.sockets()) {
      const attachment = this.#attachment(socket);
      if (
        socket.readyState === 1 &&
        attachment?.role === "hosted-receiver-pending" &&
        integer(attachment.expiresAt)
      )
        times.push(attachment.expiresAt);
    }
    const index = await this.#indexValues();
    if (index)
      for (const connection of index) {
        const record = await this.#record(connection, false);
        if (!record) continue;
        if (record.invitation) times.push(record.invitation.expiresAt);
        const allowance = this.#allowance(record);
        if (allowance?.expires_at_ms) times.push(allowance.expires_at_ms);
        for (const candidate of record.discoveries) times.push(candidate.discovery.expires_at_ms);
        for (const op of record.operations)
          if (!terminal(op.state)) times.push(op.binding?.expires_at_ms ?? op.expiresAt);
      }
    for (const pending of this.#receiverQueries.values()) times.push(pending.deadline);
    return times.length ? Math.max(this.now() + 1, Math.min(...times)) : null;
  }
}
