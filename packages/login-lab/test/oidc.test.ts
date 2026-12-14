import { expect, test } from "bun:test";
import { createHash, generateKeyPairSync, sign } from "node:crypto";

import { createRelyingParty, verifyIdentity } from "../src/oidc.ts";

const application = "https://workspace.company.test:8443";
const issuer = "https://login.example.test:8443/realms/gbb";
const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const keys = [{ ...publicKey.export({ format: "jwk" }), kid: "lab", alg: "RS256", use: "sig" }];
const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
function identity(nonce: string, change: object = {}, algorithm = "RS256") {
  const now = Math.floor(Date.now() / 1000);
  const input =
    encode({ alg: algorithm, kid: "lab" }) +
    "." +
    encode({
      iss: issuer,
      aud: "gbb-lab",
      sub: "test-user",
      iat: now,
      exp: now + 60,
      nonce,
      ...change,
    });
  return input + "." + sign("RSA-SHA256", Buffer.from(input), privateKey).toString("base64url");
}
function cookie(response: Response) {
  return response.headers.get("set-cookie")!.split(";")[0]!;
}

test("only a signed identity for this application, provider and browser flow can establish a session", () => {
  // Given: the relying party has a pinned issuer and matching public keys.
  const nonce = crypto.randomUUID();
  const valid = identity(nonce);

  // When: verification receives altered, expired or out-of-context identities.
  // Then: only the current provider identity is accepted.
  expect(verifyIdentity(valid, keys, issuer, nonce)).toBe(true);
  for (const change of [
    { exp: 0 },
    { iat: Date.now() },
    { nonce: "other" },
    { aud: "other" },
    { iss: application },
    { sub: "" },
    { exp: "invalid" },
  ])
    expect(verifyIdentity(identity(nonce, change), keys, issuer, nonce)).toBe(false);
  for (const invalid of ["invalid", valid.slice(0, -6), identity(nonce, {}, "none")])
    expect(verifyIdentity(invalid, keys, issuer, nonce)).toBe(false);
  expect(verifyIdentity(valid, [], issuer, nonce)).toBe(false);
});

test("a single-use callback establishes an application session only after a bound code exchange", async () => {
  // Given: an anonymous browser enters the application and selects its identity provider.
  let exchanges = 0;
  let challenge = "",
    nonce = "";
  const handle = createRelyingParty(application, issuer, async (code, verifier) => {
    exchanges++;
    if (
      code !== "example" ||
      createHash("sha256").update(verifier).digest("base64url") !== challenge
    )
      throw Error();
    return { token: identity(nonce), keys };
  });
  const request = (path: string, session = "") =>
    handle(new Request(application + path, { headers: { cookie: session } }));
  expect((await request("/oidc/session")).status).toBe(401);
  const start = await request("/oidc/start?organization=gbb");
  const authorization = new URL(start.headers.get("location")!);
  challenge = authorization.searchParams.get("code_challenge")!;
  nonce = authorization.searchParams.get("nonce")!;
  const state = authorization.searchParams.get("state")!;
  const callback = "/oidc/callback?code=example&state=" + state;

  // When: the response has the wrong state, browser binding or duplicate codes.
  // Then: there is no exchange, even when the provider itself issued a real code.
  expect(authorization.origin + authorization.pathname).toBe(
    issuer + "/protocol/openid-connect/auth",
  );
  expect(authorization.searchParams.get("code_challenge_method")).toBe("S256");
  expect((await request(callback)).status).toBe(403);
  expect((await request(callback + "x", cookie(start))).status).toBe(403);
  expect((await request(callback + "&code=other", cookie(start))).status).toBe(403);
  expect(exchanges).toBe(0);

  // When: two copies of the correct callback race.
  const [first, replay] = await Promise.all([
    request(callback, cookie(start)),
    request(callback, cookie(start)),
  ]);

  // Then: exactly one application session exists and the private callback is no longer in the address.
  expect(first.status).toBe(303);
  expect(first.headers.get("location")).toBe(application + "/oidc/session");
  expect(replay.status).toBe(403);
  expect(exchanges).toBe(1);
  expect((await request("/oidc/session", cookie(first))).status).toBe(200);
  expect((await request("/oidc/session", cookie(start))).status).toBe(401);
});

test("the relying party consumes failed exchanges without granting a session", async () => {
  // Given: the provider sends an invalid identity or fails the one-time exchange.
  for (const fails of [false, true]) {
    const handle = createRelyingParty(application, issuer, async () => {
      if (fails) throw new Error();
      return { token: "invalid", keys };
    });
    const first = await handle(new Request(application + "/oidc/start?organization=gbb"));
    const state = new URL(first.headers.get("location")!).searchParams.get("state");
    const headers = { cookie: cookie(first) };
    const request = new Request(application + "/oidc/callback?state=" + state + "&code=example", {
      headers,
    });

    // When: this browser makes a callback and tries again.
    const response = await handle(request);
    const replay = await handle(request);

    // Then: the application never grants access or exposes the provider failure.
    expect(response.status).toBe(403);
    expect(response.headers.has("set-cookie")).toBe(false);
    expect(replay.status).toBe(403);
    expect((await handle(new Request(application + "/oidc/session", { headers }))).status).toBe(
      401,
    );
  }
});

test("the test TLS bridge only serves the lab application and fixed browser endpoints", async () => {
  // Given: a provider stub with multiple browser cookies and an unregistered redirect.
  const { oidcRouter } = await import("../src/keycloak.ts");
  let calls = 0;
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(req) {
      calls++;
      const headers = new Headers();
      headers.append("set-cookie", "first=one");
      headers.append("set-cookie", "second=two");
      if (req.method === "POST") return Response.redirect("https://elsewhere.example.test", 303);
      return new Response(null, { status: 200, headers });
    },
  });
  try {
    const provider = new URL(issuer).origin;
    const route = oidcRouter(application, provider, server.url.origin);

    // When: a request addresses a different host, private endpoint or foreign sender.
    const action = issuer + "/login-actions/authenticate";
    for (const request of [
      new Request(provider + "/admin"),
      new Request(issuer + "/protocol/openid-connect/token"),
      new Request(application + "/resources/app"),
      new Request(action, { method: "POST", headers: { origin: application } }),
      new Request("https://elsewhere.example.test/resources/app"),
    ]) {
      // Then: it cannot reach the upstream provider.
      expect((await route(request)).status).toBe(403);
    }
    expect(calls).toBe(0);

    // And: legitimate requests preserve both cookies but cannot redirect off the lab.
    const login = await route(new Request(issuer + "/protocol/openid-connect/auth"));
    expect(login.status).toBe(200);
    expect(login.headers.get("referrer-policy")).toBe("strict-origin");
    expect(login.headers.getSetCookie().length).toBe(2);
    expect(
      (await route(new Request(action, { method: "POST", headers: { origin: provider } }))).status,
    ).toBe(403);
    expect(calls).toBe(2);
  } finally {
    await server.stop(true);
  }
});

test("the organization picker only routes the configured tenant to the pinned provider", async () => {
  // Given: a workspace with a single configured SSO tenant.
  const handle = createRelyingParty(application, issuer, async () => {
    throw Error();
  });
  const get = (path: string) => handle(new Request(application + path));

  // When: the visitor opens the organization picker.
  const picker = await get("/oidc/organizations");

  // Then: no login can start for an unknown, missing or ambiguous organization.
  expect(picker.headers.get("content-type")).toContain("text/html");
  for (const suffix of ["", "?organization=other", "?organization=gbb&organization=other"]) {
    expect((await get("/oidc/start" + suffix)).status).toBe(403);
  }
  expect((await get("/oidc/start?organization=gbb")).status).toBe(303);
});

test("switching organization flows invalidates an outstanding identity exchange", async () => {
  // Given: the old callback is waiting for the provider's signed response.
  let nonce = "";
  const exchange = Promise.withResolvers<void>();
  const handle = createRelyingParty(application, issuer, async () => {
    await exchange.promise;
    return { token: identity(nonce), keys };
  });
  const start = () => handle(new Request(application + "/oidc/start?organization=gbb"));
  const first = await start();
  const params = new URL(first.headers.get("location")!).searchParams;
  nonce = params.get("nonce")!;
  const response = handle(
    new Request(application + "/oidc/callback?code=example&state=" + params.get("state"), {
      headers: { cookie: cookie(first) },
    }),
  );

  // When: the visitor starts over before the previous exchange completes.
  await start();
  exchange.resolve();

  // Then: no stale session can replace the newer flow cookie.
  const late = await response;
  expect(late.status).toBe(403);
  expect(late.headers.has("set-cookie")).toBe(false);
});
