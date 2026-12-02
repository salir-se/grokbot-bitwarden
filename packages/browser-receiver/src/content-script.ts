import { ReceiverDomEngine } from "./dom-engine.ts";

declare const chrome: {
  runtime: {
    id: string;
    sendMessage(message: unknown): Promise<any>;
    onMessage: {
      addListener(
        listener: (
          message: any,
          sender: { id?: string; tab?: unknown },
          reply: (value: unknown) => void,
        ) => boolean | undefined,
      ): void;
    };
  };
};
const engine = new ReceiverDomEngine();
Object.defineProperty(globalThis, "__gbbDocumentIdentity", {
  value: () => chrome.runtime.sendMessage({ channel: "gbb-dom-identity-v1" }),
});
Object.defineProperty(globalThis, "__gbbFocusFillTarget", {
  value: async () => {
    try {
      await engine.focusCandidate(location.origin);
      return { ok: true, focused: true };
    } catch {
      return { ok: false };
    }
  },
});
const tokens = new Map<string, string>();
chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (sender.id === chrome.runtime.id && !sender.tab && message?.channel === "gbb-dom-select-v1") {
    if (
      Object.keys(message).sort().join() !== "channel,kind,origin" ||
      message.kind !== "classify" ||
      typeof message.origin !== "string"
    )
      return;
    void (async () => {
      const identity = await chrome.runtime.sendMessage({
        channel: "gbb-dom-identity-v1",
      });
      if (identity?.ok !== true) throw new Error("FEATURE_UNAVAILABLE");
      const status = engine.classify(message.origin);
      return { ok: true, status, target: identity.target };
    })().then(reply, (error) =>
      reply({
        ok: false,
        error_code: [
          "PAGE_NOT_ACTIVE",
          "HOST_MISMATCH",
          "NO_LOGIN_FORM",
          "UNSUPPORTED_PAGE",
        ].includes(error?.message)
          ? error.message
          : "UNSUPPORTED_PAGE",
      }),
    );
    return true;
  }
  if (sender.id !== chrome.runtime.id || sender.tab || message?.channel !== "gbb-dom-v1") return;
  if (typeof message.operation_id !== "string" || typeof message.token !== "string") return;
  void (async () => {
    if (message.kind === "prepare") {
      if (
        tokens.has(message.operation_id) ||
        tokens.size >= 128 ||
        message.binding?.operation_id !== message.operation_id
      )
        throw new Error("FILL_FAILED");
      tokens.set(message.operation_id, message.token);
      return {
        ok: true,
        ...(await engine.prepare(message.binding)),
        destination: engine.destination(message.operation_id),
      };
    }
    if (tokens.get(message.operation_id) !== message.token) throw new Error("FILL_FAILED");
    if (message.kind === "abort") {
      engine.abort(message.operation_id);
      return { ok: true };
    }
    if (message.kind === "cleanup")
      return { ok: true, cleanup: engine.cleanup(message.operation_id) };
    if (
      message.kind !== "execute" ||
      message.prepared?.operation_id !== message.operation_id ||
      !Array.isArray(message.credential) ||
      message.credential.length > 65536 ||
      !message.credential.every(
        (value: unknown) => Number.isInteger(value) && Number(value) >= 0 && Number(value) <= 255,
      )
    )
      throw new Error("FILL_FAILED");
    const bytes = Uint8Array.from(message.credential);
    message.credential.fill(0);
    try {
      const receipt = await engine.execute(
        message.prepared,
        bytes,
        async (effect) => {
          let timer: ReturnType<typeof setTimeout> | undefined;
          try {
            const response = await Promise.race([
              chrome.runtime.sendMessage({
                channel: "gbb-dom-authorize-v1",
                operation_id: message.operation_id,
                token: message.token,
                effect,
              }),
              new Promise<null>((resolve) => {
                timer = setTimeout(
                  () => resolve(null),
                  Math.max(0, Math.min(5000, message.prepared.expires_at_ms - Date.now())),
                );
              }),
            ]);
            return (
              response?.allowed === true &&
              response.effect === effect &&
              Number.isSafeInteger(response.expires_at_ms) &&
              Date.now() < response.expires_at_ms &&
              response.expires_at_ms <= message.prepared.expires_at_ms
            );
          } finally {
            clearTimeout(timer);
          }
        },
        async () =>
          (
            await chrome.runtime.sendMessage({
              channel: "gbb-dom-submission-v1",
              operation_id: message.operation_id,
              token: message.token,
            })
          )?.acknowledged === true,
      );
      return { ok: true, receipt };
    } finally {
      bytes.fill(0);
    }
  })().then(reply, (caught) =>
    reply({
      ok: false,
      error_code: [
        "PAGE_NOT_ACTIVE",
        "HOST_MISMATCH",
        "UNSUPPORTED_PAGE",
        "NO_LOGIN_FORM",
        "INSECURE_ORIGIN",
        "GRANT_EXPIRED",
      ].includes(caught?.message)
        ? caught.message
        : "FILL_FAILED",
    }),
  );
  return true;
});
