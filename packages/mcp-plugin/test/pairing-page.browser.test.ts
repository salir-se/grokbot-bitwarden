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

/** The room states the stand-in reports, exactly as the room names them. */
type StandInRoomState =
  "opened" | "unlocked" | "awaiting_confirmation" | "active" | "suspended" | "revoked";

/** Every socket connection, socket message, and request the stand-in server has seen. */
const relay: {
  connections: number;
  messages: string[];
  sockets: Array<{ close(): void; send(message: string): void }>;
  requests: Array<{ method: string; path: string }>;
  /** The session state the stand-in room reports; tests move it as the room moves. */
  state: StandInRoomState;
  /** The masked label the room was given, or null before the first unlock report. */
  account: string | null;
  /** Sends the current state message to every open copy, as the real room broadcasts. */
  broadcastState(): void;
} = {
  connections: 0,
  messages: [],
  sockets: [],
  requests: [],
  state: "opened",
  account: null,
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

/**
 * Serves the real page assets with the real headers on an ephemeral loopback port,
 * accepts the page's WebSocket, and stands in for the relay with fixed bodies.
 */
function startPageServer(): ReturnType<typeof Bun.serve> {
  let active: ReturnType<typeof Bun.serve>;
  /** The fresh state message the real room sends on join and answers every poll with. */
  const stateMessage = () => ({
    type: "state",
    openPages: 1,
    handoffSvgPath: "",
    handoffExpiresInMs: 120_000,
    state: relay.state,
    account: relay.state === "opened" ? null : relay.account,
    challenge: null,
    boundAt: null,
    policy: null,
    mode: "ask_every_time",
    requests: [],
  });
  relay.broadcastState = () => {
    const message = JSON.stringify(stateMessage());
    for (const socket of relay.sockets) socket.send(message);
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
        let parsed: { type?: string; account?: { label?: string } };
        try {
          parsed = JSON.parse(text) as { type?: string; account?: { label?: string } };
        } catch {
          return;
        }
        if (parsed.type === "poll") {
          ws.send(JSON.stringify(stateMessage()));
        } else if (parsed.type === "unlocked") {
          relay.state = "unlocked";
          relay.account = parsed.account?.label ?? null;
          relay.broadcastState();
        } else if (parsed.type === "lock") {
          if (relay.state === "unlocked" || relay.state === "awaiting_confirmation") {
            relay.state = "opened";
          } else if (relay.state === "active") {
            relay.state = "suspended";
          }
          relay.broadcastState();
        }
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
  relay.state = "opened";
  relay.account = null;
  server = startPageServer();
});

afterAll(async () => {
  await browser?.stop();
  server?.stop(true);
  await rm(scratch, { recursive: true, force: true }).catch(() => {});
});

describe("the access page in the pinned browser", () => {
  test.skipIf(!CHROMIUM)(
    "shows the confirmation code prominently only while confirmation is waiting",
    async () => {
      // Given: an owner has opened the access page, before any confirmation is available.
      const active = await ensureBrowser();
      const connectionsBefore = relay.connections;
      const { targetId } = await active.call("Target.createTarget", { url: "about:blank" });
      const { sessionId } = await active.call("Target.attachToTarget", {
        targetId,
        flatten: true,
      });
      const readCode = async () =>
        (
          await active.call(
            "Runtime.evaluate",
            {
              expression:
                "({code:document.getElementById('challenge-code').textContent,visible:document.getElementById('challenge').getBoundingClientRect().height>0})",
              returnByValue: true,
            },
            sessionId,
          )
        ).result.value as { code: string; visible: boolean };

      try {
        await active.call(
          "Page.navigate",
          { url: `http://127.0.0.1:${server!.port}${PAGE_PATH}` },
          sessionId,
        );
        await waitFor("the page to connect", () => relay.connections > connectionsBefore, 5_000);
        expect(await readCode()).toEqual({ code: "", visible: false });
        const message = {
          type: "state",
          state: "awaiting_confirmation",
          account: "Fixture account",
          challenge: { code: "123456", expiresInMs: 120_000 },
          openPages: 1,
          handoffSvgPath: "",
          handoffExpiresInMs: 0,
          boundAt: null,
          policy: { revision: 0, allowance: null },
          mode: "ask_every_time",
          requests: [],
        };

        // When: the owner has a fresh confirmation code to read to Grok Bot.
        const socket = relay.sockets.at(-1)!;
        socket.send(JSON.stringify(message));
        await waitFor(
          "the confirmation code",
          async () => (await readCode()).code === "123-456",
          5_000,
        );

        // Then: its dedicated code display is visible, rather than trapped in a hidden parent.
        expect((await readCode()).visible).toBe(true);

        // When: both sides have confirmed the connection.
        socket.send(JSON.stringify({ ...message, state: "active", challenge: null }));
        await waitFor("the code to clear", async () => (await readCode()).code === "", 5_000);

        // Then: the previous confirmation code is no longer shown.
        expect((await readCode()).visible).toBe(false);
      } finally {
        await active.call("Target.closeTarget", { targetId });
      }
    },
    20_000,
  );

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
    "renders nothing whose hidden is set, including the unlock form once the room reports the vault unlocked",
    async () => {
      // Given: the same stand-in room answering every poll with its fresh state, and a
      // fresh page target with the error collectors installed before load
      const active = await ensureBrowser();
      const origin = `http://127.0.0.1:${server!.port}`;
      relay.state = "opened";
      relay.account = null;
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

      // One element read the way the browser really renders it: its hidden flag, its
      // computed display, and the boxes layout gave it.
      const rendered = (id: string) =>
        `(() => { const el = document.getElementById('${id}'); return el === null ? null : { hidden: el.hidden, display: getComputedStyle(el).display, boxes: el.getClientRects().length }; })()`;
      const readElement = async (id: string) =>
        (await evaluate(rendered(id))).result?.value as {
          hidden: boolean;
          display: string;
          boxes: number;
        };

      // Then: the page's socket reaches the server
      await waitFor(
        "the sweep page's socket to connect",
        () => relay.connections > connectionsBefore,
        5_000,
      );

      // When: every element the page hides — by markup or through its own render code —
      // is checked as the browser lays it out
      const sweepIds = [
        "unlock-code-row",
        "challenge",
        "durations",
        "until-warning",
        "allowance",
        "stop-allowance",
        "approve",
        "renew",
        "lock",
      ];

      // Then: each is really not rendered: computed display none and zero layout boxes —
      // no author display rule may beat the hidden attribute anywhere on this page
      for (const id of sweepIds) {
        const state = await readElement(id);
        expect(state.hidden, id).toBe(true);
        expect(state.display, id).toBe("none");
        expect(state.boxes, id).toBe(0);
      }

      // When: the room broadcasts that the vault was unlocked in this browser, the way
      // the real room answers the page's unlock report
      relay.state = "unlocked";
      relay.account = "jo***@example.com";
      relay.broadcastState();

      // Then: the unlock form and its Unlock button hide through the page's own render
      // path and are really not rendered, and only the Lock button remains
      await waitFor(
        "the unlock form to hide after the unlocked broadcast",
        async () => (await readElement("unlock-form")).hidden === true,
        5_000,
      );
      for (const id of ["unlock-form", "unlock-button"]) {
        const state = await readElement(id);
        expect(state.hidden, id).toBe(true);
        expect(state.display, id).toBe("none");
        expect(state.boxes, id).toBe(0);
      }
      const lock = await readElement("lock");
      expect(lock.hidden).toBe(false);
      expect(lock.boxes).toBeGreaterThan(0);
      const binding = await evaluate("document.getElementById('binding')?.textContent ?? ''");
      expect(binding.result?.value).toBe("Bitwarden unlocked as jo***@example.com");

      // And: when the room moves on to active, the Approve button hides through the same
      // path and is really not rendered, and the form stays gone
      relay.state = "active";
      relay.broadcastState();
      await waitFor(
        "the Approve button to hide after the active broadcast",
        async () => (await readElement("approve")).hidden === true,
        5_000,
      );
      const approve = await readElement("approve");
      expect(approve.display).toBe("none");
      expect(approve.boxes).toBe(0);
      expect((await readElement("unlock-form")).boxes).toBe(0);

      // When: the Lock button is pressed, and the stand-in room falls back as the real
      // room does (an active session suspends)
      await evaluate("document.getElementById('lock').click()");
      await waitFor(
        "the Lock button to hide after the lock fallback",
        async () => (await readElement("lock")).hidden === true,
        5_000,
      );
      const lockedLock = await readElement("lock");
      expect(lockedLock.display).toBe("none");
      expect(lockedLock.boxes).toBe(0);

      // And: when the room reports the session revoked, the whole unlock section hides
      relay.state = "revoked";
      relay.broadcastState();
      await waitFor(
        "the unlock section to hide on the revoke broadcast",
        async () => (await readElement("unlock")).hidden === true,
        5_000,
      );
      const section = await readElement("unlock");
      expect(section.display).toBe("none");
      expect(section.boxes).toBe(0);

      // And: none of it produced an uncaught error or a content-security-policy violation
      const final = await evaluate(
        "({ errors: window.__pageErrors, rejections: window.__unhandledRejections, violations: window.__cspViolations })",
      );
      expect(final.result?.value).toEqual({ errors: [], rejections: [], violations: [] });
    },
    60_000,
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
              passwordFields: document.querySelectorAll('input[type="password"]').length,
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
        passwordFields: number;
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

      // Then: the browser sees no login form at all — no password-type input anywhere,
      // no username or password autocomplete marker, and the e-mail field is not offered
      // as the username of a stored login
      expect(field.passwordFields).toBe(0);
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
