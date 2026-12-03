import type { ErrorCode } from "@salir/gbb-common";
import {
  createItemRef,
  type DiscoveryOutput,
  isCanonicalUuid,
  isValidPrefixedId,
  normalizeHttpsOrigin,
  parseDiscoveryOutput,
  projectDiscoveryHosts,
  type RequestScope,
  sanitizeDiscoveryItemName,
  SecretBytes,
  validateSearchBitwardenItemsInput,
} from "@salir/gbb-common/browser";

export interface DiscoveryPolicy {
  readonly active: boolean;
  readonly opted_in: boolean;
  /** Internal policy marker, not a released Agent Access wire capability or an upstream support claim. */
  readonly capability: "managed-discovery-v1" | "stock-v0" | "unknown";
  readonly revision: number;
}
export interface DiscoveryPorts {
  /** Trusted authority: authenticate the full scope and actual paired-client capability, never model input. */
  readonly policy?: {
    inspect(
      scope: Readonly<RequestScope>,
      check: { readonly request_id: string; readonly operation: "search" | "release" },
    ): Promise<DiscoveryPolicy>;
  };
  /** Atomically compare policy_revision and reserve <=30 attempts in the preceding hour per user/connection.
   * Use authoritative time/state shared across contexts/processes/restarts; unavailable/rollback state refuses.
   * A restored database alone cannot establish continuity. Never refund attempts. */
  readonly quota?: {
    reserve(request: {
      readonly scope: Readonly<RequestScope>;
      readonly request_id: string;
      readonly policy_revision: number;
    }): Promise<"reserved" | "limited" | "unavailable">;
  };
  /** Receiver-internal only: authenticate/correlate the reply to this request_id and paired peer/epoch.
   * Stock Protocol v0 has no implementation of this managed metadata port. */
  readonly provider?: {
    search(
      scope: Readonly<RequestScope>,
      request: { readonly request_id: string; readonly query: string; readonly limit: number },
      signal: AbortSignal,
    ): Promise<unknown>;
  };
  readonly now?: () => number;
}
type ReceiverOwner = Pick<RequestScope, "user_id" | "connection_id" | "receiver_epoch">;
interface Mapping {
  scope: string;
  expires: number;
  policyRevision: number;
  rawId: SecretBytes;
  hosts: readonly string[];
  consumers: Set<AbortController>;
  timer?: ReturnType<typeof setTimeout>;
}
const SCOPE_FIELDS = [
  "user_id",
  "connection_id",
  "conversation_id",
  "agent_id",
  "browser_id",
  "receiver_epoch",
] as const;
const TTL_MS = 300000;
class Rejected extends Error {
  constructor(readonly code: ErrorCode) {
    super(code);
  }
}
function reject(code: ErrorCode): never {
  throw new Rejected(code);
}
function record(raw: unknown, fields: readonly string[]): Record<string, unknown> {
  if (
    !raw ||
    typeof raw !== "object" ||
    Array.isArray(raw) ||
    ![Object.prototype, null].includes(Object.getPrototypeOf(raw)) ||
    Reflect.ownKeys(raw).length !== fields.length
  )
    reject("PROTOCOL_ERROR");
  const descriptors = Object.getOwnPropertyDescriptors(raw);
  if (fields.some((field) => !descriptors[field] || !("value" in descriptors[field]!)))
    reject("PROTOCOL_ERROR");
  return raw as Record<string, unknown>;
}
function context(raw: unknown): Readonly<RequestScope> {
  let value: Record<string, unknown>;
  try {
    value = record(raw, SCOPE_FIELDS);
  } catch {
    return reject("GRANT_GONE");
  }
  if (
    SCOPE_FIELDS.some(
      (field) =>
        typeof value[field] !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(value[field] as string),
    ) ||
    !isValidPrefixedId("connection", value.connection_id as string) ||
    !isCanonicalUuid(value.receiver_epoch)
  )
    reject("GRANT_GONE");
  return Object.freeze(
    Object.fromEntries(SCOPE_FIELDS.map((field) => [field, value[field]])),
  ) as Readonly<RequestScope>;
}
function key(scope: Readonly<RequestScope>) {
  return JSON.stringify(SCOPE_FIELDS.map((field) => scope[field]));
}

/** Volatile receiver-only metadata state; never expose this instance or its resolution callback to host IPC. */
export class ReceiverItemDiscovery {
  #owner: Readonly<ReceiverOwner>;
  #ports: DiscoveryPorts;
  #active = true;
  #revision = 0;
  #lastNow = 0;
  #records = new Map<string, Mapping>();
  #cancelled = new Set<string>();
  #pending = new Map<AbortController, string>();
  constructor(owner: ReceiverOwner, ports: DiscoveryPorts = {}) {
    if (
      !owner ||
      typeof owner.user_id !== "string" ||
      !/^[A-Za-z0-9_-]{1,128}$/.test(owner.user_id) ||
      typeof owner.connection_id !== "string" ||
      !isValidPrefixedId("connection", owner.connection_id) ||
      !isCanonicalUuid(owner.receiver_epoch)
    )
      reject("INVALID_ARGUMENT");
    this.#owner = Object.freeze({
      user_id: owner.user_id,
      connection_id: owner.connection_id,
      receiver_epoch: owner.receiver_epoch,
    });
    this.#ports = ports;
    this.#time();
  }
  #time() {
    let now: number;
    try {
      now = (this.#ports.now ?? Date.now)();
    } catch {
      this.revoke();
      return reject("FEATURE_UNAVAILABLE");
    }
    if (
      !Number.isSafeInteger(now) ||
      now < this.#lastNow ||
      now < 0 ||
      now > Number.MAX_SAFE_INTEGER - TTL_MS
    ) {
      this.revoke();
      return reject("GRANT_GONE");
    }
    this.#lastNow = now;
    for (const [ref, mapping] of this.#records) if (mapping.expires <= now) this.#drop(ref);
    return now;
  }
  #scope(raw: unknown) {
    const scope = context(raw);
    this.#time();
    if (
      !this.#active ||
      scope.user_id !== this.#owner.user_id ||
      scope.connection_id !== this.#owner.connection_id ||
      scope.receiver_epoch !== this.#owner.receiver_epoch ||
      this.#cancelled.has(key(scope))
    )
      reject("GRANT_GONE");
    return scope;
  }
  #drop(ref: string) {
    const mapping = this.#records.get(ref);
    if (mapping) {
      clearTimeout(mapping.timer);
      mapping.rawId.zeroize();
      this.#records.delete(ref);
      for (const consumer of mapping.consumers) consumer.abort();
      mapping.consumers.clear();
    }
  }
  #clear() {
    for (const ref of this.#records.keys()) this.#drop(ref);
  }
  /** Clear all old-policy data, while allowing a future independently authorized policy revision. */
  invalidatePolicy() {
    this.#clear();
    for (const abort of this.#pending.keys()) abort.abort();
  }
  revoke() {
    this.#active = false;
    this.#clear();
    for (const abort of this.#pending.keys()) abort.abort();
  }
  cancelScope(raw: RequestScope) {
    const scope = this.#scope(raw);
    const identity = key(scope);
    if (this.#cancelled.size >= 4096) {
      this.revoke();
      reject("GRANT_GONE");
    }
    this.#cancelled.add(identity);
    for (const [ref, mapping] of this.#records) if (mapping.scope === identity) this.#drop(ref);
    for (const [abort, pendingScope] of this.#pending) if (pendingScope === identity) abort.abort();
  }
  #begin(scope: Readonly<RequestScope>) {
    if (this.#pending.size >= 30) reject("RATE_LIMITED");
    const abort = new AbortController();
    this.#pending.set(abort, key(scope));
    return abort;
  }
  async #call<T>(
    call: () => Promise<T>,
    deadline: number,
    signal: AbortSignal,
    failure: ErrorCode,
  ): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let cancel = () => {};
    try {
      const remaining = deadline - this.#time();
      if (signal.aborted || !this.#active) reject("GRANT_GONE");
      if (remaining <= 0) reject(failure);
      return await Promise.race([
        call(),
        new Promise<never>((_, refused) => {
          cancel = () =>
            refused(
              new Rejected(signal.reason === "discovery-query-deadline" ? failure : "GRANT_GONE"),
            );
          signal.addEventListener("abort", cancel, { once: true });
          if (signal.aborted) cancel();
          timer = setTimeout(() => refused(new Rejected(failure)), remaining);
        }),
      ]);
    } catch (error) {
      if (error instanceof Rejected) throw error;
      return reject(failure);
    } finally {
      clearTimeout(timer);
      signal.removeEventListener("abort", cancel);
    }
  }
  async #policy(
    scope: Readonly<RequestScope>,
    deadline: number,
    signal: AbortSignal,
    request_id: string,
    operation: "search" | "release",
  ) {
    if (!this.#ports.policy) reject("FEATURE_UNAVAILABLE");
    const raw = await this.#call(
      () => this.#ports.policy!.inspect(scope, Object.freeze({ request_id, operation })),
      deadline,
      signal,
      "FEATURE_UNAVAILABLE",
    );
    this.#scope(scope);
    let value: Record<string, unknown>;
    try {
      value = record(raw, ["active", "opted_in", "capability", "revision"]);
    } catch {
      return reject("FEATURE_UNAVAILABLE");
    }
    if (
      typeof value.active !== "boolean" ||
      typeof value.opted_in !== "boolean" ||
      typeof value.capability !== "string" ||
      !["managed-discovery-v1", "stock-v0", "unknown"].includes(value.capability) ||
      !Number.isSafeInteger(value.revision) ||
      Number(value.revision) < 1 ||
      Number(value.revision) < this.#revision
    )
      reject("FEATURE_UNAVAILABLE");
    if (
      value.revision !== this.#revision ||
      !value.active ||
      !value.opted_in ||
      value.capability !== "managed-discovery-v1"
    )
      this.#clear();
    this.#revision = value.revision as number;
    if (!value.active) reject("FEATURE_UNAVAILABLE");
    if (!value.opted_in) reject("FEATURE_DISABLED");
    if (value.capability !== "managed-discovery-v1") reject("FEATURE_UNAVAILABLE");
    return value.revision as number;
  }
  async search(
    rawScope: RequestScope,
    input: unknown,
    request_id: string = crypto.randomUUID(),
  ): Promise<DiscoveryOutput> {
    if (!isCanonicalUuid(request_id)) reject("INVALID_ARGUMENT");
    const scope = this.#scope(rawScope);
    let parsed: ReturnType<typeof validateSearchBitwardenItemsInput>;
    try {
      const json = record(input, input && typeof input === "object" ? Object.keys(input) : []);
      if (!Object.hasOwn(json, "query")) reject("INVALID_ARGUMENT");
      parsed = validateSearchBitwardenItemsInput(json);
    } catch {
      return reject("INVALID_ARGUMENT");
    }
    if (!parsed.ok) reject("INVALID_ARGUMENT");
    if (parsed.value.connection_id && parsed.value.connection_id !== scope.connection_id)
      reject("NOT_CONNECTED");
    const started = this.#time();
    const deadline = started + 5000;
    const abort = this.#begin(scope);
    const operationTimer = setTimeout(() => abort.abort("discovery-query-deadline"), 5000);
    try {
      const revision = await this.#policy(scope, deadline, abort.signal, request_id, "search");
      if (!this.#ports.quota || !this.#ports.provider) reject("FEATURE_UNAVAILABLE");
      const reserved = await this.#call(
        () =>
          this.#ports.quota!.reserve(
            Object.freeze({ scope, request_id, policy_revision: revision }),
          ),
        deadline,
        abort.signal,
        "FEATURE_UNAVAILABLE",
      );
      this.#scope(scope);
      if (reserved !== "reserved")
        reject(reserved === "limited" ? "RATE_LIMITED" : "FEATURE_UNAVAILABLE");
      if ((await this.#policy(scope, deadline, abort.signal, request_id, "search")) !== revision)
        reject("FEATURE_UNAVAILABLE");
      const response = await this.#call(
        () =>
          this.#ports.provider!.search(
            scope,
            Object.freeze({ request_id, query: parsed.value.query, limit: parsed.value.limit }),
            abort.signal,
          ),
        deadline,
        abort.signal,
        "USER_CLIENT_OFFLINE",
      );
      if ((await this.#policy(scope, deadline, abort.signal, request_id, "search")) !== revision)
        reject("FEATURE_UNAVAILABLE");
      let raw: Record<string, unknown>;
      try {
        if (
          response &&
          typeof response === "object" &&
          !Array.isArray(response) &&
          Object.getOwnPropertyDescriptor(response, "status")?.value === "locked"
        ) {
          const value = record(response, ["status", "errorCode"]);
          reject(
            value.errorCode === "USER_CLIENT_LOCKED" ? "USER_CLIENT_LOCKED" : "PROTOCOL_ERROR",
          );
        }
        if (
          response &&
          typeof response === "object" &&
          !Array.isArray(response) &&
          Object.getOwnPropertyDescriptor(response, "status")?.value === "unsupported"
        ) {
          const value = record(response, ["status", "errorCode"]);
          reject(
            value.errorCode === "FEATURE_UNAVAILABLE" ? "FEATURE_UNAVAILABLE" : "PROTOCOL_ERROR",
          );
        }
        raw = record(response, ["status", "items", "truncated"]);
        if (
          raw.status !== "ok" ||
          typeof raw.truncated !== "boolean" ||
          !Array.isArray(raw.items) ||
          raw.items.length > parsed.value.limit ||
          Object.keys(raw.items).length !== raw.items.length
        )
          reject("PROTOCOL_ERROR");
        const seen = new Set<string>();
        const staged = Array.from(raw.items).map((value) => {
          const item = record(value, ["internalItemId", "name", "hosts"]);
          if (
            typeof item.internalItemId !== "string" ||
            !item.internalItemId.length ||
            item.internalItemId.length > 1024 ||
            /[\p{Cc}\p{Cf}\p{Cs}]/u.test(item.internalItemId) ||
            seen.has(item.internalItemId) ||
            typeof item.name !== "string" ||
            item.name.length > 4096 ||
            /\p{Cs}/u.test(item.name)
          )
            reject("PROTOCOL_ERROR");
          seen.add(item.internalItemId);
          const name = sanitizeDiscoveryItemName(item.name);
          if (!name) reject("PROTOCOL_ERROR");
          return { rawId: item.internalItemId, name, hosts: projectDiscoveryHosts(item.hosts) };
        });
        this.#scope(scope);
        if (this.#records.size + staged.length > 300) reject("RATE_LIMITED");
        const result = parseDiscoveryOutput({
          ok: true,
          items: staged.map((item) => ({
            item_ref: createItemRef(started),
            name: item.name,
            hosts: item.hosts,
          })),
          truncated: raw.truncated,
        });
        const privateIds = staged.map((item) => item.rawId.toLowerCase());
        for (const mapping of this.#records.values())
          privateIds.push(
            mapping.rawId.expose((bytes) =>
              new TextDecoder("utf-8", { fatal: true }).decode(bytes).toLowerCase(),
            ),
          );
        for (const item of result.items) {
          const visible = [item.item_ref, item.name, ...item.hosts];
          if (visible.some((value) => privateIds.some((id) => value.toLowerCase().includes(id))))
            reject("PROTOCOL_ERROR");
        }
        const remaining = started + TTL_MS - this.#time();
        if (remaining <= 0) reject("GRANT_GONE");
        for (let index = 0; index < result.items.length; index++) {
          const ref = result.items[index]!.item_ref;
          const mapping: Mapping = {
            scope: key(scope),
            policyRevision: revision,
            expires: started + TTL_MS,
            rawId: SecretBytes.fromUtf8(staged[index]!.rawId),
            hosts: [...staged[index]!.hosts],
            consumers: new Set(),
          };
          this.#records.set(ref, mapping);
          mapping.timer = setTimeout(() => {
            if (this.#records.get(ref) === mapping) this.#drop(ref);
          }, remaining);
          (mapping.timer as unknown as { unref?: () => void }).unref?.();
        }
        return result;
      } catch (error) {
        if (error instanceof Rejected) throw error;
        return reject("PROTOCOL_ERROR");
      }
    } catch (error) {
      abort.abort();
      throw error;
    } finally {
      clearTimeout(operationTimer);
      this.#pending.delete(abort);
    }
  }
  /** Dispatch-only receiver hook. Callback results are discarded; this never grants credential-release permission. */
  async withItemReference(
    rawScope: RequestScope,
    ref: string,
    website: string,
    use: (rawId: SecretBytes, signal: AbortSignal) => unknown | Promise<unknown>,
    request_id: string = crypto.randomUUID(),
  ): Promise<void> {
    if (!isCanonicalUuid(request_id)) reject("INVALID_ARGUMENT");
    const scope = this.#scope(rawScope);
    const mapping = this.#records.get(ref);
    if (!mapping || mapping.scope !== key(scope)) reject("GRANT_GONE");
    if (typeof website !== "string" || website.length > 4096) reject("INVALID_ARGUMENT");
    const normalized = normalizeHttpsOrigin(website);
    if (!normalized.ok) reject(normalized.code);
    if (!mapping.hosts.includes(normalized.registrableDomain)) reject("HOST_MISMATCH");
    const abort = this.#begin(scope);
    mapping.consumers.add(abort);
    let copy: SecretBytes | undefined;
    try {
      const revision = await this.#policy(
        scope,
        Math.min(mapping.expires, this.#time() + 5000),
        abort.signal,
        request_id,
        "release",
      );
      if (revision !== mapping.policyRevision || this.#records.get(ref) !== mapping)
        reject("GRANT_GONE");
      copy = mapping.rawId.expose((bytes) => SecretBytes.fromBytes(bytes));
      await this.#call(
        () => Promise.resolve(use(copy!, abort.signal)),
        mapping.expires,
        abort.signal,
        "GRANT_GONE",
      );
      this.#scope(scope);
      if (this.#records.get(ref) !== mapping) reject("GRANT_GONE");
    } catch (error) {
      abort.abort();
      throw error;
    } finally {
      copy?.zeroize();
      mapping.consumers.delete(abort);
      this.#pending.delete(abort);
    }
  }
}
