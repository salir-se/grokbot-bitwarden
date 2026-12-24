import { describe, expect, test } from "bun:test";

import { redactLeakedTokens } from "@salir/gbb-common";

import mcpWorker, {
  AUTHENTICATED_MCP_TOOLS,
  executeAuthenticatedToolCall,
  executeToolCall,
  MCP_INITIALIZE_INSTRUCTIONS,
  MCP_PROTOCOL_VERSION,
  MCP_TOOLS,
  type McpPluginEnv,
  PUBLIC_MCP_TOOLS,
  SUPPORTED_MCP_PROTOCOL_VERSIONS,
} from "../src/index.ts";

const MCP_ENDPOINT = "https://mcp.example.com/mcp";

async function postJsonRpc(
  body: unknown,
  env?: McpPluginEnv,
  headers: Record<string, string> = {},
) {
  return mcpWorker.fetch(
    new Request(MCP_ENDPOINT, {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify(body),
    }),
    env,
  );
}

describe("MCP tool schema, annotations, protocol negotiation & error contracts", () => {
  test("all 10 tools declare title, annotations, additionalProperties: false, maxLength, and canonical vocabulary", () => {
    // Given: the full public and authenticated MCP tool catalog
    expect(PUBLIC_MCP_TOOLS).toHaveLength(7);
    expect(AUTHENTICATED_MCP_TOOLS).toHaveLength(3);
    expect(MCP_TOOLS).toHaveLength(10);

    const manualTools = new Set([
      "bitwarden_cancel_metadata_wait",
      "bitwarden_pairing_confirm",
      "bitwarden_request_login",
    ]);
    const oneShotTools = new Set(["bitwarden_pairing_confirm", "bitwarden_request_login"]);
    for (const tool of MCP_TOOLS) {
      // When: inspecting each tool's metadata and JSON schema
      // Then: it declares title, description, annotations, and strict object schema bounds
      expect(tool.title.length).toBeGreaterThan(3);
      expect(tool.description.length).toBeGreaterThan(20);
      expect(tool.description).not.toContain("BitWarden");
      expect(tool.description).not.toContain("Cursor AI");
      expect(tool.inputSchema.type).toBe("object");
      expect(tool.inputSchema.additionalProperties).toBe(false);

      expect(typeof tool.annotations.destructiveHint).toBe("boolean");
      expect(tool.annotations.destructiveHint).toBe(false);
      expect(tool.annotations.idempotentHint).toBe(!oneShotTools.has(tool.name));
      expect(tool.annotations.openWorldHint).toBe(false);
      expect(tool.annotations.readOnlyHint).toBe(!manualTools.has(tool.name));

      for (const [, prop] of Object.entries(tool.inputSchema.properties)) {
        if (prop.type === "string") {
          expect(typeof prop.maxLength).toBe("number");
          expect(prop.maxLength).toBeGreaterThan(0);
        }
      }
    }

    // And: tool definitions and initialize instructions never trigger SEC-5 false positives
    expect(redactLeakedTokens(JSON.stringify(MCP_TOOLS), { connectCardActive: true }).matched).toBe(
      false,
    );
    expect(
      redactLeakedTokens(MCP_INITIALIZE_INSTRUCTIONS, { connectCardActive: true }).matched,
    ).toBe(false);
  });

  test("initialize negotiates supported protocol versions, falls back to 2025-03-26, rejects non-strings with -32602, and includes instructions", async () => {
    // Given: each supported MCP protocol version and an unsupported version string
    for (const version of SUPPORTED_MCP_PROTOCOL_VERSIONS) {
      // When: client sends initialize with that supported version
      const res = await postJsonRpc({
        jsonrpc: "2.0",
        id: `init-${version}`,
        method: "initialize",
        params: { protocolVersion: version },
      });
      const body = (await res.json()) as {
        result: {
          protocolVersion: string;
          instructions: string;
          capabilities: { tools: Record<string, never> };
        };
      };

      // Then: server negotiates the matching version and includes non-secret instructions
      expect(res.status).toBe(200);
      expect(body.result.protocolVersion).toBe(version);
      expect(body.result.capabilities).toEqual({ tools: {} });
      expect(body.result.instructions).toBe(MCP_INITIALIZE_INSTRUCTIONS);
      expect(body.result.instructions).toContain("Never fetch, open or preview pageUrl");
      expect(body.result.instructions).toContain("form submission does not confirm sign-in");
    }

    // When: client omits protocolVersion or supplies an unsupported string
    for (const params of [undefined, {}, { protocolVersion: "2099-01-01" }]) {
      const res = await postJsonRpc({
        jsonrpc: "2.0",
        id: "init-fallback",
        method: "initialize",
        ...(params !== undefined ? { params } : {}),
      });
      const body = (await res.json()) as { result: { protocolVersion: string } };

      // Then: server falls back to default 2025-03-26
      expect(body.result.protocolVersion).toBe(MCP_PROTOCOL_VERSION);
    }

    // When: client supplies a non-string protocolVersion
    for (const badVersion of [123, true, null, ["2025-03-26"], {}]) {
      const res = await postJsonRpc({
        jsonrpc: "2.0",
        id: "init-bad",
        method: "initialize",
        params: { protocolVersion: badVersion },
      });
      const body = (await res.json()) as { error: { code: number } };

      // Then: server rejects it with JSON-RPC -32602
      expect(res.status).toBe(200);
      expect(body.error.code).toBe(-32602);
    }
  });

  test("enforces additionalProperties: false, maxLength, and pattern at runtime via model-fixable isError: true structuredContent", async () => {
    // Given: an authenticated caller invoking public and owned tools with schema violations
    const now = Math.floor(Date.now() / 1_000);
    const env: McpPluginEnv = {
      MCP_OAUTH_ISSUER: "https://auth.example.com",
      MCP_RESOURCE_ORIGIN: "https://mcp.example.com",
      tokenVerifier: {
        async verify() {
          return {
            ok: true,
            context: {
              authenticated: true,
              userId: "owner-1",
              scopes: new Set(["companion:status:read", "companion:wait:cancel"]),
              issuedAt: now - 10,
              expiresAt: now + 300,
              trustedContext: {
                conversationId: "conv-1",
                agentId: "agent-1",
                browserId: "browser-1",
              },
            },
          };
        },
      },
    };

    // When: unknown extra properties are passed to a public tool
    const extraPropRes = await postJsonRpc({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: {
        name: "bitwarden_pairing_guide",
        arguments: { unexpectedField: "disallowed" },
      },
    });
    const extraPropBody = (await extraPropRes.json()) as {
      result: {
        isError: boolean;
        content: Array<{ text: string }>;
        structuredContent: {
          ok: false;
          error: { code: string; isSafeToRetry: boolean; nextAction: string };
        };
      };
    };

    // Then: HTTP 200 result with isError: true and structuredContent error envelope is returned
    expect(extraPropRes.status).toBe(200);
    expect(extraPropBody.result.isError).toBe(true);
    expect(extraPropBody.result.structuredContent.ok).toBe(false);
    expect(extraPropBody.result.structuredContent.error.code).toBe("INVALID_ARGUMENT");
    expect(extraPropBody.result.structuredContent.error.isSafeToRetry).toBe(false);

    // When: an overlong string exceeds maxLength on bitwarden_scrub_text
    const overlongOutcome = executeToolCall("bitwarden_scrub_text", {
      text: "a".repeat(32_769),
    });
    expect(overlongOutcome.ok).toBe(true);
    if (overlongOutcome.ok) {
      expect(overlongOutcome.result.isError).toBe(true);
      expect(overlongOutcome.result.structuredContent?.ok).toBe(false);
    }

    // When: an invalid pattern or missing required field is passed to owned tools
    const badPatternOutcome = await executeAuthenticatedToolCall(
      "bitwarden_owned_connection_status",
      { connectionId: "not-a-bwc-ulid" },
      {
        authContext: {
          authenticated: true,
          userId: "owner-1",
          scopes: new Set(["companion:status:read"]),
          issuedAt: now - 10,
          expiresAt: now + 300,
        },
        env,
      },
    );
    expect(badPatternOutcome.ok).toBe(true);
    if (badPatternOutcome.ok) {
      expect(badPatternOutcome.result.isError).toBe(true);
      expect(
        (badPatternOutcome.result.structuredContent as { error: { code: string } }).error.code,
      ).toBe("INVALID_ARGUMENT");
    }

    const missingReqRes = await postJsonRpc(
      {
        jsonrpc: "2.0",
        id: 2,
        method: "tools/call",
        params: {
          name: "bitwarden_cancel_metadata_wait",
          arguments: {},
        },
      },
      env,
      { authorization: "Bearer valid" },
    );
    const missingReqBody = (await missingReqRes.json()) as {
      result: { isError: boolean; structuredContent: { error: { code: string } } };
    };
    expect(missingReqBody.result.isError).toBe(true);
    expect(missingReqBody.result.structuredContent.error.code).toBe("INVALID_ARGUMENT");

    // When: initialize receives non-object params, or owned/forbidden tools receive leaked PSK tokens
    const nonObjInitRes = await postJsonRpc({
      jsonrpc: "2.0",
      id: 3,
      method: "initialize",
      params: "not-an-object",
    });
    expect(((await nonObjInitRes.json()) as { error: { code: number } }).error.code).toBe(-32602);

    const leakedPsk = `${"a".repeat(64)}_${"b".repeat(64)}`;
    const leakedOwnedRes = await postJsonRpc(
      {
        jsonrpc: "2.0",
        id: 4,
        method: "tools/call",
        params: {
          name: "bitwarden_owned_connection_status",
          arguments: { leaked: leakedPsk },
        },
      },
      env,
      { authorization: "Bearer valid" },
    );
    const leakedOwnedRaw = await leakedOwnedRes.text();
    expect(leakedOwnedRaw).not.toContain(leakedPsk);
    expect(JSON.parse(leakedOwnedRaw).error.data.code).toBe("LEAKED_TOKEN_REJECTED");

    const leakedNativeRes = await postJsonRpc({
      jsonrpc: "2.0",
      id: 5,
      method: "tools/call",
      params: {
        name: "RequestBitwardenLogins",
        arguments: { leaked: leakedPsk },
      },
    });
    const leakedNativeRaw = await leakedNativeRes.text();
    expect(leakedNativeRaw).not.toContain(leakedPsk);
    expect(JSON.parse(leakedNativeRaw).error.data.code).toBe("LEAKED_TOKEN_REJECTED");
  });

  test("success responses include both content[0].text JSON and structuredContent", () => {
    // Given: a valid public tool call
    const outcome = executeToolCall("bitwarden_connection_status", {});

    // When: inspecting the returned call result
    expect(outcome.ok).toBe(true);
    if (outcome.ok) {
      // Then: structuredContent matches the parsed JSON in content[0].text
      const parsed = JSON.parse(outcome.result.content[0]!.text) as Record<string, unknown>;
      expect(outcome.result.structuredContent).toEqual(parsed);
      expect(outcome.result.isError).toBeUndefined();
    }
  });
});
