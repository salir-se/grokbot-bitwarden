import { expect, test } from "bun:test";

import { buildSite } from "./build.ts";
import {
  CLI_COMMANDS,
  CLI_STDOUT,
  COFFEE_LABEL,
  COFFEE_URL,
  GROK_CONNECTOR,
  MCP_URL,
  SITE_ORIGIN,
} from "./src/content.ts";

test("install page smoke exposes copyable Grok Bot and CLI instructions with SEO and GEO", async () => {
  // Given: the public install site is built with Bun's React renderer
  const site = await buildSite();

  // When: a browser or crawler reads the shipped HTML, robots, sitemap, and answer-engine notes
  const html = site.html;
  const llms = site.llms;
  const robots = site.robots;
  const sitemap = site.sitemap;

  // Then: the page is the canonical install URL and names one clear topic
  expect(html).toContain("<title>Install Grokbot Bitwarden in Grok Bot</title>");
  expect(html).toContain(`<link rel="canonical" href="${SITE_ORIGIN}/">`);
  expect(html).toContain('name="description"');
  expect(html).toContain('property="og:title"');
  expect(html).toContain('name="twitter:card"');
  expect(html).toContain("application/ld+json");
  expect(html).toContain('"@type":"HowTo"');
  expect(html).toContain('"@type":"FAQPage"');

  // And: the Grok Bot instructions can be copied and name the owned connector
  expect(MCP_URL).toBe("https://gbb.salir.one/mcp");
  expect(html).toContain(GROK_CONNECTOR);
  expect(html).toContain("https://gbb.salir.one/mcp");
  expect(html).not.toContain("workers.dev");
  expect(html).toContain("Copy Grok Bot connector");
  expect(html).toContain("secretHandling");
  expect(html).toContain("does not read a Bitwarden vault");

  // And: the CLI command installs the published package and runs it on the owner's machine
  expect(CLI_COMMANDS).toBe("bunx @salir/grokbot-bitwarden-cli");
  expect(html).toContain("bunx @salir/grokbot-bitwarden-cli");
  expect(html).toContain("Bun installs that package and runs it");
  expect(html).not.toContain("git clone");
  expect(html).not.toContain("packaging/public-cli");
  expect(html).toContain(CLI_STDOUT);
  expect(html).toContain("Copy CLI commands");
  expect(html).toContain("does not unlock Bitwarden");

  // And: every public page offers the same Buy Me a Coffee link
  expect(COFFEE_URL).toBe("https://buymeacoffee.com/salir");
  expect(COFFEE_LABEL).toBe("Buy me a coffee");
  expect(html).toContain(`href="${COFFEE_URL}"`);
  expect(html).toContain(COFFEE_LABEL);
  expect(html).toContain('rel="noreferrer noopener"');

  // And: answer engines get the same facts in plain text
  expect(llms).toContain(SITE_ORIGIN);
  expect(llms).toContain("https://gbb.salir.one/mcp");
  expect(llms).toContain("bunx @salir/grokbot-bitwarden-cli");
  expect(llms).not.toContain("workers.dev");
  expect(llms).toContain(GROK_CONNECTOR);
  expect(llms).toContain(CLI_STDOUT);
  expect(robots).toContain("Allow: /");
  expect(sitemap).toContain(`${SITE_ORIGIN}/`);
  expect(site.script.length).toBeGreaterThan(0);
});
