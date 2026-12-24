import { expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";

import { DOCKER_VAULTWARDEN_IMAGE } from "../docker-vault-journey.ts";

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

test("the release gate accepts only successful required lanes or intentional path skips", () => {
  // Given: path selection permits skipping unrelated work only on pull requests.
  const gate = workflows.find(({ file }) => file === "ci.yml")!.parsed.jobs["code-check"];
  const decision = steps(gate).find((step) => step.env?.PATHS_RESULT);
  expect(gate.if).toBe("always()");
  for (const [lane, path] of [
    ["CODE", "code"],
    ["DOCS", "docs"],
  ]) {
    expect(gate.env[`${lane}_EXPECTED`]).toBe(
      "${{ github.event_name == 'pull_request' && needs.changes.outputs." +
        path +
        " == 'false' && 'skipped' || 'success' }}",
    );
  }
  expect(decision.env).toEqual({
    PATHS_RESULT: "${{ needs.changes.result }}",
    DOCS_RESULT: "${{ needs.docs-check.result }}",
    QUALITY_RESULT: "${{ needs.quality-check.result }}",
    FORMS_RESULT: "${{ needs.forms-check.result }}",
    TEST_RESULT: "${{ needs.pyramid-tests.result }}",
    MUTATIONS_RESULT: "${{ needs.mutations.result }}",
  });

  // When: the same decision runs with the actual outcomes of each selected lane.
  const accepts = (overrides: Record<string, string>) =>
    Bun.spawnSync(["bash", "-e", "-c", decision.run], {
      env: {
        PATHS_RESULT: "success",
        DOCS_EXPECTED: "success",
        CODE_EXPECTED: "success",
        DOCS_RESULT: "success",
        QUALITY_RESULT: "success",
        FORMS_RESULT: "success",
        FULL_EXPECTED: "success",
        TEST_RESULT: "success",
        MUTATIONS_EXPECTED: "success",
        MUTATIONS_RESULT: "success",
        ...overrides,
      },
    }).exitCode === 0;

  // Then: a missing, failed or cancelled check never qualifies a release.
  expect(accepts({})).toBe(true);
  for (const key of Object.keys(decision.env)) {
    for (const result of ["skipped", "failure", "cancelled", ""]) {
      expect(accepts({ [key]: result })).toBe(false);
    }
  }

  // And: code-only and docs-only reviews can finish without collecting unrelated coverage.
  expect(accepts({ DOCS_EXPECTED: "skipped", DOCS_RESULT: "skipped" })).toBe(true);
  const routine = {
    FULL_EXPECTED: "skipped",
    TEST_RESULT: "skipped",
    MUTATIONS_EXPECTED: "skipped",
    MUTATIONS_RESULT: "skipped",
  };
  expect(accepts({ ...routine, MUTATIONS_RESULT: "success" })).toBe(false);
  expect(accepts({ MUTATIONS_EXPECTED: "skipped", MUTATIONS_RESULT: "skipped" })).toBe(true);
  expect(accepts(routine)).toBe(true);
  expect(accepts({ ...routine, QUALITY_RESULT: "failure" })).toBe(false);
  expect(accepts({ ...routine, TEST_RESULT: "cancelled" })).toBe(false);
  expect(accepts({ ...routine, FORMS_RESULT: "failure" })).toBe(false);
  const docsOnly = {
    ...routine,
    CODE_EXPECTED: "skipped",
    QUALITY_RESULT: "skipped",
    FORMS_RESULT: "skipped",
  };
  expect(accepts(docsOnly)).toBe(true);
  expect(accepts({ ...docsOnly, DOCS_RESULT: "failure" })).toBe(false);
  for (const step of steps(gate).filter(
    (entry) =>
      entry.uses?.startsWith("actions/download-artifact@") ||
      entry.run?.includes("bun scripts/test-coverage.ts"),
  ))
    expect(step.if).toBe("env.FULL_EXPECTED == 'success'");
});

test("CI and release verification require both disposable vault journeys on fresh runners", () => {
  // Given: the private driver and hosted transport use the same pinned Docker fixtures.
  const compose = Bun.YAML.parse(
    readFileSync(join(root, "infra/compose.local.yaml"), "utf8"),
  ) as any;
  expect(compose.services.vaultwarden.image).toBe(DOCKER_VAULTWARDEN_IMAGE);

  // When: the pre-tag matrix, scheduled E2E and shared release checks run.
  for (const [file, job] of [
    ["ci.yml", "pyramid-tests"],
    ["e2e.yml", "e2e"],
    ["verify-source.yml", "verify"],
  ] as const) {
    const lane = steps(workflows.find((entry) => entry.file === file)!.parsed.jobs[job]);
    const condition = file === "ci.yml" ? "matrix.layer == 'browser'" : undefined;
    const chrome = lane.findIndex(
      (step) => step.run === "bun scripts/ci/provision-docker-chromium.ts" && step.if === condition,
    );
    const vault = lane.findIndex(
      (step) =>
        step.run?.includes(
          "docker compose -f infra/compose.local.yaml " +
            (file === "ci.yml" ? "pull vaultwarden" : "up -d --wait"),
        ) && step.if === condition,
    );

    const keycloak = lane.findIndex(
      (step) => step.run === "bun scripts/ci/provision-keycloak.ts" && step.if === condition,
    );
    // Then: the lane provisions all three images and either journey can block release.
    expect(chrome).toBeGreaterThanOrEqual(0);
    expect(vault).toBeGreaterThanOrEqual(0);
    expect(keycloak).toBeGreaterThanOrEqual(0);
    expect(lane[keycloak]["continue-on-error"]).toBeUndefined();
    for (const command of ["bun run test:docker-oidc", "bun run test:docker-vault"]) {
      const index = lane.findIndex((step) => step.run === command);
      expect(index).toBeGreaterThan(Math.max(chrome, vault, keycloak));
      expect(lane[index].if).toBe(condition);
      expect(lane[index]["continue-on-error"]).toBeUndefined();
    }
  }
});

test("the deployed journey has its own pinned browser and disposable vault on a fresh runner", () => {
  // Given: deployment smoke runs on a separate runner with no images from verification.
  const smoke = workflows.find(({ file }) => file === "deploy.yml")!.parsed.jobs.smoke;
  const lane = steps(smoke);

  // When: the hosted journey starts against the live staging receiver.
  const journey = lane.findIndex((step) => step.run === "bun run test:docker-hosted");

  // Then: both images are available before the runner attempts an offline container launch.
  for (const command of [
    "bun scripts/ci/provision-docker-chromium.ts",
    "docker compose -f infra/compose.local.yaml pull vaultwarden",
  ]) {
    const setup = lane.findIndex((step) => step.run === command && !step.if);
    expect(setup).toBeGreaterThanOrEqual(0);
    expect(setup).toBeLessThan(journey);
  }
  // And: a failed sign-in fails the workflow without access to deployment credentials.
  expect(lane[journey]["continue-on-error"]).toBeUndefined();
  expect(smoke.environment).toBeUndefined();
  expect(JSON.stringify(smoke)).not.toContain("secrets.");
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
  // schedule, local MCP client settings, and license/notice texts.
  const ungated = [
    ".agents/**",
    ".github/CODEOWNERS",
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
  // And: the install site, its Worker and the public reporting route run the full test lanes
  for (const path of [
    ".github/ISSUE_TEMPLATE/website_compatibility.yml",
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

test("the recurring compatibility checks exercise both provider releases without a live tenant", () => {
  // Given: the existing nightly and on-demand end-to-end lane.
  const lane = steps(workflows.find((entry) => entry.file === "e2e.yml")!.parsed.jobs.e2e);

  // When: the current provider and disposable browser fixtures are ready.
  let previous = lane.findIndex((step) => step.run === "bun run test:docker-oidc");
  expect(previous).toBeGreaterThanOrEqual(0);

  // Then: each additional versioned check is required, with no public account survey.
  for (const command of [
    "bun scripts/ci/provision-keycloak.ts --previous",
    "bun run test:docker-oidc-previous",
    "bun scripts/docker-dex.ts --provision",
    "bun run test:docker-dex",
    "bun run smoke:widgets",
  ]) {
    const index = lane.findIndex((step) => step.run === command);
    expect(index).toBeGreaterThan(previous);
    expect(lane[index].if).toBeUndefined();
    expect(lane[index]["continue-on-error"]).toBeUndefined();
    previous = index;
  }
  expect(lane.some((step) => step.run?.includes("smoke:identity"))).toBe(false);
});

test("only a passing same-repository PR publishes the three smoke-tested previews together", () => {
  // Given: a contributor opens or updates a pull request
  const ci = workflows.find(({ file }) => file === "ci.yml")!.parsed;

  // When: CI decides whether to offer install links
  const preview = ci.jobs.preview;
  const commands = steps(preview)
    .map((step) => step.run)
    .filter(Boolean);

  // Then: forks, pushes and unsuccessful gates cannot trigger publication
  expect(preview.needs).toBe("code-check");
  expect(preview.if).toBe(
    "!cancelled() && needs.code-check.result == 'success' && github.event_name == 'pull_request' && github.event.pull_request.head.repo.full_name == github.repository",
  );
  expect(preview.permissions ?? ci.permissions).toEqual({ contents: "read" });

  // And: reviewers install the checked PR head with one updated comment
  expect(preview.steps[0].with).toEqual({
    ref: "${{ github.event.pull_request.head.sha }}",
    "persist-credentials": false,
  });
  expect(commands.slice(0, 2)).toEqual([
    "bun run build:public-packages",
    "bun run smoke:public-packages",
  ]);
  expect(commands).toHaveLength(3);
  const publish = commands[2];
  expect(publish).toContain(
    "bun run pkg-pr-new publish --no-compact --no-template --comment=update --commentWithSha --packageManager=bun,npm",
  );
  expect(publish.match(/"[^"]+\.tgz"/g)).toEqual(
    ["mcp", "extension", "cli"].map(
      (kind) =>
        `"./.output/public-npm/${kind}/package/salir-grokbot-bitwarden-${kind}-$version.tgz"`,
    ),
  );
});

test("fast delivery keeps the full matrix nightly and full qualification on releases", () => {
  // Given: routine changes run the quick tests and the normal offline scanners.
  const ci = workflows.find(({ file }) => file === "ci.yml")!.parsed;
  const shared = workflows.find(({ file }) => file === "verify-source.yml")!.parsed;
  const deploy = workflows.find(({ file }) => file === "deploy.yml")!.parsed;
  const hooks = Bun.YAML.parse(readFileSync(join(root, ".lefthook.yml"), "utf8")) as any;

  // When: CI selects checks by event and delivery target.
  expect(ci.on.schedule).toEqual([{ cron: "17 2 * * *" }]);
  expect(ci.jobs["pyramid-tests"].if).toBe(
    "github.event_name == 'schedule' || github.event_name == 'workflow_dispatch'",
  );
  expect(steps(ci.jobs["quality-check"]).some((step) => step.run === "bun run test:quick")).toBe(
    true,
  );
  for (const hook of ["pre-commit", "pre-push"]) {
    expect(hooks[hook].commands.test.run).toBe("bun run scripts/run-private-hook-check.ts quick");
    expect(hooks[hook].commands["secret-scanners"].run).toContain("scan-secrets.ts " + hook);
  }

  // Then: only staging requests the quick path. Releases still default to full source verification.
  expect(deploy.jobs.verify.with.staging).toBe("${{ needs.route.outputs.target == 'staging' }}");
  expect(shared.on.workflow_call.inputs.staging.default).toBe(false);
  expect(shared.jobs.verify.if).toBe("!inputs.staging");
  expect(shared.jobs.quick.if).toBe("inputs.staging");
  expect(steps(shared.jobs.quick).some((step) => step.run === "bun run verify")).toBe(true);
  expect(steps(shared.jobs.verify).some((step) => step.run === "bun run verify:full")).toBe(true);
});

test("every code change replays the saved sign-in forms in the pinned Chrome", () => {
  // Given: a bot check can stop a live website test but never an offline one.
  const ci = workflows.find(({ file }) => file === "ci.yml")!.parsed;
  const job = ci.jobs["forms-check"];

  // Then: pull requests that change code run the forms with the inspected browser.
  expect(job.if).toBe(ci.jobs["quality-check"].if);
  expect(steps(job).some((step) => step.uses === "./.github/actions/setup-cft")).toBe(true);
  expect(steps(job).some((step) => step.run === "bun run test:forms")).toBe(true);

  // And: no pull request, push or nightly job opens a real website.
  const commands = JSON.stringify(ci);
  for (const live of ["smoke:identity", "smoke:assisted", "review:compatibility"])
    expect(commands).not.toContain(live);
  expect(ci.jobs["code-check"].needs).toContain("forms-check");
});

test("only nightly CI measures mutation detection and keeps evidence after a missed fault", () => {
  // Given: a scheduled check shares the workflow with pull requests and main pushes.
  const ci = workflows.find(({ file }) => file === "ci.yml")!.parsed;

  // When: the nightly job selects the isolated runner.
  const job = ci.jobs.mutations;
  expect(job.if).toBe("github.event_name == 'schedule'");
  expect(job.permissions).toEqual({ contents: "read", actions: "read" });
  const run = steps(job).find((step) => step.run === "bun run test:mutations");
  expect(run).toBeDefined();
  expect(run["continue-on-error"]).toBeUndefined();
  expect(run.env?.GH_TOKEN).toBeUndefined();

  // Then: missed known faults block the nightly gate and still publish the report.
  expect(ci.jobs["code-check"].needs).toContain("mutations");
  expect(ci.jobs["code-check"].env.MUTATIONS_EXPECTED).toBe(
    "${{ github.event_name == 'schedule' && 'success' || 'skipped' }}",
  );
  const upload = steps(job).find((step) => step.uses?.startsWith("actions/upload-artifact@"));
  expect(upload.if).toBe("always()");
  expect(upload.with.name).toBe("mutation-evidence");
  expect(upload.with["if-no-files-found"]).toBe("error");
});
