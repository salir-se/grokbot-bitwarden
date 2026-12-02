import { redactLeakedTokens } from "@salir/gbb-common";

import { executeToolCall, MCP_TOOLS } from "./tools.ts";

export const MCP_PROTOCOL_VERSION = "2025-03-26" as const;
export const MCP_SERVER_NAME = "grokbot-bitwarden-mcp-plugin" as const;
export const MCP_SERVER_VERSION = "0.1.0" as const;
export const MAX_MCP_REQUEST_BYTES = 65_536;

export const JSON_RPC_PARSE_ERROR = -32700 as const;
export const JSON_RPC_INVALID_REQUEST = -32600 as const;
export const JSON_RPC_METHOD_NOT_FOUND = -32601 as const;
export const JSON_RPC_INVALID_PARAMS = -32602 as const;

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
): Response {
  const serialized = JSON.stringify(payload);
  const { redacted } = redactLeakedTokens(serialized, { connectCardActive });

  return new Response(redacted, {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  });
}

function buildErrorResponse(
  id: JsonRpcId,
  error: JsonRpcErrorBody,
  status: number,
  connectCardActive: boolean,
): Response {
  return buildSafeJsonResponse(
    {
      jsonrpc: "2.0",
      id,
      error,
    },
    status,
    connectCardActive,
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

function handleToolsCall(id: JsonRpcId, params: unknown): Response {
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
  const outcome = executeToolCall(params.name, rawArgs);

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

export async function handleMcpPostRequest(request: Request): Promise<Response> {
  if (!hasJsonContentType(request)) {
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
    return new Response(null, { status: 202 });
  }

  const id: JsonRpcId = rpcRequest.id;

  switch (rpcRequest.method) {
    case "initialize":
      return buildResultResponse(
        id,
        {
          protocolVersion: MCP_PROTOCOL_VERSION,
          capabilities: { tools: {} },
          serverInfo: {
            name: MCP_SERVER_NAME,
            version: MCP_SERVER_VERSION,
          },
        },
        false,
      );

    case "ping":
      return buildResultResponse(id, {}, false);

    case "tools/list":
      return buildResultResponse(id, { tools: MCP_TOOLS }, false);

    case "tools/call":
      return handleToolsCall(id, rpcRequest.params);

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
