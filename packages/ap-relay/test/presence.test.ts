import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import {
  bindingStub,
  internalRequest,
  type PresenceCommand,
} from "../src/core/presence-control.ts";
import { identityResponse } from "./fixtures.ts";
import { asSocket, relayFixture, Socket } from "./runtime-fixture.ts";

const previousPair = Object.getOwnPropertyDescriptor(globalThis, "WebSocketPair");
beforeEach(() =>
  Object.defineProperty(globalThis, "WebSocketPair", {
    configurable: true,
    value: class {
      0 = new Socket();
      1 = new Socket();
    },
  }),
);
afterEach(() => {
  if (previousPair) Object.defineProperty(globalThis, "WebSocketPair", previousPair);
  else Reflect.deleteProperty(globalThis, "WebSocketPair");
});
async function authenticated(f: ReturnType<typeof relayFixture>, keys?: CryptoKeyPair) {
  const client = await f.connect();
  const proof = await identityResponse(
    Uint8Array.from(JSON.parse(client.socket.sent[0]!).AuthChallenge),
    keys,
  );
  await client.instance.webSocketMessage(asSocket(client.socket), JSON.stringify(proof.response));
  return {
    ...client,
    fingerprint: proof.fingerprint,
    relaySession: (client.socket.deserializeAttachment() as { relaySession: string }).relaySession,
  };
}
function command(
  f: ReturnType<typeof relayFixture>,
  receiver: Awaited<ReturnType<typeof authenticated>>,
  peer: string,
): PresenceCommand {
  return {
    version: 1,
    action: "register",
    controller_id: "controller",
    user_id: "tenantA:owner",
    connection_id: "bwc_01ARZ3NDEKTSV4RRFFQ69G5FAV",
    receiver: receiver.fingerprint,
    peer,
    epoch: "epoch-0123456789abcdef",
    relay_session: receiver.relaySession,
    generation: 1,
    issued_at: f.now(),
    expires_at: f.now() + 90_000,
    nonce: crypto.randomUUID(),
    audience: "https://relay.example.test",
  };
}
const query = (fingerprint: string, request_id: string = crypto.randomUUID()) =>
  JSON.stringify({ type: "PeerStatus", profile: "grokbot-presence-v1", request_id, fingerprint });
const register = (f: ReturnType<typeof relayFixture>, c: PresenceCommand) =>
  bindingStub(f.env, c.connection_id)!.fetch(internalRequest("/control", c));

describe("managed receiver presence", () => {
  test("revocation remains available after the registration admission budget is exhausted", async () => {
    // Given: valid renewals have consumed the full connection admission budget
    const f = relayFixture(),
      receiver = await authenticated(f),
      c = command(f, receiver, "b".repeat(64));
    for (let i = 0; i < 60; i++)
      expect((await register(f, { ...c, nonce: crypto.randomUUID() })).status).toBe(204);

    // When: the same trusted owner revokes the live epoch with a fresh nonce
    const revoke = { ...c, action: "revoke" as const, generation: 2, nonce: crypto.randomUUID() };
    expect((await register(f, revoke)).status).toBe(204);

    // Then: authority is removed despite admission pressure, and replay cannot revive it
    expect((await register(f, revoke)).status).toBe(403);
    await receiver.instance.webSocketMessage(asSocket(receiver.socket), query(c.peer));
    expect(receiver.socket.sent).toHaveLength(1);
    expect(receiver.socket.closed).toEqual([1008]);
  });
  test.each(["authority", "receiver", "late-denial"])(
    "a stalled %s RPC cannot wedge the receiver or emit a late reply",
    async (target) => {
      // Given: a live binding whose authority or receiver coordinator stops responding
      const f = relayFixture(10),
        receiver = await authenticated(f),
        peer = await authenticated(f);
      const c = command(f, receiver, peer.fingerprint);
      await register(f, c);
      let finish!: (response: Response) => void;
      const stalled = new Promise<Response>((resolve) => {
        finish = resolve;
      });
      if (target !== "receiver") f.env.PRESENCE_BINDING_DO!.get = () => ({ fetch: () => stalled });
      else {
        const get = f.env.PEER_RELAY_DO.get;
        f.env.PEER_RELAY_DO.get = (id) => ({
          fetch: (input) =>
            id.toString() === receiver.fingerprint &&
            new URL(typeof input === "string" ? input : input.url).pathname === "/presence-query"
              ? stalled
              : get(id).fetch(input),
        });
      }

      // When: the complete query deadline elapses before ordinary traffic follows
      await receiver.instance.webSocketMessage(asSocket(receiver.socket), query(peer.fingerprint));
      await receiver.instance.webSocketMessage(
        asSocket(receiver.socket),
        JSON.stringify({
          Send: { destination: [...Buffer.from(receiver.fingerprint, "hex")], payload: [1] },
        }),
      );

      // Then: ordinary forwarding proceeds, and a late authorized-looking response is discarded
      expect(receiver.socket.sent).toHaveLength(2);
      finish(
        target === "late-denial"
          ? new Response(null, { status: 403 })
          : Response.json({ online: true }),
      );
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(receiver.socket.sent).toHaveLength(2);
      expect(receiver.socket.closed).toEqual([]);
    },
    500,
  );
  test.each([false, true])(
    "session proof remains bounded when a receiver probe stalls, healthy alternative=%s",
    async (healthy) => {
      // Given: a receiver identity has one stalled gateway and optionally a matching healthy session
      const f = relayFixture(10);
      const keys = (await crypto.subtle.generateKey("Ed25519", true, [
        "sign",
        "verify",
      ])) as CryptoKeyPair;
      const first = await authenticated(f, keys),
        second = healthy ? await authenticated(f, keys) : first;
      const get = f.env.CONNECTION_GATEWAY_DO.get;
      f.env.CONNECTION_GATEWAY_DO.get = (id) =>
        id.toString() === first.identity
          ? { fetch: () => new Promise<Response>(() => {}) }
          : get(id);

      // When: the controller proves the selected receiver session before registering authority
      const response = await register(f, command(f, second, "b".repeat(64)));

      // Then: a healthy matching session succeeds, while an indeterminate proof remains unavailable
      expect(response.status).toBe(healthy ? 204 : 503);
    },
    500,
  );
  test("bounds controller renewals per connection and resets only after the control window", async () => {
    // Given: a registered receiver and sixty distinct signed-equivalent control commands in one window
    const f = relayFixture(),
      receiver = await authenticated(f),
      c = command(f, receiver, "b".repeat(64));
    for (let i = 0; i < 60; i++)
      expect((await register(f, { ...c, nonce: crypto.randomUUID() })).status).toBe(204);

    // When: another control command arrives before the window expires
    expect((await register(f, { ...c, nonce: crypto.randomUUID() })).status).toBe(403);
    f.advance(60_001);

    // Then: only a fresh command in a later window can renew authority
    expect(
      (
        await register(f, {
          ...c,
          issued_at: f.now(),
          expires_at: f.now() + 90_000,
          nonce: crypto.randomUUID(),
        })
      ).status,
    ).toBe(204);
  });
  test.each(["ip", "fingerprint"])(
    "enforces the existing %s message budget for presence queries",
    async (budget) => {
      // Given: an authenticated receiver has exhausted the same abuse budget used for opaque forwarding
      const f = relayFixture(),
        receiver = await authenticated(f),
        c = command(f, receiver, "b".repeat(64));
      await register(f, c);
      f.peers
        .get(budget === "ip" ? `ip:${"a".repeat(64)}` : receiver.fingerprint)!
        .context.values.set("messages", { start: f.now(), count: budget === "ip" ? 600 : 120 });

      // When: it attempts another managed presence query
      await receiver.instance.webSocketMessage(asSocket(receiver.socket), query(c.peer));

      // Then: policy closure occurs without a presence lookup or response
      expect(receiver.socket.closed).toEqual([1008]);
      expect(receiver.socket.sent).toHaveLength(1);
      expect(f.peers.has(c.peer)).toBe(false);
    },
  );
  test.each([false, true])(
    "a higher generation cannot revive an old socket epoch after revoked=%s",
    async (revoked) => {
      // Given: an epoch has already been registered, and may have been explicitly revoked
      const f = relayFixture(),
        receiver = await authenticated(f),
        c = command(f, receiver, "b".repeat(64));
      await register(f, c);
      if (revoked)
        await register(f, { ...c, action: "revoke", generation: 2, nonce: crypto.randomUUID() });

      // When: a controller raises the counter but tries to reuse that old authenticated socket
      const response = await register(f, {
        ...c,
        generation: 3,
        epoch: "epoch-new-0123456789",
        nonce: crypto.randomUUID(),
      });

      // Then: epoch rotation requires a fresh authenticated relay session rather than reviving the old one
      expect(response.status).toBe(403);
    },
  );
  test("a stalled first gateway cannot hide a healthy peer or wedge following traffic", async () => {
    // Given: one peer identity has two authenticated gateways and its first gateway stalls indefinitely
    const f = relayFixture(),
      receiver = await authenticated(f);
    const keys = (await crypto.subtle.generateKey("Ed25519", true, [
      "sign",
      "verify",
    ])) as CryptoKeyPair;
    const first = await authenticated(f, keys),
      healthy = await authenticated(f, keys);
    await register(f, command(f, receiver, first.fingerprint));
    let finish!: (response: Response) => void;
    const stalled = new Promise<Response>((resolve) => {
      finish = resolve;
    });
    const get = f.env.CONNECTION_GATEWAY_DO.get;
    f.env.CONNECTION_GATEWAY_DO.get = (id) =>
      id.toString() === first.identity ? { fetch: () => stalled } : get(id);

    // When: the receiver asks for cluster presence
    await receiver.instance.webSocketMessage(asSocket(receiver.socket), query(first.fingerprint));

    // Then: the healthy later gateway establishes online without waiting for the stalled one
    expect(JSON.parse(receiver.socket.sent.at(-1)!)).toMatchObject({ online: true });
    finish(new Response(null, { status: 410 }));
    healthy.socket.close();
  }, 500);
  test("a stalled-only probe times out as unknown and releases the receiver queue", async () => {
    // Given: a live binding whose only peer gateway stops responding
    const f = relayFixture(10),
      receiver = await authenticated(f),
      peer = await authenticated(f);
    await register(f, command(f, receiver, peer.fingerprint));
    let finish!: (response: Response) => void;
    const stalled = new Promise<Response>((resolve) => {
      finish = resolve;
    });
    const get = f.env.CONNECTION_GATEWAY_DO.get;
    f.env.CONNECTION_GATEWAY_DO.get = (id) =>
      id.toString() === peer.identity ? { fetch: () => stalled } : get(id);

    // When: the bounded presence deadline elapses and ordinary relay traffic follows
    await receiver.instance.webSocketMessage(asSocket(receiver.socket), query(peer.fingerprint));
    expect(receiver.socket.sent).toHaveLength(1);
    await receiver.instance.webSocketMessage(
      asSocket(receiver.socket),
      JSON.stringify({
        Send: { destination: [...Buffer.from(receiver.fingerprint, "hex")], payload: [1] },
      }),
    );

    // Then: the queue can forward and a late positive probe cannot emit a stale presence result
    expect(receiver.socket.sent).toHaveLength(2);
    expect(JSON.parse(receiver.socket.sent.at(-1)!)).toHaveProperty("Send");
    finish(new Response(null, { status: 200 }));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(receiver.socket.sent).toHaveLength(2);
  }, 500);
  test("reports cluster-wide authenticated presence and confirmed absence through canonical frames", async () => {
    // Given: a registered receiver and a separate peer fingerprint coordinator
    const f = relayFixture(),
      receiver = await authenticated(f),
      peer = await authenticated(f);
    expect((await register(f, command(f, receiver, peer.fingerprint))).status).toBe(204);
    f.restorePeer(peer.fingerprint);

    // When: the receiver queries the peer before and after the peer closes
    await receiver.instance.webSocketMessage(
      asSocket(receiver.socket),
      query(peer.fingerprint, "online"),
    );
    const online = JSON.parse(receiver.socket.sent.at(-1)!);
    peer.socket.close();
    await receiver.instance.webSocketMessage(
      asSocket(receiver.socket),
      query(peer.fingerprint, "offline"),
    );

    // Then: responses correlate to the requested peer and use only proven liveness
    expect(online).toEqual({
      type: "PeerStatusResponse",
      profile: "grokbot-presence-v1",
      request_id: "online",
      fingerprint: peer.fingerprint,
      online: true,
    });
    expect(JSON.parse(receiver.socket.sent.at(-1)!)).toMatchObject({
      request_id: "offline",
      online: false,
    });
  });

  test("refuses another peer without probing it or disclosing whether it exists", async () => {
    // Given: a receiver registered only for one peer
    const f = relayFixture(),
      receiver = await authenticated(f);
    await register(f, command(f, receiver, "b".repeat(64)));

    // When: it queries an unrelated fingerprint
    await receiver.instance.webSocketMessage(asSocket(receiver.socket), query("c".repeat(64)));

    // Then: policy closure carries no presence response and never touches that peer coordinator
    expect(receiver.socket.closed).toEqual([1008]);
    expect(receiver.socket.sent).toHaveLength(1);
    expect(f.peers.has("c".repeat(64))).toBe(false);
  });

  test("keeps uncertainty distinct from offline and rechecks revocation after a delayed probe", async () => {
    // Given: the peer binding is temporarily unreachable
    const f = relayFixture(),
      receiver = await authenticated(f),
      peer = await authenticated(f);
    const c = command(f, receiver, peer.fingerprint);
    await register(f, c);
    const get = f.env.CONNECTION_GATEWAY_DO.get;
    f.env.CONNECTION_GATEWAY_DO.get = (id) =>
      id.toString() === peer.identity
        ? { fetch: async () => new Response(null, { status: 503 }) }
        : get(id);

    // When: a query cannot establish absence
    await receiver.instance.webSocketMessage(asSocket(receiver.socket), query(peer.fingerprint));

    // Then: no false offline response is emitted
    expect(receiver.socket.sent).toHaveLength(1);
    expect(receiver.socket.closed).toEqual([]);

    // And: revocation during a later live probe wins before its result can be emitted
    f.env.CONNECTION_GATEWAY_DO.get = (id) =>
      id.toString() === peer.identity
        ? {
            fetch: async () => {
              await register(f, {
                ...c,
                action: "revoke",
                generation: 2,
                nonce: crypto.randomUUID(),
              });
              return new Response(null, { status: 200 });
            },
          }
        : get(id);
    await receiver.instance.webSocketMessage(asSocket(receiver.socket), query(peer.fingerprint));
    expect(receiver.socket.sent).toHaveLength(1);
    expect(receiver.socket.closed).toEqual([1008]);
  });

  test("retains revocation generations past lease expiry and rejects controller replay", async () => {
    // Given: a registration followed by explicit whole-connection revocation
    const f = relayFixture(),
      receiver = await authenticated(f),
      c = command(f, receiver, "b".repeat(64));
    expect((await register(f, c)).status).toBe(204);
    expect((await register(f, c)).status).toBe(403);
    expect(
      (await register(f, { ...c, action: "revoke", generation: 2, nonce: crypto.randomUUID() }))
        .status,
    ).toBe(204);
    f.advance(100_000);
    f.restoreBinding(c.connection_id);

    // When: an old generation is freshly signed again after its lease expired
    expect(
      (
        await register(f, {
          ...c,
          issued_at: f.now(),
          expires_at: f.now() + 90_000,
          nonce: crypto.randomUUID(),
        })
      ).status,
    ).toBe(403);

    // Then: it cannot resurrect the revoked authority
    await receiver.instance.webSocketMessage(asSocket(receiver.socket), query(c.peer));
    expect(receiver.socket.sent).toHaveLength(1);
    expect(receiver.socket.closed).toEqual([1008]);
  });

  test("rejects socket-only or wrong-session registration before installing a binding", async () => {
    // Given: a receiver has a socket but its authenticated session marker is absent
    const f = relayFixture(),
      receiver = await authenticated(f),
      c = command(f, receiver, "b".repeat(64));
    receiver.socket.serializeAttachment({
      ...(receiver.socket.deserializeAttachment() as object),
      authenticated: false,
    });

    // When: a controller tries to register it or supplies another session hash
    expect((await register(f, c)).status).toBe(403);
    receiver.socket.serializeAttachment({
      ...(receiver.socket.deserializeAttachment() as object),
      authenticated: true,
    });
    expect((await register(f, { ...c, relay_session: "e".repeat(64) })).status).toBe(403);

    // Then: no query is authorized from the unregistered receiver
    await receiver.instance.webSocketMessage(asSocket(receiver.socket), query(c.peer));
    expect(receiver.socket.closed).toEqual([1008]);
  });
  test("rejects an expired lease before looking up an offline peer", async () => {
    // Given: a live receiver's registered authority has reached its absolute lease deadline
    const f = relayFixture(),
      receiver = await authenticated(f),
      c = command(f, receiver, "b".repeat(64));
    await register(f, c);
    f.advance(90_000);

    // When: it queries after the lease expires
    await receiver.instance.webSocketMessage(asSocket(receiver.socket), query(c.peer));

    // Then: it gets no existence disclosure and the target coordinator was never queried
    expect(receiver.socket.closed).toEqual([1008]);
    expect(receiver.socket.sent).toHaveLength(1);
    expect(f.peers.has(c.peer)).toBe(false);
  });
  test("preserves query replay protection when a gateway is reconstructed", async () => {
    // Given: a registered receiver has already used a correlated query identifier
    const f = relayFixture(),
      receiver = await authenticated(f),
      c = command(f, receiver, "b".repeat(64));
    await register(f, c);
    await receiver.instance.webSocketMessage(asSocket(receiver.socket), query(c.peer, "once"));

    // When: the same query ID is replayed after its gateway resumes
    await f
      .restoreGateway(receiver.identity)
      .webSocketMessage(asSocket(receiver.socket), query(c.peer, "once"));

    // Then: no duplicate query reply is emitted
    expect(receiver.socket.sent).toHaveLength(2);
    expect(receiver.socket.closed).toEqual([1008]);
  });
  test("whole-connection epoch rotation fences the former receiver without creating a second binding", async () => {
    // Given: a controller explicitly moves its connection to a different authenticated receiver session
    const f = relayFixture(),
      first = await authenticated(f),
      second = await authenticated(f);
    const c = command(f, first, "b".repeat(64));
    await register(f, c);
    const next = { ...command(f, second, c.peer), generation: 2, epoch: "epoch-next-0123456789" };
    expect((await register(f, next)).status).toBe(204);

    // When: the former receiver tries to use its replaced epoch
    await first.instance.webSocketMessage(asSocket(first.socket), query(c.peer));
    await second.instance.webSocketMessage(asSocket(second.socket), query(c.peer));

    // Then: only the current receiver can query, while another controller cannot seize that connection
    expect(first.socket.closed).toEqual([1008]);
    expect(JSON.parse(second.socket.sent.at(-1)!)).toMatchObject({ online: false });
    expect(
      (
        await register(f, {
          ...next,
          generation: 3,
          controller_id: "different",
          nonce: crypto.randomUUID(),
        })
      ).status,
    ).toBe(403);
  });
});
