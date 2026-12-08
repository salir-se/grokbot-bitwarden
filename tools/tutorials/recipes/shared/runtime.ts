import { readFileSync, realpathSync } from "node:fs";
import { isAbsolute, join, relative, resolve } from "node:path";
import { pathToFileURL } from "node:url";

// A recipe only runs in a prepared output directory, never in the tracked archive.
export function runDirectory(): string {
  const root = process.env.GBB_TUTORIAL_RUN_DIR;
  const repo = process.env.GBB_TUTORIAL_REPO_ROOT;
  if (!root || !repo) throw new Error("VIDEO_RUN_ENV_REQUIRED");
  const run = realpathSync(root);
  if (!run.startsWith(join(realpathSync(repo), ".output/tutorials") + "/"))
    throw new Error("UNSAFE_VIDEO_RUN");
  const receipt = JSON.parse(readFileSync(join(run, "gbb-video-run.json"), "utf8"));
  if (receipt.run_directory !== run || receipt.repository !== realpathSync(repo))
    throw new Error("VIDEO_RUN_OWNERSHIP_MISMATCH");
  return run;
}

export function repoFile(file: string): string {
  runDirectory();
  const repo = realpathSync(process.env.GBB_TUTORIAL_REPO_ROOT!);
  const resolved = resolve(repo, file);
  const rel = relative(repo, resolved);
  if (rel.startsWith("..") || isAbsolute(rel)) throw new Error("VIDEO_REPO_PATH_INVALID");
  return pathToFileURL(resolved).href;
}
