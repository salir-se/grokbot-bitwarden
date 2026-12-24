import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { startLocalWrangler } from "../../../scripts/test/wrangler-harness.ts";

test("the Worker can reach prelogin but never follows an upstream redirect", async () => {
  // Given: a local identity server that first accepts prelogin, then redirects to a forbidden path
  const scratch = await mkdtemp(join(tmpdir(), "gbb-prelogin-"));
  const calls: string[] = [];
  const identity = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(request) {
      calls.push(request.method + " " + new URL(request.url).pathname);
      if (calls.length === 1) return Response.json({ kdf: 0, kdfIterations: 600000 });
      return new Response("private redirect", { status: 307, headers: { location: "/forbidden" } });
    },
  });
  let worker;
  try {
    // Replace only the destination. workerd must construct and perform the actual fetch.
    const { compatibility_date, compatibility_flags } = Bun.TOML.parse(
      await Bun.file("packages/mcp-plugin/wrangler.toml").text(),
    ) as { compatibility_date: string; compatibility_flags: string[] };
    const config = join(scratch, "wrangler.json");
    await Bun.write(
      config,
      JSON.stringify({
        name: "vault-relay-test",
        main: "worker.js",
        compatibility_date,
        compatibility_flags,
      }),
    );
    await Bun.write(
      join(scratch, "worker.js"),
      `
      import { createVaultRelay } from ${JSON.stringify(resolve("packages/mcp-plugin/src/vault-relay.ts"))};
      const relay = createVaultRelay({
        upstreamFetch: (url, init) => fetch("${identity.url.origin}" + new URL(url).pathname, init),
      });
      export default { fetch: request => relay.handle(request) };
    `,
    );
    worker = await startLocalWrangler(config);
    const url = worker.url + "/vault/identity/accounts/prelogin/password";
    const prelogin = () =>
      fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json", "x-vault-region": "us" },
        body: JSON.stringify({ email: "worker@example.invalid" }),
        redirect: "manual",
      });

    // When: the access page makes two separate attempts
    const accepted = await prelogin();
    const refused = await prelogin();

    // Then: the first returns usable settings and the second reveals no redirect details
    expect(accepted.status).toBe(200);
    expect(await accepted.json()).toEqual({ kdf: 0, kdfIterations: 600000 });
    expect(refused.status).toBe(502);
    expect(refused.headers.has("location")).toBe(false);
    expect(((await refused.json()) as { error: { code: string } }).error.code).toBe(
      "VAULT_UPSTREAM_UNAVAILABLE",
    );

    // And: neither the redirect target nor a retry received a request
    expect(calls).toEqual(["POST /accounts/prelogin/password", "POST /accounts/prelogin/password"]);
  } finally {
    await worker?.stop();
    identity.stop(true);
    await rm(scratch, { recursive: true, force: true });
  }
}, 30_000);
