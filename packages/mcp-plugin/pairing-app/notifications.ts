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

/** Permission belongs to the site; subscription registration and Disable belong to this room only. */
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
      button.disabled =
        !bound() ||
        !supported ||
        needsInstall ||
        busy ||
        (!loadFailed &&
          (!settings ||
            (!settings.available && !settings.enabled) ||
            (notifications.permission === "denied" && !settings.enabled)));
      button.textContent = loadFailed
        ? "Retry notification setup"
        : settings?.enabled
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

  async function load(): Promise<void> {
    const epoch = generation,
      revision = page.accountRevision();
    settings = null;
    loadFailed = false;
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
      const value = await responseSettings(
        await browser.fetch(api, {
          credentials: "same-origin",
          cache: "no-store",
          redirect: "error",
          signal: AbortSignal.timeout(8000),
        }),
        revision,
      );
      if (!current(epoch, revision)) return;
      settings = value;
      say(
        notifications.permission === "denied"
          ? "Notifications are blocked in browser settings."
          : !value.available
            ? "Notifications are not configured on this server."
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
    if (!settings || (!settings.available && !settings.enabled)) return;
    const epoch = generation,
      revision = page.accountRevision(),
      disabling = settings.enabled;
    // Request permission in the click's own user activation, before any asynchronous work.
    busy = true;
    render();
    try {
      const granted =
        !disabling && notifications.permission === "default"
          ? await notifications.requestPermission()
          : notifications.permission;
      if (!current(epoch, revision)) return;
      if (!disabling && granted !== "granted") {
        say(
          granted === "denied"
            ? "Notifications are blocked in browser settings."
            : "Notifications were not enabled.",
        );
        return;
      }
      let body: Record<string, unknown> = { accountRevision: revision };
      if (!disabling) {
        const publicKey = settings.publicKey;
        if (!/^[A-Za-z0-9_-]+={0,2}$/.test(publicKey)) throw new Error("UNAVAILABLE");
        const encoded = publicKey.replaceAll("-", "+").replaceAll("_", "/");
        const bytes = Uint8Array.from(
          browser.atob(encoded.padEnd(Math.ceil(encoded.length / 4) * 4, "=")),
          (char) => char.charCodeAt(0),
        );
        if (bytes.length !== 65 || bytes[0] !== 4) throw new Error("UNAVAILABLE");
        registration = await bounded(
          platform.serviceWorker.register("/pair/sw.js", { scope: "/pair/" }),
        );
        if (!current(epoch, revision)) return;
        await bounded(platform.serviceWorker.ready);
        if (!current(epoch, revision)) return;
        let subscription = await bounded(registration.pushManager.getSubscription());
        if (!current(epoch, revision)) return;
        subscription ??= await bounded(
          registration.pushManager.subscribe({
            userVisibleOnly: true,
            applicationServerKey: bytes,
          }),
        );
        if (!current(epoch, revision)) return;
        const json = subscription.toJSON();
        if (
          typeof subscription.endpoint !== "string" ||
          typeof json.keys?.p256dh !== "string" ||
          typeof json.keys.auth !== "string"
        )
          throw new Error("UNAVAILABLE");
        body = {
          accountRevision: revision,
          subscription: {
            endpoint: subscription.endpoint,
            keys: { p256dh: json.keys.p256dh, auth: json.keys.auth },
          },
        };
      }
      const value = await responseSettings(
        await browser.fetch(api, {
          method: disabling ? "DELETE" : "POST",
          credentials: "same-origin",
          cache: "no-store",
          redirect: "error",
          signal: AbortSignal.timeout(8000),
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
        }),
        revision,
      );
      if (!current(epoch, revision)) return;
      settings = value;
      say(
        value.enabled
          ? "Notifications are enabled for this access page."
          : "Notifications are disabled for this access page.",
      );
    } catch {
      if (current(epoch, revision)) say("Notifications could not be updated. Try again.");
    } finally {
      if (current(epoch, revision)) {
        busy = false;
        render();
      }
    }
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
