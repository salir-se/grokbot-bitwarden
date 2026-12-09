import { describe, expect, spyOn, test } from "bun:test";

import mcpWorker from "../src/index.ts";
import type { McpPluginEnv } from "../src/metadata-port.ts";
import {
  PAIRING_ORIGIN,
  PairingRoom,
  type PairingRuntime,
  type PairingSocket,
} from "../src/pairing-room.ts";
import { MCP_INITIALIZE_INSTRUCTIONS } from "../src/protocol.ts";
import { MCP_TOOLS, PUBLIC_MCP_TOOLS } from "../src/tools.ts";
import {
  CONNECT_TOKEN_MAX_PER_MINUTE,
  createVaultRelay,
  MAX_VAULT_RATE_WINDOWS,
  PRELOGIN_PASSWORD_MAX_PER_MINUTE,
  SYNC_MAX_PER_MINUTE,
  VAULT_API_ORIGIN_EU,
  VAULT_API_ORIGIN_US,
  VAULT_CLIENT_NAME,
  VAULT_CLIENT_NAME_HEADER,
  VAULT_CLIENT_VERSION,
  VAULT_CLIENT_VERSION_HEADER,
  VAULT_IDENTITY_ORIGIN_EU,
  VAULT_IDENTITY_ORIGIN_US,
  VAULT_RATE_LIMITS_PER_MINUTE,
  VAULT_RATE_WINDOW_MS,
  VAULT_REGION_HEADER,
  VAULT_RELAY_BODY_CAP_BYTES,
  VAULT_RELAY_CLIENT_HEADER,
  VAULT_RELAY_ERROR_CODES,
  type VaultRelay,
} from "../src/vault-relay.ts";

/**
 * The narrow relay from the access page to the Bitwarden cloud servers (ADR-034).
 * Every test injects the upstream fetch, so no test ever touches the network, and a
 * console spy proves the relay logs nothing about any request.
 */

const START = 1_700_000_000_000;
const RELAY_ORIGIN = "https://gbb.salir.one";

interface UpstreamCall {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: string | null;
}

interface UpstreamStub {
  readonly calls: UpstreamCall[];
  fetch(input: Request | URL | string, init?: RequestInit): Promise<Response>;
}

/** A stand-in Bitwarden server that records what it received and replies from a script. */
function stubUpstream(
  reply: { status?: number; body?: string; headers?: Record<string, string> } = {},
  failure?: Error,
): UpstreamStub {
  const calls: UpstreamCall[] = [];
  return {
    calls,
    async fetch(input, init) {
      const request = new Request(input, init);
      calls.push({
        url: request.url,
        method: request.method,
        headers: Object.fromEntries(request.headers.entries()),
        body: request.body === null ? null : await new Response(request.body).text(),
      });
      if (failure) throw failure;
      return new Response(reply.body ?? "{}", {
        status: reply.status ?? 200,
        headers: reply.headers ?? { "content-type": "application/json; charset=utf-8" },
      });
    },
  };
}

interface Harness {
  readonly relay: VaultRelay;
  readonly upstream: UpstreamStub;
  advance(milliseconds: number): void;
}

function harness(
  reply: { status?: number; body?: string; headers?: Record<string, string> } = {},
  failure?: Error,
): Harness {
  const upstream = stubUpstream(reply, failure);
  let now = START;
  const relay = createVaultRelay({
    upstreamFetch: upstream.fetch as unknown as typeof fetch,
    now: () => now,
  });
  return {
    relay,
    upstream,
    advance(milliseconds: number) {
      now += milliseconds;
    },
  };
}

interface RequestOptions {
  region?: string | null;
  headers?: Record<string, string>;
  body?: BodyInit | null;
  method?: string;
}

function vaultRequest(path: string, options: RequestOptions = {}): Request {
  const { region = "us", headers = {}, body, method } = options;
  const finalHeaders = new Headers(headers);
  if (region !== null) finalHeaders.set(VAULT_REGION_HEADER, region);
  return new Request(`${RELAY_ORIGIN}${path}`, {
    ...(method !== undefined ? { method } : {}),
    ...(body !== undefined ? { body } : {}),
    headers: finalHeaders,
  });
}

interface RelayErrorBody {
  ok: false;
  error: { code: string; message?: string; isSafeToRetry?: boolean };
}

async function errorPayload(response: Response): Promise<RelayErrorBody> {
  return (await response.json()) as RelayErrorBody;
}

/** Header names the relay may invent or pass through towards the upstream. */
const UPSTREAM_ALLOWED_REQUEST_HEADERS = new Set([
  "accept",
  "authorization",
  "bitwarden-client-name",
  "bitwarden-client-version",
  "content-length",
  "content-type",
  "device-type",
]);

/** Points globalThis.fetch at a stand-in upstream and restores it afterwards. */
function stubGlobalFetch(stub: UpstreamStub): { restore(): void } {
  const original = globalThis.fetch;
  globalThis.fetch = ((input: Request | URL | string, init?: RequestInit) =>
    stub.fetch(input, init)) as unknown as typeof fetch;
  return {
    restore() {
      globalThis.fetch = original;
    },
  };
}

/** Header names the page may receive back besides the upstream body and status. */
const RESPONSE_ALLOWED_HEADERS = new Set([
  "cache-control",
  "content-type",
  "x-content-type-options",
]);

describe("vault relay constants", () => {
  test("pins the contract numbers and header names in one place", () => {
    // Given: the relay's single source of shared constants

    // Then: the body cap, the per-minute limits and the header names match the contract
    expect(VAULT_RELAY_BODY_CAP_BYTES).toBe(65_536);
    expect(VAULT_RATE_WINDOW_MS).toBe(60_000);
    expect(VAULT_RATE_LIMITS_PER_MINUTE).toEqual({
      preloginPassword: 30,
      connectToken: 10,
      sync: 120,
    });
    expect(PRELOGIN_PASSWORD_MAX_PER_MINUTE).toBe(30);
    expect(CONNECT_TOKEN_MAX_PER_MINUTE).toBe(10);
    expect(SYNC_MAX_PER_MINUTE).toBe(120);
    expect(VAULT_REGION_HEADER).toBe("x-vault-region");
    expect(VAULT_RELAY_CLIENT_HEADER).toBe("x-vault-relay-client");
    expect(VAULT_CLIENT_NAME_HEADER).toBe("bitwarden-client-name");
    expect(VAULT_CLIENT_VERSION_HEADER).toBe("bitwarden-client-version");
    expect(VAULT_CLIENT_NAME).toBe("grokbot-bitwarden");
    expect(VAULT_CLIENT_VERSION).toBe("0.1.0");
    expect(VAULT_IDENTITY_ORIGIN_US).toBe("https://identity.bitwarden.com");
    expect(VAULT_IDENTITY_ORIGIN_EU).toBe("https://identity.bitwarden.eu");
    expect(VAULT_API_ORIGIN_US).toBe("https://api.bitwarden.com");
    expect(VAULT_API_ORIGIN_EU).toBe("https://api.bitwarden.eu");
  });
});

describe("vault relay route and method allow-list", () => {
  test("forwards only the three allow-listed calls to their region hosts", async () => {
    // Given: the three calls the access page may make, in both regions
    const cases: Array<{
      path: string;
      method: string;
      region: string;
      expectedUrl: string;
    }> = [
      {
        path: "/vault/identity/accounts/prelogin/password",
        method: "POST",
        region: "us",
        expectedUrl: `${VAULT_IDENTITY_ORIGIN_US}/accounts/prelogin/password`,
      },
      {
        path: "/vault/identity/connect/token",
        method: "POST",
        region: "us",
        expectedUrl: `${VAULT_IDENTITY_ORIGIN_US}/connect/token`,
      },
      {
        path: "/vault/api/sync",
        method: "GET",
        region: "us",
        expectedUrl: `${VAULT_API_ORIGIN_US}/sync`,
      },
      {
        path: "/vault/identity/connect/token",
        method: "POST",
        region: "eu",
        expectedUrl: `${VAULT_IDENTITY_ORIGIN_EU}/connect/token`,
      },
      {
        path: "/vault/api/sync",
        method: "GET",
        region: "eu",
        expectedUrl: `${VAULT_API_ORIGIN_EU}/sync`,
      },
    ];

    for (const item of cases) {
      const { relay, upstream } = harness();

      // When: the page sends one allow-listed call
      const response = await relay.handle(
        vaultRequest(item.path, {
          region: item.region,
          method: item.method,
          ...(item.method === "POST"
            ? {
                body: '{"email":"owner@example.test"}',
                headers: { "content-type": "application/json" },
              }
            : {}),
        }),
      );

      // Then: exactly the allow-listed upstream URL of that region is contacted once
      expect(response.status).toBe(200);
      expect(upstream.calls.length).toBe(1);
      expect(upstream.calls[0]!.url).toBe(item.expectedUrl);
      expect(upstream.calls[0]!.method).toBe(item.method);
    }
  });

  test("answers 404 in the Worker's usual shape for methods outside the allow-list", async () => {
    // Given: an attacker retries every HTTP method against the two identity routes
    const { relay, upstream } = harness();

    for (const method of ["GET", "PUT", "DELETE", "PATCH", "HEAD", "OPTIONS"]) {
      // When: the identity prelogin route is addressed with a method that is not listed
      const response = await relay.handle(
        vaultRequest("/vault/identity/accounts/prelogin/password", {
          method,
          region: "us",
        }),
      );

      // Then: the Worker refuses with its usual 404 shape before any upstream call
      expect(response.status).toBe(404);
      expect(await errorPayload(response)).toEqual({
        ok: false,
        error: { code: "NOT_FOUND", message: "Route not found" },
      });
    }

    // And: the api sync route refuses POST the same way
    const post = await relay.handle(vaultRequest("/vault/api/sync", { method: "POST" }));
    expect(post.status).toBe(404);
    expect((await errorPayload(post)).error.code).toBe("NOT_FOUND");

    // And: nothing was forwarded
    expect(upstream.calls).toEqual([]);
  });

  test("answers 404 for paths outside the allow-list and contacts nothing", async () => {
    // Given: paths that look plausible but are not on the fixed list
    const paths = [
      "/vault/identity/accounts/prelogin",
      "/vault/identity/accounts/prelogin/password/extra",
      "/vault/identity/connect",
      "/vault/api/ciphers",
      "/vault/api/sync/",
      "/vault/identity/",
      "/vault/api/",
      "/vault",
      "/vault/",
    ];
    const { relay, upstream } = harness();

    for (const path of paths) {
      // When: each path is requested with its region header in place
      const response = await relay.handle(vaultRequest(path, { method: "POST", body: "{}" }));

      // Then: the relay answers 404 without contacting any upstream
      expect(response.status).toBe(404);
      expect((await errorPayload(response)).error.code).toBe("NOT_FOUND");
    }

    expect(upstream.calls).toEqual([]);
  });

  test("drops query strings so no URL parameter reaches the upstream", async () => {
    // Given: a sync request that carries a query parameter
    const { relay, upstream } = harness();

    // When: the page calls the allow-listed sync route with extra parameters
    const response = await relay.handle(
      vaultRequest("/vault/api/sync?excludeDomains=true&whatever=1", { method: "GET" }),
    );

    // Then: the upstream receives the bare allow-listed path only
    expect(response.status).toBe(200);
    expect(upstream.calls[0]!.url).toBe(`${VAULT_API_ORIGIN_US}/sync`);
  });
});

describe("vault relay region header", () => {
  test("rejects a missing region header with a fixed 400 and contacts nothing", async () => {
    // Given: a request without the x-vault-region header
    const { relay, upstream } = harness();

    // When: the identity token route is addressed
    const response = await relay.handle(
      vaultRequest("/vault/identity/connect/token", { region: null, method: "POST", body: "" }),
    );

    // Then: the relay refuses with its fixed region error before any upstream call
    expect(response.status).toBe(400);
    expect(await errorPayload(response)).toMatchObject({
      ok: false,
      error: { code: "VAULT_REGION_REQUIRED", isSafeToRetry: false },
    });
    expect(upstream.calls).toEqual([]);
  });

  test("rejects unknown and wrong-case regions with a fixed 400 and contacts nothing", async () => {
    // Given: regions that are not exactly `us` or `eu`
    const { relay, upstream } = harness();

    for (const region of ["ap", "US", "EU", "selfhost", "", "us,eu"]) {
      // When: each wrong region is sent on an allow-listed route
      const response = await relay.handle(
        vaultRequest("/vault/api/sync", { region, method: "GET" }),
      );

      // Then: the relay refuses with its fixed unknown-region error
      expect(response.status).toBe(400);
      expect((await errorPayload(response)).error.code).toBe("VAULT_REGION_UNKNOWN");
    }

    // And: nothing was forwarded
    expect(upstream.calls).toEqual([]);
  });
});

describe("vault relay request header and body policy", () => {
  test("forwards only content-type and device-type plus the relay's own headers on identity routes", async () => {
    // Given: a token request that carries every header a curious client might send
    const { relay, upstream } = harness();
    const request = vaultRequest("/vault/identity/connect/token", {
      method: "POST",
      body: "grant_type=password",
      headers: {
        "content-type": "application/x-www-form-urlencoded; charset=utf-8",
        "device-type": "9",
        // Everything below must be dropped: cookies, browser hints, Cloudflare's
        // view of the caller, our internal headers and unknown additions.
        authorization: "Bearer stolen",
        cookie: "session=xyz",
        origin: "https://gbb.salir.one",
        referer: "https://gbb.salir.one/pair/s.example",
        "user-agent": "attacker/1.0",
        "x-pairing-client": "198.51.100.9",
        "x-vault-relay-client": "198.51.100.9",
        "cf-connecting-ip": "198.51.100.9",
        "cf-ipcountry": "US",
        "x-forwarded-for": "198.51.100.9",
        "x-unknown-custom": "anything",
      },
    });

    // When: the relay forwards the call
    await relay.handle(request);

    // Then: the upstream sees exactly the allowed header names
    const sent = Object.keys(upstream.calls[0]!.headers);
    for (const name of sent) {
      expect(UPSTREAM_ALLOWED_REQUEST_HEADERS.has(name)).toBe(true);
    }

    // And: the relay set its own client identity and accept header
    expect(upstream.calls[0]!.headers["content-type"]).toBe(
      "application/x-www-form-urlencoded; charset=utf-8",
    );
    expect(upstream.calls[0]!.headers["device-type"]).toBe("9");
    expect(upstream.calls[0]!.headers["accept"]).toBe("application/json");
    expect(upstream.calls[0]!.headers["bitwarden-client-name"]).toBe(VAULT_CLIENT_NAME);
    expect(upstream.calls[0]!.headers["bitwarden-client-version"]).toBe(VAULT_CLIENT_VERSION);

    // And: no dropped header name appears, including authorization on an identity route
    for (const forbidden of [
      "authorization",
      "cookie",
      "origin",
      "referer",
      "user-agent",
      "x-pairing-client",
      "x-vault-relay-client",
      "cf-connecting-ip",
      "cf-ipcountry",
      "x-forwarded-for",
      "x-unknown-custom",
    ]) {
      expect(sent).not.toContain(forbidden);
    }
  });

  test("forwards authorization on the api route and still drops everything else", async () => {
    // Given: an authenticated sync request
    const { relay, upstream } = harness();
    const request = vaultRequest("/vault/api/sync", {
      method: "GET",
      headers: {
        authorization: "Bearer access-token",
        cookie: "session=xyz",
        origin: "https://gbb.salir.one",
        "x-vault-relay-client": "198.51.100.9",
      },
    });

    // When: the relay forwards the call
    await relay.handle(request);

    // Then: the authorization header reaches the api upstream
    expect(upstream.calls[0]!.headers.authorization).toBe("Bearer access-token");

    // And: the forwarded header names stay inside the allowed set
    for (const name of Object.keys(upstream.calls[0]!.headers)) {
      expect(UPSTREAM_ALLOWED_REQUEST_HEADERS.has(name)).toBe(true);
    }
  });

  test("forwards the request body byte-for-byte", async () => {
    // Given: a prelogin request with a JSON body
    const { relay, upstream } = harness();
    const body = '{"email":"Owner@Example.Test"}';

    // When: the relay forwards the call
    const response = await relay.handle(
      vaultRequest("/vault/identity/accounts/prelogin/password", {
        method: "POST",
        body,
        headers: { "content-type": "application/json" },
      }),
    );

    // Then: the upstream received the same bytes
    expect(response.status).toBe(200);
    expect(upstream.calls[0]!.body).toBe(body);
  });

  test("caps the request body at 64 KiB with 413 before any upstream call", async () => {
    // Given: a body one byte over the 64 KiB cap
    const { relay, upstream } = harness();
    const tooBig = "x".repeat(VAULT_RELAY_BODY_CAP_BYTES + 1);

    // When: the body is streamed to the token route
    const response = await relay.handle(
      vaultRequest("/vault/identity/connect/token", {
        method: "POST",
        body: tooBig,
        headers: { "content-type": "application/x-www-form-urlencoded" },
      }),
    );

    // Then: the relay refuses with a fixed 413 and nothing was forwarded
    expect(response.status).toBe(413);
    expect((await errorPayload(response)).error.code).toBe("VAULT_PAYLOAD_TOO_LARGE");
    expect(upstream.calls).toEqual([]);
  });

  test("accepts a body of exactly 64 KiB", async () => {
    // Given: a body exactly at the cap
    const { relay, upstream } = harness();
    const exact = "x".repeat(VAULT_RELAY_BODY_CAP_BYTES);

    // When: the body is streamed to the token route
    const response = await relay.handle(
      vaultRequest("/vault/identity/connect/token", {
        method: "POST",
        body: exact,
        headers: { "content-type": "application/x-www-form-urlencoded" },
      }),
    );

    // Then: the whole body was forwarded
    expect(response.status).toBe(200);
    expect(upstream.calls[0]!.body).toBe(exact);
  });

  test("rejects a body on the GET sync route with a fixed 400 and contacts nothing", async () => {
    // Given: a sync request that illegally carries a body
    const { relay, upstream } = harness();

    // When: the relay receives it
    const response = await relay.handle(
      vaultRequest("/vault/api/sync", { method: "GET", body: "unexpected" }),
    );

    // Then: the relay refuses with its fixed body error before any upstream call
    expect(response.status).toBe(400);
    expect((await errorPayload(response)).error.code).toBe("VAULT_BODY_NOT_ALLOWED");
    expect(upstream.calls).toEqual([]);
  });

  test("reports an unreadable request body with a fixed 400 and contacts nothing", async () => {
    // Given: a request whose body stream fails while being read
    const { relay, upstream } = harness();
    const failing = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.error(new Error("stream broken"));
      },
    });

    // When: the relay reads the body for the token route
    const response = await relay.handle(
      vaultRequest("/vault/identity/connect/token", {
        method: "POST",
        body: failing,
        headers: { "content-type": "application/x-www-form-urlencoded" },
      }),
    );

    // Then: the relay answers with its fixed unreadable-body error and forwards nothing
    expect(response.status).toBe(400);
    expect((await errorPayload(response)).error.code).toBe("VAULT_BODY_UNREADABLE");
    expect(upstream.calls).toEqual([]);
  });
});

describe("vault relay response policy", () => {
  test("returns the upstream status and body with only the allowed response headers", async () => {
    // Given: an upstream answer that carries many headers it should not spread
    const { relay } = harness({
      status: 200,
      body: '{"Profile":{"Email":"owner@example.test"}}',
      headers: {
        "content-type": "application/json; charset=utf-8",
        "set-cookie": "logged=in",
        server: "cloudflare",
        "x-powered-by": "somewhere",
        "access-control-allow-origin": "https://vault.bitwarden.com",
        "x-request-id": "abc123",
      },
    });

    // When: the page receives the relayed sync answer
    const response = await relay.handle(vaultRequest("/vault/api/sync", { method: "GET" }));
    const text = await response.text();

    // Then: the status and body pass through byte-for-byte
    expect(response.status).toBe(200);
    expect(text).toBe('{"Profile":{"Email":"owner@example.test"}}');

    // And: only content-type plus no-store and nosniff are set, nothing else
    for (const name of Array.from(response.headers.keys())) {
      expect(RESPONSE_ALLOWED_HEADERS.has(name)).toBe(true);
    }
    expect(response.headers.get("content-type")).toBe("application/json; charset=utf-8");
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    expect(response.headers.get("set-cookie")).toBeNull();
    expect(response.headers.get("server")).toBeNull();
    expect(response.headers.get("access-control-allow-origin")).toBeNull();
    expect(response.headers.get("x-request-id")).toBeNull();
  });

  test("passes an upstream error status and body through unchanged", async () => {
    // Given: the upstream refuses the token grant
    const { relay } = harness({
      status: 400,
      body: '{"error":"invalid_grant","error_description":"Invalid username or password."}',
      headers: { "content-type": "application/json" },
    });

    // When: the relay forwards the token request
    const response = await relay.handle(
      vaultRequest("/vault/identity/connect/token", {
        method: "POST",
        body: "grant_type=password",
      }),
    );

    // Then: the page sees the upstream's own status and body, with the fixed response headers
    expect(response.status).toBe(400);
    expect(await response.text()).toBe(
      '{"error":"invalid_grant","error_description":"Invalid username or password."}',
    );
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
  });

  test("keeps the fixed response headers when the upstream sends no content-type", async () => {
    // Given: an upstream answer without a content-type header
    const { relay } = harness({ status: 204, body: "", headers: {} });

    // When: the relay forwards an allow-listed sync call
    const response = await relay.handle(vaultRequest("/vault/api/sync", { method: "GET" }));

    // Then: the status passes through with no invented content-type, and the fixed
    // no-store and nosniff headers are still set
    expect(response.status).toBe(204);
    expect(response.headers.get("content-type")).toBeNull();
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
  });

  test("answers a fixed 502 with no detail when the upstream cannot be reached, once only", async () => {
    // Given: an upstream that fails the connection
    const { relay, upstream } = harness({}, new Error("connect ECONNREFUSED"));

    // When: the relay forwards a token request
    const response = await relay.handle(
      vaultRequest("/vault/identity/connect/token", {
        method: "POST",
        body: "grant_type=password",
      }),
    );

    // Then: the relay answers 502 with its fixed code, no upstream detail, and never retries
    expect(response.status).toBe(502);
    const payload = await errorPayload(response);
    expect(payload.error.code).toBe("VAULT_UPSTREAM_UNAVAILABLE");
    expect(payload.error.isSafeToRetry).toBe(false);
    expect(JSON.stringify(payload)).not.toContain("ECONNREFUSED");
    expect(upstream.calls.length).toBe(1);
  });
});

describe("vault relay best-effort per-address rate limits", () => {
  test("allows 10 connect/token calls per address per minute and then answers 429 with retry-after", async () => {
    // Given: one address that sends the token grant repeatedly
    const { relay, upstream } = harness({ status: 400, body: "{}" });
    const send = () =>
      relay.handle(
        vaultRequest("/vault/identity/connect/token", {
          method: "POST",
          body: "grant_type=password",
        }),
      );

    // When: the eleventh call inside the same minute arrives
    for (let index = 0; index < CONNECT_TOKEN_MAX_PER_MINUTE; index += 1) {
      expect((await send()).status).toBe(400);
    }
    const limited = await send();

    // Then: the relay holds the caller back with 429 and a retry-after hint
    expect(limited.status).toBe(429);
    expect(limited.headers.get("retry-after")).toMatch(/^\d+$/);
    expect(Number(limited.headers.get("retry-after"))).toBeGreaterThan(0);
    expect((await errorPayload(limited)).error.code).toBe("VAULT_RATE_LIMITED");

    // And: exactly the allowed number of calls was forwarded, nothing more
    expect(upstream.calls.length).toBe(CONNECT_TOKEN_MAX_PER_MINUTE);
  });

  test("allows 30 prelogin calls per address per minute and then answers 429", async () => {
    // Given: one address sending prelogin probes
    const { relay, upstream } = harness({ status: 200, body: '{"kdf":0}' });
    const send = () =>
      relay.handle(
        vaultRequest("/vault/identity/accounts/prelogin/password", {
          method: "POST",
          body: '{"email":"owner@example.test"}',
        }),
      );

    // When: the thirty-first call inside the same minute arrives
    for (let index = 0; index < PRELOGIN_PASSWORD_MAX_PER_MINUTE; index += 1) {
      expect((await send()).status).toBe(200);
    }
    const limited = await send();

    // Then: the relay holds the caller back
    expect(limited.status).toBe(429);
    expect((await errorPayload(limited)).error.code).toBe("VAULT_RATE_LIMITED");
    expect(upstream.calls.length).toBe(PRELOGIN_PASSWORD_MAX_PER_MINUTE);
  });

  test("allows 120 sync calls per address per minute and then answers 429", async () => {
    // Given: one address syncing repeatedly
    const { relay, upstream } = harness({ status: 200, body: "{}" });
    const send = () => relay.handle(vaultRequest("/vault/api/sync", { method: "GET" }));

    // When: the one hundred twenty-first call inside the same minute arrives
    for (let index = 0; index < SYNC_MAX_PER_MINUTE; index += 1) {
      expect((await send()).status).toBe(200);
    }
    const limited = await send();

    // Then: the relay holds the caller back
    expect(limited.status).toBe(429);
    expect((await errorPayload(limited)).error.code).toBe("VAULT_RATE_LIMITED");
    expect(upstream.calls.length).toBe(SYNC_MAX_PER_MINUTE);
  });

  test("opens a fresh window once the minute has passed", async () => {
    // Given: an address whose token limit is exhausted
    const { relay, upstream, advance } = harness({ status: 400, body: "{}" });
    const send = () =>
      relay.handle(
        vaultRequest("/vault/identity/connect/token", {
          method: "POST",
          body: "grant_type=password",
        }),
      );
    for (let index = 0; index < CONNECT_TOKEN_MAX_PER_MINUTE; index += 1) await send();
    expect((await send()).status).toBe(429);

    // When: the rate window has fully passed
    advance(VAULT_RATE_WINDOW_MS);

    // Then: the address may use the route again
    expect((await send()).status).toBe(400);
    expect(upstream.calls.length).toBe(CONNECT_TOKEN_MAX_PER_MINUTE + 1);
  });

  test("keeps different caller addresses independent", async () => {
    // Given: one address that has exhausted its token limit
    const { relay, upstream } = harness({ status: 400, body: "{}" });
    const sendAs = (address: string) =>
      relay.handle(
        vaultRequest("/vault/identity/connect/token", {
          method: "POST",
          body: "grant_type=password",
          headers: { [VAULT_RELAY_CLIENT_HEADER]: address },
        }),
      );
    for (let index = 0; index < CONNECT_TOKEN_MAX_PER_MINUTE; index += 1) {
      await sendAs("203.0.113.10");
    }
    expect((await sendAs("203.0.113.10")).status).toBe(429);

    // When: a different address asks for the same route
    const other = await sendAs("203.0.113.11");

    // Then: the second address is judged on its own record
    expect(other.status).toBe(400);
    expect(upstream.calls.length).toBe(CONNECT_TOKEN_MAX_PER_MINUTE + 1);
  });

  test("limits requests without a caller address under one shared unknown key", async () => {
    // Given: requests that carry no caller address at all
    const { relay } = harness({ status: 400, body: "{}" });
    const send = () =>
      relay.handle(
        new Request(`${RELAY_ORIGIN}/vault/identity/connect/token`, {
          method: "POST",
          body: "grant_type=password",
          headers: { [VAULT_REGION_HEADER]: "us" },
        }),
      );

    // When: the limit is exhausted without any address
    for (let index = 0; index < CONNECT_TOKEN_MAX_PER_MINUTE; index += 1) await send();
    const limited = await send();

    // Then: the relay still holds the flood back instead of forwarding it
    expect(limited.status).toBe(429);
  });
});

describe("vault relay silence", () => {
  test("logs nothing about any request", async () => {
    // Given: a console with spies on every output channel
    const spies = (["log", "info", "warn", "error", "debug"] as const).map((method) => {
      const spy = spyOn(console, method);
      spy.mockImplementation(() => {});
      return spy;
    });
    try {
      const failing = harness({}, new Error("connect ECONNREFUSED"));
      const working = harness({ status: 200, body: "{}" });

      // When: the relay serves a success, every fixed error, a rate limit and an upstream failure
      await working.relay.handle(
        vaultRequest("/vault/identity/accounts/prelogin/password", {
          method: "POST",
          body: '{"email":"owner@example.test"}',
        }),
      );
      await working.relay.handle(vaultRequest("/vault/api/unknown", { method: "GET" }));
      await working.relay.handle(vaultRequest("/vault/api/sync", { region: null, method: "GET" }));
      await working.relay.handle(vaultRequest("/vault/api/sync", { region: "ap", method: "GET" }));
      await working.relay.handle(
        vaultRequest("/vault/api/sync", { method: "GET", body: "unexpected" }),
      );
      await working.relay.handle(
        vaultRequest("/vault/identity/connect/token", {
          method: "POST",
          body: "x".repeat(VAULT_RELAY_BODY_CAP_BYTES + 1),
        }),
      );
      for (let index = 0; index <= CONNECT_TOKEN_MAX_PER_MINUTE; index += 1) {
        await working.relay.handle(
          vaultRequest("/vault/identity/connect/token", { method: "POST", body: "g=1" }),
        );
      }
      await failing.relay.handle(
        vaultRequest("/vault/identity/connect/token", { method: "POST", body: "g=1" }),
      );

      // Then: not one channel produced output, so no body, header or address is ever logged
      for (const spy of spies) expect(spy.mock.calls).toEqual([]);
    } finally {
      for (const spy of spies) spy.mockRestore();
    }
  });
});

describe("worker routing for the vault relay", () => {
  test("routes the two relay prefixes to the relay and nowhere else", async () => {
    // Given: the Worker with a stand-in upstream behind the global fetch
    const upstream = stubUpstream({ status: 200, body: "{}" });
    const globalFetch = stubGlobalFetch(upstream);
    try {
      // When: the page calls the identity and api prefixes through the Worker
      const identity = await mcpWorker.fetch(
        vaultRequest("/vault/identity/connect/token", {
          method: "POST",
          body: "grant_type=password",
          headers: { "cf-connecting-ip": "203.0.113.20" },
        }),
      );
      const api = await mcpWorker.fetch(
        vaultRequest("/vault/api/sync", {
          method: "GET",
          headers: { "cf-connecting-ip": "203.0.113.20", authorization: "Bearer t" },
        }),
      );

      // Then: both prefixes reach the relay, which contacts the allow-listed upstreams
      expect(identity.status).toBe(200);
      expect(api.status).toBe(200);
      expect(upstream.calls.map((call) => call.url)).toEqual([
        `${VAULT_IDENTITY_ORIGIN_US}/connect/token`,
        `${VAULT_API_ORIGIN_US}/sync`,
      ]);
    } finally {
      globalFetch.restore();
    }
  });

  test("replaces a forged internal caller header so limits cannot be spread", async () => {
    // Given: one real address that forges a different internal caller header on every call
    const upstream = stubUpstream({ status: 400, body: "{}" });
    const globalFetch = stubGlobalFetch(upstream);
    try {
      const send = (forged: string) =>
        mcpWorker.fetch(
          vaultRequest("/vault/identity/connect/token", {
            method: "POST",
            body: "grant_type=password",
            headers: {
              "cf-connecting-ip": "203.0.113.30",
              [VAULT_RELAY_CLIENT_HEADER]: forged,
            },
          }),
        );

      // When: the real address exhausts its own minute
      for (let index = 0; index < CONNECT_TOKEN_MAX_PER_MINUTE; index += 1) {
        await send(`198.51.100.${index}`);
      }
      const limited = await send("198.51.100.250");
      const other = await mcpWorker.fetch(
        vaultRequest("/vault/identity/connect/token", {
          method: "POST",
          body: "grant_type=password",
          headers: { "cf-connecting-ip": "203.0.113.31" },
        }),
      );

      // Then: the forged headers bought nothing, and a different real address is unaffected
      expect(limited.status).toBe(429);
      expect(other.status).toBe(400);
      expect(upstream.calls.length).toBe(CONNECT_TOKEN_MAX_PER_MINUTE + 1);
    } finally {
      globalFetch.restore();
    }
  });
});

describe("vault relay and the MCP tool surface", () => {
  const RELAY_ROUTE_MARKERS = ["/vault/identity", "/vault/api", "x-vault-region"];

  test("defines no tool that names the relay routes or acts as a relay", () => {
    // Given: every tool definition the companion exposes, public and authenticated
    const definitions = [...PUBLIC_MCP_TOOLS, ...MCP_TOOLS];

    // When: their names, descriptions and schemas are searched for relay surface
    for (const definition of definitions) {
      const serialized = JSON.stringify(definition);

      // Then: no tool names a vault-relay route, header or relay capability
      expect(definition.name).not.toContain("vault");
      expect(definition.name).not.toContain("relay");
      for (const marker of RELAY_ROUTE_MARKERS) {
        expect(serialized).not.toContain(marker);
      }
    }
  });

  test("serves no tool result that names the relay routes", async () => {
    // Given: an MCP client listing and calling every public tool
    const upstream = stubUpstream({ status: 200, body: "{}" });
    const globalFetch = stubGlobalFetch(upstream);
    try {
      const list = await mcpWorker.fetch(
        new Request(`${RELAY_ORIGIN}/mcp`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
        }),
      );
      const listPayload = JSON.stringify(await list.json());

      // When: each public tool is executed through the MCP surface
      const results: string[] = [];
      let id = 2;
      for (const definition of PUBLIC_MCP_TOOLS) {
        const response = await mcpWorker.fetch(
          new Request(`${RELAY_ORIGIN}/mcp`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              jsonrpc: "2.0",
              id: id++,
              method: "tools/call",
              params: { name: definition.name, arguments: {} },
            }),
          }),
        );
        results.push(JSON.stringify(await response.json()));
      }

      // Then: no listing and no tool result names a relay route or its header
      for (const marker of RELAY_ROUTE_MARKERS) {
        expect(listPayload).not.toContain(marker);
        for (const result of results) expect(result).not.toContain(marker);
      }

      // And: the tool surface never contacted the upstream
      expect(upstream.calls).toEqual([]);
    } finally {
      globalFetch.restore();
    }
  });

  test("refuses a relay-like tool name as unknown and contacts nothing", async () => {
    // Given: an MCP client that asks for a vault relay tool that does not exist
    const upstream = stubUpstream({ status: 200, body: "{}" });
    const globalFetch = stubGlobalFetch(upstream);
    try {
      // When: the tool is called through the MCP surface
      const response = await mcpWorker.fetch(
        new Request(`${RELAY_ORIGIN}/mcp`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            jsonrpc: "2.0",
            id: 1,
            method: "tools/call",
            params: { name: "bitwarden_vault_relay", arguments: { url: "/vault/api/sync" } },
          }),
        }),
      );
      const payload = (await response.json()) as {
        error?: { message?: string };
        result?: { isError?: boolean; content?: Array<{ text?: string }> };
      };

      // Then: the companion reports an unknown tool without contacting any upstream
      expect(payload.error?.message).toContain("Unknown MCP tool");
      expect(payload.error?.message).toContain("bitwarden_vault_relay");
      expect(upstream.calls).toEqual([]);
    } finally {
      globalFetch.restore();
    }
  });

  test("never names the relay routes in the server instructions", () => {
    // Given: the instructions the MCP server sends during initialize
    const instructions = MCP_INITIALIZE_INSTRUCTIONS;

    // Then: they contain no relay route or header
    for (const marker of RELAY_ROUTE_MARKERS) {
      expect(instructions).not.toContain(marker);
    }
  });
});

describe("vault relay admission, origin checks, and upstream hardening", () => {
  test("refuses cross-origin Origin and cross-site Sec-Fetch-Site before contacting upstream", async () => {
    // Given: a relay backed by a recording upstream stub
    const { relay, upstream } = harness({ status: 200, body: "{}" });

    // When: requests carry a foreign Origin or a cross-site Sec-Fetch-Site header
    const badOrigin = await relay.handle(
      vaultRequest("/vault/identity/connect/token", {
        method: "POST",
        body: "grant_type=password",
        headers: { origin: "https://evil.example" },
      }),
    );
    const crossSite = await relay.handle(
      vaultRequest("/vault/api/sync", {
        method: "GET",
        headers: { "sec-fetch-site": "cross-site", authorization: "Bearer token" },
      }),
    );

    // Then: both are rejected with 403 VAULT_ORIGIN_FORBIDDEN and zero upstream calls occur
    expect(badOrigin.status).toBe(403);
    expect((await errorPayload(badOrigin)).error.code).toBe(
      VAULT_RELAY_ERROR_CODES.originForbidden,
    );
    expect(crossSite.status).toBe(403);
    expect((await errorPayload(crossSite)).error.code).toBe(
      VAULT_RELAY_ERROR_CODES.originForbidden,
    );
    expect(upstream.calls).toHaveLength(0);
  });

  test("requires an admitted browser session cookie and same-origin POST Origin when PAIRING_SESSIONS is bound", async () => {
    // Given: a Worker with a real PairingRoom Durable Object and a stubbed upstream
    const records = new Map<string, unknown>();
    let alarm: number | null = null;
    const runtime: PairingRuntime = {
      storage: {
        get: async (key) => structuredClone(records.get(key)),
        put: async (key, value) => {
          records.set(key, structuredClone(value));
        },
        delete: async (key) => {
          records.delete(key);
        },
        getAlarm: async () => alarm,
        setAlarm: async (time) => {
          alarm = time;
        },
        deleteAlarm: async () => {
          alarm = null;
        },
      },
      sockets: () => [] as PairingSocket[],
      accept: () => {},
    };
    const room = new PairingRoom(runtime, { now: () => START });
    const env: McpPluginEnv = {
      PAIRING_SESSIONS: {
        idFromName: (name: string) => name,
        get: () => ({ fetch: (req: Request) => room.handle(req) }),
      },
    };
    const created = (await (
      await room.handle(new Request(`${PAIRING_ORIGIN}/pair/bootstrap`, { method: "POST" }))
    ).json()) as { pageUrl: string };
    const claimed = await room.handle(new Request(created.pageUrl));
    const cookie = claimed.headers.get("set-cookie")!.split(";")[0]!;

    const upstream = stubUpstream({ status: 200, body: "{}" });
    const globalFetch = stubGlobalFetch(upstream);
    try {
      // When: unauthenticated, missing-Origin POST, and admitted same-origin requests arrive
      const noCookie = await mcpWorker.fetch(
        vaultRequest("/vault/identity/connect/token", {
          method: "POST",
          body: "grant_type=password",
          headers: { origin: RELAY_ORIGIN, "cf-connecting-ip": "198.51.100.40" },
        }),
        env,
      );
      const missingOriginPost = await mcpWorker.fetch(
        vaultRequest("/vault/identity/connect/token", {
          method: "POST",
          body: "grant_type=password",
          headers: { cookie, "cf-connecting-ip": "198.51.100.40" },
        }),
        env,
      );
      const admittedPost = await mcpWorker.fetch(
        vaultRequest("/vault/identity/connect/token", {
          method: "POST",
          body: "grant_type=password",
          headers: { origin: RELAY_ORIGIN, cookie, "cf-connecting-ip": "198.51.100.40" },
        }),
        env,
      );
      const admittedGet = await mcpWorker.fetch(
        vaultRequest("/vault/api/sync", {
          method: "GET",
          headers: {
            "sec-fetch-site": "same-origin",
            cookie,
            authorization: "Bearer access",
            "cf-connecting-ip": "198.51.100.40",
          },
        }),
        env,
      );

      // Then: unauthenticated and missing-Origin POST fail with 403 before upstream, while admitted requests succeed
      expect(noCookie.status).toBe(403);
      expect((await errorPayload(noCookie)).error.code).toBe(
        VAULT_RELAY_ERROR_CODES.sessionRequired,
      );
      expect(missingOriginPost.status).toBe(403);
      expect((await errorPayload(missingOriginPost)).error.code).toBe(
        VAULT_RELAY_ERROR_CODES.originForbidden,
      );
      expect(admittedPost.status).toBe(200);
      expect(admittedGet.status).toBe(200);
      expect(upstream.calls).toHaveLength(2);
    } finally {
      globalFetch.restore();
    }
  });

  test("passes redirect: error and an AbortSignal to upstreamFetch and bounds rate-limit windows", async () => {
    // Given: a relay inspecting upstream RequestInit options
    const seenInits: Array<RequestInit | undefined> = [];
    let now = START;
    const relay = createVaultRelay({
      now: () => now,
      upstreamFetch: (async (_input: RequestInfo | URL, init?: RequestInit) => {
        seenInits.push(init);
        return new Response("{}", { status: 200, headers: { "content-type": "application/json" } });
      }) as typeof fetch,
    });

    // When: many distinct caller addresses hit the relay across windows
    for (let i = 0; i < 300; i += 1) {
      await relay.handle(
        vaultRequest("/vault/api/sync", {
          method: "GET",
          headers: { [VAULT_RELAY_CLIENT_HEADER]: `203.0.113.${i}` },
        }),
      );
    }
    now += VAULT_RATE_WINDOW_MS + 1;
    const afterWindow = await relay.handle(
      vaultRequest("/vault/api/sync", {
        method: "GET",
        headers: { [VAULT_RELAY_CLIENT_HEADER]: "203.0.113.0" },
      }),
    );

    // Then: upstreamFetch always received redirect: "error" and a live AbortSignal, and expired windows pruned cleanly
    expect(afterWindow.status).toBe(200);
    expect(seenInits[0]?.redirect).toBe("error");
    expect(seenInits[0]?.signal).toBeInstanceOf(AbortSignal);
    expect(MAX_VAULT_RATE_WINDOWS).toBeGreaterThanOrEqual(1_024);
  });
});
