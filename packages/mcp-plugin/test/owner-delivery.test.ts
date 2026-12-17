import { expect, test } from "bun:test";

import { createRecipientKey, sealRecipient } from "../../common/src/bootstrap.ts";
import { DeliveryInbox, type ExtensionFillBinding } from "../../common/src/extension-delivery.ts";
import { SecretBytes } from "../../common/src/secret.ts";
import { OwnerDeliverySession } from "../pairing-app/delivery.ts";
import type { UnlockController } from "../pairing-app/unlock/controller.ts";

const NOW = 1_800_000_000_000;
const CONNECTION = "c.abcdefghijklmnopqrstuv";
const REQUEST = "r.abcdefghijklmnopqrstuv";

async function fixture() {
  const recipient = await createRecipientKey();
  let phase = "unlocked";
  let now = NOW;
  let effects = 0;
  let beforeSeal = () => {};
  const vault = {
    get status() {
      return { phase };
    },
    subscribe() {
      return () => {};
    },
    async sealLoginForReceiver(input: { recipientPublicKey: string; binding: Uint8Array }) {
      effects += 1;
      beforeSeal();
      const item = SecretBytes.fromUtf8('{"password":"synthetic-password"}');
      try {
        return await sealRecipient(input.recipientPublicKey, item, input.binding);
      } finally {
        item.zeroize();
      }
    },
  } as unknown as UnlockController;
  const source = new OwnerDeliverySession(CONNECTION, vault, () => now);
  const offer = {
    version: 1 as const,
    receiver_epoch: crypto.randomUUID(),
    recipient_public_key: recipient.publicKey,
  };
  source.enroll(offer, OwnerDeliverySession.receiverFingerprint(offer));
  const binding: ExtensionFillBinding = {
    version: 1,
    purpose: "extension_fill",
    connection: CONNECTION,
    source_generation: source.generation,
    receiver_epoch: offer.receiver_epoch,
    operation_id: crypto.randomUUID(),
    request_id: REQUEST,
    target: { tab_id: 7, frame_id: 0, document_id: "document-1", origin: "https://example.com" },
    fields: 2,
    issued_at_ms: NOW,
    expires_at_ms: NOW + 5_000,
  };
  return {
    source,
    recipient,
    offer,
    binding,
    effects: () => effects,
    lock: () => {
      phase = "locked";
    },
    advance: (milliseconds: number) => {
      now += milliseconds;
    },
    before: (callback: () => void) => {
      beforeSeal = callback;
    },
  };
}

test("the owner can approve a fourth request only after the previous slots expire", async () => {
  // Given: three locally approved items that are never released.
  const f = await fixture();
  for (let index = 0; index < 3; index += 1)
    f.source.approve(`r.${String(index).padStart(22, "a")}`, {
      website: "https://example.com",
      itemId: "source-only-id",
      fields: 2,
      expiresAt: NOW + 100,
    });

  const next = {
    website: "https://example.com",
    itemId: "source-only-id",
    fields: 2,
    expiresAt: NOW + 1_000,
  };

  // When: another approval arrives just before those deadlines.
  f.advance(99);

  // Then: the active choices are protected from being silently evicted.
  expect(() => f.source.approve(REQUEST, next)).toThrow("RELEASE_REFUSED");

  // And: the owner can approve new work as soon as the earlier decisions expire.
  f.advance(1);
  expect(() => f.source.approve(REQUEST, next)).not.toThrow();
  expect(f.effects()).toBe(0);
  f.source.revoke();
});

test("an expired approval cannot release a password even if browser delivery is still live", async () => {
  // Given: the owner's consent expires before the five-second delivery window.
  const f = await fixture();
  f.source.approve(REQUEST, {
    website: "https://example.com",
    itemId: "source-only-id",
    fields: 2,
    expiresAt: NOW + 100,
  });

  // When: the receiver requests the password exactly at the consent deadline.
  f.advance(100);
  const release = f.source.release(f.binding);

  // Then: the vault never handles the item and the receiver gets no delivery.
  await expect(release).rejects.toThrow("RELEASE_REFUSED");
  expect(f.effects()).toBe(0);
  f.source.revoke();
});

test("only an explicitly approved selected item is sealed for the independently confirmed receiver", async () => {
  // Given: an enrolled receiver and a locally unlocked source, with no item decision yet.
  const f = await fixture();
  await expect(f.source.release(f.binding)).rejects.toThrow("RELEASE_REFUSED");
  f.source.approve(REQUEST, {
    website: "https://example.com",
    itemId: "source-only-id",
    fields: 2,
    expiresAt: NOW + 60_000,
  });

  // When: the approved bound operation reaches the source.
  const delivery = await f.source.release(f.binding);
  const opened = await new DeliveryInbox(f.recipient, f.source.publicSigningKey, () => NOW).open(
    delivery,
    f.binding,
  );

  // Then: the paired receiver decrypts it, while no raw item reference leaves the source.
  expect(opened.expose((bytes) => new TextDecoder().decode(bytes))).toBe(
    '{"password":"synthetic-password"}',
  );
  expect(JSON.stringify(delivery)).not.toMatch(/source-only-id|synthetic-password/);
  opened.zeroize();
  f.source.revoke();
});

test("a hosted approval cannot be moved to another operation", async () => {
  // Given: the owner's selected item was approved for one operation only.
  const f = await fixture();
  f.source.approve(REQUEST, {
    website: "https://example.com",
    itemId: "source-only-id",
    fields: 2,
    expiresAt: NOW + 60_000,
    operationId: f.binding.operation_id,
  });
  // When: another operation attempts to consume that choice.
  await expect(
    f.source.release({ ...f.binding, operation_id: crypto.randomUUID() }),
  ).rejects.toThrow("RELEASE_REFUSED");
  // Then: no vault release has run.
  expect(f.effects()).toBe(0);
  f.source.revoke();
});

test("approval is scoped to its exact connection, destination and field roles", async () => {
  // Given: one owner approval for one password field at one website.
  for (const change of [
    { connection: "c.zyxwvutsrqponmlkjihgfe" },
    { fields: 7 },
    { source_generation: crypto.randomUUID() },
    { receiver_epoch: crypto.randomUUID() },
    {
      target: {
        tab_id: 7,
        frame_id: 0,
        document_id: "document-1",
        origin: "https://other.example",
      },
    },
  ]) {
    const f = await fixture();
    f.source.approve(REQUEST, {
      website: "https://example.com",
      itemId: "source-only-id",
      fields: 2,
      expiresAt: NOW + 60_000,
    });

    // When: a relay changes an authorization boundary before the source releases anything.
    await expect(f.source.release({ ...f.binding, ...change })).rejects.toThrow("RELEASE_REFUSED");

    // Then: no vault operation runs and no new receiver is implicitly trusted.
    expect(f.effects()).toBe(0);
    expect(() => f.source.enroll(f.offer, "0".repeat(64))).toThrow("RELEASE_REFUSED");
    f.source.revoke();
  }
});

test("concurrent requests and lost responses cannot reuse an approval", async () => {
  // Given: one owner-approved operation.
  const f = await fixture();
  f.source.approve(REQUEST, {
    website: "https://example.com",
    itemId: "source-only-id",
    fields: 2,
    expiresAt: NOW + 60_000,
  });

  // When: duplicate delivery requests race.
  const outcomes = await Promise.allSettled([
    f.source.release(f.binding),
    f.source.release(f.binding),
  ]);

  // Then: one release is possible, and another operation id cannot replay the approval.
  expect(outcomes.filter((outcome) => outcome.status === "fulfilled")).toHaveLength(1);
  expect(f.effects()).toBe(1);
  await expect(
    f.source.release({ ...f.binding, operation_id: crypto.randomUUID() }),
  ).rejects.toThrow("RELEASE_REFUSED");
  expect(f.effects()).toBe(1);
  f.source.revoke();
});

test.each(["vault lock", "source revocation"])(
  "a %s during encryption prevents delivery",
  async (event) => {
    // Given: an unlocked owner has approved delivery to a paired receiver.
    const locked = await fixture();
    locked.source.approve(REQUEST, {
      website: "https://example.com",
      itemId: "source-only-id",
      fields: 2,
      expiresAt: NOW + 60_000,
    });

    // When: the vault locks or the owner revokes the source before encryption finishes.
    locked.before(event === "vault lock" ? locked.lock : () => locked.source.revoke());
    const delivery = locked.source.release(locked.binding);

    // Then: encryption started but the receiver gets no delivery, even on a retry.
    await expect(delivery).rejects.toThrow("RELEASE_REFUSED");
    await expect(locked.source.release(locked.binding)).rejects.toThrow("RELEASE_REFUSED");
    expect(locked.effects()).toBe(1);
    locked.source.revoke();
  },
);

test("cancelled consent releases its slot while permanently refusing the same request", async () => {
  // Given: one locally approved selected item.
  const f = await fixture();
  const item = {
    website: "https://example.com",
    itemId: "source-only-id",
    fields: 2,
    expiresAt: NOW + 1000,
  };
  f.source.approve(REQUEST, item);
  // When: the owner denies or the transport finishes that unused approval.
  f.source.cancel(REQUEST);
  // Then: the old request cannot regain consent or cause vault encryption.
  expect(() => f.source.approve(REQUEST, item)).toThrow("RELEASE_REFUSED");
  await expect(f.source.release(f.binding)).rejects.toThrow("RELEASE_REFUSED");
  expect(f.effects()).toBe(0);
  f.source.revoke();
});

test("approval for Apple covers only the username sent to the direct sign-in destination", async () => {
  // Given: the owner approves one field on Apple Account.
  for (const [fields, frame_id, origin, allowed] of [
    [1, 3, "https://idmsa.apple.com", true],
    [1, 0, "https://idmsa.apple.com", false],
    [1, 3, "https://other.apple.com", false],
    [2, 3, "https://idmsa.apple.com", false],
  ] as const) {
    const f = await fixture();
    f.source.approve(REQUEST, {
      website: "https://account.apple.com",
      itemId: "synthetic",
      fields,
      expiresAt: NOW + 1000,
    });

    // When: the receiver asks to seal the chosen item to a particular document.
    const released = f.source.release({
      ...f.binding,
      fields,
      target: { ...f.binding.target, frame_id, origin },
    });

    // Then: a changed host, top-level redirect or password cannot trigger sealing.
    if (allowed) await released;
    else await expect(released).rejects.toThrow("RELEASE_REFUSED");
    expect(f.effects()).toBe(allowed ? 1 : 0);
    f.source.revoke();
  }
});
