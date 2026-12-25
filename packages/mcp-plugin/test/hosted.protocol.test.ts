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

test("hosted guidance requests a fill before asking the owner to reopen a suspended page", async () => {
  // Given: the connector offers hosted browser fill
  const session = port;

  // When: Grok Bot reads the hosted instructions, guide and fill tool
  const initialized = await call("initialize", { protocolVersion: "2025-03-26" }, session);
  const guide = await call(
    "tools/call",
    { name: "bitwarden_pairing_guide", arguments: {} },
    session,
  );
  const listed = await call("tools/list", {}, session);
  const fill = listed.result.tools.find(
    (tool: { name: string }) => tool.name === "bitwarden_browser_fill",
  );

  // Then: the personal bot can test monitoring before relying on an idle wake-up
  for (const guidance of [
    initialized.result.instructions,
    guide.result.structuredContent.instructionsForGrokBot,
  ]) {
    expect(guidance).toContain("bitwarden_pending_events");
    expect(guidance).toContain("bitwarden_wait_for_event");
    expect(guidance).toContain("at most 60 seconds");
  }

  // And: each entry point skips live account lookup and tells the agent to request the push first
  for (const guidance of [
    initialized.result.instructions,
    guide.result.structuredContent.instructionsForGrokBot,
    fill.description,
  ]) {
    expect(guidance).not.toContain("If suspended, first ask");
    expect(guidance).toContain("skip bitwarden_browser_accounts");
    expect(guidance).toContain("call bitwarden_browser_fill without selection or account_handle");
    expect(guidance).toContain("before asking the owner to return");
    // And: polling cannot promise delivery or start a duplicate request
    expect(guidance).toContain("same idempotency_key");
    expect(guidance).toContain("does not confirm notification delivery");
  }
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
  // And: guessing a read-only observer cannot expose hosted operations in production
  for (const name of ["bitwarden_pending_events", "bitwarden_wait_for_event"]) {
    expect(listed.result.tools.some((tool: any) => tool.name === name)).toBe(false);
    const attempt = await call("tools/call", {
      name,
      arguments: { connection: "c.abcdefghijklmnopqrstuv" },
    });
    expect(attempt.result.structuredContent.error.code).toBe("HOSTED_UNAVAILABLE");
  }
});

test("the staging pairing guide explains the available receiver path without claiming native autofill", async () => {
  // Given: the hosted transport is enabled on this deployment.
  // When: Grok requests the connection guide.
  const result = await call("tools/call", { name: "bitwarden_pairing_guide", arguments: {} }, port);
  // Then: the guide directs the agent to actual available hosted tools and preserves native limitations.
  expect(result.result.structuredContent.instructionsForGrokBot).toContain("Chrome toolbar");
  expect(result.result.structuredContent.instructionsForGrokBot).toContain(
    "Do not start a new check-in",
  );
  expect(result.result.structuredContent.hostedFillAvailable).toBe(true);
  expect(result.result.structuredContent.nativeAutofillAvailable).toBe(false);
  expect(result.result.structuredContent.instructionsForGrokBot).toContain(
    "bitwarden_browser_pair",
  );
});

test("hosted tools reject leaked tokens in arguments before invoking the hosted port", async () => {
  // Given: a hosted deployment whose fill handler records whether it was invoked.
  let invoked = false;
  const sessionCanary = "A".repeat(86) + "==";
  const guardedPort: PairingSessionPort = {
    ...port,
    hosted: {
      ...port.hosted!,
      async fill(command) {
        invoked = true;
        return port.hosted!.fill(command);
      },
    },
  };

  // When: a caller passes a leaked BW_SESSION token inside bitwarden_browser_fill.reason.
  const result = await call(
    "tools/call",
    {
      name: "bitwarden_browser_fill",
      arguments: {
        connection: "c.abcdefghijklmnopqrstuv",
        website: "https://example.com",
        mode: "password",
        idempotency_key: crypto.randomUUID(),
        reason: `BW_SESSION=${sessionCanary}`,
      },
    },
    guardedPort,
  );

  // Then: the request is rejected with JSON-RPC -32602 LEAKED_TOKEN_REJECTED and never reaches the hosted port.
  expect(invoked).toBe(false);
  expect(result.error.code).toBe(-32602);
  expect(result.error.data.code).toBe("LEAKED_TOKEN_REJECTED");
  expect(result.error.data.matchedKinds).toContain("bw_session");
  // And: diagnostics can name the kind of secret without returning its value to the agent.
  expect(JSON.stringify(result)).not.toContain(sessionCanary);
});

test("staging initialize instructions describe single-code enrollment, account listing, and optional fill allowances", async () => {
  // Given: a staging deployment with hosted tools enabled.
  // When: an MCP client sends initialize.
  const initialized = await call("initialize", { protocolVersion: "2025-03-26" }, port);
  const instructions = initialized.result.instructions as string;

  // Then: instructions reflect single-code enrollment, account discovery, and owner-enabled fill allowances.
  expect(instructions).toContain("qrSvgUrl");
  expect(instructions).toContain("Never fetch, open or preview pageUrl");
  expect(instructions).toContain("bitwarden_pairing_confirm");
  expect(instructions).toContain("bitwarden_browser_pair");
  expect(instructions).toContain("same connection");
  // And: a failed toolbar launch must not consume the code window or trigger a replacement check-in.
  expect(instructions).toContain("Before requesting the six-digit code");
  expect(instructions).toContain("Never open popup.html");
  expect(instructions).toContain("suspended");
  expect(instructions).toContain("existing access page");
  expect(instructions).toContain("confirmation_required");
  expect(instructions).toContain("bitwarden_browser_accounts");
  expect(instructions).toContain("without fingerprint comparison");
  expect(instructions).toContain("fill allowance");
  expect(instructions).not.toContain("compare the receiver fingerprint");
});

test("the hosted MCP client can suggest a field role only through a bounded point", async () => {
  // Given: an owner-enabled receiver can highlight a field for review.
  const calls: unknown[] = [];
  const session: PairingSessionPort = {
    ...port,
    hosted: {
      ...port.hosted!,
      async teach(connection, website, point) {
        calls.push({ connection, website, point });
        return { state: "highlighted" };
      },
    },
  };
  const name = "bitwarden_browser_teach";
  const args = {
    connection: "c.abcdefghijklmnopqrstuv",
    website: "https://example.com",
    point: { x: 12, y: 32, role: "username" },
  };
  const propose = (input: unknown) => call("tools/call", { name, arguments: input }, session);

  // When: a client requests a highlight, no credential release is involved.
  const listed = await call("tools/list", {}, session);
  const tool = listed.result.tools.find((t: any) => t.name === name);
  expect(tool?.inputSchema.properties.point.additionalProperties).toBe(false);
  expect(tool.description).toContain("owner");
  expect((await propose(args)).result.structuredContent).toEqual({ state: "highlighted" });

  // Then: selectors, free text, invalid origins and out-of-range points never reach the receiver.
  for (const change of [
    { selector: "input" },
    { website: "https://example.com/private" },
    { point: { ...args.point, x: -1 } },
    { point: { ...args.point, y: 1.5 } },
    { point: { ...args.point, role: "passkey" } },
    { point: { ...args.point, text: "example" } },
    { point: null },
  ])
    expect((await propose({ ...args, ...change })).result.structuredContent.error.code).toBe(
      "INVALID_ARGUMENT",
    );
  expect(calls).toEqual([args]);
  // And: clients without the capability get no authorization from the suggestion.
  expect(
    (await call("tools/call", { name, arguments: args }, port)).result.structuredContent,
  ).toEqual({ state: "unavailable" });
  expect(
    (await call("tools/call", { name, arguments: args })).result.structuredContent.error.code,
  ).toBe("HOSTED_UNAVAILABLE");
});

test("Grok Bot registers a provisioned routine only through the hosted MCP tool", async () => {
  // Given: the deployment knows a private routine and Grok Bot has its reference
  const connection = "c.abcdefghijklmnopqrstuv";
  const routine_id = crypto.randomUUID();
  const calls: unknown[] = [];
  const session: PairingSessionPort = {
    ...port,
    hosted: {
      ...port.hosted!,
      async registerWebhook(c, id) {
        calls.push([c, id]);
        return { state: id ? "registered" : "removed" };
      },
    },
  };
  const name = "bitwarden_register_webhook";
  const register = (args: object) =>
    call("tools/call", { name, arguments: { connection, ...args } }, session);

  // When: Grok Bot lists tools, opts in and later removes the subscription
  const listed = await call("tools/list", {}, session);
  expect(listed.result.tools.some((t: { name: string }) => t.name === name)).toBe(true);
  expect((await register({ routine_id })).result.structuredContent).toEqual({
    state: "registered",
  });
  expect((await register({ routine_id: null })).result.structuredContent).toEqual({
    state: "removed",
  });

  // Then: no caller can substitute a URL, add credentials or remove by omission
  for (const args of [
    { routine_id, url: "https://example.com" },
    { routine_id, key: "private-canary" },
    { routine_id: "https://example.com" },
    {},
  ]) {
    const rejected = await register(args);
    expect(JSON.stringify(rejected)).not.toContain("private-canary");
    expect(rejected.error ?? rejected.result.isError).toBeTruthy();
  }
  expect(calls).toEqual([
    [connection, routine_id],
    [connection, null],
  ]);
  // And: default deployments expose no registration
  expect(
    (await call("tools/list", {})).result.tools.some((t: { name: string }) => t.name === name),
  ).toBe(false);
});
