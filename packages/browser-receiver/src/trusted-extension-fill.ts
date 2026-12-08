import {
  DeliveryInbox,
  type ExtensionFillBinding,
  parseExtensionFillBinding,
  type SecretBytes,
} from "@salir/gbb-common/browser";

import type { ExtensionFillResult } from "./extension-fill.ts";
import {
  type ExtensionFieldRole,
  requestedExtensionRoles,
  runSealedFill,
} from "./extension-input.ts";

export interface TrustedFieldPort {
  /** Checks the actual Chrome document and the immutable, one-time local field selection. */
  current(binding: ExtensionFillBinding): Promise<boolean>;
  /** Values stay inside the receiver; failures after dispatch are uncertain input. */
  fill(
    binding: ExtensionFillBinding,
    values: SecretBytes,
    authorize: () => boolean,
    expiresAt: number,
  ): Promise<readonly ExtensionFieldRole[]>;
}

const refused: ExtensionFillResult = { state: "refused", fields_filled: [] };
const uncertain: ExtensionFillResult = { state: "input_unknown", fields_filled: [] };

/**
 * Explicit ordinary-browser profile: trusts the agent's browser runtime and website.
 * It excludes values from our tool replies, without claiming DOM observation isolation.
 * The hosted artifact's channel creates one per current source generation.
 */
export class TrustedExtensionFillReceiver {
  readonly #inbox: DeliveryInbox;
  readonly #enrollment: Pick<
    ExtensionFillBinding,
    "connection" | "source_generation" | "receiver_epoch"
  >;
  #revoked = false;
  #lastTime = -1;

  constructor(
    recipient: { privateKey: CryptoKey; publicKey: string },
    sourceSigningKey: string,
    enrollment: Pick<ExtensionFillBinding, "connection" | "source_generation" | "receiver_epoch">,
    private readonly port: TrustedFieldPort,
    private readonly now = Date.now,
  ) {
    this.#inbox = new DeliveryInbox(recipient, sourceSigningKey, now);
    this.#enrollment = { ...enrollment };
  }

  /** True once revoked, including by a backwards clock step; a new source key is required. */
  get revoked(): boolean {
    return this.#revoked;
  }

  revoke(): void {
    this.#revoked = true;
    this.#inbox.revoke();
  }

  #current(binding: ExtensionFillBinding): boolean {
    const now = this.now();
    if (!Number.isSafeInteger(now) || now < this.#lastTime) this.revoke();
    this.#lastTime = now;
    return (
      !this.#revoked &&
      now >= binding.issued_at_ms &&
      now < binding.expires_at_ms &&
      binding.connection === this.#enrollment.connection &&
      binding.source_generation === this.#enrollment.source_generation &&
      binding.receiver_epoch === this.#enrollment.receiver_epoch
    );
  }

  async fill(delivery: unknown, expected: ExtensionFillBinding): Promise<ExtensionFillResult> {
    try {
      const binding = parseExtensionFillBinding(expected);
      if (!this.#current(binding) || !(await this.port.current(binding)) || !this.#current(binding))
        return refused;
      return await runSealedFill({
        inbox: this.#inbox,
        delivery,
        binding,
        now: this.now,
        isCurrent: (current) => this.#current(current),
        recheck: () => this.port.current(binding),
        refused,
        uncertain,
        dispatch: async (values, authorize, validUntil) => {
          const fields = await this.port.fill(
            binding,
            values,
            authorize,
            Math.min(binding.expires_at_ms, validUntil),
          );
          const requested = requestedExtensionRoles(binding.fields);
          if (
            fields.length !== requested.length ||
            [...fields].sort().join() !== [...requested].sort().join()
          )
            throw new Error("FILL_REFUSED");
          return { state: "filled", fields_filled: requested };
        },
      });
    } catch {
      return refused;
    }
  }
}
