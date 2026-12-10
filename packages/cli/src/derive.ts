import type { DeriveMasterKeyOffThread } from "@salir/gbb-common/owner-source";

declare const GBB_CLI_KDF_WORKER: string;

/** Terminating the owned KDF worker cancels an unlock without waiting for memory-hard work. */
export function createCliDeriver() {
  const embedded =
    typeof GBB_CLI_KDF_WORKER !== "undefined"
      ? URL.createObjectURL(new Blob([GBB_CLI_KDF_WORKER], { type: "application/javascript" }))
      : null;
  const worker = new Worker(embedded ?? new URL("./kdf-worker.ts", import.meta.url).href);
  let serial = 0;
  let closed = false;
  const waiting = new Map<
    number,
    { resolve(value: Uint8Array): void; reject(error: Error): void }
  >();
  const close = () => {
    closed = true;
    worker.terminate();
    if (embedded) URL.revokeObjectURL(embedded);
    for (const pending of waiting.values()) pending.reject(new Error("CLI_DERIVATION_CANCELLED"));
    waiting.clear();
  };
  worker.addEventListener("message", (event) => {
    const reply = event.data;
    const pending = waiting.get(reply?.id);
    if (!pending) {
      if (reply?.masterKey instanceof Uint8Array) reply.masterKey.fill(0);
      return;
    }
    waiting.delete(reply.id);
    if (reply.ok && reply.masterKey instanceof Uint8Array && reply.masterKey.length === 32)
      pending.resolve(reply.masterKey);
    else pending.reject(new Error("CLI_DERIVATION_REFUSED"));
  });
  worker.addEventListener("error", close);
  const derive: DeriveMasterKeyOffThread = (password, salt, config) =>
    new Promise((resolve, reject) => {
      if (closed) {
        reject(new Error("CLI_DERIVATION_CANCELLED"));
        return;
      }
      const id = ++serial;
      const copy = new Uint8Array(password);
      waiting.set(id, { resolve, reject });
      worker.postMessage({ id, password: copy, salt, config }, [copy.buffer]);
    });
  return { derive, close };
}
