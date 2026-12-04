import {
  type AuthorityPublicConfiguration,
  type BootstrapCapsuleBody,
  cborBytes,
  type CheckpointSubmission,
  createGrantId,
  createRecipientKey,
  createRelayAuthResponse,
  decodeManagedPeerMessage,
  decodeProtocolMessage,
  deriveReceiverRequestId,
  encodeManagedPeerMessage,
  encodeProtocolMessage,
  type FillBinding,
  fillIntentDigest,
  hashBytes,
  isCanonicalUuid,
  isSameRegistrableDomain,
  isValidPrefixedId,
  LiveLeaseGuard,
  MANAGED_DISCOVERY_PROFILE,
  metadataBytes,
  NoiseHandshake,
  NoiseTransport,
  normalizeHttpsOrigin,
  openRecipient,
  parseFillBinding,
  parseFillPermit,
  parseFillReceipt,
  parseFillTarget,
  parsePreparedFill,
  type ReceiverEnrollmentOffer,
  sealRecipient,
  SecretBytes,
  type SignedFillReceipt,
  type SignedPreparedFill,
  signMetadata,
  V0_CIPHERSUITE,
  verifyMetadata,
  verifyRelayAuthResponse,
} from "@salir/gbb-common/browser";

import type { ReceiverDomPort } from "./dom-contract.ts";
import { ManagedDiscoveryTasks } from "./managed-discovery.ts";

type Reply = { ok: boolean; [key: string]: unknown };
type Context = Record<
  "user_id" | "connection_id" | "conversation_id" | "agent_id" | "browser_id" | "receiver_epoch",
  string
>;
type Grant = {
  managed?: boolean;
  context: Context;
  requestId: string;
  origin: string;
  state:
    | "pending"
    | "granted"
    | "denied"
    | "expired"
    | "timed_out"
    | "cancelled"
    | "error"
    | "not_found"
    | "ambiguous"
    | "consumed";
  errorCode?: string;
  expiresAt?: number;
  credential?: SecretBytes | undefined;
  checkpointSeq?: number;
  deadline: number;
  timer?: ReturnType<typeof setTimeout>;
};
const encoder = new TextEncoder();
const b64 = (bytes: Uint8Array) =>
  btoa(Array.from(bytes, (byte) => String.fromCharCode(byte)).join(""));
const unb64 = (value: string) => Uint8Array.from(atob(value), (char) => char.charCodeAt(0));
const hex = (bytes: Uint8Array) =>
  Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
const fromHex = (value: string) =>
  Uint8Array.from(value.match(/../g)!, (byte) => parseInt(byte, 16));
class Rejected extends Error {
  constructor(readonly code: string) {
    super(code);
  }
}
function reject(code = "INVALID_ARGUMENT"): never {
  throw new Rejected(code);
}
function shape(value: unknown, fields: string[]): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) reject();
  const keys = Object.keys(value);
  if (keys.length !== fields.length || fields.some((key) => !Object.hasOwn(value, key))) reject();
  return value as Record<string, unknown>;
}
const identifier = (value: unknown) => {
  if (typeof value !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(value)) reject();
  return value;
};

export interface ReceiverOptions {
  authority?: AuthorityPublicConfiguration;
  buildId?: string;
  monotonic?: () => number;
  dom?: ReceiverDomPort;
  fillOrigins?: readonly string[];
}

type FillRun = {
  binding: FillBinding;
  abort: AbortController;
  prepared?: SignedPreparedFill;
  receipt?: SignedFillReceipt;
  promise?: Promise<SignedFillReceipt>;
  wall: number;
  monotonic: number;
};

/** Local receiver. Production bootstrap fails closed; only independently permitted, managed local fills can input. */
export class Receiver {
  #managed: ManagedDiscoveryTasks | undefined;
  #epoch = crypto.randomUUID();
  #recipient: Awaited<ReturnType<typeof createRecipientKey>> | undefined;
  #offer: ReceiverEnrollmentOffer | undefined;
  #enrollmentPreparing: string | undefined;
  #identity: SecretBytes | undefined;
  #capsule: BootstrapCapsuleBody | undefined;
  #lease: LiveLeaseGuard | undefined;
  #leaseTimer: ReturnType<typeof setTimeout> | undefined;
  #stateSeq = 0;
  #ackSeq = 0;
  #checkpoint: { seq: number; digest: string } | undefined;
  #sealedStarting = false;
  #recoveryProbe: Uint8Array | undefined;
  #relaySession = "";
  private readonly options: ReceiverOptions;
  #owner: { user: string; connection: string } | undefined;
  #socket: WebSocket | undefined;
  #handshake: NoiseHandshake | undefined;
  #transport: NoiseTransport | undefined;
  #grants = new Map<string, Grant>();
  #active = new Map<string, string>();
  #seenIntents = new Set<string>();
  #seenEntries = new Set<string>();
  #fills = new Map<string, FillRun>();
  #lastFill = new Map<string, string>();
  #preparingFill = new Set<string>();
  #pskId = "";
  #peer = "";
  #self = "";
  #processing = Promise.resolve();
  #settle: ((success: boolean) => void) | undefined;
  constructor(
    private readonly socketFactory = (url: string) => new WebSocket(url),
    private readonly now = Date.now,
    options: ReceiverOptions = {},
  ) {
    this.options = {
      ...options,
      ...(options.authority ? { authority: Object.freeze({ ...options.authority }) } : {}),
    };
  }

  #capabilities(): Reply {
    return {
      ok: true,
      profile: this.options.authority ? "local-sealed-v1" : "local-synthetic-v1",
      build: "receiver-proof-1",
      receiver_epoch: this.#epoch,
      initialized: true,
      checkpoint_seq: this.#stateSeq,
      checkpoint_acked_seq: this.#ackSeq,
      ready:
        !!this.#transport &&
        (!this.options.authority || this.#ackSeq > 0) &&
        (!this.#lease || this.#lease.active()),
      ...(this.#self
        ? { receiver_fingerprint: this.#self, relay_session: this.#relaySession }
        : {}),
      production: false,
      key_bootstrap: this.options.authority ? "local-sealed" : "synthetic-only",
      fresh_approval_verified: false,
      fill: !!this.options.authority && !!this.options.dom,
      discovery: this.#managed?.available ?? false,
      protocol: "agent-access-v0.11.0-classical",
    };
  }
  #clear() {
    this.#managed?.revoke();
    this.#managed = undefined;
    for (const run of this.#fills.values()) run.abort.abort();
    this.#fills.clear();
    this.#lastFill.clear();
    this.#preparingFill.clear();
    this.#identity?.zeroize();
    this.#identity = undefined;
    this.#capsule = undefined;
    this.#lease = undefined;
    clearTimeout(this.#leaseTimer);
    this.#leaseTimer = undefined;
    this.#stateSeq = 0;
    this.#ackSeq = 0;
    this.#checkpoint = undefined;
    this.#sealedStarting = false;
    this.#recoveryProbe = undefined;
    this.#relaySession = "";
    this.#recipient = undefined;
    this.#offer = undefined;
    this.#enrollmentPreparing = undefined;
    this.#handshake?.zeroize();
    this.#transport?.zeroize();
    this.#handshake = undefined;
    this.#transport = undefined;
    for (const grant of this.#grants.values()) {
      clearTimeout(grant.timer);
      grant.credential?.zeroize();
    }
    this.#grants.clear();
    this.#active.clear();
    this.#seenIntents.clear();
    this.#seenEntries.clear();
    this.#owner = undefined;
    this.#self = "";
    this.#peer = "";
    this.#pskId = "";
    this.#epoch = crypto.randomUUID();
    this.#settle?.(false);
    this.#settle = undefined;
  }
  #close() {
    const socket = this.#socket;
    this.#socket = undefined;
    this.#clear();
    socket?.close();
  }
  #managedTasks() {
    if (
      !this.options.authority ||
      !this.#capsule ||
      !this.#identity ||
      !this.#transport ||
      !this.#lease?.active()
    )
      reject("FEATURE_UNAVAILABLE");
    if (!this.#managed) {
      const capsule = this.#capsule;
      this.#managed = new ManagedDiscoveryTasks({
        binding: {
          authority_id: this.options.authority.authority_id,
          user_id: capsule.user_id,
          connection_id: capsule.connection_id,
          receiver_epoch: this.#epoch,
          enrollment_ref: capsule.enrollment_ref,
          generation: capsule.generation,
          peer_fingerprint: capsule.peer_fingerprint,
          profile: MANAGED_DISCOVERY_PROFILE,
        },
        authorityPublicKey: this.options.authority.signing_public_key,
        sign: (body) => {
          if (!this.#identity) reject("NOT_CONNECTED");
          return signMetadata(this.#identity, body);
        },
        send: (message) => {
          if (!this.#transport || !this.#lease?.active()) reject("NOT_CONNECTED");
          const plaintext = encodeManagedPeerMessage(message);
          try {
            this.#stateSeq++;
            this.#send({
              type: "credential-request",
              encrypted: b64(this.#transport.encrypt(plaintext)),
            });
          } catch {
            this.#close();
            reject("RELAY_UNAVAILABLE");
          } finally {
            plaintext.zeroize();
          }
        },
        live: () => !!this.#transport && !!this.#lease?.active(),
        checkpointReady: () => this.#ackSeq >= this.#stateSeq,
        heldCredentials: () =>
          [...this.#grants.values()].flatMap((grant) =>
            grant.credential ? [grant.credential] : [],
          ),
        now: this.now,
        fault: () => this.#close(),
      });
    }
    return this.#managed;
  }
  #managedGrantError(grant: Grant, code: string) {
    if (grant.state !== "pending") return;
    grant.state =
      code === "APPROVAL_DENIED"
        ? "denied"
        : code === "APPROVAL_TIMEOUT"
          ? "timed_out"
          : code === "CREDENTIAL_NOT_FOUND"
            ? "not_found"
            : "error";
    grant.errorCode = code;
    clearTimeout(grant.timer);
    this.#active.delete(grant.requestId);
  }
  #context(raw: unknown): Context {
    const value = shape(raw, [
      "user_id",
      "connection_id",
      "conversation_id",
      "agent_id",
      "browser_id",
      "receiver_epoch",
    ]);
    for (const field of Object.keys(value)) identifier(value[field]);
    if (
      !this.#owner ||
      value.user_id !== this.#owner.user ||
      value.connection_id !== this.#owner.connection ||
      value.receiver_epoch !== this.#epoch
    )
      reject("GRANT_GONE");
    return { ...value } as Context;
  }
  #expire() {
    if (this.#lease && !this.#lease.active()) {
      this.#close();
      return;
    }
    for (const [entryId, grant] of this.#grants)
      if (
        (grant.state === "granted" || grant.state === "pending") &&
        this.now() >= grant.deadline
      ) {
        grant.credential?.zeroize();
        grant.credential = undefined;
        grant.state = grant.state === "pending" ? "timed_out" : "expired";
        for (const run of this.#fills.values())
          if (run.binding.entry_id === entryId) run.abort.abort();
        this.#active.delete(grant.requestId);
        clearTimeout(grant.timer);
      }
  }
  async dispatch(raw: unknown): Promise<Reply> {
    try {
      this.#expire();
      if (encoder.encode(JSON.stringify(raw)).length > 8192) reject();
      const operation = shape(raw, Object.keys((raw ?? {}) as object)).operation;
      if (operation === "getCapabilities") {
        shape(raw, ["operation"]);
        return this.#capabilities();
      }
      if (operation === "startDiscovery") {
        const value = shape(raw, [
          "operation",
          "context",
          "input",
          "host_intent_id",
          "policy_revision",
        ]);
        const context = this.#context(value.context);
        if (!isCanonicalUuid(value.host_intent_id) || !Number.isSafeInteger(value.policy_revision))
          reject();
        const operation_id = deriveReceiverRequestId(context, value.host_intent_id);
        this.#managedTasks().startSearch(
          context,
          value.input,
          operation_id,
          Number(value.policy_revision),
        );
        return { ok: true, operation_id };
      }
      if (operation === "pollDiscovery" || operation === "answerDiscoveryAuthorization") {
        const fields = ["operation", "context", "operation_id"];
        if (operation === "answerDiscoveryAuthorization") fields.push("authorization");
        const value = shape(raw, fields),
          context = this.#context(value.context);
        if (!isCanonicalUuid(value.operation_id)) reject();
        if (operation === "pollDiscovery")
          return { ok: true, ...this.#managedTasks().poll(context, value.operation_id) };
        this.#managedTasks().answer(context, value.operation_id, value.authorization);
        return { ok: true };
      }
      if (operation === "prepareBrowserFence" || operation === "selectFillTarget") {
        const value = shape(raw, ["operation", "tab_id", "origin"]);
        if (
          !this.options.dom ||
          !this.options.authority ||
          !Number.isSafeInteger(value.tab_id) ||
          Number(value.tab_id) < 1 ||
          typeof value.origin !== "string" ||
          !this.options.fillOrigins?.includes(value.origin)
        )
          reject("FEATURE_UNAVAILABLE");
        const origin = normalizeHttpsOrigin(value.origin);
        if (!origin.ok || origin.origin !== value.origin) reject();
        if (operation === "selectFillTarget") {
          const target = parseFillTarget(
            await this.options.dom.selectTarget(Number(value.tab_id), origin.origin),
          );
          if (target.tab_id !== value.tab_id || target.origin !== origin.origin)
            reject("HOST_MISMATCH");
          return { ok: true, target };
        }
        await this.options.dom.fence(Number(value.tab_id), origin.origin);
        return { ok: true, fenced: true };
      }
      if (operation === "beginBootstrap") return await this.#beginSealedBootstrap(raw);
      if (operation === "renewLease") {
        const value = shape(raw, ["operation", "lease"]);
        this.#installLease(value.lease);
        return { ok: true };
      }
      if (operation === "exportCheckpoint") {
        shape(raw, ["operation"]);
        return { ok: true, checkpoint: await this.#exportCheckpoint() };
      }
      if (operation === "ackCheckpoint") return this.#ackCheckpoint(raw);
      if (operation === "prepareEnrollment") return await this.#prepareEnrollment(raw);
      if (operation === "bootstrapSynthetic") {
        if (this.options.authority) reject("FEATURE_UNAVAILABLE");
        return await this.#bootstrap(raw);
      }
      if (operation === "revokeSession") {
        const value = shape(raw, ["operation", "user_id", "connection_id", "receiver_epoch"]);
        if (
          !this.#owner ||
          value.user_id !== this.#owner.user ||
          value.connection_id !== this.#owner.connection ||
          value.receiver_epoch !== this.#epoch
        )
          reject("NOT_CONNECTED");
        this.#close();
        return { ok: true, revoked: true };
      }
      if (operation === "cancelSubcontext") {
        const value = shape(raw, ["operation", "context"]);
        const context = this.#context(value.context);
        this.#managed?.cancelScope(context);
        for (const run of this.#fills.values())
          if (
            Object.keys(context).every(
              (key) => context[key as keyof Context] === run.binding.context[key as keyof Context],
            )
          )
            run.abort.abort();
        let cancelled = 0;
        for (const grant of this.#grants.values()) {
          if (
            (grant.state === "pending" || grant.state === "granted") &&
            Object.keys(context).every(
              (key) => context[key as keyof Context] === grant.context[key as keyof Context],
            )
          ) {
            grant.credential?.zeroize();
            grant.credential = undefined;
            clearTimeout(grant.timer);
            this.#active.delete(grant.requestId);
            grant.state = "cancelled";
            cancelled++;
          }
        }
        return { ok: true, cancelled };
      }
      if (operation === "prepareFill") return await this.#prepareFill(raw);
      if (operation === "cleanupFill") return await this.#cleanupFill(raw);
      if (operation === "fillGrantedLogin") {
        if (this.options.dom) return await this.#executeFill(raw);
        shape(raw, ["operation", "context", "entry_id"]);
        this.#context((raw as Record<string, unknown>).context);
        reject("FEATURE_UNAVAILABLE");
      }
      if (operation === "beginRequest" || operation === "beginManagedRequest") {
        const fields = ["operation", "context", "website"];
        if (Object.hasOwn(raw as object, "entry_id")) fields.push("entry_id");
        if (Object.hasOwn(raw as object, "host_intent_id")) fields.push("host_intent_id");
        if (operation === "beginManagedRequest") fields.push("item_ref", "policy_revision");
        const value = shape(raw, fields);
        if (
          this.options.authority &&
          (!Object.hasOwn(value, "entry_id") || !Object.hasOwn(value, "host_intent_id"))
        )
          reject();
        const context = this.#context(value.context);
        if (!this.#transport || (this.options.authority && this.#ackSeq === 0))
          reject("NOT_CONNECTED");
        if (typeof value.website !== "string") reject();
        const website = normalizeHttpsOrigin(value.website);
        if (!website.ok) reject(website.code);
        let managed: ManagedDiscoveryTasks | undefined;
        if (operation === "beginManagedRequest") {
          if (
            typeof value.item_ref !== "string" ||
            !isValidPrefixedId("itemRef", value.item_ref) ||
            !Number.isSafeInteger(value.policy_revision) ||
            Number(value.policy_revision) < 1
          )
            reject();
          managed = this.#managedTasks();
        }
        const entryId = value.entry_id ?? createGrantId(this.now());
        const intentId = value.host_intent_id ?? crypto.randomUUID();
        if (
          typeof entryId !== "string" ||
          !isValidPrefixedId("grant", entryId) ||
          !isCanonicalUuid(intentId)
        )
          reject();
        if (this.#seenEntries.has(entryId) || this.#seenIntents.has(intentId))
          reject("FILL_IN_PROGRESS");
        // Epoch-wide tombstones survive receipt eviction; bounded exhaustion requires a fresh epoch.
        if (
          this.#seenEntries.size >= 4096 ||
          this.#seenIntents.size >= 4096 ||
          this.#active.size >= 3
        )
          reject("RATE_LIMITED");
        if (this.#grants.size >= 20) {
          for (const [id, grant] of this.#grants)
            if (grant.state !== "pending" && grant.state !== "granted") {
              this.#grants.delete(id);
              break;
            }
          if (this.#grants.size >= 20) reject("RATE_LIMITED");
        }
        const requestId = deriveReceiverRequestId(context, intentId);
        this.#seenEntries.add(entryId);
        this.#seenIntents.add(intentId);
        const grant: Grant = {
          ...(operation === "beginManagedRequest" ? { managed: true } : {}),
          context,
          requestId,
          origin: website.origin,
          state: "pending",
          deadline: this.now() + 180000,
        };
        grant.timer = setTimeout(() => this.#expire(), 180000);
        this.#grants.set(entryId, grant);
        this.#active.set(requestId, entryId);
        if (operation === "beginManagedRequest") {
          managed!.startRelease(
            context,
            value.item_ref as string,
            website.origin,
            requestId,
            Number(value.policy_revision),
            (secret) => {
              if (
                !this.#lease?.active() ||
                grant.state !== "pending" ||
                this.now() >= grant.deadline
              )
                reject("GRANT_GONE");
              grant.credential = secret.expose((bytes) => SecretBytes.fromBytes(bytes));
              grant.state = "granted";
              grant.checkpointSeq = this.#stateSeq;
              grant.expiresAt = this.now() + 300000;
              grant.deadline = grant.expiresAt;
              clearTimeout(grant.timer);
              grant.timer = setTimeout(() => this.#expire(), 300000);
              this.#active.delete(requestId);
            },
            (code) => this.#managedGrantError(grant, code),
          );
          return {
            ok: true,
            entry_id: entryId,
            state: "pending",
            receiver_epoch: this.#epoch,
            protocol_request_id: requestId,
          };
        }
        const plaintext = SecretBytes.fromUtf8(
          JSON.stringify({
            type: "credential_request",
            timestamp: this.now(),
            requestId,
            query: { domain: website.host },
          }),
        );
        try {
          this.#stateSeq++;
          this.#send({
            type: "credential-request",
            encrypted: b64(this.#transport.encrypt(plaintext)),
          });
        } catch {
          this.#close();
          reject("RELAY_UNAVAILABLE");
        } finally {
          plaintext.zeroize();
        }
        return {
          ok: true,
          entry_id: entryId,
          state: "pending",
          receiver_epoch: this.#epoch,
          protocol_request_id: requestId,
        };
      }
      if (operation === "getRequestStatus") {
        const value = shape(raw, ["operation", "context", "entry_id"]);
        const context = this.#context(value.context);
        this.#expire();
        if (typeof value.entry_id !== "string" || !isValidPrefixedId("grant", value.entry_id))
          reject();
        const entryId = value.entry_id;
        const grant = this.#grants.get(entryId);
        if (
          !grant ||
          Object.keys(context).some(
            (key) => context[key as keyof Context] !== grant.context[key as keyof Context],
          )
        )
          reject("GRANT_GONE");
        if (grant.managed && grant.state === "pending" && this.#managed) {
          const task = this.#managed.poll(context, grant.requestId);
          if (task.state === "error") {
            const code = task.code ?? "PROTOCOL_ERROR";
            this.#managedGrantError(grant, code);
          }
        }
        return {
          ok: true,
          entry_id: entryId,
          state:
            grant.state === "granted" && (grant.checkpointSeq ?? 0) > this.#ackSeq
              ? "pending"
              : grant.state,
          ...(grant.errorCode ? { error: { code: grant.errorCode } } : {}),
          ...(grant.expiresAt === undefined
            ? {}
            : { expires_at: new Date(grant.expiresAt).toISOString() }),
        };
      }
      reject();
    } catch (error) {
      return { ok: false, error: { code: error instanceof Rejected ? error.code : "INTERNAL" } };
    }
  }
  #fillGrant(binding: FillBinding): Grant {
    this.#expire();
    const context = this.#context(binding.context);
    const grant = this.#grants.get(binding.entry_id);
    if (
      !grant ||
      grant.state !== "granted" ||
      !grant.credential ||
      Object.keys(context).some(
        (key) => context[key as keyof Context] !== grant.context[key as keyof Context],
      ) ||
      grant.requestId !== binding.protocol_request_id ||
      grant.origin !== binding.target.origin ||
      grant.expiresAt !== binding.expires_at_ms ||
      (grant.checkpointSeq ?? 0) > this.#ackSeq
    )
      reject("GRANT_GONE");
    if (!this.options.authority || !this.#identity || !this.#capsule || !this.#lease?.active())
      reject("FEATURE_UNAVAILABLE");
    return grant;
  }
  async #prepareFill(raw: unknown): Promise<Reply> {
    if (!this.options.dom || !this.options.authority) reject("FEATURE_UNAVAILABLE");
    const value = shape(raw, ["operation", "binding"]);
    let binding: FillBinding;
    try {
      binding = parseFillBinding(value.binding);
    } catch {
      reject();
    }
    this.#fillGrant(binding);
    if (this.#fills.has(binding.operation_id) || this.#preparingFill.has(binding.entry_id))
      reject("FILL_IN_PROGRESS");
    if (this.#fills.size >= 4096) reject("RATE_LIMITED"); // Provisional epoch tombstone cap, never silently evicted.
    const priorId = this.#lastFill.get(binding.entry_id);
    const prior = priorId ? this.#fills.get(priorId) : undefined;
    if (prior) {
      const noEffect = prior.receipt?.body.effect === "none";
      if (
        !prior.receipt ||
        (!noEffect && prior.receipt.body.continuation !== "password") ||
        (binding.previous_operation_id !== priorId &&
          !(noEffect && binding.previous_operation_id === null))
      )
        reject("GRANT_GONE");
    } else if (binding.previous_operation_id !== null) reject("GRANT_GONE");
    const run: FillRun = {
      binding,
      abort: new AbortController(),
      wall: this.now(),
      monotonic: (this.options.monotonic ?? performance.now.bind(performance))(),
    };
    this.#fills.set(binding.operation_id, run);
    this.#preparingFill.add(binding.entry_id);
    try {
      const selected = await this.options.dom.prepare(binding, run.abort.signal);
      this.#fillGrant(binding);
      if (run.abort.signal.aborted) reject("GRANT_GONE");
      if (prior?.receipt?.body.continuation === "password" && selected.stage !== "password")
        reject("UNSUPPORTED_PAGE");
      const body = { ...binding, ...selected };
      const prepared = parsePreparedFill({ body, signature: signMetadata(this.#identity!, body) });
      run.prepared = prepared;
      this.#lastFill.set(binding.entry_id, binding.operation_id);
      return { ok: true, prepared };
    } catch (error) {
      run.abort.abort();
      if (error instanceof Rejected) throw error;
      reject(
        error instanceof Error &&
          [
            "PAGE_NOT_ACTIVE",
            "NO_LOGIN_FORM",
            "UNSUPPORTED_PAGE",
            "HOST_MISMATCH",
            "INSECURE_ORIGIN",
          ].includes(error.message)
          ? error.message
          : "FILL_FAILED",
      );
    } finally {
      this.#preparingFill.delete(binding.entry_id);
    }
  }
  async #executeFill(raw: unknown): Promise<Reply> {
    const value = shape(raw, ["operation", "prepared", "permit"]);
    let prepared: SignedPreparedFill, permit: ReturnType<typeof parseFillPermit>;
    try {
      prepared = parsePreparedFill(value.prepared);
      permit = parseFillPermit(value.permit);
    } catch {
      reject();
    }
    this.#context(prepared.body.context);
    const run = this.#fills.get(prepared.body.operation_id);
    if (
      !run?.prepared ||
      run.prepared.signature !== prepared.signature ||
      fillIntentDigest(run.prepared.body) !== fillIntentDigest(prepared.body)
    )
      reject("GRANT_GONE");
    if (run.receipt) return { ok: true, receipt: run.receipt };
    if (run.promise) return { ok: true, receipt: await run.promise };
    const grant = this.#fillGrant(prepared.body);
    if (
      !this.options.authority ||
      !this.#capsule ||
      !this.options.dom ||
      !verifyMetadata(this.options.authority.signing_public_key, permit.body, permit.signature) ||
      permit.body.authority_id !== this.options.authority.authority_id ||
      permit.body.enrollment_ref !== this.#capsule.enrollment_ref ||
      permit.body.generation !== this.#capsule.generation ||
      permit.body.operation_id !== prepared.body.operation_id ||
      permit.body.intent_sha256 !== fillIntentDigest(prepared.body) ||
      permit.body.expires_at_ms > prepared.body.expires_at_ms ||
      permit.body.issued_at_ms > this.now()
    )
      reject();
    const monotonic = this.options.monotonic ?? performance.now.bind(performance);
    const effectiveNow = () => Math.max(this.now(), run.wall + monotonic() - run.monotonic);
    const authorize = () => {
      this.#expire();
      return (
        !run.abort.signal.aborted &&
        this.#epoch === prepared.body.context.receiver_epoch &&
        grant.state === "granted" &&
        !!grant.credential &&
        !!this.#lease?.active() &&
        effectiveNow() < Math.min(prepared.body.expires_at_ms, permit.body.expires_at_ms)
      );
    };
    if (!authorize()) reject("GRANT_GONE");
    const credential = grant.credential!;
    const timer = setTimeout(
      () => run.abort.abort(),
      Math.max(0, permit.body.expires_at_ms - effectiveNow()),
    );
    run.promise = (async () => {
      try {
        const result = await this.options.dom!.execute(
          prepared.body,
          credential,
          authorize,
          run.abort.signal,
        );
        const parsed = parseFillReceipt({ body: result, signature: prepared.signature }).body;
        if (
          parsed.operation_id !== prepared.body.operation_id ||
          parsed.intent_sha256 !== permit.body.intent_sha256 ||
          (parsed.fields & prepared.body.fields) !== parsed.fields ||
          (!prepared.body.submit && parsed.submission !== "not_attempted") ||
          (parsed.continuation === "password" && prepared.body.stage !== "username")
        )
          reject("FILL_FAILED");
        if (!this.#identity || this.#epoch !== prepared.body.context.receiver_epoch)
          reject("GRANT_GONE");
        const receipt = { body: parsed, signature: signMetadata(this.#identity, parsed) };
        run.receipt = receipt;
        if (parsed.effect !== "none" && parsed.continuation !== "password") {
          grant.credential?.zeroize();
          grant.credential = undefined;
          if (grant.state === "granted") grant.state = "consumed";
        }
        return receipt;
      } catch {
        grant.credential?.zeroize();
        grant.credential = undefined;
        if (grant.state === "granted") grant.state = "consumed";
        reject("FILL_FAILED");
      } finally {
        clearTimeout(timer);
      }
    })();
    return { ok: true, receipt: await run.promise };
  }
  async #cleanupFill(raw: unknown): Promise<Reply> {
    const value = shape(raw, ["operation", "context", "operation_id"]);
    const context = this.#context(value.context);
    if (!isCanonicalUuid(value.operation_id)) reject();
    const run = this.#fills.get(value.operation_id);
    if (
      !run ||
      Object.keys(context).some(
        (key) => context[key as keyof Context] !== run.binding.context[key as keyof Context],
      )
    )
      reject("GRANT_GONE");
    run.abort.abort();
    const cleanup = await this.options.dom?.cleanup(value.operation_id);
    if (!["not_required", "cleared", "document_destroyed", "unconfirmed"].includes(String(cleanup)))
      reject("FILL_FAILED");
    if (run.prepared && !run.promise && !run.receipt && this.#identity) {
      const body = {
        version: 1 as const,
        purpose: "fill_receipt" as const,
        operation_id: run.prepared.body.operation_id,
        intent_sha256: fillIntentDigest(run.prepared.body),
        effect: "none" as const,
        fields: 0 as const,
        submission: "not_attempted" as const,
        cleanup: "not_required" as const,
        continuation: "none" as const,
        error_code: "GRANT_GONE" as const,
      };
      run.receipt = { body, signature: signMetadata(this.#identity, body) };
    }
    return { ok: true, cleanup, ...(run.receipt ? { receipt: run.receipt } : {}) };
  }
  #installLease(raw: unknown) {
    if (!this.#lease || !this.#lease.accept(raw)) reject("INVALID_ARGUMENT");
    const epoch = this.#epoch;
    const lease = this.#lease;
    clearTimeout(this.#leaseTimer);
    this.#leaseTimer = setTimeout(() => {
      if (this.#epoch === epoch && this.#lease === lease) this.#close();
    }, lease.remainingMs);
  }
  async #beginSealedBootstrap(raw: unknown): Promise<Reply> {
    const value = shape(raw, ["operation", "capsule", "lease"]);
    if (!this.options.authority || !this.#recipient || !this.#offer) reject("FEATURE_UNAVAILABLE");
    if (this.#sealedStarting || this.#socket || this.#capsule) reject("FILL_IN_PROGRESS");
    const wrapper = shape(value.capsule, ["body", "signature"]);
    const body = shape(wrapper.body, [
      "version",
      "profile",
      "purpose",
      "enrollment_ref",
      "user_id",
      "connection_id",
      "receiver_epoch",
      "recipient_key_hash",
      "nonce",
      "build_id",
      "generation",
      "key_version",
      "state_seq",
      "issued_at",
      "expires_at",
      "peer_fingerprint",
      "relay_url",
      "sealed",
    ]);
    if (!verifyMetadata(this.options.authority.signing_public_key, body, wrapper.signature))
      reject();
    const offer = this.#offer;
    if (
      [
        "version",
        "profile",
        "user_id",
        "connection_id",
        "receiver_epoch",
        "recipient_key_hash",
        "nonce",
        "build_id",
      ].some((key) => body[key] !== (offer as unknown as Record<string, unknown>)[key]) ||
      !["pair", "recover"].includes(String(body.purpose)) ||
      !isCanonicalUuid(body.enrollment_ref) ||
      typeof body.peer_fingerprint !== "string" ||
      !/^[a-f0-9]{64}$/.test(body.peer_fingerprint) ||
      ![body.generation, body.key_version, body.state_seq, body.issued_at, body.expires_at].every(
        Number.isSafeInteger,
      ) ||
      Number(body.generation) < 1 ||
      body.key_version !== 1 ||
      Number(body.state_seq) < 0 ||
      Number(body.issued_at) > this.now() + 1000 ||
      Number(body.expires_at) <= this.now() ||
      Number(body.expires_at) <= Number(body.issued_at) ||
      Number(body.expires_at) - Number(body.issued_at) > 30000
    )
      reject();
    let relay: URL;
    try {
      relay = new URL(String(body.relay_url));
    } catch {
      reject();
    }
    if (
      typeof body.relay_url !== "string" ||
      relay.protocol !== "ws:" ||
      relay.hostname !== "127.0.0.1" ||
      !relay.port ||
      relay.username ||
      relay.password ||
      relay.search ||
      relay.hash ||
      !["/", "/ws"].includes(relay.pathname)
    )
      reject();
    const epoch = this.#epoch;
    this.#sealedStarting = true;
    try {
      this.#lease = new LiveLeaseGuard(
        this.options.authority.signing_public_key,
        {
          user_id: offer.user_id,
          connection_id: offer.connection_id,
          receiver_epoch: epoch,
          enrollment_ref: body.enrollment_ref,
          generation: Number(body.generation),
          recipient_key_hash: offer.recipient_key_hash,
        },
        this.now,
        this.options.monotonic,
      );
      this.#installLease(value.lease);
      const { sealed, ...binding } = body;
      const material = await openRecipient(
        this.#recipient,
        sealed as never,
        metadataBytes(binding),
      );
      try {
        if (epoch !== this.#epoch || !this.#lease?.active()) reject("GRANT_GONE");
        const payload = JSON.parse(
          material.expose((bytes) => new TextDecoder("utf-8", { fatal: true }).decode(bytes)),
        );
        shape(
          payload,
          body.purpose === "pair"
            ? ["psk", "relay_identity_seed"]
            : ["noise_state", "relay_identity_seed"],
        );
        const identity = unb64(payload.relay_identity_seed);
        if (identity.length !== 32 || b64(identity) !== payload.relay_identity_seed) reject();
        this.#identity = SecretBytes.fromBytes(identity);
        identity.fill(0);
        if (body.purpose === "pair") {
          const bytes = unb64(payload.psk);
          if (bytes.length !== 32 || b64(bytes) !== payload.psk) reject();
          const psk = SecretBytes.fromBytes(bytes);
          bytes.fill(0);
          try {
            this.#pskId = psk.expose((bytes) => hashBytes(bytes).slice(0, 16));
            this.#handshake = new NoiseHandshake("initiator", psk, {
              now: () => Math.floor(this.now() / 1000),
            });
          } finally {
            psk.zeroize();
          }
        } else {
          const bytes = unb64(payload.noise_state);
          if (!bytes.length || bytes.length > 16384 || b64(bytes) !== payload.noise_state) reject();
          const state = SecretBytes.fromBytes(bytes);
          bytes.fill(0);
          try {
            this.#transport = NoiseTransport.restoreState(state, {
              now: () => Math.floor(this.now() / 1000),
            });
          } finally {
            state.zeroize();
          }
        }
      } finally {
        material.zeroize();
      }
      this.#capsule = body as unknown as BootstrapCapsuleBody;
      this.#peer = body.peer_fingerprint;
      this.#stateSeq = Number(body.state_seq) + (body.purpose === "recover" ? 1 : 0);
      await this.#connect(relay.href);
      if (epoch !== this.#epoch) reject("GRANT_GONE");
      return {
        ok: true,
        checkpoint_required: true,
        receiver_epoch: this.#epoch,
        checkpoint: await this.#exportCheckpoint(),
      };
    } catch (error) {
      if (epoch === this.#epoch) this.#close();
      if (error instanceof Rejected) throw error;
      return reject("FEATURE_UNAVAILABLE");
    } finally {
      if (epoch === this.#epoch) this.#sealedStarting = false;
    }
  }
  async #exportCheckpoint(): Promise<CheckpointSubmission> {
    if (
      !this.#capsule ||
      !this.#transport ||
      !this.#identity ||
      !this.options.authority ||
      !this.#lease?.active()
    )
      reject("NOT_CONNECTED");
    const epoch = this.#epoch;
    const body = {
      enrollment_ref: this.#capsule.enrollment_ref,
      receiver_epoch: epoch,
      generation: this.#capsule.generation,
      state_seq: this.#stateSeq,
      nonce: this.#capsule.nonce,
    };
    const state = this.#transport.saveState();
    const digest = state.expose(hashBytes);
    try {
      const sealed = await sealRecipient(
        this.options.authority.sealing_public_key,
        state,
        metadataBytes(body),
      );
      if (epoch !== this.#epoch || !this.#identity || !this.#lease?.active()) reject("GRANT_GONE");
      const submission = { ...body, sealed };
      this.#checkpoint = { seq: body.state_seq, digest };
      return { ...submission, signature: signMetadata(this.#identity, submission) };
    } finally {
      state.zeroize();
    }
  }
  #ackCheckpoint(raw: unknown): Reply {
    const value = shape(raw, ["operation", "ack"]);
    const ack = shape(value.ack, ["body", "signature"]);
    const body = shape(ack.body, [
      "purpose",
      "enrollment_ref",
      "receiver_epoch",
      "generation",
      "state_seq",
      "nonce",
      "state_digest",
      "issued_at",
      "expires_at",
    ]);
    const capsule = this.#capsule;
    if (!capsule || !this.options.authority || !this.#checkpoint || !this.#lease?.active())
      reject("NOT_CONNECTED");
    if (
      !verifyMetadata(this.options.authority.signing_public_key, body, ack.signature) ||
      body.purpose !== "checkpoint_ack" ||
      body.enrollment_ref !== capsule.enrollment_ref ||
      body.receiver_epoch !== this.#epoch ||
      body.generation !== capsule.generation ||
      body.nonce !== capsule.nonce ||
      body.state_seq !== this.#checkpoint.seq ||
      body.state_digest !== this.#checkpoint.digest ||
      ![body.issued_at, body.expires_at].every(Number.isSafeInteger) ||
      Number(body.issued_at) > this.now() + 1000 ||
      Number(body.expires_at) <= this.now() ||
      Number(body.expires_at) <= Number(body.issued_at) ||
      Number(body.expires_at) - Number(body.issued_at) > 30000
    )
      reject();
    this.#ackSeq = Math.max(this.#ackSeq, Number(body.state_seq));
    return this.#capabilities();
  }
  async #prepareEnrollment(raw: unknown): Promise<Reply> {
    const value = shape(raw, ["operation", "profile", "user_id", "connection_id"]);
    if (value.profile !== "local-sealed-v1" || !this.options.authority)
      reject("FEATURE_UNAVAILABLE");
    const user = identifier(value.user_id);
    const connection = identifier(value.connection_id);
    if (!isValidPrefixedId("connection", connection)) reject();
    if (this.#owner || this.#enrollmentPreparing) reject("FILL_IN_PROGRESS");
    const epoch = this.#epoch;
    this.#owner = { user, connection };
    this.#enrollmentPreparing = epoch;
    try {
      const recipient = await createRecipientKey();
      if (epoch !== this.#epoch) reject("GRANT_GONE");
      const publicBytes = Uint8Array.from(atob(recipient.publicKey), (c) => c.charCodeAt(0));
      const hash = hex(new Uint8Array(await crypto.subtle.digest("SHA-256", publicBytes)));
      if (epoch !== this.#epoch) reject("GRANT_GONE");
      this.#recipient = recipient;
      this.#offer = {
        version: 1,
        profile: "local-sealed-v1",
        user_id: user,
        connection_id: connection,
        receiver_epoch: epoch,
        recipient_public_key: recipient.publicKey,
        recipient_key_hash: hash,
        nonce: crypto.randomUUID(),
        build_id: this.options.buildId ?? "receiver-local-1",
      };
      return { ok: true, offer: { ...this.#offer } };
    } catch (error) {
      if (epoch === this.#epoch) this.#clear();
      throw error;
    } finally {
      if (this.#enrollmentPreparing === epoch) this.#enrollmentPreparing = undefined;
    }
  }
  async #bootstrap(raw: unknown): Promise<Reply> {
    const value = shape(raw, [
      "operation",
      "profile",
      "user_id",
      "connection_id",
      "relay_url",
      "peer_fingerprint",
    ]);
    if (value.profile !== "local-synthetic-v1") reject("FEATURE_UNAVAILABLE");
    const user = identifier(value.user_id);
    const connection = identifier(value.connection_id);
    let url: URL;
    try {
      url = new URL(String(value.relay_url));
    } catch {
      reject();
    }
    if (
      typeof value.relay_url !== "string" ||
      url.protocol !== "ws:" ||
      url.hostname !== "127.0.0.1" ||
      !url.port ||
      url.username ||
      url.password ||
      url.search ||
      url.hash ||
      !["/", "/ws"].includes(url.pathname)
    )
      reject("INVALID_ARGUMENT");
    if (
      typeof value.peer_fingerprint !== "string" ||
      !/^[a-f0-9]{64}$/.test(value.peer_fingerprint)
    )
      reject();
    if (this.#owner) {
      if (this.#owner.user !== user || this.#owner.connection !== connection)
        reject("NOT_CONNECTED");
      reject("FILL_IN_PROGRESS");
    }
    this.#owner = { user, connection };
    this.#peer = value.peer_fingerprint;
    // Published synthetic key, identical to the fake UserClient fixture; never a production bootstrap.
    const psk = SecretBytes.fromBytes(Uint8Array.from({ length: 32 }, (_, index) => index));
    this.#pskId = psk.expose((bytes) => hashBytes(bytes).slice(0, 16));
    this.#handshake = new NoiseHandshake("initiator", psk, {
      now: () => Math.floor(this.now() / 1000),
    });
    psk.zeroize();
    await this.#connect(url.href);
    return this.#capabilities();
  }
  async #connect(url: string): Promise<void> {
    const epoch = this.#epoch;
    let timer: ReturnType<typeof setTimeout>;
    const completed = new Promise<boolean>((resolve) => {
      this.#settle = resolve;
      timer = setTimeout(() => {
        if (this.#epoch === epoch) this.#close();
      }, 5000);
    });
    try {
      const socket = this.socketFactory(url);
      this.#socket = socket;
      socket.addEventListener("close", () => {
        if (socket === this.#socket) {
          this.#socket = undefined;
          this.#clear();
        }
      });
      socket.addEventListener("error", () => {
        if (socket === this.#socket) this.#close();
      });
      let pending = 0;
      socket.addEventListener("message", (event) => {
        if (socket !== this.#socket || this.#epoch !== epoch) return;
        if (
          typeof event.data !== "string" ||
          event.data.length > 263164 ||
          encoder.encode(event.data).length > 263164 ||
          pending >= 16
        ) {
          this.#close();
          return;
        }
        pending++;
        this.#processing = this.#processing
          .then(() => {
            if (socket === this.#socket && this.#epoch === epoch) this.#message(event.data);
          })
          .catch(() => {
            if (socket === this.#socket && this.#epoch === epoch) this.#close();
          })
          .finally(() => {
            pending--;
          });
      });
      if (!(await completed)) reject("RELAY_UNAVAILABLE");
    } catch (error) {
      if (this.#epoch === epoch) this.#close();
      throw error;
    } finally {
      clearTimeout(timer!);
      if (this.#epoch === epoch) this.#settle = undefined;
    }
  }
  #send(application: Parameters<typeof encodeProtocolMessage>[0]) {
    this.#socket!.send(
      JSON.stringify({
        Send: {
          destination: [...fromHex(this.#peer)],
          payload: [...encodeProtocolMessage(application)],
        },
      }),
    );
  }
  #message(text: string) {
    this.#expire();
    if (!this.#socket) return;
    if (encoder.encode(text).length > 263164) reject("PROTOCOL_ERROR");
    const frame = JSON.parse(text);
    if (Object.hasOwn(frame, "AuthChallenge")) {
      const value = shape(frame, ["AuthChallenge"]);
      const challenge = value.AuthChallenge;
      if (
        (!this.#handshake && !this.#transport) ||
        this.#self ||
        !Array.isArray(challenge) ||
        challenge.length !== 32 ||
        challenge.some((b) => !Number.isInteger(b) || b < 0 || b > 255)
      )
        reject("PROTOCOL_ERROR");
      this.#relaySession = hashBytes(Uint8Array.from(challenge));
      const seed = this.#identity ?? SecretBytes.fromBytes(new Uint8Array(32).fill(0x72));
      try {
        const proof = createRelayAuthResponse(seed, Uint8Array.from(challenge));
        this.#self = hex(verifyRelayAuthResponse(proof, Uint8Array.from(challenge))!);
        this.#socket!.send(JSON.stringify(proof));
      } finally {
        if (!this.#identity) seed.zeroize();
      }
      if (!this.#handshake && this.#transport) {
        this.#recoveryProbe = crypto.getRandomValues(new Uint8Array(32));
        this.#socket!.send(
          JSON.stringify({
            Send: { destination: [...fromHex(this.#self)], payload: [...this.#recoveryProbe] },
          }),
        );
        return;
      }
      this.#send({
        type: "handshake-init",
        ciphersuite: V0_CIPHERSUITE,
        data: b64(this.#handshake!.writeMessage()),
        psk_id: this.#pskId,
      });
      return;
    }
    const send = shape(shape(frame, ["Send"]).Send, ["source", "destination", "payload"]);
    if (
      hex(cborBytes(send.destination as never, 32)) !== this.#self ||
      !Array.isArray(send.payload) ||
      send.payload.length > 65535 ||
      send.payload.some((b) => !Number.isInteger(b) || b < 0 || b > 255)
    )
      reject("PROTOCOL_ERROR");
    const source = hex(cborBytes(send.source as never, 32));
    if (
      this.#recoveryProbe &&
      source === this.#self &&
      send.payload.length === this.#recoveryProbe.length &&
      send.payload.every((b: number, i: number) => b === this.#recoveryProbe![i])
    ) {
      this.#recoveryProbe = undefined;
      this.#settle?.(true);
      return;
    }
    if (source !== this.#peer) reject("PROTOCOL_ERROR");
    const application = decodeProtocolMessage(Uint8Array.from(send.payload));
    if (application.type === "handshake-response" && this.#handshake && !this.#transport) {
      this.#handshake.readMessage(unb64(application.data));
      this.#transport = this.#handshake.finish();
      this.#stateSeq++;
      this.#handshake = undefined;
      this.#pskId = "";
      this.#settle?.(true);
      return;
    }
    if (application.type !== "credential-response" || !this.#transport) reject("PROTOCOL_ERROR");
    const plaintext = this.#transport.decrypt(unb64(application.encrypted));
    this.#stateSeq++;
    try {
      const response = JSON.parse(
        plaintext.expose((bytes) => new TextDecoder("utf-8", { fatal: true }).decode(bytes)),
      );
      if (response?.type === "gbb_managed_peer") {
        if (!this.#managed) reject("PROTOCOL_ERROR");
        this.#managed.accept(decodeManagedPeerMessage(plaintext));
        return;
      }
      if (
        !response ||
        typeof response !== "object" ||
        Array.isArray(response) ||
        Object.keys(response).some((key) => !["requestId", "credential", "error"].includes(key)) ||
        typeof response.requestId !== "string" ||
        (response.error != null && typeof response.error !== "string") ||
        (response.error != null && response.credential != null)
      )
        reject("PROTOCOL_ERROR");
      const entryId = this.#active.get(response.requestId);
      if (!entryId) return;
      this.#active.delete(response.requestId);
      const grant = this.#grants.get(entryId)!;
      if (response.error != null) {
        clearTimeout(grant.timer);
        const codes: Record<string, { state: Grant["state"]; code: string }> = {
          denied: { state: "denied", code: "APPROVAL_DENIED" },
          "Request denied": { state: "denied", code: "APPROVAL_DENIED" },
          APPROVAL_DENIED: { state: "denied", code: "APPROVAL_DENIED" },
          APPROVAL_TIMEOUT: { state: "timed_out", code: "APPROVAL_TIMEOUT" },
          USER_CLIENT_LOCKED: { state: "error", code: "USER_CLIENT_LOCKED" },
          CREDENTIAL_NOT_FOUND: { state: "not_found", code: "CREDENTIAL_NOT_FOUND" },
          CREDENTIAL_AMBIGUOUS: { state: "ambiguous", code: "CREDENTIAL_AMBIGUOUS" },
        };
        const result = Object.hasOwn(codes, response.error)
          ? codes[response.error]!
          : { state: "error" as const, code: "PROTOCOL_ERROR" };
        grant.state = result.state;
        grant.errorCode = result.code;
        return;
      }
      const credential = response.credential;
      if (credential == null) {
        clearTimeout(grant.timer);
        grant.state = "not_found";
        grant.errorCode = "CREDENTIAL_NOT_FOUND";
        return;
      }
      if (!credential || typeof credential !== "object" || Array.isArray(credential))
        reject("PROTOCOL_ERROR");
      const allowed = ["username", "password", "totp", "uri", "notes", "credentialId", "domain"];
      if (
        Object.keys(credential).some(
          (key) =>
            !allowed.includes(key) ||
            (credential[key] !== null && typeof credential[key] !== "string"),
        )
      )
        reject("PROTOCOL_ERROR");
      const sites = [credential.uri, credential.domain].filter(
        (value): value is string => typeof value === "string" && value.length > 0,
      );
      if (!sites.length || sites.some((site) => !isSameRegistrableDomain(site, grant.origin))) {
        // Drop the grant in place. Throwing here closes the socket, and the
        // following status read then races between GRANT_GONE and NOT_CONNECTED.
        clearTimeout(grant.timer);
        this.#grants.delete(entryId);
        this.#active.delete(response.requestId);
        return;
      }
      // Optional v0 fields are validated but unused notes, IDs and TOTP are discarded, not persisted.
      grant.credential = SecretBytes.fromUtf8(
        JSON.stringify({
          username: credential.username ?? "",
          password: credential.password ?? "",
        }),
      );
      clearTimeout(grant.timer);
      grant.state = "granted";
      grant.checkpointSeq = this.options.authority ? this.#stateSeq : 0;
      grant.expiresAt = this.now() + 300000;
      grant.deadline = grant.expiresAt;
      grant.timer = setTimeout(() => this.#expire(), 300000);
    } finally {
      plaintext.zeroize();
    }
  }
  toJSON() {
    return "[REDACTED]";
  }
}
