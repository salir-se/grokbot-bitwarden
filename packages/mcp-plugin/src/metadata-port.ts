import { redactLeakedTokens } from "@salir/gbb-common";

import type { TokenVerifier } from "./auth.ts";
import type { ExtensionFillPort } from "./extension-fill.ts";
import type { PublicOriginEnv } from "./public-origin.ts";
import type { PushEnv } from "./push.ts";

export interface TrustedNativeContext {
  readonly conversationId: string;
  readonly agentId: string;
  readonly browserId: string;
}

export type MetadataFreshness = "live" | "stale" | "unknown";

export type OwnedConnectionState =
  "unpaired" | "paired" | "locked" | "offline" | "noise_desync" | "revoked" | "paused" | "unknown";

export interface OwnedConnectionStatus {
  readonly track: "track2_public_mcp_companion";
  readonly guidanceOnly: false;
  readonly nativeAutofillAvailable: false;
  readonly source: string;
  readonly sampledAt: string;
  readonly expiresAt: string | null;
  readonly freshness: MetadataFreshness;
  readonly state: OwnedConnectionState;
  readonly userClientOnline: boolean | null;
  readonly pausedUntil: string | null;
  readonly capabilities: {
    readonly nativeFill: false;
    readonly metadataDiscovery: false;
  };
  readonly safeNextActions: ReadonlyArray<string>;
}

export type MetadataDeliveryState = "pending" | "delivered" | "cancelled" | "expired" | "unknown";
export type MetadataApprovalState = "pending" | "not_verified" | "denied" | "expired" | "unknown";
export type MetadataSubmissionState = "none" | "submitted_unverified_signin" | "unknown";

export interface MetadataDiagnosticsResult {
  readonly track: "track2_public_mcp_companion";
  readonly guidanceOnly: false;
  readonly nativeAutofillAvailable: false;
  readonly source: string;
  readonly sampledAt: string;
  readonly expiresAt: string | null;
  readonly freshness: MetadataFreshness;
  readonly requestId: string | null;
  readonly connectionId: string | null;
  readonly deliveryState: MetadataDeliveryState;
  readonly approvalState: MetadataApprovalState;
  readonly submissionState: MetadataSubmissionState;
  readonly killSwitchActive: boolean;
  readonly quietHoursActive: boolean;
  readonly safeNextActions: ReadonlyArray<string>;
}

export interface CancelMetadataWaitResult {
  readonly track: "track2_public_mcp_companion";
  readonly guidanceOnly: false;
  readonly nativeAutofillAvailable: false;
  readonly source: string;
  readonly requestId: string;
  readonly waitCancelled: boolean;
  readonly nativeEffectRetracted: false;
  readonly priorSubmissionRetained: boolean;
  readonly state: "wait_cancelled" | "already_terminal" | "unknown";
  readonly safeNextActions: ReadonlyArray<string>;
}

export type MetadataErrorCode =
  | "SOURCE_UNAVAILABLE"
  | "NOT_FOUND"
  | "RATE_LIMITED"
  | "QUIET_HOURS_ACTIVE"
  | "KILL_SWITCH_ACTIVE"
  | "IDEMPOTENCY_CONFLICT";

export type MetadataErrorNextAction =
  "retry" | "retry_after" | "use_secure_form" | "wait_user_client" | "ask_user" | "none";

export interface MetadataPortError {
  readonly code: MetadataErrorCode;
  readonly message: string;
  readonly isSafeToRetry: boolean;
  readonly nextAction: MetadataErrorNextAction;
  readonly retryAfterS?: number;
}

export type MetadataPortResult<T> =
  | { readonly ok: true; readonly data: T }
  | { readonly ok: false; readonly error: MetadataPortError };

export interface OwnedConnectionStatusQuery {
  readonly userId: string;
  readonly connectionId?: string;
  readonly includeGuidance: boolean;
}

export interface MetadataDiagnosticsQuery {
  readonly userId: string;
  readonly trustedContext: TrustedNativeContext;
  readonly requestId?: string;
  readonly connectionId?: string;
}

export interface CancelMetadataWaitCommand {
  readonly userId: string;
  readonly trustedContext: TrustedNativeContext;
  readonly requestId: string;
  readonly reason: string;
}

export interface MetadataPort {
  getOwnedConnectionStatus(
    query: OwnedConnectionStatusQuery,
  ): Promise<MetadataPortResult<OwnedConnectionStatus>>;
  getMetadataDiagnostics(
    query: MetadataDiagnosticsQuery,
  ): Promise<MetadataPortResult<MetadataDiagnosticsResult>>;
  cancelMetadataWait(
    command: CancelMetadataWaitCommand,
  ): Promise<MetadataPortResult<CancelMetadataWaitResult>>;
}

export interface McpIdempotencyStub {
  fetch(input: Request | string, init?: RequestInit): Promise<Response>;
}

export interface McpIdempotencyNamespace {
  idFromName(name: string): unknown;
  get(id: never): McpIdempotencyStub;
}

/** The Durable Object namespace that holds every access page session. */
export interface PairingSessionNamespace {
  idFromName(name: string): unknown;
  get(id: never): { fetch(request: Request): Promise<Response> };
}

export interface McpPluginEnv extends PushEnv, PublicOriginEnv {
  readonly MCP_ADMIN_TOKEN?: string;
  readonly APP_ENV?: string;
  readonly MCP_OAUTH_ISSUER?: string;
  readonly MCP_RESOURCE_ORIGIN?: string;
  readonly MCP_OAUTH_JWKS_URL?: string;
  readonly MCP_OAUTH_PUBLIC_KEY_JWK?: string;
  readonly MCP_COMPANION_METADATA_SERVICE?: { fetch(request: Request): Promise<Response> };
  readonly MCP_IDEMPOTENCY_DO?: McpIdempotencyNamespace;
  readonly PAIRING_SESSIONS?: PairingSessionNamespace;
  readonly metadataPort?: MetadataPort;
  readonly tokenVerifier?: TokenVerifier;
  readonly extensionFillPort?: ExtensionFillPort;
}

export interface IdempotencyRecord {
  readonly fingerprint: string;
  readonly outcomeJson: string;
}

export interface IdempotencyStore {
  get(key: string): Promise<IdempotencyRecord | null>;
  set(key: string, record: IdempotencyRecord): Promise<void>;
}

const DEFAULT_IDEMPOTENCY_MAX_ENTRIES = 1_000;

export class InMemoryIdempotencyStore implements IdempotencyStore {
  readonly #records = new Map<string, IdempotencyRecord>();
  readonly #maxEntries: number;

  constructor(maxEntries = DEFAULT_IDEMPOTENCY_MAX_ENTRIES) {
    this.#maxEntries = Math.max(1, maxEntries);
  }

  async get(key: string): Promise<IdempotencyRecord | null> {
    return this.#records.get(key) ?? null;
  }

  async set(key: string, record: IdempotencyRecord): Promise<void> {
    if (!this.#records.has(key) && this.#records.size >= this.#maxEntries) {
      const oldestKey = this.#records.keys().next().value;
      if (oldestKey !== undefined) {
        this.#records.delete(oldestKey);
      }
    }

    this.#records.set(key, record);
  }
}

export class DurableObjectIdempotencyStore implements IdempotencyStore {
  readonly #namespace: McpIdempotencyNamespace;

  constructor(namespace: McpIdempotencyNamespace) {
    this.#namespace = namespace;
  }

  async get(key: string): Promise<IdempotencyRecord | null> {
    const stub = this.#namespace.get(this.#namespace.idFromName(key) as never);
    const response = await stub.fetch("https://mcp-idempotency.internal/record", {
      method: "GET",
    });

    if (response.status === 404) {
      return null;
    }

    if (!response.ok) {
      throw new Error("Failed to read idempotency state");
    }

    const parsed = (await response.json()) as unknown;

    if (
      !isPlainObject(parsed) ||
      typeof parsed.fingerprint !== "string" ||
      typeof parsed.outcomeJson !== "string"
    ) {
      throw new Error("Corrupted idempotency record");
    }

    return {
      fingerprint: parsed.fingerprint,
      outcomeJson: parsed.outcomeJson,
    };
  }

  async set(key: string, record: IdempotencyRecord): Promise<void> {
    const stub = this.#namespace.get(this.#namespace.idFromName(key) as never);
    const response = await stub.fetch("https://mcp-idempotency.internal/record", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(record),
    });

    if (!response.ok) {
      throw new Error("Failed to store idempotency state");
    }
  }
}

export function resolveIdempotencyStore(env?: McpPluginEnv): IdempotencyStore | null {
  if (env?.MCP_IDEMPOTENCY_DO) {
    return new DurableObjectIdempotencyStore(env.MCP_IDEMPOTENCY_DO);
  }

  return null;
}

function sortJsonValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => (item === undefined ? null : sortJsonValue(item)));
  }

  if (value !== null && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, entryValue]) => entryValue !== undefined)
      .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0));
    const sorted: Record<string, unknown> = {};

    for (const [key, entryValue] of entries) {
      sorted[key] = sortJsonValue(entryValue);
    }

    return sorted;
  }

  return value;
}

export function canonicalJsonStringify(value: unknown): string {
  return JSON.stringify(sortJsonValue(value));
}

export async function computeIdempotencyFingerprint(input: {
  readonly ownerId: string;
  readonly trustedContext: TrustedNativeContext | null;
  readonly toolName: string;
  readonly argsWithoutIdempotencyKey: Readonly<Record<string, unknown>>;
}): Promise<string> {
  const canonical = canonicalJsonStringify({
    ownerId: input.ownerId,
    trustedContext: input.trustedContext,
    toolName: input.toolName,
    argsWithoutIdempotencyKey: input.argsWithoutIdempotencyKey,
  });
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(canonical));
  const bytes = new Uint8Array(digest);

  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

const VALID_FRESHNESS = new Set<string>(["live", "stale", "unknown"]);
const VALID_OWNED_STATES = new Set<string>([
  "unpaired",
  "paired",
  "locked",
  "offline",
  "noise_desync",
  "revoked",
  "paused",
  "unknown",
]);
const VALID_DELIVERY_STATES = new Set<string>([
  "pending",
  "delivered",
  "cancelled",
  "expired",
  "unknown",
]);
const VALID_APPROVAL_STATES = new Set<string>([
  "pending",
  "not_verified",
  "denied",
  "expired",
  "unknown",
]);
const VALID_SUBMISSION_STATES = new Set<string>(["none", "submitted_unverified_signin", "unknown"]);
const VALID_CANCEL_STATES = new Set<string>(["wait_cancelled", "already_terminal", "unknown"]);

const OWNED_STATUS_KEYS = new Set<string>([
  "track",
  "guidanceOnly",
  "nativeAutofillAvailable",
  "source",
  "sampledAt",
  "expiresAt",
  "freshness",
  "state",
  "userClientOnline",
  "pausedUntil",
  "capabilities",
  "safeNextActions",
]);

const DIAGNOSTICS_KEYS = new Set<string>([
  "track",
  "guidanceOnly",
  "nativeAutofillAvailable",
  "source",
  "sampledAt",
  "expiresAt",
  "freshness",
  "requestId",
  "connectionId",
  "deliveryState",
  "approvalState",
  "submissionState",
  "killSwitchActive",
  "quietHoursActive",
  "safeNextActions",
]);

const CANCEL_KEYS = new Set<string>([
  "track",
  "guidanceOnly",
  "nativeAutofillAvailable",
  "source",
  "requestId",
  "waitCancelled",
  "nativeEffectRetracted",
  "priorSubmissionRetained",
  "state",
  "safeNextActions",
]);

const CAPABILITIES_KEYS = new Set<string>(["nativeFill", "metadataDiscovery"]);

function hasOnlyAllowedKeys(
  record: Record<string, unknown>,
  allowed: ReadonlySet<string>,
): boolean {
  for (const key of Object.keys(record)) {
    if (!allowed.has(key)) {
      return false;
    }
  }

  return true;
}

function containsLeakedSecretValue(value: unknown): boolean {
  const serialized = JSON.stringify(value);
  if (typeof serialized !== "string") {
    return false;
  }

  return redactLeakedTokens(serialized, { connectCardActive: true }).matched;
}

function isSafeStringArray(value: unknown, maxItems = 10, maxLen = 240): value is string[] {
  if (!Array.isArray(value) || value.length > maxItems) {
    return false;
  }

  return value.every((item) => typeof item === "string" && item.length <= maxLen);
}

function invalidMetadataShape(detail: string): MetadataPortResult<never> {
  return {
    ok: false,
    error: {
      code: "SOURCE_UNAVAILABLE",
      message: `Metadata source rejected: ${detail}`,
      isSafeToRetry: false,
      nextAction: "use_secure_form",
    },
  };
}

export function sanitizeOwnedConnectionStatus(
  raw: unknown,
): MetadataPortResult<OwnedConnectionStatus> {
  if (!isPlainObject(raw) || !hasOnlyAllowedKeys(raw, OWNED_STATUS_KEYS)) {
    return invalidMetadataShape("unexpected status payload shape");
  }

  if (containsLeakedSecretValue(raw)) {
    return invalidMetadataShape("disallowed token pattern in status payload");
  }

  if (
    typeof raw.source !== "string" ||
    raw.source.length === 0 ||
    raw.source.length > 80 ||
    typeof raw.sampledAt !== "string" ||
    raw.sampledAt.length === 0 ||
    raw.sampledAt.length > 64 ||
    (raw.expiresAt !== null && (typeof raw.expiresAt !== "string" || raw.expiresAt.length > 64)) ||
    typeof raw.freshness !== "string" ||
    !VALID_FRESHNESS.has(raw.freshness) ||
    typeof raw.state !== "string" ||
    !VALID_OWNED_STATES.has(raw.state) ||
    (raw.userClientOnline !== null && typeof raw.userClientOnline !== "boolean") ||
    (raw.pausedUntil !== null &&
      (typeof raw.pausedUntil !== "string" || raw.pausedUntil.length > 64)) ||
    !isPlainObject(raw.capabilities) ||
    !hasOnlyAllowedKeys(raw.capabilities, CAPABILITIES_KEYS) ||
    raw.capabilities.nativeFill !== false ||
    raw.capabilities.metadataDiscovery !== false ||
    !isSafeStringArray(raw.safeNextActions)
  ) {
    return invalidMetadataShape("invalid status fields");
  }

  return {
    ok: true,
    data: {
      track: "track2_public_mcp_companion",
      guidanceOnly: false,
      nativeAutofillAvailable: false,
      source: raw.source,
      sampledAt: raw.sampledAt,
      expiresAt: raw.expiresAt,
      freshness: raw.freshness as MetadataFreshness,
      state: raw.state as OwnedConnectionState,
      userClientOnline: raw.userClientOnline,
      pausedUntil: raw.pausedUntil,
      capabilities: {
        nativeFill: false,
        metadataDiscovery: false,
      },
      safeNextActions: [...raw.safeNextActions],
    },
  };
}

export function sanitizeMetadataDiagnostics(
  raw: unknown,
): MetadataPortResult<MetadataDiagnosticsResult> {
  if (!isPlainObject(raw) || !hasOnlyAllowedKeys(raw, DIAGNOSTICS_KEYS)) {
    return invalidMetadataShape("unexpected diagnostics payload shape");
  }

  if (containsLeakedSecretValue(raw)) {
    return invalidMetadataShape("disallowed token pattern in diagnostics payload");
  }

  if (
    typeof raw.source !== "string" ||
    raw.source.length === 0 ||
    raw.source.length > 80 ||
    typeof raw.sampledAt !== "string" ||
    raw.sampledAt.length === 0 ||
    raw.sampledAt.length > 64 ||
    (raw.expiresAt !== null && (typeof raw.expiresAt !== "string" || raw.expiresAt.length > 64)) ||
    typeof raw.freshness !== "string" ||
    !VALID_FRESHNESS.has(raw.freshness) ||
    (raw.requestId !== null && (typeof raw.requestId !== "string" || raw.requestId.length > 64)) ||
    (raw.connectionId !== null &&
      (typeof raw.connectionId !== "string" || raw.connectionId.length > 64)) ||
    typeof raw.deliveryState !== "string" ||
    !VALID_DELIVERY_STATES.has(raw.deliveryState) ||
    typeof raw.approvalState !== "string" ||
    !VALID_APPROVAL_STATES.has(raw.approvalState) ||
    typeof raw.submissionState !== "string" ||
    !VALID_SUBMISSION_STATES.has(raw.submissionState) ||
    typeof raw.killSwitchActive !== "boolean" ||
    typeof raw.quietHoursActive !== "boolean" ||
    !isSafeStringArray(raw.safeNextActions)
  ) {
    return invalidMetadataShape("invalid diagnostics fields");
  }

  return {
    ok: true,
    data: {
      track: "track2_public_mcp_companion",
      guidanceOnly: false,
      nativeAutofillAvailable: false,
      source: raw.source,
      sampledAt: raw.sampledAt,
      expiresAt: raw.expiresAt,
      freshness: raw.freshness as MetadataFreshness,
      requestId: raw.requestId,
      connectionId: raw.connectionId,
      deliveryState: raw.deliveryState as MetadataDeliveryState,
      approvalState: raw.approvalState as MetadataApprovalState,
      submissionState: raw.submissionState as MetadataSubmissionState,
      killSwitchActive: raw.killSwitchActive,
      quietHoursActive: raw.quietHoursActive,
      safeNextActions: [...raw.safeNextActions],
    },
  };
}

export function sanitizeCancelMetadataWait(
  raw: unknown,
): MetadataPortResult<CancelMetadataWaitResult> {
  if (!isPlainObject(raw) || !hasOnlyAllowedKeys(raw, CANCEL_KEYS)) {
    return invalidMetadataShape("unexpected wait cancellation payload shape");
  }

  if (containsLeakedSecretValue(raw)) {
    return invalidMetadataShape("disallowed token pattern in cancellation payload");
  }

  if (
    typeof raw.source !== "string" ||
    raw.source.length === 0 ||
    raw.source.length > 80 ||
    typeof raw.requestId !== "string" ||
    raw.requestId.length === 0 ||
    raw.requestId.length > 64 ||
    typeof raw.waitCancelled !== "boolean" ||
    raw.nativeEffectRetracted !== false ||
    typeof raw.priorSubmissionRetained !== "boolean" ||
    typeof raw.state !== "string" ||
    !VALID_CANCEL_STATES.has(raw.state) ||
    !isSafeStringArray(raw.safeNextActions)
  ) {
    return invalidMetadataShape("invalid wait cancellation fields");
  }

  return {
    ok: true,
    data: {
      track: "track2_public_mcp_companion",
      guidanceOnly: false,
      nativeAutofillAvailable: false,
      source: raw.source,
      requestId: raw.requestId,
      waitCancelled: raw.waitCancelled,
      nativeEffectRetracted: false,
      priorSubmissionRetained: raw.priorSubmissionRetained,
      state: raw.state as "wait_cancelled" | "already_terminal" | "unknown",
      safeNextActions: [...raw.safeNextActions],
    },
  };
}

const VALID_ERROR_CODES = new Set<string>([
  "SOURCE_UNAVAILABLE",
  "NOT_FOUND",
  "RATE_LIMITED",
  "QUIET_HOURS_ACTIVE",
  "KILL_SWITCH_ACTIVE",
  "IDEMPOTENCY_CONFLICT",
]);

const VALID_ERROR_NEXT_ACTIONS = new Set<string>([
  "retry",
  "retry_after",
  "use_secure_form",
  "wait_user_client",
  "ask_user",
  "none",
]);

function parseServiceErrorEnvelope(raw: unknown): MetadataPortResult<never> {
  if (
    isPlainObject(raw) &&
    raw.ok === false &&
    isPlainObject(raw.error) &&
    typeof raw.error.code === "string" &&
    VALID_ERROR_CODES.has(raw.error.code) &&
    typeof raw.error.message === "string" &&
    typeof raw.error.isSafeToRetry === "boolean" &&
    typeof raw.error.nextAction === "string" &&
    VALID_ERROR_NEXT_ACTIONS.has(raw.error.nextAction)
  ) {
    const safeMessage = redactLeakedTokens(raw.error.message.slice(0, 300), {
      connectCardActive: true,
    }).redacted;

    return {
      ok: false,
      error: {
        code: raw.error.code as MetadataErrorCode,
        message: safeMessage,
        isSafeToRetry: raw.error.isSafeToRetry,
        nextAction: raw.error.nextAction as MetadataErrorNextAction,
        ...(typeof raw.error.retryAfterS === "number" &&
        Number.isInteger(raw.error.retryAfterS) &&
        raw.error.retryAfterS >= 1
          ? { retryAfterS: raw.error.retryAfterS }
          : {}),
      },
    };
  }

  return invalidMetadataShape("backend error response could not be verified");
}

async function callMetadataService<T>(
  service: { fetch(request: Request): Promise<Response> },
  path: string,
  payload: unknown,
  sanitize: (raw: unknown) => MetadataPortResult<T>,
): Promise<MetadataPortResult<T>> {
  try {
    const response = await service.fetch(
      new Request(`https://metadata-service.internal${path}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
      }),
    );

    const raw = (await response.json()) as unknown;

    if (!response.ok || (isPlainObject(raw) && raw.ok === false)) {
      return parseServiceErrorEnvelope(raw);
    }

    if (isPlainObject(raw) && raw.ok === true && "data" in raw) {
      return sanitize(raw.data);
    }

    return sanitize(raw);
  } catch {
    return {
      ok: false,
      error: {
        code: "SOURCE_UNAVAILABLE",
        message: "Metadata backend is unreachable.",
        isSafeToRetry: false,
        nextAction: "use_secure_form",
      },
    };
  }
}

export function createServiceBindingMetadataPort(service: {
  fetch(request: Request): Promise<Response>;
}): MetadataPort {
  return {
    getOwnedConnectionStatus(query) {
      return callMetadataService(
        service,
        "/owned-connection-status",
        query,
        sanitizeOwnedConnectionStatus,
      );
    },
    getMetadataDiagnostics(query) {
      return callMetadataService(
        service,
        "/metadata-diagnostics",
        query,
        sanitizeMetadataDiagnostics,
      );
    },
    cancelMetadataWait(command) {
      return callMetadataService(
        service,
        "/cancel-metadata-wait",
        command,
        sanitizeCancelMetadataWait,
      );
    },
  };
}

export function resolveMetadataPort(env?: McpPluginEnv): MetadataPort | null {
  if (env?.metadataPort) {
    return env.metadataPort;
  }

  if (env?.MCP_COMPANION_METADATA_SERVICE) {
    return createServiceBindingMetadataPort(env.MCP_COMPANION_METADATA_SERVICE);
  }

  return null;
}

export function unavailableMetadataPortError(): MetadataPortError {
  return {
    code: "SOURCE_UNAVAILABLE",
    message:
      "Authenticated metadata source is not configured for this companion deployment. Native Bitwarden autofill remains unavailable.",
    isSafeToRetry: false,
    nextAction: "use_secure_form",
  };
}
