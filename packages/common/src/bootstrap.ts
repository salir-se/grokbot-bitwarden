import { Aes256Gcm, CipherSuite, DhkemP256HkdfSha256, HkdfSha256 } from "@hpke/core";
import { ed25519 } from "@noble/curves/ed25519.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";

import { isCanonicalUuid } from "./ids.ts";
import { SecretBytes } from "./secret.ts";
export { isCanonicalUuid } from "./ids.ts";

export const BOOTSTRAP_SUITE = "DHKEM_P256_HKDF_SHA256_AES256GCM";
const suite = new CipherSuite({
  kem: new DhkemP256HkdfSha256(),
  kdf: new HkdfSha256(),
  aead: new Aes256Gcm(),
});
const info = new TextEncoder().encode("gbb-local-sealed-v1");
const encode = (bytes: Uint8Array) =>
  btoa(Array.from(bytes, (b) => String.fromCharCode(b)).join(""));
function decode(value: unknown, maximum: number): Uint8Array<ArrayBuffer> {
  if (
    typeof value !== "string" ||
    value.length > maximum * 2 ||
    !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(value)
  )
    throw new Error("BOOTSTRAP_INVALID");
  const bytes = Uint8Array.from(atob(value), (c) => c.charCodeAt(0));
  if (!bytes.length || bytes.length > maximum || encode(bytes) !== value)
    throw new Error("BOOTSTRAP_INVALID");
  return bytes;
}
export interface SealedRecipient {
  enc: string;
  ciphertext: string;
}

/** Private key remains nonexportable inside the receiver. Public key is safe to independently enroll. */
export async function createRecipientKey(): Promise<{ privateKey: CryptoKey; publicKey: string }> {
  const pair = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, false, [
    "deriveBits",
  ]);
  return {
    privateKey: pair.privateKey,
    publicKey: encode(new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey))),
  };
}
export async function sealRecipient(
  publicKey: string,
  plaintext: SecretBytes,
  binding: Uint8Array,
): Promise<SealedRecipient> {
  try {
    const recipientPublicKey = await suite.kem.deserializePublicKey(decode(publicKey, 65));
    const sender = await suite.createSenderContext({ recipientPublicKey, info });
    const bytes = plaintext.expose((value) => value.slice());
    try {
      const ciphertext = await sender.seal(bytes, binding);
      return {
        enc: encode(new Uint8Array(sender.enc)),
        ciphertext: encode(new Uint8Array(ciphertext)),
      };
    } finally {
      bytes.fill(0);
    }
  } catch {
    throw new Error("BOOTSTRAP_INVALID");
  }
}
export async function openRecipient(
  key: { privateKey: CryptoKey; publicKey: string },
  sealed: SealedRecipient,
  binding: Uint8Array,
): Promise<SecretBytes> {
  try {
    if (
      !sealed ||
      Object.keys(sealed).length !== 2 ||
      !Object.hasOwn(sealed, "enc") ||
      !Object.hasOwn(sealed, "ciphertext")
    )
      throw new Error("BOOTSTRAP_INVALID");
    const publicKey = await suite.kem.deserializePublicKey(decode(key.publicKey, 65));
    const recipient = await suite.createRecipientContext({
      recipientKey: { privateKey: key.privateKey, publicKey },
      enc: decode(sealed.enc, 65),
      info,
    });
    const plaintext = new Uint8Array(
      await recipient.open(decode(sealed.ciphertext, 16384), binding),
    );
    try {
      return SecretBytes.fromBytes(plaintext);
    } finally {
      plaintext.fill(0);
    }
  } catch {
    throw new Error("BOOTSTRAP_INVALID");
  }
}

/** Deterministic bounded metadata transcript; callers still enforce each operation's exact schema. */
export function metadataBytes(value: unknown): Uint8Array<ArrayBuffer> {
  function canonical(value: unknown, depth: number): string {
    if (depth > 4) throw new Error("BOOTSTRAP_INVALID");
    if (value === null || typeof value === "string" || typeof value === "boolean")
      return JSON.stringify(value);
    if (typeof value === "number" && Number.isSafeInteger(value)) return String(value);
    if (!value || typeof value !== "object" || Array.isArray(value))
      throw new Error("BOOTSTRAP_INVALID");
    return (
      "{" +
      Object.keys(value)
        .sort()
        .map(
          (key) =>
            JSON.stringify(key) +
            ":" +
            canonical((value as Record<string, unknown>)[key], depth + 1),
        )
        .join(",") +
      "}"
    );
  }
  const bytes = new TextEncoder().encode(canonical(value, 0));
  if (bytes.length > 16384) throw new Error("BOOTSTRAP_INVALID");
  return bytes;
}

export function publicSigningKey(seed: SecretBytes): string {
  return seed.expose((bytes) => encode(ed25519.getPublicKey(bytes)));
}
export function signMetadata(seed: SecretBytes, body: unknown): string {
  return seed.expose((bytes) => encode(ed25519.sign(metadataBytes(body), bytes)));
}
export function verifyMetadata(publicKey: string, body: unknown, signature: unknown): boolean {
  try {
    return ed25519.verify(decode(signature, 64), metadataBytes(body), decode(publicKey, 32));
  } catch {
    return false;
  }
}
export interface LeaseBinding {
  user_id: string;
  connection_id: string;
  receiver_epoch: string;
  enrollment_ref: string;
  generation: number;
  recipient_key_hash: string;
}
/** Local profile live-use permit. Invalid renewals never extend a valid permit; expiry is irreversible. */
export class LiveLeaseGuard {
  #serial = 0;
  #deadline = 0;
  #lastMonotonic = -Infinity;
  #lastIssued = -Infinity;
  #lastWall = -Infinity;
  #anchorWall = 0;
  #anchorMono = 0;
  #absoluteExpiry = 0;
  #fenced = false;
  private readonly binding: LeaseBinding;
  constructor(
    private readonly authority: string,
    binding: LeaseBinding,
    private readonly wall = Date.now,
    private readonly monotonic = () => performance.now(),
  ) {
    this.binding = { ...binding };
  }
  active(): boolean {
    const now = this.monotonic();
    const wall = this.wall();
    if (
      !Number.isFinite(now) ||
      !Number.isSafeInteger(wall) ||
      wall < this.#lastWall ||
      now < this.#lastMonotonic ||
      (this.#serial > 0 &&
        (now >= this.#deadline ||
          Math.max(wall, this.#anchorWall + now - this.#anchorMono) >= this.#absoluteExpiry))
    )
      this.#fenced = true;
    this.#lastMonotonic = now;
    this.#lastWall = wall;
    return !this.#fenced && this.#serial > 0;
  }
  get remainingMs(): number {
    return this.active() ? Math.max(0, this.#deadline - this.monotonic()) : 0;
  }
  accept(raw: unknown): boolean {
    try {
      if (
        this.#fenced ||
        (this.#serial > 0 && !this.active()) ||
        !raw ||
        typeof raw !== "object" ||
        Array.isArray(raw)
      )
        return false;
      const wrapper = raw as { body: Record<string, unknown>; signature: string };
      if (
        Object.keys(wrapper).length !== 2 ||
        !Object.hasOwn(wrapper, "body") ||
        !Object.hasOwn(wrapper, "signature")
      )
        return false;
      const body = wrapper.body;
      if (
        !body ||
        typeof body !== "object" ||
        Array.isArray(body) ||
        !verifyMetadata(this.authority, body, wrapper.signature)
      )
        return false;
      const fields = [
        ...Object.keys(this.binding),
        "version",
        "purpose",
        "lease_seq",
        "issued_at",
        "expires_at",
      ];
      if (
        Object.keys(body).length !== fields.length ||
        Object.keys(body).some((key) => !fields.includes(key)) ||
        Object.entries(this.binding).some(([key, value]) => body[key] !== value)
      )
        return false;
      const seq = body.lease_seq as number;
      const issued = body.issued_at as number;
      const expires = body.expires_at as number;
      const wall = this.wall();
      const mono = this.monotonic();
      if (
        body.version !== 1 ||
        body.purpose !== "live_use" ||
        ![seq, issued, expires, wall].every(Number.isSafeInteger) ||
        !Number.isFinite(mono) ||
        mono < 0 ||
        mono < this.#lastMonotonic ||
        seq <= this.#serial ||
        issued < this.#lastIssued ||
        issued > wall + 1000 ||
        expires <= wall ||
        expires <= issued ||
        expires - issued > 5000
      )
        return false;
      const effectiveWall =
        this.#serial > 0 ? Math.max(wall, this.#anchorWall + mono - this.#anchorMono) : wall;
      if (expires <= effectiveWall) return false;
      if (this.#serial === 0) {
        this.#anchorWall = wall;
        this.#anchorMono = mono;
      }
      this.#absoluteExpiry = expires;
      this.#deadline = mono + Math.min(5000, expires - effectiveWall);
      this.#serial = seq;
      this.#lastIssued = issued;
      this.#lastWall = wall;
      this.#lastMonotonic = mono;
      return true;
    } catch {
      return false;
    }
  }
}

export interface AuthorityPublicConfiguration {
  authority_id: string;
  signing_public_key: string;
  sealing_public_key: string;
}
export interface ReceiverEnrollmentOffer {
  version: 1;
  profile: "local-sealed-v1";
  user_id: string;
  connection_id: string;
  receiver_epoch: string;
  recipient_public_key: string;
  recipient_key_hash: string;
  nonce: string;
  build_id: string;
}
export interface BootstrapCapsuleBody extends Omit<
  ReceiverEnrollmentOffer,
  "recipient_public_key"
> {
  purpose: "pair" | "recover";
  enrollment_ref: string;
  generation: number;
  key_version: number;
  state_seq: number;
  issued_at: number;
  expires_at: number;
  peer_fingerprint: string;
  relay_url: string;
  sealed: SealedRecipient;
}
export interface SignedBootstrapCapsule {
  body: BootstrapCapsuleBody;
  signature: string;
}
export interface LiveLeaseBody extends LeaseBinding {
  version: 1;
  purpose: "live_use";
  lease_seq: number;
  issued_at: number;
  expires_at: number;
}
export interface SignedLiveLease {
  body: LiveLeaseBody;
  signature: string;
}
export interface CheckpointSubmission {
  enrollment_ref: string;
  receiver_epoch: string;
  generation: number;
  state_seq: number;
  nonce: string;
  sealed: SealedRecipient;
  signature: string;
}
export interface CheckpointAckBody {
  purpose: "checkpoint_ack";
  enrollment_ref: string;
  receiver_epoch: string;
  generation: number;
  state_seq: number;
  nonce: string;
  state_digest: string;
  issued_at: number;
  expires_at: number;
}
export interface SignedCheckpointAck {
  body: CheckpointAckBody;
  signature: string;
}

export const hashBytes = (bytes: Uint8Array): string => bytesToHex(sha256(bytes));

export type RequestScope = Record<
  "user_id" | "connection_id" | "conversation_id" | "agent_id" | "browser_id" | "receiver_epoch",
  string
>;

/** Receiver epoch and full context bind the wire correlation independently of caller intent IDs. */
export function deriveReceiverRequestId(scope: RequestScope, hostIntentId: string): string {
  if (
    !isCanonicalUuid(hostIntentId) ||
    !isCanonicalUuid(scope.receiver_epoch) ||
    Object.values(scope).some(
      (value) => typeof value !== "string" || !value.length || value.length > 128,
    )
  )
    throw new Error("BOOTSTRAP_INVALID");
  const bytes = sha256(
    metadataBytes({
      purpose: "gbb-agent-access-request-v1",
      user_id: scope.user_id,
      connection_id: scope.connection_id,
      conversation_id: scope.conversation_id,
      agent_id: scope.agent_id,
      browser_id: scope.browser_id,
      receiver_epoch: scope.receiver_epoch,
      host_intent_id: hostIntentId,
    }),
  ).slice(0, 16);
  bytes[6] = (bytes[6]! & 15) | 128;
  bytes[8] = (bytes[8]! & 63) | 128;
  const hex = bytesToHex(bytes);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
