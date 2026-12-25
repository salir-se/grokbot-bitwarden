import { MCP_URL } from "./content.ts";
import { crawlPaths } from "./discovery.ts";

const MCP_PATH = new URL(MCP_URL).pathname;

/**
 * Paths the companion Worker serves on this host, next to the connector itself: the secret
 * access pages and the narrow vault relay (ADR-034). The access page calls both same-origin.
 * `wrangler.toml` must send every one of them to this Worker before the static file handler.
 */
const COMPANION_PREFIXES = ["/pair/", "/vault/identity/", "/vault/api/", "/admin/"];

/** Exact companion paths: the bare access-page root, admin, health and OAuth discovery. */
const COMPANION_PATHS = new Set([
  MCP_PATH,
  "/pair",
  "/admin",
  "/health",
  "/.well-known/oauth-protected-resource",
]);

/**
 * Headers added to every static response. The install page shares its origin with the secret
 * access pages and the vault relay, so it must not be framed, sniffed or leak its URL, and it
 * may load only its own script, fonts and images. The inline `<style>` block and the
 * JSON-LD data block are the only inline content; data blocks are not executed.
 */
export const STATIC_SECURITY_HEADERS: Readonly<Record<string, string>> = {
  "content-security-policy":
    "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; manifest-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  "referrer-policy": "no-referrer",
  "x-content-type-options": "nosniff",
  "x-frame-options": "DENY",
};

export interface InstallBindings {
  CRAWLS?: { writeDataPoint(point: { blobs: string[]; doubles: number[] }): void };
  MCP: { fetch(request: Request): Promise<Response> };
  ASSETS: { fetch(request: Request): Promise<Response> };
}

export function isCompanionPath(pathname: string): boolean {
  return (
    COMPANION_PATHS.has(pathname) ||
    COMPANION_PREFIXES.some((prefix) => pathname.startsWith(prefix))
  );
}

function withSecurityHeaders(response: Response, pathname: string): Response {
  const secured = new Response(response.body, response);
  for (const [name, value] of Object.entries(STATIC_SECURITY_HEADERS))
    secured.headers.set(name, value);
  // Only the install page has a user-initiated player. Keep all other routes frame-free.
  if (pathname === "/" || pathname === "/index.html") {
    secured.headers.set(
      "content-security-policy",
      STATIC_SECURITY_HEADERS["content-security-policy"] +
        "; frame-src https://www.youtube-nocookie.com/embed/",
    );
  }
  return secured;
}

const crawlers = [
  ["google", /Googlebot|GoogleOther|Google-InspectionTool/i],
  ["bing", /bingbot/i],
  ["openai", /OAI-SearchBot|GPTBot/i],
  ["anthropic", /ClaudeBot|Claude-SearchBot/i],
  ["perplexity", /PerplexityBot/i],
] as const;

function countCrawl(request: Request, env: InstallBindings, path: string, status: number) {
  if (!env.CRAWLS || request.method !== "GET" || !crawlPaths.has(path)) return;
  const agent = request.headers.get("user-agent") ?? "";
  if (agent.includes("GBB-Discovery-Check")) return;
  const family = crawlers.find(([, pattern]) => pattern.test(agent))?.[0];
  if (!family) return;
  const { cf } = request as Request & { cf?: { botManagement?: { verifiedBot?: boolean } } };
  try {
    env.CRAWLS.writeDataPoint({
      blobs: [family, cf?.botManagement?.verifiedBot === true ? "verified" : "claimed", path],
      doubles: [status],
    });
  } catch {
    // Analytics availability must never affect public pages.
  }
}

export default {
  async fetch(request: Request, env: InstallBindings): Promise<Response> {
    const url = new URL(request.url);

    if (isCompanionPath(url.pathname)) {
      return env.MCP.fetch(request);
    }

    const response = withSecurityHeaders(await env.ASSETS.fetch(request), url.pathname);
    if (
      response.status >= 400 ||
      url.pathname === "/404.html" ||
      url.pathname.startsWith("/downloads/")
    )
      response.headers.set("X-Robots-Tag", "noindex");
    countCrawl(request, env, url.pathname, response.status);
    return response;
  },
};
