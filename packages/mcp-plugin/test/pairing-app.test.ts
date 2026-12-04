import { describe, expect, test } from "bun:test";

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

    // Then: the message names the missing connection and no button approves anything
    expect(view.message).toBe("Not connected to Bitwarden yet");
    expect(view.showApprove).toBe(false);
    expect(view.showDisconnect).toBe(true);
    expect(view.code).toBeNull();
    expect(view.expiresIn).toBeNull();
  });

  test("an unlocked page names the account and shows the Approve button", () => {
    // Given: the page reported Bitwarden unlocked with its display label
    // When: the view is built
    const view = sessionView({
      state: "unlocked",
      account: "oleksandr@example.com",
      challenge: null,
    });

    // Then: the label is shown and the owner can approve Grok Bot
    expect(view.message).toBe("Bitwarden unlocked as oleksandr@example.com");
    expect(view.showApprove).toBe(true);
    expect(view.showDisconnect).toBe(true);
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
    expect(view.showApprove).toBe(false);
    expect(view.showRenew).toBe(true);
    expect(view.showDisconnect).toBe(true);
  });

  test("an awaiting page whose code display was lost offers a fresh code instead of a reload", () => {
    // Given: the server still awaits confirmation but no longer shows a code
    // When: the view is built
    const view = sessionView({ state: "awaiting_confirmation", account: null, challenge: null });

    // Then: the page names the Show a new code control and never asks for a reload
    expect(view.message).toContain("Show a new code");
    expect(view.message).not.toContain("Reload");
    expect(view.code).toBeNull();
    expect(view.showApprove).toBe(false);
    expect(view.showRenew).toBe(true);
  });

  test("an active page reports the live access, a suspended one asks to unlock again", () => {
    // Given: the two bound states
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

    // Then: each names its situation and neither approves or renews anything
    expect(active.message).toBe("Access active while this page is connected");
    expect(active.showApprove).toBe(false);
    expect(active.showRenew).toBe(false);
    expect(suspended.message).toBe("Reconnect: unlock Bitwarden again to continue");
    expect(suspended.showApprove).toBe(false);
    expect(suspended.showRenew).toBe(false);
  });

  test("a revoked page tells the owner to ask for a new link and offers no disconnect", () => {
    // Given: the page disconnected for good
    // When: the view is built
    const view = sessionView({ state: "revoked", account: null, challenge: null });

    // Then: the message matches the server's notice and no action remains
    expect(view.message).toBe("This access page was disconnected. Ask Grok Bot for a new link.");
    expect(view.showDisconnect).toBe(false);
    expect(view.showApprove).toBe(false);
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
