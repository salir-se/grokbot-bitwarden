import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import {
  PAIRING_CLIENT_HEADER,
  PAIRING_ORIGIN,
  type PairingAttemptView,
} from "../src/pairing-room.ts";

/**
 * Runs the configured Worker in local workerd, so the Durable Object's hibernation calls,
 * storage and alarms are exercised by the real runtime rather than by test doubles.
 */

const JOIN_CODE_PREFIX = "/pair/qr/join/";

let server: ReturnType<typeof Bun.spawn>;
let origin: string;
let scratch: string;
const readers: Promise<unknown>[] = [];

beforeAll(async () => {
  scratch = await mkdtemp(join(tmpdir(), "gbb-pairing-workerd-"));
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

/** Resolves with the next state message the page socket receives. */
function nextState(socket: WebSocket): Promise<Record<string, unknown>> {
  return new Promise((resolveMessage, reject) => {
    const timer = setTimeout(() => reject(new Error("No page state arrived")), 15_000);
    socket.onmessage = (event) => {
      clearTimeout(timer);
      resolveMessage(JSON.parse(String(event.data)) as Record<string, unknown>);
    };
    socket.onerror = () => {
      clearTimeout(timer);
      reject(new Error("The page socket failed"));
    };
  });
}

function openPage(path: string): Promise<WebSocket> {
  return new Promise((resolveSocket, reject) => {
    const socket = new WebSocket(`${origin.replace("http", "ws")}${path}/ws`);
    const timer = setTimeout(() => reject(new Error("The page socket did not open")), 15_000);
    socket.onopen = () => {
      clearTimeout(timer);
      resolveSocket(socket);
    };
    socket.onerror = () => {
      clearTimeout(timer);
      reject(new Error("The page socket did not open"));
    };
  });
}

describe("access page sessions in the Cloudflare runtime", () => {
  test("a claimed link opens a page whose sockets hibernate, count each other and hand off", async () => {
    // Given: a pairing link issued by the Worker, and an owner who opens it
    const attempt = (await (
      await fetch(`${origin}/pair/bootstrap`, { method: "POST" })
    ).json()) as PairingAttemptView;
    const claimed = await fetch(`${origin}${new URL(attempt.pageUrl).pathname}`, {
      redirect: "manual",
    });
    const path = new URL(claimed.headers.get("location")!).pathname;

    // When: two browsers open the page and the first asks for the current state
    const first = await openPage(path);
    const initial = await nextState(first);
    const second = await openPage(path);
    await nextState(second);
    first.send(JSON.stringify({ type: "poll" }));
    const polled = await nextState(first);

    // Then: the hibernating sockets are counted, and the current code leads to the same page
    expect(claimed.status).toBe(302);
    expect(initial).toMatchObject({ type: "state", openPages: 1 });
    expect(polled).toMatchObject({ type: "state", openPages: 2 });
    const codePath = String(polled.handoffSvgPath);
    const code = codePath.slice(JOIN_CODE_PREFIX.length, -".svg".length);
    const joined = await fetch(`${origin}/pair/join/${code}`, { redirect: "manual" });
    const image = await fetch(`${origin}${codePath}`);
    expect(joined.status).toBe(302);
    expect(joined.headers.get("location")).toBe(`${PAIRING_ORIGIN}${path}`);
    expect(image.headers.get("content-type")).toBe("image/svg+xml");

    // And: the page and its script reach a real browser with the strict headers
    const page = await fetch(`${origin}${path}`);
    const script = await fetch(`${origin}/pair/app.js`);
    expect(page.headers.get("content-security-policy")).toContain("frame-ancestors 'none'");
    expect(page.headers.get("x-frame-options")).toBe("DENY");
    expect(script.headers.get("content-type")).toBe("text/javascript; charset=utf-8");
    expect(await script.text()).toContain("new WebSocket");

    first.close(1000);
    second.close(1000);
  }, 30_000);

  test("a client cannot buy extra links by forging the internal caller address", async () => {
    // Given: one client that asks for a minute's worth of links, each time forging a
    // different internal caller address
    const issue = (forged: string) =>
      fetch(`${origin}/pair/bootstrap`, {
        method: "POST",
        headers: { [PAIRING_CLIENT_HEADER]: forged },
      });
    for (let index = 0; index < 20; index += 1) await issue(`203.0.113.${index}`);

    // When: it asks once more
    const limited = await issue("203.0.113.250");

    // Then: it is held back like any other request from its real address
    expect(limited.status).toBe(429);
    expect(limited.headers.get("retry-after")).toMatch(/^\d+$/);
  }, 30_000);
});
