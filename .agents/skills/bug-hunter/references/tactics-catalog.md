# Bug Hunting Tactics Catalog — Full Reference

110 tactics across 15 categories. Read the section relevant to your current hunt,
not the entire file. The SKILL.md tells you which tactics to select.

## Table of Contents
- A: Walk the Product as a User (#1-9)
- B: Examine the Architecture (#10-18)
- C: Read the Code (#19-28)
- D: Test Input/Output Boundaries (#29-35)
- E: Check Security Boundaries (#36-40)
- F: Stress Concurrency & Timing (#41-45)
- G: Track Data Through Its Lifecycle (#46-52)
- H: Verify Testing & Infrastructure (#53-58)
- I: Check Configuration & Environment (#59-62)
- J: Evaluate Observability & Operations (#63-66)
- K: Measure Performance & Cost (#67-71)
- L: Audit Documentation & Naming (#72-78)
- M: Collaboration & Multi-Tenancy (#79-88)
- N: Compliance, Platform & Resilience (#89-100)
- O: First-Time User Experience (#101-110)

---

## A — Walk the Product as a User

These work from the outside in. Think as the user, not as the developer.

**#1 End-to-end workflow trace** (avg 3.9★)
Walk the core user journey step by step. At each step: can the user proceed? What blocks them?
What's the NEXT action after this step completes? Follow the happy path first, then the error path.
Look for: steps that require manual coordination between tabs/views, background processes that must
complete before the next step is possible, feedback gaps where the user doesn't know something happened.
*Proven yield: 11 findings. Best find: scheduler dies on tab close — app cannot run unattended.*

**#2 Multi-user role-play** (avg 3.8★)
Pretend to be 2-3 users with different roles in the same workspace simultaneously. For each action
by User A, check: does User B see the result? Can User B act on it? Does User B's action conflict?
Focus on: concurrent edits to the same record, permission enforcement at API level (not just UI),
role vocabulary consistency across frontend/backend/database layers.
*Proven yield: 12 findings. Best find: admin panels are UI stubs — call super-admin APIs that return 403.*

**#3 User-value analysis** (avg 3.1★)
For each feature ask: "Does this let the user accomplish their actual job?" Not "does it work" but
"does it deliver value." Look for: features that technically function but produce wrong outcomes
(e.g., catalog returns random developers on no skill match), features that require the user to do
something the app should automate, features whose output the user can't trust.
*Best find: wrong developers recommended — fallback returns first 3 regardless of relevance.*

**#4 Irreversible action audit** (avg 3.0★)
List every destructive action (delete, send, publish, revoke, reset). For each: is there a confirm
dialog? Is the wording accurate? Is there an undo path? Read the confirm dialog text LITERALLY —
does "Cancel" mean "abort" or is it the destructive option?
*Best find: send email has zero confirmation — one click contacts a real prospect.*

**#5 Automation gap analysis** (avg 2.8★)
Test: "Can I close my laptop and have the automation work?" Trace every background process. Does it
require a browser tab? A server process? A cron job? What happens when the trigger mechanism dies?
Does catch-up work on restart?

**#6 First-run experience** (avg 3.2★)
Fresh account, zero data. Can the user reach value without reading documentation? What does each
empty state show? Does it explain what to do or just say "no data"? Are prerequisites (API key,
connection setup) surfaced before the user tries and fails?

**#7 Accessibility barrier scan** (avg 2.5★)
Tab through every interactive element. Check: focus rings visible? Screen reader labels on icon-only
buttons? Color contrast sufficient? Keyboard-only completion of the primary workflow possible? Any
focus traps (modals with no keyboard escape)?

**#8 Offline / degraded network** (avg 3.4★)
Kill the network mid-action. What fails silently? What retries? What corrupts local state? Does
optimistic UI show success while the write actually failed? On reconnect, does stale local state
overwrite newer server state?

**#9 Notification & feedback audit** (avg 2.8★)
For every mutation (create, update, delete, error): does the user see confirmation? Is it accurate?
Does it fire BEFORE the operation completes (lying) or AFTER (truthful)? Are errors surfaced or
silently swallowed? Can the user distinguish "operation pending" from "operation failed"?

---

## B — Examine the Architecture

Evaluate structural decisions and systemic properties.

**#10 Well-Architected review** (avg 2.4★)
Apply cloud reliability + operational excellence pillars. Check: circuit breakers on external APIs?
Health checks that verify dependencies (not just return 200)? Blast radius of component failure?
Graceful degradation path when dependencies are down?

**#11 State machine verification** (avg 3.5★)
Enumerate ALL valid states for each entity type FROM CODE (not docs). Build the actual transition
map. Check: every transition — is it legal? Every state — is it reachable? Is it a dead end? Do
dashboard metrics, filters, and funnels account for every state? Are terminal states enforced?
*Proven yield: 8 findings. Best find: 3/7 account pipeline stages never set by any code path.*

**#12 Root cause analysis (QA/QC)**
After finding individual bugs, classify them as symptoms vs root causes. Group symptoms by shared
root cause. Count the leverage ratio: if one fix eliminates 5+ symptoms, that's the P0 fix.
Build a symptom→root-cause map. Recommend fix order by leverage, not individual severity.

**#13 Architecture decision compliance audit** (avg 2.0★)
Compare documented architecture decisions (ADRs, design docs, RFCs) against actual code. For each
documented promise: is it implemented? Is the implementation consistent with the documented
reasoning? Do code comments agree with the spec, or have they drifted?

**#14 Dependency graph analysis** (avg 2.2★)
Draw the actual import/call graph between modules. Find: circular dependencies, god modules
(10+ responsibilities), coupling violations (auth module imports from 14 packages). Count
imports per file — the most-imported files are the highest-risk for cross-cutting bugs.

**#15 Single point of failure map** (avg 3.0★)
For each critical path (auth, data persistence, external API): what single component's failure
makes it unusable? Is there a fallback? A degradation path? Or does one Redis outage take down
the entire app?

**#16 Event ordering & delivery guarantees** (avg 3.3★)
For async/event-driven systems: what delivery guarantees exist? At-least-once, at-most-once,
exactly-once? What happens on duplicate delivery? On out-of-order arrival? Are webhook signatures
verified? Are event IDs deduplicated?

**#17 Effect-before-durability audit** (avg 4.5★)
For EVERY operation with an external side effect (send email, call API, mark external record as processed,
fire webhook): does the side effect happen BEFORE or AFTER the durable state update? If before,
a crash between them causes the effect to happen but the system doesn't know → duplicate on retry.
Check BOTH the success path (side effect then persist success) and the labeling path (mark external
source as "consumed" before persisting the local representation).
*Proven yield: 4 findings, avg 5.0★. Highest-yield tactic in the entire catalog.*

**#18 Per-user vs shared-state ownership** (avg 4.2★)
For every persisted fact, ask: "Who owns this?" Per-user state (my OAuth connection, my API key)
stored in shared config flips between users when they each check status. Shared state (workspace
settings) stored per-user means changes are invisible to teammates. Check: does the write path
write to the right scope? Does the read path read from the right scope?
*Proven yield: 3 findings, avg 5.0★. Best find: per-user OAuth state stored in shared workspace config.*

---

## C — Read the Code

**#19 Deep code review** (avg 2.3★) — Per-file semantic review: trace data flow, check auth, verify contracts.
**#20 Broad exploration sweep** (avg 2.5★) — Parallel passes across security, data, UI, architecture.
**#21 React hooks audit** (avg 3.7★) — Every useCallback/useMemo/useEffect: missing deps, stale closures, cleanup leaks.
**#22 Equivalent-flow diff** (avg 3.5★) — Find two code paths that SHOULD produce identical outcomes. Diff them. Divergences are bugs. Common pairs: two import handlers, two command dispatchers, two session builders, manual vs scheduled execution.
**#23 Cascading delete analysis** (avg 3.5★) — For each entity type: what happens when it's deleted? What references become orphaned? Can automation still act on the orphans?
**#24 Error handling path coverage** (avg 3.2★) — For every try/catch: what actually happens? Swallowed? Defaults to success? Retries permanent errors? No error classification?
**#25 Copy-paste inheritance detection** (avg 2.0★) — Find >80% similar code blocks. Diff the 20% — divergences are usually bugs, not intentional.
**#26 Magic number / hardcoded value audit** (avg 1.8★) — All literal numbers, strings, URLs, timeouts in logic. Correct? Consistent? Environment-appropriate?
**#27 Null/undefined propagation trace** (avg 2.8★) — Pick a function that can return null. Trace every caller. How many layers before crash?
**#28 God module analysis** (avg 3.0★) — Find the largest files. Count responsibilities, hooks, imports. Cross-feature bugs concentrate here.

---

## D — Test Input/Output Boundaries

**#29 LLM hallucination resilience** (avg 3.0★) — What happens when LLM sends wrong types, NaN, missing fields, invented function names?
**#30 Boundary value analysis** (avg 1.8★) — Test: 0, 1, max, NaN, Infinity, empty string, Unicode, max-length.
**#31 Regex correctness audit** (avg 1.6★) — Every regex with adversarial inputs. ReDoS, bypass, false positives, Unicode.
**#32 Prompt injection analysis** (avg 2.3★) — Trace external data flowing into LLM prompts unsanitized. Multi-hop chains.
**#33 API contract drift** (avg 2.5★) — Compare schema/docs against actual handler implementation.
**#34 Encoding & serialization round-trip** (avg 2.2★) — Serialize, deserialize, compare. Dates, timezones, BigInt, undefined vs null.
**#35 File upload attack surface** (avg 3.0★) — Zero-byte, 2GB, double extensions, SVG with JS, path traversal.

---

## E — Check Security Boundaries

**#36 Horizontal privilege escalation** (avg 4.2★) — As User A, manipulate IDs to access User B's data.
**#37 Vertical privilege escalation** (avg 4.0★) — As non-admin, call admin endpoints directly.
**#38 Secret & credential scan** (avg 3.5★) — API keys in code, logs, bundles, export files.
**#39 Session & token lifecycle** (avg 3.0★) — Expiry, refresh rotation, revocation on demotion.
**#40 Trust-boundary relay audit** (avg 3.8★) — For every proxy, CORS worker, redirect: target allowlisted? Credentials forwarded to untrusted destinations?

---

## F — Stress Concurrency & Timing

**#41 Race condition simulation** (avg 3.8★) — Same mutation from two sources simultaneously. Read-modify-write patterns where entire collection is replaced on each write.
**#42 Idempotency verification** (avg 3.2★) — Replay same request 3x. 3 records or 1?
**#43 Clock & timezone sensitivity** (avg 2.5★) — Scheduled jobs, DST transitions, "today" filters.
**#44 Debounce / throttle correctness** (avg 2.0★) — Final value fires? Unmount during delay?
**#45 Queue starvation & backpressure** (avg 3.0★) — Consumer slower than producer? Max depth? Overflow?

---

## G — Track Data Through Its Lifecycle

**#46 Import/export round-trip** (avg 3.0★) — Export, import back, diff. What's excluded or transformed?
**#47 Temporal / growth analysis** (avg 2.5★) — 3-6 months of use. What grows without bound?
**#48 Cross-feature interaction** (avg 3.4★) — Combine two features that work alone. Find collisions.
**#49 Schema migration safety** (avg 3.5★) — Reversible? Handles existing data? Table locks at scale?
**#50 Soft delete consistency** (avg 2.8★) — Queries filter? Unique constraints account? Resurrection?
**#51 Cache invalidation correctness** (avg 3.3★) — Update source, read cache. Delete source, read cache.
**#52 Persisted-schema coverage diff** (avg 4.0★) — Enumerate actual collections from storage, export list, and reset list. Any drift = data loss on restore or orphans on reset.

---

## H — Verify Testing & Infrastructure

**#53 Test coverage gap analysis** (avg 2.3★) — Critical code with zero tests. Vacuous assertions.
**#54 E2E test gap analysis** (avg 2.3★) — User flows with coverage? Disabled tests? Map to critical paths.
**#55 Dependency / build audit** (avg 2.5★) — Configs, version mismatches, missing bindings.
**#56 Type safety / dead code sweep** (avg 2.0★) — `as any`, unguarded JSON.parse, non-null assertions.
**#57 Test determinism audit** (avg 2.0★) — Run suite 5x. Time/order/network-dependent?
**#58 CI/CD pipeline integrity** (avg 2.8★) — Gaps between PR tests and deploy? Deploy without test gate?

---

## I — Check Configuration & Environment

**#59 Environment parity check** (avg 3.0★) — Diff dev/staging/prod configs.
**#60 Feature flag interaction matrix** (avg 2.8★) — Flag A on + Flag B off. Untested intersections.
**#61 Default value audit** (avg 2.2★) — Safe defaults? Empty string? "false" as string?
**#62 Infrastructure-as-code drift** (avg 2.5★) — Declared infra vs actual deployed state.

---

## J — Evaluate Observability & Operations

**#63 Log completeness & quality** (avg 2.0★) — Every critical op logged? Context? PII excluded?
**#64 Alert coverage mapping** (avg 2.5★) — Every failure mode: has alert? Right threshold?
**#65 Graceful degradation testing** (avg 3.2★) — Kill each dependency. Degrade or crash?
**#66 Runbook gap analysis** (avg 1.5★) — Every alert: runbook? Accurate? Current?

---

## K — Measure Performance & Cost

**#67 N+1 query detection** (avg 2.8★) — Query count ≈ row count = N+1.
**#68 Memory leak detection** (avg 2.5★) — Same action 100x. Heap grows monotonically = leak.
**#69 Bundle size & lazy loading** (avg 1.5★) — Heavy deps loaded eagerly?
**#70 Unbounded pagination** (avg 2.2★) — 10K items. Paginate? DOM grows forever?
**#71 Cost explosion scenario** (avg 3.0★) — Max cost from single user action? Any ceiling?

---

## L — Audit Documentation & Naming

**#72 Error message reverse engineering** (avg 2.2★) — Every user message: accurate? Fires at right time?
**#73 UX heuristic audit** (avg 1.7★) — Nielsen's 10 heuristics per view.
**#74 TODO/FIXME/HACK audit** (avg 1.0★) — Grep for known issues. Cross-ref with tracker.
**#75 README & onboarding accuracy** (avg 1.5★) — Follow setup instructions on clean machine.
**#76 API docs vs reality** (avg 2.0★) — Call every documented endpoint exactly as documented.
**#77 Changelog / release note forensics** (avg 2.3★) — Each claimed fix: verify. Regression check.
**#78 Terminology consistency audit** (avg 1.2★) — Same concept called different names across layers.

---

## M — Collaboration & Multi-Tenancy

**#79 Query-level tenant isolation** (avg 4.5★) — Every query: `WHERE tenant_id = ?`? Raw queries bypass scope?
**#80 Cache-level tenant leakage** (avg 4.2★) — Cache key includes tenant? Switch tenant, read same key.
**#81 Background job tenant context** (avg 3.8★) — Every job carries tenant? Executes in right scope?
**#82 Role-switch walkthrough** (avg 4.5★) — Be admin + member against same workspace. Both complete workflow? Errors honest about permissions? Non-admin told to do admin-only setup?
**#83 Dual-tab edit conflict** (avg 3.5★) — Same record in two tabs. Edit different fields. Save both. Data lost?
**#84 Auth state desynchronization** (avg 2.8★) — Log out tab 1. Tab 2 detects? Still works?
**#85 Long-idle tab resumption** (avg 3.0★) — Tab idle 8h. Token expired. Stale data. Redirect to login?
**#86 Membership change propagation** (avg 3.5★) — Admin adds/removes user. How long until user sees change?
**#87 Share link permission scope** (avg 3.5★) — Grants intended access? Works after sharer's permissions change?
**#88 Shared resource enumeration** (avg 2.8★) — Limited user lists all teams/users/projects. API leaks names?

---

## N — Compliance, Platform & Resilience

**#89 Right-to-erasure completeness** (avg 4.5★) — Delete user. Check EVERY store.
**#90 Consent propagation** (avg 3.5★) — Withdraw consent. Propagates to email? Cancels campaigns? Blocks re-import?
**#91 Floating-point money audit** (avg 4.0★) — Floats or integer cents? 0.1+0.2. Multi-step rounding.
**#92 Webhook signature verification** (avg 3.8★) — Valid payload + invalid signature: rejected?
**#93 OAuth token refresh edge cases** (avg 3.2★) — Access expires? Refresh expires? Provider revokes? Provider down?
**#94 Vendor API deprecation** (avg 2.5★) — Which version per integration? Deprecated? Migration plan?
**#95 Backup restoration drill** (avg 4.0★) — Restore latest backup to clean env. App starts? Data complete?
**#96 Credential rotation without downtime** (avg 3.0★) — Rotate secret. Grace period? Or outage?
**#97 Human-promise audit** (avg 4.5★) — Every documented recovery path: follow it exactly. Can the human actually recover?
**#98 Supply chain CVE scan** (avg 3.0★) — npm audit. Transitive deps. Reachable paths?
**#99 License compatibility** (avg 2.5★) — GPL in MIT project? SSPL in SaaS?
**#100 Email deliverability** (avg 3.0★) — SPF/DKIM/DMARC. List-Unsubscribe header. Inbox or spam?

---

## O — First-Time User Experience (FTUX)

Apply the 25 FTUX Questions (in SKILL.md) to every screen/tab, then use these focused tactics:

**#101 Empty-state audit** (avg 3.5★) — Every view with zero data: clear CTA or just "no data"?
**#102 Data freshness indicator** (avg 3.3★) — Fresh vs stale distinguishable? Timestamps? "New" badges?
**#103 Trigger discoverability** (avg 4.0★) — Primary action obvious? Button visible, labeled, enabled?
**#104 Feedback loop audit** (avg 3.8★) — Async action: progress? Success toast? Error? Is UI lying?
**#105 Undo-ability scan** (avg 4.5★) — Every destructive action: confirm? Accurate wording? Soft-delete?
**#106 Responsive breakpoint sweep** (avg 3.0★) — Every view at 375px, 768px, 1440px, 2560px.
**#107 Tab-vs-action confusion** (avg 2.5★) — Nav-looking elements that trigger state changes.
**#108 Confirmation consistency** (avg 2.8★) — Table of all destructive actions: which have confirms?
**#109 Inline validation presence** (avg 3.0★) — Every form field: validates as-you-type or only on submit?
**#110 Dirty-state awareness** (avg 3.5★) — Warn on navigation from unsaved edits? Auto-save?
