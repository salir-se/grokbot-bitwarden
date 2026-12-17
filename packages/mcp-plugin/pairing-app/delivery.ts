import {
  appleUsernameTarget,
  type ExtensionFillBinding,
  extensionReceiverFingerprint,
  type ExtensionReceiverOffer,
  isCanonicalUuid,
  manualFillScope,
  metadataBytes,
  normalizeHttpsOrigin,
  parseExtensionFillBinding,
  parseExtensionReceiverOffer,
  publicSigningKey,
  type SealedRecipient,
  SecretBytes,
  type SignedExtensionDelivery,
  signMetadata,
} from "@salir/gbb-common/browser";

import type { UnlockController } from "./unlock/controller.ts";

export type ReceiverEnrollment = ExtensionReceiverOffer;

interface ApprovedItem {
  readonly website: string;
  readonly itemId: string;
  readonly fields: number;
  readonly ownerScope?: ReturnType<typeof manualFillScope>;
  readonly expiresAt: number;
  readonly operationId?: string;
}

/**
 * Page-owned release authority. Only the owner's UI may enroll a receiver or approve
 * an item; these methods are never exposed on the page's global integration hook.
 * Approval records and the signing key live for this unlocked page generation only.
 */
export class OwnerDeliverySession {
  readonly generation = crypto.randomUUID();
  readonly #signingSeed = SecretBytes.fromBytes(crypto.getRandomValues(new Uint8Array(32)));
  readonly #approved = new Map<string, ApprovedItem>();
  readonly #consumed = new Set<string>();
  #receiver: ReceiverEnrollment | null = null;
  #revoked = false;
  #unsubscribe: (() => void) | undefined;

  constructor(
    private readonly connection: string,
    private readonly vault: UnlockController,
    private readonly now = Date.now,
  ) {
    if (!/^c\.[0-9a-z]{22}$/.test(connection) || vault.status.phase !== "unlocked") {
      this.#signingSeed.zeroize();
      throw new Error("RELEASE_REFUSED");
    }
    this.#unsubscribe = vault.subscribe((status) => {
      if (status.phase !== "unlocked") this.revoke();
    });
  }

  get publicSigningKey(): string {
    if (this.#revoked) throw new Error("RELEASE_REFUSED");
    return publicSigningKey(this.#signingSeed);
  }

  static receiverFingerprint(offer: ReceiverEnrollment): string {
    return extensionReceiverFingerprint(offer);
  }

  /** Called after the page validates the code-authorized receiver's exact public identity. */
  enroll(offer: ReceiverEnrollment, confirmedFingerprint: string): void {
    if (
      this.#revoked ||
      this.#receiver ||
      this.vault.status.phase !== "unlocked" ||
      !/^[0-9a-f]{64}$/.test(confirmedFingerprint) ||
      OwnerDeliverySession.receiverFingerprint(offer) !== confirmedFingerprint
    )
      throw new Error("RELEASE_REFUSED");
    this.#receiver = parseExtensionReceiverOffer(offer);
  }

  /** One local owner decision, optionally made by the owner's currently active allowance. */
  approve(requestId: string, item: ApprovedItem): void {
    for (const [id, approved] of this.#approved) {
      if (approved.expiresAt <= this.now()) this.#approved.delete(id);
    }
    const origin = normalizeHttpsOrigin(item.website);
    if (
      this.#revoked ||
      !this.#receiver ||
      this.vault.status.phase !== "unlocked" ||
      !origin.ok ||
      origin.origin !== item.website ||
      !/^r\.[A-Za-z0-9_-]{22}$/.test(requestId) ||
      this.#consumed.has(requestId) ||
      this.#approved.has(requestId) ||
      this.#approved.size >= 3 ||
      this.#consumed.size >= 512 ||
      manualFillScope(item.website, item.fields) !== item.ownerScope ||
      !Number.isInteger(item.fields) ||
      item.fields < 1 ||
      item.fields > 7 ||
      !Number.isSafeInteger(item.expiresAt) ||
      (item.operationId !== undefined && !isCanonicalUuid(item.operationId)) ||
      item.expiresAt <= this.now() ||
      item.expiresAt - this.now() > 180_000 ||
      !item.itemId
    )
      throw new Error("RELEASE_REFUSED");
    this.#approved.set(requestId, { ...item });
  }

  cancel(requestId: string): void {
    if (this.#approved.delete(requestId)) this.#consumed.add(requestId);
  }

  revoke(): void {
    this.#revoked = true;
    this.#receiver = null;
    this.#approved.clear();
    this.#consumed.clear();
    this.#signingSeed.zeroize();
    this.#unsubscribe?.();
    this.#unsubscribe = undefined;
  }

  async release(raw: ExtensionFillBinding): Promise<SignedExtensionDelivery> {
    try {
      const binding = parseExtensionFillBinding(raw);
      const item = this.#approved.get(binding.request_id);
      const receiver = this.#receiver;
      const current = () =>
        !this.#revoked &&
        this.vault.status.phase === "unlocked" &&
        this.#receiver === receiver &&
        binding.connection === this.connection &&
        binding.source_generation === this.generation &&
        this.now() >= binding.issued_at_ms &&
        this.now() < binding.expires_at_ms &&
        item !== undefined &&
        this.now() < item.expiresAt;
      if (
        !current() ||
        !item ||
        !receiver ||
        this.#consumed.has(binding.request_id) ||
        binding.receiver_epoch !== receiver.receiver_epoch ||
        (binding.target.origin !== item.website &&
          !appleUsernameTarget(item.website, binding.target, binding.fields)) ||
        binding.fields !== item.fields ||
        (item.ownerScope !== undefined && binding[item.ownerScope] !== true) ||
        (item.operationId !== undefined && binding.operation_id !== item.operationId)
      )
        throw new Error("RELEASE_REFUSED");
      this.#approved.delete(binding.request_id);
      // Consuming before asynchronous vault work prevents replay, including after a lost reply.
      this.#consumed.add(binding.request_id);
      const roles = (["username", "password", "totp"] as const).filter(
        (_, index) => (binding.fields & (1 << index)) !== 0,
      );
      const sealed: SealedRecipient = await this.vault.sealLoginForReceiver({
        website: item.website,
        ...(binding.target.origin !== item.website ? { frameOrigin: binding.target.origin } : {}),
        itemId: item.itemId,
        recipientPublicKey: receiver.recipient_public_key,
        binding: metadataBytes(binding),
        fields: roles,
      });
      if (!current()) throw new Error("RELEASE_REFUSED");
      const body = { binding, recipient_public_key: receiver.recipient_public_key, sealed };
      return { body, signature: signMetadata(this.#signingSeed, body) };
    } catch {
      throw new Error("RELEASE_REFUSED");
    }
  }
}
