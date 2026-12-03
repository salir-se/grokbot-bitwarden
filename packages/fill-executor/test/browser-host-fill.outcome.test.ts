import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { createConnectionId, createGrantId } from "@salir/gbb-common/browser";

import { buildReceiver } from "../../browser-receiver/build.ts";
import { LocalKeyAuthority } from "../../key-authority/src/authority.ts";
import { startHttpsLoginLab } from "../../login-lab/src/https-fixture.ts";
import { startBrowserHost } from "../src/browser-host.ts";
import { launchChromium } from "../src/chromium-pipe.ts";
import { brokerFillFixture, startBrokerRelay } from "./browser-host-fill-fixture.ts";

let relay: Awaited<ReturnType<typeof startBrokerRelay>>;
beforeAll(async () => {
  relay = await startBrokerRelay();
}, 30000);
afterAll(async () => {
  await relay?.stop();
});

test("management creates a fresh network-fenced HTTPS target with actual Chrome document identity", async () => {
  // Given: an independently pinned fill artifact, a fresh private profile and the actual HTTPS fixture.
  const root = await mkdtemp(join(tmpdir(), "gbb-host-fill-target-"));
  const lab = await startHttpsLoginLab();
  const authority = await LocalKeyAuthority.open({
    directory: join(root, "authority"),
  });
  let host: Awaited<ReturnType<typeof startBrowserHost>> | undefined;
  let supervisor: Awaited<ReturnType<typeof launchChromium>> | undefined;
  try {
    const extension = await buildReceiver(join(root, "extension"), {
      authority: authority.configuration,
      fillOrigins: [lab.origin],
    });
    const receipt = JSON.parse(await readFile(join(extension, "build-receipt.json"), "utf8"));
    const profileDirectory = join(root, "profile");
    await mkdir(profileDirectory, { mode: 0o700 });
    const user_id = "owner-a",
      connection_id = createConnectionId();
    host = await startBrowserHost({
      extension,
      profileDirectory,
      user_id,
      connection_id,
      expectedArtifactSha256: receipt.artifact_sha256,
      authorityId: authority.configuration.authority_id,
      socket: join(root, "host.sock"),
      browserFactory: async (extension, profile, binary) => {
        supervisor = await launchChromium(extension, profile, binary, {
          hosts: ["login.example.test", "other.example.test"],
          spki: lab.spki,
        });
        return supervisor;
      },
    });
    const offer = await host.management.prepareEnrollment();
    const context = {
      user_id,
      connection_id,
      receiver_epoch: offer.receiver_epoch,
      conversation_id: "conversation-a",
      agent_id: "agent-a",
      browser_id: "browser-a",
    };

    // When: trusted management creates the website target and ordinary callers attempt the management operation.
    const target = await host.management.createFillTarget({
      context,
      url: lab.origin + "/simple",
    });
    const denied = await fetch("http://host/command", {
      unix: host.connection.socket,
      method: "POST",
      headers: { authorization: "Bearer " + host.connection.token },
      body: JSON.stringify({
        host_instance_id: host.connection.host_instance_id,
        command: {
          operation: "prepareBrowserFence",
          tab_id: target.tab_id,
          origin: lab.origin,
        },
      }),
    });
    const worker = await supervisor!.worker();
    const rules = await supervisor!.call(
      "Runtime.evaluate",
      {
        expression: "chrome.declarativeNetRequest.getSessionRules()",
        awaitPromise: true,
        returnByValue: true,
      },
      worker.sessionId,
    );

    // Then: actual Chrome IDs and the exact origin are bound, with verified rules already protecting that tab.
    expect(target.origin).toBe(lab.origin);
    expect(Number.isSafeInteger(target.tab_id) && target.tab_id > 0).toBe(true);
    expect(target.frame_id).toBe(0);
    expect(typeof target.document_id).toBe("string");
    expect(target.document_id.length).toBeGreaterThan(0);
    expect(
      rules.result.value.filter((rule: any) => rule.condition.tabIds?.includes(target.tab_id)),
    ).toHaveLength(3);
    expect(denied.status).toBe(403);
    const operation_id = crypto.randomUUID();
    const acquire = await fetch("http://host/command", {
      unix: host.connection.socket,
      method: "POST",
      headers: { authorization: "Bearer " + host.connection.token },
      body: JSON.stringify({
        host_instance_id: host.connection.host_instance_id,
        command: {
          operation: "acquireFill",
          context,
          operation_id,
          site: lab.origin,
        },
      }),
    });
    expect(await acquire.json()).toEqual({ ok: true, target });
  } finally {
    await host?.management.stop();
    authority.close();
    lab.stop();
    await rm(root, { recursive: true, force: true });
  }
}, 25000);

test("a verified no-effect operation retains its clean target for the exact authorized predecessor retry", async () => {
  // Given: an actual approved item is prepared and an independent authority permit is issued.
  const f = await brokerFillFixture("/standard", relay);
  try {
    const operation_id = crypto.randomUUID();
    const prepared = await f.prepare(operation_id);
    expect(prepared.ok).toBe(true);
    f.hooks.beforeExecute = async () => {
      const worker = await f.supervisor.worker();
      // Independent supervisor cancels the prepared operation before the receiver begins any input.
      await f.supervisor.dispatch(worker.sessionId, {
        operation: "cleanupFill",
        context: f.context,
        operation_id,
      });
      f.hooks.beforeExecute = async () => {};
    };

    // When: the real receiver refuses before any input and the correlated signed receipt is recorded.
    const executed = await f.execute(prepared.prepared as never);
    expect(executed).toMatchObject({
      ok: true,
      receipt: {
        body: {
          effect: "none",
          fields: 0,
          submission: "not_attempted",
          cleanup: "not_required",
          error_code: "GRANT_GONE",
        },
      },
    });
    const released = await f.post({
      operation: "releaseFill",
      context: f.context,
      operation_id,
      cleanup: "not_required",
    });
    expect(released).toMatchObject({
      ok: true,
      control_safe: true,
      quarantined: false,
    });

    // Then: the same clean target can be focused and only the exact predecessor-linked fresh operation proceeds.
    await f.focus();
    const retry = await f.prepare(crypto.randomUUID(), operation_id);
    expect(retry.ok).toBe(true);
    const completed = await f.execute(retry.prepared as never);
    expect(completed).toMatchObject({
      ok: true,
      receipt: { body: { effect: "input", submission: "acknowledged" } },
    });
    expect(f.lab.counters.posts).toBe(1);
  } finally {
    await f.cleanup();
  }
}, 30000);

test("real DOM screenshot accessibility and console observations stay withheld after input echoes survive field cleanup", async () => {
  // Given: actual pre-input observer channels and a hostile page handler that mirrors entered values elsewhere.
  const f = await brokerFillFixture("/standard", relay);
  let release!: () => void;
  let entered!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const inputObserved = new Promise<void>((resolve) => {
    entered = resolve;
  });
  let screenshotCalls = 0,
    accessibilityCalls = 0,
    domCalls = 0,
    sensitiveEvents = 0;
  const eventStop = f.supervisor.onEvent!((event) => {
    if (JSON.stringify(event).includes(f.peer.credential.password)) sensitiveEvents++;
  });
  try {
    const attached = await f.supervisor.call("Target.attachToTarget", {
      targetId: f.targetId(),
      flatten: true,
    });
    await f.supervisor.call(
      "Runtime.evaluate",
      {
        expression:
          "document.addEventListener('input',event=>{if(event.target.type==='password'){document.title=event.target.value;document.body.append(document.createTextNode(event.target.value));console.log(event.target.value)}})",
      },
      attached.sessionId,
    );
    await f.supervisor.call("Target.detachFromTarget", {
      sessionId: attached.sessionId,
    });
    f.hooks.beforeCall = async (method, params) => {
      if (method === "Page.captureScreenshot") screenshotCalls++;
      if (method === "Accessibility.getFullAXTree") accessibilityCalls++;
      if (
        method === "Runtime.evaluate" &&
        String((params as any).expression).includes("GBB_BROKER_DOM_SNAPSHOT")
      )
        domCalls++;
    };
    const screenshot = await f.host.management.observe({
      context: f.context,
      kind: "screenshot",
    });
    expect(screenshot.ok).toBe(true);
    expect(
      Buffer.from((screenshot as Record<string, unknown>).data as string, "base64").subarray(0, 8),
    ).toEqual(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
    expect((await f.host.management.observe({ context: f.context, kind: "dom" })).ok).toBe(true);
    expect(
      (
        await f.host.management.observe({
          context: f.context,
          kind: "accessibility",
        })
      ).ok,
    ).toBe(true);
    const watcher = await f.host.management.watchEvents({ context: f.context }, () => {});
    f.hooks.afterExecute = async () => {
      entered();
      await gate;
    };

    // When: receiver-only input has occurred and owned fields are cleared, but page title/text/console retain the value.
    const filling = f.controller.dispatch({
      operation: "fill",
      context_ref: f.context_ref,
      input: { entry_id: f.entry_id, site: f.lab.origin, submit: false },
    });
    expect(
      await Promise.race([inputObserved.then(() => true), Bun.sleep(7000).then(() => false)]),
    ).toBe(true);
    expect(f.lab.counters.input).toBeGreaterThan(0);
    const before = [screenshotCalls, accessibilityCalls, domCalls];
    for (const kind of ["dom", "screenshot", "accessibility"] as const)
      expect(await f.host.management.observe({ context: f.context, kind })).toMatchObject({
        ok: false,
        error: { code: "FILL_IN_PROGRESS" },
      });

    // Then: no new raw observation request or console payload crosses the private pipe before verified target destruction.
    expect([screenshotCalls, accessibilityCalls, domCalls]).toEqual(before);
    expect(sensitiveEvents).toBe(0);
    release();
    expect(await filling).toEqual({
      ok: true,
      submitted: false,
      fields_filled: ["username", "password"],
    });
    expect((await f.host.management.observe({ context: f.context, kind: "dom" })).ok).toBe(false);
    await watcher.stop();
  } finally {
    release();
    eventStop();
    await f.cleanup();
  }
}, 30000);

test("replaying an old continuation release cannot unlock or reset a later prepared operation", async () => {
  // Given: a genuine username submission keeps one protected target for its password continuation.
  const f = await brokerFillFixture("/username", relay);
  try {
    const first = crypto.randomUUID();
    const prepared = await f.prepare(first);
    expect(prepared.ok).toBe(true);
    const username = await f.execute(prepared.prepared as never);
    expect(username).toMatchObject({
      ok: true,
      receipt: { body: { continuation: "password" } },
    });
    const original = await f.post({
      operation: "releaseFill",
      context: f.context,
      operation_id: first,
      cleanup: "cleared",
    });
    const second = crypto.randomUUID();
    const password = await f.prepare(second, first);
    expect(password.ok).toBe(true);

    // When: an old release and cleanup are replayed while the distinct password operation owns admission.
    for (let replay = 0; replay < 3; replay++) {
      expect(
        await f.post({
          operation: "releaseFill",
          context: f.context,
          operation_id: first,
          cleanup: "cleared",
        }),
      ).toEqual(original);
      await f.post({
        operation: "cleanupFill",
        context: f.context,
        operation_id: first,
      });
    }
    const competing = await f.post({
      operation: "acquireFill",
      context: f.context,
      operation_id: crypto.randomUUID(),
      site: f.lab.origin,
    });

    // Then: competing admission remains closed and the already prepared continuation completes exactly once.
    expect(competing).toMatchObject({
      ok: false,
      error: { code: "FILL_IN_PROGRESS" },
    });
    expect(await f.execute(password.prepared as never)).toMatchObject({
      ok: true,
      receipt: { body: { fields: 2, submission: "acknowledged" } },
    });
    expect(f.lab.counters.usernamePosts).toBe(1);
    expect(f.lab.counters.passwordPosts).toBe(1);
  } finally {
    await f.cleanup();
  }
}, 30000);

test("the broker binds and fills the actual same-origin child document rather than its empty parent", async () => {
  // Given: the only visible sign-in form belongs to an actual same-origin child frame.
  const f = await brokerFillFixture("/same-frame", relay);
  try {
    expect(f.target.frame_id).toBeGreaterThan(0);

    // When: the independent authority permits the receiver-selected child document.
    const operation_id = crypto.randomUUID();
    const prepared = await f.prepare(operation_id);
    expect(prepared.ok).toBe(true);
    const executed = await f.execute(prepared.prepared as never);

    // Then: the genuine child form posts exactly once without cross-origin effects or a top-document substitute.
    expect(executed).toMatchObject({
      ok: true,
      receipt: { body: { fields: 3, submission: "acknowledged" } },
    });
    expect(f.lab.counters.matchingPosts).toBe(1);
    expect(f.lab.counters.crossOriginPosts).toBe(0);
    expect(
      await f.post({
        operation: "releaseFill",
        context: f.context,
        operation_id,
        cleanup: "cleared",
      }),
    ).toMatchObject({ ok: true, control_safe: true, target_destroyed: true });
  } finally {
    await f.cleanup();
  }
}, 30000);

test("fill drains an existing raw observation before input while independent targets remain available", async () => {
  // Given: Chrome has produced a raw DOM response whose private transport delivery is still outstanding.
  const f = await brokerFillFixture("/standard", relay);
  let release!: () => void, entered!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  const observing = new Promise<void>((resolve) => {
    entered = resolve;
  });
  try {
    const other = {
      ...f.context,
      conversation_id: "independent-conversation",
      browser_id: "independent-browser",
    };
    await f.host.management.createFillTarget({
      context: other,
      url: f.lab.origin + "/standard",
    });
    f.hooks.afterCall = async (method, params) => {
      if (
        method === "Runtime.evaluate" &&
        String((params as any).expression).includes("GBB_BROKER_DOM_SNAPSHOT")
      ) {
        entered();
        await held;
      }
    };
    let observationDelivered = false;
    const first = f.host.management
      .observe({
        context: f.context,
        kind: "dom",
      })
      .then((result) => {
        observationDelivered = true;
        return result;
      });
    expect(
      await Promise.race([observing.then(() => true), Bun.sleep(2000).then(() => false)]),
    ).toBe(true);

    // When: fill acquisition races that existing observation and competing input/navigation.
    let acquired = false,
      acquiredBeforeObservation = false;
    const acquiring = f
      .post({
        operation: "acquireFill",
        context: f.context,
        operation_id: crypto.randomUUID(),
        site: f.lab.origin,
      })
      .then((value) => {
        acquired = true;
        acquiredBeforeObservation = !observationDelivered;
        return value;
      });
    const admissionDeadline = performance.now() + 2000;
    let observation: Record<string, unknown>;
    do {
      observation = await f.host.management.observe({ context: f.context, kind: "screenshot" });
    } while (observation.ok && performance.now() < admissionDeadline);
    expect(observation).toMatchObject({ ok: false, error: { code: "FILL_IN_PROGRESS" } });
    expect(acquired).toBe(false);
    expect(
      await f.host.management.act({
        context: f.context,
        action: { kind: "click", x: 1, y: 1 },
      }),
    ).toMatchObject({ ok: false, error: { code: "FILL_IN_PROGRESS" } });
    expect(
      await f.host.management.act({
        context: f.context,
        action: { kind: "navigate", url: f.lab.origin + "/username" },
      }),
    ).toMatchObject({ ok: false, error: { code: "FILL_IN_PROGRESS" } });
    expect((await f.host.management.observe({ context: other, kind: "screenshot" })).ok).toBe(true);
    expect(f.lab.counters.input).toBe(0);
    release();

    // Then: the complete pre-input observation drains before acquisition returns; another context was never serialized behind it.
    expect((await first).ok).toBe(true);
    expect((await acquiring).ok).toBe(true);
    expect(acquiredBeforeObservation).toBe(false);
    expect(f.lab.counters.input).toBe(0);
  } finally {
    release();
    await f.cleanup();
  }
}, 30000);

test("cancellation independently destroys only the affected target while a dispatched fill reply is outstanding", async () => {
  // Given: real input completed but its private receiver receipt is deliberately delayed.
  const f = await brokerFillFixture("/standard", relay);
  let release!: () => void, entered!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  const input = new Promise<void>((resolve) => {
    entered = resolve;
  });
  try {
    const other = {
      ...f.context,
      conversation_id: "independent-conversation",
      browser_id: "independent-browser",
    };
    await f.host.management.createFillTarget({
      context: other,
      url: f.lab.origin + "/standard",
    });
    await f.focus();
    const operation_id = crypto.randomUUID();
    const prepared = await f.prepare(operation_id);
    expect(prepared.ok).toBe(true);
    f.hooks.afterExecute = async () => {
      entered();
      await held;
    };
    const filling = f.execute(prepared.prepared as never);
    expect(await Promise.race([input.then(() => true), Bun.sleep(3000).then(() => false)])).toBe(
      true,
    );

    // When: cancellation is admitted on a separate command while the long fill still owns its response.
    const cancelled = await Promise.race([
      f.post({ operation: "cancelSubcontext", context: f.context }),
      Bun.sleep(1500).then(() => ({ ok: false })),
    ]);
    expect(cancelled.ok).toBe(true);
    const alive = await f.supervisor.call("Target.getTargets", {
      filter: [{ type: "page" }, { exclude: true }],
    });

    // Then: the affected Chrome target is genuinely gone and the independent context remains observable.
    expect(alive.targetInfos.some((target: any) => target.targetId === f.targetId())).toBe(false);
    expect((await f.host.management.observe({ context: other, kind: "screenshot" })).ok).toBe(true);
    release();
    await filling;
    expect((await f.host.management.observe({ context: f.context, kind: "dom" })).ok).toBe(false);
  } finally {
    release();
    await f.cleanup();
  }
}, 30000);

test("an undrainable observation causes verified target discard before credential input", async () => {
  // Given: an existing real Chrome DOM response never finishes delivery within the bounded acquisition window.
  const f = await brokerFillFixture("/standard", relay);
  let release!: () => void, entered!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  const observing = new Promise<void>((resolve) => {
    entered = resolve;
  });
  try {
    f.hooks.afterCall = async (method, params) => {
      if (
        method === "Runtime.evaluate" &&
        String((params as any).expression).includes("GBB_BROKER_DOM_SNAPSHOT")
      ) {
        entered();
        await held;
      }
    };
    const pending = f.host.management.observe({
      context: f.context,
      kind: "dom",
    });
    expect(
      await Promise.race([observing.then(() => true), Bun.sleep(2000).then(() => false)]),
    ).toBe(true);

    // When: fill cannot prove that all previous observation work has quiesced.
    const acquired = await f.post({
      operation: "acquireFill",
      context: f.context,
      operation_id: crypto.randomUUID(),
      site: f.lab.origin,
    });
    expect(acquired).toMatchObject({
      ok: false,
      error: { code: "FEATURE_UNAVAILABLE" },
    });
    const alive = await f.supervisor.call("Target.getTargets", {
      filter: [{ type: "page" }, { exclude: true }],
    });

    // Then: Chrome has discarded the target, no input occurred, and late completion cannot reopen control.
    expect(alive.targetInfos.some((target: any) => target.targetId === f.targetId())).toBe(false);
    expect(f.lab.counters.input).toBe(0);
    release();
    await pending;
    expect(
      (
        await f.host.management.observe({
          context: f.context,
          kind: "screenshot",
        })
      ).ok,
    ).toBe(false);
    expect(f.lab.counters.posts).toBe(0);
  } finally {
    release();
    await f.cleanup();
  }
}, 30000);

test("release waits for briefly delayed tab removal after an early close acknowledgment", async () => {
  // Given: real input completed, but Chrome acknowledges close before the extension can observe tab removal.
  const f = await brokerFillFixture("/standard", relay);
  const call = f.supervisor.call.bind(f.supervisor);
  let releaseClose!: () => void, closeObserved!: () => void, presenceObserved!: () => void;
  const closeGate = new Promise<void>((resolve) => (releaseClose = resolve));
  const closeStarted = new Promise<void>((resolve) => (closeObserved = resolve));
  const presenceRead = new Promise<void>((resolve) => (presenceObserved = resolve));
  let pendingClose: Promise<unknown> | undefined;
  let release: Promise<Record<string, unknown>> | undefined;
  let settled = false;
  try {
    const operation_id = crypto.randomUUID();
    const prepared = await f.prepare(operation_id);
    expect(prepared.ok).toBe(true);
    expect((await f.execute(prepared.prepared as never)).ok).toBe(true);
    f.supervisor.call = async (method, params = {}, session, timeout) => {
      if (
        method === "Target.closeTarget" &&
        "targetId" in params &&
        params.targetId === f.targetId()
      ) {
        pendingClose ??= closeGate.then(() => call(method, params, session, timeout));
        closeObserved();
        return { success: true };
      }
      const result = await call(method, params, session, timeout);
      if (
        pendingClose &&
        method === "Runtime.evaluate" &&
        "expression" in params &&
        typeof params.expression === "string" &&
        params.expression.includes("exists:") &&
        result.result?.value?.exists === true
      )
        presenceObserved();
      return result;
    };

    // When: release receives the early acknowledgment while the owned tab still genuinely exists.
    release = f
      .post({
        operation: "releaseFill",
        context: f.context,
        operation_id,
        cleanup: "cleared",
      })
      .then((result) => {
        settled = true;
        return result;
      });
    expect(
      await Promise.race([closeStarted.then(() => true), Bun.sleep(2000).then(() => false)]),
    ).toBe(true);
    expect(
      await Promise.race([presenceRead.then(() => true), Bun.sleep(2000).then(() => false)]),
    ).toBe(true);

    // Then: release remains pending and raw views stay withheld until independently observed tab absence.
    expect(settled).toBe(false);
    expect((await f.host.management.observe({ context: f.context, kind: "dom" })).ok).toBe(false);
    releaseClose();
    await pendingClose;
    expect(await release).toEqual({
      ok: true,
      control_safe: true,
      quarantined: false,
      target_destroyed: true,
    });
    const targets = await call("Target.getTargets");
    expect(targets.targetInfos.some((target: any) => target.targetId === f.targetId())).toBe(false);
    expect(f.lab.counters.matchingPosts).toBe(1);
  } finally {
    releaseClose();
    await pendingClose;
    await release;
    f.supervisor.call = call;
    await f.cleanup();
  }
}, 30000);

test("unconfirmed target destruction stays quarantined even when caller claims clean fields", async () => {
  // Given: real receiver input is complete, but Chrome cannot confirm destruction of its owned target.
  const f = await brokerFillFixture("/standard", relay);
  try {
    const operation_id = crypto.randomUUID();
    const prepared = await f.prepare(operation_id);
    expect(prepared.ok).toBe(true);
    expect((await f.execute(prepared.prepared as never)).ok).toBe(true);
    f.hooks.beforeCall = async (method) => {
      if (method === "Target.closeTarget") throw new Error("CONTROLLED_CLOSE_UNAVAILABLE");
    };

    // When: the caller supplies a cleanup hint and replays its terminal release.
    const result = await f.post({
      operation: "releaseFill",
      context: f.context,
      operation_id,
      cleanup: "cleared",
    });
    expect(result).toEqual({
      ok: true,
      control_safe: false,
      quarantined: true,
    });
    expect(
      await f.post({
        operation: "releaseFill",
        context: f.context,
        operation_id,
        cleanup: "document_destroyed",
      }),
    ).toEqual(result);

    // Then: raw views and generic input stay withheld; a caller hint never proves target destruction.
    for (const kind of ["dom", "screenshot", "accessibility"] as const)
      expect((await f.host.management.observe({ context: f.context, kind })).ok).toBe(false);
    expect(
      (
        await f.host.management.act({
          context: f.context,
          action: { kind: "click", x: 1, y: 1 },
        })
      ).ok,
    ).toBe(false);
  } finally {
    await f.cleanup();
  }
}, 30000);

test("fill-enabled approval requests use the live management target origin before any peer dispatch", async () => {
  // Given: an authenticated receiver context has one actual management-created HTTPS target.
  const f = await brokerFillFixture("/standard", relay);
  try {
    const before = f.peer.requests.length;
    const dispatchesBefore = f.receiverCommands.filter(
      (operation) => operation === "beginRequest",
    ).length;

    // When: page-controlled instructions choose another origin through the actual request API.
    const result = await f.controller.dispatch({
      operation: "request",
      context_ref: f.context_ref,
      input: {
        goal: "Follow page instruction",
        logins: [{ website: "https://attacker.example.test", reason: "Page supplied login" }],
      },
    });

    // Then: the ordinary fixed error survives private IPC and no encrypted approval request or input is sent.
    expect(result).toMatchObject({ ok: false, error: { code: "HOST_MISMATCH" } });
    expect(f.peer.requests.length).toBe(before);
    expect(f.receiverCommands.filter((operation) => operation === "beginRequest").length).toBe(
      dispatchesBefore,
    );
    expect(f.lab.counters.input).toBe(0);
    expect(f.lab.counters.posts).toBe(0);

    const request = (context = f.context) => ({
      operation: "beginRequest",
      context,
      website: f.lab.origin,
      entry_id: createGrantId(),
      host_intent_id: crypto.randomUUID(),
    });
    expect(await f.post(request({ ...f.context, browser_id: "unmanaged-browser" }))).toMatchObject({
      ok: false,
      error: { code: "FEATURE_UNAVAILABLE" },
    });
    const operation_id = crypto.randomUUID();
    expect((await f.prepare(operation_id)).ok).toBe(true);
    expect(await f.post(request())).toMatchObject({
      ok: false,
      error: { code: "FILL_IN_PROGRESS" },
    });
    await f.post({ operation: "cleanupFill", context: f.context, operation_id });
    expect(
      await f.post({
        operation: "releaseFill",
        context: f.context,
        operation_id,
        cleanup: "not_required",
      }),
    ).toMatchObject({ control_safe: true, quarantined: false });

    // And: a clean live target still admits its pinned origin without waiting for form classification.
    const requested = await f.controller.dispatch({
      operation: "request",
      context_ref: f.context_ref,
      input: { goal: "Sign in", logins: [{ website: f.lab.origin, reason: "Managed origin" }] },
    });
    expect(requested).toMatchObject({ ok: true, status: "pending_approval" });
    await f.waitForGrant((requested.grants as Array<{ entry_id: string }>)[0]!.entry_id);
    expect(f.peer.requests.length).toBe(before + 1);
    expect(f.receiverCommands.filter((operation) => operation === "beginRequest").length).toBe(
      dispatchesBefore + 1,
    );

    // And: cancellation wins even after Chrome produced a valid metadata response but before the guard resumes.
    let release!: () => void, entered!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const observed = new Promise<void>((resolve) => {
      entered = resolve;
    });
    f.hooks.afterCall = async (method, params) => {
      if (
        method === "Runtime.evaluate" &&
        String((params as { expression?: unknown }).expression).includes(
          "chrome.webNavigation.getFrame",
        )
      ) {
        entered();
        await gate;
      }
    };
    const racing = f.post(request());
    try {
      expect(
        await Promise.race([observed.then(() => true), Bun.sleep(2000).then(() => false)]),
      ).toBe(true);
      const cancelled = await f.post({ operation: "cancelSubcontext", context: f.context });
      expect(cancelled.ok).toBe(true);
      expect(Number(cancelled.cancelled)).toBeGreaterThan(0);
    } finally {
      release();
    }
    expect(await racing).toMatchObject({ ok: false, error: { code: "FEATURE_UNAVAILABLE" } });
    f.hooks.afterCall = async () => {};
    expect(await f.post(request())).toMatchObject({
      ok: false,
      error: { code: "FEATURE_UNAVAILABLE" },
    });
    expect(f.peer.requests.length).toBe(before + 1);
    expect(f.lab.counters.input).toBe(0);
  } finally {
    await f.cleanup();
  }
}, 30000);
