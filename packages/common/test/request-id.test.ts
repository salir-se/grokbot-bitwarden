import { expect, test } from "bun:test";

import { deriveReceiverRequestId, isCanonicalUuid } from "../src/bootstrap.ts";

test("binds wire UUIDs to receiver epoch and full request context rather than caller-selected wire values", () => {
  // Given: a durable host intent reference and one complete authorized request context.
  const scope = {
    user_id: "owner",
    connection_id: "connection",
    conversation_id: "conversation",
    agent_id: "agent",
    browser_id: "browser",
    receiver_epoch: crypto.randomUUID(),
  };
  const intent = crypto.randomUUID();
  const first = deriveReceiverRequestId(scope, intent);

  // When: any owner/context field changes or recovered Noise state starts a fresh receiver epoch.
  const changed = Object.keys(scope).map((key) =>
    deriveReceiverRequestId(
      { ...scope, [key]: key === "receiver_epoch" ? crypto.randomUUID() : "other" },
      intent,
    ),
  );

  // Then: the deterministic reserved wire ID is canonical UUIDv8 and cannot equal a prior context's response ID.
  expect(isCanonicalUuid(first)).toBe(true);
  expect(first[14]).toBe("8");
  expect(deriveReceiverRequestId(scope, intent)).toBe(first);
  expect(changed.every((value) => value !== first)).toBe(true);

  // And: two separate requests in the same browser cannot receive each other's response.
  expect(deriveReceiverRequestId(scope, crypto.randomUUID())).not.toBe(first);
  expect(isCanonicalUuid("-".repeat(36))).toBe(false);
  expect(() => deriveReceiverRequestId(scope, "-".repeat(36))).toThrow("BOOTSTRAP_INVALID");
});
