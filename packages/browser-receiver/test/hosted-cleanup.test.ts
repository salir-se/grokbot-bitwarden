import { expect, test } from "bun:test";

import { type CleanupEntry, installHostedCleanup, WebsiteCleanup } from "../src/hosted-cleanup.ts";

const site = "https://login.example.test";
const day = 86400000;
function setup() {
  let clock = 100;
  const ticket = {
    website: site,
    token: crypto.randomUUID(),
    expiresAt: clock + day,
  };
  let rows: CleanupEntry[] = [];
  const events: string[] = [];
  let online = true,
    pending = false,
    fail = false,
    stalled = false;
  let tabs = [
    { id: 1, url: site + "/path" },
    { id: 2, url: "https://another.test" },
    { id: 3, url: "https://sibling.example.test" },
  ];
  const chrome = {
    tabs: {
      query: async () => tabs,
      remove: async (ids: number[]) => {
        events.push("close");
        if (!stalled) tabs = tabs.filter((tab) => !ids.includes(tab.id));
      },
    },
    browsingData: {
      remove: async (options: unknown, types: unknown) => {
        events.push("remove");
        expect(options).toEqual({ origins: [site], since: 0 });
        expect(types).toEqual({
          cache: true,
          cookies: true,
          localStorage: true,
          indexedDB: true,
          fileSystems: true,
          serviceWorkers: true,
          cacheStorage: true,
          webSQL: true,
        });
        if (fail) throw Error();
      },
    },
  };
  const storage = {
    read: async () => structuredClone(rows),
    write: async (next: CleanupEntry[]) => {
      rows = structuredClone(next);
    },
  };
  const create = () =>
    new WebsiteCleanup(
      chrome,
      "https://gbb.salir.one",
      storage,
      () => clock,
      async (token, action) => {
        expect(token).toBe(ticket.token);
        events.push(action);
        if (!online) return "unavailable";
        if (action === "request") pending = true;
        return action === "cleared" ? "cleared" : pending ? "pending" : "scheduled";
      },
    );
  const manager = create();
  const fill = () =>
    manager.guard(ticket, async () => {
      events.push("input");
      return rows[0]?.expiresAt;
    });
  return {
    chrome,
    ticket,
    manager,
    create,
    fill,
    events,
    storage,
    rows: () => rows,
    tabs: () => tabs,
    now: (n: number) => (clock = n),
    disconnect: () => (online = false),
    reconnect: () => (online = true),
    force: () => (pending = true),
    failure: (b: boolean) => (fail = b),
    stalled: (b: boolean) => (stalled = b),
  };
}
test("a second login step and worker restart cannot renew a site's original deadline", async () => {
  // Given: account input already has a durable deadline when dispatched.
  const s = setup();
  expect(await s.fill()).toBe(day + 100);
  s.now(day + 99);
  s.ticket.expiresAt += day - 1;
  expect(await s.fill()).toBe(day + 100);
  await s.manager.sweep();
  expect(s.events).not.toContain("remove");

  // When: the worker restarts at the deadline with no network.
  s.disconnect();
  s.now(day + 100);
  await s.create().sweep();

  // Then: only the managed origin's tabs close before deletion, even without acknowledgement.
  expect(s.tabs().map((t) => t.id)).toEqual([2, 3]);
  expect(s.events.indexOf("close")).toBeLessThan(s.events.indexOf("remove"));
  expect(s.rows()[0]?.state).toBe("cleared");
  await expect(s.fill()).rejects.toThrow();

  // And: recovery only retries the acknowledgement, never a later user's data.
  s.reconnect();
  await s.create().sweep();
  expect(s.rows()).toEqual([]);
  expect(s.events.filter((e) => e === "remove")).toHaveLength(1);
});

test("forced cleanup refuses a late login and retries failed removal after a restart", async () => {
  // Given: the owner withdraws access while a website session still has time left.
  const s = setup();
  await s.fill();
  s.force();
  s.failure(true);
  // When: an in-flight delivery arrives after withdrawal.
  await expect(s.fill()).rejects.toThrow();
  await s.manager.sweep();

  // Then: no more input is sent and no success is claimed.
  expect(s.events.filter((e) => e === "input")).toHaveLength(1);
  expect(s.events).toContain("failed");
  expect(s.events).not.toContain("cleared");
  expect(s.rows()[0]?.state).toBe("pending");

  // And: successful retry is acknowledged only after Chrome finishes deletion.
  s.failure(false);
  await s.create().sweep();
  expect(s.events.slice(-2)).toEqual(["remove", "cleared"]);
  expect(s.rows()).toEqual([]);
});
test("popup cannot request arbitrary deletions or expose a cleanup capability", async () => {
  // Given: a popup in the managed browser and one tracked session.
  const s = setup();
  await s.fill();
  const visible = await s.manager.list();
  expect(visible).toEqual([
    {
      website: site,
      domain: "example.test",
      expiresAt: 100 + day,
      state: "scheduled",
    },
  ]);
  // When: an unknown site or an old popup asks for cleanup.
  await expect(s.manager.request("https://other.test", 100 + day)).rejects.toThrow();
  await expect(s.manager.request(site, 100)).rejects.toThrow();
  // Then: there is no deletion or server notification.
  expect(s.events).toEqual(["poll", "register", "input"]);

  // When: the current site is selected but a tab remains open.
  s.stalled(true);
  await s.manager.request(site, day + 100);
  // Then: remote access is withdrawn but no final cleanup receipt is sent.
  expect(s.events).toContain("request");
  expect(s.events).not.toContain("cleared");
  expect(s.rows()[0]?.state).toBe("pending");
});

test("invalid cleanup authority, service cookies and failed storage cannot permit input", async () => {
  // Given: a fresh browser with no outstanding authorizations.
  const s = setup();
  const effect = async () => s.events.push("input");
  // When: a noncanonical, service-related, expired or overlong ticket is supplied.
  for (const bad of [
    { website: "https://salir.one" },
    { website: "https://a.salir.one" },
    { website: site + "/" },
    { website: "http://example.test" },
    { token: "wrong" },
    { expiresAt: 100 },
    { expiresAt: day + 101 },
  ]) {
    await expect(s.manager.guard({ ...s.ticket, ...bad }, effect)).rejects.toThrow();
  }
  // And: the valid ticket cannot be persisted.
  s.storage.write = async () => {
    throw Error();
  };
  await expect(s.fill()).rejects.toThrow();
  // Then: no managed credential effect occurs and no browser data is erased.
  expect(s.events).not.toContain("input");
  expect(s.events).not.toContain("remove");
  expect(s.rows()).toEqual([]);
});
test("a previous owner cannot be handed a new session before cleanup is complete", async () => {
  // Given: a prior account still has a managed website.
  const s = setup();
  await s.fill();
  const effect = async () => s.events.push("later");
  // When: a new account requests input on the old site without its original cleanup ticket.
  await expect(
    s.manager.guard({ ...s.ticket, token: crypto.randomUUID() }, effect),
  ).rejects.toThrow();
  await expect(s.manager.guardUnmanaged(site, effect)).rejects.toThrow();
  // And: a new step targets the same cookie scope while deletion is awaiting retry.
  s.force();
  s.failure(true);
  await s.manager.sweep();
  await expect(s.manager.guardUnmanaged("https://billing.example.test", effect)).rejects.toThrow();
  await expect(
    s.manager.guard(
      {
        ...s.ticket,
        website: "https://billing.example.test",
        token: crypto.randomUUID(),
      },
      effect,
    ),
  ).rejects.toThrow();
  // Then: unrelated work remains possible and later input on the blocked site is refused.
  expect(s.events).not.toContain("later");
  expect(await s.manager.guardUnmanaged("https://another.test", async () => true)).toBe(true);
});

test("an offline receipt is retired after the server's cleanup window", async () => {
  // Given: the website was cleared on time but the browser went offline.
  const s = setup();
  await s.fill();
  s.disconnect();
  s.now(day + 100);
  await s.manager.sweep();
  expect(s.rows()).toHaveLength(1);
  // When: the server has already expired the detached cleanup capability.
  s.now(3 * day + 100);
  await s.create().sweep();
  // Then: completed records expire without repeat deletion.
  expect(s.rows()).toHaveLength(0);
  expect(s.events.filter((e) => e === "remove")).toHaveLength(1);
});

test("only the extension popup can initiate cleanup and alarms recover unsent acknowledgements", async () => {
  // Given: Chrome has restarted and its only persistent state is the managed origin journal.
  const s = setup();
  const host = "https://gbb.salir.one";
  const popup = { id: "receiver", url: "chrome-extension://receiver/popup.html" };
  type Browser = Parameters<typeof installHostedCleanup>[0];
  let message!: Parameters<Browser["runtime"]["onMessage"]["addListener"]>[0],
    startup!: () => void,
    ring!: (alarm: { name: string }) => void;
  const alarms: string[] = [];
  const chrome = {
    ...s.chrome,
    runtime: {
      id: popup.id,
      getURL: (path: string) => "chrome-extension://receiver/" + path,
      onMessage: {
        addListener: (fn) => {
          message = fn;
        },
      },
      onStartup: {
        addListener: (fn) => {
          startup = fn;
        },
      },
      onInstalled: { addListener: () => {} },
    },
    alarms: {
      create: (name) => {
        alarms.push(name);
      },
      onAlarm: {
        addListener: (fn) => {
          ring = fn;
        },
      },
    },
  } satisfies Browser;
  let offline = false;
  const cleanup = installHostedCleanup(chrome, host, s.storage, async (url, options) => {
    expect(url).toBe(host + "/pair/receiver-cleanup");
    expect(options).toMatchObject({
      method: "POST",
      credentials: "omit",
      redirect: "error",
      cache: "no-store",
    });
    const body = JSON.parse(String(options.body));
    expect(Object.keys(body).sort()).toEqual(["action", "token"]);
    expect(body.token === s.ticket.token).toBe(true);
    if (offline) throw Error();
    return Response.json({ state: body.action === "cleared" ? "cleared" : "scheduled" });
  });
  startup();
  const expiresAt = Date.now() + 3600_000;
  expect(await cleanup.guard({ ...s.ticket, expiresAt }, async () => cleanup.busy())).toBe(true);
  expect(alarms).toContain("gbb-cleanup-retry");
  expect(alarms).toContain("gbb-cleanup-deadline");

  // When: a content script or an extension URL in a normal tab requests deletion.
  const channel = "gbb-cleanup-v1";
  const request = { channel, kind: "request", website: site, expiresAt };
  expect(message(request, { ...popup, url: site }, () => {})).toBeUndefined();
  expect(message(request, { ...popup, tab: {} }, () => {})).toBeUndefined();
  expect(message({ ...request, token: "invalid" }, popup, () => {})).toBeUndefined();

  // Then: the site stays intact and only projected website metadata reaches the popup.
  expect(s.events).toEqual([]);
  const send = (input: unknown) => new Promise((resolve) => message(input, popup, resolve));
  expect(await send({ channel, kind: "list" })).toEqual([
    { website: site, domain: "example.test", expiresAt, state: "scheduled" },
  ]);

  // And: when the owner clicks cleanup offline, deletion proceeds and the next alarm retries only the acknowledgement.
  offline = true;
  expect(await send(request)).toEqual({ ok: true });
  expect(s.rows()[0]?.state).toBe("cleared");
  offline = false;
  ring({ name: "gbb-cleanup-retry" });
  for (let i = 0; i < 30 && s.rows().length; i++) await Bun.sleep(1);
  expect(s.rows()).toEqual([]);
  expect(s.events).toEqual(["close", "remove"]);
});

test("a stale delivery cannot rearm deletion after an acknowledged cleanup", async () => {
  // Given: Chrome previously completed cleanup and has no local obligation.
  const s = setup();
  const manager = new WebsiteCleanup(
    s.chrome,
    "https://gbb.salir.one",
    s.storage,
    () => 100,
    async () => "cleared",
  );
  // When: a stale packet arrives before the original expiry.
  await expect(manager.guard(s.ticket, async () => true)).rejects.toThrow();
  // Then: a later session cannot be erased by that old packet.
  expect(s.rows()).toEqual([]);
});

test("a lost registration must be acknowledged on retry before any input", async () => {
  // Given: Chrome has saved the site, but registration never reached the server.
  const s = setup();
  let registered = false,
    offline = true;
  const manager = new WebsiteCleanup(
    s.chrome,
    "https://gbb.salir.one",
    s.storage,
    () => 100,
    async (_, action) => {
      if (action === "register") {
        if (offline) return "unavailable";
        registered = true;
      }
      return "scheduled";
    },
  );
  const input = async () => registered;
  await expect(manager.guard(s.ticket, input)).rejects.toThrow();
  expect(s.rows()).toHaveLength(1);

  // When: the same authorized delivery is retried after reconnecting.
  offline = false;
  // Then: the owner can see the site before input is permitted.
  expect(await manager.guard(s.ticket, input)).toBe(true);
});
