import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { ERROR_CODES } from "../src/errors.ts";
import {
  createTelemetryEvent,
  createTelemetryEventWithMeta,
  emitTelemetry,
  emitTelemetryBatch,
  formatOtlpLogRecord,
  TELEMETRY_ALLOWED_FIELDS,
  TELEMETRY_EXTENDED_ERROR_CODES,
} from "../src/telemetry.ts";

describe("SEC-1 structured telemetry (@salir/gbb-common/telemetry)", () => {
  const spies: Array<{ mockRestore(): void }> = [];

  afterEach(() => {
    while (spies.length > 0) {
      spies.pop()?.mockRestore();
    }
  });

  test("an empty telemetry batch neither logs nor calls an export destination", async () => {
    // Given: a batch has no events and a configured collector
    let calls = 0;

    // When: the shared batch emitter receives that empty batch
    const result = await emitTelemetryBatch([], {
      otlpEndpoint: "https://collector.example.test/logs",
      logger: () => {
        calls++;
      },
      fetchFn: async () => {
        calls++;
        return new Response();
      },
    });

    // Then: no empty request or log entry is emitted
    expect(calls).toBe(0);
    expect(result).toEqual({ events: [], otlpExported: 0 });
  });

  test("retains only allowlisted fields and strips all unknown secret-bearing attributes", () => {
    // Given: a telemetry payload containing allowlisted metadata alongside forbidden secret fields
    const canaryPassword = "CNRY-super-secret-password-42";
    const canaryTotp = "JBSWY3DPEHPK3PXP";
    const input = {
      event: "fill_credential_completed",
      service: "fill-executor" as const,
      timestamp: "2026-12-03T18:00:00.000Z",
      "gen_ai.conversation.id": "conv-123",
      "gen_ai.tool.call.id": "call-456",
      connection_id: "bwc_01J00000000000000000000000",
      entry_id: "bwg_01J00000000000000000000000",
      request_id: "bwr_01J00000000000000000000000",
      outcome: "submitted",
      latency_ms: 142.5,
      password: canaryPassword,
      totp: canaryTotp,
      username: "canary.user@example.test",
      credentialId: "bitwarden-raw-uuid-999",
      uri: "https://user:pass@example.test/login?code=secret",
    };

    // When: the telemetry event is constructed through the SEC-1 sanitizer
    const { event, strippedKeys } = createTelemetryEventWithMeta(input);
    const serialized = JSON.stringify(event);

    // Then: only allowlisted fields remain and zero secret or unknown attributes survive
    expect(
      Object.keys(event).every((k) => (TELEMETRY_ALLOWED_FIELDS as readonly string[]).includes(k)),
    ).toBe(true);
    expect(strippedKeys).toEqual(["password", "totp", "username", "credentialId", "uri"]);
    expect(serialized).not.toContain(canaryPassword);
    expect(serialized).not.toContain(canaryTotp);
    expect(serialized).not.toContain("canary.user@example.test");
    expect(serialized).not.toContain("bitwarden-raw-uuid-999");
    expect(event.latency_ms).toBe(142.5);
  });

  test("scrubs leaked PSK tokens, rendezvous codes, BW_SESSION keys, Bearer tokens, otpauth URIs, and canaries", () => {
    // Given: allowlisted string fields poisoned with leaked pairing/session tokens and canary traps
    const psk = `${"a".repeat(64)}_${"b".repeat(64)}`;
    const bwSession = `${"A".repeat(86)}==`;
    const rendezvous = "ABC-123-XYZ";
    const canary = "CNRY-leaked-in-outcome-99";
    const otpUri = "otpauth://totp/Example?secret=JBSWY3DPEHPK3PXP";

    // When: the event is sanitized
    const { event, hadRedaction } = createTelemetryEventWithMeta({
      event: `relay_auth_failed\nINJECTED`,
      service: "ap-relay",
      outcome: `${psk} ${bwSession} ${rendezvous}`,
      drop_reason: `${canary} Bearer secret-bearer-token-123 ${otpUri}`,
    });
    const serialized = JSON.stringify(event);

    // Then: every secret pattern is redacted, control characters are stripped, and redaction is flagged
    expect(hadRedaction).toBe(true);
    expect(event.event).toBe("relay_auth_failed INJECTED");
    expect(serialized).not.toContain(psk);
    expect(serialized).not.toContain(bwSession);
    expect(serialized).not.toContain(rendezvous);
    expect(serialized).not.toContain(canary);
    expect(serialized).not.toContain("secret-bearer-token-123");
    expect(serialized).not.toContain("JBSWY3DPEHPK3PXP");
  });

  test("formats OTLP log records strictly from sanitized allowlisted attributes", () => {
    // Given: a valid sanitized telemetry event with an error code and latency
    const event = createTelemetryEvent({
      event: "fill_credential_failed",
      service: "fill-executor",
      timestamp: "2026-12-03T18:00:00.000Z",
      connection_id: "bwc_01J00000000000000000000000",
      error_code: "HOST_MISMATCH",
      outcome: "rejected",
      latency_ms: 88,
    });

    // When: the event is formatted as an OTLP ExportLogsServiceRequest payload
    const otlp = formatOtlpLogRecord(event);
    const record = otlp.resourceLogs[0]?.scopeLogs[0]?.logRecords[0];

    // Then: resource attributes, Unix nanos, severity, and attributes match OTLP JSON schema
    expect(otlp.resourceLogs[0]?.resource.attributes).toEqual([
      { key: "service.name", value: { stringValue: "fill-executor" } },
    ]);
    expect(record?.severityText).toBe("ERROR");
    expect(record?.body.stringValue).toBe("fill_credential_failed");
    expect(record?.timeUnixNano).toBe(
      (BigInt(Date.parse("2026-12-03T18:00:00.000Z")) * 1_000_000n).toString(),
    );
    expect(record?.attributes).toContainEqual({
      key: "error_code",
      value: { stringValue: "HOST_MISMATCH" },
    });
    expect(record?.attributes).toContainEqual({
      key: "latency_ms",
      value: { doubleValue: 88 },
    });
  });

  test("emits structured logs and degrades safely when OTLP export fails or is unconfigured", async () => {
    // Given: an injected structured logger and a failing OTLP endpoint carrying an API token
    const lines: string[] = [];
    const secretToken = "xaat-super-secret-axiom-token";

    // When: emitting with no endpoint, an insecure http endpoint, and a failing https endpoint
    const localOnly = await emitTelemetry(
      { event: "provider_status_checked", service: "mcp-plugin", latency_ms: 12 },
      { logger: (line) => lines.push(line), clock: () => 1_764_784_800_000 },
    );
    const insecure = await emitTelemetry(
      { event: "provider_status_checked", service: "mcp-plugin", latency_ms: 12 },
      {
        logger: (line) => lines.push(line),
        otlpEndpoint: "http://collector.example.test/v1/logs",
        apiToken: secretToken,
      },
    );
    const failedHttp = await emitTelemetry(
      { event: "provider_status_checked", service: "mcp-plugin", latency_ms: 12 },
      {
        logger: (line) => lines.push(line),
        otlpEndpoint: "https://api.axiom.co/v1/logs",
        apiToken: secretToken,
        fetchFn: async () => new Response("upstream error", { status: 503 }),
      },
    );
    const succeededHttp = await emitTelemetry(
      { event: "provider_status_checked", service: "mcp-plugin", latency_ms: 12 },
      {
        logger: (line) => lines.push(line),
        otlpEndpoint: "https://api.axiom.co/v1/logs",
        apiToken: secretToken,
        fetchFn: async () => new Response(null, { status: 200 }),
      },
    );

    const networkError = await emitTelemetry(
      { event: "provider_status_checked", service: "mcp-plugin", latency_ms: 12 },
      {
        logger: (line) => lines.push(line),
        otlpEndpoint: "https://api.axiom.co/v1/logs",
        apiToken: secretToken,
        fetchFn: async () => {
          throw new Error(`network failure with ${secretToken}`);
        },
      },
    );
    const localhostAllowed = await emitTelemetry(
      { event: "provider_status_checked", service: "mcp-plugin", latency_ms: 12 },
      {
        logger: (line) => lines.push(line),
        otlpEndpoint: "http://127.0.0.1:4318/v1/logs",
        allowInsecureLocalhost: true,
        fetchFn: async () => new Response(null, { status: 200 }),
      },
    );

    // Then: every event is logged locally, OTLP failures never throw or echo tokens, and HTTPS success succeeds
    expect(lines).toHaveLength(6);
    expect(localOnly.otlpExported).toBe(false);
    expect(insecure.otlpError).toBe("OTLP_INVALID_ENDPOINT");
    expect(failedHttp.otlpError).toBe("OTLP_HTTP_ERROR");
    expect(networkError.otlpError).toBe("OTLP_NETWORK_ERROR");
    expect(JSON.stringify(failedHttp)).not.toContain(secretToken);
    expect(JSON.stringify(networkError)).not.toContain(secretToken);
    expect(succeededHttp.otlpExported).toBe(true);
    expect(localhostAllowed.otlpExported).toBe(true);
  });

  test("operators can distinguish relay health from a failed login without logging the credential", async () => {
    // Given: an operator relies on local logs without an external collector.
    const infoSpy = spyOn(console, "info").mockImplementation(() => {});
    const errorSpy = spyOn(console, "error").mockImplementation(() => {});
    spies.push(infoSpy, errorSpy);

    // When: a healthy connection check is followed by a failed authentication event.
    await emitTelemetry({
      event: "relay_connection_checked",
      service: "ap-relay",
    });
    await emitTelemetry({
      event: "relay_auth_failed",
      service: "ap-relay",
      error_code: "PROTOCOL_ERROR",
      password: "CNRY-never-log-this",
    });

    // Then: each stream preserves the event identity and the error contains no credential.
    expect(infoSpy).toHaveBeenCalledTimes(1);
    expect(errorSpy).toHaveBeenCalledTimes(1);
    expect(JSON.parse(String(infoSpy.mock.calls[0]?.[0]))).toMatchObject({
      event: "relay_connection_checked",
      service: "ap-relay",
    });
    const errorLine = String(errorSpy.mock.calls[0]?.[0]);
    expect(errorLine).not.toContain("CNRY-never-log-this");
    expect(JSON.parse(errorLine)).toMatchObject({
      event: "relay_auth_failed",
      service: "ap-relay",
      error_code: "PROTOCOL_ERROR",
    });

    // And: incomplete events are rejected before they can mislead operators.
    expect(() => createTelemetryEvent({ event: "", service: "ap-relay" })).toThrow();
    expect(() => createTelemetryEvent({ event: "ok", service: "" })).toThrow();
  });

  test("never leaks browser-incompatible telemetry or config modules into browser.ts", () => {
    // Given: a browser client imports the shared library.
    // When: its entry point is checked for dependencies reserved for the host.
    const browserEntry = readFileSync(resolve(import.meta.dir, "../src/browser.ts"), "utf8");

    // Then: neither telemetry.ts nor config.ts is exported or imported by browser.ts
    expect(browserEntry).not.toContain("./telemetry");
    expect(browserEntry).not.toContain("./config");
  });

  test("operators can identify every canonical failure by its original error code", () => {
    // Given: the published list of failures reported by Grok Bot Bitwarden.
    for (const code of ERROR_CODES) {
      // When: a service reports that failure.
      const event = createTelemetryEvent({
        event: "fill_credential_failed",
        service: "fill-executor",
        error_code: code,
      });

      // Then: operators see the same code in logs and in the alert vocabulary.
      expect(event.error_code).toBe(code);
      expect(TELEMETRY_EXTENDED_ERROR_CODES).toContain(code);
    }
  });
});
