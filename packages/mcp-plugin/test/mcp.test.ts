import { describe, expect, test } from "bun:test";

import mcpWorker, {
  buildMcpHealthResponse,
  MCP_PROTOCOL_VERSION,
  MCP_SERVER_NAME,
} from "../src/index.ts";

const MCP_ENDPOINT = "https://mcp.example.com/mcp";

const SAMPLE_PSK_TOKEN = `${"a".repeat(64)}_${"b".repeat(64)}`;
const SAMPLE_BW_SESSION = `${"A".repeat(86)}==`;
const SAMPLE_RENDEZVOUS_CODE = "AB9-CD4-EF7";

function postMcp(body: unknown): Promise<Response> {
  return mcpWorker.fetch(
    new Request(MCP_ENDPOINT, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: typeof body === "string" ? body : JSON.stringify(body),
    }),
  );
}

describe("@salir/gbb-mcp-plugin", () => {
  describe("HTTP routing and /health", () => {
    test("serves /health endpoint declaring non-secret Track 2 scope", async () => {
      // Given a GET request to the worker health endpoint
      const request = new Request("https://mcp.example.com/health");

      // When the worker handles the request
      const res = await mcpWorker.fetch(request);
      const payload = await res.json();

      // Then it responds 200 OK with the non-secret Track 2 health payload
      expect(res.status).toBe(200);
      expect(payload).toEqual(buildMcpHealthResponse());
    });

    test("returns 405 Method Not Allowed on non-POST /mcp requests", async () => {
      // Given a GET request targeting the Streamable HTTP MCP endpoint
      const request = new Request(MCP_ENDPOINT, { method: "GET" });

      // When the worker handles the request
      const res = await mcpWorker.fetch(request);
      const payload = (await res.json()) as { ok: boolean; error: { code: string } };

      // Then it rejects with 405 and advertises Allow: POST
      expect(res.status).toBe(405);
      expect(res.headers.get("allow")).toBe("POST");
      expect(payload.ok).toBe(false);
      expect(payload.error.code).toBe("METHOD_NOT_ALLOWED");
    });

    test("returns 404 Not Found on unknown routes", async () => {
      // Given a request to an unregistered route
      const request = new Request("https://mcp.example.com/unknown");

      // When the worker handles the request
      const res = await mcpWorker.fetch(request);
      const payload = (await res.json()) as { ok: boolean; error: { code: string } };

      // Then it responds with 404 NOT_FOUND
      expect(res.status).toBe(404);
      expect(payload.ok).toBe(false);
      expect(payload.error.code).toBe("NOT_FOUND");
    });
  });

  describe("JSON-RPC 2.0 protocol and lifecycle", () => {
    test("handles initialize handshake with server info and tool capabilities", async () => {
      // Given a valid MCP initialize JSON-RPC request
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

      // When the request is posted to /mcp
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

      // Then it returns protocol version 2025-03-26, server name, and tools capability
      expect(res.status).toBe(200);
      expect(body.jsonrpc).toBe("2.0");
      expect(body.id).toBe(1);
      expect(body.result.protocolVersion).toBe(MCP_PROTOCOL_VERSION);
      expect(body.result.protocolVersion).toBe("2025-03-26");
      expect(body.result.serverInfo.name).toBe(MCP_SERVER_NAME);
      expect(body.result.serverInfo.name).toBe("grokbot-bitwarden-mcp-plugin");
      expect(body.result.capabilities).toEqual({ tools: {} });
    });

    test("handles notifications/initialized with 202 Accepted", async () => {
      // Given a JSON-RPC notification without an id
      const notification = {
        jsonrpc: "2.0",
        method: "notifications/initialized",
      };

      // When posted to /mcp
      const res = await postMcp(notification);

      // Then the endpoint acknowledges the notification with 202 Accepted
      expect(res.status).toBe(202);
    });

    test("handles ping with an empty JSON-RPC result object", async () => {
      // Given a JSON-RPC ping request
      const rpcRequest = {
        jsonrpc: "2.0",
        id: "ping-1",
        method: "ping",
      };

      // When posted to /mcp
      const res = await postMcp(rpcRequest);
      const body = (await res.json()) as {
        jsonrpc: string;
        id: string;
        result: Record<string, never>;
      };

      // Then it returns an empty result object
      expect(res.status).toBe(200);
      expect(body.id).toBe("ping-1");
      expect(body.result).toEqual({});
    });

    test("returns -32700 Parse error for malformed JSON payloads", async () => {
      // Given a malformed JSON body
      const rawBody = "{not-valid-json";

      // When posted to /mcp
      const res = await postMcp(rawBody);
      const body = (await res.json()) as {
        jsonrpc: string;
        id: null;
        error: { code: number; message: string };
      };

      // Then it returns JSON-RPC error -32700
      expect(res.status).toBe(400);
      expect(body.jsonrpc).toBe("2.0");
      expect(body.id).toBeNull();
      expect(body.error.code).toBe(-32700);
    });

    test("returns -32600 Invalid Request for non-JSON-RPC payloads", async () => {
      // Given a JSON payload missing required JSON-RPC 2.0 fields
      const invalidPayload = { jsonrpc: "1.0", id: 2, method: 123 };

      // When posted to /mcp
      const res = await postMcp(invalidPayload);
      const body = (await res.json()) as {
        jsonrpc: string;
        id: number | null;
        error: { code: number; message: string };
      };

      // Then it returns JSON-RPC error -32600
      expect(res.status).toBe(400);
      expect(body.error.code).toBe(-32600);
    });

    test("returns -32600 Invalid Request for JSON array payloads", async () => {
      // Given a JSON array instead of a JSON-RPC request object
      const invalidPayload = [1, 2, 3];

      // When posted to /mcp
      const res = await postMcp(invalidPayload);
      const body = (await res.json()) as { error: { code: number } };

      // Then it returns JSON-RPC error -32600
      expect(res.status).toBe(400);
      expect(body.error.code).toBe(-32600);
    });

    test("returns -32600 Invalid Request for non-primitive JSON-RPC id", async () => {
      // Given a JSON-RPC request with an invalid boolean id
      const invalidPayload = { jsonrpc: "2.0", id: true, method: "ping" };

      // When posted to /mcp
      const res = await postMcp(invalidPayload);
      const body = (await res.json()) as { error: { code: number } };

      // Then it returns JSON-RPC error -32600
      expect(res.status).toBe(400);
      expect(body.error.code).toBe(-32600);
    });

    test("returns -32601 Method not found for unsupported MCP methods", async () => {
      // Given a JSON-RPC request calling an unsupported method
      const rpcRequest = {
        jsonrpc: "2.0",
        id: 3,
        method: "resources/list",
      };

      // When posted to /mcp
      const res = await postMcp(rpcRequest);
      const body = (await res.json()) as {
        id: number;
        error: { code: number; message: string };
      };

      // Then it returns JSON-RPC error -32601
      expect(res.status).toBe(200);
      expect(body.id).toBe(3);
      expect(body.error.code).toBe(-32601);
    });
  });

  describe("tools/list contract", () => {
    test("lists exactly the 3 strictly non-secret companion tools", async () => {
      // Given a tools/list JSON-RPC request
      const rpcRequest = {
        jsonrpc: "2.0",
        id: 10,
        method: "tools/list",
      };

      // When posted to /mcp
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

      // Then it advertises the 3 non-secret tools with valid object schemas
      expect(res.status).toBe(200);
      const toolNames = body.result.tools.map((tool) => tool.name);
      expect(toolNames).toEqual([
        "bitwarden_pairing_guide",
        "bitwarden_connection_status",
        "bitwarden_scrub_text",
      ]);

      for (const tool of body.result.tools) {
        expect(tool.description.length).toBeGreaterThan(10);
        expect(tool.inputSchema.type).toBe("object");
        expect(typeof tool.inputSchema.properties).toBe("object");
      }
    });
  });

  describe("tools/call deterministic execution", () => {
    test("executes bitwarden_pairing_guide with default cli and desktop guidance", async () => {
      // Given tools/call requests for default cli and explicit desktop pairing guides
      const defaultRes = await postMcp({
        jsonrpc: "2.0",
        id: 19,
        method: "tools/call",
        params: {
          name: "bitwarden_pairing_guide",
        },
      });
      const desktopRes = await postMcp({
        jsonrpc: "2.0",
        id: 20,
        method: "tools/call",
        params: {
          name: "bitwarden_pairing_guide",
          arguments: { clientType: "desktop" },
        },
      });

      // When the tool responses are parsed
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
      };
      const desktopParsed = JSON.parse(desktopBody.result.content[0]?.text ?? "{}") as {
        clientType: string;
        steps: string[];
        securityReminder: string;
      };

      // Then both return step-by-step non-secret pairing guidance mentioning aac listen and Bitwarden
      expect(defaultRes.status).toBe(200);
      expect(defaultParsed.clientType).toBe("cli");
      expect(defaultParsed.steps.join(" ")).toContain("aac listen");
      expect(defaultParsed.securityReminder).toContain("never paste");

      expect(desktopRes.status).toBe(200);
      expect(desktopParsed.clientType).toBe("desktop");
      expect(desktopParsed.steps.length).toBeGreaterThanOrEqual(4);
      expect(desktopParsed.steps.join(" ")).toContain("aac listen");
      expect(desktopParsed.steps.join(" ")).toContain("Bitwarden");
      expect(desktopParsed.securityReminder).toContain("never paste");
    });

    test("executes bitwarden_connection_status across all supported non-secret states", async () => {
      // Given each supported non-secret connection state
      const states = ["unpaired", "paired", "locked", "offline", "noise_desync"] as const;

      for (const state of states) {
        // When bitwarden_connection_status is called for that state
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

        // Then it reports Track 2 boundaries and actionable non-secret next steps
        expect(res.status).toBe(200);
        expect(parsed.track).toBe("track2_public_mcp_companion");
        expect(parsed.secretHandling).toBe("none");
        expect(parsed.nativeAutofillAvailable).toBe(false);
        expect(parsed.requiresTrack1NativeProvider).toBe(true);
        expect(parsed.connectionState).toBe(state);
        expect(parsed.summary.length).toBeGreaterThan(10);
        expect(parsed.safeNextActions.length).toBeGreaterThan(0);
      }
    });

    test("executes bitwarden_scrub_text and redacts psk_token, bw_session, and active rendezvous_code", async () => {
      // Given diagnostic text containing a PSK token, BW_SESSION key, and rendezvous code
      const dirtyLog = `pair=${SAMPLE_PSK_TOKEN} session=${SAMPLE_BW_SESSION} code=${SAMPLE_RENDEZVOUS_CODE}`;

      // When bitwarden_scrub_text is called with connectCardActive enabled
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

      // Then all leaked tokens are redacted and never echoed back
      expect(res.status).toBe(200);
      expect(parsed.matched).toBe(true);
      expect(parsed.safeToShare).toBe(false);
      expect(parsed.matchedKinds).toEqual(["psk_token", "rendezvous_code", "bw_session"]);
      expect(parsed.redacted).toContain("[REDACTED_PSK_TOKEN]");
      expect(parsed.redacted).toContain("[REDACTED_RENDEZVOUS_CODE]");
      expect(parsed.redacted).toContain("[REDACTED_BW_SESSION]");
      expect(rawResponse).not.toContain(SAMPLE_PSK_TOKEN);
      expect(rawResponse).not.toContain(SAMPLE_BW_SESSION);
      expect(rawResponse).not.toContain(SAMPLE_RENDEZVOUS_CODE);
    });

    test("executes bitwarden_scrub_text on clean text without false positives", async () => {
      // Given clean diagnostic text with no secret tokens
      const cleanLog = "Bitwarden Agent Access daemon listening on loopback.";

      // When bitwarden_scrub_text is called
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

      // Then it confirms the text is safe to share
      expect(res.status).toBe(200);
      expect(parsed.matched).toBe(false);
      expect(parsed.safeToShare).toBe(true);
      expect(parsed.matchedKinds).toEqual([]);
      expect(parsed.redacted).toBe(cleanLog);
    });

    test("returns -32602 Invalid params for invalid tool calls and argument types", async () => {
      // Given malformed tools/call requests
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

      // When each invalid request is posted to /mcp
      for (const req of invalidCalls) {
        const res = await postMcp(req);
        const body = (await res.json()) as { error: { code: number } };

        // Then each is rejected with JSON-RPC error -32602
        expect(res.status).toBe(200);
        expect(body.error.code).toBe(-32602);
      }
    });
  });

  describe("SEC-5 / T-SEC-03 leaked-token protection", () => {
    test("rejects leaked psk_token in tool arguments and never echoes it back", async () => {
      // Given a tools/call request smuggling a Bitwarden PSK pairing token in nested arguments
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

      // When posted to /mcp
      const res = await postMcp(rpcRequest);
      const rawBody = await res.text();
      const body = JSON.parse(rawBody) as {
        error: { code: number; message: string; data: { code: string; matchedKinds: string[] } };
      };

      // Then the request is rejected with a safe redacted error and zero raw token echo
      expect(res.status).toBe(200);
      expect(body.error.code).toBe(-32602);
      expect(body.error.data.code).toBe("LEAKED_TOKEN_REJECTED");
      expect(body.error.data.matchedKinds).toEqual(["psk_token"]);
      expect(rawBody).not.toContain(SAMPLE_PSK_TOKEN);
    });

    test("rejects leaked bw_session in tool arguments and never echoes it back", async () => {
      // Given a tools/call request containing a raw BW_SESSION key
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

      // When posted to /mcp
      const res = await postMcp(rpcRequest);
      const rawBody = await res.text();
      const body = JSON.parse(rawBody) as {
        error: { code: number; data: { code: string; matchedKinds: string[] } };
      };

      // Then it rejects with LEAKED_TOKEN_REJECTED and never echoes the session key
      expect(res.status).toBe(200);
      expect(body.error.code).toBe(-32602);
      expect(body.error.data.code).toBe("LEAKED_TOKEN_REJECTED");
      expect(body.error.data.matchedKinds).toEqual(["bw_session"]);
      expect(rawBody).not.toContain(SAMPLE_BW_SESSION);
    });

    test("rejects active rendezvous_code when connectCardActive is true and never echoes it", async () => {
      // Given a tools/call request with an active Connect Card rendezvous code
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

      // When posted to /mcp
      const res = await postMcp(rpcRequest);
      const rawBody = await res.text();
      const body = JSON.parse(rawBody) as {
        error: { code: number; data: { code: string; matchedKinds: string[] } };
      };

      // Then it rejects with LEAKED_TOKEN_REJECTED and never echoes the rendezvous code
      expect(res.status).toBe(200);
      expect(body.error.code).toBe(-32602);
      expect(body.error.data.code).toBe("LEAKED_TOKEN_REJECTED");
      expect(body.error.data.matchedKinds).toEqual(["rendezvous_code"]);
      expect(rawBody).not.toContain(SAMPLE_RENDEZVOUS_CODE);
    });

    test("redacts leaked tokens even if smuggled inside an unknown method name", async () => {
      // Given a JSON-RPC request whose method name contains a leaked PSK token
      const rpcRequest = {
        jsonrpc: "2.0",
        id: 43,
        method: `unknown/${SAMPLE_PSK_TOKEN}`,
      };

      // When posted to /mcp
      const res = await postMcp(rpcRequest);
      const rawBody = await res.text();
      const body = JSON.parse(rawBody) as { error: { code: number; message: string } };

      // Then the error response never echoes the raw token
      expect(res.status).toBe(200);
      expect(body.error.code).toBe(-32601);
      expect(rawBody).not.toContain(SAMPLE_PSK_TOKEN);
    });
  });
});
