import { expect, test } from "bun:test";

import { Receiver } from "../src/receiver.ts";

test("refuses production bootstrap and unknown private commands without exposing input", async () => {
  // Given: an unpaired receiver with no production key authority or approval capability.
  const receiver = new Receiver();
  const capabilities = await receiver.dispatch({ operation: "getCapabilities" });

  // When: unsupported profiles, extra fields or oversized commands reach its private facade.
  const rejected = await Promise.all([
    receiver.dispatch({ operation: "bootstrapSynthetic", profile: "production" }),
    receiver.dispatch({ operation: "getCapabilities", password: "fixture-only-secret" }),
    receiver.dispatch({ operation: "evaluate", source: "fixture-only-secret" }),
    receiver.dispatch("x".repeat(9000)),
  ]);

  // Then: capabilities are honest and errors neither reflect payloads nor activate a transport.
  expect(capabilities).toMatchObject({
    ok: true,
    production: false,
    fill: false,
    key_bootstrap: "synthetic-only",
  });
  expect(rejected.every((reply) => !reply.ok)).toBe(true);
  expect(JSON.stringify(rejected)).not.toContain("fixture-only-secret");
  expect(JSON.stringify(receiver)).toBe('"[REDACTED]"');
});

import { receiverFixture } from "./fixture.ts";

async function readyGrant(fixture: ReturnType<typeof receiverFixture>) {
  const capabilities = await fixture.receiver.dispatch(fixture.bootstrap);
  const context = fixture.context(capabilities.receiver_epoch);
  const pending = await fixture.receiver.dispatch({
    operation: "beginRequest",
    context,
    website: "https://example.test/login",
  });
  const command = { operation: "getRequestStatus", context, entry_id: pending.entry_id };
  let status = await fixture.receiver.dispatch(command);
  for (let index = 0; index < 6 && status.state === "pending"; index++)
    status = await fixture.receiver.dispatch(command);
  return { capabilities, context, pending, command, status };
}

test("keeps independent conversation, agent and browser grants behind one connection transport", async () => {
  // Given: one synthetic transport with an approved transient item for a specific execution context.
  const fixture = receiverFixture();
  try {
    const { capabilities, context, pending, command, status } = await readyGrant(fixture);

    // When: foreign owners, connections, epochs or execution contexts try to inspect that grant.
    const rejected = [];
    for (const [field, value] of Object.entries(context))
      rejected.push(
        await fixture.receiver.dispatch({
          ...command,
          context: { ...context, [field]: value + "-foreign" },
        }),
      );
    const second = await fixture.receiver.dispatch({
      operation: "beginRequest",
      context: { ...context, conversation_id: "conversation-b" },
      website: "https://example.test/login",
    });

    // Then: ownership is checked per grant, while the independent second context uses the same transport.
    expect(status.state).toBe("granted");
    expect(rejected.every((reply) => (reply.error as { code: string }).code === "GRANT_GONE")).toBe(
      true,
    );
    expect(second).toMatchObject({
      ok: true,
      state: "pending",
      receiver_epoch: capabilities.receiver_epoch,
    });
    expect(second.entry_id).not.toBe(pending.entry_id);
    expect(fixture.requests).toEqual(["example.test", "example.test"]);
    expect(JSON.stringify({ capabilities, pending, status, rejected })).not.toContain(
      fixture.credential.password,
    );
    expect(JSON.stringify(status)).not.toContain(fixture.credential.username);
  } finally {
    fixture.stop();
  }
});

test("expires grants at the original deadline and invalidates references on revoke", async () => {
  // Given: a granted item with a bounded lifetime and receiver epoch.
  const fixture = receiverFixture();
  try {
    const { context, command, status } = await readyGrant(fixture);
    expect(status.state).toBe("granted");

    // When: time reaches the exact TTL and the owning connection is then revoked.
    fixture.advance(300000);
    const expired = await fixture.receiver.dispatch(command);
    const revoked = await fixture.receiver.dispatch({
      operation: "revokeSession",
      user_id: context.user_id,
      connection_id: context.connection_id,
      receiver_epoch: context.receiver_epoch,
    });

    // Then: metadata reads never extend TTL and stale references cannot survive the epoch fence.
    expect(expired.state).toBe("expired");
    expect(revoked).toEqual({ ok: true, revoked: true });
    expect(await fixture.receiver.dispatch(command)).toMatchObject({
      ok: false,
      error: { code: "GRANT_GONE" },
    });
    expect(await fixture.receiver.dispatch({ operation: "getCapabilities" })).toMatchObject({
      ready: false,
    });
    expect(await fixture.receiver.dispatch(fixture.bootstrap)).toMatchObject({
      ok: true,
      ready: true,
    });
  } finally {
    fixture.stop();
  }
});

test("rejects unsafe configuration and malformed commands before network access", async () => {
  // Given: a receiver whose socket factory counts attempted external connections.
  let connections = 0;
  const receiver = new Receiver(() => {
    connections++;
    throw new Error("Unexpected network");
  });
  const fixture = receiverFixture();
  try {
    // When: bootstrap configuration is production, remote, malformed or contains an extra secret field.
    for (const command of [
      { ...fixture.bootstrap, profile: "production" },
      { ...fixture.bootstrap, relay_url: "ws://remote.test/ws" },
      { ...fixture.bootstrap, peer_fingerprint: "invalid" },
      { ...fixture.bootstrap, password: "canary" },
      { operation: "getCapabilities", extra: true },
      null,
      [],
      {},
      "x".repeat(9000),
    ])
      expect((await receiver.dispatch(command)).ok).toBe(false);

    // Then: no unsupported configuration reaches a socket or becomes a secret-bearing result.
    expect(connections).toBe(0);
  } finally {
    fixture.stop();
  }
});

for (const mode of ["deny", "wrong-origin", "delay"] as const)
  test(`handles ${mode} responses without fabricating a granted item`, async () => {
    // Given: a synthetic provider that denies, returns a foreign origin or fails to answer.
    const fixture = receiverFixture(mode);
    try {
      const { command, status } = await readyGrant(fixture);

      // When: its response is inspected, or the pending approval deadline passes.
      fixture.advance(180000);
      const final = await fixture.receiver.dispatch(command);

      // Then: the caller receives only the proper bounded final state or unavailable grant.
      if (mode === "deny") expect(status.state).toBe("denied");
      if (mode === "wrong-origin")
        expect(status).toMatchObject({ ok: false, error: { code: "GRANT_GONE" } });
      if (mode === "delay") expect(final.state).toBe("timed_out");
      expect(JSON.stringify({ status, final })).not.toContain(fixture.credential.password);
    } finally {
      fixture.stop();
    }
  });

test("recovers request capacity after terminal grants fill its bounded history", async () => {
  // Given: one connection has accumulated twenty terminal denial receipts.
  const fixture = receiverFixture("deny");
  try {
    const capabilities = await fixture.receiver.dispatch(fixture.bootstrap);
    const context = fixture.context(capabilities.receiver_epoch);
    let first: unknown;
    for (let index = 0; index < 21; index++) {
      // When: another independent sample request is completed without reopening the transport.
      const pending = await fixture.receiver.dispatch({
        operation: "beginRequest",
        context,
        website: "https://example.test/login",
      });
      expect(pending.ok).toBe(true);
      if (index === 0) first = pending.entry_id;
      for (let attempt = 0; attempt < 4; attempt++)
        await fixture.receiver.dispatch({
          operation: "getRequestStatus",
          context,
          entry_id: pending.entry_id,
        });
    }

    // Then: bounded receipt eviction frees capacity and forgotten handles disclose no metadata.
    expect(
      await fixture.receiver.dispatch({ operation: "getRequestStatus", context, entry_id: first }),
    ).toMatchObject({ ok: false, error: { code: "GRANT_GONE" } });
    expect(fixture.requests).toHaveLength(21);
  } finally {
    fixture.stop();
  }
});

test("checks the existing origin policy before sending any request", async () => {
  // Given: a ready connection that must reject local or malformed target URLs.
  const fixture = receiverFixture("delay");
  try {
    const capabilities = await fixture.receiver.dispatch(fixture.bootstrap);
    const context = fixture.context(capabilities.receiver_epoch);

    // When: localhost aliases or malformed URLs are submitted through the private facade.
    for (const [website, code] of [
      ["https://localhost./", "INVALID_ARGUMENT"],
      ["https://foo.localhost/", "INSECURE_ORIGIN"],
      ["not a URL", "INVALID_ARGUMENT"],
    ]) {
      expect(
        await fixture.receiver.dispatch({ operation: "beginRequest", context, website }),
      ).toMatchObject({ ok: false, error: { code } });
    }

    // Then: no provider request is emitted for an origin the shared policy rejects.
    expect(fixture.requests).toEqual([]);
  } finally {
    fixture.stop();
  }
});

test("bounds messages at ingress and fences callbacks queued by a closed socket", async () => {
  // Given: a ready connection with one pending sample request.
  const fixture = receiverFixture("delay");
  try {
    await readyGrant(fixture);
    const old = fixture.socket;

    // When: seventeen provider messages arrive in one turn, before the processing queue drains.
    for (let index = 0; index < 17; index++) old.answer();
    const closed = await fixture.receiver.dispatch({ operation: "getCapabilities" });

    // Then: queue overflow closes immediately and old queued handlers cannot affect a new epoch.
    expect(closed.ready).toBe(false);
    expect(await fixture.receiver.dispatch(fixture.bootstrap)).toMatchObject({
      ok: true,
      ready: true,
    });
    old.incoming({ AuthChallenge: new Array(32).fill(1) });
    await Promise.resolve();
    expect(await fixture.receiver.dispatch({ operation: "getCapabilities" })).toMatchObject({
      ready: true,
    });
  } finally {
    fixture.stop();
  }
});

test("accepts pinned optional credential fields and discards fields outside the current proof", async () => {
  // Given: the published v0 CredentialData includes domain, credentialId, notes and optional totp.
  const fixture = receiverFixture("full");
  try {
    // When: that source-shaped encrypted response reaches the receiver.
    const { status } = await readyGrant(fixture);

    // Then: permitted optional fields do not break compatibility or leak through metadata.
    expect(status.state).toBe("granted");
    expect(JSON.stringify(status)).not.toContain("fixture-note");
    expect(JSON.stringify(status)).not.toContain("fixture-item-id");
  } finally {
    fixture.stop();
  }
});

test("drops unknown, duplicate and late response IDs without granting again", async () => {
  // Given: a pending request and an authenticated provider sharing the current connection epoch.
  const fixture = receiverFixture("delay");
  try {
    const { command } = await readyGrant(fixture);

    // When: an unknown ID precedes the genuine answer, followed by a duplicate and expired reply.
    fixture.socket.answer("unknown-request");
    for (let index = 0; index < 4; index++) await fixture.receiver.dispatch(command);
    expect(await fixture.receiver.dispatch(command)).toMatchObject({ state: "pending" });
    fixture.socket.answer();
    for (let index = 0; index < 4; index++) await fixture.receiver.dispatch(command);
    const granted = await fixture.receiver.dispatch(command);
    fixture.socket.answer();
    for (let index = 0; index < 4; index++) await fixture.receiver.dispatch(command);
    expect(await fixture.receiver.dispatch(command)).toEqual(granted);
    fixture.advance(300000);
    await fixture.receiver.dispatch(command);
    fixture.socket.answer();
    for (let index = 0; index < 4; index++) await fixture.receiver.dispatch(command);

    // Then: responses do not re-request, extend lifetime or resurrect the released item.
    expect(granted.state).toBe("granted");
    expect(await fixture.receiver.dispatch(command)).toMatchObject({ state: "expired" });
    expect(fixture.requests).toEqual(["example.test"]);
  } finally {
    fixture.stop();
  }
});

test("fences grants when a request cannot be sent instead of retaining a phantom pending request", async () => {
  // Given: the private facade has a ready transport whose underlying socket fails on send.
  const fixture = receiverFixture("delay");
  try {
    const capabilities = await fixture.receiver.dispatch(fixture.bootstrap);
    fixture.socket.send = () => {
      throw new Error("Synthetic socket failure");
    };

    // When: a new provider request cannot leave that socket.
    const result = await fixture.receiver.dispatch({
      operation: "beginRequest",
      context: fixture.context(capabilities.receiver_epoch),
      website: "https://example.test",
    });

    // Then: the transport is fenced and the result is a stable non-secret relay error.
    expect(result).toMatchObject({ ok: false, error: { code: "RELAY_UNAVAILABLE" } });
    expect(await fixture.receiver.dispatch({ operation: "getCapabilities" })).toMatchObject({
      ready: false,
    });
    expect(fixture.requests).toEqual([]);
  } finally {
    fixture.stop();
  }
});

for (const data of ["é".repeat(131583), new ArrayBuffer(1)])
  test(`rejects ${typeof data === "string" ? "oversized UTF-8" : "binary"} frames before queuing`, async () => {
    // Given: one ready receiver with no pending provider input.
    const fixture = receiverFixture();
    try {
      await fixture.receiver.dispatch(fixture.bootstrap);

      // When: a non-text or over-budget message arrives from the socket.
      fixture.socket.dispatchEvent(new MessageEvent("message", { data }));

      // Then: no asynchronous parsing or queued work can leave that session active.
      expect(await fixture.receiver.dispatch({ operation: "getCapabilities" })).toMatchObject({
        ready: false,
      });
    } finally {
      fixture.stop();
    }
  });

test("accepts a source-shaped nullable optional error beside a genuine credential", async () => {
  // Given: a pending request and a pinned response payload whose optional error is null.
  const fixture = receiverFixture("delay");
  try {
    const { command } = await readyGrant(fixture);

    // When: the authenticated provider serializes the absent error as null.
    fixture.socket.answer(undefined, { error: null });
    for (let index = 0; index < 4; index++) await fixture.receiver.dispatch(command);

    // Then: absence of an error does not turn a legitimate credential into a denial.
    expect(await fixture.receiver.dispatch(command)).toMatchObject({ ok: true, state: "granted" });
  } finally {
    fixture.stop();
  }
});

test("requires a canonical string grant ID instead of coercing private status commands", async () => {
  // Given: a live opaque grant owned by the current request context.
  const fixture = receiverFixture("delay");
  try {
    const { pending, command } = await readyGrant(fixture);

    // When: malformed handles include an array that stringifies to that valid grant ID.
    const rejected = [];
    for (const entry_id of [[pending.entry_id], { id: pending.entry_id }, 1, null, "bwg_invalid"])
      rejected.push(await fixture.receiver.dispatch({ ...command, entry_id }));

    // Then: every malformed handle is rejected before lookup and valid status retains its string ID.
    expect(rejected).toEqual(new Array(5).fill({ ok: false, error: { code: "INVALID_ARGUMENT" } }));
    expect(await fixture.receiver.dispatch(command)).toMatchObject({
      ok: true,
      entry_id: pending.entry_id,
      state: "pending",
    });
  } finally {
    fixture.stop();
  }
});
