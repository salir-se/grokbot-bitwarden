import { closedToAutomation } from "../sites/gbb/src/closed-sites.ts";
import { automatedSites, destinations, summarize, validateObservation } from "./website-smoke.ts";

function reject(): never {
  throw new Error("Invalid compatibility survey. Use a complete dated smoke:identity run.");
}

/** Import only closed-vocabulary discovery evidence. Reports never grant verification. */
export function snapshot(text: string, checked: string) {
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(checked) ||
    !Number.isFinite(Date.parse(checked)) ||
    new Date(checked).toISOString().slice(0, 10) !== checked
  )
    reject();
  const sites = automatedSites();
  let rows: unknown[];
  try {
    rows = text
      .trim()
      .split(/\r?\n/)
      .map((line) => JSON.parse(line));
  } catch {
    return reject();
  }
  if (rows.length !== sites.length && rows.length !== sites.length + 1) reject();
  // Headed survey rows (opt-in, partial or different network guard) are never directory evidence.
  if (rows.some((row) => row && typeof row === "object" && "mode" in row)) reject();
  const observations = sites.map(({ site }, index) => {
    const row = rows[index];
    if (!row || typeof row !== "object" || !("site" in row) || row.site !== site) reject();
    const { site: _, ...payload } = row;
    const value = validateObservation(payload);
    if (value.status === "invalid") reject();
    return value;
  });
  if (
    rows.length > sites.length &&
    JSON.stringify(rows.at(-1)) !== JSON.stringify(summarize(observations))
  )
    reject();
  return {
    checked,
    pages: destinations().map(({ site, url }) => {
      const place = { site, host: new URL(url).hostname, url };
      if (closedToAutomation(site)) return { ...place, status: "by_hand" };
      const row = observations[sites.findIndex((entry) => entry.site === site)]!;
      const entry = { ...place, status: row.status };
      if (row.status === "http_error" && row.code) return { ...entry, code: row.code };
      if (row.status !== "observed") return entry;
      return {
        ...entry,
        hints: row.hints,
        unavailable: row.unavailable ?? [],
        conditions: row.conditions ?? [],
      };
    }),
  };
}

if (import.meta.main) {
  const [file, date, ...extra] = Bun.argv.slice(2);
  if (!file || !date || extra.length) reject();
  const { checked, pages } = snapshot(await Bun.file(file).text(), date);
  const output = new URL("../sites/gbb/compatibility.json", import.meta.url);
  const formatted = Bun.spawnSync(
    [
      process.execPath,
      "--config=.bunfig.toml",
      "fmt",
      "--no-script",
      "--stdin-filepath=sites/gbb/compatibility.json",
    ],
    {
      stdin: Buffer.from(JSON.stringify({ checked, pages })),
    },
  );
  if (!formatted.success || !formatted.stdout.length)
    throw new Error("Cannot format compatibility directory");
  await Bun.write(output, formatted.stdout);
  console.log(`Prepared ${pages.length} public entries for review.`);
}
