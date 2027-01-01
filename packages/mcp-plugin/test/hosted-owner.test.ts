import { expect, test } from "bun:test";

import {
  createRecipientKey,
  extensionReceiverFingerprint,
  type HostedEnrollmentReceipt,
  type HostedFillAllowance,
  type HostedFillIntent,
  type HostedOwnerFrame,
  type HostedReceiverInfo,
  sealRecipient,
  SecretBytes,
} from "@salir/gbb-common/browser";

import {
  createHostedOwner,
  type HostedOwnerInput,
  type HostedOwnerViewState,
  wireHostedOwner,
} from "../pairing-app/hosted-owner.ts";
import type { UnlockController } from "../pairing-app/unlock/controller.ts";

async function fixture(count = 1, browser?: Window, siteApprovals = false) {
  const recipient = await createRecipientKey();
  const offer = {
    version: 1 as const,
    receiver_epoch: crypto.randomUUID(),
    recipient_public_key: recipient.publicKey,
  };
  const receiver: HostedReceiverInfo = {
    offer,
    fingerprint: extensionReceiverFingerprint(offer),
    owner_confirmed: true,
    receiver_confirmed: true,
  };
  const commands: HostedOwnerInput[] = [];
  const messages: Array<(frame: HostedOwnerFrame) => void> = [];
  const connections: Array<(online: boolean) => void> = [];
  const statusListeners: Array<(status: any) => void> = [];
  const stateListeners: Array<(state: any) => void> = [];
  const stored = new Map<string, string>();
  const pendingSeals: Promise<unknown>[] = [];
  const sealedItems: string[] = [];
  const sealedRoles: string[][] = [];
  let phase = "unlocked",
    releases = 0;
  let state: HostedOwnerViewState;
  let now = browser ? Date.now() : 1_800_000_000_000;
  const timers = new Map<number, { at: number; run: () => void }>();
  let timerId = 0;
  const intent: HostedFillIntent = {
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
    fill_allowance: null as HostedFillAllowance | null,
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
        name: count > 1 ? "Docker account" : `Local login ${i}`,
        ...(count > 1 ? { username: `local-account-${i}` } : {}),
        hasUsername: true,
        hasPassword: true,
        hasTotp: false,
      }));
    },
    async sealLoginForReceiver(input: any) {
      releases++;
      sealedItems.push(input.itemId);
      sealedRoles.push(input.fields);
      const secret = SecretBytes.fromUtf8(
        JSON.stringify(
          Object.fromEntries(input.fields.map((role: string) => [role, "synthetic-value"])),
        ),
      );
      try {
        const seal = sealRecipient(input.recipientPublicKey, secret, input.binding);
        pendingSeals.push(seal);
        return await seal;
      } finally {
        secret.zeroize();
      }
    },
  } as unknown as UnlockController;
  const flowOptions: Parameters<typeof createHostedOwner>[0] = {
    vault,
    siteApprovals,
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
    setTimeout: (run, ms) => {
      const id = ++timerId;
      timers.set(id, { at: now + ms, run });
      return id;
    },
    clearTimeout(id) {
      timers.delete(id);
    },
  };
  const flow = browser
    ? wireHostedOwner(flowOptions.page, vault, browser)
    : createHostedOwner(flowOptions);
  const frame = (value: HostedOwnerFrame = context) => {
    for (const fn of messages) fn(value);
  };
  const settle = async () => {
    await Promise.all(pendingSeals);
    for (let n = 0; n < 20; n++) await Promise.resolve();
  };
  function authorize(changes: Partial<HostedEnrollmentReceipt> = {}) {
    const enrollment: HostedEnrollmentReceipt = {
      id: crypto.randomUUID(),
      confirmation_id: "a".repeat(22),
      connection: context.connection,
      account_revision: context.accountRevision,
      issued_at_ms: now,
      expires_at_ms: now + 120_000,
      receiver_fingerprint: receiver.fingerprint,
      accepted_at_ms: now + 1,
      ...changes,
    };
    context.receiver = { ...receiver, enrollment };
    frame();
  }
  for (const fn of stateListeners) fn("active");
  for (const fn of connections) fn(true);
  frame();
  return {
    flow,
    grant(revision: number, expires: number | null) {
      context.fill_allowance = { revision, expires_at_ms: expires };
      context.requests = context.requests.map((intent) => ({
        ...intent,
        allowance_revision: revision,
        expires_at_ms: Math.min(intent.expires_at_ms, expires ?? intent.expires_at_ms),
      }));
    },
    now: () => now,
    advance(ms: number) {
      now += ms;
      for (const [id, timer] of [...timers])
        if (timer.at <= now) {
          timers.delete(id);
          timer.run();
        }
    },
    receiver,
    commands,
    context,
    intent,
    frame,
    authorize,
    settle,
    view: () => state!,
    releases: () => releases,
    sealedItems,
    sealedRoles,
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
      authorize();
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
  expect(f.view().requests[0]?.names).toEqual([
    "Docker account (local-account-0)",
    "Docker account (local-account-1)",
  ]);
  // When: Allow has no choice, and then the owner selects the second local option.
  await f.flow.allow(f.intent.operation_id, null);
  expect(f.commands.some((c) => c.kind === "fill.ready")).toBe(false);
  await f.flow.allow(f.intent.operation_id, 1);
  // Then: only the explicit choice makes the request ready, with no item metadata on the wire.
  expect(f.commands.filter((c) => c.kind === "fill.ready").length).toBe(1);
  expect(
    /local-item|Local login|Docker account|local-account/.test(JSON.stringify(f.commands)),
  ).toBe(false);
  f.flow.stop();
});

test("an empty choice explains the saved website requirement and cannot release anything", async () => {
  // Given: no saved login satisfies the requested website and fields.
  const f = await fixture(0);
  await f.enrolled();

  // When: the owner reviews the pending fill.
  const request = f.view().requests[0]!;

  // Then: the disabled control explains how to fix the entry, without guessing from its item name.
  expect(request.canAllow).toBe(false);
  expect(request.message).toContain("Website");
  expect(request.message).toContain("item name");
  await f.flow.allow(f.intent.operation_id, 0);
  expect(f.commands.some((c) => c.kind === "fill.ready")).toBe(false);
  f.flow.stop();
});

test("a receipt for another account revision cannot silently enroll a browser", async () => {
  // Given: this connection has not authorized the receipt's account revision.
  const f = await fixture();

  // When: an unrelated receipt is presented with otherwise confirmed server flags.
  f.authorize({ account_revision: 1 });
  await f.settle();

  // Then: no public pin or source authority is created.
  expect(f.stored.size).toBe(0);
  expect(f.commands.some((c) => c.kind === "source.open")).toBe(false);
  f.flow.stop();
});

test("an already pinned receiver cannot be replaced within the same connection revision", async () => {
  // Given: this connection revision already remembers a different receiver key.
  const f = await fixture();
  f.stored.set(`gbb-receiver:${f.context.connection}:0`, "f".repeat(64));

  // When: another otherwise valid enrollment receipt arrives for that revision.
  f.authorize();
  await f.settle();

  // Then: the established identity is preserved and the replacement receives no source authority.
  expect([...f.stored.values()]).toEqual(["f".repeat(64)]);
  expect(f.commands.some((c) => c.kind === "source.open")).toBe(false);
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

test("the accepted code's receiver receipt can restore public identity while the vault is locked", async () => {
  // Given: the code authorized a browser while this page holds no vault keys.
  const f = await fixture();
  f.lock();
  // When: the admitted page receives the enrollment receipt for that exact browser.
  f.authorize();
  f.frame();
  // Then: public identity is remembered without another approval or source authority.
  expect([...f.stored.values()]).toEqual([f.receiver.fingerprint]);
  expect(f.commands.some((command) => command.kind === "receiver.approve")).toBe(false);
  expect(f.commands.some((command) => command.kind === "source.open")).toBe(false);
  f.flow.stop();
});

test("another active source is never replaced by this page", async () => {
  // Given: another owner page already supplies this browser connection.
  const f = await fixture();
  f.context.source = { generation: crypto.randomUUID(), signing_key: "A".repeat(43) + "=" };
  // When: this copy receives the same code-authorized receiver identity.
  f.authorize();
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

test("account discovery exports only stable ephemeral handles, safe labels and nonempty field roles", async () => {
  // Given: two local accounts with private names and usernames on the current source.
  const f = await fixture(2);
  const source = await f.enrolled();
  const query = () => {
    f.frame({
      channel: "gbb-hosted-v1",
      kind: "accounts.query",
      accountRevision: 0,
      id: crypto.randomUUID(),
      website: f.intent.website,
      source_generation: source.generation,
      expires_at_ms: f.now() + 180_000,
    } as any);
  };
  // When: Grok queries, then the owner adds an explicit non-secret label and Grok queries again.
  query();
  await f.settle();
  const first = (f.commands.filter((c) => c.kind === "accounts.result").at(-1) as any)?.result;
  expect(first?.state).toBe("ready");
  expect(first?.count).toBe(2);
  expect(first.accounts.map((a: any) => ({ label: a.label, fields: a.fields_available }))).toEqual([
    { label: "Account 1", fields: ["username", "password"] },
    { label: "Account 2", fields: ["username", "password"] },
  ]);
  expect(f.flow.setAccountAlias(first.accounts[1].account_handle, "local-account-1")).toBe(false);
  expect(f.flow.setAccountAlias(first.accounts[1].account_handle, "x".repeat(65))).toBe(false);
  expect(f.flow.setAccountAlias(first.accounts[1].account_handle, "Work")).toBe(true);
  query();
  await f.settle();
  const next = (f.commands.filter((c) => c.kind === "accounts.result").at(-1) as any).result;
  // Then: handles are reused only inside their TTL and no local item metadata reaches the wire.
  expect(next.accounts.map((a: any) => a.account_handle)).toEqual(
    first.accounts.map((a: any) => a.account_handle),
  );
  expect(next.accounts[1].label).toBe("Work");
  expect(/local-item|Docker account|local-account/.test(JSON.stringify(f.commands))).toBe(false);
  f.lock();
  query();
  await f.settle();
  expect((f.commands.filter((c) => c.kind === "accounts.result").at(-1) as any).result.state).toBe(
    "unavailable",
  );
  expect(f.view().accounts).toEqual([]);
  f.flow.stop();
});

test("an active fill allowance automatically approves one eligible account and is read-only", async () => {
  // Given: one eligible account and an owner-set allowance with a bounded revision.
  const f = await fixture();
  f.grant(1, f.now() + 2000);
  await f.enrolled();
  // When: matching completes and the same pending context is repeated.
  f.frame();
  await f.settle();
  // Then: readiness carries the grant revision once, without an Allow/Deny question.
  expect(f.commands.filter((c) => c.kind === "fill.ready")).toEqual([
    { kind: "fill.ready", operation_id: f.intent.operation_id, allowance_revision: 1 },
  ]);
  expect(f.view().requests[0]?.readOnly).toBe(true);
  expect(f.view().requests[0]?.canAllow).toBe(false);
  expect(f.view().requests[0]?.account).toBeTruthy();
  f.flow.stop();
});

test("automatic fills require a specific live handle when several accounts qualify", async () => {
  // Given: multiple eligible accounts under an active owner allowance.
  const f = await fixture(2);
  f.grant(2, f.now() + 60_000);
  await f.enrolled();
  // When: no account handle was selected.
  await f.settle();
  // Then: the source reports account selection required and never chooses the first entry.
  expect(f.commands.filter((c) => c.kind === "fill.account_required")).toHaveLength(1);
  expect(f.commands.some((c) => c.kind === "fill.ready")).toBe(false);
  expect(f.view().requests[0]?.readOnly).toBe(true);
  f.flow.stop();
});

test("a selected account handle is bound to the exact website, source and original expiry", async () => {
  // Given: an opaque account handle discovered from the current source.
  const f = await fixture(2);
  const source = await f.enrolled();
  f.frame({
    channel: "gbb-hosted-v1",
    kind: "accounts.query",
    accountRevision: 0,
    id: crypto.randomUUID(),
    website: f.intent.website,
    source_generation: source.generation,
    expires_at_ms: f.now() + 5000,
  } as any);
  await f.settle();
  const result = (f.commands.filter((c) => c.kind === "accounts.result").at(-1) as any).result;
  const handle = result.accounts[1].account_handle;
  f.context.requests = [{ ...f.intent, operation_id: crypto.randomUUID(), account_handle: handle }];
  f.grant(3, f.now() + 60_000);
  // When: the exact second account is requested, then a later request reuses an expired handle.
  f.frame();
  await f.settle();
  expect(f.commands.filter((c) => c.kind === "fill.ready")).toHaveLength(1);
  f.advance(180001);
  f.grant(3, f.now() + 60_000);
  f.context.requests = [
    {
      ...f.intent,
      expires_at_ms: f.now() + 60_000,
      operation_id: crypto.randomUUID(),
      account_handle: handle,
      allowance_revision: 3,
    },
  ];
  f.frame();
  await f.settle();
  // Then: expiry fails closed without falling back to another eligible entry.
  expect(f.commands.filter((c) => c.kind === "fill.account_required")).toHaveLength(1);
  expect(f.commands.filter((c) => c.kind === "fill.ready")).toHaveLength(1);
  f.flow.stop();
});

test.each(["expiry", "stop"] as const)(
  "allowance %s during encryption suppresses ciphertext",
  async (mode) => {
    // Given: automatic local approval has started asynchronous vault encryption.
    const f = await fixture();
    f.grant(4, f.now() + 1000);
    const source = await f.enrolled();
    expect(f.commands.filter((c) => c.kind === "fill.ready")).toHaveLength(1);
    let resume!: () => void;
    const gate = new Promise<void>((resolve) => {
      resume = resolve;
    });
    const seal = f.vault.sealLoginForReceiver.bind(f.vault);
    f.vault.sealLoginForReceiver = async (input) => {
      await gate;
      return seal(input);
    };
    f.release(f.binding(source));
    await Promise.resolve();
    // When: the original allowance expires or the owner stops it before sealing completes.
    if (mode === "expiry") f.advance(1001);
    else {
      f.context.fill_allowance = null;
      f.frame();
    }
    resume();
    await f.settle();
    // Then: no late encrypted delivery escapes and no new source is required solely for Stop.
    expect(f.commands.some((c) => c.kind === "source.delivery")).toBe(false);
    expect(f.commands.some((c) => c.kind === "source.close")).toBe(false);
    f.flow.stop();
  },
);

test("stopping a fill allowance preserves a separate manual consent", async () => {
  // Given: one manual selected-item consent was granted before a later fill allowance.
  const f = await fixture();
  const source = await f.enrolled();
  await f.flow.allow(f.intent.operation_id, 0);
  f.context.fill_allowance = { revision: 6, expires_at_ms: f.now() + 1000 };
  f.frame();
  // When: that later grant is stopped and the original manual release arrives.
  f.context.fill_allowance = null;
  f.frame();
  f.release(f.binding(source));
  await f.settle();
  // Then: manual consent retains its original independent lifetime.
  expect(f.commands.filter((c) => c.kind === "source.delivery")).toHaveLength(1);
  f.flow.stop();
});

class OwnerElement {
  children: OwnerElement[] = [];
  textContent = "";
  id = "";
  className = "";
  value = "";
  hidden = false;
  disabled = false;
  tagName: string;
  role = "";
  focus() {}
  setAttribute() {}
  removeAttribute() {}
  get ownerDocument() {
    return { createElement: (tag: string) => new OwnerElement(tag) };
  }
  listeners = new Map<string, () => void>();
  classList = { toggle: (_name: string, _enabled: boolean) => {} };
  constructor(tag = "div") {
    this.tagName = tag;
  }
  appendChild(child: OwnerElement) {
    this.children.push(child);
    return child;
  }
  append(...children: OwnerElement[]) {
    this.children.push(...children);
  }
  replaceChildren(...children: OwnerElement[]) {
    this.children = children;
  }
  addEventListener(event: string, listener: () => void) {
    const previous = this.listeners.get(event);
    this.listeners.set(event, () => {
      previous?.();
      listener();
    });
  }
  dispatchEvent(event: Event) {
    this.listeners.get(event.type)?.();
  }
  querySelector(_selector: string): OwnerElement | null {
    return null;
  }
}

function ownerPage() {
  const elements = new Map(
    [
      "hosted-owner",
      "hosted-owner-heading",
      "hosted-owner-status",
      "hosted-fill-list",
      "receiver-pairing",
      "receiver-copy",
      "receiver-fingerprint",
      "hosted-fill-consent",
      "hosted-account-labels",
      "hosted-account-list",
      "hosted-account-status",
    ].map((id) => [id, new OwnerElement()]),
  );
  const browser = {
    document: {
      getElementById: (id: string) => elements.get(id) ?? null,
      createElement: (tag: string) => new OwnerElement(tag),
    },
    setTimeout: () => 1,
    clearTimeout() {},
  } as unknown as Window;
  return { elements, browser };
}

test("local search filters twenty logins without changing which account is approved", async () => {
  // Given: the owner has twenty eligible logins and must choose one.
  const { browser, elements } = ownerPage();
  const f = await fixture(20, browser);
  const source = await f.enrolled();
  const row = elements.get("hosted-fill-list")!.children[0]!;
  const picker = row.children.find((child) => child.className === "login-picker")!;
  const trigger = picker.children.find((child) => child.tagName === "button")!;
  const dropdown = picker.children.find((child) => child.className === "login-dropdown")!;
  const search = dropdown.children.find((child) => child.tagName === "input")!;
  const list = dropdown.children.find((child) => child.role === "listbox")!;
  const allow = row.children.find((child) => child.textContent === "Allow fill")!;
  const filter = (value: string) => {
    search.value = value;
    search.dispatchEvent(new Event("input"));
  };
  expect(dropdown.hidden).toBe(true);
  expect(allow.disabled).toBe(true);

  // When: the owner opens the dropdown, chooses a login, then searches again.
  trigger.dispatchEvent(new Event("click"));
  expect(dropdown.hidden).toBe(false);
  expect(list.children).toHaveLength(20);
  list.children[2]!.dispatchEvent(new Event("click"));
  expect(dropdown.hidden).toBe(true);
  expect(allow.disabled).toBe(false);
  trigger.dispatchEvent(new Event("click"));
  filter("no-match");
  expect(list.children).toHaveLength(0);
  expect(allow.disabled).toBe(true);
  filter(" Docker ");
  expect(list.children).toHaveLength(20);
  filter("ACCOUNT-17");

  // Then: the only match still requires a choice and keeps its original index.
  expect(list.children).toHaveLength(1);
  expect(allow.disabled).toBe(true);
  list.children[0]!.dispatchEvent(new Event("click"));
  expect(dropdown.hidden).toBe(true);
  expect(trigger.value).toBe("17");
  expect(trigger.textContent).toContain("local-account-17");
  expect(search.value).toBe("");
  expect(allow.disabled).toBe(false);
  expect(f.commands.some((c) => c.kind === "fill.ready")).toBe(false);

  // And: only explicit approval releases the chosen item, without sharing search text.
  allow.dispatchEvent(new Event("click"));
  f.release(f.binding(source));
  await f.settle();
  expect(f.sealedItems).toEqual(["local-item-17"]);
  expect(JSON.stringify(f.commands)).not.toMatch(/ACCOUNT-17|local-account|Docker|no-match/);
  f.flow.stop();
});

test("owner sees the risk before authorizing a GET username", async () => {
  // Given: an active allowance and a manual username request.
  const { browser, elements } = ownerPage();
  const f = await fixture(1, browser);
  Object.assign(f.intent, { website: "https://login.newrelic.com", mode: "username", fields: 1 });
  f.context.fill_allowance = { revision: 8, expires_at_ms: null };
  await f.enrolled();

  // When: the owner reviews the pending request.
  const row = elements.get("hosted-fill-list")!.children[0]!;
  const warning = row.children.findIndex((c) =>
    c.textContent.includes("URL, browser history and server logs"),
  );
  const button = row.children.findIndex((c) => c.textContent === "Allow username once");

  // Then: the warning precedes the choice and only the click authorizes it.
  expect(warning).toBeGreaterThanOrEqual(0);
  expect(button).toBeGreaterThan(warning);
  expect(f.commands.some((c) => c.kind === "fill.ready")).toBe(false);
  row.children[button]!.listeners.get("click")!();
  expect(f.commands.filter((c) => c.kind === "fill.ready")).toHaveLength(1);
  f.flow.stop();
});

test("automatic activity renders progress and the chosen account without a question or decision controls", async () => {
  // Given: actual owner DOM wiring receives an active allowance and one eligible account.
  const { browser, elements } = ownerPage();
  const f = await fixture(1, browser);
  f.grant(8, null);
  await f.enrolled();
  // When: the real wireHostedOwner renderer projects the automatic request.
  const row = elements.get("hosted-fill-list")!.children[0]!;
  const descendants = (node: OwnerElement): OwnerElement[] => [
    node,
    ...node.children.flatMap(descendants),
  ];
  const content = descendants(row);
  // Then: it shows progress and the selected local account, with no Allow/Deny button or selector.
  expect(elements.get("hosted-owner-heading")!.textContent).toBe("Automatic fill activity");
  expect(content.some((node) => node.tagName === "button" || node.tagName === "select")).toBe(
    false,
  );
  expect(content.some((node) => node.textContent.startsWith("Account: "))).toBe(true);
  expect(content.some((node) => node.textContent.includes("allow this fill"))).toBe(false);
  expect(f.commands.filter((command) => command.kind === "fill.ready")).toHaveLength(1);
  f.flow.stop();
});

test("a foreign-origin account handle never falls back to a unique eligible account", async () => {
  // Given: one discovered handle belongs to another exact website.
  const f = await fixture();
  const source = await f.enrolled();
  f.frame({
    channel: "gbb-hosted-v1",
    kind: "accounts.query",
    accountRevision: 0,
    id: crypto.randomUUID(),
    website: "https://other.invalid",
    source_generation: source.generation,
    expires_at_ms: f.now() + 5000,
  } as any);
  await f.settle();
  const response = (f.commands.filter((c) => c.kind === "accounts.result").at(-1) as any).result;
  // When: an automatic request at this website tries to use that handle.
  f.context.requests = [
    {
      ...f.intent,
      operation_id: crypto.randomUUID(),
      account_handle: response.accounts[0].account_handle,
    },
  ];
  f.grant(9, f.now() + 60_000);
  f.frame();
  await f.settle();
  // Then: even one otherwise eligible item cannot substitute for the mismatched handle.
  expect(f.commands.some((c) => c.kind === "fill.ready")).toBe(false);
  expect(f.commands.filter((c) => c.kind === "fill.account_required")).toHaveLength(1);
  f.flow.stop();
});

test("repeating a lookup sees new and removed matches within the handle lifetime", async () => {
  // Given: the owner's initial Google lookup found no accounts.
  const f = await fixture(2);
  const source = await f.enrolled();
  const items = await f.vault.findLogins(f.intent.website);
  let matches: typeof items = [];
  f.vault.findLogins = async () => matches;
  const query = async () => {
    f.frame({
      channel: "gbb-hosted-v1",
      kind: "accounts.query",
      accountRevision: 0,
      id: crypto.randomUUID(),
      website: "https://accounts.google.com",
      source_generation: source.generation,
      expires_at_ms: f.now() + 5000,
    });
    await f.settle();
    return (f.commands.filter((c) => c.kind === "accounts.result").at(-1) as any).result;
  };
  expect((await query()).count).toBe(0);

  // When: two logins become eligible and the owner labels the second.
  f.advance(179000);
  matches = items;
  const updated = await query();
  expect(updated.count).toBe(2);
  expect(updated.expires_at_ms - f.now()).toBe(180000);
  const handle = updated.accounts[1].account_handle;
  expect(f.flow.setAccountAlias(handle, "Work")).toBe(true);

  // Then: removing the first login retains only the second login's selection and label.
  matches = items.slice(1);
  const last = await query();
  expect(last.accounts).toHaveLength(1);
  expect(last.accounts[0]).toMatchObject({ account_handle: handle, label: "Work" });
  f.flow.stop();
});

test("a repeated account query cannot extend its handles' original lifetime", async () => {
  // Given: account discovery has established a source-local lifetime independent of its response deadline.
  const f = await fixture();
  const source = await f.enrolled();
  const query = () =>
    f.frame({
      channel: "gbb-hosted-v1",
      kind: "accounts.query",
      accountRevision: 0,
      id: crypto.randomUUID(),
      website: f.intent.website,
      source_generation: source.generation,
      expires_at_ms: f.now() + 5000,
    } as any);
  query();
  await f.settle();
  const first = (f.commands.filter((c) => c.kind === "accounts.result").at(-1) as any).result;
  expect(first.expires_at_ms - f.now()).toBe(180_000);
  // When: the agent retries just before that original expiry.
  f.advance(179000);
  query();
  await f.settle();
  const retry = (f.commands.filter((c) => c.kind === "accounts.result").at(-1) as any).result;
  // Then: both handle and expiry remain unchanged rather than refreshing the authority.
  expect(retry.expires_at_ms).toBe(first.expires_at_ms);
  expect(retry.accounts[0].account_handle === first.accounts[0].account_handle).toBe(true);
  f.flow.stop();
});

test("one automatic consent can deliver once and a repeated stale pending frame cannot reapprove it", async () => {
  // Given: the owner's active allowance selects the only eligible account.
  const f = await fixture();
  f.grant(10, f.now() + 60_000);
  const source = await f.enrolled();
  // When: encryption completes and a delayed pending snapshot repeats the same operation.
  f.release(f.binding(source));
  await f.settle();
  f.frame();
  await f.settle();
  // Then: one ready and one ciphertext are sent without reopening or replacing the source.
  expect(f.commands.filter((c) => c.kind === "fill.ready")).toHaveLength(1);
  expect(f.commands.filter((c) => c.kind === "source.delivery")).toHaveLength(1);
  expect(f.commands.some((c) => c.kind === "source.close")).toBe(false);
  f.flow.stop();
});

test("manual consent is bound to the exact live account handle chosen by Grok", async () => {
  // Given: Grok selected the second discovered account for a fresh manual request.
  const f = await fixture(2);
  const source = await f.enrolled();
  f.frame({
    channel: "gbb-hosted-v1",
    kind: "accounts.query",
    accountRevision: 0,
    id: crypto.randomUUID(),
    website: f.intent.website,
    source_generation: source.generation,
    expires_at_ms: f.now() + 5000,
  } as any);
  await f.settle();
  const response = (f.commands.filter((c) => c.kind === "accounts.result").at(-1) as any).result;
  const intent = {
    ...f.intent,
    operation_id: crypto.randomUUID(),
    account_handle: response.accounts[1].account_handle,
  };
  f.context.requests = [intent];
  f.frame();
  await f.settle();
  // When: an attempted approval substitutes the first local match, then the intended account is approved.
  await f.flow.allow(intent.operation_id, 0);
  expect(f.commands.some((c) => c.kind === "fill.ready")).toBe(false);
  await f.flow.allow(intent.operation_id, 1);
  f.release({ ...f.binding(source), operation_id: intent.operation_id });
  await f.settle();
  // Then: only the intended second account is sealed; stale/foreign handles never become chooser fallback.
  expect(f.sealedItems.length === 1 && f.sealedItems[0] === "local-item-1").toBe(true);
  f.flow.stop();
});

test("a stale manual account handle cannot approve even one otherwise eligible item", async () => {
  // Given: a manual request includes a handle this source never discovered.
  const f = await fixture();
  await f.enrolled();
  f.context.requests = [
    { ...f.intent, operation_id: crypto.randomUUID(), account_handle: crypto.randomUUID() },
  ];
  f.frame();
  await f.settle();
  // When: the owner tries to allow the only otherwise eligible account.
  await f.flow.allow(f.context.requests[0]!.operation_id, 0);
  // Then: no substitute consent is created and the request cannot enable Allow.
  expect(f.commands.some((c) => c.kind === "fill.ready")).toBe(false);
  expect(f.view().requests[0]?.canAllow).toBe(false);
  f.flow.stop();
});

test("an intermediate active grant cannot automatically approve an unstamped manual intent", async () => {
  // Given: a source is showing a manual request when allowance activation first arrives.
  const f = await fixture();
  await f.enrolled();
  f.context.fill_allowance = { revision: 11, expires_at_ms: f.now() + 60_000 };
  // When: the intermediate context still lacks the server's converted intent revision.
  f.frame();
  await f.settle();
  // Then: it remains a manual request until the authoritative converted frame arrives.
  expect(f.commands.some((c) => c.kind === "fill.ready")).toBe(false);
  expect(f.view().requests[0]?.readOnly).toBe(false);
  f.grant(11, f.now() + 60_000);
  f.frame();
  await f.settle();
  expect(f.commands.filter((c) => c.kind === "fill.ready")).toHaveLength(1);
  expect(f.view().requests[0]?.readOnly).toBe(true);
  f.flow.stop();
});

test("manual matching in flight adopts only the authoritative converted intent without stalling", async () => {
  // Given: account matching began while this request still required a manual decision.
  const f = await fixture();
  let resolve!: (items: any[]) => void;
  f.vault.findLogins = () =>
    new Promise((done) => {
      resolve = done;
    });
  await f.enrolled();
  // When: the server converts that same request to a bounded allowance before the read completes.
  f.grant(12, f.now() + 1000);
  f.frame();
  resolve([
    {
      id: "local-item-0",
      name: "Local only",
      hasUsername: true,
      hasPassword: true,
      hasTotp: false,
    },
  ]);
  await f.settle();
  // Then: the completed metadata read resolves the fresh intent once instead of remaining stuck matching.
  expect(f.commands.filter((c) => c.kind === "fill.ready")).toHaveLength(1);
  expect((f.commands.find((c) => c.kind === "fill.ready") as any).allowance_revision).toBe(12);
  expect(f.view().requests[0]?.readOnly).toBe(true);
  f.flow.stop();
});

test("the manual DOM shows Grok's fixed account with an enabled approval instead of a blank chooser", async () => {
  // Given: the real owner DOM wiring has two matching accounts and Grok selected the second handle.
  const elements = new Map(
    [
      "hosted-owner",
      "hosted-owner-heading",
      "hosted-owner-status",
      "hosted-fill-list",
      "receiver-pairing",
      "receiver-copy",
      "receiver-fingerprint",
      "hosted-fill-consent",
      "hosted-account-labels",
      "hosted-account-list",
      "hosted-account-status",
    ].map((id) => [id, new OwnerElement()]),
  );
  const browser = {
    document: {
      getElementById: (id: string) => elements.get(id) ?? null,
      createElement: (tag: string) => new OwnerElement(tag),
    },
    setTimeout: () => 1,
    clearTimeout() {},
  } as unknown as Window;
  const f = await fixture(2, browser);
  const source = await f.enrolled();
  f.frame({
    channel: "gbb-hosted-v1",
    kind: "accounts.query",
    accountRevision: 0,
    id: crypto.randomUUID(),
    website: f.intent.website,
    source_generation: source.generation,
    expires_at_ms: f.now() + 5000,
  } as any);
  await f.settle();
  const response = (f.commands.filter((c) => c.kind === "accounts.result").at(-1) as any).result;
  const intent = {
    ...f.intent,
    operation_id: crypto.randomUUID(),
    account_handle: response.accounts[1].account_handle,
  };
  f.context.requests = [intent];
  f.frame();
  await f.settle();
  // When: the owner reviews and clicks Allow fill without having to select the account again.
  const row = elements.get("hosted-fill-list")!.children[0]!;
  const allow = row.children.find(
    (child) => child.tagName === "button" && child.textContent === "Allow fill",
  )!;
  expect(allow.disabled).toBe(false);
  expect(
    row.children.some((child) => child.tagName === "select" || child.tagName === "label"),
  ).toBe(false);
  expect(row.children.some((child) => child.textContent.includes("local-account-1"))).toBe(true);
  allow.listeners.get("click")!();
  await f.settle();
  // Then: only the requested account's consent becomes ready.
  expect(f.commands.filter((c) => c.kind === "fill.ready")).toHaveLength(1);
  f.flow.stop();
});

test("the access page reviews one current username without consenting to a fill", async () => {
  // Given: a paired and unlocked owner page with manual consent.
  const f = await fixture(1);
  const source = await f.enrolled();
  const prompt = {
    channel: "gbb-hosted-v1",
    kind: "teach.review",
    accountRevision: 0,
    id: crypto.randomUUID(),
    website: f.intent.website,
    source_generation: source.generation,
    expires_at_ms: f.now() + 30_000,
  } as const;
  const send = (review: typeof prompt) => f.frame(review);
  send({ ...prompt, source_generation: crypto.randomUUID() });
  expect(f.view().review).toBeUndefined();
  send(prompt);
  expect(f.view().review?.website).toBe(prompt.website);

  // When: an old button fires, then the owner reviews once and tries to approve again.
  f.flow.decideUsername(crypto.randomUUID(), true);
  f.flow.decideUsername(prompt.id, true);
  f.flow.decideUsername(prompt.id, true);
  expect(f.view().review).toBeUndefined();
  const next = { ...prompt, id: crypto.randomUUID() };
  send(next);
  f.advance(30_000);
  f.flow.decideUsername(next.id, true);

  // Then: only one decision was sent. Expiry and replay release no credentials.
  const decisions = f.commands.filter((c) => c.kind === "teach.decision");
  expect(decisions).toEqual([{ kind: "teach.decision", id: prompt.id, approved: true }]);
  expect(f.commands.some((c) => c.kind === "fill.ready")).toBe(false);
  expect(f.releases()).toBe(0);
  f.flow.stop();
});

test("declining a username suggestion overrides a checked sharing option", async () => {
  // Given: the owner sees a suggestion for the currently paired browser.
  const f = await fixture();
  const source = await f.enrolled();
  const id = crypto.randomUUID();
  f.frame({
    channel: "gbb-hosted-v1",
    kind: "teach.review",
    accountRevision: 0,
    id,
    website: f.intent.website,
    source_generation: source.generation,
    expires_at_ms: f.now() + 30_000,
  });
  expect(f.view().review?.website).toBe(f.intent.website);

  // When: the owner checks the sharing option but declines the suggestion.
  f.flow.decideUsername(id, false, true);

  // Then: the only decision is a refusal, with no permission to share or fill.
  expect(f.commands.filter((command) => command.kind === "teach.decision")).toEqual([
    { kind: "teach.decision", id, approved: false },
  ]);
  expect(f.view().review).toBeUndefined();
  expect(f.commands.some((command) => command.kind === "fill.ready")).toBe(false);
  expect(f.releases()).toBe(0);
  f.flow.stop();
});

test("a GET username needs a fresh manual choice even with one login and an active allowance", async () => {
  for (const website of ["https://app.terraform.io", "https://login.newrelic.com"]) {
    // Given: a stale relay presents a GET username as eligible for automatic fill.
    const stale = await fixture();
    Object.assign(stale.intent, { website, mode: "username", fields: 1 });
    stale.grant(3, null);
    await stale.enrolled();
    expect(stale.commands.some((c) => c.kind === "fill.ready")).toBe(false);
    stale.flow.stop();

    // When: the owner explicitly approves the username on a current request.
    const f = await fixture();
    Object.assign(f.intent, { website, mode: "username", fields: 1 });
    f.context.fill_allowance = { revision: 3, expires_at_ms: null };
    const source = await f.enrolled();
    expect(f.view().requests[0]?.canAllow).toBe(true);
    expect(f.commands.some((c) => c.kind === "fill.ready")).toBe(false);
    await f.flow.allow(f.intent.operation_id, 0);
    const binding = { ...f.binding(source), fields: 1, owner_get: true };
    f.release(binding);
    await f.settle();
    f.release(binding);
    await f.settle();

    // Then: one approval permits one release, and no retry can reuse it.
    expect(f.sealedRoles).toEqual([["username"]]);
    expect(f.releases()).toBe(1);
    expect(f.commands.filter((c) => c.kind === "source.delivery")).toHaveLength(1);
    f.flow.stop();
  }
});

test("ClickUp requests show a fresh owner decision for the pair or either individual field", async () => {
  for (const [mode, fields, roles] of [
    ["login", 3, ["username", "password"]],
    ["password", 2, ["password"]],
    ["username", 1, ["username"]],
  ] as const) {
    // Given: an active allowance must not silently release even one field.
    const intent = { website: "https://app.clickup.com", mode, fields };
    const stale = await fixture();
    Object.assign(stale.intent, intent);
    stale.grant(3, null);
    await stale.enrolled();
    expect(stale.commands.some((c) => c.kind === "fill.ready")).toBe(false);
    stale.flow.stop();

    // When: the owner reviews the origin, approves once and receives a signed request.
    const { elements, browser } = ownerPage();
    const f = await fixture(1, browser);
    Object.assign(f.intent, intent);
    f.context.fill_allowance = { revision: 3, expires_at_ms: null };
    const source = await f.enrolled();
    const row = elements.get("hosted-fill-list")!.children[0]!;
    expect(row.children.some((c) => c.textContent.includes("Site scripts can read"))).toBe(true);
    expect(f.commands.some((c) => c.kind === "fill.ready")).toBe(false);
    row.children.find((c) => c.textContent === "Allow ClickUp once")!.listeners.get("click")!();
    const binding = { ...f.binding(source), fields, owner_clickup: true };
    f.release(binding);
    await f.settle();
    f.release(binding);
    await f.settle();

    // Then: the source seals only the approved roles and never replays input.
    expect(f.sealedRoles).toEqual([[...roles]]);
    expect(f.commands.filter((c) => c.kind === "source.delivery")).toHaveLength(1);
    f.flow.stop();
  }
});

test("mobile automatic fills distinguish requested fields from observed input", async () => {
  // Given: the mobile owner has allowed automatic fills for one eligible login.
  const { browser, elements } = ownerPage();
  elements.set("mobile-mode", new OwnerElement());
  const f = await fixture(1, browser);
  f.grant(8, null);

  // When: Grok Bot requests a password without reporting any browser input.
  await f.enrolled();
  const row = elements.get("hosted-fill-list")!.children[0]!;
  const field = row.children.find((child) => child.className === "field-progress");

  // Then: the owner sees the field without a false success or a second decision.
  expect(field?.textContent).toBe("Password");
  expect(field?.children[0]?.textContent).toBe("Requested");
  expect(row.children.some((child) => child.tagName === "button")).toBe(false);
  f.flow.stop();
});

test("site permission follows the selected account across fields but never another site or account", async () => {
  // Given: the owner permits the second of two logins for this website until disconnect.
  const f = await fixture(2, undefined, true);
  const source = await f.enrolled();
  f.frame({
    channel: "gbb-hosted-v1",
    kind: "accounts.query",
    accountRevision: 0,
    id: crypto.randomUUID(),
    website: f.intent.website,
    source_generation: source.generation,
    expires_at_ms: f.now() + 5000,
  });
  await f.settle();
  const accounts = (f.commands.find((c) => c.kind === "accounts.result") as any).result.accounts;
  await f.flow.allow(f.intent.operation_id, 1, true);
  f.release(f.binding(source));
  await f.settle();

  // When: a new username request targets the same account, a sibling site or a different login.
  for (const [suffix, website, index] of [
    ["a", f.intent.website, 1],
    ["b", f.intent.website, 0],
    ["c", "https://other.example.com", 1],
  ] as const) {
    const next = {
      ...f.intent,
      request_id: "r." + suffix.repeat(22),
      operation_id: crypto.randomUUID(),
      website,
      fields: 1,
      mode: "username" as const,
      account_handle: accounts[index].account_handle,
    };
    f.context.requests = [next];
    f.frame();
    await f.settle();
    // Then: only the previously selected account advances without a second decision.
    expect(
      f.commands.some((c) => c.kind === "fill.ready" && c.operation_id === next.operation_id),
    ).toBe(suffix === "a");
    if (suffix === "a") {
      f.release({
        ...f.binding(source),
        request_id: next.request_id,
        operation_id: next.operation_id,
        fields: 1,
      });
      await f.settle();
    }
  }
  expect(f.sealedItems.length === 2 && f.sealedItems.every((id) => id === "local-item-1")).toBe(
    true,
  );
  expect(f.sealedRoles).toEqual([["password"], ["username"]]);
  expect(JSON.stringify([...f.stored, ...f.commands]).includes("local-item-")).toBe(false);
  f.disconnect();
  expect(f.view().siteGrants).toHaveLength(0);
  f.flow.stop();
});

test("revoking a site cancels its pending and in-flight authority", async () => {
  // Given: the selected login was approved for this session.
  for (const duringRelease of [true, false]) {
    const f = await fixture(1, undefined, true);
    const source = await f.enrolled();
    await f.flow.allow(f.intent.operation_id, 0, true);
    // When: the owner revokes before or during encryption.
    if (duringRelease) f.release(f.binding(source));
    f.flow.revokeSite(f.view().siteGrants[0]!.key);
    if (!duringRelease) f.release(f.binding(source));
    await f.settle();
    // Then: the browser receives nothing and a later request needs a new gesture.
    expect(f.commands.some((c) => c.kind === "source.delivery")).toBe(false);
    f.context.requests = [
      { ...f.intent, request_id: "r." + "b".repeat(22), operation_id: crypto.randomUUID() },
    ];
    f.frame();
    await f.settle();
    expect(f.view().requests[0]?.canAllow).toBe(true);
    expect(f.commands.filter((c) => c.kind === "fill.ready")).toHaveLength(1);
    f.flow.stop();
  }
});

test("one-time, disabled and mandatory manual fills cannot create site authority", async () => {
  // Given: one-time permission, a disabled rollout, or an origin requiring fresh approval.
  for (const scenario of ["once", "disabled", "manual"]) {
    const f = await fixture(1, undefined, scenario !== "disabled");
    if (scenario === "manual")
      Object.assign(f.intent, {
        website: "https://login.newrelic.com",
        fields: 1,
        mode: "username",
      });
    await f.enrolled();
    // When: the owner responds to the request.
    await f.flow.allow(f.intent.operation_id, 0, scenario !== "once");
    // Then: only the current ordinary one-time decision proceeds.
    expect(f.view().siteGrants).toHaveLength(0);
    expect(f.commands.some((c) => c.kind === "fill.ready")).toBe(scenario === "once");
    f.flow.stop();
  }
});

test("site approval never guesses an account or follows a login to a different origin", async () => {
  // Given: one account has permission on the original site.
  for (const count of [1, 2]) {
    const f = await fixture(count, undefined, true);
    const source = await f.enrolled();
    await f.flow.allow(f.intent.operation_id, 0, true);
    f.release(f.binding(source));
    await f.settle();

    // When: a new request has either a different site or multiple possible accounts.
    f.context.requests = [
      {
        ...f.intent,
        request_id: "r." + "s".repeat(22),
        operation_id: crypto.randomUUID(),
        website: count === 1 ? "https://other.example.com" : f.intent.website,
      },
    ];
    f.frame();
    await f.settle();

    // Then: the owner must decide again.
    expect(f.commands.filter((c) => c.kind === "fill.ready")).toHaveLength(1);
    expect(f.view().requests[0]?.canAllow).toBe(true);

    // And: locking clears the original permission.
    f.lock();
    expect(f.view().siteGrants).toHaveLength(0);
    f.flow.stop();
  }
});
