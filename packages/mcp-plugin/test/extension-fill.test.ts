import { expect, test } from "bun:test";

import extensionFillSchema from "../../../schemas/extension-fill-request.schema.json";
import { type AuthContext } from "../src/auth.ts";
import { EXTENSION_FILL_SCOPE, EXTENSION_FILL_TOOL } from "../src/extension-fill.ts";
import type { McpPluginEnv } from "../src/metadata-port.ts";
import { handleMcpPostRequest } from "../src/protocol.ts";

const args = () => ({
  connection: "c.abcdefghijklmnopqrstuv",
  request: "r.abcdefghijklmnopqrstuv",
  website: "https://example.com",
  mode: "login",
  idempotency_key: crypto.randomUUID(),
});
const auth = (): AuthContext => ({
  authenticated: true,
  userId: "owner-1",
  scopes: new Set([EXTENSION_FILL_SCOPE]),
  issuedAt: 1,
  expiresAt: 2_000_000_000,
  trustedContext: { conversationId: "conversation-1", agentId: "agent-1", browserId: "browser-1" },
});

async function call(
  method: string,
  params: unknown,
  context: AuthContext | null,
  env?: McpPluginEnv,
) {
  const response = await handleMcpPostRequest(
    new Request("https://mcp.example.com/mcp", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    }),
    env,
    { overrideAuthContext: context, nowSeconds: () => 1_800_000_000 },
  );
  return response.json() as Promise<any>;
}

test("the separate fill capability is discoverable only with scoped authentication and a trusted provider", async () => {
  // Given: the default public companion and a separately provided native fill integration.
  const env = {
    extensionFillPort: {
      async request() {
        return { state: "filled", fields_filled: ["username", "password"] };
      },
    },
  };

  // When: public, authenticated but unsupported, and qualified callers list tools.
  const publicTools = await call("tools/list", {}, null, env);
  const defaultTools = await call("tools/list", {}, auth());
  const qualified = await call("tools/list", {}, auth(), env);

  // Then: the metadata companion does not advertise an unavailable credential capability.
  expect(publicTools.result.tools.some((tool: any) => tool.name === "bitwarden_fill_request")).toBe(
    false,
  );
  expect(
    defaultTools.result.tools.some((tool: any) => tool.name === "bitwarden_fill_request"),
  ).toBe(false);
  expect(qualified.result.tools.some((tool: any) => tool.name === "bitwarden_fill_request")).toBe(
    true,
  );
  expect<object>(EXTENSION_FILL_TOOL.inputSchema).toEqual(extensionFillSchema.$defs.input);
});

test("fill requests use the authenticated browser context and return no provider extras", async () => {
  // Given: a qualified host integration that records the command it receives.
  const commands: unknown[] = [];
  const env = {
    extensionFillPort: {
      async request(command: unknown) {
        commands.push(command);
        return { state: "filled", fields_filled: ["username", "password"] };
      },
    },
  };
  const input = args();

  // When: the model requests a fill with opaque approval and operation references.
  const reply = await call(
    "tools/call",
    { name: "bitwarden_fill_request", arguments: input },
    auth(),
    env,
  );

  // Then: context comes from authentication, and only the bounded field outcome returns.
  expect(reply.result.structuredContent).toEqual({
    state: "filled",
    fields_filled: ["username", "password"],
  });
  expect(commands).toEqual([
    {
      userId: "owner-1",
      trustedContext: auth().trustedContext,
      connection: input.connection,
      request: input.request,
      website: input.website,
      mode: input.mode,
      idempotencyKey: input.idempotency_key,
      authorizationExpiresAt: 2_000_000_000,
    },
  ]);
  const contaminated = {
    extensionFillPort: {
      async request() {
        return { state: "filled", fields_filled: ["password"], password: "synthetic-canary" };
      },
    },
  };
  const rejected = await call(
    "tools/call",
    { name: "bitwarden_fill_request", arguments: args() },
    auth(),
    contaminated,
  );
  expect(rejected.result.structuredContent.error.code).toBe("FILL_RESPONSE_REFUSED");
  expect(JSON.stringify(rejected)).not.toContain("synthetic-canary");
  const coercible = {
    extensionFillPort: {
      async request() {
        return {
          state: { toString: () => "unavailable", password: "synthetic-canary" },
          fields_filled: [],
        };
      },
    },
  };
  const objectState = await call(
    "tools/call",
    { name: "bitwarden_fill_request", arguments: args() },
    auth(),
    coercible,
  );
  expect(objectState.result.structuredContent.error.code).toBe("FILL_RESPONSE_REFUSED");
  expect(JSON.stringify(objectState)).not.toContain("synthetic-canary");
});

test("a partial or overbroad receipt cannot tell the agent a login was filled", async () => {
  // Given: the owner authorized username and password input for a login.
  const requested = { name: "bitwarden_fill_request", arguments: args() };

  // When: the provider claims success for too few, different or extra fields.
  for (const fields of [["password"], ["username", "totp"], ["username", "password", "totp"]]) {
    const reply = await call("tools/call", requested, auth(), {
      extensionFillPort: {
        async request() {
          return { state: "filled", fields_filled: fields };
        },
      },
    });

    // Then: the agent receives no success claim or permission to replay the input.
    expect(reply.result.isError).toBe(true);
    expect(reply.result.structuredContent).toEqual({
      ok: false,
      error: { code: "FILL_RESPONSE_REFUSED", isSafeToRetry: false },
    });
  }
});

test("untrusted context, missing scope and value-carrying arguments cannot dispatch input", async () => {
  // Given: an input provider which counts all possible effects.
  let calls = 0;
  const env = {
    extensionFillPort: {
      async request() {
        calls += 1;
        return {};
      },
    },
  };

  // When: callers omit authorization or attempt to supply identity or credential values.
  for (const [context, input] of [
    [null, args()],
    [{ ...auth(), scopes: new Set() }, args()],
    [{ ...auth(), trustedContext: undefined }, args()],
    [auth(), { ...args(), password: "synthetic-canary" }],
    [auth(), { ...args(), browserId: "foreign-browser" }],
    [auth(), { ...args(), mode: ["password"] }],
    [auth(), { ...args(), website: "https://example.com/path" }],
  ] as const) {
    const reply = await call(
      "tools/call",
      { name: "bitwarden_fill_request", arguments: input },
      context as AuthContext | null,
      env,
    );
    expect(reply.result.isError).toBe(true);
    expect(JSON.stringify(reply)).not.toContain("synthetic-canary");
  }

  // Then: no provider operation ran.
  expect(calls).toBe(0);
});
