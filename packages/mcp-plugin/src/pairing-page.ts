/**
 * Server-rendered HTML for the anonymous access page and its notices.
 *
 * The page address is a bearer secret, so the page may not be framed by anyone, may load
 * code, styles, images and sockets from this origin only, and carries no inline script or
 * style. It uses anonymous session-secret mode and has no Bitwarden passkey (ADR-032).
 */

export const ACCESS_PAGE_HEADERS: Readonly<Record<string, string>> = {
  "cache-control": "no-store",
  "content-security-policy":
    "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  "referrer-policy": "no-referrer",
  "x-content-type-options": "nosniff",
  "x-frame-options": "DENY",
};

/**
 * Browser script of the access page. It keeps the address in this browser, follows the
 * server's state, and asks for a fresh state every five seconds so the server needs no timer.
 */
export const ACCESS_PAGE_SCRIPT = `const secretPath = location.pathname;
const statusLine = document.querySelector("#connection");
const retryDelay = 1500;

function showStatus(text) {
  if (statusLine) statusLine.textContent = text;
}

// The address is the only way back to this page, so this browser keeps it.
function storeAddress() {
  const request = indexedDB.open("gbb-access", 1);
  request.onupgradeneeded = () => request.result.createObjectStore("session");
  request.onsuccess = () => {
    const database = request.result;
    const transaction = database.transaction("session", "readwrite");
    transaction.objectStore("session").put(secretPath, "current");
    transaction.oncomplete = () => database.close();
  };
}

function show(raw) {
  let message;
  try {
    message = JSON.parse(raw);
  } catch {
    return;
  }
  if (!message || message.type !== "state") return;
  const pages = document.querySelector("#pages");
  if (pages) pages.textContent = String(message.openPages);
  const image = document.querySelector("#handoff");
  if (image && message.handoffSvgPath && image.getAttribute("src") !== message.handoffSvgPath) {
    image.setAttribute("src", message.handoffSvgPath);
  }
}

function connect() {
  const protocol = location.protocol === "https:" ? "wss:" : "ws:";
  const socket = new WebSocket(protocol + "//" + location.host + secretPath + "/ws");
  let timer;
  socket.onopen = () => {
    showStatus("Connected");
    const poll = () => {
      if (socket.readyState !== 1) return;
      socket.send(JSON.stringify({ type: "poll" }));
      timer = setTimeout(poll, 5000);
    };
    poll();
  };
  socket.onmessage = (event) => show(event.data);
  socket.onclose = () => {
    clearTimeout(timer);
    showStatus("Reconnecting");
    setTimeout(connect, retryDelay);
  };
  socket.onerror = () => socket.close();
}

storeAddress();
connect();
`;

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
    `<main><p class="mode">This page uses anonymous session-secret mode. Anyone who has its address can open it.</p><h1>Access page</h1><p>This browser stores the page address locally and keeps a live connection open.</p><p>Open copies: <span id="pages">1</span></p><p>Scan the code below with another browser. It changes often. The page address stays on this screen only, in the address bar.</p><img id="handoff" alt="Code for another browser" width="240" height="240"><p id="connection" role="status">Connecting</p><p>A Bitwarden passkey is not available on this page. Bitwarden unlock is not available yet, and opening this page does not finish pairing.</p></main>`,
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
