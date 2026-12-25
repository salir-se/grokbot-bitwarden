import { expect, test } from "bun:test";

import { chromiumLaunchArguments } from "../../packages/fill-executor/src/chromium-pipe.ts";
import {
  agreedResult,
  assistedOptions,
  assistedSite,
  awaitOwner,
  onReviewedSite,
  unreadableAnswer,
} from "../assisted-check.ts";
import { snapshot } from "../update-compatibility.ts";
import { validateObservation } from "../website-smoke.ts";

const checking = {
  status: "observed",
  markers: [],
  hints: [],
  conditions: ["human_check"],
  unavailable: [],
};
const form = {
  status: "observed",
  markers: ["username"],
  hints: ["username"],
  conditions: [],
  unavailable: [],
};
const unrecognized = { ...form, hints: [], conditions: ["text_control"] };

/** Replays what the page would show over time. The last entry repeats. */
function visit(screens: unknown[]) {
  let time = 0;
  let index = 0;
  return awaitOwner(
    async () => screens[Math.min(index++, screens.length - 1)],
    () => time,
    async (ms) => {
      time += ms;
    },
  ).then((result) => ({ result, waited: time }));
}

test("the check waits while the owner completes verification, then records the settled fields", async () => {
  // Given: a refusal, then a bot check, then the real sign-in form.
  const screens = [{ status: "http_error", code: 403 }, checking, checking, form, form];

  // When: the owner works through it in the visible window.
  const { result } = await visit(screens);

  // Then: only the final form counts.
  expect(result).toEqual(validateObservation(form));
});

test("one passing glimpse of a field is not evidence", async () => {
  // Given: a form that disappears again straight away.
  // When: the page goes back to the bot check until the time runs out.
  const { result, waited } = await visit([form, checking]);

  // Then: the bot check is the result, after the full five minutes.
  expect(result).toEqual(validateObservation(checking));
  expect(waited).toBeGreaterThanOrEqual(300_000);
});

test("a visible form we fail to recognize is reported instead of waiting forever", async () => {
  // Given: the owner reached a form with a text box that has no recognized role.
  const { result, waited } = await visit([checking, unrecognized]);

  // Then: that gap is recorded after a short settling period, so a rule can be written for it.
  expect(result).toEqual(validateObservation(unrecognized));
  expect(waited).toBeLessThan(60_000);
});

test("an unfocused window keeps waiting rather than failing the site", async () => {
  // Given: the owner briefly switches to another window, where discovery is refused.
  const refused = { status: "refused", markers: ["username"], hints: [], conditions: [] };

  // When: they come back to the sign-in form.
  const { result } = await visit([refused, refused, refused, form, form]);

  // Then: the interruption leaves no trace in the result.
  expect(result).toEqual(validateObservation(form));
});

test("fields on another company's page never count for the reviewed site", () => {
  // Given: Hetzner signs in on a sibling host, while an identity provider is somebody else.
  const entry = "https://console.hetzner.com/";

  // Then: only the same registrable HTTPS domain qualifies.
  expect(onReviewedSite(entry, "https://accounts.hetzner.com/login")).toBe(true);
  for (const other of [
    "https://accounts.google.com/",
    "https://hetzner.com.example.org/",
    "http://accounts.hetzner.com/",
    "about:blank",
    "",
    undefined,
  ])
    expect(onReviewedSite(entry, other)).toBe(false);
});

test("two fresh visits must agree before a result is reported", () => {
  // Given: the same roles seen twice, then a second visit that differs.
  const seen = validateObservation(form);
  const both = validateObservation({ ...form, hints: ["password", "username"] });
  const reordered = validateObservation({ ...form, hints: ["username", "password"] });

  // Then: agreement ignores order, and disagreement or silence is unstable.
  expect(agreedResult([seen, seen])).toEqual(seen);
  expect(agreedResult([both, reordered])).toEqual(both);
  expect(agreedResult([seen, both])).toEqual({ status: "unstable" });
  expect(agreedResult([seen])).toEqual({ status: "unstable" });
});

test("only one exactly named reviewed site can be opened", () => {
  // Given: the reviewed sample.
  expect(assistedSite(["--site=PayPal"])).toEqual({
    site: "PayPal",
    url: "https://www.paypal.com/signin",
  });

  // Then: a free address, unknown name, extra option or empty request is refused.
  for (const args of [
    [],
    ["--site=Unknown"],
    ["--site=https://example.com"],
    ["--site=PayPal", "--site=Etsy"],
    ["--site=PayPal", "--headed"],
  ])
    expect(() => assistedSite(args)).toThrow("ASSISTED_SITE_INVALID");
});

test("a saved form draft goes only to the private output folder", () => {
  // Given: an owner who also wants the form as an offline test.
  expect(assistedOptions(["--site=Hetzner Cloud", "--save-form"])).toEqual({
    site: "Hetzner Cloud",
    url: "https://console.hetzner.com/",
    draft: "hetzner-cloud.html",
  });

  // Then: saving is off unless requested, and the site rules still apply.
  expect(assistedOptions(["--site=PayPal"]).draft).toBeUndefined();
  expect(() => assistedOptions(["--save-form"])).toThrow("ASSISTED_SITE_INVALID");
  expect(() => assistedOptions(["--site=eBay", "--save-form"])).toThrow("SITE_CHECKED_BY_HAND");
});

test("an assisted result can never enter the public directory by import", () => {
  // Given: the line the command prints.
  const row = { site: "PayPal", mode: "assisted", visits: 2, ...validateObservation(form) };

  // Then: the survey importer rejects it.
  expect(() => snapshot(JSON.stringify(row), "2026-12-21")).toThrow("Invalid compatibility survey");
  expect(unreadableAnswer.status).toBe("browser_error");
});

test("the owner's own computer keeps Chrome's sandbox", () => {
  // Given: disposable containers need the sandbox switched off, a desktop does not.
  const container = chromiumLaunchArguments("/e", "/p", undefined, true);
  const desktop = chromiumLaunchArguments("/e", "/p", undefined, true, true);

  // Then: the desktop launch differs only by keeping that protection.
  expect(container).toContain("--no-sandbox");
  expect(desktop).toEqual(container.filter((arg) => arg !== "--no-sandbox"));
});
