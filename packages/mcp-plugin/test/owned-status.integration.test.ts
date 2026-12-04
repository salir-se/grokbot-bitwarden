import { describe, expect, test } from "bun:test";

import mcpWorker, {
  type AuthContext,
  type McpIdempotencyNamespace,
  type McpPluginEnv,
  type MetadataPort,
  type TokenVerifier,
} from "../src/index.ts";

const RESOURCE_ORIGIN = "https://mcp.example.com";
const ISSUER = "https://auth.example.com";
const SAMPLE_REQ_ID_1 = "bwr_01ARZ3NDEKTSV4RRFFQ69G5FAV";
const SAMPLE_REQ_ID_2 = "bwr_01ARZ3NDEKTSV4RRFFQ69G5FAW";
const SAMPLE_CONN_ID = "bwc_01ARZ3NDEKTSV4RRFFQ69G5FAV";

function makeVerifier(contexts: Record<string, AuthContext>): TokenVerifier {
  return {
    async verify(token) {
      const ctx = contexts[token];
      if (!ctx) {
        return {
          ok: false,
          status: 401,
          error: "invalid_token",
          message: "Unknown test token",
        };
      }
      return { ok: true, context: ctx };
    },
  };
}

function createFakeIdempotencyDo(): McpIdempotencyNamespace {
  const shards = new Map<string, Map<string, string>>();

  return {
    idFromName(name: string) {
      return name;
    },
    get(id: never) {
      const shardKey = String(id);
      let shard = shards.get(shardKey);
      if (!shard) {
        shard = new Map<string, string>();
        shards.set(shardKey, shard);
      }

      return {
        async fetch(input: Request | string, init?: RequestInit) {
          const method = init?.method ?? (input instanceof Request ? input.method : "GET");
          if (method === "GET") {
            const stored = shard!.get("record");
            if (!stored) {
              return new Response("Not found", { status: 404 });
            }
            return new Response(stored, {
              status: 200,
              headers: { "content-type": "application/json" },
            });
          }

          const body =
            typeof init?.body === "string"
              ? init.body
              : input instanceof Request
                ? await input.text()
                : "";
          shard!.set("record", body);
          return Response.json({ ok: true });
        },
      };
    },
  };
}

async function callMcpTool(
  toolName: string,
  args: Record<string, unknown>,
  env: McpPluginEnv,
  token?: string,
  extraParams: Record<string, unknown> = {},
) {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (token) {
    headers.authorization = `Bearer ${token}`;
  }

  return mcpWorker.fetch(
    new Request(`${RESOURCE_ORIGIN}/mcp`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: {
          name: toolName,
          arguments: args,
          ...extraParams,
        },
      }),
    }),
    env,
  );
}

describe("owned metadata tools, two-tier trust, native refusal & idempotency (GCI-03/05/06/09)", () => {
  test("Tier 1 owned connection status succeeds with OAuth owner only while Tier 2 fails closed without server-verified trustedContext", async () => {
    // Given: an owner with valid OAuth scopes but NO server-verified trustedContext
    const now = Math.floor(Date.now() / 1_000);
    let diagCalls = 0;
    let cancelCalls = 0;

    const env: McpPluginEnv = {
      MCP_OAUTH_ISSUER: ISSUER,
      MCP_RESOURCE_ORIGIN: RESOURCE_ORIGIN,
      tokenVerifier: makeVerifier({
        "oauth-only": {
          authenticated: true,
          userId: "owner-tier1",
          scopes: new Set(["companion:status:read", "companion:wait:cancel"]),
          issuedAt: now - 5,
          expiresAt: now + 300,
        },
      }),
      metadataPort: {
        async getOwnedConnectionStatus(query) {
          expect(query.userId).toBe("owner-tier1");
          return {
            ok: true,
            data: {
              track: "track2_public_mcp_companion",
              guidanceOnly: false,
              nativeAutofillAvailable: false,
              source: "ap_relay_projection",
              sampledAt: "2026-12-03T12:00:00Z",
              expiresAt: "2026-12-03T12:05:00Z",
              freshness: "live",
              state: "paired",
              userClientOnline: true,
              pausedUntil: null,
              capabilities: { nativeFill: false, metadataDiscovery: false },
              safeNextActions: ["Use Track 1 native provider when filling forms."],
            },
          };
        },
        async getMetadataDiagnostics() {
          diagCalls += 1;
          throw new Error("Must not execute without trustedContext");
        },
        async cancelMetadataWait() {
          cancelCalls += 1;
          throw new Error("Must not execute without trustedContext");
        },
      },
    };

    // When: the caller invokes Tier 1 owned connection status
    const statusRes = await callMcpTool(
      "bitwarden_owned_connection_status",
      { connectionId: SAMPLE_CONN_ID },
      env,
      "oauth-only",
    );
    const statusBody = (await statusRes.json()) as {
      result: { structuredContent: Record<string, unknown>; isError?: boolean };
    };

    // Then: Tier 1 returns aggregate metadata only with native capabilities false
    expect(statusRes.status).toBe(200);
    expect(statusBody.result.isError).toBeUndefined();
    expect(statusBody.result.structuredContent).toMatchObject({
      guidanceOnly: false,
      nativeAutofillAvailable: false,
      freshness: "live",
      state: "paired",
      capabilities: { nativeFill: false, metadataDiscovery: false },
    });

    // When: the caller attempts Tier 2 tools even while smuggling forged _meta or clientInfo
    const diagRes = await callMcpTool(
      "bitwarden_metadata_diagnostics",
      { requestId: SAMPLE_REQ_ID_1 },
      env,
      "oauth-only",
      { _meta: { conversationId: "forged", agentId: "forged", browserId: "forged" } },
    );
    const cancelRes = await callMcpTool(
      "bitwarden_cancel_metadata_wait",
      { requestId: SAMPLE_REQ_ID_1 },
      env,
      "oauth-only",
      { _meta: { trustedContext: { conversationId: "x", agentId: "y", browserId: "z" } } },
    );
    const diagBody = (await diagRes.json()) as {
      result: {
        isError: boolean;
        structuredContent: { ok: false; error: { code: string; isSafeToRetry: boolean } };
      };
    };
    const cancelBody = (await cancelRes.json()) as {
      result: {
        isError: boolean;
        structuredContent: { ok: false; error: { code: string; isSafeToRetry: boolean } };
      };
    };

    // Then: both Tier 2 calls fail closed with MISSING_TRUSTED_CONTEXT and zero MetadataPort calls
    expect(diagBody.result.isError).toBe(true);
    expect(diagBody.result.structuredContent.error.code).toBe("MISSING_TRUSTED_CONTEXT");
    expect(diagBody.result.structuredContent.error.isSafeToRetry).toBe(false);
    expect(cancelBody.result.isError).toBe(true);
    expect(cancelBody.result.structuredContent.error.code).toBe("MISSING_TRUSTED_CONTEXT");
    expect(cancelBody.result.structuredContent.error.isSafeToRetry).toBe(false);
    expect(diagCalls).toBe(0);
    expect(cancelCalls).toBe(0);
  });

  test("refuses all native, fill, save, search, pairing, CDP, and shell operations with NATIVE_OPERATION_FORBIDDEN even with valid OAuth + trustedContext (GCI-05)", async () => {
    // Given: a caller with BOTH full OAuth scopes and a server-verified trustedContext
    const now = Math.floor(Date.now() / 1_000);
    let portInvoked = false;
    const env: McpPluginEnv = {
      MCP_OAUTH_ISSUER: ISSUER,
      MCP_RESOURCE_ORIGIN: RESOURCE_ORIGIN,
      tokenVerifier: makeVerifier({
        "full-trusted": {
          authenticated: true,
          userId: "owner-1",
          scopes: new Set(["companion:status:read", "companion:wait:cancel"]),
          issuedAt: now - 5,
          expiresAt: now + 300,
          trustedContext: {
            conversationId: "conv-1",
            agentId: "agent-1",
            browserId: "browser-1",
          },
        },
      }),
      metadataPort: {
        async getOwnedConnectionStatus() {
          portInvoked = true;
          throw new Error("No port calls allowed");
        },
        async getMetadataDiagnostics() {
          portInvoked = true;
          throw new Error("No port calls allowed");
        },
        async cancelMetadataWait() {
          portInvoked = true;
          throw new Error("No port calls allowed");
        },
      },
    };

    const forbiddenTools = [
      "RequestBitwardenLogins",
      "FillCredential",
      "RequestBitwardenSaveLogin",
      "SearchBitwardenItems",
      "RequestBitwardenConnect",
      "SetBitwardenPreference",
      "cdp_evaluate",
      "shell_exec",
      "pairing_submit",
    ];

    // When: the caller invokes each forbidden native operation
    for (const tool of forbiddenTools) {
      const res = await callMcpTool(tool, { site: "https://example.com" }, env, "full-trusted");
      const body = (await res.json()) as {
        result: {
          isError: boolean;
          structuredContent: {
            ok: false;
            error: { code: string; isSafeToRetry: boolean; nextAction: string };
          };
        };
      };

      // Then: every operation is refused with NATIVE_OPERATION_FORBIDDEN and zero side effects
      expect(res.status).toBe(200);
      expect(body.result.isError).toBe(true);
      expect(body.result.structuredContent.ok).toBe(false);
      expect(body.result.structuredContent.error.code).toBe("NATIVE_OPERATION_FORBIDDEN");
      expect(body.result.structuredContent.error.isSafeToRetry).toBe(false);
      expect(body.result.structuredContent.error.nextAction).toBe("use_secure_form");
    }

    expect(portInvoked).toBe(false);
  });

  test("enforces canonical idempotency_key replay and SHA-256 fingerprint conflict detection backed by DO (GCI-09)", async () => {
    // Given: a server-verified Tier 2 context, MetadataPort counter, and Durable Object idempotency store
    const now = Math.floor(Date.now() / 1_000);
    let cancelExecutions = 0;

    const env: McpPluginEnv = {
      MCP_OAUTH_ISSUER: ISSUER,
      MCP_RESOURCE_ORIGIN: RESOURCE_ORIGIN,
      MCP_IDEMPOTENCY_DO: createFakeIdempotencyDo(),
      tokenVerifier: makeVerifier({
        "trusted-owner": {
          authenticated: true,
          userId: "owner-idem",
          scopes: new Set(["companion:status:read", "companion:wait:cancel"]),
          issuedAt: now - 5,
          expiresAt: now + 300,
          trustedContext: {
            conversationId: "conv-idem",
            agentId: "agent-idem",
            browserId: "browser-idem",
          },
        },
      }),
      metadataPort: {
        async getOwnedConnectionStatus() {
          throw new Error("Unused");
        },
        async getMetadataDiagnostics() {
          throw new Error("Unused");
        },
        async cancelMetadataWait(cmd) {
          cancelExecutions += 1;
          return {
            ok: true,
            data: {
              track: "track2_public_mcp_companion",
              guidanceOnly: false,
              nativeAutofillAvailable: false,
              source: "ap_relay_projection",
              requestId: cmd.requestId,
              waitCancelled: true,
              nativeEffectRetracted: false,
              priorSubmissionRetained: true,
              state: "wait_cancelled",
              safeNextActions: ["Wait subscription cancelled; prior submission state preserved."],
            },
          };
        },
      },
    };

    // When: bitwarden_cancel_metadata_wait is called twice with the exact same idempotency_key and arguments
    const firstRes = await callMcpTool(
      "bitwarden_cancel_metadata_wait",
      {
        requestId: SAMPLE_REQ_ID_1,
        reason: "user_cancelled",
        idempotency_key: "idem-cancel-01",
      },
      env,
      "trusted-owner",
    );
    const replayRes = await callMcpTool(
      "bitwarden_cancel_metadata_wait",
      {
        requestId: SAMPLE_REQ_ID_1,
        idempotency_key: "idem-cancel-01",
      },
      env,
      "trusted-owner",
    );

    const firstBody = (await firstRes.json()) as {
      result: { structuredContent: { waitCancelled: boolean; nativeEffectRetracted: boolean } };
    };
    const replayBody = (await replayRes.json()) as {
      result: { structuredContent: { waitCancelled: boolean; nativeEffectRetracted: boolean } };
    };

    // Then: MetadataPort executes once and the replay returns the identical stored outcome
    expect(cancelExecutions).toBe(1);
    expect(firstBody.result.structuredContent.waitCancelled).toBe(true);
    expect(firstBody.result.structuredContent.nativeEffectRetracted).toBe(false);
    expect(replayBody.result.structuredContent).toEqual(firstBody.result.structuredContent);

    // When: the same idempotency_key is reused with a different requestId
    const conflictRes = await callMcpTool(
      "bitwarden_cancel_metadata_wait",
      {
        requestId: SAMPLE_REQ_ID_2,
        idempotency_key: "idem-cancel-01",
      },
      env,
      "trusted-owner",
    );
    const conflictBody = (await conflictRes.json()) as {
      result: {
        isError: boolean;
        structuredContent: { ok: false; error: { code: string; isSafeToRetry: boolean } };
      };
    };

    // Then: IDEMPOTENCY_CONFLICT is returned with isSafeToRetry: false and MetadataPort is not called again
    expect(cancelExecutions).toBe(1);
    expect(conflictBody.result.isError).toBe(true);
    expect(conflictBody.result.structuredContent.error.code).toBe("IDEMPOTENCY_CONFLICT");
    expect(conflictBody.result.structuredContent.error.isSafeToRetry).toBe(false);
  });

  test("sanitizes backend payloads via GCI-06, bridges MCP_COMPANION_METADATA_SERVICE, and fails closed when unconfigured", async () => {
    // Given: an unconfigured metadata backend
    const now = Math.floor(Date.now() / 1_000);
    const baseEnv: McpPluginEnv = {
      MCP_OAUTH_ISSUER: ISSUER,
      MCP_RESOURCE_ORIGIN: RESOURCE_ORIGIN,
      tokenVerifier: makeVerifier({
        "owner-a": {
          authenticated: true,
          userId: "owner-a",
          scopes: new Set(["companion:status:read"]),
          issuedAt: now - 5,
          expiresAt: now + 300,
          trustedContext: {
            conversationId: "conv-a",
            agentId: "agent-a",
            browserId: "browser-a",
          },
        },
        "owner-b": {
          authenticated: true,
          userId: "owner-b",
          scopes: new Set(["companion:status:read"]),
          issuedAt: now - 5,
          expiresAt: now + 300,
          trustedContext: {
            conversationId: "conv-b",
            agentId: "agent-b",
            browserId: "browser-b",
          },
        },
      }),
    };

    // When: owned status is requested without any configured MetadataPort or service binding
    const unconfiguredRes = await callMcpTool(
      "bitwarden_owned_connection_status",
      {},
      baseEnv,
      "owner-a",
    );
    const unconfiguredBody = (await unconfiguredRes.json()) as {
      result: {
        isError: boolean;
        structuredContent: { ok: false; error: { code: string; isSafeToRetry: boolean } };
      };
    };

    // Then: it fails closed with SOURCE_UNAVAILABLE and isSafeToRetry: false
    expect(unconfiguredBody.result.isError).toBe(true);
    expect(unconfiguredBody.result.structuredContent.error.code).toBe("SOURCE_UNAVAILABLE");
    expect(unconfiguredBody.result.structuredContent.error.isSafeToRetry).toBe(false);

    // Given: a service binding that leaks an unexpected field on status and enforces owner isolation + guard states on diagnostics
    const serviceEnv: McpPluginEnv = {
      ...baseEnv,
      MCP_COMPANION_METADATA_SERVICE: {
        async fetch(request) {
          const path = new URL(request.url).pathname;
          const payload = (await request.json()) as { userId: string; requestId?: string };

          if (path === "/owned-connection-status") {
            return Response.json({
              ok: true,
              data: {
                track: "track2_public_mcp_companion",
                guidanceOnly: false,
                nativeAutofillAvailable: false,
                source: "service_binding",
                sampledAt: "2026-12-03T12:00:00Z",
                expiresAt: null,
                freshness: "live",
                state: "paired",
                userClientOnline: true,
                pausedUntil: null,
                capabilities: { nativeFill: false, metadataDiscovery: false },
                safeNextActions: [],
                unexpectedUsername: "alice@example.com",
              },
            });
          }

          if (payload.userId === "owner-b") {
            return Response.json(
              {
                ok: false,
                error: {
                  code: "NOT_FOUND",
                  message: "Request not found for this owner.",
                  isSafeToRetry: false,
                  nextAction: "none",
                },
              },
              { status: 404 },
            );
          }

          if (payload.requestId === SAMPLE_REQ_ID_2) {
            return Response.json(
              {
                ok: false,
                error: {
                  code: "RATE_LIMITED",
                  message: "Too many diagnostic requests.",
                  isSafeToRetry: true,
                  nextAction: "retry_after",
                  retryAfterS: 30,
                },
              },
              { status: 429 },
            );
          }

          return Response.json({
            ok: true,
            data: {
              track: "track2_public_mcp_companion",
              guidanceOnly: false,
              nativeAutofillAvailable: false,
              source: "service_binding",
              sampledAt: "2026-12-03T12:00:00Z",
              expiresAt: "2026-12-03T12:02:00Z",
              freshness: "live",
              requestId: SAMPLE_REQ_ID_1,
              connectionId: SAMPLE_CONN_ID,
              deliveryState: "delivered",
              approvalState: "not_verified",
              submissionState: "submitted_unverified_signin",
              killSwitchActive: false,
              quietHoursActive: false,
              safeNextActions: ["Form submission does not confirm sign-in."],
            },
          });
        },
      },
    };

    // When: status returns an unexpected field, owner B queries owner A's request, and owner A hits rate-limit vs valid diagnostics
    const leakedFieldRes = await callMcpTool(
      "bitwarden_owned_connection_status",
      {},
      serviceEnv,
      "owner-a",
    );
    const foreignOwnerRes = await callMcpTool(
      "bitwarden_metadata_diagnostics",
      { requestId: SAMPLE_REQ_ID_1 },
      serviceEnv,
      "owner-b",
    );
    const rateLimitedRes = await callMcpTool(
      "bitwarden_metadata_diagnostics",
      { requestId: SAMPLE_REQ_ID_2 },
      serviceEnv,
      "owner-a",
    );
    const validDiagRes = await callMcpTool(
      "bitwarden_metadata_diagnostics",
      { requestId: SAMPLE_REQ_ID_1 },
      serviceEnv,
      "owner-a",
    );

    // Then: the unexpected field payload is rejected without leaking the username
    const leakedRaw = await leakedFieldRes.text();
    expect(leakedRaw).not.toContain("alice@example.com");
    expect(JSON.parse(leakedRaw).result.structuredContent.error.code).toBe("SOURCE_UNAVAILABLE");

    // And: foreign owner receives NOT_FOUND with isSafeToRetry: false
    expect((await foreignOwnerRes.json()).result.structuredContent.error).toMatchObject({
      code: "NOT_FOUND",
      isSafeToRetry: false,
    });

    // And: rate limit reports isSafeToRetry: true with retryAfterS
    expect((await rateLimitedRes.json()).result.structuredContent.error).toMatchObject({
      code: "RATE_LIMITED",
      isSafeToRetry: true,
      retryAfterS: 30,
    });

    // And: owner A diagnostics preserve submission != signed-in semantics
    expect((await validDiagRes.json()).result.structuredContent).toMatchObject({
      submissionState: "submitted_unverified_signin",
      approvalState: "not_verified",
      deliveryState: "delivered",
    });
  });
});
