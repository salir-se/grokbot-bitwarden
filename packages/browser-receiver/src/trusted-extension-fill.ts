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
  ): Promise<readonly ExtensionFieldRole[] | "refused">;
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

  async fill(
    delivery: unknown,
    expected: ExtensionFillBinding,
    session?: {
      expiresAt: number;
      current: () => boolean;
      guard?: (
        effect: (expiresAt: number, active: () => boolean) => Promise<ExtensionFillResult>,
      ) => Promise<ExtensionFillResult>;
    },
  ): Promise<ExtensionFillResult> {
    try {
      const binding = parseExtensionFillBinding(expected);
      const current = () =>
        this.#current(binding) &&
        (!session || (this.now() < session.expiresAt && session.current()));
      if (!current() || !(await this.port.current(binding)) || !current()) return refused;
      return await runSealedFill({
        inbox: this.#inbox,
        delivery,
        binding,
        now: this.now,
        isCurrent: current,
        recheck: () => this.port.current(binding),
        refused,
        uncertain,
        dispatch: async (values, authorize, validUntil) => {
          let sent = false;
          const input = async (
            deadline: number,
            active: () => boolean,
          ): Promise<ExtensionFillResult> => {
            const end = Math.min(
              binding.expires_at_ms,
              validUntil,
              session?.expiresAt ?? Infinity,
              deadline,
            );
            const allowed = () => active() && authorize() && this.now() < end;
            if (!allowed()) return refused;
            sent = true;
            // Do not let a lost Chrome response hold the cleanup queue indefinitely.
            let timer: ReturnType<typeof setTimeout> | undefined;
            try {
              const fields = await Promise.race([
                this.port.fill(binding, values, allowed, end),
                new Promise<never>((_, reject) => {
                  timer = setTimeout(
                    () => reject(new Error("INPUT_UNKNOWN")),
                    Math.max(1, end - this.now()),
                  );
                }),
              ]);
              if (fields === "refused") return refused;
              if (!allowed()) return uncertain;
              const requested = requestedExtensionRoles(binding.fields);
              if (
                fields.length !== requested.length ||
                [...fields].sort().join() !== [...requested].sort().join()
              )
                throw new Error("FILL_REFUSED");
              return { state: "filled", fields_filled: requested };
            } finally {
              clearTimeout(timer);
            }
          };
          try {
            return await (session?.guard ? session.guard(input) : input(Infinity, () => true));
          } catch {
            return sent ? uncertain : refused;
          }
        },
      });
    } catch {
      return refused;
    }
  }
}
