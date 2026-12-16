import type { Observation } from "./runner.ts";

function score(rows: Observation[]) {
  const detected = rows.filter((r) => r.status === "detected").length;
  const survived = rows.filter((r) => r.status === "survived").length;
  const invalid = rows.length - detected - survived;
  // Never publish a flattering percentage for a partial run.
  return {
    detected,
    survived,
    invalid,
    total: rows.length,
    score: invalid || !rows.length ? null : Math.round((1000 * detected) / rows.length) / 10,
  };
}

export function report(rows: Observation[]) {
  const audited = score(rows.filter((r) => r.group === "audited"));
  const rotating = score(rows.filter((r) => r.group === "rotating"));
  const ok = audited.score === 100 && rotating.score !== null;
  return { ok, audited, rotating, rows };
}

type Result = ReturnType<typeof report>;
export type Trend = { date: string; revision: string; fixed: string; sample: string };

export function trend(value: unknown, benchmark: string): Trend | null {
  // Artifacts from earlier runs are data only. Project a few validated fields into Markdown.
  const row = value as { date: string; revision: string; benchmark: string } & Result;
  if (
    !row ||
    row.benchmark !== benchmark ||
    typeof row.date !== "string" ||
    !/^\d{4}-\d{2}-\d{2}$/.test(row.date) ||
    typeof row.revision !== "string" ||
    !/^[a-f0-9]{40}$/.test(row.revision)
  )
    return null;
  const count = (group: Result["audited"]) => {
    if (
      !group ||
      !Number.isSafeInteger(group.total) ||
      !Number.isSafeInteger(group.detected) ||
      group.total <= 0 ||
      group.detected < 0 ||
      group.detected > group.total ||
      group.invalid !== 0
    )
      return "invalid";
    return group.detected + "/" + group.total;
  };
  return {
    date: row.date,
    revision: row.revision.slice(0, 8),
    fixed: count(row.audited),
    sample: count(row.rotating),
  };
}

export function summary(result: Result, history: Trend[]) {
  const lines = [
    "## Unit mutation testing",
    "",
    "| Sample | Detected | Survived | Invalid | Score |",
    "|---|---:|---:|---:|---:|",
  ];
  for (const [label, group] of [
    ["Audited", result.audited],
    ["Rotating", result.rotating],
  ] as const) {
    lines.push(
      `| ${label} | ${group.detected}/${group.total} | ${group.survived} | ${group.invalid} | ${group.score === null ? "Unavailable" : group.score + "%"} |`,
    );
  }
  lines.push(
    "",
    "Scores apply to the assigned unit files only. Rotating survivors need review. A survivor can also be an equivalent change.",
    "",
  );
  for (const row of result.rows.filter((r) => r.status !== "detected")) {
    const detail = row.boundary ? " · `" + row.boundary + "`" : "";
    const reason = row.reason ? " (" + row.reason + ")" : "";
    const location = row.line ? row.source + "#L" + row.line : row.source;
    lines.push(
      `- **${row.group} · ${row.id}** ${row.status}${reason}${detail} · \`${location}\` · \`${row.test}\``,
    );
  }
  lines.push(
    "",
    "### Detection history",
    "",
    "Only runs with the same audited catalogue are comparable. Rotating samples vary by day.",
    "",
    "| UTC | Revision | Audited | Rotating |",
    "|---|---|---:|---:|",
  );
  for (const entry of history)
    lines.push(`| ${entry.date} | ${entry.revision} | ${entry.fixed} | ${entry.sample} |`);
  if (history.length < 2) lines.push("", "No previous comparable evidence available.");
  return lines.join("\n") + "\n";
}
