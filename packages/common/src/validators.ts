/**
 * Zero-dependency strict runtime validators synced to schemas/*.schema.json
 * and discovery item name sanitizer (NV-03, ADR-014, SEC-20).
 */

import { type ConnectionId, isValidPrefixedId, type ItemRef } from "./ids.ts";
import { normalizeHttpsOrigin } from "./origin.ts";

export type ValidationResult<T> =
  | { readonly ok: true; readonly value: T }
  | {
      readonly ok: false;
      readonly code: "INVALID_ARGUMENT" | "INSECURE_ORIGIN";
      readonly message: string;
    };

export interface SearchBitwardenItemsInput {
  readonly query: string;
  readonly connection_id?: ConnectionId;
  readonly limit: number;
}

export interface RequestedLoginInput {
  readonly website: string;
  readonly reason: string;
  readonly item_ref?: ItemRef;
  readonly keywords?: readonly string[];
  readonly repick: boolean;
}

export interface RequestBitwardenLoginsInput {
  readonly goal: string;
  readonly connection_id?: ConnectionId;
  readonly logins: readonly RequestedLoginInput[];
}

export type FillCredentialMode = "login" | "totp_only" | "fill_new_password";

export interface FillCredentialInput {
  readonly entry_id: string;
  readonly site: string;
  readonly mode: FillCredentialMode;
  readonly submit: boolean;
}

const SEARCH_ALLOWED_KEYS = new Set(["query", "connection_id", "limit"]);
const REQUEST_ALLOWED_KEYS = new Set(["goal", "connection_id", "logins"]);
const LOGIN_ITEM_ALLOWED_KEYS = new Set(["website", "reason", "item_ref", "keywords", "repick"]);
const FILL_ALLOWED_KEYS = new Set(["entry_id", "site", "mode", "submit"]);
const FILL_MODES = new Set<FillCredentialMode>(["login", "totp_only", "fill_new_password"]);

const LINE_BREAK_OR_TAB_RE = /[\r\n\t\u0085\u2028\u2029]+/g;
const DISALLOWED_CONTROL_RE = /[\p{Cc}\p{Cf}]+/gu;
const HAS_DISALLOWED_CONTROL_RE = /[\p{Cc}\p{Cf}]/u;
const MULTI_SPACE_RE = / {2,}/g;

export function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Validates that `value` is a null- or Object-prototype record containing
 * exactly `fields` as own data properties (rejecting symbols and accessors).
 */
export function requireExactFields(
  value: unknown,
  fields: readonly string[],
  onInvalid: () => never,
): Record<string, unknown> {
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    ![Object.prototype, null].includes(Object.getPrototypeOf(value)) ||
    Reflect.ownKeys(value).length !== fields.length
  ) {
    onInvalid();
  }
  const descriptors = Object.getOwnPropertyDescriptors(value);
  if (fields.some((field) => !descriptors[field] || !("value" in descriptors[field]!))) {
    onInvalid();
  }
  return value as Record<string, unknown>;
}

/** Deterministic sorted-key JSON serialization (omits undefined object properties, maps undefined array elements to null). */
export function canonicalJsonStringify(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => (item === undefined ? "null" : canonicalJsonStringify(item))).join(",")}]`;
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const entries: string[] = [];
  for (const key of keys) {
    const val = obj[key];
    if (val !== undefined) {
      entries.push(`${JSON.stringify(key)}:${canonicalJsonStringify(val)}`);
    }
  }
  return `{${entries.join(",")}}`;
}

function findUnknownKey(
  record: Record<string, unknown>,
  allowed: ReadonlySet<string>,
): string | null {
  for (const key of Object.keys(record)) {
    if (!allowed.has(key)) {
      return key;
    }
  }

  return null;
}

function invalid(message: string): ValidationResult<never> {
  return { ok: false, code: "INVALID_ARGUMENT", message };
}

export function validateSearchBitwardenItemsInput(
  input: unknown,
): ValidationResult<SearchBitwardenItemsInput> {
  if (!isPlainRecord(input)) {
    return invalid("Input must be a JSON object");
  }

  const unknownKey = findUnknownKey(input, SEARCH_ALLOWED_KEYS);
  if (unknownKey !== null) {
    return invalid(`Unknown property: ${unknownKey}`);
  }

  const rawQuery = input.query;
  if (typeof rawQuery !== "string") {
    return invalid("query must be a string");
  }

  if (rawQuery.length < 2 || rawQuery.length > 80) {
    return invalid("query must be between 2 and 80 characters");
  }

  if (HAS_DISALLOWED_CONTROL_RE.test(rawQuery)) {
    return invalid("query must not contain control or invisible format characters");
  }

  if (rawQuery.trim().length < 2) {
    return invalid("query must contain at least 2 non-whitespace characters");
  }

  if (rawQuery.includes("*")) {
    return invalid("Wildcard '*' queries are not allowed");
  }

  let connectionId: ConnectionId | undefined;
  if (input.connection_id !== undefined) {
    if (
      typeof input.connection_id !== "string" ||
      !isValidPrefixedId("connection", input.connection_id)
    ) {
      return invalid("connection_id must be a valid bwc_<ULID>");
    }

    connectionId = input.connection_id as ConnectionId;
  }

  let limit = 5;
  if (input.limit !== undefined) {
    if (
      typeof input.limit !== "number" ||
      !Number.isInteger(input.limit) ||
      input.limit < 1 ||
      input.limit > 10
    ) {
      return invalid("limit must be an integer between 1 and 10");
    }

    limit = input.limit;
  }

  return {
    ok: true,
    value:
      connectionId !== undefined
        ? { query: rawQuery, connection_id: connectionId, limit }
        : { query: rawQuery, limit },
  };
}

function validateRequestedLoginItem(raw: unknown): ValidationResult<RequestedLoginInput> {
  if (!isPlainRecord(raw)) {
    return invalid("Each login entry must be a JSON object");
  }

  const unknownKey = findUnknownKey(raw, LOGIN_ITEM_ALLOWED_KEYS);
  if (unknownKey !== null) {
    return invalid(`Unknown login entry property: ${unknownKey}`);
  }

  if (typeof raw.website !== "string" || raw.website.length < 9 || raw.website.length > 2083) {
    return invalid("website must be an HTTPS URL between 9 and 2083 characters");
  }

  const originCheck = normalizeHttpsOrigin(raw.website);
  if (!originCheck.ok) {
    return originCheck;
  }

  if (!raw.website.startsWith("https://")) {
    return invalid("website must start with lowercase https://");
  }

  if (
    typeof raw.reason !== "string" ||
    raw.reason.length < 1 ||
    raw.reason.length > 100 ||
    raw.reason.trim().length === 0
  ) {
    return invalid("reason must be a non-empty string between 1 and 100 characters");
  }

  let itemRef: ItemRef | undefined;
  if (raw.item_ref !== undefined) {
    if (typeof raw.item_ref !== "string" || !isValidPrefixedId("itemRef", raw.item_ref)) {
      return invalid("item_ref must be a valid bwi_<ULID>");
    }

    itemRef = raw.item_ref as ItemRef;
  }

  let keywords: readonly string[] | undefined;
  if (raw.keywords !== undefined) {
    if (!Array.isArray(raw.keywords) || raw.keywords.length < 1 || raw.keywords.length > 5) {
      return invalid("keywords must be an array of 1 to 5 strings");
    }

    const validatedKeywords: string[] = [];
    for (const kw of raw.keywords) {
      if (typeof kw !== "string" || kw.length < 1 || kw.length > 50 || kw.trim().length === 0) {
        return invalid("Each keyword must be a non-empty string between 1 and 50 characters");
      }

      validatedKeywords.push(kw);
    }

    keywords = validatedKeywords;
  }

  let repick = false;
  if (raw.repick !== undefined) {
    if (typeof raw.repick !== "boolean") {
      return invalid("repick must be a boolean");
    }

    repick = raw.repick;
  }

  const value: RequestedLoginInput = {
    website: raw.website,
    reason: raw.reason,
    ...(itemRef !== undefined ? { item_ref: itemRef } : {}),
    ...(keywords !== undefined ? { keywords } : {}),
    repick,
  };

  return { ok: true, value };
}

export function validateRequestBitwardenLoginsInput(
  input: unknown,
): ValidationResult<RequestBitwardenLoginsInput> {
  if (!isPlainRecord(input)) {
    return invalid("Input must be a JSON object");
  }

  const unknownKey = findUnknownKey(input, REQUEST_ALLOWED_KEYS);
  if (unknownKey !== null) {
    return invalid(`Unknown property: ${unknownKey}`);
  }

  if (
    typeof input.goal !== "string" ||
    input.goal.length < 1 ||
    input.goal.length > 140 ||
    input.goal.trim().length === 0
  ) {
    return invalid("goal must be a non-empty string between 1 and 140 characters");
  }

  let connectionId: ConnectionId | undefined;
  if (input.connection_id !== undefined) {
    if (
      typeof input.connection_id !== "string" ||
      !isValidPrefixedId("connection", input.connection_id)
    ) {
      return invalid("connection_id must be a valid bwc_<ULID>");
    }

    connectionId = input.connection_id as ConnectionId;
  }

  if (!Array.isArray(input.logins) || input.logins.length < 1 || input.logins.length > 5) {
    return invalid("logins must be an array of 1 to 5 login requests");
  }

  const validatedLogins: RequestedLoginInput[] = [];
  for (const rawItem of input.logins) {
    const itemResult = validateRequestedLoginItem(rawItem);
    if (!itemResult.ok) {
      return itemResult;
    }

    validatedLogins.push(itemResult.value);
  }

  return {
    ok: true,
    value:
      connectionId !== undefined
        ? { goal: input.goal, connection_id: connectionId, logins: validatedLogins }
        : { goal: input.goal, logins: validatedLogins },
  };
}

export function validateFillCredentialInput(input: unknown): ValidationResult<FillCredentialInput> {
  if (!isPlainRecord(input)) {
    return invalid("Input must be a JSON object");
  }

  const unknownKey = findUnknownKey(input, FILL_ALLOWED_KEYS);
  if (unknownKey !== null) {
    return invalid(`Unknown property: ${unknownKey}`);
  }

  if (
    typeof input.entry_id !== "string" ||
    input.entry_id.length < 1 ||
    input.entry_id.length > 64 ||
    input.entry_id.trim().length === 0
  ) {
    return invalid("entry_id must be a non-empty string between 1 and 64 characters");
  }

  if (typeof input.site !== "string") {
    return invalid("site must be an HTTPS URL string");
  }

  const originCheck = normalizeHttpsOrigin(input.site);
  if (!originCheck.ok) {
    return originCheck;
  }

  if (!input.site.startsWith("https://")) {
    return invalid("site must start with lowercase https://");
  }

  let mode: FillCredentialMode = "login";
  if (input.mode !== undefined) {
    if (typeof input.mode !== "string" || !FILL_MODES.has(input.mode as FillCredentialMode)) {
      return invalid("mode must be one of login, totp_only, or fill_new_password");
    }

    mode = input.mode as FillCredentialMode;
  }

  let submit = true;
  if (input.submit !== undefined) {
    if (typeof input.submit !== "boolean") {
      return invalid("submit must be a boolean");
    }

    submit = input.submit;
  }

  return {
    ok: true,
    value: {
      entry_id: input.entry_id,
      site: input.site,
      mode,
      submit,
    },
  };
}

export function sanitizeDiscoveryItemName(name: string): string {
  const normalized = name
    .replace(LINE_BREAK_OR_TAB_RE, " ")
    .replace(DISALLOWED_CONTROL_RE, "")
    .replace(MULTI_SPACE_RE, " ")
    .trim();

  if (normalized.length <= 120) {
    return normalized;
  }

  return Array.from(normalized).slice(0, 120).join("").trim();
}
