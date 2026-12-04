import { expect, test } from "bun:test";

import worker from "./src/worker.ts";

test("the install host forwards /mcp and /pair to the companion", async () => {
  // Given: the owned install host and stand-ins for the companion and the static page
  const forwarded: string[] = [];
  const assets: string[] = [];
  const env = {
    MCP: {
      fetch(input: Request) {
        forwarded.push(`${input.method} ${input.url}`);
        return Promise.resolve(
          new Response("mcp", { status: 405, headers: { "content-type": "application/json" } }),
        );
      },
    },
    ASSETS: {
      fetch(input: Request) {
        assets.push(`${input.method} ${input.url}`);
        return Promise.resolve(new Response("page", { status: 200 }));
      },
    },
  };

  // When: a visitor opens the connector path and the install page
  const mcp = await worker.fetch(new Request("https://gbb.salir.one/mcp"), env);
  const pair = await worker.fetch(new Request("https://gbb.salir.one/pair/b.example"), env);
  const page = await worker.fetch(new Request("https://gbb.salir.one/"), env);
  const health = await worker.fetch(new Request("https://gbb.salir.one/health"), env);

  // Then: the connector path and the secret page path reach the companion
  expect(mcp.status).toBe(405);
  expect(await mcp.text()).toBe("mcp");
  expect(pair.status).toBe(405);
  expect(forwarded).toEqual([
    "GET https://gbb.salir.one/mcp",
    "GET https://gbb.salir.one/pair/b.example",
  ]);

  // And: the page and other paths stay on the static site
  expect(page.status).toBe(200);
  expect(health.status).toBe(200);
  expect(assets).toEqual(["GET https://gbb.salir.one/", "GET https://gbb.salir.one/health"]);
});
