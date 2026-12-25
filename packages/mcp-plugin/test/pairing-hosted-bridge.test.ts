import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";

import {
  createRecipientKey,
  extensionReceiverFingerprint,
  publicSigningKey,
  SecretBytes,
} from "@salir/gbb-common/browser";

import { HOSTED_CHANNEL } from "../../common/src/hosted-delivery.ts";
import mcpWorker, { type McpPluginEnv } from "../src/index.ts";
import {
  INITIAL_PAIRING_TTL_MS,
  PAIRING_INTERNAL_HEADER,
  PAIRING_ORIGIN,
  PairingRoom,
  type PairingRuntime,
  PairingSessionDurableObject,
  type PairingSocket,
  reconstructStoredRoom,
  SESSION_STORAGE_PREFIX,
} from "../src/pairing-room.ts";
import type { PairingPushPort } from "../src/push.ts";
import { syntheticSubscription } from "./fixtures/push-subscription.ts";

const EXTENSION_ORIGIN = "chrome-extension://" + "a".repeat(32);
const WEBSITE = "https://example.com";
class Socket implements PairingSocket {
  readyState = 1;
  attachment: unknown = null;
  frames: any[] = [];
  onSend: (frame: any) => void = () => {};
  send(raw: string) {
    const value = JSON.parse(raw);
    this.frames.push(value);
    this.onSend(value);
  }
  close() {
    this.readyState = 3;
  }
  serializeAttachment(value: unknown) {
    this.attachment = structuredClone(value);
  }
  deserializeAttachment() {
    return this.attachment;
  }
  last(kind: string) {
    return this.frames.findLast((frame) => frame.kind === kind || frame.type === kind);
  }
}
class Runtime implements PairingRuntime {
  records = new Map<string, any>();
  live: Socket[] = [];
  alarm: number | null = null;
  storage = {
    get: async (key: string) => structuredClone(this.records.get(key)),
    put: async (key: string, value: unknown) => {
      this.records.set(key, structuredClone(value));
    },
    delete: async (key: string) => {
      this.records.delete(key);
    },
    getAlarm: async () => this.alarm,
    setAlarm: async (value: number) => {
      this.alarm = value;
    },
    deleteAlarm: async () => {
      this.alarm = null;
    },
  };
  sockets() {
    return this.live;
  }
  accept(socket: PairingSocket) {
    this.live.push(socket as Socket);
  }
}
function harness(
  hosted = true,
  push?: PairingPushPort,
  routine?: import("../src/routine-webhook.ts").RoutineWebhook,
) {
  let now = 1_800_000_000_000;
  const runtime = new Runtime();
  const db = new Database(":memory:");
  Object.assign(runtime.storage, {
    sql: { exec: (query: string, ...args: (string | number)[]) => db.query(query).all(...args) },
  });
  let opened: Socket | null = null;
  let randomState = 0x9e3779b9;
  const room = new PairingRoom(runtime, {
    hosted,
    ...(push ? { push } : {}),
    ...(routine ? { routine } : {}),
    now: () => now,
    random: (size) => {
      const bytes = new Uint8Array(size);
      for (let i = 0; i < size; i++) {
        randomState ^= randomState << 13;
        randomState ^= randomState >>> 17;
        randomState ^= randomState << 5;
        bytes[i] = randomState & 255;
      }
      return bytes;
    },
    webSocketPair: () => {
      opened = new Socket();
      return { 0: new Socket(), 1: opened };
    },
  });
  const request = (path: string, init: RequestInit = {}) =>
    room.handle(new Request(PAIRING_ORIGIN + path, init));
  const internal = async (
    action: string,
    body: Record<string, unknown>,
    headers: Record<string, string> = { [PAIRING_INTERNAL_HEADER]: "worker" },
  ) =>
    request("/pair/internal/hosted", {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify({ action, ...body }),
    });
  const send = (socket: Socket, value: unknown) =>
    room.webSocketMessage(socket, JSON.stringify(value));
  const open = async (path: string, headers: Record<string, string>) => {
    opened = null;
    const response = await request(path, { headers: { upgrade: "websocket", ...headers } });
    return { response, socket: opened as Socket | null };
  };
  const owner = async (finishBinding = true) => {
    const bootstrap = await request("/pair/bootstrap", { method: "POST" });
    const attempt = (await bootstrap.json()) as { pageUrl: string; connection: string };
    const claim = await room.handle(new Request(attempt.pageUrl));
    const path = new URL(claim.headers.get("location")!).pathname;
    const cookie = claim.headers.get("set-cookie")!.split(";")[0]!;
    const { response, socket } = await open(path + "/ws", { origin: PAIRING_ORIGIN, cookie });
    if (response.status !== 101 || !socket) throw new Error("FIXTURE_OWNER_UNAVAILABLE");
    await send(socket, { type: "unlocked", account: { label: "Owner" } });
    await send(socket, { type: "bind" });
    const challenge = socket.last("state")?.challenge;
    const code = challenge?.code;
    if (finishBinding) {
      const confirm = await request("/pair/internal/confirm", {
        method: "POST",
        headers: { [PAIRING_INTERNAL_HEADER]: "worker", "content-type": "application/json" },
        body: JSON.stringify({ connection: attempt.connection, code }),
      });
      if (((await confirm.json()) as { bound: boolean }).bound !== true)
        throw new Error("FIXTURE_BIND_UNAVAILABLE");
    }
    return {
      socket,
      path,
      cookie,
      connection: attempt.connection,
      code,
      confirmationId: challenge?.id,
    };
  };
  const receiver = async (connection: string, ownerSocket: Socket) => {
    const invite = (await (await internal("pair", { connection })).json()) as {
      invitation: string;
    };
    const { response, socket } = await open("/pair/receiver", { origin: EXTENSION_ORIGIN });
    if (response.status !== 101 || !socket) throw new Error("FIXTURE_RECEIVER_UNAVAILABLE");
    const key = await createRecipientKey();
    const offer = {
      version: 1 as const,
      receiver_epoch: crypto.randomUUID(),
      recipient_public_key: key.publicKey,
    };
    const fingerprint = extensionReceiverFingerprint(offer);
    await send(socket, {
      channel: HOSTED_CHANNEL,
      kind: "receiver.hello",
      version: "0.2.0",
      invitation: invite.invitation,
      offer,
    });
    await send(ownerSocket, {
      channel: HOSTED_CHANNEL,
      kind: "receiver.approve",
      accountRevision: 0,
      fingerprint,
    });
    await send(socket, {
      channel: HOSTED_CHANNEL,
      kind: "receiver.confirm",
      accountRevision: 0,
      fingerprint,
    });
    return { socket, offer, fingerprint };
  };
  const source = async (socket: Socket) => {
    const seed = SecretBytes.fromBytes(new Uint8Array(32).fill(37));
    const value = { generation: crypto.randomUUID(), signing_key: publicSigningKey(seed) };
    await send(socket, {
      channel: HOSTED_CHANNEL,
      kind: "source.open",
      accountRevision: 0,
      source: value,
    });
    seed.zeroize();
    return value;
  };
  const discover = async (connection: string, socket: Socket) => {
    const discovery = {
      discovery_id: crypto.randomUUID(),
      top_origin: WEBSITE,
      expires_at_ms: now + 30_000,
      frames: [
        {
          frame_handle: crypto.randomUUID(),
          origin_chain: [WEBSITE],
          fields: [
            {
              field_handle: crypto.randomUUID(),
              form_handle: null,
              ordinal: 1,
              kind: "password",
              role_hints: ["password"],
            },
          ],
        },
      ],
    };
    let responseTask: Promise<void> | undefined;
    socket.onSend = (frame) => {
      if (frame.kind === "discover")
        responseTask = send(socket, {
          channel: HOSTED_CHANNEL,
          kind: "receiver.reply",
          accountRevision: 0,
          id: frame.id,
          result: {
            candidates: [
              {
                discovery,
                target: { tab_id: 7, frame_id: 0, document_id: "actual-document", origin: WEBSITE },
              },
            ],
          },
        });
    };
    const result = await internal("fields", { connection, website: WEBSITE });
    await responseTask;
    socket.onSend = () => {};
    return {
      result,
      selection: {
        discovery_id: discovery.discovery_id,
        frame_handle: discovery.frames[0]!.frame_handle,
        fields: [{ field_handle: discovery.frames[0]!.fields[0]!.field_handle, role: "password" }],
      },
    };
  };
  return {
    room,
    runtime,
    request,
    internal,
    send,
    open,
    owner,
    receiver,
    source,
    discover,
    advance: (ms: number) => {
      now += ms;
    },
    now: () => now,
  };
}

test("hosted receiver admission requires extension origin and staging opt-in", async () => {
  // Given: the default disabled room and a staging-enabled room.
  const disabled = harness(false),
    enabled = harness();
  // When: ordinary browser origins, invalid extension origins and wrong methods attempt admission.
  expect(
    (await disabled.open("/pair/receiver", { origin: EXTENSION_ORIGIN })).response.status,
  ).toBe(404);
  for (const origin of [
    PAIRING_ORIGIN,
    "chrome-extension://" + "q".repeat(32),
    EXTENSION_ORIGIN + "/",
    "null",
  ])
    expect((await enabled.open("/pair/receiver", { origin })).response.status).toBe(404);
  expect(
    (
      await enabled.request("/pair/receiver", {
        method: "POST",
        headers: { upgrade: "websocket", origin: EXTENSION_ORIGIN },
      })
    ).status,
  ).toBe(404);
  expect(
    (await enabled.open("/pair/receiver?invitation=forbidden", { origin: EXTENSION_ORIGIN }))
      .response.status,
  ).toBe(400);
  // Then: only the fixed route with an extension origin is admitted with a separate socket role.
  const { response, socket } = await enabled.open("/pair/receiver", { origin: EXTENSION_ORIGIN });
  expect(response.status).toBe(101);
  expect(socket?.attachment).toMatchObject({ role: "hosted-receiver-pending" });
  expect((socket?.attachment as any).sessionId).toBeUndefined();
});

test("unclaimed receiver sockets schedule their admission deadline without legacy room state", async () => {
  // Given: a staging-enabled room with no owner session or bootstrap.
  const h = harness();
  // When: an extension opens a receiver socket but has not presented an invitation.
  const { socket } = await h.open("/pair/receiver", { origin: EXTENSION_ORIGIN });
  // Then: an alarm is scheduled so idle receiver sockets do not remain indefinitely.
  expect(h.runtime.alarm).toBe(h.now() + 5_000);
  h.advance(5_000);
  await h.room.alarm();
  expect(socket?.readyState).toBe(3);
});

test("hosted internal routes reject public callers and unsupported payload modes", async () => {
  // Given: a staging-enabled room and a real bound owner connection.
  const h = harness();
  const owner = await h.owner();
  // When: callers omit the internal boundary or submit unsupported fill modes and fields.
  expect((await h.internal("pair", { connection: owner.connection }, {})).status).toBe(404);
  expect(
    (await h.request("/pair/internal/hosted", { headers: { [PAIRING_INTERNAL_HEADER]: "worker" } }))
      .status,
  ).toBe(404);
  for (const extra of [
    { mode: "passkey" },
    { mode: "password", selection: {} },
    { mode: "password", password: "must-not-reflect" },
  ]) {
    const response = await h.internal("fill", {
      connection: owner.connection,
      website: WEBSITE,
      idempotency_key: crypto.randomUUID(),
      ...extra,
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ state: "unavailable" });
  }
  // Then: valid pairing remains available and responses forbid caching.
  const valid = await h.internal("pair", { connection: owner.connection });
  expect(((await valid.json()) as any).state).toBe("waiting_browser");
  expect(valid.headers.get("cache-control")).toContain("no-store");
});

test("the public worker strips forged room authentication before forwarding hosted requests", async () => {
  // Given: the public Worker attached to the real staging-enabled room.
  const h = harness();
  const owner = await h.owner();
  let forwarded: Request | undefined;
  const env = {
    APP_ENV: "staging",
    PAIRING_SESSIONS: {
      idFromName: () => "room",
      get: () => ({
        fetch: (request: Request) => {
          forwarded = request;
          return h.room.handle(request);
        },
      }),
    },
  } as unknown as McpPluginEnv;
  // When: a public caller forges the internal authorization marker.
  const response = await mcpWorker.fetch(
    new Request(PAIRING_ORIGIN + "/pair/internal/hosted", {
      method: "POST",
      headers: { [PAIRING_INTERNAL_HEADER]: "worker", "content-type": "application/json" },
      body: JSON.stringify({ action: "pair", connection: owner.connection }),
    }),
    env,
  );
  // Then: the marker is removed and the room refuses the command.
  expect(forwarded?.headers.has(PAIRING_INTERNAL_HEADER)).toBe(false);
  expect(response.status).toBe(404);
});

test("paired receivers cannot count as owner pages or keep vault access live", async () => {
  // Given: a bound owner and a receiver confirmed through the actual room channel bridge.
  const h = harness();
  const owner = await h.owner();
  const recipient = await h.receiver(owner.connection, owner.socket);
  await h.source(owner.socket);
  // When: the only owner page closes while the extension stays connected.
  owner.socket.close();
  await h.room.webSocketClose(owner.socket);
  const status = await h.request("/pair/internal/status", {
    method: "POST",
    headers: { [PAIRING_INTERNAL_HEADER]: "worker", "content-type": "application/json" },
    body: JSON.stringify({ connection: owner.connection }),
  });
  // Then: the receiver is paired but cannot impersonate an unlocked source or an owner copy.
  expect(await status.json()).toEqual({ state: "suspended" });
  expect(recipient.socket.last("receiver.context")?.source).toBeNull();
  expect(recipient.socket.readyState).toBe(1);
  expect((recipient.socket.attachment as any).sessionId).toBeUndefined();
});

test("locking the owner suspends real room status and preserves only undecided hosted intent", async () => {
  // Given: a bound connection with a paired receiver, live source and fresh field metadata.
  const h = harness();
  const owner = await h.owner();
  const recipient = await h.receiver(owner.connection, owner.socket);
  const source = await h.source(owner.socket);
  await h.discover(owner.connection, recipient.socket);
  const command = {
    connection: owner.connection,
    website: WEBSITE,
    mode: "password",
    idempotency_key: crypto.randomUUID(),
  };
  const pending = (await (await h.internal("fill", command)).json()) as any;
  // When: the owner locks Bitwarden using the normal page protocol.
  await h.send(owner.socket, { type: "lock" });
  await h.send(owner.socket, { type: "poll" });
  // Then: source identity is revoked, receiver pairing survives and the intent remains pending.
  expect(owner.socket.last("state").state).toBe("suspended");
  expect(owner.socket.last("state").openPages).toBe(1);
  expect(recipient.socket.last("receiver.context").source).toBeNull();
  expect(((await (await h.internal("fill", command)).json()) as any).state).toBe("pending");
  const row = reconstructStoredRoom(h.runtime.records);
  const session = Object.values(row.sessions)[0] as any;
  expect(session.requests.find((value: any) => value.id === pending.request_id)).toMatchObject({
    state: "pending",
    hosted: true,
  });
  // And: unlocking a source cannot restore its retired generation.
  await h.send(owner.socket, { type: "unlocked", account: { label: "Owner" } });
  await h.send(owner.socket, {
    channel: HOSTED_CHANNEL,
    kind: "source.open",
    accountRevision: 0,
    source,
  });
  expect(recipient.socket.last("receiver.context").source).toBeNull();
});

test("account disconnect revokes receiver pairing and restarts the page pairing deadline", async () => {
  // Given: a connected owner and a confirmed recipient.
  const h = harness();
  const owner = await h.owner();
  const recipient = await h.receiver(owner.connection, owner.socket);
  await h.source(owner.socket);
  // When: the user disconnects the Bitwarden account on the access page.
  await h.send(owner.socket, { type: "account.disconnect" });
  // Then: the account revision advances, recipient closes and page lifetime restarts.
  const state = owner.socket.last("state");
  expect(state.state).toBe("opened");
  expect(state.accountRevision).toBe(1);
  expect(state.pairingExpiresInMs).toBe(INITIAL_PAIRING_TTL_MS);
  expect(recipient.socket.readyState).toBe(3);
  expect(recipient.socket.last("revoke")).toBeDefined();
  expect(
    ((await (await h.internal("pair", { connection: owner.connection })).json()) as any).state,
  ).toBe("unavailable");
});

test("legacy policy allowances and legacy approval buttons cannot approve hosted release", async () => {
  // Given: an owner whose legacy policy permits every ordinary login request.
  const h = harness();
  const owner = await h.owner();
  const recipient = await h.receiver(owner.connection, owner.socket);
  await h.source(owner.socket);
  await h.send(owner.socket, { type: "policy.set", mode: "allow_all_until_disconnect" });
  await h.discover(owner.connection, recipient.socket);
  const command = {
    connection: owner.connection,
    website: WEBSITE,
    mode: "password",
    idempotency_key: crypto.randomUUID(),
  };
  const pending = (await (await h.internal("fill", command)).json()) as any;
  // When: an old UI sends its legacy approve decision for the hosted request.
  await h.send(owner.socket, {
    type: "request.decide",
    id: pending.request_id,
    decision: "approve",
  });
  // Then: the operation still needs fresh owner-local consent on the hosted channel.
  expect(pending.state).toBe("pending");
  expect(((await (await h.internal("fill", command)).json()) as any).state).toBe("pending");
  expect(
    recipient.socket.frames.some((frame) => frame.kind === "prepare" || frame.kind === "deliver"),
  ).toBe(false);
});

test("hosted invitation creation advances a later legacy alarm", async () => {
  // Given: an established connection whose earlier bootstrap claim no longer sets an earlier deadline.
  const h = harness();
  const owner = await h.owner();
  h.advance(60_000);
  await h.room.alarm();
  expect(h.runtime.alarm!).toBeGreaterThan(h.now() + 120_000);
  // When: an agent requests a fresh receiver invitation.
  const result = (await (await h.internal("pair", { connection: owner.connection })).json()) as any;
  // Then: the alarm includes that invitation's absolute expiry rather than its old idle deadline.
  expect(result.state).toBe("waiting_browser");
  expect(h.runtime.alarm!).toBeLessThanOrEqual(result.expires_at_ms);
});

test("committing hosted fill advances the room alarm to the short input lease", async () => {
  // Given: a receiver and approved intent whose user decision arrived after older alarms aged away.
  const h = harness();
  const owner = await h.owner();
  const recipient = await h.receiver(owner.connection, owner.socket);
  await h.source(owner.socket);
  await h.discover(owner.connection, recipient.socket);
  const command = {
    connection: owner.connection,
    website: WEBSITE,
    mode: "password",
    idempotency_key: crypto.randomUUID(),
  };
  await h.internal("fill", command);
  h.advance(60_000);
  await h.room.alarm();
  // The open page keeps its heartbeat through that minute; its latest poll keeps the lease live.
  await h.send(owner.socket, { type: "poll" });
  await h.send(owner.socket, {
    channel: HOSTED_CHANNEL,
    kind: "fill.ready",
    accountRevision: 0,
    operation_id: command.idempotency_key,
  });
  const discovered = await h.discover(owner.connection, recipient.socket);
  // When: the agent commits explicit fresh handles.
  const outcome = (await (
    await h.internal("fill", { ...command, selection: discovered.selection })
  ).json()) as any;
  // Then: the short delivery lease is scheduled and expiry refuses input.
  expect(outcome.state).toBe("preparing");
  expect(h.runtime.alarm!).toBeLessThanOrEqual(h.now() + 5_000);
  h.advance(5_000);
  await h.room.alarm();
  expect(((await (await h.internal("fill", command)).json()) as any).state).toBe("refused");
});

test("hosted fill readiness is refused after the page lease expires and accepted after a fresh heartbeat", async () => {
  // Given: a paired receiver, an open source and one undecided hosted request
  const h = harness();
  const owner = await h.owner();
  const recipient = await h.receiver(owner.connection, owner.socket);
  await h.source(owner.socket);
  await h.discover(owner.connection, recipient.socket);
  const command = {
    connection: owner.connection,
    website: WEBSITE,
    mode: "password",
    idempotency_key: crypto.randomUUID(),
  };
  await h.internal("fill", command);
  await h.send(owner.socket, { type: "poll" });
  const ready = {
    channel: HOSTED_CHANNEL,
    kind: "fill.ready",
    accountRevision: 0,
    operation_id: command.idempotency_key,
  };

  // When: the owner allows the fill 5001 ms after the page's last heartbeat
  h.advance(5_001);
  await h.send(owner.socket, ready);

  // Then: the fill is still pending and real status shows suspended
  expect(((await (await h.internal("fill", command)).json()) as any).state).toBe("pending");
  const status = await h.request("/pair/internal/status", {
    method: "POST",
    headers: { [PAIRING_INTERNAL_HEADER]: "worker", "content-type": "application/json" },
    body: JSON.stringify({ connection: owner.connection }),
  });
  expect(((await status.json()) as { state: string }).state).toBe("suspended");

  // And: after a fresh heartbeat the same decision is accepted
  await h.send(owner.socket, { type: "poll" });
  await h.send(owner.socket, ready);
  expect(((await (await h.internal("fill", command)).json()) as any).state).toBe("ready");
});

test("the real Durable Object enables hosted routes only in staging", async () => {
  // Given: the actual Durable Object constructor with deployment environment inputs.
  for (const environment of [undefined, "production", "development", "staging"]) {
    const runtime = new Runtime();
    const object = new PairingSessionDurableObject(
      {
        storage: runtime.storage,
        getWebSockets: () => runtime.live,
        acceptWebSocket: (socket) => runtime.accept(socket as PairingSocket),
      },
      environment ? { APP_ENV: environment } : undefined,
    );
    // When: the Worker issues an internal hosted command.
    const response = await object.fetch(
      new Request(PAIRING_ORIGIN + "/pair/internal/hosted", {
        method: "POST",
        headers: { [PAIRING_INTERNAL_HEADER]: "worker", "content-type": "application/json" },
        body: JSON.stringify({ action: "pair", connection: "c.abcdefghijklmnopqrstuv" }),
      }),
    );
    // Then: only staging recognizes the command, and an unknown connection still has no authority.
    expect(response.status).toBe(environment === "staging" ? 200 : 404);
    if (environment === "staging") expect(await response.json()).toEqual({ state: "unavailable" });
  }
});

test("a password request wakes a subscribed suspended phone once and waits for approval", async () => {
  // Given: a paired phone with notifications enabled stops sending heartbeats
  const pushes: { ttl: number; current: boolean; informational: boolean }[] = [];
  const h = harness(true, {
    publicKey: "synthetic-public-vapid-key",
    async send(_subscription, _intent, ttl, current, metadata) {
      pushes.push({ ttl, current: current?.() === true, informational: !!metadata?.informational });
      return { outcome: "accepted", status: 201 };
    },
  });
  const owner = await h.owner();
  const { connection, socket } = owner;
  const receiver = await h.receiver(connection, socket);
  await h.source(socket);
  const subscribed = await h.request(owner.path + "/notifications", {
    method: "POST",
    headers: { origin: PAIRING_ORIGIN, cookie: owner.cookie, "content-type": "application/json" },
    body: JSON.stringify({ accountRevision: 0, subscription: await syntheticSubscription() }),
  });
  expect(subscribed.status).toBe(200);
  h.advance(5_001);

  // When: Grok Bot checks status and discovers a password field on the paired receiver
  const status = await h.request("/pair/internal/status", {
    method: "POST",
    headers: { [PAIRING_INTERNAL_HEADER]: "worker", "content-type": "application/json" },
    body: JSON.stringify({ connection }),
  });
  expect(await status.json()).toEqual({ state: "suspended" });
  await h.discover(connection, receiver.socket);
  expect(pushes).toHaveLength(0);

  // Then: requesting a password without an account sends one decision notification
  const command = {
    connection,
    website: WEBSITE,
    mode: "password",
    idempotency_key: crypto.randomUUID(),
  };
  const request = async () => (await h.internal("fill", command)).json();
  const first = await request();
  expect(first).toMatchObject({ state: "pending", fields_filled: [] });
  expect(pushes).toEqual([{ ttl: 180, current: true, informational: false }]);

  // And: polling cannot notify twice or release credentials while the phone sleeps
  expect(await request()).toEqual(first);
  expect(pushes).toHaveLength(1);
});

test("a locked but bound room still accepts a bounded undecided hosted request", async () => {
  // Given: a confirmed recipient and a bound connection that is now locked, without push configured.
  const h = harness();
  const owner = await h.owner();
  const recipient = await h.receiver(owner.connection, owner.socket);
  await h.send(owner.socket, { type: "lock" });
  await h.discover(owner.connection, recipient.socket);
  // When: the agent asks for a password while the owner source is unavailable.
  const command = {
    connection: owner.connection,
    website: WEBSITE,
    mode: "password",
    idempotency_key: crypto.randomUUID(),
  };
  const response = await h.internal("fill", command);
  const pending = (await response.json()) as any;
  // Then: the request waits for the owner and never claims active source delivery.
  expect(pending.state).toBe("pending");
  expect(recipient.socket.last("receiver.context").source).toBeNull();
  expect(owner.socket.last("state").state).toBe("suspended");
  expect(owner.socket.last("state").hostedRequestIds).toContain(pending.request_id);
});

test("a receiver cannot send owner commands across its role boundary", async () => {
  // Given: a confirmed recipient and live owner source.
  const h = harness();
  const owner = await h.owner();
  const recipient = await h.receiver(owner.connection, owner.socket);
  await h.source(owner.socket);
  // When: the receiver sends the owner's account disconnect protocol.
  await h.send(recipient.socket, { type: "account.disconnect" });
  // Then: its protocol violation closes that receiver while the owner's account stays bound.
  expect(recipient.socket.readyState).toBe(3);
  await h.send(owner.socket, { type: "poll" });
  expect(owner.socket.last("state").state).toBe("active");
  expect(owner.socket.last("state").accountRevision).toBe(0);
});

test("only accepted six-digit confirmation creates one durable enrollment grant", async () => {
  // Given: an unlocked owner displaying a fresh code but not yet bound.
  const h = harness();
  const owner = await h.owner(false);
  const confirm = (code: string) =>
    h.request("/pair/internal/confirm", {
      method: "POST",
      headers: { [PAIRING_INTERNAL_HEADER]: "worker", "content-type": "application/json" },
      body: JSON.stringify({ connection: owner.connection, code }),
    });
  const stored = () =>
    Object.values(reconstructStoredRoom(h.runtime.records).sessions).find(
      (session: any) => session.connectionHandle === owner.connection,
    ) as any;
  // When: a wrong code is refused, followed by the right code and an attempted replay.
  const wrong = owner.code === "000000" ? "111111" : "000000";
  expect(await (await confirm(wrong)).json()).toEqual({ bound: false });
  expect(stored().enrollmentGrant ?? null).toBeNull();
  h.advance(119_000);
  expect(await (await confirm(owner.code)).json()).toEqual({ bound: true });
  const grant = structuredClone(stored().enrollmentGrant);
  expect(grant).toMatchObject({
    connection: owner.connection,
    account_revision: 0,
    issued_at_ms: h.now(),
    expires_at_ms: h.now() + 120_000,
  });
  expect(grant.confirmation_id).toHaveLength(22);
  expect(await (await confirm(owner.code)).json()).toEqual({ bound: false });
  // Then: unlock and replay cannot rotate or extend the successful code's grant.
  await h.send(owner.socket, { type: "lock" });
  await h.send(owner.socket, { type: "unlocked", account: { label: "Owner" } });
  expect(stored().enrollmentGrant).toEqual(grant);
  await h.send(owner.socket, { type: "account.disconnect" });
  expect(stored().enrollmentGrant).toBeNull();
});

test("legacy bound room storage cannot mint replacement enrollment authority", async () => {
  // Given: an otherwise bound legacy room with no code-authorized grant.
  const h = harness();
  const owner = await h.owner();
  const stored = reconstructStoredRoom(h.runtime.records);
  for (const session of Object.values(stored.sessions) as any[]) delete session.enrollmentGrant;
  const restored = new PairingRoom(h.runtime, { hosted: true, now: h.now });
  // When: a fresh actor processes a receiver pairing command.
  const response = await restored.handle(
    new Request(PAIRING_ORIGIN + "/pair/internal/hosted", {
      method: "POST",
      headers: { [PAIRING_INTERNAL_HEADER]: "worker", "content-type": "application/json" },
      body: JSON.stringify({ action: "pair", connection: owner.connection }),
    }),
  );
  // Then: legacy active state cannot substitute for a freshly accepted code.
  expect(await response.json()).toEqual({ state: "confirmation_required" });
});

test("confirmation storage must commit before it can authorize browser enrollment", async () => {
  // Given: an owner code whose successful confirmation is waiting on storage.
  const h = harness();
  const owner = await h.owner(false);
  let release!: () => void;
  let reached!: () => void;
  const waiting = new Promise<void>((resolve) => {
    reached = resolve;
  });
  const resume = new Promise<void>((resolve) => {
    release = resolve;
  });
  const put = h.runtime.storage.put;
  let paused = false;
  h.runtime.storage.put = async (key, value: any) => {
    if (!paused && key.startsWith(SESSION_STORAGE_PREFIX) && value?.enrollmentGrant) {
      paused = true;
      reached();
      await resume;
    }
    await put(key, value);
  };
  const confirming = h.request("/pair/internal/confirm", {
    method: "POST",
    headers: { [PAIRING_INTERNAL_HEADER]: "worker", "content-type": "application/json" },
    body: JSON.stringify({ connection: owner.connection, code: owner.code }),
  });
  await waiting;
  // When: pairing is requested before that commit acknowledges.
  expect(await (await h.internal("pair", { connection: owner.connection })).json()).toEqual({
    state: "confirmation_required",
  });
  release();
  expect(await (await confirming).json()).toEqual({ bound: true });
  // Then: the committed grant restores after hibernation with its original absolute deadline.
  const restored = new PairingRoom(h.runtime, { hosted: true, now: h.now });
  const response = await restored.handle(
    new Request(PAIRING_ORIGIN + "/pair/internal/hosted", {
      method: "POST",
      headers: { [PAIRING_INTERNAL_HEADER]: "worker", "content-type": "application/json" },
      body: JSON.stringify({ action: "pair", connection: owner.connection }),
    }),
  );
  expect(await response.json()).toMatchObject({
    state: "waiting_browser",
    expires_at_ms: h.now() + 120_000,
  });
});

test("account reset during confirmation commit cannot leave enrollment authority behind", async () => {
  // Given: a correct owner code whose commit is paused before persistence.
  const h = harness();
  const owner = await h.owner(false);
  let release!: () => void;
  let reached!: () => void;
  const waiting = new Promise<void>((resolve) => {
    reached = resolve;
  });
  const resume = new Promise<void>((resolve) => {
    release = resolve;
  });
  const put = h.runtime.storage.put;
  let paused = false;
  h.runtime.storage.put = async (key, value: any) => {
    if (!paused && key.startsWith(SESSION_STORAGE_PREFIX) && value?.enrollmentGrant) {
      paused = true;
      reached();
      await resume;
    }
    await put(key, value);
  };
  const confirming = h.request("/pair/internal/confirm", {
    method: "POST",
    headers: { [PAIRING_INTERNAL_HEADER]: "worker", "content-type": "application/json" },
    body: JSON.stringify({ connection: owner.connection, code: owner.code }),
  });
  await waiting;
  // When: the owner disconnects the account before the stale write completes.
  await h.send(owner.socket, { type: "account.disconnect" });
  release();
  // Then: confirmation fails and the durable latest revision retains no old grant.
  expect(await (await confirming).json()).toEqual({ bound: false });
  const stored = Object.values(reconstructStoredRoom(h.runtime.records).sessions)[0] as any;
  expect(stored.accountRevision).toBe(1);
  expect(stored.enrollmentGrant).toBeNull();
});

for (const olderWrite of ["complete", "fail"] as const)
  for (const newerCommitted of [false, true])
    test(`older confirmation ${olderWrite} preserves a newer ${newerCommitted ? "committed" : "pending"} code grant`, async () => {
      // Given: two successive ceremonies on the same session, each with a separately paused commit.
      const h = harness();
      const owner = await h.owner(false);
      const gate = () => {
        let release!: () => void, reached!: () => void;
        const waiting = new Promise<void>((resolve) => {
          reached = resolve;
        });
        const resume = new Promise<void>((resolve) => {
          release = resolve;
        });
        return { release, reached, waiting, resume };
      };
      const a = gate(),
        b = gate();
      const seen = new Set<number>();
      const put = h.runtime.storage.put;
      h.runtime.storage.put = async (key, value: any) => {
        const session = key.startsWith(SESSION_STORAGE_PREFIX) ? (value as any) : null;
        const revision = session?.enrollmentGrant?.account_revision;
        if ((revision === 0 || revision === 1) && !seen.has(revision)) {
          seen.add(revision);
          const pause = revision === 0 ? a : b;
          pause.reached();
          await pause.resume;
          if (revision === 0 && olderWrite === "fail")
            throw new Error("SYNTHETIC_OLDER_COMMIT_FAILURE");
        }
        await put(key, value);
      };
      const confirm = (code: string) =>
        h
          .request("/pair/internal/confirm", {
            method: "POST",
            headers: { [PAIRING_INTERNAL_HEADER]: "worker", "content-type": "application/json" },
            body: JSON.stringify({ connection: owner.connection, code }),
          })
          .then((response) => response.json())
          .catch(() => ({ failed: true }));
      const first = confirm(owner.code);
      await a.waiting;
      await h.send(owner.socket, { type: "account.disconnect" });
      await h.send(owner.socket, {
        type: "unlocked",
        accountRevision: 1,
        account: { label: "Owner" },
      });
      await h.send(owner.socket, { type: "bind", accountRevision: 1 });
      const nextCode = owner.socket.last("state").challenge.code;
      const second = confirm(nextCode);
      await b.waiting;
      // When: the old commit settles while the newer ceremony is still waiting.
      let secondResult: any;
      if (newerCommitted) {
        b.release();
        secondResult = await second;
      }
      a.release();
      await first;
      const early = await (await h.internal("pair", { connection: owner.connection })).json();
      const durableWhilePending = structuredClone(
        Object.values(reconstructStoredRoom(h.runtime.records).sessions)[0],
      ) as any;
      if (!newerCommitted) {
        b.release();
        secondResult = await second;
      }
      // Then: only its own commit can expose the new grant, and old cleanup cannot erase it.
      expect(early).toMatchObject({
        state: newerCommitted ? "waiting_browser" : "confirmation_required",
      });
      if (newerCommitted) expect(durableWhilePending.enrollmentGrant.account_revision).toBe(1);
      else expect(durableWhilePending.enrollmentGrant ?? null).toBeNull();
      expect(secondResult).toEqual({ bound: true });
      expect(
        await (await h.internal("pair", { connection: owner.connection })).json(),
      ).toMatchObject({ state: "waiting_browser" });
      const final = Object.values(reconstructStoredRoom(h.runtime.records).sessions)[0] as any;
      expect(final.accountRevision).toBe(1);
      expect(final.enrollmentGrant.account_revision).toBe(1);
    });

test("hosted allowances require a fresh unlocked choice and legacy policy storage migrates visibly to Ask", async () => {
  // Given: an explicitly activated hosted allowance on an unlocked owner source.
  const h = harness();
  const owner = await h.owner();
  await h.send(owner.socket, {
    type: "policy.set",
    mode: "allow_all_timed",
    duration: "10_minutes",
  });
  const stored = () => Object.values(reconstructStoredRoom(h.runtime.records).sessions)[0] as any;
  expect(stored().fillPolicyRevision).toBe((stored().policy as any).revision);
  const original = structuredClone(stored().policy);
  // When: an old deployment's policy has no hosted semantics marker and its browser syncs the old allowance.
  delete stored().fillPolicyVersion;
  delete stored().fillPolicyRevision;
  const restored = new PairingRoom(h.runtime, { hosted: true, now: h.now });
  await restored.webSocketMessage(owner.socket, JSON.stringify({ type: "poll" }));
  expect(stored().policy.allowance).toBeNull();
  await restored.webSocketMessage(
    owner.socket,
    JSON.stringify({ type: "policy.sync", policy: original }),
  );
  // Then: migration remains Ask and a locked page cannot reactivate automatic release.
  expect(stored().policy.allowance).toBeNull();
  await restored.webSocketMessage(owner.socket, JSON.stringify({ type: "lock" }));
  await restored.webSocketMessage(
    owner.socket,
    JSON.stringify({ type: "policy.set", mode: "allow_all_until_disconnect" }),
  );
  expect(stored().policy.allowance).toBeNull();
});

test("hosted allowance becomes usable only after its own explicit policy write commits", async () => {
  // Given: a live receiver/source while the owner's new timed allowance waits on storage.
  const h = harness();
  const owner = await h.owner();
  await h.receiver(owner.connection, owner.socket);
  await h.source(owner.socket);
  let release!: () => void, reached!: () => void;
  const waiting = new Promise<void>((resolve) => {
    reached = resolve;
  });
  const resume = new Promise<void>((resolve) => {
    release = resolve;
  });
  const put = h.runtime.storage.put;
  let paused = false;
  h.runtime.storage.put = async (key, value: any) => {
    if (
      !paused &&
      key.startsWith(SESSION_STORAGE_PREFIX) &&
      typeof value?.fillPolicyRevision === "number"
    ) {
      paused = true;
      reached();
      await resume;
    }
    await put(key, value);
  };
  const setting = h.send(owner.socket, {
    type: "policy.set",
    mode: "allow_all_timed",
    duration: "10_minutes",
  });
  await waiting;
  // When: another context read occurs before that write commits.
  await h.send(owner.socket, { channel: HOSTED_CHANNEL, kind: "context", accountRevision: 0 });
  const pending = owner.socket.last("context").fill_allowance;
  release();
  await setting;
  // Then: no uncommitted policy authorizes fills, the original expiry survives lock/unlock, and Stop removes it.
  expect(pending).toBeNull();
  const live = owner.socket.last("context").fill_allowance;
  expect(live.expires_at_ms).toBe(h.now() + 600_000);
  await h.send(owner.socket, { type: "lock" });
  await h.send(owner.socket, { type: "unlocked", account: { label: "Owner" } });
  await h.send(owner.socket, { channel: HOSTED_CHANNEL, kind: "context", accountRevision: 0 });
  expect(owner.socket.last("context").fill_allowance).toEqual(live);
  await h.send(owner.socket, { type: "policy.stop" });
  expect(owner.socket.last("context").fill_allowance).toBeNull();
});

test("enabling hosted allowance turns an existing manual request into read-only automatic activity", async () => {
  // Given: a live source and an already pending manual browser request.
  const h = harness();
  const owner = await h.owner();
  const receiver = await h.receiver(owner.connection, owner.socket);
  await h.source(owner.socket);
  await h.discover(owner.connection, receiver.socket);
  const id = crypto.randomUUID();
  await h.internal("fill", {
    connection: owner.connection,
    website: WEBSITE,
    mode: "password",
    idempotency_key: id,
  });
  // When: the owner explicitly enables automatic hosted filling.
  await h.send(owner.socket, { type: "policy.set", mode: "allow_all_until_disconnect" });
  const context = owner.socket.last("context");
  const stored = Object.values(reconstructStoredRoom(h.runtime.records).sessions)[0] as any;
  // Then: both operation and activity carry the same committed grant, with no remaining decision row.
  expect(context.requests[0].allowance_revision).toBe(context.fill_allowance.revision);
  expect(stored.requests[0].state).toBe("auto_approved");
  await h.send(owner.socket, {
    channel: HOSTED_CHANNEL,
    kind: "fill.ready",
    accountRevision: 0,
    operation_id: id,
    allowance_revision: context.fill_allowance.revision,
  });
  expect(
    (
      (await (
        await h.internal("fill", {
          connection: owner.connection,
          website: WEBSITE,
          mode: "password",
          idempotency_key: id,
        })
      ).json()) as any
    ).state,
  ).toBe("ready");
});

test("enabling a hosted allowance while the page lease is stale auto-approves nothing", async () => {
  // Given: a live source with one undecided hosted request
  const h = harness();
  const owner = await h.owner();
  const receiver = await h.receiver(owner.connection, owner.socket);
  await h.source(owner.socket);
  await h.discover(owner.connection, receiver.socket);
  await h.internal("fill", {
    connection: owner.connection,
    website: WEBSITE,
    mode: "password",
    idempotency_key: crypto.randomUUID(),
  });

  // When: the owner enables an allowance 5001 ms after the page's last heartbeat
  h.advance(5_001);
  await h.send(owner.socket, { type: "policy.set", mode: "allow_all_until_disconnect" });

  // Then: the existing request is not turned into an automatic approval
  const stored = Object.values(reconstructStoredRoom(h.runtime.records).sessions)[0] as any;
  expect(stored.requests[0].state).toBe("pending");
});

test("a hosted request made under an allowance while the lease is stale is never auto-approved", async () => {
  // Given: a live source whose owner enabled an until-disconnect hosted allowance
  const h = harness();
  const owner = await h.owner();
  const receiver = await h.receiver(owner.connection, owner.socket);
  await h.source(owner.socket);
  await h.send(owner.socket, { type: "policy.set", mode: "allow_all_until_disconnect" });
  await h.discover(owner.connection, receiver.socket);

  // When: Grok Bot asks for a fill 5001 ms after the page's last heartbeat
  h.advance(5_001);
  const outcome = (await (
    await h.internal("fill", {
      connection: owner.connection,
      website: WEBSITE,
      mode: "password",
      idempotency_key: crypto.randomUUID(),
    })
  ).json()) as any;

  // Then: nothing is approved automatically; the fill is not ready
  const stored = Object.values(reconstructStoredRoom(h.runtime.records).sessions)[0] as any;
  expect(stored.requests.some((request: any) => request.state === "auto_approved")).toBe(false);
  expect(outcome.state).not.toBe("ready");
});

test("distinct client IPs calling /mcp bitwarden_pairing_guide get independent rate-limit buckets", async () => {
  // Given: the MCP Worker wired to a real PairingRoom Durable Object stub.
  const h = harness(false);
  const env: McpPluginEnv = {
    PAIRING_SESSIONS: {
      idFromName: (name: string) => name,
      get: () => ({ fetch: (request: Request) => h.room.handle(request) }),
    },
  };
  const guideRequest = (ip: string) =>
    mcpWorker.fetch(
      new Request(`${PAIRING_ORIGIN}/mcp`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "cf-connecting-ip": ip,
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "tools/call",
          params: { name: "bitwarden_pairing_guide", arguments: {} },
        }),
      }),
      env,
    );

  // When: client A exhausts its 20/minute bootstrap quota over /mcp.
  for (let i = 0; i < 20; i++) {
    const res = (await (await guideRequest("198.51.100.10")).json()) as any;
    expect(res.result.structuredContent.pageUrl).toContain("/pair/b.");
  }
  const throttled = (await (await guideRequest("198.51.100.10")).json()) as any;
  expect(throttled.result.structuredContent.pageUrl).toBeUndefined();

  // Then: a second client with a distinct cf-connecting-ip still receives a pairing link.
  const otherClient = (await (await guideRequest("203.0.113.20")).json()) as any;
  expect(otherClient.result.structuredContent.pageUrl).toContain("/pair/b.");
});

test("claimed bootstrap /qr.svg returns 410 without leaking the session path in Location", async () => {
  // Given: a bootstrap pairing link that has already been claimed into a session.
  const h = harness(false);
  const created = (await (await h.request("/pair/bootstrap", { method: "POST" })).json()) as {
    pageUrl: string;
    qrSvgUrl: string;
  };
  const bootstrapPath = new URL(created.pageUrl).pathname;
  const qrPath = new URL(created.qrSvgUrl).pathname;
  const claimed = await h.request(bootstrapPath);
  expect(claimed.status).toBe(302);

  // When: an unauthenticated caller fetches /qr.svg during the post-claim grace window.
  const qrAfterClaim = await h.request(qrPath);

  // Then: the endpoint returns 410 Gone with no Location redirect exposing /pair/s.<sessionId>.
  expect(qrAfterClaim.status).toBe(410);
  expect(qrAfterClaim.headers.get("location")).toBeNull();
});

test("pending receiver sockets accept before attachment and reject the 33rd connection with 503", async () => {
  // Given: a hosted room tracking accept-vs-serializeAttachment order on receiver sockets.
  const events: string[] = [];
  const runtime = new Runtime();
  const baseAccept = runtime.accept.bind(runtime);
  runtime.accept = (socket) => {
    events.push("accept");
    baseAccept(socket);
  };
  let pairCount = 0;
  const room = new PairingRoom(runtime, {
    hosted: true,
    now: () => 1_800_000_000_000,
    webSocketPair: () => {
      pairCount++;
      const server = new Socket();
      const baseSerialize = server.serializeAttachment.bind(server);
      server.serializeAttachment = (value: unknown) => {
        events.push("serialize");
        baseSerialize(value);
      };
      return { 0: new Socket(), 1: server };
    },
  });
  const openReceiver = () =>
    room.handle(
      new Request(`${PAIRING_ORIGIN}/pair/receiver`, {
        headers: { upgrade: "websocket", origin: EXTENSION_ORIGIN },
      }),
    );

  // When: 32 pending receiver sockets connect and a 33rd attempts to connect.
  for (let i = 0; i < 32; i++) {
    expect((await openReceiver()).status).toBe(101);
  }
  const rejected = await openReceiver();

  // Then: accept ran before serializeAttachment and the 33rd receiver fails with 503 without allocating a pair.
  expect(events.slice(0, 2)).toEqual(["accept", "serialize"]);
  expect(rejected.status).toBe(503);
  expect(pairCount).toBe(32);
});

test("PairingRoom recovers cleanly on the next request after a transient storage.get failure", async () => {
  // Given: a room whose first storage.get call fails transiently.
  const h = harness(false);
  const originalGet = h.runtime.storage.get;
  let failOnce = true;
  h.runtime.storage.get = async (key: string) => {
    if (failOnce) {
      failOnce = false;
      throw new Error("transient DO read error");
    }
    return originalGet(key);
  };

  // When: the first bootstrap request rejects and a subsequent request retries.
  await expect(h.request("/pair/bootstrap", { method: "POST" })).rejects.toThrow(
    "transient DO read error",
  );
  const recovered = await h.request("/pair/bootstrap", { method: "POST" });

  // Then: the cached loading promise was cleared and the retry succeeds.
  expect(recovered.status).toBe(200);
});

test("a slow cleanup confirmation preserves the receiver and only an online receiver can opt in", async () => {
  for (const lost of [false, true]) {
    // Given: the owner is reading the cleanup confirmation when the heartbeat becomes stale
    const h = harness();
    const owner = await h.owner();
    const receiver = await h.receiver(owner.connection, owner.socket);
    await h.source(owner.socket);
    h.advance(12_500);
    if (lost) receiver.socket.close();

    // When: the owner accepts the 24-hour policy
    await h.send(owner.socket, { type: "browser.sessions", action: "enable" });

    // Then: the response distinguishes an offline receiver from a suspended owner page
    expect(owner.socket.last("browser.sessions")).toMatchObject({
      enabled: !lost,
      online: !lost,
      sites: [],
    });

    // And: a later refresh agrees and no website has been scheduled for deletion
    await h.send(owner.socket, { type: "browser.sessions", action: "refresh" });
    expect(owner.socket.last("browser.sessions")).toMatchObject({
      enabled: !lost,
      online: !lost,
      sites: [],
    });
  }
});

test("emergency stop leaves only the original browser's deletion receipt reachable", async () => {
  // Given: a connected owner and an independent enrolled receiver.
  const h = harness(),
    o = await h.owner();
  const r = await h.receiver(o.connection, o.socket);
  await h.send(o.socket, { type: "browser.sessions", action: "enable" });
  expect(o.socket.last("browser.sessions")?.enabled).toBe(true);
  const { BrowserSessions } = await import("../src/browser-sessions.ts");
  const sessions = new BrowserSessions((h.runtime as PairingRuntime).storage.sql!, h.now);
  const t = sessions.issue(
    { connection: o.connection, revision: 0 },
    WEBSITE,
    r.offer.receiver_epoch,
  )!;
  const poll = async (token: string, action: string, origin = EXTENSION_ORIGIN) =>
    await (
      await h.request("/pair/receiver-cleanup", {
        method: "POST",
        headers: { origin, "content-type": "application/json" },
        body: JSON.stringify({ token, action }),
      })
    ).json();
  // When: an outdated action is ignored and then the active owner stops the browser.
  await h.send(o.socket, { type: "browser.sessions", accountRevision: 1, action: "emergency" });
  expect(o.socket.readyState).toBe(1);
  await h.send(o.socket, { type: "browser.sessions", action: "emergency" });
  // Then: the connection is gone while the offline command is retained until acknowledgement.
  expect(o.socket.readyState).toBe(3);
  expect(r.socket.readyState).toBe(3);
  expect(await poll(crypto.randomUUID(), "cleared")).toEqual({ state: "unavailable" });
  // And: neither a website nor an oversized request without a declared length can acknowledge it.
  for (const [origin, extra] of [
    ["https://example.test", ""],
    [EXTENSION_ORIGIN, " ".repeat(256)],
  ] as const) {
    await h.request("/pair/receiver-cleanup", {
      method: "POST",
      headers: { origin, "content-type": "application/json" },
      body: JSON.stringify({ token: t.token, action: "cleared" }) + extra,
    });
    expect(await poll(t.token, "poll")).toEqual({ state: "pending" });
  }
  expect(await poll(t.token, "cleared")).toEqual({ state: "cleared" });
  expect(await (await h.internal("pair", { connection: o.connection })).json()).toEqual({
    state: "unavailable",
  });
});

test("the public MCP call registers a paired routine and observes a later owner approval without retrying", async () => {
  // Given: an operator-provisioned staging room and the original paired browser
  const events: string[] = [];
  const routine_id = crypto.randomUUID();
  const h = harness(true, undefined, {
    id: routine_id,
    binding: "c".repeat(64),
    async send(event) {
      events.push(event);
      return true;
    },
  });
  const owner = await h.owner();
  const { connection, socket } = owner;
  const receiver = await h.receiver(connection, socket);
  await h.source(socket);
  await h.discover(connection, receiver.socket);
  const env: McpPluginEnv = {
    APP_ENV: "staging",
    PAIRING_SESSIONS: {
      idFromName: (name) => name,
      get: () => ({ fetch: (request: Request) => h.room.handle(request) }),
    },
  };
  const call = async (name: string, args: object) => {
    const res = await mcpWorker.fetch(
      new Request(PAIRING_ORIGIN + "/mcp", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "tools/call",
          params: { name, arguments: { connection, ...args } },
        }),
      }),
      env,
    );
    return ((await res.json()) as any).result.structuredContent;
  };
  expect(await call("bitwarden_register_webhook", { routine_id })).toEqual({ state: "registered" });

  // When: Grok Bot waits briefly on a pending request and the owner approves on the phone
  const command = { website: WEBSITE, mode: "password", idempotency_key: crypto.randomUUID() };
  expect((await call("bitwarden_browser_fill", { ...command, wait_ms: 0 })).state).toBe("pending");
  expect(await call("bitwarden_pending_events", {})).toEqual({ state: "ok", events: [] });
  const waiting = call("bitwarden_browser_fill", command);
  await Bun.sleep(10);
  await h.send(socket, {
    channel: HOSTED_CHANNEL,
    kind: "fill.ready",
    accountRevision: 0,
    operation_id: command.idempotency_key,
  });

  // Then: a single ready event and the original request status are returned without input
  expect(await waiting).toMatchObject({
    state: "ready",
    fields_filled: [],
    operation_id: command.idempotency_key,
  });
  expect(events).toEqual(["fill_ready"]);
  expect(await call("bitwarden_register_webhook", { routine_id: null })).toEqual({
    state: "removed",
  });
});

test("the public MCP registration directs a paired owner to private setup and reports verification failure", async () => {
  // Given: an unconfigured staging room with the source and receiver paired
  const h = harness();
  const { connection, socket } = await h.owner();
  const receiver = await h.receiver(connection, socket);
  await h.source(socket);
  const routine_id = crypto.randomUUID();
  const env: McpPluginEnv = {
    APP_ENV: "staging",
    PAIRING_SESSIONS: {
      idFromName: (name) => name,
      get: () => ({ fetch: (request: Request) => h.room.handle(request) }),
    },
  };
  const call = async (name: string, args: object) => {
    const res = await mcpWorker.fetch(
      new Request(PAIRING_ORIGIN + "/mcp", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "tools/call",
          params: { name, arguments: { connection, ...args } },
        }),
      }),
      env,
    );
    return ((await res.json()) as any).result.structuredContent;
  };

  // When: the bot requests a fill with no webhook, the default wait observes approval on the same operation
  await h.discover(connection, receiver.socket);
  const command = { website: WEBSITE, mode: "password", idempotency_key: crypto.randomUUID() };
  expect((await call("bitwarden_browser_fill", { ...command, wait_ms: 0 })).state).toBe("pending");
  const waiting = call("bitwarden_browser_fill", command);
  await Bun.sleep(10);
  await h.send(socket, {
    channel: HOSTED_CHANNEL,
    kind: "fill.ready",
    accountRevision: 0,
    operation_id: command.idempotency_key,
  });

  // Then: no registration prompt, duplicate intent or automatic input is needed
  expect(await waiting).toMatchObject({
    state: "ready",
    operation_id: command.idempotency_key,
    fields_filled: [],
  });
  expect(socket.last("browser.sessions").routine).toBeUndefined();
  const event = { event: "fill_ready", operation_id: command.idempotency_key };
  expect(await call("bitwarden_pending_events", {})).toEqual({ state: "ok", events: [event] });
  expect(await call("bitwarden_wait_for_event", { operation_id: command.idempotency_key })).toEqual(
    { state: "ok", events: [event] },
  );

  // When: Grok Bot requests registration and the owner tries an unsupported destination
  const register = () => call("bitwarden_register_webhook", { routine_id });
  expect(await register()).toEqual({ state: "setup_required" });
  expect(socket.last("browser.sessions").routine).toEqual({
    id: routine_id,
    state: "setup_required",
  });
  await h.send(socket, {
    type: "browser.sessions",
    action: "routine.connect",
    id: routine_id,
    url: "https://invalid.example.org/webhooks/test",
    key: "synthetic-private-sender",
  });

  // Then: the tool reports the failure and never exposes the key
  expect(await register()).toEqual({ state: "verification_failed" });
  expect(
    JSON.stringify([...socket.frames, ...receiver.socket.frames, ...h.runtime.records]).includes(
      "synthetic-private-sender",
    ),
  ).toBe(false);

  // And: the owner can discard setup without disconnecting the browser
  await h.send(socket, { type: "browser.sessions", action: "routine.remove", id: routine_id });
  expect(socket.last("browser.sessions").routine).toBeUndefined();
  expect(socket.last("browser.sessions").online).toBe(true);
});
