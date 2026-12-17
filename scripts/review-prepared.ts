import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { createDockerChromiumRunner } from "./docker-chromium.ts";
import { gallery, type Review, reviewScreenshot } from "./review-compatibility.ts";
import { buildProbe, destinations, observe } from "./website-smoke.ts";
import { preparationFor, prepareNavigation } from "./website-smoke/prepared-navigation.ts";
import { frame, stoppedPage, watchVerification } from "./website-smoke/verification.ts";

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
      let verification: Awaited<ReturnType<typeof watchVerification>> | undefined;
      const prepared = navigation === "Prepared";
      try {
        await observe(
          url,
          runner,
          undefined,
          async (browser, worker, page, o) => {
            let image = await verification?.();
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
                if (mode === "verification") verification = await watchVerification(browser, page);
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
