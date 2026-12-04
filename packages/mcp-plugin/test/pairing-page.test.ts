import { describe, expect, test } from "bun:test";

import {
  ACCESS_PAGE_HEADERS,
  ACCESS_PAGE_SCRIPT,
  ACCESS_PAGE_STYLE,
  accessPage,
  noticePage,
  pairingAsset,
} from "../src/pairing-page.ts";

describe("anonymous access page", () => {
  test("names its control mode and loads code from this origin only", async () => {
    // Given: an owner who opened the pairing link
    // When: the access page is shown
    const page = accessPage();
    const body = await page.text();

    // Then: it states anonymous session-secret mode, has no passkey, and offers the handoff code
    expect(page.status).toBe(200);
    for (const text of [
      "anonymous session-secret mode",
      "passkey is not available",
      'id="handoff"',
      'id="connection"',
      '<script src="/pair/app.js" defer></script>',
      '<link rel="stylesheet" href="/pair/app.css">',
      'href="https://buymeacoffee.com/salir"',
      "Buy me a coffee",
    ]) {
      expect(body).toContain(text);
    }
    expect(body).not.toContain("indexedDB");

    // And: the binding ceremony has its own section with an unlocked-unavailable notice,
    // an Approve button that starts hidden, a Show a new code button for the waiting
    // state, and a Disconnect button
    expect(body).toContain('id="binding"');
    expect(body).toContain("Bitwarden unlock is not available yet");
    expect(body).toContain('<button id="approve" type="button" hidden>Approve Grok Bot</button>');
    expect(body).toContain('<button id="renew" type="button" hidden>Show a new code</button>');
    expect(body).toContain('<button id="disconnect" type="button">Disconnect</button>');
    expect(body).toContain('id="challenge-code"');

    // And: the approvals panel offers the three modes with exactly the three durations,
    // the until-disconnect danger note, the Stop control, and the two request lists —
    // all present in the markup, with nothing shown until the server reports a state
    expect(body).toContain('id="mode-ask"');
    expect(body).toContain('id="mode-timed"');
    expect(body).toContain('id="mode-until"');
    expect(body).toContain('id="duration-10-minutes"');
    expect(body).toContain('id="duration-1-hour"');
    expect(body).toContain('id="duration-1-day"');
    expect(body).toContain('id="durations" hidden');
    expect(body).toContain("Danger: until disconnect has no timer");
    expect(body).toContain(
      '<button id="stop-allowance" type="button" hidden>Stop allowing</button>',
    );
    expect(body).toContain('id="request-list"');
    expect(body).toContain('id="activity-list"');
    expect(body).toContain("no entry here means anyone signed in anywhere");

    // And: the page cannot be framed, cached, or referred elsewhere, and runs same-origin code only
    const policy = page.headers.get("content-security-policy") ?? "";
    expect(policy).toContain("default-src 'none'");
    expect(policy).toContain("script-src 'self'");
    expect(policy).toContain("connect-src 'self'");
    expect(policy).toContain("frame-ancestors 'none'");
    expect(policy).not.toContain("unsafe");
    expect(page.headers.get("x-frame-options")).toBe("DENY");
    expect(page.headers.get("referrer-policy")).toBe("no-referrer");
    expect(page.headers.get("cache-control")).toBe("no-store");
    expect(page.headers.get("x-content-type-options")).toBe("nosniff");
  });

  test("keeps its script and stylesheet in separate files, and the script parses", () => {
    // Given: the page's two assets
    const script = pairingAsset("/pair/app.js");
    const style = pairingAsset("/pair/app.css");

    // When: a browser asks for them, and for a path that is not one of them
    const other = pairingAsset("/pair/s.unknownunknownunknownunknown");

    // Then: both are served read-only under the page's strict headers, and nothing else is
    expect(script?.status).toBe(200);
    expect(style?.status).toBe(200);
    expect(script?.headers.get("content-type")).toBe("text/javascript; charset=utf-8");
    expect(style?.headers.get("content-type")).toBe("text/css; charset=utf-8");
    expect(script?.headers.get("content-security-policy")).toBe(
      ACCESS_PAGE_HEADERS["content-security-policy"],
    );
    expect(other).toBeNull();
    expect(() => new Function(ACCESS_PAGE_SCRIPT)).not.toThrow();
    expect(ACCESS_PAGE_SCRIPT).toContain("indexedDB.open");
    expect(ACCESS_PAGE_SCRIPT).toContain("new WebSocket");
    expect(ACCESS_PAGE_SCRIPT).toContain('type: "poll"');
    expect(ACCESS_PAGE_STYLE).toContain("#handoff");
  });

  test("tells a visitor why an address cannot be used, as text and without the page script", async () => {
    // Given: a notice for each kind of refusal, one of them fed markup
    const notFound = noticePage(
      404,
      "This page link is not valid",
      "Ask Grok Bot for a new pairing link.",
    );
    const expired = noticePage(
      410,
      "This pairing link has expired",
      "Ask Grok Bot for a new pairing link.",
    );
    const upgrade = noticePage(426, "WebSocket required", "Open the page in a browser.");
    const hostile = noticePage(404, '<b>"quoted"&</b>', "<script>alert(1)</script>");

    // When: their HTML is read
    const texts = await Promise.all(
      [notFound, expired, upgrade, hostile].map((page) => page.text()),
    );

    // Then: status and reason are shown, markup stays text, and none of them loads the page script
    expect([notFound.status, expired.status, upgrade.status]).toEqual([404, 410, 426]);
    expect(texts[0]).toContain("<h1>This page link is not valid</h1>");
    expect(texts[3]).toContain("&lt;b&gt;&quot;quoted&quot;&amp;&lt;/b&gt;");
    for (const text of texts) {
      expect(text).toContain('href="https://buymeacoffee.com/salir"');
      expect(text).not.toContain("<script>alert(1)</script>");
      expect(text).not.toContain("/pair/app.js");
    }
  });
});
