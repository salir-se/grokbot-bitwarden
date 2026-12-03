import { appendFile, rm } from "node:fs/promises";
import { join, resolve } from "node:path";

import { discoverTests, sourceRevision, TEST_LAYERS, testLayer } from "./test-layers.ts";

export interface FunctionCoverageFile {
  file: string;
  sha256: string;
  functions: Array<{ start: number; end: number; hit: boolean }>;
}

export function isRepositoryCoveragePath(file: string) {
  return (
    /^(packages|scripts)\/.+\.(ts|sql)$/.test(file) &&
    !file.split("/").includes("..") &&
    !/(?:^|\/)(?:node_modules|\.output)\//.test(file)
  );
}

/** Functions have stable compiled-source offsets; lane-local FNF totals are not identities. */
export function mergeCoverage(reports: string[], functionReports: FunctionCoverageFile[][]) {
  if (reports.length !== functionReports.length) throw new Error("FUNCTION_COVERAGE_MISSING");
  const files = new Map<
    string,
    {
      sha256: string;
      lines: Map<number, boolean>;
      functions: Map<string, boolean>;
    }
  >();
  for (let index = 0; index < reports.length; index++) {
    const metadata = new Map(functionReports[index]!.map((entry) => [entry.file, entry]));
    let file = "",
      found: number | undefined,
      hit: number | undefined;
    let current: (typeof files extends Map<string, infer T> ? T : never) | undefined;
    const finish = () => {
      if (!current) return;
      const evidence = metadata.get(file);
      if (found === undefined || hit === undefined || hit > found || !evidence)
        throw new Error("FUNCTION_COVERAGE_INCOMPLETE");
      const seen = new Set<string>();
      let covered = 0;
      for (const range of evidence.functions) {
        if (
          !Number.isInteger(range.start) ||
          range.start < 0 ||
          !Number.isInteger(range.end) ||
          range.end <= range.start ||
          typeof range.hit !== "boolean"
        )
          throw new Error("FUNCTION_COVERAGE_INVALID");
        const key = `${range.start}:${range.end}`;
        if (seen.has(key)) throw new Error("FUNCTION_COVERAGE_INVALID");
        seen.add(key);
        covered += Number(range.hit);
        current.functions.set(key, range.hit || current.functions.get(key) === true);
      }
      if (seen.size !== found || covered > hit) throw new Error("FUNCTION_COVERAGE_INCOMPLETE");
      found = hit = undefined;
    };
    for (const line of reports[index]!.split("\n")) {
      if (line.startsWith("SF:")) {
        finish();
        file = line.slice(3);
        const evidence = metadata.get(file);
        if (!evidence || !/^[a-f0-9]{64}$/.test(evidence.sha256))
          throw new Error("FUNCTION_COVERAGE_MISSING");
        current = files.get(file) ?? {
          sha256: evidence.sha256,
          lines: new Map(),
          functions: new Map(),
        };
        if (current.sha256 !== evidence.sha256) throw new Error("COVERAGE_SOURCE_CHANGED");
        files.set(file, current);
      } else if (line.startsWith("DA:") && current) {
        const [position, hits] = line.slice(3).split(",").map(Number);
        if (!Number.isInteger(position) || position! < 1 || !Number.isInteger(hits) || hits! < 0)
          throw new Error("INVALID_LCOV_LINE");
        current.lines.set(position!, Boolean(hits) || current.lines.get(position!) === true);
      } else if (line.startsWith("FNF:") && current) {
        found = Number(line.slice(4));
        if (!Number.isInteger(found) || found < 0) throw new Error("INVALID_FUNCTION_COVERAGE");
      } else if (line.startsWith("FNH:") && current) {
        hit = Number(line.slice(4));
        if (!Number.isInteger(hit) || hit < 0) throw new Error("INVALID_FUNCTION_COVERAGE");
      } else if (line === "end_of_record") {
        finish();
        current = undefined;
      }
    }
    finish();
  }
  const lines = [...files.values()].flatMap((file) => [...file.lines.values()]);
  const functions = [...files.values()].flatMap((file) => [...file.functions.values()]);
  return {
    lines: lines.length,
    linesHit: lines.filter(Boolean).length,
    functions: functions.length,
    functionsHit: functions.filter(Boolean).length,
  };
}

export function coverageFloors(value: unknown): { line: number; function: number } {
  const floor = value as { lines: number; functions: number } | null;
  if (
    !floor ||
    ![floor.lines, floor.functions].every(
      (number) =>
        typeof number === "number" && Number.isFinite(number) && number >= 0.85 && number <= 1,
    )
  )
    throw new Error("COVERAGE_FLOOR_INVALID");
  return { line: floor.lines, function: floor.functions };
}

export async function readCoverageEvidence(directory: string) {
  const native = await Bun.file(join(directory, "lcov.info")).text();
  // Temporary fixture programs are not repository runtime/build code and must not inflate its coverage.
  const records = native
    .split("end_of_record")
    .filter((record) => isRepositoryCoveragePath(record.match(/^SF:(.+)$/m)?.[1] ?? ""));
  const lcov = records.map((record) => record + "end_of_record\n").join("");
  const metadata = (await Bun.file(join(directory, "functions.json")).json()) as {
    files: FunctionCoverageFile[];
  };
  const present = new Set(metadata.files.map((entry) => entry.file));
  for (const record of lcov.split("end_of_record")) {
    const file = record.match(/^SF:(.+)$/m)?.[1];
    if (file && !present.has(file) && /^FNF:0$/m.test(record) && /^FNH:0$/m.test(record)) {
      if (!isRepositoryCoveragePath(file)) throw new Error("COVERAGE_SOURCE_INVALID");
      metadata.files.push({
        file,
        sha256: new Bun.CryptoHasher("sha256")
          .update(await Bun.file(resolve(file)).arrayBuffer())
          .digest("hex"),
        functions: [],
      });
      present.add(file);
    }
  }
  for (const entry of metadata.files) {
    if (!isRepositoryCoveragePath(entry.file)) throw new Error("COVERAGE_SOURCE_INVALID");
    const hash = new Bun.CryptoHasher("sha256")
      .update(await Bun.file(resolve(entry.file)).arrayBuffer())
      .digest("hex");
    if (hash !== entry.sha256) throw new Error("COVERAGE_SOURCE_CHANGED");
  }
  return { lcov, functions: metadata.files };
}

export async function configuredFloors() {
  const config = Bun.TOML.parse(
    await Bun.file(resolve(import.meta.dir, "../.bunfig.toml")).text(),
  ) as { test: { coverageThreshold: unknown } };
  return coverageFloors(config.test.coverageThreshold);
}

export async function checkTestCoverage(directory: string) {
  await Promise.all(
    ["summary.md", "combined.json"].map((file) => rm(join(directory, file), { force: true })),
  );
  const revision = await sourceRevision(),
    inventory = discoverTests();
  const coverage: string[] = [],
    functions: FunctionCoverageFile[][] = [];
  const tests: Array<{ file: string; name: string; status: string; ms: number }> = [],
    gaps: string[] = [];
  let failed = false;
  for (const layer of TEST_LAYERS) {
    const report = await Bun.file(join(directory, layer, "report.json")).json();
    const expected = inventory.filter((file) => testLayer(file) === layer);
    if (
      report.layer !== layer ||
      report.revision !== revision ||
      report.bun !== Bun.version ||
      JSON.stringify(report.inventory) !== JSON.stringify(expected)
    )
      throw new Error("TEST_EVIDENCE_IDENTITY_MISMATCH");
    failed ||=
      report.exitCode !== 0 ||
      report.tests.some((entry: { status: string }) => entry.status === "fail");
    if (!expected.length) {
      gaps.push(layer);
      continue;
    }
    if (report.status !== "executed" || expected.some((file) => !report.files.includes(file)))
      throw new Error("TEST_EVIDENCE_INCOMPLETE");
    tests.push(...report.tests);
    const evidence = await readCoverageEvidence(join(directory, layer, "coverage"));
    coverage.push(evidence.lcov);
    functions.push(evidence.functions);
  }
  const totals = mergeCoverage(coverage, functions),
    floor = await configuredFloors();
  if (!totals.lines || !totals.functions) throw new Error("COVERAGE_EVIDENCE_MISSING");
  const line = totals.linesHit / totals.lines,
    fn = totals.functionsHit / totals.functions;
  failed ||= line < floor.line || fn < floor.function;
  const slow = tests.filter((entry) => entry.ms > 100).sort((a, b) => b.ms - a.ms);
  const summary =
    [
      "# Combined test pyramid evidence",
      "",
      `Lines: ${(line * 100).toFixed(2)}%; functions: ${(fn * 100).toFixed(2)}%. Required floors: ${floor.line * 100}% / ${floor.function * 100}%.`,
      "",
      `Unimplemented layers: ${gaps.join(", ") || "none"}. Missing layers provide no workload evidence.`,
      "",
      `Every test above 100 ms (${slow.length}):`,
      "",
      "| Layer | File | Test | Status | ms |",
      "| --- | --- | --- | --- | ---: |",
      ...slow.map(
        (entry) =>
          `| ${testLayer(entry.file)} | ${entry.file} | ${entry.name.replaceAll("|", "\\|")} | ${entry.status} | ${entry.ms.toFixed(3)} |`,
      ),
    ].join("\n") + "\n";
  await Bun.write(join(directory, "summary.md"), summary);
  await Bun.write(
    join(directory, "combined.json"),
    JSON.stringify({ revision, totals, line, function: fn, gaps, tests, failed }, null, 2) + "\n",
  );
  if (process.env.GITHUB_STEP_SUMMARY) await appendFile(process.env.GITHUB_STEP_SUMMARY, summary);
  console.log(
    `Combined coverage: ${(line * 100).toFixed(2)}% lines, ${(fn * 100).toFixed(2)}% functions; ${slow.length} tests above 100ms`,
  );
  return failed ? 1 : 0;
}

if (import.meta.main)
  process.exitCode = await checkTestCoverage(
    resolve(process.argv[2] ?? ".output/test-performance"),
  );
