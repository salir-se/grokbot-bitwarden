import { afterEach, expect, test } from "bun:test";

import { startPairingPage } from "../pairing-app/socket.ts";

const originalWebSocket = globalThis.WebSocket;
const originalNow = Date.now;
afterEach(() => {
  globalThis.WebSocket = originalWebSocket;
  Date.now = originalNow;
});

function harness(copyFails = false) {
  const sockets: FakeSocket[] = [];
  const timers = new Map<number, { callback: () => void; at: number }>();
  let now = 1_700_000_000_000;
  let wallClockOffset = 0;
  Date.now = () => now + wallClockOffset;
  const copied: string[] = [];
  class FakeElement {
    textContent = "";
    hidden = false;
    disabled = false;
    readonly attributes = new Map<string, string>();
    readonly listeners = new Map<string, () => unknown>();
    addEventListener(type: string, handler: () => unknown) {
      this.listeners.set(type, handler);
    }
    setAttribute(name: string, value: string) {
      this.attributes.set(name, value);
    }
    getAttribute(name: string) {
      return this.attributes.get(name) ?? null;
    }
    removeAttribute(name: string) {
      this.attributes.delete(name);
    }
  }
  const elements = new Map(
    [
      "binding",
      "connection",
      "handoff",
      "copy-invitation",
      "invitation-status",
      "handoff-countdown",
      "handoff-progress",
      "handoff-panel",
      "pairing-window",
      "pairing-countdown",
      "page-ended",
    ].map((id) => [id, new FakeElement()]),
  );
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
    receive(state: string, accountRevision = 0, extra: Record<string, unknown> = {}) {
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
          ...extra,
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
    document: {
      getElementById: (id: string) => elements.get(id) ?? null,
      createElement: () => ({}),
    },
    navigator: {
      clipboard: {
        writeText: async (value: string) => {
          if (copyFails) throw new Error("clipboard unavailable");
          copied.push(value);
        },
      },
    },
    performance: { now: () => now },
    confirm: () => true,
    setTimeout: (callback: () => void, ms: number) => {
      timers.set(++nextTimer, { callback, at: now + ms });
      return nextTimer;
    },
    clearTimeout: (id: number) => timers.delete(id),
  } as unknown as Window);
  const socket = () => sockets.at(-1)!;
  return {
    page,
    socket,
    copied,
    element: (id: string) => elements.get(id)!,
    changeWallClock: (offset: number) => {
      wallClockOffset = offset;
    },
    elapseWithoutTimers: (ms: number) => {
      now += ms;
    },
    copy: async () => {
      await elements.get("copy-invitation")!.listeners.get("click")?.();
    },
    advance(ms: number) {
      now += ms;
      for (const [id, timer] of [...timers])
        if (timer.at <= now) {
          timers.delete(id);
          timer.callback();
        }
    },
    reconnect() {
      const [id, timer] = [...timers.entries()].at(-1)!;
      timers.delete(id);
      timer.callback();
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

test("the invitation counts down and copies only its current short-lived join link", async () => {
  // Given: a live page with a thirty-second invitation.
  const h = harness();
  h.socket().open();
  h.socket().receive("opened", 0, {
    handoffSvgPath: "/pair/qr/join/abcdefghijklmnopqrstuv.svg",
    handoffExpiresInMs: 30_000,
    pairingExpiresInMs: 600_000,
  });

  // When: the owner copies the invitation and time advances without a new server frame.
  await h.copy();
  expect(h.copied[0] === "https://gbb.salir.one/pair/join/abcdefghijklmnopqrstuv").toBe(true);
  expect(h.element("invitation-status").textContent).toBe("Invitation copied");
  expect(h.element("handoff-countdown").textContent).toBe("30s");
  expect(h.element("pairing-countdown").textContent).toBe("10:00");
  h.advance(15_000);

  // Then: the ring and remaining time follow that invitation's original deadline.
  expect(h.element("handoff-countdown").textContent).toBe("15s");
  expect(h.element("handoff-progress").getAttribute("stroke-dashoffset")).toBe("50");
  h.advance(15_000);
  await h.copy();
  expect(h.copied.length).toBe(1);
  expect(h.element("copy-invitation").disabled).toBe(true);
  expect(h.element("handoff").hidden).toBe(true);
  h.page.stop();
});

test("clipboard refusal stays private and tells the owner to scan instead", async () => {
  // Given: browser clipboard permission is unavailable.
  const h = harness(true);
  h.socket().open();
  h.socket().receive("opened", 0, {
    handoffSvgPath: "/pair/qr/join/abcdefghijklmnopqrstuv.svg",
    handoffExpiresInMs: 30_000,
  });

  // When: the owner asks to copy the invitation.
  await h.copy();

  // Then: the page gives fixed feedback without displaying its private link.
  expect(h.copied.length).toBe(0);
  expect(h.element("invitation-status").textContent).toBe(
    "Copy unavailable. Scan the QR code instead.",
  );
  h.page.stop();
});

test("an offline pairing deadline ends local access and cannot be revived by old frames", () => {
  // Given: an unfinished page loses its transport while unlocking is queued.
  const h = harness();
  const states: string[] = [];
  h.page.onState((state) => states.push(state));
  h.socket().open();
  h.socket().receive("opened", 0, { pairingExpiresInMs: 10_000 });
  h.socket().close();
  h.page.notifyBitwardenUnlocked("ow***@example.com");

  // When: the wall clock moves backwards, but the original elapsed deadline passes.
  h.changeWallClock(-60_000);
  h.advance(10_000);

  // Then: the normal revoked callback locks local keys, and no retry can publish the queued unlock.
  expect(states.at(-1)).toBe("revoked");
  expect(h.page.canConnect()).toBe(false);
  expect(h.element("page-ended").hidden).toBe(false);
  expect(h.element("page-ended").textContent).toContain("Pairing time expired");
  h.socket().receive("active", 1, { pairingExpiresInMs: null });
  expect(states.at(-1)).toBe("revoked");
  expect(h.socket().sent.some(({ type }) => type === "unlocked")).toBe(false);
});

test("ordinary snapshots cannot extend pairing but a confirmed connection ends its countdown", () => {
  // Given: the server gave an unfinished page a ten-second deadline.
  const h = harness();
  h.socket().open();
  h.socket().receive("opened", 0, { pairingExpiresInMs: 10_000 });
  h.advance(5_000);

  // When: another snapshot offers a longer countdown without a fresh account revision.
  h.socket().receive("unlocked", 0, { pairingExpiresInMs: 600_000 });
  expect(h.element("pairing-countdown").textContent).toBe("0:05");
  h.socket().receive("active", 0, { pairingExpiresInMs: null });
  h.advance(10_000);

  // Then: confirmed access is not revoked by the old setup deadline.
  expect(h.page.canConnect()).toBe(true);
  expect(h.element("pairing-window").hidden).toBe(true);

  // And: an acknowledged account reset can begin one fresh pairing window.
  h.page.disconnectBitwarden();
  h.socket().receive("opened", 1, { pairingExpiresInMs: 20_000 });
  expect(h.element("pairing-countdown").textContent).toBe("0:20");
  h.advance(20_000);
  expect(h.page.canConnect()).toBe(false);
});

test("a delayed timer cannot publish an unlock after the pairing deadline", () => {
  // Given: the browser has not yet run its expired timer callback.
  const h = harness();
  const states: string[] = [];
  h.page.onState((state) => states.push(state));
  h.socket().open();
  h.socket().receive("opened", 0, { pairingExpiresInMs: 1000 });
  h.elapseWithoutTimers(1000);

  // When: queued key derivation reports an unlock at the expired boundary.
  expect(h.page.canConnect()).toBe(false);
  h.page.notifyBitwardenUnlocked("ow***@example.com");

  // Then: local revocation runs before any unlock message leaves the browser.
  expect(states.at(-1)).toBe("revoked");
  expect(h.socket().sent.some(({ type }) => type === "unlocked")).toBe(false);
});

test.each([
  "https://untrusted.example.invalid/invitation.svg",
  "/pair/qr/join/short.svg",
  "/pair/qr/join/abcdefghijklmnopqrstuv.svg?redirect=elsewhere",
])("an unrecognized QR path cannot become a copied invitation", async (path) => {
  // Given: a state frame contains an unrecognized invitation image address.
  const h = harness();
  h.socket().open();
  h.socket().receive("opened", 0, { handoffSvgPath: path, handoffExpiresInMs: 30_000 });

  // When: copying is attempted without a valid local invitation.
  await h.copy();

  // Then: no address is copied and the invalid image is not displayed.
  expect(h.copied.length).toBe(0);
  expect(h.element("copy-invitation").disabled).toBe(true);
  expect(h.element("handoff").hidden).toBe(true);
  expect(h.element("handoff").getAttribute("src")).toBeNull();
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
