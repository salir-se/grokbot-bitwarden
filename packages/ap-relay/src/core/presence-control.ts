import type { RelayEnv } from "../durable-objects.ts";

export const PRESENCE_LEASE_MS = 90_000;
export const HEX = /^[0-9a-f]{64}$/;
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

function parseCommand(value: unknown, now: number): PresenceCommand | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const c = value as PresenceCommand;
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
    ].some((field) => typeof (value as Record<string, unknown>)[field] !== "string")
  )
    return null;
  if (
    c.version !== 1 ||
    !["register", "revoke"].includes(c.action) ||
    !/^[a-zA-Z0-9_-]{1,64}$/.test(c.controller_id) ||
    typeof c.user_id !== "string" ||
    !c.user_id ||
    c.user_id.length > 256 ||
    !/^bwc_[0-9A-HJKMNP-TV-Z]{26}$/.test(c.connection_id) ||
    ![c.receiver, c.peer, c.relay_session].every((v) => typeof v === "string" && HEX.test(v)) ||
    !/^[a-zA-Z0-9_-]{16,128}$/.test(c.epoch) ||
    !/^[a-zA-Z0-9_-]{16,128}$/.test(c.nonce) ||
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

/** Public control ingress: runtime certificate provenance AND a configured controller signature are mandatory. */
export async function controlPresence(request: Request, env?: RelayEnv): Promise<Response> {
  const deny = () => new Response(null, { status: 403 });
  try {
    if (request.method !== "POST") return new Response(null, { status: 405 });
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
    if (request.headers.get("content-type")?.split(";")[0] !== "application/json") return deny();
    const reader = request.body?.getReader();
    if (!reader) return deny();
    const chunks: Uint8Array[] = [];
    let length = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        length += value.byteLength;
        if (length > 8192) {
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
    const signatureText = request.headers.get("x-relay-signature") ?? "";
    if (publicKey.length !== 32 || !/^[A-Za-z0-9+/]{86}==$/.test(signatureText)) return deny();
    const signature = Uint8Array.from(atob(signatureText), (c) => c.charCodeAt(0));
    const key = await crypto.subtle.importKey("raw", publicKey, "Ed25519", false, ["verify"]);
    const transcript = new TextEncoder().encode(
      `POST\n/control/presence\n${env.PRESENCE_AUDIENCE}\n${await digestHex(bytes)}`,
    );
    if (!(await crypto.subtle.verify("Ed25519", key, signature, transcript))) return deny();
    return await bindingStub(env, command.connection_id)!.fetch(
      internalRequest("/control", command),
    );
  } catch {
    return deny();
  }
}
