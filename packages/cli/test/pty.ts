import { spawn } from "node:child_process";
import { resolve } from "node:path";
import type { Readable, Writable } from "node:stream";

/** Private fixture buffers never become a test assertion's expected/received diagnostic. */
export function ownerProcess(args: string[]) {
  const child = spawn(
    "python3",
    [resolve(import.meta.dir, "pty-driver.py"), process.execPath, ...args],
    { stdio: ["ignore", "ignore", "ignore", "pipe", "pipe"] },
  );
  let buffer = "";
  const logs = { tty: "", stdout: "", stderr: "" };
  let result: { exit: number; restored: boolean } | undefined;
  let failure = false;
  child.on("error", () => {
    failure = true;
  });
  (child.stdio[4] as Readable).on("data", (chunk) => {
    buffer += String(chunk);
    for (let end; (end = buffer.indexOf("\n")) >= 0;) {
      const event = JSON.parse(buffer.slice(0, end));
      buffer = buffer.slice(end + 1);
      if (event.stream in logs)
        logs[event.stream as keyof typeof logs] += Buffer.from(event.data, "base64").toString(
          "utf8",
        );
      else if (typeof event.exit === "number") result = event;
    }
  });
  const command = (value: object) => {
    (child.stdio[3] as Writable).write(JSON.stringify(value) + "\n");
  };
  return {
    logs,
    status: () => result ?? null,
    input: (value: string) => command({ input: value }),
    signal: (signal = 15) => command({ signal }),
    async until(check: () => boolean, budget = 15_000) {
      const deadline = Date.now() + budget;
      while (!check()) {
        if (failure || result || Date.now() >= deadline)
          throw new Error("CLI_PRIVATE_FIXTURE_DEADLINE");
        await Bun.sleep(10);
      }
    },
    async outcome() {
      const deadline = Date.now() + 5000;
      while (!result) {
        if (failure || Date.now() >= deadline) throw new Error("CLI_PRIVATE_FIXTURE_EXIT");
        await Bun.sleep(10);
      }
      return result;
    },
    async stop() {
      if (result || child.exitCode !== null) return;
      command({ signal: 15 });
      const timer = setTimeout(() => {
        command({ signal: 9 });
      }, 2500);
      try {
        await new Promise<void>((resolve) => child.once("exit", () => resolve()));
      } finally {
        clearTimeout(timer);
      }
    },
  };
}
