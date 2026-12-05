import { HostedPairing } from "./hosted-pairing.ts";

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

/** Only public enrollment metadata crosses runtime messaging; no public bind/fill ingress exists. */
export function installHostedWorker(runtime: HostedRuntime): void {
  const create = () => HostedPairing.create().catch(() => null);
  let pairing = create();
  runtime.onMessage.addListener((message, sender, reply) => {
    if (
      sender.id !== runtime.id ||
      sender.tab !== undefined ||
      sender.url !== runtime.getURL("popup.html") ||
      !message ||
      typeof message !== "object" ||
      Array.isArray(message) ||
      (message as Record<string, unknown>).channel !== "gbb-hosted-receiver-v1"
    )
      return;
    const value = message as Record<string, unknown>;
    if (
      Object.keys(value).length !== 2 ||
      !Object.hasOwn(value, "channel") ||
      !Object.hasOwn(value, "kind") ||
      (value.kind !== "offer" && value.kind !== "reset")
    ) {
      reply({ ok: false, error: "INVALID_REQUEST" });
      return;
    }
    if (value.kind === "reset") {
      void pairing.then((previous) => previous?.revoke());
      pairing = create();
    }
    const selected = pairing;
    void selected
      .then(
        (session) => {
          if (!session || selected !== pairing) {
            reply({ ok: false, error: "PAIRING_UNAVAILABLE" });
            return;
          }
          reply({
            ok: true,
            offer: session.offer,
            fingerprint: session.fingerprint,
            fill: { state: "unavailable", reason: "PROTECTED_BROWSER_UNAVAILABLE" },
          });
        },
        () => reply({ ok: false, error: "PAIRING_UNAVAILABLE" }),
      )
      .catch(() => {
        // The popup may close before Chrome accepts its reply.
      });
    return true;
  });
}

const runtime = (globalThis as unknown as { chrome?: { runtime?: HostedRuntime } }).chrome?.runtime;
if (runtime) installHostedWorker(runtime);
