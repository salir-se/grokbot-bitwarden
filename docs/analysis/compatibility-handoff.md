# Website compatibility handoff

**Checkpoint on 17 December 2026** · [Public directory](https://gbb.salir.one/compatibility) · [Test history](website-sample-expansion.md) · [Refresh instructions](../../sites/gbb/README.md#refresh-website-compatibility)

Continue improving field selection across the same 100 public sign-in paths. Start by comparing the live directory with the current main branch. This document records the results at [the compatibility merge](https://github.com/salir-se/grokbot-bitwarden/commit/34d1ad3d731e1e3c0a640f96c5b631e4b9adf8c0). Later surveys can change them.

## Update after the Bitwarden parity work

This section supersedes the counts below, which describe the earlier restricted-browser baseline.

**91 of 100 paths** now expose at least one selectable credential field. Twelve of them were reached in an ordinary (headed) browser window with normal page requests, each reproduced in two fresh signed-out profiles and shown with the **Standard browser** badge: Airtable, BrowserStack, Canva, Cloudflare, Hugging Face, Nintendo, npm, OpenAI, Postman, Vultr, WordPress.com and X. Canva and Vultr also need reviewed preparation steps from the [recipe table](../../scripts/website-smoke/recipes.ts). Okta Developer and OneLogin are set aside as **Account required**.

| Remaining | Screen observed in an ordinary window | Sites |
| --- | --- | --- |
| Interactive human check | Typed challenge or reCAPTCHA | Mozilla, Reddit |
| Site refuses | HTTP 403 | GitLab, Etsy, PayPal |
| Site refuses | HTTP 429 after a proof-of-work redirect | Hetzner Cloud |
| Intermittent refusal | Sign-in form on some visits, HTTP 403 error page on others. When shown, the form is hidden from accessibility tools until the cookie banner is declined | eBay |

These seven need a person in a real browser. The receiver changes behind the gain are Bitwarden-style role recognition, own-label hit testing, and a general rule that lets ordinary script-driven forms without a method qualify under the existing native navigation guard. Reproduce with `bun run smoke:identity --headed --prepare --sites=<names>`.

## What counts

**79 of 100 paths** exposed at least one selectable credential field. Of those, 60 qualified immediately and 19 after a reviewed step. The remaining 21 comprise 6 entries with no fields found and 15 failed checks. Zero entries were classified as recognized but blocked. **Zero public sign-ins were verified.** A verified sign-in requires independent confirmation of an authenticated session.

- The earlier 78/100 screenshot had 22 unresolved entries. Travis CI accounts for the one change. Two fresh signed-out profiles reached selectable username and password fields on GitHub after declining optional cookies and choosing GitHub. Another attempt timed out. Preserve the **Via GitHub** label and the original Travis CI entry. GitHub already has a separate row.
- The 79 include three paths requiring a fresh owner decision. HCP Terraform and New Relic support username-only selection with a URL exposure warning. ClickUp has a separate guarded approval. Preserve the [exact origin and field restrictions](../../packages/common/src/owner-consent.ts).
- **Unknown** means the check could not assess field availability. A company name, organization URL, human verification prompt or page error provides no credential role. A blocked field would require an actual recognized control that the receiver declined to make selectable.

## Where the 21 checks stopped

| Directory outcome | Screen observed | Count | Sites |
| --- | --- | ---: | --- |
| Check failed | HTTP 403 with verification | 7 | Airtable, Cloudflare, GitLab, npm, Postman, Vultr, WordPress.com |
| Check failed | HTTP 403 with a page error | 2 | Canva, eBay |
| Check failed | HTTP 403 with explicit refusal | 2 | Hugging Face, X |
| Check failed | HTTP 403 with a blank or loading screen | 3 | Etsy, OpenAI, PayPal |
| Check failed | Security check before field discovery | 1 | Hetzner Cloud |
| No fields found | Verification screen | 3 | BrowserStack, Mozilla, Reddit |
| Account required | Organization required | 2 | Okta Developer, OneLogin |
| No fields found | Account page error | 1 | Nintendo |

A follow-up on 21 December 2026 opened the five remaining failures in an ordinary Chrome window from a shared cloud network, twice each. GitLab showed Cloudflare verification and PayPal a slider. eBay showed an error page and Etsy a temporary restriction. Hetzner completed its automatic check but restarted it each time, with and without the extension. None reached a login form. Another network may behave differently. The directory now separates **Human check required** (GitLab, Hetzner Cloud, Mozilla, PayPal, Reddit) from **Refused test browser** (eBay, Etsy). A later capture in the pinned Docker Chrome showed that Reddit served its login form without a check. Our own scan stopped at its 65 components. That limit is fixed, which brings the directory to **92 of 100**. eBay and Reddit forbid automated visits, so no command opens them any more. Use the [owner-assisted check](../../sites/gbb/README.md#refresh-website-compatibility) to assess their real forms.

These are observations in a restricted test browser. A blank screen cannot establish why a site returned HTTP 403. The Hetzner reviewer can retain a stable security screen before Chrome replaces it with an error. It grants no field roles.

## Next investigations

1. **Okta Developer and OneLogin** offer the clearest next step. Okta’s **Sign In With Email** leads to an organization URL prompt. OneLogin asks for the company domain. Synthetic Chrome tests already verify exact host matching and leave the organization box untouched. A real tenant assessment needs an authorized owner to open their own organization sign-in privately. Keep tenant evidence separate from the public entry and never guess a domain.
2. **Nintendo** returned an error on both the official account homepage and direct login. Revisit when there is a working official public entry. Check the destination and actual form before changing the directory link.
3. **Verification and denials** stopped the other 18 checks. Stop at these screens. A future owner-assisted check needs separate agreement. Keep the public result intact until there is reproducible evidence. No field-recognition defect was demonstrated on these screens.

Before a new implementation, agree on the scope with the user and follow the [repository working agreements](../../AGENTS.md). Use Bitwarden as the behavioral reference on local synthetic layouts. Reproduce a specific failure in a failing test first. Preserve the existing credential-release, navigation and submission safeguards. The completed review authorized signed-out discovery only.

## Resume from a clean checkout

Read the [source survey](../../sites/gbb/compatibility.json) together with the [dated reviews and result calculation](../../sites/gbb/src/compatibility.ts). The survey alone misses reviewed follow-up steps. From the repository root, this command prints counts and outstanding site names without contacting any website.

```bash
bun -e '
import { directoryRows } from "./sites/gbb/src/compatibility.ts";
const rows = directoryRows();
const eligible = rows.filter(row => row.selectable.length);
console.log({ total: rows.length, selectable: eligible.length,
  afterStep: eligible.filter(row => row.step).length,
  verified: rows.filter(row => row.verified.length).length });
for (const row of rows.filter(row => !row.selectable.length))
  console.log(row.site, row.state, row.code ?? "", row.denial?.badge ?? row.badge ?? "");
'
```

Run the local checks below with the repository toolchain and Docker Chrome provisioned.

```bash
bun run smoke:site
bun test scripts/test/review-compatibility.test.ts scripts/test/prepared-navigation.test.ts \
  packages/e2e-tests/test/install-layout.browser.test.ts
bun scripts/docker-chromium.ts packages/browser-receiver/test/organization-sign-in.browser.test.ts \
  packages/browser-receiver/test/website-probe.browser.test.ts
```

For an approved public recheck, `bun run review:compatibility` creates a private gallery for the current unresolved rows. The separate `bun scripts/review-entries.ts` checks Nintendo and the Travis CI provider choice. Cookie preparation has its own `bun run review:compatibility --prepare-cookies` command. Use disposable signed-out profiles. Keep the default HTTPS GET and HEAD restriction. Never enter account data, submit forms, accept optional cookies, grant access or complete challenges. Keep screenshots, redirect URLs and browser data out of commits, issues and model prompts.

A targeted review leaves the directory unchanged. Only import a complete ordered 100-site survey using the [refresh procedure](../../sites/gbb/README.md#refresh-website-compatibility). Reproduce any new follow-up roles in two fresh profiles. Recheck the date, site, host, entry URL, initial result and ordered actions before retaining a reviewed outcome. A date change can invalidate earlier evidence. Do not advance the review date wholesale. Report gains and regressions against the same denominator.

## Delivery record

- [Staging smoke fix](https://github.com/salir-se/grokbot-bitwarden/pull/173) verifies the exact versioned receiver ZIP and receipt advertised on the homepage and retains both legacy download checks.
- [Provider review](https://github.com/salir-se/grokbot-bitwarden/pull/174) adds the Travis CI result and documents the Nintendo page error.
- [Failure explanations](https://github.com/salir-se/grokbot-bitwarden/pull/175) adds searchable HTTP and screen badges, marks unavailable evidence as unknown and preserves the Hetzner screenshot.

The combined changes passed 1,713 quick tests, 55 focused tests and four synthetic browser tests locally. Run `bun run format && bun run verify && bun run audit` before pushing future changes. After merge, check the [staging workflow](../../.github/workflows/deploy.yml) for successful promotion and smoke tests, then verify the public directory. A newer main commit can supersede an earlier deployment before promotion.
