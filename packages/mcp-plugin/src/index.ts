import type { HostedDeliveryPort } from "@salir/gbb-common";

import { fetchAdmin } from "./admin.ts";
/**
 * @salir/gbb-mcp-plugin
 * Track 2 Public Streamable HTTP MCP Companion hosted on Cloudflare Workers (ADR-013, ADR-028).
 * Strictly non-secret scope: guides pairing, checks status, scrubs diagnostic text,
 * serves authenticated owner-scoped metadata projections, and never handles plaintext passwords,
 * TOTP seeds, or BW_SESSION keys.
 */
import { authenticateMcpRequest, buildProtectedResourceMetadata } from "./auth.ts";
import type { McpPluginEnv } from "./metadata-port.ts";
import {
  INTERNAL_BROWSER_ADMITTED,
  LOGIN_REQUEST_STATES,
  type LoginRequestPortError,
  type LoginRequestView,
  PAIRING_CLIENT_HEADER,
  PAIRING_INTERNAL_HEADER,
  PAIRING_NAMESPACE_NAME,
  PAIRING_ORIGIN,
  PAIRING_SESSION_STATES,
  type PairingAttemptView,
  type PairingSessionPort,
  type PairingSessionState,
} from "./pairing-room.ts";
import { BROWSER_COOKIE_PREFIX, OPAQUE_TOKEN_RE } from "./pairing-state.ts";
import {
  buildAuthErrorResponse,
  handleMcpPostRequest,
  JSON_RPC_INTERNAL_ERROR,
  SECURITY_RESPONSE_HEADERS,
} from "./protocol.ts";
import { resolvePublicOrigin } from "./public-origin.ts";
import { MCP_PLUGIN_TRACK } from "./tools.ts";
import { createVaultRelay, VAULT_RELAY_CLIENT_HEADER } from "./vault-relay.ts";

export {
  authenticateMcpRequest,
  buildProtectedResourceMetadata,
  buildWwwAuthenticateHeader,
  isValidTrustedNativeContext,
  MCP_COMPANION_SCOPES,
  normalizeConfiguredIssuer,
  normalizeConfiguredResourceOrigin,
  parseBearerAuthorizationHeader,
  recheckAuthContext,
  verifyJwtAccessToken,
} from "./auth.ts";
export type {
  AuthContext,
  AuthIngressResult,
  McpCompanionScope,
  ProtectedResourceMetadata,
  TokenVerifier,
  TokenVerifierResult,
} from "./auth.ts";
export {
  canonicalJsonStringify,
  computeIdempotencyFingerprint,
  createServiceBindingMetadataPort,
  DurableObjectIdempotencyStore,
  InMemoryIdempotencyStore,
  resolveIdempotencyStore,
  resolveMetadataPort,
  sanitizeCancelMetadataWait,
  sanitizeMetadataDiagnostics,
  sanitizeOwnedConnectionStatus,
  unavailableMetadataPortError,
} from "./metadata-port.ts";
export type {
  CancelMetadataWaitCommand,
  CancelMetadataWaitResult,
  IdempotencyRecord,
  IdempotencyStore,
  McpIdempotencyNamespace,
  McpIdempotencyStub,
  McpPluginEnv,
  MetadataApprovalState,
  MetadataDeliveryState,
  MetadataDiagnosticsQuery,
  MetadataDiagnosticsResult,
  MetadataErrorCode,
  MetadataErrorNextAction,
  MetadataFreshness,
  MetadataPort,
  MetadataPortError,
  MetadataPortResult,
  MetadataSubmissionState,
  OwnedConnectionState,
  OwnedConnectionStatus,
  OwnedConnectionStatusQuery,
  TrustedNativeContext,
} from "./metadata-port.ts";
export {
  CONFIRMATION_TTL_MS,
  LOGIN_REQUEST_STATES,
  MAX_CONFIRMATION_ATTEMPTS,
  MAX_LOGIN_REQUESTS_PER_HOUR,
  MAX_PENDING_LOGIN_REQUESTS,
  PAIRING_CLIENT_HEADER,
  PAIRING_INTERNAL_HEADER,
  PAIRING_SESSION_STATES,
  REQUEST_TTL_MS,
} from "./pairing-room.ts";
export type {
  LoginRequestPortError,
  LoginRequestState,
  LoginRequestView,
  PairingAttemptView,
  PairingSessionPort,
  PairingSessionState,
} from "./pairing-room.ts";
export {
  buildAuthErrorResponse,
  handleMcpPostRequest,
  isValidJsonRpcId,
  JSON_RPC_INTERNAL_ERROR,
  JSON_RPC_INVALID_PARAMS,
  JSON_RPC_INVALID_REQUEST,
  JSON_RPC_METHOD_NOT_FOUND,
  JSON_RPC_PARSE_ERROR,
  MAX_MCP_REQUEST_BYTES,
  MCP_INITIALIZE_INSTRUCTIONS,
  MCP_PROTOCOL_VERSION,
  MCP_SERVER_NAME,
  MCP_SERVER_VERSION,
  SECURITY_RESPONSE_HEADERS,
  SUPPORTED_MCP_PROTOCOL_VERSIONS,
} from "./protocol.ts";
export type { HandleMcpOptions, JsonRpcId, SupportedMcpProtocolVersion } from "./protocol.ts";
export {
  AUTHENTICATED_MCP_TOOLS,
  buildToolErrorResult,
  executeAuthenticatedToolCall,
  executePairingToolCall,
  executeToolCall,
  getRequiredScopeForTool,
  isForbiddenNativeToolName,
  isOwnedToolName,
  MAX_SCAN_NODES,
  MCP_PLUGIN_TRACK,
  MCP_TOOLS,
  PUBLIC_MCP_TOOLS,
  scanArgumentsForLeakedTokens,
} from "./tools.ts";
export type {
  AuthenticatedToolOutcome,
  ConnectionStatusState,
  LeakedTokenKind,
  McpToolAnnotations,
  McpToolCallResult,
  McpToolDefinition,
  McpToolPropertySchema,
  McpToolTextContent,
  PairingClientType,
  ToolErrorCode,
  ToolExecutionOutcome,
} from "./tools.ts";

const ALLOWED_MCP_CLIENTS = new Set<string>(["grokbot", "cursor", "local-dev"]);

/** One relay per isolate: its best-effort rate-limit windows live in memory only. */
const vaultRelay = createVaultRelay();

async function isAdmittedVaultBrowser(
  request: Request,
  publicOrigin: string,
  env: McpPluginEnv,
): Promise<boolean> {
  const sessions = env.PAIRING_SESSIONS;
  if (!sessions) return false;
  const rawCookie = request.headers.get("cookie") ?? "";
  if (!rawCookie) return false;
  const candidates: Array<{ sessionId: string; token: string }> = [];
  for (const part of rawCookie.split(";")) {
    const trimmed = part.trim();
    if (!trimmed.startsWith(BROWSER_COOKIE_PREFIX)) continue;
    const eq = trimmed.indexOf("=");
    if (eq < 0) continue;
    const suffix = trimmed.slice(BROWSER_COOKIE_PREFIX.length, eq);
    const token = trimmed.slice(eq + 1);
    if (!OPAQUE_TOKEN_RE.test(suffix) || !OPAQUE_TOKEN_RE.test(token)) continue;
    candidates.push({ sessionId: `s.${suffix}`, token });
    if (candidates.length >= 8) break;
  }
  if (candidates.length === 0) return false;
  const stub = sessions.get(sessions.idFromName(PAIRING_NAMESPACE_NAME) as never);
  for (const candidate of candidates) {
    try {
      const response = await stub.fetch(
        new Request(`${publicOrigin}${INTERNAL_BROWSER_ADMITTED}`, {
          method: "POST",
          headers: {
            [PAIRING_INTERNAL_HEADER]: "1",
            "content-type": "application/json",
          },
          body: JSON.stringify(candidate),
        }),
      );
      if (!response.ok) continue;
      const body = (await response.json().catch(() => null)) as { admitted?: unknown } | null;
      if (body?.admitted === true) return true;
    } catch {
      return false;
    }
  }
  return false;
}

/** Forwards the fixed vault-relay allow-list (ADR-034) with a normalized caller address. */
async function fetchVaultRelay(request: Request, env?: McpPluginEnv): Promise<Response> {
  const url = new URL(request.url);
  const publicOrigin = env?.PAIRING_SESSIONS ? resolvePublicOrigin(env, request.url) : url.origin;
  if (env?.PAIRING_SESSIONS && publicOrigin === null) {
    return jsonWithSecurityHeaders(
      {
        ok: false,
        error: {
          code: "PAIRING_UNAVAILABLE",
          message: "Access pages are not available from this deployment.",
          isSafeToRetry: false,
        },
      },
      503,
    );
  }
  // Only the address Cloudflare reports may reach the relay limiter. A value the client put
  // in the internal header is replaced, so a forged one cannot spread its requests.
  const headers = new Headers(request.headers);
  headers.set(VAULT_RELAY_CLIENT_HEADER, request.headers.get("cf-connecting-ip")?.trim() ?? "");
  const effectiveOrigin = publicOrigin ?? url.origin;
  const forwarded = new Request(
    effectiveOrigin === url.origin
      ? request
      : new Request(`${effectiveOrigin}${url.pathname}${url.search}`, request),
    { headers },
  );
  return await vaultRelay.handle(
    forwarded,
    env?.PAIRING_SESSIONS
      ? { authorize: (req) => isAdmittedVaultBrowser(req, effectiveOrigin, env) }
      : undefined,
  );
}

/**
 * Serves the access pages, or refuses when the deployment has no pairing binding or its
 * configured public origin is invalid. The room builds links and checks origins from the URL
 * it receives, so the request reaches it on this deployment's public origin.
 */
export function fetchPairing(request: Request, env?: McpPluginEnv): Promise<Response> {
  const sessions = env?.PAIRING_SESSIONS;
  const origin = resolvePublicOrigin(env, request.url);
  if (!sessions || origin === null) {
    return Promise.resolve(
      jsonWithSecurityHeaders(
        {
          ok: false,
          error: {
            code: "PAIRING_UNAVAILABLE",
            message: "Access pages are not available from this deployment.",
            isSafeToRetry: false,
          },
        },
        503,
      ),
    );
  }
  // Only the address Cloudflare reports may reach the link limiter, and the internal header
  // never survives the hop: a client that set it must not be able to issue an internal
  // command to the room, because the room answers those only to the Worker itself.
  const headers = new Headers(request.headers);
  headers.set(PAIRING_CLIENT_HEADER, request.headers.get("cf-connecting-ip")?.trim() ?? "");
  headers.delete(PAIRING_INTERNAL_HEADER);
  const url = new URL(request.url);
  const forwarded = new Request(
    origin === url.origin ? request : new Request(`${origin}${url.pathname}${url.search}`, request),
    { headers },
  );
  return sessions.get(sessions.idFromName(PAIRING_NAMESPACE_NAME) as never).fetch(forwarded);
}

/**
 * The Worker's own way into the room's binding ceremony. Every call carries the internal
 * header over a request a public client can never construct, because `fetchPairing` strips
 * that header from anything that arrives from outside.
 */
const LOGIN_REQUEST_PORT_ERRORS: ReadonlyMap<string, LoginRequestPortError> = new Map([
  ["REQUEST_NOT_FOUND", "not_found"],
  ["SESSION_NOT_ACTIVE", "not_active"],
  ["LOGIN_REQUEST_LIMITED", "limited"],
  ["INVALID_WEBSITE", "invalid_website"],
  ["INVALID_REASON", "invalid_reason"],
]);

/** Only an exactly-shaped request view is trusted; anything else reads as not found. */
function isLoginRequestView(value: unknown): value is LoginRequestView {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  return (
    Object.keys(record).length === 4 &&
    typeof record.id === "string" &&
    typeof record.website === "string" &&
    typeof record.reason === "string" &&
    typeof record.state === "string" &&
    LOGIN_REQUEST_STATES.has(record.state)
  );
}

/** An unrecognized failure reads as not-found, so probing learns nothing. */
function requestError(payload: Record<string, unknown> | null): {
  readonly ok: false;
  readonly error: LoginRequestPortError;
  readonly state?: PairingSessionState;
} {
  const error = payload?.error;
  const code =
    error && typeof error === "object" && !Array.isArray(error)
      ? (error as Record<string, unknown>).code
      : undefined;
  if (typeof code !== "string" || !LOGIN_REQUEST_PORT_ERRORS.has(code)) {
    return { ok: false, error: "not_found" };
  }
  const state = (error as Record<string, unknown>).state;
  return {
    ok: false,
    error: LOGIN_REQUEST_PORT_ERRORS.get(code)!,
    ...(typeof state === "string" && PAIRING_SESSION_STATES.has(state)
      ? { state: state as PairingSessionState }
      : {}),
  };
}

function pairingSessionPort(env?: McpPluginEnv): PairingSessionPort | null {
  const sessions = env?.PAIRING_SESSIONS;
  if (!sessions) return null;
  const room = () => sessions.get(sessions.idFromName(PAIRING_NAMESPACE_NAME) as never);
  const command = async (path: string, body: unknown): Promise<Record<string, unknown> | null> => {
    // Internal commands never leave the Worker and name no public address, so they use the
    // fixed base; only the bootstrap below carries the deployment's public origin.
    const response = await room().fetch(
      new Request(`${PAIRING_ORIGIN}${path}`, {
        method: "POST",
        headers: { [PAIRING_INTERNAL_HEADER]: "1" },
        body: JSON.stringify(body),
      }),
    );
    if (!response.ok) return null;
    return (await response.json().catch(() => null)) as Record<string, unknown> | null;
  };
  const hosted: HostedDeliveryPort | undefined =
    env?.APP_ENV === "staging"
      ? {
          async events(connection, wait) {
            return command(
              "/pair/internal/hosted",
              wait
                ? { action: "wait_event", connection, ...wait }
                : { action: "pending_events", connection },
            );
          },
          async registerWebhook(connection, routineId) {
            const result = await command("/pair/internal/hosted", {
              action: "register_webhook",
              connection,
              routineId,
            });
            const state = result?.state;
            return {
              state:
                state === "registered" ||
                state === "removed" ||
                state === "setup_required" ||
                state === "verification_failed" ||
                state === "verifying" ||
                state === "source_required" ||
                state === "receiver_not_paired"
                  ? state
                  : "unavailable",
            };
          },
          async cleanup(connection, website, idempotencyKey) {
            const result = await command("/pair/internal/hosted", {
              action: "cleanup",
              connection,
              website,
              idempotencyKey,
            });
            return result as unknown as Awaited<
              ReturnType<NonNullable<HostedDeliveryPort["cleanup"]>>
            >;
          },
          async accounts(connection, website) {
            return (await command("/pair/internal/hosted", {
              action: "accounts",
              connection,
              website,
            })) as unknown as Awaited<ReturnType<NonNullable<HostedDeliveryPort["accounts"]>>>;
          },
          async pair(connection) {
            return (await command("/pair/internal/hosted", {
              action: "pair",
              connection,
            })) as unknown as Awaited<ReturnType<HostedDeliveryPort["pair"]>>;
          },
          async teach(connection, website, point) {
            return (await command("/pair/internal/hosted", {
              action: "teach",
              connection,
              website,
              point,
            })) as unknown as Awaited<ReturnType<NonNullable<HostedDeliveryPort["teach"]>>>;
          },
          async fields(connection, website) {
            return (await command("/pair/internal/hosted", {
              action: "fields",
              connection,
              website,
            })) as unknown as Awaited<ReturnType<HostedDeliveryPort["fields"]>>;
          },
          async fill(input) {
            return (await command("/pair/internal/hosted", {
              action: "fill",
              ...input,
            })) as unknown as Awaited<ReturnType<HostedDeliveryPort["fill"]>>;
          },
        }
      : undefined;
  return {
    ...(hosted ? { hosted } : {}),
    async confirm({ connection, code }) {
      const payload = await command("/pair/internal/confirm", { connection, code });
      return { bound: payload?.bound === true };
    },
    async status(connection) {
      const payload = await command("/pair/internal/status", { connection });
      const state = payload?.state;
      return {
        state:
          typeof state === "string" && PAIRING_SESSION_STATES.has(state)
            ? (state as PairingSessionState)
            : "unknown",
      };
    },
    async requestLogin({ connection, website, reason }) {
      const payload = await command("/pair/internal/request-login", {
        connection,
        website,
        ...(reason !== undefined ? { reason } : {}),
      });
      const request = payload?.request;
      if (isLoginRequestView(request)) return { ok: true, request };
      return requestError(payload);
    },
    async requestResult({ connection, requestId }) {
      const payload = await command("/pair/internal/request-result", { connection, requestId });
      const request = payload?.request;
      if (isLoginRequestView(request)) return { ok: true, request };
      return requestError(payload);
    },
  };
}

async function createPairingAttempt(
  request: Request,
  env?: McpPluginEnv,
): Promise<PairingAttemptView | null> {
  const address = request.headers.get("cf-connecting-ip")?.trim() ?? "";
  // The link is issued on the origin of the /mcp request itself, or the configured one.
  const origin = resolvePublicOrigin(env, request.url);
  if (origin === null) return null;
  const response = await fetchPairing(
    new Request(`${origin}/pair/bootstrap`, {
      method: "POST",
      ...(address ? { headers: { "cf-connecting-ip": address } } : {}),
    }),
    env,
  );
  if (!response.ok) return null;
  return (await response.json()) as PairingAttemptView;
}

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

function jsonWithSecurityHeaders(
  payload: unknown,
  status: number,
  extraHeaders: Readonly<Record<string, string>> = {},
): Response {
  return Response.json(payload, {
    status,
    headers: {
      ...SECURITY_RESPONSE_HEADERS,
      ...extraHeaders,
    },
  });
}

/**
 * Minimal landing for a standalone companion deployment (no install site in front of it).
 * The access page links back to `/`, so a self-hosted companion answers it with a plain
 * static page instead of a raw JSON 404. It names no session, token or secret.
 */
export const STANDALONE_LANDING_HTML = `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Grok Bot Bitwarden companion</title></head>
<body>
<h1>Grok Bot Bitwarden companion</h1>
<p>This host serves the Grok Bot Bitwarden MCP connector at <code>/mcp</code>. Add that address as a custom connector in Grok Bot, then open the access page link Grok Bot shows you on your own device.</p>
<p>The connector never asks for your Bitwarden master password in chat.</p>
</body>
</html>
`;

function standaloneLandingResponse(method: string): Response {
  return new Response(method === "HEAD" ? null : STANDALONE_LANDING_HTML, {
    status: 200,
    headers: {
      ...SECURITY_RESPONSE_HEADERS,
      "content-type": "text/html; charset=utf-8",
      "content-security-policy":
        "default-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
      "referrer-policy": "no-referrer",
      "x-frame-options": "DENY",
    },
  });
}

function badQueryResponse(): Response {
  return jsonWithSecurityHeaders(
    {
      ok: false,
      error: {
        code: "INVALID_QUERY",
        message: "Query parameters are not allowed on this route.",
        isSafeToRetry: false,
      },
    },
    400,
  );
}

function isAllowedMcpQuery(requestUrl: string, url: URL): boolean {
  if (!requestUrl.includes("?") && url.search.length === 0) {
    return true;
  }

  const keys = Array.from(url.searchParams.keys());
  if (keys.length !== 1 || keys[0] !== "client") {
    return false;
  }

  const clients = url.searchParams.getAll("client");
  return clients.length === 1 && clients[0] !== undefined && ALLOWED_MCP_CLIENTS.has(clients[0]);
}

function hasAnyQuery(requestUrl: string, url: URL): boolean {
  return requestUrl.includes("?") || url.search.length > 0;
}

export default {
  async fetch(request: Request, env?: McpPluginEnv): Promise<Response> {
    try {
      const url = new URL(request.url);

      if (url.pathname === "/health") {
        if (hasAnyQuery(request.url, url)) {
          return badQueryResponse();
        }

        const auth = await authenticateMcpRequest(request, env);
        if (auth.present && !auth.authenticated) {
          return buildAuthErrorResponse(
            auth.status,
            auth.error,
            auth.message,
            env,
            auth.requiredScope,
          );
        }

        if (request.method !== "GET") {
          return jsonWithSecurityHeaders(
            {
              ok: false,
              error: {
                code: "METHOD_NOT_ALLOWED",
                message: "Health endpoint requires GET /health.",
                isSafeToRetry: false,
              },
            },
            405,
            { allow: "GET" },
          );
        }

        return jsonWithSecurityHeaders(buildMcpHealthResponse(), 200);
      }

      if (url.pathname === "/.well-known/oauth-protected-resource") {
        if (hasAnyQuery(request.url, url)) {
          return badQueryResponse();
        }

        const auth = await authenticateMcpRequest(request, env);
        if (auth.present && !auth.authenticated) {
          return buildAuthErrorResponse(
            auth.status,
            auth.error,
            auth.message,
            env,
            auth.requiredScope,
          );
        }

        if (request.method !== "GET") {
          return jsonWithSecurityHeaders(
            {
              ok: false,
              error: {
                code: "METHOD_NOT_ALLOWED",
                message: "Protected resource metadata requires GET.",
                isSafeToRetry: false,
              },
            },
            405,
            { allow: "GET" },
          );
        }

        return jsonWithSecurityHeaders(buildProtectedResourceMetadata(env), 200);
      }

      if (url.pathname === "/mcp") {
        if (!isAllowedMcpQuery(request.url, url)) {
          return badQueryResponse();
        }

        if (request.method !== "POST") {
          const auth = await authenticateMcpRequest(request, env);
          if (auth.present && !auth.authenticated) {
            return buildAuthErrorResponse(
              auth.status,
              auth.error,
              auth.message,
              env,
              auth.requiredScope,
            );
          }

          return jsonWithSecurityHeaders(
            {
              ok: false,
              error: {
                code: "METHOD_NOT_ALLOWED",
                message: "Streamable HTTP MCP endpoint requires POST /mcp.",
              },
            },
            405,
            { allow: "POST" },
          );
        }

        return await handleMcpPostRequest(request, env, {
          createPairingAttempt: () => createPairingAttempt(request, env),
          pairingSession: pairingSessionPort(env),
        });
      }

      if (url.pathname === "/admin" || url.pathname.startsWith("/admin/"))
        return await fetchAdmin(request, env);

      if (url.pathname === "/pair" || url.pathname.startsWith("/pair/")) {
        if (!["GET", "POST", "DELETE"].includes(request.method)) {
          return jsonWithSecurityHeaders(
            {
              ok: false,
              error: {
                code: "METHOD_NOT_ALLOWED",
                message: "Method not allowed.",
                isSafeToRetry: false,
              },
            },
            405,
            { allow: "GET, POST, DELETE" },
          );
        }
        return await fetchPairing(request, env);
      }

      if (url.pathname.startsWith("/vault/identity/") || url.pathname.startsWith("/vault/api/")) {
        return await fetchVaultRelay(request, env);
      }

      if (url.pathname === "/" && (request.method === "GET" || request.method === "HEAD")) {
        return standaloneLandingResponse(request.method);
      }

      const auth = await authenticateMcpRequest(request, env);
      if (auth.present && !auth.authenticated) {
        return buildAuthErrorResponse(
          auth.status,
          auth.error,
          auth.message,
          env,
          auth.requiredScope,
        );
      }

      return jsonWithSecurityHeaders(
        { ok: false, error: { code: "NOT_FOUND", message: "Route not found" } },
        404,
      );
    } catch {
      return jsonWithSecurityHeaders(
        {
          jsonrpc: "2.0",
          id: null,
          error: {
            code: JSON_RPC_INTERNAL_ERROR,
            message: "Internal error",
            data: {
              code: "INTERNAL",
              isSafeToRetry: false,
            },
          },
        },
        500,
      );
    }
  },
};
