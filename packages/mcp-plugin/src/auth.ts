import type { McpPluginEnv, TrustedNativeContext } from "./metadata-port.ts";

export const MCP_COMPANION_SCOPES = ["companion:status:read", "companion:wait:cancel"] as const;
export type McpCompanionScope = (typeof MCP_COMPANION_SCOPES)[number] | "companion:fill:request";

export interface AuthContext {
  readonly authenticated: true;
  readonly userId: string;
  readonly scopes: ReadonlySet<string>;
  readonly issuedAt: number | null;
  readonly expiresAt: number;
  readonly tokenId?: string;
  readonly trustedContext?: TrustedNativeContext;
}

export type TokenVerifierResult =
  | { readonly ok: true; readonly context: AuthContext }
  | {
      readonly ok: false;
      readonly status: 401 | 403;
      readonly error: "invalid_token" | "insufficient_scope";
      readonly message: string;
      readonly requiredScope?: string;
    };

export interface TokenVerifier {
  verify(
    token: string,
    options: {
      readonly issuer: string;
      readonly resourceOrigin: string;
      readonly nowSeconds: number;
    },
  ): Promise<TokenVerifierResult>;
  recheck?(context: AuthContext, nowSeconds: number): Promise<TokenVerifierResult>;
}

export type AuthIngressResult =
  | { readonly present: false; readonly authenticated: false }
  | { readonly present: true; readonly authenticated: true; readonly context: AuthContext }
  | {
      readonly present: true;
      readonly authenticated: false;
      readonly status: 401 | 403;
      readonly error: "invalid_token" | "insufficient_scope";
      readonly message: string;
      readonly requiredScope?: string;
    };

export interface ProtectedResourceMetadata {
  readonly resource: string | null;
  readonly authorization_servers: ReadonlyArray<string>;
  readonly bearer_methods_supported: ReadonlyArray<"header">;
  readonly scopes_supported: ReadonlyArray<string>;
  readonly configured: boolean;
}

const DISALLOWED_QUERY_AUTH_PARAMS = new Set<string>([
  "token",
  "access_token",
  "bearer",
  "code",
  "secret",
  "auth",
]);

const BEARER_HEADER_RE = /^Bearer ([A-Za-z0-9\-._~+/]+=*)$/;
const CONTROL_OR_SPACE_RE = /[\s\p{Cc}\p{Cf}]/u;
const SUPPORTED_JWT_ALGS = new Set<string>(["EdDSA", "ES256", "RS256"]);
const PRIVATE_JWK_FIELDS = ["d", "p", "q", "dp", "dq", "qi", "oth"] as const;
const JWKS_CACHE_TTL_MS = 300_000;
const JWKS_CACHE_MAX_ENTRIES = 16;

interface JwksCacheEntry {
  readonly expiresAtMs: number;
  readonly keys: ReadonlyArray<Record<string, unknown>>;
}

const jwksCache = new Map<string, JwksCacheEntry>();

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isLoopbackHost(hostname: string): boolean {
  return (
    hostname === "127.0.0.1" ||
    hostname === "::1" ||
    hostname === "[::1]" ||
    hostname === "localhost"
  );
}

export function normalizeConfiguredResourceOrigin(raw: string | undefined): string | null {
  if (!raw || raw.trim().length === 0) {
    return null;
  }

  try {
    const parsed = new URL(raw.trim());

    if (
      parsed.username !== "" ||
      parsed.password !== "" ||
      parsed.search !== "" ||
      parsed.hash !== ""
    ) {
      return null;
    }

    if (parsed.pathname !== "" && parsed.pathname !== "/") {
      return null;
    }

    if (parsed.protocol === "https:") {
      return parsed.origin;
    }

    if (parsed.protocol === "http:" && isLoopbackHost(parsed.hostname)) {
      return parsed.origin;
    }

    return null;
  } catch {
    return null;
  }
}

export function normalizeConfiguredIssuer(raw: string | undefined): string | null {
  if (!raw || raw.trim().length === 0) {
    return null;
  }

  try {
    const trimmed = raw.trim();
    const parsed = new URL(trimmed);

    if (
      parsed.username !== "" ||
      parsed.password !== "" ||
      parsed.search !== "" ||
      parsed.hash !== ""
    ) {
      return null;
    }

    if (parsed.protocol === "https:") {
      return trimmed;
    }

    if (parsed.protocol === "http:" && isLoopbackHost(parsed.hostname)) {
      return trimmed;
    }

    return null;
  } catch {
    return null;
  }
}

export function isValidTrustedNativeContext(value: unknown): value is TrustedNativeContext {
  if (!isPlainObject(value)) {
    return false;
  }

  for (const field of ["conversationId", "agentId", "browserId"] as const) {
    const raw = value[field];
    if (
      typeof raw !== "string" ||
      raw.length === 0 ||
      raw.length > 128 ||
      CONTROL_OR_SPACE_RE.test(raw)
    ) {
      return false;
    }
  }

  return true;
}

export function buildProtectedResourceMetadata(env?: McpPluginEnv): ProtectedResourceMetadata {
  const resource = normalizeConfiguredResourceOrigin(env?.MCP_RESOURCE_ORIGIN);
  const issuer = normalizeConfiguredIssuer(env?.MCP_OAUTH_ISSUER);
  const configured = resource !== null && issuer !== null;

  return {
    resource,
    authorization_servers: issuer !== null ? [issuer] : [],
    bearer_methods_supported: ["header"],
    scopes_supported: [
      ...MCP_COMPANION_SCOPES,
      ...(env?.extensionFillPort ? ["companion:fill:request"] : []),
    ],
    configured,
  };
}

export function buildWwwAuthenticateHeader(
  env?: McpPluginEnv,
  options: {
    readonly error?: "invalid_token" | "insufficient_scope";
    readonly scope?: string;
  } = {},
): string {
  const resource = normalizeConfiguredResourceOrigin(env?.MCP_RESOURCE_ORIGIN);
  const resourceMetadataUrl =
    resource !== null
      ? `${resource}/.well-known/oauth-protected-resource`
      : "/.well-known/oauth-protected-resource";

  const parts = [`Bearer resource_metadata="${resourceMetadataUrl}"`];

  if (options.error) {
    parts.push(`error="${options.error}"`);
  }

  if (options.scope) {
    parts.push(`scope="${options.scope}"`);
  }

  return parts.join(", ");
}

export function parseBearerAuthorizationHeader(
  request: Request,
):
  | { readonly present: false }
  | { readonly present: true; readonly ok: true; readonly token: string }
  | { readonly present: true; readonly ok: false; readonly message: string } {
  const rawHeader = request.headers.get("authorization");

  if (rawHeader === null) {
    return { present: false };
  }

  const trimmed = rawHeader.trim();

  if (trimmed.length === 0 || trimmed.includes(",")) {
    return {
      present: true,
      ok: false,
      message: "Invalid or duplicate Authorization header.",
    };
  }

  const match = BEARER_HEADER_RE.exec(trimmed);

  if (!match || !match[1]) {
    return {
      present: true,
      ok: false,
      message: "Authorization header must use a single Bearer token.",
    };
  }

  return {
    present: true,
    ok: true,
    token: match[1],
  };
}

function decodeBase64UrlToBytes(input: string): Uint8Array<ArrayBuffer> | null {
  if (!/^[A-Za-z0-9_-]+$/.test(input)) {
    return null;
  }

  const padded = input + "=".repeat((4 - (input.length % 4)) % 4);
  const base64 = padded.replace(/-/g, "+").replace(/_/g, "/");

  try {
    const binary = atob(base64);
    const buffer = new ArrayBuffer(binary.length);
    const bytes = new Uint8Array(buffer);

    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }

    return bytes;
  } catch {
    return null;
  }
}

function decodeBase64UrlJson(input: string): unknown | null {
  const bytes = decodeBase64UrlToBytes(input);
  if (!bytes) {
    return null;
  }

  try {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

function parsePublicJwkList(rawJson: string): ReadonlyArray<Record<string, unknown>> | null {
  try {
    const parsed = JSON.parse(rawJson) as unknown;

    if (!isPlainObject(parsed)) {
      return null;
    }

    const candidates = Array.isArray(parsed.keys) ? parsed.keys : [parsed];
    const safeKeys: Record<string, unknown>[] = [];

    for (const candidate of candidates) {
      if (!isPlainObject(candidate) || typeof candidate.kty !== "string") {
        continue;
      }

      if (PRIVATE_JWK_FIELDS.some((field) => field in candidate)) {
        return null;
      }

      safeKeys.push(candidate);
    }

    return safeKeys.length > 0 ? safeKeys : null;
  } catch {
    return null;
  }
}

async function fetchJwksKeys(
  jwksUrl: string,
  nowMs: number,
  fetchImpl: typeof fetch,
): Promise<ReadonlyArray<Record<string, unknown>> | null> {
  const normalizedUrl = normalizeConfiguredIssuer(jwksUrl);
  if (normalizedUrl === null) {
    return null;
  }

  const cached = jwksCache.get(normalizedUrl);
  if (cached && cached.expiresAtMs > nowMs) {
    return cached.keys;
  }

  try {
    const response = await fetchImpl(normalizedUrl, {
      method: "GET",
      headers: { accept: "application/json" },
      signal: AbortSignal.timeout(5_000),
    });

    if (!response.ok) {
      return null;
    }

    const text = await response.text();
    if (text.length > 65_536) {
      return null;
    }

    const parsed = parsePublicJwkList(text);
    if (!parsed) {
      return null;
    }

    if (jwksCache.size >= JWKS_CACHE_MAX_ENTRIES) {
      const oldest = jwksCache.keys().next().value;
      if (oldest !== undefined) {
        jwksCache.delete(oldest);
      }
    }

    jwksCache.set(normalizedUrl, {
      expiresAtMs: nowMs + JWKS_CACHE_TTL_MS,
      keys: parsed,
    });

    return parsed;
  } catch {
    return null;
  }
}

async function verifyJwsSignatureWithJwk(
  alg: string,
  jwk: Record<string, unknown>,
  signingInput: Uint8Array<ArrayBuffer>,
  signature: Uint8Array<ArrayBuffer>,
): Promise<boolean> {
  try {
    if (jwk.use !== undefined && jwk.use !== "sig") {
      return false;
    }

    if (jwk.alg !== undefined && jwk.alg !== alg) {
      return false;
    }

    if (alg === "EdDSA") {
      if (jwk.kty !== "OKP" || jwk.crv !== "Ed25519") {
        return false;
      }

      const key = await crypto.subtle.importKey(
        "jwk",
        jwk as JsonWebKey,
        { name: "Ed25519" },
        false,
        ["verify"],
      );

      return await crypto.subtle.verify("Ed25519", key, signature, signingInput);
    }

    if (alg === "ES256") {
      if (jwk.kty !== "EC" || jwk.crv !== "P-256") {
        return false;
      }

      const key = await crypto.subtle.importKey(
        "jwk",
        jwk as JsonWebKey,
        { name: "ECDSA", namedCurve: "P-256" },
        false,
        ["verify"],
      );

      return await crypto.subtle.verify(
        { name: "ECDSA", hash: "SHA-256" },
        key,
        signature,
        signingInput,
      );
    }

    if (alg === "RS256") {
      if (jwk.kty !== "RSA") {
        return false;
      }

      const key = await crypto.subtle.importKey(
        "jwk",
        jwk as JsonWebKey,
        { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
        false,
        ["verify"],
      );

      return await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, signature, signingInput);
    }

    return false;
  } catch {
    return false;
  }
}

function extractScopes(claims: Record<string, unknown>): ReadonlySet<string> {
  const scopes = new Set<string>();

  if (typeof claims.scope === "string") {
    for (const part of claims.scope.trim().split(/\s+/)) {
      if (part.length > 0) {
        scopes.add(part);
      }
    }
  }

  if (Array.isArray(claims.scp)) {
    for (const item of claims.scp) {
      if (typeof item === "string" && item.trim().length > 0) {
        scopes.add(item.trim());
      }
    }
  }

  return scopes;
}

function audienceMatches(aud: unknown, expectedResourceOrigin: string): boolean {
  if (typeof aud === "string") {
    return aud === expectedResourceOrigin;
  }

  if (Array.isArray(aud)) {
    return aud.some((entry) => typeof entry === "string" && entry === expectedResourceOrigin);
  }

  return false;
}

function invalidToken(message: string): TokenVerifierResult {
  return {
    ok: false,
    status: 401,
    error: "invalid_token",
    message,
  };
}

export async function verifyJwtAccessToken(
  token: string,
  options: {
    readonly issuer: string;
    readonly resourceOrigin: string;
    readonly nowSeconds: number;
    readonly publicKeyJwkJson?: string;
    readonly jwksUrl?: string;
    readonly fetchImpl?: typeof fetch;
  },
): Promise<TokenVerifierResult> {
  const segments = token.split(".");
  if (segments.length !== 3) {
    return invalidToken("Malformed JWT bearer token.");
  }

  const [headerPart, payloadPart, signaturePart] = segments as [string, string, string];
  const header = decodeBase64UrlJson(headerPart);
  const claims = decodeBase64UrlJson(payloadPart);
  const signature = decodeBase64UrlToBytes(signaturePart);

  if (!isPlainObject(header) || !isPlainObject(claims) || !signature) {
    return invalidToken("Invalid JWT encoding.");
  }

  if (typeof header.alg !== "string" || !SUPPORTED_JWT_ALGS.has(header.alg)) {
    return invalidToken("Unsupported JWT signature algorithm.");
  }

  const candidateKeys: Record<string, unknown>[] = [];

  if (options.publicKeyJwkJson && options.publicKeyJwkJson.trim().length > 0) {
    const parsed = parsePublicJwkList(options.publicKeyJwkJson);
    if (!parsed) {
      return invalidToken("OAuth public key configuration is invalid.");
    }
    candidateKeys.push(...parsed);
  } else if (options.jwksUrl && options.jwksUrl.trim().length > 0) {
    const fetched = await fetchJwksKeys(
      options.jwksUrl,
      options.nowSeconds * 1_000,
      options.fetchImpl ?? fetch,
    );
    if (!fetched) {
      return invalidToken("OAuth JWKS verification keys are unavailable.");
    }
    candidateKeys.push(...fetched);
  } else {
    return invalidToken("OAuth verification key is not configured.");
  }

  const headerKid = typeof header.kid === "string" ? header.kid : undefined;
  const matchingKeys =
    headerKid !== undefined ? candidateKeys.filter((jwk) => jwk.kid === headerKid) : candidateKeys;

  if (matchingKeys.length === 0) {
    return invalidToken("No matching verification key found for token.");
  }

  const encodedSigningInput = new TextEncoder().encode(`${headerPart}.${payloadPart}`);
  const signingInput = new Uint8Array(new ArrayBuffer(encodedSigningInput.byteLength));
  signingInput.set(encodedSigningInput);
  let signatureValid = false;

  for (const jwk of matchingKeys) {
    if (await verifyJwsSignatureWithJwk(header.alg, jwk, signingInput, signature)) {
      signatureValid = true;
      break;
    }
  }

  if (!signatureValid) {
    return invalidToken("Token signature verification failed.");
  }

  if (claims.iss !== options.issuer) {
    return invalidToken("Token issuer does not match configured OAuth issuer.");
  }

  if (!audienceMatches(claims.aud, options.resourceOrigin)) {
    return invalidToken("Token audience does not include configured MCP resource.");
  }

  if (typeof claims.exp !== "number" || !Number.isFinite(claims.exp)) {
    return invalidToken("Token is missing a valid expiration claim.");
  }

  if (options.nowSeconds >= claims.exp) {
    return invalidToken("Token has expired.");
  }

  if (claims.nbf !== undefined) {
    if (typeof claims.nbf !== "number" || !Number.isFinite(claims.nbf)) {
      return invalidToken("Token has an invalid nbf claim.");
    }

    if (options.nowSeconds < claims.nbf) {
      return invalidToken("Token is not yet valid.");
    }
  }

  if (typeof claims.sub !== "string" || claims.sub.trim().length === 0 || claims.sub.length > 128) {
    return invalidToken("Token subject claim is missing or invalid.");
  }

  const issuedAt =
    typeof claims.iat === "number" && Number.isFinite(claims.iat) ? claims.iat : null;
  const tokenId =
    typeof claims.jti === "string" && claims.jti.length > 0 && claims.jti.length <= 128
      ? claims.jti
      : undefined;

  return {
    ok: true,
    context: {
      authenticated: true,
      userId: claims.sub,
      scopes: extractScopes(claims),
      issuedAt,
      expiresAt: claims.exp,
      ...(tokenId !== undefined ? { tokenId } : {}),
    },
  };
}

export async function authenticateMcpRequest(
  request: Request,
  env?: McpPluginEnv,
  nowSeconds = Math.floor(Date.now() / 1_000),
): Promise<AuthIngressResult> {
  const url = new URL(request.url);

  for (const param of url.searchParams.keys()) {
    if (DISALLOWED_QUERY_AUTH_PARAMS.has(param.toLowerCase())) {
      return {
        present: true,
        authenticated: false,
        status: 401,
        error: "invalid_token",
        message: "Bearer tokens must never be passed in URL query parameters.",
      };
    }
  }

  const parsedHeader = parseBearerAuthorizationHeader(request);
  if (!parsedHeader.present) {
    return { present: false, authenticated: false };
  }

  if (!parsedHeader.ok) {
    return {
      present: true,
      authenticated: false,
      status: 401,
      error: "invalid_token",
      message: parsedHeader.message,
    };
  }

  const issuer = normalizeConfiguredIssuer(env?.MCP_OAUTH_ISSUER);
  const resourceOrigin = normalizeConfiguredResourceOrigin(env?.MCP_RESOURCE_ORIGIN);

  if (env?.tokenVerifier) {
    const verified = await env.tokenVerifier.verify(parsedHeader.token, {
      issuer: issuer ?? "",
      resourceOrigin: resourceOrigin ?? "",
      nowSeconds,
    });

    if (!verified.ok) {
      return {
        present: true,
        authenticated: false,
        status: verified.status,
        error: verified.error,
        message: verified.message,
        ...(verified.requiredScope !== undefined ? { requiredScope: verified.requiredScope } : {}),
      };
    }

    if (nowSeconds >= verified.context.expiresAt) {
      return {
        present: true,
        authenticated: false,
        status: 401,
        error: "invalid_token",
        message: "Token has expired.",
      };
    }

    return {
      present: true,
      authenticated: true,
      context: verified.context,
    };
  }

  if (issuer === null || resourceOrigin === null) {
    return {
      present: true,
      authenticated: false,
      status: 401,
      error: "invalid_token",
      message: "OAuth resource server is not configured.",
    };
  }

  const verified = await verifyJwtAccessToken(parsedHeader.token, {
    issuer,
    resourceOrigin,
    nowSeconds,
    ...(env?.MCP_OAUTH_PUBLIC_KEY_JWK !== undefined
      ? { publicKeyJwkJson: env.MCP_OAUTH_PUBLIC_KEY_JWK }
      : {}),
    ...(env?.MCP_OAUTH_JWKS_URL !== undefined ? { jwksUrl: env.MCP_OAUTH_JWKS_URL } : {}),
  });

  if (!verified.ok) {
    return {
      present: true,
      authenticated: false,
      status: verified.status,
      error: verified.error,
      message: verified.message,
      ...(verified.requiredScope !== undefined ? { requiredScope: verified.requiredScope } : {}),
    };
  }

  return {
    present: true,
    authenticated: true,
    context: verified.context,
  };
}

export async function recheckAuthContext(
  context: AuthContext,
  requiredScope: McpCompanionScope,
  env?: McpPluginEnv,
  nowSeconds = Math.floor(Date.now() / 1_000),
): Promise<TokenVerifierResult> {
  if (nowSeconds >= context.expiresAt) {
    return {
      ok: false,
      status: 401,
      error: "invalid_token",
      message: "Access token expired before metadata publication.",
    };
  }

  if (env?.tokenVerifier?.recheck) {
    const rechecked = await env.tokenVerifier.recheck(context, nowSeconds);
    if (!rechecked.ok) {
      return rechecked;
    }

    if (!rechecked.context.scopes.has(requiredScope)) {
      return {
        ok: false,
        status: 403,
        error: "insufficient_scope",
        message: `Missing required scope: ${requiredScope}`,
        requiredScope,
      };
    }

    return rechecked;
  }

  if (!context.scopes.has(requiredScope)) {
    return {
      ok: false,
      status: 403,
      error: "insufficient_scope",
      message: `Missing required scope: ${requiredScope}`,
      requiredScope,
    };
  }

  return { ok: true, context };
}
