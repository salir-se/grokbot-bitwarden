# ADR-037: Owner-verified login requests and approval modes on the access page

**Date**: 2026-12-04
**Status**: Accepted (owner decisions of 2026-12-04)
**Technology Radar**: TRIAL
**Supersedes**: None
**Superseded by**: None; Proposed [ADR-040](0040-mobile-confirmation-and-opt-in-web-push.md) adds a narrow suspended metadata-request path.

## Context and Problem Statement

The access page is where the owner controls Grok Bot's Bitwarden access. The binding ceremony (ADR-035) proves that the owner and Grok Bot agree on the same connection; the vault relay (ADR-034) lets the page sign in to Bitwarden Cloud from our origin. What the page could not do yet is its daily job: when Grok Bot asks for a login, the request had nowhere to appear, and the owner-approved approval modes of ADR-033 — ask every time, allow all for a while (exactly ten minutes, one hour, or one day), allow all until disconnect — existed only as a pure decision module with nothing wired to it.

The gap had two halves. The owner had no place to choose a mode and no place to see what Grok Bot is asking for. And Grok Bot had no honest way to involve the owner: without a request surface, either the bot acts silently or it invents its own approval flow, both of which would break the rule that only the owner, on the page, decides.

The owner decided on 2026-12-04: the page becomes the place where each action is verified. Grok Bot asks through a tool, the request appears on the page, the owner decides, and Grok Bot learns the decision — and nothing more.

## Decision Drivers

- **The decision is the whole result**: an approved request records the owner's choice. No credential is looked up, released, or delivered by this surface, and no tool result ever contains more than the request's id, website, reason and state. Saying "the owner approved it" is the honest report; "signed in" or "filled it" is never true of this step.
- **The owner's modes, exactly as chosen (ADR-033)**: ask every time is the default; the timed allowance is exactly ten minutes, one hour, or one day; until disconnect has no timer. An allowance only skips the prompt — it never creates or extends access.
- **Only the page can change the mode**: the mode messages exist only on the page's WebSocket; the request tool has no mode arguments, and a request can never change the mode or carry an allowance. Structurally, there is nothing for a request to hold.
- **Copies converge, reloads restore**: several browsers can hold the same page open. The policy is plain JSON with a revision; merging picks the highest revision and, at equal revisions, never widens approval. The page keeps its own copy in IndexedDB (it is not a secret) and offers it on connect, so a reload restores an allowance with its original absolute expiry — a reload never extends one.
- **Disconnect ends everything**: the allowance goes under a revision no stale copy can beat, and no request of the page is kept.
- **Bounded prompt surface**: at most three requests may wait for the owner at once and at most twenty may be created per hour per session; a pending request expires after exactly 180 seconds. The website must be an https origin without user info, path, query or fragment; the reason is optional plain text of at most 200 characters with control characters removed.
- **Guessing learns nothing**: a foreign connection handle and an unknown request id return the same fixed error, byte for byte. A request can only be created while the session is active; otherwise the refusal names the session's state and nothing else.

## Considered Options

### Option 1: Grok Bot keeps its own approval cache (rejected)

- **Pros**: No page work, no new tool, the fastest path for the bot.
- **Cons**: The owner would approve in chat or not at all — chat buttons and agreements never approve anything here — and the bot would hold a mutable "how often to ask" policy that the owner cannot see or turn off. This is exactly the unattended, approval-free access the PRD refuses.

### Option 2: The page holds the mode and the requests; Grok Bot asks through two tools (Selected)

- **Pros**: The owner sees and decides on the page they already control; the modes are the owner's own decisions of ADR-033, enforced by the shared fail-closed module; requests are bounded, validated, and expired; the tool surface stays strictly non-secret because the result is the decision record alone. The page's existing states, buttons and socket flow are unchanged.
- **Cons**: The owner must have the page open to decide — which is already the rule for access, not a new constraint. A pending request costs one poll cycle (up to five seconds) to reach every open copy.

### Option 3: Per-request allowances carried by the tool call (rejected)

- **Pros**: Flexible in theory — a request could say "approve me for an hour".
- **Cons**: A request that carries an allowance is a request that changes the mode, which is precisely what the owner forbade. The tool schema rejects unknown properties, and the room's decision never reads anything from the request except its description fields, so there is nothing to exploit.

## Decision

Each page session stores one approval policy — the plain JSON of the shared module — and the server's `state` message now carries that policy and the mode it means right now. The page drives the room over its existing WebSocket with five exactly-shaped messages: `policy.set` (either `allow_all_timed` with one of the three durations, or `allow_all_until_disconnect`, confirmed by the owner because it is the dangerous one), `policy.stop` (back to ask every time), and `policy.sync`, with which a copy offers what its browser kept; the room merges it so open copies converge and a reloaded page gets its allowance back with the original expiry. Disconnect ends everything. Wrong shapes and corrupt policies change nothing; the mode can be set in any session state and never changes the state.

A login request is `{id, website, reason, state, createdAt, expiresAt}` with states `pending`, `auto_approved`, `approved`, `denied`, `expired`. Grok Bot creates one with `bitwarden_request_login {connection, website, reason?}` and reads it with `bitwarden_request_result {connection, request}`; both return exactly `{request: {id, website, reason, state}}`. On arrival the room asks the shared module: with an active allowance the request is `auto_approved` at once and appears in the page's activity list; otherwise it is `pending` and every open copy receives it in the "Needs your decision" list with a three-minute countdown. The owner decides with `request.decide`; the decision is broadcast to every copy. Requests are visible only as the record above; nothing is looked up, released, or delivered, and no state message or tool result carries anything beyond the allowed fields.

The page renders an Approvals panel (three radio modes, the three durations, the danger note and confirmation for until disconnect, a countdown and a prominent Stop while an allowance is active), the pending list, and an activity list of the last twenty requests with their outcomes — approved by you, approved by an allowance, denied, expired — and never shows or implies that anyone signed in anywhere.

## Consequences

### Positive Consequences

- **The page is the place each action is verified**: the owner's decisions of ADR-033 are live — one mode selector, bounded allowances, one prompt per request unless an allowance is active.
- **Honesty is structural**: the tools cannot return a credential because the room never has one to return; the activity list's own words ("Approved by you") are the report.
- **Convergence and restoration are merge operations**: the highest revision wins and equal revisions resolve to the more restrictive state, so a stale copy can never widen approval, and a reload keeps the original expiry.
- **The surface is bounded and quiet**: three pending requests, twenty per hour, 180 seconds to decide, https origins only, reasons of at most 200 plain characters.

### Negative Consequences

- **The owner must watch the page**: with ask every time, a request the owner never sees simply expires after three minutes and Grok Bot reads `expired`.
- **Allowances are strong in anonymous mode**: whoever can act on the open page can set an allowance too; this record adds no stronger control than the bearer page address it lives on (ADR-032). Disconnect remains the hard stop, and the release boundary is unchanged.
- **Two copies may briefly disagree**: convergence happens on each message, so a stop on one copy reaches the other only after its next received message.

### Neutral Consequences

- **Vocabulary**: "login request" and its five states are now page-session terms, distinct from the Grok Bot Grant handle (`bwg_`) and from a Bitwarden item. A request is `approved` — the owner's decision — and nothing was "signed in".
- **The internal surface grows by two commands**: the Worker reaches the room for requests the same way it confirms codes, over internal routes whose header a public client can never send.

## Implementation Requirements

### Immediate Tasks

- [x] Store the policy per session, extend the state message with policy and mode, and accept the five policy and decision messages with strict shapes in `packages/mcp-plugin/src/pairing-room.ts`.
- [x] Implement login requests with the five states, the 180-second window, the three-pending and twenty-per-hour limits, website and reason validation, auto-approval by an active allowance, and the indistinguishable not-found error.
- [x] Add `bitwarden_request_login` and `bitwarden_request_result` with strict schemas, reaching the room through the injected port and new internal routes, with the Worker stripping the internal header from public requests.
- [x] Build the approvals panel, the decision list, the activity list and the IndexedDB policy copy on the page (`packages/mcp-plugin/pairing-app/approvals.ts` and small hooks), and rebuild the committed bundle.
- [x] Record the wiring in requirements section 4.15, user story US-37, the PRD, the companion skill, and this record.

### Future Considerations

- [ ] Wire the release boundary so a request decision participates in the actual credential release once the Bitwarden unlock work lands (separate change; an allowance still never creates access).
- [ ] Watch whether the three-minute decision window and the twenty-per-hour limit fit real usage; adjust only with fresh owner approval.

## Related Decisions

- **ADR-033**: The three modes and their limits are the owner's approved policy; this record wires them to the page and the request flow without re-opening them.
- **ADR-004**: Fresh human approval stays the authority for each release; an allowance skips only the prompt on this page, and an access refusal always wins.
- **ADR-032**: Anonymous session-secret mode remains the page's control strength; the mode selector lives on the same bearer address and adds no stronger control.
- **ADR-035**: The binding ceremony proves the connection; this record is what the bound session then shows the owner for each login.

## References

- [Requirements section 4.15 — Owner-verified login requests and approval modes on the page](../spec/04-requirements.md#415-owner-verified-login-requests-and-approval-modes-on-the-page)
- [US-37 — Decide each login on the access page](../spec/05-user-stories-acceptance.md#us-37-decide-each-login-on-the-access-page-m)
- [The approval-mode module](../../packages/common/src/approval-policy.ts) and [the pairing room implementation](../../packages/mcp-plugin/src/pairing-room.ts)
- [The approvals view](../../packages/mcp-plugin/pairing-app/approvals.ts) and [its tests](../../packages/mcp-plugin/test/pairing-approvals.test.ts)

---

*The page asks, the owner decides, and Grok Bot learns the decision — a decision record only, never a credential.*
