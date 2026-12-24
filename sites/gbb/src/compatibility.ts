import { manualFillScope } from "../../../packages/common/src/owner-consent.ts";
import survey from "../compatibility.json";
import { closedToAutomation } from "./closed-sites.ts";

// Only add after a maintainer checks the signed-in application state on the
// public site. Never populate this from the discovery probe or issue forms.
interface SessionEvidence {
  host: string;
  checked: string;
  client: string;
  issue: number;
  sessionConfirmed: boolean;
  noSiteSetup: boolean;
}
const reviewedSessions: SessionEvidence[] = [];

// Reviewed browser observations. The importer and public reports cannot
// add steps or roles. A nonempty role list needs two fresh follow-up checks.
interface Review {
  site: string;
  url: string;
  initial: "blocked" | "missing" | "selectable" | "failed";
  badge:
    | "Alternate destination"
    | "Prepared browser"
    | "Provider choice"
    | "Cookie setup"
    | "Behind Extra Click"
    | "Human check"
    | "Company domain"
    | "Embedded sign-in"
    | "Page error"
    | "Background requests"
    | "Standard browser"
    | "Owner-assisted";
  // Only for a visible window: the HTTP status the restricted test browser received.
  code?: number;
  provider?: "GitHub";
  background?: true;
  blocked?: ("username" | "password")[];
  passkey?: true;
  actions?: string[];
  roles?: ("username" | "password")[];
  companyDomain?: true;
  // The public entry has no credential field until the owner supplies their own
  // organization. Set it aside. Never credit a role or guess a tenant.
  account?: true;
  note: string;
}
// Re-reviewed against the latest entry screens. Dates for earlier follow-ups appear in the notes.
const reviewDate = "2026-12-17";
// Follow-ups in a visible window. They explain a refusal seen only by the restricted test browser.
const visibleWindow: readonly string[] = ["Standard browser", "Owner-assisted"];
const reviews: Review[] = [
  {
    site: "Facebook",
    url: "https://www.facebook.com/login/",
    initial: "blocked",
    badge: "Cookie setup",
    actions: ["Decline optional cookies"],
    roles: ["username", "password"],
    note: "After the cookie dialog closed, both sign-in fields were selectable.",
  },
  {
    site: "DigitalOcean",
    url: "https://cloud.digitalocean.com/login",
    initial: "blocked",
    badge: "Cookie setup",
    actions: ["Decline all", "Close"],
    roles: ["username", "password"],
    note: "Both the email and password fields became selectable after closing the cookie preferences and confirmation dialogs.",
  },
  {
    site: "Ubuntu One",
    url: "https://login.ubuntu.com/",
    initial: "selectable",
    badge: "Alternate destination",
    note: "Email and password were selectable. After autofill, use Log In. The extension blocks the password recovery button from submitting the filled form. Reload the page before using recovery. We did not enter credentials or submit this page.",
  },
  {
    site: "Red Hat",
    url: "https://sso.redhat.com/",
    initial: "blocked",
    badge: "Cookie setup",
    actions: ["Proceed with required cookies only"],
    roles: ["username"],
    note: "After the cookie dialog closed, the required Red Hat login field was selectable. Later steps were not tested.",
  },
  {
    site: "Zoom",
    url: "https://zoom.us/signin",
    initial: "selectable",
    badge: "Cookie setup",
    actions: ["Decline Cookies"],
    note: "The account field was selectable before and after the cookie choice. The password step was not tested.",
  },
  {
    site: "Stripe",
    url: "https://dashboard.stripe.com/login",
    initial: "selectable",
    badge: "Cookie setup",
    actions: ["Reject all"],
    note: "Both fields were selectable before and after the cookie choice. The remember-me setting was unchanged.",
  },
  {
    site: "LINE",
    url: "https://store.line.me/",
    initial: "missing",
    badge: "Behind Extra Click",
    actions: ["Log in"],
    roles: ["username", "password"],
    note: "Follow-up on 16 Dec 2026. Opening the sign-in page revealed both fields.",
  },
  {
    site: "AWS",
    url: "https://console.aws.amazon.com/",
    initial: "selectable",
    badge: "Behind Extra Click",
    note: "Follow-up on 16 Dec 2026. The IAM username and password were selectable on the first screen. Account ID or alias stays manual. The separate “Sign in using root user email” choice needs another click and was not rechecked.",
  },
  {
    site: "JetBrains",
    url: "https://account.jetbrains.com/login",
    initial: "missing",
    badge: "Behind Extra Click",
    actions: ["Continue with email"],
    background: true,
    roles: ["username"],
    note: "Follow-up on 16 Dec 2026. The restricted browser stayed on the sign-in choices. With background requests enabled, Continue with email revealed a selectable email field. Later steps were not tested.",
  },
  {
    site: "Okta Developer",
    url: "https://developer.okta.com/login/",
    initial: "missing",
    badge: "Behind Extra Click",
    companyDomain: true,
    account: true,
    actions: ["Sign In With Email"],
    note: "Testing this sign-in needs a real organization account, so the public check skipped it. Sign In With Email leads to an organization URL prompt. In the receiver popup, enter your organization website from Bitwarden and choose Open sign-in in a new tab. Your saved login must match the exact host and port. The public check stopped at the prompt.",
  },
  {
    site: "Apple",
    url: "https://account.apple.com/sign-in",
    initial: "selectable",
    badge: "Embedded sign-in",
    note: "The embedded Email or Phone Number field was selectable as a username. Your saved Bitwarden login must match both account.apple.com and idmsa.apple.com. The password step was not tested.",
  },
  {
    site: "OneLogin",
    url: "https://app.onelogin.com/login",
    initial: "missing",
    badge: "Company domain",
    account: true,
    note: "Testing this sign-in needs a real organization account, so the public check skipped it. This page needs your company domain. In the receiver popup, enter your organization website from Bitwarden and choose Open sign-in in a new tab. Your saved login must match the exact host and port. The public check stopped at the prompt.",
  },
  {
    site: "Mozilla",
    url: "https://accounts.firefox.com/",
    initial: "missing",
    badge: "Human check",
    note: "The browser showed an image verification task. The test stopped before a login field appeared.",
  },
  {
    site: "Reddit",
    url: "https://www.reddit.com/login/",
    initial: "missing",
    badge: "Standard browser",
    passkey: true,
    roles: ["username", "password"],
    note: "The restricted test browser met a verification challenge. On 21 December, an ordinary browser window showed the login form without one. Its 65 small components exceeded our scan limit. With the limit raised, the username and password fields were selectable. Reddit asks automated tools to stay away, so we now check it by hand only. We stopped before entering anything.",
  },
  {
    site: "Fastmail",
    url: "https://app.fastmail.com/login/",
    initial: "missing",
    badge: "Background requests",
    background: true,
    roles: ["username"],
    blocked: ["password"],
    passkey: true,
    note: "Follow-up on 16 Dec 2026. The restricted browser could not connect. With background requests enabled, the username became selectable. The password was hidden from accessibility tools and stayed blocked.",
  },
  {
    site: "Nintendo",
    url: "https://accounts.nintendo.com/login",
    initial: "missing",
    badge: "Standard browser",
    roles: ["username", "password"],
    note: "The restricted test browser showed an error page before any fields appeared. In an ordinary browser window with normal page requests, checked twice in fresh signed-out profiles, the username and password fields were selectable. We stopped before entering anything.",
  },
  {
    site: "Netlify",
    url: "https://app.netlify.com/login",
    initial: "missing",
    badge: "Behind Extra Click",
    actions: ["Log in with email"],
    roles: ["username", "password"],
    note: "The email choice revealed selectable email and password fields.",
  },
  {
    site: "Railway",
    url: "https://railway.com/login",
    initial: "missing",
    badge: "Behind Extra Click",
    actions: ["Log in using email"],
    roles: ["username"],
    note: "The email choice revealed a selectable email field.",
  },
  {
    site: "Heroku",
    url: "https://id.heroku.com/login",
    initial: "blocked",
    badge: "Cookie setup",
    actions: ["Cookie Consent Manager.", "Save Settings"],
    roles: ["username", "password"],
    note: "We confirmed all six optional choices were off before saving. Both login fields became selectable.",
  },
  {
    site: "Aiven",
    url: "https://console.aiven.io/login",
    initial: "blocked",
    badge: "Cookie setup",
    actions: ["Customize settings", "Allow necessary"],
    roles: ["username"],
    note: "Allowing only necessary cookies revealed a selectable email field.",
  },
  {
    site: "CircleCI",
    url: "https://app.circleci.com/login",
    initial: "missing",
    badge: "Behind Extra Click",
    actions: ["Decline all cookies", "Log in with email"],
    roles: ["username"],
    note: "The email choice opened auth.circleci.com. The email field was selectable. We left the human check untouched.",
  },
  {
    site: "Buildkite",
    url: "https://buildkite.com/login",
    initial: "selectable",
    badge: "Human check",
    note: "Both fields were selectable. A verification widget was also visible. We did not interact with it or try to sign in.",
  },
  {
    site: "Travis CI",
    url: "https://app.travis-ci.com/signin",
    initial: "missing",
    badge: "Provider choice",
    provider: "GitHub",
    actions: ["Decline optional cookies", "Sign in with GitHub"],
    roles: ["username", "password"],
    note: "GitHub hosts both fields at github.com. Use a Bitwarden login for GitHub. Some visits timed out before we could confirm the redirect. We stopped before entering credentials or granting Travis CI access.",
  },
  {
    site: "BrowserStack",
    url: "https://www.browserstack.com/users/sign_in",
    initial: "missing",
    badge: "Standard browser",
    roles: ["username", "password"],
    note: "The restricted test browser stopped at a browser verification screen. In an ordinary browser window with normal page requests, checked twice in fresh signed-out profiles, the username and password fields were selectable. We stopped before entering anything.",
  },
  {
    site: "Snyk",
    url: "https://app.snyk.io/login",
    initial: "missing",
    badge: "Behind Extra Click",
    actions: ["Log in with your company SSO"],
    roles: ["username"],
    note: "The company SSO choice opened a selectable company email field on Snyk. We stopped before entering an address or following a provider link.",
  },
  {
    site: "HCP Terraform",
    url: "https://app.terraform.io/login",
    initial: "failed",
    badge: "Prepared browser",
    roles: ["username"],
    note: "Standard check failed during the automatic session check. After allowing that check once in a signed-out browser, we could select Email or Username.",
  },
  {
    site: "Hetzner Cloud",
    url: "https://console.hetzner.com/",
    initial: "failed",
    badge: "Human check",
    note: "Hetzner runs an automatic “Security check” before sign-in. The restricted test browser blocks its request. On 21 December, an ordinary browser window completed it, but the check started again each time, with and without our extension. We could not assess the login fields.",
  },
  {
    site: "Maven Central",
    url: "https://central.sonatype.com/",
    initial: "missing",
    badge: "Behind Extra Click",
    actions: ["Reject Non-Essential", "Sign In"],
    roles: ["username"],
    note: "Sign In opened identity.sonatype.com with a selectable username or email field. The initial text box searches for packages.",
  },
  {
    site: "Cursor",
    url: "https://cursor.com/login",
    initial: "missing",
    badge: "Behind Extra Click",
    actions: ["Login with email"],
    roles: ["username"],
    note: "The Cursor link opened a SpaceXSI page branded Grok Build. The email choice revealed a selectable email field. Check the destination before continuing. Later steps were not tested.",
  },
  {
    site: "Perplexity",
    url: "https://www.perplexity.ai/",
    initial: "missing",
    badge: "Behind Extra Click",
    actions: ["Sign in"],
    roles: ["username"],
    note: "Sign in opened a dialog with sign-up wording and a selectable email field. We did not test how it handles existing accounts.",
  },
  {
    site: "Linear",
    url: "https://linear.app/login",
    initial: "missing",
    badge: "Behind Extra Click",
    actions: ["Continue with email"],
    roles: ["username"],
    note: "The email choice revealed a selectable email field.",
  },
  {
    site: "Airtable",
    url: "https://airtable.com/login",
    initial: "failed",
    badge: "Standard browser",
    code: 403,
    roles: ["username"],
    note: "The restricted test browser was refused before any sign-in form appeared. In an ordinary browser window with normal page requests, checked twice in fresh signed-out profiles, the account field was selectable. We stopped before entering anything, so later steps were not tested.",
  },
  {
    site: "Cloudflare",
    url: "https://dash.cloudflare.com/login",
    initial: "failed",
    badge: "Standard browser",
    code: 403,
    roles: ["username", "password"],
    note: "The restricted test browser was refused before any sign-in form appeared. In an ordinary browser window with normal page requests, checked twice in fresh signed-out profiles, the username and password fields were selectable. We stopped before entering anything.",
  },
  {
    site: "Hugging Face",
    url: "https://huggingface.co/login",
    initial: "failed",
    badge: "Standard browser",
    code: 403,
    roles: ["username", "password"],
    note: "The restricted test browser was refused before any sign-in form appeared. In an ordinary browser window with normal page requests, checked twice in fresh signed-out profiles, the username and password fields were selectable. We stopped before entering anything.",
  },
  {
    site: "npm",
    url: "https://www.npmjs.com/login",
    initial: "failed",
    badge: "Standard browser",
    code: 403,
    roles: ["username", "password"],
    note: "The restricted test browser was refused before any sign-in form appeared. In an ordinary browser window with normal page requests, checked twice in fresh signed-out profiles, the username and password fields were selectable. We stopped before entering anything.",
  },
  {
    site: "OpenAI",
    url: "https://platform.openai.com/login",
    initial: "failed",
    badge: "Standard browser",
    code: 403,
    roles: ["username"],
    note: "The restricted test browser was refused before any sign-in form appeared. In an ordinary browser window with normal page requests, checked twice in fresh signed-out profiles, the account field was selectable. We stopped before entering anything, so later steps were not tested.",
  },
  {
    site: "Postman",
    url: "https://identity.getpostman.com/login",
    initial: "failed",
    badge: "Standard browser",
    code: 403,
    roles: ["username", "password"],
    note: "The restricted test browser was refused before any sign-in form appeared. In an ordinary browser window with normal page requests, checked twice in fresh signed-out profiles, the username and password fields were selectable. We stopped before entering anything.",
  },
  {
    site: "WordPress.com",
    url: "https://wordpress.com/log-in",
    initial: "failed",
    badge: "Standard browser",
    code: 403,
    roles: ["username"],
    note: "The restricted test browser was refused before any sign-in form appeared. In an ordinary browser window with normal page requests, checked twice in fresh signed-out profiles, the account field was selectable. We stopped before entering anything, so later steps were not tested.",
  },
  {
    site: "X",
    url: "https://x.com/i/flow/login",
    initial: "failed",
    badge: "Standard browser",
    code: 403,
    roles: ["username"],
    note: "The restricted test browser was refused before any sign-in form appeared. In an ordinary browser window with normal page requests, checked twice in fresh signed-out profiles, the account field was selectable. We stopped before entering anything, so later steps were not tested.",
  },
  {
    site: "Canva",
    url: "https://www.canva.com/login/",
    initial: "failed",
    badge: "Standard browser",
    code: 403,
    actions: ["Reject all cookies", "Continue with email"],
    roles: ["username"],
    note: "The restricted test browser was refused before any sign-in form appeared. In an ordinary browser window with normal page requests, checked twice in fresh signed-out profiles, and after rejecting optional cookies and choosing Continue with email, the email field was selectable. We stopped before entering anything, so later steps were not tested.",
  },
  {
    site: "Vultr",
    url: "https://my.vultr.com/",
    initial: "failed",
    badge: "Standard browser",
    code: 403,
    actions: ["Reject All", "Confirm"],
    roles: ["username", "password"],
    note: "The restricted test browser was refused before any sign-in form appeared. In an ordinary browser window with normal page requests, checked twice in fresh signed-out profiles, and after rejecting optional cookies and confirming that choice, the username and password fields were selectable. We stopped before entering anything.",
  },
];

export const results = {
  verified: "Verified sign-in",
  selectable: "Fields selectable",
  blocked: "Fields blocked",
  account: "Account required",
  human: "Human check required",
  refused: "Refused test browser",
  by_hand: "Checked by hand only",
  missing: "No fields found",
  failed: "Check failed",
};
export const states = Object.keys(results) as (keyof typeof results)[];
export const checked = survey.checked;
export const checkDate = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "UTC",
}).format(new Date(checked));

interface CheckedPage {
  site: string;
  host: string;
  url: string;
  status: string;
  code?: number;
  conditions?: string[];
  hints?: string[];
  unavailable?: string[];
}

// A screenshot describes where the check stopped. It never grants a field role.
const denialScreens = [
  [
    "GitLab",
    "https://gitlab.com/users/sign_in",
    "Verification",
    "human",
    "A Cloudflare security verification page appeared before sign-in. We stopped there.",
  ],
  [
    "PayPal",
    "https://www.paypal.com/signin",
    "Verification",
    "human",
    "The first capture was blank. On 21 December, an ordinary browser window showed a “Confirm you’re human” slider. We stopped there.",
  ],
  [
    "Etsy",
    "https://www.etsy.com/signin",
    "Access restricted",
    "refused",
    "The first capture was blank. On 21 December, an ordinary browser window showed “Access is temporarily restricted” and mentioned possible automated activity on the network.",
  ],
] as const;

function reviewedDenial(page: CheckedPage, date: string) {
  if (date !== reviewDate || page.status !== "http_error" || page.code !== 403) return;
  const screen = denialScreens.find(
    ([site, url]) => site === page.site && url === page.url && new URL(url).hostname === page.host,
  );
  if (!screen) return;
  const [, , badge, state, note] = screen;
  return { badge, state, note };
}

export function directoryRows(
  proofs = reviewedSessions,
  pages: CheckedPage[] = survey.pages,
  surveyDate = checked,
  records = reviews,
) {
  return pages
    .map((page) => {
      const observed = page.status === "observed";
      const hints = page.hints ?? [];
      const initialBlocked = page.unavailable ?? [];
      const firstRoles = hints.filter((role) => role !== "webauthn");
      // A prepared review only explains a matching navigation failure. Never
      // carry it over to HTTP errors, another host, a new date or a working page.
      const initial = observed
        ? firstRoles.length
          ? "selectable"
          : initialBlocked.length
            ? "blocked"
            : "missing"
        : page.status === "no_listener" &&
            page.code === undefined &&
            !hints.length &&
            !initialBlocked.length
          ? "failed"
          : undefined;
      const review =
        initial && surveyDate === reviewDate
          ? records.find(
              (record) =>
                record.site === page.site &&
                record.url === page.url &&
                new URL(record.url).hostname === page.host &&
                record.code === undefined &&
                record.initial === initial,
            )
          : // An ordinary browser comparison explains only the exact refusal it was reviewed for.
            surveyDate === reviewDate &&
              page.status === "http_error" &&
              page.code !== undefined &&
              !hints.length &&
              !initialBlocked.length
            ? records.find(
                (record) =>
                  visibleWindow.includes(record.badge) &&
                  record.initial === "failed" &&
                  record.code === page.code &&
                  record.site === page.site &&
                  record.url === page.url &&
                  new URL(record.url).hostname === page.host,
              )
            : undefined;
      const unavailable = review?.blocked ?? initialBlocked;
      const step =
        (observed ||
          review?.badge === "Prepared browser" ||
          visibleWindow.includes(review?.badge ?? "")) &&
        !firstRoles.length &&
        review?.roles?.length
          ? review
          : undefined;
      const selectable = step?.roles ? [...step.roles] : firstRoles;
      const ownerScope = manualFillScope(
        "https://" + page.host,
        (selectable.includes("username") ? 1 : 0) |
          (selectable.includes("password") ? 2 : 0) |
          (selectable.includes("totp") ? 4 : 0),
      );
      const verified = proofs.filter(
        (record) =>
          observed &&
          !ownerScope &&
          firstRoles.length > 0 &&
          record.host === page.host &&
          record.checked === surveyDate &&
          record.client.trim() &&
          record.sessionConfirmed === true &&
          record.noSiteSetup === true &&
          Number.isSafeInteger(record.issue) &&
          record.issue > 0,
      );
      const denial = reviewedDenial(page, surveyDate);
      const stopped =
        (closedToAutomation(page.site) ? "by_hand" : denial?.state) ??
        (review?.badge === "Human check" || (observed && page.conditions?.includes("human_check"))
          ? "human"
          : undefined);
      const state: keyof typeof results =
        !observed && !step
          ? (stopped ?? "failed")
          : verified.length
            ? "verified"
            : selectable.length
              ? "selectable"
              : unavailable.length
                ? "blocked"
                : review?.account
                  ? "account"
                  : (stopped ?? "missing");
      return {
        ...page,
        denial,
        state,
        review,
        badge: review?.badge,
        step,
        ownerScope,
        verified,
        selectable,
        unavailable,
        passkey: review?.passkey ?? hints.includes("webauthn"),
      };
    })
    .sort(
      (a, b) =>
        states.indexOf(a.state) - states.indexOf(b.state) ||
        b.selectable.length - a.selectable.length ||
        a.site.localeCompare(b.site, "en"),
    );
}

export type DirectoryRow = ReturnType<typeof directoryRows>[number];
