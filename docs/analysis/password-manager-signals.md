# What to track when a login page changes

The comparison below uses source snapshots reviewed on 14 December 2026. These are engineering references. The receiver uses its own rules and tests. No third-party detection code, models or site lists are bundled.

| Source | Signal worth testing | Receiver decision |
|---|---|---|
| [Bitwarden form qualification](https://github.com/bitwarden/clients/blob/1d45bb7d1740e344924ae30334a3b7fa7173eea6/apps/browser/src/autofill/utils/qualification.ts#L230-L297) | The surrounding form, sibling fields and headings can distinguish login from other requests for an email address. | Check the actual form owner for a search role or newsletter and mailing-list identifiers. Keep an independent login on the same page eligible. Do not select a field from heading text alone. |
| [KeePassXC-Browser code fields](https://github.com/keepassxreboot/keepassxc-browser/blob/71e0c3f5b061cf29e4adcfc93476ef06f67d4f5e/keepassxc-browser/content/totp-field.js#L77-L104) and [segmented controls](https://github.com/keepassxreboot/keepassxc-browser/blob/71e0c3f5b061cf29e4adcfc93476ef06f67d4f5e/keepassxc-browser/content/fields.js#L124-L148) | Field capacity, type, input mode, group shape and unrelated code purposes can disambiguate a challenge. | Reject explicit coupon, promo and discount code fields and email keyboards for TOTP even with an OTP hint. Require an authenticator label for a generic code identifier without a standard hint. A segmented challenge still requires six or eight eligible controls and an explicit first-box hint. |
| [Proton Pass detector](https://github.com/ProtonMail/WebClients/blob/2de0bacaeea12f3f9e5dea742f441098b3795302/applications/pass-extension/src/app/content/services/detector/detector.service.ts#L126-L168) | Group fields with their containing forms, including across shadow boundaries, and distinguish login, registration and password changes. | Retain exact form and root bindings. Recheck purpose after focus. Refuse masked verification tokens and repeated or confirmation passwords. Do not break ties by guessing the most likely login. |

## Additional references from the prepared list

| Source | Relevant behavior | How the hosted receiver uses the finding |
|---|---|---|
| [Smart Form Filler](https://github.com/imransdet/smart-form-filler/blob/31b44e735afa5cac3f210827d1ba66aca18bbe37/content/locator-engine.js#L24-L59) | Checks ARIA references and native label associations. | Require an exact username label to qualify ambiguous `account` or `identity` text inputs. A placeholder or description alone cannot qualify them. |
| [FormMirror scanning](https://github.com/ehfuzzz/formmirror-extension/blob/a66235bc5414d4d0da518ecf4c954a5a58fec5ff/src/core/dom-scan.ts#L56-L96) and [input](https://github.com/ehfuzzz/formmirror-extension/blob/a66235bc5414d4d0da518ecf4c954a5a58fec5ff/src/core/fill.ts#L163-L185) | Considers multiple label sources and invokes the native value setter. | Reject conflicting label evidence and repeat checks during focus. Keep the existing native setter. Do not retain labels, screenshots or field profiles. |
| [Input Filler](https://github.com/ashrafiucse/input-filler/blob/77d33535fbf33707ae9ffe8c52a16bd9c2262df9/src/lib/fillers.ts#L28-L55) | Sends text edits as `InputEvent` and uses the native setter. | Dispatch a bubbling, composed synthetic `InputEvent` once per approved control without attaching credential data, followed by the existing change notification if checks still pass. |
| [Simple Form Fill input tests](https://github.com/sblask-webextensions/webextension-simple-form-fill/blob/81e0c72077ab36e7bfda25805973ca8b75dca18b/e2e/insert-item.spec.js#L7-L39) and [worker lifecycle test](https://github.com/sblask-webextensions/webextension-simple-form-fill/blob/81e0c72077ab36e7bfda25805973ca8b75dca18b/e2e/lifecycle.spec.js#L8-L30) | Tests focus, insertion effects and service worker restarts. | Check that the application receives exactly one edit per control. Continue to refuse nonempty targets and reject replay after a consumed operation. |
| [Form History Control II](https://github.com/stephanmahieu/formhistorycontrol-2/blob/f689a2051f6abd6e0c19550d5caef40c06d4f8a5/content/collectFormData.js#L766-L779) | Its text-field history filter excludes password inputs. | Recording form history would still expose usernames or one-time codes in text fields. Do not capture history or restore prior input. |
| [SmartForm search detection](https://github.com/ChirayuDodiya/SmartForm/blob/c15d13408c386ac5e1a18fa53ebccee39fcd4d77/src/content/detector.ts#L101-L168) | Checks search semantics alongside field attributes. | The receiver excludes search inputs and native forms marked with a search role. Testing search boxes outside native forms is a useful follow-up. |

The supplied `abufarhad/AutoFillBot` repository returned HTTP 404 from GitHub on 14 December 2026. Its features and license could not be verified. No recording or replay behavior was adopted.

In the [controlled login test](../../packages/browser-receiver/test/trusted-fields.browser.test.ts), the page listens for text edits on a local form. With generic events the DOM held three expected values but the listener accepted zero edits. With the new event type it accepted three edits, one per control, with no second copy of the value in event data. This fixture simulates an event-sensitive application. It does not qualify every React or Vue version, or pages that require trusted user gestures.

The same suite exercises three positive account-label layouts and twelve negative cases. A [focus-time check](../../packages/browser-receiver/test/transform.browser.test.ts) changes an account field's label before input. The receiver refuses the selection before either credential reaches the page.

## Evidence to retain

- In the [public survey](website-sample-expansion.md), record which public entry was checked, whether it settled, and the page-level role counts. For each independent marker, `both` means the receiver also offered that hint, `unavailableOnly` means it recognized the role without a selectable hint and `missed` means neither occurred. Their sum equals `marked`. A WebAuthn match is a markup observation only. HTTP failures and unstable pages have separate counts.
- In the [local browser matrix](auth-technology-fixtures.md), check the exact destination of synthetic input. Count incorrect inputs separately from missed roles. Include hidden helpers, unrelated controls, recovery challenges and password changes. A disabled or covered control must never become selectable.
- In [Chrome regressions](../../packages/browser-receiver/test/trusted-fields.browser.test.ts), try conflicting purposes and selections even when a handle has no advertised role. Include a form changing purpose during focus and [segmented prompts](../../packages/browser-receiver/test/segmented.browser.test.ts) whose label changes. Test an independently verified application session separately from input.
- Keep field values, label text, selectors, page addresses after redirects and page contents out of reports. All comparisons of these signals happen locally. The survey collects no credential input or production user telemetry.

A useful next test is a sign-in and registration panel rendered side by side, with a client-side transition between them. Measure wrong-form input and whether fresh discovery recovers after the transition. A page-level username match alone cannot answer either question.

## Before and after on identical controls

On 14 December 2026 the expanded fixtures ran with the receiver from [the previous merge](https://github.com/salir-se/grokbot-bitwarden/commit/38ad57a025139c4a1404d90a9140aa3f696cd41d) and then with the updated receiver in Chrome for Testing 159. The baseline uses the new cases too, so differences reflect classification changes rather than growth of the sample.

| Observation | Previous receiver | Updated receiver |
|---|---:|---:|
| Versioned controls recognized | 71 / 75 | 73 / 75 |
| Versioned controls receiving correct synthetic input | 60 / 75 | 61 / 75 |
| Wrong destinations in that matrix | 0 | 0 |
| New login aliases and authenticator shapes accepting the intended selection | 0 / 11 | 11 / 11 |
| Conflicting or unrelated controls accepting any credential role | 11 / 28 | 0 / 28 |
| Unrelated controls in the mixed-form case accepting any credential role | 7 / 8 | 0 / 8 |

Tomcat gained a selectable username. Logto gained recognition on a default GET form and remains unavailable for input. The final three rows exercise selection by handle without entering credentials. They are deliberately difficult cases, so the counts cannot estimate the prevalence of mistakes on public sites.

For each of Chrome for Testing 147.0.7727.15, 151.0.7922.34, 156.0.8078.4 and 159.0.8154.6, eight focused tests passed with 235 assertions. These were the available local builds. Run the same five files with `CHROMIUM_BIN` set to the chosen executable.

```bash
bun test packages/browser-receiver/test/{technology,trusted-fields,segmented,transform,passkey-request}.browser.test.ts
```
