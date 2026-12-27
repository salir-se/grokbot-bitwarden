# `@salir/gbb-mcp-plugin`

Track 2 **Streamable HTTP MCP Companion** hosted on **Cloudflare Workers** ([`ADR-013`](../../docs/adr/0013-cloudflare-first-production-infrastructure.md), [`ADR-028`](../../docs/adr/0028-authenticated-grok-companion-integration.md), [`docs/architecture/grok-companion-integration.md`](../../docs/architecture/grok-companion-integration.md)).

Add the Worker's HTTPS `/mcp` URL (or install the thin package in `plugins/grok-bitwarden/`) for Grok Bot or Cursor. See the [connection guide](../../docs/guides/grokbot-connection-guide.md) for setup, hosting, publication, and the Track 1 native-provider boundary.

## Field pattern storage

The staging [agent-led recovery](../browser-receiver/README.md#agent-led-recovery) flow supports voluntary contributions. The owner checks a separate option on the access page. The MCP client cannot request sharing or read stored examples. The hub accepts a contribution only from the paired receiver after the owner's positive decision and successful live revalidation. A correction represents a proposed field role, never a successful login.

The [private SQLite table](src/field-learning.ts) in the existing SQLite-backed pairing Durable Object is created idempotently. It is separate from the session snapshot and needs no new binding. Each `username_patterns_v1` row represents an unknown text field on an eligible native POST form paired with a current password. The four key columns hold a label family, ID or number suffix, and the shapes of the field's name and ID. Each shape is absent, the family stem, or the stem with an ID or number suffix. The 160 possible combinations contain no raw page text, URLs, account IDs, values or exact event times. Duplicates are ignored. The room alarm removes rows at UTC midnight on day 30 even after sessions close. The store is best effort. A failure grants no authority and leaves the retry independent.

There is no public query API or automatic rule promotion. Future processing should reproduce each candidate and its misleading alternatives on synthetic forms before changing recognition. To retire the store, stop collection first and allow the remaining samples to expire before dropping the table. Run `bun test packages/mcp-plugin/test/field-learning.integration.test.ts` for SQLite validation and expiry and `bun run test:docker-hosted` for the actual access-page and receiver path.

## Responsibilities

For [agent-led recovery](../browser-receiver/README.md#agent-led-recovery), send `bitwarden_browser_teach` the paired connection, exact HTTPS origin and a point such as `{"x":214,"y":338,"role":"username","review":"owner"}`. Wait for the owner's access-page decision. Only `retry_allowed` calls for immediate rediscovery and a new, separately approved login fill. The agent submits and checks the protected page. This requires Ask every time. The review reference is private to the live browser and source.

For [local field teaching](../browser-receiver/README.md#teach-a-field-in-hosted-chrome), an MCP client calls `bitwarden_browser_teach` with its paired connection, exact HTTPS origin and a point such as `{"x":214,"y":338,"role":"username"}`. The hub forwards that transient suggestion to the current receiver. It stores no example. The client must stop after the response. Run `bun test packages/mcp-plugin/test/hosted.protocol.test.ts packages/mcp-plugin/test/hosted-delivery.test.ts` to check the protocol and relay.

The independent protected extension port retains its authenticated `companion:fill:request` scope, trusted owner/conversation/agent/browser context and separately provided `extensionFillPort`. Its native broker and observation/cleanup qualification remain required; the hosted staging profile below does not fabricate that authority.

Some requests always need a fresh decision in the owner page. The [manual fill rules](../common/src/owner-consent.ts) cover username-only requests on HCP Terraform and New Relic and email, password or paired requests on the ClickUp application. The relay cannot promote these requests to an allowance. The owner signs the required scope for one operation. Earlier receivers that cannot validate a new scope refuse it.

The staging trusted-browser profile is active only when `APP_ENV=staging`. It adds `bitwarden_browser_pair`, `bitwarden_browser_accounts`, `bitwarden_browser_fields`, `bitwarden_browser_teach`, `bitwarden_browser_fill` and `bitwarden_browser_cleanup`, backed by strict hosted contracts and the room-owned Hub. Accepted six-digit confirmation creates one receiver-enrollment grant with a fixed 120-second deadline from acceptance. The agent delivers the one-use invitation to our extension; automatic owner receipt/pin validation and extension own-key acknowledgement replace manual fingerprint comparison. Repeated pairing requests reuse the same invitation/deadline; its raw value is retained solely for retry until use, expiry or reset. Receiver replacement/reset requires a fresh code. The owner page retains only public pin/receipt metadata per connection/revision, matches a login under its supported saved URI policy locally and requires fresh Allow fill or an explicitly enabled current hosted fill allowance for encrypted releases. The transient source signing generation is accepted separately and is revoked on local lock, source/transport loss or reset. Only signed recipient ciphertext reaches the extension; MCP returns bounded pairing/discovery/outcome metadata. Legacy decision records and restored decision-only allowances never authorize credentials; new hosted fill grants follow the separately approved revision-bound policy. Grok Bot and the hosted control plane are trusted, including the first agent-selected recipient; there is no extension/host attestation or independent malicious-agent/service protection. The agent browser/runtime and destination page can observe inserted values. This does not establish protected DOM isolation or production Grok identity. See [the staging decision](../../docs/adr/0042-staging-hosted-owner-extension-transport.md) and [implementation checkpoint](../../docs/plan/extension-delivery-implementation.md).

1. **Strictly Non-Secret Companion Scope**: Provides Bitwarden onboarding guidance, binding confirmation, diagnostic log scrubbing, and optional OAuth-authenticated owner metadata projections. Never receives, stores, or returns plaintext passwords, TOTP seeds, notes, raw Bitwarden `credentialId` values, or `BW_SESSION` keys (`SEC-1`, `SEC-5`, `GCI-06`).
2. **Track 1 / Track 2 Authority Boundary (`GCI-05`)**: Native zero-plaintext browser autofill belongs exclusively to Track 1 (`packages/fill-executor`). `RequestBitwardenLogins`, `FillCredential`, `RequestBitwardenSaveLogin`, `SearchBitwardenItems`, `RequestBitwardenConnect`, `SetBitwardenPreference`, and any native/CDP/Shell/pairing/PSK tool calls are explicitly refused with `NATIVE_OPERATION_FORBIDDEN` (`isError: true`, `isSafeToRetry: false`).
3. **OAuth Resource Protection & Two-Tier Trust (`GCI-02`, `GCI-03`)**:
   - Unauthenticated `tools/list` returns the 7 public guidance/binding/request/scrub tools; authenticated `tools/list` returns all 10 tools.
   - Invalid `Authorization` headers fail immediately with `HTTP 401` and `WWW-Authenticate` on every route.
   - Owned tools enforce Bearer JWT (`EdDSA`, `ES256`, `RS256`) `iss`/`aud`/`exp`/`nbf`/scope verification before reading `MetadataPort` and recheck auth after awaited reads before returning data.
   - Tier 1 (`bitwarden_owned_connection_status`) returns aggregate owner status only; Tier 2 (`bitwarden_metadata_diagnostics`, `bitwarden_cancel_metadata_wait`) additionally requires server-verified `trustedContext` (`conversationId`, `agentId`, `browserId`), failing closed with `MISSING_TRUSTED_CONTEXT` otherwise.
4. **HTTP & Schema Hardening**:
   - Sets `Cache-Control: no-store` and `X-Content-Type-Options: nosniff` on all 2xx/4xx/5xx responses.
   - Restricts `/mcp` queries to empty or a single `?client=<grokbot|cursor|local-dev>`, and rejects any query params on `/health` and `/.well-known/oauth-protected-resource`.
   - Rejects non-empty `Content-Encoding` (`415`), validates/fast-rejects `Content-Length` (`400`/`413`) before streaming, enforces the 65,536-byte streaming UTF-8 cap, and catches unexpected exceptions with a sanitized `500` JSON-RPC `-32603` boundary.
   - Enforces `additionalProperties: false`, `maxLength`, `default`, `pattern`, and canonical `idempotency_key` SHA-256 fingerprint conflict detection (`IDEMPOTENCY_CONFLICT`).
5. **Loopback-Only Local Metadata Adapter (`local-metadata-adapter.ts`)**: Opt-in (`MCP_LOCAL_ADAPTER_ENABLED=true`, default `false`), binds strictly `127.0.0.1` or `::1`, validates `Host` and `Origin`, requires timing-safe private Bearer capability (`MCP_LOCAL_ADAPTER_TOKEN`), and exposes only allowlisted Track 2 metadata operations and `/health`.
6. **Access Page Rendering (`pairing-page.ts` + `pairing-app/`)**: Same-origin HTML/assets for the cookie-admitted owner page. Local key custody drives login → Disconnect → login; verification starts after explicit successful unlock, without another Approve button. The current short invitation can be copied from an accessible QR action, with a thirty-second invitation ring/countdown and a separate overall setup countdown. Connected status and Disconnect are centered. `scripts/build-pairing-app.ts` commits the browser bundle and a tooling test checks freshness. Strict no-framing/no-referrer/no-cache policy and same-origin assets remain; Argon2id uses the approved `hash-wasm` worker and the existing narrow `wasm-unsafe-eval` relaxation. Reachable owned secret buffers and references are cleared on lock, Disconnect, pagehide and expiry/revocation. Both public pages display immutable package-version/eight-character-commit build provenance with a truthful development fallback, without fetching a latest remote commit at render time. The page's protocol client re-exports the shared headless owner source (`@salir/gbb-common/owner-source/session`): one WebSocket with reconnect, the 1500 ms heartbeat poll, validation of the room's `state` messages (hosted request IDs, account revision and reset, pairing deadline, revocation) and the owner's commands. It reaches no DOM, window, storage or navigator; its socket, clock, timers, heartbeat worker and policy storage are injected, and the default-off Preview CLI uses the same session ([persistent local CLI decision](../../docs/adr/0050-persistent-local-cli-access-source.md)). `pairing-app/socket.ts` is the page's thin DOM adapter over that session and renders what it reports.
7. **Browser-Admitted Access Page Sessions (`pairing-room.ts`)**: A Durable Object holds bootstrap links, sessions and admission hashes. First claim sets a per-room opaque `__Host-` cookie (Path=/, Secure, HttpOnly, SameSite=Lax) and persists a ten-minute unfinished-setup deadline. Same-browser tabs/reconnects require that cookie; a bare URL in another browser receives HTTP 409, and socket upgrades also require the exact request Origin. Only the current thirty-second invitation admits another browser, consuming/rotating on redemption and capping admission at sixteen browsers; an admitted browser merely redirects, and SVG reads do not consume admission. Admission survives zero sockets; browsers refusing cookies and legacy rows lacking admission proof fail closed. HTTP, WebSocket, internal MCP, after-hash and earliest-alarm checks enforce expiry. Expiry permanently revokes with pairing_expired, clears binding/challenges, requests, allowances, handoff and admissions, closes sockets and returns HTTP 410 requiring fresh pairing. Unopened bootstrap links last three minutes, admitted-browser retries five minutes, and no-open-copy idle lifetime is 24 hours; none extends the setup deadline. Existing link limits, hibernation, binding/migration and PAIRING_UNAVAILABLE behavior remain. The owner-selected requirements and tradeoffs are recorded in the [Proposed admission/deadline decision](../../docs/adr/0039-browser-admission-and-pairing-deadlines.md).
8. **Narrow Vault Relay (`vault-relay.ts`, `ADR-034`)**: Because Bitwarden Cloud's CORS allow-list rejects the page's origin, the Worker relays exactly three allow-listed calls for the access page — identity `POST accounts/prelogin/password`, identity `POST connect/token`, api `GET sync` — to the `us` or `eu` cloud hosts named by the required `x-vault-region` header, and contacts nothing else (self-hosted vaults are out of scope). It forwards only the request body (capped at 64 KiB → fixed 413), `content-type`, `device-type`, and `authorization` (api route only), sets `bitwarden-client-name: grokbot-bitwarden`, `bitwarden-client-version: 0.1.0`, and `accept: application/json` itself, and drops every other request header and all query strings; the page receives the upstream status and body plus `content-type`, `cache-control: no-store`, and `x-content-type-options: nosniff` and no other upstream header. Any unknown path or method is answered with the Worker's usual 404 before any upstream call; unreachable upstreams become a fixed 502, attempted once, never retried. Best-effort per-address limits (10 `connect/token`, 30 prelogin, 120 sync per minute, keyed by the caller address Cloudflare reports with forged internal values replaced) live in memory per isolate and are never persisted. The relay never logs a body or header, never stores anything, and is unreachable from the MCP tool surface; unit tests inject `fetch`. Quick verification runs the relay in workerd against a loopback identity server. Staging smoke checks real US and EU prelogin with a synthetic email before intercepting vault calls for disposable Vaultwarden credentials.
9. **Two-Sided Binding Ceremony (`pairing-room.ts`, `tools.ts`, `protocol.ts`)**: The owner unlocks on the trusted page, verification starts automatically and Grok Bot confirms the owner-read six-digit code. Challenges retain only a durable hash, opaque id, original 120-second expiry and at most five wrong attempts. Explicit Show a new code replaces the challenge without extending the ten-minute setup deadline. Lock or last socket close drops source unlock and the account label while retaining a pending challenge under its original limits. A fresh unlock resumes it; confirmation from awaiting_confirmation activates, while confirmation from opened completes binding as suspended until fresh unlock. Both clear setup expiry. A tab may restore only its six-digit code and room/revision/id/original-expiry metadata from sessionStorage after authoritative matching; no vault material is persisted. Account Disconnect clears shared binding/challenge/approvals on the retained page, under a persisted revision, and restarts setup only after a completed binding; terminal disconnect is permanent. Internal commands require the Worker-only header stripped from public routes. Tools return only bound/status or indistinguishable fixed refusals. The [accepted ceremony](../../docs/adr/0035-two-sided-binding-confirmation-code.md) is narrowly refined by the owner-authorized [mobile continuity proposal](../../docs/adr/0040-mobile-confirmation-and-opt-in-web-push.md); accepted ADR bodies remain unchanged.
10. **Owner-Verified Requests and Approval Modes (`pairing-room.ts`, `pairing-app/approvals.ts`)**: The page controls ask-every-time, exactly ten-minute/one-hour/one-day allowances, or confirmed until-disconnect allowance. Policies converge by revision without widening equal revisions; reload retains original expiry, and disconnect ends them. Login requests validate an HTTPS origin and optional bounded plain-text reason before storage, enforce three pending/twenty per rolling hour and return only `{request:{id,website,reason,state}}`. Active sources may auto-approve under an allowance; completed suspended sources with a current notification subscription may queue pending metadata only and always force a prompt. Requests expire after 180 seconds. Allow requires active source access and this copy's local unlock; Deny may finish a pending request while suspended. Nothing is looked up, released, filled or signed in by a decision. Foreign/unknown request lookups use indistinguishable fixed errors. The [owner-mode decision](../../docs/adr/0037-owner-verified-login-requests-and-approval-modes.md) retains its release boundary under the [new mobile proposal](../../docs/adr/0040-mobile-confirmation-and-opt-in-web-push.md).

11. **Opt-in Notifications and Neutral Resume (`push.ts`, `notification-assets.ts`, `pairing-app/notifications.ts`, `notification-worker.ts`)**: After completed binding, explicit owner action may request permission and create a browser-global subscription. Later verified bindings may reuse already-granted permission and that existing subscription without another prompt or automatic subscription creation. Same-origin/admission/revision-checked settings return only availability, enabled state, public VAPID key and revision. The MIT `@block65/webcrypto-web-push@2.0.0` sender encrypts only an opaque intent for validated Apple push or Google FCM endpoints; generic lock-screen text contains no site, account, code or session link. Intent resolution rechecks admission, revision, request pending state and expiry before selecting its owner row; reset/revoke clears room subscriptions/intents, and device Disable records a non-secret local opt-out, removes the current-room mapping and unsubscribes globally, with cross-tab fencing and truthful cleanup retry. Browser profiles and installed apps retain separate preferences; none restores vault access. `/pair/` PWA assets start at neutral resume and never intercept/cache vault traffic. Phone task ordering and bounded tab code recovery do not preserve vault access. Actual remote provider delivery and physical-phone presentation remain unqualified; local Chromium dispatch is synthetic routing evidence.

## Endpoints

- `GET /health` — Public non-secret health metadata (`service: "mcp-plugin"`, `secretHandling: "none"`).
- `GET /.well-known/oauth-protected-resource` — RFC 9728 OAuth protected-resource metadata (`configured`, `resource`, `authorization_servers`, `scopes_supported`).
- `POST /mcp` — Streamable HTTP JSON-RPC 2.0 MCP endpoint negotiating `2025-03-26` (default), `2025-06-18`, and `2026-07-28`, returning `instructions`, `structuredContent`, and tool `annotations`.
- `/pair/...` — Browser-admitted access page sessions ([ADR-032](../../docs/adr/0032-anonymous-session-and-bitwarden-passkey-control.md)), the binding ceremony ([ADR-035](../../docs/adr/0035-two-sided-binding-confirmation-code.md)), and owner-verified requests and approval modes ([ADR-037](../../docs/adr/0037-owner-verified-login-requests-and-approval-modes.md)): `POST /pair/bootstrap` issues one three-minute link with its `connection` handle, the link redirects to a secret page address, and that page keeps a hibernating WebSocket and a 30-second handoff code for other browsers. `POST /pair/internal/confirm`, `POST /pair/internal/status`, `POST /pair/internal/request-login`, and `POST /pair/internal/request-result` are the Worker's internal commands and answer only with the internal header, which the Worker strips from every public request. Without the `PAIRING_SESSIONS` binding, or with an invalid `PUBLIC_ORIGIN`, every `/pair` route answers `503 PAIRING_UNAVAILABLE` and the pairing guide offers no link. `GET /pair/kdf-worker.js` serves the page's key-derivation worker under the page's strict headers.
- `GET/POST/DELETE /pair/<session>/notifications` — Private admitted-browser settings for a completed binding, with same-origin mutation Origin and account revision checks. POST accepts only endpoint and p256dh/auth subscription keys; successful responses are `{available,enabled,publicKey,accountRevision}` and failures are fixed.
- `GET /pair/notifications/resolve/<intent>` — Admitted-browser resolution of a current pending decision; no raw session address is carried in the push.
- `GET /pair/resume` — Neutral PWA launch; redirects to the most recent live admitted room from cookies or serves explicit current bootstrap/invitation paste. `GET /pair/sw.js`, `/pair/manifest.webmanifest`, `/pair/icon.svg`, `/pair/resume.js` and `/pair/resume.css` serve same-origin no-store assets without vault interception.
- `/` — On a standalone deployment (no install site in front), `GET`/`HEAD` answer a plain no-store HTML page that names the `/mcp` connector address, so the access page's link back to the site root does not end in a JSON `404`. Other methods answer `404 NOT_FOUND`.
- `/vault/identity/<path>` and `/vault/api/<path>` — The narrow vault relay (`ADR-034`): `POST /vault/identity/accounts/prelogin/password`, `POST /vault/identity/connect/token`, and `GET /vault/api/sync`, each with the required `x-vault-region: us|eu` header, forwarded to the Bitwarden Cloud hosts of that region (with `redirect: "manual"`, a fixed 502 for every 3xx reply and a bounded upstream timeout) and to nothing else. Every other relay path or method answers `404 NOT_FOUND` before any upstream call; a body over 64 KiB answers `413`, a body on the sync route answers a fixed `400`, cross-origin `Origin` or cross-site `Sec-Fetch-Site` requests (and requests lacking an admitted `__Host-gbb-browser-*` session cookie or same-origin `POST` `Origin` when `PAIRING_SESSIONS` is bound) answer `403` before any upstream call, an unreachable upstream answers a fixed `502`, and exhausted per-address limits answer `429` with `retry-after`. On `gbb.salir.one` these routes reach the Worker through the install host, which forwards `/vault/identity/*` and `/vault/api/*` to it (`sites/gbb/src/worker.ts`).

## Public access-page origin

Pairing links, both QR codes (the pairing link and the 30-second handoff code) and the redirect to the secret page address name one origin, and the page's WebSocket and notification-settings same-origin checks accept only that origin. `src/public-origin.ts` resolves it per request:

- **`PUBLIC_ORIGIN` set:** that value is used whichever host the request arrived at. It must be a bare `https://` origin (plain `http://` only for `localhost`, `127.0.0.1` or `[::1]`) with no user info, path, query or fragment; a single trailing `/` is accepted. Any other value fails closed: `/pair` answers `503 PAIRING_UNAVAILABLE`, the guide issues no link, `/admin/notifications/test` answers `503`, and the doctor reports the variable when run with the same value exported (`PUBLIC_ORIGIN=<value> bun run mcp:doctor`; it reads the shell environment, not Wrangler `[vars]`).
- **`PUBLIC_ORIGIN` unset or empty (default):** the host the request arrived at on Cloudflare, always as `https://`; only loopback keeps plain `http://` for `wrangler dev`. The hosted deployment relies on this: `gbb.salir.one` forwards `/mcp` and `/pair/*` through its service binding with the original URL (`sites/gbb/src/worker.ts`), so its links stay on `https://gbb.salir.one`.

The Worker delivers every public `/pair` request to the room on the resolved origin, and issues the pairing guide's bootstrap on the origin of the `/mcp` request itself. Client-supplied headers never choose the origin. The Worker's internal room commands keep the fixed `PAIRING_ORIGIN` base, because they never leave the Worker and name no public address. Set the variable with `wrangler deploy --var PUBLIC_ORIGIN:https://vault.example.com`, under `[vars]` in `wrangler.toml`, or, behind a tunnel, `wrangler dev ... --var PUBLIC_ORIGIN:https://<tunnel-host>`. When `WEB_PUSH_SUBJECT` is unset, a configured public `PUBLIC_ORIGIN` also becomes the VAPID contact subject; otherwise it stays `https://gbb.salir.one`.

```bash
bun test packages/mcp-plugin/test/public-origin.test.ts
```

## Companion MCP Tools

1. **`bitwarden_pairing_guide`** (public): A three-minute phone link and QR code for the secret access page, with cookie-based browser admission and without a Bitwarden passkey, plus the opaque `connection` handle for the binding ceremony. Display the QR from `qrSvgUrl` first. Fetching that image never admits a browser. Opening or previewing `pageUrl` can consume the invitation. Supply it only as a private inline-code fallback with previews disabled. The page stores its address in the browser, keeps a WebSocket open, and shows a QR code that changes often so another browser can join. It does not unlock Bitwarden itself; the owner unlocks on the page it opens (ADR-036).
2. **`bitwarden_pairing_confirm`** (public, write): Confirms the six-digit code the owner read aloud from the access page for `{connection}`, as six digits or as the page shows it (`123-456`); returns exactly `{status:"bound"}`, and every refusal — wrong, expired or late code, unknown handle, other state, five wrong attempts — is one indistinguishable `PAIRING_NOT_CONFIRMED` error.
3. **`bitwarden_pairing_status`** (public, read-only): Returns exactly `{state}` (`opened`, `unlocked`, `awaiting_confirmation`, `active`, `suspended`, `revoked`, or `unknown`) for a connection handle.
4. **`bitwarden_request_login`** (public, write, [ADR-037](../../docs/adr/0037-owner-verified-login-requests-and-approval-modes.md)): Asks the owner's access page to decide one login for `{connection}` and one `https` origin (`website`, optional plain-text `reason`). Returns exactly `{request: {id, website, reason, state}}` — the decision record only; no credential is looked up, released, or delivered. A completed suspended connection with a current notification subscription may queue pending metadata, even under an allowance, without source access. Refusals: `SESSION_NOT_ACTIVE` naming the state for ineligible sessions, with local-owner-unlock guidance and nextAction ask_user when suspended, fixed `LOGIN_REQUEST_LIMITED` beyond three pending or twenty per hour, `INVALID_ARGUMENT` for an off-rule website or reason, and one indistinguishable `REQUEST_NOT_FOUND` for unknown handles and for a page never opened — the fixed reply says no access page is open for the connection, asks the owner to open the page from the pairing link, and to call the tool again once `bitwarden_pairing_status` reports an active session.
5. **`bitwarden_request_result`** (public, read-only): Returns exactly `{request: {id, website, reason, state}}` with the current state (`pending`, `auto_approved`, `approved`, `denied`, `expired`) for the opaque `r.` handle from `bitwarden_request_login`.
6. **`bitwarden_connection_status`** (public): Caller-supplied non-secret connection guidance clarifying Track 1 requirements.
7. **`bitwarden_scrub_text`** (public): Runs `redactLeakedTokens` on diagnostic text before sharing.
8. **`bitwarden_owned_connection_status`** (authenticated, `companion:status:read`): Aggregate live/stale/unknown owner connection projection from `MetadataPort`.
9. **`bitwarden_metadata_diagnostics`** (authenticated + server `trustedContext`, `companion:status:read`): Non-secret request delivery/approval/submission diagnostics with `idempotency_key` support.
10. **`bitwarden_cancel_metadata_wait`** (authenticated + server `trustedContext`, `companion:wait:cancel`): Cancels only the companion's metadata wait/subscription without retracting native effects.

### Staging browser tools

When `APP_ENV=staging`, `bitwarden_browser_pair` requests the short-lived receiver invitation/dual confirmation, `bitwarden_browser_fields` returns opaque current field metadata or a `human_check` marker that asks the agent to hand the browser to the owner, and `bitwarden_browser_fill` creates or advances an operation using explicit field selections. These are connection-scoped staging capabilities, not production Grok account-identity proof. Pairing invitations are not vault-unlock tokens or permission to release an item. Every actual release still needs the owner page's fresh Allow fill. Results contain bounded status/roles or discovery metadata only; bounded terminal history preserves `input_unknown` without replay.

### Observe hosted fills without a webhook

In a personal chat, try one [Watch an app routine](https://docs.grok.com/grok-bot/routine-triggers) that calls `bitwarden_pending_events` with the paired connection. Establish a baseline before requesting input. Use it only if the platform accepts the tool and a check interval of at most 60 seconds. The usual ten-minute interval misses the three-minute intent. Remove the monitor on disconnect. No platform support for a particular connector or cadence is assumed.

A background helper can call `bitwarden_wait_for_event` with the connection and the original idempotency key as `operation_id`. Each wait lasts at most 30 seconds, bounded by the current intent and delivery deadlines. One waiter per operation and 64 per room are shared with normal fill waits. Repeat only a timeout within the original lifetime. Use active same-key polling if helpers cannot report back.

The tools return only fixed status and unexpired operation/event pairs. Delivery replaces readiness in the snapshot. No event is consumed by a read. Deduplicate by both fields and ignore unknown IDs. Only the originating task with its original arguments may recheck the operation or act on readiness. A helper never selects fields, submits a form or starts another fill.

## Optional Grok Bot routine

Active fills use bounded waits and same-key polling automatically. No routine setup or chat reply is required. Polling ends when the turn ends and cannot wake an idle bot.

1. Only for explicit webhook opt-in after pairing, ask Grok Bot to create or reuse one [webhook-triggered routine](https://docs.grok.com/grok-bot/routine-triggers). The routine should handle both fill events. Keep its POST URL and sender key out of chat, MCP, logs and source control.
2. With owner consent call `bitwarden_register_webhook` with `connection` and the routine UUID as `routine_id`. On `setup_required`, match the ID on the unlocked source page and privately paste the POST URL and sender key under **Grok Bot routine**. Use **Verify and connect**. This sends a single `{"event":"verification"}` probe which the routine should ignore. Only HTTP 200 enables notifications. The [Grok Bot webhook route](https://support.sandbar.com/hc/en-us/articles/56248276227220-Connect-Stream-to-Grok-Bot) must match `https://api2.cursor.sh/automations/webhook/<routine_id>` exactly. Other routes, queries and redirects fail closed.
3. Check the same UUID for `registered`. The private setup lives only in relay memory for that source and pairing. A restart can require setup again. Remove it on the page or pass `routine_id: null`. As an alternative, operators can preconfigure a destination via the [encrypted secret workflow](../../secrets/README.md) using the staging MCP Worker secret `GROK_ROUTINE_WEBHOOK` with JSON fields `id`, `url` and `key`. Removing that secret disables the preconfigured destination.
4. The Worker sends a best-effort Bearer-authenticated POST with only `event` and `operation_id`. It refuses redirects. Treat `fill_ready` and `fill_completed` as hints. Match the UUID against an outstanding operation, ignore duplicates and unknown IDs, and check the same operation through MCP. A routine starts a run and may lack the original chat context. Never start a new fill or submit a form solely because an event arrived.
5. Keep polling if setup or delivery fails. `bitwarden_browser_fill` accepts integer `wait_ms` from 0 to 3000. The default is 2000 with selection and 3000 otherwise. Pass 0 for immediate status. One call can wait per operation, with up to 64 waits per room. Excess calls return immediately. The wait does not extend an approval or input deadline.

Run `bun test packages/mcp-plugin/test/{routine-webhook,hosted-delivery,hosted.protocol,pairing-hosted-bridge}.test.ts` to exercise registration, removal, bounded waits, failure handling and the two events with synthetic destinations.

## Architecture Overview (C4 Component View)

```mermaid
flowchart TB
  classDef edge fill:#F38020,stroke:#B85B0E,color:#FFFFFF
  classDef comp fill:#85BBF0,stroke:#5D82A8,color:#000000
  classDef ext fill:#999999,stroke:#6B6B6B,color:#FFFFFF

  AGENT["[External] Grok Bot / Cursor MCP Client"]:::ext
  PORT_EXT["[External] Metadata Backend / OAuth JWKS"]:::ext
  OWNER["[External] Vault Owner browser"]:::ext
  BW["[External] Bitwarden Cloud identity & api - us/eu"]:::ext
  PUSH_PROVIDER["[External] Selected Apple / Google push endpoint"]:::ext
  SW["[Component] Owner notification service worker - no vault cache"]:::comp

  subgraph MCP["Container: packages/mcp-plugin (Worker & Loopback Adapter)"]
    HTTP["[Component] Hardened HTTP Router\n/health, /.well-known, POST /mcp"]:::edge
    AUTH["[Component] OAuth JWT & Two-Tier Auth\n(auth.ts)"]:::comp
    PROTO["[Component] JSON-RPC & Negotiation\n(protocol.ts)"]:::comp
    TOOLS["[Component] Schema Guard, Idempotency & Tools\n(tools.ts, metadata-port.ts)"]:::comp
    PAIR["[Component] Access page sessions\npairing-room.ts, pairing-page.ts"]:::comp
    ORIGIN["[Component] Public access-page origin\npublic-origin.ts - PUBLIC_ORIGIN or route host"]:::comp
    PUSH["[Component] Encrypted opaque notification sender\npush.ts"]:::comp
    KDF["[Component] Page key-derivation worker\nkdf-worker.ts served asset"]:::comp
    BEAT["[Component] Page heartbeat worker - tick only\nheartbeat.ts served asset"]:::comp
    SRC["[Component] Headless owner source - no DOM\npairing-app/owner-source.ts in the page bundle"]:::comp
    RELAY["[Component] Narrow vault relay\nvault-relay.ts"]:::comp
    LOCAL["[Component] Opt-In Loopback Adapter\n(local-metadata-adapter.ts)"]:::comp
    GUARD["[Component] SEC-5 Token Redactor\n(@salir/gbb-common)"]:::comp
  end

  AGENT <-->|"HTTPS Streamable HTTP MCP"| HTTP
  OWNER <-->|"HTTPS pages"| HTTP
  OWNER -->|"socket.ts DOM adapter renders from"| SRC
  SRC <-->|"WebSocket state, polls and owner commands"| HTTP
  OWNER <-->|"Master-key derivation in the page worker\n(Argon2id via hash-wasm, wasm-unsafe-eval)"| KDF
  OWNER <-->|"Three allow-listed vault calls"| RELAY
  BEAT -->|"1500 ms tick; the owner source sends the poll"| SRC
  HTTP -->|"Resolve link origin"| ORIGIN
  HTTP -->|"Requests on the public origin"| PAIR
  PAIR -->|"Pending intent only"| PUSH
  PUSH -->|"Encrypted opaque intent"| PUSH_PROVIDER
  PUSH_PROVIDER -->|"Generic notification"| SW
  SW -->|"Admitted current-intent resolution"| HTTP
  SW -->|"Open or focus pending decision"| OWNER
  HTTP --> RELAY
  RELAY -->|"Fixed 404/400/413/429/502 refusals\nbefore any upstream call"| OWNER
  RELAY -->|"identity prelogin & token grant,\napi sync - nothing else"| BW
  AGENT -.->|"Loopback HTTP (dev opt-in)"| LOCAL
  HTTP --> AUTH
  HTTP --> PROTO
  LOCAL --> PROTO
  PROTO --> TOOLS
  AUTH --> TOOLS
  TOOLS --> GUARD
  TOOLS -->|"Read-only metadata projection"| PORT_EXT
```

## How We Test It

```bash
# Run all unit, contract, auth, integration, and local-adapter tests with coverage
bun test packages/mcp-plugin --coverage

# Run the access page and its view-model
bun test packages/mcp-plugin/test/pairing-page.test.ts packages/mcp-plugin/test/pairing-app.test.ts

# Run the headless owner source (fake socket and timers; also proves it names no page API)
bun test packages/mcp-plugin/test/owner-source.test.ts

# Run the access page session room, the binding ceremony and the room-side lock
bun test packages/mcp-plugin/test/pairing-room.test.ts packages/mcp-plugin/test/pairing-binding.test.ts packages/mcp-plugin/test/pairing-lock.test.ts

# Run the page unlock controller, worker derivation and form wiring
bun test packages/mcp-plugin/test/unlock-controller.test.ts packages/mcp-plugin/test/kdf-worker.test.ts packages/mcp-plugin/test/unlock-ui.test.ts

# Real-Chrome transfer regression: derived-result transfer detaches the sender view;
# worker cleanup must not wipe that detached output, and password input is wiped in finally
bun test packages/mcp-plugin/test/kdf-worker-transfer.browser.test.ts

# Run the page in the pinned browser: the socket connects and keeps polling, unlock
# reaches the relay, the socket reconnects, refused IndexedDB cannot stop it, and no
# CSP violation anywhere; every element the page hides really stops rendering (the
# unlock form only after this browser unlocks its vault), and the master-password
# field is a masked text input no password manager sees as a login to save
bun test packages/mcp-plugin/test/pairing-page.browser.test.ts

# Against a real local vault (container from infra/compose.local.yaml on a free port):
E2E_VAULTWARDEN_URL=http://127.0.0.1:<port> bun test packages/mcp-plugin/test/pairing-unlock.outcome.test.ts

# Run the approval modes, login requests, and both request tools
bun test packages/mcp-plugin/test/pairing-approvals.test.ts

# Run the room in local workerd: explicit cookie/Origin headers, same-browser tabs,
# current-invitation admission, foreign-browser 409, full binding and approval flows
bun test packages/mcp-plugin/test/pairing-room.outcome.test.ts

# Strict push payload/endpoint and room admission/revision/expiry checks
bun test packages/mcp-plugin/test/push.test.ts packages/mcp-plugin/test/pairing-notifications.test.ts

# Explicit opt-in, neutral resume and real service worker with synthetic event dispatch;
# OS presentation/focus/open are stubbed, and no real provider/device receipt is claimed
bun test packages/mcp-plugin/test/notifications.test.ts packages/mcp-plugin/test/notification-assets.test.ts packages/mcp-plugin/test/notifications.browser.test.ts

# Rebuild the generated page bundle after changing packages/mcp-plugin/pairing-app/
bun run build:pairing-app

# Run the narrow vault relay, including one run in local workerd
bun test packages/mcp-plugin/test/vault-relay.test.ts packages/mcp-plugin/test/vault-relay.outcome.test.ts

# Run MCP preflight doctor CLI
bun run mcp:doctor -- --json

# Dry-run Cloudflare Worker deployment
(cd packages/mcp-plugin && wrangler deploy --dry-run)
```

The account card follows local key custody: login → Disconnect → login. Allow and allowance controls appear only after local unlock; a retained pending code with Copy or a pending decision with Deny can remain visible while locked without granting access. Reusable `account.disconnect` clears shared binding and approval state under a persisted account revision, while `disconnect` remains permanent revocation. Regression tests cover repeated real-Chrome login cycles, disconnect during reconnect, cross-copy reset, hibernation and stale queued work.

Page typography uses shared, pinned Apache-2.0 font subsets: Roboto Slab display and Roboto Condensed text. The install build retains the original assets served at `/pair/fonts/` and activates smaller landing-only variants at the same chosen weights; full notices and provenance live in [the font asset documentation](assets/fonts/README.md). Local routing, binary identities and actual Chrome font readiness are tested.

The owner-approved connection design uses the supplied square Grok Bot app icon from `assets/brand/grok-bot.json` and its adjacent base64 asset, shared through `src/page-brand.ts`. The original PNG bytes and full square viewport are preserved and served locally at `/pair/brand.png` (install page: `/brand.png`). Its inverted light/dark artwork applies to the logo only; the pages retain the approved blue/light palette. Neither an external image host nor a relaxed content-security policy is required. Asset identity, actual desktop/mobile layout and the live approval controls have separate regression checks.

The server state carries `pairingExpiresInMs` (number or null) and `terminalReason` (`pairing_expired` or null); these are read-only lifecycle metadata, not admission credentials. The local countdown fences queued unlock/bind work even during a socket outage. Successful Grok Bot confirmation clears the original setup deadline, so completed active/suspended sessions continue under their ordinary lifecycle. Room tests cover exact boundaries, legacy revocation and alarms; browser tests cover admission-aware fixtures, QR copy, countdown expiry, repeated account cycles and stale work.

Token HTTP 400 is interpreted as the supported sign-in protocol, including authenticator/e-mail or new-device challenges; it is not automatically an internal failure. An unrelated extension message-channel error has no confirmed cause in this change. API-key/biometric unlock, self-hosted connection routing and USB-key removal cutoff remain unavailable; persistent CLI operation is available only through the default-off decision-only Preview gate; protected Grok Bot filling still needs the qualified host integration described above.

Notification configuration is `WEB_PUSH_PUBLIC_KEY`, `WEB_PUSH_PRIVATE_KEY` and `WEB_PUSH_SUBJECT`. Keep the private operator key in SOPS/Cloudflare secrets and outside generated bundles/diagnostics; see [environment and secrets](../../docs/architecture/environment-and-secrets.md). Only validated Apple push subdomains and Google FCM endpoint paths are selected; Mozilla/Edge are not qualified. Provider acceptance is not device receipt or approval. iPhone requires Home Screen installation and user permission. Resume uses admitted cookies because Safari 17.2 copies cookies on installation but not other local storage ([WebKit](https://webkit.org/blog/14787/webkit-features-in-safari-17-2/)). There is no automatic permission request, background vault unlock or service-worker fetch/cache interception. Staging E2E is authorized, while actual provider and physical-phone evidence must still be recorded.

Page source liveness is reconciled from current-revision unlocked socket attachments, distinct from passive admitted views. Passive lock/close cannot suspend another source; losing the last source suspends even with other views open. Hibernation retains legitimate live markers, missing/stale markers fail closed, and status is a snapshot rather than a reservation for later requests. Each unlocked socket also records the server-received time of its latest heartbeat poll (the page polls every 1500 ms). The tick comes from `/pair/heartbeat-worker.js` (`pairing-app/heartbeat.ts`), a same-origin dedicated worker allowed by the existing `worker-src 'self'`: browsers throttle hidden tabs' page timers (Chrome's intensive throttling can reach one wake-up a minute after five hidden minutes), and in the measured case below a dedicated worker's timer kept its 1500 ms cadence while the page's own timer slowed to about 2 s. The worker only ticks; it never sees the socket, a key or a secret, and the page sends each poll. If no worker can start, or it fails, the page falls back to its own timer, which a hidden tab may throttle enough to read as suspended. `heartbeat.test.ts` and `pairing-socket.test.ts` cover the worker-driven cadence and the fallback; `pairing-page.browser.test.ts` hides the tab in pinned Chrome for 32 s (another tab in front, or a minimized window) and requires polls about every 1.5 s with the room's lease rule held at every arrival. With the worker removed the same test fails (17 polls in 32 s under Chrome's ordinary hidden-tab throttling). Limits: it runs against a stand-in server, not the room, with the page never unlocked, so "lease held" is the room's shared rule applied to the measured arrival times; it cannot reach the five-minute intensive-throttling stage in CI time; and it does not cover page freezing or discarding, or mobile backgrounding. Only the tick moved: the reconnect retry still runs on the page timer, so a hidden tab that loses its socket may reconnect late, and each reconnect starts a fresh worker, falling back to the page timer for that connection if the worker cannot load. Request creation, allowance auto-approval, Approve and hosted fill readiness/delivery call the shared `decideBitwardenRelease` at that moment; a heartbeat more than 5000 ms old is treated as a suspended connection (UL-03): nothing is approved, and new requests follow the existing suspended rules. It is not written to storage, so the next poll restores access. `pairing-source-lease.test.ts` covers the 5000/5001 ms boundary, passive and locked copies and recovery.

## Developer notification probe

Enable notifications on the admitted, paired access page first. Ask Grok Bot for that connection's current opaque `connection` handle from its pairing result, rather than copying the private access-page URL. To send a real request through the deployed room's Web Push sender:

```bash
bun scripts/test-notification.ts --connection 'c.<handle>'
```

The default endpoint is `https://gbb.salir.one/mcp`; `--endpoint http://127.0.0.1:8787/mcp` targets an already running local Worker. Custom endpoints require HTTPS except loopback HTTP. No developer VAPID credentials or admission cookies are needed or accepted by the script.

This creates one clearly labelled **decision-only** request for `https://example.com`, using `bitwarden_request_login`. It never invokes a fill tool or reads vault contents. All subscribed admitted copies of that connection may receive it. Under Ask mode it requests a decision; under an owner-enabled allowance the push is informational. You can Deny the test or leave it to its original three-minute expiry. Normal request quotas apply; use a disposable test connection where possible. No automatic retry is made because a failed response may follow successful request creation.

The JSON result reports request state and `notificationDelivery: "not_verified"`. Success means only that the server accepted the request; disabled subscriptions or a provider failure may prevent a notification. Check the physical device for receipt and tap through separately. The script does not change notification permission, subscriptions, approvals or allowance settings. It cannot notify an arbitrary website or an unpaired page.

Regression coverage runs notification settings through the **public Worker**, including stale-permission/subscription reconciliation, Disable, repeat cleanup and admission/origin/revision refusals. The script's composed HTTP/CLI test uses a real room and a captured push port; it does not contact a live push provider. Stale room mappings self-heal on the next settings reconciliation after the routing fix.

```bash
bun test packages/mcp-plugin/test/notifications.test.ts packages/mcp-plugin/test/pairing-notifications.test.ts scripts/test/test-notification.test.ts
```

## Operator notification API

`POST /admin/notifications/test` resolves a canonical private access-page URL inside the room. Send `Authorization: Bearer <MCP_ADMIN_TOKEN>` and JSON `{ "pageUrl": "https://gbb.salir.one/pair/s.<session>" }`; a self-hosted deployment names a page on its own public origin, and a page on any other origin answers `400`. The target must already be bound, unexpired and opted in from an admitted browser; suspended bindings may receive the normal pending test. No submitted URL is fetched. The dedicated operator token protects every `/admin/*` route before lookup; it is separate from MCP OAuth and must never reach browser code, Grok Bot, logs or URLs. [The operator privilege boundary](../../docs/adr/0048-token-protected-notification-diagnostics.md) explains the design.

To use the simple REST probe, load the operator token into `MCP_ADMIN_TOKEN` through the selected environment's existing secret process, run this command, paste one private page URL at its stdin prompt and press Ctrl-D. Keep the token and URL out of command arguments and shell history:

```bash
bun scripts/test-admin-notification.ts
```

Use `--endpoint http://127.0.0.1:8787/admin/notifications/test` for a local Worker; other custom endpoints require HTTPS. The page URL must be on the endpoint's own origin, so a self-hosted operator passes `--endpoint https://<your-origin>/admin/notifications/test`. The probe makes one request with a ten-second deadline, refuses redirects and does not retry. The response is HTTP 202 with `{requestState, notificationDelivery:"not_verified", providerDelivery}`. The bounded providerDelivery summary distinguishes accepted/gone/failed sends, HTTP statuses and fixed failure classifications without endpoints or provider bodies. This establishes request acceptance and the named provider outcome; provider acceptance does not prove physical-device receipt. Ordinary MCP and page status do not receive these operator diagnostics.

The test uses the same labelled `https://example.com` decision-only request as the connection-handle probe above. All opted-in admitted copies may receive it; owner allowances inform, suspended sources ask, and no credentials are read or filled. Three pending requests, twenty per hour and the original three-minute lifetime remain enforced. Deny the diagnostic or let it expire; prefer disposable connections. Inspect the page before retrying an uncertain response.

Staging activation was explicitly authorized and completed; absent/invalid `MCP_ADMIN_TOKEN` returns 503; wrong/missing authorization returns 401. For a new environment, generate 32 random bytes encoded as unpadded base64url, seal the value in the selected environment's root SOPS file and install that value as the MCP Worker's secret binding using the environment-secret deployment process. Do not store it in Wrangler `vars`, an API URL, this script or a public bundle. Application changes do not provision or rotate a token automatically. Provisioning, staging deployment and a chosen disposable-device receipt/opening test are separate operational steps. Rotate the environment token after exposure; no overlap or fallback token is accepted.

The isolated regression crosses the real CLI, public site router, companion Worker, room and captured push port over loopback HTTP. It proves private resolution and routing, with synthetic provider acceptance. Existing sender tests separately cover payload encryption, reset/opt-out races and provider failures.

```bash
bun test packages/mcp-plugin/test/admin-notifications.test.ts packages/mcp-plugin/test/pairing-notifications.test.ts scripts/test/test-admin-notification.test.ts
```

## Staging hosted owner/receiver path

```mermaid
flowchart LR
  A["MCP caller"] -->|"Opaque pair, field and fill requests"| H["Worker and room-owned HostedDeliveryHub"]
  H -->|"Bounded metadata only"| A
  H -->|"Code-derived enrollment receipt and intent"| O["Owner page and local vault controller"]
  O -->|"Fresh local consent; signed HPKE ciphertext"| H
  H -->|"Signed HPKE ciphertext"| E["Trusted hosted Chrome receiver"]
```

The private owner `page.hosted` port is excluded from `__gbbPairingPage`. Code-derived public enrollment receipt/pin validation may happen while locked; source creation and Allow fill require current local unlock. There is no separate Approve browser action. Local item IDs/names never enter hosted commands or MCP output. Owner-local labels may include usernames to distinguish equal titles; usernames never enter MCP, hosted commands, status or logs. Multiple eligible items require numeric local choice. The final binding commits the approved operation/request/origin/roles and current source/receiver. Notification focus uses announced hosted request IDs to avoid duplicate decision-only controls and never authorizes input.

Run `bun test packages/mcp-plugin/test/hosted-owner.test.ts packages/mcp-plugin/test/owner-delivery.test.ts packages/mcp-plugin/test/hosted-delivery.test.ts packages/mcp-plugin/test/pairing-hosted-bridge.test.ts packages/mcp-plugin/test/hosted-tools.test.ts` for isolated owner/Hub/MCP seams. Run `bun run test:docker-hosted` for the opt-in composed network journey. The [test matrix](../../docs/architecture/testing-strategy.md#hosted-delivery-tests-run-the-smallest-relevant-slice-first) identifies real versus fixture components and the separate staging/physical-device acceptance steps. Neither component tests nor a local network run alone qualify deployed Grok, physical phone push, live public websites, passkeys, self-hosted product routing or USB key removal.

To qualify the actual deployed transport, set `GBB_HOSTED_SERVICE_URL=https://gbb.salir.one` and the exact `GBB_VERIFY_SHA`, then run `bun run test:docker-hosted`. The runner checks deployed ZIP/receipt identity and uses a browser-local adapter to real disposable Vaultwarden. This is separate from Bitwarden Cloud, physical-phone push and actual Grok installation evidence.

Copies of **one same connection** share Connected/Disconnect status when any current source is unlocked, including the pre-confirmation `unlocked` and `awaiting_confirmation` states. A passive copy keeps its controller locked and states that another page holds vault access; it never obtains keys or sends a local unlock. Its pagehide/lock withdraws only its own source. Account Disconnect from either copy resets all copies to login under a new revision. Unrelated connections never inherit status or authority, and remote Connected never permits local encryption. See [the shared-status and one-code rationale](../../docs/adr/0043-single-code-enrollment-and-shared-connection-status.md).

Discovery and sealing honor the same [saved URI policy](../../docs/adr/0044-saved-uri-policy-for-owner-selected-logins.md), including companion Base domain default, Host ports, Never and refusal of path-sensitive modes. A matching second URI may qualify an item; names and another item's TOTP never qualify it. Run `bun test packages/mcp-plugin/test/unlock-ui.test.ts packages/mcp-plugin/test/unlock-controller.test.ts` for local state/eligibility, and `bun test packages/mcp-plugin/test/pairing-page.browser.test.ts --test-name-pattern 'two real tabs'` for actual Chrome tabs with real app/controller/KDF assets and stand-in room/vault responses. The passive tab must perform zero vault requests, derivations or unlock reports; its worker count leaves out the tick-only heartbeat worker every connected tab runs, and counts any other worker. This browser case is not actual server admission or physical-device evidence. Both page footers retain the yellow **Buy me a fika** link to the existing support destination.

### Hosted fill allowances and account choices

The [owner-approved staging refinement](../../docs/adr/0045-hosted-fill-allowances-and-account-discovery.md) reuses the access settings to authorize repeated encrypted fills while the current source is unlocked and the current allowance revision is valid. Stop, expiry, suspension and source loss fence unused automatic authority at readiness and sealing/delivery boundaries. Old decision-only policy is reset to Ask instead of promoted. Native protected release policy is unchanged.

`bitwarden_browser_accounts` asks the current source for one website's eligible logins. Temporary UUID handles map to raw items only in source memory; generic labels or explicit non-secret aliases and field capabilities can enter MCP, while usernames, item titles/IDs and secrets cannot. Ambiguous automatic requests finish needs_account. Automatic cards are read-only and push copy is informative; notification clicks still only focus a request. Tests in hosted-owner, hosted-delivery, hosted-tools, pairing-approvals and push/notification-worker cover these seams. The composed Docker journey also verifies two account choices, manual/automatic login and TOTP and Stop restoring a prompt.

Access-page device controls now share the secondary column: QR invitation followed by Stay informed, stacking after primary controls on phones. A new local unlock expands access settings, while repeated status updates preserve a manual collapse. Account display labels retain nonoverlapping prefix/suffix fragments, using heavier masking for short names and enforcing the existing 80-character limit. Pairing, local key custody and notification registration rules are unchanged. Socket/controller regressions and desktop/mobile rendered geometry cover these behaviors.

Notification setup compares an existing subscription’s application-server key with the current public sender key. A stale or unreadable key requires explicit Enable to replace it; the page first removes its stale room registration and does not silently report enabled. A matching key keeps the existing remembered preference. Unit tests cover recovery/failure/race behavior; the browser suite uses real showNotification/getNotifications for foreground/background records and denied permission, while push arrival and click actions remain synthetic.

`push.outcome.test.ts` exercises the real encrypted sender in the local Workers runtime using the deployment compatibility settings and an owned loopback provider. Only the destination is adapted; native request options, returned provider statuses and refusal to follow redirects are tested. The sender uses manual redirect handling because the deployed runtime rejects `redirect: error`; all redirects fail without forwarding authorization to their destinations. This offline contract does not establish real provider or physical-device receipt.

The access page's **Download access log (.jsonl)** saves the latest 1,000 sanitized observations retained per page in this tab's sessionStorage. Refresh and Bitwarden Disconnect preserve the journal; expiry exposes a read-only exporter without reconnecting. Credential values, account identities, private links, free-text reasons and raw vault IDs are excluded. Export metadata discloses dropped events and observation gaps; approvals and reported fills never claim sign-in. Storage refusal leaves an explicit in-memory-only warning. `access-log.test.ts` and socket regressions cover retention/privacy/failures; `pairing-page.browser.test.ts` performs actual desktop/mobile-width Chrome downloads after refresh/disconnect and expiry using fixture room metadata. See the [format, lifetime and evidence limits](../../docs/architecture/access-log.md).

Project mastheads, notification/Home Screen icons and the hosted receiver share the [GBB Orb in Shield assets](assets/brand/README.md). Individual Grok Bot and vault marks retain their role in activity and connection diagrams; the raster data is committed, so runtime builds need no image tool.

## Website sessions in the staging receiver

Use **Enable 24-hour cleanup** on the unlocked access page before the first fill. This opt-in applies to subsequent managed deliveries on that connection and account revision. A separate application after single sign-on can be added by confirming its HTTPS origin while its tab is active. The owner can force cleanup of one website, clear all managed sites and stop allowances, or choose **Emergency stop and disconnect**. Emergency stop immediately revokes the connection. The disconnected page cannot certify later removal. Ordinary Disconnect leaves existing cleanup deadlines in place.

The pairing Durable Object uses private SQLite tables for the policy, bounded operation keys and cleanup records. Each record binds the exact site to a connection, account revision and receiver epoch. The receiver registers only after committing its local deadline. An unregistered reservation expires with its delivery lease. Up to 20 sites may be active at once. A connection accepts up to 256 distinct early-cleanup request keys. Use the same key for retries. Cleared site history fences automatic re-entry. On retirement the service drops the connection's request keys and keeps issued deletion tickets at most 48 hours past their original deadline for offline acknowledgements. No cookie contents, credential values or website paths enter these records.

The [staging tool contracts](../../docs/spec/06-tool-contracts.md#611-staging-hosted-trusted-browser-tools) describe authority and outcomes. Run `bun test packages/mcp-plugin/test/browser-sessions.integration.test.ts packages/mcp-plugin/test/pairing-hosted-bridge.test.ts` for interruption, scope and emergency behavior. The [receiver guide](../browser-receiver/README.md#website-sessions-and-updates) explains browser-side limits.

### Mobile access page

The [v2 rollout switch](../../docs/reference/feature-flags/pairing-page-v2.md) opts phone-width pages into a dashboard. The page moves the existing controls before the session starts. Both layouts share unlock, approval, delivery, cleanup and disconnect handlers. Recent results come from the sanitized tab log. Run `bun run build:pairing-app` after client changes, then `bun test packages/mcp-plugin/test/pairing-page.browser.test.ts` with Chromium available.

## Website approvals on staging

With [website approvals](../../docs/reference/feature-flags/hosted-site-approvals.md) enabled, **Allow until disconnect** remembers the displayed fields for one login and exact HTTPS origin, including the port. Multiple matches require a current account handle for automatic selection. The page keeps permissions in memory until revocation, source loss, lock, disconnect or activation of the global allowance. Revoke in Permissions on mobile. Revocation cannot recall credentials already delivered.

Run `bun test packages/mcp-plugin/test/hosted-owner.test.ts` for account isolation and cancellation and `bun run test:docker-hosted` for multi-step fills with the browser receiver.
