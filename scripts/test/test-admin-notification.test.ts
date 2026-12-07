import { expect, test } from "bun:test";

import { sendAdminTestNotification } from "../test-admin-notification.ts";

const token = "synthetic-admin-" + "a".repeat(32);
const pageUrl = "https://gbb.salir.one/pair/s." + "a".repeat(22);

test("the actual admin CLI keeps help, malformed input and oversized stdin private", async () => {
  // Given: the diagnostic CLI can be invoked without contacting a server.
  const run = async (args: string[], input: string) => {
    const child = Bun.spawn([process.execPath, "scripts/test-admin-notification.ts", ...args], {
      env: {},
      stdin: new Blob([input]),
      stdout: "pipe",
      stderr: "pipe",
    });
    return {
      status: await child.exited,
      output: await new Response(child.stdout).text(),
      error: await new Response(child.stderr).text(),
    };
  };

  // When: an operator requests help or supplies an invalid invocation/input.
  const help = await run(["--help"], "");
  expect(help.status).toBe(0);
  expect(help.output).toContain("MCP_ADMIN_TOKEN");
  for (const [args, input] of [
    [[], pageUrl],
    [[], "x".repeat(1025)],
    [["--unknown"], token],
  ] as const) {
    const result = await run([...args], input);

    // Then: failures print only fixed guidance and cannot reflect the private input.
    expect(result.status).toBe(1);
    expect(result.output).toBe("");
    expect(result.error).not.toContain(pageUrl);
    expect(result.error).not.toContain(token);
  }
});

test("the admin probe posts a page link and bearer token once without claiming delivery", async () => {
  // Given: an operator has a private page link and an environment-specific admin credential.
  const calls: RequestInit[] = [];

  // When: the API accepts its diagnostic request.
  const result = await sendAdminTestNotification(pageUrl, token, undefined, async (url, init) => {
    expect(url).toBe("https://gbb.salir.one/admin/notifications/test");
    calls.push(init);
    return Response.json(
      { requestState: "pending", notificationDelivery: "not_verified" },
      { status: 202 },
    );
  });

  // Then: the script uses REST directly and never resolves or prints private metadata.
  expect(calls).toHaveLength(1);
  expect(calls[0]!.headers).toEqual({
    authorization: `Bearer ${token}`,
    "content-type": "application/json",
    accept: "application/json",
  });
  expect(calls[0]!.body).toBe(JSON.stringify({ pageUrl }));
  expect(calls[0]!.redirect).toBe("error");
  expect(result).toEqual({ requestState: "pending", notificationDelivery: "not_verified" });
});

test("admin probe input and response failures stay bounded and private", async () => {
  // Given: malformed inputs must fail before sending operator credentials.
  let calls = 0;
  const fetcher = async () => {
    calls++;
    return Response.json({});
  };

  // When: invalid private links, credentials or endpoints are supplied.
  for (const [page, key, endpoint] of [
    ["x".repeat(4096), token, undefined],
    [pageUrl, "", undefined],
    [pageUrl, "a\nb", undefined],
    [pageUrl, token, "http://remote.invalid/admin/notifications/test"],
    [pageUrl, token, "https://user:password@remote.invalid/admin/notifications/test"],
    [pageUrl, token, "https://gbb.salir.one/admin/notifications/test?token=x"],
    [pageUrl, token, "https://gbb.salir.one/mcp"],
  ]) {
    await expect(sendAdminTestNotification(page!, key!, endpoint, fetcher)).rejects.toThrow(
      "TEST_NOTIFICATION_INPUT",
    );
  }

  // Then: input errors make no calls and server diagnostics never escape into script output.
  expect(calls).toBe(0);
  for (const response of [
    new Response(pageUrl + token, { status: 401 }),
    new Response("private diagnostics"),
    Response.json({ requestState: "pending", notificationDelivery: "delivered" }, { status: 202 }),
    Response.json(
      { requestState: "pending", notificationDelivery: "not_verified", private: token },
      { status: 202 },
    ),
  ]) {
    await expect(
      sendAdminTestNotification(pageUrl, token, undefined, async () => response),
    ).rejects.toThrow("TEST_NOTIFICATION_FAILED");
  }
  await expect(
    sendAdminTestNotification(pageUrl, token, undefined, async () => {
      throw new Error(pageUrl + token);
    }),
  ).rejects.toThrow("TEST_NOTIFICATION_FAILED");
});

test("a self-hosted operator probes a page on the same origin as the admin endpoint", async () => {
  // Given: a self-hosted companion whose access pages and admin API share one origin
  const endpoint = "https://vault.example.com/admin/notifications/test";
  const ownPage = "https://vault.example.com/pair/s." + "a".repeat(22);
  const posted: string[] = [];
  const fetcher = async (url: string) => {
    posted.push(url);
    return Response.json(
      { requestState: "pending", notificationDelivery: "not_verified" },
      { status: 202 },
    );
  };

  // When: the operator names a page on that origin, then one on the hosted domain
  const result = await sendAdminTestNotification(ownPage, token, endpoint, fetcher);
  const foreign = sendAdminTestNotification(pageUrl, token, endpoint, fetcher);

  // Then: only the page on the endpoint's own origin is sent, so no link leaves for another host
  expect(result.notificationDelivery).toBe("not_verified");
  await expect(foreign).rejects.toThrow("TEST_NOTIFICATION_INPUT");
  expect(posted).toEqual([endpoint]);
});
