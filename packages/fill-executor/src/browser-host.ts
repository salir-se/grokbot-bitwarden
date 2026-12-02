import { timingSafeEqual } from "node:crypto";
import { constants } from "node:fs";
import { chmod, lstat, open, rm } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";

import {
  ERROR_CODES,
  isCanonicalUuid as uuid,
  isValidPrefixedId,
  type ReceiverEnrollmentOffer,
} from "@salir/gbb-common";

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
  typeof value === "string" && /^[A-Za-z0-9_-]{1,80}$/.test(value);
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
  const worker = await privateFile(join(extension, "worker.js"), 10000000);
  if (digest(worker) !== expected) fail();
  const receipt = strictJson(await privateFile(join(extension, "build-receipt.json"), 8192));
  exact(receipt, ["profile", "authority_id", "production", "worker_sha256"]);
  if (
    receipt.profile !== "local-sealed-v1" ||
    receipt.authority_id !== authorityId ||
    receipt.production !== false ||
    receipt.worker_sha256 !== expected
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
  ]);
  // Independent privilege policy: a builder change cannot silently authorize broader browser powers.
  if (
    manifest.manifest_version !== 3 ||
    typeof manifest.name !== "string" ||
    manifest.name.length > 100 ||
    typeof manifest.version !== "string" ||
    !/^\d+\.\d+\.\d+$/.test(manifest.version) ||
    JSON.stringify(manifest.background) !==
      JSON.stringify({ service_worker: "worker.js", type: "module" }) ||
    JSON.stringify(manifest.host_permissions) !== JSON.stringify(["http://127.0.0.1/*"]) ||
    JSON.stringify(manifest.content_security_policy) !==
      JSON.stringify({
        extension_pages: "script-src 'self'; object-src 'none'; connect-src ws://127.0.0.1:*",
      })
  )
    fail();
}
const fields: Record<string, string[]> = {
  getCapabilities: ["operation"],
  beginBootstrap: ["operation", "capsule", "lease"],
  renewLease: ["operation", "lease"],
  exportCheckpoint: ["operation"],
  ackCheckpoint: ["operation", "ack"],
  beginRequest: ["operation", "context", "website", "entry_id", "host_intent_id"],
  getRequestStatus: ["operation", "context", "entry_id"],
  cancelSubcontext: ["operation", "context"],
  revokeSession: ["operation", "user_id", "connection_id", "receiver_epoch"],
  fillGrantedLogin: ["operation", "context", "entry_id"],
};
const terminalErrors: Record<string, readonly string[]> = {
  denied: ["APPROVAL_DENIED"],
  timed_out: ["APPROVAL_TIMEOUT"],
  not_found: ["CREDENTIAL_NOT_FOUND"],
  ambiguous: ["CREDENTIAL_AMBIGUOUS"],
  error: ["USER_CLIENT_LOCKED", "PROTOCOL_ERROR"],
};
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
    if (value.fresh_approval_verified || value.fill || value.discovery) fail();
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
  if (operation === "beginRequest" || operation === "getRequestStatus") {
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
    if (operation === "beginRequest") {
      if (value.receiver_epoch !== epoch) fail();
      result.receiver_epoch = epoch;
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
    await artifact(resolve(options.extension), options.expectedArtifactSha256, options.authorityId);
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
            if (operation === "beginRequest" && !uuid(command.host_intent_id))
              return rejection(403);
            if (!active) return rejection(503);
            const raw = await transport.dispatch(worker.sessionId, command);
            if (!active) return rejection(503);
            const result = metadata(raw, operation, epoch, command);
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
