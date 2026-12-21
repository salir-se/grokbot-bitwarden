import { expect, test } from "bun:test";
import { join, resolve } from "node:path";

const root = resolve(import.meta.dir, "../..");
const read = async (file: string) =>
  Bun.YAML.parse(await Bun.file(join(root, ".github/workflows", file)).text()) as any;

const text = await Bun.file(join(root, ".github/workflows/release-tag.yml")).text();
const workflow = Bun.YAML.parse(text) as any;
const steps = (job: string): any[] => workflow.jobs[job]?.steps ?? [];
const runs = (job: string) =>
  steps(job)
    .map((step) => String(step.run ?? ""))
    .join("\n");

test("release tags are created only by a manual dispatch with ref, version and dry-run inputs", () => {
  // Given: the release tag workflow
  // When: its name and triggers are read
  // Then: it sits first in the release phase and only a person can start it
  expect(workflow.name).toBe("Release · 0 Create tag");
  expect(Object.keys(workflow.on)).toEqual(["workflow_dispatch"]);

  // And: the dispatch asks for the source, an optional version and a dry-run switch
  const inputs = workflow.on.workflow_dispatch.inputs;
  expect(inputs.ref).toMatchObject({ type: "string", default: "main" });
  expect(inputs.version).toMatchObject({ type: "string", required: false });
  expect(inputs.dry_run).toMatchObject({ type: "boolean", default: false });

  // And: two tag runs never race, and a running one is never cancelled halfway
  expect(workflow.concurrency).toEqual({ group: "release-tag", "cancel-in-progress": false });
});

test("only the tag job may write repository contents", () => {
  // Given: the workflow default and every job's permissions
  expect(workflow.permissions).toEqual({ contents: "read" });

  // When: the jobs are listed with their scopes
  const scopes = Object.fromEntries(
    Object.entries<any>(workflow.jobs).map(([id, job]) => [id, job.permissions]),
  );

  // Then: validation reads code and checks, tagging writes contents, marking the candidate edits
  // one pull request's labels, and assembly only dispatches workflows
  expect(scopes).toEqual({
    validate: { contents: "read", checks: "read" },
    tag: { contents: "write" },
    "mark-candidate": { "pull-requests": "write" },
    assemble: { contents: "read", actions: "write" },
  });

  // And: every job has a time limit
  for (const [id, job] of Object.entries<any>(workflow.jobs))
    expect(`${id}: ${typeof job["timeout-minutes"]}`).toBe(`${id}: number`);
});

test("every action in every workflow is pinned to a full commit SHA", async () => {
  // Given: every workflow file
  for (const file of [...new Bun.Glob("*.yml").scanSync(join(root, ".github/workflows"))]) {
    const parsed = await read(file);

    // When: external actions are collected from all jobs
    const uses = Object.values<any>(parsed.jobs)
      .flatMap((job) => job.steps ?? [])
      .map((step: any) => String(step.uses ?? ""))
      .filter((use) => use && !use.startsWith("./"));

    // Then: each is pinned by commit, not by a movable tag
    for (const use of uses) expect(`${file}: ${use}`).toMatch(/@[0-9a-f]{40}$/);
  }
});

test("validation runs the policy from main's own checkout and requires green CI for the commit", async () => {
  // Given: the read-only validate job
  const job = workflow.jobs.validate;
  const checkout = steps("validate").find((step) => step.uses?.startsWith("actions/checkout@"));

  // When: its checkout and commands are inspected
  // Then: the policy code is main's, with full history and tags, and no stored credentials
  expect(job.if).toBe("github.ref == 'refs/heads/main'");
  expect(checkout.with).toEqual({
    ref: "${{ github.sha }}",
    "fetch-depth": 0,
    "persist-credentials": false,
  });
  expect(runs("validate")).toContain('bun scripts/release-tag-policy.ts --ref "$REF"');

  // And: the commit must have a successful combined CI result before it can be tagged
  expect(runs("validate")).toContain("check-runs");
  const ci = await read("ci.yml");
  const check = steps("validate").find((step) => step.env?.CHECK);
  expect(ci.jobs["code-check"].name).toBe("Gate");
  expect(check?.env.CHECK).toBe(ci.jobs["code-check"].name);

  // And: a partial pull request gate or an older gate omitting Docs cannot qualify a release.
  expect(check?.env.DOCS_CHECK).toBe(ci.jobs["docs-check"].name);
  expect(ci.jobs["pyramid-tests"].strategy.matrix.layer).toContain(check?.env.BROWSER_CHECK);
  expect(check?.run).toContain('for required in "$CHECK" "$DOCS_CHECK" "$BROWSER_CHECK"');
  expect(check?.run).toContain('check_name="$required"');

  // And: the validated SHA, version and tag are handed on
  expect(Object.keys(job.outputs).sort()).toEqual(["prerelease", "sha", "tag", "version"]);
});

test("dispatch inputs reach shell commands only through environment variables", () => {
  // Given: every run block in the workflow
  const blocks = Object.keys(workflow.jobs).map(runs).join("\n");

  // When: expression interpolation inside commands is searched for
  // Then: none exists, so a crafted input cannot become shell code
  expect(blocks).not.toContain("${{");
});

test("the tag job creates an annotated tag on the validated SHA unless this is a dry run", () => {
  // Given: the only job holding contents: write
  const job = workflow.jobs.tag;

  // When: its gating and commands are inspected
  // Then: it waits for validation, is skipped on a dry run and never checks out repository code
  expect(job.needs).toBe("validate");
  expect(job.if).toBe("${{ !inputs.dry_run }}");
  expect(steps("tag").some((step) => String(step.uses ?? "").startsWith("actions/checkout@"))).toBe(
    false,
  );

  // And: it re-checks that the tag is still absent, then writes the tag object and its ref
  const commands = runs("tag");
  const recheck = commands.indexOf('git/ref/tags/$TAG"');
  const object = commands.indexOf("git/tags");
  const ref = commands.indexOf("git/refs");
  expect(recheck).toBeGreaterThanOrEqual(0);
  expect(recheck).toBeLessThan(object);
  expect(object).toBeLessThan(ref);
  expect(JSON.stringify(steps("tag"))).toContain("needs.validate.outputs.sha");
});

test("the release build, npm staging and Chrome Web Store delivery are dispatched on the new tag", async () => {
  // Given: the job that hands the new tag to the release build, npm and the Chrome Web Store
  const job = workflow.jobs.assemble;

  // When: its command is inspected
  // Then: it runs after tagging and dispatches Release · 2a, 2b and 2c at the tag itself,
  // because a tag made with the workflow token starts no push-triggered workflow
  expect(job.needs).toEqual(["validate", "tag"]);
  expect(runs("assemble")).toContain('gh workflow run release-assembly.yml --ref "$TAG"');
  expect(runs("assemble")).toContain('gh workflow run npm-release.yml --ref "$TAG" -f tag="$TAG"');
  expect(runs("assemble")).toContain('gh workflow run webstore-release.yml --ref "$TAG"');

  // And: Release · 2a still runs on tag pushes and keeps its drafts marked as prereleases
  const assembly = await read("release-assembly.yml");
  expect(assembly.on.push.tags).toEqual(["v*"]);
  expect(assembly.on.workflow_dispatch).toBeDefined();
  const draft = assembly.jobs.assemble.steps.find((step: any) => step.id === "draft");
  expect(draft.run).toContain("--draft");
  expect(draft.run).toContain("--prerelease");
});

test("hotfix branches get the same CI result that tagging requires", async () => {
  // Given: the CI workflow
  const ci = await read("ci.yml");

  // When: its triggers are read
  // Then: pushes and pull requests on hotfix/* branches run every lane
  expect(ci.on.push.branches).toContain("hotfix/*");
  expect(ci.on.pull_request.branches).toContain("hotfix/*");
});

test("after tagging, the merged candidate PR for that version is marked tagged", () => {
  // Given: the job that runs once the tag exists
  const job = workflow.jobs["mark-candidate"];
  const script = runs("mark-candidate");

  // When: its dependencies and commands are read
  // Then: it runs only after a real tag, and never checks out or runs repository code
  expect(job.needs).toEqual(["validate", "tag"]);
  expect(steps("mark-candidate").some((step) => step.uses)).toBe(false);

  // And: it picks only merged candidate PRs still pending whose title names this exact version
  expect(script).toContain("autorelease: pending");
  expect(script).toContain('endswith(\\" release \\" + \\$ENV.VERSION)');
  expect(script).toContain(".merged_at != null");

  // And: it swaps pending for tagged, which lets release-please propose the next candidate
  expect(script).toContain("autorelease: tagged");
  expect(script).toMatch(/-X DELETE .*labels\/autorelease:%20pending/);
});
