import { expect, test } from "bun:test";
import { spawn } from "node:child_process";
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { Readable, Writable } from "node:stream";

import {
  createDockerChromiumRunner,
  DOCKER_CHROMIUM_IMAGE,
  dockerChromiumArguments,
  runDockerCommand,
} from "../docker-chromium.ts";

const imageId = "sha256:" + "a".repeat(64);
const containerId = "a".repeat(64);

function chromeArguments(root: string) {
  return [
    "--headless=new",
    `--user-data-dir=${join(root, "profile")}`,
    `--disable-extensions-except=${join(root, "extension")}`,
    `--load-extension=${join(root, "extension")}`,
    "--remote-debugging-pipe",
    "about:blank",
  ];
}

const config = {
  root: "/owned/task scratch/quote' and $(inert)",
  owner: "a".repeat(32),
  uid: 1000,
  gid: 1000,
  docker: "/usr/bin/docker",
};

test("Docker Chrome uses only one owned mount, caller identity and private pipe transport", () => {
  // Given: Chrome arguments name only extensions and profiles in this run's scratch.
  const chrome = chromeArguments(config.root);

  // When: the native Docker argv is built.
  const args = dockerChromiumArguments(config, chrome, "b".repeat(32));

  // Then: the pinned image is never pulled, no CDP TCP port is published, and paths remain literal argv.
  expect(args).toContain(DOCKER_CHROMIUM_IMAGE);
  expect(args).toContain("--pull=never");
  expect(args).toContain("--network=host");
  expect(args).toContain("1000:1000");
  expect(args.filter((arg) => arg === "--volume")).toHaveLength(1);
  expect(args).toContain(`${config.root}:${config.root}:rw`);
  expect(args.slice(-chrome.length)).toEqual(chrome);
  expect(args.some((arg) => /remote-debugging-port|--publish|^-p$/.test(arg))).toBe(false);
  expect(args).toContain(
    'exec /ms-playwright/chromium-1255/chrome-linux64/chrome 3<&0 4>&1 1>/dev/null 2>/dev/null "$@"',
  );
});

test("Docker Chrome gives callers without an image account a writable home in owned scratch", () => {
  // Given: the host caller has no matching user account inside the pinned browser image.
  const caller = { ...config, uid: 1001, gid: 1001 };

  // When: Chrome is launched with the caller's numeric identity.
  const args = dockerChromiumArguments(caller, chromeArguments(caller.root), "b".repeat(32));

  // Then: its home stays inside the caller-owned mount rather than an inaccessible image home.
  const environment = args.indexOf("--env");
  expect(args.slice(environment, environment + 2)).toEqual(["--env", `HOME=${caller.root}`]);
  expect(args).toContain("1001:1001");
});

test.each([
  "profile outside",
  "extension outside",
  "TCP debugging",
  "missing pipe",
  "duplicate path",
])("Docker Chrome refuses unsafe launch arguments: %s", (scenario) => {
  // Given: an argument would escape the owned mount or replace the private pipe contract.
  const args = chromeArguments(config.root);
  if (scenario === "profile outside") args[1] = "--user-data-dir=/not-owned/profile";
  if (scenario === "extension outside") args[3] = "--load-extension=/not-owned/extension";
  if (scenario === "TCP debugging") args.push("--remote-debugging-port=9222");
  if (scenario === "missing pipe") args.splice(4, 1);
  if (scenario === "duplicate path") args.push(args[1]!);

  // When: the unsafe launch arguments are evaluated.
  // Then: refusal is fixed and contains no supplied path or browser detail.
  expect(() => dockerChromiumArguments(config, args, "b".repeat(32))).toThrow(
    "Docker Chrome unavailable",
  );
});

test("runner scratch follows TMPDIR and cleanup removes only containers from its own label", async () => {
  // Given: Docker control replies identify one container under the exact owner-label filter.
  const commands: string[][] = [];
  const runner = await createDockerChromiumRunner({
    docker: "/usr/bin/docker",
    command: async (args) => {
      commands.push([...args]);
      return args[0] === "image" ? imageId : args[0] === "ps" ? containerId : "";
    },
  });
  try {
    // When: the owned fixture is stopped twice.
    expect(runner.env.TMPDIR.startsWith(tmpdir() + "/")).toBe(true);
    expect(runner.env.CHROMIUM_BIN.startsWith(runner.env.TMPDIR + "/")).toBe(true);
    await runner.stop();
    await runner.stop();

    // Then: cleanup queries one private owner label and removes only its validated result once.
    const listing = commands.find((args) => args[0] === "ps")!;
    expect(listing.slice(0, 3)).toEqual(["ps", "--all", "--quiet"]);
    expect(listing[4]).toMatch(/^label=dev\.salir\.gbb\.docker-chromium=[a-f0-9]{32}$/);
    expect(commands.filter((args) => args[0] === "rm")).toEqual([["rm", "--force", containerId]]);
    expect(await Bun.file(runner.env.CHROMIUM_BIN).exists()).toBe(false);
  } finally {
    await runner.stop();
  }
});

test("an explicitly mounted development workspace survives runner cleanup", async () => {
  // Given: a dedicated development build folder with an owned extension file.
  const workspace = await mkdtemp(join(tmpdir(), "gbb-receiver-dev-test-"));
  await writeFile(join(workspace, "keep.txt"), "public build fixture");
  const runner = await createDockerChromiumRunner({
    workspace,
    docker: "/usr/bin/docker",
    command: async (args) => (args[0] === "image" ? imageId : ""),
  });
  try {
    // When: this development session stops.
    expect(runner.root).toBe(workspace);
    await runner.stop();
    // Then: only its wrapper/container lifecycle ends, leaving the mounted build intact.
    expect(await Bun.file(join(workspace, "keep.txt")).text()).toBe("public build fixture");
    expect(await Bun.file(runner.env.CHROMIUM_BIN).exists()).toBe(false);
  } finally {
    await runner.stop();
    await rm(workspace, { recursive: true, force: true });
  }
});

test("malformed cleanup results never become Docker removal targets", async () => {
  // Given: an unexpected daemon response cannot be trusted as an owned container ID.
  const commands: string[][] = [];
  const runner = await createDockerChromiumRunner({
    docker: "/usr/bin/docker",
    command: async (args) => {
      commands.push([...args]);
      return args[0] === "image" ? imageId : "unrelated-container-name";
    },
  });

  // When: cleanup reads the malformed container inventory.
  // Then: it refuses fixedly and never removes a caller-selected target.
  await expect(runner.stop()).rejects.toThrow("Docker Chrome cleanup failed");
  expect(commands.some((args) => args[0] === "rm")).toBe(false);
  expect(await Bun.file(runner.env.CHROMIUM_BIN).exists()).toBe(false);
});

test("an unavailable local image fails without a pull or unrelated container cleanup", async () => {
  // Given: the exact pinned image is absent from the daemon's local inventory.
  const commands: string[][] = [];

  // When: this run cannot prepare its browser wrapper.
  await expect(
    createDockerChromiumRunner({
      docker: "/usr/bin/docker",
      command: async (args) => {
        commands.push([...args]);
        throw new Error("Unavailable");
      },
    }),
  ).rejects.toThrow("Docker Chrome unavailable");

  // Then: no container was created, no pull is attempted and no unrelated cleanup is issued.
  expect(commands).toHaveLength(1);
  expect(commands[0]?.[0]).toBe("image");
});

test("cleanup verifies owned-label absence when Docker is already removing a Chrome container", async () => {
  // Given: Chrome exited and Docker's automatic removal races explicit cleanup.
  let inventories = 0;
  const commands: string[][] = [];
  const runner = await createDockerChromiumRunner({
    docker: "/usr/bin/docker",
    command: async (args) => {
      commands.push([...args]);
      if (args[0] === "image") return imageId;
      if (args[0] === "ps") return ++inventories < 3 ? containerId : "";
      if (args[0] === "rm") throw new Error("Removal in progress");
      return "";
    },
  });

  // When: cleanup overlaps daemon removal, then the owned inventory becomes empty.
  await runner.stop();

  // Then: absence verification succeeds without removing a broader target or reporting a false failure.
  expect(inventories).toBe(3);
  expect(commands.filter((args) => args[0] === "rm")).toEqual([["rm", "--force", containerId]]);
  expect(await Bun.file(runner.env.CHROMIUM_BIN).exists()).toBe(false);
});

test("control-command failures and timeouts discard all process diagnostics", async () => {
  // Given: a fake CLI emits private diagnostics and never finishes.
  const scratch = await mkdtemp(join(tmpdir(), "gbb-docker-command-test-"));
  try {
    const binary = join(scratch, "docker");
    await writeFile(
      binary,
      `#!${process.execPath}\nconsole.error('private process detail');setInterval(()=>{},1000);\n`,
    );
    await chmod(binary, 0o700);

    // When: the control command reaches its deadline.
    // Then: the failure exposes only the fixed infrastructure error.
    await expect(runDockerCommand(binary, [], 40)).rejects.toThrow("Docker Chrome unavailable");
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
});

test("the executable wrapper bridges host FD3/FD4 without shell expansion or captured frames", async () => {
  // Given: an owned fake Docker CLI echoes only its private input to its private output.
  const scratch = await mkdtemp(join(tmpdir(), "gbb-docker-pipe-test-"));
  let runner: Awaited<ReturnType<typeof createDockerChromiumRunner>> | undefined;
  let child: ReturnType<typeof spawn> | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const binary = join(scratch, "docker");
    const recorded = join(scratch, "argv.json");
    await writeFile(
      binary,
      `#!${process.execPath}\nawait Bun.write(${JSON.stringify(recorded)},JSON.stringify(process.argv.slice(2)));for await(const chunk of Bun.stdin.stream()){process.stdout.write(chunk);break;}\n`,
    );
    await chmod(binary, 0o700);
    runner = await createDockerChromiumRunner({
      docker: binary,
      command: async (args) => (args[0] === "image" ? imageId : ""),
    });
    await mkdir(join(runner.root, "extension"));
    child = spawn(runner.env.CHROMIUM_BIN, chromeArguments(runner.root), {
      stdio: ["ignore", "ignore", "ignore", "pipe", "pipe"],
    });
    const input = child.stdio[3] as Writable;
    const output = child.stdio[4] as Readable;
    const frame = Buffer.from("synthetic-private-frame\0");
    const chunks: Buffer[] = [];
    output.on("data", (chunk) => chunks.push(Buffer.from(chunk)));
    const exited = new Promise<number | null>((resolve) => child!.once("exit", resolve));
    timer = setTimeout(() => child?.kill("SIGKILL"), 3000);

    // When: a private frame is sent through the inherited Chromium pipe descriptors.
    input.end(frame);
    expect(await exited).toBe(0);

    // Then: the exact frame returns privately and Docker receives Chrome flags as native arguments.
    expect(Buffer.concat(chunks).equals(frame)).toBe(true);
    const args = JSON.parse(await readFile(recorded, "utf8"));
    expect(args.slice(-chromeArguments(runner.root).length)).toEqual(chromeArguments(runner.root));
  } finally {
    clearTimeout(timer);
    child?.kill("SIGKILL");
    await runner?.stop();
    await rm(scratch, { recursive: true, force: true });
  }
});

test.each([
  ["SIGTERM", "running child"],
  ["SIGINT", "runner creation"],
] as const)(
  "standalone CLI cleans its owner on %s during %s",
  async (signal, phase) => {
    // Given: an actual CLI process uses fake Docker and an owned synthetic test that cannot finish.
    const scratch = await mkdtemp(join(tmpdir(), "gbb-docker-cli-signal-test-"));
    const commands = join(scratch, "commands.jsonl");
    const ready = join(scratch, "ready.json");
    const imageStarted = join(scratch, "image-started");
    const releaseImage = join(scratch, "release-image");
    let cli: ReturnType<typeof spawn> | undefined;
    let childPid: number | undefined;
    let killDeadline: ReturnType<typeof setTimeout> | undefined;
    try {
      const binary = join(scratch, "docker");
      const hangingTest = join(scratch, "hanging.test.ts");
      await writeFile(
        binary,
        `#!${process.execPath}\nimport {appendFile} from 'node:fs/promises';const args=process.argv.slice(2);await appendFile(${JSON.stringify(commands)},JSON.stringify(args)+'\\n');if(args[0]==='image'){await Bun.write(${JSON.stringify(imageStarted)},'ready');${phase === "runner creation" ? `while(!await Bun.file(${JSON.stringify(releaseImage)}).exists())await Bun.sleep(5);` : ""}console.log(${JSON.stringify(imageId)});}`,
      );
      await chmod(binary, 0o700);
      await writeFile(
        hangingTest,
        `import {test} from 'bun:test';process.on('SIGTERM',()=>{});await Bun.write(${JSON.stringify(ready)},JSON.stringify({pid:process.pid}));test('owned synthetic wait',async()=>{await new Promise(()=>{});},60000);`,
      );
      cli = spawn(
        process.execPath,
        [resolve(import.meta.dir, "../docker-chromium.ts"), hangingTest],
        {
          env: { ...process.env, PATH: scratch + ":" + process.env.PATH, TMPDIR: scratch },
          detached: true,
          stdio: "ignore",
        },
      );
      const exited = new Promise<number | null>((resolve) => cli!.once("exit", resolve));
      killDeadline = setTimeout(() => {
        try {
          process.kill(-cli!.pid!, "SIGKILL");
        } catch {}
      }, 4500);
      const waitFor = async (path: string) => {
        const deadline = Date.now() + 2000;
        while (!(await Bun.file(path).exists())) {
          if (Date.now() >= deadline) throw new Error("Docker CLI fixture readiness failed");
          await Bun.sleep(5);
        }
      };
      await waitFor(phase === "running child" ? ready : imageStarted);
      if (phase === "running child") childPid = (await Bun.file(ready).json()).pid;

      // When: interruption reaches the CLI during child execution or before runner creation completes.
      cli.kill(signal);
      if (phase === "runner creation") await Bun.write(releaseImage, "continue");
      const exitCode = await exited;

      // Then: the CLI exits unsuccessfully only after exact-label cleanup and scratch removal.
      const calls: string[][] = (await readFile(commands, "utf8"))
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line));
      const inventories = calls.filter((args) => args[0] === "ps");
      expect(inventories).toHaveLength(1);
      expect(inventories[0]?.[4]).toMatch(/^label=dev\.salir\.gbb\.docker-chromium=[a-f0-9]{32}$/);
      expect(exitCode).toBe(1);
      expect(
        (
          await Array.fromAsync(
            new Bun.Glob("gbb-docker-chromium-*").scan({ cwd: scratch, onlyFiles: false }),
          )
        ).length,
      ).toBe(0);
      if (childPid) {
        let running = true;
        try {
          process.kill(childPid, 0);
        } catch {
          running = false;
        }
        expect(running).toBe(false);
      } else expect(await Bun.file(ready).exists()).toBe(false);
    } finally {
      clearTimeout(killDeadline);
      try {
        if (cli?.pid) process.kill(-cli.pid, "SIGKILL");
      } catch {}
      try {
        if (childPid) process.kill(childPid, "SIGKILL");
      } catch {}
      await rm(scratch, { recursive: true, force: true });
    }
  },
  6000,
);

test("public website discovery isolates each browser from the host and writable project files", () => {
  // Given: a discovery-only profile opening untrusted public content.
  const caller = { ...config, publicDiscovery: true };
  // When: the disposable browser starts.
  const args = dockerChromiumArguments(caller, chromeArguments(caller.root), "b".repeat(32));
  // Then: only the extension is mounted read-only and the profile stays in the container.
  expect(args).not.toContain("--network=host");
  expect(args).toContain("--network=bridge");
  expect(args).toContain(`${caller.root}/extension:${caller.root}/extension:ro`);
  expect(args).not.toContain(`${caller.root}:${caller.root}:rw`);
  expect(args).toContain("--cap-drop=ALL");
});
