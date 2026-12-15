// Outcome test: the public Worker bounds diagnostic input before parsing or reflecting it.
// outcome-flags: these public companion routes have no feature flag.
import { describe, expect, test } from "bun:test";

import worker from "../src/worker.ts";

const MAX_BODY_BYTES = 65_536;
const endpoint = "https://mcp.example.com/mcp";
const ping = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" });
const post = (body: string | ReadableStream<Uint8Array>, headers: Record<string, string> = {}) =>
  worker.fetch(
    new Request(endpoint, {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body,
    }),
  );

describe("public MCP request byte budget", () => {
  test("accepts a complete request exactly at the byte ceiling", async () => {
    // Given: a valid client request padded exactly to the diagnostic input limit
    const body = ping + " ".repeat(MAX_BODY_BYTES - ping.length);

    // When: the public Worker reads the request
    const response = await post(body);

    // Then: the request still completes with its original correlation identifier
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ jsonrpc: "2.0", id: 1, result: {} });
  });

  test.each([" ", "é"])(
    "rejects excess UTF-8 bytes despite a misleading content length",
    async (padding) => {
      // Given: a request over the byte limit, including multibyte text that fits a character-only limit
      const body = JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "ping",
        params: {
          diagnostic: padding.repeat(MAX_BODY_BYTES / (padding === "é" ? 2 : 1)),
        },
      });

      // When: an untrusted client understates its content length
      const response = await post(body, { "content-length": "1" });

      // Then: the Worker refuses the body with a bounded non-reflecting error
      expect(response.status).toBe(413);
      expect((await response.text()).length).toBeLessThan(512);
    },
  );

  test("cancels a chunked body immediately after it crosses the byte ceiling", async () => {
    // Given: an unbounded client upload with no content-length header
    let reads = 0;
    let cancelled = false;
    const body = new ReadableStream<Uint8Array>(
      {
        pull(controller) {
          reads += 1;
          if (reads > 5) throw new Error("The Worker read beyond its input budget");
          controller.enqueue(new Uint8Array(16_384).fill(32));
        },
        cancel() {
          cancelled = true;
        },
      },
      { highWaterMark: 0 },
    );

    // When: the public Worker receives enough chunks to exceed its limit
    const response = await post(body);

    // Then: it rejects without waiting for or buffering the rest of the upload
    expect(response.status).toBe(413);
    expect(cancelled).toBe(true);
    expect(reads).toBe(5);
  });

  test("accepts a ceiling-sized UTF-8 body split inside a multibyte character", async () => {
    // Given: a complete valid request at the byte ceiling, split inside a diagnostic character
    const empty = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping", params: { note: "" } });
    const note = "é".repeat(Math.floor((MAX_BODY_BYTES - empty.length) / 2));
    const text = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping", params: { note } });
    const bytes = new TextEncoder().encode(
      text + " ".repeat(MAX_BODY_BYTES - new TextEncoder().encode(text).length),
    );
    const split = bytes.indexOf(0xc3) + 1;
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(bytes.subarray(0, split));
        controller.enqueue(bytes.subarray(split));
        controller.close();
      },
    });

    // When: the Worker receives the encoded character in separate network chunks
    const response = await post(body);

    // Then: it decodes the complete bounded request without corrupting its text
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ jsonrpc: "2.0", id: 1, result: {} });
  });

  test("preserves the oversized response if upload cancellation itself fails", async () => {
    // Given: an oversized upload whose transport fails during cancellation
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array(MAX_BODY_BYTES + 1));
      },
      cancel() {
        throw new Error("Synthetic cancellation failure");
      },
    });

    // When: the Worker cancels it after detecting the excessive byte count
    const response = await post(body);

    // Then: the client still receives the deterministic oversized-request result
    expect(response.status).toBe(413);
    expect(await response.text()).not.toContain("Synthetic cancellation failure");
  });

  test("classifies a failed body read without reflecting the transport error", async () => {
    // Given: an upload stream that fails with sensitive diagnostic text
    const sensitive = `${"a".repeat(64)}_${"b".repeat(64)}`;
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.error(new Error(sensitive));
      },
    });

    // When: the public Worker attempts to read it
    const response = await post(body);

    // Then: the client receives a fixed malformed-request error instead of an unhandled failure
    expect(response.status).toBe(400);
    expect(await response.text()).not.toContain(sensitive);
  });

  test("rejects non-empty Content-Encoding with 415 before reading the body", async () => {
    // Given: a POST /mcp request claiming gzip encoding with an unreadable stream
    let reads = 0;
    const body = new ReadableStream<Uint8Array>({
      pull() {
        reads += 1;
        throw new Error("Should not stream compressed body");
      },
    });

    // When: the Worker inspects Content-Encoding before streaming
    const response = await post(body, { "content-encoding": "gzip" });

    // Then: it rejects with 415 and security headers without streaming the body
    expect(response.status).toBe(415);
    expect(reads).toBe(0);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
  });

  test("fast-rejects oversized or malformed Content-Length before streaming", async () => {
    // Given: requests with overstated Content-Length > 65536 and malformed Content-Length
    let reads = 0;
    const createUnreadStream = () =>
      new ReadableStream<Uint8Array>({
        pull() {
          reads += 1;
          throw new Error("Stream must not be read");
        },
      });

    // When: Content-Length exceeds 65,536 bytes
    const oversizedRes = await post(createUnreadStream(), { "content-length": "65537" });
    // And: Content-Length is negative, non-numeric, or conflicting
    const badClRes = await post(createUnreadStream(), { "content-length": "10, 20" });
    const negativeClRes = await post(createUnreadStream(), { "content-length": "-5" });

    // Then: all fail before reading chunks with deterministic status and security headers
    expect(oversizedRes.status).toBe(413);
    expect(badClRes.status).toBe(400);
    expect(negativeClRes.status).toBe(400);
    expect(reads).toBe(0);
    for (const res of [oversizedRes, badClRes, negativeClRes]) {
      expect(res.headers.get("cache-control")).toBe("no-store");
      expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    }
  });

  test("enforces query-string restrictions and security headers across all routes", async () => {
    // Given: allowlisted /mcp?client=... variants and disallowed query strings on /mcp, /health, and /.well-known
    const allowedMcp = await worker.fetch(
      new Request(`${endpoint}?client=grokbot`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: ping,
      }),
    );
    expect(allowedMcp.status).toBe(200);
    expect(allowedMcp.headers.get("cache-control")).toBe("no-store");
    expect(allowedMcp.headers.get("x-content-type-options")).toBe("nosniff");

    const disallowedRequests = [
      new Request(`${endpoint}?client=grokbot&client=cursor`, { method: "POST" }),
      new Request(`${endpoint}?token=secret-value`, { method: "POST" }),
      new Request(`${endpoint}?client=unknown`, { method: "POST" }),
      new Request("https://mcp.example.com/health?probe=1"),
      new Request("https://mcp.example.com/.well-known/oauth-protected-resource?foo=bar"),
    ];

    // When: each disallowed query is handled by the Worker
    for (const req of disallowedRequests) {
      const res = await worker.fetch(req);
      const text = await res.text();

      // Then: each returns fixed non-echoing 400 with no-store and nosniff headers
      expect(res.status).toBe(400);
      expect(text).not.toContain("secret-value");
      expect(res.headers.get("cache-control")).toBe("no-store");
      expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    }
  });

  test("catches unexpected internal errors in top-level boundary without leaking stack or env", async () => {
    // Given: a Request whose url getter throws unexpectedly inside fetch()
    const poisonedRequest = new Proxy(new Request(endpoint, { method: "GET" }), {
      get(target, prop, receiver) {
        if (prop === "url") {
          throw new Error("SECRET_INTERNAL_STACK_DETAIL");
        }
        const value = Reflect.get(target, prop, receiver);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });

    // When: the Worker handles the poisoned request
    const res = await worker.fetch(poisonedRequest);
    const raw = await res.text();

    // Then: a sanitized 500 JSON-RPC -32603 INTERNAL envelope is returned with security headers
    expect(res.status).toBe(500);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(raw).not.toContain("SECRET_INTERNAL_STACK_DETAIL");
    expect(JSON.parse(raw)).toEqual({
      jsonrpc: "2.0",
      id: null,
      error: {
        code: -32603,
        message: "Internal error",
        data: {
          code: "INTERNAL",
          isSafeToRetry: false,
        },
      },
    });
  });

  test.each(["/health", "/.well-known/oauth-protected-resource"])(
    "a POST to %s explains the supported method",
    async (path) => {
      // Given: a client treats a read-only discovery endpoint as an MCP command endpoint
      const request = new Request("https://mcp.example.com" + path, { method: "POST" });

      // When: it tries to send a command
      const response = await worker.fetch(request);

      // Then: the endpoint refuses the command and tells the client how to read it
      expect(response.status).toBe(405);
      expect(response.headers.get("allow")).toBe("GET");
    },
  );

  test("invalid credentials are refused before reporting an unknown route", async () => {
    // Given: a client supplies an invalid bearer credential for an unknown route
    const request = new Request("https://mcp.example.com/unknown", {
      headers: { authorization: "Bearer invalid-canary" },
    });

    // When: the companion handles the request
    const response = await worker.fetch(request);

    // Then: authentication fails without reflecting the credential in diagnostics
    expect(response.status).toBe(401);
    expect(await response.text()).not.toContain("invalid-canary");
  });
});
