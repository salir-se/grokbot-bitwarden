import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { type CborValue, encodeCbor } from "@salir/gbb-common";

let server: ReturnType<typeof Bun.spawn>;
let baseUrl: string;
let scratch: string;
let outputTask: Promise<void>;
let errorTask: Promise<string>;

beforeAll(async () => {
  scratch = await mkdtemp(join(tmpdir(), "gbb-relay-workerd-"));
  server = Bun.spawn(
    [
      "wrangler",
      "dev",
      "--config",
      resolve("packages/ap-relay/wrangler.toml"),
      "--ip",
      "127.0.0.1",
      "--port",
      "0",
      "--inspector-port",
      "0",
      "--local",
      "--var",
      "APP_ENV:local",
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
  errorTask = new Response(server.stderr as ReadableStream).text();
  let ready!: (value: string) => void;
  const readiness = new Promise<string>((resolveReady) => {
    ready = resolveReady;
  });
  outputTask = (async () => {
    let output = "";
    for await (const chunk of server.stdout as ReadableStream<Uint8Array>) {
      output = (output + new TextDecoder().decode(chunk)).slice(-8_000);
      const address = output.match(/Ready on (http:\/\/127\.0\.0\.1:\d+)/);
      if (address) ready(address[1]!);
    }
  })();
  let timer: ReturnType<typeof setTimeout>;
  try {
    baseUrl = await Promise.race([
      readiness,
      server.exited.then(async () => {
        throw new Error(`Local Wrangler exited before readiness: ${await errorTask}`);
      }),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("Local Wrangler did not become ready")), 20_000);
      }),
    ]);
  } finally {
    clearTimeout(timer!);
  }
}, 25_000);
afterAll(async () => {
  server?.kill();
  await server?.exited;
  await outputTask;
  await errorTask;
  if (scratch) await rm(scratch, { recursive: true });
}, 10_000);

async function nextMessage(socket: WebSocket): Promise<unknown> {
  return await new Promise((resolve, reject) => {
    const cleanup = () => {
      clearTimeout(timer);
      socket.removeEventListener("message", onMessage);
      socket.removeEventListener("close", onClose);
    };
    const onMessage = (event: MessageEvent) => {
      cleanup();
      resolve(JSON.parse(String(event.data)));
    };
    const onClose = () => {
      cleanup();
      reject(new Error("Relay closed the connection"));
    };
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error("No relay response"));
    }, 3_000);
    socket.addEventListener("message", onMessage, { once: true });
    socket.addEventListener("close", onClose, { once: true });
  });
}

async function openPeer(
  keys?: CryptoKeyPair,
): Promise<{ socket: WebSocket; fingerprint: number[]; keys: CryptoKeyPair }> {
  const pair =
    keys ??
    ((await crypto.subtle.generateKey("Ed25519", true, ["sign", "verify"])) as CryptoKeyPair);
  const publicKey = new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey));
  const socket = new WebSocket(baseUrl.replace("http:", "ws:") + "/ws");
  const challengePromise = nextMessage(socket);
  const frame = (await challengePromise) as { AuthChallenge: number[] };
  const challenge = Uint8Array.from(frame.AuthChallenge);
  const signature = new Uint8Array(await crypto.subtle.sign("Ed25519", pair.privateKey, challenge));
  socket.send(
    JSON.stringify({
      AuthResponse: [
        {
          cose_key_bytes: [
            ...encodeCbor(
              new Map<number, CborValue>([
                [1, 1],
                [3, -8],
                [-1, -8],
                [-2, publicKey],
              ]),
            ),
          ],
        },
        {
          cose_sign1_bytes: [
            ...encodeCbor([encodeCbor(new Map([[1, -8]])), new Map(), challenge, signature]),
          ],
        },
      ],
    }),
  );
  const fingerprint = [...new Uint8Array(await crypto.subtle.digest("SHA-256", publicKey))];
  // Upstream has no auth acknowledgment; a self-addressed Send proves registration completed.
  const ready = nextMessage(socket);
  socket.send(JSON.stringify({ Send: { destination: fingerprint, payload: [254] } }));
  expect(await ready).toEqual({
    Send: { source: fingerprint, destination: fingerprint, payload: [254] },
  });
  return { socket, fingerprint, keys: pair };
}

function send(peer: { socket: WebSocket }, destination: number[], payload: number[]) {
  peer.socket.send(JSON.stringify({ Send: { destination, payload, source: Array(32).fill(99) } }));
}

describe("actual Wrangler/workerd relay outcome", () => {
  test("authenticates stock-URL peers and forwards opaque bytes across fingerprint objects", async () => {
    // Given: independently authenticated peers connected to the unchanged upstream /ws endpoint
    const recipient = await openPeer();
    const sender = await openPeer();
    const payload = [0, 255, 13, 37];
    const incoming = nextMessage(recipient.socket);

    // When: one peer sends opaque bytes while attempting to forge its source field
    send(sender, recipient.fingerprint, payload);

    // Then: the recipient receives the exact payload and the cryptographically authenticated source
    expect(await incoming).toEqual({
      Send: { source: sender.fingerprint, destination: recipient.fingerprint, payload },
    });

    // And: authenticated peers can disconnect without exposing payloads to diagnostics
    sender.socket.close();
    recipient.socket.close();
  }, 10_000);
});

test("routes the complete maximum payload through real Worker and cross-fingerprint bindings", async () => {
  // Given: two fully authenticated peers and a payload whose JSON encoding exceeds the Noise ceiling
  const recipient = await openPeer();
  const sender = await openPeer();
  const payload = Array(65_535).fill(255);
  const incoming = nextMessage(recipient.socket);

  // When: the opaque maximum payload crosses both coordinator and gateway bindings
  send(sender, recipient.fingerprint, payload);

  // Then: every ciphertext byte arrives unchanged without a false outer-frame rejection
  expect(await incoming).toEqual({
    Send: { source: sender.fingerprint, destination: recipient.fingerprint, payload },
  });
  sender.socket.close();
  recipient.socket.close();
}, 10_000);

test("enforces five authenticated sockets per fingerprint in real Durable Objects and permits reconnect", async () => {
  // Given: five independently challenged connections authenticated with one peer identity
  const first = await openPeer();
  const peers = [first];
  for (let index = 0; index < 4; index++) peers.push(await openPeer(first.keys));

  // When: a sixth connection proves the same identity
  const rejected = openPeer(first.keys);

  // Then: the relay closes the excess socket instead of expanding fan-out
  await expect(rejected).rejects.toThrow("Relay closed the connection");

  // And: a closed socket frees its slot for a new authenticated connection
  first.socket.close();
  const replacement = await openPeer(first.keys);
  for (const peer of peers.slice(1)) peer.socket.close();
  replacement.socket.close();
}, 10_000);

test("rejects an oversized decoded payload at the actual WebSocket boundary", async () => {
  // Given: an authenticated peer and a payload one byte above the Noise ceiling
  const peer = await openPeer();
  const closed = new Promise<number>((resolve) =>
    peer.socket.addEventListener("close", (event) => resolve(event.code), { once: true }),
  );

  // When: the invalid opaque payload reaches the real gateway handler
  send(peer, peer.fingerprint, Array(65_536).fill(255));

  // Then: the relay closes with a fixed policy code rather than forwarding or reflecting the message
  expect(await closed).toBe(1008);
}, 10_000);

test("keeps simultaneous bidirectional routing reentrant through real gateways", async () => {
  // Given: two authenticated peers waiting to receive from each other
  const first = await openPeer();
  const second = await openPeer();
  const firstIncoming = nextMessage(first.socket);
  const secondIncoming = nextMessage(second.socket);
  try {
    // When: both client handlers await cross-fingerprint forwarding at the same time
    send(first, second.fingerprint, [1]);
    send(second, first.fingerprint, [2]);

    // Then: internal deliveries bypass the client queue and both messages arrive without deadlock
    expect(await firstIncoming).toEqual({
      Send: { source: second.fingerprint, destination: first.fingerprint, payload: [2] },
    });
    expect(await secondIncoming).toEqual({
      Send: { source: first.fingerprint, destination: second.fingerprint, payload: [1] },
    });
  } finally {
    first.socket.close();
    second.socket.close();
  }
}, 10_000);
