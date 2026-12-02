import {
  createRecipientKey,
  openRecipient,
  sealRecipient,
  SecretBytes,
} from "@salir/gbb-common/browser";

// Standalone browser qualification fixture, never part of the receiver artifact or controller API.
Object.defineProperty(globalThis, "__gbbReceiverProof", {
  value: Object.freeze({
    dispatch: async (command: unknown) => {
      if (JSON.stringify(command) !== '{"operation":"cryptoProof"}') return { ok: false };
      const receiver = await createRecipientKey();
      const secret = SecretBytes.fromBytes(crypto.getRandomValues(new Uint8Array(32)));
      const binding = new TextEncoder().encode("actual-chromium-hpke-proof");
      try {
        const sealed = await sealRecipient(receiver.publicKey, secret, binding);
        const opened = await openRecipient(receiver, sealed, binding);
        try {
          return {
            ok: true,
            same: opened.expose((bytes) =>
              secret.expose((expected) => bytes.every((b, i) => b === expected[i])),
            ),
            extractable: receiver.privateKey.extractable,
            node: typeof (globalThis as Record<string, unknown>).process,
            bun: typeof (globalThis as Record<string, unknown>).Bun,
          };
        } finally {
          opened.zeroize();
        }
      } finally {
        secret.zeroize();
      }
    },
  }),
});
