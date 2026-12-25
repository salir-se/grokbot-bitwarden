import { afterEach, expect, test } from "bun:test";

import { restoreConfirmation, saveConfirmation } from "../pairing-app/confirmation.ts";
import { startPairingPage } from "../pairing-app/socket.ts";

const confirmationEntries = (storage: Map<string, string>) =>
  [...storage].filter(([key]) => key.startsWith("gbb-confirmation:"));

const originalWebSocket = globalThis.WebSocket;
const originalNow = Date.now;
afterEach(() => {
  globalThis.WebSocket = originalWebSocket;
  Date.now = originalNow;
});

class FakeHeartbeatWorker {
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onerror: (() => void) | null = null;
  readonly posted: unknown[] = [];
  terminated = false;
  constructor(readonly path: string) {}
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

function harness(
  copyFails = false,
  storage: Map<string, string> | null = new Map(),
  narrow = false,
  workers: FakeHeartbeatWorker[] | "refused" | null = null,
  pathname = "/pair/s.synthetic-socket-fixture",
) {
  const sockets: FakeSocket[] = [];
  const lifecycle = new Map<string, () => void>();
  let visibility = "visible";
  const timers = new Map<number, { callback: () => void; at: number }>();
  let now = 1_700_000_000_000;
  let wallClockOffset = 0;
  Date.now = () => now + wallClockOffset;
  const copied: string[] = [];
  const confirmations: string[] = [];
  let accept = true;
  class FakeElement {
    value = "";
    textContent = "";
    hidden = false;
    disabled = false;
    checked = false;
    open = true;
    focused = 0;
    scrolled = 0;
    children: FakeElement[] = [];
    readonly attributes = new Map<string, string>();
    readonly listeners = new Map<string, (event?: unknown) => unknown>();
    addEventListener(type: string, handler: (event?: unknown) => unknown) {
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
    appendChild(child: FakeElement) {
      this.children.push(child);
    }
    replaceChildren(...children: FakeElement[]) {
      this.children = children;
    }
    focus() {
      this.focused++;
    }
    scrollIntoView() {
      this.scrolled++;
    }
    closest() {
      return this.attributes.has("data-request") ? this : null;
    }
  }
  const elements = new Map(
    [
      "access-settings",
      "mode-ask",
      "mode-timed",
      "mode-until",
      "durations",
      "duration-10-minutes",
      "duration-1-hour",
      "duration-1-day",
      "until-warning",
      "allowance",
      "stop-allowance",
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
      "challenge",
      "challenge-code",
      "challenge-countdown",
      "copy-confirmation-code",
      "confirmation-status",
      "renew",
      "requests",
      "requests-heading",
      "request-focus-status",
      "request-list",
      "activity-list",
      "browser-sessions",
      "routine-panel",
      "routine-id",
      "routine-key",
      "routine-url",
      "routine-connect",
      "routine-remove",
      "routine-feedback",
      "routine-form",
      "receiver-version",
      "browser-binding",
      "cleanup-policy",
      "cleanup-sites",
      "cleanup-add",
      "cleanup-origin",
      "cleanup-extra",
      "cleanup-enable",
      "cleanup-all",
      "cleanup-emergency",
      "cleanup-feedback",
      "cleanup-refresh",
    ].map((id) => [id, new FakeElement()]),
  );
  let nextTimer = 0;
  class FakeSocket {
    readyState = 0;
    onopen: (() => void) | null = null;
    onclose: (() => void) | null = null;
    onerror: (() => void) | null = null;
    onmessage: ((event: { data: string }) => void) | null = null;
    readonly sent: Array<{
      type: string;
      accountRevision: number;
      sourceGeneration?: number;
      decision?: string;
      action?: string;
      website?: string;
      url?: string;
      key?: string;
      id?: string;
    }> = [];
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
      pathname,
      protocol: "https:",
      host: "gbb.salir.one",
    },
    document: {
      getElementById: (id: string) => elements.get(id) ?? null,
      createElement: () => new FakeElement(),
      get visibilityState() {
        return visibility;
      },
      addEventListener: (type: string, handler: () => void) => lifecycle.set(type, handler),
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
    get sessionStorage() {
      if (storage === null) throw new Error("storage refused");
      return {
        getItem: (key: string) => storage.get(key) ?? null,
        setItem: (key: string, value: string) => storage.set(key, value),
        removeItem: (key: string) => storage.delete(key),
      };
    },
    matchMedia: () => ({ matches: narrow }),
    addEventListener: (type: string, handler: () => void) => lifecycle.set(type, handler),
    confirm: (message: string) => {
      confirmations.push(message);
      return accept;
    },
    setTimeout: (callback: () => void, ms: number) => {
      timers.set(++nextTimer, { callback, at: now + ms });
      return nextTimer;
    },
    clearTimeout: (id: number) => timers.delete(id),
    ...(workers === null
      ? {}
      : {
          Worker: class {
            constructor(path: string) {
              if (!Array.isArray(workers)) throw new Error("workers refused");
              const worker = new FakeHeartbeatWorker(path);
              workers.push(worker);
              return worker;
            }
          },
        }),
  } as unknown as Window);
  const socket = () => sockets.at(-1)!;
  return {
    page,
    socket,
    copied,
    confirmations,
    confirm(value: boolean) {
      accept = value;
    },
    storage,
    sockets,
    resume: () => lifecycle.get("pageshow")?.(),
    visibility: (state: string) => {
      visibility = state;
      lifecycle.get("visibilitychange")?.();
    },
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
    copyCode: async () => {
      await elements.get("copy-confirmation-code")!.listeners.get("click")?.();
    },
    decide: (button: FakeElement) =>
      elements.get("request-list")!.listeners.get("click")?.({ target: button }),
    advance(ms: number) {
      now += ms;
      for (const [id, timer] of [...timers])
        if (timer.at <= now) {
          timers.delete(id);
          timer.callback();
        }
    },
    reconnect() {
      const [id, timer] = [...timers.entries()].find(([, timer]) => timer.at === now + 1500)!;
      timers.delete(id);
      timer.callback();
      socket().open();
    },
  };
}

function managedBrowser() {
  const h = harness();
  const revision = { accountRevision: 7, sourceGeneration: 3 };
  const site = {
    id: crypto.randomUUID(),
    website: "https://app.example.com",
    expiresAt: Date.now() + 86_400_000,
    state: "scheduled",
  };
  const update = (values: Record<string, unknown> = {}) =>
    h.socket().onmessage?.({
      data: JSON.stringify({
        type: "browser.sessions",
        ...revision,
        enabled: true,
        online: true,
        version: "0.2.0",
        sites: [site],
        ...values,
      }),
    });
  const actions = () => h.socket().sent.filter(({ type }) => type === "browser.sessions");
  const bound = { boundAt: new Date().toISOString(), sourceGeneration: 3, hostedRequestIds: [] };
  h.socket().open();
  h.socket().receive("active", 7, bound);
  return { ...h, site, update, revision, actions, bound };
}

test("a decision-only connection never claims to require a Grok Bot browser", () => {
  // Given: a session without the hosted browser integration
  const h = harness();
  h.socket().open();

  // When: Grok Bot confirms the owner page
  h.socket().receive("active", 0, { boundAt: new Date().toISOString() });

  // Then: the existing decision-only status remains visible
  expect(h.element("binding").hidden).toBe(false);
  expect(h.element("browser-binding").hidden).toBe(true);
  h.page.stop();
});

test("losing the receiver withdraws the active claim even while the access page stays online", () => {
  // Given: the page and the Grok Bot browser were both connected
  const h = managedBrowser();
  const status = h.element("browser-binding");
  h.update();
  expect(status.textContent).toBe("Grok Bot browser paired.");
  expect(h.element("binding").hidden).toBe(false);

  // When: the receiver disconnects and the next heartbeat still reports an active owner
  h.update({ online: false, version: null });
  h.socket().receive("active", 7, h.bound);

  // Then: the owner sees recovery steps without ending the vault session or reusing authority
  expect(h.element("connection").textContent).toBe("Connected");
  expect(h.element("binding").hidden).toBe(true);
  expect(status.hidden).toBe(false);
  expect(status.textContent).toContain("Grok Bot browser disconnected");
  expect(status.textContent).toContain("new six-digit code");
  expect(h.socket().sent.some(({ type }) => type === "account.disconnect")).toBe(false);

  // And: stale reports cannot restore pairing, and losing the page socket clears positive status
  h.update({ accountRevision: 6 });
  expect(status.textContent).toContain("disconnected");
  h.update();
  expect(status.textContent).toBe("Grok Bot browser paired.");
  h.socket().close();
  expect(h.element("binding").hidden).toBe(true);
  expect(status.textContent).not.toContain("browser paired.");
  h.page.stop();
});

test("the owner must confirm cleanup for a dedicated browser with a compatible receiver", () => {
  // Given: an admitted copy has no local unlock and the receiver has no reported version.
  const h = managedBrowser();
  h.update({ enabled: false, sites: [], version: null });
  expect(h.element("receiver-version").textContent).toContain("Update required");
  expect(h.element("cleanup-enable").disabled).toBe(true);

  // When: the owner unlocks, updates the receiver and declines automatic cleanup.
  h.page.notifyBitwardenUnlocked("Owner");
  h.socket().receive("active", 7, h.bound);
  h.update({ enabled: false, sites: [], version: "0.1.9" });
  expect(h.element("cleanup-enable").disabled).toBe(true);
  h.update({ enabled: false, sites: [] });
  expect(h.element("cleanup-enable").disabled).toBe(false);
  h.confirm(false);
  h.element("cleanup-enable").listeners.get("click")?.();

  // Then: consent describes the deletion scope, and only refresh requests have been sent.
  expect(h.confirmations.at(-1)).toContain("24 hours");
  expect(h.confirmations.at(-1)).toContain("subdomains");
  expect(h.actions()).toEqual(
    Array(2).fill({ type: "browser.sessions", action: "refresh", ...h.revision }),
  );

  // And: accepting sends the command without claiming that the server changed the policy.
  h.confirm(true);
  h.element("cleanup-enable").listeners.get("click")?.();
  expect(h.actions().at(-1)).toEqual({ type: "browser.sessions", action: "enable", ...h.revision });
  expect(h.element("cleanup-policy").textContent).toContain("off");
  h.page.stop();
});

test("the cleanup card distinguishes an interrupted opt-in from a saved policy after receiver loss", () => {
  // Given: the owner confirms cleanup while the browser is still paired
  const h = managedBrowser();
  h.page.notifyBitwardenUnlocked("Owner");
  h.socket().receive("active", 7, h.bound);
  h.update({ enabled: false, sites: [] });
  h.confirm(true);
  h.element("cleanup-enable").listeners.get("click")?.();
  expect(h.element("cleanup-feedback").textContent).toContain("Waiting");
  expect(h.element("cleanup-enable").disabled).toBe(true);

  // When: the receiver disconnects before the setting is saved
  h.update({ online: false, version: null, enabled: false, sites: [] });

  // Then: the card explains recovery and a refresh cannot silently enable cleanup
  const policy = h.element("cleanup-policy");
  expect(policy.textContent).toContain("is off");
  expect(policy.textContent).toContain("Refresh");
  expect(policy.textContent).toContain("six-digit code");
  h.element("cleanup-refresh").listeners.get("click")?.();
  h.update({ enabled: false, sites: [] });
  expect(h.element("cleanup-enable").disabled).toBe(false);
  expect(h.actions().filter(({ action }) => action === "enable")).toHaveLength(1);
  expect(policy.textContent).not.toContain("six-digit code");

  // And: loss after a confirmed opt-in preserves the policy and warns that cleanup can be delayed
  h.element("cleanup-enable").listeners.get("click")?.();
  h.update({ enabled: true, sites: [] });
  h.update({ online: false, version: null, enabled: true });
  expect(policy.textContent).toContain("is on");
  expect(policy.textContent).toContain("delayed");
  expect(h.element("cleanup-enable").hidden).toBe(true);
  expect(h.actions().every(({ action }) => action === "refresh" || action === "enable")).toBe(true);
  h.page.stop();
});

test("forced cleanup sends only the selected site handle and waits for receiver acknowledgement", () => {
  // Given: a bound owner sees the deadline for a site in an offline agent browser.
  const h = managedBrowser();
  h.socket().receive("suspended", 7, h.bound);
  h.update({ online: false });
  const row = () => h.element("cleanup-sites").children[0]!;
  expect(h.element("receiver-version").textContent).toContain("Offline");
  expect(row().children[0]!.textContent).toBe(h.site.website);
  expect(row().children[1]!.textContent).toContain(new Date(h.site.expiresAt).toLocaleString());
  const clear = row().children[2]!.listeners.get("click")!;

  // When: the owner forces that website to sign out.
  clear();

  // Then: the confirmation names the full cookie scope and the command omits the origin.
  expect(h.confirmations.at(-1)).toContain("example.com and its subdomains");
  expect(h.actions().at(-1)).toEqual({
    type: "browser.sessions",
    action: "clear",
    id: h.site.id,
    ...h.revision,
  });
  expect(h.element("cleanup-feedback").textContent).toContain("Waiting");

  // And: neither a queued request nor a failed attempt is shown as completed.
  for (const [state, expected] of [
    ["pending", "pending"],
    ["failed", "failed"],
    ["cleared", "Website data cleared"],
  ] as const) {
    h.update({ sites: [{ ...h.site, state }] });
    expect(row().children[1]!.textContent).toContain(expected);
  }
  const count = h.actions().length;
  clear();
  expect(h.actions()).toHaveLength(count);
  h.page.stop();
});

test("emergency disconnect never implies that an offline browser has already erased site data", () => {
  // Given: the admitted owner requests an emergency stop during an outage.
  const h = managedBrowser();
  h.update({ online: false });
  h.element("cleanup-emergency").listeners.get("click")?.();

  // When: the control channel is revoked before a cleanup receipt arrives.
  h.socket().receive("revoked", 7, h.bound);

  // Then: the owner sees the distinction between ending access and erasing a remote session.
  expect(h.element("page-ended").textContent).toContain("Website cleanup remains unconfirmed");
  expect(h.element("browser-sessions").hidden).toBe(true);
  expect(h.element("cleanup-sites").children).toHaveLength(0);
});

test.each(["all", "emergency"])(
  "owner confirms %s once and stale controls cannot act on a different account",
  (action) => {
    // Given: only the current account and current source may supply cleanup targets.
    const h = managedBrowser();
    h.update({ accountRevision: 6 });
    h.update({ sourceGeneration: 2 });
    h.update({ sites: [{ ...h.site, website: h.site.website + "/private" }] });
    expect(h.element("cleanup-sites").children).toHaveLength(0);
    h.update();
    const click = h.element("cleanup-" + action).listeners.get("click")!;
    const count = h.actions().length;

    // When: the owner cancels, then confirms, and the connection is replaced.
    h.confirm(false);
    click();
    expect(h.actions()).toHaveLength(count);
    h.confirm(true);
    click();
    h.socket().receive("opened", 8, { sourceGeneration: 3 });
    click();

    // Then: the previous websites disappear and nothing is sent to the replacement account.
    expect(h.element("browser-sessions").hidden).toBe(true);
    expect(h.element("cleanup-sites").children).toHaveLength(0);
    expect(h.actions().slice(count)).toEqual([{ type: "browser.sessions", action, ...h.revision }]);
    h.page.stop();
  },
);

const challenge = (overrides: Record<string, unknown> = {}) => ({
  id: "abcdefghijklmnopqrstuv",
  code: "123456",
  expiresAt: 1_700_000_120_000,
  expiresInMs: 120_000,
  ...overrides,
});

test("confirmation survives reload only after matching authoritative challenge metadata", async () => {
  // Given: this tab displayed an unexpired server challenge before a reload.
  const storage = new Map<string, string>();
  const first = harness(false, storage);
  first.socket().open();
  first.socket().receive("awaiting_confirmation", 3, { challenge: challenge() });
  first.page.stop();
  const restored = harness(false, storage);
  restored.socket().open();
  expect(restored.element("challenge-code").textContent).toBe("");

  // When: the server confirms the same revision, identifier and original expiry while vault keys are absent.
  restored
    .socket()
    .receive("opened", 3, { challenge: challenge({ code: null, expiresInMs: 100_000 }) });
  await restored.copyCode();

  // Then: only the six-digit confirmation is restored, never an unlock or a new binding.
  expect(restored.element("challenge").hidden).toBe(false);
  expect(restored.copied[0] === "123456").toBe(true);
  expect(restored.socket().sent.some(({ type }) => type === "unlocked" || type === "bind")).toBe(
    false,
  );
  expect(restored.element("confirmation-status").textContent).toBe("Code copied");
  restored.page.stop();
});

test("background timer delays cannot keep confirmation copy alive beyond original expiry", async () => {
  // Given: a displayed code and a timer delayed while the phone is in another app.
  const h = harness();
  h.socket().open();
  h.socket().receive("awaiting_confirmation", 0, { challenge: challenge({ expiresInMs: 1000 }) });
  h.elapseWithoutTimers(1000);

  // When: the owner returns and tries copying before timer callbacks run.
  h.resume();
  await h.copyCode();

  // Then: the old code and its stored copy are gone without extending the deadline or starting another bind.
  expect(h.element("challenge-code").textContent).toBe("");
  expect(h.element("copy-confirmation-code").disabled).toBe(true);
  expect(h.copied.length).toBe(0);
  expect(confirmationEntries(h.storage!).length).toBe(0);
  expect(h.socket().sent.some(({ type }) => type === "bind")).toBe(false);
  h.page.stop();
});

test.each(["active", "suspended", "revoked"])("%s clears a cached confirmation", async (state) => {
  // Given: the local tab displayed a confirmation.
  const h = harness();
  h.socket().open();
  h.socket().receive("awaiting_confirmation", 0, { challenge: challenge() });

  // When: the authoritative server says pairing completed or ended.
  h.socket().receive(state);
  await h.copyCode();

  // Then: no old confirmation remains visible, stored or copyable.
  expect(h.element("challenge-code").textContent).toBe("");
  expect(confirmationEntries(h.storage!).length).toBe(0);
  expect(h.copied.length).toBe(0);
  h.page.stop();
});

test("a null server challenge and local Disconnect clear code immediately", async () => {
  // Given: the owner displayed a valid code.
  const h = harness();
  h.socket().open();
  h.socket().receive("awaiting_confirmation", 0, { challenge: challenge() });
  // When: the server withdraws that challenge, and later the owner disconnects a replacement.
  h.socket().receive("awaiting_confirmation", 0, { challenge: null });
  expect(h.element("challenge-code").textContent).toBe("");
  h.socket().receive("awaiting_confirmation", 0, { challenge: challenge() });
  h.page.disconnectBitwarden();
  await h.copyCode();
  // Then: no asynchronous reset acknowledgment is needed to remove the code.
  expect(h.element("challenge-code").textContent).toBe("");
  expect(confirmationEntries(h.storage!).length).toBe(0);
  expect(h.copied.length).toBe(0);
  h.page.stop();
});

test("foreground recovery fences callbacks from the retired transport", () => {
  // Given: a phone resumes while its previous socket is still closing.
  const h = harness();
  const old = h.socket();
  old.open();
  old.receive("awaiting_confirmation", 0, { challenge: challenge() });
  old.readyState = 2;
  // When: foreground recovery opens a replacement and old events arrive late.
  h.resume();
  const current = h.socket();
  current.open();
  current.receive("opened", 1);
  old.receive("awaiting_confirmation", 1, { challenge: challenge() });
  old.onerror?.();
  old.onclose?.();
  old.onopen?.();
  // Then: retired events neither resurrect a code nor close the current socket.
  expect(h.sockets.length).toBe(2);
  expect(current.readyState).toBe(1);
  expect(h.element("challenge-code").textContent).toBe("");
  expect(h.element("connection").textContent).toBe("Connected");
  expect(h.page.accountRevision()).toBe(1);
  h.page.stop();
});

test("closed transport cannot deliver a later confirmation while its retry is pending", () => {
  // Given: the room has no current confirmation and its transport closes.
  const h = harness();
  const old = h.socket();
  old.open();
  old.receive("opened");
  old.close();
  // When: a queued callback from that closed socket arrives before reconnect.
  old.receive("awaiting_confirmation", 0, { challenge: challenge() });
  // Then: the callback cannot restore confirmation authority from a retired connection.
  expect(h.element("challenge-code").textContent === "").toBe(true);
  expect(confirmationEntries(h.storage!).length).toBe(0);
  h.page.stop();
});

test("locked request metadata permits Deny but blocks Allow and focuses only after an explicit notification", () => {
  // Given: a suspended bound session has one pending request and this tab holds no vault keys.
  const h = harness();
  h.socket().open();
  const request = {
    id: "r.abcdefghijklmnopqrstuv",
    website: "https://example.com",
    reason: "Continue the task",
    state: "pending",
    createdAt: Date.now(),
    expiresAt: Date.now() + 60_000,
  };
  const frame = { boundAt: "2026-12-05T00:00:00.000Z", requests: [request] };
  h.socket().receive("suspended", 0, frame);
  const row = h.element("request-list").children[0]!;
  const allow = row.children.find((el) => el.getAttribute("data-decision") === "approve")!;
  const deny = row.children.find((el) => el.getAttribute("data-decision") === "denied")!;
  // When: the user requests the highlighted notification and fresh metadata arrives.
  expect(row.focused).toBe(0);
  h.decide(allow);
  h.decide(deny);
  h.page.focusRequest(request.id);
  h.socket().receive("suspended", 0, frame);
  // Then: only Deny was sent, and focus/scroll happen once for that explicit request.
  expect(h.element("requests").hidden).toBe(false);
  expect(allow.disabled).toBe(true);
  expect(
    h
      .socket()
      .sent.filter(({ type }) => type === "request.decide")
      .map(({ decision }) => decision),
  ).toEqual(["denied"]);
  expect(row.focused).toBe(1);
  expect(row.scrolled).toBe(1);
  h.socket().receive("suspended", 0, frame);
  expect(row.focused).toBe(1);
  h.page.stop();
});

test.each([
  { revision: 1, metadata: challenge({ code: null }) },
  { revision: 0, metadata: challenge({ id: "zyxwvutsrqponmlkjihgfe", code: null }) },
  { revision: 0, metadata: challenge({ expiresAt: 1_700_000_130_000, code: null }) },
])("a restored code cannot cross a changed challenge binding", async ({ revision, metadata }) => {
  // Given: an original code was cached by this tab.
  const storage = new Map<string, string>();
  const first = harness(false, storage);
  first.socket().open();
  first.socket().receive("awaiting_confirmation", 0, { challenge: challenge() });
  first.page.stop();
  // When: a reload receives another revision, identifier or original expiry.
  const h = harness(false, storage);
  h.socket().open();
  h.socket().receive("opened", revision, { challenge: metadata });
  await h.copyCode();
  // Then: the mismatched code is discarded rather than displayed or copied.
  expect(h.element("challenge-code").textContent === "").toBe(true);
  expect(confirmationEntries(storage).length).toBe(0);
  expect(h.copied.length).toBe(0);
  h.page.stop();
});

test("locked foreground and repeated snapshots never restart the original confirmation deadline", async () => {
  // Given: the code was issued with only ten seconds remaining.
  const h = harness();
  h.socket().open();
  h.socket().receive("awaiting_confirmation", 0, { challenge: challenge({ expiresInMs: 10_000 }) });
  h.advance(5000);
  h.page.notifyBitwardenLocked();
  h.visibility("hidden");
  // When: foreground metadata advertises a longer duration for the same challenge and the wall clock changes.
  const count = h.socket().sent.length;
  h.visibility("visible");
  expect(
    h
      .socket()
      .sent.slice(count)
      .map(({ type }) => type),
  ).toEqual(["poll"]);
  h.socket().receive("opened", 0, { challenge: challenge({ code: null, expiresInMs: 120_000 }) });
  expect(h.element("challenge").hidden).toBe(false);
  expect(h.element("challenge-countdown").textContent).toBe("0:05");
  h.changeWallClock(-60_000);
  h.advance(5000);
  await h.copyCode();
  // Then: the original monotonic deadline wins even while the vault is locked.
  expect(h.element("copy-confirmation-code").disabled).toBe(true);
  expect(h.copied.length).toBe(0);
  h.page.stop();
});

test("storage refusal preserves only the current live code and clipboard failures use fixed feedback", async () => {
  // Given: this browser denies tab storage and clipboard access.
  const h = harness(true, null);
  h.socket().open();
  h.socket().receive("awaiting_confirmation", 0, { challenge: challenge() });
  // When: later metadata omits the code and the owner presses Copy.
  h.socket().receive("opened", 0, { challenge: challenge({ code: null }) });
  await h.copyCode();
  // Then: matching live memory still displays it, and no clipboard details reach the feedback.
  expect(h.element("challenge-code").textContent === "123-456").toBe(true);
  expect(h.element("confirmation-status").textContent).toBe(
    "Copy unavailable. Select and copy the code.",
  );
  h.page.stop();
});

test("an expired notification target gives fixed feedback without focusing an unrelated row", () => {
  // Given: the owner opens a notification whose request is already finished.
  const h = harness();
  h.socket().open();
  h.page.focusRequest("r.abcdefghijklmnopqrstuv");
  // When: the server refresh confirms no request remains.
  h.socket().receive("suspended", 0, { boundAt: "2026-12-05T00:00:00Z", requests: [] });
  // Then: a visible status explains the stale notification and focuses the decision heading once.
  expect(h.element("requests").hidden).toBe(false);
  expect(h.element("requests-heading").focused).toBe(1);
  expect(h.element("request-focus-status").textContent).toBe(
    "This request was already handled or has expired.",
  );
  h.socket().receive("suspended", 0, { boundAt: "2026-12-05T00:00:00Z", requests: [] });
  expect(h.element("requests-heading").focused).toBe(1);
  h.page.stop();
});

test("phone invitation disclosure collapses only at startup", () => {
  // Given: the phone layout starts with invitations as a secondary task.
  const h = harness(false, new Map(), true);
  expect(h.element("handoff-panel").open).toBe(false);
  // When: the user opens the disclosure and later returns to the page.
  h.element("handoff-panel").open = true;
  h.socket().open();
  h.resume();
  // Then: foreground updates preserve that deliberate choice.
  expect(h.element("handoff-panel").open).toBe(true);
  h.page.stop();
});

test("reload cannot extend a code beyond the tab's originally cached lifetime", async () => {
  // Given: the tab cached a two-minute code fifty seconds before reloading.
  const storage = new Map<string, string>();
  const first = harness(false, storage);
  first.socket().open();
  first.socket().receive("awaiting_confirmation", 0, { challenge: challenge() });
  first.page.stop();
  const h = harness(false, storage);
  h.elapseWithoutTimers(50_000);
  h.socket().open();
  // When: matching metadata offers a duration longer than the original cached remainder.
  h.socket().receive("opened", 0, { challenge: challenge({ code: null }) });
  expect(h.element("challenge-countdown").textContent).toBe("1:10");
  h.elapseWithoutTimers(70_000);
  await h.copyCode();
  // Then: the original cache deadline still ends copying and removes the stored code.
  expect(h.copied.length).toBe(0);
  expect(confirmationEntries(storage).length).toBe(0);
  h.page.stop();
});

test("confirmation expires on resume even when the device paused its monotonic clock", async () => {
  // Given: the code's monotonic clock stopped advancing while the phone slept.
  const h = harness();
  h.socket().open();
  h.socket().receive("awaiting_confirmation", 0, { challenge: challenge() });
  // When: wall time passes the original lifetime before foreground timers resume.
  h.changeWallClock(121_000);
  h.resume();
  await h.copyCode();
  // Then: the independent wall-time ceiling prevents copying a stale code.
  expect(h.copied.length).toBe(0);
  expect(h.element("copy-confirmation-code").disabled).toBe(true);
  h.page.stop();
});

test("the retained confirmation contains only its short-lived binding fields", () => {
  // Given: the room issues a valid confirmation after a local unlock.
  const h = harness();
  h.socket().open();
  h.page.notifyBitwardenUnlocked("ow***@example.com");
  // When: that confirmation is retained for a tab reload.
  h.socket().receive("awaiting_confirmation", 0, { challenge: challenge() });
  const cached = JSON.parse(confirmationEntries(h.storage!)[0]![1]);
  // Then: vault state and keys are absent; only the code and its exact challenge binding are stored.
  expect(Object.keys(cached).sort()).toEqual([
    "cachedUntil",
    "code",
    "expiresAt",
    "id",
    "revision",
  ]);
  expect(cached.code === "123456").toBe(true);
  h.page.stop();
});

test("the private hosted port injects its envelope and refuses malformed or foreign-revision frames", () => {
  // Given: a live page with its own immutable account revision.
  const h = harness();
  const states: boolean[] = [];
  let frames = 0;
  h.page.hosted.onConnection((value) => states.push(value));
  h.page.hosted.onMessage(() => frames++);
  h.socket().open();
  h.socket().receive("active", 0);
  // When: a private context is requested and owner frames cross the transport boundary.
  h.page.hosted.send({ kind: "context", channel: "untrusted", accountRevision: 99 } as never);
  const sent = h.socket().sent.at(-1) as unknown as {
    channel: string;
    kind: string;
    accountRevision: number;
  };
  const context = {
    channel: "gbb-hosted-v1",
    kind: "context",
    connection: "c.abcdefghijklmnopqrstuv",
    accountRevision: 0,
    receiver: null,
    source: null,
    requests: [],
  };
  for (const frame of [
    context,
    { ...context, accountRevision: 1 },
    { ...context, connection: "invalid" },
  ])
    h.socket().onmessage?.({ data: JSON.stringify(frame) });
  // Then: only validated matching metadata arrives and model-provided envelopes cannot replace the page's.
  expect(
    sent.channel === "gbb-hosted-v1" && sent.kind === "context" && sent.accountRevision === 0,
  ).toBe(true);
  expect(frames).toBe(1);
  h.socket().close();
  expect(states).toEqual([false, true, false]);
  h.page.stop();
});

test("announced hosted requests hide decision-only rows and queue metadata-only notification focus", () => {
  // Given: hosted metadata is announced before its private context arrives.
  const h = harness();
  h.socket().open();
  const id = "r.abcdefghijklmnopqrstuv";
  const request = {
    id,
    website: "https://example.com",
    reason: "Continue task",
    state: "pending",
    createdAt: Date.now(),
    expiresAt: Date.now() + 60_000,
  };
  h.socket().receive("suspended", 0, {
    boundAt: "2026-12-05T00:00:00Z",
    requests: [request],
    hostedRequestIds: [id],
  });
  // When: the notification opens before the owner view subscribes to focus requests.
  h.element("request-focus-status").textContent =
    "This request was already handled or has expired.";
  h.page.focusRequest(id);
  const focused: string[] = [];
  h.page.hosted.onRequestFocus((value) => focused.push(value));
  // Then: focus is delegated once without exposing duplicate legacy Allow buttons or stale-result feedback.
  expect(h.element("requests").hidden).toBe(true);
  expect(h.element("request-list").children).toEqual([]);
  expect(focused[0] === id).toBe(true);
  expect(h.element("request-focus-status").textContent.includes("already handled")).toBe(false);
  expect(h.socket().sent.some(({ type }) => type === "request.decide")).toBe(false);
  // And: malformed hosted identities cannot advance this page's account revision.
  h.socket().receive("active", 7, { hostedRequestIds: ["not-a-request"] });
  expect(h.page.accountRevision()).toBe(0);
  h.page.stop();
});

test.each([
  "not-json",
  JSON.stringify({
    code: "123456",
    id: "abcdefghijklmnopqrstuv",
    revision: 0,
    expiresAt: 1_700_000_120_000,
    cachedUntil: 1_700_000_120_000,
    extra: true,
  }),
])("corrupt tab storage cannot supply a confirmation", async (value) => {
  // Given: previously retained tab data is malformed or contains unapproved fields.
  const storage = new Map([["gbb-confirmation:/pair/s.synthetic-socket-fixture", value]]);
  const h = harness(false, storage);
  h.socket().open();
  // When: valid server metadata asks this tab to recover the code.
  h.socket().receive("opened", 0, { challenge: challenge({ code: null }) });
  await h.copyCode();
  // Then: recovery refuses that data and removes it without producing a diagnostic containing it.
  expect(h.element("challenge-code").textContent === "").toBe(true);
  expect(confirmationEntries(storage).length).toBe(0);
  expect(h.copied.length).toBe(0);
  h.page.stop();
});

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

test("fractional browser timing retains the code without extending its cache deadline", () => {
  // Given: performance.now leaves a fractional millisecond in the remaining code lifetime.
  const values = new Map<string, string>();
  const storage: Storage = {
    get length() {
      return values.size;
    },
    clear: () => values.clear(),
    key: (index) => [...values.keys()][index] ?? null,
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => {
      values.set(key, value);
    },
    removeItem: (key) => {
      values.delete(key);
    },
  };
  const original = challenge({ expiresInMs: 119_999.875 });

  // When: this tab saves the challenge and receives matching metadata after a reload.
  saveConfirmation(storage, "/pair/s.fractional", original, 0, 1_700_000_000_000);
  const restored = restoreConfirmation(
    storage,
    "/pair/s.fractional",
    { ...original, code: null },
    0,
    1_700_000_001_000,
  );

  // Then: the six digits survive, bounded conservatively by the original deadline.
  expect(restored?.code === "123456").toBe(true);
  expect(restored?.expiresInMs).toBe(118_999);
});

test("the private hosted port copies only a public browser fingerprint through the existing owner clipboard action", async () => {
  // Given: the owner's admitted browser and its existing public-metadata copy action.
  const h = harness();
  // When: the hosted card copies a fingerprint or rejects non-fingerprint content.
  await h.page.hosted.copyFingerprint!("a".repeat(64));
  await expect(h.page.hosted.copyFingerprint!("private value")).rejects.toThrow(
    "CLIPBOARD_UNAVAILABLE",
  );
  // Then: only the bounded public fingerprint reaches the clipboard.
  expect(h.copied).toEqual(["a".repeat(64)]);
  h.page.stop();
});

test("connecting expands access settings without undoing a later manual collapse", () => {
  // Given: a connected page whose owner collapsed its access settings.
  const h = harness();
  h.socket().open();
  const settings = h.element("access-settings");
  settings.open = false;
  // When: Bitwarden becomes locally unlocked.
  h.page.notifyBitwardenUnlocked("ku***ex@example.com");
  // Then: the policy choices are visible by default.
  expect(settings.open).toBe(true);
  // And: repeated status updates respect the owner's collapse until another connection begins.
  settings.open = false;
  h.page.notifyBitwardenUnlocked("ku***ex@example.com");
  expect(settings.open).toBe(false);
  h.page.notifyBitwardenLocked();
  h.page.notifyBitwardenUnlocked("ku***ex@example.com");
  expect(settings.open).toBe(true);
  h.page.stop();
});

test("an open page sends its heartbeat poll every 1500 ms, well inside the five-second lease", () => {
  // Given: an access page whose socket has just opened
  const h = harness();
  h.socket().open();
  const polls = () => h.socket().sent.filter(({ type }) => type === "poll").length;
  expect(polls()).toBe(1);

  // When: just under one heartbeat interval passes
  h.advance(1499);

  // Then: no second heartbeat has been sent yet
  expect(polls()).toBe(1);

  // And: the next heartbeat follows at 1500 ms, and again 1500 ms later
  h.advance(1);
  expect(polls()).toBe(2);
  h.advance(1500);
  expect(polls()).toBe(3);
  h.page.stop();
});

test("a hidden-tab-safe worker drives the heartbeat polls, not the page's throttleable timers", () => {
  // Given: an access page whose browser can start the heartbeat worker
  const workers: FakeHeartbeatWorker[] = [];
  const h = harness(false, new Map(), false, workers);
  h.socket().open();
  const polls = () => h.socket().sent.filter(({ type }) => type === "poll").length;

  // Then: the page polls once at open and starts one worker from its own origin at 1500 ms
  expect(polls()).toBe(1);
  expect(workers.map(({ path, posted }) => ({ path, posted }))).toEqual([
    { path: "/pair/heartbeat-worker.js", posted: [{ type: "start", intervalMs: 1500 }] },
  ]);

  // When: page timers would have fired but the worker has not ticked
  h.advance(10_000);

  // Then: no page timer sent a heartbeat
  expect(polls()).toBe(1);

  // And: each worker tick sends exactly one poll over the page's own socket
  workers[0]!.tick();
  workers[0]!.tick();
  expect(polls()).toBe(3);

  // And: the worker is sent nothing but its start request
  expect(workers[0]!.posted).toEqual([{ type: "start", intervalMs: 1500 }]);
  h.page.stop();
  expect(workers[0]!.terminated).toBe(true);
});

test("a closed socket ends its heartbeat worker and the reconnect starts a fresh one", () => {
  // Given: a connected page with a running heartbeat worker
  const workers: FakeHeartbeatWorker[] = [];
  const h = harness(false, new Map(), false, workers);
  h.socket().open();
  const first = h.socket();

  // When: the socket closes
  first.close();

  // Then: the worker is terminated and its late ticks send nothing
  expect(workers[0]!.terminated).toBe(true);
  workers[0]!.tick();
  expect(first.sent.filter(({ type }) => type === "poll").length).toBe(1);

  // And: the reconnected socket gets its own worker that drives its polls
  h.reconnect();
  expect(workers.length).toBe(2);
  workers[1]!.tick();
  expect(h.socket().sent.filter(({ type }) => type === "poll").length).toBe(2);
  h.page.stop();
});

test("a page whose worker cannot start falls back to its own 1500 ms heartbeat timer", () => {
  // Given: an access page whose browser refuses to start the heartbeat worker
  const h = harness(false, new Map(), false, "refused");
  h.socket().open();
  const polls = () => h.socket().sent.filter(({ type }) => type === "poll").length;

  // When: one heartbeat interval passes
  h.advance(1500);

  // Then: the page timer sent the heartbeat
  expect(polls()).toBe(2);
  h.page.stop();
});

test("a worker that fails after starting hands the heartbeat to the page timer", () => {
  // Given: a connected page whose heartbeat worker is running
  const workers: FakeHeartbeatWorker[] = [];
  const h = harness(false, new Map(), false, workers);
  h.socket().open();

  // When: the worker reports an error
  workers[0]!.onerror?.();
  h.advance(1500);

  // Then: the page timer keeps polling every 1500 ms
  expect(h.socket().sent.filter(({ type }) => type === "poll").length).toBe(2);
  expect(workers[0]!.terminated).toBe(true);
  h.page.stop();
});

test("stored approval policies are isolated per room path in IndexedDB and deleted on reset or disconnect", async () => {
  // Given: an in-memory IndexedDB backing store shared across two session paths on the same origin
  const dbStore = new Map<string, unknown>();
  const originalIndexedDB = globalThis.indexedDB;
  globalThis.indexedDB = {
    open() {
      const request: Record<string, unknown> = {};
      queueMicrotask(() => {
        const database = {
          createObjectStore() {},
          close() {},
          transaction() {
            const tx: Record<string, unknown> = {
              objectStore() {
                return {
                  get(key: string) {
                    const read: Record<string, unknown> = { result: dbStore.get(key) };
                    queueMicrotask(() => (read.onsuccess as (() => void) | undefined)?.());
                    return read;
                  },
                  put(value: unknown, key: string) {
                    dbStore.set(key, value);
                    queueMicrotask(() => (tx.oncomplete as (() => void) | undefined)?.());
                  },
                  delete(key: string) {
                    dbStore.delete(key);
                    queueMicrotask(() => (tx.oncomplete as (() => void) | undefined)?.());
                  },
                };
              },
            };
            return tx;
          },
        };
        request.result = database;
        (request.onsuccess as (() => void) | undefined)?.();
      });
      return request;
    },
  } as unknown as IDBFactory;

  try {
    // When: session A receives an active until-disconnect allowance and session B opens a fresh page
    const sessionA = harness(false, new Map(), false, null, "/pair/s.session-alpha");
    sessionA.socket().open();
    const policyA = {
      revision: 3,
      allowance: { kind: "until_disconnect", grantedAtMs: 1_700_000_000_000, expiresAtMs: null },
    };
    sessionA.socket().receive("active", 0, {
      policy: policyA,
      mode: "allow_all_until_disconnect",
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(dbStore.get("/pair/s.session-alpha")).toEqual(policyA);

    const sessionB = harness(false, new Map(), false, null, "/pair/s.session-beta");
    sessionB.socket().open();
    await new Promise((resolve) => setTimeout(resolve, 0));

    // Then: session B does not sync session A's stored allowance
    expect(sessionB.socket().sent.some((frame) => frame.type === "policy.sync")).toBe(false);

    // And: when session A ends (revoked), its IndexedDB policy entry is deleted
    sessionA.socket().receive("revoked", 0, {
      policy: { revision: 4, allowance: null },
      mode: "ask_every_time",
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(dbStore.has("/pair/s.session-alpha")).toBe(false);

    sessionA.page.stop();
    sessionB.page.stop();
  } finally {
    globalThis.indexedDB = originalIndexedDB;
  }
});

test("an owner must approve a separate exact website after a federated sign-in", () => {
  // Given: the owner has a managed identity provider.
  const h = managedBrowser();
  h.page.notifyBitwardenUnlocked("Owner");
  h.socket().receive("active", 7, h.bound);
  h.update();
  const add = h.element("cleanup-add").listeners.get("click")!;
  const origin = h.element("cleanup-origin");
  // When: a URL containing a path or a declined confirmation is offered.
  const count = h.actions().length;
  origin.value = "https://app.other.test/path";
  add();
  origin.value = "https://app.other.test";
  h.confirm(false);
  add();
  expect(h.actions()).toHaveLength(count);
  // Then: only explicit approval of the origin can register the application.
  h.confirm(true);
  add();
  expect(h.actions().at(-1)).toEqual({
    type: "browser.sessions",
    action: "manage",
    website: origin.value,
    ...h.revision,
  });
  h.page.stop();
});

test("approval controls follow room time and a new duration even when the mode stays timed", () => {
  // Given: the owner's clock trails a one-hour grant by a quarter second
  const h = harness();
  const socket = h.socket();
  socket.open();
  const grantedAtMs = Date.now() + 250;
  const timed = (revision: number, duration: number, elapsed: number) =>
    socket.receive("active", 0, {
      policyAsOfMs: grantedAtMs + elapsed,
      mode: "allow_all_timed",
      policy: {
        revision,
        allowance: { kind: "timed", grantedAtMs, expiresAtMs: grantedAtMs + duration },
      },
    });

  // When: the first confirmation arrives
  timed(1, 3600000, 0);

  // Then: the browser immediately shows the actual allowance
  expect(h.element("mode-timed").checked).toBe(true);
  expect(h.element("mode-ask").checked).toBe(false);
  expect(h.element("duration-1-hour").checked).toBe(true);
  expect(h.element("stop-allowance").hidden).toBe(false);

  // And: a second copy switches to one day without changing the mode
  timed(2, 86400000, 1000);
  expect(h.element("duration-1-hour").checked).toBe(false);
  expect(h.element("duration-1-day").checked).toBe(true);

  // And: switching to indefinite access clears all durations and shows the warning
  socket.receive("active", 0, {
    mode: "allow_all_until_disconnect",
    policyAsOfMs: grantedAtMs + 2000,
    policy: {
      revision: 3,
      allowance: { kind: "until_disconnect", grantedAtMs, expiresAtMs: null },
    },
  });
  expect(h.element("mode-until").checked).toBe(true);
  expect(h.element("duration-1-day").checked).toBe(false);
  expect(h.element("durations").hidden).toBe(true);
  expect(h.element("until-warning").hidden).toBe(false);
  h.page.stop();
});

test("routine setup is private to the current source and clears both inputs on submission", () => {
  // Given: an access page with a pending routine
  const h = managedBrowser();
  const id = crypto.randomUUID();
  h.update({ routine: { id, state: "setup_required" } });
  expect(h.element("routine-panel").hidden).toBe(false);
  expect(h.element("routine-id").textContent).toBe(id);
  const url = "https://api2.cursor.sh/automations/webhook/" + id;
  const key = "synthetic-private-sender";
  h.element("routine-url").value = url;
  h.element("routine-key").value = key;

  // When: the owner chooses verification
  h.element("routine-connect").listeners.get("click")?.();

  // Then: only a scoped owner command carries the private configuration
  expect(h.actions().at(-1)).toEqual({
    type: "browser.sessions",
    action: "routine.connect",
    id,
    url,
    key,
    ...h.revision,
  });
  expect(h.element("routine-url").value + h.element("routine-key").value).toBe("");
  // And: removal hides the controls
  h.update();
  expect(h.element("routine-panel").hidden).toBe(true);
  h.page.stop();
});
