import { expect, test } from "bun:test";

import directory from "../../sites/gbb/compatibility.json";
import {
  automatedSites,
  destinations,
  summarize,
  validateObservation,
  waitForObservation,
} from "../website-smoke.ts";

test("the identity provider sample has a fixed HTTPS entry point per sign-in experience", () => {
  // Given: public sign-in pages for distinct identity providers.
  const sites = destinations();
  // When: the entire sample is scheduled.
  // Then: only reviewed account pages can run, without tenant or OAuth query parameters.
  expect(sites).toHaveLength(100);
  expect(directory.pages.map(({ site, host, url }) => [site, host, url])).toEqual(
    sites.map(({ site, url }) => [site, new URL(url).hostname, url]),
  );
  expect(new Set(sites.map(({ url }) => new URL(url).hostname)).size).toBe(sites.length);
  for (const provider of ["Box", "Zoho", "Adobe", "AWS", "Spotify", "Proton"])
    expect(sites.some(({ site }) => site === provider)).toBe(true);
  expect(new Set(sites.map(({ site }) => site)).size).toBe(sites.length);
  expect(sites[0]?.site).toBe("Google");
  expect(new Set(sites.map(({ url }) => url)).size).toBe(sites.length);
  for (const { url } of sites) {
    expect(url).toMatch(/^https:\/\/[a-z0-9.-]+(\/[a-zA-Z0-9_./-]*)?$/);
  }
});

test("developer links avoid recovery forms and retired login paths", () => {
  // Given: three providers whose old links showed a reset form or an error.
  const entries = new Map(destinations().map(({ site, url }) => [site, url]));

  // When: visitors open the reviewed sign-in entry points.
  // Then: each destination starts at its public account page.
  expect(entries.get("HCP Terraform")).toBe("https://app.terraform.io/login");
  expect(entries.get("PagerDuty")).toBe("https://identity.pagerduty.com/");
  expect(entries.get("Chocolatey")).toBe("https://community.chocolatey.org/Users/Account/LogOn");
});

test("AWS visitors can start sign-in without an existing console redirect", () => {
  // Given: a visitor with no AWS session or account-specific link.
  const aws = directory.pages.find(({ site }) => site === "AWS");

  // When: the visitor follows the AWS link from the directory.
  // Then: it opens the public console entry point documented by AWS.
  expect(aws?.url).toBe("https://console.aws.amazon.com/");
});

test("LINE and Kakao use public entry points that start their login flows", () => {
  // Given: a visitor without a private tenant or an existing sign-in transaction.
  const sites = destinations();

  // When: the visitor opens LINE or Kakao from the reviewed sample.
  // Then: LINE offers its Log in action and Kakao initializes its own sign-in context.
  expect(sites.find((row) => row.site === "LINE")?.url).toBe("https://store.line.me/");
  expect(sites.find((row) => row.site === "Kakao")?.url).toBe("https://accounts.kakao.com/");
});

test("the public survey preserves the historical sample and can repeat only the new sites", () => {
  // Given: a reviewer comparing two fixed samples of public sign-in experiences.
  const baseline = destinations(["--baseline"]);
  const additional = destinations(["--additional"]);

  // When: no sample is selected, all reviewed pages run in the same order.
  expect(destinations()).toEqual([...baseline, ...additional]);

  // Then: the historical denominator stays fixed and the expansion adds independent providers.
  expect(baseline).toHaveLength(32);
  expect(baseline.at(-1)?.site).toBe("LINE");
  expect(additional).toHaveLength(68);
  expect(additional[19]?.site).toBe("Vimeo");
  expect(additional[20]?.site).toBe("Vercel");
  for (const provider of ["Mozilla", "Ubuntu One", "Red Hat", "JetBrains", "Kakao", "Nintendo"])
    expect(additional.some(({ site }) => site === provider)).toBe(true);

  // And: no unknown, conflicting or user-provided destination can start a survey.
  for (const args of [["--unknown"], ["--baseline", "--additional"], ["https://example.test/"]])
    expect(() => destinations(args)).toThrow("DISCOVERY_SAMPLE_INVALID");
});

test("discovery counts observable roles separately from missing evidence and passkey hints", () => {
  // Given: one matching page, one missing hint, one unrelated page and a blocked page.
  const observed = { status: "observed", hints: ["username"], markers: ["username", "webauthn"] };
  // When: the release reviewer requests a breakdown.
  const result = summarize(
    [
      observed,
      { ...observed, hints: [] },
      { ...observed, hints: [], markers: [] },
      { status: "http_error" },
    ].map(validateObservation),
  );
  // Then: blocked pages cannot dilute the denominator and WebAuthn autocomplete never becomes a request.
  expect(result.observed).toBe(3);
  expect(result.roles.username).toEqual({
    hinted: 1,
    marked: 2,
    both: 1,
    recognized: 1,
    unavailableOnly: 0,
    missed: 1,
  });
  expect(result.roles.totp.marked).toBe(0);
  expect(result.webauthnMarkers).toBe(2);
  expect(result.statuses.http_error).toBe(1);
});

test("a website report cannot contain page text, field values, or unexpected roles", () => {
  // Given: content outside the closed discovery vocabulary.
  for (const response of [
    null,
    { status: "observed", markers: [], hints: ["passkey"] },
    { status: "observed", markers: [], hints: [], value: "unexpected" },
    { status: "arbitrary" },
    { status: "timeout", url: "unexpected" },
  ]) {
    // When: a browser reply crosses the evidence boundary.
    // Then: only a fixed failure classification is retained.
    expect(validateObservation(response)).toEqual({ status: "invalid" });
  }
});

test("HTTP errors retain only a bounded status code and never count as a measured page", async () => {
  // Given: an entry page returns an HTTP error before field discovery.
  for (const code of [400, 403, 404, 429, 500, 599]) {
    const response = { status: "http_error", code };
    let reads = 0;
    let now = 0;

    // When: the survey receives a main-page failure.
    const result = await waitForObservation(
      async () => {
        reads++;
        return response;
      },
      () => now,
      async (ms) => {
        now += ms;
      },
    );

    // Then: the reason survives without retrying, selecting fields or claiming compatibility.
    expect<unknown>(result).toEqual(response);
    expect(reads).toBe(1);
    expect(summarize([result])).toMatchObject({ observed: 0, statuses: { http_error: 1 } });
  }

  // And: older surveys remain valid, but arbitrary values and response details stay out.
  expect(validateObservation({ status: "http_error" })).toEqual({ status: "http_error" });
  for (const response of [
    ...[null, undefined, "403", 399, 400.5, 600, NaN].map((code) => ({
      status: "http_error",
      code,
    })),
    { status: "http_error", code: 403, message: "unexpected" },
    { status: "navigation_error", code: 403 },
  ]) {
    expect(validateObservation(response)).toEqual({ status: "invalid" });
  }
});

test("visible field restrictions are bounded diagnostic categories", () => {
  // Given: a provider advertising a username on a form the receiver cannot safely use.
  const reply = { status: "observed", markers: ["username"], hints: [], conditions: ["non_post"] };
  // When: the observation is reduced to fixed categories.
  // Then: restrictions survive but arbitrary provider strings cannot leave the browser.
  expect<unknown>(validateObservation(reply)).toEqual(reply);
  expect(validateObservation({ ...reply, conditions: ["untrusted"] })).toEqual({
    status: "invalid",
  });
});

test("visible but refused roles count as recognized and never as eligible", () => {
  // Given: a login page where discovery recognizes a username but issues no handle.
  const row = validateObservation({
    status: "observed",
    hints: [],
    markers: ["username"],
    conditions: ["non_post"],
    unavailable: ["username"],
  });
  // When: this observation enters the provider summary.
  const summary = summarize([row]);
  // Then: the evidence distinguishes recognition, availability and an unrecognized page.
  expect(summary.roles.username).toMatchObject({
    marked: 1,
    hinted: 0,
    both: 0,
    recognized: 1,
    unavailableOnly: 1,
    missed: 0,
  });
});

test("late provider rendering must settle before the page is counted", async () => {
  // Given: the login panel transitions from a transient empty state to a blocked username.
  const loading = {
    status: "observed",
    hints: [],
    markers: ["username"],
    conditions: ["transformed"],
    unavailable: [],
  };
  const settled = { ...loading, unavailable: ["username"] };
  let now = 0;
  let reads = 0;
  const sample = async () => (++reads <= 4 ? loading : settled);

  // When: the first five-second observation is still stale.
  const result = await waitForObservation(
    sample,
    () => now,
    async (ms) => {
      now += ms;
    },
  );

  // Then: the survey waits for consecutive matching samples after the initial render period.
  expect<unknown>(result).toEqual(settled);
  expect(reads).toBe(6);

  // And: a permanently changing page must never be scored by its best observation.
  const unstable = await waitForObservation(
    async () => (++reads % 2 ? loading : settled),
    () => now,
    async (ms) => {
      now += ms;
    },
  );
  expect(unstable).toEqual({ status: "unstable" });
  expect(summarize([unstable]).roles.username.marked).toBe(0);
});

test("an empty page gets the full observation period to render its first control", async () => {
  // Given: a script-owned page has no login controls in its initial render.
  const blank = { status: "observed", hints: [], markers: [] };
  let now = 0;
  const advance = async (ms: number) => {
    now += ms;
  };

  // When: a sign-in hint arrives late and persists.
  const result = await waitForObservation(
    async () => (now < 10000 ? blank : { ...blank, hints: ["username"] }),
    () => now,
    advance,
  );

  // Then: the late control wins over the blank scaffold.
  expect(result).toMatchObject({ hints: ["username"] });

  // And: a permanently blank page is still an observation after the full wait.
  const start = now;
  expect<unknown>(
    await waitForObservation(
      async () => blank,
      () => now,
      advance,
    ),
  ).toEqual(blank);
  expect(now - start).toBe(15000);
});

test("a reviewed public survey can be refreshed without importing arbitrary page data", async () => {
  // Given: a complete run of the reviewed public sample.
  const { snapshot } = await import("../update-compatibility.ts");
  const rows = automatedSites().map(({ site }) => ({ site, status: "http_error", code: 403 }));
  const date = "2026-12-14";
  // When: maintainers import the machine-readable output for a dated update.
  const report = (items: unknown[]) => items.map((row) => JSON.stringify(row)).join("\n");
  const sample = snapshot(report(rows), date);
  // Then: the directory records failures, with domains supplied by the reviewed list only.
  expect(sample.pages[0]).toMatchObject({
    site: "Google",
    host: "accounts.google.com",
    url: "https://accounts.google.com/",
    code: 403,
    status: "http_error",
  });
  expect(sample.pages).toHaveLength(100);
  // And: incomplete runs, duplicates, unknown sites and extra fields cannot replace the directory.
  for (const bad of [
    undefined,
    rows[1],
    { site: "unknown", status: "http_error" },
    { ...rows[0], verified: true },
    { ...rows[0], url: "https://unreviewed.example.test/" },
    { ...rows[0], value: "forbidden" },
  ]) {
    expect(() => snapshot(report(bad ? [bad, ...rows.slice(1)] : rows.slice(1)), date)).toThrow();
  }
  expect(() => snapshot(report(rows), "2026-02-31")).toThrow();
});
