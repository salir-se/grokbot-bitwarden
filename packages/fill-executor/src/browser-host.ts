import { timingSafeEqual } from "node:crypto";
import { constants } from "node:fs";
import { chmod, lstat, open, readdir, rm } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";

import {
  ERROR_CODES,
  type FillBinding,
  type FillContext,
  fillIntentDigest,
  type FillTarget,
  hashBytes,
  isCanonicalUuid as uuid,
  isValidPrefixedId,
  metadataBytes,
  normalizeHttpsOrigin,
  parseFillBinding,
  parseFillPermit,
  parseFillReceipt,
  parseFillTarget,
  parsePreparedFill,
  type ReceiverEnrollmentOffer,
  type SignedFillReceipt,
  type SignedPreparedFill,
} from "@salir/gbb-common";
import {
  deriveReceiverRequestId,
  type DiscoveryAuthorizationBinding,
  managedScopeDigest,
  parseDiscoveryAuthorizationEnvelope,
  parseDiscoveryAuthorizationRequestEnvelope,
  parseDiscoveryOutput,
  validateSearchBitwardenItemsInput,
} from "@salir/gbb-common/browser";

import { launchChromium } from "./chromium-pipe.ts";

const MAX_BYTES = 8192;
function fail(): never {
  throw new Error("BROWSER_HOST_UNAVAILABLE");
}
function exact(value: unknown, fields: string[]): asserts value is Record<string, unknown> {
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    Object.keys(value).length !== fields.length ||
    fields.some((key) => !Object.hasOwn(value, key))
  )
    fail();
}
const identifier = (value: unknown): value is string =>
  typeof value === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(value);
const hex = (value: unknown): value is string =>
  typeof value === "string" && /^[0-9a-f]{64}$/.test(value);
const digest = (bytes: Uint8Array) => new Bun.CryptoHasher("sha256").update(bytes).digest("hex");
const rejection = (status: number, code = "FEATURE_UNAVAILABLE") =>
  Response.json({ ok: false, error: { code } }, { status });
async function privateFile(path: string, maximum: number) {
  const stat = await lstat(path);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size > maximum) fail();
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const bytes = await file.readFile();
    if (bytes.length > maximum) fail();
    return bytes;
  } finally {
    await file.close();
  }
}
function strictJson(bytes: Uint8Array) {
  const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  const value = JSON.parse(text);
  // Builder metadata has no escaped strings; round-tripping also rejects duplicate JSON members.
  if (
    text.includes("\\") ||
    text.replace(/"[^"]*"|\s+/g, (value) => (value.startsWith('"') ? value : "")) !==
      JSON.stringify(value)
  )
    fail();
  return value;
}
async function artifact(extension: string, expected: string, authorityId: string) {
  if (!hex(expected) || !uuid(authorityId)) fail();
  const directory = await lstat(extension);
  if (!directory.isDirectory() || directory.isSymbolicLink()) fail();
  const receipt = strictJson(await privateFile(join(extension, "build-receipt.json"), 8192));
  exact(receipt, [
    "profile",
    "authority_id",
    "production",
    "worker_sha256",
    "artifact_sha256",
    "resources",
  ]);
  if (
    !receipt.resources ||
    typeof receipt.resources !== "object" ||
    Array.isArray(receipt.resources)
  )
    fail();
  const fill = Object.hasOwn(receipt.resources, "content-script.js");
  const resources = [
    "manifest.json",
    "worker.js",
    "probe.html",
    ...(fill ? ["content-script.js"] : []),
  ].sort();
  exact(receipt.resources, resources);
  const packaged = (await readdir(extension)).sort();
  if (JSON.stringify(packaged) !== JSON.stringify([...resources, "build-receipt.json"].sort()))
    fail();
  for (const name of resources) {
    if (!hex(receipt.resources[name])) fail();
    const bytes = await privateFile(join(extension, name), name.endsWith(".js") ? 10000000 : 8192);
    if (digest(bytes) !== receipt.resources[name]) fail();
  }
  if (
    receipt.profile !== "local-sealed-v1" ||
    receipt.authority_id !== authorityId ||
    receipt.production !== false ||
    receipt.worker_sha256 !== receipt.resources["worker.js"] ||
    receipt.artifact_sha256 !== expected ||
    hashBytes(metadataBytes(receipt.resources)) !== expected
  )
    fail();
  const manifest = strictJson(await privateFile(join(extension, "manifest.json"), 8192));
  exact(manifest, [
    "manifest_version",
    "name",
    "version",
    "background",
    "host_permissions",
    "content_security_policy",
    ...(fill ? ["permissions", "content_scripts"] : []),
  ]);
  let matches: string[] = [];
  if (fill) {
    if (!Array.isArray(manifest.content_scripts) || manifest.content_scripts.length !== 1) fail();
    const script = manifest.content_scripts[0];
    exact(script, ["matches", "js", "all_frames", "run_at"]);
    if (
      !Array.isArray(script.matches) ||
      !script.matches.length ||
      script.matches.length > 5 ||
      JSON.stringify(script.js) !== JSON.stringify(["content-script.js"]) ||
      script.all_frames !== true ||
      script.run_at !== "document_idle" ||
      JSON.stringify(manifest.permissions) !==
        JSON.stringify(["tabs", "webNavigation", "declarativeNetRequest", "webRequest"])
    )
      fail();
    matches = script.matches as string[];
    if (
      new Set(matches).size !== matches.length ||
      JSON.stringify([...matches].sort()) !== JSON.stringify(matches) ||
      matches.some((value) => {
        if (typeof value !== "string" || !value.startsWith("https://") || !value.endsWith("/*"))
          return true;
        const origin = value.slice(0, -2);
        const checked = normalizeHttpsOrigin(origin);
        return (
          !checked.ok ||
          checked.origin !== origin ||
          new URL(origin).port !== "" ||
          origin.includes("*")
        );
      })
    )
      fail();
  }
  // Independent privilege policy: a builder change cannot silently authorize broader browser powers.
  if (
    manifest.manifest_version !== 3 ||
    typeof manifest.name !== "string" ||
    manifest.name.length > 100 ||
    typeof manifest.version !== "string" ||
    !/^\d+\.\d+\.\d+$/.test(manifest.version) ||
    JSON.stringify(manifest.background) !==
      JSON.stringify({ service_worker: "worker.js", type: "module" }) ||
    JSON.stringify(manifest.host_permissions) !==
      JSON.stringify(["http://127.0.0.1/*", ...matches]) ||
    JSON.stringify(manifest.content_security_policy) !==
      JSON.stringify({
        extension_pages: "script-src 'self'; object-src 'none'; connect-src ws://127.0.0.1:*",
      })
  )
    fail();
  return { fill, matches };
}
const fields: Record<string, string[]> = {
  getCapabilities: ["operation"],
  beginBootstrap: ["operation", "capsule", "lease"],
  renewLease: ["operation", "lease"],
  exportCheckpoint: ["operation"],
  ackCheckpoint: ["operation", "ack"],
  beginRequest: ["operation", "context", "website", "entry_id", "host_intent_id"],
  startDiscovery: ["operation", "context", "input", "host_intent_id", "policy_revision"],
  pollDiscovery: ["operation", "context", "operation_id"],
  answerDiscoveryAuthorization: ["operation", "context", "operation_id", "authorization"],
  beginManagedRequest: [
    "operation",
    "context",
    "website",
    "entry_id",
    "host_intent_id",
    "item_ref",
    "policy_revision",
  ],
  getRequestStatus: ["operation", "context", "entry_id"],
  cancelSubcontext: ["operation", "context"],
  revokeSession: ["operation", "user_id", "connection_id", "receiver_epoch"],
  acquireFill: ["operation", "context", "operation_id", "site"],
  prepareFill: ["operation", "binding"],
  fillGrantedLogin: ["operation", "prepared", "permit"],
  releaseFill: ["operation", "context", "operation_id", "cleanup"],
  cleanupFill: ["operation", "context", "operation_id"],
};
const terminalErrors: Record<string, readonly string[]> = {
  denied: ["APPROVAL_DENIED"],
  timed_out: ["APPROVAL_TIMEOUT"],
  not_found: ["CREDENTIAL_NOT_FOUND"],
  ambiguous: ["CREDENTIAL_AMBIGUOUS"],
  error: [
    "USER_CLIENT_LOCKED",
    "PROTOCOL_ERROR",
    "FEATURE_DISABLED",
    "FEATURE_UNAVAILABLE",
    "GRANT_GONE",
    "HOST_MISMATCH",
    "USER_CLIENT_OFFLINE",
    "RATE_LIMITED",
  ],
};
function discoveryBinding(
  body: DiscoveryAuthorizationBinding,
  command: Record<string, unknown>,
  epoch: string | undefined,
  authorityId: string | undefined,
) {
  const context = command.context as FillContext;
  if (
    body.authority_id !== authorityId ||
    body.user_id !== context.user_id ||
    body.connection_id !== context.connection_id ||
    body.receiver_epoch !== epoch ||
    body.operation_id !== command.operation_id ||
    body.scope_digest !== managedScopeDigest(context)
  )
    fail();
}
function opaqueCheckpoint(raw: unknown, epoch: string | undefined) {
  exact(raw, [
    "enrollment_ref",
    "receiver_epoch",
    "generation",
    "state_seq",
    "nonce",
    "sealed",
    "signature",
  ]);
  if (
    !uuid(raw.enrollment_ref) ||
    raw.receiver_epoch !== epoch ||
    !uuid(raw.nonce) ||
    !Number.isSafeInteger(raw.generation) ||
    Number(raw.generation) < 1 ||
    !Number.isSafeInteger(raw.state_seq) ||
    Number(raw.state_seq) < 1 ||
    typeof raw.signature !== "string" ||
    !/^[A-Za-z0-9+/]{86}==$/.test(raw.signature)
  )
    fail();
  exact(raw.sealed, ["enc", "ciphertext"]);
  if (
    typeof raw.sealed.enc !== "string" ||
    typeof raw.sealed.ciphertext !== "string" ||
    raw.sealed.enc.length > 128 ||
    raw.sealed.ciphertext.length > 16384 ||
    !/^[A-Za-z0-9+/]+={0,2}$/.test(raw.sealed.enc) ||
    !/^[A-Za-z0-9+/]+={0,2}$/.test(raw.sealed.ciphertext)
  )
    fail();
  return raw;
}
function metadata(
  raw: unknown,
  operation: string,
  epoch: string | undefined,
  command: Record<string, unknown>,
  fillAllowed = false,
  authorityId?: string,
): Record<string, unknown> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) fail();
  const value = raw as Record<string, unknown>;
  if (value.ok !== true) {
    const error = value.error as { code?: unknown } | undefined;
    return {
      ok: false,
      error: {
        code:
          typeof error?.code === "string" && (ERROR_CODES as readonly string[]).includes(error.code)
            ? error.code
            : "FEATURE_UNAVAILABLE",
      },
    };
  }
  if (operation === "getCapabilities" || operation === "ackCheckpoint") {
    if (
      value.profile !== "local-sealed-v1" ||
      value.production !== false ||
      !uuid(value.receiver_epoch) ||
      value.key_bootstrap !== "local-sealed" ||
      value.protocol !== "agent-access-v0.11.0-classical" ||
      value.build !== "receiver-proof-1"
    )
      fail();
    const result: Record<string, unknown> = {
      ok: true,
      profile: value.profile,
      build: value.build,
      receiver_epoch: value.receiver_epoch,
      production: false,
      key_bootstrap: "local-sealed",
      protocol: value.protocol,
    };
    for (const name of ["initialized", "ready", "fresh_approval_verified", "fill", "discovery"]) {
      if (typeof value[name] !== "boolean") fail();
      result[name] = value[name];
    }
    if (value.fresh_approval_verified || (value.fill && !fillAllowed)) fail();
    if (operation === "getCapabilities") {
      for (const name of ["checkpoint_seq", "checkpoint_acked_seq"]) {
        if (value[name] !== undefined) {
          if (!Number.isSafeInteger(value[name]) || Number(value[name]) < 0) fail();
          result[name] = value[name];
        }
      }
    }
    for (const name of ["receiver_fingerprint", "relay_session"])
      if (value[name] !== undefined) {
        if (!hex(value[name])) fail();
        result[name] = value[name];
      }
    return result;
  }
  if (operation === "beginBootstrap" || operation === "exportCheckpoint") {
    const checkpoint = opaqueCheckpoint(value.checkpoint, epoch);
    return {
      ok: true,
      ...(operation === "beginBootstrap"
        ? { checkpoint_required: true, receiver_epoch: epoch }
        : {}),
      checkpoint,
    };
  }
  if (operation === "startDiscovery") {
    exact(value, ["ok", "operation_id"]);
    if (
      value.operation_id !==
      deriveReceiverRequestId(command.context as FillContext, command.host_intent_id as string)
    )
      fail();
    return { ok: true, operation_id: value.operation_id };
  }
  if (operation === "pollDiscovery") {
    if (value.state === "pending") {
      exact(value, value.check === undefined ? ["ok", "state"] : ["ok", "state", "check"]);
      if (value.check === undefined) return { ok: true, state: "pending" };
      const check = parseDiscoveryAuthorizationRequestEnvelope(value.check);
      discoveryBinding(check.body, command, epoch, authorityId);
      return { ok: true, state: "pending", check };
    }
    if (!["complete", "error"].includes(String(value.state))) fail();
    exact(
      value,
      value.state === "error"
        ? ["ok", "state", "code", "peer_cleanup"]
        : value.result === undefined
          ? ["ok", "state", "peer_cleanup"]
          : ["ok", "state", "result", "peer_cleanup"],
    );
    if (!["not_requested", "unknown"].includes(String(value.peer_cleanup))) fail();
    if (value.state === "error") {
      if (
        typeof value.code !== "string" ||
        !(ERROR_CODES as readonly string[]).includes(value.code)
      )
        fail();
      return { ok: true, state: "error", code: value.code, peer_cleanup: value.peer_cleanup };
    }
    return {
      ok: true,
      state: "complete",
      ...(value.result === undefined ? {} : { result: parseDiscoveryOutput(value.result) }),
      peer_cleanup: value.peer_cleanup,
    };
  }
  if (operation === "answerDiscoveryAuthorization") {
    exact(value, ["ok"]);
    return { ok: true };
  }
  if (["beginRequest", "beginManagedRequest", "getRequestStatus"].includes(operation)) {
    if (
      typeof value.entry_id !== "string" ||
      !isValidPrefixedId("grant", value.entry_id) ||
      value.entry_id !== command.entry_id ||
      typeof value.state !== "string" ||
      ![
        "pending",
        "granted",
        "denied",
        "expired",
        "timed_out",
        "revoked",
        "cancelled",
        "used",
        "consumed",
        "error",
        "not_found",
        "ambiguous",
      ].includes(value.state)
    )
      fail();
    const result: Record<string, unknown> = {
      ok: true,
      entry_id: value.entry_id,
      state: value.state,
    };
    if (value.error !== undefined) {
      if (!value.error || typeof value.error !== "object" || Array.isArray(value.error)) fail();
      const code = (value.error as Record<string, unknown>).code;
      if (
        typeof code !== "string" ||
        !(ERROR_CODES as readonly string[]).includes(code) ||
        !terminalErrors[value.state]?.includes(code)
      )
        fail();
      result.error = { code };
    } else if (["error", "not_found", "ambiguous"].includes(value.state)) fail();
    if (operation === "beginRequest" || operation === "beginManagedRequest") {
      if (value.receiver_epoch !== epoch) fail();
      result.receiver_epoch = epoch;
    }
    if (operation === "beginManagedRequest") {
      if (
        value.state !== "pending" ||
        value.protocol_request_id !==
          deriveReceiverRequestId(command.context as FillContext, command.host_intent_id as string)
      )
        fail();
      result.protocol_request_id = value.protocol_request_id;
    }
    if (value.expires_at !== undefined) {
      if (
        typeof value.expires_at !== "string" ||
        !Number.isFinite(Date.parse(value.expires_at)) ||
        new Date(value.expires_at).toISOString() !== value.expires_at
      )
        fail();
      result.expires_at = value.expires_at;
    }
    return result;
  }
  if (operation === "revokeSession") return { ok: true, revoked: true };
  if (operation === "cancelSubcontext" && value.cancelled !== undefined) {
    if (
      typeof value.cancelled !== "boolean" &&
      (!Number.isSafeInteger(value.cancelled) || Number(value.cancelled) < 0)
    )
      fail();
    return { ok: true, cancelled: value.cancelled };
  }
  return { ok: true };
}

export interface BrowserHostOptions {
  extension: string;
  profileDirectory: string;
  expectedArtifactSha256: string;
  authorityId: string;
  user_id: string;
  connection_id: string;
  socket: string;
  chromiumBin?: string;
  browserFactory?: typeof launchChromium;
}
interface ManagedTarget {
  context: FillContext;
  target: FillTarget;
  targetId: string;
  closed: boolean;
  observationClosed: boolean;
  genericClosed: boolean;
  poisoned: boolean;
  sessions: Set<string>;
  inflight: Set<Promise<unknown>>;
  watchStops: Set<() => void>;
  activeOperation?: string;
  tainted?: boolean;
  continuation?: { operation_id: string; entry_id: string };
}
interface HostFillOperation {
  context: FillContext;
  target: ManagedTarget;
  operation_id: string;
  prepared?: SignedPreparedFill;
  receipt?: SignedFillReceipt;
  dispatched: boolean;
  released: boolean;
  taintedBefore?: boolean;
  releaseResult?: Record<string, unknown>;
  releasePromise?: Promise<Record<string, unknown>>;
}
export async function startBrowserHost(options: BrowserHostOptions) {
  options = Object.freeze({ ...options });
  let browser: Awaited<ReturnType<typeof launchChromium>> | undefined;
  let server: ReturnType<typeof Bun.serve> | undefined;
  const socket = resolve(options.socket);
  try {
    for (const name of ["APP_ENV", "GROKBOT_ENV", "CONFIG_PROFILE"]) {
      const value = process.env[name];
      if (value && !["local", "development", "test", "ci"].includes(value)) fail();
    }
    if (!identifier(options.user_id) || !isValidPrefixedId("connection", options.connection_id))
      fail();
    const verifiedArtifact = await artifact(
      resolve(options.extension),
      options.expectedArtifactSha256,
      options.authorityId,
    );
    const profile = await lstat(options.profileDirectory),
      parent = await lstat(dirname(socket));
    if (
      !profile.isDirectory() ||
      profile.isSymbolicLink() ||
      profile.mode & 0o077 ||
      !parent.isDirectory() ||
      parent.isSymbolicLink() ||
      parent.mode & 0o077 ||
      (await lstat(socket).catch(() => null))
    )
      fail();
    // Fill starts only in a fresh locally owned profile. Previously loaded workers/connections
    // cannot be retroactively contained by a rule installed for a newly selected tab.
    if (verifiedArtifact.fill && (await readdir(options.profileDirectory)).length !== 0) fail();
    browser = await (options.browserFactory ?? launchChromium)(
      resolve(options.extension),
      resolve(options.profileDirectory),
      options.chromiumBin,
    );
    const transport = browser;
    let worker = await transport.worker();
    let epoch: string | undefined;
    let prepared: ReceiverEnrollmentOffer | undefined;
    let preparing: Promise<ReceiverEnrollmentOffer> | undefined;
    let pending = 0,
      stopped = false;
    const targets = new Map<string, ManagedTarget>();
    const creatingTargets = new Set<string>();
    const invalidatedCreations = new Set<string>();
    const fillOperations = new Map<string, HostFillOperation>();
    const retiringSessions = new Map<string, Promise<void>>();
    const contextKey = (context: FillContext) =>
      Buffer.from(metadataBytes(context)).toString("base64");
    const token = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64url"),
      host_instance_id = crypto.randomUUID();
    const stop = async () => {
      if (stopped) return;
      stopped = true;
      epoch = undefined;
      await server?.stop(true);
      await transport.stop();
      await rm(socket, { force: true });
    };
    const checkBinding = (value: unknown, requireOwner = true) => {
      if (!value || typeof value !== "object" || Array.isArray(value) || !epoch) fail();
      const body = value as Record<string, unknown>;
      if (
        (requireOwner &&
          (body.user_id !== options.user_id || body.connection_id !== options.connection_id)) ||
        body.receiver_epoch !== epoch
      )
        fail();
    };
    const checkedContext = (value: unknown): FillContext => {
      exact(value, [
        "user_id",
        "connection_id",
        "conversation_id",
        "agent_id",
        "browser_id",
        "receiver_epoch",
      ]);
      checkBinding(value);
      for (const name of ["conversation_id", "agent_id", "browser_id"])
        if (!identifier(value[name])) fail();
      return Object.freeze({ ...value }) as unknown as FillContext;
    };
    const workerMetadata = async (expression: string, timeout?: number) => {
      const result = await transport.call(
        "Runtime.evaluate",
        {
          expression,
          awaitPromise: true,
          returnByValue: true,
        },
        worker.sessionId,
        timeout,
      );
      if (stopped || result.exceptionDetails || !result.result || result.result.subtype === "error")
        fail();
      return result.result.value;
    };
    const detach = async (sessionId: string) => {
      await transport.call("Runtime.disable", {}, sessionId);
      await transport.call("Target.detachFromTarget", { sessionId });
    };
    const createFillTarget = async (input: {
      context: FillContext;
      url: string;
    }): Promise<FillTarget> => {
      if (stopped || !verifiedArtifact.fill || !transport.onEvent) fail();
      exact(input, ["context", "url"]);
      const context = checkedContext(input.context),
        key = contextKey(context);
      if (
        targets.has(key) ||
        creatingTargets.has(key) ||
        targets.size + creatingTargets.size >= 128 ||
        typeof input.url !== "string" ||
        input.url.length > 2048
      )
        fail();
      const url = new URL(input.url),
        origin = normalizeHttpsOrigin(url.origin);
      if (
        !origin.ok ||
        url.username ||
        url.password ||
        !verifiedArtifact.matches.includes(`https://${url.hostname}/*`)
      )
        fail();
      // The unguessable blank URL exists only to correlate two trusted Chrome ID namespaces,
      // before scripts or credentials exist. Other tab URLs are never returned to the host.
      const blank = "about:blank#" + crypto.randomUUID();
      creatingTargets.add(key);
      const created = { targetId: "" };
      let sessionId: string | undefined, unsubscribe: (() => void) | undefined;
      try {
        const result = await transport.call("Target.createTarget", {
          url: blank,
        });
        if (typeof result.targetId !== "string") fail();
        created.targetId = result.targetId;
        const found = await workerMetadata(
          `(async()=>{const tabs=(await chrome.tabs.query({})).filter(tab=>tab.url===${JSON.stringify(blank)});return tabs.length===1?{ok:true,tab_id:tabs[0].id}:{ok:false};})()`,
        );
        exact(found, ["ok", "tab_id"]);
        if (found.ok !== true || !Number.isSafeInteger(found.tab_id) || Number(found.tab_id) < 1)
          fail();
        const fenced = await transport.dispatch(worker.sessionId, {
          operation: "prepareBrowserFence",
          tab_id: found.tab_id,
          origin: origin.origin,
        });
        if (fenced?.ok !== true || fenced.fenced !== true || stopped) fail();
        const attached = await transport.call("Target.attachToTarget", {
          targetId: created.targetId,
          flatten: true,
        });
        sessionId = attached.sessionId;
        if (typeof sessionId !== "string") fail();
        const contexts = new Map<number, Record<string, any>>();
        unsubscribe = transport.onEvent((event) => {
          if (event.sessionId !== sessionId || event.method !== "Runtime.executionContextCreated")
            return;
          const value = event.params?.context;
          if (Number.isSafeInteger(value?.id) && value?.auxData?.isDefault === false)
            contexts.set(value.id, value);
        });
        await transport.call("Runtime.enable", {}, sessionId);
        await transport.call("Page.navigate", { url: url.href }, sessionId);
        await transport.call("Target.activateTarget", {
          targetId: created.targetId,
        });
        await transport.call("Page.bringToFront", {}, sessionId);
        const extensionId = new URL(worker.url).hostname;
        const deadline = Date.now() + 5000;
        while (Date.now() < deadline && !stopped) {
          for (const candidate of contexts.values()) {
            let result: any;
            try {
              result = await transport.call(
                "Runtime.evaluate",
                {
                  expression: `globalThis.chrome?.runtime?.id===${JSON.stringify(extensionId)}&&typeof globalThis.__gbbDocumentIdentity==='function'?globalThis.__gbbDocumentIdentity():null`,
                  contextId: candidate.id,
                  awaitPromise: true,
                  returnByValue: true,
                },
                sessionId,
                Math.max(1, Math.min(1000, deadline - Date.now())),
              );
            } catch {
              contexts.delete(candidate.id);
              continue;
            }
            const identity = result?.result?.value;
            if (!identity || identity.ok !== true) continue;
            exact(identity, ["ok", "target"]);
            exact(identity.target, ["tab_id", "frame_id", "document_id", "origin"]);
            if (
              identity.target.tab_id !== found.tab_id ||
              typeof identity.target.frame_id !== "number" ||
              !Number.isSafeInteger(identity.target.frame_id) ||
              identity.target.frame_id < 0 ||
              !identifier(identity.target.document_id) ||
              identity.target.origin !== origin.origin
            )
              fail();
            const selection = await transport.dispatch(worker.sessionId, {
              operation: "selectFillTarget",
              tab_id: found.tab_id,
              origin: origin.origin,
            });
            exact(selection, ["ok", "target"]);
            if (selection.ok !== true) fail();
            const selected = parseFillTarget(selection.target);
            if (selected.tab_id !== found.tab_id || selected.origin !== origin.origin) fail();
            let focused = false;
            for (const candidate of contexts.values()) {
              const described = await transport
                .call(
                  "Runtime.evaluate",
                  {
                    expression: `globalThis.chrome?.runtime?.id===${JSON.stringify(extensionId)}&&typeof globalThis.__gbbDocumentIdentity==='function'?globalThis.__gbbDocumentIdentity():null`,
                    contextId: candidate.id,
                    awaitPromise: true,
                    returnByValue: true,
                  },
                  sessionId,
                )
                .catch(() => null);
              if (!described?.result?.value?.ok || !same(described.result.value.target, selected))
                continue;
              const activated = await transport.call(
                "Runtime.evaluate",
                {
                  expression:
                    "typeof globalThis.__gbbFocusFillTarget==='function'?globalThis.__gbbFocusFillTarget():null",
                  contextId: candidate.id,
                  userGesture: true,
                  awaitPromise: true,
                  returnByValue: true,
                },
                sessionId,
              );
              const confirmation = activated?.result?.value;
              if (confirmation?.ok === true && confirmation.focused === true) {
                focused = true;
                break;
              }
            }
            if (!focused) fail();
            const target = Object.freeze({ ...selected });
            await detach(sessionId);
            sessionId = undefined;
            if (stopped || context.receiver_epoch !== epoch || invalidatedCreations.has(key))
              fail();
            targets.set(key, {
              context,
              target,
              targetId: created.targetId,
              closed: false,
              observationClosed: false,
              genericClosed: false,
              poisoned: false,
              sessions: new Set(),
              inflight: new Set(),
              watchStops: new Set(),
            });
            return { ...target };
          }
          await Bun.sleep(20);
        }
        fail();
      } catch {
        if (created.targetId)
          await transport
            .call("Target.closeTarget", { targetId: created.targetId })
            .catch(() => {});
        fail();
      } finally {
        unsubscribe?.();
        if (sessionId) await detach(sessionId).catch(() => {});
        creatingTargets.delete(key);
        invalidatedCreations.delete(key);
      }
    };
    const fillError = (code: string) => ({ ok: false, error: { code } });
    const same = (left: unknown, right: unknown) =>
      Buffer.from(metadataBytes(left)).equals(Buffer.from(metadataBytes(right)));
    const refreshTarget = async (record: ManagedTarget): Promise<FillTarget> => {
      const deadline = performance.now() + 1000;
      const expression = `(async()=>{try{const frame=await chrome.webNavigation.getFrame({tabId:${record.target.tab_id},frameId:${record.target.frame_id}});return frame?{ok:true,target:{tab_id:${record.target.tab_id},frame_id:${record.target.frame_id},document_id:frame.documentId,origin:new URL(frame.url).origin}}:{ok:false};}catch{return {ok:false};}})()`;
      for (;;) {
        let current: { ok?: unknown; target?: Record<string, unknown> } | undefined;
        try {
          current = await workerMetadata(expression);
        } catch {
          current = undefined;
        }
        const target = current?.target;
        const origin = target?.origin;
        if (
          current?.ok === true &&
          target?.tab_id === record.target.tab_id &&
          target?.frame_id === record.target.frame_id &&
          origin === record.target.origin &&
          identifier(target?.document_id)
        ) {
          exact(current, ["ok", "target"]);
          exact(target, ["tab_id", "frame_id", "document_id", "origin"]);
          record.target = Object.freeze({ ...target }) as unknown as FillTarget;
          return { ...record.target };
        }
        const transient =
          performance.now() < deadline &&
          (current?.ok !== true ||
            origin === "null" ||
            (typeof origin === "string" && origin.startsWith("about:")));
        if (!transient) fail();
        await Bun.sleep(25);
      }
    };
    const requestTargetAdmission = async (
      command: Record<string, unknown>,
      active: () => boolean,
    ): Promise<() => string | null> => {
      const context = checkedContext(command.context),
        key = contextKey(context);
      const record = targets.get(key);
      const unavailable = () =>
        !active() ||
        stopped ||
        epoch !== context.receiver_epoch ||
        !record ||
        targets.get(key) !== record ||
        record.closed ||
        record.poisoned;
      const withheld = () =>
        record &&
        (record.activeOperation ||
          record.tainted ||
          record.genericClosed ||
          record.observationClosed);
      if (unavailable()) return () => "FEATURE_UNAVAILABLE";
      if (withheld()) return () => "FILL_IN_PROGRESS";
      if (typeof command.website !== "string") return () => "INVALID_ARGUMENT";
      const origin = normalizeHttpsOrigin(command.website);
      if (!origin.ok) return () => origin.code;
      try {
        await refreshTarget(record!);
      } catch {
        return () => "FEATURE_UNAVAILABLE";
      }
      // The caller runs this synchronously after its final await. Cancellation,
      // target retirement or a new fill may win even after this helper resolves.
      return () => {
        if (unavailable()) return "FEATURE_UNAVAILABLE";
        if (withheld()) return "FILL_IN_PROGRESS";
        return origin.origin === record!.target.origin ? null : "HOST_MISMATCH";
      };
    };
    const destroyTarget = async (record: ManagedTarget) => {
      record.observationClosed = true;
      record.genericClosed = true;
      if (record.closed) return true;
      await transport.call("Target.closeTarget", { targetId: record.targetId }).catch(() => {});
      const deadline = performance.now() + 1000;
      try {
        // Close acknowledgment can precede tab removal; confirm absence within the existing command budget.
        while (!stopped && performance.now() < deadline) {
          const status = await workerMetadata(
            `(async()=>({exists:(await chrome.tabs.query({})).some(tab=>tab.id===${record.target.tab_id})}))()`,
            Math.max(1, Math.ceil(deadline - performance.now())),
          );
          exact(status, ["exists"]);
          if (status.exists === false) {
            record.closed = true;
            return true;
          }
          if (status.exists !== true) fail();
          await Bun.sleep(Math.max(0, Math.min(20, deadline - performance.now())));
        }
      } catch {
        /* An uncertain close keeps all observation and input admission withheld. */
      }
      record.poisoned = true;
      return false;
    };
    const retirePage = async (record: ManagedTarget, session: string) => {
      const prior = retiringSessions.get(session);
      if (prior) return prior;
      const work = (async () => {
        // Only these domains admit event streams. DOM/AX observations are one-shot
        // requests and their complete responses are drained before this detach.
        for (const domain of ["Runtime", "Page"])
          await transport.call(domain + ".disable", {}, session);
        await transport.call("Target.detachFromTarget", { sessionId: session });
        record.sessions.delete(session);
      })();
      retiringSessions.set(session, work);
      try {
        await work;
      } finally {
        retiringSessions.delete(session);
      }
    };
    const controlRecord = (context: FillContext) =>
      targets.get(contextKey(checkedContext(context)));
    const controlWithheld = (record: ManagedTarget | undefined) =>
      !record ||
      record.closed ||
      record.poisoned ||
      record.genericClosed ||
      record.observationClosed ||
      record.tainted;
    const withPage = async (
      record: ManagedTarget,
      work: (session: string) => Promise<Record<string, unknown>>,
    ) => {
      if (controlWithheld(record)) return fillError("FILL_IN_PROGRESS");
      const promise = (async () => {
        const attached = await transport.call("Target.attachToTarget", {
          targetId: record.targetId,
          flatten: true,
        });
        if (typeof attached.sessionId !== "string") fail();
        record.sessions.add(attached.sessionId);
        try {
          return await work(attached.sessionId);
        } finally {
          await retirePage(record, attached.sessionId);
        }
      })();
      record.inflight.add(promise);
      try {
        return await promise;
      } catch {
        record.poisoned = true;
        record.observationClosed = true;
        record.genericClosed = true;
        return fillError("FEATURE_UNAVAILABLE");
      } finally {
        record.inflight.delete(promise);
      }
    };
    const observe = async (input: {
      context: FillContext;
      kind: "dom" | "screenshot" | "accessibility";
    }) => {
      exact(input, ["context", "kind"]);
      const record = controlRecord(input.context);
      if (controlWithheld(record)) return fillError("FILL_IN_PROGRESS");
      if (!["dom", "screenshot", "accessibility"].includes(input.kind)) fail();
      return withPage(record!, async (session) => {
        if (input.kind === "screenshot") {
          const result = await transport.call(
            "Page.captureScreenshot",
            { format: "png", captureBeyondViewport: false },
            session,
          );
          if (typeof result.data !== "string" || result.data.length > 1000000) fail();
          return { ok: true, kind: input.kind, data: result.data };
        }
        if (input.kind === "accessibility") {
          const result = await transport.call("Accessibility.getFullAXTree", {}, session);
          if (!Array.isArray(result.nodes) || result.nodes.length > 10000) fail();
          return { ok: true, kind: input.kind, value: result.nodes };
        }
        const result = await transport.call(
          "Runtime.evaluate",
          {
            expression:
              "/* GBB_BROKER_DOM_SNAPSHOT */ JSON.stringify({html:document.documentElement.outerHTML,inputs:Array.from(document.querySelectorAll('input'),input=>({type:input.type,value:input.value}))})",
            returnByValue: true,
            awaitPromise: true,
          },
          session,
        );
        if (
          result.exceptionDetails ||
          typeof result.result?.value !== "string" ||
          result.result.value.length > 1000000
        )
          fail();
        return { ok: true, kind: input.kind, value: result.result.value };
      });
    };
    const act = async (input: {
      context: FillContext;
      action: { kind: "click"; x: number; y: number } | { kind: "navigate"; url: string };
    }) => {
      exact(input, ["context", "action"]);
      const record = controlRecord(input.context);
      if (controlWithheld(record)) return fillError("FILL_IN_PROGRESS");
      if (input.action?.kind === "click") {
        exact(input.action, ["kind", "x", "y"]);
        if (
          ![input.action.x, input.action.y].every(
            (value) =>
              typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 100000,
          )
        )
          fail();
      } else if (input.action?.kind === "navigate") {
        exact(input.action, ["kind", "url"]);
        const origin =
          typeof input.action.url === "string" && input.action.url.length <= 2048
            ? normalizeHttpsOrigin(input.action.url)
            : null;
        if (!origin?.ok || origin.origin !== record!.target.origin)
          return fillError("HOST_MISMATCH");
      } else fail();
      return withPage(record!, async (session) => {
        if (input.action.kind === "click") {
          for (const type of ["mousePressed", "mouseReleased"])
            await transport.call(
              "Input.dispatchMouseEvent",
              {
                type,
                x: input.action.x,
                y: input.action.y,
                button: "left",
                clickCount: 1,
              },
              session,
            );
        } else {
          await transport.call("Page.navigate", { url: input.action.url }, session);
          await refreshTarget(record!);
        }
        return { ok: true };
      });
    };
    const watchEvents = async (
      input: { context: FillContext },
      listener: (event: { kind: "console" | "navigation" }) => void,
    ) => {
      exact(input, ["context"]);
      const record = controlRecord(input.context);
      if (controlWithheld(record) || !transport.onEvent) fail();
      let session = "",
        unsubscribe: (() => void) | undefined;
      const setup = (async () => {
        const attached = await transport.call("Target.attachToTarget", {
          targetId: record!.targetId,
          flatten: true,
        });
        session = attached.sessionId;
        if (typeof session !== "string") fail();
        record!.sessions.add(session);
        unsubscribe = transport.onEvent!((event) => {
          if (event.sessionId !== session || controlWithheld(record)) return;
          if (event.method === "Runtime.consoleAPICalled") listener({ kind: "console" });
          if (event.method === "Page.frameNavigated") listener({ kind: "navigation" });
        });
        record!.watchStops.add(unsubscribe);
        await transport.call("Runtime.enable", {}, session);
        await transport.call("Page.enable", {}, session);
      })();
      record!.inflight.add(setup);
      try {
        await setup;
      } catch {
        record!.poisoned = true;
        record!.genericClosed = true;
        record!.observationClosed = true;
        fail();
      } finally {
        record!.inflight.delete(setup);
      }
      return {
        stop: async () => {
          unsubscribe?.();
          if (unsubscribe) record!.watchStops.delete(unsubscribe);
          if (record!.sessions.has(session))
            await retirePage(record!, session).catch(() => {
              record!.poisoned = true;
            });
        },
      };
    };
    const fillCommand = async (
      command: Record<string, unknown>,
      active: () => boolean,
    ): Promise<Record<string, unknown>> => {
      const operation = command.operation;
      if (!verifiedArtifact.fill) return fillError("FEATURE_UNAVAILABLE");
      if (operation === "acquireFill") {
        const context = checkedContext(command.context),
          record = targets.get(contextKey(context));
        if (!record || record.closed || record.poisoned) return fillError("FEATURE_UNAVAILABLE");
        if (!uuid(command.operation_id) || typeof command.site !== "string") fail();
        const site = normalizeHttpsOrigin(command.site);
        if (!site.ok || site.origin !== record.target.origin) return fillError("HOST_MISMATCH");
        if (record.activeOperation || fillOperations.has(command.operation_id))
          return fillError("FILL_IN_PROGRESS");
        if (fillOperations.size >= 4096) return fillError("RATE_LIMITED");
        record.activeOperation = command.operation_id;
        record.genericClosed = true;
        record.observationClosed = true;
        const entry: HostFillOperation = {
          context,
          target: record,
          operation_id: command.operation_id,
          dispatched: false,
          released: false,
        };
        fillOperations.set(command.operation_id, entry);
        try {
          let settled = false;
          await Promise.race([
            Promise.allSettled([...record.inflight]).then(() => {
              settled = true;
            }),
            Bun.sleep(4500),
          ]);
          if (!settled || record.poisoned || !active()) throw new Error("FILL_BARRIER_UNAVAILABLE");
          for (const stop of record.watchStops) stop();
          record.watchStops.clear();
          for (const session of [...record.sessions]) await retirePage(record, session);
          const target = await refreshTarget(record);
          if (!active() || record.poisoned || record.closed)
            throw new Error("FILL_BARRIER_UNAVAILABLE");
          return { ok: true, target };
        } catch {
          record.poisoned = true;
          await destroyTarget(record);
          return fillError("FEATURE_UNAVAILABLE");
        }
      }
      let prepared: SignedPreparedFill | undefined, binding: FillBinding | undefined;
      if (operation === "prepareFill") binding = parseFillBinding(command.binding);
      if (operation === "fillGrantedLogin") prepared = parsePreparedFill(command.prepared);
      const operationId =
        binding?.operation_id ?? prepared?.body.operation_id ?? command.operation_id;
      if (!uuid(operationId)) fail();
      const entry = fillOperations.get(operationId);
      if (
        !entry ||
        (entry.released && operation !== "releaseFill" && operation !== "cleanupFill") ||
        !same(entry.context, binding?.context ?? prepared?.body.context ?? command.context)
      )
        return fillError("GRANT_GONE");
      const record = entry.target;
      if (operation === "prepareFill") {
        checkedContext(binding!.context);
        if (
          !same(binding!.target, record.target) ||
          record.activeOperation !== operationId ||
          record.closed ||
          record.poisoned
        )
          return fillError("HOST_MISMATCH");
        if (
          record.continuation &&
          (binding!.previous_operation_id !== record.continuation.operation_id ||
            binding!.entry_id !== record.continuation.entry_id)
        )
          return fillError("GRANT_GONE");
        if (!record.continuation && binding!.previous_operation_id !== null)
          return fillError("GRANT_GONE");
        if (entry.prepared) return { ok: true, prepared: entry.prepared };
        if (!active()) return fillError("FEATURE_UNAVAILABLE");
        const raw = await transport.dispatch(worker.sessionId, {
          operation,
          binding,
        });
        if (raw?.ok !== true) return metadata(raw, String(operation), epoch, command, true);
        const answer = parsePreparedFill(raw.prepared);
        const { stage: _stage, fields: _fields, ...intent } = answer.body;
        if (!same(intent, binding) || !active()) fail();
        entry.prepared = answer;
        return { ok: true, prepared: answer };
      }
      if (operation === "fillGrantedLogin") {
        checkedContext(prepared!.body.context);
        if (
          !entry.prepared ||
          !same(entry.prepared, prepared) ||
          record.closed ||
          record.poisoned ||
          record.activeOperation !== operationId
        )
          return fillError("GRANT_GONE");
        if (entry.receipt) return { ok: true, receipt: entry.receipt };
        if (entry.dispatched) return fillError("FILL_IN_PROGRESS");
        const permit = parseFillPermit(command.permit);
        if (
          permit.body.operation_id !== operationId ||
          permit.body.intent_sha256 !== fillIntentDigest(prepared!.body) ||
          !active()
        )
          fail();
        entry.dispatched = true;
        entry.taintedBefore = record.tainted === true;
        record.tainted = true;
        const raw = await transport.dispatch(worker.sessionId, {
          operation,
          prepared,
          permit,
        });
        if (raw?.ok !== true) return metadata(raw, String(operation), epoch, command, true);
        const receipt = parseFillReceipt(raw.receipt);
        if (
          receipt.body.operation_id !== operationId ||
          receipt.body.intent_sha256 !== fillIntentDigest(prepared!.body)
        )
          fail();
        entry.receipt = receipt;
        if (receipt.body.effect === "none" && record.activeOperation === operationId)
          record.tainted = entry.taintedBefore;
        return { ok: true, receipt };
      }
      if (operation === "releaseFill" || operation === "cleanupFill") {
        if (operation === "releaseFill" && entry.releaseResult) return { ...entry.releaseResult };
        if (operation === "releaseFill" && entry.releasePromise) return entry.releasePromise;
        const cleanup = async () => {
          // A completed older operation cannot clear fields or disturb a later operation.
          if (entry.released && entry.releaseResult?.quarantined !== true) return;
          const raw = await transport.dispatch(worker.sessionId, {
            operation: "cleanupFill",
            context: entry.context,
            operation_id: operationId,
          });
          if (raw?.ok === true && raw.receipt) {
            const receipt = parseFillReceipt(raw.receipt);
            if (
              !entry.prepared ||
              receipt.body.operation_id !== operationId ||
              receipt.body.intent_sha256 !== fillIntentDigest(entry.prepared.body)
            )
              fail();
            entry.receipt = receipt;
            if (
              receipt.body.effect === "none" &&
              entry.taintedBefore !== undefined &&
              record.activeOperation === operationId
            )
              record.tainted = entry.taintedBefore;
          }
        };
        if (operation === "cleanupFill") {
          await cleanup().catch(() => {
            record.poisoned = true;
          });
          return entry.receipt
            ? {
                ok: true,
                cleanup: entry.receipt.body.cleanup,
                receipt: entry.receipt,
              }
            : fillError("GRANT_GONE");
        }
        entry.releasePromise = (async () => {
          if (record.activeOperation !== operationId) return fillError("GRANT_GONE");
          await cleanup().catch(() => {
            record.poisoned = true;
          });
          const finish = (result: Record<string, unknown>) => {
            entry.releaseResult = Object.freeze({ ...result });
            entry.released = true;
            if (record.activeOperation === operationId) delete record.activeOperation;
            return { ...result };
          };
          if (record.closed)
            return finish({
              ok: true,
              control_safe: true,
              quarantined: false,
              target_destroyed: true,
            });
          const receipt = entry.receipt?.body;
          // Only a receiver-authenticated no-effect receipt can undo the conservative dispatch taint.
          if (receipt?.effect === "none" && !record.poisoned) {
            record.continuation = {
              operation_id: operationId,
              entry_id: entry.prepared!.body.entry_id,
            };
            if (!record.tainted) {
              record.observationClosed = false;
              record.genericClosed = false;
            }
            return finish({
              ok: true,
              control_safe: true,
              quarantined: false,
              ...(record.tainted ? { continuation_pending: true } : {}),
            });
          }
          if (
            receipt?.continuation === "password" &&
            receipt.error_code === null &&
            ["cleared", "document_destroyed"].includes(receipt.cleanup) &&
            !record.poisoned
          ) {
            record.continuation = {
              operation_id: operationId,
              entry_id: entry.prepared!.body.entry_id,
            };
            return finish({
              ok: true,
              control_safe: true,
              quarantined: false,
              continuation_pending: true,
            });
          }
          if (!entry.dispatched && !record.tainted && !record.poisoned) {
            record.observationClosed = false;
            record.genericClosed = false;
            return finish({ ok: true, control_safe: true, quarantined: false });
          }
          const destroyed = await destroyTarget(record);
          return finish({
            ok: true,
            control_safe: destroyed,
            quarantined: !destroyed,
            ...(destroyed ? { target_destroyed: true } : {}),
          });
        })();
        return entry.releasePromise;
      }
      return fillError("FEATURE_UNAVAILABLE");
    };
    server = Bun.serve({
      unix: socket,
      maxRequestBodySize: MAX_BYTES * 2,
      error() {
        return rejection(500);
      },
      async fetch(request) {
        const authorization = request.headers.get("authorization") ?? "";
        const expected = "Bearer " + token;
        if (
          Buffer.byteLength(authorization) !== Buffer.byteLength(expected) ||
          !timingSafeEqual(Buffer.from(authorization), Buffer.from(expected))
        )
          return rejection(401);
        if (stopped || request.method !== "POST" || new URL(request.url).pathname !== "/command")
          return rejection(404);
        if (pending >= 16) return rejection(429, "RATE_LIMITED");
        pending++;
        let cleanupReader: (() => Promise<void>) | undefined;
        let timer: ReturnType<typeof setTimeout> | undefined;
        let active = true;
        try {
          const work = (async () => {
            const bodyReader = request.body?.getReader();
            if (!bodyReader) fail();
            cleanupReader = async () => {
              await bodyReader.cancel().catch(() => {});
              bodyReader.releaseLock();
            };
            const chunks: Uint8Array[] = [];
            let length = 0;
            while (true) {
              const { done, value } = await bodyReader.read();
              if (done) break;
              length += value.byteLength;
              if (length > MAX_BYTES) return rejection(413);
              chunks.push(value);
            }
            if (!active) return rejection(503);
            const bytes = new Uint8Array(length);
            let offset = 0;
            for (const chunk of chunks) {
              bytes.set(chunk, offset);
              offset += chunk.byteLength;
            }
            const envelope = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
            exact(envelope, ["host_instance_id", "command"]);
            if (envelope.host_instance_id !== host_instance_id) return rejection(403);
            const command = envelope.command as Record<string, unknown>;
            if (
              !command ||
              typeof command !== "object" ||
              Array.isArray(command) ||
              typeof command.operation !== "string" ||
              !Object.hasOwn(fields, command.operation)
            )
              return rejection(403);
            const operation = command.operation as string;
            exact(command, fields[operation]!);
            if (command.context !== undefined) {
              exact(command.context, [
                "user_id",
                "connection_id",
                "conversation_id",
                "agent_id",
                "browser_id",
                "receiver_epoch",
              ]);
              checkBinding(command.context);
              for (const name of ["conversation_id", "agent_id", "browser_id"])
                if (!identifier(command.context[name])) fail();
            }
            if (operation === "revokeSession") checkBinding(command);
            if (operation === "beginBootstrap") {
              exact(command.capsule, ["body", "signature"]);
              checkBinding(command.capsule.body);
              exact(command.lease, ["body", "signature"]);
              checkBinding(command.lease.body);
            }
            if (operation === "renewLease") {
              exact(command.lease, ["body", "signature"]);
              checkBinding(command.lease.body);
            }
            if (operation === "ackCheckpoint") {
              exact(command.ack, ["body", "signature"]);
              checkBinding(command.ack.body, false);
            }
            if (operation === "exportCheckpoint" && !epoch) return rejection(403);
            if (
              command.entry_id !== undefined &&
              (typeof command.entry_id !== "string" ||
                !isValidPrefixedId("grant", command.entry_id))
            )
              return rejection(403);
            if (
              ["beginRequest", "startDiscovery", "beginManagedRequest"].includes(operation) &&
              !uuid(command.host_intent_id)
            )
              return rejection(403);
            if (operation === "startDiscovery" || operation === "beginManagedRequest") {
              if (
                !Number.isSafeInteger(command.policy_revision) ||
                Number(command.policy_revision) < 1
              )
                fail();
              if (operation === "startDiscovery") {
                const input = validateSearchBitwardenItemsInput(command.input);
                if (
                  !input.ok ||
                  (input.value.connection_id && input.value.connection_id !== options.connection_id)
                )
                  fail();
              } else {
                const origin =
                  typeof command.website === "string" && normalizeHttpsOrigin(command.website);
                if (
                  !origin ||
                  !origin.ok ||
                  origin.origin !== command.website ||
                  typeof command.item_ref !== "string" ||
                  !isValidPrefixedId("itemRef", command.item_ref)
                )
                  fail();
              }
            }
            if (operation === "pollDiscovery" || operation === "answerDiscoveryAuthorization") {
              if (!uuid(command.operation_id)) fail();
              if (operation === "answerDiscoveryAuthorization") {
                const value = command.authorization;
                if (value && typeof value === "object" && Object.hasOwn(value, "denied")) {
                  exact(value, ["denied"]);
                  if (
                    !["FEATURE_DISABLED", "FEATURE_UNAVAILABLE", "RATE_LIMITED"].includes(
                      String(value.denied),
                    )
                  )
                    fail();
                } else {
                  const authorization = parseDiscoveryAuthorizationEnvelope(value);
                  discoveryBinding(authorization.body, command, epoch, options.authorityId);
                }
              }
            }
            if (!active) return rejection(503);
            if (
              verifiedArtifact.fill &&
              ["beginRequest", "beginManagedRequest"].includes(operation)
            ) {
              const admission = await requestTargetAdmission(command, () => active);
              const code = admission();
              if (code) return Response.json(fillError(code));
            }
            if (
              [
                "acquireFill",
                "prepareFill",
                "fillGrantedLogin",
                "releaseFill",
                "cleanupFill",
              ].includes(operation)
            )
              return Response.json(await fillCommand(command, () => active));
            let discarded: Promise<unknown> | undefined;
            if (operation === "cancelSubcontext" || operation === "revokeSession") {
              const keys =
                operation === "cancelSubcontext"
                  ? [contextKey(command.context as FillContext)]
                  : [...new Set([...targets.keys(), ...creatingTargets])];
              const affected: ManagedTarget[] = [];
              for (const key of keys) {
                if (creatingTargets.has(key)) invalidatedCreations.add(key);
                const record = targets.get(key);
                if (!record) continue;
                record.genericClosed = true;
                record.observationClosed = true;
                record.poisoned = true;
                for (const stop of record.watchStops) stop();
                record.watchStops.clear();
                affected.push(record);
              }
              // Terminal fences do not wait behind a long fill or observer. Closing
              // the owned target also genuinely cancels its renderer/CDP work.
              discarded = Promise.allSettled(affected.map((record) => destroyTarget(record)));
              if (operation === "revokeSession") {
                epoch = undefined;
                prepared = undefined;
              }
            }
            const raw = await transport.dispatch(worker.sessionId, command);
            await discarded;
            if (!active) return rejection(503);
            const result = metadata(
              raw,
              operation,
              epoch,
              command,
              verifiedArtifact.fill,
              options.authorityId,
            );
            if (operation === "revokeSession" && result.ok === true) {
              epoch = undefined;
              prepared = undefined;
            }
            if (operation === "getCapabilities" || operation === "ackCheckpoint")
              Object.assign(result, {
                artifact_sha256: options.expectedArtifactSha256,
                host_instance_id,
                peer_credentials_verified: false,
              });
            return Response.json(result);
          })();
          return await Promise.race([
            work.catch(() => rejection(403)),
            new Promise<Response>((resolve) => {
              timer = setTimeout(() => resolve(rejection(503)), 6000);
            }),
          ]);
        } finally {
          active = false;
          clearTimeout(timer);
          await cleanupReader?.();
          pending--;
        }
      },
    });
    await chmod(socket, 0o600);
    return {
      management: {
        createFillTarget,
        observe,
        act,
        watchEvents,
        prepareEnrollment(): Promise<ReceiverEnrollmentOffer> {
          if (preparing) return preparing;
          preparing = (async () => {
            if (stopped) fail();
            // Only the independently trusted management object may discover/rebind a replacement worker.
            worker = await transport.worker();
            if (prepared) {
              const capabilities = await transport.dispatch(worker.sessionId, {
                operation: "getCapabilities",
              });
              if (stopped) fail();
              if (capabilities?.receiver_epoch === prepared.receiver_epoch) return { ...prepared };
              prepared = undefined;
              epoch = undefined;
            }
            const raw = await transport.dispatch(worker.sessionId, {
              operation: "prepareEnrollment",
              profile: "local-sealed-v1",
              user_id: options.user_id,
              connection_id: options.connection_id,
            });
            if (stopped) fail();
            exact(raw, ["ok", "offer"]);
            if (raw.ok !== true) fail();
            const offer = raw.offer;
            exact(offer, [
              "version",
              "profile",
              "user_id",
              "connection_id",
              "receiver_epoch",
              "recipient_public_key",
              "recipient_key_hash",
              "nonce",
              "build_id",
            ]);
            if (
              offer.version !== 1 ||
              offer.profile !== "local-sealed-v1" ||
              offer.user_id !== options.user_id ||
              offer.connection_id !== options.connection_id ||
              !uuid(offer.receiver_epoch) ||
              !uuid(offer.nonce) ||
              !hex(offer.recipient_key_hash) ||
              typeof offer.recipient_public_key !== "string" ||
              digest(Buffer.from(offer.recipient_public_key, "base64")) !==
                offer.recipient_key_hash ||
              !identifier(offer.build_id)
            )
              fail();
            epoch = offer.receiver_epoch;
            prepared = offer as unknown as ReceiverEnrollmentOffer;
            return offer as unknown as ReceiverEnrollmentOffer;
          })().finally(() => {
            preparing = undefined;
          });
          return preparing;
        },
        stop,
      },
      connection: { socket, token, host_instance_id },
    };
  } catch {
    await server?.stop(true);
    await browser?.stop();
    if (server) await rm(socket, { force: true });
    return fail();
  }
}
