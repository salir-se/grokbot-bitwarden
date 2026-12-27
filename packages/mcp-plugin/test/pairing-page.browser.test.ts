import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";

import { ABRUPT_LOSS_CEILING_MS, decideBitwardenRelease } from "@salir/gbb-common";
import { renderSVG } from "uqr";

import { launchChromium } from "../../fill-executor/src/chromium-pipe.ts";
import { notificationAsset } from "../src/notification-assets.ts";
import { accessPage, noticePage, pairingAsset } from "../src/pairing-page.ts";
import { tokenResponseFor } from "./fixtures/unlock-token.ts";

/**
 * Real-browser smoke test: the actual access page HTML, script, style and
 * key-derivation worker are served with the page's own strict headers and loaded in
 * the pinned headless Chromium. The local server is a faithful stand-in for the
 * deployed page: it accepts the page's WebSocket and records every message, and it
 * records every relay request and answers with the fixed bodies the real relay passes
 * through. It proves the page connects, keeps its five-second poll alive with no
 * uncaught error, sends the prelogin request when Unlock is pressed and renders the
 * fixed wrong-credentials answer, reconnects after the server closes the socket,
 * still connects where the browser refuses IndexedDB, and does all of it without a
 * single content-security-policy violation — the narrow `'wasm-unsafe-eval'` addition
 * is the only relaxation and nothing else trips the policy. It also hides the page's tab
 * for real and measures that the heartbeat worker keeps the polls arriving about every
 * 1.5 s for at least 30 s, inside the five-second source lease. Skipped when no Chromium
 * binary is available.
 */

const PAGE_PATH = "/pair/s.smokesmokesmokesmokesmoke";
const SOCKET_PATH = `${PAGE_PATH}/ws`;
const INVITATION_CODE = "abcdefghijklmnopqrstuv";
const INVITATION_QR_PATH = `/pair/qr/join/${INVITATION_CODE}.svg`;

// The page's timing constants, read from the socket source so the waits track the
// real values instead of a copy that can drift.
const SOCKET_SOURCE = await Bun.file(new URL("../pairing-app/socket.ts", import.meta.url)).text();

function timingConstant(name: string): number {
  const match = new RegExp(`const ${name} = (\\d+);`).exec(SOCKET_SOURCE);
  if (!match) throw new Error(`timing constant ${name} not found in pairing-app/socket.ts`);
  return Number(match[1]);
}

const POLL_MS = timingConstant("POLL_MS");
const RETRY_MS = timingConstant("RETRY_MS");

/** The room states the stand-in reports, exactly as the room names them. */
type StandInRoomState =
  "opened" | "unlocked" | "awaiting_confirmation" | "active" | "suspended" | "revoked";

/** Every socket connection, socket message, and request the stand-in server has seen. */
const relay: {
  accountRevision: number;
  tokenReply: Record<string, unknown> | null;
  connections: number;
  messages: string[];
  /** Server arrival time of every poll, with the connection it came over. */
  polls: Array<{ connection: number; at: number }>;
  sockets: Array<{ close(): void; send(message: string): void }>;
  requests: Array<{ method: string; path: string }>;
  /** The session state the stand-in room reports; tests move it as the room moves. */
  state: StandInRoomState;
  /** The masked label the room was given, or null before the first unlock report. */
  account: string | null;
  challenge: { id: string; code: string | null; expiresAt: number } | null;
  approval?: { policy: unknown; mode: string; policyAsOfMs: number };
  deferDisconnect: boolean;
  completeDisconnect(): void;
  /** Sends the current state message to every open copy, as the real room broadcasts. */
  broadcastState(): void;
} = {
  accountRevision: 0,
  tokenReply: null,
  connections: 0,
  messages: [],
  polls: [],
  sockets: [],
  requests: [],
  state: "opened",
  account: null,
  challenge: null,
  deferDisconnect: false,
  completeDisconnect: () => {},
  broadcastState: () => {},
};

/** The prelogin answer of a real Argon2id account, in the relay's passthrough shape. */
const PRELOGIN_REPLY = { kdf: 1, kdfIterations: 3, kdfMemory: 16, kdfParallelism: 2 };

/** The fixed body Bitwarden sends for wrong credentials, classified by the page. */
const WRONG_CREDENTIALS_BODY = {
  error: "invalid_grant",
  error_description: "invalid_username_or_password",
  ErrorModel: { Message: "Username or password is incorrect. Try again." },
};

/** Collectors installed before any page script runs: CSP, uncaught errors, rejections. */
const COLLECTORS_SOURCE = `
window.__cspViolations = [];
document.addEventListener('securitypolicyviolation', (e) => window.__cspViolations.push(String(e.violatedDirective)));
window.__pageErrors = [];
window.onerror = (message, source, line, column, error) => {
  window.__pageErrors.push(error ? String(error.message) : String(message));
};
window.__unhandledRejections = [];
window.addEventListener('unhandledrejection', (event) => {
  const reason = event.reason;
  window.__unhandledRejections.push(reason instanceof Error ? String(reason.message) : String(reason));
});
`;

async function resolveChromium(): Promise<string | null> {
  if (process.env.CHROMIUM_BIN) return process.env.CHROMIUM_BIN;
  const cache = join(homedir(), ".cache/ms-playwright");
  try {
    const directory = (await readdir(cache))
      .filter((name) => /^chromium-\d+$/.test(name))
      .sort((a, b) => Number(b.split("-")[1]) - Number(a.split("-")[1]))[0];
    if (!directory) return null;
    return join(cache, directory, "chrome-linux64/chrome");
  } catch {
    return null;
  }
}

const CHROMIUM = await resolveChromium();

let scratch: string;
let server: ReturnType<typeof Bun.serve> | undefined;
let browser: Awaited<ReturnType<typeof launchChromium>> | undefined;
let pageExpired = false;

/**
 * Serves the real page assets with the real headers on an ephemeral loopback port,
 * accepts the page's WebSocket, and stands in for the relay with fixed bodies.
 */
let mobileV2 = false;
function startPageServer(): ReturnType<typeof Bun.serve> {
  let active: ReturnType<typeof Bun.serve>;
  // The stand-in keeps unlock reports scoped to each real socket, like the room.
  const unlockedSockets = new Set<object>();
  /** The fresh state message the real room sends on join and answers every poll with. */
  const stateMessage = () => ({
    type: "state",
    accountRevision: relay.accountRevision,
    openPages: 1,
    handoffSvgPath: INVITATION_QR_PATH,
    handoffExpiresInMs: 30_000,
    pairingExpiresInMs:
      relay.state === "active" || relay.state === "suspended" || relay.state === "revoked"
        ? null
        : 600_000,
    terminalReason: null,
    state: relay.state,
    account: relay.state === "opened" ? null : relay.account,
    challenge:
      relay.challenge && ["opened", "unlocked", "awaiting_confirmation"].includes(relay.state)
        ? { ...relay.challenge, expiresInMs: Math.max(0, relay.challenge.expiresAt - Date.now()) }
        : null,
    boundAt:
      relay.state === "active" || relay.state === "suspended" ? new Date().toISOString() : null,
    policy: null,
    mode: "ask_every_time",
    ...relay.approval,
    requests: [],
  });
  relay.broadcastState = () => {
    const message = JSON.stringify(stateMessage());
    for (const socket of relay.sockets) socket.send(message);
  };
  relay.completeDisconnect = () => {
    unlockedSockets.clear();
    relay.accountRevision += 1;
    relay.state = "opened";
    relay.account = null;
    relay.challenge = null;
    relay.broadcastState();
  };
  active = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch: async (request) => {
      const path = new URL(request.url).pathname;
      relay.requests.push({ method: request.method, path });
      if (path === SOCKET_PATH) {
        const upgraded = active.upgrade(request, { data: relay.connections });
        if (upgraded) return undefined;
        return new Response("websocket upgrade refused", { status: 501 });
      }
      if (path === "/vault/identity/accounts/prelogin/password") {
        return new Response(
          JSON.stringify(relay.tokenReply ? { kdf: 0, kdfIterations: 5_000 } : PRELOGIN_REPLY),
          {
            status: 200,
            headers: { "content-type": "application/json" },
          },
        );
      }
      if (path === "/vault/identity/connect/token") {
        return new Response(JSON.stringify(relay.tokenReply ?? WRONG_CREDENTIALS_BODY), {
          status: relay.tokenReply ? 200 : 400,
          headers: { "content-type": "application/json" },
        });
      }
      if (path === "/vault/api/sync") return Response.json({ ciphers: [] });
      if (path === INVITATION_QR_PATH)
        return new Response(renderSVG("https://example.com/synthetic-ui-review"), {
          headers: { "content-type": "image/svg+xml" },
        });
      if (path === PAGE_PATH)
        return pageExpired
          ? noticePage(410, "Pairing expired", "Start a new pairing to reconnect.")
          : accessPage(mobileV2);
      if (path === `${PAGE_PATH}/notifications`)
        return Response.json({
          available: false,
          enabled: false,
          publicKey: "",
          accountRevision: relay.accountRevision,
        });
      const asset = pairingAsset(path) ?? notificationAsset(path);
      if (asset) return asset;
      return new Response("not part of this smoke", { status: 404 });
    },
    websocket: {
      open(ws) {
        relay.connections += 1;
        relay.sockets.push(ws);
        ws.send(JSON.stringify(stateMessage()));
      },
      message(ws, message) {
        const text = String(message);
        relay.messages.push(text);
        // The stand-in room answers each poll with the fresh state and follows the
        // page's unlock and lock reports exactly as the room documents them: an
        // unlock report marks the session unlocked with the masked label, and a lock
        // report returns unlocked or waiting sessions to opened and suspends an
        // active one.
        let parsed: { type?: string; accountRevision?: number; account?: { label?: string } };
        try {
          parsed = JSON.parse(text) as {
            type?: string;
            accountRevision?: number;
            account?: { label?: string };
          };
        } catch {
          return;
        }
        if ((parsed.accountRevision ?? 0) !== relay.accountRevision) return;
        if (parsed.type === "poll") {
          relay.polls.push({ connection: Number(ws.data), at: Date.now() });
          ws.send(JSON.stringify(stateMessage()));
        } else if (parsed.type === "unlocked") {
          unlockedSockets.add(ws);
          relay.state =
            relay.state === "suspended"
              ? "active"
              : relay.challenge && relay.challenge.expiresAt > Date.now()
                ? "awaiting_confirmation"
                : "unlocked";
          relay.account = parsed.account?.label ?? null;
          relay.broadcastState();
        } else if (parsed.type === "bind") {
          relay.state = "awaiting_confirmation";
          relay.challenge = {
            id: Buffer.from(crypto.getRandomValues(new Uint8Array(16))).toString("base64url"),
            code: "123456",
            expiresAt: Date.now() + 120_000,
          };
          relay.broadcastState();
        } else if (parsed.type === "account.disconnect") {
          if (!relay.deferDisconnect) relay.completeDisconnect();
        } else if (parsed.type === "lock") {
          unlockedSockets.delete(ws);
          if (unlockedSockets.size > 0) return relay.broadcastState();
          if (relay.state === "unlocked" || relay.state === "awaiting_confirmation") {
            relay.state = "opened";
          } else if (relay.state === "active") {
            relay.state = "suspended";
          }
          relay.broadcastState();
        }
      },
      close(ws) {
        unlockedSockets.delete(ws);
        relay.sockets = relay.sockets.filter((socket) => socket !== ws);
        if (unlockedSockets.size === 0) {
          if (relay.state === "active") relay.state = "suspended";
          else if (relay.state === "unlocked" || relay.state === "awaiting_confirmation")
            relay.state = "opened";
        }
      },
    },
  });
  return active;
}

/** Launches the pinned browser once; every target of both tests shares it. */
async function ensureBrowser(): Promise<Awaited<ReturnType<typeof launchChromium>>> {
  if (browser) return browser;
  const extension = join(scratch, "extension");
  await mkdir(extension);
  await writeFile(
    join(extension, "manifest.json"),
    JSON.stringify({ manifest_version: 3, name: "gbb-smoke", version: "1.0" }),
  );
  browser = await launchChromium(extension, join(scratch, "profile"), CHROMIUM!);
  return browser;
}

/** Polls until the condition holds or the deadline passes, with one check on the edge. */
async function waitFor(
  description: string,
  condition: () => boolean | Promise<boolean>,
  deadlineMs: number,
): Promise<void> {
  const deadline = Date.now() + deadlineMs;
  while (Date.now() < deadline) {
    if (await condition()) return;
    await Bun.sleep(100);
  }
  if (!(await condition())) {
    throw new Error(`timed out waiting for ${description} after ${deadlineMs} ms`);
  }
}

beforeAll(async () => {
  scratch = await mkdtemp(join(tmpdir(), "gbb-pairing-page-browser-"));
  relay.connections = 0;
  relay.messages = [];
  relay.sockets = [];
  relay.requests = [];
  relay.state = "opened";
  relay.account = null;
  relay.challenge = null;
  server = startPageServer();
});

afterAll(async () => {
  await browser?.stop();
  server?.stop(true);
  await rm(scratch, { recursive: true, force: true }).catch(() => {});
});

test.skipIf(!CHROMIUM)(
  "approval controls agree across clock skew, repeated grants and expiry",
  async () => {
    // Given: the real access page has an admitted socket and its clock trails the room
    const active = await ensureBrowser();
    const connections = relay.connections;
    const { targetId } = await active.call("Target.createTarget", { url: "about:blank" });
    const { sessionId } = await active.call("Target.attachToTarget", { targetId, flatten: true });
    const evaluate = async (expression: string) =>
      (await active.call("Runtime.evaluate", { expression, returnByValue: true }, sessionId)).result
        .value;
    const selected = () =>
      evaluate(
        "Array.from(document.querySelectorAll('#approval-mode-controls input:checked'), input => input.id)",
      );
    const messages = relay.messages.length;
    const grantedAtMs = Date.now();
    const expiresAtMs = grantedAtMs + 600000;
    const timed = { revision: 1, allowance: { kind: "timed", grantedAtMs, expiresAtMs } };
    try {
      await active.call(
        "Page.navigate",
        { url: `http://127.0.0.1:${server!.port}${PAGE_PATH}` },
        sessionId,
      );
      await waitFor("connected page", () => relay.connections > connections, 5000);
      await evaluate(
        `Date.now = () => ${grantedAtMs - 250}; document.querySelector('#mode-timed').click(); document.querySelector('#duration-10-minutes').click()`,
      );
      relay.approval = { policy: timed, mode: "allow_all_timed", policyAsOfMs: grantedAtMs };
      relay.broadcastState();
      await waitFor(
        "first grant update",
        () => evaluate("document.querySelector('#allowance').textContent.includes('10:00')"),
        2000,
      );

      // When: the browser catches up and the room repeats the same active mode
      await evaluate(`Date.now = () => ${grantedAtMs + 1000}`);
      relay.approval.policyAsOfMs += 1000;
      relay.broadcastState();
      await waitFor(
        "active countdown",
        () => evaluate("document.querySelector('#allowance').textContent.includes('9:59')"),
        3000,
      );

      // Then: the mode, selected duration and stop action all describe the same grant
      expect(await selected()).toEqual(["mode-timed", "duration-10-minutes"]);
      expect(await evaluate("document.querySelector('#stop-allowance').hidden")).toBe(false);

      // When: the owner cancels an indefinite change and then stops the timed grant
      await evaluate("window.confirm = () => false; document.querySelector('#mode-until').click()");
      expect(await selected()).toEqual(["mode-timed", "duration-10-minutes"]);
      await evaluate("document.querySelector('#stop-allowance').click()");
      relay.approval = {
        policy: { revision: 2, allowance: null },
        mode: "ask_every_time",
        policyAsOfMs: grantedAtMs + 2000,
      };
      relay.broadcastState();
      await waitFor(
        "stop confirmation",
        () => evaluate("document.querySelector('#stop-allowance').hidden"),
        2000,
      );

      // Then: the old duration clears so clicking the same option can issue a second grant
      expect(await selected()).toEqual(["mode-ask"]);
      await evaluate("document.querySelector('#mode-timed').click()");
      relay.broadcastState();
      await evaluate("document.querySelector('#duration-10-minutes').click()");
      await waitFor(
        "second grant",
        () =>
          relay.messages.slice(messages).filter((m) => JSON.parse(m).type === "policy.set")
            .length === 2,
        2000,
      );

      // And: a restored grant reflects the original duration even with only one second left
      relay.approval = {
        policy: { ...timed, revision: 3 },
        mode: "allow_all_timed",
        policyAsOfMs: expiresAtMs - 1000,
      };
      await active.call("Page.reload", {}, sessionId);
      await waitFor(
        "restored grant",
        async () =>
          relay.connections > connections + 1 &&
          (await evaluate("document.querySelector('#allowance')?.textContent.includes('0:01')")),
        5000,
      );
      expect(await selected()).toEqual(["mode-timed", "duration-10-minutes"]);

      // And: expiry clears both selections without issuing another grant
      relay.approval.mode = "ask_every_time";
      relay.approval.policyAsOfMs = expiresAtMs;
      relay.broadcastState();
      await waitFor(
        "expiry",
        () => evaluate("document.querySelector('#stop-allowance').hidden"),
        2000,
      );
      expect(await selected()).toEqual(["mode-ask"]);
      expect(
        relay.messages
          .slice(messages)
          .map((m) => JSON.parse(m).type)
          .filter((t) => t === "policy.set" || t === "policy.stop"),
      ).toEqual(["policy.set", "policy.stop", "policy.set"]);
    } finally {
      delete relay.approval;
      await active.call("Target.closeTarget", { targetId });
    }
  },
  20000,
);

test.skipIf(!CHROMIUM)(
  "phone owner can request forced sign-out without opening the agent browser",
  async () => {
    // Given: the owner's admitted access page is connected and the agent browser is offline.
    const active = await ensureBrowser();
    const { targetId } = await active.call("Target.createTarget", { url: "about:blank" });
    const { sessionId } = await active.call("Target.attachToTarget", { targetId, flatten: true });
    const evaluate = async (expression: string) =>
      (await active.call("Runtime.evaluate", { expression, returnByValue: true }, sessionId)).result
        .value;
    const revision = relay.accountRevision;
    const id = crypto.randomUUID();
    const first = relay.messages.length;
    const hasAction = (action: string) =>
      relay.messages.slice(first).some((raw) => {
        const command = JSON.parse(raw);
        return (
          command.type === "browser.sessions" &&
          command.action === action &&
          command.accountRevision === revision &&
          (action !== "clear" || command.id === id)
        );
      });
    try {
      relay.state = "suspended";
      await active.call(
        "Emulation.setDeviceMetricsOverride",
        { width: 360, height: 800, deviceScaleFactor: 1, mobile: true },
        sessionId,
      );
      await active.call(
        "Page.navigate",
        { url: `http://127.0.0.1:${server!.port}${PAGE_PATH}` },
        sessionId,
      );
      await waitFor("the bound owner's session refresh", () => hasAction("refresh"), 5000);
      const frame = {
        type: "browser.sessions",
        accountRevision: revision,
        sourceGeneration: 0,
        enabled: true,
        online: false,
        version: "0.2.0",
        sites: [
          {
            id,
            website: "https://app.example.com",
            expiresAt: Date.now() + 100000,
            state: "scheduled",
          },
        ],
      };
      for (const socket of relay.sockets) socket.send(JSON.stringify(frame));
      await waitFor(
        "force sign out",
        () => evaluate("!!document.querySelector('#cleanup-sites button')?.offsetWidth"),
        5000,
      );

      // When: the owner confirms the selected website and its cookie scope.
      expect(
        await evaluate(`(() => {
        window.confirm = text => text.includes("example.com and its subdomains");
        document.querySelector("#cleanup-sites button").click();
        return document.documentElement.scrollWidth <= window.innerWidth;
      })()`),
      ).toBe(true);

      // Then: the browser sends the command without making a false success claim.
      await waitFor("one-site command", () => hasAction("clear"), 5000);
      expect(await evaluate("document.getElementById('cleanup-feedback').textContent")).toContain(
        "Waiting",
      );
      frame.sites[0]!.state = "pending";
      for (const socket of relay.sockets) socket.send(JSON.stringify(frame));
      await waitFor(
        "queued cleanup",
        () => evaluate("document.getElementById('cleanup-sites').textContent.includes('pending')"),
        5000,
      );
      expect(
        await evaluate("document.getElementById('browser-sessions').textContent"),
      ).not.toContain("Website data cleared");
    } finally {
      await active.call("Target.closeTarget", { targetId });
      relay.state = "opened";
    }
  },
  20000,
);

for (const viewport of [
  { name: "desktop", width: 1440, height: 1000 },
  { name: "mobile", width: 390, height: 844 },
]) {
  test.skipIf(!CHROMIUM)(
    `access-log download survives refresh and Disconnect on ${viewport.name}`,
    async () => {
      // Given: the real shipped access page in Chrome, with a metadata-only stand-in room.
      const active = await ensureBrowser();
      relay.state = "active";
      relay.account = "de***mo@example.invalid";
      const { targetId } = await active.call("Target.createTarget", { url: "about:blank" });
      const { sessionId } = await active.call("Target.attachToTarget", { targetId, flatten: true });
      const evaluate = async (expression: string) =>
        (
          await active.call(
            "Runtime.evaluate",
            { expression, returnByValue: true, awaitPromise: true },
            sessionId,
          )
        ).result.value;
      const downloads = join(scratch, `log-downloads-${viewport.name}`);
      await mkdir(downloads);
      const finished: string[] = [];
      const unsubscribe = active.onEvent!((event) => {
        if (event.method === "Browser.downloadProgress" && event.params?.state === "completed")
          finished.push(event.params.guid);
      });
      try {
        await active.call("Browser.setDownloadBehavior", {
          behavior: "allowAndName",
          downloadPath: downloads,
          eventsEnabled: true,
        });
        await active.call("Page.enable", {}, sessionId);
        await active.call(
          "Page.addScriptToEvaluateOnNewDocument",
          { source: COLLECTORS_SOURCE },
          sessionId,
        );
        await active.call(
          "Emulation.setDeviceMetricsOverride",
          {
            width: viewport.width,
            height: viewport.height,
            deviceScaleFactor: 1,
            mobile: viewport.name === "mobile",
          },
          sessionId,
        );
        await active.call(
          "Page.navigate",
          { url: `http://127.0.0.1:${server!.port}${PAGE_PATH}` },
          sessionId,
        );
        await waitFor(
          "the page socket",
          async () =>
            await evaluate(
              "!!window.__gbbPairingPage && document.getElementById('connection').textContent === 'Connected'",
            ),
          5000,
        );
        relay.state = "active";
        relay.account = "de***mo@example.invalid";
        relay.broadcastState();
        await waitFor(
          "the live log controls",
          async () =>
            await evaluate(
              "!!window.__gbbPairingPage && !!document.getElementById('disconnect')?.getClientRects().length",
            ),
          5000,
        );
        const requestId = "r.abcdefghijklmnopqrstuv";
        const operationId = "12345678-1234-4234-8234-123456789012";
        const frame = {
          channel: "gbb-hosted-v1",
          kind: "context",
          connection: "c.abcdefghijklmnopqrstuv",
          accountRevision: relay.accountRevision,
          receiver: null,
          source: null,
          requests: [
            {
              operation_id: operationId,
              request_id: requestId,
              website: "https://example.com",
              reason: "PRIVATE_REASON",
              fields: 3,
              mode: "login",
              expires_at_ms: Date.now() + 120000,
              state: "ready",
              fields_filled: [],
              allowance_revision: 3,
            },
          ],
          receipts: [] as object[],
        };
        const logRecords = () =>
          evaluate(
            "JSON.parse(sessionStorage.getItem('gbb-access-log:'+location.pathname))?.records ?? []",
          );
        for (const socket of relay.sockets) socket.send(JSON.stringify(frame));
        await waitFor(
          "the requested role metadata",
          async () =>
            (await logRecords()).some(
              (record: any) => record.entry.event === "fill" && record.entry.state === "ready",
            ),
          5000,
        );
        frame.requests = [];
        frame.receipts = [
          {
            operation_id: operationId,
            request_id: requestId,
            state: "filled",
            fields_filled: ["username", "password"],
          },
        ];
        for (const socket of relay.sockets) socket.send(JSON.stringify(frame));
        await waitFor(
          "the reported fill",
          async () =>
            (await logRecords()).some(
              (record: any) => record.entry.event === "fill" && record.entry.state === "filled",
            ),
          5000,
        );

        // When: this tab refreshes, the owner presses Disconnect, then refreshes again.
        const connectionsBeforeReload = relay.connections;
        await active.call("Page.reload", {}, sessionId);
        await waitFor(
          "the replacement transport",
          () => relay.connections > connectionsBeforeReload,
          5000,
        );
        await waitFor(
          "the reloaded socket",
          async () =>
            await evaluate(
              "!!window.__gbbPairingPage && document.getElementById('connection').textContent === 'Connected'",
            ),
          5000,
        );
        relay.state = "active";
        relay.account = "de***mo@example.invalid";
        relay.broadcastState();
        await waitFor(
          "the refreshed connected page",
          async () =>
            await evaluate(
              "!!window.__gbbPairingPage && !!document.getElementById('disconnect')?.getClientRects().length",
            ),
          5000,
        );
        const revision = relay.accountRevision;
        await evaluate("document.getElementById('disconnect').click()");
        await waitFor(
          "the real disconnect acknowledgement",
          () => relay.accountRevision > revision,
          5000,
        );
        await active.call("Page.reload", {}, sessionId);
        await waitFor(
          "the disconnected log control",
          async () =>
            await evaluate(
              "!!window.__gbbPairingPage && !!document.getElementById('download-access-log')?.getClientRects().length && !!document.getElementById('unlock-form')?.getClientRects().length",
            ),
          5000,
        );
        await evaluate("document.getElementById('download-access-log').click()");
        await waitFor("the actual JSONL file download", () => finished.length === 1, 5000);

        // Then: Chrome saves a real JSONL file retaining both input evidence and the cutoff.
        const content = await Bun.file(join(downloads, finished[0]!)).text();
        const rows = content
          .trim()
          .split("\n")
          .map((line) => JSON.parse(line));
        expect(rows[0]).toMatchObject({
          type: "access_log",
          scope: "this_tab",
          refresh_retention: "session_storage",
        });
        expect(
          rows.some(
            (row) =>
              row.event === "fill" &&
              row.state === "filled" &&
              row.fields_filled.join() === "username,password",
          ),
        ).toBe(true);
        expect(rows.some((row) => row.event === "disconnect" && row.state === "requested")).toBe(
          true,
        );
        expect(content).not.toContain("PRIVATE_REASON");
        expect(content).not.toContain("example.invalid");
        expect(content).not.toContain(PAGE_PATH);
        expect(content).not.toContain(operationId);
        expect(await evaluate("document.documentElement.scrollWidth <= innerWidth")).toBe(true);
        expect(
          await evaluate(
            "window.__cspViolations.length+window.__pageErrors.length+window.__unhandledRejections.length",
          ),
        ).toBe(0);

        // And: expiry cannot strand that tab's retained evidence or revive its connection.
        pageExpired = true;
        const connectionsBeforeExpiry = relay.connections;
        const vaultRequestsBeforeExpiry = relay.requests.filter((request) =>
          request.path.startsWith("/vault/"),
        ).length;
        await active.call("Page.reload", {}, sessionId);
        await waitFor(
          "the read-only expired page",
          async () =>
            await evaluate(
              "document.getElementById('download-access-log')?.disabled === false && !document.getElementById('unlock') && !window.__gbbPairingPage",
            ),
          5000,
        );
        await evaluate("document.getElementById('download-access-log').click()");
        await waitFor("the expired-page JSONL download", () => finished.length === 2, 5000);
        const expiredRows = (await Bun.file(join(downloads, finished[1]!)).text())
          .trim()
          .split("\n")
          .map((line) => JSON.parse(line));
        expect(expiredRows.some((row) => row.event === "fill" && row.state === "filled")).toBe(
          true,
        );
        expect(relay.connections).toBe(connectionsBeforeExpiry);
        expect(relay.requests.filter((request) => request.path.startsWith("/vault/")).length).toBe(
          vaultRequestsBeforeExpiry,
        );
      } finally {
        pageExpired = false;
        unsubscribe();
        await active.call("Browser.setDownloadBehavior", { behavior: "default" });
        await active.call("Target.closeTarget", { targetId });
        relay.state = "opened";
        relay.account = null;
      }
    },
    25000,
  );
}

describe("the access page in the pinned browser", () => {
  test.skipIf(!CHROMIUM)(
    "connects, keeps polling, unlocks through the relay and reconnects without one CSP violation",
    async () => {
      // Given: the real page assets served with the page's strict headers, a server
      // that accepts the page's socket, and relay routes answered with fixed bodies
      const active = await ensureBrowser();
      const origin = `http://127.0.0.1:${server!.port}`;
      const connectionsBefore = relay.connections;
      const messagesBefore = relay.messages.length;
      const loadStartedAt = Date.now();

      // When: the page opens with the violation and error collectors installed before load
      const { targetId } = await active.call("Target.createTarget", { url: "about:blank" });
      const { sessionId } = await active.call("Target.attachToTarget", {
        targetId,
        flatten: true,
      });
      await active.call("Page.enable", {}, sessionId);
      await active.call(
        "Page.addScriptToEvaluateOnNewDocument",
        { source: COLLECTORS_SOURCE },
        sessionId,
      );
      await active.call("Page.navigate", { url: `${origin}${PAGE_PATH}` }, sessionId);

      const evaluate = async (expression: string) =>
        (await active.call(
          "Runtime.evaluate",
          { expression, returnByValue: true, awaitPromise: true },
          sessionId,
        )) as { result?: { value?: unknown } };

      // Then: the socket the page opened reaches the server
      await waitFor(
        "the page's socket to connect",
        () => relay.connections > connectionsBefore,
        5_000,
      );

      // And: the unlock form is present with the Disconnect button hidden
      const formPresent = await evaluate(
        "({ href: location.href, form: !!document.getElementById('unlock-form'), region: !!document.getElementById('unlock-region'), email: !!document.getElementById('unlock-email'), password: !!document.getElementById('unlock-password'), lockHidden: document.getElementById('disconnect')?.hidden === true, status: document.getElementById('unlock-status')?.textContent ?? '' })",
      );
      expect((formPresent.result?.value as { form: boolean }).form).toBe(true);
      expect((formPresent.result?.value as { lockHidden: boolean }).lockHidden).toBe(true);

      // And: the worker loads and derives Argon2id through WebAssembly, plus PBKDF2,
      // with neither request violating the policy
      const argon = await evaluate(
        `(async () => {
          const worker = new Worker('/pair/kdf-worker.js');
          return await new Promise((resolve, reject) => {
            worker.onmessage = (e) => resolve(e.data);
            worker.onerror = () => reject(new Error('worker failed to load'));
            worker.postMessage({ id: 1, password: new TextEncoder().encode('smoke-password'), salt: 'smoke@example.invalid', config: { kdf: 1, iterations: 2, memoryMiB: 16, parallelism: 1 } });
          }).then((reply) => ({ ok: reply.ok, code: reply.code ?? null, keyLength: reply.masterKey ? reply.masterKey.length : 0 }));
        })()`,
      );
      expect((argon.result?.value as { ok: boolean }).ok).toBe(true);
      expect((argon.result?.value as { keyLength: number }).keyLength).toBe(32);

      // And: the page keeps its liveness poll alive over one full interval with no
      // uncaught error — a broken timer would stop after the very first poll
      const pollCount = () =>
        relay.messages.slice(messagesBefore).filter((message) => {
          try {
            return (JSON.parse(message) as { type?: string }).type === "poll";
          } catch {
            return false;
          }
        }).length;
      await waitFor(
        "the second real liveness poll",
        () => pollCount() >= 2,
        Math.max(0, POLL_MS + 2_000 - (Date.now() - loadStartedAt)),
      );
      expect(pollCount()).toBeGreaterThanOrEqual(2);
      const afterPolls = await evaluate(
        "({ errors: window.__pageErrors, rejections: window.__unhandledRejections })",
      );
      expect(afterPolls.result?.value).toEqual({ errors: [], rejections: [] });

      // When: the form is filled with obviously fake values and Unlock is pressed
      const requestsBefore = relay.requests.length;
      await evaluate(
        `(() => {
          document.getElementById('unlock-email').value = 'smoke@example.invalid';
          document.getElementById('unlock-password').value = 'smoke-password-value';
          document.getElementById('unlock-button').click();
          return true;
        })()`,
      );

      // Then: fetch really ran: the server received the prelogin request
      await waitFor(
        "the prelogin request to reach the server",
        () =>
          relay.requests
            .slice(requestsBefore)
            .some(
              (request) =>
                request.method === "POST" &&
                request.path === "/vault/identity/accounts/prelogin/password",
            ),
        15_000,
      );

      // And: the page shows its fixed message for refused credentials
      await waitFor(
        "the wrong-credentials message",
        async () =>
          (await evaluate("document.getElementById('unlock-status')?.textContent ?? ''")).result
            ?.value === "The e-mail or master password is not correct.",
        15_000,
      );

      // When: the server closes the socket
      const connectionsAfterUnlock = relay.connections;
      relay.sockets[relay.sockets.length - 1]!.close();

      // Then: the page reconnects within its own retry window and shows Connected again
      await waitFor(
        "the page to reconnect its socket",
        () => relay.connections > connectionsAfterUnlock,
        RETRY_MS + 2_500,
      );
      await waitFor(
        "the Connected label to return",
        async () =>
          (await evaluate("document.getElementById('connection')?.textContent ?? ''")).result
            ?.value === "Connected",
        5_000,
      );

      // And: no uncaught error and still not one content-security-policy violation
      // anywhere on the page, through connect, unlock and reconnect
      const final = await evaluate(
        "({ errors: window.__pageErrors, rejections: window.__unhandledRejections, violations: window.__cspViolations })",
      );
      expect(final.result?.value).toEqual({ errors: [], rejections: [], violations: [] });
    },
    60_000,
  );

  test.skipIf(!CHROMIUM)(
    "login exposes Disconnect and access controls, and Disconnect returns to a reusable login card",
    async () => {
      // Given: the real page, real derivation worker and a synthetic vault sign-in.
      const active = await ensureBrowser();
      relay.state = "opened";
      relay.account = null;
      relay.tokenReply = await tokenResponseFor("browser-test-master", "owner@example.com");
      const connectionsBefore = relay.connections;
      const { targetId } = await active.call("Target.createTarget", { url: "about:blank" });
      const { sessionId } = await active.call("Target.attachToTarget", { targetId, flatten: true });
      await active.call("Page.enable", {}, sessionId);
      await active.call(
        "Page.addScriptToEvaluateOnNewDocument",
        { source: COLLECTORS_SOURCE },
        sessionId,
      );
      const evaluate = async (expression: string) =>
        (await active.call("Runtime.evaluate", { expression, returnByValue: true }, sessionId))
          .result.value;
      const visible = async (id: string) =>
        (await evaluate(`document.getElementById('${id}').getClientRects().length > 0`)) as boolean;
      const capture = async (state: string) => {
        if (process.env.UI_VERIFY !== "1") return;
        const output = join(import.meta.dir, "../../../.output/ui-review");
        await mkdir(output, { recursive: true });
        for (const [name, width, height] of [
          ["desktop", 1440, 1000],
          ["mobile", 390, 844],
        ] as const) {
          await active.call(
            "Emulation.setDeviceMetricsOverride",
            { width, height, deviceScaleFactor: 1, mobile: name === "mobile" },
            sessionId,
          );
          expect(await evaluate("document.documentElement.scrollWidth <= innerWidth")).toBe(true);
          const { cssContentSize } = await active.call("Page.getLayoutMetrics", {}, sessionId);
          const shot = await active.call(
            "Page.captureScreenshot",
            {
              format: "png",
              captureBeyondViewport: true,
              clip: { x: 0, y: 0, width, height: Math.ceil(cssContentSize.height), scale: 1 },
            },
            sessionId,
          );
          await writeFile(
            join(output, `account-${state}-${name}.png`),
            Buffer.from(shot.data, "base64"),
          );
        }
        await active.call(
          "Emulation.setDeviceMetricsOverride",
          { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false },
          sessionId,
        );
      };
      try {
        await active.call(
          "Page.navigate",
          { url: `http://127.0.0.1:${server!.port}${PAGE_PATH}` },
          sessionId,
        );
        await waitFor("the login page socket", () => relay.connections > connectionsBefore, 5_000);

        const fonts = await active.call(
          "Runtime.evaluate",
          {
            awaitPromise: true,
            returnByValue: true,
            expression: `(async () => { await document.fonts.ready; await Promise.all(['400 16px "Roboto Condensed"', '700 16px "Roboto Condensed"', '500 16px "Roboto Slab"'].map(face => document.fonts.load(face))); return [...document.fonts].map(face => ({family: face.family, status: face.status})); })()`,
          },
          sessionId,
        );
        expect(fonts.result.value).toHaveLength(3);
        expect(
          fonts.result.value.every((font: { status: string }) => font.status === "loaded"),
        ).toBe(true);

        // Then: support is offered as a readable yellow coffee button with the same destination.
        const coffee = await evaluate(
          `(() => {const a=document.querySelector('a.coffee-button');if(!a)return null;const style=getComputedStyle(a);return {background:style.backgroundColor,color:style.color,height:a.getBoundingClientRect().height,href:a.href};})()`,
        );
        expect(coffee).toMatchObject({
          background: "rgb(255, 221, 0)",
          color: "rgb(0, 0, 0)",
          href: "https://buymeacoffee.com/salir",
        });
        expect(coffee.height).toBeGreaterThanOrEqual(44);

        // And: the current QR invitation can be copied without revealing the page address.
        await active.call("Browser.grantPermissions", {
          origin: `http://127.0.0.1:${server!.port}`,
          permissions: ["clipboardReadWrite", "clipboardSanitizedWrite"],
        });
        await active.call("Page.bringToFront", {}, sessionId);
        await waitFor(
          "the current invitation",
          async () => await evaluate("!document.getElementById('copy-invitation').disabled"),
          5000,
        );
        await active.call(
          "Runtime.evaluate",
          {
            expression: "document.getElementById('copy-invitation').click()",
            userGesture: true,
          },
          sessionId,
        );
        await waitFor(
          "copy feedback",
          async () =>
            await evaluate(
              "document.getElementById('invitation-status').textContent === 'Invitation copied'",
            ),
          5000,
        );
        const copied = await active.call(
          "Runtime.evaluate",
          {
            expression: `navigator.clipboard.readText().then(value => value === location.origin + '/pair/join/${INVITATION_CODE}')`,
            awaitPromise: true,
            returnByValue: true,
          },
          sessionId,
        );
        expect(copied.result.value).toBe(true);
        const firstSeconds = await evaluate(
          "parseInt(document.getElementById('handoff-countdown').textContent)",
        );
        expect(firstSeconds).toBeGreaterThan(0);
        expect(firstSeconds).toBeLessThanOrEqual(30);
        await waitFor(
          "the invitation countdown to advance",
          async () =>
            (await evaluate("parseInt(document.getElementById('handoff-countdown').textContent)")) <
            firstSeconds,
          2000,
        );
        expect(await visible("pairing-window")).toBe(true);

        // Then: the initial card offers login, without connection or access controls.
        expect(await visible("unlock-form")).toBe(true);
        for (const id of [
          "approvals",
          "session",
          "disconnect",
          "unlock-code-row",
          "challenge",
          "renew",
          "durations",
          "until-warning",
          "allowance",
          "stop-allowance",
        ])
          expect(await visible(id), id).toBe(false);
        expect(
          await evaluate(
            "document.getElementById('approve') === null && document.getElementById('lock') === null",
          ),
        ).toBe(true);

        await capture("login");
        // When: another copy reports connected metadata without unlocking this browser.
        relay.state = "active";
        relay.broadcastState();
        await waitFor("the shared connected card", () => visible("disconnect"), 5000);
        expect(await visible("unlock-form")).toBe(false);
        expect(await visible("approvals")).toBe(true);
        relay.state = "opened";
        relay.broadcastState();
        await waitFor("the unconnected card", () => visible("unlock-form"), 5000);

        for (let cycle = 0; cycle < 2; cycle += 1) {
          const bindCount = relay.messages.filter(
            (text) => JSON.parse(text).type === "bind",
          ).length;
          // When: the owner logs in on this same page.
          await evaluate(
            `(() => { document.getElementById('unlock-email').value = 'owner@example.com'; document.getElementById('unlock-password').value = 'browser-test-master'; document.getElementById('unlock-form').dispatchEvent(new Event('submit', {bubbles:true,cancelable:true})); })()`,
          );
          await waitFor(
            "the locally connected card",
            async () => await visible("disconnect"),
            5_000,
          );

          // Then: login is gone; Disconnect and access controls are visible, with automatic inline verification.
          expect(await visible("unlock-form")).toBe(false);
          expect(await visible("approvals")).toBe(true);
          expect(await evaluate("document.getElementById('unlock-heading').textContent")).toBe(
            "Bitwarden connected",
          );
          expect(await evaluate("document.getElementById('unlock-password').value")).toBe("");
          const alignment = await evaluate(`(() => {
            const card = document.getElementById('unlock').getBoundingClientRect();
            const button = document.getElementById('disconnect').getBoundingClientRect();
            return {status:getComputedStyle(document.getElementById('unlock-status')).textAlign,
              binding:getComputedStyle(document.getElementById('session')).textAlign,
              centered:Math.abs((button.left+button.right-card.left-card.right)/2)<1};
          })()`);
          expect(alignment).toEqual({ status: "center", binding: "center", centered: true });
          await waitFor(
            "automatic first-pairing confirmation",
            async () => await visible("challenge"),
            5_000,
          );
          expect(relay.messages.filter((text) => JSON.parse(text).type === "bind").length).toBe(
            bindCount + 1,
          );
          expect(await evaluate("document.getElementById('challenge-code').textContent")).toBe(
            "123-456",
          );
          relay.state = "active";
          relay.broadcastState();
          await waitFor(
            "the old confirmation to disappear",
            async () => !(await visible("challenge")),
            5_000,
          );

          if (cycle === 0) await capture("connected");
          // When: the owner disconnects during a transport outage on the first cycle.
          if (cycle === 0) {
            relay.sockets.at(-1)!.close();
            await waitFor(
              "the disconnected transport",
              async () =>
                (await evaluate("document.getElementById('connection').textContent")) ===
                "Reconnecting",
              5_000,
            );
          }
          const oldRevision = relay.accountRevision;
          expect(
            await evaluate(
              `(() => { document.getElementById('disconnect').click(); return {form:document.getElementById('unlock-form').hidden,access:document.getElementById('approvals').hidden,disconnect:document.getElementById('disconnect').hidden}; })()`,
            ),
          ).toEqual({ form: false, access: true, disconnect: true });
          await waitFor(
            "the shared account reset",
            () => relay.accountRevision === oldRevision + 1,
            5_000,
          );
          await waitFor(
            "the reset snapshot",
            async () =>
              (await evaluate("document.getElementById('binding').textContent")) ===
              "Not connected to Bitwarden yet",
            5_000,
          );

          if (cycle === 0) await capture("disconnected");
          // Then: the old snapshot cannot bring back the connected card or access controls.
          relay.sockets.at(-1)!.send(
            JSON.stringify({
              type: "state",
              accountRevision: oldRevision,
              state: "active",
              account: "old***@example.com",
            }),
          );
          await Bun.sleep(20);
          expect(await visible("unlock-form")).toBe(true);
          expect(await visible("approvals")).toBe(false);
        }
        // When: the server expires the unfinished pairing after the last disconnect.
        relay.sockets.at(-1)!.send(
          JSON.stringify({
            type: "state",
            accountRevision: relay.accountRevision,
            state: "revoked",
            terminalReason: "pairing_expired",
            pairingExpiresInMs: 0,
            account: null,
            challenge: null,
            policy: null,
            requests: [],
            mode: "ask_every_time",
            openPages: 0,
            handoffSvgPath: "",
            handoffExpiresInMs: 0,
            boundAt: null,
          }),
        );

        // Then: the page becomes inert and asks for a fresh pairing link.
        await waitFor("the pairing expiry notice", () => visible("page-ended"), 5000);
        expect(await evaluate("document.getElementById('page-ended').textContent")).toBe(
          "Pairing time expired. Ask Grok Bot for a new link.",
        );
        expect(await visible("unlock")).toBe(false);
        expect(await visible("handoff-panel")).toBe(false);
        expect(await evaluate("document.getElementById('copy-invitation').disabled")).toBe(true);
        expect(
          await evaluate(
            "({errors:window.__pageErrors,rejections:window.__unhandledRejections,violations:window.__cspViolations})",
          ),
        ).toEqual({ errors: [], rejections: [], violations: [] });
      } finally {
        relay.tokenReply = null;
        relay.state = "opened";
        await active.call("Target.closeTarget", { targetId });
      }
    },
    30_000,
  );

  test.skipIf(!CHROMIUM)(
    "keeps the master password out of password managers while the form still types and submits",
    async () => {
      // Given: a fresh page target with the collectors installed before load
      const active = await ensureBrowser();
      const origin = `http://127.0.0.1:${server!.port}`;
      const connectionsBefore = relay.connections;
      const { targetId } = await active.call("Target.createTarget", { url: "about:blank" });
      const { sessionId } = await active.call("Target.attachToTarget", {
        targetId,
        flatten: true,
      });
      await active.call("Page.enable", {}, sessionId);
      await active.call(
        "Page.addScriptToEvaluateOnNewDocument",
        { source: COLLECTORS_SOURCE },
        sessionId,
      );
      await active.call("Page.navigate", { url: `${origin}${PAGE_PATH}` }, sessionId);

      const evaluate = async (expression: string) =>
        (await active.call(
          "Runtime.evaluate",
          { expression, returnByValue: true, awaitPromise: true },
          sessionId,
        )) as { result?: { value?: unknown } };

      await waitFor(
        "the password page's socket to connect",
        () => relay.connections > connectionsBefore,
        5_000,
      );

      // When: the form is read the way a password manager reads it
      const field = (
        await evaluate(
          `(() => {
            const el = document.getElementById('unlock-password');
            return {
              passwordFields: Array.from(document.querySelectorAll('input[type="password"]'), input => input.id),
              type: el.type,
              autocomplete: el.getAttribute('autocomplete'),
              autocapitalize: el.getAttribute('autocapitalize'),
              spellcheck: el.getAttribute('spellcheck'),
              onePassword: el.hasAttribute('data-1p-ignore'),
              lastPass: el.hasAttribute('data-lpignore'),
              bitwarden: el.hasAttribute('data-bwignore'),
              protonPass: el.hasAttribute('data-protonpass-ignore'),
              masking: getComputedStyle(el).getPropertyValue('-webkit-text-security'),
              loginMarkers: document.querySelectorAll('[autocomplete="username"], [autocomplete="current-password"], [autocomplete="new-password"]').length,
              emailAutocomplete: document.getElementById('unlock-email')?.getAttribute('autocomplete') ?? ''
            };
          })()`,
        )
      ).result?.value as {
        passwordFields: string[];
        type: string;
        autocomplete: string;
        autocapitalize: string;
        spellcheck: string;
        onePassword: boolean;
        lastPass: boolean;
        bitwarden: boolean;
        protonPass: boolean;
        masking: string;
        loginMarkers: number;
        emailAutocomplete: string;
      };

      // Then: only the two private routine fields use password inputs.
      // The vault offers no login markers or email autofill.
      expect(field.passwordFields).toEqual(["routine-url", "routine-key"]);
      expect(field.loginMarkers).toBe(0);
      expect(field.emailAutocomplete).toBe("off");

      // And: the master-password field is a text input wearing disc masking, off the
      // autofill and spellcheck paths, with every major manager told to ignore it
      expect(field.type).toBe("text");
      expect(field.autocomplete).toBe("off");
      expect(field.autocapitalize).toBe("off");
      expect(field.spellcheck).toBe("false");
      expect(field.onePassword).toBe(true);
      expect(field.lastPass).toBe(true);
      expect(field.bitwarden).toBe(true);
      expect(field.protonPass).toBe(true);
      expect(field.masking).toBe("disc");

      // And: the field still holds a typed value, which the unlock-through-the-relay
      // case above submits as before
      const typed = (
        await evaluate(
          `(() => { const el = document.getElementById('unlock-password'); el.value = 'smoke-typed-value'; const read = el.value; el.value = ''; return read; })()`,
        )
      ).result?.value;
      expect(typed).toBe("smoke-typed-value");

      // And: none of it produced an uncaught error or a content-security-policy violation
      const final = await evaluate(
        "({ errors: window.__pageErrors, rejections: window.__unhandledRejections, violations: window.__cspViolations })",
      );
      expect(final.result?.value).toEqual({ errors: [], rejections: [], violations: [] });
    },
    30_000,
  );

  test.skipIf(!CHROMIUM)(
    "still connects where the browser refuses IndexedDB",
    async () => {
      // Given: the same faithful stand-in and collectors installed before load
      const active = await ensureBrowser();
      const origin = `http://127.0.0.1:${server!.port}`;

      const openWith = async (refusal: string) => {
        const connectionsBefore = relay.connections;
        const { targetId } = await active.call("Target.createTarget", { url: "about:blank" });
        const { sessionId } = await active.call("Target.attachToTarget", {
          targetId,
          flatten: true,
        });
        await active.call("Page.enable", {}, sessionId);
        await active.call(
          "Page.addScriptToEvaluateOnNewDocument",
          { source: `${COLLECTORS_SOURCE}\n${refusal}` },
          sessionId,
        );
        await active.call("Page.navigate", { url: `${origin}${PAGE_PATH}` }, sessionId);
        return { sessionId, connectionsBefore };
      };

      const readState = async (sessionId: string) =>
        (await active.call(
          "Runtime.evaluate",
          {
            expression:
              "({ connection: document.getElementById('connection')?.textContent ?? '', errors: window.__pageErrors, rejections: window.__unhandledRejections, violations: window.__cspViolations })",
            returnByValue: true,
          },
          sessionId,
        )) as {
          result?: {
            value?: {
              connection: string;
              errors: string[];
              rejections: string[];
              violations: string[];
            };
          };
        };

      // When: every store the page tries to open is refused with a thrown error
      const throwing = await openWith(
        "IDBFactory.prototype.open = () => { throw new Error('storage refused'); };",
      );

      // Then: the page still connects, with no uncaught error and no policy violation
      await waitFor(
        "the refused-storage page's socket to connect",
        async () =>
          relay.connections > throwing.connectionsBefore &&
          (await readState(throwing.sessionId)).result?.value?.connection === "Connected",
        5_000,
      );
      const throwingState = (await readState(throwing.sessionId)).result?.value;
      expect(throwingState).toBeDefined();
      expect(throwingState!.connection).toBe("Connected");
      expect(throwingState!.errors).toEqual([]);
      expect(throwingState!.rejections).toEqual([]);
      expect(throwingState!.violations).toEqual([]);

      // When: there is no IndexedDB at all
      const absent = await openWith(
        "Object.defineProperty(window, 'indexedDB', { value: undefined });",
      );

      // Then: the page still connects there too, equally clean
      await waitFor(
        "the no-IndexedDB page's socket to connect",
        async () =>
          relay.connections > absent.connectionsBefore &&
          (await readState(absent.sessionId)).result?.value?.connection === "Connected",
        5_000,
      );
      const absentState = (await readState(absent.sessionId)).result?.value;
      expect(absentState).toBeDefined();
      expect(absentState!.connection).toBe("Connected");
      expect(absentState!.errors).toEqual([]);
      expect(absentState!.rejections).toEqual([]);
      expect(absentState!.violations).toEqual([]);
    },
    60_000,
  );
});

test.skipIf(!CHROMIUM)(
  "two real tabs share Connected and global Disconnect without giving the passive tab vault custody",
  async () => {
    // Given: actual app assets and controller crypto run in two Chrome tabs; a
    // loopback stand-in supplies room broadcasts and synthetic Bitwarden responses.
    const active = await ensureBrowser();
    relay.state = "opened";
    relay.account = null;
    relay.challenge = null;
    relay.tokenReply = await tokenResponseFor("copy-synthetic-master", "copy@example.invalid");
    const targets: string[] = [];
    const instrument = `${COLLECTORS_SOURCE}
      window.__custody = {vaultRequests:0,workers:0,unlockReports:0};
      const originalFetch = window.fetch;
      window.fetch = function(input, init) {
        const path = new URL(input instanceof Request ? input.url : input, location.href).pathname;
        if(path.startsWith('/vault/')) window.__custody.vaultRequests++;
        return originalFetch.call(this,input,init);
      };
      // Every tab runs the tick-only heartbeat worker; custody is about any other worker.
      window.Worker = new Proxy(window.Worker,{construct(target,args){if(String(args[0])!=='/pair/heartbeat-worker.js')window.__custody.workers++;return Reflect.construct(target,args);}});
      const originalSend = WebSocket.prototype.send;
      WebSocket.prototype.send = function(data) {
        try { if(JSON.parse(data).type === 'unlocked') window.__custody.unlockReports++; } catch {}
        return originalSend.call(this,data);
      };
    `;
    const open = async () => {
      const { targetId } = await active.call("Target.createTarget", { url: "about:blank" });
      targets.push(targetId);
      const { sessionId } = await active.call("Target.attachToTarget", { targetId, flatten: true });
      await active.call("Page.enable", {}, sessionId);
      await active.call("Page.addScriptToEvaluateOnNewDocument", { source: instrument }, sessionId);
      await active.call(
        "Page.navigate",
        { url: `http://127.0.0.1:${server!.port}${PAGE_PATH}` },
        sessionId,
      );
      const evaluate = async (expression: string) =>
        (
          await active.call(
            "Runtime.evaluate",
            { expression, returnByValue: true, awaitPromise: true },
            sessionId,
          )
        ).result.value;
      await waitFor(
        "copy transport connected",
        () => evaluate("document.getElementById('connection')?.textContent==='Connected'"),
        5000,
      );
      return evaluate;
    };
    const connected = (evaluate: Awaited<ReturnType<typeof open>>) =>
      evaluate(`document.getElementById('unlock-heading').textContent==='Bitwarden connected' &&
        document.getElementById('unlock-form').hidden && !document.getElementById('disconnect').hidden`);
    const login = (evaluate: Awaited<ReturnType<typeof open>>) =>
      evaluate(`!document.getElementById('unlock-form').hidden &&
        document.getElementById('disconnect').hidden && document.getElementById('approvals').hidden`);
    try {
      const source = await open();
      const passive = await open();
      for (const disconnectFrom of [passive, source]) {
        // When: only the source tab signs in and the room broadcasts its unlock.
        await source(`document.getElementById('unlock-email').value='copy@example.invalid';
          document.getElementById('unlock-password').value='copy-synthetic-master';
          document.getElementById('unlock-form').dispatchEvent(new Event('submit',{bubbles:true,cancelable:true}));`);
        await waitFor(
          "both copies connected",
          async () => (await connected(source)) && (await connected(passive)),
          5000,
        );
        relay.state = "active";
        relay.broadcastState();
        await waitFor(
          "both bound copies connected",
          async () => (await connected(source)) && (await connected(passive)),
          5000,
        );

        // Then: shared status never derives keys, authenticates or announces an
        // unlock in the passive tab; its message explicitly states local custody.
        expect(await passive("window.__custody")).toEqual({
          vaultRequests: 0,
          workers: 0,
          unlockReports: 0,
        });
        expect(
          await passive(
            "document.getElementById('unlock-status').textContent.includes('This page holds no vault keys.')",
          ),
        ).toBe(true);
        expect(
          await source(
            "window.__custody.vaultRequests>=3 && window.__custody.workers>0 && window.__custody.unlockReports>0",
          ),
        ).toBe(true);

        // And: backgrounding the passive tab withdraws only its own authority.
        const messagesBeforeHide = relay.messages.length;
        await passive(
          "window.dispatchEvent(new PageTransitionEvent('pagehide',{persisted:true}));",
        );
        await waitFor(
          "passive lock handled",
          async () =>
            relay.messages
              .slice(messagesBeforeHide)
              .some((message) => JSON.parse(message).type === "lock") &&
            (await connected(source)) &&
            (await connected(passive)),
          5000,
        );
        expect(relay.state).toBe("active");

        // When: either tab disconnects while an old active snapshot is still in flight.
        relay.deferDisconnect = true;
        expect(
          await disconnectFrom(
            "document.getElementById('disconnect').click();!document.getElementById('unlock-form').hidden && document.getElementById('disconnect').hidden",
          ),
        ).toBe(true);
        relay.broadcastState();
        await Bun.sleep(100);
        expect(await login(disconnectFrom)).toBe(true);
        relay.completeDisconnect();
        relay.deferDisconnect = false;

        // Then: the revision reset returns both tabs to login, without unlock echoes.
        await waitFor(
          "both copies reset",
          async () => (await login(source)) && (await login(passive)),
          5000,
        );
        expect(await passive("window.__custody")).toEqual({
          vaultRequests: 0,
          workers: 0,
          unlockReports: 0,
        });
      }
      for (const evaluate of [source, passive]) {
        expect(
          await evaluate(
            "({errors:window.__pageErrors,rejections:window.__unhandledRejections,violations:window.__cspViolations})",
          ),
        ).toEqual({ errors: [], rejections: [], violations: [] });
      }
    } finally {
      relay.deferDisconnect = false;
      relay.tokenReply = null;
      relay.state = "opened";
      for (const targetId of targets) await active.call("Target.closeTarget", { targetId });
    }
  },
  30_000,
);

test.skipIf(!CHROMIUM)(
  "v2 keeps pairing, permissions and disconnect reachable on a phone",
  async () => {
    // Given: an admitted owner on a modern phone with the new layout enabled.
    const active = await ensureBrowser();
    const { targetId } = await active.call("Target.createTarget", { url: "about:blank" });
    const { sessionId } = await active.call("Target.attachToTarget", { targetId, flatten: true });
    const evaluate = async (expression: string) =>
      (await active.call("Runtime.evaluate", { expression, returnByValue: true }, sessionId)).result
        .value;
    mobileV2 = true;
    relay.state = "opened";
    relay.challenge = null;
    relay.account = null;
    try {
      await active.call(
        "Emulation.setDeviceMetricsOverride",
        { width: 393, height: 852, deviceScaleFactor: 1, mobile: true },
        sessionId,
      );
      await active.call(
        "Page.navigate",
        { url: `http://127.0.0.1:${server!.port}${PAGE_PATH}` },
        sessionId,
      );
      await waitFor(
        "v2 connected",
        () => evaluate("document.querySelector('#connection')?.textContent==='Connected'"),
        5000,
      );

      // When: the owner opens an invitation without hunting for the QR panel.
      expect(
        await evaluate(
          "document.querySelector('#open-invite').getBoundingClientRect().bottom<=innerHeight",
        ),
      ).toBe(true);
      await evaluate("document.querySelector('#open-invite').click()");
      expect(
        await evaluate(
          "document.querySelector('#more-panel').open && document.querySelector('#handoff-panel').open",
        ),
      ).toBe(true);
      await evaluate("document.querySelector('#more-panel').close()");

      // Then: a connected session shows its access controls without opening settings.
      relay.state = "active";
      relay.account = "owner@example.invalid";
      const grantedAtMs = Date.now();
      relay.approval = {
        mode: "allow_all_timed",
        policyAsOfMs: grantedAtMs,
        policy: {
          revision: 1,
          allowance: { kind: "timed", grantedAtMs, expiresAtMs: grantedAtMs + 600000 },
        },
      };
      relay.broadcastState();
      await waitFor(
        "connected controls",
        () => evaluate("!!document.querySelector('#disconnect').offsetHeight"),
        3000,
      );
      expect(
        await evaluate(
          "document.querySelector('#disconnect').getBoundingClientRect().bottom<=innerHeight && document.documentElement.scrollWidth===innerWidth",
        ),
      ).toBe(true);
      expect(await evaluate("document.querySelector('#mode-title').textContent")).toBe(
        "Automatic fills",
      );
      expect(await evaluate("document.querySelector('#stop-allowance').offsetHeight>=48")).toBe(
        true,
      );
      // And: three browser receipts fit above the controls while the next request is in progress.
      const frame = {
        channel: "gbb-hosted-v1",
        kind: "context",
        accountRevision: relay.accountRevision,
        connection: "c.abcdefghijklmnopqrstuv",
        receiver: null,
        source: null,
      };
      const requests = [1, 2, 3, 4].map((n) => ({
        operation_id: crypto.randomUUID(),
        request_id: "r.abcdefghijklmnopqrstu" + n,
        website: "https://site" + n + ".example",
        mode: "password",
        fields: 2,
        fields_filled: [],
        state: "pending",
        reason: "Open the project dashboard",
        expires_at_ms: Date.now() + 60000,
        allowance_revision: 1,
      }));
      const socket = relay.sockets.at(-1)!;
      socket.send(JSON.stringify({ ...frame, requests }));
      const receipts = requests.slice(0, 3).map(({ operation_id, request_id }) => ({
        operation_id,
        request_id,
        state: "filled",
        fields_filled: ["password"],
      }));
      socket.send(JSON.stringify({ ...frame, requests: requests.slice(3), receipts }));
      await waitFor(
        "recent results",
        () => evaluate("document.querySelectorAll('#recent-list li').length===3"),
        3000,
      );
      expect(
        await evaluate(
          "document.querySelector('#recent-list').getBoundingClientRect().bottom<=document.querySelector('#mobile-actions').getBoundingClientRect().top",
        ),
      ).toBe(true);
      expect(
        await evaluate(
          "document.querySelector('#hosted-fill-list .field-progress strong').textContent",
        ),
      ).toBe("Requested");
      // And: permissions and history open independently without duplicating authority.
      for (const [button, panel] of [
        ["open-settings", "permissions-panel"],
        ["view-history", "history-panel"],
        ["open-more", "more-panel"],
      ]) {
        expect(
          await evaluate(
            `document.getElementById('${button}').click(); document.getElementById('${panel}').open`,
          ),
        ).toBe(true);
        await evaluate(`document.getElementById('${panel}').close()`);
      }
      expect(await evaluate("document.querySelectorAll('#disconnect').length")).toBe(1);
    } finally {
      mobileV2 = false;
      delete relay.approval;
      relay.state = "opened";
      relay.account = null;
      await active.call("Target.closeTarget", { targetId });
    }
  },
  15000,
);

test.skipIf(!CHROMIUM)(
  "phone confirmation survives pagehide, foreground and a real reload without retaining vault access",
  async () => {
    // Given: the real phone-width page unlocks a synthetic vault and shows one expiring code.
    const active = await ensureBrowser();
    const origin = `http://127.0.0.1:${server!.port}`;
    relay.state = "opened";
    relay.account = null;
    relay.challenge = null;
    relay.tokenReply = await tokenResponseFor("mobile-synthetic-master", "mobile@example.invalid");
    const { targetId } = await active.call("Target.createTarget", { url: "about:blank" });
    const { sessionId } = await active.call("Target.attachToTarget", { targetId, flatten: true });
    const evaluate = async (expression: string) =>
      (
        await active.call(
          "Runtime.evaluate",
          { expression, returnByValue: true, awaitPromise: true },
          sessionId,
        )
      ).result.value;
    const visible = (id: string) =>
      evaluate(`!!document.getElementById('${id}')?.getClientRects().length`);
    try {
      await active.call("Page.enable", {}, sessionId);
      await active.call(
        "Page.addScriptToEvaluateOnNewDocument",
        { source: COLLECTORS_SOURCE },
        sessionId,
      );
      await active.call(
        "Emulation.setDeviceMetricsOverride",
        { width: 390, height: 844, deviceScaleFactor: 1, mobile: true },
        sessionId,
      );
      await active.call("Browser.grantPermissions", {
        origin,
        permissions: ["clipboardReadWrite", "clipboardSanitizedWrite"],
      });
      await active.call("Page.navigate", { url: origin + PAGE_PATH }, sessionId);
      await waitFor(
        "mobile page connected",
        async () =>
          await evaluate("document.getElementById('connection').textContent==='Connected'"),
        5000,
      );
      await evaluate(
        "document.getElementById('unlock-email').value='mobile@example.invalid';document.getElementById('unlock-password').value='mobile-synthetic-master';document.getElementById('unlock-form').dispatchEvent(new Event('submit',{bubbles:true,cancelable:true}));",
      );
      await waitFor("mobile confirmation", async () => await visible("challenge"), 5000);
      const originalId = relay.challenge!.id;
      const originalExpiry = relay.challenge!.expiresAt;
      const binds = relay.messages.filter((text) => JSON.parse(text).type === "bind").length;
      expect(
        await evaluate("document.getElementById('challenge-code').textContent==='123-456'"),
      ).toBe(true);
      expect(
        await evaluate(
          "document.getElementById('copy-confirmation-code').getBoundingClientRect().bottom<=innerHeight",
        ),
      ).toBe(true);
      expect(await evaluate("!document.getElementById('handoff-panel').open")).toBe(true);

      // When: the owner explicitly copies the code, backgrounds the page and returns.
      await active.call("Page.bringToFront", {}, sessionId);
      await active.call(
        "Runtime.evaluate",
        {
          expression: "document.getElementById('copy-confirmation-code').click()",
          userGesture: true,
        },
        sessionId,
      );
      await waitFor(
        "confirmation copied",
        async () =>
          await evaluate(
            "document.getElementById('confirmation-status').textContent.includes('copied')",
          ),
        5000,
      );
      expect(await evaluate("navigator.clipboard.readText().then(value=>value==='123456')")).toBe(
        true,
      );
      await evaluate("window.dispatchEvent(new PageTransitionEvent('pagehide',{persisted:true}));");
      await waitFor(
        "pagehide locks the vault",
        async () => relay.state === "opened" && (await visible("unlock-form")),
        5000,
      );
      await evaluate(
        "window.dispatchEvent(new PageTransitionEvent('pageshow',{persisted:true}));document.dispatchEvent(new Event('visibilitychange'));",
      );
      expect(await visible("challenge")).toBe(true);
      expect(await visible("approvals")).toBe(false);
      expect(relay.challenge!.id === originalId).toBe(true);
      expect(relay.challenge!.expiresAt).toBe(originalExpiry);

      // And: the server loses its volatile display copy before the browser actually reloads.
      relay.challenge!.code = null;
      const vaultRequestsBefore = relay.requests.filter((request) =>
        request.path.startsWith("/vault/"),
      ).length;
      await active.call("Page.reload", { ignoreCache: true }, sessionId);
      await waitFor(
        "same code restored after reload",
        async () =>
          (await visible("challenge")) &&
          (await evaluate("document.getElementById('challenge-code').textContent==='123-456'")),
        5000,
      );

      // Then: only the tab's matching expiring code is restored; vault access stays locked.
      expect(await visible("unlock-form")).toBe(true);
      expect(await visible("approvals")).toBe(false);
      expect(await visible("disconnect")).toBe(false);
      expect(await evaluate("document.getElementById('unlock-password').value===''")).toBe(true);
      expect(
        await evaluate(
          "Object.values(sessionStorage).every(value=>!value.includes('mobile-synthetic-master')&&!value.includes('mobile@example.invalid'))",
        ),
      ).toBe(true);
      expect(relay.requests.filter((request) => request.path.startsWith("/vault/")).length).toBe(
        vaultRequestsBefore,
      );
      expect(relay.messages.filter((text) => JSON.parse(text).type === "bind").length).toBe(binds);
      expect(relay.challenge!.expiresAt).toBe(originalExpiry);
      expect(await evaluate("document.documentElement.scrollWidth<=innerWidth")).toBe(true);
      expect(
        await evaluate(
          "window.__cspViolations.length+window.__pageErrors.length+window.__unhandledRejections.length",
        ),
      ).toBe(0);

      // And: confirmation of a locked source remains paired but suspended and removes the code.
      relay.state = "suspended";
      relay.challenge = null;
      relay.broadcastState();
      await waitFor("confirmation consumed", async () => !(await visible("challenge")), 5000);
      expect(await visible("unlock-form")).toBe(true);
    } finally {
      await active.call("Target.closeTarget", { targetId });
      relay.tokenReply = null;
      relay.state = "opened";
      relay.challenge = null;
    }
  },
  25_000,
);

/**
 * Whether the room would judge this page's source lease live at `nowMs`, given the last poll
 * the server received: the same shared decision the room runs, with the page as the one
 * unlocked webpage source. The stand-in does not run the room, so this applies the room's
 * rule to the measured arrival times.
 */
function leaseLiveAt(nowMs: number, lastPollAtMs: number): boolean {
  return decideBitwardenRelease({
    nowMs,
    retained: { connectionId: "c", sourceMode: "webpage", sourceGeneration: 0, submitted: false },
    mcpTokenPresent: false,
    reconnected: false,
    sources: [
      {
        mode: "webpage",
        generation: 0,
        authoritative: true,
        explicitlySelected: false,
        closed: false,
        locked: false,
        unlockWithdrawn: false,
        lastProofAtMs: lastPollAtMs,
        fenced: false,
      },
    ],
    unlockProof: { kind: "live_source", current: true },
  }).allowed;
}

/** How long the tab stays hidden while its polls are measured. */
const HIDDEN_WINDOW_MS = 32_000;

test.skipIf(!CHROMIUM)(
  "a hidden tab keeps its heartbeat polls arriving about every 1.5 s, so its source lease stays live",
  async () => {
    // Given: the real access page connected in the pinned browser in its own window
    const active = await ensureBrowser();
    const origin = `http://127.0.0.1:${server!.port}`;
    relay.state = "opened";
    relay.account = null;
    relay.challenge = null;
    const requestsBefore = relay.requests.length;
    const opened: string[] = [];
    const { targetId } = await active.call("Target.createTarget", {
      url: "about:blank",
      newWindow: true,
    });
    opened.push(targetId);
    const { sessionId } = await active.call("Target.attachToTarget", { targetId, flatten: true });
    const evaluate = async (expression: string) =>
      (
        await active.call(
          "Runtime.evaluate",
          { expression, returnByValue: true, awaitPromise: true },
          sessionId,
        )
      ).result.value;
    try {
      await active.call("Page.enable", {}, sessionId);
      await active.call(
        "Page.addScriptToEvaluateOnNewDocument",
        {
          source:
            COLLECTORS_SOURCE +
            "window.__visibility=[document.visibilityState];document.addEventListener('visibilitychange',()=>window.__visibility.push(document.visibilityState));",
        },
        sessionId,
      );
      await active.call("Page.navigate", { url: origin + PAGE_PATH }, sessionId);
      await waitFor(
        "the page to connect",
        async () =>
          await evaluate("document.getElementById('connection')?.textContent==='Connected'"),
        5_000,
      );

      // And: the page fetched its same-origin heartbeat worker
      await waitFor(
        "the heartbeat worker to load",
        () =>
          relay.requests
            .slice(requestsBefore)
            .some(
              (request) => request.method === "GET" && request.path === "/pair/heartbeat-worker.js",
            ),
        5_000,
      );
      const connection = relay.connections - 1;
      const connectionsBefore = relay.connections;

      // When: the tab is really hidden — another tab is brought to the front, and if that is
      // not enough the page's window is minimized
      const cover = await active.call("Target.createTarget", { url: "about:blank" });
      opened.push(cover.targetId);
      await active.call("Target.activateTarget", { targetId: cover.targetId });
      const hidden = async () => (await evaluate("document.visibilityState")) === "hidden";
      let hiddenBy = "a tab in front";
      try {
        await waitFor("the tab to be hidden behind another tab", hidden, 2_000);
      } catch {
        hiddenBy = "a minimized window";
        const { windowId } = await active.call("Browser.getWindowForTarget", { targetId });
        await active.call("Browser.setWindowBounds", {
          windowId,
          bounds: { windowState: "minimized" },
        });
        await waitFor("the minimized tab to be hidden", hidden, 3_000);
      }
      const hiddenAt = Date.now();
      await Bun.sleep(HIDDEN_WINDOW_MS);
      const shownAt = Date.now();

      // Then: the tab really stayed hidden the whole time and never reconnected
      expect({ hiddenBy, state: await evaluate("document.visibilityState") }).toEqual({
        hiddenBy,
        state: "hidden",
      });
      const transitions = (await evaluate("window.__visibility")) as string[];
      expect(transitions.slice(transitions.indexOf("hidden"))).toEqual(["hidden"]);
      expect(relay.connections).toBe(connectionsBefore);

      // And: polls kept arriving about every 1.5 s while hidden, never near the 5 s lease
      const arrivals = relay.polls
        .filter((poll) => poll.connection === connection && poll.at >= hiddenAt - 2_000)
        .map((poll) => poll.at);
      const during = arrivals.filter((at) => at >= hiddenAt && at <= shownAt);
      expect(shownAt - hiddenAt).toBeGreaterThanOrEqual(30_000);
      expect(during.length).toBeGreaterThanOrEqual(Math.floor(HIDDEN_WINDOW_MS / POLL_MS) - 2);
      const gaps = arrivals.slice(1).map((at, index) => at - arrivals[index]!);
      expect(Math.max(...gaps)).toBeLessThan(ABRUPT_LOSS_CEILING_MS / 2);
      // The page may add an immediate poll of its own (for example when the 30 s invitation
      // expires); the heartbeat cadence is measured without those.
      const beats = arrivals.filter((at, index) => index === 0 || at - arrivals[index - 1]! >= 500);
      const beatGaps = beats.slice(1).map((at, index) => at - beats[index]!);
      const meanBeat = beatGaps.reduce((sum, gap) => sum + gap, 0) / beatGaps.length;
      // A throttled hidden page timer lands on whole seconds (about 2 s for 1.5 s); the
      // worker's does not.
      expect(meanBeat).toBeGreaterThan(POLL_MS - 150);
      expect(meanBeat).toBeLessThan(POLL_MS + 150);

      // And: the room's lease rule, applied to those arrivals, held at every moment of the hidden
      // window: just before each poll and at the end. Two polls can arrive in the same
      // millisecond (an immediate page poll beside a heartbeat), so "just before" is never
      // earlier than the previous arrival.
      for (const [index, at] of arrivals.entries())
        if (index > 0 && at >= hiddenAt) {
          const previous = arrivals[index - 1]!;
          expect(leaseLiveAt(Math.max(at - 1, previous), previous)).toBe(true);
        }
      expect(leaseLiveAt(shownAt, arrivals.at(-1)!)).toBe(true);

      // And: nothing on the page broke the policy or threw
      expect(
        await evaluate(
          "window.__cspViolations.length+window.__pageErrors.length+window.__unhandledRejections.length",
        ),
      ).toBe(0);
    } finally {
      for (const id of opened.reverse())
        await active.call("Target.closeTarget", { targetId: id }).catch(() => {});
    }
  },
  90_000,
);
