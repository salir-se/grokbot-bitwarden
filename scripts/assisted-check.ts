import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { normalizeHttpsOrigin } from "../packages/common/src/origin.ts";
import { launchChromium } from "../packages/fill-executor/src/chromium-pipe.ts";
import { closedToAutomation } from "../sites/gbb/src/closed-sites.ts";
import { buildProbe, destinations, validateObservation } from "./website-smoke.ts";

/**
 * Owner-assisted check. A person completes the site's own bot check in a visible window on their
 * own computer. The tool only waits and reads role categories through the discovery probe. It never
 * attaches to the page, clicks, types, submits or keeps the browser profile.
 */
type Observation = ReturnType<typeof validateObservation>;

const POLL_MS = 2000;
const SETTLE_MS = 30_000;
const DEADLINE_MS = 300_000;
const VISITS = 2;
export const unreadableAnswer: Observation = { status: "browser_error" };

export function assistedSite(args: string[]) {
  const name = args.length === 1 && /^--site=(.+)$/.exec(args[0]!)?.[1];
  const entry = destinations().find(({ site }) => site === name);
  if (!entry) throw new Error("ASSISTED_SITE_INVALID");
  if (closedToAutomation(entry.site)) throw new Error("SITE_CHECKED_BY_HAND");
  return entry;
}

/** With --save-form the settled form is also kept as an unlabelled draft for the offline tests. */
export function assistedOptions(args: string[]) {
  const entry = assistedSite(args.filter((arg) => arg !== "--save-form"));
  if (!args.includes("--save-form")) return entry as typeof entry & { draft?: string };
  return { ...entry, draft: entry.site.toLowerCase().replace(/[^a-z0-9]+/g, "-") + ".html" };
}

/** The owner can follow any link. Only the reviewed company's own pages may count. */
export function onReviewedSite(entry: string, current: unknown): boolean {
  if (typeof current !== "string" || !URL.canParse(current)) return false;
  const reviewed = normalizeHttpsOrigin(new URL(entry).origin);
  const visited = normalizeHttpsOrigin(new URL(current).origin);
  return reviewed.ok && visited.ok && reviewed.registrableDomain === visited.registrableDomain;
}

export async function awaitOwner(
  read: () => Promise<unknown>,
  now = Date.now,
  pause: (ms: number) => Promise<void> = Bun.sleep,
): Promise<Observation> {
  const started = now();
  let last: Observation = { status: "timeout" };
  let previous = "";
  let since = started;

  while (now() - started < DEADLINE_MS) {
    await pause(POLL_MS);
    last = validateObservation(await read());

    const current = JSON.stringify(last);
    const repeated = current === previous;
    if (!repeated) since = now();
    previous = current;
    if (!repeated || last.status !== "observed") continue;

    // Two equal readings with a selectable field finish the visit.
    if (last.hints.some((role) => role !== "webauthn")) return last;

    // A form we cannot use is also an answer, once it has stopped changing.
    const form =
      last.markers.length || last.unavailable?.length || last.conditions?.includes("text_control");
    if (form && !last.conditions?.includes("human_check") && now() - since >= SETTLE_MS)
      return last;
  }
  return last;
}

export function agreedResult(visits: Observation[]): Observation {
  const key = (row: Observation) =>
    JSON.stringify(
      "hints" in row
        ? [row.status, [...row.hints].sort(), [...(row.unavailable ?? [])].sort()]
        : row,
    );
  const first = visits[0];
  return first && visits.length === VISITS && visits.every((row) => key(row) === key(first))
    ? first
    : { status: "unstable" };
}

/** One visit in a new profile that is deleted afterwards. */
export async function visitWithOwner(
  url: string,
  options: {
    chromium?: string;
    network?: { hosts: readonly string[]; spki: string };
    headed?: boolean;
    saveForm?: (html: string) => Promise<void>;
  } = {},
): Promise<Observation> {
  const root = await mkdtemp(join(tmpdir(), "gbb-assisted-"));
  let browser: Awaited<ReturnType<typeof launchChromium>> | undefined;
  try {
    const extension = join(root, "extension");
    await buildProbe(extension);
    const headed = options.headed ?? true;
    const chrome = (browser = await launchChromium(
      extension,
      join(root, "profile"),
      options.chromium,
      options.network,
      headed,
      headed,
    ));

    const { sessionId } = await chrome.worker();
    if ((await chrome.dispatch(sessionId, "guard-headed")) !== true)
      throw new Error("DISCOVERY_GUARD_MISSING");
    const inWorker = async (expression: string) =>
      (
        await chrome.call(
          "Runtime.evaluate",
          { expression, awaitPromise: true, returnByValue: true },
          sessionId,
        )
      ).result?.value;
    const tab = "chrome.tabs.query({active:true,currentWindow:true}).then(([tab])=>";
    await inWorker(`${tab}chrome.tabs.update(tab.id,{url:${JSON.stringify(url)}})).then(()=>true)`);

    const onSite = async () => onReviewedSite(url, await inWorker(`${tab}tab?.url)`));
    const result = await awaitOwner(async () =>
      (await onSite()) ? chrome.dispatch(sessionId, {}) : { status: "navigation_error" },
    );
    if (options.saveForm && result.status === "observed" && (await onSite())) {
      const html = await chrome.dispatch(sessionId, "skeleton");
      if (typeof html === "string" && html.includes("data-expect") && html.length <= 100_000)
        await options.saveForm(html);
    }
    return result;
  } finally {
    await browser?.stop();
    await rm(root, { recursive: true, force: true });
  }
}

if (import.meta.main) {
  const { site, url, draft } = assistedOptions(Bun.argv.slice(2));
  const folder = join(import.meta.dir, "../.output/login-forms");
  const saveForm = draft
    ? async (html: string) => {
        await mkdir(folder, { recursive: true, mode: 0o700 });
        await writeFile(join(folder, draft), html, { mode: 0o600 });
        console.error(`Saved a form draft to .output/login-forms/${draft}. Review it by hand.`);
      }
    : undefined;
  console.error(
    `Opening ${site} in a new, temporary Chrome window, twice.\n` +
      "1. Complete any check the site shows you.\n" +
      "2. Decline optional cookies and open the sign-in form if needed.\n" +
      "3. Stop there. Do not enter an email, username or password.\n" +
      "The window closes by itself once the fields settle, or after five minutes.",
  );
  const visits: Observation[] = [];
  for (let visit = 1; visit <= VISITS; visit++) {
    console.error(`Visit ${visit} of ${VISITS}`);
    visits.push(
      await visitWithOwner(url, saveForm ? { saveForm } : {}).catch(() => unreadableAnswer),
    );
    if (visits.at(-1)!.status !== "observed") break;
  }
  const failed = visits.find((row) => row.status !== "observed");
  const result = failed ?? agreedResult(visits);
  console.log(JSON.stringify({ site, mode: "assisted", visits: visits.length, ...result }));
  if (!("hints" in result) || !result.hints.length) process.exitCode = 1;
}
