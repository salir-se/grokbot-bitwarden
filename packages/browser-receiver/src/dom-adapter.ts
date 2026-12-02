import {
  type FillBinding,
  fillIntentDigest,
  type FillReceiptBody,
  type FillTarget,
  normalizeHttpsOrigin,
  parseFillReceipt,
  parseFillTarget,
  type PreparedFillBody,
  type SecretBytes,
} from "@salir/gbb-common/browser";

import type { ReceiverDomPort } from "./dom-contract.ts";

interface Sender {
  id?: string;
  tab?: { id?: number };
  frameId?: number;
  documentId?: string;
}
interface ChromeDomApi {
  runtime: {
    id: string;
    onMessage: {
      addListener(
        listener: (
          message: any,
          sender: Sender,
          reply: (value: unknown) => void,
        ) => boolean | undefined,
      ): void;
    };
  };
  tabs: {
    onRemoved?: { addListener(listener: (tabId: number) => void): void };
    get(id: number): Promise<{ active?: boolean; windowId: number }>;
    sendMessage(
      id: number,
      message: unknown,
      options: { frameId: number; documentId: string },
    ): Promise<any>;
  };
  windows: { get(id: number): Promise<{ focused?: boolean }> };
  webNavigation: {
    getAllFrames?(details: { tabId: number }): Promise<Array<{
      frameId: number;
      parentFrameId: number;
      documentId?: string;
      url: string;
    }> | null>;
    getFrame(details: {
      tabId: number;
      frameId: number;
    }): Promise<{ documentId?: string; url: string } | null>;
  };
  declarativeNetRequest?: {
    getSessionRules(): Promise<any[]>;
    getDynamicRules(): Promise<any[]>;
    getEnabledRulesets(): Promise<string[]>;
    updateSessionRules(value: { addRules: any[]; removeRuleIds?: number[] }): Promise<void>;
  };
  webRequest?: {
    onBeforeRequest: NetworkEvent;
    onCompleted: NetworkEvent;
    onErrorOccurred: NetworkEvent;
    onBeforeRedirect: NetworkEvent;
  };
}
interface NetworkEvent {
  addListener(listener: (details: any) => void, filter: { urls: string[] }): void;
}
interface Submission {
  destination: string;
  armed: boolean;
  requestId?: string;
  ambiguous: boolean;
  promise: Promise<boolean>;
  finish(value: boolean): void;
  timer?: ReturnType<typeof setTimeout>;
}
interface Operation {
  binding: FillBinding;
  token: string;
  stage: "username" | "password" | "login";
  fields: 1 | 2 | 3;
  started: boolean;
  nextEffect: number;
  authorizing: boolean;
  authorize?: (() => boolean) | undefined;
  signal: AbortSignal;
  done: boolean;
  destination?: string;
  submission?: Submission;
}
class DomOperationDeadline extends Error {
  constructor() {
    super("FILL_FAILED");
  }
}
function fail(code = "FILL_FAILED"): never {
  throw new Error(code);
}
function checkedTarget(value: unknown): FillTarget {
  try {
    return parseFillTarget(value);
  } catch {
    return fail("FEATURE_UNAVAILABLE");
  }
}
function intentDigest(value: unknown): string {
  try {
    return fillIntentDigest(value);
  } catch {
    return fail();
  }
}
const RESOURCE_TYPES = [
  "main_frame",
  "sub_frame",
  "stylesheet",
  "script",
  "image",
  "font",
  "object",
  "xmlhttprequest",
  "ping",
  "csp_report",
  "media",
  "websocket",
  "webtransport",
  "webbundle",
  "other",
];
const RULE_BASE = 1000000;
function rulesFor(tabId: number, origin: string, id: number) {
  const condition = { tabIds: [tabId], resourceTypes: RESOURCE_TYPES };
  return [
    { id, priority: 1, action: { type: "block" }, condition },
    {
      id: id + 1,
      priority: 2,
      action: { type: "allow" },
      condition: {
        ...condition,
        regexFilter: "^" + origin.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "/",
        isUrlFilterCaseSensitive: true,
      },
    },
    {
      id: id + 2,
      priority: 3,
      action: {
        type: "modifyHeaders",
        responseHeaders: [
          {
            header: "content-security-policy",
            operation: "append",
            value: `worker-src 'none'; connect-src ${origin}; form-action ${origin}; sandbox allow-scripts allow-same-origin allow-forms`,
          },
        ],
      },
      condition: {
        tabIds: [tabId],
        resourceTypes: ["main_frame", "sub_frame"],
        regexFilter: "^" + origin.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "/",
        isUrlFilterCaseSensitive: true,
      },
    },
  ];
}
function sameRule(actual: any, expected: any): boolean {
  if (actual === expected) return true;
  if (
    !actual ||
    !expected ||
    typeof actual !== "object" ||
    typeof expected !== "object" ||
    Array.isArray(actual) !== Array.isArray(expected)
  )
    return false;
  if (Array.isArray(expected))
    return (
      actual.length === expected.length &&
      expected.every((value, index) => sameRule(actual[index], value))
    );
  const keys = Object.keys(expected).sort();
  return (
    Object.keys(actual).sort().join() === keys.join() &&
    keys.every((key) => sameRule(actual[key], expected[key]))
  );
}

/** Secrets travel only through extension-internal, exact-document messages. */
function exactPolicy(installed: any[], expected: any[], tabId: number) {
  const affecting = installed.filter(
    (rule) => !Array.isArray(rule.condition?.tabIds) || rule.condition.tabIds.includes(tabId),
  );
  return (
    affecting.length === expected.length &&
    expected.every((rule) => affecting.some((candidate) => sameRule(candidate, rule)))
  );
}
export class ChromeReceiverDomAdapter implements ReceiverDomPort {
  #operations = new Map<string, Operation>();
  #fences = new Map<number, { origin: string; rules: any[] }>();
  #fenceQueue: Promise<void> = Promise.resolve();
  async selectTarget(tabId: number, origin: string): Promise<FillTarget> {
    if (!this.api.webNavigation.getAllFrames) fail("FEATURE_UNAVAILABLE");
    const deadline = Date.now() + 1500;
    const signal = new AbortController().signal;
    let noCandidateDocuments: string | undefined;
    try {
      for (;;) {
        const frames = await this.#bounded(
          this.api.webNavigation.getAllFrames({ tabId }),
          deadline,
        );
        if (
          !frames ||
          !frames.length ||
          frames.length > 32 ||
          new Set(frames.map((frame) => frame.frameId)).size !== frames.length
        )
          fail("UNSUPPORTED_PAGE");
        const documents = JSON.stringify(
          [...frames]
            .sort((a, b) => a.frameId - b.frameId)
            .map((frame) => [frame.frameId, frame.parentFrameId, frame.documentId, frame.url]),
        );
        if (documents !== noCandidateDocuments) noCandidateDocuments = undefined;
        const byId = new Map(frames.map((frame) => [frame.frameId, frame]));
        const top = byId.get(0);
        if (!top || top.parentFrameId !== -1) fail("UNSUPPORTED_PAGE");
        const topTarget = checkedTarget({
          tab_id: tabId,
          frame_id: 0,
          document_id: top.documentId,
          origin,
        });
        await this.#check({ target: topTarget, expires_at_ms: deadline }, signal);
        await this.#verifyFence(topTarget);
        const eligible = frames.filter((frame) => {
          const seen = new Set<number>();
          for (
            let current: typeof frame | undefined = frame;
            current;
            current = byId.get(current.parentFrameId)
          ) {
            if (seen.has(current.frameId) || seen.size >= 32) return false;
            seen.add(current.frameId);
            try {
              if (new URL(current.url).origin !== origin) return false;
            } catch {
              return false;
            }
            if (current.frameId === 0) return true;
            if (!byId.has(current.parentFrameId)) return false;
          }
          return false;
        });
        const inspected = await Promise.all(
          eligible.map(async (frame) => {
            const target = checkedTarget({
              tab_id: tabId,
              frame_id: frame.frameId,
              document_id: frame.documentId,
              origin,
            });
            const response = await this.#bounded(
              this.api.tabs.sendMessage(
                tabId,
                { channel: "gbb-dom-select-v1", kind: "classify", origin },
                { frameId: frame.frameId, documentId: target.document_id },
              ),
              deadline,
            );
            if (response?.ok !== true || !["candidate", "none", "unsafe"].includes(response.status))
              fail("UNSUPPORTED_PAGE");
            const actual = checkedTarget(response.target);
            if (JSON.stringify(actual) !== JSON.stringify(target)) fail("UNSUPPORTED_PAGE");
            return { target, status: response.status };
          }),
        );
        if (inspected.some((candidate) => candidate.status === "unsafe")) fail("UNSUPPORTED_PAGE");
        const candidates = inspected.filter((candidate) => candidate.status === "candidate");
        if (candidates.length > 1) fail("UNSUPPORTED_PAGE");
        if (candidates.length === 1) {
          const target = candidates[0]!.target;
          await this.#check({ target, expires_at_ms: deadline }, signal);
          return target;
        }
        noCandidateDocuments = documents;
        if (Date.now() >= deadline - 25) fail("NO_LOGIN_FORM");
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
    } catch (error) {
      if (error instanceof DomOperationDeadline && noCandidateDocuments && Date.now() >= deadline)
        fail("NO_LOGIN_FORM");
      throw error;
    }
  }
  async #policy(deadline: number) {
    const dnr = this.api.declarativeNetRequest;
    if (
      !dnr ||
      typeof dnr.getDynamicRules !== "function" ||
      typeof dnr.getEnabledRulesets !== "function"
    )
      fail("FEATURE_UNAVAILABLE");
    const [session, dynamic, enabled] = await Promise.all([
      this.#bounded(dnr.getSessionRules(), deadline),
      this.#bounded(dnr.getDynamicRules(), deadline),
      this.#bounded(dnr.getEnabledRulesets(), deadline),
    ]);
    if (
      !Array.isArray(session) ||
      !Array.isArray(dynamic) ||
      !Array.isArray(enabled) ||
      dynamic.length ||
      enabled.length
    )
      fail("FEATURE_UNAVAILABLE");
    return session;
  }
  constructor(private readonly api: ChromeDomApi = (globalThis as any).chrome) {
    api.tabs.onRemoved?.addListener((tabId) => {
      for (const [id, operation] of this.#operations)
        if (operation.binding.target.tab_id === tabId) {
          operation.done = true;
          operation.submission?.finish(false);
          this.#operations.delete(id);
        }
      this.#fenceQueue = this.#fenceQueue
        .catch(() => {})
        .then(async () => {
          const dnr = api.declarativeNetRequest;
          if (!dnr) return;
          const rules = await this.#bounded(dnr.getSessionRules(), Date.now() + 1000);
          const ids = rules
            .filter(
              (rule) =>
                rule.id >= RULE_BASE &&
                rule.id < RULE_BASE + 4096 &&
                rule.condition?.tabIds?.length === 1 &&
                rule.condition.tabIds[0] === tabId,
            )
            .map((rule) => rule.id);
          if (ids.length)
            await this.#bounded(
              dnr.updateSessionRules({ addRules: [], removeRuleIds: ids }),
              Date.now() + 1000,
            );
          this.#fences.delete(tabId);
        })
        .catch(() => {
          /* Retaining an unused rule is safer than weakening a live tab. */
        });
    });
    api.runtime.onMessage.addListener((message, sender, reply) => {
      if (message?.channel === "gbb-dom-submission-v1") {
        const operation = this.#operations.get(message.operation_id);
        if (
          !operation ||
          Object.keys(message).sort().join() !== "channel,operation_id,token" ||
          !this.#sender(operation, sender) ||
          message.token !== operation.token ||
          !operation.submission
        ) {
          reply({ acknowledged: false });
          return;
        }
        void operation.submission.promise.then((acknowledged) => reply({ acknowledged }));
        return true;
      }
      if (message?.channel !== "gbb-dom-authorize-v1") return;
      void this.#authorize(message, sender).then(reply, () => reply({ allowed: false }));
      return true;
    });
    api.webRequest?.onBeforeRequest.addListener(
      (details) => {
        for (const operation of this.#operations.values()) {
          const submission = operation.submission;
          if (
            !submission?.armed ||
            operation.done ||
            details.method !== "POST" ||
            details.tabId !== operation.binding.target.tab_id ||
            details.frameId !== operation.binding.target.frame_id ||
            details.url !== submission.destination ||
            details.initiator !== operation.binding.target.origin ||
            !["main_frame", "sub_frame", "xmlhttprequest"].includes(details.type)
          )
            continue;
          if (
            details.type === "xmlhttprequest" &&
            details.documentId !== operation.binding.target.document_id
          )
            continue;
          if (submission.requestId && submission.requestId !== details.requestId) {
            submission.ambiguous = true;
            submission.finish(false);
          } else submission.requestId = details.requestId;
        }
      },
      { urls: ["https://*/*"] },
    );
    const finished = (details: any, ok: boolean) => {
      for (const operation of this.#operations.values()) {
        const submission = operation.submission;
        if (
          submission &&
          typeof details.requestId === "string" &&
          submission.requestId === details.requestId
        )
          submission.finish(ok && !submission.ambiguous && details.method === "POST");
      }
    };
    api.webRequest?.onCompleted.addListener((details) => finished(details, true), {
      urls: ["https://*/*"],
    });
    api.webRequest?.onErrorOccurred.addListener((details) => finished(details, false), {
      urls: ["https://*/*"],
    });
    api.webRequest?.onBeforeRedirect.addListener((details) => finished(details, true), {
      urls: ["https://*/*"],
    });
  }
  #sender(operation: Operation, sender: Sender) {
    return (
      sender.id === this.api.runtime.id &&
      sender.tab?.id === operation.binding.target.tab_id &&
      sender.frameId === operation.binding.target.frame_id &&
      sender.documentId === operation.binding.target.document_id
    );
  }
  #watchSubmission(operation: Operation) {
    if (!this.api.webRequest || !operation.destination) fail("FEATURE_UNAVAILABLE");
    let resolve!: (value: boolean) => void;
    const submission: Submission = {
      destination: operation.destination,
      armed: false,
      ambiguous: false,
      promise: new Promise((done) => {
        resolve = done;
      }),
      finish: (value) => {
        clearTimeout(submission.timer);
        resolve(value);
      },
    };
    operation.submission = submission;
  }
  /** Trusted receiver management only: install before navigation where the broker owns a fresh tab. */
  fence(tabId: number, originValue: string): Promise<void> {
    const target = { tab_id: tabId, origin: originValue };
    const operation = this.#fenceQueue
      .catch(() => {})
      .then(async () => {
        const dnr = this.api.declarativeNetRequest;
        const origin = normalizeHttpsOrigin(target.origin);
        if (
          !dnr ||
          !Number.isSafeInteger(tabId) ||
          tabId < 1 ||
          tabId > 2147483647 ||
          !origin.ok ||
          origin.origin !== target.origin
        )
          fail("FEATURE_UNAVAILABLE");
        const deadline = Date.now() + 2000;
        const existing = await this.#policy(deadline);
        const previous = this.#fences.get(target.tab_id);
        if (previous && previous.origin !== target.origin) fail("FEATURE_UNAVAILABLE");
        let expected = previous?.rules;
        if (!expected) {
          const owned = existing.filter(
            (rule) =>
              rule.id >= RULE_BASE &&
              rule.id < RULE_BASE + 4096 &&
              rule.condition?.tabIds?.includes(target.tab_id),
          );
          if (owned.length) {
            const first = Math.min(...owned.map((rule) => rule.id));
            expected = rulesFor(target.tab_id, target.origin, first);
            if (
              owned.length !== 3 ||
              !expected.every((rule) => owned.some((candidate) => sameRule(candidate, rule)))
            )
              fail("FEATURE_UNAVAILABLE");
          } else {
            let id = RULE_BASE;
            while (existing.some((rule) => rule.id >= id && rule.id <= id + 2)) id += 3;
            if (id + 2 >= RULE_BASE + 4096) fail("FEATURE_UNAVAILABLE");
            expected = rulesFor(target.tab_id, target.origin, id);
            await this.#bounded(dnr.updateSessionRules({ addRules: expected }), deadline);
          }
        }
        const installed = await this.#policy(deadline);
        if (!exactPolicy(installed, expected, target.tab_id)) fail("FEATURE_UNAVAILABLE");
        this.#fences.set(target.tab_id, {
          origin: target.origin,
          rules: expected,
        });
      });
    this.#fenceQueue = operation;
    return operation;
  }
  async #verifyFence(target: FillBinding["target"]) {
    let fence = this.#fences.get(target.tab_id);
    if (!this.api.declarativeNetRequest) fail("FEATURE_UNAVAILABLE");
    const installed = await this.#policy(Date.now() + 1000);
    if (!fence) {
      const owned = installed.filter(
        (rule) =>
          rule.id >= RULE_BASE &&
          rule.id < RULE_BASE + 4096 &&
          rule.condition?.tabIds?.includes(target.tab_id),
      );
      if (owned.length !== 3) fail("FEATURE_UNAVAILABLE");
      fence = {
        origin: target.origin,
        rules: rulesFor(target.tab_id, target.origin, Math.min(...owned.map((rule) => rule.id))),
      };
      this.#fences.set(target.tab_id, fence);
    }
    if (fence.origin !== target.origin) fail("FEATURE_UNAVAILABLE");
    if (!exactPolicy(installed, fence.rules, target.tab_id)) fail("FEATURE_UNAVAILABLE");
  }
  async #bounded<T>(pending: Promise<T>, deadline: number, signal?: AbortSignal): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let cancel: () => void = () => {};
    try {
      return await Promise.race([
        pending,
        new Promise<never>((_, reject) => {
          cancel = () => reject(new Error("FILL_FAILED"));
          signal?.addEventListener("abort", cancel, { once: true });
          if (signal?.aborted) cancel();
          timer = setTimeout(
            () => reject(new DomOperationDeadline()),
            Math.max(0, Math.min(5000, deadline - Date.now())),
          );
        }),
      ]);
    } catch (error) {
      if (error instanceof DomOperationDeadline) throw error;
      return fail();
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener("abort", cancel);
    }
  }
  async #authorize(message: any, sender: Sender) {
    const operation = this.#operations.get(message.operation_id);
    if (
      !operation ||
      Object.keys(message).sort().join() !== "channel,effect,operation_id,token" ||
      sender.id !== this.api.runtime.id ||
      sender.tab?.id !== operation.binding.target.tab_id ||
      sender.frameId !== operation.binding.target.frame_id ||
      sender.documentId !== operation.binding.target.document_id ||
      message.token !== operation.token ||
      !Number.isInteger(message.effect) ||
      message.effect !== operation.nextEffect ||
      message.effect > 3 ||
      !operation.started ||
      operation.done ||
      operation.authorizing
    )
      return { allowed: false };
    // Reserve the challenge before awaiting Chrome: duplicate concurrent requests cannot both pass.
    operation.nextEffect++;
    operation.authorizing = true;
    try {
      await this.#verifyFence(operation.binding.target);
      await this.#check(operation.binding, operation.signal);
      if (
        operation.done ||
        !operation.authorize?.() ||
        operation.signal.aborted ||
        Date.now() >= operation.binding.expires_at_ms
      )
        return { allowed: false };
      if (operation.submission && message.effect === (operation.fields === 3 ? 3 : 2)) {
        operation.submission.armed = true;
        operation.submission.timer = setTimeout(
          () => operation.submission?.finish(false),
          Math.max(0, Math.min(1500, operation.binding.expires_at_ms - Date.now())),
        );
      }
      return {
        allowed: true,
        effect: message.effect,
        expires_at_ms: Math.min(operation.binding.expires_at_ms, Date.now() + 250),
      };
    } finally {
      operation.authorizing = false;
    }
  }
  async #check(binding: Pick<FillBinding, "target" | "expires_at_ms">, signal: AbortSignal) {
    if (signal.aborted || Date.now() >= binding.expires_at_ms) fail("GRANT_EXPIRED");
    const target = binding.target;
    const origin = normalizeHttpsOrigin(target.origin);
    if (!origin.ok || origin.origin !== target.origin) fail("INSECURE_ORIGIN");
    const tab = await this.#bounded(
      this.api.tabs.get(target.tab_id),
      binding.expires_at_ms,
      signal,
    );
    const window = await this.#bounded(
      this.api.windows.get(tab.windowId),
      binding.expires_at_ms,
      signal,
    );
    const frame = await this.#bounded(
      this.api.webNavigation.getFrame({
        tabId: target.tab_id,
        frameId: target.frame_id,
      }),
      binding.expires_at_ms,
      signal,
    );
    if (!tab.active || !window.focused || !frame || frame.documentId !== target.document_id)
      fail("PAGE_NOT_ACTIVE");
    if (new URL(frame.url).origin !== target.origin) fail("HOST_MISMATCH");
    if (signal.aborted || Date.now() >= binding.expires_at_ms) fail("GRANT_EXPIRED");
  }
  #message(operation: Operation, data: object) {
    const cleanup = "kind" in data && ["cleanup", "abort"].includes(String(data.kind));
    return this.#bounded(
      this.api.tabs.sendMessage(
        operation.binding.target.tab_id,
        {
          channel: "gbb-dom-v1",
          operation_id: operation.binding.operation_id,
          token: operation.token,
          ...data,
        },
        {
          frameId: operation.binding.target.frame_id,
          documentId: operation.binding.target.document_id,
        },
      ),
      cleanup ? Date.now() + 1000 : operation.binding.expires_at_ms,
      cleanup ? undefined : operation.signal,
    );
  }
  async prepare(binding: FillBinding, signal: AbortSignal) {
    intentDigest({ ...binding, stage: "login", fields: 3 });
    await this.#check(binding, signal);
    await this.#verifyFence(binding.target);
    if (this.#operations.has(binding.operation_id) || this.#operations.size >= 128)
      fail("FILL_FAILED");
    const operation: Operation = {
      binding: structuredClone(binding),
      token: crypto.randomUUID(),
      stage: "login",
      fields: 3,
      started: false,
      nextEffect: 1,
      authorizing: false,
      signal,
      done: false,
    };
    this.#operations.set(binding.operation_id, operation);
    let response: any;
    try {
      response = await this.#message(operation, { kind: "prepare", binding });
    } catch {
      operation.done = true;
      fail();
    }
    if (
      !response?.ok ||
      !(
        (response.stage === "username" && response.fields === 1) ||
        (response.stage === "password" && response.fields === 2) ||
        (response.stage === "login" && response.fields === 3)
      )
    ) {
      operation.done = true;
      fail(
        [
          "PAGE_NOT_ACTIVE",
          "HOST_MISMATCH",
          "UNSUPPORTED_PAGE",
          "NO_LOGIN_FORM",
          "INSECURE_ORIGIN",
          "GRANT_EXPIRED",
        ].includes(response?.error_code)
          ? response.error_code
          : "FILL_FAILED",
      );
    }
    await this.#check(binding, signal);
    operation.stage = response.stage;
    operation.fields = response.fields;
    if (binding.submit) {
      try {
        const destination = new URL(response.destination);
        if (
          typeof response.destination !== "string" ||
          response.destination.length > 4096 ||
          destination.origin !== binding.target.origin ||
          destination.username ||
          destination.password
        )
          fail();
        operation.destination = destination.href;
      } catch {
        fail();
      }
    }
    return { stage: operation.stage, fields: operation.fields };
  }
  async execute(
    prepared: PreparedFillBody,
    credential: SecretBytes,
    authorize: () => boolean,
    signal: AbortSignal,
  ): Promise<FillReceiptBody> {
    const operation = this.#operations.get(prepared.operation_id);
    if (
      !operation ||
      operation.started ||
      operation.done ||
      intentDigest({
        ...operation.binding,
        stage: operation.stage,
        fields: operation.fields,
      }) !== intentDigest(prepared)
    )
      fail();
    await this.#check(prepared, signal);
    await this.#verifyFence(prepared.target);
    if (!authorize()) fail("CONNECTION_REVOKED");
    if (prepared.submit) this.#watchSubmission(operation);
    operation.started = true;
    operation.signal = signal;
    operation.authorize = authorize;
    const cancel = () => {
      operation.done = true;
      operation.submission?.finish(false);
      void this.#message(operation, { kind: "abort" }).catch(() => {});
    };
    signal.addEventListener("abort", cancel, { once: true });
    const timer = setTimeout(cancel, Math.max(0, prepared.expires_at_ms - Date.now()));
    let bytes: number[] = [];
    try {
      bytes = credential.expose((raw) => Array.from(raw));
      const response = await this.#message(operation, {
        kind: "execute",
        prepared,
        credential: bytes,
      });
      if (
        !response?.ok ||
        !response.receipt ||
        response.receipt.operation_id !== prepared.operation_id ||
        response.receipt.intent_sha256 !== intentDigest(prepared)
      )
        fail();
      return parseFillReceipt({
        body: response.receipt,
        signature: btoa("\0".repeat(64)),
      }).body;
    } catch {
      const acknowledged = operation.submission?.armed ? await operation.submission.promise : false;
      const observed = await this.cleanup(prepared.operation_id);
      return {
        version: 1,
        purpose: "fill_receipt",
        operation_id: prepared.operation_id,
        intent_sha256: intentDigest(prepared),
        effect: "input",
        fields: prepared.fields,
        submission: prepared.submit ? (acknowledged ? "acknowledged" : "unknown") : "not_attempted",
        cleanup: observed === "not_required" ? "unconfirmed" : observed,
        continuation:
          acknowledged && observed === "document_destroyed" && prepared.stage === "username"
            ? "password"
            : "none",
        error_code: prepared.submit
          ? acknowledged
            ? ["cleared", "document_destroyed"].includes(observed)
              ? null
              : "FILL_FAILED"
            : "SUBMISSION_UNKNOWN"
          : "FILL_FAILED",
      };
    } finally {
      bytes.fill(0);
      clearTimeout(timer);
      signal.removeEventListener("abort", cancel);
      operation.done = true;
      operation.authorize = undefined;
      operation.submission?.finish(false);
    }
  }
  async cleanup(operationId: string): Promise<FillReceiptBody["cleanup"]> {
    const operation = this.#operations.get(operationId);
    if (!operation) return "unconfirmed";
    operation.done = true;
    try {
      const frame = await this.#bounded(
        this.api.webNavigation.getFrame({
          tabId: operation.binding.target.tab_id,
          frameId: operation.binding.target.frame_id,
        }),
        Date.now() + 1000,
      );
      if (!frame || frame.documentId !== operation.binding.target.document_id)
        return "document_destroyed";
      const result = await this.#message(operation, { kind: "cleanup" });
      return result?.ok &&
        ["not_required", "cleared", "document_destroyed", "unconfirmed"].includes(result.cleanup)
        ? result.cleanup
        : "unconfirmed";
    } catch {
      // A completed native POST can retire the renderer before Chrome publishes the new document.
      const deadline = Date.now() + 1000;
      while (Date.now() < deadline) {
        try {
          const current = await this.#bounded(
            this.api.webNavigation.getFrame({
              tabId: operation.binding.target.tab_id,
              frameId: operation.binding.target.frame_id,
            }),
            deadline,
          );
          if (!current || current.documentId !== operation.binding.target.document_id)
            return "document_destroyed";
        } catch {
          return "unconfirmed";
        }
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      return "unconfirmed";
    }
  }
}
