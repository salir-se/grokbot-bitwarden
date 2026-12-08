import type { SessionState } from "./view-model.ts";

export interface NotificationPageHooks {
  onState(listener: (state: SessionState) => void): void;
  onAccountReset(listener: () => void): void;
  accountRevision(): number;
  focusRequest(requestId: string): void;
}

interface Settings {
  available: boolean;
  enabled: boolean;
  publicKey: string;
  accountRevision: number;
}
const record = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);

const OPT_OUT = "gbb.notifications.off";

/** Remembered consent belongs to this browser profile/installed app; room mappings remain revision-bound. */
export function wireNotifications(page: NotificationPageHooks, browser: Window = window): void {
  const panel = browser.document.getElementById("notification-panel");
  const button = browser.document.getElementById("notification-button") as HTMLButtonElement | null;
  const status = browser.document.getElementById("notification-status");
  const install = browser.document.getElementById("notification-install");
  const platform = browser.navigator as Navigator & { standalone?: boolean };
  const apple =
    /iPad|iPhone|iPod/.test(platform.userAgent) ||
    (/Mac/.test(platform.userAgent) && platform.maxTouchPoints > 1);
  const standalone =
    platform.standalone === true || browser.matchMedia?.("(display-mode: standalone)").matches;
  const needsInstall = apple && !standalone;
  const supported =
    browser.isSecureContext &&
    "serviceWorker" in platform &&
    "Notification" in browser &&
    "PushManager" in browser;
  const notifications = (browser as Window & { Notification: typeof Notification }).Notification;
  const api = `${browser.location.pathname}/notifications`;
  let state: SessionState = "opened";
  let generation = 0;
  let busy = false;
  let loadFailed = false;
  let deviceOff = false;
  let deviceSubscribed = false;
  let disableFailed = false;
  let settings: Settings | null = null;
  let registration: ServiceWorkerRegistration | null = null;
  let hasReceivedState = false;
  let pendingFocus: string | null = null;
  const focused = new Set<string>();
  const bound = () => state === "active" || state === "suspended";
  const say = (text: string) => {
    if (status) status.textContent = text;
  };
  const current = (epoch: number, revision: number) =>
    epoch === generation && bound() && page.accountRevision() === revision;

  function optOut(): string | null {
    try {
      return browser.localStorage.getItem(OPT_OUT);
    } catch {
      // Unreadable preferences must never restore a remembered subscription automatically.
      return "unavailable";
    }
  }

  async function bounded<T>(work: Promise<T>): Promise<T> {
    let timer: number | undefined;
    try {
      return await Promise.race([
        work,
        new Promise<never>((_, reject) => {
          timer = browser.setTimeout(() => reject(new Error("UNAVAILABLE")), 8000);
        }),
      ]);
    } finally {
      browser.clearTimeout(timer);
    }
  }

  function render(): void {
    if (panel) panel.hidden = !bound();
    if (install) {
      install.hidden = !needsInstall;
      install.textContent =
        "On iPhone or iPad, add this site to your Home Screen, open it there, then enable notifications.";
    }
    if (button) {
      const canDisable = disableFailed || (!deviceOff && (deviceSubscribed || settings?.enabled));
      button.disabled =
        !bound() ||
        !supported ||
        needsInstall ||
        busy ||
        (!loadFailed &&
          !canDisable &&
          (!settings || !settings.available || notifications.permission === "denied"));
      button.textContent = loadFailed
        ? "Retry notification setup"
        : disableFailed
          ? "Retry disabling notifications"
          : canDisable
            ? "Disable notifications"
            : "Enable notifications";
    }
  }

  async function responseSettings(response: Response, revision: number): Promise<Settings> {
    if (!response.ok) throw new Error("UNAVAILABLE");
    const value: unknown = await response.json();
    if (
      !record(value) ||
      Object.keys(value).length !== 4 ||
      typeof value.available !== "boolean" ||
      typeof value.enabled !== "boolean" ||
      typeof value.publicKey !== "string" ||
      value.accountRevision !== revision
    )
      throw new Error("UNAVAILABLE");
    return value as unknown as Settings;
  }

  function focus(requestId: string): void {
    if (state === "revoked" || !/^r\.[A-Za-z0-9_-]{22}$/.test(requestId) || focused.has(requestId))
      return;
    if (!bound()) {
      pendingFocus = requestId;
      return;
    }
    page.focusRequest(requestId);
    if (focused.size >= 20) focused.delete(focused.values().next().value!);
    focused.add(requestId);
  }

  function subscriptionData(subscription: PushSubscription) {
    const json = subscription.toJSON();
    if (
      typeof subscription.endpoint !== "string" ||
      typeof json.keys?.p256dh !== "string" ||
      typeof json.keys.auth !== "string"
    )
      throw new Error("UNAVAILABLE");
    return {
      endpoint: subscription.endpoint,
      keys: { p256dh: json.keys.p256dh, auth: json.keys.auth },
    };
  }

  function publicKeyBytes(publicKey: string): Uint8Array<ArrayBuffer> {
    if (!/^[A-Za-z0-9_-]+={0,2}$/.test(publicKey)) throw new Error("UNAVAILABLE");
    const encoded = publicKey.replaceAll("-", "+").replaceAll("_", "/");
    const bytes = Uint8Array.from(
      browser.atob(encoded.padEnd(Math.ceil(encoded.length / 4) * 4, "=")),
      (char) => char.charCodeAt(0),
    );
    if (bytes.length !== 65 || bytes[0] !== 4) throw new Error("UNAVAILABLE");
    return bytes;
  }

  function subscriptionMatches(subscription: PushSubscription, publicKey: string): boolean {
    try {
      const expected = publicKeyBytes(publicKey);
      const saved = subscription.options.applicationServerKey;
      return (
        saved !== null &&
        saved.byteLength === expected.length &&
        new Uint8Array(saved).every((byte, index) => byte === expected[index])
      );
    } catch {
      return false;
    }
  }

  async function update(
    method: "POST" | "DELETE",
    revision: number,
    subscription?: PushSubscription,
  ): Promise<Settings> {
    return responseSettings(
      await browser.fetch(api, {
        method,
        credentials: "same-origin",
        cache: "no-store",
        redirect: "error",
        signal: AbortSignal.timeout(8000),
        headers: { "content-type": "application/json" },
        body: JSON.stringify(
          subscription
            ? { accountRevision: revision, subscription: subscriptionData(subscription) }
            : { accountRevision: revision },
        ),
      }),
      revision,
    );
  }

  async function existingSubscription(
    epoch: number,
    revision: number,
  ): Promise<PushSubscription | null> {
    const saved = await bounded(platform.serviceWorker.getRegistration("/pair/"));
    if (!current(epoch, revision)) return null;
    if (
      !saved ||
      saved.scope !== browser.location.origin + "/pair/" ||
      saved.active?.scriptURL !== browser.location.origin + "/pair/sw.js"
    )
      return null;
    registration = saved;
    return bounded(saved.pushManager.getSubscription());
  }

  function disabledStatus(): void {
    say(
      disableFailed
        ? deviceSubscribed
          ? "Browser unsubscribe is incomplete. Other access pages may still notify you. Retry disabling notifications."
          : "Browser notifications are off, but access-page cleanup is incomplete. Retry disabling notifications."
        : "Notifications are disabled for this browser or installed app.",
    );
  }

  async function load(): Promise<void> {
    const epoch = generation,
      revision = page.accountRevision();
    settings = null;
    loadFailed = false;
    disableFailed = false;
    deviceOff = optOut() !== null;
    deviceSubscribed = false;
    render();
    if (needsInstall) {
      say("Open this site from your Home Screen to enable notifications.");
      return;
    }
    if (!supported) {
      say(
        "This browser does not support web notifications. Keep your access page open to see requests.",
      );
      return;
    }
    busy = true;
    render();
    try {
      let value = await responseSettings(
        await browser.fetch(api, {
          credentials: "same-origin",
          cache: "no-store",
          redirect: "error",
          signal: AbortSignal.timeout(8000),
        }),
        revision,
      );
      if (!current(epoch, revision)) return;
      const subscription =
        notifications.permission === "granted" || deviceOff
          ? await existingSubscription(epoch, revision)
          : null;
      if (!current(epoch, revision)) return;
      deviceOff = optOut() !== null;
      let outdated =
        value.available &&
        subscription !== null &&
        !subscriptionMatches(subscription, value.publicKey);
      deviceSubscribed = subscription !== null && (!outdated || deviceOff);
      if (deviceOff || notifications.permission !== "granted" || !subscription || outdated) {
        if (value.enabled) value = await update("DELETE", revision);
        if (!current(epoch, revision)) return;
        disableFailed = deviceOff && deviceSubscribed;
      } else if (value.available && !value.enabled) {
        // Reuse only remembered browser consent. Never prompt, register a worker or subscribe here.
        value = await update("POST", revision, subscription);
        if (!current(epoch, revision) || optOut() !== null) return;
        outdated = !value.available || !subscriptionMatches(subscription, value.publicKey);
        if (outdated) {
          value = await update("DELETE", revision);
          if (!current(epoch, revision) || optOut() !== null) return;
          deviceSubscribed = false;
        }
      }
      settings = value;
      if (deviceOff) disabledStatus();
      else
        say(
          notifications.permission === "denied"
            ? "Notifications are blocked in browser settings."
            : !value.available
              ? "Notifications are not configured on this server."
              : outdated
                ? "Notification setup has changed. Enable notifications again on this device."
                : value.enabled
                  ? "Notifications are enabled for this access page."
                  : "Enable notifications to hear when a request needs your decision.",
        );
    } catch {
      if (current(epoch, revision)) {
        loadFailed = true;
        say("Notification settings could not be reached. Try again.");
      }
    } finally {
      if (current(epoch, revision)) {
        busy = false;
        render();
      }
    }
  }

  button?.addEventListener("click", async () => {
    if (!bound() || !supported || needsInstall || busy) return;
    if (loadFailed) {
      await load();
      return;
    }
    if (!settings) return;
    const epoch = generation,
      revision = page.accountRevision();
    const disabling = disableFailed || (!deviceOff && (deviceSubscribed || settings.enabled));
    if (!disabling && !settings.available) return;
    busy = true;
    render();
    try {
      if (disabling) {
        // Persist intent before asynchronous work: even failed unsubscribe cannot auto-enable later rooms.
        browser.localStorage.setItem(OPT_OUT, crypto.randomUUID());
        deviceOff = true;
        let removed = false;
        let deleted = false;
        try {
          const subscription = await existingSubscription(epoch, revision);
          if (!current(epoch, revision)) return;
          removed = !subscription || (await bounded(subscription.unsubscribe()));
          if (!current(epoch, revision)) return;
        } catch {
          /* Still remove this room even if browser unsubscribe failed. */
        }
        if (!current(epoch, revision)) return;
        deviceSubscribed = !removed;
        try {
          const value = await update("DELETE", revision);
          if (!current(epoch, revision)) return;
          settings = value;
          deleted = true;
        } catch {
          /* Retry cleanup without recreating a browser subscription. */
        }
        if (!current(epoch, revision)) return;
        disableFailed = !removed || !deleted;
        disabledStatus();
        return;
      }
      const preference = optOut();
      if (preference === "unavailable") throw new Error("UNAVAILABLE");
      const unchanged = () => current(epoch, revision) && optOut() === preference;
      // Permission remains in the explicit Enable gesture, before asynchronous setup.
      const granted =
        notifications.permission === "default"
          ? await notifications.requestPermission()
          : notifications.permission;
      if (!unchanged()) return;
      if (granted !== "granted") {
        say(
          granted === "denied"
            ? "Notifications are blocked in browser settings."
            : "Notifications were not enabled.",
        );
        return;
      }
      const publicKey = settings.publicKey;
      const bytes = publicKeyBytes(publicKey);
      registration = await bounded(
        platform.serviceWorker.register("/pair/sw.js", { scope: "/pair/" }),
      );
      if (!unchanged()) return;
      await bounded(platform.serviceWorker.ready);
      if (!unchanged()) return;
      let subscription = await bounded(registration.pushManager.getSubscription());
      if (!unchanged()) return;
      if (subscription && !subscriptionMatches(subscription, publicKey)) {
        if (!(await bounded(subscription.unsubscribe()))) throw new Error("UNAVAILABLE");
        if (!unchanged()) return;
        subscription = null;
      }
      subscription ??= await bounded(
        registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes }),
      );
      if (!unchanged()) return;
      if (!subscriptionMatches(subscription, publicKey)) throw new Error("UNAVAILABLE");
      let value = await update("POST", revision, subscription);
      if (!unchanged()) return;
      if (!value.available || !subscriptionMatches(subscription, value.publicKey)) {
        value = await update("DELETE", revision);
        if (!unchanged()) return;
        settings = value;
        deviceSubscribed = false;
        say(
          value.available
            ? "Notification setup has changed. Enable notifications again on this device."
            : "Notifications are not configured on this server.",
        );
        return;
      }
      browser.localStorage.removeItem(OPT_OUT);
      deviceOff = false;
      deviceSubscribed = true;
      disableFailed = false;
      settings = value;
      say("Notifications are enabled for this access page.");
    } catch {
      if (current(epoch, revision)) say("Notifications could not be updated. Try again.");
    } finally {
      if (current(epoch, revision)) {
        busy = false;
        render();
      }
    }
  });

  function refresh(): void {
    generation++;
    busy = false;
    if (bound()) void load();
  }
  browser.addEventListener("storage", (event) => {
    if (event.key === OPT_OUT || event.key === null) refresh();
  });
  browser.addEventListener("focus", () => {
    if (bound() && !busy) refresh();
  });

  if (supported)
    platform.serviceWorker.addEventListener("message", (event) => {
      const source = event.source;
      if (source !== platform.serviceWorker.controller && source !== registration?.active) return;
      if (
        !source ||
        !("scriptURL" in source) ||
        source.scriptURL !== browser.location.origin + "/pair/sw.js"
      )
        return;
      const value: unknown = event.data;
      if (
        record(value) &&
        Object.keys(value).length === 2 &&
        value.channel === "gbb.notifications" &&
        typeof value.requestId === "string"
      )
        focus(value.requestId);
    });
  page.onAccountReset(() => {
    generation++;
    state = "opened";
    busy = false;
    settings = null;
    loadFailed = false;
    disableFailed = false;
    deviceSubscribed = false;
    // The first revision synchronization precedes the first snapshot; it is not an account reset.
    if (hasReceivedState) pendingFocus = null;
    focused.clear();
    render();
  });
  page.onState((next) => {
    hasReceivedState = true;
    if (next === "revoked") pendingFocus = null;
    if (next === state) return;
    generation++;
    state = next;
    busy = false;
    settings = null;
    loadFailed = false;
    disableFailed = false;
    deviceSubscribed = false;
    render();
    if (bound()) {
      if (pendingFocus !== null) {
        const requestId = pendingFocus;
        pendingFocus = null;
        focus(requestId);
      }
      const fragment = /^#request-(r\.[A-Za-z0-9_-]{22})$/.exec(browser.location.hash);
      if (fragment) {
        focus(fragment[1]!);
        try {
          browser.history.replaceState(null, "", browser.location.pathname);
        } catch {
          /* The hint is already consumed in memory. */
        }
      }
      void load();
    }
  });
  render();
}
