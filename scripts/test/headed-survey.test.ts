import { expect, test } from "bun:test";

import { chromiumLaunchArguments } from "../../packages/fill-executor/src/chromium-pipe.ts";
import { dockerChromiumArguments } from "../docker-chromium.ts";
import { snapshot } from "../update-compatibility.ts";
import { automatedSites, destinations, parseSurvey, waitForObservation } from "../website-smoke.ts";
import { guardRules } from "../website-smoke/guard.ts";

const types = ["main_frame", "sub_frame", "xmlhttprequest"];

test("the default survey keeps its flags, sample and GET/HEAD-only guard", () => {
  // Given: no mode flag.
  // When: the arguments are parsed and the guard rules are built.
  const survey = parseSurvey([]);

  // Then: it is headless over the full sample and blocks both non-GET/HEAD and http://.
  expect(survey.headed).toBe(false);
  expect(survey.sites).toEqual(automatedSites());
  expect(guardRules("default", types)).toEqual([
    {
      id: 1,
      action: { type: "block" },
      condition: { resourceTypes: types, excludedRequestMethods: ["get", "head"] },
    },
    {
      id: 2,
      action: { type: "block" },
      condition: { resourceTypes: types, urlFilter: "|http://" },
    },
  ]);
  expect(parseSurvey(["--baseline"]).sites).toEqual(automatedSites(destinations(["--baseline"])));
});

test("the headed guard keeps the http:// block and allows HTTPS requests of any method", () => {
  // Given: the explicit headed mode.
  // When: its guard rules are built.
  const rules = guardRules("headed", types);

  // Then: only the plain-HTTP rule remains, with no method exclusion.
  expect(rules).toEqual([
    {
      id: 2,
      action: { type: "block" },
      condition: { resourceTypes: types, urlFilter: "|http://" },
    },
  ]);
});

test("headed mode is opt-in, bounded to reviewed site names and rejects unknown flags", () => {
  // Given: the explicit flag with and without a site selection.
  // When: the arguments are parsed.
  const all = parseSurvey(["--headed"]);
  const some = parseSurvey(["--headed", "--sites=Airtable,Cloudflare"]);

  // Then: headed covers the sample, and a selection keeps requested reviewed entries.
  expect(all.headed).toBe(true);
  expect(all.sites).toEqual(automatedSites());
  expect(some.sites.map(({ site }) => site)).toEqual(["Airtable", "Cloudflare"]);
  // And: selections outside headed mode, unknown names, duplicates and repeats are refused.
  for (const bad of [
    ["--sites=Airtable"],
    ["--headed", "--sites=Unknown"],
    ["--headed", "--sites=Airtable,Airtable"],
    ["--headed", "--headed"],
    ["--headed", "--sites="],
    ["--headed", "--baseline", "--sites=Airtable"],
    ["--headed", "--user-agent=x"],
  ])
    expect(() => parseSurvey(bad)).toThrow("DISCOVERY_SAMPLE_INVALID");
});

test("headed Chrome drops only the headless switch and runs under a virtual display", () => {
  // Given: the launch arguments for both modes.
  const headless = chromiumLaunchArguments("/e", "/p");
  const headed = chromiumLaunchArguments("/e", "/p", undefined, true);

  // Then: headless is the default and headed removes just that switch.
  expect(headless).toContain("--headless=new");
  expect(headed).not.toContain("--headless=new");
  expect(headed.filter((arg) => arg !== "--headless=new")).toEqual(
    headless.filter((arg) => arg !== "--headless=new"),
  );
  // And: Docker starts Xvfb with a DISPLAY only for the headed container, the default is unchanged.
  const root = "/owned/scratch";
  const base = {
    root,
    owner: "a".repeat(32),
    uid: 1000,
    gid: 1000,
    docker: "/usr/bin/docker",
  };
  const shell = (args: string[]) => args[args.indexOf("-c") + 1]!;
  const defaultArgs = dockerChromiumArguments(
    base,
    chromiumLaunchArguments(`${root}/e`, `${root}/p`),
    "b".repeat(32),
  );
  const headedArgs = dockerChromiumArguments(
    { ...base, headed: true },
    chromiumLaunchArguments(`${root}/e`, `${root}/p`, undefined, true),
    "b".repeat(32),
  );
  expect(shell(defaultArgs)).toBe(
    'exec /ms-playwright/chromium-1255/chrome-linux64/chrome 3<&0 4>&1 1>/dev/null 2>/dev/null "$@"',
  );
  expect(shell(headedArgs)).toContain("Xvfb");
  expect(shell(headedArgs)).toContain("DISPLAY=");
  // And: a mode mismatch between Chrome's switch and the wrapper is refused.
  expect(() =>
    dockerChromiumArguments(
      { ...base, headed: true },
      chromiumLaunchArguments(`${root}/e`, `${root}/p`),
      "b".repeat(32),
    ),
  ).toThrow();
  expect(() =>
    dockerChromiumArguments(
      base,
      chromiumLaunchArguments(`${root}/e`, `${root}/p`, undefined, true),
      "b".repeat(32),
    ),
  ).toThrow();
});

test("settling mode keeps waiting past an initial HTTP error and scans the replaced page", async () => {
  // Given: a passive check that answers 403 first and then replaces the document.
  let now = 0;
  const pause = async (ms: number) => void (now += ms);
  const observed = {
    status: "observed" as const,
    markers: ["username" as const],
    hints: ["username" as const],
  };
  let reads = 0;
  const read = async () => (++reads < 4 ? { status: "http_error", code: 403 } : observed);

  // When: the default and the settling waits read the same sequence.
  const first = await waitForObservation(
    async () => ({ status: "http_error", code: 403 }),
    () => now,
    pause,
  );
  const settled = await waitForObservation(read, () => now, pause, { settle: true });

  // Then: default returns the error at once; settling returns the final page's observation.
  expect(first).toEqual({ status: "http_error", code: 403 });
  expect(settled).toEqual(observed);
});

test("settling mode reports a persistent HTTP error without scanning and ends by the deadline", async () => {
  // Given: a page that stays at 403.
  let now = 0;
  const pause = async (ms: number) => void (now += ms);

  // When: the settling wait runs.
  const result = await waitForObservation(
    async () => ({ status: "http_error", code: 403 }),
    () => now,
    pause,
    { settle: true },
  );

  // Then: the final status is recorded after the render grace period and within the deadline.
  expect(result).toEqual({ status: "http_error", code: 403 });
  expect(now).toBeGreaterThanOrEqual(5000);
  expect(now).toBeLessThanOrEqual(15000);
});

test("the importer refuses headed rows so they never replace the default survey", () => {
  // Given: a complete run whose rows carry the headed marker.
  const rows = automatedSites().map(({ site }) => ({ site, status: "http_error", code: 403 }));
  const text = (items: unknown[]) => items.map((row) => JSON.stringify(row)).join("\n");
  const headed = rows.map((row) => ({ ...row, mode: "headed" }));

  // When / Then: the default rows import, but any headed row or summary is rejected.
  expect(snapshot(text(rows), "2026-12-14").pages).toHaveLength(100);
  expect(() => snapshot(text(headed), "2026-12-14")).toThrow("Invalid compatibility survey");
  expect(() =>
    snapshot(text([{ ...rows[0], mode: "headed" }, ...rows.slice(1)]), "2026-12-14"),
  ).toThrow();
  expect(() => snapshot(text([...rows, { mode: "headed", observed: 0 }]), "2026-12-14")).toThrow();
});
