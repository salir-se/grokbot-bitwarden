import { expect, test } from "bun:test";

import { withTrustedFieldsBrowser } from "./trusted-fields-browser.ts";

test("translated login panels require visible, stationary fields in the top document", async () => {
  // Given: Chrome renders centered and translated login panels on a local HTTPS origin.
  await withTrustedFieldsBrowser("transform-content.ts", async (run) => {
    for (const scenario of ["identity", "centered", "individual", "translated"]) {
      // When: the approved controls remain stationary, visible and reachable.
      // Then: both fields receive the intended values and the conditional marker survives.
      expect<Record<string, unknown>>({ scenario, ...(await run(scenario)) }).toEqual({
        scenario,
        handles: 2,
        webauthn: true,
        matched: true,
      });
    }

    // When: an account input has a matching explicit username label.
    // Then: the paired fields receive their approved values exactly as on a conventional login.
    expect(await run("account")).toEqual({ handles: 2, webauthn: false, matched: true });

    // And: a label that later contradicts the account wording no longer matters, because the
    // field still sits directly before the password, as in the Bitwarden extension.
    expect(await run("account-on-focus")).toEqual({ handles: 2, webauthn: false, matched: true });

    // And: a translated form with no explicit POST reports only unavailable roles.
    expect(await run("unavailable")).toEqual({
      handles: 0,
      unavailable: ["username", "password"],
      webauthn: true,
    });

    // When: a second submitter changes the destination of a same-origin POST.
    // Then: the visible roles remain discoverable but no handle can be selected.
    expect(await run("alternate-action")).toEqual({
      handles: 0,
      unavailable: ["username", "password"],
      webauthn: true,
    });

    // When: an overlay covers an otherwise rendered in-viewport login.
    // Then: the site can advertise credentials but cannot receive any input.
    for (const blocked of ["covered", "aria-ancestor"])
      expect(await run(blocked)).toEqual({
        handles: 0,
        unavailable: ["username", "password"],
        webauthn: true,
      });

    // When: the target is unsafe or the panel is hidden or animated.
    for (const scenario of [
      "foreign",
      "foreign-alternate",
      "hidden-alternate",
      "rotate",
      "scale",
      "mirror",
      "depth",
      "perspective",
      "animated",
      "outside",
      "hidden",
      "aria-input",
      "empty-content",
    ]) {
      // Then: no field handle or marker is returned.
      expect<Record<string, unknown>>({ scenario, ...(await run(scenario)) }).toEqual({
        scenario,
        handles: 0,
        unavailable: [],
        webauthn: false,
      });
    }
    // And: even a one-pixel translation of a same-origin frame remains unsupported.
    expect(await run("frame", "/same-frame")).toEqual({
      handles: 0,
      state: "FIELD_REQUEST_REFUSED",
      usernameInput: false,
      passwordInput: false,
    });

    // When: the translated panel moves or changes purpose after discovery.
    for (const scenario of [
      "purpose-on-focus",
      "aria-on-focus",
      "move-before-prepare",
      "move-on-focus",
      "move-on-input",
    ]) {
      // Then: input stops immediately, preserving uncertainty after the first possible effect.
      const partial = scenario === "move-on-input";
      expect<Record<string, unknown>>({ scenario, ...(await run(scenario)) }).toEqual({
        scenario,
        handles: 2,
        state: partial ? "FIELD_INPUT_UNKNOWN" : "FIELD_REQUEST_REFUSED",
        usernameInput: partial,
        passwordInput: false,
      });
    }
  });
}, 60_000);
