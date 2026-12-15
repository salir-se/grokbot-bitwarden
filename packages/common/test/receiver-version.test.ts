import { expect, test } from "bun:test";

import {
  HOSTED_CHANNEL,
  parseHostedReceiverFrame,
  receiverSupported,
} from "../src/hosted-delivery.ts";

test("the hosted minimum uses Chrome numeric ordering and refuses malformed claims", () => {
  // Given: builds on either side of the session control release.
  // When: the backend checks whether each receiver can enforce deadlines.
  for (const version of ["0.1.65535", "0.2.0-beta", "00.2.0", "0.65536.0", "1.2.3.4.5"])
    expect(receiverSupported(version)).toBe(false);
  // Then: a higher numeric release and a fourth build component remain valid.
  for (const version of ["0.2.0", "0.10.0", "0.2.0.1", "1.0.0"])
    expect(receiverSupported(version)).toBe(true);
});

test("a cleanup wakeup cannot specify a deletion target", () => {
  // Given: a wakeup for the current browser.
  const wake = { channel: HOSTED_CHANNEL, kind: "cleanup.wake", accountRevision: 1 } as const;
  // When: another party attempts to add a destination.
  expect(() => parseHostedReceiverFrame({ ...wake, website: "https://example.com" })).toThrow();
  // Then: only the scope-free notification is accepted.
  expect(parseHostedReceiverFrame(wake)).toEqual(wake);
});
