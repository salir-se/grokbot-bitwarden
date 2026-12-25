import { expect, test } from "bun:test";

import type { HostedDeliveryPort } from "@salir/gbb-common/browser";

import { executeHostedTool, HOSTED_MCP_TOOLS } from "../src/hosted-tools.ts";

const connection = "c.abcdefghijklmnopqrstuv";
const port: HostedDeliveryPort = {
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
      request_id: "r.abcdefghijklmnopqrstuv",
      state: "pending",
      fields_filled: [],
    };
  },
};
test("hosted tools expose request metadata without claiming native authentication", async () => {
  // Given: the staging connection's bounded hosted request port.
  const operation = crypto.randomUUID();
  // When: an agent requests a paired browser and a password fill.
  const paired = await executeHostedTool("bitwarden_browser_pair", { connection }, port);
  const fill = await executeHostedTool(
    "bitwarden_browser_fill",
    { connection, website: "https://example.com", mode: "password", idempotency_key: operation },
    port,
  );
  // Then: replies contain invitations or fixed state/roles, never credential values.
  expect(paired.structuredContent).toEqual({
    state: "waiting_browser",
    invitation: "e.abcdefghijklmnopqrstuv.abcdefghijklmnopqrstuv",
    expires_at_ms: 120_000,
  });
  expect(fill.structuredContent).toEqual({
    operation_id: operation,
    request_id: "r.abcdefghijklmnopqrstuv",
    state: "pending",
    fields_filled: [],
  });
});
test("an expired enrollment authority gives the agent a clear fresh-code result", async () => {
  // Given: the accepted code's one-use browser enrollment window has ended.
  const expired: HostedDeliveryPort = {
    ...port,
    async pair() {
      return { state: "confirmation_required" };
    },
  };

  // When: Grok asks to attach another receiver.
  const result = await executeHostedTool("bitwarden_browser_pair", { connection }, expired);

  // Then: the reply requests a fresh ceremony without inventing another invitation.
  expect(result.isError).not.toBe(true);
  expect(result.structuredContent).toEqual({ state: "confirmation_required" });
});

test("invalid inputs, missing deployment support and tainted replies fail without reflection", async () => {
  // Given: unsupported activation and a port that tries to return a plaintext value.
  const tainted = {
    ...port,
    async fields() {
      return { state: "ready", password: "private-canary", candidates: [] } as any;
    },
  };
  // When: a caller widens input or an adapter widens output.
  const replies = await Promise.all([
    executeHostedTool("bitwarden_browser_pair", { connection, password: "private-canary" }, port),
    executeHostedTool("bitwarden_browser_pair", { connection }, null),
    executeHostedTool(
      "bitwarden_browser_fields",
      { connection, website: "https://example.com" },
      tainted,
    ),
  ]);
  // Then: the only diagnostics are fixed codes, with no supplied values.
  expect(replies.every((reply) => reply.isError === true)).toBe(true);
  expect(JSON.stringify(replies).includes("private-canary")).toBe(false);
});

test("an agent that meets a bot check is told to hand the browser to the owner", async () => {
  // Given: the paired browser reports a human check instead of a sign-in form.
  const website = "https://example.com";
  const candidate = {
    discovery_id: crypto.randomUUID(),
    top_origin: website,
    expires_at_ms: 30_000,
    frames: [
      {
        frame_handle: crypto.randomUUID(),
        origin_chain: [website],
        human_check: true as const,
        fields: [],
      },
    ],
  };
  const checked: HostedDeliveryPort = {
    ...port,
    async fields() {
      return { state: "ready", candidates: [candidate] };
    },
  };

  // When: the agent asks for the login fields.
  const result = await executeHostedTool(
    "bitwarden_browser_fields",
    { connection, website },
    checked,
  );

  // Then: it receives the marker and no selectable field.
  expect(result.isError).not.toBe(true);
  expect(result.structuredContent).toEqual({ state: "ready", candidates: [candidate] });

  // And: the tool explains the handoff and rules out solving the check for the owner.
  const guidance = HOSTED_MCP_TOOLS.find(
    (tool) => tool.name === "bitwarden_browser_fields",
  )!.description;
  expect(guidance).toContain("human_check");
  expect(guidance).toContain("Ask the owner to complete it");
  expect(guidance).toContain("Never solve, click or reload it");
  expect(guidance).toContain("discover again");
});

test("account tool exposes only bounded choices and fill accepts an immutable opaque account", async () => {
  // Given: a source returning one safe account and a fill port that records only opaque metadata.
  const account = crypto.randomUUID();
  let selected: string | undefined;
  const accounts: HostedDeliveryPort = {
    ...port,
    async accounts() {
      return {
        state: "ready",
        count: 1,
        accounts: [{ account_handle: account, label: "Work", fields_available: ["password"] }],
        expires_at_ms: 180_000,
      };
    },
    async fill(command) {
      selected = command.account_handle;
      return port.fill(command);
    },
  };
  // When: Grok lists account choices and selects one for an operation.
  const result = await executeHostedTool(
    "bitwarden_browser_accounts",
    { connection, website: "https://example.com" },
    accounts,
  );
  expect(result.structuredContent).toEqual({
    state: "ready",
    count: 1,
    accounts: [{ account_handle: account, label: "Work", fields_available: ["password"] }],
    expires_at_ms: 180_000,
  });
  expect(JSON.parse(result.content[0]!.text)).toEqual(result.structuredContent);
  await executeHostedTool(
    "bitwarden_browser_fill",
    {
      connection,
      website: "https://example.com",
      mode: "password",
      idempotency_key: crypto.randomUUID(),
      account_handle: account,
    },
    accounts,
  );
  // Then: only the opaque handle enters fill, and extra fields in account replies fail without reflection.
  expect(selected).toBe(account);
  const tainted: HostedDeliveryPort = {
    ...accounts,
    async accounts() {
      return {
        state: "ready",
        count: 0,
        accounts: [],
        expires_at_ms: 1,
        password: "PRIVATE_CANARY",
      } as any;
    },
  };
  const refused = await executeHostedTool(
    "bitwarden_browser_accounts",
    { connection, website: "https://example.com" },
    tainted,
  );
  expect(refused.isError).toBe(true);
  expect(JSON.stringify(refused)).not.toContain("PRIVATE_CANARY");
});

test("a missing or malformed hub answer tells the agent the same call is safe to repeat", async () => {
  // Given: a hub that answers a fill poll with nothing usable.
  const silent: HostedDeliveryPort = {
    ...port,
    async fill() {
      return null as any;
    },
  };

  // When: the agent polls its fill with an idempotency key, and an adapter is missing entirely.
  const poll = await executeHostedTool(
    "bitwarden_browser_fill",
    {
      connection,
      website: "https://example.com",
      mode: "password",
      idempotency_key: crypto.randomUUID(),
    },
    silent,
  );
  const missing = await executeHostedTool("bitwarden_browser_pair", { connection }, null);

  // Then: the idempotent poll may be repeated, while a deployment without the hub may not.
  expect(poll.structuredContent).toEqual({
    ok: false,
    error: { code: "HOSTED_RESPONSE_REFUSED", isSafeToRetry: true },
  });
  expect(missing.structuredContent).toEqual({
    ok: false,
    error: { code: "HOSTED_UNAVAILABLE", isSafeToRetry: false },
  });
});

test("the browser tool describes one authenticator choice and an owner handoff for passkeys", () => {
  // Given: a client is deciding whether to request input from the receiving browser.
  const tool = HOSTED_MCP_TOOLS.find((t) => t.name === "bitwarden_browser_fields")!;

  // When: it reads the advertised instructions for choosing a control.
  const guidance = tool.description;

  // Then: it must check the delivery method and never treat each digit as an independent credential.
  expect(guidance).toContain("one handle");
  expect(guidance).toContain("authenticator");
  expect(guidance).toContain("Hand passkeys to the owner");
});

test("browser discovery warns the agent about inaccessible controls and passkey markup", () => {
  // Given: a destination with a covered or non-POST login form.
  const tool = HOSTED_MCP_TOOLS.find(({ name }) => name === "bitwarden_browser_fields")!;

  // When: the simulated client reads the available discovery instructions.
  const instructions = tool.description;

  // Then: inaccessible controls and conditional markup confer no authority.
  expect(instructions).toContain("covered");
  expect(instructions).toContain("non-POST");
  expect(instructions).toContain("submitter overrides");
  expect(instructions).toContain("no active request");
});

test("the teaching tool never echoes page data or encourages replay after uncertain delivery", async () => {
  // Given: a malformed response that includes unrelated private data.
  const teaching: HostedDeliveryPort = {
    ...port,
    async teach() {
      return { state: "highlighted", label: "private-canary" } as const;
    },
  };
  const args = { connection, website: "https://example.com", point: { x: 0, y: 0, role: "totp" } };
  // When: the agent proposes one role.
  const result = await executeHostedTool("bitwarden_browser_teach", args, teaching);
  // Then: the agent receives a fixed failure without private data or a replay instruction.
  expect(result.structuredContent).toEqual({
    ok: false,
    error: { code: "HOSTED_RESPONSE_REFUSED", isSafeToRetry: false },
  });
  expect(JSON.stringify(result)).not.toContain("private-canary");
});

test("an agent can request owner review of one unknown username, without asking for a fill", async () => {
  // Given: the owner's decision allows a fresh discovery, with no credential authority.
  const args = {
    connection,
    website: "https://login.example.test",
    point: { x: 12, y: 14, role: "username", review: "owner" } as const,
  };
  let asked = 0;
  const recovery: HostedDeliveryPort = {
    ...port,
    async teach(_, __, point) {
      expect(point).toEqual(args.point);
      asked++;
      return { state: "retry_allowed" };
    },
  };
  // When: the agent offers a username and then tries other roles or arbitrary page data.
  const call = (point: object) =>
    executeHostedTool("bitwarden_browser_teach", { ...args, point }, recovery);
  const result = await call(args.point);

  // Then: only the bounded username suggestion reaches the owner.
  expect(result.structuredContent).toEqual({ state: "retry_allowed" });
  for (const extra of [
    { role: "password" },
    { role: "totp" },
    { review: "automatic" },
    { selector: "input" },
  ])
    expect((await call({ ...args.point, ...extra })).isError).toBe(true);
  expect(asked).toBe(1);
});

test("Grok Bot can request early cleanup only by exact website and receives a bounded status", async () => {
  // Given: the agent has an opaque connection and a request key.
  const args = {
    connection,
    website: "https://shop.example.com",
    idempotency_key: crypto.randomUUID(),
  };
  let calls = 0;
  const adapter = {
    ...port,
    async cleanup() {
      calls++;
      return { state: "pending" as const };
    },
  };
  // When: an exact request is followed by attempts to widen it.
  const call = (value: Record<string, unknown>) =>
    executeHostedTool("bitwarden_browser_cleanup", value, adapter);
  expect((await call(args)).structuredContent).toEqual({ state: "pending" });
  for (const bad of [
    { all: true },
    { website: args.website + "/path" },
    { idempotency_key: "invalid" },
  ])
    expect((await call({ ...args, ...bad })).isError).toBe(true);
  // Then: only the scoped request reached the browser control service.
  expect(calls).toBe(1);
});

test("organization sign-in guidance keeps company prompts out of account and field selection", () => {
  // Given: the agent reaches a shared provider portal.
  for (const name of ["bitwarden_browser_accounts", "bitwarden_browser_fields"]) {
    // When: it reads the tool instructions.
    const text = HOSTED_MCP_TOOLS.find((t) => t.name === name)!.description;
    // Then: it must use the organization's own site, without guessing a tenant or entering a username.
    expect(text).toContain("Okta and OneLogin");
    expect(text).toContain("exact host and port");
    expect(text).toContain("Never guess");
  }
});

test("an agent can request a short bounded fill wait without authorizing another delivery", async () => {
  // Given: the same fill is being checked
  const args = {
    connection,
    website: "https://example.com",
    mode: "password",
    idempotency_key: crypto.randomUUID(),
  };
  const waits: unknown[] = [];
  const hosted: HostedDeliveryPort = {
    ...port,
    async fill(command) {
      waits.push(command.wait_ms);
      return port.fill(command);
    },
  };
  // When: Grok Bot requests immediate or bounded responses
  await executeHostedTool("bitwarden_browser_fill", args, hosted);
  for (const wait_ms of [0, 3000, -1, 3001, 1.5, "1000", null]) {
    await executeHostedTool("bitwarden_browser_fill", { ...args, wait_ms }, hosted);
  }
  // Then: only integer waits up to three seconds reach the room
  expect(waits).toEqual([3000, 0, 3000]);
});

test("event tools accept only scoped reads and scrub malformed or unrelated results", async () => {
  // Given: the staging monitor and a helper restricted to one operation
  const operation_id = crypto.randomUUID();
  const monitor = "bitwarden_pending_events",
    helper = "bitwarden_wait_for_event";
  const calls: unknown[] = [];
  let response: Record<string, unknown> = {
    state: "ok",
    events: [{ event: "fill_ready", operation_id }],
  };
  const hosted = {
    ...port,
    async events(...args: unknown[]) {
      calls.push(args);
      return response;
    },
  };
  for (const name of [monitor, helper])
    expect(HOSTED_MCP_TOOLS.find((t) => t.name === name)?.annotations.readOnlyHint).toBe(true);

  // When: a caller tries to enumerate connections, change the request or exceed the wait budget
  for (const args of [{}, { connection, operation_id }, { connection: "invalid" }])
    expect((await executeHostedTool(monitor, args, hosted)).isError).toBe(true);
  for (const extra of [
    { operation_id: "bad" },
    { selection: {} },
    ...[0, -1, 31, 1.2, "1", null].map((timeout_seconds) => ({ timeout_seconds })),
  ])
    expect(
      (await executeHostedTool(helper, { connection, operation_id, ...extra }, hosted)).isError,
    ).toBe(true);

  // Then: only valid operations reach the room with a bounded default wait
  expect(calls).toHaveLength(0);
  expect(
    (await executeHostedTool(helper, { connection, operation_id }, hosted)).structuredContent,
  ).toEqual(response);
  expect(calls).toEqual([[connection, { operation_id, timeout_seconds: 30 }]]);

  // And: unrelated operations and private data never reach the caller
  for (const bad of [
    { event: "fill_ready", operation_id: crypto.randomUUID() },
    { event: "fill_ready", operation_id, website: "private" },
    { event: "private", operation_id },
  ]) {
    response = { state: "ok", events: [bad] };
    expect(
      (await executeHostedTool(helper, { connection, operation_id }, hosted)).structuredContent,
    ).toEqual({ state: "unavailable", events: [] });
  }
});
