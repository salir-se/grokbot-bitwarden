import { expect, test } from "bun:test";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { buildHostedReceiver } from "../build-hosted.ts";
import receiverManifest from "../package.json";
import { launchChromium } from "./chromium.ts";

test("Chrome loads the hosted artifact and recreates its public identity after worker loss", async () => {
  // Given: the actual installable extension, a fresh Chrome profile and no live account.
  const scratch = await mkdtemp(join(tmpdir(), "gbb-hosted-chrome-"));
  let browser: Awaited<ReturnType<typeof launchChromium>> | undefined;
  try {
    const extension = await buildHostedReceiver(join(scratch, "extension"), {
      sourceSha: "a".repeat(40),
    });
    await mkdir(join(scratch, "profile"));
    browser = await launchChromium(extension, join(scratch, "profile"));
    const call = async (method: string, params: object = {}, sessionId?: string) => {
      try {
        return await browser!.call(method, params, sessionId);
      } catch {
        throw new Error(`Hosted browser command failed: ${method}`);
      }
    };
    let worker: { targetId: string; url: string } | undefined;
    let workerSession: { sessionId: string } | undefined;
    const deadline = Date.now() + 5000;
    while (Date.now() < deadline) {
      const { targetInfos } = await call("Target.getTargets", {
        filter: [{ type: "service_worker" }, { exclude: true }],
      });
      for (const target of targetInfos) {
        if (!target.url.startsWith("chrome-extension://") || !target.url.endsWith("/background.js"))
          continue;
        const session = await call("Target.attachToTarget", {
          targetId: target.targetId,
          flatten: true,
        });
        const manifest = await call(
          "Runtime.evaluate",
          { expression: "chrome.runtime.getManifest().name", returnByValue: true },
          session.sessionId,
        );
        if (manifest.result.value === "Grok Bot Bitwarden Receiver") {
          worker = target;
          workerSession = session;
          break;
        }
        await call("Target.detachFromTarget", { sessionId: session.sessionId });
      }
      if (worker) break;
      await Bun.sleep(10);
    }
    if (!worker || !workerSession) throw new Error("Hosted extension worker did not load");
    const opened = await call(
      "Runtime.evaluate",
      {
        expression: "chrome.action.openPopup().then(()=>true)",
        awaitPromise: true,
        returnByValue: true,
      },
      workerSession.sessionId,
    );
    if (opened.exceptionDetails) throw new Error("Chrome could not open the receiver action popup");
    let popup: { targetId: string; url: string } | undefined;
    while (Date.now() < deadline) {
      const { targetInfos } = await call("Target.getTargets");
      popup = targetInfos.find(
        (target: { url: string }) => target.url === new URL("popup.html", worker.url).href,
      );
      if (popup) break;
      await Bun.sleep(10);
    }
    if (!popup) throw new Error("Receiver action popup did not open");
    const popupSession = await call("Target.attachToTarget", {
      targetId: popup.targetId,
      flatten: true,
    });
    let ready = false;
    while (Date.now() < deadline) {
      try {
        const result = await call(
          "Runtime.evaluate",
          {
            expression:
              "Boolean(document.getElementById('enrollment-offer')?.value) && document.querySelector('.brand img')?.complete && document.querySelector('.brand img')?.naturalWidth === 128 && document.querySelector('.brand img')?.naturalHeight === 128",
            returnByValue: true,
          },
          popupSession.sessionId,
        );
        if (result.result.value === true) {
          ready = true;
          break;
        }
      } catch {
        // Chrome may still be creating the popup's execution context after navigation.
      }
      await Bun.sleep(10);
    }
    expect(ready).toBe(true);
    // Then: the working toolbar popup accepts a browser invitation before confirmation.
    const canPair = await call(
      "Runtime.evaluate",
      {
        expression:
          '!!document.querySelector("#invitation:enabled") && !!document.querySelector("#connect:enabled")',
        returnByValue: true,
      },
      popupSession.sessionId,
    );
    expect(canPair.result.value).toBe(true);

    // When: Chrome gives the action popup focus instead of its parent window.
    const focus = await call(
      "Runtime.evaluate",
      {
        expression: `(async () => {
          const [tab] = await chrome.tabs.query({active:true,currentWindow:true});
          const contexts = await chrome.runtime.getContexts({documentUrls:[chrome.runtime.getURL("popup.html")]});
          return contexts.length === 1 && contexts[0].contextType === "POPUP" &&
            await chrome.runtime.sendMessage("gbb-teaching-focused-window") === tab.windowId;
        })()`,
        awaitPromise: true,
        returnByValue: true,
      },
      workerSession.sessionId,
    );
    // Then: the worker receives the binding from the actual focused action popup.
    expect(focus.result.value).toBe(true);

    // Given: Chrome gives the popup a narrow or wide content area.
    for (const width of [320, 440]) {
      // When: the popup lays out its heading and connection cards.
      const geometry = await call(
        "Runtime.evaluate",
        {
          expression: `(() => {
            document.documentElement.style.width = '${width}px';
            const root = document.documentElement.getBoundingClientRect();
            const body = document.body.getBoundingClientRect();
            return {
              fits: body.left >= root.left && body.right <= root.right,
              insets: [...document.querySelectorAll('main > header, .status, .identity')].filter(element => element.getClientRects().length > 0).map(element => {
                const bounds = element.getBoundingClientRect();
                return { left: bounds.left - root.left, right: root.right - bounds.right };
              })
            };
          })()`,
          returnByValue: true,
        },
        popupSession.sessionId,
      );

      // Then: every visible card has equal breathing room on both sides and none extends past the page.
      expect(geometry.result.value.fits).toBe(true);
      expect(geometry.result.value.insets.length).toBeGreaterThanOrEqual(3);
      for (const inset of geometry.result.value.insets) {
        expect(inset.left).toBeGreaterThanOrEqual(24);
        expect(Math.abs(inset.left - inset.right)).toBeLessThan(1);
      }
    }
    await call(
      "Runtime.evaluate",
      { expression: "document.documentElement.style.removeProperty('width')" },
      popupSession.sessionId,
    );

    // And: the popup exposes the installed build so the agent can compare it with the published receipt.
    const installed = await call(
      "Runtime.evaluate",
      {
        expression: "document.getElementById('installed-build')?.textContent",
        returnByValue: true,
      },
      popupSession.sessionId,
    );
    expect(installed.result.value).toBe(`${receiverManifest.version} (aaaaaaaa)`);

    // When: the popup asks the real worker for its public offer.
    const readOffer = async () => {
      const result = await call(
        "Runtime.evaluate",
        {
          expression: "chrome.runtime.sendMessage({channel:'gbb-hosted-receiver-v1',kind:'offer'})",
          awaitPromise: true,
          returnByValue: true,
        },
        popupSession.sessionId,
      );
      if (result.exceptionDetails) throw new Error("Popup enrollment request failed");
      return result.result.value;
    };
    const first = await readOffer();
    const globals = await call(
      "Runtime.evaluate",
      {
        expression:
          "({node:typeof process,buffer:typeof Buffer,bun:typeof Bun,facades:Object.getOwnPropertyNames(globalThis).filter(key=>key.startsWith('__gbb'))})",
        returnByValue: true,
      },
      workerSession.sessionId,
    );

    // Then: the loaded receiver exports no private facade and does not claim fill authority.
    expect(first.ok).toBe(true);
    expect(first.fingerprint).toMatch(/^[a-f0-9]{64}$/);
    expect(first.fill).toEqual({ state: "unavailable", reason: "BROWSER_NOT_PAIRED" });
    expect(globals.result.value).toEqual({
      node: "undefined",
      buffer: "undefined",
      bun: "undefined",
      facades: [],
    });

    // When: an unpaired popup requests teaching or tries to attach extra data.
    const teaching = await call(
      "Runtime.evaluate",
      {
        expression: `(async () => {
          const send = extra => chrome.runtime.sendMessage({
            channel: "gbb-hosted-receiver-v1", kind: "teach-enable", fingerprint: "${first.fingerprint}", ...extra,
          });
          return {
            disabled: document.getElementById("teach-enable").disabled,
            refused: (await send({})).error,
            extra: (await send({ point: {} })).error,
            empty: localStorage.getItem("gbb-teaching-v1") === null,
          };
        })()`,
        awaitPromise: true,
        returnByValue: true,
      },
      popupSession.sessionId,
    );
    // Then: the worker enforces pairing and exact message shapes independently of the controls.
    expect(teaching.result.value).toEqual({
      disabled: true,
      refused: "TEACHING_UNAVAILABLE",
      extra: "INVALID_REQUEST",
      empty: true,
    });

    // And: stopping the worker discards its identity; the next popup request receives a new epoch and key.
    await call("ServiceWorker.enable", {}, popupSession.sessionId);
    await call("Target.detachFromTarget", { sessionId: workerSession.sessionId });
    await call("ServiceWorker.stopAllWorkers", {}, popupSession.sessionId);
    const restarted = await readOffer();
    expect(restarted.ok).toBe(true);
    expect(restarted.offer.receiver_epoch).not.toBe(first.offer.receiver_epoch);
    expect(restarted.offer.recipient_public_key).not.toBe(first.offer.recipient_public_key);
    expect(restarted.fill).toEqual(first.fill);

    // When: the same URL is opened as an ordinary tab instead of the action popup.
    const tab = await call("Target.createTarget", { url: popup.url });
    const tabSession = await call("Target.attachToTarget", {
      targetId: tab.targetId,
      flatten: true,
    });
    let tabHasControls: boolean | undefined;
    const tabDeadline = Date.now() + 3000;
    while (Date.now() < tabDeadline) {
      try {
        const tabResult = await call(
          "Runtime.evaluate",
          {
            expression: `document.querySelector("#status-description")?.textContent.includes("Chrome toolbar")
            ? !!document.querySelector("#teach-clear, #invitation, #connect, #reset") : undefined`,
            returnByValue: true,
          },
          tabSession.sessionId,
        );
        if (typeof tabResult.result?.value === "boolean") {
          tabHasControls = tabResult.result.value;
          break;
        }
      } catch {
        // The extension document is still loading.
      }
      await Bun.sleep(20);
    }
    // Then: a tab directs the user to the toolbar without accepting invitations, resets or example edits.
    expect(tabHasControls).toBe(false);
  } finally {
    await browser?.stop();
    await rm(scratch, { recursive: true, force: true });
  }
}, 15000);
