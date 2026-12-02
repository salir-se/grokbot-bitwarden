import { expect, test } from "bun:test";
import { chmod, mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";

import { startHttpsLoginLab } from "../../login-lab/src/https-fixture.ts";
import { launchChromium } from "./chromium.ts";

test("real HTTPS receiver-only input rejects unsafe forms and confirms owned DOM cleanup", async () => {
  // Given: a real isolated TLS server, randomized samples and a dedicated MV3 component fixture.
  const lab = await startHttpsLoginLab();
  const scratch = await mkdtemp(join(tmpdir(), "gbb-dom-browser-"));
  let browser: Awaited<ReturnType<typeof launchChromium>> | undefined;
  try {
    const extension = join(scratch, "extension");
    await mkdir(extension);
    for (const [source, naming] of [
      ["fixtures/dom-worker.ts", "worker.js"],
      ["fixtures/dom-probe.ts", "probe.js"],
      ["fixtures/dom-delayed-content.ts", "content.js"],
    ]) {
      const built = await Bun.build({
        entrypoints: [join(import.meta.dir, source!)],
        target: "browser",
        format: "iife",
        outdir: extension,
        naming: naming!,
      });
      expect(built.success).toBe(true);
    }
    await writeFile(
      join(extension, "manifest.json"),
      JSON.stringify({
        manifest_version: 3,
        name: "DOM isolated component proof",
        version: "0.1.0",
        background: { service_worker: "worker.js" },
        permissions: ["tabs", "webNavigation", "declarativeNetRequest", "webRequest"],
        host_permissions: ["https://login.example.test/*", "https://other.example.test/*"],
        content_scripts: [
          {
            matches: ["https://login.example.test/*", "https://other.example.test/*"],
            js: ["content.js", "probe.js"],
            all_frames: true,
            run_at: "document_idle",
          },
        ],
      }),
    );
    let chromium = process.env.CHROMIUM_BIN;
    if (!chromium) {
      const cache = join(homedir(), ".cache/ms-playwright");
      const directory = (await readdir(cache))
        .filter((name) => /^chromium-\d+$/.test(name))
        .sort((a, b) => Number(b.split("-")[1]) - Number(a.split("-")[1]))[0]!;
      chromium = join(cache, directory, "chrome-linux64/chrome");
    }
    const wrapper = join(scratch, "chromium-tls");
    const quote = (value: string) => "'" + value.replaceAll("'", "'\\''") + "'";
    await writeFile(
      wrapper,
      `#!/bin/sh\nexec ${quote(chromium)} ${quote("--host-resolver-rules=MAP login.example.test 127.0.0.1, MAP other.example.test 127.0.0.1")} ${quote("--ignore-certificate-errors-spki-list=" + lab.spki)} --no-proxy-server "$@"\n`,
    );
    await chmod(wrapper, 0o700);
    browser = await launchChromium(extension, join(scratch, "profile"), wrapper);
    const worker = await browser.worker();
    const run = async (path: string, extra = {}) => {
      const pending = browser!.dispatch(worker.sessionId, {
        origin: lab.origin,
        path,
        ...extra,
      });
      const deadline = Date.now() + 3000;
      while (Date.now() < deadline) {
        if ((await browser!.dispatch(worker.sessionId, { operation: "ready" })).ready) break;
        await Bun.sleep(10);
      }
      const { targetInfos } = await browser!.call("Target.getTargets");
      const page = targetInfos.find(
        (target: any) => target.type === "page" && target.url === lab.origin + path,
      );
      if (!page) throw new Error("Component page unavailable");
      await browser!.call("Target.activateTarget", { targetId: page.targetId });
      const { sessionId } = await browser!.call("Target.attachToTarget", {
        targetId: page.targetId,
        flatten: true,
      });
      await browser!.call("Page.bringToFront", {}, sessionId);
      const contexts = new Set<number>();
      const contextFrames = new Map<number, string>();
      const unsubscribe = browser!.onEvent!((event) => {
        if (
          event.sessionId === sessionId &&
          event.method === "Runtime.executionContextCreated" &&
          event.params?.context?.auxData?.isDefault === false
        ) {
          contexts.add(event.params.context.id);
          if (typeof event.params.context.auxData.frameId === "string")
            contextFrames.set(event.params.context.id, event.params.context.auxData.frameId);
        }
      });
      let detached = false;
      try {
        await browser!.call("Runtime.enable", {}, sessionId);
        // A completed page does not prove document_idle content listeners exist yet.
        // Observe the actual fixed hook in every eligible frame before starting selection.
        let listenersReady = false;
        while (Date.now() < deadline) {
          const { frameTree } = await browser!.call("Page.getFrameTree", {}, sessionId);
          const expectedFrames = new Set<string>();
          const visit = (node: any, sameOriginAncestors: boolean) => {
            let eligible = false;
            try {
              eligible = sameOriginAncestors && new URL(node.frame.url).origin === lab.origin;
            } catch {
              /* Non-HTTPS and opaque frames are not eligible fill candidates. */
            }
            if (eligible) expectedFrames.add(node.frame.id);
            for (const child of node.childFrames ?? []) visit(child, eligible);
          };
          visit(frameTree, true);
          const readyFrames = new Set<string>();
          for (const contextId of contexts) {
            const frameId = contextFrames.get(contextId);
            if (!frameId || !expectedFrames.has(frameId)) continue;
            const identity = await browser!.call(
              "Runtime.evaluate",
              {
                expression: `globalThis.chrome?.runtime?.id===${JSON.stringify(new URL(worker.url).hostname)}&&typeof globalThis.__gbbDocumentIdentity==='function'?globalThis.__gbbDocumentIdentity():null`,
                contextId,
                awaitPromise: true,
                returnByValue: true,
              },
              sessionId,
            );
            if (
              identity.result?.value?.ok === true &&
              identity.result.value.target?.origin === lab.origin
            )
              readyFrames.add(frameId);
          }
          if (
            expectedFrames.size > 0 &&
            [...expectedFrames].every((frame) => readyFrames.has(frame))
          ) {
            listenersReady = true;
            break;
          }
          await Bun.sleep(10);
        }
        if (!listenersReady) throw new Error("Component document identity unavailable");
        await browser!.dispatch(worker.sessionId, { operation: "continue" });
        let settled = false;
        pending.then(
          () => {
            settled = true;
          },
          () => {
            settled = true;
          },
        );
        let target: any;
        while (!settled && Date.now() < deadline) {
          const current = await browser!.dispatch(worker.sessionId, {
            operation: "ready",
          });
          if (current.ready && current.target) {
            target = current.target;
            break;
          }
          await Bun.sleep(10);
        }
        if (settled) return await pending;
        if (!target) throw new Error("Component target unavailable");
        let focused = false;
        let topContextId: number | undefined;
        for (const contextId of contexts) {
          const identity = await browser!.call(
            "Runtime.evaluate",
            {
              expression: `globalThis.chrome?.runtime?.id===${JSON.stringify(new URL(worker.url).hostname)}&&typeof globalThis.__gbbDocumentIdentity==='function'?globalThis.__gbbDocumentIdentity():null`,
              contextId,
              awaitPromise: true,
              returnByValue: true,
            },
            sessionId,
          );
          if (identity.result?.value?.target?.frame_id === 0) topContextId = contextId;
          if (JSON.stringify(identity.result?.value?.target) !== JSON.stringify(target)) continue;
          const outcome = await browser!.call(
            "Runtime.evaluate",
            {
              expression: "globalThis.__gbbFocusFillTarget()",
              contextId,
              userGesture: true,
              awaitPromise: true,
              returnByValue: true,
            },
            sessionId,
          );
          focused = outcome.result?.value?.focused === true;
        }
        if (path === "/same-frame-focus" && topContextId !== undefined)
          await browser!.call(
            "Runtime.evaluate",
            {
              expression: "globalThis.__gbbStealFixtureFocus()",
              contextId: topContextId,
              userGesture: true,
              returnByValue: true,
            },
            sessionId,
          );
        unsubscribe();
        await browser!.call("Target.detachFromTarget", { sessionId });
        detached = true;
        await browser!.dispatch(worker.sessionId, { operation: "continue" });
        return { ...(await pending), activation: focused };
      } finally {
        unsubscribe();
        if (!detached)
          await browser!.call("Target.detachFromTarget", { sessionId }).catch(() => {});
      }
    };

    // When: document completion precedes the extension listener's deterministic delayed startup.
    const delayedListener = await run("/listener-delay");
    expect({
      error:
        delayedListener.error === undefined
          ? "none"
          : ["FILL_FAILED", "UNSUPPORTED_PAGE", "PAGE_NOT_ACTIVE"].includes(delayedListener.error)
            ? delayedListener.error
            : "OTHER",
      phase:
        delayedListener.phase === undefined
          ? "none"
          : ["select", "prepare", "execute"].includes(delayedListener.phase)
            ? delayedListener.phase
            : "OTHER",
      receiptPresent: !!delayedListener.receipt,
    }).toEqual({ error: "none", phase: "none", receiptPresent: true });
    expect(delayedListener.receipt).toMatchObject({
      fields: 3,
      submission: "not_attempted",
      cleanup: "cleared",
      error_code: null,
    });

    // And: the only login form is inside a real same-origin child document.
    const framed = await run("/same-frame", { submit: true });
    expect(framed.error ?? "none").toBe("none");
    expect(framed.activation).toBe(true);
    expect(framed.receipt).toMatchObject({
      fields: 3,
      submission: "acknowledged",
      error_code: null,
    });
    expect(framed.frame_id > 0 && framed.document_differs_from_top).toBe(true);
    await Bun.sleep(50);
    expect(lab.counters.matchingPosts).toBe(1);
    // And: a ready top document cannot substitute for its delayed child listener.
    const delayedChild = await run("/same-frame-listener-delay");
    expect({
      refused: delayedChild.error !== undefined,
      selectedChild: Number.isSafeInteger(delayedChild.frame_id) && delayedChild.frame_id > 0,
      receiptPresent: !!delayedChild.receipt,
    }).toEqual({ refused: false, selectedChild: true, receiptPresent: true });
    expect(delayedChild.receipt).toMatchObject({
      fields: 3,
      submission: "not_attempted",
      cleanup: "cleared",
      error_code: null,
    });
    const initialInput = lab.counters.input;
    const initialPosts = lab.counters.posts;

    // Then: safe top-level input is filled and its properties and copied attributes are cleared.
    const fill = await run("/attribute");
    expect(fill.error ?? "none").toBe("none");
    expect(fill.receipt).toMatchObject({
      effect: "input",
      fields: 3,
      cleanup: "cleared",
      submission: "not_attempted",
      error_code: null,
    });
    expect(fill.cleanup).toBe("cleared");
    expect(fill.replayBlocked).toBe(true);
    expect(fill.clean).toBe(true);
    expect(lab.counters.input).toBe(initialInput + 2);

    // Then: unsafe and ambiguous forms never receive input or reach the server submission endpoint.
    const before = { ...lab.counters };
    for (const path of [
      "/get",
      "/hidden",
      "/opacity",
      "/readonly",
      "/text-password",
      "/cross-action",
      "/cross-frame",
      "/override",
    ]) {
      const outcome = await run(path, { submit: true });
      const refusal = {
        scenario: path,
        phase: ["select", "prepare", "execute"].includes(outcome.phase) ? outcome.phase : "OTHER",
        error: [
          "UNSUPPORTED_PAGE",
          "NO_LOGIN_FORM",
          "HOST_MISMATCH",
          "FILL_FAILED",
          "PAGE_NOT_ACTIVE",
          "GRANT_EXPIRED",
        ].includes(outcome.error)
          ? outcome.error
          : "OTHER",
      };
      expect(refusal).toMatchObject({
        error: expect.stringMatching(/^(UNSUPPORTED_PAGE|NO_LOGIN_FORM|HOST_MISMATCH)$/),
      });
    }
    expect(lab.counters).toEqual(before);

    // And: per-effect revocation stops the next input, while navigation blocks the old document.
    const revoked = await run("/standard", { scenario: "revoke" });
    expect(revoked.receipt).toMatchObject({
      fields: 1,
      cleanup: "cleared",
      error_code: "CONNECTION_REVOKED",
    });
    expect((await run("/standard", { scenario: "navigate" })).error).toBe("PAGE_NOT_ACTIVE");
    expect(lab.counters.posts).toBe(initialPosts);

    // And: actual native form submission serializes randomized values before owned fields are cleared.
    const submitted = await run("/standard", { submit: true });
    expect(submitted.receipt).toMatchObject({
      fields: 3,
      submission: "acknowledged",
      error_code: null,
    });
    await Bun.sleep(50);
    expect(lab.counters.matchingPosts).toBe(2);
    const username = await run("/username", { submit: true });
    expect(username.receipt).toMatchObject({
      fields: 1,
      continuation: "password",
      submission: "acknowledged",
      error_code: null,
    });
    await Bun.sleep(50);
    expect(lab.counters.usernamePosts).toBe(1);
    const unsubmittedUsername = await run("/username");
    // Keep an actual pre-input refusal diagnosable without printing a page, value or arbitrary error.
    const allowedErrors = [
      "PAGE_NOT_ACTIVE",
      "HOST_MISMATCH",
      "UNSUPPORTED_PAGE",
      "NO_LOGIN_FORM",
      "INSECURE_ORIGIN",
      "GRANT_EXPIRED",
      "FILL_FAILED",
      "FEATURE_UNAVAILABLE",
    ];
    expect({
      error:
        unsubmittedUsername.error === undefined
          ? "none"
          : allowedErrors.includes(unsubmittedUsername.error)
            ? unsubmittedUsername.error
            : "OTHER",
      phase:
        unsubmittedUsername.phase === undefined
          ? "none"
          : ["select", "prepare", "execute"].includes(unsubmittedUsername.phase)
            ? unsubmittedUsername.phase
            : "OTHER",
      activation: unsubmittedUsername.activation === true,
      receiptPresent: !!unsubmittedUsername.receipt,
      receiptContinuation: ["none", "password"].includes(unsubmittedUsername.receipt?.continuation)
        ? unsubmittedUsername.receipt.continuation
        : "missing-or-invalid",
    }).toEqual({
      error: "none",
      phase: "none",
      activation: true,
      receiptPresent: true,
      receiptContinuation: "none",
    });
    expect((await run("/password")).receipt).toMatchObject({
      fields: 2,
      continuation: "none",
      cleanup: "cleared",
    });
    expect((await run("/prevent", { submit: true })).receipt).toMatchObject({
      submission: "unknown",
      error_code: "SUBMISSION_UNKNOWN",
      continuation: "none",
      cleanup: "cleared",
    });
    expect((await run("/mutate", { submit: true })).receipt).toMatchObject({
      fields: 1,
      error_code: "UNSUPPORTED_PAGE",
      cleanup: "cleared",
      submission: "not_attempted",
    });
    expect((await run("/standard", { scenario: "abort" })).receipt.cleanup).toBe("cleared");
    expect((await run("/standard", { scenario: "deadline" })).error).toBe("GRANT_EXPIRED");
    for (const path of ["/submit-mutate", "/formdata-mutate"]) {
      await run(path, { submit: true });
      await Bun.sleep(50);
      expect(lab.counters.crossOriginPosts).toBe(0);
    }
    const ajaxBefore = lab.counters.matchingPosts;
    const ajax = await run("/ajax", { submit: true });
    expect(ajax.receipt).toMatchObject({
      submission: "acknowledged",
      error_code: null,
      cleanup: "cleared",
    });
    await Bun.sleep(50);
    expect(lab.counters.matchingPosts).toBe(ajaxBefore + 1);
    expect((await run("/serialize-only", { submit: true })).receipt).toMatchObject({
      submission: "unknown",
      error_code: "SUBMISSION_UNKNOWN",
      cleanup: "cleared",
    });
    expect((await run("/workers")).receipt.error_code).toBeNull();
    await Bun.sleep(50);
    expect(lab.counters).toMatchObject({
      workerScripts: 0,
      popups: 0,
      policyPassed: 1,
    });
    expect((await run("/spa", { submit: true })).receipt).toMatchObject({
      submission: "acknowledged",
      error_code: null,
    });
    const raceBefore = lab.counters.input;
    expect((await run("/cleanup-race", { scenario: "cleanup-race" })).receipt).toMatchObject({
      fields: 1,
      cleanup: "cleared",
      error_code: "CONNECTION_REVOKED",
    });
    expect(lab.counters.input).toBe(raceBefore + 1);
    const shadowBefore = lab.counters.matchingPosts;
    const shadow = await run("/open-shadow", { submit: true });
    expect(shadow.receipt).toMatchObject({
      fields: 3,
      submission: "acknowledged",
      error_code: null,
    });
    await Bun.sleep(50);
    expect(lab.counters.matchingPosts).toBe(shadowBefore + 1);
    const unsafeFrameBefore = {
      input: lab.counters.input,
      posts: lab.counters.posts,
    };
    for (const path of [
      "/same-frame-hidden",
      "/same-frame-offscreen",
      "/same-frame-covered",
      "/same-frame-cross-overlay",
      "/same-frame-ambiguous",
      "/same-frame-focus",
      "/same-frame-transform",
      "/open-shadow-hidden",
      "/open-shadow-covered",
      "/open-shadow-wide",
      "/closed-shadow",
    ]) {
      const outcome = await run(path);
      expect({
        path,
        error: outcome.error ?? "none",
        rejected: ["UNSUPPORTED_PAGE", "PAGE_NOT_ACTIVE", "NO_LOGIN_FORM"].includes(outcome.error),
      }).toMatchObject({ rejected: true });
    }
    expect({ input: lab.counters.input, posts: lab.counters.posts }).toEqual(unsafeFrameBefore);
    const shadowClean = await run("/open-shadow");
    expect(shadowClean.receipt).toMatchObject({
      fields: 3,
      cleanup: "cleared",
      error_code: null,
    });
    expect(shadowClean.clean).toBe(true);
    for (const path of ["/open-shadow-nested", "/same-frame-shadow", "/open-shadow-frame"]) {
      const before = lab.counters.matchingPosts;
      const outcome = await run(path, { submit: true });
      expect(outcome.receipt).toMatchObject({
        fields: 3,
        submission: "acknowledged",
        error_code: null,
      });
      await Bun.sleep(50);
      expect(lab.counters.matchingPosts).toBe(before + 1);
    }
  } finally {
    await browser?.stop();
    await lab.stop();
    await rm(scratch, { recursive: true, force: true });
  }
}, 30000);
