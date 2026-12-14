import { expect, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { deliveryTarget, manualStagingSource } from "../ci/delivery.ts";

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

test("manual deployment uses only the current main commit with its own successful push CI", () => {
  // Given: the latest commit has a successful push check and a configured staging environment.
  const data = evidence();
  const get = (path: string) => data[path];

  // When: a maintainer starts Deploy from main.
  const source = manualStagingSource("refs/heads/main", sha, repository, get);

  // Then: the ordinary staging checks apply and a newer main commit invalidates the selection.
  expect(source.head_sha).toBe(sha);
  expect(deliveryTarget(source, repository, get)).toBe("staging");
  data["commits/heads/main"].sha = "b".repeat(40);
  expect(deliveryTarget(source, repository, get)).toBeNull();
});

test("manual deployment rejects other refs and incomplete or unrelated push evidence", () => {
  // Given: a maintainer wants to redeploy staging without starting a release.
  const data = evidence();
  const dispatch = (ref = "refs/heads/main", commit = sha) =>
    manualStagingSource(ref, commit, repository, (path) => data[path]);

  // When: the selected ref or commit is ineligible.
  // Then: a tag, another branch or a short SHA cannot request delivery.
  for (const ref of ["refs/tags/v1.2.3", "refs/heads/topic", "refs/tags/main"])
    expect(() => dispatch(ref)).toThrow(/main/);
  expect(() => dispatch("refs/heads/main", "abc")).toThrow(/main/);

  // And: the latest push must qualify on its own, even if an older check passed.
  const query = `actions/workflows/ci.yml/runs?branch=main&event=push&head_sha=${sha}&per_page=1`;
  for (const runs of [
    [],
    [{ ...push, conclusion: null }],
    [{ ...push, conclusion: "failure" }, push],
    [{ ...push, head_sha: "b".repeat(40) }],
    [{ ...push, head_repository: { full_name: "other/repo" } }],
    [{ ...push, head_branch: "topic" }],
    [{ ...push, event: "workflow_dispatch" }],
    [{ ...push, path: release.path }],
  ]) {
    data[query] = { workflow_runs: runs };
    expect(() => dispatch()).toThrow(/push CI/);
  }
});

test("Deploy passes the authorized commit to the same jobs for manual and automatic delivery", async () => {
  // Given: the GitHub API confirms a successful main push and a stable release.
  const directory = await mkdtemp(join(tmpdir(), "gbb-delivery-"));
  try {
    const data = evidence();
    const event = join(directory, "event.json");
    const output = join(directory, "output");
    await writeFile(
      join(directory, "gh"),
      `#!${process.execPath}\nconst path = process.argv[3].slice("repos/${repository}/".length);\nconsole.log(JSON.stringify(JSON.parse(process.env.EVIDENCE)[path]));\n`,
      { mode: 0o700 },
    );
    const route = async (run?: typeof push) => {
      await writeFile(event, JSON.stringify(run ? { workflow_run: run } : {}));
      await writeFile(output, "");
      const result = Bun.spawnSync([process.execPath, join(import.meta.dir, "../ci/delivery.ts")], {
        env: {
          PATH: directory,
          GITHUB_REPOSITORY: repository,
          GITHUB_EVENT_NAME: run ? "workflow_run" : "workflow_dispatch",
          GITHUB_EVENT_PATH: event,
          GITHUB_OUTPUT: output,
          GITHUB_REF: "refs/heads/main",
          GITHUB_SHA: sha,
          EVIDENCE: JSON.stringify(data),
        },
      });
      return { exit: result.exitCode, output: await Bun.file(output).text() };
    };

    // When: an operator requests staging or the matching push completes.
    // Then: both select the same immutable source, and only release assembly selects production.
    const staging = { exit: 0, output: `target=staging\nsource_sha=${sha}\n` };
    expect(await route()).toEqual(staging);
    expect(await route(push)).toEqual(staging);
    expect(await route(release)).toEqual({
      exit: 0,
      output: `target=production\nsource_sha=${sha}\n`,
    });

    // And: rerunning a superseded dispatch fails before publishing any job outputs.
    data["commits/heads/main"].sha = "b".repeat(40);
    expect(await route()).toEqual({ exit: 1, output: "" });
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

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
