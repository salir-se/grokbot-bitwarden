import { expect, test } from "bun:test";

import { deliveryTarget } from "../ci/delivery.ts";

const sha = "a".repeat(40);
const repository = "salir-se/grokbot-bitwarden";
const push = {
  head_repository: { full_name: repository },
  head_sha: sha,
  head_branch: "main",
  conclusion: "success",
  event: "push",
  path: ".github/workflows/ci.yml",
};
const release = { ...push, head_branch: "v1.2.3", path: ".github/workflows/release-assembly.yml" };
function evidence() {
  const environment = (name: string) => ({
    name,
    protection_rules: [{ type: "branch_policy" }],
    deployment_branch_policy: { custom_branch_policies: true, protected_branches: false },
  });
  return {
    "commits/heads/main": { sha },
    "commits/refs/tags/v1.2.3": { sha },
    [`compare/${sha}...main`]: { merge_base_commit: { sha } },
    [`actions/workflows/ci.yml/runs?branch=main&event=push&head_sha=${sha}&per_page=1`]: {
      workflow_runs: [push],
    },
    [`contents/package.json?ref=${sha}`]: { content: btoa('{"version":"1.2.3"}') },
    "environments?per_page=100": {
      total_count: 2,
      environments: [environment("staging"), environment("production")],
    },
  } as Record<string, any>;
}

test("only green main pushes deliver the current staging build", () => {
  // Given: staging is configured for automatic delivery.
  const data = evidence();
  const target = (run: typeof push) => deliveryTarget(run, repository, (path) => data[path]);

  // When: CI finishes on the latest main commit.
  // Then: staging is selected without a dispatch.
  expect(target(push)).toBe("staging");

  // And: pull requests, forks, failed checks and superseded commits never qualify.
  for (const change of [
    { event: "pull_request" },
    { event: "workflow_dispatch" },
    { head_branch: "hotfix/a" },
    { conclusion: "failure" },
    { head_repository: { full_name: "other/repo" } },
    { path: "other.yml" },
  ])
    expect(target({ ...push, ...change })).toBeNull();
  data["commits/heads/main"].sha = "b".repeat(40);
  expect(target(push)).toBeNull();
});

test("production follows a stable release on main through either tag path", () => {
  // Given: main has advanced since the tagged commit passed CI.
  const data = evidence();
  data["commits/heads/main"].sha = "b".repeat(40);
  const target = (run: typeof push) => deliveryTarget(run, repository, (path) => data[path]);

  // When: assembly succeeds for a pushed tag or one created by the release workflow.
  // Then: both paths qualify the same stable production release.
  expect(target(release)).toBe("production");
  expect(target({ ...release, event: "workflow_dispatch" })).toBe("production");

  // And: previews, untagged builds, missing production and bad evidence cannot publish.
  for (const head_branch of ["v1.2.3-rc.1", "v1.02.3", "main", "hotfix/x"])
    expect(target({ ...release, head_branch })).toBeNull();
  for (const path of Object.keys(data).filter(
    (key) => !key.startsWith("commits/heads") && !key.startsWith("environments"),
  )) {
    const changed = { ...data, [path]: {} };
    expect(() => deliveryTarget(release, repository, (key) => changed[key])).toThrow();
  }
  const inventory = data["environments?per_page=100"];
  inventory.environments.pop();
  inventory.total_count = 1;
  expect(target(release)).toBeNull();
  data["commits/heads/main"].sha = sha;
  inventory.environments[0].protection_rules.push({ type: "required_reviewers" });
  expect(() => target(push)).toThrow();
});
