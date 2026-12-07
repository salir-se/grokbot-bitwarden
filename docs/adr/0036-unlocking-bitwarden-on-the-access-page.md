# ADR-036: Unlocking Bitwarden on the access page

**Date**: 2026-12-04
**Status**: Accepted (owner approved the page unlock on 2026-12-04)
**Technology Radar**: TRIAL
**Supersedes**: The single forward-looking clause of [ADR-035](0035-two-sided-binding-confirmation-code.md) that kept the page's unlock an unwired integration point ("the page script exposes `notifyBitwardenUnlocked(label)` internally with no button wired to it... the page says plainly that Bitwarden unlock is not available"). The binding ceremony itself is unchanged: unlocking is still exactly the precondition for Approve, and nothing about confirmation, release approval or the page address as control moves.
**Superseded by**: In part by Proposed [ADR-040](0040-mobile-confirmation-and-opt-in-web-push.md) for pending-code invalidation on source lock or last source close; no acceptance implied.

## Context and Problem Statement

The access page is the tunnel between Grok Bot and the owner's Bitwarden vault: it is where the owner verifies each action, and the binding ceremony of ADR-035 needs an unlocked vault before the owner can press Approve. Until now the page could not unlock Bitwarden at all — it said so plainly — because the browser-side login sequence had no implementation. The building blocks existed one layer down: the browser-safe key derivation and unlock primitives in `@salir/gbb-common/bitwarden` (validated prelogin parsing, PBKDF2 and injected-Argon2id master-key derivation, key stretching, the login credential, token-request construction with fixed failure classes, vault-key unwrapping, item decryption, wiping helpers), the narrow relay of [ADR-034](0034-narrow-vault-relay-for-the-access-page.md) (three allow-listed page-to-cloud paths), and the researched login sequence in [the login and origin analysis](../analysis/bitwarden-browser-login-and-origin.md).

What was missing was the piece that ties them together in the page: a state machine that walks prelogin, key derivation, token grant, second factors and sync; a place to run the expensive derivation off the UI thread; an honest form; and rules for where every key lives and when it is destroyed. The owner reviewed exactly these questions on 2026-12-04 and decided them.

## Decision Drivers

- **The master password must never leave the browser.** The page host already receives the master password — the owner types it into the page — so the decision is not about who is trusted with it, but about what happens to it afterwards: it is used in this page's memory to derive the master key and the login credential, and it is never stored, never put in a URL, and never logged.
- **The relay is the only way a browser at our origin can reach a cloud vault.** Bitwarden Cloud's CORS allow-list admits only Bitwarden's own origins, proven by source and live preflight measurement in the analysis; the page cannot call `identity.bitwarden.com` or `api.bitwarden.com` directly no matter how correct its code is. The page therefore reaches the cloud exclusively through the narrow relay — three paths, two regions — which ADR-034 already records with its closed header policy and never-store, never-log, never-retry discipline.
- **Derivation must not freeze the form.** PBKDF2 at 600,000 iterations and memory-hard Argon2id take seconds; running them on the page's main thread would freeze every button. The derivation runs in a dedicated Web Worker served from this origin.
- **Argon2id needs WebAssembly, and that is a real, narrow CSP relaxation.** Browsers block WebAssembly compilation unless the page's content security policy says `script-src 'wasm-unsafe-eval'`. Everything else in the sequence is pure WebCrypto and needs no relaxation.
- **Honest scope.** Classic (v1) accounts work with authenticator-app (provider 0) or e-mail (provider 1) second factors and the e-mailed new-device code. SSO accounts, other second-factor providers (Duo, YubiKey, WebAuthn, recovery codes), organisation items, and v2-account encryption are refused with fixed, plain messages instead of half-working.
- **Keys live only in page memory.** The user key, the RSA private key, the session tokens and the vault's encrypted items exist in the page's memory until Lock, Disconnect or the page closing wipes them. No storage API, no URL, no log, no tool result.

## Considered Options

### Option 1: Keep unlock out of the page until a supported Bitwarden web-client program exists (rejected as the sole plan)

- **Pros**: No new trust, no WebAssembly, no CSP relaxation; the cleanest end state.
- **Cons**: No public mechanism exists today, the timeline is outside our control, and the page's core journey — the one the whole binding ceremony depends on — stays impossible while we wait. The owner explicitly chose to build the page unlock now, in parallel with the origin-allow-list ask.

### Option 2: Unlock in the page: relay for transport, worker for derivation, page memory for keys (Selected)

- **Pros**: The journey works today for US and EU cloud accounts. The trust position for the master password is unchanged (the page host already has it); the derivation never blocks the UI; the CSP change is one token plus `worker-src 'self'`; and every refusal is a fixed code with fixed copy, so nothing secret can leak through an error message. The same modules run in Bun, so the whole state machine is testable without a browser and provable against a real local vault.
- **Cons**: The login hash and session tokens transit the relay (recorded already in ADR-034 — never vault decryption, because the master key never leaves the page). WebAssembly becomes a runtime dependency (`hash-wasm`, MIT) and the CSP gains `'wasm-unsafe-eval'` in `script-src` plus `worker-src 'self'` — a real, if narrow, relaxation that a reviewer must be able to find and challenge. Classic accounts only: owners on SSO, Duo, YubiKey or WebAuthn second factors cannot use the page yet, and the page must say so instead of failing cryptically.

### Option 3: Derive keys in the relay Worker at the edge (rejected)

- **Pros**: The page's CSP would stay untouched and a weak browser would still get fast derivation.
- **Cons**: It would send the master password (not just the derived login hash) through our infrastructure, moving vault-unlocking material into the relay and breaking the boundary that the master key and password never leave the page. The trust framing of ADR-034 — the relay is a vantage point in transit, never a holder of unlocking material — is worth keeping; seconds of browser-side derivation are an acceptable price.

## Decision

The page identifies itself to Bitwarden with the official `cli` client id (there is no third-party web client id to use, and impersonating the cli type is stated openly rather than papered over) and its own client name `grokbot-bitwarden`; these constants come from the primitives module in exactly one place. The Argon2id library is `hash-wasm` (MIT-licensed), approved by the owner on 2026-12-04, running inside the page's own key-derivation worker.

**The flow.** The owner picks the region (US or EU), types the account e-mail and the master password, and presses Unlock Bitwarden. The controller walks `idle → signing_in → unlocking → unlocked`, pausing at `second_factor` or `new_device` when Bitwarden asks for a code. Prelogin goes through the relay; the master key is derived in the worker (PBKDF2 on WebCrypto, Argon2id through hash-wasm); the login credential is computed and sent as the token grant; the answer is classified with the primitives' fixed classes. An authenticator or e-mail second factor prompts for a code and resends the same grant with the code; the e-mailed new-device code does the same with `newDeviceOtp`; SSO, unsupported providers and wrong credentials stop with fixed messages. On success the vault key and the RSA private key are unwrapped in page memory, sync is fetched through the relay, and the encrypted items are kept in page memory only.

**Where every key lives.** The master password exists in the form field and in transient copies for derivation, and is wiped (the bytes; the string itself dies with JavaScript's limits, which the docs state honestly). The master key lives in the worker's reply and the controller until the vault keys are unwrapped, then is wiped. The user key, RSA private key, session tokens and encrypted items live in the controller's session — page memory only, never localStorage, sessionStorage, IndexedDB, a URL, a log, or a tool result. `lock()` wipes what wiping can reach and forgets the account. Locking happens when the owner presses **Lock Bitwarden**, on Disconnect, when the page is unloaded, and when the socket reports the session revoked; the room is told with one new exactly-shaped message `{type:"lock"}`, which returns an `unlocked` or `awaiting_confirmation` session to `opened` with the code voided and suspends an `active` session — the same fallback the room already applies when the last page copy closes.

**What is refused, with fixed messages.** SSO accounts; second-factor providers other than 0 and 1 (Duo, YubiKey, WebAuthn, organization Duo, recovery codes as a provider); classic accounts whose prelogin values are below the official minimums or outside the supported ranges; wrong credentials (said plainly, without detail); unreachable upstreams; and vault items that need an organisation or per-item key are skipped in matching, never misread. No input value, key material, or vault content ever reaches an error message, a status line, or the room — the only account-derived string that leaves the page is the masked e-mail label (`jo***@example.com`), which is also the only string the room stores.

**The one CSP change.** `script-src` gains `'wasm-unsafe-eval'`, and `worker-src 'self'` is added. Everything else stays: `default-src 'none'`, same-origin-only code, styles, images, socket and worker, no framing. The worker script is served from this origin with the same strict headers, so the relaxation exists exactly where the derivation runs and nowhere else.

## Consequences

### Positive Consequences

- **The page's core journey works**: an owner can unlock a US or EU cloud vault in the browser, and the Approve step of the binding ceremony has something real to stand on.
- **The key boundaries are mechanical, not aspirational**: the controller is a small, injected, fully testable module; the worker has one message pair; the room's fallback semantics are reused, not reinvented.
- **Failures fail closed and quiet**: every refusal is a fixed code with fixed copy, in the page and in the worker replies alike.
- **The same code is provable**: the controller runs unchanged against a real local Vaultwarden in the outcome test, and the page plus worker run in the pinned browser with a zero-violation CSP assertion.

### Negative Consequences

- **Two bearer-grade values transit the relay** (login hash, session tokens), as recorded in ADR-034; the page unlock adds no new holder of vault-unlocking material.
- **The CSP is one token looser than before**, and `hash-wasm` becomes a runtime dependency of the companion package; both are recorded here and in the third-party notices so a reviewer can challenge them.
- **Classic accounts only for now**: SSO, Duo, YubiKey, WebAuthn, recovery-code unlock, organisation-item reading and v2-account encryption are refused with clear messages. Widening that surface needs its own reviewed decision.
- **A lost page is a locked vault**: because keys live only in page memory, closing the page (or locking) really loses the unlock; the room's fallback states and the owner's re-unlock are the recovery path.

### Neutral Consequences

- **The device identifier is not unlocking material**: a stable per-page-load UUID names this browser to Bitwarden's new-device check; it unlocks nothing and is kept in page memory like everything else.
- **The passkey control mode is unchanged**: this record concerns unlocking in the owner's browser, not the proposed Bitwarden passkey control of ADR-032.
- **Vocabulary**: "unlock the vault in this browser" is a page-session state; the masked label is a display label, not an account name; and nothing here changes `submitted` versus `signed in`.

## Implementation Requirements

### Immediate Tasks

- [x] Implement the unlock controller (`packages/mcp-plugin/pairing-app/unlock/controller.ts`) with injected relay fetch, injected derivation and plain-data status, and pin every state and refusal in `packages/mcp-plugin/test/unlock-controller.test.ts`.
- [x] Implement the key-derivation worker (`packages/mcp-plugin/pairing-app/unlock/kdf-worker.ts`), bundle it beside the page script, and serve it at `/pair/kdf-worker.js` under the page's headers.
- [x] Make the one CSP change and prove it in the pinned browser: the form renders and the worker derives Argon2id with zero policy violations (`packages/mcp-plugin/test/pairing-page.browser.test.ts`).
- [x] Add the room's `{type:"lock"}` message with the same fallback semantics as a page close, and pin it in `packages/mcp-plugin/test/pairing-lock.test.ts`.
- [x] Prove the real controller against a real local vault for a PBKDF2 and an Argon2id account, including item creation and website matching (`packages/mcp-plugin/test/pairing-unlock.outcome.test.ts`).
- [x] Record the requirement rows (UNL-01..10) in requirements section 4.14, the acceptance criteria in US-36, and the PRD sentences.

### Future Considerations

- [ ] Widen the supported second factors or add organisation-item reading only through a new reviewed decision; the fixed refusals stay until then.
- [ ] Track the Bitwarden origin-allow-list request (ADR-034); a supported path retires the relay and simplifies this record's transport story.
- [ ] Consider token-refresh handling (the access token lives an hour) if owners report long-lived page sessions; instrument first rather than guessing.

## Related Decisions

- **ADR-034**: The narrow relay is the only transport this page uses toward a cloud vault; the relay never holds vault-unlocking material.
- **ADR-035**: The binding ceremony is unchanged; unlocking is its precondition, and the lock message reuses the room's existing fallback semantics.
- **ADR-032**: Anonymous session-secret control stays the page's control strength; unlocking does not strengthen or weaken the bearer address.
- **ADR-004 / ADR-033**: Fresh per-release approval (narrowed only by the owner-approved allowance modes) sits above an unlocked session; this record adds no approval surface.

## References

- [Requirements section 4.14 — Unlocking Bitwarden on the access page](../spec/04-requirements.md#414-unlocking-bitwarden-on-the-access-page)
- [US-36 — Unlock Bitwarden on the access page](../spec/05-user-stories-acceptance.md#us-36-unlock-bitwarden-on-the-access-page-m)
- [The browser-safe Bitwarden primitives](../../docs/architecture/bitwarden-client-primitives.md) and [the login and origin analysis](../analysis/bitwarden-browser-login-and-origin.md)
- [The unlock controller](../../packages/mcp-plugin/pairing-app/unlock/controller.ts), the [key-derivation worker](../../packages/mcp-plugin/pairing-app/unlock/kdf-worker.ts) and their tests

---

*The owner's master password unlocks the vault in the owner's browser: derived in the page's worker, keys in page memory only, wiped on Lock, Disconnect and unload, reached through the narrow relay, and refused plainly everywhere this version honestly cannot go.*
