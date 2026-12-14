# Public release journey review

**Decision for the first stable release** — hold broad website autofill. The candidate's [default companion](../../README.md#project-status) records decisions. The [staging-only browser integration](../../packages/mcp-plugin/src/index.ts) has a working local path with known restrictions. Protected native delivery remains gated. The [operator checklist](../runbooks/operator-ga-checklists.md) tracks the separate publication, platform, approval, isolation, recovery and deployed-account evidence.

## How many journeys are covered?

This review proposes **25 user outcomes** for the hosted browser experience. It does not count test functions, sites or the repository's wider user stories. Each row has one evidence level. Twenty-one outcomes are exercised within one local MCP journey, two have narrower tests, and two lack the requested end result. This is a risk checklist without traffic weights. A successful discovery, input, accepted form post and authenticated session are four different results.

### Twenty-one outcomes checked through the simulated Grok Bot client

Run `bun scripts/ci/provision-keycloak.ts` then `bun run test:docker-oidc` with the [pinned disposable images](../../scripts/docker-vault-journey.ts) available locally and no deployed-service override. The [hosted test](../../packages/browser-receiver/test/hosted-journey.outcome.test.ts) drives MCP, a local Worker and Durable Object, the owner page, an unpacked hosted receiver, two Chrome profiles and a disposable Vaultwarden account. The test adapts the vault upstream and scripts owner decisions. It needs no Grok Bot account. The separate `bun run test:docker-vault` verifies two direct actor examples and does not increase this count.

| # | Owner or agent outcome | Evidence |
|---|---|---|
| 1 | Connect the owner and enroll a new receiver | Admit and unlock, confirm one code, receive key acknowledgement |
| 2 | Choose the correct account for a site with two matches | Temporary handles distinguish the entry with an authenticator |
| 3 | Approve a combined username and password fill | Two input roles reach a form in an open shadow root inside a same-origin frame |
| 4 | Approve a separate authenticator fill | The selected account supplies a code. The local verifier checks the final combined submission |
| 5 | Repeat login and code with a one-hour allowance | No manual prompt on the repeated operations and no activity extension |
| 6 | Retry a completed request without duplicate input | Reused keys return the recorded outcomes. The page observes exactly six input events for two rounds |
| 7 | Stop allowing and deny the next request | A late valid selection after denial produces no input or POST |
| 8 | Follow an SSO redirect, complete sequential username and password steps, and return | The wrong origin receives no handles. Two approved provider POSTs match and a redirect returns to the application without a cross-origin POST |
| 10 | Use a changing, form-less login | The password step replaces the username, requires fresh discovery and approval, and produces one matching POST |
| 11 | Avoid registration, address and card controls | Adjacent new-password, street-address and payment fields remain empty with zero input events |
| 12 | Refuse a replaced field | The website replaces a selected username control while automatic consent is active. The operation and retry are refused without input or POST |
| 13 | Recover from no eligible application account | The workspace has no matching vault entry. Its SSO provider has two. The agent discovers and selects there |
| 14 | Resolve ambiguity during automatic consent | The operation stops for an account choice. A changed choice conflicts on the same key. A fresh operation succeeds |
| 15 | Disconnect during approval | A late approval and selection are refused, the form stays empty and the account list becomes unavailable |
| 16 | Survive owner backgrounding and resume safely | Freezing the owner page suspends discovery and refuses a ready request with zero input or POST. After thaw the original request stays refused and a fresh one fills once. Physical devices remain unverified |
| 17 | Handle a lost acknowledgement without replay | The browser drops the success reply after one username event. The site clears the field. Retries stay uncertain with no second event or submission |
| 19 | Finish an OpenID Connect flow and verify the application session | [Keycloak](../../packages/login-lab/README.md) checks credentials, then a separate OTP. The application validates the code exchange and signed identity. A fresh session request changes from 401 to 200 |
| 20 | Choose an organization to start SSO | The lab routes one configured workspace to a separate provider site. The selector offers no credential fields. Missing, ambiguous and unknown organizations are refused in [application tests](../../packages/login-lab/test/oidc.test.ts) |
| 21 | Distinguish the requested second factor after password entry | The local site accepts the password. SMS, email and recovery prompts receive no role or input even during an allowance. The authenticator prompt becomes eligible |
| 22 | Fill a segmented authenticator challenge | Eight boxes share one handle. A retry leaves exactly one input event per box. The site accepts the submitted code. [Chrome tests](../../packages/browser-receiver/test/segmented.browser.test.ts) also cover leading zeros, six boxes, mixed purposes and uncertain partial input |
| 25 | Recover a missing username and reach a protected invoice | Supported in the [local staging-profile journey](../../packages/browser-receiver/test/hosted-journey.outcome.test.ts). The simulated agent points to Member ID. The owner reviews the field and allows a fresh login fill separately on the access page. The agent clicks Sign in. A new request for the invoice changes from 401 to 200. No popup interaction during recovery. |

Rows 1–6 had test logic at base revision `cb97baa`. Its hosted run failed because the owner added room generation metadata to the strictly parsed hosted source message. The [fixed sender](../../packages/common/src/owner-source/session.ts) preserves ordinary room generation checks and uses the separate hosted signing generation. Rows 7–8 add terminal and navigation assertions. The redirect fixture tests browser boundaries only. It issues no OAuth tokens and establishes no relying-party session.

The ordinary `bun run test:docker-hosted` exercises 18 of these outcomes. Rows 13, 19 and 20 require the [OIDC extension to the test](../../packages/browser-receiver/test/fixtures/oidc-journey.ts) and run only locally. The default run targets Keycloak 26.8.2. Repeat with `bun scripts/ci/provision-keycloak.ts --previous` and `bun run test:docker-oidc-previous` for 26.8.1. Both use a pinned provider with a disposable realm. The TLS bridge sets a strict-origin referrer policy so Chrome includes the provider origin on same-site form POSTs. This checks one application, realm, theme and organization configuration. It does not qualify public tenants.

### What recovery covers

Journey 25 starts with an already paired, unlocked source set to **Ask every time**. The first discovery finds a password but cannot assign the username. A decline or replaced field leaves the inputs untouched. The reviewed mapping works once on that document and is consumed before submission. The [staging receiver guide](../../packages/browser-receiver/README.md#teach-a-field-in-hosted-chrome) lists eligible labels and limits. This proves a local synthetic sign-in. It adds no public website to the compatibility directory.

The same journey checks [optional pattern sharing](../../packages/browser-receiver/README.md#contribute-a-pattern-for-review). The owner can contribute a categorized username example for future review. Duplicate confirmations produce one backend row. Sharing leaves the one-attempt limit in place. A future visit still needs fresh recognition and the appropriate fill permission.

### Two outcomes with partial evidence

| # | Desired outcome | Strongest evidence and missing step |
|---|---|---|
| 9 | Install or update and restore a working connection | [Two unpacked builds](../../packages/browser-receiver/test/hosted-update.browser.test.ts) in one Chrome profile reject the spent invitation and accept fresh pairing. [Enrollment rules](../adr/0043-single-code-enrollment-and-shared-connection-status.md) require a new grant after replacement. A distributed upgrade between release versions remains unverified |
| 18 | Recognize a passkey offer and defer to a human | The simulated client sees WebAuthn autocomplete and leaves the field untouched. A [test-only Chrome proxy](../../packages/browser-receiver/test/passkey-request.browser.test.ts) observes and refuses a real local request. The shipping extension does not observe active WebAuthn requests |

### Two end results still unverified or unsupported

23. Complete a website passkey assertion with genuine user verification and independent relying-party validation. [Signing remains unavailable](../architecture/website-passkeys.md).
24. Verify the deployed release with a real Grok Bot connection, phone approval, a disposable provider account and confirmed application state.

## Provider versions tested in Chrome

Pins were checked on 14 December 2026. Previous means the preceding stable version in release order by version number, excluding previews and later backports on older lines. These are local results with different levels of evidence.

| Provider | Current | Previous | Observed outcome for each version |
|---|---|---|---|
| [Keycloak](https://github.com/keycloak/keycloak/releases) | 26.8.2 | 26.8.1 | 173 assertions passed per run. Local OIDC login, separate TOTP and independent session verification |
| [Dex](https://github.com/dexidp/dex/releases) | 2.46.1 | 2.46.0 | Stock authorization page. Username and password received the correct synthetic input exactly once. No submission or account |
| [Okta Sign-In Widget](https://github.com/okta/okta-signin-widget/releases) | 7.54.0 | 7.53.0 | Classic Engine configuration. Username and password selectable. No input |
| [Auth0 Lock](https://github.com/auth0/lock/releases) | 15.0.2 | 15.0.1 | Embedded database connection with simulated configuration. Username and password selectable. No input |

Provision Docker Chrome once with `bun scripts/ci/provision-docker-chromium.ts`. For Dex run `bun scripts/docker-dex.ts --provision` followed by `bun run test:docker-dex`. The [Dex harness](../../scripts/docker-dex.ts) uses a loopback provider without users and blocks every submission. The [widget harness](../../scripts/widget-smoke.ts) runs with `bun run smoke:widgets`. It fetches versioned JavaScript and CSS from provider CDNs, verifies exact SHA-256 digests and serves them on loopback. Chrome receives local configuration and no tenant credentials. A digest mismatch fails the check. Review the vendor release and assets before updating a pin.

The [template matrix](auth-technology-fixtures.md) separately covers fourteen versioned identity families including Keycloak and ten other application, framework or CMS families. The [six new families](more-auth-technologies.md) include Shibboleth, Logto, Gitea, Kanidm, Nextcloud and Tomcat. It uses two snapshots per family and an older Authelia comparison. With Dex, Okta and Auth0 this gives 17 distinct identity implementations and 27 total technologies. Count the Keycloak templates and container only once. The recurring E2E job checks the real provider and widget pairings above. The regular browser suite checks the reduced template fixtures.

## Public identity provider survey

Run `bun run smoke:identity --baseline` after provisioning the [pinned Docker Chrome image](../../scripts/docker-chromium.ts). The [fixed sample](../../scripts/website-smoke.ts) starts from 32 public account entry points. Run `bun run smoke:identity` for all 52 including the [20 additional sites](website-sample-expansion.md). These are current hosted pages. They do not expose a reproducible site release history. No client IDs, tenant configuration or OAuth consent is supplied.

Each entry starts a fresh container with a private browser profile and a read-only probe mount. The test-only extension runs the receiver's actual discovery classes with no pairing or input commands. It installs browser rules blocking HTTP and methods other than GET and HEAD before navigation. These restrictions can affect rendering. The harness only navigates, waits and observes. It compares role and condition sets at 1.25-second intervals after a five-second grace period. Two consecutive matching observations are required. Empty pages get the full 15-second window to render. A changing final sample is reported as unstable. It never clicks, enters data, submits or tries to pass a challenge. The top document reached after redirects is compared in one tab at 1440 × 1000. Pages that require an action, a popup, a nested login, consent, a particular region or an account may have no observable markers.

The independent marker check uses rendered input types and browser-parsed autocomplete tokens. It may include a covered control or a zero-content helper with padding. It is intentionally broader than receiver eligibility and can miss fields identified only by name. Counts compare **page-level presence** of a role on the same document. They are not per-field precision, recall or proof of a fill. Field conditions are diagnostic observations across the page, without labels, selectors or values. A successful command means evidence was collected. Check individual results and missing observations separately.

### Observations on 14 December 2026, Stockholm time

| Public entry | Receiver result |
|---|---|
| Google, Auth0, Proton | Username available |
| Microsoft Entra, Dropbox | Username available and WebAuthn autocomplete present |
| GitHub | Username and password available |
| LinkedIn | Username and password available and WebAuthn autocomplete present |
| Yahoo | Username available outside the independent marker check |
| Salesforce, Atlassian, Slack, Box, Notion, Spotify | Username recognized. Non-POST forms receive no selectable handle |
| Adobe, Twitch | Username unavailable on non-POST forms. WebAuthn markup present |
| Amazon | WebAuthn autocomplete only |
| Discord | Username, password and WebAuthn markup recognized on a transformed panel. Default GET prevents input |
| Pinterest | Both roles recognized. Some loads provide selectable fields and others use a non-POST form |
| Facebook | Username, password and WebAuthn markup recognized behind an overlay. Inaccessible controls receive no handles |
| Zoho | Username selectable and WebAuthn markup detected via a nonstandard token list. The broad password marker had no usable content area and remains excluded |
| Apple, Okta Developer, OneLogin, Reddit, LINE | No marker or eligible field on the observed entry page |
| GitLab, WordPress.com, AWS, Cloudflare, PayPal, X | HTTP errors. Unmeasured |

In two surveys, the same 26 of 32 entries produced observations. Among pages with independent markers, username recognition reached **18 of 18**, with **7–8 selectable**. Password recognition reached **5 of 6**, with **2–3 selectable**. WebAuthn markup was recognized on **8 of 8**. Outside those denominators the receiver offered a username on Yahoo and Zoho and reported passkey markup on Zoho. These results include inaccessible roles. None of the public sites received input.

Pinterest accounted for both ranges. The first run offered both fields. The next observed a non-POST form and withheld both handles. A preliminary probe also missed Discord during a transition. Both subsequent surveys recognized its controls after the page settled. In the second survey we extended the wait for initially empty pages and added a veto for masked one-time password fields. All other per-page classifications matched. The receiver rechecks eligibility before input.

On the original 18 entries, recognized pages rose from 9 to 11 for username, 2 to 4 for password and 4 to 6 for WebAuthn markup. The additional evidence for Discord and Facebook does not make either page eligible for autofill. The receiver still requires an unobstructed control, and native forms need an explicit same-origin HTTPS POST.

No initial page provided a one-time-code marker, so public TOTP recognition is unknown. The original [single-code Chrome cases](../../packages/browser-receiver/test/trusted-fields.browser.test.ts) recognize six of 26 controls and decline 20. Additional controls exercise explicitly labelled authenticator fields and non-login forms based on the [password manager comparison](password-manager-signals.md). The [segmented cases](../../packages/browser-receiver/test/segmented.browser.test.ts) cover three successful layouts and 39 negative or interrupted scenarios. Generic or localized prompts still need site context. The separate WebAuthn test verifies refusal in a local test build.

## What would justify a stable claim?

Prioritize a real application-initiated test for each identity provider with authorized test accounts. For an OAuth or OpenID Connect flow, verify provider origin changes, account picker, redirects, callback and authenticated application state independently. Record credentials nowhere in test evidence. Require zero unintended inputs on negative controls, no automatic replay after uncertain input and no input following denial, lock or revocation. Keep unsupported destinations on owner handoff. Measure outcomes separately by provider, stage and browser version, with blocked or unavailable cases explicit. A 90% usage claim also needs representative traffic weights and a defined denominator.

## Repository settings

Repeat with `bun scripts/github-governance.ts` using read access. A gap or unknown result exits nonzero. Read-only GitHub API observations on 14 December 2026 in Stockholm, before these local changes reached any remote. These settings can change independently of the source tree.

- [Main branch](https://github.com/salir-se/grokbot-bitwarden/settings/branches) reported no protection, no applicable branch rules and no required checks. Require reviewed changes and successful CI before merge. The local release workflow checks cannot enforce pull request review.
- GitHub reported 32 unknown-owner entries across 16 lines of [CODEOWNERS](../../.github/CODEOWNERS). The repository team list returned no matching maintainers, security or platform slugs. Confirm the intended team identities, visibility and repository write access before enabling required owner review.
- [Actions permissions](https://github.com/salir-se/grokbot-bitwarden/settings/actions) defaulted to read, with the combined create-and-approve pull request option enabled. Review automation privileges against the independent review requirement.
- Only [staging](https://github.com/salir-se/grokbot-bitwarden/settings/environments) was listed. It had two configured reviewers and prevented self-review. A production environment with equivalent review controls still needs provisioning and verification.
