import { clientId, createRelyingParty, type SigningKey } from "./oidc.ts";

export const keycloakImage =
  "quay.io/keycloak/keycloak:26.8.2@sha256:b12c63c23040beff917078db3d32acfefae21383dc96362cd4b47dd7a9e3ec43";

export const previousKeycloakImage =
  "quay.io/keycloak/keycloak:26.8.1@sha256:3f3c5f8e03c614774b4bd9173b88391fefa4153bfc010d8012d59ad825377332";

export function providerLabel(previous: boolean) {
  const image = previous ? previousKeycloakImage : keycloakImage;
  return "OIDC: Keycloak " + image.split(":")[1]!.split("@")[0] + " ";
}

type Account = { username: string; password: string };
type Totp = { secret: Uint8Array; digits: 6 | 8 };

function importRealm(application: string, sample: Account, totp: Totp) {
  return JSON.stringify({
    realm: "gbb",
    enabled: true,
    sslRequired: "external",
    otpPolicyDigits: totp.digits,
    otpPolicyPeriod: 30,
    otpPolicyAlgorithm: "HmacSHA1",
    clients: [
      {
        clientId,
        publicClient: true,
        enabled: true,
        standardFlowEnabled: true,
        directAccessGrantsEnabled: false,
        redirectUris: [application + "/oidc/callback"],
        attributes: { "pkce.code.challenge.method": "S256" },
      },
    ],
    users: [
      {
        username: sample.username,
        email: sample.username,
        emailVerified: true,
        enabled: true,
        firstName: "Lab",
        lastName: "User",
        credentials: [
          { type: "password", value: sample.password, temporary: false },
          {
            type: "otp",
            userLabel: "Lab",
            secretData: JSON.stringify({ value: new TextDecoder().decode(totp.secret) }),
            credentialData: JSON.stringify({
              subType: "totp",
              digits: totp.digits,
              counter: 0,
              period: 30,
              algorithm: "HmacSHA1",
            }),
          },
        ],
      },
    ],
  });
}

// Terminate lab TLS locally. Only the fixed browser routes can reach the disposable provider.
export function oidcRouter(application: string, provider: string, upstream: string) {
  const issuer = provider + "/realms/gbb";
  const origin = new URL(provider);
  const forwarded = {
    "x-forwarded-host": origin.host,
    "x-forwarded-port": origin.port,
    "x-forwarded-proto": "https",
  };
  const endpoint = upstream + "/realms/gbb/protocol/openid-connect/";
  const relyingParty = createRelyingParty(application, issuer, async (code, verifier) => {
    const options = {
      headers: forwarded,
      redirect: "error",
      signal: AbortSignal.timeout(5000),
    } as const;
    const token = await fetch(endpoint + "token", {
      ...options,
      method: "POST",
      body: new URLSearchParams({
        client_id: clientId,
        grant_type: "authorization_code",
        code,
        code_verifier: verifier,
        redirect_uri: application + "/oidc/callback",
      }),
    });
    if (!token.ok) throw new Error("OIDC_EXCHANGE");
    const keys = await fetch(endpoint + "certs", options);
    if (!keys.ok) throw new Error("OIDC_KEYS");
    return {
      token: ((await token.json()) as { id_token: string }).id_token,
      keys: ((await keys.json()) as { keys: SigningKey[] }).keys,
    };
  });

  return async (request: Request) => {
    const url = new URL(request.url);
    if (url.origin === application) return relyingParty(request);
    const post = request.method === "POST";
    if (
      url.origin !== provider ||
      !(post
        ? url.pathname === "/realms/gbb/login-actions/authenticate" &&
          request.headers.get("origin") === provider
        : request.method === "GET" &&
          (url.pathname.startsWith("/resources/") ||
            url.pathname === "/realms/gbb/protocol/openid-connect/auth" ||
            url.pathname === "/realms/gbb/login-actions/authenticate"))
    )
      return new Response(null, { status: 403 });

    try {
      const headers = new Headers(forwarded);
      for (const name of ["accept", "accept-language", "cookie", "content-type", "origin"]) {
        const value = request.headers.get(name);
        if (value) headers.set(name, value);
      }
      const result = await fetch(upstream + url.pathname + url.search, {
        method: request.method,
        headers,
        redirect: "manual",
        body: post ? await request.arrayBuffer() : null,
        signal: AbortSignal.timeout(10000),
      });
      const output = new Headers(result.headers);
      // Chrome otherwise sends an opaque Origin for form POSTs from no-referrer documents.
      output.set("referrer-policy", "strict-origin");
      const location = output.get("location");
      if (location) {
        const redirect = new URL(location, url);
        if (
          redirect.origin !== provider &&
          redirect.origin + redirect.pathname !== application + "/oidc/callback"
        )
          return new Response(null, { status: 403 });
      }
      for (const name of ["content-encoding", "content-length", "transfer-encoding", "connection"])
        output.delete(name);
      return new Response(result.body, { headers: output, status: result.status });
    } catch {
      return new Response(null, { status: 502 });
    }
  };
}

export async function startKeycloak(port: number, sample: Account, totp: Totp) {
  const application = "https://workspace.company.test:" + port;
  const provider = "https://login.example.test:" + port;
  const name = "gbb-keycloak-" + crypto.randomUUID();
  // Realm data goes only to stdin and volatile storage, never argv, the checkout or container logs.
  const child = Bun.spawn(
    [
      "docker",
      "run",
      "--rm",
      "--interactive",
      "--pull=never",
      "--name",
      name,
      "--publish",
      "127.0.0.1::8080",
      "--tmpfs",
      "/opt/keycloak/data:rw,nosuid,nodev,uid=1000,mode=0700",
      "--log-driver=none",
      "--env",
      "JAVA_OPTS_APPEND=-XX:ActiveProcessorCount=2",
      "--entrypoint",
      "/bin/bash",
      process.env.GBB_OIDC_PREVIOUS === "1" ? previousKeycloakImage : keycloakImage,
      "-ec",
      'umask 077; mkdir -p /opt/keycloak/data/import; cat > /opt/keycloak/data/import/gbb-realm.json; exec timeout 165s /opt/keycloak/bin/kc.sh start-dev --import-realm --hostname="$1" --proxy-headers=xforwarded --http-enabled=true',
      "gbb",
      provider,
    ],
    { stdin: "pipe", stdout: "ignore", stderr: "ignore" },
  );
  const stop = async () => {
    if (child.exitCode !== null) return;
    const stopped = Bun.spawn(["docker", "stop", "--time", "1", name], {
      stdout: "ignore",
      stderr: "ignore",
    });
    if ((await stopped.exited) !== 0 && child.exitCode === null) throw new Error("OIDC_CLEANUP");
    await child.exited;
  };
  try {
    child.stdin.write(importRealm(application, sample, totp));
    await child.stdin.end();
    const deadline = Date.now() + 60000;
    let upstream = "";
    while (child.exitCode === null && Date.now() < deadline) {
      await Bun.sleep(300);
      if (!upstream) {
        const address = Bun.spawnSync(["docker", "port", name, "8080/tcp"], { stderr: "ignore" })
          .stdout.toString()
          .trim();
        if (!/^127\.0\.0\.1:\d+$/.test(address)) continue;
        upstream = "http://" + address;
      }
      const ready = await fetch(upstream + "/realms/gbb/.well-known/openid-configuration", {
        redirect: "error",
        signal: AbortSignal.timeout(1500),
      })
        .then(
          async (r) =>
            r.ok && ((await r.json()) as { issuer: string }).issuer === provider + "/realms/gbb",
        )
        .catch(() => false);
      if (ready) return { handle: oidcRouter(application, provider, upstream), stop };
    }
    throw new Error();
  } catch {
    await stop();
    throw new Error("OIDC_STARTUP");
  }
}
