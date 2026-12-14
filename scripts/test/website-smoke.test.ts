import { expect, test } from "bun:test";

import {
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
  expect(sites).toHaveLength(32);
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
  expect(result.roles.username).toEqual({ hinted: 1, marked: 2, both: 1, recognized: 1 });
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
  expect(summary.roles.username).toMatchObject({ marked: 1, hinted: 0, both: 0, recognized: 1 });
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
