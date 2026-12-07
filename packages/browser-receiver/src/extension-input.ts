import {
  type DeliveryInbox,
  type ExtensionFillBinding,
  generateTotpCode,
  parseTotpInput,
  SecretBytes,
} from "@salir/gbb-common/browser";

export type ExtensionFieldRole = "username" | "password" | "totp";
export const EXTENSION_ROLES = ["username", "password", "totp"] as const;

export function requestedExtensionRoles(fields: number): ExtensionFieldRole[] {
  return EXTENSION_ROLES.filter((_, index) => (fields & (1 << index)) !== 0);
}

export async function prepareExtensionInput(
  item: SecretBytes,
  fields: number,
  now: number,
): Promise<{ values: SecretBytes; validUntil: number }> {
  const raw: unknown = item.expose((bytes) =>
    JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)),
  );
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error("FILL_REFUSED");
  const record = raw as Record<string, unknown>;
  const requested = requestedExtensionRoles(fields);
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

/** Shared open -> prepare -> zeroize -> authorize -> dispatch pipeline for both extension profiles. */
export async function runSealedFill<TResult>(options: {
  inbox: DeliveryInbox;
  delivery: unknown;
  binding: ExtensionFillBinding;
  now: () => number;
  isCurrent: (binding: ExtensionFillBinding) => boolean;
  recheck: () => Promise<boolean>;
  dispatch: (values: SecretBytes, authorize: () => boolean, validUntil: number) => Promise<TResult>;
  refused: TResult;
  uncertain: TResult;
}): Promise<TResult> {
  let item: SecretBytes | undefined;
  let values: SecretBytes | undefined;
  let dispatched = false;
  try {
    item = await options.inbox.open(options.delivery, options.binding);
    if (!options.isCurrent(options.binding)) return options.refused;
    const prepared = await prepareExtensionInput(item, options.binding.fields, options.now());
    values = prepared.values;
    item.zeroize();
    const authorize = () =>
      options.isCurrent(options.binding) && options.now() < prepared.validUntil;
    if (!authorize() || !(await options.recheck()) || !authorize()) return options.refused;
    dispatched = true;
    return await options.dispatch(values, authorize, prepared.validUntil);
  } catch {
    return dispatched ? options.uncertain : options.refused;
  } finally {
    item?.zeroize();
    values?.zeroize();
  }
}
