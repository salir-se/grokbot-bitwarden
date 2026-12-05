import {
  createRecipientKey,
  extensionReceiverFingerprint,
  type ExtensionReceiverOffer,
  isCanonicalUuid,
  parseExtensionFillBinding,
} from "@salir/gbb-common/browser";

import {
  ExtensionFillReceiver,
  type ExtensionFillResult,
  type ProtectedFillBroker,
} from "./extension-fill.ts";

/** This binding enters only through trusted host integration, never runtime messaging. */
export interface TrustedHostedSource {
  readonly source_signing_key: string;
  readonly connection: string;
  readonly source_generation: string;
}

const unavailable: ExtensionFillResult = { state: "unavailable", fields_filled: [] };
const refused: ExtensionFillResult = { state: "refused", fields_filled: [] };

/** Owns one transient recipient; no private key or command facade is exported to the browser. */
export class HostedPairing {
  #recipient: Awaited<ReturnType<typeof createRecipientKey>> | null;
  readonly #epoch = crypto.randomUUID();
  #source: TrustedHostedSource | null = null;
  #receiver: ExtensionFillReceiver | null = null;

  private constructor(recipient: Awaited<ReturnType<typeof createRecipientKey>>) {
    this.#recipient = recipient;
  }

  static async create(): Promise<HostedPairing> {
    return new HostedPairing(await createRecipientKey());
  }

  get offer(): ExtensionReceiverOffer {
    if (!this.#recipient) throw new Error("PAIRING_UNAVAILABLE");
    return {
      version: 1,
      receiver_epoch: this.#epoch,
      recipient_public_key: this.#recipient.publicKey,
    };
  }

  get fingerprint(): string {
    return extensionReceiverFingerprint(this.offer);
  }

  bindFromTrustedHost(source: TrustedHostedSource, broker: ProtectedFillBroker): void {
    if (
      !this.#recipient ||
      this.#receiver ||
      !source ||
      Object.keys(source).length !== 3 ||
      ["source_signing_key", "connection", "source_generation"].some(
        (field) => !Object.hasOwn(source, field),
      ) ||
      typeof source.source_signing_key !== "string" ||
      !/^[A-Za-z0-9+/]{43}=$/.test(source.source_signing_key) ||
      btoa(atob(source.source_signing_key)) !== source.source_signing_key ||
      typeof source.connection !== "string" ||
      !/^c\.[0-9a-z]{22}$/.test(source.connection) ||
      !isCanonicalUuid(source.source_generation) ||
      !broker ||
      typeof broker.enter !== "function"
    )
      throw new Error("PAIRING_UNAVAILABLE");
    this.#source = { ...source };
    this.#receiver = new ExtensionFillReceiver(this.#recipient, source.source_signing_key, broker);
  }

  async fill(delivery: unknown, expected: unknown): Promise<ExtensionFillResult> {
    const receiver = this.#receiver;
    const source = this.#source;
    if (!receiver || !source || !this.#recipient) return unavailable;
    try {
      const binding = parseExtensionFillBinding(expected);
      if (
        binding.receiver_epoch !== this.#epoch ||
        binding.connection !== source.connection ||
        binding.source_generation !== source.source_generation
      )
        return refused;
      return await receiver.fill(delivery, binding);
    } catch {
      return refused;
    }
  }

  revoke(): void {
    this.#receiver?.revoke();
    this.#receiver = null;
    this.#source = null;
    this.#recipient = null;
  }
}
