import type {
  D1Database,
  DurableObjectId,
  DurableObjectState,
  KVNamespace,
  WebSocket as RelaySocket,
} from "@cloudflare/workers-types";

import {
  bindingStub,
  digestHex,
  internalRequest,
  type PresenceCommand,
} from "./core/presence-control.ts";
import { MAX_RELAY_ENVELOPE_BYTES, parseClientMessage, verifyIdentity } from "./core/protocol.ts";

export const MAX_CONNECTIONS_PER_FINGERPRINT = 5;
export const MAX_CONNECTIONS_PER_IP = 20;
export const AUTH_TIMEOUT_MS = 5_000;
export const MAX_PENDING_MESSAGES_PER_CONNECTION = 16;
// Provisional abuse defaults; application credential-request limits remain enforced by the provider.
export const MAX_CONNECTS_PER_MINUTE = 60;
export const MAX_MESSAGES_PER_IP_MINUTE = 600;
export const MAX_MESSAGES_PER_FINGERPRINT_MINUTE = 120;

interface RelayNamespace {
  idFromName(name: string): DurableObjectId;
  idFromString(id: string): DurableObjectId;
  newUniqueId(): DurableObjectId;
  get(id: DurableObjectId): { fetch(input: Request | string): Promise<Response> };
}

export interface RelayEnv {
  PEER_RELAY_DO: RelayNamespace;
  CONNECTION_GATEWAY_DO: RelayNamespace;
  APP_ENV?: string;
  PRESENCE_BINDING_DO?: RelayNamespace;
  PRESENCE_CONTROLLERS?: string;
  PRESENCE_AUDIENCE?: string;
  DB?: D1Database;
  STATUS_KV?: KVNamespace;
}

declare const WebSocketPair: { new (): { 0: RelaySocket; 1: RelaySocket } };
const HEX = /^[0-9a-f]{64}$/;
const request = (path: string, value: unknown) =>
  new Request(`https://relay.internal${path}`, {
    method: "POST",
    body: JSON.stringify(value),
    headers: { "content-type": "application/json" },
  });
const peer = (env: RelayEnv, fingerprint: string) =>
  env.PEER_RELAY_DO.get(env.PEER_RELAY_DO.idFromName(fingerprint));
const gateway = (env: RelayEnv, id: string) =>
  env.CONNECTION_GATEWAY_DO.get(env.CONNECTION_GATEWAY_DO.idFromString(id));
const hexBytes = (hex: string) =>
  Array.from({ length: 32 }, (_, index) =>
    Number.parseInt(hex.slice(index * 2, index * 2 + 2), 16),
  );
const byteHex = (bytes: number[]) =>
  bytes.map((byte) => byte.toString(16).padStart(2, "0")).join("");

interface Attachment {
  ip: string;
  challenge: number[];
  deadline: number;
  fingerprint: string | null;
  authenticated: boolean;
  closed: boolean;
  relaySession: string;
}

/** One hibernatable socket per connection; the verified fingerprint selects its coordinator after auth. */
export class ConnectionGatewayDurableObject {
  private processing: Promise<void> = Promise.resolve();
  private pendingMessages = 0;
  constructor(
    private readonly ctx: DurableObjectState,
    private readonly env: RelayEnv,
    private readonly now = Date.now,
    private readonly presenceDeadlineMs = 4_000,
  ) {}

  private liveAttachment(ws: RelaySocket): Attachment | null {
    const attachment = ws.deserializeAttachment() as Attachment;
    return ws.readyState === 1 && !attachment.closed ? attachment : null;
  }

  private socket(): RelaySocket | undefined {
    return this.ctx
      .getWebSockets()
      .find((ws) => ws.readyState === 1 && !(ws.deserializeAttachment() as Attachment).closed);
  }

  async fetch(incoming: Request): Promise<Response> {
    const path = new URL(incoming.url).pathname;
    if (path === "/alive") {
      const ws = this.socket();
      const expected = new URL(incoming.url).searchParams.get("fingerprint");
      const session = new URL(incoming.url).searchParams.get("session");
      const verified = new URL(incoming.url).searchParams.has("verified");
      const attachment = ws?.deserializeAttachment() as Attachment | undefined;
      return new Response(null, {
        status:
          ws &&
          (!expected || attachment?.fingerprint === expected) &&
          (!(session || verified) || attachment?.authenticated) &&
          (!session || attachment?.relaySession === session)
            ? 200
            : 410,
      });
    }
    if (path === "/deliver" && incoming.method === "POST") {
      const value = (await incoming.json()) as {
        source: string;
        destination: string;
        payload: number[];
      };
      const ws = this.socket();
      if (!ws || (ws.deserializeAttachment() as Attachment).fingerprint !== value.destination)
        return new Response(null, { status: 410 });
      if (!HEX.test(value.source) || !HEX.test(value.destination))
        return new Response(null, { status: 400 });
      const frame = parseClientMessage(
        JSON.stringify({
          Send: { destination: hexBytes(value.destination), payload: value.payload },
        }),
      );
      if (!("Send" in frame)) return new Response(null, { status: 400 });
      try {
        ws.send(JSON.stringify({ Send: { source: hexBytes(value.source), ...frame.Send } }));
        return new Response(null, { status: 204 });
      } catch {
        await this.close(ws, 1011);
        return new Response(null, { status: 410 });
      }
    }
    if (
      path !== "/connect" ||
      incoming.method !== "GET" ||
      incoming.headers.get("Upgrade")?.toLowerCase() !== "websocket"
    )
      return new Response(null, { status: 404 });
    if (this.ctx.getWebSockets().length > 0) return new Response(null, { status: 409 });
    const ip = incoming.headers.get("x-relay-ip-key");
    if (!ip || !HEX.test(ip)) return new Response(null, { status: 400 });
    const pair = new WebSocketPair();
    const challenge = [...crypto.getRandomValues(new Uint8Array(32))];
    const relaySession = await digestHex(Uint8Array.from(challenge));
    this.ctx.acceptWebSocket(pair[1]);
    pair[1].serializeAttachment({
      ip,
      challenge,
      deadline: this.now() + AUTH_TIMEOUT_MS,
      fingerprint: null,
      authenticated: false,
      closed: false,
      relaySession,
    } satisfies Attachment);
    try {
      // Arm the absolute deadline before awaiting admission: that dependency may stall or fail.
      await this.ctx.storage.setAlarm(this.now() + AUTH_TIMEOUT_MS);
      const admitted = await peer(this.env, `ip:${ip}`).fetch(
        request("/admit", { gateway: this.ctx.id.toString() }),
      );
      if (!admitted.ok) {
        await this.close(pair[1], 1008);
        return new Response(null, { status: 429 });
      }
      const current = this.liveAttachment(pair[1]);
      if (!current || this.now() >= current.deadline) {
        await this.close(pair[1], 1008); // Also release admission that completed after a close.
        return new Response(null, { status: 503 });
      }
      pair[1].send(JSON.stringify({ AuthChallenge: challenge }));
      const init = { status: 101, webSocket: pair[0] };
      return new Response(null, init);
    } catch {
      await this.close(pair[1], 1011);
      return new Response(null, { status: 503 });
    }
  }

  webSocketMessage(ws: RelaySocket, message: string | ArrayBuffer): Promise<void> {
    if (!this.liveAttachment(ws)) return Promise.resolve();
    // Reject oversized frames and queue overflow before retaining them behind a slow routing RPC.
    if (typeof message !== "string") return this.close(ws, 1003);
    if (
      message.length > MAX_RELAY_ENVELOPE_BYTES ||
      new TextEncoder().encode(message).byteLength > MAX_RELAY_ENVELOPE_BYTES ||
      this.pendingMessages >= MAX_PENDING_MESSAGES_PER_CONNECTION
    )
      return this.close(ws, 1008);
    this.pendingMessages++;
    // Queue only client messages: internal deliveries must stay reentrant to avoid cross-peer deadlock.
    const current = this.processing
      .then(() => this.handleMessage(ws, message))
      .finally(() => {
        this.pendingMessages--;
      });
    this.processing = current.catch(() => {});
    return current;
  }

  private async handleMessage(ws: RelaySocket, message: string): Promise<void> {
    try {
      const attachment = ws.deserializeAttachment() as Attachment;
      if (attachment.closed || ws.readyState !== 1) return;
      const frame = parseClientMessage(message);
      if (!attachment.authenticated || !attachment.fingerprint) {
        if (this.now() >= attachment.deadline || !("AuthResponse" in frame)) {
          await this.close(ws, 1008);
          return;
        }
        const fingerprint = await verifyIdentity(
          frame.AuthResponse,
          Uint8Array.from(attachment.challenge),
        );
        if (!fingerprint) {
          await this.close(ws, 1008);
          return;
        }
        const verified = this.liveAttachment(ws);
        if (!verified) return;
        if (this.now() >= verified.deadline) {
          await this.close(ws, 1008);
          return;
        }
        verified.fingerprint = fingerprint;
        verified.challenge = [];
        ws.serializeAttachment(verified);
        const registered = await peer(this.env, fingerprint).fetch(
          request("/register", { gateway: this.ctx.id.toString(), fingerprint }),
        );
        const current = this.liveAttachment(ws);
        if (!registered.ok || !current || this.now() >= current.deadline) {
          await this.close(ws, 1008); // Registration can finish after independent close cleanup.
          return;
        }
        current.authenticated = true;
        ws.serializeAttachment(current);
        await this.ctx.storage.deleteAlarm();
        return;
      }
      if ("type" in frame) {
        // Bound the complete chain, including authority/storage/RPC/body reads. The abandoned
        // operation never sends or closes a socket; only its timely result may affect this queue.
        let active = true;
        const operation = (async (): Promise<{ status: number; online?: boolean }> => {
          const allowed = await peer(this.env, `ip:${attachment.ip}`).fetch(
            request("/message", { gateway: this.ctx.id.toString() }),
          );
          if (!active) return { status: 503 };
          if (!allowed.ok) return { status: 403 };
          if (!this.liveAttachment(ws)) return { status: 503 };
          const recent = (
            (await this.ctx.storage.get<Array<{ id: string; at: number }>>("presenceQueries")) ?? []
          ).filter((q) => q.at > this.now() - 90_000);
          if (!active) return { status: 503 };
          if (recent.length >= 256 || recent.some((q) => q.id === frame.request_id))
            return { status: 403 };
          await this.ctx.storage.put("presenceQueries", [
            ...recent,
            { id: frame.request_id, at: this.now() },
          ]);
          if (!active) return { status: 503 };
          const result = await peer(this.env, attachment.fingerprint!).fetch(
            request("/presence-query", {
              gateway: this.ctx.id.toString(),
              relaySession: attachment.relaySession,
              fingerprint: frame.fingerprint,
            }),
          );
          if (!active) return { status: 503 };
          if (!result.ok) return { status: result.status };
          const state = (await result.json()) as { online?: unknown };
          return typeof state.online === "boolean"
            ? { status: 200, online: state.online }
            : { status: 503 };
        })();
        let timer: ReturnType<typeof setTimeout> | undefined;
        const result = await Promise.race([
          operation.catch(() => ({ status: 503, online: undefined })),
          new Promise<{ status: number; online?: boolean }>((resolve) => {
            timer = setTimeout(() => resolve({ status: 503 }), this.presenceDeadlineMs);
          }),
        ]);
        active = false;
        clearTimeout(timer);
        if (result.status === 503) return; // Unknown; never invent an offline result.
        if (result.status !== 200) {
          await this.close(ws, 1008);
          return;
        }
        if (this.liveAttachment(ws))
          ws.send(
            JSON.stringify({
              type: "PeerStatusResponse",
              profile: "grokbot-presence-v1",
              request_id: frame.request_id,
              fingerprint: frame.fingerprint,
              online: result.online,
            }),
          );
        return;
      }
      if (!("Send" in frame)) {
        await this.close(ws, 1008);
        return;
      }
      const allowed = await peer(this.env, `ip:${attachment.ip}`).fetch(
        request("/message", { gateway: this.ctx.id.toString() }),
      );
      if (!allowed.ok) {
        await this.close(ws, 1008);
        return;
      }
      if (!this.liveAttachment(ws)) return;
      const forwarded = await peer(this.env, attachment.fingerprint).fetch(
        request("/forward", {
          gateway: this.ctx.id.toString(),
          destination: byteHex(frame.Send.destination),
          payload: frame.Send.payload,
        }),
      );
      if (!forwarded.ok) await this.close(ws, 1008);
    } catch (error) {
      await this.close(
        ws,
        error instanceof Error && error.message === "Invalid relay message" ? 1008 : 1011,
      );
    }
  }

  private async close(ws: RelaySocket, code?: number): Promise<void> {
    const attachment = ws.deserializeAttachment() as Attachment;
    const wasClosed = attachment.closed;
    attachment.closed = true;
    ws.serializeAttachment(attachment);
    if (!wasClosed && (ws.readyState === 1 || ws.readyState === 2)) ws.close(code);
    const releases = [
      peer(this.env, `ip:${attachment.ip}`).fetch(
        request("/release", { gateway: this.ctx.id.toString() }),
      ),
    ];
    if (attachment.fingerprint)
      releases.push(
        peer(this.env, attachment.fingerprint).fetch(
          request("/release", { gateway: this.ctx.id.toString() }),
        ),
      );
    await Promise.allSettled(releases); // Closed gateways are also reclaimed by later admission probes.
  }

  async webSocketClose(ws: RelaySocket, code: number): Promise<void> {
    await this.close(
      ws,
      code >= 1000 && code < 5000 && ![1004, 1005, 1006, 1015].includes(code) ? code : undefined,
    );
  }

  async webSocketError(ws: RelaySocket): Promise<void> {
    await this.close(ws, 1011);
  }

  async alarm(): Promise<void> {
    const ws = this.socket();
    if (ws) {
      const attachment = ws.deserializeAttachment() as Attachment;
      if (!attachment.authenticated && this.now() >= attachment.deadline)
        await this.close(ws, 1008);
    }
    console.info(
      JSON.stringify({
        event: "relay_auth_deadline_checked",
        activeSockets: this.ctx.getWebSockets().filter((socket) => socket.readyState === 1).length,
      }),
    );
  }
}

/** Globally unique per verified fingerprint; IP admission uses a separately named instance. */
export class PeerRelayDurableObject {
  constructor(
    private readonly ctx: DurableObjectState,
    private readonly env: RelayEnv,
    private readonly now = Date.now,
    private readonly presenceProbeMs = 2_000,
  ) {}

  private async members(): Promise<string[]> {
    return (await this.ctx.storage.get<string[]>("members")) ?? [];
  }

  private async prune(maximum: number, fingerprint?: string): Promise<void> {
    const members = await this.members();
    if (members.length < maximum) return;
    const dead = (
      await Promise.all(
        members.map(async (id) => {
          try {
            const response = await gateway(this.env, id).fetch(
              `https://relay.internal/alive${fingerprint ? `?fingerprint=${fingerprint}` : ""}`,
            );
            return response.status === 410 ? id : null;
          } catch {
            return null; // Retain uncertain slots while independently reclaiming confirmed dead ones.
          }
        }),
      )
    ).filter((id) => id !== null);
    if (dead.length)
      await this.ctx.blockConcurrencyWhile(async () => {
        await this.ctx.storage.put(
          "members",
          (await this.members()).filter((id) => !dead.includes(id)),
        );
      });
  }

  private async budget(name: string, limit: number): Promise<boolean> {
    const now = this.now();
    let bucket = await this.ctx.storage.get<{ start: number; count: number }>(name);
    if (!bucket || now >= bucket.start + 60_000) bucket = { start: now, count: 0 };
    if (bucket.count >= limit) return false;
    await this.ctx.storage.put(name, { start: bucket.start, count: bucket.count + 1 });
    return true;
  }

  async fetch(incoming: Request): Promise<Response> {
    const path = new URL(incoming.url).pathname;
    if (incoming.method !== "POST") return new Response(null, { status: 404 });
    if (["/has-session", "/presence-bind", "/presence-query", "/presence"].includes(path))
      return this.presence(incoming, path);
    const value = (await incoming.json()) as {
      gateway?: string;
      fingerprint?: string;
      destination?: string;
      source?: string;
      payload?: number[];
    };
    if (path === "/admit" || path === "/register") {
      if (
        !value.gateway ||
        !HEX.test(value.gateway) ||
        (path === "/register" && (!value.fingerprint || !HEX.test(value.fingerprint)))
      )
        return new Response(null, { status: 400 });
      const cap = path === "/admit" ? MAX_CONNECTIONS_PER_IP : MAX_CONNECTIONS_PER_FINGERPRINT;
      await this.prune(cap, value.fingerprint);
      const accepted = await this.ctx.blockConcurrencyWhile(async () => {
        const members = await this.members();
        if (members.includes(value.gateway!)) return true;
        if (
          members.length >= cap ||
          (path === "/admit" && !(await this.budget("connects", MAX_CONNECTS_PER_MINUTE)))
        )
          return false;
        if (value.fingerprint) {
          const existing = await this.ctx.storage.get<string>("fingerprint");
          if (existing && existing !== value.fingerprint) return false;
          await this.ctx.storage.put("fingerprint", value.fingerprint);
        }
        await this.ctx.storage.put("members", [...members, value.gateway!]);
        return true;
      });
      return new Response(null, { status: accepted ? 204 : 429 });
    }
    if (path === "/release") {
      await this.ctx.blockConcurrencyWhile(async () => {
        await this.ctx.storage.put(
          "members",
          (await this.members()).filter((id) => id !== value.gateway),
        );
      });
      return new Response(null, { status: 204 });
    }
    if (path === "/message" || path === "/forward") {
      const allowed = await this.ctx.blockConcurrencyWhile(
        async () =>
          (await this.members()).includes(value.gateway ?? "") &&
          (await this.budget(
            "messages",
            path === "/message" ? MAX_MESSAGES_PER_IP_MINUTE : MAX_MESSAGES_PER_FINGERPRINT_MINUTE,
          )),
      );
      if (!allowed) return new Response(null, { status: 429 });
      if (path === "/message") return new Response(null, { status: 204 });
      const source = await this.ctx.storage.get<string>("fingerprint");
      if (!source || !value.destination || !HEX.test(value.destination))
        return new Response(null, { status: 400 });
      if (source === value.destination)
        return this.deliver(source, value.destination, value.payload ?? []);
      return await peer(this.env, value.destination).fetch(
        request("/deliver", { source, destination: value.destination, payload: value.payload }),
      );
    }
    if (
      path === "/deliver" &&
      value.source &&
      value.destination &&
      HEX.test(value.source) &&
      HEX.test(value.destination)
    ) {
      const identity = await this.ctx.storage.get<string>("fingerprint");
      if (identity && identity !== value.destination) return new Response(null, { status: 400 });
      return this.deliver(value.source, value.destination, value.payload ?? []);
    }
    return new Response(null, { status: 404 });
  }

  private async presence(incoming: Request, path: string): Promise<Response> {
    if (path === "/presence-bind") {
      const command = (await incoming.json()) as PresenceCommand;
      return this.ctx.blockConcurrencyWhile(async () => {
        const previous = await this.ctx.storage.get<PresenceCommand>("presenceBinding");
        if (
          previous &&
          (previous.connection_id !== command.connection_id ||
            previous.controller_id !== command.controller_id ||
            previous.user_id !== command.user_id ||
            previous.generation > command.generation)
        )
          return new Response(null, { status: 403 });
        await this.ctx.storage.put("presenceBinding", command);
        return new Response(null, { status: 204 });
      });
    }
    if (path === "/presence-query") {
      const query = (await incoming.json()) as {
        gateway: string;
        fingerprint: string;
        relaySession: string;
      };
      const allowed = await this.ctx.blockConcurrencyWhile(
        async () =>
          (await this.members()).includes(query.gateway) &&
          (await this.budget("messages", MAX_MESSAGES_PER_FINGERPRINT_MINUTE)),
      );
      const receiver = await this.ctx.storage.get<string>("fingerprint");
      const binding = await this.ctx.storage.get<PresenceCommand>("presenceBinding");
      if (!allowed || !receiver || !binding || !this.env.PRESENCE_BINDING_DO)
        return new Response(null, { status: 403 });
      return bindingStub(this.env, binding.connection_id)!.fetch(
        internalRequest("/query", { ...query, receiver, epoch: binding.epoch }),
      );
    }
    const value = (await incoming.json()) as PresenceCommand;
    const fingerprint = await this.ctx.storage.get<string>("fingerprint");
    const members = await this.members();
    if (members.length > MAX_CONNECTIONS_PER_FINGERPRINT)
      return new Response(null, { status: 503 });
    const online =
      members.length === 0
        ? false
        : await new Promise<boolean | null>((resolve) => {
            let remaining = members.length,
              unknown = false,
              settled = false;
            const finish = (result: boolean | null) => {
              if (settled) return;
              settled = true;
              clearTimeout(timer);
              resolve(result);
            };
            const timer = setTimeout(() => finish(null), this.presenceProbeMs);
            const completed = (status: number) => {
              if (settled) return; // Late probes cannot change authority, emit replies or restart the deadline.
              if (status === 200) {
                finish(true);
                return;
              }
              if (status !== 410) unknown = true;
              if (--remaining === 0) finish(unknown ? null : false);
            };
            for (const id of members) {
              const suffix = path === "/has-session" ? `&session=${value.relay_session}` : "";
              void gateway(this.env, id)
                .fetch(
                  `https://relay.internal/alive?verified=1&fingerprint=${fingerprint}${suffix}`,
                )
                .then(
                  (result) => completed(result.status),
                  () => completed(503),
                );
            }
          });
    if (online === null) return new Response(null, { status: 503 });
    if (path === "/has-session") return new Response(null, { status: online ? 204 : 403 });
    return Response.json({ online });
  }

  private async deliver(source: string, destination: string, payload: number[]): Promise<Response> {
    const members = await this.members();
    const dead: string[] = [];
    for (const id of members) {
      try {
        const result = await gateway(this.env, id).fetch(
          request("/deliver", { source, destination, payload }),
        );
        if (result.status === 410) dead.push(id);
      } catch {
        // Temporary unreachability is not proof of disconnection; keep its slot and continue fan-out.
      }
    }
    if (dead.length)
      await this.ctx.blockConcurrencyWhile(async () => {
        await this.ctx.storage.put(
          "members",
          (await this.members()).filter((id) => !dead.includes(id)),
        );
      });
    // Stock v0 silently drops offline destinations; no presence or delivery receipt is invented here.
    return new Response(null, { status: 204 });
  }
}
