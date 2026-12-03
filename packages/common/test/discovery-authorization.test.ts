import { expect, test } from "bun:test";

import { publicSigningKey, signMetadata } from "../src/bootstrap.ts";
import {
  parseDiscoveryAuthorization,
  parseDiscoveryAuthorizationEnvelope,
  parseDiscoveryAuthorizationRequest,
  parseDiscoveryAuthorizationRequestEnvelope,
} from "../src/discovery-authorization.ts";
import { createConnectionId } from "../src/ids.ts";
import { MANAGED_DISCOVERY_PROFILE } from "../src/managed-peer.ts";
import { SecretBytes } from "../src/secret.ts";

function fixture() {
  const key = SecretBytes.fromBytes(crypto.getRandomValues(new Uint8Array(32)));
  const now = Date.now();
  const expected = {
    authority_id: crypto.randomUUID(),
    user_id: "owner",
    connection_id: createConnectionId(),
    receiver_epoch: crypto.randomUUID(),
    enrollment_ref: crypto.randomUUID(),
    generation: 1,
    peer_fingerprint: "a".repeat(64),
    profile: MANAGED_DISCOVERY_PROFILE,
    policy_revision: 1,
    operation: "search" as const,
    operation_id: crypto.randomUUID(),
    scope_digest: "b".repeat(64),
    check_nonce: crypto.randomUUID(),
    operation_expires_at: now + 5000,
  } as const;
  const body = {
    ...expected,
    purpose: "gbb-discovery-authorization-v1",
    issued_at: now,
    expires_at: now + 5000,
  };
  const signed = (patch: Record<string, unknown> = {}) => {
    const changed = { ...body, ...patch };
    return { body: changed, signature: signMetadata(key, changed) };
  };
  return { key, publicKey: publicSigningKey(key), expected, body, now, signed };
}

test("discovery authority authorization matches the complete binding and fresh receiver check nonce", () => {
  // Given: the independent authority signs a bounded permit for this exact receiver operation.
  const f = fixture();
  try {
    const wrapper = f.signed();

    // When: the receiver validates the pinned signer and every expected trust boundary.
    const accepted = parseDiscoveryAuthorization(wrapper, f.expected, f.publicKey, f.now);

    // Then: accepted metadata is immutable and cannot authorize another owner's operation or check.
    expect(accepted.check_nonce === f.expected.check_nonce && Object.isFrozen(accepted)).toBe(true);
    for (const field of Object.keys(f.expected)) {
      const current = f.expected[field as keyof typeof f.expected];
      const changed =
        typeof current === "number"
          ? current + 1
          : field === "operation"
            ? "release"
            : field === "profile"
              ? "stock-v0"
              : field === "connection_id"
                ? createConnectionId()
                : field === "peer_fingerprint" || field === "scope_digest"
                  ? "0".repeat(64)
                  : field === "user_id"
                    ? "other"
                    : crypto.randomUUID();
      expect(() =>
        parseDiscoveryAuthorization(
          wrapper,
          { ...f.expected, [field]: changed },
          f.publicKey,
          f.now,
        ),
      ).toThrow("DISCOVERY_AUTHORITY_DENIED");
    }
  } finally {
    f.key.zeroize();
  }
});

test("an earlier valid authorization cannot substitute for a fresh post-await authority check", () => {
  // Given: a search was authorized before a later owner opt-out or asynchronous reply.
  const f = fixture();
  try {
    const earlier = f.signed();
    const afterAwait = { ...f.expected, check_nonce: crypto.randomUUID() };

    // When: a host replays the earlier still-unexpired signature instead of contacting the authority.
    expect(() => parseDiscoveryAuthorization(earlier, afterAwait, f.publicKey, f.now + 1)).toThrow(
      "DISCOVERY_AUTHORITY_DENIED",
    );

    // Then: only a newly signed check for that independent challenge can pass.
    const fresh = f.signed({ check_nonce: afterAwait.check_nonce });
    expect(
      parseDiscoveryAuthorization(fresh, afterAwait, f.publicKey, f.now + 1).operation_id,
    ).toBe(f.expected.operation_id);
  } finally {
    f.key.zeroize();
  }
});

test("expiry, invented lifetime, invalid signature and diagnostics-bearing extras never authorize disclosure", () => {
  // Given: a permit is valid only for a short absolute interval and a fixed metadata shape.
  const f = fixture();
  try {
    const valid = f.signed();

    // When: metadata, time, signature or the expected authority is altered.
    const cases = [
      { ...valid, signature: "invalid" },
      { ...valid, body: { ...valid.body, policy_revision: 2 } },
      { ...valid, secret: "private" },
      f.signed({ raw_item_id: "private" }),
      f.signed({ expires_at: f.now + 5001 }),
      f.signed({ issued_at: f.now + 1 }),
      f.signed({ expires_at: f.now }),
      f.signed({ purpose: "other" }),
    ];
    for (const raw of cases)
      expect(() => parseDiscoveryAuthorization(raw, f.expected, f.publicKey, f.now)).toThrow(
        "DISCOVERY_AUTHORITY_DENIED",
      );
    expect(() => parseDiscoveryAuthorization(valid, f.expected, f.publicKey, f.now + 5000)).toThrow(
      "DISCOVERY_AUTHORITY_DENIED",
    );
    expect(() => parseDiscoveryAuthorization(valid, f.expected, "invalid", f.now)).toThrow(
      "DISCOVERY_AUTHORITY_DENIED",
    );

    // Then: the strict parser never accepts a boolean from the host as a substitute.
    expect(() =>
      parseDiscoveryAuthorization({ opted_in: true }, f.expected, f.publicKey, f.now),
    ).toThrow("DISCOVERY_AUTHORITY_DENIED");
  } finally {
    f.key.zeroize();
  }
});

test("hostile authorization descriptors never execute accessors or leak their values", () => {
  // Given: a malformed signed wrapper can contain arbitrary attacker-selected metadata.
  const f = fixture();
  let calls = 0;
  try {
    const getter = { ...f.signed() };
    Object.defineProperty(getter, "body", {
      get() {
        calls++;
        throw new Error("PRIVATE_DIAGNOSTIC");
      },
    });

    // When: that wrapper reaches the public-signature verifier.
    expect(() => parseDiscoveryAuthorization(getter, f.expected, f.publicKey, f.now)).toThrow(
      "DISCOVERY_AUTHORITY_DENIED",
    );

    // Then: it fails with constant diagnostics before reading the accessor.
    expect(calls).toBe(0);
  } finally {
    f.key.zeroize();
  }
});

test("authority challenges originate from the enrolled receiver identity rather than a host boolean", () => {
  // Given: the receiver signs its exact fresh challenge with its independently enrolled identity.
  const f = fixture();
  try {
    const body = { ...f.expected, purpose: "gbb-discovery-check-v1" };
    const request = { body, signature: signMetadata(f.key, body) };

    // When: the authority verifies that exact metadata using the enrolled receiver's public identity.
    expect(parseDiscoveryAuthorizationRequest(request, f.publicKey).check_nonce).toBe(
      f.expected.check_nonce,
    );

    // Then: a host cannot substitute scope, deadline, revision or nonce without invalidating the signature.
    for (const patch of [
      { check_nonce: crypto.randomUUID() },
      { policy_revision: 2 },
      { operation_expires_at: f.now + 180000 },
    ])
      expect(() =>
        parseDiscoveryAuthorizationRequest(
          { ...request, body: { ...request.body, ...patch } },
          f.publicKey,
        ),
      ).toThrow("DISCOVERY_AUTHORITY_DENIED");
  } finally {
    f.key.zeroize();
  }
});

test("broker syntax parsers return only bounded metadata without claiming signature authorization", () => {
  // Given: the Broker may validate a transport envelope without possessing its verification key.
  const f = fixture();
  try {
    const body = { ...f.expected, purpose: "gbb-discovery-check-v1" };
    const request = { body, signature: signMetadata(f.key, body) };

    // When: strict syntax parsers copy those two fixed envelope shapes.
    const check = parseDiscoveryAuthorizationRequestEnvelope(request);
    const permit = parseDiscoveryAuthorizationEnvelope(f.signed());

    // Then: known metadata survives, unknown secret-bearing fields and malformed signatures do not.
    expect(check.body.check_nonce).toBe(f.expected.check_nonce);
    expect(permit.body.operation_id).toBe(f.expected.operation_id);
    for (const raw of [
      { ...request, raw_item_id: "private" },
      { ...request, body: { ...body, password: "private" } },
      { ...request, signature: "invalid" },
    ])
      expect(() => parseDiscoveryAuthorizationRequestEnvelope(raw)).toThrow(
        "DISCOVERY_AUTHORITY_DENIED",
      );
    expect(() =>
      parseDiscoveryAuthorizationEnvelope({ ...f.signed(), signature: "invalid" }),
    ).toThrow("DISCOVERY_AUTHORITY_DENIED");
  } finally {
    f.key.zeroize();
  }
});
