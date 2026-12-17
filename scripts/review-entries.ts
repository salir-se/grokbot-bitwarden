/// <reference lib="dom" />
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { join } from "node:path";

import type { ChromiumTransport } from "../packages/fill-executor/src/chromium-pipe.ts";
import { createDockerChromiumRunner } from "./docker-chromium.ts";
import { gallery, type Review, reviewScreenshot } from "./review-compatibility.ts";
import { buildProbe, observe, waitForObservation } from "./website-smoke.ts";
import { prepareCookies } from "./website-smoke/prepare-cookies.ts";

const travis = "https://app.travis-ci.com/signin";
const nintendo = "https://accounts.nintendo.com/";

export function isGitHubLogin(value: string) {
  const url = new URL(value);
  return (
    url.origin === "https://github.com" &&
    url.pathname === "/login" &&
    !url.username &&
    !url.password
  );
}

// Runs only in the isolated world of the guarded, disposable discovery tab.
function selectProvider() {
  if (
    window !== top ||
    document.hidden ||
    location.href !== "https://app.travis-ci.com/signin" ||
    document.querySelector("form,input:not([type=hidden]),textarea") ||
    // The consent manager retains its small Cookie Settings launcher after refusal.
    Array.from(document.querySelectorAll<HTMLElement>("[role=dialog]")).some(
      (dialog) =>
        dialog.innerText.trim().toLowerCase() !== "cookie settings" ||
        dialog.getAttribute("aria-modal") === "true",
    ) ||
    Array.from(document.querySelectorAll("iframe")).some((frame) => frame.offsetHeight > 1) ||
    /captcha|verify you|challenge|security check/i.test(document.body.innerText)
  )
    return false;
  const matches = Array.from(document.querySelectorAll("button")).filter(
    (button) => button.innerText.trim().toLowerCase() === "sign in with github",
  );
  const button = matches[0];
  if (
    matches.length !== 1 ||
    !button ||
    button.type !== "button" ||
    button.form ||
    button.closest(
      "a,[form],[formaction],[formmethod],[formtarget],[aria-label],[aria-labelledby],:disabled,[aria-disabled=true],[hidden],[aria-hidden=true],[inert]",
    ) ||
    !button.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })
  )
    return false;
  const box = button.getBoundingClientRect();
  if (
    box.width < 2 ||
    box.height < 2 ||
    !button.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2))
  )
    return false;
  button.click();
  return true;
}
async function frame(browser: ChromiumTransport, page: string) {
  return (await browser.call("Page.getFrameTree", {}, page)).frameTree.frame;
}

export async function chooseGitHub(browser: ChromiumTransport, page: string) {
  const current = await frame(browser, page);
  if (current.url !== travis) return false;
  const { executionContextId } = await browser.call(
    "Page.createIsolatedWorld",
    { frameId: current.id, worldName: "review-provider" },
    page,
  );
  const choice = await browser.call(
    "Runtime.evaluate",
    {
      contextId: executionContextId,
      expression: "(" + selectProvider.toString() + ")()",
      returnByValue: true,
    },
    page,
  );
  return choice.result?.value === true;
}

async function review(folder: string, url: string, run: number) {
  const runner = await createDockerChromiumRunner({ publicDiscovery: true });
  try {
    await buildProbe(join(runner.root, "extension"));
    let captured: Review[] | undefined;
    await observe(url, runner, undefined, async (browser, worker, page, initial) => {
      captured = await captureSteps(folder, url, run, browser, worker, page, initial);
    });
    if (!captured) throw Error("CAPTURE_UNAVAILABLE");
    return captured;
  } finally {
    await runner.stop();
  }
}

export async function captureSteps(
  folder: string,
  url: string,
  run: number,
  browser: ChromiumTransport,
  worker: string,
  page: string,
  initial: Awaited<ReturnType<typeof observe>>,
  pause: (ms: number) => Promise<void> = Bun.sleep,
  readStable: typeof waitForObservation = waitForObservation,
) {
  const rows: Review[] = [];
  const provider = url === travis;
  let failure = "Could not capture the entry page";
  let stage = provider
    ? "Travis CI"
    : url === nintendo
      ? "Nintendo account homepage"
      : "Nintendo direct login";
  try {
    async function record(observation: typeof initial, allowed: (value: string) => boolean) {
      const first = await frame(browser, page);
      if (!allowed(first.url) || !first.loaderId) throw Error("UNEXPECTED_PAGE");
      if (observation.status !== "observed" && observation.status !== "http_error")
        throw Error("NO_OBSERVATION");
      const shot = await reviewScreenshot(
        browser,
        worker,
        page,
        observation.status === "http_error" ? observation.code : undefined,
      );
      const last = await frame(browser, page);
      if (first.loaderId !== last.loaderId || first.url !== last.url) throw Error("PAGE_CHANGED");
      const roles = shot.fields.filter((f) => f.state === "selectable").map((f) => f.role);
      if (
        observation.status === "observed" &&
        observation.hints
          .filter((h) => h !== "webauthn")
          .sort()
          .join() !== [...new Set(roles)].sort().join()
      )
        throw Error("FIELDS_CHANGED");
      const file = stage.toLowerCase().replaceAll(" ", "-") + "-" + run + ".jpg";
      await writeFile(join(folder, file), shot.image, { mode: 0o600, flag: "wx" });
      rows.push({
        site: stage + " · " + run,
        file,
        fields: shot.fields,
        ...(shot.code ? { code: shot.code } : {}),
        state: shot.code
          ? "failed"
          : roles.length
            ? "selectable"
            : shot.fields.length
              ? "blocked"
              : "missing",
      });
      return observation.status === "observed" && !shot.fields.length;
    }
    const entry = (value: string) => value === travis;
    if (!provider) {
      await record(initial, (value) => new URL(value).origin === new URL(nintendo).origin);
      return rows;
    }
    if (!(await record(initial, entry))) return rows;
    stage = "Travis CI provider choices";
    if (
      !(await prepareCookies(browser, page, new URL(travis).origin, ["Decline optional cookies"]))
    )
      throw Error("COOKIE_CHOICE_UNAVAILABLE");
    await pause(1250);
    if (!(await record(await readStable(() => browser.dispatch(worker, {})), entry))) return rows;
    stage = "Travis CI via GitHub";
    failure = "Could not open the provider choice";
    // Reading the frame tree during a cross-origin renderer swap can stall.
    // Wait for Chrome to report the committed top document in this tab.
    await browser.call("Page.enable", {}, page);
    const top = await frame(browser, page);
    let destination: { url: string; loaderId: string } | undefined;
    const detach = browser.onEvent?.(({ sessionId, method, params }) => {
      const next = params?.frame;
      if (
        sessionId === page &&
        method === "Page.frameNavigated" &&
        next &&
        !next.parentId &&
        next.id === top.id &&
        !destination
      ) {
        destination = { url: next.url, loaderId: next.loaderId };
      }
    });
    if (!detach) throw Error("CAPTURE_UNAVAILABLE");
    try {
      if (!(await chooseGitHub(browser, page))) throw Error("PROVIDER_CHOICE_UNAVAILABLE");
      failure = "Could not confirm the provider destination";
      for (let i = 0; i < 60 && !destination; i++) await pause(250);
    } finally {
      detach();
    }
    if (
      !destination?.loaderId ||
      destination.loaderId === top.loaderId ||
      !isGitHubLogin(destination.url)
    )
      throw Error("UNEXPECTED_PAGE");
    failure = "Could not read the provider fields";
    const next = await readStable(() => browser.dispatch(worker, {}));
    if ((await frame(browser, page)).loaderId !== destination.loaderId) throw Error("PAGE_CHANGED");
    failure = "Could not confirm the provider screenshot";
    await record(next, isGitHubLogin);
  } catch (error) {
    const reason =
      error instanceof Error &&
      /^(UNEXPECTED_PAGE|NO_OBSERVATION|PAGE_CHANGED|FIELDS_CHANGED|COOKIE_CHOICE_UNAVAILABLE|PROVIDER_CHOICE_UNAVAILABLE|PREVIEW_CHANGED)$/.test(
        error.message,
      )
        ? error.message
        : failure;

    rows.push({ site: stage + " · " + run, state: "failed", fields: [], detail: reason });
  }
  return rows;
}

if (import.meta.main) {
  if (Bun.argv.length !== 2) throw Error("INVALID_REVIEW_OPTIONS");
  await mkdir(".output", { recursive: true });
  const folder = await mkdtemp(".output/entry-review-");
  const rows: Review[] = [];
  for (const run of [1, 2]) {
    const results = await Promise.all(
      [travis, nintendo, nintendo + "login"].map((url) => review(folder, url, run)),
    );
    rows.push(...results.flat());
    if (rows.some((row) => row.code || !row.file)) break;
  }
  for (const row of rows) if (!row.file) console.log(row.site, row.detail);
  await writeFile(join(folder, "review.json"), JSON.stringify(rows, null, 2), { mode: 0o600 });
  await writeFile(join(folder, "index.html"), gallery(rows, new Date(), "entries"), {
    mode: 0o600,
  });
  console.log(join(folder, "index.html"));
  if (rows.some((row) => !row.file)) process.exitCode = 1;
}
