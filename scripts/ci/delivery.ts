/** Route completed builds using the policy on main, without fetching or executing their code. */
import { execFileSync } from "node:child_process";
import { appendFileSync, readFileSync } from "node:fs";

import { parseVersion } from "../release-tag-policy.ts";

interface Run {
  head_repository: { full_name: string };
  head_sha: string;
  head_branch: string;
  conclusion: string;
  event: string;
  path: string;
}

export function deliveryTarget(run: Run, repository: string, get: (path: string) => any) {
  const sha = run.head_sha;
  const ref = run.head_branch;
  if (
    run.head_repository?.full_name !== repository ||
    run.conclusion !== "success" ||
    !/^[a-f0-9]{40}$/.test(sha) ||
    !ref
  )
    return null;

  let target: "staging" | "production";
  if (run.path === ".github/workflows/ci.yml") {
    if (run.event !== "push" || ref !== "main" || get("commits/heads/main").sha !== sha)
      return null;
    target = "staging";
  } else if (run.path === ".github/workflows/release-assembly.yml") {
    // Release · 0 starts assembly at its new tag because its GitHub token cannot trigger a push run.
    if (
      !["push", "workflow_dispatch"].includes(run.event) ||
      !ref.startsWith("v") ||
      parseVersion(ref.slice(1))?.prerelease.length !== 0
    )
      return null;
    if (
      get(`commits/refs/tags/${ref}`).sha !== sha ||
      get(`compare/${sha}...main`).merge_base_commit?.sha !== sha
    )
      throw Error("The release tag must resolve to the assembled commit on main.");
    const ci = get(
      `actions/workflows/ci.yml/runs?branch=main&event=push&head_sha=${sha}&per_page=1`,
    ).workflow_runs?.[0];
    if (
      ci?.head_sha !== sha ||
      ci.head_branch !== "main" ||
      ci.event !== "push" ||
      ci.head_repository?.full_name !== repository ||
      ci.conclusion !== "success"
    )
      throw Error("The tagged commit needs successful push CI on main.");
    const manifest = get(`contents/package.json?ref=${sha}`);
    if ("v" + JSON.parse(Buffer.from(manifest.content, "base64").toString()).version !== ref)
      throw Error("Tag and package version disagree.");
    target = "production";
  } else return null;

  // Never let an environment reference silently create an unprovisioned target.
  const inventory = get("environments?per_page=100");
  if (
    !Array.isArray(inventory.environments) ||
    inventory.total_count !== inventory.environments.length
  )
    throw Error("Incomplete environment inventory.");
  const env = inventory.environments.find((entry: { name: string }) => entry.name === target);
  if (!env && target === "production") return null;
  if (
    env?.deployment_branch_policy?.custom_branch_policies !== true ||
    env.deployment_branch_policy.protected_branches !== false ||
    env.protection_rules?.length !== 1 ||
    env.protection_rules[0].type !== "branch_policy"
  )
    throw Error("Automatic delivery requires a branch policy with no additional approval gates.");
  return target;
}

if (import.meta.main) {
  const { GITHUB_EVENT_PATH, GITHUB_REPOSITORY, GITHUB_OUTPUT } = process.env;
  if (!GITHUB_EVENT_PATH || !GITHUB_REPOSITORY || !GITHUB_OUTPUT)
    throw Error("Missing workflow context.");
  const run = JSON.parse(readFileSync(GITHUB_EVENT_PATH, "utf8")).workflow_run;
  const target = deliveryTarget(run, GITHUB_REPOSITORY, (path) =>
    JSON.parse(
      execFileSync("gh", ["api", `repos/${GITHUB_REPOSITORY}/${path}`], {
        encoding: "utf8",
        timeout: 30000,
      }),
    ),
  );
  if (target) appendFileSync(GITHUB_OUTPUT, `target=${target}\n`);
  else console.log("Skipping delivery. This run has no eligible provisioned target.");
}
