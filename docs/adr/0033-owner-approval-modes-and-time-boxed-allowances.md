# ADR-033: Owner approval modes and time-boxed allowances on the access page

**Date**: 2026-12-04
**Status**: Accepted (owner approved this policy change on 2026-12-04)
**Technology Radar**: TRIAL
**Supersedes**: Only the "fresh human approval for every single release" clauses of ADR-004, ADR-029, and ADR-032, and only for as long as an owner-set allowance is active on the access page. In plain language: when the owner has chosen "allow all for a while" or "allow all until disconnect" and that allowance is still running, login requests no longer have to be shown to the owner one by one. The moment no allowance is active — by default, after the chosen time ends, after the owner stops it, or after a disconnect — every release must be shown to the owner for its own fresh approval again, exactly as ADR-004, ADR-029, and ADR-032 require. Every other clause of those records (where approval happens, what evidence it needs, the release boundary, the unqualified browser approval surface) is unchanged.
**Superseded by**: None

## Context and Problem Statement

Until now the specification required a fresh human decision for every single credential release, with no standing or timed approvals anywhere (ADR-004). The access page made the owner the approval surface, and the access decision refuses a release unless an open, unlocked page with a current unlock proof can prove it. That rule protects an owner whose agent runs unattended, but it also means a burst of routine sign-ins — five logins in one batch, or a run of similar tasks — interrupts the owner once per login even when they have just told the product to keep going.

The owner reviewed this trade-off and decided, on 2026-12-04, to allow time-boxed allowances on the access page. The decision must not quietly become the approval-free automation the PRD rejects: it has to say exactly who can set an allowance, exactly how long one can last, what it may and may not skip, and what happens on reload, corruption, and disconnect. It also has to compose with the existing access boundary, where `decideBitwardenRelease` already refuses any release without a current owner-side unlock proof.

## Decision Drivers

- **Owner control**: Only the Vault Owner, acting on the access page, may change the mode. A login request can never change the mode or carry an allowance.
- **Bounded automation**: A time-boxed allowance lasts exactly ten minutes, one hour, or one day — no other duration — and covers every site, not a per-site allowlist.
- **A hard off switch**: "Until disconnect" has no timer and ends only when the owner presses Disconnect or turns the allowance off. Disconnect always ends everything immediately.
- **Release boundary unchanged**: An allowance only skips the owner prompt. It never creates or extends access; a release still needs the open, unlocked page, and an access refusal always wins over any allowance.
- **Honest persistence**: Everything survives a page reload. A reloaded time-boxed allowance keeps its original absolute end time — a reload never extends it.
- **Fail-closed state**: A corrupt stored policy, a broken clock, or an unknown duration falls back to ask every time, never to a wider approval.
- **Convergence**: Several open copies of the page must agree on one mode without a central coordinator.

## Considered Options

### Option 1: Keep ask-every-time for every release forever (rejected)

- **Pros**: Strongest possible rule; no new state, no merge, no failure modes; the specification stays as written.
- **Cons**: The owner cannot opt into fewer interruptions even for a few minutes; every batch of logins interrupts once per login; the owner's own repeated confirmation becomes a rubber stamp that adds friction without adding information.

### Option 2: Owner-set allowances — time-boxed or until disconnect (Selected)

- **Pros**: The owner decides once, for a bounded window they chose, instead of once per login. The default stays ask-every-time, so nothing changes until the owner acts. The release boundary still gates every release, so an allowance cannot leak a secret by itself. Disconnect and stop give the owner an immediate off switch.
- **Cons**: While an allowance is active, sign-ins happen without a per-login human decision. In anonymous session-secret mode (ADR-032), whoever can act on the open page could also set an allowance — still bounded by the page being open and unlocked, and endable by Disconnect. Until-disconnect mode lasts indefinitely if the owner forgets it.

### Option 3: Standing or indefinite approval with no timer and no owner switch (rejected)

- **Pros**: No prompts at all, ever.
- **Cons**: This is the unattended, approval-free access the PRD non-goal and ADR-004 already reject; it cannot be reviewed or bounded, and a routine would inherit it silently.

## Decision

The access page offers the Vault Owner exactly three approval modes. **Ask every time** is the default: every request is shown to the owner. **Allow all for a while** skips prompts for exactly ten minutes, exactly one hour, or exactly one day — absolute constants, covering every site. **Allow all until disconnect** has no timer; it ends when the owner presses Disconnect or turns the allowance off.

An allowance only skips the per-request prompt. It never creates or extends access: releasing anything still requires an open, unlocked access page, which the existing access decision (`decideBitwardenRelease`) judges, and an access refusal always wins over any allowance. Origin checks, grant TTLs, audit, and the rest of the release boundary are unchanged.

Everything is remembered across a page reload. A restored time-boxed allowance keeps its original absolute expiry — a reload never extends it — and an expired allowance is dropped. An until-disconnect allowance is restored too and lasts until the owner turns it off or disconnects. Stop and Disconnect produce a new revision so stale copies of the page cannot bring an ended allowance back.

Only the owner, on the access page, can change the mode. A request that asks for a login can never change the mode or carry an allowance; the decision function does not even read request fields. Any wrong-shaped input — a corrupt stored policy, a non-finite or fractional time, an unknown duration — fails closed to ask every time. Durations are exact constants, an allowance is expired when `now` reaches its expiry, and multiple open copies converge by highest revision, with equal revisions resolving deterministically to the more restrictive state.

The policy decision is implemented as a pure module, `packages/common/src/approval-policy.ts`, with no imports, no I/O, and no DOM, so the same code runs in the browser page, the Cloudflare Worker, and tests. Wiring the modes into the page and the release path is a separate change.

## Consequences

### Positive Consequences

- **Fewer interruptions by choice**: A burst of logins inside a chosen window interrupts the owner once, not once per login.
- **The default is unchanged**: With no allowance active, every release needs its own fresh approval, exactly as before.
- **The release boundary still gates everything**: An allowance cannot outlive the open, unlocked page, and a refusal always wins, so the secret-exclusion and liveness guarantees keep their force.
- **Deterministic and testable**: The whole policy is one pure function set with exact-duration constants, absolute expiry, revision merge, and fail-closed defaults, verified by exhaustive tests.

### Negative Consequences

- **No per-login human decision inside the window**: While an allowance is active, sign-ins proceed without the owner seeing each one; a wrong request inside the window is only stopped by the release boundary, not by the owner's eyes.
- **Anonymous session-secret mode compounds this**: Whoever can act on the open page can set an allowance. The exposure stays bounded — the page must remain open and unlocked, Disconnect ends everything — but it is real, and the passkey-controlled mode of ADR-032 is the intended stronger control.
- **Until-disconnect mode can be forgotten**: It has no timer. The owner's protection is the visible mode state and the Disconnect switch.

### Neutral Consequences

- **Vocabulary grows**: "Approval mode" and "allowance" are now canonical terms; a Grant (`bwg_`) TTL is a different thing and stays separate.
- **Spec rows change in place**: SEC-2 and BSA-08 state the exception; the PRD non-goal keeps its meaning (no unattended, approval-free access) with the owner-set exception named.
- **No runtime change in this record**: The module and tests exist; the page and release path are wired by a later change, and nothing is activated in production.

## Implementation Requirements

### Immediate Tasks

- [x] Record the owner-approved modes in SEC-2, BSA-08, the PRD non-goal, requirements section 4.11, user story US-33, and the vocabulary shards.
- [x] Add the pure decision module `packages/common/src/approval-policy.ts` with exhaustive tests and 100% line coverage of the module.
- [ ] Wire the modes into the access page and the release path so an active allowance skips only the prompt, an access refusal still wins, and Disconnect ends everything (separate change; no production activation).
- [ ] Prove end-to-end that a reload restores the original absolute expiry and that Disconnect or Stop ends the allowance on every open copy.

### Future Considerations

- [ ] Audit mode changes and allowance usage as metadata-only events, consistent with FR-20.
- [ ] Revisit the interplay with passkey-controlled mode (ADR-032): whether an allowance should end when the page's control strength changes.

## Related Decisions

- **ADR-004**: Fresh human approval in the Bitwarden UserClient remains the authority whenever no allowance is active; this record narrows only its per-release prompt clause, while an allowance is active, for page-side requests.
- **ADR-014**: Metadata discovery stays permission-gated; selecting an item through an allowance still passes the same release boundary.
- **ADR-020**: Live leases and original absolute deadlines are a different mechanism; an allowance never extends a lease, a grant, or a permit.
- **ADR-029**: The owner page remains the default source; the modes live on that page, and its unqualified-surface qualification still applies.
- **ADR-032**: The page address is the current control; an allowance does not change that, and the passkey mode remains the proposed stronger control.

## References

- [Requirements section 4.11 — Owner approval modes and allowances](../spec/04-requirements.md#411-owner-approval-modes-and-allowances)
- [US-33 — Choose how often the access page asks me to approve](../spec/05-user-stories-acceptance.md#us-33-choose-how-often-the-access-page-asks-me-to-approve-m)
- [PRD non-goals](../spec/03-prd.md#33-non-goals)
- [Approval policy module](../../packages/common/src/approval-policy.ts) and its [tests](../../packages/common/test/approval-policy.test.ts)

---

*The owner-approved approval modes let the access page skip prompts only inside a bounded, owner-set allowance; every release still passes the unchanged release boundary, and ask-every-time remains the default.*
