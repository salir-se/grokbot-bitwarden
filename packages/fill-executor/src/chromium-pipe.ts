import { spawn } from "node:child_process";
import { access, readdir } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import type { Readable, Writable } from "node:stream";

export interface ChromiumEvent {
  method: string;
  sessionId?: string;
  params?: Record<string, any>;
}
export interface ChromiumTransport {
  call(method: string, params?: object, sessionId?: string, timeoutMs?: number): Promise<any>;
  worker(except?: string): Promise<{ targetId: string; url: string; sessionId: string }>;
  dispatch(sessionId: string, command: unknown): Promise<any>;
  stop(): Promise<void>;
  /** Private supervisor metadata/events only; never expose this subscription to the controller. */
  onEvent?(listener: (event: ChromiumEvent) => void): () => void;
}
export interface LocalChromiumNetwork {
  hosts: readonly string[];
  spki: string;
}

async function executable(explicit?: string) {
  const selected = explicit ?? process.env.CHROMIUM_BIN;
  if (selected) {
    await access(selected);
    return selected;
  }
  const cache = join(homedir(), ".cache/ms-playwright");
  const candidates = (await readdir(cache))
    .filter((name) => /^chromium-\d+$/.test(name))
    .sort((a, b) => Number(b.split("-")[1]) - Number(a.split("-")[1]));
  for (const candidate of candidates)
    for (const directory of ["chrome-linux64", "chrome-linux"]) {
      const path = join(cache, candidate, directory, "chrome");
      try {
        await access(path);
        return path;
      } catch {
        /* Try the next installed Chromium layout. */
      }
    }
  throw new Error("Chromium is required for receiver integration; set CHROMIUM_BIN");
}

/**
 * Chrome switches for one launch. Headed mode only omits the headless switch; it adds nothing else.
 * Disposable containers run without Chrome's sandbox. A launch on a person's computer keeps it.
 */
export function chromiumLaunchArguments(
  extension: string,
  profile: string,
  network?: LocalChromiumNetwork,
  headed = false,
  sandbox = false,
): string[] {
  return [
    ...(headed ? [] : ["--headless=new"]),
    ...(sandbox ? [] : ["--no-sandbox"]),
    "--disable-gpu",
    "--disable-dev-shm-usage",
    "--disable-background-networking",
    "--no-first-run",
    "--no-default-browser-check",
    `--user-data-dir=${profile}`,
    `--disable-extensions-except=${extension}`,
    `--load-extension=${extension}`,
    "--remote-debugging-pipe",
    ...(network
      ? [
          `--host-resolver-rules=${network.hosts.map((host) => `MAP ${host} 127.0.0.1`).join(", ")}`,
          `--ignore-certificate-errors-spki-list=${network.spki}`,
          "--no-proxy-server",
        ]
      : []),
    "about:blank",
  ];
}

/** Privileged host transport: inherited CDP pipes only; never expose this object to the controller. */
export async function launchChromium(
  extension: string,
  profile: string,
  chromiumBin?: string,
  network?: LocalChromiumNetwork,
  headed = false,
  sandbox = false,
): Promise<ChromiumTransport> {
  if (
    network &&
    (!network.hosts.length ||
      network.hosts.length > 5 ||
      network.hosts.some((host) => !/^[a-z0-9][a-z0-9.-]*\.test$/.test(host)) ||
      !/^[A-Za-z0-9+/]{43}=$/.test(network.spki) ||
      Buffer.from(network.spki, "base64").length !== 32)
  )
    throw new Error("Chromium unavailable");
  const child = spawn(
    await executable(chromiumBin),
    chromiumLaunchArguments(extension, profile, network, headed, sandbox),
    { detached: true, stdio: ["ignore", "ignore", "pipe", "pipe", "pipe"] },
  );
  const input = child.stdio[3] as Writable;
  const output = child.stdio[4] as Readable;
  const pending = new Map<
    number,
    {
      resolve: (value: any) => void;
      reject: (error: Error) => void;
      timer: ReturnType<typeof setTimeout>;
    }
  >();
  let sequence = 0;
  let buffered = "";
  let stopped = false;
  let unhealthy = false;
  const sessions = new Map<string, { targetId: string; url: string; sessionId: string }>();
  const listeners = new Set<(event: ChromiumEvent) => void>();
  child.stderr!.setEncoding("utf8");
  child.stderr!.on("data", () => {
    /* Discard private browser diagnostics. */
  });
  child.on("error", () => {
    unhealthy = true;
    for (const waiter of pending.values()) {
      clearTimeout(waiter.timer);
      waiter.reject(new Error("Chromium unavailable"));
    }
    pending.clear();
  });
  output.setEncoding("utf8");
  output.on("data", (text) => {
    buffered += text;
    if (Buffer.byteLength(buffered) > 1048576) {
      unhealthy = true;
      child.kill("SIGKILL");
      return;
    }
    for (let end; (end = buffered.indexOf("\0")) >= 0;) {
      let message: any;
      try {
        message = JSON.parse(buffered.slice(0, end));
      } catch {
        unhealthy = true;
        child.kill("SIGKILL");
        return;
      }
      buffered = buffered.slice(end + 1);
      if (!message.id) {
        if (message.method === "Target.detachedFromTarget") {
          for (const [id, session] of sessions)
            if (session.sessionId === message.params?.sessionId) sessions.delete(id);
        }
        if (
          message.method === "Runtime.exceptionThrown" &&
          [...sessions.values()].some((session) => session.sessionId === message.sessionId)
        )
          unhealthy = true;
        if (typeof message.method === "string")
          for (const listener of listeners) {
            try {
              listener(message);
            } catch {
              /* The owning metadata operation will fail closed. */
            }
          }
        continue;
      }
      const waiter = pending.get(message.id);
      if (!waiter) continue;
      clearTimeout(waiter.timer);
      pending.delete(message.id);
      if (message.error) waiter.reject(new Error("Chromium command rejected"));
      else waiter.resolve(message.result);
    }
  });
  const call = (
    method: string,
    params: object = {},
    sessionId?: string,
    timeoutMs = 5000,
  ): Promise<any> =>
    new Promise((resolve, reject) => {
      if (stopped || unhealthy || pending.size >= 32) {
        reject(new Error("Chromium unavailable"));
        return;
      }
      const id = ++sequence;
      const deadlineError = new Error(`Chromium command deadline (${method})`);
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(deadlineError);
      }, timeoutMs);
      pending.set(id, { resolve, reject, timer });
      input.write(
        JSON.stringify({
          id,
          method,
          params,
          ...(sessionId ? { sessionId } : {}),
        }) + "\0",
      );
    });
  const worker = async (except?: string) => {
    const deadline = Date.now() + 10000;
    while (Date.now() < deadline) {
      if (stopped || unhealthy) throw new Error("Chromium unavailable");
      // Never retrieve other pages' URLs/titles: a target can contain reflected credentials.
      const { targetInfos } = await call("Target.getTargets", {
        filter: [{ type: "service_worker" }, { exclude: true }],
      });
      const found = targetInfos.find(
        (target: any) =>
          target.type === "service_worker" &&
          target.url.startsWith("chrome-extension://") &&
          target.url.endsWith("/worker.js") &&
          target.targetId !== except,
      );
      if (found) {
        const cached = sessions.get(found.targetId);
        if (cached) {
          try {
            const ready = await call(
              "Runtime.evaluate",
              {
                expression: "typeof globalThis.__gbbReceiverProof?.dispatch === 'function'",
                returnByValue: true,
              },
              cached.sessionId,
            );
            if (ready.result.value === true) return cached;
          } catch {
            /* Rediscover the worker after a detached private session. */
          }
          sessions.delete(found.targetId);
        }
        let sessionId: string | undefined;
        try {
          const attached = await call("Target.attachToTarget", {
            targetId: found.targetId,
            flatten: true,
          });
          sessionId = attached.sessionId;

          await call("Runtime.enable", {}, sessionId);
          await call("Runtime.runIfWaitingForDebugger", {}, sessionId);
          const candidateDeadline = Math.min(deadline, Date.now() + 500);
          while (Date.now() < candidateDeadline) {
            const initialized = await call(
              "Runtime.evaluate",
              {
                expression: "typeof globalThis.__gbbReceiverProof?.dispatch === 'function'",
                returnByValue: true,
              },
              sessionId,
            );
            if (initialized.result.value === true) {
              const session = {
                targetId: found.targetId as string,
                url: found.url as string,
                sessionId: attached.sessionId as string,
              };
              sessions.set(found.targetId, session);
              return session;
            }

            await Bun.sleep(10);
          }
        } catch {
          // A worker can retire between discovery and attach; rediscover the current target.
        }
        if (sessionId) {
          try {
            await call("Target.detachFromTarget", { sessionId });
          } catch {
            /* A retired worker already detached its session. */
          }
        }
      }
      await Bun.sleep(25);
    }
    throw new Error("Receiver service worker unavailable");
  };
  const dispatch = async (sessionId: string, command: unknown) => {
    // The host adapter has one fixed entrypoint. Commands are JSON data, never caller-selected JS.
    const expression = `globalThis.__gbbReceiverProof.dispatch(JSON.parse(${JSON.stringify(JSON.stringify(command))}))`;
    const bootstrap =
      typeof command === "object" &&
      command !== null &&
      "operation" in command &&
      (command.operation === "bootstrapSynthetic" || command.operation === "beginBootstrap");
    const result = await call(
      "Runtime.evaluate",
      { expression, awaitPromise: true, returnByValue: true },
      sessionId,
      // Allow the receiver's bounded five-second bootstrap failure to reach the host first.
      bootstrap ? 7500 : 5000,
    );
    if (result.exceptionDetails) throw new Error("Receiver worker evaluation failed");
    return result.result.value;
  };
  const stop = async () => {
    if (stopped) return;
    try {
      await call("Browser.close");
    } catch {
      /* The browser may already have exited. */
    }
    stopped = true;
    try {
      process.kill(-child.pid!, "SIGKILL");
    } catch {
      /* No owned process group remains. */
    }
    input.destroy();
    output.destroy();
    for (const waiter of pending.values()) {
      clearTimeout(waiter.timer);
      waiter.reject(new Error("Chromium stopped"));
    }
    pending.clear();
    listeners.clear();
    await new Promise<void>((resolve) => {
      if (child.exitCode !== null || child.signalCode !== null) resolve();
      else child.once("exit", () => resolve());
    });
  };
  return {
    call,
    worker,
    dispatch,
    stop,
    onEvent(listener: (event: ChromiumEvent) => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
