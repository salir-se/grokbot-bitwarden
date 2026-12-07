import { createReadStream, writeSync } from "node:fs";

import { requireExactFields } from "@salir/gbb-common";
import {
  assertManagementPipes,
  readBoundedJsonBody,
  requireLocalEnvironment,
  requirePrivateDirectory,
  servePrivateUnixSocket,
} from "@salir/gbb-common/host-ipc";

export function exact(value: unknown, fields: string[]): asserts value is Record<string, unknown> {
  requireExactFields(value, fields, () => {
    throw new Error("IPC_INVALID");
  });
}
export const localOnly = requireLocalEnvironment;
export async function privateDirectory(path: string) {
  await requirePrivateDirectory(path, { create: true });
}
export async function readJsonBody(request: Request, maximum = 8192): Promise<unknown> {
  return readBoundedJsonBody(request, { maxBytes: maximum, timeoutMs: 4000 });
}
/** Only inherited private pipes carry management/configuration and ephemeral access tokens. */
export async function managementFrames(
  handle: (frame: unknown) => Promise<{ reply: unknown; stop?: boolean }>,
  signal?: AbortSignal,
): Promise<void> {
  assertManagementPipes([3, 4]);
  const stream = createReadStream("", {
    fd: 3,
    autoClose: false,
    highWaterMark: 4096,
    ...(signal ? { signal } : {}),
  });
  let buffered = Buffer.alloc(0);
  try {
    for await (const chunk of stream) {
      buffered = Buffer.concat([buffered, Buffer.from(chunk)]);
      while (true) {
        const end = buffered.indexOf(10);
        if (end < 0) break;
        if (end > 16384) throw new Error("IPC_INVALID");
        const line = buffered.subarray(0, end);
        buffered = buffered.subarray(end + 1);
        let response: { reply: unknown; stop?: boolean } = {
          reply: { ok: false, error: { code: "INVALID_ARGUMENT" } },
        };
        try {
          const parsed = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(line));
          if (
            parsed &&
            typeof parsed === "object" &&
            !Array.isArray(parsed) &&
            Number.isSafeInteger(parsed.id) &&
            parsed.id >= 1 &&
            parsed.id <= 1000000000
          )
            response.reply = { id: parsed.id, ok: false, error: { code: "INVALID_ARGUMENT" } };
          response = await handle(parsed);
        } catch {
          /* Return only a validated correlation ID, never management input or parser errors. */
        }
        const encoded = JSON.stringify(response.reply) + "\n";
        if (Buffer.byteLength(encoded) > 32768) throw new Error("IPC_INVALID");
        writeSync(4, encoded);
        if (response.stop) return;
      }
      if (buffered.length > 16384) throw new Error("IPC_INVALID");
    }
    if (buffered.length) throw new Error("IPC_INVALID");
  } catch (error) {
    if (!signal?.aborted) throw error;
  } finally {
    stream.destroy();
  }
}
export async function singlePrivateFrame(): Promise<unknown> {
  assertManagementPipes([3]);
  const stream = createReadStream("", { fd: 3, autoClose: false, highWaterMark: 4096 });
  let bytes = Buffer.alloc(0);
  try {
    for await (const chunk of stream) {
      bytes = Buffer.concat([bytes, Buffer.from(chunk)]);
      const end = bytes.indexOf(10);
      if (end > 8192 || bytes.length > 12288) throw new Error("IPC_INVALID");
      if (end >= 0)
        return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(0, end)));
    }
    throw new Error("IPC_INVALID");
  } finally {
    stream.destroy();
  }
}
export async function socketServer(
  socket: string,
  fetchHandler: (request: Request) => Promise<Response>,
) {
  return servePrivateUnixSocket(socket, {
    maxRequestBodySize: 8192,
    createParent: true,
    fetch: fetchHandler,
    error: () => Response.json({ ok: false, error: { code: "INVALID_ARGUMENT" } }, { status: 400 }),
  });
}
