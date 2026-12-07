import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";

import * as protocol from "../src/core/protocol.ts";
import worker from "../src/worker.ts";
import { identityResponse } from "./fixtures.ts";
import { asSocket, relayFixture, Socket } from "./runtime-fixture.ts";

const previousPair = Object.getOwnPropertyDescriptor(globalThis, "WebSocketPair");
beforeEach(() => {
  Object.defineProperty(globalThis, "WebSocketPair", {
    configurable: true,
    value: class {
      0 = new Socket();
      1 = new Socket();
    },
  });
});
afterEach(() => {
  if (previousPair) Object.defineProperty(globalThis, "WebSocketPair", previousPair);
  else Reflect.deleteProperty(globalThis, "WebSocketPair");
});

async function authenticated(fixture: ReturnType<typeof relayFixture>) {
  const client = await fixture.connect();
  const challenge = Uint8Array.from(
    (JSON.parse(client.socket.sent[0]!) as { AuthChallenge: number[] }).AuthChallenge,
  );
  const identity = await identityResponse(challenge);
  await client.instance.webSocketMessage(
    asSocket(client.socket),
    JSON.stringify(identity.response),
  );
  return { ...client, fingerprint: identity.fingerprint };
}

function send(destination: string, payload = [13, 37]) {
  return JSON.stringify({ Send: { destination: [...Buffer.from(destination, "hex")], payload } });
}

describe("relay lifecycle and limits", () => {
  test("restores authenticated attachments and peer routing after object recreation", async () => {
    // Given: a verified sender and recipient with runtime-persisted socket attachments and coordinator state
    const fixture = relayFixture();
    const sender = await authenticated(fixture);
    const recipient = await authenticated(fixture);
    const restored = fixture.restoreGateway(sender.identity);
    fixture.restoreGateway(recipient.identity);
    fixture.restorePeer(sender.fingerprint);
    fixture.restorePeer(recipient.fingerprint);

    // When: the reconstructed object receives the next opaque message
    await restored.webSocketMessage(asSocket(sender.socket), send(recipient.fingerprint));

    // Then: the existing socket receives the exact authenticated forwarding frame
    expect(recipient.socket.sent.map((value) => JSON.parse(value)).at(-1)).toEqual({
      Send: {
        source: [...Buffer.from(sender.fingerprint, "hex")],
        destination: [...Buffer.from(recipient.fingerprint, "hex")],
        payload: [13, 37],
      },
    });
  });

  test("preserves fingerprint message budgets through reconstruction and resets only on time advance", async () => {
    // Given: a peer at its persisted per-minute limit
    const fixture = relayFixture();
    const client = await authenticated(fixture);
    const coordinator = fixture.peers.get(client.fingerprint)!;
    coordinator.context.values.set("messages", { start: fixture.now(), count: 120 });
    fixture.restorePeer(client.fingerprint);

    // When: an additional message is attempted in the same window
    expect(
      (
        await fixture.peerRequest(client.fingerprint, "/forward", {
          gateway: client.identity,
          destination: "b".repeat(64),
          payload: [1],
        })
      ).status,
    ).toBe(429);

    // Then: only a complete window reset permits another message
    fixture.advance(60_000);
    expect(
      (
        await fixture.peerRequest(client.fingerprint, "/forward", {
          gateway: client.identity,
          destination: "b".repeat(64),
          payload: [1],
        })
      ).status,
    ).toBe(204);
  });

  test("caps fingerprint fan-out at five and reclaims dead connections before reconnect", async () => {
    // Given: five registered sockets sharing one verified fingerprint
    const fixture = relayFixture();
    const clients = await Promise.all(Array.from({ length: 6 }, () => fixture.connect()));
    const fingerprint = "b".repeat(64);
    for (const client of clients) {
      const attachment = client.socket.deserializeAttachment() as Record<string, unknown>;
      client.socket.serializeAttachment({ ...attachment, fingerprint });
    }
    for (const client of clients.slice(0, 5))
      expect(
        (
          await fixture.peerRequest(fingerprint, "/register", {
            gateway: client.identity,
            fingerprint,
          })
        ).status,
      ).toBe(204);

    // When: a sixth socket tries to register while all five are live
    expect(
      (
        await fixture.peerRequest(fingerprint, "/register", {
          gateway: clients[5]!.identity,
          fingerprint,
        })
      ).status,
    ).toBe(429);

    // Then: a closed socket is removed and a legitimate reconnect can claim the freed slot
    clients[0]!.socket.close();
    expect(
      (
        await fixture.peerRequest(fingerprint, "/register", {
          gateway: clients[5]!.identity,
          fingerprint,
        })
      ).status,
    ).toBe(204);
    expect(fixture.peers.get(fingerprint)!.context.values.get("members")).toHaveLength(5);
  });

  test("shares the IP socket cap across independent gateways and drops dead reservations", async () => {
    // Given: twenty live unauthenticated connections from the same IP
    const fixture = relayFixture();
    const clients: Array<Awaited<ReturnType<typeof fixture.connect>>> = [];
    for (let index = 0; index < 20; index++) clients.push(await fixture.connect());

    // When: the source opens a twenty-first connection
    const excess = await fixture.connect();

    // Then: admission is denied, and a disconnected reservation can later be reclaimed
    expect(excess.response.status).toBe(429);
    clients[0]!.socket.close();
    expect((await fixture.connect()).response.status).toBe(101);
  });

  test("applies persisted IP connection and message rate budgets", async () => {
    // Given: an exhausted IP bucket retained across object restoration
    const fixture = relayFixture();
    const client = await authenticated(fixture);
    const ip = `ip:${"a".repeat(64)}`;
    fixture.peers.get(ip)!.context.values.set("connects", { start: fixture.now(), count: 60 });
    fixture.restorePeer(ip);

    // When: another connection is opened and an existing peer exceeds its message budget
    expect((await fixture.connect()).response.status).toBe(429);
    fixture.peers.get(ip)!.context.values.set("messages", { start: fixture.now(), count: 600 });
    await client.instance.webSocketMessage(asSocket(client.socket), send("b".repeat(64)));

    // Then: the peer is closed with a fixed policy code and releases its reservations
    expect(client.socket.closed).toEqual([1008]);
    expect(fixture.peers.get(ip)!.context.values.get("members")).toEqual([]);
  });

  test.each([
    "malformed",
    new ArrayBuffer(1),
    JSON.stringify({ Send: { destination: Array(32).fill(1), payload: [2] } }),
  ])("rejects unauthenticated or malformed frames", async (message) => {
    // Given: a peer that has not proven its identity
    const fixture = relayFixture();
    const client = await fixture.connect();

    // When: it sends an invalid frame or attempts to route before authentication
    await client.instance.webSocketMessage(asSocket(client.socket), message);

    // Then: it is closed without creating a peer registration or forwarding data
    expect(client.socket.closed).toHaveLength(1);
    expect([...fixture.peers.keys()]).toEqual([`ip:${"a".repeat(64)}`]);
  });

  test("rejects expired authentication and preserves deadline behavior after reconstruction", async () => {
    // Given: an unverified connection whose persisted deadline has elapsed
    const fixture = relayFixture();
    const client = await fixture.connect();
    fixture.advance(5_000);
    const restored = fixture.restoreGateway(client.identity);
    const log = spyOn(console, "info").mockImplementation(() => {});

    // When: its real alarm entrypoint checks the deadline
    await restored.alarm();

    // Then: the socket closes and the stable metadata-only event records the check
    expect(client.socket.closed).toEqual([1008]);
    expect(JSON.parse(String(log.mock.calls[0]![0]))).toEqual({
      event: "relay_auth_deadline_checked",
      activeSockets: 0,
    });
    log.mockRestore();
  });

  test("rejects a signature replayed against another connection's challenge", async () => {
    // Given: two independently issued relay challenges
    const fixture = relayFixture();
    const first = await fixture.connect();
    const second = await fixture.connect();
    const challenge = Uint8Array.from(JSON.parse(first.socket.sent[0]!).AuthChallenge);
    const identity = await identityResponse(challenge);

    // When: the first challenge's response is sent on the second connection
    await second.instance.webSocketMessage(
      asSocket(second.socket),
      JSON.stringify(identity.response),
    );

    // Then: the claimed key never receives a registration
    expect(second.socket.closed).toEqual([1008]);
    expect(fixture.peers.has(identity.fingerprint)).toBe(false);
  });

  test("allows same-identity forwarding without actor reentrancy deadlock and cleans send failures", async () => {
    // Given: a verified peer whose destination is itself
    const fixture = relayFixture();
    const client = await authenticated(fixture);

    // When: it routes to its own fingerprint and later its socket becomes unsendable
    await client.instance.webSocketMessage(asSocket(client.socket), send(client.fingerprint));
    expect(client.socket.sent).toHaveLength(2);
    client.socket.failSend = true;
    await fixture.peerRequest(client.fingerprint, "/deliver", {
      source: "b".repeat(64),
      destination: client.fingerprint,
      payload: [1],
    });

    // Then: failed fan-out removes the stale socket and its coordinator membership
    expect(client.socket.closed).toEqual([1011]);
    expect(fixture.peers.get(client.fingerprint)!.context.values.get("members")).toEqual([]);
  });

  test("cleans abnormal closes without transmitting reserved close status codes", async () => {
    // Given: an authenticated peer whose network connection terminates abnormally
    const fixture = relayFixture();
    const client = await authenticated(fixture);

    // When: the runtime reports the reserved 1006 close status
    await client.instance.webSocketClose(asSocket(client.socket), 1006);

    // Then: the close reply omits the forbidden code and releases both registrations
    expect(client.socket.closed).toEqual([undefined]);
    expect(fixture.peers.get(client.fingerprint)!.context.values.get("members")).toEqual([]);
  });

  test("rejects repeat authentication and ignores messages after a closed session", async () => {
    // Given: a verified peer
    const fixture = relayFixture();
    const client = await authenticated(fixture);

    // When: it attempts another authentication frame instead of a Send
    await client.instance.webSocketMessage(
      asSocket(client.socket),
      JSON.stringify({ AuthResponse: [{ cose_key_bytes: [1] }, { cose_sign1_bytes: [2] }] }),
    );
    await client.instance.webSocketMessage(asSocket(client.socket), send(client.fingerprint));

    // Then: the authenticated session is closed once and cannot forward afterward
    expect(client.socket.closed).toEqual([1008]);
    expect(client.socket.sent).toHaveLength(1);
  });

  test("validates private method inputs and does not expose a public internal routing path", async () => {
    // Given: an application binding, an unauthenticated socket and untrusted public requests
    const fixture = relayFixture();
    const client = await fixture.connect();

    // When: malformed coordinator actions or nonexistent gateway routes are invoked
    expect(
      (await fixture.peerRequest("b".repeat(64), "/register", { gateway: "bad" })).status,
    ).toBe(400);
    expect((await fixture.peerRequest("b".repeat(64), "/forward", { gateway: "bad" })).status).toBe(
      429,
    );
    expect((await fixture.peerRequest("b".repeat(64), "/unknown", {})).status).toBe(404);
    expect((await client.instance.fetch(new Request("https://internal/unknown"))).status).toBe(404);
    expect(
      (
        await worker.fetch(
          new Request("https://relay.test/deliver", { method: "POST", body: "forged" }),
          fixture.env,
        )
      ).status,
    ).toBe(404);

    // Then: no public endpoint can impersonate a verified peer or access private actor delivery
    expect(client.socket.sent).toHaveLength(1);
  });
});

test("isolates an unreachable fan-out target so another verified socket still receives the payload", async () => {
  // Given: two recipient gateways with one fingerprint, of which one binding temporarily fails
  const fixture = relayFixture();
  const sender = await authenticated(fixture);
  const first = await fixture.connect();
  const second = await fixture.connect();
  const fingerprint = "b".repeat(64);
  for (const client of [first, second]) {
    client.socket.serializeAttachment({
      ...(client.socket.deserializeAttachment() as object),
      fingerprint,
    });
    await fixture.peerRequest(fingerprint, "/register", { gateway: client.identity, fingerprint });
  }
  const get = fixture.env.CONNECTION_GATEWAY_DO.get;
  fixture.env.CONNECTION_GATEWAY_DO.get = (id) =>
    id.toString() === first.identity
      ? {
          fetch: async () => {
            throw new Error("Synthetic unavailable binding");
          },
        }
      : get(id);

  // When: an authenticated sender fans out one opaque message
  await sender.instance.webSocketMessage(asSocket(sender.socket), send(fingerprint));

  // Then: the healthy recipient receives it and transient unreachability does not authorize a sixth socket
  expect(second.socket.sent).toHaveLength(2);
  expect(sender.socket.closed).toEqual([]);
  expect(fixture.peers.get(fingerprint)!.context.values.get("members")).toHaveLength(2);
});

test("routes only upgrade requests and keeps native production activation disabled", async () => {
  // Given: the actual Worker router with explicit local or production configuration
  const fixture = relayFixture();
  const upgrade = () =>
    new Request("https://relay.test/ws?fingerprint=forged", {
      headers: {
        Upgrade: "websocket",
        "CF-Connecting-IP": "x".repeat(50),
        "x-relay-ip-key": "forged",
      },
    });

  // When: health, wrong method, missing upgrade and gated activation requests arrive
  expect((await worker.fetch(new Request("https://relay.test/health"), fixture.env)).status).toBe(
    200,
  );
  expect(
    (await worker.fetch(new Request("https://relay.test/ws", { method: "POST" }), fixture.env))
      .status,
  ).toBe(405);
  expect((await worker.fetch(new Request("https://relay.test/ws"), fixture.env)).status).toBe(426);
  expect((await worker.fetch(upgrade(), { ...fixture.env, APP_ENV: "production" })).status).toBe(
    503,
  );
  expect((await worker.fetch(upgrade())).status).toBe(503);

  // Then: local upgrades allocate a fresh gateway using only server-derived IP metadata
  expect((await worker.fetch(upgrade(), fixture.env)).status).toBe(101);
  expect(
    (
      await worker.fetch(
        new Request("https://relay.test/", { headers: { Upgrade: "websocket" } }),
        fixture.env,
      )
    ).status,
  ).toBe(101);
  expect(fixture.gateways.size).toBe(2);
});

test("does not free a live fingerprint slot when the liveness probe is temporarily unavailable", async () => {
  // Given: five registered gateways and a temporary liveness-probe failure
  const fixture = relayFixture();
  const clients: Array<Awaited<ReturnType<typeof fixture.connect>>> = [];
  const fingerprint = "b".repeat(64);
  for (let index = 0; index < 6; index++) {
    const client = await fixture.connect();
    client.socket.serializeAttachment({
      ...(client.socket.deserializeAttachment() as object),
      fingerprint,
    });
    clients.push(client);
    if (index < 5)
      await fixture.peerRequest(fingerprint, "/register", {
        gateway: client.identity,
        fingerprint,
      });
  }
  const get = fixture.env.CONNECTION_GATEWAY_DO.get;
  fixture.env.CONNECTION_GATEWAY_DO.get = (id) =>
    id.toString() === clients[0]!.identity
      ? { fetch: async () => new Response(null, { status: 503 }) }
      : get(id);

  // When: a sixth connection asks to join the same fingerprint
  const response = await fixture.peerRequest(fingerprint, "/register", {
    gateway: clients[5]!.identity,
    fingerprint,
  });

  // Then: uncertainty keeps the existing slot occupied instead of exceeding the five-socket cap
  expect(response.status).toBe(429);
  expect(fixture.peers.get(fingerprint)!.context.values.get("members")).toHaveLength(5);
});

test("cleans runtime socket errors and rejects malformed private delivery inputs", async () => {
  // Given: an authenticated gateway and a private delivery carrying an invalid source
  const fixture = relayFixture();
  const client = await authenticated(fixture);

  // When: invalid internal metadata or a runtime socket error is delivered
  expect(
    (
      await client.instance.fetch(
        new Request("https://internal/deliver", {
          method: "POST",
          body: JSON.stringify({ source: "bad", destination: client.fingerprint, payload: [1] }),
        }),
      )
    ).status,
  ).toBe(400);
  await client.instance.webSocketError(asSocket(client.socket));

  // Then: the peer is closed with a fixed error code and no stale registration survives
  expect(client.socket.closed).toEqual([1011]);
  expect(fixture.peers.get(client.fingerprint)!.context.values.get("members")).toEqual([]);
});

test("reclaims a confirmed dead slot even when another liveness probe throws", async () => {
  // Given: a full fingerprint with one closed gateway, one temporarily unreachable gateway and three healthy peers
  const fixture = relayFixture();
  const clients: Array<Awaited<ReturnType<typeof fixture.connect>>> = [];
  const fingerprint = "b".repeat(64);
  for (let index = 0; index < 6; index++) {
    const client = await fixture.connect();
    client.socket.serializeAttachment({
      ...(client.socket.deserializeAttachment() as object),
      fingerprint,
    });
    clients.push(client);
    if (index < 5)
      await fixture.peerRequest(fingerprint, "/register", {
        gateway: client.identity,
        fingerprint,
      });
  }
  clients[0]!.socket.close();
  const get = fixture.env.CONNECTION_GATEWAY_DO.get;
  fixture.env.CONNECTION_GATEWAY_DO.get = (id) =>
    id.toString() === clients[1]!.identity
      ? {
          fetch: async () => {
            throw new Error("Synthetic probe outage");
          },
        }
      : get(id);

  // When: a replacement connection asks for the independently confirmed free slot
  const response = await fixture.peerRequest(fingerprint, "/register", {
    gateway: clients[5]!.identity,
    fingerprint,
  });

  // Then: the confirmed dead gateway is replaced and the uncertain live gateway keeps its reservation
  expect(response.status).toBe(204);
  const members = fixture.peers.get(fingerprint)!.context.values.get("members") as string[];
  expect(members).not.toContain(clients[0]!.identity);
  expect(members).toContain(clients[1]!.identity);
  expect(members).toContain(clients[5]!.identity);
  expect(members).toHaveLength(5);
});

test("releases fingerprint membership even if independent IP cleanup is temporarily unavailable", async () => {
  // Given: an authenticated peer whose IP admission actor temporarily rejects cleanup
  const fixture = relayFixture();
  const client = await authenticated(fixture);
  const get = fixture.env.PEER_RELAY_DO.get;
  fixture.env.PEER_RELAY_DO.get = (id) =>
    id.toString().startsWith("ip:")
      ? {
          fetch: async () => {
            throw new Error("Synthetic cleanup outage");
          },
        }
      : get(id);

  // When: the socket closes normally
  await client.instance.webSocketClose(asSocket(client.socket), 1000);

  // Then: its verified fingerprint slot is independently released without an unhandled event failure
  expect(client.socket.closed).toEqual([1000]);
  expect(fixture.peers.get(client.fingerprint)!.context.values.get("members")).toEqual([]);
});

test("does not resurrect a session closed while its authentication proof is being verified", async () => {
  // Given: a valid proof whose verification is delayed while the peer disconnects
  const fixture = relayFixture();
  const client = await fixture.connect();
  const challenge = Uint8Array.from(JSON.parse(client.socket.sent[0]!).AuthChallenge);
  const identity = await identityResponse(challenge);
  const verify = protocol.verifyIdentity;
  let release!: () => void;
  let entered!: () => void;
  const waiting = new Promise<void>((resolve) => {
    release = resolve;
  });
  const started = new Promise<void>((resolve) => {
    entered = resolve;
  });
  const delayed = spyOn(protocol, "verifyIdentity").mockImplementation(async (...args) => {
    entered();
    await waiting;
    return await verify(...args);
  });
  try {
    const authentication = client.instance.webSocketMessage(
      asSocket(client.socket),
      JSON.stringify(identity.response),
    );
    await started;

    // When: the socket closes before the already-valid verification finishes
    await client.instance.webSocketClose(asSocket(client.socket), 1000);
    release();
    await authentication;

    // Then: the terminal attachment stays closed and no fingerprint slot is registered afterward
    expect(client.socket.deserializeAttachment()).toMatchObject({
      closed: true,
      fingerprint: null,
    });
    expect(fixture.peers.has(identity.fingerprint)).toBe(false);
  } finally {
    release();
    delayed.mockRestore();
  }
});

test("enforces the authentication deadline again after asynchronous verification", async () => {
  // Given: a valid proof that starts before the authentication deadline
  const fixture = relayFixture();
  const client = await fixture.connect();
  const challenge = Uint8Array.from(JSON.parse(client.socket.sent[0]!).AuthChallenge);
  const identity = await identityResponse(challenge);
  const verify = protocol.verifyIdentity;
  const delayed = spyOn(protocol, "verifyIdentity").mockImplementation(async (...args) => {
    fixture.advance(5_000);
    return await verify(...args);
  });
  try {
    // When: verification completes after the absolute deadline, before the alarm is delivered
    await client.instance.webSocketMessage(
      asSocket(client.socket),
      JSON.stringify(identity.response),
    );

    // Then: a late proof cannot cancel the deadline and create an authenticated connection
    expect(client.socket.closed).toEqual([1008]);
    expect(fixture.peers.has(identity.fingerprint)).toBe(false);
  } finally {
    delayed.mockRestore();
  }
});

test("cleans an accepted socket when IP admission fails before returning an upgrade", async () => {
  // Given: the IP admission dependency is temporarily unavailable
  const fixture = relayFixture();
  const get = fixture.env.PEER_RELAY_DO.get;
  fixture.env.PEER_RELAY_DO.get = (id) =>
    id.toString().startsWith("ip:")
      ? {
          fetch: async (incoming) => {
            if (
              new URL(typeof incoming === "string" ? incoming : incoming.url).pathname === "/admit"
            )
              throw new Error("Synthetic admission outage");
            return await get(id).fetch(incoming);
          },
        }
      : get(id);

  // When: an upgrade is attempted during that outage
  const response = await fixture.connect();

  // Then: it fails explicitly without leaving an accepted unauthenticated socket behind
  expect(response.response.status).toBe(503);
  expect(response.socket.closed).toEqual([1011]);
  expect(response.socket.deserializeAttachment()).toMatchObject({ closed: true });
});

test("releases a fingerprint registration that finishes after the session closed", async () => {
  // Given: a verified proof waiting for its fingerprint coordinator to finish registration
  const fixture = relayFixture();
  const client = await fixture.connect();
  const identity = await identityResponse(
    Uint8Array.from(JSON.parse(client.socket.sent[0]!).AuthChallenge),
  );
  const get = fixture.env.PEER_RELAY_DO.get;
  let release!: () => void;
  let entered!: () => void;
  const waiting = new Promise<void>((resolve) => {
    release = resolve;
  });
  const started = new Promise<void>((resolve) => {
    entered = resolve;
  });
  fixture.env.PEER_RELAY_DO.get = (id) => ({
    fetch: async (incoming) => {
      if (
        new URL(typeof incoming === "string" ? incoming : incoming.url).pathname === "/register"
      ) {
        entered();
        await waiting;
      }
      return await get(id).fetch(incoming);
    },
  });
  const authentication = client.instance.webSocketMessage(
    asSocket(client.socket),
    JSON.stringify(identity.response),
  );
  await started;

  // When: close cleanup completes before the coordinator commits the pending registration
  await client.instance.webSocketClose(asSocket(client.socket), 1000);
  release();
  await authentication;

  // Then: the late registration is released and the closed connection keeps no slot
  expect(client.socket.deserializeAttachment()).toMatchObject({ closed: true });
  expect(fixture.peers.get(identity.fingerprint)!.context.values.get("members")).toEqual([]);
});

test("bounds pending client messages while a downstream coordinator is stalled", async () => {
  // Given: one authenticated sender blocked on an IP message-budget call
  const fixture = relayFixture();
  const client = await authenticated(fixture);
  const get = fixture.env.PEER_RELAY_DO.get;
  let release!: () => void;
  let entered!: () => void;
  const waiting = new Promise<void>((resolve) => {
    release = resolve;
  });
  const started = new Promise<void>((resolve) => {
    entered = resolve;
  });
  fixture.env.PEER_RELAY_DO.get = (id) => ({
    fetch: async (incoming) => {
      if (
        id.toString().startsWith("ip:") &&
        new URL(typeof incoming === "string" ? incoming : incoming.url).pathname === "/message"
      ) {
        entered();
        await waiting;
      }
      return await get(id).fetch(incoming);
    },
  });
  const messages = [
    client.instance.webSocketMessage(asSocket(client.socket), send(client.fingerprint)),
  ];
  await started;
  try {
    // When: the same connection bursts more messages before any rate decision can complete
    for (let index = 0; index < 15; index++)
      messages.push(
        client.instance.webSocketMessage(asSocket(client.socket), send(client.fingerprint)),
      );
    expect(client.socket.closed).toEqual([]);
    messages.push(
      client.instance.webSocketMessage(asSocket(client.socket), send(client.fingerprint)),
    );
    await Promise.resolve();

    // Then: overflow closes the connection immediately rather than retaining an unbounded promise queue
    expect(client.socket.closed).toEqual([1008]);
  } finally {
    release();
    await Promise.all(messages);
  }
  // And: no queued frame is forwarded after the overflow closes the session
  expect(client.socket.sent).toHaveLength(1);
});

test("keeps the absolute authentication alarm active while registration is pending", async () => {
  // Given: a verified proof blocked on its fingerprint registration
  const fixture = relayFixture();
  const client = await fixture.connect();
  const identity = await identityResponse(
    Uint8Array.from(JSON.parse(client.socket.sent[0]!).AuthChallenge),
  );
  const get = fixture.env.PEER_RELAY_DO.get;
  let release!: () => void;
  let entered!: () => void;
  const waiting = new Promise<void>((resolve) => {
    release = resolve;
  });
  const started = new Promise<void>((resolve) => {
    entered = resolve;
  });
  fixture.env.PEER_RELAY_DO.get = (id) => ({
    fetch: async (incoming) => {
      if (
        new URL(typeof incoming === "string" ? incoming : incoming.url).pathname === "/register"
      ) {
        entered();
        await waiting;
      }
      return await get(id).fetch(incoming);
    },
  });
  const authentication = client.instance.webSocketMessage(
    asSocket(client.socket),
    JSON.stringify(identity.response),
  );
  await started;
  const log = spyOn(console, "info").mockImplementation(() => {});
  try {
    // When: the deadline alarm fires before registration completes
    fixture.advance(5_000);
    await client.instance.alarm();

    // Then: verification alone does not remove the deadline or leave the session open
    expect(client.socket.closed).toEqual([1008]);
  } finally {
    release();
    await authentication;
    log.mockRestore();
  }
  // And: a registration finishing after the deadline keeps no reservation
  expect(fixture.peers.get(identity.fingerprint)!.context.values.get("members")).toEqual([]);
});

test("releases IP admission that completes after its absolute deadline", async () => {
  // Given: admission takes the entire authentication deadline to finish
  const fixture = relayFixture();
  const get = fixture.env.PEER_RELAY_DO.get;
  fixture.env.PEER_RELAY_DO.get = (id) => ({
    fetch: async (incoming) => {
      const response = await get(id).fetch(incoming);
      if (new URL(typeof incoming === "string" ? incoming : incoming.url).pathname === "/admit")
        fixture.advance(5_000);
      return response;
    },
  });

  // When: the delayed admission result arrives
  const client = await fixture.connect();

  // Then: no late challenge is issued and both the socket and its IP reservation are released
  expect(client.response.status).toBe(503);
  expect(client.socket.closed).toEqual([1008]);
  expect(client.socket.sent).toEqual([]);
  expect(fixture.peers.get(`ip:${"a".repeat(64)}`)!.context.values.get("members")).toEqual([]);
});

test("does not treat a restored incomplete registration as an authenticated session", async () => {
  // Given: routing state survived a restart before the authentication completion marker was committed
  const fixture = relayFixture();
  const client = await authenticated(fixture);
  client.socket.serializeAttachment({
    ...(client.socket.deserializeAttachment() as object),
    authenticated: false,
  });
  const restored = fixture.restoreGateway(client.identity);

  // When: the old socket tries to forward using its partially stored fingerprint
  await restored.webSocketMessage(asSocket(client.socket), send(client.fingerprint));

  // Then: incomplete authentication fails closed even when coordinator membership survived
  expect(client.socket.closed).toEqual([1008]);
  expect(client.socket.sent).toHaveLength(1);
  expect(fixture.peers.get(client.fingerprint)!.context.values.get("members")).toEqual([]);
});
