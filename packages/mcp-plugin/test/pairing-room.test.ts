import { describe, expect, test } from "bun:test";

import mcpWorker, { type McpPluginEnv } from "../src/index.ts";
import {
  BOOTSTRAP_TTL_MS,
  CLAIMED_LINK_GRACE_MS,
  HANDOFF_TTL_MS,
  IDLE_SESSION_TTL_MS,
  MAX_BOOTSTRAPS_PER_CLIENT_MINUTE,
  MAX_LIVE_BOOTSTRAPS,
  PAIRING_CLIENT_HEADER,
  PAIRING_ORIGIN,
  type PairingAttemptView,
  PairingRoom,
  type PairingRuntime,
  PairingSessionDurableObject,
  type PairingSocket,
} from "../src/pairing-room.ts";

const START = 1_700_000_000_000;
const SESSION_PATH_RE = /^\/pair\/s\.[A-Za-z0-9_-]{22}$/;
const JOIN_QR_PREFIX = "/pair/qr/join/";

type PageState = { handoffSvgPath: string; handoffExpiresInMs: number; openPages: number };

/** Deterministic pseudo-random bytes (xorshift32): reproducible, yet tokens never repeat. */
function counterRandom(): (size: number) => Uint8Array {
  let state = 0x9e3779b9;
  return (size) => {
    const bytes = new Uint8Array(size);
    for (let index = 0; index < size; index += 1) {
      state ^= state << 13;
      state ^= state >>> 17;
      state ^= state << 5;
      bytes[index] = state & 255;
    }
    return bytes;
  };
}

class FakeSocket implements PairingSocket {
  readyState = 1;
  readonly received: string[] = [];
  attachment: unknown = null;

  constructor(private readonly deliver: (data: string) => void = () => {}) {}

  send(data: string): void {
    this.received.push(data);
    this.deliver(data);
  }

  close(): void {
    this.readyState = 3;
  }

  serializeAttachment(attachment: unknown): void {
    this.attachment = attachment;
  }

  deserializeAttachment(): unknown {
    return this.attachment;
  }
}

class MemoryRuntime implements PairingRuntime {
  readonly records = new Map<string, unknown>();
  readonly live: PairingSocket[] = [];
  alarm: number | null = null;

  readonly storage = {
    get: async (key: string) => this.records.get(key),
    put: async (key: string, value: unknown) => {
      this.records.set(key, structuredClone(value));
    },
    delete: async (key: string) => {
      this.records.delete(key);
    },
    getAlarm: async () => this.alarm,
    setAlarm: async (time: number) => {
      this.alarm = time;
    },
    deleteAlarm: async () => {
      this.alarm = null;
    },
  };

  sockets(): readonly PairingSocket[] {
    return this.live;
  }

  accept(socket: PairingSocket): void {
    this.live.push(socket);
  }
}

interface SocketPair {
  readonly 0: FakeSocket;
  readonly 1: FakeSocket;
}

interface Harness {
  readonly room: PairingRoom;
  readonly runtime: MemoryRuntime;
  advance(milliseconds: number): void;
  openSocket(sessionPath: string): Promise<SocketPair>;
  poll(pair: SocketPair): Promise<PageState>;
  stored(): { bootstraps: Record<string, unknown>; sessions: Record<string, unknown> };
}

function harness(runtime = new MemoryRuntime()): Harness {
  let now = START;
  let pair: SocketPair | null = null;
  const pending: Promise<void>[] = [];
  const room = new PairingRoom(runtime, {
    random: counterRandom(),
    now: () => now,
    webSocketPair: () => {
      const server = new FakeSocket();
      const client = new FakeSocket((data) => {
        pending.push(room.webSocketMessage(server, data));
      });
      pair = { 0: client, 1: server };
      return pair;
    },
  });

  const settle = async () => {
    while (pending.length > 0) await Promise.all(pending.splice(0));
  };

  return {
    room,
    runtime,
    advance: (milliseconds) => {
      now += milliseconds;
    },
    openSocket: async (sessionPath) => {
      const response = await room.handle(get(`${sessionPath}/ws`, { upgrade: "websocket" }));
      await settle();
      const opened = pair;
      pair = null;
      if (!opened) throw new Error("The room did not open a socket");
      expect(response.status).toBe(101);
      return opened;
    },
    poll: async (pair) => {
      const before = pair[1].received.length;
      pair[0].send(JSON.stringify({ type: "poll" }));
      await settle();
      expect(pair[1].received).toHaveLength(before + 1);
      return JSON.parse(pair[1].received.at(-1)!) as PageState;
    },
    stored: () =>
      (runtime.records.get("room") ?? { bootstraps: {}, sessions: {} }) as {
        bootstraps: Record<string, unknown>;
        sessions: Record<string, unknown>;
      },
  };
}

function get(path: string, headers: Record<string, string> = {}): Request {
  return new Request(`${PAIRING_ORIGIN}${path}`, { headers });
}

function bootstrapPost(clientIp?: string): Request {
  return new Request(`${PAIRING_ORIGIN}/pair/bootstrap`, {
    method: "POST",
    headers: { [PAIRING_CLIENT_HEADER]: clientIp ?? "" },
  });
}

function codeOf(codePath: string): string {
  return codePath.slice(JOIN_QR_PREFIX.length, -".svg".length);
}

async function createLink(room: PairingRoom, clientIp?: string): Promise<PairingAttemptView> {
  const response = await room.handle(bootstrapPost(clientIp));
  expect(response.status).toBe(200);
  return (await response.json()) as PairingAttemptView;
}

async function claimLink(room: PairingRoom, attempt: PairingAttemptView): Promise<string> {
  const response = await room.handle(get(new URL(attempt.pageUrl).pathname));
  expect(response.status).toBe(302);
  return new URL(response.headers.get("location")!).pathname;
}

async function openedPage(h: Harness): Promise<string> {
  return claimLink(h.room, await createLink(h.room));
}

describe("anonymous access page sessions", () => {
  test("an unopened pairing link expires after three minutes and a new one is required", async () => {
    // Given: a pairing link issued at a fixed time
    const h = harness();
    const attempt = await createLink(h.room);

    // When: nobody opens it before the three-minute window ends
    h.advance(BOOTSTRAP_TTL_MS + 1);
    const page = await h.room.handle(get(new URL(attempt.pageUrl).pathname));
    const code = await h.room.handle(get(new URL(attempt.qrSvgUrl).pathname));

    // Then: neither the link nor its code can be used, and the reply named the window
    expect(page.status).toBe(410);
    expect(await page.text()).toContain("has expired");
    expect(code.status).toBe(410);
    expect(attempt.ttlSeconds).toBe(180);
    expect(attempt.expiresAt).toBe(new Date(START + BOOTSTRAP_TTL_MS).toISOString());
    expect(attempt.pageUrl).toMatch(/^https:\/\/gbb\.salir\.one\/pair\/b\.[A-Za-z0-9_-]{22}$/);
    expect(attempt.qrSvgUrl).toBe(`${attempt.pageUrl}/qr.svg`);
  });

  test("an opened link leads to one unguessable page address and stops working after its grace period", async () => {
    // Given: a pairing link the owner opens one second after it was issued
    const h = harness();
    const attempt = await createLink(h.room);
    const linkPath = new URL(attempt.pageUrl).pathname;
    h.advance(1_000);

    // When: the link redirects, then is opened again inside, and after, the grace period
    const sessionPath = await claimLink(h.room, attempt);
    h.advance(CLAIMED_LINK_GRACE_MS - 2_000);
    const retried = await h.room.handle(get(linkPath));
    h.advance(3_000);
    const late = await h.room.handle(get(linkPath));
    const lateCode = await h.room.handle(get(new URL(attempt.qrSvgUrl).pathname));

    // Then: only the grace period keeps the link usable, and the page address never changes
    expect(sessionPath).toMatch(SESSION_PATH_RE);
    expect(retried.status).toBe(302);
    expect(retried.headers.get("location")).toBe(`${PAIRING_ORIGIN}${sessionPath}`);
    expect(late.status).toBe(410);
    expect(lateCode.status).toBe(410);
  });

  test("another browser joins with the current code while an old code is refused", async () => {
    // Given: an open access page showing its current handoff code
    const h = harness();
    const path = await openedPage(h);
    const pair = await h.openSocket(path);
    const codePath = (await h.poll(pair)).handoffSvgPath;

    // When: a second browser scans the code, then scans it again after thirty seconds
    const codeImage = await h.room.handle(get(codePath));
    const joined = await h.room.handle(get(`/pair/join/${codeOf(codePath)}`));
    h.advance(HANDOFF_TTL_MS);
    const stale = await h.room.handle(get(`/pair/join/${codeOf(codePath)}`));
    const staleImage = await h.room.handle(get(codePath));
    const malformed = await h.room.handle(get("/pair/join/not-a-real-code-at-all"));

    // Then: the current code leads to the same page address and every old or malformed code is refused
    expect(codeImage.status).toBe(200);
    expect(codeImage.headers.get("content-type")).toBe("image/svg+xml");
    expect(await codeImage.text()).toContain("<svg");
    expect(joined.status).toBe(302);
    expect(joined.headers.get("location")).toBe(`${PAIRING_ORIGIN}${path}`);
    for (const refused of [stale, staleImage, malformed]) {
      expect(refused.status).toBe(410);
      expect(await refused.text()).toContain("has changed");
    }
  });

  test("the handoff code changes every thirty seconds", async () => {
    // Given: an open access page
    const h = harness();
    const path = await openedPage(h);
    const pair = await h.openSocket(path);

    // When: the page polls before and after the current code expires
    const first = await h.poll(pair);
    h.advance(5_000);
    const soon = await h.poll(pair);
    h.advance(HANDOFF_TTL_MS);
    const later = await h.poll(pair);

    // Then: the code stays the same inside its window and is replaced once the window ends
    expect(first.handoffExpiresInMs).toBe(HANDOFF_TTL_MS);
    expect(soon.handoffSvgPath).toBe(first.handoffSvgPath);
    expect(later.handoffSvgPath).not.toBe(first.handoffSvgPath);
    expect(later.handoffExpiresInMs).toBe(HANDOFF_TTL_MS);
  });

  test("every open copy is counted and reported to the others", async () => {
    // Given: the same access page open in two browsers
    const h = harness();
    const path = await openedPage(h);
    const one = await h.openSocket(path);
    const two = await h.openSocket(path);

    // When: the runtime reports the first browser's copy as closed
    const before = await h.poll(one);
    one[1].readyState = 3;

    // Then: both copies were counted, and the remaining browser sees the count fall
    expect(before.openPages).toBe(2);
    expect((await h.poll(two)).openPages).toBe(1);
  });

  test("the page socket ignores anything that is not a poll and closes once its page is gone", async () => {
    // Given: an open access page, a stray socket for a page that no longer exists, and a socket
    // whose attachment cannot be read
    const h = harness();
    const path = await openedPage(h);
    const { 1: server } = await h.openSocket(path);
    const stray = new FakeSocket();
    stray.serializeAttachment({ sessionId: "s.unknownunknownunknownunknown" });
    const unreadable = new FakeSocket();
    unreadable.deserializeAttachment = () => {
      throw new Error("no attachment was ever stored");
    };

    // When: the page sends noise, and each stray socket asks for state
    await h.room.webSocketMessage(server, "not json");
    await h.room.webSocketMessage(server, new Uint8Array([1, 2, 3]).buffer);
    await h.room.webSocketMessage(server, JSON.stringify({ type: "set_mode", mode: "allow_all" }));
    await h.room.webSocketMessage(stray, JSON.stringify({ type: "poll" }));
    await h.room.webSocketMessage(new FakeSocket(), JSON.stringify({ type: "poll" }));
    await h.room.webSocketMessage(unreadable, JSON.stringify({ type: "poll" }));

    // Then: nothing changes for noise, and only the socket of a vanished page is closed
    expect(server.received).toHaveLength(1);
    expect(server.readyState).toBe(1);
    expect(stray.readyState).toBe(3);
    expect(stray.received).toHaveLength(0);
    expect(unreadable.readyState).toBe(1);
  });

  test("unknown addresses and query strings are refused without details", async () => {
    // Given: a pairing room that holds one real page
    const h = harness();
    const path = await openedPage(h);

    // When: a visitor follows an unknown address, or adds a query string to a real one
    const unknownPage = await h.room.handle(get("/pair/s.unknownunknownunknownunknown"));
    const unknownRoute = await h.room.handle(get("/pair/else"));
    const queried = await h.room.handle(get(`${path}?code=1`));
    const queriedBootstrap = await h.room.handle(get("/pair/bootstrap?x=1"));

    // Then: each is refused, the unknown ones as not found, and none reveals the real page
    const unknownText = await unknownPage.text();
    expect(unknownPage.status).toBe(404);
    expect(unknownText).toContain("not valid");
    expect(unknownRoute.status).toBe(404);
    expect(queried.status).toBe(400);
    expect(queriedBootstrap.status).toBe(400);
    expect(unknownText).not.toContain(path.slice("/pair/".length));
  });

  test("a socket request needs a known page and a WebSocket upgrade", async () => {
    // Given: a pairing room that holds one real page
    const h = harness();
    const path = await openedPage(h);

    // When: a socket is requested for an unknown page, and for the real page without an upgrade
    const unknown = await h.room.handle(
      get("/pair/s.unknownunknownunknownunknown/ws", { upgrade: "websocket" }),
    );
    const plain = await h.room.handle(get(`${path}/ws`));

    // Then: both are refused before any socket is opened
    expect(unknown.status).toBe(404);
    expect(plain.status).toBe(426);
    expect(h.runtime.live).toHaveLength(0);
  });

  test("link creation is limited per client per minute and in total", async () => {
    // Given: one client that asks for the most links a minute allows
    const h = harness();
    for (let index = 0; index < MAX_BOOTSTRAPS_PER_CLIENT_MINUTE; index += 1) {
      await createLink(h.room, "203.0.113.1");
    }

    // When: that client asks once more, another client asks, and the minute passes
    const limited = await h.room.handle(bootstrapPost("203.0.113.1"));
    const other = await h.room.handle(bootstrapPost("203.0.113.2"));
    h.advance(61_000);
    const afterMinute = await h.room.handle(bootstrapPost("203.0.113.1"));

    // Then: only the first client is held back, with a retry time, until its minute ends
    expect(limited.status).toBe(429);
    expect(limited.headers.get("retry-after")).toBe("60");
    expect(((await limited.json()) as { error: { code: string } }).error.code).toBe(
      "PAIRING_RATE_LIMITED",
    );
    expect(other.status).toBe(200);
    expect(afterMinute.status).toBe(200);
  });

  test("link creation stops once too many unused links exist", async () => {
    // Given: a stored room already holding one unused link fewer than the limit
    const runtime = new MemoryRuntime();
    const bootstraps: Record<string, unknown> = {};
    for (let index = 0; index < MAX_LIVE_BOOTSTRAPS - 1; index += 1)
      bootstraps[`b.seeded-${index}`] = {
        expiresAt: START + BOOTSTRAP_TTL_MS,
        claimedAt: null,
        sessionId: null,
        connection: "",
      };
    runtime.records.set("room", { bootstraps, sessions: {}, windows: {} });
    const h = harness(runtime);

    // And: another client takes the last free link through the real request path
    expect((await h.room.handle(bootstrapPost("2001:db8::2"))).status).toBe(200);

    // When: one more client asks for a link
    const response = await h.room.handle(bootstrapPost("198.51.100.9"));

    // Then: it is asked to wait, and every stored link still expires within three minutes
    expect(response.status).toBe(429);
    expect(response.headers.get("retry-after")).toBe("180");
    expect(Object.keys(h.stored().bootstraps)).toHaveLength(MAX_LIVE_BOOTSTRAPS);
  });

  test("expired links, used links and idle pages are removed while open pages are kept", async () => {
    // Given: one unused link, one used link whose page nobody keeps open, and one open page
    const h = harness();
    const unused = await createLink(h.room);
    const abandoned = await openedPage(h);
    const kept = await openedPage(h);
    await h.openSocket(kept);

    // When: the links expire, the grace period passes, and a day goes by before the next request
    h.advance(IDLE_SESSION_TTL_MS + 1);
    await createLink(h.room, "203.0.113.5");
    const stored = h.stored();

    // Then: only the page with an open copy survives, next to the link that was just issued
    expect(Object.keys(stored.sessions)).toEqual([kept.slice("/pair/".length)]);
    expect(Object.keys(stored.bootstraps)).toHaveLength(1);
    expect((await h.room.handle(get(new URL(unused.pageUrl).pathname))).status).toBe(404);
    expect((await h.room.handle(get(abandoned))).status).toBe(404);
    expect((await h.room.handle(get(kept))).status).toBe(200);
  });

  test("an expired link reports its expiry until the next cleanup removes it", async () => {
    // Given: a link that expired a moment ago and has not been cleaned up yet
    const h = harness();
    const attempt = await createLink(h.room);
    h.advance(BOOTSTRAP_TTL_MS + 1);

    // When: the link is opened, then another link is issued and it is opened again
    const first = await h.room.handle(get(new URL(attempt.pageUrl).pathname));
    await createLink(h.room);
    const second = await h.room.handle(get(new URL(attempt.pageUrl).pathname));

    // Then: the owner is told it expired, and afterwards it is simply unknown
    expect(first.status).toBe(410);
    expect(await first.text()).toContain("has expired");
    expect(second.status).toBe(404);
  });

  test("a new object restores the stored room, and a corrupt store starts empty", async () => {
    // Given: a page claimed by one object instance
    const runtime = new MemoryRuntime();
    const first = harness(runtime);
    const path = await openedPage(first);
    const pair = await first.openSocket(path);
    const codePath = (await first.poll(pair)).handoffSvgPath;
    runtime.live.length = 0;

    // When: a fresh instance takes over from the same storage
    const second = harness(runtime);
    const page = await second.room.handle(get(path));
    const joined = await second.room.handle(get(`/pair/join/${codeOf(codePath)}`));
    const code = await second.room.handle(get(codePath));

    // Then: the page address and the current handoff code still work
    expect(page.status).toBe(200);
    expect(joined.status).toBe(302);
    expect(joined.headers.get("location")).toBe(`${PAIRING_ORIGIN}${path}`);
    expect(code.status).toBe(200);

    // And: a stored room with damaged records keeps only what is well formed
    runtime.records.set("room", {
      bootstraps: {
        "b.damaged": { expiresAt: "soon" },
        "b.halfclaimed": { expiresAt: START, claimedAt: START, sessionId: null },
      },
      sessions: {
        "s.damaged": { handoffExpiresAt: 1, lastSeenAt: "now" },
        7: { handoffCode: "x", handoffExpiresAt: 1, lastSeenAt: 1 },
        "s.keptkeptkeptkeptkeptkee": {
          handoffCode: 7,
          handoffExpiresAt: START + 60_000,
          lastSeenAt: START,
        },
      },
    });
    const third = harness(runtime);
    expect((await third.room.handle(get(path))).status).toBe(404);
    expect((await third.room.handle(get("/pair/s.keptkeptkeptkeptkeptkee"))).status).toBe(200);
    await createLink(third.room);
    expect(Object.keys(third.stored().bootstraps)).toHaveLength(1);
    expect(third.stored().sessions).toEqual({
      "s.keptkeptkeptkeptkeptkee": {
        handoffCode: "",
        handoffExpiresAt: START + 60_000,
        lastSeenAt: START,
        state: "opened",
        connectionHandle: "",
        accountLabel: "",
        confirmationCodeHash: "",
        confirmationExpiresAt: 0,
        wrongAttempts: 0,
        boundAt: null,
        policy: { revision: 0, allowance: null },
        requests: [],
      },
    });
  });

  test("links, codes and pages answer to GET only, and link issuing to POST", async () => {
    // Given: a pairing room that holds one real page
    const h = harness();
    const path = await openedPage(h);

    // When: something writes to a link, a code, and the page
    const routes = ["/pair/b.aaaaaaaaaaaaaaaaaaaaaa", `/pair/join/${"a".repeat(22)}`, path];
    const responses = await Promise.all(
      routes.map((route) =>
        h.room.handle(new Request(`${PAIRING_ORIGIN}${route}`, { method: "POST" })),
      ),
    );
    const issuing = await h.room.handle(
      new Request(`${PAIRING_ORIGIN}/pair/bootstrap`, { method: "PUT" }),
    );

    // Then: each refuses the method and names the one it accepts
    for (const response of responses) {
      expect(response.status).toBe(405);
      expect(response.headers.get("allow")).toBe("GET");
    }
    expect(issuing.status).toBe(405);
    expect(issuing.headers.get("allow")).toBe("POST");
  });

  test("the alarm sweeps the room and keeps itself armed only while records remain", async () => {
    // Given: a pairing link, which arms the idle alarm
    const h = harness();
    const attempt = await createLink(h.room);

    // When: the alarm fires before anything is idle, then again after a day
    expect(h.runtime.alarm).toBe(START + IDLE_SESSION_TTL_MS);
    await h.room.alarm();
    const early = h.runtime.alarm;
    h.advance(IDLE_SESSION_TTL_MS + 1);
    await h.room.alarm();

    // Then: nothing is removed early, and once the room is empty no alarm is left armed
    expect(early).toBe(START + IDLE_SESSION_TTL_MS);
    expect(h.stored().bootstraps).toEqual({});
    expect((await h.room.handle(get(new URL(attempt.pageUrl).pathname))).status).toBe(404);
    expect(h.runtime.alarm).toBeNull();
  });

  test("the Durable Object hands every runtime event to one room", async () => {
    // Given: the Durable Object as Cloudflare constructs it, with an in-memory context
    const runtime = new MemoryRuntime();
    const object = new PairingSessionDurableObject({
      storage: runtime.storage,
      getWebSockets: () => runtime.live,
      acceptWebSocket: (socket) => runtime.live.push(socket as PairingSocket),
    });

    // When: a link is created through the object and the other runtime events are delivered
    const response = await object.fetch(bootstrapPost("203.0.113.7"));
    const socket = new FakeSocket();
    socket.serializeAttachment({ sessionId: "s.unknownunknownunknownunknown" });
    await object.webSocketMessage(socket, JSON.stringify({ type: "poll" }));
    await object.alarm();

    // Then: each event reaches the same stored room
    expect(response.status).toBe(200);
    expect(Object.keys(harness(runtime).stored().bootstraps)).toHaveLength(1);
    expect(socket.readyState).toBe(3);
    expect(runtime.alarm).toBeGreaterThan(Date.now());
  });
});

describe("access page routes in the Worker", () => {
  function namespace(room: PairingRoom) {
    return {
      PAIRING_SESSIONS: {
        idFromName: () => "access-pages",
        get: () => ({ fetch: (request: Request) => room.handle(request) }),
      },
    };
  }

  test("the Worker refuses access page routes when no pairing namespace is bound", async () => {
    // Given: a deployment without the pairing Durable Object binding
    const response = await mcpWorker.fetch(bootstrapPost());
    const guide = await mcpWorker.fetch(
      new Request("https://mcp.example.com/mcp", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "tools/call",
          params: { name: "bitwarden_pairing_guide", arguments: {} },
        }),
      }),
    );

    // Then: the page is reported unavailable and the guide offers no link, instead of failing silently
    expect(response.status).toBe(503);
    expect(((await response.json()) as { error: { code: string } }).error.code).toBe(
      "PAIRING_UNAVAILABLE",
    );
    const payload = JSON.parse((await guide.json()).result.content[0].text) as Record<
      string,
      unknown
    >;
    expect(payload.pairingLinkAvailable).toBe(false);
    expect(payload.pageUrl).toBeUndefined();
    expect(String(payload.instructionsForGrokBot)).toContain("live pairing link is unavailable");
  });

  test("the Worker lets only the address Cloudflare reports reach the link limiter", async () => {
    // Given: a room that records which caller address each request arrives with
    const seen: string[] = [];
    const env: McpPluginEnv = {
      PAIRING_SESSIONS: {
        idFromName: () => "access-pages",
        get: () => ({
          fetch: (request: Request) => {
            seen.push(request.headers.get(PAIRING_CLIENT_HEADER) ?? "");
            return Promise.resolve(new Response(null, { status: 204 }));
          },
        }),
      },
    };

    // When: a client forges the internal address, with and without the one Cloudflare reports
    const forged = { [PAIRING_CLIENT_HEADER]: "203.0.113.9" };
    await mcpWorker.fetch(
      new Request(`${PAIRING_ORIGIN}/pair/bootstrap`, { method: "POST", headers: forged }),
      env,
    );
    await mcpWorker.fetch(
      new Request(`${PAIRING_ORIGIN}/pair/bootstrap`, {
        method: "POST",
        headers: { ...forged, "cf-connecting-ip": "198.51.100.4" },
      }),
      env,
    );

    // Then: the forged value never reaches the room
    expect(seen).toEqual(["", "198.51.100.4"]);
  });

  test("the Worker routes access page requests through the bound namespace", async () => {
    // Given: a Worker bound to one pairing room
    const h = harness();

    // When: a link is created through the Worker and other methods and paths are tried
    const created = await mcpWorker.fetch(bootstrapPost("203.0.113.8"), namespace(h.room));
    const rejected = await mcpWorker.fetch(
      new Request(`${PAIRING_ORIGIN}/pair/bootstrap`, { method: "PUT" }),
      namespace(h.room),
    );
    const bare = await mcpWorker.fetch(new Request(`${PAIRING_ORIGIN}/pair`), namespace(h.room));
    const script = await mcpWorker.fetch(
      new Request(`${PAIRING_ORIGIN}/pair/app.js`),
      namespace(h.room),
    );

    // Then: the bound room serves the page routes and nothing else is let through
    expect(created.status).toBe(200);
    expect(Object.keys(h.stored().bootstraps)).toHaveLength(1);
    expect(rejected.status).toBe(405);
    expect(bare.status).toBe(404);
    expect(script.status).toBe(200);
  });
});
