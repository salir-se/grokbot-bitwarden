import { HostedBrowser, type HostedChromeApi } from "./hosted-browser.ts";
import { HostedChannel, type HostedChannelOptions } from "./hosted-channel.ts";
import { HostedTeaching } from "./hosted-teaching.ts";

interface HostedMessageSender {
  readonly id?: string;
  readonly url?: string;
  readonly tab?: unknown;
}
export interface HostedRuntime {
  readonly id: string;
  getURL(path: string): string;
  readonly onMessage: {
    addListener(
      listener: (
        message: unknown,
        sender: HostedMessageSender,
        reply: (value: unknown) => void,
      ) => true | undefined,
    ): void;
  };
}

/** The own popup manages pairing and teaching. Input requires the authenticated control channel. */
export function installHostedWorker(
  runtime: HostedRuntime,
  options: Partial<HostedChannelOptions> = {},
  teaching?: HostedTeaching,
): void {
  const channel = new HostedChannel({
    ...options,
    ...(teaching
      ? {
          teach: teaching.teach.bind(teaching),
          resolveTeaching: teaching.resolve.bind(teaching),
          clearTeaching: () => teaching.clear(),
        }
      : {}),
    browser: options.browser ?? null,
    serviceOrigin: options.serviceOrigin ?? "https://gbb.salir.one",
  });
  runtime.onMessage.addListener((message, sender, reply) => {
    if (
      sender.id !== runtime.id ||
      sender.tab !== undefined ||
      sender.url !== runtime.getURL("popup.html") ||
      !message ||
      typeof message !== "object" ||
      Array.isArray(message)
    )
      return;
    const value = message as Record<string, unknown>;
    if (value.channel !== "gbb-hosted-receiver-v1") return;
    const keys = Object.keys(value).sort().join();
    let action: Promise<unknown>;
    if (value.kind === "offer" && keys === "channel,kind") action = channel.status();
    else if (value.kind === "reset" && keys === "channel,kind") action = channel.reset();
    else if (
      teaching &&
      ((value.kind === "teach-enable" && keys === "channel,fingerprint,kind") ||
        (value.kind === "teach-status" && keys === "channel,kind") ||
        ((value.kind === "teach-save" || value.kind === "teach-discard") &&
          keys === "channel,id,kind" &&
          typeof value.id === "string"))
    ) {
      action = channel.status().then(async (status) => {
        if (status.state !== "ready") {
          teaching.clear();
          return { ok: false, error: "TEACHING_UNAVAILABLE" };
        }
        if (value.kind === "teach-status") return teaching.status();
        if (value.kind === "teach-discard") return teaching.discard(value.id as string);
        if (value.kind === "teach-save") return teaching.save(value.id as string);
        if (value.fingerprint !== status.fingerprint)
          return { ok: false, error: "INVALID_REQUEST" };
        return teaching.enable();
      });
    } else if (
      value.kind === "connect" &&
      keys === "channel,invitation,kind" &&
      typeof value.invitation === "string"
    )
      action = channel.connect(value.invitation);
    else if (
      value.kind === "confirm" &&
      keys === "channel,fingerprint,kind" &&
      typeof value.fingerprint === "string"
    )
      action = channel.confirm(value.fingerprint);
    else {
      reply({ ok: false, error: "INVALID_REQUEST" });
      return;
    }
    void action
      .then(reply, () => reply({ ok: false, error: "PAIRING_UNAVAILABLE" }))
      .catch(() => {
        /* The popup may close before Chrome accepts its reply. */
      });
    return true;
  });
}

declare const GBB_HOSTED_SERVICE_ORIGIN: string | undefined;
interface NavigationEvent {
  addListener(listener: (details: { tabId: number; frameId: number }) => void): void;
}
interface ChromeEvents {
  runtime: HostedRuntime & {
    getContexts(filter: {
      documentUrls: string[];
    }): Promise<{ contextType: string; tabId: number; windowId: number }[]>;
    sendMessage(message: string): Promise<unknown>;
  };
  webNavigation: {
    onBeforeNavigate: NavigationEvent;
    onCommitted: NavigationEvent;
    onHistoryStateUpdated: NavigationEvent;
    onReferenceFragmentUpdated: NavigationEvent;
  };
  tabs: {
    onActivated: { addListener(listener: () => void): void };
    onRemoved: { addListener(listener: (tabId: number) => void): void };
  };
}
const chrome = (globalThis as unknown as { chrome?: HostedChromeApi & ChromeEvents }).chrome;
if (chrome?.runtime) {
  const teaching = new HostedTeaching(chrome, Date.now, async (windowId) => {
    // Chrome can report an unfocused parent and windowId -1 while its action
    // popup has focus. Verify both the extension context and the owning window.
    const contexts = await chrome.runtime.getContexts({
      documentUrls: [chrome.runtime.getURL("popup.html")],
    });
    const popup = contexts[0];
    return (
      contexts.length === 1 &&
      popup?.contextType === "POPUP" &&
      popup.tabId === -1 &&
      (popup.windowId === -1 || popup.windowId === windowId) &&
      (await chrome.runtime.sendMessage("gbb-teaching-focused-window")) === windowId
    );
  });
  const navigation = chrome.webNavigation;
  for (const event of [
    navigation.onBeforeNavigate,
    navigation.onCommitted,
    navigation.onHistoryStateUpdated,
    navigation.onReferenceFragmentUpdated,
  ])
    event.addListener(({ tabId, frameId }) => teaching.navigated(tabId, frameId));
  chrome.tabs.onActivated.addListener(() => teaching.clear());
  chrome.tabs.onRemoved.addListener((tabId) => teaching.navigated(tabId, 0));
  installHostedWorker(
    chrome.runtime,
    {
      browser: new HostedBrowser(chrome),
      serviceOrigin:
        typeof GBB_HOSTED_SERVICE_ORIGIN === "undefined"
          ? "https://gbb.salir.one"
          : GBB_HOSTED_SERVICE_ORIGIN,
    },
    teaching,
  );
}
