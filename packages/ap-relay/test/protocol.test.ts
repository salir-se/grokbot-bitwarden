import { describe, expect, test } from "bun:test";

import {
  MAX_RELAY_ENVELOPE_BYTES,
  parseClientMessage,
  verifyIdentity,
} from "../src/core/protocol.ts";
import { identityResponse } from "./fixtures.ts";

describe("pinned upstream relay framing", () => {
  test("accepts the full Noise payload without mistaking JSON overhead for payload bytes", () => {
    // Given: a maximum-size opaque payload encoded as upstream JSON numeric bytes
    const payload = Array(65_535).fill(255);
    const text = JSON.stringify({ Send: { destination: Array(32).fill(7), payload } });

    // When: the relay validates its outer envelope
    const parsed = parseClientMessage(text);

    // Then: the payload is accepted even though its JSON frame exceeds 65,535 bytes
    expect(text.length).toBeGreaterThan(65_535);
    expect(parsed).toEqual({ Send: { destination: Array(32).fill(7), payload } });
  });

  test.each([
    "not-json",
    "null",
    "[]",
    '{"Send":{"destination":[1],"payload":[2]}}',
    JSON.stringify({ Send: { destination: Array(32).fill(7), payload: [256] } }),
    JSON.stringify({ Send: { destination: Array(32).fill(7), payload: [-1] } }),
    JSON.stringify({ Send: { destination: Array(32).fill(7), payload: [1.5] } }),
    JSON.stringify({ Send: { destination: Array(32).fill(7), payload: [] } }),
    JSON.stringify({ Send: { destination: Array(32).fill(7), payload: Array(65_536).fill(1) } }),
    '"' + "x".repeat(MAX_RELAY_ENVELOPE_BYTES) + '"',
    JSON.stringify({ AuthResponse: [{ cose_key_bytes: [1] }, { cose_sign1_bytes: null }] }),
    JSON.stringify({ AuthResponse: [] }),
  ])("rejects malformed or oversized relay input without reflecting it", (text) => {
    // Given: an invalid message from an untrusted peer
    // When: its wire shape and size are checked
    // Then: only a fixed parser failure escapes
    expect(() => parseClientMessage(text)).toThrow("Invalid relay message");
  });

  test("verifies the upstream COSE wrapper and hashes the raw Ed25519 public key", async () => {
    // Given: the pinned client's COSE format signs the raw 32-byte relay challenge
    const challenge = new Uint8Array(32).fill(42);
    const identity = await identityResponse(challenge);

    // When: its proof is checked against the connection's challenge
    const fingerprint = await verifyIdentity(identity.response.AuthResponse, challenge);

    // Then: the address is derived from the verified key, not any URL or claimed source
    expect(fingerprint).toBe(identity.fingerprint);

    // And: the same response does not authenticate another connection's challenge
    expect(await verifyIdentity(identity.response.AuthResponse, new Uint8Array(32))).toBeNull();
  });

  test("rejects broken signatures and unsupported identity encodings", async () => {
    // Given: a valid proof followed by an invalid signature and malformed COSE
    const challenge = new Uint8Array(32).fill(3);
    const identity = await identityResponse(challenge);
    const badProof = structuredClone(identity.response.AuthResponse);
    badProof[1].cose_sign1_bytes[badProof[1].cose_sign1_bytes.length - 1]! ^= 1;

    // When: each response is verified
    const invalidSignature = await verifyIdentity(badProof, challenge);
    const invalidCose = await verifyIdentity(
      [{ cose_key_bytes: [0] }, { cose_sign1_bytes: [0] }],
      challenge,
    );

    // Then: neither response creates an authenticated identity
    expect(invalidSignature).toBeNull();
    expect(invalidCose).toBeNull();
  });
});

test("accepts a pinned-source independently derived authentication vector without the relay encoder", async () => {
  // Given: a source-derived v0.11.0 vector produced with a separate CBOR/OpenSSL oracle
  const vector = (
    await Bun.file(new URL("./fixtures/upstream-auth-v0.json", import.meta.url)).json()
  ).auth;
  const response: [{ cose_key_bytes: number[] }, { cose_sign1_bytes: number[] }] = [
    { cose_key_bytes: [...Buffer.from(vector.coseKey, "hex")] },
    { cose_sign1_bytes: [...Buffer.from(vector.coseSignature, "hex")] },
  ];

  // When: the relay verifies bytes rather than a response produced by its own helpers
  const fingerprint = await verifyIdentity(
    response,
    Uint8Array.from(Buffer.from(vector.challenge, "hex")),
  );

  // Then: its authenticated address matches the independent oracle
  expect(fingerprint).toBe(vector.fingerprint);
});
