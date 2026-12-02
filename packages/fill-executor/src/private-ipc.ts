import { createReadStream, fstatSync, writeSync } from "node:fs";
import { chmod, lstat, mkdir, realpath, rm } from "node:fs/promises";
import { dirname, resolve } from "node:path";

export function exact(value: unknown, fields: string[]): asserts value is Record<string, unknown> {
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    Object.keys(value).length !== fields.length ||
    fields.some((key) => !Object.hasOwn(value, key))
  )
    throw new Error("IPC_INVALID");
}
export function localOnly() {
  if (
    [process.env.APP_ENV, process.env.GROKBOT_ENV, process.env.CONFIG_PROFILE].some(
      (value) => value && !["local", "development", "test", "ci"].includes(value),
    )
  )
    throw new Error("LOCAL_ONLY");
}
export async function privateDirectory(path: string) {
  await mkdir(path, { recursive: true, mode: 0o700 });
  const value = await lstat(path);
  if (
    !value.isDirectory() ||
    value.isSymbolicLink() ||
    value.mode & 0o077 ||
    value.uid !== process.geteuid?.() ||
    (await realpath(path)) !== resolve(path)
  )
    throw new Error("PRIVATE_DIRECTORY_REQUIRED");
}
export async function readJsonBody(request: Request, maximum = 8192): Promise<unknown> {
  const reader = request.body?.getReader();
  if (!reader) throw new Error("IPC_INVALID");
  const chunks: Uint8Array[] = [];
  let size = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const reading = (async () => {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.length;
        if (size > maximum) throw new Error("IPC_INVALID");
        chunks.push(value);
      }
      const bytes = new Uint8Array(size);
      let offset = 0;
      for (const chunk of chunks) {
        bytes.set(chunk, offset);
        offset += chunk.length;
      }
      return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
    })();
    return await Promise.race([
      reading,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          void reader.cancel().catch(() => {});
          reject(new Error("IPC_INVALID"));
        }, 4000);
      }),
    ]);
  } finally {
    clearTimeout(timer);
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}
/** Only inherited private pipes carry management/configuration and ephemeral access tokens. */
export async function managementFrames(
  handle: (frame: unknown) => Promise<{ reply: unknown; stop?: boolean }>,
  signal?: AbortSignal,
): Promise<void> {
  for (const fd of [3, 4]) {
    const value = fstatSync(fd);
    if (!value.isFIFO() && !value.isSocket()) throw new Error("MANAGEMENT_PIPE_REQUIRED");
  }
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
  const stat = fstatSync(3);
  if (!stat.isFIFO() && !stat.isSocket()) throw new Error("MANAGEMENT_PIPE_REQUIRED");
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
  const path = resolve(socket);
  await privateDirectory(dirname(path));
  if (await lstat(path).catch(() => null)) throw new Error("SOCKET_EXISTS");
  const server = Bun.serve({
    unix: path,
    maxRequestBodySize: 8192,
    fetch: fetchHandler,
    error: () => Response.json({ ok: false, error: { code: "INVALID_ARGUMENT" } }, { status: 400 }),
  });
  await chmod(path, 0o600);
  return {
    stop: async () => {
      await server.stop(true);
      await rm(path, { force: true });
    },
  };
}
