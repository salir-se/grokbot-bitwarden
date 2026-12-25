import { expect, test } from "bun:test";

import {
  createRecipientKey,
  type ExtensionFillBinding,
  publicSigningKey,
  sealExtensionDelivery,
  SecretBytes,
} from "@salir/gbb-common/browser";

import { TrustedExtensionFillReceiver } from "../src/trusted-extension-fill.ts";

async function fixture(payload = '{"totp":"GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ"}') {
  const source = SecretBytes.fromBytes(crypto.getRandomValues(new Uint8Array(32)));
  const recipient = await createRecipientKey();
  const binding: ExtensionFillBinding = {
    version: 1,
    purpose: "extension_fill",
    connection: "c.abcdefghijklmnopqrstuv",
    source_generation: crypto.randomUUID(),
    receiver_epoch: crypto.randomUUID(),
    operation_id: crypto.randomUUID(),
    request_id: "r.abcdefghijklmnopqrstuv",
    target: { tab_id: 7, frame_id: 0, document_id: "document", origin: "https://example.com" },
    fields: 4,
    issued_at_ms: 59_000,
    expires_at_ms: 64_000,
  };
  const item = SecretBytes.fromUtf8(payload);
  try {
    return {
      recipient,
      binding,
      key: publicSigningKey(source),
      delivery: await sealExtensionDelivery(source, recipient.publicKey, binding, item),
    };
  } finally {
    item.zeroize();
    source.zeroize();
  }
}

test("the trusted browser receiver computes TOTP locally and consumes a signed operation once", async () => {
  // Given: an enrolled ordinary browser and a one-time field selection, without an isolation claim.
  const f = await fixture();
  let effects = 0;
  let correct = false;
  const receiver = new TrustedExtensionFillReceiver(
    f.recipient,
    f.key,
    f.binding,
    {
      async current() {
        return true;
      },
      async fill(_binding, values, authorize) {
        if (!authorize()) throw new Error("REFUSED");
        correct = values.expose(
          (bytes) => JSON.parse(new TextDecoder().decode(bytes)).totp === "287082",
        );
        effects++;
        return ["totp"];
      },
    },
    () => 59_000,
  );

  // When: the same ciphertext is delivered twice.
  const first = await receiver.fill(f.delivery, f.binding);
  const replay = await receiver.fill(f.delivery, f.binding);

  // Then: one input occurs and replies contain only fixed metadata.
  expect(correct).toBe(true);
  expect(effects).toBe(1);
  expect(first).toEqual({ state: "filled", fields_filled: ["totp"] });
  expect(replay).toEqual({ state: "refused", fields_filled: [] });
});

test("expired, revoked, changed-document and mismatched-enrollment deliveries do not input", async () => {
  // Given: a live delivery that is invalidated before insertion.
  for (const scenario of [
    "expired",
    "revoked",
    "document",
    "enrollment",
    "bare-code",
    "counter",
  ] as const) {
    const f = await fixture(scenario === "bare-code" ? '{"totp":"123456"}' : undefined);
    let effects = 0;
    let now = scenario === "expired" ? 64_000 : 59_000;
    let checks = 0;
    const receiver = new TrustedExtensionFillReceiver(
      f.recipient,
      f.key,
      {
        ...f.binding,
        ...(scenario === "enrollment" ? { receiver_epoch: crypto.randomUUID() } : {}),
      },
      {
        async current() {
          checks++;
          if (scenario === "counter" && checks === 2) now = 60_000;
          return scenario !== "document";
        },
        async fill() {
          effects++;
          return ["totp"];
        },
      },
      () => now,
    );
    if (scenario === "revoked") receiver.revoke();

    // When: insertion is attempted against the stale authority or invalid payload.
    const result = await receiver.fill(f.delivery, f.binding);

    // Then: neither a credential nor an obsolete code reaches a field.
    expect(result).toEqual({ state: "refused", fields_filled: [] });
    expect(effects).toBe(0);
  }
});

test("a lost insertion acknowledgement is uncertain and cannot be replayed", async () => {
  // Given: an effect whose private browser reply is lost.
  const f = await fixture();
  let effects = 0;
  const receiver = new TrustedExtensionFillReceiver(
    f.recipient,
    f.key,
    f.binding,
    {
      async current() {
        return true;
      },
      async fill() {
        effects++;
        throw new Error("private error must not escape");
      },
    },
    () => 59_000,
  );

  // When: the sender retries after the missing receipt.
  const result = await receiver.fill(f.delivery, f.binding);
  const retry = await receiver.fill(f.delivery, f.binding);

  // Then: uncertainty remains metadata and another input never happens.
  expect(result).toEqual({ state: "input_unknown", fields_filled: [] });
  expect(retry).toEqual({ state: "refused", fields_filled: [] });
  expect(effects).toBe(1);
});

test("the TOTP counter deadline crosses the asynchronous browser IPC boundary", async () => {
  // Given: an original five-second delivery lease that outlives the generated code's current counter.
  const f = await fixture();
  let inputDeadline = 0;
  let effects = 0;
  let now = 59_000;
  const receiver = new TrustedExtensionFillReceiver(
    f.recipient,
    f.key,
    f.binding,
    {
      async current() {
        return true;
      },
      async fill(_binding, _values, _authorize, expiresAt) {
        inputDeadline = expiresAt;
        // When: the content-side message arrives in the next counter.
        now = 60_000;
        if (now < expiresAt) effects++;
        throw new Error("FIELD_REQUEST_REFUSED");
      },
    },
    () => now,
  );
  await receiver.fill(f.delivery, f.binding);

  // Then: the transmitted deadline prevents stale input even though the original lease is still valid.
  expect(inputDeadline).toBe(60_000);
  expect(effects).toBe(0);
});

test("a receipt for a different field cannot confirm a one-time code or permit a retry", async () => {
  // Given: the owner approved a code but the browser reports a password instead.
  const f = await fixture();
  let attempts = 0;
  const receiver = new TrustedExtensionFillReceiver(
    f.recipient,
    f.key,
    f.binding,
    {
      async current() {
        return true;
      },
      async fill() {
        attempts++;
        return ["password"];
      },
    },
    () => 59_000,
  );

  // When: the same request is delivered again after the mismatched receipt.
  const first = await receiver.fill(f.delivery, f.binding);
  const retry = await receiver.fill(f.delivery, f.binding);

  // Then: input remains uncertain and no field is claimed as filled.
  expect(first).toEqual({ state: "input_unknown", fields_filled: [] });

  // And: retrying cannot enter a second code.
  expect(retry).toEqual({ state: "refused", fields_filled: [] });
  expect(attempts).toBe(1);
});

test("a cleanup deadline or withdrawal during target checks blocks the credential effect", async () => {
  // Given: a valid fill whose browser authority ends sooner than its delivery lease.
  for (const reason of ["deadline", "withdrawal"]) {
    const f = await fixture();
    let clock = 59000,
      active = true,
      effects = 0;
    const receiver = new TrustedExtensionFillReceiver(
      f.recipient,
      f.key,
      f.binding,
      {
        async current() {
          return true;
        },
        async fill(_binding, _values, authorize, expiresAt) {
          // When: cleanup is due or ordered between field validation and input.
          if (reason === "deadline") clock = 59_010;
          else active = false;
          if (authorize() || expiresAt > 59010) effects++;
          return ["totp"];
        },
      },
      () => clock,
    );
    await receiver.fill(f.delivery, f.binding, { expiresAt: 59010, current: () => active });
    // Then: the existing signed delivery cannot outlive the website session.
    expect(effects).toBe(0);
  }
});

test("a confirmed pre-input refusal consumes the delivery without claiming uncertain input", async () => {
  // Given: the content script rejects a changed field before any input
  const f = await fixture();
  let attempts = 0;
  const receiver = new TrustedExtensionFillReceiver(
    f.recipient,
    f.key,
    f.binding,
    {
      async current() {
        return true;
      },
      async fill() {
        attempts++;
        return "refused" as const;
      },
    },
    () => 59000,
  );

  // When: the approved delivery arrives twice
  const first = await receiver.fill(f.delivery, f.binding);
  const retry = await receiver.fill(f.delivery, f.binding);

  // Then: both attempts report an empty refusal
  expect(first).toEqual({ state: "refused", fields_filled: [] });
  expect(retry).toEqual(first);
  // And: no automatic replay reaches Chrome
  expect(attempts).toBe(1);
});
