import { expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { parseTestResults } from "../run-tests.ts";

type FunctionEvidence = {
  files: Array<{
    file: string;
    sha256: string;
    functions: Array<{ start: number; end: number; hit: boolean }>;
  }>;
};

test("pinned Bun reports stable nested function identities across independent test subsets", async () => {
  // Given: independent processes exercise different functions in the same unchanged source.
  const root = await mkdtemp(join(tmpdir(), "gbb-function-coverage-"));
  const preload = resolve(import.meta.dir, "function-coverage-preload.ts");
  const relative = "packages/example/src/subject.ts";
  const source = `export function first() { function nested() { return 7; } return nested(); }
export function second() { return 11; }
export function last() { return 13; }
export const diagnostic = "synthetic-private-diagnostic";
`;
  try {
    await mkdir(join(root, "packages/example/src"), { recursive: true });
    await writeFile(join(root, relative), source);
    await writeFile(join(root, "bunfig.toml"), "[test]\ncoverageThreshold = 0\n");
    await mkdir(join(root, "packages/example/test"), { recursive: true });
    await writeFile(
      join(root, "packages/example/test/ignored.test.ts"),
      "export function excludedTestHelper() {}\n",
    );
    await mkdir(join(root, "packages/example/node_modules/fixture"), { recursive: true });
    await writeFile(
      join(root, "packages/example/node_modules/fixture/dependency.ts"),
      "export function dependency() {}\n",
    );
    await mkdir(join(root, "packages/example/.output"), { recursive: true });
    await writeFile(
      join(root, "packages/example/.output/generated.ts"),
      "export function generated() {}\n",
    );
    const runs: Array<{ functions: FunctionEvidence; lcov: string }> = [];
    for (const [index, call] of ["first()", "second()", "first()"].entries()) {
      const testPath = join(root, `subset-${index}.test.ts`);
      await writeFile(
        testPath,
        `import { test, expect } from "bun:test";
import { first, second, last } from "./packages/example/src/subject.ts";
import "./packages/example/test/ignored.test.ts";
import "./packages/example/.output/generated.ts";
import { dependency } from "./packages/example/node_modules/fixture/dependency.ts";
test("bounded fixture", () => { ${call}; dependency(); expect(true).toBe(true); });\n`,
      );
      const extraTests: string[] = [];
      if (index === 2) {
        const extra = join(root, "later.test.ts");
        await writeFile(
          extra,
          `import { afterAll, test, expect } from "bun:test";
import { second, last } from "./packages/example/src/subject.ts";
afterAll(() => { last(); });
test("later file", () => { second(); expect(true).toBe(true); });\n`,
        );
        extraTests.push(extra);
      }
      const report = join(root, `functions-${index}.json`);
      const coverage = join(root, `coverage-${index}`);
      const child = Bun.spawn(
        [
          process.execPath,
          "--config=" + join(root, "bunfig.toml"),
          "test",
          "--preload",
          preload,
          testPath,
          ...extraTests,
          "--coverage-reporter=lcov",
          "--coverage-dir=" + coverage,
        ],
        {
          cwd: root,
          env: { ...process.env, GBB_TEST_FUNCTION_REPORT: report },
          stdout: "pipe",
          stderr: "pipe",
          timeout: 15_000,
        },
      );
      const [exit] = await Promise.all([
        child.exited,
        new Response(child.stdout).arrayBuffer(),
        new Response(child.stderr).arrayBuffer(),
      ]);
      expect(exit).toBe(0);
      runs.push({
        functions: JSON.parse(await readFile(report, "utf8")),
        lcov: await readFile(join(coverage, "lcov.info"), "utf8"),
      });
    }

    // When: lane coverage is joined by source digest and numeric function offsets.
    const evidence = runs.map((run) => run.functions.files.find((file) => file.file === relative)!);
    const merged = new Map<string, boolean>();
    for (const file of evidence.slice(0, 2))
      for (const fn of file.functions) {
        const key = `${fn.start}:${fn.end}`;
        merged.set(key, merged.get(key) === true || fn.hit);
      }
    const complete = evidence[2]!;
    const record = runs[2]!.lcov
      .split("end_of_record")
      .find((value) => value.includes("SF:" + relative + "\n"))!;
    const nativeFound = Number(record.match(/^FNF:(\d+)$/m)![1]);
    const nativeHit = Number(record.match(/^FNH:(\d+)$/m)![1]);

    // Then: the global teardown includes the later file, while subset union keeps the unused function uncovered.
    expect(
      evidence.every((file) => file.sha256 === createHash("sha256").update(source).digest("hex")),
    ).toBe(true);
    expect(complete.functions).toHaveLength(nativeFound);
    expect(nativeFound).toBe(4);
    expect(complete.functions.filter((fn) => fn.hit)).toHaveLength(nativeHit);
    expect(nativeHit).toBe(4);
    expect([...merged.keys()].sort()).toEqual(
      complete.functions.map((fn) => `${fn.start}:${fn.end}`).sort(),
    );
    expect([...merged.values()].filter(Boolean)).toHaveLength(3);
    expect(runs.every((run) => run.functions.files.every((file) => file.file === relative))).toBe(
      true,
    );
    expect(JSON.stringify(runs.map((run) => run.functions))).not.toContain(
      "synthetic-private-diagnostic",
    );
    expect(JSON.stringify(runs.map((run) => run.functions))).not.toContain("nested");
    for (const fn of complete.functions)
      expect(
        Number.isInteger(fn.start) &&
          Number.isInteger(fn.end) &&
          fn.start >= 0 &&
          fn.end > fn.start &&
          typeof fn.hit === "boolean",
      ).toBe(true);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("the repository native coverage floor rejects a passing suite that leaves half its functions untested", async () => {
  // Given: the real repository configuration must enforce the selected line and function floors in native Bun.
  const root = await mkdtemp(join(tmpdir(), "gbb-native-floor-"));
  try {
    const configuration = await readFile(resolve(import.meta.dir, "../../.bunfig.toml"), "utf8");
    const floor = configuration.match(/^coverageThreshold\s*=.*$/m)?.[0];
    expect(floor).toBeDefined();
    const config = join(root, "bunfig.toml");
    await writeFile(config, "[test]\n" + floor + "\n");
    await writeFile(
      join(root, "subject.ts"),
      `export function called() {
  return 7;
}
export function untouched() {
  return 11;
}
`,
    );
    await writeFile(
      join(root, "floor.test.ts"),
      `import { test, expect } from "bun:test";
import { called } from "./subject.ts";
test("native floor fixture", () => { expect(called()).toBe(7); });
`,
    );

    // When: an otherwise passing real test exercises only one of two source functions.
    const report = join(root, "results.xml");
    const child = Bun.spawn(
      [
        process.execPath,
        "--config=" + config,
        "test",
        join(root, "floor.test.ts"),
        "--coverage",
        "--reporter=junit",
        "--reporter-outfile=" + report,
      ],
      { cwd: root, stdout: "pipe", stderr: "pipe", timeout: 15_000 },
    );
    const [exit] = await Promise.all([
      child.exited,
      new Response(child.stdout).arrayBuffer(),
      // Child diagnostics are drained and discarded; the parent never forwards them.
      new Response(child.stderr).arrayBuffer(),
    ]);

    // Then: Bun rejects low coverage even though the fixture test itself passes, without forwarding diagnostics.
    expect(exit).toBe(1);
    // And: the machine-readable report (the same evidence the repository runner parses) shows the fixture passing.
    const results = parseTestResults(await readFile(report, "utf8"));
    expect(results).toHaveLength(1);
    expect(results[0]!.name).toBe("native floor fixture");
    expect(results[0]!.status).toBe("pass");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
