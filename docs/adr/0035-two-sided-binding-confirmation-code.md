# ADR-035: Two-sided binding of the Grok Bot connection and the vault with one fresh code

**Date**: 2026-12-04
**Status**: Accepted (owner approved this binding ceremony on 2026-12-04)
**Technology Radar**: TRIAL
**Supersedes**: None
**Superseded by**: In part by Accepted [ADR-036](0036-unlocking-bitwarden-on-the-access-page.md) for the unwired page-unlock clause, and by Proposed [ADR-040](0040-mobile-confirmation-and-opt-in-web-push.md) for pending-code invalidation on source lock or last source close; no acceptance of ADR-040 implied.

## Context and Problem Statement

The access page is the owner's control surface: it is reached from a three-minute phone link, keeps its address as a bearer secret in anonymous session-secret mode (ADR-032), and is about to gain the ability to unlock Bitwarden in the owner's browser. So far the requirement that both sides confirm one fresh challenge before access becomes active — the plain-language rule in the primary journey design and its requirement rows — had no concrete mechanism on this page: nothing tied a specific Grok Bot connection to a specific unlocked page session.

The gap is symmetrical. The page alone cannot prove anything to Grok Bot: whoever holds the page address can act on it, so a page saying "the owner approves" proves only that someone with the address approves. Grok Bot alone cannot prove anything to the owner: the tool surface never sees the page, so Grok Bot cannot demonstrate that it is referring to the connection the owner is looking at. The owner reviewed this on 2026-12-04 and chose a short, fresh, human-relayed code: after unlocking Bitwarden on the page, the page shows a six-digit code; the owner reads it to Grok Bot; Grok Bot confirms it through a tool call; the session binds only when both sides have confirmed the same code.

## Decision Drivers

- **One fresh challenge, two confirmations**: The existing two-sided confirmation requirement (requirement section 4.5) demands that both principals bind to the same fresh challenge; a missing, stale or substituted confirmation must be refused.
- **No secret on the wire the owner does not speak**: The code travels through the owner's own voice or chat, a channel Grok Bot's tools cannot forge.
- **Short blast radius**: A code lives 120 seconds, allows at most five wrong attempts, and is stored only as a hash, so neither a server dump nor a shoulder surfer gains a reusable binding.
- **Unguessable failure**: Every refused confirmation looks identical from outside, so trying codes learns nothing.
- **Separate secrets stay separate**: The connection handle Grok Bot uses to name the connection is different from the page address, never appears on the page, and the page address never appears in a tool result.
- **Honest control strength**: In anonymous session-secret mode (ADR-032), whoever controls the open page could complete this ceremony too; this record does not claim otherwise, and Disconnect and revoke remain the hard stops.

## Considered Options

### Option 1: Let the page alone bind the session (rejected)

- **Pros**: No new tool, no code to read aloud, the fastest setup.
- **Cons**: This is one-sided confirmation. The tool side cannot name the connection it is authorizing, an unauthenticated Grok Bot caller could not be tied to the page session at all, and the same-fresh-challenge rule would be an unimplemented sentence in the spec.

### Option 2: A fresh six-digit code the owner reads to Grok Bot (Selected)

- **Pros**: Both sides provably reference the same challenge: the owner's Approve creates it moments before, Grok Bot's confirm must repeat it before it expires. The code is six digits, short enough to speak; the page shows it as two groups of three with a dash and the tool accepts either form, because Grok Bot is given what the owner reads out, worthless after 120 seconds and after five wrong tries. The room stores only its hash. The failure refusal is indistinguishable, so guessing is pointless. No new cryptography, no QR compare, no extra device.
- **Cons**: The owner performs one extra read-aloud step. In anonymous session-secret mode the page-side control is still the bearer address (ADR-032), so the ceremony binds agreement between the two live sides; it does not make the page address stronger.

### Option 3: Compare a handshake fingerprint like the rendezvous-code pairing mode (deferred)

- **Pros**: Familiar from the transport-level pairing design; displays two values to compare.
- **Cons**: Heavier UX for a browser page (two screens to compare), and it duplicates what a short spoken code already proves. The transport handshake remains a separate, transport-level concern; product connection confirmation is distinct from it.

## Decision

The room keeps a per-session access lifecycle: `opened` (the page as served today) → `unlocked` (the page reported that Bitwarden is unlocked in this browser, storing only a short display label the page provides) → `awaiting_confirmation` (the owner pressed Approve; a fresh six-digit code exists) → `active` (Grok Bot confirmed the code). `active` becomes `suspended` when the last open copy of the page closes and returns to `active` only after the page reports the unlock again. Every state becomes `revoked` on Disconnect, for good. When the last copy closes, `unlocked` and `awaiting_confirmation` fall back to `opened` with the code voided — keys live only in page memory, so a reload genuinely loses the unlock — and `active` becomes `suspended`.

At claim time the session also receives an opaque **connection handle** (`c.` plus twenty-two lowercase letters or digits), issued with the pairing link and returned by `bitwarden_pairing_guide` as `connection`. The handle never appears on the page; the page address never appears in a tool result. The handle alphabet excludes dashes so it can never collide with the diagnostic-redaction scanner's dash-shaped patterns.

The page drives the room over its existing WebSocket with four exactly-shaped messages: `poll` (as before), `unlocked` with a validated plain-text label of at most eighty characters and no control characters, `bind` (from `unlocked`, and equally from `awaiting_confirmation`, where it voids the current challenge — expired, attempt-exhausted, or still valid — and issues a fresh code with a fresh 120-second lifetime and a fresh attempt count, so the owner never reloads and never unlocks twice), and `disconnect` (from any state). Wrong shapes and disallowed messages change nothing. Every change is broadcast to all open copies of that session, and the plain code reaches only that session's own sockets. The code is valid for exactly 120 seconds; the room persists only its SHA-256 hash and counts wrong attempts up to five; the display code itself is kept only while the object is warm, so a hibernation restart at worst stops showing the code on newly joined copies — the page then offers the same Show a new code control — without weakening confirmation.

Grok Bot's side gets two public MCP tools. `bitwarden_pairing_confirm` takes `{connection, code}` and succeeds only in `awaiting_confirmation` with an unexpired code, fewer than five wrong attempts, and a matching code, returning `{status:"bound"}` and nothing else; wrong code, expired code, unknown connection, wrong state and exhausted attempts all return one indistinguishable `PAIRING_NOT_CONFIRMED` error. `bitwarden_pairing_status` takes `{connection}` and returns `{state}` and nothing else. The tools reach the room through an injected port, and the Worker calls the room with an internal request that carries an internal header; the Worker strips that header from every public `/pair` request, so a client can never issue an internal command itself.

What each confirmation proves, in plain language: the owner's Approve proves that the person controlling a browser that reports Bitwarden unlocked wants this ceremony started now, backed by a code fresh to the millisecond; Grok Bot's confirm proves that the connection named by the unguessable handle learned that exact code from the owner within its two-minute life. Together they are the two-sided confirmation of one fresh challenge. They do not approve any individual credential release — fresh per-release approval, narrowed only by the owner-approved allowance modes of ADR-033, is unchanged — and they do not claim the destination website is signed in.

## Consequences

### Positive Consequences

- **The two-sided requirement is a working protocol**: states, messages, tools and errors are implemented and tested at room level, at the MCP endpoint, and in the real Cloudflare runtime.
- **Guessing is useless**: one indistinguishable refusal, five attempts, 120 seconds, hash-only storage.
- **The owner can always recover on the page**: an expired or exhausted code no longer strands the ceremony; one Show a new code press voids it and mints a fresh code with a fresh lifetime and count, without a reload or a second unlock.
- **Secrets stay in their lanes**: the handle is not on the page, the page address is not in tool results, the label is the only page-provided string the room stores, and no key or token is ever stored or returned.
- **The room survives itself**: storage validation keeps damaged records from crashing the object, and a revocation is permanent even for lingering sockets.

### Negative Consequences

- **One more owner step**: reading a six-digit code aloud; the Show a new code press removes the old reload-and-reunlock recovery, not the read-aloud step itself.
- **Anonymous mode still bounds the control**: whoever can act on the open page can also run the ceremony and mint fresh codes (ADR-032); the passkey-controlled mode remains the intended stronger control, and Disconnect remains the hard stop.
- **A stale confirmation still costs an attempt**: if Grok Bot confirms a code the owner already voided with Show a new code, that attempt counts against the fresh challenge like any wrong code; only attempts counted before the void disappear.

### Neutral Consequences

- **Vocabulary**: "connection handle" (`c.` handle), "confirmation code" and the six access states are now page-session terms; they are different from the transport pairing token, the Grok Bot Grant handle (`bwg_`), and the Bitwarden passkey mode.
- **The unlock is an integration point**: the page script exposes `notifyBitwardenUnlocked(label)` internally with no button wired to it; the unlock work under construction will call it. Until then the page says plainly that Bitwarden unlock is not available and offers no way to pretend otherwise.

## Implementation Requirements

### Immediate Tasks

- [x] Implement the session lifecycle, the connection handle, the code ceremony, the two MCP tools, the internal-command header stripping, and the page bundle in `packages/mcp-plugin`, with room-level, endpoint-level and local-workerd tests.
- [x] Let the owner void a waiting challenge with one Show a new code press (owner decision follow-up of 2026-12-04): `bind` is accepted from `awaiting_confirmation` as well, so an expired or exhausted code never costs a reload or a second unlock.
- [x] Record the ceremony in requirements section 4.13, user story US-35, the PRD, and this record.

### Future Considerations

- [ ] Wire `notifyBitwardenUnlocked` to the Bitwarden unlock work (separate change; no production activation), keeping the label plain, short and free of keys or tokens.
- [ ] Prove end-to-end with the real unlock that a reload falls back to `opened` and that no unlock material reaches room storage or tool results.

## Related Decisions

- **ADR-004**: Fresh human approval stays the authority for each release; this ceremony is connection binding, never release approval.
- **ADR-029**: The owner page remains the default source; this record implements its two-sided confirmation step.
- **ADR-032**: Anonymous session-secret mode stays the page's control strength; the ceremony adds agreement between the two sides, not a stronger page control.
- **ADR-033**: The owner-approved allowance modes sit above an active session; neither this ceremony nor a code creates or extends a release allowance.

## References

- [Requirements section 4.13 — Binding the Grok Bot connection and the vault](../spec/04-requirements.md#413-binding-the-grok-bot-connection-and-the-vault)
- [US-35 — Bind Grok Bot and Bitwarden with one code read aloud](../spec/05-user-stories-acceptance.md#us-35-bind-grok-bot-and-bitwarden-with-one-code-read-aloud-m)
- [The primary access design, "Access lifecycle and close semantics"](../architecture/browser-session-access.md)
- [The pairing room implementation](../../packages/mcp-plugin/src/pairing-room.ts) and its [binding tests](../../packages/mcp-plugin/test/pairing-binding.test.ts)

---

*Both sides confirm one fresh code: the owner's Approve mints it on an unlocked page, Grok Bot must repeat it within two minutes, and every other outcome is the same refusal.*
