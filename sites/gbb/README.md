# Grok Bot Bitwarden install site

The owner-approved “The connection” direction pairs the supplied square Grok Bot app icon with Bitwarden-style blue, white working surfaces and an owner-to-agent diagram. Its centered cobalt introduction adapts to phone widths while preserving the complete setup and safety content. The presentation says **Grok Bot**; package names and URLs remain unchanged. Vault graphics are original inline SVG; locally bundled Roboto Slab and Roboto Condensed fonts have system fallbacks. The install page preserves its connector/CLI copy controls and capability facts; the access-page template lives in `packages/mcp-plugin/src/pairing-page.ts`. Approval is not described as credential input or successful website sign-in. Local render evidence is under ignored `.output/ui-review/`.

[Four Characters](https://www.youtube.com/watch?v=_19ALsM28sg) demonstrates separate login and one-time code approvals. The [invoice demo](https://www.youtube.com/watch?v=sGkMVsOgnBw) demonstrates field recognition. Both builds serve local posters. Edit the ordered list in `src/content.ts` and add a 1152 × 648 WebP to `assets/` to update the carousel.

The [shadcn Base carousel](https://ui.shadcn.com/docs/components/base/carousel) is adapted to static React markup in `src/DemoCarousel.tsx`. The browser loads Embla and its autoplay plugin from the same origin when the demos enter view. Local previews advance every eight seconds. Reduced motion starts paused. Starting playback stops rotation, and changing slides removes the iframe. The homepage alone allows privacy-enhanced YouTube frames, which send only the site origin as a referrer. Both watch links work without JavaScript.

Public page at `https://gbb.salir.one`. The primary copy control provides a setup prompt for Grok Bot to configure the remote connector and guide owner-side pairing without receiving vault secrets. The local-mode section lists five planned benefits and labels the current `bunx @salir/grokbot-bitwarden-cli` command as an optional version check only. The safety FAQ explains page-code trust, relay exposure, approval and revocation boundaries, API-key limitations, unsupported self-hosted connections and unfinished protected fill/hardware cutoff. `content.ts` supplies the prompt, benefit list and FAQ to HTML, structured data and `/llms.txt` together. The page displays the standard yellow **Buy me a fika** support button linked to `https://buymeacoffee.com/salir`.

Requests to `/mcp`, `/pair/*`, `/vault/identity/*`, `/vault/api/*`, `/admin` and `/admin/*` are forwarded to the staging companion. The vault routes reach the fixed US/EU cloud vault relay. Worker code and `wrangler.toml` agree on that list; `worker.test.ts` checks the contract. The install page itself does not read a vault; the separate access page handles local unlock.

```mermaid
flowchart LR
  visitor[Visitor] --> page[Install page]
  page --> grok[Grok Bot connector steps]
  page --> cli[Local CLI steps]
  page --> extension[Staging receiver setup prompt]
  page --> facts[SEO and answer-engine facts]
  page --> directory[Website compatibility]
  survey[Reviewed website survey] --> directory
  directory --> reports[Public GitHub issue form]
```

## Refresh website compatibility

Start with the [website compatibility handoff](../../docs/analysis/compatibility-handoff.md) for the dated baseline, outstanding checks and commands to reproduce the counts locally.

The static `/compatibility` page lists the [reviewed sample](../../scripts/website-smoke.ts). Both build variants include the complete directory. Filtering runs in the browser without a request. The [GitHub report form](../../.github/ISSUE_TEMPLATE/website_compatibility.yml) collects suggestions and changes. Review reports manually. Never visit a submitted private or tenant URL. Add a reviewed public HTTPS sign-in entry to `additional` in the sample for a new website. Keep the initial 32 stable for historical comparisons.

The 100 entries include the original 52 and [48 ranked developer demo candidates](../../docs/analysis/proposed-developer-sites.md). The `--additional` sample covers all 68 additions to the first 32. Before import, compare final public sign-in hosts for aliases and check screenshots for unrelated pages such as password recovery. Retain denials and browser errors. **Cookie setup** identifies a reviewed preparation that the dedicated command can repeat. On Heroku the test confirms six unchecked choices before saving. On Aiven it uses Allow necessary. If a separate sign-in choice follows a cookie decision, record the ordered actions under **Behind Extra Click** and check the landing host separately. **Provider choice** means the page offered another identity service.

After provisioning [Docker Chrome](../../scripts/ci/provision-docker-chromium.ts), run a fresh discovery-only survey from the repository root. The following commands record the date at the start of the run.

```bash
mkdir -p .output/identity
checked="$(date -u +%F)"
bun run smoke:identity > .output/identity/directory.jsonl &&
  bun scripts/update-compatibility.ts .output/identity/directory.jsonl "$checked"
git diff -- sites/gbb/compatibility.json
bun run smoke:site
bun test scripts/test/website-smoke.test.ts packages/e2e-tests/test/install-layout.browser.test.ts
```

The [importer](../../scripts/update-compatibility.ts) validates the full ordered sample, date and closed set of observation fields. Review the [public snapshot](compatibility.json), especially failures and differences between visits, before release. The snapshot contains the reviewed public entry URL and hostname, site name, date, status, numeric HTTP error when known, bounded page conditions and recognized roles. Every row links to the reviewed entry URL, even if the request failed. The importer discards redirected destinations. Reporters never write to this file. For a wrong update, restore the previous reviewed snapshot and matching sample together.

For an opt-in comparison on sites that stop at a passive browser check, run `bun run smoke:identity --headed`, optionally with `--sites=Airtable,Cloudflare` (exact reviewed names, headed only). It launches Chrome without the headless switch on a private Xvfb display inside the same pinned Docker image, keeps the `http://` block, allows HTTPS requests of any method, and keeps waiting so a page that replaces an initial HTTP error is scanned. The final main-frame status is recorded. Every output row, including the summary, carries `"mode":"headed"`, and the [importer](../../scripts/update-compatibility.ts) rejects any row with that marker, so headed output never updates the directory. The default mode is unchanged. The tool uses no user-agent change, proxy or fingerprint alteration, never types, submits, accepts optional cookies or clicks a challenge. An interactive challenge stays unresolved. Treat results as private comparison data and record them only after separate review. To publish one, reproduce it in two fresh profiles, then add a **Standard browser** record to [the reviews list](src/compatibility.ts) with the exact site, entry URL, the first-screen result, the HTTP status the restricted browser received, any recipe steps and the roles reached. The directory then shows the fields as reached in a standard browser, keeps the first-screen result visible and counts the entry separately. A different status, entry or survey date does not inherit the record.

Add `--prepare` (valid only with `--headed`, for example `bun run smoke:identity --headed --prepare --sites=Canva,Vultr`) to replay reviewed preparation steps from the [recipe table](../../scripts/website-smoke/recipes.ts), keyed by exact site name and entry URL. A step is `decline-cookies`, `choose` or `save-choices` with an exact visible text. A `save-choices` step presses a consent panel’s save button directly after a refusal, and only when the page has at least one readable choice and every enabled choice is switched off. It runs only on the reviewed origin (or an origin the step lists), when exactly one visible enabled button or link-like control has that text, it cannot submit a form and, for cookies, its text is a refusal such as Reject all and never an accept wording. Anything ambiguous, missing or changed stops the recipe and the row reports `"status":"recipe_broken"` with the failed step index `step`. After the last step the page settles and field discovery reruns. Rows carry `"mode":"headed"` and `steps` (the number of steps run), so the importer rejects them. The tool still never types, submits, accepts optional cookies or clicks a challenge.

Use the owner-assisted check when a site asks for a person or refuses the test browser. Run it on your own computer with a visible desktop and [Chrome for Testing](https://googlechromelabs.github.io/chrome-for-testing/) or Chromium. Branded Chrome ignores the switch that loads the test extension.

```bash
CHROMIUM_BIN=/path/to/chrome bun run smoke:assisted --site=PayPal
```

The [command](../../scripts/assisted-check.ts) accepts one exact name from the reviewed sample and opens it twice in temporary profiles. Complete the site's check yourself, decline optional cookies and stop at the sign-in form. Never enter account details. The window closes when the fields settle or after five minutes. The tool navigates through the test extension and never attaches to the page, clicks, types or submits. It keeps Chrome's sandbox on, blocks `http://` and allows HTTPS requests of any method because the site's check needs them. Results from another registrable domain do not count. Output rows carry `"mode":"assisted"` and the importer rejects them. Add `--save-form` to keep the structure of the settled form as a private draft under `.output/login-forms/`, then follow the [saved form steps](../../packages/browser-receiver/test/login-forms/README.md#add-a-form). After review, publish a match as an **Owner-assisted** record in [the reviews list](src/compatibility.ts) with the exact site, entry URL, first-screen result, HTTP status, roles and survey date. If a visible form has no recognized field, add a receiver rule with a synthetic test before recording the site.

**Human check required** and **Refused test browser** describe reviewed first screens. The survey also adds the `human_check` condition itself when a page loads normally. HTTP error pages are never scanned, so review their screens before extending `denialScreens`.

No command opens a site on the [closed list](src/closed-sites.ts). eBay prohibits automated access without permission and Reddit's robots file disallows every page. Naming one fails with `SITE_CHECKED_BY_HAND`. The survey covers the other 98 entries and the importer writes `by_hand` for these two. A person can still check them in an ordinary browser without our tools.

The summary row groups visits under `outcomes`. `missed` means that the page showed a marked sign-in field or our extension refused the page, so look for a detection fault. `blocked` and `unreachable` say nothing about detection. Nothing in this survey gates a merge. The [saved forms](../../packages/browser-receiver/test/login-forms/README.md) do.

For a private visual review, run `bun run review:compatibility` from the repository root with Docker Chrome provisioned. By default it opens each unresolved directory entry in a new signed-out profile, makes no clicks and uses the receiver's preview on the main page. For Apple Account, the check also recognizes the username in the reviewed direct sign-in frame and highlights it inside that frame. The main-page marker count still describes only the outer page. The network guard allows only HTTPS GET and HEAD requests. No vault or pairing is involved.

For a separate test environment preparation run, use `bun run review:compatibility --prepare-cookies`. This includes every current **Cookie setup** entry, even one that already qualifies after setup. It captures the first screen, checks the origin and a unique visible non-submit choice, declines optional cookies or keeps only required cookies, then reruns field discovery. Stripe and Zoom already expose selectable fields before the cookie choice, so their badges document preparation without adding a second result. On DigitalOcean a second **Close** must be in the same consent component. A changed or ambiguous action stops that check. The tool never accepts optional cookies or changes an owner's settings.

Open the printed `.output/compatibility-review-*/index.html` locally. The sections reflect the initial result in setup mode or the directory snapshot otherwise and the captions reflect the new run. Open a screenshot for full size. Covered and inaccessible controls have captions only. An HTTP error can leave a blank viewport. A missing capture is marked in the gallery and makes the command exit unsuccessfully. The command leaves the public directory unchanged. For the reviewed Hetzner Cloud entry, Chrome can replace the verification screen with a browser error before field discovery. The reviewer can retain the earlier verification image if the document stays stable and no text inputs appear during capture. It never completes the check or credits any fields. The public directory shows dated screen descriptions for reviewed HTTP denials. Recheck each screen before carrying its description into a new survey.

Keep the folder private. Screenshots can contain website-generated identifiers or QR codes even in a fresh profile. Never attach them to public issues, PRs or model prompts. Delete the folder after review. Ordinary discovery and the shipped receiver do not take these screenshots.

The automatic survey records only the entry screen. A separately authorized comparison on Fastmail and JetBrains permitted HTTPS background requests in a disposable browser. The public directory marks that dependency with **Background requests** and keeps **After loading** separate from immediate selection. JetBrains needs both background requests and an email choice. Its identifier is counted once in the combined group. The **Alternate destination** badge explains why both Ubuntu One fields are selectable while only Log In can submit the filled form. The public check never submits either action. Neither review command changes the default GET and HEAD restriction. Review extra actions separately in a disposable browser with the same discovery probe and its network guard. Use only a reviewed non-submit control on the intended public page. Never enter account data or accept optional cookies. Rediscover fields after navigation. A badge can describe the action alone. To show **After setup** for cookie preparation or **After click** for a sign-in choice, record the exact entry URL, site, check date, initial result, action and roles in [the reviews list](src/compatibility.ts) after reproducing the result in two fresh profiles. Recheck these records when refreshing the survey. Expired and mismatched observations do not contribute selectable roles. The extension does not click these controls for the owner.

Run `bun scripts/review-entries.ts` to compare the Nintendo account homepage with its direct login and check the GitHub choice on Travis CI. The command accepts no arguments. It opens fresh signed-out profiles twice and keeps the HTTPS GET and HEAD restriction. Only the exact Travis CI sign-in page may receive a cookie refusal and a click on its unique non-submit GitHub button. The check stops before account entry or authorization. Keep the gallery under `.output/entry-review-*/` private. Review both captures for the Travis CI context at GitHub before recording a provider result. Never save a redirect URL. The public directory retains the Travis CI entry link.

Run `bun run review:prepared` for the [two-site navigation comparison](../../scripts/review-prepared.ts). It takes no URLs or credentials. It opens each fixed entry twice in separate disposable Docker Chrome profiles and writes a private gallery and categorical results under `.output/prepared-review-*/`. Standard mode keeps the GET/HEAD restriction. Prepared mode may allow one automatic HCP Terraform session check. It requires the exact source document, destination, origin, encoding and two hidden form parameters. The request can set temporary cookies. Never print the form data. Hetzner receives no exception. When possible, the gallery captures its verification page before Chrome replaces it with a navigation error.

Keep the command separate from the survey importer. Repeat the check before recording any new observation. Match the original site, URL, host, date and failure. A **Prepared browser** badge can explain an observed block while preserving the original failed entry check. A missing image fails the capture command. A captured verification screen or blocked control still counts as unresolved.

To label a result **Verified sign-in**, independently confirm a signed-in session using an authorized test account after standard setup. Record the client and versions, day, public host and outcome in a sanitized public issue. Add a record to `reviewedSessions` in [the directory model](src/compatibility.ts) with that host, survey date, client, issue number, `sessionConfirmed` and `noSiteSetup`. Only matching, current records with both attestations and selectable fields qualify. A new survey date requires fresh confirmation. A successful submission or a local provider simulation is insufficient. Verify each client separately. Never include a vault identifier, credentials, tenant links, screenshots or private account data.

## Build and test

```bash
bun install --frozen-lockfile
bun run build:site
bun run smoke:site
```

The site is a root workspace member, so one root install provides its React dependencies.
`bun run smoke:site` executes `sites/gbb/smoke.test.tsx` and `sites/gbb/worker.test.ts` in the tooling layer of the repository test pyramid.

The smoke test renders the page with Bun and React, bundles the browser script with `Bun.build`, and checks the Grok Bot block, the CLI block, the canonical URL, and the answer-engine files.

The shared `packages/mcp-plugin/src/page-brand.ts` module pins the owner-supplied square PNG identity and its full viewport. Source bytes remain unchanged and are shipped at same-origin `/brand.png`; the companion serves identical bytes at `/pair/brand.png`. The icon's light/dark artwork does not change the approved blue/light page palette. The landing uses a derived display asset while retaining the original bytes; external image requests or relaxed CSP are not needed. This visual pairing does not claim endorsement by either product.

The install build vendors the shared page fonts under `/fonts/` with their full Apache-2.0 notices. Roboto Slab headings and Roboto Condensed text load from this origin, with system fallbacks; no runtime Google Fonts request is made. The companion serves identical bytes for its access page.

Both public-page footers show `v<package-version> · <eight-character-commit>` from immutable build metadata. The stamp identifies the built artifact source revision, does not fetch the latest remote commit, and labels unavailable development provenance rather than inventing a hash. It does not certify a clean working tree or a qualified release. Build/render tests verify the stamp; the access-page template uses the same metadata contract.

Setup and safety copy must describe current browser admission: first claim sets a Secure, HttpOnly, SameSite=Lax per-room cookie; same-browser tabs work, another browser needs the current one-time thirty-second invitation, and unfinished setup has a fixed ten-minute deadline until Grok Bot confirms the code. Cookie loss or terminal expiry requires a current invitation or fresh pairing. The setup countdown, invitation timer and approval-allowance durations are separate. See the [owner-selected admission and deadline rationale](../../docs/adr/0039-browser-admission-and-pairing-deadlines.md); it does not activate protected fill, API-key unlock, self-hosted routing or hardware cutoff.

### Rendered layout regressions

The default and staging setup sections group download links and the full-prompt copy control in one column. Desktop keeps it beside the introduction; phone widths stack it below. A focusable preview scrolls within `min(24rem, 50vh)` while its Copy button remains outside and copies every instruction.

Run the four screenshot/geometry/copy/keyboard cases independently with:

```bash
bun test packages/e2e-tests/test/install-layout.browser.test.ts
```

This reuses the already qualified pinned Docker Chrome image (including its system fonts) against the actual built HTML, JavaScript and bundled fonts, covering both build variants at 1280×900 and 390×844. The browser test lane includes it automatically; CI explicitly provisions that same image before the lane. Local runs require the image already present; the test never pulls an image or skips an unavailable browser. One browser/container is reused across all four cases. Reviewed PNG baselines are in `packages/e2e-tests/test/visual-baselines/install-layout`; actual renders are written to ignored `.output/ui-review/install-layout`. Dimensions must match, and fewer than 0.5% of pixels may differ by more than 32 channel levels to allow minor antialiasing. A deliberate card displacement proves the comparison rejects a visual change.

After inspecting new renders, update baselines explicitly (never in CI):

```bash
GBB_UPDATE_VISUALS=1 bun test packages/e2e-tests/test/install-layout.browser.test.ts
```

Without a local Docker host, use CI's renders instead. When the visual check fails, the browser lane uploads the pinned-Chrome renders as the `install-layout-renders` artifact (kept 7 days). Inspect them, then commit the ones that should become baselines. CI itself never writes a baseline.

Screenshot approval complements the structural assertions; a passing content/HTML smoke alone does not establish layout correctness. Mobile viewport emulation does not qualify every physical browser or device.

If the CI browser lane fails, it reruns this public-page fixture in isolation to retain its actual setup failure. This fixture uses no account, vault or credential values; credential-bearing browser suites retain their private diagnostics policy.

To provision the same public fixture once on a new development host:

```bash
bun -e 'import { DOCKER_CHROMIUM_IMAGE } from "./scripts/docker-chromium.ts"; process.exitCode = await Bun.spawn(["docker", "pull", DOCKER_CHROMIUM_IMAGE], {stdout:"inherit",stderr:"inherit"}).exited'
```

To check the deployed staging page against those same baselines and its current checkout's commit stamp, without updating references:

```bash
GBB_VISUAL_BASE_URL=https://gbb.salir.one bun test packages/e2e-tests/test/install-layout.browser.test.ts
```

The deployed check runs only the two staging viewports and refuses baseline updates or other remote origins. It does not open an access page or touch vault credentials.

### Link preview card

X, Teams, Slack and other messengers read the page's Open Graph and Twitter tags. Both builds offer `/social-card.png` (1200×630) with alt text, a large-image Twitter card, and `SOCIAL_DESCRIPTION` from `src/content.ts`. That summary stays within 160 characters, so previews show it whole, and it holds for the public and the staging build alike. The longer search description is unchanged.

The card's source is `assets/social-card.html`. It uses the landing fonts and `brand-256.webp` from `assets/`, by relative path. To change the card, edit that file, render it at 1200×630 with device scale factor 1 in any headless Chromium, and replace `assets/social-card.png`. Apps cache previews, so a shared link can show an old card for a while; Teams refreshes on its own schedule.

### Staging setup and trust language

The staged prompt must guide connector setup, owner-side Bitwarden unlock and the six-digit code, then deliver the current one-use receiver invitation to our Chrome extension within 120 seconds of code acceptance. This is one human binding ceremony: no fingerprint comparison or extra Approve browser step. Invitation retries retain their original deadline; consumed/expired grants and receiver replacement require a new code, currently by Disconnect and reconnecting. The owner page automatically checks the enrollment receipt and the extension acknowledges its own key. Copies of that same connection share status and global Disconnect; a passive copy holds no vault keys.

Explain the assurance directly: Grok Bot, its browser/runtime and the hosted control plane are trusted, including the first agent-selected recipient. There is no extension/host attestation or independent malicious-agent/service protection. Our MCP/chat surface excludes credentials, while the destination page and privileged browser tools can observe filled values. For the trusted hosted profile, local Allow fill or an active owner-granted allowance authorizes input while Bitwarden is unlocked. Previous decision-only allowances must be enabled once again after upgrading; informational automatic-use notifications cannot grant access. The protected native profile retains its stronger, separate consent requirements. The [one-code rationale](../../docs/adr/0043-single-code-enrollment-and-shared-connection-status.md) and [URI-policy subset](../../docs/adr/0044-saved-uri-policy-for-owner-selected-logins.md) define the exact limits.

Implementation and local tests do not establish deployment. The new one-code/shared-status/URI changes require source-stamped deployment of the site, companion and receiver plus a new [staging journey](../../docs/architecture/testing-strategy.md#hosted-delivery-tests-run-the-smallest-relevant-slice-first). Existing physical-phone, Bitwarden Cloud, public-website and actual Grok acceptance gaps remain distinct; do not describe the currently deployed older artifacts as this revision.

### Versioned unpacked-extension downloads

A staging build publishes the receiver as `/downloads/gbb-trusted-receiver-v<package-version>-<eight-character-source>.zip` with its matching `.receipt.json`. The copied setup prompt, server-rendered page, structured HowTo and `/llms.txt` all receive that exact build revision. The server-rendered HTML derives its prompt and manual download links from the same build revision; the browser copies that exact text without a second source/profile configuration. The existing `/downloads/gbb-trusted-receiver.zip` and `.receipt.json` URLs remain identical-byte aliases for older setup links. A default build removes stable and versioned staging downloads from reused output.

The receipt includes `version`, full `source_sha`, `zip_filename`, `receipt_filename`, ZIP/resource hashes and the embedded-receipt hash. The installed popup and `manifest.version_name` show the version plus short source; numeric `manifest.version` stays Chrome-compatible. The prompt tells Grok Bot to compare the installed build with the published receipt, extract a missing extension or replace an outdated unpacked folder, press Chrome's Reload control, verify the build again and restart connection setup. Unpacked extensions do not update automatically; download alone is not installation or reload.

Before filling, the prompt asks `bitwarden_browser_accounts` for the connection and website, chooses only its opaque `account_handle` using safe labels and available-field metadata, and passes that handle to fill. Ambiguous accounts require owner selection rather than a random choice. This metadata list excludes credential values; optional non-secret account labels require owner opt-in. An active owner-granted allowance permits automatic input while the vault remains unlocked; otherwise local Allow fill is required. Automatic-use requests are read-only and notifications are informational. Earlier decision-only allowances must be enabled again once after upgrading.

Focused distribution checks: `bun test sites/gbb/package-receiver.integration.test.ts sites/gbb/smoke.test.tsx packages/browser-receiver/test/hosted-artifact.test.ts`. The receiver's real Chrome popup regression additionally verifies the visible installed build.

### Landing quality checks

React renders the landing at build time; its browser bundle is only a small copy-control enhancement. APP_ENV continues to select product capabilities independently. Small hero text meets at least 4.5:1 contrast, the wordmark's accessible name matches its visible text, and /favicon.ico wraps the existing project icon as a real PNG-backed ICO. Build smoke tests check the favicon and development-code/byte-budget regressions; real Chrome visual tests check the accessible name, computed contrast and working copy buttons at desktop and mobile widths.

For a clean public-page audit, use Lighthouse 13.5.0 with a newly launched Chrome profile, no extensions and no --port connection to your personal browser. Keep desktop and mobile reports separate; mobile uses Lighthouse's default mobile throttling, while desktop uses --preset=desktop. For example, with Chrome installed:

```bash
mkdir -p .output/lighthouse
bunx lighthouse@13.5.0 https://gbb.salir.one/ --preset=desktop --chrome-flags="--headless --disable-extensions" --output=json --output=html --output-path=.output/lighthouse/desktop
bunx lighthouse@13.5.0 https://gbb.salir.one/ --chrome-flags="--headless --disable-extensions" --output=json --output=html --output-path=.output/lighthouse/mobile
```

These reports are synthetic public-landing evidence. They do not open an access page, read a vault, establish physical-phone usability or replace the credential security tests. Avoid production changes based on extension-injected JavaScript warnings from a personal-profile audit.

### Measured 100-score landing profile

The [owner-approved rendering choice](../../docs/adr/0046-static-landing-with-small-browser-enhancements.md) removes React hydration from the browser while retaining React's build-time renderer. src/main.tsx copies the complete rendered preview, provides success feedback, and focuses the preview with a fixed message on clipboard refusal. Build-specific text lives only in the HTML, structured data and answer-engine content.

The page preloads the existing three WOFF2 assets without changing their bytes or font-display policy. assets/brand-256.webp is a 256px full-square lossless WebP display derivative; /brand.png remains the unchanged original. It was generated with cwebp 1.6.0 using -lossless -z 9 -resize 256 256 against PAGE_BRAND_PNG. No encoder or image-processing runtime is shipped. Real Chrome pixels qualify the displayed result.

Release acceptance requires three consecutive clean runs of both desktop and mobile scoring 100 in performance, accessibility, best practices and SEO, using Lighthouse 13.5.0, the desktop preset/default mobile settings, fresh profiles, no extensions and no pre-existing storage. Keep every JSON/HTML report and the exact source stamp. Do not reduce throttling, skip categories or report only the best run. Physical-device or production-network guarantees remain separate from this synthetic acceptance test.

The [landing font variants](assets/fonts/README.md) keep the selected faces and exact heading weight while reducing active font bytes from 136,048 to 67,308. The deployed e10134b7 run scored mobile performance 99 (LCP 2.1 s, CLS 0), so this further optimization is measured against that retained report. Three original fonts remain available for compatibility and the access page keeps its original typography.

## Deploy

CI is the deploy path. After green push CI on `main`, **Deploy · Cloudflare Workers** ([`deploy.yml`](../../.github/workflows/deploy.yml)) publishes this site as `grokbot-bitwarden-install-staging` at `https://gbb.salir.one`, from the same reviewed source SHA as the relay and companion:

1. The credentialless build job runs `buildSite(<source SHA>, { staging: true })` and `writeSite` into the artifact's `install-assets/`, and bundles `src/worker.ts` into one self-contained `install-site.mjs` (`scripts/build-worker-artifacts.ts`).
2. Every asset's path, length and SHA-256 is listed in the same manifest whose digest the automatic dry run records. The promotion verifier checks that inventory exactly and generates the Wrangler config itself; it never reads this folder's `wrangler.toml`. A test keeps the generated config equal to `wrangler.toml` (assets rules, `MCP` service binding, custom domain).
3. The site deploys last, after `mcp-plugin`, because `/mcp`, `/health`, `/.well-known/oauth-protected-resource`, `/pair`, `/pair/*`, `/vault/*` and `/admin` are forwarded to that companion. All requests run through the Worker before static asset handling, so every other (static) response carries a strict `Content-Security-Policy` (own script, fonts and images only; no framing), `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff` and `Referrer-Policy: no-referrer`, because the page shares its origin with the secret access pages and the vault relay. The `workers.dev` fallback is disabled; the custom domain is the only public address.

Production has no reviewed domain for this site, so a `production` run does not publish it. The automatic checks and prerequisites are in the [promotion runbook](../../docs/runbooks/verified-worker-promotion.md#install-site-in-the-artifact).

`MISE_ENV=staging mise exec -- bun sites/gbb/deploy.ts` (local `wrangler deploy` with `wrangler.toml` and the operator's own staging token) remains a fallback when CI cannot run. It rebuilds the default variant from the current checkout, not the staging variant CI publishes, and it is not bound to a reviewed manifest digest; prefer CI.

### Receiver release channels

Staging uses the trusted hosted receiver. Production remains disabled. The unpacked receiver checks the staging distribution receipt on the configured service origin. Its full source revision distinguishes builds that share a version. An unexpected profile, release channel, deployment origin, invalid hash or lower version fails the check. A receipt can direct a human to verify a download. It never supplies code to the running receiver.

For a Chrome Web Store candidate, use a clean, reviewed checkout. Set the workspace receiver package version to a higher numeric release and update its workspace lock entry. Pull request CI checks the receiver version at the merge base, target, head and proposed merge. A root release alone leaves this version unchanged. Two branches proposing the same receiver update must reconcile before release. Run `bun sites/gbb/store-receiver.ts --previous 0.1.0` for the first candidate, using the previous unpacked release as the baseline. For subsequent candidates replace the argument with the highest version already submitted in the developer dashboard, including any pending review. Equal and decreasing versions fail packaging. Release runs pass `--candidate` instead, because their publish job compares the version with the live store. The upload ZIP and matching receipt appear under `.output/store-receiver/`. The command does not submit or publish anything.

CI submits each newer receiver from its release tag. See [Chrome Web Store publishing](../../docs/architecture/chrome-web-store-publishing.md). The install page and setup prompt link to both the store item and the ZIP; `WEB_STORE_ITEM_ID` in [`src/content.ts`](src/content.ts) names the item for all of them.

Use a separate unlisted staging listing for the staged service. Anyone with the URL can install an unlisted extension. The operator must supply the publisher account, complete permission and privacy disclosures, verify ZIP and source identity, and obtain marketplace review before distributing the link. Explain that the dedicated profile uses alarms and browsing data access to remove managed site data, including domain-wide cookies. Before migrating an unpacked installation, complete pending cleanup and remove the old receiver. A store installation has a separate extension identity and cannot inherit those cleanup deadlines.

Chrome checks signed releases automatically. A download event pauses new operations and waits for active operations to finish before reload. Verify the installed version, fresh six-digit pairing, and retained cleanup deadlines with two actual store builds in the target agent browser. Rehearsing an unpacked reload tests local state handling only. For rollback, publish the reviewed previous implementation with a higher numeric version and maintain compatibility with the cleanup journal.

### Public receiver privacy policy

The install page links directly to `/privacy`. Both variants render the [reviewed policy](../../docs/receiver-privacy.md) into `privacy.html` at build time with Bun's Markdown renderer. The site uses the same clean URL handling as the compatibility directory. Keep the public text and store disclosures aligned with the actual manifest and data flows. Run `bun test sites/gbb/smoke.test.tsx` to check the static artifact and footer. Before submitting a store listing, confirm the deployed URL serves this policy without authentication.

The directory counts HCP Terraform and New Relic separately as **Owner approval** for a username. Continuing can expose the identifier in the GET URL. Terraform retains its standard failure and a dated prepared result. A new date, HTTP denial or changed entry invalidates that follow-up. Neither result verifies sign-in.

ClickUp also requires **Owner approval** for the selected email, password or both. Its asset base is separate from the form destination. Keep the approved login count separate from the two username-only GET results. None of these observations confirms a session.

## Search and answer engines

The staging homepage and directory link to static guides. Edit [the guide text](src/guides.tsx) alongside [the public inventory](src/discovery.ts). Review the content dates when changing a page. Use the actual survey date for observations. Keep private routes out of the sitemap, notes and submission list. The default build omits staging guides.

Deployment runs `bun sites/gbb/check-search.ts` against the public host. It checks every advertised page, the IndexNow proof and simulated crawler access. After a substantive release run `bun sites/gbb/check-search.ts --notify` once to notify IndexNow of the changed public HTML set. The root key file is public proof of domain control. Acceptance does not guarantee indexing.

For Google Search Console and Bing Webmaster Tools, verify the host or parent domain with an authorized account and submit [the sitemap](https://gbb.salir.one/sitemap.xml). Use URL inspection for the homepage and a guide. Review Cloudflare security events for blocks before changing any crawler policy. A simulated request cannot establish actual crawler access.

The staging Worker sends public crawler counters to Cloudflare Workers Analytics Engine. A claimed family comes from the user agent. The verified label requires Cloudflare's verified bot signal. Requests blocked upstream never reach the Worker. Query the last day with an account that can read the dataset.

```sql
SELECT blob1 AS family, blob2 AS verification, blob3 AS path, double1 AS status,
       SUM(_sample_interval) AS hits
FROM gbb_public_crawls
WHERE timestamp > NOW() - INTERVAL '1' DAY
GROUP BY blob1, blob2, blob3, double1
```
