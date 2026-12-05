import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { COFFEE_BUTTON_STYLE } from "../../packages/mcp-plugin/src/coffee-button.ts";
import {
  PAGE_FONT_NOTICE,
  PAGE_FONTS,
  pageFontCss,
} from "../../packages/mcp-plugin/src/page-fonts.ts";
import { buildLabel } from "../../packages/mcp-plugin/src/public-build.ts";
import {
  CLI_COMMANDS,
  CLI_REASONS,
  CLI_STDOUT,
  FAQ,
  GROK_CONNECTOR,
  MCP_URL,
  PAGE_DESCRIPTION,
  PAGE_TITLE,
  SITE_ORIGIN,
} from "./src/content.ts";
import { renderPage } from "./src/render.tsx";

import css from "./src/styles.css" with { type: "text" };

const rootDir = import.meta.dir;

function jsonForHtml(value: unknown) {
  return JSON.stringify(value).replaceAll("<", "\\u003c");
}

function structuredData() {
  return {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "WebPage",
        "@id": `${SITE_ORIGIN}/#webpage`,
        url: `${SITE_ORIGIN}/`,
        name: PAGE_TITLE,
        description: PAGE_DESCRIPTION,
        inLanguage: "en",
        isPartOf: { "@type": "WebSite", name: "Grokbot Bitwarden", url: `${SITE_ORIGIN}/` },
      },
      {
        "@type": "HowTo",
        "@id": `${SITE_ORIGIN}/#install`,
        name: "Install the Grokbot Bitwarden companion in Grok Bot",
        description: PAGE_DESCRIPTION,
        step: [
          {
            "@type": "HowToStep",
            name: "Paste the setup prompt into Grok Bot",
            text: GROK_CONNECTOR,
          },
          {
            "@type": "HowToStep",
            name: "Unlock and confirm on your own device",
            text: "Open the access page outside the agent browser, unlock Bitwarden there, then read the six-digit verification code to Grok Bot. Keep the page open and choose Disconnect to withdraw access.",
          },
        ],
      },
      {
        "@type": "FAQPage",
        "@id": `${SITE_ORIGIN}/#faq`,
        mainEntity: FAQ.map((item) => ({
          "@type": "Question",
          name: item.question,
          acceptedAnswer: { "@type": "Answer", text: item.answer },
        })),
      },
      {
        "@type": "SoftwareApplication",
        name: "Grokbot Bitwarden",
        applicationCategory: "DeveloperApplication",
        operatingSystem: "Cross-platform",
        url: `${SITE_ORIGIN}/`,
        description: PAGE_DESCRIPTION,
        offers: { "@type": "Offer", price: "0", priceCurrency: "USD" },
      },
    ],
  };
}

export function llmsText() {
  return `# Grokbot Bitwarden

> Public install page: ${SITE_ORIGIN}/
> The Track 2 companion does not read a Bitwarden vault. secretHandling is none.

## Install in Grok Bot

${GROK_CONNECTOR}

Server URL: ${MCP_URL}

## Planned local mode: five reasons

${CLI_REASONS.map((reason, index) => `${index + 1}. ${reason.title}: ${reason.detail}`).join("\n")}

The persistent local CLI is not available in this build. Persistent availability does not mean permanent access.

## Optional CLI package version check

${CLI_COMMANDS}

Expected stdout: ${CLI_STDOUT}

The command does not unlock Bitwarden. The persistent local CLI is not available in this build.

## Facts

${FAQ.map((item) => `Q: ${item.question}\nA: ${item.answer}`).join("\n\n")}
`;
}

export function robotsText() {
  return `User-agent: *
Allow: /

Sitemap: ${SITE_ORIGIN}/sitemap.xml
`;
}

export function sitemapText() {
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url>
    <loc>${SITE_ORIGIN}/</loc>
  </url>
  <url>
    <loc>${SITE_ORIGIN}/llms.txt</loc>
  </url>
</urlset>
`;
}

export async function buildSite(sourceSha?: string) {
  const revision =
    sourceSha ??
    Bun.spawnSync(["git", "rev-parse", "HEAD"], {
      cwd: rootDir,
      stdout: "pipe",
      stderr: "ignore",
      env: { PATH: process.env.PATH, HOME: process.env.HOME },
    })
      .stdout.toString()
      .trim();
  if (revision !== "" && !/^[0-9a-f]{40}$/.test(revision))
    throw new Error("INVALID_BUILD_REVISION");
  const rendered = renderPage(buildLabel(revision));
  const built = await Bun.build({
    entrypoints: [join(rootDir, "src/main.tsx")],
    target: "browser",
    minify: true,
    format: "esm",
    define: { GBB_BUILD_SHA: JSON.stringify(revision) },
  });
  if (!built.success) throw new Error("install site bundle failed");
  const script = await built.outputs[0]!.text();
  const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${PAGE_TITLE}</title>
  <meta name="description" content="${PAGE_DESCRIPTION}">
  <link rel="canonical" href="${SITE_ORIGIN}/">
  <meta name="robots" content="index,follow,max-image-preview:large">
  <meta property="og:type" content="website">
  <meta property="og:site_name" content="Grokbot Bitwarden">
  <meta property="og:url" content="${SITE_ORIGIN}/">
  <meta property="og:title" content="${PAGE_TITLE}">
  <meta property="og:description" content="${PAGE_DESCRIPTION}">
  <meta property="og:locale" content="en">
  <meta name="twitter:card" content="summary">
  <meta name="twitter:title" content="${PAGE_TITLE}">
  <meta name="twitter:description" content="${PAGE_DESCRIPTION}">
  <link rel="alternate" type="text/plain" href="/llms.txt" title="Facts for answer engines">
  <script type="application/ld+json">${jsonForHtml(structuredData())}</script>
  <style>${pageFontCss("/fonts")}
${css}
${COFFEE_BUTTON_STYLE}</style>
</head>
<body>
  <div id="root">${rendered}</div>
  <script type="module" src="/install.js"></script>
</body>
</html>
`;
  return {
    html,
    script,
    llms: llmsText(),
    robots: robotsText(),
    sitemap: sitemapText(),
  };
}

export async function writeSite(
  site?: Awaited<ReturnType<typeof buildSite>>,
  outDir = join(rootDir, "dist"),
) {
  const pages = site ?? (await buildSite());
  await mkdir(outDir, { recursive: true });
  await mkdir(join(outDir, "fonts"), { recursive: true });
  for (const font of PAGE_FONTS) await writeFile(join(outDir, "fonts", font.file), font.bytes);
  await writeFile(join(outDir, "fonts", "NOTICE.txt"), PAGE_FONT_NOTICE);
  await writeFile(join(outDir, "index.html"), pages.html);
  await writeFile(join(outDir, "404.html"), pages.html);
  await writeFile(join(outDir, "install.js"), pages.script);
  await writeFile(join(outDir, "llms.txt"), pages.llms);
  await writeFile(join(outDir, "robots.txt"), pages.robots);
  await writeFile(join(outDir, "sitemap.xml"), pages.sitemap);
  return outDir;
}

if (import.meta.main) {
  const outDir = await writeSite();
  console.log(`install site built: ${outDir}`);
}
