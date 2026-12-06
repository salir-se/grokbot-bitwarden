import {
  ALLOWANCE_DURATION_NAMES,
  type AllowanceDuration,
  approvalModeOf,
  decideApproval,
  DEFAULT_APPROVAL_POLICY,
  endAllOnDisconnect,
  grantTimedAllowance,
  grantUntilDisconnect,
  mergeApprovalPolicies,
  stopAllowance,
} from "@salir/gbb-common";
import {
  HOSTED_CHANNEL,
  HOSTED_MAX_FRAME_BYTES,
  HOSTED_RECEIVER_PATH,
  type HostedDeliveryPort,
  type HostedEnrollmentGrant,
  type HostedFillAllowance,
  type HostedFillCommand,
  isCanonicalUuid,
  parseFieldSelection,
  parseHostedEnrollmentGrant,
  parseHostedOwnerCommand,
} from "@salir/gbb-common/browser";
import { renderSVG } from "uqr";

import { HostedDeliveryHub } from "./hosted-delivery.ts";
import { notificationAsset, resumePage } from "./notification-assets.ts";
import { ACCESS_PAGE_HEADERS, accessPage, noticePage, pairingAsset } from "./pairing-page.ts";
import {
  createPushPort,
  type PairingPushPort,
  parsePushSubscription,
  type PushDeliverySummary,
  type PushEnv,
  type PushOutcome,
  type PushSubscription,
} from "./push.ts";

/**
 * Anonymous access page sessions behind `/pair/...` (ADR-032).
 *
 * One `PairingRoom` holds every pairing link and page address of a deployment. A pairing link
 * lives three minutes unopened and, once opened, redirects to one page address for a short
 * grace period only; the page address is a bearer secret. The room is kept by a Durable
 * Object, which hibernates between page polls instead of running timers.
 */

export const BOOTSTRAP_TTL_MS = 180_000;
export const CLAIMED_LINK_GRACE_MS = 300_000;
export const HANDOFF_TTL_MS = 30_000;
export const INITIAL_PAIRING_TTL_MS = 600_000;
export const MAX_ADMITTED_BROWSERS = 16;
export const IDLE_SESSION_TTL_MS = 86_400_000;
export const PAIRING_NAMESPACE_NAME = "access-pages";
export const RATE_WINDOW_MS = 60_000;
export const MAX_BOOTSTRAPS_PER_CLIENT_MINUTE = 20;
export const MAX_LIVE_BOOTSTRAPS = 500;
export const PAIRING_ORIGIN = "https://gbb.salir.one";
/** Carries the caller address Cloudflare reports from the Worker to the room. */
export const PAIRING_CLIENT_HEADER = "x-pairing-client";
/**
 * Marks a request the Worker itself sends to the room's internal command paths. The Worker
 * strips this header from every public pairing request, so a client can never issue an
 * internal command; only the deployed Worker, which already knows the room, may send one.
 */
export const PAIRING_INTERNAL_HEADER = "x-pairing-internal";

/**
 * The access lifecycle of one page session. `opened` is the page as served today;
 * `unlocked` means the page reported that Bitwarden is unlocked in this browser;
 * `awaiting_confirmation` means the owner approved one fresh code; `active` means Grok Bot
 * confirmed that code. `active` becomes `suspended` while no copy of the page is open and
 * returns to `active` only after a fresh unlock report. Every state becomes `revoked`
 * on Disconnect, for good.
 */
export type PairingSessionState =
  "opened" | "unlocked" | "awaiting_confirmation" | "active" | "suspended" | "revoked";

export const CONFIRMATION_TTL_MS = 120_000;
export const MAX_CONFIRMATION_ATTEMPTS = 5;
/** A pending login request waits exactly three minutes for the owner's decision. */
export const REQUEST_TTL_MS = 180_000;
/** At most three requests may wait for the owner at once. */
export const MAX_PENDING_LOGIN_REQUESTS = 3;
/** At most twenty requests may be created per rolling hour per session. */
export const MAX_LOGIN_REQUESTS_PER_HOUR = 20;
export const RATE_HOUR_MS = 3_600_000;

/** The life of one login request: it is decided by the owner or by an active allowance. */
export type LoginRequestState = "pending" | "auto_approved" | "approved" | "denied" | "expired";

export const LOGIN_REQUEST_STATES: ReadonlySet<string> = new Set<LoginRequestState>([
  "pending",
  "auto_approved",
  "approved",
  "denied",
  "expired",
]);

/**
 * Everything a login request ever exposes — to the page and to a tool. A request records
 * the owner's decision and nothing else: no credential is looked up, released, or
 * delivered, and no result ever implies that anyone signed in anywhere.
 */
export interface LoginRequestView {
  readonly id: string;
  readonly website: string;
  readonly reason: string;
  readonly state: LoginRequestState;
}

/** The room's own record adds exactly the two times the page's countdowns need. */
interface LoginRequestRecord extends LoginRequestView {
  readonly hosted?: true;
  /** Pending ages to expired in place; the other states are final. */
  state: LoginRequestState;
  readonly createdAt: number;
  readonly expiresAt: number;
}

/** Why a login-request command failed; `not_active` carries the session's state alone. */
export type LoginRequestPortError =
  "not_found" | "not_active" | "limited" | "invalid_website" | "invalid_reason";

/** How Grok Bot's side of the binding reaches the room: confirm, read the state, and ask for a login. */
export interface PairingSessionPort {
  readonly hosted?: HostedDeliveryPort;
  confirm(input: { readonly connection: string; readonly code: string }): Promise<{
    readonly bound: boolean;
  }>;
  status(connection: string): Promise<{ readonly state: PairingSessionState | "unknown" }>;
  requestLogin(input: {
    readonly connection: string;
    readonly website: string;
    readonly reason?: string;
  }): Promise<
    | { readonly ok: true; readonly request: LoginRequestView }
    | {
        readonly ok: false;
        readonly error: LoginRequestPortError;
        readonly state?: PairingSessionState;
      }
  >;
  requestResult(input: { readonly connection: string; readonly requestId: string }): Promise<
    | { readonly ok: true; readonly request: LoginRequestView }
    | {
        readonly ok: false;
        readonly error: LoginRequestPortError;
        readonly state?: PairingSessionState;
      }
  >;
}

export interface PairingAttemptView {
  readonly pageUrl: string;
  readonly qrSvgUrl: string;
  readonly expiresAt: string;
  readonly ttlSeconds: number;
  readonly connection: string;
}

interface BootstrapRecord {
  expiresAt: number;
  claimedAt: number | null;
  sessionId: string | null;
  connection: string;
}

interface SessionRecord {
  handoffCode: string;
  handoffExpiresAt: number;
  lastSeenAt: number;
  pairingDeadlineAt: number | null;
  terminalReason: "pairing_expired" | null;
  browserHashes: string[];
  state: PairingSessionState;
  connectionHandle: string;
  accountLabel: string;
  accountRevision?: number;
  enrollmentGrant?: HostedEnrollmentGrant | null;
  confirmationCodeHash: string;
  confirmationId: string;
  confirmationExpiresAt: number;
  wrongAttempts: number;
  boundAt: number | null;
  /** The owner's approval policy as plain JSON; corrupt values fail closed to ask every time. */
  policy: unknown;
  fillPolicyVersion?: 1;
  fillPolicyRevision?: number | null;
  /** The newest requests first, at most the hourly limit, each exactly the record shape. */
  requests: LoginRequestRecord[];
  notificationSubscriptions: NotificationSubscription[];
  notificationIntents: NotificationIntent[];
}

interface NotificationSubscription {
  browserHash: string;
  accountRevision: number;
  subscription: PushSubscription;
}

interface NotificationIntent {
  hash: string;
  requestId: string;
  accountRevision: number;
}

interface ClientWindow {
  since: number;
  count: number;
}

interface RoomState {
  bootstraps: Record<string, BootstrapRecord>;
  sessions: Record<string, SessionRecord>;
  windows: Record<string, ClientWindow>;
}

/** The part of a hibernating WebSocket the room relies on. */
export interface PairingSocket {
  readonly readyState: number;
  send(data: string): void;
  close(code?: number, reason?: string): void;
  serializeAttachment(attachment: unknown): void;
  deserializeAttachment(): unknown;
}

/** The part of Durable Object storage the room relies on. */
export interface PairingStorage {
  get(key: string): Promise<unknown>;
  put(key: string, value: unknown): Promise<void>;
  delete(key: string): Promise<void>;
  getAlarm(): Promise<number | null>;
  setAlarm(time: number): Promise<void>;
  deleteAlarm(): Promise<void>;
}

/** Where the room keeps its state and finds its live page sockets. */
export interface PairingRuntime {
  readonly storage: PairingStorage;
  sockets(): readonly PairingSocket[];
  accept(socket: PairingSocket): void;
  waitUntil?(task: Promise<unknown>): void;
}

export interface PairingRoomOptions {
  readonly hosted?: boolean;
  readonly push?: PairingPushPort;
  readonly random?: (size: number) => Uint8Array;
  readonly now?: () => number;
  /** Exists only in the Cloudflare runtime; tests supply their own pair. */
  readonly webSocketPair?: () => { 0: PairingSocket; 1: PairingSocket };
}

const TOKEN_RE = /^[A-Za-z0-9_-]{16,128}$/;
const OPAQUE_TOKEN_RE = /^[A-Za-z0-9_-]{22}$/;
const CLIENT_ADDRESS_RE = /^[0-9a-f:.]{3,64}$/i;
const STORAGE_KEY = "room";
const BROWSER_COOKIE_PREFIX = "__Host-gbb-browser-";
/** Twenty-two characters carry 132 bits, so a link or page address cannot be guessed. */
const TOKEN_CHARS = 22;
const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
/**
 * The connection handle alphabet keeps lowercase letters and digits only, so a handle can
 * never collide with the redaction scanner's dash-shaped rendezvous pattern and can never
 * be mistaken for a page address, which draws from a different alphabet.
 */
const HANDLE_ALPHABET = "0123456789abcdefghijklmnopqrstuvwxyz";
const HANDLE_RE = /^c\.[0-9a-z]{22}$/;
/** A display label is plain short text the page provides; it never holds keys or tokens. */
const ACCOUNT_LABEL_RE = /^(?!$)[^\x00-\x1f\x7f]{1,80}$/;
/** Six digits, or the same six digits as the page displays them: two groups of three with a dash. */
const CONFIRMATION_CODE_RE = /^[0-9]{3}-?[0-9]{3}$/;
/** A request handle is as unguessable as the page address; guessing learns nothing. */
const REQUEST_ID_RE = /^r\.[A-Za-z0-9_-]{22}$/;
/** A login names an https origin only: no user info, path, query, or fragment. */
const WEBSITE_MAX_LENGTH = 2048;
const REASON_MAX_LENGTH = 200;

const BOOTSTRAP_PAGE = /^\/pair\/(b\.[A-Za-z0-9_-]{16,128})$/;
const BOOTSTRAP_CODE = /^\/pair\/(b\.[A-Za-z0-9_-]{16,128})\/qr\.svg$/;
const JOIN_PAGE = /^\/pair\/join\/([A-Za-z0-9_-]{16,128})$/;
const JOIN_CODE = /^\/pair\/qr\/join\/([A-Za-z0-9_-]{16,128})\.svg$/;
const SESSION_PAGE = /^\/pair\/(s\.[A-Za-z0-9_-]{16,128})$/;
const SESSION_SOCKET = /^\/pair\/(s\.[A-Za-z0-9_-]{16,128})\/ws$/;
const INTERNAL_CONFIRM = "/pair/internal/confirm";
const INTERNAL_STATUS = "/pair/internal/status";
/** The Worker's internal commands for login requests; a public request can never carry the header. */
const INTERNAL_REQUEST_LOGIN = "/pair/internal/request-login";
const INTERNAL_REQUEST_RESULT = "/pair/internal/request-result";

const SESSION_STATES: ReadonlySet<string> = new Set<PairingSessionState>([
  "opened",
  "unlocked",
  "awaiting_confirmation",
  "active",
  "suspended",
  "revoked",
]);

/** The states a status reply may name; anything else is reported as unknown. */
export const PAIRING_SESSION_STATES: ReadonlySet<string> = SESSION_STATES;

const PLAIN_HEADERS: Readonly<Record<string, string>> = {
  "cache-control": "no-store",
  "content-type": "text/plain; charset=utf-8",
  "referrer-policy": "no-referrer",
  "x-content-type-options": "nosniff",
};

const LINK_NOT_VALID = "This page link is not valid";
const ASK_FOR_NEW_LINK = "Ask Grok Bot for a new pairing link.";
const DISCONNECTED_HEADING = "This access page was disconnected";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function exactFields(value: unknown, fields: string[]): value is Record<string, unknown> {
  return (
    isRecord(value) &&
    Object.keys(value).length === fields.length &&
    Object.keys(value).every((key) => fields.includes(key))
  );
}

export async function notificationBody(request: Request, maxBytes = 4096): Promise<unknown> {
  if (
    request.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() !==
      "application/json" ||
    !request.body
  )
    return null;
  const reader = request.body.getReader();
  try {
    const chunks: Uint8Array[] = [];
    let length = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > maxBytes) {
        void reader.cancel().catch(() => {});
        return null;
      }
      chunks.push(value);
    }
    const bytes = new Uint8Array(length);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.length;
    }
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch {
    return null;
  } finally {
    reader.releaseLock();
  }
}

function privateJson(value: unknown, status = 200): Response {
  return Response.json(value, {
    status,
    headers: {
      "cache-control": "no-store",
      "referrer-policy": "no-referrer",
      "x-content-type-options": "nosniff",
    },
  });
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

/**
 * The https origin a request may name: no user info, no path, query, or fragment; the
 * stored value is the normalized origin. Anything else is refused before it is stored.
 */
function parseWebsite(value: unknown): string | null {
  if (typeof value !== "string" || value.length === 0 || value.length > WEBSITE_MAX_LENGTH) {
    return null;
  }
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (
    url.protocol !== "https:" ||
    url.username !== "" ||
    url.password !== "" ||
    url.search !== "" ||
    url.hash !== "" ||
    (url.pathname !== "/" && url.pathname !== "") ||
    url.hostname === ""
  ) {
    return null;
  }
  return url.origin;
}

/** Control characters never reach a request; after removal the reason stays bounded. */
function parseReason(value: unknown): string | null {
  if (typeof value !== "string" || value.length > REASON_MAX_LENGTH + REASON_MAX_LENGTH) {
    return null;
  }
  const cleaned = value.replaceAll(/[\u0000-\u001f\u007f]/g, "");
  return cleaned.length <= REASON_MAX_LENGTH ? cleaned : null;
}

/** Only a record of the exact shape, with exactly one lifetime, is ever kept. */
function isLoginRequestRecord(value: unknown): value is LoginRequestRecord {
  if (!isRecord(value)) return false;
  const keys = Object.keys(value).sort();
  const expected = [
    "createdAt",
    "expiresAt",
    "id",
    "reason",
    "state",
    "website",
    ...(value.hosted === true ? ["hosted"] : []),
  ].sort();
  if (keys.length !== expected.length || expected.some((key) => !keys.includes(key))) return false;
  return (
    typeof value.id === "string" &&
    REQUEST_ID_RE.test(value.id) &&
    parseWebsite(value.website) === value.website &&
    typeof value.reason === "string" &&
    value.reason.length <= REASON_MAX_LENGTH &&
    !/[\u0000-\u001f\u007f]/.test(value.reason) &&
    typeof value.state === "string" &&
    LOGIN_REQUEST_STATES.has(value.state) &&
    isFiniteNumber(value.createdAt) &&
    isFiniteNumber(value.expiresAt) &&
    value.expiresAt - value.createdAt === REQUEST_TTL_MS
  );
}

/** A pending request past its window reads, and is stored, as expired. */
function sweepRequests(session: SessionRecord, now: number): boolean {
  let changed = false;
  for (const request of session.requests) {
    if (request.state === "pending" && now >= request.expiresAt) {
      request.state = "expired";
      changed = true;
    }
  }
  return changed;
}

function requestView(record: LoginRequestRecord): LoginRequestView {
  return { id: record.id, website: record.website, reason: record.reason, state: record.state };
}

/** The rolling-hour count needs only the newest requests: at most twenty exist per hour. */
function pruneRequests(session: SessionRecord): void {
  if (session.requests.length > MAX_LOGIN_REQUESTS_PER_HOUR) {
    session.requests = session.requests.slice(0, MAX_LOGIN_REQUESTS_PER_HOUR);
  }
  session.notificationIntents = session.notificationIntents.filter((intent) =>
    session.requests.some((request) => request.id === intent.requestId),
  );
}

function emptyState(): RoomState {
  return { bootstraps: {}, sessions: {}, windows: {} };
}

/** Only well-formed stored records are kept, so a damaged store cannot crash the object. */
function readState(value: unknown): RoomState {
  const state = emptyState();
  if (!isRecord(value)) return state;

  for (const [token, raw] of Object.entries(isRecord(value.bootstraps) ? value.bootstraps : {})) {
    if (!token.startsWith("b.") || !isRecord(raw) || !isFiniteNumber(raw.expiresAt)) continue;
    const claimedAt = isFiniteNumber(raw.claimedAt) ? raw.claimedAt : null;
    const sessionId =
      typeof raw.sessionId === "string" && raw.sessionId.startsWith("s.") ? raw.sessionId : null;
    if ((claimedAt === null) !== (sessionId === null)) continue;
    state.bootstraps[token] = {
      expiresAt: raw.expiresAt,
      claimedAt,
      sessionId,
      connection:
        typeof raw.connection === "string" && HANDLE_RE.test(raw.connection) ? raw.connection : "",
    };
  }

  for (const [sessionId, raw] of Object.entries(isRecord(value.sessions) ? value.sessions : {})) {
    if (
      !sessionId.startsWith("s.") ||
      !isRecord(raw) ||
      !isFiniteNumber(raw.handoffExpiresAt) ||
      !isFiniteNumber(raw.lastSeenAt) ||
      (raw.accountRevision !== undefined &&
        (typeof raw.accountRevision !== "number" ||
          !Number.isSafeInteger(raw.accountRevision) ||
          raw.accountRevision < 0))
    ) {
      continue;
    }
    const recordedState = typeof raw.state === "string" ? raw.state : "opened";
    const restoredState = PAIRING_SESSION_STATES.has(recordedState as PairingSessionState)
      ? (recordedState as PairingSessionState)
      : "opened";
    const restoredBoundAt = isFiniteNumber(raw.boundAt) ? raw.boundAt : null;
    const completedBinding =
      (restoredState === "active" || restoredState === "suspended") && restoredBoundAt !== null;
    const originalClaim = Object.values(state.bootstraps).find(
      (entry) => entry.sessionId === sessionId,
    )?.claimedAt;
    const recordedDeadline =
      (restoredState === "revoked" || completedBinding) && raw.pairingDeadlineAt === null
        ? null
        : isFiniteNumber(raw.pairingDeadlineAt) && raw.pairingDeadlineAt >= 0
          ? raw.pairingDeadlineAt
          : typeof originalClaim === "number"
            ? originalClaim + INITIAL_PAIRING_TTL_MS
            : 0;
    state.sessions[sessionId] = {
      handoffCode:
        typeof raw.handoffCode === "string" && TOKEN_RE.test(raw.handoffCode)
          ? raw.handoffCode
          : "",
      handoffExpiresAt: raw.handoffExpiresAt,
      lastSeenAt: raw.lastSeenAt,
      pairingDeadlineAt: recordedDeadline,
      terminalReason: raw.terminalReason === "pairing_expired" ? "pairing_expired" : null,
      browserHashes:
        Array.isArray(raw.browserHashes) &&
        raw.browserHashes.length <= MAX_ADMITTED_BROWSERS &&
        raw.browserHashes.every((hash) => typeof hash === "string" && /^[0-9a-f]{64}$/.test(hash))
          ? [...raw.browserHashes]
          : [],
      state: restoredState,
      connectionHandle:
        typeof raw.connectionHandle === "string" && HANDLE_RE.test(raw.connectionHandle)
          ? raw.connectionHandle
          : "",
      accountRevision: raw.accountRevision === undefined ? 0 : (raw.accountRevision as number),
      accountLabel:
        typeof raw.accountLabel === "string" && ACCOUNT_LABEL_RE.test(raw.accountLabel)
          ? raw.accountLabel
          : "",
      confirmationCodeHash:
        typeof raw.confirmationCodeHash === "string" &&
        /^[0-9a-f]{64}$/.test(raw.confirmationCodeHash)
          ? raw.confirmationCodeHash
          : "",
      confirmationId:
        typeof raw.confirmationId === "string" && OPAQUE_TOKEN_RE.test(raw.confirmationId)
          ? raw.confirmationId
          : "",
      confirmationExpiresAt: isFiniteNumber(raw.confirmationExpiresAt)
        ? raw.confirmationExpiresAt
        : 0,
      wrongAttempts:
        isFiniteNumber(raw.wrongAttempts) && raw.wrongAttempts >= 0
          ? Math.floor(raw.wrongAttempts)
          : 0,
      boundAt: completedBinding ? restoredBoundAt : null,
      // A stored policy is kept only when the approval module accepts its shape; anything
      // else fails closed to ask every time.
      policy:
        isRecord(raw.policy) && decideApproval(raw.policy, { nowMs: 0 }).reason !== "invalid_policy"
          ? raw.policy
          : DEFAULT_APPROVAL_POLICY,
      requests: Array.isArray(raw.requests)
        ? raw.requests
            .flatMap((entry) => (isLoginRequestRecord(entry) ? [entry] : []))
            .slice(0, MAX_LOGIN_REQUESTS_PER_HOUR)
        : [],
      notificationSubscriptions: [],
      notificationIntents: [],
    };
    const restored = state.sessions[sessionId]!;
    if (raw.fillPolicyVersion === 1) {
      restored.fillPolicyVersion = 1;
      restored.fillPolicyRevision =
        typeof raw.fillPolicyRevision === "number" &&
        Number.isSafeInteger(raw.fillPolicyRevision) &&
        raw.fillPolicyRevision >= 0
          ? raw.fillPolicyRevision
          : null;
    }
    restored.enrollmentGrant = null;
    try {
      const grant = parseHostedEnrollmentGrant(raw.enrollmentGrant);
      if (
        completedBinding &&
        grant.connection === restored.connectionHandle &&
        grant.account_revision === restored.accountRevision &&
        grant.issued_at_ms === restored.boundAt
      )
        restored.enrollmentGrant = grant;
    } catch {
      /* Legacy bindings cannot enroll a new receiver without another code. */
    }
    if (restored.boundAt !== null && ["active", "suspended"].includes(restored.state)) {
      const subscriptions = raw.notificationSubscriptions;
      if (Array.isArray(subscriptions) && subscriptions.length <= MAX_ADMITTED_BROWSERS) {
        const parsed = subscriptions.map((entry) => {
          if (
            !exactFields(entry, ["browserHash", "accountRevision", "subscription"]) ||
            typeof entry.browserHash !== "string" ||
            !restored.browserHashes.includes(entry.browserHash) ||
            entry.accountRevision !== (restored.accountRevision ?? 0)
          )
            return null;
          const subscription = parsePushSubscription(entry.subscription);
          return subscription
            ? {
                browserHash: entry.browserHash,
                accountRevision: entry.accountRevision as number,
                subscription,
              }
            : null;
        });
        if (
          parsed.every((entry) => entry !== null) &&
          new Set(parsed.map((entry) => entry.browserHash)).size === parsed.length
        )
          restored.notificationSubscriptions = parsed;
      }
      const intents = raw.notificationIntents;
      if (
        Array.isArray(intents) &&
        intents.length <= MAX_LOGIN_REQUESTS_PER_HOUR &&
        intents.every(
          (entry) =>
            exactFields(entry, ["hash", "requestId", "accountRevision"]) &&
            typeof entry.hash === "string" &&
            /^[0-9a-f]{64}$/.test(entry.hash) &&
            entry.accountRevision === (restored.accountRevision ?? 0) &&
            restored.requests.some((request) => request.id === entry.requestId),
        )
      )
        restored.notificationIntents = intents.map((entry) => ({
          hash: entry.hash,
          requestId: entry.requestId,
          accountRevision: entry.accountRevision,
        }));
    }
  }

  for (const [client, raw] of Object.entries(isRecord(value.windows) ? value.windows : {})) {
    if (client.length > 80 || !isRecord(raw) || !isFiniteNumber(raw.since)) continue;
    state.windows[client] = {
      since: raw.since,
      count: isFiniteNumber(raw.count) ? raw.count : 0,
    };
  }

  return state;
}

function token(random: (size: number) => Uint8Array, alphabet = ALPHABET): string {
  let text = "";
  for (const byte of random(TOKEN_CHARS)) text += alphabet[byte % alphabet.length]!;
  return text;
}

/** The opaque connection handle Grok Bot's side uses to refer to this pairing connection. */
function connectionHandle(random: (size: number) => Uint8Array): string {
  return `c.${token(random, HANDLE_ALPHABET)}`;
}

async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

function browserCookieName(sessionId: string): string {
  return BROWSER_COOKIE_PREFIX + sessionId.slice(2);
}

function browserCookie(request: Request, sessionId: string): string | null {
  const name = browserCookieName(sessionId);
  const values = (request.headers.get("cookie") ?? "")
    .split(";")
    .map((part) => part.trim())
    .filter((part) => part.startsWith(name + "="))
    .map((part) => part.slice(name.length + 1));
  return values.length === 1 && /^[A-Za-z0-9_-]{22}$/.test(values[0]!) ? values[0]! : null;
}

/** Compares two equal-length hex strings without leaking the position of the first mismatch. */
function sameDigest(left: string, right: string): boolean {
  if (left.length !== right.length) return false;
  let difference = 0;
  for (let index = 0; index < left.length; index += 1) {
    difference |= left.charCodeAt(index) ^ right.charCodeAt(index);
  }
  return difference === 0;
}

function confirmationCode(random: (size: number) => Uint8Array): string {
  let code = "";
  for (const byte of random(6)) code += String(byte % 10);
  return code;
}

type PageMessage =
  | { readonly type: "poll" }
  | { readonly type: "unlocked"; readonly label: string }
  | { readonly type: "bind" }
  | { readonly type: "disconnect" }
  | { readonly type: "account.disconnect" }
  | {
      readonly type: "policy.set";
      readonly mode: "allow_all_timed";
      readonly duration: AllowanceDuration;
    }
  | { readonly type: "policy.set"; readonly mode: "allow_all_until_disconnect" }
  | { readonly type: "policy.stop" }
  | { readonly type: "policy.sync"; readonly policy: unknown }
  | {
      readonly type: "request.decide";
      readonly id: string;
      readonly decision: "approve" | "denied";
    }
  | { readonly type: "lock" };

/** Only exactly-shaped messages count; everything else changes nothing. */
function parsePageMessage(value: unknown): PageMessage | null {
  if (!isRecord(value) || typeof value.type !== "string") return null;

  if (value.type === "poll") {
    return Object.keys(value).length === 1 ? { type: "poll" } : null;
  }
  if (
    value.type === "bind" ||
    value.type === "disconnect" ||
    value.type === "account.disconnect" ||
    value.type === "lock"
  ) {
    return Object.keys(value).length === 1 ? { type: value.type } : null;
  }
  if (value.type === "unlocked") {
    const account = value.account;
    if (
      Object.keys(value).length !== 2 ||
      !isRecord(account) ||
      Object.keys(account).length !== 1
    ) {
      return null;
    }
    const label = account.label;
    if (typeof label !== "string" || !ACCOUNT_LABEL_RE.test(label)) return null;
    return { type: "unlocked", label };
  }
  if (value.type === "policy.set") {
    if (value.mode === "allow_all_timed") {
      if (
        Object.keys(value).length !== 3 ||
        !ALLOWANCE_DURATION_NAMES.includes(value.duration as AllowanceDuration)
      ) {
        return null;
      }
      return {
        type: "policy.set",
        mode: "allow_all_timed",
        duration: value.duration as AllowanceDuration,
      };
    }
    if (value.mode === "allow_all_until_disconnect") {
      return Object.keys(value).length === 2
        ? { type: "policy.set", mode: "allow_all_until_disconnect" }
        : null;
    }
    return null;
  }
  if (value.type === "policy.stop") {
    return Object.keys(value).length === 1 ? { type: "policy.stop" } : null;
  }
  if (value.type === "policy.sync") {
    return Object.keys(value).length === 2 && isRecord(value.policy)
      ? { type: "policy.sync", policy: value.policy }
      : null;
  }
  if (value.type === "request.decide") {
    if (
      Object.keys(value).length !== 3 ||
      typeof value.id !== "string" ||
      !REQUEST_ID_RE.test(value.id) ||
      (value.decision !== "approve" && value.decision !== "denied")
    ) {
      return null;
    }
    return { type: "request.decide", id: value.id, decision: value.decision };
  }
  return null;
}

/** The Worker copies Cloudflare's view of the caller here; requests without one share a bucket. */
function clientKey(request: Request): string {
  const address = request.headers.get(PAIRING_CLIENT_HEADER)?.trim() ?? "";
  return address && CLIENT_ADDRESS_RE.test(address) ? address.toLowerCase() : "local";
}

function plainText(
  status: number,
  text: string,
  extra: Readonly<Record<string, string>> = {},
): Response {
  return new Response(text, { status, headers: { ...PLAIN_HEADERS, ...extra } });
}

function svg(image: string): Response {
  return new Response(image, {
    status: 200,
    headers: { ...ACCESS_PAGE_HEADERS, "content-type": "image/svg+xml" },
  });
}

export class PairingRoom {
  #state: RoomState = emptyState();
  #loading: Promise<void> | null = null;
  readonly #runtime: PairingRuntime;
  readonly #random: (size: number) => Uint8Array;
  readonly #now: () => number;
  readonly #webSocketPair: () => { 0: PairingSocket; 1: PairingSocket };
  readonly #push: PairingPushPort | null;
  readonly #hosted: HostedDeliveryHub | null;
  readonly #pendingFillPolicies = new Map<SessionRecord, number>();
  readonly #pendingEnrollment = new Map<SessionRecord, HostedEnrollmentGrant>();
  /**
   * The code a page currently displays, kept only while this object is warm so the state
   * message can show it to the page's own sockets. Storage keeps only the hash.
   */
  readonly #displayCodes = new Map<string, { code: string; expiresAt: number }>();

  constructor(runtime: PairingRuntime, options: PairingRoomOptions = {}) {
    this.#runtime = runtime;
    this.#random = options.random ?? ((size) => crypto.getRandomValues(new Uint8Array(size)));
    this.#now = options.now ?? Date.now;
    this.#webSocketPair = options.webSocketPair ?? (() => new WebSocketPair());
    this.#push = options.push ?? null;
    this.#hosted = options.hosted
      ? new HostedDeliveryHub(
          runtime,
          {
            owner: (socket) => {
              const id = this.#attachment(socket),
                session = id ? this.#state.sessions[id] : undefined;
              if (
                !session ||
                socket.readyState !== 1 ||
                !this.#socketAdmitted(socket, session) ||
                !this.#liveSession(id!, this.#now())
              )
                return null;
              return {
                connection: session.connectionHandle,
                accountRevision: session.accountRevision ?? 0,
                bound: this.#bound(session),
                unlocked: this.#socketUnlocked(socket, session),
              };
            },
            connection: (connection) => {
              const session = this.#sessionOf(connection);
              if (!session) return null;
              const id = Object.keys(this.#state.sessions).find(
                (id) => this.#state.sessions[id] === session,
              );
              if (!id || !this.#liveSession(id, this.#now())) return null;
              return { accountRevision: session.accountRevision ?? 0, bound: this.#bound(session) };
            },
            enrollment: (connection) => {
              const session = this.#sessionOf(connection);
              return session && !this.#pendingEnrollment.has(session)
                ? (session.enrollmentGrant ?? null)
                : null;
            },
            owners: (connection) => {
              const session = this.#sessionOf(connection);
              if (!session) return [];
              return this.#runtime
                .sockets()
                .filter(
                  (socket) =>
                    socket.readyState === 1 &&
                    this.#attachment(socket) !== null &&
                    this.#state.sessions[this.#attachment(socket)!] === session &&
                    this.#socketAdmitted(socket, session),
                );
            },
            allowance: (connection) => {
              const session = this.#sessionOf(connection);
              return session ? this.#fillAllowance(session) : null;
            },
            createRequest: async (connection, website, reason, allowanceRevision) => {
              const result = await this.#requestLogin(
                connection,
                website,
                reason,
                true,
                allowanceRevision,
              );
              if (!("request" in result)) return null;
              const record = this.#sessionOf(connection)?.requests.find(
                (record) => record.id === result.request.id,
              );
              return record ? { id: record.id, expires_at_ms: record.expiresAt } : null;
            },
            automateRequest: async (connection, id, allowanceRevision) => {
              const session = this.#sessionOf(connection);
              const record = session?.requests.find((record) => record.id === id);
              if (
                !session ||
                !record?.hosted ||
                record.state !== "pending" ||
                this.#fillAllowance(session)?.revision !== allowanceRevision ||
                this.#now() >= record.expiresAt ||
                session.state !== "active"
              )
                return;
              record.state = "auto_approved";
              await this.#save();
              const sessionId = Object.keys(this.#state.sessions).find(
                (id) => this.#state.sessions[id] === session,
              );
              if (sessionId) {
                this.#broadcast(sessionId, this.#now());
                await this.#notify(sessionId, session, record, session.accountRevision ?? 0);
              }
            },
            decideRequest: async (connection, id, decision) => {
              const session = this.#sessionOf(connection),
                record = session?.requests.find((record) => record.id === id);
              if (
                !session ||
                !record ||
                record.state !== "pending" ||
                this.#now() >= record.expiresAt
              )
                return;
              record.state = decision === "approve" ? "approved" : "denied";
              await this.#save();
              const sessionId = Object.keys(this.#state.sessions).find(
                (id) => this.#state.sessions[id] === session,
              );
              if (sessionId) this.#broadcast(sessionId, this.#now());
            },
          },
          this.#now,
          this.#random,
        )
      : null;
  }

  /** Every request enforces terminal pairing expiry; growth and alarms also remove idle records. */
  async handle(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const path = url.pathname;
    if (url.search.length > 0) return plainText(400, "Query parameters are not allowed.");
    const notification = notificationAsset(path);
    if (notification)
      return request.method === "GET" ? notification : plainText(405, "Use GET.", { allow: "GET" });

    if (path === "/pair/bootstrap") {
      return request.method === "POST"
        ? this.#createBootstrap(request)
        : plainText(405, "Use POST /pair/bootstrap.", { allow: "POST" });
    }

    if (
      path === "/pair/app.js" ||
      path === "/pair/app.css" ||
      path === "/pair/kdf-worker.js" ||
      path === "/pair/brand.png" ||
      path.startsWith("/pair/fonts/")
    ) {
      if (request.method !== "GET")
        return plainText(405, "This file is read-only.", { allow: "GET" });
      return pairingAsset(path) ?? this.#notValid();
    }

    if (path === HOSTED_RECEIVER_PATH) {
      if (
        !this.#hosted ||
        request.method !== "GET" ||
        request.headers.get("upgrade")?.toLowerCase() !== "websocket" ||
        !/^chrome-extension:\/\/[a-p]{32}$/.test(request.headers.get("origin") ?? "")
      )
        return this.#notValid();
      await this.#load();
      const pair = this.#webSocketPair();
      this.#hosted.openReceiver(pair[1]);
      this.#runtime.accept(pair[1]);
      await this.#armAlarm();
      const init = { status: 101, webSocket: pair[0] };
      return new Response(null, init);
    }
    if (path === "/pair/internal/hosted") {
      if (
        !this.#hosted ||
        !request.headers.has(PAIRING_INTERNAL_HEADER) ||
        request.method !== "POST"
      )
        return this.#notValid();
      const body = await request.json().catch(() => null);
      if (
        !isRecord(body) ||
        typeof body.connection !== "string" ||
        !HANDLE_RE.test(body.connection)
      )
        return privateJson({ state: "unavailable" });
      await this.#load();
      if (body.action === "pair" && exactFields(body, ["action", "connection"])) {
        const result = await this.#hosted.pair(body.connection);
        await this.#armAlarm();
        return privateJson(result);
      }
      if (
        body.action === "fields" &&
        exactFields(body, ["action", "connection", "website"]) &&
        parseWebsite(body.website) === body.website
      ) {
        const result = await this.#hosted.fields(body.connection, body.website as string);
        await this.#armAlarm();
        return privateJson(result);
      }
      if (
        body.action === "accounts" &&
        exactFields(body, ["action", "connection", "website"]) &&
        parseWebsite(body.website) === body.website
      ) {
        return privateJson(await this.#hosted.accounts(body.connection, body.website as string));
      }
      if (body.action === "fill") {
        const { action, ...command } = body;
        try {
          const required = ["connection", "website", "mode", "idempotency_key"];
          if (
            !required.every((key) => Object.hasOwn(command, key)) ||
            !Object.keys(command).every((key) =>
              [...required, "reason", "selection", "account_handle"].includes(key),
            ) ||
            parseWebsite(command.website) !== command.website ||
            typeof command.mode !== "string" ||
            !["login", "username", "password", "totp"].includes(command.mode) ||
            typeof command.idempotency_key !== "string" ||
            !isCanonicalUuid(command.idempotency_key) ||
            (command.reason !== undefined && parseReason(command.reason) === null) ||
            (command.account_handle !== undefined && !isCanonicalUuid(command.account_handle))
          )
            throw Error();
          if (command.selection !== undefined) parseFieldSelection(command.selection);
          const result = await this.#hosted.fill(command as unknown as HostedFillCommand);
          await this.#armAlarm();
          return privateJson(result);
        } catch {
          return privateJson({ state: "unavailable" });
        }
      }
      return this.#notValid();
    }
    if (path === INTERNAL_CONFIRM || path === INTERNAL_STATUS) {
      if (!request.headers.has(PAIRING_INTERNAL_HEADER)) return this.#notValid();
      if (request.method !== "POST") return plainText(405, "Use POST.", { allow: "POST" });
      const body = (await request.json().catch(() => null)) as unknown;
      if (!isRecord(body)) return this.#notValid();
      await this.#load();
      if (path === INTERNAL_STATUS) {
        return Response.json({ state: this.#statusOf(body.connection) });
      }
      return Response.json({
        bound: await this.#confirm(String(body.connection ?? ""), String(body.code ?? "")),
      });
    }

    if (path === INTERNAL_REQUEST_LOGIN || path === INTERNAL_REQUEST_RESULT) {
      if (!request.headers.has(PAIRING_INTERNAL_HEADER)) return this.#notValid();
      if (request.method !== "POST") return plainText(405, "Use POST.", { allow: "POST" });
      const body = (await request.json().catch(() => null)) as unknown;
      if (!isRecord(body)) return this.#notValid();
      await this.#load();
      if (path === INTERNAL_REQUEST_LOGIN) {
        return Response.json(
          await this.#requestLogin(
            body.connection,
            body.website,
            body.reason === undefined ? undefined : body.reason,
          ),
        );
      }
      return Response.json(await this.#requestResult(body.connection, body.requestId));
    }

    if (path === "/pair/internal/test-notification") {
      if (!request.headers.has(PAIRING_INTERNAL_HEADER)) return this.#notValid();
      if (request.method !== "POST") return plainText(405, "Use POST.", { allow: "POST" });
      const body = await notificationBody(request, 1024);
      if (!exactFields(body, ["sessionId"]) || typeof body.sessionId !== "string")
        return this.#notValid();
      await this.#load();
      const session = this.#state.sessions[body.sessionId];
      if (!this.#push) return privateJson({ error: "NOTIFICATIONS_UNAVAILABLE" }, 503);
      if (
        !session ||
        !this.#bound(session) ||
        !this.#liveSession(body.sessionId, this.#now()) ||
        !session.notificationSubscriptions.some(
          (entry) =>
            entry.accountRevision === (session.accountRevision ?? 0) &&
            session.browserHashes.includes(entry.browserHash),
        )
      )
        return privateJson({ error: "NOTIFICATION_TARGET_UNAVAILABLE" }, 409);
      const providerDelivery: PushDeliverySummary = {
        accepted: 0,
        gone: 0,
        failed: 0,
        httpStatuses: {},
        failures: {},
      };
      const result = await this.#requestLogin(
        session.connectionHandle,
        "https://example.com",
        "Developer notification test. No credentials are requested or released.",
        false,
        undefined,
        providerDelivery,
      );
      if ("error" in result)
        return privateJson(
          { error: "NOTIFICATION_REQUEST_REFUSED" },
          result.error.code === "LOGIN_REQUEST_LIMITED" ? 429 : 409,
        );
      return privateJson(
        {
          requestState: result.request.state,
          notificationDelivery: "not_verified",
          providerDelivery,
        },
        202,
      );
    }

    const state = await this.#load();
    const now = this.#now();

    if (path === "/pair/resume") return this.#resume(request);
    const settings = /^\/pair\/(s\.[A-Za-z0-9_-]{16,128})\/notifications$/.exec(path);
    if (settings) return this.#notifications(request, settings[1]!);
    const resolve = /^\/pair\/notifications\/resolve\/([A-Za-z0-9_-]{22})$/.exec(path);
    if (resolve) return this.#resolveNotification(request, resolve[1]!);

    const bootstrap = BOOTSTRAP_PAGE.exec(path) ?? BOOTSTRAP_CODE.exec(path);
    if (bootstrap) return this.#openBootstrap(state, bootstrap[1]!, path, request, now);

    const session = SESSION_PAGE.exec(path);
    if (session) {
      if (request.method !== "GET") return plainText(405, "Use GET.", { allow: "GET" });
      const live = this.#liveSession(session[1]!, now);
      if (!live) return this.#notValid();
      if (live.state === "revoked") return this.#disconnected(live);
      const admitted = await this.#browserAdmitted(request, session[1]!);
      await this.#expireDue();
      const current = this.#state.sessions[session[1]!];
      if (!current || current.state === "revoked") return this.#disconnected(current);
      if (!admitted) return this.#occupied();
      live.lastSeenAt = this.#now();
      await this.#save();
      await this.#expireDue();
      if (this.#state.sessions[session[1]!]?.state === "revoked") return this.#disconnected(live);
      return accessPage();
    }

    const socket = SESSION_SOCKET.exec(path);
    if (socket) {
      const live = this.#liveSession(socket[1]!, now);
      if (!live) return this.#notValid();
      if (live.state === "revoked") return this.#disconnected(live);
      if (request.headers.get("upgrade")?.toLowerCase() !== "websocket") {
        return plainText(426, "This route requires a WebSocket upgrade.", { upgrade: "websocket" });
      }
      if (request.headers.get("origin") !== url.origin) return this.#occupied();
      const browserHash = await this.#browserAdmitted(request, socket[1]!);
      await this.#expireDue();
      const current = this.#state.sessions[socket[1]!];
      if (!current || current.state === "revoked") return this.#disconnected(current);
      if (!browserHash) return this.#occupied();
      return this.#openSocket(socket[1]!, this.#now(), browserHash);
    }

    const join = JOIN_PAGE.exec(path) ?? JOIN_CODE.exec(path);
    if (join) return this.#join(state, join[1]!, JOIN_CODE.test(path), request, now);

    return this.#notValid();
  }

  /**
   * A page socket sent one message. Only exactly-shaped messages act; everything else
   * changes nothing, and messages a state does not allow change nothing either.
   */
  async webSocketMessage(socket: PairingSocket, message: string | ArrayBuffer): Promise<void> {
    if (this.#hosted?.ownsSocket(socket)) {
      await this.#load();
      if (
        typeof message !== "string" ||
        new TextEncoder().encode(message).byteLength > HOSTED_MAX_FRAME_BYTES
      ) {
        socket.close(1008);
        return;
      }
      try {
        await this.#hosted.receiverMessage(socket, JSON.parse(message));
      } catch {
        socket.close(1008);
        await this.#hosted.closed(socket);
      }
      await this.#armAlarm();
      return;
    }
    if (this.#hosted && typeof message === "string" && message.includes(HOSTED_CHANNEL)) {
      await this.#load();
      try {
        const parsed = parseHostedOwnerCommand(JSON.parse(message));
        await this.#hosted.ownerMessage(socket, parsed);
      } catch {
        /* Untrusted private commands never reflect input. */
      }
      await this.#armAlarm();
      return;
    }
    const sessionId = this.#attachment(socket);
    if (sessionId === null || typeof message !== "string") return;
    let value: unknown;
    try {
      value = JSON.parse(message);
    } catch {
      return;
    }
    if (!isRecord(value)) return;
    const revision = Object.hasOwn(value, "accountRevision") ? value.accountRevision : 0;
    if (typeof revision !== "number" || !Number.isSafeInteger(revision) || revision < 0) return;
    delete value.accountRevision;
    const parsed = parsePageMessage(value);
    if (parsed === null) return;

    await this.#load();
    const session = this.#state.sessions[sessionId];
    const now = this.#now();
    if (
      !session ||
      session.state === "revoked" ||
      socket.readyState !== 1 ||
      !this.#socketAdmitted(socket, session) ||
      !this.#liveSession(sessionId, now)
    ) {
      socket.close(1008);
      return;
    }

    if (revision !== (session.accountRevision ?? 0)) return;
    session.lastSeenAt = now;
    switch (parsed.type) {
      case "poll":
        if (!session.handoffCode || now >= session.handoffExpiresAt) {
          session.handoffCode = token(this.#random);
          session.handoffExpiresAt = now + HANDOFF_TTL_MS;
        }
        // A poll is also when a pending request visibly ages past its window.
        sweepRequests(session, now);
        await this.#save();
        socket.send(JSON.stringify(this.#stateMessage(sessionId, now)));
        return;
      case "unlocked": {
        this.#markUnlocked(socket, revision);
        if (session.state === "active" || session.state === "awaiting_confirmation") return;
        const resumeConfirmation =
          session.state === "opened" && this.#confirmationCurrent(session, now);
        if (session.state === "opened" && !resumeConfirmation)
          this.#voidConfirmation(sessionId, session);
        session.accountLabel = parsed.label;
        session.state =
          session.state === "suspended"
            ? "active"
            : resumeConfirmation
              ? "awaiting_confirmation"
              : "unlocked";
        await this.#save();
        this.#broadcast(sessionId, this.#now());
        return;
      }
      case "bind":
        // Approve on an unlocked page starts the ceremony; Show a new code on a waiting
        // page voids the current challenge - expired, exhausted or still valid - and
        // issues a fresh code with a fresh lifetime and a fresh attempt count.
        if (
          this.#socketUnlocked(socket, session) &&
          (session.state === "unlocked" || session.state === "awaiting_confirmation")
        ) {
          const code = confirmationCode(this.#random);
          const codeHash = await sha256Hex(code);
          await this.#expireDue();
          const currentNow = this.#now();
          if (session.pairingDeadlineAt !== null && currentNow >= session.pairingDeadlineAt) {
            await this.#revoke(sessionId, currentNow, "pairing_expired");
            return;
          }
          if (
            revision !== (session.accountRevision ?? 0) ||
            !this.#socketUnlocked(socket, session) ||
            !["unlocked", "awaiting_confirmation"].includes(session.state)
          )
            return;
          session.state = "awaiting_confirmation";
          session.confirmationCodeHash = codeHash;
          session.confirmationId = token(this.#random);
          session.confirmationExpiresAt = Math.min(
            currentNow + CONFIRMATION_TTL_MS,
            session.pairingDeadlineAt ?? Infinity,
          );
          session.wrongAttempts = 0;
          this.#displayCodes.set(sessionId, { code, expiresAt: session.confirmationExpiresAt });
          await this.#save();
          this.#broadcast(sessionId, this.#now());
        }
        return;
      case "account.disconnect":
        if ((session.accountRevision ?? 0) >= Number.MAX_SAFE_INTEGER) {
          await this.#revoke(sessionId, now);
          return;
        }
        if (session.boundAt !== null) session.pairingDeadlineAt = now + INITIAL_PAIRING_TTL_MS;
        session.enrollmentGrant = null;
        session.accountRevision = (session.accountRevision ?? 0) + 1;
        session.state = "opened";
        session.accountLabel = "";
        session.boundAt = null;
        this.#voidConfirmation(sessionId, session);
        if (this.#hosted) session.fillPolicyRevision = null;
        session.policy = endAllOnDisconnect(session.policy);
        session.requests = [];
        session.notificationSubscriptions = [];
        session.notificationIntents = [];
        await this.#hosted?.invalidate(session.connectionHandle);
        await this.#save();
        this.#broadcast(sessionId, this.#now());
        return;
      case "disconnect":
        await this.#revoke(sessionId, now);
        return;
      case "policy.set": {
        if (this.#hosted && !this.#socketUnlocked(socket, session)) return;
        // The owner's mode lives on the session and may change in any state; it never
        // moves the session state, and only a page socket can send this message.
        session.policy =
          parsed.mode === "allow_all_timed"
            ? grantTimedAllowance(session.policy, { nowMs: now, duration: parsed.duration })
            : grantUntilDisconnect(session.policy, now);
        if (this.#hosted) {
          session.fillPolicyVersion = 1;
          const revision = (session.policy as { revision: number }).revision;
          session.fillPolicyRevision = revision;
          this.#pendingFillPolicies.set(session, revision);
          try {
            await this.#save(undefined, { session, revision });
          } catch (error) {
            if (
              this.#pendingFillPolicies.get(session) === revision &&
              session.fillPolicyRevision === revision
            )
              session.fillPolicyRevision = null;
            if (session.fillPolicyRevision !== revision) await this.#save();
            throw error;
          } finally {
            if (this.#pendingFillPolicies.get(session) === revision)
              this.#pendingFillPolicies.delete(session);
          }
          if (session.fillPolicyRevision !== revision) await this.#save();
          await this.#hosted.policyChanged(session.connectionHandle);
        } else await this.#save();
        this.#broadcast(sessionId, this.#now());
        return;
      }
      case "policy.stop":
        session.policy = stopAllowance(session.policy);
        session.fillPolicyRevision = null;
        await this.#save();
        await this.#hosted?.policyChanged(session.connectionHandle);
        this.#broadcast(sessionId, this.#now());
        return;
      case "policy.sync": {
        // A copy offers what its browser kept: merging converges the copies and can never
        // widen approval, so a corrupt or stale offer changes nothing when it should not.
        const merged = mergeApprovalPolicies(session.policy, parsed.policy, now);
        if (
          this.#hosted &&
          JSON.stringify(merged) !== JSON.stringify(session.policy) &&
          !decideApproval(merged, { nowMs: now }).promptOwner
        )
          return;
        if (JSON.stringify(merged) !== JSON.stringify(session.policy)) {
          session.policy = merged;
          session.fillPolicyRevision = null;
          await this.#save();
          await this.#hosted?.policyChanged(session.connectionHandle);
          this.#broadcast(sessionId, this.#now());
        }
        return;
      }
      case "request.decide": {
        // Only a pending, unexpired request of this session can be decided, and the
        // decision is recorded as the owner's choice and nothing more.
        const changed = sweepRequests(session, now);
        const request = session.requests.find((candidate) => candidate.id === parsed.id);
        if (request?.hosted) return;
        if (
          request &&
          request.state === "pending" &&
          now < request.expiresAt &&
          session.boundAt !== null &&
          (parsed.decision === "denied" || this.#socketUnlocked(socket, session)) &&
          (session.state === "active" ||
            (session.state === "suspended" && parsed.decision === "denied"))
        ) {
          request.state = parsed.decision === "approve" ? "approved" : "denied";
          await this.#save();
          this.#broadcast(sessionId, this.#now());
          return;
        }
        if (changed) {
          await this.#save();
          this.#broadcast(sessionId, this.#now());
        }
        return;
      }
      case "lock":
        this.#markUnlocked(socket, null);
        await this.#hosted?.closed(socket);
        await this.#reconcileSources();
        return;
    }
  }

  /**
   * A closed copy withdraws only its own source; passive copies cannot preserve access.
   */
  async webSocketClose(socket: PairingSocket): Promise<void> {
    if (this.#hosted?.ownsSocket(socket)) {
      await this.#load();
      await this.#hosted.closed(socket);
      await this.#armAlarm();
      return;
    }
    await this.#hosted?.closed(socket);
    const sessionId = this.#attachment(socket);
    if (sessionId === null) return;
    await this.#load();
    const session = this.#state.sessions[sessionId];
    if (!session || !this.#socketAdmitted(socket, session)) return;

    this.#markUnlocked(socket, null);
    await this.#reconcileSources();
  }

  /** Removes what has expired and re-arms itself while anything is left to remove later. */
  async alarm(): Promise<void> {
    await this.#load(true);
    await this.#armAlarm();
  }

  async #load(cleanup = false): Promise<RoomState> {
    this.#loading ??= (async () => {
      this.#state = readState(await this.#runtime.storage.get(STORAGE_KEY));
      let migrated = false;
      if (this.#hosted)
        for (const session of Object.values(this.#state.sessions))
          if (
            session.fillPolicyVersion !== 1 ||
            (!decideApproval(session.policy, { nowMs: this.#now() }).promptOwner &&
              session.fillPolicyRevision !== (session.policy as { revision: number }).revision)
          ) {
            session.policy = stopAllowance(session.policy);
            session.fillPolicyVersion = 1;
            session.fillPolicyRevision = null;
            migrated = true;
          }
      if (migrated) await this.#runtime.storage.put(STORAGE_KEY, this.#snapshot());
    })();
    await this.#loading;
    await this.#expireDue();
    await this.#reconcileSources();
    if (cleanup) await this.#cleanup();
    await this.#hosted?.sweep();
    return this.#state;
  }

  async #createBootstrap(request: Request): Promise<Response> {
    const state = await this.#load(true);
    const now = this.#now();

    const client = clientKey(request);
    const window = state.windows[client];
    if (!window || now - window.since >= RATE_WINDOW_MS)
      state.windows[client] = { since: now, count: 0 };
    const current = state.windows[client]!;

    if (current.count >= MAX_BOOTSTRAPS_PER_CLIENT_MINUTE) {
      return this.#rateLimited(current.since + RATE_WINDOW_MS - now);
    }
    const unused = Object.values(state.bootstraps).filter((record) => record.sessionId === null);
    if (unused.length >= MAX_LIVE_BOOTSTRAPS) {
      return this.#rateLimited(Math.min(...unused.map((record) => record.expiresAt)) - now);
    }

    const link = `b.${token(this.#random)}`;
    state.bootstraps[link] = {
      expiresAt: now + BOOTSTRAP_TTL_MS,
      claimedAt: null,
      sessionId: null,
      connection: connectionHandle(this.#random),
    };
    current.count += 1;
    await this.#save();

    const pageUrl = `${PAIRING_ORIGIN}/pair/${link}`;
    return Response.json(
      {
        pageUrl,
        qrSvgUrl: `${pageUrl}/qr.svg`,
        expiresAt: new Date(now + BOOTSTRAP_TTL_MS).toISOString(),
        ttlSeconds: BOOTSTRAP_TTL_MS / 1000,
        connection: state.bootstraps[link]!.connection,
      } satisfies PairingAttemptView,
      { headers: { "cache-control": "no-store", "x-content-type-options": "nosniff" } },
    );
  }

  #openBootstrap(
    state: RoomState,
    link: string,
    path: string,
    request: Request,
    now: number,
  ): Response | Promise<Response> {
    const wantsCode = BOOTSTRAP_CODE.test(path);
    if (request.method !== "GET") return plainText(405, "Use GET.", { allow: "GET" });

    const record = state.bootstraps[link];
    if (!record) return wantsCode ? plainText(404, `${LINK_NOT_VALID}.`) : this.#notValid();

    const usable =
      record.sessionId === null
        ? now <= record.expiresAt
        : now <= record.claimedAt! + CLAIMED_LINK_GRACE_MS &&
          this.#liveSession(record.sessionId, now) !== undefined;
    if (!usable) {
      return wantsCode
        ? plainText(410, "This pairing link has expired.")
        : noticePage(410, "This pairing link has expired", ASK_FOR_NEW_LINK);
    }
    if (record.sessionId !== null) return this.#redirect(record.sessionId);
    if (wantsCode) return svg(renderSVG(`${PAIRING_ORIGIN}/pair/${link}`, { ecc: "M", border: 2 }));
    return this.#claim(record, now);
  }

  /** The first open turns the link into one page address with its first handoff code. */
  async #claim(record: BootstrapRecord, now: number): Promise<Response> {
    const cookie = token(this.#random);
    const browserHash = await sha256Hex(cookie);
    // Hashing yields: another request may already have reserved this pairing attempt.
    if (record.sessionId !== null) return this.#redirect(record.sessionId);
    if (this.#now() > record.expiresAt)
      return noticePage(410, "This pairing link has expired", ASK_FOR_NEW_LINK);
    const sessionId = `s.${token(this.#random)}`;
    record.claimedAt = now;
    record.sessionId = sessionId;
    this.#state.sessions[sessionId] = {
      handoffCode: token(this.#random),
      handoffExpiresAt: now + HANDOFF_TTL_MS,
      lastSeenAt: now,
      pairingDeadlineAt: now + INITIAL_PAIRING_TTL_MS,
      terminalReason: null,
      browserHashes: [browserHash],
      state: "opened",
      connectionHandle: record.connection,
      accountLabel: "",
      confirmationCodeHash: "",
      confirmationId: "",
      confirmationExpiresAt: 0,
      wrongAttempts: 0,
      boundAt: null,
      policy: { ...DEFAULT_APPROVAL_POLICY },
      requests: [],
      notificationSubscriptions: [],
      notificationIntents: [],
    };
    await this.#save();
    await this.#expireDue();
    return this.#ended(sessionId)
      ? this.#disconnected(this.#state.sessions[sessionId])
      : this.#redirect(sessionId, cookie);
  }

  async #join(
    state: RoomState,
    code: string,
    wantsCode: boolean,
    request: Request,
    now: number,
  ): Promise<Response> {
    if (request.method !== "GET") return plainText(405, "Use GET.", { allow: "GET" });
    const sessionId = Object.entries(state.sessions).find(
      ([, session]) => session.handoffCode === code && now < session.handoffExpiresAt,
    )?.[0];
    if (!sessionId || !this.#liveSession(sessionId, now)) return this.#codeChanged(wantsCode);
    const session = state.sessions[sessionId]!;
    if (session.state === "revoked") return this.#codeChanged(wantsCode);
    if (wantsCode) {
      return svg(renderSVG(`${PAIRING_ORIGIN}/pair/join/${code}`, { ecc: "M", border: 2 }));
    }
    if (await this.#browserAdmitted(request, sessionId)) {
      await this.#expireDue();
      return this.#ended(sessionId) ? this.#disconnected(session) : this.#redirect(sessionId);
    }
    const cookie = token(this.#random);
    const browserHash = await sha256Hex(cookie);
    await this.#expireDue();
    const currentNow = this.#now();
    if (
      this.#ended(sessionId) ||
      session.handoffCode !== code ||
      currentNow >= session.handoffExpiresAt ||
      session.browserHashes.length >= MAX_ADMITTED_BROWSERS
    )
      return this.#codeChanged(false);
    // Consume this invitation before saving; a concurrent redemption cannot reuse it.
    session.browserHashes = [...session.browserHashes, browserHash];
    session.handoffCode = token(this.#random);
    session.handoffExpiresAt = currentNow + HANDOFF_TTL_MS;
    await this.#save();
    await this.#expireDue();
    if (this.#ended(sessionId)) return this.#disconnected(session);
    this.#broadcast(sessionId, this.#now());
    return this.#redirect(sessionId, cookie);
  }

  async #openSocket(sessionId: string, now: number, browserHash: string): Promise<Response> {
    const pair = this.#webSocketPair();
    const client = pair[0];
    const server = pair[1];
    this.#runtime.accept(server);
    server.serializeAttachment({ sessionId, browserHash, unlockedRevision: null });

    const session = this.#state.sessions[sessionId]!;
    session.lastSeenAt = now;
    await this.#save();
    await this.#expireDue();
    if (server.readyState === 1)
      server.send(JSON.stringify(this.#stateMessage(sessionId, this.#now())));

    const init = { status: 101, webSocket: client };
    return new Response(null, init);
  }

  #stateMessage(
    sessionId: string,
    now: number,
  ): {
    type: "state";
    accountRevision: number;
    openPages: number;
    handoffSvgPath: string;
    handoffExpiresInMs: number;
    state: PairingSessionState;
    account: string | null;
    challenge: { id: string; code: string | null; expiresInMs: number; expiresAt: number } | null;
    boundAt: string | null;
    pairingExpiresInMs: number | null;
    terminalReason: "pairing_expired" | null;
    policy: unknown;
    mode: string;
    requests: Array<Record<string, unknown>>;
    hostedRequestIds?: string[];
  } {
    const session = this.#state.sessions[sessionId];
    const state = session?.state ?? "opened";
    const display = this.#displayCodes.get(sessionId);
    const challenge =
      session &&
      ["opened", "unlocked", "awaiting_confirmation"].includes(state) &&
      session.confirmationId !== "" &&
      session.confirmationCodeHash !== ""
        ? {
            id: session.confirmationId,
            code:
              this.#confirmationCurrent(session, now) &&
              display !== undefined &&
              display.expiresAt === session.confirmationExpiresAt
                ? display.code
                : null,
            expiresInMs: this.#confirmationCurrent(session, now)
              ? session.confirmationExpiresAt - now
              : 0,
            expiresAt: session.confirmationExpiresAt,
          }
        : null;
    return {
      type: "state",
      accountRevision: session?.accountRevision ?? 0,
      openPages: this.#openCopies(sessionId),
      handoffSvgPath: session?.handoffCode ? `/pair/qr/join/${session.handoffCode}.svg` : "",
      handoffExpiresInMs: session ? Math.max(0, session.handoffExpiresAt - now) : 0,
      state,
      pairingExpiresInMs:
        session?.pairingDeadlineAt === null || !session || state === "revoked"
          ? null
          : Math.max(0, session.pairingDeadlineAt - now),
      terminalReason: session?.terminalReason ?? null,
      account:
        session && session.accountLabel && state !== "opened" && state !== "revoked"
          ? session.accountLabel
          : null,
      challenge,
      boundAt:
        session?.boundAt !== undefined && session.boundAt !== null
          ? new Date(session.boundAt).toISOString()
          : null,
      policy: session?.policy ?? DEFAULT_APPROVAL_POLICY,
      mode: approvalModeOf(session?.policy ?? DEFAULT_APPROVAL_POLICY, now),
      requests: session ? session.requests.map(({ hosted, ...record }) => record) : [],
      ...(this.#hosted
        ? {
            hostedRequestIds:
              session?.requests.filter((record) => record.hosted).map((record) => record.id) ?? [],
          }
        : {}),
    };
  }

  /** Sends the current state to every open copy of one session, and no other session. */
  #broadcast(sessionId: string, now: number): void {
    if (this.#openCopies(sessionId) === 0) return;
    const message = JSON.stringify(this.#stateMessage(sessionId, now));
    for (const socket of this.#runtime.sockets()) {
      if (socket.readyState === 1 && this.#attachment(socket) === sessionId) {
        socket.send(message);
      }
    }
  }

  /** Drops everything a confirmation ceremony left behind, keeping the binding intact. */
  #voidConfirmation(sessionId: string, session: SessionRecord): void {
    session.confirmationCodeHash = "";
    session.confirmationId = "";
    session.confirmationExpiresAt = 0;
    session.wrongAttempts = 0;
    this.#displayCodes.delete(sessionId);
  }

  /** Disconnect clears everything and revokes the page for good. */
  async #revoke(
    sessionId: string,
    now: number,
    reason: "pairing_expired" | null = null,
  ): Promise<void> {
    const session = this.#state.sessions[sessionId];
    if (!session || session.state === "revoked") return;
    session.enrollmentGrant = null;
    session.state = "revoked";
    session.terminalReason = reason;
    session.pairingDeadlineAt = null;
    session.browserHashes = [];
    session.handoffCode = "";
    session.handoffExpiresAt = 0;
    session.accountLabel = "";
    session.confirmationCodeHash = "";
    session.confirmationId = "";
    session.confirmationExpiresAt = 0;
    session.wrongAttempts = 0;
    session.boundAt = null;
    // Disconnect ends everything the owner set: the allowance goes under a revision no
    // stale copy can beat, and no request of this page is kept.
    if (this.#hosted) session.fillPolicyRevision = null;
    session.policy = endAllOnDisconnect(session.policy);
    session.requests = [];
    session.notificationSubscriptions = [];
    session.notificationIntents = [];
    this.#displayCodes.delete(sessionId);
    await this.#hosted?.invalidate(session.connectionHandle);
    await this.#save();

    // The open copies learn the page is gone before their sockets close.
    this.#broadcast(sessionId, this.#now());
    for (const socket of this.#runtime.sockets()) {
      if (this.#attachment(socket) === sessionId)
        socket.close(1000, reason === "pairing_expired" ? "pairing expired" : "disconnected");
    }
  }

  /**
   * Grok Bot confirms the current ceremony, including while its owner page is closed.
   * Confirmation from `opened` completes the binding as suspended until a fresh unlock;
   * the code is unexpired, fewer than the attempt limit failed, and the code matches. Every
   * refusal looks the same from outside, so nothing can be learned by trying.
   */
  async #confirm(connection: string, code: string): Promise<boolean> {
    if (!HANDLE_RE.test(connection) || !CONFIRMATION_CODE_RE.test(code)) return false;
    const sessionId = Object.keys(this.#state.sessions).find(
      (key) => this.#state.sessions[key]!.connectionHandle === connection,
    );
    if (sessionId === undefined) return false;
    const session = this.#state.sessions[sessionId]!;
    const revision = session.accountRevision ?? 0;
    const expectedHash = session.confirmationCodeHash;
    const codeHash = await sha256Hex(code.replace("-", ""));
    await this.#expireDue();
    if (
      revision !== (session.accountRevision ?? 0) ||
      expectedHash !== session.confirmationCodeHash
    )
      return false;
    const now = this.#now();
    if (session.pairingDeadlineAt !== null && now >= session.pairingDeadlineAt) {
      await this.#revoke(sessionId, now, "pairing_expired");
      return false;
    }
    if (
      !["awaiting_confirmation", "opened"].includes(session.state) ||
      !this.#confirmationCurrent(session, now) ||
      !sameDigest(session.confirmationCodeHash, codeHash)
    ) {
      if (
        ["awaiting_confirmation", "opened"].includes(session.state) &&
        this.#confirmationCurrent(session, now)
      ) {
        session.wrongAttempts += 1;
        await this.#save();
      }
      return false;
    }
    session.state = this.#hasUnlockedSource(sessionId, session) ? "active" : "suspended";
    session.pairingDeadlineAt = null;
    session.boundAt = now;
    const grant: HostedEnrollmentGrant = {
      id: crypto.randomUUID(),
      confirmation_id: session.confirmationId,
      connection,
      account_revision: revision,
      issued_at_ms: now,
      expires_at_ms: now + CONFIRMATION_TTL_MS,
    };
    this.#pendingEnrollment.set(session, grant);
    session.enrollmentGrant = grant;
    this.#voidConfirmation(sessionId, session);
    try {
      await this.#save({ session, grant });
    } catch (error) {
      if (this.#pendingEnrollment.get(session) === grant && session.enrollmentGrant === grant)
        session.enrollmentGrant = null;
      if (session.enrollmentGrant !== grant) await this.#save();
      throw error;
    } finally {
      if (this.#pendingEnrollment.get(session) === grant) this.#pendingEnrollment.delete(session);
    }
    if (
      session.enrollmentGrant !== grant ||
      (session.accountRevision ?? 0) !== revision ||
      !this.#bound(session)
    ) {
      // A reset may have committed while confirmation storage waited; repair the latest state.
      await this.#save();
      return false;
    }
    this.#broadcast(sessionId, this.#now());
    return true;
  }

  #confirmationCurrent(session: SessionRecord, now: number): boolean {
    return (
      session.confirmationId !== "" &&
      session.confirmationCodeHash !== "" &&
      session.boundAt === null &&
      now < session.confirmationExpiresAt &&
      session.wrongAttempts < MAX_CONFIRMATION_ATTEMPTS
    );
  }

  /** The read-only view of one connection; an unknown handle says so without details. */
  #statusOf(connection: unknown): PairingSessionState | "unknown" {
    if (typeof connection !== "string" || !HANDLE_RE.test(connection)) return "unknown";
    const session = Object.values(this.#state.sessions).find(
      (candidate) => candidate.connectionHandle === connection,
    );
    return session?.state ?? "unknown";
  }

  /** The session a connection handle names, or null; the handle is checked first. */
  #sessionOf(connection: unknown): SessionRecord | null {
    if (typeof connection !== "string" || !HANDLE_RE.test(connection)) return null;
    return (
      Object.values(this.#state.sessions).find(
        (candidate) => candidate.connectionHandle === connection,
      ) ?? null
    );
  }

  #bound(session: SessionRecord): boolean {
    return session.boundAt !== null && ["active", "suspended"].includes(session.state);
  }

  async #resume(request: Request): Promise<Response> {
    if (request.method !== "GET") return plainText(405, "Use GET.", { allow: "GET" });
    const candidates = Object.entries(this.#state.sessions).sort(
      (a, b) => b[1].lastSeenAt - a[1].lastSeenAt,
    );
    for (const [id, session] of candidates) {
      if (session.state === "revoked" || !this.#liveSession(id, this.#now())) continue;
      if (!(await this.#browserAdmitted(request, id))) continue;
      await this.#expireDue();
      if (!this.#ended(id) && this.#liveSession(id, this.#now())) return this.#redirect(id);
    }
    return resumePage();
  }

  #notificationSettings(session: SessionRecord, browserHash: string): Response {
    return privateJson({
      available: this.#push !== null,
      enabled:
        this.#push !== null &&
        session.notificationSubscriptions.some(
          (entry) =>
            entry.browserHash === browserHash &&
            entry.accountRevision === (session.accountRevision ?? 0),
        ),
      publicKey: this.#push?.publicKey ?? "",
      accountRevision: session.accountRevision ?? 0,
    });
  }

  async #notifications(request: Request, id: string): Promise<Response> {
    const session = this.#state.sessions[id];
    const browserHash = await this.#browserAdmitted(request, id);
    await this.#expireDue();
    if (!session || !browserHash || !session.browserHashes.includes(browserHash))
      return plainText(403, "Browser admission required.");
    if (!this.#bound(session) || !this.#liveSession(id, this.#now()))
      return plainText(409, "A verified connection is required.");
    if (request.method === "GET") return this.#notificationSettings(session, browserHash);
    if (request.method !== "POST" && request.method !== "DELETE")
      return plainText(405, "Use GET, POST or DELETE.", { allow: "GET, POST, DELETE" });
    if (request.headers.get("origin") !== new URL(request.url).origin)
      return plainText(403, "Same-origin request required.");
    if (!this.#push) return plainText(503, "Notifications are unavailable.");
    const body = await notificationBody(request);
    await this.#expireDue();
    if (
      !exactFields(
        body,
        request.method === "POST" ? ["accountRevision", "subscription"] : ["accountRevision"],
      ) ||
      typeof body.accountRevision !== "number" ||
      !Number.isSafeInteger(body.accountRevision) ||
      body.accountRevision < 0
    )
      return plainText(400, "Invalid notification settings.");
    const subscription =
      request.method === "POST" ? parsePushSubscription(body.subscription) : null;
    if (request.method === "POST" && !subscription) return plainText(400, "Invalid subscription.");
    const revision = body.accountRevision;
    const current = () =>
      this.#state.sessions[id] === session &&
      this.#bound(session) &&
      (session.accountRevision ?? 0) === revision &&
      session.browserHashes.includes(browserHash) &&
      !!this.#liveSession(id, this.#now());
    if (!current()) return plainText(409, "The connection changed.");
    session.notificationSubscriptions = session.notificationSubscriptions.filter(
      (entry) => entry.browserHash !== browserHash,
    );
    if (subscription)
      session.notificationSubscriptions.push({
        browserHash,
        accountRevision: revision,
        subscription,
      });
    await this.#save();
    await this.#expireDue();
    return current()
      ? this.#notificationSettings(session, browserHash)
      : plainText(409, "The connection changed.");
  }

  #fillAllowance(session: SessionRecord): HostedFillAllowance | null {
    if (this.#pendingFillPolicies.has(session) || session.fillPolicyVersion !== 1) return null;
    const decision = decideApproval(session.policy, { nowMs: this.#now() });
    const revision = (session.policy as { revision?: unknown })?.revision;
    return !decision.promptOwner &&
      session.fillPolicyRevision === revision &&
      typeof revision === "number"
      ? { revision, expires_at_ms: decision.allowance.expiresAtMs }
      : null;
  }

  async #resolveNotification(request: Request, value: string): Promise<Response> {
    if (request.method !== "GET") return plainText(405, "Use GET.", { allow: "GET" });
    const hash = await sha256Hex(value);
    await this.#expireDue();
    const found = Object.entries(this.#state.sessions).find(([, session]) =>
      session.notificationIntents.some((intent) => sameDigest(intent.hash, hash)),
    );
    if (!found) return plainText(404, "Notification not found.");
    const [id, session] = found;
    const browserHash = await this.#browserAdmitted(request, id);
    await this.#expireDue();
    if (!browserHash || !session.browserHashes.includes(browserHash))
      return plainText(403, "Browser admission required.");
    const intent = session.notificationIntents.find((entry) => sameDigest(entry.hash, hash));
    const record = session.requests.find((entry) => entry.id === intent?.requestId);
    if (
      !intent ||
      intent.accountRevision !== (session.accountRevision ?? 0) ||
      !this.#bound(session) ||
      !this.#liveSession(id, this.#now()) ||
      !record ||
      this.#now() >= record.expiresAt
    )
      return plainText(410, "This decision is no longer pending.");
    return privateJson({ path: `/pair/${id}`, requestId: record.id });
  }

  #requestOwned(
    id: string,
    session: SessionRecord,
    request: LoginRequestRecord,
    revision: number,
  ): boolean {
    return (
      this.#state.sessions[id] === session &&
      (session.accountRevision ?? 0) === revision &&
      this.#bound(session) &&
      !!this.#liveSession(id, this.#now()) &&
      session.requests.includes(request)
    );
  }

  #pushCurrent(
    id: string,
    session: SessionRecord,
    request: LoginRequestRecord,
    revision: number,
    entry: NotificationSubscription,
    informational = false,
  ): boolean {
    return (
      this.#requestOwned(id, session, request, revision) &&
      (informational ? request.state === "auto_approved" : request.state === "pending") &&
      this.#now() < request.expiresAt &&
      session.notificationSubscriptions.includes(entry) &&
      entry.accountRevision === revision &&
      session.browserHashes.includes(entry.browserHash)
    );
  }

  async #notify(
    id: string,
    session: SessionRecord,
    request: LoginRequestRecord,
    revision: number,
    diagnostics?: PushDeliverySummary,
  ): Promise<void> {
    const collect = (result: PushOutcome): void => {
      if (!diagnostics) return;
      diagnostics[result.outcome]++;
      if ("status" in result)
        diagnostics.httpStatuses[result.status] =
          (diagnostics.httpStatuses[result.status] ?? 0) + 1;
      else diagnostics.failures[result.failure] = (diagnostics.failures[result.failure] ?? 0) + 1;
    };
    const informational = request.state === "auto_approved";
    if (
      !this.#push ||
      (!informational && request.state !== "pending") ||
      session.notificationSubscriptions.length === 0
    ) {
      collect({ outcome: "failed", failure: "fenced" });
      return;
    }
    const value = token(this.#random);
    const hash = await sha256Hex(value);
    if (
      !this.#requestOwned(id, session, request, revision) ||
      (informational ? request.state !== "auto_approved" : request.state !== "pending") ||
      this.#now() >= request.expiresAt
    ) {
      collect({ outcome: "failed", failure: "fenced" });
      return;
    }
    session.notificationIntents.unshift({ hash, requestId: request.id, accountRevision: revision });
    pruneRequests(session);
    await this.#save();
    const push = this.#push;
    const delivery = Promise.all(
      session.notificationSubscriptions.map(async (entry) => {
        const current = () =>
          this.#pushCurrent(id, session, request, revision, entry, informational);
        if (!current()) {
          collect({ outcome: "failed", failure: "fenced" });
          return;
        }
        let outcome: PushOutcome;
        try {
          outcome = await push.send(
            entry.subscription,
            value,
            Math.min(180, Math.ceil((request.expiresAt - this.#now()) / 1000)),
            current,
            ...(informational ? [{ informational: true as const }] : []),
          );
        } catch {
          // A faulty adapter cannot reflect endpoint, authorization or provider exception text.
          outcome = { outcome: "failed", failure: "transport" };
        }
        collect(outcome);
        if (
          outcome.outcome === "gone" &&
          session.notificationSubscriptions.includes(entry) &&
          entry.accountRevision === (session.accountRevision ?? 0)
        ) {
          session.notificationSubscriptions = session.notificationSubscriptions.filter(
            (candidate) => candidate !== entry,
          );
          // Failed cleanup must not change an already observed provider outcome.
          await this.#save().catch(() => {});
        }
      }),
    );
    if (this.#runtime.waitUntil && !diagnostics) this.#runtime.waitUntil(delivery);
    else await delivery;
  }

  /**
   * Grok Bot asks for a login. The website and reason are checked before anything is
   * stored; active sessions and notified suspended bindings may ask; quota limits refuse the
   * rest; and an active allowance answers at once instead of waiting for the owner. The
   * record is the decision only — nothing is looked up, released, or delivered.
   */
  async #requestLogin(
    connection: unknown,
    website: unknown,
    reason?: unknown,
    hosted = false,
    allowanceRevision?: number,
    deliveryDiagnostics?: PushDeliverySummary,
  ): Promise<
    | { request: LoginRequestView }
    | {
        error: {
          code:
            | "REQUEST_NOT_FOUND"
            | "SESSION_NOT_ACTIVE"
            | "LOGIN_REQUEST_LIMITED"
            | "INVALID_WEBSITE"
            | "INVALID_REASON";
          state?: PairingSessionState;
        };
      }
  > {
    const sessionId =
      typeof connection === "string" && HANDLE_RE.test(connection)
        ? Object.keys(this.#state.sessions).find(
            (key) => this.#state.sessions[key]!.connectionHandle === connection,
          )
        : undefined;
    if (sessionId === undefined) return { error: { code: "REQUEST_NOT_FOUND" } };
    const session = this.#state.sessions[sessionId]!;
    const origin = parseWebsite(website);
    if (origin === null) return { error: { code: "INVALID_WEBSITE" } };
    const cleanReason = parseReason(reason ?? "");
    if (cleanReason === null) return { error: { code: "INVALID_REASON" } };
    const now = this.#now();

    const aged = sweepRequests(session, now);
    if (
      !this.#liveSession(sessionId, now) ||
      (session.state !== "active" &&
        !(
          session.state === "suspended" &&
          this.#bound(session) &&
          (hosted ||
            (this.#push &&
              session.notificationSubscriptions.some(
                (entry) =>
                  entry.accountRevision === (session.accountRevision ?? 0) &&
                  session.browserHashes.includes(entry.browserHash),
              )))
        ))
    ) {
      if (aged) await this.#save();
      return { error: { code: "SESSION_NOT_ACTIVE", state: session.state } };
    }
    const pending = session.requests.filter((request) => request.state === "pending");
    const withinHour = session.requests.filter((request) => request.createdAt > now - RATE_HOUR_MS);
    if (
      pending.length >= MAX_PENDING_LOGIN_REQUESTS ||
      withinHour.length >= MAX_LOGIN_REQUESTS_PER_HOUR
    ) {
      if (aged) await this.#save();
      return { error: { code: "LOGIN_REQUEST_LIMITED" } };
    }

    const decision = decideApproval(session.policy, { nowMs: now });
    const automatic = hosted && allowanceRevision !== undefined;
    if (
      automatic &&
      (session.state !== "active" || this.#fillAllowance(session)?.revision !== allowanceRevision)
    )
      return { error: { code: "SESSION_NOT_ACTIVE", state: session.state } };
    const record: LoginRequestRecord = {
      id: `r.${token(this.#random)}`,
      website: origin,
      reason: cleanReason,
      state: automatic
        ? "auto_approved"
        : hosted || session.state === "suspended" || decision.promptOwner
          ? "pending"
          : "auto_approved",
      ...(hosted ? { hosted: true as const } : {}),
      createdAt: now,
      expiresAt: now + REQUEST_TTL_MS,
    };
    session.requests.unshift(record);
    pruneRequests(session);
    const revision = session.accountRevision ?? 0;
    await this.#save();
    if (!this.#requestOwned(sessionId, session, record, revision))
      return { error: { code: "REQUEST_NOT_FOUND" } };
    this.#broadcast(sessionId, this.#now());
    await this.#notify(sessionId, session, record, revision, deliveryDiagnostics);
    if (!this.#requestOwned(sessionId, session, record, revision))
      return { error: { code: "REQUEST_NOT_FOUND" } };
    sweepRequests(session, this.#now());
    return { request: requestView(record) };
  }

  /** The current state of one request of this connection; anything else is not found. */
  async #requestResult(
    connection: unknown,
    requestId: unknown,
  ): Promise<
    | { request: LoginRequestView }
    | { error: { code: "REQUEST_NOT_FOUND"; state?: PairingSessionState } }
  > {
    const session = this.#sessionOf(connection);
    if (!session || typeof requestId !== "string" || !REQUEST_ID_RE.test(requestId)) {
      return { error: { code: "REQUEST_NOT_FOUND" } };
    }
    if (sweepRequests(session, this.#now())) await this.#save();
    const record = session.requests.find((candidate) => candidate.id === requestId);
    if (!record) return { error: { code: "REQUEST_NOT_FOUND" } };
    return { request: requestView(record) };
  }

  #disconnected(session?: SessionRecord): Response {
    return noticePage(
      410,
      session?.terminalReason === "pairing_expired"
        ? "This access page has expired"
        : DISCONNECTED_HEADING,
      ASK_FOR_NEW_LINK,
    );
  }

  #occupied(): Response {
    return noticePage(
      409,
      "This access page is already claimed",
      "Use the QR code or invitation link from the browser that opened it, or ask Grok Bot for a new pairing link.",
    );
  }

  #ended(sessionId: string): boolean {
    const session = this.#state.sessions[sessionId];
    return session === undefined || session.state === "revoked";
  }

  async #browserAdmitted(request: Request, sessionId: string): Promise<string | null> {
    const cookie = browserCookie(request, sessionId);
    if (cookie === null) return null;
    const hash = await sha256Hex(cookie);
    const session = this.#state.sessions[sessionId];
    return session?.browserHashes.some((candidate) => sameDigest(candidate, hash)) ? hash : null;
  }

  #socketAdmitted(socket: PairingSocket, session: SessionRecord): boolean {
    try {
      const attachment: unknown = socket.deserializeAttachment();
      return (
        isRecord(attachment) &&
        typeof attachment.browserHash === "string" &&
        session.browserHashes.includes(attachment.browserHash)
      );
    } catch {
      return false;
    }
  }

  #markUnlocked(socket: PairingSocket, revision: number | null): void {
    const attachment: unknown = socket.deserializeAttachment();
    if (isRecord(attachment))
      socket.serializeAttachment({ ...attachment, unlockedRevision: revision });
  }

  #socketUnlocked(socket: PairingSocket, session: SessionRecord): boolean {
    try {
      const attachment: unknown = socket.deserializeAttachment();
      return (
        socket.readyState === 1 &&
        this.#socketAdmitted(socket, session) &&
        isRecord(attachment) &&
        Number.isSafeInteger(attachment.unlockedRevision) &&
        attachment.unlockedRevision === (session.accountRevision ?? 0)
      );
    } catch {
      return false;
    }
  }

  #hasUnlockedSource(sessionId: string, session: SessionRecord): boolean {
    return this.#runtime
      .sockets()
      .some(
        (socket) => this.#attachment(socket) === sessionId && this.#socketUnlocked(socket, session),
      );
  }

  /** Source liveness, never a stored active flag, controls access after wake or withdrawal. */
  async #reconcileSources(): Promise<void> {
    const changed: string[] = [];
    for (const [id, session] of Object.entries(this.#state.sessions)) {
      if (
        !["active", "unlocked", "awaiting_confirmation"].includes(session.state) ||
        this.#hasUnlockedSource(id, session)
      )
        continue;
      session.state = session.state === "active" ? "suspended" : "opened";
      if (session.state === "opened") session.accountLabel = "";
      changed.push(id);
    }
    if (changed.length === 0) return;
    await this.#save();
    for (const id of changed) this.#broadcast(id, this.#now());
  }

  async #expireDue(): Promise<void> {
    for (;;) {
      const now = this.#now();
      const due = Object.entries(this.#state.sessions).find(
        ([, session]) =>
          session.state !== "revoked" &&
          (session.browserHashes.length === 0 ||
            (session.pairingDeadlineAt !== null && now >= session.pairingDeadlineAt)),
      );
      if (!due) return;
      const [id, session] = due;
      const expired = session.pairingDeadlineAt !== null && now >= session.pairingDeadlineAt;
      await this.#revoke(id, now, expired ? "pairing_expired" : null);
    }
  }

  #openCopies(sessionId: string): number {
    return this.#runtime
      .sockets()
      .filter((socket) => socket.readyState === 1 && this.#attachment(socket) === sessionId).length;
  }

  /** A page exists while it has an open copy, or for a day after its last use. */
  #liveSession(sessionId: string, now: number): SessionRecord | undefined {
    const session = this.#state.sessions[sessionId];
    if (!session) return undefined;
    if (
      session.state !== "revoked" &&
      session.pairingDeadlineAt !== null &&
      now >= session.pairingDeadlineAt
    )
      return undefined;
    if (this.#openCopies(sessionId) > 0) return session;
    return session.lastSeenAt + IDLE_SESSION_TTL_MS >= now ? session : undefined;
  }

  #attachment(socket: PairingSocket): string | null {
    try {
      const value: unknown = socket.deserializeAttachment();
      return isRecord(value) && typeof value.sessionId === "string" ? value.sessionId : null;
    } catch {
      return null;
    }
  }

  async #cleanup(): Promise<void> {
    const state = this.#state;
    const now = this.#now();
    let removed = false;

    for (const [link, record] of Object.entries(state.bootstraps)) {
      const dead =
        record.sessionId === null
          ? record.expiresAt < now
          : record.claimedAt! + CLAIMED_LINK_GRACE_MS < now ||
            this.#liveSession(record.sessionId, now) === undefined;
      if (dead) {
        delete state.bootstraps[link];
        removed = true;
      }
    }
    for (const [sessionId, session] of Object.entries(state.sessions)) {
      if (this.#openCopies(sessionId) === 0 && session.lastSeenAt + IDLE_SESSION_TTL_MS < now) {
        delete state.sessions[sessionId];
        removed = true;
      }
    }
    for (const [client, window] of Object.entries(state.windows)) {
      if (now - window.since >= RATE_WINDOW_MS) {
        delete state.windows[client];
        removed = true;
      }
    }

    if (removed) await this.#save();
  }

  async #save(
    confirmation?: {
      session: SessionRecord;
      grant: HostedEnrollmentGrant;
    },
    fillPolicy?: { session: SessionRecord; revision: number },
  ): Promise<void> {
    await this.#runtime.storage.put(STORAGE_KEY, this.#snapshot(confirmation, fillPolicy));
    if (
      fillPolicy &&
      this.#pendingFillPolicies.get(fillPolicy.session) === fillPolicy.revision &&
      fillPolicy.session.fillPolicyRevision === fillPolicy.revision
    )
      this.#pendingFillPolicies.delete(fillPolicy.session);
    // Only the ceremony whose grant was included in this committed write may open its live gate.
    if (
      confirmation &&
      this.#pendingEnrollment.get(confirmation.session) === confirmation.grant &&
      confirmation.session.enrollmentGrant === confirmation.grant
    )
      this.#pendingEnrollment.delete(confirmation.session);
    await this.#armAlarm();
  }

  async #armAlarm(): Promise<void> {
    const alarm = await this.#runtime.storage.getAlarm();
    const hostedDeadline = await this.#hosted?.nextDeadline();
    if (this.#isEmpty() && hostedDeadline == null) {
      if (alarm !== null) await this.#runtime.storage.deleteAlarm();
    } else {
      let next = this.#now() + IDLE_SESSION_TTL_MS;
      for (const [id, session] of Object.entries(this.#state.sessions)) {
        if (session.state !== "revoked" && session.pairingDeadlineAt !== null)
          next = Math.min(next, session.pairingDeadlineAt);
        if (this.#openCopies(id) === 0)
          next = Math.min(next, session.lastSeenAt + IDLE_SESSION_TTL_MS + 1);
      }
      for (const entry of Object.values(this.#state.bootstraps))
        next = Math.min(
          next,
          entry.sessionId === null
            ? entry.expiresAt + 1
            : entry.claimedAt! + CLAIMED_LINK_GRACE_MS + 1,
        );
      for (const entry of Object.values(this.#state.windows))
        next = Math.min(next, entry.since + RATE_WINDOW_MS);
      if (hostedDeadline !== undefined && hostedDeadline !== null)
        next = Math.min(next, hostedDeadline);
      // Legacy deadlines may be zero; overdue alarms still need a positive epoch.
      next = Math.max(1, next);
      if (alarm !== next) await this.#runtime.storage.setAlarm(next);
    }
  }

  #snapshot(
    confirmation?: { session: SessionRecord; grant: HostedEnrollmentGrant },
    fillPolicy?: { session: SessionRecord; revision: number },
  ): RoomState {
    const copy = <T extends object>(records: Record<string, T>) =>
      Object.fromEntries(Object.entries(records).map(([key, value]) => [key, { ...value }]));
    const sessions = copy(this.#state.sessions);
    for (const [id, session] of Object.entries(this.#state.sessions)) {
      const policyPending = this.#pendingFillPolicies.get(session);
      if (
        policyPending !== undefined &&
        (fillPolicy?.session !== session ||
          fillPolicy.revision !== policyPending ||
          session.fillPolicyRevision !== policyPending)
      )
        sessions[id]!.fillPolicyRevision = null;
      const pending = this.#pendingEnrollment.get(session);
      if (
        pending &&
        (confirmation?.session !== session ||
          confirmation.grant !== pending ||
          session.enrollmentGrant !== pending)
      )
        sessions[id]!.enrollmentGrant = null;
    }
    return {
      bootstraps: copy(this.#state.bootstraps),
      sessions,
      windows: copy(this.#state.windows),
    };
  }

  #isEmpty(): boolean {
    return (
      Object.keys(this.#state.bootstraps).length === 0 &&
      Object.keys(this.#state.sessions).length === 0 &&
      Object.keys(this.#state.windows).length === 0
    );
  }

  #rateLimited(waitMs: number): Response {
    return Response.json(
      {
        ok: false,
        error: {
          code: "PAIRING_RATE_LIMITED",
          message: "Too many pairing links were requested. Try again later.",
          isSafeToRetry: true,
          retryAfterSeconds: Math.max(1, Math.ceil(waitMs / 1000)),
        },
      },
      {
        status: 429,
        headers: {
          "cache-control": "no-store",
          "retry-after": String(Math.max(1, Math.ceil(waitMs / 1000))),
          "x-content-type-options": "nosniff",
        },
      },
    );
  }

  #redirect(sessionId: string, browserToken?: string): Response {
    return new Response(null, {
      status: 302,
      headers: {
        location: `${PAIRING_ORIGIN}/pair/${sessionId}`,
        ...(browserToken
          ? {
              "set-cookie": `${browserCookieName(sessionId)}=${browserToken}; Path=/; Secure; HttpOnly; SameSite=Lax`,
            }
          : {}),
        "cache-control": "no-store",
        "referrer-policy": "no-referrer",
      },
    });
  }

  #notValid(): Response {
    return noticePage(404, LINK_NOT_VALID, ASK_FOR_NEW_LINK);
  }

  #codeChanged(wantsCode: boolean): Response {
    return wantsCode
      ? plainText(410, "This code has changed.")
      : noticePage(410, "This code has changed", "Scan the current code on the open access page.");
  }
}

/** The part of the Cloudflare Durable Object state this object relies on. */
export interface PairingObjectContext {
  readonly storage: PairingStorage;
  getWebSockets(): readonly unknown[];
  acceptWebSocket(socket: unknown): void;
  waitUntil?(task: Promise<unknown>): void;
}

declare const WebSocketPair: { new (): { 0: PairingSocket; 1: PairingSocket } };

/** Cloudflare constructs one object per deployment and hands it every page request and poll. */
export class PairingSessionDurableObject {
  readonly #room: PairingRoom;

  constructor(context: PairingObjectContext, env?: PushEnv & { readonly APP_ENV?: string }) {
    const push = createPushPort(env ?? {});
    this.#room = new PairingRoom(
      {
        storage: context.storage,
        sockets: () => context.getWebSockets().map((socket) => socket as PairingSocket),
        accept: (socket) => context.acceptWebSocket(socket),
        ...(context.waitUntil
          ? { waitUntil: (task: Promise<unknown>) => context.waitUntil!(task) }
          : {}),
      },
      {
        hosted: env?.APP_ENV === "staging",
        webSocketPair: () => new WebSocketPair(),
        ...(push ? { push } : {}),
      },
    );
  }

  fetch(request: Request): Promise<Response> {
    return this.#room.handle(request);
  }

  webSocketMessage(socket: PairingSocket, message: string | ArrayBuffer): Promise<void> {
    return this.#room.webSocketMessage(socket, message);
  }

  webSocketClose(socket: PairingSocket): Promise<void> {
    return this.#room.webSocketClose(socket);
  }

  alarm(): Promise<void> {
    return this.#room.alarm();
  }
}
