import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { VAULT_REGION_HEADER, VAULT_RELAY_BODY_CAP_BYTES } from "../src/vault-relay.ts";

/**
 * Runs the configured Worker in local workerd, so the vault-relay routing block is
 * exercised by the real Cloudflare runtime. Every case below is refused by the Worker
 * itself before any upstream call would happen, so this test never touches the network.
 */

const RELAY_ORIGIN_PATHS = {
  token: "/vault/identity/connect/token",
  prelogin: "/vault/identity/accounts/prelogin/password",
  sync: "/vault/api/sync",
} as const;

interface RelayErrorBody {
  ok: false;
  error: { code: string; message?: string };
}

let server: ReturnType<typeof Bun.spawn>;
let origin: string;
let scratch: string;
const readers: Promise<unknown>[] = [];

beforeAll(async () => {
  scratch = await mkdtemp(join(tmpdir(), "gbb-vault-relay-workerd-"));
  server = Bun.spawn(
    [
      "wrangler",
      "dev",
      "--config",
      resolve("packages/mcp-plugin/wrangler.toml"),
      "--ip",
      "127.0.0.1",
      "--port",
      "0",
      "--inspector-port",
      "0",
      "--local",
      "--persist-to",
      scratch,
    ],
    {
      cwd: resolve("."),
      stdout: "pipe",
      stderr: "pipe",
      env: { ...process.env, WRANGLER_SEND_METRICS: "false" },
    },
  );
  const errors = new Response(server.stderr as ReadableStream).text();
  readers.push(errors);
  let ready!: (value: string) => void;
  const readiness = new Promise<string>((resolveReady) => {
    ready = resolveReady;
  });
  readers.push(
    (async () => {
      let output = "";
      for await (const chunk of server.stdout as ReadableStream<Uint8Array>) {
        output = (output + new TextDecoder().decode(chunk)).slice(-8_000);
        const address = output.match(/Ready on (http:\/\/127\.0\.0\.1:\d+)/);
        if (address) ready(address[1]!);
      }
    })(),
  );

  let timer: ReturnType<typeof setTimeout>;
  try {
    origin = await Promise.race([
      readiness,
      server.exited.then(async () => {
        throw new Error(`Local Wrangler exited before readiness: ${await errors}`);
      }),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("Local Wrangler did not become ready")), 30_000);
      }),
    ]);
  } finally {
    clearTimeout(timer!);
  }
}, 45_000);

afterAll(async () => {
  server?.kill();
  await server?.exited;
  await Promise.allSettled(readers);
  if (scratch) await rm(scratch, { recursive: true, force: true });
}, 10_000);

describe("vault relay routing in the Cloudflare runtime", () => {
  test("the Worker still serves its health endpoint unchanged", async () => {
    // Given: the deployed Worker in local workerd
    // When: the health endpoint is queried
    const response = await fetch(`${origin}/health`);

    // Then: the companion reports healthy, so the relay changed no existing route
    expect(response.status).toBe(200);
    expect(((await response.json()) as { ok: boolean }).ok).toBe(true);
  }, 15_000);

  test("answers the Worker's usual 404 for relay paths outside the allow-list", async () => {
    // Given: relay prefixes addressed with unknown paths and a wrong method, each with a
    // valid region header so only the path/method allow-list decides
    const legacyAlias = await fetch(`${origin}/vault/identity/accounts/prelogin`, {
      method: "POST",
      headers: { [VAULT_REGION_HEADER]: "us" },
      body: "{}",
    });
    const extraSegment = await fetch(`${origin}/vault/identity/accounts/prelogin/password/extra`, {
      method: "POST",
      headers: { [VAULT_REGION_HEADER]: "us" },
      body: "{}",
    });
    const wrongMethod = await fetch(`${origin}${RELAY_ORIGIN_PATHS.sync}`, {
      method: "POST",
      headers: { [VAULT_REGION_HEADER]: "us" },
      body: "{}",
    });
    const barePrefix = await fetch(`${origin}/vault/api/`, {
      method: "GET",
      headers: { [VAULT_REGION_HEADER]: "us" },
    });

    // When: each answer is read
    const payloads = await Promise.all(
      [legacyAlias, extraSegment, wrongMethod, barePrefix].map(async (response) => ({
        status: response.status,
        body: (await response.json()) as RelayErrorBody,
        contentType: response.headers.get("content-type"),
        cacheControl: response.headers.get("cache-control"),
      })),
    );

    // Then: every case is refused with 404 NOT_FOUND in the Worker's usual JSON shape
    for (const payload of payloads) {
      expect(payload.status).toBe(404);
      expect(payload.body.error.code).toBe("NOT_FOUND");
      expect(payload.contentType).toContain("application/json");
      expect(payload.cacheControl).toBe("no-store");
    }
  }, 15_000);

  test("answers the fixed region errors before any upstream call", async () => {
    // Given: a token request without the region header, and one with an unknown region
    const missing = await fetch(`${origin}${RELAY_ORIGIN_PATHS.token}`, {
      method: "POST",
      body: "grant_type=password",
    });
    const unknown = await fetch(`${origin}${RELAY_ORIGIN_PATHS.token}`, {
      method: "POST",
      headers: { [VAULT_REGION_HEADER]: "ap" },
      body: "grant_type=password",
    });

    // Then: the relay answers its two fixed region errors
    expect(missing.status).toBe(400);
    expect(((await missing.json()) as RelayErrorBody).error.code).toBe("VAULT_REGION_REQUIRED");
    expect(unknown.status).toBe(400);
    expect(((await unknown.json()) as RelayErrorBody).error.code).toBe("VAULT_REGION_UNKNOWN");
  }, 15_000);

  test("refuses an oversized body with 413 before any upstream call", async () => {
    // Given: a token request whose body is one byte over the 64 KiB cap
    const tooLarge = await fetch(`${origin}${RELAY_ORIGIN_PATHS.token}`, {
      method: "POST",
      headers: {
        [VAULT_REGION_HEADER]: "us",
        "content-type": "application/x-www-form-urlencoded",
      },
      body: "x".repeat(VAULT_RELAY_BODY_CAP_BYTES + 1),
    });

    // Then: the relay refuses it with its fixed payload error before anything is forwarded
    expect(tooLarge.status).toBe(413);
    expect(((await tooLarge.json()) as RelayErrorBody).error.code).toBe("VAULT_PAYLOAD_TOO_LARGE");
  }, 15_000);

  test("refuses unauthenticated and cross-origin vault relay calls with 403 before any upstream call", async () => {
    // Given: valid-route, valid-region requests without an admitted access-page browser cookie or with a foreign Origin
    const unauthenticated = await fetch(`${origin}${RELAY_ORIGIN_PATHS.token}`, {
      method: "POST",
      headers: {
        [VAULT_REGION_HEADER]: "us",
        origin,
        "content-type": "application/x-www-form-urlencoded",
      },
      body: "grant_type=password",
    });
    const foreignOrigin = await fetch(`${origin}${RELAY_ORIGIN_PATHS.token}`, {
      method: "POST",
      headers: {
        [VAULT_REGION_HEADER]: "us",
        origin: "https://evil.example",
        "content-type": "application/x-www-form-urlencoded",
      },
      body: "grant_type=password",
    });

    // Then: the Worker refuses both with 403 before any upstream Bitwarden call happens
    expect(unauthenticated.status).toBe(403);
    expect(((await unauthenticated.json()) as RelayErrorBody).error.code).toBe(
      "VAULT_SESSION_REQUIRED",
    );
    expect(foreignOrigin.status).toBe(403);
    expect(((await foreignOrigin.json()) as RelayErrorBody).error.code).toBe(
      "VAULT_ORIGIN_FORBIDDEN",
    );
  }, 15_000);
});
