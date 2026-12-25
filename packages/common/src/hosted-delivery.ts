import { APPLE_ACCOUNT, APPLE_SIGN_IN, appleUsernameTarget } from "./apple-sign-in.ts";
export { APPLE_ACCOUNT, APPLE_SIGN_IN, appleUsernameTarget } from "./apple-sign-in.ts";
import {
  type ExtensionFillBinding,
  extensionReceiverFingerprint,
  type ExtensionReceiverOffer,
  parseExtensionFillBinding,
  parseExtensionReceiverOffer,
  parseSignedExtensionDelivery,
  type SignedExtensionDelivery,
} from "./extension-delivery.ts";
import { type FillTarget, parseFillTarget } from "./fill.ts";
import { isCanonicalUuid, isConnectionHandle, isHex64, isRequestHandle } from "./ids.ts";
import { normalizeHttpsOrigin } from "./origin.ts";
import { compareReceiverVersions } from "./receiver-version.ts";
import { requireExactFields } from "./validators.ts";

export const MIN_HOSTED_RECEIVER_VERSION = "0.2.0";
export function receiverSupported(version: unknown): version is string {
  if (typeof version !== "string") return false;
  try {
    return compareReceiverVersions(version, MIN_HOSTED_RECEIVER_VERSION) >= 0;
  } catch {
    return false;
  }
}
export interface CleanupTicket {
  readonly website: string;
  readonly token: string;
  readonly expiresAt: number;
}
export type CleanupState = "cleared" | "pending" | "cleanup_failed" | "unavailable" | "not_managed";
export const HOSTED_CHANNEL = "gbb-hosted-v1" as const;
export const HOSTED_RECEIVER_PATH = "/pair/receiver";
export const HOSTED_INVITATION_MS = 120_000;
export const HOSTED_INTENT_MS = 180_000;
export const HOSTED_DISCOVERY_MS = 30_000;
export const HOSTED_ACCOUNT_MS = HOSTED_INTENT_MS;
export const HOSTED_MAX_ACCOUNTS = 20;
export const HOSTED_MAX_FRAME_BYTES = 96_000;
export const HOSTED_FIELD_MASKS = { login: 3, username: 1, password: 2, totp: 4 } as const;
export type HostedFillMode = keyof typeof HOSTED_FIELD_MASKS;
export type FieldRole = "username" | "password" | "totp";
/** A temporary suggestion in viewport CSS pixels. It conveys no fill authority. */
export interface HostedTeachingPoint {
  readonly x: number;
  readonly y: number;
  readonly role: FieldRole;
  readonly review?: "owner";
}
const families = ["member", "customer", "employee", "subscriber", "client"] as const;
const shapes = ["absent", "stem", "id", "number"] as const;
/** Version one describes unknown text usernames beside a current password in a native same-origin POST form. */
export interface UsernamePattern {
  readonly family: (typeof families)[number];
  readonly suffix: "id" | "number";
  readonly name_shape: (typeof shapes)[number];
  readonly id_shape: (typeof shapes)[number];
}
export function parseUsernamePattern(raw: unknown): UsernamePattern {
  const value = object(raw, ["family", "suffix", "name_shape", "id_shape"]);
  const choice = <T extends string>(choices: readonly T[], v: unknown) =>
    choices.find((item) => item === v) ?? refused();
  return {
    family: choice(families, value.family),
    suffix: choice(["id", "number"] as const, value.suffix),
    name_shape: choice(shapes, value.name_shape),
    id_shape: choice(shapes, value.id_shape),
  };
}
export type HostedTeachingResult = {
  readonly state: "highlighted" | "retry_allowed" | "unavailable";
};
export type FieldKind = "text" | "email" | "password" | "tel" | "number";
export interface DiscoveredField {
  readonly field_handle: string;
  readonly form_handle: string | null;
  readonly ordinal: number;
  readonly kind: FieldKind;
  readonly role_hints: readonly FieldRole[];
}
export interface DiscoveredFrame {
  /** Conditional UI hint only. Never an assertion or permission to authenticate. */
  readonly webauthn_autocomplete?: true;
  readonly unavailable_roles?: readonly FieldRole[];
  /** A bot check replaced the page. The owner has to act before any field can exist. */
  readonly human_check?: true;
  readonly frame_handle: string;
  readonly origin_chain: readonly string[];
  readonly fields: readonly DiscoveredField[];
}
export interface FieldDiscovery {
  readonly discovery_id: string;
  readonly top_origin: string;
  readonly expires_at_ms: number;
  readonly frames: readonly DiscoveredFrame[];
}
export interface FieldSelection {
  readonly discovery_id: string;
  readonly frame_handle: string;
  readonly fields: readonly { readonly field_handle: string; readonly role: FieldRole }[];
}

export type HostedFillState =
  | "pending"
  | "ready"
  | "preparing"
  | "releasing"
  | "delivering"
  | "filled"
  | "refused"
  | "input_unknown"
  | "denied"
  | "expired"
  | "unavailable"
  | "needs_fields"
  | "needs_account"
  | "conflict";
export interface HostedFillOutcome {
  readonly operation_id: string;
  readonly request_id: string;
  readonly state: HostedFillState;
  readonly fields_filled: readonly FieldRole[];
}
export interface HostedFillIntent extends HostedFillOutcome {
  readonly account_handle?: string;
  readonly allowance_revision?: number;
  readonly website: string;
  readonly reason: string;
  readonly mode: HostedFillMode;
  readonly fields: number;
  readonly expires_at_ms: number;
}
export interface HostedSource {
  readonly generation: string;
  readonly signing_key: string;
}
export interface HostedEnrollmentGrant {
  readonly id: string;
  readonly confirmation_id: string;
  readonly connection: string;
  readonly account_revision: number;
  readonly issued_at_ms: number;
  readonly expires_at_ms: number;
}
export interface HostedEnrollmentReceipt extends HostedEnrollmentGrant {
  readonly receiver_fingerprint: string;
  readonly accepted_at_ms: number;
}
export interface HostedReceiverInfo {
  readonly offer: ExtensionReceiverOffer;
  readonly fingerprint: string;
  readonly owner_confirmed: boolean;
  readonly receiver_confirmed: boolean;
  readonly enrollment?: HostedEnrollmentReceipt;
}
export interface HostedOwnerContext {
  readonly fill_allowance?: HostedFillAllowance | null;
  readonly channel: typeof HOSTED_CHANNEL;
  readonly kind: "context";
  readonly connection: string;
  readonly accountRevision: number;
  readonly receiver: HostedReceiverInfo | null;
  readonly source: HostedSource | null;
  readonly requests: readonly HostedFillIntent[];
  readonly receipts?: readonly HostedFillOutcome[];
}
export type HostedOwnerFrame =
  | HostedOwnerContext
  | {
      readonly channel: typeof HOSTED_CHANNEL;
      readonly kind: "teach.review";
      readonly id: string;
      readonly website: string;
      readonly source_generation: string;
      readonly expires_at_ms: number;
      readonly accountRevision: number;
    }
  | {
      readonly channel: typeof HOSTED_CHANNEL;
      readonly kind: "accounts.query";
      readonly accountRevision: number;
      readonly id: string;
      readonly website: string;
      readonly source_generation: string;
      readonly expires_at_ms: number;
    }
  | {
      readonly channel: typeof HOSTED_CHANNEL;
      readonly kind: "release";
      readonly accountRevision: number;
      readonly binding: ExtensionFillBinding;
    };
export type HostedOwnerCommand =
  | {
      readonly channel: typeof HOSTED_CHANNEL;
      readonly kind: "context";
      readonly accountRevision: number;
    }
  | {
      readonly channel: typeof HOSTED_CHANNEL;
      readonly kind: "receiver.approve";
      readonly accountRevision: number;
      readonly fingerprint: string;
    }
  | {
      readonly channel: typeof HOSTED_CHANNEL;
      readonly kind: "source.open";
      readonly accountRevision: number;
      readonly source: HostedSource;
    }
  | {
      readonly channel: typeof HOSTED_CHANNEL;
      readonly kind: "source.close";
      readonly accountRevision: number;
      readonly generation: string;
    }
  | {
      readonly channel: typeof HOSTED_CHANNEL;
      readonly kind: "fill.ready";
      readonly accountRevision: number;
      readonly operation_id: string;
      readonly allowance_revision?: number;
    }
  | {
      readonly channel: typeof HOSTED_CHANNEL;
      readonly kind: "fill.deny" | "fill.account_required";
      readonly accountRevision: number;
      readonly operation_id: string;
    }
  | {
      readonly channel: typeof HOSTED_CHANNEL;
      readonly kind: "teach.decision";
      readonly share?: true;
      readonly id: string;
      readonly approved: boolean;
      readonly accountRevision: number;
    }
  | {
      readonly channel: typeof HOSTED_CHANNEL;
      readonly kind: "accounts.result";
      readonly accountRevision: number;
      readonly id: string;
      readonly result: HostedAccountsResult;
    }
  | {
      readonly channel: typeof HOSTED_CHANNEL;
      readonly kind: "source.delivery";
      readonly accountRevision: number;
      readonly operation_id: string;
      readonly delivery: SignedExtensionDelivery;
    };

/** Private Chrome identity accompanies discovery only on the receiver channel, never MCP. */
export interface HostedDiscoveryCandidate {
  readonly discovery: FieldDiscovery;
  readonly target: FillTarget;
}
export type HostedReceiverResult =
  | { readonly candidates: readonly HostedDiscoveryCandidate[] }
  | { readonly reviewed: true; readonly pattern?: UsernamePattern }
  | { readonly highlighted: true }
  | { readonly prepared: true }
  | {
      readonly state: "filled" | "refused" | "input_unknown" | "unavailable";
      readonly fields_filled: readonly FieldRole[];
    };
export type HostedReceiverCommand =
  | {
      readonly channel: typeof HOSTED_CHANNEL;
      readonly kind: "receiver.hello";
      readonly version?: string;
      readonly invitation: string;
      readonly offer: ExtensionReceiverOffer;
    }
  | {
      readonly channel: typeof HOSTED_CHANNEL;
      readonly kind: "receiver.confirm";
      readonly accountRevision: number;
      readonly fingerprint: string;
    }
  | {
      readonly channel: typeof HOSTED_CHANNEL;
      readonly kind: "receiver.reply";
      readonly accountRevision: number;
      readonly id: string;
      readonly result: HostedReceiverResult;
    }
  | {
      readonly channel: typeof HOSTED_CHANNEL;
      readonly kind: "ping";
      readonly accountRevision: number;
    };
export type HostedReceiverFrame =
  | {
      readonly channel: typeof HOSTED_CHANNEL;
      readonly kind: "cleanup.manage";
      readonly accountRevision: number;
      readonly expires_at_ms: number;
      readonly cleanup: CleanupTicket;
    }
  | {
      readonly channel: typeof HOSTED_CHANNEL;
      readonly kind: "cleanup.wake";
      readonly accountRevision: number;
    }
  | {
      readonly channel: typeof HOSTED_CHANNEL;
      readonly kind: "receiver.context";
      readonly connection: string;
      readonly accountRevision: number;
      readonly receiver: HostedReceiverInfo;
      readonly source: HostedSource | null;
    }
  | {
      readonly channel: typeof HOSTED_CHANNEL;
      readonly kind: "teach.resolve";
      readonly share?: true;
      readonly id: string;
      readonly approved: boolean;
      readonly review_id: string;
      readonly website: string;
      readonly expires_at_ms: number;
      readonly accountRevision: number;
    }
  | {
      readonly channel: typeof HOSTED_CHANNEL;
      readonly kind: "discover";
      readonly review_id?: string;
      readonly accountRevision: number;
      readonly id: string;
      readonly website: string;
      readonly expires_at_ms: number;
    }
  | {
      readonly channel: typeof HOSTED_CHANNEL;
      readonly kind: "teach";
      readonly accountRevision: number;
      readonly id: string;
      readonly website: string;
      readonly expires_at_ms: number;
      readonly point: HostedTeachingPoint;
    }
  | {
      readonly channel: typeof HOSTED_CHANNEL;
      readonly kind: "prepare";
      readonly review_id?: string;
      readonly accountRevision: number;
      readonly id: string;
      readonly binding: ExtensionFillBinding;
      readonly selection: FieldSelection;
    }
  | {
      readonly channel: typeof HOSTED_CHANNEL;
      readonly kind: "deliver";
      readonly cleanup?: CleanupTicket;
      readonly accountRevision: number;
      readonly id: string;
      readonly binding: ExtensionFillBinding;
      readonly delivery: SignedExtensionDelivery;
    }
  | {
      readonly channel: typeof HOSTED_CHANNEL;
      readonly kind: "revoke";
      readonly accountRevision: number;
    }
  | {
      readonly channel: typeof HOSTED_CHANNEL;
      readonly kind: "pong";
      readonly accountRevision: number;
    };

/** Connection handles authorize bounded requests only; fresh local owner consent authorizes release. */
export const HOSTED_MAX_WAIT_MS = 3000;
export interface HostedFillCommand {
  readonly wait_ms?: number;
  readonly account_handle?: string;
  readonly connection: string;
  readonly website: string;
  readonly mode: HostedFillMode;
  readonly idempotency_key: string;
  readonly reason?: string;
  readonly selection?: FieldSelection;
}
export type HostedPairResult =
  | {
      readonly state: "waiting_browser";
      readonly invitation: string;
      readonly expires_at_ms: number;
    }
  | { readonly state: "waiting_confirmation" | "paired"; readonly fingerprint: string }
  | { readonly state: "unavailable" | "confirmation_required" };
export type HostedFieldsResult =
  | { readonly state: "ready"; readonly candidates: readonly FieldDiscovery[] }
  | { readonly state: "unavailable" };
export type WebhookRegistration = {
  state:
    | "registered"
    | "removed"
    | "unavailable"
    | "setup_required"
    | "verification_failed"
    | "verifying"
    | "source_required"
    | "receiver_not_paired";
};
export const HOSTED_EVENT_WAIT_SECONDS = 30;
export const HOSTED_MAX_OPERATIONS = 128;
export interface HostedEventWait {
  operation_id: string;
  timeout_seconds: number;
}
export interface HostedFillEvent {
  event: "fill_ready" | "fill_completed";
  operation_id: string;
}
export interface HostedEventResult {
  state: "ok" | "timeout" | "stopped" | "busy" | "unavailable";
  events: HostedFillEvent[];
}
export interface HostedDeliveryPort {
  events?(connection: string, wait?: HostedEventWait): Promise<unknown>;
  registerWebhook?(connection: string, routineId: string | null): Promise<WebhookRegistration>;
  cleanup?(
    connection: string,
    website: string,
    idempotencyKey: string,
  ): Promise<{ state: CleanupState }>;
  teach?(
    connection: string,
    website: string,
    point: HostedTeachingPoint,
  ): Promise<HostedTeachingResult>;
  accounts?(connection: string, website: string): Promise<HostedAccountsResult>;
  pair(connection: string): Promise<HostedPairResult>;
  fields(connection: string, website: string): Promise<HostedFieldsResult>;
  fill(command: HostedFillCommand): Promise<HostedFillOutcome>;
}

export interface HostedFillAllowance {
  readonly revision: number;
  readonly expires_at_ms: number | null;
}
export interface HostedAccount {
  readonly account_handle: string;
  readonly label: string;
  readonly fields_available: readonly FieldRole[];
}
export type HostedAccountsResult =
  | {
      readonly state: "ready";
      readonly count: number;
      readonly accounts: readonly HostedAccount[];
      readonly expires_at_ms: number;
    }
  | { readonly state: "unavailable" };

export function parseHostedFillAllowance(raw: unknown): HostedFillAllowance {
  return guarded(() => {
    const value = object(raw, ["revision", "expires_at_ms"]);
    return {
      revision: count(value.revision),
      expires_at_ms: value.expires_at_ms === null ? null : count(value.expires_at_ms, 1),
    };
  });
}
export function parseHostedAccountsResult(raw: unknown): HostedAccountsResult {
  return guarded(() => {
    if (
      raw &&
      typeof raw === "object" &&
      (raw as Record<string, unknown>).state === "unavailable"
    ) {
      object(raw, ["state"]);
      return { state: "unavailable" };
    }
    const value = object(raw, ["state", "count", "accounts", "expires_at_ms"]);
    if (
      value.state !== "ready" ||
      !Array.isArray(value.accounts) ||
      value.accounts.length > HOSTED_MAX_ACCOUNTS ||
      value.count !== value.accounts.length
    )
      refused();
    const accounts = value.accounts.map((raw) => {
      const account = object(raw, ["account_handle", "label", "fields_available"]);
      if (
        typeof account.label !== "string" ||
        !account.label.trim() ||
        account.label.length > 64 ||
        /[\u0000-\u001f\u007f]/.test(account.label)
      )
        refused();
      return {
        account_handle: uuid(account.account_handle),
        label: account.label,
        fields_available: roles(account.fields_available),
      };
    });
    if (new Set(accounts.map((account) => account.account_handle)).size !== accounts.length)
      refused();
    return {
      state: "ready",
      count: accounts.length,
      accounts,
      expires_at_ms: count(value.expires_at_ms, 1),
    };
  });
}

function shareKeys(value: Record<string, unknown>) {
  if (!Object.hasOwn(value, "share")) return [];
  if (value.share !== true || value.approved !== true) refused();
  return ["share"];
}
function refused(): never {
  throw new Error("HOSTED_MESSAGE_REFUSED");
}
function object(raw: unknown, keys: readonly string[]): Record<string, unknown> {
  return requireExactFields(raw, keys, refused);
}
function count(raw: unknown, min = 0, max = Number.MAX_SAFE_INTEGER): number {
  if (!Number.isSafeInteger(raw) || Number(raw) < min || Number(raw) > max) refused();
  return Number(raw);
}
function uuid(raw: unknown): string {
  if (!isCanonicalUuid(raw)) refused();
  return raw as string;
}
function origin(raw: unknown): string {
  const parsed = typeof raw === "string" ? normalizeHttpsOrigin(raw) : null;
  if (!parsed?.ok || parsed.origin !== raw) refused();
  return parsed.origin;
}
function role(raw: unknown): FieldRole {
  if (raw !== "username" && raw !== "password" && raw !== "totp") refused();
  return raw;
}
function roles(raw: unknown, max = 3): FieldRole[] {
  if (!Array.isArray(raw) || raw.length > max) refused();
  const result = raw.map(role);
  if (new Set(result).size !== result.length) refused();
  return result;
}
function handle(raw: unknown, kind: "c" | "r", empty = false): string {
  if (empty && raw === "") return "";
  if (kind === "c") {
    if (!isConnectionHandle(raw)) refused();
    return raw;
  }
  if (!isRequestHandle(raw)) refused();
  return raw;
}
function fingerprint(raw: unknown): string {
  if (!isHex64(raw)) refused();
  return raw;
}
function bool(raw: unknown): boolean {
  if (typeof raw !== "boolean") refused();
  return raw;
}
function mode(raw: unknown): HostedFillMode {
  if (typeof raw !== "string" || !Object.hasOwn(HOSTED_FIELD_MASKS, raw)) refused();
  return raw as HostedFillMode;
}
function guarded<T>(parse: () => T): T {
  try {
    return parse();
  } catch {
    return refused();
  }
}

export function parseHostedTeachingPoint(raw: unknown): HostedTeachingPoint {
  return guarded(() => {
    const review = typeof raw === "object" && raw !== null && Object.hasOwn(raw, "review");
    const point = object(raw, ["x", "y", "role", ...(review ? ["review"] : [])]);
    if (review && (point.review !== "owner" || point.role !== "username")) refused();
    return {
      ...(review ? { review: "owner" as const } : {}),
      x: count(point.x, 0, 65535),
      y: count(point.y, 0, 65535),
      role: role(point.role),
    };
  });
}

export function parseFieldSelection(raw: unknown): FieldSelection {
  return guarded(() => {
    const value = object(raw, ["discovery_id", "frame_handle", "fields"]);
    if (!Array.isArray(value.fields) || value.fields.length < 1 || value.fields.length > 3)
      refused();
    const fields = value.fields.map((raw) => {
      const field = object(raw, ["field_handle", "role"]);
      return { field_handle: uuid(field.field_handle), role: role(field.role) };
    });
    if (
      new Set(fields.map((field) => field.field_handle)).size !== fields.length ||
      new Set(fields.map((field) => field.role)).size !== fields.length
    )
      refused();
    return {
      discovery_id: uuid(value.discovery_id),
      frame_handle: uuid(value.frame_handle),
      fields,
    };
  });
}

export function parseFieldDiscovery(raw: unknown): FieldDiscovery {
  return guarded(() => {
    const value = object(raw, ["discovery_id", "top_origin", "expires_at_ms", "frames"]),
      top = origin(value.top_origin);
    if (!Array.isArray(value.frames) || value.frames.length !== 1) refused();
    const frames = value.frames.map((raw) => {
      const marked = raw != null && Object.hasOwn(raw, "webauthn_autocomplete");
      const unavailable = raw != null && Object.hasOwn(raw, "unavailable_roles");
      const checking = raw != null && Object.hasOwn(raw, "human_check");
      const frame = object(raw, [
        "frame_handle",
        "origin_chain",
        "fields",
        ...(checking ? ["human_check"] : []),
        ...(marked ? ["webauthn_autocomplete"] : []),
        ...(unavailable ? ["unavailable_roles"] : []),
      ]);
      if (marked && frame.webauthn_autocomplete !== true) refused();
      const blocked = unavailable ? roles(frame.unavailable_roles) : [];
      const panel =
        top === APPLE_ACCOUNT &&
        Array.isArray(frame.origin_chain) &&
        frame.origin_chain.length === 2 &&
        frame.origin_chain[0] === top &&
        frame.origin_chain[1] === APPLE_SIGN_IN;
      if (unavailable && !blocked.length) refused();
      if (
        checking &&
        (frame.human_check !== true ||
          marked ||
          unavailable ||
          !Array.isArray(frame.fields) ||
          frame.fields.length)
      )
        refused();
      if (
        !Array.isArray(frame.origin_chain) ||
        frame.origin_chain.length < 1 ||
        frame.origin_chain.length > 32 ||
        (!panel && frame.origin_chain.some((entry) => origin(entry) !== top)) ||
        !Array.isArray(frame.fields) ||
        frame.fields.length > 64
      )
        refused();
      const fields = frame.fields.map((raw) => {
        const field = object(raw, ["field_handle", "form_handle", "ordinal", "kind", "role_hints"]);
        if (
          typeof field.kind !== "string" ||
          !["text", "email", "password", "tel", "number"].includes(field.kind)
        )
          refused();
        return {
          field_handle: uuid(field.field_handle),
          form_handle: field.form_handle === null ? null : uuid(field.form_handle),
          ordinal: count(field.ordinal, 1, 64),
          kind: field.kind as FieldKind,
          role_hints: roles(field.role_hints),
        };
      });
      if (
        (panel &&
          (marked ||
            unavailable ||
            fields.length !== 1 ||
            fields[0]!.kind !== "text" ||
            fields[0]!.form_handle !== null ||
            fields[0]!.role_hints.length !== 1 ||
            fields[0]!.role_hints[0] !== "username")) ||
        new Set(fields.map((field) => field.field_handle)).size !== fields.length ||
        new Set(fields.map((field) => field.ordinal)).size !== fields.length
      )
        refused();
      return {
        frame_handle: uuid(frame.frame_handle),
        origin_chain: frame.origin_chain as string[],
        ...(marked ? { webauthn_autocomplete: true as const } : {}),
        ...(unavailable ? { unavailable_roles: blocked } : {}),
        ...(checking ? { human_check: true as const } : {}),
        fields,
      };
    });
    return {
      discovery_id: uuid(value.discovery_id),
      top_origin: top,
      expires_at_ms: count(value.expires_at_ms, 1),
      frames,
    };
  });
}

export function parseHostedSource(raw: unknown): HostedSource {
  return guarded(() => {
    const value = object(raw, ["generation", "signing_key"]);
    if (typeof value.signing_key !== "string" || value.signing_key.length !== 44) refused();
    const bytes = Uint8Array.from(atob(value.signing_key), (char) => char.charCodeAt(0));
    if (bytes.length !== 32 || btoa(String.fromCharCode(...bytes)) !== value.signing_key) refused();
    return { generation: uuid(value.generation), signing_key: value.signing_key };
  });
}
export function parseHostedEnrollmentGrant(raw: unknown): HostedEnrollmentGrant {
  return guarded(() => {
    const value = object(raw, [
      "id",
      "confirmation_id",
      "connection",
      "account_revision",
      "issued_at_ms",
      "expires_at_ms",
    ]);
    if (
      typeof value.confirmation_id !== "string" ||
      !/^[A-Za-z0-9_-]{22}$/.test(value.confirmation_id)
    )
      refused();
    const issued = count(value.issued_at_ms),
      expires = count(value.expires_at_ms);
    if (expires <= issued || expires - issued > HOSTED_INVITATION_MS) refused();
    return {
      id: uuid(value.id),
      confirmation_id: value.confirmation_id,
      connection: handle(value.connection, "c"),
      account_revision: count(value.account_revision),
      issued_at_ms: issued,
      expires_at_ms: expires,
    };
  });
}
export function parseHostedEnrollmentReceipt(raw: unknown): HostedEnrollmentReceipt {
  return guarded(() => {
    const value = object(raw, [
      "id",
      "confirmation_id",
      "connection",
      "account_revision",
      "issued_at_ms",
      "expires_at_ms",
      "receiver_fingerprint",
      "accepted_at_ms",
    ]);
    const { receiver_fingerprint, accepted_at_ms, ...authority } = value;
    const grant = parseHostedEnrollmentGrant(authority);
    const accepted = count(accepted_at_ms);
    if (accepted < grant.issued_at_ms || accepted >= grant.expires_at_ms) refused();
    return {
      ...grant,
      receiver_fingerprint: fingerprint(receiver_fingerprint),
      accepted_at_ms: accepted,
    };
  });
}
export function codeAuthorizedReceiver(
  receiver: HostedReceiverInfo | null,
  connection: string,
  revision: number,
): boolean {
  try {
    if (!receiver?.enrollment || !receiver.owner_confirmed) return false;
    const receipt = parseHostedEnrollmentReceipt(receiver.enrollment);
    return (
      receipt.connection === connection &&
      receipt.account_revision === revision &&
      receipt.receiver_fingerprint === receiver.fingerprint &&
      extensionReceiverFingerprint(receiver.offer) === receipt.receiver_fingerprint
    );
  } catch {
    return false;
  }
}
function receiver(raw: unknown): HostedReceiverInfo {
  const keys = ["offer", "fingerprint", "owner_confirmed", "receiver_confirmed"];
  if (raw && typeof raw === "object" && Object.hasOwn(raw, "enrollment")) keys.push("enrollment");
  const value = object(raw, keys);
  if (extensionReceiverFingerprint(value.offer) !== value.fingerprint) refused();
  return {
    offer: parseExtensionReceiverOffer(value.offer),
    fingerprint: fingerprint(value.fingerprint),
    owner_confirmed: bool(value.owner_confirmed),
    receiver_confirmed: bool(value.receiver_confirmed),
    ...(Object.hasOwn(value, "enrollment")
      ? { enrollment: parseHostedEnrollmentReceipt(value.enrollment) }
      : {}),
  };
}
export function parseHostedFillOutcome(raw: unknown): HostedFillOutcome {
  return guarded(() => {
    const value = object(raw, ["operation_id", "request_id", "state", "fields_filled"]);
    if (
      typeof value.state !== "string" ||
      ![
        "pending",
        "ready",
        "preparing",
        "releasing",
        "delivering",
        "filled",
        "refused",
        "input_unknown",
        "denied",
        "expired",
        "unavailable",
        "needs_fields",
        "needs_account",
        "conflict",
      ].includes(value.state)
    )
      refused();
    const filled = roles(value.fields_filled);
    if (
      (value.state !== "filled" && filled.length !== 0) ||
      (value.state === "filled" && filled.length === 0)
    )
      refused();
    return {
      operation_id: uuid(value.operation_id),
      request_id: handle(value.request_id, "r", true),
      state: value.state as HostedFillState,
      fields_filled: filled,
    };
  });
}
function intent(raw: unknown): HostedFillIntent {
  const optional =
    raw && typeof raw === "object"
      ? ["account_handle", "allowance_revision"].filter((key) => Object.hasOwn(raw, key))
      : [];
  const value = object(raw, [
    "operation_id",
    "request_id",
    "state",
    "fields_filled",
    "website",
    "reason",
    "mode",
    "fields",
    "expires_at_ms",
    ...optional,
  ]);
  if (
    typeof value.reason !== "string" ||
    value.reason.length > 200 ||
    /[\u0000-\u001f]/.test(value.reason)
  )
    refused();
  const fillMode = mode(value.mode);
  if (value.fields !== HOSTED_FIELD_MASKS[fillMode]) refused();
  return {
    ...(Object.hasOwn(value, "account_handle")
      ? { account_handle: uuid(value.account_handle) }
      : {}),
    ...(Object.hasOwn(value, "allowance_revision")
      ? { allowance_revision: count(value.allowance_revision) }
      : {}),
    ...parseHostedFillOutcome({
      operation_id: value.operation_id,
      request_id: value.request_id,
      state: value.state,
      fields_filled: value.fields_filled,
    }),
    website: origin(value.website),
    reason: value.reason,
    mode: fillMode,
    fields: HOSTED_FIELD_MASKS[fillMode],
    expires_at_ms: count(value.expires_at_ms, 1),
  };
}
export function parseHostedReceiverResult(raw: unknown): HostedReceiverResult {
  return guarded(() => {
    if (raw && typeof raw === "object" && Object.hasOwn(raw, "reviewed")) {
      const share = Object.hasOwn(raw, "pattern");
      const result = object(raw, share ? ["reviewed", "pattern"] : ["reviewed"]);
      if (result.reviewed !== true) refused();
      return share
        ? { reviewed: true, pattern: parseUsernamePattern(result.pattern) }
        : { reviewed: true };
    }
    if (raw && typeof raw === "object" && Object.hasOwn(raw, "highlighted")) {
      if (object(raw, ["highlighted"]).highlighted !== true) refused();
      return { highlighted: true };
    }
    if (raw && typeof raw === "object" && Object.hasOwn(raw, "candidates")) {
      const value = object(raw, ["candidates"]);
      if (!Array.isArray(value.candidates) || value.candidates.length > 32) refused();
      let total = 0;
      const discoveries = new Set<string>(),
        documents = new Set<string>();
      const candidates = value.candidates.map((raw) => {
        const item = object(raw, ["discovery", "target"]),
          discovery = parseFieldDiscovery(item.discovery),
          target = parseFillTarget(item.target);
        total += discovery.frames[0]!.fields.length;
        if (
          total > 64 ||
          discovery.frames[0]!.origin_chain.at(-1) !== target.origin ||
          (discovery.top_origin !== target.origin &&
            !appleUsernameTarget(discovery.top_origin, target, 1)) ||
          discoveries.has(discovery.discovery_id) ||
          documents.has(`${target.tab_id}:${target.frame_id}:${target.document_id}`)
        )
          refused();
        discoveries.add(discovery.discovery_id);
        documents.add(`${target.tab_id}:${target.frame_id}:${target.document_id}`);
        return { discovery, target };
      });
      return { candidates };
    }
    if (raw && typeof raw === "object" && Object.hasOwn(raw, "prepared")) {
      const value = object(raw, ["prepared"]);
      if (value.prepared !== true) refused();
      return { prepared: true };
    }
    const value = object(raw, ["state", "fields_filled"]);
    if (
      typeof value.state !== "string" ||
      !["filled", "refused", "input_unknown", "unavailable"].includes(value.state)
    )
      refused();
    const filled = roles(value.fields_filled);
    if ((value.state !== "filled" && filled.length) || (value.state === "filled" && !filled.length))
      refused();
    return {
      state: value.state as "filled" | "refused" | "input_unknown" | "unavailable",
      fields_filled: filled,
    };
  });
}
function envelope(raw: unknown): Record<string, unknown> {
  if (
    !raw ||
    typeof raw !== "object" ||
    Array.isArray(raw) ||
    new TextEncoder().encode(JSON.stringify(raw)).byteLength > HOSTED_MAX_FRAME_BYTES
  )
    refused();
  const value = raw as Record<string, unknown>;
  if (value.channel !== HOSTED_CHANNEL || typeof value.kind !== "string") refused();
  return value;
}
function base(value: Record<string, unknown>, keys: string[]) {
  object(value, ["channel", "kind", "accountRevision", ...keys]);
  count(value.accountRevision);
}
export function parseHostedOwnerCommand(raw: unknown): HostedOwnerCommand {
  return guarded(() => {
    const value = envelope(raw);
    switch (value.kind) {
      case "context":
        base(value, []);
        break;
      case "receiver.approve":
        base(value, ["fingerprint"]);
        fingerprint(value.fingerprint);
        break;
      case "source.open":
        base(value, ["source"]);
        parseHostedSource(value.source);
        break;
      case "source.close":
        base(value, ["generation"]);
        uuid(value.generation);
        break;
      case "fill.ready":
        base(value, [
          "operation_id",
          ...(Object.hasOwn(value, "allowance_revision") ? ["allowance_revision"] : []),
        ]);
        uuid(value.operation_id);
        if (Object.hasOwn(value, "allowance_revision")) count(value.allowance_revision);
        break;
      case "fill.deny":
      case "fill.account_required":
        base(value, ["operation_id"]);
        uuid(value.operation_id);
        break;
      case "teach.decision":
        base(value, ["id", "approved", ...shareKeys(value)]);
        uuid(value.id);
        if (typeof value.approved !== "boolean") refused();
        break;
      case "accounts.result":
        base(value, ["id", "result"]);
        uuid(value.id);
        parseHostedAccountsResult(value.result);
        break;
      case "source.delivery":
        base(value, ["operation_id", "delivery"]);
        uuid(value.operation_id);
        parseSignedExtensionDelivery(value.delivery);
        break;
      default:
        refused();
    }
    return value as unknown as HostedOwnerCommand;
  });
}
export function parseHostedOwnerFrame(raw: unknown): HostedOwnerFrame {
  return guarded(() => {
    const value = envelope(raw);
    if (value.kind === "accounts.query" || value.kind === "teach.review") {
      base(value, ["id", "website", "source_generation", "expires_at_ms"]);
      uuid(value.id);
      origin(value.website);
      uuid(value.source_generation);
      count(value.expires_at_ms, 1);
      return value as unknown as HostedOwnerFrame;
    }
    if (value.kind === "release") {
      base(value, ["binding"]);
      parseExtensionFillBinding(value.binding);
      return value as unknown as HostedOwnerFrame;
    }
    if (value.kind !== "context") refused();
    base(value, [
      "connection",
      "receiver",
      "source",
      "requests",
      ...(Object.hasOwn(value, "receipts") ? ["receipts"] : []),
      ...(Object.hasOwn(value, "fill_allowance") ? ["fill_allowance"] : []),
    ]);
    handle(value.connection, "c");
    if (value.receiver !== null) receiver(value.receiver);
    if (value.source !== null) parseHostedSource(value.source);
    if (Object.hasOwn(value, "fill_allowance") && value.fill_allowance !== null)
      parseHostedFillAllowance(value.fill_allowance);
    if (!Array.isArray(value.requests) || value.requests.length > 128) refused();
    value.requests.forEach(intent);
    if (Object.hasOwn(value, "receipts")) {
      if (!Array.isArray(value.receipts) || value.receipts.length > 8) refused();
      for (const raw of value.receipts) {
        const receipt = parseHostedFillOutcome(raw);
        if (
          ![
            "filled",
            "refused",
            "input_unknown",
            "denied",
            "expired",
            "unavailable",
            "needs_account",
          ].includes(receipt.state)
        )
          refused();
      }
    }
    return value as unknown as HostedOwnerContext;
  });
}
export function parseHostedReceiverCommand(raw: unknown): HostedReceiverCommand {
  return guarded(() => {
    const value = envelope(raw);
    switch (value.kind) {
      case "receiver.hello":
        object(value, [
          "channel",
          "kind",
          "invitation",
          "offer",
          ...(Object.hasOwn(value, "version") ? ["version"] : []),
        ]);
        if (Object.hasOwn(value, "version")) {
          if (typeof value.version !== "string") refused();
          compareReceiverVersions(value.version, MIN_HOSTED_RECEIVER_VERSION);
        }
        if (
          typeof value.invitation !== "string" ||
          !/^e\.[0-9a-z]{22}\.[0-9a-z]{22}$/.test(value.invitation)
        )
          refused();
        parseExtensionReceiverOffer(value.offer);
        break;
      case "receiver.confirm":
        base(value, ["fingerprint"]);
        fingerprint(value.fingerprint);
        break;
      case "receiver.reply":
        base(value, ["id", "result"]);
        uuid(value.id);
        parseHostedReceiverResult(value.result);
        break;
      case "ping":
        base(value, []);
        break;
      default:
        refused();
    }
    return value as unknown as HostedReceiverCommand;
  });
}
export function parseHostedReceiverFrame(raw: unknown): HostedReceiverFrame {
  return guarded(() => {
    const value = envelope(raw);
    switch (value.kind) {
      case "receiver.context":
        base(value, ["connection", "receiver", "source"]);
        handle(value.connection, "c");
        receiver(value.receiver);
        if (value.source !== null) parseHostedSource(value.source);
        break;
      case "teach.resolve":
        base(value, [
          "id",
          "website",
          "expires_at_ms",
          "review_id",
          "approved",
          ...shareKeys(value),
        ]);
        uuid(value.id);
        uuid(value.review_id);
        origin(value.website);
        count(value.expires_at_ms, 1);
        if (typeof value.approved !== "boolean") refused();
        break;
      case "discover":
      case "teach":
        if (value.kind === "teach") {
          base(value, ["id", "website", "expires_at_ms", "point"]);
          parseHostedTeachingPoint(value.point);
        } else {
          base(value, [
            "id",
            "website",
            "expires_at_ms",
            ...(Object.hasOwn(value, "review_id") ? ["review_id"] : []),
          ]);
          if (Object.hasOwn(value, "review_id")) uuid(value.review_id);
        }
        uuid(value.id);
        origin(value.website);
        count(value.expires_at_ms, 1);
        break;
      case "prepare":
        base(value, [
          "id",
          "binding",
          "selection",
          ...(Object.hasOwn(value, "review_id") ? ["review_id"] : []),
        ]);
        if (Object.hasOwn(value, "review_id")) uuid(value.review_id);
        uuid(value.id);
        parseExtensionFillBinding(value.binding);
        parseFieldSelection(value.selection);
        break;
      case "deliver":
        base(value, [
          "id",
          "binding",
          "delivery",
          ...(Object.hasOwn(value, "cleanup") ? ["cleanup"] : []),
        ]);
        if (Object.hasOwn(value, "cleanup")) {
          const ticket = object(value.cleanup, ["token", "website", "expiresAt"]);
          uuid(ticket.token);
          const binding = parseExtensionFillBinding(value.binding);
          if (
            (origin(ticket.website) !== binding.target.origin &&
              !appleUsernameTarget(origin(ticket.website), binding.target, binding.fields)) ||
            count(ticket.expiresAt, 1) > binding.issued_at_ms + 86_405_000
          )
            refused();
        }
        uuid(value.id);
        parseExtensionFillBinding(value.binding);
        parseSignedExtensionDelivery(value.delivery);
        break;
      case "cleanup.manage": {
        base(value, ["cleanup", "expires_at_ms"]);
        const ticket = object(value.cleanup, ["token", "website", "expiresAt"]);
        uuid(ticket.token);
        origin(ticket.website);
        if (count(value.expires_at_ms, 1) > count(ticket.expiresAt, 1)) refused();
        break;
      }
      case "cleanup.wake":
      case "revoke":
      case "pong":
        base(value, []);
        break;
      default:
        refused();
    }
    return value as unknown as HostedReceiverFrame;
  });
}
