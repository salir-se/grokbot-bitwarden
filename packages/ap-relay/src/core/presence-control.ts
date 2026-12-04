import type { RelayEnv } from "../durable-objects.ts";
import {
  type GuardCheckInput,
  type GuardErrorCode,
  type GuardOutcomeInput,
  type GuardPolicyInput,
  isValidGuardCheckInput,
  isValidGuardOutcomeInput,
  isValidGuardPolicyInput,
  type QuietHoursConfig,
  type RequestIntent,
} from "./request-guard.ts";

export const PRESENCE_LEASE_MS = 90_000;
export const MAX_CONTROL_BODY_BYTES = 8_192;
export const HEX = /^[0-9a-f]{64}$/;
const SIGNATURE_RE = /^[A-Za-z0-9+/]{86}==$/;
const CONTROLLER_ID_RE = /^[a-zA-Z0-9_-]{1,64}$/;
const CONNECTION_ID_RE = /^bwc_[0-9A-HJKMNP-TV-Z]{26}$/;
const TOKEN_ID_RE = /^[a-zA-Z0-9_-]{16,128}$/;

export interface PresenceCommand {
  version: 1;
  action: "register" | "revoke";
  controller_id: string;
  user_id: string;
  connection_id: string;
  receiver: string;
  peer: string;
  epoch: string;
  relay_session: string;
  generation: number;
  issued_at: number;
  expires_at: number;
  nonce: string;
  audience: string;
}

export interface GuardCommandBase {
  version: 1;
  controller_id: string;
  user_id: string;
  connection_id: string;
  issued_at: number;
  nonce: string;
  audience: string;
}

export interface GuardCheckCommand extends GuardCommandBase {
  action: "guard_check";
  request_id: string;
  idempotency_key?: string;
  scope?: string;
  intent: RequestIntent;
}

export interface GuardOutcomeCommand extends GuardCommandBase {
  action: "guard_outcome";
  request_id: string;
  outcome: "approved" | "denied" | "dropped";
  scope?: string;
  idempotency_key?: string;
  error_code?: GuardErrorCode;
  message?: string;
  retry_after_s?: number;
}

export interface GuardPolicyCommand extends GuardCommandBase {
  action: "guard_policy";
  killSwitch?: { active: boolean; reason?: string | null };
  quietHours?: QuietHoursConfig;
}

export interface GuardDiagnosticsCommand extends GuardCommandBase {
  action: "guard_diagnostics";
}

export type GuardCommand =
  GuardCheckCommand | GuardOutcomeCommand | GuardPolicyCommand | GuardDiagnosticsCommand;

export type ControlCommand = PresenceCommand | GuardCommand;

export const internalRequest = (path: string, value: unknown) =>
  new Request(`https://relay.internal${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(value),
  });
export const peerStub = (env: RelayEnv, fingerprint: string) =>
  env.PEER_RELAY_DO.get(env.PEER_RELAY_DO.idFromName(fingerprint));
export const bindingStub = (env: RelayEnv, connection: string) =>
  env.PRESENCE_BINDING_DO?.get(env.PRESENCE_BINDING_DO.idFromName(connection));
export const digestHex = async (value: Uint8Array<ArrayBuffer>) =>
  Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", value)), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");

function parsePresenceCommand(value: Record<string, unknown>, now: number): PresenceCommand | null {
  const c = value as unknown as PresenceCommand;
  const fields = [
    "version",
    "action",
    "controller_id",
    "user_id",
    "connection_id",
    "receiver",
    "peer",
    "epoch",
    "relay_session",
    "generation",
    "issued_at",
    "expires_at",
    "nonce",
    "audience",
  ];
  if (Object.keys(c).length !== fields.length || Object.keys(c).some((k) => !fields.includes(k)))
    return null;
  if (
    [
      "action",
      "controller_id",
      "user_id",
      "connection_id",
      "receiver",
      "peer",
      "epoch",
      "relay_session",
      "nonce",
      "audience",
    ].some((field) => typeof value[field] !== "string")
  )
    return null;
  if (
    c.version !== 1 ||
    !["register", "revoke"].includes(c.action) ||
    !CONTROLLER_ID_RE.test(c.controller_id) ||
    typeof c.user_id !== "string" ||
    !c.user_id ||
    c.user_id.length > 256 ||
    !CONNECTION_ID_RE.test(c.connection_id) ||
    ![c.receiver, c.peer, c.relay_session].every((v) => typeof v === "string" && HEX.test(v)) ||
    !TOKEN_ID_RE.test(c.epoch) ||
    !TOKEN_ID_RE.test(c.nonce) ||
    !Number.isSafeInteger(c.generation) ||
    c.generation < 1 ||
    !Number.isSafeInteger(c.issued_at) ||
    Math.abs(c.issued_at - now) > 30_000 ||
    !Number.isSafeInteger(c.expires_at) ||
    c.expires_at <= now ||
    c.expires_at > now + PRESENCE_LEASE_MS
  )
    return null;
  return c;
}

function parseGuardCommand(value: Record<string, unknown>, now: number): GuardCommand | null {
  if (
    value.version !== 1 ||
    typeof value.action !== "string" ||
    typeof value.controller_id !== "string" ||
    !CONTROLLER_ID_RE.test(value.controller_id) ||
    typeof value.user_id !== "string" ||
    !value.user_id ||
    value.user_id.length > 256 ||
    typeof value.connection_id !== "string" ||
    !CONNECTION_ID_RE.test(value.connection_id) ||
    typeof value.issued_at !== "number" ||
    !Number.isSafeInteger(value.issued_at) ||
    Math.abs(value.issued_at - now) > 30_000 ||
    typeof value.nonce !== "string" ||
    !TOKEN_ID_RE.test(value.nonce) ||
    typeof value.audience !== "string"
  ) {
    return null;
  }

  const baseKeys = new Set([
    "version",
    "action",
    "controller_id",
    "user_id",
    "connection_id",
    "issued_at",
    "nonce",
    "audience",
  ]);
  const payload: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(value)) {
    if (!baseKeys.has(key)) {
      payload[key] = val;
    }
  }

  if (value.action === "guard_check") {
    if (!isValidGuardCheckInput(payload)) return null;
    if (
      payload.intent.user_id !== value.user_id ||
      payload.intent.connection_id !== value.connection_id
    ) {
      return null;
    }
    return value as unknown as GuardCheckCommand;
  }

  if (value.action === "guard_outcome") {
    if (!isValidGuardOutcomeInput(payload)) return null;
    return value as unknown as GuardOutcomeCommand;
  }

  if (value.action === "guard_policy") {
    if (!isValidGuardPolicyInput(payload)) return null;
    return value as unknown as GuardPolicyCommand;
  }

  if (value.action === "guard_diagnostics") {
    if (Object.keys(payload).length !== 0) return null;
    return value as unknown as GuardDiagnosticsCommand;
  }

  return null;
}

function parseCommand(value: unknown, now: number): ControlCommand | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  if (record.action === "register" || record.action === "revoke") {
    return parsePresenceCommand(record, now);
  }
  if (
    record.action === "guard_check" ||
    record.action === "guard_outcome" ||
    record.action === "guard_policy" ||
    record.action === "guard_diagnostics"
  ) {
    return parseGuardCommand(record, now);
  }
  return null;
}

function toGuardInternalRequest(command: GuardCommand): Request {
  switch (command.action) {
    case "guard_check": {
      const payload: GuardCheckInput = {
        request_id: command.request_id,
        ...(command.idempotency_key !== undefined
          ? { idempotency_key: command.idempotency_key }
          : {}),
        ...(command.scope !== undefined ? { scope: command.scope } : {}),
        intent: command.intent,
      };
      return internalRequest("/guard/check", payload);
    }
    case "guard_outcome": {
      const payload: GuardOutcomeInput = {
        request_id: command.request_id,
        outcome: command.outcome,
        ...(command.scope !== undefined ? { scope: command.scope } : {}),
        ...(command.idempotency_key !== undefined
          ? { idempotency_key: command.idempotency_key }
          : {}),
        ...(command.error_code !== undefined ? { error_code: command.error_code } : {}),
        ...(command.message !== undefined ? { message: command.message } : {}),
        ...(command.retry_after_s !== undefined ? { retry_after_s: command.retry_after_s } : {}),
      };
      return internalRequest("/guard/outcome", payload);
    }
    case "guard_policy": {
      const payload: GuardPolicyInput = {
        user_id: command.user_id,
        ...(command.killSwitch !== undefined ? { killSwitch: command.killSwitch } : {}),
        ...(command.quietHours !== undefined ? { quietHours: command.quietHours } : {}),
      };
      return internalRequest("/guard/policy", payload);
    }
    case "guard_diagnostics":
      return internalRequest("/guard/diagnostics", {});
  }
}

/** Public control ingress: runtime certificate provenance AND a configured controller signature are mandatory. */
export async function controlPresence(request: Request, env?: RelayEnv): Promise<Response> {
  const deny = () => new Response(null, { status: 403 });
  try {
    // 1. Method check
    if (request.method !== "POST") return new Response(null, { status: 405 });

    // 2. Runtime mTLS + presence bindings check
    const tls = (request as Request & { cf?: { tlsClientAuth?: Record<string, unknown> } }).cf
      ?.tlsClientAuth;
    if (
      !env?.PRESENCE_CONTROLLERS ||
      !env.PRESENCE_AUDIENCE ||
      !env.PRESENCE_AUDIENCE.startsWith("https://") ||
      !env.PRESENCE_BINDING_DO ||
      tls?.certPresented !== "1" ||
      tls.certVerified !== "SUCCESS" ||
      tls.certRevoked !== "0"
    )
      return deny();

    // 3. Content-Type base media type check
    if (
      request.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() !==
      "application/json"
    )
      return deny();

    // 4. Content-Length fast-reject BEFORE reading body
    const contentLength = request.headers.get("content-length");
    if (contentLength !== null) {
      if (!/^\d+$/.test(contentLength)) return deny();
      if (Number(contentLength) > MAX_CONTROL_BODY_BYTES)
        return new Response(null, { status: 413 });
    }

    // 5. x-relay-signature format check BEFORE reading body
    const signatureText = request.headers.get("x-relay-signature") ?? "";
    if (!SIGNATURE_RE.test(signatureText)) return deny();

    // 6. Stream body up to 8,192 bytes, parse, validate, verify Ed25519 signature, dispatch
    const reader = request.body?.getReader();
    if (!reader) return deny();
    const chunks: Uint8Array[] = [];
    let length = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        length += value.byteLength;
        if (length > MAX_CONTROL_BODY_BYTES) {
          await reader.cancel().catch(() => {});
          return new Response(null, { status: 413 });
        }
        chunks.push(value);
      }
    } finally {
      reader.releaseLock();
    }
    const bytes = new Uint8Array(length);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }
    const command = parseCommand(
      JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)),
      Date.now(),
    );
    if (
      !command ||
      command.audience !== env.PRESENCE_AUDIENCE ||
      new URL(request.url).origin !== env.PRESENCE_AUDIENCE
    )
      return deny();
    const roots = JSON.parse(env.PRESENCE_CONTROLLERS) as Record<
      string,
      { public_key: string; cert_sha256: string; users: string[] }
    >;
    const root = Object.hasOwn(roots, command.controller_id)
      ? roots[command.controller_id]
      : undefined;
    if (
      !root ||
      typeof root.public_key !== "string" ||
      typeof root.cert_sha256 !== "string" ||
      !HEX.test(root.cert_sha256) ||
      root.cert_sha256 !== tls.certFingerprintSHA256 ||
      !Array.isArray(root.users) ||
      !root.users.every((user) => typeof user === "string") ||
      !root.users.includes(command.user_id)
    )
      return deny();
    const publicKey = Uint8Array.from(atob(root.public_key), (c) => c.charCodeAt(0));
    if (publicKey.length !== 32) return deny();
    const signature = Uint8Array.from(atob(signatureText), (c) => c.charCodeAt(0));
    const key = await crypto.subtle.importKey("raw", publicKey, "Ed25519", false, ["verify"]);
    const transcript = new TextEncoder().encode(
      `POST\n/control/presence\n${env.PRESENCE_AUDIENCE}\n${await digestHex(bytes)}`,
    );
    if (!(await crypto.subtle.verify("Ed25519", key, signature, transcript))) return deny();
    const stub = bindingStub(env, command.connection_id)!;
    switch (command.action) {
      case "register":
      case "revoke":
        return await stub.fetch(internalRequest("/control", command));
      default:
        return await stub.fetch(toGuardInternalRequest(command));
    }
  } catch {
    return deny();
  }
}
