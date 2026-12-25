import { expect, test } from "bun:test";
import { join } from "node:path";

import worker from "./src/worker.ts";

function standIns() {
  const forwarded: Array<{ method: string; path: string; region: string | null }> = [];
  const assets: string[] = [];
  const env = {
    MCP: {
      fetch(input: Request) {
        forwarded.push({
          method: input.method,
          path: new URL(input.url).pathname,
          region: input.headers.get("x-vault-region"),
        });
        return Promise.resolve(
          new Response("companion", {
            status: 400,
            headers: { "content-type": "application/json" },
          }),
        );
      },
    },
    ASSETS: {
      fetch(input: Request) {
        assets.push(`${input.method} ${new URL(input.url).pathname}`);
        return Promise.resolve(new Response("page", { status: 200 }));
      },
    },
  };
  return { forwarded, assets, env };
}

test("the install host forwards /mcp and /pair to the companion", async () => {
  // Given: the owned install host and stand-ins for the companion and the static page
  const { forwarded, assets, env } = standIns();

  // When: a visitor opens the connector path and the install page
  const mcp = await worker.fetch(new Request("https://gbb.salir.one/mcp"), env);
  const pair = await worker.fetch(new Request("https://gbb.salir.one/pair/b.example"), env);
  const page = await worker.fetch(new Request("https://gbb.salir.one/"), env);
  const facts = await worker.fetch(new Request("https://gbb.salir.one/llms.txt"), env);

  // Then: the connector path and the secret page path reach the companion
  expect([mcp.status, pair.status]).toEqual([400, 400]);
  expect(await mcp.text()).toBe("companion");
  expect(forwarded.map((call) => `${call.method} ${call.path}`)).toEqual([
    "GET /mcp",
    "GET /pair/b.example",
  ]);

  // And: the page and other paths stay on the static site
  expect([page.status, facts.status]).toEqual([200, 200]);
  expect(assets).toEqual(["GET /", "GET /llms.txt"]);
});

test("the install host forwards the bare access-page root, health and OAuth discovery to the companion", async () => {
  // Given: the owned install host, where a client probes the companion's exact public paths
  const { forwarded, assets, env } = standIns();

  // When: the bare /pair root, the health check and the protected-resource metadata are requested
  for (const path of ["/pair", "/health", "/.well-known/oauth-protected-resource"])
    await worker.fetch(new Request(`https://gbb.salir.one${path}`), env);

  // Then: each reaches the companion instead of the static install page
  expect(forwarded.map((call) => call.path)).toEqual([
    "/pair",
    "/health",
    "/.well-known/oauth-protected-resource",
  ]);

  // And: nothing is served by the static site
  expect(assets).toEqual([]);
});

test("static install pages carry strict security headers because they share an origin with the access pages", async () => {
  // Given: the owned install host and its static file handler
  const { env } = standIns();

  // When: a visitor opens the install page
  const page = await worker.fetch(new Request("https://gbb.salir.one/"), env);
  const policy = page.headers.get("content-security-policy") ?? "";

  // Then: the page may load only its own script, styles, fonts and images
  expect(policy).toContain("default-src 'none'");
  expect(policy).toContain("script-src 'self'");
  expect(policy).toContain("font-src 'self'");
  expect(policy).not.toMatch(/script-src[^;]*'unsafe-inline'/);

  // And: it cannot be framed, sniffed or leak its address to linked sites
  expect(policy).toContain("frame-ancestors 'none'");
  expect(page.headers.get("x-frame-options")).toBe("DENY");
  expect(page.headers.get("x-content-type-options")).toBe("nosniff");
  expect(page.headers.get("referrer-policy")).toBe("no-referrer");

  // And: the static body is passed through unchanged
  expect(await page.text()).toBe("page");
});

test("companion responses keep their own headers instead of the static page policy", async () => {
  // Given: the owned install host, where the companion sets its own access-page policy
  const { env } = standIns();

  // When: a visitor opens an access page path
  const pair = await worker.fetch(new Request("https://gbb.salir.one/pair/b.example"), env);

  // Then: the install host does not overwrite the companion's response headers
  expect(pair.headers.get("content-security-policy")).toBeNull();
  expect(pair.headers.get("content-type")).toBe("application/json");
});

test("the install host forwards the vault relay routes to the companion, method and headers intact", async () => {
  // Given: the owned install host, where the access page calls the relay same-origin
  const { forwarded, assets, env } = standIns();
  const relayCall = (path: string, method: string) =>
    worker.fetch(
      new Request(`https://gbb.salir.one${path}`, {
        method,
        headers: { "x-vault-region": "eu", "content-type": "application/json" },
      }),
      env,
    );

  // When: the page calls the three relay routes, and something else under /vault
  const prelogin = await relayCall("/vault/identity/accounts/prelogin/password", "POST");
  const token = await relayCall("/vault/identity/connect/token", "POST");
  const sync = await relayCall("/vault/api/sync", "GET");
  const other = await relayCall("/vault/other", "POST");

  // Then: the relay routes reach the companion unchanged, and anything else stays on the static site
  expect([prelogin.status, token.status, sync.status, other.status]).toEqual([400, 400, 400, 200]);
  expect(await prelogin.text()).toBe("companion");
  expect(forwarded).toEqual([
    { method: "POST", path: "/vault/identity/accounts/prelogin/password", region: "eu" },
    { method: "POST", path: "/vault/identity/connect/token", region: "eu" },
    { method: "GET", path: "/vault/api/sync", region: "eu" },
  ]);
  expect(assets).toEqual(["POST /vault/other"]);
});

test("the deployment runs the Worker before static assets so every response gets security headers", async () => {
  // Given: the deployment configuration of the install site
  const config = Bun.TOML.parse(await Bun.file(join(import.meta.dir, "wrangler.toml")).text()) as {
    assets: { run_worker_first: boolean };
  };

  // When: a browser requests an existing static page or a companion route
  // Then: both reach the Worker, which adds static headers or forwards to the companion
  expect(config.assets.run_worker_first).toBe(true);
});

test("the install site is reachable only at its reviewed custom domain", async () => {
  // Given: the deployment configuration of the install site
  const config = Bun.TOML.parse(await Bun.file(join(import.meta.dir, "wrangler.toml")).text()) as {
    workers_dev: boolean;
    routes: Array<{ pattern: string; custom_domain: boolean }>;
  };

  // When: its public addresses are listed
  // Then: the workers.dev fallback is off and the custom domain is the only route
  expect(config.workers_dev).toBe(false);
  expect(config.routes).toEqual([{ pattern: "gbb.salir.one", custom_domain: true }]);
});

test("every route the companion's relay serves is reachable through the host", async () => {
  // Given: the companion Worker's relay allow-list, read from its source
  const relay = await Bun.file(
    join(import.meta.dir, "../../packages/mcp-plugin/src/vault-relay.ts"),
  ).text();
  const paths = [...relay.matchAll(/path: "(\/vault\/[^"]+)"/g)].map((match) => match[1]!);

  // When: the page calls each of them through the host
  const { forwarded, assets, env } = standIns();
  for (const path of paths) {
    await worker.fetch(new Request(`https://gbb.salir.one${path}`, { method: "POST" }), env);
  }

  // Then: each reaches the companion, so a route added to the relay cannot be unreachable here unnoticed
  expect(paths.length).toBeGreaterThanOrEqual(3);
  expect(forwarded.map((call) => call.path)).toEqual(paths);
  expect(assets).toEqual([]);
});

test("only the homepage may embed the privacy-enhanced YouTube player", async () => {
  // Given: the install host shares its origin with other pages.
  const { env } = standIns();
  // When: a visitor opens the homepage or another static route.
  for (const path of ["/", "/index.html", "/compatibility", "/llms.txt"]) {
    const response = await worker.fetch(new Request("https://gbb.salir.one" + path), env);
    const policy = response.headers.get("content-security-policy") ?? "";

    // Then: only the demo page can load the player, and framing the site stays forbidden.
    if (path === "/" || path === "/index.html") {
      expect(policy).toContain("frame-src https://www.youtube-nocookie.com/embed/");
    } else expect(policy).not.toContain("youtube");
    expect(policy).toContain("frame-ancestors 'none'");
    expect(response.headers.get("referrer-policy")).toBe("no-referrer");
  }
});

test("crawler counts distinguish verified traffic and never record private request details", async () => {
  // Given: the host receives a crawler claim and a request verified by the edge
  const { env } = standIns();
  const points: unknown[] = [];
  const bindings = {
    ...env,
    CRAWLS: {
      writeDataPoint(point: unknown) {
        points.push(point);
      },
    },
  };
  const get = (path: string, verified = false) =>
    worker.fetch(
      Object.assign(
        new Request("https://gbb.salir.one" + path, {
          headers: { "user-agent": "Googlebot private-canary" },
        }),
        { cf: { botManagement: { verifiedBot: verified } } },
      ),
      bindings,
    );

  // When: the crawler visits a guide, a discovery file and sensitive or unknown routes
  await get("/setup?secret=private-canary");
  await get("/sitemap.xml", true);
  for (const path of [
    "/pair/b.private-canary",
    "/admin/",
    "/vault/api/sync",
    "/mcp",
    "/private-canary",
    "/compatibility/private-canary",
  ])
    await get(path, true);

  await worker.fetch(
    new Request("https://gbb.salir.one/", {
      headers: { "user-agent": "Googlebot GBB-Discovery-Check" },
    }),
    bindings,
  );
  // Then: only fixed labels, public routes and response codes reach analytics
  expect(points).toEqual([
    { blobs: ["google", "claimed", "/setup"], doubles: [200] },
    { blobs: ["google", "verified", "/sitemap.xml"], doubles: [200] },
  ]);
  // And: analytics outages never prevent access to the page
  bindings.CRAWLS.writeDataPoint = () => {
    throw Error("unavailable");
  };
  expect((await get("/security")).status).toBe(200);
});

test("downloads and missing pages stay out of search results", async () => {
  // Given: the site offers a receiver download and a custom missing page
  const { env } = standIns();
  // When: a search crawler requests each resource
  const get = (path: string) => worker.fetch(new Request("https://gbb.salir.one" + path), env);
  const zip = await get("/downloads/receiver.zip");
  const guide = await get("/faq");
  env.ASSETS.fetch = async () => new Response("missing", { status: 404 });
  const missing = await get("/unknown");
  // Then: the ZIP and missing page discourage indexing
  expect(zip.headers.get("x-robots-tag")).toBe("noindex");
  expect(missing.headers.get("x-robots-tag")).toBe("noindex");
  // And: the public guide remains indexable
  expect(guide.headers.has("x-robots-tag")).toBe(false);
});
