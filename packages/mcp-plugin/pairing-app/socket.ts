/**
 * Socket glue of the access page: one WebSocket to the page address, a poll every five
 * seconds so the server needs no timer, and the view from the pure view-model rendered into
 * the page's elements. This module runs only in the browser.
 */

import {
  type ActivityItemView,
  type ApprovalsView,
  approvalsView,
  type PendingRequestView,
} from "./approvals.ts";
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
}

const POLL_MS = 5000;
const RETRY_MS = 1500;
/** A separate small database: the policy is not a secret, and it restores allowances. */
const APPROVALS_DB = "gbb-access-approvals";

export interface PairingPageElements {
  binding: Element | null;
  code: Element | null;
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
  activityList: HTMLElement | null;
}

export interface PairingPageHost {
  location: { pathname: string; protocol: string; host: string };
  element(id: string): HTMLElement | null;
  create(tag: string): HTMLElement;
  confirm(message: string): boolean;
  websocket(path: string): WebSocket;
  copyToClipboard(text: string): Promise<void>;
  now(): number;
  setTimeout(handler: () => void, ms: number): number;
  clearTimeout(handle: number): void;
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
  };
}): PairingPageHost {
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
    // The timers are read from the window so every call keeps the window as its
    // receiver: a browser throws "Illegal invocation" when a window method runs on
    // another object, which broke the liveness poll, the reconnect and every cancel.
    setTimeout: (handler, ms) => browser.window.setTimeout(handler, ms),
    clearTimeout: (handle) => browser.window.clearTimeout(handle),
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
  notifyBitwardenUnlocked(label: string): void;
  notifyBitwardenLocked(): void;
  canConnect(): boolean;
  disconnectBitwarden(): void;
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
    activityList: host.element("activity-list"),
  };

  let socket: WebSocket | null = null;
  let pollTimer: number | null = null;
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
  const resetListeners = new Set<() => void>();
  /** The code this page already showed; later messages may omit it. */
  let shownChallenge: SessionChallenge | null = null;
  /** The mode the server last reported; radio buttons follow it only when it changes. */
  let lastMode = "ask_every_time";

  /** Listeners that follow the room's session state (the unlock area uses them). */
  const stateListeners = new Set<(state: SessionState) => void>();

  function showStatus(text: string): void {
    if (elements.status) elements.status.textContent = text;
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
    shownChallenge = null;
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
    if (!stopped && (pairingDeadline !== null || invitationDeadline > 0))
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
    const row = host.create("li");
    const website = host.create("strong");
    website.textContent = item.website;
    row.appendChild(website);
    if (item.reason) {
      const reason = host.create("span");
      reason.textContent = ` — ${item.reason}`;
      row.appendChild(reason);
    }
    const countdown = host.create("span");
    countdown.textContent = ` — decides in ${item.countdown}`;
    row.appendChild(countdown);
    for (const [decision, label] of [
      ["approve", "Approve"],
      ["denied", "Deny"],
    ] as const) {
      const button = host.create("button");
      button.setAttribute("type", "button");
      button.textContent = label;
      button.setAttribute("data-request", item.id);
      button.setAttribute("data-decision", decision);
      row.appendChild(button);
    }
    return row;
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

    if (elements.requestList) {
      elements.requestList.replaceChildren(...view.pending.map(requestItem));
    }
    if (elements.activityList) {
      elements.activityList.replaceChildren(...view.activity.map(activityItem));
    }
  }

  function render(message: StateMessage): void {
    latestSnapshot = message;
    lastState = message.state;
    for (const listener of stateListeners) listener(message.state);
    const challenge =
      message.challenge ?? (message.state === "awaiting_confirmation" ? shownChallenge : null);
    if (message.challenge !== null) shownChallenge = message.challenge;

    const view = sessionView({
      state: message.state,
      account: message.account,
      challenge,
      terminalReason: message.terminalReason ?? null,
    });
    if (elements.binding) elements.binding.textContent = view.message;
    if (elements.code) {
      elements.code.textContent = view.code ?? "";
      if (elements.code.parentElement) elements.code.parentElement.hidden = view.code === null;
    }
    if (elements.renew) elements.renew.hidden = !view.showRenew;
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
    if (!message || message.type !== "state") return;
    const revision = message.accountRevision ?? 0;
    if (!Number.isSafeInteger(revision) || revision < accountRevision) return;
    if (revision > accountRevision) {
      accountRevision = revision;
      startBinding = false;
      pendingUnlock = null;
      shownChallenge = null;
      pairingDeadline = null;
      if (pendingReset !== null && revision > pendingReset) pendingReset = null;
      for (const listener of resetListeners) listener();
    }
    if (message.state === "revoked") {
      finish(message);
      return;
    }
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
    if (stopped) return;
    socket = host.websocket(host.location.pathname + "/ws");
    socket.onopen = () => {
      showStatus("Connected");
      // Offer what this browser kept before the first poll, so a reload restores the
      // owner's allowance with its original expiry.
      const revisionAtConnect = accountRevision;
      void loadStoredPolicy().then((policy) => {
        if (
          pendingReset === null &&
          accountRevision === revisionAtConnect &&
          policy !== null &&
          policy !== undefined
        )
          send({ type: "policy.sync", policy });
      });
      const poll = () => {
        if (!socket || socket.readyState !== 1) return;
        send({ type: "poll" });
        pollTimer = host.setTimeout(poll, POLL_MS);
      };
      poll();
    };
    socket.onmessage = (event) => receive(event.data);
    socket.onclose = () => {
      if (pollTimer !== null) host.clearTimeout(pollTimer);
      if (stopped) return;
      for (const listener of stateListeners) listener(lastState);
      showStatus(lastState === "revoked" ? "Disconnected" : "Reconnecting");
      retryTimer = host.setTimeout(connect, RETRY_MS);
    };
    socket.onerror = () => socket?.close();
  }

  if (elements.renew) {
    elements.renew.addEventListener("click", () => send({ type: "bind" }));
  }
  elements.copyInvitation?.addEventListener("click", copyInvitation);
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
      if (id && (decision === "approve" || decision === "denied")) {
        send({ type: "request.decide", id, decision });
      }
    });
  }

  function stop(): void {
    stopped = true;
    if (pollTimer !== null) host.clearTimeout(pollTimer);
    if (retryTimer !== null) host.clearTimeout(retryTimer);
    if (clockTimer !== null) host.clearTimeout(clockTimer);
    socket?.close();
  }

  connect();

  return {
    /**
     * Integration point for the Bitwarden unlock work: once that browser has unlocked the
     * vault, it calls this with a short display label. No page element is wired to it, so
     * nothing can pretend to unlock today.
     */
    notifyBitwardenUnlocked(label: string): void {
      if (stopped) return;
      startBinding = true;
      pendingUnlock = label;
      if (send({ type: "unlocked", account: { label } })) pendingUnlock = null;
    },
    /**
     * Tells the room that Bitwarden is locked in this browser again (the unlock work
     * calls this from the Lock button, Disconnect and page hide). From `unlocked` or
     * `awaiting_confirmation` the room falls back to `opened`; from `active` it
     * suspends; other states change nothing.
     */
    notifyBitwardenLocked(): void {
      pendingUnlock = null;
      startBinding = false;
      send({ type: "lock" });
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
      startBinding = false;
      pendingUnlock = null;
      pendingReset = accountRevision;
      shownChallenge = null;
      send({ type: "account.disconnect" });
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
