import {
  ALLOWANCE_DURATION_NAMES,
  type AllowanceDuration,
  approvalModeOf,
  decideApproval,
  decideBitwardenRelease,
  DEFAULT_APPROVAL_POLICY,
  endAllOnDisconnect,
  grantTimedAllowance,
  grantUntilDisconnect,
  HOSTED_CHANNEL,
  HOSTED_EVENT_WAIT_SECONDS,
  HOSTED_MAX_FRAME_BYTES,
  HOSTED_MAX_WAIT_MS,
  HOSTED_RECEIVER_PATH,
  type HostedDeliveryPort,
  type HostedEnrollmentGrant,
  type HostedFillAllowance,
  type HostedFillCommand,
  isCanonicalUuid,
  mergeApprovalPolicies,
  parseFieldSelection,
  parseHostedOwnerCommand,
  parseHostedTeachingPoint,
  stopAllowance,
} from "@salir/gbb-common";
import { parseStrictBooleanFlag } from "@salir/gbb-common/config";
import { renderSVG } from "uqr";

import type { BrowserAction } from "./browser-sessions.ts";
import { FieldLearningStore } from "./field-learning.ts";
import { HostedDeliveryHub } from "./hosted-delivery.ts";
import { notificationAsset, resumePage } from "./notification-assets.ts";
import { ACCESS_PAGE_HEADERS, accessPage, noticePage, pairingAsset } from "./pairing-page.ts";
import {
  ACCOUNT_LABEL_RE,
  ASK_FOR_NEW_LINK,
  BOOTSTRAP_CODE,
  BOOTSTRAP_PAGE,
  BOOTSTRAP_TTL_MS,
  type BootstrapRecord,
  BROWSER_COOKIE_PREFIX,
  CLAIMED_LINK_GRACE_MS,
  CLIENT_ADDRESS_RE,
  CONFIRMATION_CODE_RE,
  CONFIRMATION_TTL_MS,
  connectionHandle,
  DISCONNECTED_HEADING,
  emptyState,
  exactFields,
  HANDLE_RE,
  HANDOFF_TTL_MS,
  HEARTBEAT_PERSIST_INTERVAL_MS,
  IDLE_SESSION_TTL_MS,
  INITIAL_PAIRING_TTL_MS,
  INTERNAL_BROWSER_ADMITTED,
  INTERNAL_CONFIRM,
  INTERNAL_REQUEST_LOGIN,
  INTERNAL_REQUEST_RESULT,
  INTERNAL_STATUS,
  isFiniteNumber,
  isRecord,
  JOIN_CODE,
  JOIN_PAGE,
  LINK_NOT_VALID,
  LOGIN_REQUEST_STATES,
  type LoginRequestPortError,
  type LoginRequestRecord,
  type LoginRequestState,
  type LoginRequestView,
  MAX_ADMITTED_BROWSERS,
  MAX_BOOTSTRAPS_PER_CLIENT_MINUTE,
  MAX_CONFIRMATION_ATTEMPTS,
  MAX_LIVE_BOOTSTRAPS,
  MAX_LIVE_SESSIONS,
  MAX_LOGIN_REQUESTS_PER_HOUR,
  MAX_PENDING_LOGIN_REQUESTS,
  notificationBody,
  type NotificationSubscription,
  OPAQUE_TOKEN_RE,
  PAIRING_CLIENT_HEADER,
  PAIRING_INTERNAL_HEADER,
  PAIRING_NAMESPACE_NAME,
  PAIRING_ORIGIN,
  PAIRING_SESSION_STATES,
  type PairingAttemptView,
  type PairingRoomOptions,
  type PairingRuntime,
  type PairingSessionPort,
  type PairingSessionState,
  type PairingSocket,
  type PairingStorage,
  parseReason,
  parseWebsite,
  PLAIN_HEADERS,
  privateJson,
  pruneRequests,
  RATE_HOUR_MS,
  RATE_WINDOW_MS,
  readSessionRecord,
  readState,
  reconstructStoredRoom,
  REQUEST_ID_RE,
  REQUEST_TTL_MS,
  requestView,
  REVOKED_SESSION_TTL_MS,
  type RoomState,
  SESSION_PAGE,
  SESSION_SOCKET,
  SESSION_STORAGE_PREFIX,
  type SessionRecord,
  sessionStorageKey,
  STORAGE_KEY,
  sweepRequests,
  token,
  TOKEN_RE,
} from "./pairing-state.ts";
import type { PublicOriginEnv } from "./public-origin.ts";
import {
  createPushPort,
  type PairingPushPort,
  parsePushSubscription,
  type PushDeliverySummary,
  type PushEnv,
  type PushOutcome,
} from "./push.ts";
import { createRoutineWebhook } from "./routine-webhook.ts";

export {
  BOOTSTRAP_TTL_MS,
  CLAIMED_LINK_GRACE_MS,
  CONFIRMATION_TTL_MS,
  HANDOFF_TTL_MS,
  HEARTBEAT_PERSIST_INTERVAL_MS,
  IDLE_SESSION_TTL_MS,
  INITIAL_PAIRING_TTL_MS,
  INTERNAL_BROWSER_ADMITTED,
  LOGIN_REQUEST_STATES,
  type LoginRequestPortError,
  type LoginRequestState,
  type LoginRequestView,
  MAX_ADMITTED_BROWSERS,
  MAX_BOOTSTRAPS_PER_CLIENT_MINUTE,
  MAX_CONFIRMATION_ATTEMPTS,
  MAX_LIVE_BOOTSTRAPS,
  MAX_LIVE_SESSIONS,
  MAX_LOGIN_REQUESTS_PER_HOUR,
  MAX_PENDING_LOGIN_REQUESTS,
  notificationBody,
  PAIRING_CLIENT_HEADER,
  PAIRING_INTERNAL_HEADER,
  PAIRING_NAMESPACE_NAME,
  PAIRING_ORIGIN,
  PAIRING_SESSION_STATES,
  type PairingAttemptView,
  type PairingRoomOptions,
  type PairingRuntime,
  type PairingSessionPort,
  type PairingSessionState,
  type PairingSocket,
  type PairingStorage,
  RATE_HOUR_MS,
  RATE_WINDOW_MS,
  reconstructStoredRoom,
  REQUEST_TTL_MS,
  REVOKED_SESSION_TTL_MS,
  SESSION_STORAGE_PREFIX,
  sessionStorageKey,
};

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
  | ({ type: "browser.sessions" } & BrowserAction)
  | { readonly type: "poll" }
  | { readonly type: "cli.handoff" }
  | { readonly type: "source.page"; readonly label: string }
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

  if (value.type === "browser.sessions") {
    const action = value.action;
    if (
      action === "routine.remove" &&
      exactFields(value, ["type", "action", "id"]) &&
      isCanonicalUuid(value.id)
    )
      return { type: value.type, action, id: value.id };
    if (
      action === "routine.connect" &&
      exactFields(value, ["type", "action", "id", "url", "key"]) &&
      isCanonicalUuid(value.id) &&
      typeof value.url === "string" &&
      value.url.length <= 2048 &&
      typeof value.key === "string" &&
      value.key.length <= 2048
    )
      return { type: value.type, action, id: value.id, url: value.url, key: value.key };
    if (
      action === "manage" &&
      exactFields(value, ["type", "action", "website"]) &&
      typeof value.website === "string" &&
      parseWebsite(value.website) === value.website
    )
      return { type: value.type, action, website: value.website };
    if (
      action === "clear" &&
      exactFields(value, ["type", "action", "id"]) &&
      isCanonicalUuid(value.id)
    )
      return { type: value.type, action, id: value.id };
    if (
      (action === "enable" || action === "refresh" || action === "emergency" || action === "all") &&
      exactFields(value, ["type", "action"])
    )
      return { type: value.type, action };
    return null;
  }
  if (value.type === "poll") {
    return Object.keys(value).length === 1 ? { type: "poll" } : null;
  }
  if (
    value.type === "bind" ||
    value.type === "disconnect" ||
    value.type === "account.disconnect" ||
    value.type === "lock" ||
    value.type === "cli.handoff"
  ) {
    return Object.keys(value).length === 1 ? { type: value.type } : null;
  }
  if (value.type === "unlocked" || value.type === "source.page") {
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
    return { type: value.type, label };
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
  #persistedRoot = "";
  readonly #persistedSessions = new Map<string, string>();
  readonly #persistedLastSeen = new Map<string, number>();
  #lastHostedSweepAt = -Infinity;
  readonly #runtime: PairingRuntime;
  readonly #random: (size: number) => Uint8Array;
  readonly #now: () => number;
  readonly #webSocketPair: () => { 0: PairingSocket; 1: PairingSocket };
  readonly #push: PairingPushPort | null;
  readonly #hosted: HostedDeliveryHub | null;
  readonly #learning: FieldLearningStore | null;
  readonly #siteApprovals: boolean;
  readonly #mobileV2: boolean;
  readonly #localCli: boolean;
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
    this.#siteApprovals = options.hosted === true && options.siteApprovals === true;
    this.#mobileV2 = options.mobileV2 === true;
    this.#localCli = options.localCli === true;
    this.#learning =
      options.hosted && runtime.storage.sql ? new FieldLearningStore(runtime.storage.sql) : null;
    this.#hosted = options.hosted
      ? new HostedDeliveryHub(
          runtime,
          {
            ...(options.routine ? { routine: options.routine } : {}),
            collectPattern: (pattern) => this.#learning?.collect(pattern, this.#now()),
            owner: (socket) => {
              const id = this.#attachment(socket),
                session = id ? this.#state.sessions[id] : undefined;
              if (
                !session ||
                session.sourceMode === "cli" ||
                this.#isCliSocket(socket) ||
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
                sourceGeneration: session.sourceGeneration ?? 0,
                sourceLive: this.#sourceLive(id!, session, socket),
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
              const sessionId = Object.keys(this.#state.sessions).find(
                (id) => this.#state.sessions[id] === session,
              );
              if (
                !session ||
                !sessionId ||
                !record?.hosted ||
                record.state !== "pending" ||
                this.#fillAllowance(session)?.revision !== allowanceRevision ||
                this.#now() >= record.expiresAt ||
                this.#effectiveState(sessionId, session) !== "active"
              )
                return;
              record.state = "auto_approved";
              await this.#save();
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
                this.#now() >= record.expiresAt ||
                (decision === "approve" && this.#effectiveStateOf(session) !== "active")
              )
                return;
              record.state =
                decision === "approve" ? "approved" : decision === "denied" ? "denied" : "expired";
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
      path === "/pair/heartbeat-worker.js" ||
      path === "/pair/brand.png" ||
      path.startsWith("/pair/fonts/")
    ) {
      if (request.method !== "GET")
        return plainText(405, "This file is read-only.", { allow: "GET" });
      return pairingAsset(path) ?? this.#notValid();
    }

    if (path === "/pair/receiver-cleanup") {
      if (
        !this.#hosted ||
        request.method !== "POST" ||
        !/^chrome-extension:\/\/[a-p]{32}$/.test(request.headers.get("origin") ?? "") ||
        request.headers.get("content-type") !== "application/json" ||
        Number(request.headers.get("content-length")) > 256
      )
        return this.#notValid();
      const body = await notificationBody(request, 256);
      if (
        !exactFields(body, ["action", "token"]) ||
        !isCanonicalUuid(body.token) ||
        (body.action !== "register" &&
          body.action !== "poll" &&
          body.action !== "cleared" &&
          body.action !== "request" &&
          body.action !== "failed")
      )
        return privateJson({ state: "unavailable" });
      await this.#load();
      const state = await this.#hosted.cleanupReceipt(body.token, body.action);
      return privateJson({ state });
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
      if (!this.#hosted.canAcceptReceiver()) return plainText(503, "Receiver unavailable.");
      const pair = this.#webSocketPair();
      this.#runtime.accept(pair[1]);
      this.#hosted.openReceiver(pair[1]);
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
      if (body.action === "pending_events" && exactFields(body, ["action", "connection"]))
        return privateJson(await this.#hosted.events(body.connection));
      if (
        body.action === "wait_event" &&
        exactFields(body, ["action", "connection", "operation_id", "timeout_seconds"]) &&
        isCanonicalUuid(body.operation_id) &&
        typeof body.timeout_seconds === "number" &&
        Number.isInteger(body.timeout_seconds) &&
        body.timeout_seconds >= 1 &&
        body.timeout_seconds <= HOSTED_EVENT_WAIT_SECONDS
      )
        return privateJson(
          await this.#hosted.events(body.connection, {
            operation_id: body.operation_id,
            timeout_seconds: body.timeout_seconds,
          }),
        );
      if (
        body.action === "register_webhook" &&
        exactFields(body, ["action", "connection", "routineId"]) &&
        (body.routineId === null || isCanonicalUuid(body.routineId))
      ) {
        return privateJson(await this.#hosted.registerWebhook(body.connection, body.routineId));
      }
      if (
        body.action === "cleanup" &&
        exactFields(body, ["action", "connection", "website", "idempotencyKey"]) &&
        typeof body.website === "string" &&
        parseWebsite(body.website) === body.website &&
        isCanonicalUuid(body.idempotencyKey)
      )
        return privateJson(
          await this.#hosted.cleanup(body.connection, body.website, body.idempotencyKey),
        );
      if (body.action === "pair" && exactFields(body, ["action", "connection"])) {
        const result = await this.#hosted.pair(body.connection);
        await this.#armAlarm();
        return privateJson(result);
      }
      if (
        body.action === "teach" &&
        exactFields(body, ["action", "connection", "website", "point"]) &&
        typeof body.website === "string" &&
        parseWebsite(body.website) === body.website
      ) {
        try {
          const point = parseHostedTeachingPoint(body.point);
          const result = await this.#hosted.teach(body.connection, body.website, point);
          await this.#armAlarm();
          return privateJson(result);
        } catch {
          return privateJson({ state: "unavailable" });
        }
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
        const result = await this.#hosted.accounts(body.connection, body.website as string);
        await this.#armAlarm();
        return privateJson(result);
      }
      if (body.action === "fill") {
        const { action, wait_ms = 0, ...command } = body;
        try {
          const required = ["connection", "website", "mode", "idempotency_key"];
          if (
            typeof wait_ms !== "number" ||
            !Number.isInteger(wait_ms) ||
            wait_ms < 0 ||
            wait_ms > HOSTED_MAX_WAIT_MS ||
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
          return privateJson(await this.#hosted.waitForChange(body.connection, result, wait_ms));
        } catch {
          return privateJson({ state: "unavailable" });
        }
      }
      return this.#notValid();
    }
    if (path === INTERNAL_BROWSER_ADMITTED) {
      if (!request.headers.has(PAIRING_INTERNAL_HEADER)) return this.#notValid();
      if (request.method !== "POST") return plainText(405, "Use POST.", { allow: "POST" });
      const body = (await request.json().catch(() => null)) as unknown;
      if (
        !isRecord(body) ||
        typeof body.sessionId !== "string" ||
        !SESSION_PAGE.test(`/pair/${body.sessionId}`) ||
        typeof body.token !== "string" ||
        !OPAQUE_TOKEN_RE.test(body.token)
      ) {
        return privateJson({ admitted: false });
      }
      await this.#load();
      const session = this.#liveSession(body.sessionId, this.#now());
      if (!session || session.state === "revoked" || session.browserHashes.length === 0) {
        return privateJson({ admitted: false });
      }
      const digest = await sha256Hex(body.token);
      let admitted = false;
      for (const stored of session.browserHashes) {
        if (sameDigest(stored, digest)) admitted = true;
      }
      return privateJson({ admitted });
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

    if (path === "/pair/cli/claim") return this.#claimCli(request);
    const cliSocket = /^\/pair\/cli\/(s\.[A-Za-z0-9_-]{22})\/ws$/.exec(path);
    if (cliSocket) return this.#openCli(request, cliSocket[1]!);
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
      return accessPage(this.#mobileV2, this.#siteApprovals);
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
    if (
      this.#isCliSocket(socket) &&
      typeof message === "string" &&
      message.includes(HOSTED_CHANNEL)
    )
      return;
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
    const generation = value.sourceGeneration;
    delete value.sourceGeneration;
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
    const cliSocket = this.#isCliSocket(socket);
    if (parsed.type !== "poll" && (generation ?? 0) !== (session.sourceGeneration ?? 0)) return;
    if (cliSocket && parsed.type === "policy.set" && !this.#sourceLive(sessionId, session, socket))
      return;
    if (
      cliSocket &&
      ["bind", "cli.handoff", "source.page", "policy.sync", "account.disconnect"].includes(
        parsed.type,
      )
    )
      return;
    if (
      !cliSocket &&
      session.sourceMode === "cli" &&
      ["unlocked", "bind", "policy.set", "policy.stop", "policy.sync", "request.decide"].includes(
        parsed.type,
      )
    )
      return;
    session.lastSeenAt = now;
    switch (parsed.type) {
      case "browser.sessions": {
        if (!this.#hosted || cliSocket || session.sourceMode === "cli" || !this.#bound(session))
          return;
        if (parsed.action === "emergency") {
          // No suspension point between authorizing the order and marking the session revoked.
          try {
            this.#hosted.emergency(socket);
          } finally {
            await this.#revoke(sessionId, now);
          }
          return;
        }
        if (parsed.action === "all") {
          session.policy = stopAllowance(session.policy);
          session.fillPolicyRevision = null;
        }
        try {
          await this.#hosted.browserAction(socket, parsed);
        } finally {
          if (parsed.action === "all") {
            await this.#save();
            await this.#hosted.policyChanged(session.connectionHandle);
            this.#broadcast(sessionId, now);
          }
        }
        return;
      }
      case "cli.handoff": {
        if (
          !this.#localCli ||
          cliSocket ||
          session.sourceMode === "cli" ||
          !this.#bound(session) ||
          !this.#socketUnlocked(socket, session) ||
          !this.#sourceLive(sessionId, session, socket)
        )
          return;
        const id = token(this.#random),
          code = `h.${id}.${token(this.#random)}`;
        const hash = await sha256Hex(code);
        if (
          !this.#socketUnlocked(socket, session) ||
          this.#state.sessions[sessionId]?.sourceMode === "cli" ||
          this.#ended(sessionId)
        )
          return;
        const attachment = socket.deserializeAttachment() as { browserHash: string };
        session.cliHandoff = {
          id,
          hash,
          issuer: attachment.browserHash,
          generation: session.sourceGeneration ?? 0,
          expiresAt: this.#now() + HANDOFF_TTL_MS,
          attempts: 0,
        };
        await this.#save();
        if (session.cliHandoff?.id === id && this.#socketUnlocked(socket, session))
          socket.send(
            JSON.stringify({
              type: "cli.handoff",
              code,
              expiresInMs: HANDOFF_TTL_MS,
              accountRevision: revision,
              sourceGeneration: session.sourceGeneration ?? 0,
            }),
          );
        return;
      }
      case "source.page": {
        if (!this.#localCli || cliSocket || !this.#bound(session) || session.sourceMode !== "cli")
          return;
        this.#selectSource(sessionId, session, "webpage");
        session.accountLabel = parsed.label;
        this.#markUnlocked(socket, revision);
        this.#markProof(socket, this.#now());
        session.state = "active";
        await this.#hosted?.invalidate(session.connectionHandle);
        await this.#save();
        this.#broadcast(sessionId, this.#now());
        return;
      }
      case "poll": {
        if (cliSocket) {
          if (generation === (session.sourceGeneration ?? 0) && session.cli?.unlocked) {
            session.cli.lastProofAt = now;
            session.cli.suspended = false;
            session.state = "active";
            this.#markUnlocked(socket, revision);
          }
          await this.#save();
          socket.send(JSON.stringify(this.#stateMessage(sessionId, now)));
          return;
        }
        // The heartbeat: only an unlocked, non-passive copy proves the source is still there.
        if (this.#socketUnlocked(socket, session)) this.#markProof(socket, now);
        let dirty = false;
        if (!session.handoffCode || now >= session.handoffExpiresAt) {
          session.handoffCode = token(this.#random);
          session.handoffExpiresAt = now + HANDOFF_TTL_MS;
          dirty = true;
        }
        // A poll is also when a pending request visibly ages past its window.
        if (sweepRequests(session, now)) dirty = true;
        const lastSaved = this.#persistedLastSeen.get(sessionId) ?? -Infinity;
        if (dirty || now - lastSaved >= HEARTBEAT_PERSIST_INTERVAL_MS) {
          await this.#save();
        }
        socket.send(JSON.stringify(this.#stateMessage(sessionId, now)));
        return;
      }
      case "unlocked": {
        if (cliSocket && session.cli) {
          session.cli.unlocked = true;
          session.cli.suspended = false;
          session.cli.lastProofAt = now;
          session.accountLabel = parsed.label;
          session.state = "active";
          this.#markUnlocked(socket, revision);
          await this.#save();
          this.#broadcast(sessionId, now);
          return;
        }
        this.#markUnlocked(socket, revision);
        // The unlock report is the source's first proof, so a fresh unlock is never suspended.
        this.#markProof(socket, now);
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
        session.cli = null;
        session.cliHandoff = null;
        session.sourceMode = "webpage";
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
        if (this.#hosted && !cliSocket) {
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
          (parsed.decision === "denied" ||
            (this.#socketUnlocked(socket, session) &&
              this.#sourceLive(sessionId, session, socket))) &&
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
        if (cliSocket && session.cli) {
          session.cli.unlocked = false;
          session.cli.lastProofAt = null;
          session.policy = endAllOnDisconnect(session.policy);
          session.sourceGeneration = (session.sourceGeneration ?? 0) + 1;
          session.state = "suspended";
          this.#withdrawCliRequests(session);
          await this.#save();
          this.#broadcast(sessionId, now);
        }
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

    session.lastSeenAt = this.#now();
    if (this.#isCliSocket(socket) && session.cli) {
      session.state = "suspended";
      await this.#save();
      this.#broadcast(sessionId, this.#now());
      return;
    }
    this.#markUnlocked(socket, null);
    const saved = await this.#reconcileSources();
    if (!saved && this.#openCopies(sessionId) === 0) {
      await this.#save();
    }
  }

  /** Removes what has expired and re-arms itself while anything is left to remove later. */
  async alarm(): Promise<void> {
    await this.#load(true);
    await this.#armAlarm();
  }

  async #load(cleanup = false): Promise<RoomState> {
    const loading = (this.#loading ??= (async () => {
      this.#persistedRoot = "";
      this.#persistedSessions.clear();
      this.#persistedLastSeen.clear();
      const rawRoom = await this.#runtime.storage.get(STORAGE_KEY);
      let legacyInline = false;
      if (isRecord(rawRoom) && Array.isArray(rawRoom.sessionIds) && !isRecord(rawRoom.sessions)) {
        const state = readState({ bootstraps: rawRoom.bootstraps, windows: rawRoom.windows });
        const ids: string[] = [];
        const seen = new Set<string>();
        for (const candidate of rawRoom.sessionIds) {
          if (
            typeof candidate === "string" &&
            !seen.has(candidate) &&
            SESSION_PAGE.test(`/pair/${candidate}`)
          ) {
            seen.add(candidate);
            ids.push(candidate);
            if (ids.length >= MAX_LIVE_SESSIONS) break;
          }
        }
        const rawSessions = await Promise.all(
          ids.map((id) => this.#runtime.storage.get(sessionStorageKey(id))),
        );
        for (let i = 0; i < ids.length; i += 1) {
          const id = ids[i]!;
          const parsed = readSessionRecord(id, rawSessions[i], state.bootstraps);
          if (parsed !== null) {
            state.sessions[id] = parsed;
            this.#persistedSessions.set(id, JSON.stringify(parsed));
            this.#persistedLastSeen.set(id, parsed.lastSeenAt);
          }
        }
        this.#state = state;
        if (rawRoom.sessionIds.length === Object.keys(state.sessions).length) {
          this.#persistedRoot = JSON.stringify({
            bootstraps: state.bootstraps,
            windows: state.windows,
            sessionIds: Object.keys(state.sessions),
          });
        }
      } else {
        this.#state = readState(rawRoom);
        legacyInline = isRecord(rawRoom) && isRecord(rawRoom.sessions);
      }
      let migrated = false;
      if (this.#hosted)
        for (const session of Object.values(this.#state.sessions))
          if (
            session.sourceMode !== "cli" &&
            (session.fillPolicyVersion !== 1 ||
              (!decideApproval(session.policy, { nowMs: this.#now() }).promptOwner &&
                session.fillPolicyRevision !== (session.policy as { revision: number }).revision))
          ) {
            session.policy = stopAllowance(session.policy);
            session.fillPolicyVersion = 1;
            session.fillPolicyRevision = null;
            migrated = true;
          }
      if (legacyInline || migrated) await this.#writeShardedSnapshot(this.#snapshot());
    })());
    try {
      await loading;
    } catch (error) {
      if (this.#loading === loading) this.#loading = null;
      throw error;
    }
    await this.#expireDue();
    await this.#reconcileCli();
    await this.#reconcileSources();
    if (cleanup) await this.#cleanup();
    if (this.#hosted && (cleanup || this.#now() - this.#lastHostedSweepAt >= 5_000)) {
      this.#lastHostedSweepAt = this.#now();
      await this.#hosted.sweep();
    }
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

    const pageUrl = `${new URL(request.url).origin}/pair/${link}`;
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
    const origin = new URL(request.url).origin;
    if (record.sessionId !== null)
      return wantsCode
        ? plainText(410, "This pairing link has expired.")
        : this.#redirect(origin, record.sessionId);
    if (wantsCode) return svg(renderSVG(`${origin}/pair/${link}`, { ecc: "M", border: 2 }));
    return this.#claim(origin, record, now);
  }

  /** The first open turns the link into one page address with its first handoff code. */
  async #claim(origin: string, record: BootstrapRecord, now: number): Promise<Response> {
    const cookie = token(this.#random);
    const browserHash = await sha256Hex(cookie);
    // Hashing yields: another request may already have reserved this pairing attempt.
    if (record.sessionId !== null) return this.#redirect(origin, record.sessionId);
    if (this.#now() > record.expiresAt)
      return noticePage(410, "This pairing link has expired", ASK_FOR_NEW_LINK);
    if (Object.keys(this.#state.sessions).length >= MAX_LIVE_SESSIONS) {
      await this.#cleanup();
    }
    if (Object.keys(this.#state.sessions).length >= MAX_LIVE_SESSIONS) {
      let evictId: string | null = null;
      let oldestSeen = Infinity;
      for (const [id, existing] of Object.entries(this.#state.sessions)) {
        if (
          existing.state === "revoked" &&
          this.#openCopies(id) === 0 &&
          existing.lastSeenAt < oldestSeen
        ) {
          oldestSeen = existing.lastSeenAt;
          evictId = id;
        }
      }
      if (evictId !== null) {
        delete this.#state.sessions[evictId];
      } else {
        return plainText(503, "Too many active pairing sessions. Try again in a moment.", {
          "retry-after": "60",
        });
      }
    }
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
      : this.#redirect(origin, sessionId, cookie);
  }

  async #join(
    state: RoomState,
    code: string,
    wantsCode: boolean,
    request: Request,
    now: number,
  ): Promise<Response> {
    if (request.method !== "GET") return plainText(405, "Use GET.", { allow: "GET" });
    const origin = new URL(request.url).origin;
    const sessionId = Object.entries(state.sessions).find(
      ([, session]) => session.handoffCode === code && now < session.handoffExpiresAt,
    )?.[0];
    if (!sessionId || !this.#liveSession(sessionId, now)) return this.#codeChanged(wantsCode);
    const session = state.sessions[sessionId]!;
    if (session.state === "revoked") return this.#codeChanged(wantsCode);
    if (wantsCode) {
      return svg(renderSVG(`${origin}/pair/join/${code}`, { ecc: "M", border: 2 }));
    }
    if (await this.#browserAdmitted(request, sessionId)) {
      await this.#expireDue();
      return this.#ended(sessionId)
        ? this.#disconnected(session)
        : this.#redirect(origin, sessionId);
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
    return this.#redirect(origin, sessionId, cookie);
  }

  #cliRefused(): Response {
    return privateJson({ error: "CLI_UNAVAILABLE" }, 403);
  }

  #withdrawCliRequests(session: SessionRecord): void {
    for (const request of session.requests)
      if (request.state === "pending") request.state = "expired";
  }

  #selectSource(id: string, session: SessionRecord, mode: "webpage" | "cli"): void {
    session.sourceGeneration = (session.sourceGeneration ?? 0) + 1;
    session.sourceMode = mode;
    session.cliHandoff = null;
    session.policy = endAllOnDisconnect(session.policy);
    session.fillPolicyRevision = null;
    session.state = "suspended";
    this.#withdrawCliRequests(session);
    for (const socket of this.#runtime.sockets())
      if (this.#attachment(socket) === id) this.#markUnlocked(socket, null);
    if (mode === "webpage") session.cli = null;
  }

  async #reconcileCli(): Promise<void> {
    let changed = false;
    for (const session of Object.values(this.#state.sessions)) {
      if (session.sourceMode !== "cli" || !session.cli) continue;
      const cli = session.cli,
        age = cli.lastProofAt === null ? 0 : this.#now() - cli.lastProofAt;
      if (!this.#localCli || (cli.unlocked && age >= 60000)) {
        cli.unlocked = false;
        cli.lastProofAt = null;
        session.sourceGeneration = (session.sourceGeneration ?? 0) + 1;
        session.policy = endAllOnDisconnect(session.policy);
        session.state = "suspended";
        this.#withdrawCliRequests(session);
        if (!this.#localCli) {
          session.cli = null;
          session.sourceMode = "webpage";
        }
        changed = true;
      } else if (cli.unlocked && age > 5000 && !cli.suspended) {
        cli.suspended = true;
        session.state = "suspended";
        this.#withdrawCliRequests(session);
        changed = true;
      }
    }
    if (changed) await this.#save();
  }

  async #claimCli(request: Request): Promise<Response> {
    if (!this.#localCli || request.method !== "POST") return this.#cliRefused();
    const body = await notificationBody(request, 512);
    if (!exactFields(body, ["code"]) || typeof body.code !== "string") return this.#cliRefused();
    const parts = /^h\.([A-Za-z0-9_-]{22})\.([A-Za-z0-9_-]{22})$/.exec(body.code);
    if (!parts) return this.#cliRefused();
    const found = Object.entries(this.#state.sessions).find(
      ([, value]) => value.cliHandoff?.id === parts[1],
    );
    if (!found) return this.#cliRefused();
    const [id, session] = found,
      handoff = session.cliHandoff!;
    const hash = await sha256Hex(body.code);
    if (
      session.cliHandoff !== handoff ||
      handoff.attempts >= 5 ||
      this.#now() >= handoff.expiresAt ||
      handoff.generation !== (session.sourceGeneration ?? 0) ||
      session.sourceMode === "cli" ||
      !this.#bound(session)
    )
      return this.#cliRefused();
    const issuerLive = () =>
      this.#runtime.sockets().some((socket) => {
        const attachment = socket.deserializeAttachment() as { browserHash?: unknown };
        return (
          this.#attachment(socket) === id &&
          attachment.browserHash === handoff.issuer &&
          this.#socketUnlocked(socket, session) &&
          this.#sourceLive(id, session, socket)
        );
      });
    if (!issuerLive()) return this.#cliRefused();
    if (!sameDigest(hash, handoff.hash)) {
      handoff.attempts++;
      await this.#save();
      return this.#cliRefused();
    }
    // Reserve the one-use claim before deriving admission hashes or yielding to storage.
    session.cliHandoff = null;
    const control = token(this.#random),
      resume = token(this.#random);
    const [controlHash, resumeHash] = await Promise.all([sha256Hex(control), sha256Hex(resume)]);
    if (
      session.cliHandoff !== null ||
      !issuerLive() ||
      this.#state.sessions[id]?.sourceMode === "cli" ||
      this.#now() >= handoff.expiresAt ||
      handoff.generation !== (session.sourceGeneration ?? 0)
    )
      return this.#cliRefused();
    this.#selectSource(id, session, "cli");
    const selectedGeneration = session.sourceGeneration;
    session.cli = {
      controlHash,
      resumeHash,
      socketId: "",
      lastProofAt: null,
      unlocked: false,
      suspended: true,
    };
    await this.#hosted?.invalidate(session.connectionHandle);
    if (
      this.#ended(id) ||
      this.#state.sessions[id]?.cli?.controlHash !== controlHash ||
      session.sourceGeneration !== selectedGeneration
    )
      return this.#cliRefused();
    await this.#save();
    if (
      this.#ended(id) ||
      this.#state.sessions[id]?.cli?.controlHash !== controlHash ||
      session.sourceGeneration !== selectedGeneration
    )
      return this.#cliRefused();
    this.#broadcast(id, this.#now());
    return privateJson({ path: `/pair/cli/${id}/ws`, token: control, resume });
  }

  async #openCli(request: Request, id: string): Promise<Response> {
    if (
      !this.#localCli ||
      request.method !== "GET" ||
      request.headers.get("upgrade")?.toLowerCase() !== "websocket" ||
      request.headers.get("origin") !== new URL(request.url).origin
    )
      return this.#cliRefused();
    const session = this.#state.sessions[id],
      cli = session?.cli;
    const bearer = /^Bearer ([A-Za-z0-9_-]{22})$/.exec(request.headers.get("authorization") ?? "");
    const resume = request.headers.get("x-cli-resume") ?? "";
    if (
      !session ||
      session.sourceMode !== "cli" ||
      !cli ||
      !bearer ||
      !OPAQUE_TOKEN_RE.test(resume) ||
      !this.#bound(session)
    )
      return this.#cliRefused();
    const [controlHash, resumeHash] = await Promise.all([sha256Hex(bearer[1]!), sha256Hex(resume)]);
    if (
      session.cli !== cli ||
      !sameDigest(controlHash, cli.controlHash) ||
      !sameDigest(resumeHash, cli.resumeHash)
    )
      return this.#cliRefused();
    for (const socket of this.#runtime.sockets())
      if (this.#attachment(socket) === id && this.#isCliSocket(socket)) socket.close(1000);
    const pair = this.#webSocketPair();
    cli.socketId = token(this.#random);
    this.#runtime.accept(pair[1]);
    pair[1].serializeAttachment({
      sessionId: id,
      cli: true,
      cliSocketId: cli.socketId,
      unlockedRevision: cli.unlocked ? (session.accountRevision ?? 0) : null,
    });
    if (cli.unlocked && request.headers.get("x-cli-unlocked") !== "true") {
      cli.unlocked = false;
      cli.lastProofAt = null;
      session.sourceGeneration = (session.sourceGeneration ?? 0) + 1;
      session.policy = endAllOnDisconnect(session.policy);
      session.state = "suspended";
      this.#withdrawCliRequests(session);
    }
    if (cli.unlocked) {
      cli.lastProofAt = this.#now();
      cli.suspended = false;
      session.state = "active";
    }
    session.lastSeenAt = this.#now();
    await this.#save();
    pair[1].send(JSON.stringify(this.#stateMessage(id, this.#now())));
    return new Response(null, { status: 101, webSocket: pair[0] } as ResponseInit);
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
    cliEnabled: boolean;
    sourceMode: "webpage" | "cli";
    sourceGeneration: number;
    cliUnlockRequired: boolean;
    cliResumeInMs: number;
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
    policyAsOfMs: number;
    mode: string;
    requests: Array<Record<string, unknown>>;
    hostedRequestIds?: string[];
  } {
    const session = this.#state.sessions[sessionId];
    const state =
      session?.sourceMode === "cli"
        ? this.#effectiveState(sessionId, session)
        : (session?.state ?? "opened");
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
      cliEnabled: this.#localCli,
      sourceMode: session?.sourceMode ?? "webpage",
      sourceGeneration: session?.sourceGeneration ?? 0,
      cliResumeInMs:
        session?.cli?.lastProofAt == null ? 0 : Math.max(0, session.cli.lastProofAt + 60000 - now),
      cliUnlockRequired: session?.sourceMode === "cli" && session.cli?.unlocked !== true,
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
      policyAsOfMs: now,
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
    session.cli = null;
    session.cliHandoff = null;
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
    return session ? this.#effectiveStateOf(session) : "unknown";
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
      if (!this.#ended(id) && this.#liveSession(id, this.#now()))
        return this.#redirect(new URL(request.url).origin, id);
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
    if (
      session.sourceMode === "cli" ||
      this.#pendingFillPolicies.has(session) ||
      session.fillPolicyVersion !== 1
    )
      return null;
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
    // A stored active state counts only while the source lease is live (UL-03); a stale lease
    // is treated exactly as a suspended connection, judged now rather than by an alarm.
    const state = this.#effectiveState(sessionId, session);
    if (
      !this.#liveSession(sessionId, now) ||
      (session.sourceMode === "cli" && (state !== "active" || hosted)) ||
      (state !== "active" &&
        !(
          state === "suspended" &&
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
      return { error: { code: "SESSION_NOT_ACTIVE", state } };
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
      (state !== "active" || this.#fillAllowance(session)?.revision !== allowanceRevision)
    )
      return { error: { code: "SESSION_NOT_ACTIVE", state } };
    const record: LoginRequestRecord = {
      id: `r.${token(this.#random)}`,
      website: origin,
      reason: cleanReason,
      state: automatic
        ? "auto_approved"
        : hosted || state !== "active" || decision.promptOwner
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

  #isCliSocket(socket: PairingSocket): boolean {
    try {
      return (socket.deserializeAttachment() as { cli?: unknown })?.cli === true;
    } catch {
      return false;
    }
  }

  #socketAdmitted(socket: PairingSocket, session: SessionRecord): boolean {
    try {
      if (this.#isCliSocket(socket)) {
        const value = socket.deserializeAttachment() as { cliSocketId?: unknown };
        return (
          this.#localCli &&
          session.sourceMode === "cli" &&
          !!session.cli &&
          value.cliSocketId === session.cli.socketId
        );
      }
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
      socket.serializeAttachment({
        ...attachment,
        unlockedRevision: revision,
        ...(revision === null ? { proofAt: null } : {}),
      });
  }

  #socketUnlocked(socket: PairingSocket, session: SessionRecord): boolean {
    try {
      const attachment: unknown = socket.deserializeAttachment();
      return (
        socket.readyState === 1 &&
        (session.sourceMode !== "cli" ||
          (this.#isCliSocket(socket) && session.cli?.unlocked === true)) &&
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

  /** Records the server-received time of a source proof on the socket that sent it. */
  #markProof(socket: PairingSocket, now: number): void {
    const attachment: unknown = socket.deserializeAttachment();
    if (isRecord(attachment)) socket.serializeAttachment({ ...attachment, proofAt: now });
  }

  /** Only called for sockets that `#socketUnlocked` has already read without error. */
  #proofAt(socket: PairingSocket): number | null {
    const attachment: unknown = socket.deserializeAttachment();
    return isRecord(attachment) &&
      typeof attachment.proofAt === "number" &&
      Number.isFinite(attachment.proofAt)
      ? attachment.proofAt
      : null;
  }

  /**
   * The source lease (UL-03 / CLI-10), judged at decision time by the shared access decision:
   * the given socket, or else the unlocked copy with the freshest proof, is the one webpage
   * source, and it is live while that proof is at most five seconds old on the server clock.
   */
  #sourceLive(sessionId: string, session: SessionRecord, socket?: PairingSocket): boolean {
    const candidates = (
      socket
        ? [socket]
        : this.#runtime.sockets().filter((candidate) => this.#attachment(candidate) === sessionId)
    ).filter((candidate) => this.#socketUnlocked(candidate, session));
    if (candidates.length === 0) return false;
    const source = candidates.reduce((best, candidate) =>
      (this.#proofAt(candidate) ?? -Infinity) > (this.#proofAt(best) ?? -Infinity)
        ? candidate
        : best,
    );
    const cli = session.sourceMode === "cli";
    const mode = cli ? "cli" : "webpage";
    const generation = cli ? (session.sourceGeneration ?? 0) : (session.accountRevision ?? 0);
    return decideBitwardenRelease({
      nowMs: this.#now(),
      retained: {
        connectionId: session.connectionHandle,
        sourceMode: mode,
        sourceGeneration: generation,
        submitted: false,
      },
      mcpTokenPresent: false,
      reconnected: false,
      sources: [
        {
          mode,
          generation,
          authoritative: true,
          explicitlySelected: cli,
          closed: false,
          locked: false,
          unlockWithdrawn: false,
          lastProofAtMs: cli ? (session.cli?.lastProofAt ?? null) : this.#proofAt(source),
          fenced: false,
        },
      ],
      unlockProof: { kind: "live_source", current: !cli || session.cli?.unlocked === true },
    }).allowed;
  }

  /** The stored state, except that an active connection whose lease is stale reads suspended. */
  #effectiveState(sessionId: string, session: SessionRecord): PairingSessionState {
    return session.state === "active" && !this.#sourceLive(sessionId, session)
      ? "suspended"
      : session.state;
  }

  #effectiveStateOf(session: SessionRecord): PairingSessionState {
    const id = Object.keys(this.#state.sessions).find(
      (key) => this.#state.sessions[key] === session,
    );
    return id === undefined ? session.state : this.#effectiveState(id, session);
  }

  /** Source liveness, never a stored active flag, controls access after wake or withdrawal. */
  async #reconcileSources(): Promise<boolean> {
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
    if (changed.length === 0) return false;
    await this.#save();
    for (const id of changed) this.#broadcast(id, this.#now());
    return true;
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

  #idleTtl(session: SessionRecord): number {
    return session.state === "revoked" ? REVOKED_SESSION_TTL_MS : IDLE_SESSION_TTL_MS;
  }

  /** A page exists while it has an open copy, or for a day after its last use (15m if revoked). */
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
    return session.lastSeenAt + this.#idleTtl(session) >= now ? session : undefined;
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
      if (this.#openCopies(sessionId) === 0 && session.lastSeenAt + this.#idleTtl(session) < now) {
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

  async #writeShardedSnapshot(snapshot: RoomState): Promise<void> {
    for (const [id, session] of Object.entries(snapshot.sessions)) {
      const serialized = JSON.stringify(session);
      if (this.#persistedSessions.get(id) !== serialized) {
        await this.#runtime.storage.put(sessionStorageKey(id), session);
        this.#persistedSessions.set(id, serialized);
        this.#persistedLastSeen.set(id, session.lastSeenAt);
      }
    }
    const rootDoc = {
      bootstraps: snapshot.bootstraps,
      windows: snapshot.windows,
      sessionIds: Object.keys(snapshot.sessions),
    };
    const serializedRoot = JSON.stringify(rootDoc);
    if (this.#persistedRoot !== serializedRoot) {
      await this.#runtime.storage.put(STORAGE_KEY, rootDoc);
      this.#persistedRoot = serializedRoot;
    }
    for (const oldId of [...this.#persistedSessions.keys()]) {
      if (!(oldId in snapshot.sessions)) {
        await this.#runtime.storage.delete(sessionStorageKey(oldId));
        this.#persistedSessions.delete(oldId);
        this.#persistedLastSeen.delete(oldId);
      }
    }
  }

  async #save(
    confirmation?: {
      session: SessionRecord;
      grant: HostedEnrollmentGrant;
    },
    fillPolicy?: { session: SessionRecord; revision: number },
  ): Promise<void> {
    await this.#writeShardedSnapshot(this.#snapshot(confirmation, fillPolicy));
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
    let cleanup: number | null = null;
    if (this.#learning) {
      try {
        this.#learning.prune(this.#now());
        cleanup = this.#learning.nextExpiry();
      } catch {
        // Retry an unavailable contribution store independently of the session deadlines.
        cleanup = this.#now() + 3_600_000;
      }
    }
    if (this.#isEmpty() && hostedDeadline == null && cleanup === null) {
      if (alarm !== null) await this.#runtime.storage.deleteAlarm();
    } else {
      let next = this.#isEmpty() ? Infinity : this.#now() + IDLE_SESSION_TTL_MS;
      if (cleanup !== null) next = Math.min(next, cleanup);
      for (const [id, session] of Object.entries(this.#state.sessions)) {
        if (session.state !== "revoked" && session.pairingDeadlineAt !== null)
          next = Math.min(next, session.pairingDeadlineAt);
        if (session.cli?.unlocked && session.cli.lastProofAt !== null) {
          next = Math.min(next, session.cli.lastProofAt + (session.cli.suspended ? 60000 : 5001));
        }
        if (this.#openCopies(id) === 0)
          next = Math.min(next, session.lastSeenAt + this.#idleTtl(session) + 1);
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
      if (session.cli) sessions[id]!.cli = { ...session.cli };
      if (session.cliHandoff) sessions[id]!.cliHandoff = { ...session.cliHandoff };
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

  #redirect(origin: string, sessionId: string, browserToken?: string): Response {
    return new Response(null, {
      status: 302,
      headers: {
        location: `${origin}/pair/${sessionId}`,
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

  constructor(
    context: PairingObjectContext,
    env?: PushEnv &
      PublicOriginEnv & {
        readonly GROK_ROUTINE_WEBHOOK?: string;
        readonly APP_ENV?: string;
        readonly HOSTED_SITE_APPROVALS_ENABLED?: string;
        readonly PAIRING_PAGE_V2_ENABLED?: string;
        readonly LOCAL_CLI_SOURCE_ENABLED?: string;
      },
  ) {
    const push = createPushPort(env ?? {});
    const routine =
      env?.APP_ENV === "staging" ? createRoutineWebhook(env.GROK_ROUTINE_WEBHOOK) : null;
    const cliFlag = parseStrictBooleanFlag(
      env?.LOCAL_CLI_SOURCE_ENABLED,
      "LOCAL_CLI_SOURCE_ENABLED",
      false,
    );
    const mobile = parseStrictBooleanFlag(
      env?.PAIRING_PAGE_V2_ENABLED,
      "PAIRING_PAGE_V2_ENABLED",
      false,
    );
    const sites = parseStrictBooleanFlag(
      env?.HOSTED_SITE_APPROVALS_ENABLED,
      "HOSTED_SITE_APPROVALS_ENABLED",
      false,
    );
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
        siteApprovals: sites.ok && sites.value,
        mobileV2: mobile.ok && mobile.value,
        localCli: cliFlag.ok && cliFlag.value,
        webSocketPair: () => new WebSocketPair(),
        ...(push ? { push } : {}),
        ...(routine ? { routine } : {}),
      },
    );
  }

  fetch(request: Request): Promise<Response> {
    return this.#room.handle(request);
  }

  webSocketMessage(socket: PairingSocket, message: string | ArrayBuffer): Promise<void> {
    return this.#room.webSocketMessage(socket, message);
  }

  async webSocketClose(socket: PairingSocket): Promise<void> {
    try {
      await this.#room.webSocketClose(socket);
    } finally {
      socket.close(1000);
    }
  }

  alarm(): Promise<void> {
    return this.#room.alarm();
  }
}
