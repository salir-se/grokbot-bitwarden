import { mkdirSync, readFileSync, writeFileSync } from "node:fs";

import { sourceRevision } from "../test-layers.ts";
import { audited, rotate } from "./catalog.ts";
import { report, summary, type Trend, trend } from "./report.ts";
import { measure } from "./runner.ts";

const output = ".output/mutations";
mkdirSync(output, { recursive: true });
try {
  const date = process.argv[2] ?? new Date().toISOString().slice(0, 10);
  const day = Date.parse(date + "T00:00:00Z") / 86_400_000;
  if (
    !Number.isSafeInteger(day) ||
    day < 0 ||
    new Date(day * 86_400_000).toISOString().slice(0, 10) !== date
  )
    throw new Error();
  const revision = await sourceRevision();
  const benchmark = Bun.SHA256.hash(JSON.stringify(audited), "hex");
  const faults = [...audited, ...rotate(day)];
  if (
    audited.length !== 34 ||
    faults.length !== 40 ||
    new Set(faults.map((f) => f.id)).size !== faults.length
  )
    throw new Error();
  const start = performance.now();
  const result = report(await measure(faults));
  if (result.audited.total !== 34 || result.rotating.total !== 6) throw new Error();
  const run = {
    date,
    revision,
    benchmark,
    bun: Bun.version,
    wallMs: Math.round(performance.now() - start),
    ...result,
  };
  const history: Trend[] = [];
  for (const path of new Bun.Glob(".output/mutation-history/*/report.json").scanSync(".")) {
    try {
      const row = trend(JSON.parse(readFileSync(path, "utf8")), benchmark);
      if (row && row.date < date) history.push(row);
    } catch {
      /* Missing or expired historical artifacts never count as current measurements. */
    }
  }
  history.sort((a, b) => b.date.localeCompare(a.date));
  const recent = [trend(run, benchmark)!, ...history.slice(0, 7)];
  const markdown = summary(run, recent);
  writeFileSync(
    output + "/report.json",
    JSON.stringify({ ...run, history: recent }, null, 2) + "\n",
  );
  writeFileSync(output + "/summary.md", markdown);
  console.log(markdown);
  if (!run.ok) process.exitCode = 1;
} catch {
  const message = "Mutation measurement failed before a complete report could be produced.";
  writeFileSync(output + "/summary.md", message + "\n");
  writeFileSync(output + "/report.json", JSON.stringify({ ok: false, error: "INCOMPLETE_RUN" }));
  console.error(message);
  process.exitCode = 1;
}
