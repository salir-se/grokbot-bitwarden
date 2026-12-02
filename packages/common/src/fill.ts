import { hashBytes, metadataBytes, type RequestScope } from "./bootstrap.ts";
import type { ErrorCode } from "./errors.ts";
import { isCanonicalUuid, isValidPrefixedId } from "./ids.ts";
import { normalizeHttpsOrigin } from "./origin.ts";

/** Private metadata contract. Credential values and DOM selectors never cross this boundary. */
export type FillContext = RequestScope;
export interface FillTarget {
  tab_id: number;
  frame_id: number;
  document_id: string;
  origin: string;
}
export interface FillBinding {
  version: 1;
  purpose: "fill_intent";
  operation_id: string;
  previous_operation_id: string | null;
  context: FillContext;
  entry_id: string;
  protocol_request_id: string;
  expires_at_ms: number;
  target: FillTarget;
  submit: boolean;
}
export interface PreparedFillBody extends FillBinding {
  stage: "username" | "password" | "login";
  /** 1=username, 2=password; a numeric mask keeps signed metadata free of arbitrary arrays. */
  fields: 1 | 2 | 3;
}
export interface SignedPreparedFill {
  body: PreparedFillBody;
  signature: string;
}
export interface FillPermitBody {
  version: 1;
  purpose: "fill_permit";
  authority_id: string;
  enrollment_ref: string;
  generation: number;
  operation_id: string;
  intent_sha256: string;
  issued_at_ms: number;
  expires_at_ms: number;
}
export interface SignedFillPermit {
  body: FillPermitBody;
  signature: string;
}
export interface FillReceiptBody {
  version: 1;
  purpose: "fill_receipt";
  operation_id: string;
  intent_sha256: string;
  effect: "none" | "input";
  fields: 0 | 1 | 2 | 3;
  submission: "not_attempted" | "acknowledged" | "unknown";
  /** DOM cleanup evidence only; this does not assert process-wide heap erasure. */
  cleanup: "not_required" | "cleared" | "document_destroyed" | "unconfirmed";
  continuation: "none" | "password";
  error_code: ErrorCode | null;
}
export interface SignedFillReceipt {
  body: FillReceiptBody;
  signature: string;
}
export type FillWitnessStatus =
  | { state: "none" }
  | {
      state: "pending" | "finished";
      prepared: SignedPreparedFill;
      receipt: SignedFillReceipt | null;
    };
export interface PublicLoginFillResult {
  ok: true;
  submitted: boolean;
  fields_filled: Array<"username" | "password">;
}

function invalid(): never {
  throw new Error("FILL_CONTRACT_INVALID");
}

function exact(raw: unknown, fields: readonly string[]): Record<string, unknown> {
  if (
    !raw ||
    typeof raw !== "object" ||
    Array.isArray(raw) ||
    ![Object.prototype, null].includes(Object.getPrototypeOf(raw)) ||
    Object.keys(raw).length !== fields.length ||
    fields.some((key) => !Object.hasOwn(raw, key))
  )
    invalid();
  return raw as Record<string, unknown>;
}
function safeInteger(raw: unknown, minimum = 0): raw is number {
  return Number.isSafeInteger(raw) && (raw as number) >= minimum;
}
function identifier(raw: unknown, maximum = 128): raw is string {
  return typeof raw === "string" && raw.length <= maximum && /^[A-Za-z0-9_-]+$/.test(raw);
}
function digest(raw: unknown): raw is string {
  return typeof raw === "string" && /^[a-f0-9]{64}$/.test(raw);
}
export function parseFillTarget(raw: unknown): FillTarget {
  const value = exact(raw, ["tab_id", "frame_id", "document_id", "origin"]);
  const origin = typeof value.origin === "string" ? normalizeHttpsOrigin(value.origin) : null;
  if (
    !safeInteger(value.tab_id, 1) ||
    !safeInteger(value.frame_id) ||
    !identifier(value.document_id, 128) ||
    !origin?.ok ||
    origin.origin !== value.origin
  )
    invalid();
  return { ...value } as unknown as FillTarget;
}
function envelope(raw: unknown): { body: unknown; signature: string } {
  const value = exact(raw, ["body", "signature"]);
  try {
    if (
      typeof value.signature !== "string" ||
      !/^[A-Za-z0-9+/]{86}==$/.test(value.signature) ||
      atob(value.signature).length !== 64 ||
      btoa(atob(value.signature)) !== value.signature
    )
      invalid();
  } catch {
    invalid();
  }
  return { body: value.body, signature: value.signature as string };
}
function preparedBody(raw: unknown): PreparedFillBody {
  const value = exact(raw, [
    "version",
    "purpose",
    "operation_id",
    "previous_operation_id",
    "context",
    "entry_id",
    "protocol_request_id",
    "expires_at_ms",
    "target",
    "submit",
    "stage",
    "fields",
  ]);
  const context = exact(value.context, [
    "user_id",
    "connection_id",
    "conversation_id",
    "agent_id",
    "browser_id",
    "receiver_epoch",
  ]);
  const target = parseFillTarget(value.target);
  if (
    value.version !== 1 ||
    value.purpose !== "fill_intent" ||
    !isCanonicalUuid(value.operation_id) ||
    (value.previous_operation_id !== null && !isCanonicalUuid(value.previous_operation_id)) ||
    value.previous_operation_id === value.operation_id ||
    typeof value.entry_id !== "string" ||
    !isValidPrefixedId("grant", value.entry_id) ||
    !isCanonicalUuid(value.protocol_request_id) ||
    !safeInteger(value.expires_at_ms, 1) ||
    typeof value.submit !== "boolean" ||
    !identifier(context.user_id) ||
    typeof context.connection_id !== "string" ||
    !isValidPrefixedId("connection", context.connection_id) ||
    !identifier(context.conversation_id) ||
    !identifier(context.agent_id) ||
    !identifier(context.browser_id) ||
    !isCanonicalUuid(context.receiver_epoch) ||
    !(
      (value.stage === "username" && value.fields === 1) ||
      (value.stage === "password" && value.fields === 2) ||
      (value.stage === "login" && value.fields === 3)
    )
  )
    invalid();
  return {
    ...value,
    context: { ...context },
    target: { ...target },
  } as unknown as PreparedFillBody;
}

/** Shape validation only. Each caller must verify the signature against the enrolled signing key. */
export function parsePreparedFill(raw: unknown): SignedPreparedFill {
  const value = envelope(raw);
  return { body: preparedBody(value.body), signature: value.signature };
}
export function parseFillBinding(raw: unknown): FillBinding {
  const value = exact(raw, [
    "version",
    "purpose",
    "operation_id",
    "previous_operation_id",
    "context",
    "entry_id",
    "protocol_request_id",
    "expires_at_ms",
    "target",
    "submit",
  ]);
  const {
    stage: _stage,
    fields: _fields,
    ...binding
  } = preparedBody({ ...value, stage: "login", fields: 3 });
  return binding;
}
export function parseFillPermit(raw: unknown): SignedFillPermit {
  const value = envelope(raw);
  const body = exact(value.body, [
    "version",
    "purpose",
    "authority_id",
    "enrollment_ref",
    "generation",
    "operation_id",
    "intent_sha256",
    "issued_at_ms",
    "expires_at_ms",
  ]);
  if (
    body.version !== 1 ||
    body.purpose !== "fill_permit" ||
    !isCanonicalUuid(body.authority_id) ||
    !isCanonicalUuid(body.enrollment_ref) ||
    !safeInteger(body.generation, 1) ||
    !isCanonicalUuid(body.operation_id) ||
    !digest(body.intent_sha256) ||
    !safeInteger(body.issued_at_ms) ||
    !safeInteger(body.expires_at_ms) ||
    body.expires_at_ms <= body.issued_at_ms ||
    body.expires_at_ms - body.issued_at_ms > 5000
  )
    invalid();
  return {
    body: { ...body } as unknown as FillPermitBody,
    signature: value.signature,
  };
}

const FILL_ERRORS = new Set<ErrorCode>([
  "FEATURE_UNAVAILABLE",
  "CONNECTION_REVOKED",
  "HOST_MISMATCH",
  "INSECURE_ORIGIN",
  "GRANT_GONE",
  "GRANT_EXPIRED",
  "PAGE_NOT_ACTIVE",
  "UNSUPPORTED_PAGE",
  "NO_LOGIN_FORM",
  "FILL_FAILED",
  "SUBMISSION_UNKNOWN",
  "PROTOCOL_ERROR",
]);
function receiptBody(raw: unknown): FillReceiptBody {
  const body = exact(raw, [
    "version",
    "purpose",
    "operation_id",
    "intent_sha256",
    "effect",
    "fields",
    "submission",
    "cleanup",
    "continuation",
    "error_code",
  ]);
  if (
    body.version !== 1 ||
    body.purpose !== "fill_receipt" ||
    !isCanonicalUuid(body.operation_id) ||
    !digest(body.intent_sha256) ||
    !["none", "input"].includes(body.effect as string) ||
    ![0, 1, 2, 3].includes(body.fields as number) ||
    !["not_attempted", "acknowledged", "unknown"].includes(body.submission as string) ||
    !["not_required", "cleared", "document_destroyed", "unconfirmed"].includes(
      body.cleanup as string,
    ) ||
    !["none", "password"].includes(body.continuation as string) ||
    (body.error_code !== null && !FILL_ERRORS.has(body.error_code as ErrorCode)) ||
    (body.effect === "none" &&
      (body.fields !== 0 ||
        body.submission !== "not_attempted" ||
        body.cleanup !== "not_required" ||
        body.error_code === null)) ||
    (body.effect === "input" && (body.fields === 0 || body.cleanup === "not_required")) ||
    (body.submission === "unknown") !== (body.error_code === "SUBMISSION_UNKNOWN") ||
    (body.cleanup === "unconfirmed" && body.error_code === null) ||
    (body.continuation === "password" &&
      (body.fields !== 1 ||
        body.submission !== "acknowledged" ||
        !["cleared", "document_destroyed"].includes(body.cleanup as string) ||
        body.error_code !== null))
  )
    invalid();
  return { ...body } as unknown as FillReceiptBody;
}
export function parseFillReceipt(raw: unknown): SignedFillReceipt {
  const value = envelope(raw);
  return { body: receiptBody(value.body), signature: value.signature };
}
export function fillIntentDigest(raw: unknown): string {
  return hashBytes(metadataBytes(preparedBody(raw)));
}
export function publicFillResult(raw: unknown): PublicLoginFillResult {
  const value = receiptBody(raw);
  if (
    value.error_code !== null ||
    value.submission === "unknown" ||
    value.cleanup === "unconfirmed"
  )
    invalid();
  return {
    ok: true,
    submitted: value.submission === "acknowledged",
    fields_filled: [
      ...(value.fields & 1 ? ["username" as const] : []),
      ...(value.fields & 2 ? ["password" as const] : []),
    ],
  };
}
