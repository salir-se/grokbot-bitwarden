import {
  cp,
  lstat,
  mkdir,
  readdir,
  readlink,
  realpath,
  symlink,
  writeFile,
} from "node:fs/promises";
import { dirname, join, relative, resolve } from "node:path";

export const VIDEO_FILMS = ["ask-every-time", "emergency-reaction"] as const;
export type VideoFilm = (typeof VIDEO_FILMS)[number];
const COMMANDS = [
  "prepare",
  "doctor",
  "narrate",
  "align",
  "serve",
  "record",
  "assemble",
  "mix",
  "check",
  "publish",
  "status",
];

export function parseVideoArguments(args: string[]) {
  const [command, film, ...flags] = args;
  if (!COMMANDS.includes(command ?? "") || !VIDEO_FILMS.includes(film as VideoFilm))
    throw new Error(
      "VIDEO_USAGE: <prepare|doctor|narrate|align|serve|record|assemble|mix|check|publish|status> <ask-every-time|emergency-reaction> --run .output/tutorials/<name> [--voice local|premium] [--approve-external]",
    );
  let run = "",
    voice = "local",
    approved = false;
  for (let i = 0; i < flags.length; i++) {
    const flag = flags[i];
    if (flag === "--approve-external") approved = true;
    else if (flag === "--run" && flags[i + 1] && !run) run = flags[++i]!;
    else if (flag === "--voice" && flags[i + 1]) voice = flags[++i]!;
    else throw new Error("VIDEO_ARGUMENT_INVALID");
  }
  if (!run || !["local", "premium"].includes(voice)) throw new Error("VIDEO_ARGUMENT_INVALID");
  return { command: command!, film: film as VideoFilm, run, voice, approved };
}

export function requireExternalApproval(command: string, voice: string, approved: boolean) {
  if ((command === "publish" || (command === "narrate" && voice === "premium")) && !approved)
    throw new Error("VIDEO_EXTERNAL_APPROVAL_REQUIRED");
}

export async function resolveVideoRun(root: string, input: string) {
  const canonicalRoot = await realpath(root);
  const base = join(canonicalRoot, ".output/tutorials");
  const target = resolve(canonicalRoot, input);
  if (target === base || !target.startsWith(base + "/")) throw new Error("UNSAFE_VIDEO_RUN");
  let cursor = canonicalRoot;
  for (const part of relative(canonicalRoot, target).split("/")) {
    cursor = join(cursor, part);
    try {
      if ((await lstat(cursor)).isSymbolicLink()) throw new Error("UNSAFE_VIDEO_RUN");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
  }
  return target;
}

export async function prepareVideo(root: string, film: VideoFilm, input: string) {
  if (!VIDEO_FILMS.includes(film)) throw new Error("VIDEO_FILM_INVALID");
  const run = await resolveVideoRun(root, input);
  const tools = join(root, "tools/tutorials");
  await mkdir(dirname(run), { recursive: true });
  try {
    await mkdir(run);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EEXIST") throw new Error("VIDEO_RUN_EXISTS");
    throw error;
  }
  await cp(join(tools, "recipes/shared"), run, { recursive: true, dereference: false });
  await cp(join(tools, "recipes", film), run, { recursive: true, dereference: false });
  if (await Bun.file(join(tools, "assets/manifest.json")).exists())
    await cp(join(tools, "assets"), join(run, "assets"), { recursive: true });
  for (const directory of [
    "audio/cache",
    "evidence",
    "production",
    "actual",
    "timing",
    "source",
    "stems",
  ])
    await mkdir(join(run, directory), { recursive: true });
  await symlink(join(tools, "node_modules"), join(run, "node_modules"), "dir");
  await writeFile(
    join(run, "gbb-video-run.json"),
    JSON.stringify(
      {
        version: 1,
        film,
        repository: await realpath(root),
        run_directory: run,
        external_actions_approved: false,
      },
      null,
      2,
    ) + "\n",
  );
  return run;
}

/** Prevent accidental output redirection and mutation of an already reviewed cut. */
export async function assertVideoRunWritable(root: string, run: string, command: string) {
  const walk = async (directory: string) => {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const file = join(directory, entry.name);
      if (entry.isSymbolicLink()) {
        const intentionalModules =
          file === join(run, "node_modules") &&
          resolve(dirname(file), await readlink(file)) ===
            join(root, "tools/tutorials/node_modules");
        if (!intentionalModules) throw new Error("VIDEO_OUTPUT_SYMLINK");
      } else if (entry.isDirectory()) await walk(file);
    }
  };
  await walk(run);
  if (["narrate", "align", "record", "assemble", "mix"].includes(command)) {
    const release = Bun.file(join(run, "release.json"));
    if (await release.exists()) {
      let approval;
      try {
        approval = await release.json();
      } catch {
        throw new Error("VIDEO_RELEASE_STATE_INVALID");
      }
      if (approval?.approved === true) throw new Error("VIDEO_APPROVED_RUN_FROZEN");
    }
  }
}

/** Recorders and fixture servers receive only the local toolchain, never operator credentials. */
export function videoEnvironment(inherited: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const environment: NodeJS.ProcessEnv = {
    APP_ENV: "local",
    CONFIG_PROFILE: "local",
    CI: "true",
    NO_COLOR: "1",
    OMP_NUM_THREADS: "2",
    ORT_NUM_THREADS: "2",
    HF_HUB_DISABLE_TELEMETRY: "1",
  };
  for (const key of [
    "PATH",
    "HOME",
    "TMPDIR",
    "HF_HOME",
    "HF_HUB_CACHE",
    "GBB_VIDEO_CHROME",
    "PLAYWRIGHT_BROWSERS_PATH",
    "GBB_TUTORIAL_PORT",
    "GBB_TUTORIAL_BASE_URL",
  ])
    if (inherited[key]) environment[key] = inherited[key];
  return environment;
}

if (import.meta.main) {
  try {
    const args = parseVideoArguments(process.argv.slice(2));
    requireExternalApproval(args.command, args.voice, args.approved);
    const root = resolve(import.meta.dir, "..");
    const licenses = Bun.spawn(
      [process.execPath, "--no-env-file", join(root, "scripts/check-tutorial-licenses.ts")],
      {
        cwd: root,
        env: videoEnvironment(process.env),
        stdin: "ignore",
        stdout: "ignore",
        stderr: "ignore",
      },
    );
    if (await licenses.exited)
      throw new Error("VIDEO_TOOL_LICENSE_CHECK_FAILED: run bun run check:video-tools");
    const run = await resolveVideoRun(root, args.run);
    if (args.command === "prepare") {
      console.log(await prepareVideo(root, args.film, args.run));
    } else {
      const tools = join(root, "tools/tutorials");
      const receipt = await Bun.file(join(run, "gbb-video-run.json")).json();
      if (
        receipt.film !== args.film ||
        receipt.repository !== root ||
        receipt.run_directory !== run
      )
        throw new Error("VIDEO_RUN_OWNERSHIP_MISMATCH");
      await assertVideoRunWritable(root, run, args.command);
      const environment = videoEnvironment(process.env);
      environment.GBB_TUTORIAL_REPO_ROOT = root;
      environment.GBB_TUTORIAL_RUN_DIR = run;
      environment.HF_HUB_CACHE ??= join(root, ".output/tutorials/models");
      const commands: Record<string, string[]> = {
        doctor: ["bun", "--no-env-file", join(tools, "doctor.ts")],
        narrate: ["bun", "--no-env-file", join(tools, "narrate.ts"), args.voice],
        align: ["node", "align.mjs"],
        serve: ["bun", "--no-env-file", "server.ts"],
        record: [
          "node",
          join(tools, "node_modules/@argo-video/cli/bin/argo.js"),
          "record",
          args.film === "ask-every-time" ? "premium-app" : "emergency",
        ],
        assemble: ["python3", "assemble.py"],
        mix: ["python3", "mix.py"],
        check: ["bun", "--no-env-file", join(tools, "check.ts")],
        publish: ["bun", "--no-env-file", join(tools, "publish.ts"), "upload"],
        status: ["bun", "--no-env-file", join(tools, "publish.ts"), "status"],
      };
      if (args.command === "mix" && args.film !== "ask-every-time")
        throw new Error("VIDEO_MUSIC_NOT_SELECTED");
      if (args.command === "narrate" && args.voice === "premium")
        environment.ELEVENLABS_API_KEY = process.env.ELEVENLABS_API_KEY;
      if (["publish", "status"].includes(args.command))
        for (const key of ["YOUTUBE_CLIENT_ID", "YOUTUBE_CLIENT_SECRET", "YOUTUBE_REFRESH_TOKEN"])
          environment[key] = process.env[key];
      const child = Bun.spawn(commands[args.command]!, {
        cwd: run,
        env: environment,
        stdin: "ignore",
        stdout: "inherit",
        stderr: "inherit",
      });
      process.exitCode = await child.exited;
    }
  } catch (error) {
    console.error(
      error instanceof Error && /^[A-Z_]+(?::|$)/.test(error.message)
        ? error.message
        : "VIDEO_COMMAND_FAILED: inspect the local run; credentials are not logged",
    );
    process.exitCode = 1;
  }
}
