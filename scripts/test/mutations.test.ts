import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";

import { applyFault, audited, boundaries, rotate } from "../mutations/catalog.ts";
import { report, summary, trend } from "../mutations/report.ts";
import { evaluate, measure } from "../mutations/runner.ts";
import { testLayer } from "../test-layers.ts";

const read = (file: string) => readFileSync(file, "utf8");

test("every audited regression still changes exactly one intended source in a unit scenario", () => {
  // Given: the published review contains a fixed set of behaviours.
  const table = read("docs/architecture/unit-test-audit-2026-12.md").split("## File decisions")[0]!;
  const scenarios = table.split("\n").filter((line) => /^\| [\w-]+ \/ /.test(line));

  // When: the nightly job prepares each fault on the current checkout.
  expect(new Set(audited.map((f) => f.id)).size).toBe(34);
  expect(scenarios).toHaveLength(audited.length);
  audited.forEach((fault, i) => {
    const source = read(fault.source);

    // Then: each published file still exercises its own distinct fault.
    expect(testLayer(fault.test)).toBe("unit");
    expect(scenarios[i]).toContain(
      fault.test
        .replace(/^packages\//, "")
        .replace("/test/", " / ")
        .replace(".test.ts", ""),
    );
    expect(applyFault(source, fault)).not.toBe(source);

    // And: moving or duplicating a target forces a review instead of measuring an unrelated change.
    expect(() => applyFault("", fault)).toThrow();
    expect(() => applyFault(source + source, fault)).toThrow();
  });
});

test("operators can reproduce a rotating sample without changing the fixed benchmark", () => {
  // Given: two successive UTC days of the same checkout.
  const first = rotate(20);
  const next = rotate(21);

  // When: a local investigation uses the first day's seed.
  expect(rotate(20)).toEqual(first);

  // Then: distinct boundary changes exercise real unit files, with no repeated sites that day.
  expect(first).toHaveLength(6);
  expect(next).not.toEqual(first);
  expect(new Set(first.map((f) => f.id)).size).toBe(6);
  const pool = boundaries();
  const cycle = Array.from({ length: Math.ceil(pool.length / 6) }, (_, day) => rotate(day)).flat();
  expect(new Set(cycle.map((f) => f.id))).toEqual(new Set(pool.map((f) => f.id)));
  for (const fault of pool) {
    expect(testLayer(fault.test)).toBe("unit");
    expect(fault.boundary).toMatch(/^[<>]=? \d+ → [<>]=? \d+$/);
    expect(applyFault(read(fault.source), fault)).not.toEqual(read(fault.source));
  }
});

const baseline = [{ file: "spec.test.ts", name: "owner refuses", ms: 1, status: "pass" as const }];
const failed = [{ ...baseline[0]!, status: "fail" as const }];

test("a broken control, a skipped case or an unrelated failure cannot earn detection credit", () => {
  // Given: an audited fault should cause the refusal test to fail.
  const control = { code: 0, tests: baseline };
  const detected = { code: 1, tests: failed };

  // When: a complete run either detects the fault or lets it through.
  expect(evaluate(control, detected, "owner refuses")).toBe("detected");
  expect(evaluate(control, control, "owner refuses")).toBe("survived");

  // Then: the job distinguishes inconsistent evidence from a meaningful regression.
  expect(evaluate(detected, detected)).toBe("invalid");
  expect(evaluate(control, detected, "unrelated")).toBe("invalid");
  for (const result of [
    { code: 1, tests: [] },
    { code: 0, tests: failed },
    { code: 1, tests: baseline },
    { code: 0, tests: [{ ...baseline[0]!, status: "skip" as const }] },
    { code: 1, tests: [{ ...failed[0]!, name: "other" }] },
  ])
    expect(evaluate(control, result)).toBe("invalid");
});

test("mutation evidence remains private and a failed experiment cannot corrupt the next run", async () => {
  // Given: an isolated file with a known check, plus a harmless change it cannot see.
  const f = audited[0]!;
  const original = read(f.source);

  // When: we replay a known bad answer, then change only a comment.
  const results = await measure([
    { ...f, id: "no-match", find: "missing code" },
    {
      ...f,
      id: "crash",
      replacement: "maxNoisePayloadBytes: (()=>{throw new Error('private-example')})(),",
    },
    { ...f, id: "syntax", replacement: "<broken>," },
    f,
    { ...f, id: "comment", replacement: f.find + " /* private-example */" },
  ]);

  // Then: the real test detects only the bad answer, the checkout stays clean and no code is published.
  expect(results.map((r) => r.status)).toEqual([
    "invalid",
    "invalid",
    "invalid",
    "detected",
    "survived",
  ]);
  expect(results.at(-2)?.failedCases).toBe(1);
  expect(results.at(-1)?.failedCases).toBe(0);
  expect(read(f.source)).toBe(original);
  expect(JSON.stringify(results)).not.toContain("private-example");
}, 20000);

test("only fixed survivors or invalid experiments fail the nightly job", () => {
  // Given: a previous measured run and an exploratory fault that survived.
  const fixed = {
    id: "known",
    source: "file.ts",
    test: "case.test.ts",
    line: 1,
    group: "audited" as const,
    status: "detected" as const,
  };
  const sample = {
    ...fixed,
    id: "extra",
    boundary: "> 1 → >= 1",
    group: "rotating" as const,
    status: "survived" as const,
  };

  // When: the two groups are scored separately.
  const current = report([fixed, sample]);

  // Then: a new survivor is visible and advisory, while missing evidence and known regressions fail.
  expect(current.ok).toBe(true);
  expect(current.audited.score).toBe(100);
  expect(current.rotating.score).toBe(0);
  expect(report([{ ...fixed, status: "survived" }, sample]).ok).toBe(false);
  expect(report([fixed, { ...sample, status: "invalid" }]).ok).toBe(false);
  expect(report([]).ok).toBe(false);
  expect(summary(current, [])).toContain("extra");
  expect(summary(current, [])).toContain("`> 1 → >= 1`");
});

test("history compares the same fixed benchmark without publishing diagnostics from old reports", () => {
  // Given: a prior scheduled run retained results and private debugging text.
  const prior = {
    date: "2026-12-15",
    revision: "a".repeat(40),
    benchmark: "first",
    audited: { total: 34, detected: 33, invalid: 0 },
    rotating: { total: 6, detected: 5, invalid: 0 },
    debug: "private-example",
  };

  // When: this run reads the report with or without a matching benchmark.
  const entry = trend(prior, "first");

  // Then: only bounded counters and provenance enter this run's history.
  expect(entry).toEqual({
    date: "2026-12-15",
    revision: "aaaaaaaa",
    fixed: "33/34",
    sample: "5/6",
  });
  expect(trend(prior, "changed")).toBeNull();
  expect(trend({ ...prior, revision: "private-example" }, "first")).toBeNull();
  expect(
    trend({ ...prior, audited: { total: 34, detected: 34, invalid: 1 } }, "first")?.fixed,
  ).toBe("invalid");
});
