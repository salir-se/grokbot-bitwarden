# `@salir/gbb-browser-receiver`

Local **synthetic-only MV3 capability proof** for the [extension-owned credential boundary](../../docs/spec/13-extension-autofill-profile.md). It executes the pinned Agent Access v0.11.0 classical codec in a real Chromium service worker, receives an encrypted synthetic item and exposes only opaque grant metadata. It is not a production receiver, stock Bitwarden extension integration or native Grok Bot installation.

## Responsibilities and architecture

```mermaid
flowchart LR
  HOST["Trusted local test supervisor\nInherited private CDP pipe"] -->|"Fixed JSON command facade"| WORKER["MV3 receiver worker\nOne user + connection transport epoch"]
  WORKER --> RAM["Transient owned item buffers\nIndependent conversation/agent/browser grants"]
  WORKER <-->|"Signed relay auth and Noise ciphertext"| RELAY["Actual local Worker + Durable Objects relay"]
  RELAY <-->|"Opaque protocol frames"| FAKE["Synthetic UserClient\nPublished fixture key"]
  WORKER --> META["Bounded capability/status receipts\nNo credential values"]
```

`src/receiver.ts` owns relay authentication, Noise state, request IDs, expiry and transient values. One receiver transport is bound to a user plus connection; each grant additionally checks its conversation, agent, browser and receiver epoch. A different conversation can request its own grant without resetting that transport, but cannot inspect another conversation's grant. Closing or restarting the worker invalidates all grants and the old epoch. No credentials, raw item mappings or transport state are persisted by this proof.

`src/worker.ts` exposes one fixed private worker facade. There are no content scripts, external messaging, native messaging, storage, scripting, broad tabs permissions, full-vault login or form-input commands. The test supervisor uses inherited DevTools pipes, not a TCP debug port; it dispatches JSON through one fixed expression. Its generic CDP operations are confined to the test harness and lifecycle probes. **The trusted host still has DevTools power:** this proves a metadata-only command boundary, not cryptographic confidentiality from that host or isolation from agent Shell in Grok Bot.

## Internal proof contract

| Operation            | Behavior                                                                                                                                                                                                                     |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `getCapabilities`    | Reports `local-synthetic-v1`, initialized/connection readiness, build label, ephemeral epoch and explicitly unavailable production/fill/discovery/fresh-approval capabilities. Build label/extension ID are not attestation. |
| `bootstrapSynthetic` | Accepts only the named proof profile, trusted user/connection identifiers, loopback `ws://127.0.0.1:<port>` relay and peer fingerprint. No caller-supplied key/token is accepted. All production profiles are refused.       |
| `beginRequest`       | Authorizes the full context, applies shared HTTPS origin policy and sends one encrypted domain request. Returns a generated `bwg_` handle only.                                                                              |
| `getRequestStatus`   | Returns matching context metadata and original absolute expiry; never a credential accessor.                                                                                                                                 |
| `revokeSession`      | Requires matching user/connection/epoch, discards owned buffers and closes the transport.                                                                                                                                    |
| `fillGrantedLogin`   | Always `FEATURE_UNAVAILABLE`; this slice has no form-input or observation-broker implementation.                                                                                                                             |

Bootstrap derives the **published synthetic fixture** bytes `00..1f` inside the receiver and fake UserClient. Its synthetic Ed25519 seed is also public. This demonstrates that keys and approved values do not pass through the controller command interface; public fixtures provide no production secrecy or human approval. A reviewed external-authority key-delivery protocol, secure real PSK ingress and receiver-bound key custody remain required in PR-08. Never replace those gates with this fixture profile.

Provisional proof resource bounds: 8,192-byte command JSON; 263,164-byte UTF-8 relay envelope; 16 pending socket callbacks; 3 pending requests; 20 retained grant records. The last bound is storage capacity, **not** an hourly request policy: terminal receipts are evicted under pressure and forgotten handles return `GRANT_GONE`; live records expire normally. Pending approval expires after 180 s and an approved item after 300 s. No status call extends either deadline. Production denial/rate policy, configurable TTL and full provider lifecycle remain PR-08 obligations. Ingress bounds and epoch/socket checks prevent old queued work from affecting a replacement connection.

Pinned `CredentialData` permits optional `username`, `password`, `totp`, `uri`, `notes`, `credentialId` and `domain` ([source](https://github.com/bitwarden/agent-access/blob/3b000d15af71be5ddcf8893b099f3a66d386be9d/crates/ap-client/src/types.rs)). The proof validates those types, checks URI/domain against the requested registrable domain, retains only required username/password buffers and immediately drops unused notes/IDs/TOTP. Explicit wiping reduces lifetime without proving complete JavaScript heap erasure.

## Build and test

```bash
bun run packages/browser-receiver/build.ts
bun test packages/browser-receiver/test/receiver.test.ts
bun test packages/browser-receiver/test/browser.integration.test.ts
bun run verify
```

The build prepares `dist/manifest.json`, `worker.js`, a static owned-tab probe and a SHA-256 build receipt. It adds no dependency, installs nothing, and produces no signed release or production configuration. The artifact is ready for local unpacked loading; reviewed packaging/signing/update distribution and ZIP publication are later work.

The integration requires an installed Chromium (`CHROMIUM_BIN` or the existing Playwright Chromium cache) and the approved Wrangler CLI. Missing Chromium is a failure, not a passing skip. It creates a disposable profile and a real local Worker/DO relay, sends synthetic credentials over the real pinned encrypted protocol, verifies no Bun/Buffer/process globals, checks metadata secrecy and cross-context denial, then uses **ServiceWorker.stopAllWorkers/startWorker** to terminate/start the actual MV3 worker. It proves old handles/epoch are unavailable and a new encrypted request succeeds. It also maps an owned extension page's numeric Chrome tab ID through `chrome.tabs.getCurrent/query`, distinct from its CDP target string, without broad tabs permissions. Every owned process, socket and scratch directory is removed.

The reusable [local setup action](../../.github/actions/setup-cft/action.yml) provisions official [Chrome for Testing](https://github.com/GoogleChromeLabs/chrome-for-testing) **159.0.8154.6** from the [Linux archive](https://storage.googleapis.com/chrome-for-testing-public/159.0.8154.6/linux64/chrome-linux64.zip), verifies the inspected archive SHA-256 `370601106c1b5619aae5f06f7a3fdc60836486135934779461e2a208d777f596` checks its actual executable version and sets `CHROMIUM_BIN` before the required test. CI invokes it after checkout; callers own always-run fixture cleanup. This digest pins the locally inspected artifact; it is not represented as a vendor-published checksum. The downloaded pinned binary also passed locally. Forced worker lifecycle is not proof of natural idle suspension, managed Grok Bot installation/update/coexistence, signed artifact identity, external KMS delivery, stock UserClient human approval, browser observation exclusion or real-vault end-to-end filling. Native production remains disabled.
