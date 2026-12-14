import { createHash, createPublicKey, randomBytes, verify } from "node:crypto";

// Single-client, single-browser test fixture. No discovery, dynamic issuers or production tokens.
export const clientId = "gbb-lab";
export type SigningKey = JsonWebKey & { kid: string; alg?: string; use?: string };
type Exchange = (code: string, verifier: string) => Promise<{ token: string; keys: SigningKey[] }>;

export function verifyIdentity(token: string, keys: SigningKey[], issuer: string, nonce: string) {
  try {
    const parts = token.split(".");
    const [header, payload, signature] = parts;
    if (parts.length !== 3 || !header || !payload || !signature) return false;
    const { alg, kid } = JSON.parse(Buffer.from(header, "base64url").toString());
    if (alg !== "RS256" || typeof kid !== "string") return false;
    const key = keys.find(
      (k) => k.kid === kid && k.use === "sig" && k.alg === "RS256" && k.kty === "RSA",
    );
    if (
      !key ||
      !verify(
        "RSA-SHA256",
        Buffer.from(header + "." + payload),
        createPublicKey({ key, format: "jwk" }),
        Buffer.from(signature, "base64url"),
      )
    )
      return false;

    const claims = JSON.parse(Buffer.from(payload, "base64url").toString());
    const now = Math.floor(Date.now() / 1000);
    return (
      claims.iss === issuer &&
      claims.aud === clientId &&
      claims.nonce === nonce &&
      typeof claims.sub === "string" &&
      claims.sub.length > 0 &&
      Number.isSafeInteger(claims.iat) &&
      claims.iat <= now + 5 &&
      claims.iat >= now - 120 &&
      Number.isSafeInteger(claims.exp) &&
      claims.exp > now &&
      claims.exp > claims.iat
    );
  } catch {
    return false;
  }
}

const random = () => randomBytes(32).toString("base64url");
function reply(status: number, location?: string, cookie?: string) {
  const headers = new Headers({
    "cache-control": "no-store",
    "referrer-policy": "no-referrer",
    "content-type": "text/plain",
  });
  if (location) headers.set("location", location);
  if (cookie)
    headers.set(
      "set-cookie",
      "__Host-lab=" + cookie + "; Path=/; Max-Age=120; Secure; HttpOnly; SameSite=Lax",
    );
  return new Response(status === 200 ? "Authenticated application" : "Unauthenticated", {
    status,
    headers,
  });
}

export function createRelyingParty(application: string, issuer: string, exchange: Exchange) {
  let currentState: string | undefined;
  let pending:
    { binding: string; state: string; verifier: string; nonce: string; until: number } | undefined;
  let session: { binding: string; until: number } | undefined;

  return async (request: Request): Promise<Response> => {
    const url = new URL(request.url);
    if (url.origin !== application || request.method !== "GET") return reply(403);
    const bound = (entry: { binding: string; until: number } | undefined) =>
      entry &&
      entry.until > Date.now() &&
      request.headers
        .get("cookie")
        ?.split(/;\s*/)
        .includes("__Host-lab=" + entry.binding);

    if (url.pathname === "/oidc/session") return reply(bound(session) ? 200 : 401);
    if (url.pathname === "/oidc/organizations")
      return new Response(
        `<!doctype html><title>Workspace sign-in</title><form method="get" action="/oidc/start">
       <label>Organization<select required name="organization"><option value="">Choose a workspace</option>
       <option value="gbb">GBB</option></select></label><button>Continue to single sign-on</button></form>`,
        {
          headers: {
            "cache-control": "no-store",
            "content-type": "text/html",
            "referrer-policy": "no-referrer",
          },
        },
      );
    if (url.pathname === "/oidc/start") {
      if (
        url.searchParams.get("organization") !== "gbb" ||
        url.searchParams.getAll("organization").length !== 1
      )
        return reply(403);
      session = undefined;
      const flow = {
        binding: random(),
        state: random(),
        verifier: random(),
        nonce: random(),
        until: Date.now() + 120000,
      };
      pending = flow;
      currentState = flow.state;
      const params = new URLSearchParams({
        client_id: clientId,
        response_type: "code",
        scope: "openid",
        redirect_uri: application + "/oidc/callback",
        state: flow.state,
        nonce: flow.nonce,
        code_challenge_method: "S256",
        code_challenge: createHash("sha256").update(flow.verifier).digest("base64url"),
      });
      return reply(303, issuer + "/protocol/openid-connect/auth?" + params, flow.binding);
    }

    const params = url.searchParams;
    const code = params.get("code");
    if (
      url.pathname !== "/oidc/callback" ||
      !pending ||
      !bound(pending) ||
      params.has("error") ||
      !code ||
      params.getAll("code").length !== 1 ||
      params.getAll("state").length !== 1 ||
      params.get("state") !== pending.state ||
      (params.has("iss") && params.get("iss") !== issuer)
    )
      return reply(403);
    const flow = pending;
    pending = undefined;
    try {
      const { token, keys } = await exchange(code, flow.verifier);
      if (
        currentState !== flow.state ||
        !verifyIdentity(token, keys, issuer, flow.nonce) ||
        flow.until <= Date.now()
      )
        return reply(403);
      session = { binding: random(), until: Date.now() + 120000 };
      return reply(303, application + "/oidc/session", session.binding);
    } catch {
      return reply(403);
    }
  };
}
