import { expect, test } from "bun:test";

import worker from "../src/index.ts";

const token = "synthetic-admin-" + "a".repeat(32);
const endpoint = "https://gbb.salir.one/admin/notifications/test";
const pageUrl = "https://gbb.salir.one/pair/s." + "a".repeat(22);

function fixture(configured: string | undefined = token) {
  const calls: Request[] = [];
  return {
    calls,
    request: (init: RequestInit = {}, path = endpoint) =>
      worker.fetch(new Request(path, { method: "POST", ...init }), {
        MCP_ADMIN_TOKEN: configured,
        PAIRING_SESSIONS: {
          idFromName: () => "access-pages",
          get: () => ({
            fetch: async (request: Request) => {
              calls.push(request);
              return Response.json(
                { requestState: "pending", notificationDelivery: "not_verified" },
                { status: 202 },
              );
            },
          }),
        },
      }),
  };
}

const headers = { authorization: `Bearer ${token}`, "content-type": "application/json" };

test("admin requests authenticate before room lookup, even for unknown admin paths", async () => {
  // Given: an operator API protects access to private session resolution.
  const f = fixture();

  // When: missing, wrong, duplicate or unbounded authorization is supplied.
  for (const authorization of [
    "",
    "Bearer wrong",
    `Bearer ${token}, Bearer ${token}`,
    "Bearer " + "a".repeat(4096),
  ]) {
    for (const path of [endpoint, "https://gbb.salir.one/admin/unknown"]) {
      expect((await f.request({ headers: { authorization } }, path)).status).toBe(401);
    }
  }

  // Then: no session metadata is consulted or notification requested.
  expect(f.calls).toHaveLength(0);
  expect((await worker.fetch(new Request(endpoint), {})).status).toBe(503);
  for (const configured of ["", "short", "x".repeat(300), "x ".repeat(32)]) {
    expect((await fixture(configured).request({ headers })).status).toBe(503);
  }
});

test("streamed admin bodies are bounded by actual bytes and invalid UTF-8 is refused", async () => {
  // Given: authorization succeeds but Content-Length cannot be trusted as the upload bound.
  const f = fixture();
  let cancelled = false;
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      controller.enqueue(new Uint8Array(1025));
    },
    cancel() {
      cancelled = true;
    },
  });

  // When: the stream exceeds the diagnostic body's fixed limit.
  expect((await f.request({ headers: { ...headers, "content-length": "1" }, body })).status).toBe(
    400,
  );

  // Then: reading stops, invalid UTF-8 also fails, and neither body reaches the room.
  expect(cancelled).toBe(true);
  expect((await f.request({ headers, body: new Uint8Array([0xff]) })).status).toBe(400);
  expect(f.calls).toHaveLength(0);
});

test("admin notifications accept one bounded canonical page URL and strip external credentials", async () => {
  // Given: a configured operator endpoint and its canonical private session page.
  const f = fixture();

  // When: an authenticated operator asks to test its existing notification path.
  const response = await f.request({
    headers: { ...headers, cookie: "private-cookie", "x-pairing-internal": "forged" },
    body: JSON.stringify({ pageUrl }),
  });

  // Then: only a newly constructed internal command reaches the room.
  expect(response.status).toBe(202);
  expect(await response.json()).toEqual({
    requestState: "pending",
    notificationDelivery: "not_verified",
  });
  expect(f.calls).toHaveLength(1);
  expect(new URL(f.calls[0]!.url).pathname).toBe("/pair/internal/test-notification");
  expect(await f.calls[0]!.json()).toEqual({ sessionId: "s." + "a".repeat(22) });
  expect(f.calls[0]!.headers.get("x-pairing-internal")).toBe("yes");
  expect(f.calls[0]!.headers.has("authorization")).toBe(false);
  expect(f.calls[0]!.headers.has("cookie")).toBe(false);
  expect(response.headers.get("cache-control")).toBe("no-store");
});

test("authenticated admin requests reject malformed input before dispatch", async () => {
  // Given: valid operator authorization does not authorize arbitrary URL fetching.
  const f = fixture();

  // When: extra fields, foreign URLs, URL normalization tricks or oversized bodies arrive.
  for (const value of [
    null,
    {},
    { pageUrl, extra: true },
    { pageUrl: pageUrl + "?secret=x" },
    { pageUrl: pageUrl + "#x" },
    { pageUrl: pageUrl.replace("https:", "http:") },
    { pageUrl: pageUrl.replace("gbb.salir.one", "foreign.invalid") },
    { pageUrl: pageUrl.replace("/pair/", "/pair/%73/../") },
    { pageUrl: pageUrl.replace("s.", "b.") },
    { pageUrl: pageUrl + "/" },
    { pageUrl: "x".repeat(4096) },
  ]) {
    expect((await f.request({ headers, body: JSON.stringify(value) })).status).toBe(400);
  }
  expect((await f.request({ headers, body: "not json" })).status).toBe(400);
  expect(
    (
      await f.request({
        headers: { authorization: headers.authorization },
        body: JSON.stringify({ pageUrl }),
      })
    ).status,
  ).toBe(400);
  expect((await f.request({ headers, method: "GET" })).status).toBe(405);
  expect((await f.request({ headers }, endpoint + "?x=1")).status).toBe(400);
  expect((await f.request({ headers }, endpoint.replace("/test", "/other"))).status).toBe(404);

  // Then: none can create a room command, and missing room configuration is unavailable.
  expect(f.calls).toHaveLength(0);
  expect(
    (
      await worker.fetch(
        new Request(endpoint, { method: "POST", headers, body: JSON.stringify({ pageUrl }) }),
        { MCP_ADMIN_TOKEN: token },
      )
    ).status,
  ).toBe(503);
});
