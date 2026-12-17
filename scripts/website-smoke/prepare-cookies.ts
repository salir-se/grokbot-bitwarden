/// <reference lib="dom" />
import type { ChromiumTransport } from "../../packages/fill-executor/src/chromium-pipe.ts";

// Runs in an isolated world of the disposable test tab. No input, submission,
// general-purpose selector or page data crosses this boundary.
async function choose(origin: string, labels: string[]) {
  let consent: ShadowRoot | undefined;
  function find(label: string) {
    if (
      top !== window ||
      location.origin !== origin ||
      location.protocol !== "https:" ||
      document.hidden
    )
      return false;
    const roots: (Document | ShadowRoot)[] = [consent ?? document];
    const matches: HTMLElement[] = [];
    for (const root of roots) {
      const elements = root.querySelectorAll<HTMLElement>("*");
      if (roots.length > 32 || elements.length > 20000) return false;
      for (const element of elements) {
        if (!consent && element.shadowRoot) roots.push(element.shadowRoot);
        const candidate =
          label === "Decline Cookies"
            ? element.matches("button:not([type])") &&
              element.closest("[id*=cookie i],[class*=cookie i],[id*=onetrust i]")
            : label === "Reject all"
              ? element.matches('a[role="button"]:not([href])') &&
                /\bcookies?\b/i.test(element.closest('[role="dialog"]')?.textContent ?? "")
              : element.matches(
                  'button[type="button"],div[role="button"],a[role="button"][href="#"]',
                );
        if (
          !candidate ||
          element.closest(
            "form,[form],:disabled,[aria-disabled=true],[inert],[hidden],[aria-hidden=true],[formaction],[formmethod],[formtarget],[formenctype],[target],[download]",
          ) ||
          element.parentElement?.closest('a,button,[role="button"]') ||
          (labels.length > 1 && root === document) ||
          !element.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })
        )
          continue;
        const visible = element.innerText?.trim().toLowerCase().replace(/\s+/g, " ");
        const accessible = element.getAttribute("aria-label")?.trim().toLowerCase();
        if (visible !== label.toLowerCase() || (accessible && accessible !== visible)) continue;
        const rect = element.getBoundingClientRect();
        if (
          rect.width < 2 ||
          rect.height < 2 ||
          !element.contains(
            root.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2),
          )
        )
          continue;
        if (
          root instanceof ShadowRoot &&
          document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2) !== root.host
        )
          continue;
        matches.push(element);
      }
    }
    return matches.length > 1 ? false : matches[0];
  }
  for (const label of labels) {
    let target = find(label);
    // A follow-up may animate into view inside the same consent component.
    for (let i = 0; consent && target === undefined && i < 10; i++) {
      await new Promise((resolve) => setTimeout(resolve, 200));
      target = find(label);
    }
    if (!target) return false;
    if (labels.length > 1) consent = target.getRootNode() as ShadowRoot;
    target.click();
  }
  return true;
}

export async function prepareCookies(
  browser: ChromiumTransport,
  page: string,
  origin: string,
  actions: string[],
) {
  if (
    ![
      ["Decline optional cookies"],
      ["Decline Cookies"],
      ["Reject all"],
      ["Proceed with required cookies only"],
      ["Decline all"],
      ["Decline all", "Close"],
    ].some((plan) => JSON.stringify(plan) === JSON.stringify(actions))
  )
    return false;
  const { frameTree } = await browser.call("Page.getFrameTree", {}, page);
  const { executionContextId } = await browser.call(
    "Page.createIsolatedWorld",
    { frameId: frameTree.frame.id, worldName: "cookie-preparation" },
    page,
  );
  // Navigation destroys the isolated context and cancels any further action.
  const result = await browser.call(
    "Runtime.evaluate",
    {
      contextId: executionContextId,
      expression: `(${choose.toString()})(${JSON.stringify(origin)},${JSON.stringify(actions)})`,
      awaitPromise: true,
      returnByValue: true,
    },
    page,
  );
  return result.result?.value === true;
}
