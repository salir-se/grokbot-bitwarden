import { ed25519 } from "@noble/curves/ed25519.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";

import {
  cborMap,
  type CborValue,
  decodeCbor,
  encodeCbor,
  MAX_PROTOCOL_FRAME_BYTES,
  protocolFailure,
} from "./cbor.ts";
import { V0_CIPHERSUITE } from "./noise.ts";
import { SecretBytes } from "./secret.ts";

export type ProtocolMessage =
  | { type: "handshake-init"; data: string; ciphersuite: typeof V0_CIPHERSUITE; psk_id?: string }
  | { type: "handshake-response"; data: string; ciphersuite: typeof V0_CIPHERSUITE }
  | { type: "credential-request" | "credential-response"; encrypted: string };

export interface RelayAuthResponse {
  AuthResponse: [{ cose_key_bytes: number[] }, { cose_sign1_bytes: number[] }];
}

/** v0 signs the raw 32-byte challenge, NOT the standard COSE Sig_structure. */
export function createRelayAuthResponse(
  seed: SecretBytes,
  challenge: Uint8Array,
): RelayAuthResponse {
  if (!(challenge instanceof Uint8Array) || challenge.length !== 32) protocolFailure();
  return seed.expose((key) => {
    if (key.length !== 32) protocolFailure();
    const publicKey = ed25519.getPublicKey(key);
    // The pinned implementation writes EdDSA (-8) into crv as well as alg.
    const identity = encodeCbor(
      new Map<string | number, CborValue>([
        [1, 1],
        [3, -8],
        [-1, -8],
        [-2, publicKey],
      ]),
    );
    const protectedHeader = encodeCbor(new Map<string | number, CborValue>([[1, -8]]));
    const signature = ed25519.sign(challenge, key);
    const signed = encodeCbor([protectedHeader, new Map(), challenge, signature]);
    return { AuthResponse: [{ cose_key_bytes: [...identity] }, { cose_sign1_bytes: [...signed] }] };
  });
}

const record = (value: unknown, keys: string[]): Record<string, unknown> => {
  if (value === null || typeof value !== "object" || Array.isArray(value)) protocolFailure();
  const fields = Object.keys(value);
  if (fields.length !== keys.length || keys.some((key) => !Object.hasOwn(value, key)))
    protocolFailure();
  return value as Record<string, unknown>;
};
const bytes = (value: unknown) => {
  if (
    !Array.isArray(value) ||
    value.length > MAX_PROTOCOL_FRAME_BYTES ||
    value.some((b) => !Number.isInteger(b) || b < 0 || b > 255)
  )
    protocolFailure();
  return Uint8Array.from(value);
};

/** Constant-shape rejection; never includes untrusted key/challenge material in diagnostics. */
export function verifyRelayAuthResponse(
  response: unknown,
  challenge: Uint8Array,
): Uint8Array | undefined {
  try {
    if (!(challenge instanceof Uint8Array) || challenge.length !== 32) return undefined;
    const tuple = record(response, ["AuthResponse"]).AuthResponse;
    if (!Array.isArray(tuple) || tuple.length !== 2) return undefined;
    const publicIdentity = bytes(record(tuple[0], ["cose_key_bytes"]).cose_key_bytes);
    const identity = cborMap(decodeCbor(publicIdentity), [1, 3, -1, -2]);
    if (identity.get(1) !== 1 || identity.get(3) !== -8 || identity.get(-1) !== -8)
      return undefined;
    const publicKey = identity.get(-2);
    if (!(publicKey instanceof Uint8Array) || publicKey.length !== 32) return undefined;
    const signed = decodeCbor(bytes(record(tuple[1], ["cose_sign1_bytes"]).cose_sign1_bytes));
    if (!Array.isArray(signed) || signed.length !== 4) return undefined;
    const [protectedBytes, unprotected, payload, signature] = signed;
    if (
      !(protectedBytes instanceof Uint8Array) ||
      !(unprotected instanceof Map) ||
      unprotected.size !== 0 ||
      !(payload instanceof Uint8Array) ||
      !(signature instanceof Uint8Array) ||
      signature.length !== 64
    )
      return undefined;
    const protectedHeader = cborMap(decodeCbor(protectedBytes), [1]);
    if (
      protectedHeader.get(1) !== -8 ||
      payload.length !== 32 ||
      !payload.every((b, i) => b === challenge[i])
    )
      return undefined;
    if (!ed25519.verify(signature, challenge, publicKey, { zip215: false })) return undefined;
    return sha256(publicKey);
  } catch {
    return undefined;
  }
}

function base64(value: unknown): string {
  if (
    typeof value !== "string" ||
    value.length === 0 ||
    value.length > MAX_PROTOCOL_FRAME_BYTES ||
    !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(value)
  )
    protocolFailure();
  if (btoa(atob(value)) !== value) protocolFailure();
  return value;
}

function validateMessage(value: unknown): ProtocolMessage {
  if (value === null || typeof value !== "object" || Array.isArray(value)) protocolFailure();
  const message = value as Record<string, unknown>;
  if (message.type === "handshake-init" || message.type === "handshake-response") {
    const keys = ["type", "data", "ciphersuite"];
    if (message.type === "handshake-init" && Object.hasOwn(message, "psk_id")) keys.push("psk_id");
    record(message, keys);
    base64(message.data);
    if (message.ciphersuite !== V0_CIPHERSUITE) protocolFailure();
    if (
      message.psk_id !== undefined &&
      (typeof message.psk_id !== "string" || !/^[0-9a-f]{16}$/.test(message.psk_id))
    )
      protocolFailure();
  } else if (message.type === "credential-request" || message.type === "credential-response") {
    record(message, ["type", "encrypted"]);
    base64(message.encrypted);
  } else protocolFailure();
  return message as unknown as ProtocolMessage;
}

export function encodeProtocolMessage(message: ProtocolMessage): Uint8Array {
  validateMessage(message);
  const frame = new TextEncoder().encode(JSON.stringify(message));
  if (frame.length > MAX_PROTOCOL_FRAME_BYTES) protocolFailure();
  return frame;
}

export function decodeProtocolMessage(frame: Uint8Array): ProtocolMessage {
  if (!(frame instanceof Uint8Array) || frame.length > MAX_PROTOCOL_FRAME_BYTES) protocolFailure();
  let value: unknown;
  let fields: string[];
  try {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(frame);
    // Pinned fields and values are literal ASCII enums/base64/hex; escaped spellings are unsupported.
    if (text.includes("\\")) protocolFailure();
    value = JSON.parse(text);
    // These envelopes are flat, with base64/enum/hex strings only; keys cannot hide in values.
    fields = [...text.matchAll(/"([^"\\]*)"\s*:/g)].map((match) => match[1]!);
  } catch {
    protocolFailure();
  }
  const validated = validateMessage(value);
  if (fields.length !== Object.keys(validated).length || new Set(fields).size !== fields.length)
    protocolFailure();
  return validated;
}

/** Pairing token remains a secret buffer; returned PSK must be wiped by its owner. */
export function parsePskToken(token: SecretBytes): {
  psk: SecretBytes;
  fingerprint: Uint8Array;
  pskId: string;
} {
  return token.expose((data) => {
    if (data.length !== 129 || data[64] !== 95) protocolFailure();
    const nibble = (byte: number) => {
      if (byte >= 48 && byte <= 57) return byte - 48;
      if (byte >= 65 && byte <= 70) return byte - 55;
      if (byte >= 97 && byte <= 102) return byte - 87;
      protocolFailure();
    };
    const key = new Uint8Array(32);
    const fingerprint = new Uint8Array(32);
    try {
      for (let i = 0; i < 32; i++) {
        key[i] = (nibble(data[i * 2]!) << 4) | nibble(data[i * 2 + 1]!);
        fingerprint[i] = (nibble(data[65 + i * 2]!) << 4) | nibble(data[66 + i * 2]!);
      }
      const psk = SecretBytes.fromBytes(key);
      const pskId = bytesToHex(sha256(key).subarray(0, 8));
      return { psk, fingerprint, pskId };
    } finally {
      key.fill(0);
    }
  });
}
