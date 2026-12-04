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
  PAIRING_CLIENT_HEADER,
  PAIRING_INTERNAL_HEADER,
  PAIRING_ORIGIN,
  PAIRING_SESSION_STATES,
  type PairingAttemptView,
  type PairingSessionPort,
  type PairingSessionState,
} from "./pairing-room.ts";
import {
  buildAuthErrorResponse,
  handleMcpPostRequest,
  JSON_RPC_INTERNAL_ERROR,
  SECURITY_RESPONSE_HEADERS,
} from "./protocol.ts";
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
  MAX_CONFIRMATION_ATTEMPTS,
  PAIRING_CLIENT_HEADER,
  PAIRING_INTERNAL_HEADER,
  PAIRING_SESSION_STATES,
} from "./pairing-room.ts";
export type {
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
const PAIRING_NAMESPACE_NAME = "access-pages";

/** One relay per isolate: its best-effort rate-limit windows live in memory only. */
const vaultRelay = createVaultRelay();

/** Forwards the fixed vault-relay allow-list (ADR-034) with a normalized caller address. */
async function fetchVaultRelay(request: Request): Promise<Response> {
  // Only the address Cloudflare reports may reach the relay limiter. A value the client put
  // in the internal header is replaced, so a forged one cannot spread its requests.
  const headers = new Headers(request.headers);
  headers.set(VAULT_RELAY_CLIENT_HEADER, request.headers.get("cf-connecting-ip")?.trim() ?? "");
  return await vaultRelay.handle(new Request(request, { headers }));
}

/** Serves the access pages, or refuses when the deployment has no pairing binding. */
export function fetchPairing(request: Request, env?: McpPluginEnv): Promise<Response> {
  const sessions = env?.PAIRING_SESSIONS;
  if (!sessions) {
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
  const forwarded = new Request(request, { headers });
  return sessions.get(sessions.idFromName(PAIRING_NAMESPACE_NAME) as never).fetch(forwarded);
}

/**
 * The Worker's own way into the room's binding ceremony. Every call carries the internal
 * header over a request a public client can never construct, because `fetchPairing` strips
 * that header from anything that arrives from outside.
 */
function pairingSessionPort(env?: McpPluginEnv): PairingSessionPort | null {
  const sessions = env?.PAIRING_SESSIONS;
  if (!sessions) return null;
  const room = () => sessions.get(sessions.idFromName(PAIRING_NAMESPACE_NAME) as never);
  const command = async (path: string, body: unknown): Promise<Record<string, unknown> | null> => {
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
  return {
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
  };
}

async function createPairingAttempt(
  request: Request,
  env?: McpPluginEnv,
): Promise<PairingAttemptView | null> {
  const address = request.headers.get("cf-connecting-ip")?.trim() ?? "";
  const response = await fetchPairing(
    new Request(`${PAIRING_ORIGIN}/pair/bootstrap`, {
      method: "POST",
      headers: { [PAIRING_CLIENT_HEADER]: address },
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

      if (url.pathname === "/pair" || url.pathname.startsWith("/pair/")) {
        if (request.method !== "GET" && request.method !== "POST") {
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
            { allow: "GET, POST" },
          );
        }
        return await fetchPairing(request, env);
      }

      if (url.pathname.startsWith("/vault/identity/") || url.pathname.startsWith("/vault/api/")) {
        return await fetchVaultRelay(request);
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
