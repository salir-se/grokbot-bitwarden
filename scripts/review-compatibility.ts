import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { previewRoles, previewStates } from "../packages/browser-receiver/src/field-preview.ts";
import type { ChromiumTransport } from "../packages/fill-executor/src/chromium-pipe.ts";
import { closedToAutomation } from "../sites/gbb/src/closed-sites.ts";
import { directoryRows, results } from "../sites/gbb/src/compatibility.ts";
import { createDockerChromiumRunner } from "./docker-chromium.ts";
import {
  buildProbe,
  destinations,
  observe,
  validateObservation,
  waitForObservation,
} from "./website-smoke.ts";
import { prepareCookies } from "./website-smoke/prepare-cookies.ts";
import { hetznerEntry, watchVerification } from "./website-smoke/verification.ts";

type Field = { role: keyof typeof previewRoles; state: keyof typeof previewStates };
export interface Review {
  navigation?: "Standard" | "Prepared";
  handoff?: boolean;
  site: string;
  state: keyof typeof results;
  fields: Field[];
  file?: string;
  code?: number;
  detail?: string;
  preparation?: string[];
  before?: string;
}

export function reviewSites(rows = directoryRows(), prepare = false) {
  const trusted = destinations();
  return rows
    .filter(({ site }) => !closedToAutomation(site))
    .filter(({ state, badge }) =>
      prepare
        ? badge === "Cookie setup"
        : ["blocked", "human", "refused", "missing", "failed"].includes(state),
    )
    .map((row) => {
      if (!trusted.some(({ site, url }) => site === row.site && url === row.url))
        throw Error("UNREVIEWED_ENTRY");
      return row;
    });
}

export function reviewFields(raw: unknown): Field[] {
  if (!Array.isArray(raw) || raw.length > 20) throw Error("INVALID_PREVIEW");
  return raw.map((field) => {
    if (
      !field ||
      Object.keys(field).sort().join() !== "role,state" ||
      typeof field.role !== "string" ||
      !Object.hasOwn(previewRoles, field.role) ||
      typeof field.state !== "string" ||
      !Object.hasOwn(previewStates, field.state)
    )
      throw Error("INVALID_PREVIEW");
    return { role: field.role, state: field.state };
  });
}

export async function reviewScreenshot(
  browser: ChromiumTransport,
  worker: string,
  page: string,
  expectedCode?: number,
) {
  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt) await Bun.sleep(500);
    const response = await browser.dispatch(worker, "review");
    if (!response) continue;
    const http = validateObservation(response);
    const code = http.status === "http_error" ? http.code : undefined;
    if (code !== expectedCode) continue;
    const fields = code ? [] : reviewFields(response);
    const { data } = await browser.call(
      "Page.captureScreenshot",
      { format: "jpeg", quality: 88, fromSurface: true },
      page,
    );
    if ((await browser.dispatch(worker, "confirm")) !== true) continue;

    const image = Buffer.from(data, "base64");
    if (image.readUInt16BE() !== 0xffd8 || image.readUInt16BE(image.length - 2) !== 0xffd9)
      throw Error("INVALID_SCREENSHOT");
    return { image, fields, code };
  }
  throw Error("PREVIEW_CHANGED");
}

async function capture(
  runner: Awaited<ReturnType<typeof createDockerChromiumRunner>>,
  url: string,
  path: string,
  preparation?: string[],
  initiallySelectable = false,
) {
  let evidence: Pick<Review, "fields" | "code" | "detail"> | undefined;
  let verification: Awaited<ReturnType<typeof watchVerification>> | undefined;
  const watch = url === hetznerEntry && !preparation;
  await observe(
    url,
    runner,
    undefined,
    async (browser, worker, page, observation) => {
      if (observation.status === "no_listener" && verification) {
        const image = await verification();
        if (!image) throw Error("REVIEW_UNAVAILABLE");
        await writeFile(path, image, { mode: 0o600, flag: "wx" });
        evidence = {
          fields: [],
          detail: "Security check. Field discovery was unavailable. No verification attempted.",
        };
        return;
      }
      if (observation.status === "http_error" && observation.code) await Bun.sleep(1250);
      else if (observation.status !== "observed") throw Error("REVIEW_UNAVAILABLE");
      if (preparation) {
        if (observation.status !== "observed") throw Error("SETUP_UNAVAILABLE");
        const before = await reviewScreenshot(browser, worker, page);
        if (
          !before.fields.some((field) =>
            initiallySelectable
              ? field.state === "selectable"
              : field.state === "covered" || field.state === "inaccessible",
          )
        )
          throw Error("SETUP_UNAVAILABLE");
        await writeFile(path + ".before.jpg", before.image, { mode: 0o600, flag: "wx" });
        if (!(await prepareCookies(browser, page, new URL(url).origin, preparation)))
          throw Error("SETUP_UNAVAILABLE");
        observation = await waitForObservation(() => browser.dispatch(worker, {}));
        if (observation.status !== "observed") throw Error("SETUP_UNAVAILABLE");
      }
      const { image, fields, code } = await reviewScreenshot(
        browser,
        worker,
        page,
        observation.status === "http_error" ? observation.code : undefined,
      );
      await writeFile(path, image, { mode: 0o600, flag: "wx" });
      const conditions = observation.status === "observed" ? observation.conditions : [];
      const detail = conditions?.includes("embedded_panel")
        ? "An embedded panel was visible. Only the main page was checked."
        : conditions?.includes("text_control")
          ? "A text box was visible without a recognized sign-in role."
          : undefined;
      evidence = {
        fields,
        ...(code ? { code } : {}),
        ...(detail && !fields.length && !code ? { detail } : {}),
      };
    },
    watch
      ? async (browser, _worker, page) => {
          verification = await watchVerification(browser, page);
        }
      : undefined,
  );
  if (!evidence) throw Error("PREVIEW_CHANGED");
  return evidence;
}

function caption(row: Review) {
  if (!row.file) return "Capture unavailable";
  if (row.code) return Bun.escapeHTML(row.detail ?? "Field detection skipped on the error page.");
  if (!row.fields.length)
    return Bun.escapeHTML(row.detail ?? "No recognized sign-in fields on the main page.");
  return row.fields
    .map(({ role, state }) => {
      const tone =
        state === "selectable"
          ? "blue"
          : state === "covered" || state === "inaccessible"
            ? "gray"
            : "amber";
      return `<span class="${tone}">${previewRoles[role]} · ${previewStates[state]}</span>`;
    })
    .join(" ");
}

export function gallery(rows: Review[], date = new Date(), mode?: "entries") {
  const comparison = rows.some((r) => r.navigation);
  const groups = (["selectable", "blocked", "human", "refused", "missing", "failed"] as const)
    .map((state) => ({
      state,
      entries: rows.filter((r) => r.state === state),
    }))
    .filter((group) => group.entries.length);
  const links = groups.map(
    ({ state, entries }) => `<a href="#${state}">${results[state]} (${entries.length})</a>`,
  );
  const sections = groups.map(
    ({ state, entries }) => `<section id="${state}">
    <h2>${results[state]} <small>${entries.length}</small></h2>
    <div class="grid">${entries
      .map((row) => {
        const name = Bun.escapeHTML(row.site + (row.navigation ? " · " + row.navigation : ""));
        const file = row.file && Bun.escapeHTML(row.file);
        return `<article><h3>${name}${row.code ? ` <span class="gray">HTTP ${row.code}</span>` : ""}</h3>
        ${file ? `<a href="${file}" aria-label="View ${name} at full size"><img src="${file}" width="1440" height="1000" alt="${name} sign-in check"></a>` : ""}
        ${row.preparation && row.before ? `<footer><a href="${Bun.escapeHTML(row.before)}">Before setup</a> · ${Bun.escapeHTML(row.preparation.join(" → "))}</footer>` : ""}
        ${row.handoff ? "<footer>Session check allowed once</footer>" : ""}
        <footer>${caption(row)}</footer></article>`;
      })
      .join("")}</div><a href="#top">Back to overview ↑</a>
  </section>`,
  );
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; base-uri 'none'">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Compatibility review · Grok Bot Bitwarden</title>
<style>
*{box-sizing:border-box}
body{margin:auto;max-width:1512px;padding:clamp(16px,4vw,48px);background:#f4f6fa;color:#152743;font:16px/1.5 system-ui}
header{border-top:4px solid #1853ac;padding-top:20px}
strong{font-size:13px;letter-spacing:.08em;color:#315787}
h1{font-size:clamp(30px,4vw,48px);letter-spacing:-.04em;margin:8px 0}
p{max-width:90ch;margin:6px 0;color:#46556e}
nav,footer{display:flex;flex-wrap:wrap;gap:8px}
nav{margin-top:22px}
a{color:#164f9b;text-underline-offset:4px;font-weight:600}
nav a{border:1px solid #bacbe1;background:white;padding:8px 16px;border-radius:24px;text-decoration:none}
nav a:hover,nav a:focus-visible{background:#e2edff}
section{padding-top:16px}
small{font-size:16px;color:#516889}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,520px),1fr));gap:22px;margin-bottom:16px}
article{background:white;border:1px solid #d5deeb;border-radius:14px;overflow:hidden}
h3,footer{padding:14px 18px;margin:0}
img{display:block;width:100%;height:auto;border-block:1px solid #e1e6ee;cursor:zoom-in}
img:hover{outline:2px solid #315787;outline-offset:-2px}
footer{font-size:14px;font-weight:550}
span{display:inline-block;padding:3px 8px;border-radius:5px;font-weight:600;font-size:14px}
.blue{color:#144fa1;background:#e6efff}
.amber{color:#893e08;background:#ffedda}
.gray{color:#46556e;background:#edf0f5}
</style></head>
<body id="top"><header><strong>PRIVATE REVIEW · ${date.toISOString().slice(0, 10)} UTC</strong>
<h1>Sign-in field review</h1>
<p>${rows.filter((r) => r.file).length} of ${rows.length} screenshots captured. Sections follow the ${comparison || mode === "entries" ? "observed result" : rows.some((r) => r.preparation) ? "first screen" : "directory result"}. Each caption reports the new check. Open any screenshot for the full view.</p>
<p><span class="amber">Blocked or owner approval required</span> <span class="blue">Selectable</span> <span class="gray">Covered or inaccessible</span> Only visible, unobstructed fields get outlines.</p>
<p>Signed-out entry pages only. ${mode === "entries" ? "The Travis CI review may decline optional cookies and choose GitHub. GitHub hosts the provider fields. No credentials entered or permissions granted." : comparison ? "Prepared mode allows one Terraform session check. Hetzner verification stays blocked. No account data entered." : rows.some((r) => r.preparation) ? "Cookie setup only. No credentials or sign-in attempts." : "No clicks, credentials or sign-in attempts."} Keep these images private.</p>
<nav>${links.join("")}</nav></header>${sections.join("")}</body></html>`;
}

if (import.meta.main) {
  const prepare = Bun.argv.length === 3 && Bun.argv[2] === "--prepare-cookies";
  if (!prepare && Bun.argv.length !== 2) throw Error("INVALID_REVIEW_OPTIONS");
  const sites = reviewSites(directoryRows(), prepare);
  if (prepare && !sites.length) throw Error("NO_CURRENT_COOKIE_CHECKS");
  await mkdir(".output", { recursive: true });
  const folder = await mkdtemp(".output/compatibility-review-");
  const rows: Review[] = [];
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(4, sites.length) }, async () => {
      const runner = await createDockerChromiumRunner({ publicDiscovery: true });
      try {
        await buildProbe(join(runner.root, "extension"));
        // Each launch starts a separate container with a new memory-only profile.
        while (next < sites.length) {
          const index = next++;
          const { site, state: current, url, review } = sites[index]!;
          const preparation = prepare ? review?.actions : undefined;
          if (prepare && !preparation) throw Error("MISSING_COOKIE_STEPS");
          const state = prepare ? review!.initial : current;
          const file =
            String(index + 1).padStart(2, "0") +
            "-" +
            site.toLowerCase().replace(/[^a-z0-9]+/g, "-") +
            ".jpg";
          const run = () =>
            capture(runner, url, join(folder, file), preparation, state === "selectable");
          const shot = await run()
            .catch(() => (prepare || url === hetznerEntry ? undefined : run()))
            .catch(() => undefined);
          const before = file + ".before.jpg";
          const capturedBefore = preparation && (await Bun.file(join(folder, before)).exists());
          rows[index] = {
            site,
            state,
            ...(preparation ? { preparation } : {}),
            ...(capturedBefore ? { before } : {}),
            ...(shot ? { file, ...shot } : { fields: [] }),
          };
          console.log(
            site,
            shot ? (shot.code ?? shot.fields.length + " fields") : "Capture unavailable",
          );
        }
      } finally {
        await runner.stop();
      }
    }),
  );
  await writeFile(join(folder, "review.json"), JSON.stringify(rows, null, 2), { mode: 0o600 });
  await writeFile(join(folder, "index.html"), gallery(rows), { mode: 0o600 });
  console.log(join(folder, "index.html"));
  if (rows.some((row) => !row.file)) process.exitCode = 1;
}
