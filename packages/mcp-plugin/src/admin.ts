import { createHash, timingSafeEqual } from "node:crypto";

import { parseBearerAuthorizationHeader } from "./auth.ts";
import type { McpPluginEnv } from "./metadata-port.ts";
import {
  notificationBody,
  PAIRING_INTERNAL_HEADER,
  PAIRING_NAMESPACE_NAME,
  PAIRING_ORIGIN,
} from "./pairing-room.ts";
import { SECURITY_RESPONSE_HEADERS } from "./protocol.ts";
import { resolvePublicOrigin } from "./public-origin.ts";

const TOKEN = /^[A-Za-z0-9_-]{32,256}$/;

function reply(status: number, error: string, headers: Record<string, string> = {}): Response {
  return Response.json(
    { error },
    { status, headers: { ...SECURITY_RESPONSE_HEADERS, ...headers } },
  );
}

/** An operator token permits diagnostics only; it never creates browser consent or vault access. */
export async function fetchAdmin(request: Request, env?: McpPluginEnv): Promise<Response> {
  const expected = env?.MCP_ADMIN_TOKEN;
  if (!expected || !TOKEN.test(expected)) return reply(503, "ADMIN_UNAVAILABLE");
  const header = request.headers.get("authorization") ?? "";
  const auth = header.length <= 300 ? parseBearerAuthorizationHeader(request) : null;
  if (
    !auth?.present ||
    !auth.ok ||
    !TOKEN.test(auth.token) ||
    !timingSafeEqual(
      createHash("sha256").update(expected).digest(),
      createHash("sha256").update(auth.token).digest(),
    )
  )
    return reply(401, "ADMIN_UNAUTHORIZED", { "www-authenticate": "Bearer" });

  const url = new URL(request.url);
  if (url.search) return reply(400, "ADMIN_INVALID_REQUEST");
  if (url.pathname !== "/admin/notifications/test") return reply(404, "ADMIN_NOT_FOUND");
  if (request.method !== "POST") return reply(405, "ADMIN_METHOD_NOT_ALLOWED", { allow: "POST" });
  const body = await notificationBody(request, 1024);
  if (
    !body ||
    typeof body !== "object" ||
    Array.isArray(body) ||
    Object.keys(body).length !== 1 ||
    !("pageUrl" in body) ||
    typeof body.pageUrl !== "string"
  )
    return reply(400, "ADMIN_INVALID_REQUEST");
  const origin = resolvePublicOrigin(env, request.url);
  if (origin === null) return reply(503, "ADMIN_UNAVAILABLE");
  const prefix = origin + "/pair/";
  const sessionId = body.pageUrl.slice(prefix.length);
  if (!body.pageUrl.startsWith(prefix) || !/^s\.[A-Za-z0-9_-]{16,128}$/.test(sessionId))
    return reply(400, "ADMIN_INVALID_REQUEST");
  const sessions = env?.PAIRING_SESSIONS;
  if (!sessions) return reply(503, "ADMIN_UNAVAILABLE");

  // Construct a clean internal request: external credentials, cookies and privilege headers stop here.
  // The fixed base never leaves the Worker; the room resolves the session by id alone.
  const response = await sessions.get(sessions.idFromName(PAIRING_NAMESPACE_NAME) as never).fetch(
    new Request(PAIRING_ORIGIN + "/pair/internal/test-notification", {
      method: "POST",
      headers: { [PAIRING_INTERNAL_HEADER]: "yes", "content-type": "application/json" },
      body: JSON.stringify({ sessionId }),
    }),
  );
  const headers = new Headers(response.headers);
  for (const [name, value] of Object.entries(SECURITY_RESPONSE_HEADERS)) headers.set(name, value);
  return new Response(response.body, { status: response.status, headers });
}
