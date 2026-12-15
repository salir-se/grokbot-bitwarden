import { accessSync, constants, statSync } from "node:fs";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import {
  checkTestCoverage,
  configuredFloors,
  mergeCoverage,
  readCoverageEvidence,
} from "./test-coverage.ts";
import {
  discoverTests,
  isQuickTest,
  sourceRevision,
  TEST_LAYERS,
  type TestLayer,
  testLayer,
} from "./test-layers.ts";

export interface TestResult {
  file: string;
  name: string;
  status: "pass" | "fail" | "skip";
  ms: number;
}

/** A writable RAM-backed directory, if the machine has one (Linux and CI runners expose /dev/shm). */
export function ramTemporaryDirectory(candidate = "/dev/shm"): string | null {
  try {
    if (!statSync(candidate).isDirectory()) return null;
    accessSync(candidate, constants.W_OK | constants.X_OK);
    return candidate;
  } catch {
    return null;
  }
}

/**
 * Local qualification must not inherit the operator's staging or production profile.
 * Suite scratch (SQLite files, builds, browser profiles) goes to RAM when available: durable
 * production writes sync to disk, and on disk those syncs dominated integration test time.
 * `GBB_TEST_TMPDIR` overrides the choice.
 */
export function testEnvironment(
  inherited: NodeJS.ProcessEnv,
  ramDirectory: string | null = ramTemporaryDirectory(),
): NodeJS.ProcessEnv {
  const scratch = inherited.GBB_TEST_TMPDIR ?? ramDirectory ?? inherited.TMPDIR;
  return {
    ...inherited,
    ...(scratch ? { TMPDIR: scratch } : {}),
    MISE_ENV: "ci",
    APP_ENV: "ci",
    CONFIG_PROFILE: "local",
    GROKBOT_ENV: "development",
  };
}

/** Read only native JUnit case attributes; failure bodies and captured application output stay private. */
export function parseTestResults(xml: string): TestResult[] {
  const decode = (value: string) =>
    value.replace(/&(?:amp|lt|gt|quot|apos|#\d+|#x[\da-fA-F]+);/g, (entity) => {
      const named: Record<string, string> = {
        "&amp;": "&",
        "&lt;": "<",
        "&gt;": ">",
        "&quot;": '"',
        "&apos;": "'",
      };
      return (
        named[entity] ??
        String.fromCodePoint(
          Number(entity.startsWith("&#x") ? "0x" + entity.slice(3, -1) : entity.slice(2, -1)),
        )
      );
    });
  const attributes = (text: string) =>
    Object.fromEntries(
      [...text.matchAll(/([\w-]+)="([^"]*)"/g)].map((match) => [match[1]!, decode(match[2]!)]),
    );
  const source = xml.replace(/<!\[CDATA\[[\s\S]*?\]\]>|<!--[\s\S]*?-->/g, "");
  const root = source.match(/<testsuites\b([^>]*)>/);
  if (!root) throw new Error("TEST_REPORT_INVALID");
  const tests: TestResult[] = [];
  for (const match of source.matchAll(/<testcase\b([^>]*?)(?:\/>|>([\s\S]*?)<\/testcase>)/g)) {
    const attrs = attributes(match[1]!);
    const ms = Number(attrs.time) * 1000;
    if (!attrs.name || !attrs.file || !Number.isFinite(ms) || ms < 0)
      throw new Error("TEST_REPORT_INVALID");
    tests.push({
      file: attrs.file,
      name: attrs.classname ? attrs.classname + " > " + attrs.name : attrs.name,
      ms,
      status: /<failure\b|<error\b/.test(match[2] ?? "")
        ? "fail"
        : /<skipped\b/.test(match[2] ?? "")
          ? "skip"
          : "pass",
    });
  }
  const counts = attributes(root[1]!);
  if (
    Number(counts.tests) !== tests.length ||
    Number(counts.failures) !== tests.filter((test) => test.status === "fail").length ||
    Number(counts.skipped) !== tests.filter((test) => test.status === "skip").length
  )
    throw new Error("TEST_REPORT_INCOMPLETE");
  return tests;
}

export function collectTestOutput() {
  const phases: Array<{ phase: string; ms: number }> = [];
  return {
    line(raw: string) {
      const line = raw.replace(/\x1b\[[0-9;]*m/g, "").trim();
      if (line.startsWith("GBB_TEST_PHASE ")) {
        try {
          const value = JSON.parse(line.slice("GBB_TEST_PHASE ".length));
          if (
            /^[a-z][a-z.-]{0,63}$/.test(value.phase) &&
            Number.isFinite(value.ms) &&
            value.ms >= 0
          )
            phases.push({ phase: value.phase, ms: value.ms });
        } catch {
          /* Untrusted diagnostics never become report fields. */
        }
      }
    },
    result: () => ({ phases }),
  };
}

export async function runAllLayers(
  runLayer: (layer: TestLayer) => Promise<number>,
  joinEvidence: () => Promise<number>,
) {
  let exitCode = 0;
  for (const layer of TEST_LAYERS) {
    try {
      if (await runLayer(layer)) exitCode = 1;
    } catch {
      exitCode = 1;
    }
  }
  try {
    return (await joinEvidence()) || exitCode;
  } catch {
    return 1;
  }
}

type TestSelection = TestLayer | "quick" | "all";

export function meetsCoverageFloor(
  result: { line: number; function: number } | undefined,
  floor: { line: number; function: number },
): boolean {
  return !!result && result.line >= floor.line && result.function >= floor.function;
}

export async function runTests(layer: TestSelection, flags: string[] = []) {
  if (flags.some((flag) => flag !== "--randomize" && !/^--seed=\d+$/.test(flag)))
    throw new Error("UNSUPPORTED_TEST_ARGUMENT");
  const root = resolve(import.meta.dir, "..");
  if (layer === "all") {
    const started = performance.now();
    const directory = join(root, ".output/test-performance");
    let exitCode = 0;
    try {
      exitCode = await runAllLayers(
        (layer) => runTests(layer, flags),
        () => checkTestCoverage(directory),
      );
    } catch {
      exitCode = 1;
      console.error("COMBINED_COVERAGE_EVIDENCE_INVALID");
    }
    const reports = await Promise.all(
      TEST_LAYERS.map(async (layer) => {
        try {
          return await Bun.file(join(directory, layer, "report.json")).json();
        } catch {
          return {
            inventory: discoverTests(root).filter((file) => testLayer(file) === layer),
            files: [],
            tests: [],
            phases: [],
          };
        }
      }),
    );
    const report = {
      layer: "all",
      revision: await sourceRevision(),
      bun: Bun.version,
      exitCode,
      wallMs: performance.now() - started,
      status: "executed",
      inventory: reports.flatMap((report) => report.inventory),
      files: reports.flatMap((report) => report.files),
      tests: reports.flatMap((report) => report.tests),
      phases: reports.flatMap((report) => report.phases),
    };
    await mkdir(join(directory, "all"), { recursive: true });
    await Bun.write(join(directory, "all/report.json"), JSON.stringify(report, null, 2) + "\n");
    const slowReports = await Promise.all(
      TEST_LAYERS.map((layer) =>
        Bun.file(join(directory, layer, "slow-tests.md"))
          .text()
          .catch(() => `## ${layer}\n\nEvidence unavailable; the complete run failed.\n`),
      ),
    );
    await Bun.write(
      join(directory, "all/slow-tests.md"),
      `# Complete serial test evidence\n\nExit: ${exitCode}; ${report.tests.length} results.\n\n` +
        slowReports.join("\n"),
    );
    console.log(
      `all: ${report.tests.length} results, ${(report.wallMs / 1000).toFixed(2)}s, exit ${exitCode}`,
    );
    return exitCode;
  }
  const files = discoverTests(root).filter(
    layer === "quick" ? isQuickTest : (file) => testLayer(file) === layer,
  );
  const output = join(root, ".output/test-performance", layer);
  await mkdir(output, { recursive: true });
  const coverage = join(output, "coverage");
  await rm(coverage, { recursive: true, force: true });
  await mkdir(coverage, { recursive: true });
  const revision = await sourceRevision();
  const started = performance.now();
  const collect = collectTestOutput();
  let tests: TestResult[] = [];
  let coverageResult:
    ({ line: number; function: number } & ReturnType<typeof mergeCoverage>) | undefined;
  let coverageError: string | undefined;
  let exitCode = 0;
  if (files.length) {
    const scratch = await mkdtemp(join(tmpdir(), "gbb-test-config-"));
    try {
      let config = join(root, ".bunfig.toml");
      {
        // Bun applies per-file floors. Complete-run and CI joins enforce the configured aggregate floors explicitly.
        const source = await Bun.file(config).text();
        if (!/^coverageThreshold\s*=/m.test(source)) throw new Error("COVERAGE_FLOOR_MISSING");
        config = join(scratch, "bunfig.toml");
        await Bun.write(
          config,
          source.replace(/^coverageThreshold\s*=.*$/m, "coverageThreshold = 0"),
        );
      }
      const child = Bun.spawn(
        [
          process.execPath,
          "--config=" + config,
          "test",
          "--preload=" + join(root, "scripts/test/function-coverage-preload.ts"),
          ...files.map((file) => "./" + file),
          "--coverage-reporter=text",
          "--coverage-reporter=lcov",
          "--coverage-dir=" + coverage,
          ...flags,
          "--reporter=junit",
          "--reporter-outfile=" + join(scratch, "results.xml"),
        ],
        {
          cwd: root,
          env: {
            ...testEnvironment(process.env),
            GBB_TEST_REPORT_PHASES: "1",
            GBB_TEST_FUNCTION_REPORT: join(coverage, "functions.json"),
            GBB_TEST_COMPILED_DIR: join(scratch, "compiled"),
          },
          stdout: "pipe",
          stderr: "pipe",
        },
      );
      const consume = async (stream: ReadableStream<Uint8Array>) => {
        const decoder = new TextDecoder();
        let pending = "";
        for await (const chunk of stream) {
          pending += decoder.decode(chunk, { stream: true });
          const lines = pending.split("\n");
          pending = lines.pop()!;
          for (const line of lines) collect.line(line);
        }
        if (pending) collect.line(pending);
      };
      const [code] = await Promise.all([
        child.exited,
        consume(child.stdout),
        new Response(child.stderr).arrayBuffer(),
      ]);
      exitCode = code;
      try {
        tests = parseTestResults(await Bun.file(join(scratch, "results.xml")).text());
      } catch {
        exitCode ||= 1;
      }
    } finally {
      await rm(scratch, { recursive: true, force: true });
    }
  }
  if (files.length) {
    try {
      const evidence = await readCoverageEvidence(coverage);
      const totals = mergeCoverage([evidence.lcov], [evidence.functions]);
      if (!totals.lines || !totals.functions) throw new Error("COVERAGE_EVIDENCE_MISSING");
      coverageResult = {
        ...totals,
        line: totals.linesHit / totals.lines,
        function: totals.functionsHit / totals.functions,
      };
    } catch (error) {
      coverageError =
        error instanceof Error && /^[A-Z_]+$/.test(error.message)
          ? error.message
          : "COVERAGE_EVIDENCE_INVALID";
      exitCode ||= 1;
    }
  }
  if (layer === "quick") {
    if (tests.some((result) => result.status !== "pass")) exitCode ||= 1;
    const floor = await configuredFloors();
    if (!meetsCoverageFloor(coverageResult, floor)) {
      coverageError ??= "QUICK_COVERAGE_BELOW_FLOOR";
      exitCode ||= 1;
    }
    if (coverageResult)
      console.log(
        `Quick coverage: ${(coverageResult.line * 100).toFixed(2)}% lines, ${(coverageResult.function * 100).toFixed(2)}% functions`,
      );
  }
  const collected = {
    ...collect.result(),
    tests,
    files: [...new Set(tests.map((test) => test.file))].sort(),
  };
  if (
    files.some((file) => !collected.files.includes(file)) ||
    collected.files.some((file) => !files.includes(file))
  )
    exitCode ||= 1;
  const report = {
    layer,
    revision,
    bun: Bun.version,
    exitCode,
    wallMs: performance.now() - started,
    status: files.length ? "executed" : "unimplemented",
    inventory: files,
    coverage: coverageResult,
    coverageError,
    ...collected,
  };
  await Bun.write(join(output, "report.json"), JSON.stringify(report, null, 2) + "\n");
  const slow = report.tests.filter((entry) => entry.ms > 100).sort((a, b) => b.ms - a.ms);
  const markdown =
    [
      `# ${layer} test timings`,
      "",
      `Status: ${report.status}; exit: ${exitCode}; wall: ${report.wallMs.toFixed(2)} ms; tests: ${report.tests.length}.`,
      "",
      "Every result above 100 ms (setup/teardown can be included in the test duration):",
      "",
      "| File | Test | Status | ms |",
      "| --- | --- | --- | ---: |",
      ...slow.map(
        (entry) =>
          `| ${entry.file} | ${entry.name.replaceAll("|", "\\|")} | ${entry.status} | ${entry.ms.toFixed(2)} |`,
      ),
    ].join("\n") + "\n";
  await Bun.write(join(output, "slow-tests.md"), markdown);
  console.log(
    `${layer}: ${report.status}, ${report.tests.length} results, ${slow.length} above 100ms, ${(report.wallMs / 1000).toFixed(2)}s, exit ${exitCode}`,
  );
  if (!files.length)
    console.log(
      `${layer}: no implemented suite; this is a coverage gap, not passing workload evidence`,
    );
  for (const entry of slow) console.log(`${entry.ms.toFixed(2)}ms ${entry.file} > ${entry.name}`);
  for (const entry of report.tests.filter((entry) => entry.status === "fail"))
    console.error(`FAIL ${entry.file} > ${entry.name}`);
  if (exitCode) {
    for (const phase of collect.result().phases)
      console.log(`GBB_TEST_PHASE ${phase.phase} ${phase.ms.toFixed(2)}`);
    console.error(
      "test gate failed; use direct bun test on the reported file for private diagnostics",
    );
  }
  if (coverageError) console.error(coverageError);
  return exitCode;
}

if (import.meta.main) {
  const [layer = "all", ...flags] = process.argv.slice(2);
  if (layer !== "all" && layer !== "quick" && !TEST_LAYERS.includes(layer as TestLayer))
    throw new Error("UNKNOWN_TEST_LAYER");
  process.exitCode = await runTests(layer as TestSelection, flags);
}
