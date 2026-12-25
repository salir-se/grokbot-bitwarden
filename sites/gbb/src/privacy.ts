import { pageFontCss } from "../../../packages/mcp-plugin/src/page-fonts.ts";
import { SITE_ORIGIN } from "./content.ts";

/** Render only the reviewed repository policy. There is no request input or client runtime. */
export function privacyPage(policy: string) {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Grok Bot Bitwarden Receiver privacy policy</title>
  <meta name="description" content="How the Grok Bot Bitwarden Receiver and hosted access service handle pairing, approved browser fills, notifications and website sessions.">
  <link rel="canonical" href="${SITE_ORIGIN}/privacy">
  <link rel="icon" href="/gbb-icon.svg">
  <style>
    ${pageFontCss("/fonts")}
    body { margin: 0; background: #f5f8fe; color: #17243a; font: 1.15rem/1.6 "Roboto Condensed", sans-serif; }
    header { background: #123d9b; }
    header a { display: flex; align-items: center; gap: .75rem; color: white; font-weight: bold; text-decoration: none; }
    main, header a { max-width: 42rem; margin-inline: auto; padding: 1.25rem clamp(1.2rem, 5vw, 3rem); }
    main { padding-bottom: 4rem; overflow-wrap: anywhere; }
    a { color: #114fc4; text-underline-offset: .15em; }
    h1, h2 { font: 650 clamp(2rem, 5vw, 3rem)/1.16 "Roboto Slab", serif; letter-spacing: -.03em; color: #0c3276; }
    h1 + p { color: #51627c; font-size: 1rem; }
    h2 { margin-top: 2rem; font-size: 1.6rem; }
    ul { padding-left: 1.2rem; }
    li { margin-bottom: 1rem; }
  </style>
</head>
<body>
  <header><a href="/"><img src="/gbb-icon.svg" alt="" width="36" height="36">Grok Bot Bitwarden Receiver</a></header>
  <main>${Bun.markdown.html(policy)}</main>
</body>
</html>
`;
}
