import { renderToStaticMarkup } from "react-dom/server";

import { pageFontCss } from "../../../packages/mcp-plugin/src/page-fonts.ts";
import { checked, directoryRows, results } from "./compatibility.ts";
import {
  COFFEE_LABEL,
  COFFEE_URL,
  MCP_URL,
  SITE_ORIGIN,
  SOURCE_URL,
  STAGING_FAQ,
  WEB_STORE_URL,
} from "./content.ts";
import { guideDate, guideTitles, siteGuides } from "./discovery.ts";

import styles from "./guides.css" with { type: "text" };

type Section = [string, string];
type Article = { summary: string; sections: Section[]; related: (keyof typeof guideTitles)[] };

const articles: Record<keyof typeof guideTitles, Article> = {
  "/grok-bot-bitwarden": {
    summary:
      "You can approve a website login on your phone while Grok Bot works in a separate Chrome browser. Your access page selects the Bitwarden login and the receiver enters the approved fields.",
    sections: [
      [
        "What do I need?",
        "Use a Bitwarden account supported by the access page, a browser you trust on your own device, and a dedicated Chrome profile that Grok Bot can control. Check that the profile permits extensions before you unlock anything.",
      ],
      [
        "Which device does what?",
        "On your device, open the check-in, unlock Bitwarden and review the destination. In Grok Bot’s browser, the receiver identifies fields and fills the approved ones. The MCP connection carries requests and status. Grok Bot never needs your master password in chat.",
      ],
      [
        "Try a low-risk account first",
        "Ask Grok Bot to open the website and stop before submitting. Choose Ask me every time. Compare the exact site on your phone with the page you requested. After the fill, decide whether to continue and check the account shown by the site.",
      ],
      [
        "When should I avoid a fill?",
        "Decline the request if the host is unfamiliar or if you cannot trust the browser operator. Once a field is filled, scripts on the destination and software controlling the browser may read its contents.",
      ],
    ],
    related: ["/setup", "/security", "/how-it-works"],
  },
  "/bitwarden-mcp": {
    summary:
      "The remote Model Context Protocol connector at " +
      MCP_URL +
      " lets Grok Bot request an approved browser fill and check its outcome. Vault unlock stays on the owner’s access page.",
    sections: [
      [
        "Connect the staging server",
        "In Grok Bot, add a custom Remote HTTPS connector using the address above. Leave connector authentication empty for this staging profile. Pairing still requires the owner’s confirmation. Check that the connector lists bitwarden_browser_pair and bitwarden_browser_fill.",
      ],
      [
        "Start one operation",
        "Call bitwarden_browser_fields for the active HTTPS origin. Use bitwarden_browser_accounts if the active owner needs to distinguish logins. Start bitwarden_browser_fill without selection and keep its idempotency key. A temporary account handle identifies the choice without exposing a vault item ID.",
      ],
      [
        "After approval",
        "When the state is ready, refresh field discovery. Choose fresh handles and repeat the original request with selection and the same key. The result names filled field types. Verify the signed-in account separately.",
      ],
      [
        "Watch a pending request",
        "bitwarden_pending_events returns current operation and event pairs. bitwarden_wait_for_event waits up to 30 seconds for one operation. Support for background helpers and app monitoring varies. Keep polling the same operation during an active turn if the client cannot monitor it.",
      ],
      [
        "Can I use a different MCP client?",
        "A client must also control the hosted browser and allow the paired receiver. A successful tool listing alone cannot establish that the client can fill a field.",
      ],
    ],
    related: ["/setup", "/how-it-works", "/troubleshooting"],
  },
  "/chrome-extension": {
    summary:
      "Install Grok Bot Bitwarden Receiver in the Chrome profile that Grok Bot uses for the website. Keep the access page on your own device.",
    sections: [
      [
        "Chrome Web Store",
        "Choose Add to Chrome from the receiver listing. Open Extensions, pin the receiver and select its toolbar icon. Verify that the pairing panel opens before you request a check-in. Opening popup.html in a tab cannot pair the browser.",
      ],
      [
        "When the store is unavailable",
        "Use the staging setup prompt to obtain the ZIP and its matching receipt. Check the SHA-256 digest and source revision before extracting it. Open chrome://extensions, turn on Developer mode and choose Load unpacked for the extracted folder. Keep just one receiver installed.",
      ],
      [
        "How do updates work?",
        "Chrome manages store updates. The staging ZIP can contain a newer build with the same version number. For an unpacked installation, replace the files with a verified build and press Reload. Pair again with a fresh code after a reload.",
      ],
      [
        "Why does the receiver need the active page?",
        "The receiver checks the destination, active document and selected controls before attempting input. Keep the intended tab focused. You can decline if the website differs from the one you requested.",
      ],
    ],
    related: ["/setup", "/security", "/troubleshooting"],
  },
  "/how-it-works": {
    summary:
      "A browser fill has three separate decisions. Pair the browser, authorize the requested fields, then decide whether to submit the website form.",
    sections: [
      [
        "1. Pair the browser",
        "The QR invitation opens an access page on your device. A six-digit confirmation lets Grok Bot enroll the receiver in its Chrome profile. The page connection and the browser pairing have separate status indicators.",
      ],
      [
        "2. Choose a login and approve",
        "Grok Bot requests field types for the current site. Your access page decrypts the selected login and encrypts the approved values for the paired receiver. With an active allowance, a matching request may proceed automatically while the source stays unlocked.",
      ],
      [
        "3. Check what happened",
        "The extension reports which fields it filled. The site can still require a Continue button, another factor or a human check. Confirm the final account in the application before reporting success.",
      ],
      [
        "Example of a two-page login",
        "For a username followed by a password, discover the username field first. After Continue loads a new document, discover the password field there. The second step has its own request and must satisfy the current approval policy.",
      ],
    ],
    related: ["/security", "/bitwarden-mcp", "/faq"],
  },
  "/security": {
    summary:
      "Use this integration only when you trust the hosted access page, the operator of Grok Bot’s browser and the destination website. The browser can read a field after it receives input.",
    sections: [
      [
        "What leaves my device?",
        "Your Bitwarden master password and vault keys stay in the access page’s memory. The hosted relay handles a derived login credential, session tokens and encrypted vault responses. The code served to your device is part of the trust boundary.",
      ],
      [
        "What can Grok Bot see?",
        "Tools return website and field information, temporary handles, optional account labels and operation results. Plaintext login values are excluded from tool replies. A browser agent may still inspect the filled page. Avoid secrets in account labels.",
      ],
      [
        "Choose the narrowest approval",
        "Ask me every time lets you review each request. An allowance can skip that prompt for eligible fills. Stop allowing ends automatic access. A website may keep its own signed-in session after you disconnect Bitwarden.",
      ],
      [
        "End access on a shared browser",
        "Stop the allowance, disconnect the source and sign out of the website. If you enabled managed cleanup, check the website status on the access page. A pending cleanup still needs the browser to finish the deletion.",
      ],
      [
        "What is independently verified?",
        "The repository contains automated tests and the implementation. Field discovery and browser tests cannot establish the safety of a third-party website. No independent audit is claimed.",
      ],
    ],
    related: ["/how-it-works", "/methodology", "/faq"],
  },
  "/setup": {
    summary:
      "Start with a dedicated Chrome profile in Grok Bot and a second device for Bitwarden. Keep the access page open until your task is complete.",
    sections: [
      [
        "1. Prepare Chrome",
        "Use the setup prompt on the install page. Check that Grok Bot has connected the remote MCP server and opened the receiver from the Chrome toolbar. Resolve any missing extension or popup first.",
      ],
      [
        "2. Open the QR invitation",
        "Scan the QR code on your own device within three minutes. If you use the fallback link, open it privately outside Grok Bot. A link preview can claim the invitation.",
      ],
      [
        "3. Unlock and confirm",
        "Select the correct Bitwarden region on your device and unlock there. Give Grok Bot only the six-digit check-in code. Never paste your Bitwarden master password or vault authentication code into chat.",
      ],
      [
        "4. Confirm both connections",
        "Wait for the access page to show that the browser is paired and the vault is unlocked. If enrollment expires, reconnect Bitwarden on the existing page and use a fresh code.",
      ],
      [
        "5. Test a single field",
        "Leave Ask me every time selected. Request a username fill on a familiar site. Verify the domain, choose the intended login and select Allow fill. Check the result before continuing.",
      ],
    ],
    related: ["/chrome-extension", "/troubleshooting", "/security"],
  },
  "/troubleshooting": {
    summary:
      "Start with the exact message on the access page or receiver. A connected access page can coexist with an offline browser or a locked vault.",
    sections: [
      [
        "Bitwarden cannot sign in",
        "Check the US or EU region and whether the account uses a supported second factor. A 502 response indicates a gateway failure. Retry later and report the time and failing route without sharing credentials, raw logs or a pairing link.",
      ],
      [
        "Receiver offline",
        "Open the receiver from the Chrome toolbar in the intended profile. Refresh the connection status on the phone. If the pairing is gone, disconnect and reconnect Bitwarden on the same access page for a fresh six-digit code.",
      ],
      [
        "Suspended or no phone prompt",
        "Bring the access page into the foreground and unlock it if needed. Check notification permission in the browser and operating system. A status check alone does not send an approval notification.",
      ],
      [
        "needs_fields or refused",
        "Refresh discovery on the current document. Check the active tab and destination before choosing new handles. A refused operation has ended. Review what changed before requesting another fill.",
      ],
      [
        "input_unknown",
        "Input may already have reached the website. Stop automatic retries. Check the visible page state without reading credentials into chat and decide whether a new request is appropriate.",
      ],
      [
        "Filled but still signed out",
        "Look for a second sign-in step, a required human challenge or an error from the site. Check the signed-in account on the destination before concluding that sign-in succeeded.",
      ],
    ],
    related: ["/setup", "/chrome-extension", "/bitwarden-mcp"],
  },
  "/faq": {
    summary:
      "Quick answers about setup, what Grok Bot can see, and how to stop access. These answers describe the staging receiver.",
    sections: STAGING_FAQ.map(({ question, answer }) => [question, answer]),
    related: ["/security", "/setup", "/troubleshooting"],
  },
  "/changelog": {
    summary:
      "Changes to the hosted staging service and browser receiver. The Chrome Web Store has a separate review cycle.",
    sections: [
      [
        "25 December 2026 · Fill events",
        "Background helpers can wait for an individual fill. A read-only event snapshot lets compatible clients check for readiness and confirmed input. These tools leave the original approval deadline unchanged.",
      ],
      [
        "25 December 2026 · Waiting for approval",
        "A fill call waits for up to three seconds for approval by default. Grok Bot can continue an active task without setting up a webhook. The routine option remains available on request.",
      ],
      [
        "25 December 2026 · Browser feedback",
        "A confirmed refusal before typing now reports refused in the updated receiver. If a browser reply is lost after input may have begun, the result stays input_unknown and automatic replay is unsafe.",
      ],
      [
        "Find the installed revision",
        "Read the receiver version and build in its toolbar popup. Compare them with the current download receipt on the install page. An available staging build can differ from a compatible Chrome Web Store release.",
      ],
    ],
    related: ["/chrome-extension", "/bitwarden-mcp", "/troubleshooting"],
  },
  "/methodology": {
    summary:
      "The directory measures whether the receiver could select fields on public sign-in screens. A selectable field alone provides no evidence of an authenticated session.",
    sections: [
      [
        "What the public check measures",
        "We visit the reviewed starting address and inspect the controls that the receiver can identify. An observed username, password or one-time code describes the visible step. Later pages can differ by region, account or browser.",
      ],
      [
        "What changes in a follow-up check?",
        "Where a first visit has no usable field, a reviewed follow-up can document an extra choice, consent screen or identity provider. The directory distinguishes those steps from a field visible immediately. A human challenge is a stopping point.",
      ],
      [
        "How to reproduce a result",
        "Start with an empty dedicated browser profile. Open the listed public URL, record the date, receiver build and browser version, and run field discovery without supplying credentials. Compare field types and any extra choices with the directory. Respect the site’s access rules.",
      ],
      [
        "What qualifies as a verified sign-in?",
        "A maintainer must separately confirm a signed-in application session with a named client under standard conditions. A successful discovery, input receipt or submitted form is insufficient.",
      ],
      [
        "Report a difference",
        "Use the compatibility directory’s report link. Include the public domain, software versions and the step where your result differed. Omit account identifiers, screenshots, login values and private URLs.",
      ],
    ],
    related: ["/how-it-works", "/security", "/troubleshooting"],
  },
};

const notes: Record<keyof typeof siteGuides, Section> = {
  "/compatibility/docker": [
    "When Docker changes screens",
    "Start at Docker Hub. If Continue moves to login.docker.com, check the new host on the access page and discover the new document before requesting a password. The first username observation cannot establish that the password step works.",
  ],
  "/compatibility/github": [
    "GitHub as an identity provider",
    "Check that Chrome is on github.com before choosing the login. When another application redirects to GitHub, its authorization screen can request separate permissions. Review those permissions before continuing. The form check grants no application access.",
  ],
  "/compatibility/aws": [
    "IAM or root user?",
    "For the IAM flow, enter the AWS Account ID or alias yourself. The separate root-user email option changes the form. Do not reuse the IAM field handles after switching.",
  ],
  "/compatibility/google": [
    "Account chooser or email field?",
    "If the browser shows saved accounts, verify the intended account before continuing. A passkey challenge or another verification prompt needs your attention. The public check did not establish the outcome of those later steps.",
  ],
  "/compatibility/okta": [
    "Which organization URL should I use?",
    "Use the exact organization address from your saved login. The developer landing page alone cannot identify your tenant. Stop if the hostname or port differs from the intended organization.",
  ],
  "/compatibility/travis-ci": [
    "Check the identity provider",
    "The GitHub option moves the credential step away from Travis CI. Check the provider’s origin before choosing a login and review the separate access request before granting permissions.",
  ],
};

export function guidePages() {
  const rows = directoryRows();
  const guides = Object.entries(articles).map(([path, article]) => ({
    path,
    title: guideTitles[path as keyof typeof guideTitles],
    article,
    modified: guideDate,
  }));
  const reports = Object.entries(siteGuides).map(([path, site]) => {
    const row = rows.find((item) => item.site === site);
    if (!row) throw Error("Missing compatibility evidence for " + site);
    const sections: Section[] = [
      [
        "What did the receiver find?",
        row.selectable.length
          ? "Selectable field types on the checked flow included " + row.selectable.join(", ") + "."
          : "The check did not establish a selectable login field.",
      ],
    ];
    if (row.review) sections.push(["Follow-up observations", row.review.note]);
    sections.push(notes[path as keyof typeof notes], [
      "What does this result cover?",
      "This check records a public browser observation. It does not certify a sign-in, a specific MCP client or access to your account.",
    ]);
    return {
      path,
      title: site + " sign-in with Grok Bot and Bitwarden",
      article: {
        summary: results[row.state] + ". We checked " + row.url + " on " + checked + ".",
        sections,
        related: ["/methodology", "/troubleshooting", "/security"] as Article["related"],
      },
      modified: checked > guideDate ? checked : guideDate,
    };
  });
  return [...guides, ...reports].map(({ path, title, article, modified }) => {
    const url = SITE_ORIGIN + path;
    const crumbs = [
      ["/", "Grok Bot Bitwarden"],
      ...(path.startsWith("/compatibility/") ? [["/compatibility", "Compatibility"]] : []),
      [path, title],
    ];
    const graph = {
      "@context": "https://schema.org",
      "@graph": [
        {
          "@type": path === "/faq" ? "FAQPage" : "WebPage",
          url,
          name: title,
          description: article.summary,
          dateModified: modified,
          inLanguage: "en",
          isPartOf: { "@id": SITE_ORIGIN + "/#website" },
          ...(path === "/faq"
            ? {
                mainEntity: STAGING_FAQ.map(({ question, answer }) => ({
                  "@type": "Question",
                  name: question,
                  acceptedAnswer: { "@type": "Answer", text: answer },
                })),
              }
            : {}),
        },
        {
          "@type": "BreadcrumbList",
          itemListElement: crumbs.map(([href, name], i) => ({
            "@type": "ListItem",
            position: i + 1,
            name,
            item: SITE_ORIGIN + href,
          })),
        },
      ],
    };
    const html =
      "<!doctype html>" +
      renderToStaticMarkup(
        <html lang="en">
          <head>
            <meta charSet="utf-8" />
            <meta name="viewport" content="width=device-width, initial-scale=1" />
            <title>{title}</title>
            <meta name="description" content={article.summary} />
            <link rel="canonical" href={url} />
            <link rel="icon" href="/gbb-icon.svg" />
            <meta property="og:type" content="article" />
            <meta property="og:site_name" content="Grok Bot Bitwarden" />
            <meta property="og:title" content={title} />
            <meta property="og:url" content={url} />
            <meta property="og:description" content={article.summary} />
            <meta property="og:image" content={SITE_ORIGIN + "/social-card.png"} />
            <meta name="twitter:card" content="summary_large_image" />
            <script
              type="application/ld+json"
              dangerouslySetInnerHTML={{ __html: JSON.stringify(graph).replaceAll("<", "\\u003c") }}
            />
            <style>{pageFontCss("/fonts") + styles}</style>
          </head>
          <body>
            <header>
              <nav aria-label="Breadcrumb">
                {crumbs.slice(0, -1).map(([href, name]) => (
                  <a key={href} href={href}>
                    {name}
                  </a>
                ))}
                <a href="/#grok-bot">Get setup prompt →</a>
              </nav>
              <div>
                <p className="label">
                  Staging guide · Updated <time dateTime={modified}>{modified}</time>
                </p>
                <h1>{title}</h1>
                <p>{article.summary}</p>
              </div>
            </header>
            <main>
              <article>
                {article.sections.map(([heading, text]) => (
                  <section key={heading}>
                    <h2>{heading}</h2>
                    <p>{text}</p>
                  </section>
                ))}
                {path === "/chrome-extension" && (
                  <a href={WEB_STORE_URL}>View receiver in the Chrome Web Store ↗</a>
                )}
                {path === "/changelog" && (
                  <a href={SOURCE_URL + "/commits/main/"}>Browse the commit history ↗</a>
                )}
                {path === "/methodology" && (
                  <a href={SOURCE_URL + "/blob/main/sites/gbb/compatibility.json"}>
                    Review the public observations ↗
                  </a>
                )}
              </article>
              <aside>
                <strong>Related guides</strong>
                {article.related.map((href) => (
                  <a key={href} href={href}>
                    {guideTitles[href]}
                  </a>
                ))}
                <a href="/compatibility">Website compatibility</a>
                <a href="/#guides">All guides →</a>
              </aside>
            </main>
            <footer>
              <a href="/privacy">Privacy</a>
              <a href={SOURCE_URL}>Source code</a>
              <a href={COFFEE_URL}>{COFFEE_LABEL}</a>
            </footer>
          </body>
        </html>,
      );
    return { path, title, html, modified, summary: article.summary };
  });
}
