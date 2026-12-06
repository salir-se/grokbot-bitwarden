export const RELEASE_SCHEMA =
  "https://raw.githubusercontent.com/googleapis/release-please/v17.12.0/schemas/config.json";
export const CANDIDATE_PATTERN = /^0\.1\.0-rc\.([1-9][0-9]*)$/;
export type ReleasePolicyResult =
  | { ok: true; candidate: string }
  | {
      ok: false;
      reason: "CONFIG_POLICY" | "MANIFEST_POLICY" | "OVERRIDE_FORBIDDEN" | "INPUT_INVALID";
    };
const record = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);
const keys = (value: Record<string, unknown>, expected: string[]) =>
  Object.keys(value).length === expected.length &&
  expected.every((key) => Object.hasOwn(value, key));
const expected = {
  $schema: RELEASE_SCHEMA,
  "release-type": "node",
  "bump-minor-pre-major": true,
  "bump-patch-for-minor-pre-major": true,
  "include-component-in-tag": false,
  versioning: "prerelease",
  prerelease: true,
  draft: true,
  "draft-pull-request": true,
};
const packagePolicy = {
  "package-name": "grokbot-bitwarden",
  "changelog-path": "CHANGELOG.md",
  "prerelease-type": "rc",
  "initial-version": "0.1.0-rc.1",
};

/** Human/config/metadata overrides are rejected; only the workflow may freeze the computed proposal version. */
export function evaluateReleasePolicy(
  config: unknown,
  manifest: unknown,
  messages: unknown,
): ReleasePolicyResult {
  if (
    !record(config) ||
    !keys(config, [...Object.keys(expected), "packages"]) ||
    !Object.entries(expected).every(([key, value]) => config[key] === value) ||
    !record(config.packages) ||
    !keys(config.packages, ["."]) ||
    !record(config.packages["."]) ||
    !keys(config.packages["."], Object.keys(packagePolicy)) ||
    !Object.entries(packagePolicy).every(
      ([key, value]) =>
        (config.packages as Record<string, Record<string, unknown>>)["."]![key] === value,
    )
  )
    return { ok: false, reason: "CONFIG_POLICY" };
  if (!record(manifest) || Object.keys(manifest).some((key) => key !== "."))
    return { ok: false, reason: "MANIFEST_POLICY" };
  let next = 1;
  if (Object.hasOwn(manifest, ".")) {
    const previous = manifest["."];
    const match = typeof previous === "string" && CANDIDATE_PATTERN.exec(previous);
    const counter = match && Number(match[1]);
    if (!counter || !Number.isSafeInteger(counter) || counter >= Number.MAX_SAFE_INTEGER)
      return { ok: false, reason: "MANIFEST_POLICY" };
    next = counter + 1;
  }
  if (!Array.isArray(messages) || messages.some((message) => typeof message !== "string"))
    return { ok: false, reason: "INPUT_INVALID" };
  if (messages.some((message) => /^[\t ]*release-as(?:[\t ]*:|[\t ]+#)/im.test(message)))
    return { ok: false, reason: "OVERRIDE_FORBIDDEN" };
  return { ok: true, candidate: `0.1.0-rc.${next}` };
}
import { appendFile } from "node:fs/promises";

/** Read only merged-main metadata that the upstream parser can use to replace commit messages. */
export async function mergedOverrideMessages(
  repository: string,
  token: string,
  commits: Set<string>,
  request: (input: string, init?: RequestInit) => Promise<Response> = fetch,
): Promise<string[]> {
  if (!/^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9_.-]{1,100}$/.test(repository) || !token)
    throw new Error("REMOTE_INPUT");
  const messages: string[] = [];
  for (let page = 1; page <= 100; page++) {
    const response = await request(
      `https://api.github.com/repos/${repository}/pulls?state=closed&per_page=100&page=${page}`,
      {
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: "application/vnd.github+json",
          "X-GitHub-Api-Version": "2022-11-28",
        },
        signal: AbortSignal.timeout(30_000),
        redirect: "error",
      },
    );
    if (!response.ok) throw new Error("REMOTE_INPUT");
    const items: unknown = await response.json();
    if (!Array.isArray(items) || items.length > 100) throw new Error("REMOTE_INPUT");
    for (const item of items) {
      if (
        !record(item) ||
        !record(item.base) ||
        typeof item.base.ref !== "string" ||
        !(item.merged_at === null || typeof item.merged_at === "string") ||
        !(item.body === null || typeof item.body === "string")
      )
        throw new Error("REMOTE_INPUT");
      if (!item.merged_at || item.base.ref !== "main") continue;
      if (
        typeof item.merge_commit_sha !== "string" ||
        !/^[0-9a-f]{40}$/.test(item.merge_commit_sha)
      )
        throw new Error("REMOTE_INPUT");
      if (!commits.has(item.merge_commit_sha)) continue;
      const override = ((item.body ?? "").split("BEGIN_COMMIT_OVERRIDE")[1] ?? "")
        .split("END_COMMIT_OVERRIDE")[0]!
        .trim();
      if (override) messages.push(override);
    }
    if (items.length < 100) return messages;
  }
  throw new Error("REMOTE_INPUT"); // Refuse to silently truncate metadata qualification.
}

async function git(args: string[]) {
  const child = Bun.spawn(["git", "--no-replace-objects", ...args], {
    stdout: "pipe",
    stderr: "pipe",
    timeout: 60_000,
  });
  const [out, , code] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).arrayBuffer(),
    child.exited,
  ]);
  if (code !== 0 || child.signalCode) throw new Error("GIT_INPUT");
  return out;
}

if (import.meta.main) {
  try {
    if (process.argv.length > 3 || (process.argv[2] && process.argv[2] !== "--github"))
      throw new Error("INPUT");
    const config = await Bun.file(".release-please-config.json").json();
    const manifest = await Bun.file(".release-please-manifest.json").json();
    if ((await git(["rev-parse", "--is-shallow-repository"])).trim() !== "false")
      throw new Error("GIT_INPUT");
    const messages = (await git(["log", "--format=%B%x00", "HEAD"])).split("\0");
    if (process.argv[2] === "--github") {
      const commits = new Set((await git(["rev-list", "HEAD"])).trim().split("\n"));
      messages.push(
        ...(await mergedOverrideMessages(
          process.env.GITHUB_REPOSITORY ?? "",
          process.env.GITHUB_TOKEN ?? "",
          commits,
        )),
      );
    }
    const result = evaluateReleasePolicy(config, manifest, messages);
    if (!result.ok) throw new Error("POLICY");
    if (process.env.GITHUB_OUTPUT)
      await appendFile(process.env.GITHUB_OUTPUT, `candidate=${result.candidate}\n`);
    console.log(`release-policy: CLEAN (${result.candidate})`);
  } catch {
    console.error("release-policy: ERROR");
    process.exitCode = 1;
  }
}
