/// <reference lib="dom" />

/** Public page facts used to recognize a reviewed bot check. Nothing here is a value or label. */
export interface PageSigns {
  readonly host: string;
  readonly path: string;
  readonly scripts: readonly string[];
  readonly panels: readonly {
    readonly url: string;
    readonly width: number;
    readonly height: number;
  }[];
  readonly textInput: boolean;
}

const SECURITY_PANELS = ["geo.captcha-delivery.com", "geo.ddc.paypal.com"];
const RECAPTCHA = ["www.google.com", "www.recaptcha.net"];

function address(raw: string): URL | null {
  return URL.canParse(raw) ? new URL(raw) : null;
}

/**
 * Reviewed signs of a page that needs a person before sign-in can start. A match only tells the
 * agent to involve the owner. It grants nothing, and an unknown check stays an ordinary empty page.
 */
export function isHumanCheck(page: PageSigns): boolean {
  // Hetzner's own check runs on a reserved path.
  if (/(^|\.)hetzner\.com$/.test(page.host) && page.path.startsWith("/_ray/")) return true;

  // Cloudflare and Fastly serve the page itself. Their passive scripts use other paths.
  for (const script of page.scripts.map(address))
    if (
      script?.host === page.host &&
      (/^\/cdn-cgi\/challenge-platform\/.*\/orchestrate\/chl_page\//.test(script.pathname) ||
        /^\/_fs-ch-[^/]+\//.test(script.pathname))
    )
      return true;

  for (const { url, width, height } of page.panels) {
    const panel = address(url);
    if (!panel || width < 140 || height < 60) continue;
    if (SECURITY_PANELS.includes(panel.host)) return true;
    // A checkbox beside a text field belongs to an ordinary form.
    if (
      !page.textInput &&
      RECAPTCHA.includes(panel.host) &&
      /^\/recaptcha\/(api2|enterprise)\/anchor$/.test(panel.pathname) &&
      panel.searchParams.get("size") !== "invisible"
    )
      return true;
  }
  return false;
}

export function humanCheck(page: Document): boolean {
  const rendered = (element: Element) =>
    element.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true });
  return isHumanCheck({
    host: page.location.host,
    path: page.location.pathname,
    scripts: Array.from(page.scripts, (script) => script.src),
    panels: Array.from(page.querySelectorAll("iframe"))
      .filter(rendered)
      .map((frame) => {
        const { width, height } = frame.getBoundingClientRect();
        return { url: frame.src, width, height };
      }),
    textInput: Array.from(page.querySelectorAll("input")).some(
      (input) => ["text", "email", "password", "tel"].includes(input.type) && rendered(input),
    ),
  });
}
