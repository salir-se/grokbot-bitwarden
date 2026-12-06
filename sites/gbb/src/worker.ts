import { MCP_URL } from "./content.ts";

const MCP_PATH = new URL(MCP_URL).pathname;

/**
 * Paths the companion Worker serves on this host, next to the connector itself: the secret
 * access pages and the narrow vault relay (ADR-034). The access page calls both same-origin.
 * `wrangler.toml` must send every one of them to this Worker before the static file handler.
 */
const COMPANION_PREFIXES = ["/pair/", "/vault/identity/", "/vault/api/", "/admin/"];

export interface InstallBindings {
  MCP: { fetch(request: Request): Promise<Response> };
  ASSETS: { fetch(request: Request): Promise<Response> };
}

export default {
  async fetch(request: Request, env: InstallBindings): Promise<Response> {
    const url = new URL(request.url);

    if (
      url.pathname === MCP_PATH ||
      url.pathname === "/admin" ||
      COMPANION_PREFIXES.some((prefix) => url.pathname.startsWith(prefix))
    ) {
      return env.MCP.fetch(request);
    }

    return env.ASSETS.fetch(request);
  },
};
