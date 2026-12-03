/** Local test peer only. Explicit fixture decisions never attest physical-human approval. */
import {
  decodeManagedPeerMessage,
  decodeProtocolMessage,
  encodeManagedPeerMessage,
  encodeProtocolMessage,
  hashBytes,
  MANAGED_DISCOVERY_FEATURES,
  type ManagedPeerMessage,
  MAX_MANAGED_PAYLOAD_BYTES,
  NoiseTransport,
  normalizeHttpsOrigin,
  projectDiscoveryHosts,
  sanitizeDiscoveryItemName,
  SecretBytes,
} from "@salir/gbb-common/browser";

import type { FakeVaultItemInput } from "./index.ts";

type Release = Extract<ManagedPeerMessage, { kind: "credential-release" }>;
type ReleaseStatus = "denied" | "locked" | "not-found" | "timeout" | "unsupported";
interface Item {
  id: string;
  name: string;
  hosts: readonly string[];
  origins: readonly string[];
  username: SecretBytes;
  password: SecretBytes;
}
interface Pending {
  request: Release;
  item: Item;
  decisionRef: string;
  deadline: number;
  timer: ReturnType<typeof setTimeout>;
}
export interface FixturePendingDecision {
  readonly request_id: string;
  readonly approval_nonce: string;
  readonly scope_digest: string;
  readonly decision_ref: string;
  readonly item_name: string;
  readonly origin: string;
}
interface Options {
  readonly transport: NoiseTransport;
  readonly items: readonly FakeVaultItemInput[];
  /** Wire sink only; never expose encrypted credential frames as host tool results. */
  readonly send: (frame: Uint8Array) => void;
  readonly now?: () => number;
}
function invalid(code = "PROTOCOL_ERROR"): never {
  throw new Error(code);
}
function sameBinding(a: ManagedPeerMessage, b: ManagedPeerMessage) {
  return (
    a.receiverEpoch === b.receiverEpoch &&
    a.scopeDigest === b.scopeDigest &&
    a.policyRevision === b.policyRevision
  );
}
function binding(request: ManagedPeerMessage) {
  return {
    type: request.type,
    profile: request.profile,
    requestId: request.requestId,
    receiverEpoch: request.receiverEpoch,
    scopeDigest: request.scopeDigest,
    policyRevision: request.policyRevision,
    timestamp: request.timestamp,
  };
}
function clone(value: string | SecretBytes, maximum: number) {
  if (typeof value === "string") {
    if (value.length > maximum || /\p{Cs}/u.test(value)) invalid();
    return SecretBytes.fromUtf8(value);
  }
  if (!(value instanceof SecretBytes) || value.isZeroized || value.byteLength > maximum * 4)
    invalid();
  return value.expose((bytes) => {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    if (text.length > maximum) invalid();
    return SecretBytes.fromBytes(bytes);
  });
}
function decoded(secret: SecretBytes) {
  return secret.expose((bytes) => new TextDecoder("utf-8", { fatal: true }).decode(bytes));
}
function digest(id: string) {
  const bytes = new TextEncoder().encode(id);
  try {
    return hashBytes(bytes);
  } finally {
    bytes.fill(0);
  }
}
function payloadLength(value: unknown) {
  const bytes = new TextEncoder().encode(JSON.stringify(value));
  try {
    return bytes.byteLength;
  } finally {
    bytes.fill(0);
  }
}

/**
 * Own explicitly versioned FUC extension. No cached/auto approval path exists here.
 * Its private owner-management API is a test control, not an ordinary host IPC capability.
 */
export class ManagedFixturePeer {
  #transport: NoiseTransport;
  #send: Options["send"];
  #clock: () => number;
  #items: Item[] = [];
  #pending = new Map<string, Pending>();
  #negotiated = new Map<string, ManagedPeerMessage>();
  #seen = new Set<string>();
  #closed = false;
  #locked = false;
  #lastNow = 0;
  #activity = { capabilities: 0, searches: 0, releases: 0 };
  constructor(options: Options) {
    this.#transport = options.transport;
    this.#send = options.send;
    this.#clock = options.now ?? Date.now;
    try {
      if (
        !(options.transport instanceof NoiseTransport) ||
        typeof options.send !== "function" ||
        !Array.isArray(options.items) ||
        options.items.length > 1000
      )
        invalid();
      const seen = new Set<string>();
      for (const raw of options.items) {
        if (
          typeof raw.internalItemId !== "string" ||
          !raw.internalItemId.length ||
          raw.internalItemId.length > 1024 ||
          /[\p{Cc}\p{Cf}\p{Cs}]/u.test(raw.internalItemId) ||
          seen.has(raw.internalItemId) ||
          typeof raw.name !== "string"
        )
          invalid();
        seen.add(raw.internalItemId);
        const name = sanitizeDiscoveryItemName(raw.name),
          hosts = projectDiscoveryHosts(raw.hosts);
        const origins = raw.hosts.map((host: string) => {
          const normalized = normalizeHttpsOrigin(host.includes("://") ? host : "https://" + host);
          if (!normalized.ok) invalid();
          return normalized.origin;
        });
        if (!name || /\p{Cs}/u.test(name)) invalid();
        const username = clone(raw.username, 4096);
        try {
          const password = clone(raw.password, 16384);
          this.#items.push({ id: raw.internalItemId, name, hosts, origins, username, password });
        } catch {
          username.zeroize();
          invalid();
        }
      }
      this.#time();
    } catch {
      this.close();
      invalid();
    }
  }
  get assurance() {
    return Object.freeze({ production: false as const, fresh_approval_verified: false as const });
  }
  get activity() {
    return Object.freeze({ ...this.#activity });
  }
  get management() {
    return Object.freeze({
      pending: (): readonly FixturePendingDecision[] => {
        this.#expire();
        return [...this.#pending.values()].map(({ request, item, decisionRef }) => ({
          request_id: request.requestId,
          approval_nonce: request.approvalNonce,
          scope_digest: request.scopeDigest,
          decision_ref: decisionRef,
          item_name: item.name,
          origin: request.origin,
        }));
      },
      decide: (raw: unknown): { readonly ok: true } => this.#decide(raw),
      setLocked: (locked: boolean) => {
        if (this.#closed || typeof locked !== "boolean") invalid("FIXTURE_DECISION_DENIED");
        this.#locked = locked;
        if (locked)
          for (const pending of [...this.#pending.values()]) this.#finish(pending, "locked");
      },
    });
  }
  #time() {
    const now = this.#clock();
    if (!Number.isSafeInteger(now) || now < this.#lastNow) {
      this.close();
      invalid();
    }
    this.#lastNow = now;
    return now;
  }
  #expire() {
    if (this.#closed) invalid("FIXTURE_DECISION_DENIED");
    const now = this.#time();
    for (const pending of [...this.#pending.values()])
      if (pending.deadline <= now) this.#finish(pending, "timeout");
  }
  #emit(message: unknown) {
    const secret = encodeManagedPeerMessage(message);
    try {
      const encrypted = this.#transport.encrypt(secret);
      this.#send(
        encodeProtocolMessage({
          type: "credential-response",
          encrypted: Buffer.from(encrypted).toString("base64"),
        }),
      );
    } catch {
      this.close();
      invalid();
    } finally {
      secret.zeroize();
    }
  }
  #finish(pending: Pending, status: ReleaseStatus | "approved") {
    if (!this.#pending.delete(pending.request.requestId)) invalid("FIXTURE_DECISION_DENIED");
    clearTimeout(pending.timer);
    const request = pending.request;
    const reply = {
      ...binding(request),
      kind: "credential-release-response",
      origin: request.origin,
      approvalNonce: request.approvalNonce,
      status,
    };
    if (status !== "approved") return this.#emit(reply);
    const approved = {
      ...reply,
      decisionSource: "explicit-owner-fixture",
      selectedItemDigest: digest(pending.item.id),
      credential: {
        username: decoded(pending.item.username),
        password: decoded(pending.item.password),
        domain: new URL(request.origin).hostname,
        uri: request.origin + "/",
      },
    };
    this.#emit(
      payloadLength(approved) > MAX_MANAGED_PAYLOAD_BYTES
        ? { ...reply, status: "unsupported" }
        : approved,
    );
  }
  #decide(raw: unknown): { readonly ok: true } {
    try {
      this.#expire();
      if (
        !raw ||
        typeof raw !== "object" ||
        Array.isArray(raw) ||
        ![Object.prototype, null].includes(Object.getPrototypeOf(raw))
      )
        invalid();
      const fields = ["request_id", "approval_nonce", "scope_digest", "decision_ref", "decision"];
      const descriptors = Object.getOwnPropertyDescriptors(raw);
      if (
        Reflect.ownKeys(raw).length !== fields.length ||
        fields.some((key) => !descriptors[key] || !("value" in descriptors[key]!))
      )
        invalid();
      const value = Object.fromEntries(fields.map((key) => [key, descriptors[key]!.value]));
      const pending = this.#pending.get(value.request_id);
      if (
        this.#locked ||
        !pending ||
        value.approval_nonce !== pending.request.approvalNonce ||
        value.scope_digest !== pending.request.scopeDigest ||
        value.decision_ref !== pending.decisionRef ||
        (value.decision !== "approve" && value.decision !== "deny")
      )
        invalid();
      this.#finish(pending, value.decision === "approve" ? "approved" : "denied");
      return { ok: true };
    } catch {
      return invalid("FIXTURE_DECISION_DENIED");
    }
  }
  receive(frame: Uint8Array): void {
    let secret: SecretBytes | undefined;
    let authenticated = false;
    try {
      if (this.#closed) invalid();
      this.#expire();
      const envelope = decodeProtocolMessage(frame);
      if (envelope.type !== "credential-request") invalid();
      secret = this.#transport.decrypt(Buffer.from(envelope.encrypted, "base64"));
      const request = decodeManagedPeerMessage(secret),
        now = this.#time();
      authenticated = true;
      if (request.timestamp > now + 30000 || request.timestamp < now - 5000) invalid();
      const seen = request.kind + ":" + request.requestId;
      if (this.#seen.has(seen) || this.#seen.size >= 4096) invalid();
      this.#seen.add(seen);
      const scope = request.receiverEpoch + ":" + request.scopeDigest;
      if (request.kind === "capabilities-request") {
        this.#activity.capabilities++;
        if (this.#negotiated.size >= 64 && !this.#negotiated.has(scope)) invalid();
        const previous = this.#negotiated.get(scope);
        if (previous && request.policyRevision < previous.policyRevision) invalid();
        this.#negotiated.set(scope, request);
        this.#emit({
          ...binding(request),
          kind: "capabilities-response",
          nonce: request.nonce,
          features: [...MANAGED_DISCOVERY_FEATURES],
        });
        return;
      }
      const negotiated = this.#negotiated.get(scope);
      if (!negotiated || !sameBinding(negotiated, request)) invalid();
      if (request.kind === "credential-discover") {
        this.#activity.searches++;
        if (this.#locked)
          return this.#emit({
            ...binding(request),
            kind: "credential-discover-response",
            status: "locked",
          });
        const query = request.query.toLocaleLowerCase("en-US");
        const matches = this.#items.filter(
          (item) =>
            item.name.toLocaleLowerCase("en-US").includes(query) ||
            item.hosts.some((host) => host.includes(query)),
        );
        const reply = {
          ...binding(request),
          kind: "credential-discover-response",
          status: "ok",
          items: matches
            .slice(0, request.limit)
            .map((item) => ({ id: item.id, name: item.name, hosts: [...item.hosts] })),
          truncated: matches.length > request.limit,
        };
        while (reply.items.length && payloadLength(reply) > MAX_MANAGED_PAYLOAD_BYTES) {
          reply.items.pop();
          reply.truncated = true;
        }
        this.#emit(reply);
        return;
      }
      if (request.kind === "cancel") {
        const pending = this.#pending.get(request.cancelRequestId);
        const canCancel = pending && sameBinding(request, pending.request);
        if (canCancel) this.#finish(pending, "denied");
        return this.#emit({
          ...binding(request),
          kind: "cancel-response",
          cancelRequestId: request.cancelRequestId,
          state: canCancel ? "cancelled" : "unknown",
        });
      }
      if (request.kind !== "credential-release") invalid();
      this.#activity.releases++;
      const item = this.#items.find((item) => item.id === request.request.query.id);
      const normalized = normalizeHttpsOrigin(request.origin);
      const status = this.#locked
        ? "locked"
        : !item || !normalized.ok || !item.origins.includes(normalized.origin)
          ? "not-found"
          : undefined;
      if (status)
        return this.#emit({
          ...binding(request),
          kind: "credential-release-response",
          origin: request.origin,
          approvalNonce: request.approvalNonce,
          status,
        });
      if (this.#pending.size >= 32 || this.#pending.has(request.requestId)) invalid();
      const deadline = request.timestamp + 180000;
      const timer = setTimeout(
        () => {
          const pending = this.#pending.get(request.requestId);
          if (pending)
            try {
              this.#finish(pending, "timeout");
            } catch {
              this.close();
            }
        },
        Math.max(0, deadline - now),
      );
      timer.unref?.();
      this.#pending.set(request.requestId, {
        request,
        item: item!,
        decisionRef: crypto.randomUUID(),
        deadline,
        timer,
      });
    } catch {
      if (!authenticated) this.close();
      return invalid();
    } finally {
      secret?.zeroize();
    }
  }
  close(): void {
    if (this.#closed) return;
    this.#closed = true;
    for (const pending of this.#pending.values()) clearTimeout(pending.timer);
    this.#pending.clear();
    this.#negotiated.clear();
    this.#seen.clear();
    for (const item of this.#items) {
      item.username.zeroize();
      item.password.zeroize();
    }
    this.#items = [];
    if (this.#transport instanceof NoiseTransport) this.#transport.zeroize();
  }
}
