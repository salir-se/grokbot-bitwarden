import { createHash, timingSafeEqual } from "node:crypto";

import { redactLeakedTokens } from "@salir/gbb-common";

import type { AuthContext } from "./auth.ts";
import {
  type IdempotencyStore,
  InMemoryIdempotencyStore,
  type McpPluginEnv,
  type MetadataPort,
  type MetadataPortResult,
  sanitizeCancelMetadataWait,
  sanitizeMetadataDiagnostics,
  sanitizeOwnedConnectionStatus,
  type TrustedNativeContext,
} from "./metadata-port.ts";
import {
  handleMcpPostRequest,
  JSON_RPC_INTERNAL_ERROR,
  SECURITY_RESPONSE_HEADERS,
} from "./protocol.ts";
import { MCP_PLUGIN_TRACK } from "./tools.ts";

export const DEFAULT_LOCAL_ADAPTER_HOST = "127.0.0.1" as const;
export const DEFAULT_LOCAL_ADAPTER_PORT = 8788 as const;
export const DEFAULT_LOCAL_RATE_LIMIT_PER_MINUTE = 120 as const;
export const DEFAULT_LOCAL_REQUEST_DEADLINE_MS = 5_000 as const;

const ALLOWED_BIND_HOSTS = new Set<string>(["127.0.0.1", "::1"]);
const ALLOWED_MCP_CLIENTS = new Set<string>(["grokbot", "cursor", "local-dev"]);
const BEARER_RE = /^Bearer ([A-Za-z0-9\-._~+/]+=*)$/;
const CONTROL_OR_SPACE_RE = /[\s\p{Cc}\p{Cf}]/u;

export interface LocalMetadataAdapterConfig {
  readonly enabled: boolean;
  readonly host: string;
  readonly port: number;
  readonly token: string;
  readonly ownerId: string;
  readonly allowedOrigins?: ReadonlyArray<string>;
  readonly upstreamMetadataUrl?: string;
  readonly metadataPort?: MetadataPort;
  readonly idempotencyStore?: IdempotencyStore;
  readonly trustedContext?: TrustedNativeContext;
  readonly maxRequestsPerMinute?: number;
  readonly requestDeadlineMs?: number;
  readonly now?: () => number;
}

export interface LocalMetadataAdapterHandle {
  readonly host: string;
  readonly port: number;
  readonly url: string;
  stop(): Promise<void>;
}

function sha256Bytes(value: string): Buffer {
  return createHash("sha256").update(value, "utf8").digest();
}

function timingSafeTokenEquals(expected: string, actual: string): boolean {
  const expectedDigest = sha256Bytes(expected);
  const actualDigest = sha256Bytes(actual);
  return timingSafeEqual(expectedDigest, actualDigest);
}

function isAllowedLoopbackOrigin(origin: string): boolean {
  if (origin === "*" || origin === "null") {
    return false;
  }

  try {
    const parsed = new URL(origin);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return false;
    }

    if (
      parsed.username !== "" ||
      parsed.password !== "" ||
      parsed.search !== "" ||
      parsed.hash !== "" ||
      (parsed.pathname !== "" && parsed.pathname !== "/")
    ) {
      return false;
    }

    return (
      parsed.hostname === "127.0.0.1" ||
      parsed.hostname === "::1" ||
      parsed.hostname === "[::1]" ||
      parsed.hostname === "localhost"
    );
  } catch {
    return false;
  }
}

export function validateLocalMetadataAdapterConfig(config: LocalMetadataAdapterConfig): void {
  if (!config.enabled) {
    throw new Error("LOCAL_ADAPTER_DISABLED: Set MCP_LOCAL_ADAPTER_ENABLED=true to opt in.");
  }

  if (!ALLOWED_BIND_HOSTS.has(config.host)) {
    throw new Error(
      `INVALID_LOCAL_BIND_HOST: Local metadata adapter must bind strictly to 127.0.0.1 or ::1 (received ${config.host}).`,
    );
  }

  if (!Number.isInteger(config.port) || config.port < 0 || config.port > 65_535) {
    throw new Error("INVALID_LOCAL_PORT: Port must be an integer between 0 and 65535.");
  }

  if (
    typeof config.token !== "string" ||
    config.token.length < 16 ||
    CONTROL_OR_SPACE_RE.test(config.token) ||
    config.token.includes(",") ||
    redactLeakedTokens(config.token, { connectCardActive: true }).matched
  ) {
    throw new Error(
      "INVALID_LOCAL_ADAPTER_TOKEN: Private local bearer token must be at least 16 non-whitespace characters without leaked credential patterns.",
    );
  }

  if (
    typeof config.ownerId !== "string" ||
    config.ownerId.length === 0 ||
    config.ownerId.length > 128 ||
    CONTROL_OR_SPACE_RE.test(config.ownerId)
  ) {
    throw new Error("INVALID_LOCAL_OWNER_ID: MCP_LOCAL_ADAPTER_OWNER_ID must be a valid owner ID.");
  }

  if (config.allowedOrigins) {
    for (const origin of config.allowedOrigins) {
      if (!isAllowedLoopbackOrigin(origin)) {
        throw new Error(`INVALID_ALLOWED_ORIGIN: Disallowed local adapter origin: ${origin}`);
      }
    }
  }

  if (config.upstreamMetadataUrl !== undefined && config.upstreamMetadataUrl.length > 0) {
    let parsed: URL;
    try {
      parsed = new URL(config.upstreamMetadataUrl);
    } catch {
      throw new Error("INVALID_UPSTREAM_URL: Upstream metadata URL is malformed.");
    }

    if (
      parsed.protocol !== "https:" ||
      parsed.username !== "" ||
      parsed.password !== "" ||
      parsed.search !== "" ||
      parsed.hash !== ""
    ) {
      throw new Error(
        "INSECURE_UPSTREAM_URL: Upstream metadata URL must be a clean https:// URL using normal TLS verification.",
      );
    }
  }
}

export function parseLocalMetadataAdapterConfig(
  env: Readonly<Record<string, string | undefined>>,
): LocalMetadataAdapterConfig {
  const enabled = env.MCP_LOCAL_ADAPTER_ENABLED === "true";
  const host = (env.MCP_LOCAL_ADAPTER_HOST ?? DEFAULT_LOCAL_ADAPTER_HOST).trim();
  const rawPort = (env.MCP_LOCAL_ADAPTER_PORT ?? String(DEFAULT_LOCAL_ADAPTER_PORT)).trim();
  const port = /^\d+$/.test(rawPort) ? Number(rawPort) : -1;
  const token = env.MCP_LOCAL_ADAPTER_TOKEN ?? "";
  const ownerId = (env.MCP_LOCAL_ADAPTER_OWNER_ID ?? "").trim();

  return {
    enabled,
    host,
    port,
    token,
    ownerId,
  };
}

function createHttpsUpstreamMetadataPort(baseUrl: string, deadlineMs: number): MetadataPort {
  const normalizedBase = baseUrl.replace(/\/+$/, "");

  async function postJson<T>(
    path: string,
    payload: unknown,
    sanitize: (raw: unknown) => MetadataPortResult<T>,
  ): Promise<MetadataPortResult<T>> {
    try {
      const response = await fetch(`${normalizedBase}${path}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(deadlineMs),
      });

      if (!response.ok) {
        return {
          ok: false,
          error: {
            code: "SOURCE_UNAVAILABLE",
            message: "Upstream metadata source returned an error status.",
            isSafeToRetry: true,
            nextAction: "retry",
          },
        };
      }

      const raw = (await response.json()) as unknown;
      return sanitize(raw);
    } catch {
      return {
        ok: false,
        error: {
          code: "SOURCE_UNAVAILABLE",
          message: "Upstream metadata source is unreachable or timed out.",
          isSafeToRetry: true,
          nextAction: "retry",
        },
      };
    }
  }

  return {
    getOwnedConnectionStatus(query) {
      return postJson("/owned-connection-status", query, sanitizeOwnedConnectionStatus);
    },
    getMetadataDiagnostics(query) {
      return postJson("/metadata-diagnostics", query, sanitizeMetadataDiagnostics);
    },
    cancelMetadataWait(command) {
      return postJson("/cancel-metadata-wait", command, sanitizeCancelMetadataWait);
    },
  };
}

function wrapPortWithDeadline(port: MetadataPort, deadlineMs: number): MetadataPort {
  async function withTimeout<T>(
    op: () => Promise<MetadataPortResult<T>>,
  ): Promise<MetadataPortResult<T>> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        op(),
        new Promise<MetadataPortResult<T>>((resolve) => {
          timer = setTimeout(() => {
            resolve({
              ok: false,
              error: {
                code: "SOURCE_UNAVAILABLE",
                message: "Local metadata request exceeded its fixed deadline.",
                isSafeToRetry: true,
                nextAction: "retry",
              },
            });
          }, deadlineMs);
        }),
      ]);
    } catch {
      return {
        ok: false,
        error: {
          code: "SOURCE_UNAVAILABLE",
          message: "Local metadata backend failed unexpectedly.",
          isSafeToRetry: false,
          nextAction: "use_secure_form",
        },
      };
    } finally {
      if (timer !== undefined) {
        clearTimeout(timer);
      }
    }
  }

  return {
    getOwnedConnectionStatus: (q) => withTimeout(() => port.getOwnedConnectionStatus(q)),
    getMetadataDiagnostics: (q) => withTimeout(() => port.getMetadataDiagnostics(q)),
    cancelMetadataWait: (c) => withTimeout(() => port.cancelMetadataWait(c)),
  };
}

function jsonResponse(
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

function isAllowedHostHeader(
  hostHeader: string | null,
  boundHost: string,
  boundPort: number,
): boolean {
  if (!hostHeader) {
    return false;
  }

  const trimmed = hostHeader.trim().toLowerCase();
  if (trimmed.length === 0 || trimmed.includes(",") || /\s/.test(trimmed)) {
    return false;
  }

  if (boundHost === "::1") {
    return trimmed === `[::1]:${boundPort}` || trimmed === `localhost:${boundPort}`;
  }

  return trimmed === `127.0.0.1:${boundPort}` || trimmed === `localhost:${boundPort}`;
}

function isAllowedRequestOrigin(
  originHeader: string | null,
  boundHost: string,
  boundPort: number,
  explicitAllowedOrigins?: ReadonlyArray<string>,
): boolean {
  if (originHeader === null) {
    return true;
  }

  const trimmed = originHeader.trim();
  if (trimmed.length === 0 || trimmed === "*" || trimmed === "null" || trimmed.includes(",")) {
    return false;
  }

  if (explicitAllowedOrigins && explicitAllowedOrigins.length > 0) {
    return explicitAllowedOrigins.includes(trimmed);
  }

  const allowed = new Set<string>([
    `http://localhost:${boundPort}`,
    boundHost === "::1" ? `http://[::1]:${boundPort}` : `http://127.0.0.1:${boundPort}`,
  ]);

  return allowed.has(trimmed);
}

function hasAllowedQuery(requestUrl: string, pathname: string): boolean {
  const url = new URL(requestUrl);
  const hasQuery = requestUrl.includes("?") || url.search.length > 0;

  if (pathname !== "/mcp") {
    return !hasQuery;
  }

  if (!hasQuery) {
    return true;
  }

  const keys = Array.from(url.searchParams.keys());
  if (keys.length !== 1 || keys[0] !== "client") {
    return false;
  }

  const values = url.searchParams.getAll("client");
  return values.length === 1 && values[0] !== undefined && ALLOWED_MCP_CLIENTS.has(values[0]);
}

export function createLocalMetadataFetchHandler(
  config: LocalMetadataAdapterConfig,
  getBoundPort: () => number,
): (request: Request) => Promise<Response> {
  const now = config.now ?? Date.now;
  const maxRequestsPerMinute = config.maxRequestsPerMinute ?? DEFAULT_LOCAL_RATE_LIMIT_PER_MINUTE;
  const deadlineMs = config.requestDeadlineMs ?? DEFAULT_LOCAL_REQUEST_DEADLINE_MS;
  const idempotencyStore = config.idempotencyStore ?? new InMemoryIdempotencyStore();

  const basePort =
    config.metadataPort ??
    (config.upstreamMetadataUrl
      ? createHttpsUpstreamMetadataPort(config.upstreamMetadataUrl, deadlineMs)
      : undefined);
  const boundedPort = basePort ? wrapPortWithDeadline(basePort, deadlineMs) : undefined;

  const env: McpPluginEnv = {
    APP_ENV: "local",
    ...(boundedPort !== undefined ? { metadataPort: boundedPort } : {}),
  };

  let windowStartMs = now();
  let windowCount = 0;

  return async (request: Request): Promise<Response> => {
    try {
      const boundPort = getBoundPort();
      const url = new URL(request.url);

      if (!isAllowedHostHeader(request.headers.get("host"), config.host, boundPort)) {
        return jsonResponse(
          {
            ok: false,
            error: {
              code: "FORBIDDEN_HOST",
              message: "Host header does not match the loopback adapter binding.",
              isSafeToRetry: false,
            },
          },
          403,
        );
      }

      if (
        !isAllowedRequestOrigin(
          request.headers.get("origin"),
          config.host,
          boundPort,
          config.allowedOrigins,
        )
      ) {
        return jsonResponse(
          {
            ok: false,
            error: {
              code: "FORBIDDEN_ORIGIN",
              message: "Origin header is not allowed by the loopback adapter.",
              isSafeToRetry: false,
            },
          },
          403,
        );
      }

      if (!hasAllowedQuery(request.url, url.pathname)) {
        return jsonResponse(
          {
            ok: false,
            error: {
              code: "INVALID_QUERY",
              message: "Disallowed query parameters on local metadata adapter.",
              isSafeToRetry: false,
            },
          },
          400,
        );
      }

      if (request.headers.get("cookie") !== null) {
        return jsonResponse(
          {
            ok: false,
            error: {
              code: "COOKIE_AUTH_FORBIDDEN",
              message: "Cookie authentication is not accepted by the local metadata adapter.",
              isSafeToRetry: false,
            },
          },
          403,
        );
      }

      const authHeader = request.headers.get("authorization");
      if (authHeader === null) {
        return jsonResponse(
          {
            ok: false,
            error: {
              code: "UNAUTHORIZED",
              message: "Private Bearer token is required.",
              isSafeToRetry: false,
            },
          },
          401,
          { "www-authenticate": 'Bearer realm="local-metadata-adapter"' },
        );
      }

      const trimmedAuth = authHeader.trim();
      const match = trimmedAuth.includes(",") ? null : BEARER_RE.exec(trimmedAuth);
      if (!match || !match[1] || !timingSafeTokenEquals(config.token, match[1])) {
        return jsonResponse(
          {
            ok: false,
            error: {
              code: "UNAUTHORIZED",
              message: "Invalid local adapter Bearer token.",
              isSafeToRetry: false,
            },
          },
          401,
          { "www-authenticate": 'Bearer realm="local-metadata-adapter", error="invalid_token"' },
        );
      }

      const currentMs = now();
      if (currentMs - windowStartMs >= 60_000) {
        windowStartMs = currentMs;
        windowCount = 0;
      }
      windowCount += 1;

      if (windowCount > maxRequestsPerMinute) {
        const retryAfterS = Math.max(1, Math.ceil((60_000 - (currentMs - windowStartMs)) / 1_000));
        return jsonResponse(
          {
            ok: false,
            error: {
              code: "RATE_LIMITED",
              message: "Local metadata adapter rate limit exceeded.",
              isSafeToRetry: true,
              retryAfterS,
            },
          },
          429,
          { "retry-after": String(retryAfterS) },
        );
      }

      if (url.pathname === "/health") {
        if (request.method !== "GET") {
          return jsonResponse(
            {
              ok: false,
              error: {
                code: "METHOD_NOT_ALLOWED",
                message: "Local adapter /health requires GET.",
                isSafeToRetry: false,
              },
            },
            405,
            { allow: "GET" },
          );
        }

        return jsonResponse(
          {
            ok: true,
            service: "local-metadata-adapter",
            track: MCP_PLUGIN_TRACK,
            localAdapter: true,
            bindHost: config.host,
            port: boundPort,
            synthetic: basePort === undefined,
            secretHandling: "none",
          },
          200,
        );
      }

      if (url.pathname === "/mcp") {
        if (request.method !== "POST") {
          return jsonResponse(
            {
              ok: false,
              error: {
                code: "METHOD_NOT_ALLOWED",
                message: "Local adapter /mcp requires POST.",
                isSafeToRetry: false,
              },
            },
            405,
            { allow: "POST" },
          );
        }

        const nowSeconds = Math.floor(currentMs / 1_000);
        const authContext: AuthContext = {
          authenticated: true,
          userId: config.ownerId,
          scopes: new Set(["companion:status:read", "companion:wait:cancel"]),
          issuedAt: nowSeconds,
          expiresAt: nowSeconds + 300,
          ...(config.trustedContext !== undefined ? { trustedContext: config.trustedContext } : {}),
        };

        return await handleMcpPostRequest(request, env, {
          overrideAuthContext: authContext,
          idempotencyStore,
          nowSeconds: () => Math.floor(now() / 1_000),
        });
      }

      return jsonResponse(
        {
          ok: false,
          error: {
            code: "NOT_FOUND",
            message: "Route is not exposed by the local metadata adapter.",
            isSafeToRetry: false,
          },
        },
        404,
      );
    } catch {
      return jsonResponse(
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
  };
}

export function startLocalMetadataAdapter(
  config: LocalMetadataAdapterConfig,
): LocalMetadataAdapterHandle {
  validateLocalMetadataAdapterConfig(config);

  let boundPort = config.port;
  const fetchHandler = createLocalMetadataFetchHandler(config, () => boundPort);

  const server = Bun.serve({
    hostname: config.host,
    port: config.port,
    fetch: fetchHandler,
  });

  boundPort = server.port ?? config.port;
  const formattedHost = config.host === "::1" ? "[::1]" : config.host;

  return {
    host: config.host,
    port: boundPort,
    url: `http://${formattedHost}:${boundPort}`,
    async stop(): Promise<void> {
      await server.stop(true);
    },
  };
}
