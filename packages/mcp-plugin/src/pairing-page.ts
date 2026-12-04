/**
 * Server-rendered HTML for the anonymous access page and its notices.
 *
 * The page address is a bearer secret, so the page may not be framed by anyone, may load
 * code, styles, images and sockets from this origin only, and carries no inline script or
 * style. It uses anonymous session-secret mode and has no Bitwarden passkey (ADR-032).
 */

import { PAIRING_APP_SCRIPT } from "./pairing-app.bundle.ts";

export const ACCESS_PAGE_HEADERS: Readonly<Record<string, string>> = {
  "cache-control": "no-store",
  "content-security-policy":
    "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  "referrer-policy": "no-referrer",
  "x-content-type-options": "nosniff",
  "x-frame-options": "DENY",
};

/**
 * Browser script of the access page, generated from `packages/mcp-plugin/pairing-app/` by
 * `scripts/build-pairing-app.ts`. It keeps the address in this browser, follows the
 * server's state, asks for a fresh state every five seconds, renders the binding ceremony
 * from the pure view-model, and exposes the unlock integration point internally.
 */
export const ACCESS_PAGE_SCRIPT = PAIRING_APP_SCRIPT;

export const ACCESS_PAGE_STYLE = `:root {
  color-scheme: light dark;
  font-family: system-ui, sans-serif;
  line-height: 1.5;
}

body {
  margin: 0 auto;
  max-width: 34rem;
  padding: 1.5rem;
}

.mode {
  font-weight: 600;
}

#handoff {
  display: block;
  margin: 1rem 0;
}

#session {
  border: 1px solid color-mix(in srgb, currentColor 25%, transparent);
  border-radius: 0.5rem;
  margin: 1.25rem 0;
  padding: 1rem;
}

#session h2 {
  font-size: 1rem;
  margin-top: 0;
}

#approvals {
  border: 1px solid color-mix(in srgb, currentColor 25%, transparent);
  border-radius: 0.5rem;
  margin: 1.25rem 0;
  padding: 1rem;
}

#approvals h2 {
  font-size: 1rem;
  margin-top: 0;
}

#approvals fieldset {
  border: 1px solid color-mix(in srgb, currentColor 25%, transparent);
  margin: 0.5rem 0;
  padding: 0.5rem;
}

#approvals label {
  display: block;
  margin: 0.25rem 0;
}

#durations {
  display: block;
  margin-left: 1.5rem;
}

#until-warning {
  font-weight: 600;
}

#allowance {
  font-weight: 600;
}

#request-list,
#activity-list {
  padding-left: 1rem;
}

#request-list button {
  margin: 0.25rem 0.25rem 0 0;
}

#challenge-code {
  font-size: 1.5rem;
  font-weight: 600;
  letter-spacing: 0.15em;
}

button {
  font: inherit;
  margin-right: 0.5rem;
  padding: 0.4rem 1rem;
}

#disconnect {
  margin-top: 0.75rem;
}

.unavailable {
  font-size: 0.9rem;
}

footer {
  margin-top: 2rem;
  font-size: 0.9rem;
}
`;

interface PageAsset {
  readonly body: string;
  readonly contentType: string;
}

const ASSETS: Readonly<Record<string, PageAsset>> = {
  "/pair/app.js": { body: ACCESS_PAGE_SCRIPT, contentType: "text/javascript; charset=utf-8" },
  "/pair/app.css": { body: ACCESS_PAGE_STYLE, contentType: "text/css; charset=utf-8" },
};

const COFFEE_LINK =
  '<footer><a href="https://buymeacoffee.com/salir" rel="noreferrer noopener">Buy me a coffee</a></footer>';
const STYLE_SHEET = '<link rel="stylesheet" href="/pair/app.css">';
const PAGE_SCRIPT = '<script src="/pair/app.js" defer></script>';

function escapeHtml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function page(
  title: string,
  body: string,
  status: 200 | 404 | 410 | 426,
  withScript: boolean,
): Response {
  const script = withScript ? PAGE_SCRIPT : "";
  const html = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex, nofollow"><title>${escapeHtml(title)}</title>${STYLE_SHEET}</head><body>${body}${COFFEE_LINK}${script}</body></html>`;
  return new Response(html, { status, headers: ACCESS_PAGE_HEADERS });
}

/** The page a claimed link leads to. Its script finds the socket from the address bar. */
export function accessPage(): Response {
  return page(
    "Grok Bot access",
    `<main><p class="mode">This page uses anonymous session-secret mode. Anyone who has its address can open it.</p><h1>Access page</h1><p>This browser stores the page address locally and keeps a live connection open.</p><p>Open copies: <span id="pages">1</span></p><p>Scan the code below with another browser. It changes often. The page address stays on this screen only, in the address bar.</p><img id="handoff" alt="Code for another browser" width="240" height="240"><section id="session"><h2>Bitwarden connection</h2><p id="binding">Not connected to Bitwarden yet</p><p id="challenge" hidden>Code: <span id="challenge-code"></span></p><button id="approve" type="button" hidden>Approve Grok Bot</button><button id="renew" type="button" hidden>Show a new code</button><button id="disconnect" type="button">Disconnect</button><p class="unavailable">Bitwarden unlock is not available yet on this page, and opening this page does not finish pairing. A Bitwarden passkey is not available here.</p></section><section id="approvals"><h2>Approvals</h2><p>Choose when this page should ask you before Grok Bot uses a login. An allowance only skips asking you here; it never signs anything in and never releases a credential.</p><fieldset><legend>Approval mode</legend><label><input type="radio" name="approval-mode" id="mode-ask" checked> Ask me every time</label><label><input type="radio" name="approval-mode" id="mode-timed"> Allow everything for a while</label><span id="durations" hidden><label><input type="radio" name="approval-duration" id="duration-10-minutes"> 10 minutes</label><label><input type="radio" name="approval-duration" id="duration-1-hour"> 1 hour</label><label><input type="radio" name="approval-duration" id="duration-1-day"> 1 day</label></span><label><input type="radio" name="approval-mode" id="mode-until"> Allow everything until I disconnect</label><p id="until-warning" hidden>Danger: until disconnect has no timer. It stays on until you stop it here or press Disconnect.</p></fieldset><p id="allowance" hidden></p><button id="stop-allowance" type="button" hidden>Stop allowing</button><h2>Needs your decision</h2><ul id="request-list"></ul><h2>Activity</h2><ul id="activity-list"></ul><p class="unavailable">A decision here records your choice only. Nothing is looked up in Bitwarden, released, or delivered, and no entry here means anyone signed in anywhere.</p></section><p id="connection" role="status">Connecting</p></main>`,
    200,
    true,
  );
}

/** A page that explains, without details, why an address or code cannot be used. */
export function noticePage(status: 404 | 410 | 426, heading: string, text: string): Response {
  return page(
    heading,
    `<main class="notice"><h1>${escapeHtml(heading)}</h1><p>${escapeHtml(text)}</p></main>`,
    status,
    false,
  );
}

/** The page's own script and stylesheet, or null for any other path. */
export function pairingAsset(pathname: string): Response | null {
  if (!Object.hasOwn(ASSETS, pathname)) return null;
  const asset = ASSETS[pathname]!;
  return new Response(asset.body, {
    status: 200,
    headers: { ...ACCESS_PAGE_HEADERS, "content-type": asset.contentType },
  });
}
