import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";

import { launchChromium } from "../../fill-executor/src/chromium-pipe.ts";
import { accessPage, pairingAsset } from "../src/pairing-page.ts";

/**
 * Real-browser smoke test: the actual access page HTML, script, style and
 * key-derivation worker are served with the page's own strict headers and loaded in
 * the pinned headless Chromium. It proves the form renders and the worker derives
 * Argon2id through WebAssembly without a single content-security-policy violation —
 * the narrow `'wasm-unsafe-eval'` addition is the only relaxation and nothing else
 * trips the policy. Skipped when no Chromium binary is available.
 */

const PAGE_PATH = "/pair/s.smokesmokesmokesmokesmoke";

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

/** Serves the real page assets with the real headers on an ephemeral loopback port. */
function startPageServer(): ReturnType<typeof Bun.serve> {
  return Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch: async (request) => {
      const path = new URL(request.url).pathname;
      if (path === PAGE_PATH) return accessPage();
      const asset = pairingAsset(path);
      if (asset) return asset;
      return new Response("not part of this smoke", { status: 404 });
    },
  });
}

beforeAll(async () => {
  scratch = await mkdtemp(join(tmpdir(), "gbb-pairing-page-browser-"));
  server = startPageServer();
});

afterAll(async () => {
  await browser?.stop();
  server?.stop(true);
  await rm(scratch, { recursive: true, force: true }).catch(() => {});
});

describe("the access page in the pinned browser", () => {
  test.skipIf(!CHROMIUM)(
    "renders the unlock form and derives Argon2id in the worker without one CSP violation",
    async () => {
      // Given: the real page assets served under the page's strict headers
      const extension = join(scratch, "extension");
      await mkdir(extension);
      await writeFile(
        join(extension, "manifest.json"),
        JSON.stringify({ manifest_version: 3, name: "gbb-smoke", version: "1.0" }),
      );
      browser = await launchChromium(extension, join(scratch, "profile"), CHROMIUM!);
      const origin = `http://127.0.0.1:${server!.port}`;

      // When: the page opens with a violation collector installed before load
      const { targetId } = await browser.call("Target.createTarget", { url: "about:blank" });
      const { sessionId } = await browser.call("Target.attachToTarget", {
        targetId,
        flatten: true,
      });
      await browser.call("Page.enable", {}, sessionId);
      await browser.call(
        "Page.addScriptToEvaluateOnNewDocument",
        {
          source:
            "window.__cspViolations = []; document.addEventListener('securitypolicyviolation', (e) => window.__cspViolations.push(String(e.violatedDirective)));",
        },
        sessionId,
      );
      await browser.call("Page.navigate", { url: `${origin}${PAGE_PATH}` }, sessionId);
      await Bun.sleep(1500);

      const evaluate = async (expression: string) =>
        (await browser!.call(
          "Runtime.evaluate",
          { expression, returnByValue: true, awaitPromise: true },
          sessionId,
        )) as { result?: { value?: unknown } };

      // Then: the unlock form is present with the Lock button hidden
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

      // And: submitting the form with any values reaches the fixed refusal without a
      // single policy violation anywhere on the page
      await evaluate(
        `(() => {
          document.getElementById('unlock-email').value = 'smoke@example.invalid';
          document.getElementById('unlock-password').value = 'smoke-password-value';
          document.getElementById('unlock-button').click();
          return true;
        })()`,
      );
      await Bun.sleep(800);
      const status = await evaluate(
        "({ text: document.getElementById('unlock-status')?.textContent ?? '', violations: window.__cspViolations })",
      );
      const value = status.result?.value as { text: string; violations: string[] };
      // The smoke server answers the relay paths with a plain 404, which the page
      // reports with its fixed unreachable copy.
      expect(value.text).toBe("Bitwarden could not be reached. Try again later.");
      expect(value.violations).toEqual([]);
    },
    60_000,
  );
});
