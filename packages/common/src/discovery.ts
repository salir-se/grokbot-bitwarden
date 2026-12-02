import { isValidPrefixedId, type ItemRef } from "./ids.ts";
import { extractRegistrableDomain, normalizeHttpsOrigin } from "./origin.ts";
import { sanitizeDiscoveryItemName } from "./validators.ts";

export interface PublicDiscoveredItem {
  readonly item_ref: ItemRef;
  readonly name: string;
  readonly hosts: readonly string[];
}
export interface DiscoveryOutput {
  readonly ok: true;
  readonly items: readonly PublicDiscoveredItem[];
  readonly truncated: boolean;
}
function invalid(): never {
  throw new Error("PROTOCOL_ERROR");
}
function record(raw: unknown, fields: readonly string[]): Record<string, unknown> {
  if (
    !raw ||
    typeof raw !== "object" ||
    Array.isArray(raw) ||
    ![Object.prototype, null].includes(Object.getPrototypeOf(raw)) ||
    Reflect.ownKeys(raw).length !== fields.length
  )
    invalid();
  const descriptors = Object.getOwnPropertyDescriptors(raw);
  if (fields.some((field) => !descriptors[field] || !("value" in descriptors[field]!))) invalid();
  return raw as Record<string, unknown>;
}
function array(raw: unknown, maximum: number): unknown[] {
  if (
    !Array.isArray(raw) ||
    raw.length > maximum ||
    Object.keys(raw).length !== raw.length ||
    Object.getOwnPropertySymbols(raw).length ||
    Array.from({ length: raw.length }, (_, index) =>
      Object.getOwnPropertyDescriptor(raw, String(index)),
    ).some((value) => !value || !("value" in value))
  )
    invalid();
  return raw;
}

/** Private URI metadata becomes only canonical registrable hostnames. No paths enter public types. */
export function projectDiscoveryHosts(raw: unknown): string[] {
  const hosts = array(raw, 5).map((value) => {
    if (typeof value !== "string" || !value.length || value.length > 4096) invalid();
    const url = value.includes("://")
      ? value
      : /[/?#@:\\]/.test(value)
        ? invalid()
        : "https://" + value;
    const normalized = normalizeHttpsOrigin(url);
    if (!normalized.ok) invalid();
    return normalized.registrableDomain;
  });
  return [...new Set(hosts)];
}

/** Strict public boundary: never echoes unknown keys, values, malformed hosts or private fields. */
export function parseDiscoveryOutput(raw: unknown): DiscoveryOutput {
  const value = record(raw, ["ok", "items", "truncated"]);
  if (value.ok !== true || typeof value.truncated !== "boolean") invalid();
  const seen = new Set<string>();
  const items = array(value.items, 10).map((rawItem) => {
    const item = record(rawItem, ["item_ref", "name", "hosts"]);
    if (
      typeof item.item_ref !== "string" ||
      !isValidPrefixedId("itemRef", item.item_ref) ||
      seen.has(item.item_ref) ||
      typeof item.name !== "string" ||
      !item.name.length ||
      Array.from(item.name).length > 120 ||
      /\p{Cs}/u.test(item.name) ||
      sanitizeDiscoveryItemName(item.name) !== item.name
    )
      invalid();
    seen.add(item.item_ref);
    const hosts = array(item.hosts, 5).map((host) => {
      if (typeof host !== "string" || host.length > 253 || extractRegistrableDomain(host) !== host)
        invalid();
      return host;
    });
    if (new Set(hosts).size !== hosts.length) invalid();
    return { item_ref: item.item_ref as ItemRef, name: item.name, hosts };
  });
  return { ok: true, items, truncated: value.truncated };
}
