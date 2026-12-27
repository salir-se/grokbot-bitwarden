import {
  CONNECTION_HANDLE_RE,
  decideApproval,
  DEFAULT_APPROVAL_POLICY,
  endAllOnDisconnect,
  type HostedDeliveryPort,
  type HostedEnrollmentGrant,
  isPlainRecord,
  parseHostedEnrollmentGrant,
  REQUEST_HANDLE_RE,
} from "@salir/gbb-common";

import type { LearningSql } from "./field-learning.ts";
import { HOSTED_PUBLIC_ORIGIN } from "./public-origin.ts";
import { type PairingPushPort, parsePushSubscription, type PushSubscription } from "./push.ts";

/**
 * Anonymous access page sessions behind `/pair/...` (ADR-032).
 *
 * Pure state types, timing/limit constants, parsers, and Durable Object storage
 * deserialization for `PairingRoom`.
 */

export const BOOTSTRAP_TTL_MS = 180_000;
export const CLAIMED_LINK_GRACE_MS = 300_000;
export const HANDOFF_TTL_MS = 30_000;
export const INITIAL_PAIRING_TTL_MS = 600_000;
export const MAX_ADMITTED_BROWSERS = 16;
export const IDLE_SESSION_TTL_MS = 86_400_000;
export const REVOKED_SESSION_TTL_MS = 900_000;
export const HEARTBEAT_PERSIST_INTERVAL_MS = 60_000;
export const PAIRING_NAMESPACE_NAME = "access-pages";
export const RATE_WINDOW_MS = 60_000;
export const MAX_BOOTSTRAPS_PER_CLIENT_MINUTE = 20;
export const MAX_LIVE_BOOTSTRAPS = 500;
export const MAX_LIVE_SESSIONS = 500;
/**
 * The fixed base of the Worker's internal room commands, which never leave the Worker and name
 * no public address. Links, QR codes and redirects use the origin of the request the room
 * receives instead; the Worker delivers every public request on the deployment's public origin.
 */
export const PAIRING_ORIGIN = HOSTED_PUBLIC_ORIGIN;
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
export interface LoginRequestRecord extends LoginRequestView {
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

export interface BootstrapRecord {
  expiresAt: number;
  claimedAt: number | null;
  sessionId: string | null;
  connection: string;
}

export interface NotificationSubscription {
  browserHash: string;
  accountRevision: number;
  subscription: PushSubscription;
}

export interface NotificationIntent {
  hash: string;
  requestId: string;
  accountRevision: number;
}

export interface CliHandoff {
  id: string;
  hash: string;
  issuer: string;
  generation: number;
  expiresAt: number;
  attempts: number;
}

export interface CliSource {
  controlHash: string;
  resumeHash: string;
  socketId: string;
  lastProofAt: number | null;
  unlocked: boolean;
  suspended: boolean;
}

export interface SessionRecord {
  sourceMode?: "webpage" | "cli";
  sourceGeneration?: number;
  cliHandoff?: CliHandoff | null;
  cli?: CliSource | null;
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

export interface ClientWindow {
  since: number;
  count: number;
}

export interface RoomState {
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
  readonly sql?: LearningSql;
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
  readonly routine?: import("./routine-webhook.ts").RoutineWebhook;
  readonly hosted?: boolean;
  readonly siteApprovals?: boolean;
  readonly mobileV2?: boolean;
  readonly localCli?: boolean;
  readonly push?: PairingPushPort;
  readonly random?: (size: number) => Uint8Array;
  readonly now?: () => number;
  /** Exists only in the Cloudflare runtime; tests supply their own pair. */
  readonly webSocketPair?: () => { 0: PairingSocket; 1: PairingSocket };
}

export const TOKEN_RE = /^[A-Za-z0-9_-]{16,128}$/;
export const OPAQUE_TOKEN_RE = /^[A-Za-z0-9_-]{22}$/;
export const CLIENT_ADDRESS_RE = /^[0-9a-f:.]{3,64}$/i;
export const STORAGE_KEY = "room";
export const SESSION_STORAGE_PREFIX = "room:session:";
export function sessionStorageKey(sessionId: string): string {
  return SESSION_STORAGE_PREFIX + sessionId;
}
export const BROWSER_COOKIE_PREFIX = "__Host-gbb-browser-";
/** Twenty-two characters carry 132 bits, so a link or page address cannot be guessed. */
export const TOKEN_CHARS = 22;
export const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
/**
 * The connection handle alphabet keeps lowercase letters and digits only, so a handle can
 * never collide with the redaction scanner's dash-shaped rendezvous pattern and can never
 * be mistaken for a page address, which draws from a different alphabet.
 */
export const HANDLE_ALPHABET = "0123456789abcdefghijklmnopqrstuvwxyz";
export const HANDLE_RE = CONNECTION_HANDLE_RE;
/** A display label is plain short text the page provides; it never holds keys or tokens. */
export const ACCOUNT_LABEL_RE = /^(?!$)[^\x00-\x1f\x7f]{1,80}$/;
/** Six digits, or the same six digits as the page displays them: two groups of three with a dash. */
export const CONFIRMATION_CODE_RE = /^[0-9]{3}-?[0-9]{3}$/;
/** A request handle is as unguessable as the page address; guessing learns nothing. */
export const REQUEST_ID_RE = REQUEST_HANDLE_RE;
/** A login names an https origin only: no user info, path, query, or fragment. */
export const WEBSITE_MAX_LENGTH = 270;
export const REASON_MAX_LENGTH = 200;

export const BOOTSTRAP_PAGE = /^\/pair\/(b\.[A-Za-z0-9_-]{16,128})$/;
export const BOOTSTRAP_CODE = /^\/pair\/(b\.[A-Za-z0-9_-]{16,128})\/qr\.svg$/;
export const JOIN_PAGE = /^\/pair\/join\/([A-Za-z0-9_-]{16,128})$/;
export const JOIN_CODE = /^\/pair\/qr\/join\/([A-Za-z0-9_-]{16,128})\.svg$/;
export const SESSION_PAGE = /^\/pair\/(s\.[A-Za-z0-9_-]{16,128})$/;
export const SESSION_SOCKET = /^\/pair\/(s\.[A-Za-z0-9_-]{16,128})\/ws$/;
export const INTERNAL_CONFIRM = "/pair/internal/confirm";
export const INTERNAL_STATUS = "/pair/internal/status";
/** The Worker's internal commands for login requests; a public request can never carry the header. */
export const INTERNAL_REQUEST_LOGIN = "/pair/internal/request-login";
export const INTERNAL_REQUEST_RESULT = "/pair/internal/request-result";
export const INTERNAL_BROWSER_ADMITTED = "/pair/internal/browser-admitted";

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

export const PLAIN_HEADERS: Readonly<Record<string, string>> = {
  "cache-control": "no-store",
  "content-type": "text/plain; charset=utf-8",
  "referrer-policy": "no-referrer",
  "x-content-type-options": "nosniff",
};

export const LINK_NOT_VALID = "This page link is not valid";
export const ASK_FOR_NEW_LINK = "Ask Grok Bot for a new pairing link.";
export const DISCONNECTED_HEADING = "This access page was disconnected";

export const isRecord = isPlainRecord;

export function exactFields(value: unknown, fields: string[]): value is Record<string, unknown> {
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

export function privateJson(value: unknown, status = 200): Response {
  return Response.json(value, {
    status,
    headers: {
      "cache-control": "no-store",
      "referrer-policy": "no-referrer",
      "x-content-type-options": "nosniff",
    },
  });
}

export function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

/**
 * The https origin a request may name: no user info, no path, query, or fragment; the
 * stored value is the normalized origin. Anything else is refused before it is stored.
 */
export function parseWebsite(value: unknown): string | null {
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
    url.hostname === "" ||
    url.hostname.length > 253
  ) {
    return null;
  }
  return url.origin;
}

/** Control characters never reach a request; after removal the reason stays bounded. */
export function parseReason(value: unknown): string | null {
  if (typeof value !== "string" || value.length > REASON_MAX_LENGTH + REASON_MAX_LENGTH) {
    return null;
  }
  const cleaned = value.replaceAll(/[\u0000-\u001f\u007f]/g, "");
  return cleaned.length <= REASON_MAX_LENGTH ? cleaned : null;
}

/** Only a record of the exact shape, with exactly one lifetime, is ever kept. */
export function isLoginRequestRecord(value: unknown): value is LoginRequestRecord {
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
export function sweepRequests(session: SessionRecord, now: number): boolean {
  let changed = false;
  for (const request of session.requests) {
    if (request.state === "pending" && now >= request.expiresAt) {
      request.state = "expired";
      changed = true;
    }
  }
  return changed;
}

export function requestView(record: LoginRequestRecord): LoginRequestView {
  return { id: record.id, website: record.website, reason: record.reason, state: record.state };
}

/** The rolling-hour count needs only the newest requests: at most twenty exist per hour. */
export function pruneRequests(session: SessionRecord): void {
  if (session.requests.length > MAX_LOGIN_REQUESTS_PER_HOUR) {
    session.requests = session.requests.slice(0, MAX_LOGIN_REQUESTS_PER_HOUR);
  }
  session.notificationIntents = session.notificationIntents.filter((intent) =>
    session.requests.some((request) => request.id === intent.requestId),
  );
}

export function emptyState(): RoomState {
  return { bootstraps: {}, sessions: {}, windows: {} };
}

export function readSessionRecord(
  sessionId: string,
  raw: unknown,
  bootstraps: Record<string, BootstrapRecord>,
): SessionRecord | null {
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
    return null;
  }
  const recordedState = typeof raw.state === "string" ? raw.state : "opened";
  const restoredState = PAIRING_SESSION_STATES.has(recordedState as PairingSessionState)
    ? (recordedState as PairingSessionState)
    : "opened";
  const restoredBoundAt = isFiniteNumber(raw.boundAt) ? raw.boundAt : null;
  const completedBinding =
    (restoredState === "active" || restoredState === "suspended") && restoredBoundAt !== null;
  const originalClaim = Object.values(bootstraps).find(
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
  const restored: SessionRecord = {
    handoffCode:
      typeof raw.handoffCode === "string" && TOKEN_RE.test(raw.handoffCode) ? raw.handoffCode : "",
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
  restored.sourceGeneration =
    Number.isSafeInteger(raw.sourceGeneration) && (raw.sourceGeneration as number) >= 0
      ? (raw.sourceGeneration as number)
      : 0;
  restored.sourceMode = raw.sourceMode === "cli" ? "cli" : "webpage";
  const cli = raw.cli;
  const hex = (value: unknown) => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
  restored.cli =
    isRecord(cli) &&
    hex(cli.controlHash) &&
    hex(cli.resumeHash) &&
    typeof cli.socketId === "string" &&
    (cli.socketId === "" || OPAQUE_TOKEN_RE.test(cli.socketId)) &&
    (cli.lastProofAt === null || (isFiniteNumber(cli.lastProofAt) && cli.lastProofAt >= 0)) &&
    typeof cli.unlocked === "boolean" &&
    typeof cli.suspended === "boolean"
      ? {
          controlHash: cli.controlHash as string,
          resumeHash: cli.resumeHash as string,
          socketId: cli.socketId,
          lastProofAt: cli.lastProofAt as number | null,
          unlocked: cli.unlocked,
          suspended: cli.suspended,
        }
      : null;
  const handoff = raw.cliHandoff;
  restored.cliHandoff =
    isRecord(handoff) &&
    typeof handoff.id === "string" &&
    OPAQUE_TOKEN_RE.test(handoff.id) &&
    hex(handoff.hash) &&
    hex(handoff.issuer) &&
    handoff.generation === restored.sourceGeneration &&
    isFiniteNumber(handoff.expiresAt) &&
    Number.isInteger(handoff.attempts) &&
    (handoff.attempts as number) >= 0 &&
    (handoff.attempts as number) <= 5
      ? {
          id: handoff.id,
          hash: handoff.hash as string,
          issuer: handoff.issuer as string,
          generation: handoff.generation as number,
          expiresAt: handoff.expiresAt,
          attempts: handoff.attempts as number,
        }
      : null;
  if (restored.sourceMode === "cli" && !restored.cli) {
    restored.sourceMode = "webpage";
    restored.state = restored.state === "revoked" ? "revoked" : "suspended";
    restored.policy = endAllOnDisconnect(restored.policy);
    restored.sourceGeneration = Math.min(Number.MAX_SAFE_INTEGER, restored.sourceGeneration + 1);
    for (const request of restored.requests)
      if (request.state === "pending") request.state = "expired";
  }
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
  return restored;
}

/** Reconstructs the logical room state from either sharded or legacy inline storage records. */
export function reconstructStoredRoom(records: ReadonlyMap<string, unknown>): RoomState {
  const rawRoom = records.get(STORAGE_KEY);
  if (!isRecord(rawRoom)) return emptyState();
  const bootstraps = isRecord(rawRoom.bootstraps)
    ? (rawRoom.bootstraps as Record<string, BootstrapRecord>)
    : {};
  const windows = isRecord(rawRoom.windows)
    ? (rawRoom.windows as Record<string, ClientWindow>)
    : {};
  if (isRecord(rawRoom.sessions)) {
    return {
      bootstraps,
      sessions: rawRoom.sessions as Record<string, SessionRecord>,
      windows,
    };
  }
  const sessions: Record<string, SessionRecord> = {};
  if (Array.isArray(rawRoom.sessionIds)) {
    for (const id of rawRoom.sessionIds) {
      if (typeof id !== "string") continue;
      const entry = records.get(sessionStorageKey(id));
      if (isRecord(entry)) sessions[id] = entry as unknown as SessionRecord;
    }
  }
  return { bootstraps, sessions, windows };
}

/** Only well-formed stored records are kept, so a damaged store cannot crash the object. */
export function readState(value: unknown): RoomState {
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
    const restored = readSessionRecord(sessionId, raw, state.bootstraps);
    if (restored !== null) state.sessions[sessionId] = restored;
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

export function token(random: (size: number) => Uint8Array, alphabet = ALPHABET): string {
  let text = "";
  for (const byte of random(TOKEN_CHARS)) text += alphabet[byte % alphabet.length]!;
  return text;
}

/** The opaque connection handle Grok Bot's side uses to refer to this pairing connection. */
export function connectionHandle(random: (size: number) => Uint8Array): string {
  return `c.${token(random, HANDLE_ALPHABET)}`;
}
