import { describe, expect, test } from "bun:test";

import { renderSVG } from "uqr";

import mcpWorker, { type McpPluginEnv } from "../src/index.ts";
import {
  type PairingAttemptView,
  PairingRoom,
  type PairingRuntime,
  type PairingSocket,
} from "../src/pairing-room.ts";
import { HOSTED_PUBLIC_ORIGIN, resolvePublicOrigin } from "../src/public-origin.ts";

const WORKERS_DEV = "https://gbb-companion.example-account.workers.dev";
const CONFIGURED = "https://vault.example.com";

class FakeSocket implements PairingSocket {
  readyState = 1;
  readonly received: string[] = [];
  attachment: unknown = null;

  constructor(private readonly deliver: (data: string) => void = () => {}) {}

  send(data: string): void {
    this.received.push(data);
    this.deliver(data);
  }

  close(): void {
    this.readyState = 3;
  }

  serializeAttachment(attachment: unknown): void {
    this.attachment = attachment;
  }

  deserializeAttachment(): unknown {
    return this.attachment;
  }
}

class MemoryRuntime implements PairingRuntime {
  readonly records = new Map<string, unknown>();
  readonly live: PairingSocket[] = [];
  alarm: number | null = null;

  readonly storage = {
    get: async (key: string) => this.records.get(key),
    put: async (key: string, value: unknown) => {
      this.records.set(key, structuredClone(value));
    },
    delete: async (key: string) => {
      this.records.delete(key);
    },
    getAlarm: async () => this.alarm,
    setAlarm: async (time: number) => {
      this.alarm = time;
    },
    deleteAlarm: async () => {
      this.alarm = null;
    },
  };

  sockets(): readonly PairingSocket[] {
    return this.live;
  }

  accept(socket: PairingSocket): void {
    this.live.push(socket);
  }
}

/** One Worker deployment bound to one in-memory room, with the room's requests recorded. */
function deployment(publicOrigin?: string) {
  const pending: Promise<void>[] = [];
  const seen: Request[] = [];
  let server: FakeSocket | null = null;
  const room: PairingRoom = new PairingRoom(new MemoryRuntime(), {
    webSocketPair: () => {
      server = new FakeSocket();
      const client = new FakeSocket((data) => {
        pending.push(room.webSocketMessage(server!, data));
      });
      return { 0: client, 1: server };
    },
  });
  const env: McpPluginEnv = {
    ...(publicOrigin !== undefined ? { PUBLIC_ORIGIN: publicOrigin } : {}),
    PAIRING_SESSIONS: {
      idFromName: () => "access-pages",
      get: () => ({
        fetch: (request: Request) => {
          seen.push(request);
          return room.handle(request);
        },
      }),
    },
  };
  const cookies: string[] = [];

  return {
    seen,
    fetch: async (url: string, init: RequestInit = {}) => {
      const headers = new Headers(init.headers);
      if (cookies.length > 0) headers.set("cookie", cookies.join("; "));
      const response = await mcpWorker.fetch(new Request(url, { ...init, headers }), env);
      const cookie = response.headers.get("set-cookie")?.split(";")[0];
      if (cookie) cookies.push(cookie);
      return response;
    },
    guide: async (mcpUrl: string) => {
      const response = await mcpWorker.fetch(
        new Request(mcpUrl, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            jsonrpc: "2.0",
            id: 1,
            method: "tools/call",
            params: { name: "bitwarden_pairing_guide", arguments: {} },
          }),
        }),
        env,
      );
      const payload = (await response.json()) as { result: { content: { text: string }[] } };
      return JSON.parse(payload.result.content[0]!.text) as Partial<PairingAttemptView> & {
        pairingLinkAvailable: boolean;
      };
    },
    handoffCode: async () => {
      const socket = server!;
      await room.webSocketMessage(socket, JSON.stringify({ type: "poll" }));
      while (pending.length > 0) await Promise.all(pending.splice(0));
      const state = socket.received
        .map((data) => JSON.parse(data) as { handoffSvgPath?: string })
        .findLast((message) => typeof message.handoffSvgPath === "string")!;
      return state.handoffSvgPath!.slice("/pair/qr/join/".length, -".svg".length);
    },
  };
}

const qr = (url: string) => renderSVG(url, { ecc: "M", border: 2 });

describe("the public access-page origin", () => {
  test("the hosted deployment keeps issuing links, codes and redirects on its own domain", async () => {
    // Given: the hosted companion, reached through its own domain without any origin setting
    const d = deployment();

    // When: Grok Bot asks for a pairing link and the owner opens it
    const attempt = await d.guide(`${HOSTED_PUBLIC_ORIGIN}/mcp`);
    // And: two image loads must leave admission available for the owner's first visit
    for (let i = 0; i < 2; i++) {
      const image = await d.fetch(attempt.qrSvgUrl!);
      expect(image.status).toBe(200);
      expect(image.headers.has("set-cookie")).toBe(false);
      expect(image.headers.has("location")).toBe(false);
      expect(await image.text()).toBe(qr(attempt.pageUrl!));
    }
    const opened = await d.fetch(attempt.pageUrl!);
    expect(opened.headers.has("set-cookie")).toBe(true);

    // Then: the link, its QR image and the page address all stay on the hosted domain
    expect(attempt.pageUrl).toStartWith(`${HOSTED_PUBLIC_ORIGIN}/pair/b.`);
    expect(attempt.qrSvgUrl).toBe(`${attempt.pageUrl}/qr.svg`);
    expect(opened.status).toBe(302);
    expect(opened.headers.get("location")).toMatch(
      /^https:\/\/gbb\.salir\.one\/pair\/s\.[A-Za-z0-9_-]{22}$/,
    );
  });

  test("a configured origin names the link, both QR codes and the redirect", async () => {
    // Given: a self-hosted companion on workers.dev whose operator configured a custom domain
    const d = deployment(`${CONFIGURED}/`);

    // When: a link is issued through workers.dev and its QR image, page and join code are read
    const attempt = await d.guide(`${WORKERS_DEV}/mcp`);
    const link = new URL(attempt.pageUrl!).pathname;
    const linkCode = await d.fetch(`${WORKERS_DEV}${link}/qr.svg`);
    const opened = await d.fetch(`${WORKERS_DEV}${link}`);
    const page = new URL(opened.headers.get("location")!).pathname;
    const socket = await d.fetch(`${WORKERS_DEV}${page}/ws`, {
      headers: { upgrade: "websocket", origin: CONFIGURED },
    });
    const code = await d.handoffCode();
    const joinCode = await d.fetch(`${WORKERS_DEV}/pair/qr/join/${code}.svg`);

    // Then: every address the owner sees or scans names the configured origin
    expect(attempt.pageUrl).toStartWith(`${CONFIGURED}/pair/b.`);
    expect(attempt.qrSvgUrl).toBe(`${attempt.pageUrl}/qr.svg`);
    expect(await linkCode.text()).toBe(qr(attempt.pageUrl!));
    expect(opened.headers.get("location")).toBe(`${CONFIGURED}${page}`);
    expect(socket.status).toBe(101);
    expect(await joinCode.text()).toBe(qr(`${CONFIGURED}/pair/join/${code}`));
  });

  test("an unconfigured self-hosted deployment derives its origin from the request", async () => {
    // Given: a companion deployed to workers.dev with no origin setting
    const d = deployment();

    // When: a link is issued and opened there
    const attempt = await d.guide(`${WORKERS_DEV}/mcp`);
    const opened = await d.fetch(attempt.pageUrl!);

    // Then: the owner is sent to this deployment, where the session exists, not to the hosted one
    expect(attempt.pageUrl).toStartWith(`${WORKERS_DEV}/pair/b.`);
    expect(opened.headers.get("location")).toStartWith(`${WORKERS_DEV}/pair/s.`);
  });

  test("the page socket accepts the configured origin and refuses every other one", async () => {
    // Given: a self-hosted companion with a configured origin and an opened page
    const d = deployment(CONFIGURED);
    const attempt = await d.guide(`${WORKERS_DEV}/mcp`);
    const page = new URL((await d.fetch(attempt.pageUrl!)).headers.get("location")!).pathname;

    // When: the page socket is opened from foreign origins and from the configured one
    const foreign = [];
    for (const origin of [
      WORKERS_DEV,
      HOSTED_PUBLIC_ORIGIN,
      "https://attacker.example",
      `${CONFIGURED}.example.org`,
      `${CONFIGURED}:8443`,
      "http://vault.example.com",
    ]) {
      foreign.push(
        (await d.fetch(`${CONFIGURED}${page}/ws`, { headers: { upgrade: "websocket", origin } }))
          .status,
      );
    }
    const own = await d.fetch(`${WORKERS_DEV}${page}/ws`, {
      headers: { upgrade: "websocket", origin: CONFIGURED },
    });

    // Then: only the configured origin gets a live socket
    for (const status of foreign) expect(status).toBe(409);
    expect(own.status).toBe(101);
  });

  test.each([
    "http://vault.example.com",
    "ftp://vault.example.com",
    "https://vault.example.com/pair",
    "https://owner:secret@vault.example.com",
    "https://vault.example.com/?next=1",
    "https://vault.example.com/#top",
    "vault.example.com",
    "not an origin",
  ])("an invalid configured origin %p fails closed instead of issuing links", async (value) => {
    // Given: a deployment whose operator configured an origin that is not a bare https origin
    const d = deployment(value);

    // When: a link is requested from Grok Bot and directly from the access-page route
    const attempt = await d.guide(`${WORKERS_DEV}/mcp`);
    const direct = await d.fetch(`${WORKERS_DEV}/pair/bootstrap`, { method: "POST" });

    // Then: no link is issued anywhere and the room is never asked for one
    expect(attempt.pairingLinkAvailable).toBe(false);
    expect(attempt.pageUrl).toBeUndefined();
    expect(direct.status).toBe(503);
    expect(((await direct.json()) as { error: { code: string } }).error.code).toBe(
      "PAIRING_UNAVAILABLE",
    );
    expect(d.seen).toHaveLength(0);
  });
});

describe("resolving the public origin", () => {
  test("a configured origin wins over the request and is normalized to a bare origin", () => {
    // Given: operator settings with and without a trailing slash, and a local loopback setting
    const request = `${WORKERS_DEV}/mcp`;

    // When: each is resolved against a workers.dev request
    const resolved = [
      resolvePublicOrigin({ PUBLIC_ORIGIN: `${CONFIGURED}/` }, request),
      resolvePublicOrigin({ PUBLIC_ORIGIN: ` ${CONFIGURED} ` }, request),
      resolvePublicOrigin({ PUBLIC_ORIGIN: "http://127.0.0.1:8787" }, request),
    ];

    // Then: the configured value is used exactly as an origin
    expect(resolved).toEqual([CONFIGURED, CONFIGURED, "http://127.0.0.1:8787"]);
  });

  test("without configuration the request decides, and only loopback keeps plain http", () => {
    // Given: an unset and an empty setting
    const unset = {};
    const empty = { PUBLIC_ORIGIN: "  " };

    // When: requests from a public host, a tunnel's plain-http hop and a local dev server resolve
    const resolved = [
      resolvePublicOrigin(unset, `${WORKERS_DEV}/pair/bootstrap`),
      resolvePublicOrigin(empty, "http://tunnel.example.com/mcp"),
      resolvePublicOrigin(unset, "http://localhost:8787/mcp"),
      resolvePublicOrigin(unset, "http://127.0.0.1:8787/mcp"),
    ];

    // Then: public hosts are always https, while local development stays on loopback http
    expect(resolved).toEqual([
      WORKERS_DEV,
      "https://tunnel.example.com",
      "http://localhost:8787",
      "http://127.0.0.1:8787",
    ]);
  });
});

describe("operator diagnostics on a self-hosted origin", () => {
  const token = "synthetic-admin-" + "a".repeat(32);
  const session = "s." + "a".repeat(22);

  function admin(publicOrigin?: string) {
    const calls: Request[] = [];
    const send = (pageUrl: string) =>
      mcpWorker.fetch(
        new Request(`${WORKERS_DEV}/admin/notifications/test`, {
          method: "POST",
          headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
          body: JSON.stringify({ pageUrl }),
        }),
        {
          MCP_ADMIN_TOKEN: token,
          ...(publicOrigin !== undefined ? { PUBLIC_ORIGIN: publicOrigin } : {}),
          PAIRING_SESSIONS: {
            idFromName: () => "access-pages",
            get: () => ({
              fetch: async (request: Request) => {
                calls.push(request);
                return Response.json({ requestState: "pending" }, { status: 202 });
              },
            }),
          },
        },
      );
    return { calls, send };
  }

  test("a test notification names a page on this deployment's public origin", async () => {
    // Given: a self-hosted companion with a configured origin
    const a = admin(CONFIGURED);

    // When: the operator names a page on the configured origin and one on the hosted domain
    const own = await a.send(`${CONFIGURED}/pair/${session}`);
    const hosted = await a.send(`${HOSTED_PUBLIC_ORIGIN}/pair/${session}`);

    // Then: only the page on this deployment's origin reaches the room
    expect(own.status).toBe(202);
    expect(hosted.status).toBe(400);
    expect(a.calls).toHaveLength(1);
  });

  test("an invalid configured origin disables the diagnostic instead of guessing", async () => {
    // Given: a deployment with an origin that carries a path
    const a = admin(`${CONFIGURED}/pair`);

    // When: the operator asks for a test notification
    const response = await a.send(`${CONFIGURED}/pair/${session}`);

    // Then: it is refused as unavailable and the room is not consulted
    expect(response.status).toBe(503);
    expect(a.calls).toHaveLength(0);
  });
});
