# Additional public sign-in pages

The [survey](../../scripts/website-smoke.ts) covers the [original 32](public-release-journeys.md#public-identity-provider-survey), 20 more public sign-in pages and [48 developer tools](proposed-developer-sites.md). The historical results below retain the sample size used on each date. Distinct entry hosts can use a common identity service.

After provisioning [Docker Chrome](../../scripts/docker-chromium.ts), run `bun run smoke:identity --additional` for the 68 additions, `bun run smoke:identity --baseline` for the original 32, or `bun run smoke:identity` for all 100. The command rejects other arguments.

The probe observes the top document after redirects in a fresh profile. It blocks HTTP and requests other than GET and HEAD. It never clicks, enters data or submits a form. A selectable role means the receiver offered a field handle. An unavailable role contributes to recognition only. Neither result proves input or sign-in. Conditions describe a whole page and may apply to unrelated controls.

## Initial observations on 14 December 2026

The first run of the 20 additional entries observed **17 pages**. Three returned HTTP errors. The receiver recognized username on **6 of 9** pages with independent username markers and password on **5 of 7** with password markers. Two pages offered both roles for selection. No page presented an independent one-time-code or WebAuthn autocomplete marker.

| Entry pages | Independent markers | Initial receiver result |
|---|---|---|
| PyPI, Stack Overflow | Username and password | Both selectable |
| Figma | Username and password | Both unavailable |
| Stripe | Username and password | Password unavailable. Username missed |
| Ubuntu One | Username and password | Neither recognized. The page reported a submitter override |
| DigitalOcean | Username and password | Neither recognized. The page reported a non-POST form, obstruction and a transform |
| Asana, HubSpot, Vimeo | Username | Username unavailable |
| Steam | Password | Password unavailable |
| Red Hat, Zoom | None | Username unavailable outside the marker count |
| Mozilla, JetBrains, Kakao, Nintendo, Fastmail | None | No roles reported |
| npm, eBay, Etsy | Unmeasured | HTTP error |

On [Ubuntu One](https://login.ubuntu.com/), the public sign-in form used an explicit same-origin POST. A submitter specified a different same-origin destination through `formaction`. This is a useful case for checking that recognition can report a role while withholding input. The survey alone cannot identify the cause of the DigitalOcean or Stripe mismatches.

## Results after the recognition changes

Two 52-page runs on 14 December 2026 produced the same per-page classifications. The first included the submitter override change. The second also included the [form and code exclusions](password-manager-signals.md). Both observed **43 of 52** entries. Nine returned HTTP errors and remain unmeasured.

| Independent marker | Pages with marker | Recognized | Selectable | Recognized but unavailable | Missed |
|---|---:|---:|---:|---:|---:|
| Username | 27 | 25 | 9 | 16 | 2 |
| Current password | 13 | 11 | 4 | 7 | 2 |
| One-time code | 0 | No evidence | — | — | — |
| WebAuthn autocomplete | 8 | 8 | — | — | 0 |

- The 20 additions now show **7 of 9** username and **6 of 7** password markers recognized. Ubuntu One accounts for both improvements. The alternate action still prevents selection.
- GitHub, LinkedIn, PyPI and Stack Overflow offered both username and password. Another seven pages offered a username only, including Yahoo and Zoho outside the independent marker count. Zoho also advertised WebAuthn through a nonstandard token list.
- DigitalOcean missed both markers and Stripe missed the username. Both pages reported transforms and non-POST forms. Those are page-wide observations and do not establish which condition affected a particular field. The Zoho password marker corresponded to a helper without usable content area in the [original survey](public-release-journeys.md#public-identity-provider-survey). Keep hidden helpers excluded.
- GitLab, WordPress.com, AWS, Cloudflare, PayPal, X, npm, eBay and Etsy returned HTTP errors. No live credentials, submissions or authenticated sessions were used.

The largest gap is between recognition and selection. Before changing input eligibility, isolate each remaining layout on loopback and confirm the form destination, visibility and stability at discovery and focus. A receiver must still refuse any form that could put credentials in the URL. The [versioned input tests](auth-technology-fixtures.md) measure synthetic input independently.

## Repeat after the account-label and input event changes

A third 52-page run on 14 December 2026 reproduced the same 43 observations, nine HTTP errors and all recognition counts. Pinterest was the only page whose result changed. It presented both fields as selectable without the earlier non-POST condition. This brought selectable username markers to **10 of 27** and password markers to **5 of 13**. The [earlier survey](public-release-journeys.md#public-identity-provider-survey) also observed both Pinterest layouts, so this is not evidence that the new label rules improved public site coverage. The discovery-only survey cannot measure application handling of input events. The [controlled form test](password-manager-signals.md#additional-references-from-the-prepared-list) covers that behavior locally.

## Investigating the 40 unresolved entries on 14 December 2026

We compared the [directory snapshot](../../sites/gbb/compatibility.json) against the 12 selectable, 19 blocked, 12 missing and 9 failed results above. We repeated the fixed 52 entry points twice using isolated Docker Chrome profiles with the same discovery probe. Both reruns agreed on every row. Each run found **33 pages with recognized fields**, up from 31. Only 12 offered a selectable field. Four offered both username and password. None established sign-in.

| Original group | Entry pages | Evidence and outcome |
|---|---|---|
| Blocked | Adobe, Asana, Atlassian, Box, Discord, Figma, HubSpot, Notion, Red Hat, Salesforce, Slack, Spotify, Steam, Stripe, Twitch, Vimeo, Zoom | All 17 had a recognized input belonging to a form without explicit POST. Even JavaScript applications can fall back to native GET submission. The extension withholds handles to keep credentials out of URLs. Steam and Stripe now also report the username. |
| Blocked | Facebook | Its visible POST controls were covered and inside an accessibility-hidden region. The probe leaves dialogs untouched. |
| Blocked | Ubuntu One | A button overrides the form destination. The fields remain unavailable. |
| Missing | Amazon | A bare WebAuthn token had suppressed the username. The paired email identifiers now support username selection. This says nothing about a live passkey request. |
| Missing | DigitalOcean | Two paired inputs used a nonstandard autocomplete token. Both are now recognized and blocked. The form lacks explicit POST and the controls were covered. |
| Missing | Okta Developer, OneLogin, Mozilla | The visible text controls were search, tenant selection and a generic field with autocomplete off, respectively. There was insufficient evidence for an account role. |
| Missing | Apple, Reddit | The top document had no visible login control. Both contained an isolated embedded panel. Its contents were outside this survey. |
| Missing | Fastmail, JetBrains, Kakao, LINE, Nintendo | No visible top-level login input appeared. Fastmail presented a sign-in choice. No interactions were attempted. A later step, missing site context or a dependency on a blocked request remains possible. |
| Failed | Cloudflare, eBay, Etsy, GitLab, npm, PayPal, WordPress.com, X | The top-level page returned HTTP 403. The response alone does not establish why access was denied. |
| Failed | AWS | The fixed sign-in entry returned HTTP 400. The survey supplied no tenant or transaction parameters. |
| Previously selectable | Pinterest | Both reruns encountered the previously observed non-POST variant. The change offsets the new selectable Amazon result. |

Independent markers now show **27 of 27** username and **12 of 13** password roles recognized, including blocked controls. The remaining Zoho marker is the empty helper described above. All eight WebAuthn autocomplete markers were reported. No site presented a one-time-code marker, so the survey gives no public evidence for TOTP recognition. The remaining ten missing pages and nine HTTP failures are unknown for successful login. See [the update procedure](../../sites/gbb/README.md#refresh-website-compatibility) and [local teaching workflow](../../packages/browser-receiver/README.md#teach-a-field-in-hosted-chrome).

The diagnostic comparison used only categories such as control type, login intent, form method, obstruction and frame presence. Page-wide observations in later directory imports may refer to a different control. Reproduce the exact pattern with matching and misleading local examples before changing receiver rules.

## Failed checks and email sign-in choices on 16 December 2026

The [AWS sign-in guide](https://docs.aws.amazon.com/signin/latest/userguide/sign-in-urls-defined.html) identifies the [console](https://console.aws.amazon.com/) as the public entry point. With that correction, the 52-site survey changed only AWS. The extension recognized the username and password there. The form lacked explicit POST, so neither field was selectable. A second check of the original nine failures reproduced the AWS result and HTTP 403 responses from Cloudflare, eBay, Etsy, GitLab, npm, PayPal, WordPress.com and X. The survey stops at an HTTP error before running field discovery.

We also reviewed the ten entries with no detected fields for email sign-in choices. Separate browser checks used fresh profiles without entering account details or submitting forms. The [directory](../../sites/gbb/src/CompatibilityPage.tsx) marks these reviewed choices independently of its first-screen results.

| Site | Action | Follow-up observation |
|---|---|---|
| AWS | Sign in using root user email | The receiver recognized the email field and withheld selection on the non-POST form. |
| JetBrains | Continue with email | A regular browser revealed a username field. The restricted survey browser reported no field after the click. |
| Okta Developer | Sign In With Email | The link opened the Okta sign-in step. The receiver reported no selectable role. |

Fastmail showed its form directly in a regular browser. We found no confirmed email choice on the main page for Apple, Kakao, LINE, Mozilla, Nintendo, OneLogin or Reddit. Embedded panels and steps requiring an account remain unassessed.

The [local hosted journey](../../packages/browser-receiver/test/hosted-journey.outcome.test.ts) verified opt-in collection with a synthetic username correction. Denial, a replaced field and private approval left the database empty. Explicit sharing stored one categorized pattern. The separate [storage tests](../../packages/mcp-plugin/test/field-learning.integration.test.ts) covered deduplication, rejection of unexpected metadata and expiry. These tests use an isolated local backend. The public survey never sends training examples.

## Selection after a navigation step on 16 December 2026

The 52-site pass retained all 12 first-screen selections, including four pages with both username and password. Two additional sites offered both fields after one action. Each follow-up used a fresh disposable profile, the discovery-only extension, the same HTTPS and request-method restrictions, and another discovery on the active page. We entered no account details.

| Public entry | First screen | Action and result |
|---|---|---|
| [Facebook](https://www.facebook.com/login/) | Both controls were behind a dialog. | Choosing **Decline optional cookies** revealed selectable username and password fields on two runs. This is a navigation finding. The owner chooses how to handle the dialog. |
| [LINE Store](https://store.line.me/) | The previous direct account URL led to a marketing page. The store provides a public sign-in action. | **Log in** opened the LINE account form. Before the receiver change, only password was selectable. With the new paired-email check both fields were selectable on repeat visits. |
| [Kakao](https://accounts.kakao.com/) | The account homepage started a login flow where the direct login path had yielded no fields. | The receiver first recognized a password and a passkey hint. A follow-up check also identified the username using the matching login identifiers, email prompt and visible current password. The native form lacked explicit POST. Neither credential field was selectable. |

The [reviewed follow-ups](../../sites/gbb/src/compatibility.ts) are separate from the [first-screen survey](../../sites/gbb/compatibility.json). They bring the number of sites with a selectable field on a tested step to 14 and those with both fields to six. No session was verified. The receiver change accounts for the additional username on LINE. It does not automate cookie decisions or sign-in navigation.

The original 22 blocked pages included 20 with non-POST forms, one with an overlay and one with a submitter override. The survey also saw non-POST search forms on pages with selectable logins. A page-wide condition alone cannot establish that the credential field belongs to that form. At that point the receiver required explicit POST on native forms. Declining a dialog cannot resolve an unsafe form method.

## Unnamed controls on 16 December 2026

We rechecked the [52 entry pages](../../sites/gbb/compatibility.json) in disposable signed-out browsers and took private screenshots of all 38 previously unresolved entries. The extension used the same field checks as the owner preview. No credentials were entered. The [synthetic browser tests](../../packages/browser-receiver/test/trusted-fields.browser.test.ts) exercise preparation, native form data and authorization during input separately.

| Public entries | New selection result |
|---|---|
| HubSpot, Notion, Spotify, Twitch | The identifier was selectable. Twitch also advertised a passkey. |
| Pinterest, Steam | The identifier and password were selectable. |
| Vimeo | The email input was unnamed but two other controls on its form had names. Selection stayed blocked. |

Amazon initially returned HTTP 503. A fresh check restored its previous selectable identifier. The reviewed snapshot therefore has 18 first-screen selections and two previously confirmed after a click. Eight sites offered both fields. The other 32 entries include 16 blocked, eight without detected fields and eight HTTP 403 responses. These observations establish no authenticated sessions. The hosted profile still trusts the destination scripts, which can read or alter inputs.

## Cookie preparation and sign-in choices on 16 December 2026

The next pass covered the 32 remaining sites and repeated all 52 entry checks with private screenshots. All first-screen results matched the previous snapshot. Of 52 sites, **21 offered at least one selectable field**. Eighteen did so immediately, one after test environment preparation and two after choosing a sign-in path. Eight offered both username and password. Salesforce was the one new selection. The receiver's credential rules did not change. We entered no account data and verified no public session.

| Test environment preparation | What changed after setup |
|---|---|
| Facebook · Decline optional cookies | Both fields became selectable. |
| DigitalOcean · Decline all → Close | The first choice left a second dialog. Once the second closed, both fields were visible. The receiver could not confirm a safe submission destination. |
| Red Hat · Proceed with required cookies only | The identifier became visible. Its form contained named controls and lacked an explicit method, so selection stayed blocked. |

The [opt-in review command](../../sites/gbb/README.md#refresh-website-compatibility) records both views. The default probe keeps the original screen. A setup action alone gives no credit for selection.

| Sign-in choice | Observed outcome |
|---|---|
| Salesforce · Log in with username | The original email form was blocked. Two fresh profiles confirmed a selectable username on the next screen. Later steps remain untested. |
| LINE · Log in | Both fields remained selectable on repeat checks. |
| AWS · Sign in using root user email | The alternative identifier was also blocked on a form with named controls and no explicit method. |
| JetBrains · Continue with email | The sign-in choices remained visible without a recognized field. |
| Okta Developer · Sign In With Email | The next step requested an organization domain. It is not a username. |

### Why 31 sites remain unresolved

- **15 blocked forms.** Adobe, Asana, Atlassian, AWS, Box, Discord, Figma, Kakao, Red Hat, Slack, Stripe, Vimeo and Zoom have named controls on forms without explicit POST. A native submission could put values in the URL. DigitalOcean has a destination restriction. Ubuntu One has a submitter that changes the destination. Recognition alone cannot lift these restrictions.
- **8 without a recognized main-page field.** Apple embeds sign-in. OneLogin and Okta Developer need an organization domain. Mozilla and Reddit showed human checks. Fastmail and Nintendo showed page errors. JetBrains did not advance to an email field in the test browser.
- **8 HTTP 403 responses.** Cloudflare, eBay, Etsy, GitLab, npm, PayPal, WordPress.com and X remain unassessed. We stopped on denials and human checks.

The 16 December check excluded the [48 later additions](proposed-developer-sites.md).

## Email steps and background requests on 16 December 2026

We repeated all 52 entry checks with the default HTTPS GET and HEAD restriction. Vimeo was the only change. The receiver could now select its username. All 18 earlier immediate selections remained, for **19 first-screen selections**.

In a separate comparison the owner authorized fresh profiles for Fastmail and JetBrains with HTTPS background fetch and XHR requests, including POST and OPTIONS. The browser still blocked non-GET navigation except HEAD. No account data was entered and no form was submitted. Two runs agreed on the following observations.

| Site | Default probe | Isolated comparison |
|---|---|---|
| Fastmail | The page reported a connection error. | The username was selectable. Chrome hid the password from accessibility tools and the receiver withheld it. |
| JetBrains | The email choice did not reveal a field. | **Continue with email** revealed a username. The receiver blocked selection because it could not confirm the submission destination. |

The browser comparison establishes a dependency on loading conditions. It does not identify a specific network call as the cause. The default probe and the browser extension have no new network permissions.

The reviewed total is **23 of 52**. Nineteen qualified immediately, one with background requests, one after cookie setup and two after a sign-in choice. Eight offered both roles. We verified no public sign-ins.

### What distinguishes Vimeo

On 12 of the 13 previously blocked forms with named controls the visible account input itself had a name. On Vimeo the identifier was unnamed. The only other controls were two hidden named text areas and a single unnamed external submit button explicitly linked to the form. The [synthetic Chrome checks](../../packages/browser-receiver/test/trusted-fields.browser.test.ts) verified that native serialization contained only the text areas and the receiver never clicked or submitted. The browser [omits unnamed inputs from its form entry list](https://html.spec.whatwg.org/multipage/form-control-infrastructure.html#constructing-the-entry-list). A trusted site's scripts can still read or copy the username. The [hosted receiver rule](../../packages/browser-receiver/README.md#which-fields-the-hosted-receiver-can-fill) permits only the reviewed username pattern and revalidates the original controls during input. Two independent fresh checks confirmed username selection.

**29 sites remain unresolved.** Fifteen recognize fields but block selection. Twelve have named login inputs, DigitalOcean and JetBrains have destination restrictions and Ubuntu One has a submission override. Six have no recognized main-page field, including the two human checks, and eight returned HTTP 403. All remain in the denominator.

## Named login inputs in synthetic Chrome on 16 December 2026

**The initial network restrictions failed qualification.** Both tested policies stopped every native GET from reaching the local server. Neither kept all synthetic values out of Chrome diagnostics.

The [qualification test](../../packages/browser-receiver/test/named-form-policy.browser.test.ts) reproduces the observed named input types and counts, with unrelated named controls represented by unchecked checkboxes. Seven layouts have only an identifier (Adobe, Asana, Atlassian, Box, Red Hat, Slack and Zoom). Five include a password (AWS, Discord, Figma, Kakao and Stripe). AWS also has a second text field. These are local approximations. They contain no provider scripts and establish no public login or site vulnerability.

Each local HTTPS form omits method and action. The receiver reports unavailable roles and offers no field handles. The fixture itself assigns a different random marker to each field and checks native serialization. The disposable lab extension applies [response header rules](https://developer.chrome.com/docs/extensions/reference/api/declarativeNetRequest) before loading a new document. The control response permits same-origin form submission. The comparison policies append either [a form destination restriction](https://www.w3.org/TR/CSP3/#directive-form-action) or [a sandbox](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Content-Security-Policy/sandbox) that permits scripts and same-origin access but omits form submission permission.

Each row covers 12 layouts and three triggers, for 108 attempts in total. Counts represent attempts in which the observer saw a marker.

| Browser policy | Network URL and server | Document URL and tab history | Chrome diagnostic | Page violation event |
|---|---:|---:|---:|---:|
| Same-origin control | 36/36 | 36/36 | 0/36 | 0/36 |
| `form-action 'none'` | 0/36 | 0/36 | 36/36 | 36/36 |
| Sandbox without `allow-forms` | 0/36 | 0/36 | 12/36 | 0/36 |

- The destination restriction exposed every field marker in Chrome's log event and the page's [blocked URI](https://developer.mozilla.org/en-US/docs/Web/API/SecurityPolicyViolationEvent/blockedURI). The five password layouts exposed their password markers on all three triggers.
- The sandbox kept markers out of these diagnostics for Enter and `requestSubmit()`, but also suppressed the page's submit event. A site that relies on that event may stop working. Direct `form.submit()` still exposed every field marker in Chrome's diagnostic on all 12 layouts, including all five password markers.
- The test observes Chrome's document URL, tab navigation history, network request URL, local server receipt, log entries and page policy events. It reports booleans. It does not establish that a log was persisted, that a third party received it or that a public site would trigger the same path.

Run `bun scripts/docker-chromium.ts packages/browser-receiver/test/named-form-policy.browser.test.ts` with the [pinned browser](../../scripts/docker-chromium.ts). A passing test reproduces the documented failure modes. Reconsider eligibility only with evidence that the candidate protection prevents disclosure on every trigger and preserves the intended sign-in interaction. The initial experiment left production policy and the public survey unchanged.

## Guarding named login steps in hosted Chrome

The [receiver](../../packages/browser-receiver/src/trusted-fields.ts) now separates permission to fill from native submission. It changes only an authorized, focused, eligible form outside a dialog. Chrome honors [the dialog method](https://html.spec.whatwg.org/multipage/form-control-infrastructure.html#form-submission-algorithm) without generating a navigation URL. A script that handles the submit event can still read the named fields. The receiver neither submits nor rewrites the destination to POST. It cannot constrain the website's own JavaScript.

The [Chrome qualification](../../packages/browser-receiver/test/named-form-policy.browser.test.ts) retains the original 108 baseline and policy attempts. The test-only content script also exercises actual discovery, preparation and authorized input. The following 96 additional attempts produced no marker in network URLs, the server query, current URL, history, Chrome log entries or policy violation events.

| Local exercise | Attempts | Observation |
|---|---:|---|
| Twelve original layouts with the guard | 36 | No native navigation. Enter and requestSubmit delivered submit events. |
| Twelve variants with reviewed label, visibility and button patterns | 36 | All three triggers kept markers out of URLs. Scripts could read the expected entries. Enter produced no submit event on the two variants without a submit button. |
| Method removed after input | 12 | Direct submission could navigate with an empty entry list. |
| A submit button switched to GET after input | 12 | The override could navigate without the entered values. |

The [negative cases](../../packages/browser-receiver/test/trusted-fields.browser.test.ts) cover denial, changed ownership, control replacement, changed names, CSS changes at preflight and method or submitter changes. The test uses a trusted local page. Site code can copy data, suppress listeners or implement a different request. An application that relies on native navigation or inspects the method may need a different sign-in path.

### Signed-out recheck of the twelve entries

On 16 December 2026 the discovery-only extension tested all twelve public entry pages without credentials. Each gain was confirmed in at least two fresh profiles. Red Hat was checked again after choosing required cookies only. These observations measure selectable fields and do not establish that the website handles a filled value or that a user signed in.

| Sites | Result |
|---|---|
| Asana, Box, Slack | Username selectable |
| Discord, Figma | Username and password selectable |
| Adobe, Atlassian, Zoom | Identifier selectable while the password stays hidden. The receiver never advances the page. |
| AWS | IAM username and password selectable. Account ID remains manual. The root user choice was not rechecked. |
| Kakao | Account and password selectable with matching login labels and a Log In button. |
| Red Hat | Login selectable after keeping only required cookies. |
| Stripe | Email and password selectable with corroborating labels. The remember-me checkbox stayed checked. |

The follow-up compared all seven remaining layouts with the previous receiver, then repeated each check twice with the final receiver in fresh signed-out Chrome profiles. Both runs agreed on all ten visible fields. On Zoom and Stripe the same fields were selectable before and after declining optional cookies. Their badges document the setup. Red Hat required the extra step. Only the local synthetic tests exercised input and native submission.

At that point the [directory](../../sites/gbb/compatibility.json) had **35 of 52** entries with selectable fields, including thirteen with both roles. Thirty qualify immediately, one with background requests, two after cookie preparation and two after a sign-in choice. Three remained blocked, six lacked recognized fields and eight returned HTTP 403. The other 45 entries retained their earlier observations. No public sign-in was verified.

### Fragment actions and a separate recovery destination

The [Chrome tests](../../packages/browser-receiver/test/named-form-policy.browser.test.ts) added two layouts with an omitted method and a literal `action="#"`. The six unprotected control submissions exposed their synthetic markers in URLs. Six authorized inputs with the guard in place kept markers out of the monitored URLs, history, server queries, policy events and browser log. Four additional cases cleared the fallback entries after a method reset or a GET override. These 16 cases bring the navigation comparison to 220 attempts.

The separate Ubuntu One qualification used two local HTTPS endpoints. In the native control, both Log In and Forgot your password? sent the synthetic email and password markers in the POST body. The receiver withheld both fields on a fresh page and left their values empty. This demonstrates the browser behavior in the replica. We did not submit the public form or assess how the real service handles recovery data.

Two fresh signed-out runs on 16 December 2026 agreed for all three sites. The entry observations stayed unchanged. The [reviewed follow-ups](../../sites/gbb/src/compatibility.ts) record the new selectable roles.

| Page | Preparation | Result |
|---|---|---|
| DigitalOcean | Decline all, then Close | The cookie dialogs initially covered both controls. Email and password became selectable together. |
| JetBrains | Isolated HTTPS background requests, then Continue with email | Only the identifier was selectable. The default restricted probe stayed on the sign-in choices. |
| Ubuntu One | None | Both fields stayed blocked because the recovery submitter specifies another destination. |

The directory now shows **37 of 52** sites with selectable fields, including 14 with both roles. Thirty qualified immediately, three after cookie setup, two after a sign-in choice alone, one after background loading alone and one after both loading and a choice. Ubuntu One remains blocked. Six entries have no recognized field and eight returned HTTP 403. The other 49 entries retain their earlier evidence. No public sign-in was verified.

### Ubuntu One autofill and submission

On 16 December 2026, two local runs with the original [Bitwarden Chrome extension 2026.11.1](https://github.com/bitwarden/clients/releases/tag/browser-v2026.11.1) filled both fields through manual Fill, with and without the recovery button. Neither fill submitted the form. Bitwarden provided the reference for autofill. The login-only submission guard belongs to Grok Bot.

The [Chrome regression test](../../packages/browser-receiver/test/named-form-policy.browser.test.ts) compares unguarded and approved input on a local HTTPS replica. Without protection, either button sent both markers. With the hosted receiver, declined input left both fields blank. Approved input populated both without submission. Recovery attempts during and after input, a changed endpoint and a replacement login button could not submit the form. Only the original Log In action sent a POST containing both markers. This test covers native form behavior. A trusted website can still read fields and send its own requests.

The [52-site survey](../../sites/gbb/compatibility.json) repeated all entry checks in signed-out Chrome with private screenshots. The only change was Ubuntu One, where two fresh profiles showed selectable email and password fields. All five cookie preparation checks also reproduced their expected roles. The other four follow-up results retain their earlier evidence.

**38 of 52** sites have a selectable field and 15 offer both roles. There are 31 immediate results, three after cookie preparation, two after a sign-in choice alone, one after background loading alone and one after both loading and a choice. Six sites had no recognized main-page field and eight returned HTTP 403. No public credentials were entered and no sign-in was verified.

### Apple Account on 17 December 2026

The main document exposed no login field. In the direct sign-in frame the required text field used a floating “Email or Phone Number” label referenced by the input. The label itself was marked as hidden to accessibility tools. The frame container also used a static horizontal translation. The [synthetic Chrome test](../../packages/browser-receiver/test/apple-frame.browser.test.ts) covers these together, including refusal if the label or frame changes. The owner must have a saved login matching both origins.

Two fresh signed-out Chrome profiles independently selected the username and highlighted that field alone. Neither entered data. All 52 entry screens were captured privately and Apple was the only changed result. The five cookie preparation checks repeated successfully. The earlier sign-in choices and isolated background-loading comparisons remain dated 16 December.

The [directory](../../sites/gbb/compatibility.json) now has **39 of 52** sites with selectable fields, 15 with both roles. Of these, 32 qualified immediately, three after cookie setup, two after choosing a sign-in option, one after background loading alone and one after both loading and a choice. Five showed no login field and eight returned HTTP 403. No public sign-in was attempted.

### Organization sign-in on 17 December 2026

Okta Developer’s email link opened an organization URL prompt. OneLogin asked for a company domain. Neither prompt identified a user. The receiver now lets the user open a company site from either portal in a new tab. In a [local HTTPS test](../../packages/browser-receiver/test/organization-sign-in.browser.test.ts), each portal stayed untouched, the popup rejected a lookalike address and the new site exposed username and password. The first highlighted run stopped after one field because removing the preview changed the document during input. Deferring that removal until the synchronous checks finish keeps the mutation guard intact. The receiver entered both generated markers on each local form without submitting. [Separate source tests](../../packages/mcp-plugin/test/unlock-controller.test.ts) verified that a sibling company could neither discover nor receive the saved login under the default policy.

All 52 public entry checks matched the previous snapshot, and the five cookie checks were repeated. The [directory](../../sites/gbb/compatibility.json) remains at **39 of 52** with a selectable field on a reviewed step. The two local journeys are excluded from this total. Testing the next public step requires an authorized organization sign-in address for each provider.

### Developer expansion on 17 December 2026

We repeated all 100 entry checks in disposable, signed-out Chrome profiles with private screenshots. The first 52 [snapshot rows](../../sites/gbb/compatibility.json) were unchanged. We checked the public destinations for aliases and found no duplicate login host among the observed pages. Failed navigations cannot establish which identity service would have handled sign-in.

| Sample | Selectable immediately | Selectable after an extra step | Blocked | No fields found | Check failed |
|---|---:|---:|---:|---:|---:|
| Original 52 | 32 | 7 | 0 | 5 | 8 |
| Developer additions | 15 | 2 | 18 | 5 | 8 |
| All 100 | 47 | 9 | 18 | 10 | 16 |

In total, **56 sites** offered at least one selectable field and **21** offered both username and password. We repeated the five cookie checks. Three sites needed that preparation to qualify. Four needed only a sign-in choice, one needed background requests and one needed both a choice and background requests. The two background comparisons and the earlier LINE and Salesforce follow-ups retain their 16 December evidence dates. The restricted probe did not repeat those background comparisons.

Two fresh visits each confirmed the email choices on Cursor and Perplexity. Netlify, Railway and Linear also revealed fields twice, but those controls remained blocked. The [ranked demo guide](proposed-developer-sites.md) distinguishes these results from pages where no field appeared. Fourteen checks returned HTTP 403. Chrome showed blocked navigation on Hetzner Cloud and HCP Terraform. We kept both failures and excluded a Terraform password-reset page from the sample. No credentials were entered or sessions verified.

### Developer login follow-up on 17 December 2026

We repeated all 100 first screens in fresh, signed-out Chrome profiles. The original 52 kept their results. Eleven additional sites exposed a selectable field immediately. Netlify, Railway and Linear qualified after the email choice. Aiven and Heroku qualified after cookie setup. These changes resolved 16 of the 18 blocked developer layouts. Two more sites, CircleCI and Maven Central, offered an identifier on a separate login host after cookie rejection and a sign-in choice. Snyk’s company SSO option revealed a selectable email address on the same host. We checked each new follow-up twice. CircleCI still showed a human check.

| Sample | Selectable immediately | Selectable after an extra step | Blocked | No fields found | Check failed |
|---|---:|---:|---:|---:|---:|
| Original 52 | 32 | 7 | 0 | 5 | 8 |
| Developer additions | 26 | 10 | 2 | 2 | 8 |
| All 100 | 58 | 17 | 2 | 7 | 16 |

Of **75 selectable sites**, 27 offered both username and password. Five sites needed cookie preparation, ten needed a sign-in choice, one needed background requests and one needed both a choice and background requests. The earlier dated follow-ups above still apply. The private gallery contains the signed-out checks. No credentials were used on public pages and no sessions were verified.

The [Chrome tests](../../packages/browser-receiver/test/named-form-policy.browser.test.ts) exercise synthetic input on fourteen additional guarded layouts. A [separate focus check](../../packages/browser-receiver/test/trusted-fields.browser.test.ts) covers the Docker Hub floating label. Heroku needed only cookie preparation. The receiver leaves New Relic’s explicit GET and ClickUp’s cross-origin base blocked. Neither the HTTP denials nor the blocked navigations establish whether a field would qualify in an authorized browser.

### Prepared browser comparison on 17 December 2026

We reran Hetzner Cloud and HCP Terraform in separate signed-out profiles with [the opt-in comparison](../../scripts/review-prepared.ts). The standard probe continued to block both automatic POST navigations. We retained the original [entry survey](../../sites/gbb/compatibility.json) and kept screenshots private.

| Site | Prepared result | What the reviewer saw |
|---|---|---|
| Hetzner Cloud | Check failed | The accounts page was checking whether the visitor was a robot. The browser blocked the verification request before a login form appeared. |
| HCP Terraform | Fields blocked | Two fresh runs allowed one automatic session check each. Both displayed Email or Username. The form explicitly uses GET, so the extension withheld autofill to keep the identifier out of a URL. |

The reviewed total remains **75 selectable**, with **3 blocked**, **7 without detected fields** and **15 failed checks**. Only these two sites were rechecked. No account data was entered and no session was verified.

## Owner-approved username checks on 17 December 2026

On local replicas, Bitwarden filled the username without submitting. Continuing via Enter, the submit button or native submission exposed the synthetic identifier in URLs, history and requests. Suppressing native navigation prevented that exposure but also stopped the next step. The [Chrome regression tests](../../packages/browser-receiver/test/owner-get.browser.test.ts) exercise GBB with intercepted requests and synthetic values. Only the exact top-level form can receive a username after approval. The extension leaves submission to the user.

Two new signed-out visits per site showed a single username with the GET warning. New Relic exposed the email field directly. HCP Terraform needed the isolated automatic session check once per profile. Its standard check still failed. Neither site received account data or a login submission. Screenshots remain private.

The directory now counts **77 selectable** including **2 requiring fresh username approval**, **1 blocked** (ClickUp), **7 without detected fields** and **15 failed checks**. The other 98 entries retain their earlier observations. These checks do not verify a session.

## ClickUp and the remaining 23 checks on 17 December 2026

We repeated all 23 unresolved checks in fresh signed-out Chrome profiles. The earlier Bitwarden comparison selected the two ClickUp controls on a synthetic replica. GBB recognized them but rejected the document's asset base. The real form has no action or method. Chrome resolved the form action to the application document even with the separate asset base. Neither input has a name, and removing the base alone did not satisfy the existing label rules.

The [new rule](../../packages/browser-receiver/src/clickup-login.ts) pins the page, the asset base, the resolved form destination and all four controls. An active allowance cannot approve the release. Intercepted Chrome fixtures confirmed the navigation guard before input, no automatic submission and refusal on a lookalike origin. After a change during the first edit, the receiver stopped before writing the second field. Site scripts can still read input. Two independent public rechecks identified both roles with the owner approval warning. We entered no account data and did not submit the form.

This raises field selection to **78 of 100**, including three sites requiring a fresh owner decision. No entry remains in the blocked category. Seven had no eligible fields. BrowserStack, Mozilla and Reddit showed verification, Nintendo showed an error, Okta and OneLogin required an organization and Travis CI offered provider choices. Fourteen pages returned HTTP 403. The prepared Hetzner check confirmed a verification page after the restricted probe could not capture it. We left the verification steps untouched. These checks do not verify a session.

### Provider and account entry follow-up, 17 Dec 2026

The Travis CI entry and its provider picker had no login fields. After declining optional cookies and choosing **Sign in with GitHub**, two independent signed-out Chrome profiles reached the GitHub login screen for Travis CI. The receiver could select the username and password there. GitHub hosts the fields. The redirect was intermittent. A later fresh profile timed out after the provider choice and contributed no field evidence. We entered no account data, granted no permissions and did not verify a session. The directory now counts 79 of 100 sign-in paths with a selectable field, including one via an external provider. GitHub also has its own directory entry.

Both the Nintendo account homepage and its direct login link returned a page error before showing a form. Six entries still have no selectable fields and 15 checks failed. The [private entry review](../../scripts/review-entries.ts) keeps the original HTTPS GET and HEAD restriction and does not change the public results automatically.
