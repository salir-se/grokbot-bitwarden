/** Push/click metadata only. Deliberately has no fetch handler, cache or vault access. */
interface NotificationWorkerHost {
  location: { origin: string };
  registration: {
    showNotification(title: string, options: Record<string, unknown>): Promise<unknown>;
  };
  clients: {
    claim(): Promise<unknown>;
    matchAll(options: { type: "window"; includeUncontrolled: boolean }): Promise<
      Array<{
        url: string;
        focus(): Promise<unknown>;
        postMessage(value: unknown): void;
      }>
    >;
    openWindow(url: string): Promise<unknown>;
  };
  skipWaiting(): Promise<unknown>;
  fetch(url: string, options?: RequestInit): Promise<Response>;
  addEventListener(type: string, callback: (event: unknown) => void): void;
}

const TOKEN = /^[A-Za-z0-9_-]{22}$/;
const record = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);

export function wireNotificationWorker(host: NotificationWorkerHost): void {
  host.addEventListener("install", (raw) => {
    (raw as { waitUntil(work: Promise<unknown>): void }).waitUntil(host.skipWaiting());
  });
  host.addEventListener("activate", (raw) => {
    (raw as { waitUntil(work: Promise<unknown>): void }).waitUntil(host.clients.claim());
  });
  host.addEventListener("push", (raw) => {
    const event = raw as {
      data?: { json(): unknown } | null;
      waitUntil(work: Promise<unknown>): void;
    };
    event.waitUntil(
      (async () => {
        let payload: unknown;
        try {
          payload = event.data?.json();
        } catch {
          return;
        }
        if (
          !record(payload) ||
          Object.keys(payload).length !== (payload.informational === true ? 3 : 2) ||
          Object.keys(payload).some((key) => !["v", "intent", "informational"].includes(key)) ||
          (Object.hasOwn(payload, "informational") && payload.informational !== true) ||
          payload.v !== 1 ||
          typeof payload.intent !== "string" ||
          !TOKEN.test(payload.intent)
        )
          return;
        await host.registration.showNotification("Grokbot Bitwarden", {
          body:
            payload.informational === true
              ? "A browser request was allowed by your access setting. Open your access page to view its activity."
              : "A request needs your decision. Open your access page to review it.",
          icon: "/pair/icon-192.png",
          tag: "gbb-intent-" + payload.intent,
          data: { intent: payload.intent },
        });
      })(),
    );
  });
  host.addEventListener("notificationclick", (raw) => {
    const event = raw as {
      notification: { data?: unknown; close(): void };
      waitUntil(work: Promise<unknown>): void;
    };
    event.notification.close();
    event.waitUntil(
      (async () => {
        const data = event.notification.data;
        let destination: { path: string; requestId: string };
        try {
          if (
            !record(data) ||
            Object.keys(data).length !== 1 ||
            typeof data.intent !== "string" ||
            !TOKEN.test(data.intent)
          )
            throw new Error("REFUSED");
          const response = await host.fetch("/pair/notifications/resolve/" + data.intent, {
            credentials: "same-origin",
            cache: "no-store",
            redirect: "error",
            signal: AbortSignal.timeout(8000),
          });
          if (!response.ok) throw new Error("REFUSED");
          const resolved: unknown = await response.json();
          if (
            !record(resolved) ||
            Object.keys(resolved).length !== 2 ||
            typeof resolved.path !== "string" ||
            !/^\/pair\/s\.[A-Za-z0-9_-]{22}$/.test(resolved.path) ||
            typeof resolved.requestId !== "string" ||
            !/^r\.[A-Za-z0-9_-]{22}$/.test(resolved.requestId)
          ) {
            throw new Error("REFUSED");
          }
          destination = { path: resolved.path, requestId: resolved.requestId };
        } catch {
          await host.clients.openWindow("/pair/resume");
          return;
        }
        try {
          const windows = await host.clients.matchAll({
            type: "window",
            includeUncontrolled: true,
          });
          const target = windows.find((client) => {
            try {
              const url = new URL(client.url);
              return (
                url.origin === host.location.origin &&
                url.pathname === destination.path &&
                !url.search
              );
            } catch {
              return false;
            }
          });
          if (target) {
            await target.focus();
            target.postMessage({ channel: "gbb.notifications", requestId: destination.requestId });
            return;
          }
        } catch {
          // A closing/discarded window does not invalidate the already resolved owner destination.
        }
        await host.clients.openWindow(destination.path + "#request-" + destination.requestId);
      })(),
    );
  });
}
