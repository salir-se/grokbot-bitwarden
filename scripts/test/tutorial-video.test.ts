import { afterEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  assertVideoRunWritable,
  parseVideoArguments,
  prepareVideo,
  requireExternalApproval,
  resolveVideoRun,
  videoEnvironment,
} from "../tutorial-video.ts";

const scratch: string[] = [];
afterEach(async () => {
  await Promise.all(scratch.splice(0).map((path) => rm(path, { recursive: true, force: true })));
});

describe("GBB-owned video production", () => {
  test("requires an explicit film and isolated run, with local narration by default", () => {
    // Given: an operator prepares a GBB tutorial without selecting a paid service.
    const args = parseVideoArguments([
      "prepare",
      "ask-every-time",
      "--run",
      ".output/tutorials/test",
    ]);

    // When: the command is resolved.
    expect(args.voice).toBe("local");
    expect(args.film).toBe("ask-every-time");

    // Then: misspelled actions and accidental implicit output directories are rejected.
    for (const input of [
      [],
      ["prepare"],
      ["delete", "ask-every-time", "--run", "x"],
      ["prepare", "other", "--run", "x"],
      ["prepare", "ask-every-time"],
      ["prepare", "ask-every-time", "--run", "x", "--voice", "other"],
    ]) {
      expect(() => parseVideoArguments(input)).toThrow();
    }
  });

  test("refuses paid generation and publishing without separate explicit approval", () => {
    // Given: ordinary local review commands have no external authorization.
    expect(() => requireExternalApproval("narrate", "local", false)).not.toThrow();

    // When: the operator selects paid narration or publication.
    expect(() => requireExternalApproval("narrate", "premium", false)).toThrow("APPROVAL_REQUIRED");
    expect(() => requireExternalApproval("publish", "local", false)).toThrow("APPROVAL_REQUIRED");

    // Then: only the explicit opt-in permits those actions.
    expect(() => requireExternalApproval("narrate", "premium", true)).not.toThrow();
    expect(() => requireExternalApproval("publish", "local", true)).not.toThrow();
  });

  test("keeps production output inside GBB and refuses symlink escapes", async () => {
    // Given: a checkout with a sibling directory and an escaped output symlink.
    const root = await mkdtemp(join(tmpdir(), "gbb-video-test-"));
    scratch.push(root);
    await mkdir(join(root, ".output/tutorials"), { recursive: true });
    await mkdir(join(root, "outside"));
    await symlink(join(root, "outside"), join(root, ".output/tutorials/escape"));

    // When: run destinations are checked before any production writes.
    expect(await resolveVideoRun(root, ".output/tutorials/new")).toBe(
      join(root, ".output/tutorials/new"),
    );

    // Then: parent traversal, output-root replacement and symlink traversal fail closed.
    for (const value of [
      "outside",
      ".output/tutorials",
      ".output/tutorials/../../outside",
      ".output/tutorials/escape/run",
    ])
      await expect(resolveVideoRun(root, value)).rejects.toThrow("UNSAFE_VIDEO_RUN");
  });

  test("stages recipes from this checkout and never overwrites an existing run", async () => {
    // Given: a tiny GBB recipe and independently installed local video tools.
    const root = await mkdtemp(join(tmpdir(), "gbb-video-stage-"));
    scratch.push(root);
    const tools = join(root, "tools/tutorials");
    await mkdir(join(tools, "recipes/shared"), { recursive: true });
    await mkdir(join(tools, "recipes/ask-every-time"), { recursive: true });
    await mkdir(join(tools, "node_modules"));
    await writeFile(join(tools, "recipes/shared/shared.txt"), "shared");
    await writeFile(join(tools, "recipes/ask-every-time/scenes.json"), "[]");

    // When: a fresh run is prepared.
    const run = await prepareVideo(root, "ask-every-time", ".output/tutorials/review");

    // Then: the sources and ownership receipt exist without any Salir checkout dependency.
    expect(await readFile(join(run, "shared.txt"), "utf8")).toBe("shared");
    expect(JSON.parse(await readFile(join(run, "gbb-video-run.json"), "utf8")).film).toBe(
      "ask-every-time",
    );
    await expect(prepareVideo(root, "ask-every-time", ".output/tutorials/review")).rejects.toThrow(
      "VIDEO_RUN_EXISTS",
    );
  });

  test("rejects generated-file symlinks and freezes reviewed media", async () => {
    // Given: an owned run with an output link that points outside the run.
    const root = await mkdtemp(join(tmpdir(), "gbb-video-guard-"));
    scratch.push(root);
    const run = join(root, ".output/tutorials/review");
    await mkdir(run, { recursive: true });
    await mkdir(join(root, "outside"));
    await symlink(join(root, "outside"), join(run, "audio"));

    // When: a stage is about to write output.
    await expect(assertVideoRunWritable(root, run, "narrate")).rejects.toThrow(
      "VIDEO_OUTPUT_SYMLINK",
    );
    await rm(join(run, "audio"));
    await writeFile(join(run, "release.json"), JSON.stringify({ approved: true }));

    // Then: approved media cannot be overwritten by ordinary production commands.
    for (const command of ["narrate", "align", "record", "assemble", "mix"])
      await expect(assertVideoRunWritable(root, run, command)).rejects.toThrow(
        "VIDEO_APPROVED_RUN_FROZEN",
      );
    await expect(assertVideoRunWritable(root, run, "status")).resolves.toBeUndefined();
  });

  test("recording processes cannot inherit operator credentials", () => {
    // Given: the parent shell has unrelated infrastructure and provider secrets.
    const environment = videoEnvironment({
      PATH: "/bin",
      HOME: "/home/example",
      TMPDIR: "/scratch",
      ELEVENLABS_API_KEY: "private",
      CLOUDFLARE_API_TOKEN: "private",
    });

    // When: the local recording environment is constructed.
    expect(environment.PATH).toBe("/bin");
    expect(environment.TMPDIR).toBe("/scratch");

    // Then: only the explicit toolchain and local test settings survive.
    expect(environment.ELEVENLABS_API_KEY).toBeUndefined();
    expect(environment.CLOUDFLARE_API_TOKEN).toBeUndefined();
    expect(environment.APP_ENV).toBe("local");
  });
});
