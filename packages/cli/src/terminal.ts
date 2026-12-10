import { closeSync, constants, openSync, readSync, writeSync } from "node:fs";
import { isatty, ReadStream } from "node:tty";

/** Preserve the complete destination/consent text while removing terminal and direction controls. */
export const terminalText = (value: string): string =>
  value.replace(/[\p{Cc}\p{Cf}\u2028\u2029]/gu, " ");

export interface OwnerTerminal {
  say(text: string): void;
  read(prompt: string): Promise<string>;
  close(): void;
}

/** Nonblocking reads avoid an uncancellable background read keeping secrets/processes alive after Lock or exit. */
export function openOwnerTerminal(): OwnerTerminal {
  if (!isatty(0) || !isatty(1)) throw new Error("CLI_OWNER_TERMINAL_REQUIRED");
  const fd = openSync("/dev/tty", constants.O_RDWR | constants.O_NONBLOCK);
  if (!isatty(fd)) {
    closeSync(fd);
    throw new Error("CLI_OWNER_TERMINAL_REQUIRED");
  }
  const control = new ReadStream(fd);
  return createOwnerTerminal({
    read: (chunk) => readSync(fd, chunk),
    write: (text) => {
      writeSync(fd, text);
    },
    raw: (enabled) => {
      control.setRawMode(enabled);
    },
    close: () => {
      control.destroy();
    },
  });
}

export function createOwnerTerminal(io: {
  read(chunk: Buffer): number;
  write(text: string): void;
  raw(enabled: boolean): void;
  close(): void;
}): OwnerTerminal {
  let closed = false,
    reading = false;
  const close = () => {
    if (closed) return;
    closed = true;
    io.raw(false);
    io.close();
    for (const name of ["SIGTERM", "SIGINT", "SIGHUP"] as const) process.off(name, close);
  };
  for (const name of ["SIGTERM", "SIGINT", "SIGHUP"] as const) process.once(name, close);
  return {
    say(text) {
      if (!closed) io.write(terminalText(text) + "\n");
    },
    async read(prompt) {
      if (closed || reading) throw new Error("CLI_OWNER_TERMINAL_REQUIRED");
      reading = true;
      const bytes: number[] = [];
      const chunk = Buffer.alloc(128);
      try {
        io.raw(true);
        io.write(terminalText(prompt) + " ");
        while (!closed) {
          let count = 0;
          try {
            count = io.read(chunk);
          } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== "EAGAIN")
              throw new Error("CLI_INPUT_CANCELLED");
          }
          for (let index = 0; index < count; index++) {
            const byte = chunk[index]!;
            if (byte === 3 || byte === 4) throw new Error("CLI_INPUT_CANCELLED");
            if (byte === 10 || byte === 13) return Buffer.from(bytes).toString("utf8");
            if (byte === 127 || byte === 8) {
              let last = bytes.pop();
              while (last !== undefined && last >= 128 && last <= 191) last = bytes.pop();
              continue;
            }
            if (byte >= 32) {
              if (bytes.length >= 4096) throw new Error("CLI_INPUT_CANCELLED");
              bytes.push(byte);
            }
          }
          chunk.fill(0);
          if (!count) await Bun.sleep(10);
        }
        throw new Error("CLI_INPUT_CANCELLED");
      } finally {
        bytes.fill(0);
        chunk.fill(0);
        reading = false;
        if (!closed) {
          io.raw(false);
          io.write("\n");
        }
      }
    },
    close,
  };
}
