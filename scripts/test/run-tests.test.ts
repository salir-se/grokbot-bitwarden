import { expect, test } from "bun:test";

import { parseRuntimeConfig } from "../../packages/common/src/config.ts";
import {
  collectTestOutput,
  meetsCoverageFloor,
  parseTestResults,
  ramTemporaryDirectory,
  runAllLayers,
  testEnvironment,
} from "../run-tests.ts";
import { coverageFloors, isRepositoryCoveragePath, mergeCoverage } from "../test-coverage.ts";
import { discoverTests, isQuickTest, TEST_LAYERS, testLayer } from "../test-layers.ts";

test("operator deployment profiles cannot redirect local test qualification", () => {
  // Given: an operator selected production while an isolated fixture uses a local endpoint.
  const inherited = {
    MISE_ENV: "production",
    APP_ENV: "production",
    CONFIG_PROFILE: "production",
    GROKBOT_ENV: "production",
    E2E_VAULTWARDEN_URL: "http://127.0.0.1:12345",
  };

  // When: the suite launcher prepares the child environment.
  const environment = testEnvironment(inherited);
  const configuration = parseRuntimeConfig(environment);

  // Then: the canonical parser accepts local CI qualification and preserves the owned fixture.
  expect(configuration).toMatchObject({
    ok: true,
    value: { appEnv: "ci", configProfile: "local", grokbotEnv: "development" },
  });
  expect(environment).toMatchObject({
    APP_ENV: "ci",
    CONFIG_PROFILE: "local",
    GROKBOT_ENV: "development",
  });
  expect(environment.E2E_VAULTWARDEN_URL).toBe(inherited.E2E_VAULTWARDEN_URL);
  expect(environment.MISE_ENV).toBe("ci");
  expect(inherited.CONFIG_PROFILE).toBe("production");
});

test("suite scratch files use a RAM-backed temporary directory when the machine offers one", () => {
  // Given: a machine with a RAM-backed directory, one without, and an explicit operator choice.
  const inherited = { TMPDIR: "/tmp" };

  // When: the suite launcher prepares each child environment.
  const withRam = testEnvironment(inherited, "/dev/shm");
  const withoutRam = testEnvironment(inherited, null);
  const explicit = testEnvironment({ ...inherited, GBB_TEST_TMPDIR: "/scratch" }, "/dev/shm");

  // Then: scratch moves to RAM only when available, and an explicit choice always wins.
  expect(withRam.TMPDIR).toBe("/dev/shm");
  expect(withoutRam.TMPDIR).toBe("/tmp");
  expect(explicit.TMPDIR).toBe("/scratch");
  expect(inherited.TMPDIR).toBe("/tmp");

  // And: detection refuses a path that is missing or is not a directory.
  expect(ramTemporaryDirectory("/nonexistent-gbb-ram")).toBeNull();
  expect(ramTemporaryDirectory(import.meta.path)).toBeNull();
});

test("every discovered suite belongs to exactly one test pyramid or tooling lane", () => {
  // Given: the repository contains pure checks, real adapters and browser security qualification.
  const files = discoverTests();

  // When: CI partitions the complete inventory by the work each suite performs.
  const assigned = TEST_LAYERS.flatMap((layer) =>
    files.filter((file) => testLayer(file) === layer),
  );

  // Then: no test is omitted or duplicated, including the separately installed scanner proof.
  expect(assigned.sort()).toEqual([...files].sort());
  expect(testLayer("packages/common/test/schemas.test.ts")).toBe("contract");
  expect(testLayer("packages/common/test/protocol.test.ts")).toBe("protocol");
  expect(testLayer("packages/common/test/repository/d1.integration.test.ts")).toBe("integration");
  expect(testLayer("packages/browser-receiver/test/discovery-quota.contract.test.ts")).toBe(
    "integration",
  );
  expect(testLayer("packages/fill-executor/test/clients.test.ts")).toBe("integration");
  expect(testLayer("packages/fill-executor/test/native-fill.integration.test.ts")).toBe("browser");
  expect(testLayer("scripts/test/secret-scanners.outcome.test.ts")).toBe("security");
  expect(testLayer("packages/e2e-tests/test/lifecycle-recovery.e2e.test.ts")).toBe("chaos");
  expect(testLayer("packages/e2e-tests/test/relay.load.test.ts")).toBe("load");
  expect(testLayer("scripts/test/worker-artifacts.integration.test.ts")).toBe("tooling");
});

test("the load lane includes a runnable local pairing workload", () => {
  // Given: the release checks must exercise concurrent pairing requests without external clients.
  const workload = "packages/mcp-plugin/test/pairing-room.load.test.ts";

  // When: the runner builds the load lane inventory.
  const load = discoverTests().filter((file) => testLayer(file) === "load");

  // Then: losing or misclassifying the local workload fails verification.
  expect(load).toContain(workload);
});

test("slow-test evidence keeps every result above 100ms without copying private diagnostics", () => {
  // Given: Bun reports fast, slow, failed and skipped cases alongside untrusted assertion output.
  const collect = collectTestOutput();
  const output = [
    "packages/common/test/origin.test.ts:",
    "(pass) exact threshold [100.00ms]",
    "(pass) just over threshold [100.01ms]",
    "(pass) seconds [1.50s]",
    "(fail) bounded refusal [120.00ms]",
    "(skip) optional vendor evidence",
    "synthetic-private-diagnostic",
    'GBB_TEST_PHASE {"phase":"broker.setup","ms":250}',
  ];

  // When: the reporting boundary consumes the runner output.
  for (const line of output) collect.line(line);
  const tests = parseTestResults(`<testsuites tests="5" failures="1" skipped="1">
    <testcase name="exact threshold" file="test.ts" time="0.100" />
    <testcase name="just over threshold" file="test.ts" time="0.10001" />
    <testcase name="seconds" file="test.ts" time="1.5" />
    <testcase name="bounded refusal" file="test.ts" time="0.12"><failure><![CDATA[synthetic-private-diagnostic <testcase name="fake" />]]></failure></testcase>
    <testcase name="optional vendor evidence" file="test.ts" time="0"><skipped /></testcase>
  </testsuites>`);
  collect.line("(pass) synthetic-private-diagnostic [101ms]");
  const result = { ...collect.result(), tests };

  // Then: failures remain visible, the threshold is strict and diagnostics are absent.
  expect(result.tests.filter((entry) => entry.ms > 100).map((entry) => entry.ms)).toEqual([
    100.01, 1500, 120,
  ]);
  expect(result.tests.filter((entry) => entry.status === "fail")).toHaveLength(1);
  expect(result.tests.filter((entry) => entry.status === "skip")).toHaveLength(1);
  expect(result.phases).toEqual([{ phase: "broker.setup", ms: 250 }]);
  expect(JSON.stringify(result)).not.toContain("synthetic-private-diagnostic");
});

const sourceFile = "packages/example/src/index.ts";
const metadata = (
  functions: Array<{ start: number; end: number; hit: boolean }>,
  sha256 = "a".repeat(64),
) => [{ file: sourceFile, sha256, functions }];
const lcov = (found: number, hit: number, lineHits = "DA:1,1\nDA:3,0") =>
  `SF:${sourceFile}\nFNF:${found}\nFNH:${hit}\n${lineHits}\nend_of_record\n`;

test("combined coverage unions exact function ranges when lanes instantiate different nested functions", () => {
  // Given: lanes instantiate different nested functions and exercise complementary source lines.
  const first = metadata([
    { start: 1, end: 2, hit: true },
    { start: 3, end: 4, hit: false },
  ]);
  const second = metadata([
    { start: 1, end: 2, hit: false },
    { start: 3, end: 4, hit: true },
    { start: 5, end: 6, hit: true },
  ]);

  // When: the gate joins source-hash-bound function identities instead of lane-local totals.
  const combined = mergeCoverage([lcov(2, 1), lcov(3, 2, "DA:1,0\nDA:3,1")], [first, second]);

  // Then: each distinct function counts once, including one absent from the first lane.
  expect(combined).toEqual({ lines: 2, linesHit: 2, functions: 3, functionsHit: 3 });
  expect(mergeCoverage([lcov(2, 1), lcov(2, 1)], [first, first])).toEqual({
    lines: 2,
    linesHit: 1,
    functions: 2,
    functionsHit: 1,
  });
});

test("incomplete or changed source coverage cannot inflate function acceptance", () => {
  // Given: function identities and source hashes must match the executed native coverage.
  const first = metadata([{ start: 1, end: 2, hit: true }]);

  // When: a lane omits a function, overstates hits, duplicates a span or changes the source identity.
  expect(() => mergeCoverage([lcov(2, 1)], [first])).toThrow("FUNCTION_COVERAGE_INCOMPLETE");
  expect(() => mergeCoverage([lcov(1, 0)], [first])).toThrow("FUNCTION_COVERAGE_INCOMPLETE");
  expect(() =>
    mergeCoverage([lcov(1, 1)], [metadata([...first[0]!.functions, ...first[0]!.functions])]),
  ).toThrow("FUNCTION_COVERAGE_INVALID");
  expect(() =>
    mergeCoverage([lcov(1, 1), lcov(1, 1)], [first, metadata(first[0]!.functions, "b".repeat(64))]),
  ).toThrow("COVERAGE_SOURCE_CHANGED");

  // Then: absent metadata and malformed counts fail closed too.
  expect(() => mergeCoverage([lcov(1, 1)], [])).toThrow("FUNCTION_COVERAGE_MISSING");
  for (const report of [lcov(1, 1, "DA:1,-1"), lcov(1, 1, "DA:0,1"), lcov(1, 2), lcov(-1, 0)])
    expect(() => mergeCoverage([report], [first])).toThrow();
});

test("the floor uses Bun's real plural keys and rejects missing or misspelled thresholds", () => {
  // Given: singular keys are ignored by pinned Bun and cannot express the mandatory floor.
  for (const floor of [
    null,
    {},
    { line: 0.85, function: 0.85 },
    { lines: 0.85 },
    { lines: "0.85", functions: 0.85 },
    { lines: NaN, functions: 0.85 },
    { lines: 1.01, functions: 0.85 },
  ]) {
    // When: the complete-run gate reads the configured line and function requirements.
    expect(() => coverageFloors(floor)).toThrow("COVERAGE_FLOOR_INVALID");
  }

  // Then: both correctly named numeric requirements remain enforced at or above 85 percent.
  expect(coverageFloors({ lines: 0.85, functions: 0.95 })).toEqual({ line: 0.85, function: 0.95 });
});

test("generated fixture programs cannot inflate repository coverage while real SQL stays counted", () => {
  // Given: native coverage may also list programs generated outside the checkout by adapter tests.
  const external =
    "../../../../srv/fastdata/tmp/gbb-doctor-example/packages/mcp-plugin/src/worker.ts";

  // When: the final gate chooses the repository source scope for line/function accounting.
  expect(isRepositoryCoveragePath(external)).toBe(false);
  expect(isRepositoryCoveragePath("packages/example/.output/generated.ts")).toBe(false);
  expect(isRepositoryCoveragePath("packages/example/node_modules/library/index.ts")).toBe(false);

  // Then: actual runtime source and embedded SQL retain their coverage evidence.
  expect(isRepositoryCoveragePath("packages/mcp-plugin/src/worker.ts")).toBe(true);
  expect(
    isRepositoryCoveragePath("packages/key-authority/migrations/0001-independent-ledger.sql"),
  ).toBe(true);
});

test("CI runs each pyramid layer independently and requires every lane before coverage acceptance", async () => {
  // Given: browser, security and tool qualification must remain required alongside fast checks.
  const workflow = Bun.YAML.parse(
    await Bun.file(new URL("../../.github/workflows/ci.yml", import.meta.url)).text(),
  ) as any;

  // When: GitHub expands the test matrix into one job per layer.
  const matrix = workflow.jobs["pyramid-tests"].strategy;

  // Then: every layer runs even after another fails, and the existing required gate joins all evidence.
  expect(workflow.env.MISE_ENV).toBe("ci");
  const steps = workflow.jobs["pyramid-tests"].steps;
  expect(
    steps.find((step: any) => step.name === "Start Vaultwarden for real server probes").if,
  ).toBe("matrix.layer == 'integration'");
  expect(steps.find((step: any) => step.name === "Tear down Vaultwarden").if).toBe(
    "always() && matrix.layer == 'integration'",
  );
  expect(matrix["fail-fast"]).toBe(false);
  expect(matrix.matrix.layer).toEqual([...TEST_LAYERS]);
  expect(workflow.jobs["code-check"].needs).toEqual([
    "changes",
    "docs-check",
    "quality-check",
    "forms-check",
    "pyramid-tests",
    "mutations",
  ]);
  expect(
    workflow.jobs["pyramid-tests"].steps.some(
      (step: any) => step.if === "always()" && step.uses?.startsWith("actions/upload-artifact@"),
    ),
  ).toBe(true);
});

test("a failed fast layer still runs every security layer and the final evidence join", async () => {
  // Given: a unit failure must not cancel independent security and recovery evidence.
  const executed: string[] = [];

  // When: the local serial command exercises the same layer entrypoints as CI.
  const code = await runAllLayers(
    async (layer) => {
      executed.push(layer);
      return layer === "unit" ? 1 : 0;
    },
    async () => {
      executed.push("join");
      return 0;
    },
  );

  // Then: all layers and the join run once, and the original failure remains blocking.
  expect(executed).toEqual([...TEST_LAYERS, "join"]);
  expect(code).toBe(1);

  // And: infrastructure exceptions cannot cancel independent security work or hide a failed join.
  executed.length = 0;
  const thrown = await runAllLayers(
    async (layer) => {
      executed.push(layer);
      if (layer === "unit") throw new Error("REPORT_WRITE_UNAVAILABLE");
      return 0;
    },
    async () => {
      executed.push("join");
      throw new Error("EVIDENCE_UNAVAILABLE");
    },
  );
  expect(executed).toEqual([...TEST_LAYERS, "join"]);
  expect(thrown).toBe(1);
});

test("quick checks retain contract and migration coverage without running external fixtures", () => {
  // Given: the repository's complete test inventory.
  const inventory = discoverTests();

  // When: a developer commits or pushes a change.
  const quick = inventory.filter(isQuickTest);

  // Then: the fast layers and representative integration tests are always included.
  for (const file of inventory) {
    if (["unit", "contract", "protocol"].includes(testLayer(file))) expect(quick).toContain(file);
    if (["browser", "security", "chaos", "load"].includes(testLayer(file)))
      expect(quick).not.toContain(file);
  }
  expect(quick).toContain("packages/common/test/repository/migrations.test.ts");
  expect(quick).toContain("packages/mcp-plugin/test/vault-relay.integration.test.ts");
  expect(quick).toContain("sites/gbb/smoke.test.tsx");
  expect(quick).toContain("scripts/test/ci-workflows.test.ts");
  expect(quick).not.toContain("scripts/test/release-assembly.test.ts");
  expect(quick).not.toContain("packages/common/test/repository/d1.integration.test.ts");
  expect(quick).not.toContain("packages/browser-receiver/test/hosted-journey.outcome.test.ts");
  expect(quick).not.toContain("packages/common/test/bitwarden/unlock.outcome.test.ts");
  expect(quick).not.toContain("packages/mcp-plugin/test/pairing-unlock.outcome.test.ts");
});

test("quick coverage fails independently for missing evidence or either metric below policy", () => {
  // Given: the same configured floors used for full qualification.
  const floor = coverageFloors({ lines: 0.85, functions: 0.87 });
  const result = { line: 0.85, function: 0.87 };

  // When: a quick run is missing evidence or falls short in one metric.
  // Then: neither a strong other metric nor a previous full report can rescue the run.
  expect(meetsCoverageFloor(undefined, floor)).toBe(false);
  expect(meetsCoverageFloor({ ...result, line: 0.8499 }, floor)).toBe(false);
  expect(meetsCoverageFloor({ ...result, function: 0.86 }, floor)).toBe(false);
  expect(meetsCoverageFloor(result, floor)).toBe(true);
});
