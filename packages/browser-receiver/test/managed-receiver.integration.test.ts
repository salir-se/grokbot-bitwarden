import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  createConnectionId,
  createGrantId,
  deriveReceiverRequestId,
  MANAGED_DISCOVERY_PROFILE,
  parseDiscoveryOutput,
  type RequestScope,
  sanitizeDiscoveryItemName,
  type SignedDiscoveryAuthorizationRequest,
} from "@salir/gbb-common/browser";

import { LocalKeyAuthority } from "../../key-authority/src/authority.ts";
import { receiverFixture } from "./fixture.ts";

async function fixture(metadata?: "password" | "username" | "host" | "sanitized") {
  const root = await mkdtemp(join(tmpdir(), "gbb-managed-receiver-"));
  const probe = receiverFixture();
  const authority = await LocalKeyAuthority.open({ directory: root, now: probe.now });
  const user_id = "owner-a",
    connection_id = createConnectionId();
  const provision = await authority.provision({
    user_id,
    connection_id,
    relay_url: probe.bootstrap.relay_url,
    peer_fingerprint: probe.bootstrap.peer_fingerprint,
  });
  probe.stop();
  const items = [0, 1].map((n) => ({
    internalItemId: crypto.randomUUID(),
    name: n ? "Work login" : "Personal login",
    hosts: ["https://example.test"],
    username: "u-" + crypto.randomUUID(),
    password: "p-" + crypto.randomUUID(),
  }));
  if (metadata === "sanitized") items[0]!.password += "\n" + crypto.randomUUID();
  if (metadata === "host") {
    items[1]!.name = "Other login";
    items[1]!.hosts = ["https://" + items[0]!.password + ".test"];
  } else if (metadata)
    items[1]!.name = "Other " + items[0]![metadata === "sanitized" ? "password" : metadata];
  const psk = provision.psk.expose((bytes) => bytes.slice());
  provision.psk.zeroize();
  const peer = receiverFixture("delay", {
    psk,
    managedItems: items,
    receiver: {
      authority: authority.configuration,
      buildId: "receiver-local-1",
      monotonic: () => 0,
    },
  });
  psk.fill(0);
  const offer = await peer.receiver.dispatch({
    operation: "prepareEnrollment",
    profile: "local-sealed-v1",
    user_id,
    connection_id,
  });
  const enrolled = await authority.enroll({
    pairing_ref: provision.pairing_ref,
    offer: offer.offer as never,
    artifact_sha256: "b".repeat(64),
    controller_id: "controller-local",
  });
  const capsule = await authority.issueCapsule(enrolled.enrollment_ref),
    lease = await authority.issueLease(enrolled.enrollment_ref);
  const boot = await peer.receiver.dispatch({ operation: "beginBootstrap", capsule, lease });
  if (!boot.ok) throw new Error("TEST_BOOTSTRAP");
  const ack = await authority.checkpoint(boot.checkpoint as never);
  await peer.receiver.dispatch({ operation: "ackCheckpoint", ack });
  const scope: RequestScope = {
    user_id,
    connection_id,
    conversation_id: "c".repeat(128),
    agent_id: "a".repeat(128),
    browser_id: "b".repeat(128),
    receiver_epoch: capsule.body.receiver_epoch,
  };
  async function checkpoint() {
    const state = await peer.receiver.dispatch({ operation: "getCapabilities" });
    if (Number(state.checkpoint_seq) > Number(state.checkpoint_acked_seq)) {
      const exported = await peer.receiver.dispatch({ operation: "exportCheckpoint" });
      const ack = await authority.checkpoint(exported.checkpoint as never);
      const result = await peer.receiver.dispatch({ operation: "ackCheckpoint", ack });
      if (!result.ok) throw new Error("TEST_CHECKPOINT");
    }
  }
  async function drive(
    operation_id: string,
    decide = false,
    pauseForOwner = false,
    context = scope,
  ) {
    for (let count = 0; count < 60; count++) {
      for (let i = 0; i < 10; i++) await Promise.resolve();
      const state = await peer.receiver.dispatch({
        operation: "pollDiscovery",
        context,
        operation_id,
      });
      if (!state.ok || state.state !== "pending") return state;
      if (state.check) {
        await checkpoint();
        const authorization = await authority.authorizeDiscovery(
          enrolled.enrollment_ref,
          state.check as SignedDiscoveryAuthorizationRequest,
        );
        const answer = await peer.receiver.dispatch({
          operation: "answerDiscoveryAuthorization",
          context,
          operation_id,
          authorization,
        });
        if (!answer.ok) throw new Error("TEST_AUTHORIZATION");
      }
      if (decide)
        for (const pending of peer.managed!.management.pending()) {
          const { item_name, origin, ...binding } = pending;
          peer.managed!.management.decide({ ...binding, decision: "approve" });
        }
      if (pauseForOwner && peer.managed!.management.pending().length > 0)
        return { ok: true, state: "pending" };
      await Bun.sleep(1);
    }
    throw new Error("TEST_MANAGED_DEADLINE");
  }
  return {
    peer,
    authority,
    scope,
    items,
    drive,
    checkpoint,
    async enable() {
      return authority.setDiscoveryPolicy({
        user_id,
        connection_id,
        profile: MANAGED_DISCOVERY_PROFILE,
        enabled: true,
        expected_revision: 0,
      });
    },
    async close() {
      peer.stop();
      authority.close();
      await rm(root, { recursive: true, force: true });
    },
  };
}

test("the actual sealed receiver searches encrypted metadata then releases only the opaque selected item", async () => {
  // Given: an independently enrolled receiver and explicitly configured managed peer have two same-host items.
  const f = await fixture();
  try {
    const policy = await f.enable();
    const search = await f.peer.receiver.dispatch({
      operation: "startDiscovery",
      context: f.scope,
      input: { query: "work" },
      host_intent_id: crypto.randomUUID(),
      policy_revision: policy.revision,
    });
    expect(search.ok).toBe(true);

    // When: each signed receiver challenge is independently authorized after Noise state checkpointing.
    const completed = await f.drive(String(search.operation_id));
    expect(completed.state).toBe("complete");
    const result = parseDiscoveryOutput(completed.result);
    const publicText = JSON.stringify(completed);
    expect(result.items.length).toBe(1);
    expect(
      f.items.every(
        (item) =>
          !publicText.includes(item.internalItemId) &&
          !publicText.includes(item.username) &&
          !publicText.includes(item.password),
      ),
    ).toBe(true);
    // And: malformed private selections cannot strand the three live approval slots.
    for (let attempt = 0; attempt < 3; attempt++) {
      const rejected = await f.peer.receiver.dispatch({
        operation: "beginManagedRequest",
        context: f.scope,
        website: "https://example.test",
        entry_id: createGrantId(),
        host_intent_id: crypto.randomUUID(),
        item_ref: "invalid",
        policy_revision: policy.revision,
      });
      expect((rejected.error as { code: string }).code).toBe("INVALID_ARGUMENT");
    }
    const host_intent_id = crypto.randomUUID(),
      entry_id = createGrantId();
    const pending = await f.peer.receiver.dispatch({
      operation: "beginManagedRequest",
      context: f.scope,
      website: "https://example.test",
      entry_id,
      host_intent_id,
      item_ref: result.items[0]!.item_ref,
      policy_revision: policy.revision,
    });
    expect(pending.state).toBe("pending");
    const releaseId = deriveReceiverRequestId(f.scope, host_intent_id);
    await f.drive(releaseId, true);
    await f.checkpoint();

    // Then: the grant is visible only after the explicit fixture decision and independent post-release checks.
    const granted = await f.peer.receiver.dispatch({
      operation: "getRequestStatus",
      context: f.scope,
      entry_id,
    });
    expect(granted.state).toBe("granted");
    expect(
      f.items.every(
        (item) =>
          !JSON.stringify(granted).includes(item.internalItemId) &&
          !JSON.stringify(granted).includes(item.password),
      ),
    ).toBe(true);
    const capabilities = await f.peer.receiver.dispatch({ operation: "getCapabilities" });
    expect(
      capabilities.production === false && capabilities.fresh_approval_verified === false,
    ).toBe(true);
    // And: cancelling a new pending request invalidates the remote fixture's old owner decision too.
    const nextIntent = crypto.randomUUID();
    await f.peer.receiver.dispatch({
      operation: "beginManagedRequest",
      context: f.scope,
      website: "https://example.test",
      entry_id: createGrantId(),
      host_intent_id: nextIntent,
      item_ref: result.items[0]!.item_ref,
      policy_revision: policy.revision,
    });
    await f.drive(deriveReceiverRequestId(f.scope, nextIntent), false, true);
    expect(f.peer.managed!.management.pending().length).toBe(1);
    await f.peer.receiver.dispatch({ operation: "cancelSubcontext", context: f.scope });
    expect(f.peer.managed!.management.pending().length).toBe(0);
    expect(
      (await f.peer.receiver.dispatch({ operation: "cancelSubcontext", context: f.scope })).ok,
    ).toBe(true);
  } finally {
    await f.close();
  }
});

test("unconfigured stock profile and foreign contexts cannot start discovery wire traffic", async () => {
  // Given: the default independent authority policy has not opted into a managed peer.
  const f = await fixture();
  try {
    const search = await f.peer.receiver.dispatch({
      operation: "startDiscovery",
      context: f.scope,
      input: { query: "work" },
      host_intent_id: crypto.randomUUID(),
      policy_revision: 1,
    });

    // When: the controller relays the fresh authority refusal and another context tries to read the task.
    expect(search.ok).toBe(true);
    const result = await f.drive(String(search.operation_id));

    // Then: the result is explicitly unavailable and no managed peer decision or secret is exposed.
    expect(result.state === "error" && result.code === "FEATURE_UNAVAILABLE").toBe(true);
    const other = await f.peer.receiver.dispatch({
      operation: "pollDiscovery",
      context: { ...f.scope, conversation_id: "other" },
      operation_id: search.operation_id,
    });
    expect(other.ok).toBe(false);
    expect(f.peer.managed!.management.pending().length).toBe(0);
  } finally {
    await f.close();
  }
});

test("owner opt-out after encrypted release arrival withholds the credential grant and erases old references", async () => {
  // Given: a live opaque selection has reached its explicit private owner fixture decision.
  const f = await fixture();
  try {
    const policy = await f.enable();
    const search = await f.peer.receiver.dispatch({
      operation: "startDiscovery",
      context: f.scope,
      input: { query: "work" },
      host_intent_id: crypto.randomUUID(),
      policy_revision: policy.revision,
    });
    const found = parseDiscoveryOutput((await f.drive(String(search.operation_id))).result);
    const entry_id = createGrantId(),
      intent = crypto.randomUUID();
    await f.peer.receiver.dispatch({
      operation: "beginManagedRequest",
      context: f.scope,
      website: "https://example.test",
      entry_id,
      host_intent_id: intent,
      item_ref: found.items[0]!.item_ref,
      policy_revision: policy.revision,
    });
    await f.drive(deriveReceiverRequestId(f.scope, intent), false, true);
    const pending = f.peer.managed!.management.pending()[0]!;

    // When: the owner opts out while the peer's old decision can still produce an encrypted response.
    await f.authority.setDiscoveryPolicy({
      user_id: f.scope.user_id,
      connection_id: f.scope.connection_id,
      profile: MANAGED_DISCOVERY_PROFILE,
      enabled: false,
      expected_revision: policy.revision,
    });
    const { item_name, origin, ...decision } = pending;
    f.peer.managed!.management.decide({ ...decision, decision: "approve" });
    const refused = await f.drive(deriveReceiverRequestId(f.scope, intent));

    // Then: fresh authority rechecking prevents a granted state or any credential-bearing host reply.
    expect(refused.state === "error" && refused.code === "FEATURE_DISABLED").toBe(true);
    const status = await f.peer.receiver.dispatch({
      operation: "getRequestStatus",
      context: f.scope,
      entry_id,
    });
    expect(
      status.state === "error" &&
        (status.error as { code: string }).code === "FEATURE_DISABLED" &&
        status.expires_at === undefined,
    ).toBe(true);
    expect(
      f.items.every(
        (item) =>
          !JSON.stringify([refused, status]).includes(item.password) &&
          !JSON.stringify([refused, status]).includes(item.internalItemId),
      ),
    ).toBe(true);
  } finally {
    await f.close();
  }
});

test("encrypted selected-release refusals remain terminal and never become a granted credential", async () => {
  // Given: actual sealed receiver mappings came from an authorized encrypted managed search.
  for (const mode of ["deny", "locked", "wrong-origin"] as const) {
    const f = await fixture();
    try {
      const policy = await f.enable();
      const search = await f.peer.receiver.dispatch({
        operation: "startDiscovery",
        context: f.scope,
        input: { query: "work" },
        host_intent_id: crypto.randomUUID(),
        policy_revision: policy.revision,
      });
      const found = parseDiscoveryOutput((await f.drive(String(search.operation_id))).result);
      if (mode === "locked") f.peer.managed!.management.setLocked(true);
      const host_intent_id = crypto.randomUUID(),
        entry_id = createGrantId();
      await f.peer.receiver.dispatch({
        operation: "beginManagedRequest",
        context: f.scope,
        website: mode === "wrong-origin" ? "https://sub.example.test" : "https://example.test",
        entry_id,
        host_intent_id,
        item_ref: found.items[0]!.item_ref,
        policy_revision: policy.revision,
      });
      const operationId = deriveReceiverRequestId(f.scope, host_intent_id);

      // When: the owner denies, the peer is locked, or its actual exact destination rejects a subdomain.
      if (mode === "deny") {
        await f.drive(operationId, false, true);
        const { item_name, origin, ...decision } = f.peer.managed!.management.pending()[0]!;
        f.peer.managed!.management.decide({ ...decision, decision: "deny" });
      }
      const result = await f.drive(operationId);
      const status = await f.peer.receiver.dispatch({
        operation: "getRequestStatus",
        context: f.scope,
        entry_id,
      });
      const expected = {
        deny: "APPROVAL_DENIED",
        locked: "USER_CLIENT_LOCKED",
        "wrong-origin": "CREDENTIAL_NOT_FOUND",
      }[mode];

      // Then: the exact refusal frees pending admission and exposes neither expiry nor private values.
      expect({
        mode,
        state: ["pending", "complete", "error"].includes(String(result.state))
          ? result.state
          : "OTHER",
        code: [
          "APPROVAL_DENIED",
          "USER_CLIENT_LOCKED",
          "CREDENTIAL_NOT_FOUND",
          "FEATURE_UNAVAILABLE",
          "GRANT_GONE",
          "PROTOCOL_ERROR",
          "HOST_MISMATCH",
        ].includes(String(result.code))
          ? result.code
          : "OTHER",
      }).toEqual({ mode, state: "error", code: expected });
      expect(
        status.state ===
          (mode === "deny" ? "denied" : mode === "wrong-origin" ? "not_found" : "error") &&
          !Object.hasOwn(status, "expires_at"),
      ).toBe(true);
      expect(
        f.items.every(
          (item) =>
            !JSON.stringify([result, status]).includes(item.internalItemId) &&
            !JSON.stringify([result, status]).includes(item.password),
        ),
      ).toBe(true);
      expect(f.peer.managed!.management.pending().length).toBe(0);
    } finally {
      await f.close();
    }
  }
});

test("metadata cannot disclose any currently held credential through another item, context or cached poll", async () => {
  // Given: actual encrypted metadata may contain a value that only later becomes known to this receiver.
  for (const mode of [
    "password",
    "username",
    "host",
    "cached",
    "other-context",
    "staged",
    "sanitized",
  ] as const) {
    const f = await fixture(
      mode === "username"
        ? "username"
        : mode === "host"
          ? "host"
          : mode === "sanitized"
            ? "sanitized"
            : "password",
    );
    try {
      const policy = await f.enable();
      const context =
        mode === "other-context"
          ? { ...f.scope, conversation_id: "another-conversation" }
          : f.scope;
      const search = async (query: string, target = f.scope) => {
        const started = await f.peer.receiver.dispatch({
          operation: "startDiscovery",
          context: target,
          input: { query },
          host_intent_id: crypto.randomUUID(),
          policy_revision: policy.revision,
        });
        return {
          operation_id: String(started.operation_id),
          result: await f.drive(String(started.operation_id), false, false, target),
        };
      };
      const cached = mode === "cached" ? await search("other") : undefined;
      const personal = parseDiscoveryOutput((await search("personal")).result.result);
      const host_intent_id = crypto.randomUUID(),
        entry_id = createGrantId();
      await f.peer.receiver.dispatch({
        operation: "beginManagedRequest",
        context: f.scope,
        website: "https://example.test",
        entry_id,
        host_intent_id,
        item_ref: personal.items[0]!.item_ref,
        policy_revision: policy.revision,
      });
      if (mode === "staged") {
        await f.drive(deriveReceiverRequestId(f.scope, host_intent_id), false, true);
        const { item_name, origin, ...decision } = f.peer.managed!.management.pending()[0]!;
        f.peer.managed!.management.decide({ ...decision, decision: "approve" });
        for (let turn = 0; turn < 30; turn++) await Promise.resolve();
      } else await f.drive(deriveReceiverRequestId(f.scope, host_intent_id), true);
      expect(
        (
          await f.peer.receiver.dispatch({
            operation: "getRequestStatus",
            context: f.scope,
            entry_id,
          })
        ).state,
      ).toBe(mode === "staged" ? "pending" : "granted");

      // When: another item, another conversation or a previously completed cache tries to disclose that held value.
      const result = cached
        ? await f.peer.receiver.dispatch({
            operation: "pollDiscovery",
            context,
            operation_id: cached.operation_id,
          })
        : (await search("other", context)).result;
      const captured = JSON.stringify(result);

      // Then: only a fixed refusal escapes; all currently held credential values remain receiver-local.
      expect(
        captured.includes(f.items[0]!.password) ||
          captured.includes(f.items[0]!.username) ||
          captured.includes(sanitizeDiscoveryItemName(f.items[0]!.password)),
      ).toBe(false);
      expect(result.state === "error" && result.code === "PROTOCOL_ERROR").toBe(true);
      expect(Object.hasOwn(result, "result")).toBe(false);
    } finally {
      await f.close();
    }
  }
});
