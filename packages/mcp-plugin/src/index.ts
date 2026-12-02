/**
 * @salir/gbb-mcp-plugin
 * Track 2 Public Streamable HTTP MCP Companion hosted on Cloudflare Workers (ADR-013).
 * Strictly non-secret scope: guides pairing, checks status, scrubs diagnostic text,
 * and never handles plaintext passwords, TOTP seeds, or BW_SESSION keys.
 */

import { handleMcpPostRequest } from "./protocol.ts";
import { MCP_PLUGIN_TRACK } from "./tools.ts";

export {
  handleMcpPostRequest,
  isValidJsonRpcId,
  JSON_RPC_INVALID_PARAMS,
  JSON_RPC_INVALID_REQUEST,
  JSON_RPC_METHOD_NOT_FOUND,
  JSON_RPC_PARSE_ERROR,
  MCP_PROTOCOL_VERSION,
  MCP_SERVER_NAME,
  MCP_SERVER_VERSION,
} from "./protocol.ts";
export type { JsonRpcId } from "./protocol.ts";
export {
  executeToolCall,
  MAX_SCAN_NODES,
  MCP_PLUGIN_TRACK,
  MCP_TOOLS,
  scanArgumentsForLeakedTokens,
} from "./tools.ts";
export type {
  ConnectionStatusState,
  LeakedTokenKind,
  McpToolCallResult,
  McpToolDefinition,
  McpToolTextContent,
  PairingClientType,
  ToolExecutionOutcome,
} from "./tools.ts";

export interface McpHealthResponse {
  readonly ok: true;
  readonly service: "mcp-plugin";
  readonly track: typeof MCP_PLUGIN_TRACK;
  readonly secretHandling: "none";
}

export function buildMcpHealthResponse(): McpHealthResponse {
  return {
    ok: true,
    service: "mcp-plugin",
    track: MCP_PLUGIN_TRACK,
    secretHandling: "none",
  };
}

export default {
  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === "/health") {
      return Response.json(buildMcpHealthResponse());
    }

    if (url.pathname === "/mcp") {
      if (request.method !== "POST") {
        return Response.json(
          {
            ok: false,
            error: {
              code: "METHOD_NOT_ALLOWED",
              message: "Streamable HTTP MCP endpoint requires POST /mcp.",
            },
          },
          {
            status: 405,
            headers: { allow: "POST" },
          },
        );
      }

      return handleMcpPostRequest(request);
    }

    return Response.json(
      { ok: false, error: { code: "NOT_FOUND", message: "Route not found" } },
      { status: 404 },
    );
  },
};
