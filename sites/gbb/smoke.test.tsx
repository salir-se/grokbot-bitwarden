import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import manifest from "../../package.json";
import receiverManifest from "../../packages/browser-receiver/package.json";
import { PAGE_FONTS } from "../../packages/mcp-plugin/src/page-fonts.ts";
import { destinations } from "../../scripts/website-smoke.ts";
import LANDING_FONTS from "./assets/fonts.json";
import { buildSite, writeSite } from "./build.ts";
import { checkSearch } from "./check-search.ts";
import survey from "./compatibility.json";
import { checked, directoryRows } from "./src/compatibility.ts";
import {
  CLI_COMMANDS,
  CLI_REASONS,
  CLI_STDOUT,
  COFFEE_LABEL,
  COFFEE_URL,
  FAQ,
  GROK_CONNECTOR,
  MCP_URL,
  SITE_ORIGIN,
  SOCIAL_DESCRIPTION,
  SOURCE_URL,
  STAGING_GROK_CONNECTOR,
  WEB_STORE_URL,
} from "./src/content.ts";

test("both setup prompts keep chat previews from taking the phone invitation", () => {
  // Given: the default and staging setup prompts
  for (const prompt of [GROK_CONNECTOR, STAGING_GROK_CONNECTOR]) {
    // When: Grok Bot follows the owner's check-in instructions
    const checkIn = prompt.slice(prompt.indexOf("Bitwarden check-in"));

    // Then: the image comes first and the fallback cannot be rendered as a clickable link
    expect(checkIn).toContain("qrSvgUrl");
    expect(checkIn).toContain("Never fetch, open or preview pageUrl");
    expect(checkIn).toContain("inline code");
  }
});

test("the hosted setup prompt handles a suspended phone before requiring live account lookup", () => {
  // Given: Grok Bot follows the hosted setup prompt in order
  // When: the receiver finds a password field but the phone is asleep
  const suspended = STAGING_GROK_CONNECTOR.indexOf("skip bitwarden_browser_accounts");

  // Then: the agent can queue the request without waiting for the phone
  expect(suspended).toBeGreaterThan(
    STAGING_GROK_CONNECTOR.indexOf("call bitwarden_browser_fields"),
  );
  expect(suspended).toBeLessThan(STAGING_GROK_CONNECTOR.indexOf("call bitwarden_browser_accounts"));
  expect(STAGING_GROK_CONNECTOR).not.toContain("for a locked source, ask me to reopen");
});

test("the page navigation offers a GitHub icon button for the source repository on desktop and phones", async () => {
  // Given: the public and staging builds of the install page.
  const sourceSha = "d".repeat(40);
  const builds = [await buildSite(sourceSha), await buildSite(sourceSha, { staging: true })];

  for (const { html } of builds) {
    // When: a visitor reads the page navigation.
    const nav = html.slice(html.indexOf('<nav class="masthead"'), html.indexOf("</nav>"));

    // Then: it links to the GitHub repository with an accessible name.
    expect(SOURCE_URL).toBe("https://github.com/salir-se/grokbot-bitwarden");
    expect(nav).toContain(`href="${SOURCE_URL}"`);
    expect(nav).toContain('aria-label="Source code on GitHub"');
    // And: it is an icon button with the GitHub mark rather than a text link.
    const start = nav.indexOf('<a class="masthead-source"');
    const button = nav.slice(start, nav.indexOf("</a>", start) + 4);
    expect(button).toContain('<svg aria-hidden="true"');
    expect(button.replace(/<[^>]+>/g, "").trim()).toBe("");
    // And: the link is not the navigation's last link, which phones hide.
    expect(nav.lastIndexOf(`href="${SOURCE_URL}"`)).toBeLessThan(nav.lastIndexOf('href="#facts"'));
  }
});

test("shared links show a large preview card with a short summary in chat apps", async () => {
  // Given: the public and staging builds written to disk.
  const directory = await mkdtemp(join(tmpdir(), "gbb-social-card-"));
  try {
    for (const staging of [false, true]) {
      const site = await buildSite("e".repeat(40), { staging });
      await writeSite(site, directory);

      // When: X, Teams, Slack or another messenger reads the page's preview tags.
      const meta = (key: string) =>
        new RegExp(`<meta (?:property|name)="${key}" content="([^"]*)">`).exec(site.html)?.[1];

      // Then: they get a large 1200x630 image at an absolute URL, with alt text.
      expect(meta("og:image")).toBe(`${SITE_ORIGIN}/social-card.png`);
      expect(meta("og:image:type")).toBe("image/png");
      expect(meta("og:image:width")).toBe("1200");
      expect(meta("og:image:height")).toBe("630");
      expect(meta("og:image:alt")).toContain("Give your agent access. Keep the decisions.");
      expect(meta("twitter:card")).toBe("summary_large_image");
      expect(meta("twitter:image")).toBe(`${SITE_ORIGIN}/social-card.png`);
      expect(meta("twitter:image:alt")).toBe(meta("og:image:alt"));
      // And: a summary short enough to show whole, the same for both builds.
      expect(meta("og:description")).toBe(SOCIAL_DESCRIPTION);
      expect(meta("twitter:description")).toBe(SOCIAL_DESCRIPTION);
      expect(SOCIAL_DESCRIPTION.length).toBeLessThanOrEqual(160);
      // And: the image is served as a real 1200x630 PNG.
      const png = new Uint8Array(await Bun.file(join(directory, "social-card.png")).arrayBuffer());
      const view = new DataView(png.buffer);
      expect([...png.slice(1, 4)]).toEqual([0x50, 0x4e, 0x47]);
      expect([view.getUint32(16), view.getUint32(20)]).toEqual([1200, 630]);
    }
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("staging setup offers the actual unpacked receiver while the default site stays unchanged", async () => {
  // Given: the same exact source revision for public/default and explicit staging builds.
  const sourceSha = "c".repeat(40);
  // When: each environment renders its install guidance and downloadable payloads.
  const production = await buildSite(sourceSha);
  const staging = await buildSite(sourceSha, { staging: true });
  // Then: only staging advertises the receiver and its actual three-tool flow.
  expect(production.receiver).toBeUndefined();
  expect(production.html).not.toContain("gbb-trusted-receiver.zip");
  expect(production.html).not.toContain(WEB_STORE_URL);
  expect(staging.receiver?.zip.byteLength).toBeGreaterThan(0);
  expect(staging.html).toContain(
    `/downloads/gbb-trusted-receiver-v${receiverManifest.version}-cccccccc.zip`,
  );
  expect(staging.html).toContain(
    `/downloads/gbb-trusted-receiver-v${receiverManifest.version}-cccccccc.receipt.json`,
  );
  for (const text of [
    "chrome://extensions",
    "Load unpacked",
    "bitwarden_browser_pair",
    "bitwarden_browser_fields",
    "bitwarden_browser_fill",
    "input_unknown",
    "same idempotency_key",
    "finish binding automatically",
    "120 seconds after code acceptance",
  ]) {
    expect(staging.html).toContain(text);
    expect(staging.llms).toContain(text);
  }
  // And: visitors can click through to the store, and Grok Bot's prompt offers both installs.
  expect(staging.html).toContain(`href="${WEB_STORE_URL}"`);
  const prompt = /<code>(Set up the staging[^]*?)<\/code>/.exec(staging.html)![1]!;
  expect(prompt).toContain(WEB_STORE_URL);
  expect(prompt).toContain(
    `${SITE_ORIGIN}/downloads/gbb-trusted-receiver-v${receiverManifest.version}-cccccccc.zip`,
  );
  expect(staging.html).not.toContain("cannot put the login into a page");
  expect(staging.html).not.toContain(
    "Website autofill and persistent CLI access are not available in this build.",
  );
  expect(staging.html).toContain("bitwarden_browser_pair");
  // And: writing a production build over staging output cannot leave a hidden staging download.
  const directory = await mkdtemp(join(tmpdir(), "gbb-staging-install-"));
  try {
    await writeSite(staging, directory);
    expect(await Bun.file(join(directory, "downloads/gbb-trusted-receiver.zip")).exists()).toBe(
      true,
    );
    expect(
      new Bun.CryptoHasher("sha256")
        .update(await Bun.file(join(directory, "brand.png")).arrayBuffer())
        .digest("hex"),
    ).toBe("54439f0ca38e052aab3e8e85280e1bdfe6c820e8a625897400d4d347bf39d017");
    await writeSite(production, directory);
    expect(await Bun.file(join(directory, "downloads/gbb-trusted-receiver.zip")).exists()).toBe(
      false,
    );
    expect(
      await Bun.file(join(directory, "downloads/gbb-trusted-receiver.receipt.json")).exists(),
    ).toBe(false);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

function ldGraph(html: string) {
  const script = /<script type="application\/ld\+json">(.*?)<\/script>/.exec(html);
  if (!script) throw new Error("structured data script is missing");
  const parsed = JSON.parse(script[1]!) as { "@graph": Array<Record<string, unknown>> };
  return parsed["@graph"];
}

test("install page smoke exposes copyable Grok Bot and CLI instructions with SEO and GEO", async () => {
  // Given: the public install site is built with Bun's React renderer
  const sourceSha = "a".repeat(40);
  const site = await buildSite(sourceSha);

  // When: a browser or crawler reads the shipped HTML, robots, sitemap, and answer-engine notes
  const html = site.html;
  const llms = site.llms;
  const robots = site.robots;
  const sitemap = site.sitemap;

  // Then: the page is the canonical install URL and names one clear topic
  expect(html).toContain("<title>Connect Grok Bot to Bitwarden</title>");
  expect(html).toContain(`<link rel="canonical" href="${SITE_ORIGIN}/">`);
  expect(html).toContain('name="description"');
  expect(html).toContain('property="og:title"');
  expect(html).toContain('name="twitter:card"');
  expect(html).toContain("application/ld+json");
  expect(html).toContain(`v${manifest.version} · aaaaaaaa`);
  expect(html.includes(sourceSha.slice(0, 8))).toBe(true);
  expect(html).toContain('"@type":"HowTo"');
  expect(html).toContain('"@type":"FAQPage"');

  // And: the Grok Bot instructions can be copied and name the owned connector
  expect(MCP_URL).toBe("https://gbb.salir.one/mcp");
  expect(html).toContain(GROK_CONNECTOR);
  expect(html).toContain("https://gbb.salir.one/mcp");
  expect(html).not.toContain("workers.dev");
  expect(html).toContain("Copy setup prompt");
  expect(html).toContain("secretHandling");
  expect(html).toContain("does not read a Bitwarden vault");

  // And: the CLI command installs the published package and runs it on the owner's machine
  expect(CLI_COMMANDS).toBe("bunx @salir/grokbot-bitwarden-cli");
  expect(html).toContain("bunx @salir/grokbot-bitwarden-cli");
  expect(html).toContain("Bun installs that package and runs it");
  expect(html).not.toContain("git clone");
  expect(html).not.toContain("packaging/public-cli");
  expect(html).toContain(CLI_STDOUT);
  expect(html).toContain("Copy version-check command");
  expect(html).toContain("does not unlock Bitwarden");
  expect(CLI_REASONS.length).toBe(5);
  for (const reason of CLI_REASONS) expect(html).toContain(reason.title);
  expect(html).toContain("Planned local mode");

  // And: every public page offers the same Buy Me a Coffee link
  expect(COFFEE_URL).toBe("https://buymeacoffee.com/salir");
  expect(COFFEE_LABEL).toBe("Buy me a fika");
  expect(html).toContain(`href="${COFFEE_URL}"`);
  expect(html).toContain(COFFEE_LABEL);
  expect(html).toContain('class="coffee-button"');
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
  await expect(buildSite("not-a-source-revision")).rejects.toThrow("INVALID_BUILD_REVISION");
});

test("install page describes pairing, unlock and approval with the honest limits", async () => {
  // Given: the public install site is built with Bun's React renderer
  const site = await buildSite();

  // When: a browser or crawler reads the shipped HTML and answer-engine notes
  const html = site.html;
  const llms = site.llms;

  // Then: a pasteable prompt asks the agent to install the connector and keeps unlock with its owner
  expect(html).toContain(GROK_CONNECTOR);
  expect(GROK_CONNECTOR).toContain("Set up Grok Bot Bitwarden for me.");
  expect(GROK_CONNECTOR).toContain("Configure the connector yourself");
  expect(GROK_CONNECTOR).toContain(
    "Never ask me to paste a master password, API key or session key into chat",
  );
  for (const step of [
    "perform a Bitwarden check-in",
    "outside your browser",
    "The link expires in three minutes",
    "unlock Bitwarden: choose the region",
    "The keys stay in that browser",
    "six-digit code",
    "Access active while this page is connected",
    "Choose Disconnect on the page to withdraw access",
  ]) {
    expect(html).toContain(step);
  }

  // And: the closing statement states what the connector never receives and never does
  expect(html).toContain("never receives your master password, a vault key, or a vault item");
  expect(html).toContain("does not fill a login into a website");

  // And: the two new FAQ answers carry the login decision and the supported accounts
  expect(html).toContain("Can Grok Bot sign me in to a website?");
  expect(html).toContain("The request appears there for you to Approve or Deny");
  expect(html).toContain("cannot put the login into a page");
  expect(html).toContain("Which Bitwarden accounts work on the access page?");
  expect(html).toContain("self-hosted servers are not supported in this build");

  // And: the safety explanations state both protection and remaining trust
  expect(html).toContain("Why should I trust this page?");
  expect(html).toContain("trust the JavaScript we serve");
  expect(html).toContain("Can an API key replace my master password?");
  expect(html).toContain("Why are self-hosted servers unavailable?");

  // And: capability limits stay visible beside the setup and local-mode benefits
  expect(html).toContain("secretHandling");
  expect(html).toContain("does not read a Bitwarden vault");
  expect(html).toContain(CLI_COMMANDS);
  expect(html).toContain(CLI_STDOUT);
  expect(html).toContain("does not unlock Bitwarden");
  expect(html).toContain("Copy version-check command");

  // And: the HowTo keeps its two steps and the FAQPage lists every question with the new counts
  const graph = ldGraph(html);
  const howTo = graph.find((node) => node["@type"] === "HowTo") as {
    step: Array<{ name: string; text: string }>;
  };
  expect(howTo.step.length).toBe(2);
  expect(howTo.step[0]!.text).toBe(GROK_CONNECTOR);
  const faqPage = graph.find((node) => node["@type"] === "FAQPage") as {
    mainEntity: Array<{ name: string }>;
  };
  expect(faqPage.mainEntity.length).toBe(FAQ.length);
  expect(faqPage.mainEntity.map((entity) => entity.name)).toEqual(FAQ.map((item) => item.question));

  // And: answer engines get the journey steps and the honest limits in plain text too
  expect(llms).toContain("perform a Bitwarden check-in");
  expect(llms).toContain("Access active while this page is connected");
  expect(llms).toContain("Choose Disconnect on the page to withdraw access");
  expect(llms).toContain("Can Grok Bot sign me in to a website?");
  expect(llms).toContain("Which Bitwarden accounts work on the access page?");
  expect(llms).toContain("cannot put the login into a page");
  expect(llms).toContain("self-hosted servers are not supported in this build");
});

test("approved connection branding identifies both sides without overstating the default build", async () => {
  // Given: default and staging visitors use the same approved Grok Bot and Bitwarden identity.
  const production = await buildSite("d".repeat(40));
  const staging = await buildSite("d".repeat(40), { staging: true });

  // When: they read the landing introduction and connection diagram.
  for (const site of [production, staging]) {
    // Then: the supplied mark replaces the placeholder and both devices have readable labels.
    expect(site.html).toContain('aria-label="Grok Bot / Bitwarden"');
    expect(site.html).toContain('src="/gbb-icon.svg"');
    expect(site.html).toContain('href="/brand-256.webp"');
    expect(site.html).not.toContain("data:image/png;base64,");
    expect(site.html).toContain('class="connection-route"');
    expect(site.html).toContain("Your access page");
    expect(site.html).toContain("Keep the decisions.");
    expect(site.html).not.toContain('class="brand-mark" aria-hidden="true">gb.</span>');

    // And: the full setup and keyboard-focusable copy preview remain available.
    expect(site.html).toContain('id="grok-bot"');
    expect(site.html).toContain(
      'tabindex="0" role="region" aria-label="Copy setup prompt preview"',
    );
    expect(site.html).toContain("Copy version-check command");
    expect(site.html).toContain("A few things to know");
  }

  // And: only staging describes the implemented extension fill journey.
  expect(staging.html).toContain("Encrypted, approved fields");
  expect(staging.html).toContain("Extension + filling");
  expect(production.html).toContain("Connection + decisions");
  expect(production.html).toContain("Requests + decisions");
  expect(production.html).not.toContain("Encrypted, approved fields");
});

test("staging publishes versioned receiver files and copies their exact build URLs with update guidance", async () => {
  // Given: a staging source revision that differs from the module's development defaults.
  const site = await buildSite("b".repeat(40), { staging: true });
  const archive = `gbb-trusted-receiver-v${receiverManifest.version}-bbbbbbbb`;
  const directory = await mkdtemp(join(tmpdir(), "gbb-versioned-receiver-"));
  try {
    // When: the built setup prompt and the shipped download files are read.
    await writeSite(site, directory);
    const receipt = JSON.parse(site.receiver!.receipt);

    // Then: all public representations point at the same exact version and source.
    for (const text of [site.html, site.llms]) {
      expect(text).toContain(`${archive}.zip`);
      expect(text).toContain(`${archive}.receipt.json`);
      expect(text).toContain("installed build");
      expect(text).toContain("Reload");
      expect(text).toContain("Unpacked extensions do not update automatically");
      expect(text).toContain("Chrome Web Store");
      expect(text).toContain("bitwarden_browser_accounts");
      expect(text).toContain("account_handle");
      expect(text).toContain("active owner-granted allowance");
    }
    expect(site.html).toContain("b".repeat(8));
    expect(site.html).toContain("bitwarden_browser_accounts");
    expect(site.html).toContain(`href="/downloads/${archive}.zip"`);
    expect(site.html).toContain(`href="/downloads/${archive}.receipt.json"`);
    expect(site.html).not.toContain("v0.1.0-development.zip");
    expect(receipt.zip_filename).toBe(`${archive}.zip`);
    expect(receipt.source_sha).toBe("b".repeat(40));
    // And: stable URLs remain exact-byte aliases for older setup links.
    expect(
      new Uint8Array(await Bun.file(join(directory, "downloads", `${archive}.zip`)).arrayBuffer()),
    ).toEqual(new Uint8Array(site.receiver!.zip));
    expect(await Bun.file(join(directory, "downloads", `${archive}.receipt.json`)).text()).toBe(
      site.receiver!.receipt,
    );
    expect(
      new Uint8Array(
        await Bun.file(join(directory, "downloads/gbb-trusted-receiver.zip")).arrayBuffer(),
      ),
    ).toEqual(new Uint8Array(site.receiver!.zip));
    expect(
      await Bun.file(join(directory, "downloads/gbb-trusted-receiver.receipt.json")).text(),
    ).toBe(site.receiver!.receipt);

    // And: a default build removes all previous staging receiver downloads from reused output.
    await writeSite(await buildSite("b".repeat(40)), directory);
    expect(await Bun.file(join(directory, "downloads", `${archive}.zip`)).exists()).toBe(false);
    expect(await Bun.file(join(directory, "downloads", `${archive}.receipt.json`)).exists()).toBe(
      false,
    );
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("landing ships a usable favicon and a small client without development diagnostics", async () => {
  // Given: the default landing build and a fresh static output directory.
  const site = await buildSite("e".repeat(40));
  const directory = await mkdtemp(join(tmpdir(), "gbb-landing-quality-"));
  try {
    // When: a browser receives the page and follows its favicon link.
    await writeSite(site, directory);
    expect(site.script.includes("Download the React DevTools")).toBe(false);
    expect(site.html.includes('<link rel="icon" href="/favicon.ico"')).toBe(true);
    const icon = Buffer.from(await Bun.file(join(directory, "favicon.ico")).arrayBuffer());
    expect(await Bun.file(join(directory, "gbb-icon.svg")).text()).toContain('data-brand="gbb"');
    expect(await Bun.file(join(directory, "gbb-mark.svg")).text()).toContain('data-brand="gbb"');

    // Then: the icon is a complete ICO containing a PNG, not a missing-page HTML response.
    expect(icon.readUInt16LE(0)).toBe(0);
    expect(icon.readUInt16LE(2)).toBe(1);
    expect(icon.readUInt16LE(4)).toBe(1);
    expect(icon.readUInt32LE(18)).toBe(22);
    expect(icon.readUInt32LE(14)).toBe(icon.length - 22);
    expect(icon.subarray(22, 30).toString("hex")).toBe("89504e470d0a1a0a");
    expect(icon[6]).toBe(icon.readUInt32BE(38));
    expect(icon[7]).toBe(icon.readUInt32BE(42));

    // And: minification also selects no UI framework and keeps its byte budget.
    expect(site.script).not.toContain("Download the React DevTools");
    expect(site.script).not.toContain("react_stack_bottom_frame");
    expect(Buffer.byteLength(site.script)).toBeLessThan(5000);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("critical fonts are discovered before styles and the displayed logo stays small", async () => {
  // Given: the approved font families and original artwork remain part of the build.
  const site = await buildSite("f".repeat(40));
  const directory = await mkdtemp(join(tmpdir(), "gbb-landing-critical-"));
  try {
    // When: a fresh browser reads the head and the generated asset directory.
    await writeSite(site, directory);
    // Then: each critical font is preloaded with the same cross-origin mode as CSS font requests.
    let criticalFontBytes = 0;
    for (const font of LANDING_FONTS) {
      const preload = `<link rel="preload" href="/fonts/${font.file}" as="font" type="font/woff2" crossorigin>`;
      expect(site.html.includes(preload)).toBe(true);
      expect(site.html.indexOf(preload)).toBeLessThan(site.html.indexOf("<style>"));
      const bytes = await Bun.file(join(directory, "fonts", font.file)).arrayBuffer();
      criticalFontBytes += bytes.byteLength;
      expect(Buffer.from(bytes).subarray(0, 4).toString()).toBe("wOF2");
      expect(new Bun.CryptoHasher("sha256").update(bytes).digest("hex")).toBe(font.sha256);
      const source = PAGE_FONTS.find((source) => source.file === font.source_file)!;
      expect(source.family).toBe(font.family);
      expect(source.sha256).toBe(font.source_sha256);
    }
    expect(criticalFontBytes).toBeLessThan(90000);
    // And: the display variant keeps the full square while the original PNG remains unchanged.
    expect(site.html.includes('href="/brand-256.webp"')).toBe(true);
    const logo = await Bun.file(join(directory, "brand-256.webp")).arrayBuffer();
    expect(logo.byteLength).toBeLessThan(30000);
    expect(Buffer.from(logo).subarray(8, 12).toString()).toBe("WEBP");
    expect(
      new Bun.CryptoHasher("sha256")
        .update(await Bun.file(join(directory, "brand.png")).arrayBuffer())
        .digest("hex"),
    ).toBe("54439f0ca38e052aab3e8e85280e1bdfe6c820e8a625897400d4d347bf39d017");
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("visitors can see which email sign-in options need another click before expanding a row", async () => {
  // Given: reviewed sign-in choices and a separate first-page result for each site.
  const choices = [
    ["CircleCI", "Log in with email", "selectable"],
    ["Maven Central", "Sign In", "selectable"],
    ["Netlify", "Log in with email", "selectable"],
    ["Railway", "Log in using email", "selectable"],
    ["Snyk", "Log in with your company SSO", "selectable"],
    ["Linear", "Continue with email", "selectable"],
    ["Cursor", "Login with email", "selectable"],
    ["Perplexity", "Sign in", "selectable"],
    ["AWS", "Sign in using root user email", "selectable"],
    ["JetBrains", "Continue with email", "selectable"],
    ["Okta Developer", "Sign In With Email", "account"],
  ] as const;

  // When: a visitor reads either version of the directory without JavaScript.
  for (const staging of [false, true]) {
    const { compatibilityHtml } = await buildSite("e".repeat(40), { staging });

    // Then: each marked row names the next action and preserves its field result.
    expect(compatibilityHtml.match(/>Behind Extra Click</g)).toHaveLength(choices.length + 1);
    for (const [site, action, state] of choices) {
      const row = compatibilityHtml
        .split('<details data-site="' + site + " ")[1]!
        .split("</details>")[0]!;
      const [summary, detail] = row.split("</summary>");
      expect(summary).toContain('data-state="' + state + '"');
      expect(summary).toContain("Behind Extra Click");
      expect(detail).toContain(action);
    }
  }
});

test("an email choice qualifies only the reviewed screen and date", () => {
  // Given: the first screen had no login fields and the email choice revealed two selectable controls.
  const page = {
    site: "Netlify",
    host: "app.netlify.com",
    url: "https://app.netlify.com/login",
    status: "observed",
    hints: [],
  };

  // When: a visitor reads the reviewed result.
  const result = directoryRows([], [page])[0]!;

  // Then: both roles are selectable after the choice without a verified session.
  expect(result.review?.initial).toBe("missing");
  expect(result.unavailable).toEqual([]);
  expect(result.state).toBe("selectable");
  expect(result.selectable).toEqual(["username", "password"]);
  expect(result.verified).toEqual([]);

  // And: an error, a changed URL or a later survey cannot inherit that observation.
  expect(directoryRows([], [{ ...page, status: "http_error" }])[0]!.state).toBe("failed");
  expect(directoryRows([], [{ ...page, url: page.url + "/other" }])[0]!.state).toBe("missing");
  expect(directoryRows([], [page], "2026-12-18")[0]!.state).toBe("missing");
});

test("a reviewed second step can show selectable fields while retaining the first-screen result", async () => {
  // Given: the receiver needs fresh discovery after browser setup or a sign-in choice.
  const { compatibilityHtml } = await buildSite("e".repeat(40));

  // When: the visitor reads the totals, the extra steps are counted separately.
  expect(compatibilityHtml).toContain("92 of 100 sites");
  expect(compatibilityHtml).toContain("1 via an external provider");
  expect(compatibilityHtml).toContain("59 immediately");
  expect(compatibilityHtml).toContain("2 with one-time username approval");
  expect(compatibilityHtml.includes("9 after a sign-in choice")).toBe(true);
  expect(compatibilityHtml.includes("5 after cookie setup")).toBe(true);

  // When: a visitor checks either website before expanding it.
  for (const [site, action, original, badge, label, count] of [
    ["Heroku", "Save Settings", "Fields blocked", "Cookie setup", "After setup", 2],
    ["Aiven", "Allow necessary", "Fields blocked", "Cookie setup", "After setup", 1],
    [
      "Snyk",
      "Log in with your company SSO",
      "No fields found",
      "Behind Extra Click",
      "After click",
      1,
    ],
    ["Travis CI", "github.com", "No fields found", "Provider choice", "Via GitHub", 2],
    ["Netlify", "Log in with email", "No fields found", "Behind Extra Click", "After click", 2],
    ["Railway", "Log in using email", "No fields found", "Behind Extra Click", "After click", 1],
    ["Linear", "Continue with email", "No fields found", "Behind Extra Click", "After click", 1],
    ["CircleCI", "auth.circleci.com", "No fields found", "Behind Extra Click", "After click", 1],
    [
      "Maven Central",
      "identity.sonatype.com",
      "No fields found",
      "Behind Extra Click",
      "After click",
      1,
    ],
    ["Facebook", "Decline optional cookies", "Fields blocked", "Cookie setup", "After setup", 2],
    [
      "Red Hat",
      "Proceed with required cookies only",
      "Fields blocked",
      "Cookie setup",
      "After setup",
      1,
    ],
    ["DigitalOcean", "Decline all", "Fields blocked", "Cookie setup", "After setup", 2],
    ["Cursor", "Login with email", "No fields found", "Behind Extra Click", "After click", 1],
    ["Perplexity", "Sign in", "No fields found", "Behind Extra Click", "After click", 1],
    ["LINE", "Log in", "No fields found", "Behind Extra Click", "After click", 2],
  ] as const) {
    const row = compatibilityHtml
      .split('<details data-site="' + site + " ")[1]!
      .split("</details>")[0]!;
    const [summary, detail] = row.split("</summary>");

    // Then: the evidence applies only to the observed roles and retains the initial result.
    expect(summary).toContain('data-state="selectable"');
    expect(summary).toContain(badge);
    expect(summary!.split(label).length - 1).toBe(count);
    if (site === "DigitalOcean") expect(detail).toContain("Close");
    if (site === "Facebook") expect(summary).not.toContain("Behind Extra Click");
    expect(detail).toContain(original);
    expect(detail).toContain(action);
    expect(row).not.toContain("Verified sign-in");
  }

  // And: stale, failed or mismatched first-screen checks cannot inherit those results.
  const page = {
    site: "LINE",
    host: "store.line.me",
    url: "https://store.line.me/",
    status: "observed",
    hints: [],
  };
  expect(directoryRows([], [page], "2026-12-18")[0]!.state).toBe("missing");
  expect(directoryRows([], [{ ...page, status: "http_error" }])[0]!.state).toBe("failed");
  expect(directoryRows([], [{ ...page, url: page.url + "other" }])[0]!.state).toBe("missing");
  expect(directoryRows([], [{ ...page, unavailable: ["username"] }])[0]!.state).toBe("blocked");
});

test("visitors can find the complete compatibility directory before choosing an MCP client", async () => {
  // Given: both the public and preview install pages.
  const directory = await mkdtemp(join(tmpdir(), "gbb-directory-"));
  try {
    for (const staging of [false, true]) {
      const site = await buildSite("e".repeat(40), { staging });
      // When: a visitor follows the link without running any client-side JavaScript.
      expect(site.html).toContain('href="/compatibility"');
      await writeSite(site, directory);
      const html = await Bun.file(join(directory, "compatibility.html")).text();

      // Then: every checked site has a static row and no anonymous check claims successful login.
      expect(html.match(/<details data-site=/g)?.length).toBe(directoryRows().length);
      expect(html).toContain("GitHub");
      // And: every result, including a failed visit, links to its reviewed entry page.
      for (const { site: name, url } of destinations()) {
        const entry = html.split('<details data-site="' + name + " ")[1]?.split("</details>")[0];
        expect(entry?.includes('href="' + url + '"')).toBe(true);
        expect(entry?.includes('rel="noopener noreferrer"')).toBe(true);
      }
      for (const row of directoryRows()) {
        if (row.code) expect(html).toContain("HTTP " + row.code);
      }

      const confirmed = directoryRows().filter((row) => row.verified.length > 0);
      expect(html.includes("No public sign-in has been verified yet")).toBe(confirmed.length === 0);
      expect(html.match(/data-state="verified"/g)?.length ?? 0).toBe(confirmed.length);
      expect(html).toContain("MCP client");
      expect(html).toContain("DOT");
      expect(html).toContain(
        staging ? "Staging preview" : "Website autofill is unavailable in this build",
      );
      expect(html).toContain('href="https://gbb.salir.one/compatibility"');
      expect(html).toContain("website_compatibility.yml");
      expect(html).toContain('src="/compatibility.js"');
      expect(html).not.toContain("/install.js");
      expect(site.sitemap).toContain(SITE_ORIGIN + "/compatibility");
      expect(site.llms).toContain(SITE_ORIGIN + "/compatibility");
      expect(await Bun.file(join(directory, "compatibility.js")).exists()).toBe(true);
    }
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("only separate, current session evidence can qualify a website for a named client", async () => {
  // Given: Chrome offered both fields, and a reviewer confirmed a session using standard setup.
  const pages = [
    {
      site: "Fixture",
      host: "login.example.test",
      url: "https://login.example.test/",
      status: "observed",
      hints: ["username", "password"],
    },
  ];
  const proof = {
    host: "login.example.test",
    checked,
    client: "Example client",
    sessionConfirmed: true,
    noSiteSetup: true,
    issue: 123,
  };
  // When: the same directory is built with discovery alone and with the reviewed evidence.
  const lookup = (records: (typeof proof)[]) => directoryRows(records, pages)[0]!;
  // Then: only the reviewed combination can say verified.
  expect(lookup([]).state).toBe("selectable");
  expect(lookup([proof]).state).toBe("verified");
  expect(directoryRows([proof], [{ ...pages[0]!, hints: ["webauthn"] }])[0]!.state).toBe("missing");
  expect(directoryRows([proof], [{ ...pages[0]!, status: "http_error" }])[0]!.state).toBe("failed");
  // And: old evidence, reports without a confirmed session and custom setup cannot grant this status.
  for (const change of [
    { checked: "2025-01-01" },
    { sessionConfirmed: false },
    { noSiteSetup: false },
    { issue: 0 },
    { client: "" },
  ])
    expect(lookup([{ ...proof, ...change }]).state).toBe("selectable");
});

test("visitors can choose either sign-in demo without contacting YouTube on entry", async () => {
  // Given: both the public and staging install pages.
  for (const staging of [false, true]) {
    const site = await buildSite("e".repeat(40), { staging });
    const { html } = site;
    const directory = await mkdtemp(join(tmpdir(), "gbb-demos-"));
    try {
      await writeSite(site, directory);

      // When: a visitor follows the hero link to the sign-in stories.
      expect(html).toContain('href="#demo"');
      const demo = html.split('<section id="demo"')[1]?.split("</section>")[0] ?? "";
      expect(demo).toContain("simulated Grok Bot");
      expect(demo).toContain('aria-roledescription="carousel"');
      expect(demo).toContain('aria-label="Pause slideshow"');
      expect(demo).toContain('aria-label="Previous video"');
      expect(demo).toContain('aria-label="Next video"');
      // Then: each control shows a scalable icon even when the page fonts are unavailable.
      for (const slot of ["toggle", "previous", "next"]) {
        const button = demo.split(`data-slot="carousel-${slot}"`)[1]?.split("</button>")[0];
        expect(button).toContain('<svg aria-hidden="true"');
      }
      const stories = demo.split("<article").slice(1);
      expect(stories).toHaveLength(2);

      // Then: each story has its own local poster and direct links even without JavaScript.
      const expected = [
        ["Four Characters", "_19ALsM28sg", "four-characters-preview.webp"],
        ["Did I pay that invoice?", "sGkMVsOgnBw", "invoice-preview.webp"],
      ] as const;
      for (const [index, [title, video, poster]] of expected.entries()) {
        const story = stories[index]!;
        expect(story).toContain(title);
        expect(story).toContain(`data-video="${video}"`);
        expect(story).toContain(`src="/${poster}"`);
        expect(story.split(`href="https://www.youtube.com/watch?v=${video}"`)).toHaveLength(3);
        const bytes = await Bun.file(join(directory, poster)).arrayBuffer();
        expect(Buffer.from(bytes).subarray(8, 12).toString()).toBe("WEBP");
      }

      // And: playback is opt-in and sends only the site origin.
      expect(html).not.toContain("<iframe");
      expect(html).not.toMatch(/src="https:\/\/[^"]*youtube/);
      expect(site.script).toContain("carousel.js");
      const script = await Bun.file(join(directory, "carousel.js")).text();
      expect(script).toContain("www.youtube-nocookie.com/embed/");
      expect(script).toContain("referrerPolicy");
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  }
});

test("the receiver privacy policy is one click away without signing in or running scripts", async () => {
  // Given: someone reviewing the receiver before installation on either site variant.
  const directory = await mkdtemp(join(tmpdir(), "gbb-privacy-"));
  try {
    const policy = await Bun.file(join(import.meta.dir, "../../docs/receiver-privacy.md")).text();
    for (const staging of [false, true]) {
      const site = await buildSite("e".repeat(40), { staging });
      // When: they follow the public footer link to the static page.
      expect(site.html).toContain('href="/privacy"');
      expect(site.sitemap).toContain(SITE_ORIGIN + "/privacy");
      await writeSite(site, directory);
      const html = await Bun.file(join(directory, "privacy.html")).text();

      // Then: the published policy matches the public source and explains sensitive data and cleanup.
      expect(html).toContain(Bun.markdown.html(policy));
      expect(html).toContain('rel="canonical" href="' + SITE_ORIGIN + '/privacy"');
      for (const text of [
        "Grok Bot Bitwarden Receiver",
        "authentication",
        "24 hours",
        "Limited Use",
        "legal@salir.se",
      ])
        expect(html).toContain(text);
      // And: reading the policy never starts pairing, an embedded service or analytics.
      expect(html).not.toMatch(/<(script|iframe|form|object|embed)\b|(?:src|href)="\/pair\//i);
    }
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("the directory distinguishes selectable account steps from blocked forms without claiming sign-in", async () => {
  // Given: the reviewed entry checks include both eligible and blocked forms without a POST method.
  const { compatibilityHtml } = await buildSite("e".repeat(40));

  // When: a visitor opens the detailed result for each kind of account step.
  const entry = (site: string) =>
    compatibilityHtml.split('<details data-site="' + site + " ")[1]!.split("</details>")[0]!;

  // Then: a selectable field explains the limit of discovery and a blocked result explains the risk.
  expect(entry("Hetzner Cloud")).toContain('data-state="human"');
  expect(entry("Hetzner Cloud")).toContain("Security check");
  expect(entry("Hetzner Cloud")).toContain("Username </span>Unknown");
  expect(entry("HCP Terraform")).toContain("Prepared browser");
  expect(entry("HCP Terraform")).toContain("Standard check failed");
  // And: GET forms require fresh owner consent and never count as a verified session.
  for (const name of ["New Relic", "HCP Terraform"]) {
    expect(entry(name)).toContain('data-state="selectable"');
    expect(entry(name)).toContain("Owner approval");
    expect(entry(name)).toContain("Username </span>One-time");
    expect(entry(name)).toContain("browser history");
    expect(entry(name)).not.toContain("Verified sign-in");
  }
  expect(entry("ClickUp")).toContain('data-state="selectable"');
  expect(entry("ClickUp")).toContain("Owner approval");
  expect(entry("ClickUp")).toContain("Username </span>One-time");
  expect(entry("ClickUp")).toContain("Password </span>One-time");
  expect(entry("ClickUp")).toContain("does not submit");
  expect(entry("ClickUp")).not.toContain("Verified sign-in");
  expect(compatibilityHtml).toContain("1 with one-time login approval");
  expect(entry("Buildkite")).toContain("Human check");
  expect(entry("BrowserStack")).toContain("Standard browser");
  expect(entry("Aiven")).toContain("Cookie setup");
  expect(entry("Travis CI")).toContain("Provider choice");
  expect(entry("Travis CI")).toContain("Decline optional cookies");
  expect(entry("Travis CI")).toContain("Sign in with GitHub");
  expect(entry("Travis CI")).toContain("GitHub hosts both fields");
  expect(entry("Travis CI")).toContain("Some visits timed out");
  expect(entry("Travis CI")).not.toContain("Username </span>Selectable");
  expect(entry("Nintendo")).toContain("ordinary browser window");
  expect(entry("HubSpot")).toContain('data-state="selectable"');
  expect(entry("HubSpot")).toContain("did not enter credentials");
  // And: immediate results describe only the roles selectable on the first screen.
  for (const name of [
    "Vercel",
    "Docker Hub",
    "Pulumi",
    "Grafana Cloud",
    "Anthropic",
    "Anaconda",
    "Mistral AI",
    "Render",
    "Sentry",
    "Redis Cloud",
    "Elastic Cloud",
    "Asana",
    "Box",
    "Slack",
    "Discord",
    "Figma",
    "Adobe",
    "Atlassian",
    "Zoom",
    "AWS",
    "Kakao",
    "Stripe",
  ]) {
    expect(entry(name)).toContain('data-state="selectable"');
    expect(entry(name)).toContain("Username </span>Selectable");
    expect(entry(name)).toContain(
      [
        "Render",
        "Sentry",
        "Redis Cloud",
        "Elastic Cloud",
        "Discord",
        "Figma",
        "AWS",
        "Kakao",
        "Stripe",
      ].includes(name)
        ? "Password </span>Selectable"
        : "Password </span>Not detected",
    );
    expect(entry(name)).not.toContain("Verified sign-in");
  }
  // And: the alternate destination affects submission, while both login fields are selectable.
  expect(entry("Ubuntu One")).toContain("Username </span>Selectable");
  expect(entry("Ubuntu One")).toContain("Password </span>Selectable");
  expect(entry("Ubuntu One")).toContain("Log In");
  expect(entry("Ubuntu One")).not.toContain("Verified sign-in");
  expect(entry("AWS")).toContain("IAM username");
  expect(entry("AWS")).toContain("Account ID");
  for (const site of ["Stripe", "Zoom"]) {
    expect(entry(site)).toContain("Cookie setup");
    expect(entry(site)).toContain("First screen · Fields selectable");
    expect(entry(site)).not.toContain("After setup");
  }
  expect(entry("Vimeo")).toContain('data-state="selectable"');
  expect(entry("Vimeo")).toContain("Username </span>Selectable");
  expect(entry("Vimeo")).toContain("Password </span>Not detected");
  expect(entry("Vimeo")).not.toContain("Verified sign-in");
});

test("preparation and human steps explain a failure without counting another selectable site", async () => {
  // Given: the initial screen can hide a form or ask for something other than an account name.
  const { compatibilityHtml } = await buildSite("e".repeat(40));

  // When: a visitor checks a site with extra requirements.
  for (const [site, badge, detail, state] of [
    ["Ubuntu One", "Alternate destination", "password recovery", "selectable"],
    ["Mozilla", "Human check", "verification", "human"],
    ["Apple", "Embedded sign-in", "idmsa.apple.com", "selectable"],
    ["OneLogin", "Company domain", "domain", "account"],
    ["Nintendo", "Standard browser", "ordinary browser window", "selectable"],
  ]) {
    const row = compatibilityHtml
      .split('<details data-site="' + site + " ")[1]!
      .split("</details>")[0]!;
    const [summary, description] = row.split("</summary>");

    // Then: the badge and its explanation leave the original result intact.
    expect(summary).toContain('data-state="' + state + '"');
    expect(summary).toContain(badge!);
    expect(summary).not.toContain("After setup");
    expect(description).toContain(detail!);
  }
  // And: a newer check cannot inherit an old preparation or challenge.
  expect(directoryRows([], undefined, "2026-12-18").some((row) => row.badge)).toBe(false);
});

test("an ordinary browser window can resolve a refusal seen only by the restricted test browser", async () => {
  // Given: the restricted survey was refused, and two fresh ordinary windows showed the fields.
  const { compatibilityHtml } = await buildSite("e".repeat(40));
  const rows = directoryRows();
  const expected = [
    ["Airtable", ["username"], []],
    ["BrowserStack", ["username", "password"], []],
    ["Canva", ["username"], ["Reject all cookies", "Continue with email"]],
    ["Cloudflare", ["username", "password"], []],
    ["Hugging Face", ["username", "password"], []],
    ["Nintendo", ["username", "password"], []],
    ["npm", ["username", "password"], []],
    ["OpenAI", ["username"], []],
    ["Postman", ["username", "password"], []],
    ["Reddit", ["username", "password"], []],
    ["Vultr", ["username", "password"], ["Reject All", "Confirm"]],
    ["WordPress.com", ["username"], []],
    ["X", ["username"], []],
  ] as const;

  // When: a visitor reads each of those entries.
  for (const [site, roles, actions] of expected) {
    const entry = rows.find((row) => row.site === site)!;
    const row = compatibilityHtml
      .split('<details data-site="' + site + " ")[1]!
      .split("</details>")[0]!;
    const [summary, description] = row.split("</summary>");

    // Then: the fields count as selectable, labelled with how they were reached.
    expect(entry.state).toBe("selectable");
    expect(entry.badge).toBe("Standard browser");
    expect([...entry.selectable].sort()).toEqual([...roles].sort());
    expect(summary).toContain("Standard browser");
    expect(summary).toContain("Username </span>Standard browser");
    expect(summary).not.toContain("HTTP 403");
    expect(description).toContain("Standard browser comparison");
    expect(description).toContain("ordinary browser window");
    for (const action of actions) expect(description).toContain("<strong>" + action + "</strong>");
    expect(description).not.toContain("Verified sign-in");
  }
  expect(compatibilityHtml).toContain("92 of 100 sites");
  expect(compatibilityHtml).toContain("13 in a standard browser window");

  // And: the first-screen result stays visible and sites that still refuse stay unassessed.
  expect(
    compatibilityHtml.split('<details data-site="Airtable ')[1]!.split("</details>")[0]!,
  ).toContain("First screen · Check failed");
  for (const site of ["GitLab", "Etsy", "PayPal", "eBay", "Hetzner Cloud"])
    expect(rows.find((row) => row.site === site)!.selectable).toEqual([]);

  // And: another response code, entry or survey day cannot inherit the comparison.
  const page = survey.pages.find((entry) => entry.site === "Airtable")!;
  expect(directoryRows([], [page])[0]!.state).toBe("selectable");
  expect(directoryRows([], [{ ...page, code: 429 }])[0]!.state).toBe("failed");
  expect(directoryRows([], [{ ...page, url: page.url + "/other" }])[0]!.state).toBe("failed");
  expect(directoryRows([], [page], "2026-12-18")[0]!.state).toBe("failed");
});

test("a sign-in that needs the owner's organization is set aside as account required", async () => {
  // Given: two public entries only ask for an organization before any credential field exists.
  const { compatibilityHtml } = await buildSite("e".repeat(40));
  const rows = directoryRows();

  // When: a visitor reads those entries and the totals.
  for (const site of ["Okta Developer", "OneLogin"]) {
    const row = compatibilityHtml
      .split('<details data-site="' + site + " ")[1]!
      .split("</details>")[0]!;
    const [summary, description] = row.split("</summary>");

    // Then: the entry is skipped with its own result and badge, never counted as a miss.
    expect(summary).toContain('data-state="account"');
    expect(summary).toContain("Account required");
    expect(summary).toContain("Company domain");
    expect(description).toContain("needs a real organization account");
    expect(description).toContain("Unknown");
  }
  expect(rows.filter((row) => row.state === "account").map((row) => row.site)).toEqual([
    "Okta Developer",
    "OneLogin",
  ]);
  expect(compatibilityHtml).toContain("2 need a real account and were not tested");
  expect(compatibilityHtml).toContain('data-filter="account">Account required <span>2</span>');

  // And: no credential role is credited and a newer survey must review the entry again.
  expect(rows.filter((row) => row.state === "account").every((row) => !row.selectable.length)).toBe(
    true,
  );
  expect(directoryRows([], undefined, "2026-12-18").some((row) => row.state === "account")).toBe(
    false,
  );
});

test("an isolated browser comparison can distinguish a page loading failure from a field restriction", async () => {
  // Given: the default check found no fields on two pages that use background requests.
  const { compatibilityHtml } = await buildSite("e".repeat(40));
  const row = (site: string) =>
    compatibilityHtml.split('<details data-site="' + site + " ")[1]!.split("</details>")[0]!;

  // When: a visitor compares their reviewed follow-ups with the default survey.
  expect(compatibilityHtml).toContain("1 with background requests");
  for (const site of ["JetBrains", "Fastmail"]) {
    expect(row(site)).toContain("First screen · No fields found");
    expect(row(site)).toContain("Background requests");
    expect(row(site)).not.toContain("Verified sign-in");
  }
  // Then: only JetBrains also requires the email choice. Count the combined case once.
  expect(row("Fastmail")).toContain('data-state="selectable"');
  expect(row("Fastmail")).toContain("After loading");
  expect(row("Fastmail")).toContain("Password </span>Blocked");
  expect(row("Fastmail")).not.toContain("After click");
  expect(compatibilityHtml).toContain("1 with both background requests and a sign-in choice");
  expect(row("JetBrains")).toContain("Username </span>After click");
  expect(row("JetBrains")).toContain("Password </span>Not detected");
  expect(row("JetBrains")).toContain("Continue with email");
  // And: stale observations cannot promote a result or preserve its restrictions.
  const expired = directoryRows([], undefined, "2026-12-18").filter((r) =>
    ["Fastmail", "JetBrains"].includes(r.site),
  );
  expect(expired.map((r) => [r.state, r.unavailable])).toEqual([
    ["missing", []],
    ["missing", []],
  ]);
});

test("the embedded Apple check counts only the username at the first step", () => {
  // Given: the published survey includes an embedded login panel.
  const apple = directoryRows().find((row) => row.site === "Apple")!;

  // When: a reader filters on available roles.
  expect(apple.selectable).toEqual(["username"]);
  expect(apple.step).toBeUndefined();

  // Then: no password step or confirmed session is implied.
  expect(apple.verified).toHaveLength(0);
  expect(apple.review?.note).toContain("password");
});

test("organization instructions never promote a portal to a tested company login", () => {
  // Given: both providers need the owner's organization.
  for (const site of ["Okta Developer", "OneLogin"]) {
    // When: a visitor reads the public results.
    const entry = directoryRows().find((row) => row.site === site)!;
    // Then: they learn how to continue without being promised field or session coverage.
    expect(entry.review?.note).toContain("Open sign-in in a new tab");
    expect(entry.review?.note).toContain("exact host and port");
    expect(entry.selectable).toEqual([]);
    // Set aside as needing a real account: skipped, never credited as tested.
    expect(entry.state).toBe("account");
  }
});

test("a prepared check cannot mask an HTTP denial or carry over to another survey", () => {
  // Given: the entry survey could not reach the detector before the session check.
  const page = {
    site: "HCP Terraform",
    host: "app.terraform.io",
    url: "https://app.terraform.io/login",
    status: "no_listener",
  };
  // When: the dated prepared run adds a recognized username.
  const row = directoryRows([], [page])[0]!;
  // Then: the raw failure is preserved and the owner-only result verifies no session.
  expect(row.status).toBe("no_listener");
  expect(row.state).toBe("selectable");
  expect(row.unavailable).toEqual([]);
  expect(row.selectable).toEqual(["username"]);
  expect(row.verified).toEqual([]);
  // And: an error response, changed entry, or new date invalidates the follow-up.
  for (const changed of [
    { ...page, status: "http_error", code: 403 },
    { ...page, url: page.url + "/other" },
    { ...page, host: "other.example.test" },
  ]) {
    expect(directoryRows([], [changed])[0]?.state).toBe("failed");
    expect(directoryRows([], [changed])[0]?.review).toBeUndefined();
  }
  expect(directoryRows([], [page], "2026-12-18")[0]?.state).toBe("failed");
});

test("failed entry screens explain the stop without implying the extension rejected a login", async () => {
  // Given: different public entry screens all returned the same denial status.
  const { compatibilityHtml } = await buildSite("e".repeat(40));
  const groups = [
    ["Verification", "human", "Human check required", ["GitLab", "PayPal"]],
    ["Access restricted", "refused", "Refused test browser", ["Etsy"]],
  ] as const;

  // When: a visitor looks at each unexpanded row, or filters by its HTTP code.
  for (const [reason, state, result, sites] of groups)
    for (const site of sites) {
      const row = compatibilityHtml
        .split('<details data-site="' + site + " ")[1]!
        .split("</details>")[0]!;
      const summary = row.split("</summary>")[0]!;
      // Then: the observed reason is searchable and the site remains unassessed.
      expect(summary).toContain('data-state="' + state + '"');
      expect(summary).toContain(">" + result + "<");
      expect(summary).not.toContain("Check failed");
      expect(summary).toContain('data-badge="HTTP 403 ' + reason + '"');
      expect(summary).toContain(">HTTP 403<");
      expect(summary).toContain(">" + reason + "<");
      expect(summary).toContain("Username </span>Unknown");
      expect(summary).toContain("Password </span>Unknown");
      expect(row).toContain("We could not check its fields.");
      expect(row).not.toContain("Fields selectable");
    }

  // And: both organization prompts remain outside account discovery.
  for (const site of ["Okta Developer", "OneLogin"]) {
    const row = compatibilityHtml
      .split('<details data-site="' + site + " ")[1]!
      .split("</details>")[0]!;
    expect(row).toContain("Company domain");
    expect(row).toContain('data-state="account"');
    expect(row).toContain("Username </span>Unknown");
    expect(row).toContain("Passkey hint: Unknown");
  }
});

test("visitors can tell a check they can complete from a site that refused us", async () => {
  // Given: no current entry failed for an unexplained reason.
  const { compatibilityHtml } = await buildSite("e".repeat(40));
  const rows = directoryRows();
  const sites = (state: string) =>
    rows
      .filter((row) => row.state === state)
      .map((row) => row.site)
      .sort();

  // When: a visitor uses the result filters.
  // Then: each group holds the sites reviewed for that reason and nothing is counted twice.
  expect(sites("human")).toEqual(["GitLab", "Hetzner Cloud", "Mozilla", "PayPal"]);
  expect(sites("refused")).toEqual(["Etsy"]);
  expect(sites("failed")).toEqual([]);
  expect(sites("missing")).toEqual([]);
  expect(compatibilityHtml).toContain('data-filter="human">Human check required <span>4</span>');
  expect(compatibilityHtml).toContain('data-filter="refused">Refused test browser <span>1</span>');
  expect(compatibilityHtml).toContain("4 need a person to pass a check");

  // And: a widget beside a working form does not hide its fields.
  expect(rows.find((row) => row.site === "Buildkite")!.state).toBe("selectable");
});

test("a website that forbids automated visits is listed as checked by hand", async () => {
  // Given: eBay prohibits automated access, so our tools no longer open it.
  const { compatibilityHtml } = await buildSite("e".repeat(40));
  const row = compatibilityHtml.split('<details data-site="eBay ')[1]!.split("</details>")[0]!;

  // Then: visitors see why its fields are unknown, without an old error presented as current.
  expect(row).toContain('data-state="by_hand"');
  expect(row).toContain(">Checked by hand only<");
  expect(row).toContain("Username </span>Unknown");
  expect(row).toContain("asks automated tools to stay away");
  expect(row).not.toContain("HTTP 403");
  expect(compatibilityHtml).toContain('data-filter="by_hand">Checked by hand only <span>1</span>');
  expect(compatibilityHtml).toContain("1 is checked only by hand");

  // And: after the next survey both closed sites start without a result.
  const next = ["eBay", "Reddit"].map((site) => ({
    site,
    host: "example.test",
    url: "https://example.test/",
    status: "by_hand",
  }));
  expect(directoryRows([], next, "2026-12-30").map(({ state }) => state)).toEqual([
    "by_hand",
    "by_hand",
  ]);
});

test("a survey that sees a bot check itself says so without a manual review", () => {
  // Given: a page outside the reviewed list where discovery found a human check.
  const page = {
    site: "New site",
    host: "new.example",
    url: "https://new.example/login",
    status: "observed",
    hints: [],
    unavailable: [],
    conditions: ["human_check"],
  };

  // Then: it is a human check on any date, and never one that offers fields.
  expect(directoryRows([], [page], "2026-12-30")[0]!.state).toBe("human");
  expect(directoryRows([], [{ ...page, conditions: [] }], "2026-12-30")[0]!.state).toBe("missing");
  expect(directoryRows([], [{ ...page, hints: ["username"] }], "2026-12-30")[0]!.state).toBe(
    "selectable",
  );
});

test("an owner-assisted result counts only for the entry, response and day it was reviewed", () => {
  // Given: an owner passed PayPal's check and the same field was selectable on two visits.
  const page = {
    site: "PayPal",
    host: "www.paypal.com",
    url: "https://www.paypal.com/signin",
    status: "http_error",
    code: 403,
  };
  const assisted = {
    site: page.site,
    url: page.url,
    initial: "failed" as const,
    badge: "Owner-assisted" as const,
    code: 403,
    roles: ["username" as const],
    note: "Synthetic review.",
  };
  const row = (change = {}, date = "2026-12-17") =>
    directoryRows([], [{ ...page, ...change }], date, [assisted])[0]!;

  // Then: the field counts, labelled with how it was reached, and sign-in stays unverified.
  expect(row().state).toBe("selectable");
  expect(row().step?.badge).toBe("Owner-assisted");
  expect(row().verified).toEqual([]);

  // And: any other response, entry or survey day needs a fresh visit.
  expect(row({ code: 429 }).selectable).toEqual([]);
  expect(row({ url: page.url + "/other" }).selectable).toEqual([]);
  expect(row({}, "2026-12-18").selectable).toEqual([]);
});

test("a denial explanation is only valid for the reviewed failed entry and day", () => {
  // Given: the GitLab screen was a browser verification step during this survey.
  const entry = {
    site: "GitLab",
    host: "gitlab.com",
    url: "https://gitlab.com/users/sign_in",
    status: "http_error",
    code: 403,
  };
  // When: any part of that observation changes.
  // Then: no stale explanation, field or verified session carries over.
  expect(directoryRows([], [entry])[0]?.denial?.badge).toBe("Verification");
  for (const change of [
    { code: 429 },
    { site: "Other" },
    { host: "example.org" },
    { url: entry.url + "/other" },
    { status: "observed" },
  ]) {
    const row = directoryRows([], [{ ...entry, ...change }])[0]!;
    expect(row.denial).toBeUndefined();
    expect(row.selectable).toEqual([]);
    expect(row.verified).toEqual([]);
  }
  expect(directoryRows([], [entry], "2026-12-18")[0]?.denial).toBeUndefined();
});

test("setup continues active fills automatically and leaves webhook setup optional", () => {
  // Given: the hosted setup prompt and the decision-only connector
  // When: Grok Bot reads its setup instructions
  const registration = STAGING_GROK_CONNECTOR.indexOf("bitwarden_register_webhook");
  // Then: an active turn continues without asking the owner to provision a webhook
  expect(registration).toBeGreaterThan(STAGING_GROK_CONNECTOR.indexOf("bitwarden_browser_pair"));
  expect(STAGING_GROK_CONNECTOR).toContain("without waiting for a chat reply");
  expect(STAGING_GROK_CONNECTOR).toContain("bitwarden_pending_events");
  expect(STAGING_GROK_CONNECTOR).toContain("at most 60 seconds");
  expect(STAGING_GROK_CONNECTOR).toContain("bitwarden_wait_for_event");
  expect(STAGING_GROK_CONNECTOR).toContain("only notify the parent");
  expect(STAGING_GROK_CONNECTOR).not.toContain("create or reuse one Grok Bot webhook");
  expect(STAGING_GROK_CONNECTOR).toContain("Only if the owner explicitly requests a webhook");
  expect(STAGING_GROK_CONNECTOR).toContain("fill_ready");
  expect(STAGING_GROK_CONNECTOR).toContain("fill_completed");
  expect(STAGING_GROK_CONNECTOR).toContain("keep polling");
  expect(GROK_CONNECTOR).not.toContain("bitwarden_register_webhook");
});

test("search engines can discover the staging guides and reviewed login flows without opening invitations", async () => {
  // Given: a published receiver and a generated staging site
  const directory = await mkdtemp(join(tmpdir(), "gbb-discovery-"));
  try {
    const site = await buildSite("e".repeat(40), { staging: true });
    await writeSite(site, directory);

    // When: a crawler follows the advertised sitemap
    expect(site.robots).toContain("Sitemap: " + SITE_ORIGIN + "/sitemap.xml");
    const paths = [...site.sitemap.matchAll(/<loc>(.*?)<\/loc>/g)].map(
      (entry) => new URL(entry[1]!).pathname,
    );
    const expected = [
      "/",
      "/privacy",
      "/compatibility",
      "/llms.txt",
      "/grok-bot-bitwarden",
      "/bitwarden-mcp",
      "/chrome-extension",
      "/how-it-works",
      "/security",
      "/setup",
      "/troubleshooting",
      "/faq",
      "/changelog",
      "/methodology",
      ...["docker", "github", "aws", "google", "okta", "travis-ci"].map(
        (x) => "/compatibility/" + x,
      ),
    ];

    // Then: every entry is a unique public document with a meaningful revision date
    expect(paths.sort()).toEqual(expected.sort());
    expect(site.sitemap.match(/<lastmod>\d{4}-\d{2}-\d{2}<\/lastmod>/g)).toHaveLength(paths.length);
    const titles = new Set<string>();
    for (const path of paths) {
      if (path === "/llms.txt") continue;
      const html = await Bun.file(
        join(directory, path === "/" ? "index.html" : path.slice(1) + ".html"),
      ).text();
      expect(html).toContain('rel="canonical" href="' + SITE_ORIGIN + path + '"');
      expect(html).toContain('name="description"');
      expect(html.match(/<h1(?: |>|\n)/g)).toHaveLength(1);
      expect(html).not.toContain("noindex");
      titles.add(html.match(/<title>(.+?)<\/title>/)![1]!);
      if (!["/", "/privacy", "/compatibility"].includes(path)) {
        expect(site.llms).toContain(SITE_ORIGIN + path);
        expect(site.html + site.compatibilityHtml).toContain('href="' + path + '"');
        const graph = JSON.parse(html.match(/application\/ld\+json">([^<]+)<\/script>/)![1]!);
        expect(
          graph["@graph"].some((x: Record<string, string>) => x["@type"] === "BreadcrumbList"),
        ).toBe(true);
        if (path.startsWith("/compatibility/")) {
          expect(html).toContain(checked);
          expect(html).toContain('href="/methodology"');
          expect(html).not.toContain("Signed in successfully");
        }
      }
    }
    expect(titles.size).toBe(paths.length - 1);
    expect(site.html).toContain('"@type":"SoftwareApplication"');
    expect(site.html).toContain('"@type":"Organization"');
    expect(await Bun.file(join(directory, "compatibility/aws.html")).text()).toContain(
      "Account ID",
    );
    expect(await Bun.file(join(directory, "compatibility/travis-ci.html")).text()).toContain(
      "GitHub",
    );

    // And: deployment checks catch private URLs, blocked pages and crawler challenges
    const read = async (path: string) =>
      new Response(
        Bun.file(
          join(
            directory,
            path === "/" ? "index.html" : path.slice(1) + (path.includes(".") ? "" : ".html"),
          ),
        ),
      );
    await checkSearch(read);
    for (const [target, replacement] of [
      ["/robots.txt", new Response(site.robots.replace("Allow: /", "Disallow: /"))],
      [
        "/sitemap.xml",
        new Response(site.sitemap.replace("/setup<", "/pair/private<"), {
          headers: { "Content-Type": "application/xml" },
        }),
      ],
      [
        "/",
        new Response(site.html, {
          headers: { "X-Robots-Tag": "noindex", "content-type": "text/html" },
        }),
      ],
      [
        "/",
        new Response(site.html.replace("index,follow", "noindex,follow"), {
          headers: { "Content-Type": "text/html" },
        }),
      ],
      [
        "/",
        new Response(site.html, {
          headers: { "cf-mitigated": "challenge", "content-type": "text/html" },
        }),
      ],
    ] as const) {
      await expect(
        checkSearch(async (path) => (path === target ? replacement : read(path))),
      ).rejects.toThrow(target);
    }

    // And: replacing the staging build cannot leak its guides into a decision-only deployment
    await writeSite(await buildSite("a".repeat(40)), directory);
    expect(await Bun.file(join(directory, "setup.html")).exists()).toBe(false);
  } finally {
    await rm(directory, { force: true, recursive: true });
  }
});
