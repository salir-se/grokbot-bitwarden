import { expect, test } from "bun:test";

import { withTrustedFieldsBrowser } from "./trusted-fields-browser.ts";

test("teaching highlights a live field once without reading or changing its contents", async () => {
  // Given: an isolated receiver on a visible HTTPS page with ordinary and open-shadow inputs.
  await withTrustedFieldsBrowser("teaching-content.ts", async (run) => {
    for (const [scenario, kind, form, autocomplete] of [
      ["username", "email", "post", "username"],
      ["password", "password", "post", "current-password"],
      ["code", "tel", "post", "one-time-code"],
      ["non-post", "email", "non_post", "username"],
      ["shadow", "text", "none", "other"],
    ] as const) {
      // When: the trusted worker highlights a field and confirms the same suggestion twice.
      const observed = await run(scenario);

      // Then: only bounded field characteristics return, the indicator disappears and replay fails.
      const field = { kind, form, autocomplete };
      expect(observed).toEqual({
        highlight: field,
        visible: true,
        confirm: field,
        removed: true,
        replay: null,
        touched: false,
      });
    }

    // When: the target or binding changes after a legitimate highlight.
    for (const scenario of [
      "replace",
      "reinsert",
      "marker-moved",
      "clock-rollback",
      "move",
      "redirect",
      "changed",
      "obscure",
      "detached",
      "pagehide",
      "clear",
      "expired",
      "wrong-id",
    ]) {
      const observed = await run(scenario);
      // Then: no stale suggestion survives confirmation.
      expect({ scenario, ...observed }).toMatchObject({
        scenario,
        visible: true,
        confirm: null,
        removed: true,
        replay: null,
        touched: false,
      });
    }
  });
}, 30_000);

test("teaching refuses foreign messages and unsuitable targets", async () => {
  // Given: a private receiver channel with no authority to enter credentials.
  await withTrustedFieldsBrowser("teaching-content.ts", async (run) => {
    // When: a message is forged, malformed, or targets an absent field.
    // Then: foreign messages are ignored and invalid requests get no field data.
    expect(await run("messages")).toEqual({
      ignored: Array(4).fill("ignored"),
      invalid: Array(5).fill(null),
    });

    // And: inactive, covered, incompatible and framed controls are never highlighted.
    for (const scenario of [
      "disabled",
      "readonly",
      "inert",
      "hidden",
      "aria-hidden",
      "covered",
      "mismatch",
      "email-code",
      "frame",
    ]) {
      const observed = await run(scenario, scenario === "frame" ? "/same-frame" : "/standard");
      expect<Record<string, unknown>>({ scenario, ...observed }).toEqual({
        scenario,
        highlight: null,
        visible: false,
        confirm: null,
        removed: true,
        replay: null,
        touched: false,
      });
    }
  });
}, 30_000);
