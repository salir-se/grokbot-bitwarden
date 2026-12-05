import { expect, test } from "bun:test";

import {
  createRecipientKey,
  extensionReceiverFingerprint,
  type HostedOwnerCommand,
  type HostedOwnerFrame,
  sealRecipient,
  SecretBytes,
} from "@salir/gbb-common/browser";

import { createHostedOwner, type HostedOwnerViewState } from "../pairing-app/hosted-owner.ts";
import type { UnlockController } from "../pairing-app/unlock/controller.ts";

async function fixture(count = 1) {
  const recipient = await createRecipientKey();
  const receiver = {
    offer: {
      version: 1 as const,
      receiver_epoch: crypto.randomUUID(),
      recipient_public_key: recipient.publicKey,
    },
    fingerprint: "",
    owner_confirmed: true,
    receiver_confirmed: true,
  };
  receiver.fingerprint = extensionReceiverFingerprint(receiver.offer);
  const commands: Array<Omit<HostedOwnerCommand, "channel" | "accountRevision">> = [];
  const messages: Array<(frame: HostedOwnerFrame) => void> = [];
  const connections: Array<(online: boolean) => void> = [];
  const statusListeners: Array<(status: any) => void> = [];
  const stateListeners: Array<(state: any) => void> = [];
  const stored = new Map<string, string>();
  const pendingSeals: Promise<unknown>[] = [];
  let phase = "unlocked",
    releases = 0;
  let state: HostedOwnerViewState;
  const now = 1_800_000_000_000;
  const intent = {
    operation_id: crypto.randomUUID(),
    request_id: "r.abcdefghijklmnopqrstuv",
    website: "https://example.com",
    reason: "Continue task",
    mode: "password" as const,
    fields: 2,
    expires_at_ms: now + 60_000,
    state: "pending" as const,
    fields_filled: [],
  };
  const context = {
    channel: "gbb-hosted-v1" as const,
    kind: "context" as const,
    connection: "c.abcdefghijklmnopqrstuv",
    accountRevision: 0,
    receiver,
    source: null as any,
    requests: [intent],
  };
  const vault = {
    get status() {
      return { phase };
    },
    subscribe(fn: any) {
      statusListeners.push(fn);
      return () => {};
    },
    async findLogins() {
      return Array.from({ length: count }, (_, i) => ({
        id: `local-item-${i}`,
        name: `Local login ${i}`,
        hasPassword: true,
        hasTotp: false,
      }));
    },
    async sealLoginForReceiver(input: any) {
      releases++;
      const secret = SecretBytes.fromUtf8('{"password":"synthetic-value"}');
      try {
        const seal = sealRecipient(input.recipientPublicKey, secret, input.binding);
        pendingSeals.push(seal);
        return await seal;
      } finally {
        secret.zeroize();
      }
    },
  } as unknown as UnlockController;
  const flow = createHostedOwner({
    vault,
    page: {
      accountRevision: () => 0,
      onAccountReset() {},
      onState(fn: any) {
        stateListeners.push(fn);
      },
      hosted: {
        send(command: any) {
          commands.push(command);
          return true;
        },
        onMessage(fn: any) {
          messages.push(fn);
        },
        onConnection(fn: any) {
          connections.push(fn);
        },
        onRequestFocus() {},
        hideLegacyRequests() {},
      },
    },
    view: {
      render(value) {
        state = value;
      },
    },
    storage: {
      getItem: (key) => stored.get(key) ?? null,
      setItem: (key, value) => {
        stored.set(key, value);
      },
      removeItem: (key) => {
        stored.delete(key);
      },
    } as Storage,
    now: () => now,
    setTimeout: () => 1,
    clearTimeout() {},
  });
  const frame = (value = context) => {
    for (const fn of messages) fn(value);
  };
  const settle = async () => {
    await Promise.all(pendingSeals);
    for (let n = 0; n < 20; n++) await Promise.resolve();
  };
  for (const fn of stateListeners) fn("active");
  for (const fn of connections) fn(true);
  frame();
  return {
    flow,
    receiver,
    commands,
    context,
    intent,
    frame,
    settle,
    view: () => state!,
    releases: () => releases,
    stored,
    vault,
    lock() {
      phase = "locked";
      for (const fn of statusListeners) fn({ phase });
    },
    disconnect() {
      for (const fn of connections) fn(false);
    },
    async enrolled() {
      flow.approveBrowser();
      frame();
      const open = commands.find((c: any) => c.kind === "source.open") as any;
      context.source = open.source;
      frame();
      await settle();
      return open.source;
    },
    binding(source: any) {
      return {
        version: 1 as const,
        purpose: "extension_fill" as const,
        connection: context.connection,
        source_generation: source.generation,
        receiver_epoch: receiver.offer.receiver_epoch,
        operation_id: intent.operation_id,
        request_id: intent.request_id,
        target: { tab_id: 7, frame_id: 0, document_id: "document", origin: intent.website },
        fields: 2,
        issued_at_ms: now,
        expires_at_ms: now + 5000,
      };
    },
    release(binding: any) {
      for (const fn of messages)
        fn({ channel: "gbb-hosted-v1", kind: "release", accountRevision: 0, binding });
    },
  };
}

test("server confirmation alone cannot pin a browser or create source authority", async () => {
  // Given: both server-side confirmation flags exist but this owner never compared the fingerprint.
  const f = await fixture();
  // When: the context is repeated.
  f.frame();
  await f.settle();
  // Then: no signing authority or release is created until an explicit local pairing decision.
  expect(f.commands.some((c) => c.kind === "source.open")).toBe(false);
  expect(f.releases()).toBe(0);
  f.flow.stop();
});

test("every hosted fill needs a fresh selected-item decision before ciphertext delivery", async () => {
  // Given: an independently approved browser and an acknowledged source.
  const f = await fixture();
  const source = await f.enrolled();
  // When: an unapproved release arrives, then the owner allows a single eligible login.
  f.release(f.binding(source));
  await f.settle();
  expect(f.releases()).toBe(0);
  await f.flow.allow(f.intent.operation_id, 0);
  f.release(f.binding(source));
  await f.settle();
  // Then: only signed ciphertext is sent, and another delivery cannot reuse the decision.
  expect(f.releases()).toBe(1);
  const deliveries = f.commands.filter((c) => c.kind === "source.delivery");
  expect(deliveries.length).toBe(1);
  expect(/local-item|Local login|synthetic-value/.test(JSON.stringify(deliveries))).toBe(false);
  f.release(f.binding(source));
  await f.settle();
  expect(f.releases()).toBe(1);
  f.flow.stop();
});

test("multiple local matches require an explicit numeric choice", async () => {
  // Given: two eligible logins whose raw identifiers remain in this page only.
  const f = await fixture(2);
  await f.enrolled();
  // When: Allow has no choice, and then the owner selects the second local option.
  await f.flow.allow(f.intent.operation_id, null);
  expect(f.commands.some((c) => c.kind === "fill.ready")).toBe(false);
  await f.flow.allow(f.intent.operation_id, 1);
  // Then: only the explicit choice makes the request ready, with no item metadata on the wire.
  expect(f.commands.filter((c) => c.kind === "fill.ready").length).toBe(1);
  expect(/local-item|Local login/.test(JSON.stringify(f.commands))).toBe(false);
  f.flow.stop();
});

test("locking revokes release authority while retaining only the paired public fingerprint", async () => {
  // Given: one locally allowed request and an enrolled browser.
  const f = await fixture();
  const source = await f.enrolled();
  await f.flow.allow(f.intent.operation_id, 0);
  // When: the owner locks before the final release binding arrives.
  f.lock();
  f.release(f.binding(source));
  await f.settle();
  // Then: no credential is sealed; only public receiver identity remains stored.
  expect(f.releases()).toBe(0);
  expect([...f.stored.values()]).toEqual([f.receiver.fingerprint]);
  f.flow.stop();
});

test("the owner can approve browser identity while locked without opening a source", async () => {
  // Given: pairing is needed while this page holds no vault keys.
  const f = await fixture();
  f.lock();
  // When: the owner confirms the independently compared fingerprint.
  f.flow.approveBrowser();
  f.frame();
  // Then: only browser identity confirmation is sent, never source authority.
  expect(f.commands.some((command) => command.kind === "receiver.approve")).toBe(true);
  expect(f.commands.some((command) => command.kind === "source.open")).toBe(false);
  f.flow.stop();
});

test("another active source is never replaced by this page", async () => {
  // Given: another owner page already supplies this browser connection.
  const f = await fixture();
  f.context.source = { generation: crypto.randomUUID(), signing_key: "A".repeat(43) + "=" };
  // When: this owner approves the paired public receiver identity.
  f.flow.approveBrowser();
  f.frame();
  await f.settle();
  // Then: this page waits without opening or closing the other page's source.
  expect(
    f.commands.some((command) => command.kind === "source.open" || command.kind === "source.close"),
  ).toBe(false);
  f.flow.stop();
});

test("the final release must match every locally approved operation boundary", async () => {
  // Given: a selected item and one fresh local approval.
  const f = await fixture();
  const source = await f.enrolled();
  await f.flow.allow(f.intent.operation_id, 0);
  // When: the final operation changes any destination, role or generation binding.
  for (const change of [
    { connection: "c.zyxwvutsrqponmlkjihgfe" },
    { source_generation: crypto.randomUUID() },
    { receiver_epoch: crypto.randomUUID() },
    { request_id: "r.zyxwvutsrqponmlkjihgfe" },
    { fields: 4 },
    {
      target: { tab_id: 7, frame_id: 0, document_id: "document", origin: "https://other.invalid" },
    },
  ])
    f.release({ ...f.binding(source), ...change });
  await f.settle();
  // Then: nothing is sealed for a mismatched release.
  expect(f.releases()).toBe(0);
  expect(f.commands.some((command) => command.kind === "source.delivery")).toBe(false);
  f.flow.stop();
});

test("transport loss during encryption suppresses the completed envelope", async () => {
  // Given: the owner's consent has begun asynchronous encryption.
  const f = await fixture();
  const source = await f.enrolled();
  await f.flow.allow(f.intent.operation_id, 0);
  f.release(f.binding(source));
  // When: the owner channel disappears before encryption completes.
  f.disconnect();
  await f.settle();
  // Then: no completed ciphertext escapes the retired source generation.
  expect(f.commands.some((command) => command.kind === "source.delivery")).toBe(false);
  f.flow.stop();
});

test("late local matching cannot repopulate choices after lock", async () => {
  // Given: matching is still in flight on the owner's device.
  const f = await fixture();
  let resolve!: (items: any[]) => void;
  f.vault.findLogins = () =>
    new Promise((done) => {
      resolve = done;
    });
  await f.enrolled();
  // When: keys are locked before those choices finish resolving.
  f.lock();
  resolve([{ id: "local-only", name: "Late login", hasPassword: true, hasTotp: false }]);
  await f.settle();
  // Then: no stale item choice or release readiness returns.
  expect(
    f.view().requests.every((request) => request.names.length === 0 && !request.canAllow),
  ).toBe(true);
  f.flow.stop();
});

test("the phone retains terminal uncertainty feedback without reopening source authority", async () => {
  // Given: an approved request on an enrolled phone page.
  const f = await fixture();
  await f.enrolled();
  await f.flow.allow(f.intent.operation_id, 0);

  // When: the relay retires the pending request and reports uncertain input.
  const receipt = {
    operation_id: f.intent.operation_id,
    request_id: f.intent.request_id,
    state: "input_unknown" as const,
    fields_filled: [],
  };
  f.frame({ ...f.context, requests: [], receipts: [receipt] } as any);

  // Then: the phone can display the terminal outcome after the request row is gone.
  expect(f.view().receipts).toEqual([receipt]);
  expect(f.commands.some((command) => command.kind === "source.close")).toBe(false);
  f.flow.stop();
});

test("pre-release terminal receipts free approval capacity without permitting replay", async () => {
  // Given: a live source whose requests can fail browser preparation after local approval.
  const f = await fixture();
  await f.enrolled();
  // When: three approved requests finish before encryption, then a fourth request is approved.
  for (let index = 0; index < 4; index++) {
    const intent = {
      ...f.intent,
      operation_id: crypto.randomUUID(),
      request_id: `r.${String(index).padStart(22, "a")}`,
    };
    f.context.requests = [intent];
    f.frame();
    await f.settle();
    await f.flow.allow(intent.operation_id, 0);
    if (index < 3)
      f.frame({
        ...f.context,
        requests: [],
        receipts: [
          {
            operation_id: intent.operation_id,
            request_id: intent.request_id,
            state: "refused",
            fields_filled: [],
          },
        ],
      } as any);
  }
  // Then: stale local approvals neither exhaust capacity nor require a new source generation.
  expect(f.commands.filter((command) => command.kind === "fill.ready")).toHaveLength(4);
  expect(f.commands.some((command) => command.kind === "source.close")).toBe(false);
  f.flow.stop();
});
