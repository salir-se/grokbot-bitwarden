/**
 * Key-derivation worker of the access page (ADR-036).
 *
 * The page derives the Bitwarden master key off the UI thread, in this worker, so a
 * 600,000-iteration PBKDF2 or a memory-hard Argon2id derivation never freezes the form.
 * The worker derives for both key-stretching types: PBKDF2-SHA256 on WebCrypto and
 * Argon2id through `hash-wasm` (MIT; the owner approved this library on 2026-12-04).
 *
 * Protocol, in one message pair:
 * - request  `{ id, password: Uint8Array, salt: string, config }`
 * - reply    `{ id, ok: true, masterKey: Uint8Array }` or `{ id, ok: false, code }`
 *
 * The reply never carries input values, error text, or anything but the fixed code.
 * The same module runs in Bun for tests: the worker-scope listener is registered only
 * when a message target exists, and every function is exported for direct use.
 *
 * This module runs in the browser and CLI KDF workers and in tests; the page UI never imports it.
 */

import {
  type Argon2idFunction,
  assertUsableKdfConfig,
  BitwardenCryptoError,
  type BitwardenKdfConfig,
  deriveMasterKey,
  isBitwardenCryptoError,
  wipeBytes,
} from "@salir/gbb-common/bitwarden";
import { argon2id } from "hash-wasm";

/** The injected Argon2id primitive, exactly as the common primitives expect it. */
const argon2idFunction: Argon2idFunction = (password, salt, iterations, memoryMiB, parallelism) =>
  argon2id({
    password,
    salt,
    parallelism,
    iterations,
    memorySize: memoryMiB * 1024,
    hashLength: 32,
    outputType: "binary",
  });

/**
 * Revalidates the configuration the page parsed from the prelogin reply. The checks
 * run again here so a hostile caller cannot skip the downgrade refusal by messaging
 * the worker directly.
 */
export function parseKdfConfig(value: unknown): BitwardenKdfConfig {
  const record =
    typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};
  const kdf = record.kdf;
  const iterations = record.iterations;
  if (
    typeof kdf !== "number" ||
    typeof iterations !== "number" ||
    !Number.isSafeInteger(iterations)
  ) {
    throw new BitwardenCryptoError("KDF_PRELOGIN_INVALID");
  }
  const asCount = (input: unknown): number | null =>
    typeof input === "number" && Number.isSafeInteger(input) && input >= 0 ? input : null;
  const config: BitwardenKdfConfig = {
    kdf: kdf as BitwardenKdfConfig["kdf"],
    iterations,
    memoryMiB: asCount(record.memoryMiB),
    parallelism: asCount(record.parallelism),
  };
  // The type check and the downgrade refusal happen here, in one place.
  assertUsableKdfConfig(config);
  return config;
}

/**
 * Derives the 32-byte master key for both key-stretching types. The same code runs in
 * the page's worker and in Bun tests; the configuration is revalidated here so a
 * hostile caller cannot skip the downgrade checks.
 */
export async function deriveMasterKeyWithHashWasm(
  password: Uint8Array,
  salt: string,
  config: unknown,
): Promise<Uint8Array> {
  const validated: BitwardenKdfConfig = parseKdfConfig(config);
  return deriveMasterKey(password, salt, validated, argon2idFunction);
}

/** One worker reply: the derived key, or one fixed code with nothing else. */
export type KdfReply =
  | { readonly id: number; readonly ok: true; readonly masterKey: Uint8Array }
  | { readonly id: number; readonly ok: false; readonly code: string };

function isMessage(value: unknown): value is {
  id: unknown;
  password: unknown;
  salt: unknown;
  config: unknown;
} {
  return typeof value === "object" && value !== null;
}

/**
 * Handles one request object and produces the reply. Every refusal carries the fixed
 * code of the primitives; an unexpected failure collapses to `KDF_FAILED` so foreign
 * error text can never leave the worker.
 */
export async function handleKdfRequest(message: unknown): Promise<KdfReply> {
  const id = isMessage(message) && typeof message.id === "number" ? message.id : 0;
  try {
    if (
      !isMessage(message) ||
      !(message.password instanceof Uint8Array) ||
      typeof message.salt !== "string" ||
      message.salt.length === 0
    ) {
      throw new BitwardenCryptoError("KDF_PRELOGIN_INVALID");
    }
    const masterKey = await deriveMasterKeyWithHashWasm(
      message.password,
      message.salt,
      message.config,
    );
    return { id, ok: true, masterKey };
  } catch (error) {
    const code = isBitwardenCryptoError(error) ? error.code : "KDF_FAILED";
    return { id, ok: false, code };
  }
}

interface WorkerScope {
  addEventListener(type: "message", listener: (event: MessageEvent) => void): void;
  postMessage(message: KdfReply, transfer?: Transferable[]): void;
}

/**
 * Worker-scope bootstrap: listens for requests and answers them. Guarded so importing
 * the module in Bun tests (where no worker messages ever arrive) stays harmless.
 */
export function listenForKdfRequests(scope: WorkerScope): void {
  scope.addEventListener("message", (event) => {
    void (async () => {
      const password =
        isMessage(event.data) && event.data.password instanceof Uint8Array
          ? event.data.password
          : null;
      let reply: KdfReply;
      try {
        reply = await handleKdfRequest(event.data);
      } catch {
        // handleKdfRequest catches everything itself; this guard keeps foreign
        // exceptions from crashing the worker without carrying any detail.
        reply = { id: 0, ok: false, code: "KDF_FAILED" };
      } finally {
        wipeBytes(password);
      }
      if (reply.ok) {
        try {
          // A successful transfer detaches this view; only the page can wipe the key now.
          scope.postMessage(reply, [reply.masterKey.buffer]);
        } catch {
          if (reply.masterKey.buffer.byteLength > 0) wipeBytes(reply.masterKey);
          scope.postMessage({ id: reply.id, ok: false, code: "KDF_FAILED" });
        }
      } else {
        scope.postMessage(reply);
      }
    })();
  });
}

const candidate = globalThis as unknown as {
  addEventListener?: WorkerScope["addEventListener"];
  postMessage?: WorkerScope["postMessage"];
  document?: unknown;
};

// A dedicated worker scope has message listeners, postMessage, and no document.
if (
  typeof candidate.addEventListener === "function" &&
  typeof candidate.postMessage === "function" &&
  typeof candidate.document === "undefined"
) {
  listenForKdfRequests(candidate as WorkerScope);
}
