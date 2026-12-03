/** Signed local authority metadata, never an authorization boolean supplied by the host. */
import { verifyMetadata } from "./bootstrap.ts";
import { isCanonicalUuid, isValidPrefixedId } from "./ids.ts";
import { MANAGED_DISCOVERY_PROFILE } from "./managed-peer.ts";

export const MAX_DISCOVERY_AUTHORIZATION_MS = 5000;
export interface DiscoveryAuthorizationBinding {
  readonly authority_id: string;
  readonly user_id: string;
  readonly connection_id: string;
  readonly receiver_epoch: string;
  readonly enrollment_ref: string;
  readonly generation: number;
  readonly peer_fingerprint: string;
  readonly profile: typeof MANAGED_DISCOVERY_PROFILE;
  readonly policy_revision: number;
  readonly operation: "negotiate" | "search" | "release";
  /** Stable operation/reservation identity; reauthorization does not consume quota again. */
  readonly operation_id: string;
  readonly scope_digest: string;
  /** Receiver generates a NEW challenge for every check, including each post-await recheck. */
  readonly check_nonce: string;
  /** Original receiver operation deadline; never renewed by a later authorization. */
  readonly operation_expires_at: number;
}
export interface DiscoveryAuthorizationBody extends DiscoveryAuthorizationBinding {
  readonly purpose: "gbb-discovery-authorization-v1";
  readonly issued_at: number;
  readonly expires_at: number;
}
export interface SignedDiscoveryAuthorization {
  readonly body: DiscoveryAuthorizationBody;
  readonly signature: string;
}
export interface DiscoveryAuthorizationRequestBody extends DiscoveryAuthorizationBinding {
  readonly purpose: "gbb-discovery-check-v1";
}
export interface SignedDiscoveryAuthorizationRequest {
  readonly body: DiscoveryAuthorizationRequestBody;
  readonly signature: string;
}
export type DiscoveryAuthorizationResult =
  | SignedDiscoveryAuthorization
  | {
      readonly denied: "FEATURE_DISABLED" | "FEATURE_UNAVAILABLE" | "RATE_LIMITED";
    };
const BINDING_FIELDS = [
  "authority_id",
  "user_id",
  "connection_id",
  "receiver_epoch",
  "enrollment_ref",
  "generation",
  "peer_fingerprint",
  "profile",
  "policy_revision",
  "operation",
  "operation_id",
  "scope_digest",
  "check_nonce",
  "operation_expires_at",
] as const;
function denied(): never {
  throw new Error("DISCOVERY_AUTHORITY_DENIED");
}
function record(raw: unknown, fields: readonly string[]): Record<string, unknown> {
  if (
    !raw ||
    typeof raw !== "object" ||
    Array.isArray(raw) ||
    ![Object.prototype, null].includes(Object.getPrototypeOf(raw)) ||
    Reflect.ownKeys(raw).length !== fields.length
  )
    denied();
  const descriptors = Object.getOwnPropertyDescriptors(raw);
  if (fields.some((field) => !descriptors[field] || !("value" in descriptors[field]!))) denied();
  return Object.fromEntries(fields.map((field) => [field, descriptors[field]!.value]));
}
function validateBinding(binding: Record<string, unknown>) {
  for (const field of [
    "authority_id",
    "receiver_epoch",
    "enrollment_ref",
    "operation_id",
    "check_nonce",
  ] as const)
    if (!isCanonicalUuid(binding[field])) denied();
  if (
    typeof binding.user_id !== "string" ||
    !/^[A-Za-z0-9_-]{1,128}$/.test(binding.user_id) ||
    typeof binding.connection_id !== "string" ||
    !isValidPrefixedId("connection", binding.connection_id)
  )
    denied();
  for (const field of ["peer_fingerprint", "scope_digest"] as const)
    if (typeof binding[field] !== "string" || !/^[0-9a-f]{64}$/.test(binding[field] as string))
      denied();
  for (const field of ["generation", "policy_revision", "operation_expires_at"] as const)
    if (!Number.isSafeInteger(binding[field]) || (binding[field] as number) < 1) denied();
  if (
    binding.profile !== MANAGED_DISCOVERY_PROFILE ||
    !["negotiate", "search", "release"].includes(binding.operation as string)
  )
    denied();
}
function signature(raw: unknown): string {
  if (
    typeof raw !== "string" ||
    !/^[A-Za-z0-9+/]{86}==$/.test(raw) ||
    atob(raw).length !== 64 ||
    btoa(atob(raw)) !== raw
  )
    denied();
  return raw;
}
/** Syntax only for Broker forwarding. This is NOT a successful signature/authority check. */
export function parseDiscoveryAuthorizationRequestEnvelope(
  raw: unknown,
): SignedDiscoveryAuthorizationRequest {
  try {
    const wrapper = record(raw, ["body", "signature"]);
    const body = record(wrapper.body, [...BINDING_FIELDS, "purpose"]);
    validateBinding(body);
    if (body.purpose !== "gbb-discovery-check-v1") denied();
    return Object.freeze({
      body: Object.freeze(body) as unknown as DiscoveryAuthorizationRequestBody,
      signature: signature(wrapper.signature),
    });
  } catch {
    return denied();
  }
}
/** Syntax only for Broker forwarding; the receiver still verifies its signer, nonce and time. */
export function parseDiscoveryAuthorizationEnvelope(raw: unknown): SignedDiscoveryAuthorization {
  try {
    const wrapper = record(raw, ["body", "signature"]);
    const body = record(wrapper.body, [...BINDING_FIELDS, "purpose", "issued_at", "expires_at"]);
    validateBinding(body);
    if (
      body.purpose !== "gbb-discovery-authorization-v1" ||
      !Number.isSafeInteger(body.issued_at) ||
      !Number.isSafeInteger(body.expires_at)
    )
      denied();
    const issued = body.issued_at as number,
      expires = body.expires_at as number;
    if (
      issued < 0 ||
      expires <= issued ||
      expires > issued + MAX_DISCOVERY_AUTHORIZATION_MS ||
      expires > (body.operation_expires_at as number)
    )
      denied();
    return Object.freeze({
      body: Object.freeze(body) as unknown as DiscoveryAuthorizationBody,
      signature: signature(wrapper.signature),
    });
  } catch {
    return denied();
  }
}

/** Proves the fresh challenge came from the enrolled receiver, not an ordinary host caller. */
export function parseDiscoveryAuthorizationRequest(
  raw: unknown,
  receiverPublicKey: string,
): Readonly<DiscoveryAuthorizationRequestBody> {
  try {
    const wrapper = parseDiscoveryAuthorizationRequestEnvelope(raw);
    const body = wrapper.body;
    if (
      body.purpose !== "gbb-discovery-check-v1" ||
      typeof wrapper.signature !== "string" ||
      !verifyMetadata(receiverPublicKey, body, wrapper.signature)
    )
      denied();
    return body;
  } catch {
    return denied();
  }
}

/**
 * Validates only this freshly challenged, short lease of authority. The authority transaction is
 * the policy linearization point; an opt-out immediately after it is not retroactive revocation.
 * Callers retain cancellation/revocation fences and reauthorize before publishing awaited data.
 */
export function parseDiscoveryAuthorization(
  raw: unknown,
  expected: DiscoveryAuthorizationBinding,
  authorityPublicKey: string,
  now: number,
): Readonly<DiscoveryAuthorizationBody> {
  try {
    const wrapper = parseDiscoveryAuthorizationEnvelope(raw);
    const body = wrapper.body;
    const binding = record(expected, BINDING_FIELDS);
    validateBinding(binding);
    if (
      BINDING_FIELDS.some((field) => body[field] !== binding[field]) ||
      body.purpose !== "gbb-discovery-authorization-v1" ||
      !Number.isSafeInteger(now) ||
      now < 0 ||
      !Number.isSafeInteger(body.issued_at) ||
      !Number.isSafeInteger(body.expires_at)
    )
      denied();
    const issued = body.issued_at as number,
      expires = body.expires_at as number;
    if (
      issued < 0 ||
      issued > now ||
      expires <= now ||
      expires <= issued ||
      expires > issued + MAX_DISCOVERY_AUTHORIZATION_MS ||
      expires > (binding.operation_expires_at as number)
    )
      denied();
    if (
      typeof wrapper.signature !== "string" ||
      !verifyMetadata(authorityPublicKey, body, wrapper.signature)
    )
      denied();
    return Object.freeze(body) as unknown as Readonly<DiscoveryAuthorizationBody>;
  } catch {
    return denied();
  }
}
