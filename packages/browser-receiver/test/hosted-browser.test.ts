import { expect, test } from "bun:test";

import { type ExtensionFillBinding, SecretBytes } from "@salir/gbb-common/browser";

import { HostedBrowser, type HostedChromeApi } from "../src/hosted-browser.ts";

const NOW = 1_700_000_000_000;
const ORIGIN = "https://example.test";

function harness(now: () => number = () => NOW) {
  const discovery = {
    discovery_id: crypto.randomUUID(),
    top_origin: ORIGIN,
    expires_at_ms: NOW + 30_000,
    frames: [
      {
        frame_handle: crypto.randomUUID(),
        origin_chain: [ORIGIN],
        fields: [
          {
            field_handle: crypto.randomUUID(),
            form_handle: crypto.randomUUID(),
            ordinal: 1,
            kind: "password" as const,
            role_hints: ["password" as const],
          },
        ],
      },
    ],
  };
  const frames = [
    { frameId: 0, parentFrameId: -1, documentId: "actual-document", url: ORIGIN + "/login" },
  ];
  const messages: Array<{ message: any; options: any }> = [];
  let active = true;
  let focused = true;
  let reply: (message: any) => Promise<any> = async (message) =>
    message.kind === "discover"
      ? { ok: true, discovery }
      : message.kind === "prepare"
        ? { ok: true, prepared: {} }
        : { ok: true, fields_filled: ["password"] };
  const api: HostedChromeApi = {
    tabs: {
      query: async () => [{ id: 7, url: ORIGIN + "/login", active, windowId: 2 }],
      get: async () => ({ active, windowId: 2 }),
      sendMessage: async (_id, message, options) => {
        messages.push({ message, options });
        return reply(message);
      },
    },
    windows: { get: async () => ({ focused }) },
    webNavigation: { getAllFrames: async () => frames },
  };
  const browser = new HostedBrowser(api, now);
  const binding: ExtensionFillBinding = {
    version: 1,
    purpose: "extension_fill",
    connection: `c.${"a".repeat(22)}`,
    source_generation: crypto.randomUUID(),
    receiver_epoch: crypto.randomUUID(),
    operation_id: crypto.randomUUID(),
    request_id: `r.${"a".repeat(22)}`,
    target: { tab_id: 7, frame_id: 0, document_id: "actual-document", origin: ORIGIN },
    fields: 2,
    issued_at_ms: NOW,
    expires_at_ms: NOW + 5000,
  };
  const selection = {
    discovery_id: discovery.discovery_id,
    frame_handle: discovery.frames[0]!.frame_handle,
    fields: [
      { field_handle: discovery.frames[0]!.fields[0]!.field_handle, role: "password" as const },
    ],
  };
  return {
    browser,
    discovery,
    binding,
    selection,
    messages,
    frames,
    setActive: (value: boolean) => {
      active = value;
    },
    setFocused: (value: boolean) => {
      focused = value;
    },
    setReply: (value: typeof reply) => {
      reply = value;
    },
  };
}

test("hosted discovery binds safe handles to actual Chrome document metadata", async () => {
  // Given: Chrome reports the active HTTPS document and its content script returns safe fields.
  const h = harness();
  // When: discovery and preparation run through the production browser adapter.
  const discovered = await h.browser.discover(ORIGIN, NOW + 5000);
  const prepared = await h.browser.prepare(h.binding, h.selection);
  // Then: only Chrome supplies numeric target identity and every private message pins the document.
  expect(discovered.candidates).toEqual([{ discovery: h.discovery, target: h.binding.target }]);
  expect(prepared).toEqual({ prepared: true });
  expect(
    h.messages.every(
      ({ options }) => options.frameId === 0 && options.documentId === "actual-document",
    ),
  ).toBe(true);
  expect(await h.browser.current(h.binding)).toBe(true);
});

test.each(["inactive", "unfocused", "navigation", "foreign-ancestor"])(
  "unsafe target %s cannot be prepared or filled",
  async (scenario) => {
    // Given: a discovery that was valid before the browser context changed.
    const h = harness();
    await h.browser.discover(ORIGIN, NOW + 5000);
    if (scenario === "inactive") h.setActive(false);
    if (scenario === "unfocused") h.setFocused(false);
    if (scenario === "navigation") h.frames[0]!.documentId = "replacement-document";
    if (scenario === "foreign-ancestor") h.frames[0]!.url = "https://foreign.test/login";
    // When: that old selection is prepared.
    // Then: the adapter refuses before a private fill message can be dispatched.
    await expect(h.browser.prepare(h.binding, h.selection)).rejects.toThrow(
      "HOSTED_BROWSER_REFUSED",
    );
    expect(h.messages.some(({ message }) => ["prepare", "fill"].includes(message.kind))).toBe(
      false,
    );
  },
);

test("input dispatch forwards the shorter TOTP deadline, wipes bytes and consumes the operation", async () => {
  // Given: one prepared password operation and a shorter receiver input deadline.
  const h = harness();
  await h.browser.discover(ORIGIN, NOW + 5000);
  await h.browser.prepare(h.binding, h.selection);
  const values = SecretBytes.fromUtf8('{"password":"synthetic-value"}');
  try {
    // When: the receiver privately dispatches approved input once.
    expect(await h.browser.fill(h.binding, values, () => true, NOW + 1000)).toEqual(["password"]);
    // Then: the content deadline cannot outlive TOTP validity and the transport array is wiped.
    const sent = h.messages.find(({ message }) => message.kind === "fill")!.message;
    expect(sent.expires_at_ms).toBe(NOW + 1000);
    expect(sent.values).toHaveLength(values.byteLength);
    expect(sent.values.every((byte: number) => byte === 0)).toBe(true);
    expect(await h.browser.current(h.binding)).toBe(false);

    // And: the same approval cannot prepare another fill while the page is still live.
    await expect(h.browser.prepare(h.binding, h.selection)).rejects.toThrow(
      "HOSTED_BROWSER_REFUSED",
    );
    expect(h.messages.filter(({ message }) => message.kind === "prepare")).toHaveLength(1);
  } finally {
    values.zeroize();
  }
});

test("source reset fences a discovery response already in flight", async () => {
  // Given: a content script response arrives after the source reset.
  const h = harness();
  h.setReply(async () => {
    h.browser.reset();
    return { ok: true, discovery: h.discovery };
  });
  // When: discovery completes against that retired operation context.
  // Then: stale handles cannot reenter the new source generation.
  await expect(h.browser.discover(ORIGIN, NOW + 5000)).rejects.toThrow("HOSTED_BROWSER_REFUSED");
  await expect(h.browser.prepare(h.binding, h.selection)).rejects.toThrow("HOSTED_BROWSER_REFUSED");
});

test("expired one-use operation ids stop counting once their binding can no longer be used", async () => {
  // Given: 512 operations prepared and reset within one service-worker lifetime.
  let clock = NOW;
  const h = harness(() => clock);
  const prepare = async (issuedAt: number) => {
    h.browser.reset();
    await h.browser.discover(ORIGIN, clock + 5000);
    return h.browser.prepare(
      {
        ...h.binding,
        operation_id: crypto.randomUUID(),
        issued_at_ms: issuedAt,
        expires_at_ms: issuedAt + 5000,
      },
      h.selection,
    );
  };
  for (let index = 0; index < 512; index++) await prepare(NOW);

  // When: one more arrives while those bindings are live, and another after they expired.
  const crowded = prepare(NOW);
  await expect(crowded).rejects.toThrow("HOSTED_BROWSER_REFUSED");
  clock = NOW + 5001;
  const later = await prepare(clock);

  // Then: live tombstones still bound the work, expired ones no longer block new fills.
  expect(later).toEqual({ prepared: true });
});

test("only proven pre-input refusals are safe to classify as refused", async () => {
  // Given: a prepared document can lose focus, refuse before typing or lose its reply after typing.
  for (const reason of ["focus", "FIELD_REQUEST_REFUSED", "FIELD_INPUT_UNKNOWN", "malformed"]) {
    const h = harness();
    await h.browser.discover(ORIGIN, NOW + 5000);
    await h.browser.prepare(h.binding, h.selection);
    h.setFocused(reason !== "focus");
    h.setReply(async () =>
      reason === "malformed"
        ? { ok: false, error: "FIELD_REQUEST_REFUSED", extra: true }
        : { ok: false, error: reason },
    );
    const values = SecretBytes.fromUtf8("synthetic");

    // When: the approved password reaches the browser adapter.
    try {
      const result = h.browser.fill(h.binding, values, () => true, NOW + 1000);

      // Then: possible input never becomes a definitive refusal.
      if (reason === "focus" || reason === "FIELD_REQUEST_REFUSED")
        expect(await result).toBe("refused");
      else await expect(result).rejects.toThrow();

      // And: no input is dispatched to an unfocused window.
      expect(h.messages.filter((x) => x.message.kind === "fill")).toHaveLength(
        reason === "focus" ? 0 : 1,
      );
    } finally {
      values.zeroize();
    }
  }
});
