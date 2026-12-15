import { expect, test } from "bun:test";

import {
  installTrustedFieldContent,
  type TrustedFieldRuntime,
} from "../src/trusted-field-content.ts";

const CHANNEL = "gbb-trusted-fields-v1";
const ownSender = { id: "receiver", url: "chrome-extension://receiver/background.js" };

function harness() {
  let listener!: Parameters<TrustedFieldRuntime["onMessage"]["addListener"]>[0];
  const runtime: TrustedFieldRuntime = {
    id: "receiver",
    getURL: (path) => `chrome-extension://receiver/${path}`,
    onMessage: {
      addListener: (value) => {
        listener = value;
      },
    },
  };
  // No DOM is available here: rejected messages must not reach a document operation.
  installTrustedFieldContent(runtime, {} as Document);
  return (message: unknown, sender = ownSender) => {
    const replies: unknown[] = [];
    listener(message, sender, (reply) => replies.push(reply));
    return replies;
  };
}

test.each([
  {},
  { ...ownSender, id: "another-extension" },
  { ...ownSender, url: "https://example.com" },
  { ...ownSender, url: "chrome-extension://receiver/popup.html" },
  { ...ownSender, tab: { id: 1 } },
])(
  "page, popup and foreign extension senders cannot reach private field commands: %j",
  (sender) => {
    // Given: a content bridge and a sender that is not its own background worker.
    const send = harness();
    // When: that sender tries to discover credential fields.
    const replies = send({ channel: CHANNEL, kind: "discover" }, sender as typeof ownSender);
    // Then: no command runs and no page metadata is returned.
    expect(replies).toEqual([]);
  },
);

test.each([
  { value: null },
  { value: [] },
  { value: { channel: "page-owned-channel", kind: "discover" } },
])("unrelated message shapes are ignored: %j", ({ value: message }) => {
  // Given: the private background sender and an unrelated message.
  const send = harness();
  // When: it reaches the listener.
  const replies = send(message);
  // Then: no field metadata or implementation diagnostics escape.
  expect(replies).toEqual([]);
});

test.each([
  { kind: "discover", values: "private-canary" },
  { kind: "prepare", selection: null, operation_id: "invalid", expires_at_ms: 0 },
  { kind: "fill", operation_id: "invalid", values: ["private-canary"] },
  { kind: "fill", operation_id: "invalid", values: [-1, 256, 1.5] },
  { kind: "evaluate", script: "private-canary" },
  {
    kind: "cancel",
    operation_id: "11111111-1111-4111-8111-111111111111",
    review_id: "22222222-2222-4222-8222-222222222222",
  },
  { kind: "discover" },
])("malformed or unsupported private requests return only fixed feedback: %j", (command) => {
  // Given: no valid document discovery and a malformed or unsupported command.
  const send = harness();
  // When: the own worker sends it through the strict bridge.
  const replies = send({ channel: CHANNEL, ...command });
  // Then: errors never copy caller values, browser exceptions or DOM data.
  expect(replies).toEqual([{ ok: false, error: "FIELD_REQUEST_REFUSED" }]);
});

test("private input bytes are wiped even when no prepared operation authorizes input", () => {
  // Given: valid encoded private values but no matching prepared selection.
  const send = harness();
  const values = Array.from(new TextEncoder().encode('{"password":"private-canary"}'));
  // When: input is refused before reaching any DOM effect.
  const replies = send({
    channel: CHANNEL,
    kind: "fill",
    operation_id: crypto.randomUUID(),
    expires_at_ms: Date.now() + 5000,
    values,
  });
  // Then: only fixed metadata returns and the message's byte array is cleared.
  expect(replies).toEqual([{ ok: false, error: "FIELD_REQUEST_REFUSED" }]);
  expect(values.every((value) => value === 0)).toBe(true);
});

test("cancelling an operation acknowledges no values or authority", () => {
  // Given: an own-worker cancellation for an opaque operation.
  const send = harness();
  // When: it withdraws that operation.
  const replies = send({ channel: CHANNEL, kind: "cancel", operation_id: crypto.randomUUID() });
  // Then: the acknowledgment contains no field, document or credential data.
  expect(replies).toEqual([{ ok: true }]);
});
