# `@salir/gbb-browser-receiver`

## Responsibilities

- Build two MV3 artifacts: the local sealed receiver (`build.ts`, `src/worker.ts`, `src/receiver.ts`) and the separate trusted hosted receiver (`build-hosted.ts`, `src/hosted-worker.ts`, `hosted-extension/`).
- Own credentials inside the extension: decrypt owner-sealed items, keep them in transient buffers and fill only owner-selected fields (`src/extension-fill.ts`, `src/trusted-extension-fill.ts`, `src/trusted-fields.ts`, DOM engine and content scripts).
- Return only metadata to hosts and agents: opaque grants, roles, fixed outcomes and bounded discovery results (`src/discovery.ts`, `src/managed-discovery.ts`).

## Architecture overview (C4 component view)

```mermaid
flowchart LR
  classDef comp fill:#85BBF0,stroke:#5D82A8,color:#000000
  classDef cont fill:#438DD5,stroke:#2E6295,color:#FFFFFF
  classDef ext fill:#999999,stroke:#6B6B6B,color:#FFFFFF
  OWNER["[Container] Owner access page\npackages/mcp-plugin"]:::ext
  HOST["[Container] Local host or hosted control plane\nfill-executor Browser Host / mcp-plugin"]:::ext
  RELAY["[Container] Relay\npackages/ap-relay"]:::ext
  subgraph EXT["Container: packages/browser-receiver (MV3 extension)"]
    W["[Component] Receiver worker\nreceiver.ts / hosted-worker.ts, transient items"]:::comp
    PAIR["[Component] Hosted pairing and channel\nhosted-pairing.ts, hosted-channel.ts"]:::comp
    FILL["[Component] Fill receivers\nextension-fill.ts, trusted-extension-fill.ts"]:::comp
    DOM["[Component] Field selection and DOM engine\ntrusted-fields.ts, dom-engine.ts, content scripts"]:::comp
    DISC["[Component] Discovery\ndiscovery.ts, managed-discovery.ts"]:::comp
  end
  PAGE["[System] Approved HTTPS page"]:::ext
  OWNER -->|"Signed recipient ciphertext"| HOST
  HOST -->|"Fixed command facade or signed ciphertext"| W
  W <-->|"Noise ciphertext"| RELAY
  W --> PAIR
  W --> FILL
  W --> DISC
  FILL --> DOM
  DOM -->|"Owner-selected fields only"| PAGE
  W -->|"Opaque grants, roles and outcomes"| HOST
```

## Hosted enrollment artifact and protected input components

Run `bun run build:hosted-extension` from the repository root to build the separate `trusted-hosted-receiver-v1` artifact under `.output/hosted-extension/`. The staging install page explicitly opts into publishing its ZIP and resource-hash receipt; default site packaging stays separate. The MV3 artifact uses `tabs`, `webNavigation` and HTTPS content scripts for actual browser identity and field targeting, plus a fixed-origin hosted WebSocket. Successful owner/Grok six-digit code acceptance authorizes one receiver enrollment for 120 seconds from acceptance. The popup takes its one-use invitation and automatically acknowledges its own epoch-bound key; the owner page validates and pins the code-derived receipt automatically. No manual fingerprint comparison or Approve browser action remains. It has no externally connectable or web-accessible command facade. Worker restart, reset or transport/revision fencing creates fresh recipient identity requiring a fresh code ceremony; source closure alone can preserve public pairing. Transport loss includes a half-open socket: the hub answers every 20-second ping, so 60 seconds of silence is treated as loss instead of leaving the popup on ready. A long session does not hit a frame or operation count that forces re-pairing; duplicate frames are suppressed in a window of recent ids, and one-use operation ids are forgotten once their five-second binding has expired. A backwards clock step permanently revokes the current source's fill authority, and the popup then reports the source as locked until the owner page opens a new source. Resource/ZIP hashes identify bytes and are not signed attestation or proof of marketplace/Grok installation.

`ExtensionFillReceiver` remains the stronger protected component: it requires a privately supplied `ProtectedFillBroker` before opening or inserting any item. The separately named trusted hosted receiver uses ordinary browser input under the owner-selected trusted-runtime model. Both consume owner-signed sealed fields, generate TOTP receiver-side and enforce target/generation/deadline/replay checks; only the protected profile claims independent observation exclusion. A real Chromium regression shows that ordinary page observers can copy inserted values. Neither profile submits the form or reports successful sign-in from a fill receipt. See [the staging proposal](../../docs/adr/0042-staging-hosted-owner-extension-transport.md) and [website-passkey design](../../docs/architecture/website-passkeys.md).

The staging distribution publishes `gbb-trusted-receiver-v<package-version>-<eight-character-source>.zip` and a matching `.receipt.json`. The original `gbb-trusted-receiver.zip` and `.receipt.json` URLs remain aliases for the current build. Both receipts retain resource/ZIP integrity hashes and include the package version and full source revision. Chrome's numeric `manifest.version` remains separate from the human-readable `version_name`, which the popup displays as **Installed build**. Compare that build with the published receipt before reuse. An unpacked extension does not update automatically: replace its folder with the verified current archive, press **Reload** in `chrome://extensions`, then perform fresh six-digit connection setup because its temporary identity was discarded. These stamps identify source and bytes; they are not attestation or proof of a clean checkout.

The focused checks are `bun test packages/browser-receiver/test/hosted-pairing.test.ts packages/browser-receiver/test/hosted-artifact.test.ts packages/browser-receiver/test/hosted-extension.browser.test.ts packages/browser-receiver/test/extension-fill.test.ts packages/browser-receiver/test/extension-fields.browser.test.ts packages/browser-receiver/test/passkey-capabilities.test.ts`.

The owner-signed TOTP profile accepts a validated Base32 seed or `otpauth://totp` URI and computes the current six- or eight-digit code inside the receiver. It rejects bare precomputed digits because that encrypted field carries no independently verifiable code-expiry metadata. The current counter deadline and signed five-second operation deadline both gate input, including after awaited browser checks. This restriction belongs to `ExtensionFillReceiver`; earlier upstream/legacy credential formats retain their separate contract.

`E2E_VAULTWARDEN_URL=http://127.0.0.1:8088 bun test packages/mcp-plugin/test/pairing-unlock.outcome.test.ts` additionally exercises encrypted TOTP storage/sync for real disposable PBKDF2 and Argon2id accounts, source-side item approval and sealing, receiver-local RFC code generation, scoped MCP metadata-only results, idempotent retry and source lock. The broker and journal in that test are explicit local fixtures; it does not qualify a deployed Grok Bot host, browser observation exclusion or real website sign-in. Seed/code comparisons use boolean-only assertions.

The public npm package `@salir/grokbot-bitwarden-extension` ships `extension/manifest.json` and `extension/background.js`. That service worker loads with a browser global and does not read vault data. This workspace package remains the local sealed receiver.

Restricted MV3 receiver with a functional **local sealed profile** and the earlier named synthetic capability proof for the [extension-owned credential boundary](../../docs/spec/13-extension-autofill-profile.md). It executes the pinned Agent Access v0.11.0 classical codec in a real Chromium service worker, receives an encrypted synthetic item and exposes only opaque grant metadata. It is not a production receiver, stock Bitwarden extension integration or native Grok Bot installation. The local sealed profile uses independently provisioned random material; the public-fixture profile remains a separate proof with no fallback from sealed mode.

## Responsibilities and architecture

```mermaid
flowchart LR
  HOST["Trusted local test supervisor\nInherited private CDP pipe"] -->|"Fixed JSON command facade"| WORKER["MV3 receiver worker\nOne user + connection transport epoch"]
  WORKER --> RAM["Transient owned item buffers\nIndependent conversation/agent/browser grants"]
  WORKER <-->|"Receiver-internal credentials and effect checks"| DOM["Isolated-world content script\nPinned document input and cleanup"]
  WORKER --> POLICY["Pre-navigation network/CSP fence\nMetadata-only POST acknowledgment"]
  WORKER <-->|"Signed relay auth and Noise ciphertext"| RELAY["Actual local Worker + Durable Objects relay"]
  RELAY <-->|"Opaque protocol frames"| FAKE["Synthetic UserClient\nPublished fixture key"]
  WORKER --> META["Bounded capability/status receipts\nNo credential values"]
```

`src/receiver.ts` owns relay authentication, Noise state, request IDs, expiry and transient values. One receiver transport is bound to a user plus connection; each grant additionally checks its conversation, agent, browser and receiver epoch. A different conversation can request its own grant without resetting that transport, but cannot inspect another conversation's grant. Closing or restarting the worker invalidates all grants and the old epoch. No credentials or raw item mappings are persisted. In the sealed profile the receiver encrypts transport checkpoints directly to the independent authority; the controller sees only sealed state and signed acknowledgment metadata.

`src/worker.ts` exposes one fixed private facade. Default non-fill proofs have no content scripts or additional browser permissions. A local sealed build with explicit `fillOrigins` adds a restricted isolated-world content script and exactly `tabs`, `webNavigation`, `declarativeNetRequest`, `webRequest`, scoped to selected HTTPS hosts. It has no external/native messaging, storage, scripting/debugger permission or full-vault login. The separately supervised Browser Host owns inherited private CDP, fixed metadata commands and target-wide input/observation exclusion; credential bytes never travel through that host channel. **The trusted host retains DevTools power:** this is not cryptographic confidentiality from it or proof of isolation from Grok Bot agent Shell.

## Legacy synthetic proof contract

| Operation            | Behavior                                                                                                                                                                                                                     |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `getCapabilities`    | Reports `local-synthetic-v1`, initialized/connection readiness, build label, ephemeral epoch and explicitly unavailable production/fill/discovery/fresh-approval capabilities. Build label/extension ID are not attestation. |
| `bootstrapSynthetic` | Accepts only the named proof profile, trusted user/connection identifiers, loopback `ws://127.0.0.1:<port>` relay and peer fingerprint. No caller-supplied key/token is accepted. All production profiles are refused.       |
| `beginRequest`       | Authorizes the full context, applies shared HTTPS origin policy and sends one encrypted domain request. Returns a generated `bwg_` handle only.                                                                              |
| `getRequestStatus`   | Returns matching context metadata and original absolute expiry; never a credential accessor.                                                                                                                                 |
| `revokeSession`      | Requires matching user/connection/epoch, discards owned buffers and closes the transport.                                                                                                                                    |
| `fillGrantedLogin`   | Always `FEATURE_UNAVAILABLE`; this slice has no form-input or observation-broker implementation.                                                                                                                             |

Bootstrap derives the **published synthetic fixture** bytes `00..1f` inside the receiver and fake UserClient. Its synthetic Ed25519 seed is also public. This demonstrates that keys and approved values do not pass through the controller command interface; public fixtures provide no production secrecy or human approval. The functional local sealed alternative is described below. Production external-authority authentication and secure real PSK ingress remain gates. Never replace those gates with this fixture profile.

Provisional proof resource bounds: 8,192-byte command JSON; 263,164-byte UTF-8 relay envelope; 16 pending socket callbacks; 3 pending requests; 20 retained grant records. The last bound is storage capacity, **not** an hourly request policy: terminal receipts are evicted under pressure and forgotten handles return `GRANT_GONE`; live records expire normally. Pending approval expires after 180 s and an approved item after 300 s. No status call extends either deadline. The sealed controller additionally reserves the existing hourly/pending policy and explicit-denial pause before dispatch; configurable grant TTL and production platform qualification remain unavailable. Ingress bounds and epoch/socket checks prevent old queued work from affecting a replacement connection.

Pinned `CredentialData` permits optional `username`, `password`, `totp`, `uri`, `notes`, `credentialId` and `domain` ([source](https://github.com/bitwarden/agent-access/blob/3b000d15af71be5ddcf8893b099f3a66d386be9d/crates/ap-client/src/types.rs)). The proof validates those types, checks URI/domain against the requested registrable domain, retains only required username/password buffers and immediately drops unused notes/IDs/TOTP. Explicit wiping reduces lifetime without proving complete JavaScript heap erasure.

## How it is tested

```bash
bun run packages/browser-receiver/build.ts
bun test packages/browser-receiver/test/receiver.test.ts
bun test packages/browser-receiver/test/browser.integration.test.ts
bun run assemble:release
bun run verify
```

`buildReceiver(outdir?, options?)` in `packages/browser-receiver/build.ts` prepares `dist/manifest.json`, `worker.js`, a static owned-tab probe, optional `content-script.js` and a SHA-256 build receipt. Additive `BuildReceiverOptions` support `authority`, `buildId`, `fillOrigins`, and `target?: "browser"` while preserving default `local-synthetic-v1` output filenames and `manifest.json`/`build-receipt.json` hashes. The pinned `artifact_sha256` covers the sorted hash map of the complete resource set; `worker_sha256` alone is diagnostic. Browser Host independently checks privileges and every resource, including missing/extra/symlink files. Running `build.ts` directly installs nothing and produces no signed release or production configuration.

For ADR-0022 release assembly, `bun run assemble:release` (`scripts/assemble-release.ts`) packages the default JS-only `local-synthetic-v1` output into deterministic `gbb-browser-receiver-mv3.zip` (sorted entries, fixed DOS timestamps, `embeds_bun_runtime: false`, `contains_private_authority_roots: false`, `production: false`) alongside `artifact-inventory-browser-receiver.json` and separate JS-only SPDX 2.3 and CycloneDX 1.5 SBOMs (`sbom-browser-receiver-mv3.spdx.json`, `sbom-browser-receiver-mv3.cdx.json`). Public signing and marketplace distribution remain separate operator gates.

The integration requires an installed Chromium (`CHROMIUM_BIN` or the existing Playwright Chromium cache) and the approved Wrangler CLI. Missing Chromium is a failure, not a passing skip. It creates a disposable profile and a real local Worker/DO relay, sends synthetic credentials over the real pinned encrypted protocol, verifies no Bun/Buffer/process globals, checks metadata secrecy and cross-context denial, then uses **ServiceWorker.stopAllWorkers/startWorker** to terminate/start the actual MV3 worker. It proves old handles/epoch are unavailable and a new encrypted request succeeds. It also maps an owned extension page's numeric Chrome tab ID through `chrome.tabs.getCurrent/query`, distinct from its CDP target string, without broad tabs permissions. Every owned process, socket and scratch directory is removed.

The reusable [local setup action](../../.github/actions/setup-cft/action.yml) provisions official [Chrome for Testing](https://github.com/GoogleChromeLabs/chrome-for-testing) **159.0.8154.6** from the [Linux archive](https://storage.googleapis.com/chrome-for-testing-public/159.0.8154.6/linux64/chrome-linux64.zip), verifies the inspected archive SHA-256 `370601106c1b5619aae5f06f7a3fdc60836486135934779461e2a208d777f596` checks its actual executable version and sets `CHROMIUM_BIN` before the required test. CI invokes it after checkout; callers own always-run fixture cleanup. This digest pins the locally inspected artifact; it is not represented as a vendor-published checksum. The downloaded pinned binary also passed locally. Forced worker lifecycle is not proof of natural idle suspension, managed Grok Bot installation/update/coexistence, signed artifact identity, external KMS delivery, stock UserClient human approval, browser observation exclusion or real-vault end-to-end filling. Native production remains disabled.

## Local sealed profile

`buildReceiver(outdir,{authority,buildId,fillOrigins?})` pins public authority roots and emits a `local-sealed-v1` receipt. Management independently approves the full artifact, obtains the actual receiver recipient offer and enrolls it through a separate authority pipe. Its private recipient key is WebCrypto nonexportable. Ordinary commands cannot replace roots, enroll, pass a PSK, use arbitrary evaluation or invoke synthetic bootstrap. Default `fillOrigins:[]` retains the non-fill capability; selecting at most five exact HTTPS origins is a provisional local build bound, not a production feature flag or real-vault approval.

`beginBootstrap` accepts an exact signed recipient/owner/epoch/nonce/generation/purpose/version-bound HPKE capsule plus a signed live-use lease. `exportCheckpoint` returns receiver-signed state encrypted directly to authority. `ackCheckpoint` applies a matching signed acknowledgment; no grant is ready before independent commit/ack. A five-second maximum lease and monotonic-anchored wall mapping fence partitions, rollback and cached renewals without extending signed absolute expiry. Recovery requires fresh independent management enrollment and restores only committed Noise state/identity into a new epoch, never old grants or approved items.

`beginRequest` receives a canonical `host_intent_id` and opaque entry ID; it derives the actual wire UUIDv8 from complete owner/conversation/agent/browser/epoch context. Wire fields match the pinned released request type, millisecond timestamp and PSK selector. Caller-supplied wire IDs are refused. Seen entry/intent tombstones survive receipt eviction with a provisional 4,096-attempt epoch cap; overflow refuses new work. Authenticated delayed responses for an old epoch/context cannot grant a new request, including after same-Noise recovery. `cancelSubcontext` invalidates only its matching context; whole revoke or lease/receiver loss fences all of that epoch.

The build adds pinned browser-compatible HPKE code; the synthetic build without authority options remains public-fixture-only. Actual Chromium proof checks absence of Bun/Buffer/process and nonexportability of recipient keys. The [compiled sealed journey](../fill-executor/test/native-journey.integration.test.ts) and [compiled HTTPS fill journey](../fill-executor/test/native-fill.integration.test.ts) exercise real processes/Worker relay. [Independent enrollment](../../docs/adr/0020-independent-receiver-enrollment-and-live-leases.md) and [local fill policy](../../docs/adr/0023-local-receiver-fill-and-independent-effect-witness.md) explain the gates.

## Local input and observation boundary

Management establishes a fresh target's verified network/CSP fence before its first website script. The receiver checks the unique safe actual document/frame and every same-origin ancestor before private preparation. `prepareFill` signs metadata without input; `fillGrantedLogin` requires an independent authority permit for the exact prepared digest and checks lease/expiry/cancellation before every effect. `cleanupFill` never repeats input/submission. Epoch-wide operation receipts prevent duplicate execution; the independent witness survives application snapshot restore.

`dom-adapter.ts`, `content-script.ts` and `dom-engine.ts` keep credential bytes inside the managed browser. Native/AJAX acknowledgment observes only correlated POST metadata, not request bodies/headers; serializing form data alone is insufficient. DOM clearing does not erase arbitrary page copies or the JavaScript heap. After possible input the Broker withholds raw DOM/AX/screenshot/Runtime views, retains a username-stage target only for exact receiver continuation, and verifies final target discard. This local policy does not provide normal hosted post-login browsing continuity.

Unit tests cover strict private bindings, per-effect permission/replay/abort and cleanup. Actual HTTPS Chromium outcomes cover native/AJAX/delayed forms, hostile destinations, new workers/popups and cleanup races. Combined local gates passed; root independent closure and normal hooks remain required. Real UserClient fresh approval, managed Grok Bot support, general non-HTTP transport containment and all production capabilities remain unavailable.

Selection has an unchanged provisional 1.5-second search budget. A completed classification of every eligible exact document with no candidate remains `NO_LOGIN_FORM` when that search deadline ends. Evidence is invalidated by a different frame/document set; missing classification or a genuine control failure stays `FILL_FAILED`. Neither result authorizes input. Unit regressions cover the final-probe deadline, early RPC failure and document replacement, alongside actual Chromium zero-effect checks.

## Local managed metadata discovery

`src/discovery.ts` retains raw vault IDs only in volatile receiver-owned byte wrappers and exposes the strict shared `{item_ref,name,hosts}` projection. References bind the full user, connection, conversation, agent, browser and receiver epoch. They expire at their original deadline within 300 seconds; cancellation, revocation, policy changes, clock rollback and restart erase old mappings. Projection also refuses known raw IDs echoed in names or hosts. Before every metadata disclosure, including cached polls, a receiver-only guard checks all currently held grant/staged values; cross-item or cross-context names/hosts cannot repeat them. No host/backend value dictionary is introduced. Arbitrary sensitive hints or covert encodings remain outside this exact known-value check, so explicit owner opt-in remains necessary.

`managed-discovery.ts` runs correlated background search and selected-item release tasks. Ordinary host commands carry queries, opaque references and receiver-signed authority challenges only. The independent authority controls profile opt-in and atomically reserves the rolling 30-attempt/hour budget. Every awaited negotiation, search and release is followed by a fresh signed check bound to its original deadline. A stale/unknown authority refuses disclosure; cleanup without a peer acknowledgment remains unknown.

Our explicitly versioned `gbb-managed-discovery-v1` payloads run inside unchanged authenticated Noise/v0 envelopes. They are sent only after trusted owner management selects that profile for the actual paired peer. Stock or unconfigured profiles return `FEATURE_UNAVAILABLE` without extension traffic. The selected release nests the pinned upstream `query:{id}` request and verifies exact origin, item digest and one-shot fixture decision correlation; no domain-query fallback substitutes another login.

The local peer labels decisions `explicit-owner-fixture`. This is scripted protocol evidence, never verified physical-human approval. Production and `fresh_approval_verified` remain false. Unit/contract tests cover projection, durable quotas, signed challenge replay, opt-out and receiver lifecycle; the compiled native journey and its current status are recorded in the [PR10 handoff](../../docs/archive/plan/pr10-discovery-module-handoff.md). The component-only MV3 fixture is not complete native end-to-end evidence.

## Test execution and timings

DOM browser cases have independent names and fresh tabs, explicit completion witnesses and per-case counter deltas. Real MV3/frame/layout/security proof remains in browser/security/chaos lanes; managed receiver refusal and metadata matrices retain their encrypted authority fixtures. Use `bun run test:browser`, `bun run test:security`, `bun run test:chaos` or the complete `bun run test`; `.output/test-performance/` reports every result above 100 ms.

## Trusted-agent browser qualification

`TrustedExtensionFillReceiver` is an explicit ordinary-browser profile: the owner trusts the agent's browser runtime and destination website. It verifies source signatures and recipient ciphertext, pins connection/source/receiver epochs, consumes operations once, computes TOTP locally and returns only fixed status/roles. It shares selected-input validation with the stricter protected-host receiver without supplying fake quarantine evidence. The installable staging artifact now selects this named trusted profile; production and native protected activation retain their separate requirements.

Opaque field handles bind the actual DOM objects and one-time operation. The initial local profile supports same-origin ancestor chains and open shadow roots; cross-origin and opaque frames refuse. Values stay in private extension messages, never discovery metadata or MCP replies. The destination page and privileged browser operator can observe inserted values.

```mermaid
flowchart LR
  O[Owner browser source] -->|Signed ciphertext| R[Trusted receiver]
  C[Chrome document identity] --> F[One-time field selection]
  R -->|Private values| F
  F -->|Native setter| P[Approved page]
  R -->|Status and roles| M[MCP coordinator]
```

Run `bun run test:docker-vault` for real Vaultwarden sync, two Docker Chrome profiles, actual input and independent website acceptance. The command needs the immutable images documented in [the qualification decision](../../docs/adr/0041-trusted-agent-browser-docker-qualification.md) already present locally. It uses private test facades and scripted owner approval, not deployed Grok/relay wiring. For existing component browser suites alone, run `bun scripts/docker-chromium.ts packages/browser-receiver/test/extension-fields.browser.test.ts packages/browser-receiver/test/hosted-extension.browser.test.ts`. Both runners honor `TMPDIR` and remove only owned containers/scratch.

## Hosted staging transport and focused qualification

```mermaid
flowchart LR
  P["Owner page: account choice and Allow fill or active allowance"] -->|"Signed recipient ciphertext"| H["Staging hosted control plane"]
  H -->|"Signed recipient ciphertext"| R["MV3 hosted receiver"]
  G["Grok Bot"] -->|"Opaque discovery and selection handles"| H
  R -->|"Local immutable field selection"| W["HTTPS destination"]
  R -->|"Fixed outcome and roles"| H
```

The receiving browser's private key remains transient. Pairing is distinct from current source authority: the hosted control plane supplies the source identity, and source generation/receiver epoch fences prevent old deliveries from reviving access. The owner remembers only public receipt/pin metadata for the exact key and epoch. The trusted control plane retains the raw invitation solely for retry until use, expiry or reset; retries do not renew it. Receiver replacement cannot enroll from a standing unlocked vault. For this trusted hosted profile, local Allow fill or an active owner-granted allowance authorizes input while Bitwarden remains unlocked. Earlier decision-only allowances require the owner to enable them again once after upgrading. Automatic-use requests and their informational notifications do not grant or extend access. The browser discovers bounded metadata without values, selectors, labels, item names or vault IDs; the agent commits explicit handles instead of passing arbitrary selectors. Same-origin nested frames and open shadow roots are supported; unsupported cross-origin/opaque targets and changed document/form/element/type/action refuse.

### Open an Okta or OneLogin organization

Open the receiver popup at `developer.okta.com`, `login.okta.com` or `app.onelogin.com`. Enter the company host from the login’s Website URLs in Bitwarden. Choose **Open sign-in in a new tab**, then **Highlight fields** on the new page. The shortcut accepts one organization label on the same provider, with an optional HTTPS prefix and either the root or `/login` path. It rejects nondefault ports, queries, fragments and other paths. For a different sign-in path, open the trusted address yourself.

The receiver does not persist this address or write to the company prompt. Normal browser history applies. The owner source checks the actual destination against the saved host and port before account selection and again before release. If an organization redirects to another host, rediscover the fields there and use a login that matches that destination. Other custom domains follow their existing saved match policy. Opening a website grants no fill permission.

Run `bun test packages/browser-receiver/test/organization-sign-in.browser.test.ts` for two local HTTPS journeys with fictional organizations and generated markers.

### Which fields the hosted receiver can fill

The receiver refuses rather than guesses. These limits are deliberate safety checks, but they decide which real login pages work, so an agent that gets no candidates or a refusal should expect them:

| Limit                                                                                                                                                                   | Why it exists                                                                                                           | Effect on real pages                                                                                                                                   | Code                                                                    |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------- |
| Native forms require same-origin POST except for the guarded script-driven login cases below. Form-less script-owned inputs bind to their document or open shadow root. | GET forms can put passwords into URLs, history and logs. Form-less input trusts destination scripts under this profile. | Google-style separate steps work with fresh discovery. Explicit GET forms, unresolved explicit `form` associations and later form/root changes refuse. | [`trusted-fields.ts`](src/trusted-fields.ts) `#action` and discovery    |
| Only `text`, `email`, `password` and `tel` inputs are found. TOTP goes only into `text` or `tel`.                                                                       | A `number` input can drop leading zeros or accept forms like `1e5`, so a code could change silently.                    | One-time-code fields typed `number` are not offered.                                                                                                   | `trusted-fields.ts` discovery and prepare                               |
| Only stationary identity or 2D translation transforms in the top document can qualify, including the container of the Apple panel.                                      | Bounds must remain fixed through focus and input. Every center hit must still reach the control.                        | Moving panels and transformed frames remain unsupported.                                                                                               | [Chrome geometry tests](test/transform.browser.test.ts)                 |
| The tab must be active, its window focused and the target document visible, with the field's own document holding focus during input.                                   | Input goes only into the page the agent is actually looking at.                                                         | An agent browser running in the background refuses every attempt.                                                                                      | [`hosted-browser.ts`](src/hosted-browser.ts), `trusted-fields.ts` input |
| The content script is declared statically for `https://*/*` at `document_idle`.                                                                                         | No `scripting` permission is requested.                                                                                 | Tabs opened before installation, or before an extension reload, have no content script and return no candidates until reloaded.                        | [`build-hosted.ts`](build-hosted.ts)                                    |
| All fields of one fill must share a native form or one form-less document/open shadow root on the exact origin.                                                         | One selection covers one stable group; form-less inputs cannot mix with native form fields or another root.             | A username page followed by a password page needs a separate discovery and fill for each step.                                                         | `trusted-fields.ts` prepare                                             |

On an HTTPS sign-in page, open the receiver popup and choose **Highlight fields**. The [local preview](src/field-preview.ts) uses the same discovery checks in a separate scan of the main document and open shadow roots. Blue outlines mark selectable fields. Amber outlines mark blocked fields. The popup explains the reason for each block. Controls behind a dialog or in an accessibility-hidden region receive only a popup explanation. The Apple Account username panel described below is the only embedded preview. Up to 20 identified roles can be previewed at a time.

Choose **Hide**, interact with the page or wait 15 seconds to clear the highlights. Run a fresh check when the site changes steps. Preview is available before pairing. It does not teach a role, grant a retry, authorize a fill or report anything to MCP. A website can observe a temporary overlay on its page. The [Chrome test](test/field-preview.browser.test.ts) exercises the installed action popup, dismissal, expiry and unchanged controls.

The [paired email test](test/trusted-fields.browser.test.ts) covers a sign-in field named `tid` with an email-address prompt, followed by a current-password field named `tpasswd` with a password prompt. The login must use an eligible POST form. The receiver checks the exact two controls, excludes conflicting labels and binds the partner element through focus and input. An identifier or placeholder alone cannot qualify this pattern.

**Named login inputs without a method.** The hosted receiver supports a top-level labelled account step and optional labelled current password, outside any dialog. It requires unique names on credential inputs, explicit role evidence and at most one recognized submit button. A lone email box with username autocomplete can qualify without a button. A separate email-only step requires the exact email prompt and “Sign in with email” button. Non-submit buttons, up to two checkboxes and one preceding non-login text box with autocomplete off in a password pair can be present. Only the account and current password can be selected. Explicit GET, external controls, ambiguous fields and submission overrides disqualify the form.

Without a base URL or preset method, a named login must omit destination attributes except for two specific forms with only `action="#"` and no method. The [fragment fixtures](test/fixtures/reviewed-logins.ts) cover one email identifier with a username hint and Continue button, and a required email and password pair with corroborating labels, prompts, `autocomplete="none"` and a Log In button. A literal fragment can still result in a native GET. Both layouts require the same guard below.

The [reviewed layouts](test/fixtures/reviewed-logins.ts) also cover a required login prompt without autocomplete, a distinct IAM username after an account ID, a conditional passkey identifier with a password and a labelled pair with combined email hints. On staged email or account pages, only the identifier can qualify while the password is hidden and empty. The receiver binds the hidden control and any supporting Next button, checks them again throughout input and never advances the page. A new step needs fresh discovery. A disabled sign-in action can support the combined email case only when it is a non-submitting button. The receiver never changes checkboxes.

**Developer sign-in steps.** The [additional layout checks](src/guarded-login.ts) bind the order and names of the controls and require matching evidence for each role. They allow two preset dialog methods outside a dialog and three layouts with a single same-origin base. The latter cover a username with a passkey hint, an email and password pair with provider buttons and a pair with a fragment action and a relative base. Hidden auxiliary controls and remember-me boxes never receive input. The original submit button may become enabled. The receiver checks the same base, controls and roles again as it writes. For a required POST username with a uniquely linked floating label, a second point must hit the input directly. An unrelated overlay still blocks it.

After approval and focus checks, the receiver preserves or sets `method="dialog"` on the selected form and checks again before input. [Outside a dialog, native submission returns without navigating](https://html.spec.whatwg.org/multipage/form-control-infrastructure.html#form-submission-algorithm). The website can still read the inputs and handle a submit event. A preflight failure rolls back the change. Once input may have occurred, the form keeps the guard. On a method reset, changed submitter override or transfer to an unguarded form, the receiver clears the fallback entry list during `formdata`. This can also affect script-created form data on a changed form. It cannot stop site scripts from copying values or suppressing listeners. Use this only with trusted websites. The extension never chooses a POST endpoint or clicks a button.

The [local Chrome comparison](../../docs/analysis/website-sample-expansion.md#guarding-named-login-steps-in-hosted-chrome) exercises real receiver input with synthetic values. Run `bun scripts/docker-chromium.ts packages/browser-receiver/test/named-form-policy.browser.test.ts packages/browser-receiver/test/trusted-fields.browser.test.ts`. No vault or public login is involved.

**Existing accounts on Ubuntu One.** The [hosted receiver](src/recovery-login.ts) recognizes the top-level email and password pair with the existing-account radio selected, one Log In button and one separate password recovery submitter. It checks the fixed same-origin POST paths and original controls throughout input. The [local Chrome test](test/named-form-policy.browser.test.ts) uses synthetic markers to show that either button would otherwise send the password. Before writing, the receiver guards native submit events and discards form data if the binding changes. Autofill never submits. Only the original Log In button may submit the filled form. This also blocks a manual recovery click after fill. Reload the page to use recovery. Site scripts can still read fields, issue their own requests or interfere with event handling. Other overrides stay blocked, and the protected native receiver is unchanged.

**Apple Account.** On `account.apple.com`, the [hosted receiver](src/apple-panel.ts) checks one direct `idmsa.apple.com` panel. The [account prompt](src/apple-account.ts) needs a visible required text input and its own explicit “Email or Phone Number” label. The inactive password stays unavailable. Chrome checks both documents and the field position before delivery. The selected Bitwarden login must match both origins. The [local Chrome test](test/apple-frame.browser.test.ts) exercises synthetic input and refusals without contacting Apple. No form is submitted.

**Unnamed logins.** A top-level form without method, action, encoding or target can qualify if it contains only an unnamed labelled account input, an optional current password and unnamed buttons. The receiver checks the label against account identifiers or autocomplete hints. A less specific account name needs the exact sign-in prompt, a labelled visible password and a sign-in button. Explicit GET, name attributes, additional inputs, image submitters, form overrides, base destinations and external controls disqualify the form. The browser omits unnamed text and password inputs from native form data. Site scripts can still read or change them. The [browser tests](test/trusted-fields.browser.test.ts) exercise approval, control identity, native serialization and changes during focus and input. This rule never grants a teaching retry or changes the protected native profile.

**Email step with a linked button.** A separate top-level variant permits just one unnamed text input with username autocomplete and an explicit email prompt. The only other controls must be two internal named text areas with distinct names and `display:none`, plus one unnamed external “Continue with email” submit button linked by the unique form ID. The form must still omit its method and destination, with no overrides or external inputs. The receiver binds these controls throughout input and never clicks the button. Chrome omits the username from native form data but includes the text areas. Page scripts can copy data, so the trusted-site assumption still applies.

Discovery can report `unavailable_roles` for refused non-POST controls, otherwise eligible POST forms with unsupported submitter overrides and covered or accessibility-blocked controls in the top document. It issues no handles for these controls. After an overlay is dismissed, request fresh discovery. An input hidden directly from accessibility APIs or reduced to padding and borders is excluded. A top-level form may explicitly target `_parent` or `_top` because both resolve to that document. Child frames cannot use those targets. Role assignments must match current controls, and values must fit before input starts. A numeric keyboard alone is insufficient to identify a code. Explicit SMS, email, phone, backup or recovery labels can disqualify an apparent OTP control. The local English checks cannot infer every delivery channel. Verify that the site asks for an authenticator before selecting TOTP. A frame's optional `webauthn_autocomplete` marker describes rendered markup only. Even a covered field or a nonstandard token list ignored by Chrome can carry it. Refer passkeys to the owner.

The receiver checks complete login aliases, explicit username hints on telephone controls and the actual form owner. Search, newsletter and mailing-list contexts can veto a role. A generic code field with no autocomplete evidence needs a matching identifier and an explicit authenticator label. A single unambiguous `aria-labelledby` reference in the same root can provide that label. A description alone cannot. See the [signal comparison and regression cases](../../docs/analysis/password-manager-signals.md).

For text fields named `account` or `identity` with no standard purpose, the hosted receiver requires an exact English username label and rejects competing evidence. The [controlled form test](test/trusted-fields.browser.test.ts) checks that the receiver writes through the native setter and emits a synthetic `InputEvent` with no value in its event data. The destination page can still read the field. Sites requiring a trusted user gesture need owner input.

A segmented authenticator challenge can expose one TOTP handle for six or eight empty, visible boxes. The group needs an explicit English authenticator or TOTP legend or accessible label. Its first box must advertise `one-time-code`. Each member must have the same text or telephone type, numeric input mode, one-character capacity, form owner and root. The [role checks](src/login-role.ts) and [input checks](src/trusted-fields.ts) reject inconsistent purposes, reordered or replaced controls and unexpected focus changes. Only the next bound box can receive automatic focus after an input event. Partial entry means `input_unknown`. Inspect the page before any retry.

Upgrade the hosted service parser before distributing an updated receiver. The updated parser accepts legacy discovery frames. Older strict parsers can reject the new optional hints. Roll back receivers before rolling back that parser.

The receiver holds no source lease of its own. It relies on the five-second final binding, its one-use operation ids and the hub's source/receiver context frames to stop an old generation, so it does not reject an old generation independently of the hub.

Run each seam independently:

- `bun test packages/browser-receiver/test/hosted-artifact.test.ts packages/browser-receiver/test/hosted-extension.browser.test.ts` for build/load/popup identity.
- `bun test packages/browser-receiver/test/hosted-browser.test.ts packages/browser-receiver/test/hosted-channel.test.ts` for controlled browser/channel contracts.
- `bun test packages/browser-receiver/test/discovery.browser.outcome.test.ts packages/browser-receiver/test/extension-fields.browser.test.ts` for actual named layout/frame fixtures.
- `bun test packages/browser-receiver/test/hosted-transport.browser.test.ts` for the actual artifact with a local WebSocket authority fixture.
- `bun test packages/browser-receiver/test/segmented.browser.test.ts` for six- and eight-box codes, final focus, mixed controls, expiry and partial input.
- `bun test packages/browser-receiver/test/hosted-update.browser.test.ts` for an unpacked Chrome reload, old invitation refusal and fresh enrollment with a simulated owner grant.
- `bun test packages/browser-receiver/test/technology.browser.test.ts` for the [versioned control fixtures](../../docs/analysis/auth-technology-fixtures.md).
- `bun run smoke:widgets` for current and previous Okta Sign-In Widget and Auth0 Lock builds on loopback. Provision pinned Docker Chrome first.
- `bun scripts/docker-dex.ts --provision` followed by `bun run test:docker-dex` for two stock Dex provider forms with synthetic input and no submission.
- `bun run smoke:identity` for the optional [public identity-provider survey](../../docs/analysis/public-release-journeys.md). It uses disposable Docker profiles with discovery only.
- `bun run test:docker-oidc` adds a disposable [Keycloak provider](../login-lab/README.md) and application session verification to the local hosted journey.
- `bun run test:docker-hosted` for the real disposable vault, two Docker Chrome profiles, actual owner page and local Worker/DO/MCP path.

A green fixture layout/input test does not qualify its mocked backend, a real public website, production Grok identity or physical-phone push. The [full matrix](../../docs/architecture/testing-strategy.md#hosted-delivery-tests-run-the-smallest-relevant-slice-first) separates those evidence levels. The trusted profile permits destination scripts and privileged agent browser tools to observe inserted values; it must not be presented as protected DOM secrecy. Lost input acknowledgement is `input_unknown`, with no automatic replay.

### Stable-mounted Docker development loop

Run `bun run dev:receiver` for the opt-in development supervisor. It watches receiver/common sources, rebuilds the stable `.output/receiver-dev/extension` directory and reloads the same running Docker browser/target. Enter rebuilds manually; `q`, `stop`, EOF or a signal stops it. A reload obtains fresh worker identity and requires a fresh six-digit code ceremony to enroll the new key. The extension mount remains for iteration; shutdown removes the owned browser/container and temporary Chrome profile. This is a debugging convenience, not a persistent vault source or a substitute for fresh owner consent.

Use `bun test scripts/test/dev-hosted-extension.test.ts` for its controlled lifecycle contract, and `GBB_DOCKER_DEV_SESSION=1 bun test scripts/test/dev-hosted-extension.browser.integration.test.ts` for the provisioned Docker/browser reload case. The dedicated `test:docker-vault` and `test:docker-hosted` commands remain temporary, owned qualification journeys. Use only disposable accounts/pages in the hot loop.

The [single-code enrollment refinement](../../docs/adr/0043-single-code-enrollment-and-shared-connection-status.md) explicitly trusts Grok Bot and the hosted control plane to select the first receiving browser. Grant/receipt binding proves consistency within that trust model; it is not extension/host attestation or independent protection against a malicious agent/service. `confirmation_required` means a new code is needed, currently by Disconnect and reconnecting Bitwarden, not an instruction to compare fingerprints. Destination origin binding remains exact even when the owner selects a login through its [Base domain saved URI rule](../../docs/adr/0044-saved-uri-policy-for-owner-selected-logins.md). The owner selects per-fill Allow or an allowance for the trusted hosted profile; a selected item without TOTP cannot borrow one from another item. The account-list tool exposes only opaque account handles, available-field roles and default Account 1/Account 2 aliases, with non-secret labels shared only by explicit owner choice. This does not weaken the protected native profile’s independent per-release consent requirements.

The hosted receiver uses the owner-approved square Grok Bot artwork for Chrome's extension manager, toolbar and popup. The PNG is covered by the same source-bound artifact receipt as the code; no extra browser permission is needed. The canonical display name is Grok Bot Bitwarden Receiver. Artifact tests verify the logo hash and declarations; real Chrome tests verify popup image loading and creation of a fresh public identity after worker loss.

The popup centers its bounded body and shrinks with Chrome's available content width. Real Chrome layout assertions cover equal heading/card insets and no body overflow at 320 and 440 pixels, including the narrow case that previously overflowed the minimum body width.

Chrome may show an unpaired or disconnected Manifest V3 worker as inactive. Opening the popup wakes its runtime listener. While connected, the existing channel exchanges a ping every 20 seconds, within Chrome's documented WebSocket activity window. Worker termination still clears its in-memory identity and requires fresh pairing; neither an idle label nor a developer-tools attachment proves connection health. See [Chrome's lifecycle documentation](https://developer.chrome.com/docs/extensions/develop/concepts/service-workers/lifecycle/).

The hosted receiver uses the shared GBB Orb in Shield app identity in its popup and native 16/32/48/128-pixel Chrome icon slots. Every PNG is covered by the existing build receipt; this visual identity adds no permissions. See the [shared artwork and regeneration instructions](../mcp-plugin/assets/brand/README.md).

Cosmetic class/style mutations during focus or input do not invalidate selected field handles. Current visibility, geometry, occlusion, context, form and destination checks still run before and after each credential effect. The real Chromium trusted-fields fixture covers both cosmetic changes and hiding the form mid-operation. Hosted invitations share the companion's lowercase token grammar; the built popup links to its configured service origin. Hosted receipts bind `LICENSE`, project `NOTICE`, third-party notices and every other extension resource.

## Teach a field in hosted Chrome

### Agent-led recovery

Start with the paired staging browser, an unlocked source and **Ask every time**. If discovery finds a password but leaves the account ID unclassified, the agent calls [the teaching tool](../../docs/spec/06-tool-contracts.md#611-staging-hosted-trusted-browser-tools) with `point.review` set to `owner` and role `username`. The owner checks the highlighted field and exact origin, then chooses **Use as username once** or **Decline** on the access page. No extension popup is needed during recovery.

Only an empty, unclassified text input with a matching native Member, Customer, Client, Employee or Subscriber ID or Number label is eligible. Require a top-level same-origin HTTPS POST login with a current password. Conflicting hints, additional editable controls and automatic allowances block review. Allow up to 30 seconds to review. After `retry_allowed`, immediately rediscover both fields and request a fresh **Allow fill**. The mapping lasts at most 30 seconds for one preparation on that unchanged page. It never trains a permanent rule. Grok Bot clicks **Sign in** and verifies protected application state.

### Contribute a pattern for review

On the access page, **Share this field pattern to improve recognition** starts unchecked on each proposal. It takes effect only with **Use as username once** and a successful recheck. The extension sends a small set of categories to the MCP backend through the existing private receiver channel. For example, a Member ID field can contribute the family `member`, suffix `id` and two `stem` categories for its name and ID. The example contains no domain, URL, label text, raw attributes, coordinates, values or connection identifiers. [Backend retention and scope](../mcp-plugin/README.md#field-pattern-storage) describe how these categories expire. Sharing does not change the live rules or grant access. The optional local examples below are never uploaded.

### Optional local examples

Local example collection runs in the paired staging extension. It requires the user to have access to the actual hosted Chrome popup. This popup shares the trusted agent browser. It provides local review and cannot authenticate a person independently of that browser. It has no authority to release credentials.

1. With the source unlocked, open the sign-in page in the active tab. Open the receiver popup and choose **Allow one suggestion**. The window lasts 30 seconds.
2. Ask the agent to call [the teaching tool](../../docs/spec/06-tool-contracts.md#611-staging-hosted-trusted-browser-tools) for one visible field. Use viewport coordinates in CSS pixels. The extension checks the hit target without focusing, clicking, reading values or typing. It accepts a text, telephone, email or password input in the top document or an open shadow root. Embedded frames and passkey prompts are outside this first version.
3. Check the blue highlight, origin and suggested role in the popup. Choose **Save example** or **Discard**. The receiver checks the same live target again. Each session accepts one suggestion. An expired proposal, navigation, tab change, lock or reset requires starting over.
4. **Local examples** lists up to 20 distinct examples in this extension profile. **Clear examples** removes them. Only role, input type, form category and autocomplete category persist. Closing an ephemeral browser profile can lose examples. No coordinates, site, URLs, selectors, identifiers, labels, values, secrets or screenshots are saved. The agent gets only a highlight acknowledgement or an unavailable result.

For a reproducible public site, optionally use [the compatibility report](../../.github/ISSUE_TEMPLATE/website_compatibility.yml) to supply the public domain and categories manually. Reviewers should reproduce the pattern on loopback with a matching example and a misleading one, then rerun the directory survey. The extension never sends examples or changes its rules automatically.

Run `bun test packages/browser-receiver/test/hosted-teaching.test.ts` for the coordinator and `bun scripts/docker-chromium.ts packages/browser-receiver/test/hosted-teaching.browser.test.ts` for the isolated content script. Run `bun run test:docker-hosted` for the simulated MCP client, local Worker, owner page, popup and login journey.

## Website sessions and updates

Use the trusted hosted receiver in a dedicated Chrome profile. The access page shows the connected version. Version 0.2.0 is the first compatible release for this protocol. Older installations must update before the next fill. Chrome installs signed upgrades when work finishes. Unpacked builds use the release receipt for version and revision checks and require verified manual replacement. Follow the [distribution and migration steps](../../sites/gbb/README.md) before changing installation type. Replacing the receiver with a different extension identity cannot transfer cleanup deadlines.

After the owner opts in, the hosted worker persists a validated site origin, a deletion-only ticket, state and an absolute deadline in extension IndexedDB before input. No vault keys, enrollment authority, field values, cookies or full URLs are saved. The popup shows **Clean up now** for individual managed websites. `alarms` supports scheduled removal and retries and `browsingData` lets Chrome clear scoped data without exposing cookie values to the receiver. On browser startup, wake, extension reload and worker restart the journal is checked independently of pairing. A closed browser cannot clean until it runs. Disabling or uninstalling the extension can prevent cleanup.

Cleanup closes tabs on the exact origin, removes caches, IndexedDB, local storage, file systems and service workers, and deletes cookies across the registrable domain. Sibling sites can be signed out. The app and its identity provider can have distinct sessions. Add the open application separately from the owner page. A site can recreate a login via another identity provider. If a token may already be stolen, revoke active sessions through the website's own security settings. Check the browser's site-data settings manually if the extension is unavailable.

Run `bun scripts/docker-chromium.ts packages/browser-receiver/test/hosted-cleanup.browser.test.ts packages/browser-receiver/test/hosted-update.browser.test.ts` for browser deletion and reload checks. Run `bun run test:docker-hosted` for the owner control page and `bun run test:docker-oidc` for the separate single sign-on application. Verify two signed Chrome releases in the target agent browser before claiming marketplace update qualification.
