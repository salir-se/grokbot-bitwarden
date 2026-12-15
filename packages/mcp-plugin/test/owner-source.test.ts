import { describe, expect, test } from "bun:test";
import { resolve } from "node:path";

import { parseHostedOwnerCommand } from "@salir/gbb-common/browser";

import type { HeartbeatWorkerPort } from "../pairing-app/heartbeat.ts";
import {
  createOwnerSource,
  OWNER_SOURCE_POLL_MS,
  OWNER_SOURCE_RETRY_MS,
  type OwnerSourceHooks,
  type OwnerSourceSnapshot,
} from "../pairing-app/owner-source.ts";

/**
 * The headless owner source: the access page's protocol client without any page. It connects,
 * polls as the source heartbeat, validates the room's state messages and sends the owner's
 * commands. The page renders from it today; a local CLI will drive the same session later.
 */

const REQUEST = "r.AAAAAAAAAAAAAAAAAAAAAA";
const OTHER_REQUEST = "r.BBBBBBBBBBBBBBBBBBBBBB";

class FakeSocket {
  readyState = 0;
  onopen: (() => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  readonly sent: Array<Record<string, unknown>> = [];

  send(data: string) {
    this.sent.push(JSON.parse(data));
  }

  open() {
    this.readyState = 1;
    this.onopen?.();
  }

  close() {
    if (this.readyState === 3) return;
    this.readyState = 3;
    this.onclose?.();
  }

  state(state: string, extra: Record<string, unknown> = {}) {
    this.onmessage?.({ data: JSON.stringify(stateMessage(state, extra)) });
  }

  types() {
    return this.sent.map(({ type }) => type);
  }
}

class FakeWorker implements HeartbeatWorkerPort {
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onerror: (() => void) | null = null;
  readonly posted: unknown[] = [];
  terminated = false;

  postMessage(value: unknown) {
    this.posted.push(value);
  }

  terminate() {
    this.terminated = true;
  }

  tick() {
    this.onmessage?.({ data: { type: "tick" } });
  }
}

function stateMessage(state: string, extra: Record<string, unknown> = {}) {
  return {
    type: "state",
    accountRevision: 0,
    openPages: 1,
    handoffSvgPath: "",
    handoffExpiresInMs: 0,
    state,
    account: null,
    challenge: null,
    boundAt: null,
    policy: null,
    mode: "ask_every_time",
    requests: [],
    ...extra,
  };
}

function harness(
  options: {
    cli?: boolean;
    workers?: FakeWorker[];
    storedPolicy?: unknown;
    hooks?: OwnerSourceHooks;
  } = {},
) {
  const sockets: FakeSocket[] = [];
  const timers = new Map<number, { callback: () => void; at: number }>();
  let now = 0;
  let nextTimer = 0;
  const stored: unknown[] = [];
  const rendered: OwnerSourceSnapshot[] = [];
  const ended: OwnerSourceSnapshot[] = [];
  const resets: boolean[] = [];
  const session = createOwnerSource(
    {
      ...(options.cli ? { sourceKind: "cli" as const } : {}),
      openSocket: () => {
        const socket = new FakeSocket();
        sockets.push(socket);
        return socket;
      },
      now: () => now,
      setTimeout: (callback, ms) => {
        timers.set(++nextTimer, { callback, at: now + ms });
        return nextTimer;
      },
      clearTimeout: (handle) => {
        timers.delete(handle);
      },
      heartbeatWorker: () => {
        if (!options.workers) return null;
        const worker = new FakeWorker();
        options.workers.push(worker);
        return worker;
      },
      loadPolicy: () => Promise.resolve(options.storedPolicy ?? null),
      storePolicy: (policy) => {
        stored.push(policy);
      },
    },
    {
      render: (message) => rendered.push(message),
      ended: (message) => ended.push(message),
      accountReset: (hadSnapshot) => resets.push(hadSnapshot),
      ...options.hooks,
    },
  );
  return {
    session,
    sockets,
    timers,
    stored,
    rendered,
    ended,
    resets,
    socket: () => sockets.at(-1)!,
    advance(ms: number) {
      const end = now + ms;
      for (;;) {
        const due = [...timers.entries()]
          .filter(([, timer]) => timer.at <= end)
          .sort((a, b) => a[1].at - b[1].at)[0];
        if (!due) break;
        timers.delete(due[0]);
        now = due[1].at;
        due[1].callback();
      }
      now = end;
    },
  };
}

describe("connecting and the heartbeat", () => {
  test("an opened socket sends the first poll at once and then one per heartbeat tick", () => {
    // Given: an owner source that has started connecting
    const h = harness();
    h.session.connect();

    // When: the socket opens and two heartbeat intervals pass
    h.socket().open();
    const afterOpen = h.socket().types();
    h.advance(OWNER_SOURCE_POLL_MS * 2);

    // Then: one poll went out on open, then one more per 1500 ms tick
    expect(OWNER_SOURCE_POLL_MS).toBe(1500);
    expect(afterOpen).toEqual(["poll"]);
    expect(h.socket().types()).toEqual(["poll", "poll", "poll"]);

    // And: every command carries the account revision the source knows
    expect(h.socket().sent.every(({ accountRevision }) => accountRevision === 0)).toBe(true);
  });

  test("the access page runs its source at the default cadence", async () => {
    // Given: the timing constants the access page passes to its owner source
    const page = await Bun.file(resolve(import.meta.dir, "../pairing-app/socket.ts")).text();

    // When: they are read from the page source
    const constant = (name: string) =>
      Number(new RegExp(`const ${name} = (\\d+);`).exec(page)?.[1]);

    // Then: they equal the source's defaults, so page and a future CLI share one cadence
    expect(constant("POLL_MS")).toBe(OWNER_SOURCE_POLL_MS);
    expect(constant("RETRY_MS")).toBe(OWNER_SOURCE_RETRY_MS);
  });

  test("a host may choose its own heartbeat and reconnect timing", () => {
    // Given: a source configured for a 500 ms heartbeat and a 700 ms reconnect
    const sockets: FakeSocket[] = [];
    const timers: Array<{ callback: () => void; ms: number }> = [];
    const session = createOwnerSource({
      openSocket: () => {
        const socket = new FakeSocket();
        sockets.push(socket);
        return socket;
      },
      now: () => 0,
      setTimeout: (callback, ms) => timers.push({ callback, ms }),
      clearTimeout: () => {},
      loadPolicy: () => Promise.resolve(null),
      storePolicy: () => {},
      pollMs: 500,
      retryMs: 700,
    });

    // When: the socket opens and then closes
    session.connect();
    sockets[0]!.open();
    sockets[0]!.close();

    // Then: the heartbeat timer and the retry used the chosen delays
    expect(timers.map(({ ms }) => ms)).toEqual([500, 700]);
  });

  test("the heartbeat ticks from a dedicated worker when one can start", () => {
    // Given: a host that can start the heartbeat worker
    const workers: FakeWorker[] = [];
    const h = harness({ workers });
    h.session.connect();

    // When: the socket opens and the worker ticks
    h.socket().open();
    workers[0]!.tick();

    // Then: the worker was asked for 1500 ms ticks and each tick sent a poll
    expect(workers[0]!.posted).toEqual([{ type: "start", intervalMs: 1500 }]);
    expect(h.socket().types()).toEqual(["poll", "poll"]);
  });

  test("a stored policy is offered to the room on connect so an allowance survives a reload", async () => {
    // Given: a policy kept by a previous run
    const h = harness({ storedPolicy: { mode: "allow_all_until_disconnect" } });
    h.session.connect();

    // When: the socket opens and the stored policy has been read
    h.socket().open();
    await Promise.resolve();
    await Promise.resolve();

    // Then: the policy is synced after the first poll
    expect(h.socket().sent).toEqual([
      { type: "poll", accountRevision: 0 },
      { type: "policy.sync", policy: { mode: "allow_all_until_disconnect" }, accountRevision: 0 },
    ]);
  });

  test("a closed socket reconnects after the retry delay and tells every listener", () => {
    // Given: a connected source with connection, transport and state listeners
    const transport: boolean[] = [];
    const closed: string[] = [];
    const h = harness({
      hooks: {
        transport: (online) => transport.push(online),
        closed: (state) => closed.push(state),
      },
    });
    const connection: boolean[] = [];
    const states: string[] = [];
    h.session.onConnection((online) => connection.push(online));
    h.session.onState((state) => states.push(state));
    h.session.connect();
    h.socket().open();
    h.socket().state("opened");

    // When: the socket closes and the retry delay passes
    h.socket().close();
    const beforeRetry = h.sockets.length;
    h.advance(OWNER_SOURCE_RETRY_MS);

    // Then: a second socket was opened only after 1500 ms
    expect(OWNER_SOURCE_RETRY_MS).toBe(1500);
    expect(beforeRetry).toBe(1);
    expect(h.sockets.length).toBe(2);

    // And: listeners saw the loss, and the state listeners heard the last state again
    expect(connection).toEqual([false, true, false]);
    expect(transport).toEqual([true, false]);
    expect(states).toEqual(["opened", "opened"]);
    expect(closed).toEqual(["opened"]);

    // And: the old socket's heartbeat no longer polls
    h.advance(OWNER_SOURCE_POLL_MS * 2);
    expect(h.sockets[0]!.types()).toEqual(["poll"]);
  });

  test("a socket error closes the socket so the normal reconnect applies", () => {
    // Given: a connecting source
    const h = harness();
    h.session.connect();

    // When: the socket reports an error
    h.socket().onerror?.();

    // Then: it is closed and a retry is scheduled
    expect(h.socket().readyState).toBe(3);
    h.advance(OWNER_SOURCE_RETRY_MS);
    expect(h.sockets.length).toBe(2);
  });

  test("waking polls an open socket and reconnects a closed one at once", () => {
    // Given: an open source
    const h = harness();
    h.session.connect();
    h.socket().open();

    // When: it is woken while open
    h.session.wake();

    // Then: it polls
    expect(h.socket().types()).toEqual(["poll", "poll"]);

    // When: the socket closes and the source is woken before the retry delay
    h.socket().close();
    h.session.wake();

    // Then: a new socket opens immediately and the pending retry is cancelled
    expect(h.sockets.length).toBe(2);
    h.advance(OWNER_SOURCE_RETRY_MS);
    expect(h.sockets.length).toBe(2);
  });
});

describe("validating the room's state", () => {
  test("a valid state is recorded, persisted and rendered", () => {
    // Given: a connected source with a state listener
    const h = harness();
    const states: string[] = [];
    h.session.onState((state) => states.push(state));
    h.session.connect();
    h.socket().open();

    // When: the room reports a state with a policy and announced hosted requests
    h.socket().state("opened", { policy: { mode: "ask_every_time" }, hostedRequestIds: [REQUEST] });

    // Then: listeners, the policy store and the renderer all saw it
    expect(states).toEqual(["opened"]);
    expect(h.stored).toEqual([{ mode: "ask_every_time" }]);
    expect(h.rendered.map(({ state }) => state)).toEqual(["opened"]);
    expect(h.session.snapshot()?.state).toBe("opened");
    expect([...h.session.hostedRequestIds()]).toEqual([REQUEST]);
  });

  test.each([
    ["not an array", "r.x"],
    ["a malformed id", ["r.short"]],
    ["a duplicate id", [REQUEST, REQUEST]],
    ["more than one hundred ids", Array.from({ length: 101 }, () => REQUEST)],
  ])("a state whose hosted request ids are %s is ignored", (_label, ids) => {
    // Given: a connected source
    const h = harness();
    h.session.connect();
    h.socket().open();

    // When: the room reports invalid hosted request ids
    h.socket().state("opened", { hostedRequestIds: ids });

    // Then: nothing is recorded or rendered
    expect(h.rendered).toEqual([]);
    expect(h.session.snapshot()).toBeNull();
  });

  test("a state from an older account revision, or that is not JSON, is ignored", () => {
    // Given: a source that already follows account revision 2
    const h = harness();
    h.session.connect();
    h.socket().open();
    h.socket().state("opened", { accountRevision: 2 });

    // When: an older revision, a malformed message and a non-state message arrive
    h.socket().state("unlocked", { accountRevision: 1 });
    h.socket().onmessage?.({ data: "{not json" });
    h.socket().onmessage?.({ data: JSON.stringify({ type: "other" }) });

    // Then: only the first state was rendered
    expect(h.rendered.map(({ state }) => state)).toEqual(["opened"]);
    expect(h.session.accountRevision()).toBe(2);
  });

  test("a higher account revision resets the account before anyone renders it", () => {
    // Given: a locally unlocked source that has rendered a state
    const h = harness();
    const resetListener: number[] = [];
    h.session.onAccountReset(() => resetListener.push(h.session.accountRevision()));
    h.session.connect();
    h.socket().open();
    h.socket().state("opened", { hostedRequestIds: [REQUEST] });
    h.session.markUnlocked("owner@example.test");

    // When: the room reports the next account revision
    h.socket().state("opened", { accountRevision: 1 });

    // Then: the page hook learned a snapshot existed, and listeners saw the new revision
    expect(h.resets).toEqual([true]);
    expect(resetListener).toEqual([1]);
    expect(h.session.isLocallyUnlocked()).toBe(false);
    expect(h.session.hostedRequestIds().size).toBe(0);

    // And: later commands carry the new revision
    h.session.poll();
    expect(h.socket().sent.at(-1)).toEqual({ type: "poll", accountRevision: 1 });
  });

  test("the first state of a later revision resets without a previous snapshot", () => {
    // Given: a source that has not rendered anything yet
    const h = harness();
    h.session.connect();
    h.socket().open();

    // When: the first state already carries revision 3
    h.socket().state("opened", { accountRevision: 3 });

    // Then: the reset hook is told there was no snapshot to clear
    expect(h.resets).toEqual([false]);
  });

  test("a revoked state finishes the source and stops reconnecting", () => {
    // Given: a connected source
    const h = harness();
    const connection: boolean[] = [];
    h.session.onConnection((online) => connection.push(online));
    h.session.connect();
    h.socket().open();

    // When: the room reports revoked
    h.socket().state("revoked");

    // Then: the source ended with that state and closed its socket for good
    expect(h.ended.map(({ state }) => state)).toEqual(["revoked"]);
    expect(h.rendered.map(({ state }) => state)).toEqual(["revoked"]);
    expect(h.session.isStopped()).toBe(true);
    expect(h.socket().readyState).toBe(3);
    expect(connection).toEqual([false, true, false]);
    h.advance(OWNER_SOURCE_RETRY_MS * 3);
    expect(h.sockets.length).toBe(1);
  });
});

describe("the pairing deadline", () => {
  test("a pairing window that runs out finishes the source as expired on the next send", () => {
    // Given: an opened source whose pairing window has one second left
    const h = harness();
    h.session.connect();
    h.socket().open();
    h.socket().state("opened", { pairingExpiresInMs: 1000 });
    expect(h.session.pairingDeadline()).toBe(1000);
    expect(h.session.canConnect()).toBe(true);

    // When: the window passes and the heartbeat tries to poll
    h.advance(OWNER_SOURCE_POLL_MS);

    // Then: the poll is refused and the source ends as an expired pairing
    expect(h.socket().types()).toEqual(["poll"]);
    expect(h.ended).toHaveLength(1);
    expect(h.ended[0]).toMatchObject({
      state: "revoked",
      terminalReason: "pairing_expired",
      account: null,
      policy: null,
      requests: [],
    });
    expect(h.session.isStopped()).toBe(true);
    expect(h.session.canConnect()).toBe(false);
  });

  test("a later report can only shorten the pairing deadline, never extend it", () => {
    // Given: an opened source with ten seconds left
    const h = harness();
    h.session.connect();
    h.socket().open();
    h.socket().state("opened", { pairingExpiresInMs: 10_000 });

    // When: the room later reports a longer and then an unbounded window
    h.socket().state("opened", { pairingExpiresInMs: 60_000 });
    h.socket().state("opened", { pairingExpiresInMs: 9_000_000 });

    // Then: the first deadline stands
    expect(h.session.pairingDeadline()).toBe(10_000);

    // When: the binding becomes active
    h.socket().state("active");

    // Then: there is no pairing deadline any more
    expect(h.session.pairingDeadline()).toBeNull();
  });

  test("a report of no time left finishes the source at once", () => {
    // Given: a connected source
    const h = harness();
    h.session.connect();
    h.socket().open();

    // When: the room reports an already expired pairing window
    h.socket().state("opened", { pairingExpiresInMs: 0 });

    // Then: the source ends as an expired pairing without rendering the opened state
    expect(h.ended.map(({ terminalReason }) => terminalReason)).toEqual(["pairing_expired"]);
    expect(h.rendered.map(({ state }) => state)).toEqual(["revoked"]);
  });

  test("a pairing window too large to represent counts as already over", () => {
    // Given: a connected source
    const h = harness();
    h.session.connect();
    h.socket().open();

    // When: the room's number overflows to infinity when parsed
    h.socket().onmessage?.({
      data: JSON.stringify(stateMessage("opened")).replace(
        '"type":"state"',
        '"type":"state","pairingExpiresInMs":1e999',
      ),
    });

    // Then: the source fails closed and ends as an expired pairing
    expect(h.ended.map(({ terminalReason }) => terminalReason)).toEqual(["pairing_expired"]);
  });

  test("an expiry check after the deadline ends the source without sending anything", () => {
    // Given: an opened source with two seconds of pairing left
    const h = harness();
    h.session.connect();
    h.socket().open();
    h.socket().state("opened", { pairingExpiresInMs: 2000 });

    // When: the page clock checks before and after the deadline
    const early = h.session.expireIfDue(1999);
    const due = h.session.expireIfDue(2000);

    // Then: only the second check ended the source, and no command was sent for it
    expect([early, due]).toEqual([false, true]);
    expect(h.ended).toHaveLength(1);
    expect(h.socket().types()).toEqual(["poll"]);
  });

  test("an expiry check before any snapshot reports the deadline but has nothing to end", () => {
    // Given: a fresh source
    const h = harness();

    // When: the expiry is checked
    const due = h.session.expireIfDue();

    // Then: nothing is due and nothing ended
    expect(due).toBe(false);
    expect(h.ended).toEqual([]);
  });
});

describe("unlock, binding and account reset", () => {
  test("an unlock reported while offline is sent once the room's state arrives", () => {
    // Given: a source whose socket is not open yet
    const h = harness();
    h.session.connect();

    // When: the owner unlocks, then the socket opens and the room reports two states
    h.session.markUnlocked("owner@example.test");
    h.socket().open();
    h.socket().state("opened");
    h.socket().state("opened");

    // Then: the unlock was sent exactly once, after the first poll
    expect(h.socket().sent.filter(({ type }) => type === "unlocked")).toEqual([
      { type: "unlocked", account: { label: "owner@example.test" }, accountRevision: 0 },
    ]);
    expect(h.session.isLocallyUnlocked()).toBe(true);
  });

  test("an unlocked room state asks to bind once after it was rendered", () => {
    // Given: a connected source that reported an unlock
    const order: string[] = [];
    const h = harness({ hooks: { render: (message) => order.push(`render:${message.state}`) } });
    h.session.connect();
    h.socket().open();
    h.session.markUnlocked("owner@example.test");

    // When: the room reports unlocked twice
    h.socket().state("unlocked");
    order.push(`sent:${h.socket().types().join(",")}`);
    h.socket().state("unlocked");

    // Then: bind went out once, after the render
    expect(order).toEqual(["render:unlocked", "sent:poll,unlocked,bind", "render:unlocked"]);
    expect(h.socket().types()).toEqual(["poll", "unlocked", "bind"]);
  });

  test("locking clears the unlock and tells the room", () => {
    // Given: a connected, locally unlocked source
    const h = harness();
    h.session.connect();
    h.socket().open();
    h.session.markUnlocked("owner@example.test");

    // When: the owner locks
    const sent = h.session.lock();

    // Then: the room is told and no bind follows a later unlocked state
    expect(sent).toBe(true);
    h.socket().state("unlocked");
    expect(h.socket().types()).toEqual(["poll", "unlocked", "lock"]);
    expect(h.session.isLocallyUnlocked()).toBe(false);
  });

  test("a pending account reset re-sends disconnect instead of rendering stale state", () => {
    // Given: a connected, unlocked source with a hosted listener
    const h = harness();
    const frames: unknown[] = [];
    h.session.onHostedFrame((frame) => frames.push(frame));
    h.session.connect();
    h.socket().open();
    h.session.markUnlocked("owner@example.test");

    // When: the owner disconnects the account and the room still reports the old revision
    h.session.disconnectAccount();
    h.socket().state("opened");

    // Then: disconnect went out again, nothing was rendered, and hosted commands are held back
    expect(h.socket().types()).toEqual([
      "poll",
      "unlocked",
      "account.disconnect",
      "account.disconnect",
    ]);
    expect(h.rendered).toEqual([]);
    expect(h.session.isResetPending()).toBe(true);
    expect(h.session.isLocallyUnlocked()).toBe(false);
    expect(h.session.sendHosted({ kind: "context" })).toBe(false);
    expect(h.session.canConnect()).toBe(false);

    // When: the room confirms with the next revision
    h.socket().state("opened", { accountRevision: 1 });

    // Then: the reset is over and the state renders again
    expect(h.session.isResetPending()).toBe(false);
    expect(h.rendered.map(({ state }) => state)).toEqual(["opened"]);
    expect(h.session.sendHosted({ kind: "context" })).toBe(true);
    expect(h.socket().sent.at(-1)).toEqual({
      kind: "context",
      channel: "gbb-hosted-v1",
      accountRevision: 1,
    });
  });
});

describe("commands", () => {
  test.each([0, 2])(
    "the access page can open a hosted source at webpage generation %i",
    (generation) => {
      // Given: the owner's active webpage received the current source generation from the room.
      const h = harness();
      h.session.connect();
      h.socket().open();
      h.socket().state("active", {
        sourceMode: "webpage",
        sourceGeneration: generation,
        accountRevision: 1,
      });
      const source = { generation: crypto.randomUUID(), signing_key: btoa("x".repeat(32)) };

      // When: the webpage announces its signing identity and then sends a heartbeat.
      expect(h.session.sendHosted({ kind: "source.open", source })).toBe(true);
      h.advance(OWNER_SOURCE_POLL_MS);

      // Then: the strict hosted protocol accepts the identity under its own generation.
      expect(parseHostedOwnerCommand(h.socket().sent.at(-2))).toEqual({
        channel: "gbb-hosted-v1",
        kind: "source.open",
        accountRevision: 1,
        source,
      });

      // And: ordinary room commands keep the current source generation.
      expect(h.socket().sent.at(-1)).toEqual({
        type: "poll",
        accountRevision: 1,
        sourceGeneration: generation,
      });
    },
  );

  test("every command is refused while the socket is not open", () => {
    // Given: a bound source with one waiting request whose socket has just closed
    const h = harness();
    h.session.connect();
    h.socket().open();
    h.socket().state("active", {
      boundAt: "2026-12-07T00:00:00.000Z",
      requests: [
        {
          id: REQUEST,
          website: "https://example.test",
          reason: "",
          state: "pending",
          createdAt: Date.now(),
          expiresAt: Date.now() + 60_000,
        },
      ],
    });
    h.session.markUnlocked("owner@example.test");
    const sentBefore = h.socket().sent.length;
    h.socket().close();

    // When: each command is tried, the account disconnect last because it holds hosted commands back
    const results = [
      h.session.poll(),
      h.session.bind(),
      h.session.setPolicy({ mode: "allow_all_until_disconnect" }),
      h.session.stopPolicy(),
      h.session.decide(REQUEST, "denied"),
      h.session.decide(REQUEST, "approve"),
      h.session.sendHosted({ kind: "context" }),
      h.session.send({ type: "poll" }),
      h.session.lock(),
      h.session.disconnectAccount(),
    ];

    // Then: every one is refused and nothing more was sent
    expect(results).toEqual(Array.from({ length: results.length }, () => false));
    expect(h.socket().sent).toHaveLength(sentBefore);
  });

  test("the approval policy commands carry exactly the owner's choice", () => {
    // Given: a connected source
    const h = harness();
    h.session.connect();
    h.socket().open();

    // When: the owner sets a timed allowance, an until-disconnect allowance and stops
    h.session.setPolicy({ mode: "allow_all_timed", duration: "1_hour" });
    h.session.setPolicy({ mode: "allow_all_until_disconnect" });
    h.session.stopPolicy();

    // Then: the room receives the three commands in order
    expect(h.socket().sent.slice(1)).toEqual([
      { type: "policy.set", mode: "allow_all_timed", duration: "1_hour", accountRevision: 0 },
      { type: "policy.set", mode: "allow_all_until_disconnect", accountRevision: 0 },
      { type: "policy.stop", accountRevision: 0 },
    ]);
  });

  test("a decision is sent only for a request that is still waiting on a bound source", () => {
    // Given: a bound source with one pending request
    const h = harness();
    h.session.connect();
    h.socket().open();
    const pending = {
      id: REQUEST,
      website: "https://example.test",
      reason: "",
      state: "pending",
      createdAt: Date.now(),
      expiresAt: Date.now() + 60_000,
    };
    h.socket().state("active", { boundAt: "2026-12-07T00:00:00.000Z", requests: [pending] });

    // When: the owner approves while locked, denies an unknown request, then denies the pending one
    const approveLocked = h.session.decide(REQUEST, "approve");
    const denyUnknown = h.session.decide(OTHER_REQUEST, "denied");
    const deny = h.session.decide(REQUEST, "denied");

    // Then: only the deny of the waiting request went out
    expect([approveLocked, denyUnknown, deny]).toEqual([false, false, true]);
    const decisions = () => h.socket().sent.filter(({ type }) => type === "request.decide");
    expect(decisions()).toEqual([
      {
        type: "request.decide",
        id: REQUEST,
        decision: "denied",
        accountRevision: 0,
      },
    ]);

    // When: the room closes the denied request and the owner unlocks for a different request
    h.socket().state("active", {
      boundAt: "2026-12-07T00:00:00.000Z",
      requests: [
        { ...pending, state: "denied" },
        { ...pending, id: OTHER_REQUEST },
      ],
    });
    h.session.markUnlocked("owner@example.test");

    // Then: trying the old approval sends nothing and only the new request can be approved
    expect(h.session.decide(REQUEST, "approve")).toBe(false);
    expect(decisions()).toHaveLength(1);
    expect(h.session.decide(OTHER_REQUEST, "approve")).toBe(true);
    expect(decisions()).toHaveLength(2);
    expect(decisions()[1]).toEqual({
      type: "request.decide",
      id: OTHER_REQUEST,
      decision: "approve",
      accountRevision: 0,
    });
  });

  test("hosted frames of the current revision reach listeners; others never do", () => {
    // Given: a connected source with a hosted listener and a hosted hook
    const hooked: unknown[] = [];
    const h = harness({ hooks: { hosted: (frame) => hooked.push(frame) } });
    const frames: unknown[] = [];
    h.session.onHostedFrame((frame) => frames.push(frame));
    h.session.connect();
    h.socket().open();

    // When: an invalid frame, a frame of another revision and a valid frame arrive
    const context = {
      channel: "gbb-hosted-v1",
      kind: "context",
      connection: "c.abcdefghijklmnopqrstuv",
      accountRevision: 0,
      receiver: null,
      source: null,
      requests: [],
    };
    h.socket().onmessage?.({
      data: JSON.stringify({ channel: "gbb-hosted-v1", kind: "nonsense" }),
    });
    h.socket().onmessage?.({ data: JSON.stringify({ ...context, accountRevision: 1 }) });
    h.socket().onmessage?.({ data: JSON.stringify(context) });

    // Then: only the valid frame of the current revision reached the hook, then the listener
    expect(hooked).toEqual([context]);
    expect(frames).toEqual([context]);
  });
});

describe("stopping", () => {
  test("stop ends the heartbeat, cancels a pending retry and never reconnects", () => {
    // Given: a source with a worker heartbeat whose socket has just closed
    const workers: FakeWorker[] = [];
    const stopping: number[] = [];
    const h = harness({ workers, hooks: { stopping: () => stopping.push(1) } });
    h.session.connect();
    h.socket().open();
    h.socket().close();
    h.advance(OWNER_SOURCE_RETRY_MS);
    h.socket().open();

    // When: the source is stopped
    h.session.stop();

    // Then: the worker is gone, the socket is closed and no timers remain
    expect(workers.every((worker) => worker.terminated)).toBe(true);
    expect(h.socket().readyState).toBe(3);
    expect(h.timers.size).toBe(0);
    expect(stopping).toEqual([1]);
    expect(h.session.isStopped()).toBe(true);
    expect(h.session.poll()).toBe(false);

    // And: neither waking nor time brings it back
    h.session.wake();
    h.advance(OWNER_SOURCE_RETRY_MS * 4);
    expect(h.sockets.length).toBe(2);
  });

  test("stop cancels a retry that is still waiting", () => {
    // Given: a source waiting to reconnect
    const h = harness();
    h.session.connect();
    h.socket().close();

    // When: it is stopped before the retry fires
    h.session.stop();
    h.advance(OWNER_SOURCE_RETRY_MS * 2);

    // Then: no second socket is opened
    expect(h.sockets.length).toBe(1);
  });

  test("a connection listener added later learns the current connection at once", () => {
    // Given: an open source
    const h = harness();
    h.session.connect();
    h.socket().open();

    // When: a listener subscribes, then the source stops and another subscribes
    const first: boolean[] = [];
    h.session.onConnection((online) => first.push(online));
    h.session.stop();
    const second: boolean[] = [];
    h.session.onConnection((online) => second.push(online));

    // Then: each heard the state at the time of subscribing
    expect(first).toEqual([true, false]);
    expect(second).toEqual([false]);
  });
});

describe("no page dependency", () => {
  test("a CLI owner can connect, read a room update and stop without a browser", () => {
    // Given: a local CLI session without a page or browser storage
    const globals = globalThis as Record<string, unknown>;
    for (const name of ["document", "window", "localStorage", "sessionStorage", "indexedDB"])
      expect(globals[name]).toBeUndefined();
    const h = harness({ cli: true });

    // When: the room reports a connected CLI and the owner then stops the session
    h.session.connect();
    h.socket().open();
    h.socket().state("active", { sourceMode: "cli", sourceGeneration: 1 });
    h.session.stop();

    // Then: the CLI observed the update and left no heartbeat or connection running
    expect(h.rendered.map(({ state }) => state)).toEqual(["active"]);
    expect(h.socket().readyState).toBe(3);
    expect(h.timers.size).toBe(0);
  });

  test("the bundled module and everything it imports name no page or storage API", async () => {
    // Given: the owner-source module bundled with its whole import graph, shared modules included
    const built = await Bun.build({
      entrypoints: [resolve(import.meta.dir, "../pairing-app/owner-source.ts")],
      target: "browser",
      minify: false,
    });
    expect(built.success).toBe(true);

    // When: the bundled text is scanned
    const code = await built.outputs[0]!.text();

    // Then: it never reaches the DOM, the window, storage, the navigator or a socket constructor
    expect(code).not.toMatch(
      /\b(document|window|navigator|localStorage|sessionStorage|indexedDB|new WebSocket)\b/,
    );
  });
});

test("the CLI shares the 1500 ms heartbeat, fences generations and cannot open hosted delivery", () => {
  // Given: a CLI source uses the same protocol client as the page.
  let resets = 0;
  const h = harness({ cli: true, hooks: { sourceReset: () => resets++ } });
  h.session.connect();
  h.socket().open();
  h.socket().state("suspended", {
    sourceMode: "cli",
    sourceGeneration: 1,
    cliUnlockRequired: true,
  });
  h.session.markUnlocked("Owner");
  h.socket().state("active", { sourceMode: "cli", sourceGeneration: 1, cliUnlockRequired: false });
  // When: normal ticks occur and the server later invalidates the unlock generation.
  const polls = h
    .socket()
    .types()
    .filter((type) => type === "poll").length;
  h.advance(1500);
  expect(
    h
      .socket()
      .types()
      .filter((type) => type === "poll").length,
  ).toBe(polls + 1);
  h.socket().state("suspended", {
    sourceMode: "cli",
    sourceGeneration: 2,
    cliUnlockRequired: true,
  });
  // Then: local unlock is withdrawn, no binding ceremony or hosted release command is sent.
  expect(h.session.isLocallyUnlocked()).toBe(false);
  expect(resets).toBe(2);
  expect(h.session.sendHosted({ kind: "source.open" })).toBe(false);
  expect(h.socket().types().includes("bind")).toBe(false);
});

test("a CLI with no heartbeat acknowledgements reconnects without waiting for a close event", () => {
  // Given: the owner's socket stays apparently open after network traffic stops returning.
  const h = harness({ cli: true });
  h.session.connect();
  h.socket().open();
  h.socket().state("active", { sourceMode: "cli", sourceGeneration: 1, cliUnlockRequired: false });
  // When: more than the source lease passes without a server acknowledgement.
  h.advance(7500);
  // Then: a fresh connection attempt starts inside the bounded reconnect window.
  expect(h.sockets.length).toBe(2);
});
