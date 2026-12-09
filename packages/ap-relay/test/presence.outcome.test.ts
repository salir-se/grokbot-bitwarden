// Outcome tests: actual Worker, WebSockets, Durable Objects, D1 batch and KV through local workerd.
// outcome-flags: APP_ENV local enables synthetic relay traffic; native production remains disabled.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { resolve } from "node:path";

import { startLocalWrangler } from "../../../scripts/test/wrangler-harness.ts";
import { identityResponse } from "./fixtures.ts";

let runtime: Awaited<ReturnType<typeof startLocalWrangler>>;
beforeAll(async () => {
  runtime = await startLocalWrangler(resolve(import.meta.dir, "presence-worker/wrangler.toml"));
}, 30_000);
afterAll(async () => {
  if (runtime) await runtime.stop();
});
function nextMessage(socket: WebSocket): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const cleanup = () => {
      clearTimeout(timer);
      socket.removeEventListener("message", message);
      socket.removeEventListener("close", closed);
    };
    const message = (event: MessageEvent) => {
      cleanup();
      resolve(JSON.parse(String(event.data)));
    };
    const closed = () => {
      cleanup();
      reject(new Error("Closed"));
    };
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error("No reply"));
    }, 3_000);
    socket.addEventListener("message", message);
    socket.addEventListener("close", closed);
  });
}
async function openPeer() {
  const socket = new WebSocket(runtime.url.replace("http:", "ws:") + "/ws");
  const challenge = Uint8Array.from(
    ((await nextMessage(socket)) as { AuthChallenge: number[] }).AuthChallenge,
  );
  const identity = await identityResponse(challenge);
  socket.send(JSON.stringify(identity.response));
  const ready = nextMessage(socket);
  socket.send(
    JSON.stringify({
      Send: { destination: [...Buffer.from(identity.fingerprint, "hex")], payload: [1] },
    }),
  );
  await ready;
  const session = Buffer.from(await crypto.subtle.digest("SHA-256", challenge)).toString("hex");
  return { socket, fingerprint: identity.fingerprint, session };
}
async function signedControl(body: object, url = "/fixture/control") {
  // RFC8032 synthetic seed, independently imported via WebCrypto rather than the production verifier.
  const pkcs8 = Buffer.from(
    "302e020100300506032b6570042204209d61b19deffd5a60ba844af492ec2cc44449c5697b326919703bac031cae7f60",
    "hex",
  );
  const key = await crypto.subtle.importKey("pkcs8", pkcs8, "Ed25519", false, ["sign"]);
  const text = JSON.stringify(body),
    digest = Buffer.from(
      await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)),
    ).toString("hex");
  const signature = await crypto.subtle.sign(
    "Ed25519",
    key,
    new TextEncoder().encode(`POST\n/control/presence\nhttps://relay.example.test\n${digest}`),
  );
  return fetch(runtime.url + url, {
    method: "POST",
    body: text,
    headers: {
      "content-type": "application/json",
      "x-relay-signature": Buffer.from(signature).toString("base64"),
      "CF-Client-Cert-Sha256": "a".repeat(64),
    },
  });
}
test("real relay scopes canonical presence to a signed mTLS controller binding and rejects tenant substitution", async () => {
  // Given: actual authenticated receiver and UserClient sockets in independent fingerprint actors
  const receiver = await openPeer(),
    peer = await openPeer();
  const c = {
    version: 1,
    action: "register",
    controller_id: "controllerA",
    user_id: "tenantA:owner",
    connection_id: "bwc_01ARZ3NDEKTSV4RRFFQ69G5FAV",
    receiver: receiver.fingerprint,
    peer: peer.fingerprint,
    epoch: "epoch-0123456789abcdef",
    relay_session: receiver.session,
    generation: 1,
    issued_at: Date.now(),
    expires_at: Date.now() + 90_000,
    nonce: crypto.randomUUID(),
    audience: "https://relay.example.test",
  };
  try {
    // When: an authenticated controller registers its exact owner and live receiver session
    expect((await signedControl(c)).status).toBe(204);
    const result = nextMessage(receiver.socket);
    receiver.socket.send(
      JSON.stringify({
        type: "PeerStatus",
        profile: "grokbot-presence-v1",
        request_id: "presence",
        fingerprint: peer.fingerprint,
      }),
    );

    // Then: the canonical correlated response proves cluster-coordinator liveness
    expect(await result).toEqual({
      type: "PeerStatusResponse",
      profile: "grokbot-presence-v1",
      request_id: "presence",
      fingerprint: peer.fingerprint,
      online: true,
    });

    // And: tenant substitution and public certificate headers cannot register another authority
    expect(
      (await signedControl({ ...c, user_id: "tenantB:owner", nonce: crypto.randomUUID() })).status,
    ).toBe(403);
    expect((await signedControl(c, "/control/presence")).status).toBe(403);
    const closed = new Promise<number>((resolve) =>
      receiver.socket.addEventListener("close", (e) => resolve(e.code), { once: true }),
    );
    receiver.socket.send(
      JSON.stringify({
        type: "PeerStatus",
        profile: "grokbot-presence-v1",
        request_id: "foreign",
        fingerprint: "f".repeat(64),
      }),
    );
    expect(await closed).toBe(1008);
  } finally {
    receiver.socket.close();
    peer.socket.close();
  }
}, 10_000);

test("real Durable Object consumes a signed guard nonce atomically under concurrent replay", async () => {
  // Given: a live receiver connection registered to the authenticated controller owner
  const receiver = await openPeer();
  const base = {
    version: 1,
    controller_id: "controllerA",
    user_id: "tenantA:owner",
    connection_id: "bwc_01ARZ3NDEKTSV4RRFFQ69G5FAW",
    issued_at: Date.now(),
    nonce: crypto.randomUUID(),
    audience: "https://relay.example.test",
  };
  try {
    expect(
      (
        await signedControl({
          ...base,
          action: "register",
          receiver: receiver.fingerprint,
          peer: "c".repeat(64),
          epoch: "epoch-guard-0123456789",
          relay_session: receiver.session,
          generation: 1,
          expires_at: Date.now() + 90_000,
        })
      ).status,
    ).toBe(204);
    const policy = {
      ...base,
      nonce: crypto.randomUUID(),
      action: "guard_policy",
      killSwitch: { active: true },
    };

    // When: two copies of the same authenticated policy command arrive concurrently
    const attempts = await Promise.all([signedControl(policy), signedControl(policy)]);

    // Then: exactly one mutates the owner's guard; the other is refused as a replay
    expect(attempts.map((response) => response.status).sort()).toEqual([200, 403]);

    // And: other configured controller/user principals cannot mutate this registered owner's policy
    for (const principal of [{ controller_id: "controllerB" }, { user_id: "tenantB:owner" }]) {
      const foreign = await signedControl({
        ...policy,
        ...principal,
        nonce: crypto.randomUUID(),
        killSwitch: { active: false },
      });
      expect(foreign.status).toBe(403);
    }

    // And: an explicitly fresh owner command can still read the resulting policy
    const diagnostics = await signedControl({
      ...base,
      nonce: crypto.randomUUID(),
      action: "guard_diagnostics",
    });
    expect(diagnostics.status).toBe(200);
    expect(
      ((await diagnostics.json()) as { killSwitch: { active: boolean } }).killSwitch.active,
    ).toBe(true);
  } finally {
    receiver.socket.close();
  }
}, 10_000);

test("actual Cron purges bounded retained D1 metadata and writes only retention health to KV", async () => {
  // Given: real D1 has old audit/terminal grant metadata alongside active work and revocation evidence
  const sql = async (statements: Array<{ source: string; params?: unknown[] }>) => {
    const response = await fetch(runtime.url + "/fixture/sql", {
      method: "POST",
      body: JSON.stringify(statements),
    });
    expect(response.ok).toBe(true);
    return response.json() as Promise<Array<{ results: unknown[] }>>;
  };
  const statements: Array<{ source: string; params?: unknown[] }> = [];
  const folder = resolve(import.meta.dir, "../../../migrations");
  for (const name of Array.from(new Bun.Glob("*.sql").scanSync(folder)).sort()) {
    const source = (await Bun.file(resolve(folder, name)).text()).replace(/--[^\n]*/g, "");
    statements.push(
      ...source
        .split(";")
        .map((source) => source.trim())
        .filter(Boolean)
        .map((source) => ({ source })),
    );
  }
  await sql(statements);
  await sql(
    Array.from({ length: 61 }, (_, i) => ({
      source:
        "INSERT INTO credential_audit(event_ref,at,user_id,type,outcome) VALUES(?, '2000-01-01T00:00:00.000Z','owner','request_created','ok')",
      params: [`audit-${i}`],
    })),
  );
  await sql(
    ["denied", "pending"].map((state) => ({
      source:
        "INSERT INTO credential_grant(entry_id,request_id,user_id,conversation_id,agent_id,browser_id,website_origin,reason,query_kind,state,proto_request_id,requested_at) VALUES(?, 'request','owner','conversation','agent','browser','https://example.test','test','domain',?,'proto','2000-01-01T00:00:00.000Z')",
      params: [state, state],
    })),
  );
  await sql([
    {
      source:
        "INSERT INTO revoked_connection_ids VALUES('revoked','owner','2000-01-01T00:00:00.000Z','user_disconnect')",
    },
  ]);

  // When: the actual scheduled handler drains retained rows in bounded native D1 batches
  const response = await fetch(runtime.url + "/fixture/cron", { method: "POST" });
  expect(response.ok).toBe(true);
  const status = (await response.json()) as {
    at: string;
    counts: { audit: number; grants: number; connections: number };
  };

  // Then: all sixty-one old audit rows are removed while pending work and the revocation ledger survive
  expect(status.counts).toEqual({ audit: 61, grants: 1, connections: 0 });
  const counts = await sql(
    ["credential_audit", "credential_grant", "revoked_connection_ids"].map((table) => ({
      source: `SELECT count(*) AS count FROM ${table}`,
    })),
  );
  expect(counts.map((c) => c.results)).toEqual([[{ count: 0 }], [{ count: 1 }], [{ count: 1 }]]);
  expect(Object.keys(status).sort()).toEqual(["at", "counts"]);
}, 10_000);
