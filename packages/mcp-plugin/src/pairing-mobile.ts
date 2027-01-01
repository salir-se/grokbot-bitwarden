export const MOBILE_WORKSPACE = `<template id="mobile-workspace">
  <div id="mobile-mode"><strong id="site-summary" hidden></strong><strong id="mode-title">Permissions</strong><span id="mode-detail"></span></div>
  <button type="button" id="change-mode">Change</button>
  <section id="recent" aria-labelledby="recent-title">
    <div><h2 id="recent-title">Recent activity</h2><button type="button" id="view-history">View all</button></div>
    <ul id="recent-list"></ul><p>No activity in this tab yet.</p>
  </section>
  <nav aria-label="Access controls" id="mobile-actions">
    <button type="button" id="open-settings">Permissions</button>
    <button type="button" id="open-invite">Invite device</button>
    <button type="button" id="open-sessions">Sessions</button>
    <button type="button" id="open-more">More</button>
  </nav>
  <dialog id="permissions-panel" aria-label="Permissions"></dialog>
  <dialog id="sessions-panel" aria-label="Website sessions"></dialog>
  <dialog id="more-panel" aria-label="More controls"></dialog>
  <dialog id="history-panel" aria-label="Activity history"><ul id="history-list"></ul></dialog>
</template>`;

export const MOBILE_STYLE = `
.mobile-v2 .access-heading :is(.eyebrow,.intro-copy), .mobile-v2 .access-heading:has(#pairing-window[hidden]),
.mobile-v2 #approvals > :is(h2,.section-step,#allowance), .mobile-v2 #access-settings > summary,
.mobile-v2 #hosted-owner:has(#hosted-fill-list:empty) .request-heading,
.mobile-v2 #recent-list:not(:empty) + p, .mobile-v2 #hosted-owner-status:empty,
.mobile-v2 .request-heading .section-step, .mobile-v2 .request-badge .grok-mark,
.mobile-v2:has(#session:not([hidden])) #open-invite, .mobile-v2:has(#handoff-panel[hidden]) #open-invite { display:none; }
.mobile-v2 .access-heading h1, .mobile-v2 .request-heading h2 { position:absolute; width:1px; height:1px; overflow:hidden; clip-path:inset(50%); }
.mobile-v2 .blue-shell { border-radius:0; }
.mobile-v2 .masthead { min-height:4rem; width:calc(100% - 2rem); }
.mobile-v2 .wordmark { font-size:1.1rem; }
.mobile-v2 .page-status { margin:0; }
.mobile-v2 .access-heading { padding:.35rem 0; }
.mobile-v2 #pairing-window { margin:0; }
.mobile-v2 .access-layout { display:block; padding:0; width:calc(100% - 2rem); max-width:32rem; margin:1rem auto; }
.mobile-v2 .control-stack { display:flex; flex-direction:column; line-height:1.3; gap:.7rem; min-height:calc(100dvh - 6.5rem - env(safe-area-inset-bottom)); }
.mobile-v2 .control-stack > section { padding:1rem; border-radius:1.1rem; box-shadow:none; }
.mobile-v2 #approvals, .mobile-v2 #recent > div, .mobile-v2 #mobile-actions, .mobile-v2 dialog form.method-close { display:flex; align-items:center; justify-content:space-between; gap:.4rem; }
.mobile-v2 #approvals { position:sticky; top:0; z-index:2; padding:.8rem 1rem; flex-wrap:wrap; }
.mobile-v2 #mobile-mode:has(#site-summary:not([hidden])) :is(#mode-title,#mode-detail) {display:none;}
.mobile-v2 #site-summary {font-size:1.1rem;}
.mobile-v2 #site-summary::after {content:"Until disconnect"; display:block; font-size:.95rem; font-weight:400; color:var(--muted);}
.mobile-v2 #mode-title { display:block; font-size:1.2rem; }
.mobile-v2 #mode-detail { color:var(--muted); font-size:.95rem; font-variant-numeric:tabular-nums; }
.mobile-v2 button { min-height:3rem; font-size:1rem; border-radius:.8rem; white-space:normal; }
.mobile-v2 #stop-allowance { margin:0; width:auto; padding:.6rem .8rem; }
.mobile-v2 #change-mode, .mobile-v2 .method-close button { background:var(--tint); color:var(--accent); border:0; }
.mobile-v2 #hosted-owner { padding:1rem; }
.mobile-v2 .request-badge { margin:0; color:var(--accent); font-size:.9rem; text-transform:uppercase; letter-spacing:.07em; }
.mobile-v2 #hosted-fill-list { margin:0; }
.mobile-v2 #hosted-fill-list li:first-child { border:0; padding-top:.45rem; }
.mobile-v2 #hosted-fill-list h3 { font:700 1.55rem "Roboto Slab",serif; letter-spacing:-.03em; }
.mobile-v2 #hosted-fill-list p, .mobile-v2 #hosted-owner-status { margin:0; font-size:1rem; }
.mobile-v2 #hosted-fill-list li > button:not(.secondary)::after { content:none; }
.mobile-v2 #unlock:has(#session:not([hidden])) { padding:.6rem 1rem; }
.mobile-v2 #unlock:has(#session:not([hidden])) .unlock-heading { display:none; }
.mobile-v2 #unlock :is(#binding,#session,#browser-binding,#unlock-status) { padding-top:0; margin:0; font-size:.95rem; }
.mobile-v2 #unlock form { gap:.7rem; }
.mobile-v2 #hosted-fill-list .field-progress { display:flex; flex-wrap:wrap; justify-content:space-between; gap:.3rem; padding:.45rem 0; border-top:1px solid var(--line); }
.mobile-v2 .field-progress strong { color:var(--accent); }
.mobile-v2 #hosted-owner-status:not(:empty) { margin-top:.5rem; }
.mobile-v2 #hosted-fill-list:empty + #hosted-owner-status { margin-top:0; }
.mobile-v2 #access-settings > p { font-size:1rem; }
.mobile-v2 :is(#approval-mode-controls,#durations) label { font-size:1rem; }
.mobile-v2 #recent { padding:0 1rem; }
.mobile-v2 #recent-title { margin:0; font:700 1.1rem "Roboto Condensed",sans-serif; }
.mobile-v2 :is(#recent-list,#history-list) { padding:0; margin:0; list-style:none; }
.mobile-v2 :is(#recent-list,#history-list) li { display:grid; grid-template-columns:1fr auto; align-items:center; min-height:3.5rem; border-top:1px solid var(--line); padding:.4rem 0; overflow-wrap:anywhere; }
.mobile-v2 time { grid-column:2; grid-row:1/3; }
.mobile-v2 :is(#recent-list,#history-list) :is(span,time) { color:var(--muted); font-size:.94rem; }
.mobile-v2 #mobile-actions { position:sticky; bottom:env(safe-area-inset-bottom); flex-wrap:wrap; background:white; border:1px solid var(--line); border-radius:1rem; margin-top:auto; padding:.3rem; z-index:2; }
.mobile-v2 #mobile-actions button, .mobile-v2 #view-history { flex:1; padding:.25rem; margin:0; border:0; background:white; color:var(--accent); }
.mobile-v2 #view-history { flex:none; }
.mobile-v2 #mobile-actions #disconnect { color:#a12233; }
.mobile-v2 dialog { width:min(100%,36rem); max-width:100%; max-height:90dvh; margin:auto auto 0; border:none; border-radius:1.25rem 1.25rem 0 0; padding:0 1rem max(1rem,env(safe-area-inset-bottom)); color:var(--ink); overscroll-behavior:contain; }
.mobile-v2 dialog::backdrop { background:#102f6470; }
.mobile-v2 dialog form.method-close { position:sticky; top:0; padding:.6rem 0; background:white; z-index:1; font-size:1.25rem; }
.mobile-v2 dialog > section { padding:1rem 0; border-top:1px solid var(--line); }
.mobile-v2 dialog .support-stack { position:static; }
.mobile-v2 #more-panel footer { width:100%; }
.mobile-v2:has(#browser-sessions[hidden]) #open-sessions,
.mobile-v2:has(#approvals[hidden]) :is(#open-settings,#recent) { display:none; }
.mobile-v2:has(#stop-allowance:not([hidden])) #change-mode { display:none; }
.mobile-v2:has(#pairing-window:not([hidden])) .control-stack { min-height:0; }
.mobile-v2:has(#session[hidden]) #mobile-actions { margin-top:0; }
@media(max-height:780px) {
  .mobile-v2 .access-layout { margin:.5rem auto; }
  .mobile-v2 .control-stack { gap:.45rem; }
  .mobile-v2 #hosted-fill-list li { row-gap:.25rem; }
  .mobile-v2 #unlock:has(#session:not([hidden])) { padding:.35rem 1rem; }
  .mobile-v2 #hosted-fill-list .field-progress { padding:.25rem 0; }
  .mobile-v2 #recent-list li { min-height:3rem; padding:.2rem 0; }
  .mobile-v2 #hosted-owner { padding:.75rem; }
  .mobile-v2 #approvals { padding:.45rem .8rem; }
  .mobile-v2 .masthead { min-height:3.5rem; }
}
`;
