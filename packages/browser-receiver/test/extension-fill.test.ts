import { expect, test } from "bun:test";

import { createRecipientKey, publicSigningKey } from "../../common/src/bootstrap.ts";
import {
  type ExtensionFillBinding,
  sealExtensionDelivery,
} from "../../common/src/extension-delivery.ts";
import { SecretBytes } from "../../common/src/secret.ts";
import { ExtensionFillReceiver, type ProtectedFillBroker } from "../src/extension-fill.ts";

const NOW = 59_000;
const intent = (fields = 7): ExtensionFillBinding => ({
  version: 1,
  purpose: "extension_fill",
  connection: "c.abcdefghijklmnopqrstuv",
  source_generation: "11111111-1111-4111-8111-111111111111",
  receiver_epoch: "22222222-2222-4222-8222-222222222222",
  operation_id: crypto.randomUUID(),
  request_id: "r.abcdefghijklmnopqrstuv",
  target: { tab_id: 7, frame_id: 0, document_id: "document-1", origin: "https://example.com" },
  fields,
  issued_at_ms: NOW,
  expires_at_ms: NOW + 5_000,
});

async function fixture(payload: string, fields = 7) {
  const source = SecretBytes.fromBytes(new Uint8Array(32).fill(17));
  const recipient = await createRecipientKey();
  const binding = intent(fields);
  const item = SecretBytes.fromUtf8(payload);
  const delivery = await sealExtensionDelivery(source, recipient.publicKey, binding, item);
  item.zeroize();
  const sourcePublicKey = publicSigningKey(source);
  source.zeroize();
  return { recipient, binding, delivery, sourcePublicKey };
}

test("a TOTP counter boundary during an awaited browser check prevents stale-code input", async () => {
  // Given: a code generated just before its thirty-second counter changes.
  const f = await fixture(
    '{"totp":"otpauth://totp/Test?secret=GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ&digits=8"}',
    4,
  );
  let now = NOW;
  let checks = 0;
  let effects = 0;
  const broker: ProtectedFillBroker = {
    async enter(binding) {
      return {
        target: binding.target,
        async recheck() {
          checks += 1;
          if (checks === 2) now = 61_000;
          return true;
        },
        async fill() {
          effects += 1;
          return { effect: "input", fields: 4, cleanup: "document_destroyed" };
        },
        async quarantine() {},
      };
    },
  };
  const receiver = new ExtensionFillReceiver(f.recipient, f.sourcePublicKey, broker, () => now);

  // When: browser validation resumes in the next TOTP counter while the delivery lease is still valid.
  const result = await receiver.fill(f.delivery, f.binding);

  // Then: an obsolete code is never inserted.
  expect(result).toEqual({ state: "refused", fields_filled: [] });
  expect(effects).toBe(0);
});

test("the receiver generates TOTP locally and sends only bounded metadata out of the protected fill", async () => {
  // Given: an approved encrypted login and a private broker with observation exclusion.
  const f = await fixture(
    '{"username":"sample-login","password":"sample-password","totp":"otpauth://totp/Test?secret=GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ&digits=8"}',
  );
  let inserted: unknown;
  const broker: ProtectedFillBroker = {
    async enter(binding) {
      return {
        target: binding.target,
        async recheck() {
          return true;
        },
        async fill(values, authorize) {
          if (!authorize()) throw new Error("revoked");
          inserted = values.expose((bytes) => JSON.parse(new TextDecoder().decode(bytes)));
          return { effect: "input", fields: binding.fields, cleanup: "document_destroyed" };
        },
        async quarantine() {},
      };
    },
  };
  const receiver = new ExtensionFillReceiver(f.recipient, f.sourcePublicKey, broker, () => NOW);

  // When: the receiver handles the one signed operation.
  const result = await receiver.fill(f.delivery, f.binding);

  // Then: the broker gets the RFC test-vector TOTP, while the result contains no values.
  expect(inserted).toEqual({
    username: "sample-login",
    password: "sample-password",
    totp: "94287082",
  });
  expect(result).toEqual({ state: "filled", fields_filled: ["username", "password", "totp"] });
  expect(JSON.stringify(result)).not.toMatch(/sample-login|sample-password|94287082|GEZDG/);
});

test("an ordinary browser without the protected broker cannot open or fill a delivery", async () => {
  // Given: a delivery in a browser with no independently provided observation fence.
  const f = await fixture('{"password":"sample-password"}', 2);
  const receiver = new ExtensionFillReceiver(f.recipient, f.sourcePublicKey, null, () => NOW);

  // When: the agent asks for a fill despite the missing capability.
  const result = await receiver.fill(f.delivery, f.binding);

  // Then: installation alone never authorizes exposing the item in the page.
  expect(result).toEqual({ state: "unavailable", fields_filled: [] });
});

test("field widening, unknown payload keys and malformed TOTP never reach an input operation", async () => {
  // Given: a protected browser whose input operation counts effects.
  let effects = 0;
  const broker: ProtectedFillBroker = {
    async enter(binding) {
      return {
        target: binding.target,
        async recheck() {
          return true;
        },
        async fill() {
          effects += 1;
          return { effect: "input", fields: binding.fields, cleanup: "document_destroyed" };
        },
        async quarantine() {},
      };
    },
  };

  // When: a source sends data outside the exact granted roles, or an invalid TOTP seed.
  for (const [payload, fields] of [
    ['{"username":"extra","password":"sample-password"}', 2],
    ['{"password":"sample-password","notes":"must not ship"}', 2],
    ['{"totp":"not a seed"}', 4],
    ['{"totp":"123456"}', 4],
    ['{"totp":"12345678"}', 4],
    ['{"password":""}', 2],
  ] as const) {
    const f = await fixture(payload, fields);
    const receiver = new ExtensionFillReceiver(f.recipient, f.sourcePublicKey, broker, () => NOW);
    expect(await receiver.fill(f.delivery, f.binding)).toEqual({
      state: "refused",
      fields_filled: [],
    });
  }

  // Then: no credential field has been touched.
  expect(effects).toBe(0);
});

test.each(["navigation", "disconnect"])(
  "%s during browser preparation prevents password input",
  async (change) => {
    // Given: the owner approved a password for one exact document.
    const f = await fixture('{"password":"sample-password"}', 2);
    let receiver: ExtensionFillReceiver;
    let effects = 0;
    let quarantined = false;
    const broker: ProtectedFillBroker = {
      async enter(binding) {
        if (change === "disconnect") receiver.revoke();
        return {
          target:
            change === "navigation"
              ? { ...binding.target, document_id: "replacement" }
              : binding.target,
          async recheck() {
            return true;
          },
          async fill() {
            effects += 1;
            return { effect: "input", fields: 2, cleanup: "document_destroyed" };
          },
          async quarantine() {
            quarantined = true;
          },
        };
      },
    };
    receiver = new ExtensionFillReceiver(f.recipient, f.sourcePublicKey, broker, () => NOW);

    // When: the page changes or the source disconnects before browser preparation finishes.
    const result = await receiver.fill(f.delivery, f.binding);

    // Then: no late asynchronous continuation can insert a credential.
    expect(result).toEqual({ state: "refused", fields_filled: [] });
    expect(effects).toBe(0);

    // And: the abandoned browser context remains isolated.
    expect(quarantined).toBe(true);
  },
);

test("TOTP delivery is confined to its original recipient, origin and single consumption", async () => {
  // Given: an owner-signed TOTP seed and one protected destination.
  const f = await fixture('{"totp":"GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ"}', 4);
  let inputs = 0;
  const broker: ProtectedFillBroker = {
    async enter(binding) {
      return {
        target: binding.target,
        async recheck() {
          return true;
        },
        async fill(_values, authorize) {
          if (!authorize()) return { effect: "none", fields: 0, cleanup: "quarantined" };
          inputs += 1;
          return { effect: "input", fields: 4, cleanup: "quarantined" };
        },
        async quarantine() {},
      };
    },
  };
  const otherRecipient = new ExtensionFillReceiver(
    await createRecipientKey(),
    f.sourcePublicKey,
    broker,
    () => NOW,
  );
  const receiver = new ExtensionFillReceiver(f.recipient, f.sourcePublicKey, broker, () => NOW);

  // When: another recipient or a changed website attempts to consume the seed.
  expect((await otherRecipient.fill(f.delivery, f.binding)).state).toBe("refused");
  expect(
    (
      await receiver.fill(f.delivery, {
        ...f.binding,
        target: { ...f.binding.target, origin: "https://different.example" },
      })
    ).state,
  ).toBe("refused");
  expect(inputs).toBe(0);

  // Then: the original bound delivery fills once and cannot be consumed again.
  expect((await receiver.fill(f.delivery, f.binding)).state).toBe("filled");
  expect((await receiver.fill(f.delivery, f.binding)).state).toBe("refused");
  expect(inputs).toBe(1);
});
