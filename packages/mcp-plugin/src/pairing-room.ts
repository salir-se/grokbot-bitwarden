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

export interface PairingAttemptView {
  readonly pageUrl: string;
  readonly qrSvgUrl: string;
  readonly expiresAt: string;
  readonly ttlSeconds: number;
}

interface BootstrapRecord {
  expiresAt: number;
  claimedAt: number | null;
  sessionId: string | null;
}

interface SessionRecord {
  handoffCode: string;
  handoffExpiresAt: number;
  lastSeenAt: number;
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

const BOOTSTRAP_PAGE = /^\/pair\/(b\.[A-Za-z0-9_-]{16,128})$/;
const BOOTSTRAP_CODE = /^\/pair\/(b\.[A-Za-z0-9_-]{16,128})\/qr\.svg$/;
const JOIN_PAGE = /^\/pair\/join\/([A-Za-z0-9_-]{16,128})$/;
const JOIN_CODE = /^\/pair\/qr\/join\/([A-Za-z0-9_-]{16,128})\.svg$/;
const SESSION_PAGE = /^\/pair\/(s\.[A-Za-z0-9_-]{16,128})$/;
const SESSION_SOCKET = /^\/pair\/(s\.[A-Za-z0-9_-]{16,128})\/ws$/;

const PLAIN_HEADERS: Readonly<Record<string, string>> = {
  "cache-control": "no-store",
  "content-type": "text/plain; charset=utf-8",
  "referrer-policy": "no-referrer",
  "x-content-type-options": "nosniff",
};

const LINK_NOT_VALID = "This page link is not valid";
const ASK_FOR_NEW_LINK = "Ask Grok Bot for a new pairing link.";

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
    state.bootstraps[token] = { expiresAt: raw.expiresAt, claimedAt, sessionId };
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
    state.sessions[sessionId] = {
      handoffCode:
        typeof raw.handoffCode === "string" && TOKEN_RE.test(raw.handoffCode)
          ? raw.handoffCode
          : "",
      handoffExpiresAt: raw.handoffExpiresAt,
      lastSeenAt: raw.lastSeenAt,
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

function token(random: (size: number) => Uint8Array): string {
  let text = "";
  for (const byte of random(TOKEN_CHARS)) text += ALPHABET[byte % ALPHABET.length]!;
  return text;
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

function isPoll(message: string): boolean {
  try {
    const value: unknown = JSON.parse(message);
    return isRecord(value) && value.type === "poll";
  } catch {
    return false;
  }
}

export class PairingRoom {
  #state: RoomState = emptyState();
  #loading: Promise<void> | null = null;
  readonly #runtime: PairingRuntime;
  readonly #random: (size: number) => Uint8Array;
  readonly #now: () => number;
  readonly #webSocketPair: () => { 0: PairingSocket; 1: PairingSocket };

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

    const state = await this.#load();
    const now = this.#now();

    const bootstrap = BOOTSTRAP_PAGE.exec(path) ?? BOOTSTRAP_CODE.exec(path);
    if (bootstrap) return this.#openBootstrap(state, bootstrap[1]!, path, request, now);

    const session = SESSION_PAGE.exec(path);
    if (session) {
      if (request.method !== "GET") return plainText(405, "Use GET.", { allow: "GET" });
      const live = this.#liveSession(session[1]!, now);
      if (!live) return this.#notValid();
      live.lastSeenAt = now;
      await this.#save();
      return accessPage();
    }

    const socket = SESSION_SOCKET.exec(path);
    if (socket) {
      if (!this.#liveSession(socket[1]!, now)) return this.#notValid();
      if (request.headers.get("upgrade")?.toLowerCase() !== "websocket") {
        return plainText(426, "This route requires a WebSocket upgrade.", { upgrade: "websocket" });
      }
      return this.#openSocket(socket[1]!, now);
    }

    const join = JOIN_PAGE.exec(path) ?? JOIN_CODE.exec(path);
    if (join) return this.#join(state, join[1]!, JOIN_CODE.test(path), request, now);

    return this.#notValid();
  }

  /** A page asked for the current state. Anything else a socket may send is ignored. */
  async webSocketMessage(socket: PairingSocket, message: string | ArrayBuffer): Promise<void> {
    const sessionId = this.#attachment(socket);
    if (sessionId === null || typeof message !== "string" || !isPoll(message)) return;

    await this.#load();
    const session = this.#liveSession(sessionId, this.#now());
    if (!session) {
      socket.close(1008);
      return;
    }

    const now = this.#now();
    session.lastSeenAt = now;
    if (!session.handoffCode || now >= session.handoffExpiresAt) {
      session.handoffCode = token(this.#random);
      session.handoffExpiresAt = now + HANDOFF_TTL_MS;
    }
    await this.#save();
    socket.send(JSON.stringify(this.#stateMessage(sessionId, now)));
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
  } {
    const session = this.#state.sessions[sessionId];
    return {
      type: "state",
      openPages: this.#openCopies(sessionId),
      handoffSvgPath: session?.handoffCode ? `/pair/qr/join/${session.handoffCode}.svg` : "",
      handoffExpiresInMs: session ? Math.max(0, session.handoffExpiresAt - now) : 0,
    };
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

  alarm(): Promise<void> {
    return this.#room.alarm();
  }
}
