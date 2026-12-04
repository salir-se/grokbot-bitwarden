import { describe, expect, test } from "bun:test";

import { deriveMasterKey, stretchMasterKey, wipeBytes } from "@salir/gbb-common/browser";

import { handleKdfRequest } from "../pairing-app/unlock/kdf-worker.ts";
import { type UnlockUiHost, wireUnlockUi } from "../pairing-app/unlock/ui.ts";
import { unlockFormView } from "../pairing-app/unlock/view.ts";

/**
 * The unlock area of the access page, decided without a browser: the pure view maps
 * room state and controller phase to the form, and the wiring drives the real
 * controller through a fake host whose fake worker answers with the real derivation
 * handler. Lock paths send the room message and wipe locally.
 */

const EMAIL = "joseph@example.com";
const PASSWORD = "master-password-ui-test";

class FakeElement {
  hidden = false;
  textContent = "";
  value = "";
  disabled = false;
  readonly listeners = new Map<string, Array<(event: unknown) => void>>();

  addEventListener(type: string, handler: (event: unknown) => void): void {
    const list = this.listeners.get(type) ?? [];
    list.push(handler);
    this.listeners.set(type, list);
  }

  dispatch(type: string, event: unknown): void {
    for (const handler of this.listeners.get(type) ?? []) handler(event);
  }
}

interface ScriptedReply {
  status: number;
  body: unknown;
}

function fakeRelay(handlers: Array<() => ScriptedReply>): { fetch: typeof fetch } {
  const queue = [...handlers];
  const relayFetch = (async () => {
    const next = queue.shift();
    if (!next) throw new Error("NO_SCRIPTED_HANDLER");
    const scripted = next();
    return new Response(JSON.stringify(scripted.body), {
      status: scripted.status,
      headers: { "content-type": "application/json" },
    });
  }) as unknown as typeof fetch;
  return { fetch: relayFetch };
}

/** A fake worker whose answers come from the real worker-module handler. */
class FakeWorker {
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onerror: ((event: unknown) => void) | null = null;
  readonly posted: unknown[] = [];

  postMessage(message: unknown): void {
    this.posted.push(message);
    void handleKdfRequest(message).then((reply) => {
      this.onmessage?.({ data: reply });
    });
  }

  terminate(): void {}
}

/** Independent type-2 encryption for the fake token response. */
async function encryptWithType2(key64: Uint8Array, plaintext: Uint8Array): Promise<string> {
  const iv = new Uint8Array(16);
  crypto.getRandomValues(iv);
  const encKey = await crypto.subtle.importKey("raw", key64.slice(0, 32), "AES-CBC", false, [
    "encrypt",
  ]);
  const ciphertext = await crypto.subtle.encrypt(
    { name: "AES-CBC", iv },
    encKey,
    plaintext.slice(),
  );
  const macKey = await crypto.subtle.importKey(
    "raw",
    key64.slice(32, 64),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const macInput = new Uint8Array(iv.length + ciphertext.byteLength);
  macInput.set(iv, 0);
  macInput.set(new Uint8Array(ciphertext), iv.length);
  const mac = await crypto.subtle.sign("HMAC", macKey, macInput);
  const b64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));
  return `2.${b64(iv)}|${b64(new Uint8Array(ciphertext))}|${b64(new Uint8Array(mac))}`;
}

/**
 * Builds a token response whose wrapped user key the real PBKDF2 derivation of the
 * fake worker can unwrap: PBKDF2 is deterministic, so the harness repeats it.
 */
async function tokenResponseFor(password: string, email: string): Promise<Record<string, unknown>> {
  const masterKey = await deriveMasterKey(new TextEncoder().encode(password), email, {
    kdf: 0,
    iterations: 5_000,
    memoryMiB: null,
    parallelism: null,
  });
  const stretched = await stretchMasterKey(masterKey);
  const wrapped = await encryptWithType2(stretched, new Uint8Array(64).fill(0x42));
  wipeBytes(stretched);
  wipeBytes(masterKey);
  return { access_token: "ui-token", refresh_token: "ui-refresh", Key: wrapped };
}

interface Harness {
  readonly element: (id: string) => FakeElement;
  readonly unlockedLabels: string[];
  readonly lockedCount: { value: number };
  readonly roomStates: string[];
  deliverRoomState(state: string): void;
  submit(): Promise<void>;
}

/** Wires the unlock UI against fake elements, a fake relay and a fake worker. */
async function harness(options?: { tokenReply?: ScriptedReply }): Promise<Harness> {
  const tokenBody = await tokenResponseFor(PASSWORD, EMAIL);
  const relay = fakeRelay([
    () => ({ status: 200, body: { kdf: 0, kdfIterations: 5_000 } }),
    () => options?.tokenReply ?? { status: 200, body: tokenBody },
    () => ({ status: 200, body: { ciphers: [] } }),
  ]);
  const elements: Record<string, FakeElement> = {};
  const element = (id: string) => (elements[id] ??= new FakeElement());
  const unlockedLabels: string[] = [];
  const lockedCount = { value: 0 };
  const roomStates: string[] = [];
  const stateListeners: Array<(state: string) => void> = [];
  const hDeliverRoomState = (state: string) => {
    roomStates.push(state);
    for (const listener of stateListeners) listener(state);
  };

  wireUnlockUi(
    {
      notifyBitwardenUnlocked: (label) => unlockedLabels.push(label),
      notifyBitwardenLocked: () => {
        lockedCount.value += 1;
      },
      onState: (listener) => {
        stateListeners.push(listener as (state: string) => void);
      },
    },
    {
      // Shaped like a Window: `.document` answers for every unlock element, which all
      // exist in the real page HTML, and the window itself takes the pagehide listener.
      document: { getElementById: (id: string) => element(id) as unknown as HTMLElement },
      addEventListener: (type: string, handler: () => void) => {
        element("unlock-form").addEventListener(type, handler);
      },
      // The same-origin fetch the controller relays through is injectable, so the fake
      // relay answers here instead of any network.
      fetch: relay.fetch,
      // The fake worker answers with the real derivation handler, so the whole message
      // protocol between page and worker is exercised. The class itself is passed so
      // the page's `new Worker(url)` keeps working.
      Worker: FakeWorker,
    } as unknown as Window,
  );

  return {
    element,
    unlockedLabels,
    lockedCount,
    roomStates,
    deliverRoomState: hDeliverRoomState,
    submit: async () => {
      element("unlock-region").value = "eu";
      element("unlock-email").value = EMAIL;
      element("unlock-password").value = PASSWORD;
      element("unlock-form").dispatch("submit", { preventDefault: () => {} });
      // The controller chain runs across several macrotasks (derivation worker,
      // relay, sync); wait until the status line stops being a busy phase.
      const busy = ["Signing in to Bitwarden…", "Unlocking your vault…", ""];
      for (let tick = 0; tick < 200; tick += 1) {
        if (!busy.includes(element("unlock-status").textContent)) break;
        await new Promise((resolve) => setTimeout(resolve, 5));
      }
      // When the page reported the unlock, the room accepts it and broadcasts its own
      // unlocked state back; the form only hides once that reply has been rendered.
      if (element("unlock-status").textContent.startsWith("Bitwarden unlocked as")) {
        hDeliverRoomState("unlocked");
      }
    },
  };
}

describe("the unlock form view", () => {
  test("an opened page shows the form; a suspended one shows it with the reconnect line beside it", () => {
    // Given: the idle controller and the two room states that admit the form
    const status = {
      phase: "idle" as const,
      message: null,
      errorCode: null,
      secondFactor: null,
      account: null,
    };

    // Then: both show the form and neither shows the lock button
    for (const state of ["opened", "suspended"] as const) {
      const view = unlockFormView(state, status);
      expect(view.showSection).toBe(true);
      expect(view.showForm).toBe(true);
      expect(view.showLock).toBe(false);
      expect(view.busy).toBe(false);
    }
  });

  test("an unlocked room hides the form and shows the Lock button", () => {
    // Given: the controller finished and the room reported unlocked
    const status = {
      phase: "unlocked" as const,
      message: "Bitwarden unlocked as jo***@example.com",
      errorCode: null,
      secondFactor: null,
      account: "jo***@example.com",
    };

    // When: the view is built for the unlocked, waiting and active room states
    const views = ["unlocked", "awaiting_confirmation", "active"].map((state) =>
      unlockFormView(state as "unlocked", status),
    );

    // Then: each hides the form and code row and shows only the Lock button
    for (const view of views) {
      expect(view.showSection).toBe(true);
      expect(view.showForm).toBe(false);
      expect(view.showCode).toBe(false);
      expect(view.showLock).toBe(true);
    }
  });

  test("a second-factor or new-device phase shows only the code row with its label", () => {
    // Given: the two code-collecting phases in an opened room
    const authenticator = unlockFormView("opened", {
      phase: "second_factor",
      message: "Enter the six-digit code from your authenticator app.",
      errorCode: null,
      secondFactor: "authenticator",
      account: null,
    });
    const device = unlockFormView("opened", {
      phase: "new_device",
      message: "Enter the one-time code.",
      errorCode: null,
      secondFactor: null,
      account: null,
    });

    // Then: each shows the code row with its own label and no password form
    expect(authenticator.showCode).toBe(true);
    expect(authenticator.codeLabel).toBe("Authenticator code");
    expect(authenticator.showForm).toBe(false);
    expect(device.codeLabel).toBe("New-device code");
    expect(device.showLock).toBe(false);
  });

  test("a revoked room hides the whole unlock section", () => {
    // Given: the room revoked the session
    const view = unlockFormView("revoked", {
      phase: "unlocked",
      message: null,
      errorCode: null,
      secondFactor: null,
      account: "jo***@example.com",
    });

    // Then: nothing of the unlock area remains
    expect(view.showSection).toBe(false);
    expect(view.showLock).toBe(false);
  });
});

describe("the unlock form wiring", () => {
  test("submits the form, unlocks through the worker, reports the masked label", async () => {
    // Given: the wired page with a fake relay and a real-answering fake worker
    const h = await harness();

    // When: the owner fills the form and submits
    await h.submit();

    // Then: the password field was cleared immediately and never rendered anywhere
    expect(h.element("unlock-password").value).toBe("");

    // And: the vault unlocked, the masked label went to the room, and the lock button shows
    expect(h.element("unlock-status").textContent).toBe("Bitwarden unlocked as jo***@example.com");
    expect(h.unlockedLabels).toEqual(["jo***@example.com"]);
    expect(h.element("unlock-form").hidden).toBe(true);
    expect(h.element("lock").hidden).toBe(false);
    expect(h.element("unlock-button").disabled).toBe(false);
  });

  test("the Lock button wipes locally and tells the room", async () => {
    // Given: an unlocked wired page
    const h = await harness();
    await h.submit();
    expect(h.element("lock").hidden).toBe(false);

    // When: the owner presses Lock Bitwarden
    h.element("lock").dispatch("click", {});

    // And: the room receives the lock message and broadcasts the fallback to opened
    h.deliverRoomState("opened");

    // Then: the room was told exactly once and the form came back with the locked copy
    expect(h.lockedCount.value).toBe(1);
    expect(h.element("unlock-form").hidden).toBe(false);
    expect(h.element("unlock-status").textContent).toContain("locked");
    expect(h.element("lock").hidden).toBe(true);
  });

  test("the room's revoked state wipes the keys without a lock message", async () => {
    // Given: an unlocked wired page
    const h = await harness();
    await h.submit();

    // When: the room reports the session revoked
    h.deliverRoomState("revoked");

    // Then: the whole unlock section is gone and no lock message was sent
    expect(h.element("unlock").hidden).toBe(true);
    expect(h.lockedCount.value).toBe(0);
  });

  test("a refused sign-in shows the fixed message and keeps the form", async () => {
    // Given: a relay whose token endpoint refuses the credential
    const h = await harness({
      tokenReply: { status: 400, body: { error_description: "invalid_username_or_password" } },
    });

    // When: the owner submits
    await h.submit();

    // Then: the fixed message shows and the form stays for another try
    expect(h.element("unlock-status").textContent).toBe(
      "The e-mail or master password is not correct.",
    );
    expect(h.element("unlock-form").hidden).toBe(false);
    expect(h.lockedCount.value).toBe(0);
  });

  test("leaving the page locks and tells the room", async () => {
    // Given: an unlocked wired page
    const h = await harness();
    await h.submit();
    expect(h.lockedCount.value).toBe(0);

    // When: the pagehide path runs
    h.element("unlock-form").dispatch("pagehide", {});

    // Then: the room was told once and the controller reports locked
    expect(h.lockedCount.value).toBe(1);
    expect(h.element("unlock-status").textContent).toContain("locked");
  });
});
