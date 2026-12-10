import { expect, test } from "bun:test";

import { createCliDeriver } from "../src/derive.ts";

test("the owned KDF worker derives a valid key and can cancel a pending unlock", async () => {
  // Given: a real isolated worker and a disposable password byte buffer.
  const derivation = createCliDeriver();
  const password = crypto.getRandomValues(new Uint8Array(24));
  const config = { kdf: 0 as const, iterations: 600_000, memoryMiB: null, parallelism: null };
  try {
    // When: a supported derivation completes and another one is immediately cancelled.
    const key = await derivation.derive(password, "test@example.invalid", config);
    const pending = derivation.derive(password, "test@example.invalid", config);
    derivation.close();
    // Then: the key stays within the private caller and cancelled work cannot return a key.
    expect(key.length).toBe(32);
    key.fill(0);
    await expect(pending).rejects.toThrow("CLI_DERIVATION_CANCELLED");
    await expect(derivation.derive(password, "test@example.invalid", config)).rejects.toThrow(
      "CLI_DERIVATION_CANCELLED",
    );
  } finally {
    password.fill(0);
    derivation.close();
  }
});
