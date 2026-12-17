import { execFile, type ExecFileException, spawn } from "node:child_process";
import { chmod, mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { isAbsolute, join, resolve, sep } from "node:path";
import { promisify } from "node:util";

export const DOCKER_CHROMIUM_IMAGE =
  "mcr.microsoft.com/playwright/mcp@sha256:2dfc17e08e8db54678ec965ce9ffb4100be0aa68135774d761bac9035ceb6668";
const LABEL = "dev.salir.gbb.docker-chromium";
const CHROME = "/ms-playwright/chromium-1255/chrome-linux64/chrome";
const unavailable = () => new Error("Docker Chrome unavailable");
// Fixed text only. Xvfb has no TCP listener and no access to the CDP pipes (FD 3/4 exist only for Chrome).
const HEADED_DISPLAY =
  "Xvfb :99 -screen 0 1440x1000x24 -nolisten tcp </dev/null >/dev/null 2>&1 & " +
  "for i in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16 17 18 19 20; do " +
  "[ -S /tmp/.X11-unix/X99 ] && break; sleep 0.25; done; export DISPLAY=:99; ";
const execFileAsync = promisify(execFile);

interface DockerChromiumConfig {
  publicDiscovery?: boolean;
  /** Opt-in survey mode: Chrome without --headless, drawn on a private virtual display. */
  headed?: boolean;
  root: string;
  owner: string;
  uid: number;
  gid: number;
  docker: string;
}
type DockerCommand = (args: readonly string[]) => Promise<string>;

// Never retain the execFile error. It includes argv and both output streams.
class DockerCommandFailure extends Error {
  constructor(readonly diagnostic: string) {
    super("Docker Chrome unavailable");
  }
}

export function dockerCommandDiagnostic(error: unknown): string | undefined {
  return error instanceof DockerCommandFailure ? error.diagnostic : undefined;
}

/** Control commands never capture browser pipes and never expose daemon diagnostics. */
export async function runDockerCommand(
  binary: string,
  args: readonly string[],
  timeoutMs = 5000,
): Promise<string> {
  try {
    const result = await execFileAsync(binary, [...args], {
      encoding: "utf8",
      timeout: timeoutMs,
      killSignal: "SIGKILL",
      maxBuffer: 16384,
    });
    return result.stdout.trim();
  } catch (error) {
    const { killed, signal, code } = error as ExecFileException;
    if (killed && signal === "SIGKILL")
      throw new DockerCommandFailure(`docker-timeout limit_ms=${timeoutMs}`);
    if (typeof code === "number" && Number.isInteger(code) && code > 0 && code <= 255)
      throw new DockerCommandFailure(`docker-exit exit_code=${code}`);
    throw new DockerCommandFailure("docker-error");
  }
}

/** Native argv only. The sole shell program is fixed text for Chrome's inherited pipe descriptors. */
export function dockerChromiumArguments(
  config: DockerChromiumConfig,
  chrome: readonly string[],
  launch: string,
): string[] {
  if (
    !isAbsolute(config.root) ||
    /[:\0\n\r]/.test(config.root) ||
    !/^[a-f0-9]{32}$/.test(config.owner) ||
    !/^[a-f0-9]{32}$/.test(launch) ||
    !Number.isSafeInteger(config.uid) ||
    config.uid < 0 ||
    !Number.isSafeInteger(config.gid) ||
    config.gid < 0 ||
    chrome.filter((arg) => arg === "--remote-debugging-pipe").length !== 1 ||
    chrome.some((arg) => /^--remote-debugging-(port|address)(=|$)/.test(arg)) ||
    // The wrapper mode and Chrome's switch must agree: headed means no headless switch at all.
    chrome.some((arg) => arg.startsWith("--headless")) !== !config.headed
  )
    throw unavailable();
  const paths = ["--user-data-dir=", "--disable-extensions-except=", "--load-extension="].map(
    (prefix) => {
      const values = chrome
        .filter((arg) => arg.startsWith(prefix))
        .map((arg) => arg.slice(prefix.length));
      if (
        values.length !== 1 ||
        !isAbsolute(values[0]!) ||
        /[,\0\n\r]/.test(values[0]!) ||
        !resolve(values[0]!).startsWith(resolve(config.root) + sep)
      )
        throw unavailable();
      return values[0]!;
    },
  );
  if (paths[1] !== paths[2]) throw unavailable();
  return [
    "run",
    "--rm",
    "--interactive",
    "--init",
    "--pull=never",
    "--name",
    `gbb-chrome-${config.owner}-${launch}`,
    "--label",
    `${LABEL}=${config.owner}`,
    "--user",
    `${config.uid}:${config.gid}`,
    "--env",
    `HOME=${config.publicDiscovery ? paths[0] : config.root}`,
    ...(config.publicDiscovery
      ? [
          "--network=bridge",
          "--cap-drop=ALL",
          "--security-opt=no-new-privileges",
          "--tmpfs",
          `${paths[0]}:rw,nosuid,nodev,size=256m,uid=${config.uid},gid=${config.gid}`,
        ]
      : ["--network=host"]),
    "--stop-timeout=2",
    "--volume",
    config.publicDiscovery ? `${paths[1]}:${paths[1]}:ro` : `${config.root}:${config.root}:rw`,
    "--entrypoint",
    "/bin/sh",
    DOCKER_CHROMIUM_IMAGE,
    "-c",
    `${config.headed ? HEADED_DISPLAY : ""}exec ${CHROME} 3<&0 4>&1 1>/dev/null 2>/dev/null "$@"`,
    "gbb-docker-chrome",
    ...chrome,
  ];
}

/** Called only by the generated CHROMIUM_BIN executable; FD3/FD4 never enter JS buffers. */
export async function bridgeDockerChromium(
  config: DockerChromiumConfig,
  chrome: readonly string[],
): Promise<number> {
  try {
    const args = dockerChromiumArguments(config, chrome, crypto.randomUUID().replaceAll("-", ""));
    const child = spawn(config.docker, args, { stdio: [3, 4, "ignore"] });
    return await new Promise<number>((resolve) => {
      child.once("error", () => resolve(1));
      child.once("exit", (code) => resolve(code === 0 ? 0 : 1));
    });
  } catch {
    // Chromium's supervisor already reports a fixed unavailable/deadline result.
    return 1;
  }
}

/** One owner per test subprocess. Stop in finally, including failed test commands. */
export async function createDockerChromiumRunner(
  options: {
    docker?: string;
    command?: DockerCommand;
    workspace?: string;
    publicDiscovery?: boolean;
    headed?: boolean;
  } = {},
) {
  if (options.workspace) {
    if (!isAbsolute(options.workspace)) throw unavailable();
    await mkdir(options.workspace, { recursive: true, mode: 0o700 });
  }
  const root = await realpath(
    options.workspace ?? (await mkdtemp(join(tmpdir(), "gbb-docker-chromium-"))),
  );
  const docker = options.docker ?? Bun.which("docker");
  const owner = crypto.randomUUID().replaceAll("-", "");
  const command: DockerCommand = options.command ?? ((args) => runDockerCommand(docker!, args));
  const wrapper = join(root, options.workspace ? `chromium-${owner}` : "chromium");
  let stopping: Promise<void> | undefined;
  const stop = (): Promise<void> =>
    (stopping ??= (async () => {
      try {
        const inventory = ["ps", "--all", "--quiet", "--filter", `label=${LABEL}=${owner}`];
        const output = await command(inventory);
        const ids = output ? output.split(/\s+/) : [];
        if (ids.some((id) => !/^[a-f0-9]{12,64}$/.test(id))) throw unavailable();
        if (ids.length) {
          try {
            await command(["rm", "--force", ...ids]);
          } catch {
            // --rm can win this race. Require bounded absence, never assume an error means removed.
            const deadline = Date.now() + 2000;
            while (true) {
              const remaining = await command(inventory);
              if (!remaining) break;
              if (
                remaining.split(/\s+/).some((id) => !/^[a-f0-9]{12,64}$/.test(id)) ||
                Date.now() >= deadline
              )
                throw unavailable();
              await Bun.sleep(25);
            }
          }
        }
      } catch {
        throw new Error("Docker Chrome cleanup failed");
      } finally {
        if (options.workspace) await rm(wrapper, { force: true });
        else await rm(root, { recursive: true, force: true });
      }
    })());
  try {
    if (!docker || !isAbsolute(docker) || !process.getuid || !process.getgid) throw unavailable();
    const image = await command(["image", "inspect", DOCKER_CHROMIUM_IMAGE, "--format", "{{.Id}}"]);
    if (!/^sha256:[a-f0-9]{64}$/.test(image)) throw unavailable();
    const config: DockerChromiumConfig = {
      publicDiscovery: options.publicDiscovery === true,
      ...(options.headed ? { headed: true } : {}),
      root,
      owner,
      docker,
      uid: process.getuid(),
      gid: process.getgid(),
    };
    await writeFile(
      wrapper,
      `#!${process.execPath}\nimport { bridgeDockerChromium } from ${JSON.stringify(import.meta.url)};\nprocess.exitCode = await bridgeDockerChromium(${JSON.stringify(config)},process.argv.slice(2));\n`,
      { mode: 0o700 },
    );
    await chmod(wrapper, 0o700);
    return { root, env: { CHROMIUM_BIN: wrapper, TMPDIR: root }, stop };
  } catch (error) {
    // Preparation has not launched any container; remove only its newly created scratch.
    if (options.workspace) await rm(wrapper, { force: true });
    else await rm(root, { recursive: true, force: true });
    if (error instanceof DockerCommandFailure) throw error;
    throw unavailable();
  }
}

if (import.meta.main) {
  let runner: Awaited<ReturnType<typeof createDockerChromiumRunner>> | undefined;
  let child: ReturnType<typeof spawn> | undefined;
  let exited: Promise<number> | undefined;
  let stopping: Promise<void> | undefined;
  let interrupted = false;
  const stopChild = (): Promise<void> => {
    if (!child) return Promise.resolve();
    return (stopping ??= (async () => {
      const kill = (signal: NodeJS.Signals) => {
        try {
          if (child?.pid) process.kill(-child.pid, signal);
        } catch {
          /* No owned process group remains. */
        }
      };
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
    })());
  };
  const interrupt = () => {
    interrupted = true;
    void stopChild();
  };
  // Install before preparation: an interrupt must await its owned scratch cleanup, too.
  process.on("SIGINT", interrupt);
  process.on("SIGTERM", interrupt);
  try {
    const files = process.argv.slice(2);
    if (!files.length || files.some((file) => file.startsWith("-") || !file.endsWith(".test.ts")))
      throw unavailable();
    runner = await createDockerChromiumRunner();
    if (!interrupted) {
      child = spawn(process.execPath, ["test", ...files], {
        env: { ...process.env, ...runner.env },
        detached: true,
        stdio: ["ignore", "inherit", "inherit"],
      });
      exited = new Promise<number>((resolve) => {
        child!.once("error", () => resolve(1));
        child!.once("exit", (code) => resolve(code ?? 1));
      });
      process.exitCode = await exited;
    }
  } catch {
    console.error("Docker Chrome test run unavailable");
    process.exitCode = 1;
  } finally {
    try {
      try {
        await stopChild();
      } finally {
        await runner?.stop();
      }
    } catch {
      console.error("Docker Chrome cleanup failed");
      process.exitCode = 1;
    } finally {
      process.off("SIGINT", interrupt);
      process.off("SIGTERM", interrupt);
      if (interrupted) process.exitCode = 1;
    }
  }
}
