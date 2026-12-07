import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { PAIRING_CLIENT_HEADER, type PairingAttemptView } from "../src/pairing-room.ts";

/**
 * Runs the configured Worker in local workerd, so the Durable Object's hibernation calls,
 * storage and alarms are exercised by the real runtime rather than by test doubles.
 */

const JOIN_CODE_PREFIX = "/pair/qr/join/";

let server: ReturnType<typeof Bun.spawn>;
let origin: string;
let scratch: string;
const readers: Promise<unknown>[] = [];

beforeAll(async () => {
  scratch = await mkdtemp(join(tmpdir(), "gbb-pairing-workerd-"));
  server = Bun.spawn(
    [
      "wrangler",
      "dev",
      "--config",
      resolve("packages/mcp-plugin/wrangler.toml"),
      "--ip",
      "127.0.0.1",
      "--port",
      "0",
      "--inspector-port",
      "0",
      "--local",
      "--persist-to",
      scratch,
    ],
    {
      cwd: resolve("."),
      stdout: "pipe",
      stderr: "pipe",
      env: { ...process.env, WRANGLER_SEND_METRICS: "false" },
    },
  );
  const errors = new Response(server.stderr as ReadableStream).text();
  readers.push(errors);
  let ready!: (value: string) => void;
  const readiness = new Promise<string>((resolveReady) => {
    ready = resolveReady;
  });
  readers.push(
    (async () => {
      let output = "";
      for await (const chunk of server.stdout as ReadableStream<Uint8Array>) {
        output = (output + new TextDecoder().decode(chunk)).slice(-8_000);
        const address = output.match(/Ready on (http:\/\/127\.0\.0\.1:\d+)/);
        if (address) ready(address[1]!);
      }
    })(),
  );

  let timer: ReturnType<typeof setTimeout>;
  try {
    origin = await Promise.race([
      readiness,
      server.exited.then(async () => {
        throw new Error(`Local Wrangler exited before readiness: ${await errors}`);
      }),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("Local Wrangler did not become ready")), 30_000);
      }),
    ]);
  } finally {
    clearTimeout(timer!);
  }
}, 45_000);

afterAll(async () => {
  server?.kill();
  await server?.exited;
  await Promise.allSettled(readers);
  if (scratch) await rm(scratch, { recursive: true, force: true });
}, 10_000);

/** Resolves with the next state message the page socket receives. */
function nextState(socket: WebSocket): Promise<Record<string, unknown>> {
  return new Promise((resolveMessage, reject) => {
    const timer = setTimeout(() => reject(new Error("No page state arrived")), 15_000);
    socket.onmessage = (event) => {
      clearTimeout(timer);
      resolveMessage(JSON.parse(String(event.data)) as Record<string, unknown>);
    };
    socket.onerror = () => {
      clearTimeout(timer);
      reject(new Error("The page socket failed"));
    };
  });
}

function claimCookie(response: Response): string {
  const cookie = response.headers.get("set-cookie")?.split(";")[0] ?? "";
  expect(cookie.length > 0).toBe(true);
  return cookie;
}

function openPage(path: string, cookie: string): Promise<WebSocket> {
  return new Promise((resolveSocket, reject) => {
    // Bun accepts client headers; the shared DOM declaration exposes browser arguments only.
    const BunWebSocket = WebSocket as unknown as {
      new (url: string, options: { headers: Record<string, string> }): WebSocket;
    };
    const socket = new BunWebSocket(`${origin.replace("http", "ws")}${path}/ws`, {
      headers: { cookie, origin },
    });
    const timer = setTimeout(() => reject(new Error("The page socket did not open")), 15_000);
    socket.onopen = () => {
      clearTimeout(timer);
      resolveSocket(socket);
    };
    socket.onerror = () => {
      clearTimeout(timer);
      reject(new Error("The page socket did not open"));
    };
  });
}

describe("access page sessions in the Cloudflare runtime", () => {
  test("a passive tab cannot withdraw or preserve another tab's unlocked source", async () => {
    // Given: a real bound connection with one unlocked source and one passive admitted tab.
    let id = 0;
    const callTool = (name: string, args: Record<string, unknown>) =>
      fetch(`${origin}/mcp`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: ++id,
          method: "tools/call",
          params: { name, arguments: args },
        }),
      }).then((response) => response.json());
    const guide = await callTool("bitwarden_pairing_guide", {});
    const { pageUrl, connection } = guide.result.structuredContent as {
      pageUrl: string;
      connection: string;
    };
    const claimed = await fetch(`${origin}${new URL(pageUrl).pathname}`, { redirect: "manual" });
    const path = new URL(claimed.headers.get("location")!).pathname;
    const cookie = claimCookie(claimed);
    const source = await openPage(path, cookie);
    await nextState(source);
    const passive = await openPage(path, cookie);
    await nextState(passive);
    try {
      const unlocked = [nextState(source), nextState(passive)];
      source.send(JSON.stringify({ type: "unlocked", account: { label: "Owner example" } }));
      await Promise.all(unlocked);
      const waiting = [nextState(source), nextState(passive)];
      source.send(JSON.stringify({ type: "bind" }));
      const ceremony = await Promise.all(waiting);
      const code = (ceremony[0]!.challenge as { code: string }).code;
      const active = [nextState(source), nextState(passive)];
      const confirmed = await callTool("bitwarden_pairing_confirm", { connection, code });
      expect(confirmed.result.structuredContent).toEqual({ status: "bound" });
      expect((await Promise.all(active)).map((message) => message.state)).toEqual([
        "active",
        "active",
      ]);

      // When: the passive tab reports lock, followed by a poll on its ordered live transport.
      const afterPassiveLock = nextState(passive);
      passive.send(JSON.stringify({ type: "lock" }));
      passive.send(JSON.stringify({ type: "poll" }));

      // Then: its unrelated lock leaves the real source active.
      expect(await afterPassiveLock).toMatchObject({ state: "active" });

      // When: the actual source closes, workerd delivers its close callback while the passive tab remains.
      const withdrawn = nextState(passive);
      source.close(1000);

      // Then: the callback broadcasts suspended access before any tool read can reconcile it.
      expect(await withdrawn).toMatchObject({ state: "suspended" });
      expect(
        (await callTool("bitwarden_pairing_status", { connection })).result.structuredContent,
      ).toEqual({ state: "suspended" });
      const refused = await callTool("bitwarden_request_login", {
        connection,
        website: "https://example.com",
      });
      expect(refused.result.isError).toBe(true);
      expect(refused.result.structuredContent.error).toMatchObject({
        code: "SESSION_NOT_ACTIVE",
        nextAction: "ask_user",
      });
      expect(refused.result.structuredContent.error.message).toContain("suspended");
    } finally {
      source.close(1000);
      passive.close(1000);
    }
  }, 45_000);

  test("a claimed link opens a page whose sockets hibernate, count each other and hand off", async () => {
    // Given: a pairing link issued by the Worker, and an owner who opens it
    const attempt = (await (
      await fetch(`${origin}/pair/bootstrap`, { method: "POST" })
    ).json()) as PairingAttemptView;
    const claimed = await fetch(`${origin}${new URL(attempt.pageUrl).pathname}`, {
      redirect: "manual",
    });
    const path = new URL(claimed.headers.get("location")!).pathname;
    const cookie = claimCookie(claimed);

    // When: two tabs of the admitted browser open the page and the first polls.
    const first = await openPage(path, cookie);
    const initial = await nextState(first);
    const second = await openPage(path, cookie);
    await nextState(second);
    first.send(JSON.stringify({ type: "poll" }));
    const polled = await nextState(first);

    // Then: the hibernating sockets are counted, and the current code leads to the same page
    expect(claimed.status).toBe(302);
    expect(initial).toMatchObject({ type: "state", openPages: 1 });
    expect(polled).toMatchObject({ type: "state", openPages: 2 });
    expect(typeof initial.pairingExpiresInMs).toBe("number");
    expect(initial.terminalReason).toBeNull();
    const codePath = String(polled.handoffSvgPath);
    const code = codePath.slice(JOIN_CODE_PREFIX.length, -".svg".length);
    const image = await fetch(`${origin}${codePath}`);
    const joined = await fetch(`${origin}/pair/join/${code}`, { redirect: "manual" });
    expect(joined.status).toBe(302);
    const secondBrowserCookie = claimCookie(joined);
    // The handoff leads to this deployment's own origin, where the session exists.
    expect(attempt.pageUrl).toStartWith(`${origin}/pair/b.`);
    expect(claimed.headers.get("location")).toBe(`${origin}${path}`);
    expect(joined.headers.get("location")).toBe(`${origin}${path}`);
    expect(image.headers.get("content-type")).toBe("image/svg+xml");

    // And: the page and its script reach a real browser with the strict headers
    const page = await fetch(`${origin}${path}`, { headers: { cookie: secondBrowserCookie } });
    expect(page.status).toBe(200);
    // And: copying the address alone never admits another browser.
    expect((await fetch(`${origin}${path}`)).status).toBe(409);
    const script = await fetch(`${origin}/pair/app.js`);
    expect(page.headers.get("content-security-policy")).toContain("frame-ancestors 'none'");
    expect(page.headers.get("x-frame-options")).toBe("DENY");
    expect(script.headers.get("content-type")).toBe("text/javascript; charset=utf-8");
    expect(await script.text()).toContain("new WebSocket");

    first.close(1000);
    second.close(1000);
  }, 30_000);

  test("a client cannot buy extra links by forging the internal caller address", async () => {
    // Given: one client that asks for a minute's worth of links, each time forging a
    // different internal caller address
    const issue = (forged: string) =>
      fetch(`${origin}/pair/bootstrap`, {
        method: "POST",
        headers: { [PAIRING_CLIENT_HEADER]: forged },
      });
    for (let index = 0; index < 20; index += 1) await issue(`203.0.113.${index}`);

    // When: it asks once more
    const limited = await issue("203.0.113.250");

    // Then: it is held back like any other request from its real address
    expect(limited.status).toBe(429);
    expect(limited.headers.get("retry-after")).toMatch(/^\d+$/);
  }, 30_000);

  test("one full binding: the page and Grok Bot confirm the same fresh code on two live sockets", async () => {
    // Given: Grok Bot asks for a pairing link through the real MCP endpoint
    const guide = await (
      await fetch(`${origin}/mcp`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "tools/call",
          params: { name: "bitwarden_pairing_guide", arguments: {} },
        }),
      })
    ).json();
    const guidePayload = JSON.parse(guide.result.content[0].text) as {
      pageUrl: string;
      connection: string;
      steps: string[];
    };
    expect(guidePayload.connection).toMatch(/^c\.[0-9a-z]{22}$/);
    expect(guidePayload.steps.join(" ")).toContain("bitwarden_pairing_confirm");

    // And: the owner opens the link on the page
    const claimed = await fetch(`${origin}${new URL(guidePayload.pageUrl).pathname}`, {
      redirect: "manual",
    });
    expect(guidePayload.pageUrl).toStartWith(`${origin}/pair/b.`);
    expect(claimed.headers.get("location")).toStartWith(`${origin}/pair/s.`);
    const path = new URL(claimed.headers.get("location")!).pathname;
    const cookie = claimCookie(claimed);

    // When: two copies of the page open live sockets
    const everyMessage = (socket: WebSocket): Promise<Record<string, unknown>>[] => {
      const received: Promise<Record<string, unknown>>[] = [];
      const next = (): Promise<Record<string, unknown>> =>
        new Promise((resolveMessage, reject) => {
          const timer = setTimeout(() => reject(new Error("No page state arrived")), 15_000);
          socket.addEventListener(
            "message",
            (event) => {
              clearTimeout(timer);
              const promise = next();
              received.push(promise);
              resolveMessage(JSON.parse(String(event.data)) as Record<string, unknown>);
            },
            { once: true },
          );
          socket.addEventListener(
            "error",
            () => {
              clearTimeout(timer);
              reject(new Error("The page socket failed"));
            },
            { once: true },
          );
        });
      received.push(next());
      return received;
    };

    const first = await openPage(path, cookie);
    const firstMessages = everyMessage(first);
    const initial = await firstMessages[0]!;
    expect(initial).toMatchObject({ type: "state", state: "opened", account: null });

    // And: the page reports the unlocked Bitwarden account, so the session is unlocked
    first.send(JSON.stringify({ type: "unlocked", account: { label: "Owner example" } }));
    const unlocked = await firstMessages[1]!;
    expect(unlocked).toMatchObject({ type: "state", state: "unlocked", account: "Owner example" });

    // And: the owner presses Approve, so both copies hear the fresh code
    const second = await openPage(path, cookie);
    const secondMessages = everyMessage(second);
    const secondInitial = await secondMessages[0]!;
    expect(secondInitial).toMatchObject({ type: "state", state: "unlocked" });
    first.send(JSON.stringify({ type: "bind" }));
    const awaitingFirst = await firstMessages[2]!;
    const awaitingSecond = await secondMessages[1]!;
    const code = String(
      awaitingFirst.challenge && (awaitingFirst.challenge as { code: string }).code,
    );
    expect(code).toMatch(/^[0-9]{6}$/);
    expect((awaitingSecond.challenge as { code: string }).code).toBe(code);
    expect(awaitingFirst).toMatchObject({ type: "state", state: "awaiting_confirmation" });

    // And: a wrong code refuses exactly like every other failed confirmation
    const refused = await (
      await fetch(`${origin}/mcp`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 2,
          method: "tools/call",
          params: {
            name: "bitwarden_pairing_confirm",
            arguments: {
              connection: guidePayload.connection,
              code: "000000" === code ? "111111" : "000000",
            },
          },
        }),
      })
    ).json();
    expect(refused.result.isError).toBe(true);
    expect(refused.result.structuredContent.error.code).toBe("PAIRING_NOT_CONFIRMED");

    // And: the owner can void the challenge with Show a new code; both copies hear the
    // fresh code and the old one can no longer bind
    first.send(JSON.stringify({ type: "bind" }));
    const renewedFirst = await firstMessages[3]!;
    const renewedSecond = await secondMessages[2]!;
    const freshCode = String((renewedFirst.challenge as { code: string }).code);
    expect(renewedFirst).toMatchObject({ type: "state", state: "awaiting_confirmation" });
    expect(freshCode).not.toBe(code);
    expect((renewedSecond.challenge as { code: string }).code).toBe(freshCode);
    const stale = await (
      await fetch(`${origin}/mcp`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 5,
          method: "tools/call",
          params: {
            name: "bitwarden_pairing_confirm",
            arguments: { connection: guidePayload.connection, code },
          },
        }),
      })
    ).json();
    expect(stale.result.structuredContent.error.code).toBe("PAIRING_NOT_CONFIRMED");

    // When: Grok Bot confirms the code the owner read out
    const bound = await (
      await fetch(`${origin}/mcp`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 3,
          method: "tools/call",
          params: {
            name: "bitwarden_pairing_confirm",
            arguments: { connection: guidePayload.connection, code: freshCode },
          },
        }),
      })
    ).json();

    // Then: the binding is the only answer, and both live sockets hear the active state
    expect(bound.result.structuredContent).toEqual({ status: "bound" });
    const activeFirst = await firstMessages[4]!;
    const activeSecond = await secondMessages[3]!;
    expect(activeFirst).toMatchObject({ type: "state", state: "active" });
    expect(activeFirst.pairingExpiresInMs).toBeNull();
    expect(activeFirst.terminalReason).toBeNull();
    expect(typeof activeFirst.boundAt).toBe("string");
    expect(activeSecond).toMatchObject({ type: "state", state: "active" });

    // And: the status tool reports the bound session, and the page asset still loads
    const status = await (
      await fetch(`${origin}/mcp`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 4,
          method: "tools/call",
          params: {
            name: "bitwarden_pairing_status",
            arguments: { connection: guidePayload.connection },
          },
        }),
      })
    ).json();
    expect(status.result.structuredContent).toEqual({ state: "active" });
    const script = await fetch(`${origin}/pair/app.js`);
    expect(await script.text()).toContain("notifyBitwardenUnlocked");

    first.close(1000);
    second.close(1000);
  }, 45_000);

  test("one full approval flow with two live sockets: request, both copies see it, decide on one, and an allowance auto-approves the next", async () => {
    // Given: a bound session with two live copies, driven through the real runtime
    const guide = await (
      await fetch(`${origin}/mcp`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "tools/call",
          params: { name: "bitwarden_pairing_guide", arguments: {} },
        }),
      })
    ).json();
    const guidePayload = JSON.parse(guide.result.content[0].text) as {
      pageUrl: string;
      connection: string;
    };
    const claimed = await fetch(`${origin}${new URL(guidePayload.pageUrl).pathname}`, {
      redirect: "manual",
    });
    expect(guidePayload.pageUrl).toStartWith(`${origin}/pair/b.`);
    expect(claimed.headers.get("location")).toStartWith(`${origin}/pair/s.`);
    const path = new URL(claimed.headers.get("location")!).pathname;
    const cookie = claimCookie(claimed);

    const queue = (socket: WebSocket, label: string): Promise<Record<string, unknown>>[] => {
      const received: Promise<Record<string, unknown>>[] = [];
      const next = (): Promise<Record<string, unknown>> =>
        new Promise((resolveMessage, reject) => {
          const timer = setTimeout(() => reject(new Error("No page state arrived")), 15_000);
          socket.addEventListener(
            "message",
            (event) => {
              clearTimeout(timer);
              const message = JSON.parse(String(event.data)) as Record<string, unknown>;
              const promise = next();
              received.push(promise);
              resolveMessage(message);
            },
            { once: true },
          );
          socket.addEventListener(
            "error",
            () => {
              clearTimeout(timer);
              reject(new Error("The page socket failed"));
            },
            { once: true },
          );
        });
      received.push(next());
      return received;
    };

    const callTool = (id: number, name: string, args: Record<string, unknown>) =>
      fetch(`${origin}/mcp`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id,
          method: "tools/call",
          params: { name, arguments: args },
        }),
      }).then((response) => response.json());

    const first = await openPage(path, cookie);
    const firstMessages = queue(first, "1");
    const second = await openPage(path, cookie);
    const secondMessages = queue(second, "2");
    await firstMessages[0]!;
    await secondMessages[0]!;

    first.send(JSON.stringify({ type: "unlocked", account: { label: "Owner example" } }));
    const unlocked = await firstMessages[1]!;
    expect(unlocked).toMatchObject({ type: "state", state: "unlocked" });
    first.send(JSON.stringify({ type: "bind" }));
    const awaiting = await firstMessages[2]!;
    const code = String((awaiting.challenge as { code: string }).code);
    expect((await secondMessages[2]!).challenge).toEqual(awaiting.challenge);

    const bound = await callTool(2, "bitwarden_pairing_confirm", {
      connection: guidePayload.connection,
      code,
    });
    expect(bound.result.structuredContent).toEqual({ status: "bound" });
    await firstMessages[3]!;
    await secondMessages[3]!;

    // When: Grok Bot asks for a login and both copies are watching
    const created = await callTool(3, "bitwarden_request_login", {
      connection: guidePayload.connection,
      website: "https://portal.example.com",
      reason: "Signing the quarterly report",
    });
    const request = created.result.structuredContent.request as {
      id: string;
      website: string;
      reason: string;
      state: string;
    };

    // Then: the tool reply is exactly the decision record, and both copies see the pending request
    expect(Object.keys(request).sort()).toEqual(["id", "reason", "state", "website"]);
    expect(request.state).toBe("pending");
    const pendingFirst = await firstMessages[4]!;
    const pendingSecond = await secondMessages[4]!;
    for (const message of [pendingFirst, pendingSecond]) {
      const requests = message.requests as Array<Record<string, unknown>>;
      expect(requests).toHaveLength(1);
      expect(Object.keys(requests[0]!).sort()).toEqual([
        "createdAt",
        "expiresAt",
        "id",
        "reason",
        "state",
        "website",
      ]);
      expect(requests[0]).toMatchObject({
        id: request.id,
        website: "https://portal.example.com",
        reason: "Signing the quarterly report",
        state: "pending",
      });
    }

    // And: the owner approves on the first copy and the second copy hears the outcome
    first.send(JSON.stringify({ type: "request.decide", id: request.id, decision: "approve" }));
    const decidedFirst = await firstMessages[5]!;
    const decidedSecond = await secondMessages[5]!;
    expect((decidedFirst.requests as Array<{ state: string }>)[0]!.state).toBe("approved");
    expect((decidedSecond.requests as Array<{ state: string }>)[0]!.state).toBe("approved");

    // And: the result tool reports the decision and nothing more
    const result = await callTool(4, "bitwarden_request_result", {
      connection: guidePayload.connection,
      request: request.id,
    });
    expect(result.result.structuredContent).toEqual({
      request: {
        id: request.id,
        website: "https://portal.example.com",
        reason: "Signing the quarterly report",
        state: "approved",
      },
    });

    // And: under a timed allowance the next request is auto-approved on both copies
    first.send(
      JSON.stringify({ type: "policy.set", mode: "allow_all_timed", duration: "10_minutes" }),
    );
    const allowanceFirst = await firstMessages[6]!;
    const allowanceSecond = await secondMessages[6]!;
    expect(allowanceFirst).toMatchObject({ mode: "allow_all_timed" });
    expect(allowanceSecond).toMatchObject({ mode: "allow_all_timed" });
    expect((allowanceFirst.policy as { allowance: unknown }).allowance).toBeDefined();

    const auto = await callTool(5, "bitwarden_request_login", {
      connection: guidePayload.connection,
      website: "https://next.example.com",
    });
    expect((auto.result.structuredContent.request as { state: string }).state).toBe(
      "auto_approved",
    );
    const autoFirst = await firstMessages[7]!;
    const autoSecond = await secondMessages[7]!;
    expect((autoFirst.requests as Array<{ state: string }>)[0]!.state).toBe("auto_approved");
    expect((autoSecond.requests as Array<{ state: string }>)[0]!.state).toBe("auto_approved");
    // And: the arrival changed no mode or allowance
    expect(autoFirst).toMatchObject({ mode: "allow_all_timed" });

    first.close(1000);
    second.close(1000);
  }, 60_000);
});
