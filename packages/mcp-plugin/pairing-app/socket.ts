/**
 * Socket glue of the access page: one WebSocket to the page address, a heartbeat poll every
 * 1500 ms so the server needs no timer, and the view from the pure view-model rendered into
 * the page's elements. The heartbeat's clock runs in a dedicated worker so a hidden tab's
 * throttled timers do not let the source lease lapse; the poll itself is always sent here.
 * This module runs only in the browser.
 */

import {
  HOSTED_CHANNEL,
  type HostedOwnerFrame,
  parseHostedOwnerFrame,
} from "@salir/gbb-common/browser";

import { wireAccessLog } from "./access-log.ts";
import {
  type ActivityItemView,
  type ApprovalsView,
  approvalsView,
  type PendingRequestView,
} from "./approvals.ts";
import { clearConfirmation, restoreConfirmation, saveConfirmation } from "./confirmation.ts";
import { type Heartbeat, type HeartbeatWorkerPort, startHeartbeat } from "./heartbeat.ts";
import type { HostedOwnerPort } from "./hosted-owner.ts";
import {
  formatCountdown,
  type SessionChallenge,
  type SessionState,
  sessionView,
} from "./view-model.ts";

interface StateMessage {
  type: "state";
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
  /** The session's approval policy as plain JSON; the page keeps its own copy in IndexedDB. */
  policy: unknown;
  /** The mode the policy means right now, as the room reads it. */
  mode: string;
  /** The session's recent requests, newest first, each with exactly the allowed fields. */
  requests: unknown[];
  hostedRequestIds?: string[];
}

/**
 * Heartbeat cadence (CLI-10). The server suspends a source whose last heartbeat is more than
 * 5000 ms old (UL-03), so three heartbeats fit in that lease and one late or lost poll does not
 * suspend a healthy page. The tick comes from the heartbeat worker, or the page timer when no
 * worker can start.
 */
const POLL_MS = 1500;
const RETRY_MS = 1500;
/** A separate small database: the policy is not a secret, and it restores allowances. */
const APPROVALS_DB = "gbb-access-approvals";

export interface PairingPageElements {
  binding: Element | null;
  code: Element | null;
  challenge: HTMLElement | null;
  challengeCountdown: HTMLElement | null;
  copyCode: HTMLButtonElement | null;
  confirmationStatus: HTMLElement | null;
  renew: HTMLButtonElement | null;
  pages: Element | null;
  handoff: HTMLImageElement | null;
  handoffPanel: HTMLElement | null;
  handoffCountdown: HTMLElement | null;
  handoffProgress: HTMLElement | null;
  copyInvitation: HTMLButtonElement | null;
  invitationStatus: HTMLElement | null;
  pairingWindow: HTMLElement | null;
  pairingCountdown: HTMLElement | null;
  pageEnded: HTMLElement | null;
  status: Element | null;
  /** The approvals panel: mode radios, duration options, allowance line, stop, and lists. */
  modeAsk: HTMLInputElement | null;
  modeTimed: HTMLInputElement | null;
  modeUntil: HTMLInputElement | null;
  durations: HTMLElement | null;
  untilWarning: HTMLElement | null;
  allowance: HTMLElement | null;
  stopAllowance: HTMLButtonElement | null;
  requestList: HTMLElement | null;
  requests: HTMLElement | null;
  requestHeading: HTMLElement | null;
  requestFocusStatus: HTMLElement | null;
  activityList: HTMLElement | null;
}

export interface PairingPageHost {
  location: { pathname: string; protocol: string; host: string };
  element(id: string): HTMLElement | null;
  create(tag: string): HTMLElement;
  confirm(message: string): boolean;
  websocket(path: string): WebSocket;
  copyToClipboard(text: string): Promise<void>;
  confirmationStorage: Storage | undefined;
  onResume(handler: () => void): void;
  isNarrow(): boolean;
  now(): number;
  setTimeout(handler: () => void, ms: number): number;
  clearTimeout(handle: number): void;
  /** Starts the same-origin heartbeat worker; absent or null where workers are unavailable. */
  heartbeatWorker?(path: string): HeartbeatWorkerPort | null;
}

/** The page's own elements, found once; every missing element simply stays silent. */
function defaultHost(browser: {
  location: { pathname: string; protocol: string; host: string };
  document: Document;
  window: {
    confirm(message?: string): boolean;
    setTimeout(handler: () => void, ms: number): number;
    clearTimeout(handle: number): void;
    navigator?: { clipboard?: { writeText(text: string): Promise<void> } };
    performance?: { now(): number };
    sessionStorage?: Storage;
    addEventListener?(type: string, handler: () => void): void;
    matchMedia?(query: string): { matches: boolean };
    Worker?: new (path: string) => HeartbeatWorkerPort;
  };
}): PairingPageHost {
  let confirmationStorage: Storage | undefined;
  try {
    confirmationStorage = browser.window.sessionStorage;
  } catch {
    /* Optional tab storage. */
  }
  return {
    location: browser.location,
    element: (id) => browser.document.getElementById(id),
    create: (tag) => browser.document.createElement(tag),
    confirm: (message) => browser.window.confirm(message),
    websocket: (path) => {
      const protocol = browser.location.protocol === "https:" ? "wss:" : "ws:";
      return new WebSocket(protocol + "//" + browser.location.host + path);
    },
    copyToClipboard: (text) => {
      const clipboard = browser.window.navigator?.clipboard;
      if (!clipboard) return Promise.reject(new Error("CLIPBOARD_UNAVAILABLE"));
      return clipboard.writeText(text);
    },
    now: () => browser.window.performance?.now() ?? Date.now(),
    confirmationStorage,
    onResume: (handler) => {
      browser.window.addEventListener?.("pageshow", handler);
      browser.document.addEventListener?.("visibilitychange", () => {
        if (browser.document.visibilityState === "visible") handler();
      });
    },
    isNarrow: () => {
      try {
        return browser.window.matchMedia?.("(max-width: 640px)").matches ?? false;
      } catch {
        return false;
      }
    },
    // The timers are read from the window so every call keeps the window as its
    // receiver: a browser throws "Illegal invocation" when a window method runs on
    // another object, which broke the liveness poll, the reconnect and every cancel.
    setTimeout: (handler, ms) => browser.window.setTimeout(handler, ms),
    clearTimeout: (handle) => browser.window.clearTimeout(handle),
    heartbeatWorker: (path) => {
      const Worker = browser.window.Worker;
      return Worker ? new Worker(path) : null;
    },
  };
}

/**
 * The page keeps its own copy of the approval policy in IndexedDB. It is not a secret;
 * the copy is offered to the room on every connect, so a reload restores an allowance
 * with its original expiry.
 */
function loadStoredPolicy(): Promise<unknown> {
  return new Promise((resolve) => {
    try {
      const request = indexedDB.open(APPROVALS_DB, 1);
      request.onupgradeneeded = () => request.result.createObjectStore("policy");
      request.onsuccess = () => {
        const database = request.result;
        const read = database
          .transaction("policy", "readonly")
          .objectStore("policy")
          .get("current");
        read.onsuccess = () => {
          database.close();
          resolve(read.result ?? null);
        };
        read.onerror = () => {
          database.close();
          resolve(null);
        };
      };
      request.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

function storePolicy(policy: unknown): void {
  try {
    const request = indexedDB.open(APPROVALS_DB, 1);
    request.onupgradeneeded = () => request.result.createObjectStore("policy");
    request.onsuccess = () => {
      const database = request.result;
      const transaction = database.transaction("policy", "readwrite");
      transaction.objectStore("policy").put(policy, "current");
      transaction.oncomplete = () => database.close();
    };
  } catch {
    // A browser that refuses IndexedDB still works; the room keeps the policy anyway.
  }
}

export function startPairingPage(browser?: Window): {
  hosted: HostedOwnerPort;
  notifyBitwardenUnlocked(label: string): void;
  notifyBitwardenLocked(): void;
  canConnect(): boolean;
  disconnectBitwarden(): void;
  accountRevision(): number;
  focusRequest(id: string): void;
  onAccountReset(listener: () => void): void;
  onState(listener: (state: SessionState) => void): void;
  stop(): void;
} {
  // The page runs in the real window unless a test injects one; the host reads the
  // timers from that window so they always run with the window as their receiver.
  const source = browser ?? window;
  const host = defaultHost({
    location: source.location,
    document: source.document,
    window: source,
  });
  const accessLog = wireAccessLog(source, host.confirmationStorage, host.location.pathname);

  // This browser keeps the page address, the only way back to this page, for the day
  // something offers a way back from it. Nothing reads the stored address yet, so a
  // browser that refuses IndexedDB works exactly the same.
  try {
    const request = indexedDB.open("gbb-access", 1);
    request.onupgradeneeded = () => {
      try {
        request.result.createObjectStore("session");
      } catch {
        // An unusable store costs nothing today.
      }
    };
    request.onerror = () => {
      // Refused storage is answered silently; the page stays usable regardless.
    };
    request.onsuccess = () => {
      try {
        const database = request.result;
        const transaction = database.transaction("session", "readwrite");
        transaction.objectStore("session").put(host.location.pathname, "current");
        transaction.oncomplete = () => database.close();
      } catch {
        // A store that misbehaves costs the same: nothing today.
      }
    };
  } catch {
    // A browser without IndexedDB at all works the same; the owner finds the page again
    // through the address bar and the history, as before.
  }

  const elements: PairingPageElements = {
    binding: host.element("binding"),
    code: host.element("challenge-code"),
    challenge: host.element("challenge"),
    challengeCountdown: host.element("challenge-countdown"),
    copyCode: host.element("copy-confirmation-code") as HTMLButtonElement | null,
    confirmationStatus: host.element("confirmation-status"),
    renew: host.element("renew") as HTMLButtonElement | null,
    pages: host.element("pages"),
    handoff: host.element("handoff") as HTMLImageElement | null,
    handoffPanel: host.element("handoff-panel"),
    handoffCountdown: host.element("handoff-countdown"),
    handoffProgress: host.element("handoff-progress"),
    copyInvitation: host.element("copy-invitation") as HTMLButtonElement | null,
    invitationStatus: host.element("invitation-status"),
    pairingWindow: host.element("pairing-window"),
    pairingCountdown: host.element("pairing-countdown"),
    pageEnded: host.element("page-ended"),
    status: host.element("connection"),
    modeAsk: host.element("mode-ask") as HTMLInputElement | null,
    modeTimed: host.element("mode-timed") as HTMLInputElement | null,
    modeUntil: host.element("mode-until") as HTMLInputElement | null,
    durations: host.element("durations"),
    untilWarning: host.element("until-warning"),
    allowance: host.element("allowance"),
    stopAllowance: host.element("stop-allowance") as HTMLButtonElement | null,
    requestList: host.element("request-list"),
    requests: host.element("requests"),
    requestHeading: host.element("requests-heading"),
    requestFocusStatus: host.element("request-focus-status"),
    activityList: host.element("activity-list"),
  };

  let socket: WebSocket | null = null;
  let heartbeat: Heartbeat | null = null;
  let retryTimer: number | null = null;
  let clockTimer: number | null = null;
  let pairingDeadline: number | null = null;
  let invitationDeadline = 0;
  let invitationPath = "";
  let requestedFreshInvitation = false;
  let latestSnapshot: StateMessage | null = null;
  let stopped = false;
  let lastState: SessionState = "opened";
  let accountRevision = 0;
  let startBinding = false;
  let pendingReset: number | null = null;
  let pendingUnlock: string | null = null;
  let localUnlocked = false;
  let confirmationDeadline: number | null = null;
  let confirmationWallDeadline: number | null = null;
  let requestedFocus: string | null = null;
  let requestOrder = "";
  const requestRows = new Map<
    string,
    {
      row: HTMLElement;
      website: HTMLElement;
      reason: HTMLElement;
      countdown: HTMLElement;
      allow: HTMLButtonElement;
      deny: HTMLButtonElement;
    }
  >();
  const resetListeners = new Set<() => void>();
  /** The code this page already showed; later messages may omit it. */
  let shownChallenge: SessionChallenge | null = null;
  /** The mode the server last reported; radio buttons follow it only when it changes. */
  let lastMode = "ask_every_time";

  /** Listeners that follow the room's session state (the unlock area uses them). */
  const stateListeners = new Set<(state: SessionState) => void>();
  const hostedMessages = new Set<(frame: HostedOwnerFrame) => void>();
  const hostedConnections = new Set<(online: boolean) => void>();
  const hostedFocusListeners = new Set<(id: string) => void>();
  let announcedHostedRequests = new Set<string>();
  let queuedHostedFocus: string | null = null;
  let hiddenLegacyRequests = new Set<string>();

  function showStatus(text: string): void {
    if (elements.status) elements.status.textContent = text;
  }

  function clearCode(clearStored = true): void {
    shownChallenge = null;
    confirmationDeadline = null;
    confirmationWallDeadline = null;
    if (clearStored) clearConfirmation(host.confirmationStorage, host.location.pathname);
    if (elements.confirmationStatus) elements.confirmationStatus.textContent = "";
    if (elements.code) elements.code.textContent = "";
    if (elements.challengeCountdown) elements.challengeCountdown.textContent = "";
    if (elements.challenge) elements.challenge.hidden = true;
    if (elements.copyCode) elements.copyCode.disabled = true;
    if (elements.renew) elements.renew.hidden = true;
  }

  function syncConfirmation(message: StateMessage): void {
    const challenge = message.challenge;
    if (
      !["opened", "unlocked", "awaiting_confirmation"].includes(message.state) ||
      !challenge ||
      !Number.isFinite(challenge.expiresInMs) ||
      (challenge.code !== null &&
        (typeof challenge.code !== "string" || !/^[0-9]{6}$/.test(challenge.code))) ||
      (challenge.id !== undefined && !/^[A-Za-z0-9_-]{22}$/.test(challenge.id)) ||
      (challenge.expiresAt !== undefined &&
        (!Number.isSafeInteger(challenge.expiresAt) || challenge.expiresAt <= 0))
    ) {
      clearCode();
      return;
    }
    const sameId = !!challenge.id && shownChallenge?.id === challenge.id;
    const same = sameId && shownChallenge?.expiresAt === challenge.expiresAt;
    const previousDeadline = confirmationDeadline;
    const previousWallDeadline = confirmationWallDeadline;
    if (!same) {
      if (shownChallenge !== null)
        clearConfirmation(host.confirmationStorage, host.location.pathname);
      if (elements.confirmationStatus) elements.confirmationStatus.textContent = "";
    }
    const restored = restoreConfirmation(
      host.confirmationStorage,
      host.location.pathname,
      challenge,
      accountRevision,
    );
    let code = challenge.code ?? restored?.code ?? null;
    if (code === null && same) code = shownChallenge?.code ?? null;
    const duration = Math.min(120_000, Math.max(0, restored?.expiresInMs ?? challenge.expiresInMs));
    const deadline = host.now() + duration;
    confirmationDeadline =
      sameId && previousDeadline !== null ? Math.min(previousDeadline, deadline) : deadline;
    const wallDeadline = Date.now() + duration;
    confirmationWallDeadline =
      sameId && previousWallDeadline !== null
        ? Math.min(previousWallDeadline, wallDeadline)
        : wallDeadline;
    shownChallenge = { ...challenge, code };
    if (challenge.code !== null && confirmationDeadline > host.now())
      saveConfirmation(
        host.confirmationStorage,
        host.location.pathname,
        {
          ...challenge,
          expiresInMs: confirmationDeadline - host.now(),
        },
        accountRevision,
      );
  }

  function confirmationRemaining(): number {
    return confirmationDeadline === null
      ? 0
      : Math.max(
          0,
          Math.min(confirmationDeadline - host.now(), (confirmationWallDeadline ?? 0) - Date.now()),
        );
  }

  function renderConfirmation(): void {
    if (!latestSnapshot) return;
    const remaining = confirmationRemaining();
    if (shownChallenge && remaining <= 0) {
      shownChallenge = { ...shownChallenge, code: null, expiresInMs: 0 };
      clearConfirmation(host.confirmationStorage, host.location.pathname);
      if (elements.confirmationStatus)
        elements.confirmationStatus.textContent =
          "This code expired. Unlock Bitwarden for a new code.";
    }
    const view = sessionView({
      state: latestSnapshot.state,
      account: latestSnapshot.account,
      challenge: shownChallenge ? { ...shownChallenge, expiresInMs: remaining } : null,
      terminalReason: latestSnapshot.terminalReason ?? null,
    });
    if (elements.binding) elements.binding.textContent = view.message;
    if (elements.code) elements.code.textContent = view.code ?? "";
    if (elements.challenge) elements.challenge.hidden = shownChallenge === null;
    if (elements.challengeCountdown)
      elements.challengeCountdown.textContent = remaining > 0 ? formatCountdown(remaining) : "0:00";
    if (elements.copyCode) elements.copyCode.disabled = stopped || view.code === null;
    if (shownChallenge && view.code === null && elements.confirmationStatus)
      elements.confirmationStatus.textContent = view.message;
    if (elements.renew) {
      elements.renew.hidden = !view.showRenew;
      elements.renew.disabled = !localUnlocked || stopped || socket?.readyState !== 1;
    }
  }

  async function copyCode(): Promise<void> {
    refreshClock();
    if (
      stopped ||
      !shownChallenge?.code ||
      confirmationDeadline === null ||
      host.now() >= confirmationDeadline
    )
      return;
    const code = shownChallenge.code;
    const identity = shownChallenge;
    const revision = accountRevision;
    try {
      await host.copyToClipboard(code);
      if (!shownChallenge || stopped) return;
      if (elements.confirmationStatus)
        elements.confirmationStatus.textContent =
          shownChallenge.code === code &&
          shownChallenge.id === identity.id &&
          accountRevision === revision &&
          confirmationRemaining() > 0
            ? "Code copied"
            : "Code changed. Copy again.";
    } catch {
      if (!shownChallenge || stopped) return;
      if (elements.confirmationStatus)
        elements.confirmationStatus.textContent = "Copy unavailable. Select and copy the code.";
    }
  }

  function send(message: unknown): boolean {
    if (stopped) return false;
    if (pairingDeadline !== null && host.now() >= pairingDeadline) {
      expirePairing();
      return false;
    }
    if (!socket || socket.readyState !== 1) return false;
    socket.send(JSON.stringify({ ...(message as Record<string, unknown>), accountRevision }));
    return true;
  }

  function finish(message: StateMessage): void {
    pendingReset = null;
    pendingUnlock = null;
    startBinding = false;
    localUnlocked = false;
    clearCode();
    pairingDeadline = null;
    invitationDeadline = 0;
    invitationPath = "";
    stop();
    render(message);
    showStatus(message.terminalReason === "pairing_expired" ? "Pairing expired" : "Disconnected");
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

  function refreshClock(): void {
    if (clockTimer !== null) host.clearTimeout(clockTimer);
    clockTimer = null;
    const now = host.now();
    if (!stopped && pairingDeadline !== null && now >= pairingDeadline) {
      expirePairing();
      return;
    }
    renderConfirmation();
    if (latestSnapshot) renderRequests(latestSnapshot);
    const remaining = stopped ? 0 : Math.min(30_000, Math.max(0, invitationDeadline - now));
    const invitationReady = remaining > 0 && invitationPath !== "";
    if (elements.handoff) elements.handoff.hidden = !invitationReady;
    if (elements.copyInvitation) elements.copyInvitation.disabled = !invitationReady;
    if (elements.handoffCountdown)
      elements.handoffCountdown.textContent = `${Math.ceil(remaining / 1000)}s`;
    elements.handoffProgress?.setAttribute("stroke-dashoffset", String(100 - remaining / 300));
    if (elements.pairingWindow) elements.pairingWindow.hidden = pairingDeadline === null || stopped;
    if (elements.pairingCountdown)
      elements.pairingCountdown.textContent =
        pairingDeadline === null ? "" : formatCountdown(pairingDeadline - now);
    if (!stopped && invitationDeadline > 0 && !invitationReady && !requestedFreshInvitation) {
      requestedFreshInvitation = true;
      if (elements.invitationStatus)
        elements.invitationStatus.textContent = "Waiting for a fresh invitation";
      send({ type: "poll" });
    }
    if (
      !stopped &&
      (pairingDeadline !== null ||
        invitationDeadline > 0 ||
        confirmationDeadline !== null ||
        requestRows.size > 0)
    )
      clockTimer = host.setTimeout(refreshClock, 1000);
  }

  async function copyInvitation(): Promise<void> {
    refreshClock();
    if (stopped || !invitationPath || host.now() >= invitationDeadline) return;
    const path = invitationPath;
    try {
      await host.copyToClipboard(`${host.location.protocol}//${host.location.host}${path}`);
      if (elements.invitationStatus)
        elements.invitationStatus.textContent =
          path === invitationPath && host.now() < invitationDeadline
            ? "Invitation copied"
            : "Invitation changed. Copy again.";
    } catch {
      if (elements.invitationStatus)
        elements.invitationStatus.textContent = "Copy unavailable. Scan the QR code instead.";
    }
  }

  /** Renders one list item of pending requests, with Approve and Deny for the owner. */
  function requestItem(item: PendingRequestView): HTMLElement {
    const existing = requestRows.get(item.id);
    if (existing) {
      existing.website.textContent = item.website;
      existing.reason.textContent = item.reason;
      existing.reason.hidden = !item.reason;
      existing.countdown.textContent = `Expires in ${item.countdown}`;
      existing.allow.disabled = !localUnlocked || stopped || socket?.readyState !== 1;
      existing.deny.disabled = stopped || socket?.readyState !== 1;
      return existing.row;
    }
    const row = host.create("li");
    row.setAttribute("id", `request-${item.id}`);
    row.setAttribute("tabindex", "-1");
    const website = host.create("strong");
    website.textContent = item.website;
    row.appendChild(website);
    const reason = host.create("span");
    reason.textContent = item.reason;
    reason.hidden = !item.reason;
    row.appendChild(reason);
    const countdown = host.create("span");
    countdown.textContent = `Expires in ${item.countdown}`;
    row.appendChild(countdown);
    const buttons: HTMLButtonElement[] = [];
    for (const [decision, label] of [
      ["approve", "Allow"],
      ["denied", "Deny"],
    ] as const) {
      const button = host.create("button") as HTMLButtonElement;
      button.setAttribute("type", "button");
      button.textContent = label;
      button.setAttribute("data-request", item.id);
      button.setAttribute("data-decision", decision);
      button.disabled =
        stopped || socket?.readyState !== 1 || (decision === "approve" && !localUnlocked);
      buttons.push(button);
      row.appendChild(button);
    }
    requestRows.set(item.id, {
      row,
      website,
      reason,
      countdown,
      allow: buttons[0]!,
      deny: buttons[1]!,
    });
    return row;
  }

  function renderRequests(message: StateMessage, fresh = false): void {
    const view = approvalsView(message.policy, message.requests, Date.now());
    const bound = message.boundAt != null && message.state !== "revoked" && pendingReset === null;
    const pending = bound
      ? view.pending.filter(
          (item) => !hiddenLegacyRequests.has(item.id) && !announcedHostedRequests.has(item.id),
        )
      : [];
    const ids = new Set(pending.map((item) => item.id));
    for (const id of requestRows.keys()) if (!ids.has(id)) requestRows.delete(id);
    const rows = pending.map(requestItem);
    const order = pending.map((item) => item.id).join(",");
    if (elements.requestList && order !== requestOrder)
      elements.requestList.replaceChildren(...rows);
    requestOrder = order;
    if (elements.requests)
      elements.requests.hidden =
        !bound || (pending.length === 0 && !elements.requestFocusStatus?.textContent);
    if (
      requestedFocus !== null &&
      (hiddenLegacyRequests.has(requestedFocus) || announcedHostedRequests.has(requestedFocus))
    ) {
      queuedHostedFocus = requestedFocus;
      requestedFocus = null;
      if (elements.requestFocusStatus) elements.requestFocusStatus.textContent = "";
      for (const listener of hostedFocusListeners) listener(queuedHostedFocus);
      if (hostedFocusListeners.size > 0) queuedHostedFocus = null;
    }
    if (fresh && requestedFocus !== null) {
      const row = requestRows.get(requestedFocus)?.row;
      requestedFocus = null;
      if (elements.requestFocusStatus)
        elements.requestFocusStatus.textContent = row
          ? ""
          : "This request was already handled or has expired.";
      try {
        (row ?? elements.requestHeading)?.focus({ preventScroll: true });
        (row ?? elements.requestHeading)?.scrollIntoView({ block: "center", behavior: "auto" });
      } catch {
        /* Focus is an enhancement; the visible request remains available. */
      }
    }
  }

  /** Renders one activity item: website, outcome, time. Never a sign-in. */
  function activityItem(item: ActivityItemView): HTMLElement {
    const row = host.create("li");
    const website = host.create("strong");
    website.textContent = item.website;
    row.appendChild(website);
    const text = host.create("span");
    text.textContent = ` — ${item.outcome} — ${item.time}`;
    row.appendChild(text);
    return row;
  }

  /** The approvals panel: the owner's mode, the allowance, and the request lists. */
  function renderApprovals(message: StateMessage): void {
    const view: ApprovalsView = approvalsView(message.policy, message.requests, Date.now());
    storePolicy(message.policy);

    if (message.mode !== lastMode) {
      lastMode = message.mode;
      if (elements.modeAsk) elements.modeAsk.checked = view.mode === "ask_every_time";
      if (elements.modeTimed) elements.modeTimed.checked = view.mode === "allow_all_timed";
      if (elements.modeUntil)
        elements.modeUntil.checked = view.mode === "allow_all_until_disconnect";
    }
    // The duration options show while the owner is choosing "for a while" or while it runs.
    if (elements.durations) {
      elements.durations.hidden = !(view.mode === "allow_all_timed" || elements.modeTimed?.checked);
    }
    if (elements.untilWarning) {
      elements.untilWarning.hidden = view.mode !== "allow_all_until_disconnect";
    }
    if (elements.allowance) {
      elements.allowance.hidden = view.allowanceLine === null;
      elements.allowance.textContent = view.allowanceLine ?? "";
    }
    if (elements.stopAllowance) elements.stopAllowance.hidden = !view.showStop;

    renderRequests(message, true);
    if (elements.activityList) {
      elements.activityList.replaceChildren(...view.activity.map(activityItem));
    }
  }

  function render(message: StateMessage): void {
    accessLog.state(message);
    latestSnapshot = message;
    lastState = message.state;
    for (const listener of stateListeners) listener(message.state);
    syncConfirmation(message);

    const view = sessionView({
      state: message.state,
      account: message.account,
      challenge: shownChallenge,
      terminalReason: message.terminalReason ?? null,
    });
    renderConfirmation();
    if (elements.pages) elements.pages.textContent = String(message.openPages);
    const invitation = /^\/pair\/qr\/join\/([A-Za-z0-9_-]{22})\.svg$/.exec(message.handoffSvgPath);
    if (message.state !== "revoked" && invitation && Number.isFinite(message.handoffExpiresInMs)) {
      const path = `/pair/join/${invitation[1]}`;
      const deadline = host.now() + Math.min(30_000, Math.max(0, message.handoffExpiresInMs));
      if (path !== invitationPath) {
        invitationDeadline = deadline;
        requestedFreshInvitation = false;
        if (elements.invitationStatus) elements.invitationStatus.textContent = "";
      } else invitationDeadline = Math.min(invitationDeadline, deadline);
      invitationPath = path;
    } else {
      invitationPath = "";
      invitationDeadline = 0;
    }
    if (
      elements.handoff &&
      invitation &&
      invitationDeadline > host.now() &&
      message.state !== "revoked" &&
      elements.handoff.getAttribute("src") !== message.handoffSvgPath
    ) {
      elements.handoff.setAttribute("src", message.handoffSvgPath);
    }
    renderApprovals(message);
    const terminal = message.state === "revoked";
    if (elements.handoffPanel) elements.handoffPanel.hidden = terminal;
    if (elements.pageEnded) {
      elements.pageEnded.hidden = !terminal;
      elements.pageEnded.textContent = terminal ? view.message : "";
    }
    refreshClock();
    if (message.state === "unlocked" && startBinding) {
      startBinding = false;
      send({ type: "bind" });
    } else if (message.state === "active") startBinding = false;
  }

  function receive(raw: unknown): void {
    if (stopped) return;
    let message: StateMessage;
    try {
      message = JSON.parse(String(raw)) as StateMessage;
    } catch {
      return;
    }
    if ((message as unknown as { channel?: unknown })?.channel === HOSTED_CHANNEL) {
      try {
        const frame = parseHostedOwnerFrame(message);
        if (frame.accountRevision !== accountRevision || pendingReset !== null) return;
        accessLog.hosted(frame);
        for (const listener of hostedMessages) listener(frame);
      } catch {
        /* Invalid hosted metadata never enters local consent or release authority. */
      }
      return;
    }
    if (!message || message.type !== "state") return;
    if (
      message.hostedRequestIds !== undefined &&
      (!Array.isArray(message.hostedRequestIds) ||
        message.hostedRequestIds.length > 100 ||
        message.hostedRequestIds.some(
          (id) => typeof id !== "string" || !/^r\.[A-Za-z0-9_-]{22}$/.test(id),
        ) ||
        new Set(message.hostedRequestIds).size !== message.hostedRequestIds.length)
    )
      return;
    const revision = message.accountRevision ?? 0;
    if (!Number.isSafeInteger(revision) || revision < accountRevision) return;
    if (revision > accountRevision) {
      if (latestSnapshot !== null) accessLog.accountReset();
      accountRevision = revision;
      startBinding = false;
      pendingUnlock = null;
      localUnlocked = false;
      hiddenLegacyRequests.clear();
      announcedHostedRequests.clear();
      queuedHostedFocus = null;
      clearCode(latestSnapshot !== null);
      pairingDeadline = null;
      if (pendingReset !== null && revision > pendingReset) pendingReset = null;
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
      const deadline = host.now() + duration;
      pairingDeadline = pairingDeadline === null ? deadline : Math.min(pairingDeadline, deadline);
      if (pairingDeadline <= host.now()) {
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
    render(message);
  }

  function connect(): void {
    if (stopped || socket?.readyState === 0 || socket?.readyState === 1) return;
    if (retryTimer !== null) host.clearTimeout(retryTimer);
    retryTimer = null;
    heartbeat?.stop();
    heartbeat = null;
    const current = host.websocket(host.location.pathname + "/ws");
    socket = current;
    let retired = false;
    const live = () => !stopped && !retired && socket === current;
    current.onopen = () => {
      if (!live()) return;
      accessLog.transport(true);
      showStatus("Connected");
      for (const listener of hostedConnections) listener(true);
      // Offer what this browser kept before the first poll, so a reload restores the
      // owner's allowance with its original expiry.
      const revisionAtConnect = accountRevision;
      void loadStoredPolicy().then((policy) => {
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
          if (!live() || current.readyState !== 1 || !send({ type: "poll" })) beat.stop();
        },
        {
          intervalMs: POLL_MS,
          createWorker: (path) => host.heartbeatWorker?.(path) ?? null,
          setTimeout: (handler, ms) => host.setTimeout(handler, ms),
          clearTimeout: (handle) => host.clearTimeout(handle),
        },
      );
      heartbeat = beat;
      if (!send({ type: "poll" })) beat.stop();
    };
    current.onmessage = (event) => {
      if (live()) receive(event.data);
    };
    current.onclose = () => {
      if (!live()) return;
      accessLog.transport(false);
      retired = true;
      for (const listener of hostedConnections) listener(false);
      heartbeat?.stop();
      heartbeat = null;
      for (const listener of stateListeners) listener(lastState);
      showStatus(lastState === "revoked" ? "Disconnected" : "Reconnecting");
      retryTimer = host.setTimeout(connect, RETRY_MS);
    };
    current.onerror = () => {
      if (live()) current.close();
    };
  }

  if (elements.renew) {
    elements.renew.addEventListener("click", () => {
      if (localUnlocked) send({ type: "bind" });
    });
  }
  elements.copyInvitation?.addEventListener("click", copyInvitation);
  elements.copyCode?.addEventListener("click", copyCode);
  if (elements.modeAsk) {
    elements.modeAsk.addEventListener("change", () => {
      // Back to ask every time; the room confirms with the next state broadcast.
      send({ type: "policy.stop" });
    });
  }
  if (elements.modeTimed) {
    elements.modeTimed.addEventListener("change", () => {
      // Choosing "for a while" only reveals the three durations; one of them activates.
      if (elements.durations) elements.durations.hidden = false;
    });
  }
  if (elements.modeUntil) {
    elements.modeUntil.addEventListener("change", () => {
      const agreed = host.confirm(
        "Allow every login without asking until you disconnect? This stays on with no timer until you turn it off here or press Disconnect.",
      );
      if (agreed) {
        send({ type: "policy.set", mode: "allow_all_until_disconnect" });
      } else if (elements.modeUntil) {
        elements.modeUntil.checked = false;
        if (elements.modeAsk) elements.modeAsk.checked = lastMode === "ask_every_time";
        if (elements.modeTimed) elements.modeTimed.checked = lastMode === "allow_all_timed";
        if (elements.durations) {
          elements.durations.hidden = lastMode !== "allow_all_timed";
        }
      }
    });
  }
  for (const [id, duration] of [
    ["duration-10-minutes", "10_minutes"],
    ["duration-1-hour", "1_hour"],
    ["duration-1-day", "1_day"],
  ] as const) {
    const radio = host.element(id) as HTMLInputElement | null;
    radio?.addEventListener("change", () => {
      send({ type: "policy.set", mode: "allow_all_timed", duration });
    });
  }
  if (elements.stopAllowance) {
    elements.stopAllowance.addEventListener("click", () => send({ type: "policy.stop" }));
  }
  if (elements.requestList) {
    elements.requestList.addEventListener("click", (event) => {
      const target = (event.target as HTMLElement | null)?.closest?.("[data-request]");
      if (!target) return;
      const id = target.getAttribute("data-request");
      const decision = target.getAttribute("data-decision");
      const current = latestSnapshot;
      const waiting =
        current?.boundAt != null &&
        pendingReset === null &&
        current.state !== "revoked" &&
        approvalsView(current.policy, current.requests, Date.now()).pending.some(
          (item) => item.id === id,
        );
      if (waiting && id && (decision === "denied" || (decision === "approve" && localUnlocked))) {
        send({ type: "request.decide", id, decision });
      }
    });
  }

  if (host.isNarrow() && elements.handoffPanel && "open" in elements.handoffPanel)
    (elements.handoffPanel as HTMLDetailsElement).open = false;
  host.onResume(() => {
    refreshClock();
    if (stopped) return;
    if (socket?.readyState === 1) send({ type: "poll" });
    else connect();
  });

  function stop(): void {
    stopped = true;
    for (const listener of hostedConnections) listener(false);
    heartbeat?.stop();
    heartbeat = null;
    if (retryTimer !== null) host.clearTimeout(retryTimer);
    if (clockTimer !== null) host.clearTimeout(clockTimer);
    socket?.close();
  }

  connect();

  return {
    hosted: {
      copyFingerprint(text) {
        if (!/^[a-f0-9]{64}$/.test(text)) return Promise.reject(new Error("CLIPBOARD_UNAVAILABLE"));
        return host.copyToClipboard(text);
      },
      send(command) {
        return pendingReset === null && send({ ...command, channel: HOSTED_CHANNEL });
      },
      onMessage(listener) {
        hostedMessages.add(listener);
      },
      onConnection(listener) {
        hostedConnections.add(listener);
        listener(!stopped && socket?.readyState === 1);
      },
      onRequestFocus(listener) {
        hostedFocusListeners.add(listener);
        if (queuedHostedFocus !== null) {
          listener(queuedHostedFocus);
          queuedHostedFocus = null;
        }
      },
      hideLegacyRequests(ids) {
        hiddenLegacyRequests = new Set(ids.filter((id) => /^r\.[A-Za-z0-9_-]{22}$/.test(id)));
        if (latestSnapshot) renderRequests(latestSnapshot);
      },
    },
    /**
     * Integration point for the Bitwarden unlock work: once that browser has unlocked the
     * vault, it calls this with a short display label. No page element is wired to it, so
     * nothing can pretend to unlock today.
     */
    notifyBitwardenUnlocked(label: string): void {
      if (stopped) return;
      startBinding = true;
      const settings = host.element("access-settings");
      if (!localUnlocked && settings && "open" in settings)
        (settings as HTMLDetailsElement).open = true;
      localUnlocked = true;
      pendingUnlock = label;
      if (send({ type: "unlocked", account: { label } })) pendingUnlock = null;
      if (latestSnapshot) renderRequests(latestSnapshot);
    },
    /**
     * Tells the room that Bitwarden is locked in this browser again (the unlock work
     * calls this from the Lock button, Disconnect and page hide). From `unlocked` or
     * `awaiting_confirmation` the room falls back to `opened`; from `active` it
     * suspends; other states change nothing.
     */
    notifyBitwardenLocked(): void {
      localUnlocked = false;
      pendingUnlock = null;
      startBinding = false;
      send({ type: "lock" });
      if (latestSnapshot) renderRequests(latestSnapshot);
      renderConfirmation();
    },
    canConnect(): boolean {
      return (
        !stopped &&
        pendingReset === null &&
        socket?.readyState === 1 &&
        (pairingDeadline === null || host.now() < pairingDeadline)
      );
    },
    disconnectBitwarden(): void {
      accessLog.command({ type: "account.disconnect" });
      localUnlocked = false;
      startBinding = false;
      pendingUnlock = null;
      pendingReset = accountRevision;
      clearCode();
      send({ type: "account.disconnect" });
      if (latestSnapshot) renderRequests(latestSnapshot);
    },
    accountRevision(): number {
      return accountRevision;
    },
    focusRequest(id: string): void {
      if (stopped || !/^r\.[A-Za-z0-9_-]{22}$/.test(id)) return;
      if (hiddenLegacyRequests.has(id) || announcedHostedRequests.has(id)) {
        if (elements.requestFocusStatus) elements.requestFocusStatus.textContent = "";
        queuedHostedFocus = id;
        for (const listener of hostedFocusListeners) listener(id);
        if (hostedFocusListeners.size > 0) queuedHostedFocus = null;
        send({ channel: HOSTED_CHANNEL, kind: "context" });
        return;
      }
      requestedFocus = id;
      if (elements.requestFocusStatus)
        elements.requestFocusStatus.textContent = "Refreshing this request…";
      if (socket?.readyState === 1) send({ type: "poll" });
      else connect();
    },
    onAccountReset(listener: () => void): void {
      resetListeners.add(listener);
    },
    /** Follows the room's session state; the unlock area renders from it. */
    onState(listener: (state: SessionState) => void): void {
      stateListeners.add(listener);
    },
    stop,
  };
}
