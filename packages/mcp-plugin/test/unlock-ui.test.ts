import { describe, expect, spyOn, test } from "bun:test";

import type { UnlockController } from "../pairing-app/unlock/controller.ts";
import { handleKdfRequest } from "../pairing-app/unlock/kdf-worker.ts";
import { type UnlockUiHost, wireUnlockUi } from "../pairing-app/unlock/ui.ts";
import { unlockFormView } from "../pairing-app/unlock/view.ts";
import { tokenResponseFor } from "./fixtures/unlock-token.ts";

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

interface Harness {
  readonly controller: UnlockController;
  readonly syncCount: () => number;
  readonly disconnectedCount: { value: number };
  readonly element: (id: string) => FakeElement;
  readonly unlockedLabels: string[];
  readonly lockedCount: { value: number };
  readonly roomStates: string[];
  deliverRoomState(state: string): void;
  deliverReset(): void;
  submit(): Promise<void>;
}

test("returning to a connected page reannounces an unlock only while this page still owns its vault keys", async () => {
  // Given: the owner's vault remains unlocked while its transport was suspended.
  const h = await harness();
  await h.submit();
  expect(h.unlockedLabels).toHaveLength(1);

  // When: the recovered socket reports that the paired connection is suspended.
  h.deliverRoomState("suspended");

  // Then: the existing local unlock resumes access without asking for the master password again.
  expect(h.unlockedLabels).toHaveLength(2);

  // And: a real local lock or account reset can never be undone by foreground state messages.
  h.controller.lock();
  h.deliverRoomState("opened");
  h.deliverRoomState("suspended");
  h.deliverReset();
  h.deliverRoomState("suspended");
  expect(h.unlockedLabels).toHaveLength(2);
});

test("reconnecting checks the vault again once the connection is active", async () => {
  // Given: the owner disconnects an active vault and unlocks again.
  const h = await harness();
  await h.submit();
  h.deliverRoomState("active");
  h.element("disconnect").dispatch("click", {});
  h.deliverReset();
  await h.submit();
  expect(h.syncCount()).toBe(2);

  // When: the new connection becomes active and receives another status update.
  h.deliverRoomState("active");
  h.deliverRoomState("active");

  // Then: the restored connection requests one additional sync without a new lookup.
  expect(h.syncCount()).toBe(3);

  // And: resuming the unlocked page also checks once, but a locked page cannot sync.
  h.deliverRoomState("suspended");
  h.deliverRoomState("active");
  expect(h.syncCount()).toBe(4);
  h.deliverReset();
  h.deliverRoomState("active");
  expect(h.syncCount()).toBe(4);
});

test("a failed reconnect sync reports a fixed warning only to the current owner", async () => {
  // Given: the owner's vault service becomes unavailable during reconnect.
  const h = await harness();
  await h.submit();
  const sync = spyOn(h.controller, "sync").mockRejectedValue(new Error("private detail"));
  try {
    // When: the unlocked page resumes.
    h.deliverRoomState("suspended");
    h.deliverRoomState("active");
    await Promise.resolve();

    // Then: the warning explains retry without showing the service response.
    expect(h.element("unlock-status").textContent).toBe(
      "Bitwarden could not sync after reconnecting. The next lookup will retry.",
    );

    // And: a late failure after disconnect cannot replace the locked page's message.
    h.deliverRoomState("suspended");
    h.deliverRoomState("active");
    h.deliverReset();
    const locked = h.element("unlock-status").textContent;
    await Promise.resolve();
    expect(h.element("unlock-status").textContent).toBe(locked);
  } finally {
    sync.mockRestore();
  }
});

/** Wires the unlock UI against fake elements, a fake relay and a fake worker. */
async function harness(options?: {
  tokenReply?: ScriptedReply;
  echoRoomState?: boolean;
}): Promise<Harness> {
  const tokenBody = await tokenResponseFor(PASSWORD, EMAIL);
  const signIn = [
    () => ({ status: 200, body: { kdf: 0, kdfIterations: 5_000 } }),
    () => options?.tokenReply ?? { status: 200, body: tokenBody },
  ];
  const relay = fakeRelay([...signIn, ...signIn]);
  let syncs = 0;
  const elements: Record<string, FakeElement> = {};
  const element = (id: string) => (elements[id] ??= new FakeElement());
  const unlockedLabels: string[] = [];
  const lockedCount = { value: 0 };
  const disconnectedCount = { value: 0 };
  const roomStates: string[] = [];
  const stateListeners: Array<(state: string) => void> = [];
  const resetListeners: Array<() => void> = [];
  const hDeliverRoomState = (state: string) => {
    roomStates.push(state);
    for (const listener of stateListeners) listener(state);
  };

  const controller = wireUnlockUi(
    {
      notifyBitwardenUnlocked: (label) => unlockedLabels.push(label),
      notifyBitwardenLocked: () => {
        lockedCount.value += 1;
      },
      canConnect: () => true,
      disconnectBitwarden: () => {
        disconnectedCount.value += 1;
      },
      onAccountReset: (listener) => {
        resetListeners.push(listener);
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
      fetch: async (path: string, init?: RequestInit) => {
        if (path !== "/vault/api/sync") return relay.fetch(path, init);
        syncs++;
        return Response.json({ ciphers: [] });
      },
      // The fake worker answers with the real derivation handler, so the whole message
      // protocol between page and worker is exercised. The class itself is passed so
      // the page's `new Worker(url)` keeps working.
      Worker: FakeWorker,
    } as unknown as Window,
  );

  return {
    controller,
    syncCount: () => syncs,
    disconnectedCount,
    element,
    unlockedLabels,
    lockedCount,
    roomStates,
    deliverRoomState: hDeliverRoomState,
    deliverReset: () => {
      for (const listener of resetListeners) listener();
    },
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
      if (
        options?.echoRoomState !== false &&
        element("unlock-status").textContent.startsWith("Bitwarden unlocked as")
      ) {
        hDeliverRoomState("unlocked");
      }
    },
  };
}

describe("the unlock form view", () => {
  test("owners can unlock a new or suspended page without seeing a stale code prompt", () => {
    // Given: the idle controller and the two room states that admit the form
    const status = {
      phase: "idle" as const,
      message: null,
      errorCode: null,
      secondFactor: null,
      account: null,
    };

    // When: the owner opens a new connection or returns after suspension.
    for (const state of ["opened", "suspended"] as const) {
      const view = unlockFormView(state, status);

      // Then: the password form is usable and no previous challenge remains.
      expect(view.showCode).toBe(false);
      expect(view.codeLabel).toBeNull();
      expect(view.showSection).toBe(true);
      expect(view.showForm).toBe(true);
      expect(view.showDisconnect).toBe(false);
      expect(view.busy).toBe(false);
    }
  });

  test("an unlocked room hides the form and shows the Disconnect button", () => {
    // Given: the controller finished and the room reported unlocked
    const status = {
      phase: "unlocked" as const,
      message: "Bitwarden unlocked as jo***ph@example.com",
      errorCode: null,
      secondFactor: null,
      account: "jo***ph@example.com",
    };

    // When: the view is built for the unlocked, waiting and active room states
    const views = ["opened", "unlocked", "awaiting_confirmation", "active"].map((state) =>
      unlockFormView(state as "unlocked", status),
    );

    // Then: each hides the form and code row and shows only the Disconnect button
    for (const view of views) {
      expect(view.showSection).toBe(true);
      expect(view.showForm).toBe(false);
      expect(view.showCode).toBe(false);
      expect(view.showDisconnect).toBe(true);
    }
  });

  test.each(["unlocked", "awaiting_confirmation", "active"] as const)(
    "%s shows shared connection status without claiming local vault custody",
    (state) => {
      // Given: another copy connected the room but this browser holds no vault keys.
      const view = unlockFormView(state, {
        phase: "idle",
        message: null,
        errorCode: null,
        secondFactor: null,
        account: null,
      });
      // When: this copy renders the authoritative shared connection.
      // Then: it offers global Disconnect and states that its own vault is still locked.
      expect(view.showForm).toBe(false);
      expect(view.showDisconnect).toBe(true);
      expect(view.message).toBe(
        "Bitwarden is connected through another open access page. This page holds no vault keys.",
      );
    },
  );

  test.each([
    { phase: "second_factor", secondFactor: "authenticator", label: "Authenticator code" },
    { phase: "second_factor", secondFactor: "email", label: "E-mail code" },
    { phase: "new_device", secondFactor: null, label: "New-device code" },
  ] as const)(
    "Bitwarden asks for $label without requesting the password again",
    ({ phase, secondFactor, label }) => {
      // Given: Bitwarden has already accepted the password step and needs a code.
      const message = "Enter the one-time code.";

      // When: the access page shows the challenge to the owner.
      const view = unlockFormView("opened", {
        phase,
        secondFactor,
        message,
        errorCode: null,
        account: null,
      });

      // Then: the owner can tell where to find the code and enter it immediately.
      expect(view.showSection).toBe(true);
      expect(view.showCode).toBe(true);
      expect(view.codeLabel).toBe(label);
      expect(view.busy).toBe(false);

      // And: no password prompt or connected-session control is offered.
      expect(view.showForm).toBe(false);
      expect(view.showDisconnect).toBe(false);
    },
  );

  test("a revoked room hides the whole unlock section", () => {
    // Given: the room revoked the session
    // When: the local page still reports an unlocked account
    const view = unlockFormView("revoked", {
      phase: "unlocked",
      message: null,
      errorCode: null,
      secondFactor: null,
      account: "jo***ph@example.com",
    });

    // Then: nothing of the unlock area remains
    expect(view.showSection).toBe(false);
    expect(view.message).toBeNull();
    expect(view.showForm).toBe(false);
    expect(view.showCode).toBe(false);
    expect(view.showDisconnect).toBe(false);
  });
});

describe("the unlock form wiring", () => {
  test("a passive copy mirrors Connected and global Disconnect without receiving keys", async () => {
    // Given: two copies of one connection, with only the first locally unlocked.
    const source = await harness();
    const passive = await harness();
    await source.submit();
    source.deliverRoomState("active");
    passive.deliverRoomState("active");

    // When: the passive copy renders and later backgrounds without unlocking locally.
    expect(passive.element("unlock-heading").textContent).toBe("Bitwarden connected");
    expect(passive.element("unlock-form").hidden).toBe(true);
    expect(passive.element("disconnect").hidden).toBe(false);
    passive.element("unlock-form").dispatch("pagehide", {});

    // Then: both show the shared connection while custody stays solely with the real local source.
    expect(passive.controller.status.phase).toBe("locked");
    expect(passive.controller.status.account).toBeNull();
    expect(passive.unlockedLabels).toEqual([]);
    expect(passive.element("disconnect").hidden).toBe(false);
    expect(passive.element("unlock-status").textContent).toContain("another open access page");
    expect(source.controller.status.phase).toBe("unlocked");
    expect(source.unlockedLabels.length).toBe(1);

    // When: Disconnect is selected from the passive copy and the revision reset reaches both.
    passive.element("disconnect").dispatch("click", {});
    expect(passive.element("unlock-form").hidden).toBe(false);
    passive.deliverRoomState("active");
    expect(passive.element("disconnect").hidden).toBe(true);
    source.deliverReset();
    passive.deliverReset();
    source.deliverRoomState("opened");
    passive.deliverRoomState("opened");

    // Then: both return to login, without the passive copy ever announcing a local unlock.
    expect(source.controller.status.phase).toBe("locked");
    expect(source.element("unlock-form").hidden).toBe(false);
    expect(passive.element("unlock-form").hidden).toBe(false);
    expect(passive.disconnectedCount.value).toBe(1);
    expect(passive.unlockedLabels).toEqual([]);
  });

  test("a shared source becoming connected cancels this copy's unfinished login", async () => {
    // Given: this copy has a pending local sign-in and typed values.
    const h = await harness();
    h.element("unlock-password").value = PASSWORD;
    h.element("unlock-code").value = "123456";
    const pending = h.controller.start({ region: "us", email: EMAIL, password: PASSWORD });

    // When: the room reports that another copy already connected the vault.
    h.deliverRoomState("active");
    await pending;

    // Then: no hidden authentication or stale field value can establish local custody.
    expect(h.controller.status.phase).toBe("locked");
    expect(h.unlockedLabels).toEqual([]);
    expect(h.element("unlock-password").value === "").toBe(true);
    expect(h.element("unlock-code").value === "").toBe(true);
    expect(h.element("disconnect").hidden).toBe(false);
  });

  test("local unlock shows Disconnect and access controls before the room replies; disconnect returns to login", async () => {
    // Given: the login card has no unlocked vault and the room will delay its reply.
    const h = await harness({ echoRoomState: false });
    expect(h.element("approvals").hidden).toBe(true);
    expect(h.element("disconnect").hidden).toBe(true);

    // When: Bitwarden unlocks successfully in this browser.
    await h.submit();

    // Then: the card immediately replaces login with Disconnect and exposes access controls.
    expect(h.controller.status.phase).toBe("unlocked");
    expect(h.element("unlock-form").hidden).toBe(true);
    expect(h.element("disconnect").hidden).toBe(false);
    expect(h.element("approvals").hidden).toBe(false);

    // When: the owner disconnects, without waiting for any room acknowledgment.
    h.element("disconnect").dispatch("click", {});

    // Then: keys are dropped, login returns, and access controls disappear immediately.
    expect(h.controller.status.phase).toBe("locked");
    expect(h.controller.status.account).toBeNull();
    expect(h.disconnectedCount.value).toBe(1);
    expect(h.element("unlock-form").hidden).toBe(false);
    expect(h.element("disconnect").hidden).toBe(true);
    expect(h.element("approvals").hidden).toBe(true);

    // And: a late connected room snapshot cannot expose controls for a locked local vault.
    h.deliverRoomState("active");
    expect(h.element("unlock-form").hidden).toBe(false);
    expect(h.element("approvals").hidden).toBe(true);
  });

  test("disconnecting another copy withdraws this copy's vault and access controls", async () => {
    // Given: this browser has an unlocked vault in the active shared session.
    const h = await harness();
    await h.submit();
    h.deliverRoomState("active");

    // When: another copy withdraws the shared session.
    h.deliverReset();
    h.deliverRoomState("opened");

    // Then: this copy drops its local authority and returns to login without echoing a lock.
    expect(h.controller.status.phase).toBe("locked");
    expect(h.element("unlock-form").hidden).toBe(false);
    expect(h.element("approvals").hidden).toBe(true);
    expect(h.lockedCount.value).toBe(0);
  });

  test("submits the form, unlocks through the worker, reports the masked label", async () => {
    // Given: the wired page with a fake relay and a real-answering fake worker
    const h = await harness();

    // When: the owner fills the form and submits
    await h.submit();

    // Then: the password field was cleared immediately and never rendered anywhere
    expect(h.element("unlock-password").value).toBe("");

    // And: the vault unlocked, the masked label went to the room, and the lock button shows
    expect(h.element("unlock-status").textContent).toBe(
      "Bitwarden unlocked as jo***ph@example.com",
    );
    expect(h.unlockedLabels).toEqual(["jo***ph@example.com"]);
    expect(h.element("unlock-form").hidden).toBe(true);
    expect(h.element("disconnect").hidden).toBe(false);
    expect(h.element("unlock-button").disabled).toBe(false);
  });

  test("the Disconnect button wipes locally and tells the room", async () => {
    // Given: an unlocked wired page
    const h = await harness();
    await h.submit();
    expect(h.element("disconnect").hidden).toBe(false);

    // When: the owner presses Disconnect
    h.element("disconnect").dispatch("click", {});

    // And: the room receives the lock message and broadcasts the fallback to opened
    h.deliverRoomState("opened");

    // Then: the room was told exactly once and the form came back with the locked copy
    expect(h.disconnectedCount.value).toBe(1);
    expect(h.element("unlock-form").hidden).toBe(false);
    expect(h.element("unlock-status").textContent).toContain("locked");
    expect(h.element("disconnect").hidden).toBe(true);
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
    expect(h.controller.status.phase).toBe("locked");

    // And: the shared card returns to login when the room reports no remaining source
    h.deliverRoomState("suspended");
    expect(h.element("unlock-form").hidden).toBe(false);
    expect(h.element("unlock-status").textContent).toContain("locked");
  });
});
