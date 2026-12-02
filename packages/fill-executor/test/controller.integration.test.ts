import { Database } from "bun:sqlite";
import { expect, spyOn, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { createConnectionId, createRequestId } from "@salir/gbb-common";
import { openSqliteRepository } from "@salir/gbb-common/repository/sqlite";

import { receiverFixture } from "../../browser-receiver/test/fixture.ts";
import { LocalKeyAuthority } from "../../key-authority/src/authority.ts";
import { type ControllerOptions, OpaqueController } from "../src/controller.ts";

async function controllerFixture(mode: "approve" | "deny" | "delay" = "approve") {
  const scratch = await mkdtemp(join(tmpdir(), "gbb-controller-contract-"));
  const peer = receiverFixture();
  const connection_id = createConnectionId();
  const user_id = "owner-a";
  const authority = await LocalKeyAuthority.open({
    directory: join(scratch, "authority"),
    now: peer.now,
  });
  const provision = await authority.provision({
    user_id,
    connection_id,
    relay_url: peer.bootstrap.relay_url,
    peer_fingerprint: peer.bootstrap.peer_fingerprint,
  });
  const psk = provision.psk.expose((bytes) => bytes.slice());
  provision.psk.zeroize();
  const receiver = receiverFixture(mode, {
    psk,
    receiver: {
      authority: authority.configuration,
      buildId: "receiver-local-1",
      monotonic: () => 0,
    },
  });
  psk.fill(0);
  const offer = await receiver.receiver.dispatch({
    operation: "prepareEnrollment",
    profile: "local-sealed-v1",
    user_id,
    connection_id,
  });
  const artifact_sha256 = "b".repeat(64);
  const enrolled = await authority.enroll({
    pairing_ref: provision.pairing_ref,
    offer: offer.offer as never,
    artifact_sha256,
    controller_id: "controller-local",
  });
  const calls: string[] = [];
  let journalOptions: Parameters<ControllerOptions["journal"]>[0];
  let journalRepository!: ReturnType<ControllerOptions["journal"]>["repository"];
  const controllerOptions: ControllerOptions = {
    profile: "local-sealed-v1",
    user_id,
    connection_id,
    enrollment_ref: enrolled.enrollment_ref,
    artifact_sha256,
    authority,
    bridge: {
      async command(command: unknown) {
        calls.push(String((command as { operation: unknown }).operation));
        const result = await receiver.receiver.dispatch(command);
        return (command as { operation: string }).operation === "getCapabilities"
          ? { ...result, artifact_sha256 }
          : result;
      },
    },
    journal: (options) => {
      journalOptions = options;
      const opened = openSqliteRepository(
        join(scratch, "metadata.sqlite"),
        resolve(import.meta.dir, "../../../migrations"),
        options,
      );
      journalRepository = opened.repository;
      return opened;
    },
    now: receiver.now,
  };
  const controller = new OpaqueController(controllerOptions);
  return {
    bridge: controllerOptions.bridge,
    repository: journalRepository,
    restartController: () => new OpaqueController(controllerOptions),
    openJournal: () =>
      openSqliteRepository(
        join(scratch, "metadata.sqlite"),
        resolve(import.meta.dir, "../../../migrations"),
        journalOptions,
      ),
    controller,
    calls,
    user_id,
    connection_id,
    receiver,
    authority,
    scratch,
    stop: async () => {
      await controller.close();
      receiver.stop();
      peer.stop();
      await authority.close();
      await rm(scratch, { recursive: true, force: true });
    },
  };
}

test("orchestrates randomized authority bootstrap and independent opaque grants with a real metadata journal", async () => {
  // Given: a separately held random authority, actual receiver protocol and durable metadata journal.
  const fixture = await controllerFixture();
  try {
    expect(await fixture.controller.connect()).toMatchObject({
      ok: true,
      ready: true,
      production: false,
    });
    const context_ref = fixture.controller.management.openContext({
      conversation_id: "conversation-a",
      agent_id: "agent-a",
      browser_id: "browser-a",
    });

    // When: the controller reserves a request before dispatching and reconciles the encrypted result.
    const pending = await fixture.controller.dispatch({
      operation: "request",
      context_ref,
      input: {
        goal: "Sign in",
        logins: [{ website: "https://example.test/login", reason: "Continue task" }],
      },
    });
    expect(pending).toMatchObject({ ok: true, status: "pending_approval" });
    const entry_id = (pending.grants as Array<{ entry_id: string }>)[0]!.entry_id;
    const status = await fixture.controller.dispatch({
      operation: "status",
      context_ref,
      entry_id,
    });

    // Then: only correlated grant metadata reaches the host and a foreign context cannot inspect it.
    expect(status).toMatchObject({ ok: true, entry_id, state: "granted" });
    const foreign = fixture.controller.management.openContext({
      conversation_id: "conversation-b",
      agent_id: "agent-a",
      browser_id: "browser-a",
    });
    expect(
      await fixture.controller.dispatch({ operation: "status", context_ref: foreign, entry_id }),
    ).toMatchObject({ ok: false, error: { code: "GRANT_GONE" } });
    expect(JSON.stringify({ pending, status })).not.toContain(fixture.receiver.credential.password);
    const events = await fixture.controller.dispatch({ operation: "events", context_ref });
    expect(events).toMatchObject({ ok: true });
    expect((events.events as unknown[]).length).toBeGreaterThan(0);
  } finally {
    await fixture.stop();
  }
}, 15000);

test("recovers a lost initial checkpoint acknowledgment without replaying the consumed capsule", async () => {
  // Given: the independent authority commits the initial state but its first reply is lost.
  const fixture = await controllerFixture();
  const checkpoint = fixture.authority.checkpoint.bind(fixture.authority);
  let lost = true;
  fixture.authority.checkpoint = async (submission) => {
    const result = await checkpoint(submission);
    if (lost) {
      lost = false;
      throw new Error("Synthetic lost acknowledgment");
    }
    return result;
  };
  try {
    // When: the local operator retries connection completion while that receiver epoch remains live.
    expect(await fixture.controller.connect()).toMatchObject({ ok: false });
    const completed = await fixture.controller.connect();

    // Then: the controller retries checkpoint acknowledgment rather than requesting another key release.
    expect(completed).toMatchObject({ ok: true, ready: true });
    expect(fixture.receiver.requests).toEqual([]);
  } finally {
    await fixture.stop();
  }
}, 15000);

test("rejects an encrypted old approval after restoring the same Noise keys into a fresh receiver epoch", async () => {
  // Given: an independently checkpointed connection with an outstanding old-context approval.
  const scratch = await mkdtemp(join(tmpdir(), "gbb-recovery-correlation-"));
  const clock = receiverFixture("delay");
  const authority = await LocalKeyAuthority.open({
    directory: join(scratch, "authority"),
    now: clock.now,
  });
  const user_id = "owner-a",
    connection_id = createConnectionId(),
    artifact_sha256 = "c".repeat(64);
  const provision = await authority.provision({
    user_id,
    connection_id,
    relay_url: clock.bootstrap.relay_url,
    peer_fingerprint: clock.bootstrap.peer_fingerprint,
  });
  const psk = provision.psk.expose((bytes) => bytes.slice());
  provision.psk.zeroize();
  const fixture = receiverFixture("delay", {
    psk,
    receiver: { authority: authority.configuration, buildId: "recovery-proof", monotonic: () => 0 },
  });
  psk.fill(0);
  const enroll = async () => {
    const result = await fixture.receiver.dispatch({
      operation: "prepareEnrollment",
      profile: "local-sealed-v1",
      user_id,
      connection_id,
    });
    const offer = result.offer as import("@salir/gbb-common").ReceiverEnrollmentOffer;
    const enrollment = await authority.enroll({
      pairing_ref: provision.pairing_ref,
      offer,
      artifact_sha256,
      controller_id: "supervisor",
    });
    const capsule = await authority.issueCapsule(enrollment.enrollment_ref);
    const boot = await fixture.receiver.dispatch({
      operation: "beginBootstrap",
      capsule,
      lease: await authority.issueLease(enrollment.enrollment_ref),
    });
    expect(boot.ok).toBe(true);
    const ack = await authority.checkpoint(
      boot.checkpoint as import("@salir/gbb-common").CheckpointSubmission,
    );
    expect(await fixture.receiver.dispatch({ operation: "ackCheckpoint", ack })).toMatchObject({
      ok: true,
      ready: true,
    });
    return { offer, enrollment };
  };
  const checkpoint = async () => {
    const result = await fixture.receiver.dispatch({ operation: "exportCheckpoint" });
    const ack = await authority.checkpoint(
      result.checkpoint as import("@salir/gbb-common").CheckpointSubmission,
    );
    await fixture.receiver.dispatch({ operation: "ackCheckpoint", ack });
  };
  try {
    const first = await enroll();
    const context = { ...fixture.context(first.offer.receiver_epoch), user_id, connection_id };
    const host_intent_id = crypto.randomUUID();
    const old = await fixture.receiver.dispatch({
      operation: "beginRequest",
      context,
      website: "https://example.test",
      entry_id: (await import("@salir/gbb-common")).createGrantId(),
      host_intent_id,
    });
    expect(old.ok).toBe(true);
    const late = fixture.socket.encryptedAnswer(old.protocol_request_id as string);
    await checkpoint();

    // When: the old receiver closes, its lease expires, and management independently enrolls a fresh epoch.
    await fixture.receiver.dispatch({
      operation: "revokeSession",
      user_id,
      connection_id,
      receiver_epoch: first.offer.receiver_epoch,
    });
    clock.advance(5001);
    fixture.advance(5001);
    const recovered = await enroll();
    const nextContext = {
      ...context,
      receiver_epoch: recovered.offer.receiver_epoch,
      agent_id: "agent-b",
    };
    const next = await fixture.receiver.dispatch({
      operation: "beginRequest",
      context: nextContext,
      website: "https://example.test",
      entry_id: (await import("@salir/gbb-common")).createGrantId(),
      host_intent_id,
    });
    fixture.socket.application(late);
    await checkpoint();
    const status = { operation: "getRequestStatus", context: nextContext, entry_id: next.entry_id };

    // Then: the old authenticated ciphertext advances Noise safely but cannot grant the new context.
    expect(next).toMatchObject({ ok: true, state: "pending" });
    expect(next.protocol_request_id).not.toBe(old.protocol_request_id);
    expect(await fixture.receiver.dispatch(status)).toMatchObject({ state: "pending" });
    fixture.socket.answer(next.protocol_request_id as string);
    // And: only a response to the new epoch-bound wire ID can become a checkpointed grant.
    await fixture.receiver.dispatch(status);
    await checkpoint();
    expect(await fixture.receiver.dispatch(status)).toMatchObject({ state: "granted" });
  } finally {
    fixture.stop();
    clock.stop();
    await authority.close();
    await rm(scratch, { recursive: true, force: true });
  }
}, 15000);

test("durably disconnects even when independent remote cleanup is unavailable", async () => {
  // Given: an active connection whose independent authority becomes unreachable during disconnect.
  const fixture = await controllerFixture();
  try {
    expect(await fixture.controller.connect()).toMatchObject({ ok: true });
    fixture.authority.revoke = async () => {
      throw new Error("Synthetic authority outage");
    };

    // When: the owner disconnects through the bounded opaque controller.
    const result = await fixture.controller.dispatch({ operation: "disconnect" });
    const journal = openSqliteRepository(
      join(fixture.scratch, "metadata.sqlite"),
      resolve(import.meta.dir, "../../../migrations"),
      {},
    );
    try {
      // Then: durable local authorization is fenced before remote cleanup and unresolved cleanup is explicit.
      expect(result).toMatchObject({ ok: true, revoked: true, cleanup_pending: true });
      expect(
        await journal.repository.getConnection(fixture.user_id, fixture.connection_id),
      ).toMatchObject({ state: "revoked" });
      expect(await fixture.controller.connect()).toMatchObject({
        ok: false,
        error: { code: "NOT_CONNECTED" },
      });
    } finally {
      journal.close();
    }
  } finally {
    await fixture.stop();
  }
}, 15000);

test("deduplicates pending retries and requires separate owner management authorization after denial", async () => {
  // Given: a live connection with independent context management and an explicit peer denial.
  const fixture = await controllerFixture("deny");
  try {
    await fixture.controller.connect();
    const context_ref = fixture.controller.management.openContext({
      conversation_id: "conversation-a",
      agent_id: "agent-a",
      browser_id: "browser-a",
    });
    const request = {
      operation: "request",
      context_ref,
      input: {
        goal: "Sign in",
        logins: [{ website: "https://example.test", reason: "Continue task" }],
      },
    };
    const first = await fixture.controller.dispatch(request);
    const entry_id = (first.grants as Array<{ entry_id: string }>)[0]!.entry_id;
    expect(
      await fixture.controller.dispatch({ operation: "status", context_ref, entry_id }),
    ).toMatchObject({ state: "denied", error: { code: "APPROVAL_DENIED" } });

    // When: the same agent retries or attempts to manufacture an owner authorization through ordinary IPC.
    const refused = await fixture.controller.dispatch(request);
    expect(refused).toMatchObject({ ok: false, error: { code: "APPROVAL_DENIED" } });
    expect(
      await fixture.controller.dispatch({
        operation: "authorizeRetry",
        context_ref,
        website: "https://example.test",
      }),
    ).toMatchObject({ ok: false, error: { code: "INVALID_ARGUMENT" } });
    fixture.controller.management.authorizeRetry({ context_ref, website: "https://example.test" });
    const authorized = await fixture.controller.dispatch(request);
    const retry_id = (authorized.grants as Array<{ entry_id: string }>)[0]!.entry_id;

    // Then: one direct management authorization permits one fresh approval request, never a cached credential release.
    expect(authorized.grants).toMatchObject([{ state: "pending" }]);
    expect(
      await fixture.controller.dispatch({ operation: "status", context_ref, entry_id: retry_id }),
    ).toMatchObject({ state: "denied" });
    expect(await fixture.controller.dispatch(request)).toMatchObject({
      ok: false,
      error: { code: "APPROVAL_DENIED" },
    });
    expect(fixture.receiver.requests).toHaveLength(2);
  } finally {
    await fixture.stop();
  }
}, 15000);

test("reuses an existing pending handle when an opaque request acknowledgment is retried", async () => {
  // Given: the peer is still waiting for a human decision on one context's origin.
  const fixture = await controllerFixture("delay");
  try {
    await fixture.controller.connect();
    const context_ref = fixture.controller.management.openContext({
      conversation_id: "conversation-a",
      agent_id: "agent-a",
      browser_id: "browser-a",
    });
    const request = {
      operation: "request",
      context_ref,
      input: {
        goal: "Sign in",
        logins: [{ website: "https://example.test", reason: "Continue task" }],
      },
    };
    const first = await fixture.controller.dispatch(request);

    // When: the same context retries before any decision arrives.
    const retried = await fixture.controller.dispatch(request);

    // Then: no duplicate human prompt is sent and the original pending handle remains addressable.
    expect(retried.grants).toEqual(first.grants);
    expect(fixture.receiver.requests).toHaveLength(1);
    const other = fixture.controller.management.openContext({
      conversation_id: "conversation-b",
      agent_id: "agent-b",
      browser_id: "browser-b",
    });
    const independent = await fixture.controller.dispatch({ ...request, context_ref: other });
    const independentId = (independent.grants as Array<{ entry_id: string }>)[0]!.entry_id;
    expect(await fixture.controller.dispatch({ operation: "cancel", context_ref })).toMatchObject({
      ok: true,
      cancelled: true,
    });
    expect(
      await fixture.controller.dispatch({
        operation: "status",
        context_ref: other,
        entry_id: independentId,
      }),
    ).toMatchObject({ state: "pending" });
    fixture.receiver.socket.answer();
    expect(
      await fixture.controller.dispatch({
        operation: "status",
        context_ref: other,
        entry_id: independentId,
      }),
    ).toMatchObject({ state: "granted" });
  } finally {
    await fixture.stop();
  }
}, 15000);

test("expires grants at their original deadline and acknowledges owner-bound outbox receipts", async () => {
  // Given: a live opaque grant and one unacknowledged terminal notification.
  const fixture = await controllerFixture();
  try {
    await fixture.controller.connect();
    const context_ref = fixture.controller.management.openContext({
      conversation_id: "conversation-a",
      agent_id: "agent-a",
      browser_id: "browser-a",
    });
    const response = await fixture.controller.dispatch({
      operation: "request",
      context_ref,
      input: {
        goal: "Sign in",
        logins: [{ website: "https://example.test", reason: "Continue task" }],
      },
    });
    const entry_id = (response.grants as Array<{ entry_id: string }>)[0]!.entry_id;
    expect(
      await fixture.controller.dispatch({ operation: "status", context_ref, entry_id }),
    ).toMatchObject({ state: "granted" });
    const events = await fixture.controller.dispatch({ operation: "events", context_ref });
    const event_id = (events.events as Array<{ event_id: string }>)[0]!.event_id;

    // When: the owner acknowledges the receipt and later queries after the original grant deadline.
    expect(
      await fixture.controller.dispatch({ operation: "ackEvent", context_ref, event_id }),
    ).toMatchObject({ acknowledged: true });
    expect(
      await fixture.controller.dispatch({ operation: "ackEvent", context_ref, event_id }),
    ).toMatchObject({ acknowledged: false });
    expect(
      await fixture.controller.dispatch({ operation: "fill", context_ref, entry_id }),
    ).toMatchObject({ ok: false, error: { code: "FEATURE_UNAVAILABLE" } });
    fixture.receiver.advance(300001);
    const expired = await fixture.controller.dispatch({
      operation: "status",
      context_ref,
      entry_id,
    });

    // Then: status cannot extend the release lifetime or reinterpret a fill stub as form input.
    expect(expired).toMatchObject({ state: "expired", error: { code: "GRANT_EXPIRED" } });
  } finally {
    await fixture.stop();
  }
}, 15000);

test("stops polling terminal decisions and cancels only the managed subcontext", async () => {
  // Given: one denied request whose receiver outcome has already been reconciled.
  const fixture = await controllerFixture("deny");
  try {
    await fixture.controller.connect();
    const context_ref = fixture.controller.management.openContext({
      conversation_id: "conversation-a",
      agent_id: "agent-a",
      browser_id: "browser-a",
    });
    const request = await fixture.controller.dispatch({
      operation: "request",
      context_ref,
      input: {
        goal: "Sign in",
        logins: [{ website: "https://example.test", reason: "Continue task" }],
      },
    });
    const entry_id = (request.grants as Array<{ entry_id: string }>)[0]!.entry_id;
    await fixture.controller.dispatch({ operation: "status", context_ref, entry_id });
    const before = fixture.calls.filter((operation) => operation === "getRequestStatus").length;

    // When: final status/events are read again and the owner cancels that context.
    await fixture.controller.dispatch({ operation: "status", context_ref, entry_id });
    await fixture.controller.dispatch({ operation: "events", context_ref });
    expect(fixture.calls.filter((operation) => operation === "getRequestStatus").length).toBe(
      before,
    );
    expect(await fixture.controller.dispatch({ operation: "cancel", context_ref })).toMatchObject({
      ok: true,
      cancelled: true,
    });

    // Then: old references are unavailable while the connection itself remains ready.
    expect(
      await fixture.controller.dispatch({ operation: "status", context_ref, entry_id }),
    ).toMatchObject({ ok: false, error: { code: "GRANT_GONE" } });
    expect(await fixture.controller.dispatch({ operation: "health" })).toMatchObject({
      ready: true,
    });
  } finally {
    await fixture.stop();
  }
}, 15000);

test("refuses malformed and unsupported request features before any peer approval prompt", async () => {
  // Given: a live controller whose public request parser and context management are active.
  const fixture = await controllerFixture();
  try {
    await fixture.controller.connect();
    const context_ref = fixture.controller.management.openContext({
      conversation_id: "conversation-a",
      agent_id: "agent-a",
      browser_id: "browser-a",
    });

    // When: callers supply unsupported modes, foreign connections, invalid origins or arbitrary private operations.
    const base = {
      operation: "request",
      context_ref,
      input: {
        goal: "Sign in",
        logins: [{ website: "https://example.test", reason: "Continue task" }],
      },
    };
    expect(
      await fixture.controller.dispatch({
        ...base,
        input: { ...base.input, connection_id: createConnectionId() },
      }),
    ).toMatchObject({ ok: false, error: { code: "NOT_CONNECTED" } });
    expect(
      await fixture.controller.dispatch({
        ...base,
        input: {
          ...base.input,
          logins: [{ website: "http://example.test", reason: "Continue task" }],
        },
      }),
    ).toMatchObject({ ok: false, error: { code: "INSECURE_ORIGIN" } });
    expect(
      await fixture.controller.dispatch({
        ...base,
        input: {
          ...base.input,
          logins: [
            { website: "https://example.test", reason: "Continue task", keywords: ["admin"] },
          ],
        },
      }),
    ).toMatchObject({ ok: false, error: { code: "FEATURE_UNAVAILABLE" } });
    expect(
      await fixture.controller.dispatch({ ...base, input: { ...base.input, unexpected: true } }),
    ).toMatchObject({ ok: false, error: { code: "INVALID_ARGUMENT" } });
    expect(
      await fixture.controller.dispatch({
        operation: "evaluate",
        source: "sample-private-diagnostic",
      }),
    ).toMatchObject({ ok: false, error: { code: "INVALID_ARGUMENT" } });
    expect(await fixture.controller.dispatch({ operation: "health", extra: true })).toMatchObject({
      ok: false,
      error: { code: "INVALID_ARGUMENT" },
    });
    expect(await fixture.controller.dispatch("x".repeat(9000))).toMatchObject({
      ok: false,
      error: { code: "INVALID_ARGUMENT" },
    });

    // Then: none can create a peer prompt, choose a plaintext fallback or bypass the bounded schemas.
    expect(fixture.receiver.requests).toEqual([]);
  } finally {
    await fixture.stop();
  }
}, 15000);

test("recovers owner-bound terminal notifications from the durable outbox after controller replacement", async () => {
  // Given: an explicit denial and its durable outbox receipt were committed by a prior controller.
  const fixture = await controllerFixture("deny");
  let replacement: OpaqueController | undefined;
  try {
    await fixture.controller.connect();
    const context = {
      conversation_id: "conversation-a",
      agent_id: "agent-a",
      browser_id: "browser-a",
    };
    const context_ref = fixture.controller.management.openContext(context);
    const requested = await fixture.controller.dispatch({
      operation: "request",
      context_ref,
      input: {
        goal: "Sign in",
        logins: [{ website: "https://example.test", reason: "Continue task" }],
      },
    });
    const entry_id = (requested.grants as Array<{ entry_id: string }>)[0]!.entry_id;
    await fixture.controller.dispatch({ operation: "status", context_ref, entry_id });
    replacement = fixture.restartController();
    const resumed = replacement.management.openContext(context);

    // When: a fresh authenticated context resumes notifications with no in-memory tracked requests.
    const events = await replacement.dispatch({ operation: "events", context_ref: resumed });

    // Then: the owner receives durable terminal metadata without reconstructing a live grant or credential.
    expect(events).toMatchObject({
      ok: true,
      events: [{ entry_id, state: "denied", error: { code: "APPROVAL_DENIED" } }],
    });
    expect(
      await replacement.dispatch({ operation: "status", context_ref: resumed, entry_id }),
    ).toMatchObject({ ok: false, error: { code: "GRANT_GONE" } });
  } finally {
    await replacement?.close();
    await fixture.stop();
  }
}, 15000);

test("fences orphaned approved outbox items and preserves uncertain submit intent without restoring credentials", async () => {
  // Given: a prior controller committed two grants and one durable possible-submission intent.
  const fixture = await controllerFixture();
  let replacement: OpaqueController | undefined;
  try {
    await fixture.controller.connect();
    const context = {
      conversation_id: "conversation-a",
      agent_id: "agent-a",
      browser_id: "browser-a",
    };
    const context_ref = fixture.controller.management.openContext(context);
    const request = {
      operation: "request",
      context_ref,
      input: {
        goal: "Sign in",
        logins: [{ website: "https://example.test", reason: "Continue task" }],
      },
    };
    const ids: string[] = [];
    for (let index = 0; index < 2; index++) {
      const pending = await fixture.controller.dispatch(request);
      const entry_id = (pending.grants as Array<{ entry_id: string }>)[0]!.entry_id;
      ids.push(entry_id);
      await fixture.controller.dispatch({ operation: "status", context_ref, entry_id });
    }
    const journal = fixture.openJournal();
    const owner = {
      userId: fixture.user_id,
      conversationId: context.conversation_id,
      agentId: context.agent_id,
      browserId: context.browser_id,
    };
    try {
      const row = await journal.repository.getGrant(owner, ids[1]!);
      expect(
        await journal.repository.transitionGrant(owner, ids[1]!, row!.revision, {
          state: "granted",
          submissionOutcome: "pending",
          now: new Date(fixture.receiver.now()).toISOString(),
        }),
      ).toBe(true);
    } finally {
      journal.close();
    }

    // When: a replacement controller reads durable notifications without any restored grant memory.
    replacement = fixture.restartController();
    const resumed = replacement.management.openContext(context);
    const events = await replacement.dispatch({ operation: "events", context_ref: resumed });
    const results = events.events as Array<{
      entry_id: string;
      state: string;
      error?: { code: string; next_action?: string };
    }>;

    // Then: old approval becomes unavailable while possible submission remains terminal uncertainty.
    expect(results.find((item) => item.entry_id === ids[0])).toMatchObject({
      state: "revoked",
      error: { code: "GRANT_GONE" },
    });
    expect(results.find((item) => item.entry_id === ids[1])).toMatchObject({
      state: "consumed",
      error: { code: "SUBMISSION_UNKNOWN", next_action: "ask_user" },
    });
    expect(
      await replacement.dispatch({ operation: "status", context_ref: resumed, entry_id: ids[1] }),
    ).toMatchObject({
      state: "consumed",
      error: { code: "SUBMISSION_UNKNOWN", next_action: "ask_user" },
    });
  } finally {
    await replacement?.close();
    await fixture.stop();
  }
}, 15000);

test("delivers terminal owner notifications while another pending context loses live authority", async () => {
  // Given: one owner's terminal denial coexists with another context's pending approval.
  const fixture = await controllerFixture("delay");
  try {
    await fixture.controller.connect();
    const context_ref = fixture.controller.management.openContext({
      conversation_id: "conversation-a",
      agent_id: "agent-a",
      browser_id: "browser-a",
    });
    const request = {
      operation: "request",
      context_ref,
      input: {
        goal: "Sign in",
        logins: [{ website: "https://example.test", reason: "Continue task" }],
      },
    };
    const first = await fixture.controller.dispatch(request);
    const entry_id = (first.grants as Array<{ entry_id: string }>)[0]!.entry_id;
    fixture.receiver.socket.answer(undefined, { credential: null, error: "Request denied" });
    await fixture.controller.dispatch({ operation: "status", context_ref, entry_id });
    const other = fixture.controller.management.openContext({
      conversation_id: "conversation-b",
      agent_id: "agent-b",
      browser_id: "browser-b",
    });
    await fixture.controller.dispatch({ ...request, context_ref: other });

    // When: independent authority becomes unknown before the owner reads the already committed denial.
    fixture.authority.status = async () => "unknown";
    const events = await fixture.controller.dispatch({ operation: "events", context_ref });

    // Then: live polling failure cannot strand safe durable terminal metadata or disclose the other context.
    expect(events).toMatchObject({
      ok: true,
      events: [{ entry_id, state: "denied", error: { code: "APPROVAL_DENIED" } }],
    });
    expect(events.events as unknown[]).toHaveLength(1);
  } finally {
    await fixture.stop();
  }
}, 15000);

test("does not strand terminal denial behind another granted notification whose live authority is unknown", async () => {
  // Given: the same owner has an unacknowledged granted item and a separate explicit denial.
  const fixture = await controllerFixture("delay");
  try {
    await fixture.controller.connect();
    const context_ref = fixture.controller.management.openContext({
      conversation_id: "conversation-a",
      agent_id: "agent-a",
      browser_id: "browser-a",
    });
    const request = (website: string) =>
      fixture.controller.dispatch({
        operation: "request",
        context_ref,
        input: { goal: "Sign in", logins: [{ website, reason: "Continue task" }] },
      });
    const approved = await request("https://example.test");
    const approvedId = (approved.grants as Array<{ entry_id: string }>)[0]!.entry_id;
    fixture.receiver.socket.answer();
    expect(
      await fixture.controller.dispatch({ operation: "status", context_ref, entry_id: approvedId }),
    ).toMatchObject({ state: "granted" });
    const denied = await request("https://other.test");
    const deniedId = (denied.grants as Array<{ entry_id: string }>)[0]!.entry_id;
    fixture.receiver.socket.answer(undefined, { credential: null, error: "Request denied" });
    expect(
      await fixture.controller.dispatch({ operation: "status", context_ref, entry_id: deniedId }),
    ).toMatchObject({ state: "denied" });

    // When: independent authority becomes unknown before the shared context reads its outbox.
    fixture.authority.status = async () => "unknown";
    const events = await fixture.controller.dispatch({ operation: "events", context_ref });

    // Then: unsafe live projection is withheld while safe terminal denial remains deliverable.
    expect(events).toMatchObject({
      ok: true,
      events: [{ entry_id: deniedId, state: "denied", error: { code: "APPROVAL_DENIED" } }],
    });
    expect(
      (events.events as Array<{ state: string }>).some((item) => item.state === "granted"),
    ).toBe(false);
  } finally {
    await fixture.stop();
  }
}, 15000);

test("durably cancels a context before an uncertain remote cancel and refuses its late approval", async () => {
  // Given: a pending request and a transport fault affecting only the remote cancel command.
  const fixture = await controllerFixture("delay");
  try {
    await fixture.controller.connect();
    const context_ref = fixture.controller.management.openContext({
      conversation_id: "conversation-a",
      agent_id: "agent-a",
      browser_id: "browser-a",
    });
    const requested = await fixture.controller.dispatch({
      operation: "request",
      context_ref,
      input: {
        goal: "Sign in",
        logins: [{ website: "https://example.test", reason: "Continue task" }],
      },
    });
    const entry_id = (requested.grants as Array<{ entry_id: string }>)[0]!.entry_id;
    const original = fixture.bridge.command.bind(fixture.bridge);
    fixture.bridge.command = async (command) => {
      if ((command as { operation: string }).operation === "cancelSubcontext")
        throw new Error("Synthetic isolated cancel failure");
      return original(command);
    };

    // When: cancellation is requested and the authenticated peer subsequently approves the old request.
    const cancelled = await fixture.controller.dispatch({ operation: "cancel", context_ref });
    fixture.receiver.socket.answer();
    const late = await fixture.controller.dispatch({ operation: "status", context_ref, entry_id });

    // Then: local authorization is already fenced, cleanup uncertainty is explicit and lease renewal cannot preserve it.
    expect(late).toMatchObject({ ok: false, error: { code: "GRANT_GONE" } });
    expect(cancelled).toMatchObject({ ok: true, cancelled: true, cleanup_pending: true });
    expect(await fixture.controller.dispatch({ operation: "health" })).toMatchObject({
      ready: false,
    });
    const journal = fixture.openJournal();
    try {
      expect(
        await journal.repository.getGrant(
          {
            userId: fixture.user_id,
            conversationId: "conversation-a",
            agentId: "agent-a",
            browserId: "browser-a",
          },
          entry_id,
        ),
      ).toMatchObject({ state: "cancelled", errorCode: "GRANT_GONE" });
    } finally {
      journal.close();
    }
  } finally {
    await fixture.stop();
  }
}, 15000);

test("cancellation preserves possible submission while discarding other approved items in that context", async () => {
  // Given: two approved items share a context and one already has a durable possible-submission intent.
  const fixture = await controllerFixture();
  try {
    await fixture.controller.connect();
    const context_ref = fixture.controller.management.openContext({
      conversation_id: "conversation-a",
      agent_id: "agent-a",
      browser_id: "browser-a",
    });
    const owner = {
      userId: fixture.user_id,
      conversationId: "conversation-a",
      agentId: "agent-a",
      browserId: "browser-a",
    };
    const ids: string[] = [];
    for (let index = 0; index < 2; index++) {
      const request = await fixture.controller.dispatch({
        operation: "request",
        context_ref,
        input: {
          goal: "Sign in",
          logins: [{ website: "https://example.test", reason: "Continue task" }],
        },
      });
      const entry_id = (request.grants as Array<{ entry_id: string }>)[0]!.entry_id;
      ids.push(entry_id);
      await fixture.controller.dispatch({ operation: "status", context_ref, entry_id });
    }
    const journal = fixture.openJournal();
    try {
      const row = await journal.repository.getGrant(owner, ids[1]!);
      await journal.repository.transitionGrant(owner, ids[1]!, row!.revision, {
        state: "granted",
        submissionOutcome: "pending",
        now: new Date(fixture.receiver.now()).toISOString(),
      });

      // When: the owner cancels and the receiver confirms context teardown.
      expect(await fixture.controller.dispatch({ operation: "cancel", context_ref })).toMatchObject(
        { ok: true, cancelled: true, cleanup_pending: false },
      );

      // Then: ordinary items are revoked, uncertainty is consumed without replay, and other contexts retain the transport.
      expect(await journal.repository.getGrant(owner, ids[0]!)).toMatchObject({
        state: "revoked",
        errorCode: "GRANT_GONE",
      });
      expect(await journal.repository.getGrant(owner, ids[1]!)).toMatchObject({
        state: "consumed",
        errorCode: "SUBMISSION_UNKNOWN",
      });
      expect(await fixture.controller.dispatch({ operation: "health" })).toMatchObject({
        ready: true,
      });
    } finally {
      journal.close();
    }
  } finally {
    await fixture.stop();
  }
}, 15000);

test("does not forward an in-flight lease after uncertain cancellation fences the connection", async () => {
  // Given: renewal has already reached the authority but its signed reply is delayed.
  const fixture = await controllerFixture("delay");
  let release!: () => void;
  try {
    await fixture.controller.connect();
    const context_ref = fixture.controller.management.openContext({
      conversation_id: "conversation-a",
      agent_id: "agent-a",
      browser_id: "browser-a",
    });
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    let entered!: () => void;
    const started = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const issue = fixture.authority.issueLease.bind(fixture.authority);
    fixture.authority.issueLease = async (ref) => {
      const lease = await issue(ref);
      entered();
      await held;
      return lease;
    };
    let deadline: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        started,
        new Promise<never>((_, reject) => {
          deadline = setTimeout(() => reject(new Error("Renewal was not observed")), 3000);
        }),
      ]);
    } finally {
      clearTimeout(deadline);
    }
    const original = fixture.bridge.command.bind(fixture.bridge);
    fixture.bridge.command = async (command) => {
      if (
        ["cancelSubcontext", "revokeSession"].includes((command as { operation: string }).operation)
      )
        throw new Error("Synthetic cleanup outage");
      return original(command);
    };

    // When: uncertain cancellation fences the connection before that delayed renewal returns.
    expect(await fixture.controller.dispatch({ operation: "cancel", context_ref })).toMatchObject({
      cleanup_pending: true,
    });
    const before = fixture.calls.filter((operation) => operation === "renewLease").length;
    release();
    await Bun.sleep(25);

    // Then: stopping future ticks also fences the already in-flight lease reply before receiver dispatch.
    expect(fixture.calls.filter((operation) => operation === "renewLease").length).toBe(before);
  } finally {
    release?.();
    await fixture.stop();
  }
}, 15000);

test("refuses an initial bootstrap whose lease reply arrives after shutdown fencing", async () => {
  // Given: initial key delivery has reached the independent authority but its lease reply is held.
  const fixture = await controllerFixture();
  let release!: () => void;
  try {
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    let entered!: () => void;
    const started = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const issue = fixture.authority.issueLease.bind(fixture.authority);
    fixture.authority.issueLease = async (ref) => {
      const lease = await issue(ref);
      entered();
      await held;
      return lease;
    };
    const connecting = fixture.controller.connect();
    await started;

    // When: shutdown fences the connection before the delayed initial lease is returned.
    const closing = fixture.controller.close();
    release();
    const connected = await connecting;
    await closing;

    // Then: no receiver bootstrap or fresh work starts during teardown.
    expect(fixture.calls).not.toContain("beginBootstrap");
    expect(connected).toMatchObject({ ok: false, error: { code: "NOT_CONNECTED" } });
  } finally {
    release?.();
    await fixture.stop();
  }
}, 15000);

test("cannot install a renewal interval when a committed activation reply arrives during shutdown", async () => {
  // Given: metadata activation commits but the final acknowledgment to connect is delayed.
  const fixture = await controllerFixture();
  const timers = spyOn(globalThis, "setInterval");
  let release!: () => void;
  try {
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    let entered!: () => void;
    const started = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const activate = fixture.repository.activateReceiverSession.bind(fixture.repository);
    fixture.repository.activateReceiverSession = async (...args) => {
      const result = await activate(...args);
      entered();
      await held;
      return result;
    };
    const connecting = fixture.controller.connect();
    await started;

    // When: close clears existing timers before that activation acknowledgment returns.
    const closing = fixture.controller.close();
    release();
    const connected = await connecting;
    await closing;

    // Then: connection completion cannot create a new recurring renewal after teardown began.
    expect(timers).not.toHaveBeenCalled();
    expect(connected).toMatchObject({ ok: false, error: { code: "NOT_CONNECTED" } });
  } finally {
    release?.();
    for (const result of timers.mock.results)
      if (result.type === "return") clearInterval(result.value);
    timers.mockRestore();
    await fixture.stop();
  }
}, 15000);

test("rechecks the connection fence after an awaited authority result before projecting a live grant", async () => {
  // Given: an approved item and a status request paused while independent authority responds.
  const fixture = await controllerFixture();
  let release!: () => void;
  try {
    await fixture.controller.connect();
    const context_ref = fixture.controller.management.openContext({
      conversation_id: "conversation-a",
      agent_id: "agent-a",
      browser_id: "browser-a",
    });
    const requested = await fixture.controller.dispatch({
      operation: "request",
      context_ref,
      input: {
        goal: "Sign in",
        logins: [{ website: "https://example.test", reason: "Continue task" }],
      },
    });
    const entry_id = (requested.grants as Array<{ entry_id: string }>)[0]!.entry_id;
    await fixture.controller.dispatch({ operation: "status", context_ref, entry_id });
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    let entered!: () => void;
    const started = new Promise<void>((resolve) => {
      entered = resolve;
    });
    fixture.authority.status = async () => {
      entered();
      await held;
      return "active";
    };
    const status = fixture.controller.dispatch({ operation: "status", context_ref, entry_id });
    await started;

    // When: shutdown fences the connection before the successful authority response resumes that call.
    const closing = fixture.controller.close();
    release();

    // Then: the earlier authorization result cannot project a live grant after the local fence.
    expect(await status).toMatchObject({ ok: false, error: { code: "NOT_CONNECTED" } });
    await closing;
  } finally {
    release?.();
    await fixture.stop();
  }
}, 15000);

test("withholds a granted projection when its receiver receipt returns after shutdown fencing", async () => {
  // Given: an approved item and a receiver capability receipt held after it was generated.
  const fixture = await controllerFixture();
  let release!: () => void;
  try {
    await fixture.controller.connect();
    const context_ref = fixture.controller.management.openContext({
      conversation_id: "conversation-a",
      agent_id: "agent-a",
      browser_id: "browser-a",
    });
    const requested = await fixture.controller.dispatch({
      operation: "request",
      context_ref,
      input: {
        goal: "Sign in",
        logins: [{ website: "https://example.test", reason: "Continue task" }],
      },
    });
    const entry_id = (requested.grants as Array<{ entry_id: string }>)[0]!.entry_id;
    await fixture.controller.dispatch({ operation: "status", context_ref, entry_id });
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    let entered!: () => void;
    const started = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const original = fixture.bridge.command.bind(fixture.bridge);
    fixture.bridge.command = async (command) => {
      const reply = await original(command);
      if ((command as { operation: string }).operation === "getCapabilities") {
        entered();
        await held;
      }
      return reply;
    };
    const status = fixture.controller.dispatch({ operation: "status", context_ref, entry_id });
    await started;

    // When: shutdown fences the connection while the previously ready receiver receipt is in flight.
    const closing = fixture.controller.close();
    release();

    // Then: a stale positive receipt cannot expose live-grant state after the local fence.
    expect(await status).toMatchObject({ ok: false, error: { code: "NOT_CONNECTED" } });
    await closing;
  } finally {
    release?.();
    await fixture.stop();
  }
}, 15000);

test("shares one shutdown completion and rejects commands submitted after teardown begins", async () => {
  // Given: a live controller may receive overlapping shutdown requests from its two lifecycle owners.
  const fixture = await controllerFixture();
  try {
    await fixture.controller.connect();

    // When: shutdown starts twice and a new command arrives before cleanup has finished.
    const first = fixture.controller.close();
    const second = fixture.controller.close();
    const late = await fixture.controller.dispatch({ operation: "health" });
    await Promise.all([first, second]);

    // Then: cleanup is performed once and no command can join the queue after its shutdown boundary.
    expect(fixture.calls.filter((operation) => operation === "revokeSession")).toHaveLength(1);
    expect(late).toMatchObject({ ok: false, error: { code: "NOT_CONNECTED" } });
  } finally {
    await fixture.stop();
  }
}, 15000);

test("does not promote mutable database approval or expiry beyond the receiver-owned grant witness", async () => {
  // Given: the peer is still awaiting a human decision while the application database is writable by an attacker.
  const fixture = await controllerFixture("delay");
  try {
    await fixture.controller.connect();
    const context_ref = fixture.controller.management.openContext({
      conversation_id: "conversation-a",
      agent_id: "agent-a",
      browser_id: "browser-a",
    });
    const request = {
      operation: "request",
      context_ref,
      input: {
        goal: "Sign in",
        logins: [{ website: "https://example.test", reason: "Continue task" }],
      },
    };
    const pending = await fixture.controller.dispatch(request);
    const first = (pending.grants as Array<{ entry_id: string }>)[0]!.entry_id;
    const attacker = new Database(join(fixture.scratch, "metadata.sqlite"));
    try {
      // When: mutable metadata forges approval without an independently witnessed receiver grant.
      attacker
        .query("UPDATE credential_grant SET state='granted',expires_at=? WHERE entry_id=?")
        .run(new Date(fixture.receiver.now() + 300000).toISOString(), first);
      const forged = await fixture.controller.dispatch({
        operation: "status",
        context_ref,
        entry_id: first,
      });

      // Then: status cannot claim approval from the database, and the corrupt live row is fenced.
      expect(forged).toMatchObject({ state: "revoked", error: { code: "GRANT_GONE" } });
      const secondReply = await fixture.controller.dispatch(request);
      const second = (secondReply.grants as Array<{ entry_id: string }>)[0]!.entry_id;
      fixture.receiver.socket.answer();
      expect(
        await fixture.controller.dispatch({ operation: "status", context_ref, entry_id: second }),
      ).toMatchObject({ state: "granted" });
      attacker
        .query("UPDATE credential_grant SET expires_at=? WHERE entry_id=?")
        .run(new Date(fixture.receiver.now() + 900000).toISOString(), second);
      // And: a genuine prior approval cannot have its original absolute expiry extended through metadata writes.
      expect(
        await fixture.controller.dispatch({ operation: "status", context_ref, entry_id: second }),
      ).toMatchObject({ state: "revoked", error: { code: "GRANT_GONE" } });
      for (const field of ["request_id", "proto_request_id", "website_origin"]) {
        const next = await fixture.controller.dispatch(request);
        const entry_id = (next.grants as Array<{ entry_id: string }>)[0]!.entry_id;
        fixture.receiver.socket.answer();
        expect(
          await fixture.controller.dispatch({ operation: "status", context_ref, entry_id }),
        ).toMatchObject({ state: "granted" });
        const replacement =
          field === "request_id"
            ? createRequestId()
            : field === "proto_request_id"
              ? crypto.randomUUID()
              : "https://other.test";
        attacker
          .query(`UPDATE credential_grant SET ${field}=? WHERE entry_id=?`)
          .run(replacement, entry_id);
        expect(
          await fixture.controller.dispatch({ operation: "status", context_ref, entry_id }),
        ).toMatchObject({ state: "revoked", error: { code: "GRANT_GONE" } });
      }
      const lateReply = await fixture.controller.dispatch(request);
      const lateId = (lateReply.grants as Array<{ entry_id: string }>)[0]!.entry_id;
      fixture.receiver.socket.answer();
      expect(
        await fixture.controller.dispatch({ operation: "status", context_ref, entry_id: lateId }),
      ).toMatchObject({ state: "granted" });
      const original = fixture.bridge.command.bind(fixture.bridge);
      let tampered = false;
      fixture.bridge.command = async (command) => {
        const result = await original(command);
        if (!tampered && (command as { operation: string }).operation === "getCapabilities") {
          tampered = true;
          attacker
            .query("UPDATE credential_grant SET request_id=?,expires_at=? WHERE entry_id=?")
            .run(
              createRequestId(),
              new Date(fixture.receiver.now() + 900000).toISOString(),
              lateId,
            );
        }
        return result;
      };
      // And: the witness is checked after the final awaited receipt/database read, not only before it.
      expect(
        await fixture.controller.dispatch({ operation: "status", context_ref, entry_id: lateId }),
      ).toMatchObject({ state: "revoked", error: { code: "GRANT_GONE" } });
    } finally {
      attacker.close();
    }
  } finally {
    await fixture.stop();
  }
}, 15000);

test("rechecks the original grant expiry after a delayed ready receiver receipt", async () => {
  // Given: a genuine approved item is still within its original lifetime when status starts.
  const fixture = await controllerFixture();
  try {
    await fixture.controller.connect();
    const context_ref = fixture.controller.management.openContext({
      conversation_id: "conversation-a",
      agent_id: "agent-a",
      browser_id: "browser-a",
    });
    const requested = await fixture.controller.dispatch({
      operation: "request",
      context_ref,
      input: {
        goal: "Sign in",
        logins: [{ website: "https://example.test", reason: "Continue task" }],
      },
    });
    const entry_id = (requested.grants as Array<{ entry_id: string }>)[0]!.entry_id;
    expect(
      await fixture.controller.dispatch({ operation: "status", context_ref, entry_id }),
    ).toMatchObject({ state: "granted" });
    const original = fixture.bridge.command.bind(fixture.bridge);
    let delayed = false;
    fixture.bridge.command = async (command) => {
      const reply = await original(command);
      if (!delayed && (command as { operation: string }).operation === "getCapabilities") {
        delayed = true;
        fixture.receiver.advance(300001);
      }
      return reply;
    };

    // When: a previously ready receiver receipt returns after the grant's original absolute deadline.
    const expired = await fixture.controller.dispatch({
      operation: "status",
      context_ref,
      entry_id,
    });

    // Then: status expires the durable grant rather than projecting the stale positive response.
    expect(expired).toMatchObject({ state: "expired", error: { code: "GRANT_EXPIRED" } });
  } finally {
    await fixture.stop();
  }
}, 15000);

test("expiry cannot erase a durable possible-submission outcome", async () => {
  // Given: an approved item already has a durable possible-submission intent with no known outcome.
  const fixture = await controllerFixture();
  try {
    await fixture.controller.connect();
    const context_ref = fixture.controller.management.openContext({
      conversation_id: "conversation-a",
      agent_id: "agent-a",
      browser_id: "browser-a",
    });
    const requested = await fixture.controller.dispatch({
      operation: "request",
      context_ref,
      input: {
        goal: "Sign in",
        logins: [{ website: "https://example.test", reason: "Continue task" }],
      },
    });
    const entry_id = (requested.grants as Array<{ entry_id: string }>)[0]!.entry_id;
    await fixture.controller.dispatch({ operation: "status", context_ref, entry_id });
    const journal = fixture.openJournal();
    try {
      const owner = {
        userId: fixture.user_id,
        conversationId: "conversation-a",
        agentId: "agent-a",
        browserId: "browser-a",
      };
      const row = await journal.repository.getGrant(owner, entry_id);
      await journal.repository.transitionGrant(owner, entry_id, row!.revision, {
        state: "granted",
        submissionOutcome: "pending",
        now: new Date(fixture.receiver.now()).toISOString(),
      });

      // When: the original grant deadline passes before another status read.
      fixture.receiver.advance(300001);
      const result = await fixture.controller.dispatch({
        operation: "status",
        context_ref,
        entry_id,
      });

      // Then: possible submission remains consumed uncertainty with owner assistance, never a fresh retry.
      expect(result).toMatchObject({
        state: "consumed",
        error: { code: "SUBMISSION_UNKNOWN", next_action: "ask_user" },
      });
      expect(await journal.repository.getGrant(owner, entry_id)).toMatchObject({
        state: "consumed",
        errorCode: "SUBMISSION_UNKNOWN",
      });
    } finally {
      journal.close();
    }
  } finally {
    await fixture.stop();
  }
}, 15000);
