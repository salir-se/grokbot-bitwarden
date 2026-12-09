import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

import type { TraceItem } from "@cloudflare/workers-types";
import {
  TELEMETRY_ALERT_EVENTS,
  TELEMETRY_ALLOWED_FIELDS,
  TELEMETRY_EXTENDED_ERROR_CODES,
} from "@salir/gbb-common/telemetry";

import { runRetention } from "../src/core/retention.ts";
import { ConnectionGatewayDurableObject, type RelayEnv } from "../src/durable-objects.ts";
import tailWorker, { handleTail, sanitizeTailEvents } from "../src/tail-worker.ts";

interface AlertRule {
  id: string;
  requirement: string;
  severity: string;
  runbook: string;
  signal: {
    service: string;
    events: string[];
    error_codes?: string[];
    drop_reasons?: string[];
    latency_field?: string;
    outcome_field?: string;
  };
}

interface SloAlertConfig {
  version: number;
  schema: string;
  rules: AlertRule[];
}

describe("ap-relay Tail Worker & SLO alert-key contract (testing-strategy.md Rule 8)", () => {
  const spies: Array<{ mockRestore(): void }> = [];

  afterEach(() => {
    while (spies.length > 0) {
      spies.pop()?.mockRestore();
    }
  });

  test("strips secret fields, headers, URLs, and exception stacks while triggering canary scrubber alerts", async () => {
    // Given: Cloudflare Tail TraceItems containing canary secrets, leaked tokens, and exception stacks
    const canaryPassword = "CNRY-tail-worker-canary-9988";
    const psk = `${"c".repeat(64)}_${"d".repeat(64)}`;
    const bwSession = `${"Z".repeat(86)}==`;
    const traceItems: Array<Partial<TraceItem>> = [
      {
        scriptName: "grokbot-bitwarden-ap-relay",
        eventTimestamp: 1_764_784_800_000,
        outcome: "ok",
        event: {
          request: {
            method: "POST",
            url: "https://relay.example.test/control/presence?leaked=secret",
            headers: { authorization: `Bearer ${bwSession}`, "x-relay-signature": "sig" },
            getUnredacted() {
              return this;
            },
          },
          response: { status: 204 },
        },
        logs: [
          {
            timestamp: 1_764_784_800_100,
            level: "info",
            message: [
              JSON.stringify({
                event: "relay_connection_checked",
                connection_id: "bwc_01J00000000000000000000000",
                outcome: "online",
                extraUnknownField: "should-be-stripped",
              }),
            ],
          },
          {
            timestamp: 1_764_784_800_150,
            level: "info",
            message: [
              JSON.stringify({
                event: "relay_connection_checked",
                connection_id: "bwc_01J00000000000000000000000",
                password: canaryPassword,
                credentialId: "raw-item-id-123",
              }),
            ],
          },
          {
            timestamp: 1_764_784_800_200,
            level: "warn",
            message: [`Leaked token in log: ${psk} ${canaryPassword}`],
          },
          {
            timestamp: 1_764_784_800_250,
            level: "info",
            message: ["Routine plain log line without secrets"],
          },
        ],
        exceptions: [
          {
            timestamp: 1_764_784_800_300,
            name: "Error",
            message: `Crash with ${canaryPassword} and ${bwSession}`,
            stack: `Error: ${canaryPassword}\n at worker.ts:10`,
          },
          {
            timestamp: 1_764_784_800_350,
            name: "Error",
            message: "Transient timeout",
            stack: "Error: Transient timeout\n at worker.ts:20",
          },
        ],
      },
    ];

    // When: the Tail Worker sanitizes and processes the batch with an Axiom OTLP destination
    const loggedLines: string[] = [];
    const otlpPayloads: string[] = [];
    const result = await handleTail(traceItems, {
      logger: (line) => loggedLines.push(line),
      AXIOM_API_TOKEN: "xaat-test-token",
      AXIOM_DATASET: "test-ds",
      fetchFn: async (_url, init) => {
        otlpPayloads.push(String(init?.body ?? ""));
        return new Response(null, { status: 200 });
      },
    });
    const combinedOutput =
      JSON.stringify(result) + loggedLines.join("\n") + otlpPayloads.join("\n");

    // Then: zero secrets, URLs, headers, or stacks survive, and canary scrubber events fire
    expect(result.processed).toBe(6);
    expect(result.otlpExported).toBe(6);
    // And: one export carries the whole batch instead of making six network calls
    expect(otlpPayloads).toHaveLength(1);
    expect(JSON.parse(otlpPayloads[0]!).resourceLogs).toHaveLength(6);
    expect(combinedOutput).not.toContain(canaryPassword);
    expect(combinedOutput).not.toContain(psk);
    expect(combinedOutput).not.toContain(bwSession);
    expect(combinedOutput).not.toContain("raw-item-id-123");
    expect(combinedOutput).not.toContain("should-be-stripped");
    expect(combinedOutput).not.toContain("leaked=secret");
    expect(combinedOutput).not.toContain("worker.ts:10");
    expect(combinedOutput).not.toContain("xaat-test-token");
    expect(result.events[0]?.event).toBe("relay_connection_checked");
    expect(result.events[1]?.event).toBe("canary_scrubber_triggered");
    expect(result.events[2]?.event).toBe("canary_scrubber_triggered");
    expect(result.events[3]?.event).toBe("worker_log");
    expect(result.events[4]?.event).toBe("canary_scrubber_triggered");
    expect(result.events[5]?.event).toBe("worker_exception");
  });

  test("exports bounded log batches and counts only successful exports", async () => {
    // Given: a large trace has 201 metadata-only log events
    const trace = {
      scriptName: "ap-relay",
      eventTimestamp: 1_764_784_800_000,
      logs: Array.from({ length: 201 }, () => ({
        timestamp: 1_764_784_800_000,
        level: "info",
        message: [{ event: "relay_connection_checked" }],
      })),
    } as Partial<TraceItem>;
    const batches: number[] = [];

    // When: the destination accepts the first and last batches but refuses the middle one
    const result = await handleTail([trace], {
      OTLP_ENDPOINT: "https://collector.example.test/logs",
      logger: () => {},
      fetchFn: async (_url, init) => {
        batches.push(JSON.parse(String(init?.body)).resourceLogs.length);
        return new Response(null, { status: batches.length === 2 ? 503 : 200 });
      },
    });

    // Then: each export stays bounded and failed records are not reported as exported
    expect(batches).toEqual([100, 100, 1]);
    expect(result.processed).toBe(201);
    expect(result.otlpExported).toBe(101);
  });

  test("preserves actual ap-relay retention and DO alarm alert event keys through tail sanitization", async () => {
    // Given: real retention and DO alarm handlers wired with minimal mock bindings and spied console
    const infoLogs: string[] = [];
    const errorLogs: string[] = [];
    spies.push(
      spyOn(console, "info").mockImplementation((msg: unknown) => {
        infoLogs.push(String(msg));
      }),
      spyOn(console, "error").mockImplementation((msg: unknown) => {
        errorLogs.push(String(msg));
      }),
    );

    const mockStatement = {
      bind() {
        return this;
      },
      async all() {
        return { results: [] };
      },
      async run() {
        return { success: true, meta: { changes: 0 } };
      },
    };
    const okEnv: RelayEnv = {
      PEER_RELAY_DO: {} as RelayEnv["PEER_RELAY_DO"],
      CONNECTION_GATEWAY_DO: {} as RelayEnv["CONNECTION_GATEWAY_DO"],
      DB: {
        prepare: () => mockStatement,
        batch: async () => Array.from({ length: 4 }, () => ({ results: [] })),
      } as unknown as NonNullable<RelayEnv["DB"]>,
      STATUS_KV: {
        put: async () => {},
        delete: async () => {},
      } as unknown as NonNullable<RelayEnv["STATUS_KV"]>,
    };
    const missingDbEnv: RelayEnv = {
      PEER_RELAY_DO: okEnv.PEER_RELAY_DO,
      CONNECTION_GATEWAY_DO: okEnv.CONNECTION_GATEWAY_DO,
      ...(okEnv.STATUS_KV ? { STATUS_KV: okEnv.STATUS_KV } : {}),
    };

    // When: running retention success, retention failure, and ConnectionGatewayDurableObject.alarm()
    await runRetention(okEnv, 1_764_784_800_000);
    await expect(runRetention(missingDbEnv, 1_764_784_800_000)).rejects.toThrow("RETENTION_FAILED");
    const gw = new ConnectionGatewayDurableObject(
      { getWebSockets: () => [] } as unknown as ConstructorParameters<
        typeof ConnectionGatewayDurableObject
      >[0],
      okEnv,
    );
    await gw.alarm();

    const sanitized = sanitizeTailEvents([
      {
        scriptName: "grokbot-bitwarden-ap-relay",
        eventTimestamp: 1_764_784_800_000,
        outcome: "ok",
        logs: [...infoLogs, ...errorLogs].map((msg) => ({
          timestamp: 1_764_784_800_000,
          level: "info",
          message: [msg],
        })),
        exceptions: [],
        diagnosticsChannelEvents: [],
      },
    ]);

    // Then: every emitted event name required by SLO alerts is preserved verbatim
    const emittedEvents = sanitized.map((e) => e.event);
    expect(emittedEvents).toContain("relay_retention_completed");
    expect(emittedEvents).toContain("relay_retention_failed");
    expect(emittedEvents).toContain("relay_auth_deadline_checked");
  });

  test("ties every SLO burn-rate alert rule to registered events, canonical ErrorCodes, and existing runbooks", async () => {
    // Given: the repository's SLO burn-rate alert configuration
    const repoRoot = resolve(import.meta.dir, "../../..");
    const alertConfig = JSON.parse(
      readFileSync(resolve(repoRoot, "infra/alerts/slo-burn-rate.json"), "utf8"),
    ) as SloAlertConfig;

    // When: inspecting every rule's event keys, error codes, fields, and runbook links
    expect(alertConfig.rules.length).toBeGreaterThanOrEqual(8);

    for (const rule of alertConfig.rules) {
      // Then: every runbook exists on disk
      expect(existsSync(resolve(repoRoot, rule.runbook))).toBe(true);

      // And: every event key is registered in TELEMETRY_ALERT_EVENTS
      for (const ev of rule.signal.events) {
        expect((TELEMETRY_ALERT_EVENTS as readonly string[]).includes(ev)).toBe(true);
      }

      // And: every error code is registered in TELEMETRY_EXTENDED_ERROR_CODES
      for (const code of rule.signal.error_codes ?? []) {
        expect((TELEMETRY_EXTENDED_ERROR_CODES as readonly string[]).includes(code)).toBe(true);
      }

      // And: any latency/outcome field referenced is allowlisted in TELEMETRY_ALLOWED_FIELDS
      if (rule.signal.latency_field) {
        expect(
          (TELEMETRY_ALLOWED_FIELDS as readonly string[]).includes(rule.signal.latency_field),
        ).toBe(true);
      }
      if (rule.signal.outcome_field) {
        expect(
          (TELEMETRY_ALLOWED_FIELDS as readonly string[]).includes(rule.signal.outcome_field),
        ).toBe(true);
      }
    }
  });

  test("tail worker default export processes failed invocation traces without throwing when OTLP is unconfigured", async () => {
    // Given: a failed Worker invocation with no logs and a mocked console.error
    const errorSpy = spyOn(console, "error").mockImplementation(() => {});
    spies.push(errorSpy);

    const failedTrace = {
      scriptName: "grokbot-bitwarden-mcp-plugin",
      eventTimestamp: 1_764_784_800_000,
      outcome: "exceededCpu",
      logs: [],
      exceptions: [],
      diagnosticsChannelEvents: [],
      event: null,
      truncated: false,
      cpuTime: 50,
      wallTime: 100,
    } as unknown as TraceItem;

    // When: invoking the Cloudflare Worker tail() entrypoint directly
    await tailWorker.tail([failedTrace], {});

    // Then: a sanitized worker_invocation_failed event for mcp-plugin is emitted
    expect(errorSpy).toHaveBeenCalledTimes(1);
    const logged = JSON.parse(String(errorSpy.mock.calls[0]?.[0])) as Record<string, unknown>;
    expect(logged.event).toBe("worker_invocation_failed");
    expect(logged.service).toBe("mcp-plugin");
    expect(logged.error_code).toBe("INTERNAL");
  });
});
