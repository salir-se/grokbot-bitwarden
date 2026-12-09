/**
 * SEC-1-safe structured telemetry emitter & OTLP formatter (NFR-9, ADR-013, SEC-1, SEC-12).
 *
 * Strictly allowlists non-secret metadata fields, strips unknown attributes, normalizes control
 * characters, and scrubs leaked pairing/session/canary tokens before emitting logs or OTLP payloads.
 * Deliberately excluded from packages/common/src/browser.ts.
 */

import { ERROR_CODES, type ErrorCode } from "./errors.ts";
import { redactLeakedTokens } from "./redaction.ts";

export const TELEMETRY_ALLOWED_FIELDS = [
  "event",
  "service",
  "timestamp",
  "gen_ai.conversation.id",
  "gen_ai.tool.call.id",
  "connection_id",
  "entry_id",
  "request_id",
  "outcome",
  "error_code",
  "latency_ms",
  "drop_reason",
] as const;

export type TelemetryAllowedField = (typeof TELEMETRY_ALLOWED_FIELDS)[number];

export const TELEMETRY_SERVICES = [
  "ap-relay",
  "mcp-plugin",
  "fill-executor",
  "key-authority",
  "browser-receiver",
] as const;

export type TelemetryService = (typeof TELEMETRY_SERVICES)[number] | (string & {});

/**
 * Canonical alert-monitored event names tied to infra/alerts/slo-burn-rate.json
 * (testing-strategy.md Rule 8).
 */
export const TELEMETRY_ALERT_EVENTS = [
  "relay_retention_completed",
  "relay_retention_failed",
  "relay_auth_deadline_checked",
  "relay_auth_failed",
  "relay_connection_checked",
  "fill_credential_completed",
  "fill_credential_failed",
  "provider_status_checked",
  "peer_heartbeat_missed",
  "connection_revoked",
  "canary_scrubber_triggered",
  "disconnect_cleanup_missed",
  "protocol_unknown_message_dropped",
  "noise_replay_dropped",
  "request_guard_dropped",
  "worker_log",
  "worker_exception",
  "worker_invocation_failed",
] as const;

export type TelemetryAlertEvent = (typeof TELEMETRY_ALERT_EVENTS)[number];

/**
 * Guard & MCP rejection error codes emitted alongside canonical ErrorCode values.
 */
export const TELEMETRY_EXTENDED_ERROR_CODES = [
  ...ERROR_CODES,
  "LEAKED_TOKEN_REJECTED",
  "MISSING_TRUSTED_CONTEXT",
  "NATIVE_OPERATION_FORBIDDEN",
  "IDEMPOTENCY_CONFLICT",
  "SOURCE_UNAVAILABLE",
  "NOT_FOUND",
  "QUIET_HOURS_ACTIVE",
  "KILL_SWITCH_ACTIVE",
  "LOOP_GUARD_TRIGGERED",
] as const;

export type TelemetryErrorCode = ErrorCode | (typeof TELEMETRY_EXTENDED_ERROR_CODES)[number];

const ALLOWED_FIELD_SET: ReadonlySet<string> = new Set(TELEMETRY_ALLOWED_FIELDS);
const CONTROL_CHAR_RE = /[\r\n\t\u0000-\u001f\u007f-\u009f\u2028\u2029]/g;
const BEARER_TOKEN_RE = /\bBearer\s+[A-Za-z0-9._~+/=-]{8,}\b/gi;
const OTPAUTH_URI_RE = /otpauth:\/\/[^\s"'<>]+/gi;
const CANARY_VALUE_RE = /\bCNRY-[A-Za-z0-9_-]{4,}\b/g;
const USERINFO_URL_RE = /https?:\/\/[^\s/@:]+:[^\s/@]+@[^\s]+/gi;

const MAX_STRING_LENGTH = 256;

export interface TelemetryEvent {
  readonly event: string;
  readonly service: string;
  readonly timestamp: string;
  readonly "gen_ai.conversation.id"?: string;
  readonly "gen_ai.tool.call.id"?: string;
  readonly connection_id?: string;
  readonly entry_id?: string;
  readonly request_id?: string;
  readonly outcome?: string;
  readonly error_code?: string;
  readonly latency_ms?: number;
  readonly drop_reason?: string;
}

export interface TelemetryEventInput {
  readonly event: string;
  readonly service: TelemetryService;
  readonly timestamp?: string | undefined;
  readonly "gen_ai.conversation.id"?: string | undefined;
  readonly "gen_ai.tool.call.id"?: string | undefined;
  readonly connection_id?: string | undefined;
  readonly entry_id?: string | undefined;
  readonly request_id?: string | undefined;
  readonly outcome?: string | undefined;
  readonly error_code?: TelemetryErrorCode | string | undefined;
  readonly latency_ms?: number | undefined;
  readonly drop_reason?: string | undefined;
  readonly [unknownKey: string]: unknown;
}

export interface SanitizeTextResult {
  readonly value: string;
  readonly redacted: boolean;
}

export function sanitizeTelemetryString(raw: string): SanitizeTextResult {
  let redacted = false;
  let cleaned = raw.replace(CONTROL_CHAR_RE, " ").trim();

  const tokenResult = redactLeakedTokens(cleaned, { connectCardActive: true });
  if (tokenResult.matched) {
    redacted = true;
    cleaned = tokenResult.redacted;
  }

  BEARER_TOKEN_RE.lastIndex = 0;
  if (BEARER_TOKEN_RE.test(cleaned)) {
    redacted = true;
    cleaned = cleaned.replace(BEARER_TOKEN_RE, "Bearer [REDACTED_TOKEN]");
  }
  BEARER_TOKEN_RE.lastIndex = 0;

  OTPAUTH_URI_RE.lastIndex = 0;
  if (OTPAUTH_URI_RE.test(cleaned)) {
    redacted = true;
    cleaned = cleaned.replace(OTPAUTH_URI_RE, "[REDACTED_OTP_URI]");
  }
  OTPAUTH_URI_RE.lastIndex = 0;

  CANARY_VALUE_RE.lastIndex = 0;
  if (CANARY_VALUE_RE.test(cleaned)) {
    redacted = true;
    cleaned = cleaned.replace(CANARY_VALUE_RE, "[REDACTED_CANARY]");
  }
  CANARY_VALUE_RE.lastIndex = 0;

  USERINFO_URL_RE.lastIndex = 0;
  if (USERINFO_URL_RE.test(cleaned)) {
    redacted = true;
    cleaned = cleaned.replace(USERINFO_URL_RE, "[REDACTED_URL_USERINFO]");
  }
  USERINFO_URL_RE.lastIndex = 0;

  if (cleaned.length > MAX_STRING_LENGTH) {
    cleaned = cleaned.slice(0, MAX_STRING_LENGTH);
  }

  return { value: cleaned, redacted };
}

function normalizeTimestamp(raw: unknown, nowMs: number): string {
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    const parsed = Date.parse(trimmed);
    if (trimmed.length > 0 && Number.isFinite(parsed)) {
      return new Date(parsed).toISOString();
    }
  }
  return new Date(nowMs).toISOString();
}

export function createTelemetryEventWithMeta(
  input: TelemetryEventInput,
  clock: () => number = Date.now,
): {
  readonly event: TelemetryEvent;
  readonly hadRedaction: boolean;
  readonly strippedKeys: string[];
} {
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    throw new TypeError("Telemetry input must be a plain object");
  }

  if (typeof input.event !== "string" || input.event.trim().length === 0) {
    throw new TypeError("Telemetry event requires a non-empty event name");
  }

  if (typeof input.service !== "string" || input.service.trim().length === 0) {
    throw new TypeError("Telemetry event requires a non-empty service name");
  }

  let hadRedaction = false;
  const strippedKeys: string[] = [];

  for (const key of Object.keys(input)) {
    if (!ALLOWED_FIELD_SET.has(key)) {
      strippedKeys.push(key);
    }
  }

  const eventName = sanitizeTelemetryString(input.event);
  const serviceName = sanitizeTelemetryString(input.service);
  if (eventName.redacted || serviceName.redacted) {
    hadRedaction = true;
  }

  if (eventName.value.length === 0 || serviceName.value.length === 0) {
    throw new TypeError("Telemetry event and service must remain non-empty after sanitization");
  }

  const sanitized: Record<string, string | number> = {
    event: eventName.value,
    service: serviceName.value,
    timestamp: normalizeTimestamp(input.timestamp, clock()),
  };

  const optionalStringFields: ReadonlyArray<
    Exclude<TelemetryAllowedField, "event" | "service" | "timestamp" | "latency_ms">
  > = [
    "gen_ai.conversation.id",
    "gen_ai.tool.call.id",
    "connection_id",
    "entry_id",
    "request_id",
    "outcome",
    "error_code",
    "drop_reason",
  ];

  for (const field of optionalStringFields) {
    const rawValue = input[field];
    if (typeof rawValue === "string") {
      const cleaned = sanitizeTelemetryString(rawValue);
      if (cleaned.redacted) {
        hadRedaction = true;
      }
      if (cleaned.value.length > 0) {
        sanitized[field] = cleaned.value;
      }
    }
  }

  if (
    typeof input.latency_ms === "number" &&
    Number.isFinite(input.latency_ms) &&
    input.latency_ms >= 0
  ) {
    sanitized.latency_ms = Math.round(input.latency_ms * 1000) / 1000;
  }

  return {
    event: Object.freeze(sanitized as unknown as TelemetryEvent),
    hadRedaction,
    strippedKeys,
  };
}

export function createTelemetryEvent(
  input: TelemetryEventInput,
  clock: () => number = Date.now,
): TelemetryEvent {
  return createTelemetryEventWithMeta(input, clock).event;
}

export interface OtlpAttributeValue {
  readonly stringValue?: string;
  readonly doubleValue?: number;
}

export interface OtlpKeyValue {
  readonly key: string;
  readonly value: OtlpAttributeValue;
}

export interface OtlpExportLogsServiceRequest {
  readonly resourceLogs: ReadonlyArray<{
    readonly resource: {
      readonly attributes: ReadonlyArray<OtlpKeyValue>;
    };
    readonly scopeLogs: ReadonlyArray<{
      readonly scope: {
        readonly name: string;
        readonly version: string;
      };
      readonly logRecords: ReadonlyArray<{
        readonly timeUnixNano: string;
        readonly severityNumber: number;
        readonly severityText: "INFO" | "ERROR";
        readonly body: { readonly stringValue: string };
        readonly attributes: ReadonlyArray<OtlpKeyValue>;
      }>;
    }>;
  }>;
}

export function formatOtlpLogRecord(event: TelemetryEvent): OtlpExportLogsServiceRequest {
  // Re-sanitize defensively in case a caller passed an unvalidated object cast to TelemetryEvent.
  const safeEvent = createTelemetryEvent({ ...event });
  const parsedMs = Date.parse(safeEvent.timestamp);
  const timeUnixNano = (BigInt(Number.isFinite(parsedMs) ? parsedMs : 0) * 1_000_000n).toString();
  const isError =
    Boolean(safeEvent.error_code) ||
    safeEvent.outcome === "failure" ||
    safeEvent.outcome === "error" ||
    safeEvent.outcome === "exception" ||
    safeEvent.event.endsWith("_failed") ||
    safeEvent.event === "canary_scrubber_triggered";

  const attributes: OtlpKeyValue[] = [];
  for (const field of TELEMETRY_ALLOWED_FIELDS) {
    if (field === "event" || field === "service" || field === "timestamp") {
      continue;
    }
    const value = safeEvent[field];
    if (typeof value === "string") {
      attributes.push({ key: field, value: { stringValue: value } });
    } else if (typeof value === "number") {
      attributes.push({ key: field, value: { doubleValue: value } });
    }
  }

  return {
    resourceLogs: [
      {
        resource: {
          attributes: [{ key: "service.name", value: { stringValue: safeEvent.service } }],
        },
        scopeLogs: [
          {
            scope: { name: "@salir/gbb-common/telemetry", version: "0.1.0" },
            logRecords: [
              {
                timeUnixNano,
                severityNumber: isError ? 17 : 9,
                severityText: isError ? "ERROR" : "INFO",
                body: { stringValue: safeEvent.event },
                attributes,
              },
            ],
          },
        ],
      },
    ],
  };
}

export type TelemetryFetch = (
  input: string | URL | Request,
  init?: RequestInit,
) => Promise<Response>;

export interface EmitTelemetryOptions {
  readonly logger?: ((line: string, event: TelemetryEvent) => void) | undefined;
  readonly otlpEndpoint?: string | undefined;
  readonly otlpHeaders?: Readonly<Record<string, string>> | undefined;
  readonly apiToken?: string | undefined;
  readonly allowInsecureLocalhost?: boolean | undefined;
  readonly timeoutMs?: number | undefined;
  readonly fetchFn?: TelemetryFetch | undefined;
  readonly clock?: (() => number) | undefined;
}

export interface EmitTelemetryResult {
  readonly emitted: true;
  readonly event: TelemetryEvent;
  readonly otlpExported: boolean;
  readonly otlpError?: "OTLP_INVALID_ENDPOINT" | "OTLP_HTTP_ERROR" | "OTLP_NETWORK_ERROR";
}

function isPermittedOtlpEndpoint(raw: string, allowInsecureLocalhost: boolean): boolean {
  try {
    const parsed = new URL(raw);
    if (parsed.username || parsed.password) {
      return false;
    }
    if (parsed.protocol === "https:") {
      return true;
    }
    if (
      allowInsecureLocalhost &&
      parsed.protocol === "http:" &&
      (parsed.hostname === "127.0.0.1" ||
        parsed.hostname === "::1" ||
        parsed.hostname === "localhost")
    ) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

export async function emitTelemetryBatch(
  input: readonly TelemetryEventInput[],
  options: EmitTelemetryOptions = {},
): Promise<{
  readonly events: ReadonlyArray<TelemetryEvent>;
  readonly otlpExported: number;
  readonly otlpError?: EmitTelemetryResult["otlpError"];
}> {
  const events = input.map((event) => createTelemetryEvent(event, options.clock));
  for (const safeEvent of events) {
    const serialized = JSON.stringify(safeEvent);

    if (options.logger) {
      options.logger(serialized, safeEvent);
    } else if (safeEvent.error_code || safeEvent.event.endsWith("_failed")) {
      console.error(serialized);
    } else {
      console.info(serialized);
    }
  }

  const endpoint = options.otlpEndpoint?.trim();
  if (!endpoint || events.length === 0) {
    return { events, otlpExported: 0 };
  }

  if (!isPermittedOtlpEndpoint(endpoint, options.allowInsecureLocalhost ?? false)) {
    return {
      events,
      otlpExported: 0,
      otlpError: "OTLP_INVALID_ENDPOINT",
    };
  }

  const fetchImpl = options.fetchFn ?? fetch;
  const timeoutMs =
    typeof options.timeoutMs === "number" &&
    Number.isFinite(options.timeoutMs) &&
    options.timeoutMs > 0
      ? Math.min(options.timeoutMs, 10_000)
      : 2_000;

  const headers: Record<string, string> = {
    "content-type": "application/json",
    ...(options.otlpHeaders ?? {}),
  };

  if (options.apiToken && options.apiToken.trim().length > 0) {
    headers.authorization = `Bearer ${options.apiToken.trim()}`;
  }

  try {
    const response = await fetchImpl(endpoint, {
      method: "POST",
      headers,
      body: JSON.stringify({
        resourceLogs: events.flatMap((event) => formatOtlpLogRecord(event).resourceLogs),
      }),
      signal: AbortSignal.timeout(timeoutMs),
    });

    if (!response.ok) {
      return {
        events,
        otlpExported: 0,
        otlpError: "OTLP_HTTP_ERROR",
      };
    }

    return { events, otlpExported: events.length };
  } catch {
    return {
      events,
      otlpExported: 0,
      otlpError: "OTLP_NETWORK_ERROR",
    };
  }
}

export async function emitTelemetry(
  input: TelemetryEventInput,
  options: EmitTelemetryOptions = {},
): Promise<EmitTelemetryResult> {
  const result = await emitTelemetryBatch([input], options);
  return {
    emitted: true,
    event: result.events[0]!,
    otlpExported: result.otlpExported === 1,
    ...(result.otlpError ? { otlpError: result.otlpError } : {}),
  };
}
