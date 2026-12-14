import { expect, test } from "bun:test";

import { withTrustedFieldsBrowser } from "./trusted-fields-browser.ts";

test("segmented authenticator codes use one approved field and stop on expiry or unsafe changes", async () => {
  // Given: Chrome shows a six-digit POST fieldset or an eight-digit form-less group with focus advance.
  await withTrustedFieldsBrowser("segmented-content.ts", async (run) => {
    const untouched = { unrelatedUntouched: true, submissions: 0 };
    const approved = {
      ...untouched,
      handles: 1,
      hints: 1,
      selectable: 1,
      replay: "FIELD_REQUEST_REFUSED",
    };
    for (const [scenario, size] of [
      ["six", 6],
      ["eight", 8],
      ["reference", 6],
    ] as const) {
      // When: the receiver enters a current code with leading zeroes.
      const observed = await run(scenario);

      // Then: each box receives exactly its digit once without submitting or affecting other fields.
      expect<Record<string, unknown>>({ scenario, ...observed }).toEqual({
        scenario,
        ...approved,
        outcome: ["totp"],
        inputEvents: size,
        matched: true,
        untouched: false,
        remainingEmpty: false,
      });
    }

    // When: the group is ambiguous, unsupported, or unsafe for credential input.
    const unsafe = [
      "search",
      "seven",
      "numeric-only",
      "generic",
      "reference-duplicate",
      "reference-missing",
      "reference-conflict",
      "sms",
      "recovery",
      "alternate",
      "wrong-purpose",
      "wrong-type",
      "missing-numeric",
      "wrong-length",
      "hidden",
      "disabled",
      "foreign",
      "prefilled",
      "card",
      "payment",
      "pin",
      "password",
      "postal",
      "username-alias",
      "get",
      "cross-origin",
    ];
    const observations: Record<string, unknown>[] = [];
    for (const scenario of unsafe) observations.push({ scenario, ...(await run(scenario)) });
    // Then: no code is offered, even when a caller attempts every handle directly.
    expect(observations).toEqual(
      unsafe.map((scenario) => ({
        scenario,
        ...untouched,
        hints: 0,
        selectable: 0,
        inputEvents: 0,
        untouched: true,
      })),
    );

    // When: a prepared group no longer matches the code, authorization deadline, or page.
    for (const scenario of [
      "short-code",
      "long-code",
      "expired",
      "replaced",
      "switched",
      "reference-switched",
      "ownership",
      "reorder",
      "revoked",
    ]) {
      // Then: the receiver refuses before any digit reaches the page.
      expect<Record<string, unknown>>({ scenario, ...(await run(scenario)) }).toEqual({
        scenario,
        ...approved,
        outcome: "FIELD_REQUEST_REFUSED",
        inputEvents: 0,
        matched: false,
        untouched: true,
        remainingEmpty: true,
      });
    }

    // When: a possible effect precedes expiry, replacement, or unexpected focus movement.
    for (const scenario of ["expired-after", "changed-after", "focus-escape", "revoked-after"]) {
      // Then: report uncertainty, stop after one digit and reject replay.
      expect<Record<string, unknown>>({ scenario, ...(await run(scenario)) }).toEqual({
        scenario,
        ...approved,
        outcome: "FIELD_INPUT_UNKNOWN",
        inputEvents: 1,
        matched: false,
        untouched: false,
        remainingEmpty: true,
      });
    }
  });
}, 60_000);
