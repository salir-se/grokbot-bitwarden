import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { chmod, mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";

import { recordTestPhase } from "../../../scripts/test/performance.ts";
import { startHttpsLoginLab } from "../../login-lab/src/https-fixture.ts";
import { launchChromium } from "./chromium.ts";

async function domFixture() {
  const started = performance.now();
  // Given: a real isolated TLS server, randomized samples and a dedicated MV3 component fixture.
  const lab = await startHttpsLoginLab();
  const scratch = await mkdtemp(join(tmpdir(), "gbb-dom-browser-"));
  let browser: Awaited<ReturnType<typeof launchChromium>> | undefined;
  const cleanup = async () => {
    const started = performance.now();
    await browser?.stop();
    await lab.stop();
    await rm(scratch, { recursive: true, force: true });
    recordTestPhase("dom.cleanup", performance.now() - started);
  };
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

    recordTestPhase("dom.setup", performance.now() - started);
    return { lab, run, cleanup };
  } catch (error) {
    await cleanup();
    throw error;
  }
}

describe("real HTTPS receiver-only DOM scenarios", () => {
  let f: Awaited<ReturnType<typeof domFixture>>;
  beforeAll(async () => {
    f = await domFixture();
  }, 15000);
  afterAll(async () => {
    await f?.cleanup();
  });

  test.each(["/listener-delay", "/same-frame-listener-delay"])(
    "fills %s after its actual content listener is ready",
    async (path) => {
      // Given: document completion precedes a deterministically delayed content listener.
      // When: the receiver selects and fills the new document.
      const outcome = await f.run(path);
      // Then: input and cleanup succeed only after the actual listener is ready.
      expect(outcome.error === undefined && !!outcome.receipt).toBe(true);
      expect(outcome.receipt).toMatchObject({
        fields: 3,
        submission: "not_attempted",
        cleanup: "cleared",
        error_code: null,
      });
      if (path === "/same-frame-listener-delay")
        expect(Number.isSafeInteger(outcome.frame_id) && outcome.frame_id > 0).toBe(true);
    },
  );

  test("fills the actual same-origin child document and submits exactly once", async () => {
    // Given: the only login form belongs to a same-origin child document.
    const before = f.lab.counters.matchingPosts;
    // When: the restricted receiver fills and submits it.
    const framed = await f.run("/same-frame", { submit: true });
    // Then: actual child identity, activation and the completed server request agree.
    expect(framed.error ?? "none").toBe("none");
    expect(framed.activation).toBe(true);
    expect(framed.receipt).toMatchObject({
      fields: 3,
      submission: "acknowledged",
      error_code: null,
    });
    expect(framed.frame_id > 0 && framed.document_differs_from_top).toBe(true);
    expect(f.lab.counters.matchingPosts).toBe(before + 1);
  });

  test("clears input properties and copied attributes without submitting", async () => {
    // Given: the page mirrors input into persistent value attributes.
    const before = f.lab.counters.input;
    const postsBefore = f.lab.counters.posts;
    // When: the receiver fills without submission and confirms cleanup.
    const fill = await f.run("/attribute");
    // Then: both fields and their copied attributes are gone and replay is blocked.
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
    expect(f.lab.counters.input).toBe(before + 2);
    expect(f.lab.counters.posts).toBe(postsBefore);
  });

  test.each([
    "/get",
    "/hidden",
    "/opacity",
    "/readonly",
    "/text-password",
    "/cross-action",
    "/cross-frame",
    "/override",
  ])("refuses unsafe form %s without input or submission", async (path) => {
    // Given: an unsupported form is isolated in a fresh tab.
    const before = { ...f.lab.counters };
    // When: the receiver attempts selection and submission.
    const outcome = await f.run(path, { submit: true });
    // Then: refusal is explicit and the destroyed tab produced no requests or input.
    expect(["UNSUPPORTED_PAGE", "NO_LOGIN_FORM", "HOST_MISMATCH"].includes(outcome.error)).toBe(
      true,
    );
    expect(f.lab.counters).toEqual(before);
  });

  test("per-effect revocation stops the next input", async () => {
    // Given: approval is revoked between independently authorized input effects.
    const before = f.lab.counters.posts;
    // When: the receiver attempts the next effect.
    const revoked = await f.run("/standard", { scenario: "revoke" });
    // Then: it clears the one entered field and never submits.
    expect(revoked.receipt).toMatchObject({
      fields: 1,
      cleanup: "cleared",
      error_code: "CONNECTION_REVOKED",
    });
    expect(f.lab.counters.posts).toBe(before);
  });

  test("navigation prevents input through an old document identity", async () => {
    // Given: a prepared operation's original document is replaced.
    const before = f.lab.counters.posts;
    // When: execution uses that old identity.
    const result = await f.run("/standard", { scenario: "navigate" });
    // Then: the receiver refuses without submission.
    expect(result.error).toBe("PAGE_NOT_ACTIVE");
    expect(f.lab.counters.posts).toBe(before);
  });

  test("native submission serializes the approved fields before cleanup", async () => {
    // Given: a real native POST form is bound to the receiver.
    const before = f.lab.counters.matchingPosts;
    // When: it fills and submits the approved item.
    const submitted = await f.run("/standard", { submit: true });
    // Then: the completed request contains the matching values exactly once.
    expect(submitted.receipt).toMatchObject({
      fields: 3,
      submission: "acknowledged",
      error_code: null,
    });
    expect(f.lab.counters.matchingPosts).toBe(before + 1);
  });

  test("submitted username step permits only the password continuation", async () => {
    // Given: a native form contains only the username step.
    const before = f.lab.counters.usernamePosts;
    // When: the receiver submits that step.
    const username = await f.run("/username", { submit: true });
    // Then: the acknowledged request permits a password continuation.
    expect(username.receipt).toMatchObject({
      fields: 1,
      continuation: "password",
      submission: "acknowledged",
      error_code: null,
    });
    expect(f.lab.counters.usernamePosts).toBe(before + 1);
  });

  test("an unsubmitted username cannot authorize a password continuation", async () => {
    // Given: the username-only page has not been submitted.
    // When: the receiver fills it without submission.
    const outcome = await f.run("/username");
    // Then: activation succeeds, but no continuation permission is invented.
    expect(
      outcome.error === undefined &&
        outcome.phase === undefined &&
        outcome.activation === true &&
        !!outcome.receipt,
    ).toBe(true);
    expect(outcome.receipt.continuation).toBe("none");
  });

  test("password-only input is cleared without a further continuation", async () => {
    // Given: the page contains only the password step.
    // When: the receiver fills without submission.
    const outcome = await f.run("/password");
    // Then: the password is cleared and no continuation remains.
    expect(outcome.receipt).toMatchObject({ fields: 2, continuation: "none", cleanup: "cleared" });
  });

  test.each(["/prevent", "/serialize-only"])(
    "withholds submission acknowledgment for %s",
    async (path) => {
      // Given: page code prevents a real destination request.
      // When: the receiver attempts submission.
      const outcome = await f.run(path, { submit: true });
      // Then: field cleanup does not turn uncertainty into acknowledged submission.
      expect(outcome.receipt).toMatchObject({
        submission: "unknown",
        error_code: "SUBMISSION_UNKNOWN",
        cleanup: "cleared",
      });
      if (path === "/prevent") expect(outcome.receipt.continuation).toBe("none");
    },
  );

  test("changing the form during input stops submission and clears the first field", async () => {
    // Given: page code changes the form method after the first input.
    // When: the next effect checks the live form.
    const outcome = await f.run("/mutate", { submit: true });
    // Then: mutation is refused before submission and the owned field is cleared.
    expect(outcome.receipt).toMatchObject({
      fields: 1,
      error_code: "UNSUPPORTED_PAGE",
      cleanup: "cleared",
      submission: "not_attempted",
    });
  });

  test("cancellation confirms owned field cleanup", async () => {
    // Given: a prepared operation is cancelled during input.
    // When: execution observes that cancellation.
    const outcome = await f.run("/standard", { scenario: "abort" });
    // Then: the receiver confirms cleanup.
    expect(outcome.receipt.cleanup).toBe("cleared");
  });

  test("the original preparation deadline fences late input", async () => {
    // Given: the original preparation deadline passes before execution.
    // When: the receiver attempts the late effect.
    const outcome = await f.run("/standard", { scenario: "deadline" });
    // Then: the receiver refuses the expired operation.
    expect(outcome.error).toBe("GRANT_EXPIRED");
  });

  test.each(["/submit-mutate", "/formdata-mutate"])(
    "blocks a changed destination during %s",
    async (path) => {
      // Given: a form handler attempts to replace the approved destination.
      const before = f.lab.counters.crossOriginPosts;
      // When: submission finishes and its owned tab is removed.
      await f.run(path, { submit: true });
      // Then: no off-origin request escaped the installed network fence.
      expect(f.lab.counters.crossOriginPosts).toBe(before);
    },
  );

  test.each(["/ajax", "/spa"])("acknowledges the actual request from %s", async (path) => {
    // Given: a real AJAX or delayed-rendered form has an approved destination.
    const before = f.lab.counters.matchingPosts;
    // When: the receiver fills and submits it.
    const outcome = await f.run(path, { submit: true });
    // Then: the completed server request and receipt agree.
    expect(outcome.receipt).toMatchObject({ submission: "acknowledged", error_code: null });
    if (path === "/ajax") expect(outcome.receipt.cleanup).toBe("cleared");
    expect(f.lab.counters.matchingPosts).toBe(before + 1);
  });

  test("installed rules block page worker and popup escape paths", async () => {
    // Given: page code attempts dedicated, shared and service workers plus a popup.
    const before = f.lab.counters.policyPassed;
    // When: all attempted escapes and their server witness complete.
    const outcome = await f.run("/workers");
    // Then: only the boolean policy proof reaches the server.
    expect(outcome.receipt.error_code).toBeNull();
    expect(f.lab.counters.workerScripts).toBe(0);
    expect(f.lab.counters.popups).toBe(0);
    expect(f.lab.counters.policyPassed).toBe(before + 1);
  });

  test("cleanup racing a pending effect prevents the second input", async () => {
    // Given: receiver cleanup races the next authorized effect.
    const before = f.lab.counters.input;
    // When: that effect resumes after cleanup.
    const outcome = await f.run("/cleanup-race", { scenario: "cleanup-race" });
    // Then: only one field was entered and the operation remains revoked.
    expect(outcome.receipt).toMatchObject({
      fields: 1,
      cleanup: "cleared",
      error_code: "CONNECTION_REVOKED",
    });
    expect(f.lab.counters.input).toBe(before + 1);
  });

  test.each(["/open-shadow", "/open-shadow-nested", "/same-frame-shadow", "/open-shadow-frame"])(
    "submits the actual scoped form in %s",
    async (path) => {
      // Given: a permitted open shadow tree owns the form or same-origin child.
      const before = f.lab.counters.matchingPosts;
      // When: the real receiver fills and submits that target.
      const outcome = await f.run(path, { submit: true });
      // Then: actual serialization produces one matching request.
      expect(outcome.receipt).toMatchObject({
        fields: 3,
        submission: "acknowledged",
        error_code: null,
      });
      expect(f.lab.counters.matchingPosts).toBe(before + 1);
    },
  );

  test.each([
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
  ])("refuses unsafe frame or shadow target %s", async (path) => {
    // Given: an unsupported frame or shadow target is isolated in a fresh tab.
    const before = { input: f.lab.counters.input, posts: f.lab.counters.posts };
    // When: the receiver attempts target selection.
    const outcome = await f.run(path);
    // Then: actual layout/focus boundaries refuse every input and submission.
    expect(["UNSUPPORTED_PAGE", "PAGE_NOT_ACTIVE", "NO_LOGIN_FORM"].includes(outcome.error)).toBe(
      true,
    );
    expect({ input: f.lab.counters.input, posts: f.lab.counters.posts }).toEqual(before);
  });

  test.each(["/own-label-cover", "/edge-cut"])(
    "fills a login whose own label covers it or whose edge is cut off at %s",
    async (path) => {
      // Given: the username centre is under its own label, or partly left of the viewport.
      // When: the real receiver fills and submits the form.
      const outcome = await f.run(path, { submit: true });
      // Then: fill-time checks accept the field and no error is reported.
      expect(outcome.receipt).toMatchObject({ submission: "acknowledged", error_code: null });
    },
  );

  test.each(["/foreign-cover", "/centre-outside"])(
    "refuses a login covered by a foreign element or centred outside the viewport at %s",
    async (path) => {
      // Given: a non-label element covers the centre beside a genuine label, or the centre is offscreen.
      const before = { input: f.lab.counters.input, posts: f.lab.counters.posts };
      // When: the receiver attempts target selection.
      const outcome = await f.run(path);
      // Then: nothing is typed or submitted.
      expect(["UNSUPPORTED_PAGE", "NO_LOGIN_FORM"].includes(outcome.error)).toBe(true);
      expect({ input: f.lab.counters.input, posts: f.lab.counters.posts }).toEqual(before);
    },
  );

  test("clears shadow inputs and copied attributes without submitting", async () => {
    // Given: the open shadow form copies values to attributes.
    // When: the receiver fills without submission and performs cleanup.
    const outcome = await f.run("/open-shadow");
    // Then: all owned values and attributes are cleared.
    expect(outcome.receipt).toMatchObject({ fields: 3, cleanup: "cleared", error_code: null });
    expect(outcome.clean).toBe(true);
  });
});
