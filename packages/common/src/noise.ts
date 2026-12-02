import { chacha20poly1305, xchacha20poly1305 } from "@noble/ciphers/chacha.js";
import { x25519 } from "@noble/curves/ed25519.js";
import { hmac } from "@noble/hashes/hmac.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";

import {
  cborBytes,
  cborMap,
  type CborValue,
  decodeCbor,
  encodeCbor,
  protocolFailure,
} from "./cbor.ts";
import { SecretBytes } from "./secret.ts";

export const AGENT_ACCESS_V0_COMMIT = "3b000d15af71be5ddcf8893b099f3a66d386be9d";
export const V0_CIPHERSUITE = "ClassicalNNpsk2_25519_XChaCha20Poly1035";
export const NOISE_HANDSHAKE_NAME = "Noise_NNpsk2_25519_ChaChaPoly_SHA256";
export const MAX_MESSAGE_AGE_SECONDS = 86_400;
export const CLOCK_SKEW_TOLERANCE_SECONDS = 60;
export const REKEY_INTERVAL_SECONDS = 86_400;
export const MAX_REKEY_GAP = 1_024;

export interface ProtocolRuntime {
  now?: () => number;
  /** Deterministic fixtures only; production uses crypto.getRandomValues. */
  randomBytes?: (length: number) => Uint8Array;
}

const randomBytes = (length: number) => crypto.getRandomValues(new Uint8Array(length));
const concat = (...parts: Uint8Array[]) => Uint8Array.from(parts.flatMap((part) => [...part]));
const inspect = Symbol.for("nodejs.util.inspect.custom");
const nowSeconds = () => Math.floor(Date.now() / 1000);
const uint = (value: unknown) => {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) protocolFailure();
  return value;
};
const copyKey = (key: SecretBytes) =>
  key.expose((bytes) => {
    if (bytes.length !== 32) protocolFailure();
    return SecretBytes.fromBytes(bytes);
  });

// Noise uses HKDF outputs T1/T2/T3 without an info field.
function noiseHkdf(chainingKey: Uint8Array, input: Uint8Array, count: number): Uint8Array[] {
  const temporary = hmac(sha256, chainingKey, input);
  const outputs: Uint8Array[] = [];
  let previous = new Uint8Array(0);
  for (let i = 1; i <= count; i++) {
    const material = concat(previous, Uint8Array.of(i));
    previous = hmac(sha256, temporary, material);
    material.fill(0);
    outputs.push(previous);
  }
  temporary.fill(0);
  return outputs;
}

/** Classical NNpsk2 only: ChaChaPoly handshake, XChaChaPoly transport after Split. */
export class NoiseHandshake {
  #psk: SecretBytes;
  #privateKey: SecretBytes | undefined;
  #remotePublic: Uint8Array | undefined;
  #chainingKey: Uint8Array;
  #hash: Uint8Array;
  #key: Uint8Array | undefined;
  #step = 0;
  #destroyed = false;
  #fingerprint: string | undefined;

  constructor(
    private readonly role: "initiator" | "responder",
    psk: SecretBytes,
    private readonly runtime: ProtocolRuntime = {},
  ) {
    if (role !== "initiator" && role !== "responder") protocolFailure();
    this.#psk = copyKey(psk);
    this.#chainingKey = sha256(new TextEncoder().encode(NOISE_HANDSHAKE_NAME));
    this.#hash = sha256(this.#chainingKey); // Empty prologue is still mixed into h.
  }

  #active() {
    if (this.#destroyed) protocolFailure("DESTROYED");
  }

  #mixHash(bytes: Uint8Array) {
    this.#hash = sha256(concat(this.#hash, bytes));
  }

  #mixKey(bytes: Uint8Array, withHash = false) {
    const outputs = noiseHkdf(this.#chainingKey, bytes, withHash ? 3 : 2);
    this.#chainingKey.fill(0);
    this.#key?.fill(0);
    this.#chainingKey = outputs[0]!;
    if (withHash) {
      this.#mixHash(outputs[1]!);
      outputs[1]!.fill(0);
    }
    this.#key = outputs[withHash ? 2 : 1]!;
  }

  #ephemeral() {
    const bytes = (this.runtime.randomBytes ?? randomBytes)(32);
    if (!(bytes instanceof Uint8Array) || bytes.length !== 32) protocolFailure();
    this.#privateKey = SecretBytes.fromBytes(bytes);
    bytes.fill(0);
    return this.#privateKey.expose((key) => x25519.getPublicKey(key));
  }

  #mixPublic(publicKey: Uint8Array) {
    this.#mixHash(publicKey);
    this.#mixKey(publicKey); // The PSK modifier mixes every e into the chaining key.
  }

  #mixDhAndPsk() {
    const dh = this.#privateKey!.expose((key) => x25519.getSharedSecret(key, this.#remotePublic!));
    try {
      this.#mixKey(dh);
      this.#psk.expose((key) => this.#mixKey(key, true));
    } finally {
      dh.fill(0);
    }
  }

  writeMessage(): Uint8Array {
    this.#active();
    const start = this.role === "initiator" && this.#step === 0;
    const finish = this.role === "responder" && this.#step === 1;
    if (!start && !finish) protocolFailure("INVALID_STATE");
    try {
      const publicKey = this.#ephemeral();
      this.#mixPublic(publicKey);
      if (finish) this.#mixDhAndPsk();
      const encrypted = chacha20poly1305(this.#key!, new Uint8Array(12), this.#hash).encrypt(
        new Uint8Array(0),
      );
      this.#mixHash(encrypted);
      this.#step++;
      return encodeCbor(
        new Map<string | number, CborValue>([
          ["message_type", start ? "HandshakeStart" : "HandshakeFinish"],
          ["ciphersuite", V0_CIPHERSUITE],
          ["payload", [...concat(publicKey, encrypted)]],
        ]),
      );
    } catch {
      this.zeroize();
      protocolFailure("AUTHENTICATION_FAILED");
    }
  }

  readMessage(frame: Uint8Array): void {
    this.#active();
    const start = this.role === "responder" && this.#step === 0;
    const finish = this.role === "initiator" && this.#step === 1;
    if (!start && !finish) protocolFailure("INVALID_STATE");
    try {
      const packet = cborMap(decodeCbor(frame), ["message_type", "ciphersuite", "payload"]);
      if (
        packet.get("message_type") !== (start ? "HandshakeStart" : "HandshakeFinish") ||
        packet.get("ciphersuite") !== V0_CIPHERSUITE
      ) {
        protocolFailure();
      }
      const payload = cborBytes(packet.get("payload"), 48);
      this.#remotePublic = payload.slice(0, 32);
      this.#mixPublic(this.#remotePublic);
      if (finish) this.#mixDhAndPsk();
      const encrypted = payload.subarray(32);
      const plaintext = chacha20poly1305(this.#key!, new Uint8Array(12), this.#hash).decrypt(
        encrypted,
      );
      plaintext.fill(0);
      this.#mixHash(encrypted);
      this.#step++;
    } catch {
      this.zeroize();
      protocolFailure("AUTHENTICATION_FAILED");
    }
  }

  finish(): NoiseTransport {
    this.#active();
    if (this.#step !== 2) protocolFailure("INVALID_STATE");
    const [i2r, r2i] = noiseHkdf(this.#chainingKey, new Uint8Array(0), 2);
    const fingerprintInput = concat(r2i!, i2r!);
    this.#fingerprint = bytesToHex(sha256(fingerprintInput).subarray(0, 3));
    fingerprintInput.fill(0);
    const send = SecretBytes.fromBytes(this.role === "initiator" ? i2r! : r2i!);
    const receive = SecretBytes.fromBytes(this.role === "initiator" ? r2i! : i2r!);
    try {
      return new NoiseTransport(send, receive, this.runtime);
    } finally {
      send.zeroize();
      receive.zeroize();
      i2r!.fill(0);
      r2i!.fill(0);
      this.zeroize();
    }
  }

  get fingerprint(): string | undefined {
    return this.#fingerprint;
  }

  zeroize(): void {
    this.#psk.zeroize();
    this.#privateKey?.zeroize();
    this.#chainingKey.fill(0);
    this.#key?.fill(0);
    this.#destroyed = true;
  }

  toJSON() {
    return "[REDACTED]";
  }
  [inspect]() {
    return "NoiseHandshake([REDACTED])";
  }
}

function rekey(key: Uint8Array): Uint8Array {
  const encrypted = xchacha20poly1305(key, new Uint8Array(24).fill(255)).encrypt(
    new Uint8Array(32),
  );
  const next = encrypted.slice(0, 32);
  encrypted.fill(0);
  return next;
}

/** Owns secret key copies. Authenticated plaintext and persistence return SecretBytes. */
export class NoiseTransport {
  #send: SecretBytes;
  #receive: SecretBytes;
  #sendCounter = 1;
  #receiveCounter = 1;
  #lastRekey: number;
  #interval = REKEY_INTERVAL_SECONDS;
  #seen = new Map<string, number>();
  #destroyed = false;

  constructor(
    send: SecretBytes,
    receive: SecretBytes,
    private readonly runtime: ProtocolRuntime = {},
  ) {
    this.#lastRekey = uint((runtime.now ?? nowSeconds)());
    send.expose((bytes) => {
      if (bytes.length !== 32) protocolFailure();
    });
    receive.expose((bytes) => {
      if (bytes.length !== 32) protocolFailure();
    });
    this.#send = copyKey(send);
    this.#receive = copyKey(receive);
  }

  #active() {
    if (this.#destroyed) protocolFailure("DESTROYED");
  }
  #now() {
    return uint((this.runtime.now ?? nowSeconds)());
  }

  encrypt(plaintext: SecretBytes): Uint8Array {
    this.#active();
    const now = this.#now();
    const gap = Math.floor(Math.max(0, now - this.#lastRekey) / this.#interval);
    if (gap > MAX_REKEY_GAP) protocolFailure("NOISE_DESYNCHRONIZED");
    for (let i = 0; i < gap; i++) {
      const next = this.#send.expose(rekey);
      this.#send.zeroize();
      this.#send = SecretBytes.fromBytes(next);
      next.fill(0);
      this.#sendCounter++;
      this.#lastRekey += this.#interval;
    }
    const aad = encodeCbor(
      new Map<string | number, CborValue>([
        ["timestamp", now],
        ["chain_counter", this.#sendCounter],
        ["ciphersuite", V0_CIPHERSUITE],
      ]),
    );
    const nonce = (this.runtime.randomBytes ?? randomBytes)(24);
    if (!(nonce instanceof Uint8Array) || nonce.length !== 24 || nonce.every((b) => b === 255))
      protocolFailure();
    const ciphertext = this.#send.expose((key) =>
      plaintext.expose((bytes) => xchacha20poly1305(key, nonce, aad).encrypt(bytes)),
    );
    try {
      return encodeCbor(
        new Map<string | number, CborValue>([
          ["nonce", [...nonce]],
          ["ciphertext", [...ciphertext]],
          ["aad", [...aad]],
        ]),
      );
    } finally {
      ciphertext.fill(0);
    }
  }

  decrypt(frame: Uint8Array): SecretBytes {
    this.#active();
    const packet = cborMap(decodeCbor(frame), ["nonce", "ciphertext", "aad"]);
    const nonce = cborBytes(packet.get("nonce"), 24);
    if (nonce.every((b) => b === 255)) protocolFailure();
    const ciphertext = cborBytes(packet.get("ciphertext"));
    if (ciphertext.length < 16) protocolFailure();
    const aad = cborBytes(packet.get("aad"));
    const headers = cborMap(decodeCbor(aad), ["timestamp", "chain_counter", "ciphersuite"]);
    if (headers.get("ciphersuite") !== V0_CIPHERSUITE) protocolFailure();
    const timestamp = uint(headers.get("timestamp"));
    const counter = uint(headers.get("chain_counter"));
    const now = this.#now();
    if (timestamp < Math.max(0, now - MAX_MESSAGE_AGE_SECONDS)) protocolFailure("MESSAGE_TOO_OLD");
    if (timestamp > now + CLOCK_SKEW_TOLERANCE_SECONDS) protocolFailure("MESSAGE_FROM_FUTURE");
    if (counter < this.#receiveCounter || counter - this.#receiveCounter > MAX_REKEY_GAP)
      protocolFailure("NOISE_DESYNCHRONIZED");
    for (const [seen, time] of this.#seen)
      if (time < now - MAX_MESSAGE_AGE_SECONDS) this.#seen.delete(seen);
    const nonceId = bytesToHex(nonce);
    if (this.#seen.has(nonceId)) protocolFailure("REPLAY_DETECTED");
    let candidate: Uint8Array = this.#receive.expose((key) => key.slice());
    let retained = candidate;
    const retainedCounter = Math.max(this.#receiveCounter, counter - 1);
    try {
      for (let at = this.#receiveCounter; at < counter; at++) {
        const next = rekey(candidate);
        if (candidate !== retained) candidate.fill(0);
        if (at + 1 <= retainedCounter) {
          retained.fill(0);
          retained = next;
        }
        candidate = next;
      }
      let plaintext: Uint8Array;
      try {
        plaintext = xchacha20poly1305(candidate, nonce, aad).decrypt(ciphertext);
      } catch {
        protocolFailure("AUTHENTICATION_FAILED");
      }
      const result = SecretBytes.fromBytes(plaintext);
      plaintext.fill(0);
      this.#receive.zeroize();
      this.#receive = SecretBytes.fromBytes(retained);
      this.#receiveCounter = retainedCounter;
      this.#seen.set(nonceId, timestamp); // Never poison replay/key state before authentication.
      return result;
    } finally {
      candidate.fill(0);
      retained.fill(0);
    }
  }

  saveState(): SecretBytes {
    this.#active();
    const sendArray = this.#send.expose((send) => [...send]);
    const receiveArray = this.#receive.expose((receive) => [...receive]);
    const bytes = encodeCbor(
      new Map<string | number, CborValue>([
        ["ciphersuite", V0_CIPHERSUITE],
        ["send_key", sendArray],
        ["recv_key", receiveArray],
        ["send_rekey_counter", this.#sendCounter],
        ["recv_rekey_counter", this.#receiveCounter],
        ["last_rekeyed_time", this.#lastRekey],
        ["rekey_interval", this.#interval],
      ]),
    );
    sendArray.fill(0);
    receiveArray.fill(0);
    try {
      return SecretBytes.fromBytes(bytes);
    } finally {
      bytes.fill(0);
    }
  }

  /** Replay history is intentionally not in upstream state; caller must guard active request IDs after restart. */
  static restoreState(state: SecretBytes, runtime: ProtocolRuntime = {}): NoiseTransport {
    return state.expose((bytes) => {
      const data = cborMap(decodeCbor(bytes), [
        "ciphersuite",
        "send_key",
        "recv_key",
        "send_rekey_counter",
        "recv_rekey_counter",
        "last_rekeyed_time",
        "rekey_interval",
      ]);
      if (
        data.get("ciphersuite") !== V0_CIPHERSUITE ||
        data.get("rekey_interval") !== REKEY_INTERVAL_SECONDS
      )
        protocolFailure();
      const sendCounter = uint(data.get("send_rekey_counter"));
      const receiveCounter = uint(data.get("recv_rekey_counter"));
      const lastRekey = uint(data.get("last_rekeyed_time"));
      if (sendCounter < 1 || receiveCounter < 1) protocolFailure();
      const sendBytes = cborBytes(data.get("send_key"), 32);
      const receiveBytes = cborBytes(data.get("recv_key"), 32);
      const send = SecretBytes.fromBytes(sendBytes);
      const receive = SecretBytes.fromBytes(receiveBytes);
      sendBytes.fill(0);
      receiveBytes.fill(0);
      (data.get("send_key") as number[]).fill(0);
      (data.get("recv_key") as number[]).fill(0);
      try {
        const transport = new NoiseTransport(send, receive, runtime);
        transport.#sendCounter = sendCounter;
        transport.#receiveCounter = receiveCounter;
        transport.#lastRekey = lastRekey;
        return transport;
      } finally {
        send.zeroize();
        receive.zeroize();
      }
    });
  }

  zeroize(): void {
    this.#send.zeroize();
    this.#receive.zeroize();
    this.#seen.clear();
    this.#destroyed = true;
  }
  toJSON() {
    return "[REDACTED]";
  }
  [inspect]() {
    return "NoiseTransport([REDACTED])";
  }
}
