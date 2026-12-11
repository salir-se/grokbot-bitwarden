import { expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";

const root = resolve(import.meta.dir, "../..");
const directory = join(root, ".github/workflows");
const files = readdirSync(directory).filter((file) => file.endsWith(".yml"));
const workflows = files.map((file) => {
  const text = readFileSync(join(directory, file), "utf8");
  return { file, text, parsed: Bun.YAML.parse(text) as any };
});
const steps = (job: any): any[] => job.steps ?? [];

/**
 * Jobs that hold write or deploy identity and so configure their own isolated toolchain instead of
 * the shared action. Proposal and deploy materialize only reviewed, allowlisted helpers from the
 * workflow's commit; no arbitrary repository imports or configuration run in their write steps.
 */
const ISOLATED_JOBS = new Set([
  "release.yml#policy",
  "release.yml#proposal",
  "deploy.yml#dry-run",
  "deploy.yml#promote",
]);

test("every workflow names its phase and every displayed job name is one word", () => {
  // Given: the workflow list a reader sees in the Actions tab
  // When: workflow and job display names are read
  // Then: each workflow starts with its phase so the list reads in pipeline order
  for (const { file, parsed } of workflows) {
    expect(`${file}: ${parsed.name}`).toMatch(/: (CI|Release|Deploy|Shared) · \S/);

    // And: each job has one short name, including every evaluated test-layer name
    for (const [id, job] of Object.entries<any>(parsed.jobs)) {
      const names = job.name === "${{ matrix.layer }}" ? job.strategy?.matrix?.layer : [job.name];
      expect(Array.isArray(names)).toBe(true);
      expect(names.length).toBeGreaterThan(0);
      for (const name of names) expect(`${file}#${id}: ${name}`).toMatch(/: [A-Za-z0-9]+$/);
    }
  }
});

test("checked-out jobs share one toolchain preamble instead of copy-pasted setup", () => {
  // Given: every job in every workflow
  for (const { file, parsed } of workflows) {
    for (const [id, job] of Object.entries<any>(parsed.jobs)) {
      const key = `${file}#${id}`;
      const uses = steps(job).map((step) => String(step.uses ?? ""));

      // When: the job is not one of the reviewed credential-isolated jobs
      if (ISOLATED_JOBS.has(key)) continue;

      // Then: mise, the Bun cache and the install come only from the shared action
      expect(
        `${key}: ${uses.filter((use) => /^(jdx\/mise-action|actions\/cache)@/.test(use))}`,
      ).toBe(`${key}: `);
      expect(
        `${key}: ${steps(job).filter((step) => step.run?.trim() === "bun install --frozen-lockfile").length}`,
      ).toBe(`${key}: 0`);
    }
  }
});

test("jobs holding publish identity never restore a cache", () => {
  // Given: the jobs that can publish, release or deploy
  const privileged = workflows.flatMap(({ file, parsed }) =>
    Object.entries<any>(parsed.jobs)
      .filter(([, job]) =>
        Object.entries(job.permissions ?? {}).some(
          ([scope, level]) => level === "write" && ["contents", "id-token"].includes(scope),
        ),
      )
      .map(([id, job]) => ({ key: `${file}#${id}`, job })),
  );
  expect(privileged.length).toBeGreaterThan(0);

  // When: their shared setup steps are inspected
  for (const { key, job } of privileged) {
    const setup = steps(job).find((step) => step.uses === "./.github/actions/setup-bun-workspace");

    // Then: both caches are off wherever the shared action is used
    if (setup) {
      expect(`${key}: ${setup.with?.["mise-cache"]}`).toBe(`${key}: false`);
      expect(`${key}: ${setup.with?.["bun-cache"]}`).toBe(`${key}: false`);
    }
    expect(`${key}: ${steps(job).some((step) => step.uses?.startsWith("actions/cache@"))}`).toBe(
      `${key}: false`,
    );
  }
});

test("workflow programs live in independently testable scripts", () => {
  // Given: every workflow's text
  // When: embedded interpreters are searched for
  const embedded = workflows.flatMap(({ file, text }) =>
    [...text.matchAll(/bun - [^\n]*<<'BUN'|shell: python|python3 - /g)].map(() => file),
  );

  // Then: workflow files contain no embedded Bun or Python programs
  expect(embedded).toEqual([]);
});

test("the shared setup action pins its third-party actions by commit", () => {
  // Given: the composite action every checked-out job uses
  const action = Bun.YAML.parse(
    readFileSync(join(root, ".github/actions/setup-bun-workspace/action.yml"), "utf8"),
  ) as any;

  // When: its external actions are listed
  const uses = action.runs.steps.map((step: any) => step.uses).filter(Boolean);

  // Then: each is pinned to a full commit SHA and the install keeps the frozen lockfile
  for (const use of uses) expect(use).toMatch(/@[0-9a-f]{40}$/);
  expect(action.runs.steps.at(-1).run).toBe("bun install --frozen-lockfile");
});

test("pull requests that change any checked Markdown run the Docs lane", () => {
  // Given: the path filter that decides which CI lanes a pull request needs
  const ci = workflows.find(({ file }) => file === "ci.yml")!.parsed;
  const filterStep = steps(ci.jobs.changes).find((step) => step.id === "filter");
  const docsPatterns = (Bun.YAML.parse(filterStep.with.filters) as { docs: string[] }).docs;
  const matchesDocs = (path: string) =>
    docsPatterns.some((pattern) => new Bun.Glob(pattern).match(path));

  // When: a pull request changes only documentation the docs check reads, or its tooling
  const docsOnlyChanges = [
    "README.md",
    "AGENTS.md",
    "CONTRIBUTING.md",
    "docs/adr/README.md",
    "packages/ap-relay/README.md",
    "plugins/grok-bitwarden/README.md",
    "schemas/README.md",
    "sites/gbb/README.md",
    "tools/release-please/README.md",
    ".github/pull_request_template.md",
    "scripts/check-docs-links.ts",
    "scripts/generate-spec.ts",
  ];

  // Then: every one of those changes selects the Docs lane instead of skipping all lanes
  for (const path of docsOnlyChanges) expect(`${path}: ${matchesDocs(path)}`).toBe(`${path}: true`);

  // And: ordinary source changes do not trigger it
  expect(matchesDocs("packages/ap-relay/src/index.ts")).toBe(false);
});

test("every tracked file that a CI gate reads selects the code lanes", () => {
  // Given: the path filter and every file the repository tracks
  const ci = workflows.find(({ file }) => file === "ci.yml")!.parsed;
  const filterStep = steps(ci.jobs.changes).find((step) => step.id === "filter");
  const filters = Bun.YAML.parse(filterStep.with.filters) as { docs: string[]; code: string[] };
  const matches = (patterns: string[], path: string) =>
    patterns.some((pattern) => new Bun.Glob(pattern).match(path));
  const tracked = Bun.spawnSync(["git", "ls-files"], { cwd: root })
    .stdout.toString()
    .trim()
    .split("\n");
  // Files no CI lane reads: agent skill content Bun ignores, review routing, the Dependabot
  // schedule, issue-template routing config, local MCP client settings, and license/notice texts.
  const ungated = [
    ".agents/**",
    ".github/CODEOWNERS",
    ".github/ISSUE_TEMPLATE/config.yml",
    ".github/dependabot.yml",
    ".mcp.json",
    "LICENSE",
    "NOTICE",
  ];

  // When: a pull request changes one of them alone
  const skipped = tracked.filter(
    (path) =>
      !matches(ungated, path) && !matches(filters.code, path) && !matches(filters.docs, path),
  );

  // Then: it runs the lanes that check it instead of skipping every lane
  expect(skipped).toEqual([]);
  // And: the install site and its Worker in particular run the full test lanes
  for (const path of [
    "sites/gbb/src/InstallPage.tsx",
    "sites/gbb/src/worker.ts",
    "sites/gbb/build.ts",
    "tools/tutorials/recipes/ask-every-time/scenes.json",
    "docs/tutorials/assets/audio/salir-instrumental-v1/salir-instrumental-v1.flac",
  ])
    expect(`${path}: ${matches(filters.code, path)}`).toBe(`${path}: true`);
});

test("React and its renderer stay together in automated dependency updates", () => {
  // Given: React and React DOM require identical runtime versions to render the install page.
  const config = Bun.YAML.parse(readFileSync(join(root, ".github/dependabot.yml"), "utf8")) as any;
  const update = config.updates.find((entry: any) => entry["package-ecosystem"] === "bun");

  // When: Dependabot's package groups are inspected.
  const packages = ["react", "react-dom", "@types/react", "@types/react-dom"];
  const paired = Object.values<any>(update.groups ?? {}).some((group) =>
    packages.every((name) => group.patterns?.includes(name)),
  );

  // Then: the renderer and both type declarations arrive in the same reviewable PR.
  expect(paired).toBe(true);
});
