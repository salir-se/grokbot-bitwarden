import { describe, expect, test } from "bun:test";

import {
  createLocalMetadataFetchHandler,
  type LocalMetadataAdapterConfig,
  parseLocalMetadataAdapterConfig,
  startLocalMetadataAdapter,
  validateLocalMetadataAdapterConfig,
} from "../src/local-metadata-adapter.ts";
import { runLocalMetadataCli } from "../src/local-metadata-entry.ts";
import type { MetadataPort } from "../src/metadata-port.ts";

const VALID_TOKEN = "local-dev-private-bearer-capability-9876543210";
const SAMPLE_REQ_ID = "bwr_01ARZ3NDEKTSV4RRFFQ69G5FAV";

function createTestMetadataPort(): MetadataPort {
  return {
    async getOwnedConnectionStatus(query) {
      return {
        ok: true,
        data: {
          track: "track2_public_mcp_companion",
          guidanceOnly: false,
          nativeAutofillAvailable: false,
          source: "local_controller_projection",
          sampledAt: "2026-12-03T12:00:00Z",
          expiresAt: "2026-12-03T12:05:00Z",
          freshness: "live",
          state: "paired",
          userClientOnline: true,
          pausedUntil: null,
          capabilities: { nativeFill: false, metadataDiscovery: false },
          safeNextActions: [`Owner ${query.userId}: use Track 1 native provider.`],
        },
      };
    },
    async getMetadataDiagnostics(query) {
      return {
        ok: true,
        data: {
          track: "track2_public_mcp_companion",
          guidanceOnly: false,
          nativeAutofillAvailable: false,
          source: "local_controller_projection",
          sampledAt: "2026-12-03T12:00:00Z",
          expiresAt: "2026-12-03T12:05:00Z",
          freshness: "live",
          requestId: query.requestId ?? SAMPLE_REQ_ID,
          connectionId: query.connectionId ?? null,
          deliveryState: "pending",
          approvalState: "pending",
          submissionState: "none",
          killSwitchActive: false,
          quietHoursActive: false,
          safeNextActions: ["Await fresh human approval in Bitwarden."],
        },
      };
    },
    async cancelMetadataWait(command) {
      return {
        ok: true,
        data: {
          track: "track2_public_mcp_companion",
          guidanceOnly: false,
          nativeAutofillAvailable: false,
          source: "local_controller_projection",
          requestId: command.requestId,
          waitCancelled: true,
          nativeEffectRetracted: false,
          priorSubmissionRetained: false,
          state: "wait_cancelled",
          safeNextActions: ["Local metadata wait cancelled."],
        },
      };
    },
  };
}

describe("loopback-only local metadata adapter (PR-14c / GCI-04 / AC-25.4)", () => {
  test("stays disabled by default and rejects non-loopback binds, weak tokens, missing owner, and insecure upstream URLs", () => {
    // Given: default environment variables without MCP_LOCAL_ADAPTER_ENABLED=true
    const defaultConfig = parseLocalMetadataAdapterConfig({});

    // When: validating or starting the CLI entrypoint without opting in
    // Then: it refuses to start
    expect(defaultConfig.enabled).toBe(false);
    expect(() => validateLocalMetadataAdapterConfig(defaultConfig)).toThrow(
      "LOCAL_ADAPTER_DISABLED",
    );
    expect(() => runLocalMetadataCli({})).toThrow("LOCAL_ADAPTER_DISABLED");

    const base: LocalMetadataAdapterConfig = {
      enabled: true,
      host: "127.0.0.1",
      port: 0,
      token: VALID_TOKEN,
      ownerId: "local-owner-1",
    };

    // And: non-loopback bind hosts are rejected
    for (const badHost of ["0.0.0.0", "::", "localhost", "192.168.1.50", "example.com"]) {
      expect(() => validateLocalMetadataAdapterConfig({ ...base, host: badHost })).toThrow(
        "INVALID_LOCAL_BIND_HOST",
      );
    }

    // And: weak, whitespace, or leaked-pattern tokens are rejected
    expect(() => validateLocalMetadataAdapterConfig({ ...base, token: "short" })).toThrow(
      "INVALID_LOCAL_ADAPTER_TOKEN",
    );
    expect(() =>
      validateLocalMetadataAdapterConfig({ ...base, token: `${"a".repeat(64)}_${"b".repeat(64)}` }),
    ).toThrow("INVALID_LOCAL_ADAPTER_TOKEN");

    // And: missing owner ID or insecure http:// upstream URL is rejected
    expect(() => validateLocalMetadataAdapterConfig({ ...base, ownerId: "" })).toThrow(
      "INVALID_LOCAL_OWNER_ID",
    );
    expect(() =>
      validateLocalMetadataAdapterConfig({
        ...base,
        upstreamMetadataUrl: "http://metadata.example.com",
      }),
    ).toThrow("INSECURE_UPSTREAM_URL");
  });

  test.each(["127.0.0.1", "::1"] as const)(
    "binds %s loopback server, requires private Bearer token, and serves allowlisted metadata only",
    async (bindHost) => {
      // Given: an opted-in loopback local metadata adapter on IPv4 or IPv6
      const handle = startLocalMetadataAdapter({
        enabled: true,
        host: bindHost,
        port: 0,
        token: VALID_TOKEN,
        ownerId: "owner-local",
        metadataPort: createTestMetadataPort(),
        trustedContext: {
          conversationId: "conv-local",
          agentId: "agent-local",
          browserId: "browser-local",
        },
      });

      try {
        // When: an unauthenticated caller probes /health
        const unauthHealth = await fetch(`${handle.url}/health`);

        // Then: /health refuses unauthenticated callers with 401 + WWW-Authenticate
        expect(unauthHealth.status).toBe(401);
        expect(unauthHealth.headers.get("cache-control")).toBe("no-store");
        expect(unauthHealth.headers.get("www-authenticate")).toContain("Bearer");

        // When: an authenticated caller probes /health and /mcp owned status & diagnostics
        const healthRes = await fetch(`${handle.url}/health`, {
          headers: { authorization: `Bearer ${VALID_TOKEN}` },
        });
        const healthJson = (await healthRes.json()) as {
          ok: boolean;
          localAdapter: boolean;
          bindHost: string;
          synthetic: boolean;
        };

        expect(healthRes.status).toBe(200);
        expect(healthJson).toMatchObject({
          ok: true,
          localAdapter: true,
          bindHost,
          synthetic: false,
        });

        const statusRes = await fetch(`${handle.url}/mcp?client=local-dev`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            authorization: `Bearer ${VALID_TOKEN}`,
            origin: handle.url,
          },
          body: JSON.stringify({
            jsonrpc: "2.0",
            id: 1,
            method: "tools/call",
            params: { name: "bitwarden_owned_connection_status", arguments: {} },
          }),
        });
        const statusJson = (await statusRes.json()) as {
          result: { structuredContent: { state: string; source: string } };
        };

        // Then: allowlisted metadata operations succeed within owner scope
        expect(statusRes.status).toBe(200);
        expect(statusJson.result.structuredContent.state).toBe("paired");
        expect(statusJson.result.structuredContent.source).toBe("local_controller_projection");

        // And: arbitrary non-metadata routes (/cdp, /broker, /shell) return 404
        for (const forbiddenPath of ["/cdp", "/broker", "/authority", "/shell"]) {
          const forbiddenRoute = await fetch(`${handle.url}${forbiddenPath}`, {
            headers: { authorization: `Bearer ${VALID_TOKEN}` },
          });
          expect(forbiddenRoute.status).toBe(404);
        }

        // And: native fill/login/CDP/shell tool calls are refused with NATIVE_OPERATION_FORBIDDEN
        const nativeRes = await fetch(`${handle.url}/mcp`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            authorization: `Bearer ${VALID_TOKEN}`,
          },
          body: JSON.stringify({
            jsonrpc: "2.0",
            id: 2,
            method: "tools/call",
            params: { name: "FillCredential", arguments: {} },
          }),
        });
        const nativeJson = (await nativeRes.json()) as {
          result: { isError: boolean; structuredContent: { error: { code: string } } };
        };
        expect(nativeJson.result.isError).toBe(true);
        expect(nativeJson.result.structuredContent.error.code).toBe("NATIVE_OPERATION_FORBIDDEN");

        // And: diagnostics and wait-cancellation tools succeed cleanly over loopback HTTP
        const diagRes = await fetch(`${handle.url}/mcp`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            authorization: `Bearer ${VALID_TOKEN}`,
          },
          body: JSON.stringify({
            jsonrpc: "2.0",
            id: 3,
            method: "tools/call",
            params: {
              name: "bitwarden_metadata_diagnostics",
              arguments: { requestId: SAMPLE_REQ_ID },
            },
          }),
        });
        expect(diagRes.status).toBe(200);
        expect(
          ((await diagRes.json()) as { result: { structuredContent: { requestId: string } } })
            .result.structuredContent.requestId,
        ).toBe(SAMPLE_REQ_ID);

        const cancelRes = await fetch(`${handle.url}/mcp`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            authorization: `Bearer ${VALID_TOKEN}`,
          },
          body: JSON.stringify({
            jsonrpc: "2.0",
            id: 4,
            method: "tools/call",
            params: {
              name: "bitwarden_cancel_metadata_wait",
              arguments: { requestId: SAMPLE_REQ_ID },
            },
          }),
        });
        expect(cancelRes.status).toBe(200);
        expect(
          (
            (await cancelRes.json()) as {
              result: { structuredContent: { waitCancelled: boolean } };
            }
          ).result.structuredContent.waitCancelled,
        ).toBe(true);

        // And: wrong HTTP methods on /health and /mcp return 405
        const postHealth = await fetch(`${handle.url}/health`, {
          method: "POST",
          headers: { authorization: `Bearer ${VALID_TOKEN}` },
        });
        expect(postHealth.status).toBe(405);

        const getMcp = await fetch(`${handle.url}/mcp`, {
          method: "GET",
          headers: { authorization: `Bearer ${VALID_TOKEN}` },
        });
        expect(getMcp.status).toBe(405);
      } finally {
        await handle.stop();
      }
    },
  );

  test("rejects DNS-rebinding Host headers, disallowed Origins, cookies, query tokens, duplicate auth, rate limits, and slow upstream deadlines", async () => {
    // Given: a local metadata adapter handler with tight rate limit and deadline
    let currentMs = 1_765_000_000_000;
    const slowPort: MetadataPort = {
      ...createTestMetadataPort(),
      async getOwnedConnectionStatus() {
        await new Promise((resolve) => setTimeout(resolve, 80));
        return await createTestMetadataPort().getOwnedConnectionStatus({
          userId: "owner-local",
          includeGuidance: true,
        });
      },
    };

    const handler = createLocalMetadataFetchHandler(
      {
        enabled: true,
        host: "127.0.0.1",
        port: 8788,
        token: VALID_TOKEN,
        ownerId: "owner-local",
        metadataPort: slowPort,
        maxRequestsPerMinute: 2,
        requestDeadlineMs: 15,
        now: () => currentMs,
      },
      () => 8788,
    );

    // When: a DNS-rebinding Host header is sent
    const badHostRes = await handler(
      new Request("http://127.0.0.1:8788/health", {
        headers: {
          host: "rebind.attacker.example:8788",
          authorization: `Bearer ${VALID_TOKEN}`,
        },
      }),
    );
    expect(badHostRes.status).toBe(403);

    // When: disallowed or wildcard Origins are sent
    for (const badOrigin of ["https://evil.example", "*", "null", "http://127.0.0.1:9999"]) {
      const badOriginRes = await handler(
        new Request("http://127.0.0.1:8788/health", {
          headers: {
            host: "127.0.0.1:8788",
            origin: badOrigin,
            authorization: `Bearer ${VALID_TOKEN}`,
          },
        }),
      );
      expect(badOriginRes.status).toBe(403);
    }

    // When: query tokens, Cookie headers, or duplicate Authorization headers are sent
    const queryTokenRes = await handler(
      new Request(`http://127.0.0.1:8788/mcp?token=${VALID_TOKEN}`, {
        method: "POST",
        headers: { host: "127.0.0.1:8788", authorization: `Bearer ${VALID_TOKEN}` },
      }),
    );
    expect(queryTokenRes.status).toBe(400);

    const cookieRes = await handler(
      new Request("http://127.0.0.1:8788/health", {
        headers: {
          host: "127.0.0.1:8788",
          cookie: "session=abc",
          authorization: `Bearer ${VALID_TOKEN}`,
        },
      }),
    );
    expect(cookieRes.status).toBe(403);

    const dupAuthRes = await handler(
      new Request("http://127.0.0.1:8788/health", {
        headers: {
          host: "127.0.0.1:8788",
          authorization: `Bearer ${VALID_TOKEN}, Bearer other-token`,
        },
      }),
    );
    expect(dupAuthRes.status).toBe(401);

    // When: an authorized request hits the tight 15ms deadline on slow upstream
    const timeoutRes = await handler(
      new Request("http://127.0.0.1:8788/mcp", {
        method: "POST",
        headers: {
          host: "127.0.0.1:8788",
          "content-type": "application/json",
          authorization: `Bearer ${VALID_TOKEN}`,
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "tools/call",
          params: { name: "bitwarden_owned_connection_status", arguments: {} },
        }),
      }),
    );
    const timeoutBody = (await timeoutRes.json()) as {
      result: {
        isError: boolean;
        structuredContent: { error: { code: string; isSafeToRetry: boolean } };
      };
    };
    expect(timeoutBody.result.isError).toBe(true);
    expect(timeoutBody.result.structuredContent.error.code).toBe("SOURCE_UNAVAILABLE");

    // When: rate limit (2 req/min) is exceeded on the 3rd valid request
    const secondOk = await handler(
      new Request("http://127.0.0.1:8788/health", {
        headers: { host: "127.0.0.1:8788", authorization: `Bearer ${VALID_TOKEN}` },
      }),
    );
    expect(secondOk.status).toBe(200);

    const rateLimitedRes = await handler(
      new Request("http://127.0.0.1:8788/health", {
        headers: { host: "127.0.0.1:8788", authorization: `Bearer ${VALID_TOKEN}` },
      }),
    );
    expect(rateLimitedRes.status).toBe(429);
    expect(rateLimitedRes.headers.get("retry-after")).toBe("60");
    expect((await rateLimitedRes.json()).error).toMatchObject({
      code: "RATE_LIMITED",
      isSafeToRetry: true,
    });

    // And: advancing clock past the 60s window resets the bucket
    currentMs += 60_000;
    const afterWindowRes = await handler(
      new Request("http://127.0.0.1:8788/health", {
        headers: { host: "127.0.0.1:8788", authorization: `Bearer ${VALID_TOKEN}` },
      }),
    );
    expect(afterWindowRes.status).toBe(200);

    // And: unexpected exceptions in the request handler hit the sanitized 500 boundary
    const poisoned = new Proxy(
      new Request("http://127.0.0.1:8788/health", {
        headers: { host: "127.0.0.1:8788", authorization: `Bearer ${VALID_TOKEN}` },
      }),
      {
        get(target, prop, receiver) {
          if (prop === "url") throw new Error("INTERNAL_LOCAL_SECRET");
          const value = Reflect.get(target, prop, receiver);
          return typeof value === "function" ? value.bind(target) : value;
        },
      },
    );
    const err500 = await handler(poisoned);
    expect(err500.status).toBe(500);
    expect(await err500.text()).not.toContain("INTERNAL_LOCAL_SECRET");
  });

  test("validates explicit allowedOrigins, clean HTTPS upstream URLs, and CLI entrypoint fail-closed exit", async () => {
    // Given: explicit loopback allowedOrigins and clean https:// upstreamMetadataUrl
    validateLocalMetadataAdapterConfig({
      enabled: true,
      host: "127.0.0.1",
      port: 0,
      token: VALID_TOKEN,
      ownerId: "owner-local",
      allowedOrigins: ["http://localhost:8788"],
      upstreamMetadataUrl: "https://metadata.example.com",
    });

    expect(() =>
      validateLocalMetadataAdapterConfig({
        enabled: true,
        host: "127.0.0.1",
        port: 0,
        token: VALID_TOKEN,
        ownerId: "owner-local",
        allowedOrigins: ["https://evil.example"],
      }),
    ).toThrow("INVALID_ALLOWED_ORIGIN");

    // When: running the local metadata CLI with valid opt-in env
    const handle = runLocalMetadataCli({
      MCP_LOCAL_ADAPTER_ENABLED: "true",
      MCP_LOCAL_ADAPTER_HOST: "127.0.0.1",
      MCP_LOCAL_ADAPTER_PORT: "0",
      MCP_LOCAL_ADAPTER_TOKEN: VALID_TOKEN,
      MCP_LOCAL_ADAPTER_OWNER_ID: "owner-cli",
    });
    try {
      const health = await fetch(`${handle.url}/health`, {
        headers: { authorization: `Bearer ${VALID_TOKEN}` },
      });
      expect(health.status).toBe(200);
      expect(((await health.json()) as { synthetic: boolean }).synthetic).toBe(true);
    } finally {
      await handle.stop();
    }

    // And: spawning the CLI script when disabled exits 1 without starting a listener
    const proc = Bun.spawn(["bun", "run", "packages/mcp-plugin/src/local-metadata-entry.ts"], {
      env: { ...process.env, MCP_LOCAL_ADAPTER_ENABLED: "false" },
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stderr, code] = await Promise.all([new Response(proc.stderr).text(), proc.exited]);
    expect(code).toBe(1);
    expect(stderr).toContain("LOCAL_ADAPTER_DISABLED");
  });
});
