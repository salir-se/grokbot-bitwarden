import { join } from "node:path";

import { startHttpsLoginLab } from "../packages/login-lab/src/https-fixture.ts";
import { createDockerChromiumRunner } from "./docker-chromium.ts";
import { buildProbe, observe, validateObservation } from "./website-smoke.ts";

export const assets = [
  {
    provider: "Okta",
    version: "7.54.0",
    sha256: "e8c5c4d2410638b241ca046cae5e194f1a6fa44614a28d6ef36c7fe45c360654",
  },
  {
    provider: "Okta",
    version: "7.53.0",
    sha256: "41d4289b95f11d133d1748b107944a2860b778e6a8b0b00b28137993a2c4ca9d",
  },
  {
    provider: "Auth0",
    version: "15.0.2",
    sha256: "17047dc4d8f854f129d4728036c35128d7a7e569a3efb561581ae018570a5c8d",
  },
  {
    provider: "Auth0",
    version: "15.0.1",
    sha256: "db8149df902a0be62585652b07a9fa196b32fa6d32ee4517d277afeb86901ba0",
  },
] as const;
const stylesheet = "d5efd58e6b4bd4cd22edb2174643c7ae52197b086938a9316321e86ca4445e4c";

export function verifyAsset(bytes: Uint8Array, digest: string) {
  if (new Bun.CryptoHasher("sha256").update(bytes).digest("hex") !== digest)
    throw new Error("WIDGET_INTEGRITY");
}

async function download(url: string, digest: string) {
  const response = await fetch(url, { redirect: "error", signal: AbortSignal.timeout(30000) });
  if (!response.ok) throw new Error("WIDGET_DOWNLOAD");
  const bytes = await response.bytes();
  verifyAsset(bytes, digest);
  return bytes;
}

export function loginSeen(raw: unknown) {
  const row = validateObservation(raw);
  return (
    row.status === "observed" &&
    row.unavailable?.length === 0 &&
    row.hints.length === 2 &&
    row.hints.includes("username") &&
    row.hints.includes("password") &&
    row.markers.includes("username") &&
    row.markers.includes("password")
  );
}

async function exercise({ provider, version, sha256 }: (typeof assets)[number]) {
  // Given: actual versioned browser assets, fetched once and verified before execution.
  const okta = provider === "Okta";
  const base = "https://global.oktacdn.com/okta-signin-widget/" + version;
  const js = await download(
    okta
      ? base + "/js/okta-sign-in.min.js"
      : "https://cdn.auth0.com/js/lock/" + version + "/lock.min.js",
    sha256,
  );
  const css = okta ? await download(base + "/css/okta-sign-in.min.css", stylesheet) : undefined;
  const init = okta
    ? `new OktaSignIn({baseUrl:location.origin,useClassicEngine:true,features:{rememberMe:false}}).renderEl({el:"#mount"},()=>{},()=>{});`
    : `new Auth0Lock("local","login.example.test",{container:"mount",configurationBaseUrl:location.origin,allowedConnections:["Username-Password-Authentication"],rememberLastLogin:false,auth:{sso:false},allowSignUp:false,allowForgotPassword:false}).show();`;
  // The provider configuration is synthetic. No tenant, cookies or user account is involved.
  const lab = await startHttpsLoginLab({
    providerPage(request) {
      const path = new URL(request.url).pathname;
      if (request.method !== "GET") return new Response(null, { status: 405 });
      if (path === "/widget.js")
        return new Response(js, { headers: { "content-type": "application/javascript" } });
      if (path === "/widget.css" && css)
        return new Response(css, { headers: { "content-type": "text/css" } });
      if (path === "/client/local.js" && !okta)
        return new Response(
          'Auth0.setClient({id:"local",tenant:"local",strategies:[{name:"auth0",connections:[{name:"Username-Password-Authentication"}]}]});',
          { headers: { "content-type": "application/javascript" } },
        );
      if (path !== "/") return new Response(null, { status: 404 });
      return new Response(
        `<!doctype html><meta charset="utf-8">${okta ? '<link rel="stylesheet" href="/widget.css">' : ""}
      <body><div id="mount"></div><script src="/widget.js"></script><script>${init}</script>`,
        {
          headers: {
            "content-type": "text/html",
            "content-security-policy":
              "default-src 'none'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src data:; connect-src 'self'; form-action 'none'; base-uri 'none'",
          },
        },
      );
    },
  });
  try {
    const runner = await createDockerChromiumRunner();
    try {
      // When: the discovery-only receiver observes the widget in a fresh Chrome profile.
      await buildProbe(join(runner.root, "extension"));
      const row = await observe(lab.origin + "/", runner, lab.spki);
      console.log(JSON.stringify({ provider, version, ...row }));
      // Then: the two visible controls must be recognized and selectable.
      return loginSeen(row);
    } finally {
      await runner.stop();
    }
  } finally {
    await lab.stop();
  }
}

if (import.meta.main) {
  for (const asset of assets) {
    try {
      if (!(await exercise(asset))) process.exitCode = 1;
    } catch (error) {
      console.error(
        asset.provider,
        asset.version,
        error instanceof Error && error.message === "WIDGET_INTEGRITY"
          ? error.message
          : "WIDGET_UNAVAILABLE",
      );
      process.exitCode = 1;
    }
  }
}
