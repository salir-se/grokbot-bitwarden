import { afterEach, expect, test } from "bun:test";

import { startPairingPage } from "../pairing-app/socket.ts";

const originalWebSocket = globalThis.WebSocket;
afterEach(() => {
  globalThis.WebSocket = originalWebSocket;
});

function harness() {
  const sockets: FakeSocket[] = [];
  const timers = new Map<number, () => void>();
  let nextTimer = 0;
  class FakeSocket {
    readyState = 0;
    onopen: (() => void) | null = null;
    onclose: (() => void) | null = null;
    onerror: (() => void) | null = null;
    onmessage: ((event: { data: string }) => void) | null = null;
    readonly sent: Array<{ type: string; accountRevision: number }> = [];
    constructor(_url: string) {
      sockets.push(this);
    }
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
    receive(state: string, accountRevision = 0) {
      this.onmessage?.({
        data: JSON.stringify({
          type: "state",
          state,
          accountRevision,
          account: null,
          challenge: null,
          policy: null,
          requests: [],
          mode: "ask_every_time",
          openPages: 1,
          handoffSvgPath: "",
        }),
      });
    }
  }
  globalThis.WebSocket = FakeSocket as unknown as typeof WebSocket;
  const page = startPairingPage({
    location: {
      pathname: "/pair/s.synthetic-socket-fixture",
      protocol: "https:",
      host: "gbb.salir.one",
    },
    document: { getElementById: () => null, createElement: () => ({}) },
    confirm: () => true,
    setTimeout: (callback: () => void) => {
      timers.set(++nextTimer, callback);
      return nextTimer;
    },
    clearTimeout: (id: number) => timers.delete(id),
  } as unknown as Window);
  const socket = () => sockets.at(-1)!;
  return {
    page,
    socket,
    reconnect() {
      const [id, callback] = [...timers.entries()].at(-1)!;
      timers.delete(id);
      callback();
      socket().open();
    },
  };
}

test("a queued unlock is discarded when the vault locks before transport recovery", () => {
  // Given: the transport was lost before the unlock could be reported.
  const h = harness();
  h.socket().open();
  h.socket().receive("opened");
  h.socket().close();
  h.page.notifyBitwardenUnlocked("ow***@example.com");

  // When: pagehide clears the vault before reconnecting.
  h.page.notifyBitwardenLocked();
  h.reconnect();
  h.socket().receive("opened");

  // Then: no stale unlock or binding is published without local keys.
  expect(h.socket().sent.some(({ type }) => type === "unlocked" || type === "bind")).toBe(false);
  h.page.stop();
});

test("disconnect survives transport recovery and gates login until its reset is acknowledged", () => {
  // Given: the owner disconnects during a transport outage.
  const h = harness();
  h.socket().open();
  h.socket().receive("active");
  h.socket().close();
  h.page.disconnectBitwarden();
  expect(h.page.canConnect()).toBe(false);

  // When: reconnecting still reports the old active account.
  h.reconnect();
  h.socket().receive("active");

  // Then: reset is retried and a fresh login remains unavailable until acknowledgment.
  expect(h.socket().sent.at(-1)).toEqual({ type: "account.disconnect", accountRevision: 0 });
  expect(h.page.canConnect()).toBe(false);
  h.socket().receive("opened", 1);
  expect(h.page.canConnect()).toBe(true);

  // And: fresh verification starts once, and old snapshots cannot restart it.
  h.page.notifyBitwardenUnlocked("ow***@example.com");
  h.socket().receive("unlocked", 1);
  h.socket().receive("unlocked", 1);
  h.socket().receive("active", 0);
  expect(h.socket().sent.filter(({ type }) => type === "bind")).toHaveLength(1);
  h.page.stop();
});

test("terminal revocation wins over a pending reusable disconnect", () => {
  // Given: a reusable account disconnect is awaiting acknowledgment.
  const h = harness();
  const states: string[] = [];
  h.page.onState((state) => states.push(state));
  h.socket().open();
  h.socket().receive("active");
  h.page.disconnectBitwarden();

  // When: another copy permanently revokes the page.
  h.socket().receive("revoked");

  // Then: the terminal state is rendered and its socket closes rather than retrying reset.
  expect(states.at(-1)).toBe("revoked");
  expect(h.socket().readyState).toBe(3);
  expect(h.page.canConnect()).toBe(false);
});
