import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type {
  ChromiumEvent,
  ChromiumTransport,
} from "../../packages/fill-executor/src/chromium-pipe.ts";
import { directoryRows } from "../../sites/gbb/src/compatibility.ts";
import { gallery, reviewFields, reviewSites } from "../review-compatibility.ts";
import { validateObservation } from "../website-smoke.ts";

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

test("private entry reviews distinguish provider fields from the starting site", async () => {
  // Given: a provider can show its login page, an authorization screen or an unrelated redirect.
  const { isGitHubLogin } = await import("../review-entries.ts");
  // When: the reviewer asks for screenshots after the provider choice.
  // Then: only the exact HTTPS login screen qualifies and no redirect parameters appear in the report.
  expect(isGitHubLogin("https://github.com/login?return_to=fixture")).toBe(true);
  for (const url of [
    "https://github.com/login/oauth/authorize",
    "https://github.com.example/login",
    "https://github.com:444/login",
    "http://github.com/login",
    "https://example@github.com/login",
  ])
    expect(isGitHubLogin(url)).toBe(false);
  const html = gallery(
    [
      {
        site: "Travis CI via GitHub",
        state: "selectable",
        fields: [{ role: "username", state: "selectable" }],
        file: "github.jpg",
      },
    ],
    new Date(),
    "entries",
  );
  expect(html).toContain("Travis CI via GitHub");
  expect(html).toContain("No credentials entered");
  expect(html).not.toContain("No clicks");
});

test("the review waits for a new GitHub document and refuses mismatched field evidence", async () => {
  // Given: Chrome still shows the provider picker for the first poll after the click.
  const { captureSteps } = await import("../review-entries.ts");
  const entry = "https://app.travis-ci.com/signin";
  const github = "https://github.com/login?return_to=fixture";
  const empty = { status: "observed", hints: [], markers: [] } as const;
  const folder = await mkdtemp(join(tmpdir(), "entry-test-"));
  try {
    let run = 0;
    for (const mode of [
      "success",
      "changed",
      "permission",
      "renderer",
      "decline",
      "denial",
      "nintendo",
    ] as const) {
      const start = mode === "nintendo" ? "https://accounts.nintendo.com/" : entry;
      let url = start,
        actions = 0,
        reads = 0;
      let notify: ((event: ChromiumEvent) => void) | undefined;
      const browser: ChromiumTransport = {
        onEvent(listener) {
          notify = listener;
          return () => {
            notify = undefined;
          };
        },
        async call(method) {
          if (method === "Page.enable") return {};
          if (method === "Page.getFrameTree") {
            if (actions === 2 && url === start)
              throw Error("Chromium command deadline (Page.getFrameTree)");
            return {
              frameTree: { frame: { id: "top", url, loaderId: url === start ? "one" : "two" } },
            };
          }
          if (method === "Page.createIsolatedWorld") return { executionContextId: 1 };
          if (method === "Runtime.evaluate") {
            actions++;
            return { result: { value: mode !== "decline" } };
          }
          if (method === "Page.captureScreenshot")
            return { data: Buffer.from([255, 216, 255, 217]).toString("base64") };
          throw Error("Unexpected call");
        },
        async dispatch(_, command) {
          if (command === "confirm") return true;
          if (command === "review")
            return mode === "denial"
              ? { status: "http_error", code: 403 }
              : url === github
                ? [{ role: "username", state: "selectable" }]
                : [];
          reads++;
          if (actions === 2 && mode === "renderer") throw Error("Chromium command rejected");
          if (actions === 2 && url !== github) throw Error("Read before arrival");
          return url === github && mode !== "changed" ? { ...empty, hints: ["username"] } : empty;
        },
        async worker() {
          throw Error("unexpected worker");
        },
        async stop() {},
      };
      // When: a fresh observation is compared to the preview at each step.
      const rows = await captureSteps(
        folder,
        start,
        ++run,
        browser,
        "worker",
        "page",
        mode === "denial"
          ? { status: "http_error", code: 403 }
          : { status: "observed", hints: [], markers: [] },
        async () => {
          if (actions !== 2 || url !== start || !notify) return;
          url = mode === "permission" ? "https://github.com/login/oauth/authorize" : github;
          const navigated = (frame: object) =>
            notify?.({ method: "Page.frameNavigated", sessionId: "page", params: { frame } });
          navigated({ parentId: "top", url: "https://other.invalid", loaderId: "child" });
          navigated({ id: "top", url, loaderId: "two" });
        },
        async (read) => validateObservation(await read()),
      );
      // Then: only matching fields at the exact provider count. No redirect URL leaves the browser.
      expect(rows.map((r) => r.state)).toEqual(
        mode === "denial"
          ? ["failed"]
          : mode === "nintendo"
            ? ["missing"]
            : mode === "decline"
              ? ["missing", "failed"]
              : ["missing", "missing", mode === "success" ? "selectable" : "failed"],
      );
      expect(actions).toBe(
        mode === "denial" || mode === "nintendo" ? 0 : mode === "decline" ? 1 : 2,
      );
      expect(reads).toBe(
        mode === "success" || mode === "changed" || mode === "renderer"
          ? 2
          : mode === "permission"
            ? 1
            : 0,
      );
      expect(notify).toBeUndefined();
      expect(JSON.stringify(rows)).not.toContain("return_to");
      if (mode === "success")
        expect(rows[2]?.fields).toEqual([{ role: "username", state: "selectable" }]);
      if (mode === "renderer") expect(rows[2]?.detail).toBe("Could not read the provider fields");
      if (mode === "changed" || mode === "permission") expect(rows[2]?.file).toBeUndefined();
    }
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
});
