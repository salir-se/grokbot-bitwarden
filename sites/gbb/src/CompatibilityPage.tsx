import { renderToStaticMarkup } from "react-dom/server";

import {
  checkDate,
  checked,
  type DirectoryRow,
  directoryRows,
  results,
  states,
} from "./compatibility.ts";
import { COFFEE_LABEL, COFFEE_URL, SITE_ORIGIN, SOURCE_URL } from "./content.ts";
import { siteGuides } from "./discovery.ts";

const report = SOURCE_URL + "/issues/new?template=website_compatibility.yml";
const fieldNames = { username: "Username", password: "Password", totp: "One-time code" };

function BrowserArt() {
  return (
    <svg className="art" viewBox="0 0 310 196" fill="none" aria-hidden="true">
      <g stroke="#91beff" strokeWidth="1.5">
        <circle cx="158" cy="99" r="95" opacity=".36" />
        <ellipse
          cx="153"
          cy="100"
          rx="150"
          ry="49"
          transform="rotate(-22 153 100)"
          strokeDasharray="4 6"
        />
        <path
          d="M37 33v18m-9-9h18M266 126v20m-10-10h20M244 24v10m-5-5h10"
          strokeWidth="3"
          strokeLinecap="round"
        />
      </g>
      <g transform="rotate(-5 140 95)">
        <rect x="60" y="37" width="175" height="130" rx="13" fill="#1046ad" />
        <rect x="55" y="30" width="175" height="130" rx="13" fill="#fff" />
        <path d="M55 56V43q0-13 13-13h149q13 0 13 13v13" fill="#cfdefd" />
        {[70, 80, 90].map((x) => (
          <circle key={x} cx={x} cy="43" r="3" fill="#5286ed" />
        ))}
        <g stroke="#c6d9fc" strokeWidth="2">
          <rect x="73" y="73" width="137" height="25" rx="6" />
          <rect x="73" y="107" width="137" height="25" rx="6" />
        </g>
        <path d="M86 86h60" stroke="#5487e6" strokeWidth="5" strokeLinecap="round" />
        {[87, 97, 107, 117, 127].map((x) => (
          <circle key={x} cx={x} cy="120" r="3" fill="#5487e6" />
        ))}
      </g>
      <path d="m222 136 37 37" stroke="#0a3279" strokeWidth="17" strokeLinecap="round" />
      <circle cx="200" cy="109" r="43" stroke="#0a3279" strokeWidth="8" fill="#e2efff" />
      <circle cx="200" cy="109" r="36" stroke="white" strokeWidth="3" />
      <rect x="186" y="105" width="28" height="21" rx="5" fill="#1960dd" />
      <path d="M191 106v-6a9 9 0 1 1 18 0v6" stroke="#1960dd" strokeWidth="5" />
      <path d="M200 114v4" stroke="#fff" strokeWidth="4" strokeLinecap="round" />
    </svg>
  );
}

function unknownFields(row: DirectoryRow) {
  return (
    row.state === "failed" ||
    row.state === "account" ||
    row.state === "human" ||
    row.state === "refused" ||
    row.state === "by_hand" ||
    (row.state === "missing" &&
      (row.review?.companyDomain || row.badge === "Company domain" || row.badge === "Page error"))
  );
}

function Field({ row, role }: { row: DirectoryRow; role: keyof typeof fieldNames }) {
  const available = row.selectable.includes(role);
  const blocked = row.unavailable.includes(role);
  const selectedLabel = row.step?.provider
    ? "Via " + row.step.provider
    : row.badge === "Standard browser" || row.badge === "Owner-assisted"
      ? row.badge
      : row.badge === "Background requests"
        ? "After loading"
        : row.badge === "Cookie setup"
          ? "After setup"
          : "After click";
  return (
    <span className={available ? "available" : "neutral"}>
      <span className="small-label">{fieldNames[role]} </span>
      {available
        ? row.ownerScope
          ? "One-time"
          : row.step
            ? selectedLabel
            : "Selectable"
        : blocked
          ? "Blocked"
          : unknownFields(row)
            ? "Unknown"
            : "Not detected"}
    </span>
  );
}

function checkDetails(row: DirectoryRow) {
  const conditions = row.conditions ?? [];
  if (["failed", "human", "refused"].includes(row.state) && row.code)
    return [
      "The entry page returned HTTP " + row.code + ".",
      row.denial?.note,
      "We could not check its fields.",
    ]
      .filter(Boolean)
      .join(" ");
  if (row.state === "by_hand") return;
  if (row.status === "no_listener")
    return "The test browser could not reach the field detector on this page. Field support is unknown.";
  if (row.state === "blocked") {
    if (conditions.includes("override"))
      return "A button on this page could change where or how the form submits. The extension withheld access.";
    if (conditions.includes("non_post"))
      return "The extension could not confirm a supported sign-in form. Without a safe submission method, named controls can put credentials in the URL.";
    if (conditions.includes("not_hit") || conditions.includes("aria_hidden"))
      return "The page had covered or hidden controls. If a dialog is open, close it and check again.";
  }
  if (row.state === "missing") {
    if (conditions.includes("text_control"))
      return "The page showed a text field without enough evidence that it was for signing in.";
    if (conditions.includes("embedded_panel"))
      return "The page contained an embedded panel. This check covered only the outer page.";
    return "No login fields appeared in the main page during the check. Later steps may show additional fields.";
  }
}

function Entry({ row }: { row: DirectoryRow }) {
  const { site, host, state } = row;
  const { badge, review } = row;
  const badges: string[] = badge ? [badge] : [];
  if (review?.companyDomain) badges.push("Company domain");
  if (state === "account") badges.push("Account required");
  if (row.code && !row.step && state !== "by_hand") badges.push("HTTP " + row.code);
  if (row.denial) badges.push(row.denial.badge);
  if (row.ownerScope) badges.push("Owner approval");
  if (review?.background && badge !== "Background requests") badges.push("Background requests");
  const explanation =
    review?.note ??
    checkDetails(row) ??
    {
      verified: "We confirmed a signed-in session with standard setup for the client listed below.",
      selectable:
        "The extension could select the indicated fields. We did not enter credentials or test a complete sign-in.",
      blocked:
        "The extension recognized fields but withheld access. A covered field or a form that could put credentials in the URL can cause this.",
      account:
        "This sign-in needs a real organization account before any login field appears. The public check skipped it.",
      human:
        "The site asked for a person before showing a sign-in form. Complete the check yourself in the hosted browser, then ask Grok Bot to look again.",
      refused:
        "The site turned the test browser away before showing a sign-in form. Its compatibility is still unknown.",
      by_hand:
        "This website asks automated tools to stay away from its sign-in page, so our tests do not open it. A person has not yet checked its fields.",
      missing:
        "The extension found no usable login fields on the first page. Other steps may appear after you interact with the site.",
      failed: "We could not assess this sign-in page. Its compatibility is still unknown.",
    }[state];
  return (
    <details
      data-site={site + " " + host}
      data-state={state}
      data-badge={badges.length ? badges.join(" ") : undefined}
    >
      <summary className="columns">
        <span className="site">
          <span className={"initial tone-" + (site.charCodeAt(0) % 6)} aria-hidden="true">
            {site[0]?.toUpperCase()}
          </span>
          <span>
            <strong>{site}</strong>
            <a
              className="host entry-link"
              href={row.url}
              target="_blank"
              rel="noopener noreferrer"
              aria-label={"Open the tested " + site + " page in a new tab"}
            >
              {host} <span aria-hidden="true">↗</span>
            </a>
            {badges.map((text) => (
              <span key={text} className="step-badge">
                {text}
              </span>
            ))}
          </span>
        </span>
        <span className="result">
          <span className={"status " + state}>{results[state]}</span>
          {row.verified.map((proof) => (
            <span className="host" key={proof.issue}>
              {proof.client}
            </span>
          ))}
        </span>
        <Field row={row} role="username" />
        <Field row={row} role="password" />
        <time dateTime={checked}>{checkDate}</time>
        <svg
          className="arrow"
          width="18"
          height="18"
          viewBox="0 0 20 20"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          aria-hidden="true"
        >
          <path d="m5 7 5 5 5-5" />
        </svg>
      </summary>
      <div className="detail">
        <time dateTime={checked}>Checked {checkDate}</time>
        {row.ownerScope === "owner_clickup" && (
          <p>
            ClickUp loads assets from a different host. The extension requires a Bitwarden login for
            https://app.clickup.com and your approval for each fill. It guards the form against
            native navigation and does not submit. Site scripts can read the fields.
          </p>
        )}
        {row.ownerScope === "owner_get" && (
          <p>
            Each username fill needs your approval, even with an active allowance. Continuing on
            this GET form can put your username or email in the URL, browser history and server
            logs. The extension leaves submission to you.
          </p>
        )}
        {review &&
          (review.actions ||
            review.background ||
            badge === "Standard browser" ||
            badge === "Owner-assisted") && (
            <div className="tested-steps">
              <strong>
                {badge === "Standard browser"
                  ? "Standard browser comparison"
                  : badge === "Owner-assisted"
                    ? "Owner-assisted check"
                    : review.background
                      ? "Isolated browser comparison"
                      : badge === "Cookie setup"
                        ? "Test environment preparation"
                        : "Sign-in steps"}
              </strong>
              <ol>
                <li>First screen · {results[review.initial]}</li>
                {review.background && (
                  <li>
                    Reload in a fresh test browser with background HTTPS requests enabled. Form
                    submissions stay blocked.
                  </li>
                )}
                {badge === "Standard browser" && (
                  <li>
                    Reload in a fresh, ordinary browser window with normal page requests. Nothing is
                    typed or submitted.
                  </li>
                )}
                {badge === "Owner-assisted" && (
                  <li>
                    A person completes the site’s own check in a visible browser window. No account
                    details are entered.
                  </li>
                )}
                {review.actions?.map((action) => (
                  <li key={action}>
                    Choose <strong>{action}</strong>
                  </li>
                ))}
                <li>Check the fields again.</li>
              </ol>
              {badge === "Cookie setup" && (
                <p>
                  These were the choices in a fresh test browser. You control cookies in your
                  browser.
                </p>
              )}
            </div>
          )}
        <p>
          {explanation}{" "}
          {site === "Pinterest" && "Results varied across visits. Some pages blocked both fields."}
        </p>
        {row.verified.map((proof) => (
          <p key={proof.issue}>
            <a href={SOURCE_URL + "/issues/" + proof.issue}>{proof.client} · View verification</a>
          </p>
        ))}
        <p>
          One-time code: <Field row={row} role="totp" /> · Passkey hint:{" "}
          {row.passkey ? "Present" : unknownFields(row) ? "Unknown" : "Not detected"}
        </p>
        <a href={report}>Report a change on GitHub ↗</a>
      </div>
    </details>
  );
}

export function compatibilityMarkup(staging: boolean, version: string) {
  const rows = directoryRows();
  const total = rows.filter((row) => row.selectable.length).length;
  const manual = rows.filter((row) => row.ownerScope === "owner_get").length;
  const manualLogin = rows.filter((row) => row.ownerScope === "owner_clickup").length;
  const firstScreen = rows.filter(
    (row) => row.selectable.length && !row.step && !row.ownerScope,
  ).length;
  const prepared = rows.filter((row) => row.step && row.badge === "Cookie setup").length;
  const choices = rows.filter((row) => row.step && row.badge === "Behind Extra Click");
  const providers = rows.filter((row) => row.step?.provider).length;
  const combined = choices.filter((row) => row.step?.background).length;
  const afterClick = choices.length - combined;
  const loaded = rows.filter((row) => row.step && row.badge === "Background requests").length;
  const verified = rows.filter((row) => row.state === "verified").length;
  const standard = rows.filter((row) => row.step && row.badge === "Standard browser").length;
  const assisted = rows.filter((row) => row.step && row.badge === "Owner-assisted").length;
  const account = rows.filter((row) => row.state === "account").length;
  const human = rows.filter((row) => row.state === "human").length;
  const byHand = rows.filter((row) => row.state === "by_hand").length;
  const refused = rows.filter((row) => row.state === "refused").length;
  return renderToStaticMarkup(
    <>
      <a className="skip" href="#results">
        Skip to websites
      </a>
      <header>
        <nav className="wrap">
          <a className="brand" href="/">
            <img src="/gbb-icon.svg" width="35" height="35" alt="" />
            Grok Bot <span>/</span> Bitwarden
          </a>
          <a className="setup" href="/#grok-bot">
            Setup guide
          </a>
          <a className="report" href={report}>
            Report a site <span aria-hidden="true">↗</span>
          </a>
        </nav>
        <div className="hero wrap">
          <div>
            <p className="eyebrow">Chrome extension · {rows.length} sites checked</p>
            <h1>Website compatibility</h1>
            <p>
              Find out which sign-in fields the extension can select in your MCP client’s hosted
              browser.
            </p>
            <a href="#requirements">What does my MCP client need?</a>
          </div>
          <BrowserArt />
        </div>
      </header>
      <main className="wrap" id="results">
        <div className="note">
          <span className="info" aria-hidden="true">
            i
          </span>
          <div>
            <strong>
              {verified
                ? verified + " sites with verified sign-in"
                : "No public sign-in has been verified yet"}
              .
            </strong>{" "}
            {verified
              ? "Check the client listed under each verified result."
              : `The extension could select fields in the sign-in flow for ${total} of ${rows.length} sites. ${firstScreen} immediately` +
                (afterClick ? ` · ${afterClick} after a sign-in choice` : "") +
                (providers ? ` · ${providers} via an external provider` : "") +
                (loaded ? ` · ${loaded} with background requests alone` : "") +
                (combined
                  ? ` · ${combined} with both background requests and a sign-in choice`
                  : "") +
                (prepared ? ` · ${prepared} after cookie setup` : "") +
                (manual ? ` · ${manual} with one-time username approval` : "") +
                (manualLogin ? ` · ${manualLogin} with one-time login approval` : "") +
                (standard ? ` · ${standard} in a standard browser window` : "") +
                (assisted ? ` · ${assisted} after a person passed the site’s check` : "") +
                (account ? ` · ${account} need a real account and were not tested` : "") +
                (human ? ` · ${human} need a person to pass a check` : "") +
                (refused ? ` · ${refused} refused the test browser` : "") +
                (byHand ? ` · ${byHand} ${byHand === 1 ? "is" : "are"} checked only by hand` : "") +
                ". We checked without entering credentials."}{" "}
            {staging ? "Staging preview only." : "Website autofill is unavailable in this build."}
          </div>
        </div>
        <div id="filters" hidden>
          <div className="tools">
            <label className="search">
              <svg
                width="20"
                height="20"
                viewBox="0 0 20 20"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                aria-hidden="true"
              >
                <circle cx="8" cy="8" r="6" />
                <path d="m13 13 5 5" />
              </svg>
              <input
                type="search"
                placeholder="Search by site, domain or badge"
                aria-label="Search by site, domain or badge"
                autoComplete="off"
                spellCheck={false}
              />
            </label>
            <span id="result-count" role="status" />
          </div>
          <div className="filters" role="group" aria-label="Filter by result">
            <button data-filter="all">
              All sites <span>{rows.length}</span>
            </button>
            {states.map((state) => (
              <button key={state} data-filter={state}>
                {results[state]} <span>{rows.filter((row) => row.state === state).length}</span>
              </button>
            ))}
          </div>
        </div>
        <div id="directory">
          <div className="columns headings" aria-hidden="true">
            <span>Website</span>
            <span>Result</span>
            <span>Username</span>
            <span>Password</span>
            <span>Last checked</span>
          </div>
          {rows.map((row) => (
            <Entry key={row.host} row={row} />
          ))}
        </div>
        <div id="no-results" hidden>
          <h2 id="empty-message">No matching sites</h2>
          <p>We reserve verified sign-in for a confirmed session without site-specific setup.</p>
          <button id="clear-filters">Show all sites</button> <a href={report}>Suggest a site ↗</a>
        </div>
        <section id="requirements">
          <h2>Can I use my MCP client?</h2>
          <p>
            Your AI tool needs to connect to the MCP server, call its browser tools and control a
            hosted Chrome browser that allows the extension to be installed and paired. You still
            approve access from your own device.
          </p>
          <p>
            The setup guide uses Grok Bot. Other MCP clients may work if they meet these
            requirements. We haven’t tested DOT’s. Website checks don’t certify any particular
            client.
          </p>
          {staging && (
            <>
              <h2>Explore individual sign-in flows</h2>
              <p>
                {Object.entries(siteGuides).map(([path, name]) => (
                  <span key={path}>
                    <a href={path}>{name}</a> ·{" "}
                  </span>
                ))}
                <a href="/methodology">Testing method</a>
              </p>
            </>
          )}
          <h2>What counts as verified?</h2>
          <p>
            We confirm that a session is signed in after standard setup, without extra rules for
            that website. Select a domain to open the tested page or expand a row to see details. A
            passkey hint only describes the page. You handle passkeys yourself.
          </p>
          <p>
            Missing a website or seeing different results?{" "}
            <a href={report}>Report a site on GitHub ↗</a>. Include only its public domain and
            software versions. Never share credentials, private links, logs or screenshots.
          </p>
        </section>
      </main>
      <footer className="wrap">
        <a href={SITE_ORIGIN}>Grok Bot / Bitwarden</a>
        <span>{version}</span>
        <a className="coffee-button" href={COFFEE_URL} rel="noreferrer noopener">
          {COFFEE_LABEL}
        </a>
      </footer>
    </>,
  );
}
