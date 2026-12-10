import type {
  DurableObjectId,
  DurableObjectState,
  WebSocket as RelaySocket,
} from "@cloudflare/workers-types";

import {
  ConnectionGatewayDurableObject,
  PeerRelayDurableObject,
  type RelayEnv,
} from "../src/durable-objects.ts";
import { PresenceBindingDurableObject } from "../src/presence-binding.ts";

export class Socket {
  readyState = 1;
  sent: string[] = [];
  closed: Array<number | undefined> = [];
  failSend = false;
  attachment: unknown;
  send(value: string) {
    if (this.failSend) throw new Error("Synthetic socket failure");
    this.sent.push(value);
  }
  close(code?: number) {
    this.closed.push(code);
    this.readyState = 3;
  }
  serializeAttachment(value: unknown) {
    this.attachment = structuredClone(value);
  }
  deserializeAttachment(): unknown {
    return structuredClone(this.attachment);
  }
}

export function relayFixture(presenceProbeMs?: number) {
  let time = 10_000;
  let sequence = 0;
  const bindings = new Map<string, PresenceBindingDurableObject>();
  const bindingContexts = new Map<string, ReturnType<typeof context>>();
  const peers = new Map<
    string,
    { instance: PeerRelayDurableObject; context: ReturnType<typeof context> }
  >();
  const gateways = new Map<
    string,
    { instance: ConnectionGatewayDurableObject; context: ReturnType<typeof context> }
  >();
  const id = (value: string) => ({ toString: () => value }) as DurableObjectId;

  function context(name: string) {
    const values = new Map<string, unknown>();
    const sockets: Socket[] = [];
    let alarm: number | null = null;
    let failedPut: string | null = null;
    const memoryStorage = (data: Map<string, unknown>) => ({
      get: async <T>(key: string) => structuredClone(data.get(key)) as T | undefined,
      put: async (key: string, value: unknown) => {
        if (key === failedPut) {
          failedPut = null;
          throw new Error("Synthetic storage failure");
        }
        data.set(key, structuredClone(value));
      },
      delete: async (key: string) => data.delete(key),
    });
    const state = {
      id: id(name),
      getWebSockets: () => sockets,
      acceptWebSocket: (socket: Socket) => sockets.push(socket),
      blockConcurrencyWhile: async <T>(callback: () => Promise<T>) => await callback(),
      storage: {
        ...memoryStorage(values),
        transaction: async <T>(
          operation: (storage: ReturnType<typeof memoryStorage>) => Promise<T>,
        ) => {
          const staged = structuredClone(values);
          const result = await operation(memoryStorage(staged));
          values.clear();
          for (const [key, value] of staged) values.set(key, value);
          return result;
        },
        setAlarm: async (value: number) => {
          alarm = value;
        },
        deleteAlarm: async () => {
          alarm = null;
        },
      },
    };
    return {
      state: state as unknown as DurableObjectState,
      sockets,
      values,
      alarm: () => alarm,
      failNextPut(key: string) {
        failedPut = key;
      },
    };
  }

  const env: RelayEnv = {
    APP_ENV: "local",
    PRESENCE_BINDING_DO: {
      idFromName: id,
      idFromString: id,
      newUniqueId: () => id("not-used"),
      get: (identifier) => ({
        fetch: async (incoming) => {
          const name = identifier.toString();
          if (!bindings.has(name)) {
            const ctx = context(name);
            bindingContexts.set(name, ctx);
            bindings.set(name, new PresenceBindingDurableObject(ctx.state, env, () => time));
          }
          return bindings
            .get(name)!
            .fetch(typeof incoming === "string" ? new Request(incoming) : incoming);
        },
      }),
    },
    PEER_RELAY_DO: {
      idFromName: id,
      idFromString: id,
      newUniqueId: () => id("not-used"),
      get: (identifier) => ({
        fetch: async (incoming) => {
          const name = identifier.toString();
          if (!peers.has(name)) {
            const ctx = context(name);
            peers.set(name, {
              instance: new PeerRelayDurableObject(ctx.state, env, () => time, presenceProbeMs),
              context: ctx,
            });
          }
          return await peers
            .get(name)!
            .instance.fetch(typeof incoming === "string" ? new Request(incoming) : incoming);
        },
      }),
    },
    CONNECTION_GATEWAY_DO: {
      idFromName: id,
      idFromString: id,
      newUniqueId: () => {
        const name = (++sequence).toString(16).padStart(64, "0");
        const ctx = context(name);
        gateways.set(name, {
          instance: new ConnectionGatewayDurableObject(
            ctx.state,
            env,
            () => time,
            presenceProbeMs === undefined ? undefined : presenceProbeMs * 2,
          ),
          context: ctx,
        });
        return id(name);
      },
      get: (identifier) => ({
        fetch: async (incoming) => {
          const item = gateways.get(identifier.toString());
          if (!item) return new Response(null, { status: 410 });
          return await item.instance.fetch(
            typeof incoming === "string" ? new Request(incoming) : incoming,
          );
        },
      }),
    },
  };
  return {
    env,
    peers,
    gateways,
    /** Presence-binding storage by Durable Object name, for seeding state that would take many requests to build. */
    bindingContexts,
    now: () => time,
    restoreBinding(name: string) {
      bindings.set(
        name,
        new PresenceBindingDurableObject(bindingContexts.get(name)!.state, env, () => time),
      );
    },
    advance: (amount: number) => {
      time += amount;
    },
    async connect(ip = "a".repeat(64)) {
      const identity = env.CONNECTION_GATEWAY_DO.newUniqueId();
      const item = gateways.get(identity.toString())!;
      const response = await item.instance.fetch(
        new Request("https://internal/connect", {
          headers: { Upgrade: "websocket", "x-relay-ip-key": ip },
        }),
      );
      return { ...item, response, identity: identity.toString(), socket: item.context.sockets[0]! };
    },
    async peerRequest(fingerprint: string, path: string, value: unknown) {
      return await env.PEER_RELAY_DO.get(id(fingerprint)).fetch(
        new Request(`https://internal${path}`, { method: "POST", body: JSON.stringify(value) }),
      );
    },
    restoreGateway(name: string) {
      const item = gateways.get(name)!;
      item.instance = new ConnectionGatewayDurableObject(
        item.context.state,
        env,
        () => time,
        presenceProbeMs === undefined ? undefined : presenceProbeMs * 2,
      );
      return item.instance;
    },
    restorePeer(name: string) {
      const item = peers.get(name)!;
      item.instance = new PeerRelayDurableObject(
        item.context.state,
        env,
        () => time,
        presenceProbeMs,
      );
      return item.instance;
    },
  };
}

export const asSocket = (socket: Socket) => socket as unknown as RelaySocket;
