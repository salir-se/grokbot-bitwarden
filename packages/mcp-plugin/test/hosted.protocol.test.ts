import { expect, test } from "bun:test";

import type { PairingSessionPort } from "../src/pairing-room.ts";
import { handleMcpPostRequest } from "../src/protocol.ts";

const port: PairingSessionPort = {
  async confirm() {
    return { bound: true };
  },
  async status() {
    return { state: "active" };
  },
  async requestLogin() {
    return { ok: false, error: "not_found" };
  },
  async requestResult() {
    return { ok: false, error: "not_found" };
  },
  hosted: {
    async pair() {
      return {
        state: "waiting_browser",
        invitation: "e.abcdefghijklmnopqrstuv.abcdefghijklmnopqrstuv",
        expires_at_ms: 120_000,
      };
    },
    async fields() {
      return { state: "unavailable" };
    },
    async fill(command) {
      return {
        operation_id: command.idempotency_key,
        request_id: "",
        state: "needs_fields",
        fields_filled: [],
      };
    },
  },
};
async function call(method: string, params: unknown, pairingSession?: PairingSessionPort) {
  const response = await handleMcpPostRequest(
    new Request("https://gbb.salir.one/mcp", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    }),
    undefined,
    pairingSession ? { pairingSession } : {},
  );
  return response.json() as Promise<any>;
}
test("the staging request capability advertises hosted tools without faking native host authority", async () => {
  // Given: a deployed session adapter with the explicit trusted-browser capability.
  // When: Grok lists tools and asks for a receiver invitation through the actual MCP protocol.
  const listed = await call("tools/list", {}, port);
  const paired = await call(
    "tools/call",
    { name: "bitwarden_browser_pair", arguments: { connection: "c.abcdefghijklmnopqrstuv" } },
    port,
  );
  // Then: public hosted metadata is available and the protected native fill tool remains absent.
  expect(listed.result.tools.some((tool: any) => tool.name === "bitwarden_browser_fill")).toBe(
    true,
  );
  expect(listed.result.tools.some((tool: any) => tool.name === "bitwarden_fill_request")).toBe(
    false,
  );
  expect(paired.result.structuredContent).toEqual({
    state: "waiting_browser",
    invitation: "e.abcdefghijklmnopqrstuv.abcdefghijklmnopqrstuv",
    expires_at_ms: 120_000,
  });
});
test("a deployment without hosted support neither advertises nor activates it", async () => {
  // Given: the default production companion without the staging hosted port.
  // When: a caller lists tools and guesses a hosted operation name.
  const listed = await call("tools/list", {});
  const result = await call("tools/call", {
    name: "bitwarden_browser_pair",
    arguments: { connection: "c.abcdefghijklmnopqrstuv" },
  });
  // Then: no hosted tool appears and the guessed operation returns a fixed unavailable error.
  expect(listed.result.tools.some((tool: any) => tool.name.startsWith("bitwarden_browser_"))).toBe(
    false,
  );
  expect(result.result.structuredContent.error.code).toBe("HOSTED_UNAVAILABLE");
});

test("the staging pairing guide explains the available receiver path without claiming native autofill", async () => {
  // Given: the hosted transport is enabled on this deployment.
  // When: Grok requests the connection guide.
  const result = await call("tools/call", { name: "bitwarden_pairing_guide", arguments: {} }, port);
  // Then: the guide directs the agent to actual available hosted tools and preserves native limitations.
  expect(result.result.structuredContent.hostedFillAvailable).toBe(true);
  expect(result.result.structuredContent.nativeAutofillAvailable).toBe(false);
  expect(result.result.structuredContent.instructionsForGrokBot).toContain(
    "bitwarden_browser_pair",
  );
});
