import { describe, expect, spyOn, test } from "bun:test";

import mcpWorker, { type McpPluginEnv } from "../src/index.ts";
import {
  CONFIRMATION_TTL_MS,
  MAX_CONFIRMATION_ATTEMPTS,
  PAIRING_INTERNAL_HEADER,
  PAIRING_ORIGIN,
  type PairingAttemptView,
  PairingRoom,
  type PairingRoomOptions,
  type PairingRuntime,
  type PairingSessionState,
  type PairingSocket,
  reconstructStoredRoom,
} from "../src/pairing-room.ts";
import type { PairingPushPort, PushSubscription } from "../src/push.ts";

/**
 * Two-sided binding of a Grok Bot connection and the owner's Bitwarden vault: the page
 * reports the unlock, the owner approves one fresh code, and Grok Bot confirms that same
 * code before the session becomes active. Owner decision of 2026-12-04; requirement
 * section 4.13 and ADR-035 record the ceremony.
 */

const START = 1_700_000_000_000;
const HANDLE_RE = /^c\.[a-z0-9]{22}$/;
const SESSION_PATH_RE = /^\/pair\/s\.[A-Za-z0-9_-]{22}$/;
const NOT_CONFIRMED_MESSAGE =
  "The pairing was not confirmed. Ask the owner for the code currently shown on the access page, or issue a new pairing link with bitwarden_pairing_guide.";

interface StateMessage {
  type: "state";
  openPages: number;
  handoffSvgPath: string;
  handoffExpiresInMs: number;
  pairingExpiresInMs: number | null;
  terminalReason: "pairing_expired" | null;
  state: PairingSessionState;
  account: string | null;
  challenge: { code: string; expiresInMs: number } | null;
  boundAt: string | null;
}

/** Deterministic pseudo-random bytes (xorshift32): reproducible, yet tokens never repeat. */
function counterRandom(): (size: number) => Uint8Array {
  let state = 0x51ed270b;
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

  send(data: string): void {
    this.received.push(data);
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
  /** The browser side; the page script would hold this end. */
  readonly client: FakeSocket;
  /** The server side; the room sends state through it and it carries the session attachment. */
  readonly server: FakeSocket;
}

interface Harness {
  readonly room: PairingRoom;
  readonly runtime: MemoryRuntime;
  advance(milliseconds: number): void;
  rememberClaim(response: Response): string;
  pageRequest(path: string): Request;
  openSocket(sessionPath: string): Promise<SocketPair>;
  send(server: FakeSocket, message: unknown): Promise<void>;
  closeSocket(server: FakeSocket): Promise<void>;
  lastState(server: FakeSocket): StateMessage;
  stored(): {
    bootstraps: Record<string, Record<string, unknown>>;
    sessions: Record<string, Record<string, unknown>>;
  };
}

function harness(push?: PairingPushPort): Harness {
  const runtime = new MemoryRuntime();
  const cookies = new Map<string, string>();
  let now = START;
  let pending: SocketPair | null = null;
  const room = new PairingRoom(runtime, {
    ...(push ? { push } : {}),
    random: counterRandom(),
    now: () => now,
    webSocketPair: () => {
      pending = { client: new FakeSocket(), server: new FakeSocket() };
      return { 0: pending.client, 1: pending.server };
    },
  });

  return {
    room,
    runtime,
    advance: (milliseconds) => {
      now += milliseconds;
    },
    rememberClaim: (response) => {
      const path = new URL(response.headers.get("location")!).pathname;
      const cookie = response.headers.get("set-cookie")?.split(";")[0] ?? "";
      expect(cookie.length > 0).toBe(true);
      cookies.set(path, cookie);
      return path;
    },
    pageRequest: (path) => get(path, { cookie: cookies.get(path) ?? "" }),
    openSocket: async (sessionPath) => {
      const response = await room.handle(
        get(`${sessionPath}/ws`, {
          upgrade: "websocket",
          origin: PAIRING_ORIGIN,
          cookie: cookies.get(sessionPath) ?? "",
        }),
      );
      const pair = pending;
      pending = null;
      if (!pair) throw new Error("The room did not open a socket");
      expect(response.status).toBe(101);
      return pair;
    },
    send: async (server, message) => {
      await room.webSocketMessage(server, JSON.stringify(message));
    },
    closeSocket: async (server) => {
      await room.webSocketClose(server);
    },
    lastState: (server) => JSON.parse(server.received.at(-1)!) as StateMessage,
    stored: () =>
      reconstructStoredRoom(runtime.records) as unknown as {
        bootstraps: Record<string, Record<string, unknown>>;
        sessions: Record<string, Record<string, unknown>>;
      },
  };
}

function get(path: string, headers: Record<string, string> = {}): Request {
  return new Request(`${PAIRING_ORIGIN}${path}`, { headers });
}

async function createLink(h: Harness): Promise<PairingAttemptView> {
  const response = await h.room.handle(
    new Request(`${PAIRING_ORIGIN}/pair/bootstrap`, { method: "POST" }),
  );
  expect(response.status).toBe(200);
  return (await response.json()) as PairingAttemptView;
}

/** A page whose link was claimed and whose socket is open, still in the opened state. */
async function openedPage(
  h: Harness,
): Promise<{ path: string; pair: SocketPair; connection: string }> {
  const attempt = await createLink(h);
  const claimed = await h.room.handle(get(new URL(attempt.pageUrl).pathname));
  const path = h.rememberClaim(claimed);
  const pair = await h.openSocket(path);
  return { path, pair, connection: attempt.connection };
}

/** A page that reported Bitwarden unlocked, so it shows the Approve button. */
async function unlockedPage(
  h: Harness,
  label = "Owner example",
): Promise<{ path: string; pair: SocketPair; connection: string }> {
  const page = await openedPage(h);
  await h.send(page.pair.server, { type: "unlocked", account: { label } });
  return page;
}

/** A page showing a fresh confirmation code, waiting for Grok Bot to confirm it. */
async function codeCeremony(
  h: Harness,
  label = "Owner example",
): Promise<{ path: string; pair: SocketPair; code: string; connection: string }> {
  const page = await openedPage(h);
  await h.send(page.pair.server, { type: "unlocked", account: { label } });
  await h.send(page.pair.server, { type: "bind" });
  const state = h.lastState(page.pair.server);
  return {
    path: page.path,
    pair: page.pair,
    code: state.challenge!.code,
    connection: page.connection,
  };
}

function internalRequest(path: string, body?: unknown): Request {
  return new Request(`${PAIRING_ORIGIN}${path}`, {
    method: "POST",
    headers: { [PAIRING_INTERNAL_HEADER]: "1" },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
}

function soleSession(h: Harness): Record<string, unknown> {
  return Object.values(h.stored().sessions)[0]!;
}

describe("the connection handle", () => {
  test("is issued with the link, separate from the page address, and travels in the guide reply only", async () => {
    // Given: two pairing links issued by the room
    const h = harness();
    const first = await createLink(h);
    const second = await createLink(h);

    // Then: each reply carries an opaque connection handle in the reserved format
    for (const attempt of [first, second]) {
      expect(attempt.connection).toMatch(HANDLE_RE);
    }
    expect(first.connection).not.toBe(second.connection);
    expect(first.pageUrl).not.toContain(first.connection);

    // When: the first link is claimed
    const claimed = await h.room.handle(get(new URL(first.pageUrl).pathname));
    const path = new URL(claimed.headers.get("location")!).pathname;

    // Then: the page address is a different secret that does not derive the handle
    expect(path).toMatch(SESSION_PATH_RE);
    expect(path).not.toContain(first.connection.slice("c.".length));
    expect(soleSession(h).connectionHandle).toBe(first.connection);
  });

  test("never reaches the page or any page message", async () => {
    // Given: a ceremony on an open page, waiting for its code confirmation
    const h = harness();
    const { path, pair, connection } = await codeCeremony(h);

    // When: the page is loaded again and asks for the current state
    const page = await h.room.handle(h.pageRequest(path));
    const html = await page.text();
    await h.send(pair.server, { type: "poll" });

    // Then: neither the HTML nor any page message contains the connection handle
    expect(html).not.toContain(connection);
    for (const message of pair.server.received) {
      expect(message).not.toContain(connection);
    }
  });
});

describe("the page reports Bitwarden unlocked", () => {
  test("an unlocked report stores the label and moves the session to unlocked", async () => {
    // Given: an open access page in the default opened state
    const h = harness();
    const { pair } = await openedPage(h);
    expect(h.lastState(pair.server).state).toBe("opened");
    expect(typeof h.lastState(pair.server).pairingExpiresInMs).toBe("number");
    expect(h.lastState(pair.server).terminalReason).toBeNull();

    // When: the page reports the unlocked Bitwarden account with its display label
    await h.send(pair.server, { type: "unlocked", account: { label: "oleksandr@example.com" } });

    // Then: the session is unlocked, the label is stored, and the page hears it back
    const state = h.lastState(pair.server);
    expect(state.state).toBe("unlocked");
    expect(state.account).toBe("oleksandr@example.com");
    expect(state.challenge).toBeNull();
    expect(state.boundAt).toBeNull();
    expect(soleSession(h).accountLabel).toBe("oleksandr@example.com");
  });

  test("a suspended page returns to active when it reports unlocked again", async () => {
    // Given: an active session whose only copy closed, so it is suspended
    const h = harness();
    const { path, pair, code, connection } = await codeCeremony(h);
    await h.room.handle(internalRequest("/pair/internal/confirm", { connection, code }));
    await h.closeSocket(pair.server);
    expect(soleSession(h).state).toBe("suspended");

    // When: a fresh copy opens and reports the unlock again
    const reopened = await h.openSocket(path);
    expect(h.lastState(reopened.server).state).toBe("suspended");
    await h.send(reopened.server, { type: "unlocked", account: { label: "Owner example" } });

    // Then: the session is active again, with the binding remembered
    const state = h.lastState(reopened.server);
    expect(state.state).toBe("active");
    expect(state.account).toBe("Owner example");
    expect(state.boundAt).not.toBeNull();
    expect(state.pairingExpiresInMs).toBeNull();
    expect(state.terminalReason).toBeNull();
  });

  test("reports from states where an unlock makes no sense change nothing", async () => {
    // Given: an awaiting_confirmation page
    const h = harness();
    const { pair, code } = await codeCeremony(h);

    // When: the page reports unlocked while waiting for the code confirmation
    await h.send(pair.server, { type: "unlocked", account: { label: "Other label" } });

    // Then: nothing changes; the ceremony keeps its state and code
    const state = h.lastState(pair.server);
    expect(state.state).toBe("awaiting_confirmation");
    expect(state.account).toBe("Owner example");
    expect(state.challenge!.code).toBe(code);
  });

  test("a malformed label or message shape changes nothing", async () => {
    // Given: an open page in the opened state
    const h = harness();
    const { pair } = await openedPage(h);

    // When: the page sends labels that are not plain short text, and shapes that do not fit
    const badMessages = [
      { type: "unlocked", account: { label: "" } },
      { type: "unlocked", account: { label: "x".repeat(81) } },
      { type: "unlocked", account: { label: "bad\u0000label" } },
      { type: "unlocked", account: { label: 42 } },
      { type: "unlocked", account: "oleksandr@example.com" },
      { type: "unlocked", account: { label: "ok", extra: true } },
      { type: "unlocked" },
      { type: "unlocked", account: { label: "ok" }, extra: true },
    ];
    for (const message of badMessages) {
      await h.send(pair.server, message);
    }

    // Then: the session stays opened and no label was stored
    expect(h.lastState(pair.server).state).toBe("opened");
    expect(soleSession(h).accountLabel).toBe("");
  });
});

describe("the owner approves a confirmation code", () => {
  test("bind creates a fresh six-digit code, keeps only its hash, and shows the code to the page", async () => {
    // Given: an unlocked page
    const h = harness();
    const { pair } = await unlockedPage(h);

    // When: the owner presses Approve
    await h.send(pair.server, { type: "bind" });

    // Then: the page receives the awaiting state with a six-digit code and two minutes
    const state = h.lastState(pair.server);
    expect(state.state).toBe("awaiting_confirmation");
    expect(state.challenge!.code).toMatch(/^[0-9]{6}$/);
    expect(state.challenge!.expiresInMs).toBe(CONFIRMATION_TTL_MS);

    // And: the stored record holds only a hash, never the code itself
    expect(soleSession(h).confirmationCodeHash).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(h.stored())).not.toContain(state.challenge!.code);
  });

  test("bind is refused outside the unlocked and awaiting states", async () => {
    // Given: an open page in the opened state
    const h = harness();
    const { pair } = await openedPage(h);

    // When: the owner presses Approve before any unlock report
    await h.send(pair.server, { type: "bind" });

    // Then: nothing changes
    expect(h.lastState(pair.server).state).toBe("opened");
    expect(h.lastState(pair.server).challenge).toBeNull();
    expect(soleSession(h).confirmationCodeHash).toBe("");
  });

  test("Show a new code on a waiting page voids the old challenge and issues a fresh one", async () => {
    // Given: an awaiting_confirmation page with a still-valid code
    const h = harness();
    const { pair, code, connection } = await codeCeremony(h);

    // When: the page presses Show a new code while the first code is still valid
    await h.send(pair.server, { type: "bind" });

    // Then: the state stays awaiting_confirmation with a different code and a fresh lifetime
    const state = h.lastState(pair.server);
    expect(state.state).toBe("awaiting_confirmation");
    expect(state.challenge!.code).not.toBe(code);
    expect(state.challenge!.code).toMatch(/^[0-9]{6}$/);
    expect(state.challenge!.expiresInMs).toBe(CONFIRMATION_TTL_MS);

    // And: the old code can no longer bind, but it only costs one attempt of the fresh count
    const old = await h.room.handle(
      internalRequest("/pair/internal/confirm", { connection, code }),
    );
    expect(await old.json()).toEqual({ bound: false });
    expect(soleSession(h).wrongAttempts).toBe(1);

    // And: the fresh code binds on its first try
    const fresh = await h.room.handle(
      internalRequest("/pair/internal/confirm", { connection, code: state.challenge!.code }),
    );
    expect(await fresh.json()).toEqual({ bound: true });
  });

  test("a passive copy cannot renew another source's confirmation", async () => {
    // Given: a live ceremony shared with an admitted copy that never unlocked Bitwarden.
    const h = harness();
    const { path, code } = await codeCeremony(h);
    const passive = await h.openSocket(path);
    const original = soleSession(h);

    // When: the passive copy attempts to replace the confirmation directly.
    await h.send(passive.server, { type: "bind" });
    await h.send(passive.server, { type: "poll" });

    // Then: the original challenge and its lifetime remain authoritative.
    expect(h.lastState(passive.server).challenge!.code).toBe(code);
    expect(soleSession(h).confirmationId).toBe(original.confirmationId);
    expect(soleSession(h).confirmationExpiresAt).toBe(original.confirmationExpiresAt);
  });

  test("a source locking during confirmation hashing cannot renew through another unlocked copy", async () => {
    // Given: two genuine sources retain one pending ceremony and the next hash is delayed.
    const h = harness();
    const { path, pair, code } = await codeCeremony(h);
    const second = await h.openSocket(path);
    await h.send(second.server, { type: "unlocked", account: { label: "Owner example" } });
    const originalId = soleSession(h).confirmationId;
    const digest = crypto.subtle.digest.bind(crypto.subtle);
    const entered = Promise.withResolvers<void>();
    const gate = Promise.withResolvers<void>();
    const delayed = spyOn(crypto.subtle, "digest").mockImplementation(async (algorithm, data) => {
      entered.resolve();
      await gate.promise;
      return digest(algorithm, data);
    });
    let renewal: Promise<void> | undefined;
    try {
      // When: the requesting source locks before its pending renewal hash completes.
      renewal = h.send(pair.server, { type: "bind" });
      await entered.promise;
      await h.send(pair.server, { type: "lock" });
      gate.resolve();
      await renewal;

      // Then: the other source preserves the old ceremony without authorizing the withdrawn renewal.
      expect(soleSession(h).state).toBe("awaiting_confirmation");
      expect(soleSession(h).confirmationId).toBe(originalId);
      expect(h.lastState(second.server).challenge!.code).toBe(code);
    } finally {
      gate.resolve();
      await renewal;
      delayed.mockRestore();
    }
  });

  test("a fresh code clears the attempt count and works after expiry without a reload", async () => {
    // Given: a waiting page whose code expired and that also collected a wrong attempt
    const h = harness();
    const { pair, code, connection } = await codeCeremony(h);
    h.advance(CONFIRMATION_TTL_MS + 1);
    const expired = await h.room.handle(
      internalRequest("/pair/internal/confirm", { connection, code }),
    );
    expect(await expired.json()).toEqual({ bound: false });

    // When: the page presses Show a new code
    await h.send(pair.server, { type: "bind" });

    // Then: the fresh code binds even though the old ceremony had failed
    const state = h.lastState(pair.server);
    expect(state.state).toBe("awaiting_confirmation");
    expect(state.challenge!.expiresInMs).toBe(CONFIRMATION_TTL_MS);
    const bound = await h.room.handle(
      internalRequest("/pair/internal/confirm", { connection, code: state.challenge!.code }),
    );
    expect(await bound.json()).toEqual({ bound: true });
    expect(h.lastState(pair.server).state).toBe("active");
  });

  test("a fresh code clears the attempt count and works after five wrong tries", async () => {
    // Given: a waiting page whose attempt limit is used up
    const h = harness();
    const { pair, code, connection } = await codeCeremony(h);
    const wrongCode = code === "000000" ? "111111" : "000000";
    for (let index = 0; index < MAX_CONFIRMATION_ATTEMPTS; index += 1) {
      await h.room.handle(
        internalRequest("/pair/internal/confirm", { connection, code: wrongCode }),
      );
    }
    expect(soleSession(h).wrongAttempts).toBe(MAX_CONFIRMATION_ATTEMPTS);

    // When: the page presses Show a new code
    await h.send(pair.server, { type: "bind" });

    // Then: the fresh code binds on its first confirmation
    const state = h.lastState(pair.server);
    expect(state.challenge!.code).not.toBe(code);
    const bound = await h.room.handle(
      internalRequest("/pair/internal/confirm", { connection, code: state.challenge!.code }),
    );
    expect(await bound.json()).toEqual({ bound: true });
    expect(h.lastState(pair.server).state).toBe("active");
  });

  test("every open copy hears the fresh code after Show a new code", async () => {
    // Given: a waiting page with a second open copy
    const h = harness();
    const { path, pair } = await codeCeremony(h);
    const second = await h.openSocket(path);
    const oldCode = h.lastState(pair.server).challenge!.code;

    // When: the page presses Show a new code on the first copy
    await h.send(pair.server, { type: "bind" });

    // Then: both copies receive the same new code, different from the old one
    expect(h.lastState(pair.server).challenge!.code).not.toBe(oldCode);
    expect(h.lastState(pair.server).challenge!.code).toBe(
      h.lastState(second.server).challenge!.code,
    );
  });

  test("every open copy hears the new state after each change", async () => {
    // Given: the same page open in two browsers
    const h = harness();
    const { path, pair } = await unlockedPage(h);
    const second = await h.openSocket(path);

    // When: the owner presses Approve on the first copy
    await h.send(pair.server, { type: "bind" });

    // Then: both copies received the awaiting state with the same code
    expect(h.lastState(pair.server).state).toBe("awaiting_confirmation");
    expect(h.lastState(second.server).state).toBe("awaiting_confirmation");
    expect(h.lastState(pair.server).challenge!.code).toBe(
      h.lastState(second.server).challenge!.code,
    );
  });

  test("a second copy sees the code a joined ceremony shows", async () => {
    // Given: an awaiting_confirmation page
    const h = harness();
    const { path, code } = await codeCeremony(h);

    // When: a second browser joins and polls
    const second = await h.openSocket(path);
    await h.send(second.server, { type: "poll" });

    // Then: its state message carries the same code, for this session's sockets only
    const state = h.lastState(second.server);
    expect(state.state).toBe("awaiting_confirmation");
    expect(state.challenge!.code).toBe(code);
  });
});

describe("Grok Bot confirms the code", () => {
  test("the matching code binds the session and nothing else is returned", async () => {
    // Given: an awaiting_confirmation page and its connection handle
    const h = harness();
    const { pair, code, connection } = await codeCeremony(h);

    // When: Grok Bot confirms the same code through the internal command
    const response = await h.room.handle(
      internalRequest("/pair/internal/confirm", { connection, code }),
    );

    // Then: the reply says bound, the session is active with a bound time, and the code is gone
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ bound: true });
    const state = h.lastState(pair.server);
    expect(state.state).toBe("active");
    expect(state.challenge).toBeNull();
    expect(state.boundAt).toBe(new Date(START).toISOString());
    expect(soleSession(h).state).toBe("active");
    expect(soleSession(h).confirmationCodeHash).toBe("");
  });

  test("a wrong code refuses without revealing why and counts the attempt", async () => {
    // Given: an awaiting_confirmation page
    const h = harness();
    const { pair, code, connection } = await codeCeremony(h);
    const wrongCode = code === "000000" ? "111111" : "000000";

    // When: Grok Bot confirms a wrong code
    const wrong = await h.room.handle(
      internalRequest("/pair/internal/confirm", { connection, code: wrongCode }),
    );

    // Then: the refusal is identical in shape and the wrong attempt was counted
    expect(await wrong.json()).toEqual({ bound: false });
    expect(h.lastState(pair.server).state).toBe("awaiting_confirmation");
    expect(soleSession(h).wrongAttempts).toBe(1);

    // And: a correct code still binds afterwards
    const right = await h.room.handle(
      internalRequest("/pair/internal/confirm", { connection, code }),
    );
    expect(await right.json()).toEqual({ bound: true });
  });

  test("after five wrong attempts even the correct code is refused", async () => {
    // Given: an awaiting_confirmation page
    const h = harness();
    const { code, connection } = await codeCeremony(h);
    const wrongCode = code === "000000" ? "111111" : "000000";

    // When: five wrong codes are confirmed, then the correct one
    for (let index = 0; index < MAX_CONFIRMATION_ATTEMPTS; index += 1) {
      const attempt = await h.room.handle(
        internalRequest("/pair/internal/confirm", { connection, code: wrongCode }),
      );
      expect(await attempt.json()).toEqual({ bound: false });
    }
    const tooLate = await h.room.handle(
      internalRequest("/pair/internal/confirm", { connection, code }),
    );

    // Then: the limit stops every further confirmation, correct or not
    expect(await tooLate.json()).toEqual({ bound: false });
    expect(soleSession(h).state).toBe("awaiting_confirmation");
    expect(soleSession(h).wrongAttempts).toBe(MAX_CONFIRMATION_ATTEMPTS);
  });

  test.each([
    { elapsed: 119_999, bound: true },
    { elapsed: 120_000, bound: false },
    { elapsed: 120_001, bound: false },
  ])(
    "first use of a confirmation code after $elapsed ms respects the two-minute deadline",
    async ({ elapsed, bound }) => {
      // Given: the owner has a fresh code that Grok Bot has never submitted.
      const h = harness();
      const { pair, code, connection } = await codeCeremony(h);

      // When: Grok Bot submits the correct code for the first time around the deadline.
      h.advance(elapsed);
      const response = await h.room.handle(
        internalRequest("/pair/internal/confirm", { connection, code }),
      );

      // Then: only a code younger than two minutes binds the connection.
      expect(await response.json()).toEqual({ bound });

      // And: the owner's page cannot gain a binding from an expired code.
      const state = h.lastState(pair.server);
      expect(state.state).toBe(bound ? "active" : "awaiting_confirmation");
      expect(state.boundAt).toBe(bound ? new Date(START + elapsed).toISOString() : null);
    },
  );

  test("an unknown connection or a connection in another state is refused identically", async () => {
    // Given: an awaiting_confirmation page and a second, still unlocked page
    const h = harness();
    const { code, connection } = await codeCeremony(h);
    const unlocked = await unlockedPage(h);

    // When: confirmations arrive for an invented handle, a malformed handle, a broken body,
    // and the unlocked page's handle
    const refusals = [
      internalRequest("/pair/internal/confirm", { connection: "c.nothingnothingnothing0", code }),
      internalRequest("/pair/internal/confirm", { connection: "s.wrongprefixwrongprefixxx", code }),
      internalRequest("/pair/internal/confirm", { code }),
      internalRequest("/pair/internal/confirm", { connection: unlocked.connection, code }),
    ];
    for (const request of refusals) {
      const response = await h.room.handle(request);
      expect(await response.json()).toEqual({ bound: false });
    }

    // Then: nothing was bound anywhere
    expect(Object.values(h.stored().sessions).every((s) => s.state !== "active")).toBe(true);
    expect(connection).toMatch(HANDLE_RE);
  });

  test("status reports the session state and unknown for handles the room does not know", async () => {
    // Given: a page in the awaiting_confirmation state
    const h = harness();
    const { connection } = await codeCeremony(h);

    // When: the room is asked for the status of that connection and of an unknown one
    const awaiting = await h.room.handle(internalRequest("/pair/internal/status", { connection }));
    const stranger = await h.room.handle(
      internalRequest("/pair/internal/status", { connection: "c.nothingnothingnothing0" }),
    );

    // Then: only the state is returned, and an unknown handle says so
    expect(await awaiting.json()).toEqual({ state: "awaiting_confirmation" });
    expect(await stranger.json()).toEqual({ state: "unknown" });
  });

  test("the internal commands need the internal header and refuse other methods", async () => {
    // Given: a room with one page
    const h = harness();
    await openedPage(h);

    // When: the internal paths are called without the header, or with the wrong method
    const noHeader = await h.room.handle(
      new Request(`${PAIRING_ORIGIN}/pair/internal/status`, {
        method: "POST",
        body: JSON.stringify({ connection: "c.nothingnothingnothing0" }),
      }),
    );
    const badMethod = await h.room.handle(
      new Request(`${PAIRING_ORIGIN}/pair/internal/status`, {
        headers: { [PAIRING_INTERNAL_HEADER]: "1" },
      }),
    );

    // Then: the header-less call is an unknown route and the method-less call is refused
    expect(noHeader.status).toBe(404);
    expect(badMethod.status).toBe(405);
  });
});

describe("closing the last copy of the page", () => {
  test("closing a waiting page preserves its original confirmation while locking access", async () => {
    // Given: one page waiting for a code confirmation
    const h = harness();
    const { path, pair, code } = await codeCeremony(h);
    const original = structuredClone(soleSession(h));

    // When: its only open copy closes
    await h.closeSocket(pair.server);

    // Then: vault access is locked but the same short-lived confirmation remains recoverable.
    const session = soleSession(h);
    expect(session.state).toBe("opened");
    expect(session.accountLabel).toBe("");
    expect(session.confirmationCodeHash).toBe(original.confirmationCodeHash);
    expect(session.confirmationExpiresAt).toBe(original.confirmationExpiresAt);
    expect(session.wrongAttempts).toBe(0);
    h.advance(30_000);
    const reopened = await h.openSocket(path);
    expect(h.lastState(reopened.server).challenge!.code === code).toBe(true);
    expect(h.lastState(reopened.server).challenge!.expiresInMs).toBe(90_000);
  });

  test("confirmation after a refresh binds a locked connection without activating vault access", async () => {
    // Given: the owner started pairing before the page dropped its local vault keys.
    const h = harness();
    const { pair, code, connection } = await codeCeremony(h);
    await h.send(pair.server, { type: "lock" });
    h.advance(15_000);

    // When: Grok Bot confirms the code the owner copied before switching apps.
    const result = await h.room.handle(
      internalRequest("/pair/internal/confirm", { connection, code }),
    );

    // Then: identity is paired, while vault access stays suspended until a fresh unlock.
    expect(await result.json()).toEqual({ bound: true });
    expect(soleSession(h).state).toBe("suspended");
    expect(soleSession(h).confirmationCodeHash).toBe("");
  });

  test("unlocking a refreshed page resumes the same code and remaining attempt budget", async () => {
    // Given: one failed confirmation occurred before the page was refreshed.
    const h = harness();
    const { pair, code, connection } = await codeCeremony(h);
    const wrong = code === "000000" ? "111111" : "000000";
    await h.room.handle(internalRequest("/pair/internal/confirm", { connection, code: wrong }));
    const original = structuredClone(soleSession(h));
    await h.send(pair.server, { type: "lock" });
    h.advance(30_000);

    // When: the owner unlocks the vault again on the same access page.
    await h.send(pair.server, { type: "unlocked", account: { label: "Owner example" } });

    // Then: recovery keeps the original code, expiry and failed-attempt count.
    expect(h.lastState(pair.server).state).toBe("awaiting_confirmation");
    expect(h.lastState(pair.server).challenge!.code === code).toBe(true);
    expect(soleSession(h).confirmationExpiresAt).toBe(original.confirmationExpiresAt);
    expect(soleSession(h).wrongAttempts).toBe(1);
  });

  test("active becomes suspended, and only a fresh unlock report activates it again", async () => {
    // Given: an active session
    const h = harness();
    const { path, pair, code, connection } = await codeCeremony(h);
    await h.room.handle(internalRequest("/pair/internal/confirm", { connection, code }));

    // When: the page closes
    await h.closeSocket(pair.server);

    // Then: the session is suspended with the binding remembered
    expect(soleSession(h).state).toBe("suspended");

    // And: a copy that only polls cannot wake it, but an unlock report can
    const reopened = await h.openSocket(path);
    expect(h.lastState(reopened.server).state).toBe("suspended");
    await h.send(reopened.server, { type: "poll" });
    expect(h.lastState(reopened.server).state).toBe("suspended");
    await h.send(reopened.server, { type: "unlocked", account: { label: "Owner example" } });
    expect(h.lastState(reopened.server).state).toBe("active");
  });

  test("another genuinely unlocked copy keeps the ceremony awaiting confirmation", async () => {
    // Given: a ceremony with two copies that each unlocked Bitwarden.
    const h = harness();
    const { path, pair } = await codeCeremony(h);
    const second = await h.openSocket(path);
    await h.send(second.server, { type: "unlocked", account: { label: "Owner example" } });

    // When: one copy closes
    await h.closeSocket(pair.server);

    // Then: the session is still awaiting_confirmation and the code still works for the copy left
    expect(soleSession(h).state).toBe("awaiting_confirmation");
    await h.send(second.server, { type: "poll" });
    expect(h.lastState(second.server).state).toBe("awaiting_confirmation");
  });

  test("an opened page that closes stays opened", async () => {
    // Given: a page nobody unlocked
    const h = harness();
    const { pair } = await openedPage(h);

    // When: its copy closes
    await h.closeSocket(pair.server);

    // Then: the state is unchanged
    expect(soleSession(h).state).toBe("opened");
  });
});

describe("mobile approval notifications", () => {
  async function pushFixture() {
    const key = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, [
      "deriveBits",
    ]);
    const publicKey = Buffer.from(await crypto.subtle.exportKey("raw", key.publicKey)).toString(
      "base64url",
    );
    const subscription: PushSubscription = {
      endpoint: "https://fcm.googleapis.com/wp/synthetic-subscription",
      keys: { p256dh: publicKey, auth: Buffer.alloc(16, 7).toString("base64url") },
    };
    const delivered: string[] = [];
    const push: PairingPushPort = {
      publicKey,
      async send(_subscription, intent) {
        delivered.push(intent);
        return { outcome: "accepted", status: 201 };
      },
    };
    const h = harness(push);
    const page = await codeCeremony(h);
    await h.room.handle(
      internalRequest("/pair/internal/confirm", { connection: page.connection, code: page.code }),
    );
    const request = (method: string, body?: unknown, origin = PAIRING_ORIGIN) =>
      new Request(`${PAIRING_ORIGIN}${page.path}/notifications`, {
        method,
        headers: {
          cookie: h.pageRequest(page.path).headers.get("cookie")!,
          origin,
          "content-type": "application/json",
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
    return { h, page, subscription, publicKey, delivered, request };
  }

  test("only the admitted browser can opt in, and notification settings never return subscription credentials", async () => {
    // Given: a verified connection and a separate browser without its admission cookie.
    const f = await pushFixture();
    const stranger = new Request(`${PAIRING_ORIGIN}${f.page.path}/notifications`, {
      method: "POST",
      headers: { origin: PAIRING_ORIGIN, "content-type": "application/json" },
      body: JSON.stringify({ accountRevision: 0, subscription: f.subscription }),
    });

    // When: foreign, cross-origin and owner opt-in requests arrive.
    expect((await f.h.room.handle(stranger)).status).toBe(403);
    expect(
      (
        await f.h.room.handle(
          f.request(
            "POST",
            { accountRevision: 0, subscription: f.subscription },
            "https://foreign.example",
          ),
        )
      ).status,
    ).toBe(403);
    const accepted = await f.h.room.handle(
      f.request("POST", { accountRevision: 0, subscription: f.subscription }),
    );

    // Then: only the owner subscribes, and the response exposes fixed public settings.
    expect(accepted.status).toBe(200);
    expect(await accepted.json()).toEqual({
      available: true,
      enabled: true,
      publicKey: f.publicKey,
      accountRevision: 0,
    });
    expect(f.delivered.length).toBe(0);
  });

  test("an approval notification carries only an opaque intent and resolves through current browser admission", async () => {
    // Given: the admitted owner explicitly enabled notifications.
    const f = await pushFixture();
    await f.h.room.handle(f.request("POST", { accountRevision: 0, subscription: f.subscription }));

    // When: Grok Bot requests a login decision.
    const created = await f.h.room.handle(
      internalRequest("/pair/internal/request-login", {
        connection: f.page.connection,
        website: "https://example.com",
        reason: "Synthetic decision",
      }),
    );
    const body = (await created.json()) as { request: { id: string; state: string } };

    // Then: one opaque intent is sent, and only the admitted browser can resolve its pending request.
    expect(body.request.state).toBe("pending");
    expect(f.delivered).toHaveLength(1);
    expect(f.delivered[0]).toMatch(/^[A-Za-z0-9_-]{22}$/);
    const url = `${PAIRING_ORIGIN}/pair/notifications/resolve/${f.delivered[0]}`;
    expect((await f.h.room.handle(new Request(url))).status).toBe(403);
    const resolved = await f.h.room.handle(
      new Request(url, {
        headers: { cookie: f.h.pageRequest(f.page.path).headers.get("cookie")! },
      }),
    );
    expect(await resolved.json()).toEqual({ path: f.page.path, requestId: body.request.id });

    // And: expiry cannot be extended by opening the notification.
    f.h.advance(180_000);
    expect(
      (
        await f.h.room.handle(
          new Request(url, {
            headers: { cookie: f.h.pageRequest(f.page.path).headers.get("cookie")! },
          }),
        )
      ).status,
    ).toBe(410);
  });

  test("a notified suspended connection queues a decision without automatic approval and reset ends delivery", async () => {
    // Given: notifications are enabled before the owner backgrounds an unlocked connection.
    const f = await pushFixture();
    await f.h.room.handle(f.request("POST", { accountRevision: 0, subscription: f.subscription }));
    await f.h.send(f.page.pair.server, { type: "policy.set", mode: "allow_all_until_disconnect" });
    await f.h.send(f.page.pair.server, { type: "lock" });

    // When: Grok Bot requests a login while the vault is locked.
    const created = await f.h.room.handle(
      internalRequest("/pair/internal/request-login", {
        connection: f.page.connection,
        website: "https://example.com",
      }),
    );
    const body = (await created.json()) as { request: { id: string; state: string } };

    // Then: it waits for a decision, leaves access suspended and permits denial without unlocking.
    expect(body.request.state).toBe("pending");
    expect(soleSession(f.h).state).toBe("suspended");
    await f.h.send(f.page.pair.server, {
      type: "request.decide",
      id: body.request.id,
      decision: "approve",
    });
    expect((soleSession(f.h).requests as Array<{ state: string }>)[0]!.state).toBe("pending");
    await f.h.send(f.page.pair.server, {
      type: "request.decide",
      id: body.request.id,
      decision: "denied",
    });
    expect((soleSession(f.h).requests as Array<{ state: string }>)[0]!.state).toBe("denied");

    // And: explicit Disconnect removes the subscription and invalidates old intents.
    await f.h.send(f.page.pair.server, { type: "account.disconnect" });
    expect((await f.h.room.handle(f.request("GET"))).status).toBe(409);
    const stale = await f.h.room.handle(
      f.request("POST", { accountRevision: 0, subscription: f.subscription }),
    );
    expect(stale.status).toBe(409);
  });
});

describe("Disconnect", () => {
  test("clears everything, closes every socket, and revokes the page for good", async () => {
    // Given: an active page with two open copies
    const h = harness();
    const { path, pair, code, connection } = await codeCeremony(h);
    const second = await h.openSocket(path);
    await h.room.handle(internalRequest("/pair/internal/confirm", { connection, code }));

    // When: the page sends Disconnect
    await h.send(pair.server, { type: "disconnect" });

    // Then: both sockets are closed, the state is revoked, and nothing about the account remains
    expect(pair.server.readyState).toBe(3);
    expect(second.server.readyState).toBe(3);
    const session = soleSession(h);
    expect(session.state).toBe("revoked");
    expect(session.accountLabel).toBe("");
    expect(session.confirmationCodeHash).toBe("");
    expect(session.boundAt).toBeNull();

    // And: the page address now answers that it was disconnected, and refuses new sockets
    const page = await h.room.handle(get(path));
    expect(page.status).toBe(410);
    expect(await page.text()).toContain("was disconnected");
    const socketRoute = await h.room.handle(get(`${path}/ws`, { upgrade: "websocket" }));
    expect(socketRoute.status).toBe(410);
  });

  test("works from the opened state too and cannot be undone", async () => {
    // Given: a page nobody unlocked
    const h = harness();
    const { path, pair } = await openedPage(h);

    // When: the page sends Disconnect, and a visitor tries the address afterwards
    await h.send(pair.server, { type: "disconnect" });
    const after = await h.room.handle(get(path));
    const retry = await h.room.handle(get(`${path}/ws`, { upgrade: "websocket" }));

    // Then: the revoked page answers the disconnected notice and stays revoked
    expect(soleSession(h).state).toBe("revoked");
    expect(after.status).toBe(410);
    expect(await after.text()).toContain("was disconnected");
    expect(retry.status).toBe(410);
  });

  test("the revoked page ignores messages a lingering socket still sends", async () => {
    // Given: an unlocked page whose socket copy the room does not yet know closed
    const h = harness();
    const { pair } = await unlockedPage(h);
    await h.send(pair.server, { type: "disconnect" });

    // When: that socket sends an unlock report and a bind anyway
    await h.send(pair.server, { type: "unlocked", account: { label: "Owner example" } });
    await h.send(pair.server, { type: "bind" });

    // Then: the session stays revoked
    expect(soleSession(h).state).toBe("revoked");
  });
});

describe("binding through the public MCP endpoint", () => {
  function envWithRoom(room: PairingRoom): McpPluginEnv {
    return {
      PAIRING_SESSIONS: {
        idFromName: () => "access-pages",
        get: () => ({ fetch: (request: Request) => room.handle(request) }),
      },
    } as McpPluginEnv;
  }

  async function callTool(env: McpPluginEnv, name: string, args: Record<string, unknown>) {
    return mcpWorker.fetch(
      new Request("https://mcp.example.com/mcp", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "tools/call",
          params: { name, arguments: args },
        }),
      }),
      env,
    );
  }

  async function structured(response: Response): Promise<Record<string, unknown>> {
    const body = (await response.json()) as {
      result: { structuredContent: Record<string, unknown> };
    };
    return body.result.structuredContent;
  }

  test("bitwarden_pairing_confirm binds a matching ceremony and refuses a replay identically", async () => {
    // Given: a room holding an awaiting_confirmation ceremony
    const h = harness();
    const { code, connection } = await codeCeremony(h);
    const env = envWithRoom(h.room);

    // When: Grok Bot confirms the correct code over the MCP endpoint
    const bound = await callTool(env, "bitwarden_pairing_confirm", { connection, code });

    // Then: the only payload is the bound status
    expect(bound.status).toBe(200);
    expect(await structured(bound)).toEqual({ status: "bound" });

    // When: the same code is confirmed again on the now active session
    const replay = await callTool(env, "bitwarden_pairing_confirm", { connection, code });

    // Then: the refusal names PAIRING_NOT_CONFIRMED and nothing about the reason
    const payload = await structured(replay);
    expect(payload).toMatchObject({ ok: false, error: { code: "PAIRING_NOT_CONFIRMED" } });
    expect((payload.error as { message: string }).message).toBe(NOT_CONFIRMED_MESSAGE);
  });

  test("the confirmation code is accepted exactly as the page shows it, with the dash", async () => {
    // Given: a room holding an awaiting_confirmation ceremony, and its code as the page displays it
    const h = harness();
    const { code, connection } = await codeCeremony(h);
    const env = envWithRoom(h.room);
    const shown = `${code.slice(0, 3)}-${code.slice(3)}`;
    const wrongShown = code.startsWith("000") ? "111-111" : "000-000";

    // When: Grok Bot passes a wrong code in the displayed form, then the right one
    const wrong = await structured(
      await callTool(env, "bitwarden_pairing_confirm", { connection, code: wrongShown }),
    );
    const attemptsAfterWrong = soleSession(h).wrongAttempts;
    const bound = await callTool(env, "bitwarden_pairing_confirm", { connection, code: shown });

    // Then: the wrong one is refused like any wrong code and counts as one attempt, and the right one binds
    expect(wrong).toMatchObject({ ok: false, error: { code: "PAIRING_NOT_CONFIRMED" } });
    expect(attemptsAfterWrong).toBe(1);
    expect(bound.status).toBe(200);
    expect(await structured(bound)).toEqual({ status: "bound" });
  });

  test("every well-formed refusal returns one indistinguishable PAIRING_NOT_CONFIRMED error", async () => {
    // Given: one room with a ceremony, so wrong-code, unknown-connection and wrong-state
    // confirmations can all be driven through the endpoint
    const h = harness();
    const { code, connection } = await codeCeremony(h);
    const unlocked = await openedPage(h);
    const env = envWithRoom(h.room);
    const wrongCode = code === "000000" ? "111111" : "000000";

    // When: each well-formed but doomed confirmation is exercised
    const failures = [
      { connection, code: wrongCode },
      { connection: "c.nothingnothingnothing0", code },
      { connection: unlocked.connection, code },
    ];
    const payloads = await Promise.all(
      failures.map(async (args) =>
        structured(await callTool(env, "bitwarden_pairing_confirm", args)),
      ),
    );

    // Then: every refusal is the same error payload, byte for byte
    const first = JSON.stringify(payloads[0]);
    for (const payload of payloads) {
      expect(JSON.stringify(payload)).toBe(first);
      expect(payload).toMatchObject({ ok: false, error: { code: "PAIRING_NOT_CONFIRMED" } });
    }
    expect(Object.values(h.stored().sessions).every((s) => s.state !== "active")).toBe(true);
  });

  test("malformed arguments keep the strict schema refusal, not the pairing refusal", async () => {
    // Given: confirmations whose arguments do not fit the published schema
    const h = harness();
    const { code, connection } = await codeCeremony(h);
    const env = envWithRoom(h.room);

    // When: a malformed handle, a five-digit code, a misplaced or doubled dash, a non-string
    // code, a missing field and an unknown extra field are confirmed
    const malformed = [
      { connection: "not-a-handle", code },
      { connection, code: "12345" },
      { connection, code: "12-3456" },
      { connection, code: "123--456" },
      { connection, code: "1234-56" },
      { connection, code: 123456 },
      { code },
      { connection, code, extra: true },
    ];
    const payloads = await Promise.all(
      malformed.map(async (args) =>
        structured(await callTool(env, "bitwarden_pairing_confirm", args)),
      ),
    );

    // Then: each names the argument problem and never reaches the ceremony
    for (const payload of payloads) {
      expect(payload).toMatchObject({ ok: false, error: { code: "INVALID_ARGUMENT" } });
    }
    expect(soleSession(h).wrongAttempts).toBe(0);
    expect(soleSession(h).state).toBe("awaiting_confirmation");
  });

  test("bitwarden_pairing_status returns only the state", async () => {
    // Given: a room with one bound session and its handle
    const h = harness();
    const { code, connection } = await codeCeremony(h);
    await h.room.handle(internalRequest("/pair/internal/confirm", { connection, code }));
    const env = envWithRoom(h.room);

    // When: Grok Bot asks for the status of the bound connection and of an unknown one
    const active = await structured(
      await callTool(env, "bitwarden_pairing_status", { connection }),
    );
    const stranger = await structured(
      await callTool(env, "bitwarden_pairing_status", { connection: "c.nothingnothingnothing0" }),
    );

    // Then: only the state is reported, unknown for handles the room does not know
    expect(active).toEqual({ state: "active" });
    expect(stranger).toEqual({ state: "unknown" });
  });

  test("without a pairing binding both tools answer PAIRING_UNAVAILABLE", async () => {
    // Given: a deployment whose environment has no PAIRING_SESSIONS binding
    // When: Grok Bot calls each tool
    const confirm = await callTool({} as McpPluginEnv, "bitwarden_pairing_confirm", {
      connection: "c.nothingnothingnothing0",
      code: "123456",
    });
    const status = await callTool({} as McpPluginEnv, "bitwarden_pairing_status", {
      connection: "c.nothingnothingnothing0",
    });

    // Then: both answer a fixed unavailable error instead of a fake confirmation
    expect(await structured(confirm)).toMatchObject({ error: { code: "PAIRING_UNAVAILABLE" } });
    expect(await structured(status)).toMatchObject({ error: { code: "PAIRING_UNAVAILABLE" } });
  });

  test("the Worker strips the internal header from public pairing requests", async () => {
    // Given: a room that records which headers arrive, bound through the Worker
    const h = harness();
    const seen: string[] = [];
    const env: McpPluginEnv = {
      PAIRING_SESSIONS: {
        idFromName: () => "access-pages",
        get: () => ({
          fetch: (request: Request) => {
            seen.push(request.headers.get(PAIRING_INTERNAL_HEADER) ?? "");
            return h.room.handle(request);
          },
        }),
      },
    } as McpPluginEnv;

    // When: a client sends the internal command itself, with the header set, to a pairing route
    const smuggled = await mcpWorker.fetch(
      new Request(`${PAIRING_ORIGIN}/pair/internal/confirm`, {
        method: "POST",
        headers: { [PAIRING_INTERNAL_HEADER]: "1", "content-type": "application/json" },
        body: JSON.stringify({ connection: "c.nothingnothingnothing0", code: "123456" }),
      }),
      env,
    );

    // Then: the header never reached the room, so the request was an unknown route
    expect(seen).toEqual([""]);
    expect(smuggled.status).toBe(404);

    // And: a public bootstrap request has the header stripped as well
    await mcpWorker.fetch(
      new Request(`${PAIRING_ORIGIN}/pair/bootstrap`, {
        method: "POST",
        headers: { [PAIRING_INTERNAL_HEADER]: "1" },
      }),
      env,
    );
    expect(seen).toEqual(["", ""]);
  });
});
