import { expect, test } from "bun:test";

import {
  createAccessLog,
  MAX_ACCESS_LOG_EVENTS,
  wireAccessLog,
} from "../pairing-app/access-log.ts";

function fixture() {
  const values = new Map<string, string>();
  const storage = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
    removeItem: (key: string) => values.delete(key),
  } as unknown as Storage;
  return { values, storage };
}
const requestId = "r.abcdefghijklmnopqrstuv";
const operationId = "12345678-1234-4234-8234-123456789012";
const now = () => 1_800_000_000_000;
const state = (extra = {}) => ({
  state: "active",
  accountRevision: 0,
  mode: "ask_every_time",
  policy: null,
  requests: [],
  ...extra,
});
const request = (extra = {}) => ({
  id: requestId,
  website: "https://example.com",
  reason: "PRIVATE_REASON",
  state: "pending",
  createdAt: now(),
  expiresAt: now() + 180000,
  ...extra,
});
const context = (extra = {}) => ({
  channel: "gbb-hosted-v1",
  kind: "context",
  accountRevision: 0,
  connection: "c.abcdefghijklmnopqrstuv",
  receiver: null,
  source: null,
  requests: [
    {
      operation_id: operationId,
      request_id: requestId,
      website: "https://example.com",
      reason: "PRIVATE_REASON",
      fields: 3,
      mode: "login",
      expires_at_ms: now() + 180000,
      state: "pending",
      fields_filled: [],
    },
  ],
  receipts: [],
  ...extra,
});
const lines = (log: ReturnType<typeof createAccessLog>) =>
  log
    .jsonl()
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));

test("the owner can export request and fill observations after refresh and disconnect", () => {
  // Given: a tab observes an allowed request and a confirmed browser fill.
  const { storage } = fixture();
  const log = createAccessLog(storage, "/pair/s.first", now);
  log.state(state({ requests: [request()] }));
  log.hosted(context());
  log.command({ kind: "fill.ready", operation_id: operationId });
  log.hosted(
    context({
      requests: [],
      receipts: [
        {
          operation_id: operationId,
          request_id: requestId,
          state: "filled",
          fields_filled: ["username", "password"],
        },
      ],
    }),
  );

  // When: the same tab refreshes, disconnects, and refreshes again.
  const refreshed = createAccessLog(storage, "/pair/s.first", now);
  refreshed.command({ type: "account.disconnect" });
  refreshed.state(state({ accountRevision: 1, state: "opened" }));
  const final = createAccessLog(storage, "/pair/s.first", now);

  // Then: the JSONL retains the original fill and disconnect, without asserting sign-in.
  const exported = lines(final);
  expect(exported[0]).toMatchObject({
    type: "access_log",
    version: 1,
    scope: "this_tab",
    dropped_events: 0,
  });
  expect(
    exported
      .filter((entry) => entry.event === "fill" && entry.state === "filled")
      .map((entry) => entry.fields_filled),
  ).toEqual([["username", "password"]]);
  expect(
    exported.some((entry) => entry.event === "disconnect" && entry.state === "requested"),
  ).toBe(true);
  const ref = exported.find((entry) => entry.event === "request").request_ref;
  expect(ref).toBeGreaterThan(0);
  expect(
    exported.filter((entry) => entry.event === "fill").every((entry) => entry.request_ref === ref),
  ).toBe(true);
  expect(final.jsonl()).not.toContain("signed_in");
  expect(final.persistent).toBe(true);
});

test("repeated snapshots are deduplicated and allowances remain distinct from receipt evidence", () => {
  // Given: a pending request and an active timed allowance.
  const { storage } = fixture();
  const log = createAccessLog(storage, "/pair/s.first", now);
  const snapshot = state({
    mode: "allow_all_timed",
    policy: { allowance: { expiresAtMs: now() + 3600000 } },
    requests: [request({ state: "auto_approved" })],
  });

  // When: polling and a refresh repeat the same snapshot, and Grok's fill becomes ready.
  log.state(snapshot);
  const resumed = createAccessLog(storage, "/pair/s.first", now);
  resumed.state(snapshot);
  resumed.hosted(
    context({ requests: [{ ...context().requests[0], state: "ready", allowance_revision: 3 }] }),
  );

  // Then: each unchanged request state is recorded once and approval does not mean input.
  const exported = lines(resumed);
  expect(exported.filter((entry) => entry.event === "request")).toHaveLength(1);
  expect(exported.find((entry) => entry.event === "allowance")).toMatchObject({
    state: "allow_all_timed",
    expires_at: new Date(now() + 3600000).toISOString(),
  });
  expect(exported.find((entry) => entry.event === "fill")).toMatchObject({
    state: "ready",
    approval: "allowance",
    fields_filled: [],
  });
});

test("exports and retained metadata exclude secrets, free text, private links, and vault identities", () => {
  // Given: untrusted extras, URL paths and credential-shaped fields accompany normal metadata.
  const { storage, values } = fixture();
  const log = createAccessLog(storage, "/pair/s.PRIVATE_PAIR_TOKEN", now);
  log.state(
    state({
      account: "PRIVATE_EMAIL",
      master_password: "PRIVATE_PASSWORD",
      requests: [
        request({
          website: "https://example.com/private-path?secret=PRIVATE_QUERY#PRIVATE_FRAGMENT",
          password: "PRIVATE_PASSWORD",
          item_id: "PRIVATE_ITEM",
        }),
      ],
    }),
  );
  log.hosted(
    context({
      requests: [
        {
          ...context().requests[0],
          account_handle: "PRIVATE_ACCOUNT",
          reason: "PRIVATE_REASON",
          password: "PRIVATE_PASSWORD",
          totp: "PRIVATE_TOTP",
        },
      ],
    }),
  );

  // When: a secret-bearing delivery or account query passes through the socket.
  log.command({
    kind: "source.delivery",
    operation_id: operationId,
    delivery: { ciphertext: "PRIVATE_CIPHERTEXT" },
  });
  log.command({
    kind: "accounts.result",
    result: { label: "PRIVATE_LABEL", username: "PRIVATE_USERNAME" },
  });

  // Then: only the destination origin and fixed metadata enter records or the export.
  const all = log.jsonl() + [...values.values()].join();
  expect(all).not.toContain("PRIVATE_");
  expect(all).not.toContain("private-path");
  expect(lines(log).find((entry) => entry.event === "request").origin).toBe("https://example.com");
  expect(log.jsonl()).not.toContain(operationId);
  expect(log.jsonl()).not.toContain(requestId);
});

test("a different access page in the same tab cannot inherit another page's log", () => {
  // Given: a tab has retained activity for one paired connection.
  const { storage } = fixture();
  const first = createAccessLog(storage, "/pair/s.first", now);
  first.state(state({ requests: [request()] }));

  // When: that tab opens a different connection.
  const second = createAccessLog(storage, "/pair/s.second", now);

  // Then: its export contains no request from the first connection.
  expect(lines(second).filter((entry) => entry.request_ref !== null && entry.event)).toHaveLength(
    0,
  );
});

test("bounded logs disclose dropped events instead of pretending to be complete", () => {
  // Given: the owner keeps the tab open for more activity than the local limit.
  const log = createAccessLog(undefined, "/pair/s.first", now);

  // When: the connection repeatedly suspends and resumes.
  for (let i = 0; i < MAX_ACCESS_LOG_EVENTS + 3; i++)
    log.state(state({ state: i % 2 ? "active" : "suspended" }));

  // Then: storage and export remain bounded, and loss is visible in the JSONL header.
  const exported = lines(log);
  expect(exported).toHaveLength(MAX_ACCESS_LOG_EVENTS + 1);
  expect(exported[0].dropped_events).toBeGreaterThan(0);
  expect(exported[0].continuity).toBe("observations_only_gaps_possible");
});

test("storage denial, quota errors and poisoned history do not stop disconnect or export", () => {
  // Given: storage is unavailable or contains corrupted or secret-bearing records.
  for (const raw of [
    "{",
    JSON.stringify({ version: 1, records: [{ password: "PRIVATE_PASSWORD" }] }),
    "x".repeat(900000),
  ]) {
    const values = fixture();
    const seeded = createAccessLog(values.storage, "/pair/s.first", now);
    for (const key of values.values.keys()) values.values.set(key, raw);

    // When: the tab restores the history and its next storage write fails.
    const log = createAccessLog(
      {
        getItem: (key: string) => values.storage.getItem(key),
        setItem() {
          throw new Error("PRIVATE_ERROR");
        },
      } as unknown as Storage,
      "/pair/s.first",
      now,
    );
    log.command({ type: "account.disconnect" });

    // Then: a safe in-memory log remains downloadable and reports persistence failure.
    expect(log.persistent).toBe(false);
    expect(log.jsonl()).not.toContain("PRIVATE_");
    expect(lines(log).some((entry) => entry.state === "history_unavailable")).toBe(true);
    expect(lines(log).some((entry) => entry.event === "disconnect")).toBe(true);
    expect(seeded).toBeDefined();
  }
});

test("disconnect or transport loss marks an in-flight fill as unconfirmed, without recalling input", () => {
  // Given: ciphertext has been sent but the tab has not observed a receiver receipt.
  const { storage } = fixture();
  const log = createAccessLog(storage, "/pair/s.first", now);
  log.hosted(context({ requests: [{ ...context().requests[0], state: "delivering" }] }));

  // When: the transport drops, then the tab is refreshed.
  log.transport(false);
  const resumed = createAccessLog(storage, "/pair/s.first", now);

  // Then: no successful fill or cancellation is invented and the evidence gap is explicit.
  const ref = lines(resumed).find((entry) => entry.event === "fill").request_ref;
  expect(
    lines(resumed).some(
      (entry) => entry.state === "outcome_unconfirmed" && entry.request_ref === ref,
    ),
  ).toBe(true);
  expect(lines(resumed).some((entry) => ["filled", "cancelled"].includes(entry.state))).toBe(false);
});

test("unsafe retained records are refused and late receipts do not invent missing request details", () => {
  // Given: an otherwise valid journal has been modified outside the logger.
  for (const corrupt of [
    (record: any) => {
      record.entry.password = "PRIVATE_PASSWORD";
    },
    (record: any) => {
      record.source = "PRIVATE_SOURCE";
    },
    (record: any) => {
      record.entry.observed_at = "not-a-date";
    },
    (record: any) => {
      record.entry.origin = "https://example.com/PRIVATE_PATH";
    },
    (record: any) => {
      record.entry.fields_filled = ["PRIVATE_FIELD"];
    },
    (record: any) => {
      record.entry.state = "PRIVATE_STATE";
    },
  ]) {
    const { values, storage } = fixture();
    createAccessLog(storage, "/pair/s.first", now);
    const key = [...values.keys()][0]!;
    const saved = JSON.parse(values.get(key)!);
    corrupt(saved.records[0]);
    storage.setItem(key, JSON.stringify(saved));

    // When: this tab refreshes and first sees only a late receiver result.
    const log = createAccessLog(storage, "/pair/s.first", now);
    log.hosted(
      context({
        requests: [],
        receipts: [{ request_id: requestId, state: "input_unknown", fields_filled: [] }],
      }),
    );

    // Then: corrupt content is absent and missing website/role evidence stays unknown.
    expect(log.jsonl()).not.toContain("PRIVATE_");
    expect(lines(log).some((entry) => entry.state === "history_unavailable")).toBe(true);
    expect(lines(log).find((entry) => entry.event === "fill")).toMatchObject({
      origin: null,
      fields_requested: [],
      state: "input_unknown",
    });
  }
});

test("another device's disconnect or suspension leaves in-flight input explicitly unconfirmed", () => {
  // Given: a tab is still waiting for a browser receipt.
  for (const remoteState of ["suspended", "revoked"]) {
    const log = createAccessLog(undefined, "/pair/s.first", now);
    log.hosted(context({ requests: [{ ...context().requests[0], state: "releasing" }] }));

    // When: server state ends access without a local Disconnect click or socket-close event.
    log.state(state({ state: remoteState }));

    // Then: its journal preserves the unresolved outcome without inventing a refusal.
    expect(lines(log).some((entry) => entry.state === "outcome_unconfirmed")).toBe(true);
    expect(lines(log).some((entry) => entry.state === "refused")).toBe(false);
  }
});

test("download failure is recoverable and never deletes the owner's retained history", () => {
  // Given: this tab can retain observations, but its first download attempt fails.
  const { storage } = fixture();
  let click: (() => void) | undefined,
    fail = true,
    removed = 0;
  const status = { textContent: "" };
  const button = {
    disabled: true,
    addEventListener(_type: string, handler: () => void) {
      click = handler;
    },
  };
  const timers: Array<() => void> = [];
  const browser = {
    document: {
      getElementById: (id: string) => (id === "access-log-status" ? status : button),
      body: { appendChild() {} },
      createElement: () => ({
        click() {
          if (fail) throw new Error("PRIVATE_DOWNLOAD_ERROR");
        },
        remove() {
          removed++;
        },
      }),
    },
    setTimeout: (callback: () => void) => timers.push(callback),
  } as unknown as Window;
  const log = wireAccessLog(browser, storage, "/pair/s.first");
  log.state(state({ requests: [request()] }));

  // When: the owner retries after the failed download.
  click!();
  expect(status.textContent).toContain("Download could not start");
  expect(status.textContent).not.toContain("PRIVATE_");
  fail = false;
  click!();
  for (const timer of timers) timer();

  // Then: the control is usable, resources are released, and refresh still restores the request.
  expect(button.disabled).toBe(false);
  expect(removed).toBe(2);
  expect(status.textContent).toContain("History survives refresh");
  expect(
    lines(createAccessLog(storage, "/pair/s.first", now)).some(
      (entry) => entry.event === "request",
    ),
  ).toBe(true);
});

test("recent activity reports only observed fields and one result per request", () => {
  // Given: a request for two fields with no evidence of input yet.
  const log = createAccessLog(undefined, "room", now);
  log.hosted(context());
  expect(log.recent()).toEqual([]);

  // When: the browser confirms only the username and the request later expires.
  log.hosted(
    context({
      receipts: [{ request_id: requestId, state: "filled", fields_filled: ["username"] }],
    }),
  );
  log.state(state({ requests: [request({ state: "expired" })] }));

  // Then: a generic decision cannot overwrite the more specific evidence.
  expect(log.recent()).toEqual([
    {
      origin: "https://example.com",
      observedAt: new Date(now()).toISOString(),
      summary: "Username filled",
    },
  ]);
});
