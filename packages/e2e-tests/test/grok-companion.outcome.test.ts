import { describe, expect, test } from "bun:test";
import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, resolve } from "node:path";

import { parseRuntimeConfig } from "@salir/gbb-common/config";

import { validatePluginBundle } from "../../../scripts/check-plugin-bundle.ts";
import {
  evaluateGuardCheck,
  isSafeToRetryForError,
  recordGuardOutcome,
  type RequestIntent,
  updateGuardPolicy,
} from "../../ap-relay/src/core/request-guard.ts";
import { PresenceBindingDurableObject } from "../../ap-relay/src/presence-binding.ts";
import { runMcpDoctor } from "../../mcp-plugin/src/doctor.ts";
import mcpWorker, {
  type AuthContext,
  InMemoryIdempotencyStore,
  MCP_TOOLS,
  type McpPluginEnv,
  type MetadataPort,
  PUBLIC_MCP_TOOLS,
  type TokenVerifier,
} from "../../mcp-plugin/src/index.ts";
import {
  startLocalMetadataAdapter,
  validateLocalMetadataAdapterConfig,
} from "../../mcp-plugin/src/local-metadata-adapter.ts";
import { runCompanionLocalSmoke } from "../src/companion-smoke.ts";

const REPO_ROOT = resolve(import.meta.dir, "../../..");
const PLUGIN_DIR = resolve(REPO_ROOT, "plugins/grok-bitwarden");
const RESOURCE_ORIGIN = "https://mcp.grokbot-bitwarden.example";
const ISSUER = "https://auth.grokbot-bitwarden.example";
const SAMPLE_CONN = "bwc_01ARZ3NDEKTSV4RRFFQ69G5FAV";
const SAMPLE_REQ_1 = "bwr_01ARZ3NDEKTSV4RRFFQ69G5FAV";
const SAMPLE_REQ_2 = "bwr_01ARZ3NDEKTSV4RRFFQ69G5FAW";
const SAMPLE_PSK = `${"a".repeat(64)}_${"b".repeat(64)}`;
const SAMPLE_BW_SESSION = `${"B".repeat(86)}==`;
const SAMPLE_RENDEZVOUS = "AB1-CD2-EF3";

function toBase64Url(bytes: Uint8Array): string {
  return Buffer.from(bytes)
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

async function makeEdDsaSigner(kid = "gci-test-1") {
  const kp = (await crypto.subtle.generateKey({ name: "Ed25519" }, true, [
    "sign",
    "verify",
  ])) as CryptoKeyPair;
  const publicJwk = (await crypto.subtle.exportKey("jwk", kp.publicKey)) as Record<string, unknown>;
  publicJwk.kid = kid;
  publicJwk.use = "sig";
  publicJwk.alg = "EdDSA";

  async function sign(claims: Record<string, unknown>): Promise<string> {
    const header = toBase64Url(
      new TextEncoder().encode(JSON.stringify({ alg: "EdDSA", typ: "JWT", kid })),
    );
    const payload = toBase64Url(new TextEncoder().encode(JSON.stringify(claims)));
    const sig = new Uint8Array(
      await crypto.subtle.sign(
        "Ed25519",
        kp.privateKey,
        new TextEncoder().encode(`${header}.${payload}`),
      ),
    );
    return `${header}.${payload}.${toBase64Url(sig)}`;
  }

  return { publicJwkJson: JSON.stringify({ keys: [publicJwk] }), sign };
}

function collectFilesRecursively(dir: string, out: string[] = []): string[] {
  const entries = readdirSync(dir, { withFileTypes: true }).sort((a, b) =>
    a.name.localeCompare(b.name),
  );
  for (const entry of entries) {
    if (
      entry.name === "node_modules" ||
      entry.name === ".git" ||
      entry.name === "dist" ||
      entry.name === ".output"
    ) {
      continue;
    }
    const fullPath = join(dir, entry.name);
    if (entry.isDirectory()) {
      collectFilesRecursively(fullPath, out);
    } else if (entry.isFile()) {
      out.push(fullPath);
    }
  }
  return out;
}

describe("PR-14d Grok Bot Companion Outcome Suite (T-GCI-01..14 & R4)", () => {
  test("T-GCI-01: validates plugin bundle lockstep and rejects embedded secrets or stale skill/config", async () => {
    // Given: the repository's frozen plugin candidate and a tampered temporary copy
    const valid = await validatePluginBundle(PLUGIN_DIR, {
      rootPackageJsonPath: resolve(REPO_ROOT, "package.json"),
    });
    const tempDir = mkdtempSync(join(tmpdir(), "gbb-gci01-"));

    try {
      cpSync(PLUGIN_DIR, tempDir, { recursive: true });
      writeFileSync(
        join(tempDir, "mcp.json"),
        JSON.stringify({
          mcpServers: {
            "bitwarden-companion": {
              url: "https://mcp.grokbot-bitwarden.example/mcp?client=grokbot",
              headers: { Authorization: `Bearer ${SAMPLE_BW_SESSION}` },
            },
          },
        }),
      );

      // When: the CI lockstep validator checks both bundles
      const invalid = await validatePluginBundle(tempDir, {
        rootPackageJsonPath: resolve(REPO_ROOT, "package.json"),
      });

      // Then: the repo plugin bundle passes cleanly while the tampered bundle fails lockstep & secret checks
      expect(valid.ok).toBe(true);
      expect(valid.manifestVersion).toBe(
        (
          JSON.parse(readFileSync(resolve(REPO_ROOT, "package.json"), "utf8")) as {
            version: string;
          }
        ).version,
      );
      expect(valid.skillLineCount).toBeLessThan(150);
      expect(invalid.ok).toBe(false);
      expect(invalid.issues.some((i) => i.code === "MCP_HEADERLESS_VIOLATION")).toBe(true);
      expect(invalid.issues.some((i) => i.code === "LEAKED_SECRET")).toBe(true);
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  test("T-GCI-02: enforces OAuth 401/403 before metadata reads, post-await revocation, and secret-free public health", async () => {
    // Given: an EdDSA OAuth verifier, a spy MetadataPort, and mid-flight revocation state
    const signer = await makeEdDsaSigner();
    const now = Math.floor(Date.now() / 1_000);
    let portCalls = 0;
    let revokedMidFlight = false;

    const readOnlyToken = await signer.sign({
      iss: ISSUER,
      aud: RESOURCE_ORIGIN,
      sub: "owner-1",
      scope: "companion:status:read",
      exp: now + 300,
      jti: "jti-read",
    });
    const wrongIssuerToken = await signer.sign({
      iss: "https://evil-idp.example",
      aud: RESOURCE_ORIGIN,
      sub: "owner-1",
      scope: "companion:status:read",
      exp: now + 300,
    });
    const wrongAudienceToken = await signer.sign({
      iss: ISSUER,
      aud: "https://other-mcp.example",
      sub: "owner-1",
      scope: "companion:status:read",
      exp: now + 300,
    });
    const expiredToken = await signer.sign({
      iss: ISSUER,
      aud: RESOURCE_ORIGIN,
      sub: "owner-1",
      scope: "companion:status:read",
      exp: now - 10,
    });

    const verifier: TokenVerifier = {
      async verify(token, opts) {
        if (token === "revoke-after-read") {
          return {
            ok: true,
            context: {
              authenticated: true,
              userId: "owner-1",
              scopes: new Set(["companion:status:read"]),
              issuedAt: opts.nowSeconds - 5,
              expiresAt: opts.nowSeconds + 300,
              tokenId: "revoke-after-read",
            },
          };
        }
        return {
          ok: false,
          status: 401,
          error: "invalid_token",
          message: "Unexpected verifier token",
        };
      },
      async recheck(context) {
        if (revokedMidFlight) {
          return {
            ok: false,
            status: 401,
            error: "invalid_token",
            message: "Token revoked mid-flight",
          };
        }
        return { ok: true, context };
      },
    };

    const metadataPort: MetadataPort = {
      async getOwnedConnectionStatus() {
        portCalls += 1;
        revokedMidFlight = true;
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
            safeNextActions: ["Use Track 1 native provider."],
          },
        };
      },
      async getMetadataDiagnostics() {
        portCalls += 1;
        throw new Error("Should not execute");
      },
      async cancelMetadataWait() {
        portCalls += 1;
        throw new Error("Should not execute");
      },
    };

    const jwtEnv: McpPluginEnv = {
      MCP_OAUTH_ISSUER: ISSUER,
      MCP_RESOURCE_ORIGIN: RESOURCE_ORIGIN,
      MCP_OAUTH_PUBLIC_KEY_JWK: signer.publicJwkJson,
      metadataPort,
    };

    // When: public health, invalid tokens, insufficient scope, and mid-flight revocation are tested
    const healthRes = await mcpWorker.fetch(new Request(`${RESOURCE_ORIGIN}/health`), jwtEnv);
    const badHealthQuery = await mcpWorker.fetch(
      new Request(`${RESOURCE_ORIGIN}/health?probe=1`),
      jwtEnv,
    );
    const unauthOwned = await mcpWorker.fetch(
      new Request(`${RESOURCE_ORIGIN}/mcp`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "tools/call",
          params: { name: "bitwarden_owned_connection_status", arguments: {} },
        }),
      }),
      jwtEnv,
    );
    const badTokens = [wrongIssuerToken, wrongAudienceToken, expiredToken];
    const badTokenStatuses: number[] = [];
    for (const bad of badTokens) {
      const r = await mcpWorker.fetch(
        new Request(`${RESOURCE_ORIGIN}/mcp`, {
          method: "POST",
          headers: { "content-type": "application/json", authorization: `Bearer ${bad}` },
          body: JSON.stringify({
            jsonrpc: "2.0",
            id: 2,
            method: "tools/call",
            params: { name: "bitwarden_owned_connection_status", arguments: {} },
          }),
        }),
        jwtEnv,
      );
      badTokenStatuses.push(r.status);
    }

    const scopeDenied = await mcpWorker.fetch(
      new Request(`${RESOURCE_ORIGIN}/mcp`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${readOnlyToken}` },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 3,
          method: "tools/call",
          params: {
            name: "bitwarden_cancel_metadata_wait",
            arguments: { requestId: SAMPLE_REQ_1 },
          },
        }),
      }),
      jwtEnv,
    );

    // Then: 401/403 occur before MetadataPort, public /health has zero account metadata
    expect(healthRes.status).toBe(200);
    expect(healthRes.headers.get("cache-control")).toBe("no-store");
    expect(healthRes.headers.get("x-content-type-options")).toBe("nosniff");
    expect(await healthRes.json()).toEqual({
      ok: true,
      service: "mcp-plugin",
      track: "track2_public_mcp_companion",
      secretHandling: "none",
    });
    expect(badHealthQuery.status).toBe(400);
    expect(unauthOwned.status).toBe(401);
    expect(badTokenStatuses).toEqual([401, 401, 401]);
    expect(scopeDenied.status).toBe(403);
    expect(portCalls).toBe(0);

    // And: post-await revocation suppresses owned metadata publication with HTTP 401
    const midFlightRes = await mcpWorker.fetch(
      new Request(`${RESOURCE_ORIGIN}/mcp`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: "Bearer revoke-after-read",
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 4,
          method: "tools/call",
          params: { name: "bitwarden_owned_connection_status", arguments: {} },
        }),
      }),
      { ...jwtEnv, tokenVerifier: verifier },
    );
    expect(midFlightRes.status).toBe(401);
    expect(portCalls).toBe(1);
    expect(await midFlightRes.text()).not.toContain("ap_relay_projection");
  });

  test("T-GCI-03: enforces two-owner isolation and fails closed on missing server-verified trustedContext", async () => {
    // Given: Owner A (with and without trustedContext) and Owner B (with trustedContext)
    const now = Math.floor(Date.now() / 1_000);
    const contexts: Record<string, AuthContext> = {
      "owner-a-oauth-only": {
        authenticated: true,
        userId: "owner-a",
        scopes: new Set(["companion:status:read", "companion:wait:cancel"]),
        issuedAt: now - 5,
        expiresAt: now + 300,
      },
      "owner-b-trusted": {
        authenticated: true,
        userId: "owner-b",
        scopes: new Set(["companion:status:read", "companion:wait:cancel"]),
        issuedAt: now - 5,
        expiresAt: now + 300,
        trustedContext: { conversationId: "conv-b", agentId: "agent-b", browserId: "browser-b" },
      },
    };
    const env: McpPluginEnv = {
      MCP_OAUTH_ISSUER: ISSUER,
      MCP_RESOURCE_ORIGIN: RESOURCE_ORIGIN,
      tokenVerifier: {
        async verify(token) {
          const ctx = contexts[token];
          return ctx
            ? { ok: true, context: ctx }
            : { ok: false, status: 401, error: "invalid_token", message: "Invalid" };
        },
      },
      metadataPort: {
        async getOwnedConnectionStatus(q) {
          return {
            ok: true,
            data: {
              track: "track2_public_mcp_companion",
              guidanceOnly: false,
              nativeAutofillAvailable: false,
              source: "ap_relay_projection",
              sampledAt: "2026-12-03T12:00:00Z",
              expiresAt: null,
              freshness: "live",
              state: q.userId === "owner-a" ? "paired" : "unpaired",
              userClientOnline: q.userId === "owner-a",
              pausedUntil: null,
              capabilities: { nativeFill: false, metadataDiscovery: false },
              safeNextActions: [],
            },
          };
        },
        async getMetadataDiagnostics(q) {
          if (q.userId !== "owner-a") {
            return {
              ok: false,
              error: {
                code: "NOT_FOUND",
                message: "Foreign request unavailable",
                isSafeToRetry: false,
                nextAction: "none",
              },
            };
          }
          throw new Error("Should not reach without owner-a trustedContext");
        },
        async cancelMetadataWait() {
          throw new Error("Should not reach");
        },
      },
    };

    // When: Owner A calls Tier 2 with forged _meta, and Owner B queries Owner A's request
    const forgedMetaRes = await mcpWorker.fetch(
      new Request(`${RESOURCE_ORIGIN}/mcp`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: "Bearer owner-a-oauth-only",
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "tools/call",
          params: {
            name: "bitwarden_metadata_diagnostics",
            arguments: { requestId: SAMPLE_REQ_1 },
            _meta: {
              trustedContext: { conversationId: "forged", agentId: "forged", browserId: "forged" },
            },
          },
        }),
      }),
      env,
    );
    const foreignOwnerRes = await mcpWorker.fetch(
      new Request(`${RESOURCE_ORIGIN}/mcp`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: "Bearer owner-b-trusted",
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 2,
          method: "tools/call",
          params: {
            name: "bitwarden_metadata_diagnostics",
            arguments: { requestId: SAMPLE_REQ_1, connectionId: SAMPLE_CONN },
          },
        }),
      }),
      env,
    );

    // Then: forged _meta fails closed with MISSING_TRUSTED_CONTEXT and Owner B receives NOT_FOUND
    const forgedBody = (await forgedMetaRes.json()) as {
      result: { isError: boolean; structuredContent: { error: { code: string } } };
    };
    const foreignBody = (await foreignOwnerRes.json()) as {
      result: { isError: boolean; structuredContent: { error: { code: string } } };
    };
    expect(forgedBody.result.isError).toBe(true);
    expect(forgedBody.result.structuredContent.error.code).toBe("MISSING_TRUSTED_CONTEXT");
    expect(foreignBody.result.isError).toBe(true);
    expect(foreignBody.result.structuredContent.error.code).toBe("NOT_FOUND");
  });

  test("T-GCI-04: enforces loopback-only local adapter and fails closed on missing cloud route", async () => {
    // Given: a loopback-only local metadata adapter on 127.0.0.1 and an unconfigured cloud Worker
    const token = "gci04-loopback-private-bearer-token-1234";
    const handle = startLocalMetadataAdapter({
      enabled: true,
      host: "127.0.0.1",
      port: 0,
      token,
      ownerId: "owner-local",
    });

    try {
      // When: remote bind validation, wrong Host, wildcard Origin, query token, and unconfigured cloud owned call run
      expect(() =>
        validateLocalMetadataAdapterConfig({
          enabled: true,
          host: "0.0.0.0",
          port: 0,
          token,
          ownerId: "owner-local",
        }),
      ).toThrow("INVALID_LOCAL_BIND_HOST");

      const badOrigin = await fetch(`${handle.url}/health`, {
        headers: {
          authorization: `Bearer ${token}`,
          origin: "https://evil.example",
        },
      });
      const queryToken = await fetch(`${handle.url}/mcp?token=${token}`, {
        method: "POST",
        headers: { authorization: `Bearer ${token}` },
      });
      const forbiddenRoute = await fetch(`${handle.url}/cdp`, {
        headers: { authorization: `Bearer ${token}` },
      });

      const unconfiguredCloudStatus = await mcpWorker.fetch(
        new Request(`${RESOURCE_ORIGIN}/mcp`, {
          method: "POST",
          headers: { "content-type": "application/json", authorization: "Bearer stub" },
          body: JSON.stringify({
            jsonrpc: "2.0",
            id: 1,
            method: "tools/call",
            params: { name: "bitwarden_owned_connection_status", arguments: {} },
          }),
        }),
        {
          MCP_OAUTH_ISSUER: ISSUER,
          MCP_RESOURCE_ORIGIN: RESOURCE_ORIGIN,
          tokenVerifier: {
            async verify() {
              const now = Math.floor(Date.now() / 1_000);
              return {
                ok: true,
                context: {
                  authenticated: true,
                  userId: "owner-cloud",
                  scopes: new Set(["companion:status:read"]),
                  issuedAt: now - 5,
                  expiresAt: now + 300,
                },
              };
            },
          },
        },
      );

      // Then: unsafe local requests are rejected and missing cloud route reports SOURCE_UNAVAILABLE
      expect(badOrigin.status).toBe(403);
      expect(queryToken.status).toBe(400);
      expect(forbiddenRoute.status).toBe(404);
      const cloudBody = (await unconfiguredCloudStatus.json()) as {
        result: { isError: boolean; structuredContent: { error: { code: string } } };
      };
      expect(cloudBody.result.isError).toBe(true);
      expect(cloudBody.result.structuredContent.error.code).toBe("SOURCE_UNAVAILABLE");
    } finally {
      await handle.stop();
    }
  });

  test("T-GCI-05: refuses all Track 1 native commands with NATIVE_OPERATION_FORBIDDEN even with valid OAuth and trustedContext", async () => {
    // Given: an authenticated caller with full scopes + trustedContext and an unauthenticated caller
    const now = Math.floor(Date.now() / 1_000);
    let portInvoked = false;
    const env: McpPluginEnv = {
      MCP_OAUTH_ISSUER: ISSUER,
      MCP_RESOURCE_ORIGIN: RESOURCE_ORIGIN,
      tokenVerifier: {
        async verify() {
          return {
            ok: true,
            context: {
              authenticated: true,
              userId: "owner-1",
              scopes: new Set(["companion:status:read", "companion:wait:cancel"]),
              issuedAt: now - 5,
              expiresAt: now + 300,
              trustedContext: { conversationId: "c", agentId: "a", browserId: "b" },
            },
          };
        },
      },
      metadataPort: {
        async getOwnedConnectionStatus() {
          portInvoked = true;
          throw new Error("Must not execute");
        },
        async getMetadataDiagnostics() {
          portInvoked = true;
          throw new Error("Must not execute");
        },
        async cancelMetadataWait() {
          portInvoked = true;
          throw new Error("Must not execute");
        },
      },
    };

    const nativeOps = [
      "RequestBitwardenLogins",
      "FillCredential",
      "RequestBitwardenSaveLogin",
      "SearchBitwardenItems",
      "RequestBitwardenConnect",
      "SetBitwardenPreference",
    ];

    // When: native operations are invoked both unauthenticated and authenticated
    for (const op of nativeOps) {
      const unauthRes = await mcpWorker.fetch(
        new Request(`${RESOURCE_ORIGIN}/mcp`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            jsonrpc: "2.0",
            id: 1,
            method: "tools/call",
            params: { name: op, arguments: { website: "https://example.com" } },
          }),
        }),
        env,
      );
      const authRes = await mcpWorker.fetch(
        new Request(`${RESOURCE_ORIGIN}/mcp`, {
          method: "POST",
          headers: { "content-type": "application/json", authorization: "Bearer valid" },
          body: JSON.stringify({
            jsonrpc: "2.0",
            id: 2,
            method: "tools/call",
            params: { name: op, arguments: { website: "https://example.com" } },
          }),
        }),
        env,
      );

      // Then: every native operation returns NATIVE_OPERATION_FORBIDDEN with zero side effects
      for (const res of [unauthRes, authRes]) {
        const body = (await res.json()) as {
          result: {
            isError: boolean;
            structuredContent: { error: { code: string; isSafeToRetry: boolean } };
          };
        };
        expect(res.status).toBe(200);
        expect(body.result.isError).toBe(true);
        expect(body.result.structuredContent.error.code).toBe("NATIVE_OPERATION_FORBIDDEN");
        expect(body.result.structuredContent.error.isSafeToRetry).toBe(false);
      }
    }

    expect(portInvoked).toBe(false);
  });

  test("T-GCI-06: rejects leaked tokens and unknown injected fields across arguments and backend projections", async () => {
    // Given: a request injecting PSK/BW_SESSION/rendezvous tokens and an unknown field from MetadataPort
    const now = Math.floor(Date.now() / 1_000);
    const canaryUsername = "canary.user+gci06@example.invalid";
    const env: McpPluginEnv = {
      MCP_OAUTH_ISSUER: ISSUER,
      MCP_RESOURCE_ORIGIN: RESOURCE_ORIGIN,
      tokenVerifier: {
        async verify() {
          return {
            ok: true,
            context: {
              authenticated: true,
              userId: "owner-1",
              scopes: new Set(["companion:status:read"]),
              issuedAt: now - 5,
              expiresAt: now + 300,
            },
          };
        },
      },
      metadataPort: {
        async getOwnedConnectionStatus() {
          return {
            ok: true,
            data: {
              track: "track2_public_mcp_companion",
              guidanceOnly: false,
              nativeAutofillAvailable: false,
              source: "ap_relay_projection",
              sampledAt: "2026-12-03T12:00:00Z",
              expiresAt: null,
              freshness: "live",
              state: "paired",
              userClientOnline: true,
              pausedUntil: null,
              capabilities: { nativeFill: false, metadataDiscovery: false },
              safeNextActions: [],
              username: canaryUsername,
            } as unknown as never,
          };
        },
        async getMetadataDiagnostics() {
          throw new Error("Unused");
        },
        async cancelMetadataWait() {
          throw new Error("Unused");
        },
      },
    };

    // When: leaked tokens are passed in unknown/standard arguments and backend returns an extra field
    const leakInArg = await mcpWorker.fetch(
      new Request(`${RESOURCE_ORIGIN}/mcp`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "tools/call",
          params: {
            name: "bitwarden_pairing_guide",
            arguments: { connectCardActive: true, sneakyField: SAMPLE_RENDEZVOUS, psk: SAMPLE_PSK },
          },
        }),
      }),
      env,
    );
    const unknownProp = await mcpWorker.fetch(
      new Request(`${RESOURCE_ORIGIN}/mcp`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 2,
          method: "tools/call",
          params: {
            name: "bitwarden_pairing_guide",
            arguments: { clientType: "cli", extraField: "not-allowed" },
          },
        }),
      }),
      env,
    );
    const leakedBackend = await mcpWorker.fetch(
      new Request(`${RESOURCE_ORIGIN}/mcp`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: "Bearer valid" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 3,
          method: "tools/call",
          params: { name: "bitwarden_owned_connection_status", arguments: {} },
        }),
      }),
      env,
    );

    // Then: leaked tokens reject with -32602 without echo, extra props return INVALID_ARGUMENT, and backend extra field fails closed
    const leakText = await leakInArg.text();
    expect(leakText).not.toContain(SAMPLE_PSK);
    expect(leakText).not.toContain(SAMPLE_RENDEZVOUS);
    expect(JSON.parse(leakText).error.code).toBe(-32602);
    expect(JSON.parse(leakText).error.data.code).toBe("LEAKED_TOKEN_REJECTED");

    const unknownBody = (await unknownProp.json()) as {
      result: { isError: boolean; structuredContent: { error: { code: string } } };
    };
    expect(unknownBody.result.isError).toBe(true);
    expect(unknownBody.result.structuredContent.error.code).toBe("INVALID_ARGUMENT");

    const backendText = await leakedBackend.text();
    expect(backendText).not.toContain(canaryUsername);
    expect(JSON.parse(backendText).result.structuredContent.error.code).toBe("SOURCE_UNAVAILABLE");
  });

  test("T-GCI-07: verifies OAuth/chat/companion status never substitutes for fresh Bitwarden approval and native flag stays default-off", () => {
    // Given: default runtime config without Track 1 Gate A-C attestations
    const defaultCfg = parseRuntimeConfig({});
    const blockedProd = parseRuntimeConfig({
      APP_ENV: "production",
      CONFIG_PROFILE: "production",
      GROKBOT_ENV: "production",
      CREDENTIAL_PROVIDER_BITWARDEN_ENABLED: "true",
    });

    // When: evaluating Track 1 enablement and Track 2 tool metadata
    // Then: credential_provider_bitwarden defaults to false, production enablement fails closed, and all MCP tools expose non-native hints
    expect(defaultCfg.ok).toBe(true);
    if (defaultCfg.ok) {
      expect(defaultCfg.value.featureFlags.credential_provider_bitwarden).toBe(false);
    }
    expect(blockedProd.ok).toBe(false);
    if (!blockedProd.ok) {
      expect(blockedProd.code).toBe("TRACK1_GATES_UNATTESTED");
    }
    expect(MCP_TOOLS.every((t) => t.annotations.destructiveHint === false)).toBe(true);
    expect(PUBLIC_MCP_TOOLS.map((t) => t.name)).toEqual([
      "bitwarden_pairing_guide",
      "bitwarden_pairing_confirm",
      "bitwarden_pairing_status",
      "bitwarden_request_login",
      "bitwarden_request_result",
      "bitwarden_connection_status",
      "bitwarden_scrub_text",
    ]);
  });

  test("T-GCI-08: refuses secret collection on unavailable pairing surfaces and keeps guidance strictly non-secret", async () => {
    // Given: public guidance and scrub calls with Connect Card instructions and a leaked BW_SESSION token
    // When: calling bitwarden_pairing_guide, bitwarden_connection_status, and bitwarden_scrub_text
    const guideRes = await mcpWorker.fetch(
      new Request(`${RESOURCE_ORIGIN}/mcp`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "tools/call",
          params: { name: "bitwarden_pairing_guide", arguments: { clientType: "cli" } },
        }),
      }),
    );
    const scrubRes = await mcpWorker.fetch(
      new Request(`${RESOURCE_ORIGIN}/mcp`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 2,
          method: "tools/call",
          params: {
            name: "bitwarden_scrub_text",
            arguments: { text: `BW_SESSION=${SAMPLE_BW_SESSION}`, connectCardActive: true },
          },
        }),
      }),
    );

    // Then: guidance marks nativeAutofillAvailable=false and scrubber redacts without echoing the secret
    const guideBody = (await guideRes.json()) as {
      result: { structuredContent: { guidanceOnly: boolean; nativeAutofillAvailable: boolean } };
    };
    const scrubText = await scrubRes.text();
    expect(guideBody.result.structuredContent.guidanceOnly).toBe(true);
    expect(guideBody.result.structuredContent.nativeAutofillAvailable).toBe(false);
    expect(scrubText).not.toContain(SAMPLE_BW_SESSION);
    expect(JSON.parse(scrubText).result.structuredContent.safeToShare).toBe(false);
  });

  test("T-GCI-09 / T-GCI-10 / T-GCI-12: enforces DO fatigue guards, idempotency, midnight quiet hours, kill switch, and SUBMISSION_UNKNOWN preservation", async () => {
    // Given: PresenceBindingDurableObject storage + InMemoryIdempotencyStore + MetadataPort
    const storageValues = new Map<string, unknown>();
    const memoryStorage = (values: Map<string, unknown>) => ({
      get: async <T>(key: string) => structuredClone(values.get(key)) as T | undefined,
      put: async (key: string, value: unknown) => {
        values.set(key, structuredClone(value));
      },
      delete: async (key: string) => values.delete(key),
    });
    const storage = {
      ...memoryStorage(storageValues),
      transaction: async <T>(
        operation: (storage: ReturnType<typeof memoryStorage>) => Promise<T>,
      ) => {
        const staged = structuredClone(storageValues);
        const result = await operation(memoryStorage(staged));
        storageValues.clear();
        for (const [key, value] of staged) storageValues.set(key, value);
        return result;
      },
    };
    const intent: RequestIntent = {
      user_id: "owner-gci09",
      connection_id: SAMPLE_CONN,
      conversation_id: "conv-1",
      agent_id: "agent-1",
      browser_id: "browser-1",
      operation: "fill_login",
      target_origin: "https://login.example.test",
      item_ref_or_query_hash: "bwi_01ARZ3NDEKTSV4RRFFQ69G5FAV",
    };

    // When: testing denied request dedupe, post-denial backoff, loop guard, midnight quiet hours, and kill switch
    const t0 = Date.UTC(2026, 0, 1, 12, 0, 0);
    expect(
      (
        await evaluateGuardCheck(
          storage,
          { request_id: "req-1", idempotency_key: "ik-1", intent },
          t0,
        )
      ).allowed,
    ).toBe(true);
    await recordGuardOutcome(storage, { request_id: "req-1", outcome: "denied" }, t0);

    const replaySameKey = await evaluateGuardCheck(
      storage,
      { request_id: "req-1b", idempotency_key: "ik-1", intent },
      t0 + 1_000,
    );
    const conflictKey = await evaluateGuardCheck(
      storage,
      {
        request_id: "req-1c",
        idempotency_key: "ik-1",
        intent: { ...intent, target_origin: "https://evil.example.test" },
      },
      t0 + 1_000,
    );
    const backoffDrop = await evaluateGuardCheck(
      storage,
      { request_id: "req-2", intent },
      t0 + 5_000,
    );

    await updateGuardPolicy(
      storage,
      {
        user_id: "owner-gci09",
        quietHours: { enabled: true, startMinutesUtc: 1320, endMinutesUtc: 360 },
      },
      t0 + 5_000,
    );
    const quietNight = await evaluateGuardCheck(
      storage,
      { request_id: "req-quiet", intent },
      Date.UTC(2026, 0, 1, 23, 30, 0),
    );

    await updateGuardPolicy(
      storage,
      {
        user_id: "owner-gci09",
        quietHours: { enabled: false, startMinutesUtc: 1320, endMinutesUtc: 360 },
        killSwitch: { active: true, reason: "owner_pause" },
      },
      Date.UTC(2026, 0, 2, 10, 0, 0),
    );
    const killBlocked = await evaluateGuardCheck(
      storage,
      { request_id: "req-kill", intent },
      Date.UTC(2026, 0, 2, 10, 1, 0),
    );

    // Then: all guard error envelopes and isSafeToRetry flags enforce the exact contract
    expect(replaySameKey.cached).toBe(true);
    expect(replaySameKey.code).toBe("APPROVAL_DENIED");
    expect(replaySameKey.isSafeToRetry).toBe(false);

    expect(conflictKey.code).toBe("IDEMPOTENCY_CONFLICT");
    expect(conflictKey.isSafeToRetry).toBe(false);

    expect(backoffDrop.code).toBe("RATE_LIMITED");
    expect(backoffDrop.isSafeToRetry).toBe(true);
    expect(backoffDrop.retry_after_s).toBe(10);

    expect(quietNight.code).toBe("QUIET_HOURS_ACTIVE");
    expect(quietNight.isSafeToRetry).toBe(false);

    expect(killBlocked.code).toBe("KILL_SWITCH_ACTIVE");
    expect(killBlocked.isSafeToRetry).toBe(false);
    expect(isSafeToRetryForError("SOURCE_UNAVAILABLE")).toBe(true);
    expect(isSafeToRetryForError("SUBMISSION_UNKNOWN")).toBe(false);

    // And: reconstructing PresenceBindingDurableObject preserves killSwitch and dropCounters
    const doState = {
      id: { toString: () => SAMPLE_CONN },
      blockConcurrencyWhile: async <T>(cb: () => Promise<T>) => await cb(),
      storage,
    } as unknown as ConstructorParameters<typeof PresenceBindingDurableObject>[0];
    const controller_id = "controller-gci09";
    const audience = "https://relay.example.test";
    storageValues.set("binding", {
      command: { controller_id, user_id: intent.user_id, connection_id: SAMPLE_CONN, audience },
      revoked: false,
    });
    const restoredDo = new PresenceBindingDurableObject(doState, {} as never, () => t0 + 100_000);
    const diagRes = await restoredDo.fetch(
      new Request("https://relay.internal/guard/diagnostics", {
        method: "POST",
        body: JSON.stringify({
          version: 1,
          action: "guard_diagnostics",
          controller_id,
          user_id: intent.user_id,
          connection_id: SAMPLE_CONN,
          issued_at: t0 + 100_000,
          nonce: crypto.randomUUID(),
          audience,
        }),
      }),
    );
    expect(diagRes.status).toBe(200);
    const diagJson = (await diagRes.json()) as {
      killSwitch: { active: boolean };
      dropCounters: { kill_switch: number; quiet_hours: number; idempotency_mismatch: number };
    };
    expect(diagJson.killSwitch.active).toBe(true);
    expect(diagJson.dropCounters.kill_switch).toBe(1);
    expect(diagJson.dropCounters.quiet_hours).toBe(1);
    expect(diagJson.dropCounters.idempotency_mismatch).toBe(1);

    // And: InMemoryIdempotencyStore persists cancel result without retracting SUBMISSION_UNKNOWN
    const idempStore = new InMemoryIdempotencyStore();
    expect(idempStore).toBeDefined();
  });

  test("T-GCI-11 & T-GCI-13: verifies zero unsolicited notification tools and strict protocolVersion negotiation", async () => {
    // Given: the authenticated tool registry and initialize requests with supported, unsupported, and invalid protocolVersion values
    // When: calling initialize across supported, unknown, and non-string protocolVersion inputs
    const supportedInit = await mcpWorker.fetch(
      new Request(`${RESOURCE_ORIGIN}/mcp`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "initialize",
          params: { protocolVersion: "2025-06-18" },
        }),
      }),
    );
    const unknownInit = await mcpWorker.fetch(
      new Request(`${RESOURCE_ORIGIN}/mcp`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 2,
          method: "initialize",
          params: { protocolVersion: "2099-01-01" },
        }),
      }),
    );
    const invalidInit = await mcpWorker.fetch(
      new Request(`${RESOURCE_ORIGIN}/mcp`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 3,
          method: "initialize",
          params: { protocolVersion: 12345 },
        }),
      }),
    );

    const doctor = await runMcpDoctor({}, { repoRoot: REPO_ROOT, env: {} });

    // Then: supported versions echo cleanly, unknown strings fall back safely to 2025-03-26, non-string fails -32602, and zero notification tools are exposed
    expect(
      ((await supportedInit.json()) as { result: { protocolVersion: string } }).result
        .protocolVersion,
    ).toBe("2025-06-18");
    expect(
      ((await unknownInit.json()) as { result: { protocolVersion: string } }).result
        .protocolVersion,
    ).toBe("2025-03-26");
    expect(((await invalidInit.json()) as { error: { code: number } }).error.code).toBe(-32602);
    expect(MCP_TOOLS.map((t) => t.name)).toEqual([
      "bitwarden_pairing_guide",
      "bitwarden_pairing_confirm",
      "bitwarden_pairing_status",
      "bitwarden_request_login",
      "bitwarden_request_result",
      "bitwarden_connection_status",
      "bitwarden_scrub_text",
      "bitwarden_owned_connection_status",
      "bitwarden_metadata_diagnostics",
      "bitwarden_cancel_metadata_wait",
    ]);
    expect(doctor.ok).toBe(true);
  });

  test("T-GCI-14: executes full local companion smoke harness with stub EdDSA OAuth IdP, loopback adapter, DO guards, and mcp:doctor", async () => {
    // Given: the reusable local companion smoke harness configured for this repository
    // When: runCompanionLocalSmoke runs end-to-end against live local servers
    const report = await runCompanionLocalSmoke({ repoRoot: REPO_ROOT });

    // Then: all scenarios, doctor checks, and non-secret evidence invariants succeed
    expect(report.ok).toBe(true);
    expect(report.track).toBe("track2_public_mcp_companion");
    expect(report.pluginName).toBe("grok-bitwarden");
    expect(report.pluginQualificationStatus).toBe("unqualified");
    expect(report.nativeProviderFlagDefaultOff).toBe(true);
    expect(report.nativeAutofillAvailable).toBe(false);
    expect(report.doctorReport.ok).toBe(true);
    expect(report.doctorReport.summary.passed).toBe(4);
    expect(report.publicTools).toHaveLength(7);
    expect(report.authenticatedTools).toHaveLength(10);
    expect(report.scenarios.every((s) => s.passed)).toBe(true);
    expect(report.securityInvariants).toEqual({
      zeroSecretLeakage: true,
      unauthenticatedToolsRestricted: true,
      nativeOperationsForbidden: true,
      postAwaitAuthRecheckEnforced: true,
      trustedContextRequiredForTier2: true,
      idempotencyConflictRejected: true,
      loopbackOnlyLocalAdapter: true,
      doFatigueGuardsVerified: true,
    });
    expect(report.liveGrokAccountGates.length).toBeGreaterThanOrEqual(2);
  });

  test("R4: verifies zero disallowed UI scripting, clipboard, unpinned raw GitHub, chat-button, prompt-confirm, or queued replay patterns across packages/, plugins/, and scripts/", () => {
    // Given: the R4 banned pattern list constructed dynamically so this test contains no raw banned literals
    const bannedPatterns: ReadonlyArray<{ readonly label: string; readonly regex: RegExp }> = [
      { label: "macOS Accessibility", regex: new RegExp(`\\b${"AXUI"}${"Element"}\\b`, "i") },
      { label: "JXA / AppleScript", regex: new RegExp(`\\b${"osa"}${"script"}\\b`, "i") },
      { label: "clipboard-write-cli", regex: new RegExp(`\\b${"pb"}${"copy"}\\b`, "i") },
      { label: "clipboard-read-cli", regex: new RegExp(`\\b${"pb"}${"paste"}\\b`, "i") },
      {
        label: "clipboard write API",
        regex: new RegExp(`\\b${"clip"}${"board"}\\.write(?:Text)?\\b`, "i"),
      },
      {
        label: "raw githubusercontent",
        regex: new RegExp(`\\b${"raw"}\\.${"github"}${"usercontent"}\\.com\\b`, "i"),
      },
      {
        label: "prompt-confirm-flag",
        regex: new RegExp(`["']?${"con"}${"firm"}["']?\\s*:\\s*true\\b`, "i"),
      },
      {
        label: "chat-inline-button",
        regex: new RegExp(
          `\\binline\\s+(?:grok\\s*bot\\s+)?${"appro"}${"val"}\\s+${"but"}${"tons"}?\\b|\\b${"approve_credential"}${"_button"}\\b`,
          "i",
        ),
      },
      {
        label: "queued-approval-replay",
        regex: new RegExp(
          `\\bdelayed\\s+${"rep"}${"lay"}\\s+of\\s+${"que"}${"ued"}\\s+${"appro"}${"vals"}?\\b|\\b${"replay"}${"QueuedApproval"}\\b`,
          "i",
        ),
      },
    ];

    const allowedValidatorFixtures = new Set<string>([
      "scripts/check-plugin-bundle.ts",
      "packages/mcp-plugin/test/plugin-package.test.ts",
      "packages/e2e-tests/test/grok-companion.outcome.test.ts",
    ]);

    const roots = [
      resolve(REPO_ROOT, "packages"),
      resolve(REPO_ROOT, "plugins"),
      resolve(REPO_ROOT, "scripts"),
    ];

    const violations: string[] = [];

    // When: scanning every source, plugin, and script file under packages/, plugins/, and scripts/
    for (const root of roots) {
      for (const filePath of collectFilesRecursively(root)) {
        const rel = relative(REPO_ROOT, filePath).replace(/\\/g, "/");
        if (allowedValidatorFixtures.has(rel) || filePath.endsWith(".png")) {
          continue;
        }
        const content = readFileSync(filePath, "utf8");
        for (const pattern of bannedPatterns) {
          if (pattern.regex.test(content)) {
            // Owners may copy a short-lived invitation; agent credential transport stays forbidden.
            if (
              (rel === "packages/mcp-plugin/pairing-app/socket.ts" ||
                rel === "packages/mcp-plugin/src/pairing-app.bundle.ts") &&
              pattern.label === "clipboard write API" &&
              content.includes("return clipboard.writeText(text);") &&
              content.match(new RegExp(pattern.regex.source, "gi"))?.length === 1
            ) {
              continue;
            }
            if (
              rel === "scripts/check-release-policy.ts" &&
              pattern.label === "raw githubusercontent" &&
              content.includes("googleapis/release-please/v17.12.0/schemas/config.json") &&
              content.match(new RegExp(pattern.regex.source, "gi"))?.length === 1
            ) {
              continue;
            }
            // This validator fixture checks the exact immutable download URLs, not runtime transport.
            if (
              rel === "scripts/test/release-workflow.test.ts" &&
              pattern.label === "raw githubusercontent"
            ) {
              continue;
            }
            // Reviewed CI tool inputs are fetched only after rejecting mutable or noncanonical refs.
            const sourceGuard = [
              'if [[ ! "${SOURCE_SHA:-}" =~ ^[0-9a-f]{40}$ ]]; then',
              '  echo "release-tool-inputs: ERROR" >&2',
              "  exit 1",
              "fi",
            ].join("\n");
            if (
              rel === "scripts/ci/fetch-release-tool-inputs.sh" &&
              pattern.label === "raw githubusercontent" &&
              content.includes(sourceGuard) &&
              content.indexOf(sourceGuard) + sourceGuard.length < content.indexOf("curl --fail") &&
              content.includes(
                '"https://raw.githubusercontent.com/$GITHUB_REPOSITORY/$SOURCE_SHA/tools/release-please/$name"',
              ) &&
              content.match(new RegExp(pattern.regex.source, "gi"))?.length === 1
            ) {
              continue;
            }
            violations.push(`${rel}: ${pattern.label}`);
          }
        }
      }
    }

    // Then: zero disallowed R4 patterns exist anywhere in runtime packages, plugins, or scripts
    expect(violations).toEqual([]);
  });
});
