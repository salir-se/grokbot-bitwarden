import { HostedBrowser, type HostedChromeApi } from "./hosted-browser.ts";
import { HostedChannel, type HostedChannelOptions } from "./hosted-channel.ts";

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

/** The own popup manages pairing only. Browser input is reachable solely through the authenticated channel. */
export function installHostedWorker(
  runtime: HostedRuntime,
  options: Partial<HostedChannelOptions> = {},
): void {
  const channel = new HostedChannel({
    ...options,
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
const chrome = (globalThis as unknown as { chrome?: HostedChromeApi & { runtime: HostedRuntime } })
  .chrome;
if (chrome?.runtime)
  installHostedWorker(chrome.runtime, {
    browser: new HostedBrowser(chrome),
    serviceOrigin:
      typeof GBB_HOSTED_SERVICE_ORIGIN === "undefined"
        ? "https://gbb.salir.one"
        : GBB_HOSTED_SERVICE_ORIGIN,
  });
