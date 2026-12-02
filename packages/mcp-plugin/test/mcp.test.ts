import { describe, expect, test } from "bun:test";

import mcpWorker, { buildMcpHealthResponse } from "../src/index.ts";

describe("@grokbot-bitwarden/mcp-plugin", () => {
  test("serves /health endpoint declaring non-secret Track 2 scope", async () => {
    const res = await mcpWorker.fetch(new Request("https://mcp.example.com/health"));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(buildMcpHealthResponse());
  });
});
