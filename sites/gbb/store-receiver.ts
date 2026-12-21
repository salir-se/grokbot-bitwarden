import { execFileSync } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";

import receiver from "../../packages/browser-receiver/package.json";
import { compareReceiverVersions, receiverSupported } from "../../packages/common/src/browser.ts";
import { packageReceiver } from "./package-receiver.ts";
import { SITE_ORIGIN } from "./src/content.ts";

export function validateStoreRelease(next: string, previous: string): string {
  if (!receiverSupported(next) || compareReceiverVersions(next, previous) <= 0) {
    throw new Error("RECEIVER_VERSION_MUST_INCREASE");
  }
  return next;
}

/** Distinguish an inherited version from the same bump independently chosen on two branches. */
export function validateReceiverChange({
  ancestor,
  base,
  head,
  merged,
}: {
  ancestor: string;
  base: string;
  head: string;
  merged: string;
}) {
  if (head !== ancestor) validateStoreRelease(head, base);
  if (merged !== (head === ancestor ? base : head))
    throw new Error("INVALID_MERGED_RECEIVER_VERSION");
}

if (import.meta.main) {
  const root = resolve(import.meta.dir, "../..");
  const git = (...args: string[]) =>
    execFileSync("git", args, {
      cwd: root,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  const [mode, from, head] = Bun.argv.slice(2);
  if (
    mode === "--check-merge" &&
    from &&
    head &&
    /^[a-f0-9]{40}$/.test(from) &&
    /^[a-f0-9]{40}$/.test(head)
  ) {
    const version = (sha: string): string =>
      JSON.parse(git("show", sha + ":packages/browser-receiver/package.json")).version;
    validateReceiverChange({
      ancestor: version(git("merge-base", from, head)),
      base: version(from),
      head: version(head),
      merged: receiver.version,
    });
  } else if (mode === "--candidate" || (mode === "--previous" && from)) {
    // The operator supplies the last uploaded version, including any pending review. A release run
    // passes --candidate instead: its publish job compares with the live store before uploading.
    if (mode === "--previous") validateStoreRelease(receiver.version, from!);
    if (git("status", "--porcelain")) throw new Error("DIRTY_RECEIVER_RELEASE");
    const sha = git("rev-parse", "HEAD");
    const candidate = await packageReceiver(sha, SITE_ORIGIN);
    const out = join(root, ".output", "store-receiver");
    await mkdir(out, { recursive: true });
    await writeFile(join(out, candidate.zipPath.split("/").at(-1)!), candidate.zip);
    await writeFile(join(out, candidate.receiptPath.split("/").at(-1)!), candidate.receipt);
  } else throw new Error("EXPECTED_PREVIOUS_RECEIVER_VERSION");
}
