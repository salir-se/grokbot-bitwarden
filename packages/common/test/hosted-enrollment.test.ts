import { expect, test } from "bun:test";

import { createRecipientKey } from "../src/bootstrap.ts";
import { extensionReceiverFingerprint } from "../src/extension-delivery.ts";
import {
  codeAuthorizedReceiver,
  HOSTED_INVITATION_MS,
  parseHostedEnrollmentGrant,
  parseHostedOwnerFrame,
} from "../src/hosted-delivery.ts";

async function fixture() {
  const key = await createRecipientKey();
  const offer = {
    version: 1 as const,
    receiver_epoch: crypto.randomUUID(),
    recipient_public_key: key.publicKey,
  };
  const grant = {
    id: crypto.randomUUID(),
    confirmation_id: "a".repeat(22),
    connection: "c.abcdefghijklmnopqrstuv",
    account_revision: 3,
    issued_at_ms: 1_800_000_000_000,
    expires_at_ms: 1_800_000_000_000 + HOSTED_INVITATION_MS,
  };
  const fingerprint = extensionReceiverFingerprint(offer);
  const receiver = {
    offer,
    fingerprint,
    owner_confirmed: true,
    receiver_confirmed: false,
    enrollment: {
      ...grant,
      receiver_fingerprint: fingerprint,
      accepted_at_ms: grant.issued_at_ms + 1,
    },
  };
  return { grant, receiver };
}

test("a consumed code's receipt authorizes only its exact connection, revision and receiver", async () => {
  // Given: the server accepted one receiver during the confirmation's fixed enrollment window.
  const { grant, receiver } = await fixture();

  // When: an admitted owner page or extension checks that public enrollment receipt.
  const frame = parseHostedOwnerFrame({
    channel: "gbb-hosted-v1",
    kind: "context",
    connection: grant.connection,
    accountRevision: grant.account_revision,
    receiver,
    source: null,
    requests: [],
    receipts: [],
  });
  if (frame.kind !== "context") throw new Error("Expected owner context");

  // Then: the exact receiver is recognized without a second human comparison.
  expect(parseHostedEnrollmentGrant(grant)).toEqual(grant);
  expect(codeAuthorizedReceiver(frame.receiver, grant.connection, grant.account_revision)).toBe(
    true,
  );
  expect(
    codeAuthorizedReceiver(frame.receiver, "c.bbcdefghijklmnopqrstuv", grant.account_revision),
  ).toBe(false);
  expect(codeAuthorizedReceiver(frame.receiver, grant.connection, grant.account_revision + 1)).toBe(
    false,
  );
});

test("an unconfirmed browser and an unrelated or late receipt cannot establish identity", async () => {
  // Given: a genuine receipt plus possible changes to its authority or accepted key.
  const { grant, receiver } = await fixture();
  const changes = [
    { receiver_fingerprint: "f".repeat(64) },
    { accepted_at_ms: grant.expires_at_ms },
    { accepted_at_ms: grant.issued_at_ms - 1 },
    { expires_at_ms: grant.expires_at_ms + 1 },
    { confirmation_id: "not-a-confirmation" },
  ];

  // When: the same connection receives one of those substituted receipts.
  // Then: none can create a locally trusted receiver or source authority.
  for (const change of changes)
    expect(
      codeAuthorizedReceiver(
        { ...receiver, enrollment: { ...receiver.enrollment, ...change } },
        grant.connection,
        grant.account_revision,
      ),
    ).toBe(false);
  expect(
    codeAuthorizedReceiver(
      { ...receiver, owner_confirmed: false },
      grant.connection,
      grant.account_revision,
    ),
  ).toBe(false);
  const { enrollment, ...legacy } = receiver;
  expect(codeAuthorizedReceiver(legacy, grant.connection, grant.account_revision)).toBe(false);
});
