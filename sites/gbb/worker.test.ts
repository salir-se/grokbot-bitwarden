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
  const health = await worker.fetch(new Request("https://gbb.salir.one/health"), env);

  // Then: the connector path and the secret page path reach the companion
  expect([mcp.status, pair.status]).toEqual([400, 400]);
  expect(await mcp.text()).toBe("companion");
  expect(forwarded.map((call) => `${call.method} ${call.path}`)).toEqual([
    "GET /mcp",
    "GET /pair/b.example",
  ]);

  // And: the page and other paths stay on the static site
  expect([page.status, health.status]).toEqual([200, 200]);
  expect(assets).toEqual(["GET /", "GET /health"]);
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

test("the deployment sends every forwarded path to the Worker before the static file handler", async () => {
  // Given: the Worker's own routing and the deployment configuration beside it
  const config = Bun.TOML.parse(await Bun.file(join(import.meta.dir, "wrangler.toml")).text()) as {
    assets: { run_worker_first: string[] };
  };
  const sentFirst = (path: string) =>
    config.assets.run_worker_first.some(
      (pattern) =>
        pattern === path || (pattern.endsWith("/*") && path.startsWith(pattern.slice(0, -1))),
    );

  // When: a POST arrives for each route the Worker code forwards
  // Then: each reaches the Worker first, because the static file handler only serves GET and POST
  for (const path of [
    "/mcp",
    "/admin",
    "/admin/notifications/test",
    "/pair/b.example",
    "/pair/s.example/ws",
    "/vault/identity/accounts/prelogin/password",
    "/vault/identity/connect/token",
    "/vault/api/sync",
  ]) {
    expect(sentFirst(path)).toBe(true);
  }

  // And: nothing else is taken away from the static site
  expect(sentFirst("/")).toBe(false);
  expect(sentFirst("/vault/other")).toBe(false);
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
