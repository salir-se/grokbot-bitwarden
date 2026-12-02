/** Offline oracle: node:crypto/OpenSSL, not the production @noble implementation. */
import {
  createCipheriv,
  createHash,
  createHmac,
  createPrivateKey,
  createPublicKey,
  diffieHellman,
  sign,
} from "node:crypto";
import { writeFileSync } from "node:fs";

const hex = (bytes: Uint8Array) => Buffer.from(bytes).toString("hex");
const buffer = (...parts: Uint8Array[]) => Buffer.concat(parts);
const hash = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest();
const hmac = (key: Uint8Array, value: Uint8Array) =>
  createHmac("sha256", key).update(value).digest();
const hkdf = (key: Uint8Array, input: Uint8Array, count: number) => {
  const temporary = hmac(key, input);
  const result: Buffer[] = [];
  for (let i = 1; i <= count; i++)
    result.push(hmac(temporary, buffer(result.at(-1) ?? Buffer.alloc(0), Buffer.of(i))));
  return result;
};
const encrypt = (key: Uint8Array, nonce: Uint8Array, aad: Uint8Array, text: Uint8Array) => {
  const cipher = createCipheriv("chacha20-poly1305", key, nonce, { authTagLength: 16 });
  cipher.setAAD(aad, { plaintextLength: text.length });
  return buffer(cipher.update(text), cipher.final(), cipher.getAuthTag());
};
const privateKey = (seed: Uint8Array, oid: "6e" | "70") =>
  createPrivateKey({
    key: buffer(Buffer.from(`302e020100300506032b65${oid}04220420`, "hex"), seed),
    format: "der",
    type: "pkcs8",
  });
// Deliberately separate CBOR encoder from production; fixed fixture types only.
function cbor(value: unknown): Buffer {
  const head = (major: number, size: number) => {
    if (size < 24) return Buffer.of((major << 5) | size);
    if (size <= 255) return Buffer.of((major << 5) | 24, size);
    if (size <= 65535) return Buffer.of((major << 5) | 25, size >>> 8, size & 255);
    const out = Buffer.alloc(5);
    out[0] = (major << 5) | 26;
    out.writeUInt32BE(size, 1);
    return out;
  };
  if (typeof value === "number") return head(value >= 0 ? 0 : 1, value >= 0 ? value : -value - 1);
  if (typeof value === "string") {
    const b = Buffer.from(value);
    return buffer(head(3, b.length), b);
  }
  if (value instanceof Uint8Array) return buffer(head(2, value.length), value);
  if (Array.isArray(value)) return buffer(head(4, value.length), ...value.map(cbor));
  if (value instanceof Map)
    return buffer(head(5, value.size), ...[...value].flatMap(([k, v]) => [cbor(k), cbor(v)]));
  throw new Error("unsupported oracle fixture");
}

// HChaCha20 core, independently expressed with the IETF draft's 20 rounds.
function hchacha(key: Uint8Array, nonce: Uint8Array): Buffer {
  const input = buffer(Buffer.from("expand 32-byte k"), key, nonce);
  const x = Array.from({ length: 16 }, (_, i) => input.readUInt32LE(i * 4));
  const rotate = (v: number, n: number) => (v << n) | (v >>> (32 - n));
  const q = (a: number, b: number, c: number, d: number) => {
    x[a] = (x[a]! + x[b]!) >>> 0;
    x[d] = rotate(x[d]! ^ x[a]!, 16);
    x[c] = (x[c]! + x[d]!) >>> 0;
    x[b] = rotate(x[b]! ^ x[c]!, 12);
    x[a] = (x[a]! + x[b]!) >>> 0;
    x[d] = rotate(x[d]! ^ x[a]!, 8);
    x[c] = (x[c]! + x[d]!) >>> 0;
    x[b] = rotate(x[b]! ^ x[c]!, 7);
  };
  for (let i = 0; i < 10; i++) {
    q(0, 4, 8, 12);
    q(1, 5, 9, 13);
    q(2, 6, 10, 14);
    q(3, 7, 11, 15);
    q(0, 5, 10, 15);
    q(1, 6, 11, 12);
    q(2, 7, 8, 13);
    q(3, 4, 9, 14);
  }
  const out = Buffer.alloc(32);
  [0, 1, 2, 3, 12, 13, 14, 15].forEach((at, i) => out.writeUInt32LE(x[at]! >>> 0, i * 4));
  return out;
}
const xencrypt = (key: Uint8Array, nonce: Uint8Array, aad: Uint8Array, text: Uint8Array) =>
  encrypt(
    hchacha(key, nonce.subarray(0, 16)),
    buffer(Buffer.alloc(4), nonce.subarray(16)),
    aad,
    text,
  );

const psk = Buffer.from(Array.from({ length: 32 }, (_, i) => i));
const initiatorSeed = Buffer.from(Array.from({ length: 32 }, (_, i) => i + 32));
const responderSeed = Buffer.from(Array.from({ length: 32 }, (_, i) => i + 64));
const iPrivate = privateKey(initiatorSeed, "6e");
const rPrivate = privateKey(responderSeed, "6e");
const iPublic = createPublicKey(iPrivate).export({ format: "der", type: "spki" }).subarray(-32);
const rPublic = createPublicKey(rPrivate).export({ format: "der", type: "spki" }).subarray(-32);
const suite = "ClassicalNNpsk2_25519_XChaCha20Poly1035";
let ck: Buffer = hash(Buffer.from("Noise_NNpsk2_25519_ChaChaPoly_SHA256"));
let h: Buffer = hash(ck);
let key: Buffer;
const mixHash = (input: Uint8Array) => {
  h = hash(buffer(h, input));
};
const mixKey = (input: Uint8Array) => {
  [ck, key] = hkdf(ck, input, 2) as [Buffer, Buffer];
};
mixHash(iPublic);
mixKey(iPublic);
const startTag = encrypt(key!, Buffer.alloc(12), h, Buffer.alloc(0));
mixHash(startTag);
const start = buffer(iPublic, startTag);
mixHash(rPublic);
mixKey(rPublic);
mixKey(diffieHellman({ privateKey: rPrivate, publicKey: createPublicKey(iPrivate) }));
const pskOutputs = hkdf(ck, psk, 3);
ck = pskOutputs[0]!;
mixHash(pskOutputs[1]!);
key = pskOutputs[2]!;
const finishTag = encrypt(key, Buffer.alloc(12), h, Buffer.alloc(0));
mixHash(finishTag);
const finish = buffer(rPublic, finishTag);
const [i2r, r2i] = hkdf(ck, Buffer.alloc(0), 2);
const packet = (kind: string, payload: Uint8Array) =>
  cbor(
    new Map<string | number, unknown>([
      ["message_type", kind],
      ["ciphersuite", suite],
      ["payload", [...payload]],
    ]),
  );
const timestamp = 1_700_000_000;
const transport = (sendKey: Uint8Array, counter: number, time: number) => {
  const nonce = Buffer.from(Array.from({ length: 24 }, (_, i) => i + 96));
  const aad = cbor(
    new Map<string | number, unknown>([
      ["timestamp", time],
      ["chain_counter", counter],
      ["ciphersuite", suite],
    ]),
  );
  const plaintext = Buffer.from(
    '{"type":"credential-request","query":{"domain":"example.com"},"timestamp":1700000000,"requestId":"vector-request"}',
  );
  const ciphertext = xencrypt(sendKey, nonce, aad, plaintext);
  return {
    nonce: hex(nonce),
    plaintext: hex(plaintext),
    aad: hex(aad),
    ciphertext: hex(ciphertext),
    packet: hex(
      cbor(
        new Map<string | number, unknown>([
          ["nonce", [...nonce]],
          ["ciphertext", [...ciphertext]],
          ["aad", [...aad]],
        ]),
      ),
    ),
  };
};
const rekeyed = xencrypt(i2r!, Buffer.alloc(24, 255), Buffer.alloc(0), Buffer.alloc(32)).subarray(
  0,
  32,
);
const identitySeed = Buffer.alloc(32, 0x11);
const identityKey = privateKey(identitySeed, "70");
const identityPublic = createPublicKey(identityKey)
  .export({ format: "der", type: "spki" })
  .subarray(-32);
const challenge = Buffer.alloc(32, 0x22);
const coseKey = cbor(
  new Map<string | number, unknown>([
    [1, 1],
    [3, -8],
    [-1, -8],
    [-2, identityPublic],
  ]),
);
const coseSignature = cbor([
  cbor(new Map<string | number, unknown>([[1, -8]])),
  new Map(),
  challenge,
  sign(null, challenge, identityKey),
]);
const output = {
  provenance: {
    upstream: "https://github.com/bitwarden/agent-access/tree/v0.11.0",
    commit: "3b000d15af71be5ddcf8893b099f3a66d386be9d",
    method:
      "Independently derived from pinned ap-noise and ap-proxy-protocol source; node:crypto/OpenSSL X25519, ChaChaPoly, SHA256, HMAC and Ed25519; standalone HChaCha and CBOR oracle; NOT exported by aac or captured from a live peer.",
  },
  psk: hex(psk),
  initiatorSeed: hex(initiatorSeed),
  responderSeed: hex(responderSeed),
  start: hex(packet("HandshakeStart", start)),
  finish: hex(packet("HandshakeFinish", finish)),
  i2r: hex(i2r!),
  r2i: hex(r2i!),
  fingerprint: hex(hash(buffer(r2i!, i2r!)).subarray(0, 3)),
  timestamp,
  transport: transport(i2r!, 1, timestamp),
  rekeyed: { key: hex(rekeyed), ...transport(rekeyed, 2, timestamp + 86_400) },
  auth: {
    seed: hex(identitySeed),
    challenge: hex(challenge),
    publicKey: hex(identityPublic),
    fingerprint: hex(hash(identityPublic)),
    coseKey: hex(coseKey),
    coseSignature: hex(coseSignature),
  },
};
writeFileSync(
  new URL("./protocol-v0-vectors.json", import.meta.url),
  `${JSON.stringify(output, null, 2)}\n`,
);
