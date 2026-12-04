/**
 * Socket glue of the access page: one WebSocket to the page address, a poll every five
 * seconds so the server needs no timer, and the view from the pure view-model rendered into
 * the page's elements. This module runs only in the browser.
 */

import { type SessionChallenge, type SessionState, sessionView } from "./view-model.ts";

interface StateMessage {
  type: "state";
  openPages: number;
  handoffSvgPath: string;
  handoffExpiresInMs: number;
  state: SessionState;
  account: string | null;
  challenge: SessionChallenge | null;
}

const POLL_MS = 5000;
const RETRY_MS = 1500;

export interface PairingPageElements {
  binding: Element | null;
  code: Element | null;
  approve: HTMLButtonElement | null;
  renew: HTMLButtonElement | null;
  disconnect: HTMLButtonElement | null;
  pages: Element | null;
  handoff: HTMLImageElement | null;
  status: Element | null;
}

export interface PairingPageHost {
  location: { pathname: string; protocol: string; host: string };
  element(id: string): HTMLElement | null;
  confirm(message: string): boolean;
  websocket(path: string): WebSocket;
  setTimeout(handler: () => void, ms: number): number;
  clearTimeout(handle: number): void;
}

/** The page's own elements, found once; every missing element simply stays silent. */
function defaultHost(browser: {
  location: { pathname: string; protocol: string; host: string };
  document: Document;
  window: { confirm(message?: string): boolean };
  setTimeout: typeof setTimeout;
  clearTimeout: typeof clearTimeout;
}): PairingPageHost {
  return {
    location: browser.location,
    element: (id) => browser.document.getElementById(id),
    confirm: (message) => browser.window.confirm(message),
    websocket: (path) => {
      const protocol = browser.location.protocol === "https:" ? "wss:" : "ws:";
      return new WebSocket(protocol + "//" + browser.location.host + path);
    },
    setTimeout: browser.setTimeout,
    clearTimeout: browser.clearTimeout,
  };
}

export function startPairingPage(browser?: Window): {
  notifyBitwardenUnlocked(label: string): void;
  stop(): void;
} {
  const host = browser
    ? defaultHost({
        location: browser.location,
        document: browser.document,
        window: browser,
        setTimeout: browser.setTimeout.bind(browser),
        clearTimeout: browser.clearTimeout.bind(browser),
      })
    : defaultHost({
        location: location,
        document: document,
        window: window,
        setTimeout: setTimeout,
        clearTimeout: clearTimeout,
      });

  // The address is the only way back to this page, so this browser keeps it.
  const request = indexedDB.open("gbb-access", 1);
  request.onupgradeneeded = () => request.result.createObjectStore("session");
  request.onsuccess = () => {
    const database = request.result;
    const transaction = database.transaction("session", "readwrite");
    transaction.objectStore("session").put(host.location.pathname, "current");
    transaction.oncomplete = () => database.close();
  };

  const elements: PairingPageElements = {
    binding: host.element("binding"),
    code: host.element("challenge-code"),
    approve: host.element("approve") as HTMLButtonElement | null,
    renew: host.element("renew") as HTMLButtonElement | null,
    disconnect: host.element("disconnect") as HTMLButtonElement | null,
    pages: host.element("pages"),
    handoff: host.element("handoff") as HTMLImageElement | null,
    status: host.element("connection"),
  };

  let socket: WebSocket | null = null;
  let pollTimer: number | null = null;
  let retryTimer: number | null = null;
  let stopped = false;
  let lastState: SessionState = "opened";
  /** The code this page already showed; later messages may omit it. */
  let shownChallenge: SessionChallenge | null = null;

  function showStatus(text: string): void {
    if (elements.status) elements.status.textContent = text;
  }

  function send(message: unknown): void {
    if (socket && socket.readyState === 1) socket.send(JSON.stringify(message));
  }

  function render(message: StateMessage): void {
    lastState = message.state;
    const challenge =
      message.challenge ?? (message.state === "awaiting_confirmation" ? shownChallenge : null);
    if (message.challenge !== null) shownChallenge = message.challenge;

    const view = sessionView({
      state: message.state,
      account: message.account,
      challenge,
    });
    if (elements.binding) elements.binding.textContent = view.message;
    if (elements.code) elements.code.textContent = view.code ?? "";
    if (elements.approve) elements.approve.hidden = !view.showApprove;
    if (elements.renew) elements.renew.hidden = !view.showRenew;
    if (elements.disconnect) elements.disconnect.hidden = !view.showDisconnect;
    if (elements.pages) elements.pages.textContent = String(message.openPages);
    if (
      elements.handoff &&
      message.handoffSvgPath &&
      elements.handoff.getAttribute("src") !== message.handoffSvgPath
    ) {
      elements.handoff.setAttribute("src", message.handoffSvgPath);
    }
  }

  function receive(raw: unknown): void {
    let message: StateMessage;
    try {
      message = JSON.parse(String(raw)) as StateMessage;
    } catch {
      return;
    }
    if (!message || message.type !== "state") return;
    render(message);
    if (message.state === "revoked") stop();
  }

  function connect(): void {
    if (stopped) return;
    socket = host.websocket(host.location.pathname + "/ws");
    socket.onopen = () => {
      showStatus("Connected");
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
      showStatus(lastState === "revoked" ? "Disconnected" : "Reconnecting");
      retryTimer = host.setTimeout(connect, RETRY_MS);
    };
    socket.onerror = () => socket?.close();
  }

  if (elements.approve) {
    elements.approve.addEventListener("click", () => send({ type: "bind" }));
  }
  if (elements.renew) {
    // The same message the Approve press sends: the room voids the current challenge,
    // expired, exhausted or still valid, and issues a fresh code for two more minutes.
    elements.renew.addEventListener("click", () => send({ type: "bind" }));
  }
  if (elements.disconnect) {
    elements.disconnect.addEventListener("click", () => {
      const agreed = host.confirm(
        "Disconnect Grok Bot from Bitwarden? This page cannot be used again afterwards.",
      );
      if (agreed) send({ type: "disconnect" });
    });
  }

  connect();

  return {
    /**
     * Integration point for the Bitwarden unlock work: once that browser has unlocked the
     * vault, it calls this with a short display label. No page element is wired to it, so
     * nothing can pretend to unlock today.
     */
    notifyBitwardenUnlocked(label: string): void {
      send({ type: "unlocked", account: { label } });
    },
    stop(): void {
      stopped = true;
      if (pollTimer !== null) host.clearTimeout(pollTimer);
      if (retryTimer !== null) host.clearTimeout(retryTimer);
      socket?.close();
    },
  };
}
