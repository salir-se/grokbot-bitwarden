import { mkdir, readdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { ACCESS_ICON_192_BASE64 } from "../../packages/mcp-plugin/src/access-icons.ts";
import { COFFEE_BUTTON_STYLE } from "../../packages/mcp-plugin/src/coffee-button.ts";
import { GBB_APP_SVG, GBB_MARK_SVG } from "../../packages/mcp-plugin/src/gbb-brand.ts";
import { PAGE_BRAND_PNG } from "../../packages/mcp-plugin/src/page-brand.ts";
import {
  PAGE_FONT_NOTICE,
  PAGE_FONTS,
  pageFontCss,
} from "../../packages/mcp-plugin/src/page-fonts.ts";
import { buildLabel } from "../../packages/mcp-plugin/src/public-build.ts";
import LANDING_FONTS from "./assets/fonts.json";
import { packageReceiver } from "./package-receiver.ts";
import { checked } from "./src/compatibility.ts";
import { compatibilityMarkup } from "./src/CompatibilityPage.tsx";
import {
  CLI_COMMANDS,
  CLI_REASONS,
  CLI_STDOUT,
  FAQ,
  GROK_CONNECTOR,
  MCP_URL,
  PAGE_DESCRIPTION,
  PAGE_TITLE,
  RECEIVER_RECEIPT_PATH,
  RECEIVER_ZIP_PATH,
  SIGN_IN_DEMOS,
  SITE_ORIGIN,
  SOCIAL_DESCRIPTION,
  SOCIAL_IMAGE_ALT,
  STAGING_FAQ,
  STAGING_GROK_CONNECTOR,
  STAGING_PAGE_DESCRIPTION,
  stagingGrokConnector,
  WEB_STORE_URL,
} from "./src/content.ts";
import { guideDate, guidePaths, publicDocuments, publicIndexNowProof } from "./src/discovery.ts";
import { guidePages } from "./src/guides.tsx";
import { privacyPage } from "./src/privacy.ts";
import { renderPage } from "./src/render.tsx";

import compatibilityCss from "./src/compatibility.css" with { type: "text" };
import css from "./src/styles.css" with { type: "text" };

const rootDir = import.meta.dir;

function jsonForHtml(value: unknown) {
  return JSON.stringify(value).replaceAll("<", "\\u003c");
}

function structuredData(staging = false, setupPrompt = STAGING_GROK_CONNECTOR) {
  const description = staging ? STAGING_PAGE_DESCRIPTION : PAGE_DESCRIPTION;
  return {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "WebPage",
        "@id": `${SITE_ORIGIN}/#webpage`,
        url: `${SITE_ORIGIN}/`,
        name: PAGE_TITLE,
        description,
        inLanguage: "en",
        isPartOf: {
          "@type": "WebSite",
          "@id": SITE_ORIGIN + "/#website",
          publisher: { "@id": SITE_ORIGIN + "/#publisher" },
          name: "Grok Bot Bitwarden",
          url: `${SITE_ORIGIN}/`,
        },
      },
      {
        "@type": "Organization",
        "@id": SITE_ORIGIN + "/#publisher",
        name: "salir-se",
        url: "https://github.com/salir-se",
      },
      ...(staging
        ? [
            {
              "@type": "SoftwareApplication",
              "@id": SITE_ORIGIN + "/#receiver",
              name: "Grok Bot Bitwarden Receiver",
              applicationCategory: "BrowserApplication",
              operatingSystem: "Chrome",
              url: SITE_ORIGIN + "/chrome-extension",
              installUrl: WEB_STORE_URL,
              publisher: { "@id": SITE_ORIGIN + "/#publisher" },
            },
          ]
        : []),
      {
        "@type": "HowTo",
        "@id": `${SITE_ORIGIN}/#install`,
        name: "Install the Grok Bot Bitwarden companion in Grok Bot",
        description,
        step: [
          {
            "@type": "HowToStep",
            name: "Paste the setup prompt into Grok Bot",
            text: staging ? setupPrompt : GROK_CONNECTOR,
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
        mainEntity: (staging ? STAGING_FAQ : FAQ).map((item) => ({
          "@type": "Question",
          name: item.question,
          acceptedAnswer: { "@type": "Answer", text: item.answer },
        })),
      },
      {
        "@type": "SoftwareApplication",
        name: "Grok Bot Bitwarden",
        applicationCategory: "DeveloperApplication",
        operatingSystem: "Cross-platform",
        url: `${SITE_ORIGIN}/`,
        description,
        offers: { "@type": "Offer", price: "0", priceCurrency: "USD" },
      },
    ],
  };
}

export function llmsText(staging = false, setupPrompt = STAGING_GROK_CONNECTOR) {
  return `# Grok Bot Bitwarden

> Public install page: ${SITE_ORIGIN}/
> The Track 2 companion does not read a Bitwarden vault. secretHandling is none.

## Website compatibility

Check the public directory at ${SITE_ORIGIN}/compatibility. Detection alone does not establish a successful sign-in or support for a particular MCP client.

## Install in Grok Bot

${staging ? setupPrompt : GROK_CONNECTOR}

Server URL: ${MCP_URL}

## Planned local mode: five reasons

${CLI_REASONS.map((reason, index) => `${index + 1}. ${reason.title}: ${reason.detail}`).join("\n")}

The persistent local CLI is not available in this build. Persistent availability does not mean permanent access.

## Optional CLI package version check

${CLI_COMMANDS}

Expected stdout: ${CLI_STDOUT}

The command does not unlock Bitwarden. The persistent local CLI is not available in this build.

## Facts

${(staging ? STAGING_FAQ : FAQ).map((item) => `Q: ${item.question}\nA: ${item.answer}`).join("\n\n")}
`;
}

export function robotsText() {
  return `User-agent: *
Allow: /

Sitemap: ${SITE_ORIGIN}/sitemap.xml
`;
}

export function sitemapText(guides: ReturnType<typeof guidePages> = []) {
  const pages = [
    ...publicDocuments.map((path) => ({
      path,
      modified:
        path === "/privacy"
          ? "2026-12-16"
          : path === "/compatibility" && checked > guideDate
            ? checked
            : guideDate,
    })),
    ...guides,
  ];
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${pages.map(({ path, modified }) => `  <url><loc>${SITE_ORIGIN}${path}</loc><lastmod>${modified}</lastmod></url>`).join("\n")}
</urlset>
`;
}

export async function buildSite(sourceSha?: string, options: { staging?: boolean } = {}) {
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
  if ((revision !== "" || options.staging) && !/^[0-9a-f]{40}$/.test(revision))
    throw new Error("INVALID_BUILD_REVISION");
  const guides = options.staging ? guidePages() : [];
  const setupPrompt = options.staging ? stagingGrokConnector(revision) : GROK_CONNECTOR;
  const rendered = renderPage(buildLabel(revision), options.staging, revision);
  const built = await Bun.build({
    entrypoints: [
      join(rootDir, "src/main.tsx"),
      join(rootDir, "src/carousel.ts"),
      join(rootDir, "src/filter-compatibility.ts"),
    ],
    target: "browser",
    minify: true,
    format: "esm",
  });
  if (!built.success) throw new Error("install site bundle failed");
  const script = await built.outputs.find((output) => output.path.endsWith("/main.js"))!.text();
  const carousel = await built.outputs
    .find((output) => output.path.endsWith("/carousel.js"))!
    .text();
  const notice = await Bun.file(join(rootDir, "assets/carousel-license.txt")).text();
  const carouselScript = `/*!
${notice}*/
${carousel}`;
  const compatibilityScript = await built.outputs
    .find((output) => output.path.endsWith("/filter-compatibility.js"))!
    .text();
  const compatibilityHtml = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Website compatibility · Grok Bot / Bitwarden</title>
  <meta name="description" content="Search public login page checks for the Chrome extension. See which fields were selectable and what your MCP client needs.">
  <link rel="canonical" href="${SITE_ORIGIN}/compatibility">
  <link rel="icon" type="image/svg+xml" href="/gbb-icon.svg">
  <style>${pageFontCss("/fonts", LANDING_FONTS)}
${compatibilityCss}
${COFFEE_BUTTON_STYLE}</style>
</head>
<body>
  ${compatibilityMarkup(!!options.staging, buildLabel(revision))}
  <script type="module" src="/compatibility.js"></script>
</body>
</html>`;
  const description = options.staging ? STAGING_PAGE_DESCRIPTION : PAGE_DESCRIPTION;
  const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${PAGE_TITLE}</title>
  <link rel="icon" href="/favicon.ico" sizes="192x192">
  <link rel="icon" type="image/svg+xml" href="/gbb-icon.svg" sizes="any">
  <link rel="apple-touch-icon" href="/icon-192.png">
  <meta name="description" content="${description}">
  <link rel="canonical" href="${SITE_ORIGIN}/">
  <meta name="robots" content="index,follow,max-image-preview:large">
  <meta property="og:type" content="website">
  <meta property="og:site_name" content="Grok Bot Bitwarden">
  <meta property="og:url" content="${SITE_ORIGIN}/">
  <meta property="og:title" content="${PAGE_TITLE}">
  <meta property="og:description" content="${SOCIAL_DESCRIPTION}">
  <meta property="og:locale" content="en">
  <meta property="og:image" content="${SITE_ORIGIN}/social-card.png">
  <meta property="og:image:type" content="image/png">
  <meta property="og:image:width" content="1200">
  <meta property="og:image:height" content="630">
  <meta property="og:image:alt" content="${SOCIAL_IMAGE_ALT}">
  <meta name="twitter:card" content="summary_large_image">
  <meta name="twitter:title" content="${PAGE_TITLE}">
  <meta name="twitter:description" content="${SOCIAL_DESCRIPTION}">
  <meta name="twitter:image" content="${SITE_ORIGIN}/social-card.png">
  <meta name="twitter:image:alt" content="${SOCIAL_IMAGE_ALT}">
  <link rel="alternate" type="text/plain" href="/llms.txt" title="Facts for answer engines">
  <script type="application/ld+json">${jsonForHtml(structuredData(options.staging, setupPrompt))}</script>
  ${LANDING_FONTS.map((font) => `<link rel="preload" href="/fonts/${font.file}" as="font" type="font/woff2" crossorigin>`).join("\n  ")}
  <style>${pageFontCss("/fonts", LANDING_FONTS)}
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
    carouselScript,
    compatibilityHtml,
    privacyHtml: privacyPage(
      await Bun.file(join(rootDir, "../../docs/receiver-privacy.md")).text(),
    ),
    compatibilityScript,
    guides,
    llms:
      llmsText(options.staging, setupPrompt) +
      (guides.length
        ? "\n## Public guides and evidence\n\n" +
          guides
            .map((item) => `- [${item.title}](${SITE_ORIGIN}${item.path}) — ${item.summary}`)
            .join("\n") +
          "\n"
        : ""),
    robots: robotsText(),
    sitemap: sitemapText(guides),
    ...(options.staging ? { receiver: await packageReceiver(revision, SITE_ORIGIN) } : {}),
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
  for (const font of LANDING_FONTS)
    await writeFile(
      join(outDir, "fonts", font.file),
      new Uint8Array(await Bun.file(join(rootDir, "assets/fonts", font.file)).arrayBuffer()),
    );
  await writeFile(
    join(outDir, "fonts", "NOTICE.txt"),
    PAGE_FONT_NOTICE +
      "\n\nLanding variants (FontTools 4.61.1; heading weight 550):\n" +
      JSON.stringify(LANDING_FONTS, null, 2),
  );
  await writeFile(join(outDir, "brand.png"), Buffer.from(PAGE_BRAND_PNG, "base64"));
  await writeFile(join(outDir, "gbb-icon.svg"), GBB_APP_SVG);
  await writeFile(join(outDir, "gbb-mark.svg"), GBB_MARK_SVG);
  await writeFile(join(outDir, "icon-192.png"), Buffer.from(ACCESS_ICON_192_BASE64, "base64"));
  // Link-preview card; its source is assets/social-card.html, rendered at 1200x630.
  await writeFile(
    join(outDir, "social-card.png"),
    new Uint8Array(await Bun.file(join(rootDir, "assets/social-card.png")).arrayBuffer()),
  );
  await writeFile(
    join(outDir, "brand-256.webp"),
    new Uint8Array(await Bun.file(join(rootDir, "assets/brand-256.webp")).arrayBuffer()),
  );
  for (const { poster } of SIGN_IN_DEMOS) {
    await Bun.write(join(outDir, poster), Bun.file(join(rootDir, "assets", poster)));
  }
  // ICO wraps our existing project PNG so implicit browser requests also receive a real icon.
  const icon = Buffer.from(ACCESS_ICON_192_BASE64, "base64");
  const favicon = Buffer.alloc(22 + icon.length);
  favicon.writeUInt16LE(1, 2);
  favicon.writeUInt16LE(1, 4);
  favicon[6] = favicon[7] = 192;
  favicon.writeUInt16LE(1, 10);
  favicon.writeUInt16LE(32, 12);
  favicon.writeUInt32LE(icon.length, 14);
  favicon.writeUInt32LE(22, 18);
  icon.copy(favicon, 22);
  await writeFile(join(outDir, "favicon.ico"), favicon);
  await mkdir(join(outDir, "compatibility"), { recursive: true });
  for (const path of guidePaths) {
    const file = join(outDir, path.slice(1) + ".html");
    const page = pages.guides.find((item) => item.path === path);
    if (page) await writeFile(file, page.html);
    else await rm(file, { force: true });
  }
  const proof = join(outDir, publicIndexNowProof + ".txt");
  if (pages.guides.length) await writeFile(proof, publicIndexNowProof);
  else await rm(proof, { force: true });
  await writeFile(join(outDir, "index.html"), pages.html);
  await writeFile(join(outDir, "404.html"), pages.html);
  await writeFile(join(outDir, "install.js"), pages.script);
  await writeFile(join(outDir, "carousel.js"), pages.carouselScript);
  await writeFile(join(outDir, "privacy.html"), pages.privacyHtml);
  await writeFile(join(outDir, "compatibility.html"), pages.compatibilityHtml);
  await writeFile(join(outDir, "compatibility.js"), pages.compatibilityScript);
  await writeFile(join(outDir, "llms.txt"), pages.llms);
  await writeFile(join(outDir, "robots.txt"), pages.robots);
  await writeFile(join(outDir, "sitemap.xml"), pages.sitemap);
  if (pages.receiver) {
    await mkdir(join(outDir, "downloads"), { recursive: true });
    await writeFile(join(outDir, pages.receiver.zipPath.slice(1)), pages.receiver.zip);
    await writeFile(join(outDir, pages.receiver.receiptPath.slice(1)), pages.receiver.receipt);
    await writeFile(join(outDir, RECEIVER_ZIP_PATH.slice(1)), pages.receiver.zip);
    await writeFile(join(outDir, RECEIVER_RECEIPT_PATH.slice(1)), pages.receiver.receipt);
  } else {
    await rm(join(outDir, RECEIVER_ZIP_PATH.slice(1)), { force: true });
    await rm(join(outDir, RECEIVER_RECEIPT_PATH.slice(1)), { force: true });
    const downloads = join(outDir, "downloads");
    for (const name of await readdir(downloads).catch((error) => {
      if (error.code === "ENOENT") return [];
      throw error;
    })) {
      if (/^gbb-trusted-receiver-v[0-9A-Za-z.+-]+-[a-f0-9]{8}\.(?:zip|receipt\.json)$/.test(name))
        await rm(join(downloads, name), { force: true });
    }
  }
  return outDir;
}

if (import.meta.main) {
  const outDir = await writeSite(
    await buildSite(undefined, { staging: process.env.APP_ENV === "staging" }),
  );
  console.log(`install site built: ${outDir}`);
}
