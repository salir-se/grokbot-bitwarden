/**
 * DOM wiring of the unlock form: builds the controller with the page's own fetch and
 * the key-derivation worker, wires the form and the Lock button, and renders from the
 * pure view. The only dynamic string rendered from the vault is the masked account
 * label; values, keys and item content are never placed into the DOM.
 *
 * This module runs only in the browser page; tests inject a fake host.
 */

import type { SessionState } from "../view-model.ts";
import { createUnlockController, type FetchLike, type UnlockController } from "./controller.ts";
import { createKdfWorkerDeriver, type WorkerLike } from "./derive-in-worker.ts";
import { type RoomState, unlockFormView } from "./view.ts";

export interface UnlockUiHost {
  element(id: string): HTMLElement | null;
  worker(url: string): WorkerLike;
  fetch: FetchLike;
  onPageHide(handler: () => void): void;
}

/** What the page object (socket glue) provides to the unlock area. */
export interface UnlockPageHooks {
  notifyBitwardenUnlocked(label: string): void;
  notifyBitwardenLocked(): void;
  canConnect(): boolean;
  isCliSource?(): boolean;
  disconnectBitwarden(): void;
  onAccountReset(listener: () => void): void;
  onState(listener: (state: SessionState) => void): void;
}

/** The page's own elements, found once; every missing element simply stays silent. */
function defaultHost(browser: {
  document: Document;
  window: {
    addEventListener(type: string, handler: () => void): void;
    fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response>;
  };
  worker: (url: string) => WorkerLike;
}): UnlockUiHost {
  return {
    element: (id) => browser.document.getElementById(id),
    worker: browser.worker,
    // Fetch is read from the window so every call keeps the window as its receiver:
    // a browser throws "Illegal invocation" when a window method runs on another
    // object, which broke every unlock attempt of the real page.
    fetch: (input, init) => browser.window.fetch(input, init),
    onPageHide: (handler) => browser.window.addEventListener("pagehide", handler),
  };
}

interface UnlockElements {
  section: HTMLElement | null;
  form: HTMLFormElement | null;
  region: HTMLSelectElement | null;
  email: HTMLInputElement | null;
  password: HTMLInputElement | null;
  button: HTMLButtonElement | null;
  codeRow: HTMLElement | null;
  codeLabel: HTMLElement | null;
  code: HTMLInputElement | null;
  codeButton: HTMLButtonElement | null;
  approvals: HTMLElement | null;
  copy: HTMLElement | null;
  note: HTMLElement | null;
  heading: HTMLElement | null;
  pairing: HTMLElement | null;
  status: HTMLElement | null;
  disconnect: HTMLButtonElement | null;
}

function readElements(host: UnlockUiHost): UnlockElements {
  return {
    section: host.element("unlock"),
    form: host.element("unlock-form") as HTMLFormElement | null,
    region: host.element("unlock-region") as HTMLSelectElement | null,
    email: host.element("unlock-email") as HTMLInputElement | null,
    password: host.element("unlock-password") as HTMLInputElement | null,
    button: host.element("unlock-button") as HTMLButtonElement | null,
    codeRow: host.element("unlock-code-row"),
    codeLabel: host.element("unlock-code-label"),
    code: host.element("unlock-code") as HTMLInputElement | null,
    codeButton: host.element("unlock-continue") as HTMLButtonElement | null,
    approvals: host.element("approvals"),
    copy: host.element("unlock-copy"),
    note: host.element("unlock-note"),
    heading: host.element("unlock-heading"),
    pairing: host.element("session"),
    status: host.element("unlock-status"),
    disconnect: host.element("disconnect") as HTMLButtonElement | null,
  };
}

/**
 * The master-password field is a text input wearing disc masking, so no browser or
 * password manager sees a login form to save or refill; where a browser lacks the
 * masking property the type returns to `password` at startup, so typed characters are
 * never shown in the clear.
 */
function keepMasterPasswordMasked(password: HTMLInputElement | null): void {
  if (!password) return;
  const maskingSupported =
    typeof CSS !== "undefined" &&
    typeof CSS.supports === "function" &&
    CSS.supports("-webkit-text-security", "disc");
  if (!maskingSupported) password.type = "password";
}

/** Wires the unlock form, the Lock button and the lock-on-exit paths. */
export function wireUnlockUi(page: UnlockPageHooks, browser?: Window): UnlockController {
  const host = browser
    ? defaultHost({
        document: browser.document,
        window: browser,
        // A real Window exposes the Worker constructor as a property; the test host
        // injects a fake instead.
        worker: (url) =>
          new (browser as unknown as { Worker: new (url: string) => WorkerLike }).Worker(url),
      })
    : defaultHost({
        document: document,
        window: window,
        worker: (url) => new Worker(url) as unknown as WorkerLike,
      });

  const controller = createUnlockController({
    relayFetch: host.fetch,
    deriveMasterKey: createKdfWorkerDeriver({
      createWorker: () => host.worker("/pair/kdf-worker.js"),
    }),
  });
  const elements = readElements(host);
  keepMasterPasswordMasked(elements.password);
  const permissions = host.element("permissions-panel") as HTMLDialogElement | null;

  let roomState: RoomState = "opened";
  let disconnectPending = false;
  let syncOnRestore = false;
  let restoreCheck: Promise<void> | null = null;

  function render(): void {
    const view = unlockFormView(
      (disconnectPending || page.isCliSource?.()) && roomState !== "revoked" ? "opened" : roomState,
      controller.status,
    );
    const busy = view.busy || disconnectPending || !page.canConnect();
    if (elements.section) elements.section.hidden = !view.showSection;
    if (elements.form) {
      elements.form.hidden = !view.showForm;
      if (elements.region) elements.region.disabled = busy;
      if (elements.email) elements.email.disabled = busy;
      if (elements.password) elements.password.disabled = busy;
      if (elements.button) {
        elements.button.disabled = busy;
        elements.button.hidden = !view.showForm;
      }
    }
    if (!view.showForm && elements.password) elements.password.value = "";
    if (elements.codeRow) elements.codeRow.hidden = !view.showCode;
    if (elements.codeLabel && view.codeLabel) elements.codeLabel.textContent = view.codeLabel;
    if (elements.code) elements.code.disabled = busy;
    if (!view.showCode && elements.code) elements.code.value = "";
    if (elements.codeButton) elements.codeButton.disabled = busy;
    if (elements.disconnect) elements.disconnect.hidden = !view.showDisconnect;
    if (!view.showDisconnect && permissions?.open) permissions.close();
    if (elements.approvals) elements.approvals.hidden = !view.showDisconnect;
    if (elements.pairing) elements.pairing.hidden = !view.showDisconnect;
    if (elements.copy) elements.copy.hidden = view.showDisconnect;
    if (elements.note) elements.note.hidden = view.showDisconnect;
    if (elements.heading)
      elements.heading.textContent = view.showDisconnect
        ? "Bitwarden connected"
        : "Connect Bitwarden";
    if (elements.status) elements.status.textContent = view.message ?? "";
  }

  controller.subscribe((status) => {
    restoreCheck = null;
    render();
    // The room learns only the masked label; nothing else about the account or the
    // keys ever leaves the page.
    if (!disconnectPending && status.phase === "unlocked" && status.account !== null) {
      page.notifyBitwardenUnlocked(status.account);
    }
  });
  page.onState((state) => {
    roomState = state;
    if (state === "suspended") syncOnRestore = true;
    if (
      state === "active" &&
      syncOnRestore &&
      controller.status.phase === "unlocked" &&
      !page.isCliSource?.()
    ) {
      syncOnRestore = false;
      const check = controller.sync();
      restoreCheck = check;
      void check.catch(() => {
        if (restoreCheck === check && roomState === "active" && elements.status)
          elements.status.textContent =
            "Bitwarden could not sync after reconnecting. The next lookup will retry.";
      });
    }
    // The room reported the session revoked: nothing is left to protect, so the keys
    // go at once. The room already knows; no message is sent.
    if (state === "revoked") controller.lock();
    else if (
      !page.isCliSource?.() &&
      (state === "unlocked" || state === "awaiting_confirmation" || state === "active") &&
      (controller.status.phase === "signing_in" ||
        controller.status.phase === "unlocking" ||
        controller.status.phase === "second_factor" ||
        controller.status.phase === "new_device")
    )
      controller.lock();
    render();
    if (
      !disconnectPending &&
      (state === "opened" || state === "suspended") &&
      controller.status.phase === "unlocked" &&
      controller.status.account !== null &&
      page.canConnect()
    )
      page.notifyBitwardenUnlocked(controller.status.account);
  });

  if (elements.form) {
    elements.form.addEventListener("submit", (event) => {
      event.preventDefault();
      if (
        disconnectPending ||
        !page.canConnect() ||
        !elements.region ||
        !elements.email ||
        !elements.password
      )
        return;
      const value = elements.password.value;
      // The password field is cleared immediately; the value lives only in this scope.
      elements.password.value = "";
      void controller.start({
        region: elements.region.value === "eu" ? "eu" : "us",
        email: elements.email.value,
        password: value,
      });
    });
  }
  if (elements.codeButton) {
    elements.codeButton.addEventListener("click", () => {
      const code = elements.code?.value ?? "";
      if (elements.code) elements.code.value = "";
      if (controller.status.phase === "second_factor") void controller.submitSecondFactor(code);
      else if (controller.status.phase === "new_device") void controller.submitNewDeviceCode(code);
    });
  }

  function lockNow(): void {
    controller.lock();
    page.notifyBitwardenLocked();
  }

  page.onAccountReset(() => {
    disconnectPending = false;
    syncOnRestore = true;
    roomState = "opened";
    controller.lock();
  });
  // Fence local asynchronous work before notifying the room.
  if (elements.disconnect) {
    elements.disconnect.addEventListener("click", () => {
      disconnectPending = true;
      controller.lock();
      page.disconnectBitwarden();
      render();
    });
  }
  // Leaving the page drops the keys; the room is told best effort before the socket
  // closes, and the room's close handling falls back regardless.
  host.onPageHide(lockNow);

  render();
  return controller;
}

export { defaultHost as defaultUnlockUiHost };
