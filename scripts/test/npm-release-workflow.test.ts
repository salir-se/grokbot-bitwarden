import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const root = resolve(import.meta.dir, "../..");

interface WorkflowStep {
  name?: string;
  uses?: string;
  run?: string;
  env?: Record<string, string>;
  with?: Record<string, unknown>;
  "working-directory"?: string;
}

interface WorkflowJob {
  needs?: string | string[];
  uses?: string;
  with?: Record<string, unknown>;
  "runs-on"?: string;
  permissions?: Record<string, string>;
  steps?: WorkflowStep[];
}

interface Workflow {
  on: {
    push?: { tags?: string[] };
    pull_request?: unknown;
    workflow_dispatch?: { inputs?: { tag?: { required?: boolean } } };
  };
  jobs: Record<string, WorkflowJob>;
}

const workflow = Bun.YAML.parse(
  await Bun.file(join(root, ".github/workflows/npm-release.yml")).text(),
) as Workflow;
const releaseWorkflow = await Bun.file(join(root, ".github/workflows/release.yml")).text();
const smokeSource = await Bun.file(join(root, "scripts/public-packages.ts")).text();

test("the npm job stages the smoke-tested tarballs with OIDC for human approval", () => {
  // Given: the dedicated npm release workflow
  const job = workflow.jobs.npm;
  const steps = job?.steps ?? [];
  const smoke = steps.findIndex((step) => step.name === "Smoke-test the public npm packages");
  const publish = steps.findIndex(
    (step) => step.name === "Stage on npm with OIDC for human approval",
  );
  const checkout = steps.find((step) => step.uses?.startsWith("actions/checkout@"));
  const node = steps.find((step) => step.uses?.startsWith("actions/setup-node@"));

  // When: the publish job is inspected
  // Then: a hosted runner stages only after smoke, using a short-lived OIDC token, and never
  // publishes directly: a maintainer approves each staged version on npmjs.com with 2FA
  expect(job).toBeDefined();
  expect(job?.needs).toEqual(["tag", "verify"]);
  expect(job?.["runs-on"]).toBe("ubuntu-24.04");
  expect(job?.permissions).toEqual({ contents: "read", "id-token": "write" });
  expect(smoke).toBeGreaterThanOrEqual(0);
  expect(smoke).toBeLessThan(publish);
  expect(JSON.stringify(job)).not.toMatch(/NPM_TOKEN|NPM_CONFIG_TOKEN|bun publish|secrets\./);
  expect(steps[publish]?.run).toContain(
    'npm stage publish ".output/public-npm/mcp/package/salir-grokbot-bitwarden-mcp-$VERSION.tgz"',
  );
  expect(steps[publish]?.run).toContain(
    'npm stage publish ".output/public-npm/extension/package/salir-grokbot-bitwarden-extension-$VERSION.tgz"',
  );
  expect(steps[publish]?.run).toContain(
    'npm stage publish ".output/public-npm/cli/package/salir-grokbot-bitwarden-cli-$VERSION.tgz"',
  );
  expect(steps[publish]?.run).toContain("--access public");
  expect(steps[publish]?.run).not.toMatch(/(^|\n)\s*npm publish/);
  expect(steps[publish]?.run).toContain('--tag "$DIST_TAG"');
  expect(steps[publish]?.env?.DIST_TAG).toBe("${{ needs.tag.outputs.dist-tag }}");
  // And: provenance is on whenever the run itself is on the published tag (tag push, or a
  // dispatch whose workflow ref is that tag), so it names the commit that was built
  expect(steps[publish]?.env?.NPM_CONFIG_PROVENANCE).toBe(
    "${{ github.ref == format('refs/tags/{0}', needs.tag.outputs.tag) }}",
  );
  expect(steps[publish]?.["working-directory"]).toBeUndefined();
  expect(checkout?.uses).toBe("actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1");
  expect(String(checkout?.with?.ref)).toContain("refs/tags/");
  expect(node?.uses).toBe("actions/setup-node@8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce");
  expect(String(node?.with?.["node-version"])).toBe("24");
  expect(steps.some((step) => step.run?.includes("npm@12.2.3"))).toBe(true);
  expect(steps.find((step) => step.uses === "./.github/actions/setup-bun-workspace")?.with).toEqual(
    { "mise-cache": "false", "bun-cache": "false" },
  );
  expect(workflow.on.push?.tags).toEqual(["v*.*.*"]);
  expect(workflow.on.pull_request).toBeUndefined();
  expect(workflow.on.workflow_dispatch?.inputs?.tag?.required).toBe(true);
  expect(workflow.jobs.verify?.uses).toBe("./.github/workflows/verify-source.yml");
  expect(workflow.jobs.verify?.needs).toBe("tag");
  expect(workflow.jobs.verify?.with?.ref).toBe("refs/tags/${{ needs.tag.outputs.tag }}");
  const shared = Bun.YAML.parse(
    readFileSync(join(root, ".github/workflows/verify-source.yml"), "utf8"),
  ) as Workflow;
  expect(shared.jobs.verify?.steps?.some((step) => step.run === "bun run verify:full")).toBe(true);
  // And: the shared gate provisions every fixture ci.yml gives the layers `bun run verify:full` runs.
  const ci = readFileSync(join(root, ".github/workflows/ci.yml"), "utf8");
  const sharedYaml = readFileSync(join(root, ".github/workflows/verify-source.yml"), "utf8");
  for (const fixture of [
    "uses: ./.github/actions/setup-cft",
    "bun scripts/ci/provision-docker-chromium.ts",
    "docker compose -f infra/compose.local.yaml up -d --wait",
    "E2E_VAULTWARDEN_URL=http://127.0.0.1:8088",
    "a05b35bcc2cb9c87bc32c2ffaf83a1e8f29ac32590e609621f92e8b94d86e368",
  ]) {
    expect(ci).toContain(fixture);
    expect(sharedYaml).toContain(fixture);
  }
  expect(JSON.stringify(workflow)).not.toMatch(
    /wrangler deploy|git tag|credential_provider_bitwarden/,
  );
  expect(releaseWorkflow).not.toContain("npm publish");
  expect(smokeSource).not.toContain("npm publish");
});

test.each([
  ["v1.2.1", "latest"],
  ["v2.0.0", "latest"],
  ["v0.1.0", "latest"],
  ["v0.1.0-rc.3", "next"],
  ["v1.2.1-rc.12", "next"],
  ["main", null],
  ["v1.2.1-rc.0", null],
  ["v1.2.1-rc.01", null],
  ["v1.2.1-beta.1", null],
  ["v01.2.1", null],
  ["refs/heads/main", null],
  ["v1.2.1; exit 0", null],
  ["v1.2.1\nexit 0", null],
])("the npm workflow accepts a stable or release-candidate tag (%s)", async (tag, distTag) => {
  // Given: the workflow's own tag check and a file for its outputs
  const validation = workflow.jobs.tag?.steps?.[0]?.run ?? "";
  const output = join(tmpdir(), `gbb-npm-tag-${crypto.randomUUID()}`);
  await Bun.write(output, "");

  // When: that check runs against the supplied tag
  const child = Bun.spawn(["bash", "-e", "-o", "pipefail", "-c", validation], {
    cwd: root,
    env: { ...process.env, RELEASE_TAG: tag, GITHUB_OUTPUT: output },
    stdout: "pipe",
    stderr: "pipe",
  });
  const code = await child.exited;
  const outputs = await Bun.file(output).text();
  await rm(output, { force: true });

  // Then: only a canonical stable or rc.N tag continues toward npm
  expect(code === 0).toBe(distTag !== null);

  // And: a release candidate is staged under "next", a stable version under "latest"
  if (distTag !== null) expect(outputs).toBe(`tag=${tag}\ndist-tag=${distTag}\n`);
});
