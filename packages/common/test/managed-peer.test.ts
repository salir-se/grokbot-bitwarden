import { expect, test } from "bun:test";

import { hashBytes } from "../src/bootstrap.ts";
import { createConnectionId } from "../src/ids.ts";
import {
  decodeManagedPeerMessage,
  encodeManagedPeerMessage,
  MANAGED_DISCOVERY_FEATURES,
  MANAGED_DISCOVERY_PROFILE,
  managedScopeDigest,
  matchManagedReply,
} from "../src/managed-peer.ts";
import { NoiseHandshake, NoiseTransport } from "../src/noise.ts";
import { decodeProtocolMessage, encodeProtocolMessage } from "../src/protocol.ts";
import { SecretBytes } from "../src/secret.ts";

const scope = () => ({
  user_id: "owner",
  connection_id: createConnectionId(),
  conversation_id: "c".repeat(128),
  agent_id: "a".repeat(128),
  browser_id: "b".repeat(128),
  receiver_epoch: crypto.randomUUID(),
});
function base() {
  const context = scope();
  return {
    type: "gbb_managed_peer",
    profile: MANAGED_DISCOVERY_PROFILE,
    requestId: crypto.randomUUID(),
    receiverEpoch: context.receiver_epoch,
    scopeDigest: managedScopeDigest(context),
    policyRevision: 1,
    timestamp: Date.now(),
  };
}
function roundtrip(value: unknown) {
  const encoded = encodeManagedPeerMessage(value);
  try {
    return decodeManagedPeerMessage(encoded);
  } finally {
    encoded.zeroize();
  }
}

test("managed capability negotiation is explicit, bounded and fully correlated", () => {
  // Given: a separately provisioned managed peer receives an encrypted nonce challenge.
  const request = roundtrip({
    ...base(),
    kind: "capabilities-request",
    nonce: crypto.randomUUID(),
  });
  const reply = roundtrip({
    ...request,
    kind: "capabilities-response",
    features: [...MANAGED_DISCOVERY_FEATURES],
  });

  // When: the receiver matches that reply to the exact pending operation.
  matchManagedReply(request, reply);

  // Then: changing any operation, epoch, scope, revision or nonce is rejected.
  for (const patch of [
    { requestId: crypto.randomUUID() },
    { receiverEpoch: crypto.randomUUID() },
    { scopeDigest: "0".repeat(64) },
    { policyRevision: 2 },
    { nonce: crypto.randomUUID() },
    { kind: "credential-discover-response" },
  ])
    expect(() => matchManagedReply(request, { ...reply, ...patch })).toThrow("PROTOCOL_ERROR");
});

test("managed discovery retains the existing query and limit boundaries without adding public fields", () => {
  // Given: the canonical search accepts a bounded query and up to ten results.
  const request = {
    ...base(),
    kind: "credential-discover",
    query: "q".repeat(80),
    limit: 10,
  };

  // When: both boundary values cross the encrypted payload codec.
  expect(roundtrip(request) as unknown).toEqual(request);
  expect(roundtrip({ ...request, query: "ok", limit: 1 }) as unknown).toEqual({
    ...request,
    query: "ok",
    limit: 1,
  });

  // Then: wildcards, invisible controls, short/long queries and out-of-range limits fail closed.
  for (const patch of [
    { query: "x" },
    { query: "q".repeat(81) },
    { query: "  " },
    { query: "a*b" },
    { query: "a\u200bb" },
    { limit: 0 },
    { limit: 11 },
    { limit: 1.5 },
  ])
    expect(() => roundtrip({ ...request, ...patch })).toThrow("PROTOCOL_ERROR");
});

test("only bounded names and registrable hosts accompany encrypted raw item identifiers", () => {
  // Given: the managed peer knows a private vault identifier and a public-safe metadata projection.
  const privateId = crypto.randomUUID();
  const request = roundtrip({
    ...base(),
    kind: "credential-discover",
    query: "work",
    limit: 1,
  });
  const reply = {
    ...request,
    kind: "credential-discover-response",
    status: "ok",
    items: [{ id: privateId, name: "Work login", hosts: ["example.test"] }],
    truncated: true,
  };
  delete (reply as Record<string, unknown>).query;
  delete (reply as Record<string, unknown>).limit;

  // When: metadata is decoded exclusively in the receiver/peer boundary.
  const accepted = roundtrip(reply);
  matchManagedReply(request, accepted);

  // Then: secret-bearing extras, excess results and URI paths never become accepted metadata.
  for (const patch of [
    { items: Array(11).fill(reply.items[0]) },
    { items: [{ ...reply.items[0], password: privateId }] },
    { items: [{ ...reply.items[0], name: "unsafe\nname" }] },
    { items: [{ ...reply.items[0], hosts: ["https://example.test/private"] }] },
    { items: [{ ...reply.items[0], hosts: Array(6).fill("example.test") }] },
  ])
    expect(() => roundtrip({ ...reply, ...patch })).toThrow("PROTOCOL_ERROR");
  expect(() =>
    matchManagedReply(request, roundtrip({ ...reply, items: [reply.items[0], reply.items[0]] })),
  ).toThrow("PROTOCOL_ERROR");
});

test("targeted release reuses the actual upstream ID query and claims only a fixture decision", () => {
  // Given: receiver-only resolution selects one item for an exact HTTPS origin.
  const common = base();
  const release = {
    ...common,
    kind: "credential-release",
    origin: "https://login.example.test:8443",
    approvalNonce: crypto.randomUUID(),
    request: {
      type: "credential_request",
      query: { id: crypto.randomUUID() },
      timestamp: common.timestamp,
      requestId: common.requestId,
    },
  };
  const request = roundtrip(release);
  const response = {
    ...common,
    kind: "credential-release-response",
    origin: release.origin,
    approvalNonce: release.approvalNonce,
    status: "approved",
    decisionSource: "explicit-owner-fixture",
    selectedItemDigest: hashBytes(new TextEncoder().encode(release.request.query.id)),
    credential: {
      username: "u-" + crypto.randomUUID(),
      password: "p-" + crypto.randomUUID(),
      domain: "login.example.test",
      uri: release.origin + "/login",
    },
  };

  // When: the managed response matches this exact request without claiming human verification.
  matchManagedReply(request, roundtrip(response));

  // Then: domain substitution, mismatched request correlation, origin or unsupported assurance is rejected.
  for (const patch of [
    {
      request: { ...release.request, query: { domain: "login.example.test" } },
    },
    { request: { ...release.request, requestId: crypto.randomUUID() } },
    { origin: "https://login.example.test/path" },
  ])
    expect(() => roundtrip({ ...release, ...patch })).toThrow("PROTOCOL_ERROR");
  for (const patch of [
    { decisionSource: "fresh-human" },
    { fresh_approval_verified: true },
    { credential: { ...response.credential, notes: "private" } },
  ])
    expect(() => roundtrip({ ...response, ...patch })).toThrow("PROTOCOL_ERROR");
  expect(() =>
    matchManagedReply(request, roundtrip({ ...response, approvalNonce: crypto.randomUUID() })),
  ).toThrow("PROTOCOL_ERROR");
  expect(() =>
    matchManagedReply(request, roundtrip({ ...response, origin: "https://other.example.test" })),
  ).toThrow("PROTOCOL_ERROR");
  expect(() =>
    matchManagedReply(request, roundtrip({ ...response, selectedItemDigest: "0".repeat(64) })),
  ).toThrow("PROTOCOL_ERROR");
});

test("failure and cancellation replies contain only fixed correlated state", () => {
  // Given: managed failures may carry no private diagnostics or credential material.
  const common = base();
  for (const status of ["locked", "unsupported", "denied"])
    expect(
      roundtrip({
        ...common,
        kind: "credential-discover-response",
        status,
      }) as unknown,
    ).toEqual({ ...common, kind: "credential-discover-response", status });
  const request = roundtrip({
    ...common,
    kind: "cancel",
    cancelRequestId: crypto.randomUUID(),
  });

  // When: the remote peer cannot confirm cleanup.
  const reply = roundtrip({
    ...request,
    kind: "cancel-response",
    state: "unknown",
  });

  // Then: uncertainty is explicit and bound to the operation, never reported as cleared.
  matchManagedReply(request, reply);
  expect(() => roundtrip({ ...reply, state: "cleared" })).toThrow("PROTOCOL_ERROR");
  expect(() =>
    roundtrip({
      ...common,
      kind: "credential-discover-response",
      status: "locked",
      message: "private",
    }),
  ).toThrow("PROTOCOL_ERROR");
});

test("malformed payloads never evaluate getters or include untrusted bytes in errors", () => {
  // Given: arbitrary data reaches the private codec, including hostile object descriptors and UTF-8.
  let getterCalls = 0;
  const marker = "private-" + crypto.randomUUID();
  const valid = {
    ...base(),
    kind: "capabilities-request",
    nonce: crypto.randomUUID(),
  };
  const getter = { ...valid };
  Object.defineProperty(getter, "nonce", {
    get() {
      getterCalls++;
      throw new Error(marker);
    },
  });

  // When: invalid values are encoded or decoded.
  for (const value of [
    null,
    [],
    getter,
    { ...valid, profile: "stock-v0" },
    { ...valid, policyRevision: 0 },
    { ...valid, timestamp: -1 },
    { ...valid, [Symbol(marker)]: marker },
  ])
    expect(() => roundtrip(value)).toThrow("PROTOCOL_ERROR");
  for (const bytes of [
    Uint8Array.of(255),
    new TextEncoder().encode("{" + marker),
    new Uint8Array(65537),
  ]) {
    const secret = SecretBytes.fromBytes(bytes);
    try {
      expect(() => decodeManagedPeerMessage(secret)).toThrow("PROTOCOL_ERROR");
    } finally {
      secret.zeroize();
    }
  }

  // Then: validation rejects before accessing a getter and uses a constant diagnostic.
  expect(getterCalls).toBe(0);
});

test("scope hashes bind every complete canonical context including 128-character fields", () => {
  // Given: two contexts differ in exactly one trust boundary.
  const original = scope();
  const digest = managedScopeDigest(original);

  // When: every owner/context/epoch component changes independently.
  for (const key of Object.keys(original)) {
    const changed = {
      ...original,
      [key]:
        key === "connection_id"
          ? createConnectionId()
          : key === "receiver_epoch"
            ? crypto.randomUUID()
            : "other",
    };
    expect(managedScopeDigest(changed) === digest).toBe(false);
  }

  // Then: hashes remain fixed metadata, never a raw context or vault identifier.
  expect(/^[0-9a-f]{64}$/.test(digest)).toBe(true);
  expect(() => managedScopeDigest({ ...original, conversation_id: "x".repeat(129) })).toThrow(
    "PROTOCOL_ERROR",
  );
});

test("our managed payload traverses real Noise inside unchanged stock opaque envelopes", () => {
  // Given: an explicitly configured local peer completes the pinned authenticated transport.
  const psk = SecretBytes.fromBytes(crypto.getRandomValues(new Uint8Array(32)));
  const initiator = new NoiseHandshake("initiator", psk);
  const responder = new NoiseHandshake("responder", psk);
  responder.readMessage(initiator.writeMessage());
  initiator.readMessage(responder.writeMessage());
  const sender = initiator.finish(),
    receiver = responder.finish();
  const privateId = crypto.randomUUID();
  const common = base();
  const request = {
    ...common,
    kind: "credential-release",
    origin: "https://login.example.test",
    approvalNonce: crypto.randomUUID(),
    request: {
      type: "credential_request",
      requestId: common.requestId,
      timestamp: common.timestamp,
      query: { id: privateId },
    },
  };
  const plaintext = encodeManagedPeerMessage(request);
  let opened: SecretBytes | undefined;
  try {
    // When: the custom inner profile travels inside the existing v0 encrypted envelope.
    const encrypted = sender.encrypt(plaintext);
    const outer = encodeProtocolMessage({
      type: "credential-request",
      encrypted: Buffer.from(encrypted).toString("base64"),
    });
    const decoded = decodeProtocolMessage(outer);
    if (decoded.type !== "credential-request") throw new Error("TEST_PROTOCOL");
    opened = receiver.decrypt(Buffer.from(decoded.encrypted, "base64"));
    const payload = decodeManagedPeerMessage(opened);

    // Then: only the authenticated receiver sees the raw-ID query; the stock codec remains strict.
    expect(payload.kind === "credential-release" && payload.request.query.id === privateId).toBe(
      true,
    );
    expect(new TextDecoder().decode(outer).includes(privateId)).toBe(false);
    expect(() =>
      decodeProtocolMessage(
        new TextEncoder().encode(
          JSON.stringify({ type: "credential-discover", encrypted: decoded.encrypted }),
        ),
      ),
    ).toThrow("MALFORMED_FRAME");
  } finally {
    opened?.zeroize();
    plaintext.zeroize();
    sender.zeroize();
    receiver.zeroize();
    psk.zeroize();
  }
});

test("managed byte bounds include the pinned CBOR-array and base64 expansion before encrypting", () => {
  // Given: valid field lengths can expand substantially when JSON escapes and Noise packet arrays encode them.
  const response = {
    ...base(),
    kind: "credential-release-response",
    origin: "https://login.example.test",
    approvalNonce: crypto.randomUUID(),
    status: "approved",
    decisionSource: "explicit-owner-fixture",
    selectedItemDigest: "a".repeat(64),
    credential: {
      username: "u".repeat(4096),
      password: "\n".repeat(10000) + "p".repeat(6384),
      domain: "login.example.test",
      uri: "https://login.example.test/",
    },
  };

  // When: this payload would exceed the real opaque envelope after transport expansion.
  let encoded: SecretBytes | undefined;
  let rejected = false;
  try {
    encoded = encodeManagedPeerMessage(response);
  } catch (error) {
    rejected = error instanceof Error && error.message === "PROTOCOL_ERROR";
  } finally {
    encoded?.zeroize();
  }

  // Then: refusal occurs at the bounded private codec, before mutating Noise state or dispatching a frame.
  expect(rejected).toBe(true);
});

test("an accepted near-limit managed response fits the actual pinned Noise and opaque v0 framing", () => {
  // Given: a large valid private response stays close to the transport-aware aggregate byte bound.
  const response = {
    ...base(),
    kind: "credential-release-response",
    origin: "https://login.example.test",
    approvalNonce: crypto.randomUUID(),
    status: "approved",
    decisionSource: "explicit-owner-fixture",
    selectedItemDigest: "a".repeat(64),
    credential: {
      username: "u".repeat(2600),
      password: "\n".repeat(4000) + "p".repeat(12384),
      domain: "login.example.test",
      uri: "https://login.example.test/",
    },
  };
  const key = SecretBytes.fromBytes(crypto.getRandomValues(new Uint8Array(32)));
  const transport = new NoiseTransport(key, key);
  const plaintext = encodeManagedPeerMessage(response);
  try {
    expect(plaintext.byteLength > 22000 && plaintext.byteLength <= 24000).toBe(true);

    // When: the real codec applies CBOR numeric arrays, authenticated encryption and base64 framing.
    const encrypted = transport.encrypt(plaintext);
    const envelope = encodeProtocolMessage({
      type: "credential-response",
      encrypted: Buffer.from(encrypted).toString("base64"),
    });

    // Then: accepted private payloads fit the unchanged stock opaque envelope without widening its limit.
    expect(envelope.byteLength <= 65535).toBe(true);
  } finally {
    plaintext.zeroize();
    transport.zeroize();
    key.zeroize();
  }
});
