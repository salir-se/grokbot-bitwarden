import { expect, test } from "bun:test";

import { sendTestNotification } from "../test-notification.ts";

const connection = `c.${"a".repeat(22)}`;

test("the developer probe sends one decision-only request and reports no delivery claim", async () => {
  // Given: an operator targets a paired connection using the normal staging MCP endpoint.
  const calls: Array<{ url: string; init?: RequestInit }> = [];

  // When: the server accepts the test request.
  const result = await sendTestNotification(connection, undefined, async (url, init) => {
    calls.push({ url, init });
    return Response.json({
      jsonrpc: "2.0",
      id: 1,
      result: {
        content: [{ type: "text", text: JSON.stringify({ request: { state: "pending" } }) }],
      },
    });
  });

  // Then: no browser-fill tool, vault credential, or operator push key is involved.
  expect(calls).toHaveLength(1);
  expect(calls[0]!.url).toBe("https://gbb.salir.one/mcp");
  expect(JSON.parse(String(calls[0]!.init!.body))).toEqual({
    jsonrpc: "2.0",
    id: 1,
    method: "tools/call",
    params: {
      name: "bitwarden_request_login",
      arguments: {
        connection,
        website: "https://example.com",
        reason: "Developer notification test. No credentials are requested or released.",
      },
    },
  });
  expect(calls[0]!.init!.redirect).toBe("error");
  expect(result).toEqual({ requestState: "pending", notificationDelivery: "not_verified" });
});

test("invalid handles and unsafe endpoints cannot dispatch a developer notification", async () => {
  // Given: a malformed handle, access-page URL, or endpoint that could redirect or leak metadata.
  let calls = 0;
  const fetcher = async () => {
    calls++;
    return Response.json({});
  };

  // When: the probe is invoked with each invalid input.
  for (const [handle, endpoint] of [
    ["https://gbb.salir.one/pair/s.synthetic", "https://gbb.salir.one/mcp"],
    [connection, "http://remote.invalid/mcp"],
    [connection, "https://user:password@remote.invalid/mcp"],
    [connection, "https://gbb.salir.one/mcp?token=synthetic"],
    [connection, "https://gbb.salir.one/pair/resume"],
    [connection, "https://gbb.salir.one/mcp#fragment"],
  ])
    await expect(sendTestNotification(handle!, endpoint, fetcher)).rejects.toThrow(
      "TEST_NOTIFICATION_INPUT",
    );

  // Then: input errors produce no network effects.
  expect(calls).toBe(0);
});

test("refused, malformed and failed server replies never look like delivered notifications", async () => {
  // Given: failed transports or replies that do not confirm a newly accepted request.
  for (const response of [
    new Response("synthetic private diagnostics", { status: 503 }),
    new Response("not json"),
    Response.json({ jsonrpc: "2.0", id: 1, error: { message: "private" } }),
    Response.json({ jsonrpc: "2.0", id: 1, result: { isError: true, content: [] } }),
    Response.json({ jsonrpc: "2.0", id: 1, result: { content: [{ type: "text", text: "{}" }] } }),
  ]) {
    // When: the operator invokes the probe.
    const fetcher = async () => response;

    // Then: only a fixed safe failure escapes, without reflecting response bodies.
    await expect(sendTestNotification(connection, undefined, fetcher)).rejects.toThrow(
      "TEST_NOTIFICATION_FAILED",
    );
  }
});
