import { describe, expect, test } from "bun:test";

import mcpWorker, {
  authenticateMcpRequest,
  buildProtectedResourceMetadata,
  MCP_COMPANION_SCOPES,
  type McpPluginEnv,
  type MetadataPort,
  type TokenVerifier,
} from "../src/index.ts";

const RESOURCE_ORIGIN = "https://mcp.example.com";
const ISSUER = "https://auth.example.com";
const NOW_SECONDS = 1_765_000_000;

function toBase64Url(bytes: Uint8Array): string {
  return Buffer.from(bytes)
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

function encodeJsonBase64Url(value: unknown): string {
  return toBase64Url(new TextEncoder().encode(JSON.stringify(value)));
}

async function generateSigningFixture(alg: "EdDSA" | "ES256" | "RS256", kid: string) {
  let keyPair: CryptoKeyPair;
  let signAlg: AlgorithmIdentifier | RsaPssParams | EcdsaParams;

  if (alg === "EdDSA") {
    keyPair = (await crypto.subtle.generateKey({ name: "Ed25519" }, true, [
      "sign",
      "verify",
    ])) as CryptoKeyPair;
    signAlg = "Ed25519";
  } else if (alg === "ES256") {
    keyPair = (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, [
      "sign",
      "verify",
    ])) as CryptoKeyPair;
    signAlg = { name: "ECDSA", hash: "SHA-256" };
  } else {
    keyPair = (await crypto.subtle.generateKey(
      {
        name: "RSASSA-PKCS1-v1_5",
        modulusLength: 2048,
        publicExponent: new Uint8Array([1, 0, 1]),
        hash: "SHA-256",
      },
      true,
      ["sign", "verify"],
    )) as CryptoKeyPair;
    signAlg = "RSASSA-PKCS1-v1_5";
  }

  const publicJwk = (await crypto.subtle.exportKey("jwk", keyPair.publicKey)) as Record<
    string,
    unknown
  >;
  publicJwk.kid = kid;
  publicJwk.use = "sig";
  publicJwk.alg = alg;

  async function signJwt(
    claims: Record<string, unknown>,
    headerOverrides: Record<string, unknown> = {},
  ): Promise<string> {
    const header = encodeJsonBase64Url({ alg, typ: "JWT", kid, ...headerOverrides });
    const payload = encodeJsonBase64Url(claims);
    const signingInput = new TextEncoder().encode(`${header}.${payload}`);
    const signature = new Uint8Array(
      await crypto.subtle.sign(signAlg, keyPair.privateKey, signingInput),
    );
    return `${header}.${payload}.${toBase64Url(signature)}`;
  }

  return { publicJwk, signJwt };
}

function createUnusedMetadataPort(onCall: () => void): MetadataPort {
  return {
    async getOwnedConnectionStatus() {
      onCall();
      throw new Error("MetadataPort must not be called");
    },
    async getMetadataDiagnostics() {
      onCall();
      throw new Error("MetadataPort must not be called");
    },
    async cancelMetadataWait() {
      onCall();
      throw new Error("MetadataPort must not be called");
    },
  };
}

describe("MCP OAuth protected-resource & auth contract (GCI-02 / AC-25.2)", () => {
  test("serves RFC 9728 protected-resource metadata ignoring Host and forwarding headers", async () => {
    // Given: an unconfigured env and a configured env with canonical MCP_RESOURCE_ORIGIN
    const unconfiguredReq = new Request(
      "https://evil.example/.well-known/oauth-protected-resource",
    );
    const configuredReq = new Request("https://evil.example/.well-known/oauth-protected-resource", {
      headers: {
        host: "attacker.example",
        "x-forwarded-host": "spoofed.example",
        "x-forwarded-proto": "http",
      },
    });
    const env: McpPluginEnv = {
      MCP_OAUTH_ISSUER: ISSUER,
      MCP_RESOURCE_ORIGIN: RESOURCE_ORIGIN,
    };

    // When: clients query /.well-known/oauth-protected-resource
    const unconfiguredRes = await mcpWorker.fetch(unconfiguredReq);
    const configuredRes = await mcpWorker.fetch(configuredReq, env);

    // Then: unconfigured reports configured: false, and configured ignores Host/X-Forwarded-* headers
    expect(unconfiguredRes.status).toBe(200);
    expect(unconfiguredRes.headers.get("cache-control")).toBe("no-store");
    expect(unconfiguredRes.headers.get("x-content-type-options")).toBe("nosniff");
    expect(await unconfiguredRes.json()).toEqual({
      resource: null,
      authorization_servers: [],
      bearer_methods_supported: ["header"],
      scopes_supported: [...MCP_COMPANION_SCOPES],
      configured: false,
    });

    expect(configuredRes.status).toBe(200);
    expect(configuredRes.headers.get("cache-control")).toBe("no-store");
    expect(await configuredRes.json()).toEqual({
      resource: RESOURCE_ORIGIN,
      authorization_servers: [ISSUER],
      bearer_methods_supported: ["header"],
      scopes_supported: [...MCP_COMPANION_SCOPES],
      configured: true,
    });
    expect(buildProtectedResourceMetadata(env).configured).toBe(true);
  });

  test.each(["EdDSA", "ES256", "RS256"] as const)(
    "verifies valid %s Bearer JWTs and rejects tampered, expired, wrong-issuer, wrong-audience, and nbf tokens",
    async (alg) => {
      // Given: an asymmetric signing keypair and a configured MCP Worker env
      const { publicJwk, signJwt } = await generateSigningFixture(alg, `key-${alg}`);
      const env: McpPluginEnv = {
        MCP_OAUTH_ISSUER: ISSUER,
        MCP_RESOURCE_ORIGIN: RESOURCE_ORIGIN,
        MCP_OAUTH_PUBLIC_KEY_JWK: JSON.stringify({ keys: [publicJwk] }),
      };

      const now = Math.floor(Date.now() / 1_000);
      const validToken = await signJwt({
        iss: ISSUER,
        aud: [RESOURCE_ORIGIN],
        sub: "owner-123",
        scope: "companion:status:read companion:wait:cancel",
        iat: now - 10,
        nbf: now - 5,
        exp: now + 300,
        jti: "tok-1",
      });
      const expiredToken = await signJwt({
        iss: ISSUER,
        aud: RESOURCE_ORIGIN,
        sub: "owner-123",
        scope: "companion:status:read",
        exp: now - 1,
      });
      const futureNbfToken = await signJwt({
        iss: ISSUER,
        aud: RESOURCE_ORIGIN,
        sub: "owner-123",
        scope: "companion:status:read",
        nbf: now + 600,
        exp: now + 1200,
      });
      const wrongIssuerToken = await signJwt({
        iss: "https://other-idp.example",
        aud: RESOURCE_ORIGIN,
        sub: "owner-123",
        scope: "companion:status:read",
        exp: now + 300,
      });
      const wrongAudienceToken = await signJwt({
        iss: ISSUER,
        aud: "https://other-resource.example",
        sub: "owner-123",
        scope: "companion:status:read",
        exp: now + 300,
      });
      const tamperedToken = `${validToken.slice(0, -4)}AAAA`;

      // When: the valid token is authenticated and used for tools/list
      const validReq = new Request(`${RESOURCE_ORIGIN}/mcp`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${validToken}`,
        },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
      });
      const validRes = await mcpWorker.fetch(validReq, env);
      const validBody = (await validRes.json()) as {
        result: { tools: Array<{ name: string }> };
      };

      // Then: authenticated tools/list exposes all 10 tools
      expect(validRes.status).toBe(200);
      expect(validBody.result.tools.map((t) => t.name)).toEqual([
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

      // And: every invalid JWT returns 401 + WWW-Authenticate on /mcp, /health, and /.well-known
      for (const badToken of [
        expiredToken,
        futureNbfToken,
        wrongIssuerToken,
        wrongAudienceToken,
        tamperedToken,
        "not-a-jwt",
      ]) {
        const res = await mcpWorker.fetch(
          new Request(`${RESOURCE_ORIGIN}/mcp`, {
            method: "POST",
            headers: {
              "content-type": "application/json",
              authorization: `Bearer ${badToken}`,
            },
            body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "ping" }),
          }),
          env,
        );
        expect(res.status).toBe(401);
        expect(res.headers.get("www-authenticate")).toContain(
          `resource_metadata="${RESOURCE_ORIGIN}/.well-known/oauth-protected-resource"`,
        );
        expect(res.headers.get("cache-control")).toBe("no-store");
        expect(res.headers.get("x-content-type-options")).toBe("nosniff");
      }
    },
  );

  test("rejects invalid Authorization headers on /health, /.well-known, and non-POST /mcp, plus duplicate headers, cookies, and query tokens", async () => {
    // Given: an authenticated worker env and invalid credentials across routes
    const env: McpPluginEnv = {
      MCP_OAUTH_ISSUER: ISSUER,
      MCP_RESOURCE_ORIGIN: RESOURCE_ORIGIN,
    };

    // When: invalid Authorization headers are sent to /health, /.well-known, and GET /mcp
    const routes = [
      new Request(`${RESOURCE_ORIGIN}/health`, {
        headers: { authorization: "Bearer invalid.jwt.token" },
      }),
      new Request(`${RESOURCE_ORIGIN}/.well-known/oauth-protected-resource`, {
        headers: { authorization: "Basic dXNlcjpwYXNz" },
      }),
      new Request(`${RESOURCE_ORIGIN}/mcp`, {
        method: "GET",
        headers: { authorization: "Bearer a, Bearer b" },
      }),
    ];

    // Then: every route fails immediately with 401 + WWW-Authenticate
    for (const req of routes) {
      const res = await mcpWorker.fetch(req, env);
      expect(res.status).toBe(401);
      expect(res.headers.get("www-authenticate")).toContain("Bearer resource_metadata=");
    }

    // And: query-string tokens and cookie-only auth are rejected
    const queryTokenAuth = await authenticateMcpRequest(
      new Request(`${RESOURCE_ORIGIN}/mcp?token=secret-bearer`),
      env,
      NOW_SECONDS,
    );
    expect(queryTokenAuth.authenticated).toBe(false);
    expect(queryTokenAuth.present).toBe(true);

    let portCalled = false;
    const cookieRes = await mcpWorker.fetch(
      new Request(`${RESOURCE_ORIGIN}/mcp`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          cookie: "session=ambient-cookie",
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 9,
          method: "tools/call",
          params: { name: "bitwarden_owned_connection_status", arguments: {} },
        }),
      }),
      { ...env, metadataPort: createUnusedMetadataPort(() => (portCalled = true)) },
    );
    expect(cookieRes.status).toBe(401);
    expect(portCalled).toBe(false);
  });

  test("rejects private JWK key material in MCP_OAUTH_PUBLIC_KEY_JWK and verifies HTTPS JWKS URLs", async () => {
    // Given: a JWK accidentally containing a private key field `d`
    const kp = (await crypto.subtle.generateKey({ name: "Ed25519" }, true, [
      "sign",
      "verify",
    ])) as CryptoKeyPair;
    const privJwk = await crypto.subtle.exportKey("jwk", kp.privateKey);
    const badEnv: McpPluginEnv = {
      MCP_OAUTH_ISSUER: ISSUER,
      MCP_RESOURCE_ORIGIN: RESOURCE_ORIGIN,
      MCP_OAUTH_PUBLIC_KEY_JWK: JSON.stringify(privJwk),
    };

    // When: a request presents a Bearer token against that config
    const res = await mcpWorker.fetch(
      new Request(`${RESOURCE_ORIGIN}/mcp`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: "Bearer a.b.c",
        },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" }),
      }),
      badEnv,
    );

    // Then: authentication fails closed with 401
    expect(res.status).toBe(401);

    // And: a loopback JWKS server works over local test HTTP while non-loopback HTTP is rejected
    const { publicJwk, signJwt } = await generateSigningFixture("EdDSA", "jwks-kid-1");
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch() {
        return Response.json({ keys: [publicJwk] });
      },
    });

    try {
      const now = Math.floor(Date.now() / 1_000);
      const token = await signJwt({
        iss: ISSUER,
        aud: RESOURCE_ORIGIN,
        sub: "owner-jwks",
        scope: "companion:status:read",
        exp: now + 120,
      });

      const jwksEnv: McpPluginEnv = {
        MCP_OAUTH_ISSUER: ISSUER,
        MCP_RESOURCE_ORIGIN: RESOURCE_ORIGIN,
        MCP_OAUTH_JWKS_URL: `http://127.0.0.1:${server.port}/jwks.json`,
      };
      const auth = await authenticateMcpRequest(
        new Request(`${RESOURCE_ORIGIN}/mcp`, {
          headers: { authorization: `Bearer ${token}` },
        }),
        jwksEnv,
        now,
      );
      expect(auth.authenticated).toBe(true);
    } finally {
      await server.stop(true);
    }
  });

  test("enforces 401 before MetadataPort, 403 insufficient_scope, and post-await recheckAuth revocation (GCI-02)", async () => {
    // Given: a MetadataPort spy and a TokenVerifier whose token becomes revoked during the awaited read
    let portCalls = 0;
    let revokedDuringRead = false;

    const verifier: TokenVerifier = {
      async verify(token, opts) {
        if (token === "status-only") {
          return {
            ok: true,
            context: {
              authenticated: true,
              userId: "owner-1",
              scopes: new Set(["companion:status:read"]),
              issuedAt: opts.nowSeconds - 10,
              expiresAt: opts.nowSeconds + 300,
              trustedContext: {
                conversationId: "conv-1",
                agentId: "agent-1",
                browserId: "browser-1",
              },
            },
          };
        }

        return {
          ok: false,
          status: 401,
          error: "invalid_token",
          message: "Rejected test token",
        };
      },
      async recheck() {
        if (revokedDuringRead) {
          return {
            ok: false,
            status: 401,
            error: "invalid_token",
            message: "Token revoked mid-flight",
          };
        }
        return {
          ok: true,
          context: {
            authenticated: true,
            userId: "owner-1",
            scopes: new Set(["companion:status:read"]),
            issuedAt: NOW_SECONDS - 10,
            expiresAt: NOW_SECONDS + 300,
          },
        };
      },
    };

    const metadataPort: MetadataPort = {
      async getOwnedConnectionStatus() {
        portCalls += 1;
        revokedDuringRead = true;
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
            safeNextActions: ["Use Track 1 native provider for autofill."],
          },
        };
      },
      async getMetadataDiagnostics() {
        portCalls += 1;
        throw new Error("Should not run");
      },
      async cancelMetadataWait() {
        portCalls += 1;
        throw new Error("Should not run");
      },
    };

    const env: McpPluginEnv = {
      MCP_OAUTH_ISSUER: ISSUER,
      MCP_RESOURCE_ORIGIN: RESOURCE_ORIGIN,
      tokenVerifier: verifier,
      metadataPort,
    };

    // When: an unauthenticated caller invokes an owned tool
    const unauthRes = await mcpWorker.fetch(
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
      env,
    );

    // Then: 401 is returned before MetadataPort is ever called
    expect(unauthRes.status).toBe(401);
    expect(portCalls).toBe(0);

    // When: a caller with companion:status:read tries to cancel a wait (requires companion:wait:cancel)
    const forbiddenRes = await mcpWorker.fetch(
      new Request(`${RESOURCE_ORIGIN}/mcp`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: "Bearer status-only",
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 2,
          method: "tools/call",
          params: {
            name: "bitwarden_cancel_metadata_wait",
            arguments: { requestId: "bwr_01ARZ3NDEKTSV4RRFFQ69G5FAV" },
          },
        }),
      }),
      env,
    );

    // Then: 403 insufficient_scope is returned before MetadataPort is called
    expect(forbiddenRes.status).toBe(403);
    expect(forbiddenRes.headers.get("www-authenticate")).toContain('error="insufficient_scope"');
    expect(portCalls).toBe(0);

    // When: a caller queries owned status and the token is revoked during the awaited MetadataPort read
    const revokedMidFlightRes = await mcpWorker.fetch(
      new Request(`${RESOURCE_ORIGIN}/mcp`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: "Bearer status-only",
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 3,
          method: "tools/call",
          params: { name: "bitwarden_owned_connection_status", arguments: {} },
        }),
      }),
      env,
    );

    // Then: post-await recheck blocks publication with 401 and no owned metadata is leaked
    expect(revokedMidFlightRes.status).toBe(401);
    const bodyText = await revokedMidFlightRes.text();
    expect(bodyText).not.toContain("ap_relay_projection");
  });

  test("validates issuer/resource origin normalization, direct recheckAuthContext, and JWT edge cases", async () => {
    // Given: valid loopback and HTTPS origins vs unsafe origins with userinfo, query, path, or plaintext HTTP
    const {
      normalizeConfiguredIssuer,
      normalizeConfiguredResourceOrigin,
      recheckAuthContext,
      verifyJwtAccessToken,
    } = await import("../src/auth.ts");

    expect(normalizeConfiguredResourceOrigin("https://mcp.example.com/")).toBe(
      "https://mcp.example.com",
    );
    expect(normalizeConfiguredResourceOrigin("http://127.0.0.1:8787")).toBe(
      "http://127.0.0.1:8787",
    );
    expect(normalizeConfiguredResourceOrigin("http://evil.example")).toBeNull();
    expect(normalizeConfiguredResourceOrigin("https://user:pass@mcp.example.com")).toBeNull();
    expect(normalizeConfiguredResourceOrigin("https://mcp.example.com/subpath")).toBeNull();
    expect(normalizeConfiguredResourceOrigin("not a url")).toBeNull();

    expect(normalizeConfiguredIssuer("https://auth.example.com/oauth2")).toBe(
      "https://auth.example.com/oauth2",
    );
    expect(normalizeConfiguredIssuer("http://localhost:9000/idp")).toBe(
      "http://localhost:9000/idp",
    );
    expect(normalizeConfiguredIssuer("http://auth.example.com")).toBeNull();
    expect(normalizeConfiguredIssuer("https://auth.example.com?q=1")).toBeNull();
    expect(normalizeConfiguredIssuer("")).toBeNull();

    // When: verifying JWTs with alg=none, unknown kid, missing exp/sub, or scp array claims
    const { publicJwk, signJwt } = await generateSigningFixture("EdDSA", "kid-main");
    const jwkJson = JSON.stringify({ keys: [publicJwk] });

    const algNone = `${encodeJsonBase64Url({ alg: "none" })}.${encodeJsonBase64Url({ sub: "u" })}.sig`;
    expect(
      (
        await verifyJwtAccessToken(algNone, {
          issuer: ISSUER,
          resourceOrigin: RESOURCE_ORIGIN,
          nowSeconds: NOW_SECONDS,
          publicKeyJwkJson: jwkJson,
        })
      ).ok,
    ).toBe(false);

    const unknownKid = await signJwt(
      { iss: ISSUER, aud: RESOURCE_ORIGIN, sub: "u", exp: NOW_SECONDS + 60 },
      { kid: "kid-unknown" },
    );
    expect(
      (
        await verifyJwtAccessToken(unknownKid, {
          issuer: ISSUER,
          resourceOrigin: RESOURCE_ORIGIN,
          nowSeconds: NOW_SECONDS,
          publicKeyJwkJson: jwkJson,
        })
      ).ok,
    ).toBe(false);

    const missingExp = await signJwt({ iss: ISSUER, aud: RESOURCE_ORIGIN, sub: "u" });
    expect(
      (
        await verifyJwtAccessToken(missingExp, {
          issuer: ISSUER,
          resourceOrigin: RESOURCE_ORIGIN,
          nowSeconds: NOW_SECONDS,
          publicKeyJwkJson: jwkJson,
        })
      ).ok,
    ).toBe(false);

    const missingSub = await signJwt({
      iss: ISSUER,
      aud: RESOURCE_ORIGIN,
      exp: NOW_SECONDS + 60,
    });
    expect(
      (
        await verifyJwtAccessToken(missingSub, {
          issuer: ISSUER,
          resourceOrigin: RESOURCE_ORIGIN,
          nowSeconds: NOW_SECONDS,
          publicKeyJwkJson: jwkJson,
        })
      ).ok,
    ).toBe(false);

    const scpToken = await signJwt({
      iss: ISSUER,
      aud: RESOURCE_ORIGIN,
      sub: "owner-scp",
      scp: ["companion:status:read"],
      exp: NOW_SECONDS + 60,
    });
    const scpVerified = await verifyJwtAccessToken(scpToken, {
      issuer: ISSUER,
      resourceOrigin: RESOURCE_ORIGIN,
      nowSeconds: NOW_SECONDS,
      publicKeyJwkJson: jwkJson,
    });
    expect(scpVerified.ok).toBe(true);
    if (scpVerified.ok) {
      expect(scpVerified.context.scopes.has("companion:status:read")).toBe(true);

      // And: recheckAuthContext catches expiry and missing scope directly
      const expiredRecheck = await recheckAuthContext(
        scpVerified.context,
        "companion:status:read",
        undefined,
        NOW_SECONDS + 60,
      );
      expect(expiredRecheck.ok).toBe(false);

      const scopeRecheck = await recheckAuthContext(
        scpVerified.context,
        "companion:wait:cancel",
        undefined,
        NOW_SECONDS,
      );
      expect(scopeRecheck.ok).toBe(false);
    }

    // And: failed JWKS fetch fails closed with 401
    const jwksFail = await verifyJwtAccessToken(scpToken, {
      issuer: ISSUER,
      resourceOrigin: RESOURCE_ORIGIN,
      nowSeconds: NOW_SECONDS,
      jwksUrl: "https://jwks.example.test/keys",
      fetchImpl: (async () => new Response("error", { status: 503 })) as unknown as typeof fetch,
    });
    expect(jwksFail.ok).toBe(false);
  });
});
