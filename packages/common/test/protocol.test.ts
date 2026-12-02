import { describe, expect, test } from "bun:test";

import {
  cborBytes,
  cborMap,
  CLOCK_SKEW_TOLERANCE_SECONDS,
  createRelayAuthResponse,
  decodeCbor,
  decodeProtocolMessage,
  encodeCbor,
  encodeProtocolMessage,
  MAX_MESSAGE_AGE_SECONDS,
  MAX_REKEY_GAP,
  NoiseHandshake,
  NoiseTransport,
  parsePskToken,
  ProtocolError,
  type ProtocolErrorCode,
  type ProtocolMessage,
  REKEY_INTERVAL_SECONDS,
  SecretBytes,
  V0_CIPHERSUITE,
  verifyRelayAuthResponse,
} from "../src/index.ts";
import vectors from "./fixtures/protocol-v0-vectors.json";

const hex = (bytes: Uint8Array) => Buffer.from(bytes).toString("hex");
const unhex = (text: string) => Uint8Array.from(Buffer.from(text, "hex"));
const secret = (value: string) => SecretBytes.fromBytes(unhex(value));
const clock = () => ({ value: vectors.timestamp });
const entropy = () => {
  let value = 0;
  return (length: number) => new Uint8Array(length).fill(++value);
};
function pair(time = clock()) {
  const psk = secret(vectors.psk);
  const initiator = new NoiseHandshake("initiator", psk, {
    now: () => time.value,
    randomBytes: entropy(),
  });
  const responder = new NoiseHandshake("responder", psk, {
    now: () => time.value,
    randomBytes: entropy(),
  });
  responder.readMessage(initiator.writeMessage());
  initiator.readMessage(responder.writeMessage());
  psk.zeroize();
  return { sender: initiator.finish(), receiver: responder.finish(), time };
}
function changePacket(frame: Uint8Array, change: (data: Map<string | number, unknown>) => void) {
  const data = decodeCbor(frame) as Map<string | number, unknown>;
  change(data);
  return encodeCbor(data as never);
}

// Protocol errors deliberately contain no untrusted provider payload or secret fragments.
function code(action: () => unknown, expected: ProtocolErrorCode) {
  try {
    action();
    throw new Error("Expected a protocol rejection");
  } catch (error) {
    expect(error).toBeInstanceOf(ProtocolError);
    expect((error as ProtocolError).code).toBe(expected);
    expect((error as Error).message).toBe(expected);
  }
}

describe("Agent Access Protocol v0 deterministic contracts", () => {
  test("matches independently derived handshake, Split keys, fingerprint and transport vectors", () => {
    // Given: fixed synthetic pairing and ephemeral keys from the independent OpenSSL oracle.
    const psk = secret(vectors.psk);
    const initiator = new NoiseHandshake("initiator", psk, {
      now: () => vectors.timestamp,
      randomBytes: () => unhex(vectors.initiatorSeed),
    });
    const responder = new NoiseHandshake("responder", psk, {
      now: () => vectors.timestamp,
      randomBytes: () => unhex(vectors.responderSeed),
    });

    // When: both peers complete the pinned release's two-message handshake.
    const start = initiator.writeMessage();
    expect(hex(start)).toBe(vectors.start);
    responder.readMessage(start);
    const finish = responder.writeMessage();
    expect(hex(finish)).toBe(vectors.finish);
    initiator.readMessage(finish);
    const sender = initiator.finish();
    const receiver = responder.finish();
    const state = sender.saveState();
    const fields = state.expose((bytes) => decodeCbor(bytes)) as Map<string, unknown>;

    // Then: independently derived key directions and the user-verification fingerprint agree.
    expect(hex(cborBytes(fields.get("send_key") as never, 32))).toBe(vectors.i2r);
    expect(hex(cborBytes(fields.get("recv_key") as never, 32))).toBe(vectors.r2i);
    expect(initiator.fingerprint).toBe(vectors.fingerprint);
    expect(responder.fingerprint).toBe(vectors.fingerprint);
    const plaintext = receiver.decrypt(unhex(vectors.transport.packet));
    expect(plaintext.expose(hex)).toBe(vectors.transport.plaintext);

    // And: destruction remains explicit and transport objects never serialize keys.
    expect(JSON.stringify({ sender, receiver, initiator })).toBe(
      '{"sender":"[REDACTED]","receiver":"[REDACTED]","initiator":"[REDACTED]"}',
    );
    expect(Bun.inspect(sender)).toBe("NoiseTransport([REDACTED])");
    expect(Bun.inspect(initiator)).toBe("NoiseHandshake([REDACTED])");
    plaintext.zeroize();
    state.zeroize();
    sender.zeroize();
    receiver.zeroize();
    psk.zeroize();
  });

  test("emits the independent transport and rekey packets byte for byte", () => {
    // Given: the independent Split key and fixed synthetic nonce.
    let now = vectors.timestamp;
    const send = secret(vectors.i2r);
    const receive = secret(vectors.r2i);
    const sender = new NoiseTransport(send, receive, {
      now: () => now,
      randomBytes: () => unhex(vectors.transport.nonce),
    });
    const plaintext = secret(vectors.transport.plaintext);

    // When: the same message is sent before and after the 24-hour boundary.
    const first = sender.encrypt(plaintext);
    now += REKEY_INTERVAL_SECONDS;
    const second = sender.encrypt(plaintext);

    // Then: framing, AAD and both cipher outputs agree with the independent oracle.
    expect(hex(first)).toBe(vectors.transport.packet);
    expect(hex(second)).toBe(vectors.rekeyed.packet);
    const state = sender.saveState();
    expect(
      state.expose((bytes) =>
        hex(cborBytes((decodeCbor(bytes) as Map<string, never>).get("send_key"), 32)),
      ),
    ).toBe(vectors.rekeyed.key);
    state.zeroize();
    sender.zeroize();
    plaintext.zeroize();
    send.zeroize();
    receive.zeroize();
  });

  test("signs the pinned raw challenge in its exact COSE wrapper and verifies the raw-key fingerprint", () => {
    // Given: the oracle's synthetic Ed25519 seed and relay challenge.
    const seed = secret(vectors.auth.seed);
    const challenge = unhex(vectors.auth.challenge);

    // When: the client constructs the relay authentication response.
    const response = createRelayAuthResponse(seed, challenge);

    // Then: both COSE byte sequences and the SHA256 public-key fingerprint match.
    expect(hex(Uint8Array.from(response.AuthResponse[0].cose_key_bytes))).toBe(
      vectors.auth.coseKey,
    );
    expect(hex(Uint8Array.from(response.AuthResponse[1].cose_sign1_bytes))).toBe(
      vectors.auth.coseSignature,
    );
    expect(hex(verifyRelayAuthResponse(response, challenge)!)).toBe(vectors.auth.fingerprint);

    // And: mismatched challenges, unsupported key types and corrupt signatures fail closed.
    expect(verifyRelayAuthResponse(response, new Uint8Array(32))).toBeUndefined();
    const corrupted = structuredClone(response);
    corrupted.AuthResponse[1].cose_sign1_bytes[100]! ^= 1;
    expect(verifyRelayAuthResponse(corrupted, challenge)).toBeUndefined();
    expect(verifyRelayAuthResponse({}, challenge)).toBeUndefined();
    seed.zeroize();
  });

  test("round-trips the four public encrypted-message variants and derives the PSK selector", () => {
    // Given: the release's exact application envelope names and synthetic pairing token.
    const token = SecretBytes.fromUtf8(`${vectors.psk}_${vectors.auth.fingerprint}`);
    const parsed = parsePskToken(token);
    const messages: ProtocolMessage[] = [
      {
        type: "handshake-init",
        data: Buffer.from(unhex(vectors.start)).toString("base64"),
        ciphersuite: V0_CIPHERSUITE,
        psk_id: parsed.pskId,
      },
      { type: "handshake-init", data: "AQ==", ciphersuite: V0_CIPHERSUITE },
      { type: "handshake-response", data: "AQ==", ciphersuite: V0_CIPHERSUITE },
      { type: "credential-request", encrypted: "AQ==" },
      { type: "credential-response", encrypted: "AQ==" },
    ];

    // When: messages cross the JSON layer surrounding CBOR packets.
    const decoded = messages.map((message) =>
      decodeProtocolMessage(encodeProtocolMessage(message as never)),
    );

    // Then: payloads are preserved while the PSK remains a non-serializable owned buffer.
    expect(decoded).toEqual(messages);
    expect(parsed.psk.expose(hex)).toBe(vectors.psk);
    expect(hex(parsed.fingerprint)).toBe(vectors.auth.fingerprint);
    expect(parsed.pskId).toBe("630dcd2966c43366");
    token.zeroize();
    parsed.psk.zeroize();
  });
});

describe("bounded deterministic CBOR", () => {
  test("preserves supported primitive types, byte strings, array bytes and safe integers", () => {
    // Given: all wire types needed by serde structs and COSE records.
    const values = [
      null,
      true,
      false,
      0,
      23,
      24,
      255,
      256,
      65_535,
      65_536,
      0xffffffff,
      2 ** 32,
      Number.MAX_SAFE_INTEGER,
      -1,
      -24,
      -25,
      "😀",
      new Uint8Array([0, 255]),
      [0, 255],
      new Map([["payload", new Uint8Array([0, 255])]]),
    ];

    // When: each is encoded and decoded independently.
    const restored = values.map((value) => decodeCbor(encodeCbor(value as never)));

    // Then: the deterministic representation preserves both byte container forms.
    expect(restored).toEqual(values);
    expect(hex(encodeCbor(values.at(-1) as never))).toBe("a1677061796c6f61644200ff");
    expect(cborMap(new Map([["a", true]]), ["a"]).get("a")).toBe(true);
  });

  test("rejects malformed, oversized, duplicate-key, indefinite and unsupported frames", () => {
    // Given: adversarial frames that would otherwise trigger ambiguous or expensive parsing.
    const invalid = [
      "",
      "a2616101616102",
      "0000",
      "9f01ff",
      "fa00000000",
      "d81800",
      "61ff",
      "1bffffffffffffffff",
      "59010000",
      "a101",
      "a18000",
      "f7",
      "1818ff",
      "1c",
      "9affffffff",
    ];

    // When: each hostile frame is decoded.
    for (const frame of invalid) {
      // Then: the caller gets one constant, non-secret-bearing failure.
      code(() => decodeCbor(unhex(frame)), "MALFORMED_FRAME");
    }
    code(() => decodeCbor(new Uint8Array(65_536)), "MALFORMED_FRAME");
    code(() => decodeCbor("bad" as never), "MALFORMED_FRAME");
  });

  test("rejects excessive nesting and unsupported encoder inputs without recursive overflow", () => {
    // Given: unsupported numeric values, strings and maps from untrusted callers.
    let deep: unknown = 1;
    for (let i = 0; i < 18; i++) deep = [deep];
    const bad = [
      NaN,
      Infinity,
      1.5,
      Number.MAX_SAFE_INTEGER + 1,
      "\ud800",
      "x".repeat(65_536),
      new Uint8Array(65_536),
      {},
      new Map([[true, 1]]),
      deep,
    ];

    // When: callers attempt to encode unsupported values.
    for (const value of bad) {
      // Then: encoding fails with a bounded constant error.
      code(() => encodeCbor(value as never), "MALFORMED_FRAME");
    }
    code(() => decodeCbor(unhex("81".repeat(18) + "00")), "MALFORMED_FRAME");
    code(() => cborMap(new Map([["a", 1]]), ["b"]), "MALFORMED_FRAME");
    code(() => cborBytes([256]), "MALFORMED_FRAME");
    code(() => cborBytes([0], 32), "MALFORMED_FRAME");
  });
});

describe("Noise authentication, replay and lifecycle defenses", () => {
  test("carries approved secret bytes bidirectionally and rejects replay", () => {
    // Given: two peers share an authenticated tunnel.
    const { sender, receiver } = pair();
    const plaintext = SecretBytes.fromUtf8("fixture-only-secret");

    // When: each peer receives one encrypted response.
    const frame = sender.encrypt(plaintext);
    const received = receiver.decrypt(frame);
    const reply = sender.decrypt(receiver.encrypt(plaintext));

    // Then: plaintext is owned secret memory and replay is rejected.
    expect(received.expose((bytes) => new TextDecoder().decode(bytes))).toBe("fixture-only-secret");
    expect(reply.expose(hex)).toBe(plaintext.expose(hex));
    expect(JSON.stringify(received)).toBe('"[REDACTED]"');
    code(() => receiver.decrypt(frame), "REPLAY_DETECTED");
    received.zeroize();
    reply.zeroize();
    plaintext.zeroize();
    sender.zeroize();
    receiver.zeroize();
  });

  test("does not poison nonce or rekey state when a forged ciphertext or header arrives first", () => {
    // Given: a valid message and attacker-controlled modified copies.
    const { sender, receiver } = pair();
    const plaintext = SecretBytes.fromUtf8("fixture");
    const original = sender.encrypt(plaintext);
    const forgedCiphertext = changePacket(original, (packet) => {
      (packet.get("ciphertext") as number[])[0]! ^= 1;
    });
    const forgedHeader = changePacket(original, (packet) => {
      const header = decodeCbor(cborBytes(packet.get("aad") as never)) as Map<string, never>;
      header.set("chain_counter", 3 as never);
      packet.set("aad", [...encodeCbor(header)]);
    });

    // When: invalid packets arrive before the genuine response with the same nonce.
    code(() => receiver.decrypt(forgedCiphertext), "AUTHENTICATION_FAILED");
    code(() => receiver.decrypt(forgedHeader), "AUTHENTICATION_FAILED");
    const received = receiver.decrypt(original);

    // Then: only the authenticated response changes replay and ratchet state.
    expect(received.expose(hex)).toBe(plaintext.expose(hex));
    received.zeroize();
    plaintext.zeroize();
    sender.zeroize();
    receiver.zeroize();
  });

  test("enforces both timestamp boundaries and accepts the exact limits", () => {
    // Given: an independently authenticated packet at a known second.
    const send = secret(vectors.r2i);
    const receive = secret(vectors.i2r);
    let now = vectors.timestamp;
    const runtime = { now: () => now };
    const frame = unhex(vectors.transport.packet);

    // When: receiver clocks cross the permitted past and future windows.
    for (const [offset, expected] of [
      [MAX_MESSAGE_AGE_SECONDS, undefined],
      [MAX_MESSAGE_AGE_SECONDS + 1, "MESSAGE_TOO_OLD"],
      [-CLOCK_SKEW_TOLERANCE_SECONDS, undefined],
      [-CLOCK_SKEW_TOLERANCE_SECONDS - 1, "MESSAGE_FROM_FUTURE"],
    ] as const) {
      now = vectors.timestamp + offset;
      const receiver = new NoiseTransport(send, receive, runtime);
      if (expected) code(() => receiver.decrypt(frame), expected);
      else receiver.decrypt(frame).zeroize();

      // Then: inclusive boundaries are accepted and out-of-window messages are rejected.
      receiver.zeroize();
    }
    send.zeroize();
    receive.zeroize();
  });

  test("catches up rekeys while retaining one previous key for out-of-order peers", () => {
    // Given: a sender and receiver share a tunnel before a daily rekey.
    const { sender, receiver, time } = pair();
    const plaintext = SecretBytes.fromUtf8("fixture");
    const first = sender.encrypt(plaintext);
    time.value += REKEY_INTERVAL_SECONDS;
    const second = sender.encrypt(plaintext);
    time.value += REKEY_INTERVAL_SECONDS;
    const third = sender.encrypt(plaintext);

    // When: the newest response arrives before the preceding interval's response.
    receiver.decrypt(third).zeroize();
    receiver.decrypt(second).zeroize();

    // Then: one previous interval is retained, but older key material is no longer available.
    code(() => receiver.decrypt(first), "MESSAGE_TOO_OLD");
    const state = receiver.saveState();
    expect(
      state.expose((bytes) =>
        (decodeCbor(bytes) as Map<string, unknown>).get("recv_rekey_counter"),
      ),
    ).toBe(2);
    state.zeroize();
    plaintext.zeroize();
    sender.zeroize();
    receiver.zeroize();
  });

  test("persists only secret-wrapped transport state and documents replay loss after restart", () => {
    // Given: a receiver has consumed a valid frame before saving its encrypted-store payload.
    const { sender, receiver, time } = pair();
    const plaintext = SecretBytes.fromUtf8("fixture");
    const frame = sender.encrypt(plaintext);
    receiver.decrypt(frame).zeroize();
    const state = receiver.saveState();

    // When: a new process restores that secret-wrapped state.
    const restored = NoiseTransport.restoreState(state, { now: () => time.value });

    // Then: key continuity works, but protocol state alone does not persist replay history.
    expect(JSON.stringify(state)).toBe('"[REDACTED]"');
    restored.decrypt(frame).zeroize();

    // And: the application must reject obsolete request IDs after restart, as documented.
    state.zeroize();
    restored.zeroize();
    plaintext.zeroize();
    sender.zeroize();
    receiver.zeroize();
    code(() => restored.saveState(), "DESTROYED");
    code(() => restored.decrypt(frame), "DESTROYED");
    code(() => restored.encrypt(SecretBytes.fromUtf8("fixture")), "DESTROYED");
  });

  test("rejects wrong PSKs, changed handshake packets and out-of-order handshake calls", () => {
    // Given: peers disagree on their pairing secret.
    const psk = secret(vectors.psk);
    const wrong = SecretBytes.fromBytes(new Uint8Array(32).fill(255));
    const initiator = new NoiseHandshake("initiator", psk);
    const responder = new NoiseHandshake("responder", wrong);

    // When: callers violate sequencing or complete the wrong-PSK handshake.
    code(() => initiator.finish(), "INVALID_STATE");
    code(() => responder.writeMessage(), "INVALID_STATE");
    responder.readMessage(initiator.writeMessage());
    code(() => initiator.writeMessage(), "INVALID_STATE");
    code(() => initiator.readMessage(responder.writeMessage()), "AUTHENTICATION_FAILED");

    // Then: failed authentication destroys the handshake instead of reusing its state.
    code(() => initiator.readMessage(unhex(vectors.finish)), "DESTROYED");
    const second = new NoiseHandshake("responder", psk);
    code(() => second.readMessage(new Uint8Array([0])), "AUTHENTICATION_FAILED");
    second.zeroize();
    responder.zeroize();
    psk.zeroize();
    wrong.zeroize();
  });
});

describe("hostile wire and persistence boundaries", () => {
  test("rejects unknown application messages, invalid base64 and secret-bearing extra fields", () => {
    // Given: untrusted application envelopes, including unsupported future message kinds.
    const messages = [
      null,
      [],
      {},
      { type: "credential-create", encrypted: "AQ==" },
      { type: "credential-response", encrypted: "bad" },
      { type: "credential-request", encrypted: "AB==" },
      { type: "credential-request", encrypted: "AQ==", password: "fixture" },
      { type: "handshake-response", data: "AQ==", ciphersuite: "unknown" },
      { type: "handshake-init", data: "AQ==", ciphersuite: V0_CIPHERSUITE, psk_id: "wrong" },
    ];

    // When: hostile records arrive as UTF-8 JSON.
    for (const message of messages) {
      // Then: unsupported shapes fail without reflecting any values.
      code(
        () => decodeProtocolMessage(new TextEncoder().encode(JSON.stringify(message))),
        "MALFORMED_FRAME",
      );
    }
    code(() => decodeProtocolMessage(new Uint8Array([255])), "MALFORMED_FRAME");
    code(() => decodeProtocolMessage(new Uint8Array(65_536)), "MALFORMED_FRAME");
    code(
      () =>
        encodeProtocolMessage({
          type: "credential-request",
          encrypted: "A".repeat(65_536),
        } as never),
      "MALFORMED_FRAME",
    );
    code(
      () =>
        encodeProtocolMessage({
          type: "credential-request",
          encrypted: "A".repeat(65_532),
        } as never),
      "MALFORMED_FRAME",
    );
  });

  test("rejects malformed pairing tokens and invalid signing inputs with constant errors", () => {
    // Given: pairing tokens and challenges that do not match the pinned byte lengths.
    const invalidTokens = [
      new Uint8Array(128),
      new Uint8Array(129).fill(255),
      new TextEncoder().encode("z".repeat(129)),
    ];

    // When: trusted callers submit these malformed values to the security boundary.
    for (const token of invalidTokens) {
      const value = SecretBytes.fromBytes(token);
      code(() => parsePskToken(value), "MALFORMED_FRAME");
      value.zeroize();
    }
    const short = SecretBytes.fromBytes(new Uint8Array(1));
    code(() => createRelayAuthResponse(short, new Uint8Array(32)), "MALFORMED_FRAME");
    code(() => createRelayAuthResponse(short, new Uint8Array(1)), "MALFORMED_FRAME");

    // Then: no malformed input becomes a handshake or a relay identity.
    code(() => new NoiseHandshake("initiator", short), "MALFORMED_FRAME");
    const good = secret(vectors.psk);
    code(() => new NoiseHandshake("unknown" as never, good), "MALFORMED_FRAME");
    short.zeroize();
    good.zeroize();
  });

  test("rejects malformed COSE identity and signature containers", () => {
    // Given: an otherwise genuine identity with individual structural fields replaced.
    const seed = secret(vectors.auth.seed);
    const challenge = unhex(vectors.auth.challenge);
    const response = createRelayAuthResponse(seed, challenge);
    const invalid: unknown[] = [{ AuthResponse: [] }, { AuthResponse: [{}, {}] }];
    for (const identity of [
      new Map<string | number, unknown>([
        [1, 2],
        [3, -8],
        [-1, -8],
        [-2, new Uint8Array(32)],
      ]),
      new Map<string | number, unknown>([
        [1, 1],
        [3, -8],
        [-1, -8],
        [-2, new Uint8Array(1)],
      ]),
    ]) {
      const copy = structuredClone(response);
      copy.AuthResponse[0].cose_key_bytes = [...encodeCbor(identity as never)];
      invalid.push(copy);
    }
    for (const signature of [
      [],
      [new Uint8Array([0]), new Map(), challenge, new Uint8Array(64)],
      [encodeCbor(new Map([[1, -7]])), new Map(), challenge, new Uint8Array(64)],
      [encodeCbor(new Map([[1, -8]])), new Map(), challenge, new Uint8Array(1)],
    ]) {
      const copy = structuredClone(response);
      copy.AuthResponse[1].cose_sign1_bytes = [...encodeCbor(signature as never)];
      invalid.push(copy);
    }

    // When: a relay verifies each invalid container.
    const outcomes = invalid.map((value) => verifyRelayAuthResponse(value, challenge));

    // Then: all malformed records and wrong-length challenges fail closed.
    expect(outcomes.every((value) => value === undefined)).toBe(true);
    expect(verifyRelayAuthResponse(response, new Uint8Array(1))).toBeUndefined();
    seed.zeroize();
  });

  test("bounds rekey work and rejects invalid nonces or packet headers", () => {
    // Given: an authenticated receiver and adversarial unauthenticated packet metadata.
    const { sender, receiver, time } = pair();
    const plaintext = SecretBytes.fromUtf8("fixture");
    const frame = sender.encrypt(plaintext);
    const badPackets = [
      changePacket(frame, (packet) => packet.set("nonce", new Array(24).fill(255))),
      changePacket(frame, (packet) => packet.set("nonce", [1])),
      changePacket(frame, (packet) => packet.set("ciphertext", [])),
      changePacket(frame, (packet) => packet.set("aad", [0])),
    ];
    for (const packet of badPackets) code(() => receiver.decrypt(packet), "MALFORMED_FRAME");
    for (const [field, value, expected] of [
      ["ciphersuite", "unknown", "MALFORMED_FRAME"],
      ["timestamp", -1, "MALFORMED_FRAME"],
      ["chain_counter", 0, "NOISE_DESYNCHRONIZED"],
      ["chain_counter", MAX_REKEY_GAP + 2, "NOISE_DESYNCHRONIZED"],
    ] as const) {
      const changed = changePacket(frame, (packet) => {
        const header = decodeCbor(cborBytes(packet.get("aad") as never)) as Map<string, unknown>;
        header.set(field, value);
        packet.set("aad", [...encodeCbor(header as never)]);
      });
      code(() => receiver.decrypt(changed), expected);
    }

    // When: send-side time jumps beyond the maximum ratchet catch-up bound.
    time.value += REKEY_INTERVAL_SECONDS * (MAX_REKEY_GAP + 1);

    // Then: excessive work is refused rather than looping over an unbounded interval count.
    code(() => sender.encrypt(plaintext), "NOISE_DESYNCHRONIZED");
    plaintext.zeroize();
    sender.zeroize();
    receiver.zeroize();
  });

  test("rejects unsupported persisted state without accepting zero counters or arbitrary intervals", () => {
    // Given: a genuine encrypted-store payload and structural mutations of its metadata.
    const { sender, receiver } = pair();
    const original = sender.saveState();
    for (const [field, value] of [
      ["ciphersuite", "unknown"],
      ["rekey_interval", 0],
      ["send_rekey_counter", 0],
      ["recv_rekey_counter", 0],
      ["send_key", [1]],
    ] as const) {
      const data = original.expose((bytes) => decodeCbor(bytes)) as Map<string, unknown>;
      data.set(field, value);
      const bad = SecretBytes.fromBytes(encodeCbor(data as never));

      // When: a new executor attempts to restore corrupted state.
      code(() => NoiseTransport.restoreState(bad), "MALFORMED_FRAME");

      // Then: the malformed state is rejected and its fixture buffer is discarded.
      bad.zeroize();
    }
    original.zeroize();
    sender.zeroize();
    receiver.zeroize();
  });

  test("destroys key buffers on explicit shutdown and on handshake construction failure", () => {
    // Given: a valid pairing key and an invalid deterministic entropy source.
    const psk = secret(vectors.psk);
    const broken = new NoiseHandshake("initiator", psk, { randomBytes: () => new Uint8Array(1) });

    // When: handshake generation fails or callers explicitly cancel an incomplete handshake.
    code(() => broken.writeMessage(), "AUTHENTICATION_FAILED");
    const cancelled = new NoiseHandshake("initiator", psk);
    cancelled.zeroize();

    // Then: key-holding objects cannot be reused after failure or cancellation.
    code(() => broken.finish(), "DESTROYED");
    code(() => cancelled.writeMessage(), "DESTROYED");
    expect(Bun.inspect(cancelled)).toBe("NoiseHandshake([REDACTED])");
    psk.zeroize();
  });
});

describe("ambiguous framing regression tests", () => {
  test("rejects duplicate JSON envelope fields rather than accepting the last discriminator", () => {
    // Given: an attacker supplies two conflicting message discriminators.
    const ambiguous = new TextEncoder().encode(
      '{"type":"unknown","type":"credential-request","encrypted":"AQ=="}',
    );

    // When: the application envelope crosses the protocol boundary.
    // Then: the frame is rejected instead of being interpreted differently by peers.
    code(() => decodeProtocolMessage(ambiguous), "MALFORMED_FRAME");
  });

  test("rejects a negative CBOR integer outside the supported exact numeric range", () => {
    // Given: a CBOR integer has a valid u64 encoding but cannot be represented exactly as a safe JS integer.
    const unsafe = unhex("3b001fffffffffffff");

    // When: the caller decodes the untrusted frame.
    // Then: no rounded counter or timestamp is returned.
    code(() => decodeCbor(unsafe), "MALFORMED_FRAME");
  });
});

describe("fixture provenance and secret-buffer ownership", () => {
  test("pins both the independent oracle and its expected bytes by digest", async () => {
    // Given: checked-in expected bytes and a separately maintained oracle manifest.
    const manifest = await Bun.file(
      new URL("./fixtures/protocol-v0-provenance.json", import.meta.url),
    ).json();
    const generator = await Bun.file(
      new URL("./fixtures/generate-protocol-v0-vectors.ts", import.meta.url),
    ).arrayBuffer();
    const expected = await Bun.file(
      new URL("./fixtures/protocol-v0-vectors.json", import.meta.url),
    ).arrayBuffer();

    // When: native Bun recomputes digests without executing the offline Node oracle.
    const generatorHash = new Bun.CryptoHasher("sha256").update(generator).digest("hex");
    const vectorHash = new Bun.CryptoHasher("sha256").update(expected).digest("hex");

    // Then: changed expected bytes or oracle source require an explicit provenance review.
    expect(generatorHash).toBe(manifest.generatorSha256);
    expect(vectorHash).toBe(manifest.vectorsSha256);
    expect(manifest.upstreamCommit).toBe(vectors.provenance.commit);
    expect(
      Object.values(manifest.sourceSha256).every((hash) => /^[0-9a-f]{64}$/.test(String(hash))),
    ).toBe(true);
  });

  test("wipes exposed persistence bytes and rejects malformed scalar state before key construction", () => {
    // Given: a live session and an owned persistence buffer destined for encrypted storage.
    const { sender, receiver } = pair();
    const state = sender.saveState();
    const exposed = state.expose((bytes) => bytes);
    for (const [field, value] of [
      ["send_rekey_counter", -1],
      ["recv_rekey_counter", Number.MAX_SAFE_INTEGER + 1],
      ["last_rekeyed_time", "fixture-secret"],
      ["rekey_interval", 1],
    ] as const) {
      const record = state.expose((bytes) => decodeCbor(bytes)) as Map<string, unknown>;
      if (typeof value === "number" && !Number.isSafeInteger(value)) {
        code(() => encodeCbor(new Map([["counter", value]])), "MALFORMED_FRAME");
        continue;
      }
      record.set(field, value);
      const corrupted = SecretBytes.fromBytes(encodeCbor(record as never));

      // When: corrupted persisted metadata is restored.
      code(() => NoiseTransport.restoreState(corrupted), "MALFORMED_FRAME");
      corrupted.zeroize();
    }
    state.zeroize();

    // Then: the previously exposed encoded key bytes are overwritten in place.
    expect(exposed.every((byte) => byte === 0)).toBe(true);
    sender.zeroize();
    receiver.zeroize();
  });

  test("accepts uppercase pairing hex without creating a PSK-bearing text value", () => {
    // Given: the owner's secure token field used uppercase hex characters.
    const token = SecretBytes.fromBytes(
      new TextEncoder().encode(`${vectors.psk}_${vectors.auth.fingerprint}`.toUpperCase()),
    );

    // When: ASCII hex bytes are parsed directly into owned buffers.
    const parsed = parsePskToken(token);

    // Then: key bytes and public addressing are unchanged.
    expect(parsed.psk.expose(hex)).toBe(vectors.psk);
    expect(hex(parsed.fingerprint)).toBe(vectors.auth.fingerprint);
    parsed.psk.zeroize();
    token.zeroize();
  });
});

describe("escaped JSON discriminator regression", () => {
  test("rejects escaped keys and values instead of overlooking escaped duplicates", () => {
    // Given: JSON escapes hide conflicting keys or an alternative spelling of a wire value.
    const frames = [
      '{"ty\\u0070e":"credential-response","type":"credential-request","encrypted":"AQ=="}',
      '{"type":"credential-request","encry\\u0070ted":"Ag==","encrypted":"AQ=="}',
      '{"type":"credential-request","encrypted":"AQ\\u003d\\u003d"}',
    ];

    // When: each nonliteral envelope reaches the pinned ASCII-only profile.
    for (const frame of frames) {
      // Then: every ambiguous or escaped representation is refused with a constant error.
      code(() => decodeProtocolMessage(new TextEncoder().encode(frame)), "MALFORMED_FRAME");
    }
  });
});
