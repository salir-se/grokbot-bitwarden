import { expect, jest, test } from "bun:test";

import { createConnectionId, type RequestScope } from "@salir/gbb-common/browser";

import { type DiscoveryPorts, ReceiverItemDiscovery } from "../src/discovery.ts";

function fixture(overrides: Partial<DiscoveryPorts> = {}) {
  let time = 1760000000000;
  const scope: RequestScope = {
    user_id: "owner",
    connection_id: createConnectionId(time),
    conversation_id: "conversation",
    agent_id: "agent",
    browser_id: "browser",
    receiver_epoch: crypto.randomUUID(),
  };
  const rawId = `private-item-${crypto.randomUUID()}`;
  const calls = { queries: 0, reservations: 0 };
  const policy = {
    active: true,
    opted_in: true,
    capability: "managed-discovery-v1" as const,
    revision: 1,
  };
  const ports: DiscoveryPorts = {
    now: () => time,
    policy: { inspect: async () => ({ ...policy }) },
    quota: {
      reserve: async () => {
        calls.reservations++;
        return "reserved";
      },
    },
    provider: {
      search: async () => {
        calls.queries++;
        return {
          status: "ok",
          items: [
            {
              internalItemId: rawId,
              name: "Work\n Login\u200b",
              hosts: ["https://login.example.test/private?token=unpublished"],
            },
          ],
          truncated: false,
        };
      },
    },
    ...overrides,
  };
  const receiver = new ReceiverItemDiscovery(scope, ports);
  return {
    receiver,
    scope,
    rawId,
    calls,
    policy,
    ports,
    advance: (delta: number) => {
      time += delta;
    },
  };
}

test("search publishes only opted-in metadata and resolves the raw ID only inside the receiver", async () => {
  // Given: a trusted live managed client and durable quota port authorize a bounded query.
  const f = fixture();

  // When: discovery creates an opaque reference and the receiver resolves it for a matching site.
  const result = await f.receiver.search(f.scope, { query: "work" });
  let held: unknown;
  let matched = false;
  await f.receiver.withItemReference(
    f.scope,
    result.items[0]!.item_ref,
    "https://login.example.test/login",
    (raw) => {
      held = raw;
      matched = raw.expose((bytes) => new TextDecoder().decode(bytes) === f.rawId);
    },
  );

  // Then: public output contains only permitted metadata and the temporary private copy is wiped.
  expect(result).toEqual({
    ok: true,
    items: [
      {
        item_ref: expect.stringMatching(/^bwi_[0-9A-HJKMNP-TV-Z]{26}$/),
        name: "Work Login",
        hosts: ["example.test"],
      },
    ],
    truncated: false,
  });
  expect(JSON.stringify(result).includes(f.rawId)).toBe(false);
  expect(matched).toBe(true);
  expect((held as { isZeroized: boolean }).isZeroized).toBe(true);
  expect(f.calls).toEqual({ queries: 1, reservations: 1 });
});

test("default, disabled, unknown and stock capabilities cannot query or allocate references", async () => {
  // Given: trusted opt-in, live capability evidence or durable quota is missing.
  for (const mode of [
    "default",
    "off",
    "stock",
    "unknown",
    "inactive",
    "quota-missing",
    "quota-error",
    "limited",
  ] as const) {
    const f = fixture();
    let receiver = f.receiver;
    let code = "FEATURE_UNAVAILABLE";
    if (mode === "default") receiver = new ReceiverItemDiscovery(f.scope);
    if (mode === "off") {
      receiver = new ReceiverItemDiscovery(f.scope, {
        ...f.ports,
        policy: { inspect: async () => ({ ...f.policy, opted_in: false }) },
      });
      code = "FEATURE_DISABLED";
    }
    if (mode === "stock" || mode === "unknown")
      receiver = new ReceiverItemDiscovery(f.scope, {
        ...f.ports,
        policy: {
          inspect: async () => ({
            ...f.policy,
            capability: mode === "stock" ? "stock-v0" : "unknown",
          }),
        },
      });
    if (mode === "inactive")
      receiver = new ReceiverItemDiscovery(f.scope, {
        ...f.ports,
        policy: { inspect: async () => ({ ...f.policy, active: false }) },
      });
    if (mode === "quota-missing") {
      const { quota, ...rest } = f.ports;
      receiver = new ReceiverItemDiscovery(f.scope, rest);
    }
    if (mode === "quota-error")
      receiver = new ReceiverItemDiscovery(f.scope, {
        ...f.ports,
        quota: {
          reserve: async () => {
            throw new Error("Private backend diagnostics");
          },
        },
      });
    if (mode === "limited") {
      receiver = new ReceiverItemDiscovery(f.scope, {
        ...f.ports,
        quota: { reserve: async () => "limited" },
      });
      code = "RATE_LIMITED";
    }

    // When: the model requests metadata through an unavailable trust boundary.
    await expect(receiver.search(f.scope, { query: "work" })).rejects.toThrow(code);

    // Then: provider metadata and raw IDs are never consulted.
    expect(f.calls.queries).toBe(0);
  }
});

test("item references never cross owner, connection, conversation, agent, browser or receiver epoch", async () => {
  // Given: a live opaque reference belongs to one exact authenticated scope.
  const f = fixture();
  const result = await f.receiver.search(f.scope, { query: "work" });
  let calls = 0;

  // When: another scope, an unknown reference or another site tries to resolve it.
  for (const field of Object.keys(f.scope) as Array<keyof RequestScope>) {
    const foreign = {
      ...f.scope,
      [field]:
        field === "receiver_epoch"
          ? crypto.randomUUID()
          : field === "connection_id"
            ? createConnectionId()
            : "foreign",
    };
    await expect(
      f.receiver.withItemReference(
        foreign,
        result.items[0]!.item_ref,
        "https://login.example.test",
        () => {
          calls++;
        },
      ),
    ).rejects.toThrow("GRANT_GONE");
  }
  await expect(
    f.receiver.withItemReference(
      f.scope,
      "bwi_01ARZ3NDEKTSV4RRFFQ69G5FAV",
      "https://login.example.test",
      () => {
        calls++;
      },
    ),
  ).rejects.toThrow("GRANT_GONE");
  await expect(
    f.receiver.withItemReference(f.scope, result.items[0]!.item_ref, "https://other.test", () => {
      calls++;
    }),
  ).rejects.toThrow("HOST_MISMATCH");

  // Then: no internal request dispatcher receives the private mapping.
  expect(calls).toBe(0);
});

test("reference use never extends the original TTL and restart or revocation destroys mappings", async () => {
  // Given: discovery has created a reference under one receiver epoch.
  const f = fixture();
  const result = await f.receiver.search(f.scope, { query: "work" });
  const ref = result.items[0]!.item_ref;
  f.advance(299999);
  let dispatched = false;
  await f.receiver.withItemReference(f.scope, ref, "https://login.example.test", () => {
    dispatched = true;
  });
  expect(dispatched).toBe(true);

  // When: the original deadline passes or a new instance starts without the volatile state.
  f.advance(1);
  await expect(
    f.receiver.withItemReference(f.scope, ref, "https://login.example.test", () => true),
  ).rejects.toThrow("GRANT_GONE");
  const restarted = new ReceiverItemDiscovery(f.scope, f.ports);
  await expect(
    restarted.withItemReference(f.scope, ref, "https://login.example.test", () => true),
  ).rejects.toThrow("GRANT_GONE");
  const next = await f.receiver.search(f.scope, { query: "work" });
  f.receiver.revoke();

  // Then: revocation fences future work as well as already-issued references.
  await expect(
    f.receiver.withItemReference(
      f.scope,
      next.items[0]!.item_ref,
      "https://login.example.test",
      () => true,
    ),
  ).rejects.toThrow("GRANT_GONE");
  await expect(f.receiver.search(f.scope, { query: "work" })).rejects.toThrow("GRANT_GONE");
});

test("scope cancellation and opt-out fence delayed replies without publishing stale metadata", async () => {
  // Given: a metadata query is waiting on the managed peer.
  let release!: (value: unknown) => void;
  let entered!: () => void;
  const started = new Promise<void>((resolve) => {
    entered = resolve;
  });
  const pending = new Promise<unknown>((resolve) => {
    release = resolve;
  });
  const f = fixture({
    provider: {
      search: async () => {
        entered();
        return pending;
      },
    },
  });
  const operation = f.receiver.search(f.scope, { query: "work" });
  const outcome = operation.then(
    () => "published",
    (error) => error.message,
  );
  await started;

  // When: the context is cancelled before a valid response arrives.
  f.receiver.cancelScope(f.scope);
  release({
    status: "ok",
    items: [{ internalItemId: f.rawId, name: "Private title", hosts: ["example.test"] }],
    truncated: false,
  });

  // Then: the stale operation and subsequent same-scope calls cannot publish or resolve anything.
  expect(await outcome).toBe("GRANT_GONE");
  await expect(f.receiver.search(f.scope, { query: "work" })).rejects.toThrow("GRANT_GONE");
});

test("malformed capability values cannot execute coercion or expose backend diagnostics", async () => {
  // Given: a broken trusted port supplies a non-string capability object with private diagnostics.
  const marker = crypto.randomUUID();
  const f = fixture({
    policy: {
      inspect: async () =>
        ({
          active: true,
          opted_in: true,
          revision: 1,
          capability: {
            toString() {
              throw new Error(marker);
            },
          },
        }) as any,
    },
  });
  let message = "";

  // When: discovery validates the capability evidence.
  try {
    await f.receiver.search(f.scope, { query: "work" });
  } catch (error) {
    message = error instanceof Error ? error.message : "";
  }

  // Then: only a fixed unavailable outcome is visible and the provider is untouched.
  expect(message === "FEATURE_UNAVAILABLE" && !message.includes(marker)).toBe(true);
  expect(f.calls.queries).toBe(0);
});

test("a delayed internal dispatcher cannot report a usable reference after its absolute deadline", async () => {
  // Given: an internal dispatcher holds the temporary ID while its item reference is still valid.
  const f = fixture();
  const found = await f.receiver.search(f.scope, { query: "work" });
  let release!: (value: boolean) => void;
  let entered!: () => void;
  const started = new Promise<void>((resolve) => {
    entered = resolve;
  });
  const pending = new Promise<boolean>((resolve) => {
    release = resolve;
  });
  const operation = f.receiver.withItemReference(
    f.scope,
    found.items[0]!.item_ref,
    "https://login.example.test",
    () => {
      entered();
      return pending;
    },
  );
  const outcome = operation.then(
    () => "used",
    (error) => error.message,
  );
  await started;

  // When: the original reference lifetime ends before the dispatcher response is received.
  f.advance(300000);
  release(true);

  // Then: a late response cannot extend or resurrect the reference.
  expect(await outcome).toBe("GRANT_GONE");
});

test("the receiver erases an idle mapping on schedule even when no later operation reads it", async () => {
  // Given: an idle receiver holds a reference and its owned lifetime timer.
  jest.useFakeTimers();
  const f = fixture();
  try {
    const result = await f.receiver.search(f.scope, { query: "work" });

    // When: the full lifetime elapses without advancing the injected wall clock or accessing the map.
    jest.advanceTimersByTime(300000);

    // Then: timer-driven erasure, rather than a later wall-clock check, has destroyed the mapping.
    await expect(
      f.receiver.withItemReference(
        f.scope,
        result.items[0]!.item_ref,
        "https://login.example.test",
        () => true,
      ),
    ).rejects.toThrow("GRANT_GONE");
  } finally {
    f.receiver.revoke();
    jest.useRealTimers();
  }
});

test("a timed-out provider is aborted and cannot later publish metadata or occupy a pending slot", async () => {
  // Given: a managed metadata peer never replies inside the bounded query deadline.
  jest.useFakeTimers();
  let entered!: () => void;
  let release!: (value: unknown) => void;
  const started = new Promise<void>((resolve) => {
    entered = resolve;
  });
  const pending = new Promise<unknown>((resolve) => {
    release = resolve;
  });
  let signal: AbortSignal | undefined;
  const f = fixture({
    provider: {
      search: async (_scope, _request, active) => {
        signal = active;
        entered();
        return pending;
      },
    },
  });
  try {
    const outcome = f.receiver.search(f.scope, { query: "work" }).then(
      () => "published",
      (error) => error.message,
    );
    await started;

    // When: the operation deadline expires before the delayed response.
    jest.advanceTimersByTime(5000);
    expect(await outcome).toBe("USER_CLIENT_OFFLINE");
    expect(signal?.aborted).toBe(true);
    release({ status: "ok", items: [], truncated: false });
    f.ports.provider!.search = async () => ({ status: "ok", items: [], truncated: false });

    // Then: the failed operation is gone and a new authorized attempt can complete normally.
    expect(await f.receiver.search(f.scope, { query: "work" })).toEqual({
      ok: true,
      items: [],
      truncated: false,
    });
  } finally {
    f.receiver.revoke();
    jest.useRealTimers();
  }
});

test("opt-out while a query is in flight discards old references and refuses the late response", async () => {
  // Given: one reference exists while a second managed query is pending.
  const f = fixture();
  const first = await f.receiver.search(f.scope, { query: "work" });
  let entered!: () => void;
  let release!: (value: unknown) => void;
  const started = new Promise<void>((resolve) => {
    entered = resolve;
  });
  const pending = new Promise<unknown>((resolve) => {
    release = resolve;
  });
  f.ports.provider!.search = async () => {
    entered();
    return pending;
  };
  const outcome = f.receiver.search(f.scope, { query: "work" }).then(
    () => "published",
    (error) => error.message,
  );
  await started;

  // When: the trusted owner withdraws discovery permission and advances its revision.
  f.policy.opted_in = false;
  f.policy.revision++;
  release({ status: "ok", items: [], truncated: false });

  // Then: no stale metadata is published and earlier references cannot reach a dispatcher.
  expect(await outcome).toBe("FEATURE_DISABLED");
  await expect(
    f.receiver.withItemReference(
      f.scope,
      first.items[0]!.item_ref,
      "https://login.example.test",
      () => true,
    ),
  ).rejects.toThrow("GRANT_GONE");
  f.receiver.revoke();
});

test("the private resolution hook cannot turn a dispatcher return value into a plaintext result", async () => {
  // Given: an internal dispatcher accidentally returns the decoded vault ID.
  const f = fixture();
  const result = await f.receiver.search(f.scope, { query: "work" });

  // When: the receiver invokes that dispatcher with its temporary private mapping.
  const returned = await f.receiver.withItemReference(
    f.scope,
    result.items[0]!.item_ref,
    "https://login.example.test",
    (id) => id.expose((raw) => new TextDecoder().decode(raw)),
  );

  // Then: the callback result is discarded rather than becoming an accidental output bridge.
  expect(returned === undefined).toBe(true);
  f.receiver.revoke();
});

test("malformed metadata, unsupported clients and locked peers never create a public reference", async () => {
  // Given: the private provider returns malformed, excessive or secret-bearing metadata.
  const marker = crypto.randomUUID();
  const userinfo = new URL("https://example.test");
  userinfo.username = crypto.randomUUID();
  userinfo.password = crypto.randomUUID();
  const item = { internalItemId: marker, name: "Login", hosts: ["example.test"] };
  const valid = { status: "ok", items: [item], truncated: false };
  const cases: Array<[unknown, string]> = [
    [null, "PROTOCOL_ERROR"],
    [{ ...valid, password: marker }, "PROTOCOL_ERROR"],
    [{ ...valid, items: Array(11).fill(item) }, "PROTOCOL_ERROR"],
    [{ ...valid, items: [item, item] }, "PROTOCOL_ERROR"],
    [{ ...valid, items: [{ ...item, username: marker }] }, "PROTOCOL_ERROR"],
    [{ ...valid, items: [{ ...item, internalItemId: "\ud800" }] }, "PROTOCOL_ERROR"],
    [{ ...valid, items: [{ ...item, name: "\u200b" }] }, "PROTOCOL_ERROR"],
    [{ ...valid, items: [{ ...item, hosts: [userinfo.href] }] }, "PROTOCOL_ERROR"],
    [{ ...valid, truncated: 1 }, "PROTOCOL_ERROR"],
    [{ status: "locked", errorCode: "USER_CLIENT_LOCKED" }, "USER_CLIENT_LOCKED"],
    [{ status: "unsupported", errorCode: "FEATURE_UNAVAILABLE" }, "FEATURE_UNAVAILABLE"],
    [{ status: "locked", errorCode: marker }, "PROTOCOL_ERROR"],
  ];
  for (const [response, code] of cases) {
    const f = fixture({ provider: { search: async () => response } });
    let result = "";

    // When: this reply reaches the receiver's strict projection boundary.
    try {
      await f.receiver.search(f.scope, { query: "work" });
    } catch (error) {
      result = error instanceof Error ? error.message : "";
    }

    // Then: only a fixed state code leaves, never a partial item or provider diagnostics.
    expect(result === code && !result.includes(marker)).toBe(true);
    f.receiver.revoke();
  }
});

test("invalid search arguments and foreign connection selection are rejected before quota or provider work", async () => {
  // Given: model arguments may contain wildcards, invisible text, inherited fields or private unknown keys.
  const marker = crypto.randomUUID();
  const accessor = {
    get query() {
      throw new Error(marker);
    },
  };
  for (const input of [
    { query: "*" },
    { query: " " },
    { query: "work", password: marker },
    { query: "work", limit: 11 },
    { query: "work", limit: NaN },
    Object.create({ query: "work" }),
    accessor,
  ]) {
    const f = fixture();

    // When: input validation runs at the module boundary.
    await expect(f.receiver.search(f.scope, input)).rejects.toThrow("INVALID_ARGUMENT");

    // Then: neither a durable reservation nor a metadata lookup is attempted.
    expect(f.calls).toEqual({ queries: 0, reservations: 0 });
  }
  const f = fixture();
  await expect(
    f.receiver.search(f.scope, { query: "work", connection_id: createConnectionId() }),
  ).rejects.toThrow("NOT_CONNECTED");
  expect(f.calls).toEqual({ queries: 0, reservations: 0 });
});

test("cancelling one context preserves other contexts while rollback and revoke fence their private copies", async () => {
  // Given: two conversation scopes have independent references under one connection/epoch.
  const f = fixture();
  const other = { ...f.scope, conversation_id: "other-conversation" };
  const own = await f.receiver.search(f.scope, { query: "work" });
  const foreign = await f.receiver.search(other, { query: "work" });

  // When: one conversation ends and another conversation still dispatches its own mapping.
  f.receiver.cancelScope(f.scope);
  await expect(
    f.receiver.withItemReference(
      f.scope,
      own.items[0]!.item_ref,
      "https://login.example.test",
      () => true,
    ),
  ).rejects.toThrow("GRANT_GONE");
  let dispatches = 0;
  await f.receiver.withItemReference(
    other,
    foreign.items[0]!.item_ref,
    "https://login.example.test",
    () => {
      dispatches++;
    },
  );
  expect(dispatches).toBe(1);
  f.advance(-1);

  // Then: a clock rollback fences the connection rather than extending another reference's life.
  await expect(
    f.receiver.withItemReference(
      other,
      foreign.items[0]!.item_ref,
      "https://login.example.test",
      () => true,
    ),
  ).rejects.toThrow("GRANT_GONE");
  await expect(f.receiver.search(other, { query: "work" })).rejects.toThrow("GRANT_GONE");
});

test("expiry cancels a held private copy even when the wall clock has stopped", async () => {
  // Given: a reference spends part of its lifetime idle before an internal dispatch begins.
  jest.useFakeTimers();
  const f = fixture();
  let held: { isZeroized: boolean } | undefined;
  let entered!: () => void;
  const started = new Promise<void>((resolve) => {
    entered = resolve;
  });
  try {
    const result = await f.receiver.search(f.scope, { query: "work" });
    jest.advanceTimersByTime(200000);
    const outcome = f.receiver
      .withItemReference(f.scope, result.items[0]!.item_ref, "https://login.example.test", (id) => {
        held = id;
        entered();
        return new Promise(() => {});
      })
      .then(
        () => "used",
        (error) => error.message,
      );
    await started;
    let completed = false;
    outcome.then(() => {
      completed = true;
    });

    // When: the original timer expires while the injected wall clock still reports the old value.
    jest.advanceTimersByTime(100000);
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();

    // Then: the temporary copy is cancelled and erased with the original mapping, not a later deadline.
    expect(held?.isZeroized).toBe(true);
    expect(completed).toBe(true);
    expect(await outcome).toBe("GRANT_GONE");
  } finally {
    f.receiver.revoke();
    jest.useRealTimers();
  }
});

test("trusted receiver operation IDs correlate every policy, quota and provider step without a public input field", async () => {
  // Given: the receiver minted one private operation ID before starting this query.
  const operation = crypto.randomUUID();
  const checks: unknown[] = [];
  const f = fixture({
    policy: {
      inspect: async (_scope, check) => {
        checks.push(check);
        return { active: true, opted_in: true, capability: "managed-discovery-v1", revision: 1 };
      },
    },
  });
  try {
    // When: the same trusted operation passes through all asynchronous authorization checks.
    await f.receiver.search(f.scope, { query: "work" }, operation);

    // Then: every check is bound to that operation, without accepting it from ordinary model input.
    expect(
      checks.length >= 3 &&
        checks.every(
          (check) =>
            (check as { request_id?: string }).request_id === operation &&
            (check as { operation?: string }).operation === "search",
        ),
    ).toBe(true);
    await expect(
      f.receiver.search(f.scope, { query: "work", request_id: operation }),
    ).rejects.toThrow("INVALID_ARGUMENT");
  } finally {
    f.receiver.revoke();
  }
});

test("an unknown or disabled policy erases old references without permanently disabling a fresh owner-approved query", async () => {
  // Given: a prior opted-in query created a volatile reference under the old policy.
  const f = fixture();
  try {
    const first = await f.receiver.search(f.scope, { query: "work" });

    // When: independent authority continuity is lost or the owner turns discovery off.
    f.receiver.invalidatePolicy();

    // Then: the old mapping is unusable, and a later genuinely authorized query receives a fresh handle.
    await expect(
      f.receiver.withItemReference(
        f.scope,
        first.items[0]!.item_ref,
        "https://login.example.test",
        () => {},
      ),
    ).rejects.toThrow("GRANT_GONE");
    f.policy.revision++;
    const next = await f.receiver.search(f.scope, { query: "work" });
    expect(next.items[0]!.item_ref === first.items[0]!.item_ref).toBe(false);
  } finally {
    f.receiver.revoke();
  }
});

test("an allowed metadata field cannot accidentally echo a known raw vault identifier", async () => {
  // Given: a provider mistakenly copied one raw identifier into an otherwise permitted item name.
  const rawId = crypto.randomUUID(),
    otherId = crypto.randomUUID();
  for (const items of [
    [{ internalItemId: rawId, name: "Login " + rawId, hosts: ["example.test"] }],
    [{ internalItemId: rawId, name: "Login " + rawId.toUpperCase(), hosts: ["example.test"] }],
    [
      { internalItemId: rawId, name: "Login " + otherId, hosts: ["example.test"] },
      { internalItemId: otherId, name: "Other login", hosts: ["example.test"] },
    ],
    [{ internalItemId: "example.test", name: "Login", hosts: ["example.test"] }],
  ]) {
    const f = fixture({
      provider: { search: async () => ({ status: "ok", items, truncated: false }) },
    });
    try {
      // When: this payload crosses the receiver's value-aware public projection boundary.
      const pending = f.receiver.search(f.scope, { query: "login" });

      // Then: a known raw ID never reaches an ordinary tool result through a permitted display field.
      await expect(pending).rejects.toThrow("PROTOCOL_ERROR");
    } finally {
      f.receiver.revoke();
    }
  }
});

test("known IDs retained from an earlier live query cannot leak through a later query's names", async () => {
  // Given: the receiver already owns one live private mapping from a previous query.
  const firstId = crypto.randomUUID();
  let queries = 0;
  const f = fixture({
    provider: {
      search: async () => ({
        status: "ok",
        items: [
          {
            internalItemId: queries++ ? crypto.randomUUID() : firstId,
            name: queries === 1 ? "First login" : "Other " + firstId,
            hosts: ["example.test"],
          },
        ],
        truncated: false,
      }),
    },
  });
  try {
    await f.receiver.search(f.scope, { query: "first" });

    // When: a different provider result accidentally embeds that already known raw ID.
    const pending = f.receiver.search(f.scope, { query: "other" });

    // Then: the receiver refuses before any ordinary result can disclose its private dictionary.
    await expect(pending).rejects.toThrow("PROTOCOL_ERROR");
  } finally {
    f.receiver.revoke();
  }
});
