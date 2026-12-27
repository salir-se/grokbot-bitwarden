import { describe, expect, test } from "bun:test";

import mcpWorker, { type McpPluginEnv } from "../src/index.ts";
import {
  BOOTSTRAP_TTL_MS,
  CLAIMED_LINK_GRACE_MS,
  HANDOFF_TTL_MS,
  HEARTBEAT_PERSIST_INTERVAL_MS,
  IDLE_SESSION_TTL_MS,
  INITIAL_PAIRING_TTL_MS,
  MAX_ADMITTED_BROWSERS,
  MAX_BOOTSTRAPS_PER_CLIENT_MINUTE,
  MAX_LIVE_BOOTSTRAPS,
  MAX_LIVE_SESSIONS,
  PAIRING_CLIENT_HEADER,
  PAIRING_INTERNAL_HEADER,
  PAIRING_ORIGIN,
  type PairingAttemptView,
  PairingRoom,
  PairingSessionDurableObject,
  type PairingSocket,
  RATE_WINDOW_MS,
  reconstructStoredRoom,
  REVOKED_SESSION_TTL_MS,
  SESSION_STORAGE_PREFIX,
  sessionStorageKey,
} from "../src/pairing-room.ts";
import { parseWebsite } from "../src/pairing-state.ts";
import { MemoryRuntime } from "./fixtures/pairing-runtime.ts";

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
  readonly cookies: Map<string, string>;
  remember(response: Response): void;
  ownerHeaders(): Record<string, string>;
}

function harness(runtime = new MemoryRuntime(), cookies = new Map<string, string>()): Harness {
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
    cookies,
    remember(response) {
      const pair = response.headers.get("set-cookie")?.split(";")[0];
      if (pair) cookies.set(pair.slice(0, pair.indexOf("=")), pair);
    },
    ownerHeaders: () => ({ cookie: [...cookies.values()].join("; ") }),
    advance: (milliseconds) => {
      now += milliseconds;
    },
    openSocket: async (sessionPath) => {
      const response = await room.handle(
        get(`${sessionPath}/ws`, {
          upgrade: "websocket",
          origin: PAIRING_ORIGIN,
          cookie: [...cookies.values()].join("; "),
        }),
      );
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
      reconstructStoredRoom(runtime.records) as unknown as {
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

async function claimLink(h: Harness, attempt: PairingAttemptView): Promise<string> {
  const response = await h.room.handle(get(new URL(attempt.pageUrl).pathname));
  expect(response.status).toBe(302);
  h.remember(response);
  return new URL(response.headers.get("location")!).pathname;
}

async function openedPage(h: Harness): Promise<string> {
  return claimLink(h, await createLink(h.room));
}

async function confirmPage(h: Harness, path: string, pair: SocketPair): Promise<void> {
  await h.room.webSocketMessage(
    pair[1],
    JSON.stringify({ type: "unlocked", account: { label: "test@example.invalid" } }),
  );
  await h.room.webSocketMessage(pair[1], JSON.stringify({ type: "bind" }));
  const { challenge } = JSON.parse(pair[1].received.at(-1)!);
  const record = h.stored().sessions[path.slice("/pair/".length)] as { connectionHandle: string };
  const confirmed = await h.room.handle(
    new Request(`${PAIRING_ORIGIN}/pair/internal/confirm`, {
      method: "POST",
      headers: { [PAIRING_INTERNAL_HEADER]: "yes", "content-type": "application/json" },
      body: JSON.stringify({ connection: record.connectionHandle, code: challenge.code }),
    }),
  );
  expect(((await confirmed.json()) as { bound: boolean }).bound).toBe(true);
}

describe("anonymous access page sessions", () => {
  test("corrupt opened-state binding metadata cannot disable the pairing deadline", async () => {
    // Given: an unfinished page whose stored binding fields are inconsistent
    const h = harness();
    const path = await openedPage(h);
    const stored = h.stored();
    const sessionId = path.slice("/pair/".length);
    const record = stored.sessions[sessionId] as Record<string, unknown>;
    record.pairingDeadlineAt = null;
    record.boundAt = START;
    h.runtime.records.set(sessionStorageKey(sessionId), record);

    // When: a reconstructed room reaches the original setup deadline
    const restored = harness(h.runtime, h.cookies);
    restored.advance(INITIAL_PAIRING_TTL_MS);

    // Then: metadata that never represented an active connection cannot keep the page alive
    expect((await restored.room.handle(get(path, restored.ownerHeaders()))).status).toBe(410);
  });

  test("closing the last live copy suspends access even when old closed sockets are retained", async () => {
    // Given: two admitted tabs of one confirmed connection
    const h = harness();
    const path = await openedPage(h);
    const first = await h.openSocket(path);
    const second = await h.openSocket(path);
    await confirmPage(h, path, first);

    // When: both tabs close while the runtime retains their closed socket records
    first[1].close();
    await h.room.webSocketClose(first[1]);
    second[1].close();
    await h.room.webSocketClose(second[1]);

    // Then: a closed socket cannot keep the connection active
    const stored = h.stored().sessions[path.slice("/pair/".length)] as { state: string };
    expect(stored.state).toBe("suspended");
  });

  test("browser invitations are bounded and never replace the first browser's admission", async () => {
    // Given: the first browser has a private page and invites the supported number of devices
    const h = harness();
    const path = await openedPage(h);
    const pair = await h.openSocket(path);
    for (let index = 1; index < MAX_ADMITTED_BROWSERS; index += 1) {
      const codePath = (await h.poll(pair)).handoffSvgPath;
      const invitation = await h.room.handle(get(`/pair/join/${codeOf(codePath)}`));
      expect(invitation.status).toBe(302);
      expect(invitation.headers.has("set-cookie")).toBe(true);
    }

    // When: another new browser attempts to join beyond the bound
    const codePath = (await h.poll(pair)).handoffSvgPath;
    const refused = await h.room.handle(get(`/pair/join/${codeOf(codePath)}`));

    // Then: the new browser is refused and the original browser still controls its page
    expect(refused.status).toBe(410);
    expect(refused.headers.has("set-cookie")).toBe(false);
    expect((await h.room.handle(get(path, h.ownerHeaders()))).status).toBe(200);
  });

  test("simultaneous first opens reserve one browser rather than admitting both", async () => {
    // Given: one unclaimed pairing link
    const h = harness();
    const attempt = await createLink(h.room);
    const linkPath = new URL(attempt.pageUrl).pathname;

    // When: two different browsers open it at the same time
    const responses = await Promise.all([
      h.room.handle(get(linkPath)),
      h.room.handle(get(linkPath)),
    ]);

    // Then: one owner receives admission, and only one session was created
    expect(responses.filter((response) => response.headers.has("set-cookie")).length).toBe(1);
    expect(Object.keys(h.stored().sessions).length).toBe(1);
  });

  test("confirmation cannot cross its deadline while another expired page is being saved", async () => {
    // Given: an earlier page expires just before a second page finishes pairing
    const h = harness();
    await openedPage(h);
    h.advance(60_000);
    const path = await openedPage(h);
    const pair = await h.openSocket(path);
    h.advance(INITIAL_PAIRING_TTL_MS - 60_001);
    await h.room.webSocketMessage(
      pair[1],
      JSON.stringify({ type: "unlocked", account: { label: "test@example.invalid" } }),
    );
    await h.room.webSocketMessage(pair[1], JSON.stringify({ type: "bind" }));
    const { challenge } = JSON.parse(pair[1].received.at(-1)!);
    const record = h.stored().sessions[path.slice("/pair/".length)] as { connectionHandle: string };
    let release!: () => void;
    let saving!: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const entered = new Promise<void>((resolve) => {
      saving = resolve;
    });
    const put = h.runtime.storage.put;
    let paused = false;
    h.runtime.storage.put = async (key, value) => {
      if (!paused) {
        paused = true;
        saving();
        await held;
      }
      await put(key, value);
    };
    h.advance(1);

    // When: revoking the earlier page waits long enough for the target deadline to pass
    const confirmation = h.room.handle(
      new Request(`${PAIRING_ORIGIN}/pair/internal/confirm`, {
        method: "POST",
        headers: { [PAIRING_INTERNAL_HEADER]: "yes", "content-type": "application/json" },
        body: JSON.stringify({ connection: record.connectionHandle, code: challenge.code }),
      }),
    );
    await entered;
    h.advance(60_000);
    release();

    // Then: confirmation is refused and the target page is expired too
    expect(((await (await confirmation).json()) as { bound: boolean }).bound).toBe(false);
    expect((await h.room.handle(get(path, h.ownerHeaders()))).status).toBe(410);
  });

  test("polling an active page cannot postpone cleanup of a separate idle connection", async () => {
    // Given: one confirmed connection is idle while another remains open
    const h = harness();
    const idle = await openedPage(h);
    const idlePair = await h.openSocket(idle);
    await confirmPage(h, idle, idlePair);
    idlePair[1].close();
    await h.room.webSocketClose(idlePair[1]);
    const active = await openedPage(h);
    const activePair = await h.openSocket(active);
    await confirmPage(h, active, activePair);
    h.advance(CLAIMED_LINK_GRACE_MS + 1);
    await h.room.alarm();

    // When: the active page polls again an hour later
    h.advance(3_600_000);
    await h.poll(activePair);

    // Then: the idle connection's original cleanup deadline is still scheduled
    expect(h.runtime.alarm! <= START + IDLE_SESSION_TTL_MS + 1).toBe(true);
  });

  test("the admitted browser may refresh and use extra tabs while foreign sockets are refused", async () => {
    // Given: a browser has claimed a page and retained its private admission cookie
    const h = harness();
    const path = await openedPage(h);
    await h.openSocket(path);

    // When: that browser refreshes and opens a second tab
    expect((await h.room.handle(get(path, h.ownerHeaders()))).status).toBe(200);
    await h.openSocket(path);

    // Then: both owner tabs work, but a foreign browser or cross-site socket cannot enter
    expect(h.runtime.live.length).toBe(2);
    expect(
      (await h.room.handle(get(`${path}/ws`, { upgrade: "websocket", origin: PAIRING_ORIGIN })))
        .status,
    ).toBe(409);
    expect(
      (
        await h.room.handle(
          get(`${path}/ws`, {
            ...h.ownerHeaders(),
            upgrade: "websocket",
            origin: "https://foreign.example.invalid",
          }),
        )
      ).status,
    ).toBe(409);
    expect(h.runtime.live.length).toBe(2);
    const cookieValue = [...h.cookies.values()][0]!.split("=")[1]!;
    expect(JSON.stringify(h.stored()).includes(cookieValue)).toBe(false);
  });

  test("the QR invitation admits one new browser and is consumed without extending pairing", async () => {
    // Given: one admitted browser shows a current invitation
    const h = harness();
    const path = await openedPage(h);
    const pair = await h.openSocket(path);
    const codePath = (await h.poll(pair)).handoffSvgPath;
    const joinPath = `/pair/join/${codeOf(codePath)}`;

    // When: a new browser redeems it while another redemption races it
    const responses = await Promise.all([
      h.room.handle(get(joinPath)),
      h.room.handle(get(joinPath)),
    ]);
    const admitted = responses.find((response) => response.status === 302)!;
    const refused = responses.find((response) => response.status === 410)!;

    // Then: exactly one browser receives a secure admission, and the old invitation is dead
    expect(Boolean(admitted && refused)).toBe(true);
    const setCookie = admitted.headers.get("set-cookie")!;
    for (const flag of ["Secure", "HttpOnly", "SameSite=Lax", "Path=/"])
      expect(setCookie.includes(flag)).toBe(true);
    const invitedCookie = setCookie.split(";")[0]!;
    expect((await h.room.handle(get(path, { cookie: invitedCookie }))).status).toBe(200);
    expect((await h.room.handle(get(path))).status).toBe(409);
    expect((await h.room.handle(get(codePath))).status).toBe(410);
    const stored = h.stored().sessions[path.slice("/pair/".length)] as {
      pairingDeadlineAt: number;
    };
    expect(stored.pairingDeadlineAt).toBe(START + INITIAL_PAIRING_TTL_MS);
  });

  test("refresh, invitation use and repeated unbound disconnect do not renew the pairing window", async () => {
    // Given: an unfinished page is halfway through its initial window
    const h = harness();
    const path = await openedPage(h);
    const pair = await h.openSocket(path);
    h.advance(INITIAL_PAIRING_TTL_MS / 2);

    // When: its owner refreshes, polls, and disconnects before ever completing pairing
    expect((await h.room.handle(get(path, h.ownerHeaders()))).status).toBe(200);
    await h.poll(pair);
    await h.room.webSocketMessage(pair[1], JSON.stringify({ type: "account.disconnect" }));
    h.advance(INITIAL_PAIRING_TTL_MS / 2 - 1);
    expect((await h.room.handle(get(path, h.ownerHeaders()))).status).toBe(200);
    h.advance(1);

    // Then: the exact original deadline terminates the page and its open socket
    expect((await h.room.handle(get(path, h.ownerHeaders()))).status).toBe(410);
    expect(pair[1].readyState).toBe(3);
    const state = JSON.parse(pair[1].received.at(-1)!);
    expect(state.state).toBe("revoked");
    expect(state.terminalReason).toBe("pairing_expired");
    expect(state.handoffSvgPath).toBe("");
  });

  test("a completed connection survives the initial deadline and a disconnect grants one fresh window", async () => {
    // Given: Grok Bot has confirmed the connection
    const h = harness();
    const path = await openedPage(h);
    const pair = await h.openSocket(path);
    await confirmPage(h, path, pair);
    h.advance(INITIAL_PAIRING_TTL_MS + 1);
    expect((await h.room.handle(get(path, h.ownerHeaders()))).status).toBe(200);

    // When: the owner disconnects, then disconnects again before reconnecting
    await h.room.webSocketMessage(pair[1], JSON.stringify({ type: "account.disconnect" }));
    h.advance(INITIAL_PAIRING_TTL_MS - 1);
    await h.room.webSocketMessage(
      pair[1],
      JSON.stringify({ type: "account.disconnect", accountRevision: 1 }),
    );
    expect((await h.room.handle(get(path, h.ownerHeaders()))).status).toBe(200);
    h.advance(1);

    // Then: the single fresh window expires and cannot be renewed by reset messages
    expect((await h.room.handle(get(path, h.ownerHeaders()))).status).toBe(410);
  });

  test("the alarm expires unfinished pages with live sockets in absolute deadline order", async () => {
    // Given: two unfinished pages were opened one minute apart
    const h = harness();
    const first = await openedPage(h);
    await h.openSocket(first);
    h.advance(60_000);
    const second = await openedPage(h);
    await h.openSocket(second);
    expect(h.runtime.alarm! <= START + INITIAL_PAIRING_TTL_MS).toBe(true);

    // When: each deadline arrives while both pages still have sockets
    h.advance(INITIAL_PAIRING_TTL_MS - 60_000);
    await h.room.alarm();
    expect((await h.room.handle(get(first, h.ownerHeaders()))).status).toBe(410);
    expect((await h.room.handle(get(second, h.ownerHeaders()))).status).toBe(200);
    expect(h.runtime.alarm).toBe(START + INITIAL_PAIRING_TTL_MS + 60_000);
    h.advance(60_000);
    await h.room.alarm();

    // Then: neither an open socket nor another session extends either page
    expect((await h.room.handle(get(second, h.ownerHeaders()))).status).toBe(410);
    expect(h.runtime.live.every((socket) => socket.readyState === 3)).toBe(true);
  });

  test("unfinished pairing expires after ten minutes even while a page remains open", async () => {
    // Given: an opened access page with a live browser connection but no confirmed pairing
    const h = harness();
    const path = await openedPage(h);
    await h.openSocket(path);

    // When: ten minutes pass without Grok Bot confirming the connection
    h.advance(600_000);
    const response = await h.room.handle(get(path));

    // Then: the old address is expired and the owner must start pairing again
    expect(response.status).toBe(410);
    expect((await response.text()).includes("expired")).toBe(true);
  });

  test("a different browser cannot enter a claimed page by copying its address", async () => {
    // Given: one browser has claimed and opened the access page
    const h = harness();
    const path = await openedPage(h);
    await h.openSocket(path);

    // When: a new browser opens the same address without an invitation
    const response = await h.room.handle(get(path));

    // Then: direct admission is refused without revealing the page's controls
    expect(response.status).toBe(409);
    expect((await response.text()).includes("unlock-form")).toBe(false);
  });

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
    const sessionPath = await claimLink(h, attempt);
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
    const active = await h.openSocket(kept);
    await confirmPage(h, kept, active);

    // When: the links expire, the grace period passes, and a day goes by before the next request
    h.advance(IDLE_SESSION_TTL_MS + 1);
    await createLink(h.room, "203.0.113.5");
    const stored = h.stored();

    // Then: only the page with an open copy survives, next to the link that was just issued
    expect(Object.keys(stored.sessions)).toEqual([kept.slice("/pair/".length)]);
    expect(Object.keys(stored.bootstraps)).toHaveLength(1);
    expect((await h.room.handle(get(new URL(unused.pageUrl).pathname))).status).toBe(404);
    expect((await h.room.handle(get(abandoned))).status).toBe(404);
    expect((await h.room.handle(get(kept, h.ownerHeaders()))).status).toBe(200);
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

  test("multiple legacy pages expire during migration without blocking fresh pairing", async () => {
    // Given: persisted pages have no browser admission or recoverable first-open deadline.
    const runtime = new MemoryRuntime();
    const legacyIds = [`s.${"a".repeat(22)}`, `s.${"b".repeat(22)}`];
    runtime.records.set("room", {
      bootstraps: {
        "b.expired": { expiresAt: START - 1, claimedAt: null, sessionId: null },
      },
      sessions: Object.fromEntries(
        legacyIds.map((id) => [
          id,
          { handoffExpiresAt: START - 1, lastSeenAt: START, state: "opened" },
        ]),
      ),
      windows: {},
    });
    const h = harness(runtime);

    // When: Grok Bot requests a fresh pairing link and the room migrates both old pages.
    const attempt = await createLink(h.room);

    // Then: both legacy pages are terminal and the expired bootstrap has been removed.
    expect(Object.keys(h.stored().sessions)).toEqual(legacyIds);
    for (const id of legacyIds) {
      expect(h.stored().sessions[id]).toMatchObject({
        state: "revoked",
        terminalReason: "pairing_expired",
        pairingDeadlineAt: null,
        browserHashes: [],
      });
      expect((await h.room.handle(get(`/pair/${id}`))).status).toBe(410);
    }
    expect(h.stored().bootstraps["b.expired"]).toBeUndefined();
    expect(runtime.alarm! > 0).toBe(true);

    // And: the owner can still open and confirm the newly issued pairing link.
    const path = await claimLink(h, attempt);
    const pair = await h.openSocket(path);
    await confirmPage(h, path, pair);
    expect((await h.room.handle(get(path, h.ownerHeaders()))).status).toBe(200);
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
    const second = harness(runtime, first.cookies);
    const page = await second.room.handle(get(path, second.ownerHeaders()));
    const joined = await second.room.handle(get(`/pair/join/${codeOf(codePath)}`));
    const code = await second.room.handle(get(codePath));

    // Then: the page address and the current handoff code still work
    expect(page.status).toBe(200);
    expect(joined.status).toBe(302);
    expect(joined.headers.get("location")).toBe(`${PAIRING_ORIGIN}${path}`);
    expect(code.status).toBe(410);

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
    expect((await third.room.handle(get("/pair/s.keptkeptkeptkeptkeptkee"))).status).toBe(410);
    await createLink(third.room);
    expect(Object.keys(third.stored().bootstraps)).toHaveLength(1);
    expect(third.stored().sessions).toEqual({
      "s.keptkeptkeptkeptkeptkee": {
        handoffCode: "",
        handoffExpiresAt: 0,
        lastSeenAt: START,
        pairingDeadlineAt: null,
        terminalReason: "pairing_expired",
        browserHashes: [],
        state: "revoked",
        connectionHandle: "",
        accountLabel: "",
        sourceMode: "webpage",
        sourceGeneration: 0,
        cli: null,
        cliHandoff: null,
        accountRevision: 0,
        enrollmentGrant: null,
        confirmationCodeHash: "",
        confirmationId: "",
        confirmationExpiresAt: 0,
        wrongAttempts: 0,
        boundAt: null,
        policy: { revision: 1, allowance: null },
        requests: [],
        notificationSubscriptions: [],
        notificationIntents: [],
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
    expect(h.runtime.alarm).toBe(START + RATE_WINDOW_MS);
    await h.room.alarm();
    const early = h.runtime.alarm;
    h.advance(IDLE_SESSION_TTL_MS + 1);
    await h.room.alarm();

    // Then: nothing is removed early, and once the room is empty no alarm is left armed
    expect(early).toBe(START + RATE_WINDOW_MS);
    expect(h.stored().bootstraps).toEqual({});
    expect((await h.room.handle(get(new URL(attempt.pageUrl).pathname))).status).toBe(404);
    expect(h.runtime.alarm).toBeNull();
  });

  test("the Worker gates mobile layout independently of browser admission", async () => {
    for (const setting of ["true", "false", "yes", "production"]) {
      // Given: an operator configures a room with a valid or invalid opt-in.
      const runtime = new MemoryRuntime();
      const object = new PairingSessionDurableObject(
        {
          storage: runtime.storage,
          getWebSockets: () => [],
          acceptWebSocket: () => {},
        },
        {
          PAIRING_PAGE_V2_ENABLED: setting,
          APP_ENV: setting === "production" ? "production" : "staging",
          HOSTED_SITE_APPROVALS_ENABLED: setting === "production" ? "true" : setting,
        },
      );
      const link = await object.fetch(bootstrapPost("203.0.113.7"));
      const attempt = (await link.json()) as PairingAttemptView;
      const claim = await object.fetch(get(new URL(attempt.pageUrl).pathname));
      const path = new URL(claim.headers.get("location")!).pathname;
      const cookie = claim.headers.get("set-cookie")!.split(";")[0]!;

      // When: the admitted owner and another browser open the same path.
      const owner = await object.fetch(get(path, { cookie }));
      const foreign = await object.fetch(get(path));

      // Then: only explicit true selects v2 and the switch never admits a second browser.
      const html = await owner.text();
      expect(html.includes('id="site-grants"')).toBe(setting === "true");
      expect(html.includes(">One-time permission</p>")).toBe(setting !== "true");
      expect(html.includes('id="mobile-workspace"')).toBe(setting === "true");
      expect(foreign.status).toBe(409);
    }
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
    // When: the owner opens the access page and Grok Bot also requests a pairing guide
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
    const heartbeat = await mcpWorker.fetch(
      new Request(`${PAIRING_ORIGIN}/pair/heartbeat-worker.js`),
      namespace(h.room),
    );

    // Then: the bound room serves the page routes and nothing else is let through
    expect(created.status).toBe(200);
    expect(Object.keys(h.stored().bootstraps)).toHaveLength(1);
    expect(rejected.status).toBe(405);
    expect(bare.status).toBe(404);
    expect(script.status).toBe(200);
    expect(heartbeat.status).toBe(200);
    expect(heartbeat.headers.get("content-type")).toBe("text/javascript; charset=utf-8");
  });

  test("the routed access-page logo is public and read-only under the existing security policy", async () => {
    // Given: a Worker with its real room handler, before any browser has paired.
    const h = harness();
    const env = namespace(h.room);
    const logoUrl = `${PAIRING_ORIGIN}/pair/brand.png`;

    // When: a browser requests the logo through the public Worker route.
    const logo = await mcpWorker.fetch(new Request(logoUrl), env);
    const post = await mcpWorker.fetch(new Request(logoUrl, { method: "POST" }), env);
    const query = await mcpWorker.fetch(new Request(`${logoUrl}?other=1`), env);

    // Then: it receives the unchanged supplied image, without broader asset or write access.
    expect(logo.status).toBe(200);
    expect(logo.headers.get("content-type")).toBe("image/png");
    expect(logo.headers.get("content-security-policy")).toContain("img-src 'self'");
    expect(logo.headers.get("x-content-type-options")).toBe("nosniff");
    expect(new Bun.CryptoHasher("sha256").update(await logo.arrayBuffer()).digest("hex")).toBe(
      "54439f0ca38e052aab3e8e85280e1bdfe6c820e8a625897400d4d347bf39d017",
    );
    expect(post.status).toBe(405);
    expect(post.headers.get("allow")).toBe("GET");
    expect(query.status).toBe(400);
    expect(
      (await mcpWorker.fetch(new Request(`${PAIRING_ORIGIN}/pair/other.png`), env)).status,
    ).toBe(404);
  });

  test("sessions are sharded into per-session storage keys, updated individually, and deleted on cleanup", async () => {
    // Given: two claimed sessions in the same PairingRoom
    const h = harness();
    const pathA = await openedPage(h);
    const pathB = await openedPage(h);
    const idA = pathA.slice("/pair/".length);
    const idB = pathB.slice("/pair/".length);

    // When: inspecting Durable Object storage keys directly
    const root = h.runtime.records.get("room") as Record<string, unknown>;

    // Then: the root key stores only sessionIds (not inline session blobs) and each session has its own key
    expect(root.sessions).toBeUndefined();
    expect(root.sessionIds).toEqual([idA, idB]);
    expect(h.runtime.records.has(sessionStorageKey(idA))).toBe(true);
    expect(h.runtime.records.has(sessionStorageKey(idB))).toBe(true);

    // And: mutating session A writes only session A's key without rewriting session B or the root index
    const writtenKeys: string[] = [];
    const basePut = h.runtime.storage.put;
    h.runtime.storage.put = async (key, value) => {
      writtenKeys.push(key);
      await basePut(key, value);
    };
    const socketA = await h.openSocket(pathA);
    socketA[0].send(JSON.stringify({ type: "unlocked", account: { label: "Owner A" } }));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(writtenKeys).toEqual([sessionStorageKey(idA)]);

    // And: parseWebsite rejects hostnames over the 253-char DNS limit
    expect(parseWebsite(`https://${"a".repeat(250)}.example`)).toBeNull();
    expect(parseWebsite("https://login.example.com")).toBe("https://login.example.com");
    expect(MAX_LIVE_SESSIONS).toBe(500);
  });

  test("steady 1.5 s heartbeat polls skip redundant storage writes and persist when the last copy closes", async () => {
    // Given: an active session with one live WebSocket
    const h = harness();
    const path = await openedPage(h);
    const pair = await h.openSocket(path);
    await confirmPage(h, path, pair);
    let puts = 0;
    const basePut = h.runtime.storage.put;
    h.runtime.storage.put = async (key, value) => {
      puts += 1;
      await basePut(key, value);
    };

    // When: three 1.5 s polls arrive before the 30 s handoff rotation or 60 s persistence interval
    for (let i = 0; i < 3; i += 1) {
      h.advance(1_500);
      await h.poll(pair);
    }

    // Then: zero Durable Object storage writes occurred during those unchanged polls
    expect(puts).toBe(0);

    // And: advancing past HEARTBEAT_PERSIST_INTERVAL_MS or closing the last socket persists lastSeenAt
    h.advance(HEARTBEAT_PERSIST_INTERVAL_MS);
    await h.poll(pair);
    expect(puts).toBeGreaterThan(0);
    const putsBeforeClose = puts;
    pair[1].close();
    await h.room.webSocketClose(pair[1]);
    expect(puts).toBeGreaterThan(putsBeforeClose);
  });

  test("revoked sessions with no open copies are purged after REVOKED_SESSION_TTL_MS instead of 24 hours", async () => {
    // Given: a session that the owner explicitly disconnected
    const h = harness();
    const path = await openedPage(h);
    const id = path.slice("/pair/".length);
    const pair = await h.openSocket(path);
    pair[0].send(JSON.stringify({ type: "disconnect" }));
    await new Promise((resolve) => setTimeout(resolve, 0));
    pair[1].close();
    await h.room.webSocketClose(pair[1]);

    // When: REVOKED_SESSION_TTL_MS elapses and the alarm runs
    h.advance(REVOKED_SESSION_TTL_MS + 1);
    await h.room.alarm();

    // Then: the revoked session is removed from both the root index and its sharded session key
    expect(h.stored().sessions[id]).toBeUndefined();
    expect(h.runtime.records.has(sessionStorageKey(id))).toBe(false);
    expect(SESSION_STORAGE_PREFIX).toBe("room:session:");
  });
});
