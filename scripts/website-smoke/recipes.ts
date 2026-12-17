/// <reference lib="dom" />
import type { ChromiumTransport } from "../../packages/fill-executor/src/chromium-pipe.ts";

/**
 * Reviewed preparation recipes for the opt-in headed survey. A recipe is an ordered list of
 * harmless clicks that reveal credential fields. The tool never types, submits, accepts optional
 * cookies or touches a challenge. Anything ambiguous, missing or changed stops the recipe.
 */
export type RecipeStep = {
  /**
   * "save-choices" presses a consent panel's save button directly after a refusal. The page
   * allows it only when every optional choice it can read is switched off.
   */
  kind: "decline-cookies" | "choose" | "save-choices";
  text: string;
  /** Extra exact HTTPS origins where this step may run, besides the reviewed entry origin. */
  origins?: string[];
};
export interface Recipe {
  site: string;
  url: string;
  steps: RecipeStep[];
}

export const recipes: Recipe[] = [
  {
    site: "Canva",
    url: "https://www.canva.com/login/",
    steps: [
      { kind: "decline-cookies", text: "Reject all cookies" },
      { kind: "choose", text: "Continue with email" },
    ],
  },
  {
    site: "eBay",
    url: "https://signin.ebay.com/",
    steps: [{ kind: "decline-cookies", text: "Decline All" }],
  },
  {
    site: "Vultr",
    url: "https://my.vultr.com/",
    steps: [
      {
        kind: "decline-cookies",
        text: "Reject All",
        origins: ["https://console.vultr.com"],
      },
      // The panel stays open after the refusal until its choices are saved.
      { kind: "save-choices", text: "Confirm", origins: ["https://console.vultr.com"] },
    ],
  },
];

const acceptPattern = /accept|allow|agree|consent|got it|\bok\b|enable|opt[ -]?in|yes/i;
const refusalPattern =
  /^(reject|decline|refuse|deny)\b|\b(necessary|essential|required)\b.*\bonly\b|\bonly\b.*\b(necessary|essential|required)\b/i;

/** A cookie step may only refuse. Accept-like wording always wins over a refusal match. */
export function isRefusal(text: string) {
  return refusalPattern.test(text) && !acceptPattern.test(text);
}

export function recipeFor(site: string, url: string, table: Recipe[] = recipes) {
  return table.find((recipe) => recipe.site === site && recipe.url === url);
}

/** Returns a code for the first problem, or undefined when the table is well formed. */
export function validateRecipes(
  table: Recipe[],
  sample: { site: string; url: string }[],
): string | undefined {
  const seen = new Set<string>();
  for (const { site, url, steps } of table) {
    if (!sample.some((entry) => entry.site === site && entry.url === url)) return "UNKNOWN_ENTRY";
    if (seen.has(site)) return "DUPLICATE_RECIPE";
    seen.add(site);
    if (!Array.isArray(steps) || !steps.length || steps.length > 6) return "STEP_COUNT";
    for (const [index, step] of steps.entries()) {
      const keys = Object.keys(step).sort().join();
      if (keys !== "kind,text" && keys !== "kind,origins,text") return "STEP_SHAPE";
      if (!["decline-cookies", "choose", "save-choices"].includes(step.kind)) return "STEP_KIND";
      if (!step.text || step.text !== step.text.trim() || step.text.length > 60) return "STEP_TEXT";
      if (acceptPattern.test(step.text)) return "STEP_ACCEPT";
      if (step.kind === "decline-cookies" && !isRefusal(step.text)) return "STEP_NOT_REFUSAL";
      if (step.kind === "save-choices" && steps[index - 1]?.kind !== "decline-cookies")
        return "STEP_SAVE_ORDER";
      for (const origin of step.origins ?? [])
        if (!/^https:\/\/[a-z0-9.-]+$/.test(origin) || new URL(origin).origin !== origin)
          return "STEP_ORIGIN";
    }
  }
  return undefined;
}

/** What the page reports about one visible, enabled control whose exact text matched. */
export interface Candidate {
  tag: string;
  /** The type the browser resolved (missing, empty or unknown button types report "submit"). */
  type: string;
  role: string;
  hasHref: boolean;
  download: boolean;
  inForm: boolean;
  formaction: boolean;
}

/**
 * Decides whether the page may click. Self-contained because the page evaluates its source.
 * Exactly one candidate must exist and it must not be able to submit a form. Saving consent
 * choices also needs the page's count of enabled choices that are switched on to be zero.
 */
export function judgeStep(
  kind: string,
  text: string,
  candidates: Candidate[],
  optionalOn?: number | null,
) {
  const accept = /accept|allow|agree|consent|got it|\bok\b|enable|opt[ -]?in|yes/i;
  const refuse =
    /^(reject|decline|refuse|deny)\b|\b(necessary|essential|required)\b.*\bonly\b|\bonly\b.*\b(necessary|essential|required)\b/i;
  if (accept.test(text) || (kind === "decline-cookies" && !refuse.test(text))) return -1;
  if (kind !== "decline-cookies" && kind !== "choose" && kind !== "save-choices") return -1;
  if (kind === "save-choices" && optionalOn !== 0) return -1;
  if (candidates.length !== 1) return -1;
  const c = candidates[0]!;
  if (c.formaction) return -1;
  if (c.tag === "button") {
    // Only an explicit non-submitting resolved type may be clicked inside a form.
    return c.inForm && c.type !== "button" && c.type !== "reset" ? -1 : 0;
  }
  if (c.tag === "input") return (c.type === "button" || c.type === "reset") && !c.inForm ? 0 : -1;
  if (c.tag === "a") return c.hasHref && !c.download && !c.inForm ? 0 : -1;
  return c.role === "button" && !c.inForm ? 0 : -1;
}

// Runs in an isolated world of the disposable test tab. Returns whether a click happened.
export async function runStep(
  origins: string[],
  text: string,
  kind: string,
  retry: boolean,
  judge: typeof judgeStep,
) {
  if (
    top !== window ||
    !origins.includes(location.origin) ||
    location.protocol !== "https:" ||
    document.hidden
  )
    return false;
  function candidates() {
    const found: { element: HTMLElement; candidate: Candidate }[] = [];
    const all = document.querySelectorAll<HTMLElement>('button,a,input,[role="button"]');
    if (all.length > 20000) return found;
    for (const element of all) {
      const label =
        element instanceof HTMLInputElement
          ? element.value
          : element.innerText?.trim().replace(/\s+/g, " ");
      if (label?.trim() !== text) continue;
      if (
        element.matches(":disabled,[aria-disabled=true],[inert],[hidden],[aria-hidden=true]") ||
        element.closest("[inert],[hidden],[aria-hidden=true]") ||
        !element.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })
      )
        continue;
      const rect = element.getBoundingClientRect();
      if (
        rect.width < 2 ||
        rect.height < 2 ||
        !element.contains(
          document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2),
        )
      )
        continue;
      const input = element as HTMLButtonElement;
      found.push({
        element,
        candidate: {
          tag: element.tagName.toLowerCase(),
          type: String(input.type ?? "").toLowerCase(),
          role: element.getAttribute("role") ?? "",
          hasHref: element.hasAttribute("href"),
          download: element.hasAttribute("download"),
          inForm: !!element.closest("form") || !!input.form || element.hasAttribute("form"),
          formaction:
            element.hasAttribute("formaction") ||
            element.hasAttribute("formmethod") ||
            element.hasAttribute("formtarget") ||
            element.hasAttribute("formenctype"),
        },
      });
    }
    return found;
  }
  let found = candidates();
  // A later step may animate into view.
  for (let i = 0; retry && !found.length && i < 10; i++) {
    await new Promise((resolve) => setTimeout(resolve, 200));
    found = candidates();
  }
  // Never persist an opt-in. Unreadable or absent choices cannot be verified, so they stop the step.
  let optionalOn: number | null = null;
  if (kind === "save-choices") {
    const choices = document.querySelectorAll<HTMLInputElement>(
      "input[type=checkbox],input[type=radio],[role=switch],[role=checkbox]",
    );
    if (choices.length && choices.length <= 200) {
      optionalOn = 0;
      for (const choice of choices) {
        const state = choice.getAttribute("aria-checked");
        const on =
          choice.checked === true ||
          choice.indeterminate === true ||
          (state !== null && state !== "false");
        if (on && !choice.matches(":disabled,[aria-disabled=true]")) optionalOn++;
      }
    }
  }
  if (
    judge(
      kind,
      text,
      found.map((entry) => entry.candidate),
      optionalOn,
    ) !== 0
  )
    return false;
  found[0]!.element.click();
  return true;
}

export type RecipeResult = { steps: number } | { steps: number; broken: number };

/** Runs the recipe steps in order. A failed step stops the recipe and reports its index. */
export async function runRecipe(
  browser: ChromiumTransport,
  page: string,
  recipe: Recipe,
  pause: (ms: number) => Promise<void> = Bun.sleep,
): Promise<RecipeResult> {
  const entryOrigin = new URL(recipe.url).origin;
  for (const [index, step] of recipe.steps.entries()) {
    let clicked = false;
    try {
      const { frameTree } = await browser.call("Page.getFrameTree", {}, page);
      const { executionContextId } = await browser.call(
        "Page.createIsolatedWorld",
        { frameId: frameTree.frame.id, worldName: "survey-recipe" },
        page,
      );
      const result = await browser.call(
        "Runtime.evaluate",
        {
          contextId: executionContextId,
          expression: `(${runStep.toString()})(${JSON.stringify([entryOrigin, ...(step.origins ?? [])])},${JSON.stringify(step.text)},${JSON.stringify(step.kind)},${index > 0},${judgeStep.toString()})`,
          awaitPromise: true,
          returnByValue: true,
        },
        page,
      );
      clicked = result.result?.value === true;
    } catch {
      clicked = false;
    }
    if (!clicked) return { steps: index, broken: index };
    await pause(1250);
  }
  return { steps: recipe.steps.length };
}
