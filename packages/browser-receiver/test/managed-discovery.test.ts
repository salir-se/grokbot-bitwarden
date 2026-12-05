import { expect, test } from "bun:test";

import {
  createConnectionId,
  type DiscoveryAuthorizationRequestBody,
  MANAGED_DISCOVERY_PROFILE,
  type ManagedPeerMessage,
  publicSigningKey,
  sanitizeDiscoveryItemName,
  SecretBytes,
  signMetadata,
} from "@salir/gbb-common/browser";

import { ManagedDiscoveryTasks } from "../src/managed-discovery.ts";

function fixture(held: readonly SecretBytes[] = []) {
  const receiverKey = SecretBytes.fromBytes(crypto.getRandomValues(new Uint8Array(32)));
  const authorityKey = SecretBytes.fromBytes(crypto.getRandomValues(new Uint8Array(32)));
  let time = Date.now();
  const scope = {
    user_id: "owner",
    connection_id: createConnectionId(),
    conversation_id: "c".repeat(128),
    agent_id: "a".repeat(128),
    browser_id: "b".repeat(128),
    receiver_epoch: crypto.randomUUID(),
  };
  const binding = {
    authority_id: crypto.randomUUID(),
    user_id: scope.user_id,
    connection_id: scope.connection_id,
    receiver_epoch: scope.receiver_epoch,
    enrollment_ref: crypto.randomUUID(),
    generation: 1,
    peer_fingerprint: "a".repeat(64),
    profile: MANAGED_DISCOVERY_PROFILE,
  } as const;
  const sent: ManagedPeerMessage[] = [];
  let live = true,
    checkpointed = true;
  const tasks = new ManagedDiscoveryTasks({
    binding,
    authorityPublicKey: publicSigningKey(authorityKey),
    sign: (body) => signMetadata(receiverKey, body),
    send: (message) => {
      sent.push(message);
    },
    live: () => live,
    checkpointReady: () => checkpointed,
    heldCredentials: () => held,
    now: () => time,
    fault: () => {
      live = false;
    },
  });
  const authorize = (
    request: { body: DiscoveryAuthorizationRequestBody },
    patch: Record<string, unknown> = {},
  ) => {
    const body = {
      ...request.body,
      purpose: "gbb-discovery-authorization-v1",
      issued_at: time,
      expires_at: Math.min(time + 5000, request.body.operation_expires_at),
      ...patch,
    };
    return { body, signature: signMetadata(authorityKey, body) };
  };
  function close() {
    tasks.revoke();
    receiverKey.zeroize();
    authorityKey.zeroize();
  }
  return {
    tasks,
    scope,
    sent,
    authorize,
    close,
    now: () => time,
    advance: (delta: number) => {
      time += delta;
    },
    checkpoint: (value: boolean) => {
      checkpointed = value;
    },
    stop: () => {
      live = false;
    },
  };
}
async function tick() {
  for (let i = 0; i < 10; i++) await Promise.resolve();
}

test("receiver discovery sends no managed traffic without an independent authorization", async () => {
  // Given: the receiver has a pending search but no host boolean can authorize its paired peer profile.
  const f = fixture();
  try {
    const id = crypto.randomUUID();
    f.tasks.startSearch(f.scope, { query: "work" }, id, 1);
    await tick();
    const pending = f.tasks.poll(f.scope, id);
    expect(pending.state === "pending" && !!pending.check).toBe(true);
    expect(f.sent.length).toBe(0);

    // When: the authority reports that this is a stock or unconfigured peer profile.
    f.tasks.answer(f.scope, id, { denied: "FEATURE_UNAVAILABLE" });
    await tick();

    // Then: the search fails without a speculative capability probe or raw-item mapping.
    const refused = f.tasks.poll(f.scope, id);
    expect(refused.state === "error" && refused.code === "FEATURE_UNAVAILABLE").toBe(true);
    expect(f.sent.length).toBe(0);
  } finally {
    f.close();
  }
});

test("every awaited managed response requires a fresh signed check before public metadata", async () => {
  // Given: the receiver owns a search scope and the peer returns only bounded metadata.
  const f = fixture();
  const rawId = crypto.randomUUID(),
    id = crypto.randomUUID();
  const nonces = new Set<string>();
  try {
    f.tasks.startSearch(f.scope, { query: "work" }, id, 1);
    let result: ReturnType<typeof f.tasks.poll> | undefined;

    // When: the controller relays each independent authorization and the managed peer replies.
    for (let step = 0; step < 30; step++) {
      await tick();
      result = f.tasks.poll(f.scope, id);
      expect(JSON.stringify(result).includes(rawId)).toBe(false);
      if (result.state === "complete") break;
      if (result.state === "error") throw new Error("TEST_DISCOVERY_ERROR");
      if (result.check) {
        expect(nonces.has(result.check.body.check_nonce)).toBe(false);
        nonces.add(result.check.body.check_nonce);
        f.tasks.answer(f.scope, id, f.authorize(result.check, { expires_at: f.now() + 1000 }));
      }
      const request = f.sent.shift();
      if (request?.kind === "capabilities-request")
        f.tasks.accept({
          ...request,
          kind: "capabilities-response",
          features: [
            "metadata-search-v1",
            "credential-query-id-v0",
            "explicit-owner-fixture-decision-v1",
          ],
        });
      if (request?.kind === "credential-discover") {
        const { query, limit, ...common } = request;
        f.tasks.accept({
          ...common,
          kind: "credential-discover-response",
          status: "ok",
          items: [{ id: rawId, name: "Work login", hosts: ["example.test"] }],
          truncated: false,
        });
      }
    }

    // Then: multiple fresh checks guard a strict public projection, with no raw vault identifier.
    expect(nonces.size >= 5).toBe(true);
    expect(result?.state === "complete" && result.result?.items[0]?.name === "Work login").toBe(
      true,
    );
    expect(JSON.stringify(result).includes(rawId)).toBe(false);
    // And: cached metadata cannot be first published after its last signed permit expires.
    f.advance(1001);
    expect(f.tasks.poll(f.scope, id).state).toBe("error");
    f.tasks.cancelScope(f.scope);
    expect(f.tasks.poll(f.scope, id).state).toBe("error");
  } finally {
    f.close();
  }
});

test("stale permit replay, missing checkpoint and foreign context cannot complete a pending operation", async () => {
  // Given: a search is pending under an exact receiver-generated challenge.
  const f = fixture();
  try {
    const id = crypto.randomUUID();
    f.tasks.startSearch(f.scope, { query: "work" }, id, 1);
    await tick();
    const state = f.tasks.poll(f.scope, id);
    if (!state.check) throw new Error("TEST_CHALLENGE");
    expect(() => f.tasks.poll({ ...f.scope, conversation_id: "other" }, id)).toThrow("GRANT_GONE");

    // When: the host answers an uncommitted state with a valid signature for an older challenge.
    f.checkpoint(false);
    f.tasks.answer(f.scope, id, f.authorize(state.check, { check_nonce: crypto.randomUUID() }));
    await tick();

    // Then: no plaintext projection or managed traffic can be published from that answer.
    const refused = f.tasks.poll(f.scope, id);
    expect(refused.state === "error" && refused.code === "FEATURE_UNAVAILABLE").toBe(true);
    expect(f.sent.length).toBe(0);
  } finally {
    f.close();
  }
});

test("a valid check racing another Noise state change requires a fresh challenge instead of publishing or dropping the operation", async () => {
  // Given: a live search has an independently signed check while another frame makes checkpoint state dirty.
  const f = fixture();
  try {
    const id = crypto.randomUUID();
    f.tasks.startSearch(f.scope, { query: "work" }, id, 1);
    await tick();
    const initial = f.tasks.poll(f.scope, id);
    if (!initial.check) throw new Error("TEST_CHALLENGE");
    f.checkpoint(false);

    // When: this otherwise valid authorization arrives before the latest state is independently acknowledged.
    f.tasks.answer(f.scope, id, f.authorize(initial.check));
    await tick();
    const pending = f.tasks.poll(f.scope, id);

    // Then: it waits behind a fresh nonce and never dispatches under an uncommitted check.
    expect(
      pending.state === "pending" &&
        !!pending.check &&
        pending.check.body.check_nonce !== initial.check.body.check_nonce,
    ).toBe(true);
    expect(f.sent.length).toBe(0);
    f.checkpoint(true);
    f.tasks.answer(f.scope, id, f.authorize(pending.check!));
    await tick();
    expect(f.tasks.poll(f.scope, id).state).toBe("pending");
  } finally {
    f.close();
  }
});

test("a mismatched encrypted capability correlation fences the receiver operation", async () => {
  // Given: only independently authorized traffic has reached the paired managed capability exchange.
  const f = fixture();
  try {
    const id = crypto.randomUUID();
    f.tasks.startSearch(f.scope, { query: "work" }, id, 1);
    let request: ManagedPeerMessage | undefined;
    for (let step = 0; step < 10 && !request; step++) {
      await tick();
      const state = f.tasks.poll(f.scope, id);
      if (state.check) f.tasks.answer(f.scope, id, f.authorize(state.check));
      await tick();
      request = f.sent.shift();
    }
    if (request?.kind !== "capabilities-request") throw new Error("TEST_CAPABILITY_REQUEST");

    // When: the authenticated peer replies under a different scope digest.
    f.tasks.accept({
      ...request,
      kind: "capabilities-response",
      scopeDigest: "b".repeat(64),
      features: [
        "metadata-search-v1",
        "credential-query-id-v0",
        "explicit-owner-fixture-decision-v1",
      ],
    });
    await tick();

    // Then: the operation cannot publish or negotiate another release in this fenced receiver.
    const result = f.tasks.poll(f.scope, id);
    expect(result.state === "error" && result.code === "PROTOCOL_ERROR").toBe(true);
    expect(f.tasks.available).toBe(false);
    expect(() => f.tasks.startSearch(f.scope, { query: "work" }, crypto.randomUUID(), 1)).toThrow(
      "NOT_CONNECTED",
    );
  } finally {
    f.close();
  }
});

/** Drives one search through every signed check until the managed peer's metadata is final. */
async function searchWith(
  f: ReturnType<typeof fixture>,
  items: Array<{ id: string; name: string; hosts: string[] }>,
) {
  const id = crypto.randomUUID();
  f.tasks.startSearch(f.scope, { query: "work" }, id, 1);
  let result: ReturnType<typeof f.tasks.poll> = f.tasks.poll(f.scope, id);
  for (let step = 0; step < 30 && result.state === "pending"; step++) {
    await tick();
    result = f.tasks.poll(f.scope, id);
    if (result.state === "pending" && result.check)
      f.tasks.answer(f.scope, id, f.authorize(result.check, { expires_at: f.now() + 1000 }));
    const request = f.sent.shift();
    if (request?.kind === "capabilities-request")
      f.tasks.accept({
        ...request,
        kind: "capabilities-response",
        features: [
          "metadata-search-v1",
          "credential-query-id-v0",
          "explicit-owner-fixture-decision-v1",
        ],
      });
    if (request?.kind === "credential-discover") {
      const { query, limit, ...common } = request;
      f.tasks.accept({
        ...common,
        kind: "credential-discover-response",
        status: "ok",
        items,
        truncated: false,
      });
    }
  }
  return result;
}

const heldValue = (username: string, password: string) =>
  SecretBytes.fromBytes(new TextEncoder().encode(JSON.stringify({ username, password })));

test.each([
  ["password", (u: string, p: string) => ({ name: `Other ${p}`, hosts: ["example.test"] })],
  ["username", (u: string, p: string) => ({ name: `Other ${u}`, hosts: ["example.test"] })],
  ["host", (u: string, p: string) => ({ name: "Other login", hosts: [`${p}.test`] })],
  // A real peer sanitizes names before sending, so only the sanitized form of the value appears.
  [
    "sanitized",
    (u: string, p: string) => ({
      name: `Other ${sanitizeDiscoveryItemName(p)}`,
      hosts: ["example.test"],
    }),
  ],
] as const)(
  "metadata echoing a held credential's %s is refused with a fixed code",
  async (mode, item) => {
    // Given: the receiver currently holds a credential, and the peer's metadata repeats part of it.
    const username = "u-" + crypto.randomUUID();
    const password =
      "p-" + crypto.randomUUID() + (mode === "sanitized" ? "\n" + crypto.randomUUID() : "");
    const held = heldValue(username, password);
    const f = fixture([held]);
    try {
      // When: a search completes with that metadata.
      const result = await searchWith(f, [
        { id: crypto.randomUUID(), ...item(username, password) },
      ]);

      // Then: only the fixed refusal escapes, with neither the value nor its sanitized form.
      const captured = JSON.stringify(result);
      expect(captured.includes(username) || captured.includes(password)).toBe(false);
      expect(result.state === "error" && result.code === "PROTOCOL_ERROR").toBe(true);
      expect(Object.hasOwn(result, "result")).toBe(false);
    } finally {
      f.close();
      held.zeroize();
    }
  },
);

test("metadata that repeats no held credential is published unchanged", async () => {
  // Given: the receiver holds a credential that the peer's metadata does not mention.
  const held = heldValue("u-" + crypto.randomUUID(), "p-" + crypto.randomUUID());
  const f = fixture([held]);
  try {
    // When: a search completes with unrelated metadata.
    const result = await searchWith(f, [
      { id: crypto.randomUUID(), name: "Work login", hosts: ["example.test"] },
    ]);

    // Then: the public projection is published, so the guard does not refuse everything.
    expect(result.state === "complete" && result.result?.items[0]?.name === "Work login").toBe(
      true,
    );
  } finally {
    f.close();
    held.zeroize();
  }
});
