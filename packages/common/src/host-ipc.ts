import { fstatSync } from "node:fs";
import { chmod, lstat, mkdir, realpath, rm } from "node:fs/promises";
import { dirname, resolve } from "node:path";

const LOCAL_PROFILES = new Set(["local", "development", "test", "ci"]);

/** Rejects non-local runtime profiles for host-only local IPC processes. */
export function requireLocalEnvironment(): void {
  for (const value of [process.env.APP_ENV, process.env.GROKBOT_ENV, process.env.CONFIG_PROFILE]) {
    if (value && !LOCAL_PROFILES.has(value)) throw new Error("LOCAL_ONLY");
  }
}

/** Ensures a directory exists (optionally creating it 0700) and is private to the current user. */
export async function requirePrivateDirectory(
  path: string,
  options?: {
    create?: boolean | undefined;
    errorCode?: string | undefined;
    checkOwnerAndRealpath?: boolean | undefined;
  },
): Promise<void> {
  const errorCode = options?.errorCode ?? "PRIVATE_DIRECTORY_REQUIRED";
  if (options?.create) {
    await mkdir(path, { recursive: true, mode: 0o700 });
  }
  const value = await lstat(path);
  if (
    !value.isDirectory() ||
    value.isSymbolicLink() ||
    value.mode & 0o077 ||
    (options?.checkOwnerAndRealpath !== false &&
      (value.uid !== process.geteuid?.() || (await realpath(path)) !== resolve(path)))
  ) {
    throw new Error(errorCode);
  }
}

/** Verifies inherited management file descriptors are private pipes or sockets. */
export function assertManagementPipes(fds: readonly number[] = [3, 4]): void {
  for (const fd of fds) {
    const stat = fstatSync(fd);
    if (!stat.isFIFO() && !stat.isSocket()) throw new Error("MANAGEMENT_PIPE_REQUIRED");
  }
}

/** Reads and parses a bounded UTF-8 JSON HTTP body with a hard timeout. */
export async function readBoundedJsonBody(
  request: Request,
  options?: {
    maxBytes?: number;
    timeoutMs?: number;
    oversizeError?: string;
    invalidError?: string;
  },
): Promise<unknown> {
  const maxBytes = options?.maxBytes ?? 8192;
  const timeoutMs = options?.timeoutMs ?? 4000;
  const oversizeError = options?.oversizeError ?? "IPC_INVALID";
  const invalidError = options?.invalidError ?? "IPC_INVALID";
  const reader = request.body?.getReader();
  if (!reader) throw new Error(invalidError);
  const chunks: Uint8Array[] = [];
  let size = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const reading = (async () => {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > maxBytes) throw new Error(oversizeError);
        chunks.push(value);
      }
      const bytes = new Uint8Array(size);
      let offset = 0;
      for (const chunk of chunks) {
        bytes.set(chunk, offset);
        offset += chunk.byteLength;
      }
      return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
    })();
    return await Promise.race([
      reading,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          void reader.cancel().catch(() => {});
          reject(new Error(invalidError));
        }, timeoutMs);
      }),
    ]);
  } finally {
    clearTimeout(timer);
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

/** Binds a mode-0600 Unix domain socket inside a verified private parent directory. */
export async function servePrivateUnixSocket(
  socket: string,
  options: {
    maxRequestBodySize: number;
    createParent?: boolean;
    parentErrorCode?: string;
    checkOwnerAndRealpath?: boolean;
    fetch: (request: Request) => Promise<Response> | Response;
    error: () => Response;
  },
): Promise<{ stop: () => Promise<void> }> {
  const path = resolve(socket);
  if (options.createParent) {
    await requirePrivateDirectory(dirname(path), {
      create: true,
      errorCode: options.parentErrorCode,
      checkOwnerAndRealpath: options.checkOwnerAndRealpath,
    });
    if (await lstat(path).catch(() => null)) throw new Error("SOCKET_EXISTS");
  } else {
    if (await lstat(path).catch(() => null)) throw new Error("SOCKET_EXISTS");
    await requirePrivateDirectory(dirname(path), {
      create: false,
      errorCode: options.parentErrorCode,
      checkOwnerAndRealpath: options.checkOwnerAndRealpath,
    });
  }
  const server = Bun.serve({
    unix: path,
    maxRequestBodySize: options.maxRequestBodySize,
    fetch: options.fetch,
    error: options.error,
  });
  await chmod(path, 0o600);
  return {
    stop: async () => {
      await server.stop(true);
      await rm(path, { force: true });
    },
  };
}
