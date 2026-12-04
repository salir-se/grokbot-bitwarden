/**
 * Page-side client for the key-derivation worker: turns one Worker into the injected
 * derivation function the unlock controller calls. Each derivation posts the password
 * as a transferred copy to `/pair/kdf-worker.js` and resolves with the returned master
 * key. The reply carries fixed codes only, so a failure never carries input values.
 *
 * This module runs only in the browser page; tests inject a fake worker pair.
 */

import type { BitwardenKdfConfig } from "@salir/gbb-common/bitwarden";

import { type DeriveMasterKeyOffThread, UnlockError } from "./controller.ts";

/** The part of a DedicatedWorkerGlobalScope the client relies on. */
export interface WorkerLike {
  postMessage(message: unknown, transfer?: Transferable[]): void;
  terminate(): void;
  onmessage: ((event: { data: unknown }) => void) | null;
  onerror: ((event: unknown) => void) | null;
}

export interface KdfWorkerClientOptions {
  /** Creates the worker; the page passes `(url) => new Worker(url)`. */
  readonly createWorker: () => WorkerLike;
}

const WORKER_PATH = "/pair/kdf-worker.js";

/** The page's injected derivation: master-key derivation off the UI thread. */
export function createKdfWorkerDeriver(
  options: KdfWorkerClientOptions,
): DeriveMasterKeyOffThread & { readonly workerPath: string } {
  let worker: WorkerLike | null = null;
  let nextId = 1;
  const pending = new Map<
    number,
    { resolve: (key: Uint8Array) => void; reject: (error: UnlockError) => void }
  >();

  function rejectAll(code: string): void {
    for (const entry of pending.values()) entry.reject(new UnlockError(code));
    pending.clear();
  }

  function ensure(): WorkerLike {
    if (worker !== null) return worker;
    const created = options.createWorker();
    created.onmessage = (event: { data: unknown }) => {
      const reply = event.data as {
        id?: unknown;
        ok?: unknown;
        masterKey?: unknown;
        code?: unknown;
      };
      if (typeof reply?.id !== "number") return;
      const entry = pending.get(reply.id);
      if (!entry) return;
      pending.delete(reply.id);
      if (reply.ok === true && reply.masterKey instanceof Uint8Array) {
        entry.resolve(reply.masterKey);
      } else {
        entry.reject(new UnlockError(typeof reply.code === "string" ? reply.code : "KDF_FAILED"));
      }
    };
    created.onerror = () => {
      worker = null;
      rejectAll("KDF_FAILED");
    };
    worker = created;
    return created;
  }

  const derive = async (
    password: Uint8Array,
    salt: string,
    config: BitwardenKdfConfig,
  ): Promise<Uint8Array> => {
    const scope = ensure();
    const id = nextId;
    nextId += 1;
    // The worker receives its own transferred copy; the page's original stays here.
    const copy = new Uint8Array(password);
    return new Promise<Uint8Array>((resolve, reject) => {
      pending.set(id, { resolve, reject });
      scope.postMessage({ id, password: copy, salt, config }, [copy.buffer]);
    });
  };
  return Object.assign(derive, { workerPath: WORKER_PATH });
}
