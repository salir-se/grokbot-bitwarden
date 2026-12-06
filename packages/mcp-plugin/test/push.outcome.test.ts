import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

/** The actual sender passes its RequestInit through native workerd fetch to a local provider. */
let runtime: ReturnType<typeof Bun.spawn>;
let provider: ReturnType<typeof Bun.serve>;
let scratch: string;
let origin: string;
const readers: Promise<unknown>[] = [];
const calls: Array<{ path: string; encrypted: boolean }> = [];

beforeAll(async () => {
  scratch = await mkdtemp(join(tmpdir(), "gbb-push-workerd-"));
  provider = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(request) {
      const path = new URL(request.url).pathname;
      calls.push({
        path,
        encrypted:
          request.method === "POST" &&
          request.headers.get("authorization")?.startsWith("vapid ") === true &&
          request.headers.get("content-encoding") === "aes128gcm" &&
          (await request.arrayBuffer()).byteLength === 4096,
      });
      const status = /^\/[1-5][0-9]{2}$/.test(path) ? Number(path.slice(1)) : 500;
      return new Response(
        status === 304 ? null : "private provider diagnostics must remain unread",
        {
          status,
          headers: { location: new URL("/redirect-trap", request.url).href },
        },
      );
    },
  });

  const entry = join(scratch, "worker.ts");
  await Bun.write(
    entry,
    `import { createPushPort } from ${JSON.stringify(resolve("packages/mcp-plugin/src/push.ts"))};
export default {
  async fetch(request, env) {
    const mode = new URL(request.url).pathname.slice(1);
    const signer = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
    const receiver = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
    const encode = (buffer) => btoa(String.fromCharCode(...new Uint8Array(buffer))).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
    const expected = "https://fcm.googleapis.com/wp/synthetic-runtime-subscription";
    const port = createPushPort({
      WEB_PUSH_PUBLIC_KEY: encode(await crypto.subtle.exportKey("raw", signer.publicKey)),
      WEB_PUSH_PRIVATE_KEY: (await crypto.subtle.exportKey("jwk", signer.privateKey)).d,
    }, (endpoint, init) => {
      if (endpoint !== expected) throw new Error("UNEXPECTED_TEST_DESTINATION");
      // Only the destination is mapped to loopback; the complete production RequestInit reaches native fetch.
      return fetch(env.PROVIDER_ORIGIN + "/" + mode, init);
    });
    const result = await port.send({
      endpoint: mode === "unsafe" ? "https://localhost/private" : expected,
      keys: { p256dh: encode(await crypto.subtle.exportKey("raw", receiver.publicKey)), auth: encode(new Uint8Array(16).fill(7)) },
    }, "abcdefghijklmnopqrstuv", 60, () => mode !== "fenced");
    return Response.json(result);
  },
};`,
  );
  const built = await Bun.build({ entrypoints: [entry], outdir: scratch, target: "browser" });
  if (!built.success) throw new Error("PUSH_RUNTIME_FIXTURE_BUILD_FAILED");
  const production = Bun.TOML.parse(await Bun.file("packages/mcp-plugin/wrangler.toml").text()) as {
    compatibility_date: string;
    compatibility_flags: string[];
  };
  const config = join(scratch, "wrangler.json");
  await Bun.write(
    config,
    JSON.stringify({
      name: "gbb-push-runtime-fixture",
      main: join(scratch, "worker.js"),
      compatibility_date: production.compatibility_date,
      compatibility_flags: production.compatibility_flags,
      vars: { PROVIDER_ORIGIN: provider.url.origin },
    }),
  );
  runtime = Bun.spawn(
    [
      "wrangler",
      "dev",
      "--config",
      config,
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
      env: {
        PATH: process.env.PATH,
        HOME: process.env.HOME,
        TMPDIR: process.env.TMPDIR,
        WRANGLER_SEND_METRICS: "false",
        WRANGLER_WRITE_LOGS: "false",
      },
    },
  );
  readers.push(new Response(runtime.stderr as ReadableStream).arrayBuffer());
  let ready!: (value: string) => void;
  const readiness = new Promise<string>((resolveReady) => {
    ready = resolveReady;
  });
  readers.push(
    (async () => {
      let output = "";
      for await (const chunk of runtime.stdout as ReadableStream<Uint8Array>) {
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
      runtime.exited.then(() => {
        throw new Error("PUSH_RUNTIME_EXITED_BEFORE_READY");
      }),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("PUSH_RUNTIME_READINESS_TIMEOUT")), 30_000);
      }),
    ]);
  } finally {
    clearTimeout(timer!);
  }
}, 45_000);

afterAll(async () => {
  runtime?.kill();
  await runtime?.exited;
  await Promise.allSettled(readers);
  provider?.stop(true);
  if (scratch) await rm(scratch, { recursive: true, force: true });
}, 10_000);

test.each([201, 403, 404, 410])(
  "native Worker fetch reaches the provider and preserves status %i",
  async (status) => {
    // Given: the real configured Worker runtime and a loopback provider, with synthetic subscription keys.
    const before = calls.length;

    // When: the actual encryption/signing sender delegates to native fetch with every production option.
    const response = await fetch(origin + "/" + status);
    const result = await response.json();

    // Then: the provider is reached exactly once and only its bounded outcome is returned.
    expect(result).toEqual({
      outcome: status === 201 ? "accepted" : status === 404 || status === 410 ? "gone" : "failed",
      status,
    });
    expect(calls.slice(before)).toEqual([{ path: "/" + status, encrypted: true }]);
  },
  15_000,
);

test.each([300, 301, 302, 303, 304, 305, 306, 307, 308, 399])(
  "native Worker fetch never follows a provider redirect %i",
  async (status) => {
    // Given: the provider names a different destination, which must receive no credential-bearing request.
    const before = calls.length;

    // When: the actual sender receives a response in the entire redirect status range.
    const response = await fetch(origin + "/" + status);

    // Then: the redirect is refused without reaching the trap or exposing provider diagnostics.
    expect(await response.json()).toEqual({ outcome: "failed", status });
    expect(calls.slice(before)).toEqual([{ path: "/" + status, encrypted: true }]);
  },
  15_000,
);

test.each(["unsafe", "fenced"])(
  "native Worker sender refuses %s before outbound delivery",
  async (mode) => {
    // Given: an unapproved endpoint or a request whose current consent has been withdrawn.
    const before = calls.length;

    // When: the sender checks its normal destination and consent boundaries.
    const response = await fetch(origin + "/" + mode);

    // Then: no provider or redirect destination receives any request.
    expect(await response.json()).toEqual({
      outcome: "failed",
      failure: mode === "unsafe" ? "invalid_input" : "fenced",
    });
    expect(calls.length).toBe(before);
  },
  15_000,
);
