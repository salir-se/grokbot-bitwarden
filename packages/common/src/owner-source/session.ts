/**
 * The headless owner source: the protocol client the access page uses to supply Bitwarden
 * access, with no page in it. It keeps one WebSocket to the room, reconnects after a loss, sends
 * the 1500 ms heartbeat poll, validates and applies the room's `state` messages, and sends the
 * owner's commands. It never touches the DOM, the window, browser storage or the navigator:
 * the socket, clock, timers, heartbeat worker and policy storage come in through a port, so the
 * same session runs in the page and the local CLI (ADR-050, scope item 2).
 *
 * Callers learn what happened through synchronous hooks called at fixed points, and through
 * listeners. The page renders from the hooks; the hooks run in exactly the order the page
 * relied on before this module was extracted.
 */

import {
  HOSTED_CHANNEL,
  type HostedOwnerFrame,
  parseHostedOwnerFrame,
} from "@salir/gbb-common/browser";

import { approvalsView } from "./approvals.ts";
import { type Heartbeat, type HeartbeatWorkerPort, startHeartbeat } from "./heartbeat.ts";
import type { SessionChallenge, SessionState } from "./view-model.ts";

/**
 * Heartbeat cadence (CLI-10). The server suspends a source whose last heartbeat is more than
 * 5000 ms old (UL-03), so three heartbeats fit in that lease and one late or lost poll does not
 * suspend a healthy source.
 */
export const OWNER_SOURCE_POLL_MS = 1500;
/** Delay before a lost socket is opened again. */
export const OWNER_SOURCE_RETRY_MS = 1500;

/** One `state` message from the room, as the source keeps and renders it. */
export interface OwnerSourceSnapshot {
  type: "state";
  cliEnabled?: boolean;
  sourceMode?: "webpage" | "cli";
  sourceGeneration?: number;
  cliUnlockRequired?: boolean;
  cliResumeInMs?: number;
  accountRevision?: number;
  openPages: number;
  handoffSvgPath: string;
  handoffExpiresInMs: number;
  pairingExpiresInMs?: number | null;
  terminalReason?: "pairing_expired" | null;
  state: SessionState;
  account: string | null;
  challenge: SessionChallenge | null;
  boundAt: string | null;
  /** The session's approval policy as plain JSON; the source keeps its own copy. */
  policy: unknown;
  /** Room clock used to evaluate this snapshot. Display only, never persisted as authority. */
  policyAsOfMs?: number;
  /** The mode the policy means right now, as the room reads it. */
  mode: string;
  /** The session's recent requests, newest first, each with exactly the allowed fields. */
  requests: unknown[];
  hostedRequestIds?: string[];
}

/**
 * The part of a WebSocket the source uses; `readyState` 1 means open. The source only assigns
 * the handlers (the message handler reads `event.data`), so any WebSocket-shaped object fits.
 */
export interface OwnerSourceSocket {
  readonly readyState: number;
  onopen: ((event: never) => void) | null;
  onmessage: ((event: never) => void) | null;
  onclose: ((event: never) => void) | null;
  onerror: ((event: never) => void) | null;
  send(data: string): void;
  close(): void;
}

/** Everything the source needs from where it runs. */
export interface OwnerSourcePort {
  readonly sourceKind?: "cli";
  /** Opens a new socket to the room's `/ws` address. */
  openSocket(): OwnerSourceSocket;
  /** A monotonic clock in milliseconds. */
  now(): number;
  setTimeout(handler: () => void, ms: number): number;
  clearTimeout(handle: number): void;
  /** Starts the heartbeat worker; absent or null where workers are unavailable. */
  heartbeatWorker?(path: string): HeartbeatWorkerPort | null;
  /** Reads the policy kept by an earlier run; resolves null when there is none. */
  loadPolicy(): Promise<unknown>;
  /** Keeps the policy of every applied state; the policy is not a secret. */
  storePolicy(policy: unknown): void;
  /** Heartbeat cadence; defaults to `OWNER_SOURCE_POLL_MS`. */
  readonly pollMs?: number;
  /** Reconnect delay; defaults to `OWNER_SOURCE_RETRY_MS`. */
  readonly retryMs?: number;
}

/** Synchronous hooks, each called at one fixed point of the protocol. All are optional. */
export interface OwnerSourceHooks {
  sourceReset?(): void;
  handoff?(code: string, expiresInMs: number): void;
  /** The live socket opened (true) or closed (false); called before connection listeners. */
  transport?(online: boolean): void;
  /** After a close has been reported to every listener, before the retry is scheduled. */
  closed?(lastState: SessionState): void;
  /** A valid hosted frame of the current revision, before hosted listeners hear it. */
  hosted?(frame: HostedOwnerFrame): void;
  /** Website cleanup is private to the admitted web owner. The page validates its payload. */
  browserSessions?(message: unknown): void;
  /** The account revision moved on; `hadSnapshot` says whether a state was applied before. */
  accountReset?(hadSnapshot: boolean): void;
  /** A state is about to be applied, before state listeners hear it. */
  snapshot?(message: OwnerSourceSnapshot): void;
  /** A state was applied and state listeners heard it; draw it now. */
  render?(message: OwnerSourceSnapshot): void;
  /** The source is finishing: unlock flags are cleared, the socket is still open. */
  ending?(): void;
  /** The source finished and its terminal state was rendered. */
  ended?(message: OwnerSourceSnapshot): void;
  /** Inside `stop()`, after heartbeat and retry are cancelled, before the socket closes. */
  stopping?(): void;
}

export type OwnerPolicyChoice =
  | { mode: "allow_all_until_disconnect" }
  | { mode: "allow_all_timed"; duration: "10_minutes" | "1_hour" | "1_day" };

export interface OwnerSourceSession {
  /** Opens the socket unless one is open or opening; cancels a waiting retry. */
  connect(): void;
  /** Polls an open socket, or connects at once. */
  wake(): void;
  /** Ends the source for good: no heartbeat, no retry, socket closed. */
  stop(): void;
  /** Sends one raw command with the current account revision; false when not sent. */
  send(message: Record<string, unknown>): boolean;
  poll(): boolean;
  bind(): boolean;
  lock(): boolean;
  /** The owner unlocked Bitwarden locally; tells the room now or after the next state. */
  markUnlocked(label: string): boolean;
  requestCliHandoff(): boolean;
  selectPage(label: string): boolean;
  setPolicy(choice: OwnerPolicyChoice): boolean;
  stopPolicy(): boolean;
  /** Decides a request that is still waiting; approving also needs a local unlock. */
  decide(id: string, decision: "approve" | "denied"): boolean;
  /** Forgets the account here and asks the room to disconnect it. */
  disconnectAccount(): boolean;
  /** Sends a hosted-channel command; held back while an account reset is pending. */
  sendHosted(command: Record<string, unknown>): boolean;
  /** Ends the source when the pairing deadline has passed at `now`; true when it had. */
  expireIfDue(now?: number): boolean;
  isStopped(): boolean;
  isOpen(): boolean;
  isLocallyUnlocked(): boolean;
  isResetPending(): boolean;
  canConnect(): boolean;
  accountRevision(): number;
  pairingDeadline(): number | null;
  snapshot(): OwnerSourceSnapshot | null;
  hostedRequestIds(): ReadonlySet<string>;
  onState(listener: (state: SessionState) => void): void;
  onConnection(listener: (online: boolean) => void): void;
  onAccountReset(listener: () => void): void;
  onHostedFrame(listener: (frame: HostedOwnerFrame) => void): void;
}

const HOSTED_REQUEST_ID = /^r\.[A-Za-z0-9_-]{22}$/;

function validHostedRequestIds(ids: unknown): boolean {
  return (
    ids === undefined ||
    (Array.isArray(ids) &&
      ids.length <= 100 &&
      ids.every((id) => typeof id === "string" && HOSTED_REQUEST_ID.test(id)) &&
      new Set(ids).size === ids.length)
  );
}

export function createOwnerSource(
  port: OwnerSourcePort,
  hooks: OwnerSourceHooks = {},
): OwnerSourceSession {
  let socket: OwnerSourceSocket | null = null;
  let heartbeat: Heartbeat | null = null;
  let retryTimer: number | null = null;
  let pairingDeadline: number | null = null;
  let latestSnapshot: OwnerSourceSnapshot | null = null;
  let stopped = false;
  let lastState: SessionState = "opened";
  let accountRevision = 0;
  let sourceGeneration = 0;
  let lastAcknowledgedAt = port.now();
  let startBinding = false;
  let pendingReset: number | null = null;
  let pendingUnlock: string | null = null;
  let localUnlocked = false;
  let announcedHostedRequests = new Set<string>();

  const stateListeners = new Set<(state: SessionState) => void>();
  const connectionListeners = new Set<(online: boolean) => void>();
  const resetListeners = new Set<() => void>();
  const hostedListeners = new Set<(frame: HostedOwnerFrame) => void>();

  function send(message: Record<string, unknown>): boolean {
    if (stopped) return false;
    if (pairingDeadline !== null && port.now() >= pairingDeadline) {
      expirePairing();
      return false;
    }
    if (!socket || socket.readyState !== 1) return false;
    try {
      socket.send(
        JSON.stringify({
          ...message,
          accountRevision,
          // Hosted commands carry their own strict envelope and signing generation.
          ...(message.channel !== HOSTED_CHANNEL &&
          (latestSnapshot?.sourceGeneration !== undefined || port.sourceKind === "cli")
            ? { sourceGeneration }
            : {}),
        }),
      );
      return true;
    } catch {
      return false;
    }
  }

  /** Applies one state: listeners hear it, the policy is kept, the caller draws it. */
  function apply(message: OwnerSourceSnapshot): void {
    hooks.snapshot?.(message);
    latestSnapshot = message;
    lastState = message.state;
    for (const listener of stateListeners) listener(message.state);
    port.storePolicy(message.state === "revoked" ? null : message.policy);
    hooks.render?.(message);
    if (message.state === "unlocked" && startBinding) {
      startBinding = false;
      send({ type: "bind" });
    } else if (message.state === "active") startBinding = false;
  }

  function finish(message: OwnerSourceSnapshot): void {
    pendingReset = null;
    pendingUnlock = null;
    startBinding = false;
    localUnlocked = false;
    pairingDeadline = null;
    hooks.ending?.();
    stop();
    apply(message);
    hooks.ended?.(message);
  }

  function expirePairing(): void {
    if (!latestSnapshot) return;
    finish({
      ...latestSnapshot,
      state: "revoked",
      terminalReason: "pairing_expired",
      pairingExpiresInMs: 0,
      account: null,
      challenge: null,
      handoffSvgPath: "",
      handoffExpiresInMs: 0,
      policy: null,
      requests: [],
      mode: "ask_every_time",
    });
  }

  function receiveHosted(message: unknown): void {
    try {
      const frame = parseHostedOwnerFrame(message);
      if (frame.accountRevision !== accountRevision || pendingReset !== null) return;
      hooks.hosted?.(frame);
      for (const listener of hostedListeners) listener(frame);
    } catch {
      /* Invalid hosted metadata never enters local consent or release authority. */
    }
  }

  function receive(raw: unknown): void {
    if (stopped) return;
    let message: OwnerSourceSnapshot;
    try {
      if (typeof raw !== "string" || raw.length > 96000) return;
      message = JSON.parse(raw) as OwnerSourceSnapshot;
    } catch {
      return;
    }
    if ((message as unknown as { channel?: unknown })?.channel === HOSTED_CHANNEL) {
      receiveHosted(message);
      return;
    }
    if (message && (message as { type: string }).type === "browser.sessions") {
      if (
        port.sourceKind !== "cli" &&
        pendingReset === null &&
        message.accountRevision === accountRevision &&
        message.sourceGeneration === sourceGeneration
      )
        hooks.browserSessions?.(message);
      return;
    }
    if (message && (message as unknown as { type: string }).type === "cli.handoff") {
      const handoff = message as unknown as {
        code: unknown;
        expiresInMs: number;
        accountRevision: number;
        sourceGeneration: number;
      };
      if (
        handoff.accountRevision === accountRevision &&
        handoff.sourceGeneration === sourceGeneration &&
        typeof handoff.code === "string" &&
        /^h\.[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]{22}$/.test(handoff.code) &&
        Number.isFinite(handoff.expiresInMs) &&
        handoff.expiresInMs > 0 &&
        handoff.expiresInMs <= 30000
      )
        hooks.handoff?.(handoff.code, handoff.expiresInMs);
      return;
    }
    if (!message || message.type !== "state") return;
    if (
      message.sourceGeneration !== undefined &&
      (!Number.isSafeInteger(message.sourceGeneration) ||
        message.sourceGeneration < sourceGeneration)
    )
      return;
    if (message.sourceMode !== undefined && !["cli", "webpage"].includes(message.sourceMode))
      return;
    if (message.sourceGeneration !== undefined && message.sourceGeneration !== sourceGeneration) {
      sourceGeneration = message.sourceGeneration;
      pendingUnlock = null;
      if (port.sourceKind === "cli") {
        localUnlocked = false;
        hooks.sourceReset?.();
      }
    }
    if (port.sourceKind === "cli" && message.cliUnlockRequired && localUnlocked) {
      localUnlocked = false;
      pendingUnlock = null;
      hooks.sourceReset?.();
    }
    if (!validHostedRequestIds(message.hostedRequestIds)) return;
    lastAcknowledgedAt = port.now();
    const revision = message.accountRevision ?? 0;
    if (!Number.isSafeInteger(revision) || revision < accountRevision) return;
    if (revision > accountRevision) {
      accountRevision = revision;
      startBinding = false;
      pendingUnlock = null;
      localUnlocked = false;
      announcedHostedRequests.clear();
      pairingDeadline = null;
      if (pendingReset !== null && revision > pendingReset) pendingReset = null;
      hooks.accountReset?.(latestSnapshot !== null);
      for (const listener of resetListeners) listener();
    }
    if (message.state === "revoked") {
      finish(message);
      return;
    }
    if (message.hostedRequestIds !== undefined)
      announcedHostedRequests = new Set(message.hostedRequestIds);
    if (message.state === "active" || message.state === "suspended") pairingDeadline = null;
    else if (typeof message.pairingExpiresInMs === "number") {
      const duration = Number.isFinite(message.pairingExpiresInMs)
        ? Math.min(600_000, Math.max(0, message.pairingExpiresInMs))
        : 0;
      const deadline = port.now() + duration;
      pairingDeadline = pairingDeadline === null ? deadline : Math.min(pairingDeadline, deadline);
      if (pairingDeadline <= port.now()) {
        finish({ ...message, state: "revoked", terminalReason: "pairing_expired" });
        return;
      }
    }
    if (pendingReset !== null) {
      send({ type: "account.disconnect" });
      return;
    }
    if (pendingUnlock !== null && send({ type: "unlocked", account: { label: pendingUnlock } }))
      pendingUnlock = null;
    apply(message);
  }

  function connect(): void {
    if (stopped || socket?.readyState === 0 || socket?.readyState === 1) return;
    if (retryTimer !== null) port.clearTimeout(retryTimer);
    retryTimer = null;
    heartbeat?.stop();
    heartbeat = null;
    const current = port.openSocket();
    socket = current;
    let retired = false;
    const live = () => !stopped && !retired && socket === current;
    const lost = () => {
      if (!live()) return;
      hooks.transport?.(false);
      retired = true;
      socket = null;
      for (const listener of connectionListeners) listener(false);
      heartbeat?.stop();
      heartbeat = null;
      for (const listener of stateListeners) listener(lastState);
      hooks.closed?.(lastState);
      retryTimer = port.setTimeout(connect, port.retryMs ?? OWNER_SOURCE_RETRY_MS);
    };
    current.onopen = () => {
      if (!live()) return;
      lastAcknowledgedAt = port.now();
      hooks.transport?.(true);
      for (const listener of connectionListeners) listener(true);
      // Offer what an earlier run kept before the first poll, so a reload restores the
      // owner's allowance with its original expiry.
      const revisionAtConnect = accountRevision;
      void port.loadPolicy().then((policy) => {
        if (
          live() &&
          pendingReset === null &&
          accountRevision === revisionAtConnect &&
          policy !== null &&
          policy !== undefined
        )
          send({ type: "policy.sync", policy });
      });
      // One poll now, then one per heartbeat tick while this socket is the open, live one.
      heartbeat?.stop();
      const beat = startHeartbeat(
        () => {
          if (
            !live() ||
            current.readyState !== 1 ||
            (port.sourceKind === "cli" && port.now() - lastAcknowledgedAt > 5000) ||
            !send({ type: "poll" })
          ) {
            beat.stop();
            lost();
            current.close();
          }
        },
        {
          intervalMs: port.pollMs ?? OWNER_SOURCE_POLL_MS,
          createWorker: (path) => port.heartbeatWorker?.(path) ?? null,
          setTimeout: (handler, ms) => port.setTimeout(handler, ms),
          clearTimeout: (handle) => port.clearTimeout(handle),
        },
      );
      heartbeat = beat;
      if (!send({ type: "poll" })) beat.stop();
    };
    current.onmessage = (event: { data: unknown }) => {
      if (live()) receive(event.data);
    };
    current.onclose = lost;
    current.onerror = () => {
      if (live()) {
        lost();
        current.close();
      }
    };
  }

  function stop(): void {
    stopped = true;
    for (const listener of connectionListeners) listener(false);
    heartbeat?.stop();
    heartbeat = null;
    if (retryTimer !== null) port.clearTimeout(retryTimer);
    hooks.stopping?.();
    socket?.close();
  }

  return {
    connect,
    wake() {
      if (stopped) return;
      if (socket?.readyState === 1) send({ type: "poll" });
      else connect();
    },
    stop,
    send,
    poll: () => send({ type: "poll" }),
    bind: () => send({ type: "bind" }),
    lock() {
      localUnlocked = false;
      pendingUnlock = null;
      startBinding = false;
      return send({ type: "lock" });
    },
    markUnlocked(label) {
      if (stopped) return false;
      localUnlocked = true;
      if (port.sourceKind !== "cli" && latestSnapshot?.sourceMode === "cli") return false;
      startBinding = port.sourceKind !== "cli";
      pendingUnlock = label;
      if (!send({ type: "unlocked", account: { label } })) return false;
      pendingUnlock = null;
      return true;
    },
    requestCliHandoff: () =>
      port.sourceKind !== "cli" &&
      localUnlocked &&
      latestSnapshot?.cliEnabled === true &&
      latestSnapshot.sourceMode !== "cli" &&
      latestSnapshot.state === "active" &&
      send({ type: "cli.handoff" }),
    selectPage: (label) =>
      port.sourceKind !== "cli" &&
      localUnlocked &&
      latestSnapshot?.cliEnabled === true &&
      latestSnapshot.sourceMode === "cli" &&
      send({ type: "source.page", account: { label } }),
    setPolicy: (choice) => send({ type: "policy.set", ...choice }),
    stopPolicy: () => send({ type: "policy.stop" }),
    decide(id, decision) {
      const current = latestSnapshot;
      const waiting =
        current?.boundAt != null &&
        pendingReset === null &&
        current.state !== "revoked" &&
        approvalsView(current.policy, current.requests, Date.now()).pending.some(
          (item) => item.id === id,
        );
      if (
        !waiting ||
        (port.sourceKind !== "cli" && current?.sourceMode === "cli") ||
        (decision === "approve" && !localUnlocked)
      )
        return false;
      return send({ type: "request.decide", id, decision });
    },
    disconnectAccount() {
      localUnlocked = false;
      startBinding = false;
      pendingUnlock = null;
      pendingReset = accountRevision;
      return send({ type: "account.disconnect" });
    },
    sendHosted: (command) =>
      port.sourceKind !== "cli" &&
      latestSnapshot?.sourceMode !== "cli" &&
      pendingReset === null &&
      send({ ...command, channel: HOSTED_CHANNEL }),
    expireIfDue(now = port.now()) {
      if (stopped || pairingDeadline === null || now < pairingDeadline) return false;
      expirePairing();
      return true;
    },
    isStopped: () => stopped,
    isOpen: () => socket?.readyState === 1,
    isLocallyUnlocked: () => localUnlocked,
    isResetPending: () => pendingReset !== null,
    canConnect: () =>
      !stopped &&
      pendingReset === null &&
      socket?.readyState === 1 &&
      (pairingDeadline === null || port.now() < pairingDeadline),
    accountRevision: () => accountRevision,
    pairingDeadline: () => pairingDeadline,
    snapshot: () => latestSnapshot,
    hostedRequestIds: () => announcedHostedRequests,
    onState(listener) {
      stateListeners.add(listener);
    },
    onConnection(listener) {
      connectionListeners.add(listener);
      listener(!stopped && socket?.readyState === 1);
    },
    onAccountReset(listener) {
      resetListeners.add(listener);
    },
    onHostedFrame(listener) {
      hostedListeners.add(listener);
    },
  };
}
