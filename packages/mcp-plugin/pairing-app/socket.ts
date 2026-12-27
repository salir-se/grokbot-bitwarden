/**
 * DOM adapter of the access page over the headless owner source (`owner-source.ts`). The
 * source keeps the one WebSocket to the page address, the 1500 ms heartbeat poll and the
 * room's protocol; this module wires the browser into the source's port and renders the view
 * from the pure view-model into the page's elements. The heartbeat's clock runs in a dedicated
 * worker so a hidden tab's throttled timers do not let the source lease lapse. This module runs
 * only in the browser.
 */

import { HOSTED_CHANNEL } from "@salir/gbb-common/browser";

import { wireAccessLog } from "./access-log.ts";
import {
  type ActivityItemView,
  type ApprovalsView,
  approvalsView,
  type PendingRequestView,
} from "./approvals.ts";
import { wireBrowserSessions } from "./browser-sessions.ts";
import { clearConfirmation, restoreConfirmation, saveConfirmation } from "./confirmation.ts";
import type { HeartbeatWorkerPort } from "./heartbeat.ts";
import type { HostedOwnerPort } from "./hosted-owner.ts";
import { createOwnerSource, type OwnerSourceSnapshot } from "./owner-source.ts";
import {
  formatCountdown,
  type SessionChallenge,
  type SessionState,
  sessionView,
} from "./view-model.ts";

/** The room's state as the owner source applied it; the page keeps the policy in IndexedDB. */
type StateMessage = OwnerSourceSnapshot;

/**
 * Heartbeat cadence (CLI-10). The server suspends a source whose last heartbeat is more than
 * 5000 ms old (UL-03), so three heartbeats fit in that lease and one late or lost poll does not
 * suspend a healthy page. The tick comes from the heartbeat worker, or the page timer when no
 * worker can start. The page passes these to its owner source; they equal its defaults.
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
function loadStoredPolicy(storageKey: string): Promise<unknown> {
  return new Promise((resolve) => {
    try {
      const request = indexedDB.open(APPROVALS_DB, 1);
      request.onupgradeneeded = () => request.result.createObjectStore("policy");
      request.onsuccess = () => {
        const database = request.result;
        const read = database
          .transaction("policy", "readonly")
          .objectStore("policy")
          .get(storageKey);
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

function storePolicy(storageKey: string, policy: unknown): void {
  try {
    const request = indexedDB.open(APPROVALS_DB, 1);
    request.onupgradeneeded = () => request.result.createObjectStore("policy");
    request.onsuccess = () => {
      const database = request.result;
      const transaction = database.transaction("policy", "readwrite");
      const store = transaction.objectStore("policy");
      if (policy == null) store.delete(storageKey);
      else store.put(policy, storageKey);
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
  isCliSource(): boolean;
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

  /** The protocol client; the page only wires the browser in and draws what it reports. */
  const session = createOwnerSource(
    {
      openSocket: () => host.websocket(host.location.pathname + "/ws"),
      now: () => host.now(),
      setTimeout: (handler, ms) => host.setTimeout(handler, ms),
      clearTimeout: (handle) => host.clearTimeout(handle),
      heartbeatWorker: (path) => host.heartbeatWorker?.(path) ?? null,
      loadPolicy: () => loadStoredPolicy(host.location.pathname),
      storePolicy: (policy) => storePolicy(host.location.pathname, policy),
      pollMs: POLL_MS,
      retryMs: RETRY_MS,
    },
    {
      transport(online) {
        accessLog.transport(online);
        if (online) showStatus("Connected");
      },
      closed(lastState) {
        showStatus(lastState === "revoked" ? "Disconnected" : "Reconnecting");
      },
      hosted: (frame) => accessLog.hosted(frame),
      browserSessions: (frame) => browserSessions?.receive(frame),
      accountReset(hadSnapshot) {
        if (hadSnapshot) accessLog.accountReset();
        choosingDuration = false;
        confirmed = undefined;
        hiddenLegacyRequests.clear();
        queuedHostedFocus = null;
        clearCode(hadSnapshot);
        storePolicy(host.location.pathname, null);
      },
      snapshot: (message) => accessLog.state(message),
      render,
      handoff(code, expiresInMs) {
        cliHandoffDeadline = host.now() + expiresInMs;
        const value = host.element("cli-handoff-code");
        if (value) value.textContent = code;
        const panel = host.element("cli-handoff");
        if (panel) panel.hidden = false;
      },
      ending() {
        clearCode();
        storePolicy(host.location.pathname, null);
        invitationDeadline = 0;
        invitationPath = "";
      },
      ended(message) {
        showStatus(
          message.terminalReason === "pairing_expired" ? "Pairing expired" : "Disconnected",
        );
      },
      stopping() {
        if (clockTimer !== null) host.clearTimeout(clockTimer);
      },
    },
  );
  const browserSessions = wireBrowserSessions(host, session);
  let clockTimer: number | null = null;
  let cliHandoffDeadline = 0;
  let localAccountLabel = "Bitwarden account";
  let invitationDeadline = 0;
  let invitationPath = "";
  let requestedFreshInvitation = false;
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
  /** The code this page already showed; later messages may omit it. */
  let shownChallenge: SessionChallenge | null = null;
  // A duration picker is a draft. Heartbeat snapshots must not close it while choosing.
  let choosingDuration = false;
  let confirmed: ApprovalsView | undefined;
  const durations = [
    ["duration-10-minutes", "10_minutes"],
    ["duration-1-hour", "1_hour"],
    ["duration-1-day", "1_day"],
  ] as const;

  const hostedFocusListeners = new Set<(id: string) => void>();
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
      session.accountRevision(),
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
        session.accountRevision(),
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
    const latestSnapshot = session.snapshot();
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
    if (elements.copyCode) elements.copyCode.disabled = session.isStopped() || view.code === null;
    if (shownChallenge && view.code === null && elements.confirmationStatus)
      elements.confirmationStatus.textContent = view.message;
    if (elements.renew) {
      elements.renew.hidden = !view.showRenew;
      elements.renew.disabled =
        !session.isLocallyUnlocked() ||
        session.isStopped() ||
        !session.isOpen() ||
        session.snapshot()?.sourceMode === "cli";
    }
  }

  async function copyCode(): Promise<void> {
    refreshClock();
    if (
      session.isStopped() ||
      !shownChallenge?.code ||
      confirmationDeadline === null ||
      host.now() >= confirmationDeadline
    )
      return;
    const code = shownChallenge.code;
    const identity = shownChallenge;
    const revision = session.accountRevision();
    try {
      await host.copyToClipboard(code);
      if (!shownChallenge || session.isStopped()) return;
      if (elements.confirmationStatus)
        elements.confirmationStatus.textContent =
          shownChallenge.code === code &&
          shownChallenge.id === identity.id &&
          session.accountRevision() === revision &&
          confirmationRemaining() > 0
            ? "Code copied"
            : "Code changed. Copy again.";
    } catch {
      if (!shownChallenge || session.isStopped()) return;
      if (elements.confirmationStatus)
        elements.confirmationStatus.textContent = "Copy unavailable. Select and copy the code.";
    }
  }

  function refreshClock(): void {
    if (clockTimer !== null) host.clearTimeout(clockTimer);
    clockTimer = null;
    const now = host.now();
    if (cliHandoffDeadline && now >= cliHandoffDeadline) clearCliHandoff();
    if (session.expireIfDue(now)) return;
    renderConfirmation();
    const snapshot = session.snapshot();
    if (snapshot) renderRequests(snapshot);
    const remaining = session.isStopped()
      ? 0
      : Math.min(30_000, Math.max(0, invitationDeadline - now));
    const invitationReady = remaining > 0 && invitationPath !== "";
    if (elements.handoff) elements.handoff.hidden = !invitationReady;
    if (elements.copyInvitation) elements.copyInvitation.disabled = !invitationReady;
    if (elements.handoffCountdown)
      elements.handoffCountdown.textContent = `${Math.ceil(remaining / 1000)}s`;
    elements.handoffProgress?.setAttribute("stroke-dashoffset", String(100 - remaining / 300));
    const pairingDeadline = session.pairingDeadline();
    if (elements.pairingWindow)
      elements.pairingWindow.hidden = pairingDeadline === null || session.isStopped();
    if (elements.pairingCountdown)
      elements.pairingCountdown.textContent =
        pairingDeadline === null ? "" : formatCountdown(pairingDeadline - now);
    if (
      !session.isStopped() &&
      invitationDeadline > 0 &&
      !invitationReady &&
      !requestedFreshInvitation
    ) {
      requestedFreshInvitation = true;
      if (elements.invitationStatus)
        elements.invitationStatus.textContent = "Waiting for a fresh invitation";
      session.poll();
    }
    if (
      !session.isStopped() &&
      (session.pairingDeadline() !== null ||
        invitationDeadline > 0 ||
        confirmationDeadline !== null ||
        requestRows.size > 0)
    )
      clockTimer = host.setTimeout(refreshClock, 1000);
  }

  async function copyInvitation(): Promise<void> {
    refreshClock();
    if (session.isStopped() || !invitationPath || host.now() >= invitationDeadline) return;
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
      existing.allow.disabled =
        !session.isLocallyUnlocked() ||
        session.isStopped() ||
        !session.isOpen() ||
        session.snapshot()?.sourceMode === "cli";
      existing.deny.disabled =
        session.isStopped() || !session.isOpen() || session.snapshot()?.sourceMode === "cli";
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
        session.isStopped() ||
        !session.isOpen() ||
        session.snapshot()?.sourceMode === "cli" ||
        (decision === "approve" && !session.isLocallyUnlocked());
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
    const bound =
      message.boundAt != null && message.state !== "revoked" && !session.isResetPending();
    const pending = bound
      ? view.pending.filter(
          (item) => !hiddenLegacyRequests.has(item.id) && !session.hostedRequestIds().has(item.id),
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
      (hiddenLegacyRequests.has(requestedFocus) || session.hostedRequestIds().has(requestedFocus))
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
  function clearCliHandoff(): void {
    cliHandoffDeadline = 0;
    const code = host.element("cli-handoff-code");
    if (code) code.textContent = "";
    const panel = host.element("cli-handoff");
    if (panel) panel.hidden = true;
  }
  function renderCliControls(message: StateMessage): void {
    const panel = host.element("cli-source");
    if (panel)
      panel.hidden = !message.cliEnabled || message.boundAt === null || message.state === "revoked";
    const cli = message.sourceMode === "cli";
    const useCli = host.element("use-local-cli") as HTMLButtonElement | null;
    const usePage = host.element("use-this-page") as HTMLButtonElement | null;
    if (useCli) {
      useCli.hidden = cli;
      useCli.disabled = !session.isLocallyUnlocked() || message.state !== "active";
    }
    if (usePage) {
      usePage.hidden = !cli;
      usePage.disabled = !session.isLocallyUnlocked();
    }
    const status = host.element("cli-source-status");
    if (status)
      status.textContent = cli
        ? "The CLI is the access source. Decisions and approval modes are controlled in its terminal. Unlock this page to switch back."
        : "This page is the access source. Hand control to a local terminal for longer tasks.";
    if (cli || message.state === "revoked" || !session.isLocallyUnlocked()) clearCliHandoff();
    const modes = host.element("approval-mode-controls") as HTMLFieldSetElement | null;
    if (modes) modes.disabled = cli;
    if (elements.stopAllowance) elements.stopAllowance.disabled = cli;
  }

  function renderApprovals(message: StateMessage): void {
    renderCliControls(message);
    const view = approvalsView(
      message.policy,
      message.requests,
      message.policyAsOfMs ?? Date.now(),
    );
    if (
      view.mode !== confirmed?.mode ||
      message.sourceMode === "cli" ||
      message.state === "revoked"
    )
      choosingDuration = false;
    confirmed = view;
    renderMode(view);
    renderRequests(message, true);
    if (elements.activityList) {
      elements.activityList.replaceChildren(...view.activity.map(activityItem));
    }
  }

  function renderMode(view: ApprovalsView): void {
    // While replacing an indefinite grant, keep its warning and selection until confirmation.
    const timed =
      view.mode === "allow_all_timed" || (choosingDuration && view.mode === "ask_every_time");
    if (elements.modeAsk) elements.modeAsk.checked = !timed && view.mode === "ask_every_time";
    if (elements.modeTimed) elements.modeTimed.checked = timed;
    if (elements.modeUntil)
      elements.modeUntil.checked = !timed && view.mode === "allow_all_until_disconnect";
    if (elements.durations) elements.durations.hidden = !timed && !choosingDuration;
    for (const [id, duration] of durations) {
      const radio = host.element(id) as HTMLInputElement | null;
      if (radio) radio.checked = view.duration === duration;
    }
    if (elements.untilWarning) {
      elements.untilWarning.hidden = view.mode !== "allow_all_until_disconnect";
    }
    if (elements.allowance) {
      elements.allowance.hidden = view.allowanceLine === null;
      elements.allowance.textContent = view.allowanceLine ?? "";
    }
    const title = host.element("mode-title");
    const detail = host.element("mode-detail");
    if (title && detail) {
      title.textContent = view.showStop ? "Automatic fills" : "Ask every time";
      detail.textContent = view.showStop
        ? "All eligible sites · " +
          (view.allowanceCountdown ? view.allowanceCountdown + " left" : "Until disconnect")
        : "Automatic fills are off";
    }
    if (elements.stopAllowance) elements.stopAllowance.hidden = !view.showStop;
  }

  function restoreConfirmedMode(): void {
    choosingDuration = false;
    if (confirmed) renderMode(confirmed);
  }

  /** Draws one state the source applied; the source logged it and told state listeners first. */
  function render(message: StateMessage): void {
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
      if (terminal && browserSessions?.emergencyUnconfirmed())
        elements.pageEnded.textContent +=
          " Website cleanup remains unconfirmed. Check the agent browser before using it again.";
    }
    refreshClock();
  }

  /** Redraws the request list from the latest applied state, if there is one. */
  function renderLatestRequests(): void {
    const snapshot = session.snapshot();
    if (snapshot) renderRequests(snapshot);
  }

  if (elements.renew) {
    elements.renew.addEventListener("click", () => {
      if (session.isLocallyUnlocked()) session.bind();
    });
  }
  host.element("use-local-cli")?.addEventListener("click", () => {
    clearCliHandoff();
    session.requestCliHandoff();
  });
  host.element("use-this-page")?.addEventListener("click", () => {
    clearCliHandoff();
    session.selectPage(localAccountLabel);
  });
  elements.copyInvitation?.addEventListener("click", copyInvitation);
  elements.copyCode?.addEventListener("click", copyCode);
  if (elements.modeAsk) {
    elements.modeAsk.addEventListener("change", () => {
      // Back to ask every time; the room confirms with the next state broadcast.
      restoreConfirmedMode();
      session.stopPolicy();
    });
  }
  if (elements.modeTimed) {
    elements.modeTimed.addEventListener("change", () => {
      // Choosing "for a while" only reveals the three durations; one of them activates.
      choosingDuration = true;
      if (confirmed) renderMode(confirmed);
    });
  }
  if (elements.modeUntil) {
    elements.modeUntil.addEventListener("change", () => {
      const agreed = host.confirm(
        "Allow every login without asking until you disconnect? This stays on with no timer until you turn it off here or press Disconnect.",
      );
      restoreConfirmedMode();
      if (agreed) session.setPolicy({ mode: "allow_all_until_disconnect" });
    });
  }
  for (const [id, duration] of durations) {
    const radio = host.element(id) as HTMLInputElement | null;
    radio?.addEventListener("change", () => {
      restoreConfirmedMode();
      session.setPolicy({ mode: "allow_all_timed", duration });
    });
  }
  if (elements.stopAllowance) {
    elements.stopAllowance.addEventListener("click", () => session.stopPolicy());
  }
  if (elements.requestList) {
    elements.requestList.addEventListener("click", (event) => {
      const target = (event.target as HTMLElement | null)?.closest?.("[data-request]");
      if (!target) return;
      const id = target.getAttribute("data-request");
      const decision = target.getAttribute("data-decision");
      if (id && (decision === "approve" || decision === "denied")) session.decide(id, decision);
    });
  }

  if (host.isNarrow() && elements.handoffPanel && "open" in elements.handoffPanel)
    (elements.handoffPanel as HTMLDetailsElement).open = false;
  host.onResume(() => {
    refreshClock();
    session.wake();
  });

  session.connect();

  return {
    hosted: {
      copyFingerprint(text) {
        if (!/^[a-f0-9]{64}$/.test(text)) return Promise.reject(new Error("CLIPBOARD_UNAVAILABLE"));
        return host.copyToClipboard(text);
      },
      send: (command) => session.sendHosted(command),
      onMessage: (listener) => session.onHostedFrame(listener),
      onConnection: (listener) => session.onConnection(listener),
      onRequestFocus(listener) {
        hostedFocusListeners.add(listener);
        if (queuedHostedFocus !== null) {
          listener(queuedHostedFocus);
          queuedHostedFocus = null;
        }
      },
      hideLegacyRequests(ids) {
        hiddenLegacyRequests = new Set(ids.filter((id) => /^r\.[A-Za-z0-9_-]{22}$/.test(id)));
        renderLatestRequests();
      },
    },
    /**
     * Integration point for the Bitwarden unlock work: once that browser has unlocked the
     * vault, it calls this with a short display label. No page element is wired to it, so
     * nothing can pretend to unlock today.
     */
    notifyBitwardenUnlocked(label: string): void {
      if (session.isStopped()) return;
      const settings = host.element("access-settings");
      if (!session.isLocallyUnlocked() && settings && "open" in settings)
        (settings as HTMLDetailsElement).open = true;
      localAccountLabel = label;
      session.markUnlocked(label);
      const snapshot = session.snapshot();
      if (snapshot) renderCliControls(snapshot);
      renderLatestRequests();
    },
    /**
     * Tells the room that Bitwarden is locked in this browser again (the unlock work
     * calls this from the Lock button, Disconnect and page hide). From `unlocked` or
     * `awaiting_confirmation` the room falls back to `opened`; from `active` it
     * suspends; other states change nothing.
     */
    notifyBitwardenLocked(): void {
      session.lock();
      clearCliHandoff();
      renderLatestRequests();
      renderConfirmation();
    },
    canConnect: () => session.canConnect(),
    isCliSource: () => session.snapshot()?.sourceMode === "cli",
    disconnectBitwarden(): void {
      accessLog.command({ type: "account.disconnect" });
      browserSessions?.reset();
      clearCode();
      session.disconnectAccount();
      renderLatestRequests();
    },
    accountRevision: () => session.accountRevision(),
    focusRequest(id: string): void {
      if (session.isStopped() || !/^r\.[A-Za-z0-9_-]{22}$/.test(id)) return;
      if (hiddenLegacyRequests.has(id) || session.hostedRequestIds().has(id)) {
        if (elements.requestFocusStatus) elements.requestFocusStatus.textContent = "";
        queuedHostedFocus = id;
        for (const listener of hostedFocusListeners) listener(id);
        if (hostedFocusListeners.size > 0) queuedHostedFocus = null;
        session.send({ channel: HOSTED_CHANNEL, kind: "context" });
        return;
      }
      requestedFocus = id;
      if (elements.requestFocusStatus)
        elements.requestFocusStatus.textContent = "Refreshing this request…";
      session.wake();
    },
    onAccountReset: (listener: () => void) => session.onAccountReset(listener),
    /** Follows the room's session state; the unlock area renders from it. */
    onState: (listener: (state: SessionState) => void) => session.onState(listener),
    stop: () => session.stop(),
  };
}
