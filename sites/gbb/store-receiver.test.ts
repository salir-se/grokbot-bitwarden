import { expect, test } from "bun:test";

import { validateReceiverChange, validateStoreRelease } from "./store-receiver.ts";

test("a store release cannot reuse or decrease an uploaded Chrome version", () => {
  // Given: Chrome previously accepted a staging release.
  const previous = "0.2.9";

  // When: a release or CI comparison is requested.
  const release = (version: string) => validateStoreRelease(version, previous);

  // Then: only a strictly newer numeric version can produce an upload candidate.
  expect(release("0.2.10")).toBe("0.2.10");
  for (const candidate of [previous, "0.2.9.0", "0.1.0", "0.3.0-beta.2", "0.3.65536"]) {
    expect(() => release(candidate)).toThrow();
  }
});

test("an unrelated release keeps the base receiver while competing receiver releases must advance it", () => {
  // Given: both branches originally shared the first receiver and main has since advanced.
  const validate = (head: string, merged: string) =>
    validateReceiverChange({
      ancestor: "0.1.0",
      base: "0.2.0",
      head,
      merged,
    });

  // When: Release Please changes the root package alone, the merge result keeps the base receiver.
  expect(() => validate("0.1.0", "0.2.0")).not.toThrow();

  // Then: independently selecting the same update, a downgrade, or a stale merge is refused.
  expect(() => validate("0.2.0", "0.2.0")).toThrow();
  expect(() => validate("0.1.1", "0.1.1")).toThrow();
  expect(() => validate("0.2.1", "0.2.0")).toThrow();
  expect(() => validate("0.2.1", "0.2.1")).not.toThrow();
});
