import { expect, test } from "bun:test";

import { wireNotificationWorker } from "../pairing-app/notification-worker.ts";
import { wireNotifications } from "../pairing-app/notifications.ts";
import { resumeDestination, wireResumePage } from "../pairing-app/resume.ts";

const token = "abcdefghijklmnopqrstuv";
const path = `/pair/s.${token}`;

async function settle() {
  for (let index = 0; index < 30; index++) await Promise.resolve();
}

function clientHarness(
  options: {
    unsupported?: boolean;
    apple?: boolean;
    permission?: NotificationPermission;
    stalledSetup?: "registration" | "subscription lookup" | "subscription";
  } = {},
) {
  class Element {
    hidden = false;
    disabled = false;
    textContent = "";
    readonly listeners = new Map<string, () => unknown>();
    addEventListener(type: string, callback: () => unknown) {
      this.listeners.set(type, callback);
    }
  }
  const elements = new Map(
    [
      "notification-panel",
      "notification-button",
      "notification-status",
      "notification-install",
    ].map((id) => [id, new Element()]),
  );
  let stateListener: (state: "active" | "opened" | "suspended" | "revoked") => void = () => {};
  let resetListener = () => {};
  let revision = 0;
  let enabled = false;
  let prompts = 0;
  let subscriptions = 0;
  let permission: Promise<NotificationPermission> = Promise.resolve("granted");
  const requests: Array<{ method: string; body: Record<string, unknown> | null }> = [];
  const publicKey = btoa(String.fromCharCode(4, ...new Uint8Array(64).fill(1)));
  const subscription = {
    endpoint: "https://push.example.invalid/synthetic",
    toJSON: () => ({
      endpoint: "https://push.example.invalid/synthetic",
      expirationTime: null,
      keys: { p256dh: "synthetic-key", auth: "synthetic-auth" },
    }),
  };
  const active = { scriptURL: "https://gbb.salir.one/pair/sw.js" };
  let releaseSetup!: () => void;
  const setupPause = new Promise<void>((resolve) => {
    releaseSetup = resolve;
  });
  const registration = {
    active,
    pushManager: {
      getSubscription: async () => {
        if (options.stalledSetup === "subscription lookup") await setupPause;
        return null;
      },
      subscribe: async () => {
        subscriptions++;
        if (options.stalledSetup === "subscription") await setupPause;
        return subscription;
      },
    },
  };
  let message: (event: MessageEvent) => void = () => {};
  const focus: string[] = [];
  let now = 0;
  let timerId = 0;
  const timers = new Map<number, { deadline: number; callback: () => void }>();
  const browser = {
    isSecureContext: true,
    location: { pathname: path, origin: "https://gbb.salir.one", hash: "" },
    history: { replaceState: () => {} },
    document: { getElementById: (id: string) => elements.get(id) ?? null },
    navigator: {
      userAgent: options.apple ? "iPhone" : "Chrome",
      maxTouchPoints: 0,
      serviceWorker: {
        controller: active,
        ready: Promise.resolve(registration),
        register: async () => {
          if (options.stalledSetup === "registration") await setupPause;
          return registration;
        },
        addEventListener: (_type: string, callback: typeof message) => {
          message = callback;
        },
      },
    },
    Notification: {
      permission: options.permission ?? "default",
      requestPermission: () => {
        prompts++;
        return permission;
      },
    },
    ...(options.unsupported ? {} : { PushManager: class {} }),
    atob,
    setTimeout: (callback: () => void, delay: number) => {
      const id = ++timerId;
      timers.set(id, { deadline: now + delay, callback });
      return id;
    },
    clearTimeout: (id: number) => {
      timers.delete(id);
    },
    matchMedia: () => ({ matches: false }),
    fetch: async (_url: string, init?: RequestInit) => {
      const method = init?.method ?? "GET";
      requests.push({ method, body: init?.body ? JSON.parse(String(init.body)) : null });
      if (method === "POST") enabled = true;
      if (method === "DELETE") enabled = false;
      return Response.json({ available: true, enabled, publicKey, accountRevision: revision });
    },
  } as unknown as Window;
  if (options.unsupported) Reflect.deleteProperty(browser, "Notification");
  wireNotifications(
    {
      onState: (listener) => {
        stateListener = listener;
      },
      onAccountReset: (listener) => {
        resetListener = listener;
      },
      accountRevision: () => revision,
      focusRequest: (id) => focus.push(id),
    },
    browser,
  );
  return {
    elements,
    requests,
    focus,
    active,
    browser,
    prompts: () => prompts,
    subscriptions: () => subscriptions,
    releaseSetup,
    advance(milliseconds: number) {
      now += milliseconds;
      for (const [id, timer] of timers) {
        if (timer.deadline <= now) {
          timers.delete(id);
          timer.callback();
        }
      }
    },
    setPermission: (value: Promise<NotificationPermission>) => {
      permission = value;
    },
    state: (value: "active" | "opened" | "suspended" | "revoked") => stateListener(value),
    reset() {
      revision++;
      resetListener();
    },
    message: (source: unknown, data: unknown) => message({ source, data } as MessageEvent),
    click: () => elements.get("notification-button")!.listeners.get("click")?.(),
  };
}

test("notifications require a bound page and an explicit opt-in, sending only subscription fields", async () => {
  // Given: a bound owner page whose browser has not granted notification permission.
  const h = clientHarness();
  h.state("suspended");
  await settle();
  expect(h.prompts()).toBe(0);

  // When: the owner chooses Enable notifications.
  await h.click();
  await settle();

  // Then: consent is requested once and only the narrow subscription shape leaves the browser.
  expect(h.prompts()).toBe(1);
  expect(h.subscriptions()).toBe(1);
  const posted = h.requests.find((request) => request.method === "POST")!.body!;
  expect(Object.keys(posted).sort()).toEqual(["accountRevision", "subscription"]);
  expect(Object.keys(posted.subscription as object).sort()).toEqual(["endpoint", "keys"]);
  expect(Object.keys((posted.subscription as { keys: object }).keys).sort()).toEqual([
    "auth",
    "p256dh",
  ]);
  expect(h.elements.get("notification-status")!.textContent).toBe(
    "Notifications are enabled for this access page.",
  );
});

test.each(["registration", "subscription lookup", "subscription"] as const)(
  "stalled notification %s releases the busy UI at the original eight-second bound",
  async (stalledSetup) => {
    // Given: an owner explicitly enables notifications but browser setup never completes.
    const h = clientHarness({ stalledSetup });
    h.state("active");
    await settle();
    const enabling = h.click();
    await settle();
    const button = h.elements.get("notification-button")!;
    expect(button.disabled).toBe(true);
    expect(h.prompts()).toBe(1);

    // When: the unchanged eight-second setup limit is reached.
    h.advance(7999);
    await settle();
    expect(button.disabled).toBe(true);
    h.advance(1);
    await settle();

    // Then: the owner can try again without waiting indefinitely or sending a room registration.
    expect(button.disabled).toBe(false);
    expect(h.elements.get("notification-status")!.textContent).toBe(
      "Notifications could not be updated. Try again.",
    );
    await enabling;
    expect(h.requests.some((request) => request.method !== "GET")).toBe(false);

    // And: even if the timed-out browser operation later resolves, it cannot register the room.
    h.releaseSetup();
    await settle();
    expect(h.requests.some((request) => request.method !== "GET")).toBe(false);
    expect(h.prompts()).toBe(1);
  },
);

test("failed notification settings offer an explicit retry before a separate Enable permission gesture", async () => {
  // Given: the first settings request fails while an admitted page is bound.
  const h = clientHarness();
  const healthyFetch = h.browser.fetch;
  let requests = 0;
  h.browser.fetch = async (...args) => {
    requests++;
    if (requests === 1) throw new Error("Unavailable");
    return healthyFetch(...args);
  };
  h.state("active");
  await settle();
  const button = h.elements.get("notification-button")!;
  expect(button.disabled).toBe(false);
  expect(button.textContent).toBe("Retry notification setup");

  // When: repeated room snapshots arrive, then the owner explicitly retries setup.
  h.state("active");
  h.state("active");
  expect(requests).toBe(1);
  await h.click();
  await settle();

  // Then: settings recover without prompting or subscribing, ready for a separate Enable action.
  expect(requests).toBe(2);
  expect(button.disabled).toBe(false);
  expect(button.textContent).toBe("Enable notifications");
  expect(h.prompts()).toBe(0);
  expect(h.subscriptions()).toBe(0);
  expect(h.requests.some((request) => request.method !== "GET")).toBe(false);

  // And: only the later Enable gesture requests permission and registers this room.
  await h.click();
  expect(h.prompts()).toBe(1);
  expect(h.subscriptions()).toBe(1);
  expect(h.requests.filter((request) => request.method === "POST")).toHaveLength(1);
});

test.each(["reset", "revocation"])(
  "a notification-settings retry cannot update the page after account %s",
  async (ending) => {
    // Given: an explicit retry remains in flight after an initial settings failure.
    const h = clientHarness();
    const healthyFetch = h.browser.fetch;
    let requests = 0;
    let finish!: (response: Response) => void;
    h.browser.fetch = async (...args) => {
      requests++;
      if (requests === 1) throw new Error("Unavailable");
      if (requests === 2)
        return new Promise<Response>((resolve) => {
          finish = resolve;
        });
      return healthyFetch(...args);
    };
    h.state("active");
    await settle();
    const button = h.elements.get("notification-button")!;
    expect(button.disabled).toBe(false);
    const retrying = h.click();
    expect(button.disabled).toBe(true);
    expect(requests).toBe(2);

    // When: the account is reset or revoked before the old settings response arrives.
    if (ending === "reset") {
      h.reset();
      h.state("suspended");
    } else h.state("revoked");
    await settle();
    finish(
      Response.json({ available: true, enabled: true, publicKey: "old-key", accountRevision: 0 }),
    );
    await retrying;
    await settle();

    // Then: old settings cannot enable notifications or trigger consent in the current account.
    expect(button.textContent).toBe("Enable notifications");
    expect(button.disabled).toBe(ending === "revocation");
    expect(h.elements.get("notification-panel")!.hidden).toBe(ending === "revocation");
    expect(h.prompts()).toBe(0);
    expect(h.subscriptions()).toBe(0);
    expect(h.requests.some((request) => request.method !== "GET")).toBe(false);
  },
);

test("an iPhone browser tab explains Home Screen installation even without notification APIs", () => {
  // Given: ordinary iPhone Safari has neither Notification nor PushManager in this tab.
  const h = clientHarness({ apple: true, unsupported: true });

  // When: the completed room becomes available in that tab.
  h.state("suspended");

  // Then: the owner gets the actionable Home Screen prerequisite instead of generic unsupported advice.
  expect(h.elements.get("notification-status")!.textContent).toBe(
    "Open this site from your Home Screen to enable notifications.",
  );
  expect(h.elements.get("notification-install")!.hidden).toBe(false);
  expect(h.elements.get("notification-button")!.disabled).toBe(true);
  expect(h.prompts()).toBe(0);
  expect(h.requests).toHaveLength(0);
});

test("an account reset fences an in-flight permission grant and untrusted worker messages", async () => {
  // Given: permission is still pending for the old account revision.
  const h = clientHarness();
  let grant!: (value: NotificationPermission) => void;
  h.setPermission(
    new Promise((resolve) => {
      grant = resolve;
    }),
  );
  h.state("active");
  await settle();
  const clicking = h.click();

  // When: the account disconnects before the permission response completes.
  h.reset();
  grant("granted");
  await clicking;
  await settle();

  // Then: it creates no subscription and cannot send an old account registration.
  expect(h.subscriptions()).toBe(0);
  expect(h.requests.some((request) => request.method === "POST")).toBe(false);
  h.message({}, { channel: "gbb.notifications", requestId: `r.${token}` });
  expect(h.focus).toHaveLength(0);
});

test("room Disable does not unsubscribe a shared browser subscription", async () => {
  // Given: notifications have been enabled for this room.
  const h = clientHarness();
  h.state("active");
  await settle();
  await h.click();
  // When: the owner disables this room, then a trusted worker requests focus.
  await h.click();
  h.message(h.active, { channel: "gbb.notifications", requestId: `r.${token}` });
  h.message(h.active, { channel: "gbb.notifications", requestId: `r.${token}` });
  // Then: only the room registration is removed, and duplicate focus hints are consumed once.
  expect(h.requests.filter((request) => request.method === "DELETE")).toHaveLength(1);
  expect(h.subscriptions()).toBe(1);
  expect(h.focus).toHaveLength(1);
  expect(h.elements.get("notification-status")!.textContent).toBe(
    "Notifications are disabled for this access page.",
  );
});

test("unsupported, denied and iPhone installation states never prompt automatically", async () => {
  // Given: browsers cannot currently enable this feature for different reasons.
  for (const options of [
    { unsupported: true },
    { apple: true },
    { permission: "denied" as const },
  ]) {
    const h = clientHarness(options);
    // When: a bound connection appears.
    h.state("suspended");
    await settle();
    // Then: a fixed explanation is shown without a permission prompt or subscription.
    expect(h.elements.get("notification-button")!.disabled).toBe(true);
    expect(h.elements.get("notification-status")!.textContent.length > 0).toBe(true);
    expect(h.prompts()).toBe(0);
    expect(h.subscriptions()).toBe(0);
  }
});

test("notification request fragments are focused only once after the room is bound", async () => {
  // Given: a notification opened a fresh page with an opaque request hint.
  const h = clientHarness({ unsupported: true });
  h.browser.location.hash = `#request-r.${token}`;
  // When: confirmed room state arrives even without notification API support in this tab.
  h.state("opened");
  expect(h.focus).toHaveLength(0);
  h.state("suspended");
  h.state("active");
  // Then: the hint is consumed once and cannot authorize anything itself.
  expect(h.focus).toHaveLength(1);
});

test.each(["without initial revision sync", "with initial revision sync"])(
  "a trusted notification hint waits for the first bound state %s",
  (revisionCase) => {
    // Given: a reloading admitted tab has not received its first room snapshot.
    const h = clientHarness();
    const hint = { channel: "gbb.notifications", requestId: `r.${token}` };

    // When: its trusted worker requests focus before the socket reports a bound state.
    h.message(h.active, hint);
    if (revisionCase === "with initial revision sync") h.reset();
    expect(h.focus).toHaveLength(0);
    h.state("suspended");

    // Then: initial revision synchronization preserves the hint without requiring another message.
    expect(h.focus).toEqual([`r.${token}`]);

    // And: repeated worker hints or later active state cannot focus it twice.
    h.message(h.active, hint);
    h.state("active");
    expect(h.focus).toHaveLength(1);
  },
);

test("a real account reset after the first opened snapshot drops a queued notification hint", () => {
  // Given: the admitted tab has received an opened room snapshot and a trusted hint.
  const h = clientHarness();
  h.state("opened");
  h.message(h.active, { channel: "gbb.notifications", requestId: `r.${token}` });

  // When: the account is reset before another binding becomes available.
  h.reset();
  h.state("suspended");

  // Then: a hint from the old account cannot select a decision on the new binding.
  expect(h.focus).toHaveLength(0);
});

test("terminal revocation drops a queued trusted hint and refuses further hints", () => {
  // Given: a trusted hint arrived before the room's first bound snapshot.
  const h = clientHarness();
  const hint = { channel: "gbb.notifications", requestId: `r.${token}` };
  h.message(h.active, hint);

  // When: the room reports terminal revocation before the request can be selected.
  h.state("revoked");
  h.message(h.active, hint);
  h.state("suspended");

  // Then: neither a queued nor a post-revocation hint can revive the old focus intent.
  expect(h.focus).toHaveLength(0);
});

test("refused permission and malformed server settings reveal only fixed status text", async () => {
  // Given: consent is refused and server responses may contain unexpected metadata.
  const h = clientHarness();
  h.state("active");
  await settle();
  h.setPermission(Promise.resolve("denied"));
  // When: the owner tries to enable notifications.
  await h.click();
  // Then: no subscription is registered and provider diagnostics are not rendered.
  expect(h.subscriptions()).toBe(0);
  expect(h.elements.get("notification-status")!.textContent).toBe(
    "Notifications are blocked in browser settings.",
  );
  h.browser.fetch = async () => Response.json({ unexpected: "private provider details" });
  h.state("suspended");
  await settle();
  expect(h.elements.get("notification-status")!.textContent).toBe(
    "Notification settings could not be reached. Try again.",
  );
});

test("resume accepts only explicit same-origin bootstrap and invitation links", () => {
  // Given: resume runs without a browser's prior page storage.
  const origin = "https://gbb.salir.one";
  // When: the owner supplies a setup or invitation link.
  expect(resumeDestination(`${origin}/pair/b.${token}`, origin)).toBe(`/pair/b.${token}`);
  expect(resumeDestination(`${origin}/pair/join/${token}`, origin)).toBe(`/pair/join/${token}`);
  // Then: neither a direct session address nor a cross-origin or decorated link bypasses admission.
  for (const value of [
    `${origin}${path}`,
    `https://other.invalid/pair/join/${token}`,
    `${origin}/pair/join/${token}?next=x`,
    `${origin}/pair/join/${token}#x`,
    `https://owner@gbb.salir.one/pair/join/${token}`,
  ]) {
    expect(resumeDestination(value, origin)).toBeNull();
  }
});

test("resume reads the clipboard only on request and navigation still requires form submission", async () => {
  // Given: the neutral page has no stored owner address and no automatic clipboard access.
  const callbacks = new Map<string, (event: { preventDefault(): void }) => void>();
  const input = { value: "" };
  const status = { textContent: "" };
  const pasted = {
    hidden: true,
    addEventListener: (_type: string, handler: () => void) => callbacks.set("paste", handler),
  };
  const form = {
    addEventListener: (_type: string, handler: (event: { preventDefault(): void }) => void) =>
      callbacks.set("submit", handler),
  };
  const elements: Record<string, unknown> = {
    "resume-form": form,
    "resume-link": input,
    "resume-status": status,
    "resume-paste": pasted,
  };
  let reads = 0;
  let clipboard = `https://gbb.salir.one/pair/join/${token}`;
  const navigated: string[] = [];
  wireResumePage({
    document: { getElementById: (id: string) => elements[id] ?? null },
    location: { origin: "https://gbb.salir.one", assign: (value: string) => navigated.push(value) },
    navigator: {
      clipboard: {
        readText: async () => {
          reads++;
          return clipboard;
        },
      },
    },
  } as unknown as Window);
  expect(reads).toBe(0);
  // When: the owner pastes a valid invitation and submits it explicitly.
  callbacks.get("paste")!({ preventDefault() {} });
  await settle();
  expect(reads).toBe(1);
  expect(navigated).toHaveLength(0);
  callbacks.get("submit")!({ preventDefault() {} });
  // Then: only the invitation route opens and its input is removed from the field.
  expect(navigated).toEqual([`/pair/join/${token}`]);
  expect(input.value).toBe("");
  clipboard = `https://gbb.salir.one${path}`;
  callbacks.get("paste")!({ preventDefault() {} });
  await settle();
  callbacks.get("submit")!({ preventDefault() {} });
  expect(navigated).toHaveLength(1);
  expect(status.textContent).toBe("Paste a current pairing or invitation link from this site.");
});

test("synthetic push contains only an intent and click resolution selects an admitted owner window", async () => {
  // Given: a synthetic service-worker host and a fresh same-origin intent resolution.
  const listeners = new Map<string, (event: unknown) => void>();
  const notifications: Array<{ title: string; options: Record<string, unknown> }> = [];
  const messages: unknown[] = [];
  const opened: string[] = [];
  let focused = 0;
  const host = {
    location: { origin: "https://gbb.salir.one" },
    registration: {
      showNotification: async (title: string, options: Record<string, unknown>) => {
        notifications.push({ title, options });
      },
    },
    clients: {
      claim: async () => {},
      matchAll: async () => [
        {
          url: `https://gbb.salir.one${path}`,
          focus: async () => {
            focused++;
          },
          postMessage: (value: unknown) => messages.push(value),
        },
      ],
      openWindow: async (value: string) => {
        opened.push(value);
      },
    },
    skipWaiting: async () => {},
    fetch: async () => Response.json({ path, requestId: `r.${token}` }),
    addEventListener: (type: string, callback: (event: unknown) => void) =>
      listeners.set(type, callback),
  };
  wireNotificationWorker(host);
  let pending: Promise<unknown> = Promise.resolve();
  const waitUntil = (work: Promise<unknown>) => {
    pending = work;
  };
  listeners.get("install")!({ waitUntil });
  await pending;
  listeners.get("activate")!({ waitUntil });
  await pending;

  // When: a push arrives and the owner clicks the generic notification.
  listeners.get("push")!({ data: { json: () => ({ v: 1, intent: token }) }, waitUntil });
  await pending;
  expect(notifications).toHaveLength(1);
  expect(Object.keys(notifications[0]!.options.data as object)).toEqual(["intent"]);
  listeners.get("notificationclick")!({
    notification: { data: { intent: token }, close() {} },
    waitUntil,
  });
  await pending;

  // Then: only the validated owner window is focused, with an opaque request hint and no cached vault route.
  expect(focused).toBe(1);
  expect(messages).toEqual([{ channel: "gbb.notifications", requestId: `r.${token}` }]);
  expect(opened).toHaveLength(0);
  expect(listeners.has("fetch")).toBe(false);
});

test("synthetic clicks open only a validated owner path or neutral resume and invalid pushes stay silent", async () => {
  // Given: there is no existing owner window and resolution may be refused or malformed.
  const listeners = new Map<string, (event: unknown) => void>();
  const opened: string[] = [];
  let reply: Response | Error = Response.json({ path, requestId: `r.${token}` });
  let notices = 0;
  wireNotificationWorker({
    location: { origin: "https://gbb.salir.one" },
    registration: {
      showNotification: async () => {
        notices++;
      },
    },
    clients: {
      claim: async () => {},
      matchAll: async () => [],
      openWindow: async (url) => {
        opened.push(url);
      },
    },
    skipWaiting: async () => {},
    fetch: async (_url, init) => {
      expect(init?.credentials).toBe("same-origin");
      expect(init?.redirect).toBe("error");
      if (reply instanceof Error) throw reply;
      return reply;
    },
    addEventListener: (type, callback) => listeners.set(type, callback),
  });
  let pending: Promise<unknown> = Promise.resolve();
  const waitUntil = (work: Promise<unknown>) => {
    pending = work;
  };
  const click = async () => {
    listeners.get("notificationclick")!({
      notification: { data: { intent: token }, close() {} },
      waitUntil,
    });
    await pending;
  };
  // When: a fresh intent resolves correctly.
  await click();
  // Then: a new page receives only its opaque request fragment.
  expect(opened.pop()).toBe(path + `#request-r.${token}`);
  for (const value of [
    Response.json({ path: "https://other.invalid", requestId: `r.${token}` }),
    Response.json({ path, requestId: "invalid" }),
    new Response(null, { status: 410 }),
    new Error("private provider detail"),
  ]) {
    reply = value;
    await click();
    expect(opened.pop()).toBe("/pair/resume");
  }
  // And: extra fields, invalid intents and malformed JSON never become notifications.
  for (const value of [
    { v: 1, intent: token, extra: true },
    { v: 2, intent: token },
    { v: 1, intent: "invalid" },
  ]) {
    listeners.get("push")!({ data: { json: () => value }, waitUntil });
    await pending;
  }
  listeners.get("push")!({
    data: {
      json: () => {
        throw new Error("invalid");
      },
    },
    waitUntil,
  });
  await pending;
  expect(notices).toBe(0);
});

test.each(["focus", "message"])(
  "a validated notification opens its exact owner page when the existing window loses %s",
  async (failure) => {
    // Given: intent resolution selected an admitted owner page, but its window is being discarded.
    const listeners = new Map<string, (event: unknown) => void>();
    const opened: string[] = [];
    const messages: unknown[] = [];
    wireNotificationWorker({
      location: { origin: "https://gbb.salir.one" },
      registration: { showNotification: async () => {} },
      clients: {
        claim: async () => {},
        matchAll: async () => [
          {
            url: `https://gbb.salir.one${path}`,
            focus: async () => {
              if (failure === "focus") throw new Error("Window closed");
            },
            postMessage: (value: unknown) => {
              if (failure === "message") throw new Error("Window discarded");
              messages.push(value);
            },
          },
        ],
        openWindow: async (url) => {
          opened.push(url);
        },
      },
      skipWaiting: async () => {},
      fetch: async () => Response.json({ path, requestId: `r.${token}` }),
      addEventListener: (type, callback) => listeners.set(type, callback),
    });
    let pending: Promise<unknown> = Promise.resolve();

    // When: the owner clicks the generic notification while that window fails.
    listeners.get("notificationclick")!({
      notification: { data: { intent: token }, close() {} },
      waitUntil: (work: Promise<unknown>) => {
        pending = work;
      },
    });
    await pending;

    // Then: the validated owner path and opaque request hint open without choosing a different room.
    expect(opened).toEqual([path + `#request-r.${token}`]);
    expect(messages).toHaveLength(0);
  },
);
