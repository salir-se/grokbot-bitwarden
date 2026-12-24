import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

import {
  type ChromiumTransport,
  launchChromium,
} from "../packages/fill-executor/src/chromium-pipe.ts";
import { closedToAutomation } from "../sites/gbb/src/closed-sites.ts";
import { createDockerChromiumRunner } from "./docker-chromium.ts";
import { type Recipe, recipeFor, type RecipeResult, runRecipe } from "./website-smoke/recipes.ts";

export function destinations(args: string[] = []) {
  const baseline = [
    { site: "Google", url: "https://accounts.google.com/" },
    { site: "Microsoft Entra", url: "https://login.microsoftonline.com/" },
    { site: "Okta Developer", url: "https://developer.okta.com/login/" },
    { site: "Auth0", url: "https://manage.auth0.com/" },
    { site: "Salesforce", url: "https://login.salesforce.com/" },
    { site: "OneLogin", url: "https://app.onelogin.com/login" },
    { site: "Apple", url: "https://account.apple.com/sign-in" },
    { site: "GitHub", url: "https://github.com/login" },
    { site: "GitLab", url: "https://gitlab.com/users/sign_in" },
    { site: "Atlassian", url: "https://id.atlassian.com/login" },
    { site: "LinkedIn", url: "https://www.linkedin.com/login" },
    { site: "Facebook", url: "https://www.facebook.com/login/" },
    { site: "Amazon", url: "https://www.amazon.com/gp/sign-in.html" },
    { site: "Yahoo", url: "https://login.yahoo.com/" },
    { site: "Discord", url: "https://discord.com/login" },
    { site: "Dropbox", url: "https://www.dropbox.com/login" },
    { site: "Slack", url: "https://slack.com/signin" },
    { site: "WordPress.com", url: "https://wordpress.com/log-in" },
    { site: "Adobe", url: "https://auth.services.adobe.com/en_US/index.html" },
    { site: "AWS", url: "https://console.aws.amazon.com/" },
    { site: "Box", url: "https://account.box.com/login" },
    { site: "Zoho", url: "https://accounts.zoho.com/signin" },
    { site: "Cloudflare", url: "https://dash.cloudflare.com/login" },
    { site: "Proton", url: "https://account.proton.me/login" },
    { site: "Notion", url: "https://www.notion.so/login" },
    { site: "Spotify", url: "https://accounts.spotify.com/en/login" },
    { site: "Twitch", url: "https://www.twitch.tv/login" },
    { site: "Reddit", url: "https://www.reddit.com/login/" },
    { site: "Pinterest", url: "https://www.pinterest.com/login/" },
    { site: "PayPal", url: "https://www.paypal.com/signin" },
    { site: "X", url: "https://x.com/i/flow/login" },
    { site: "LINE", url: "https://store.line.me/" },
  ];
  const additional = [
    { site: "Mozilla", url: "https://accounts.firefox.com/" },
    { site: "Ubuntu One", url: "https://login.ubuntu.com/" },
    { site: "Red Hat", url: "https://sso.redhat.com/" },
    { site: "JetBrains", url: "https://account.jetbrains.com/login" },
    { site: "Kakao", url: "https://accounts.kakao.com/" },
    { site: "Nintendo", url: "https://accounts.nintendo.com/login" },
    { site: "DigitalOcean", url: "https://cloud.digitalocean.com/login" },
    { site: "PyPI", url: "https://pypi.org/account/login/" },
    { site: "npm", url: "https://www.npmjs.com/login" },
    { site: "Stack Overflow", url: "https://stackoverflow.com/users/login" },
    { site: "Fastmail", url: "https://app.fastmail.com/login/" },
    { site: "Zoom", url: "https://zoom.us/signin" },
    { site: "Figma", url: "https://www.figma.com/login" },
    { site: "Asana", url: "https://app.asana.com/-/login" },
    { site: "HubSpot", url: "https://app.hubspot.com/login" },
    { site: "Stripe", url: "https://dashboard.stripe.com/login" },
    { site: "Steam", url: "https://store.steampowered.com/login/" },
    { site: "eBay", url: "https://signin.ebay.com/" },
    { site: "Etsy", url: "https://www.etsy.com/signin" },
    { site: "Vimeo", url: "https://vimeo.com/log_in" },
    { site: "Vercel", url: "https://vercel.com/login" },
    { site: "Netlify", url: "https://app.netlify.com/login" },
    { site: "Render", url: "https://dashboard.render.com/login" },
    { site: "Railway", url: "https://railway.com/login" },
    { site: "Fly.io", url: "https://fly.io/app/sign-in" },
    { site: "Heroku", url: "https://id.heroku.com/login" },
    { site: "Docker Hub", url: "https://hub.docker.com/login" },
    { site: "Hetzner Cloud", url: "https://console.hetzner.com/" },
    { site: "OVHcloud", url: "https://www.ovh.com/auth/" },
    { site: "Vultr", url: "https://my.vultr.com/" },
    { site: "Pulumi", url: "https://app.pulumi.com/signin" },
    { site: "HCP Terraform", url: "https://app.terraform.io/login" },
    { site: "Supabase", url: "https://supabase.com/dashboard/sign-in" },
    { site: "MongoDB Atlas", url: "https://account.mongodb.com/account/login" },
    { site: "Neon", url: "https://console.neon.tech/app/login" },
    { site: "PlanetScale", url: "https://app.planetscale.com/sign-in" },
    { site: "Redis Cloud", url: "https://cloud.redis.io/" },
    { site: "Aiven", url: "https://console.aiven.io/login" },
    { site: "CircleCI", url: "https://app.circleci.com/login" },
    { site: "Buildkite", url: "https://buildkite.com/login" },
    { site: "Travis CI", url: "https://app.travis-ci.com/signin" },
    { site: "BrowserStack", url: "https://www.browserstack.com/users/sign_in" },
    { site: "Postman", url: "https://identity.getpostman.com/login" },
    { site: "Snyk", url: "https://app.snyk.io/login" },
    { site: "RubyGems", url: "https://rubygems.org/sign_in" },
    { site: "Packagist", url: "https://packagist.org/login/" },
    { site: "Maven Central", url: "https://central.sonatype.com/" },
    { site: "Gradle Plugin Portal", url: "https://plugins.gradle.org/user/login" },
    { site: "Anaconda", url: "https://anaconda.org/account/login" },
    { site: "Chocolatey", url: "https://community.chocolatey.org/Users/Account/LogOn" },
    { site: "Sentry", url: "https://sentry.io/auth/login/" },
    { site: "Datadog", url: "https://app.datadoghq.com/account/login" },
    { site: "Grafana Cloud", url: "https://grafana.com/auth/sign-in" },
    { site: "New Relic", url: "https://login.newrelic.com/login" },
    { site: "PagerDuty", url: "https://identity.pagerduty.com/" },
    { site: "Elastic Cloud", url: "https://cloud.elastic.co/login" },
    { site: "OpenAI", url: "https://platform.openai.com/login" },
    { site: "Anthropic", url: "https://platform.claude.com/login" },
    { site: "Hugging Face", url: "https://huggingface.co/login" },
    { site: "Cursor", url: "https://cursor.com/login" },
    { site: "Perplexity", url: "https://www.perplexity.ai/" },
    { site: "Mistral AI", url: "https://console.mistral.ai/" },
    { site: "Linear", url: "https://linear.app/login" },
    { site: "Miro", url: "https://miro.com/login/" },
    { site: "ClickUp", url: "https://app.clickup.com/login" },
    { site: "Airtable", url: "https://airtable.com/login" },
    { site: "monday.com", url: "https://auth.monday.com/login" },
    { site: "Canva", url: "https://www.canva.com/login/" },
  ];

  if (!args.length) return [...baseline, ...additional];
  if (args.length === 1 && args[0] === "--baseline") return baseline;
  if (args.length === 1 && args[0] === "--additional") return additional;
  throw new Error("DISCOVERY_SAMPLE_INVALID");
}

/** The reviewed entries that automated tools may open. The directory lists the others as well. */
export function automatedSites(sites = destinations()) {
  return sites.filter(({ site }) => !closedToAutomation(site));
}

/**
 * Survey options. Headed mode is opt-in, may select reviewed sites by exact name and is never
 * imported. --prepare (reviewed click recipes) is valid only together with --headed.
 */
export function parseSurvey(args: string[]) {
  const invalid = () => new Error("DISCOVERY_SAMPLE_INVALID");
  const headed = args.includes("--headed");
  const prepare = args.includes("--prepare");
  const rest = args.filter((arg) => arg !== "--headed" && arg !== "--prepare");
  if (
    args.filter((arg) => arg === "--headed").length > 1 ||
    args.filter((arg) => arg === "--prepare").length > 1 ||
    (prepare && !headed)
  )
    throw invalid();
  const selected = rest.filter((arg) => arg.startsWith("--sites="));
  if (!selected.length) return { headed, prepare, sites: automatedSites(destinations(rest)) };
  if (!headed || rest.length !== 1) throw invalid();
  const names = selected[0]!.slice("--sites=".length).split(",");
  const all = destinations();
  if (
    names.length !== new Set(names).size ||
    names.some((name) => !all.some(({ site }) => site === name))
  )
    throw invalid();
  if (names.some(closedToAutomation)) throw new Error("SITE_CHECKED_BY_HAND");
  return { headed, prepare, sites: names.map((name) => all.find(({ site }) => site === name)!) };
}

const roles = ["username", "password", "totp", "webauthn"] as const;
type Signal = (typeof roles)[number];
const categories = [
  "text_control",
  "embedded_panel",
  "non_post",
  "different_origin",
  "encoding",
  "disabled",
  "offscreen",
  "not_hit",
  "transformed",
  "other_type",
  "other_webauthn",
  "inactive",
  "aria_hidden",
  "empty_content",
  "other_target",
  "override",
  "human_check",
] as const;
const failures = [
  "http_error",
  "navigation_error",
  "no_listener",
  "unmeasured",
  "timeout",
  "unstable",
  "invalid",
  "browser_error",
] as const;
type Observation =
  | {
      status: "observed" | "refused";
      markers: Signal[];
      hints: Signal[];
      conditions?: string[];
      unavailable?: Signal[];
    }
  | { status: "http_error"; code?: number }
  | { status: Exclude<(typeof failures)[number], "http_error"> };

export function validateObservation(raw: unknown): Observation {
  const valid = (list: unknown): list is Signal[] =>
    Array.isArray(list) &&
    list.length <= roles.length &&
    new Set(list).size === list.length &&
    list.every((entry) => roles.includes(entry));
  if (raw && typeof raw === "object") {
    const { status, code, markers, hints, conditions, unavailable } = raw as Record<
      string,
      unknown
    >;
    const keys = Object.keys(raw).sort().join();
    if (
      keys === "code,status" &&
      status === "http_error" &&
      typeof code === "number" &&
      Number.isInteger(code) &&
      code >= 400 &&
      code <= 599
    )
      return { status, code };
    if (
      keys === "conditions,hints,markers,status,unavailable" &&
      status === "observed" &&
      valid(unavailable) &&
      !unavailable.includes("webauthn")
    ) {
      const row = validateObservation({ status, markers, hints, conditions });
      if ("hints" in row) return { ...row, unavailable };
    }
    if (
      keys === "conditions,hints,markers,status" &&
      Array.isArray(conditions) &&
      conditions.length <= categories.length &&
      conditions.every((c) => categories.includes(c))
    ) {
      const row = validateObservation({ status, markers, hints });
      if ("hints" in row) return { ...row, conditions };
    }
    if (
      keys === "hints,markers,status" &&
      (status === "observed" || status === "refused") &&
      valid(markers) &&
      valid(hints) &&
      (status !== "refused" || !hints.length)
    )
      return { status, markers, hints };
    if (keys === "status")
      for (const failure of failures) if (status === failure) return { status: failure };
  }
  return { status: "invalid" };
}

/**
 * What a visit says about field detection. Only `missed` can be our fault: the page showed a
 * marked sign-in field or the extension refused the page. A site that blocks us proves nothing.
 */
export function outcome(row: Observation) {
  if (row.status === "http_error")
    return row.code && [401, 403, 429].includes(row.code) ? "blocked" : "unreachable";
  if (!("hints" in row)) return "unreachable";
  const credential = (list: Signal[] = []) => list.some((role) => role !== "webauthn");
  if (credential(row.hints) || credential(row.unavailable)) return "detected";
  if (row.conditions?.includes("human_check")) return "blocked";
  return row.status === "refused" || credential(row.markers) ? "missed" : "no_form";
}

export function summarize(rows: Observation[]) {
  const statuses: Record<string, number> = {};
  for (const row of rows) statuses[row.status] = (statuses[row.status] ?? 0) + 1;
  const outcomes = { detected: 0, missed: 0, no_form: 0, blocked: 0, unreachable: 0 };
  for (const row of rows) outcomes[outcome(row)]++;
  function tally(role: Signal) {
    let marked = 0,
      hinted = 0,
      both = 0,
      recognized = 0;
    for (const row of rows)
      if ("hints" in row) {
        if (row.markers.includes(role)) {
          marked++;
          if (row.hints.includes(role) || row.unavailable?.includes(role)) recognized++;
        }
        if (row.hints.includes(role)) hinted++;
        if (row.markers.includes(role) && row.hints.includes(role)) both++;
      }
    // Partition independently marked pages. A role available elsewhere on the
    // same page counts once as selectable even when another control is blocked.
    return {
      marked,
      hinted,
      both,
      recognized,
      unavailableOnly: recognized - both,
      missed: marked - recognized,
    };
  }
  return {
    observed: statuses.observed ?? 0,
    outcomes,
    statuses,
    roles: {
      username: tally("username"),
      password: tally("password"),
      totp: tally("totp"),
      webauthn: tally("webauthn"),
    },
    webauthnMarkers: tally("webauthn").marked,
  };
}

export async function buildProbe(extension: string) {
  await mkdir(extension, { recursive: true });
  const result = await Bun.build({
    entrypoints: ["content", "worker"].map((name) =>
      join(import.meta.dir, "website-smoke", name + ".ts"),
    ),
    outdir: extension,
    target: "browser",
    format: "iife",
  });
  if (!result.success) throw new Error("DISCOVERY_BUILD_FAILED");
  await writeFile(
    join(extension, "manifest.json"),
    JSON.stringify({
      manifest_version: 3,
      name: "GBB discovery only",
      version: "1.0",
      permissions: ["tabs", "webNavigation", "webRequest", "declarativeNetRequest"],
      host_permissions: ["https://*/*"],
      background: { service_worker: "worker.js" },
      content_scripts: [
        { matches: ["https://*/*"], js: ["content.js"], all_frames: true, run_at: "document_idle" },
      ],
    }),
  );
}

// Never select the best mid-transition sample. Start comparing after the render grace period.
export async function waitForObservation(
  read: () => Promise<unknown>,
  now = Date.now,
  pause: (ms: number) => Promise<void> = Bun.sleep,
  options: { settle?: boolean } = {},
): Promise<Observation> {
  const started = now();
  let last: Observation = { status: "timeout" };
  let previous: string | undefined;
  while (now() - started < 15000) {
    await pause(1250);
    last = validateObservation(await read());
    if (last.status === "invalid") return last;
    // Default: the first HTTP error ends the check. Settling: a passive check may replace it.
    if (last.status === "http_error" && !options.settle) return last;
    if (now() - started < 5000) continue;
    const snapshot = JSON.stringify(last);
    if (last.status === "http_error" && snapshot === previous) return last;
    if (last.status === "observed" && snapshot === previous) {
      if (
        last.markers.length ||
        last.hints.length ||
        last.unavailable?.length ||
        now() - started >= 15000
      )
        return last;
    }
    previous = snapshot;
  }
  return last.status === "observed" ? { status: "unstable" } : last;
}

export async function observe(
  url: string,
  runner: Awaited<ReturnType<typeof createDockerChromiumRunner>>,
  localSpki?: string,
  review?: (
    browser: ChromiumTransport,
    worker: string,
    page: string,
    observation: Observation,
  ) => Promise<void>,
  beforeNavigation?: (browser: ChromiumTransport, worker: string, page: string) => Promise<void>,
  headed = false,
  recipe?: Recipe,
  outcome?: { recipe?: RecipeResult },
): Promise<Observation> {
  const browser = await launchChromium(
    join(runner.root, "extension"),
    join(runner.root, "profile"),
    runner.env.CHROMIUM_BIN,
    localSpki ? { hosts: ["login.example.test"], spki: localSpki } : undefined,
    headed,
  );
  try {
    const { sessionId } = await browser.worker();
    const { targetId } = await browser.call("Target.createTarget", { url: "about:blank" });
    await browser.call("Target.activateTarget", { targetId });
    if ((await browser.dispatch(sessionId, headed ? "guard-headed" : "guard")) !== true)
      throw new Error("DISCOVERY_GUARD_MISSING");
    const page = await browser.call("Target.attachToTarget", { targetId, flatten: true });
    await browser.call(
      "Emulation.setDeviceMetricsOverride",
      { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false },
      page.sessionId,
    );
    await beforeNavigation?.(browser, sessionId, page.sessionId);
    await browser.call("Page.navigate", { url }, page.sessionId, 15000);
    await browser.call("Target.activateTarget", { targetId });
    const observation = await waitForObservation(
      () => browser.dispatch(sessionId, {}),
      Date.now,
      Bun.sleep,
      { settle: headed },
    );
    if (headed && recipe) {
      const result = await runRecipe(browser, page.sessionId, recipe);
      if (outcome) outcome.recipe = result;
      // Only a completed recipe is followed by a fresh read of the settled page.
      if (!("broken" in result))
        return await waitForObservation(
          () => browser.dispatch(sessionId, {}),
          Date.now,
          Bun.sleep,
          { settle: true },
        );
      return observation;
    }
    await review?.(browser, sessionId, page.sessionId, observation);
    return observation;
  } finally {
    await browser.stop();
  }
}

if (import.meta.main) {
  const { headed, prepare, sites } = parseSurvey(Bun.argv.slice(2));
  const runner = await createDockerChromiumRunner({ publicDiscovery: true, headed });
  // Headed rows carry a marker. The importer rejects any row with an extra field.
  const mark = headed ? { mode: "headed" } : {};
  try {
    await buildProbe(join(runner.root, "extension"));
    const results: (Observation & { site: string })[] = [];
    for (const { site, url } of sites) {
      const recipe = prepare ? recipeFor(site, url) : undefined;
      const outcome: { recipe?: RecipeResult } = {};
      const observation = await observe(
        url,
        runner,
        undefined,
        undefined,
        undefined,
        headed,
        recipe,
        outcome,
      ).catch((): Observation => ({ status: "browser_error" }));
      // A stopped recipe is reported with its failed step, never as a silent pass.
      const broken = outcome.recipe && "broken" in outcome.recipe ? outcome.recipe : undefined;
      const extra = outcome.recipe ? { steps: outcome.recipe.steps } : {};
      const row = broken
        ? { site, ...mark, ...extra, status: "recipe_broken", step: broken.broken }
        : { site, ...mark, ...extra, ...observation };
      // Count a stopped recipe under its own status in the summary.
      results.push({
        site,
        ...(broken ? ({ status: "recipe_broken" } as unknown as Observation) : observation),
      });
      console.log(JSON.stringify(row));
      if (results.length === 2 && results.every((row) => row.status === "browser_error"))
        throw new Error("DISCOVERY_BROWSER_UNAVAILABLE");
    }
    console.log(JSON.stringify({ ...mark, ...summarize(results) }));
    if (!results.some((row) => row.status === "observed")) process.exitCode = 1;
  } finally {
    await runner.stop();
  }
}
