import { describe, expect, test } from "bun:test";

import mcpWorker, {
  executeToolCall,
  isValidJsonRpcId,
  MCP_PROTOCOL_VERSION,
  MCP_SERVER_NAME,
  type McpPluginEnv,
  scanArgumentsForLeakedTokens,
} from "../src/index.ts";

const MCP_ENDPOINT = "https://mcp.example.com/mcp";

const SAMPLE_PSK_TOKEN = `${"a".repeat(64)}_${"b".repeat(64)}`;
const SAMPLE_BW_SESSION = `${"A".repeat(86)}==`;
const SAMPLE_RENDEZVOUS_CODE = "AB9-CD4-EF7";

function postMcp(body: unknown, env?: McpPluginEnv): Promise<Response> {
  return mcpWorker.fetch(
    new Request(MCP_ENDPOINT, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: typeof body === "string" ? body : JSON.stringify(body),
    }),
    env,
  );
}

describe("@salir/gbb-mcp-plugin", () => {
  test("companion guidance never reports verified native availability or live connection state", () => {
    // Given: a caller requests setup guidance or supplies a paired example state.
    for (const [name, args] of [
      ["bitwarden_pairing_guide", {}],
      ["bitwarden_connection_status", { connectionState: "paired" }],
    ] as const) {
      // When: the non-secret companion generates its response without querying a vault.
      const outcome = executeToolCall(name, args);
      if (!outcome.ok) throw new Error("Expected companion guidance");
      const payload = JSON.parse(outcome.result.content[0]!.text);

      // Then: both consumers and people see that native integration remains unavailable.
      expect(payload.guidanceOnly).toBe(true);
      expect(payload.nativeAutofillAvailable).toBe(false);
      expect(payload.availabilityNotice).toContain("unavailable");
      if (name === "bitwarden_connection_status")
        expect(payload.availabilityNotice).toContain("not queried");
    }
  });

  describe("HTTP routing and /health", () => {
    test("serves /health endpoint declaring non-secret Track 2 scope", async () => {
      // Given: an operator checks whether the public MCP companion service is healthy
      const request = new Request("https://mcp.example.com/health");

      // When: the health check endpoint is queried
      const res = await mcpWorker.fetch(request);
      const payload = await res.json();

      // Then: the service reports healthy and declares its strictly non-secret Track 2 boundary
      expect(res.status).toBe(200);
      expect(payload).toEqual({
        ok: true,
        service: "mcp-plugin",
        track: "track2_public_mcp_companion",
        secretHandling: "none",
      });
    });

    test("returns 405 Method Not Allowed on non-POST /mcp requests", async () => {
      // Given: a client attempts to reach the MCP endpoint with an unsupported HTTP method
      const request = new Request(MCP_ENDPOINT, { method: "GET" });

      // When: the request is received by the worker
      const res = await mcpWorker.fetch(request);
      const payload = (await res.json()) as { ok: boolean; error: { code: string } };

      // Then: the service rejects the request as Method Not Allowed
      expect(res.status).toBe(405);
      expect(payload.ok).toBe(false);
      expect(payload.error.code).toBe("METHOD_NOT_ALLOWED");

      // And: it advertises that only POST is permitted
      expect(res.headers.get("allow")).toBe("POST");
    });

    test("returns 404 Not Found on unknown routes", async () => {
      // Given: a client requests an unrecognized path on the MCP companion worker
      const request = new Request("https://mcp.example.com/unknown");

      // When: the worker routes the request
      const res = await mcpWorker.fetch(request);
      const payload = (await res.json()) as { ok: boolean; error: { code: string } };

      // Then: the service responds with Not Found
      expect(res.status).toBe(404);
      expect(payload.ok).toBe(false);
      expect(payload.error.code).toBe("NOT_FOUND");
    });

    test("answers the site root of a standalone companion with a plain landing page", async () => {
      // Given: a self-hosted companion deployed without the install site in front of it
      const page = new Request("https://mcp.example.com/");
      const probe = new Request("https://mcp.example.com/", { method: "HEAD" });

      // When: the owner follows the access page's link back to the site root
      const res = await mcpWorker.fetch(page);
      const head = await mcpWorker.fetch(probe);
      const body = await res.text();

      // Then: the companion answers with a static HTML page naming the connector address
      expect(res.status).toBe(200);
      expect(res.headers.get("content-type")).toBe("text/html; charset=utf-8");
      expect(body).toContain("<code>/mcp</code>");

      // And: the page cannot be framed, cached or run script, and a HEAD probe gets no body
      expect(res.headers.get("content-security-policy")).toContain("default-src 'none'");
      expect(res.headers.get("x-frame-options")).toBe("DENY");
      expect(res.headers.get("cache-control")).toBe("no-store");
      expect(head.status).toBe(200);
      expect(await head.text()).toBe("");
    });

    test("keeps refusing other methods on the site root", async () => {
      // Given: a client posts to the site root of a standalone companion
      const request = new Request("https://mcp.example.com/", { method: "POST", body: "{}" });

      // When: the worker routes the request
      const res = await mcpWorker.fetch(request);
      const payload = (await res.json()) as { ok: boolean; error: { code: string } };

      // Then: only the static landing exists there, so the route is not found
      expect(res.status).toBe(404);
      expect(payload.error.code).toBe("NOT_FOUND");
    });
  });

  describe("JSON-RPC 2.0 protocol and lifecycle", () => {
    test("handles initialize handshake with server info and tool capabilities", async () => {
      // Given: a Grok Bot MCP client initiates a new Streamable HTTP session
      const rpcRequest = {
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: {
          protocolVersion: "2025-03-26",
          capabilities: {},
          clientInfo: { name: "grok-bot-client", version: "1.0.0" },
        },
      };

      // When: the client sends the initialize handshake
      const res = await postMcp(rpcRequest);
      const body = (await res.json()) as {
        jsonrpc: string;
        id: number;
        result: {
          protocolVersion: string;
          capabilities: { tools: Record<string, never> };
          serverInfo: { name: string; version: string };
        };
      };

      // Then: the server confirms the MCP protocol version and its companion identity
      expect(res.status).toBe(200);
      expect(body.jsonrpc).toBe("2.0");
      expect(body.id).toBe(1);
      expect(body.result.protocolVersion).toBe(MCP_PROTOCOL_VERSION);
      expect(body.result.protocolVersion).toBe("2025-03-26");
      expect(body.result.serverInfo.name).toBe(MCP_SERVER_NAME);
      expect(body.result.serverInfo.name).toBe("grokbot-bitwarden-mcp-plugin");

      // And: it advertises tool execution capabilities
      expect(body.result.capabilities).toEqual({ tools: {} });
    });

    test("handles notifications/initialized with 202 Accepted", async () => {
      // Given: a client notifies the server that initialization has completed
      const notification = {
        jsonrpc: "2.0",
        method: "notifications/initialized",
      };

      // When: the notification is delivered to the MCP endpoint
      const res = await postMcp(notification);

      // Then: the server accepts the notification without returning a JSON-RPC body
      expect(res.status).toBe(202);
    });

    test("handles ping with an empty JSON-RPC result object", async () => {
      // Given: a connected client checks liveness of the MCP session
      const rpcRequest = {
        jsonrpc: "2.0",
        id: "ping-1",
        method: "ping",
      };

      // When: the ping request is sent
      const res = await postMcp(rpcRequest);
      const body = (await res.json()) as {
        jsonrpc: string;
        id: string;
        result: Record<string, never>;
      };

      // Then: the server acknowledges liveness with an empty result matching the request ID
      expect(res.status).toBe(200);
      expect(body.id).toBe("ping-1");
      expect(body.result).toEqual({});
    });

    test("returns -32700 Parse error for malformed JSON payloads", async () => {
      // Given: a client submits a corrupted request body that is not valid JSON
      const rawBody = "{not-valid-json";

      // When: the MCP endpoint attempts to parse the payload
      const res = await postMcp(rawBody);
      const body = (await res.json()) as {
        jsonrpc: string;
        id: null;
        error: { code: number; message: string };
      };

      // Then: the server rejects the payload with a JSON-RPC Parse error
      expect(res.status).toBe(400);
      expect(body.jsonrpc).toBe("2.0");
      expect(body.id).toBeNull();
      expect(body.error.code).toBe(-32700);
    });

    test("returns -32600 Invalid Request for non-JSON-RPC payloads", async () => {
      // Given: a client submits a JSON object that violates the JSON-RPC 2.0 envelope
      const invalidPayload = { jsonrpc: "1.0", id: 2, method: 123 };

      // When: the MCP endpoint validates the request
      const res = await postMcp(invalidPayload);
      const body = (await res.json()) as {
        jsonrpc: string;
        id: number | null;
        error: { code: number; message: string };
      };

      // Then: the server rejects it as an Invalid Request
      expect(res.status).toBe(400);
      expect(body.error.code).toBe(-32600);
    });

    test("returns -32600 Invalid Request for JSON array payloads", async () => {
      // Given: a client submits a JSON array instead of a single JSON-RPC request object
      const invalidPayload = [1, 2, 3];

      // When: the MCP endpoint validates the request
      const res = await postMcp(invalidPayload);
      const body = (await res.json()) as { error: { code: number } };

      // Then: the server rejects it as an Invalid Request
      expect(res.status).toBe(400);
      expect(body.error.code).toBe(-32600);
    });

    test("returns -32600 Invalid Request for non-primitive JSON-RPC id", async () => {
      // Given: a client submits a JSON-RPC request with a disallowed boolean identifier
      const invalidPayload = { jsonrpc: "2.0", id: true, method: "ping" };

      // When: the MCP endpoint validates the request
      const res = await postMcp(invalidPayload);
      const body = (await res.json()) as { error: { code: number } };

      // Then: the server rejects it as an Invalid Request
      expect(res.status).toBe(400);
      expect(body.error.code).toBe(-32600);
    });

    test("returns -32601 Method not found for unsupported MCP methods", async () => {
      // Given: a client invokes an MCP method that the non-secret companion does not support
      const rpcRequest = {
        jsonrpc: "2.0",
        id: 3,
        method: "resources/list",
      };

      // When: the MCP endpoint dispatches the request
      const res = await postMcp(rpcRequest);
      const body = (await res.json()) as {
        id: number;
        error: { code: number; message: string };
      };

      // Then: the server returns a Method not found error correlated to the request ID
      expect(res.status).toBe(200);
      expect(body.id).toBe(3);
      expect(body.error.code).toBe(-32601);
    });
  });

  describe("tools/list contract", () => {
    test("lists exactly the 7 strictly non-secret companion tools", async () => {
      // Given: an MCP client discovers which companion tools are available
      const rpcRequest = {
        jsonrpc: "2.0",
        id: 10,
        method: "tools/list",
      };

      // When: the client requests the tool catalog
      const res = await postMcp(rpcRequest);
      const body = (await res.json()) as {
        result: {
          tools: Array<{
            name: string;
            description: string;
            inputSchema: { type: string; properties: Record<string, unknown> };
          }>;
        };
      };

      // Then: only the seven non-secret companion tools are advertised
      expect(res.status).toBe(200);
      const toolNames = body.result.tools.map((tool) => tool.name);
      expect(toolNames).toEqual([
        "bitwarden_pairing_guide",
        "bitwarden_pairing_confirm",
        "bitwarden_pairing_status",
        "bitwarden_request_login",
        "bitwarden_request_result",
        "bitwarden_connection_status",
        "bitwarden_scrub_text",
      ]);

      // And: every advertised tool includes a human-readable description and JSON object schema
      for (const tool of body.result.tools) {
        expect(tool.description.length).toBeGreaterThan(10);
        expect(tool.inputSchema.type).toBe("object");
        expect(typeof tool.inputSchema.properties).toBe("object");
      }
    });
  });

  describe("tools/call deterministic execution", () => {
    test("executes bitwarden_pairing_guide with default cli and desktop guidance", async () => {
      // Given: a deployment whose pairing room issues one link, and a user who asks for setup guidance
      const pairingEnv: McpPluginEnv = {
        PAIRING_SESSIONS: {
          idFromName: () => "access-pages",
          get: () => ({
            fetch: async () =>
              Response.json({
                pageUrl: "https://gbb.salir.one/pair/b.fixturelinkfixtureli",
                qrSvgUrl: "https://gbb.salir.one/pair/b.fixturelinkfixtureli/qr.svg",
                expiresAt: "2026-12-04T12:03:00.000Z",
                ttlSeconds: 180,
              }),
          }),
        },
      };
      const defaultReq = {
        jsonrpc: "2.0",
        id: 19,
        method: "tools/call",
        params: {
          name: "bitwarden_pairing_guide",
        },
      };
      const desktopReq = {
        jsonrpc: "2.0",
        id: 20,
        method: "tools/call",
        params: {
          name: "bitwarden_pairing_guide",
          arguments: { clientType: "desktop" },
        },
      };

      // When: both pairing guide tool calls are executed against that room
      const defaultRes = await postMcp(defaultReq, pairingEnv);
      const desktopRes = await postMcp(desktopReq, pairingEnv);
      const defaultBody = (await defaultRes.json()) as {
        result: { content: Array<{ type: string; text: string }> };
      };
      const desktopBody = (await desktopRes.json()) as {
        result: { content: Array<{ type: string; text: string }> };
      };
      const defaultParsed = JSON.parse(defaultBody.result.content[0]?.text ?? "{}") as {
        clientType: string;
        steps: string[];
        securityReminder: string;
        controlMode: string;
        passkeyAvailable: boolean;
        ttlSeconds: number;
      };
      const desktopParsed = JSON.parse(desktopBody.result.content[0]?.text ?? "{}") as {
        clientType: string;
        steps: string[];
        securityReminder: string;
      };

      // Then: the guide keeps the invitation in its dedicated fields, outside previewable prose
      expect(defaultRes.status).toBe(200);
      expect(defaultParsed.clientType).toBe("cli");
      expect(defaultParsed.steps.join(" ")).toContain("phone");
      for (const guide of [defaultParsed, desktopParsed]) {
        const instructions = guide.steps.join(" ");
        expect(guide.steps[0]).toContain("qrSvgUrl");
        expect(instructions).toContain("Never fetch, open or preview pageUrl");
        expect(instructions).toContain("inline code");
        expect(instructions).toContain("third-party");
        expect(instructions).not.toContain("https://gbb.salir.one/pair/");
        expect(instructions).not.toContain("anyone who has its address can open it");
      }
      expect(defaultParsed.securityReminder).toContain("page address is a secret");
      expect(defaultParsed.ttlSeconds).toBe(180);

      // And: the reply names anonymous session-secret mode and says no Bitwarden passkey exists there
      expect(defaultParsed.controlMode).toBe("anonymous_session_secret");
      expect(defaultParsed.passkeyAvailable).toBe(false);
      expect(defaultParsed.steps.join(" ")).toContain("anonymous session-secret mode");
      expect(defaultParsed.steps.join(" ")).toContain("passkey is not available");

      // And: the desktop guide uses the same phone page and does not ask for a pasted token
      expect(desktopRes.status).toBe(200);
      expect(desktopParsed.clientType).toBe("desktop");
      expect(desktopParsed.steps.length).toBeGreaterThanOrEqual(4);
      expect(desktopParsed.steps.join(" ")).toContain("QR");
      expect(desktopParsed.steps.join(" ")).toContain("Bitwarden");
      expect(desktopParsed.securityReminder).toContain("Never paste");
    });

    test("executes bitwarden_connection_status across all supported non-secret states", async () => {
      // Given: each non-secret Bitwarden connection lifecycle state
      const states = ["unpaired", "paired", "locked", "offline", "noise_desync"] as const;

      for (const state of states) {
        // When: the user checks connection status guidance for that state
        const res = await postMcp({
          jsonrpc: "2.0",
          id: `status-${state}`,
          method: "tools/call",
          params: {
            name: "bitwarden_connection_status",
            arguments: { connectionState: state },
          },
        });
        const body = (await res.json()) as {
          result: { content: Array<{ type: string; text: string }> };
        };
        const parsed = JSON.parse(body.result.content[0]?.text ?? "{}") as {
          track: string;
          secretHandling: string;
          nativeAutofillAvailable: boolean;
          requiresTrack1NativeProvider: boolean;
          connectionState: string;
          summary: string;
          safeNextActions: string[];
        };

        // Then: the response clarifies Track 2 non-secret boundaries and Track 1 autofill requirements
        expect(res.status).toBe(200);
        expect(parsed.track).toBe("track2_public_mcp_companion");
        expect(parsed.secretHandling).toBe("none");
        expect(parsed.nativeAutofillAvailable).toBe(false);
        expect(parsed.requiresTrack1NativeProvider).toBe(true);

        // And: it provides a state-specific summary with actionable non-secret next steps
        expect(parsed.connectionState).toBe(state);
        if (state === "unpaired") {
          expect(parsed.safeNextActions.join(" ")).toContain("qrSvgUrl");
          expect(parsed.safeNextActions.join(" ")).not.toContain("and short-lived page link");
        }
        expect(parsed.summary.length).toBeGreaterThan(10);
        expect(parsed.safeNextActions.length).toBeGreaterThan(0);
      }
    });

    test("executes bitwarden_scrub_text and redacts psk_token, bw_session, and active rendezvous_code", async () => {
      // Given: diagnostic logs accidentally containing a pairing token, session key, and active rendezvous code
      const dirtyLog = `pair=${SAMPLE_PSK_TOKEN} session=${SAMPLE_BW_SESSION} code=${SAMPLE_RENDEZVOUS_CODE}`;

      // When: the user scrubs the diagnostic text while a Connect Card session is active
      const res = await postMcp({
        jsonrpc: "2.0",
        id: 21,
        method: "tools/call",
        params: {
          name: "bitwarden_scrub_text",
          arguments: {
            text: dirtyLog,
            connectCardActive: true,
          },
        },
      });
      const rawResponse = await res.text();
      const body = JSON.parse(rawResponse) as {
        result: { content: Array<{ type: string; text: string }> };
      };
      const parsed = JSON.parse(body.result.content[0]?.text ?? "{}") as {
        redacted: string;
        matched: boolean;
        matchedKinds: string[];
        safeToShare: boolean;
      };

      // Then: all three secret token types are identified and replaced with safe placeholders
      expect(res.status).toBe(200);
      expect(parsed.matched).toBe(true);
      expect(parsed.safeToShare).toBe(false);
      expect(parsed.matchedKinds).toEqual(["psk_token", "rendezvous_code", "bw_session"]);
      expect(parsed.redacted).toContain("[REDACTED_PSK_TOKEN]");
      expect(parsed.redacted).toContain("[REDACTED_RENDEZVOUS_CODE]");
      expect(parsed.redacted).toContain("[REDACTED_BW_SESSION]");

      // And: none of the raw sensitive tokens appear anywhere in the HTTP response
      expect(rawResponse).not.toContain(SAMPLE_PSK_TOKEN);
      expect(rawResponse).not.toContain(SAMPLE_BW_SESSION);
      expect(rawResponse).not.toContain(SAMPLE_RENDEZVOUS_CODE);
    });

    test("executes bitwarden_scrub_text on clean text without false positives", async () => {
      // Given: a clean diagnostic log line containing no secrets
      const cleanLog = "Bitwarden Agent Access daemon listening on loopback.";

      // When: the user scrubs the diagnostic text before sharing
      const res = await postMcp({
        jsonrpc: "2.0",
        id: 22,
        method: "tools/call",
        params: {
          name: "bitwarden_scrub_text",
          arguments: { text: cleanLog },
        },
      });
      const body = (await res.json()) as {
        result: { content: Array<{ type: string; text: string }> };
      };
      const parsed = JSON.parse(body.result.content[0]?.text ?? "{}") as {
        redacted: string;
        matched: boolean;
        matchedKinds: string[];
        safeToShare: boolean;
      };

      // Then: the text is preserved unchanged and marked safe to share
      expect(res.status).toBe(200);
      expect(parsed.matched).toBe(false);
      expect(parsed.safeToShare).toBe(true);
      expect(parsed.matchedKinds).toEqual([]);
      expect(parsed.redacted).toBe(cleanLog);
    });

    test("returns -32602 Invalid params for invalid tool calls and argument types", async () => {
      // Given: a set of malformed tool invocations with unknown tools or invalid parameter types
      const invalidCalls = [
        { jsonrpc: "2.0", id: 30, method: "tools/call", params: null },
        { jsonrpc: "2.0", id: 31, method: "tools/call", params: { name: "unknown_tool" } },
        {
          jsonrpc: "2.0",
          id: 32,
          method: "tools/call",
          params: { name: "bitwarden_pairing_guide", arguments: "not-an-object" },
        },
        {
          jsonrpc: "2.0",
          id: 33,
          method: "tools/call",
          params: { name: "bitwarden_scrub_text", arguments: { text: 42 } },
        },
        {
          jsonrpc: "2.0",
          id: 34,
          method: "tools/call",
          params: { name: "bitwarden_pairing_guide", arguments: { clientType: "mobile" } },
        },
        {
          jsonrpc: "2.0",
          id: 35,
          method: "tools/call",
          params: {
            name: "bitwarden_connection_status",
            arguments: { connectionState: "invalid_state" },
          },
        },
      ];

      // When: each malformed tool call is submitted to the MCP endpoint
      for (const req of invalidCalls) {
        const res = await postMcp(req);
        const body = (await res.json()) as { error: { code: number } };

        // Then: each request is rejected with a JSON-RPC Invalid params error
        expect(res.status).toBe(200);
        expect(body.error.code).toBe(-32602);
      }
    });
  });

  describe("SEC-5 / T-SEC-03 leaked-token protection", () => {
    test("rejects leaked psk_token in tool arguments and never echoes it back", async () => {
      // Given: a tool invocation containing a leaked Bitwarden pairing token inside nested arguments
      const rpcRequest = {
        jsonrpc: "2.0",
        id: 40,
        method: "tools/call",
        params: {
          name: "bitwarden_pairing_guide",
          arguments: {
            clientType: "cli",
            extraContext: [`token=${SAMPLE_PSK_TOKEN}`],
          },
        },
      };

      // When: the request is processed by the MCP endpoint
      const res = await postMcp(rpcRequest);
      const rawBody = await res.text();
      const body = JSON.parse(rawBody) as {
        error: { code: number; message: string; data: { code: string; matchedKinds: string[] } };
      };

      // Then: the request is rejected as a leaked-token violation identifying psk_token
      expect(res.status).toBe(200);
      expect(body.error.code).toBe(-32602);
      expect(body.error.data.code).toBe("LEAKED_TOKEN_REJECTED");
      expect(body.error.data.matchedKinds).toEqual(["psk_token"]);

      // And: the raw pairing token is never echoed back in the response
      expect(rawBody).not.toContain(SAMPLE_PSK_TOKEN);
    });

    test("rejects leaked bw_session in tool arguments and never echoes it back", async () => {
      // Given: a status request accidentally carrying a raw Bitwarden BW_SESSION key
      const rpcRequest = {
        jsonrpc: "2.0",
        id: 41,
        method: "tools/call",
        params: {
          name: "bitwarden_connection_status",
          arguments: {
            connectionState: "paired",
            sessionHint: SAMPLE_BW_SESSION,
          },
        },
      };

      // When: the request is processed by the MCP endpoint
      const res = await postMcp(rpcRequest);
      const rawBody = await res.text();
      const body = JSON.parse(rawBody) as {
        error: { code: number; data: { code: string; matchedKinds: string[] } };
      };

      // Then: the request is rejected as a leaked-token violation identifying bw_session
      expect(res.status).toBe(200);
      expect(body.error.code).toBe(-32602);
      expect(body.error.data.code).toBe("LEAKED_TOKEN_REJECTED");
      expect(body.error.data.matchedKinds).toEqual(["bw_session"]);

      // And: the raw session key is never echoed back in the response
      expect(rawBody).not.toContain(SAMPLE_BW_SESSION);
    });

    test("rejects active rendezvous_code when connectCardActive is true and never echoes it", async () => {
      // Given: a pairing guide request containing an active Connect Card rendezvous code
      const rpcRequest = {
        jsonrpc: "2.0",
        id: 42,
        method: "tools/call",
        params: {
          name: "bitwarden_pairing_guide",
          arguments: {
            connectCardActive: true,
            pastedCode: SAMPLE_RENDEZVOUS_CODE,
          },
        },
      };

      // When: the request is processed by the MCP endpoint
      const res = await postMcp(rpcRequest);
      const rawBody = await res.text();
      const body = JSON.parse(rawBody) as {
        error: { code: number; data: { code: string; matchedKinds: string[] } };
      };

      // Then: the request is rejected as a leaked-token violation identifying rendezvous_code
      expect(res.status).toBe(200);
      expect(body.error.code).toBe(-32602);
      expect(body.error.data.code).toBe("LEAKED_TOKEN_REJECTED");
      expect(body.error.data.matchedKinds).toEqual(["rendezvous_code"]);

      // And: the raw rendezvous code is never echoed back in the response
      expect(rawBody).not.toContain(SAMPLE_RENDEZVOUS_CODE);
    });

    test("redacts leaked tokens even if smuggled inside an unknown method name", async () => {
      // Given: an unsupported JSON-RPC call whose method name embeds a leaked pairing token
      const rpcRequest = {
        jsonrpc: "2.0",
        id: 43,
        method: `unknown/${SAMPLE_PSK_TOKEN}`,
      };

      // When: the MCP endpoint rejects the unknown method
      const res = await postMcp(rpcRequest);
      const rawBody = await res.text();
      const body = JSON.parse(rawBody) as { error: { code: number; message: string } };

      // Then: the endpoint returns Method not found
      expect(res.status).toBe(200);
      expect(body.error.code).toBe(-32601);

      // And: the error response redacts the smuggled pairing token instead of echoing it
      expect(rawBody).not.toContain(SAMPLE_PSK_TOKEN);
    });
  });

  describe("bug-hunter regression tests", () => {
    test("rejects leaked token smuggled inside an object key", async () => {
      // Given: a tool invocation hiding a Bitwarden pairing token inside an argument property key
      const rpcRequest = {
        jsonrpc: "2.0",
        id: 50,
        method: "tools/call",
        params: {
          name: "bitwarden_pairing_guide",
          arguments: {
            [SAMPLE_PSK_TOKEN]: true,
          },
        },
      };

      // When: the MCP endpoint validates the tool arguments
      const res = await postMcp(rpcRequest);
      const rawBody = await res.text();
      const body = JSON.parse(rawBody) as {
        error: { code: number; data: { code: string; matchedKinds: string[] } };
      };

      // Then: the request is rejected as a leaked-token violation
      expect(res.status).toBe(200);
      expect(body.error.code).toBe(-32602);
      expect(body.error.data.code).toBe("LEAKED_TOKEN_REJECTED");
      expect(body.error.data.matchedKinds).toEqual(["psk_token"]);

      // And: the raw key is never echoed back in the error payload
      expect(rawBody).not.toContain(SAMPLE_PSK_TOKEN);
    });

    test("handles deeply nested arrays and circular objects without stack overflow", () => {
      // Given: a deeply nested argument structure exceeding safe traversal depth
      let deep: unknown = "leaf";
      for (let i = 0; i < 25_000; i += 1) {
        deep = [deep];
      }

      // And: a self-referencing circular object graph
      const circular: Record<string, unknown> = { ok: true };
      circular.self = circular;

      // When: the leaked-token scanner and tool executor process both adversarial inputs
      const deepKinds = scanArgumentsForLeakedTokens({ deep }, false);
      const circularKinds = scanArgumentsForLeakedTokens(circular, false);
      const deepToolOutcome = executeToolCall("bitwarden_pairing_guide", { deep });
      const deepScrubOutcome = executeToolCall("bitwarden_scrub_text", {
        text: "clean",
        deep,
      });

      // Then: neither input causes a stack overflow
      expect(deepKinds).toEqual([]);
      expect(circularKinds).toEqual([]);

      // And: both tools safely reject over-complex arguments as invalid parameters
      expect(deepToolOutcome.ok).toBe(false);
      if (!deepToolOutcome.ok) {
        expect(deepToolOutcome.code).toBe("INVALID_PARAMS");
      }
      expect(deepScrubOutcome.ok).toBe(false);
      if (!deepScrubOutcome.ok) {
        expect(deepScrubOutcome.code).toBe("INVALID_PARAMS");
      }
    });

    test("rejects non-boolean connectCardActive instead of silently coercing to false", async () => {
      // Given: a scrub request passing a string instead of a boolean for connectCardActive alongside a rendezvous code
      const rpcRequest = {
        jsonrpc: "2.0",
        id: 51,
        method: "tools/call",
        params: {
          name: "bitwarden_scrub_text",
          arguments: {
            text: `code=${SAMPLE_RENDEZVOUS_CODE}`,
            connectCardActive: "true",
          },
        },
      };

      // When: the request is processed over HTTP and directly through the tool executor
      const res = await postMcp(rpcRequest);
      const rawBody = await res.text();
      const body = JSON.parse(rawBody) as { error: { code: number; message: string } };
      const directOutcome = executeToolCall("bitwarden_scrub_text", {
        text: "clean",
        connectCardActive: "true",
      });

      // Then: both entry points reject the invalid flag rather than coercing it to false
      expect(res.status).toBe(200);
      expect(body.error.code).toBe(-32602);
      expect(body.error.message).toContain("connectCardActive");
      expect(directOutcome.ok).toBe(false);
      if (!directOutcome.ok) {
        expect(directOutcome.code).toBe("INVALID_PARAMS");
      }

      // And: the rendezvous code is never echoed back in the response
      expect(rawBody).not.toContain(SAMPLE_RENDEZVOUS_CODE);
    });

    test("distinguishes JSON-RPC notifications (202) from requests with explicit id: null (200)", async () => {
      // Given: a JSON-RPC notification omitting an id
      const notificationReq = {
        jsonrpc: "2.0",
        method: "notifications/cancelled",
        params: { requestId: 99 },
      };

      // And: a JSON-RPC request carrying an explicit null id
      const nullIdReq = {
        jsonrpc: "2.0",
        id: null,
        method: "ping",
      };

      // When: both messages are posted to the MCP endpoint
      const notifRes = await postMcp(notificationReq);
      const nullIdRes = await postMcp(nullIdReq);
      const nullIdBody = (await nullIdRes.json()) as {
        jsonrpc: string;
        id: null;
        result: Record<string, never>;
      };

      // Then: the notification is acknowledged with 202 Accepted and an empty body
      expect(notifRes.status).toBe(202);
      expect(await notifRes.text()).toBe("");

      // And: the explicit null-id request receives a full JSON-RPC response with id: null
      expect(nullIdRes.status).toBe(200);
      expect(nullIdBody.jsonrpc).toBe("2.0");
      expect(nullIdBody.id).toBeNull();
      expect(nullIdBody.result).toEqual({});
    });

    test("redacts unknown tool names inside executeToolCall so raw tokens are never echoed", () => {
      // Given: an unrecognized tool name embedding both a pairing token and a rendezvous code
      const maliciousName = `tool/${SAMPLE_PSK_TOKEN}/${SAMPLE_RENDEZVOUS_CODE}`;

      // When: the tool executor rejects the unknown tool
      const outcome = executeToolCall(maliciousName, {});

      // Then: the error reports invalid parameters with redacted placeholders
      expect(outcome.ok).toBe(false);
      if (!outcome.ok) {
        expect(outcome.code).toBe("INVALID_PARAMS");
        expect(outcome.message).toContain("[REDACTED_PSK_TOKEN]");
        expect(outcome.message).toContain("[REDACTED_RENDEZVOUS_CODE]");

        // And: neither raw secret appears in the error message
        expect(outcome.message).not.toContain(SAMPLE_PSK_TOKEN);
        expect(outcome.message).not.toContain(SAMPLE_RENDEZVOUS_CODE);
      }
    });

    test("rejects leaked tokens in extra arguments to bitwarden_scrub_text", async () => {
      // Given: scrub requests smuggling leaked secrets inside extra argument values and keys
      const extraValueReq = {
        jsonrpc: "2.0",
        id: 52,
        method: "tools/call",
        params: {
          name: "bitwarden_scrub_text",
          arguments: {
            text: "benign log",
            smuggled: SAMPLE_BW_SESSION,
          },
        },
      };
      const extraKeyReq = {
        jsonrpc: "2.0",
        id: 53,
        method: "tools/call",
        params: {
          name: "bitwarden_scrub_text",
          arguments: {
            text: "benign log",
            [SAMPLE_PSK_TOKEN]: "1",
          },
        },
      };

      // When: both requests are submitted to the MCP endpoint
      const extraValueRes = await postMcp(extraValueReq);
      const extraKeyRes = await postMcp(extraKeyReq);
      const extraValueRaw = await extraValueRes.text();
      const extraValueBody = JSON.parse(extraValueRaw) as {
        error: { code: number; data: { code: string; matchedKinds: string[] } };
      };
      const extraKeyRaw = await extraKeyRes.text();
      const extraKeyBody = JSON.parse(extraKeyRaw) as {
        error: { code: number; data: { code: string; matchedKinds: string[] } };
      };

      // Then: the smuggled session key value is rejected without echoing the raw token
      expect(extraValueRes.status).toBe(200);
      expect(extraValueBody.error.code).toBe(-32602);
      expect(extraValueBody.error.data.code).toBe("LEAKED_TOKEN_REJECTED");
      expect(extraValueBody.error.data.matchedKinds).toEqual(["bw_session"]);
      expect(extraValueRaw).not.toContain(SAMPLE_BW_SESSION);

      // And: the smuggled pairing token key is also rejected without echoing the raw token
      expect(extraKeyRes.status).toBe(200);
      expect(extraKeyBody.error.code).toBe(-32602);
      expect(extraKeyBody.error.data.code).toBe("LEAKED_TOKEN_REJECTED");
      expect(extraKeyBody.error.data.matchedKinds).toEqual(["psk_token"]);
      expect(extraKeyRaw).not.toContain(SAMPLE_PSK_TOKEN);
    });

    test("returns 415 Unsupported Media Type for non-JSON Content-Type and rejects non-finite numeric IDs", async () => {
      // Given: MCP POST requests with text/plain, missing Content-Type, and charset-qualified JSON headers
      const textPlainReq = new Request(MCP_ENDPOINT, {
        method: "POST",
        headers: { "content-type": "text/plain" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" }),
      });
      const missingHeaderReq = new Request(MCP_ENDPOINT, {
        method: "POST",
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" }),
      });
      const charsetJsonReq = new Request(MCP_ENDPOINT, {
        method: "POST",
        headers: { "content-type": "application/json; charset=utf-8" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 54, method: "ping" }),
      });

      // When: each request is handled by the worker
      const textPlainRes = await mcpWorker.fetch(textPlainReq);
      const missingHeaderRes = await mcpWorker.fetch(missingHeaderReq);
      const charsetJsonRes = await mcpWorker.fetch(charsetJsonReq);
      const textPlainBody = (await textPlainRes.json()) as { error: { code: number } };

      // Then: non-JSON media types are rejected with 415 while charset-qualified JSON succeeds
      expect(textPlainRes.status).toBe(415);
      expect(textPlainBody.error.code).toBe(-32600);
      expect(missingHeaderRes.status).toBe(415);
      expect(charsetJsonRes.status).toBe(200);

      // And: JSON-RPC identifier validation accepts finite primitives and rejects NaN or Infinity
      expect(isValidJsonRpcId(1)).toBe(true);
      expect(isValidJsonRpcId("abc")).toBe(true);
      expect(isValidJsonRpcId(null)).toBe(true);
      expect(isValidJsonRpcId(Number.NaN)).toBe(false);
      expect(isValidJsonRpcId(Number.POSITIVE_INFINITY)).toBe(false);
      expect(isValidJsonRpcId(Number.NEGATIVE_INFINITY)).toBe(false);
    });

    test("attaches Cache-Control: no-store and X-Content-Type-Options: nosniff on public and error responses", async () => {
      // Given: requests to /health, /mcp initialize, and an unknown 404 route
      const healthRes = await mcpWorker.fetch(new Request("https://mcp.example.com/health"));
      const initRes = await postMcp({ jsonrpc: "2.0", id: 55, method: "initialize" });
      const notFoundRes = await mcpWorker.fetch(new Request("https://mcp.example.com/missing"));

      // When: inspecting security headers and initialize instructions
      const initBody = (await initRes.json()) as {
        result: { instructions: string };
      };

      // Then: every response sets no-store and nosniff, and initialize includes non-secret instructions
      for (const res of [healthRes, initRes, notFoundRes]) {
        expect(res.headers.get("cache-control")).toBe("no-store");
        expect(res.headers.get("x-content-type-options")).toBe("nosniff");
      }
      expect(initBody.result.instructions).toContain("Track 2 non-secret Bitwarden companion");
    });
  });
});
