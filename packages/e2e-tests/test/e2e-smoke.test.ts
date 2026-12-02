import { describe, expect, test } from "bun:test";

import { createGrantId, isValidPrefixedId, redactLeakedTokens } from "../../common/src/index.ts";

const VAULTWARDEN_URL = process.env.E2E_VAULTWARDEN_URL;

describe("E2E environment smoke checks", () => {
  test("grant handle & redaction invariants hold in E2E harness", () => {
    const grantId = createGrantId();
    expect(isValidPrefixedId("grant", grantId)).toBe(true);

    const leakedPsk = `${"1".repeat(64)}_${"a".repeat(64)}`;
    const scrubbed = redactLeakedTokens(`leak ${leakedPsk}`);
    expect(scrubbed.matched).toBe(true);
    expect(scrubbed.redacted).not.toContain(leakedPsk);
  });

  test.skipIf(!VAULTWARDEN_URL)(
    "self-hosted Vaultwarden E2E server responds healthy on /alive",
    async () => {
      const res = await fetch(`${VAULTWARDEN_URL}/alive`);
      expect(res.status).toBe(200);
    },
  );
});
