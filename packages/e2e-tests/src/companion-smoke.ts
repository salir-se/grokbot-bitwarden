import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { redactLeakedTokens } from "@salir/gbb-common";

import { controlPresence, type PresenceCommand } from "../../ap-relay/src/core/presence-control.ts";
import {
  type GuardCheckResult,
  type GuardDiagnosticsResult,
  type GuardOutcomeResult,
  type GuardPolicyResult,
  isSafeToRetryForError,
  type RequestIntent,
} from "../../ap-relay/src/core/request-guard.ts";
import type { RelayEnv } from "../../ap-relay/src/durable-objects.ts";
import { PresenceBindingDurableObject } from "../../ap-relay/src/presence-binding.ts";
import {
  defaultProbeEndpoint,
  type McpDoctorReport,
  runMcpDoctor,
} from "../../mcp-plugin/src/doctor.ts";
import mcpWorker, {
  type AuthContext,
  type CancelMetadataWaitResult,
  type McpIdempotencyNamespace,
  type McpPluginEnv,
  type MetadataDiagnosticsResult,
  type MetadataPort,
  type MetadataPortResult,
  type TokenVerifier,
  verifyJwtAccessToken,
} from "../../mcp-plugin/src/index.ts";
import { startLocalMetadataAdapter } from "../../mcp-plugin/src/local-metadata-adapter.ts";

const OWNER_A = "owner-alpha";
const OWNER_B = "owner-beta";
const SAMPLE_CONN_A = "bwc_01ARZ3NDEKTSV4RRFFQ69G5FAV";
const SAMPLE_REQ_A1 = "bwr_01ARZ3NDEKTSV4RRFFQ69G5FAV";
const SAMPLE_REQ_A2 = "bwr_01ARZ3NDEKTSV4RRFFQ69G5FAW";
const TRUSTED_CONTEXT_A = {
  conversationId: "conv-alpha-01",
  agentId: "agent-alpha-01",
  browserId: "browser-alpha-01",
} as const;
const CERT_SHA256 = "a".repeat(64);

export interface CompanionSmokeCheckOutcome {
  readonly id: string;
  readonly title: string;
  readonly passed: boolean;
  readonly detail: string;
}

export interface CompanionLocalSmokeOptions {
  readonly repoRoot?: string;
}

export interface CompanionLocalSmokeReport {
  readonly ok: boolean;
  readonly track: "track2_public_mcp_companion";
  readonly profile: "local_e2e_companion_smoke";
  readonly generatedAt: string;
  readonly pluginName: string;
  readonly pluginVersion: string;
  readonly pluginQualificationStatus: string;
  readonly pluginManifestSha256: string;
  readonly nativeProviderFlagDefaultOff: true;
  readonly nativeAutofillAvailable: false;
  readonly testedProtocolVersion: string;
  readonly publicTools: ReadonlyArray<string>;
  readonly authenticatedTools: ReadonlyArray<string>;
  readonly doctorReport: McpDoctorReport;
  readonly scenarios: ReadonlyArray<CompanionSmokeCheckOutcome>;
  readonly securityInvariants: {
    readonly zeroSecretLeakage: boolean;
    readonly unauthenticatedToolsRestricted: boolean;
    readonly nativeOperationsForbidden: boolean;
    readonly postAwaitAuthRecheckEnforced: boolean;
    readonly trustedContextRequiredForTier2: boolean;
    readonly idempotencyConflictRejected: boolean;
    readonly loopbackOnlyLocalAdapter: boolean;
    readonly doFatigueGuardsVerified: boolean;
  };
  readonly liveGrokAccountGates: ReadonlyArray<string>;
}

interface SignedControlHarness {
  readonly env: RelayEnv;
  readonly audience: string;
  readonly advanceClock: (ms: number) => void;
  readonly now: () => number;
  readonly restoreBinding: () => void;
  readonly sendSignedControl: (body: Record<string, unknown>) => Promise<Response>;
}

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

function createFakeIdempotencyDoNamespace(): McpIdempotencyNamespace {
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

async function createStubOauthIdp() {
  const keyPair = (await crypto.subtle.generateKey({ name: "Ed25519" }, true, [
    "sign",
    "verify",
  ])) as CryptoKeyPair;
  const publicJwk = (await crypto.subtle.exportKey("jwk", keyPair.publicKey)) as Record<
    string,
    unknown
  >;
  publicJwk.kid = "smoke-eddsa-1";
  publicJwk.use = "sig";
  publicJwk.alg = "EdDSA";

  const jwksPayload = { keys: [publicJwk] };
  const jwksJson = JSON.stringify(jwksPayload);
  const publicJwkJson = JSON.stringify(publicJwk);

  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(request) {
      const url = new URL(request.url);
      if (url.pathname === "/.well-known/jwks.json") {
        return Response.json(jwksPayload, {
          headers: { "cache-control": "no-store" },
        });
      }
      return new Response("Not found", { status: 404 });
    },
  });

  const issuer = `http://127.0.0.1:${server.port}`;

  async function signAccessToken(claims: Record<string, unknown>): Promise<string> {
    const header = encodeJsonBase64Url({ alg: "EdDSA", typ: "JWT", kid: "smoke-eddsa-1" });
    const payload = encodeJsonBase64Url(claims);
    const signingInput = new TextEncoder().encode(`${header}.${payload}`);
    const signature = new Uint8Array(
      await crypto.subtle.sign("Ed25519", keyPair.privateKey, signingInput),
    );
    return `${header}.${payload}.${toBase64Url(signature)}`;
  }

  return {
    issuer,
    jwksUrl: `${issuer}/.well-known/jwks.json`,
    jwksJson,
    publicJwkJson,
    signAccessToken,
    async stop(): Promise<void> {
      await server.stop(true);
    },
  };
}

async function createSignedPresenceHarness(): Promise<SignedControlHarness> {
  const audience = "https://relay.smoke.invalid";
  let clockMs = Date.now();
  const storageValues = new Map<string, unknown>();
  let bindingInstance: PresenceBindingDurableObject | null = null;

  const controllerKeys = (await crypto.subtle.generateKey("Ed25519", true, [
    "sign",
    "verify",
  ])) as CryptoKeyPair;
  const controllerPublicKeyB64 = Buffer.from(
    await crypto.subtle.exportKey("raw", controllerKeys.publicKey),
  ).toString("base64");

  const doId = { toString: () => SAMPLE_CONN_A } as never;

  const memoryStorage = (values: Map<string, unknown>) => ({
    get: async <T>(key: string) => structuredClone(values.get(key)) as T | undefined,
    put: async (key: string, value: unknown) => {
      values.set(key, structuredClone(value));
    },
    delete: async (key: string) => values.delete(key),
  });
  const doState = {
    id: doId,
    blockConcurrencyWhile: async <T>(callback: () => Promise<T>) => await callback(),
    storage: {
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
    },
  } as unknown as ConstructorParameters<typeof PresenceBindingDurableObject>[0];

  const noopDoNamespace = {
    idFromName: () => doId,
    idFromString: () => doId,
    newUniqueId: () => doId,
    get: () => ({
      fetch: async () => new Response(null, { status: 204 }),
    }),
  } as unknown as RelayEnv["PEER_RELAY_DO"];

  const env: RelayEnv = {
    APP_ENV: "local",
    PRESENCE_AUDIENCE: audience,
    PRESENCE_CONTROLLERS: JSON.stringify({
      controllerSmoke: {
        public_key: controllerPublicKeyB64,
        cert_sha256: CERT_SHA256,
        users: [OWNER_A],
      },
    }),
    PEER_RELAY_DO: noopDoNamespace,
    CONNECTION_GATEWAY_DO: noopDoNamespace,
    PRESENCE_BINDING_DO: {
      idFromName: () => doId,
      idFromString: () => doId,
      newUniqueId: () => doId,
      get: () => ({
        fetch: async (incoming: Request | string) => {
          if (!bindingInstance) {
            bindingInstance = new PresenceBindingDurableObject(doState, env, () => clockMs);
          }
          return bindingInstance.fetch(
            typeof incoming === "string" ? new Request(incoming) : incoming,
          );
        },
      }),
    },
  };

  async function sendSignedControl(body: Record<string, unknown>): Promise<Response> {
    const text = JSON.stringify(body);
    const encoded = new TextEncoder().encode(text);
    const digestHex = Buffer.from(await crypto.subtle.digest("SHA-256", encoded)).toString("hex");
    const transcript = new TextEncoder().encode(
      `POST\n/control/presence\n${audience}\n${digestHex}`,
    );
    const sig = await crypto.subtle.sign("Ed25519", controllerKeys.privateKey, transcript);

    const request = new Request(`${audience}/control/presence`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-relay-signature": Buffer.from(sig).toString("base64"),
      },
      body: text,
    });
    Object.defineProperty(request, "cf", {
      value: {
        tlsClientAuth: {
          certPresented: "1",
          certVerified: "SUCCESS",
          certRevoked: "0",
          certFingerprintSHA256: CERT_SHA256,
        },
      },
    });
    return await controlPresence(request, env, () => clockMs);
  }

  const registered = await sendSignedControl({
    version: 1,
    action: "register",
    controller_id: "controllerSmoke",
    user_id: OWNER_A,
    connection_id: SAMPLE_CONN_A,
    receiver: "b".repeat(64),
    peer: "c".repeat(64),
    epoch: "epoch-smoke-0123456789",
    relay_session: "d".repeat(64),
    generation: 1,
    issued_at: clockMs,
    expires_at: clockMs + 90_000,
    nonce: crypto.randomUUID(),
    audience,
  });
  if (registered.status !== 204) throw new Error("Smoke owner registration failed");

  return {
    env,
    audience,
    advanceClock(ms: number) {
      clockMs += ms;
    },
    now: () => clockMs,
    restoreBinding() {
      bindingInstance = new PresenceBindingDurableObject(doState, env, () => clockMs);
    },
    sendSignedControl,
  };
}

async function postJsonRpc(
  url: string,
  body: Record<string, unknown>,
  headers: Readonly<Record<string, string>> = {},
): Promise<{ status: number; headers: Headers; json: Record<string, unknown> }> {
  const response = await fetch(url, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...headers,
    },
    body: JSON.stringify(body),
  });
  const json = (await response.json()) as Record<string, unknown>;
  return { status: response.status, headers: response.headers, json };
}

export async function runCompanionLocalSmoke(
  options: CompanionLocalSmokeOptions = {},
): Promise<CompanionLocalSmokeReport> {
  const repoRoot = resolve(options.repoRoot ?? resolve(import.meta.dir, "../../.."));
  const pluginManifestPath = resolve(repoRoot, "plugins/grok-bitwarden/.cursor-plugin/plugin.json");
  const pluginManifestRaw = readFileSync(pluginManifestPath, "utf8");
  const pluginManifest = JSON.parse(pluginManifestRaw) as {
    name: string;
    version: string;
    qualificationStatus: string;
  };
  const pluginManifestSha256 = createHash("sha256").update(pluginManifestRaw, "utf8").digest("hex");

  const idp = await createStubOauthIdp();
  const presenceHarness = await createSignedPresenceHarness();
  const idempotencyDo = createFakeIdempotencyDoNamespace();

  const revokedTokens = new Set<string>();
  const trustedTokens = new Set<string>();
  let revokeOnNextRead = false;
  let clockSeconds = Math.floor(Date.now() / 1_000);

  const cancelledWaits = new Set<string>();
  const requestRecords = new Map<
    string,
    {
      readonly ownerId: string;
      readonly connectionId: string;
      readonly expiresAt: string;
      readonly submissionState: "none" | "submitted_unverified_signin" | "unknown";
      readonly deliveryState: "pending" | "delivered" | "cancelled" | "expired" | "unknown";
      readonly approvalState: "pending" | "not_verified" | "denied" | "expired" | "unknown";
    }
  >([
    [
      SAMPLE_REQ_A1,
      {
        ownerId: OWNER_A,
        connectionId: SAMPLE_CONN_A,
        expiresAt: "2026-12-03T12:05:00Z",
        submissionState: "submitted_unverified_signin",
        deliveryState: "delivered",
        approvalState: "not_verified",
      },
    ],
    [
      SAMPLE_REQ_A2,
      {
        ownerId: OWNER_A,
        connectionId: SAMPLE_CONN_A,
        expiresAt: "2026-12-03T12:06:00Z",
        submissionState: "unknown",
        deliveryState: "pending",
        approvalState: "pending",
      },
    ],
  ]);

  const metadataPort: MetadataPort = {
    async getOwnedConnectionStatus(query) {
      if (revokeOnNextRead) {
        revokedTokens.add("revoke-midflight");
      }

      if (query.userId !== OWNER_A) {
        return {
          ok: true,
          data: {
            track: "track2_public_mcp_companion",
            guidanceOnly: false,
            nativeAutofillAvailable: false,
            source: "ap_relay_projection",
            sampledAt: "2026-12-03T12:00:00Z",
            expiresAt: null,
            freshness: "unknown",
            state: "unpaired",
            userClientOnline: null,
            pausedUntil: null,
            capabilities: { nativeFill: false, metadataDiscovery: false },
            safeNextActions: ["No Bitwarden companion connection is paired for this account."],
          },
        };
      }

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
          safeNextActions: [
            "Native browser autofill requires Track 1 native provider approval in Bitwarden.",
          ],
        },
      };
    },

    async getMetadataDiagnostics(query): Promise<MetadataPortResult<MetadataDiagnosticsResult>> {
      const targetId = query.requestId ?? SAMPLE_REQ_A1;
      const record = requestRecords.get(targetId);

      if (!record || record.ownerId !== query.userId) {
        return {
          ok: false,
          error: {
            code: "NOT_FOUND",
            message: "No owned metadata request matched the caller.",
            isSafeToRetry: false,
            nextAction: "none",
          },
        };
      }

      const diagRes = await presenceHarness.sendSignedControl({
        version: 1,
        action: "guard_diagnostics",
        controller_id: "controllerSmoke",
        user_id: OWNER_A,
        connection_id: SAMPLE_CONN_A,
        issued_at: presenceHarness.now(),
        nonce: crypto.randomUUID(),
        audience: presenceHarness.audience,
      });
      const guardDiag = (await diagRes.json()) as GuardDiagnosticsResult;
      const waitCancelled = cancelledWaits.has(targetId);

      return {
        ok: true,
        data: {
          track: "track2_public_mcp_companion",
          guidanceOnly: false,
          nativeAutofillAvailable: false,
          source: "ap_relay_projection",
          sampledAt: "2026-12-03T12:00:00Z",
          expiresAt: record.expiresAt,
          freshness: "live",
          requestId: targetId,
          connectionId: record.connectionId,
          deliveryState: waitCancelled ? "cancelled" : record.deliveryState,
          approvalState: record.approvalState,
          submissionState: record.submissionState,
          killSwitchActive: guardDiag.killSwitch.active,
          quietHoursActive: guardDiag.quietHours.enabled,
          safeNextActions: ["Form submission does not confirm sign-in; check page state."],
        },
      };
    },

    async cancelMetadataWait(command): Promise<MetadataPortResult<CancelMetadataWaitResult>> {
      const record = requestRecords.get(command.requestId);
      if (!record || record.ownerId !== command.userId) {
        return {
          ok: false,
          error: {
            code: "NOT_FOUND",
            message: "No owned metadata request matched the cancellation handle.",
            isSafeToRetry: false,
            nextAction: "none",
          },
        };
      }

      cancelledWaits.add(command.requestId);
      const hasPriorSubmission =
        record.submissionState === "submitted_unverified_signin" ||
        record.submissionState === "unknown";

      return {
        ok: true,
        data: {
          track: "track2_public_mcp_companion",
          guidanceOnly: false,
          nativeAutofillAvailable: false,
          source: "ap_relay_projection",
          requestId: command.requestId,
          waitCancelled: true,
          nativeEffectRetracted: false,
          priorSubmissionRetained: hasPriorSubmission,
          state: "wait_cancelled",
          safeNextActions: [
            "Companion metadata wait cancelled without retracting prior submission state.",
          ],
        },
      };
    },
  };

  let mcpUrl = "";
  const tokenVerifier: TokenVerifier = {
    async verify(token, opts) {
      const verified = await verifyJwtAccessToken(token, {
        issuer: opts.issuer,
        resourceOrigin: opts.resourceOrigin,
        nowSeconds: opts.nowSeconds,
        publicKeyJwkJson: idp.jwksJson,
      });

      if (!verified.ok) {
        return verified;
      }

      if (verified.context.tokenId && revokedTokens.has(verified.context.tokenId)) {
        return {
          ok: false,
          status: 401,
          error: "invalid_token",
          message: "Token has been revoked.",
        };
      }

      const context: AuthContext =
        verified.context.tokenId && trustedTokens.has(verified.context.tokenId)
          ? { ...verified.context, trustedContext: TRUSTED_CONTEXT_A }
          : verified.context;

      return { ok: true, context };
    },
    async recheck(context, nowSeconds) {
      if (nowSeconds >= context.expiresAt) {
        return {
          ok: false,
          status: 401,
          error: "invalid_token",
          message: "Token expired before metadata publication.",
        };
      }

      if (context.tokenId && revokedTokens.has(context.tokenId)) {
        return {
          ok: false,
          status: 401,
          error: "invalid_token",
          message: "Token revoked during metadata read.",
        };
      }

      return { ok: true, context };
    },
  };

  let workerEnv!: McpPluginEnv;
  const mcpServer = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(request) {
      return mcpWorker.fetch(request, workerEnv);
    },
  });
  mcpUrl = `http://127.0.0.1:${mcpServer.port}`;
  workerEnv = {
    APP_ENV: "local",
    MCP_OAUTH_ISSUER: idp.issuer,
    MCP_RESOURCE_ORIGIN: mcpUrl,
    MCP_OAUTH_PUBLIC_KEY_JWK: idp.jwksJson,
    MCP_OAUTH_JWKS_URL: idp.jwksUrl,
    MCP_IDEMPOTENCY_DO: idempotencyDo,
    metadataPort,
    tokenVerifier,
  };

  const localAdapterToken = "smoke-local-adapter-private-bearer-0123456789";
  const localAdapter = startLocalMetadataAdapter({
    enabled: true,
    host: "127.0.0.1",
    port: 0,
    token: localAdapterToken,
    ownerId: OWNER_A,
    metadataPort,
    trustedContext: TRUSTED_CONTEXT_A,
  });

  const scenarios: CompanionSmokeCheckOutcome[] = [];
  const generatedTokens: string[] = [];

  try {
    // 1. Live mcp:doctor verification against running /mcp + /health + plugins/grok-bitwarden
    const doctorReport = await runMcpDoctor(
      {
        endpoint: `${mcpUrl}/mcp?client=grokbot`,
        localAdapter: true,
      },
      {
        repoRoot,
        env: {
          MCP_OAUTH_ISSUER: "https://auth.grokbot-bitwarden.example",
          MCP_RESOURCE_ORIGIN: "https://mcp.grokbot-bitwarden.example",
          MCP_OAUTH_PUBLIC_KEY_JWK: idp.publicJwkJson,
          MCP_LOCAL_ADAPTER_ENABLED: "true",
          MCP_LOCAL_ADAPTER_HOST: "127.0.0.1",
          MCP_LOCAL_ADAPTER_PORT: String(localAdapter.port),
          MCP_LOCAL_ADAPTER_TOKEN: localAdapterToken,
          MCP_LOCAL_ADAPTER_OWNER_ID: OWNER_A,
        },
        probeEndpoint: defaultProbeEndpoint,
      },
    );
    scenarios.push({
      id: "T-GCI-01/13",
      title: "mcp:doctor live /mcp probe & plugin bundle lockstep",
      passed: doctorReport.ok && doctorReport.summary.failed === 0,
      detail: `passed=${doctorReport.summary.passed}, failed=${doctorReport.summary.failed}`,
    });

    // 2. initialize + unauthenticated tools/list
    const initRes = await postJsonRpc(`${mcpUrl}/mcp?client=grokbot`, {
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: { protocolVersion: "2026-07-28", capabilities: {} },
    });
    const initResult = initRes.json.result as {
      protocolVersion: string;
      instructions: string;
    };
    const unauthList = await postJsonRpc(`${mcpUrl}/mcp`, {
      jsonrpc: "2.0",
      id: 2,
      method: "tools/list",
    });
    const publicTools = (
      (unauthList.json.result as { tools: Array<{ name: string }> }).tools ?? []
    ).map((t) => t.name);
    scenarios.push({
      id: "T-GCI-08",
      title: "initialize protocol negotiation & 7-tool unauthenticated surface",
      passed:
        initRes.status === 200 &&
        initRes.headers.get("cache-control") === "no-store" &&
        initRes.headers.get("x-content-type-options") === "nosniff" &&
        initResult.protocolVersion === "2026-07-28" &&
        initResult.instructions.includes("Track 2") &&
        publicTools.length === 7,
      detail: `protocolVersion=${initResult.protocolVersion}, publicTools=${publicTools.join(",")}`,
    });

    // 3. Mint EdDSA OAuth tokens from stub IdP
    trustedTokens.add("tok-a-trusted");
    const tokenAOauthOnly = await idp.signAccessToken({
      iss: idp.issuer,
      aud: mcpUrl,
      sub: OWNER_A,
      scope: "companion:status:read companion:wait:cancel",
      exp: clockSeconds + 300,
      jti: "tok-a-oauth-only",
    });
    const tokenATrusted = await idp.signAccessToken({
      iss: idp.issuer,
      aud: mcpUrl,
      sub: OWNER_A,
      scope: "companion:status:read companion:wait:cancel",
      exp: clockSeconds + 300,
      jti: "tok-a-trusted",
    });
    const tokenAReadOnly = await idp.signAccessToken({
      iss: idp.issuer,
      aud: mcpUrl,
      sub: OWNER_A,
      scope: "companion:status:read",
      exp: clockSeconds + 300,
      jti: "tok-a-readonly",
    });
    const tokenARevokeMidflight = await idp.signAccessToken({
      iss: idp.issuer,
      aud: mcpUrl,
      sub: OWNER_A,
      scope: "companion:status:read",
      exp: clockSeconds + 300,
      jti: "revoke-midflight",
    });
    const tokenB = await idp.signAccessToken({
      iss: idp.issuer,
      aud: mcpUrl,
      sub: OWNER_B,
      scope: "companion:status:read companion:wait:cancel",
      exp: clockSeconds + 300,
      jti: "tok-b-trusted",
    });
    trustedTokens.add("tok-b-trusted");
    generatedTokens.push(
      tokenAOauthOnly,
      tokenATrusted,
      tokenAReadOnly,
      tokenARevokeMidflight,
      tokenB,
    );

    // 4. Authenticated tools/list (10 tools with annotations) & 401/403 + post-await recheck
    const authList = await postJsonRpc(
      `${mcpUrl}/mcp`,
      { jsonrpc: "2.0", id: 3, method: "tools/list" },
      { authorization: `Bearer ${tokenATrusted}` },
    );
    const authenticatedTools = (
      (authList.json.result as { tools: Array<{ name: string; annotations?: unknown }> }).tools ??
      []
    ).map((t) => t.name);

    const unauthOwned = await postJsonRpc(`${mcpUrl}/mcp`, {
      jsonrpc: "2.0",
      id: 4,
      method: "tools/call",
      params: { name: "bitwarden_owned_connection_status", arguments: {} },
    });
    const insufficientScope = await postJsonRpc(
      `${mcpUrl}/mcp`,
      {
        jsonrpc: "2.0",
        id: 5,
        method: "tools/call",
        params: {
          name: "bitwarden_cancel_metadata_wait",
          arguments: { requestId: SAMPLE_REQ_A1 },
        },
      },
      { authorization: `Bearer ${tokenAReadOnly}` },
    );

    revokeOnNextRead = true;
    const midflightRevoked = await postJsonRpc(
      `${mcpUrl}/mcp`,
      {
        jsonrpc: "2.0",
        id: 6,
        method: "tools/call",
        params: { name: "bitwarden_owned_connection_status", arguments: {} },
      },
      { authorization: `Bearer ${tokenARevokeMidflight}` },
    );
    revokeOnNextRead = false;

    const authChecksPassed =
      authenticatedTools.length === 10 &&
      unauthOwned.status === 401 &&
      Boolean(unauthOwned.headers.get("www-authenticate")) &&
      insufficientScope.status === 403 &&
      (insufficientScope.headers.get("www-authenticate") ?? "").includes("insufficient_scope") &&
      midflightRevoked.status === 401;
    scenarios.push({
      id: "T-GCI-02",
      title: "401/403 WWW-Authenticate & post-await revocation recheck",
      passed: authChecksPassed,
      detail: `authenticatedTools=${authenticatedTools.length}, unauth=${unauthOwned.status}, scope=${insufficientScope.status}, postAwait=${midflightRevoked.status}`,
    });

    // 5. Two-tier trust & two-owner isolation (T-GCI-03)
    const tier1Status = await postJsonRpc(
      `${mcpUrl}/mcp`,
      {
        jsonrpc: "2.0",
        id: 7,
        method: "tools/call",
        params: { name: "bitwarden_owned_connection_status", arguments: {} },
      },
      { authorization: `Bearer ${tokenAOauthOnly}` },
    );
    const tier2MissingCtx = await postJsonRpc(
      `${mcpUrl}/mcp`,
      {
        jsonrpc: "2.0",
        id: 8,
        method: "tools/call",
        params: {
          name: "bitwarden_metadata_diagnostics",
          arguments: { requestId: SAMPLE_REQ_A1 },
          _meta: { trustedContext: TRUSTED_CONTEXT_A },
        },
      },
      { authorization: `Bearer ${tokenAOauthOnly}` },
    );
    const tier2Trusted = await postJsonRpc(
      `${mcpUrl}/mcp`,
      {
        jsonrpc: "2.0",
        id: 9,
        method: "tools/call",
        params: {
          name: "bitwarden_metadata_diagnostics",
          arguments: { requestId: SAMPLE_REQ_A1 },
        },
      },
      { authorization: `Bearer ${tokenATrusted}` },
    );
    const tier2ForeignOwner = await postJsonRpc(
      `${mcpUrl}/mcp`,
      {
        jsonrpc: "2.0",
        id: 10,
        method: "tools/call",
        params: {
          name: "bitwarden_metadata_diagnostics",
          arguments: { requestId: SAMPLE_REQ_A1 },
        },
      },
      { authorization: `Bearer ${tokenB}` },
    );

    const tier1Payload = (tier1Status.json.result as { structuredContent: Record<string, unknown> })
      .structuredContent;
    const missingCtxErr = tier2MissingCtx.json.result as {
      isError: boolean;
      structuredContent: { error: { code: string } };
    };
    const trustedDiagPayload = (
      tier2Trusted.json.result as { structuredContent: Record<string, unknown> }
    ).structuredContent;
    const foreignOwnerErr = tier2ForeignOwner.json.result as {
      isError: boolean;
      structuredContent: { error: { code: string } };
    };

    const trustAndOwnerPassed =
      tier1Payload.state === "paired" &&
      tier1Payload.nativeAutofillAvailable === false &&
      missingCtxErr.isError === true &&
      missingCtxErr.structuredContent.error.code === "MISSING_TRUSTED_CONTEXT" &&
      trustedDiagPayload.submissionState === "submitted_unverified_signin" &&
      foreignOwnerErr.isError === true &&
      foreignOwnerErr.structuredContent.error.code === "NOT_FOUND";
    scenarios.push({
      id: "T-GCI-03",
      title: "Two-tier trust (MISSING_TRUSTED_CONTEXT) & cross-owner isolation",
      passed: trustAndOwnerPassed,
      detail: `tier1=${String(tier1Payload.state)}, missingCtx=${missingCtxErr.structuredContent.error.code}, foreign=${foreignOwnerErr.structuredContent.error.code}`,
    });

    // 6. Native operation refusal (T-GCI-05)
    const nativeToolNames = [
      "RequestBitwardenLogins",
      "FillCredential",
      "SearchBitwardenItems",
      "RequestBitwardenSaveLogin",
    ];
    let allNativeForbidden = true;
    for (const nativeTool of nativeToolNames) {
      const res = await postJsonRpc(
        `${mcpUrl}/mcp`,
        {
          jsonrpc: "2.0",
          id: 11,
          method: "tools/call",
          params: { name: nativeTool, arguments: {} },
        },
        { authorization: `Bearer ${tokenATrusted}` },
      );
      const result = res.json.result as {
        isError?: boolean;
        structuredContent?: { error?: { code?: string; isSafeToRetry?: boolean } };
      };
      if (
        result.isError !== true ||
        result.structuredContent?.error?.code !== "NATIVE_OPERATION_FORBIDDEN" ||
        result.structuredContent?.error?.isSafeToRetry !== false
      ) {
        allNativeForbidden = false;
      }
    }
    scenarios.push({
      id: "T-GCI-05",
      title: "Unconditional NATIVE_OPERATION_FORBIDDEN refusal on Track 2",
      passed: allNativeForbidden,
      detail: `tested=${nativeToolNames.join(",")}`,
    });

    // 7. Cancel metadata wait preserving SUBMISSION_UNKNOWN & expiry + idempotency conflict (T-GCI-09/10/12)
    const cancelFirst = await postJsonRpc(
      `${mcpUrl}/mcp`,
      {
        jsonrpc: "2.0",
        id: 12,
        method: "tools/call",
        params: {
          name: "bitwarden_cancel_metadata_wait",
          arguments: {
            requestId: SAMPLE_REQ_A1,
            idempotency_key: "smoke-cancel-key-1",
          },
        },
      },
      { authorization: `Bearer ${tokenATrusted}` },
    );
    const cancelConflict = await postJsonRpc(
      `${mcpUrl}/mcp`,
      {
        jsonrpc: "2.0",
        id: 13,
        method: "tools/call",
        params: {
          name: "bitwarden_cancel_metadata_wait",
          arguments: {
            requestId: SAMPLE_REQ_A2,
            idempotency_key: "smoke-cancel-key-1",
          },
        },
      },
      { authorization: `Bearer ${tokenATrusted}` },
    );
    const diagAfterCancel = await postJsonRpc(
      `${mcpUrl}/mcp`,
      {
        jsonrpc: "2.0",
        id: 14,
        method: "tools/call",
        params: {
          name: "bitwarden_metadata_diagnostics",
          arguments: { requestId: SAMPLE_REQ_A1 },
        },
      },
      { authorization: `Bearer ${tokenATrusted}` },
    );

    const cancelPayload = (
      cancelFirst.json.result as { structuredContent: Record<string, unknown> }
    ).structuredContent;
    const conflictErr = cancelConflict.json.result as {
      isError: boolean;
      structuredContent: { error: { code: string; isSafeToRetry: boolean } };
    };
    const diagAfterPayload = (
      diagAfterCancel.json.result as { structuredContent: Record<string, unknown> }
    ).structuredContent;

    const cancelAndIdemPassed =
      cancelPayload.waitCancelled === true &&
      cancelPayload.nativeEffectRetracted === false &&
      cancelPayload.priorSubmissionRetained === true &&
      conflictErr.isError === true &&
      conflictErr.structuredContent.error.code === "IDEMPOTENCY_CONFLICT" &&
      conflictErr.structuredContent.error.isSafeToRetry === false &&
      diagAfterPayload.submissionState === "submitted_unverified_signin" &&
      diagAfterPayload.expiresAt === "2026-12-03T12:05:00Z";
    scenarios.push({
      id: "T-GCI-09/10/12",
      title: "Wait cancellation preserves SUBMISSION_UNKNOWN/expiry & rejects idempotency conflict",
      passed: cancelAndIdemPassed,
      detail: `waitCancelled=${String(cancelPayload.waitCancelled)}, conflict=${conflictErr.structuredContent.error.code}`,
    });

    // 8. Loopback-only local metadata adapter check (T-GCI-04)
    const localUnauth = await fetch(`${localAdapter.url}/health`);
    const localBadHost = await fetch(`${localAdapter.url}/health`, {
      headers: {
        host: "evil.example:8788",
        authorization: `Bearer ${localAdapterToken}`,
      },
    });
    const localStatus = await postJsonRpc(
      `${localAdapter.url}/mcp?client=local-dev`,
      {
        jsonrpc: "2.0",
        id: 15,
        method: "tools/call",
        params: { name: "bitwarden_owned_connection_status", arguments: {} },
      },
      { authorization: `Bearer ${localAdapterToken}` },
    );
    const localAdapterPassed =
      localUnauth.status === 401 &&
      localBadHost.status === 403 &&
      localStatus.status === 200 &&
      (localStatus.json.result as { structuredContent: { state: string } }).structuredContent
        .state === "paired";
    scenarios.push({
      id: "T-GCI-04",
      title: "Loopback-only local metadata adapter bearer & Host guards",
      passed: localAdapterPassed,
      detail: `unauth=${localUnauth.status}, badHost=${localBadHost.status}, mcp=${localStatus.status}`,
    });

    // 9. PresenceBindingDurableObject guard lifecycle via signed controlPresence (T-GCI-09/12)
    const baseControl = () => ({
      version: 1,
      controller_id: "controllerSmoke",
      user_id: OWNER_A,
      connection_id: SAMPLE_CONN_A,
      issued_at: presenceHarness.now(),
      nonce: crypto.randomUUID(),
      audience: presenceHarness.audience,
    });
    const makeIntent = (targetOrigin: string): RequestIntent => ({
      user_id: OWNER_A,
      connection_id: SAMPLE_CONN_A,
      conversation_id: TRUSTED_CONTEXT_A.conversationId,
      agent_id: TRUSTED_CONTEXT_A.agentId,
      browser_id: TRUSTED_CONTEXT_A.browserId,
      operation: "fill_login",
      target_origin: targetOrigin,
      item_ref_or_query_hash: "bwi_01ARZ3NDEKTSV4RRFFQ69G5FAV",
    });

    // Register presence lease, then test denial backoff, loop guard, quiet hours, kill switch across 90s expiry
    const presenceCmd: PresenceCommand = {
      version: 1,
      action: "register",
      controller_id: "controllerSmoke",
      user_id: OWNER_A,
      connection_id: SAMPLE_CONN_A,
      receiver: "b".repeat(64),
      peer: "c".repeat(64),
      epoch: "epoch-smoke-0123456789",
      relay_session: "d".repeat(64),
      generation: 1,
      issued_at: presenceHarness.now(),
      expires_at: presenceHarness.now() + 90_000,
      nonce: crypto.randomUUID(),
      audience: presenceHarness.audience,
    };
    const registerRes = await presenceHarness.sendSignedControl({ ...presenceCmd });

    const parseGuardJson = async <T>(resPromise: Promise<Response>): Promise<T> => {
      const res = await resPromise;
      if (!res.ok) {
        throw new Error(`Signed controlPresence call failed with HTTP ${res.status}`);
      }
      return (await res.json()) as T;
    };

    const denialIntent = makeIntent("https://bank.smoke.invalid");
    await parseGuardJson<GuardCheckResult>(
      presenceHarness.sendSignedControl({
        ...baseControl(),
        action: "guard_check",
        request_id: "smoke-req-deny",
        intent: denialIntent,
      }),
    );
    const denyOutcome = await parseGuardJson<GuardOutcomeResult>(
      presenceHarness.sendSignedControl({
        ...baseControl(),
        action: "guard_outcome",
        request_id: "smoke-req-deny",
        outcome: "denied",
      }),
    );

    const backoffBlocked = await parseGuardJson<GuardCheckResult>(
      presenceHarness.sendSignedControl({
        ...baseControl(),
        action: "guard_check",
        request_id: "smoke-req-backoff",
        intent: denialIntent,
      }),
    );

    const loopIntent = makeIntent("https://loop.smoke.invalid");
    for (let i = 1; i <= 5; i += 1) {
      await parseGuardJson<GuardCheckResult>(
        presenceHarness.sendSignedControl({
          ...baseControl(),
          action: "guard_check",
          request_id: `smoke-loop-${i}`,
          intent: loopIntent,
        }),
      );
    }
    const loopBlocked = await parseGuardJson<GuardCheckResult>(
      presenceHarness.sendSignedControl({
        ...baseControl(),
        action: "guard_check",
        request_id: "smoke-loop-6",
        intent: loopIntent,
      }),
    );

    // Advance past 90s lease expiry, restore DO, enable midnight-wrapping quiet hours -> QUIET_HOURS_ACTIVE
    presenceHarness.advanceClock(95_000);
    presenceHarness.restoreBinding();
    const quietDate = new Date(presenceHarness.now());
    quietDate.setUTCHours(23, 30, 0, 0);
    if (quietDate.getTime() < presenceHarness.now()) {
      quietDate.setUTCDate(quietDate.getUTCDate() + 1);
    }
    presenceHarness.advanceClock(quietDate.getTime() - presenceHarness.now());
    const quietPolicyRes = await parseGuardJson<GuardPolicyResult>(
      presenceHarness.sendSignedControl({
        ...baseControl(),
        action: "guard_policy",
        quietHours: { enabled: true, startMinutesUtc: 1320, endMinutesUtc: 360 },
      }),
    );
    const quietBlocked = await parseGuardJson<GuardCheckResult>(
      presenceHarness.sendSignedControl({
        ...baseControl(),
        action: "guard_check",
        request_id: "smoke-quiet",
        intent: makeIntent("https://quiet.smoke.invalid"),
      }),
    );

    // Enable kill switch -> KILL_SWITCH_ACTIVE
    await parseGuardJson<GuardPolicyResult>(
      presenceHarness.sendSignedControl({
        ...baseControl(),
        action: "guard_policy",
        killSwitch: { active: true, reason: "smoke_stop" },
      }),
    );
    const killBlocked = await parseGuardJson<GuardCheckResult>(
      presenceHarness.sendSignedControl({
        ...baseControl(),
        action: "guard_check",
        request_id: "smoke-kill",
        intent: makeIntent("https://kill.smoke.invalid"),
      }),
    );

    const doGuardsPassed =
      registerRes.status === 204 &&
      denyOutcome.backoff?.consecutiveDenials === 1 &&
      backoffBlocked.code === "RATE_LIMITED" &&
      backoffBlocked.isSafeToRetry === true &&
      isSafeToRetryForError("RATE_LIMITED") === true &&
      loopBlocked.code === "LOOP_GUARD_TRIGGERED" &&
      loopBlocked.isSafeToRetry === false &&
      quietPolicyRes.quietHours.enabled === true &&
      quietBlocked.code === "QUIET_HOURS_ACTIVE" &&
      quietBlocked.isSafeToRetry === false &&
      killBlocked.code === "KILL_SWITCH_ACTIVE" &&
      killBlocked.isSafeToRetry === false;
    scenarios.push({
      id: "T-GCI-09/DO",
      title: "PresenceBindingDO loop guard, post-denial backoff, quiet hours & kill switch",
      passed: doGuardsPassed,
      detail: `backoff=${backoffBlocked.code}, loop=${loopBlocked.code}, quiet=${quietBlocked.code}, kill=${killBlocked.code}`,
    });

    // 10. Zero secret leakage assertion across entire report
    const preReport = {
      ok: doctorReport.ok && scenarios.every((s) => s.passed),
      track: "track2_public_mcp_companion" as const,
      profile: "local_e2e_companion_smoke" as const,
      generatedAt: new Date().toISOString(),
      pluginName: pluginManifest.name,
      pluginVersion: pluginManifest.version,
      pluginQualificationStatus: pluginManifest.qualificationStatus,
      pluginManifestSha256,
      nativeProviderFlagDefaultOff: true as const,
      nativeAutofillAvailable: false as const,
      testedProtocolVersion: initResult.protocolVersion,
      publicTools,
      authenticatedTools,
      doctorReport,
      scenarios,
      securityInvariants: {
        zeroSecretLeakage: true,
        unauthenticatedToolsRestricted: publicTools.length === 7,
        nativeOperationsForbidden: allNativeForbidden,
        postAwaitAuthRecheckEnforced: midflightRevoked.status === 401,
        trustedContextRequiredForTier2:
          missingCtxErr.structuredContent.error.code === "MISSING_TRUSTED_CONTEXT",
        idempotencyConflictRejected:
          conflictErr.structuredContent.error.code === "IDEMPOTENCY_CONFLICT",
        loopbackOnlyLocalAdapter: localAdapterPassed,
        doFatigueGuardsVerified: doGuardsPassed,
      },
      liveGrokAccountGates: [
        "Pending operator execution: live Grok Bot connector installation & OAuth 2.1 PKCE consent on hosted staging/production /mcp",
        "Pending external Track 1 Gates A-C (#166, #167, external production KMS, NV-01..04): native autofill remains disabled",
      ],
    };

    const serialized = JSON.stringify(preReport);
    const leaked =
      redactLeakedTokens(serialized, { connectCardActive: true }).matched ||
      serialized.includes(localAdapterToken) ||
      generatedTokens.some((tok) => serialized.includes(tok));

    return {
      ...preReport,
      ok: preReport.ok && !leaked,
      securityInvariants: {
        ...preReport.securityInvariants,
        zeroSecretLeakage: !leaked,
      },
    };
  } finally {
    await localAdapter.stop();
    await mcpServer.stop(true);
    await idp.stop();
  }
}
