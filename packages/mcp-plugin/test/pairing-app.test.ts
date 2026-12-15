import { describe, expect, test } from "bun:test";

import { approvalsView, formatRequestTime } from "../pairing-app/approvals.ts";
import { formatCode, formatCountdown, sessionView } from "../pairing-app/view-model.ts";

/**
 * The access page view of the binding ceremony, decided without a browser: what each
 * session state shows, when the Approve button exists, and how the code reads aloud.
 */

describe("the access page session view", () => {
  test("an opened page says it is not connected yet and offers no approval", () => {
    // Given: the default session the server reports before anything happened
    // When: the view is built
    const view = sessionView({ state: "opened", account: null, challenge: null });

    // Then: the message names the missing connection and no code is shown before verification
    expect(view.message).toBe("Not connected to Bitwarden yet");
    expect(view.code).toBeNull();
    expect(view.expiresIn).toBeNull();
  });

  test("an unlocked page names the account while verification starts", () => {
    // Given: the page reported Bitwarden unlocked with its display label
    // When: the view is built
    const view = sessionView({
      state: "unlocked",
      account: "oleksandr@example.com",
      challenge: null,
    });

    // Then: the masked account label is shown
    expect(view.message).toBe("Bitwarden unlocked as oleksandr@example.com");
  });

  test("an awaiting page tells the owner the code and the time left", () => {
    // Given: the owner approved, so the server shows a fresh six-digit code
    // When: the view is built with two minutes left
    const view = sessionView({
      state: "awaiting_confirmation",
      account: "oleksandr@example.com",
      challenge: { code: "013507", expiresInMs: 120_000 },
    });

    // Then: the code reads in two groups of three and the expiry counts down
    expect(view.message).toBe("Tell Grok Bot this code: 013-507 — it expires in 2:00");
    expect(view.code).toBe("013-507");
    expect(view.expiresIn).toBe("2:00");
    expect(view.showRenew).toBe(true);
  });

  test("an awaiting page whose code display was lost offers a fresh code instead of a reload", () => {
    // Given: the server still awaits confirmation but no longer shows a code
    // When: the view is built
    const view = sessionView({ state: "awaiting_confirmation", account: null, challenge: null });

    // Then: the page names the Show a new code control and never asks for a reload
    expect(view.message).toContain("Show a new code");
    expect(view.message).not.toContain("Reload");
    expect(view.code).toBeNull();
    expect(view.showRenew).toBe(true);
  });

  test.each(["opened", "unlocked", "awaiting_confirmation"] as const)(
    "%s preserves the unexpired pairing instruction independently of vault custody",
    (state) => {
      // Given: the server still recognizes the original confirmation while local vault keys may be absent.
      const challenge = { code: "123456", expiresInMs: 65_000 };
      // When: the pending session view is rendered.
      const view = sessionView({ state, account: null, challenge });
      // Then: the confirmation and original remaining time remain readable.
      expect(view.code === "123-456").toBe(true);
      expect(view.expiresIn).toBe("1:05");
    },
  );

  test.each([0, -1, Number.NaN, Number.POSITIVE_INFINITY])(
    "invalid confirmation lifetime never displays its code",
    (expiresInMs) => {
      // Given: confirmation metadata has an expired or malformed lifetime.
      const challenge = { code: "123456", expiresInMs };
      // When: the pending view is built.
      const view = sessionView({ state: "awaiting_confirmation", account: null, challenge });
      // Then: the code cannot be shown with a false expiry countdown.
      expect(view.code === null).toBe(true);
      expect(view.expiresIn).toBeNull();
    },
  );

  test("an active page reports the live access, a suspended one asks to unlock again", () => {
    // Given: the owner has already paired this page.
    // When: the owner checks it with live access and again after suspension.
    const active = sessionView({
      state: "active",
      account: "oleksandr@example.com",
      challenge: null,
    });
    const suspended = sessionView({
      state: "suspended",
      account: "oleksandr@example.com",
      challenge: null,
    });

    // Then: each names its situation and neither offers a new code
    expect(active.message).toBe("Access active while this page is connected");
    expect(active.showRenew).toBe(false);
    expect(active.code).toBeNull();
    expect(suspended.message).toBe("Reconnect: unlock Bitwarden again to continue");
    expect(suspended.showRenew).toBe(false);
    expect(suspended.code).toBeNull();
  });

  test("a revoked page tells the owner to ask for a new link and offers no disconnect", () => {
    // Given: the page disconnected for good
    // When: the view is built
    const view = sessionView({ state: "revoked", account: null, challenge: null });

    // Then: the message matches the server's notice and no action remains
    expect(view.message).toBe("This access page was disconnected. Ask Grok Bot for a new link.");
  });

  test("a pairing deadline names the expiry rather than a voluntary disconnect", () => {
    // Given: pairing ended before Grok Bot confirmed the connection.
    const snapshot = {
      state: "revoked" as const,
      account: null,
      challenge: null,
      terminalReason: "pairing_expired" as const,
    };

    // When: the terminal view is built.
    const view = sessionView(snapshot);

    // Then: the owner is asked to restart pairing, with no remaining action or code.
    expect(view.message).toBe("Pairing time expired. Ask Grok Bot for a new link.");
    expect(view.code).toBeNull();
    expect(view.showRenew).toBe(false);
  });

  test("codes and countdowns are formatted for reading aloud", () => {
    // Given: a raw six-digit code and a countdown just under one second past a minute
    // When: each is formatted
    const code = formatCode("999999");
    const countdown = formatCountdown(61_400);
    const elapsed = formatCountdown(0);

    // Then: the groups split and the seconds round up without going negative
    expect(code).toBe("999-999");
    expect(countdown).toBe("1:02");
    expect(elapsed).toBe("0:00");
    expect(formatCode("12345")).toBeNull();
    expect(formatCode("abcdef")).toBeNull();
  });
});

describe("the approvals panel view", () => {
  const NOW = 1_700_000_000_000;
  const timedPolicy = {
    revision: 1,
    allowance: { kind: "timed", grantedAtMs: NOW, expiresAtMs: NOW + 600_000 },
  };
  const untilPolicy = {
    revision: 1,
    allowance: { kind: "until_disconnect", grantedAtMs: NOW, expiresAtMs: null },
  };
  const request = (overrides: Record<string, unknown> = {}) => ({
    id: "r.abcdefghijklmnopqrstuv",
    website: "https://example.com",
    reason: "",
    state: "pending",
    createdAt: NOW,
    expiresAt: NOW + 180_000,
    ...overrides,
  });

  test("ask every time shows no allowance, no stop, and empty lists", () => {
    // Given: the default policy and no requests
    // When: the view is built
    const view = approvalsView({ revision: 0, allowance: null }, [], NOW);

    // Then: the panel stays quiet
    expect(view.mode).toBe("ask_every_time");
    expect(view.allowanceLine).toBeNull();
    expect(view.allowanceCountdown).toBeNull();
    expect(view.showStop).toBe(false);
    expect(view.pending).toEqual([]);
    expect(view.activity).toEqual([]);
  });

  test("an active timed allowance shows its countdown and a prominent Stop", () => {
    // Given: a ten-minute allowance granted five minutes ago
    // When: the view is built
    const view = approvalsView(timedPolicy, [], NOW + 300_000);

    // Then: the owner sees the mode, the time left, and the Stop control
    expect(view.mode).toBe("allow_all_timed");
    expect(view.allowanceCountdown).toBe("5:00");
    expect(view.allowanceLine).toContain("5:00");
    expect(view.showStop).toBe(true);
  });

  test("until disconnect shows the allowance without any countdown", () => {
    // Given: an until-disconnect allowance a day old
    // When: the view is built
    const view = approvalsView(untilPolicy, [], NOW + 86_400_000);

    // Then: the allowance is still shown, with no timer and the Stop control
    expect(view.mode).toBe("allow_all_until_disconnect");
    expect(view.allowanceLine).toContain("until you disconnect");
    expect(view.allowanceCountdown).toBeNull();
    expect(view.showStop).toBe(true);
  });

  test("an expired allowance reads as ask every time and offers no stop", () => {
    // Given: a timed allowance exactly at its expiry
    // When: the view is built at that boundary
    const view = approvalsView(timedPolicy, [], NOW + 600_000);

    // Then: the panel is back to ask every time
    expect(view.mode).toBe("ask_every_time");
    expect(view.allowanceLine).toBeNull();
    expect(view.showStop).toBe(false);
  });

  test("pending requests are listed with the website, the reason, and the three-minute countdown", () => {
    // Given: two pending requests, the newest first as the server sends them
    const requests = [
      request({ website: "https://second.example.com", createdAt: NOW + 1 }),
      request({
        website: "https://first.example.com",
        reason: "Filling the audit form",
        createdAt: NOW,
      }),
    ];

    // When: the view is built one second after the first arrived
    const view = approvalsView({ revision: 0, allowance: null }, requests, NOW + 6_000);

    // Then: both are shown in arrival order with their countdowns
    expect(view.pending.map((item) => item.website)).toEqual([
      "https://first.example.com",
      "https://second.example.com",
    ]);
    expect(view.pending[0]!.countdown).toBe("2:54");
    expect(view.pending[0]!.reason).toBe("Filling the audit form");
    expect(view.pending[0]!.id).toBe("r.abcdefghijklmnopqrstuv");
  });

  test("the activity list shows the outcomes newest first and never implies a sign-in", () => {
    // Given: decided and auto-approved and expired requests
    const requests = [
      request({ state: "auto_approved" }),
      request({ state: "denied", createdAt: NOW + 1 }),
      request({ state: "expired", createdAt: NOW + 2 }),
      request({ state: "approved", createdAt: NOW + 3 }),
      request({ state: "pending", expiresAt: NOW - 1, createdAt: NOW + 4 }),
    ];

    // When: the view is built
    const view = approvalsView({ revision: 0, allowance: null }, requests, NOW + 10_000);

    // Then: each terminal outcome has its plain words, newest first, with nothing about signing in
    expect(view.activity.map((item) => item.outcome)).toEqual([
      "Approved by an allowance",
      "Denied",
      "Expired",
      "Approved by you",
    ]);
    const text = JSON.stringify(view);
    expect(text).not.toContain("signed in");
    expect(text).not.toContain("sign-in");
    expect(text).not.toContain("credential");
    expect(text).not.toContain("password");
    for (const item of view.activity) {
      expect(typeof formatRequestTime(NOW)).toBe("string");
      expect(item.time.length).toBeGreaterThan(0);
    }
  });

  test("a request can never change the mode, and wrongly shaped requests are ignored", () => {
    // Given: an ask-every-time policy and a pile of requests with hostile or broken shapes
    const requests = [
      request({ state: "allow_all_until_disconnect" }),
      request({ extra: true }),
      "not a request",
      null,
      request({ id: "no-prefix", state: "approved" }),
      request({ website: "http://example.com", state: "approved" }),
      {
        id: "r.abcdefghijklmnopqrstuv",
        website: "https://example.com",
        reason: "",
        state: "approved",
      },
      42,
    ];

    // When: the view is built
    const view = approvalsView({ revision: 0, allowance: null }, requests, NOW);

    // Then: the mode is untouched and none of the malformed entries is listed
    expect(view.mode).toBe("ask_every_time");
    expect(view.pending).toEqual([]);
    expect(view.activity).toEqual([]);

    // And: the same holds with an active allowance on the room side
    const allowed = approvalsView(untilPolicy, requests, NOW);
    expect(allowed.mode).toBe("allow_all_until_disconnect");
    expect(allowed.pending).toEqual([]);
    expect(allowed.activity).toEqual([]);
  });
});
