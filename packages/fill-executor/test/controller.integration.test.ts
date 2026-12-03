import { Database } from "bun:sqlite";
import { expect, spyOn, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import {
  createConnectionId,
  createItemRef,
  createRequestId,
  type FillBinding,
  fillIntentDigest,
  type FillReceiptBody,
  parsePreparedFill,
  type PreparedFillBody,
} from "@salir/gbb-common";
import { openSqliteRepository } from "@salir/gbb-common/repository/sqlite";

import type { ReceiverDomPort } from "../../browser-receiver/src/dom-contract.ts";
import { receiverFixture } from "../../browser-receiver/test/fixture.ts";
import type { FakeVaultItemInput } from "../../fake-user-client/src/index.ts";
import { LocalKeyAuthority } from "../../key-authority/src/authority.ts";
import { type ControllerOptions, OpaqueController } from "../src/controller.ts";

async function controllerFixture(
  mode: "approve" | "deny" | "delay" = "approve",
  dom?: ReceiverDomPort,
  managedItems?: readonly FakeVaultItemInput[],
  timing?: ControllerOptions["timing"],
) {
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
      ...(dom ? { dom } : {}),
    },
    ...(managedItems ? { managedItems } : {}),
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
        const request = command as Record<string, unknown>;
        if (dom && request.operation === "acquireFill")
          return {
            ok: true,
            target: {
              tab_id: 1,
              frame_id: 0,
              document_id: crypto.randomUUID(),
              origin: request.site,
            },
          };
        if (dom && request.operation === "releaseFill")
          return { ok: true, control_safe: true, quarantined: false };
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
    ...(timing ? { timing } : {}),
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

test("local controller discovery publishes only metadata and requests the opaque selected item", async () => {
  // Given: an owner explicitly enables our managed peer, which holds two same-host credentials privately.
  const items = [0, 1].map((n) => ({
    internalItemId: crypto.randomUUID(),
    name: n ? "Work login" : "Personal login",
    hosts: ["https://example.test"],
    username: "u-" + crypto.randomUUID(),
    password: "p-" + crypto.randomUUID(),
  }));
  const f = await controllerFixture("delay", undefined, items);
  try {
    await f.authority.setDiscoveryPolicy({
      user_id: f.user_id,
      connection_id: f.connection_id,
      profile: "gbb-managed-discovery-v1",
      enabled: true,
      expected_revision: 0,
    });
    await f.controller.connect();
    const context_ref = f.controller.management.openContext({
      conversation_id: "c".repeat(128),
      agent_id: "a".repeat(128),
      browser_id: "b".repeat(128),
    });

    // When: ordinary IPC searches metadata then passes an opaque handle into the existing login request.
    const found = await f.controller.dispatch({
      operation: "search",
      context_ref,
      input: { query: "work" },
    });
    expect(found.ok).toBe(true);
    const item_ref = (found.items as Array<{ item_ref: string }>)[0]!.item_ref;
    const requested = await f.controller.dispatch({
      operation: "request",
      context_ref,
      input: {
        goal: "Sign in",
        logins: [{ website: "https://example.test", reason: "Access the work site", item_ref }],
      },
    });
    expect(requested.ok).toBe(true);
    const entry_id = (requested.grants as Array<{ entry_id: string }>)[0]!.entry_id;
    const metadata = new Database(join(f.scratch, "metadata.sqlite"), { readonly: true });
    try {
      expect(
        metadata
          .query<{ query_kind: string }, [string]>(
            "SELECT query_kind FROM credential_grant WHERE entry_id = ?",
          )
          .get(entry_id)?.query_kind,
      ).toBe("item_ref");
    } finally {
      metadata.close();
    }
    const pending = f.receiver.managed!.management.pending()[0]!;
    const { item_name, origin, ...decision } = pending;
    expect(item_name).toBe("Work login");
    f.receiver.managed!.management.decide({ ...decision, decision: "approve" });
    await Promise.resolve();
    const granted = await f.controller.dispatch({ operation: "status", context_ref, entry_id });

    // Then: the independent post-release authorization exposes a grant, never raw IDs or credential values.
    expect(granted.state).toBe("granted");
    const publicText = JSON.stringify([found, requested, granted]);
    expect(
      items.every(
        (item) =>
          !publicText.includes(item.internalItemId) &&
          !publicText.includes(item.username) &&
          !publicText.includes(item.password),
      ),
    ).toBe(true);
    expect((await f.controller.dispatch({ operation: "health" })).fresh_approval_verified).toBe(
      false,
    );
    expect((await f.controller.dispatch({ operation: "health" })).discovery).toBe(true);
  } finally {
    await f.stop();
  }
});

test("pending selected-account retries deduplicate only the exact opaque selection", async () => {
  // Given: two same-host account references belong to this enabled managed context.
  const items = ["Personal login", "Work login"].map((name) => ({
    internalItemId: crypto.randomUUID(),
    name,
    hosts: ["https://example.test"],
    username: "u-" + crypto.randomUUID(),
    password: "p-" + crypto.randomUUID(),
  }));
  const f = await controllerFixture("delay", undefined, items);
  try {
    await f.authority.setDiscoveryPolicy({
      user_id: f.user_id,
      connection_id: f.connection_id,
      profile: "gbb-managed-discovery-v1",
      enabled: true,
      expected_revision: 0,
    });
    await f.controller.connect();
    const context_ref = f.controller.management.openContext({
      conversation_id: "conversation",
      agent_id: "agent",
      browser_id: "browser",
    });
    const found = await f.controller.dispatch({
      operation: "search",
      context_ref,
      input: { query: "login" },
    });
    const visible = found.items as Array<{ item_ref: string }>;
    const request = (logins: unknown[]) =>
      f.controller.dispatch({
        operation: "request",
        context_ref,
        input: { goal: "Sign in", logins },
      });
    const logins = visible.map((item) => ({
      website: "https://example.test",
      reason: "Choose account",
      item_ref: item.item_ref,
    }));

    // When: one batch chooses different accounts, followed by an exact retry and unsupported selectors.
    const batch = await request(logins);
    const grants = batch.grants as Array<{ entry_id: string }>;
    const retry = await request([logins[0]]);
    const keywords = await request([
      { website: "https://example.test", reason: "Choose account", keywords: ["work"] },
    ]);
    const repick = await request([
      { website: "https://example.test", reason: "Choose account", repick: true },
    ]);

    // Then: distinct selections have independent wire decisions, while an exact pending retry reuses only itself.
    expect(grants.length === 2 && grants[0]!.entry_id !== grants[1]!.entry_id).toBe(true);
    expect((retry.grants as Array<{ entry_id: string }>)[0]!.entry_id === grants[0]!.entry_id).toBe(
      true,
    );
    const pending = f.receiver.managed!.management.pending();
    expect(pending.length === 2 && new Set(pending.map((item) => item.request_id)).size === 2).toBe(
      true,
    );
    expect(new Set(pending.map((item) => item.item_name)).size).toBe(2);
    for (const queued of pending) {
      const { item_name, origin, ...decision } = queued;
      f.receiver.managed!.management.decide({ ...decision, decision: "approve" });
    }
    for (const grant of grants)
      expect(
        (
          await f.controller.dispatch({
            operation: "status",
            context_ref,
            entry_id: grant.entry_id,
          })
        ).state,
      ).toBe("granted");
    expect(keywords).toMatchObject({ ok: false, error: { code: "FEATURE_UNAVAILABLE" } });
    expect(repick).toMatchObject({ ok: false, error: { code: "FEATURE_UNAVAILABLE" } });
  } finally {
    await f.stop();
  }
});

test("a generic pending request cannot satisfy an opaque selected-account intent", async () => {
  // Given: an ordinary domain request is waiting for its own decision.
  const f = await controllerFixture("delay");
  try {
    await f.authority.setDiscoveryPolicy({
      user_id: f.user_id,
      connection_id: f.connection_id,
      profile: "gbb-managed-discovery-v1",
      enabled: true,
      expected_revision: 0,
    });
    await f.controller.connect();
    const context_ref = f.controller.management.openContext({
      conversation_id: "conversation",
      agent_id: "agent",
      browser_id: "browser",
    });
    const request = (selector: object) =>
      f.controller.dispatch({
        operation: "request",
        context_ref,
        input: {
          goal: "Sign in",
          logins: [{ website: "https://example.test", reason: "Choose account", ...selector }],
        },
      });
    expect((await request({})).ok).toBe(true);

    // When: another intent supplies an opaque reference absent from this receiver's map.
    const selected = await request({ item_ref: createItemRef() });

    // Then: the unknown selection is refused instead of reusing the generic pending grant.
    expect(selected).toMatchObject({ ok: false, error: { code: "GRANT_GONE" } });
  } finally {
    await f.stop();
  }
});

test("an explicit managed denial arriving before the initial request reply still blocks automatic retry", async () => {
  // Given: the private owner can decide a real managed request while initial orchestration is still awaiting it.
  const item = {
    internalItemId: crypto.randomUUID(),
    name: "Work login",
    hosts: ["https://example.test"],
    username: "u-" + crypto.randomUUID(),
    password: "p-" + crypto.randomUUID(),
  };
  const f = await controllerFixture("delay", undefined, [item]);
  try {
    await f.authority.setDiscoveryPolicy({
      user_id: f.user_id,
      connection_id: f.connection_id,
      profile: "gbb-managed-discovery-v1",
      enabled: true,
      expected_revision: 0,
    });
    await f.controller.connect();
    const context_ref = f.controller.management.openContext({
      conversation_id: "conversation",
      agent_id: "agent",
      browser_id: "browser",
    });
    const found = await f.controller.dispatch({
      operation: "search",
      context_ref,
      input: { query: "work" },
    });
    const item_ref = (found.items as Array<{ item_ref: string }>)[0]!.item_ref;
    const command = f.bridge.command.bind(f.bridge);
    f.bridge.command = async (input) => {
      if ((input as { operation?: string }).operation === "pollDiscovery") {
        for (const pending of f.receiver.managed!.management.pending()) {
          const { item_name, origin, ...decision } = pending;
          f.receiver.managed!.management.decide({ ...decision, decision: "deny" });
        }
        for (let turn = 0; turn < 20; turn++) await Promise.resolve();
      }
      return command(input);
    };
    const request = () =>
      f.controller.dispatch({
        operation: "request",
        context_ref,
        input: {
          goal: "Sign in",
          logins: [{ website: "https://example.test", reason: "Local denial proof", item_ref }],
        },
      });

    // When: the first explicit denial arrives before a pending handle is returned, then the model retries.
    const first = await request();
    const second = await request();

    // Then: denial is retained as a terminal policy event rather than a generic error that permits another release.
    expect(first).toMatchObject({ ok: false, error: { code: "APPROVAL_DENIED" } });
    expect(second).toMatchObject({ ok: false, error: { code: "APPROVAL_DENIED" } });
    expect(f.receiver.managed!.activity.releases).toBe(1);
  } finally {
    await f.stop();
  }
});

test("a valid encrypted discovery reply delayed one second still fits the original search deadline", async () => {
  // Given: the real encrypted managed peer responds after one simulated second inside the five-second budget.
  const item = {
    internalItemId: crypto.randomUUID(),
    name: "Work login",
    hosts: ["https://example.test"],
    username: "u-" + crypto.randomUUID(),
    password: "p-" + crypto.randomUUID(),
  };
  let elapsed = 0;
  let deliver: (() => void) | undefined;
  const f = await controllerFixture("delay", undefined, [item], {
    monotonic: () => elapsed,
    delay: async (milliseconds) => {
      elapsed += milliseconds;
      if (elapsed >= 1000 && deliver) {
        const incoming = deliver;
        deliver = undefined;
        incoming();
      }
    },
  });
  try {
    await f.authority.setDiscoveryPolicy({
      user_id: f.user_id,
      connection_id: f.connection_id,
      profile: "gbb-managed-discovery-v1",
      enabled: true,
      expected_revision: 0,
    });
    await f.controller.connect();
    const context_ref = f.controller.management.openContext({
      conversation_id: "conversation",
      agent_id: "agent",
      browser_id: "browser",
    });
    const incoming = f.receiver.socket.incoming.bind(f.receiver.socket);
    let delayed = false;
    f.receiver.socket.incoming = (value) => {
      if (!delayed) {
        delayed = true;
        deliver = () => incoming(value);
      } else incoming(value);
    };

    // When: polling advances monotonic time and releases the first encrypted response at one second.
    const result = await f.controller.dispatch({
      operation: "search",
      context_ref,
      input: { query: "work" },
    });

    // Then: valid metadata arrives within the original deadline without paying a real network delay.
    expect(result.ok).toBe(true);
    expect(elapsed >= 1000 && elapsed < 5000).toBe(true);
    expect(f.receiver.managed!.activity.searches).toBe(1);
  } finally {
    await f.stop();
  }
});

test("a nonresponding discovery peer cannot exceed its original five-second polling ceiling with a frozen wall clock", async () => {
  // Given: wall time is frozen while a paired peer never delivers an encrypted response.
  let elapsed = 0;
  const f = await controllerFixture("delay", undefined, [], {
    monotonic: () => elapsed,
    delay: async (milliseconds) => {
      elapsed += milliseconds;
    },
  });
  try {
    await f.authority.setDiscoveryPolicy({
      user_id: f.user_id,
      connection_id: f.connection_id,
      profile: "gbb-managed-discovery-v1",
      enabled: true,
      expected_revision: 0,
    });
    await f.controller.connect();
    const context_ref = f.controller.management.openContext({
      conversation_id: "conversation",
      agent_id: "agent",
      browser_id: "browser",
    });
    f.receiver.socket.incoming = () => {};
    const wall = f.receiver.now();

    // When: only monotonic time advances under the unchanged absolute search deadline.
    const result = await f.controller.dispatch({
      operation: "search",
      context_ref,
      input: { query: "work" },
    });

    // Then: the original five-second ceiling stops polling without metadata or a wall-clock dependency.
    expect(result).toMatchObject({
      ok: false,
      error: { code: "USER_CLIENT_OFFLINE" },
    });
    expect(elapsed).toBe(5000);
    expect(f.calls.filter((operation) => operation === "pollDiscovery").length).toBeLessThanOrEqual(
      1000,
    );
    expect(f.receiver.now() === wall && !Object.hasOwn(result, "items")).toBe(true);
  } finally {
    await f.stop();
  }
});

test("discovery publication rechecks expiry after its final authority await", async () => {
  // Given: valid metadata has arrived, but the final independent live check has not returned yet.
  {
    const item = {
      internalItemId: crypto.randomUUID(),
      name: "Work login",
      hosts: ["https://example.test"],
      username: "u-" + crypto.randomUUID(),
      password: "p-" + crypto.randomUUID(),
    };
    const f = await controllerFixture("delay", undefined, [item]);
    try {
      await f.authority.setDiscoveryPolicy({
        user_id: f.user_id,
        connection_id: f.connection_id,
        profile: "gbb-managed-discovery-v1",
        enabled: true,
        expected_revision: 0,
      });
      await f.controller.connect();
      const context_ref = f.controller.management.openContext({
        conversation_id: "conversation",
        agent_id: "agent",
        browser_id: "browser",
      });
      const command = f.bridge.command.bind(f.bridge),
        status = f.authority.status.bind(f.authority);
      let completed = false;
      f.bridge.command = async (input) => {
        const result = await command(input);
        if (
          (input as { operation?: string }).operation === "pollDiscovery" &&
          result.state === "complete"
        )
          completed = true;
        return result;
      };
      f.authority.status = async (user, connection) => {
        const result = await status(user, connection);
        if (completed) {
          completed = false;
          f.receiver.advance(6000);
        }
        return result;
      };

      // When: the original deadline passes while the final authority promise is suspended.
      const result = await f.controller.dispatch({
        operation: "search",
        context_ref,
        input: { query: "work" },
      });

      // Then: the controller publishes a fixed refusal rather than stale metadata or references.
      expect(result.ok).toBe(false);
      expect(Object.hasOwn(result, "items")).toBe(false);
    } finally {
      await f.stop();
    }
  }
});

test("local controller stock discovery remains unavailable and invalid queries never dispatch a search", async () => {
  // Given: the default independently provisioned connection has not enabled a managed profile.
  const f = await controllerFixture();
  try {
    await f.controller.connect();
    const context_ref = f.controller.management.openContext({
      conversation_id: "conversation",
      agent_id: "agent",
      browser_id: "browser",
    });

    // When: the model requests a valid search or supplies an invalid wildcard query.
    const unsupported = await f.controller.dispatch({
      operation: "search",
      context_ref,
      input: { query: "work" },
    });
    const malformed = await f.controller.dispatch({
      operation: "search",
      context_ref,
      input: { query: "*" },
    });

    // Then: neither call substitutes a stock secret request or returns discovery data.
    expect(unsupported).toMatchObject({ ok: false, error: { code: "FEATURE_UNAVAILABLE" } });
    expect(malformed).toMatchObject({ ok: false, error: { code: "INVALID_ARGUMENT" } });
    expect(f.receiver.requests.length).toBe(0);
  } finally {
    await f.stop();
  }
});

test("an unknown opaque selection is an immediate error rather than a fictional pending approval", async () => {
  // Given: the peer is enabled but this context never received the forged opaque reference.
  const f = await controllerFixture("delay", undefined, []);
  try {
    await f.authority.setDiscoveryPolicy({
      user_id: f.user_id,
      connection_id: f.connection_id,
      profile: "gbb-managed-discovery-v1",
      enabled: true,
      expected_revision: 0,
    });
    await f.controller.connect();
    const context_ref = f.controller.management.openContext({
      conversation_id: "conversation",
      agent_id: "agent",
      browser_id: "browser",
    });

    // When: ordinary IPC requests an unknown opaque handle without sending any raw vault ID.
    for (let attempt = 0; attempt < 4; attempt++) {
      const result = await f.controller.dispatch({
        operation: "request",
        context_ref,
        input: {
          goal: "Sign in",
          logins: [
            {
              website: "https://example.test",
              reason: "Local selection proof",
              item_ref: createItemRef(),
            },
          ],
        },
      });

      // Then: failures release their admission slot and never create a fictional pending approval.
      expect(result).toMatchObject({ ok: false, error: { code: "GRANT_GONE" } });
    }
    expect(f.receiver.managed!.management.pending().length).toBe(0);
  } finally {
    await f.stop();
  }
});

test("executes one receiver-only operation with an independent permit and deduplicates its receipt", async () => {
  // Given: a live approved receiver has a pinned DOM adapter that exposes no credential values to the host.
  let executions = 0;
  let credentialPresent = false;
  const dom: ReceiverDomPort = {
    async fence() {},
    async selectTarget() {
      throw new Error("FEATURE_UNAVAILABLE");
    },
    async prepare() {
      return { stage: "login", fields: 3 };
    },
    async execute(prepared, credential, authorize) {
      if (!authorize()) throw new Error("GRANT_GONE");
      executions++;
      credentialPresent = credential.expose((bytes) => bytes.length > 0);
      return {
        version: 1,
        purpose: "fill_receipt",
        operation_id: prepared.operation_id,
        intent_sha256: fillIntentDigest(prepared),
        effect: "input",
        fields: 3,
        submission: "acknowledged",
        cleanup: "cleared",
        continuation: "none",
        error_code: null,
      };
    },
    async cleanup() {
      return "cleared";
    },
  };
  const fixture = await controllerFixture("approve", dom);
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
    const owner = {
      userId: fixture.user_id,
      conversationId: "conversation-a",
      agentId: "agent-a",
      browserId: "browser-a",
    };
    const row = (await fixture.repository.getGrant(owner, entry_id))!;
    const capabilities = await fixture.receiver.receiver.dispatch({ operation: "getCapabilities" });
    const binding: FillBinding = {
      version: 1,
      purpose: "fill_intent",
      operation_id: crypto.randomUUID(),
      previous_operation_id: null,
      context: {
        user_id: fixture.user_id,
        connection_id: fixture.connection_id,
        conversation_id: owner.conversationId,
        agent_id: owner.agentId,
        browser_id: owner.browserId,
        receiver_epoch: capabilities.receiver_epoch as string,
      },
      entry_id,
      protocol_request_id: row.protoRequestId,
      expires_at_ms: Date.parse(row.expiresAt!),
      target: {
        tab_id: 1,
        frame_id: 0,
        document_id: crypto.randomUUID(),
        origin: "https://example.test",
      },
      submit: true,
    };

    // When: preparation is independently witnessed before the receiver dispatches any input.
    const response = await fixture.receiver.receiver.dispatch({
      operation: "prepareFill",
      binding,
    });
    const prepared = parsePreparedFill(response.prepared);
    const session = (await fixture.repository.getReceiverSession(
      fixture.user_id,
      fixture.connection_id,
    ))!;
    const permit = await fixture.authority.reserveFill(session.enrollmentRef, prepared);
    const command = { operation: "fillGrantedLogin", prepared, permit };
    const result = await fixture.receiver.receiver.dispatch(command);
    const repeated = await fixture.receiver.receiver.dispatch(command);

    // Then: the duplicated operation returns its original metadata receipt without another effect.
    expect(result).toMatchObject({
      ok: true,
      receipt: { body: { submission: "acknowledged", cleanup: "cleared" } },
    });
    expect(repeated).toEqual(result);
    expect(executions).toBe(1);
    expect(credentialPresent).toBe(true);
    expect(JSON.stringify(result)).not.toContain("LOCAL_CANARY_UNIT_ONLY");
    expect(
      await fixture.receiver.receiver.dispatch({
        operation: "getRequestStatus",
        context: binding.context,
        entry_id,
      }),
    ).toMatchObject({ state: "consumed" });
  } finally {
    await fixture.stop();
  }
});

function completedReceipt(
  prepared: PreparedFillBody,
  patch: Partial<FillReceiptBody> = {},
): FillReceiptBody {
  return {
    version: 1,
    purpose: "fill_receipt",
    operation_id: prepared.operation_id,
    intent_sha256: fillIntentDigest(prepared),
    effect: "input",
    fields: prepared.fields,
    submission: prepared.submit ? "acknowledged" : "not_attempted",
    cleanup: "cleared",
    continuation: "none",
    error_code: null,
    ...patch,
  };
}
async function approvedFillFixture(dom: ReceiverDomPort) {
  const fixture = await controllerFixture("approve", dom);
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
  return {
    ...fixture,
    context_ref,
    entry_id,
    owner: {
      userId: fixture.user_id,
      conversationId: "conversation-a",
      agentId: "agent-a",
      browserId: "browser-a",
    },
  };
}

test("fills the canonical default login and returns only the existing public success fields", async () => {
  // Given: an approved local grant and a bound unit-contract broker/receiver DOM port.
  let submit: boolean | undefined;
  const fixture = await approvedFillFixture({
    async fence() {},
    async selectTarget() {
      throw new Error("FEATURE_UNAVAILABLE");
    },
    async prepare() {
      return { stage: "login", fields: 3 };
    },
    async execute(prepared, _credential, authorize) {
      expect(authorize()).toBe(true);
      submit = prepared.submit;
      return completedReceipt(prepared);
    },
    async cleanup() {
      return "cleared";
    },
  });
  try {
    // When: the caller supplies the canonical required fields and relies on mode/submit defaults.
    const result = await fixture.controller.dispatch({
      operation: "fill",
      context_ref: fixture.context_ref,
      input: { entry_id: fixture.entry_id, site: "https://example.test/login" },
    });

    // Then: the receiver submits once, the grant is consumed and only the canonical output is exposed.
    expect(result).toEqual({ ok: true, submitted: true, fields_filled: ["username", "password"] });
    expect(submit).toBe(true);
    expect((await fixture.repository.getGrant(fixture.owner, fixture.entry_id))?.state).toBe(
      "consumed",
    );
    expect(fixture.calls.filter((operation) => operation === "fillGrantedLogin")).toHaveLength(1);
  } finally {
    await fixture.stop();
  }
});

test("a failed terminal grant CAS cannot turn a completed operation into a reusable granted projection", async () => {
  // Given: actual storage changes the approval revision after dispatch but before terminal receipt persistence.
  const fixture = await approvedFillFixture({
    async fence() {},
    async selectTarget() {
      throw new Error("FEATURE_UNAVAILABLE");
    },
    async prepare() {
      return { stage: "login", fields: 3 };
    },
    async execute(prepared, _credential, authorize) {
      expect(authorize()).toBe(true);
      return completedReceipt(prepared);
    },
    async cleanup() {
      return "cleared";
    },
  });
  const original = fixture.repository.finishFillOperation.bind(fixture.repository);
  const changed = spyOn(fixture.repository, "finishFillOperation").mockImplementation(
    async (owner, receipt, now) => {
      const database = new Database(join(fixture.scratch, "metadata.sqlite"));
      try {
        database
          .query("UPDATE credential_grant SET revision=revision+1 WHERE entry_id=?")
          .run(fixture.entry_id);
      } finally {
        database.close();
      }
      return original(owner, receipt, now);
    },
  );
  try {
    // When: the real receipt is acknowledged but its expected grant revision cannot commit.
    const result = await fixture.controller.dispatch({
      operation: "fill",
      context_ref: fixture.context_ref,
      input: { entry_id: fixture.entry_id, site: "https://example.test/login" },
    });

    // Then: the coordinator fences possible submission instead of reporting success over a still-granted row.
    expect(result).toMatchObject({
      ok: false,
      error: { code: "SUBMISSION_UNKNOWN", next_action: "ask_user" },
    });
    expect((await fixture.repository.getGrant(fixture.owner, fixture.entry_id))?.state).toBe(
      "consumed",
    );
    const witness = await fixture.authority.fillWitness(
      fixture.user_id,
      fixture.connection_id,
      fixture.entry_id,
    );
    expect(witness.state).toBe("finished");
    if (witness.state !== "none")
      expect(
        (
          await fixture.repository.getFillOperation(
            fixture.owner,
            witness.prepared.body.operation_id,
          )
        )?.state,
      ).toBe("uncertain");
    expect(
      await fixture.controller.dispatch({
        operation: "status",
        context_ref: fixture.context_ref,
        entry_id: fixture.entry_id,
      }),
    ).toMatchObject({ state: "consumed", error: { code: "SUBMISSION_UNKNOWN" } });
  } finally {
    changed.mockRestore();
    await fixture.stop();
  }
});

test("continues a clean username step with the same item and original deadline before password completion", async () => {
  // Given: one approved item is used by a two-stage same-origin login workflow.
  let stage = 0;
  const fixture = await approvedFillFixture({
    async fence() {},
    async selectTarget() {
      throw new Error("FEATURE_UNAVAILABLE");
    },
    async prepare() {
      return stage === 0 ? { stage: "username", fields: 1 } : { stage: "password", fields: 2 };
    },
    async execute(prepared, _credential, authorize) {
      expect(authorize()).toBe(true);
      stage++;
      return completedReceipt(prepared, { continuation: stage === 1 ? "password" : "none" });
    },
    async cleanup() {
      return "cleared";
    },
  });
  try {
    const original = (await fixture.repository.getGrant(fixture.owner, fixture.entry_id))!;
    const fill = () =>
      fixture.controller.dispatch({
        operation: "fill",
        context_ref: fixture.context_ref,
        input: { entry_id: fixture.entry_id, site: "https://example.test/login" },
      });

    // When: the username phase acknowledges submission and confirmed cleanup before the password phase.
    expect(await fill()).toEqual({ ok: true, submitted: true, fields_filled: ["username"] });
    expect((await fixture.repository.getGrant(fixture.owner, fixture.entry_id))?.state).toBe(
      "granted",
    );
    expect(await fill()).toEqual({ ok: true, submitted: true, fields_filled: ["password"] });

    // Then: completion consumes the same grant without another credential release or deadline extension.
    expect((await fixture.repository.getGrant(fixture.owner, fixture.entry_id))?.expiresAt).toBe(
      original.expiresAt,
    );
    expect((await fixture.repository.getGrant(fixture.owner, fixture.entry_id))?.state).toBe(
      "consumed",
    );
    expect(fixture.calls.filter((operation) => operation === "beginRequest")).toHaveLength(1);
  } finally {
    await fixture.stop();
  }
});

test("cancels a long fill without waiting behind its execution and preserves submission uncertainty", async () => {
  // Given: receiver input is waiting while the owner can still cancel the context independently.
  let entered!: () => void;
  const started = new Promise<void>((resolve) => {
    entered = resolve;
  });
  let finish!: () => void;
  const fixture = await approvedFillFixture({
    async fence() {},
    async selectTarget() {
      throw new Error("FEATURE_UNAVAILABLE");
    },
    async prepare() {
      return { stage: "login", fields: 3 };
    },
    async execute(prepared, _credential, _authorize, signal) {
      entered();
      await new Promise<void>((resolve) => {
        finish = resolve;
        signal.addEventListener("abort", () => resolve(), { once: true });
      });
      return completedReceipt(prepared, {
        effect: "none",
        fields: 0,
        submission: "not_attempted",
        cleanup: "not_required",
        error_code: "GRANT_GONE",
      });
    },
    async cleanup() {
      return "not_required";
    },
  });
  try {
    const pending = fixture.controller.dispatch({
      operation: "fill",
      context_ref: fixture.context_ref,
      input: { entry_id: fixture.entry_id, site: "https://example.test/login" },
    });
    await started;

    // When: cancellation is dispatched before the long fill has a receipt.
    let timer: ReturnType<typeof setTimeout> | undefined;
    const cancelled = await Promise.race([
      fixture.controller.dispatch({ operation: "cancel", context_ref: fixture.context_ref }),
      new Promise((resolve) => {
        timer = setTimeout(() => resolve({ blocked: true }), 250);
      }),
    ]);
    clearTimeout(timer);

    // Then: cancellation completes promptly and the possible submit remains an irreversible terminal outcome.
    expect(cancelled).toMatchObject({ ok: true, cancelled: true });
    expect(await pending).toMatchObject({
      ok: false,
      error: { code: "SUBMISSION_UNKNOWN", next_action: "ask_user" },
    });
    expect((await fixture.repository.getGrant(fixture.owner, fixture.entry_id))?.errorCode).toBe(
      "SUBMISSION_UNKNOWN",
    );
  } finally {
    finish?.();
    await fixture.stop();
  }
});

test("an application snapshot from before fill cannot erase the independent possible-submission witness", async () => {
  // Given: an actual approved application database is snapshotted before any fill intent exists.
  let executions = 0;
  const fixture = await approvedFillFixture({
    async fence() {},
    async selectTarget() {
      throw new Error("FEATURE_UNAVAILABLE");
    },
    async prepare() {
      return { stage: "login", fields: 3 };
    },
    async execute(prepared, _credential, authorize) {
      expect(authorize()).toBe(true);
      executions++;
      return completedReceipt(prepared);
    },
    async cleanup() {
      return "cleared";
    },
  });
  let restored: OpaqueController | undefined;
  try {
    const databasePath = join(fixture.scratch, "metadata.sqlite");
    const reader = new Database(databasePath, { readonly: true });
    const snapshot = reader.serialize();
    reader.close();
    const original = fixture.bridge.command;
    fixture.bridge.command = async (command) => {
      const result = await original(command);
      if (
        ["fillGrantedLogin", "cleanupFill"].includes(
          String((command as Record<string, unknown>).operation),
        )
      )
        throw new Error("LOCAL_RECEIPT_LOST");
      return result;
    };

    // When: input/submission occurs but receipts are lost, then only the application snapshot is restored.
    expect(
      await fixture.controller.dispatch({
        operation: "fill",
        context_ref: fixture.context_ref,
        input: { entry_id: fixture.entry_id, site: "https://example.test/login" },
      }),
    ).toMatchObject({ ok: false, error: { code: "SUBMISSION_UNKNOWN", next_action: "ask_user" } });
    await fixture.controller.close();
    await rm(databasePath + "-wal", { force: true });
    await rm(databasePath + "-shm", { force: true });
    await writeFile(databasePath, snapshot);
    restored = fixture.restartController();
    const context_ref = restored.management.openContext({
      conversation_id: "conversation-a",
      agent_id: "agent-a",
      browser_id: "browser-a",
    });
    const before = fixture.calls.length;
    expect(
      await restored.dispatch({ operation: "status", context_ref, entry_id: fixture.entry_id }),
    ).toMatchObject({
      state: "consumed",
      error: { code: "SUBMISSION_UNKNOWN", next_action: "ask_user" },
    });
    const replay = await restored.dispatch({
      operation: "fill",
      context_ref,
      input: { entry_id: fixture.entry_id, site: "https://example.test/login" },
    });

    // Then: independent retained evidence returns uncertainty before readiness and never replays input.
    expect(replay).toMatchObject({
      ok: false,
      error: { code: "SUBMISSION_UNKNOWN", next_action: "ask_user" },
    });
    expect(executions).toBe(1);
    expect(fixture.calls).toHaveLength(before);
    const metadata = new Database(databasePath, { readonly: true });
    try {
      expect(
        metadata
          .query("SELECT state,error_code FROM credential_grant WHERE entry_id=?")
          .get(fixture.entry_id),
      ).toEqual({ state: "consumed", error_code: "SUBMISSION_UNKNOWN" });
    } finally {
      metadata.close();
    }
  } finally {
    await restored?.close();
    await fixture.stop();
  }
});

test("accepts canonical login fill arguments before checking managed fill availability", async () => {
  // Given: an approved owner-bound grant exists but this receiver fixture has no DOM fill adapter.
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
        logins: [{ website: "https://example.test/login", reason: "Continue task" }],
      },
    });
    const entry_id = (requested.grants as Array<{ entry_id: string }>)[0]!.entry_id;
    await fixture.controller.dispatch({
      operation: "status",
      context_ref,
      entry_id,
    });

    // When: canonical required site and optional/default login and submit arguments are supplied.
    for (const input of [
      { entry_id, site: "https://example.test/login" },
      {
        entry_id,
        site: "https://example.test/login",
        mode: "login",
        submit: true,
      },
      {
        entry_id,
        site: "https://example.test/login",
        mode: "login",
        submit: false,
      },
      { entry_id, site: "https://example.test/login", mode: "totp_only" },
      {
        entry_id,
        site: "https://example.test/login",
        mode: "fill_new_password",
      },
    ]) {
      // Then: syntactically valid public inputs reach the unavailable-capability gate, not a drifted schema.
      expect(
        await fixture.controller.dispatch({
          operation: "fill",
          context_ref,
          input,
        }),
      ).toMatchObject({ ok: false, error: { code: "FEATURE_UNAVAILABLE" } });
    }

    // And: required site, unknown public modes and draft-only complete remain strictly rejected.
    for (const input of [
      { entry_id },
      { entry_id, site: "https://example.test/login", mode: "auto" },
      { entry_id, site: "https://example.test/login", mode: "username_only" },
      { entry_id, site: "https://example.test/login", complete: false },
    ]) {
      expect(
        await fixture.controller.dispatch({
          operation: "fill",
          context_ref,
          input,
        }),
      ).toMatchObject({ ok: false, error: { code: "INVALID_ARGUMENT" } });
    }
  } finally {
    await fixture.stop();
  }
});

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
      await fixture.controller.dispatch({
        operation: "status",
        context_ref: foreign,
        entry_id,
      }),
    ).toMatchObject({ ok: false, error: { code: "GRANT_GONE" } });
    expect(JSON.stringify({ pending, status })).not.toContain(fixture.receiver.credential.password);
    const events = await fixture.controller.dispatch({
      operation: "events",
      context_ref,
    });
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
    receiver: {
      authority: authority.configuration,
      buildId: "recovery-proof",
      monotonic: () => 0,
    },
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
    const result = await fixture.receiver.dispatch({
      operation: "exportCheckpoint",
    });
    const ack = await authority.checkpoint(
      result.checkpoint as import("@salir/gbb-common").CheckpointSubmission,
    );
    await fixture.receiver.dispatch({ operation: "ackCheckpoint", ack });
  };
  try {
    const first = await enroll();
    const context = {
      ...fixture.context(first.offer.receiver_epoch),
      user_id,
      connection_id,
    };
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
    const status = {
      operation: "getRequestStatus",
      context: nextContext,
      entry_id: next.entry_id,
    };

    // Then: the old authenticated ciphertext advances Noise safely but cannot grant the new context.
    expect(next).toMatchObject({ ok: true, state: "pending" });
    expect(next.protocol_request_id).not.toBe(old.protocol_request_id);
    expect(await fixture.receiver.dispatch(status)).toMatchObject({
      state: "pending",
    });
    fixture.socket.answer(next.protocol_request_id as string);
    // And: only a response to the new epoch-bound wire ID can become a checkpointed grant.
    await fixture.receiver.dispatch(status);
    await checkpoint();
    expect(await fixture.receiver.dispatch(status)).toMatchObject({
      state: "granted",
    });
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
    const result = await fixture.controller.dispatch({
      operation: "disconnect",
    });
    const journal = openSqliteRepository(
      join(fixture.scratch, "metadata.sqlite"),
      resolve(import.meta.dir, "../../../migrations"),
      {},
    );
    try {
      // Then: durable local authorization is fenced before remote cleanup and unresolved cleanup is explicit.
      expect(result).toMatchObject({
        ok: true,
        revoked: true,
        cleanup_pending: true,
      });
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
      await fixture.controller.dispatch({
        operation: "status",
        context_ref,
        entry_id,
      }),
    ).toMatchObject({ state: "denied", error: { code: "APPROVAL_DENIED" } });

    // When: the same agent retries or attempts to manufacture an owner authorization through ordinary IPC.
    const refused = await fixture.controller.dispatch(request);
    expect(refused).toMatchObject({
      ok: false,
      error: { code: "APPROVAL_DENIED" },
    });
    expect(
      await fixture.controller.dispatch({
        operation: "authorizeRetry",
        context_ref,
        website: "https://example.test",
      }),
    ).toMatchObject({ ok: false, error: { code: "INVALID_ARGUMENT" } });
    fixture.controller.management.authorizeRetry({
      context_ref,
      website: "https://example.test",
    });
    const authorized = await fixture.controller.dispatch(request);
    const retry_id = (authorized.grants as Array<{ entry_id: string }>)[0]!.entry_id;

    // Then: one direct management authorization permits one fresh approval request, never a cached credential release.
    expect(authorized.grants).toMatchObject([{ state: "pending" }]);
    expect(
      await fixture.controller.dispatch({
        operation: "status",
        context_ref,
        entry_id: retry_id,
      }),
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
    const independent = await fixture.controller.dispatch({
      ...request,
      context_ref: other,
    });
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
      await fixture.controller.dispatch({
        operation: "status",
        context_ref,
        entry_id,
      }),
    ).toMatchObject({ state: "granted" });
    const events = await fixture.controller.dispatch({
      operation: "events",
      context_ref,
    });
    const event_id = (events.events as Array<{ event_id: string }>)[0]!.event_id;

    // When: the owner acknowledges the receipt and later queries after the original grant deadline.
    expect(
      await fixture.controller.dispatch({
        operation: "ackEvent",
        context_ref,
        event_id,
      }),
    ).toMatchObject({ acknowledged: true });
    expect(
      await fixture.controller.dispatch({
        operation: "ackEvent",
        context_ref,
        event_id,
      }),
    ).toMatchObject({ acknowledged: false });
    expect(
      await fixture.controller.dispatch({
        operation: "fill",
        context_ref,
        input: { entry_id, site: "https://example.test/login" },
      }),
    ).toMatchObject({ ok: false, error: { code: "FEATURE_UNAVAILABLE" } });
    fixture.receiver.advance(300001);
    const expired = await fixture.controller.dispatch({
      operation: "status",
      context_ref,
      entry_id,
    });

    // Then: status cannot extend the release lifetime or reinterpret a fill stub as form input.
    expect(expired).toMatchObject({
      state: "expired",
      error: { code: "GRANT_EXPIRED" },
    });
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
    await fixture.controller.dispatch({
      operation: "status",
      context_ref,
      entry_id,
    });
    const before = fixture.calls.filter((operation) => operation === "getRequestStatus").length;

    // When: final status/events are read again and the owner cancels that context.
    await fixture.controller.dispatch({
      operation: "status",
      context_ref,
      entry_id,
    });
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
      await fixture.controller.dispatch({
        operation: "status",
        context_ref,
        entry_id,
      }),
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
            {
              website: "https://example.test",
              reason: "Continue task",
              keywords: ["admin"],
            },
          ],
        },
      }),
    ).toMatchObject({ ok: false, error: { code: "FEATURE_UNAVAILABLE" } });
    expect(
      await fixture.controller.dispatch({
        ...base,
        input: { ...base.input, unexpected: true },
      }),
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
    await fixture.controller.dispatch({
      operation: "status",
      context_ref,
      entry_id,
    });
    replacement = fixture.restartController();
    const resumed = replacement.management.openContext(context);

    // When: a fresh authenticated context resumes notifications with no in-memory tracked requests.
    const events = await replacement.dispatch({
      operation: "events",
      context_ref: resumed,
    });

    // Then: the owner receives durable terminal metadata without reconstructing a live grant or credential.
    expect(events).toMatchObject({
      ok: true,
      events: [{ entry_id, state: "denied", error: { code: "APPROVAL_DENIED" } }],
    });
    expect(
      await replacement.dispatch({
        operation: "status",
        context_ref: resumed,
        entry_id,
      }),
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
      await fixture.controller.dispatch({
        operation: "status",
        context_ref,
        entry_id,
      });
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
    const events = await replacement.dispatch({
      operation: "events",
      context_ref: resumed,
    });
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
      await replacement.dispatch({
        operation: "status",
        context_ref: resumed,
        entry_id: ids[1],
      }),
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
    fixture.receiver.socket.answer(undefined, {
      credential: null,
      error: "Request denied",
    });
    await fixture.controller.dispatch({
      operation: "status",
      context_ref,
      entry_id,
    });
    const other = fixture.controller.management.openContext({
      conversation_id: "conversation-b",
      agent_id: "agent-b",
      browser_id: "browser-b",
    });
    await fixture.controller.dispatch({ ...request, context_ref: other });

    // When: independent authority becomes unknown before the owner reads the already committed denial.
    fixture.authority.status = async () => "unknown";
    const events = await fixture.controller.dispatch({
      operation: "events",
      context_ref,
    });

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
        input: {
          goal: "Sign in",
          logins: [{ website, reason: "Continue task" }],
        },
      });
    const approved = await request("https://example.test");
    const approvedId = (approved.grants as Array<{ entry_id: string }>)[0]!.entry_id;
    fixture.receiver.socket.answer();
    expect(
      await fixture.controller.dispatch({
        operation: "status",
        context_ref,
        entry_id: approvedId,
      }),
    ).toMatchObject({ state: "granted" });
    const denied = await request("https://other.test");
    const deniedId = (denied.grants as Array<{ entry_id: string }>)[0]!.entry_id;
    fixture.receiver.socket.answer(undefined, {
      credential: null,
      error: "Request denied",
    });
    expect(
      await fixture.controller.dispatch({
        operation: "status",
        context_ref,
        entry_id: deniedId,
      }),
    ).toMatchObject({ state: "denied" });

    // When: independent authority becomes unknown before the shared context reads its outbox.
    fixture.authority.status = async () => "unknown";
    const events = await fixture.controller.dispatch({
      operation: "events",
      context_ref,
    });

    // Then: unsafe live projection is withheld while safe terminal denial remains deliverable.
    expect(events).toMatchObject({
      ok: true,
      events: [
        {
          entry_id: deniedId,
          state: "denied",
          error: { code: "APPROVAL_DENIED" },
        },
      ],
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
    const cancelled = await fixture.controller.dispatch({
      operation: "cancel",
      context_ref,
    });
    fixture.receiver.socket.answer();
    const late = await fixture.controller.dispatch({
      operation: "status",
      context_ref,
      entry_id,
    });

    // Then: local authorization is already fenced, cleanup uncertainty is explicit and lease renewal cannot preserve it.
    expect(late).toMatchObject({ ok: false, error: { code: "GRANT_GONE" } });
    expect(cancelled).toMatchObject({
      ok: true,
      cancelled: true,
      cleanup_pending: true,
    });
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
      await fixture.controller.dispatch({
        operation: "status",
        context_ref,
        entry_id,
      });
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
  let tick: (() => Promise<void>) | undefined;
  let interval = 0;
  let cancelled = false;
  const fixture = await controllerFixture("delay", undefined, undefined, {
    repeat(callback, milliseconds) {
      tick = callback;
      interval = milliseconds;
      return () => {
        cancelled = true;
      };
    },
  });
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
    let renewalRequests = 0;
    fixture.authority.issueLease = async (ref) => {
      renewalRequests++;
      const lease = await issue(ref);
      entered();
      await held;
      return lease;
    };
    expect(interval).toBe(2000);
    const renewing = tick!();
    await started;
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
    await renewing;

    // Then: the completed renewal cannot forward its stale lease, and cancellation stops future renewal work.
    expect(fixture.calls.filter((operation) => operation === "renewLease").length).toBe(before);
    expect(cancelled).toBe(true);
    await tick!();
    expect(renewalRequests).toBe(1);
  } finally {
    release?.();
    await fixture.stop();
  }
});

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
    expect(connected).toMatchObject({
      ok: false,
      error: { code: "NOT_CONNECTED" },
    });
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
    expect(connected).toMatchObject({
      ok: false,
      error: { code: "NOT_CONNECTED" },
    });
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
    await fixture.controller.dispatch({
      operation: "status",
      context_ref,
      entry_id,
    });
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
    const status = fixture.controller.dispatch({
      operation: "status",
      context_ref,
      entry_id,
    });
    await started;

    // When: shutdown fences the connection before the successful authority response resumes that call.
    const closing = fixture.controller.close();
    release();

    // Then: the earlier authorization result cannot project a live grant after the local fence.
    expect(await status).toMatchObject({
      ok: false,
      error: { code: "NOT_CONNECTED" },
    });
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
    await fixture.controller.dispatch({
      operation: "status",
      context_ref,
      entry_id,
    });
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
    const status = fixture.controller.dispatch({
      operation: "status",
      context_ref,
      entry_id,
    });
    await started;

    // When: shutdown fences the connection while the previously ready receiver receipt is in flight.
    const closing = fixture.controller.close();
    release();

    // Then: a stale positive receipt cannot expose live-grant state after the local fence.
    expect(await status).toMatchObject({
      ok: false,
      error: { code: "NOT_CONNECTED" },
    });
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
      expect(forged).toMatchObject({
        state: "revoked",
        error: { code: "GRANT_GONE" },
      });
      const secondReply = await fixture.controller.dispatch(request);
      const second = (secondReply.grants as Array<{ entry_id: string }>)[0]!.entry_id;
      fixture.receiver.socket.answer();
      expect(
        await fixture.controller.dispatch({
          operation: "status",
          context_ref,
          entry_id: second,
        }),
      ).toMatchObject({ state: "granted" });
      attacker
        .query("UPDATE credential_grant SET expires_at=? WHERE entry_id=?")
        .run(new Date(fixture.receiver.now() + 900000).toISOString(), second);
      // And: a genuine prior approval cannot have its original absolute expiry extended through metadata writes.
      expect(
        await fixture.controller.dispatch({
          operation: "status",
          context_ref,
          entry_id: second,
        }),
      ).toMatchObject({ state: "revoked", error: { code: "GRANT_GONE" } });
      for (const field of ["request_id", "proto_request_id", "website_origin"]) {
        const next = await fixture.controller.dispatch(request);
        const entry_id = (next.grants as Array<{ entry_id: string }>)[0]!.entry_id;
        fixture.receiver.socket.answer();
        expect(
          await fixture.controller.dispatch({
            operation: "status",
            context_ref,
            entry_id,
          }),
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
          await fixture.controller.dispatch({
            operation: "status",
            context_ref,
            entry_id,
          }),
        ).toMatchObject({ state: "revoked", error: { code: "GRANT_GONE" } });
      }
      const lateReply = await fixture.controller.dispatch(request);
      const lateId = (lateReply.grants as Array<{ entry_id: string }>)[0]!.entry_id;
      fixture.receiver.socket.answer();
      expect(
        await fixture.controller.dispatch({
          operation: "status",
          context_ref,
          entry_id: lateId,
        }),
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
        await fixture.controller.dispatch({
          operation: "status",
          context_ref,
          entry_id: lateId,
        }),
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
      await fixture.controller.dispatch({
        operation: "status",
        context_ref,
        entry_id,
      }),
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
    expect(expired).toMatchObject({
      state: "expired",
      error: { code: "GRANT_EXPIRED" },
    });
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
    await fixture.controller.dispatch({
      operation: "status",
      context_ref,
      entry_id,
    });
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
