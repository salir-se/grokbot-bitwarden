import { expect, test } from "bun:test";

import { directoryRows } from "../../sites/gbb/src/compatibility.ts";
import { gallery, reviewFields, reviewSites } from "../review-compatibility.ts";

test("the private review includes every unresolved directory row at its fixed public entry point", () => {
  // Given: reviewed extra steps can resolve an initially empty entry page.
  const rows = directoryRows();

  // When: the reviewer starts a capture.
  const sites = reviewSites(rows);

  // Then: only unresolved pages run, including failed HTTP checks.
  expect(sites.map((r) => r.site)).toEqual(
    rows.filter((r) => !["selectable", "verified"].includes(r.state)).map((r) => r.site),
  );
  expect(sites.some((r) => r.state === "failed")).toBe(true);

  // And: a changed link cannot redirect the probe to a custom destination.
  expect(() => reviewSites([{ ...sites[0]!, url: "https://other.example/" }])).toThrow();
});

test("private screenshots have closed field reasons and no arbitrary diagnostic data", () => {
  // Given: a recognized field with an unsafe form and a failed page.
  const fields = reviewFields([{ role: "username", state: "non_post" }]);

  // When: the reviewer opens the gallery offline.
  const html = gallery([
    { site: "Example", state: "blocked", fields, file: "01.jpg" },
    { site: "Error", state: "failed", fields: [], file: "02.jpg", code: 403, detail: "Blank page" },
    { site: "Missing", state: "missing", fields: [] },
  ]);

  // Then: field reasons and HTTP status are distinct from a missing screenshot.
  expect(html).toContain("Form lacks POST");
  expect(html).toContain("HTTP 403");
  expect(html).toContain("Blank page");
  expect(html).toContain("Capture unavailable");
  expect(html.match(/<img /g)).toHaveLength(2);

  // And: arbitrary page labels, extra data and oversized replies are rejected.
  for (const entry of [
    { role: "username", state: "foreign" },
    { role: "foreign", state: "covered" },
    { role: "password", state: "covered", value: "private" },
  ])
    expect(() => reviewFields([entry])).toThrow();
  expect(() => reviewFields(Array(21).fill({ role: "username", state: "covered" }))).toThrow();
});

test("preparation selects only reviewed cookie dialogs and reports the extra step privately", () => {
  // Given: cookie setup is distinct from navigating to a login method.
  const rows = directoryRows();

  // When: the reviewer asks for the dedicated setup run.
  const sites = reviewSites(rows, true);
  const html = gallery([
    {
      site: "Zoom",
      state: "selectable",
      file: "zoom.jpg",
      fields: [{ role: "username", state: "selectable" }],
      preparation: ["Decline Cookies"],
      before: "initial.jpg",
    },
    {
      site: "Facebook",
      state: "blocked",
      file: "after.jpg",
      fields: [],
      preparation: ["Decline optional cookies"],
      before: "before.jpg",
    },
  ]);

  // Then: it includes successful and still-blocked cookie cases without visiting other pages.
  expect(sites.map((r) => r.site).sort()).toEqual([
    "Aiven",
    "DigitalOcean",
    "Facebook",
    "Heroku",
    "Red Hat",
    "Stripe",
    "Zoom",
  ]);
  expect(html).toContain("Decline optional cookies");
  expect(html).toContain("before.jpg");
  expect(html).toContain("zoom.jpg");
  expect(html).not.toContain("No clicks");
});

test("the private review distinguishes owner-only username approval from a block", () => {
  // Given: the reviewer captured a selectable username on a GET form.
  const fields = reviewFields([{ role: "username", state: "owner_get" }]);

  // When: the reviewer opens the private screenshot gallery.
  const html = gallery([{ site: "Example", state: "selectable", fields, file: "01.jpg" }]);

  // Then: the legend and the field caption both explain the extra decision.
  expect(html).toContain("Blocked or owner approval required");
  expect(html).toContain("Owner approval · GET may expose username in URL");
});
