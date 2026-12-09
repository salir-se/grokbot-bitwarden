/**
 * Standalone Cloudflare Tail Worker for SEC-1-safe log scrubbing and optional OTLP forwarding
 * (ADR-013, SEC-1, SEC-12, NFR-9).
 *
 * Deployed/attached independently of packages/ap-relay/src/worker.ts so the verified Worker
 * deployment manifest remains invariant. Strips all non-allowlisted fields, drops raw headers,
 * URLs, and exception stacks, and triggers a canary scrubber alert event if a token/canary leaks.
 */

import type { TraceItem } from "@cloudflare/workers-types";
import {
  createTelemetryEvent,
  createTelemetryEventWithMeta,
  emitTelemetryBatch,
  sanitizeTelemetryString,
  TELEMETRY_ALLOWED_FIELDS,
  type TelemetryEvent,
  type TelemetryEventInput,
  type TelemetryFetch,
} from "@salir/gbb-common/telemetry";

export interface TailWorkerEnv {
  readonly AXIOM_API_TOKEN?: string | undefined;
  readonly AXIOM_DATASET?: string | undefined;
  readonly OTLP_ENDPOINT?: string | undefined;
  readonly logger?: ((line: string, event: TelemetryEvent) => void) | undefined;
  readonly fetchFn?: TelemetryFetch | undefined;
  readonly allowInsecureLocalhost?: boolean | undefined;
}

const ALLOWED_FIELD_SET: ReadonlySet<string> = new Set(TELEMETRY_ALLOWED_FIELDS);

function resolveService(scriptName: string | null | undefined): "ap-relay" | "mcp-plugin" {
  if (typeof scriptName === "string" && scriptName.includes("mcp-plugin")) {
    return "mcp-plugin";
  }
  return "ap-relay";
}

function toIsoTimestamp(ms: number | null | undefined): string {
  if (typeof ms === "number" && Number.isFinite(ms) && ms > 0) {
    return new Date(ms).toISOString();
  }
  return new Date().toISOString();
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function containsSensitiveString(value: unknown, depth = 0): boolean {
  if (depth > 4) {
    return false;
  }
  if (typeof value === "string") {
    return sanitizeTelemetryString(value).redacted;
  }
  if (Array.isArray(value)) {
    return value.some((item) => containsSensitiveString(item, depth + 1));
  }
  if (isPlainObject(value)) {
    for (const [k, v] of Object.entries(value)) {
      if (sanitizeTelemetryString(k).redacted || containsSensitiveString(v, depth + 1)) {
        return true;
      }
    }
  }
  return false;
}

function extractStructuredPayload(rawMessage: unknown): Record<string, unknown> | null {
  if (isPlainObject(rawMessage)) {
    return rawMessage;
  }
  if (typeof rawMessage === "string") {
    const trimmed = rawMessage.trim();
    if (trimmed.startsWith("{") && trimmed.endsWith("}")) {
      try {
        const parsed: unknown = JSON.parse(trimmed);
        return isPlainObject(parsed) ? parsed : null;
      } catch {
        return null;
      }
    }
    return null;
  }
  if (Array.isArray(rawMessage) && rawMessage.length > 0) {
    for (const item of rawMessage) {
      const candidate = extractStructuredPayload(item);
      if (candidate && typeof candidate.event === "string") {
        return candidate;
      }
    }
  }
  return null;
}

function sanitizeLogEntry(
  rawMessage: unknown,
  service: "ap-relay" | "mcp-plugin",
  timestamp: string,
): TelemetryEvent {
  const structured = extractStructuredPayload(rawMessage);
  const sensitiveInRaw = containsSensitiveString(rawMessage);

  if (structured && typeof structured.event === "string" && structured.event.trim().length > 0) {
    const input: TelemetryEventInput = {
      event: structured.event,
      service:
        typeof structured.service === "string" && structured.service.trim().length > 0
          ? structured.service
          : service,
      timestamp: typeof structured.timestamp === "string" ? structured.timestamp : timestamp,
    };

    const mutableInput = { ...input } as Record<string, unknown>;
    for (const [key, value] of Object.entries(structured)) {
      if (
        ALLOWED_FIELD_SET.has(key) &&
        key !== "event" &&
        key !== "service" &&
        key !== "timestamp"
      ) {
        mutableInput[key] = value;
      }
    }

    const { event, hadRedaction } = createTelemetryEventWithMeta(
      mutableInput as TelemetryEventInput,
    );
    if (hadRedaction || sensitiveInRaw) {
      return createTelemetryEvent({
        event: "canary_scrubber_triggered",
        service: event.service,
        timestamp: event.timestamp,
        ...(event.connection_id !== undefined ? { connection_id: event.connection_id } : {}),
        ...(event.request_id !== undefined ? { request_id: event.request_id } : {}),
        outcome: "redacted",
        error_code: "PROTOCOL_ERROR",
        drop_reason: "tail_scrubber_redaction",
      });
    }
    return event;
  }

  if (sensitiveInRaw) {
    return createTelemetryEvent({
      event: "canary_scrubber_triggered",
      service,
      timestamp,
      outcome: "redacted",
      error_code: "PROTOCOL_ERROR",
      drop_reason: "tail_scrubber_redaction",
    });
  }

  return createTelemetryEvent({
    event: "worker_log",
    service,
    timestamp,
    outcome: "recorded",
  });
}

/**
 * Converts Cloudflare Tail TraceItems into strictly SEC-1-safe TelemetryEvents.
 * Drops HTTP headers, request URLs, query parameters, exception stacks, and unknown fields.
 */
export function sanitizeTailEvents(
  events: ReadonlyArray<Partial<TraceItem>>,
): ReadonlyArray<TelemetryEvent> {
  const sanitized: TelemetryEvent[] = [];

  for (const item of events) {
    const service = resolveService(item.scriptName);
    const baseTimestamp = toIsoTimestamp(item.eventTimestamp);

    const logs = Array.isArray(item.logs) ? item.logs : [];
    for (const entry of logs) {
      const logTimestamp = toIsoTimestamp(entry.timestamp ?? item.eventTimestamp);
      sanitized.push(sanitizeLogEntry(entry.message, service, logTimestamp));
    }

    const exceptions = Array.isArray(item.exceptions) ? item.exceptions : [];
    for (const exception of exceptions) {
      const exceptionTimestamp = toIsoTimestamp(exception.timestamp ?? item.eventTimestamp);
      const leakedInException =
        containsSensitiveString(exception.message) || containsSensitiveString(exception.stack);
      sanitized.push(
        createTelemetryEvent({
          event: leakedInException ? "canary_scrubber_triggered" : "worker_exception",
          service,
          timestamp: exceptionTimestamp,
          outcome: leakedInException ? "redacted" : "exception",
          error_code: leakedInException ? "PROTOCOL_ERROR" : "INTERNAL",
          ...(leakedInException ? { drop_reason: "tail_exception_redacted" } : {}),
        }),
      );
    }

    if (
      logs.length === 0 &&
      exceptions.length === 0 &&
      typeof item.outcome === "string" &&
      item.outcome !== "ok"
    ) {
      sanitized.push(
        createTelemetryEvent({
          event: "worker_invocation_failed",
          service,
          timestamp: baseTimestamp,
          outcome: item.outcome,
          error_code: "INTERNAL",
        }),
      );
    }
  }

  return sanitized;
}

function resolveOtlpEndpoint(env?: TailWorkerEnv): {
  endpoint?: string;
  headers?: Record<string, string>;
} {
  if (env?.OTLP_ENDPOINT && env.OTLP_ENDPOINT.trim().length > 0) {
    const headers: Record<string, string> = {};
    if (env.AXIOM_DATASET && env.AXIOM_DATASET.trim().length > 0) {
      headers["x-axiom-dataset"] = env.AXIOM_DATASET.trim();
    }
    return { endpoint: env.OTLP_ENDPOINT.trim(), headers };
  }
  if (env?.AXIOM_API_TOKEN && env.AXIOM_API_TOKEN.trim().length > 0) {
    const dataset = env.AXIOM_DATASET?.trim() || "grokbot-bitwarden";
    return {
      endpoint: "https://api.axiom.co/v1/logs",
      headers: { "x-axiom-dataset": dataset },
    };
  }
  return {};
}

export async function handleTail(
  events: ReadonlyArray<Partial<TraceItem>>,
  env?: TailWorkerEnv,
): Promise<{
  readonly processed: number;
  readonly events: ReadonlyArray<TelemetryEvent>;
  readonly otlpExported: number;
}> {
  const sanitized = sanitizeTailEvents(events);
  const { endpoint, headers } = resolveOtlpEndpoint(env);
  let otlpExported = 0;

  for (let offset = 0; offset < sanitized.length; offset += 100) {
    const result = await emitTelemetryBatch(
      sanitized.slice(offset, offset + 100).map((event) => ({ ...event })),
      {
        logger: env?.logger,
        otlpEndpoint: endpoint,
        otlpHeaders: headers,
        apiToken: env?.AXIOM_API_TOKEN,
        fetchFn: env?.fetchFn,
        allowInsecureLocalhost: env?.allowInsecureLocalhost,
      },
    );
    otlpExported += result.otlpExported;
  }

  return {
    processed: sanitized.length,
    events: sanitized,
    otlpExported,
  };
}

export default {
  async tail(events: TraceItem[], env: TailWorkerEnv): Promise<void> {
    await handleTail(events, env);
  },
};
