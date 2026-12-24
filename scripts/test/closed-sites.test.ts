import { expect, test } from "bun:test";

import { closedSites } from "../../sites/gbb/src/closed-sites.ts";
import { directoryRows } from "../../sites/gbb/src/compatibility.ts";
import { assistedSite } from "../assisted-check.ts";
import { reviewSites } from "../review-compatibility.ts";
import { snapshot } from "../update-compatibility.ts";
import { automatedSites, destinations, outcome, parseSurvey, summarize } from "../website-smoke.ts";
import { recipes } from "../website-smoke/recipes.ts";

const names: string[] = closedSites.map(({ site }) => site);

test("no command opens a website that forbids automated visits", () => {
  // Given: eBay and Reddit ask automated tools to stay away.
  expect(names).toEqual(["eBay", "Reddit"]);

  // When: any survey, review or assisted visit chooses its pages.
  const planned = [
    ...[[], ["--baseline"], ["--additional"], ["--headed"]].map((args) => parseSurvey(args).sites),
    automatedSites(),
    reviewSites(),
    reviewSites(directoryRows(), true),
    recipes,
  ].flat();

  // Then: neither site is among them.
  expect(planned.filter(({ site }) => names.includes(site))).toEqual([]);
  expect(automatedSites()).toHaveLength(98);

  // And: asking for one by name says why instead of opening it.
  for (const name of names) {
    expect(() => parseSurvey(["--headed", "--sites=" + name])).toThrow("SITE_CHECKED_BY_HAND");
    expect(() => assistedSite(["--site=" + name])).toThrow("SITE_CHECKED_BY_HAND");
  }
});

test("a new survey lists closed websites without claiming to have visited them", () => {
  // Given: a complete run of the websites we may open.
  const rows = automatedSites().map(({ site }) => ({ site, status: "http_error", code: 503 }));
  const text = (list: object[]) => list.map((row) => JSON.stringify(row)).join("\n");

  // When: it is imported.
  const { pages } = snapshot(text(rows), "2026-12-30");

  // Then: all 100 entries keep their order, and closed ones carry no result.
  expect(pages.map(({ site }) => site)).toEqual(destinations().map(({ site }) => site));
  expect(pages.find(({ site }) => site === "eBay")).toEqual({
    site: "eBay",
    host: "signin.ebay.com",
    url: "https://signin.ebay.com/",
    status: "by_hand",
  });

  // And: a run that did visit one is rejected.
  const all = destinations().map(({ site }) => ({ site, status: "http_error", code: 503 }));
  expect(() => snapshot(text(all), "2026-12-30")).toThrow("Invalid compatibility survey");
});

test("a survey separates a site that blocked us from fields we failed to detect", () => {
  // Given: one example of each way a visit can end.
  const seen = { status: "observed" as const, markers: [], hints: [], unavailable: [] };
  const rows = {
    detected: { ...seen, markers: ["username" as const], hints: ["username" as const] },
    detected_blocked: { ...seen, unavailable: ["password" as const] },
    // The visible form has a username, and the extension missed or refused it.
    missed: { ...seen, markers: ["username" as const] },
    missed_refused: { status: "refused" as const, markers: ["password" as const], hints: [] },
    no_form: { ...seen, conditions: ["embedded_panel"] },
    blocked_check: { ...seen, conditions: ["human_check"] },
    blocked_status: { status: "http_error" as const, code: 403 },
    blocked_rate: { status: "http_error" as const, code: 429 },
    unreachable: { status: "http_error" as const, code: 503 },
    unreachable_time: { status: "timeout" as const },
  };

  // Then: each lands in one group, named after what a maintainer should do next.
  for (const [name, row] of Object.entries(rows))
    expect([name, outcome(row)]).toEqual([
      name,
      (["no_form"].includes(name) ? name : name.split("_")[0]) as ReturnType<typeof outcome>,
    ]);

  // And: the summary counts them, so a refusal never looks like a detector fault.
  expect(summarize(Object.values(rows)).outcomes).toEqual({
    detected: 2,
    missed: 2,
    no_form: 1,
    blocked: 3,
    unreachable: 2,
  });
});
