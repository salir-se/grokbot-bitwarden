import {
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

import { parseTestResults, testEnvironment, type TestResult } from "../run-tests.ts";
import { testLayer } from "../test-layers.ts";
import { applyFault, type Fault } from "./catalog.ts";

interface Run {
  code: number;
  tests: TestResult[];
}
export type Observation = Pick<Fault, "id" | "source" | "test" | "boundary"> & {
  group: "audited" | "rotating";
  line: number;
  status: "detected" | "survived" | "invalid";
  reason?: "control" | "stale-target" | "inconsistent-evidence" | "execution" | "non-assertion";
  failedCases?: number;
};

export function evaluate(control: Run, trial: Run, detector?: string): Observation["status"] {
  if (
    control.code !== 0 ||
    !control.tests.length ||
    control.tests.some((t) => t.status !== "pass") ||
    trial.tests.length !== control.tests.length ||
    trial.tests.some(
      (t, i) =>
        t.status === "skip" ||
        t.file !== control.tests[i]!.file ||
        t.name !== control.tests[i]!.name,
    )
  )
    return "invalid";
  const failures = trial.tests.filter((t) => t.status === "fail");
  if (!failures.length) return trial.code === 0 ? "survived" : "invalid";
  if (trial.code !== 1 || (detector && !failures.some((t) => t.name.includes(detector))))
    return "invalid";
  return "detected";
}

// Copy tracked inputs only. Preserve relative workspace links so imports resolve to the
// disposable copy of common, even when the test belongs to a different package.
function prepare(dir: string) {
  const files = Bun.spawnSync(
    [
      "git",
      "ls-files",
      "-z",
      "--",
      "packages",
      "plugins",
      "sites",
      "scripts",
      "schemas",
      "migrations",
      "infra/alerts",
      ".github",
      "package.json",
      "tsconfig.json",
      "tsconfig.base.json",
      ".bunfig.toml",
    ],
    { stderr: "ignore" },
  );
  if (files.exitCode !== 0) throw new Error("INVENTORY_FAILED");
  for (const path of files.stdout.toString().split("\0").filter(Boolean)) {
    const target = join(dir, path);
    mkdirSync(dirname(target), { recursive: true });
    copyFileSync(path, target);
  }
  symlinkSync(resolve("node_modules"), join(dir, "node_modules"), "dir");
  for (const pkg of new Bun.Glob("packages/*/package.json").scanSync(".")) {
    const deps = join(dirname(pkg), "node_modules");
    if (existsSync(deps))
      cpSync(deps, join(dir, deps), { recursive: true, verbatimSymlinks: true });
  }
}

async function runFile(dir: string, file: string): Promise<Run> {
  const xml = join(dir, "cases.xml");
  rmSync(xml, { force: true });
  const proc = Bun.spawn(
    [process.execPath, "test", "./" + file, "--reporter=junit", "--reporter-outfile=" + xml],
    {
      cwd: dir,
      env: testEnvironment({ PATH: process.env.PATH, HOME: dir, TMPDIR: dir }, null),
      stdin: "ignore",
      stdout: "ignore",
      stderr: "ignore",
      timeout: 20000,
      killSignal: "SIGKILL",
    },
  );
  const code = await proc.exited;
  if (proc.signalCode || !existsSync(xml)) throw new Error("PROCESS_FAILED");
  const report = readFileSync(xml, "utf8");
  if (/<failure\b(?! type="AssertionError")|<error\b/.test(report))
    throw new Error("INVALID_FAILURE");
  return { code, tests: parseTestResults(report) };
}

export async function measure(faults: Fault[]): Promise<Observation[]> {
  const dir = mkdtempSync(join(tmpdir(), "gbb-mutations-"));
  const results: Observation[] = [];
  try {
    prepare(dir);
    const controls = new Map<string, Run>();
    for (const fault of faults) {
      const { id, source, test, detector } = fault;
      const row: Observation = {
        id,
        source,
        test,
        ...(fault.boundary ? { boundary: fault.boundary } : {}),
        line: 0,
        group: detector ? "audited" : "rotating",
        status: "invalid",
      };
      results.push(row);
      try {
        if (
          testLayer(test) !== "unit" ||
          !test.endsWith(".test.ts") ||
          [source, test].some(
            (file) =>
              !/^(?:packages|scripts|migrations)\/[\w./-]+$/.test(file) ||
              file.split("/").some((part) => part === ".." || part === "node_modules"),
          )
        )
          throw new Error("INVALID_PATH");
        const target = join(dir, source);
        const original = readFileSync(target, "utf8");
        const changed = applyFault(original, fault);
        row.line = original.slice(0, original.indexOf(fault.find)).split("\n").length;
        const clean = controls.get(test) ?? (await runFile(dir, test));
        controls.set(test, clean);
        if (
          evaluate(clean, clean) !== "survived" ||
          (detector && !clean.tests.some((t) => t.name.includes(detector)))
        ) {
          row.reason = "control";
          continue;
        }
        try {
          writeFileSync(target, changed);
          const trial = await runFile(dir, test);
          row.status = evaluate(clean, trial, detector);
          if (row.status === "invalid") row.reason = "inconsistent-evidence";
          else row.failedCases = trial.tests.filter((t) => t.status === "fail").length;
        } finally {
          writeFileSync(target, original);
        }
      } catch (error) {
        row.status = "invalid";
        const code = error instanceof Error ? error.message : "";
        row.reason =
          code === "STALE_TARGET"
            ? "stale-target"
            : code === "INVALID_FAILURE"
              ? "non-assertion"
              : "execution";
      }
    }
    return results;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
