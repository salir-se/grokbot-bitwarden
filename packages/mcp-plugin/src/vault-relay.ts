/**
 * Narrow relay from the access page to the Bitwarden cloud servers (ADR-034).
 *
 * Bitwarden Cloud's CORS allow-list admits only Bitwarden's own origins, so the page at
 * gbb.salir.one cannot call the cloud API from the browser. This relay is the owner-approved,
 * deliberately tiny exception: a fixed path/method allow-list towards exactly two regions,
 * a closed header policy in both directions, best-effort per-address rate limits, and a
 * strict never-store, never-log, never-retry discipline. It is the opposite of an arbitrary
 * HTTP proxy: any path, method, region, header or body outside this contract is refused in
 * the Worker before any upstream call.
 */

export const VAULT_REGION_HEADER = "x-vault-region";
/** Carries the caller address Cloudflare reports from the Worker into the relay. */
export const VAULT_RELAY_CLIENT_HEADER = "x-vault-relay-client";
export const VAULT_CLIENT_NAME_HEADER = "bitwarden-client-name";
export const VAULT_CLIENT_VERSION_HEADER = "bitwarden-client-version";
export const VAULT_CLIENT_NAME = "grokbot-bitwarden";
export const VAULT_CLIENT_VERSION = "0.1.0";

/** Request bodies are capped at 64 KiB; anything larger is refused with 413. */
export const VAULT_RELAY_BODY_CAP_BYTES = 65_536;
export const VAULT_RATE_WINDOW_MS = 60_000;
export const MAX_VAULT_RATE_WINDOWS = 4_096;
export const VAULT_UPSTREAM_TIMEOUT_MS = 15_000;
export const VAULT_RATE_LIMITS_PER_MINUTE = {
  preloginPassword: 30,
  connectToken: 10,
  sync: 120,
} as const;
export const PRELOGIN_PASSWORD_MAX_PER_MINUTE = VAULT_RATE_LIMITS_PER_MINUTE.preloginPassword;
export const CONNECT_TOKEN_MAX_PER_MINUTE = VAULT_RATE_LIMITS_PER_MINUTE.connectToken;
export const SYNC_MAX_PER_MINUTE = VAULT_RATE_LIMITS_PER_MINUTE.sync;

/** Exactly these upstreams exist for this relay; self-hosted vaults are out of scope. */
export const VAULT_IDENTITY_ORIGIN_US = "https://identity.bitwarden.com";
export const VAULT_IDENTITY_ORIGIN_EU = "https://identity.bitwarden.eu";
export const VAULT_API_ORIGIN_US = "https://api.bitwarden.com";
export const VAULT_API_ORIGIN_EU = "https://api.bitwarden.eu";

/** Fixed JSON error codes; every refusal happens before any upstream call it can avoid. */
export const VAULT_RELAY_ERROR_CODES = {
  routeNotFound: "NOT_FOUND",
  regionRequired: "VAULT_REGION_REQUIRED",
  regionUnknown: "VAULT_REGION_UNKNOWN",
  bodyNotAllowed: "VAULT_BODY_NOT_ALLOWED",
  bodyUnreadable: "VAULT_BODY_UNREADABLE",
  payloadTooLarge: "VAULT_PAYLOAD_TOO_LARGE",
  rateLimited: "VAULT_RATE_LIMITED",
  sessionRequired: "VAULT_SESSION_REQUIRED",
  originForbidden: "VAULT_ORIGIN_FORBIDDEN",
  upstreamUnavailable: "VAULT_UPSTREAM_UNAVAILABLE",
} as const;

type VaultRegion = "us" | "eu";

interface VaultRoute {
  readonly name: keyof typeof VAULT_RATE_LIMITS_PER_MINUTE;
  readonly method: "GET" | "POST";
  readonly path: string;
  readonly upstreamPath: string;
  readonly upstream: "identity" | "api";
  readonly forwardsAuthorization: boolean;
  readonly maxPerMinute: number;
}

const ROUTES: readonly VaultRoute[] = [
  {
    name: "preloginPassword",
    method: "POST",
    path: "/vault/identity/accounts/prelogin/password",
    upstreamPath: "accounts/prelogin/password",
    upstream: "identity",
    forwardsAuthorization: false,
    maxPerMinute: PRELOGIN_PASSWORD_MAX_PER_MINUTE,
  },
  {
    name: "connectToken",
    method: "POST",
    path: "/vault/identity/connect/token",
    upstreamPath: "connect/token",
    upstream: "identity",
    forwardsAuthorization: false,
    maxPerMinute: CONNECT_TOKEN_MAX_PER_MINUTE,
  },
  {
    name: "sync",
    method: "GET",
    path: "/vault/api/sync",
    upstreamPath: "sync",
    upstream: "api",
    forwardsAuthorization: true,
    maxPerMinute: SYNC_MAX_PER_MINUTE,
  },
];

const REGION_ORIGINS: Record<VaultRegion, Record<VaultRoute["upstream"], string>> = {
  us: { identity: VAULT_IDENTITY_ORIGIN_US, api: VAULT_API_ORIGIN_US },
  eu: { identity: VAULT_IDENTITY_ORIGIN_EU, api: VAULT_API_ORIGIN_EU },
};

const CACHE_CONTROL_HEADER = "cache-control";
const X_CONTENT_TYPE_OPTIONS_HEADER = "x-content-type-options";
const CACHE_CONTROL_NO_STORE = "no-store";
const X_CONTENT_TYPE_OPTIONS_NOSNIFF = "nosniff";

const SECURITY_RESPONSE_HEADERS: Readonly<Record<string, string>> = {
  [CACHE_CONTROL_HEADER]: CACHE_CONTROL_NO_STORE,
  [X_CONTENT_TYPE_OPTIONS_HEADER]: X_CONTENT_TYPE_OPTIONS_NOSNIFF,
};

export interface VaultRelayOptions {
  /** Injected by tests so no test ever touches the network; defaults to the global fetch. */
  readonly upstreamFetch?: typeof fetch;
  readonly now?: () => number;
  readonly authorize?: (request: Request) => Promise<boolean>;
  readonly upstreamTimeoutMs?: number;
}

export interface VaultRelayHandleOptions {
  readonly authorize?: (request: Request) => Promise<boolean>;
}

export interface VaultRelay {
  handle(request: Request, options?: VaultRelayHandleOptions): Promise<Response>;
}

interface ClientWindow {
  since: number;
  count: number;
}

export function createVaultRelay(options: VaultRelayOptions = {}): VaultRelay {
  const upstreamFetch = options.upstreamFetch ?? ((input, init) => fetch(input, init));
  const now = options.now ?? (() => Date.now());
  const upstreamTimeoutMs = options.upstreamTimeoutMs ?? VAULT_UPSTREAM_TIMEOUT_MS;
  // Best-effort limiter state lives in memory for this isolate only and is never persisted.
  const windows = new Map<string, ClientWindow>();

  function fixedError(
    status: number,
    code: string,
    message: string,
    isSafeToRetry: boolean,
    extraHeaders: Record<string, string> = {},
  ): Response {
    return Response.json(
      { ok: false, error: { code, message, isSafeToRetry } },
      { status, headers: { ...SECURITY_RESPONSE_HEADERS, ...extraHeaders } },
    );
  }

  function routeNotFound(): Response {
    // The Worker's usual 404 shape; used for any path or method outside the allow-list.
    return Response.json(
      {
        ok: false,
        error: { code: VAULT_RELAY_ERROR_CODES.routeNotFound, message: "Route not found" },
      },
      { status: 404, headers: { ...SECURITY_RESPONSE_HEADERS } },
    );
  }

  async function readBoundedBody(
    request: Request,
  ): Promise<{ ok: true; bytes: Uint8Array<ArrayBuffer> } | { ok: false; tooLarge: boolean }> {
    if (!request.body) return { ok: true, bytes: new Uint8Array(0) };
    const reader = request.body.getReader();
    try {
      const chunks: Uint8Array[] = [];
      let length = 0;
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        length += value.byteLength;
        if (length > VAULT_RELAY_BODY_CAP_BYTES) {
          await reader.cancel().catch(() => {});
          return { ok: false, tooLarge: true };
        }
        chunks.push(value);
      }
      const bytes = new Uint8Array(length);
      let offset = 0;
      for (const chunk of chunks) {
        bytes.set(chunk, offset);
        offset += chunk.byteLength;
      }
      return { ok: true, bytes };
    } catch {
      return { ok: false, tooLarge: false };
    } finally {
      reader.releaseLock();
    }
  }

  function rateLimited(waitMs: number): Response {
    const retryAfterSeconds = Math.max(1, Math.ceil(waitMs / 1000));
    return fixedError(
      429,
      VAULT_RELAY_ERROR_CODES.rateLimited,
      "Too many vault requests from this address. Try again later.",
      true,
      { "retry-after": String(retryAfterSeconds) },
    );
  }

  async function handle(
    request: Request,
    handleOptions?: VaultRelayHandleOptions,
  ): Promise<Response> {
    const url = new URL(request.url);

    // 1. Path and method allow-list: anything else is refused before anything else happens.
    const route = ROUTES.find(
      (entry) => entry.method === request.method && entry.path === url.pathname,
    );
    if (!route) return routeNotFound();

    // 2. Region allow-list: exactly `us` or `eu`, nothing else is ever contacted.
    const regionHeader = request.headers.get(VAULT_REGION_HEADER);
    if (regionHeader === null) {
      return fixedError(
        400,
        VAULT_RELAY_ERROR_CODES.regionRequired,
        `The ${VAULT_REGION_HEADER} header is required.`,
        false,
      );
    }
    const region: VaultRegion | null =
      regionHeader === "us" ? "us" : regionHeader === "eu" ? "eu" : null;
    if (region === null) {
      return fixedError(
        400,
        VAULT_RELAY_ERROR_CODES.regionUnknown,
        `The ${VAULT_REGION_HEADER} header must be exactly "us" or "eu".`,
        false,
      );
    }

    // 3. The GET route never carries a body.
    if (request.method === "GET" && request.body !== null) {
      return fixedError(
        400,
        VAULT_RELAY_ERROR_CODES.bodyNotAllowed,
        "The sync route does not accept a request body.",
        false,
      );
    }

    // 4. Best-effort per-address rate limit, keyed by the address the Worker copied from
    //    Cloudflare's view of the caller. In memory per isolate; nothing is persisted.
    const address =
      request.headers.get(VAULT_RELAY_CLIENT_HEADER)?.trim().slice(0, 128) || "unknown";
    const windowKey = `${route.name}|${address}`;
    const current = now();
    const window = windows.get(windowKey);
    if (!window) {
      if (windows.size >= 256) {
        for (const [key, entry] of windows) {
          if (current - entry.since >= VAULT_RATE_WINDOW_MS) {
            windows.delete(key);
          }
        }
      }
      while (windows.size >= MAX_VAULT_RATE_WINDOWS) {
        const oldest = windows.keys().next().value;
        if (oldest === undefined) break;
        windows.delete(oldest);
      }
      windows.set(windowKey, { since: current, count: 0 });
    } else if (current - window.since >= VAULT_RATE_WINDOW_MS) {
      windows.set(windowKey, { since: current, count: 0 });
    }
    const active = windows.get(windowKey)!;
    if (active.count >= route.maxPerMinute) {
      return rateLimited(active.since + VAULT_RATE_WINDOW_MS - current);
    }
    active.count += 1;

    // 5. Read the body with the 64 KiB cap so an oversized body is refused here.
    const body = await readBoundedBody(request);
    if (!body.ok) {
      return body.tooLarge
        ? fixedError(
            413,
            VAULT_RELAY_ERROR_CODES.payloadTooLarge,
            `The request body exceeds the ${VAULT_RELAY_BODY_CAP_BYTES}-byte limit.`,
            false,
          )
        : fixedError(
            400,
            VAULT_RELAY_ERROR_CODES.bodyUnreadable,
            "The request body could not be read.",
            false,
          );
    }

    // 5b. Same-origin and admitted browser-session enforcement before any upstream call.
    const secFetchSite = request.headers.get("sec-fetch-site")?.trim().toLowerCase() ?? "";
    if (secFetchSite !== "" && secFetchSite !== "same-origin") {
      return fixedError(
        403,
        VAULT_RELAY_ERROR_CODES.originForbidden,
        "Cross-site vault requests are forbidden.",
        false,
      );
    }
    const originHeader = request.headers.get("origin")?.trim() ?? "";
    if (originHeader !== "" && originHeader !== url.origin) {
      return fixedError(
        403,
        VAULT_RELAY_ERROR_CODES.originForbidden,
        "Cross-origin vault requests are forbidden.",
        false,
      );
    }
    const authorize = handleOptions?.authorize ?? options.authorize;
    if (authorize) {
      if (request.method === "POST" && originHeader !== url.origin) {
        return fixedError(
          403,
          VAULT_RELAY_ERROR_CODES.originForbidden,
          "Same-origin Origin header is required.",
          false,
        );
      }
      if (!(await authorize(request))) {
        return fixedError(
          403,
          VAULT_RELAY_ERROR_CODES.sessionRequired,
          "An active access-page browser session is required.",
          false,
        );
      }
    }

    // 6. Build the upstream request: a fresh Headers object so every header not on the
    //    allow-list - cookies, origin, cf-*, our internal headers, unknown names - is dropped.
    const upstreamHeaders = new Headers();
    const contentType = request.headers.get("content-type");
    if (contentType !== null) upstreamHeaders.set("content-type", contentType);
    const deviceType = request.headers.get("device-type");
    if (deviceType !== null) upstreamHeaders.set("device-type", deviceType);
    if (route.forwardsAuthorization) {
      const authorization = request.headers.get("authorization");
      if (authorization !== null) upstreamHeaders.set("authorization", authorization);
    }
    upstreamHeaders.set(VAULT_CLIENT_NAME_HEADER, VAULT_CLIENT_NAME);
    upstreamHeaders.set(VAULT_CLIENT_VERSION_HEADER, VAULT_CLIENT_VERSION);
    upstreamHeaders.set("accept", "application/json");

    const origin = REGION_ORIGINS[region][route.upstream];
    const upstreamInit: RequestInit = {
      method: route.method,
      headers: upstreamHeaders,
      // Workers only supports manual or follow. Never forward vault material to a redirect.
      redirect: "manual",
      signal: AbortSignal.timeout(upstreamTimeoutMs),
    };
    if (route.method === "POST") upstreamInit.body = body.bytes;

    // 7. One upstream attempt, never retried. A transport failure becomes a fixed 502.
    let upstreamResponse: Response;
    try {
      upstreamResponse = await upstreamFetch(`${origin}/${route.upstreamPath}`, upstreamInit);
      if (upstreamResponse.status >= 300 && upstreamResponse.status < 400) {
        await upstreamResponse.body?.cancel();
        throw new Error("VAULT_REDIRECT_REFUSED");
      }
    } catch {
      return fixedError(
        502,
        VAULT_RELAY_ERROR_CODES.upstreamUnavailable,
        "The vault upstream could not be reached.",
        false,
      );
    }

    // 8. Back to the page: the upstream status and body, plus content-type, no-store and
    //    nosniff. No other upstream header is passed.
    const responseHeaders = new Headers();
    const upstreamContentType = upstreamResponse.headers.get("content-type");
    if (upstreamContentType !== null) responseHeaders.set("content-type", upstreamContentType);
    responseHeaders.set(CACHE_CONTROL_HEADER, CACHE_CONTROL_NO_STORE);
    responseHeaders.set(X_CONTENT_TYPE_OPTIONS_HEADER, X_CONTENT_TYPE_OPTIONS_NOSNIFF);

    return new Response(upstreamResponse.body, {
      status: upstreamResponse.status,
      headers: responseHeaders,
    });
  }

  return { handle };
}
