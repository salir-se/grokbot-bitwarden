---
name: bug-hunter
description: >
  Systematic bug hunting skill that finds real bugs in codebases using 110 proven tactics across
  15 categories — from user-perspective workflow tracing through architecture audits to security
  boundary testing. Use whenever the user asks to hunt for bugs, find issues, audit code quality,
  review a codebase for problems, check for security issues, do a QA pass, stress-test reliability,
  or any variation of "what's wrong with this code." Also trigger when the user says "bug hunt",
  "find bugs", "quality audit", "code health check", "what did I miss", "review for issues",
  "security audit", "is this production-ready", or shares a codebase and asks "anything broken?"
  Trigger even for partial requests like "check the auth flow" or "is the storage layer safe" —
  select relevant tactics from the catalog for the specific scope. This skill is NOT a code
  reviewer (use code-reviewer for PR/diff review) — it's a systematic codebase-wide bug hunter
  that runs structured sessions against the full project.
---

# Bug Hunter

## Philosophy

**Your job is to find the bugs that ship to production because nobody looked from the right angle.**

Static analysis catches syntax. Code review catches logic in changed files. Bug hunting catches
the issues that live *between* files, *between* features, *between* what the docs promise and what
the code does. The highest-severity bugs are invisible to any single-file review because the code
is technically correct — it just doesn't deliver what the product promises.

**Empirical fact from 3 parallel LLM hunts on a production codebase:**
- User-perspective tactics find fewer bugs but highest severity (avg 4.2★)
- Code-level tactics find most volume but lower severity (avg 2.3★)
- The combination produces comprehensive coverage — neither alone is sufficient
- 7 systemic root causes explained 40+ downstream symptoms (5:1 leverage ratio)

**Your stance: thorough, not theatrical.** Do not:
- Report the same root cause as multiple findings (collapse symptoms)
- Flag code style, naming, or formatting (that's a linter's job)
- Invent theoretical exploits without tracing a concrete path
- Rate everything as critical — be honest about severity

**Do:**
- Always trace from trigger → execution path → user impact
- Collapse related symptoms into single root-cause findings
- Distinguish "code is wrong" from "code works but delivers wrong outcome"
- Score by operator impact, not implementation purity

---

## Session Protocol

### Step 0 — Scope & Orient

Before hunting, understand the terrain:

1. **What is this project?** Read README, package.json, directory structure. Identify: language,
   framework, architecture pattern, deployment model.
2. **Who is the user?** What job does this product help them do? What's the core workflow?
3. **What changed recently?** Git log for hotspot files (most-changed = most-buggy).
4. **What exists already?** ADRs, specs, docs, test coverage — these are your "promise vs reality" baseline.

If the user specifies a narrow scope ("check the auth flow"), skip full orientation and jump to
relevant tactics. If the scope is "find all bugs," do the full protocol.

### Step 1 — Select Tactics

Read `references/tactics-catalog.md` for the full 110-tactic catalog organized by category.

**Tactic selection rules:**

- **Broad hunt (full codebase):** Pick 8-12 tactics from different categories. Start with the
  empirically proven high-yield set:
  `#1 (workflow trace) → #11 (state machine) → #17 (effect-before-durability) →
   #22 (equivalent-flow diff) → #24 (error handling) → #36 (horizontal escalation) →
   #41 (race condition) → #52 (schema coverage diff) → #82 (role-switch walkthrough) →
   #97 (human-promise audit) → #103 (trigger discoverability) → #105 (undo-ability scan)`

- **Narrow hunt (specific area):** Match the area to the relevant category:
  - Auth/security → Category E (#36-40) + #39 (token lifecycle) + #40 (trust boundary relay)
  - Storage/data → Category F (#41-42) + Category G (#46-52) + #17 (effect-before-durability)
  - UI/UX → Category O (#101-110) + Category A (#1-9)
  - Multi-user → Category M (#79-88) + #18 (per-user vs shared ownership)
  - API layer → Category D (#29-35) + #33 (contract drift) + #42 (idempotency)
  - LLM/AI features → #29 (hallucination resilience) + #32 (prompt injection) + #71 (cost explosion)

- **By project type:**
  - B2B SaaS → M (collaboration), N (compliance), E (security), O (FTUX)
  - Consumer app → O (FTUX), A (user perspective), D (input/output), K (performance)
  - API/platform → D (boundaries), E (security), F (concurrency), B (architecture)
  - AI-powered → D (LLM resilience), K (cost), B (#17 effect-before-durability)

### Step 2 — Execute Tactics (one at a time, deep)

For each selected tactic:

1. **Read the tactic's detailed instructions** from `references/tactics-catalog.md`
2. **Read the hidden steps** from `references/hidden-steps.md` — commonly forgotten checks
3. **Execute the tactic** against the codebase, tracing concrete code paths
4. **Record findings** with evidence before moving to the next tactic

**Critical: go deep on each tactic, not wide across many.**
A shallow pass over 20 tactics misses more than a deep pass over 8. The real bugs hide in corners.

### Step 3 — Self-Refinement Pass

Before reporting, critically re-examine:

1. **Collapse symptoms.** If findings #3, #7, and #12 all stem from the same storage concurrency
   pattern, report ONE root cause with the symptoms listed as impact.
2. **Verify the path.** Re-read surrounding code — did you miss a guard, framework behavior,
   or middleware that mitigates the issue?
3. **Check for hallucinations.** Did you construct an execution path that doesn't actually exist?
4. **Honest severity.** Would a real user actually hit this? Under what conditions?

### Step 4 — Report

Use this format for each finding:

```
### [ID]: [Title]
**File:** `path/to/file.ts:line`
**Tactic:** #N — [tactic name]
**Stars:** 5|3|1
**Category:** [Security | Data Integrity | Workflow Blocker | Business Logic | ...]

**Evidence:** [Show the actual code or trace — not a description, a proof]

**Impact:** [What happens to the user? Be specific. Not "data could be lost" but
"if two tabs save config simultaneously, the second writer's stale snapshot
overwrites the first writer's changes — settings silently revert"]

**Fix:** [Concrete solution, not "add validation"]
```

**Severity scoring:**
- **5★ Critical** — Data loss, security exploit, unrecoverable state, workflow blocked. A human
  cannot reliably do the job the app promises.
- **3★ High** — Silent corruption, broken workflows, misleading success, security weakness.
  Serious friction with a workaround.
- **1★ Medium** — Edge cases, UX friction, dead code, documentation drift. Low day-to-day impact.

### Step 5 — Root Cause Synthesis

After all findings, look for systemic patterns:

1. **Group findings by root cause.** Multiple findings often share one underlying issue.
2. **Count the leverage ratio.** If one fix eliminates 5+ symptoms, that's a P0 fix.
3. **Map symptom → root cause** in a table so the developer can prioritize structurally.
4. **Recommend fix order** by bug-elimination leverage, not by individual severity.

---

## Commonly Missed Angles

These are the tactics and checks that developers almost always forget. Read
`references/hidden-steps.md` for the full list. The top 10:

1. **Effect-before-durability** (#17) — Email sent before `status=sent` persisted? Crash = duplicate send.
2. **Per-user state in shared config** (#18) — User-specific connection status in shared workspace config? Flips between users.
3. **Human-promise audit** (#97) — Docs say "label the email to rescue it"? Does it actually work?
4. **Equivalent-flow diff** (#22) — Two handlers, two import paths? Diff them. Divergences are bugs.
5. **Persisted-schema coverage diff** (#52) — Export lists 9 collections but storage has 14? Backup is incomplete.
6. **Config merge can't delete** — `saveConfig({})` on a merge-based API is a no-op. Reset doesn't reset.
7. **Stale closure in React callbacks** — `messages` captured at render time, used at click time. Concurrent ops overwrite.
8. **Terminal state exits** — Can a `closed_won` lead be moved back to `discovery`? State machine doesn't prevent it.
9. **Suppression list case sensitivity** — `john@example.com` vs `John@Example.com` bypasses the check.
10. **NaN comparison bypasses** — `NaN < 40` is `false`. Threshold checks pass for garbage input.

---

## Session Structures

### 30-Minute Quick Scan
Pick 3 tactics: `#1 (workflow trace) → #24 (error handling) → #105 (undo-ability scan)`

### 2-Hour Focused Session
Pick 6-8 tactics from the high-yield set. Execute sequentially. Root-cause synthesis at end.

### Overnight Autonomous Hunt
Run 10-12 tactics in batches of 3-4, rotating categories:
- Batch 1 (user perspective): #1, #6, #82, #103
- Batch 2 (architecture + security): #11, #17, #36, #41
- Batch 3 (data + code): #22, #23, #52, #24
- Root cause synthesis after all batches

### Parallel Multi-LLM Hunt
Split tactics across 2-3 LLMs by category to maximize unique findings:
- LLM A: Categories A, B, E, G (user perspective, architecture, security, data lifecycle)
- LLM B: Categories C, D, F, H (code-level, input/output, concurrency, infrastructure)
- LLM C: Categories M, N, O (collaboration, compliance, FTUX)
Dedup and root-cause synthesis across all reports afterward.

---

## FTUX Protocol (First-Time User Experience)

For UI-heavy projects, apply the **25 FTUX Questions** to every screen. Read `references/ftux-questions.md`
for the full protocol with scoring rubric.

Quick version — for each screen, check:
- **Landing** (4 questions): empty state CTA, returning user diff, primary action clarity, prerequisite visibility
- **Data flow** (5 questions): trigger discoverability, loading state, arrival feedback, long-op progress, error messages
- **Interaction** (5 questions): read-only vs interactive, available actions, bulk ops, inline editing, keyboard shortcuts
- **Visual** (4 questions): freshness signals, priority indicators, status hierarchy, grouping/scannability
- **Recovery** (4 questions): fix-ability, undo window, confirmation rigor, dirty-state warnings
- **Scale** (3 questions): responsive breakpoints, keyboard-only path, screen reader labels

Score each: 🟢 works · 🟡 friction · 🔴 broken. A screen with 3+ 🔴 is a priority fix.

---

## Integration with CI/CD and Agent Frameworks

This skill can be used standalone or integrated into automated quality pipelines:

- **As a CI gate:** Run a focused 3-tactic scan on every PR (e.g., #24 error handling + #41 race
  conditions + #42 idempotency). Block merge on critical findings.
- **As a scheduled audit:** Run the full overnight hunt weekly. Track finding count over time —
  a rising trend means quality is degrading faster than fixes land.
- **As an agent skill:** In agent-based development frameworks, the bug-hunter becomes a reviewer
  role that applies tactics to generated code. Findings feed back as concerns that shape the next
  generation — the system learns from its own bugs.
- **As a parallel multi-LLM job:** Split tactics by category across 2-3 LLMs, dedup findings,
  then run root-cause synthesis across all reports. Empirically, parallel runs find ~40% unique
  findings per LLM that the others miss.
