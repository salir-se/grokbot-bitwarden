import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";

import { BrowserSessions } from "../src/browser-sessions.ts";

const site = "https://shop.example.com",
  day = 86_400_000;
function setup() {
  const db = new Database(":memory:");
  const sql = {
    exec: (query: string, ...args: (string | number)[]) => db.query(query).all(...args),
  };
  let now = 1_800_000_000_000;
  const resume = () => new BrowserSessions(sql, () => now);
  const scope = { connection: "c." + "a".repeat(22), revision: 1 };
  return {
    scope,
    resume,
    store: resume(),
    advance: (n: number) => {
      now += n;
    },
    now,
  };
}

test("a second fill never extends the first deadline or bypasses a pending deletion", () => {
  // Given: the owner opts in before authorizing a credential delivery.
  const { store, scope, advance, now, resume } = setup();
  expect(store.issue(scope, site, "epoch")).toBeUndefined();
  store.enable(scope);
  const ticket = store.issue(scope, site, "epoch")!;
  expect(ticket.expiresAt).toBe(now + day);
  expect(store.view(scope).sites[0]).not.toHaveProperty("token");
  // When: Grok Bot fills a second step and the worker later resumes at expiry.
  advance(day - 1);
  expect(store.issue(scope, site, "epoch")).toEqual(ticket);
  advance(1);
  const resumed = resume();
  // Then: only a matching deletion acknowledgement can unlock a new manual approval.
  expect(resumed.receiver(ticket.token, "poll")?.state).toBe("pending");
  expect(resumed.access(scope, site)).toBe("blocked");
  expect(() => resumed.issue(scope, site, "epoch")).toThrow();
  expect(resumed.receiver(crypto.randomUUID(), "cleared")).toBeNull();
  expect(resumed.receiver(ticket.token, "failed")?.state).toBe("pending");
  expect(resumed.view(scope).sites[0]?.state).toBe("failed");
  expect(resumed.receiver(ticket.token, "cleared")?.state).toBe("cleared");
  expect(resumed.access(scope, site)).toBe("manual");
  expect(resumed.issue(scope, site, "epoch")?.token === ticket.token).toBe(false);
  expect(resumed.receiver(ticket.token, "request")).toBeNull();
});

test("emergency cleanup survives owner disconnect without giving the next account control", () => {
  // Given: two different account revisions, only one of which authorized cleanup.
  const { scope, store, resume, advance } = setup(),
    other = { ...scope, revision: 2 };
  store.enable(scope);
  const first = store.issue(scope, site, "first")!;
  const second = store.issue(scope, "https://other.example.org", "first")!;
  const id = store.view(scope).sites[0]!.id;
  expect(store.request(other, id)).toBe(false);
  expect(store.view(other).sites).toEqual([]);
  expect(() => store.issue(scope, site, "different receiver")).toThrow();
  // When: the owner stops everything before the browser reconnects.
  expect(store.request(scope)).toBe(true);
  store.detach(scope);
  // Then: the cleanup authority works independently, with bounded retention.
  for (const ticket of [first, second])
    expect(resume().receiver(ticket.token, "poll")?.state).toBe("pending");
  advance(3 * day);
  resume().prune();
  expect(resume().receiver(first.token, "poll")).toBeNull();
});

test("an agent retry cannot clear a later session or a different website", () => {
  // Given: a session that the agent was previously authorized to clean.
  const { scope, store } = setup(),
    key = crypto.randomUUID();
  store.enable(scope);
  const ticket = store.issue(scope, site, "first")!;
  expect(store.agent(scope, site, key)).toBe("pending");
  // When: the browser has acknowledged deletion and a new session begins.
  store.receiver(ticket.token, "cleared");
  store.issue(scope, site, "first");
  // Then: retrying the original operation cannot target new data.
  expect(store.agent(scope, site, key)).toBe("cleared");
  expect(store.agent(scope, "https://other.example.org", key)).toBe("unavailable");
  expect(store.access(scope, site)).toBe("allowed");
});

test("negative cleanup results and prior-account requests cannot be replayed against a later login", () => {
  // Given: an agent requested cleanup before a website was managed.
  const { scope, store } = setup(),
    key = crypto.randomUUID();
  expect(store.agent(scope, site, key)).toBe("not_managed");
  store.enable(scope);
  store.issue(scope, site, "epoch");
  // When: the same request is repeated after login or after an account switch.
  expect(store.agent(scope, site, key)).toBe("not_managed");
  const next = { ...scope, revision: scope.revision + 1 };
  store.enable(next);
  store.issue(next, site, "another");
  // Then: no session is deleted by stale authority.
  expect(store.agent(next, site, key)).toBe("unavailable");
  expect(store.access(next, site)).toBe("allowed");
  expect(store.access(scope, site)).toBe("allowed");
});

test("cleared history cannot exhaust active session capacity and retires on idle eviction", () => {
  // Given: a long running browser has repeatedly cleared its sessions.
  const { scope, store, advance } = setup();
  store.enable(scope);
  for (let i = 0; i < 70; i++) {
    const issued = store.issue(scope, "https://site" + i + ".example.org", "epoch")!;
    store.receiver(issued.token, "cleared");
  }
  // When: the browser starts a new session before the room is evicted.
  const t = store.issue(scope, site, "epoch")!;
  expect(store.view(scope).sites.length).toBeLessThanOrEqual(20);
  store.detachConnection(scope.connection);
  advance(3 * day);
  store.prune();
  // Then: even without a live pairing record the orphan ticket and policy expire.
  expect(store.receiver(t.token, "poll")).toBeNull();
  expect(store.enabled(scope)).toBe(false);
});
