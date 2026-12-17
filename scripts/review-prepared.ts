import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { join } from "node:path";

import type { ChromiumTransport } from "../packages/fill-executor/src/chromium-pipe.ts";
import { createDockerChromiumRunner } from "./docker-chromium.ts";
import { gallery, type Review, reviewScreenshot } from "./review-compatibility.ts";
import { buildProbe, destinations, observe } from "./website-smoke.ts";
import { preparationFor, prepareNavigation } from "./website-smoke/prepared-navigation.ts";

async function frame(browser: ChromiumTransport, page: string) {
  return (await browser.call("Page.getFrameTree", {}, page)).frameTree.frame;
}

// Only the browser-owned error page or the reviewed verification interstitial
// may be captured without the extension's normal review/confirm handshake.
async function stoppedPage(
  browser: ChromiumTransport,
  page: string,
  origin: string,
  verification = false,
) {
  const first = await frame(browser, page);
  if (verification) {
    if (new URL(first.url).origin !== "https://accounts.hetzner.com") return;
    const { executionContextId } = await browser.call(
      "Page.createIsolatedWorld",
      { frameId: first.id, worldName: "review-verification" },
      page,
    );
    const check = await browser.call(
      "Runtime.evaluate",
      {
        contextId: executionContextId,
        expression: `/security check/i.test(document.title+" "+document.body?.innerText) && !document.querySelector("input:not([type=hidden]),textarea")`,
        returnByValue: true,
      },
      page,
    );
    if (check.result?.value !== true) return;
  } else if (
    first.url !== "chrome-error://chromewebdata/" ||
    !first.unreachableUrl ||
    new URL(first.unreachableUrl).origin !== origin
  )
    return;
  const { data } = await browser.call(
    "Page.captureScreenshot",
    { format: "jpeg", quality: 88, fromSurface: true },
    page,
  );
  const last = await frame(browser, page);
  if (first.loaderId && first.loaderId === last.loaderId && first.url === last.url)
    return Buffer.from(data, "base64");
}

async function compare(folder: string, site: string, url: string) {
  const mode = preparationFor(url);
  const origin = mode === "terraform" ? "https://app.terraform.io" : "https://accounts.hetzner.com";
  const runner = await createDockerChromiumRunner({ publicDiscovery: true });
  const rows: Review[] = [];
  try {
    await buildProbe(join(runner.root, "extension"));
    for (const navigation of ["Standard", "Prepared"] as const) {
      const row: Review = { site, navigation, state: "failed", fields: [] };
      const file = mode + "-" + navigation.toLowerCase() + ".jpg";
      let state = { allowed: false };
      let verification: Promise<Buffer | undefined> | undefined;
      const prepared = navigation === "Prepared";
      try {
        await observe(
          url,
          runner,
          undefined,
          async (browser, worker, page, o) => {
            let image = await verification;
            if (image) row.detail = "Security check. No verification attempted.";
            else if (o.status === "no_listener") {
              image = await stoppedPage(browser, page, origin);
              row.detail = "Chrome stopped the navigation. Field discovery was unavailable.";
            } else if (o.status === "observed" || (o.status === "http_error" && o.code)) {
              const current = await frame(browser, page);
              if (new URL(current.url).origin !== origin) throw Error("UNREVIEWED_DESTINATION");
              const shot = await reviewScreenshot(
                browser,
                worker,
                page,
                o.status === "http_error" ? o.code : undefined,
              );
              if (current.loaderId !== (await frame(browser, page)).loaderId)
                throw Error("PREVIEW_CHANGED");
              image = shot.image;
              if (shot.code) row.code = shot.code;
              else if (o.status === "observed") {
                const roles = shot.fields
                  .filter((f) => f.state === "selectable" || f.state === "owner_get")
                  .map((f) => f.role);
                if (
                  o.hints
                    .filter((h) => h !== "webauthn")
                    .sort()
                    .join() !== [...new Set(roles)].sort().join()
                )
                  throw Error("PREVIEW_CHANGED");
                row.fields = shot.fields;
                row.state = roles.length
                  ? "selectable"
                  : shot.fields.length
                    ? "blocked"
                    : "missing";
              }
            }
            if (!image) throw Error("REVIEW_UNAVAILABLE");
            await writeFile(join(folder, file), image, { mode: 0o600, flag: "wx" });
            row.file = file;
          },
          prepared
            ? async (browser, worker, page) => {
                state = await prepareNavigation(browser, worker, page, url, mode);
                if (mode === "verification") {
                  browser.onEvent?.(({ sessionId, method }) => {
                    if (sessionId === page && method === "Page.domContentEventFired") {
                      // The error document can load before the earlier capture resolves.
                      const earlier = verification;
                      verification = stoppedPage(browser, page, origin, true)
                        .catch(() => undefined)
                        .then((image) => image ?? earlier);
                    }
                  });
                  await browser.call("Page.enable", {}, page);
                }
              }
            : undefined,
        );
      } catch {
        row.state = "failed";
        row.fields = [];
        row.detail = "Capture unavailable.";
      }
      if (state.allowed) row.handoff = true;
      console.log(
        site,
        navigation,
        row.state,
        state.allowed ? "Handoff permitted" : "No handoff",
        row.file ? "Captured" : "Unavailable",
      );
      rows.push(row);
    }
    return rows;
  } finally {
    await runner.stop();
  }
}

if (import.meta.main) {
  if (Bun.argv.length !== 2) throw Error("INVALID_REVIEW_OPTIONS");
  const sites = destinations().filter(
    ({ site }) => site === "Hetzner Cloud" || site === "HCP Terraform",
  );
  if (sites.length !== 2 || new Set(sites.map((s) => preparationFor(s.url))).size !== 2)
    throw Error("UNREVIEWED_ENTRY");
  await mkdir(".output", { recursive: true });
  const folder = await mkdtemp(".output/prepared-review-");
  const rows = (await Promise.all(sites.map(({ site, url }) => compare(folder, site, url)))).flat();
  await writeFile(join(folder, "review.json"), JSON.stringify(rows, null, 2), { mode: 0o600 });
  await writeFile(join(folder, "index.html"), gallery(rows), { mode: 0o600 });
  console.log(join(folder, "index.html"));
  if (rows.some((row) => !row.file)) process.exitCode = 1;
}
