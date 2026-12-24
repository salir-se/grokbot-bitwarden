import { redactLeakedTokens } from "@salir/gbb-common";

import { type AuthContext, authenticateMcpRequest, buildWwwAuthenticateHeader } from "./auth.ts";
import {
  executeExtensionFill,
  EXTENSION_FILL_SCOPE,
  EXTENSION_FILL_TOOL,
} from "./extension-fill.ts";
import { executeHostedTool, HOSTED_MCP_TOOLS, isHostedTool } from "./hosted-tools.ts";
import type { IdempotencyStore, McpPluginEnv } from "./metadata-port.ts";
import { PAIRING_QR_GUIDANCE } from "./pairing-guidance.ts";
import type { PairingAttemptView, PairingSessionPort } from "./pairing-room.ts";
import {
  executeAuthenticatedToolCall,
  executePairingToolCall,
  executeToolCall,
  getRequiredScopeForTool,
  isForbiddenNativeToolName,
  isOwnedToolName,
  MCP_TOOLS,
  precheckConnectCardAndLeaks,
  PUBLIC_MCP_TOOLS,
} from "./tools.ts";

export const MCP_PROTOCOL_VERSION = "2025-03-26" as const;
export const SUPPORTED_MCP_PROTOCOL_VERSIONS = ["2025-03-26", "2025-06-18", "2026-07-28"] as const;
export type SupportedMcpProtocolVersion = (typeof SUPPORTED_MCP_PROTOCOL_VERSIONS)[number];

export const MCP_SERVER_NAME = "grokbot-bitwarden-mcp-plugin" as const;
export const MCP_SERVER_VERSION = "0.1.0" as const;
export const MCP_INITIALIZE_INSTRUCTIONS =
  "Track 2 non-secret Bitwarden companion. Never paste PSK pairing tokens, rendezvous codes, or BW_SESSION keys into chat or tool inputs. Native browser autofill requires the Track 1 native provider with fresh per-release human approval in Bitwarden; form submission does not confirm sign-in. " +
  PAIRING_QR_GUIDANCE;

export const MAX_MCP_REQUEST_BYTES = 65_536;

export const JSON_RPC_PARSE_ERROR = -32700 as const;
export const JSON_RPC_INVALID_REQUEST = -32600 as const;
export const JSON_RPC_METHOD_NOT_FOUND = -32601 as const;
export const JSON_RPC_INVALID_PARAMS = -32602 as const;
export const JSON_RPC_INTERNAL_ERROR = -32603 as const;

export const SECURITY_RESPONSE_HEADERS: Readonly<Record<string, string>> = {
  "cache-control": "no-store",
  "x-content-type-options": "nosniff",
};

export type JsonRpcId = string | number | null;

interface JsonRpcRequest {
  readonly jsonrpc: "2.0";
  readonly id?: JsonRpcId;
  readonly method: string;
  readonly params?: unknown;
}

interface JsonRpcErrorBody {
  readonly code: number;
  readonly message: string;
  readonly data?: Record<string, unknown>;
}

const SUPPORTED_PROTOCOL_SET = new Set<string>(SUPPORTED_MCP_PROTOCOL_VERSIONS);
const POSITIVE_INTEGER_RE = /^\d+$/;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function isValidJsonRpcId(value: unknown): value is JsonRpcId {
  return (
    value === null ||
    typeof value === "string" ||
    (typeof value === "number" && Number.isFinite(value))
  );
}

function hasJsonContentType(request: Request): boolean {
  const rawContentType = request.headers.get("content-type")?.trim().toLowerCase() ?? "";

  return rawContentType === "application/json" || rawContentType.startsWith("application/json;");
}

function buildSafeJsonResponse(
  payload: unknown,
  status: number,
  connectCardActive: boolean,
  extraHeaders: Readonly<Record<string, string>> = {},
): Response {
  const serialized = JSON.stringify(payload);
  const { redacted } = redactLeakedTokens(serialized, { connectCardActive });

  return new Response(redacted, {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      ...SECURITY_RESPONSE_HEADERS,
      ...extraHeaders,
    },
  });
}

function buildErrorResponse(
  id: JsonRpcId,
  error: JsonRpcErrorBody,
  status: number,
  connectCardActive: boolean,
  extraHeaders: Readonly<Record<string, string>> = {},
): Response {
  return buildSafeJsonResponse(
    {
      jsonrpc: "2.0",
      id,
      error,
    },
    status,
    connectCardActive,
    extraHeaders,
  );
}

function buildResultResponse(id: JsonRpcId, result: unknown, connectCardActive: boolean): Response {
  return buildSafeJsonResponse(
    {
      jsonrpc: "2.0",
      id,
      result,
    },
    200,
    connectCardActive,
  );
}

export function buildAuthErrorResponse(
  status: 401 | 403,
  error: "invalid_token" | "insufficient_scope",
  message: string,
  env?: McpPluginEnv,
  requiredScope?: string,
): Response {
  return buildSafeJsonResponse(
    {
      ok: false,
      error: {
        code: status === 401 ? "UNAUTHORIZED" : "FORBIDDEN",
        oauthError: error,
        message,
        isSafeToRetry: false,
      },
    },
    status,
    true,
    {
      "www-authenticate": buildWwwAuthenticateHeader(env, {
        error,
        ...(requiredScope !== undefined ? { scope: requiredScope } : {}),
      }),
    },
  );
}

function parseJsonRpcRequest(parsed: unknown): JsonRpcRequest | null {
  if (!isPlainObject(parsed)) {
    return null;
  }

  if (parsed.jsonrpc !== "2.0" || typeof parsed.method !== "string" || parsed.method.length === 0) {
    return null;
  }

  if (parsed.id !== undefined && !isValidJsonRpcId(parsed.id)) {
    return null;
  }

  return parsed as unknown as JsonRpcRequest;
}

function negotiateProtocolVersion(
  params: unknown,
):
  | { readonly ok: true; readonly version: SupportedMcpProtocolVersion }
  | { readonly ok: false; readonly message: string } {
  if (params === undefined) {
    return { ok: true, version: MCP_PROTOCOL_VERSION };
  }

  if (!isPlainObject(params)) {
    return {
      ok: false,
      message: "initialize `params` must be an object when provided.",
    };
  }

  if (params.protocolVersion === undefined) {
    return { ok: true, version: MCP_PROTOCOL_VERSION };
  }

  if (typeof params.protocolVersion !== "string") {
    return {
      ok: false,
      message: "initialize `params.protocolVersion` must be a string when provided.",
    };
  }

  if (SUPPORTED_PROTOCOL_SET.has(params.protocolVersion)) {
    return {
      ok: true,
      version: params.protocolVersion as SupportedMcpProtocolVersion,
    };
  }

  return { ok: true, version: MCP_PROTOCOL_VERSION };
}

async function handleToolsCall(
  id: JsonRpcId,
  params: unknown,
  authContext: AuthContext | null,
  env?: McpPluginEnv,
  options: {
    readonly idempotencyStore?: IdempotencyStore | null;
    readonly nowSeconds?: () => number;
    readonly createPairingAttempt?: () => Promise<PairingAttemptView | null>;
    readonly pairingSession?: PairingSessionPort | null;
  } = {},
): Promise<Response> {
  if (!isPlainObject(params) || typeof params.name !== "string" || params.name.length === 0) {
    return buildErrorResponse(
      id,
      {
        code: JSON_RPC_INVALID_PARAMS,
        message: "tools/call requires a params object with a non-empty string `name`.",
      },
      200,
      true,
    );
  }

  const rawArgs = params.arguments ?? {};

  if (!isPlainObject(rawArgs)) {
    return buildErrorResponse(
      id,
      {
        code: JSON_RPC_INVALID_PARAMS,
        message: "tools/call `arguments` must be a JSON object when provided.",
      },
      200,
      true,
    );
  }

  if (rawArgs.connectCardActive !== undefined && typeof rawArgs.connectCardActive !== "boolean") {
    return buildErrorResponse(
      id,
      {
        code: JSON_RPC_INVALID_PARAMS,
        message: "`connectCardActive` must be a boolean when provided.",
      },
      200,
      true,
    );
  }

  const connectCardActive = rawArgs.connectCardActive === true;

  if (isHostedTool(params.name)) {
    const precheck = precheckConnectCardAndLeaks(params.name, rawArgs);
    if (precheck !== null && !precheck.ok) {
      const errorBody: JsonRpcErrorBody =
        precheck.matchedKinds !== undefined
          ? {
              code: JSON_RPC_INVALID_PARAMS,
              message: precheck.message,
              data: {
                code: precheck.code,
                matchedKinds: precheck.matchedKinds,
              },
            }
          : {
              code: JSON_RPC_INVALID_PARAMS,
              message: precheck.message,
            };

      return buildErrorResponse(id, errorBody, 200, true);
    }

    return buildResultResponse(
      id,
      await executeHostedTool(params.name, rawArgs, options.pairingSession?.hosted),
      connectCardActive,
    );
  }

  if (params.name === EXTENSION_FILL_TOOL.name) {
    return buildResultResponse(
      id,
      await executeExtensionFill(
        rawArgs,
        authContext,
        env,
        options.nowSeconds ?? (() => Math.floor(Date.now() / 1_000)),
      ),
      false,
    );
  }

  if (isOwnedToolName(params.name)) {
    if (!authContext) {
      return buildAuthErrorResponse(
        401,
        "invalid_token",
        "Authentication is required to call owned companion tools.",
        env,
      );
    }

    const requiredScope = getRequiredScopeForTool(params.name);
    if (requiredScope !== null && !authContext.scopes.has(requiredScope)) {
      return buildAuthErrorResponse(
        403,
        "insufficient_scope",
        `Missing required OAuth scope: ${requiredScope}`,
        env,
        requiredScope,
      );
    }

    const outcome = await executeAuthenticatedToolCall(params.name, rawArgs, {
      authContext,
      ...(env !== undefined ? { env } : {}),
      ...(options.idempotencyStore !== undefined
        ? { idempotencyStore: options.idempotencyStore }
        : {}),
      ...(options.nowSeconds !== undefined ? { nowSeconds: options.nowSeconds } : {}),
    });

    if ("httpStatus" in outcome) {
      return buildAuthErrorResponse(
        outcome.httpStatus,
        outcome.error,
        outcome.message,
        env,
        outcome.requiredScope,
      );
    }

    if (!outcome.ok) {
      const errorBody: JsonRpcErrorBody =
        outcome.matchedKinds !== undefined
          ? {
              code: JSON_RPC_INVALID_PARAMS,
              message: outcome.message,
              data: {
                code: outcome.code,
                matchedKinds: outcome.matchedKinds,
              },
            }
          : {
              code: JSON_RPC_INVALID_PARAMS,
              message: outcome.message,
            };

      return buildErrorResponse(id, errorBody, 200, true);
    }

    return buildResultResponse(id, outcome.result, connectCardActive);
  }

  if (isForbiddenNativeToolName(params.name)) {
    const outcome = executeToolCall(params.name, rawArgs);
    if (!outcome.ok) {
      return buildErrorResponse(
        id,
        {
          code: JSON_RPC_INVALID_PARAMS,
          message: outcome.message,
          ...(outcome.matchedKinds !== undefined
            ? { data: { code: outcome.code, matchedKinds: outcome.matchedKinds } }
            : {}),
        },
        200,
        true,
      );
    }

    return buildResultResponse(id, outcome.result, connectCardActive);
  }

  if (
    params.name === "bitwarden_pairing_confirm" ||
    params.name === "bitwarden_pairing_status" ||
    params.name === "bitwarden_request_login" ||
    params.name === "bitwarden_request_result"
  ) {
    const outcome = await executePairingToolCall(params.name, rawArgs, {
      ...(options.pairingSession !== undefined ? { pairingSession: options.pairingSession } : {}),
    });
    if (!outcome.ok) {
      return buildErrorResponse(
        id,
        {
          code: JSON_RPC_INVALID_PARAMS,
          message: outcome.message,
          ...(outcome.matchedKinds !== undefined
            ? { data: { code: outcome.code, matchedKinds: outcome.matchedKinds } }
            : {}),
        },
        200,
        true,
      );
    }
    return buildResultResponse(id, outcome.result, connectCardActive);
  }

  const pairingAttempt =
    params.name === "bitwarden_pairing_guide" && options.createPairingAttempt
      ? await options.createPairingAttempt()
      : null;
  const outcome = executeToolCall(params.name, rawArgs, {
    ...(pairingAttempt ? { pairingAttempt } : {}),
    ...(options.pairingSession?.hosted ? { hostedFillAvailable: true } : {}),
  });

  if (!outcome.ok) {
    const errorBody: JsonRpcErrorBody =
      outcome.matchedKinds !== undefined
        ? {
            code: JSON_RPC_INVALID_PARAMS,
            message: outcome.message,
            data: {
              code: outcome.code,
              matchedKinds: outcome.matchedKinds,
            },
          }
        : {
            code: JSON_RPC_INVALID_PARAMS,
            message: outcome.message,
          };

    return buildErrorResponse(id, errorBody, 200, true);
  }

  return buildResultResponse(id, outcome.result, connectCardActive);
}

async function readBoundedBody(
  request: Request,
): Promise<{ readonly text: string } | { readonly status: 400 | 413 }> {
  try {
    if (!request.body) return { text: "" };
    const reader = request.body.getReader();
    try {
      const chunks: Uint8Array[] = [];
      let length = 0;
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        length += value.byteLength;
        if (length > MAX_MCP_REQUEST_BYTES) {
          await reader.cancel().catch(() => {});
          return { status: 413 };
        }
        chunks.push(value);
      }
      const bytes = new Uint8Array(length);
      let offset = 0;
      for (const chunk of chunks) {
        bytes.set(chunk, offset);
        offset += chunk.byteLength;
      }
      return { text: new TextDecoder("utf-8", { fatal: true }).decode(bytes) };
    } finally {
      reader.releaseLock();
    }
  } catch {
    return { status: 400 };
  }
}

export interface HandleMcpOptions {
  readonly idempotencyStore?: IdempotencyStore | null;
  readonly nowSeconds?: () => number;
  readonly overrideAuthContext?: AuthContext | null;
  readonly createPairingAttempt?: () => Promise<PairingAttemptView | null>;
  readonly pairingSession?: PairingSessionPort | null;
}

export async function handleMcpPostRequest(
  request: Request,
  env?: McpPluginEnv,
  options: HandleMcpOptions = {},
): Promise<Response> {
  if (!hasJsonContentType(request)) {
    await request.body?.cancel().catch(() => {});
    return buildErrorResponse(
      null,
      {
        code: JSON_RPC_INVALID_REQUEST,
        message: "Unsupported Media Type: Content-Type must be application/json.",
      },
      415,
      true,
    );
  }

  const contentEncoding = request.headers.get("content-encoding");
  if (contentEncoding !== null && contentEncoding.trim().length > 0) {
    await request.body?.cancel().catch(() => {});
    return buildErrorResponse(
      null,
      {
        code: JSON_RPC_INVALID_REQUEST,
        message: "Unsupported Media Type: Content-Encoding is not supported.",
      },
      415,
      true,
    );
  }

  const rawContentLength = request.headers.get("content-length");
  if (rawContentLength !== null) {
    const trimmedLength = rawContentLength.trim();
    if (!POSITIVE_INTEGER_RE.test(trimmedLength)) {
      await request.body?.cancel().catch(() => {});
      return buildErrorResponse(
        null,
        {
          code: JSON_RPC_INVALID_REQUEST,
          message: "Invalid Request: Content-Length header is malformed.",
        },
        400,
        true,
      );
    }

    if (BigInt(trimmedLength) > BigInt(MAX_MCP_REQUEST_BYTES)) {
      await request.body?.cancel().catch(() => {});
      return buildErrorResponse(
        null,
        {
          code: JSON_RPC_INVALID_REQUEST,
          message: "Request body exceeds the 65,536-byte limit.",
        },
        413,
        true,
      );
    }
  }

  const nowSeconds = options.nowSeconds ?? (() => Math.floor(Date.now() / 1_000));
  let authContext: AuthContext | null = null;

  if (options.overrideAuthContext !== undefined) {
    authContext = options.overrideAuthContext;
  } else {
    const auth = await authenticateMcpRequest(request, env, nowSeconds());
    if (auth.present && !auth.authenticated) {
      await request.body?.cancel().catch(() => {});
      return buildAuthErrorResponse(auth.status, auth.error, auth.message, env, auth.requiredScope);
    }
    if (auth.authenticated) {
      authContext = auth.context;
    }
  }

  const body = await readBoundedBody(request);
  if ("status" in body) {
    return buildErrorResponse(
      null,
      {
        code: JSON_RPC_INVALID_REQUEST,
        message:
          body.status === 413
            ? "Request body exceeds the 65,536-byte limit."
            : "Invalid Request: request body could not be read as UTF-8.",
      },
      body.status,
      true,
    );
  }

  let parsed: unknown;

  try {
    parsed = JSON.parse(body.text);
  } catch {
    return buildErrorResponse(
      null,
      { code: JSON_RPC_PARSE_ERROR, message: "Parse error: request body must be valid JSON." },
      400,
      true,
    );
  }

  const rpcRequest = parseJsonRpcRequest(parsed);

  if (rpcRequest === null) {
    return buildErrorResponse(
      null,
      {
        code: JSON_RPC_INVALID_REQUEST,
        message: "Invalid Request: expected a JSON-RPC 2.0 object with a string `method`.",
      },
      400,
      true,
    );
  }

  if (rpcRequest.id === undefined) {
    return new Response(null, {
      status: 202,
      headers: SECURITY_RESPONSE_HEADERS,
    });
  }

  const id: JsonRpcId = rpcRequest.id;

  switch (rpcRequest.method) {
    case "initialize": {
      const negotiated = negotiateProtocolVersion(rpcRequest.params);
      if (!negotiated.ok) {
        return buildErrorResponse(
          id,
          {
            code: JSON_RPC_INVALID_PARAMS,
            message: negotiated.message,
          },
          200,
          true,
        );
      }

      return buildResultResponse(
        id,
        {
          protocolVersion: negotiated.version,
          capabilities: { tools: {} },
          serverInfo: {
            name: MCP_SERVER_NAME,
            version: MCP_SERVER_VERSION,
          },
          instructions: options.pairingSession?.hosted
            ? "Bitwarden companion with the trusted Chrome receiver. Use bitwarden_pairing_guide and bitwarden_pairing_confirm to bind the owner's access page, then bitwarden_browser_pair (single-code enrollment without fingerprint comparison), bitwarden_browser_fields, optional bitwarden_browser_accounts when selecting among matching logins, and bitwarden_browser_fill. If field discovery is unavailable, check bitwarden_browser_pair on the same connection. For confirmation_required, ask the owner to select Disconnect and reconnect Bitwarden on the existing access page for a fresh six-digit code. Reuse that connection for confirmation and pairing. Do not start a new check-in while that page is usable. Fills require owner approval on the access page unless the owner explicitly enables a current fill allowance. When the task is done use bitwarden_browser_cleanup on managed origins and reuse the same request key until cleared. For single sign-on ask the owner to add the active application separately. Never infer server-side logout. Never paste PSK pairing tokens, rendezvous codes, or BW_SESSION keys into chat or tool inputs. Credential values travel encrypted to the extension and never return in these tools. The browser runtime and destination page are trusted; filled or submitted does not confirm sign-in. " +
              PAIRING_QR_GUIDANCE
            : MCP_INITIALIZE_INSTRUCTIONS,
        },
        false,
      );
    }

    case "ping":
      return buildResultResponse(id, {}, false);

    case "tools/list":
      return buildResultResponse(
        id,
        {
          tools: [
            ...(authContext !== null
              ? [
                  ...MCP_TOOLS,
                  ...(env?.extensionFillPort && authContext.scopes.has(EXTENSION_FILL_SCOPE)
                    ? [EXTENSION_FILL_TOOL]
                    : []),
                ]
              : PUBLIC_MCP_TOOLS),
            ...(options.pairingSession?.hosted ? HOSTED_MCP_TOOLS : []),
          ],
        },
        false,
      );

    case "tools/call":
      return await handleToolsCall(id, rpcRequest.params, authContext, env, options);

    default: {
      const safeMethod = redactLeakedTokens(rpcRequest.method, {
        connectCardActive: true,
      }).redacted;

      return buildErrorResponse(
        id,
        {
          code: JSON_RPC_METHOD_NOT_FOUND,
          message: `Method not found: ${safeMethod}`,
        },
        200,
        true,
      );
    }
  }
}
