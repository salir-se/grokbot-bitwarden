import { spawn } from "node:child_process";
import type { Readable, Writable } from "node:stream";

/** Test supervisor only: owns child PID and management pipes; never forwards these pipes to the controller. */
export function managedProcess(
  binary: string,
  args: string[],
  cwd: string,
  options: { idFormat?: "uuid" } = {},
) {
  const child = spawn(binary, args, {
    cwd,
    env: { ...process.env, PATH: "", APP_ENV: "local", CONFIG_PROFILE: "local" },
    stdio: ["ignore", "pipe", "pipe", "pipe", "pipe"],
  });
  let sequence = 0,
    buffer = "",
    stdout = "",
    stderr = "";
  const waiting = new Map<
    number | string,
    {
      resolve: (value: any) => void;
      reject: (error: Error) => void;
      timer: ReturnType<typeof setTimeout>;
    }
  >();
  child.stdout!.on("data", (data) => {
    stdout = (stdout + data).slice(-32768);
  });
  child.stderr!.on("data", (data) => {
    stderr = (stderr + data).slice(-32768);
  });
  (child.stdio[4] as Readable).on("data", (data) => {
    buffer += data;
    for (let end; (end = buffer.indexOf("\n")) >= 0;) {
      const reply = JSON.parse(buffer.slice(0, end));
      buffer = buffer.slice(end + 1);
      const waiter = waiting.get(reply.id);
      if (waiter) {
        clearTimeout(waiter.timer);
        waiting.delete(reply.id);
        waiter.resolve(reply);
      }
    }
  });
  const failed = () => {
    for (const pending of waiting.values()) {
      clearTimeout(pending.timer);
      pending.reject(new Error("Owned process unavailable"));
    }
    waiting.clear();
  };
  child.once("error", failed);
  child.once("exit", failed);
  return {
    child,
    command: (operation: string, value: object = {}) =>
      new Promise<any>((resolve, reject) => {
        const id = options.idFormat === "uuid" ? crypto.randomUUID() : ++sequence;
        const timer = setTimeout(() => {
          waiting.delete(id);
          reject(new Error("Owned process command timeout"));
        }, 8000);
        waiting.set(id, { resolve, reject, timer });
        (child.stdio[3] as Writable).write(JSON.stringify({ id, operation, ...value }) + "\n");
      }),
    logs: () => ({ stdout, stderr }),
    stop: async () => {
      if (child.exitCode === null && child.signalCode === null) {
        child.kill("SIGKILL");
        await new Promise<void>((resolve) => child.once("exit", () => resolve()));
      }
      failed();
    },
  };
}
export async function binaryClient(
  binary: string,
  operation: "status" | "shutdown",
  socket: string,
  access: object,
  cwd: string,
) {
  const child = spawn(binary, [operation, "--local", "--socket", socket], {
    cwd,
    env: { ...process.env, PATH: "", APP_ENV: "local", CONFIG_PROFILE: "local" },
    stdio: ["ignore", "pipe", "pipe", "pipe"],
  });
  let stdout = "",
    stderr = "";
  child.stdout!.on("data", (data) => {
    stdout += data;
  });
  child.stderr!.on("data", (data) => {
    stderr += data;
  });
  (child.stdio[3] as Writable).end(JSON.stringify(access) + "\n");
  const timeout = setTimeout(() => child.kill("SIGKILL"), 8000);
  try {
    const exit = await new Promise<number | null>((resolve, reject) => {
      child.once("exit", resolve);
      child.once("error", () => reject(new Error("Binary unavailable")));
    });
    return { exit, stdout, stderr };
  } finally {
    clearTimeout(timeout);
  }
}
