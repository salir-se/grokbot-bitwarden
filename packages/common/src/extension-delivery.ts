import {
  hashBytes,
  metadataBytes,
  openRecipient,
  type SealedRecipient,
  sealRecipient,
  signMetadata,
  verifyMetadata,
} from "./bootstrap.ts";
import { type FillTarget, parseFillTarget } from "./fill.ts";
import { isCanonicalUuid, isConnectionHandle, isRequestHandle } from "./ids.ts";
import { manualFillScope } from "./owner-consent.ts";
import { SecretBytes } from "./secret.ts";
import { requireExactFields } from "./validators.ts";

export { CLICKUP_ORIGIN, manualFillScope, ownerGetAction } from "./owner-consent.ts";

export const MAX_EXTENSION_DELIVERY_MS = 5_000;
export const MAX_EXTENSION_ITEM_BYTES = 8_192;

export interface ExtensionReceiverOffer {
  readonly version: 1;
  readonly receiver_epoch: string;
  readonly recipient_public_key: string;
}

export function parseExtensionReceiverOffer(raw: unknown): ExtensionReceiverOffer {
  try {
    const value = record(raw, ["version", "receiver_epoch", "recipient_public_key"]);
    if (
      value.version !== 1 ||
      !isCanonicalUuid(value.receiver_epoch) ||
      typeof value.recipient_public_key !== "string" ||
      value.recipient_public_key.length !== 88
    )
      refused();
    const bytes = Uint8Array.from(atob(value.recipient_public_key), (character) =>
      character.charCodeAt(0),
    );
    if (
      bytes.length !== 65 ||
      bytes[0] !== 4 ||
      btoa(String.fromCharCode(...bytes)) !== value.recipient_public_key
    )
      refused();
    return { ...value } as unknown as ExtensionReceiverOffer;
  } catch {
    return refused();
  }
}

/** Includes the epoch, so a restarted receiver cannot reuse an old pairing decision. */
export function extensionReceiverFingerprint(raw: unknown): string {
  return hashBytes(metadataBytes(parseExtensionReceiverOffer(raw)));
}

/** Field mask: username=1, password=2, TOTP=4. Values never appear in an intent. */
export interface ExtensionFillBinding {
  readonly version: 1;
  readonly purpose: "extension_fill";
  readonly connection: string;
  readonly source_generation: string;
  readonly receiver_epoch: string;
  readonly operation_id: string;
  readonly request_id: string;
  readonly target: FillTarget;
  readonly fields: number;
  readonly owner_get?: true;
  readonly owner_clickup?: true;
  readonly issued_at_ms: number;
  readonly expires_at_ms: number;
}

export interface SignedExtensionDelivery {
  readonly body: {
    readonly binding: ExtensionFillBinding;
    readonly recipient_public_key: string;
    readonly sealed: SealedRecipient;
  };
  readonly signature: string;
}

/** Shape validation only; the enrolled receiver separately verifies the pinned source signature. */
export function parseSignedExtensionDelivery(raw: unknown): SignedExtensionDelivery {
  try {
    const value = record(raw, ["body", "signature"]);
    const body = record(value.body, ["binding", "recipient_public_key", "sealed"]);
    const binding = parseExtensionFillBinding(body.binding);
    parseExtensionReceiverOffer({
      version: 1,
      receiver_epoch: binding.receiver_epoch,
      recipient_public_key: body.recipient_public_key,
    });
    const sealed = record(body.sealed, ["enc", "ciphertext"]);
    if (
      typeof sealed.enc !== "string" ||
      sealed.enc.length > 128 ||
      typeof sealed.ciphertext !== "string" ||
      sealed.ciphertext.length > 22_000 ||
      typeof value.signature !== "string" ||
      value.signature.length !== 88 ||
      atob(value.signature).length !== 64
    )
      refused();
    return {
      body: {
        binding,
        recipient_public_key: body.recipient_public_key as string,
        sealed: sealed as unknown as SealedRecipient,
      },
      signature: value.signature,
    };
  } catch {
    return refused();
  }
}

function refused(): never {
  throw new Error("DELIVERY_REFUSED");
}

function record(raw: unknown, fields: readonly string[]): Record<string, unknown> {
  return requireExactFields(raw, fields, refused);
}

/** Parse a frozen operation description, independently of any model-supplied field hints. */
export function parseExtensionFillBinding(raw: unknown): ExtensionFillBinding {
  try {
    const scopes = ["owner_get", "owner_clickup"].filter(
      (key) => raw && typeof raw === "object" && Object.hasOwn(raw, key),
    );
    const value = record(raw, [
      "version",
      "purpose",
      "connection",
      "source_generation",
      "receiver_epoch",
      "operation_id",
      "request_id",
      "target",
      "fields",
      ...scopes,
      "issued_at_ms",
      "expires_at_ms",
    ]);
    if (
      value.version !== 1 ||
      value.purpose !== "extension_fill" ||
      !isConnectionHandle(value.connection) ||
      !isRequestHandle(value.request_id) ||
      !isCanonicalUuid(value.source_generation) ||
      !isCanonicalUuid(value.receiver_epoch) ||
      !isCanonicalUuid(value.operation_id) ||
      !Number.isSafeInteger(value.fields) ||
      Number(value.fields) < 1 ||
      Number(value.fields) > 7 ||
      !Number.isSafeInteger(value.issued_at_ms) ||
      Number(value.issued_at_ms) < 0 ||
      !Number.isSafeInteger(value.expires_at_ms) ||
      Number(value.expires_at_ms) <= Number(value.issued_at_ms) ||
      Number(value.expires_at_ms) - Number(value.issued_at_ms) > MAX_EXTENSION_DELIVERY_MS
    )
      refused();
    const target = parseFillTarget(value.target);
    // Legacy, mixed and non-serializable approvals cannot authorize manual-only input.
    const scope = manualFillScope(target.origin, Number(value.fields));
    if (
      scope
        ? scopes.length !== 1 ||
          scopes[0] !== scope ||
          !Object.prototype.propertyIsEnumerable.call(value, scope) ||
          value[scope] !== true ||
          target.frame_id !== 0
        : scopes.length !== 0
    )
      refused();
    return { ...value, target } as unknown as ExtensionFillBinding;
  } catch {
    return refused();
  }
}

export async function sealExtensionDelivery(
  sourceSigningSeed: SecretBytes,
  recipientPublicKey: string,
  rawBinding: ExtensionFillBinding,
  item: SecretBytes,
): Promise<SignedExtensionDelivery> {
  try {
    const binding = parseExtensionFillBinding(rawBinding);
    if (!item.byteLength || item.byteLength > MAX_EXTENSION_ITEM_BYTES) refused();
    const sealed = await sealRecipient(recipientPublicKey, item, metadataBytes(binding));
    const body = { binding, recipient_public_key: recipientPublicKey, sealed };
    return { body, signature: signMetadata(sourceSigningSeed, body) };
  } catch {
    return refused();
  }
}

/**
 * One transient enrolled receiver epoch. The source key is pinned by the pairing
 * ceremony, never accepted from a delivery or model argument. Target admission and
 * observation exclusion remain the independently trusted Browser Broker's job.
 */
export class DeliveryInbox {
  #recipient: { privateKey: CryptoKey; publicKey: string } | null;
  readonly #consumed = new Map<string, number>();
  #lastTime = -1;

  constructor(
    recipient: { privateKey: CryptoKey; publicKey: string },
    private readonly sourceSigningKey: string,
    private readonly now = Date.now,
  ) {
    this.#recipient = { ...recipient };
  }

  revoke(): void {
    this.#recipient = null;
    this.#consumed.clear();
  }

  #time(): number {
    const now = this.now();
    if (!Number.isSafeInteger(now) || now < this.#lastTime) {
      this.revoke();
      return refused();
    }
    this.#lastTime = now;
    return now;
  }

  async open(raw: unknown, expected: ExtensionFillBinding): Promise<SecretBytes> {
    let plaintext: SecretBytes | undefined;
    try {
      const envelope = record(raw, ["body", "signature"]);
      const body = record(envelope.body, ["binding", "recipient_public_key", "sealed"]);
      const binding = parseExtensionFillBinding(body.binding);
      const target = parseExtensionFillBinding(expected);
      const rawSealed = record(body.sealed, ["enc", "ciphertext"]);
      const sealed = { enc: rawSealed.enc, ciphertext: rawSealed.ciphertext };
      const recipientPublicKey = body.recipient_public_key;
      const signature = envelope.signature;
      const signedBody = { binding, recipient_public_key: recipientPublicKey, sealed };
      const recipient = this.#recipient;
      const now = this.#time();
      if (
        !recipient ||
        recipientPublicKey !== recipient.publicKey ||
        new TextDecoder().decode(metadataBytes(binding)) !==
          new TextDecoder().decode(metadataBytes(target)) ||
        now < binding.issued_at_ms ||
        now >= binding.expires_at_ms ||
        typeof signature !== "string" ||
        !verifyMetadata(this.sourceSigningKey, signedBody, signature)
      )
        refused();
      if (
        typeof sealed.enc !== "string" ||
        sealed.enc.length > 128 ||
        typeof sealed.ciphertext !== "string" ||
        sealed.ciphertext.length > 22_000
      )
        refused();
      for (const [id, expiry] of this.#consumed) {
        if (expiry <= now) this.#consumed.delete(id);
      }
      if (this.#consumed.has(binding.operation_id) || this.#consumed.size >= 128) refused();
      // Reserve before asynchronous decryption so concurrent copies cannot both consume it.
      this.#consumed.set(binding.operation_id, binding.expires_at_ms);
      plaintext = await openRecipient(
        recipient,
        sealed as unknown as SealedRecipient,
        metadataBytes(binding),
      );
      if (
        this.#recipient !== recipient ||
        this.#time() >= binding.expires_at_ms ||
        !plaintext.byteLength ||
        plaintext.byteLength > MAX_EXTENSION_ITEM_BYTES
      )
        refused();
      return plaintext;
    } catch {
      plaintext?.zeroize();
      return refused();
    }
  }
}
