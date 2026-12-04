import { renderSVG } from "uqr";

import { ACCESS_PAGE_HEADERS, accessPage, noticePage, pairingAsset } from "./pairing-page.ts";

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
export const IDLE_SESSION_TTL_MS = 86_400_000;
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

/** How Grok Bot's side of the binding reaches the room: confirm or read the state. */
export interface PairingSessionPort {
  confirm(input: { readonly connection: string; readonly code: string }): Promise<{
    readonly bound: boolean;
  }>;
  status(connection: string): Promise<{ readonly state: PairingSessionState | "unknown" }>;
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
  state: PairingSessionState;
  connectionHandle: string;
  accountLabel: string;
  confirmationCodeHash: string;
  confirmationExpiresAt: number;
  wrongAttempts: number;
  boundAt: number | null;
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
}

export interface PairingRoomOptions {
  readonly random?: (size: number) => Uint8Array;
  readonly now?: () => number;
  /** Exists only in the Cloudflare runtime; tests supply their own pair. */
  readonly webSocketPair?: () => { 0: PairingSocket; 1: PairingSocket };
}

const TOKEN_RE = /^[A-Za-z0-9_-]{16,128}$/;
const CLIENT_ADDRESS_RE = /^[0-9a-f:.]{3,64}$/i;
const STORAGE_KEY = "room";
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

const BOOTSTRAP_PAGE = /^\/pair\/(b\.[A-Za-z0-9_-]{16,128})$/;
const BOOTSTRAP_CODE = /^\/pair\/(b\.[A-Za-z0-9_-]{16,128})\/qr\.svg$/;
const JOIN_PAGE = /^\/pair\/join\/([A-Za-z0-9_-]{16,128})$/;
const JOIN_CODE = /^\/pair\/qr\/join\/([A-Za-z0-9_-]{16,128})\.svg$/;
const SESSION_PAGE = /^\/pair\/(s\.[A-Za-z0-9_-]{16,128})$/;
const SESSION_SOCKET = /^\/pair\/(s\.[A-Za-z0-9_-]{16,128})\/ws$/;
const INTERNAL_CONFIRM = "/pair/internal/confirm";
const INTERNAL_STATUS = "/pair/internal/status";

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

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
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
      !isFiniteNumber(raw.lastSeenAt)
    ) {
      continue;
    }
    const recordedState = typeof raw.state === "string" ? raw.state : "opened";
    state.sessions[sessionId] = {
      handoffCode:
        typeof raw.handoffCode === "string" && TOKEN_RE.test(raw.handoffCode)
          ? raw.handoffCode
          : "",
      handoffExpiresAt: raw.handoffExpiresAt,
      lastSeenAt: raw.lastSeenAt,
      state: PAIRING_SESSION_STATES.has(recordedState as PairingSessionState)
        ? (recordedState as PairingSessionState)
        : "opened",
      connectionHandle:
        typeof raw.connectionHandle === "string" && HANDLE_RE.test(raw.connectionHandle)
          ? raw.connectionHandle
          : "",
      accountLabel:
        typeof raw.accountLabel === "string" && ACCOUNT_LABEL_RE.test(raw.accountLabel)
          ? raw.accountLabel
          : "",
      confirmationCodeHash:
        typeof raw.confirmationCodeHash === "string" &&
        /^[0-9a-f]{64}$/.test(raw.confirmationCodeHash)
          ? raw.confirmationCodeHash
          : "",
      confirmationExpiresAt: isFiniteNumber(raw.confirmationExpiresAt)
        ? raw.confirmationExpiresAt
        : 0,
      wrongAttempts:
        isFiniteNumber(raw.wrongAttempts) && raw.wrongAttempts >= 0
          ? Math.floor(raw.wrongAttempts)
          : 0,
      boundAt: isFiniteNumber(raw.boundAt) ? raw.boundAt : null,
    };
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
  | { readonly type: "disconnect" };

/** Only exactly-shaped messages count; everything else changes nothing. */
function parsePageMessage(raw: string): PageMessage | null {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isRecord(value) || typeof value.type !== "string") return null;

  if (value.type === "poll") {
    return Object.keys(value).length === 1 ? { type: "poll" } : null;
  }
  if (value.type === "bind" || value.type === "disconnect") {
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
  }

  /** Every HTTP request below `/pair/`. Reads never clean up; only growth and the alarm do. */
  async handle(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const path = url.pathname;
    if (url.search.length > 0) return plainText(400, "Query parameters are not allowed.");

    if (path === "/pair/bootstrap") {
      return request.method === "POST"
        ? this.#createBootstrap(request)
        : plainText(405, "Use POST /pair/bootstrap.", { allow: "POST" });
    }

    if (path === "/pair/app.js" || path === "/pair/app.css") {
      if (request.method !== "GET")
        return plainText(405, "This file is read-only.", { allow: "GET" });
      return pairingAsset(path) ?? this.#notValid();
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

    const state = await this.#load();
    const now = this.#now();

    const bootstrap = BOOTSTRAP_PAGE.exec(path) ?? BOOTSTRAP_CODE.exec(path);
    if (bootstrap) return this.#openBootstrap(state, bootstrap[1]!, path, request, now);

    const session = SESSION_PAGE.exec(path);
    if (session) {
      if (request.method !== "GET") return plainText(405, "Use GET.", { allow: "GET" });
      const live = this.#liveSession(session[1]!, now);
      if (!live) return this.#notValid();
      if (live.state === "revoked") return this.#disconnected();
      live.lastSeenAt = now;
      await this.#save();
      return accessPage();
    }

    const socket = SESSION_SOCKET.exec(path);
    if (socket) {
      const live = this.#liveSession(socket[1]!, now);
      if (!live) return this.#notValid();
      if (live.state === "revoked") return this.#disconnected();
      if (request.headers.get("upgrade")?.toLowerCase() !== "websocket") {
        return plainText(426, "This route requires a WebSocket upgrade.", { upgrade: "websocket" });
      }
      return this.#openSocket(socket[1]!, now);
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
    const sessionId = this.#attachment(socket);
    if (sessionId === null || typeof message !== "string") return;
    const parsed = parsePageMessage(message);
    if (parsed === null) return;

    await this.#load();
    const session = this.#state.sessions[sessionId];
    const now = this.#now();
    if (!session || !this.#liveSession(sessionId, now)) {
      socket.close(1008);
      return;
    }

    session.lastSeenAt = now;
    switch (parsed.type) {
      case "poll":
        if (!session.handoffCode || now >= session.handoffExpiresAt) {
          session.handoffCode = token(this.#random);
          session.handoffExpiresAt = now + HANDOFF_TTL_MS;
        }
        await this.#save();
        socket.send(JSON.stringify(this.#stateMessage(sessionId, now)));
        return;
      case "unlocked":
        if (
          session.state === "unlocked" ||
          session.state === "suspended" ||
          session.state === "opened"
        ) {
          if (session.state === "opened") this.#voidConfirmation(sessionId, session);
          session.accountLabel = parsed.label;
          session.state = session.state === "suspended" ? "active" : "unlocked";
          await this.#save();
          this.#broadcast(sessionId, now);
        }
        return;
      case "bind":
        // Approve on an unlocked page starts the ceremony; Show a new code on a waiting
        // page voids the current challenge - expired, exhausted or still valid - and
        // issues a fresh code with a fresh lifetime and a fresh attempt count.
        if (session.state === "unlocked" || session.state === "awaiting_confirmation") {
          const code = confirmationCode(this.#random);
          session.state = "awaiting_confirmation";
          session.confirmationCodeHash = await sha256Hex(code);
          session.confirmationExpiresAt = now + CONFIRMATION_TTL_MS;
          session.wrongAttempts = 0;
          this.#displayCodes.set(sessionId, { code, expiresAt: session.confirmationExpiresAt });
          await this.#save();
          this.#broadcast(sessionId, now);
        }
        return;
      case "disconnect":
        await this.#revoke(sessionId, now);
        return;
    }
  }

  /**
   * The last open copy of a page went away. Keys live only in page memory, so an unlocked
   * or awaiting session falls back to `opened` with its code voided; an active session is
   * suspended until a copy reports the unlock again.
   */
  async webSocketClose(socket: PairingSocket): Promise<void> {
    const sessionId = this.#attachment(socket);
    if (sessionId === null) return;
    await this.#load();
    const session = this.#state.sessions[sessionId];
    if (!session) return;

    const remaining = this.#runtime
      .sockets()
      .some((other) => other !== socket && this.#attachment(other) === sessionId);
    if (remaining) return;

    this.#displayCodes.delete(sessionId);
    if (session.state === "unlocked" || session.state === "awaiting_confirmation") {
      this.#voidConfirmation(sessionId, session);
      session.state = "opened";
      session.accountLabel = "";
      await this.#save();
    } else if (session.state === "active") {
      session.state = "suspended";
      await this.#save();
    }
  }

  /** Removes what has expired and re-arms itself while anything is left to remove later. */
  async alarm(): Promise<void> {
    await this.#load(true);
    if (this.#isEmpty()) await this.#runtime.storage.deleteAlarm();
    else await this.#runtime.storage.setAlarm(this.#now() + IDLE_SESSION_TTL_MS);
  }

  async #load(cleanup = false): Promise<RoomState> {
    this.#loading ??= (async () => {
      this.#state = readState(await this.#runtime.storage.get(STORAGE_KEY));
    })();
    await this.#loading;
    if (cleanup) await this.#cleanup();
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
    const sessionId = `s.${token(this.#random)}`;
    record.claimedAt = now;
    record.sessionId = sessionId;
    this.#state.sessions[sessionId] = {
      handoffCode: token(this.#random),
      handoffExpiresAt: now + HANDOFF_TTL_MS,
      lastSeenAt: now,
      state: "opened",
      connectionHandle: record.connection,
      accountLabel: "",
      confirmationCodeHash: "",
      confirmationExpiresAt: 0,
      wrongAttempts: 0,
      boundAt: null,
    };
    await this.#save();
    return this.#redirect(sessionId);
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
    if (wantsCode) {
      return svg(renderSVG(`${PAIRING_ORIGIN}/pair/join/${code}`, { ecc: "M", border: 2 }));
    }
    return this.#redirect(sessionId);
  }

  async #openSocket(sessionId: string, now: number): Promise<Response> {
    const pair = this.#webSocketPair();
    const client = pair[0];
    const server = pair[1];
    this.#runtime.accept(server);
    server.serializeAttachment({ sessionId });

    const session = this.#state.sessions[sessionId]!;
    session.lastSeenAt = now;
    await this.#save();
    server.send(JSON.stringify(this.#stateMessage(sessionId, now)));

    const init = { status: 101, webSocket: client };
    return new Response(null, init);
  }

  #stateMessage(
    sessionId: string,
    now: number,
  ): {
    type: "state";
    openPages: number;
    handoffSvgPath: string;
    handoffExpiresInMs: number;
    state: PairingSessionState;
    account: string | null;
    challenge: { code: string; expiresInMs: number } | null;
    boundAt: string | null;
  } {
    const session = this.#state.sessions[sessionId];
    const state = session?.state ?? "opened";
    const display = this.#displayCodes.get(sessionId);
    const challenge =
      state === "awaiting_confirmation" && display !== undefined && now < display.expiresAt
        ? { code: display.code, expiresInMs: display.expiresAt - now }
        : null;
    return {
      type: "state",
      openPages: this.#openCopies(sessionId),
      handoffSvgPath: session?.handoffCode ? `/pair/qr/join/${session.handoffCode}.svg` : "",
      handoffExpiresInMs: session ? Math.max(0, session.handoffExpiresAt - now) : 0,
      state,
      account:
        session && session.accountLabel && state !== "opened" && state !== "revoked"
          ? session.accountLabel
          : null,
      challenge,
      boundAt:
        session?.boundAt !== undefined && session.boundAt !== null
          ? new Date(session.boundAt).toISOString()
          : null,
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
    session.confirmationExpiresAt = 0;
    session.wrongAttempts = 0;
    this.#displayCodes.delete(sessionId);
  }

  /** Disconnect clears everything and revokes the page for good. */
  async #revoke(sessionId: string, now: number): Promise<void> {
    const session = this.#state.sessions[sessionId];
    if (!session || session.state === "revoked") return;
    session.state = "revoked";
    session.accountLabel = "";
    session.confirmationCodeHash = "";
    session.confirmationExpiresAt = 0;
    session.wrongAttempts = 0;
    session.boundAt = null;
    this.#displayCodes.delete(sessionId);
    await this.#save();

    // The open copies learn the page is gone before their sockets close.
    this.#broadcast(sessionId, now);
    for (const socket of this.#runtime.sockets()) {
      if (this.#attachment(socket) === sessionId) socket.close(1000, "disconnected");
    }
  }

  /**
   * Grok Bot's side of the ceremony: the session binds only while it awaits confirmation,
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
    const now = this.#now();
    if (
      session.state !== "awaiting_confirmation" ||
      now >= session.confirmationExpiresAt ||
      session.wrongAttempts >= MAX_CONFIRMATION_ATTEMPTS ||
      !sameDigest(session.confirmationCodeHash, await sha256Hex(code.replace("-", "")))
    ) {
      if (
        session.state === "awaiting_confirmation" &&
        now < session.confirmationExpiresAt &&
        session.wrongAttempts < MAX_CONFIRMATION_ATTEMPTS
      ) {
        session.wrongAttempts += 1;
        await this.#save();
      }
      return false;
    }
    session.state = "active";
    session.boundAt = now;
    this.#voidConfirmation(sessionId, session);
    await this.#save();
    this.#broadcast(sessionId, now);
    return true;
  }

  /** The read-only view of one connection; an unknown handle says so without details. */
  #statusOf(connection: unknown): PairingSessionState | "unknown" {
    if (typeof connection !== "string" || !HANDLE_RE.test(connection)) return "unknown";
    const session = Object.values(this.#state.sessions).find(
      (candidate) => candidate.connectionHandle === connection,
    );
    return session?.state ?? "unknown";
  }

  #disconnected(): Response {
    return noticePage(410, DISCONNECTED_HEADING, ASK_FOR_NEW_LINK);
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

  async #save(): Promise<void> {
    await this.#runtime.storage.put(STORAGE_KEY, this.#snapshot());
    const alarm = await this.#runtime.storage.getAlarm();
    if (this.#isEmpty()) {
      if (alarm !== null) await this.#runtime.storage.deleteAlarm();
    } else if (alarm === null) {
      await this.#runtime.storage.setAlarm(this.#now() + IDLE_SESSION_TTL_MS);
    }
  }

  #snapshot(): RoomState {
    const copy = <T extends object>(records: Record<string, T>) =>
      Object.fromEntries(Object.entries(records).map(([key, value]) => [key, { ...value }]));
    return {
      bootstraps: copy(this.#state.bootstraps),
      sessions: copy(this.#state.sessions),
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

  #redirect(sessionId: string): Response {
    return new Response(null, {
      status: 302,
      headers: {
        location: `${PAIRING_ORIGIN}/pair/${sessionId}`,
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
}

declare const WebSocketPair: { new (): { 0: PairingSocket; 1: PairingSocket } };

/** Cloudflare constructs one object per deployment and hands it every page request and poll. */
export class PairingSessionDurableObject {
  readonly #room: PairingRoom;

  constructor(context: PairingObjectContext) {
    this.#room = new PairingRoom(
      {
        storage: context.storage,
        sockets: () => context.getWebSockets().map((socket) => socket as PairingSocket),
        accept: (socket) => context.acceptWebSocket(socket),
      },
      { webSocketPair: () => new WebSocketPair() },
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
