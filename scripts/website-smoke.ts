import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { launchChromium } from "../packages/fill-executor/src/chromium-pipe.ts";
import { createDockerChromiumRunner } from "./docker-chromium.ts";

export function destinations() {
  return [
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
    { site: "AWS", url: "https://signin.aws.amazon.com/signin" },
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
    { site: "LINE", url: "https://access.line.me/" },
  ];
}

const roles = ["username", "password", "totp", "webauthn"] as const;
type Signal = (typeof roles)[number];
const categories = [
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
  | { status: (typeof failures)[number] };

export function validateObservation(raw: unknown): Observation {
  const valid = (list: unknown): list is Signal[] =>
    Array.isArray(list) &&
    list.length <= roles.length &&
    new Set(list).size === list.length &&
    list.every((entry) => roles.includes(entry));
  if (raw && typeof raw === "object") {
    const { status, markers, hints, conditions, unavailable } = raw as Record<string, unknown>;
    const keys = Object.keys(raw).sort().join();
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

export function summarize(rows: Observation[]) {
  const statuses: Record<string, number> = {};
  for (const row of rows) statuses[row.status] = (statuses[row.status] ?? 0) + 1;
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
    return { marked, hinted, both, recognized };
  }
  return {
    observed: statuses.observed ?? 0,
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
): Promise<Observation> {
  const started = now();
  let last: Observation = { status: "timeout" };
  let previous: string | undefined;
  while (now() - started < 15000) {
    await pause(1250);
    last = validateObservation(await read());
    if (last.status === "http_error" || last.status === "invalid") return last;
    if (now() - started < 5000) continue;
    const snapshot = JSON.stringify(last);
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
): Promise<Observation> {
  const browser = await launchChromium(
    join(runner.root, "extension"),
    join(runner.root, "profile"),
    runner.env.CHROMIUM_BIN,
    localSpki ? { hosts: ["login.example.test"], spki: localSpki } : undefined,
  );
  try {
    const { sessionId } = await browser.worker();
    const { targetId } = await browser.call("Target.createTarget", { url: "about:blank" });
    await browser.call("Target.activateTarget", { targetId });
    if ((await browser.dispatch(sessionId, "guard")) !== true)
      throw new Error("DISCOVERY_GUARD_MISSING");
    const page = await browser.call("Target.attachToTarget", { targetId, flatten: true });
    await browser.call(
      "Emulation.setDeviceMetricsOverride",
      { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false },
      page.sessionId,
    );
    await browser.call("Page.navigate", { url }, page.sessionId, 15000);
    await browser.call("Target.activateTarget", { targetId });
    return await waitForObservation(() => browser.dispatch(sessionId, {}));
  } finally {
    await browser.stop();
  }
}

if (import.meta.main) {
  const runner = await createDockerChromiumRunner({ publicDiscovery: true });
  try {
    await buildProbe(join(runner.root, "extension"));
    const results: (Observation & { site: string })[] = [];
    for (const { site, url } of destinations()) {
      const observation = await observe(url, runner).catch((): Observation => ({
        status: "browser_error",
      }));
      results.push({ site, ...observation });
      console.log(JSON.stringify({ site, ...observation }));
      if (results.length === 2 && results.every((row) => row.status === "browser_error"))
        throw new Error("DISCOVERY_BROWSER_UNAVAILABLE");
    }
    console.log(JSON.stringify(summarize(results)));
    if (!results.some((row) => row.status === "observed")) process.exitCode = 1;
  } finally {
    await runner.stop();
  }
}
