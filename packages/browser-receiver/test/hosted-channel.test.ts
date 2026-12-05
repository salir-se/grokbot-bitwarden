import { expect, test } from "bun:test";

import {
  HOSTED_CHANNEL,
  type HostedReceiverFrame,
  publicSigningKey,
  sealExtensionDelivery,
  SecretBytes,
} from "@salir/gbb-common/browser";

import type { HostedBrowserPort } from "../src/hosted-browser.ts";
import { HostedChannel, type HostedSocket } from "../src/hosted-channel.ts";

const connection = `c.${"a".repeat(22)}`;
const invitation = `e.${"a".repeat(22)}.${"b".repeat(22)}`;

class Socket implements HostedSocket {
  readyState = 0;
  onopen: (() => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  readonly sent: any[] = [];
  send(value: string) {
    this.sent.push(JSON.parse(value));
  }
  close() {
    this.readyState = 3;
  }
  open() {
    this.readyState = 1;
    this.onopen?.();
  }
  receive(value: unknown) {
    this.onmessage?.({ data: JSON.stringify(value) });
  }
}
async function settle() {
  for (let index = 0; index < 12; index++) await Promise.resolve();
}

function harness() {
  const sockets: Socket[] = [];
  const urls: string[] = [];
  const timers: Array<{ callback: () => void; milliseconds: number }> = [];
  let resets = 0;
  let discoveries = 0;
  const browser: HostedBrowserPort = {
    reset() {
      resets++;
    },
    async discover() {
      discoveries++;
      return { candidates: [] };
    },
    async prepare() {
      return { prepared: true };
    },
    async current() {
      return true;
    },
    async fill() {
      return ["password"];
    },
  };
  const channel = new HostedChannel({
    browser,
    serviceOrigin: "https://staging.example.test",
    socket: (url) => {
      urls.push(url);
      const value = new Socket();
      sockets.push(value);
      return value;
    },
    every: (callback, milliseconds) => {
      timers.push({ callback, milliseconds });
      return callback;
    },
    cancelEvery: () => {},
  });
  return {
    channel,
    sockets,
    urls,
    timers,
    browser,
    resets: () => resets,
    discoveries: () => discoveries,
  };
}

async function connected(h: ReturnType<typeof harness>, authorized = false) {
  await h.channel.connect(invitation);
  const socket = h.sockets[0]!;
  socket.open();
  const status = await h.channel.status();
  const now = Date.now();
  const seed = SecretBytes.fromBytes(new Uint8Array(32).fill(17));
  const context: Extract<HostedReceiverFrame, { kind: "receiver.context" }> = {
    channel: HOSTED_CHANNEL,
    kind: "receiver.context",
    connection,
    accountRevision: 0,
    receiver: {
      offer: status.offer,
      fingerprint: status.fingerprint,
      owner_confirmed: true,
      receiver_confirmed: true,
      ...(authorized
        ? {
            enrollment: {
              id: crypto.randomUUID(),
              confirmation_id: "a".repeat(22),
              connection,
              account_revision: 0,
              issued_at_ms: now - 1,
              expires_at_ms: now - 1 + 120_000,
              receiver_fingerprint: status.fingerprint,
              accepted_at_ms: now,
            },
          }
        : {}),
    },
    source: { generation: crypto.randomUUID(), signing_key: publicSigningKey(seed) },
  };
  seed.zeroize();
  socket.receive(context);
  await settle();
  return { socket, context, status };
}

test("the invitation authenticates a fixed socket URL without becoming a URL parameter", async () => {
  // Given: an installed receiver with a temporary public offer.
  const h = harness();
  try {
    // When: its own popup connects using a fresh room invitation.
    const { socket, status } = await connected(h);
    // Then: the invitation travels only in the first bounded control frame, never in the URL.
    expect(h.urls).toEqual(["wss://staging.example.test/pair/receiver"]);
    expect(socket.sent[0]).toEqual({
      channel: HOSTED_CHANNEL,
      kind: "receiver.hello",
      invitation,
      offer: status.offer,
    });
    expect(h.timers[0]!.milliseconds).toBe(20_000);
    h.timers[0]!.callback();
    expect(socket.sent.at(-1)).toEqual({
      channel: HOSTED_CHANNEL,
      kind: "ping",
      accountRevision: 0,
    });
    expect(JSON.stringify(status)).not.toContain("privateKey");
  } finally {
    await h.channel.reset();
  }
});

test("failed hello dispatch cannot leave an unauthenticated heartbeat behind", async () => {
  // Given: Chrome opens the channel but its first send fails.
  const h = harness();
  try {
    await h.channel.connect(invitation);
    const socket = h.sockets[0]!;
    socket.send = () => {
      throw new Error("synthetic transport failure");
    };
    // When: authentication is attempted on that broken transport.
    socket.open();
    // Then: it returns to a fresh disconnected identity with no recurring heartbeat.
    expect(h.timers).toHaveLength(0);
    expect((await h.channel.status()).state).toBe("disconnected");
  } finally {
    await h.channel.reset();
  }
});

test("legacy confirmation flags alone cannot replace a code-authorized receiver binding", async () => {
  // Given: a legacy service context has no receipt from the six-digit confirmation.
  const h = harness();
  try {
    const { socket, context, status } = await connected(h);
    // When: a discovery arrives before local confirmation.
    socket.receive({
      channel: HOSTED_CHANNEL,
      kind: "discover",
      accountRevision: 0,
      id: crypto.randomUUID(),
      website: "https://example.test",
      expires_at_ms: Date.now() + 5000,
    });
    await settle();
    // Then: no browser metadata operation runs.
    expect(h.discoveries()).toBe(0);
    expect((await h.channel.status()).state).toBe("confirmation_required");
    // And: only after explicit local confirmation may the authenticated context enable requests.
    await h.channel.confirm(status.fingerprint);
    socket.receive(context);
    await settle();
    socket.receive({
      channel: HOSTED_CHANNEL,
      kind: "discover",
      accountRevision: 0,
      id: crypto.randomUUID(),
      website: "https://example.test",
      expires_at_ms: Date.now() + 5000,
    });
    await settle();
    expect(h.discoveries()).toBe(1);
    expect((await h.channel.status()).state).toBe("ready");
  } finally {
    await h.channel.reset();
  }
});

test("the receiver automatically acknowledges the accepted code's exact key binding", async () => {
  // Given: the code authorized this receiver's own public key and epoch.
  const h = harness();
  try {
    const { socket, status } = await connected(h, true);

    // When: the enrollment receipt arrives through its authenticated invitation channel.
    await settle();

    // Then: the automatic acknowledgment completes setup without a popup confirmation gesture.
    expect(socket.sent.filter((frame) => frame.kind === "receiver.confirm")).toEqual([
      {
        channel: HOSTED_CHANNEL,
        kind: "receiver.confirm",
        accountRevision: 0,
        fingerprint: status.fingerprint,
      },
    ]);
    expect((await h.channel.status()).state).toBe("ready");
  } finally {
    await h.channel.reset();
  }
});

test("source lock preserves verified receiver identity but withdraws all fill authority", async () => {
  // Given: a browser that both sides confirmed against the complete offer fingerprint.
  const h = harness();
  try {
    const { socket, context, status } = await connected(h);
    await h.channel.confirm(status.fingerprint);
    socket.receive(context);
    await settle();
    // When: the same account revision reports the source locked.
    socket.receive({ ...context, source: null });
    await settle();
    const locked = await h.channel.status();
    // Then: recipient pairing survives while prepared input and source authority disappear.
    expect(locked.offer).toEqual(status.offer);
    expect(locked.state).toBe("source_locked");
    expect(h.resets()).toBeGreaterThan(0);
    // And: a freshly opened source generation can resume without manufacturing old item approval.
    socket.receive({ ...context, source: { ...context.source!, generation: crypto.randomUUID() } });
    await settle();
    expect((await h.channel.status()).state).toBe("ready");
  } finally {
    await h.channel.reset();
  }
});

test.each(["loss", "revision", "foreign-offer", "malformed"])(
  "%s requires a fresh invitation and receiver epoch",
  async (reason) => {
    // Given: an established receiver channel and its captured old callback.
    const h = harness();
    try {
      const { socket, context, status } = await connected(h);
      const stale = socket.onmessage!;
      // When: the transport or its authenticated identity becomes invalid.
      if (reason === "loss") socket.onclose?.();
      if (reason === "revision") socket.receive({ ...context, accountRevision: 1 });
      if (reason === "foreign-offer")
        socket.receive({
          ...context,
          receiver: { ...context.receiver, fingerprint: "a".repeat(64) },
        });
      if (reason === "malformed")
        socket.receive({ channel: HOSTED_CHANNEL, kind: "evaluate", secret: "not-a-command" });
      await settle();
      const renewed = await h.channel.status();
      // Then: neither a closed channel nor an old context callback can revive its key or authority.
      expect(renewed.offer.receiver_epoch).not.toBe(status.offer.receiver_epoch);
      expect(renewed.offer.recipient_public_key).not.toBe(status.offer.recipient_public_key);
      stale({ data: JSON.stringify(context) });
      await settle();
      expect((await h.channel.status()).state).toBe("disconnected");
    } finally {
      await h.channel.reset();
    }
  },
);

test("source withdrawal during input retains uncertainty instead of reporting retryable unavailability", async () => {
  // Given: delivery reached the browser but its acknowledgment has not returned.
  const h = harness();
  const gate = Promise.withResolvers<readonly "password"[]>();
  const entered = Promise.withResolvers<void>();
  h.browser.fill = async () => {
    entered.resolve();
    return gate.promise;
  };
  const seed = SecretBytes.fromBytes(new Uint8Array(32).fill(17));
  try {
    const { socket, context, status } = await connected(h);
    await h.channel.confirm(status.fingerprint);
    socket.receive(context);
    await settle();
    const now = Date.now();
    const binding = {
      version: 1 as const,
      purpose: "extension_fill" as const,
      connection,
      source_generation: context.source!.generation,
      receiver_epoch: status.offer.receiver_epoch,
      operation_id: crypto.randomUUID(),
      request_id: `r.${"a".repeat(22)}`,
      target: {
        tab_id: 7,
        frame_id: 0,
        document_id: "actual-document",
        origin: "https://example.test",
      },
      fields: 2,
      issued_at_ms: now,
      expires_at_ms: now + 5000,
    };
    const item = SecretBytes.fromUtf8('{"password":"synthetic-value"}');
    let delivery;
    try {
      delivery = await sealExtensionDelivery(
        seed,
        status.offer.recipient_public_key,
        binding,
        item,
      );
    } finally {
      item.zeroize();
    }
    const id = crypto.randomUUID();
    socket.receive({
      channel: HOSTED_CHANNEL,
      kind: "deliver",
      accountRevision: 0,
      id,
      binding,
      delivery,
    });
    await entered.promise;
    // When: the source locks after possible input, before the browser acknowledgment.
    socket.receive({ ...context, source: null });
    await settle();
    gate.resolve(["password"]);
    await settle();
    // Then: the reply cannot suggest that no input occurred.
    expect(
      socket.sent.find((frame) => frame.kind === "receiver.reply" && frame.id === id)?.result,
    ).toEqual({ state: "input_unknown", fields_filled: [] });
  } finally {
    gate.resolve(["password"]);
    seed.zeroize();
    await h.channel.reset();
  }
});
