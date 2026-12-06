import { expect, test } from "bun:test";

import type { PairingSessionPort } from "../src/pairing-room.ts";
import { executePairingToolCall } from "../src/tools.ts";

test("a suspended login after an active snapshot asks for a local owner unlock", async () => {
  // Given: the source is active when checked but loses access before the login request.
  const port: PairingSessionPort = {
    confirm: async () => ({ bound: false }),
    status: async () => ({ state: "active" }),
    requestLogin: async () => ({
      ok: false,
      error: "not_active",
      state: "suspended",
    }),
    requestResult: async () => ({ ok: false, error: "not_found" }),
  };
  const connection = `c.${"a".repeat(22)}`;
  const snapshot = await executePairingToolCall(
    "bitwarden_pairing_status",
    { connection },
    { pairingSession: port },
  );
  expect(snapshot.ok).toBe(true);
  if (!snapshot.ok) throw new Error("Status unavailable");
  expect(snapshot.result.structuredContent).toEqual({ state: "active" });

  // When: Grok Bot requests a login using that earlier snapshot.
  const result = await executePairingToolCall(
    "bitwarden_request_login",
    { connection, website: "https://example.com" },
    { pairingSession: port },
  );
  expect(result.ok).toBe(true);
  if (!result.ok) throw new Error("Request unavailable");

  // Then: the refusal explains how to recover without treating the old snapshot as authority.
  expect(result.result.structuredContent).toMatchObject({
    ok: false,
    error: {
      code: "SESSION_NOT_ACTIVE",
      nextAction: "ask_user",
      isSafeToRetry: false,
    },
  });
  const error = result.result.structuredContent?.error as { message: string };
  expect(error.message).toContain("unlock Bitwarden locally");
  expect(error.message).toContain("snapshot");
});
