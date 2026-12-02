# Hidden Steps — What Developers Almost Always Forget

These are the non-obvious checks within each tactic that produce the highest-value findings.
Each section corresponds to a tactic number from the catalog. Only tactics with significant
"hidden steps" are listed.

---

## Tactic #1 — End-to-End Workflow Trace

**Hidden steps:**
- **Check the RETURN journey, not just the forward path.** Most testers trace sign-up → create → use.
  But what about: use → fail → retry? Use → cancel → resume? Use → leave for a week → come back?
- **Follow the data AFTER the workflow ends.** The user clicked "Send" — but did the email actually
  leave the server? Did the status update persist? Is there a background job that still needs to run?
- **Test the workflow on a SECOND run.** First run initializes state. Second run reveals assumptions
  about that state. Does the "create new" form pre-fill with the last entry's data? Does a counter
  increment when it should reset?

## Tactic #2 — Multi-User Role-Play

**Hidden steps:**
- **Check what EACH user sees after the OTHER acts.** User A creates a record. Does User B see it
  without refresh? Does User B see it with the right permissions? Does User B's cache stale?
- **Check what happens when both users act on the SAME record.** Not just "concurrent edit" but: A
  opens edit form, B deletes the record, A clicks Save. What happens?
- **Verify role VOCABULARY matches across all layers.** Backend may use `member`, frontend uses `user`,
  database stores `viewer`. If any layer doesn't recognize a valid role from another layer, the UI
  crashes or permissions silently fail.

## Tactic #11 — State Machine Verification

**Hidden steps:**
- **List ALL states, not just the documented ones.** Code often adds states that aren't in the spec.
  Grep for every status/stage assignment. Build the ACTUAL state set from code, not from docs.
- **Check that TERMINAL states are actually terminal.** Can a `closed_won` lead be moved back to
  `discovery`? Can an `archived` item be unarchived? If the state machine doesn't prevent it,
  the LLM or a concurrent operation WILL do it eventually.
- **Verify every state appears in EVERY place that switches on state.** If the funnel counts
  `contacted`, `replied`, `interested` but another code path also sets `pending_outreach`, the funnel
  has a gap — entities in that state are invisible to metrics.
- **Check counter fields that accompany state.** `followUpCount`, `retryCount`, `sequenceStep` —
  are these incremented idempotently? Can they exceed their intended range? Does NaN bypass the check?

## Tactic #17 — Effect-Before-Durability Audit

**Hidden steps:**
- **Trace the EXACT ordering of: (a) external side effect, (b) local state persistence.** If (a)
  happens before (b), a crash between them means the effect happened but the system doesn't know.
  The next run repeats the effect (duplicate email, double charge, re-labeled external message).
- **Check BOTH the success path AND the error path.** On success, does the status update persist
  before or after the external call? On error, does the status update TO FAILED persist, or does the
  record stay in its pre-attempt state (meaning a retry will re-attempt)?
- **Check the LABELING pattern.** Systems that mark external records as "processed" (email labels,
  webhook delivery flags, queue acks) before persisting the local representation create permanent
  data loss on crash — the external system won't re-deliver, but the local system never recorded it.

## Tactic #18 — Per-User vs Shared-State Ownership

**Hidden steps:**
- **For EVERY config/settings field, ask: "whose truth is this?"** If it's per-user (my email
  connection, my OAuth token), it must NOT be in shared config. If it's shared (workspace API key), it must NOT be
  in per-user storage. Mix-ups cause the value to flip between users.
- **Check what happens when TWO users read AND write the same shared config field.** If User A's
  action writes a status check result to shared config, and User B's action writes a different
  result, the config flaps between their realities.
- **Trace the WRITE path separately from the READ path.** A field may be READ from shared config
  but WRITTEN by a per-user operation. That means one user's write affects everyone's read.

## Tactic #22 — Equivalent-Flow Diff

**Hidden steps:**
- **Find EVERY pair of code paths that should produce the same result.** Common pairs:
  - Two import handlers (header import vs settings import)
  - Two implementations of the same handler (legacy vs refactored)
  - Two session builders (initial login vs token refresh)
  - Two save paths (manual save vs auto-save)
  - Two delete paths (UI delete vs API delete vs cascade delete)
- **Diff them STRUCTURALLY, not just textually.** Same logic in different order counts as a
  divergence. One path has a validation the other doesn't. One path awaits, the other doesn't.
- **Check VERSION DRIFT.** When one path was updated (bugfix, feature), was the other updated too?
  The fix in path A that was never applied to path B is a confirmed regression-in-waiting.

## Tactic #23 — Cascading Delete Analysis

**Hidden steps:**
- **Follow the OUTBOUND references, not just inbound.** Deleting a Lead is obvious. But what about
  the Messages that reference that Lead? The Signals? The Account.contacts array? The scheduled
  follow-ups with nextFollowUpAt pointing to that lead?
- **Check whether AUTOMATION still acts on orphaned records.** A deleted lead's approved email
  can still be sent by the scheduler if the scheduler reads from messages (which still exist).
- **Verify that DISPLAY code handles missing references gracefully.** If a view joins Lead → Message
  and the Lead is gone, does it show "Unknown" or crash?

## Tactic #24 — Error Handling Path Coverage

**Hidden steps:**
- **Check what "default" means in every catch/fallback.** The most dangerous pattern is `catch { return defaultSuccess() }`.
  If the default is "approved" or "success", then every error silently becomes a green light.
- **Trace RETRIES on permanent errors.** Does the retry logic distinguish between transient (429,
  503) and permanent (400, 401, 404) failures? Retrying a 400 wastes budget and delays the pipeline.
- **Check whether errors are CLASSIFIED before being handled.** Network `TypeError: Failed to fetch`,
  HTTP 429, HTTP 500, JSON parse error, timeout — all require different responses. If they're all
  caught by the same handler, the response is wrong for most of them.

## Tactic #41 — Race Condition Simulation

**Hidden steps:**
- **Identify every READ-MODIFY-WRITE sequence.** The pattern is: `getCollection()` → mutate one
  item → `setCollection(entire array)`. Two concurrent operations = last writer wins, first writer's
  changes silently disappear.
- **Check whether the ENTIRE COLLECTION is replaced on each write.** If `setCollection('leads', leads)`
  replaces all leads, then modifying one lead overwrites concurrent changes to OTHER leads.
- **Trace CROSS-COLLECTION atomicity.** Operations that write to 2+ collections (save signal + update
  account + create company) without a transaction leave partial state on failure between writes.

## Tactic #52 — Persisted-Schema Coverage Diff

**Hidden steps:**
- **Enumerate collections from THREE sources and compare:**
  1. Storage adapter (what tables/keys actually exist)
  2. Export function (what collections appear in backup)
  3. Reset function (what collections get cleared)
  Any drift = data loss on restore or orphans on reset.
- **Check whether NEW collections added since the export/reset code was written are covered.**
  This is the most common failure: a feature adds `campaigns` to storage, nobody updates the
  export list, backups silently exclude campaign data.
- **Verify that RESET actually works.** If config persistence is merge-based (`deepMerge(existing, partial)`),
  then `saveConfig({})` merges nothing — settings survive a "reset all data" operation.

## Tactic #82 — Role-Switch Walkthrough

**Hidden steps:**
- **Check the SETUP CHECKLIST from a non-admin perspective.** Does it tell non-admins to complete
  admin-only steps? Does it show fake "success" when the write silently fails due to read-only tokens?
- **Check whether ADMIN UI actually calls working APIs.** Admin panels that show member management UI
  but call super-admin-only endpoints return 403 for regular admins — the UI is a stub.
- **Verify PERMISSION enforcement at HANDLER level, not just UI.** Hiding a button is not security.
  If the API endpoint has no auth middleware, any HTTP client can call it.

## Tactic #97 — Human-Promise Audit

**Hidden steps:**
- **Follow EVERY documented recovery path to its end.** If docs say "label the email with X to rescue
  it," actually trace: does the code query for that label? Does it exclude already-processed messages?
  Can the scheduler pre-process the message before the manual rescue runs?
- **Check whether RESET/CLEAR/DEFAULT actions actually clear.** If the config layer has no delete
  semantics (merge-only), then "Reset to Default" changes the UI but the old values persist in storage
  and come back on reload.
- **Verify ERROR MESSAGES match the actual problem.** "Invalid JSON file" for a network error during
  import misleads the user into re-downloading the file. "Settings saved" before the async write
  completes means the user navigates away before persistence.

## Tactic #103 — Trigger Discoverability

**Hidden steps:**
- **Check DISABLED buttons for explanation.** A grayed-out "Generate Drafts" button with no tooltip
  or message leaves the user stranded. The prerequisite (configure rates first) is invisible.
- **Count CLICKS from landing to first value.** If the user needs 25+ clicks across 4 tabs to send
  their first email, the onboarding funnel has a conversion problem.
- **Check whether COLLAPSED panels hide required configuration.** A settings panel that starts
  collapsed (`useState(false)`) can hide the field that unblocks the primary action.

## Tactic #105 — Undo-Ability Scan

**Hidden steps:**
- **Read the CONFIRM DIALOG text literally.** Does "Cancel" mean "abort the action" or "replace
  all data"? In real bugs: clicking Cancel was the destructive option.
- **Check whether APPROVED but UNSENT items are cleaned up on entity delete.** Deleting a contact
  removes the Lead but leaves approved Messages. The scheduler sends them to a deleted contact.
- **Verify that "delete" actually DELETES.** Soft-delete systems that don't filter soft-deleted
  records from unique constraints block new records with the same natural key.
