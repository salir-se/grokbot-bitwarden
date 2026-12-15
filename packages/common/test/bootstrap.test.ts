import { expect, test } from "bun:test";

import { createRecipientKey, openRecipient, sealRecipient } from "../src/bootstrap.ts";
import { SecretBytes } from "../src/secret.ts";

test("seals fresh randomized pairing material to a receiver-owned nonexportable key", async () => {
  // Given: an independently enrolled receiver key and a different receiver with no authority.
  const receiver = await createRecipientKey();
  const foreign = await createRecipientKey();
  const material = SecretBytes.fromBytes(crypto.getRandomValues(new Uint8Array(32)));
  const binding = new TextEncoder().encode("local-sealed-v1:owner:connection:epoch:generation1");
  try {
    // When: the authority seals pairing material to that receiver and exact binding.
    const sealed = await sealRecipient(receiver.publicKey, material, binding);
    const opened = await openRecipient(receiver, sealed, binding);
    try {
      // Then: only the enrolled key/context opens it and private key export remains prohibited.
      expect(
        opened.expose((bytes) =>
          material.expose(
            (expected) =>
              bytes.length === expected.length && bytes.every((b, i) => b === expected[i]),
          ),
        ),
      ).toBe(true);
      expect(receiver.privateKey.extractable).toBe(false);
      await expect(crypto.subtle.exportKey("jwk", receiver.privateKey)).rejects.toThrow();
      await expect(openRecipient(foreign, sealed, binding)).rejects.toThrow("BOOTSTRAP_INVALID");
      await expect(
        openRecipient(receiver, sealed, new TextEncoder().encode("other-owner")),
      ).rejects.toThrow("BOOTSTRAP_INVALID");
      expect(JSON.stringify(sealed)).not.toContain(
        material.expose((bytes) => btoa(String.fromCharCode(...bytes))),
      );
    } finally {
      opened.zeroize();
    }
  } finally {
    material.zeroize();
  }
});
