import {
  DeliveryInbox,
  type ExtensionFillBinding,
  type FillTarget,
  generateTotpCode,
  metadataBytes,
  parseExtensionFillBinding,
  parseFillTarget,
  parseTotpInput,
  SecretBytes,
} from "@salir/gbb-common/browser";

export type ExtensionFieldRole = "username" | "password" | "totp";
export interface ExtensionFillResult {
  readonly state: "filled" | "unavailable" | "refused" | "input_unknown";
  readonly fields_filled: readonly ExtensionFieldRole[];
}

export interface ProtectedFillWindow {
  /** Browser-observed identity; never a model-selected tab or document. */
  readonly target: FillTarget;
  recheck(): Promise<boolean>;
  /** The trusted host keeps observations excluded and rechecks authorization before each effect. */
  fill(
    values: SecretBytes,
    authorize: () => boolean,
  ): Promise<{
    readonly effect: "none" | "input";
    readonly fields: number;
    readonly cleanup: "document_destroyed" | "quarantined";
  }>;
  quarantine(): Promise<void>;
}

/**
 * Supplied by trusted host integration, never by an extension message, MCP argument,
 * page script or a claimed capability flag. Ordinary self-installed Chrome has no
 * such broker and refuses input rather than promising to hide DOM values.
 */
export interface ProtectedFillBroker {
  enter(binding: ExtensionFillBinding): Promise<ProtectedFillWindow | null>;
}

const ROLES = ["username", "password", "totp"] as const;
const rejected: ExtensionFillResult = { state: "refused", fields_filled: [] };

async function inputValues(
  item: SecretBytes,
  fields: number,
  now: number,
): Promise<{ values: SecretBytes; validUntil: number }> {
  const raw: unknown = item.expose((bytes) =>
    JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)),
  );
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error("FILL_REFUSED");
  const record = raw as Record<string, unknown>;
  const requested = ROLES.filter((_, index) => (fields & (1 << index)) !== 0);
  if (
    Object.keys(record).length !== requested.length ||
    requested.some((role) => !Object.hasOwn(record, role))
  )
    throw new Error("FILL_REFUSED");
  const values: Partial<Record<ExtensionFieldRole, string>> = {};
  let validUntil = Number.POSITIVE_INFINITY;
  for (const role of requested) {
    const value = record[role];
    if (typeof value !== "string" || !value.length || value.length > 4_096)
      throw new Error("FILL_REFUSED");
    if (role !== "totp") {
      values[role] = value;
    } else {
      // Owner-signed releases carry seeds; bare codes have no verifiable counter lifetime.
      const parsed = parseTotpInput(value);
      try {
        values.totp = await generateTotpCode(parsed.secret, { ...parsed, timestampMs: now });
        validUntil = (Math.floor(now / (parsed.periodSec * 1_000)) + 1) * parsed.periodSec * 1_000;
      } finally {
        parsed.secret.zeroize();
      }
    }
  }
  return { values: SecretBytes.fromUtf8(JSON.stringify(values)), validUntil };
}

/** One pinned source/recipient epoch, with no credential persistence or reusable fill grant. */
export class ExtensionFillReceiver {
  readonly #inbox: DeliveryInbox;
  #revoked = false;

  constructor(
    recipient: { privateKey: CryptoKey; publicKey: string },
    sourceSigningKey: string,
    private readonly broker: ProtectedFillBroker | null,
    private readonly now = Date.now,
  ) {
    this.#inbox = new DeliveryInbox(recipient, sourceSigningKey, now);
  }

  revoke(): void {
    this.#revoked = true;
    this.#inbox.revoke();
  }

  #current(binding: ExtensionFillBinding): boolean {
    const now = this.now();
    return (
      !this.#revoked &&
      Number.isSafeInteger(now) &&
      now >= binding.issued_at_ms &&
      now < binding.expires_at_ms
    );
  }

  async fill(delivery: unknown, expected: ExtensionFillBinding): Promise<ExtensionFillResult> {
    if (!this.broker) return { state: "unavailable", fields_filled: [] };
    let fence: ProtectedFillWindow | null = null;
    let item: SecretBytes | undefined;
    let values: SecretBytes | undefined;
    let possibleInput = false;
    try {
      const binding = parseExtensionFillBinding(expected);
      if (!this.#current(binding)) return rejected;
      fence = await this.broker.enter(binding);
      if (!fence) return { state: "unavailable", fields_filled: [] };
      if (
        !this.#current(binding) ||
        new TextDecoder().decode(metadataBytes(parseFillTarget(fence.target))) !==
          new TextDecoder().decode(metadataBytes(binding.target)) ||
        !(await fence.recheck()) ||
        !this.#current(binding)
      )
        return rejected;
      item = await this.#inbox.open(delivery, binding);
      if (!this.#current(binding)) return rejected;
      const prepared = await inputValues(item, binding.fields, this.now());
      values = prepared.values;
      item.zeroize();
      const authorized = () => this.#current(binding) && this.now() < prepared.validUntil;
      if (!authorized() || !(await fence.recheck()) || !authorized()) return rejected;
      // Lost acknowledgment after dispatch is uncertain input, never a retryable failure.
      possibleInput = true;
      const receipt = await fence.fill(values, authorized);
      if (receipt.effect === "none" && receipt.fields === 0) return rejected;
      if (
        receipt.effect !== "input" ||
        receipt.fields !== binding.fields ||
        !["document_destroyed", "quarantined"].includes(receipt.cleanup)
      )
        throw new Error("FILL_REFUSED");
      return {
        state: "filled",
        fields_filled: ROLES.filter((_, index) => (binding.fields & (1 << index)) !== 0),
      };
    } catch {
      return possibleInput ? { state: "input_unknown", fields_filled: [] } : rejected;
    } finally {
      item?.zeroize();
      values?.zeroize();
      // Input cleanup alone never reopens arbitrary DOM, accessibility or screenshot tools.
      try {
        await fence?.quarantine();
      } catch {
        this.revoke();
      }
    }
  }
}
