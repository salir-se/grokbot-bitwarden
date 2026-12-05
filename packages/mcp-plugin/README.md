# `@salir/gbb-mcp-plugin`

Track 2 **Streamable HTTP MCP Companion** hosted on **Cloudflare Workers** ([`ADR-013`](../../docs/adr/0013-cloudflare-first-production-infrastructure.md), [`ADR-028`](../../docs/adr/0028-authenticated-grok-companion-integration.md), [`docs/architecture/grok-companion-integration.md`](../../docs/architecture/grok-companion-integration.md)).

Add the Worker's HTTPS `/mcp` URL (or install the thin package in `plugins/grok-bitwarden/`) for Grok Bot or Cursor. See the [connection guide](../../docs/grokbot-connection-guide.md) for setup, hosting, publication, and the Track 1 native-provider boundary.

## Responsibilities

The separate, unactivated extension access-coordination capability adds `bitwarden_fill_request` only for authenticated callers with `companion:fill:request` and a privately provided `extensionFillPort`. Its owner/conversation/agent/browser context comes from authentication, never tool arguments. Input contains only connection/request handles, exact HTTPS origin, field mode and an idempotency UUID. Output is strictly bounded input state and field roles; provider extras are rejected. The default Worker has no host adapter and does not advertise this tool. `ExtensionFillCoordinator` requires enrolled source/receiver ports and an independently supplied atomic durable journal. `OwnerDeliverySession` supplies page-local fingerprint confirmation and single-use selected-item release but is not yet wired to the deployed UI/transport. The source controller now fences every asynchronous unlock generation and offers selected-field HPKE sealing without exposing plaintext. [Implementation status and remaining integration](../../docs/plan/extension-delivery-implementation.md).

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
6. **Access Page Rendering (`pairing-page.ts` + `pairing-app/`)**: Same-origin HTML/assets for the cookie-admitted owner page. Local key custody drives login → Disconnect → login; verification starts after explicit successful unlock, without another Approve button. The current short invitation can be copied from an accessible QR action, with a thirty-second invitation ring/countdown and a separate overall setup countdown. Connected status and Disconnect are centered. `scripts/build-pairing-app.ts` commits the browser bundle and a tooling test checks freshness. Strict no-framing/no-referrer/no-cache policy and same-origin assets remain; Argon2id uses the approved `hash-wasm` worker and the existing narrow `wasm-unsafe-eval` relaxation. Reachable owned secret buffers and references are cleared on lock, Disconnect, pagehide and expiry/revocation. Both public pages display immutable package-version/eight-character-commit build provenance with a truthful development fallback, without fetching a latest remote commit at render time.
7. **Browser-Admitted Access Page Sessions (`pairing-room.ts`)**: A Durable Object holds bootstrap links, sessions and admission hashes. First claim sets a per-room opaque `__Host-` cookie (Path=/, Secure, HttpOnly, SameSite=Lax) and persists a ten-minute unfinished-setup deadline. Same-browser tabs/reconnects require that cookie; a bare URL in another browser receives HTTP 409, and socket upgrades also require the exact request Origin. Only the current thirty-second invitation admits another browser, consuming/rotating on redemption and capping admission at sixteen browsers; an admitted browser merely redirects, and SVG reads do not consume admission. Admission survives zero sockets; browsers refusing cookies and legacy rows lacking admission proof fail closed. HTTP, WebSocket, internal MCP, after-hash and earliest-alarm checks enforce expiry. Expiry permanently revokes with pairing_expired, clears binding/challenges, requests, allowances, handoff and admissions, closes sockets and returns HTTP 410 requiring fresh pairing. Unopened bootstrap links last three minutes, admitted-browser retries five minutes, and no-open-copy idle lifetime is 24 hours; none extends the setup deadline. Existing link limits, hibernation, binding/migration and PAIRING_UNAVAILABLE behavior remain. The owner-selected requirements and tradeoffs are recorded in the [Proposed admission/deadline decision](../../docs/adr/0039-browser-admission-and-pairing-deadlines.md).
8. **Narrow Vault Relay (`vault-relay.ts`, `ADR-034`)**: Because Bitwarden Cloud's CORS allow-list rejects the page's origin, the Worker relays exactly three allow-listed calls for the access page — identity `POST accounts/prelogin/password`, identity `POST connect/token`, api `GET sync` — to the `us` or `eu` cloud hosts named by the required `x-vault-region` header, and contacts nothing else (self-hosted vaults are out of scope). It forwards only the request body (capped at 64 KiB → fixed 413), `content-type`, `device-type`, and `authorization` (api route only), sets `bitwarden-client-name: grokbot-bitwarden`, `bitwarden-client-version: 0.1.0`, and `accept: application/json` itself, and drops every other request header and all query strings; the page receives the upstream status and body plus `content-type`, `cache-control: no-store`, and `x-content-type-options: nosniff` and no other upstream header. Any unknown path or method is answered with the Worker's usual 404 before any upstream call; unreachable upstreams become a fixed 502, attempted once, never retried. Best-effort per-address limits (10 `connect/token`, 30 prelogin, 120 sync per minute, keyed by the caller address Cloudflare reports with forged internal values replaced) live in memory per isolate and are never persisted. The relay never logs a body or header, never stores anything, and is unreachable from the MCP tool surface; the upstream `fetch` is injected so no test touches the network.
9. **Two-Sided Binding Ceremony (`pairing-room.ts`, `tools.ts`, `protocol.ts`, `index.ts`, [ADR-035](../../docs/adr/0035-two-sided-binding-confirmation-code.md))**: Each session lives in `opened` → `unlocked` (the page reported Bitwarden unlocked with a short plain-text label) → `awaiting_confirmation` (explicit local unlock started verification; a fresh six-digit code, hash-only storage, 120 seconds, at most 5 wrong attempts) → `active` (Grok Bot confirmed the same code). The page's `bind` message works from `unlocked` and from `awaiting_confirmation`: a Show a new code press voids the current challenge — expired, attempt-exhausted, or still valid — and issues a fresh code with a fresh lifetime and attempt count, so the owner never reloads or unlocks twice; from any other state `bind` changes nothing. The last closed copy suspends an active session and voids an unlocked or waiting one, and terminal `disconnect` revokes for good. The account-card `account.disconnect` instead clears shared state on the retained page and starts a new ten-minute verification window only after a completed binding; repeated unbound resets do not extend it. At claim time the session receives an opaque connection handle (`c.` + 22 characters), different from the page address, returned by the guide as `connection`, never shown on the page; a page address never appears in a tool result. The page drives the room with `poll`, `unlocked`, `bind` and account-reset/lock/terminal-disconnect messages; wrong shapes change nothing, and changes broadcast to every open copy with the plain code reaching only that session's sockets. `bitwarden_pairing_confirm` succeeds only from `awaiting_confirmation` and returns one indistinguishable `PAIRING_NOT_CONFIRMED` error for every other outcome; `bitwarden_pairing_status` returns only `{state}`. The page's `lock` message (ADR-036) returns an `unlocked` or `awaiting_confirmation` session to `opened` with the code voided and suspends an `active` session — the same fallback as the last page copy closing — because the unlock keys live only in page memory. Both tools reach the room through an injected port that calls internal room routes with an internal header; the Worker strips that header from every public `/pair` request, so a client cannot issue an internal command.
10. **Owner-Verified Requests and Approval Modes (`pairing-room.ts`, `pairing-app/approvals.ts`, `tools.ts`, `protocol.ts`, `index.ts`, [ADR-037](../../docs/adr/0037-owner-verified-login-requests-and-approval-modes.md))**: Each session stores one approval policy — the plain JSON of the shared, fail-closed module in `@salir/gbb-common` — and the server's `state` message carries that policy and the mode it means right now. The page sends `policy.set` (`allow_all_timed` with exactly `10_minutes`, `1_hour`, or `1_day`, or `allow_all_until_disconnect` behind a browser confirmation and a danger note), `policy.stop`, and `policy.sync`, with which a copy offers the policy its browser keeps in IndexedDB (not a secret); the room merges with `mergeApprovalPolicies`, so open copies converge on the highest revision, equal revisions never widen approval, and a reload restores an allowance with its original absolute expiry. Disconnect ends everything under a revision no stale copy can beat. Wrong shapes and corrupt policies change nothing; the mode can be set in any session state and never changes it. When Grok Bot calls `bitwarden_request_login {connection, website, reason?}`, the room validates the website as an `https:` origin without user info, path, query, or fragment (normalized to the origin) and the reason as optional plain text of at most 200 characters with control characters removed — before anything is stored — then refuses unless the session is `active` (a fixed error naming that state alone), at most three requests are pending, and at most twenty exist in the rolling hour (fixed `LOGIN_REQUEST_LIMITED`). A request is `{id, website, reason, state, createdAt, expiresAt}`; with an active allowance it is `auto_approved` at once and lands in the page's activity list, otherwise it is `pending` for exactly 180 seconds and every open copy sees it under "Needs your decision". `bitwarden_request_result {connection, request}` reads its current state (`pending`, `auto_approved`, `approved`, `denied`, `expired`), and `request.decide` on the page applies the owner's decision only to a pending, unexpired request of that session, broadcasting the outcome. Both tools return exactly `{request: {id, website, reason, state}}` — the decision record only: nothing is looked up, released, or delivered, and no result or state message carries more. A foreign connection handle and an unknown request id share one indistinguishable `REQUEST_NOT_FOUND` error. The page renders the Approvals panel (radio modes, the three durations, countdown and prominent Stop while an allowance is active), the decision list, and an activity list of the last twenty outcomes that never implies anyone signed in anywhere.

## Endpoints

- `GET /health` — Public non-secret health metadata (`service: "mcp-plugin"`, `secretHandling: "none"`).
- `GET /.well-known/oauth-protected-resource` — RFC 9728 OAuth protected-resource metadata (`configured`, `resource`, `authorization_servers`, `scopes_supported`).
- `POST /mcp` — Streamable HTTP JSON-RPC 2.0 MCP endpoint negotiating `2025-03-26` (default), `2025-06-18`, and `2026-07-28`, returning `instructions`, `structuredContent`, and tool `annotations`.
- `/pair/...` — Browser-admitted access page sessions ([ADR-032](../../docs/adr/0032-anonymous-session-and-bitwarden-passkey-control.md)), the binding ceremony ([ADR-035](../../docs/adr/0035-two-sided-binding-confirmation-code.md)), and owner-verified requests and approval modes ([ADR-037](../../docs/adr/0037-owner-verified-login-requests-and-approval-modes.md)): `POST /pair/bootstrap` issues one three-minute link with its `connection` handle, the link redirects to a secret page address, and that page keeps a hibernating WebSocket and a 30-second handoff code for other browsers. `POST /pair/internal/confirm`, `POST /pair/internal/status`, `POST /pair/internal/request-login`, and `POST /pair/internal/request-result` are the Worker's internal commands and answer only with the internal header, which the Worker strips from every public request. Without the `PAIRING_SESSIONS` binding every `/pair` route answers `503 PAIRING_UNAVAILABLE`. `GET /pair/kdf-worker.js` serves the page's key-derivation worker under the page's strict headers.
- `/vault/identity/<path>` and `/vault/api/<path>` — The narrow vault relay (`ADR-034`): `POST /vault/identity/accounts/prelogin/password`, `POST /vault/identity/connect/token`, and `GET /vault/api/sync`, each with the required `x-vault-region: us|eu` header, forwarded to the Bitwarden Cloud hosts of that region and to nothing else. Every other relay path or method answers `404 NOT_FOUND` before any upstream call; a body over 64 KiB answers `413`, a body on the sync route answers a fixed `400`, an unreachable upstream answers a fixed `502`, and exhausted per-address limits answer `429` with `retry-after`. On `gbb.salir.one` these routes reach the Worker through the install host, which forwards `/vault/identity/*` and `/vault/api/*` to it (`sites/gbb/src/worker.ts`).

## Companion MCP Tools

1. **`bitwarden_pairing_guide`** (public): A three-minute phone link and QR code for the secret access page, with cookie-based browser admission and without a Bitwarden passkey, plus the opaque `connection` handle for the binding ceremony. The page stores its address in the browser, keeps a WebSocket open, and shows a QR code that changes often so another browser can join. It does not unlock Bitwarden itself; the owner unlocks on the page it opens (ADR-036).
2. **`bitwarden_pairing_confirm`** (public, write): Confirms the six-digit code the owner read aloud from the access page for `{connection}`, as six digits or as the page shows it (`123-456`); returns exactly `{status:"bound"}`, and every refusal — wrong, expired or late code, unknown handle, other state, five wrong attempts — is one indistinguishable `PAIRING_NOT_CONFIRMED` error.
3. **`bitwarden_pairing_status`** (public, read-only): Returns exactly `{state}` (`opened`, `unlocked`, `awaiting_confirmation`, `active`, `suspended`, `revoked`, or `unknown`) for a connection handle.
4. **`bitwarden_request_login`** (public, write, [ADR-037](../../docs/adr/0037-owner-verified-login-requests-and-approval-modes.md)): Asks the owner's access page to decide one login for `{connection}` and one `https` origin (`website`, optional plain-text `reason`). Returns exactly `{request: {id, website, reason, state}}` — the decision record only; no credential is looked up, released, or delivered. Refusals: `SESSION_NOT_ACTIVE` naming the state alone, fixed `LOGIN_REQUEST_LIMITED` beyond three pending or twenty per hour, `INVALID_ARGUMENT` for an off-rule website or reason, and one indistinguishable `REQUEST_NOT_FOUND` for unknown handles and for a page never opened — the fixed reply says no access page is open for the connection, asks the owner to open the page from the pairing link, and to call the tool again once `bitwarden_pairing_status` reports an active session.
5. **`bitwarden_request_result`** (public, read-only): Returns exactly `{request: {id, website, reason, state}}` with the current state (`pending`, `auto_approved`, `approved`, `denied`, `expired`) for the opaque `r.` handle from `bitwarden_request_login`.
6. **`bitwarden_connection_status`** (public): Caller-supplied non-secret connection guidance clarifying Track 1 requirements.
7. **`bitwarden_scrub_text`** (public): Runs `redactLeakedTokens` on diagnostic text before sharing.
8. **`bitwarden_owned_connection_status`** (authenticated, `companion:status:read`): Aggregate live/stale/unknown owner connection projection from `MetadataPort`.
9. **`bitwarden_metadata_diagnostics`** (authenticated + server `trustedContext`, `companion:status:read`): Non-secret request delivery/approval/submission diagnostics with `idempotency_key` support.
10. **`bitwarden_cancel_metadata_wait`** (authenticated + server `trustedContext`, `companion:wait:cancel`): Cancels only the companion's metadata wait/subscription without retracting native effects.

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

  subgraph MCP["Container: packages/mcp-plugin (Worker & Loopback Adapter)"]
    HTTP["[Component] Hardened HTTP Router\n/health, /.well-known, POST /mcp"]:::edge
    AUTH["[Component] OAuth JWT & Two-Tier Auth\n(auth.ts)"]:::comp
    PROTO["[Component] JSON-RPC & Negotiation\n(protocol.ts)"]:::comp
    TOOLS["[Component] Schema Guard, Idempotency & Tools\n(tools.ts, metadata-port.ts)"]:::comp
    PAIR["[Component] Access page sessions\npairing-room.ts, pairing-page.ts"]:::comp
    KDF["[Component] Page key-derivation worker\nkdf-worker.ts served asset"]:::comp
    RELAY["[Component] Narrow vault relay\nvault-relay.ts"]:::comp
    LOCAL["[Component] Opt-In Loopback Adapter\n(local-metadata-adapter.ts)"]:::comp
    GUARD["[Component] SEC-5 Token Redactor\n(@salir/gbb-common)"]:::comp
  end

  AGENT <-->|"HTTPS Streamable HTTP MCP"| HTTP
  OWNER <-->|"HTTPS pages and WebSocket polls"| HTTP
  OWNER <-->|"Master-key derivation in the page worker\n(Argon2id via hash-wasm, wasm-unsafe-eval)"| KDF
  OWNER <-->|"Three allow-listed vault calls"| RELAY
  HTTP --> PAIR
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

# Rebuild the generated page bundle after changing packages/mcp-plugin/pairing-app/
bun run build:pairing-app

# Run the narrow vault relay, including one run in local workerd
bun test packages/mcp-plugin/test/vault-relay.test.ts packages/mcp-plugin/test/vault-relay.outcome.test.ts

# Run MCP preflight doctor CLI
bun run mcp:doctor -- --json

# Dry-run Cloudflare Worker deployment
(cd packages/mcp-plugin && wrangler deploy --dry-run)
```

The account card follows local key custody: login → Disconnect → login. Access controls and inline verification appear only after local unlock. Reusable `account.disconnect` clears shared binding and approval state under a persisted account revision, while `disconnect` remains permanent revocation. Regression tests cover repeated real-Chrome login cycles, disconnect during reconnect, cross-copy reset, hibernation and stale queued work.

Page typography uses shared, pinned Apache-2.0 font subsets: Roboto Slab display and Roboto Condensed text. The install build writes the same assets it serves at `/pair/fonts/`; full notices and provenance live in [the font asset documentation](assets/fonts/README.md). Local routing, binary identities and actual Chrome font readiness are tested.

The server state carries `pairingExpiresInMs` (number or null) and `terminalReason` (`pairing_expired` or null); these are read-only lifecycle metadata, not admission credentials. The local countdown fences queued unlock/bind work even during a socket outage. Successful Grok Bot confirmation clears the original setup deadline, so completed active/suspended sessions continue under their ordinary lifecycle. Room tests cover exact boundaries, legacy revocation and alarms; browser tests cover admission-aware fixtures, QR copy, countdown expiry, repeated account cycles and stale work.

Token HTTP 400 is interpreted as the supported sign-in protocol, including authenticator/e-mail or new-device challenges; it is not automatically an internal failure. An unrelated extension message-channel error has no confirmed cause in this change. API-key/biometric unlock, self-hosted connection routing, persistent public CLI operation and USB-key removal cutoff remain unavailable; protected Grok Bot filling still needs the qualified host integration described above.
