import { MCP_URL } from "./content.ts";

const MCP_PATH = new URL(MCP_URL).pathname;

export interface InstallBindings {
  MCP: { fetch(request: Request): Promise<Response> };
  ASSETS: { fetch(request: Request): Promise<Response> };
}

export default {
  async fetch(request: Request, env: InstallBindings): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === MCP_PATH || url.pathname.startsWith("/pair/")) {
      return env.MCP.fetch(request);
    }

    return env.ASSETS.fetch(request);
  },
};
