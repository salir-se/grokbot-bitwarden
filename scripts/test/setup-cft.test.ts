import { expect, test } from "bun:test";

test("runs required code checks when the reusable browser provisioning action changes", async () => {
  // Given: the actual CI workflow selects required checks from changed paths.
  const workflow = Bun.YAML.parse(
    await Bun.file(new URL("../../.github/workflows/ci.yml", import.meta.url)).text(),
  ) as any;
  const filter = workflow.jobs.changes.steps.find((step: any) => step.id === "filter");
  const paths = (Bun.YAML.parse(filter.with.filters) as { code: string[] }).code;

  // When: a maintainer changes only the reusable pinned browser setup action.
  const triggersCodeChecks = paths.some((pattern) =>
    new Bun.Glob(pattern).match(".github/actions/setup-cft/action.yml"),
  );

  // Then: browser provisioning changes still execute the required receiver and security tests.
  expect(triggersCodeChecks).toBe(true);
});
