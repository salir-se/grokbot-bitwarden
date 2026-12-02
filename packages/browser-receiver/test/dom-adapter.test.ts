import { expect, spyOn, test } from "bun:test";

import { fillIntentDigest, type PreparedFillBody, SecretBytes } from "@salir/gbb-common/browser";

import { ChromeReceiverDomAdapter } from "../src/dom-adapter.ts";

export function domBinding(): PreparedFillBody {
  return {
    version: 1,
    purpose: "fill_intent",
    operation_id: crypto.randomUUID(),
    previous_operation_id: null,
    context: {
      user_id: "owner",
      connection_id: "bwc_01ARZ3NDEKTSV4RRFFQ69G5FAV",
      conversation_id: "chat",
      agent_id: "agent",
      browser_id: "browser",
      receiver_epoch: crypto.randomUUID(),
    },
    entry_id: "bwg_01ARZ3NDEKTSV4RRFFQ69G5FAV",
    protocol_request_id: crypto.randomUUID(),
    expires_at_ms: Date.now() + 4000,
    target: {
      tab_id: 1,
      frame_id: 0,
      document_id: "document-a",
      origin: "https://login.example.test",
    },
    submit: false,
    stage: "login",
    fields: 3,
  };
}
function fakeDnr() {
  let rules: any[] = [];
  return {
    getSessionRules: async () => structuredClone(rules),
    getDynamicRules: async (): Promise<any[]> => [],
    getEnabledRulesets: async (): Promise<string[]> => [],
    updateSessionRules: async (value: { addRules: any[] }) => {
      rules.push(...structuredClone(value.addRules));
    },
  };
}

test("preparation checks actual active tab, window and exact document before sending metadata", async () => {
  // Given: Chrome reports an active document in a focused window.
  const binding = domBinding();
  const messages: unknown[] = [];
  let active = true;
  let documentId = binding.target.document_id;
  const api = {
    declarativeNetRequest: fakeDnr(),
    runtime: { id: "receiver", onMessage: { addListener() {} } },
    tabs: {
      get: async () => ({ active, windowId: 2 }),
      sendMessage: async (...args: unknown[]) => {
        messages.push(args);
        return { ok: true, stage: "login", fields: 3 };
      },
    },
    windows: { get: async () => ({ focused: true }) },
    webNavigation: {
      getFrame: async () => ({
        documentId,
        url: binding.target.origin + "/login",
      }),
    },
  };
  const adapter = new ChromeReceiverDomAdapter(api);
  await adapter.fence(binding.target.tab_id, binding.target.origin);

  // When: preparation inspects the exact target without requesting credentials.
  expect(await adapter.prepare(binding, new AbortController().signal)).toEqual({
    stage: "login",
    fields: 3,
  });
  expect(JSON.stringify(messages)).not.toContain("credential");

  // Then: background tabs and replacement documents are rejected before any further message.
  active = false;
  await expect(
    adapter.prepare(
      { ...binding, operation_id: crypto.randomUUID() },
      new AbortController().signal,
    ),
  ).rejects.toThrow("PAGE_NOT_ACTIVE");
  active = true;
  documentId = "replacement";
  await expect(
    adapter.prepare(
      { ...binding, operation_id: crypto.randomUUID() },
      new AbortController().signal,
    ),
  ).rejects.toThrow("PAGE_NOT_ACTIVE");
  expect(messages).toHaveLength(1);
});

test("live authorization is sender-bound, ordered, expiring and never serialized as a callback", async () => {
  // Given: one prepared operation owns a local permission callback.
  const binding = domBinding();
  let listener: any;
  let live = true;
  const replies: unknown[] = [];
  let transport: (message: any) => Promise<unknown> = async () => ({
    ok: true,
    stage: "login",
    fields: 3,
  });
  const sender = {
    id: "receiver",
    tab: { id: 1 },
    frameId: 0,
    documentId: "document-a",
  };
  const api = {
    declarativeNetRequest: fakeDnr(),
    runtime: {
      id: "receiver",
      onMessage: {
        addListener(fn: any) {
          listener = fn;
        },
      },
    },
    tabs: {
      get: async () => ({ active: true, windowId: 2 }),
      sendMessage: async (_id: number, message: any) => transport(message),
    },
    windows: { get: async () => ({ focused: true }) },
    webNavigation: {
      getFrame: async () => ({
        documentId: "document-a",
        url: binding.target.origin,
      }),
    },
  };
  const adapter = new ChromeReceiverDomAdapter(api);
  await adapter.fence(binding.target.tab_id, binding.target.origin);
  await adapter.prepare(binding, new AbortController().signal);
  const query = (message: any, source = sender) =>
    new Promise((resolve) => listener(message, source, resolve));
  transport = async (message) => {
    if (message.kind !== "execute") return { ok: true, cleanup: "cleared" };
    expect(typeof message.authorize).toBe("undefined");
    const challenge = {
      channel: "gbb-dom-authorize-v1",
      operation_id: binding.operation_id,
      token: message.token,
      effect: 1,
    };
    replies.push(await query(challenge, { ...sender, documentId: "other" }));
    replies.push(await query(challenge));
    replies.push(await query(challenge));
    live = false;
    replies.push(await query({ ...challenge, effect: 2 }));
    throw new Error("Private diagnostics must not propagate");
  };
  const secret = SecretBytes.fromUtf8(
    JSON.stringify({ username: "synthetic", password: "synthetic" }),
  );
  try {
    // When: another document, a replay and a revoked permission request input.
    expect(
      await adapter.execute(binding, secret, () => live, new AbortController().signal),
    ).toMatchObject({ error_code: "FILL_FAILED", cleanup: "cleared" });

    // Then: only the first matching live challenge can authorize an effect.
    expect(replies.map((reply: any) => reply.allowed)).toEqual([false, true, false, false]);
  } finally {
    secret.zeroize();
  }
});

function fixture() {
  const binding = domBinding();
  let listener: any;
  const callbacks: Record<string, (details: any) => void> = {};
  const state = {
    active: true,
    focused: true,
    documentId: binding.target.document_id,
    origin: binding.target.origin,
    frame: true,
    calls: 0,
  };
  const api = {
    declarativeNetRequest: fakeDnr(),
    webRequest: {
      onBeforeRequest: {
        addListener(fn: any) {
          callbacks.before = fn;
        },
      },
      onCompleted: {
        addListener(fn: any) {
          callbacks.completed = fn;
        },
      },
      onErrorOccurred: {
        addListener(fn: any) {
          callbacks.error = fn;
        },
      },
      onBeforeRedirect: {
        addListener(fn: any) {
          callbacks.redirect = fn;
        },
      },
    },
    runtime: {
      id: "receiver",
      onMessage: {
        addListener(fn: any) {
          listener = fn;
        },
      },
    },
    tabs: {
      get: async () => ({ active: state.active, windowId: 1 }),
      sendMessage: async (
        _id: number,
        message: any,
        _target?: { frameId: number; documentId: string },
      ): Promise<any> => {
        state.calls++;
        return message.kind === "prepare"
          ? {
              ok: true,
              stage: "login",
              fields: 3,
              destination: binding.target.origin + "/login",
            }
          : { ok: true, cleanup: "cleared" };
      },
    },
    windows: { get: async () => ({ focused: state.focused }) },
    webNavigation: {
      getAllFrames: async (): Promise<any[]> => [
        {
          frameId: 0,
          parentFrameId: -1,
          documentId: state.documentId,
          url: state.origin,
        },
      ],
      getFrame: async (): Promise<any> =>
        state.frame ? { documentId: state.documentId, url: state.origin } : null,
    },
  };
  const adapter = new ChromeReceiverDomAdapter(api);
  const source = {
    id: "receiver",
    tab: { id: 1 },
    frameId: 0,
    documentId: "document-a",
  };
  const query = (message: unknown, sender = source) =>
    new Promise<any>((resolve) => listener(message, sender, resolve));
  return {
    adapter,
    api,
    binding,
    state,
    query,
    source,
    emit: (name: string, value: any) => callbacks[name]!(value),
  };
}

test("credential input is unavailable when Chrome cannot install and verify the tab request fence", async () => {
  // Given: a browser has no usable declarative request enforcement API.
  const f = fixture();
  (f.api as any).declarativeNetRequest = undefined;

  // When: preparation attempts to establish the required exact-origin network boundary.
  await expect(f.adapter.prepare(f.binding, new AbortController().signal)).rejects.toThrow(
    "FEATURE_UNAVAILABLE",
  );

  // Then: no renderer operation can begin before enforcement is proven.
  expect(f.state.calls).toBe(0);
});

test("preparation fails closed for insecure, expired, inactive and unavailable browser targets", async () => {
  // Given: an exact pinned receiver target and unavailable or changed browser state.
  for (const change of [
    "http",
    "deadline",
    "abort",
    "window",
    "origin",
    "null-frame",
    "transport",
  ] as const) {
    const f = fixture();
    const signal = new AbortController();
    let expected = "FILL_FAILED";
    if (change === "http") {
      f.binding.target.origin = "http://login.example.test";
    }
    if (change === "deadline") {
      f.binding.expires_at_ms = Date.now() - 1;
      expected = "GRANT_EXPIRED";
    }
    if (change === "abort") {
      signal.abort();
      expected = "GRANT_EXPIRED";
    }
    if (change === "window") {
      f.state.focused = false;
      expected = "PAGE_NOT_ACTIVE";
    }
    if (change === "origin") {
      f.state.origin = "https://other.example.test";
      expected = "HOST_MISMATCH";
    }
    if (change === "null-frame") {
      f.state.frame = false;
      expected = "PAGE_NOT_ACTIVE";
    }
    if (change === "transport")
      f.api.tabs.get = async () => {
        throw new Error("Private browser diagnostics");
      };

    // When: preparation attempts to inspect the document.
    await expect(f.adapter.prepare(f.binding, signal.signal)).rejects.toThrow(expected);

    // Then: no content-script message or credential effect occurs.
    expect(f.state.calls).toBe(0);
  }
});

test("lost execution responses consume the operation and distinguish verified destruction from uncertain cleanup", async () => {
  // Given: a prepared operation can lose its response after input or submission may have occurred.
  for (const mode of ["destroyed", "unconfirmed", "malformed", "no-input"] as const) {
    const f = fixture();
    f.binding.submit = true;
    await f.adapter.fence(f.binding.target.tab_id, f.binding.target.origin);
    await f.adapter.prepare(f.binding, new AbortController().signal);
    f.api.tabs.sendMessage = async (_id, message) => {
      if (message.kind === "cleanup")
        return mode === "no-input"
          ? { ok: true, cleanup: "not_required" }
          : { ok: true, cleanup: "invented" };
      if (mode === "destroyed") f.state.documentId = "replacement";
      if (mode === "malformed")
        return {
          ok: true,
          receipt: {
            operation_id: f.binding.operation_id,
            intent_sha256: fillIntentDigest(f.binding),
            injected: "arbitrary",
          },
        };
      throw new Error("Private transport failure");
    };
    const credential = SecretBytes.fromUtf8(
      JSON.stringify({ username: "fixture", password: "fixture" }),
    );
    try {
      // When: the response is absent or not a strict receipt.
      const result = await f.adapter.execute(
        f.binding,
        credential,
        () => true,
        new AbortController().signal,
      );

      // Then: uncertainty is terminal and never authorizes another dispatch.
      expect(result).toMatchObject({
        error_code: "SUBMISSION_UNKNOWN",
        submission: "unknown",
        continuation: "none",
        cleanup: mode === "destroyed" ? "document_destroyed" : "unconfirmed",
      });
      await expect(
        f.adapter.execute(f.binding, credential, () => true, new AbortController().signal),
      ).rejects.toThrow("FILL_FAILED");
    } finally {
      credential.zeroize();
    }
  }
});

test("browser authorization cannot overtake an in-flight challenge or outlive an abort", async () => {
  // Given: a browser lookup is delayed after the first renderer challenge has been reserved.
  const f = fixture();
  const abort = new AbortController();
  await f.adapter.fence(f.binding.target.tab_id, f.binding.target.origin);
  await f.adapter.prepare(f.binding, abort.signal);
  const frame = f.api.webNavigation.getFrame;
  let release!: () => void;
  const delayed = new Promise<void>((resolve) => {
    release = resolve;
  });
  let started!: () => void;
  const inFlight = new Promise<void>((resolve) => {
    started = resolve;
  });
  let replies: any[] = [];
  f.api.tabs.sendMessage = async (_id, message) => {
    if (message.kind !== "execute") return { ok: true, cleanup: "cleared" };
    f.api.webNavigation.getFrame = async () => {
      started();
      await delayed;
      return frame();
    };
    const challenge = {
      channel: "gbb-dom-authorize-v1",
      operation_id: f.binding.operation_id,
      token: message.token,
      effect: 1,
    };
    const pending = f.query(challenge);
    await inFlight;
    const overtaking = await f.query({ ...challenge, effect: 2 });
    abort.abort();
    release();
    replies = [overtaking, await pending];
    throw new Error("Lost response");
  };
  const credential = SecretBytes.fromUtf8("{}");
  try {
    // When: another effect overtakes the pending check and the operation is then cancelled.
    const receipt = await f.adapter.execute(f.binding, credential, () => true, abort.signal);
    await Bun.sleep(0);

    // Then: neither challenge produces an effective permission, and cleanup remains conservative.
    expect(replies.map((value) => value.allowed)).toEqual([false, false]);
    expect(receipt.error_code).toBe("FILL_FAILED");
  } finally {
    release();
    credential.zeroize();
  }
});

test("submission evidence requires one exact initiated POST and never reads request bodies or headers", async () => {
  // Given: the renderer has a pinned destination and a live, one-use submission authorization.
  for (const mode of ["completed", "error", "ambiguous", "wrong-document"] as const) {
    const f = fixture();
    f.binding.submit = true;
    await f.adapter.fence(1, f.binding.target.origin);
    await f.adapter.prepare(f.binding, new AbortController().signal);
    f.api.tabs.sendMessage = async (_id, message) => {
      if (message.kind !== "execute") return { ok: true, cleanup: "cleared" };
      for (let effect = 1; effect <= 3; effect++)
        expect(
          (
            await f.query({
              channel: "gbb-dom-authorize-v1",
              operation_id: f.binding.operation_id,
              token: message.token,
              effect,
            })
          ).allowed,
        ).toBe(true);
      const event = {
        requestId: "post-1",
        tabId: 1,
        frameId: 0,
        documentId: "document-a",
        initiator: f.binding.target.origin,
        url: f.binding.target.origin + "/login",
        method: "POST",
        type: "xmlhttprequest",
      };
      let settled = false;
      const evidence = f
        .query({
          channel: "gbb-dom-submission-v1",
          operation_id: f.binding.operation_id,
          token: message.token,
        })
        .then((value) => {
          settled = true;
          return value;
        });

      // When: wrong-document and unrelated network events arrive before the operation's real request.
      f.emit("before", { ...event, documentId: "foreign-document" });
      f.emit("completed", event);
      await Bun.sleep(0);
      expect(settled).toBe(false);
      f.emit("before", event);
      if (mode === "ambiguous") f.emit("before", { ...event, requestId: "post-2" });
      f.emit(mode === "error" || mode === "wrong-document" ? "error" : "completed", event);
      const observed = await evidence;
      const acknowledged = mode === "completed";

      // Then: only one matching completed POST can become a successful submission receipt.
      expect(observed.acknowledged).toBe(acknowledged);
      return {
        ok: true,
        receipt: {
          version: 1,
          purpose: "fill_receipt",
          operation_id: f.binding.operation_id,
          intent_sha256: fillIntentDigest(f.binding),
          effect: "input",
          fields: 3,
          submission: acknowledged ? "acknowledged" : "unknown",
          cleanup: "cleared",
          continuation: "none",
          error_code: acknowledged ? null : "SUBMISSION_UNKNOWN",
        },
      };
    };
    const credential = SecretBytes.fromUtf8("{}");
    try {
      expect(
        (await f.adapter.execute(f.binding, credential, () => true, new AbortController().signal))
          .submission,
      ).toBe(mode === "completed" ? "acknowledged" : "unknown");
    } finally {
      credential.zeroize();
    }
  }
});

test("a modified or missing request policy cannot authorize an effect after preparation", async () => {
  // Given: a verified browser policy is changed before credential execution.
  const f = fixture();
  await f.adapter.fence(1, f.binding.target.origin);
  await f.adapter.prepare(f.binding, new AbortController().signal);
  f.api.declarativeNetRequest.getSessionRules = async () => [];
  const credential = SecretBytes.fromUtf8("{}");
  try {
    // When: execution rechecks enforcement rather than relying on an earlier installation response.
    await expect(
      f.adapter.execute(f.binding, credential, () => true, new AbortController().signal),
    ).rejects.toThrow("FEATURE_UNAVAILABLE");

    // Then: only the earlier preparation message was delivered to the renderer.
    expect(f.state.calls).toBe(1);
  } finally {
    credential.zeroize();
  }
});

test("worker restart recovers only the exact existing tab policy and never installs a late replacement", async () => {
  // Given: Chrome retains a verified three-rule session policy while the extension worker restarts.
  const f = fixture();
  await f.adapter.fence(1, f.binding.target.origin);
  const rules = await f.api.declarativeNetRequest.getSessionRules();
  expect(rules).toHaveLength(3);
  const replacement = new ChromeReceiverDomAdapter(f.api);

  // When: the new worker prepares the same document without creating another policy.
  expect(await replacement.prepare(f.binding, new AbortController().signal)).toEqual({
    stage: "login",
    fields: 3,
  });
  expect(await f.api.declarativeNetRequest.getSessionRules()).toEqual(rules);

  // Then: an origin change or invalid non-tab target cannot reuse or replace that policy.
  await expect(replacement.fence(1, "https://other.example.test")).rejects.toThrow(
    "FEATURE_UNAVAILABLE",
  );
  await expect(replacement.fence(-1, f.binding.target.origin)).rejects.toThrow(
    "FEATURE_UNAVAILABLE",
  );
  expect(await f.api.declarativeNetRequest.getSessionRules()).toEqual(rules);
});

test("an acknowledged install without exact readback is unavailable before renderer inspection", async () => {
  // Given: Chrome fails to retain an attempted request policy.
  const f = fixture();
  f.api.declarativeNetRequest.updateSessionRules = async () => {};

  // When: the receiver requires actual installed rules rather than an API success response.
  await expect(f.adapter.fence(1, f.binding.target.origin)).rejects.toThrow("FEATURE_UNAVAILABLE");

  // Then: the renderer never receives even a preparation operation.
  expect(f.state.calls).toBe(0);
});

test("an additional overriding tab rule invalidates the exact request policy", async () => {
  // Given: the expected rules remain, but another session rule can override their denial.
  const f = fixture();
  await f.adapter.fence(1, f.binding.target.origin);
  await f.adapter.prepare(f.binding, new AbortController().signal);
  await f.api.declarativeNetRequest.updateSessionRules({
    addRules: [
      {
        id: 7,
        priority: 5000,
        action: { type: "allow" },
        condition: { tabIds: [1] },
      },
    ],
  });
  const credential = SecretBytes.fromUtf8("{}");
  try {
    // When: execution checks the actual full set of rules affecting this tab.
    await expect(
      f.adapter.execute(f.binding, credential, () => true, new AbortController().signal),
    ).rejects.toThrow("FEATURE_UNAVAILABLE");

    // Then: presence of the expected rules cannot hide a weaker effective policy.
    expect(f.state.calls).toBe(1);
  } finally {
    credential.zeroize();
  }
});

type Frame = {
  frameId: number;
  parentFrameId: number;
  documentId: string;
  url: string;
};
async function selectionFixture(frames: Frame[], candidates: number[]) {
  const f = fixture();
  const messages: number[] = [];
  f.api.webNavigation.getAllFrames = async () => frames;
  f.api.webNavigation.getFrame = async (input?: { frameId: number }) => {
    const frame = frames.find((value) => value.frameId === (input?.frameId ?? 0));
    return frame ? { documentId: frame.documentId, url: frame.url } : null;
  };
  f.api.tabs.sendMessage = async (
    _id,
    message,
    target?: { frameId: number; documentId: string },
  ) => {
    const frame = frames.find((value) => value.frameId === target?.frameId)!;
    expect(message.channel).toBe("gbb-dom-select-v1");
    expect(message.kind).toBe("classify");
    messages.push(frame.frameId);
    return {
      ok: true,
      status: candidates.includes(frame.frameId) ? "candidate" : "none",
      target: {
        tab_id: 1,
        frame_id: frame.frameId,
        document_id: frame.documentId,
        origin: f.binding.target.origin,
      },
    };
  };
  await f.adapter.fence(1, f.binding.target.origin);
  return { ...f, frames, messages };
}
const topFrame = (): Frame => ({
  frameId: 0,
  parentFrameId: -1,
  documentId: "document-a",
  url: "https://login.example.test",
});

test("pre-input target selection returns the real unique child document without sending focus or input", async () => {
  // Given: Chrome reports one same-origin child with a safe form and a top document without one.
  const f = await selectionFixture(
    [
      topFrame(),
      {
        frameId: 7,
        parentFrameId: 0,
        documentId: "child-a",
        url: "https://login.example.test/login",
      },
    ],
    [7],
  );

  // When: management asks only for a classified target.
  const target = await f.adapter.selectTarget(1, f.binding.target.origin);

  // Then: the child identity is retained and both documents were inspected read-only.
  expect(target).toEqual({
    tab_id: 1,
    frame_id: 7,
    document_id: "child-a",
    origin: f.binding.target.origin,
  });
  expect(f.messages.sort()).toEqual([0, 7]);
});

test("a same-origin leaf behind a foreign ancestor is never an eligible candidate", async () => {
  // Given: a same-origin leaf is nested beneath another origin and the top has a valid form.
  const f = await selectionFixture(
    [
      topFrame(),
      {
        frameId: 2,
        parentFrameId: 0,
        documentId: "foreign",
        url: "https://other.example.test",
      },
      {
        frameId: 3,
        parentFrameId: 2,
        documentId: "leaf",
        url: "https://login.example.test",
      },
    ],
    [0, 3],
  );

  // When: management selects a safe document from the actual ancestry graph.
  expect((await f.adapter.selectTarget(1, f.binding.target.origin)).frame_id).toBe(0);

  // Then: no message is sent into the foreign subtree, even though its leaf claims our origin.
  expect(f.messages).toEqual([0]);
});

test("multiple candidates, forged identities and replaced documents fail before any input", async () => {
  // Given: the renderer or frame graph cannot establish one exact stable target.
  for (const mode of ["ambiguous", "forged", "replaced"] as const) {
    const f = await selectionFixture(
      [
        topFrame(),
        {
          frameId: 2,
          parentFrameId: 0,
          documentId: "child",
          url: "https://login.example.test",
        },
      ],
      mode === "ambiguous" ? [0, 2] : [2],
    );
    const send = f.api.tabs.sendMessage;
    f.api.tabs.sendMessage = async (
      id,
      message,
      target?: { frameId: number; documentId: string },
    ) => {
      const response = await send(id, message, target);
      if (target?.frameId === 2 && mode === "forged") response.target.document_id = "other";
      if (target?.frameId === 2 && mode === "replaced") f.frames[1]!.documentId = "replacement";
      return response;
    };

    // When: selection compares classification with Chrome's pinned document identity.
    await expect(f.adapter.selectTarget(1, f.binding.target.origin)).rejects.toThrow(
      mode === "replaced" ? "PAGE_NOT_ACTIVE" : "UNSUPPORTED_PAGE",
    );

    // Then: every delivered command was merely classification, with no credential argument.
    expect(f.messages.length).toBe(2);
  }
});

test("a completed no-candidate classification remains a no-form refusal when the final selection probe reaches its original deadline", async () => {
  // Given: the exact current document has already completed a read-only classification with no candidate.
  const frames = [topFrame()];
  const f = await selectionFixture(frames, []);
  const started = Date.now();
  let now = started,
    reads = 0;
  const timers: Array<ReturnType<typeof setTimeout>> = [];
  const clock = spyOn(Date, "now").mockImplementation(() => now);
  f.api.webNavigation.getAllFrames = async () => {
    if (++reads === 1) return frames;
    now = started + 1490;
    return new Promise((resolve) => {
      timers.push(
        setTimeout(() => {
          now = started + 1500;
        }, 5),
      );
      timers.push(setTimeout(() => resolve(frames), 30));
    });
  };
  try {
    // When: the final browser probe is deferred past the existing 1.5-second selection deadline.
    await expect(f.adapter.selectTarget(1, f.binding.target.origin)).rejects.toThrow(
      "NO_LOGIN_FORM",
    );

    // Then: no input or submission command was sent and the completed classification is retained as a refusal.
    expect(f.messages).toEqual([0]);
    expect(f.state.calls).toBe(0);
  } finally {
    clock.mockRestore();
    timers.forEach(clearTimeout);
  }
});

test("selection control failures are not mislabeled as a completed no-form classification", async () => {
  // Given: either no classification completed or a later browser probe fails before the selection deadline.
  for (const mode of ["no-classification", "control-failure", "changed-document"] as const) {
    const frames = [topFrame()];
    const f = await selectionFixture(frames, []);
    const started = Date.now();
    let now = started,
      reads = 0;
    const timers: Array<ReturnType<typeof setTimeout>> = [];
    const clock = spyOn(Date, "now").mockImplementation(() => now);
    const classify = f.api.tabs.sendMessage.bind(f.api.tabs);
    f.api.tabs.sendMessage = async (...args) => {
      if (mode === "changed-document" && reads > 1) {
        now = started + 1490;
        return new Promise((resolve) => {
          timers.push(
            setTimeout(() => {
              now = started + 1500;
            }, 5),
          );
          timers.push(setTimeout(() => resolve({ ok: false }), 30));
        });
      }
      return classify(...args);
    };
    f.api.webNavigation.getAllFrames = async () => {
      if (++reads === 1 && mode !== "no-classification") return frames;
      if (mode === "changed-document") {
        frames[0]!.documentId = "replacement-document";
        return frames;
      }
      if (mode === "control-failure") throw new Error("PRIVATE_BROWSER_FAILURE");
      now = started + 1490;
      return new Promise((resolve) => {
        timers.push(
          setTimeout(() => {
            now = started + 1500;
          }, 5),
        );
        timers.push(setTimeout(() => resolve(frames), 30));
      });
    };
    try {
      // When: unavailable control ends selection without sufficient completed evidence.
      await expect(f.adapter.selectTarget(1, f.binding.target.origin)).rejects.toThrow(
        "FILL_FAILED",
      );

      // Then: the fixed control failure is preserved and no input or submission command occurs.
      expect(f.messages.length).toBe(mode === "no-classification" ? 0 : 1);
      expect(f.state.calls).toBe(0);
    } finally {
      clock.mockRestore();
      timers.forEach(clearTimeout);
    }
  }
});
