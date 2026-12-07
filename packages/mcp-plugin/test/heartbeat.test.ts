import { describe, expect, test } from "bun:test";

import {
  HEARTBEAT_WORKER_PATH,
  type HeartbeatWorkerPort,
  runHeartbeatWorker,
  startHeartbeat,
} from "../pairing-app/heartbeat.ts";

/**
 * The page heartbeat clock: a dedicated worker ticks every 1500 ms so a hidden tab's throttled
 * timers cannot suspend the source lease, and the page falls back to its own timer when no
 * worker can start. The worker only ticks; it never sees the socket, a key or a secret.
 */

function fakeTimers() {
  let now = 0;
  let next = 0;
  const timers = new Map<number, { callback: () => void; at: number; every?: number }>();
  return {
    setTimeout: (callback: () => void, ms: number) => {
      timers.set(++next, { callback, at: now + ms });
      return next;
    },
    clearTimeout: (id: number) => {
      timers.delete(id);
    },
    setInterval: (callback: () => void, ms: number) => {
      timers.set(++next, { callback, at: now + ms, every: ms });
      return next;
    },
    clearInterval: (id: number) => {
      timers.delete(id);
    },
    advance(ms: number) {
      const end = now + ms;
      for (;;) {
        const due = [...timers.entries()]
          .filter(([, timer]) => timer.at <= end)
          .sort((a, b) => a[1].at - b[1].at)[0];
        if (!due) break;
        const [id, timer] = due;
        now = timer.at;
        if (timer.every) timer.at += timer.every;
        else timers.delete(id);
        timer.callback();
      }
      now = end;
    },
    pending: () => timers.size,
  };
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

describe("the heartbeat worker", () => {
  test("ticks every requested interval after start and stops on request", () => {
    // Given: a worker scope with controllable timers
    const clock = fakeTimers();
    const ticks: unknown[] = [];
    let handler: ((event: { data: unknown }) => void) | null = null;
    runHeartbeatWorker({
      setInterval: clock.setInterval,
      clearInterval: clock.clearInterval,
      postMessage: (value) => ticks.push(value),
      addEventListener: (_type, listener) => {
        handler = listener;
      },
    });

    // When: the page starts it at 1500 ms
    handler!({ data: { type: "start", intervalMs: 1500 } });
    clock.advance(1499);

    // Then: it ticks only once each full interval has passed
    expect(ticks).toEqual([]);
    clock.advance(1);
    expect(ticks).toEqual([{ type: "tick" }]);
    clock.advance(3000);
    expect(ticks.length).toBe(3);

    // And: stop ends the ticks
    handler!({ data: { type: "stop" } });
    clock.advance(10_000);
    expect(ticks.length).toBe(3);
  });

  test("ignores malformed messages and intervals outside the lease-safe range", () => {
    // Given: a worker scope
    const clock = fakeTimers();
    const ticks: unknown[] = [];
    let handler: ((event: { data: unknown }) => void) | null = null;
    runHeartbeatWorker({
      setInterval: clock.setInterval,
      clearInterval: clock.clearInterval,
      postMessage: (value) => ticks.push(value),
      addEventListener: (_type, listener) => {
        handler = listener;
      },
    });

    // When: it receives junk, a too-short and a too-long interval
    for (const data of [
      null,
      "start",
      { type: "start" },
      { type: "start", intervalMs: 10 },
      { type: "start", intervalMs: 5000 },
      { type: "start", intervalMs: 1500, extra: true },
    ])
      handler!({ data });
    clock.advance(60_000);

    // Then: it never ticks
    expect(ticks).toEqual([]);
    expect(clock.pending()).toBe(0);
  });
});

describe("the page heartbeat clock", () => {
  test("uses the worker's ticks and never a page timer while the worker runs", () => {
    // Given: a page that can start the heartbeat worker
    const clock = fakeTimers();
    const worker = new FakeWorker();
    let created = "";
    let beats = 0;
    const heartbeat = startHeartbeat(() => beats++, {
      intervalMs: 1500,
      createWorker: (path) => {
        created = path;
        return worker;
      },
      setTimeout: clock.setTimeout,
      clearTimeout: clock.clearTimeout,
    });

    // When: page timers would have fired but the worker has not ticked
    clock.advance(10_000);

    // Then: the worker was started from its own path with the interval, and nothing beat yet
    expect(created).toBe(HEARTBEAT_WORKER_PATH);
    expect(worker.posted).toEqual([{ type: "start", intervalMs: 1500 }]);
    expect(beats).toBe(0);
    expect(heartbeat.source()).toBe("worker");

    // And: each worker tick is one beat
    worker.tick();
    worker.tick();
    expect(beats).toBe(2);

    // And: stop terminates the worker and later ticks are ignored
    heartbeat.stop();
    worker.tick();
    expect(worker.terminated).toBe(true);
    expect(beats).toBe(2);
  });

  test("falls back to a 1500 ms page timer when no worker can start", () => {
    for (const createWorker of [
      () => null,
      () => {
        throw new Error("worker refused");
      },
    ]) {
      // Given: a page where the worker cannot be created
      const clock = fakeTimers();
      let beats = 0;
      const heartbeat = startHeartbeat(() => beats++, {
        intervalMs: 1500,
        createWorker,
        setTimeout: clock.setTimeout,
        clearTimeout: clock.clearTimeout,
      });

      // When: time passes
      clock.advance(1499);
      expect(beats).toBe(0);
      clock.advance(1);

      // Then: the page timer beats every 1500 ms
      expect(beats).toBe(1);
      clock.advance(1500);
      expect(beats).toBe(2);
      expect(heartbeat.source()).toBe("timer");

      // And: stop ends it
      heartbeat.stop();
      clock.advance(10_000);
      expect(beats).toBe(2);
    }
  });

  test("a worker that fails after starting hands over to the page timer", () => {
    // Given: a running heartbeat worker
    const clock = fakeTimers();
    const worker = new FakeWorker();
    let beats = 0;
    const heartbeat = startHeartbeat(() => beats++, {
      intervalMs: 1500,
      createWorker: () => worker,
      setTimeout: clock.setTimeout,
      clearTimeout: clock.clearTimeout,
    });

    // When: the worker reports an error (for example its script could not load)
    worker.onerror?.();
    clock.advance(1500);

    // Then: it is terminated and the page timer keeps the heartbeat going
    expect(worker.terminated).toBe(true);
    expect(heartbeat.source()).toBe("timer");
    expect(beats).toBe(1);
    worker.tick();
    expect(beats).toBe(1);
    heartbeat.stop();
  });

  test("ignores anything from the worker other than a tick", () => {
    // Given: a running heartbeat worker
    const clock = fakeTimers();
    const worker = new FakeWorker();
    let beats = 0;
    startHeartbeat(() => beats++, {
      intervalMs: 1500,
      createWorker: () => worker,
      setTimeout: clock.setTimeout,
      clearTimeout: clock.clearTimeout,
    });

    // When: it posts unexpected data
    for (const data of [null, "tick", { type: "poll" }, { type: "tick", extra: 1 }])
      worker.onmessage?.({ data });

    // Then: nothing beats
    expect(beats).toBe(0);
  });
});
