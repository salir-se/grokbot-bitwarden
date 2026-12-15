import { describe, expect, test } from "bun:test";

import mcpWorker, { type McpPluginEnv } from "../src/index.ts";
import {
  MAX_LOGIN_REQUESTS_PER_HOUR,
  MAX_PENDING_LOGIN_REQUESTS,
  PAIRING_INTERNAL_HEADER,
  PAIRING_ORIGIN,
  type PairingAttemptView,
  PairingRoom,
  type PairingRuntime,
  type PairingSessionState,
  type PairingSocket,
  reconstructStoredRoom,
  REQUEST_TTL_MS,
  sessionStorageKey,
} from "../src/pairing-room.ts";
import { REQUEST_LOGIN_NOT_FOUND_MESSAGE, REQUEST_NOT_FOUND_MESSAGE } from "../src/tools.ts";

/**
 * Owner-verified login requests and the owner's approval modes on the access page: the
 * page chooses one of three modes, keeps it across copies and reloads, and every login
 * Grok Bot asks for appears on the page for the owner's decision. The owner's decision
 * is only that: no credential is looked up, released, or delivered. Owner decisions of
 * 2026-12-04; requirement section 4.15, US-37 and ADR-037 record the wiring.
 */

const START = 1_700_000_000_000;
const HOUR_MS = 3_600_000;
const REQUEST_ID_RE = /^r\.[A-Za-z0-9_-]{22}$/;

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
  policy: { revision: number; allowance: unknown };
  mode: string;
  requests: Array<Record<string, unknown>>;
}

/** Deterministic pseudo-random bytes (xorshift32): reproducible, yet tokens never repeat. */
function counterRandom(): (size: number) => Uint8Array {
  let state = 0x2545f491;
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
  readonly client: FakeSocket;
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

function harness(): Harness {
  const runtime = new MemoryRuntime();
  const cookies = new Map<string, string>();
  let now = START;
  let pending: SocketPair | null = null;
  const room = new PairingRoom(runtime, {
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

function internalRequest(path: string, body?: unknown): Request {
  return new Request(`${PAIRING_ORIGIN}${path}`, {
    method: "POST",
    headers: { [PAIRING_INTERNAL_HEADER]: "1" },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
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

async function activePage(
  h: Harness,
): Promise<{ path: string; pair: SocketPair; connection: string }> {
  const page = await openedPage(h);
  await h.send(page.pair.server, { type: "unlocked", account: { label: "Owner example" } });
  await h.send(page.pair.server, { type: "bind" });
  const code = (JSON.parse(page.pair.server.received.at(-1)!) as StateMessage).challenge!.code;
  const confirmed = await h.room.handle(
    internalRequest("/pair/internal/confirm", { connection: page.connection, code }),
  );
  expect((await confirmed.json()) as { bound: boolean }).toEqual({ bound: true });
  return page;
}

/** One login request through the Worker's internal command. */
async function requestLogin(
  h: Harness,
  connection: string,
  website = "https://example.com",
  reason?: string,
): Promise<{ request?: Record<string, unknown>; error?: Record<string, unknown> }> {
  const response = await h.room.handle(
    internalRequest("/pair/internal/request-login", {
      connection,
      website,
      ...(reason !== undefined ? { reason } : {}),
    }),
  );
  return (await response.json()) as {
    request?: Record<string, unknown>;
    error?: Record<string, unknown>;
  };
}

async function requestResult(
  h: Harness,
  connection: string,
  requestId: string,
): Promise<{ request?: Record<string, unknown>; error?: Record<string, unknown> }> {
  const response = await h.room.handle(
    internalRequest("/pair/internal/request-result", { connection, requestId }),
  );
  return (await response.json()) as {
    request?: Record<string, unknown>;
    error?: Record<string, unknown>;
  };
}

function soleSession(h: Harness): Record<string, unknown> {
  return Object.values(h.stored().sessions)[0]!;
}

describe("access belongs to the copies that actually unlocked Bitwarden", () => {
  test("a passive copy locking cannot suspend the owner's unlocked copy", async () => {
    // Given: an unlocked owner and another admitted copy that never unlocked Bitwarden.
    const h = harness();
    const owner = await activePage(h);
    const passive = await h.openSocket(owner.path);

    // When: the passive copy leaves and reports its own vault locked.
    await h.send(passive.server, { type: "lock" });

    // Then: the owner's live source still provides access to this connection.
    expect(soleSession(h).state).toBe("active");
    expect((await requestLogin(h, owner.connection)).request?.state).toBe("pending");
  });

  test("closing the only unlocked source suspends access despite an open passive copy", async () => {
    // Given: only one of two admitted copies holds an unlocked vault.
    const h = harness();
    const owner = await activePage(h);
    const passive = await h.openSocket(owner.path);

    // When: that source closes while the passive copy stays open.
    await h.closeSocket(owner.pair.server);

    // Then: both stored state and the remaining copy acknowledge lost access.
    expect(soleSession(h).state).toBe("suspended");
    expect(h.lastState(passive.server).state).toBe("suspended");
    expect((await requestLogin(h, owner.connection)).error).toMatchObject({
      code: "SESSION_NOT_ACTIVE",
      state: "suspended",
    });
  });

  test.each(["lock", "close"])(
    "another unlocked source preserves access after its peer's %s",
    async (withdrawal) => {
      // Given: two copies have independently reported their local Bitwarden vault unlocked.
      const h = harness();
      const owner = await activePage(h);
      const second = await h.openSocket(owner.path);
      await h.send(second.server, { type: "unlocked", account: { label: "Owner example" } });

      // When: one source withdraws while the second retains its keys.
      if (withdrawal === "lock") await h.send(owner.pair.server, { type: "lock" });
      else await h.closeSocket(owner.pair.server);

      // Then: the remaining genuine source preserves access until it also locks.
      expect(soleSession(h).state).toBe("active");
      expect((await requestLogin(h, owner.connection)).request?.state).toBe("pending");
      await h.send(second.server, { type: "lock" });
      expect(soleSession(h).state).toBe("suspended");
    },
  );

  test.each(["status", "request-login"])(
    "%s reconciles source loss even when no close event arrived",
    async (command) => {
      // Given: the owner's socket disappeared without its close callback while a passive tab remains.
      const h = harness();
      const owner = await activePage(h);
      const passive = await h.openSocket(owner.path);
      owner.pair.server.close();

      // When: Grok Bot reads the connection through either public-tool room command.
      const response = await h.room.handle(
        internalRequest(`/pair/internal/${command}`, {
          connection: owner.connection,
          ...(command === "request-login" ? { website: "https://example.com" } : {}),
        }),
      );
      const result = await response.json();

      // Then: recorded active metadata cannot outlive its actual source.
      if (command === "status") expect(result).toEqual({ state: "suspended" });
      else expect(result).toEqual({ error: { code: "SESSION_NOT_ACTIVE", state: "suspended" } });
      expect(soleSession(h).state).toBe("suspended");
      expect(h.lastState(passive.server).state).toBe("suspended");
    },
  );

  test("hibernation retains current source ownership in the socket attachment", async () => {
    // Given: a source attachment survives a real serialization boundary with no vault data.
    const h = harness();
    const owner = await activePage(h);
    owner.pair.server.serializeAttachment(JSON.parse(JSON.stringify(owner.pair.server.attachment)));
    expect(Object.keys(owner.pair.server.attachment as object).sort()).toEqual([
      "browserHash",
      "proofAt",
      "sessionId",
      "unlockedRevision",
    ]);

    // When: a new room instance resumes the same hibernated sockets and persisted metadata.
    const restored = new PairingRoom(h.runtime, { now: () => START });
    const response = await restored.handle(
      internalRequest("/pair/internal/status", {
        connection: owner.connection,
      }),
    );

    // Then: the genuine current source remains active without storing any unlock in room metadata.
    expect(await response.json()).toEqual({ state: "active" });
    expect(Object.hasOwn(soleSession(h), "unlockedRevision")).toBe(false);
  });

  test.each([undefined, null, -1, 0.5, "0", 1])(
    "legacy or invalid source marker %j fails closed on reconstruction",
    async (marker) => {
      // Given: stored active metadata has no valid current-revision source attestation.
      const h = harness();
      const owner = await activePage(h);
      const attachment = owner.pair.server.attachment as Record<string, unknown>;
      if (marker === undefined) delete attachment.unlockedRevision;
      else attachment.unlockedRevision = marker;

      // When: the hibernated room is reconstructed and its state is requested.
      const restored = new PairingRoom(h.runtime, { now: () => START });
      const response = await restored.handle(
        internalRequest("/pair/internal/status", {
          connection: owner.connection,
        }),
      );

      // Then: the old active record cannot stand in for an unlocked source.
      expect(await response.json()).toEqual({ state: "suspended" });
      expect(soleSession(h).state).toBe("suspended");
    },
  );

  test("account reset invalidates all source markers until a copy reports its current unlock", async () => {
    // Given: two genuine sources belonged to the previous account revision.
    const h = harness();
    const owner = await activePage(h);
    const second = await h.openSocket(owner.path);
    await h.send(second.server, { type: "unlocked", account: { label: "Owner example" } });

    // When: disconnect resets the account and a stale source offers an old bind or unlock.
    await h.send(owner.pair.server, { type: "account.disconnect" });
    await h.send(second.server, { type: "unlocked", account: { label: "Old account" } });
    await h.send(second.server, { type: "bind", accountRevision: 1 });
    await h.send(second.server, { type: "poll", accountRevision: 1 });

    // Then: old attachment markers cannot create a fresh ceremony or restore access.
    expect(h.lastState(second.server).state).toBe("opened");
    expect(h.lastState(second.server).challenge).toBeNull();

    // And: only a new local unlock report for the current revision starts the new ceremony.
    await h.send(second.server, {
      type: "unlocked",
      account: { label: "New account" },
      accountRevision: 1,
    });
    await h.send(second.server, { type: "bind", accountRevision: 1 });
    expect(h.lastState(second.server).state).toBe("awaiting_confirmation");
  });

  test("a closed source cannot reactivate access with a queued unlock report", async () => {
    // Given: the only source has closed and the room has suspended access.
    const h = harness();
    const owner = await activePage(h);
    owner.pair.server.close();
    await h.closeSocket(owner.pair.server);

    // When: an already queued report arrives from that retired transport.
    await h.send(owner.pair.server, { type: "unlocked", account: { label: "Owner example" } });

    // Then: a closed socket cannot become a fresh source.
    expect(soleSession(h).state).toBe("suspended");
  });

  test("a passive copy can deny but only its locally unlocked peer can approve", async () => {
    // Given: a pending decision and a passive copy sharing an otherwise active connection.
    const h = harness();
    const owner = await activePage(h);
    const passive = await h.openSocket(owner.path);
    const first = (await requestLogin(h, owner.connection)).request!;

    // When: the locked copy sends an approval frame directly, bypassing its disabled UI.
    await h.send(passive.server, { type: "request.decide", id: first.id, decision: "approve" });

    // Then: another copy's source cannot authorize this copy's approval.
    expect((await requestResult(h, owner.connection, first.id as string)).request?.state).toBe(
      "pending",
    );

    // And: Deny remains available while locked, while the actual source may approve a new decision.
    await h.send(passive.server, { type: "request.decide", id: first.id, decision: "denied" });
    expect((await requestResult(h, owner.connection, first.id as string)).request?.state).toBe(
      "denied",
    );
    const second = (await requestLogin(h, owner.connection)).request!;
    await h.send(owner.pair.server, { type: "request.decide", id: second.id, decision: "approve" });
    expect((await requestResult(h, owner.connection, second.id as string)).request?.state).toBe(
      "approved",
    );
  });
});

describe("the owner's approval mode on the session", () => {
  test("the state message carries the policy and the mode it means right now", async () => {
    // Given: an open access page in the default state
    const h = harness();
    const { pair } = await openedPage(h);

    // Then: the default policy is ask every time
    const initial = h.lastState(pair.server);
    expect(initial.policy).toEqual({ revision: 0, allowance: null });
    expect(initial.mode).toBe("ask_every_time");

    // When: the owner allows everything for one hour
    await h.send(pair.server, { type: "policy.set", mode: "allow_all_timed", duration: "1_hour" });

    // Then: the state message shows the timed allowance with its absolute expiry and the mode it means
    const timed = h.lastState(pair.server);
    expect(timed.mode).toBe("allow_all_timed");
    expect(timed.policy.revision).toBe(1);
    expect(timed.policy.allowance).toEqual({
      kind: "timed",
      grantedAtMs: START,
      expiresAtMs: START + HOUR_MS,
    });

    // And: an hour later the same policy reads as ask every time again
    h.advance(HOUR_MS);
    await h.send(pair.server, { type: "poll" });
    expect(h.lastState(pair.server).mode).toBe("ask_every_time");
  });

  test("changing an allowance on a suspended page never restores vault access", async () => {
    // Given: an active session whose copy then closes, leaving it suspended
    const h = harness();
    const { path, pair } = await activePage(h);
    await h.closeSocket(pair.server);
    expect(soleSession(h).state).toBe("suspended");

    // When: the reopened page sets each duration, then stops
    const reopened = await h.openSocket(path);
    expect(h.lastState(reopened.server).state).toBe("suspended");
    let revision = h.lastState(reopened.server).policy.revision;
    for (const [duration, ms] of [
      ["10_minutes", 600_000],
      ["1_hour", HOUR_MS],
      ["1_day", 86_400_000],
    ] as const) {
      await h.send(reopened.server, { type: "policy.set", mode: "allow_all_timed", duration });
      // Then: every change takes effect for the chosen duration without unlocking Bitwarden.
      const state = h.lastState(reopened.server);
      expect(state.state).toBe("suspended");
      expect(state.policy.revision).toBeGreaterThan(revision);
      revision = state.policy.revision;
      const allowance = state.policy.allowance as { grantedAtMs: number; expiresAtMs: number };
      expect(allowance.expiresAtMs - allowance.grantedAtMs).toBe(ms);
      expect(state.mode).toBe("allow_all_timed");
    }

    // And: stopping returns to ask every time with a higher revision
    await h.send(reopened.server, { type: "policy.stop" });
    const stopped = h.lastState(reopened.server);
    expect(stopped.policy.revision).toBeGreaterThan(revision);
    expect(stopped.mode).toBe("ask_every_time");
    expect(stopped.policy.allowance).toBeNull();

    // And: no policy message ever moved the session state away from suspended
    expect(soleSession(h).state).toBe("suspended");
  });

  test("until disconnect grants no expiry, after the owner confirms the danger", async () => {
    // Given: the owner already confirmed an active account connection.
    const h = harness();
    const { pair } = await activePage(h);

    // When: the owner allows everything until disconnect
    await h.send(pair.server, { type: "policy.set", mode: "allow_all_until_disconnect" });

    // Then: the allowance records no expiry and the mode says until disconnect
    const state = h.lastState(pair.server);
    expect(state.mode).toBe("allow_all_until_disconnect");
    expect(state.policy.allowance).toEqual({
      kind: "until_disconnect",
      grantedAtMs: START,
      expiresAtMs: null,
    });
    h.advance(86_400_000);
    await h.send(pair.server, { type: "poll" });
    expect(h.lastState(pair.server).mode).toBe("allow_all_until_disconnect");
  });

  test("wrongly shaped policy messages and corrupt synced policies change nothing", async () => {
    // Given: an open page whose owner granted a timed allowance
    const h = harness();
    const { pair } = await openedPage(h);
    await h.send(pair.server, { type: "policy.set", mode: "allow_all_timed", duration: "1_hour" });
    const before = h.lastState(pair.server).policy;

    // When: the page sends wrong shapes and corrupt policies
    const bad = [
      { type: "policy.set", mode: "allow_all_timed" },
      { type: "policy.set", mode: "allow_all_timed", duration: "1_hour", extra: true },
      { type: "policy.set", mode: "allow_all_timed", duration: "30_minutes" },
      { type: "policy.set", mode: "allow_all_timed", duration: 42 },
      { type: "policy.set", mode: "allow_all_until_disconnect", duration: "1_day" },
      { type: "policy.set", mode: "allow_all_forever" },
      { type: "policy.set", mode: 7 },
      { type: "policy.stop", extra: true },
      { type: "policy.sync" },
      { type: "policy.sync", policy: "corrupt" },
      { type: "policy.sync", policy: { revision: -1, allowance: null } },
      {
        type: "policy.sync",
        policy: { revision: 1, allowance: { kind: "timed", grantedAtMs: "x", expiresAtMs: 1 } },
      },
      {
        type: "policy.sync",
        policy: { revision: 1, allowance: { kind: "timed", grantedAtMs: 0, expiresAtMs: 1 } },
      },
      {
        type: "policy.sync",
        policy: {
          revision: 1,
          allowance: { kind: "until_disconnect", grantedAtMs: 1, expiresAtMs: 5 },
        },
      },
      { type: "policy.sync", policy: { revision: 1, allowance: null, extra: true } },
      { type: "policy.sync", policy: [1, 2, 3] },
    ];
    for (const message of bad) {
      await h.send(pair.server, message);
    }

    // Then: the policy is exactly what the owner granted, and nothing else
    const after = h.lastState(pair.server).policy;
    expect(after).toEqual(before);
    expect(JSON.stringify(soleSession(h).policy)).toBe(JSON.stringify(before));
  });

  test("open copies converge through policy.sync and a stale copy cannot widen the mode", async () => {
    // Given: one page in two browsers, where the first copy granted one hour
    const h = harness();
    const { path, pair } = await openedPage(h);
    const second = await h.openSocket(path);
    await h.send(pair.server, { type: "policy.set", mode: "allow_all_timed", duration: "1_hour" });

    // When: the second copy offers the older policy it kept in its browser
    await h.send(second.server, { type: "policy.sync", policy: { revision: 0, allowance: null } });

    // Then: both copies still show the one-hour allowance, because the higher revision won
    for (const server of [pair.server, second.server]) {
      expect(h.lastState(server).mode).toBe("allow_all_timed");
      expect(h.lastState(server).policy.revision).toBe(1);
    }

    // And: when the second copy stops the allowance, the first copy hears it and a stale
    // re-offer of the allowance cannot bring it back
    await h.send(second.server, { type: "policy.stop" });
    expect(h.lastState(pair.server).mode).toBe("ask_every_time");
    await h.send(pair.server, {
      type: "policy.sync",
      policy: {
        revision: 1,
        allowance: { kind: "timed", grantedAtMs: START, expiresAtMs: START + HOUR_MS },
      },
    });
    expect(h.lastState(pair.server).mode).toBe("ask_every_time");
  });

  test("non-hosted policy.sync can never activate or widen an allowance from ask_every_time", async () => {
    // Given: a default (non-hosted) session in ask_every_time at revision 0
    const h = harness();
    const { pair } = await openedPage(h);
    expect(h.lastState(pair.server).mode).toBe("ask_every_time");

    // When: a browser copy sends a higher-revision policy.sync claiming an until-disconnect allowance
    await h.send(pair.server, {
      type: "policy.sync",
      policy: {
        revision: 5,
        allowance: { kind: "until_disconnect", grantedAtMs: START, expiresAtMs: null },
      },
    });

    // Then: the room ignores the widening sync and stays in ask_every_time
    expect(h.lastState(pair.server).mode).toBe("ask_every_time");
    expect((soleSession(h).policy as { allowance: unknown }).allowance).toBeNull();
  });

  test("a reloaded page gets its allowance back with the original expiry from the policy it kept", async () => {
    // Given: a page that granted ten minutes and then closed its last copy
    const h = harness();
    const { path, pair } = await openedPage(h);
    await h.send(pair.server, {
      type: "policy.set",
      mode: "allow_all_timed",
      duration: "10_minutes",
    });
    h.advance(120_000);
    await h.closeSocket(pair.server);

    // When: the owner reloads and the fresh copy offers the policy stored in its browser
    const reloaded = await h.openSocket(path);
    expect(h.lastState(reloaded.server).mode).toBe("allow_all_timed");
    await h.send(reloaded.server, {
      type: "policy.sync",
      policy: {
        revision: 1,
        allowance: { kind: "timed", grantedAtMs: START, expiresAtMs: START + 600_000 },
      },
    });

    // Then: the allowance keeps its original absolute expiry, never a fresh ten minutes
    const state = h.lastState(reloaded.server);
    expect(state.policy.allowance).toEqual({
      kind: "timed",
      grantedAtMs: START,
      expiresAtMs: START + 600_000,
    });
    await h.send(reloaded.server, { type: "poll" });
    const remaining = h.lastState(reloaded.server).policy.allowance as { expiresAtMs: number };
    expect(remaining.expiresAtMs).toBe(START + 600_000);
  });

  test("account disconnect returns every copy to login and fences old approvals and unlocks", async () => {
    // Given: an active account with an allowance, a recorded request and another open copy.
    const h = harness();
    const { path, pair, connection } = await activePage(h);
    const second = await h.openSocket(path);
    await h.send(pair.server, { type: "policy.set", mode: "allow_all_until_disconnect" });
    await requestLogin(h, connection);
    const oldPolicy = h.lastState(pair.server).policy;

    // When: the owner disconnects the account without abandoning the access page.
    await h.send(pair.server, { type: "account.disconnect", accountRevision: 0 });

    // Then: binding, account, approvals and requests are cleared for every copy.
    const session = soleSession(h);
    expect(session.state).toBe("opened");
    expect(session.accountLabel).toBe("");
    expect(session.boundAt).toBeNull();
    expect(session.requests).toEqual([]);
    expect((session.policy as { allowance: unknown }).allowance).toBeNull();
    for (const socket of [pair.server, second.server]) {
      expect(h.lastState(socket).state).toBe("opened");
      expect(
        (h.lastState(socket) as StateMessage & { accountRevision: number }).accountRevision,
      ).toBe(1);
    }

    // And: an in-flight old unlock or stored allowance cannot reconnect or widen access.
    await h.send(second.server, {
      type: "unlocked",
      account: { label: "Old account" },
      accountRevision: 0,
    });
    await h.send(second.server, { type: "policy.sync", policy: oldPolicy, accountRevision: 0 });
    expect(soleSession(h).state).toBe("opened");
    expect((soleSession(h).policy as { allowance: unknown }).allowance).toBeNull();
    expect((await requestLogin(h, connection)).request).toBeUndefined();

    // When: the owner logs in again on the same page under the current revision.
    expect((await h.room.handle(h.pageRequest(path))).status).toBe(200);
    await h.send(pair.server, {
      type: "unlocked",
      account: { label: "New account" },
      accountRevision: 1,
    });

    // Then: a fresh two-sided confirmation is required instead of resuming the old binding.
    expect(h.lastState(pair.server).state).toBe("unlocked");
    expect(h.lastState(pair.server).boundAt).toBeNull();
    await h.send(pair.server, { type: "bind", accountRevision: 1 });
    expect(h.lastState(pair.server).state).toBe("awaiting_confirmation");
  });

  test("account reset revision survives room reconstruction and rejects pre-reset work", async () => {
    // Given: an account was disconnected and the Durable Object is reconstructed from storage.
    const h = harness();
    const { pair } = await activePage(h);
    await h.send(pair.server, { type: "account.disconnect", accountRevision: 0 });
    const restored = new PairingRoom(h.runtime, { random: counterRandom(), now: () => START });
    const before = pair.server.received.length;

    // When: the existing page polls with the current account revision.
    await restored.webSocketMessage(
      pair.server,
      JSON.stringify({ type: "poll", accountRevision: 1 }),
    );

    // Then: it gets an answer and remains able to use the page after hibernation.
    expect(pair.server.received.length).toBeGreaterThan(before);
    expect(
      (h.lastState(pair.server) as StateMessage & { accountRevision: number }).accountRevision,
    ).toBe(1);

    // And: an old unlock frame still cannot reconnect the account after reconstruction.
    await restored.webSocketMessage(
      pair.server,
      JSON.stringify({ type: "unlocked", account: { label: "Old account" }, accountRevision: 0 }),
    );
    expect(h.lastState(pair.server).state).toBe("opened");
  });

  test.each([-1, 0.5, "1", null, Number.MAX_SAFE_INTEGER + 1])(
    "corrupt persisted account revision %j fails closed",
    async (accountRevision) => {
      // Given: a stored account revision cannot be trusted after reconstruction.
      const h = harness();
      const { path } = await activePage(h);
      const sessionId = path.slice("/pair/".length);
      const storedSession = h.runtime.records.get(sessionStorageKey(sessionId)) as Record<
        string,
        unknown
      >;
      storedSession.accountRevision = accountRevision;
      const restored = new PairingRoom(h.runtime, { random: counterRandom(), now: () => START });
      // When: the old page tries to return.
      const response = await restored.handle(get(path));
      // Then: it cannot regain access by resetting a corrupt revision to zero.
      expect(response.status).toBe(404);
    },
  );

  test("an account reset cannot reopen a permanently revoked page", async () => {
    // Given: terminal revocation closed an active access page.
    const h = harness();
    const { path, pair } = await activePage(h);
    await h.send(pair.server, { type: "disconnect" });
    // When: a buffered account-disconnect frame arrives afterwards.
    await h.send(pair.server, { type: "account.disconnect", accountRevision: 0 });
    // Then: the page and its connection stay revoked permanently.
    expect(soleSession(h).state).toBe("revoked");
    expect((await h.room.handle(get(path))).status).toBe(410);
  });

  test("disconnect ends the allowance and clears every request, for every open copy", async () => {
    // Given: an active page with an until-disconnect allowance and one recorded request
    const h = harness();
    const { path, pair, connection } = await activePage(h);
    const second = await h.openSocket(path);
    await h.send(pair.server, { type: "policy.set", mode: "allow_all_until_disconnect" });
    const created = await requestLogin(h, connection);
    expect(created.request).toBeDefined();

    // When: the owner disconnects
    await h.send(pair.server, { type: "disconnect" });

    // Then: the stored session keeps no requests and no allowance under a revision a stale copy cannot beat
    const session = soleSession(h);
    expect(session.state).toBe("revoked");
    expect(session.requests).toEqual([]);
    const policy = session.policy as { revision: number; allowance: unknown };
    expect(policy.allowance).toBeNull();
    expect(policy.revision).toBe(2);

    // And: the last state both copies heard cleared the mode and the lists
    for (const server of [pair.server, second.server]) {
      const state = h.lastState(server);
      expect(state.mode).toBe("ask_every_time");
      expect(state.policy.allowance).toBeNull();
      expect(state.requests).toEqual([]);
    }
  });
});

describe("login requests", () => {
  test("a request on an active session is pending, every open copy sees it, and the record keeps only the allowed fields", async () => {
    // Given: an active page in two browsers
    const h = harness();
    const { path, pair, connection } = await activePage(h);
    const second = await h.openSocket(path);

    // When: Grok Bot asks for a login on one website
    const created = await requestLogin(
      h,
      connection,
      "https://portal.example.com",
      "Signing the quarterly report",
    );

    // Then: the internal reply carries exactly the four view fields of a pending request
    const request = created.request!;
    expect(Object.keys(request).sort()).toEqual(["id", "reason", "state", "website"]);
    expect(request.state).toBe("pending");
    expect(request.website).toBe("https://portal.example.com");
    expect(request.reason).toBe("Signing the quarterly report");
    expect(String(request.id)).toMatch(REQUEST_ID_RE);

    // And: every open copy received it with exactly the allowed fields and the three-minute window
    const expected = { ...request, createdAt: START, expiresAt: START + REQUEST_TTL_MS };
    for (const server of [pair.server, second.server]) {
      const state = h.lastState(server);
      expect(state.requests).toEqual([expected]);
      expect(Object.keys(state.requests[0]!).sort()).toEqual([
        "createdAt",
        "expiresAt",
        "id",
        "reason",
        "state",
        "website",
      ]);
    }

    // And: the stored record holds the same fields and nothing secret-bearing
    const storedRequests = soleSession(h).requests as Array<Record<string, unknown>>;
    expect(storedRequests).toEqual([expected]);
  });

  test("a request can only be created while active, and the refusal names the session's state and nothing else", async () => {
    // Given: pages in every non-active state, each with its own connection handle
    const h = harness();
    const opened = await openedPage(h);
    const unlocked = await openedPage(h);
    await h.send(unlocked.pair.server, { type: "unlocked", account: { label: "Owner example" } });
    const revoked = await openedPage(h);
    await h.send(revoked.pair.server, { type: "disconnect" });

    // When: Grok Bot asks on each of them
    const refusals = [
      await requestLogin(h, opened.connection),
      await requestLogin(h, unlocked.connection),
      await requestLogin(h, revoked.connection),
    ];

    // Then: each refusal is SESSION_NOT_ACTIVE naming that session's state and nothing else
    expect(refusals[0]).toEqual({ error: { code: "SESSION_NOT_ACTIVE", state: "opened" } });
    expect(refusals[1]).toEqual({ error: { code: "SESSION_NOT_ACTIVE", state: "unlocked" } });
    expect(refusals[2]).toEqual({ error: { code: "SESSION_NOT_ACTIVE", state: "revoked" } });
    expect(Object.keys(soleSession(h).requests ?? [])).toHaveLength(0);
  });

  test("the website must be an https origin without userinfo, path, query, or fragment, refused before anything is stored", async () => {
    // Given: an active page
    const h = harness();
    const { connection } = await activePage(h);

    // When: Grok Bot asks with websites that break the rule
    const refused = [
      "http://example.com",
      "https://user@example.com",
      "https://user:pass@example.com",
      "https://example.com/login",
      "https://example.com/?next=/home",
      "https://example.com/#section",
      "https://example.com:99999",
      "ftp://example.com",
      "not a url",
      "",
      42,
      null,
    ];
    for (const website of refused) {
      const outcome = await requestLogin(h, connection, website as string);
      expect(outcome.error?.code).toBe("INVALID_WEBSITE");
    }

    // And: valid origins with an explicit default port are normalized to the origin
    const accepted = await requestLogin(h, connection, "https://example.com:443");
    expect(accepted.request?.website).toBe("https://example.com");

    // Then: only the accepted request was ever stored
    const storedRequests = soleSession(h).requests as Array<Record<string, unknown>>;
    expect(storedRequests).toHaveLength(1);
    for (const record of storedRequests) {
      expect(String(record.website)).toMatch(/^https:\/\/[a-z0-9.-]+$/);
    }
  });

  test("the reason is optional plain text of at most 200 characters with control characters removed", async () => {
    // Given: an active page
    const h = harness();
    const { connection } = await activePage(h);

    // When: requests arrive without a reason, with control characters, and with too much text
    const without = await requestLogin(h, connection, "https://example.com");
    const cleaned = await requestLogin(
      h,
      connection,
      "https://example.com",
      "Fill the form\u0000 for the\u0007 audit",
    );
    const maxLength = await requestLogin(
      h,
      connection,
      "https://example.com",
      "a".repeat(210) + "\u0007".repeat(10),
    );
    const tooLong = await requestLogin(h, connection, "https://example.com", "b".repeat(201));
    const notText = await requestLogin(
      h,
      connection,
      "https://example.com",
      42 as unknown as string,
    );

    // Then: the reason is cleaned, bounded, or the request is refused as invalid
    expect(without.request?.reason).toBe("");
    expect(cleaned.request?.reason).toBe("Fill the form for the audit");
    expect(maxLength.error?.code).toBe("INVALID_REASON");
    expect(tooLong.error?.code).toBe("INVALID_REASON");
    expect(notText.error?.code).toBe("INVALID_REASON");
  });

  test("at most three requests may wait for the owner at once", async () => {
    // Given: an active page with three pending requests
    const h = harness();
    const { pair, connection } = await activePage(h);
    const first = await requestLogin(h, connection, "https://a.example.com");
    const second = await requestLogin(h, connection, "https://b.example.com");
    const third = await requestLogin(h, connection, "https://c.example.com");

    // When: a fourth arrives while all three still wait
    const fourth = await requestLogin(h, connection, "https://d.example.com");

    // Then: it is refused with the fixed limit error
    expect(fourth.error).toEqual({ code: "LOGIN_REQUEST_LIMITED" });
    expect(first.request).toBeDefined();
    expect(second.request).toBeDefined();
    expect(third.request).toBeDefined();

    // And: once the owner decides one, the next request is accepted again
    await h.send(pair.server, {
      type: "request.decide",
      id: String(first.request!.id),
      decision: "approve",
    });
    const fifth = await requestLogin(h, connection, "https://e.example.com");
    expect(fifth.request).toBeDefined();
  });

  test("deciding a pending request frees the slot and the twentieth request of the hour is the last", async () => {
    // Given: an active page that already filled its pending slots and decided them
    const h = harness();
    const { pair, connection } = await activePage(h);
    const ids: string[] = [];
    for (let index = 0; index < MAX_PENDING_LOGIN_REQUESTS; index += 1) {
      const created = await requestLogin(h, connection, `https://site${index}.example.com`);
      ids.push(String(created.request!.id));
    }
    for (const id of ids) {
      await h.send(pair.server, { type: "request.decide", id, decision: "approve" });
    }
    expect(h.lastState(pair.server).requests.every((r) => r.state === "approved")).toBe(true);

    // When: more requests are created and decided up to the hourly count
    for (
      let index = 0;
      index < MAX_LOGIN_REQUESTS_PER_HOUR - MAX_PENDING_LOGIN_REQUESTS;
      index += 1
    ) {
      const created = await requestLogin(h, connection, `https://more${index}.example.com`);
      expect(created.request).toBeDefined();
      await h.send(pair.server, {
        type: "request.decide",
        id: String(created.request!.id),
        decision: "denied",
      });
    }
    const atTheLimit = await requestLogin(h, connection, "https://onemore.example.com");

    // Then: the twenty-first request inside the hour is refused with the same fixed error
    expect(atTheLimit.error).toEqual({ code: "LOGIN_REQUEST_LIMITED" });

    // And: after the earliest requests leave the rolling hour, creating works again
    h.advance(HOUR_MS + 1);
    await h.send(pair.server, { type: "poll" });
    const later = await requestLogin(h, connection, "https://later.example.com");
    expect(later.request).toBeDefined();
  });

  test("a pending request expires after exactly 180 seconds: decidable one millisecond before, never at the boundary", async () => {
    // Given: an active page with one pending request
    const h = harness();
    const { pair, connection } = await activePage(h);
    const created = await requestLogin(h, connection, "https://example.com");
    const id = String(created.request!.id);

    // When: the owner decides one millisecond inside the window, then a fresh request ages past it
    h.advance(REQUEST_TTL_MS - 1);
    // The open page has kept its heartbeat; its latest poll keeps the source lease live.
    await h.send(pair.server, { type: "poll" });
    await h.send(pair.server, { type: "request.decide", id, decision: "approve" });
    expect(h.lastState(pair.server).requests[0]!.state).toBe("approved");

    const second = await requestLogin(h, connection, "https://example.com");
    const secondId = String(second.request!.id);
    h.advance(REQUEST_TTL_MS - 1);
    await h.send(pair.server, { type: "poll" });
    expect(h.lastState(pair.server).requests.find((r) => r.id === secondId)?.state).toBe("pending");
    h.advance(1);
    await h.send(pair.server, { type: "poll" });
    const aged = h.lastState(pair.server).requests.find((r) => r.id === secondId);

    // Then: the request reads expired at exactly its boundary and can no longer be decided
    expect(aged?.state).toBe("expired");
    await h.send(pair.server, { type: "request.decide", id: secondId, decision: "deny" });
    expect(h.lastState(pair.server).requests.find((r) => r.id === secondId)?.state).toBe("expired");

    // And: the result command reports the current state, expired
    const result = await requestResult(h, connection, secondId);
    expect(result.request?.state).toBe("expired");
  });

  test("request.decide works only for a pending unexpired request of this session and both copies hear the outcome", async () => {
    // Given: an active page in two browsers with two pending requests
    const h = harness();
    const { path, pair, connection } = await activePage(h);
    const second = await h.openSocket(path);
    const one = await requestLogin(h, connection, "https://one.example.com");
    const two = await requestLogin(h, connection, "https://two.example.com");

    // When: the owner approves on the first copy and denies on the second, with noise around
    await h.send(pair.server, {
      type: "request.decide",
      id: "r.notarealrequestidatall",
      decision: "approve",
    });
    await h.send(pair.server, {
      type: "request.decide",
      id: String(one.request!.id),
      decision: "maybe",
    });
    await h.send(pair.server, {
      type: "request.decide",
      id: String(one.request!.id),
      decision: "approve",
    });
    await h.send(second.server, {
      type: "request.decide",
      id: String(two.request!.id),
      decision: "denied",
    });
    await h.send(pair.server, {
      type: "request.decide",
      id: String(one.request!.id),
      decision: "denied",
    });

    // Then: each request holds the first real decision, and a second decision changes nothing
    const states = h.lastState(pair.server).requests;
    expect(states.find((r) => r.id === one.request!.id)?.state).toBe("approved");
    expect(states.find((r) => r.id === two.request!.id)?.state).toBe("denied");
    expect(h.lastState(second.server).requests).toEqual(states);
    expect(soleSession(h).requests).toEqual(states);
  });

  test("an active allowance auto-approves the request at once, without becoming pending, and a request never changes the mode", async () => {
    // Given: an active page whose owner granted an until-disconnect allowance
    const h = harness();
    const { pair, connection } = await activePage(h);
    await h.send(pair.server, { type: "policy.set", mode: "allow_all_until_disconnect" });
    const policyBefore = h.lastState(pair.server).policy;

    // When: Grok Bot asks for a login
    const created = await requestLogin(
      h,
      connection,
      "https://example.com",
      "Allowed by the allowance",
    );

    // Then: the request is auto_approved immediately and appears on the page's activity list
    expect(created.request?.state).toBe("auto_approved");
    const state = h.lastState(pair.server);
    expect(state.requests[0]!.state).toBe("auto_approved");
    expect(state.requests[0]!.reason).toBe("Allowed by the allowance");

    // And: the arrival changed no policy: same revision, same allowance, same mode
    expect(state.policy).toEqual(policyBefore);
    expect(state.mode).toBe("allow_all_until_disconnect");
    expect(JSON.stringify(soleSession(h).policy)).toBe(JSON.stringify(policyBefore));

    // And: under a timed allowance whose expiry has just passed, the next request is pending again
    await h.send(pair.server, {
      type: "policy.set",
      mode: "allow_all_timed",
      duration: "10_minutes",
    });
    h.advance(600_000);
    await h.send(pair.server, { type: "poll" });
    const afterExpiry = await requestLogin(h, connection, "https://example.com");
    expect(afterExpiry.request?.state).toBe("pending");
    expect(h.lastState(pair.server).mode).toBe("ask_every_time");
  });

  test("a foreign connection handle and an unknown request return the same fixed error, so nothing can be learned by guessing", async () => {
    // Given: an active page with one recorded request
    const h = harness();
    const { connection } = await activePage(h);
    const created = await requestLogin(h, connection, "https://example.com");

    // When: Grok Bot guesses handles and request ids
    const unknownHandle = await requestLogin(h, "c.nothingnothingnothing0");
    const malformedHandle = await requestLogin(h, "not-a-handle");
    const resultUnknownHandle = await requestResult(
      h,
      "c.nothingnothingnothing0",
      String(created.request!.id),
    );
    const resultUnknownId = await requestResult(h, connection, "r.nothingnothingnothing0");
    const other = await openedPage(h);
    const resultForeignPair = await requestResult(h, other.connection, String(created.request!.id));

    // Then: every refusal is the identical fixed error
    for (const outcome of [
      unknownHandle,
      malformedHandle,
      resultUnknownHandle,
      resultUnknownId,
      resultForeignPair,
    ]) {
      expect(outcome).toEqual({ error: { code: "REQUEST_NOT_FOUND" } });
    }
  });

  test("no request record, state message, or internal reply ever carries more than the allowed fields", async () => {
    // Given: an active page with a pending and a decided request
    const h = harness();
    const { pair, connection } = await activePage(h);
    const one = await requestLogin(h, connection, "https://one.example.com", "First");
    await h.send(pair.server, {
      type: "request.decide",
      id: String(one.request!.id),
      decision: "approve",
    });
    const two = await requestLogin(h, connection, "https://two.example.com");

    // When: every channel that carries requests is inspected
    const channels: string[] = [
      JSON.stringify(h.lastState(pair.server)),
      JSON.stringify(soleSession(h).requests),
      JSON.stringify(await requestLogin(h, connection, "https://three.example.com")),
      JSON.stringify(await requestResult(h, connection, String(two.request!.id))),
    ];

    // Then: no request object carries a field beyond the six allowed, and no channel
    // ever claims a sign-in or a delivered credential
    for (const channel of channels) {
      const parsed = JSON.parse(channel) as unknown;
      const objects: Array<Record<string, unknown>> = [];
      const walk = (value: unknown): void => {
        if (Array.isArray(value)) {
          for (const item of value) walk(item);
          return;
        }
        if (value && typeof value === "object") {
          const record = value as Record<string, unknown>;
          if (typeof record.id === "string" && record.id.startsWith("r.")) objects.push(record);
          for (const entry of Object.values(record)) walk(entry);
        }
      };
      walk(parsed);
      expect(objects.length).toBeGreaterThanOrEqual(1);
      for (const object of objects) {
        expect(
          Object.keys(object).every((key) =>
            ["id", "website", "reason", "state", "createdAt", "expiresAt"].includes(key),
          ),
        ).toBe(true);
      }
      expect(channel).not.toContain("signed in");
      expect(channel).not.toContain("password");
      expect(channel).not.toContain("credential");
    }
  });
});

describe("the request tools through the public MCP endpoint", () => {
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

  test("the public tool catalog lists both request tools with strict schemas", async () => {
    // Given: the unauthenticated tool list of a deployment
    const env = envWithRoom(harness().room);
    // When: the agent discovers how to request a decision and check its result.
    const list = await mcpWorker.fetch(
      new Request("https://mcp.example.com/mcp", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
      }),
      env,
    );
    const tools = (
      (await list.json()) as {
        result: {
          tools: Array<{
            name: string;
            annotations: { readOnlyHint: boolean };
            inputSchema: {
              properties: Record<string, unknown>;
              required: string[];
              additionalProperties: boolean;
            };
          }>;
        };
      }
    ).result.tools;

    // Then: both request tools are public, one write and one read-only
    const names = tools.map((tool) => tool.name);
    expect(names).toContain("bitwarden_request_login");
    expect(names).toContain("bitwarden_request_result");
    const login = tools.find((tool) => tool.name === "bitwarden_request_login")!;
    const result = tools.find((tool) => tool.name === "bitwarden_request_result")!;
    expect(login.annotations.readOnlyHint).toBe(false);
    expect(result.annotations.readOnlyHint).toBe(true);
    // And: neither tool lets the agent submit an approval or a credential.
    expect(login.inputSchema.additionalProperties).toBe(false);
    expect(login.inputSchema.required.toSorted()).toEqual(["connection", "website"]);
    expect(Object.keys(login.inputSchema.properties).sort()).toEqual([
      "connection",
      "reason",
      "website",
    ]);
    expect(result.inputSchema.additionalProperties).toBe(false);
    expect(result.inputSchema.required.toSorted()).toEqual(["connection", "request"]);
    expect(Object.keys(result.inputSchema.properties).sort()).toEqual(["connection", "request"]);
  });

  test("bitwarden_request_login creates the request and bitwarden_request_result reads its state, nothing more", async () => {
    // Given: an active page behind the Worker's MCP endpoint
    const h = harness();
    const { pair, connection } = await activePage(h);
    const env = envWithRoom(h.room);

    // When: Grok Bot asks for a login and then reads the result after deciding
    const created = await structured(
      await callTool(env, "bitwarden_request_login", {
        connection,
        website: "https://portal.example.com",
        reason: "Signing the quarterly report",
      }),
    );
    const request = (created.request as Record<string, unknown>)!;
    expect(Object.keys(request).sort()).toEqual(["id", "reason", "state", "website"]);
    expect(request.state).toBe("pending");

    // And: the page saw it and the owner approves on the page
    expect(h.lastState(pair.server).requests[0]!.state).toBe("pending");
    await h.send(pair.server, {
      type: "request.decide",
      id: String(request.id),
      decision: "approve",
    });

    const result = await structured(
      await callTool(env, "bitwarden_request_result", { connection, request: request.id }),
    );

    // Then: both replies carry exactly the decision record and nothing else
    expect(result).toEqual({ request: { ...request, state: "approved" } });
  });

  test("every refusal keeps one fixed error, and malformed arguments keep the schema refusal", async () => {
    // Given: a room with an opened page and an active page at its pending limit
    const h = harness();
    const opened = await openedPage(h);
    const active = await activePage(h);
    const env = envWithRoom(h.room);
    for (let index = 0; index < MAX_PENDING_LOGIN_REQUESTS; index += 1) {
      await requestLogin(h, active.connection, `https://site${index}.example.com`);
    }

    // When: the tools meet a non-active session, the limits, unknown handles, and a bad website
    const notActive = await structured(
      await callTool(env, "bitwarden_request_login", {
        connection: opened.connection,
        website: "https://example.com",
      }),
    );
    const limited = await structured(
      await callTool(env, "bitwarden_request_login", {
        connection: active.connection,
        website: "https://example.com",
      }),
    );
    const unknownHandle = await structured(
      await callTool(env, "bitwarden_request_login", {
        connection: "c.nothingnothingnothing0",
        website: "https://example.com",
      }),
    );
    const deepPath = await structured(
      await callTool(env, "bitwarden_request_login", {
        connection: active.connection,
        website: "https://example.com/login?next=1",
      }),
    );

    // Then: each refusal is fixed, names the state where the rule says so, and never differs for guessing
    expect(notActive).toMatchObject({
      ok: false,
      error: {
        code: "SESSION_NOT_ACTIVE",
        message: `The access page session is not active; its state is opened.`,
      },
    });
    expect(limited).toMatchObject({ ok: false, error: { code: "LOGIN_REQUEST_LIMITED" } });
    expect(unknownHandle).toMatchObject({
      ok: false,
      error: { code: "REQUEST_NOT_FOUND", message: REQUEST_LOGIN_NOT_FOUND_MESSAGE },
    });
    expect(deepPath).toMatchObject({ ok: false, error: { code: "INVALID_ARGUMENT" } });

    // And: malformed arguments never reach the room
    const malformed = [
      { connection: "not-a-handle", website: "https://example.com" },
      { connection: active.connection },
      { connection: active.connection, website: "http://example.com" },
      { connection: active.connection, website: "https://example.com", reason: "x".repeat(201) },
      { connection: active.connection, website: "https://example.com", mode: "allow_all_timed" },
    ];
    for (const args of malformed) {
      const payload = await structured(await callTool(env, "bitwarden_request_login", args));
      expect(payload).toMatchObject({ ok: false, error: { code: "INVALID_ARGUMENT" } });
    }
    const badResult = await structured(
      await callTool(env, "bitwarden_request_result", {
        connection: active.connection,
        request: "nope",
      }),
    );
    expect(badResult).toMatchObject({ ok: false, error: { code: "INVALID_ARGUMENT" } });
    const unknownResult = await structured(
      await callTool(env, "bitwarden_request_result", {
        connection: "c.nothingnothingnothing0",
        request: "r.nothingnothingnothing0",
      }),
    );
    expect(unknownResult).toMatchObject({
      ok: false,
      error: { code: "REQUEST_NOT_FOUND", message: REQUEST_NOT_FOUND_MESSAGE },
    });
  });

  test("bitwarden_request_login answers its own page-oriented refusal when no page can decide, byte for byte", async () => {
    // Given: a pairing link whose page the owner never opened, and a handle no session holds
    const h = harness();
    const attempt = await createLink(h);
    const env = envWithRoom(h.room);

    // When: Grok Bot asks for a login through the unopened page and through the unknown handle
    const unopened = await structured(
      await callTool(env, "bitwarden_request_login", {
        connection: attempt.connection,
        website: "https://example.com",
      }),
    );
    const unknown = await structured(
      await callTool(env, "bitwarden_request_login", {
        connection: "c.nothingnothingnothing0",
        website: "https://example.com",
      }),
    );

    // Then: both answer one indistinguishable REQUEST_NOT_FOUND carrying the page-oriented message
    expect(unopened).toMatchObject({
      ok: false,
      error: { code: "REQUEST_NOT_FOUND", message: REQUEST_LOGIN_NOT_FOUND_MESSAGE },
    });
    expect(unknown).toMatchObject({
      ok: false,
      error: { code: "REQUEST_NOT_FOUND", message: REQUEST_LOGIN_NOT_FOUND_MESSAGE },
    });

    // And: the two answers are byte for byte the same, so guessing learns nothing
    expect(JSON.stringify(unopened)).toBe(JSON.stringify(unknown));

    // And: bitwarden_request_result keeps its own fixed message for an unknown request id
    const unknownResult = await structured(
      await callTool(env, "bitwarden_request_result", {
        connection: "c.nothingnothingnothing0",
        request: "r.nothingnothingnothing0",
      }),
    );
    expect(unknownResult).toMatchObject({
      ok: false,
      error: { code: "REQUEST_NOT_FOUND", message: REQUEST_NOT_FOUND_MESSAGE },
    });
  });

  test("without a pairing binding both request tools answer PAIRING_UNAVAILABLE", async () => {
    // Given: a deployment whose environment has no PAIRING_SESSIONS binding
    // When: Grok Bot calls each request tool
    const login = await callTool({} as McpPluginEnv, "bitwarden_request_login", {
      connection: "c.nothingnothingnothing0",
      website: "https://example.com",
    });
    const result = await callTool({} as McpPluginEnv, "bitwarden_request_result", {
      connection: "c.nothingnothingnothing0",
      request: "r.nothingnothingnothing0",
    });

    // Then: both answer the fixed unavailable error
    expect(await structured(login)).toMatchObject({ error: { code: "PAIRING_UNAVAILABLE" } });
    expect(await structured(result)).toMatchObject({ error: { code: "PAIRING_UNAVAILABLE" } });
  });

  test("the Worker strips the internal header from the new internal request commands too", async () => {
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

    // When: a client sends the new internal commands itself, with the header set
    const smuggledLogin = await mcpWorker.fetch(
      new Request(`${PAIRING_ORIGIN}/pair/internal/request-login`, {
        method: "POST",
        headers: { [PAIRING_INTERNAL_HEADER]: "1", "content-type": "application/json" },
        body: JSON.stringify({
          connection: "c.nothingnothingnothing0",
          website: "https://example.com",
        }),
      }),
      env,
    );
    const smuggledResult = await mcpWorker.fetch(
      new Request(`${PAIRING_ORIGIN}/pair/internal/request-result`, {
        method: "POST",
        headers: { [PAIRING_INTERNAL_HEADER]: "1", "content-type": "application/json" },
        body: JSON.stringify({
          connection: "c.nothingnothingnothing0",
          requestId: "r.nothingnothingnothing0",
        }),
      }),
      env,
    );

    // Then: the header never reached the room, so both were unknown routes
    expect(seen).toEqual(["", ""]);
    expect(smuggledLogin.status).toBe(404);
    expect(smuggledResult.status).toBe(404);
  });
});
