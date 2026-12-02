import { expect, test } from "bun:test";

import { LiveLeaseGuard, publicSigningKey, signMetadata } from "../src/bootstrap.ts";
import { createConnectionId } from "../src/ids.ts";
import { SecretBytes } from "../src/secret.ts";

test("binds signed live-use leases and cannot revive an expired receiver epoch", () => {
  // Given: an independently held authority key and one connection-wide receiver binding.
  const seed = SecretBytes.fromBytes(crypto.getRandomValues(new Uint8Array(32)));
  let wall = 1760000000000;
  let monotonic = 100;
  const binding = {
    user_id: "owner",
    connection_id: createConnectionId(wall),
    receiver_epoch: crypto.randomUUID(),
    enrollment_ref: crypto.randomUUID(),
    generation: 1,
    recipient_key_hash: "a".repeat(64),
  };
  const guard = new LiveLeaseGuard(
    publicSigningKey(seed),
    binding,
    () => wall,
    () => monotonic,
  );
  const lease = (sequence: number) => {
    const body = {
      ...binding,
      version: 1,
      purpose: "live_use",
      lease_seq: sequence,
      issued_at: wall,
      expires_at: wall + 5000,
    };
    return { body, signature: signMetadata(seed, body) };
  };
  try {
    expect(guard.active()).toBe(false);
    expect(guard.accept(lease(1))).toBe(true);

    // When: the wall clock rolls back while the independent elapsed-time deadline passes.
    wall -= 60000;
    monotonic += 5000;

    // Then: the lease expires at its original monotonic deadline and later leases cannot revive that epoch.
    expect(guard.active()).toBe(false);
    expect(guard.accept(lease(2))).toBe(false);
  } finally {
    seed.zeroize();
  }
});

test("rejects replayed, substituted, oversized and invalidly signed lease metadata", () => {
  // Given: one live receiver and a separate authority's connection binding.
  const seed = SecretBytes.fromBytes(new Uint8Array(32).fill(3));
  const wall = 1760000000000;
  let monotonic = 0;
  const binding = {
    user_id: "owner",
    connection_id: createConnectionId(wall),
    receiver_epoch: crypto.randomUUID(),
    enrollment_ref: crypto.randomUUID(),
    generation: 1,
    recipient_key_hash: "a".repeat(64),
  };
  const guard = new LiveLeaseGuard(
    publicSigningKey(seed),
    binding,
    () => wall,
    () => monotonic,
  );
  const body = {
    ...binding,
    version: 1,
    purpose: "live_use",
    lease_seq: 1,
    issued_at: wall,
    expires_at: wall + 5000,
  };
  const signed = { body, signature: signMetadata(seed, body) };
  try {
    expect(guard.accept(signed)).toBe(true);

    // When: the same lease or a substituted owner, epoch, generation, expiry or signature is delivered.
    for (const delta of [
      { user_id: "other" },
      { receiver_epoch: crypto.randomUUID() },
      { generation: 2 },
      { expires_at: wall + 5001 },
      { extra: true },
      { purpose: "bootstrap" },
      { issued_at: wall + 5001 },
    ]) {
      const changed = { ...body, ...delta, lease_seq: 2 };
      expect(guard.accept({ body: changed, signature: signMetadata(seed, changed) })).toBe(false);
    }
    expect(guard.accept(signed)).toBe(false);
    expect(guard.accept({ ...signed, signature: "invalid" })).toBe(false);
    expect(guard.accept(null)).toBe(false);
    monotonic = 4999;

    // Then: rejected renewal attempts never extend the original valid lease or bypass its deadline.
    expect(guard.active()).toBe(true);
    monotonic = 5000;
    expect(guard.active()).toBe(false);
  } finally {
    seed.zeroize();
  }
});

test("cannot extend a cached signed lease by rolling wall time back before renewal", () => {
  // Given: an active receiver and a newer signed lease already issued before an authority outage.
  const seed = SecretBytes.fromBytes(crypto.getRandomValues(new Uint8Array(32)));
  const start = 1760000000000;
  let wall = start,
    mono = 0;
  const binding = {
    user_id: "owner",
    connection_id: createConnectionId(),
    receiver_epoch: crypto.randomUUID(),
    enrollment_ref: crypto.randomUUID(),
    generation: 1,
    recipient_key_hash: "a".repeat(64),
  };
  const guard = new LiveLeaseGuard(
    publicSigningKey(seed),
    binding,
    () => wall,
    () => mono,
  );
  const signed = (seq: number, at: number) => {
    const body = {
      ...binding,
      version: 1,
      purpose: "live_use",
      lease_seq: seq,
      issued_at: at,
      expires_at: at + 5000,
    };
    return { body, signature: signMetadata(seed, body) };
  };
  try {
    expect(guard.accept(signed(1, start))).toBe(true);
    const cached = signed(2, start + 1000);
    wall = start + 4000;
    mono = 4000;
    expect(guard.active()).toBe(true);

    // When: wall time rolls back and the controller forwards that cached newer sequence.
    wall = start + 1000;
    expect(guard.accept(cached)).toBe(false);
    mono = 7000;

    // Then: the receiver is irreversibly fenced instead of restarting a five-second window.
    expect(guard.active()).toBe(false);
    // And: even an unobserved wall-clock excursion cannot remap an absolute expiry into a later window.
    wall = start;
    mono = 0;
    const anchored = new LiveLeaseGuard(
      publicSigningKey(seed),
      binding,
      () => wall,
      () => mono,
    );
    expect(anchored.accept(signed(1, start))).toBe(true);
    wall = start + 1000;
    mono = 4000;
    expect(anchored.accept(cached)).toBe(true);
    mono = 6000;
    expect(anchored.active()).toBe(false);
  } finally {
    seed.zeroize();
  }
});
