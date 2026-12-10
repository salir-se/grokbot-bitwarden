import { expect, test } from "bun:test";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  createConnectionId,
  createGrantId,
  createItemRef,
  createRecipientKey,
  deriveReceiverRequestId,
  MANAGED_DISCOVERY_PROFILE,
  managedScopeDigest,
} from "@salir/gbb-common/browser";

import { buildReceiver } from "../../browser-receiver/build.ts";
import { LocalKeyAuthority } from "../../key-authority/src/authority.ts";
import { startBrowserHost } from "../src/browser-host.ts";
import type { launchChromium } from "../src/chromium-pipe.ts";

async function fixture(fillOrigins?: readonly string[]) {
  const root = await mkdtemp(join(tmpdir(), "gbb-browser-host-contract-"));
  const authority = await LocalKeyAuthority.open({
    directory: join(root, "authority"),
  });
  const extension = await buildReceiver(join(root, "extension"), {
    authority: authority.configuration,
    fillOrigins,
  });
  const receipt = JSON.parse(await readFile(join(extension, "build-receipt.json"), "utf8"));
  const profileDirectory = join(root, "profile");
  await mkdir(profileDirectory, { mode: 0o700 });
  const user_id = "owner-a",
    connection_id = createConnectionId(Date.now()),
    receiver_epoch = crypto.randomUUID();
  const recipient = await createRecipientKey();
  const offer = {
    version: 1,
    profile: "local-sealed-v1",
    user_id,
    connection_id,
    receiver_epoch,
    recipient_public_key: recipient.publicKey,
    recipient_key_hash: new Bun.CryptoHasher("sha256")
      .update(Buffer.from(recipient.publicKey, "base64"))
      .digest("hex"),
    nonce: crypto.randomUUID(),
    build_id: "receiver-local-1",
  };
  const capabilities = {
    ok: true,
    profile: "local-sealed-v1",
    build: "receiver-proof-1",
    receiver_epoch,
    initialized: true,
    ready: false,
    production: false,
    key_bootstrap: "local-sealed",
    fresh_approval_verified: false,
    fill: false,
    discovery: false,
    protocol: "agent-access-v0.11.0-classical",
    checkpoint_seq: 1,
    checkpoint_acked_seq: 0,
  };
  const calls: string[] = [];
  let respond: (command: Record<string, unknown>) => unknown = () => capabilities;
  const factory: typeof launchChromium = async () => ({
    call: async () => ({}),
    worker: async () => ({
      targetId: "private-target",
      sessionId: "private-session",
      url: "chrome-extension://fixture/worker.js",
    }),
    dispatch: async (_session, command) => {
      const value = command as Record<string, unknown>;
      calls.push(String(value.operation));
      return value.operation === "prepareEnrollment" ? { ok: true, offer } : await respond(value);
    },
    stop: async () => {},
  });
  const options = {
    extension,
    profileDirectory,
    expectedArtifactSha256: receipt.artifact_sha256,
    authorityId: authority.configuration.authority_id,
    user_id,
    connection_id,
    socket: join(root, "host.sock"),
    browserFactory: factory,
  };
  let host: Awaited<ReturnType<typeof startBrowserHost>>;
  try {
    host = await startBrowserHost(options);
  } catch (error) {
    authority.close();
    await rm(root, { recursive: true, force: true });
    throw error;
  }
  const post = (command: unknown, origin = "host") =>
    fetch("http://" + origin + "/command", {
      unix: host.connection.socket,
      method: "POST",
      headers: { authorization: "Bearer " + host.connection.token },
      body: JSON.stringify({
        host_instance_id: host.connection.host_instance_id,
        command,
      }),
    });
  const context = {
    user_id,
    connection_id,
    receiver_epoch,
    conversation_id: "conversation-a",
    agent_id: "agent-a",
    browser_id: "browser-a",
  };
  return {
    host,
    post,
    context,
    capabilities,
    options,
    calls,
    offer,
    set: (callback: typeof respond) => {
      respond = callback;
    },
    cleanup: async () => {
      await host.management.stop();
      authority.close();
      await rm(root, { recursive: true, force: true });
    },
  };
}

test("the pinned artifact covers every packaged resource and rejects extra files before Chrome starts", async () => {
  // Given: an independently pinned complete receiver artifact can start the private host.
  const f = await fixture();
  let launches = 0;
  const factory = f.options.browserFactory;
  const options = {
    ...f.options,
    browserFactory: async () => {
      launches++;
      return factory(f.options.extension, f.options.profileDirectory);
    },
  };
  try {
    await f.host.management.stop();
    const probe = join(options.extension, "probe.html");
    const original = await readFile(probe, "utf8");

    // When: a non-worker asset changes or an unapproved executable resource is added.
    await writeFile(probe, original + "<script>unapproved()</script>");
    await expect(startBrowserHost(options)).rejects.toThrow("BROWSER_HOST_UNAVAILABLE");
    await writeFile(probe, original);
    await writeFile(join(options.extension, "unapproved.js"), "throw new Error('unapproved');");
    await expect(startBrowserHost(options)).rejects.toThrow("BROWSER_HOST_UNAVAILABLE");

    // Then: the caller's complete artifact pin protects every resource before any new Chrome process.
    expect(launches).toBe(0);
  } finally {
    await f.cleanup();
  }
});

test("fill-enabled hosts refuse a reused browser profile before any website can resume old channels", async () => {
  // Given: a verified local fill artifact owns a new disposable browser profile.
  const f = await fixture(["https://login.example.test:8443"]);
  let unexpected: Awaited<ReturnType<typeof startBrowserHost>> | undefined;
  let launches = 0;
  try {
    await f.host.management.stop();
    await writeFile(
      join(f.options.profileDirectory, "existing-browser-state"),
      "previous browsing",
    );
    const factory = f.options.browserFactory;

    // When: management attempts to reuse that profile with the fill-enabled artifact.
    await expect(
      startBrowserHost({
        ...f.options,
        browserFactory: async (...args) => {
          launches++;
          return factory(...args);
        },
      }).then((host) => {
        unexpected = host;
        return host;
      }),
    ).rejects.toThrow("BROWSER_HOST_UNAVAILABLE");

    // Then: no old page, worker or connection is resumed before the pre-navigation fence exists.
    expect(launches).toBe(0);
  } finally {
    await unexpected?.management.stop();
    await f.cleanup();
  }
});

test("pending management target creation reserves its exact context and bounded capacity before Chrome responds", async () => {
  // Given: Chrome has not yet acknowledged any newly requested private target.
  const f = await fixture(["https://login.example.test:8443"]);
  let host: Awaited<ReturnType<typeof startBrowserHost>> | undefined;
  const pending: Array<() => void> = [];
  const operations: Promise<unknown>[] = [];
  let creates = 0;
  try {
    await f.host.management.stop();
    const base = await f.options.browserFactory(f.options.extension, f.options.profileDirectory);
    host = await startBrowserHost({
      ...f.options,
      browserFactory: async () => ({
        ...base,
        onEvent: () => () => {},
        call: async (method) => {
          if (method !== "Target.createTarget") return {};
          creates++;
          return new Promise((_resolve, reject) =>
            pending.push(() => reject(new Error("Owned test gate closed"))),
          );
        },
      }),
    });
    await host.management.prepareEnrollment();
    const create = (browser_id: string) =>
      host!.management
        .createFillTarget({
          context: { ...f.context, browser_id },
          url: "https://login.example.test:8443/standard",
        })
        .catch(() => undefined);

    // When: the same context races itself, followed by more distinct pending contexts than the host permits.
    operations.push(create("same-context"), create("same-context"));
    await Bun.sleep(10);
    expect(creates).toBe(1);
    for (let index = 0; index < 129; index++) operations.push(create("pending-" + index));
    await Bun.sleep(10);

    // Then: each pending context owns one reservation and rejected requests create no untracked Chrome target.
    expect(creates).toBe(128);
  } finally {
    for (const reject of pending) reject();
    await Promise.allSettled(operations);
    await host?.management.stop();
    await f.cleanup();
  }
});

test.each([
  "delayed-child",
  "loading-top",
  "changing-frames",
  "foreign-subtree",
  "missing-child",
  "wrong-owner",
  "duplicate-frame",
  "oversized-tree",
  "unsafe-selection",
])(
  "target readiness preserves the pre-input boundary for %s",
  async (scenario) => {
    // Given: Chrome owns a fresh tab, while its frame graph or receiver listeners may still be settling.
    const f = await fixture(["https://login.example.test:8443"]);
    let host: Awaited<ReturnType<typeof startBrowserHost>> | undefined;
    let listener: (event: any) => void = () => {};
    let snapshots = 0,
      childReads = 0,
      topReads = 0,
      selections = 0,
      focuses = 0,
      closes = 0;
    const inspected: number[] = [];
    const origin = "https://login.example.test:8443";
    const identity = (id: number) => ({
      ok: true,
      target: { tab_id: 1, frame_id: id - 1, document_id: "document-" + id, origin },
    });
    const child = { frame: { id: "child", url: origin + "/login", loaderId: "child-document" } };
    try {
      await f.host.management.stop();
      const base = await f.options.browserFactory(f.options.extension, f.options.profileDirectory);
      host = await startBrowserHost({
        ...f.options,
        browserFactory: async () => ({
          ...base,
          onEvent: (callback) => {
            listener = callback;
            return () => {};
          },
          call: async (method, raw, session) => {
            const value = raw as any;
            if (method === "Target.createTarget") return { targetId: "new-target" };
            if (method === "Target.attachToTarget") return { sessionId: "new-session" };
            if (method === "Runtime.enable") {
              for (const [id, frameId] of [
                [1, "top"],
                [2, "child"],
                [3, "leaf"],
              ] as const)
                listener({
                  method: "Runtime.executionContextCreated",
                  sessionId: session,
                  params: { context: { id, auxData: { isDefault: false, frameId } } },
                });
            }
            if (method === "Page.getFrameTree") {
              snapshots++;
              let children: any[] = [child];
              if (scenario === "changing-frames" && snapshots === 1) children = [];
              if (scenario === "foreign-subtree")
                children = [
                  {
                    frame: { id: "child", url: "https://other.example.test/foreign" },
                    childFrames: [{ frame: { id: "leaf", url: origin + "/leaf" } }],
                  },
                ];
              if (scenario === "duplicate-frame") children = [child, child];
              if (scenario === "oversized-tree")
                children = Array.from({ length: 32 }, (_, id) => ({
                  frame: { id: "child-" + id, url: origin + "/child" },
                }));
              return {
                frameTree: {
                  frame: { id: "top", url: origin, loaderId: "top-document" },
                  childFrames: children,
                },
              };
            }
            if (method === "Runtime.evaluate") {
              if (session !== "new-session") return { result: { value: { ok: true, tab_id: 1 } } };
              if (value.expression.includes("__gbbFocusFillTarget")) {
                focuses++;
                return { result: { value: { ok: true, focused: true } } };
              }
              const id = value.contextId;
              inspected.push(id);
              if (value.expression.includes("complete:")) {
                if (id === 2) {
                  childReads++;
                  if (
                    scenario === "missing-child" ||
                    (scenario === "delayed-child" && childReads < 3)
                  )
                    return { result: { value: null } };
                } else topReads++;
                const found = identity(id);
                if (scenario === "wrong-owner") found.target.tab_id = 2;
                return {
                  result: {
                    value: {
                      identity: found,
                      complete: scenario !== "loading-top" || topReads >= 3,
                    },
                  },
                };
              }
              return { result: { value: identity(id) } };
            }
            if (method === "Target.closeTarget") closes++;
            return {};
          },
          dispatch: async (session, command) => {
            const value = command as any;
            if (value.operation === "prepareBrowserFence") return { ok: true, fenced: true };
            if (value.operation === "selectFillTarget") {
              selections++;
              if (scenario === "unsafe-selection") return { ok: false };
              return { ok: true, target: identity(scenario === "foreign-subtree" ? 1 : 2).target };
            }
            return base.dispatch(session, command);
          },
        }),
      });
      await host.management.prepareEnrollment();

      // When: management asks for one independently verified target before requesting any credential.
      const target = host.management.createFillTarget({
        context: f.context,
        url: origin + "/login",
      });
      const refused = [
        "missing-child",
        "wrong-owner",
        "duplicate-frame",
        "oversized-tree",
        "unsafe-selection",
      ].includes(scenario);
      if (refused) await expect(target).rejects.toThrow("BROWSER_HOST_UNAVAILABLE");
      else expect((await target).origin).toBe(origin);

      // Then: incomplete or invalid evidence never causes focus, and selection refusals are never retried.
      expect(selections).toBe(refused && scenario !== "unsafe-selection" ? 0 : 1);
      expect(focuses).toBe(refused ? 0 : 1);
      expect(closes).toBe(refused ? 1 : 0);
      if (scenario === "delayed-child") expect(childReads).toBeGreaterThanOrEqual(3);
      if (scenario === "loading-top") expect(topReads).toBeGreaterThanOrEqual(3);
      if (scenario === "changing-frames") expect(snapshots).toBeGreaterThanOrEqual(4);
      if (scenario === "foreign-subtree") expect(inspected.every((id) => id === 1)).toBe(true);
    } finally {
      await host?.management.stop();
      await f.cleanup();
    }
  },
  8000,
);

test("bounded host receipts exclude unexpected secret fields and raw receiver diagnostics", async () => {
  // Given: the host authenticates the controller while its independently tested receiver port provides replies
  const f = await fixture(),
    canary = "SYNTHETIC_RECEIPT_CANARY";
  try {
    await f.host.management.prepareEnrollment();
    const entry_id = createGrantId(Date.now());
    const checkpoint = {
      enrollment_ref: crypto.randomUUID(),
      receiver_epoch: f.context.receiver_epoch,
      generation: 1,
      state_seq: 1,
      nonce: crypto.randomUUID(),
      sealed: {
        enc: Buffer.alloc(65, 1).toString("base64"),
        ciphertext: Buffer.alloc(32, 2).toString("base64"),
      },
      signature: Buffer.alloc(64).toString("base64"),
    };
    const binding = {
      user_id: f.context.user_id,
      connection_id: f.context.connection_id,
      receiver_epoch: f.context.receiver_epoch,
    };
    const commands = [
      { operation: "getCapabilities" },
      {
        operation: "beginBootstrap",
        capsule: { body: binding, signature: "test-port-only" },
        lease: { body: binding, signature: "test-port-only" },
      },
      {
        operation: "renewLease",
        lease: { body: binding, signature: "test-port-only" },
      },
      { operation: "exportCheckpoint" },
      {
        operation: "ackCheckpoint",
        ack: { body: binding, signature: "test-port-only" },
      },
      {
        operation: "beginRequest",
        context: f.context,
        website: "https://example.test",
        entry_id,
        host_intent_id: crypto.randomUUID(),
      },
      { operation: "getRequestStatus", context: f.context, entry_id },
      { operation: "cancelSubcontext", context: f.context },
    ];
    f.set((command) =>
      command.operation === "getCapabilities" || command.operation === "ackCheckpoint"
        ? { ...f.capabilities, password: canary }
        : command.operation === "beginBootstrap" || command.operation === "exportCheckpoint"
          ? { ok: true, checkpoint, password: canary }
          : command.operation === "beginRequest" || command.operation === "getRequestStatus"
            ? {
                ok: true,
                entry_id,
                state: "pending",
                receiver_epoch: f.context.receiver_epoch,
                password: canary,
              }
            : { ok: true, cancelled: 1, password: canary },
    );

    // When: ordinary commands return metadata, opaque state or unexpected diagnostic fields
    for (const command of commands) {
      const response = await f.post(command);
      expect(response.status).toBe(200);
      const reply = (await response.json()) as Record<string, unknown>;

      // Then: only the operation's bounded receipt crosses the controller socket
      expect(JSON.stringify(reply).includes(canary)).toBe(false);
      if (command.operation === "getCapabilities") expect(reply.checkpoint_seq).toBe(1);
      if (command.operation === "ackCheckpoint") {
        expect(Object.hasOwn(reply, "checkpoint_seq")).toBe(false);
        expect(Object.hasOwn(reply, "checkpoint_acked_seq")).toBe(false);
      }
    }
    f.set(() => ({ ok: false, error: { code: canary, message: canary } }));
    expect(await (await f.post({ operation: "getCapabilities" })).json()).toMatchObject({
      ok: false,
      error: { code: "FEATURE_UNAVAILABLE" },
    });
    f.set(() => {
      throw new Error(canary);
    });
    expect((await (await f.post({ operation: "getCapabilities" })).text()).includes(canary)).toBe(
      false,
    );
    f.set(() => ({ ok: true }));
    expect((await f.post({ operation: "getCapabilities" })).status).toBe(403);
  } finally {
    await f.cleanup();
  }
});

test("host ownership is immutable and revocation fences subsequent old-epoch commands before dispatch", async () => {
  // Given: a host was constructed for one user and explicitly enrolled receiver epoch
  const f = await fixture();
  try {
    await f.host.management.prepareEnrollment();
    f.options.user_id = "changed-after-construction";
    const entry_id = createGrantId(Date.now());

    // When: foreign contexts, malformed handles and an old epoch after revocation attempt ordinary work
    for (const context of [
      { ...f.context, user_id: "foreign" },
      { ...f.context, receiver_epoch: crypto.randomUUID() },
      { ...f.context, agent_id: ["agent-a"] },
    ])
      expect((await f.post({ operation: "getRequestStatus", context, entry_id })).status).toBe(403);
    f.set(() => ({ ok: false, error: { code: "GRANT_GONE" } }));
    const request = {
      operation: "beginRequest",
      context: f.context,
      website: "https://example.test",
      entry_id,
    };
    for (const fields of [
      { protocol_request_id: crypto.randomUUID() },
      { host_intent_id: "-".repeat(36) },
      { host_intent_id: [crypto.randomUUID()] },
    ])
      expect((await f.post({ ...request, ...fields })).status).toBe(403);
    expect(
      (
        await f.post({
          operation: "getRequestStatus",
          context: f.context,
          entry_id,
        })
      ).status,
    ).toBe(200);
    f.set(() => ({ ok: true, revoked: true }));
    expect(
      (
        await f.post({
          operation: "revokeSession",
          user_id: f.context.user_id,
          connection_id: f.context.connection_id,
          receiver_epoch: f.context.receiver_epoch,
        })
      ).status,
    ).toBe(200);
    const count = f.calls.length;

    // Then: only the original owner reaches the receiver and revoked epochs cannot forward new commands
    expect(
      (
        await f.post({
          operation: "getRequestStatus",
          context: f.context,
          entry_id,
        })
      ).status,
    ).toBe(403);
    expect(f.calls.length).toBe(count);
  } finally {
    await f.cleanup();
  }
});

test("controller command admission remains bounded while receiver replies are stalled", async () => {
  // Given: sixteen authenticated commands await an unresponsive receiver port
  const f = await fixture();
  const resolvers: Array<(value: unknown) => void> = [];
  try {
    f.set(() => new Promise((resolve) => resolvers.push(resolve)));
    const requests = Array.from({ length: 16 }, (_, index) =>
      f.post({ operation: "getCapabilities" }, `host${index}`),
    );
    const deadline = Date.now() + 1000;
    while (resolvers.length < 16 && Date.now() < deadline) await Bun.sleep(1);
    expect(resolvers.length).toBe(16);

    // When: another controller command arrives before any pending receipt completes
    expect((await f.post({ operation: "getCapabilities" }, "overflow")).status).toBe(429);

    // Then: the excess request is not dispatched and completing existing receipts frees capacity
    for (const resolve of resolvers) resolve(f.capabilities);
    expect((await Promise.all(requests)).every((response) => response.status === 200)).toBe(true);
    f.set(() => f.capabilities);
    expect((await f.post({ operation: "getCapabilities" })).status).toBe(200);
  } finally {
    for (const resolve of resolvers) resolve(f.capabilities);
    await f.cleanup();
  }
});

test("terminal receiver outcomes preserve only fixed state-correlated error codes", async () => {
  // Given: an enrolled browser returns classified outcomes with private diagnostics attached
  const f = await fixture();
  const diagnostic = "SYNTHETIC_PRIVATE_RECEIVER_DIAGNOSTIC";
  try {
    await f.host.management.prepareEnrollment();
    const entry_id = createGrantId();
    const command = {
      operation: "getRequestStatus",
      context: f.context,
      entry_id,
    };
    const cases = [
      ["error", "USER_CLIENT_LOCKED"],
      ["error", "PROTOCOL_ERROR"],
      ["not_found", "CREDENTIAL_NOT_FOUND"],
      ["ambiguous", "CREDENTIAL_AMBIGUOUS"],
      ["timed_out", "APPROVAL_TIMEOUT"],
      ["denied", "APPROVAL_DENIED"],
    ];

    // When: locked, invalid-protocol, not-found, ambiguous, timed-out or denied status reaches the broker
    for (const [state, code] of cases) {
      f.set(() => ({
        ok: true,
        entry_id,
        state,
        error: { code, message: diagnostic },
        password: diagnostic,
      }));
      const response = await f.post(command);

      // Then: each fixed outcome reaches the controller without arbitrary messages or credential fields
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({
        ok: true,
        entry_id,
        state,
        error: { code },
      });
    }

    // And: malformed or substituted classifications fail privately rather than changing the grant's meaning
    for (const value of [
      { state: "error" },
      { state: "not_found", error: { code: "USER_CLIENT_LOCKED" } },
      { state: "ambiguous", error: { code: diagnostic } },
      { state: "error", error: { code: ["USER_CLIENT_LOCKED"] } },
      { state: "timed_out", error: { code: "APPROVAL_DENIED" } },
      { state: "granted", error: { code: "USER_CLIENT_LOCKED" } },
    ]) {
      f.set(() => ({ ok: true, entry_id, ...value }));
      const response = await f.post(command);
      expect(response.status).toBe(403);
      expect((await response.text()).includes(diagnostic)).toBe(false);
    }
  } finally {
    await f.cleanup();
  }
});

function discoveryCommands(f: Awaited<ReturnType<typeof fixture>>) {
  const host_intent_id = crypto.randomUUID();
  const operation_id = deriveReceiverRequestId(f.context, host_intent_id);
  const body = {
    purpose: "gbb-discovery-check-v1",
    authority_id: f.options.authorityId,
    user_id: f.context.user_id,
    connection_id: f.context.connection_id,
    receiver_epoch: f.context.receiver_epoch,
    enrollment_ref: crypto.randomUUID(),
    generation: 1,
    peer_fingerprint: "a".repeat(64),
    profile: MANAGED_DISCOVERY_PROFILE,
    policy_revision: 1,
    operation: "search",
    operation_id,
    scope_digest: managedScopeDigest(f.context),
    check_nonce: crypto.randomUUID(),
    operation_expires_at: Date.now() + 5000,
  };
  return {
    operation_id,
    check: { body, signature: Buffer.alloc(64).toString("base64") },
    start: {
      operation: "startDiscovery",
      context: f.context,
      input: { query: "Work", limit: 2 },
      host_intent_id,
      policy_revision: 1,
    },
    poll: { operation: "pollDiscovery", context: f.context, operation_id },
    answer: {
      operation: "answerDiscoveryAuthorization",
      context: f.context,
      operation_id,
      authorization: { denied: "FEATURE_DISABLED" },
    },
    release: {
      operation: "beginManagedRequest",
      context: f.context,
      website: "https://example.test",
      entry_id: createGrantId(),
      item_ref: createItemRef(),
      host_intent_id,
      policy_revision: 1,
    },
  };
}

function discoveryAuthorization(check: ReturnType<typeof discoveryCommands>["check"]) {
  return {
    body: {
      ...check.body,
      purpose: "gbb-discovery-authorization-v1",
      issued_at: Date.now(),
      expires_at: check.body.operation_expires_at,
    },
    signature: check.signature,
  };
}

test("discovery broker forwards only bounded signed challenges, public item metadata and targeted release receipts", async () => {
  // Given: an enrolled local receiver and a syntax-only test port, without a claim of human approval.
  const f = await fixture();
  try {
    await f.host.management.prepareEnrollment();
    const c = discoveryCommands(f);
    const result = {
      ok: true,
      items: [{ item_ref: createItemRef(), name: "Work", hosts: ["example.test"] }],
      truncated: false,
    };
    f.set(() => ({ ok: true, operation_id: c.operation_id }));

    // When: management starts and polls a bound discovery operation through the actual private socket.
    expect(await (await f.post(c.start)).json()).toEqual({
      ok: true,
      operation_id: c.operation_id,
    });
    f.set(() => ({ ok: true, state: "pending", check: c.check }));
    expect(await (await f.post(c.poll)).json()).toEqual({
      ok: true,
      state: "pending",
      check: c.check,
    });
    f.set(() => ({ ok: true }));
    expect(await (await f.post(c.answer)).json()).toEqual({ ok: true });
    expect(
      await (await f.post({ ...c.answer, authorization: discoveryAuthorization(c.check) })).json(),
    ).toEqual({ ok: true });
    f.set(() => ({ ok: true, state: "complete", result, peer_cleanup: "not_requested" }));

    // Then: public results remain strict and a targeted request exposes only opaque receipt metadata.
    expect(await (await f.post(c.poll)).json()).toEqual({
      ok: true,
      state: "complete",
      result,
      peer_cleanup: "not_requested",
    });
    for (const reply of [
      { ok: true, state: "pending" },
      { ok: true, state: "complete", peer_cleanup: "unknown" },
      { ok: true, state: "error", code: "RATE_LIMITED", peer_cleanup: "unknown" },
    ]) {
      f.set(() => reply);
      expect(await (await f.post(c.poll)).json()).toEqual(reply);
    }
    f.set(() => ({
      ok: true,
      entry_id: c.release.entry_id,
      state: "pending",
      receiver_epoch: f.context.receiver_epoch,
      protocol_request_id: c.operation_id,
      password: "PRIVATE_BROKER_DIAGNOSTIC",
    }));
    expect(await (await f.post(c.release)).json()).toEqual({
      ok: true,
      entry_id: c.release.entry_id,
      state: "pending",
      receiver_epoch: f.context.receiver_epoch,
      protocol_request_id: c.operation_id,
    });
    f.set(() => ({ ...f.capabilities, discovery: true }));
    expect(await (await f.post({ operation: "getCapabilities" })).json()).toMatchObject({
      discovery: true,
      fresh_approval_verified: false,
      production: false,
    });
  } finally {
    await f.cleanup();
  }
});

test("malformed discovery commands never reach the receiver or open a generic control path", async () => {
  // Given: only the fixed enrolled discovery messages are admitted by the private Broker.
  const f = await fixture();
  try {
    await f.host.management.prepareEnrollment();
    const c = discoveryCommands(f);
    const before = f.calls.length;
    const authorization = discoveryAuthorization(c.check);

    // When: callers add raw fields, forge contexts, override operation IDs or use unsupported syntax.
    for (const command of [
      ...[c.start, c.poll, c.answer, c.release].map((value) => ({
        ...value,
        raw_id: "private-id",
      })),
      { ...c.start, input: { query: "*" } },
      { ...c.start, input: { query: "Work", password: "private-value" } },
      { ...c.start, input: { query: "Work", connection_id: createConnectionId() } },
      { ...c.start, policy_revision: 0 },
      { ...c.start, host_intent_id: "invalid" },
      { ...c.poll, operation_id: "invalid" },
      { ...c.poll, context: { ...f.context, receiver_epoch: crypto.randomUUID() } },
      { ...c.answer, authorization: { denied: "INTERNAL" } },
      { ...c.answer, authorization: { denied: "FEATURE_DISABLED", raw_id: "private-id" } },
      ...[
        { authority_id: crypto.randomUUID() },
        { user_id: "foreign-owner" },
        { connection_id: createConnectionId() },
        { receiver_epoch: crypto.randomUUID() },
        { operation_id: crypto.randomUUID() },
        { scope_digest: "b".repeat(64) },
        { raw_id: "private-id" },
      ].map((patch) => ({
        ...c.answer,
        authorization: { ...authorization, body: { ...authorization.body, ...patch } },
      })),
      { ...c.release, item_ref: "private-id" },
      { ...c.release, website: "https://example.test/path?private=value" },
      { ...c.release, policy_revision: 1.5 },
      { operation: "Runtime.evaluate", expression: "private-value" },
    ]) {
      const response = await f.post(command);

      // Then: a fixed refusal contains no caller values and causes no receiver dispatch.
      expect(response.status).toBe(403);
      expect(await response.text()).not.toContain("private-");
    }
    expect(f.calls.length).toBe(before);
  } finally {
    await f.cleanup();
  }
});

test("foreign challenges and malformed discovery replies fail before crossing the controller boundary", async () => {
  // Given: discovery metadata is bound to the exact operation, authority and full owner context.
  const f = await fixture();
  try {
    await f.host.management.prepareEnrollment();
    const c = discoveryCommands(f);
    const diagnostic = "PRIVATE_BROKER_DIAGNOSTIC";

    // When: the port returns a foreign challenge, raw metadata or an invalid fixed outcome.
    for (const reply of [
      ...[
        { operation_id: crypto.randomUUID() },
        { authority_id: crypto.randomUUID() },
        { scope_digest: "b".repeat(64) },
        { receiver_epoch: crypto.randomUUID() },
        { raw_id: diagnostic },
      ].map((patch) => ({
        ok: true,
        state: "pending",
        check: { ...c.check, body: { ...c.check.body, ...patch } },
      })),
      { ok: true, state: "pending", check: { ...c.check, signature: diagnostic } },
      { ok: true, state: "complete", peer_cleanup: "erased" },
      { ok: true, state: "error", code: diagnostic, peer_cleanup: "unknown" },
      {
        ok: true,
        state: "complete",
        peer_cleanup: "unknown",
        result: {
          ok: true,
          items: [
            {
              item_ref: createItemRef(),
              name: "Work",
              hosts: ["example.test"],
              raw_id: diagnostic,
            },
          ],
          truncated: false,
        },
      },
    ]) {
      f.set(() => reply);
      const response = await f.post(c.poll);

      // Then: neither a substituted operation nor credential-shaped extras become ordinary output.
      expect(response.status).toBe(403);
      expect(await response.text()).not.toContain(diagnostic);
    }
    f.set(() => ({ ok: true, operation_id: crypto.randomUUID() }));
    expect((await f.post(c.start)).status).toBe(403);
    for (const patch of [
      { protocol_request_id: crypto.randomUUID() },
      { receiver_epoch: crypto.randomUUID() },
      { entry_id: createGrantId() },
      { state: "granted" },
    ]) {
      f.set(() => ({
        ok: true,
        entry_id: c.release.entry_id,
        state: "pending",
        receiver_epoch: f.context.receiver_epoch,
        protocol_request_id: c.operation_id,
        ...patch,
      }));
      expect((await f.post(c.release)).status).toBe(403);
    }
  } finally {
    await f.cleanup();
  }
});
