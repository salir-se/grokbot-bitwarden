import { ACCESS_ICON_192_BASE64, ACCESS_ICON_512_BASE64 } from "./access-icons.ts";
import { NOTIFICATION_WORKER_SCRIPT } from "./notification-worker.bundle.ts";
import { pageFontCss } from "./page-fonts.ts";
import { BUILD_LABEL } from "./public-build.ts";
import { RESUME_SCRIPT } from "./resume.bundle.ts";

const decode = (encoded: string): Uint8Array<ArrayBuffer> =>
  Uint8Array.from(atob(encoded), (character) => character.charCodeAt(0));
const ACCESS_ICON_192_PNG = decode(ACCESS_ICON_192_BASE64);
const ACCESS_ICON_512_PNG = decode(ACCESS_ICON_512_BASE64);

const HEADERS = {
  "cache-control": "no-store",
  "referrer-policy": "no-referrer",
  "x-content-type-options": "nosniff",
  "x-frame-options": "DENY",
  "content-security-policy":
    "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; worker-src 'self'; font-src 'self'; manifest-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
};

const ICON =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 192 192"><rect width="192" height="192" rx="36" fill="#175ddc"/><text x="96" y="122" text-anchor="middle" fill="white" font-family="Arial,sans-serif" font-size="80" font-weight="700">gb.</text></svg>';
const STYLE =
  pageFontCss("/pair/fonts/") +
  ":root{font-family:'Roboto Condensed',Arial,sans-serif;color:#0a171f;background:#f3f6f9;line-height:1.6}*{box-sizing:border-box}main{max-width:34rem;margin:10vh auto;padding:2rem;background:white;border:1px solid #d8e2eb;border-radius:1rem}h1{font-family:'Roboto Slab',Georgia,serif;color:#0c3276;line-height:1.2}label,input,button{display:block;width:100%}input,button{font:inherit;min-height:44px;border-radius:.5rem;padding:.7rem;margin:.5rem 0 1rem;border:1px solid #859bbc}button{background:#175ddc;color:white;border:0;cursor:pointer}#resume-paste{background:#edf3ff;color:#175ddc}a{color:#175ddc}:focus-visible{outline:3px solid #175ddc;outline-offset:3px}footer{font-size:.8rem;color:#555d6b}[hidden]{display:none!important}@media(max-width:600px){main{margin:1rem;padding:1.5rem}}";

/** Fixed public assets only; the room owns admission and the resume redirect. */
export function notificationAsset(path: string): Response | null {
  const assets: Record<string, { body: string | Uint8Array<ArrayBuffer>; type: string }> = {
    "/pair/sw.js": { body: NOTIFICATION_WORKER_SCRIPT, type: "text/javascript; charset=utf-8" },
    "/pair/resume.js": { body: RESUME_SCRIPT, type: "text/javascript; charset=utf-8" },
    "/pair/resume.css": { body: STYLE, type: "text/css; charset=utf-8" },
    "/pair/icon.svg": { body: ICON, type: "image/svg+xml" },
    "/pair/icon-192.png": { body: ACCESS_ICON_192_PNG, type: "image/png" },
    "/pair/icon-512.png": { body: ACCESS_ICON_512_PNG, type: "image/png" },
    "/pair/manifest.webmanifest": {
      body: JSON.stringify({
        id: "/pair/resume",
        name: "Grokbot Bitwarden",
        short_name: "Grokbot Bitwarden",
        start_url: "/pair/resume",
        scope: "/pair/",
        display: "standalone",
        background_color: "#f3f6f9",
        theme_color: "#175ddc",
        icons: [
          { src: "/pair/icon-192.png", type: "image/png", sizes: "192x192", purpose: "any" },
          { src: "/pair/icon-512.png", type: "image/png", sizes: "512x512", purpose: "any" },
          { src: "/pair/icon.svg", type: "image/svg+xml", sizes: "any", purpose: "any maskable" },
        ],
      }),
      type: "application/manifest+json",
    },
  };
  const asset = assets[path];
  return asset
    ? new Response(asset.body, {
        headers: {
          ...HEADERS,
          "content-type": asset.type,
          ...(path === "/pair/sw.js" ? { "service-worker-allowed": "/pair/" } : {}),
        },
      })
    : null;
}

export function resumePage(): Response {
  return new Response(
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex,nofollow"><meta name="theme-color" content="#175ddc"><title>Resume Grokbot Bitwarden</title><link rel="manifest" href="/pair/manifest.webmanifest"><link rel="icon" href="/pair/icon.svg"><link rel="stylesheet" href="/pair/resume.css"><script src="/pair/resume.js" defer></script></head><body><main><h1>Open your access page</h1><p>This browser has no current access page to resume. Ask Grok Bot for a new pairing link, or use a current invitation from an admitted device.</p><form id="resume-form" autocomplete="off"><label for="resume-link">Pairing or invitation link</label><input id="resume-link" type="url" autocomplete="off" spellcheck="false" autocapitalize="off" required><button type="submit">Open link</button></form><button id="resume-paste" type="button" hidden>Paste from clipboard</button><p id="resume-status" role="status" aria-live="polite"></p><p><a href="/">Setup and safety information</a></p><footer>${BUILD_LABEL}</footer></main></body></html>`,
    {
      headers: { ...HEADERS, "content-type": "text/html; charset=utf-8" },
    },
  );
}
