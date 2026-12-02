import {
  type DiscoveryAuthorizationBinding,
  type DiscoveryOutput,
  ERROR_CODES,
  type ErrorCode,
  isCanonicalUuid,
  type ManagedPeerMessage,
  managedScopeDigest,
  matchManagedReply,
  parseDiscoveryAuthorization,
  parseDiscoveryOutput,
  type RequestScope,
  sanitizeDiscoveryItemName,
  SecretBytes,
  type SignedDiscoveryAuthorizationRequest,
} from "@salir/gbb-common/browser";

import { ReceiverItemDiscovery } from "./discovery.ts";

type FixedBinding = Pick<
  DiscoveryAuthorizationBinding,
  | "authority_id"
  | "user_id"
  | "connection_id"
  | "receiver_epoch"
  | "enrollment_ref"
  | "generation"
  | "peer_fingerprint"
  | "profile"
>;
interface Options {
  readonly binding: FixedBinding;
  readonly authorityPublicKey: string;
  readonly sign: (body: unknown) => string;
  readonly send: (message: ManagedPeerMessage) => void;
  readonly live: () => boolean;
  readonly checkpointReady: () => boolean;
  /** Worker-local references only; never serialized or retained as a host-side value dictionary. */
  readonly heldCredentials: () => Iterable<SecretBytes>;
  readonly fault: () => void;
  readonly now?: () => number;
}
type Decision = "active" | "disabled" | "limited" | "unavailable";
interface Task {
  id: string;
  scope: Readonly<RequestScope>;
  revision: number;
  kind: "search" | "release";
  deadline: number;
  done: boolean;
  sent: boolean;
  abort: AbortController;
  timer: ReturnType<typeof setTimeout>;
  result?: DiscoveryOutput;
  credential?: SecretBytes | undefined;
  code?: ErrorCode;
  authorizationExpiresAt?: number;
  failed?: ((code: ErrorCode) => void) | undefined;
  challenge?:
    | {
        request: SignedDiscoveryAuthorizationRequest;
        expected: DiscoveryAuthorizationBinding;
        resolve: (result: Decision) => void;
        reject: (error: Error) => void;
      }
    | undefined;
  wire?:
    | {
        request: ManagedPeerMessage;
        resolve: (message: ManagedPeerMessage) => void;
        reject: (error: Error) => void;
      }
    | undefined;
}
export interface DiscoveryTaskPoll {
  readonly state: "pending" | "complete" | "error";
  readonly check?: SignedDiscoveryAuthorizationRequest;
  readonly result?: DiscoveryOutput;
  readonly code?: ErrorCode;
  readonly peer_cleanup?: "not_requested" | "unknown";
}
function refused(code: ErrorCode): never {
  throw new Error(code);
}
function errorCode(error: unknown): ErrorCode {
  return error instanceof Error && ERROR_CODES.includes(error.message as ErrorCode)
    ? (error.message as ErrorCode)
    : "FEATURE_UNAVAILABLE";
}

/** Receiver-owned tasks. The host relays signed metadata challenges; it never receives raw mappings. */
export class ManagedDiscoveryTasks {
  #options: Options;
  #items: ReceiverItemDiscovery;
  #tasks = new Map<string, Task>();
  #seen = new Set<string>();
  #closed = false;
  #supported = false;
  constructor(options: Options) {
    this.#options = { ...options, binding: Object.freeze({ ...options.binding }) };
    this.#items = new ReceiverItemDiscovery(options.binding, {
      now: () => this.#now(),
      policy: {
        inspect: async (scope, check) => {
          const task = this.#task(scope, check.request_id);
          const decision = await this.#check(
            task,
            task.kind === "search" ? "negotiate" : "release",
          );
          return {
            active: decision === "active" || decision === "disabled",
            opted_in: decision === "active",
            capability: "managed-discovery-v1",
            revision: task.revision,
          };
        },
      },
      quota: {
        reserve: async ({ scope, request_id }) => {
          const decision = await this.#check(this.#task(scope, request_id), "search");
          return decision === "active"
            ? "reserved"
            : decision === "limited"
              ? "limited"
              : "unavailable";
        },
      },
      provider: {
        search: async (scope, request) => {
          const task = this.#task(scope, request.request_id);
          await this.#rpc(task, {
            ...this.#base(task),
            kind: "capabilities-request",
            nonce: crypto.randomUUID(),
          });
          await this.#require(task, "search");
          this.#supported = true;
          const reply = await this.#rpc(task, {
            ...this.#base(task),
            kind: "credential-discover",
            query: request.query,
            limit: request.limit,
          });
          await this.#require(task, "search");
          if (reply.kind !== "credential-discover-response") refused("PROTOCOL_ERROR");
          if (reply.status === "locked")
            return { status: "locked", errorCode: "USER_CLIENT_LOCKED" };
          if (reply.status !== "ok")
            return { status: "unsupported", errorCode: "FEATURE_UNAVAILABLE" };
          return {
            status: "ok",
            items: reply.items.map((item) => ({
              internalItemId: item.id,
              name: item.name,
              hosts: [...item.hosts],
            })),
            truncated: reply.truncated,
          };
        },
      },
    });
  }
  #now() {
    return (this.#options.now ?? Date.now)();
  }
  get available() {
    return !this.#closed && this.#supported && this.#options.live();
  }
  #task(scope: RequestScope, id: string) {
    const task = this.#tasks.get(id);
    if (this.#closed || !task || managedScopeDigest(scope) !== managedScopeDigest(task.scope))
      refused("GRANT_GONE");
    return task;
  }
  #active(task: Task) {
    if (
      this.#closed ||
      task.done ||
      task.abort.signal.aborted ||
      !this.#options.live() ||
      this.#now() >= task.deadline
    )
      refused("GRANT_GONE");
  }
  #authorized(task: Task) {
    this.#active(task);
    if (task.authorizationExpiresAt === undefined || this.#now() >= task.authorizationExpiresAt)
      refused("FEATURE_UNAVAILABLE");
  }
  #publicMetadata(raw: DiscoveryOutput): DiscoveryOutput {
    const result = parseDiscoveryOutput(raw);
    const visible = result.items
      .flatMap((item) => [item.item_ref, item.name, ...item.hosts])
      .map((value) => value.normalize("NFKC").toLowerCase());
    try {
      const credentials = [
        ...this.#options.heldCredentials(),
        ...[...this.#tasks.values()].flatMap((task) => (task.credential ? [task.credential] : [])),
      ];
      for (const credential of credentials) {
        if (credential.isZeroized) continue;
        const collision = credential.expose((bytes) => {
          const parsed = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
          if (
            !parsed ||
            typeof parsed !== "object" ||
            Array.isArray(parsed) ||
            Object.keys(parsed).sort().join() !== "password,username" ||
            typeof parsed.username !== "string" ||
            typeof parsed.password !== "string"
          )
            refused("PROTOCOL_ERROR");
          // Screen the same name transformation as the metadata path, alongside the original value.
          return [parsed.username, parsed.password].some((value) =>
            [value, sanitizeDiscoveryItemName(value)].some(
              (known) =>
                known.length > 0 &&
                visible.some((text) => text.includes(known.normalize("NFKC").toLowerCase())),
            ),
          );
        });
        if (collision) refused("PROTOCOL_ERROR");
      }
      return result;
    } catch {
      this.#supported = false;
      this.#items.invalidatePolicy();
      refused("PROTOCOL_ERROR");
    }
  }
  #expireResult(task: Task) {
    delete task.result;
    task.code = "GRANT_GONE";
    clearTimeout(task.timer);
  }
  #create(scope: RequestScope, id: string, revision: number, kind: Task["kind"]) {
    managedScopeDigest(scope);
    const owner = this.#options.binding;
    if (
      scope.user_id !== owner.user_id ||
      scope.connection_id !== owner.connection_id ||
      scope.receiver_epoch !== owner.receiver_epoch
    )
      refused("GRANT_GONE");
    if (!isCanonicalUuid(id) || !Number.isSafeInteger(revision) || revision < 1)
      refused("INVALID_ARGUMENT");
    if (this.#closed || !this.#options.live()) refused("NOT_CONNECTED");
    if (this.#seen.has(id)) refused("GRANT_GONE");
    if (this.#tasks.size >= 64) {
      const completed = [...this.#tasks.values()].find((task) => task.done);
      if (completed) {
        clearTimeout(completed.timer);
        this.#tasks.delete(completed.id);
      }
    }
    if (this.#seen.size >= 4096 || this.#tasks.size >= 64) refused("RATE_LIMITED");
    const task: Task = {
      id,
      scope: Object.freeze({ ...scope }),
      revision,
      kind,
      deadline: this.#now() + (kind === "search" ? 5000 : 180000),
      done: false,
      sent: false,
      abort: new AbortController(),
      timer: undefined!,
    };
    task.timer = setTimeout(
      () => this.#fail(task, kind === "search" ? "USER_CLIENT_OFFLINE" : "APPROVAL_TIMEOUT"),
      Math.max(0, task.deadline - this.#now()),
    );
    (task.timer as unknown as { unref?: () => void }).unref?.();
    this.#seen.add(id);
    this.#tasks.set(id, task);
    return task;
  }
  #base(task: Task) {
    return {
      type: "gbb_managed_peer" as const,
      profile: this.#options.binding.profile,
      requestId: task.id,
      receiverEpoch: task.scope.receiver_epoch,
      scopeDigest: managedScopeDigest(task.scope),
      policyRevision: task.revision,
      timestamp: this.#now(),
    };
  }
  #check(task: Task, operation: DiscoveryAuthorizationBinding["operation"]): Promise<Decision> {
    this.#active(task);
    if (task.challenge) refused("PROTOCOL_ERROR");
    return new Promise((resolve, reject) => this.#newChallenge(task, operation, resolve, reject));
  }
  #newChallenge(
    task: Task,
    operation: DiscoveryAuthorizationBinding["operation"],
    resolve: (result: Decision) => void,
    reject: (error: Error) => void,
  ) {
    this.#active(task);
    const expected: DiscoveryAuthorizationBinding = {
      ...this.#options.binding,
      policy_revision: task.revision,
      operation,
      operation_id: task.id,
      scope_digest: managedScopeDigest(task.scope),
      check_nonce: crypto.randomUUID(),
      operation_expires_at: task.deadline,
    };
    const body = { ...expected, purpose: "gbb-discovery-check-v1" as const };
    const request = { body, signature: this.#options.sign(body) };
    task.challenge = { request, expected, resolve, reject };
  }
  async #require(task: Task, operation: DiscoveryAuthorizationBinding["operation"]) {
    const decision = await this.#check(task, operation);
    if (decision !== "active") refused(task.code ?? "FEATURE_UNAVAILABLE");
    this.#authorized(task);
  }
  #rpc(task: Task, request: ManagedPeerMessage): Promise<ManagedPeerMessage> {
    this.#authorized(task);
    if (task.wire) refused("PROTOCOL_ERROR");
    return new Promise((resolve, reject) => {
      task.wire = { request, resolve, reject };
      task.sent = true;
      try {
        this.#options.send(request);
      } catch {
        task.wire = undefined;
        reject(new Error("USER_CLIENT_OFFLINE"));
      }
    });
  }
  #finish(task: Task) {
    task.credential?.zeroize();
    task.credential = undefined;
    task.done = true;
    clearTimeout(task.timer);
    task.failed = undefined;
    task.challenge?.reject(new Error(task.code ?? "GRANT_GONE"));
    task.challenge = undefined;
    task.wire?.reject(new Error(task.code ?? "GRANT_GONE"));
    task.wire = undefined;
    if (task.result && !task.code) {
      task.timer = setTimeout(
        () => this.#expireResult(task),
        Math.max(0, Math.min(task.deadline, task.authorizationExpiresAt ?? 0) - this.#now()),
      );
      (task.timer as unknown as { unref?: () => void }).unref?.();
    }
  }
  #fail(task: Task, code: ErrorCode) {
    if (task.done) return;
    // Cleanup is allowed without granting another release. A missing acknowledgment stays unknown.
    if (!this.#closed && task.wire?.request.kind === "credential-release") {
      try {
        this.#options.send({
          ...this.#base(task),
          kind: "cancel",
          requestId: crypto.randomUUID(),
          cancelRequestId: task.id,
        });
      } catch {
        /* Never turn an unavailable cleanup channel into a false cleared claim. */
      }
    }
    task.code ??= code;
    task.abort.abort();
    const failed = task.failed;
    this.#finish(task);
    try {
      failed?.(task.code);
    } catch {
      /* Failure cleanup cannot resurrect or publish this task. */
    }
  }
  #invalidatePolicy(code: ErrorCode) {
    this.#supported = false;
    this.#items.invalidatePolicy();
    for (const task of this.#tasks.values()) {
      delete task.result;
      task.code = code;
      this.#fail(task, code);
    }
  }
  startSearch(scope: RequestScope, input: unknown, id: string, revision: number): void {
    const task = this.#create(scope, id, revision, "search");
    void this.#items
      .search(task.scope, input, id)
      .then((result) => {
        this.#authorized(task);
        if (!this.#options.checkpointReady()) refused("FEATURE_UNAVAILABLE");
        task.result = this.#publicMetadata(result);
        this.#finish(task);
      })
      .catch((error) => this.#fail(task, task.code ?? errorCode(error)));
  }
  /** Private callback transfers only a temporary buffer inside this worker; return values are ignored. */
  startRelease(
    scope: RequestScope,
    ref: string,
    origin: string,
    id: string,
    revision: number,
    deliver: (secret: SecretBytes) => void,
    failed?: (code: ErrorCode) => void,
  ): void {
    const task = this.#create(scope, id, revision, "release");
    task.failed = failed;
    let credential: SecretBytes | undefined;
    void (async () => {
      await this.#items.withItemReference(
        task.scope,
        ref,
        origin,
        async (rawId, signal) => {
          const base = this.#base(task);
          const request: ManagedPeerMessage = {
            ...base,
            kind: "credential-release",
            origin,
            approvalNonce: crypto.randomUUID(),
            request: {
              type: "credential_request",
              requestId: task.id,
              timestamp: base.timestamp,
              query: {
                id: rawId.expose((bytes) =>
                  new TextDecoder("utf-8", { fatal: true }).decode(bytes),
                ),
              },
            },
          };
          const aborted = () => this.#fail(task, "GRANT_GONE");
          signal.addEventListener("abort", aborted, { once: true });
          try {
            if (signal.aborted) refused("GRANT_GONE");
            const response = await this.#rpc(task, request);
            if (response.kind !== "credential-release-response") refused("PROTOCOL_ERROR");
            if (response.status !== "approved") {
              const codes = {
                denied: "APPROVAL_DENIED",
                locked: "USER_CLIENT_LOCKED",
                "not-found": "CREDENTIAL_NOT_FOUND",
                timeout: "APPROVAL_TIMEOUT",
                unsupported: "FEATURE_UNAVAILABLE",
              } as const;
              refused(codes[response.status]);
            }
            task.credential = credential = SecretBytes.fromUtf8(
              JSON.stringify({
                username: response.credential.username,
                password: response.credential.password,
              }),
            );
            await this.#require(task, "release");
          } catch (error) {
            // The raw-reference boundary masks callback exceptions. Retain only our fixed status here.
            task.code ??= errorCode(error);
            throw error;
          } finally {
            signal.removeEventListener("abort", aborted);
          }
        },
        id,
      );
      await this.#require(task, "release");
      this.#authorized(task);
      if (!credential || !this.#options.checkpointReady()) refused("FEATURE_UNAVAILABLE");
      deliver(credential);
      this.#finish(task);
    })()
      .catch((error) => this.#fail(task, task.code ?? errorCode(error)))
      .finally(() => credential?.zeroize());
  }
  poll(scope: RequestScope, id: string): DiscoveryTaskPoll {
    const task = this.#task(scope, id);
    if (
      task.result &&
      (!this.#options.live() ||
        this.#now() >= Math.min(task.deadline, task.authorizationExpiresAt ?? 0))
    )
      this.#expireResult(task);
    if (task.result) {
      try {
        task.result = this.#publicMetadata(task.result);
      } catch {
        delete task.result;
        task.code = "PROTOCOL_ERROR";
        clearTimeout(task.timer);
      }
    }
    if (task.done)
      return {
        state: task.code ? "error" : "complete",
        ...(task.code ? { code: task.code } : {}),
        ...(task.result ? { result: parseDiscoveryOutput(task.result) } : {}),
        peer_cleanup: task.code && task.sent ? "unknown" : "not_requested",
      };
    return {
      state: "pending",
      ...(task.challenge ? { check: structuredClone(task.challenge.request) } : {}),
    };
  }
  answer(scope: RequestScope, id: string, raw: unknown): void {
    const task = this.#task(scope, id),
      challenge = task.challenge;
    if (!challenge || task.done) refused("GRANT_GONE");
    task.challenge = undefined;
    try {
      this.#active(task);
      const denied =
        raw && typeof raw === "object" && Reflect.ownKeys(raw).length === 1
          ? Object.getOwnPropertyDescriptor(raw, "denied")
          : undefined;
      if (denied && "value" in denied) {
        const codes: Record<string, Decision> = {
          FEATURE_DISABLED: "disabled",
          FEATURE_UNAVAILABLE: "unavailable",
          RATE_LIMITED: "limited",
        };
        if (typeof denied.value !== "string" || !Object.hasOwn(codes, denied.value))
          refused("FEATURE_UNAVAILABLE");
        task.code = denied.value as ErrorCode;
        challenge.resolve(codes[denied.value]!);
        if (denied.value !== "RATE_LIMITED") this.#invalidatePolicy(denied.value as ErrorCode);
        return;
      }
      const permit = parseDiscoveryAuthorization(
        raw,
        challenge.expected,
        this.#options.authorityPublicKey,
        this.#now(),
      );
      if (!this.#options.checkpointReady()) {
        this.#newChallenge(task, challenge.expected.operation, challenge.resolve, challenge.reject);
        return;
      }
      task.authorizationExpiresAt = permit.expires_at;
      this.#active(task);
      challenge.resolve("active");
    } catch {
      task.code = "FEATURE_UNAVAILABLE";
      challenge.reject(new Error("FEATURE_UNAVAILABLE"));
      this.#invalidatePolicy("FEATURE_UNAVAILABLE");
    }
  }
  accept(reply: ManagedPeerMessage): void {
    const task = this.#tasks.get(reply.requestId),
      pending = task?.wire;
    if (!task || !pending || task.done) return;
    try {
      this.#active(task);
      matchManagedReply(pending.request, reply);
      task.wire = undefined;
      pending.resolve(reply);
    } catch {
      this.#fail(task, "PROTOCOL_ERROR");
      this.#options.fault();
    }
  }
  cancelScope(scope: RequestScope): void {
    const digest = managedScopeDigest(scope);
    try {
      this.#items.cancelScope(scope);
    } catch (error) {
      if (errorCode(error) !== "GRANT_GONE") throw error;
    }
    for (const task of this.#tasks.values())
      if (managedScopeDigest(task.scope) === digest) {
        delete task.result;
        task.code = "GRANT_GONE";
        this.#fail(task, "GRANT_GONE");
      }
  }
  revoke(): void {
    if (this.#closed) return;
    this.#closed = true;
    this.#items.revoke();
    for (const task of this.#tasks.values()) this.#fail(task, "GRANT_GONE");
    this.#tasks.clear();
    this.#seen.clear();
  }
}
