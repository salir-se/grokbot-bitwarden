import { describe, expect, test } from "bun:test";

import { deriveMasterKey } from "@salir/gbb-common/bitwarden";
import { argon2id } from "hash-wasm";

import {
  deriveMasterKeyWithHashWasm,
  handleKdfRequest,
  type KdfReply,
  listenForKdfRequests,
} from "../pairing-app/unlock/kdf-worker.ts";

/**
 * The page's key-derivation worker, decided without a browser: the same module runs in
 * Bun and in the page's worker, derives the master key for both key-stretching types,
 * and answers with fixed codes only — never with any input value.
 */

const PASSWORD_TEXT = "correct horse battery staple 24";
const PASSWORD = new TextEncoder().encode(PASSWORD_TEXT);
const EMAIL = "Owner@Example.com";
const EMAIL_SALT = EMAIL.trim().toLowerCase();

/** Known answers for the derivation chain, pinned so algorithm drift fails here. */
const PBKDF2_KNOWN_ANSWER = "b0f1e81dafa927fbfdfe934e046517cb02178707784bde4bda6a2dac8c8fe7d6";
const ARGON2ID_KNOWN_ANSWER = "0bf53d5bdb904f86677c337eb51c5d786a80745187fdf358bbced3f5e0dbea4a";

function hex(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString("hex");
}

describe("the page key-derivation worker module", () => {
  test("a failed reply transfer wipes the still-owned key and password before returning a fixed refusal", async () => {
    // Given: the worker transport fails before moving ownership of its derived key.
    const password = PASSWORD.slice();
    let derived: Uint8Array | undefined;
    let listener: ((event: MessageEvent) => void) | undefined;
    let resolve!: (reply: KdfReply) => void;
    const result = new Promise<KdfReply>((done) => {
      resolve = done;
    });
    listenForKdfRequests({
      addEventListener(_type, handler) {
        listener = handler;
      },
      postMessage(reply) {
        if (reply.ok) {
          derived = reply.masterKey;
          throw new DOMException("synthetic transfer failure", "DataCloneError");
        }
        resolve(reply);
      },
    });

    // When: a valid derivation completes but its reply cannot be transferred.
    listener!({
      data: { id: 8, password, salt: EMAIL_SALT, config: { kdf: 0, iterations: 5000 } },
    } as MessageEvent);
    const reply = await result;

    // Then: retained buffers are zeroed and transport details never reach the page.
    expect(reply).toEqual({ id: 8, ok: false, code: "KDF_FAILED" });
    expect(derived?.every((byte) => byte === 0)).toBe(true);
    expect(password.every((byte) => byte === 0)).toBe(true);
  });

  test("derives the PBKDF2 master key exactly as the primitives do", async () => {
    // Given: a PBKDF2 account configuration from a valid prelogin reply
    const config = { kdf: 0, iterations: 5000, memoryMiB: null, parallelism: null };

    // When: the worker module derives the master key
    const derived = await deriveMasterKeyWithHashWasm(PASSWORD, EMAIL_SALT, config);

    // Then: it matches the pinned known answer for this password and salt
    expect(hex(derived)).toBe(PBKDF2_KNOWN_ANSWER);
  });

  test("derives the Argon2id master key through the approved hash-wasm function", async () => {
    // Given: an Argon2id account configuration inside the supported ranges
    const config = { kdf: 1, iterations: 3, memoryMiB: 16, parallelism: 2 };

    // When: the worker module derives the master key
    const derived = await deriveMasterKeyWithHashWasm(PASSWORD, EMAIL_SALT, config);

    // Then: it matches the pinned known answer for this password and salt
    expect(hex(derived)).toBe(ARGON2ID_KNOWN_ANSWER);
  });

  test("answers a well-formed request with the same key the primitives produce", async () => {
    // Given: a request shaped like the page's message
    const request = {
      id: 7,
      password: PASSWORD,
      salt: EMAIL_SALT,
      config: { kdf: 0, iterations: 5000, memoryMiB: null, parallelism: null },
    };
    const expected = await deriveMasterKey(PASSWORD, EMAIL_SALT, {
      kdf: 0,
      iterations: 5000,
      memoryMiB: null,
      parallelism: null,
    });

    // When: the worker's message handler answers it
    const reply = await handleKdfRequest(request);

    // Then: the reply carries the request id, succeeds, and holds exactly that key
    expect(reply).toEqual({ id: 7, ok: true, masterKey: expected });
  });

  test("answers a bad request with a fixed code and no input values", async () => {
    // Given: requests with an unsupported type, a downgrade, and a malformed shape
    const requests: ReadonlyArray<{ request: unknown; code: string }> = [
      {
        request: {
          id: 1,
          password: PASSWORD,
          salt: EMAIL_SALT,
          config: { kdf: 2, iterations: 3, memoryMiB: 16, parallelism: 2 },
        },
        code: "KDF_TYPE_UNSUPPORTED",
      },
      {
        request: {
          id: 2,
          password: PASSWORD,
          salt: EMAIL_SALT,
          config: { kdf: 0, iterations: 100, memoryMiB: null, parallelism: null },
        },
        code: "KDF_PRELOGIN_DOWNGRADE",
      },
      { request: { id: 3 }, code: "KDF_PRELOGIN_INVALID" },
      { request: "not an object at all", code: "KDF_PRELOGIN_INVALID" },
    ];

    for (const { request, code } of requests) {
      // When: the handler answers each bad request
      const reply = await handleKdfRequest(request);

      // Then: the refusal carries only the request id and the fixed code
      expect(reply.ok).toBe(false);
      if (!reply.ok) {
        expect(reply.code).toBe(code);
        expect(JSON.stringify(reply)).not.toContain(PASSWORD_TEXT);
        expect(JSON.stringify(reply)).not.toContain(EMAIL);
      }
    }
  });
});
