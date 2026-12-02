/**
 * @grokbot-bitwarden/mcp-plugin
 * Track 2 Public Streamable HTTP MCP Companion hosted on Cloudflare Workers (ADR-013).
 * Strictly non-secret scope: guides pairing, checks status, and never handles plaintext passwords.
 */

export const MCP_PLUGIN_TRACK = "track2_public_mcp_companion" as const;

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
    return Response.json(
      { ok: false, error: { code: "NOT_FOUND", message: "MCP route not implemented yet" } },
      { status: 404 },
    );
  },
};
