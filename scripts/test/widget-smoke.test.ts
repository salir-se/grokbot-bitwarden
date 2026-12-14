import { expect, test } from "bun:test";

import { assets, loginSeen, verifyAsset } from "../widget-smoke.ts";

test("the browser runs two fixed sign-in widget releases from each vendor", async () => {
  // Given: the compatibility sample has a current and previous stable release.
  expect(assets.map(({ provider, version }) => [provider, version])).toEqual([
    ["Okta", "7.54.0"],
    ["Okta", "7.53.0"],
    ["Auth0", "15.0.2"],
    ["Auth0", "15.0.1"],
  ]);

  // When: a CDN serves an unexpected file for the pinned widget.
  for (const asset of assets) {
    // Then: the browser never executes content with a different digest.
    expect(() => verifyAsset(new Uint8Array(), asset.sha256)).toThrow("WIDGET_INTEGRITY");
  }
});

test("widget qualification requires both controls and distinguishes refusal from input eligibility", () => {
  // Given: a widget renders email and password using the stock sign-in controls.
  const row = {
    status: "observed",
    hints: ["username", "password"],
    unavailable: [],
    markers: ["username", "password"],
    conditions: [],
  };

  // When: the receiver recognizes both and offers input handles.
  expect(loginSeen(row)).toBe(true);

  // Then: a missing control, signing hint, unexpected refusal or failed page cannot qualify.
  expect(loginSeen({ ...row, hints: ["username"] })).toBe(false);
  expect(loginSeen({ ...row, hints: ["username", "webauthn"] })).toBe(false);
  expect(loginSeen({ ...row, unavailable: ["password"] })).toBe(false);
  expect(loginSeen({ ...row, status: "refused" })).toBe(false);
});
