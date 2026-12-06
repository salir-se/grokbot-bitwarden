import { expect, test } from "bun:test";

import {
  createRecipientKey,
  metadataBytes,
  publicSigningKey,
  sealRecipient,
} from "../src/bootstrap.ts";
import {
  DeliveryInbox,
  type ExtensionFillBinding,
  sealExtensionDelivery,
} from "../src/extension-delivery.ts";
import { SecretBytes } from "../src/secret.ts";

const NOW = 1_800_000_000_000;
const binding = (): ExtensionFillBinding => ({
  version: 1,
  purpose: "extension_fill",
  connection: "c.abcdefghijklmnopqrstuv",
  source_generation: "11111111-1111-4111-8111-111111111111",
  receiver_epoch: "22222222-2222-4222-8222-222222222222",
  operation_id: crypto.randomUUID(),
  request_id: "r.abcdefghijklmnopqrstuv",
  target: {
    tab_id: 7,
    frame_id: 0,
    document_id: "document-1",
    origin: "https://example.com",
  },
  fields: 7,
  issued_at_ms: NOW,
  expires_at_ms: NOW + 5_000,
});

test("caller mutation after signature verification cannot substitute an unsigned encrypted item", async () => {
  // Given: a signed item and an independently encrypted unsigned substitute for the same recipient.
  const source = SecretBytes.fromBytes(new Uint8Array(32).fill(22));
  const recipient = await createRecipientKey();
  const intent = binding();
  const original = SecretBytes.fromUtf8("approved fixture");
  const substitute = SecretBytes.fromUtf8("unsigned fixture");
  const signed = await sealExtensionDelivery(source, recipient.publicKey, intent, original);
  const unsigned = await sealRecipient(recipient.publicKey, substitute, metadataBytes(intent));
  const inbox = new DeliveryInbox(recipient, publicSigningKey(source), () => NOW);

  // When: the caller changes the envelope while asynchronous recipient decryption is pending.
  const opening = inbox.open(signed, intent);
  signed.body.sealed.enc = unsigned.enc;
  signed.body.sealed.ciphertext = unsigned.ciphertext;
  const opened = await opening;

  // Then: only the originally signed item can be returned.
  expect(opened.expose((bytes) => new TextDecoder().decode(bytes))).toBe("approved fixture");
  opened.zeroize();
  original.zeroize();
  substitute.zeroize();
  source.zeroize();
});

test("only the paired receiver opens a source-signed item for its exact operation", async () => {
  // Given: an owner signing key and two independently generated browser recipients.
  const source = SecretBytes.fromBytes(crypto.getRandomValues(new Uint8Array(32)));
  const receiver = await createRecipientKey();
  const foreign = await createRecipientKey();
  const intent = binding();
  const payload = SecretBytes.fromUtf8(
    '{"username":"sample-login","password":"sample-password","totp":"sample-seed"}',
  );

  // When: the owner seals the selected fields to the enrolled recipient.
  const delivery = await sealExtensionDelivery(source, receiver.publicKey, intent, payload);
  const inbox = new DeliveryInbox(receiver, publicSigningKey(source), () => NOW);
  const opened = await inbox.open(delivery, intent);

  // Then: only that recipient obtains the item, and ordinary serialization stays redacted.
  expect(opened.expose((bytes) => new TextDecoder().decode(bytes))).toBe(
    payload.expose((bytes) => new TextDecoder().decode(bytes)),
  );
  expect(JSON.stringify(delivery)).not.toContain("sample-password");
  expect(JSON.stringify(opened)).toBe('"[REDACTED]"');
  await expect(
    new DeliveryInbox(foreign, publicSigningKey(source), () => NOW).open(delivery, intent),
  ).rejects.toThrow("DELIVERY_REFUSED");
  opened.zeroize();
  payload.zeroize();
  source.zeroize();
});

test("navigation, field widening, source substitution and expiry all refuse delivery", async () => {
  // Given: one short-lived signed delivery for the original document and field roles.
  const source = SecretBytes.fromBytes(new Uint8Array(32).fill(19));
  const receiver = await createRecipientKey();
  const intent = binding();
  const payload = SecretBytes.fromUtf8("fixture");
  const delivery = await sealExtensionDelivery(source, receiver.publicKey, intent, payload);

  // When: any part of the bound destination, authorization or lifetime changes.
  const altered = [
    { ...intent, fields: 1 },
    { ...intent, source_generation: crypto.randomUUID() },
    { ...intent, receiver_epoch: crypto.randomUUID() },
    { ...intent, target: { ...intent.target, origin: "https://other.example" } },
    { ...intent, target: { ...intent.target, document_id: "navigated" } },
    { ...intent, target: { ...intent.target, frame_id: 1 } },
  ];

  // Then: no variant can open the item, including at the exact expiry boundary.
  for (const changed of altered) {
    await expect(
      new DeliveryInbox(receiver, publicSigningKey(source), () => NOW).open(delivery, changed),
    ).rejects.toThrow("DELIVERY_REFUSED");
  }
  await expect(
    new DeliveryInbox(receiver, publicSigningKey(source), () => NOW + 5_000).open(delivery, intent),
  ).rejects.toThrow("DELIVERY_REFUSED");
  await expect(
    new DeliveryInbox(receiver, publicSigningKey(source), () => NOW - 1).open(delivery, intent),
  ).rejects.toThrow("DELIVERY_REFUSED");
  await expect(
    new DeliveryInbox(receiver, publicSigningKey(source), () => NOW).open(
      { ...delivery, signature: "invalid" },
      intent,
    ),
  ).rejects.toThrow("DELIVERY_REFUSED");
  payload.zeroize();
  source.zeroize();
});

test("concurrent replay is consumed once and disconnect fences an in-flight decrypt", async () => {
  // Given: one delivery and a receiver that has not consumed it.
  const source = SecretBytes.fromBytes(new Uint8Array(32).fill(20));
  const receiver = await createRecipientKey();
  const intent = binding();
  const payload = SecretBytes.fromUtf8("fixture");
  const delivery = await sealExtensionDelivery(source, receiver.publicKey, intent, payload);
  const inbox = new DeliveryInbox(receiver, publicSigningKey(source), () => NOW);

  // When: two handlers race to open the same item.
  const outcomes = await Promise.allSettled([
    inbox.open(delivery, intent),
    inbox.open(delivery, intent),
  ]);

  // Then: exactly one succeeds, and a disconnected inbox never yields plaintext.
  expect(outcomes.filter((outcome) => outcome.status === "fulfilled")).toHaveLength(1);
  for (const outcome of outcomes) if (outcome.status === "fulfilled") outcome.value.zeroize();
  const secondIntent = binding();
  const second = await sealExtensionDelivery(source, receiver.publicKey, secondIntent, payload);
  const opening = inbox.open(second, secondIntent);
  inbox.revoke();
  await expect(opening).rejects.toThrow("DELIVERY_REFUSED");
  await expect(inbox.open(second, secondIntent)).rejects.toThrow("DELIVERY_REFUSED");
  payload.zeroize();
  source.zeroize();
});

test("unbounded, malformed and overly long-lived intents fail before encryption", async () => {
  // Given: a source and a prospective receiver with no granted authority yet.
  const source = SecretBytes.fromBytes(new Uint8Array(32).fill(21));
  const receiver = await createRecipientKey();
  const payload = SecretBytes.fromUtf8("fixture");

  // When: an intent widens the lease, supplies an unsafe origin, or adds unknown data.
  const good = binding();
  const invalid = [
    { ...good, expires_at_ms: NOW + 5_001 },
    { ...good, expires_at_ms: NOW },
    { ...good, fields: 0 },
    { ...good, fields: 8 },
    { ...good, fields: NaN },
    { ...good, target: { ...good.target, origin: "http://example.com" } },
    { ...good, unexpected: "ignored data is unsafe" },
  ];

  // Then: every invalid intent receives the same secret-free refusal.
  for (const value of invalid) {
    await expect(
      sealExtensionDelivery(source, receiver.publicKey, value as ExtensionFillBinding, payload),
    ).rejects.toThrow("DELIVERY_REFUSED");
  }
  payload.zeroize();
  source.zeroize();
});
