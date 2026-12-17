import { expect, test } from "bun:test";

import type {
  ChromiumEvent,
  ChromiumTransport,
} from "../../packages/fill-executor/src/chromium-pipe.ts";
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

test("an interrupted Hetzner check keeps only the stable verification screen without field discovery", async () => {
  // Given: the security page disappears before the normal extension preview handshake.
  const { watchVerification } = await import("../website-smoke/verification.ts");
  for (const mode of [
    "security",
    "unrelated",
    "form",
    "new form",
    "changed",
    "other tab",
    "broken image",
  ]) {
    let shots = 0,
      eligible = true;
    let emit: ((event: ChromiumEvent) => void) | undefined;
    const browser: ChromiumTransport = {
      onEvent(listener) {
        emit = listener;
        return () => {
          emit = undefined;
        };
      },
      async call(method) {
        if (method === "Page.enable") return {};
        if (method === "Page.getFrameTree")
          return {
            frameTree: {
              frame: {
                id: "page",
                loaderId: shots && mode === "changed" ? "new" : "first",
                url:
                  eligible && mode !== "unrelated"
                    ? "https://accounts.hetzner.com/login"
                    : "chrome-error://chromewebdata/",
              },
            },
          };
        if (method === "Page.createIsolatedWorld") return { executionContextId: 1 };
        if (method === "Runtime.evaluate")
          return { result: { value: mode !== "form" && !(mode === "new form" && shots) } };
        if (method === "Page.captureScreenshot") {
          shots++;
          return {
            data: Buffer.from(mode === "broken image" ? [1, 2] : [255, 216, 255, 217]).toString(
              "base64",
            ),
          };
        }
        throw Error("Unexpected command");
      },
      async dispatch() {
        throw Error("No field scan");
      },
      async worker() {
        throw Error("No worker");
      },
      async stop() {},
    };
    // When: the first document finishes loading and Chrome later replaces it with an error.
    const finish = await watchVerification(browser, "tab");
    emit?.({
      method: "Page.domContentEventFired",
      sessionId: mode === "other tab" ? "other" : "tab",
    });
    await Bun.sleep(0);
    eligible = false;
    emit?.({ method: "Page.domContentEventFired", sessionId: "tab" });
    const image = await finish();
    // Then: a changed, unrelated or potentially sensitive page cannot become login evidence.
    expect(!!image).toBe(mode === "security");
    expect(shots).toBe(["security", "new form", "changed", "broken image"].includes(mode) ? 1 : 0);
    expect(emit).toBeUndefined();
  }
});

test("ordinary HTTP denials still require matching status and a confirmed preview", async () => {
  // Given: a navigation races a review and the first matching preview becomes stale.
  const { reviewScreenshot } = await import("../review-compatibility.ts");
  const calls: string[] = [];
  let previews = 0;
  let shots = 0;
  const browser: ChromiumTransport = {
    async dispatch(_worker, action) {
      calls.push(String(action));
      if (action === "review") return { status: "http_error", code: ++previews === 1 ? 404 : 403 };
      return action === "confirm" && shots === 2;
    },
    async call(method) {
      calls.push(method);
      return { data: Buffer.from([255, 216, ++shots, 255, 217]).toString("base64") };
    },
    async worker() {
      throw Error("Unexpected worker");
    },
    async stop() {},
  };

  // When: the reviewer captures the denied entry.
  const result = await reviewScreenshot(browser, "worker", "page", 403);

  // Then: only the confirmed denial survives, without fields or any other browser action.
  expect(result).toEqual({ code: 403, fields: [], image: Buffer.from([255, 216, 2, 255, 217]) });
  expect(calls).toEqual([
    "review",
    "review",
    "Page.captureScreenshot",
    "confirm",
    "review",
    "Page.captureScreenshot",
    "confirm",
  ]);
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
