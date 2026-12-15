/// <reference lib="dom" />

import { compareReceiverVersions } from "@salir/gbb-common/browser";

declare const GBB_HOSTED_SOURCE_SHA: string;

const checkAlarm = "gbb-receiver-release";
const receiptPath = "/downloads/gbb-trusted-receiver.receipt.json";

type Release =
  | {
      state: "manual" | "current" | "different" | "required" | "available" | "updating";
      version: string;
    }
  | { state: "automatic" | "unavailable" | "throttled" };

export interface HostedUpdatesChrome {
  runtime: {
    id: string;
    getURL(path: string): string;
    getManifest(): { version: string };
    onMessage: {
      addListener(
        listener: (
          message: unknown,
          sender: { id?: string; url?: string; tab?: unknown },
          reply: (status: Release) => void,
        ) => true | undefined,
      ): void;
    };
    onUpdateAvailable: {
      addListener(listener: (details: { version: string }) => void): void;
    };
    requestUpdateCheck(): Promise<{ status: string; version?: string }>;
    reload(): void;
  };
  management: { getSelf(): Promise<{ installType: string }> };
  alarms: {
    get(name: string): Promise<unknown>;
    create(name: string, when: { periodInMinutes: number }): Promise<void> | void;
    onAlarm: { addListener(listener: (alarm: { name: string }) => void): void };
  };
}

function invalid(): never {
  throw new Error("INVALID_RECEIVER_RELEASE");
}

/** An unpacked build may have a different commit at the same numeric version. Never order hashes. */
export function checkDistribution(
  data: unknown,
  origin: string,
  installed: string,
  source: string,
): Release {
  if (!data || typeof data !== "object") invalid();
  const entry = data as Record<string, unknown>;
  const { version, source_sha: sha, minimum_version: minimum } = entry;
  if (
    entry.profile !== "trusted-hosted-distribution-v1" ||
    entry.service_origin !== origin ||
    entry.channel !== "staging" ||
    typeof version !== "string" ||
    typeof minimum !== "string" ||
    typeof sha !== "string" ||
    !/^[a-f0-9]{40}$/.test(sha) ||
    typeof entry.zip_sha256 !== "string" ||
    !/^[a-f0-9]{64}$/.test(entry.zip_sha256) ||
    entry.zip_filename !== `gbb-trusted-receiver-v${version}-${sha.slice(0, 8)}.zip` ||
    compareReceiverVersions(version, minimum) < 0
  )
    invalid();

  const order = compareReceiverVersions(version, installed);
  if (order < 0) invalid();
  if (compareReceiverVersions(minimum, installed) > 0) return { state: "required", version };
  if (order > 0) return { state: "manual", version };
  return { state: sha === source ? "current" : "different", version };
}

async function unpackedRelease(origin: string, installed: string): Promise<Release> {
  const response = await fetch(origin + receiptPath, {
    method: "GET",
    cache: "no-store",
    redirect: "error",
    credentials: "omit",
    referrerPolicy: "no-referrer",
    signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) invalid();
  return checkDistribution(await response.json(), origin, installed, GBB_HOSTED_SOURCE_SHA);
}

/** Chrome alone downloads and installs code. A release receipt is informational for unpacked builds. */
export function installHostedUpdates(
  chrome: HostedUpdatesChrome,
  serviceOrigin: string,
  canReload: () => boolean,
  drain: () => void,
  retry: (next: () => void) => void = (next) => {
    setTimeout(next, 250);
  },
) {
  const { runtime } = chrome;
  const installed = runtime.getManifest().version;
  let status: Release = { state: "unavailable" };
  let checked = false;
  let pending = false;
  let checking: Promise<Release> | undefined;
  const installation = chrome.management.getSelf().then(
    (info) => info.installType,
    () => "unknown",
  );

  function activate() {
    if (!canReload()) {
      retry(activate);
      return;
    }
    drain();
    runtime.reload();
  }
  function downloaded({ version }: { version: string }) {
    if (pending) return;
    try {
      if (compareReceiverVersions(version, installed) <= 0) return;
    } catch {
      return;
    }
    pending = true;
    status = { state: "updating", version };
    activate();
  }
  runtime.onUpdateAvailable.addListener(downloaded);

  async function check(manual: boolean): Promise<Release> {
    const type = await installation;
    if (type === "development") return unpackedRelease(serviceOrigin, installed);
    if (type !== "normal" && type !== "admin") return { state: "unavailable" };
    // Chrome performs automatic checks. Only check explicitly on a popup button press.
    if (!manual) return { state: "automatic" };
    const result = await runtime.requestUpdateCheck();
    // A check reports availability. Only the download event can authorize a reload.
    if (
      result.status === "update_available" &&
      result.version &&
      compareReceiverVersions(result.version, installed) > 0
    )
      return { state: "available", version: result.version };
    if (result.status === "no_update") return { state: "current", version: installed };
    return {
      state: result.status === "throttled" ? "throttled" : "unavailable",
    };
  }

  function refresh(manual = false) {
    if (pending || status.state === "required") return Promise.resolve(status);
    if (!checking)
      checking = check(manual)
        .catch((): Release => ({ state: "unavailable" }))
        .then((release) => {
          if (!pending) {
            checked = true;
            status = release;
          }
          checking = undefined;
          return status;
        });
    return checking;
  }

  runtime.onMessage.addListener((message, sender, reply) => {
    if (
      (message !== "gbb-update-status" && message !== "gbb-update-check") ||
      sender.id !== runtime.id ||
      sender.tab !== undefined ||
      sender.url !== runtime.getURL("popup.html")
    )
      return;
    void (
      message === "gbb-update-check"
        ? refresh(true)
        : !checked
          ? refresh()
          : (checking ?? Promise.resolve(status))
    ).then(reply);
    return true;
  });
  chrome.alarms.onAlarm.addListener(({ name }) => {
    if (name === checkAlarm) void refresh();
  });
  void installation
    .then(async (type) => {
      // Cleanup wakes the worker frequently. Reuse an existing alarm rather than checking on each wake.
      if (type === "development" && !(await chrome.alarms.get(checkAlarm))) {
        await chrome.alarms.create(checkAlarm, { periodInMinutes: 360 });
        void refresh();
      }
    })
    .catch(() => {});
  return { allowed: () => !pending && status.state !== "required" };
}
