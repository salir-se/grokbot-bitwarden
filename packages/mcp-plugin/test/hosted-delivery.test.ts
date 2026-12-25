import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";

import {
  createRecipientKey,
  extensionReceiverFingerprint,
  parseExtensionFillBinding,
  publicSigningKey,
  SecretBytes,
  signMetadata,
} from "@salir/gbb-common/browser";

import {
  type FieldSelection,
  HOSTED_CHANNEL,
  type HostedDiscoveryCandidate,
  type HostedOwnerCommand,
  type HostedSource,
} from "../../common/src/hosted-delivery.ts";
import { type HostedDeliveryHooks, HostedDeliveryHub } from "../src/hosted-delivery.ts";
import type { PairingRuntime, PairingSocket } from "../src/pairing-room.ts";

const C = "c.abcdefghijklmnopqrstuv";
const website = "https://example.com";
class Socket implements PairingSocket {
  readyState = 1;
  attachment: unknown = {};
  frames: any[] = [];
  onSend: (frame: any) => void = () => {};
  send(raw: string) {
    const frame = JSON.parse(raw);
    this.frames.push(frame);
    this.onSend(frame);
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
}
async function fixture(managed = false, apple = false, getSite?: string) {
  const website = getSite ?? (apple ? "https://account.apple.com" : "https://example.com");
  const destination = apple ? "https://idmsa.apple.com" : website;
  const role = apple || getSite ? ("username" as const) : ("password" as const);
  const db = managed ? new Database(":memory:") : null;
  let now = 1_800_000_000_000;
  let revision = 0;
  let bound = true;
  let allowance: any = null;
  let enrollment: any = {
    id: crypto.randomUUID(),
    confirmation_id: "a".repeat(22),
    connection: C,
    account_revision: 0,
    issued_at_ms: now,
    expires_at_ms: now + 120_000,
  };
  let unlocked = true;
  let sourceLive = true;
  let requests = 0;
  let beforeCreate: (() => Promise<void>) | undefined;
  let beforePut: (() => Promise<void>) | undefined;
  const records = new Map<string, any>();
  const decisions: Array<{ id: string; decision: string }> = [];
  const sockets: Socket[] = [];
  const owner = new Socket();
  sockets.push(owner);
  const runtime: PairingRuntime = {
    storage: {
      ...(db
        ? {
            sql: {
              exec: (query: string, ...args: (string | number)[]) => db.query(query).all(...args),
            },
          }
        : {}),
      async get(key) {
        return structuredClone(records.get(key));
      },
      async put(key, value) {
        if (beforePut) {
          const action = beforePut;
          beforePut = undefined;
          await action();
        }
        records.set(key, structuredClone(value));
      },
      async delete(key) {
        records.delete(key);
      },
      async getAlarm() {
        return null;
      },
      async setAlarm() {},
      async deleteAlarm() {},
    },
    sockets: () => sockets,
    accept: (socket) => sockets.push(socket as Socket),
  };
  const hooks: HostedDeliveryHooks = {
    owner: (socket) =>
      socket === owner && owner.readyState === 1
        ? { connection: C, accountRevision: revision, bound, unlocked, sourceLive }
        : null,
    connection: (c) => (c === C ? { accountRevision: revision, bound } : null),
    enrollment: () => enrollment,
    allowance: () => allowance,
    owners: (c) => (c === C && owner.readyState === 1 ? [owner] : []),
    async createRequest() {
      requests++;
      if (beforeCreate) await beforeCreate();
      return { id: "r." + String(requests).padStart(22, "a"), expires_at_ms: now + 180_000 };
    },
    async decideRequest(_connection, id, decision) {
      decisions.push({ id, decision });
    },
  };
  let hub = new HostedDeliveryHub(runtime, hooks, () => now);
  const recipient = await createRecipientKey();
  const offer = {
    version: 1 as const,
    receiver_epoch: crypto.randomUUID(),
    recipient_public_key: recipient.publicKey,
  };
  const fingerprint = extensionReceiverFingerprint(offer);
  const signing = SecretBytes.fromBytes(crypto.getRandomValues(new Uint8Array(32)));
  const source: HostedSource = {
    generation: crypto.randomUUID(),
    signing_key: publicSigningKey(signing),
  };
  const receiver = new Socket();
  sockets.push(receiver);
  hub.openReceiver(receiver);
  const ownerCommand = (command: Omit<HostedOwnerCommand, "channel" | "accountRevision"> | any) =>
    hub.ownerMessage(owner, { channel: HOSTED_CHANNEL, accountRevision: revision, ...command });
  const reply = (id: string, result: unknown) =>
    hub.receiverMessage(receiver, {
      channel: HOSTED_CHANNEL,
      kind: "receiver.reply",
      accountRevision: revision,
      id,
      result,
    });
  const pair = async () => {
    const invitation = await hub.pair(C);
    if (invitation.state !== "waiting_browser") throw new Error("FIXTURE_PAIR_FAILED");
    await hub.receiverMessage(receiver, {
      channel: HOSTED_CHANNEL,
      kind: "receiver.hello",
      version: "0.2.0",
      invitation: invitation.invitation,
      offer,
    });
    return invitation.invitation;
  };
  const paired = async () => {
    await pair();
    await ownerCommand({ kind: "receiver.approve", fingerprint });
    await hub.receiverMessage(receiver, {
      channel: HOSTED_CHANNEL,
      kind: "receiver.confirm",
      accountRevision: revision,
      fingerprint,
    });
  };
  const candidate = (): HostedDiscoveryCandidate => ({
    target: {
      tab_id: 7,
      frame_id: apple ? 3 : 0,
      document_id: "actual-document",
      origin: destination,
    },
    discovery: {
      discovery_id: crypto.randomUUID(),
      top_origin: website,
      expires_at_ms: now + 30_000,
      frames: [
        {
          frame_handle: crypto.randomUUID(),
          origin_chain: apple ? [website, destination] : [website],
          fields: [
            {
              field_handle: crypto.randomUUID(),
              form_handle: null,
              ordinal: 1,
              kind: apple || getSite ? "text" : "password",
              role_hints: [role],
            },
          ],
        },
      ],
    },
  });
  let selected: HostedDiscoveryCandidate;
  const discover = async () => {
    selected = candidate();
    receiver.onSend = (frame) => {
      if (frame.kind === "discover")
        queueMicrotask(() => {
          void reply(frame.id, { candidates: [selected] });
        });
    };
    const result = await hub.fields(C, website);
    receiver.onSend = () => {};
    return result;
  };
  const selection = (): FieldSelection => ({
    discovery_id: selected.discovery.discovery_id,
    frame_handle: selected.discovery.frames[0]!.frame_handle,
    fields: [{ field_handle: selected.discovery.frames[0]!.fields[0]!.field_handle, role }],
  });
  const command = (operation = crypto.randomUUID()) => ({
    connection: C,
    website,
    mode: role,
    idempotency_key: operation,
    reason: "Synthetic request",
  });
  const pending = async () => {
    await paired();
    if (managed) await hub.browserAction(owner, { action: "enable" });
    await ownerCommand({ kind: "source.open", source });
    await discover();
    const commandValue = command();
    const outcome = await hub.fill(commandValue);
    return { command: commandValue, outcome };
  };
  return {
    get hub() {
      return hub;
    },
    owner,
    receiver,
    records,
    runtime,
    hooks,
    offer,
    fingerprint,
    source,
    signing,
    pair,
    paired,
    discover,
    selection,
    command,
    pending,
    ownerCommand,
    reply,
    now: () => now,
    advance: (ms: number) => {
      now += ms;
    },
    enrollment: () => enrollment,
    removeEnrollment: () => {
      enrollment = null;
    },
    setAllowance: (value: any) => {
      allowance = value;
    },
    requestCount: () => requests,
    decisions,
    lock: () => {
      unlocked = false;
    },
    reset: () => {
      revision++;
      unlocked = false;
    },
    bind: () => {
      bound = true;
    },
    unlock: () => {
      unlocked = true;
    },
    setSourceLive: (value: boolean) => {
      sourceLive = value;
    },
    candidate,
    unbind: () => {
      bound = false;
    },
    beforeCreate: (action: () => Promise<void>) => {
      beforeCreate = action;
    },
    beforePut: (action: () => Promise<void>) => {
      beforePut = action;
    },
    reconstruct: () => {
      hub = new HostedDeliveryHub(runtime, hooks, () => now);
    },
    last: (kind: string) => receiver.frames.findLast((frame) => frame.kind === kind),
  };
}

test("teaching only highlights on a paired receiver and stores no suggestion or field selection", async () => {
  // Given: an owner has not yet paired a receiver for the connection.
  const f = await fixture();
  const point = { x: 17, y: 29, role: "password" as const };
  expect(await f.hub.teach(C, website, point)).toEqual({ state: "unavailable" });
  await f.paired();
  const stored = structuredClone(f.records);
  const ownerFrames = f.owner.frames.length;
  expect(await f.hub.teach(C, website + "/login", point)).toEqual({ state: "unavailable" });
  expect(await f.hub.teach(C, website, { ...point, y: -1 })).toEqual({ state: "unavailable" });
  expect(f.last("teach")).toBeUndefined();

  // When: the current paired receiver acknowledges a single valid suggestion.
  f.receiver.onSend = (frame) => {
    if (frame.kind === "teach") void f.reply(frame.id, { highlighted: true });
  };
  expect(await f.hub.teach(C, website, point)).toEqual({ state: "highlighted" });

  // Then: a short-lived point was delivered only to that receiver.
  expect(f.last("teach")).toEqual({
    channel: HOSTED_CHANNEL,
    kind: "teach",
    accountRevision: 0,
    id: expect.any(String),
    website,
    expires_at_ms: f.now() + 5000,
    point,
  });
  expect(f.owner.frames.length).toBe(ownerFrames);

  // And: no credential request, discovery, delivery or persistent record was created.
  expect(f.requestCount()).toBe(0);
  expect(f.records).toEqual(stored);
  for (const kind of ["discover", "prepare", "deliver"]) expect(f.last(kind)).toBeUndefined();
});

test("a highlight cannot substitute for discovery and a field list cannot acknowledge teaching", async () => {
  // Given: a paired receiver sends valid replies for the wrong commands.
  const f = await fixture();
  await f.paired();
  f.receiver.onSend = (frame) => {
    if (frame.kind === "teach") void f.reply(frame.id, { candidates: [f.candidate()] });
    if (frame.kind === "discover") void f.reply(frame.id, { highlighted: true });
  };

  // When: teaching and discovery run concurrently.
  const results = await Promise.all([
    f.hub.teach(C, website, { x: 1, y: 2, role: "username" }),
    f.hub.fields(C, website),
  ]);

  // Then: neither result grants a highlight or exposes field handles.
  expect(results).toEqual([{ state: "unavailable" }, { state: "unavailable" }]);
  expect(f.records.get("hosted-delivery:" + C).discoveries).toEqual([]);
});

test("teaching shares the discovery limit and retires requests on expiry or receiver loss", async () => {
  // Given: outstanding teaching requests use the full budget of a paired receiver.
  for (const event of ["expired", "closed", "invalidated"]) {
    const f = await fixture();
    await f.paired();
    const point = { x: 1, y: 2, role: "totp" as const };
    const full = Promise.withResolvers<void>();
    let count = 0;
    f.receiver.onSend = (frame) => {
      if (frame.kind === "teach" && ++count === 32) full.resolve();
    };
    const pending = Array.from({ length: 32 }, () => f.hub.teach(C, website, point));
    await full.promise;
    expect(await f.hub.fields(C, website)).toEqual({ state: "unavailable" });
    expect(await f.hub.teach(C, website, point)).toEqual({ state: "unavailable" });

    // When: the deadline passes, the receiver leaves, or the owner invalidates the connection.
    if (event === "expired") {
      f.advance(5000);
      await f.hub.sweep();
    } else if (event === "closed") {
      f.receiver.close();
      await f.hub.closed(f.receiver);
    } else await f.hub.invalidate(C);
    await f.reply(f.last("teach").id, { highlighted: true });

    // Then: pending highlights are unavailable even after a late acknowledgement.
    expect((await Promise.all(pending)).every(({ state }) => state === "unavailable")).toBe(true);
    expect(count).toBe(32);
  }
});

test("hosted pairing spends one code grant and requires the receiving key acknowledgement", async () => {
  // Given: a bound connection and a receiver that has not been approved by either side.
  const f = await fixture();
  expect(await f.hub.pair("c.zyxwvutsrqponmlkjihgfe")).toEqual({ state: "unavailable" });
  const invite = await f.pair();
  expect(f.hub.ownsSocket(f.receiver)).toBe(true);
  expect((f.receiver.attachment as any).sessionId).toBeUndefined();
  expect(JSON.stringify([...f.records]).includes(invite)).toBe(false);
  expect((await f.hub.pair(C)).state).toBe("waiting_confirmation");

  // When: a legacy owner message is harmless and the receiving extension acknowledges its own key.
  await f.ownerCommand({ kind: "receiver.approve", fingerprint: f.fingerprint });
  expect((await f.hub.pair(C)).state).toBe("waiting_confirmation");
  await f.hub.receiverMessage(f.receiver, {
    channel: HOSTED_CHANNEL,
    kind: "receiver.confirm",
    accountRevision: 0,
    fingerprint: f.fingerprint,
  });

  // Then: pairing is complete and another socket cannot reuse the invitation.
  expect((await f.hub.pair(C)).state).toBe("paired");
  const other = new Socket();
  f.runtime.accept(other);
  f.hub.openReceiver(other);
  await f.hub.receiverMessage(other, {
    channel: HOSTED_CHANNEL,
    kind: "receiver.hello",
    invitation: invite,
    offer: f.offer,
  });
  expect(other.readyState).toBe(3);
});

test("an owner decision may take minutes without starting the five-second delivery lease", async () => {
  // Given: a fresh discovered field and one pending human request.
  const f = await fixture();
  const p = await f.pending();
  expect(p.outcome.state).toBe("pending");
  expect(f.requestCount()).toBe(1);
  expect((await f.hub.fill(p.command)).state).toBe("pending");

  // When: the owner decides after a minute, then the agent refreshes fields and selects explicitly.
  f.advance(60_000);
  await f.ownerCommand({ kind: "fill.ready", operation_id: p.command.idempotency_key });
  expect((await f.hub.fill(p.command)).state).toBe("ready");
  await f.discover();
  expect((await f.hub.fill({ ...p.command, selection: f.selection() })).state).toBe("preparing");

  // Then: the lease begins only now, and actual Chrome target identity stays out of MCP discovery.
  const prepared = f.last("prepare");
  expect(prepared.binding.issued_at_ms).toBe(f.now());
  expect(prepared.binding.expires_at_ms).toBe(f.now() + 5_000);
  const publicFields = await f.discover();
  expect(JSON.stringify(publicFields).includes("actual-document")).toBe(false);
  expect(JSON.stringify(publicFields).includes("tab_id")).toBe(false);
});

async function preparing(f: Awaited<ReturnType<typeof fixture>>) {
  const p = await f.pending();
  await f.ownerCommand({ kind: "fill.ready", operation_id: p.command.idempotency_key });
  const selected = f.selection();
  const result = await f.hub.fill({ ...p.command, selection: selected });
  expect(result.state).toBe("preparing");
  return { ...p, selection: selected, prepare: f.last("prepare") };
}
async function releasing(f: Awaited<ReturnType<typeof fixture>>) {
  const p = await preparing(f);
  await f.reply(p.prepare.id, { prepared: true });
  expect((await f.hub.fill(p.command)).state).toBe("releasing");
  return p;
}
async function delivering(f: Awaited<ReturnType<typeof fixture>>) {
  const p = await releasing(f);
  const body = {
    binding: p.prepare.binding,
    recipient_public_key: f.offer.recipient_public_key,
    sealed: { enc: "synthetic-enc", ciphertext: "synthetic-ciphertext-canary" },
  };
  const delivery = { body, signature: signMetadata(f.signing, body) };
  await f.ownerCommand({
    kind: "source.delivery",
    operation_id: p.command.idempotency_key,
    delivery,
  });
  expect((await f.hub.fill(p.command)).state).toBe("delivering");
  return { ...p, delivery, deliver: f.last("deliver") };
}

test("a highlight acknowledgement cannot authorize release or certify credential input", async () => {
  // Given: a fill is waiting for its bound target to be prepared.
  const first = await fixture();
  const preparation = await preparing(first);

  // When: the receiver acknowledges a highlight against that fill request.
  await first.reply(preparation.prepare.id, { highlighted: true });

  // Then: the source never gets a release request.
  expect((await first.hub.fill(preparation.command)).state).toBe("refused");
  expect(first.owner.frames.some((frame) => frame.kind === "release")).toBe(false);

  // And: a highlight sent after delivery never becomes a successful input receipt.
  const second = await fixture();
  const delivery = await delivering(second);
  await second.reply(delivery.deliver.id, { highlighted: true });
  expect((await second.hub.fill(delivery.command)).state).toBe("input_unknown");
});

test("a suspended source lease refuses the owner's fill readiness until a fresh heartbeat", async () => {
  // Given: a pending hosted request on an unlocked, paired source
  const f = await fixture();
  const p = await f.pending();
  expect(p.outcome.state).toBe("pending");

  // When: the owner allows the fill while the room reports the source lease as stale
  f.setSourceLive(false);
  await f.ownerCommand({ kind: "fill.ready", operation_id: p.command.idempotency_key });

  // Then: nothing is approved and the request still waits
  expect((await f.hub.fill(p.command)).state).toBe("pending");
  expect(f.decisions).toEqual([]);

  // And: once a fresh heartbeat makes the lease live, the same decision goes through
  f.setSourceLive(true);
  await f.ownerCommand({ kind: "fill.ready", operation_id: p.command.idempotency_key });
  expect((await f.hub.fill(p.command)).state).toBe("ready");
});

test("a suspended source lease refuses signed delivery to the receiver", async () => {
  // Given: an operation waiting for the owner's signed ciphertext
  const f = await fixture();
  const p = await releasing(f);
  const body = {
    binding: p.prepare.binding,
    recipient_public_key: f.offer.recipient_public_key,
    sealed: { enc: "synthetic-enc", ciphertext: "synthetic-ciphertext-canary" },
  };

  // When: the source lease is stale as the delivery arrives
  f.setSourceLive(false);
  await f.ownerCommand({
    kind: "source.delivery",
    operation_id: p.command.idempotency_key,
    delivery: { body, signature: signMetadata(f.signing, body) },
  });

  // Then: nothing is sent to the receiver and the operation is not delivering
  expect(f.last("deliver")).toBeUndefined();
  expect((await f.hub.fill(p.command)).state).not.toBe("delivering");
});

test("a source lease that lapses while the delivery is being saved refuses before anything is sent", async () => {
  // Given: an operation waiting for the owner's signed ciphertext on a live source
  const f = await fixture();
  const p = await releasing(f);
  const body = {
    binding: p.prepare.binding,
    recipient_public_key: f.offer.recipient_public_key,
    sealed: { enc: "synthetic-enc", ciphertext: "synthetic-ciphertext-canary" },
  };

  // When: the lease runs out during the awaited storage write
  f.beforePut(async () => {
    f.setSourceLive(false);
  });
  await f.ownerCommand({
    kind: "source.delivery",
    operation_id: p.command.idempotency_key,
    delivery: { body, signature: signMetadata(f.signing, body) },
  });

  // Then: the receiver never gets the ciphertext and the operation ends refused
  expect(f.last("deliver")).toBeUndefined();
  expect((await f.hub.fill(p.command)).state).toBe("refused");
});

test("a source lease that lapses while fill readiness is being saved refuses instead of leaving it ready", async () => {
  // Given: a pending hosted request on a live, unlocked source
  const f = await fixture();
  const p = await f.pending();
  expect(p.outcome.state).toBe("pending");

  // When: the owner allows the fill and the lease runs out during the awaited storage write
  f.beforePut(async () => {
    f.setSourceLive(false);
  });
  await f.ownerCommand({ kind: "fill.ready", operation_id: p.command.idempotency_key });

  // Then: nothing is approved, the operation ends refused rather than ready, and the owner's
  // request is withdrawn so no later approval can act on it
  const withdrawn = [{ id: p.outcome.request_id, decision: "expired" }];
  expect(f.decisions).toEqual(withdrawn);
  expect((await f.hub.fill(p.command)).state).toBe("refused");

  // And: a later readiness on a live lease cannot revive it
  f.setSourceLive(true);
  await f.ownerCommand({ kind: "fill.ready", operation_id: p.command.idempotency_key });
  expect(f.decisions).toEqual(withdrawn);
  expect((await f.hub.fill(p.command)).state).toBe("refused");
});

test("owner context before binding does not prevent later admission", async () => {
  // Given: the admitted owner requests context before establishing the connection.
  const f = await fixture();
  f.unbind();
  await f.ownerCommand({ kind: "context" });
  expect(f.owner.frames.at(-1)?.receiver).toBeNull();
  expect((await f.hub.pair(C)).state).toBe("unavailable");
  // When: the same connection becomes bound.
  f.bind();
  await f.paired();
  // Then: pairing is available without restarting the actor.
  expect((await f.hub.pair(C)).state).toBe("paired");
});

test("signed ciphertext crosses the relay once and only fixed receipts are retained", async () => {
  // Given: exact owner consent and a prepared, selected password field.
  const f = await fixture();
  const p = await delivering(f);
  expect(p.deliver.id).not.toBe(p.prepare.id);
  expect(p.deliver.delivery).toEqual(p.delivery);
  expect(JSON.stringify([...f.records])).not.toContain("synthetic-ciphertext-canary");
  // When: a stale preparation response arrives, followed by the actual receipt.
  await f.reply(p.prepare.id, { prepared: true });
  expect((await f.hub.fill(p.command)).state).toBe("delivering");
  await f.reply(p.deliver.id, { state: "filled", fields_filled: ["password"] });
  // Then: retries return the same bounded receipt without delivering again.
  const count = f.receiver.frames.filter((frame) => frame.kind === "deliver").length;
  expect(await f.hub.fill(p.command)).toEqual({
    operation_id: p.command.idempotency_key,
    request_id: p.outcome.request_id,
    state: "filled",
    fields_filled: ["password"],
  });
  expect(f.receiver.frames.filter((frame) => frame.kind === "deliver")).toHaveLength(count);
  expect((await f.hub.fill({ ...p.command, reason: "different intent" })).state).toBe("conflict");
  expect(
    (
      await f.hub.fill({
        ...p.command,
        selection: { ...p.selection, frame_handle: crypto.randomUUID() },
      })
    ).state,
  ).toBe("conflict");
  f.reset();
  f.reconstruct();
  expect((await f.hub.fill(p.command)).state).toBe("filled");
  expect(f.requestCount()).toBe(1);
});

for (const stage of ["preparing", "releasing", "delivering"] as const)
  test(`hibernation refuses uncertain ${stage} work without replaying it`, async () => {
    // Given: durable metadata captured before an actor restart.
    const f = await fixture();
    const p =
      stage === "preparing"
        ? await preparing(f)
        : stage === "releasing"
          ? await releasing(f)
          : await delivering(f);
    const count = f.receiver.frames.length;
    // When: the hibernating actor is reconstructed from storage and socket attachments.
    f.reconstruct();
    const outcome = await f.hub.fill(p.command);
    // Then: work that could have entered a field is uncertain, and earlier phases refuse.
    expect(outcome.state).toBe(stage === "delivering" ? "input_unknown" : "refused");
    expect(
      f.receiver.frames
        .slice(count)
        .some((frame) => frame.kind === "deliver" || frame.kind === "prepare"),
    ).toBe(false);
    expect(JSON.stringify([...f.records])).not.toContain("synthetic-ciphertext-canary");
  });

for (const stage of ["preparing", "releasing", "delivering"] as const)
  test(`the lease deadline closes ${stage} work without another input attempt`, async () => {
    // Given: a committed operation waiting at a delivery phase.
    const f = await fixture();
    const p =
      stage === "preparing"
        ? await preparing(f)
        : stage === "releasing"
          ? await releasing(f)
          : await delivering(f);
    // When: its five-second lease expires before a usable response.
    f.advance(5_000);
    await f.hub.sweep();
    // Then: input uncertainty is preserved and the operation cannot restart.
    expect((await f.hub.fill(p.command)).state).toBe(
      stage === "delivering" ? "input_unknown" : "refused",
    );
    await f.reply(p.prepare.id, { prepared: true });
    expect((await f.hub.fill(p.command)).state).toBe(
      stage === "delivering" ? "input_unknown" : "refused",
    );
  });

test("phone background preserves undecided intent but withdraws source authority", async () => {
  // Given: an undecided intent and a connected source.
  const f = await fixture();
  const p = await f.pending();
  // When: the owner locks while the phone is in the background.
  f.lock();
  await f.hub.closed(f.owner);
  // Then: the paired receiver stays paired, learns source revocation and cannot reuse that generation.
  expect((await f.hub.fill(p.command)).state).toBe("pending");
  expect((await f.hub.pair(C)).state).toBe("paired");
  expect(f.last("receiver.context").source).toBeNull();
  f.unlock();
  await f.ownerCommand({ kind: "source.open", source: f.source });
  await f.ownerCommand({ kind: "fill.ready", operation_id: p.command.idempotency_key });
  expect((await f.hub.fill(p.command)).state).toBe("pending");
  await f.ownerCommand({
    kind: "source.open",
    source: { ...f.source, generation: crypto.randomUUID() },
  });
  await f.ownerCommand({ kind: "fill.ready", operation_id: p.command.idempotency_key });
  expect((await f.hub.fill(p.command)).state).toBe("ready");
});

for (const stage of ["ready", "preparing", "delivering"] as const)
  test(`source removal fences ${stage} authority immediately`, async () => {
    // Given: owner-approved work at a phase that must not outlive source access.
    const f = await fixture();
    let p;
    if (stage === "ready") {
      p = await f.pending();
      await f.ownerCommand({ kind: "fill.ready", operation_id: p.command.idempotency_key });
    } else p = stage === "preparing" ? await preparing(f) : await delivering(f);
    // When: the source locks or its owner socket closes.
    f.lock();
    await f.hub.closed(f.owner);
    // Then: the old approval cannot revive after unlock.
    expect((await f.hub.fill(p.command)).state).toBe(
      stage === "delivering" ? "input_unknown" : "refused",
    );
    expect(f.last("receiver.context").source).toBeNull();
    f.unlock();
    await f.ownerCommand({ kind: "source.open", source: f.source });
    expect((await f.hub.fill(p.command)).state).toBe(
      stage === "delivering" ? "input_unknown" : "refused",
    );
  });

test("reset during legacy request creation cannot admit the stale request", async () => {
  // Given: a request creation that waits for another durable actor effect.
  const f = await fixture();
  await f.paired();
  await f.discover();
  f.beforeCreate(async () => {
    f.reset();
    await f.hub.invalidate(C);
  });
  const command = f.command();
  // When: the connection is reset before the pending request returns.
  const outcome = await f.hub.fill(command);
  // Then: the reservation remains refused and retry cannot create another request.
  expect(outcome.state).toBe("refused");
  expect((await f.hub.fill(command)).state).toBe("refused");
  expect(f.requestCount()).toBe(1);
  expect((await f.hub.pair(C)).state).toBe("confirmation_required");
});

test("revision changes during a durable prepare fence the later receiver effect", async () => {
  // Given: an approved request with fresh field selection.
  const f = await fixture();
  const p = await f.pending();
  await f.ownerCommand({ kind: "fill.ready", operation_id: p.command.idempotency_key });
  const count = f.receiver.frames.filter((frame) => frame.kind === "prepare").length;
  f.beforePut(async () => {
    f.reset();
  });
  // When: a reset occurs during the commit write.
  const result = await f.hub.fill({ ...p.command, selection: f.selection() });
  // Then: no prepare is sent with revoked authority.
  expect(result.state).toBe("refused");
  expect(f.receiver.frames.filter((frame) => frame.kind === "prepare")).toHaveLength(count);
});

test("receiver loss invalidates pairing and source while retaining replay tombstones", async () => {
  // Given: a pending request and an exclusive receiver.
  const f = await fixture();
  const p = await f.pending();
  // When: that receiver disconnects.
  f.receiver.close();
  await f.hub.closed(f.receiver);
  // Then: a fresh six-digit code is necessary and the old operation stays refused.
  expect((await f.hub.pair(C)).state).toBe("confirmation_required");
  expect((await f.hub.fill(p.command)).state).toBe("refused");
  expect(f.owner.frames.at(-1)?.source).toBeNull();
});

test("fresh discovery and exact roles are required before any field delivery", async () => {
  // Given: a paired receiver with no fresh field handles.
  const f = await fixture();
  await f.paired();
  const command = f.command();
  expect((await f.hub.fill(command)).state).toBe("needs_fields");
  expect(f.requestCount()).toBe(0);
  await f.ownerCommand({ kind: "source.open", source: f.source });
  await f.discover();
  await f.hub.fill(command);
  await f.ownerCommand({ kind: "fill.ready", operation_id: command.idempotency_key });
  // When: a caller substitutes a role, origin, or an expired field handle.
  expect(
    (
      await f.hub.fill({
        ...command,
        selection: {
          ...f.selection(),
          fields: [{ ...f.selection().fields[0]!, role: "username" }],
        },
      })
    ).state,
  ).toBe("needs_fields");
  expect((await f.hub.fill({ ...command, website: "https://other.example" })).state).toBe(
    "conflict",
  );
  f.advance(30_000);
  // Then: old handles cannot start the short lease and can be refreshed without another approval.
  expect((await f.hub.fill({ ...command, selection: f.selection() })).state).toBe("needs_fields");
  await f.discover();
  expect((await f.hub.fill({ ...command, selection: f.selection() })).state).toBe("preparing");
  expect(f.requestCount()).toBe(1);
});

test("an expired receiver hello window cannot be revived by a still-valid invitation", async () => {
  // Given: a receiver that waited past its initial admission deadline.
  const f = await fixture();
  const invite = await f.hub.pair(C);
  if (invite.state !== "waiting_browser") throw new Error("FIXTURE_PAIR_FAILED");
  f.advance(5_000);
  // When: it sends hello before the next alarm has executed.
  await f.hub.receiverMessage(f.receiver, {
    channel: HOSTED_CHANNEL,
    kind: "receiver.hello",
    invitation: invite.invitation,
    offer: f.offer,
  });
  // Then: the late socket cannot occupy the invited receiver slot.
  expect(f.receiver.readyState).toBe(3);
  expect((await f.hub.pair(C)).state).toBe("waiting_browser");
});

test("missing indexed metadata cannot erase replay tombstones", async () => {
  // Given: an existing connection whose persisted metadata disappeared unexpectedly.
  const f = await fixture();
  await f.paired();
  f.records.delete("hosted-delivery:" + C);
  f.reconstruct();
  // When: the agent retries pairing.
  const result = await f.hub.pair(C);
  // Then: the actor refuses instead of creating a fresh journal that could replay old operations.
  expect(result.state).toBe("unavailable");
});

test("unconfirmed fingerprints and passive owner copies cannot establish a source", async () => {
  // Given: the receiver has presented its offer but neither endpoint has confirmed it.
  const f = await fixture();
  await f.pair();
  // When: stale fingerprints or an unauthenticated owner copy attempt to approve it.
  await f.ownerCommand({ kind: "receiver.approve", fingerprint: "a".repeat(64) });
  await f.hub.ownerMessage(new Socket(), {
    channel: HOSTED_CHANNEL,
    accountRevision: 0,
    kind: "receiver.approve",
    fingerprint: f.fingerprint,
  });
  await f.ownerCommand({ kind: "source.open", source: f.source });
  // Then: the receiver remains unconfirmed and no source is supplied.
  expect((await f.hub.pair(C)).state).toBe("waiting_confirmation");
  expect(f.last("receiver.context").source).toBeNull();
});

for (const change of ["signature", "recipient", "target"] as const)
  test(`a signed delivery with the wrong ${change} never reaches input`, async () => {
    // Given: a prepared receiver target and a locally approved source.
    const f = await fixture();
    const p = await releasing(f);
    const other = await createRecipientKey();
    const body = {
      binding:
        change === "target"
          ? { ...p.prepare.binding, target: { ...p.prepare.binding.target, tab_id: 19 } }
          : p.prepare.binding,
      recipient_public_key: change === "recipient" ? other.publicKey : f.offer.recipient_public_key,
      sealed: { enc: "synthetic-enc", ciphertext: "synthetic-ciphertext-canary" },
    };
    const key =
      change === "signature" ? SecretBytes.fromBytes(new Uint8Array(32).fill(17)) : f.signing;
    // When: a foreign signature, recipient or target is sent by the source socket.
    await f.ownerCommand({
      kind: "source.delivery",
      operation_id: p.command.idempotency_key,
      delivery: { body, signature: signMetadata(key, body) },
    });
    // Then: release fails closed with no receiver ciphertext message.
    expect((await f.hub.fill(p.command)).state).toBe("refused");
    expect(f.receiver.frames.some((frame) => frame.kind === "deliver")).toBe(false);
    expect(JSON.stringify([...f.records])).not.toContain("synthetic-ciphertext-canary");
  });

test("an incorrect role receipt remains uncertain rather than claiming success", async () => {
  // Given: a delivered password operation awaiting its receipt.
  const f = await fixture();
  const p = await delivering(f);
  // When: the receiver reports a different field role.
  await f.reply(p.deliver.id, { state: "filled", fields_filled: ["username"] });
  // Then: the journal keeps input uncertainty and no filled fields are claimed.
  expect(await f.hub.fill(p.command)).toMatchObject({ state: "input_unknown", fields_filled: [] });
});

test("pending intents and invitations have absolute bounded lifetimes", async () => {
  // Given: a receiver invitation not yet redeemed.
  const f = await fixture();
  const invitation = await f.hub.pair(C);
  expect(invitation.state).toBe("waiting_browser");
  f.advance(120_000);
  await f.hub.sweep();
  expect(f.receiver.readyState).toBe(3);
  // When: a separate paired flow leaves the owner decision pending for its full intent lifetime.
  const next = await fixture();
  const p = await next.pending();
  next.advance(180_000);
  await next.hub.sweep();
  // Then: a late owner decision cannot revive the expired intent.
  await next.ownerCommand({ kind: "fill.ready", operation_id: p.command.idempotency_key });
  expect((await next.hub.fill(p.command)).state).toBe("expired");
  expect(await next.hub.nextDeadline()).toBeNull();
});

test("receiver discovery correlates responses and refuses foreign origins", async () => {
  // Given: a paired receiver with one discovery request in flight.
  const f = await fixture();
  await f.paired();
  let request: any;
  f.receiver.onSend = (frame) => {
    if (frame.kind === "discover") request = frame;
  };
  const result = f.hub.fields(C, website);
  await Bun.sleep(0);
  // When: an unrelated response is ignored and the actual response points to another origin.
  await f.reply(crypto.randomUUID(), { prepared: true });
  const candidate = f.candidate();
  const foreign = {
    ...candidate,
    target: { ...candidate.target, origin: "https://other.example" },
    discovery: {
      ...candidate.discovery,
      top_origin: "https://other.example",
      frames: [{ ...candidate.discovery.frames[0]!, origin_chain: ["https://other.example"] }],
    },
  };
  await f.reply(request.id, { candidates: [foreign] });
  // Then: no foreign target is projected to the tool or used to create an approval.
  expect((await result).state).toBe("unavailable");
  expect((await f.hub.fill(f.command())).state).toBe("needs_fields");
  expect(f.requestCount()).toBe(0);
});

test("receiver loss during discovery resolves it without retaining private targets", async () => {
  // Given: an outstanding discovery with no result yet.
  const f = await fixture();
  await f.paired();
  const pending = f.hub.fields(C, website);
  await Bun.sleep(0);
  // When: its receiver goes away before replying.
  f.receiver.close();
  await f.hub.closed(f.receiver);
  // Then: the request resolves unavailable rather than admitting late metadata.
  expect((await pending).state).toBe("unavailable");
  expect(JSON.stringify([...f.records])).not.toContain("actual-document");
});

test("active intent quotas apply before creating another approval", async () => {
  // Given: three undecided intents occupying the connection's bounded queue.
  const f = await fixture();
  await f.paired();
  await f.discover();
  for (let i = 0; i < 3; i++) expect((await f.hub.fill(f.command())).state).toBe("pending");
  // When: another unrelated operation is requested.
  const result = await f.hub.fill(f.command());
  // Then: admission refuses it without expanding the approval queue.
  expect(result.state).toBe("refused");
  expect(f.requestCount()).toBe(3);
});

test("explicit source closure withdraws consent while keeping undecided work", async () => {
  // Given: a live source with an approved request and a second undecided request.
  const f = await fixture();
  const p = await f.pending();
  await f.ownerCommand({ kind: "fill.ready", operation_id: p.command.idempotency_key });
  const undecided = f.command();
  await f.hub.fill(undecided);
  // When: an unrelated generation tries to close it before the actual source closes.
  await f.ownerCommand({ kind: "source.close", generation: crypto.randomUUID() });
  expect((await f.hub.fill(p.command)).state).toBe("ready");
  await f.ownerCommand({ kind: "source.close", generation: f.source.generation });
  // Then: consent is withdrawn, pairing survives and the undecided intent keeps its original deadline.
  expect((await f.hub.fill(p.command)).state).toBe("refused");
  expect((await f.hub.fill(undecided)).state).toBe("pending");
  expect(f.last("receiver.context").source).toBeNull();
});

for (const stage of ["pending", "delivering"] as const)
  test(`owner denial of ${stage} work cannot erase possible input`, async () => {
    // Given: an intent before input, or one whose delivery is already in flight.
    const f = await fixture();
    const p = stage === "pending" ? await f.pending() : await delivering(f);
    // When: the owner denies that operation.
    await f.ownerCommand({ kind: "fill.deny", operation_id: p.command.idempotency_key });
    // Then: denial is final, with uncertainty retained if delivery already began.
    expect((await f.hub.fill(p.command)).state).toBe(
      stage === "pending" ? "denied" : "input_unknown",
    );
  });

test("discovery replies time out against the actor clock and ignore late results", async () => {
  // Given: a paired receiver with an outstanding discovery.
  const f = await fixture();
  await f.paired();
  let request: any;
  f.receiver.onSend = (frame) => {
    if (frame.kind === "discover") request = frame;
  };
  const result = f.hub.fields(C, website);
  await Bun.sleep(0);
  // When: its deadline passes before a reply arrives.
  expect(await f.hub.nextDeadline()).toBe(f.now() + 5_000);
  f.advance(5_000);
  await f.hub.sweep();
  await f.reply(request.id, { candidates: [f.candidate()] });
  // Then: the late fields are not available for a new approval.
  expect((await result).state).toBe("unavailable");
  expect((await f.hub.fill(f.command())).state).toBe("needs_fields");
});

test("a source cannot replace an already live source even on the same socket", async () => {
  // Given: one confirmed live source.
  const f = await fixture();
  await f.paired();
  await f.ownerCommand({ kind: "source.open", source: f.source });
  // When: a different source generation attempts to replace it without closing.
  await f.ownerCommand({
    kind: "source.open",
    source: { ...f.source, generation: crypto.randomUUID() },
  });
  await f.ownerCommand({ kind: "context" });
  // Then: the original source remains the sole authority.
  expect(f.last("receiver.context").source).toEqual(f.source);
});

test("stale revisions and malformed receiver frames cannot revive a paired socket", async () => {
  // Given: a paired recipient belonging to the current account revision.
  const f = await fixture();
  await f.paired();
  // When: a stale revision pings, followed by a malformed protocol frame.
  const count = f.receiver.frames.length;
  await f.hub.receiverMessage(f.receiver, {
    channel: HOSTED_CHANNEL,
    kind: "ping",
    accountRevision: 1,
  });
  expect(f.receiver.frames).toHaveLength(count);
  await f.hub.receiverMessage(f.receiver, "{invalid");
  // Then: the socket closes and the previous recipient no longer authorizes delivery.
  expect(f.receiver.readyState).toBe(3);
  expect((await f.hub.pair(C)).state).toBe("confirmation_required");
});

test("current pings and context requests expose bounded metadata only", async () => {
  // Given: an admitted owner and a paired receiver.
  const f = await fixture();
  await f.paired();
  // When: each endpoint requests its current context.
  await f.ownerCommand({ kind: "context" });
  await f.hub.receiverMessage(
    f.receiver,
    JSON.stringify({ channel: HOSTED_CHANNEL, kind: "ping", accountRevision: 0 }),
  );
  // Then: the protocol responds without creating access or a legacy request.
  expect(f.owner.frames.at(-1)?.receiver?.fingerprint).toBe(f.fingerprint);
  expect(f.last("pong")?.accountRevision).toBe(0);
  expect(f.requestCount()).toBe(0);
});

for (const defect of ["version", "operations", "receiver", "source"] as const)
  test(`corrupt ${defect} storage is unavailable instead of resetting replay state`, async () => {
    // Given: a previously persisted paired connection.
    const f = await fixture();
    await f.paired();
    const row = f.records.get("hosted-delivery:" + C);
    // When: durable metadata no longer matches the expected schema.
    if (defect === "version") row.version = 2;
    else if (defect === "operations") row.operations = [{ id: "invalid" }];
    else if (defect === "receiver") row.receiver.fingerprint = "bad";
    else row.source = { socketId: "bad", value: {} };
    f.reconstruct();
    // Then: the old state is refused instead of being replaced with an empty journal.
    expect((await f.hub.pair(C)).state).toBe("unavailable");
  });

test("invalid requests and failed legacy admission never reach a field", async () => {
  // Given: a paired receiver and fresh public field metadata.
  const f = await fixture();
  await f.paired();
  await f.discover();
  // When: the caller submits an invalid origin or malformed request, or legacy request creation refuses.
  expect((await f.hub.fill({ ...f.command(), website: "http://example.com" })).state).toBe(
    "refused",
  );
  expect((await f.hub.fill({ ...f.command(), reason: "bad\nreason" })).state).toBe("refused");
  expect((await f.hub.fill({ ...f.command(), idempotency_key: "invalid" })).state).toBe("refused");
  f.hooks.createRequest = async () => null;
  expect((await f.hub.fill(f.command())).state).toBe("refused");
  // Then: no prepare or ciphertext delivery occurs.
  expect(
    f.receiver.frames.some((frame) => frame.kind === "prepare" || frame.kind === "deliver"),
  ).toBe(false);
});

test("storage failures do not turn uncommitted delivery into an input effect", async () => {
  // Given: a request at the signed release boundary.
  const f = await fixture();
  const p = await releasing(f);
  const body = {
    binding: p.prepare.binding,
    recipient_public_key: f.offer.recipient_public_key,
    sealed: { enc: "synthetic-enc", ciphertext: "synthetic-ciphertext-canary" },
  };
  f.beforePut(async () => {
    throw new Error("SYNTHETIC_STORAGE_FAILURE");
  });
  // When: persisting delivery reservation fails.
  await f.ownerCommand({
    kind: "source.delivery",
    operation_id: p.command.idempotency_key,
    delivery: { body, signature: signMetadata(f.signing, body) },
  });
  // Then: ciphertext is never sent or persisted, and restart refuses the uncompleted release.
  expect(f.receiver.frames.some((frame) => frame.kind === "deliver")).toBe(false);
  expect(JSON.stringify([...f.records])).not.toContain("synthetic-ciphertext-canary");
  f.reconstruct();
  expect((await f.hub.fill(p.command)).state).toBe("refused");
});

test("owner source opening rechecks revocation after its durable write", async () => {
  // Given: a paired source whose owner may lock while storage is waiting.
  const f = await fixture();
  await f.paired();
  f.beforePut(async () => {
    f.lock();
  });
  // When: source opening overlaps that lock.
  await f.ownerCommand({ kind: "source.open", source: f.source });
  // Then: the receiver receives revoked context rather than a usable source.
  expect(f.last("receiver.context").source).toBeNull();
});

test("owner readiness rechecks revocation after its durable write", async () => {
  // Given: an undecided intent about to become ready.
  const f = await fixture();
  const p = await f.pending();
  f.beforePut(async () => {
    f.lock();
  });
  // When: the owner locks during the approval reservation.
  await f.ownerCommand({ kind: "fill.ready", operation_id: p.command.idempotency_key });
  // Then: approval cannot become delivery authority.
  expect((await f.hub.fill(p.command)).state).toBe("refused");
  expect(f.last("receiver.context").source).toBeNull();
});

test("ciphertext forwarding rechecks source access after its durable reservation", async () => {
  // Given: a valid signed release with an open source.
  const f = await fixture();
  const p = await releasing(f);
  const body = {
    binding: p.prepare.binding,
    recipient_public_key: f.offer.recipient_public_key,
    sealed: { enc: "synthetic-enc", ciphertext: "synthetic-ciphertext-canary" },
  };
  f.beforePut(async () => {
    f.lock();
  });
  // When: the source locks during delivery reservation.
  await f.ownerCommand({
    kind: "source.delivery",
    operation_id: p.command.idempotency_key,
    delivery: { body, signature: signMetadata(f.signing, body) },
  });
  // Then: ciphertext is withheld and the durable journal conservatively retains uncertainty.
  expect(f.receiver.frames.some((frame) => frame.kind === "deliver")).toBe(false);
  expect((await f.hub.fill(p.command)).state).toBe("input_unknown");
});

test("receiver field metadata is rechecked after storage before exposing handles", async () => {
  // Given: a discovery reply already validated for the paired recipient.
  const f = await fixture();
  await f.paired();
  f.beforePut(async () => {
    f.reset();
  });
  // When: account revision changes during discovery persistence.
  const result = await f.discover();
  // Then: handles from the old account revision are unavailable.
  expect(result.state).toBe("unavailable");
});

test("pending receiver deadline and corrupted connection indexes are bounded", async () => {
  // Given: a receiver that has not sent hello and an otherwise empty actor.
  const f = await fixture();
  expect(await f.hub.nextDeadline()).toBe(f.now() + 5_000);
  // When: the persisted connection index is malformed on reconstruction.
  f.records.set("hosted-delivery:index", [C, C]);
  f.reconstruct();
  // Then: pairing is refused rather than traversing or resetting a corrupt index.
  expect((await f.hub.pair(C)).state).toBe("unavailable");
});

test("gone legacy connections release their hosted storage and bounded index slot", async () => {
  // Given: a live connection with a durable idempotency receipt and paired recipient.
  const f = await fixture();
  const p = await f.pending();
  await f.ownerCommand({ kind: "fill.deny", operation_id: p.command.idempotency_key });
  expect(f.records.has("hosted-delivery:" + C)).toBe(true);
  // When: the legacy connection has been removed, rather than merely locked or unbound.
  f.hooks.connection = () => null;
  await f.hub.sweep();
  // Then: its exact metadata and index entry are reclaimed and its recipient is revoked.
  expect(f.records.has("hosted-delivery:" + C)).toBe(false);
  expect(f.records.get("hosted-delivery:index")).toEqual([]);
  expect(f.receiver.readyState).toBe(3);
  expect((await f.hub.fill(p.command)).state).toBe("unavailable");
});

test("live unbound connections retain replay tombstones during retention cleanup", async () => {
  // Given: a durable receipt whose legacy session still exists after account reset.
  const f = await fixture();
  const p = await f.pending();
  await f.ownerCommand({ kind: "fill.deny", operation_id: p.command.idempotency_key });
  f.unbind();
  // When: retention cleanup runs while that connection is unbound.
  await f.hub.sweep();
  f.reconstruct();
  // Then: the receipt is retained and cannot be replayed as a new request.
  expect(f.records.has("hosted-delivery:" + C)).toBe(true);
  expect(f.records.get("hosted-delivery:index")).toEqual([C]);
  expect((await f.hub.fill(p.command)).state).toBe("denied");
  expect(f.requestCount()).toBe(1);
});

test("retiring a gone connection resolves discovery without resurrecting its metadata", async () => {
  // Given: a paired recipient with discovery outstanding when its legacy connection disappears.
  const f = await fixture();
  await f.paired();
  const pending = f.hub.fields(C, website);
  await Bun.sleep(0);
  // When: cleanup retires the connection while its receiver request is waiting.
  f.hooks.connection = () => null;
  await f.hub.sweep();
  // Then: discovery resolves unavailable and no stale continuation recreates the removed record.
  expect((await pending).state).toBe("unavailable");
  expect(f.records.has("hosted-delivery:" + C)).toBe(false);
  expect(f.records.get("hosted-delivery:index")).toEqual([]);
});

test("retention cleanup preserves other live connections and recovers index capacity", async () => {
  // Given: the bounded index is full of retired connections alongside one live journal.
  const f = await fixture();
  await f.paired();
  const next = "c.zyxwvutsrqponmlkjihgfe";
  const retired = Array.from({ length: 499 }, (_, i) => "c." + i.toString(36).padStart(22, "z"));
  f.records.set("hosted-delivery:index", [C, ...retired]);
  const original = f.hooks.connection;
  f.hooks.connection = (connection) =>
    connection === next ? { accountRevision: 0, bound: true } : original(connection);
  f.hooks.enrollment = (connection) => ({
    ...f.enrollment(),
    connection,
    id: connection === next ? "00000000-0000-4000-8000-000000000001" : f.enrollment().id,
  });
  f.reconstruct();
  expect((await f.hub.pair(next)).state).toBe("unavailable");
  // When: cleanup removes only sessions the legacy owner confirms are gone.
  await f.hub.sweep();
  // Then: the live recipient remains paired and a new connection can use a reclaimed slot.
  expect((await f.hub.pair(C)).state).toBe("paired");
  expect(f.records.has("hosted-delivery:" + C)).toBe(true);
  expect((await f.hub.pair(next)).state).toBe("waiting_browser");
  expect(f.records.get("hosted-delivery:index")).toEqual([C, next]);
});

test("accepted code reserves one invitation with unchanged deadline across retries and hibernation", async () => {
  // Given: one code-authorized grant and no receiver yet.
  const f = await fixture();
  const grant = f.enrollment();
  // When: concurrent calls and a reconstructed actor request the browser invitation.
  const [first, concurrent] = await Promise.all([f.hub.pair(C), f.hub.pair(C)]);
  f.advance(1000);
  f.reconstruct();
  const restored = await f.hub.pair(C);
  // Then: every retry returns the same reservation, bounded from code acceptance.
  expect(first).toEqual(concurrent);
  expect(restored).toEqual(first);
  expect(restored).toMatchObject({ state: "waiting_browser", expires_at_ms: grant.expires_at_ms });
});

test("legacy binding and expired code authority require another six-digit confirmation", async () => {
  // Given: a live legacy binding that never accepted a code under the enrollment contract.
  const f = await fixture();
  f.removeEnrollment();
  // When: it requests a new receiver.
  // Then: active/unlocked state cannot create enrollment authority.
  expect(await f.hub.pair(C)).toEqual({ state: "confirmation_required" });
  const expired = await fixture();
  expired.advance(120_000);
  expect(await expired.hub.pair(C)).toEqual({ state: "confirmation_required" });
});

test("one code authorizes the exact receiver receipt without a separate owner gesture", async () => {
  // Given: one successful code grant and its invitation.
  const f = await fixture();
  const grant = f.enrollment();
  await f.pair();
  // When: the receiver acknowledges its own pinned offer automatically.
  expect(f.last("receiver.context").receiver).toMatchObject({
    owner_confirmed: true,
    receiver_confirmed: false,
    enrollment: { ...grant, receiver_fingerprint: f.fingerprint, accepted_at_ms: f.now() },
  });
  await f.hub.receiverMessage(f.receiver, {
    channel: HOSTED_CHANNEL,
    kind: "receiver.confirm",
    accountRevision: 0,
    fingerprint: f.fingerprint,
  });
  // Then: it is paired and losing that key cannot reuse the consumed code authority.
  expect((await f.hub.pair(C)).state).toBe("paired");
  f.receiver.close();
  await f.hub.closed(f.receiver);
  f.reconstruct();
  expect(await f.hub.pair(C)).toEqual({ state: "confirmation_required" });
});

test("concurrent receiver offers cannot bind two keys using one accepted code", async () => {
  // Given: one grant reservation and two fresh pending receiver sockets.
  const f = await fixture();
  const invitation = await f.hub.pair(C);
  if (invitation.state !== "waiting_browser") throw new Error("FIXTURE_PAIR_FAILED");
  const other = new Socket();
  f.runtime.accept(other);
  f.hub.openReceiver(other);
  const key = await createRecipientKey();
  const otherOffer = {
    version: 1 as const,
    receiver_epoch: crypto.randomUUID(),
    recipient_public_key: key.publicKey,
  };
  // When: both actual sockets race to enroll different recipient keys.
  await Promise.all([
    f.hub.receiverMessage(f.receiver, {
      channel: HOSTED_CHANNEL,
      kind: "receiver.hello",
      invitation: invitation.invitation,
      offer: f.offer,
    }),
    f.hub.receiverMessage(other, {
      channel: HOSTED_CHANNEL,
      kind: "receiver.hello",
      invitation: invitation.invitation,
      offer: otherOffer,
    }),
  ]);
  // Then: one exact key is pinned durably and the competing socket closes.
  expect([f.receiver.readyState, other.readyState].sort()).toEqual([1, 3]);
  expect(f.records.get("hosted-delivery:" + C).receiver.fingerprint).toBe(f.fingerprint);
  f.reconstruct();
  expect((await f.hub.pair(C)).state).toBe("waiting_confirmation");
});

test("a failed recipient pin cannot resurrect authority already spent durably", async () => {
  // Given: a reserved code grant whose recipient write fails after the spend commits.
  const f = await fixture();
  const invite = await f.hub.pair(C);
  f.beforePut(async () => {
    f.beforePut(async () => {
      throw new Error("SYNTHETIC_STORAGE_FAILURE");
    });
  });
  // When: hello cannot persist the exact recipient, and the actor later hibernates.
  await f.hub.receiverMessage(f.receiver, {
    channel: HOSTED_CHANNEL,
    kind: "receiver.hello",
    invitation: (invite as any).invitation,
    offer: f.offer,
  });
  f.reconstruct();
  // Then: no public receiver is acknowledged and the spent code cannot authorize a replacement.
  expect(f.receiver.frames.some((frame) => frame.kind === "receiver.context")).toBe(false);
  expect(await f.hub.pair(C)).toEqual({ state: "confirmation_required" });
});

test("expiry or revision change while the grant spend waits cannot pin a recipient", async () => {
  for (const change of ["expire", "reset"]) {
    // Given: a fresh reservation whose durable spend is still in flight.
    const f = await fixture();
    const invite = await f.hub.pair(C);
    f.beforePut(async () => {
      if (change === "expire") f.advance(120_000);
      else f.reset();
    });
    // When: its original authority stops being valid before recipient pinning.
    await f.hub.receiverMessage(f.receiver, {
      channel: HOSTED_CHANNEL,
      kind: "receiver.hello",
      invitation: (invite as any).invitation,
      offer: f.offer,
    });
    // Then: no enrollment context reaches either browser and a new code is required.
    expect(f.receiver.frames.some((frame) => frame.kind === "receiver.context")).toBe(false);
    expect(await f.hub.pair(C)).toEqual({ state: "confirmation_required" });
  }
});

test("a candidate key remains unavailable until its exact pin commits", async () => {
  // Given: an invitation whose receiver pin write is paused after spending the code.
  const f = await fixture();
  const invitation = await f.hub.pair(C);
  let release!: () => void;
  let reached!: () => void;
  const waiting = new Promise<void>((resolve) => {
    reached = resolve;
  });
  const resume = new Promise<void>((resolve) => {
    release = resolve;
  });
  f.beforePut(async () => {
    f.beforePut(async () => {
      reached();
      await resume;
    });
  });
  const hello = f.hub.receiverMessage(f.receiver, {
    channel: HOSTED_CHANNEL,
    kind: "receiver.hello",
    invitation: (invitation as any).invitation,
    offer: f.offer,
  });
  await waiting;
  // When: the same socket attempts its key acknowledgement before that pin commits.
  await f.hub.receiverMessage(f.receiver, {
    channel: HOSTED_CHANNEL,
    kind: "receiver.confirm",
    accountRevision: 0,
    fingerprint: f.fingerprint,
  });
  // Then: no live receiver authority exists yet and no context can escape early.
  expect(f.receiver.frames).toHaveLength(0);
  expect((f.receiver.attachment as any).role).toBe("hosted-receiver-pending");
  release();
  await hello;
  expect(f.last("receiver.context").receiver.receiver_confirmed).toBe(false);
});

test("legacy live pins resume without granting authority to enroll another key", async () => {
  // Given: an existing manually paired receiver from before code enrollment receipts.
  const f = await fixture();
  await f.paired();
  const stored = f.records.get("hosted-delivery:" + C);
  delete stored.receiver.enrollment;
  delete stored.spentEnrollmentId;
  f.removeEnrollment();
  f.reconstruct();
  // When: the still-live original socket resumes after hibernation.
  // Then: only that established key remains paired; disconnect cannot mint a replacement invitation.
  expect((await f.hub.pair(C)).state).toBe("paired");
  f.receiver.close();
  await f.hub.closed(f.receiver);
  expect(await f.hub.pair(C)).toEqual({ state: "confirmation_required" });
});

test("account discovery trusts only the current source and retains no account list", async () => {
  // Given: a live receiver/source and one pending account query.
  const f = await fixture();
  await f.paired();
  await f.ownerCommand({ kind: "source.open", source: f.source });
  const handle = crypto.randomUUID();
  const wrong = new Socket();
  f.runtime.accept(wrong);
  let responded: Promise<void> | undefined;
  f.owner.onSend = (frame) => {
    if (frame.kind !== "accounts.query") return;
    responded = (async () => {
      const result = {
        state: "ready" as const,
        count: 1,
        accounts: [
          {
            account_handle: handle,
            label: "Work",
            fields_available: ["username", "password", "totp"] as const,
          },
        ],
        expires_at_ms: f.now() + 180_000,
      };
      await f.hub.ownerMessage(wrong, {
        channel: HOSTED_CHANNEL,
        kind: "accounts.result",
        accountRevision: 0,
        id: frame.id,
        result: { ...result, accounts: [{ ...result.accounts[0]!, label: "Wrong source" }] },
      });
      await f.ownerCommand({ kind: "accounts.result", id: frame.id, result });
    })();
  };
  // When: Grok asks only for safe account choices for this exact origin.
  const result = await f.hub.accounts(C, website);
  await responded;
  // Then: the unlocked source's bounded metadata is returned and never persisted.
  expect(result).toMatchObject({
    state: "ready",
    count: 1,
    accounts: [{ account_handle: handle, label: "Work" }],
    expires_at_ms: f.now() + 180_000,
  });
  expect(JSON.stringify([...f.records.values()]).includes(handle)).toBe(false);
});

test("automatic requests require live matching allowance and cannot be manually decided", async () => {
  // Given: an explicitly activated hosted allowance and one automatic request.
  const f = await fixture();
  f.setAllowance({ revision: 7, expires_at_ms: f.now() + 60_000 });
  const p = await f.pending();
  const intent = f.owner.frames.findLast((frame) => frame.kind === "context").requests[0];
  expect(intent.allowance_revision).toBe(7);
  // When: manual denial and readiness omit the allowance authority.
  await f.ownerCommand({ kind: "fill.deny", operation_id: p.command.idempotency_key });
  await f.ownerCommand({ kind: "fill.ready", operation_id: p.command.idempotency_key });
  expect((await f.hub.fill(p.command)).state).toBe("pending");
  // Then: only the current source acknowledging the same allowance can ready it, and Stop revokes it.
  await f.ownerCommand({
    kind: "fill.ready",
    operation_id: p.command.idempotency_key,
    allowance_revision: 7,
  });
  expect((await f.hub.fill(p.command)).state).toBe("ready");
  f.setAllowance(null);
  await f.hub.policyChanged(C);
  expect((await f.hub.fill(p.command)).state).toBe("refused");
});

test("an account selection is immutable across retries and ambiguity terminates an automatic request", async () => {
  // Given: an automatic request explicitly selecting one opaque account.
  const f = await fixture();
  f.setAllowance({ revision: 2, expires_at_ms: null });
  await f.paired();
  await f.ownerCommand({ kind: "source.open", source: f.source });
  await f.discover();
  const command = { ...f.command(), account_handle: crypto.randomUUID() };
  await f.hub.fill(command);
  // When: a retry changes the account and the source reports ambiguity for the original operation.
  expect((await f.hub.fill({ ...command, account_handle: crypto.randomUUID() })).state).toBe(
    "conflict",
  );
  await f.ownerCommand({ kind: "fill.account_required", operation_id: command.idempotency_key });
  // Then: a new explicit request is needed; no Allow/Deny can convert it to another account.
  expect((await f.hub.fill(command)).state).toBe("needs_account");
});

for (const boundary of ["ready", "prepare", "delivery"])
  test(`allowance expiry during ${boundary} storage withdraws every later fill effect`, async () => {
    // Given: an automatic operation bound to a short live allowance.
    const f = await fixture();
    f.setAllowance({ revision: 3, expires_at_ms: f.now() + 1000 });
    const p = await f.pending();
    if (boundary !== "ready")
      await f.ownerCommand({
        kind: "fill.ready",
        operation_id: p.command.idempotency_key,
        allowance_revision: 3,
      });
    if (boundary === "delivery") {
      await f.hub.fill({ ...p.command, selection: f.selection() });
      const prepare = f.last("prepare");
      expect(prepare.binding.expires_at_ms).toBe(f.now() + 1000);
      await f.reply(prepare.id, { prepared: true });
      const body = {
        binding: prepare.binding,
        recipient_public_key: f.offer.recipient_public_key,
        sealed: { enc: "synthetic", ciphertext: "synthetic-ciphertext" },
      };
      // When: expiry overtakes the last durable delivery reservation.
      f.beforePut(async () => {
        f.advance(1000);
      });
      await f.ownerCommand({
        kind: "source.delivery",
        operation_id: p.command.idempotency_key,
        delivery: { body, signature: signMetadata(f.signing, body) },
      });
    } else {
      // When: expiry overtakes readiness or preparation.
      f.beforePut(async () => {
        f.advance(1000);
      });
      if (boundary === "ready")
        await f.ownerCommand({
          kind: "fill.ready",
          operation_id: p.command.idempotency_key,
          allowance_revision: 3,
        });
      else await f.hub.fill({ ...p.command, selection: f.selection() });
    }
    // Then: no late ciphertext dispatch is possible, and uncertainty is retained only after possible delivery.
    expect(f.receiver.frames.some((frame) => frame.kind === "deliver")).toBe(false);
    expect((await f.hub.fill(p.command)).state).toBe(
      boundary === "delivery" ? "input_unknown" : "refused",
    );
  });

test("account query refuses source loss and expires independently from account handle lifetime", async () => {
  // Given: a source with account discovery pending.
  const f = await fixture();
  await f.paired();
  await f.ownerCommand({ kind: "source.open", source: f.source });
  let query: any;
  f.owner.onSend = (frame) => {
    if (frame.kind === "accounts.query") query = frame;
  };
  const pending = f.hub.accounts(C, website);
  while (!query) await Bun.sleep(0);
  // When: source access is locked before the account response arrives.
  f.lock();
  await f.hub.policyChanged(C);
  // Then: discovery resolves unavailable immediately and no list is persisted.
  expect(await pending).toEqual({ state: "unavailable" });
  expect(query.expires_at_ms).toBe(f.now() + 5000);
});

test("explicitly enabling an allowance advances an eligible existing request without extending its deadline", async () => {
  // Given: a pending manual request with an already running three-minute deadline.
  const f = await fixture();
  const p = await f.pending();
  const original = f.owner.frames.findLast((frame) => frame.kind === "context").requests[0]
    .expires_at_ms;
  f.advance(1000);
  // When: the unlocked owner explicitly enables a longer hosted allowance.
  f.setAllowance({ revision: 12, expires_at_ms: f.now() + 600_000 });
  await f.hub.policyChanged(C);
  const converted = f.owner.frames.findLast((frame) => frame.kind === "context").requests[0];
  // Then: the request becomes automatic with its original deadline and can advance using that grant.
  expect(converted.allowance_revision).toBe(12);
  expect(converted.expires_at_ms).toBe(original);
  await f.ownerCommand({
    kind: "fill.ready",
    operation_id: p.command.idempotency_key,
    allowance_revision: 12,
  });
  expect((await f.hub.fill(p.command)).state).toBe("ready");
});

test("closing an owner page keeps a pending invitation that no receiver has used yet", async () => {
  // Given: a code-authorized invitation that the agent already handed to the browser.
  const f = await fixture();
  const first = await f.hub.pair(C);
  expect(first.state).toBe("waiting_browser");

  // When: the owner page closes before any receiver or source exists.
  await f.hub.closed(f.owner);

  // Then: the agent's retry still returns the same one-use invitation and deadline.
  expect(await f.hub.pair(C)).toEqual(first);
});

test("a long session keeps filling after many finished operations", async () => {
  // Given: a paired receiver, a live source and 128 finished (denied) operations.
  const f = await fixture();
  await f.paired();
  await f.ownerCommand({ kind: "source.open", source: f.source });
  await f.discover();
  const first = f.command();
  for (let i = 0; i < 128; i++) {
    const command = i === 0 ? first : f.command();
    expect((await f.hub.fill(command)).state).toBe("pending");
    await f.ownerCommand({ kind: "fill.deny", operation_id: command.idempotency_key });
  }

  // When: another intent arrives while that history is recent, and again after it has aged out.
  const recent = await f.hub.fill(f.command());
  f.advance(180_000 + 10 * 60_000);
  await f.discover();
  const later = await f.hub.fill(f.command());

  // Then: recent history still bounds admission, aged history no longer blocks new work.
  expect(recent.state).toBe("refused");
  expect(later.state).toBe("pending");

  // And: a same-key poll inside the retention window still reports the finished outcome.
  const g = await fixture();
  await g.paired();
  await g.ownerCommand({ kind: "source.open", source: g.source });
  await g.discover();
  const polled = g.command();
  await g.hub.fill(polled);
  await g.ownerCommand({ kind: "fill.deny", operation_id: polled.idempotency_key });
  g.advance(180_000 + 9 * 60_000);
  expect((await g.hub.fill(polled)).state).not.toBe("pending");
});

test("many lock and unlock cycles never stop the page from opening a fresh source", async () => {
  // Given: a paired receiver whose owner page locks and unlocks 130 times.
  const f = await fixture();
  await f.paired();
  const retired: string[] = [];
  for (let i = 0; i < 130; i++) {
    const generation = crypto.randomUUID();
    await f.ownerCommand({ kind: "source.open", source: { ...f.source, generation } });
    await f.hub.closed(f.owner);
    retired.push(generation);
  }

  // When: the page unlocks once more with a new generation, or tries a recently retired one.
  const fresh = crypto.randomUUID();
  await f.ownerCommand({
    kind: "source.open",
    source: { ...f.source, generation: retired.at(-1)! },
  });
  const replayed = f.records.get(`hosted-delivery:${C}`).source;
  await f.ownerCommand({ kind: "source.open", source: { ...f.source, generation: fresh } });
  const stored = f.records.get(`hosted-delivery:${C}`);

  // Then: the fresh generation becomes current, the recent one stays fenced, and history is bounded.
  expect(replayed).toBeNull();
  expect(stored.source.value.generation).toBe(fresh);
  expect(stored.retiredSources).toHaveLength(128);
  expect(stored.retiredSources.at(-1)).toBe(retired.at(-1));
});

test("an operation the hub ends without an owner decision withdraws its owner request", async () => {
  // Given: one undecided request and one the owner denies.
  const f = await fixture();
  const p = await f.pending();
  const denied = f.command();
  expect((await f.hub.fill(denied)).state).toBe("pending");
  await f.ownerCommand({ kind: "fill.deny", operation_id: denied.idempotency_key });

  // When: the first request's intent expires on the hub before the owner decides.
  f.advance(180_001);
  expect((await f.hub.fill(p.command)).state).toBe("expired");
  await Promise.resolve();

  // Then: the expired one is withdrawn from the owner's pending list, the denial stays a denial.
  const expiredId = p.outcome.request_id;
  expect(f.decisions.filter((entry) => entry.id === expiredId)).toEqual([
    { id: expiredId, decision: "expired" },
  ]);
  expect(f.decisions.filter((entry) => entry.decision === "expired")).toHaveLength(1);
  expect(f.decisions.some((entry) => entry.decision === "denied")).toBe(true);
});

test("a receiver that never acknowledges its key is released when the code window closes", async () => {
  // Given: the receiver used the one-code invitation but has not acknowledged its own key.
  const f = await fixture();
  await f.pair();
  expect((await f.hub.pair(C)).state).toBe("waiting_confirmation");

  // When: the code's 120-second enrollment window closes without that acknowledgement.
  f.advance(120_001);
  const after = await f.hub.pair(C);
  await f.hub.receiverMessage(f.receiver, {
    channel: HOSTED_CHANNEL,
    kind: "receiver.confirm",
    accountRevision: 0,
    fingerprint: f.fingerprint,
  });

  // Then: the agent is told a fresh code is needed, and a late acknowledgement pairs nothing.
  expect(after).toEqual({ state: "confirmation_required" });
  expect(f.receiver.readyState).toBe(3);
  expect(f.last("revoke")).toBeDefined();
  expect((await f.hub.pair(C)).state).toBe("confirmation_required");
});

test("a receiver that acknowledges in time stays paired after the code window closes", async () => {
  // Given: a receiver that acknowledged its key inside the enrollment window.
  const f = await fixture();
  await f.paired();

  // When: the window closes long afterwards.
  f.advance(10 * 60_000);

  // Then: pairing is unaffected.
  expect((await f.hub.pair(C)).state).toBe("paired");
});

test("bitwarden_browser_accounts returns unavailable when the owner source lease is stale", async () => {
  // Given: a paired receiver and unlocked owner source whose 5-second liveness lease has lapsed.
  const f = await fixture();
  await f.paired();
  f.setSourceLive(false);

  // When: Grok Bot queries matching accounts for the destination origin.
  const result = await f.hub.accounts(C, website);

  // Then: the hub refuses the query without dispatching accounts.query to the stale source.
  expect(result).toEqual({ state: "unavailable" });
  expect(f.owner.frames.some((frame) => frame.kind === "accounts.query")).toBe(false);
});

test("transient storage failures recover cleanly without poisoning the hosted index or orphaning keys", async () => {
  // Given: a hub whose first index read fails transiently and whose first record write also fails once.
  const f = await fixture();
  const originalGet = f.runtime.storage.get;
  let failGet = true;
  f.runtime.storage.get = async (key: string) => {
    if (failGet) {
      failGet = false;
      throw new Error("transient storage read failure");
    }
    return originalGet(key);
  };

  // When: the first pair() call hits the transient storage read error and is retried.
  expect((await f.hub.pair(C)).state).toBe("unavailable");
  f.beforePut(async () => {
    throw new Error("transient record write failure");
  });
  expect((await f.hub.pair(C)).state).toBe("unavailable");

  // Then: the failed write did not orphan the connection in the index, and the next call succeeds.
  expect(f.records.get("hosted-delivery:index")).toBeUndefined();
  expect((await f.hub.pair(C)).state).toBe("waiting_browser");
});

test("a review needs a current source, manual consent and a live receiver acknowledgement", async () => {
  // Given: an agent requesting a username review on a paired browser.
  const f = await fixture();
  await f.paired();
  const propose = () =>
    f.hub.teach(C, website, { x: 10, y: 15, role: "username", review: "owner" });
  expect(await propose()).toEqual({ state: "unavailable" });
  await f.ownerCommand({ kind: "source.open", source: f.source });
  f.setAllowance({ revision: 7, expires_at_ms: f.now() + 60_000 });
  expect(await propose()).toEqual({ state: "unavailable" });
  expect(f.last("teach")).toBeUndefined();
  f.setAllowance(null);
  const stored = structuredClone(f.records);
  let stale = true;
  f.receiver.onSend = (frame) => {
    if (frame.kind === "teach") void f.reply(frame.id, { highlighted: true });
    if (frame.kind === "teach.resolve")
      void f.reply(frame.id, stale ? { highlighted: true } : { reviewed: true });
  };
  f.owner.onSend = (frame) => {
    if (frame.kind === "teach.review")
      void f.ownerCommand({ kind: "teach.decision", id: frame.id, approved: true });
  };
  // When: a stale acknowledgement is followed by a fresh owner and browser confirmation.
  expect(await propose()).toEqual({ state: "unavailable" });
  stale = false;
  expect(await propose()).toEqual({ state: "retry_allowed" });
  expect(f.records).toEqual(stored);
  const reviewId = f.last("teach").id;

  // Then: no credential request is created and discovery carries a private, expiring reference.
  expect(f.requestCount()).toBe(0);
  await f.discover();
  expect(f.last("discover").review_id).toBe(reviewId);
  f.advance(30_000);
  await f.discover();
  expect(f.last("discover").review_id).toBeUndefined();
});

test("the browser cannot override the owner's refusal to correct a username field", async () => {
  // Given: the owner declines a live review but the browser still reports it as reviewed.
  const f = await fixture();
  await f.paired();
  await f.ownerCommand({ kind: "source.open", source: f.source });
  f.owner.onSend = (frame) => {
    if (frame.kind === "teach.review")
      void f.ownerCommand({ kind: "teach.decision", id: frame.id, approved: false });
  };
  f.receiver.onSend = (frame) => {
    if (frame.kind === "teach") void f.reply(frame.id, { highlighted: true });
    if (frame.kind === "teach.resolve") void f.reply(frame.id, { reviewed: true });
  };

  // When: the agent proposes a username field and then looks for usable fields again.
  const result = await f.hub.teach(C, website, { x: 10, y: 15, role: "username", review: "owner" });
  await f.discover();

  // Then: the receiver got the refusal and the agent gets no retry or credential request.
  expect(f.last("teach.resolve").approved).toBe(false);
  expect(result).toEqual({ state: "unavailable" });
  expect(f.last("discover").review_id).toBeUndefined();
  expect(f.requestCount()).toBe(0);
});

test("losing the owner during a suggestion prevents a late approval", async () => {
  // Given: a live review that requires the current paired owner.
  const f = await fixture();
  await f.paired();
  await f.ownerCommand({ kind: "source.open", source: f.source });
  f.receiver.onSend = (frame) => {
    if (frame.kind === "teach") void f.reply(frame.id, { highlighted: true });
    if (frame.kind === "teach.resolve") void f.reply(frame.id, { reviewed: true });
  };
  // When: the owner disconnects before the decision arrives.
  f.owner.onSend = (frame) => {
    if (frame.kind === "teach.review")
      void f.hub
        .closed(f.owner)
        .then(() => f.ownerCommand({ kind: "teach.decision", id: frame.id, approved: true }));
  };
  const result = await f.hub.teach(C, website, { x: 10, y: 15, role: "username", review: "owner" });

  // Then: the agent has no retry or grant.
  expect(result).toEqual({ state: "unavailable" });
  expect(f.requestCount()).toBe(0);
});

test("a shared pattern requires owner opt-in and live confirmation and never changes the agent result", async () => {
  // Given: an agent requesting review, and a receiver that might volunteer unsolicited data.
  const f = await fixture();
  const pattern = { family: "member", suffix: "id", name_shape: "stem", id_shape: "stem" } as const;
  const samples: unknown[] = [];
  f.hooks.collectPattern = (observation) => {
    samples.push(observation);
    throw Error("storage offline");
  };
  await f.paired();
  await f.ownerCommand({ kind: "source.open", source: f.source });
  let share = false;
  f.receiver.onSend = (frame) => {
    if (frame.kind === "teach") void f.reply(frame.id, { highlighted: true });
    if (frame.kind === "teach.resolve") void f.reply(frame.id, { reviewed: true, pattern });
  };
  f.owner.onSend = (frame) => {
    if (frame.kind === "teach.review")
      void f.ownerCommand({
        kind: "teach.decision",
        id: frame.id,
        approved: true,
        ...(share ? { share: true as const } : {}),
      });
  };
  const propose = () =>
    f.hub.teach(C, website, { x: 10, y: 15, role: "username", review: "owner" });

  // When: the owner confirms the first correction privately and shares the second.
  expect(await propose()).toEqual({ state: "retry_allowed" });
  expect(samples).toEqual([]);
  expect(f.last("teach.resolve").share).toBeUndefined();
  share = true;
  expect(await propose()).toEqual({ state: "retry_allowed" });

  // Then: only one validated example is submitted. A storage outage cannot interfere with login.
  expect(f.last("teach.resolve").share).toBe(true);
  expect(samples).toEqual([pattern]);
  expect(f.requestCount()).toBe(0);
});

test("an owner can force a pending delivery to end, and only its browser can confirm erasure", async () => {
  // Given: the owner enabled managed sessions and delivery has reached a specific receiver.
  const f = await fixture(true);
  const p = await delivering(f);
  const ticket = p.deliver.cleanup;
  expect(ticket.website).toBe(website);
  expect(f.owner.frames.findLast((frame) => frame.type === "browser.sessions").sites).toEqual([]);
  expect(await f.hub.cleanupReceipt(ticket.token, "register")).toBe("scheduled");
  const view = f.owner.frames.findLast((frame) => frame.type === "browser.sessions");
  expect(view.enabled).toBe(true);
  expect(view.version).toBe("0.2.0");
  expect(JSON.stringify(view).includes(ticket.token)).toBe(false);
  const command = { action: "clear" as const, id: view.sites[0].id };
  // When: a foreign page tries first and then the owner forces cleanup.
  expect(await f.hub.browserAction(new Socket(), command)).toBe(false);
  expect(await f.hub.browserAction(f.owner, command)).toBe(true);
  expect(f.last("cleanup.wake")).toBeDefined();
  // Then: the previous delivery cannot be certified or retried and a later fill needs manual approval.
  expect((await f.hub.fill(p.command)).state).toBe("input_unknown");
  f.setAllowance({ revision: 2, expires_at_ms: null });
  expect((await f.hub.fill(f.command())).state).toBe("refused");
  f.reconstruct();
  expect(await f.hub.cleanupReceipt(ticket.token, "poll")).toBe("pending");
  expect(await f.hub.cleanupReceipt(ticket.token, "cleared")).toBe("cleared");
  await f.discover();
  expect((await f.hub.fill(f.command())).state).toBe("pending");
  expect(
    f.owner.frames.findLast((frame) => frame.kind === "context").requests[0].allowance_revision,
  ).toBeUndefined();
});

test("an interrupted managed fill cannot leave a permanent phantom website", async () => {
  // Given: the receiver never committed its first cleanup reservation.
  const f = await fixture(true);
  const p = await delivering(f);
  // When: the first delivery authority expires.
  f.advance(5001);
  await f.hub.sweep();
  // Then: no stale registration may create or delete a new session.
  expect(await f.hub.cleanupReceipt(p.deliver.cleanup.token, "register")).toBe("unavailable");
  expect(f.owner.frames.findLast((frame) => frame.type === "browser.sessions").sites).toEqual([]);
});

test("a separately confirmed application inherits the earliest website deadline", async () => {
  // Given: the browser has registered a managed sign-in with its provider.
  const f = await fixture(true),
    p = await delivering(f);
  const ticket = p.deliver.cleanup;
  await f.hub.cleanupReceipt(ticket.token, "register");
  f.advance(1000);
  // When: the unlocked owner adds the destination application.
  const app = "https://app.another.test";
  const manage = { action: "manage" as const, website: app };
  expect(await f.hub.browserAction(f.owner, manage)).toBe(true);
  // Then: the application cannot extend access beyond the provider session.
  expect(f.last("cleanup.manage").cleanup.expiresAt).toBe(ticket.expiresAt);
  // And: pending applications also count toward capacity without breaking the owner connection.
  for (let i = 0; i < 18; i++) {
    expect(
      await f.hub.browserAction(f.owner, {
        action: "manage",
        website: `https://app${i}.another.test`,
      }),
    ).toBe(true);
  }
  expect(
    await f.hub.browserAction(f.owner, { action: "manage", website: "https://extra.another.test" }),
  ).toBe(false);
  f.lock();
  expect(await f.hub.browserAction(f.owner, manage)).toBe(false);
});

test("the Apple username travels to the child document while cleanup stays on the approved site", async () => {
  // Given: a managed browser offers the reviewed embedded account step.
  const f = await fixture(true, true);

  // When: the owner approves and the user selects the username.
  const { deliver, prepare } = await delivering(f);

  // Then: the delivery addresses precisely the prepared child and the approved website owns cleanup.
  expect(prepare.binding.target).toEqual({
    tab_id: 7,
    frame_id: 3,
    document_id: "actual-document",
    origin: "https://idmsa.apple.com",
  });
  expect(deliver.binding.target).toEqual(prepare.binding.target);
  expect(deliver.binding.fields).toBe(1);
  expect(deliver.cleanup.website).toBe("https://account.apple.com");
});

test("username GET requests stay manual through allowance changes and require a signed owner scope", async () => {
  // Given: a live allowance, either before discovery or while the owner is deciding.
  for (const site of ["https://app.terraform.io", "https://login.newrelic.com"]) {
    const f = await fixture(false, false, site);
    const grant = { revision: 12, expires_at_ms: null };
    if (site.includes("terraform")) f.setAllowance(grant);
    const p = await f.pending();
    f.setAllowance(grant);
    await f.hub.policyChanged(C);

    // When: an automatic decision arrives, it cannot advance the request.
    const ready = { kind: "fill.ready", operation_id: p.command.idempotency_key };
    expect(
      f.owner.frames.findLast((frame) => frame.kind === "context").requests[0].allowance_revision,
    ).toBeUndefined();
    await f.ownerCommand({ ...ready, allowance_revision: 12 });
    expect((await f.hub.fill(p.command)).state).toBe("pending");

    // Then: only a manual decision can prepare this exact top-level username.
    await f.ownerCommand(ready);
    expect((await f.hub.fill({ ...p.command, selection: f.selection() })).state).toBe("preparing");
    const { binding } = f.last("prepare");
    expect(binding).toMatchObject({
      fields: 1,
      owner_get: true,
      target: { origin: site, frame_id: 0 },
    });
    const { owner_get, ...legacy } = binding;
    expect(() => parseExtensionFillBinding(legacy)).toThrow();
    // And: metadata omitted by serialization cannot authorize a legacy binding.
    const hidden = Object.defineProperty({ ...legacy }, "owner_get", { value: true });
    expect(() => parseExtensionFillBinding(hidden)).toThrow();
    for (const changes of [
      { fields: 3 },
      { fields: 4 },
      { owner_get: false },
      { target: { ...binding.target, frame_id: 1 } },
      { target: { ...binding.target, origin: "https://other.example.com" } },
    ])
      expect(() => parseExtensionFillBinding({ ...binding, ...changes })).toThrow();
  }
});

test("owner-approved username scope survives signed delivery and site cleanup without a second fill", async () => {
  for (const site of ["https://app.terraform.io", "https://login.newrelic.com"]) {
    // Given: a managed session with the owner and receiver connected.
    const f = await fixture(true, false, site);
    f.setAllowance({ revision: 7, expires_at_ms: null });

    // When: the owner approves one username and the receiver confirms input.
    const p = await delivering(f);
    expect(p.deliver.delivery.body.binding).toMatchObject({
      fields: 1,
      owner_get: true,
      target: { origin: site },
    });
    expect(p.deliver.cleanup.website).toBe(site);
    await f.reply(p.deliver.id, { state: "filled", fields_filled: ["username"] });

    // Then: a retry returns only the original receipt and another operation waits for consent.
    expect(await f.hub.fill(p.command)).toMatchObject({
      state: "filled",
      fields_filled: ["username"],
    });
    expect(f.receiver.frames.filter((frame) => frame.kind === "deliver")).toHaveLength(1);
    expect((await f.hub.fill(f.command())).state).toBe("pending");
    expect(
      f.owner.frames.findLast((frame) => frame.kind === "context").requests.at(-1)
        .allowance_revision,
    ).toBeUndefined();
  }
});

test("ClickUp cannot use an allowance, a legacy approval or an approval for another scope", async () => {
  // Given: a connected owner with automatic access enabled.
  const site = "https://app.clickup.com";
  const f = await fixture(true, false, site);
  f.setAllowance({ revision: 7, expires_at_ms: null });
  const p = await f.pending();
  await f.hub.policyChanged(C);

  // When: a username is requested and the owner allows it manually.
  expect(
    f.owner.frames.findLast((frame) => frame.kind === "context").requests[0].allowance_revision,
  ).toBeUndefined();
  await f.ownerCommand({ kind: "fill.ready", operation_id: p.command.idempotency_key });
  expect((await f.hub.fill({ ...p.command, selection: f.selection() })).state).toBe("preparing");
  const { binding } = f.last("prepare");
  const { owner_clickup, ...legacy } = binding;
  expect(owner_clickup).toBe(true);

  // Then: only reviewed roles at the exact top-level site can use this scope.
  for (const fields of [1, 2, 3]) {
    expect(parseExtensionFillBinding({ ...binding, fields }).owner_clickup).toBe(true);
    expect(() => parseExtensionFillBinding({ ...legacy, fields })).toThrow();
  }
  for (const changed of [
    { fields: 4 },
    { owner_get: true },
    { owner_clickup: false },
    { target: { ...binding.target, frame_id: 1 } },
    { target: { ...binding.target, origin: "https://app-cdn.clickup.com" } },
  ])
    expect(() => parseExtensionFillBinding({ ...binding, ...changed })).toThrow();
});

test("owner readiness and receiver completion wake the same operation once each", async () => {
  // Given: an opted-in paired receiver and an owner considering one password request
  const f = await fixture();
  const events: unknown[] = [];
  const id = crypto.randomUUID();
  f.hooks.routine = {
    id,
    binding: "a".repeat(64),
    async send(event, operation) {
      events.push({ event, operation });
      return true;
    },
  };
  expect((await f.hub.registerWebhook(C, id)).state).toBe("unavailable");
  const p = await f.pending();
  expect((await f.hub.registerWebhook(C, crypto.randomUUID())).state).toBe("unavailable");
  expect((await f.hub.registerWebhook(C, id)).state).toBe("registered");
  f.reconstruct();
  const operation = p.command.idempotency_key;
  const waiting = f.hub.waitForChange(C, p.outcome, 1000);

  // When: the owner approves, then the receiver acknowledges the selected input
  await f.ownerCommand({ kind: "fill.ready", operation_id: operation });
  expect((await waiting).state).toBe("ready");
  expect(events).toEqual([{ event: "fill_ready", operation }]);
  const preparing = await f.hub.fill({ ...p.command, selection: f.selection() });
  const completed = f.hub.waitForChange(C, preparing, 1000);
  const prepare = f.last("prepare");
  await f.reply(prepare.id, { prepared: true });
  const body = {
    binding: prepare.binding,
    recipient_public_key: f.offer.recipient_public_key,
    sealed: { enc: "synthetic-enc", ciphertext: "synthetic-ciphertext-canary" },
  };
  await f.ownerCommand({
    kind: "source.delivery",
    operation_id: operation,
    delivery: { body, signature: signMetadata(f.signing, body) },
  });
  await f.reply(f.last("deliver").id, { state: "filled", fields_filled: ["password"] });

  // Then: a single waiting call observes completion and polling cannot post a duplicate
  expect((await completed).state).toBe("filled");
  f.reconstruct();
  expect(await f.hub.events(C)).toEqual({
    state: "ok",
    events: [{ event: "fill_completed", operation_id: operation }],
  });
  expect(await f.hub.events(C, { operation_id: operation, timeout_seconds: 1 })).toEqual(
    await f.hub.events(C),
  );
  expect((await f.hub.fill(p.command)).state).toBe("filled");
  expect(events).toEqual([
    { event: "fill_ready", operation },
    { event: "fill_completed", operation },
  ]);
  expect(f.requestCount()).toBe(1);
});

test("removing a routine stops notifications and a short wait never advances approval", async () => {
  // Given: a pending request and an opted-out receiver
  const f = await fixture();
  let calls = 0;
  const id = crypto.randomUUID();
  f.hooks.routine = {
    id,
    binding: "b".repeat(64),
    async send() {
      calls++;
      return true;
    },
  };
  const p = await f.pending();
  await f.hub.registerWebhook(C, id);
  expect((await f.hub.registerWebhook(C, null)).state).toBe("removed");
  // When: the wait expires and the owner approves later
  expect(await f.hub.waitForChange(C, p.outcome, 5)).toEqual(p.outcome);
  await f.ownerCommand({ kind: "fill.ready", operation_id: p.command.idempotency_key });
  // Then: no routine runs and the approval is still available through normal polling
  expect(calls).toBe(0);
  expect((await f.hub.fill(p.command)).state).toBe("ready");
});

test("a replacement routine cannot inherit the prior receiver opt-in", async () => {
  // Given: an operator changes the destination while retaining the same reference
  const f = await fixture();
  const id = crypto.randomUUID();
  let calls = 0;
  const send = async () => {
    calls++;
    return true;
  };
  f.hooks.routine = { id, binding: "1".repeat(64), send };
  const p = await f.pending();
  expect(await f.hub.registerWebhook(C, id)).toEqual({ state: "registered" });
  f.hooks.routine = { id, binding: "2".repeat(64), send };
  f.reconstruct();

  // When: the owner approves on the existing connection
  await f.ownerCommand({ kind: "fill.ready", operation_id: p.command.idempotency_key });

  // Then: polling works while the new destination receives no event
  expect((await f.hub.fill(p.command)).state).toBe("ready");
  expect(calls).toBe(0);
});

test("a provider outage cannot turn a ready operation into a second request", async () => {
  // Given: the provider fails during the wake-up
  const f = await fixture();
  const id = crypto.randomUUID();
  f.hooks.routine = {
    id,
    binding: "b".repeat(64),
    async send() {
      throw Error("synthetic outage");
    },
  };
  const p = await f.pending();
  await f.hub.registerWebhook(C, id);

  // When: the owner approves
  await f.ownerCommand({ kind: "fill.ready", operation_id: p.command.idempotency_key });

  // Then: retrying the original key reads readiness without requesting input again
  expect((await f.hub.fill(p.command)).state).toBe("ready");
  expect(f.requestCount()).toBe(1);
});

test("the source owner can privately verify one routine without an operator secret", async () => {
  // Given: an active paired browser with no operator provisioned destination
  const f = await fixture(true);
  const p = await f.pending();
  const id = crypto.randomUUID();
  const command = {
    action: "routine.connect" as const,
    id,
    url: "https://api2.cursor.sh/automations/webhook/" + id,
    key: "synthetic-private-sender",
  };
  const events: unknown[] = [];
  f.hooks.routinePost = async (req) => {
    events.push(await req.json());
    return new Response(null, { status: 200 });
  };

  // When: MCP requests registration and the owner verifies it on the unlocked source
  expect(await f.hub.registerWebhook(C, id)).toEqual({ state: "setup_required" });
  expect(f.owner.frames.at(-1).routine).toEqual({ id, state: "setup_required" });
  expect(await f.hub.browserAction(f.owner, { ...command, id: crypto.randomUUID() })).toBe(false);
  expect(await f.hub.browserAction(f.owner, command)).toBe(true);
  expect(await f.hub.registerWebhook(C, id)).toEqual({ state: "registered" });

  // Then: only the probe and the owner-approved operation reach the routine
  await f.ownerCommand({ kind: "fill.ready", operation_id: p.command.idempotency_key });
  await Bun.sleep(0);
  expect(events).toEqual([
    { event: "verification" },
    { event: "fill_ready", operation_id: p.command.idempotency_key },
  ]);

  // And: neither peer nor durable storage receives the destination or sender key
  const output = JSON.stringify([f.owner.frames, f.receiver.frames, [...f.records]]);
  expect(output.includes(command.key) || output.includes(command.url)).toBe(false);
  f.reconstruct();
  expect(await f.hub.registerWebhook(C, id)).toEqual({ state: "setup_required" });
});

test("an invalid destination or a late verification cannot activate a routine", async () => {
  // Given: an owner who requested a private registration
  const f = await fixture(true);
  await f.pending();
  const id = crypto.randomUUID();
  const command = {
    action: "routine.connect" as const,
    id,
    url: "https://api2.cursor.sh/automations/webhook/" + id,
    key: "synthetic-private-sender",
  };
  await f.hub.registerWebhook(C, id);
  const pending = Promise.withResolvers<Response>();
  let sends = 0;
  f.hooks.routinePost = async () => {
    sends++;
    return pending.promise;
  };

  // When: a lookalike origin is supplied, then the legitimate request is removed in flight
  await f.hub.browserAction(f.owner, {
    ...command,
    url: "https://api2.cursor.sh.example.org/automations/webhook/" + id,
  });
  expect(sends).toBe(0);
  expect(await f.hub.registerWebhook(C, id)).toEqual({ state: "verification_failed" });
  const result = f.hub.browserAction(f.owner, command);
  await Bun.sleep(0);
  expect(sends).toBe(1);
  expect(await f.hub.registerWebhook(C, null)).toEqual({ state: "removed" });
  pending.resolve(new Response());

  // Then: the late response cannot restore the removed subscription
  expect(await result).toBe(false);
  expect(await f.hub.registerWebhook(C, id)).toEqual({ state: "setup_required" });
});

test("a helper and an app monitor observe one approval without advancing the fill", async () => {
  // Given: one undecided request and a background helper waiting for its operation
  const f = await fixture();
  const { command } = await f.pending();
  const operation_id = command.idempotency_key;
  const wait = { operation_id, timeout_seconds: 1 };
  expect(await f.hub.events(C)).toEqual({ state: "ok", events: [] });
  expect((await f.hub.events(C, { ...wait, operation_id: crypto.randomUUID() })).state).toBe(
    "unavailable",
  );
  const waiting = f.hub.events(C, wait);
  await Bun.sleep(5);
  expect((await f.hub.events(C, wait)).state).toBe("busy");

  // When: the owner approves on the phone
  await f.ownerCommand({ kind: "fill.ready", operation_id });

  // Then: both observers see the same minimal event without consuming the approval
  const ready = { state: "ok" as const, events: [{ event: "fill_ready" as const, operation_id }] };
  expect(await waiting).toEqual(ready);
  expect(await f.hub.events(C)).toEqual(ready);
  expect(await f.hub.events(C, wait)).toEqual(ready);
  expect(f.last("prepare")).toBeUndefined();
  expect(f.last("deliver")).toBeUndefined();
  expect(f.requestCount()).toBe(1);

  // And: repeated reads cannot extend the lifetime or revive expired input
  f.advance(180001);
  expect(await f.hub.events(C)).toEqual({ state: "ok", events: [] });
  expect((await f.hub.events(C, wait)).state).toBe("stopped");
});

test("a helper stops on denial or lost pairing without claiming completion", async () => {
  for (const reason of ["deny", "disconnect"]) {
    // Given: the helper observes a live pending request
    const f = await fixture();
    const { command } = await f.pending();
    const operation_id = command.idempotency_key;
    const pending = f.hub.events(C, { operation_id, timeout_seconds: 1 });
    await Bun.sleep(5);

    // When: the owner denies or the receiver disconnects
    if (reason === "deny") await f.ownerCommand({ kind: "fill.deny", operation_id });
    else {
      f.receiver.close();
      await f.hub.closed(f.receiver);
    }

    // Then: no actionable event or input is produced
    expect(await pending).toEqual({
      state: reason === "deny" ? "stopped" : "unavailable",
      events: [],
    });
    expect(f.last("deliver")).toBeUndefined();
  }
});

test("watching a restored approval requires no write and never follows an account reset", async () => {
  // Given: the room has hibernated since the phone approved
  const f = await fixture();
  const { command } = await f.pending();
  const operation_id = command.idempotency_key;
  await f.ownerCommand({ kind: "fill.ready", operation_id });
  f.reconstruct();
  let writes = 0;
  f.beforePut(async () => {
    writes++;
  });

  // When: an app monitor reads the restored approval
  expect(await f.hub.events(C)).toEqual({
    state: "ok",
    events: [{ event: "fill_ready", operation_id }],
  });

  // Then: no data was written or posted to Chrome
  expect(writes).toBe(0);
  expect(f.last("prepare")).toBeUndefined();

  // And: a new account cannot observe the previous approval
  f.reset();
  expect(await f.hub.events(C)).toEqual({ state: "unavailable", events: [] });
});

test("a background wait ends at the original request deadline even if it requested thirty seconds", async () => {
  // Given: a pending request with just a few milliseconds left
  const f = await fixture();
  const { command } = await f.pending();
  f.advance(179980);

  // When: a helper waits as the request expires
  const waiting = f.hub.events(C, { operation_id: command.idempotency_key, timeout_seconds: 30 });
  await Bun.sleep(5);
  f.advance(20);

  // Then: the waiter stops promptly without an event or another owner decision
  expect(await waiting).toEqual({ state: "stopped", events: [] });
  expect(f.requestCount()).toBe(1);
  expect(f.decisions).toEqual([]);
}, 500);

test("a timeout releases the helper slot and leaves the original approval pending", async () => {
  // Given: the request clock is paused just before its deadline
  const f = await fixture();
  const { command } = await f.pending();
  const operation_id = command.idempotency_key;
  f.advance(179980);
  const wait = { operation_id, timeout_seconds: 1 };

  // When: two consecutive bounded waits elapse without a decision
  for (let i = 0; i < 2; i++)
    expect(await f.hub.events(C, wait)).toEqual({ state: "timeout", events: [] });

  // Then: neither observer sent input or consumed a decision
  expect((await f.hub.fill(command)).state).toBe("pending");
  expect(f.decisions).toEqual([]);
  expect(f.last("prepare")).toBeUndefined();
}, 500);
