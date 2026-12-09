import { beforeAll, expect, test } from "bun:test";

import { sendTestNotification } from "../../../scripts/test-notification.ts";
import installWorker from "../../../sites/gbb/src/worker.ts";
import mcpWorker from "../src/index.ts";
import {
  PAIRING_INTERNAL_HEADER,
  PAIRING_ORIGIN,
  PairingRoom,
  type PairingRuntime,
  type PairingSocket,
  reconstructStoredRoom,
} from "../src/pairing-room.ts";
import {
  createPushPort,
  type PairingPushPort,
  type PushEnv,
  type PushSubscription,
} from "../src/push.ts";

let subscription: PushSubscription;
let vapid: PushEnv;
beforeAll(async () => {
  const keys = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, [
    "deriveBits",
  ]);
  const signer = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, [
    "sign",
    "verify",
  ]);
  vapid = {
    WEB_PUSH_PUBLIC_KEY: Buffer.from(
      await crypto.subtle.exportKey("raw", signer.publicKey),
    ).toString("base64url"),
    WEB_PUSH_PRIVATE_KEY: (await crypto.subtle.exportKey("jwk", signer.privateKey)).d!,
  };
  subscription = {
    endpoint: "https://fcm.googleapis.com/wp/synthetic",
    keys: {
      p256dh: Buffer.from(await crypto.subtle.exportKey("raw", keys.publicKey)).toString(
        "base64url",
      ),
      auth: Buffer.alloc(16, 7).toString("base64url"),
    },
  };
});

class Socket implements PairingSocket {
  readyState = 1;
  attachment: unknown;
  messages: Array<Record<string, any>> = [];
  send(value: string) {
    this.messages.push(JSON.parse(value));
  }
  close() {
    this.readyState = 3;
  }
  serializeAttachment(value: unknown) {
    this.attachment = value;
  }
  deserializeAttachment() {
    return this.attachment;
  }
}

async function fixture(
  options: {
    send?: PairingPushPort["send"];
    push?: PairingPushPort;
    unavailable?: boolean;
    background?: boolean;
    unbound?: boolean;
  } = {},
) {
  let now = 1_700_000_000_000;
  const records = new Map<string, any>();
  const cookies = new Map<string, string>();
  const sockets: Socket[] = [];
  const delivered: string[] = [];
  const jobs: Promise<unknown>[] = [];
  const push: PairingPushPort = options.push ?? {
    publicKey: "synthetic-public-vapid-key",
    send:
      options.send ??
      (async (_sub, intent, _ttl, current = () => true) => {
        if (!current()) return { outcome: "failed", failure: "fenced" };
        delivered.push(intent);
        return { outcome: "accepted", status: 201 };
      }),
  };
  const runtime: PairingRuntime = {
    storage: {
      get: async (key) => records.get(key),
      put: async (key, value) => {
        records.set(key, structuredClone(value));
      },
      delete: async (key) => {
        records.delete(key);
      },
      getAlarm: async () => null,
      setAlarm: async (time) => {
        if (time <= 0) throw new Error("Invalid alarm");
      },
      deleteAlarm: async () => {},
    },
    sockets: () => sockets,
    accept: (socket) => {
      sockets.push(socket as Socket);
    },
    ...(options.background
      ? {
          waitUntil: (task: Promise<unknown>) => {
            jobs.push(task);
          },
        }
      : {}),
  };
  const roomOptions = {
    now: () => now,
    ...(options.unavailable ? {} : { push }),
    webSocketPair: () => ({ 0: new Socket(), 1: new Socket() }),
  };
  let room = new PairingRoom(runtime, roomOptions);
  const headers = () => ({
    cookie: [...cookies.values()].join("; "),
    origin: PAIRING_ORIGIN,
    "content-type": "application/json",
  });
  const internal = (path: string, body: unknown) =>
    room.handle(
      new Request(PAIRING_ORIGIN + path, {
        method: "POST",
        headers: { [PAIRING_INTERNAL_HEADER]: "yes" },
        body: JSON.stringify(body),
      }),
    );
  const createPage = async () => {
    const created = await room.handle(
      new Request(PAIRING_ORIGIN + "/pair/bootstrap", { method: "POST" }),
    );
    const attempt = (await created.json()) as { pageUrl: string; connection: string };
    const claimed = await room.handle(new Request(attempt.pageUrl));
    const cookie = claimed.headers.get("set-cookie")!.split(";")[0]!;
    cookies.set(cookie.slice(0, cookie.indexOf("=")), cookie);
    const path = new URL(claimed.headers.get("location")!).pathname;
    await room.handle(
      new Request(PAIRING_ORIGIN + path + "/ws", {
        headers: { ...headers(), upgrade: "websocket" },
      }),
    );
    const socket = sockets.at(-1)!;
    if (!options.unbound) {
      await room.webSocketMessage(
        socket,
        JSON.stringify({ type: "unlocked", account: { label: "test@example.invalid" } }),
      );
      await room.webSocketMessage(socket, JSON.stringify({ type: "bind" }));
      const code = socket.messages.at(-1)!.challenge.code;
      const confirmation = await internal("/pair/internal/confirm", {
        connection: attempt.connection,
        code,
      });
      expect(await confirmation.json()).toEqual({ bound: true });
    }
    return { path, socket, connection: attempt.connection };
  };
  const page = await createPage();
  const publicRequest = (request: Request) =>
    mcpWorker.fetch(request, {
      MCP_ADMIN_TOKEN: "synthetic-admin-" + "a".repeat(32),
      PAIRING_SESSIONS: {
        idFromName: () => "access-pages",
        get: () => ({ fetch: (request) => room.handle(request) }),
      },
    });
  const request = (method: string, body?: unknown, customHeaders?: Record<string, string>) =>
    publicRequest(
      new Request(PAIRING_ORIGIN + page.path + "/notifications", {
        method,
        headers: customHeaders ?? headers(),
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      }),
    );
  return {
    get room() {
      return room;
    },
    page,
    records,
    delivered,
    jobs,
    headers,
    request,
    publicRequest,
    admin: () =>
      installWorker.fetch(
        new Request(PAIRING_ORIGIN + "/admin/notifications/test", {
          method: "POST",
          headers: {
            authorization: "Bearer synthetic-admin-" + "a".repeat(32),
            "content-type": "application/json",
          },
          body: JSON.stringify({ pageUrl: PAIRING_ORIGIN + page.path }),
        }),
        {
          MCP: { fetch: publicRequest },
          ASSETS: { fetch: async () => new Response("Not forwarded", { status: 404 }) },
        },
      ),
    createPage,
    advance: (amount: number) => {
      now += amount;
    },
    reconstruct: () => {
      room = new PairingRoom(runtime, roomOptions);
    },
    state: () => reconstructStoredRoom(records).sessions[page.path.slice(6)] as any,
    subscribe: () => request("POST", { accountRevision: 0, subscription }),
    send: (value: unknown) => room.webSocketMessage(page.socket, JSON.stringify(value)),
    login: async () =>
      (await (
        await internal("/pair/internal/request-login", {
          connection: page.connection,
          website: "https://example.com",
          reason: "Synthetic decision",
        })
      ).json()) as any,
    resolve: (intent: string, admitted = true) =>
      room.handle(
        new Request(PAIRING_ORIGIN + "/pair/notifications/resolve/" + intent, {
          headers: admitted ? headers() : {},
        }),
      ),
  };
}

test("the admin page-link diagnostic crosses both Workers and sends only an opaque decision intent", async () => {
  // Given: a verified browser has explicitly enabled notifications for its connection.
  const f = await fixture();
  expect((await f.subscribe()).status).toBe(200);

  // When: an authenticated operator submits its private page link through the public host.
  const response = await f.admin();

  // Then: the existing decision-only request and notification routing remain authoritative.
  expect(response.status).toBe(202);
  expect(await response.json()).toEqual({
    requestState: "pending",
    notificationDelivery: "not_verified",
    providerDelivery: { accepted: 1, gone: 0, failed: 0, httpStatuses: { "201": 1 }, failures: {} },
  });
  expect(f.delivered).toHaveLength(1);
  expect(f.state().requests).toHaveLength(1);
  expect(f.state().requests[0].reason).toBe(
    "Developer notification test. No credentials are requested or released.",
  );
  expect(f.state().requests[0].website).toBe("https://example.com");
  expect(f.state().requests[0].hosted).toBeUndefined();
  expect((await f.resolve(f.delivered[0]!)).status).toBe(200);

  // And: a second browser cannot resolve it without admission, and expiry cannot be renewed.
  expect((await f.resolve(f.delivered[0]!, false)).status).toBe(403);
  f.advance(180_000);
  expect((await f.resolve(f.delivered[0]!)).status).toBe(410);
});

test("the admin CLI accepts a private page on stdin and reaches the real room over HTTP", async () => {
  // Given: the public host routes a disposable subscribed room behind operator authorization.
  const f = await fixture();
  await f.subscribe();
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: (request) =>
      installWorker.fetch(request, {
        MCP: { fetch: f.publicRequest },
        ASSETS: { fetch: async () => new Response(null, { status: 404 }) },
      }),
  });
  const token = "synthetic-admin-" + "a".repeat(32);
  try {
    // When: the actual CLI reads the private URL from stdin and the token from its environment.
    const child = Bun.spawn(
      [
        process.execPath,
        "scripts/test-admin-notification.ts",
        "--endpoint",
        server.url.origin + "/admin/notifications/test",
      ],
      {
        env: { MCP_ADMIN_TOKEN: token },
        // The page lives on the origin this local deployment serves, as on any self-hosted one.
        stdin: new Blob([server.url.origin + f.page.path + "\n"]),
        stdout: "pipe",
        stderr: "pipe",
      },
    );
    const output = await new Response(child.stdout).text();
    const error = await new Response(child.stderr).text();

    // Then: one real room push is dispatched, while output contains only bounded acceptance metadata.
    expect(await child.exited).toBe(0);
    expect(error).toBe("");
    expect(JSON.parse(output)).toEqual({
      requestState: "pending",
      notificationDelivery: "not_verified",
      providerDelivery: {
        accepted: 1,
        gone: 0,
        failed: 0,
        httpStatuses: { "201": 1 },
        failures: {},
      },
    });
    expect(output.includes(token)).toBe(false);
    expect(output.includes(f.page.path)).toBe(false);
    expect(f.delivered).toHaveLength(1);
  } finally {
    server.stop(true);
  }
});

test("the admin diagnostic never creates requests without current opt-in or after disconnect", async () => {
  // Given: notification testing cannot create consent or connection authority.
  for (const options of [{}, { unbound: true }, { unavailable: true }]) {
    const f = await fixture(options);

    // When: an operator targets a page that is not eligible for notifications.
    expect([409, 503]).toContain((await f.admin()).status);

    // Then: the connection gains neither a request nor a notification.
    expect(f.state().requests).toHaveLength(0);
    expect(f.delivered).toHaveLength(0);
  }
  const f = await fixture();
  await f.subscribe();
  await f.send({ type: "account.disconnect" });
  expect((await f.admin()).status).toBe(409);
  expect(f.delivered).toHaveLength(0);
  expect(f.state().requests).toHaveLength(0);

  // And: a public caller cannot forge the Worker's internal diagnostic command.
  const g = await fixture();
  await g.subscribe();
  const forged = await g.publicRequest(
    new Request(PAIRING_ORIGIN + "/pair/internal/test-notification", {
      method: "POST",
      headers: { "x-pairing-internal": "yes", "content-type": "application/json" },
      body: JSON.stringify({ sessionId: g.page.path.slice(6) }),
    }),
  );
  expect(forged.status).toBe(404);
  expect(g.delivered).toHaveLength(0);
});

test("admin tests preserve background delivery, allowance information and normal request quotas", async () => {
  // Given: a subscribed connection has a timed owner allowance.
  const kinds: boolean[] = [];
  const f = await fixture({
    send: async (_subscription, _intent, _ttl, current, metadata) => {
      if (current?.()) kinds.push(metadata?.informational === true);
      return { outcome: "accepted", status: 201 };
    },
  });
  await f.subscribe();
  await f.send({ type: "policy.set", mode: "allow_all_timed", duration: "1_hour" });

  // When: an operator tests notifications while active and then while locked.
  expect((await (await f.admin()).json()).requestState).toBe("auto_approved");
  await f.send({ type: "lock" });
  for (let index = 0; index < 3; index++) expect((await f.admin()).status).toBe(202);

  // Then: active allowances inform; a suspended source requires a decision and respects its quota.
  expect(kinds).toEqual([true, false, false, false]);
  expect((await f.admin()).status).toBe(429);
});

test("notification mutations reject malformed, oversized, foreign and stale requests", async () => {
  // Given: an admitted bound browser can configure its own notification subscription.
  const f = await fixture();

  // When: malformed shapes, oversized bodies, stale revisions or foreign origins are supplied.
  for (const body of [
    null,
    {},
    { accountRevision: 0, subscription, extra: true },
    { accountRevision: 0, subscription: { ...subscription, expirationTime: null } },
    { accountRevision: 0, subscription, padding: "x".repeat(4096) },
  ])
    expect((await f.request("POST", body)).status).toBe(400);
  expect((await f.request("POST", { accountRevision: 1, subscription })).status).toBe(409);
  expect(
    (
      await f.request(
        "POST",
        { accountRevision: 0, subscription },
        { ...f.headers(), origin: "https://foreign.invalid" },
      )
    ).status,
  ).toBe(403);
  expect(
    (
      await f.request(
        "POST",
        { accountRevision: 0, subscription },
        { origin: PAIRING_ORIGIN, "content-type": "application/json" },
      )
    ).status,
  ).toBe(403);

  // Then: no invalid request registers or dispatches a push.
  expect(await (await f.request("GET")).json()).toEqual({
    available: true,
    enabled: false,
    publicKey: "synthetic-public-vapid-key",
    accountRevision: 0,
  });
  expect(f.delivered).toHaveLength(0);
});

test("the developer script reaches the real request and push path in both approval modes", async () => {
  // Given: an admitted bound page enabled notifications through the public Worker.
  const pushes: Array<{ intent: string; informational: boolean }> = [];
  const f = await fixture({
    send: async (_subscription, intent, _ttl, current, metadata) => {
      expect(current!()).toBe(true);
      pushes.push({ intent, informational: metadata?.informational === true });
      return { outcome: "accepted", status: 201 };
    },
  });
  await f.subscribe();
  const fetcher = (url: string, init: RequestInit) => f.publicRequest(new Request(url, init));

  // When: the same script creates a manual test request, then one under an owner-enabled allowance.
  expect(await sendTestNotification(f.page.connection, undefined, fetcher)).toEqual({
    requestState: "pending",
    notificationDelivery: "not_verified",
  });
  await f.send({ type: "policy.set", mode: "allow_all_until_disconnect" });
  expect(await sendTestNotification(f.page.connection, undefined, fetcher)).toEqual({
    requestState: "auto_approved",
    notificationDelivery: "not_verified",
  });

  // Then: real room push intents target this page and only automatic activity is informational.
  expect(pushes.map((push) => push.informational)).toEqual([false, true]);
  for (const push of pushes) {
    const destination = (await (await f.resolve(push.intent)).json()) as {
      path: string;
      requestId: string;
    };
    expect(destination.path).toBe(f.page.path);
    expect(destination.requestId).toMatch(/^r\.[A-Za-z0-9_-]{22}$/);
    expect((await f.resolve(push.intent, false)).status).toBe(403);
  }

  // And: disabling notifications prevents further push, while a decision-only request can still exist.
  await f.request("DELETE", { accountRevision: 0 });
  await sendTestNotification(f.page.connection, undefined, fetcher);
  expect(pushes).toHaveLength(2);
});

test("the developer CLI creates a request over HTTP without printing private handles", async () => {
  // Given: a real local HTTP Worker entrypoint routes to a bound room with notification opt-in.
  const f = await fixture();
  await f.subscribe();
  const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: f.publicRequest });
  try {
    // When: the actual CLI sends one request over its loopback development endpoint.
    const child = Bun.spawn(
      [
        process.execPath,
        "scripts/test-notification.ts",
        "--connection",
        f.page.connection,
        "--endpoint",
        server.url.origin + "/mcp",
      ],
      { stdout: "pipe", stderr: "pipe" },
    );
    const output = await new Response(child.stdout).text();
    const error = await new Response(child.stderr).text();

    // Then: a real room notification is dispatched and only bounded acceptance metadata is printed.
    expect(await child.exited).toBe(0);
    expect(error).toBe("");
    expect(JSON.parse(output)).toEqual({
      requestState: "pending",
      notificationDelivery: "not_verified",
    });
    expect(output.includes(f.page.connection)).toBe(false);
    expect(output.includes(f.page.path)).toBe(false);
    expect(f.delivered).toHaveLength(1);
  } finally {
    server.stop(true);
  }
});

test("public DELETE preserves admission, origin and revision checks before clearing stale settings", async () => {
  // Given: a bound browser has a notification subscription remembered by the room.
  const f = await fixture();
  await f.subscribe();

  // When: strangers, foreign origins and stale account revisions attempt cleanup through the Worker.
  expect((await f.request("DELETE", { accountRevision: 0 }, {})).status).toBe(403);
  expect(
    (
      await f.request(
        "DELETE",
        { accountRevision: 0 },
        { ...f.headers(), origin: "https://foreign.invalid" },
      )
    ).status,
  ).toBe(403);
  expect((await f.request("DELETE", { accountRevision: 1 })).status).toBe(409);
  expect(((await (await f.request("GET")).json()) as { enabled: boolean }).enabled).toBe(true);

  // Then: only the current admitted browser can remove its mapping, and repeated cleanup is safe.
  for (let attempt = 0; attempt < 2; attempt++) {
    const response = await f.request("DELETE", { accountRevision: 0 });
    expect(response.status).toBe(200);
    expect(((await response.json()) as { enabled: boolean }).enabled).toBe(false);
  }
  expect((await f.request("PATCH")).headers.get("allow")).toBe("GET, POST, DELETE");
});

test("unconfigured or unbound rooms cannot register notifications", async () => {
  // Given: one deployment lacks push configuration and another page has not been verified.
  const unavailable = await fixture({ unavailable: true });
  const unbound = await fixture({ unbound: true });

  // When: each admitted browser attempts to enable notifications.
  expect((await unavailable.subscribe()).status).toBe(503);
  expect((await unbound.subscribe()).status).toBe(409);

  // Then: unavailable settings expose no key and no subscription credentials.
  expect(await (await unavailable.request("GET")).json()).toEqual({
    available: false,
    enabled: false,
    publicKey: "",
    accountRevision: 0,
  });
});

test("resume chooses the most recent admitted page and never discloses pages to strangers", async () => {
  // Given: this browser has two admitted pages while a foreign browser has neither cookie.
  const f = await fixture();
  f.advance(1);
  const latest = await f.createPage();

  // When: each browser opens the standalone start page.
  const own = await f.room.handle(
    new Request(PAIRING_ORIGIN + "/pair/resume", { headers: f.headers() }),
  );
  const foreign = await f.room.handle(new Request(PAIRING_ORIGIN + "/pair/resume"));

  // Then: only the admitted browser resumes its most recent page.
  expect(new URL(own.headers.get("location")!).pathname).toBe(latest.path);
  expect(foreign.status).toBe(200);
  expect((await foreign.text()).includes(latest.path)).toBe(false);
});

test("intent resolution is private, expires without renewal and stores no raw intent", async () => {
  // Given: an enabled owner receives one pending request notification.
  const f = await fixture();
  await f.subscribe();
  const request = await f.login();
  const intent = f.delivered[0]!;

  // When: the intent is resolved by a stranger, its owner, and then after settlement.
  expect((await f.resolve("z".repeat(22))).status).toBe(404);
  expect((await f.resolve(intent, false)).status).toBe(403);
  expect(await (await f.resolve(intent)).json()).toEqual({
    path: f.page.path,
    requestId: request.request.id,
  });
  expect(JSON.stringify([...f.records.values()]).includes(intent)).toBe(false);
  await f.send({ type: "request.decide", id: request.request.id, decision: "denied" });

  // Then: the completed request opens its read-only activity while the original intent is current.
  expect((await f.resolve(intent)).status).toBe(200);
  f.advance(180_000);
  expect((await f.resolve(intent)).status).toBe(410);
});

test("reset during notification delivery withdraws the push and its private resolver", async () => {
  // Given: encryption is in progress when the owner disconnects the account.
  let entered!: () => void;
  let release!: () => void;
  const started = new Promise<void>((resolve) => {
    entered = resolve;
  });
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  let dispatched = 0;
  const f = await fixture({
    send: async (_sub, _intent, _ttl, current) => {
      entered();
      await held;
      if (!current!()) return { outcome: "failed", failure: "fenced" };
      dispatched++;
      return { outcome: "accepted", status: 201 };
    },
  });
  await f.subscribe();
  const pending = f.login();
  await started;

  // When: reset withdraws the subscription and pending decision before encryption finishes.
  await f.send({ type: "account.disconnect" });
  release();
  await pending;

  // Then: no provider dispatch occurs, and no notification state remains attached.
  expect(dispatched).toBe(0);
  expect(f.state().notificationSubscriptions).toEqual([]);
  expect(f.state().notificationIntents).toEqual([]);
});

test("a stale gone result cannot delete a replacement subscription", async () => {
  // Given: an older provider request is in flight when the browser registers a replacement.
  let entered!: () => void;
  let release!: () => void;
  const started = new Promise<void>((resolve) => {
    entered = resolve;
  });
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  const f = await fixture({
    send: async () => {
      entered();
      await held;
      return { outcome: "gone", status: 410 };
    },
  });
  await f.subscribe();
  const pending = f.login();
  await started;

  // When: replacement wins before the old provider reports an expired subscription.
  await f.subscribe();
  release();
  await pending;

  // Then: the browser's current subscription remains enabled.
  expect(((await (await f.request("GET")).json()) as { enabled: boolean }).enabled).toBe(true);
});

test("allowances dispatch informational activity and concurrent requests retain their quota", async () => {
  // Given: an active owner enabled notifications and an allowance.
  const f = await fixture();
  await f.subscribe();
  await f.send({ type: "policy.set", mode: "allow_all_until_disconnect" });

  // When: an allowed request is created, then the allowance is stopped and requests race.
  expect((await f.login()).request.state).toBe("auto_approved");
  expect(f.delivered).toHaveLength(1);
  await f.send({ type: "policy.stop" });
  const outcomes = await Promise.all(Array.from({ length: 5 }, () => f.login()));

  // Then: only three pending decisions consume slots and produce opaque wake-ups.
  expect(outcomes.filter((outcome) => outcome.request?.state === "pending")).toHaveLength(3);
  expect(
    outcomes.filter((outcome) => outcome.error?.code === "LOGIN_REQUEST_LIMITED"),
  ).toHaveLength(2);
  expect(f.delivered).toHaveLength(4);
});

test("reconstruction restores valid subscriptions but drops corrupt or stale registrations", async () => {
  // Given: a bound owner persisted a valid notification subscription.
  const f = await fixture();
  await f.subscribe();
  f.reconstruct();
  expect(((await (await f.request("GET")).json()) as { enabled: boolean }).enabled).toBe(true);

  // When: a persisted registration claims a different account revision.
  f.state().notificationSubscriptions[0].accountRevision = 1;
  f.reconstruct();

  // Then: that stale registration cannot enable push after recovery.
  expect(((await (await f.request("GET")).json()) as { enabled: boolean }).enabled).toBe(false);
});

test("disable affects only this browser's room subscription", async () => {
  // Given: two admitted browsers opted in to notifications for the same room.
  const f = await fixture();
  await f.subscribe();
  const path = f.page.socket.messages.at(-1)!.handoffSvgPath as string;
  const invitation = path.replace("/pair/qr/join/", "/pair/join/").replace(/\.svg$/, "");
  const joined = await f.room.handle(new Request(PAIRING_ORIGIN + invitation));
  const otherCookie = joined.headers.get("set-cookie")!.split(";")[0]!;
  const otherHeaders = { ...f.headers(), cookie: otherCookie };
  const settings = PAIRING_ORIGIN + f.page.path + "/notifications";
  expect(
    (
      await f.room.handle(
        new Request(settings, {
          method: "POST",
          headers: otherHeaders,
          body: JSON.stringify({ accountRevision: 0, subscription }),
        }),
      )
    ).status,
  ).toBe(200);

  // When: this browser disables its own notifications.
  expect((await f.request("DELETE", { accountRevision: 0 })).status).toBe(200);

  // Then: the other browser remains registered and receives the pending decision.
  expect(((await (await f.request("GET")).json()) as { enabled: boolean }).enabled).toBe(false);
  expect(
    (
      (await (await f.room.handle(new Request(settings, { headers: otherHeaders }))).json()) as {
        enabled: boolean;
      }
    ).enabled,
  ).toBe(true);
  await f.login();
  expect(f.delivered).toHaveLength(1);
});

test("production background delivery is withdrawn when notifications are disabled", async () => {
  // Given: the provider is still encrypting after the metadata response is returned.
  let release!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  let dispatched = 0;
  const f = await fixture({
    background: true,
    send: async (_sub, _intent, _ttl, current) => {
      await held;
      if (!current!()) return { outcome: "failed", failure: "fenced" };
      dispatched++;
      return { outcome: "accepted", status: 201 };
    },
  });
  await f.subscribe();
  expect((await f.login()).request.state).toBe("pending");
  expect(f.jobs).toHaveLength(1);

  // When: the owner disables this subscription before dispatch.
  await f.request("DELETE", { accountRevision: 0 });
  release();
  await Promise.all(f.jobs);

  // Then: no push is dispatched and the undecided request remains pending.
  expect(dispatched).toBe(0);
  expect(f.state().requests[0].state).toBe("pending");
});

test("reset during streamed subscription input cannot register stale account settings", async () => {
  // Given: a valid settings body is still arriving when the account is reset.
  const f = await fixture();
  let release!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  let entered!: () => void;
  const reading = new Promise<void>((resolve) => {
    entered = resolve;
  });
  const stream = new ReadableStream<Uint8Array>({
    async pull(controller) {
      entered();
      await held;
      controller.enqueue(
        new TextEncoder().encode(JSON.stringify({ accountRevision: 0, subscription })),
      );
      controller.close();
    },
  });
  const pending = f.room.handle(
    new Request(PAIRING_ORIGIN + f.page.path + "/notifications", {
      method: "POST",
      headers: f.headers(),
      body: stream,
    }),
  );
  await reading;

  // When: the connection revision changes before the body is processed.
  await f.send({ type: "account.disconnect" });
  release();

  // Then: the old body is rejected and cannot restore a subscription.
  expect((await pending).status).toBe(409);
  expect(f.state().notificationSubscriptions).toEqual([]);
});

test("a current gone subscription is removed without altering the pending request", async () => {
  // Given: a push provider has permanently discarded the registered subscription.
  const f = await fixture({ send: async () => ({ outcome: "gone", status: 410 }) });
  await f.subscribe();

  // When: the pending decision's wake-up is rejected as gone.
  const result = await f.login();

  // Then: only the subscription is removed, with no automatic request decision.
  expect(result.request.state).toBe("pending");
  expect(f.state().notificationSubscriptions).toEqual([]);
  expect(((await (await f.request("GET")).json()) as { enabled: boolean }).enabled).toBe(false);
});

test("notification routes reject wrong methods and malformed JSON without changing registration", async () => {
  // Given: an admitted bound browser has a valid subscription.
  const f = await fixture();
  await f.subscribe();
  const url = PAIRING_ORIGIN + f.page.path + "/notifications";

  // When: wrong methods, non-JSON input or invalid JSON is sent.
  expect((await f.request("PUT")).status).toBe(405);
  expect((await f.request("DELETE", { accountRevision: 0, extra: true })).status).toBe(400);
  expect((await f.request("POST")).status).toBe(400);
  expect(
    (await f.room.handle(new Request(url, { method: "POST", headers: f.headers(), body: "{" })))
      .status,
  ).toBe(400);
  expect(
    (
      await f.request(
        "POST",
        { accountRevision: 0, subscription },
        { ...f.headers(), "content-type": "text/plain" },
      )
    ).status,
  ).toBe(400);
  expect(
    (await f.room.handle(new Request(PAIRING_ORIGIN + "/pair/resume", { method: "POST" }))).status,
  ).toBe(405);
  expect(
    (
      await f.room.handle(
        new Request(PAIRING_ORIGIN + "/pair/notifications/resolve/" + "z".repeat(22), {
          method: "POST",
        }),
      )
    ).status,
  ).toBe(405);

  // Then: no malformed input changes the browser's current subscription.
  expect(((await (await f.request("GET")).json()) as { enabled: boolean }).enabled).toBe(true);
});

test("public notification assets are served without reading the private room", async () => {
  // Given: public assets must remain available without opening any private session state.
  const fail = async () => {
    throw new Error("Private state must not be read");
  };
  const room = new PairingRoom({
    storage: {
      get: fail,
      put: fail,
      delete: fail,
      getAlarm: fail,
      setAlarm: fail,
      deleteAlarm: fail,
    },
    sockets: () => [],
    accept: () => {},
  });

  // When: the browser requests the fixed service worker and install assets.
  for (const path of ["/pair/sw.js", "/pair/resume.js", "/pair/manifest.webmanifest"]) {
    expect((await room.handle(new Request(PAIRING_ORIGIN + path))).status).toBe(200);
    expect((await room.handle(new Request(PAIRING_ORIGIN + path, { method: "POST" }))).status).toBe(
      405,
    );
  }

  // Then: the service worker is confined to the owner application's pairing scope.
  expect(
    (await room.handle(new Request(PAIRING_ORIGIN + "/pair/sw.js"))).headers.get(
      "service-worker-allowed",
    ),
  ).toBe("/pair/");
});

test("corrupt persisted subscription data cannot survive reconstruction", async () => {
  // Given: persisted registration data contains fields outside the strict subscription contract.
  const f = await fixture();
  await f.subscribe();
  f.state().notificationSubscriptions[0].subscription.private = "must not survive";

  // When: a fresh Durable Object restores the stored room.
  f.reconstruct();

  // Then: the registration is discarded and cannot cause any push delivery.
  expect(((await (await f.request("GET")).json()) as { enabled: boolean }).enabled).toBe(false);
  await f.login();
  expect(f.delivered).toHaveLength(0);
});

test("automatic requests dispatch factual metadata and resolve read-only activity until their original expiry", async () => {
  // Given: an opted-in owner who explicitly enabled an allowance.
  const notices: unknown[] = [];
  const intents: string[] = [];
  const f = await fixture({
    send: async (_subscription, intent, _ttl, current, metadata) => {
      if (!current!()) return { outcome: "failed", failure: "fenced" };
      intents.push(intent);
      notices.push(metadata);
      return { outcome: "accepted", status: 201 };
    },
  });
  await f.subscribe();
  await f.send({ type: "policy.set", mode: "allow_all_until_disconnect" });
  // When: an allowed request is created and its notification is opened.
  const result = await f.login();
  // Then: no question is asked and resolution retains the same bounded activity route.
  expect(result.request.state).toBe("auto_approved");
  expect(notices).toEqual([{ informational: true }]);
  expect(await (await f.resolve(intents[0]!)).json()).toEqual({
    path: f.page.path,
    requestId: result.request.id,
  });
  f.advance(180_000);
  expect((await f.resolve(intents[0]!)).status).toBe(410);
});

test("admin diagnostics await bounded provider results while ordinary requests stay asynchronous", async () => {
  // Given: an opted-in browser and a provider whose response has not arrived.
  let finish!: (value: { outcome: "failed"; status: number }) => void;
  let started!: () => void;
  const ready = new Promise<void>((resolve) => {
    started = resolve;
  });
  const f = await fixture({
    background: true,
    send: async () => {
      started();
      return new Promise((resolve) => {
        finish = resolve;
      });
    },
  });
  await f.subscribe();
  let replied = false;

  // When: an authenticated operator asks to test the delivery path.
  const pending = f.admin().then((response) => {
    replied = true;
    return response;
  });
  await ready;
  await Promise.resolve();

  // Then: the request card exists, but operator diagnostics await the provider response.
  expect(f.state().requests).toHaveLength(1);
  expect(replied).toBe(false);
  finish({ outcome: "failed", status: 403 });
  const response = await pending;
  expect(response.status).toBe(202);
  expect(await response.json()).toEqual({
    requestState: "pending",
    notificationDelivery: "not_verified",
    providerDelivery: { accepted: 0, gone: 0, failed: 1, httpStatuses: { "403": 1 }, failures: {} },
  });
  expect(f.state().notificationSubscriptions).toHaveLength(1);
});

test.each(["timeout", "network", "crypto", "fenced", "invalid_input", "redirect"] as const)(
  "operator diagnostics expose only safe failure classification %s",
  async (failure) => {
    // Given: a subscribed browser and a failed encrypted delivery.
    const f = await fixture({
      background: true,
      send: async () => ({ outcome: "failed", failure }),
    });
    await f.subscribe();

    // When: the admin endpoint completes its bounded diagnostic.
    const response = await f.admin();

    // Then: provider failure is distinct from the pending request and physical receipt.
    expect(await response.json()).toEqual({
      requestState: "pending",
      notificationDelivery: "not_verified",
      providerDelivery: {
        accepted: 0,
        gone: 0,
        failed: 1,
        httpStatuses: {},
        failures: { [failure]: 1 },
      },
    });
    expect(f.state().requests).toHaveLength(1);
  },
);

test("operator diagnostics prune gone subscriptions and suppress adapter exception details", async () => {
  // Given: an expired subscription and a transport exception with private diagnostics.
  const gone = await fixture({ send: async () => ({ outcome: "gone", status: 410 }) });
  const broken = await fixture({
    send: async () => {
      throw new Error("private provider endpoint or key");
    },
  });
  await gone.subscribe();
  await broken.subscribe();

  // When: each is tested through the operator-only route.
  const goneResult = await (await gone.admin()).json();
  const brokenResult = await (await broken.admin()).json();

  // Then: only gone registrations are removed, and exceptions become a fixed classification.
  expect(goneResult.providerDelivery).toEqual({
    accepted: 0,
    gone: 1,
    failed: 0,
    httpStatuses: { "410": 1 },
    failures: {},
  });
  expect(gone.state().notificationSubscriptions).toHaveLength(0);
  expect(brokenResult.providerDelivery).toEqual({
    accepted: 0,
    gone: 0,
    failed: 1,
    httpStatuses: {},
    failures: { transport: 1 },
  });
  expect(JSON.stringify(brokenResult)).not.toContain("private");
});

test("the real encrypted sender aggregates mixed provider statuses across admitted browsers", async () => {
  // Given: three admitted browsers with subscriptions and a real RFC 8291/VAPID sender.
  const statuses = [201, 403, 410];
  const bodies: RequestInit[] = [];
  const f = await fixture({
    background: true,
    push: createPushPort(vapid, async (_endpoint, init) => {
      bodies.push(init);
      return new Response("private endpoint, authorization and provider body", {
        status: statuses[bodies.length - 1]!,
      });
    })!,
  });
  await f.subscribe();
  for (let index = 0; index < 2; index++) {
    const path = f.page.socket.messages.at(-1)!.handoffSvgPath as string;
    const invitation = path.replace("/pair/qr/join/", "/pair/join/").replace(/\.svg$/, "");
    const joined = await f.room.handle(new Request(PAIRING_ORIGIN + invitation));
    const cookie = joined.headers.get("set-cookie")!.split(";")[0]!;
    const response = await f.room.handle(
      new Request(PAIRING_ORIGIN + f.page.path + "/notifications", {
        method: "POST",
        headers: { ...f.headers(), cookie },
        body: JSON.stringify({ accountRevision: 0, subscription }),
      }),
    );
    expect(response.status).toBe(200);
  }

  // When: the admin route waits for all parallel encrypted deliveries.
  const response = await f.admin();
  const body = await response.text();

  // Then: only aggregate provider evidence is returned, and an expired subscription is removed.
  expect(response.status).toBe(202);
  expect(JSON.parse(body)).toEqual({
    requestState: "pending",
    notificationDelivery: "not_verified",
    providerDelivery: {
      accepted: 1,
      gone: 1,
      failed: 1,
      httpStatuses: { "201": 1, "403": 1, "410": 1 },
      failures: {},
    },
  });
  expect(bodies).toHaveLength(3);
  expect(f.state().notificationSubscriptions).toHaveLength(2);
  expect(body).not.toContain(subscription.endpoint);
  expect(body).not.toContain(subscription.keys.auth);
  expect(body).not.toContain(f.page.path);
  expect(body).not.toContain("private");
  expect(JSON.stringify(f.state())).not.toContain("providerDelivery");
});

test("disable during an admin send fences delivery without claiming provider acceptance", async () => {
  // Given: an opted-in browser whose delivery is waiting for its final current-consent check.
  let resume!: () => void;
  let entered!: () => void;
  const ready = new Promise<void>((resolve) => {
    entered = resolve;
  });
  const f = await fixture({
    background: true,
    send: async (_subscription, _intent, _ttl, current) => {
      entered();
      await new Promise<void>((resolve) => {
        resume = resolve;
      });
      return current!()
        ? { outcome: "accepted", status: 201 }
        : { outcome: "failed", failure: "fenced" };
    },
  });
  await f.subscribe();

  // When: the browser disables notifications before outbound authorization is checked.
  const pending = f.admin();
  await ready;
  await f.request("DELETE", { accountRevision: 0 });
  resume();

  // Then: the request remains visible while operator evidence records a fenced attempt.
  expect((await (await pending).json()).providerDelivery).toEqual({
    accepted: 0,
    gone: 0,
    failed: 1,
    httpStatuses: {},
    failures: { fenced: 1 },
  });
  expect(f.state().notificationSubscriptions).toHaveLength(0);
});

test("account reset during an admin send cannot return successful delivery diagnostics", async () => {
  // Given: a delivery waits for its final consent check.
  let resume!: () => void;
  let entered!: () => void;
  const ready = new Promise<void>((resolve) => {
    entered = resolve;
  });
  const f = await fixture({
    background: true,
    send: async (_subscription, _intent, _ttl, current) => {
      entered();
      await new Promise<void>((resolve) => {
        resume = resolve;
      });
      expect(current!()).toBe(false);
      return { outcome: "failed", failure: "fenced" };
    },
  });
  await f.subscribe();

  // When: the account is disconnected while the diagnostic is pending.
  const pending = f.admin();
  await ready;
  await f.send({ type: "account.disconnect" });
  resume();

  // Then: the admin route refuses the withdrawn target rather than reporting acceptance.
  expect((await pending).status).toBe(409);
  expect(f.state().notificationSubscriptions).toHaveLength(0);
});
