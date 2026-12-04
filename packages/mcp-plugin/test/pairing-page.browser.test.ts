import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";

import { launchChromium } from "../../fill-executor/src/chromium-pipe.ts";
import { accessPage, pairingAsset } from "../src/pairing-page.ts";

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
 * is the only relaxation and nothing else trips the policy. Skipped when no Chromium
 * binary is available.
 */

const PAGE_PATH = "/pair/s.smokesmokesmokesmokesmoke";
const SOCKET_PATH = `${PAGE_PATH}/ws`;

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

/** Every socket connection, socket message, and request the stand-in server has seen. */
const relay: {
  connections: number;
  messages: string[];
  sockets: Array<{ close(): void }>;
  requests: Array<{ method: string; path: string }>;
} = { connections: 0, messages: [], sockets: [], requests: [] };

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

/**
 * Serves the real page assets with the real headers on an ephemeral loopback port,
 * accepts the page's WebSocket, and stands in for the relay with fixed bodies.
 */
function startPageServer(): ReturnType<typeof Bun.serve> {
  let active: ReturnType<typeof Bun.serve>;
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
        return new Response(JSON.stringify(PRELOGIN_REPLY), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      if (path === "/vault/identity/connect/token") {
        return new Response(JSON.stringify(WRONG_CREDENTIALS_BODY), {
          status: 400,
          headers: { "content-type": "application/json" },
        });
      }
      if (path === PAGE_PATH) return accessPage();
      const asset = pairingAsset(path);
      if (asset) return asset;
      return new Response("not part of this smoke", { status: 404 });
    },
    websocket: {
      open(ws) {
        relay.connections += 1;
        relay.sockets.push(ws);
      },
      message(_ws, message) {
        relay.messages.push(String(message));
      },
      close(ws) {
        relay.sockets = relay.sockets.filter((socket) => socket !== ws);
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
  server = startPageServer();
});

afterAll(async () => {
  await browser?.stop();
  server?.stop(true);
  await rm(scratch, { recursive: true, force: true }).catch(() => {});
});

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

      // And: the unlock form is present with the Lock button hidden
      const formPresent = await evaluate(
        "({ href: location.href, form: !!document.getElementById('unlock-form'), region: !!document.getElementById('unlock-region'), email: !!document.getElementById('unlock-email'), password: !!document.getElementById('unlock-password'), lockHidden: document.getElementById('lock')?.hidden === true, status: document.getElementById('unlock-status')?.textContent ?? '' })",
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
      const remaining = POLL_MS + 2_000 - (Date.now() - loadStartedAt);
      if (remaining > 0) await Bun.sleep(remaining);
      const pollCount = relay.messages.slice(messagesBefore).filter((message) => {
        try {
          return (JSON.parse(message) as { type?: string }).type === "poll";
        } catch {
          return false;
        }
      }).length;
      expect(pollCount).toBeGreaterThanOrEqual(2);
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
        () => relay.connections > throwing.connectionsBefore,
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
        () => relay.connections > absent.connectionsBefore,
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
