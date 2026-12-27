import { describe, expect, test } from "bun:test";

import {
  ACCESS_PAGE_HEADERS,
  ACCESS_PAGE_KDF_WORKER_SCRIPT,
  ACCESS_PAGE_SCRIPT,
  ACCESS_PAGE_STYLE,
  accessPage,
  noticePage,
  pairingAsset,
} from "../src/pairing-page.ts";

describe("anonymous access page", () => {
  test("carries the approved connection identity from the cobalt shell into the first task", async () => {
    // Given: the owner selected the connection design for the live access workspace.
    const body = await accessPage().text();
    const matches: string[] = [];
    const selectors = [
      '.blue-shell .masthead .paired-brand img[src="/pair/icon.svg"]',
      ".blue-shell .masthead #connection",
      "#hosted-owner .request-heading .grok-mark svg",
      "#hosted-owner .request-heading #hosted-owner-heading",
    ];
    const rewriter = new HTMLRewriter();
    for (const selector of selectors)
      rewriter.on(selector, {
        element() {
          matches.push(selector);
        },
      });

    // When: the actual served markup is inspected rather than the design study.
    await rewriter.transform(new Response(body)).text();

    // Then: the paired marks and live connection status share the branded shell,
    // and pending fills remain before the vault controls and secondary invitation.
    expect(matches).toEqual(selectors);
    expect(body).toContain("Grok Bot Bitwarden");
    expect(body).not.toContain("Grokbot Bitwarden");
    expect(body).toContain("Your access, in your hands.");
    expect(body).toContain("Allow this fill?");
    expect(body.indexOf('id="hosted-owner"')).toBeLessThan(body.indexOf('id="unlock"'));
    expect(body.indexOf('id="unlock"')).toBeLessThan(body.indexOf('id="handoff-panel"'));
    expect(ACCESS_PAGE_STYLE).toContain(".blue-shell :focus-visible { outline-color: #fff; }");
  });

  test("serves the supplied brand as a same-origin image under the existing security policy", async () => {
    // Given: the paired marks use the approved image without allowing external images.
    const body = await accessPage().text();
    const image = pairingAsset("/pair/brand.png");

    // When: the browser loads the local image referenced by the decorative SVG.
    const bytes = new Uint8Array(await image!.arrayBuffer());

    // Then: the asset is a PNG and keeps the page's closed image policy and cache discipline.
    expect(body).toContain('href="/pair/brand.png"');
    expect(body).not.toContain('href="data:image');
    expect([...bytes.subarray(0, 8)]).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
    expect(image!.headers.get("content-type")).toBe("image/png");
    expect(image!.headers.get("cache-control")).toBe("no-store");
    expect(image!.headers.get("content-security-policy")).toBe(
      ACCESS_PAGE_HEADERS["content-security-policy"] ?? null,
    );
  });

  test("explains manual fill consent and the source-bound automatic allowance", async () => {
    // Given: the owner can pair a browser and review actual credential fills on this page.
    const body = await accessPage().text();
    // When: the task order and consent explanation are inspected.
    const tasks = body.indexOf('id="hosted-fill-list"');
    // Then: fills precede secondary details, with manual consent and source-bound allowances explained.
    expect(tasks).toBeGreaterThan(0);
    expect(tasks).toBeLessThan(body.indexOf('id="receiver-pairing"'));
    expect(body).toContain('id="receiver-copy"');
    expect(body).not.toContain('id="receiver-approve"');
    expect(body).not.toContain("Compare the entire fingerprint");
    expect(body).toContain(
      "With Ask every time, each credential fill needs your Allow fill on this device.",
    );
    expect(body).toContain(
      "A fill allowance can approve matching requests while this source stays unlocked.",
    );
    expect(body).toContain('id="hosted-account-labels" hidden');
    expect(body).toContain("Never enter usernames, passwords or codes");
  });
  test("keeps confirmation available independently of local vault controls", async () => {
    // Given: a phone owner needs to copy the pairing code after returning to the page.
    const body = await accessPage().text();
    const matches = new Map<string, number>();
    const rewriter = new HTMLRewriter();
    for (const selector of [
      "#session #challenge",
      "#challenge #challenge-code",
      "#challenge #challenge-countdown",
      '#challenge button#copy-confirmation-code[type="button"]',
      '#challenge #confirmation-status[role="status"]',
    ]) {
      rewriter.on(selector, {
        element() {
          matches.set(selector, (matches.get(selector) ?? 0) + 1);
        },
      });
    }

    // When: the page's semantic structure is inspected before any vault is unlocked.
    await rewriter.transform(new Response(body)).text();

    // Then: code and copy feedback are outside the vault-local visibility container.
    expect(matches.get("#session #challenge") ?? 0).toBe(0);
    for (const count of [...matches.values()]) expect(count).toBe(1);
    expect(matches.size).toBe(4);
    expect(body.indexOf('id="challenge"')).toBeLessThan(body.indexOf('id="unlock-form"'));
    expect(body).toContain("Copy code");
  });

  test("puts waiting decisions before settings and makes device invitations secondary", async () => {
    // Given: an owner opens the phone page to respond to Grok Bot.
    const body = await accessPage().text();
    const matches: string[] = [];
    const rewriter = new HTMLRewriter();
    for (const selector of [
      "#requests[hidden] #request-list",
      '#requests #request-focus-status[role="status"]',
      "#handoff-panel[open] > summary",
      '#notification-panel[hidden] #notification-button[type="button"]',
      '#notification-panel #notification-status[role="status"]',
      "#notification-panel #notification-install",
      "#unlock details.vault-details > summary",
      '#durations input[name="approval-duration"]',
    ]) {
      rewriter.on(selector, {
        element() {
          matches.push(selector);
        },
      });
    }

    // When: the available tasks and their document order are inspected.
    await rewriter.transform(new Response(body)).text();

    // Then: a pending request can be reached before account settings, with trust details retained.
    expect(matches.length).toBe(10);
    expect(body.indexOf('id="requests"')).toBeLessThan(body.indexOf('id="unlock"'));
    expect(body.indexOf('id="request-list"')).toBeLessThan(body.indexOf('id="mode-ask"'));
    expect(body).toContain('id="vault-custody"');
  });

  test("shows pairing options and keeps access controls hidden until connected", async () => {
    // Given: an owner who opened the pairing link
    // When: the access page is shown
    const page = accessPage();
    const body = await page.text();

    // Then: it states anonymous session-secret mode, has no passkey, and offers the handoff code
    expect(page.status).toBe(200);
    expect(page.headers.get("content-type")).toBe("text/html; charset=utf-8");
    for (const text of [
      "anonymous session-secret mode",
      "passkey is not available",
      'id="handoff"',
      'id="connection"',
      'id="copy-invitation"',
      'aria-label="Copy invitation link"',
      'id="handoff-countdown"',
      'id="handoff-progress"',
      'id="pairing-window"',
      'id="page-ended"',
      '<script src="/pair/app.js" defer></script>',
      '<link rel="stylesheet" href="/pair/app.css">',
      'href="https://buymeacoffee.com/salir"',
      "Buy me a fika",
    ]) {
      expect(body).toContain(text);
    }
    expect(body).not.toContain("indexedDB");
    expect(body).toContain('class="coffee-button"');

    // And: no legacy approval button is offered, and renewal and disconnect start hidden.
    expect(body).toContain('id="binding"');
    expect(body).not.toContain('id="approve"');
    expect(body).toContain('<button id="renew" type="button" hidden>Show a new code</button>');
    expect(body).toContain('<button id="disconnect" type="button" hidden>Disconnect</button>');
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

    // And: the unlock section states plainly where the password and keys live, offers
    // the form, and hides the Lock button until the vault is unlocked
    expect(body).toContain('id="unlock"');
    expect(body).toContain("stay in this page's memory");
    expect(body).toContain("nothing is stored on this site or in this browser");
    expect(body).toContain('<form id="unlock-form" autocomplete="off">');
    expect(body).toContain('<select id="unlock-region" autocomplete="off">');
    expect(body).toContain('<option value="us">Bitwarden US (bitwarden.com)</option>');
    expect(body).toContain('<option value="eu">Bitwarden EU (bitwarden.eu)</option>');
    expect(body).toContain('<button id="unlock-button" type="submit">Unlock Bitwarden</button>');
    expect(body).not.toContain('id="lock"');
    expect(body).toContain('<section id="approvals" hidden>');
    expect(body).toContain('<div id="session" hidden>');
    expect(body).toContain('id="unlock-code-row" hidden');
    expect(body).not.toContain("unlock is not available");
  });

  test("the access page asks browsers and password managers to leave local unlock fields alone", async () => {
    // Given: the owner is about to unlock Bitwarden on their own device.
    const fields: string[] = [];
    const form = new HTMLRewriter().on("#unlock-form input", {
      element(input) {
        const id = input.getAttribute("id")!;
        fields.push(id);
        expect(input.getAttribute("type")).toBe(id === "unlock-email" ? "email" : "text");
        expect(input.getAttribute("autocomplete")).toBe("off");
        expect(input.getAttribute("autocapitalize")).toBe("off");
        expect(input.getAttribute("spellcheck")).toBe("false");
        for (const hint of [
          "data-1p-ignore",
          "data-lpignore",
          "data-bwignore",
          "data-protonpass-ignore",
        ])
          expect(input.hasAttribute(hint)).toBe(true);
      },
    });

    // When: the browser parses the unlock form.
    await form.transform(accessPage()).text();

    // Then: both fields carry the privacy hints regardless of attribute order.
    expect(fields.sort()).toEqual(["unlock-email", "unlock-password"]);
  });

  test("the access page permits only local scripts, workers and connections and forbids form submission", () => {
    // Given: a browser about to display the owner's vault controls.
    const page = accessPage();

    // When: the browser receives the security policy.
    const policy = page.headers.get("content-security-policy") ?? "";
    const directives = policy.split(";").map((rule) => rule.trim().split(/\s+/));

    // Then: adding a second destination to an allowed directive would break the policy.
    for (const rule of [
      "default-src 'none'",
      "script-src 'self' 'wasm-unsafe-eval'",
      "worker-src 'self'",
      "connect-src 'self'",
      "frame-ancestors 'none'",
      "base-uri 'none'",
      "form-action 'none'",
    ]) {
      const [name, ...sources] = rule.split(" ");
      const matches = directives.filter(([directive]) => directive === name);
      expect(matches).toHaveLength(1);
      expect(matches[0]!.slice(1).sort()).toEqual(sources.sort());
    }

    // And: other pages cannot frame the page or receive its private address.
    expect(policy).not.toContain("'unsafe-inline'");
    expect(policy).not.toContain("'unsafe-eval'");
    expect(page.headers.get("x-frame-options")).toBe("DENY");
    expect(page.headers.get("referrer-policy")).toBe("no-referrer");
    expect(page.headers.get("cache-control")).toBe("no-store");
    expect(page.headers.get("x-content-type-options")).toBe("nosniff");
  });

  test("keeps its script, stylesheet, and derivation worker in separate files", async () => {
    // Given: the page's three assets
    const script = pairingAsset("/pair/app.js");
    const style = pairingAsset("/pair/app.css");
    const worker = pairingAsset("/pair/kdf-worker.js");
    const heartbeat = pairingAsset("/pair/heartbeat-worker.js");

    // When: a browser asks for them, and for a path that is not one of them
    const other = pairingAsset("/pair/s.unknownunknownunknownunknown");

    // Then: each is served read-only under the page's strict headers, and nothing else is
    expect(script?.status).toBe(200);
    expect(style?.status).toBe(200);
    expect(worker?.status).toBe(200);
    expect(script?.headers.get("content-type")).toBe("text/javascript; charset=utf-8");
    expect(style?.headers.get("content-type")).toBe("text/css; charset=utf-8");
    expect(worker?.headers.get("content-type")).toBe("text/javascript; charset=utf-8");
    expect(worker?.headers.get("content-security-policy")).toBe(
      ACCESS_PAGE_HEADERS["content-security-policy"],
    );
    expect(worker?.headers.get("cache-control")).toBe("no-store");
    // And: the heartbeat worker is served the same way, as a same-origin script
    expect(heartbeat?.status).toBe(200);
    expect(heartbeat?.headers.get("content-type")).toBe("text/javascript; charset=utf-8");
    expect(heartbeat?.headers.get("content-security-policy")).toBe(
      ACCESS_PAGE_HEADERS["content-security-policy"],
    );
    expect(ACCESS_PAGE_HEADERS["content-security-policy"]).toContain("worker-src 'self'");
    expect(await heartbeat?.text()).toContain('type: "tick"');
    expect(other).toBeNull();
    expect(() => new Function(ACCESS_PAGE_SCRIPT)).not.toThrow();
    expect(() => new Function(ACCESS_PAGE_KDF_WORKER_SCRIPT)).not.toThrow();
    expect(ACCESS_PAGE_SCRIPT).toContain("indexedDB.open");
    expect(ACCESS_PAGE_SCRIPT).toContain("new WebSocket");
    expect(ACCESS_PAGE_SCRIPT).toContain('type: "poll"');
    expect(ACCESS_PAGE_SCRIPT).toContain("/pair/kdf-worker.js");
    expect(ACCESS_PAGE_KDF_WORKER_SCRIPT).toContain("argon2id");
    expect(ACCESS_PAGE_STYLE).toContain("#handoff");
    expect(ACCESS_PAGE_STYLE).toContain("#unlock");
    // And: the hidden attribute wins over every author display value, and the
    // master-password field wears disc masking instead of being a password field
    expect(ACCESS_PAGE_STYLE).toContain("[hidden] {\n  display: none !important;\n}");
    expect(ACCESS_PAGE_STYLE).toContain("#unlock-password {\n  -webkit-text-security: disc;\n}");
  });

  test("escapes refusal notices and offers only local export on the expired page", async () => {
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

    // Then: status and reason stay text; only expiry loads the read-only export entrypoint
    expect([notFound.status, expired.status, upgrade.status]).toEqual([404, 410, 426]);
    expect(texts[0]).toContain("<h1>This page link is not valid</h1>");
    expect(texts[3]).toContain("&lt;b&gt;&quot;quoted&quot;&amp;&lt;/b&gt;");
    for (const text of texts) {
      expect(text).toContain('href="https://buymeacoffee.com/salir"');
      expect(text).not.toContain("<script>alert(1)</script>");
      if (text !== texts[1]) expect(text).not.toContain("/pair/app.js");
    }
    expect(texts[1]).toContain('id="download-access-log"');
    expect(texts[1]).not.toContain('id="unlock"');
  });
});

test("mobile controls are opt-in and retain the same credential boundaries", async () => {
  // Given: two admitted owners with different page rollouts.
  const original = accessPage();
  const mobile = accessPage(true);

  // When: the pages load.
  const body = await mobile.text();

  // Then: only the opted-in page includes the new workspace.
  expect(body).toContain('id="mobile-workspace"');
  expect(await original.text()).not.toContain('id="mobile-workspace"');
  // And: there is still one disconnect action and no policy relaxation.
  expect(body.match(/id="disconnect"/g)).toHaveLength(1);
  expect(mobile.headers.get("content-security-policy")).toBe(
    original.headers.get("content-security-policy"),
  );
});
