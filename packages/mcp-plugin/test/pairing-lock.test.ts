import { describe, expect, test } from "bun:test";

import { PairingRoom, type PairingRuntime, type PairingSocket } from "../src/pairing-room.ts";

/**
 * The room's side of the page's lock message: when the page reports that Bitwarden is
 * locked again in its browser, the room falls back exactly as it does when the last
 * page copy closes, and malformed messages change nothing.
 */

const START = 1_700_000_000_000;
const INTERNAL = { "x-pairing-internal": "worker", "content-type": "application/json" };

type PageState = {
  state: string;
  account: string | null;
  challenge: { code: string } | null;
};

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
  rememberClaim(response: Response): string;
  openSocket(sessionPath: string): Promise<SocketPair>;
  send(pair: SocketPair, message: unknown): Promise<void>;
  /** Sends without expecting a reply; used for messages the room must ignore. */
  sendQuiet(pair: SocketPair, message: unknown): Promise<void>;
  lastState(pair: SocketPair): PageState;
}

function harness(): Harness {
  const cookies = new Map<string, string>();
  let now = START;
  let pair: SocketPair | null = null;
  const pending: Promise<void>[] = [];
  const room = new PairingRoom(new MemoryRuntime(), {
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
    rememberClaim: (response) => {
      const path = new URL(response.headers.get("location")!).pathname;
      const cookie = response.headers.get("set-cookie")?.split(";")[0] ?? "";
      expect(cookie.length > 0).toBe(true);
      cookies.set(path, cookie);
      return path;
    },
    openSocket: async (sessionPath) => {
      const response = await room.handle(
        new Request(`https://gbb.salir.one${sessionPath}/ws`, {
          headers: {
            upgrade: "websocket",
            origin: "https://gbb.salir.one",
            cookie: cookies.get(sessionPath) ?? "",
          },
        }),
      );
      await settle();
      const opened = pair;
      pair = null;
      if (!opened) throw new Error("The room did not open a socket");
      expect(response.status).toBe(101);
      return opened;
    },
    send: async (socketPair, message) => {
      const before = socketPair[1].received.length;
      socketPair[0].send(JSON.stringify(message));
      await settle();
      expect(socketPair[1].received.length).toBeGreaterThan(before);
    },
    sendQuiet: async (socketPair, message) => {
      socketPair[0].send(JSON.stringify(message));
      await settle();
    },
    lastState: (socketPair) => {
      const last = socketPair[1].received.at(-1);
      if (!last) throw new Error("The room sent no state");
      return JSON.parse(last) as PageState;
    },
  };
}

/** Drives one fresh session to `unlocked` and returns its socket pair and handle. */
async function unlock(h: Harness): Promise<{ pair: SocketPair; connection: string }> {
  const bootstrap = await h.room.handle(
    new Request("https://gbb.salir.one/pair/bootstrap", { method: "POST" }),
  );
  const attempt = (await bootstrap.json()) as { pageUrl: string; connection: string };
  const redirect = await h.room.handle(new Request(attempt.pageUrl));
  expect(redirect.status).toBe(302);
  const sessionPath = h.rememberClaim(redirect);
  const pair = await h.openSocket(sessionPath);
  await h.send(pair, { type: "unlocked", account: { label: "jo***@example.com" } });
  expect(h.lastState(pair).state).toBe("unlocked");
  return { pair, connection: attempt.connection };
}

/** Confirms the given fresh code for the connection, binding the session to active. */
async function bind(h: Harness, pair: SocketPair, connection: string): Promise<void> {
  await h.send(pair, { type: "bind" });
  const code = h.lastState(pair).challenge!.code;
  const confirm = await h.room.handle(
    new Request("https://gbb.salir.one/pair/internal/confirm", {
      method: "POST",
      headers: INTERNAL,
      body: JSON.stringify({ connection, code }),
    }),
  );
  expect(((await confirm.json()) as { bound: boolean }).bound).toBe(true);
  expect(h.lastState(pair).state).toBe("active");
}

describe("the room's lock message", () => {
  test("returns an unlocked session to opened with the label cleared", async () => {
    // Given: a page session whose Bitwarden vault is unlocked
    const h = harness();
    const { pair } = await unlock(h);

    // When: the page reports that Bitwarden is locked again
    await h.send(pair, { type: "lock" });

    // Then: the room falls back to opened, the label is gone, and no challenge exists
    const state = h.lastState(pair);
    expect(state.state).toBe("opened");
    expect(state.account).toBeNull();
    expect(state.challenge).toBeNull();
  });

  test("locks vault access while retaining the original pending confirmation", async () => {
    // Given: an unlocked page whose owner approved, so a fresh code is waiting
    const h = harness();
    const { pair } = await unlock(h);
    await h.send(pair, { type: "bind" });
    expect(h.lastState(pair).state).toBe("awaiting_confirmation");
    expect(h.lastState(pair).challenge).not.toBeNull();
    const challenge = structuredClone(h.lastState(pair).challenge);

    // When: the page reports the lock before Grok Bot could confirm
    await h.send(pair, { type: "lock" });

    // Then: vault access is locked, while the same expiring confirmation remains available.
    const state = h.lastState(pair);
    expect(state.state).toBe("opened");
    expect(state.challenge).toEqual(challenge);
    expect(state.account).toBeNull();
  });

  test("suspends an active session until a fresh unlock report", async () => {
    // Given: a bound active session
    const h = harness();
    const { pair, connection } = await unlock(h);
    await bind(h, pair, connection);

    // When: the page reports the lock while access is active
    await h.send(pair, { type: "lock" });

    // Then: the session suspends, keeping the binding recoverable
    expect(h.lastState(pair).state).toBe("suspended");

    // And: a fresh unlock report reactivates it without a new ceremony
    await h.send(pair, { type: "unlocked", account: { label: "jo***@example.com" } });
    expect(h.lastState(pair).state).toBe("active");
  });

  test("changes nothing in opened and suspended states", async () => {
    // Given: a session that was unlocked and locked again, so it sits in opened
    const h = harness();
    const { pair, connection } = await unlock(h);
    await h.send(pair, { type: "lock" });
    expect(h.lastState(pair).state).toBe("opened");

    // When: the lock message arrives again in opened, nothing changes and nothing
    // is broadcast
    await h.sendQuiet(pair, { type: "lock" });

    // Then: opened stays opened
    expect(h.lastState(pair).state).toBe("opened");

    // And: a suspended session stays suspended under lock
    await h.send(pair, { type: "unlocked", account: { label: "jo***@example.com" } });
    await bind(h, pair, connection);
    await h.send(pair, { type: "lock" });
    expect(h.lastState(pair).state).toBe("suspended");
    await h.sendQuiet(pair, { type: "lock" });
    expect(h.lastState(pair).state).toBe("suspended");
  });

  test("ignores malformed lock messages", async () => {
    // Given: an unlocked session
    const h = harness();
    const { pair } = await unlock(h);

    // When: a page sends incomplete or unexpected lock commands.
    for (const message of [
      { type: "lock", extra: true },
      "not json at all",
      { type: "lock", account: { label: "x" } },
    ]) {
      const received = pair[1].received.length;
      await h.sendQuiet(pair, message);

      // Then: other pages receive no false lock announcement.
      expect(pair[1].received).toHaveLength(received);
    }

    // And: the owner can still pair using the original unlock.
    await h.send(pair, { type: "bind" });
    expect(h.lastState(pair).state).toBe("awaiting_confirmation");
    expect(h.lastState(pair).challenge?.code).toMatch(/^\d{6}$/);
  });
});
