/**
 * Opaque prefixed ULID identifiers defined in docs/spec/06-tool-contracts.md §6.9.
 * Never expose Bitwarden vault item IDs as grant handles (SEC-1).
 */

const CROCKFORD_BASE32 = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

export const ID_PREFIXES = {
  connection: "bwc_",
  request: "bwr_",
  grant: "bwg_",
  itemRef: "bwi_",
  audit: "bwa_",
} as const;

export type IdKind = keyof typeof ID_PREFIXES;
export type ConnectionId = `bwc_${string}`;
export type RequestId = `bwr_${string}`;
export type GrantId = `bwg_${string}`;
export type ItemRef = `bwi_${string}`;
export type AuditEventRef = `bwa_${string}`;

const ULID_BODY_RE = /^[0-9A-HJKMNP-TV-Z]{26}$/;

function encodeTime(timestampMs: number): string {
  let remaining = Math.floor(timestampMs);
  let out = "";
  for (let i = 0; i < 10; i++) {
    out = (CROCKFORD_BASE32[remaining % 32] ?? "0") + out;
    remaining = Math.floor(remaining / 32);
  }
  return out;
}

function encodeRandom(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  let out = "";
  for (let i = 0; i < 16; i++) {
    out += CROCKFORD_BASE32[(bytes[i] ?? 0) & 31] ?? "0";
  }
  return out;
}

export function generateUlid(timestampMs: number = Date.now()): string {
  return encodeTime(timestampMs) + encodeRandom();
}

export function createConnectionId(nowMs?: number): ConnectionId {
  return `${ID_PREFIXES.connection}${generateUlid(nowMs)}`;
}

export function createRequestId(nowMs?: number): RequestId {
  return `${ID_PREFIXES.request}${generateUlid(nowMs)}`;
}

export function createGrantId(nowMs?: number): GrantId {
  return `${ID_PREFIXES.grant}${generateUlid(nowMs)}`;
}

export function createItemRef(nowMs?: number): ItemRef {
  return `${ID_PREFIXES.itemRef}${generateUlid(nowMs)}`;
}

export function createAuditEventRef(nowMs?: number): AuditEventRef {
  return `${ID_PREFIXES.audit}${generateUlid(nowMs)}`;
}

export function isValidPrefixedId(kind: IdKind, value: string): boolean {
  const prefix = ID_PREFIXES[kind];
  if (!value.startsWith(prefix)) {
    return false;
  }
  return ULID_BODY_RE.test(value.slice(prefix.length));
}

/** Canonical UUIDs accepted by the pinned Agent Access string correlation field. */
export function isCanonicalUuid(value: unknown): value is string {
  return (
    typeof value === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(value)
  );
}

export const CONNECTION_HANDLE_RE = /^c\.[0-9a-z]{22}$/;
export const REQUEST_HANDLE_RE = /^r\.[A-Za-z0-9_-]{22}$/;
export const HEX_64_RE = /^[0-9a-f]{64}$/;

export function isConnectionHandle(value: unknown): value is string {
  return typeof value === "string" && CONNECTION_HANDLE_RE.test(value);
}

export function isRequestHandle(value: unknown): value is string {
  return typeof value === "string" && REQUEST_HANDLE_RE.test(value);
}

export function isHex64(value: unknown): value is string {
  return typeof value === "string" && HEX_64_RE.test(value);
}
