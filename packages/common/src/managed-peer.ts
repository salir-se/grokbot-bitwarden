/**
 * OUR local managed peer profile, carried inside the existing encrypted v0 envelopes.
 * These private wire DTOs belong only to the receiver and managed peer, never host IPC.
 * A fixture decision is NOT verified physical-human approval. Stock v0 has no such profile.
 */
import { hashBytes, metadataBytes, type RequestScope } from "./bootstrap.ts";
import { isCanonicalUuid, isValidPrefixedId } from "./ids.ts";
import { extractRegistrableDomain, normalizeHttpsOrigin } from "./origin.ts";
import { SecretBytes } from "./secret.ts";
import { sanitizeDiscoveryItemName, validateSearchBitwardenItemsInput } from "./validators.ts";

export const MANAGED_DISCOVERY_PROFILE = "gbb-managed-discovery-v1";
export const MANAGED_DISCOVERY_FEATURES = [
  "metadata-search-v1",
  "credential-query-id-v0",
  "explicit-owner-fixture-decision-v1",
] as const;
// v0 CBOR encodes ciphertext as a numeric array (up to 2 bytes/byte), then base64 expands it.
// Reserve packet/header space so every accepted payload fits the unchanged 65,535-byte envelope.
export const MAX_MANAGED_PAYLOAD_BYTES = 24000;
function itemDigest(id: string): string {
  const bytes = new TextEncoder().encode(id);
  try {
    return hashBytes(bytes);
  } finally {
    bytes.fill(0);
  }
}
interface Binding {
  readonly type: "gbb_managed_peer";
  readonly profile: typeof MANAGED_DISCOVERY_PROFILE;
  readonly requestId: string;
  readonly receiverEpoch: string;
  readonly scopeDigest: string;
  readonly policyRevision: number;
  readonly timestamp: number;
}
export interface ManagedItem {
  readonly id: string;
  readonly name: string;
  readonly hosts: readonly string[];
}
export interface ManagedCredential {
  readonly username: string;
  readonly password: string;
  readonly domain: string;
  readonly uri: string;
}
export type ManagedPeerMessage = Binding &
  (
    | { readonly kind: "capabilities-request"; readonly nonce: string }
    | {
        readonly kind: "capabilities-response";
        readonly nonce: string;
        readonly features: typeof MANAGED_DISCOVERY_FEATURES;
      }
    | {
        readonly kind: "credential-discover";
        readonly query: string;
        readonly limit: number;
      }
    | ({ readonly kind: "credential-discover-response" } & (
        | {
            readonly status: "ok";
            readonly items: readonly ManagedItem[];
            readonly truncated: boolean;
          }
        | { readonly status: "locked" | "unsupported" | "denied" }
      ))
    | {
        readonly kind: "credential-release";
        readonly origin: string;
        readonly approvalNonce: string;
        readonly request: {
          readonly type: "credential_request";
          readonly query: { readonly id: string };
          readonly timestamp: number;
          readonly requestId: string;
        };
      }
    | ({
        readonly kind: "credential-release-response";
        readonly origin: string;
        readonly approvalNonce: string;
      } & (
        | {
            readonly status: "approved";
            readonly decisionSource: "explicit-owner-fixture";
            readonly selectedItemDigest: string;
            readonly credential: ManagedCredential;
          }
        | {
            readonly status: "denied" | "locked" | "not-found" | "timeout" | "unsupported";
          }
      ))
    | { readonly kind: "cancel"; readonly cancelRequestId: string }
    | {
        readonly kind: "cancel-response";
        readonly cancelRequestId: string;
        readonly state: "cancelled" | "unknown";
      }
  );
const BASE_FIELDS = [
  "type",
  "profile",
  "kind",
  "requestId",
  "receiverEpoch",
  "scopeDigest",
  "policyRevision",
  "timestamp",
];
const SCOPE_FIELDS = [
  "user_id",
  "connection_id",
  "conversation_id",
  "agent_id",
  "browser_id",
  "receiver_epoch",
] as const;
function invalid(): never {
  throw new Error("PROTOCOL_ERROR");
}
function record(raw: unknown, fields?: readonly string[]): Record<string, unknown> {
  if (
    !raw ||
    typeof raw !== "object" ||
    Array.isArray(raw) ||
    ![Object.prototype, null].includes(Object.getPrototypeOf(raw))
  )
    invalid();
  const keys = Reflect.ownKeys(raw);
  if (
    keys.some((key) => typeof key !== "string") ||
    (fields && (keys.length !== fields.length || fields.some((key) => !keys.includes(key))))
  )
    invalid();
  const copy: Record<string, unknown> = Object.create(null);
  for (const key of keys as string[]) {
    const descriptor = Object.getOwnPropertyDescriptor(raw, key);
    if (!descriptor || !("value" in descriptor) || !descriptor.enumerable) invalid();
    Object.defineProperty(copy, key, {
      value: descriptor.value,
      enumerable: true,
    });
  }
  return copy;
}
function array(raw: unknown, maximum: number): unknown[] {
  if (!Array.isArray(raw) || raw.length > maximum || Reflect.ownKeys(raw).length !== raw.length + 1)
    invalid();
  return Array.from({ length: raw.length }, (_, i) => {
    const descriptor = Object.getOwnPropertyDescriptor(raw, String(i));
    if (!descriptor || !("value" in descriptor)) invalid();
    return descriptor.value;
  });
}
function text(value: unknown, maximum: number, minimum = 1): string {
  if (
    typeof value !== "string" ||
    value.length < minimum ||
    value.length > maximum ||
    /\p{Cs}/u.test(value)
  )
    invalid();
  return value;
}
function rawId(value: unknown): string {
  const id = text(value, 1024);
  if (/[\p{Cc}\p{Cf}]/u.test(id)) invalid();
  return id;
}
function hex(value: unknown): value is string {
  return typeof value === "string" && /^[0-9a-f]{64}$/.test(value);
}
function origin(value: unknown): string {
  const normalized = normalizeHttpsOrigin(text(value, 2083));
  if (!normalized.ok || normalized.origin !== value) invalid();
  return normalized.origin;
}
function fields(raw: unknown, extra: readonly string[]) {
  return record(raw, [...BASE_FIELDS, ...extra]);
}
function parse(raw: unknown): ManagedPeerMessage {
  const header = record(raw);
  if (
    header.type !== "gbb_managed_peer" ||
    header.profile !== MANAGED_DISCOVERY_PROFILE ||
    !isCanonicalUuid(header.requestId) ||
    !isCanonicalUuid(header.receiverEpoch) ||
    !hex(header.scopeDigest) ||
    !Number.isSafeInteger(header.policyRevision) ||
    (header.policyRevision as number) < 1 ||
    !Number.isSafeInteger(header.timestamp) ||
    (header.timestamp as number) < 0
  )
    invalid();
  let value: Record<string, unknown>;
  switch (header.kind) {
    case "capabilities-request":
    case "capabilities-response": {
      value = fields(
        raw,
        header.kind === "capabilities-request" ? ["nonce"] : ["nonce", "features"],
      );
      if (!isCanonicalUuid(value.nonce)) invalid();
      if (header.kind === "capabilities-response") {
        const features = array(value.features, 3);
        if (
          features.length !== 3 ||
          features.some((feature, i) => feature !== MANAGED_DISCOVERY_FEATURES[i])
        )
          invalid();
        value = { ...value, features };
      }
      break;
    }
    case "credential-discover": {
      value = fields(raw, ["query", "limit"]);
      const input = validateSearchBitwardenItemsInput({
        query: value.query,
        limit: value.limit,
      });
      if (!input.ok || value.limit === undefined) invalid();
      break;
    }
    case "credential-discover-response": {
      if (header.status !== "ok") {
        value = fields(raw, ["status"]);
        if (!["locked", "unsupported", "denied"].includes(value.status as string)) invalid();
        break;
      }
      value = fields(raw, ["status", "items", "truncated"]);
      if (typeof value.truncated !== "boolean") invalid();
      const seen = new Set<string>();
      const items = array(value.items, 10).map((rawItem) => {
        const item = record(rawItem, ["id", "name", "hosts"]);
        const id = rawId(item.id),
          name = text(item.name, 240);
        if (
          seen.has(id) ||
          Array.from(name).length > 120 ||
          sanitizeDiscoveryItemName(name) !== name
        )
          invalid();
        seen.add(id);
        const hosts = array(item.hosts, 5).map((host) => {
          if (
            typeof host !== "string" ||
            host.length > 253 ||
            extractRegistrableDomain(host) !== host
          )
            invalid();
          return host;
        });
        if (new Set(hosts).size !== hosts.length) invalid();
        return { id, name, hosts };
      });
      value = { ...value, items };
      break;
    }
    case "credential-release": {
      value = fields(raw, ["origin", "approvalNonce", "request"]);
      origin(value.origin);
      if (!isCanonicalUuid(value.approvalNonce)) invalid();
      const request = record(value.request, ["type", "query", "timestamp", "requestId"]);
      const query = record(request.query, ["id"]);
      rawId(query.id);
      if (
        request.type !== "credential_request" ||
        request.timestamp !== header.timestamp ||
        request.requestId !== header.requestId
      )
        invalid();
      value = { ...value, request: { ...request, query } };
      break;
    }
    case "credential-release-response": {
      const extras = ["origin", "approvalNonce", "status"];
      if (header.status === "approved")
        extras.push("decisionSource", "selectedItemDigest", "credential");
      value = fields(raw, extras);
      const approvedOrigin = origin(value.origin);
      if (!isCanonicalUuid(value.approvalNonce)) invalid();
      if (header.status === "approved") {
        if (value.decisionSource !== "explicit-owner-fixture" || !hex(value.selectedItemDigest))
          invalid();
        const credential = record(value.credential, ["username", "password", "domain", "uri"]);
        text(credential.username, 4096, 0);
        text(credential.password, 16384, 0);
        const uri = normalizeHttpsOrigin(text(credential.uri, 4096));
        const domain = normalizeHttpsOrigin("https://" + text(credential.domain, 253));
        if (
          !uri.ok ||
          uri.origin !== approvedOrigin ||
          !domain.ok ||
          domain.host !== credential.domain ||
          new URL(approvedOrigin).hostname !== credential.domain
        )
          invalid();
        value = { ...value, credential };
      } else if (
        !["denied", "locked", "not-found", "timeout", "unsupported"].includes(
          value.status as string,
        )
      )
        invalid();
      break;
    }
    case "cancel":
    case "cancel-response": {
      value = fields(
        raw,
        header.kind === "cancel" ? ["cancelRequestId"] : ["cancelRequestId", "state"],
      );
      if (!isCanonicalUuid(value.cancelRequestId) || value.cancelRequestId === value.requestId)
        invalid();
      if (
        header.kind === "cancel-response" &&
        value.state !== "cancelled" &&
        value.state !== "unknown"
      )
        invalid();
      break;
    }
    default:
      return invalid();
  }
  return value as unknown as ManagedPeerMessage;
}

/** Fixed diagnostics only. Callers must zeroize this buffer after transport encryption. */
export function encodeManagedPeerMessage(raw: unknown): SecretBytes {
  try {
    const message = parse(raw);
    const bytes = new TextEncoder().encode(JSON.stringify(message));
    try {
      if (bytes.length > MAX_MANAGED_PAYLOAD_BYTES) invalid();
      return SecretBytes.fromBytes(bytes);
    } finally {
      bytes.fill(0);
    }
  } catch {
    return invalid();
  }
}

/** Decoded DTO lifetime is receiver/peer-only; do not log, checkpoint or return it through IPC. */
export function decodeManagedPeerMessage(secret: SecretBytes): ManagedPeerMessage {
  try {
    if (
      !(secret instanceof SecretBytes) ||
      secret.byteLength > MAX_MANAGED_PAYLOAD_BYTES ||
      secret.isZeroized
    )
      invalid();
    return secret.expose((bytes) =>
      parse(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes))),
    );
  } catch {
    return invalid();
  }
}

/** Match only to an existing pending operation; successful matching does not authorize disclosure. */
export function matchManagedReply(
  pending: unknown,
  rawReply: unknown,
): asserts rawReply is ManagedPeerMessage {
  try {
    const request = parse(pending),
      reply = parse(rawReply);
    for (const key of ["requestId", "receiverEpoch", "scopeDigest", "policyRevision"] as const)
      if (request[key] !== reply[key]) invalid();
    switch (request.kind) {
      case "capabilities-request":
        if (reply.kind !== "capabilities-response" || reply.nonce !== request.nonce) invalid();
        return;
      case "credential-discover":
        if (
          reply.kind !== "credential-discover-response" ||
          (reply.status === "ok" && reply.items.length > request.limit)
        )
          invalid();
        return;
      case "credential-release":
        if (
          reply.kind !== "credential-release-response" ||
          request.origin !== reply.origin ||
          request.approvalNonce !== reply.approvalNonce
        )
          invalid();
        if (
          reply.status === "approved" &&
          reply.selectedItemDigest !== itemDigest(request.request.query.id)
        )
          invalid();
        return;
      case "cancel":
        if (reply.kind !== "cancel-response" || request.cancelRequestId !== reply.cancelRequestId)
          invalid();
        return;
      default:
        return invalid();
    }
  } catch {
    return invalid();
  }
}

/** Digest the complete canonical context; never truncate 128-character context fields. */
export function managedScopeDigest(raw: unknown): string {
  try {
    const scope = record(raw, SCOPE_FIELDS);
    if (
      SCOPE_FIELDS.some(
        (key) =>
          typeof scope[key] !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(scope[key] as string),
      ) ||
      !isCanonicalUuid(scope.receiver_epoch) ||
      !isValidPrefixedId("connection", scope.connection_id as string)
    )
      invalid();
    return hashBytes(
      metadataBytes({
        purpose: "gbb-discovery-scope-v1",
        ...(scope as RequestScope),
      }),
    );
  } catch {
    return invalid();
  }
}
