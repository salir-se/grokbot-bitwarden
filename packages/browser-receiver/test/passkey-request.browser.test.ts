import { expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { startHttpsLoginLab } from "../../login-lab/src/https-fixture.ts";
import { launchChromium } from "./chromium.ts";

test("Chrome distinguishes a WebAuthn hint from a real passkey assertion request", async () => {
  // Given: an isolated browser has a test-only proxy and a local HTTPS login page.
  const scratch = await mkdtemp(join(tmpdir(), "gbb-passkey-request-"));
  let lab: Awaited<ReturnType<typeof startHttpsLoginLab>> | undefined;
  let browser: Awaited<ReturnType<typeof launchChromium>> | undefined;
  try {
    lab = await startHttpsLoginLab();
    const extension = join(scratch, "extension");
    await mkdir(extension);
    const built = await Bun.build({
      entrypoints: [join(import.meta.dir, "fixtures", "passkey-request-worker.ts")],
      outdir: extension,
      naming: "worker.js",
      target: "browser",
      format: "iife",
    });
    expect(built.success).toBe(true);
    await writeFile(
      join(extension, "manifest.json"),
      JSON.stringify({
        manifest_version: 3,
        name: "Local WebAuthn refusal test",
        version: "0.1.0",
        permissions: ["webAuthenticationProxy"],
        background: { service_worker: "worker.js" },
      }),
    );
    browser = await launchChromium(extension, join(scratch, "profile"), undefined, {
      hosts: ["login.example.test"],
      spki: lab.spki,
    });
    const worker = await browser.worker();
    const { targetId } = await browser.call("Target.createTarget", {
      url: lab.origin + "/username",
    });
    await browser.call("Target.activateTarget", { targetId });
    const { sessionId } = await browser.call("Target.attachToTarget", { targetId, flatten: true });
    const pageCheck = async (expression: string) => {
      const { result, exceptionDetails } = await browser!.call(
        "Runtime.evaluate",
        { expression, returnByValue: true, awaitPromise: true, userGesture: true },
        sessionId,
      );
      if (exceptionDetails) throw new Error("WebAuthn test page unavailable");
      return result.value === true;
    };
    const deadline = Date.now() + 5000;
    while (
      !(await pageCheck(
        "isSecureContext && document.hasFocus() && !!document.querySelector('[autocomplete=username]')",
      ))
    ) {
      if (Date.now() >= deadline) throw new Error("Local login page did not become ready");
      await Bun.sleep(25);
    }

    expect(await browser.dispatch(worker.sessionId, "attach")).toBe(true);
    try {
      // When: the site offers passkey autocomplete on a focused username field.
      const focused = await pageCheck(`(async () => {
        const field = document.querySelector('[autocomplete=username]');
        field.autocomplete = 'username webauthn';
        field.focus();
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        return document.activeElement === field && field.autocomplete === 'username webauthn';
      })()`);
      expect(focused).toBe(true);

      // Then: the hint by itself produces no assertion request.
      expect(await browser.dispatch(worker.sessionId, "count")).toBe(0);

      // When: the website actually asks Chrome for a public-key credential.
      const declined = await pageCheck(`(async () => {
        try {
          await navigator.credentials.get({
            publicKey: { challenge: crypto.getRandomValues(new Uint8Array(32)) },
            signal: AbortSignal.timeout(3000)
          });
          return false;
        } catch (error) {
          return error.name === 'NotAllowedError' && error.message === 'Local test declined the request';
        }
      })()`);

      // Then: the proxy saw exactly one request and the page received a refusal.
      expect(await browser.dispatch(worker.sessionId, "count")).toBe(1);
      expect(declined).toBe(true);
    } finally {
      expect(await browser.dispatch(worker.sessionId, "detach")).toBe(true);
    }
  } finally {
    await browser?.stop();
    await lab?.stop();
    await rm(scratch, { recursive: true, force: true });
  }
}, 30_000);
