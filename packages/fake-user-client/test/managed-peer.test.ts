import { expect, jest, test } from "bun:test";

import {
  createConnectionId,
  decodeManagedPeerMessage,
  decodeProtocolMessage,
  encodeManagedPeerMessage,
  encodeProtocolMessage,
  MANAGED_DISCOVERY_PROFILE,
  managedScopeDigest,
  NoiseHandshake,
  SecretBytes,
} from "@salir/gbb-common/browser";

import { ManagedFixturePeer } from "../src/managed-peer.ts";

function fixture(
  options: {
    secretInputs?: boolean;
    rejectSend?: boolean;
    wideIds?: boolean;
    wideCredential?: boolean;
  } = {},
) {
  const psk = SecretBytes.fromBytes(crypto.getRandomValues(new Uint8Array(32)));
  const initiator = new NoiseHandshake("initiator", psk),
    responder = new NoiseHandshake("responder", psk);
  responder.readMessage(initiator.writeMessage());
  initiator.readMessage(responder.writeMessage());
  const remote = initiator.finish(),
    transport = responder.finish();
  psk.zeroize();
  let time = Date.now();
  const samples = Array.from({ length: options.wideIds ? 10 : 2 }, (_, n) => ({
    internalItemId: options.wideIds ? "界".repeat(1000) + n : crypto.randomUUID(),
    name: n ? "Work login" : "Personal login",
    hosts: ["login.example.test"],
    username: options.wideCredential ? "u".repeat(4096) : "u-" + crypto.randomUUID(),
    password: options.wideCredential
      ? "\n".repeat(10000) + "p".repeat(6384)
      : "p-" + crypto.randomUUID(),
  }));
  const frames: Uint8Array[] = [];
  const inputs = options.secretInputs
    ? samples.map((item) => ({
        ...item,
        username: SecretBytes.fromUtf8(item.username),
        password: SecretBytes.fromUtf8(item.password),
      }))
    : samples;
  const peer = new ManagedFixturePeer({
    transport,
    items: inputs,
    send: (frame) => {
      if (options.rejectSend) throw new Error("PRIVATE_SINK_FAILURE");
      frames.push(frame);
    },
    now: () => time,
  });
  const context = {
    user_id: "owner",
    connection_id: createConnectionId(),
    conversation_id: "conversation",
    agent_id: "agent",
    browser_id: "browser",
    receiver_epoch: crypto.randomUUID(),
  };
  function base() {
    return {
      type: "gbb_managed_peer",
      profile: MANAGED_DISCOVERY_PROFILE,
      requestId: crypto.randomUUID(),
      receiverEpoch: context.receiver_epoch,
      scopeDigest: managedScopeDigest(context),
      policyRevision: 1,
      timestamp: time,
    };
  }
  function send(message: unknown) {
    const secret = encodeManagedPeerMessage(message);
    try {
      peer.receive(
        encodeProtocolMessage({
          type: "credential-request",
          encrypted: Buffer.from(remote.encrypt(secret)).toString("base64"),
        }),
      );
    } finally {
      secret.zeroize();
    }
  }
  function reply() {
    const outer = decodeProtocolMessage(frames.shift()!);
    if (outer.type !== "credential-response") throw new Error("TEST_PROTOCOL");
    const secret = remote.decrypt(Buffer.from(outer.encrypted, "base64"));
    try {
      return decodeManagedPeerMessage(secret);
    } finally {
      secret.zeroize();
    }
  }
  function negotiate() {
    send({ ...base(), kind: "capabilities-request", nonce: crypto.randomUUID() });
    return reply();
  }
  function release(index = 1) {
    const binding = base();
    const message = {
      ...binding,
      kind: "credential-release",
      origin: "https://login.example.test",
      approvalNonce: crypto.randomUUID(),
      request: {
        type: "credential_request",
        requestId: binding.requestId,
        timestamp: binding.timestamp,
        query: { id: samples[index]!.internalItemId },
      },
    };
    send(message);
    return message;
  }
  function close() {
    peer.close();
    remote.zeroize();
    for (const item of inputs) {
      if (item.username instanceof SecretBytes) item.username.zeroize();
      if (item.password instanceof SecretBytes) item.password.zeroize();
    }
  }
  return {
    peer,
    samples,
    frames,
    context,
    base,
    send,
    reply,
    negotiate,
    release,
    close,
    advance: (delta: number) => {
      time += delta;
    },
  };
}

test("managed fixture discovery uses real encrypted metadata and never releases credentials implicitly", () => {
  // Given: the deliberately configured fixture peer has two logins at the same host.
  const f = fixture();
  try {
    f.negotiate();

    // When: an authenticated receiver searches metadata, then selects the work item by exact raw ID internally.
    f.send({ ...f.base(), kind: "credential-discover", query: "login", limit: 1 });
    const found = f.reply();
    f.release();

    // Then: metadata is bounded, the targeted request remains pending, and no secret-bearing response exists.
    expect(
      found.kind === "credential-discover-response" &&
        found.status === "ok" &&
        found.items.length === 1 &&
        found.truncated,
    ).toBe(true);
    const metadata = JSON.stringify(found);
    expect(
      f.samples.every(
        (item) => !metadata.includes(item.password) && !metadata.includes(item.username),
      ),
    ).toBe(true);
    expect(f.frames.length).toBe(0);
    const pending = f.peer.management.pending();
    expect(pending.length).toBe(1);
    expect(
      f.samples.every(
        (item) =>
          !JSON.stringify(pending).includes(item.internalItemId) &&
          !JSON.stringify(pending).includes(item.password),
      ),
    ).toBe(true);
    expect(f.peer.assurance).toEqual({ production: false, fresh_approval_verified: false });
    expect(f.peer.activity).toEqual({ capabilities: 1, searches: 1, releases: 1 });
  } finally {
    f.close();
  }
});

test("only an exact single-use owner fixture decision releases the selected item", () => {
  // Given: the peer is waiting for a private owner decision for one requested login.
  const f = fixture();
  try {
    f.negotiate();
    const request = f.release();
    const pending = f.peer.management.pending()[0]!;
    const decision = { ...pending, decision: "approve" };
    delete (decision as Record<string, unknown>).item_name;
    delete (decision as Record<string, unknown>).origin;

    // When: incorrect scope, nonce, operation or selection references attempt to authorize the release.
    for (const patch of [
      { request_id: crypto.randomUUID() },
      { scope_digest: "0".repeat(64) },
      { approval_nonce: crypto.randomUUID() },
      { decision_ref: crypto.randomUUID() },
      { decision: "cached" },
    ])
      expect(() => f.peer.management.decide({ ...decision, ...patch })).toThrow(
        "FIXTURE_DECISION_DENIED",
      );
    expect(f.frames.length).toBe(0);
    f.peer.management.decide(decision);
    const released = f.reply();

    // Then: only the requested item is encrypted back, with an explicit fixture-only decision and no replay.
    expect(
      released.kind === "credential-release-response" &&
        released.status === "approved" &&
        released.requestId === request.requestId &&
        released.decisionSource === "explicit-owner-fixture" &&
        released.credential.password === f.samples[1]!.password &&
        released.credential.username === f.samples[1]!.username,
    ).toBe(true);
    expect(() => f.peer.management.decide(decision)).toThrow("FIXTURE_DECISION_DENIED");
    expect(f.frames.length).toBe(0);
    expect(f.peer.management.pending().length).toBe(0);
  } finally {
    f.close();
  }
});

test("denial, timeout and cancellation cannot produce a later approved response", () => {
  // Given: every managed release needs its own still-pending explicit fixture decision.
  jest.useFakeTimers();
  const f = fixture();
  try {
    f.negotiate();
    f.release();
    const denied = f.peer.management.pending()[0]!;
    f.peer.management.decide({
      request_id: denied.request_id,
      scope_digest: denied.scope_digest,
      approval_nonce: denied.approval_nonce,
      decision_ref: denied.decision_ref,
      decision: "deny",
    });
    const result = f.reply();
    expect(result.kind === "credential-release-response" && result.status === "denied").toBe(true);

    // When: the next request expires and another is explicitly cancelled.
    f.release();
    const expired = f.peer.management.pending()[0]!;
    jest.advanceTimersByTime(180000);
    f.advance(180000);
    const timedOut = f.reply();
    expect(timedOut.kind === "credential-release-response" && timedOut.status === "timeout").toBe(
      true,
    );
    const active = f.release();
    const cancelled = f.peer.management.pending()[0]!;
    f.send({ ...f.base(), kind: "cancel", cancelRequestId: active.requestId });
    const cancelledRelease = f.reply(),
      cancellation = f.reply();

    // Then: cancellation acknowledges only peer-side pending state, and all old decisions are irreversible.
    expect(
      cancelledRelease.kind === "credential-release-response" &&
        cancelledRelease.status === "denied",
    ).toBe(true);
    expect(cancellation.kind === "cancel-response" && cancellation.state === "cancelled").toBe(
      true,
    );
    for (const item of [denied, expired, cancelled])
      expect(() =>
        f.peer.management.decide({
          request_id: item.request_id,
          scope_digest: item.scope_digest,
          approval_nonce: item.approval_nonce,
          decision_ref: item.decision_ref,
          decision: "approve",
        }),
      ).toThrow("FIXTURE_DECISION_DENIED");
    expect(f.frames.length).toBe(0);
  } finally {
    f.close();
    jest.useRealTimers();
  }
});

test("wrong origin, missing IDs, locked vaults and unnegotiated contexts never expose a credential", () => {
  // Given: a managed fixture has not accepted an unbound context or a wrong destination.
  const f = fixture();
  try {
    expect(() => f.release()).toThrow("PROTOCOL_ERROR");
    f.negotiate();
    const binding = f.base();
    f.send({
      ...binding,
      kind: "credential-release",
      origin: "https://other.invalid",
      approvalNonce: crypto.randomUUID(),
      request: {
        type: "credential_request",
        requestId: binding.requestId,
        timestamp: binding.timestamp,
        query: { id: f.samples[1]!.internalItemId },
      },
    });
    const wrongOrigin = f.reply();
    expect(
      wrongOrigin.kind === "credential-release-response" && wrongOrigin.status === "not-found",
    ).toBe(true);

    // When: the private owner locks the vault while an approval is still pending.
    f.release();
    const pending = f.peer.management.pending()[0]!;
    f.peer.management.setLocked(true);
    const lockedRelease = f.reply();
    f.send({ ...f.base(), kind: "credential-discover", query: "login", limit: 10 });
    const search = f.reply();

    // Then: pending decisions are invalidated and discovery returns only a fixed locked state.
    expect(
      lockedRelease.kind === "credential-release-response" && lockedRelease.status === "locked",
    ).toBe(true);
    expect(search.kind === "credential-discover-response" && search.status === "locked").toBe(true);
    expect(() =>
      f.peer.management.decide({
        request_id: pending.request_id,
        scope_digest: pending.scope_digest,
        approval_nonce: pending.approval_nonce,
        decision_ref: pending.decision_ref,
        decision: "approve",
      }),
    ).toThrow("FIXTURE_DECISION_DENIED");
  } finally {
    f.close();
  }
});

test("registrable discovery hosts never widen the selected credential's exact vault destination", () => {
  // Given: public metadata intentionally reduces the actual login host to its registrable domain.
  const f = fixture();
  try {
    f.negotiate();

    // When: a selected item is requested for another subdomain or another port of the same host.
    for (const origin of ["https://other.example.test", "https://login.example.test:8443"]) {
      const base = f.base();
      f.send({
        ...base,
        kind: "credential-release",
        origin,
        approvalNonce: crypto.randomUUID(),
        request: {
          type: "credential_request",
          requestId: base.requestId,
          timestamp: base.timestamp,
          query: { id: f.samples[1]!.internalItemId },
        },
      });

      // Then: no decision can authorize fabricating a returned credential origin from registrable metadata.
      expect(f.frames.length === 1).toBe(true);
      const reply = f.reply();
      expect(reply.kind === "credential-release-response" && reply.status === "not-found").toBe(
        true,
      );
      expect(f.peer.management.pending().length).toBe(0);
    }
  } finally {
    f.close();
  }
});

test("replayed operations and cancelled foreign scopes cannot authorize a different pending selection", () => {
  // Given: the managed peer has an operation pending under one exact context and policy revision.
  const f = fixture();
  try {
    f.negotiate();
    const request = f.release();

    // When: an authenticated sender re-encrypts an old operation or cancels from a different scope.
    expect(() => f.send(request)).toThrow("PROTOCOL_ERROR");
    f.send({
      ...f.base(),
      kind: "capabilities-request",
      nonce: crypto.randomUUID(),
      scopeDigest: "0".repeat(64),
    });
    f.reply();
    f.send({
      ...f.base(),
      kind: "cancel",
      cancelRequestId: request.requestId,
      scopeDigest: "0".repeat(64),
    });
    const reply = f.reply();

    // Then: the unrelated cancellation reports uncertainty and leaves the original owner decision pending.
    expect(reply.kind === "cancel-response" && reply.state === "unknown").toBe(true);
    expect(f.peer.management.pending().length).toBe(1);
  } finally {
    f.close();
  }
});

test("private decision parser never invokes getters and refuses diagnostics-bearing extra fields", () => {
  // Given: a pending selection can be approved only by an exact private owner command.
  const f = fixture({ secretInputs: true });
  try {
    f.negotiate();
    f.release();
    const pending = f.peer.management.pending()[0]!;
    const valid = {
      request_id: pending.request_id,
      approval_nonce: pending.approval_nonce,
      scope_digest: pending.scope_digest,
      decision_ref: pending.decision_ref,
      decision: "approve",
    };
    let calls = 0;
    const getter = { ...valid };
    Object.defineProperty(getter, "decision", {
      get() {
        calls++;
        throw new Error("PRIVATE_DIAGNOSTIC");
      },
    });

    // When: malformed, extended or accessor-bearing decisions reach the private fixture parser.
    for (const raw of [null, [], { ...valid, credentialId: f.samples[0]!.internalItemId }, getter])
      expect(() => f.peer.management.decide(raw)).toThrow("FIXTURE_DECISION_DENIED");

    // Then: no getter runs, no reply is emitted, and a valid explicit decision still selects the correct clone.
    expect(calls).toBe(0);
    expect(f.frames.length).toBe(0);
    f.peer.management.decide(valid);
    const reply = f.reply();
    expect(
      reply.kind === "credential-release-response" &&
        reply.status === "approved" &&
        reply.credential.password === f.samples[1]!.password,
    ).toBe(true);
  } finally {
    f.close();
  }
});

test("clock rollback, malformed encrypted input and failed wire output fence the fixture", () => {
  // Given: each isolated managed fixture has a live or pending encrypted operation.
  const rollback = fixture(),
    malformed = fixture(),
    failed = fixture({ rejectSend: true });
  try {
    rollback.negotiate();
    rollback.release();
    rollback.advance(-1);

    // When: clock continuity, authenticated framing or the outbound wire fails.
    expect(() => rollback.peer.management.pending()).toThrow("PROTOCOL_ERROR");
    expect(() => malformed.peer.receive(Uint8Array.of(255))).toThrow("PROTOCOL_ERROR");
    expect(() => failed.negotiate()).toThrow("PROTOCOL_ERROR");

    // Then: no private decision or further wire traffic can resurrect these fixture sessions.
    for (const f of [rollback, malformed, failed]) {
      expect(() => f.peer.management.pending()).toThrow("FIXTURE_DECISION_DENIED");
      expect(() => f.peer.management.setLocked(false)).toThrow("FIXTURE_DECISION_DENIED");
      expect(f.frames.length).toBe(0);
    }
  } finally {
    rollback.close();
    malformed.close();
    failed.close();
  }
});

test("large private identifiers truncate metadata by aggregate wire bytes without narrowing the ten-result limit", () => {
  // Given: ten valid private identifiers can exceed the pinned transport's aggregate byte budget.
  const f = fixture({ wideIds: true });
  try {
    f.negotiate();

    // When: the managed peer answers the canonical maximum result count.
    f.send({ ...f.base(), kind: "credential-discover", query: "login", limit: 10 });
    const reply = f.reply();

    // Then: it returns a bounded partial catalog with explicit truncation instead of breaking the channel.
    expect(
      reply.kind === "credential-discover-response" &&
        reply.status === "ok" &&
        reply.items.length > 0 &&
        reply.items.length < 10 &&
        reply.truncated,
    ).toBe(true);
  } finally {
    f.close();
  }
});

test("an approved fixture value too large for the actual wire returns an explicit unsupported outcome", () => {
  // Given: valid individual string lengths can still exceed the aggregate pinned wire budget.
  const f = fixture({ wideCredential: true });
  try {
    f.negotiate();
    f.release();
    const pending = f.peer.management.pending()[0]!;
    const { item_name, origin, ...decision } = pending;

    // When: the explicit owner fixture decision consumes that exact pending request.
    f.peer.management.decide({ ...decision, decision: "approve" });
    const response = f.reply();

    // Then: unsupported transport data is never emitted as an oversized or partial credential.
    expect(
      response.kind === "credential-release-response" && response.status === "unsupported",
    ).toBe(true);
    expect(f.peer.management.pending().length).toBe(0);
  } finally {
    f.close();
  }
});
