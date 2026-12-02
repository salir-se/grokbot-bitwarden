import { normalizeHttpsOrigin } from "@salir/gbb-common/browser";

import { ChromeReceiverDomAdapter } from "./dom-adapter.ts";
import { Receiver, type ReceiverOptions } from "./receiver.ts";

declare const GBB_LOCAL_CONFIG: ReceiverOptions | undefined;
const configuration = typeof GBB_LOCAL_CONFIG === "undefined" ? {} : GBB_LOCAL_CONFIG;
type Sender = {
  id?: string;
  tab?: { id?: number };
  frameId?: number;
  documentId?: string;
  origin?: string;
};
const browser = (
  globalThis as unknown as {
    chrome?: {
      runtime: {
        id: string;
        onMessage: {
          addListener(
            listener: (message: unknown, sender: Sender, reply: (value: unknown) => void) => void,
          ): void;
        };
      };
    };
  }
).chrome;
if (configuration.fillOrigins?.length && browser)
  browser.runtime.onMessage.addListener((message, sender, reply) => {
    if (
      !message ||
      typeof message !== "object" ||
      Array.isArray(message) ||
      (message as Record<string, unknown>).channel !== "gbb-dom-identity-v1"
    )
      return;
    const origin = typeof sender.origin === "string" ? normalizeHttpsOrigin(sender.origin) : null;
    if (
      Object.keys(message).length !== 1 ||
      sender.id !== browser.runtime.id ||
      !Number.isSafeInteger(sender.tab?.id) ||
      Number(sender.tab?.id) < 1 ||
      !Number.isSafeInteger(sender.frameId) ||
      Number(sender.frameId) < 0 ||
      typeof sender.documentId !== "string" ||
      !/^[A-Za-z0-9_-]{1,128}$/.test(sender.documentId) ||
      !origin?.ok ||
      origin.origin !== sender.origin ||
      !configuration.fillOrigins!.includes(origin.origin)
    ) {
      reply({ ok: false });
      return;
    }
    reply({
      ok: true,
      target: {
        tab_id: sender.tab!.id,
        frame_id: sender.frameId,
        document_id: sender.documentId,
        origin: origin.origin,
      },
    });
  });
const receiver = new Receiver(undefined, undefined, {
  ...configuration,
  ...(configuration.fillOrigins?.length ? { dom: new ChromeReceiverDomAdapter() } : {}),
});
// Only the trusted host's private DevTools session can reach this worker facade; no message listener exists.
Object.defineProperty(globalThis, "__gbbReceiverProof", {
  value: Object.freeze({ dispatch: (command: unknown) => receiver.dispatch(command) }),
});
