/**
 * Writes a short "what ran and how it ended" table to the GitHub job summary, so a reader of a
 * run page sees each stage's outcome without opening logs.
 *
 * Usage: bun scripts/ci/job-summary.ts "<title>" "<Stage>=<result>" ...
 *   <result> is a GitHub job result: success | failure | cancelled | skipped.
 *   Appends to $GITHUB_STEP_SUMMARY, or prints when it is unset (local runs).
 */
import { appendFile } from "node:fs/promises";

const SYMBOLS: Record<string, string> = { success: "✅", failure: "❌", skipped: "⏭️" };

export function formatJobSummary(title: string, stages: Array<[string, string]>): string {
  const failed = stages.some(([, result]) => result !== "success" && result !== "skipped");
  return [
    `### ${title}: ${failed ? "failed" : "passed"}`,
    "",
    "| Stage | Result |",
    "| --- | --- |",
    ...stages.map(([stage, result]) => `| ${stage} | ${SYMBOLS[result] ?? "⚠️"} ${result} |`),
    "",
  ].join("\n");
}

export async function writeJobSummary(
  title: string,
  stages: Array<[string, string]>,
  file: string | undefined,
) {
  const markdown = formatJobSummary(title, stages);
  if (file) await appendFile(file, markdown + "\n");
  else console.log(markdown);
}

if (import.meta.main) {
  const [title, ...pairs] = process.argv.slice(2);
  const stages = pairs.map((pair) => {
    const at = pair.lastIndexOf("=");
    return (at > 0 ? [pair.slice(0, at), pair.slice(at + 1)] : ["", ""]) as [string, string];
  });
  if (!title || stages.some(([stage]) => !stage)) {
    console.error('Usage: job-summary.ts "<title>" "<Stage>=<result>" ...');
    process.exit(2);
  }
  await writeJobSummary(title, stages, process.env.GITHUB_STEP_SUMMARY || undefined);
}
