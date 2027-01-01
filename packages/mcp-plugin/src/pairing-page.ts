import { COFFEE_BUTTON_STYLE } from "./coffee-button.ts";
import { HEARTBEAT_WORKER_SCRIPT } from "./heartbeat-worker.bundle.ts";
import { PAIRING_KDF_WORKER_SCRIPT } from "./kdf-worker.bundle.ts";
/**
 * Server-rendered HTML for the anonymous access page and its notices.
 *
 * The page address is a bearer secret, so the page may not be framed by anyone, may load
 * code, styles, images and sockets from this origin only, and carries no inline script or
 * style. It uses anonymous session-secret mode and has no Bitwarden passkey (ADR-032).
 */
import { PAGE_BRAND_PNG, pageBrandMark } from "./page-brand.ts";
import { PAGE_FONT_NOTICE, PAGE_FONTS, pageFontCss } from "./page-fonts.ts";
import { PAIRING_APP_SCRIPT } from "./pairing-app.bundle.ts";
import { MOBILE_STYLE, MOBILE_WORKSPACE } from "./pairing-mobile.ts";
import { BUILD_LABEL } from "./public-build.ts";

/**
 * The page's content security policy. `wasm-unsafe-eval` in `script-src` is the one
 * narrow addition the Argon2id key derivation needs (the approved hash-wasm library
 * compiles WebAssembly), and `worker-src 'self'` admits the page's own derivation
 * worker. Everything else is unchanged: `default-src 'none'` stays, the page still
 * loads code, styles, images, its worker and its socket from this origin only, and it
 * still cannot be framed.
 */
export const ACCESS_PAGE_HEADERS: Readonly<Record<string, string>> = {
  "cache-control": "no-store",
  // The page bodies are HTML; the asset and QR responses below override this with
  // their own type. Without it a string Response body is served as text/plain and
  // the browser shows escaped source instead of the page.
  "content-type": "text/html; charset=utf-8",
  "content-security-policy":
    "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self'; img-src 'self'; connect-src 'self'; worker-src 'self'; font-src 'self'; manifest-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  "referrer-policy": "no-referrer",
  "x-content-type-options": "nosniff",
  "x-frame-options": "DENY",
};

/**
 * Browser script of the access page, generated from `packages/mcp-plugin/pairing-app/` by
 * `scripts/build-pairing-app.ts`. It keeps the address in this browser, follows the
 * server's state, asks for a fresh state every five seconds, renders the binding ceremony
 * from the pure view-model, unlocks Bitwarden through the narrow relay with keys derived
 * in the page worker, and exposes the integration points internally.
 */
export const ACCESS_PAGE_SCRIPT = PAIRING_APP_SCRIPT;

/**
 * Browser script of the key-derivation worker, generated from
 * `packages/mcp-plugin/pairing-app/unlock/kdf-worker.ts` by the same build. It derives
 * the Bitwarden master key off the UI thread, for PBKDF2 on WebCrypto and for Argon2id
 * through the approved hash-wasm library, and answers with fixed codes only.
 */
export const ACCESS_PAGE_KDF_WORKER_SCRIPT = PAIRING_KDF_WORKER_SCRIPT;

/**
 * Browser script of the heartbeat worker, generated from
 * `packages/mcp-plugin/pairing-app/heartbeat-worker-entry.ts`. It only posts a tick every
 * 1500 ms so a hidden tab's throttled page timers cannot let the source lease lapse; the page
 * itself sends each poll and stays the only holder of unlock state.
 */
export const ACCESS_PAGE_HEARTBEAT_WORKER_SCRIPT = HEARTBEAT_WORKER_SCRIPT;

export const ACCESS_PAGE_STYLE =
  pageFontCss("/pair/fonts") +
  COFFEE_BUTTON_STYLE +
  `
:root { color-scheme: light; --paper: #f5f8fe; --surface: #fff; --ink: #17243a; --muted: #586983; --line: #dce4ef; --accent: #175ddc; --tint: #edf3ff; font-family: "Roboto Condensed", "Arial Narrow", sans-serif; line-height: 1.55; color: var(--ink); background: var(--paper); font-synthesis: none; }
* { box-sizing: border-box; }
[hidden] {
  display: none !important;
}
body { margin: 0; padding: 0; }
.masthead, .access-heading, .access-layout, footer { width: calc(100% - 6rem); max-width: 69rem; margin-inline: auto; }
.blue-shell { position: relative; overflow: hidden; border-radius: 0 0 1.5rem 1.5rem; background: var(--accent); color: #fff; }
.blue-shell::before { position: absolute; width: 47rem; height: 47rem; border: 1px solid #ffffff14; border-radius: 50%; left: 50%; top: -23rem; pointer-events: none; content: ""; }
a { color: var(--accent); text-underline-offset: .2em; }
:focus-visible { outline: 3px solid var(--accent); outline-offset: 4px; }
.blue-shell :focus-visible { outline-color: #fff; }
.skip-link { position: absolute; top: .7rem; left: 1rem; z-index: 3; padding: .7rem 1rem; border-radius: .4rem; background: var(--surface); transform: translateY(-180%); }
.skip-link:focus { transform: none; }
.masthead { display: flex; justify-content: space-between; align-items: center; gap: 1.5rem; min-height: 5.1rem; border-bottom: 1px solid #ffffff30; position: relative; }
.wordmark { display: inline-flex; align-items: center; gap: 1rem; color: #fff; font-size: 1rem; font-weight: 700; text-decoration: none; }
.paired-brand { display: inline-flex; align-items: center; gap: .45rem; flex: none; }
.grok-mark { display: inline-grid; place-items: center; flex: none; width: 2.25rem; height: 2.25rem; border-radius: 22%; overflow: hidden; }
.grok-mark svg { display: block; width: 100%; height: 100%; }
.brand-link { width: .8rem; height: 1px; background: #adc8ff; }
.vault-mark { display: inline-flex; width: 2.2rem; height: 2.2rem; color: currentColor; }
.vault-mark svg { width: 100%; height: 100%; }
.masthead > p { margin: 0; color: #dbe8ff; font-size: .8rem; }
.access-layout { display: grid; grid-template-columns: minmax(0, 1.7fr) minmax(0, 1fr); align-items: start; gap: 1.5rem; padding: 1.5rem 0 2.5rem; }
.access-heading { position: relative; display: block; padding: 2rem 0 1.75rem; color: #fff; }
.eyebrow { margin: 0 0 .65rem; color: var(--accent); font-size: .67rem; font-weight: 700; letter-spacing: .13em; text-transform: uppercase; }
h1 { font-family: "Roboto Slab", Georgia, serif; color: #0c3276; margin: 0 0 .8rem; font-size: clamp(2.4rem, 5vw, 3.2rem); font-weight: 650; line-height: 1.1; letter-spacing: -.035em; }
h2 { font-family: "Roboto Slab", Georgia, serif; margin: 0 0 .8rem; font-size: 1.2rem; font-weight: 650; line-height: 1.35; letter-spacing: -.025em; }
h3 { margin: 1.6rem 0 .7rem; font-size: .87rem; font-weight: 650; }
p { margin: 0 0 1rem; }
.intro-copy { max-width: 42rem; color: var(--muted); font-size: .88rem; }
.mode { grid-column: 1 / -1; margin: .4rem 0 0; border-left: 3px solid var(--accent); padding: .65rem 1rem; background: var(--tint); color: var(--ink); font-size: .78rem; }
.page-status { color: #dbe8ff; font-size: .68rem; text-align: right; }
.page-status > span { display: block; margin-bottom: .2rem; }
#connection { display: inline-flex; align-items: center; gap: .5rem; margin: 0; border: 1px solid #84b1ff; border-radius: 999px; padding: .45rem .8rem; background: #ffffff16; color: #fff; font-size: .8rem; white-space: nowrap; }
#connection::before { width: .4rem; height: .4rem; border-radius: 50%; background: currentColor; content: ""; }
.support-stack { grid-column: 2; grid-row: 1; position: sticky; top: 1.5rem; display: grid; min-width: 0; gap: 1.5rem; }
.handoff-card { border: 1px solid var(--line); border-radius: .85rem; padding: 1.5rem; background: var(--surface); }
.handoff-card > summary { position: relative; list-style: none; padding-right: 1.5rem; color: var(--ink); font-family: "Roboto Slab", Georgia, serif; font-size: 1.3rem; font-weight: 600; line-height: 1.35; }
.handoff-card > summary::-webkit-details-marker { display: none; }
.handoff-card > summary::after { position: absolute; top: 1.6rem; right: .15rem; width: .45rem; height: .45rem; border-right: 2px solid currentColor; border-bottom: 2px solid currentColor; transform: rotate(-45deg); content: ""; }
.handoff-card[open] > summary::after { transform: rotate(45deg); }
.handoff-card > summary .section-step { display: block; font-family: "Roboto Condensed", "Arial Narrow", sans-serif; }
.handoff-card[open] > summary { margin-bottom: 1rem; }
summary { cursor: pointer; min-height: 2.8rem; align-content: center; }
.handoff-card h2 { font-size: 1.3rem; line-height: 1.35; letter-spacing: -.035em; }
.handoff-card p:not(.eyebrow) { color: var(--muted); font-size: .79rem; }
.qr-frame { display: grid; place-items: center; width: 9rem; aspect-ratio: 1; margin: 1.4rem auto 1rem; padding: .35rem; border: 1px solid var(--line); border-radius: .6rem; background: #fff; }
#handoff { display: block; width: 100%; max-width: 240px; height: auto; aspect-ratio: 1; }
.handoff-actions { display: flex; justify-content: space-between; align-items: center; gap: .75rem; margin: -.5rem 0 1rem; }
.invitation-clock { display: inline-flex; align-items: center; gap: .55rem; color: var(--muted); font-size: .75rem; }
.invitation-clock svg { width: 2rem; height: 2rem; transform: rotate(-90deg); }
.invitation-clock .clock-track { stroke: var(--line); }
#handoff-progress { stroke: var(--accent); }
#handoff-countdown { color: var(--ink); font-size: .9rem; font-weight: 700; font-variant-numeric: tabular-nums; }
#copy-invitation { flex: none; width: 2.8rem; min-width: 2.8rem; padding: .65rem; border: 1px solid var(--line); color: var(--accent); background: var(--surface); }
#copy-invitation svg { width: 1.2rem; height: 1.2rem; }
#copy-invitation:disabled { cursor: default; }
#invitation-status:empty { display: none; }
#invitation-status { margin-top: -.5rem; min-height: 1.3em; }
.pairing-window { display: inline-flex; align-items: center; gap: .45rem; border: 1px solid #ffffff66; border-radius: .45rem; padding: .35rem .65rem; color: #fff; font-size: .8rem; }
#pairing-countdown { font-variant-numeric: tabular-nums; }
.terminal-notice { grid-column: 1 / -1; margin: 0; border: 1px solid var(--line); border-left: 3px solid var(--accent); border-radius: .6rem; padding: 1rem 1.2rem; background: var(--surface); color: var(--ink); }
.handoff-card .copy-count { display: flex; justify-content: space-between; align-items: center; margin-bottom: 1.1rem; color: var(--ink); }
#pages { min-width: 1.8rem; border-radius: .35rem; padding: .1rem .5rem; background: var(--tint); color: var(--accent); text-align: center; font-variant-numeric: tabular-nums; font-weight: 650; }
.private-note { margin: 0; padding-top: 1rem; border-top: 1px solid var(--line); }
.control-stack { grid-column: 1; grid-row: 1; display: grid; min-width: 0; gap: 1.5rem; }
.control-stack > section, .support-stack > section { border: 1px solid var(--line); border-radius: .85rem; padding: 1.65rem 2rem; background: var(--surface); box-shadow: 0 10px 35px #0e387105; }
.section-step { margin: 0 0 .55rem; color: var(--accent); font-size: .66rem; font-weight: 700; letter-spacing: .1em; text-transform: uppercase; }
#unlock-copy, #unlock-note, #approvals > p, #binding { color: var(--muted); font-size: .95rem; }
#unlock-note { padding-left: .9rem; border-left: 2px solid var(--line); }
#unlock form { display: grid; grid-template-columns: 1fr; gap: 1rem; margin: 1.4rem 0 .7rem; max-width: 32rem; margin-inline: auto; }
#unlock form > label { display: grid; gap: .4rem; color: var(--ink); font-size: .9rem; font-weight: 550; }
#unlock form > label:nth-child(3), #unlock-button { grid-column: 1 / -1; }
#unlock input, #unlock select { width: 100%; min-width: 0; min-height: 3rem; padding: .7rem .8rem; border: 1px solid #aeb5bf; border-radius: .5rem; color: var(--ink); background: #fafbfd; font: inherit; font-size: 1rem; }
#unlock input:hover, #unlock select:hover { border-color: var(--accent); }
#unlock input:disabled, #unlock select:disabled { background: var(--paper); color: var(--muted); }
#unlock-password {
  -webkit-text-security: disc;
}
#unlock-code-row { display: grid; grid-template-columns: 1fr auto; align-items: end; gap: .5rem; }
#unlock-code-label { grid-column: 1 / -1; font-size: .8rem; }
#unlock-code-row input { letter-spacing: .15em; font-variant-numeric: tabular-nums; }
#unlock-status:empty { min-height: 0; margin: 0; }
#unlock-status { text-align: center; min-height: 1.3em; margin: .85rem 0 0; color: var(--accent); font-size: .82rem; }
button { display: inline-flex; justify-content: center; align-items: center; min-height: 2.8rem; padding: .7rem 1.2rem; border: 1px solid transparent; border-radius: 999px; color: #fff; background: var(--accent); font: inherit; font-size: .82rem; font-weight: 600; cursor: pointer; }
button:hover { filter: brightness(1.12); }
button:disabled { opacity: .6; cursor: wait; }
#unlock-button { margin-top: .2rem; border-radius: .5rem; }
#renew { margin-top: .8rem; border-color: var(--line); color: var(--ink); background: var(--surface); }
#disconnect { display: block; margin-inline: auto; }
#session { padding-top: .75rem; text-align: center; }
#browser-binding { font-size: .95rem; font-weight: 600; }
#browser-binding[data-state="offline"] { padding: .8rem; border: 1px solid #ffc16b; border-radius: .5rem; background: #fff8eb; color: #763d00; }
#disconnect, #stop-allowance { margin-top: .5rem; border-color: #edbdc5; color: #a12233; background: #fff5f5; }
#challenge { margin: 0 0 1.2rem; padding: 1.25rem; border: 1px solid #b5cdff; border-radius: .6rem; background: var(--tint); text-align: center; }
#challenge h2 { font-size: 1.35rem; }
#challenge p { margin-bottom: .65rem; }
#challenge-code { display: block; color: #0c3276; font-family: ui-monospace, monospace; font-size: clamp(2rem, 8vw, 2.7rem); font-weight: 650; line-height: 1.3; letter-spacing: .12em; font-variant-numeric: tabular-nums; }
.confirmation-expiry { color: var(--muted); font-size: .9rem; }
#challenge-countdown { color: var(--ink); font-variant-numeric: tabular-nums; }
#copy-confirmation-code { width: 100%; min-height: 3rem; border-radius: .5rem; font-size: 1rem; }
#confirmation-status:empty, #request-focus-status:empty { display: none; }
#confirmation-status { margin-top: .65rem; color: var(--accent); }
#unlock:has(#challenge:not([hidden])) > .unlock-heading { display: none; }
#vault-custody { color: var(--muted); font-size: 1rem; }
#unlock:has(#disconnect:not([hidden])) #vault-custody { display: none; }
.vault-details { margin-top: .8rem; color: var(--muted); font-size: .9rem; }
.vault-details > summary, .access-settings > summary, .activity-details > summary, .access-trust > summary { color: var(--ink); font-size: 1rem; font-weight: 600; }
.vault-details[open] > summary, .access-settings[open] > summary, .activity-details[open] > summary, .access-trust[open] > summary { margin-bottom: .7rem; }
.activity-details { margin-top: 1rem; }
.access-trust { padding: .3rem 1rem; color: var(--muted); font-size: .9rem; }
.access-trust p { margin-bottom: .7rem; }
#requests { border-top: 3px solid var(--accent); }
#requests h2:focus { outline-offset: .3rem; }
#requests > p, #notification-panel > p { color: var(--muted); font-size: 1rem; }
#requests #request-list > li { font-size: 1rem; }
#request-list strong { font-size: 1.2rem; }
#request-list button { min-height: 3rem; min-width: 7rem; font-size: 1rem; border-radius: .5rem; }
#notification-button { min-height: 3rem; font-size: 1rem; border-radius: .5rem; }
#notification-status:empty { display: none; }
#receiver-fingerprint { display: block; padding: 1rem; border: 1px solid var(--line); border-radius: .5rem; color: #0c3276; background: var(--tint); font-family: ui-monospace, monospace; font-size: .9rem; line-height: 1.8; overflow-wrap: anywhere; user-select: text; }
#receiver-pairing button, #hosted-fill-list button { min-height: 3rem; margin: .7rem .4rem 0 0; border-radius: .5rem; font-size: 1rem; }
#hosted-fill-list { list-style: none; margin: 1rem 0 0; padding: 0; display: grid; gap: 1rem; }
#hosted-fill-list li { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: .55rem .75rem; border-top: 1px solid var(--line); padding-top: 1.2rem; overflow-wrap: anywhere; }
#hosted-fill-list li > :not(button) { grid-column: 1 / -1; }
#hosted-fill-list h3 { margin: 0 0 .4rem; color: #102f64; font-size: 1.2rem; font-weight: 700; }
#hosted-fill-list p { margin-bottom: .35rem; color: var(--muted); font-size: .9rem; }
#hosted-fill-list label { display: grid; gap: .5rem; margin: .5rem 0 .7rem; font-size: 1rem; font-weight: 600; }
#hosted-fill-list label:has(#share-username-pattern) { display:flex; align-items:flex-start; margin:.4rem 0 0; gap:.6rem; cursor:pointer; }
#share-username-pattern { flex:none; width:1.25rem; height:1.25rem; margin:.1rem 0 0; accent-color:var(--accent); }
#hosted-fill-list .login-picker { position: relative; min-width: 0; margin-bottom: .7rem; }
#hosted-fill-list .login-picker label { margin-bottom: .5rem; }
#hosted-fill-list .login-picker button, .login-dropdown input { width: 100%; min-width: 0; min-height: 3rem; padding: .65rem .85rem; margin: 0; font: inherit; background: var(--surface); color: var(--ink); border: 1px solid #aebdd2; border-radius: .5rem; }
#hosted-fill-list .login-picker button { justify-content: space-between; text-align: left; gap: .75rem; font-weight: 600; }
#hosted-fill-list .login-picker button::after { content: ""; flex: none; width: .45rem; height: .45rem; border: solid var(--ink); border-width: 0 2px 2px 0; transform: rotate(45deg); margin: 0 .25rem .25rem; }
#hosted-fill-list .login-picker button[aria-expanded=true] { border-color: var(--accent); }
#hosted-fill-list .login-picker button[aria-expanded=true]::after { transform: rotate(225deg); margin-top: .45rem; }
.login-dropdown { position: absolute; z-index: 2; inset-inline: 0; margin-top: .3rem; padding: .7rem; background: var(--surface); border: 1px solid var(--line); border-radius: .7rem; box-shadow: 0 .5rem 1.5rem #102f6426; }
.login-dropdown input:focus { outline: 2px solid var(--accent); outline-offset: -2px; }
.login-dropdown [role=status] { color: var(--muted); font-size: .9rem; padding: .55rem .5rem .3rem; }
.login-dropdown [role=listbox] { max-height: min(14rem, 35dvh); overflow-y: auto; overscroll-behavior: contain; }
.login-dropdown [role=option] { cursor: pointer; min-height: 2.8rem; padding: .65rem .55rem; border-radius: .4rem; line-height: 1.4; }
.login-dropdown [role=option][aria-selected=true] { color: var(--accent); font-weight: 700; }
.login-dropdown [role=option]:hover, .login-dropdown .highlight { background: var(--tint); }
.login-dropdown mark { background: #ffe28a; color: var(--ink); border-radius: .15rem; }
@media (max-width: 640px) { .login-dropdown { position: relative; } }
#hosted-fill-list .secondary, #receiver-copy { border-color: var(--line); background: var(--surface); color: var(--ink); }
#receiver-pairing { margin-top: 1rem; padding-top: .5rem; color: var(--muted); font-size: .85rem; }
#receiver-pairing summary { color: var(--ink); font-size: 1rem; font-weight: 600; }
#routine-panel { overflow-wrap: anywhere; }
#routine-panel button { margin-top: 1rem; }
#browser-sessions p:not(.section-step), #cleanup-sites span { color: var(--muted); font-size: .95rem; }
#browser-sessions button { min-height: 3rem; max-width: 100%; border-radius: .5rem; white-space: normal; }
#cleanup-sites { display: grid; gap: .85rem; list-style: none; padding: 0; overflow-wrap: anywhere; }
#cleanup-sites li { display: grid; gap: .4rem; border-top: 1px solid var(--line); padding-top: .85rem; }
#cleanup-sites button { justify-self: start; }
#cleanup-sites button, #cleanup-refresh, #cleanup-all { color: var(--ink); background: var(--surface); border-color: var(--line); }
.cleanup-actions { display: flex; gap: .6rem; flex-wrap: wrap; }
#cleanup-emergency { background: #fff5f5; color: #a12233; border-color: #edbdc5; }
#cleanup-feedback:empty { display: none; }
#cleanup-feedback { margin: .75rem 0 0; }
#hosted-fill-list .allow-site {grid-column:1/-1;}
#site-grants {overflow-wrap:anywhere; margin:.8rem 0;}
#site-grant-list > div {border-top:1px solid var(--line); padding:.75rem 0;}
#site-grants button {min-height:3rem; background:var(--surface); color:#a12233; border-color:#edbdc5;}
#site-grant-list button {margin-left:.5rem;}
#approvals fieldset { display: grid; gap: .65rem; margin: 1.3rem 0 0; border: 0; padding: 0; }
#approvals legend { margin-bottom: .7rem; color: var(--muted); font-size: .75rem; }
#approvals label { display: flex; align-items: center; gap: .65rem; min-height: 3rem; border: 1px solid var(--line); border-radius: .5rem; padding: .7rem .85rem; font-size: .95rem; cursor: pointer; }
#approvals label:has(input:checked) { border-color: var(--accent); background: var(--tint); }
#approvals input[type="radio"] { flex-shrink: 0; width: 1rem; height: 1rem; margin: 0; accent-color: var(--accent); }
#durations { display: grid; grid-template-columns: repeat(3, 1fr); gap: .5rem; padding-left: 1.2rem; }
#durations label { justify-content: center; min-height: 2.75rem; padding: .55rem .4rem; font-size: .76rem; }
#until-warning, #approvals #allowance { margin: .7rem 0 0; border: 1px solid #ebc786; border-radius: .5rem; padding: .8rem 1rem; background: #fff8e9; color: #775010; font-size: .8rem; font-weight: 550; font-variant-numeric: tabular-nums; }
#request-list, #activity-list { display: grid; gap: .65rem; list-style: none; margin: 0; padding: 0; overflow-wrap: anywhere; }
#request-list > li, #activity-list > li { border: 1px solid var(--line); border-radius: .5rem; padding: .9rem; color: var(--muted); font-size: .8rem; }
#request-list strong, #activity-list strong { display: block; margin-bottom: .3rem; color: var(--ink); }
#request-list span { display: block; margin-top: .15rem; }
#request-list button[data-decision="denied"] { border-color: var(--line); color: var(--ink); background: var(--surface); }
#request-list button { margin: .7rem .4rem 0 0; }
#request-list:empty, #activity-list:empty { display: none; }
.empty-note { margin: 0; border: 1px dashed var(--line); border-radius: .5rem; padding: 1rem; color: var(--muted); font-size: .8rem; }
#request-list:not(:empty) + .empty-note, #activity-list:not(:empty) + .empty-note { display: none; }
#approvals .unavailable { margin: 1.3rem 0 0; padding-top: 1rem; border-top: 1px solid var(--line); font-size: .76rem; }
footer { display: flex; justify-content: space-between; align-items: center; gap: 1rem; margin-top: 1rem; border-top: 1px solid var(--line); padding: 1.6rem 0 2.2rem; color: var(--muted); font-size: .75rem; }
footer p { margin: 0; }
.build-stamp { display: block; margin-top: .3rem; color: var(--muted); font-family: ui-monospace, monospace; font-size: .72rem; font-variant-numeric: tabular-nums; }
.notice { max-width: 40rem; margin: 5rem auto 7rem; border: 1px solid var(--line); border-radius: 1rem; padding: 3rem; background: var(--surface); }
.notice p { color: var(--muted); }
.request-badge { display: flex; align-items: center; gap: .7rem; margin: 0 0 1.2rem; font-size: 1rem; }
.request-badge .grok-mark { width: 2rem; height: 2rem; }
.request-heading h2 { margin: 0 0 1.1rem; font-size: 2rem; }
#hosted-owner:not(:has(#hosted-fill-list button)):not(.readonly-fills) .request-heading { display: none; }
#hosted-account-labels { margin-top: 1rem; color: var(--muted); font-size: .9rem; }
#hosted-account-list { display: grid; gap: 1rem; }
#hosted-account-list label { display: grid; gap: .4rem; }
#hosted-account-list input { width: 100%; min-height: 3rem; padding: .6rem; border: 1px solid var(--line); border-radius: .5rem; font: inherit; background: var(--surface); color: var(--ink); }
#hosted-account-list button { margin-top: .5rem; min-height: 3rem; }
.fill-consent-note { margin-top: 1rem; color: var(--muted); font-size: .85rem; }
#hosted-fill-list button { width: 100%; margin: .4rem 0 0; min-height: 3rem; }
#hosted-fill-list li > button:not(.secondary)::after { margin-left: auto; padding-left: 1rem; content: "→"; }
#hosted-fill-list button.secondary { min-width: 6rem; }
.access-heading > div:first-child { max-width: 42rem; }
.access-heading h1 { font-family: "Roboto Slab", Georgia, serif; color: #fff; font-size: 2.2rem; font-weight: 600; }
.access-heading .eyebrow { color: #d2e3ff; font-size: .75rem; }
.access-heading .intro-copy { color: #dbe8ff; font-size: 1rem; margin: 0; }

.access-heading .mode { margin-top: 1rem; border-left-color: #ffffff70; color: #fff; background: #ffffff13; }


#unlock .unlock-heading { margin-bottom: 1.3rem; text-align: center; }
#unlock .section-art { display: block; width: 3.3rem; height: 3.3rem; margin: 0 auto .8rem; color: #175ddc; }

@media (max-width: 900px) {
  .masthead, .access-heading, .access-layout, footer { width: calc(100% - 3rem); }
  .access-layout { grid-template-columns: minmax(0, 1.5fr) minmax(0, 1fr); gap: 1.25rem; }
  .handoff-card { padding: 1.1rem; }
  .control-stack > section, .support-stack > section { padding: 1.3rem; }
  #unlock form { grid-template-columns: 1fr; gap: .8rem; }
  .access-illustration { display: none; }
}

@media (max-width: 640px) {
  .masthead, .access-heading, .access-layout, footer { width: calc(100% - 2.75rem); }
  .masthead { min-height: 4.5rem; gap: .7rem; }
  .masthead > p { font-size: .75rem; }
  .wordmark { gap: .6rem; font-size: .82rem; }
  .paired-brand { gap: .3rem; }
  .grok-mark { width: 1.95rem; height: 1.95rem; }
  .brand-link { width: .4rem; }
  .vault-mark { width: 1.8rem; height: 1.8rem; }
  .access-layout { display: flex; flex-direction: column; gap: 1rem; padding: 1rem 0; }
  .access-heading { padding: 1.6rem 0; }
  h1 { font-size: 2.5rem; }
  .page-status { margin-bottom: .8rem; text-align: left; }
  #connection { margin: 0; padding: .35rem .55rem; font-size: .7rem; }
  .mode { margin-top: .8rem; font-size: .75rem; }
  .control-stack, .support-stack { position: static; width: 100%; gap: 1rem; }
  .control-stack > section, .support-stack > section { padding: 1.2rem; border-radius: .75rem; }
  .handoff-card { position: static; width: 100%; padding: 1rem 1.2rem; }
  .qr-frame { width: 8.5rem; margin-left: auto; margin-right: auto; }
  #durations { grid-template-columns: 1fr; padding-left: 1rem; }
  #durations label { justify-content: start; padding: .7rem; }
  #challenge { padding: 1rem; }
  #challenge-code { margin: .3rem 0; }
  #unlock .unlock-heading { margin-bottom: .65rem; }
  #unlock .section-art, #unlock .section-step { display: none; }
  #unlock .unlock-heading h2 { margin-bottom: .6rem; font-size: 1.3rem; }
  #unlock form { margin-top: .9rem; gap: .8rem; }
  #unlock form > label { font-size: 1rem; }
  #unlock-button, #disconnect { min-height: 3rem; font-size: 1rem; }
  #unlock-status, #binding { font-size: 1rem; }
  #unlock-status { margin-top: .65rem; }
  #request-list button { width: calc(50% - .4rem); min-width: 0; margin-right: .4rem; }
  #notification-button { width: 100%; }
  .notice { margin: 2rem 0 4rem; padding: 1.5rem; }
  .notice h1 { font-size: 2rem; }
  footer { align-items: start; flex-direction: column; gap: .6rem; }
  .access-heading > div:first-child { max-width: 100%; }
  .access-heading h1 { margin: 0 0 .7rem; font-size: 1.85rem; line-height: 1.1; }
  .access-heading .eyebrow { margin-bottom: .8rem; font-size: .7rem; }
  .access-heading .intro-copy { font-size: 1rem; }
  .request-heading h2 { font-size: 1.9rem; }
  #hosted-owner { padding: 1.3rem; }
  .request-badge { margin-bottom: 1rem; }
  #hosted-fill-list { margin-top: .8rem; }
  #hosted-fill-list li { gap: .4rem .65rem; padding-top: 1rem; }
  #hosted-fill-list h3 { font-size: 1.15rem; }
  .fill-consent-note { font-size: .8rem; }
  .access-heading .page-status { margin: 0; }
  .pairing-window { flex-wrap: wrap; margin-top: .6rem; padding: .2rem .4rem; font-size: .8rem; }
  footer { padding-bottom: max(2.2rem, env(safe-area-inset-bottom)); }
}
` +
  MOBILE_STYLE;

interface PageAsset {
  readonly body: string;
  readonly contentType: string;
}

const ASSETS: Readonly<Record<string, PageAsset>> = {
  "/pair/app.js": { body: ACCESS_PAGE_SCRIPT, contentType: "text/javascript; charset=utf-8" },
  "/pair/app.css": { body: ACCESS_PAGE_STYLE, contentType: "text/css; charset=utf-8" },
  "/pair/kdf-worker.js": {
    body: ACCESS_PAGE_KDF_WORKER_SCRIPT,
    contentType: "text/javascript; charset=utf-8",
  },
  "/pair/heartbeat-worker.js": {
    body: ACCESS_PAGE_HEARTBEAT_WORKER_SCRIPT,
    contentType: "text/javascript; charset=utf-8",
  },
};

const COFFEE_LINK = `<footer><p>Grok Bot Bitwarden · Owner access<span class="build-stamp">${escapeHtml(BUILD_LABEL)}</span></p><a class="coffee-button" href="https://buymeacoffee.com/salir" rel="noreferrer noopener"><svg aria-hidden="true" focusable="false" viewBox="0 0 24 28" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M5 8h14l-2 17H7L5 8Z" fill="#fff"/><path d="m4 4-1 4h18l-1-4H4Zm3-3h10l2 3H5l2-3Z" fill="#fff"/><path d="m6 12 1 9h10l1-9H6Z" fill="#ffdd00"/></svg><span>Buy me a fika</span></a></footer>`;
const GROK_MARK = `<span class="grok-mark">${pageBrandMark("/pair/brand.png")}</span>`;
const VAULT_MARK = `<span class="vault-mark"><svg viewBox="0 0 48 48" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><rect x="6" y="6" width="36" height="34" rx="6"/><rect x="11" y="11" width="25" height="24" rx="3"/><circle cx="23" cy="23" r="6"/><path d="M23 14v3m0 12v3m-9-9h3m12 0h3m-15-6 2 2m8 8 2 2m0-12-2 2m-8 8-2 2M12 40v3h6v-3m13 0v3h6v-3"/></svg></span>`;
const PAIRED_MARK =
  '<span class="paired-brand" aria-hidden="true"><img src="/pair/icon.svg" width="36" height="36" alt=""></span>';
const STYLE_SHEET = '<link rel="stylesheet" href="/pair/app.css">';
const PAGE_SCRIPT = '<script src="/pair/app.js" defer></script>';
const ACCESS_LOG_PANEL = `<section id="access-log" aria-labelledby="access-log-heading"><h2 id="access-log-heading">Your access log</h2><p>Save a JSONL record of the latest 1,000 observations in this tab. It includes requests, approvals, allowance changes and reported fill outcomes, without credential values or account emails. Offline periods may be missing; a fill does not prove sign-in.</p><button id="download-access-log" type="button" disabled>Download access log (.jsonl)</button><p id="access-log-status" role="status">Download before closing this tab. Disconnect keeps this history available.</p></section>`;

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
  status: 200 | 404 | 409 | 410 | 426,
  withScript: boolean,
  heading = "",
): Response {
  const script = withScript ? PAGE_SCRIPT : "";
  const connectionStatus = withScript
    ? '<div class="page-status"><span>Page connection</span><p id="connection" role="status">Connecting</p></div>'
    : "<p>Your access workspace</p>";
  const html = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"><meta name="theme-color" content="#175ddc"><link rel="icon" type="image/svg+xml" href="/pair/icon.svg"><link rel="manifest" href="/pair/manifest.webmanifest"><link rel="apple-touch-icon" href="/pair/icon-192.png"><meta name="robots" content="noindex, nofollow"><title>${escapeHtml(title)}</title>${STYLE_SHEET}</head><body><a class="skip-link" href="#main-content">Skip to access controls</a><div class="blue-shell"><header class="masthead"><a class="wordmark" href="/">${PAIRED_MARK}<span>Grok Bot Bitwarden</span></a>${connectionStatus}</header>${heading}</div>${body}${COFFEE_LINK}${script}</body></html>`;
  return new Response(html, { status, headers: ACCESS_PAGE_HEADERS });
}

/** The page a claimed link leads to. Its script finds the socket from the address bar. */
export function accessPage(mobileV2 = false, siteApprovals = false): Response {
  const heading = `<header class="access-heading"><div><p class="eyebrow">You decide what happens next</p><h1>Your access, in your hands.</h1><p class="intro-copy">Keep this page open. You control access and when fills may proceed.</p><p id="pairing-window" class="pairing-window" role="timer" aria-live="off" hidden>Finish pairing within <strong id="pairing-countdown"></strong></p></div></header>`;
  return page(
    "Grok Bot access",
    `<main id="main-content" class="access-layout" tabindex="-1">

${mobileV2 ? MOBILE_WORKSPACE : ""}<p id="page-ended" class="terminal-notice" role="alert" hidden></p>
<div class="control-stack">
<section id="hosted-owner" aria-labelledby="hosted-owner-heading" hidden><div class="request-heading"><p class="request-badge">${GROK_MARK}<strong>Grok Bot is asking</strong></p><p class="section-step">${siteApprovals ? "Fill permission" : "One-time permission"}</p><h2 id="hosted-owner-heading" tabindex="-1">Allow this fill?</h2></div><ul id="hosted-fill-list"></ul><p id="hosted-fill-consent" class="fill-consent-note">With Ask every time, each credential fill needs your Allow fill on this device. A fill allowance can approve matching requests while this source stays unlocked.</p><p id="hosted-owner-status" role="status" aria-live="polite"></p><details id="hosted-account-labels" hidden><summary>Account labels shared with Grok Bot</summary><p>Choose optional non-secret labels such as Work or Personal. These labels are shared with Grok Bot. Never enter usernames, passwords or codes; labels stay only in this page until the source closes. Ask Grok Bot to refresh its account list after saving.</p><div id="hosted-account-list"></div><p id="hosted-account-status" role="status" aria-live="polite"></p></details><details id="receiver-pairing"><summary>Public connection details</summary><p>The six-digit code authorizes browser binding. No fingerprint comparison is needed.</p><code id="receiver-fingerprint"></code><button id="receiver-copy" type="button">Copy fingerprint</button></details></section>
<section id="requests" aria-labelledby="requests-heading" hidden><p class="section-step">Grok Bot is waiting</p><h2 id="requests-heading" tabindex="-1">Needs your decision</h2><p>Review the website and reason before you decide.</p><p id="request-focus-status" role="status" aria-live="polite"></p><ul id="request-list"></ul><p class="empty-note">No requests waiting. New requests will appear here.</p></section>
<section id="unlock">
<section id="challenge" aria-labelledby="confirmation-heading" hidden><p class="section-step">One last step</p><h2 id="confirmation-heading">Finish connecting Grok Bot</h2><p>Copy this code and paste it into Grok Bot.</p><p><span id="challenge-code" aria-label="Confirmation code"></span></p><p class="confirmation-expiry">Code expires in <strong id="challenge-countdown"></strong></p><button id="copy-confirmation-code" type="button" aria-label="Copy confirmation code" disabled>Copy code</button><p id="confirmation-status" role="status" aria-live="polite"></p><button id="renew" type="button" hidden>Show a new code</button></section>
<div class="unlock-heading"><svg class="section-art" viewBox="0 0 48 48" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><rect x="6" y="6" width="36" height="34" rx="6"/><rect x="11" y="11" width="25" height="24" rx="3"/><circle cx="23" cy="23" r="6"/><path d="M23 14v3m0 12v3m-9-9h3m12 0h3m-15-6 2 2m8 8 2 2m0-12-2 2m-8 8-2 2M12 40v3h6v-3m13 0v3h6v-3"/></svg><p class="section-step">Your vault connection</p><h2 id="unlock-heading">Connect Bitwarden</h2></div>
<p id="unlock-copy"><span id="vault-custody">Your vault keys stay in this page's memory. Disconnect or close the page to lock access.</span></p>
<form id="unlock-form" autocomplete="off"><label>Region<select id="unlock-region" autocomplete="off"><option value="us">Bitwarden US (bitwarden.com)</option><option value="eu">Bitwarden EU (bitwarden.eu)</option></select></label><label>E-mail<input id="unlock-email" type="email" autocomplete="off" autocapitalize="off" spellcheck="false" data-1p-ignore data-lpignore data-bwignore data-protonpass-ignore></label><label>Master password<input id="unlock-password" type="text" autocomplete="off" autocapitalize="off" spellcheck="false" data-1p-ignore data-lpignore data-bwignore data-protonpass-ignore></label><button id="unlock-button" type="submit">Unlock Bitwarden</button></form>
<p id="unlock-code-row" hidden><label id="unlock-code-label" for="unlock-code">Code</label> <input id="unlock-code" type="text" autocomplete="off" inputmode="numeric"> <button id="unlock-continue" type="button">Continue</button></p><p id="unlock-status" role="status"></p><button id="disconnect" type="button" hidden>Disconnect</button>
<div id="session" hidden><p id="binding">Not connected to Bitwarden yet</p><p id="browser-binding" role="status" hidden></p></div>
<details class="vault-details"><summary>How your vault stays protected</summary><p>Type your Bitwarden master password to unlock your vault in this browser. The password and the vault keys stay in this page's memory: nothing is stored on this site or in this browser, and the keys are wiped when you disconnect or close the page. Unlocking a suspended session resumes the connection. Classic accounts with authenticator-app or e-mail second factors work; other sign-in types are refused.</p><p>Unlocking starts connection verification with Grok Bot. A Bitwarden passkey is not available here.</p></details></section>

<section id="cli-source" hidden aria-labelledby="cli-source-heading"><h2 id="cli-source-heading">Access source</h2><p id="cli-source-status" role="status"></p><button id="use-local-cli" type="button" hidden>Use local CLI</button><button id="use-this-page" type="button" hidden>Use this page instead</button><p id="cli-handoff" hidden>Type this private one-time code into <code>grokbot-bitwarden connect</code> in your own terminal: <code id="cli-handoff-code"></code>. It expires after 30 seconds. Never share it with Grok Bot.</p></section>
<section id="approvals" hidden><p class="section-step">Stay in control</p><h2>Access settings</h2><p id="allowance" hidden></p><button id="stop-allowance" type="button" hidden>Stop allowing</button>${siteApprovals ? '<section id="site-grants" hidden><h3>Allowed until disconnect</h3><div id="site-grant-list"></div><button id="stop-sites" type="button">Revoke all sites</button></section>' : ""}<details id="access-settings" class="access-settings" open><summary>When Grok Bot should ask</summary><p>Choose when this page should ask before a fill. During an allowance, matching account fills can proceed while the source stays unlocked. Multiple accounts need an explicit account handle from Grok Bot. Stop allowing ends automatic access; filling does not submit a form or prove sign-in.</p><fieldset id="approval-mode-controls"><legend>Approval mode</legend><label><input type="radio" name="approval-mode" id="mode-ask" checked> ${siteApprovals ? "Ask unless I allow this site and account" : "Ask me every time"}</label><label><input type="radio" name="approval-mode" id="mode-timed"> Allow everything for a while</label><span id="durations" hidden><label><input type="radio" name="approval-duration" id="duration-10-minutes"> 10 minutes</label><label><input type="radio" name="approval-duration" id="duration-1-hour"> 1 hour</label><label><input type="radio" name="approval-duration" id="duration-1-day"> 1 day</label></span><label><input type="radio" name="approval-mode" id="mode-until"> Allow everything until I disconnect</label><p id="until-warning" hidden>Danger: until disconnect has no timer. It stays on until you stop it here or press Disconnect.</p></fieldset></details><details class="activity-details"><summary>Recent activity</summary><ul id="activity-list"></ul><p class="empty-note">No decisions yet. Approved and denied requests will appear here.</p></details><p class="unavailable">A decision here records your choice only. Nothing is looked up in Bitwarden, released, or delivered, and no entry here means anyone signed in anywhere.</p></section>
<section id="routine-panel" hidden aria-labelledby="routine-title">
  <h2 id="routine-title">Grok Bot routine</h2>
  <p>Match this ID with your routine before connecting. Only fill events and operation IDs are shared.</p>
  <p id="routine-id"></p>
  <div id="routine-form">
    <p>Copy these from your Grok Bot routine privately. Use the POST URL on api2.cursor.sh ending in /automations/webhook/ and the routine ID above. Verification sends one test event. The relay keeps the details in memory for this live session only.</p>
    <label for="routine-url">POST URL</label>
    <input id="routine-url" type="password" maxlength="2048" autocomplete="off" />
    <label for="routine-key">Sender key</label>
    <input id="routine-key" type="password" maxlength="2048" autocomplete="off" />
    <button id="routine-connect" type="button">Verify and connect</button>
  </div>
  <p id="routine-feedback" role="status"></p>
  <button id="routine-remove" type="button">Remove routine</button>
</section>
<section id="browser-sessions" aria-labelledby="cleanup-heading" hidden>
  <p class="section-step">Grok Bot browser</p>
  <h2 id="cleanup-heading">Website sessions</h2>
  <p id="receiver-version"></p>
  <p id="cleanup-policy" role="status"></p>
  <p>Use a dedicated browser profile. Cleanup closes affected tabs, deletes data for each listed website and clears cookies across its domain and subdomains. It can sign out other accounts. Copies of session tokens elsewhere may still work.</p>
  <button id="cleanup-enable" type="button" disabled>Enable 24-hour cleanup</button>
  <details id="cleanup-extra" hidden>
    <summary>Add a website after single sign-on</summary>
    <p>Open the application in Grok Bot’s active tab. Enter its exact HTTPS origin here. It will share the earliest cleanup deadline. Check that the website appears below.</p>
    <label for="cleanup-origin">Website origin</label>
    <input id="cleanup-origin" type="url" autocomplete="off" placeholder="https://app.example.com" />
    <button id="cleanup-add" type="button">Add website</button>
  </details>
  <ul id="cleanup-sites" aria-label="Managed websites" aria-live="polite"></ul>
  <div class="cleanup-actions">
    <button id="cleanup-refresh" type="button">Refresh</button>
    <button id="cleanup-all" type="button" hidden>Force sign out of all websites</button>
    <button id="cleanup-emergency" type="button">Emergency stop and disconnect</button>
  </div>
  <p id="cleanup-feedback" role="status"></p>
</section>
${ACCESS_LOG_PANEL}
<details class="access-trust"><summary>About this access page</summary><p>This browser stores the page address locally and keeps a live connection open. Sanitized access-log metadata stays in this tab across refresh and Disconnect; vault keys remain in memory only.</p><p>This page uses anonymous session-secret mode with browser admission. Other browsers need its QR code or invitation link.</p></details>
</div>
<div class="support-stack"><details id="handoff-panel" class="handoff-card" open><summary id="handoff-heading"><span class="section-step">Another device</span>Keep your controls close.</summary><p>Scan the QR code or copy its invitation link to admit another browser. Each invitation lasts 30 seconds.</p><div class="qr-frame"><img id="handoff" alt="Invitation code for another browser" width="240" height="240" hidden></div><div class="handoff-actions"><div class="invitation-clock" role="timer" aria-live="off" aria-label="Invitation time remaining"><svg viewBox="0 0 36 36" fill="none" stroke-width="3" aria-hidden="true" focusable="false"><circle class="clock-track" cx="18" cy="18" r="15"/><circle id="handoff-progress" cx="18" cy="18" r="15" pathLength="100" stroke-dasharray="100" stroke-dashoffset="100"/></svg><span><strong id="handoff-countdown">0s</strong> remaining</span></div><button id="copy-invitation" type="button" aria-label="Copy invitation link" title="Copy invitation link" disabled><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><rect x="8" y="8" width="12" height="13" rx="2"/><path d="M16 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h3"/></svg></button></div><p id="invitation-status" role="status"></p><p class="copy-count">Open copies: <span id="pages">1</span></p><p class="private-note">Joined pages share connection status; vault keys stay on their source device. Share only the short-lived invitation with a browser you trust.</p></details><section id="notification-panel" aria-labelledby="notification-heading" hidden><h2 id="notification-heading">Stay informed</h2><p>Get a notification when Grok Bot needs your decision.</p><button id="notification-button" type="button">Enable notifications</button><p id="notification-status" role="status" aria-live="polite"></p><p id="notification-install" hidden></p></section></div></main>`,
    200,
    true,
    heading,
  );
}

/** A page that explains, without details, why an address or code cannot be used. */
export function noticePage(status: 404 | 409 | 410 | 426, heading: string, text: string): Response {
  return page(
    heading,
    `<main id="main-content" class="notice" tabindex="-1"><h1>${escapeHtml(heading)}</h1><p>${escapeHtml(text)}</p>${status === 410 ? ACCESS_LOG_PANEL + PAGE_SCRIPT : ""}</main>`,
    status,
    false,
  );
}

/** The page's own script and stylesheet, or null for any other path. */
export function pairingAsset(pathname: string): Response | null {
  if (pathname === "/pair/brand.png")
    return new Response(
      Uint8Array.from(atob(PAGE_BRAND_PNG), (character) => character.charCodeAt(0)),
      {
        headers: { ...ACCESS_PAGE_HEADERS, "content-type": "image/png" },
      },
    );
  const font = PAGE_FONTS.find((font) => pathname === `/pair/fonts/${font.file}`);
  if (font || pathname === "/pair/fonts/NOTICE.txt")
    return new Response(font?.bytes ?? PAGE_FONT_NOTICE, {
      headers: {
        ...ACCESS_PAGE_HEADERS,
        "content-type": font ? "font/woff2" : "text/plain; charset=utf-8",
      },
    });
  if (!Object.hasOwn(ASSETS, pathname)) return null;
  const asset = ASSETS[pathname]!;
  return new Response(asset.body, {
    status: 200,
    headers: { ...ACCESS_PAGE_HEADERS, "content-type": asset.contentType },
  });
}
