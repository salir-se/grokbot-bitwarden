import { spawn } from "node:child_process";
import { resolve } from "node:path";

import { providerLabel } from "../packages/login-lab/src/keycloak.ts";
import {
  createDockerChromiumRunner,
  dockerCommandDiagnostic,
  runDockerCommand,
} from "./docker-chromium.ts";
import { parseTestResults, testEnvironment } from "./run-tests.ts";

export const DOCKER_VAULTWARDEN_IMAGE =
  "vaultwarden/server:alpine@sha256:bbe684a02d6b0db54256ff88eac9754f4519284a7b26314afc241fd7d0918191";
export const DOCKER_VAULT_JOURNEY_TEST =
  "packages/browser-receiver/test/docker-vault-journey.browser.test.ts";
const HOSTED_JOURNEY_TEST = "packages/browser-receiver/test/hosted-journey.outcome.test.ts";
const LABEL = "dev.salir.gbb.docker-vault-journey";
const ROOT = resolve(import.meta.dir, "..");

export interface DockerVaultJourneyRuntime {
  command(args: readonly string[], timeoutMs?: number): Promise<string>;
  chrome(): Promise<{
    env: { CHROMIUM_BIN: string; TMPDIR: string };
    stop(): Promise<void>;
  }>;
  test(
    file: string,
    environment: NodeJS.ProcessEnv,
  ): {
    exited: Promise<number>;
    stop(): Promise<void>;
  };
  fetch(url: string, options: RequestInit): Promise<Response>;
  pause(milliseconds: number): Promise<unknown>;
  deadline(milliseconds: number, callback: () => void): () => void;
  onSignal(listener: (signal: "SIGINT" | "SIGTERM") => void): () => void;
}

/** Bun exits successfully even if the opt-in test was skipped. Require its explicit result. */
export function verifyOidcReport(xml: string, previous = false): boolean {
  try {
    const results = parseTestResults(xml);
    const result = results[0];
    return (
      results.length === 1 &&
      result?.status === "pass" &&
      result.file === HOSTED_JOURNEY_TEST &&
      result.name.startsWith(providerLabel(previous))
    );
  } catch {
    return false;
  }
}

function defaultRuntime(): DockerVaultJourneyRuntime {
  return {
    command: async (args, timeoutMs) => {
      const docker = Bun.which("docker");
      if (!docker) throw new MissingDocker();
      return runDockerCommand(docker, args, timeoutMs);
    },
    chrome: createDockerChromiumRunner,
    test: (file, environment) => {
      const report =
        environment.GBB_OIDC_JOURNEY === "1"
          ? resolve(environment.TMPDIR!, "oidc-results.xml")
          : null;
      const args = report ? ["--reporter=junit", "--reporter-outfile=" + report] : [];
      const child = spawn(process.execPath, ["test", ...args, file], {
        cwd: ROOT,
        env: environment,
        detached: true,
        stdio: ["ignore", "inherit", "inherit"],
      });
      const exited = new Promise<number>((resolve) => {
        child.once("error", () => resolve(1));
        child.once("exit", (code) => resolve(code ?? 1));
      });
      const kill = (signal: NodeJS.Signals) => {
        try {
          if (child.pid) process.kill(-child.pid, signal);
        } catch {
          /* No owned process group remains. */
        }
      };
      return {
        exited: exited.then(async (code) => {
          if (code !== 0 || !report) return code;
          return verifyOidcReport(
            await Bun.file(report).text(),
            environment.GBB_OIDC_PREVIOUS === "1",
          )
            ? 0
            : 1;
        }),
        stop: async () => {
          let timer: ReturnType<typeof setTimeout> | undefined;
          try {
            kill("SIGTERM");
            await Promise.race([
              exited,
              new Promise<void>((resolve) => {
                timer = setTimeout(resolve, 2000);
              }),
            ]);
          } finally {
            clearTimeout(timer);
            kill("SIGKILL");
          }
        },
      };
    },
    fetch: (url, options) => fetch(url, options),
    pause: (milliseconds) => Bun.sleep(milliseconds),
    deadline: (milliseconds, callback) => {
      const timer = setTimeout(callback, milliseconds);
      return () => clearTimeout(timer);
    },
    onSignal: (listener) => {
      const interrupt = () => listener("SIGINT");
      const terminate = () => listener("SIGTERM");
      process.on("SIGINT", interrupt);
      process.on("SIGTERM", terminate);
      return () => {
        process.off("SIGINT", interrupt);
        process.off("SIGTERM", terminate);
      };
    },
  };
}

const coldStartTimeoutMs = 30_000;
type SetupStage = "image" | "start" | "port" | "readiness" | "browser" | "test";

class MissingDocker extends Error {}
class InvalidDockerResponse extends Error {}
class JourneyFailure extends Error {}

function failureReason(error: unknown): string {
  if (error instanceof MissingDocker) return "docker-missing";
  if (error instanceof InvalidDockerResponse) return "invalid-response";
  return dockerCommandDiagnostic(error) ?? "unexpected";
}

/** Dedicated local qualification only; never reads vault logs, mounts host vault state or pulls images. */
export async function runDockerVaultJourney(
  runtime: DockerVaultJourneyRuntime = defaultRuntime(),
  hosted: boolean | "cli" | "oidc" | "oidc-previous" = false,
  environment: NodeJS.ProcessEnv = process.env,
): Promise<number> {
  const oidc = hosted === "oidc" || hosted === "oidc-previous";
  if (oidc && environment.GBB_HOSTED_SERVICE_URL !== undefined)
    throw new JourneyFailure("OIDC journey requires local services");
  const owner = crypto.randomUUID().replaceAll("-", "");
  const name = "gbb-vault-journey-" + owner;
  const controller = new AbortController();
  const cancelDeadline = runtime.deadline(180000, () => controller.abort("deadline"));
  const detachSignals = runtime.onSignal(() => controller.abort("interrupted"));
  let vaultStarted = false;
  let chrome: Awaited<ReturnType<DockerVaultJourneyRuntime["chrome"]>> | undefined;
  let child: ReturnType<DockerVaultJourneyRuntime["test"]> | undefined;
  let stage: SetupStage = "image";
  let started = performance.now();
  let probes = 0;
  const begin = (next: SetupStage) => {
    stage = next;
    started = performance.now();
  };
  // Only local labels and counters reach CI. Measure the failing stage before cleanup runs.
  const context = () =>
    `(${stage}) elapsed_ms=${Math.round(performance.now() - started)}` +
    (stage === "readiness" ? ` probes=${probes}` : "");
  let result = 1;
  let failure: JourneyFailure | undefined;
  const stopped = () => {
    const reason =
      controller.signal.reason === "readiness"
        ? "readiness deadline"
        : controller.signal.reason === "deadline"
          ? "deadline"
          : "interrupted";
    return new JourneyFailure(`Docker vault journey ${reason} ${context()}`);
  };
  const ensureCurrent = () => {
    if (controller.signal.aborted) throw stopped();
  };
  const waiting = async <T>(work: Promise<T>): Promise<T> => {
    let remove = () => {};
    const aborted = new Promise<never>((_, reject) => {
      const stop = () => reject(stopped());
      controller.signal.addEventListener("abort", stop, { once: true });
      remove = () => controller.signal.removeEventListener("abort", stop);
      if (controller.signal.aborted) stop();
    });
    try {
      return await Promise.race([work, aborted]);
    } finally {
      remove();
    }
  };
  const removeVault = async () => {
    if (!vaultStarted) return;
    try {
      await runtime.command(["rm", "--force", "--volumes", name]);
    } catch {
      // A failed start may already have removed itself. Never broaden cleanup beyond its own name/label.
      const inventory = [
        "ps",
        "--all",
        "--quiet",
        "--filter",
        `name=^/${name}$`,
        "--filter",
        `label=${LABEL}=${owner}`,
      ];
      const deadline = Date.now() + 2000;
      while (true) {
        const remaining = await runtime.command(inventory);
        if (remaining === "") break;
        if (!/^[a-f0-9]{12,64}$/.test(remaining) || Date.now() >= deadline)
          throw new Error("Cleanup failed");
        await runtime.pause(25);
      }
    }
  };
  try {
    const image = await runtime.command(
      ["image", "inspect", DOCKER_VAULTWARDEN_IMAGE, "--format", "{{.Id}}"],
      coldStartTimeoutMs,
    );
    if (!/^sha256:[a-f0-9]{64}$/.test(image)) throw new InvalidDockerResponse();
    ensureCurrent();
    // Reserve cleanup before a Docker response: a daemon can create the container before CLI failure.
    begin("start");
    vaultStarted = true;
    const container = await runtime.command(
      [
        "run",
        "--detach",
        "--rm",
        "--pull=never",
        "--name",
        name,
        "--label",
        `${LABEL}=${owner}`,
        "--publish",
        "127.0.0.1::80",
        "--tmpfs",
        "/data:rw,nosuid,nodev",
        "--log-driver=none",
        "--env",
        "I_REALLY_WANT_VOLATILE_STORAGE=true",
        "--env",
        "SIGNUPS_ALLOWED=true",
        "--env",
        "INVITATIONS_ALLOWED=false",
        "--env",
        "LOG_LEVEL=error",
        DOCKER_VAULTWARDEN_IMAGE,
      ],
      coldStartTimeoutMs,
    );
    if (!/^[a-f0-9]{12,64}$/.test(container)) throw new InvalidDockerResponse();
    ensureCurrent();
    begin("port");
    const mapping = await runtime.command(["port", name, "80/tcp"]);
    const match = /^127\.0\.0\.1:(\d{1,5})$/.exec(mapping);
    if (!match || Number(match[1]) < 1 || Number(match[1]) > 65535)
      throw new InvalidDockerResponse();
    const origin = "http://127.0.0.1:" + match[1];
    begin("readiness");
    const cancelReadiness = runtime.deadline(30000, () => controller.abort("readiness"));
    try {
      while (true) {
        ensureCurrent();
        try {
          probes++;
          const response = await waiting(
            runtime.fetch(origin + "/alive", {
              redirect: "error",
              cache: "no-store",
              signal: AbortSignal.any([controller.signal, AbortSignal.timeout(1000)]),
            }),
          );
          await waiting(response.body?.cancel() ?? Promise.resolve());
          if (response.ok) break;
        } catch {
          ensureCurrent();
        }
        await waiting(runtime.pause(250));
      }
    } finally {
      cancelReadiness();
    }
    ensureCurrent();
    begin("browser");
    chrome = await runtime.chrome();
    ensureCurrent();
    begin("test");
    child = runtime.test(
      hosted === "cli"
        ? "packages/cli/test/cli-journey.browser.test.ts"
        : hosted
          ? HOSTED_JOURNEY_TEST
          : DOCKER_VAULT_JOURNEY_TEST,
      {
        ...testEnvironment(environment),
        ...chrome.env,
        E2E_VAULTWARDEN_URL: origin,
        GBB_DOCKER_VAULT_JOURNEY: "1",
        GBB_OIDC_JOURNEY: oidc ? "1" : "0",
        GBB_OIDC_PREVIOUS: hosted === "oidc-previous" ? "1" : "0",
        WRANGLER_SEND_METRICS: "false",
      },
    );
    result = await waiting(child.exited);
  } catch (error) {
    failure = controller.signal.aborted
      ? stopped()
      : new JourneyFailure(
          `Docker vault journey unavailable ${context()} reason=${failureReason(error)}`,
        );
  } finally {
    cancelDeadline();
    const outcomes: PromiseSettledResult<unknown>[] = [];
    if (child) outcomes.push(...(await Promise.allSettled([child.stop()])));
    outcomes.push(
      ...(await Promise.allSettled([chrome?.stop() ?? Promise.resolve(), removeVault()])),
    );
    detachSignals();
    if (outcomes.some((outcome) => outcome.status === "rejected"))
      failure = new JourneyFailure(
        failure ? failure.message + " cleanup=failed" : "Docker vault journey cleanup failed",
      );
  }
  if (failure) throw failure;
  if (controller.signal.aborted) throw stopped();
  return result;
}

if (import.meta.main) {
  try {
    const option = process.argv[2];
    if (process.argv.length > 3 || (option && !option.startsWith("--")))
      throw new Error("Docker vault journey unavailable");
    const mode = option?.slice(2);
    if (
      mode !== undefined &&
      mode !== "hosted" &&
      mode !== "cli" &&
      mode !== "oidc" &&
      mode !== "oidc-previous"
    )
      throw new Error("Docker vault journey unavailable");
    process.exitCode = await runDockerVaultJourney(undefined, mode === "hosted" ? true : mode);
  } catch (error) {
    console.error(
      error instanceof JourneyFailure ? error.message : "Docker vault journey unavailable",
    );
    process.exitCode = 1;
  }
}
