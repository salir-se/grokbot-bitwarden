/**
 * The access page's heartbeat clock.
 *
 * Browsers throttle timers in hidden tabs (Chrome's intensive throttling can reach one wake-up a
 * minute), which would let a backgrounded but healthy page miss the server's five-second source
 * lease and read as suspended. A dedicated worker's timers are not subject to that page-timer
 * throttling, so the page runs its 1500 ms tick there and falls back to its own timer only when no
 * worker can start.
 *
 * The worker's only job is to tick. It never sees the socket, an unlock key, a vault item or any
 * secret; the page stays the only holder of unlock state and sends the `poll` itself on each tick.
 */

/** Served from the page's own origin, so the existing `worker-src 'self'` policy allows it. */
export const HEARTBEAT_WORKER_PATH = "/pair/heartbeat-worker.js";

/** Bounds a start request must meet: frequent enough to keep the five-second lease, never a busy loop. */
const MIN_INTERVAL_MS = 250;
const MAX_INTERVAL_MS = 4000;

const record = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);

const keysAre = (value: Record<string, unknown>, keys: readonly string[]) => {
  const own = Object.keys(value).sort();
  return own.length === keys.length && [...keys].sort().every((key, index) => own[index] === key);
};

/** The part of a DedicatedWorkerGlobalScope the heartbeat worker uses. */
export interface HeartbeatWorkerScope {
  setInterval(callback: () => void, ms: number): unknown;
  clearInterval(id: unknown): void;
  postMessage(value: unknown): void;
  addEventListener(type: "message", listener: (event: { data: unknown }) => void): void;
}

/** Worker side: start ticking on `{type:"start", intervalMs}`, stop on `{type:"stop"}`. */
export function runHeartbeatWorker(scope: HeartbeatWorkerScope): void {
  let interval: unknown = null;
  const stop = () => {
    if (interval !== null) scope.clearInterval(interval);
    interval = null;
  };
  scope.addEventListener("message", ({ data }) => {
    if (!record(data)) return;
    if (data.type === "stop" && keysAre(data, ["type"])) return stop();
    if (data.type !== "start" || !keysAre(data, ["type", "intervalMs"])) return;
    const ms = data.intervalMs;
    if (typeof ms !== "number" || !Number.isInteger(ms)) return;
    if (ms < MIN_INTERVAL_MS || ms > MAX_INTERVAL_MS) return;
    stop();
    interval = scope.setInterval(() => scope.postMessage({ type: "tick" }), ms);
  });
}

/** The part of a page-side `Worker` the clock uses. */
export interface HeartbeatWorkerPort {
  onmessage: ((event: { data: unknown }) => void) | null;
  onerror: (() => void) | null;
  postMessage(value: unknown): void;
  terminate(): void;
}

export interface HeartbeatOptions {
  readonly intervalMs: number;
  /** Creates the worker; returns null (or throws) where workers are unavailable. */
  readonly createWorker?: (path: string) => HeartbeatWorkerPort | null;
  readonly setTimeout: (callback: () => void, ms: number) => number;
  readonly clearTimeout: (id: number) => void;
}

export interface Heartbeat {
  stop(): void;
  /** Which clock currently drives the beats: the worker, or the page-timer fallback. */
  source(): "worker" | "timer";
}

/** Page side: call `beat` once per interval, from the worker when possible, else a page timer. */
export function startHeartbeat(beat: () => void, options: HeartbeatOptions): Heartbeat {
  let stopped = false;
  let worker: HeartbeatWorkerPort | null = null;
  let timer: number | null = null;

  const runTimer = () => {
    const tick = () => {
      if (stopped) return;
      timer = options.setTimeout(tick, options.intervalMs);
      beat();
    };
    timer = options.setTimeout(tick, options.intervalMs);
  };
  const dropWorker = () => {
    if (!worker) return;
    const old = worker;
    worker = null;
    old.onmessage = null;
    old.onerror = null;
    try {
      old.terminate();
    } catch {
      // Already gone.
    }
  };

  try {
    worker = options.createWorker?.(HEARTBEAT_WORKER_PATH) ?? null;
  } catch {
    worker = null;
  }
  if (worker) {
    const own = worker;
    own.onmessage = ({ data }) => {
      if (stopped || worker !== own) return;
      if (record(data) && data.type === "tick" && keysAre(data, ["type"])) beat();
    };
    own.onerror = () => {
      if (worker !== own) return;
      dropWorker();
      if (!stopped) runTimer();
    };
    try {
      own.postMessage({ type: "start", intervalMs: options.intervalMs });
    } catch {
      dropWorker();
    }
  }
  if (!worker) runTimer();

  return {
    stop() {
      stopped = true;
      dropWorker();
      if (timer !== null) options.clearTimeout(timer);
      timer = null;
    },
    source: () => (worker ? "worker" : "timer"),
  };
}
