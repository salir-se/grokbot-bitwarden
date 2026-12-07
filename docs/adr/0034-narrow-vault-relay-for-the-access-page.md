# ADR-034: Narrow vault relay from the access page to the Bitwarden cloud servers

**Date**: 2026-12-04
**Status**: Accepted (owner approved this deviation on 2026-12-04)
**Technology Radar**: TRIAL
**Supersedes**: Two clauses of the [primary access design](../architecture/browser-session-access.md), narrowly and only for Bitwarden Cloud accounts. In plain language: the design used to say the Worker must not add "an arbitrary HTTP proxy", and it drew the journey so the owner's page talked to Bitwarden directly, which kept vault connection material out of our Cloudflare infrastructure entirely. For exactly the three calls this record allow-lists, on the two Bitwarden Cloud regions, those two clauses no longer hold: the Worker now relays them. Everything else in that design keeps its full force — in particular every no-storage and no-logging rule, the fresh approval boundary, and the direct browser-to-vault path for self-hosted instances, which stays the required route there.
**Superseded by**: None

## Context and Problem Statement

The access page at `https://gbb.salir.one` is the tunnel between Grok Bot and the vault: it signs the Vault Owner into Bitwarden inside the browser, and the owner verifies each action on it. Signing in needs `POST accounts/prelogin/password` and `POST connect/token` on the identity service, and `GET sync` on the API service. The [cross-origin analysis](../analysis/bitwarden-browser-login-and-origin.md) proves from Bitwarden's own server code and from live preflight measurements that Bitwarden Cloud's CORS allow-list admits only Bitwarden's own origins — a browser at our origin gets no `Access-Control-Allow-Origin` on either the US or the EU cloud, deterministically, at the CORS layer. The page therefore cannot call the cloud API directly at all, no matter how correct its login code is. The analysis also shows the two remaining paths: a self-hosted instance whose operator points the CORS origin at our page (works, but does nothing for cloud accounts), and a relay outside the page's origin.

The owner decided on 2026-12-04 to build the narrow relay in our own Cloudflare Worker and, in parallel, to ask Bitwarden to admit our origin so a supported path may eventually replace this one. The decision had to be the opposite of the arbitrary proxy the design forbids: a fixed, tiny, reviewed exception with its own tests — never a general fetch shim — and it had to state honestly what it changes about who sees what in transit.

## Decision Drivers

- **Direct browser access is impossible for cloud accounts**: Bitwarden Cloud rejects our origin at the CORS layer by code, not configuration; no deployment choice of ours can change that.
- **The page host is already trusted with the master password**: the owner types the master password into the page, so whoever serves the page's JavaScript already receives it. A relay run by the same operator does not change who is trusted with the master password.
- **What does change in transit**: the login hash (the value derived from the master key and password that acts as the sign-in credential) and the vault session tokens (access and refresh) now pass through our Worker on the way to Bitwarden. The login hash is a bearer credential: whoever captures it can authenticate as the owner for the session's lifetime and read ciphertext and metadata the token can reach — though never decrypt the vault, because the master key never leaves the page.
- **Fixed destinations only**: exactly two regions, exactly three upstream paths. Self-hosted vaults stay out of scope for this version and keep the direct browser path.
- **A closed header policy in both directions**: what is forwarded is enumerated; everything else — cookies, `Origin`, Cloudflare-injected headers, our internal headers, unknown names, upstream cookies and identifiers — is dropped, because any passed-through header is an attack channel or a tracking channel.
- **Abuse containment**: per-caller, per-route rate limits (best-effort, in memory per isolate) so the relay cannot be turned into an open brute-force or amplification front.
- **Silence and amnesia**: the relay never logs a body or a header value, never stores anything, and never retries, because a logged body of `connect/token` would capture the login hash and a stored token is a session-theft target.

## Considered Options

### Option 1: Wait for Bitwarden to admit our origin (rejected as the sole plan)

- **Pros**: No new trust at all; no relay; nothing to maintain. The allow-list is code on Bitwarden's side, so this is the only path that removes the deviation entirely.
- **Cons**: There is no public mechanism or program today, and the timeline is outside our control; the page's core journey stays impossible while we wait.

### Option 2: Narrow relay in our own Cloudflare Worker (Selected)

- **Pros**: The only browser-to-cloud path that works today. The page calls its own origin — no cross-origin problem. The forwarding set is fixed and testable: three path/method pairs, two regions, a closed header policy, a 64 KiB body cap, per-address limits, fixed error codes, and no storage, logging or retries. The page host's trust position for the master password is unchanged.
- **Cons**: Our infrastructure becomes a vantage point in transit: the login hash and the vault session tokens pass through the Worker, so operator-side access to it (or a bug that logs or stores) could let someone authenticate as the owner and read ciphertext — never decrypt, because the master key never leaves the page. Availability and latency of sign-in now depend on the relay. A relay implementation mistake that widened the allow-list would be an arbitrary proxy; the tests must pin the list shut.

### Option 3: Local helper as the only cloud path (rejected for this journey)

- **Pros**: The cleanest trust model — the master password, login hash and tokens never touch our servers; the design already keeps it as the persistent-availability option.
- **Cons**: Requires an installation step, changes the default journey the owner selected (page-only, no install), and still does nothing for a first contact on a new device without setup.

## Decision

The companion Worker serves exactly two relay prefixes: `/vault/identity/<path>` and `/vault/api/<path>`. The allow-list has three entries and nothing else — identity `POST accounts/prelogin/password`, identity `POST connect/token`, api `GET sync` — answered with the Worker's usual 404 shape before any upstream call for every other path or method. The required header `x-vault-region` carries exactly `us` or `eu`; `us` maps the identity routes to `https://identity.bitwarden.com` and the api route to `https://api.bitwarden.com`, `eu` to the `.eu` hosts. No other destination is ever contacted; self-hosted vaults keep the direct browser path.

Towards the upstream, the relay forwards only the request body (capped at 64 KiB, refused with a fixed 413 before forwarding), `content-type`, `device-type`, and `authorization` on the api route only. The relay itself sets `bitwarden-client-name: grokbot-bitwarden`, `bitwarden-client-version: 0.1.0` and `accept: application/json` as constants in one place. Everything else — cookies, `Origin`, `cf-*` headers, the relay's and the pairing room's internal headers, and every unknown name — is dropped by building the upstream request from a fresh header set. Query strings are dropped, so no URL parameter reaches the upstream. Back to the page, the relay returns the upstream status, the upstream body streamed, `content-type`, plus `cache-control: no-store` and `x-content-type-options: nosniff`; no other upstream header is passed, so upstream cookies and identifiers cannot reach the page.

An unreachable upstream becomes a fixed 502 with a fixed JSON error code and no detail, attempted exactly once — the relay never retries. A client that sends a body to the GET route, a wrong method, an unknown region or an unknown path gets a fixed error and nothing is forwarded. Rate limits apply per caller address, taken the same way the pairing room takes it — the Worker copies Cloudflare's view of the caller into an internal header and replaces anything the client sent — with a per-isolate, in-memory window: `connect/token` 10 per minute, `accounts/prelogin/password` 30 per minute, `sync` 120 per minute, then 429 with `retry-after`. These limits are documented as best-effort: they live in one isolate's memory, so they bound a single attacker from one address under normal routing, not a coordinated flood. The relay never logs a body or a header value, never stores anything, and never retries; the upstream `fetch` is injected so no test ever touches the network. The relay surface stays out of the MCP tool surface entirely: no tool can reach it, and no tool result names it.

## Consequences

### Positive Consequences

- **The page's core journey becomes possible**: sign-in and sync work from `gbb.salir.one` for Bitwarden Cloud US and EU accounts today.
- **The exception stays tiny and provable**: three upstream paths, two regions, a closed header policy in both directions, one body cap and three limits, each pinned by tests that inject the upstream and so never touch the network.
- **The trust position for the master password is unchanged**: the page host already receives it; the relay adds no new holder of the vault-unlocking material.
- **Failures fail shut and quiet**: every refusal happens before any upstream call it can avoid, every error is a fixed code with no detail, and the relay logs nothing at all.

### Negative Consequences

- **Two bearer-grade values now transit our Worker**: the login hash and the vault session tokens. Operator-side compromise of the Worker, or any future bug that logs or stores, could let an attacker authenticate as the owner for the session's lifetime and read ciphertext and metadata — never vault decryption, which stays in the page.
- **The limits are honest but soft**: per-isolate memory means a coordinated or rotated-address flood is not stopped by the relay alone; Cloudflare's own edge protections remain the first line.
- **A new availability dependency**: sign-in and sync fail closed if the Worker or the upstream is down, with a fixed 502 and no automatic recovery.

### Neutral Consequences

- **The deviation is recorded, not hidden**: this record names the two superseded clauses and their exact replacement scope, so the design document and the implementation cannot drift apart silently.
- **The parallel ask continues**: requesting that Bitwarden admit our origin remains the preferred end state; if it is granted, this relay and this deviation can be retired.
- **Spec rows change in place**: a new requirements section and user story state the relay's contract; the secret-exclusion, logging and fresh-approval boundaries are restated, not weakened.

## Implementation Requirements

### Immediate Tasks

- [x] Implement `packages/mcp-plugin/src/vault-relay.ts` with the injected upstream fetch and one routing block in the Worker, and pin every rule above in `packages/mcp-plugin/test/vault-relay.test.ts`.
- [x] Add one local-workerd outcome test that runs the real Worker and proves the fixed refusals happen before any upstream call.
- [x] Record the requirement rows (VR-01..08) in the requirements section 4.12, the acceptance criteria in US-34, and one PRD sentence.
- [x] Update the package README (responsibilities, endpoints, diagram, tests).

### Future Considerations

- [ ] Track the Bitwarden origin-allow-list request; retire the relay if a supported path is granted.
- [ ] Reconsider self-hosted/Vaultwarden targets through the direct browser path, which this record deliberately does not change.
- [ ] Re-evaluate the per-isolate limits against real traffic once the page is live, instrumenting first rather than tuning speculatively.

## Related Decisions

- **ADR-013**: Cloudflare-first infrastructure is where this relay lives; the Worker already hosts the page and the MCP endpoint, so no new platform is introduced.
- **ADR-029**: The owner page stays the default vault client; the relay serves exactly that page's sign-in and sync needs and adds no approval surface.
- **ADR-032**: Anonymous session-secret control of the page is unchanged; the relay neither strengthens nor weakens the page address as the control.
- **ADR-007 / ADR-015**: The ap-relay transports for receiver traffic are a different relay; this record concerns only the page-to-vault HTTP relay.
- **ADR-033**: Owner approval modes govern releases; the relay precedes all of that and carries no approval semantics.

## References

- [Cross-origin analysis: why the page cannot call Bitwarden Cloud directly](../analysis/bitwarden-browser-login-and-origin.md)
- [Primary access design: the superseded clauses](../architecture/browser-session-access.md)
- [Requirements section 4.12 — Vault relay from the access page](../spec/04-requirements.md#412-vault-relay-from-the-access-page)
- [US-34 — Relay the page's vault calls through our own Worker](../spec/05-user-stories-acceptance.md#us-34-relay-the-pages-vault-calls-through-our-own-worker-m)
- [Relay implementation](../../packages/mcp-plugin/src/vault-relay.ts) and its [tests](../../packages/mcp-plugin/test/vault-relay.test.ts)

---

*The narrow relay gives the access page exactly three fixed paths to two Bitwarden Cloud regions with a closed header policy, best-effort limits and no storage, logging or retries — the owner-approved exception that makes browser sign-in possible while leaving every secret boundary in force.*
