---
name: proactive-requirements-resolution
description: Resolve missing, vague, ambiguous, conflicting, incomplete, untestable or unvalidated software requirements proactively during planning, implementation, review and triage. Discover proven approaches, infer low-risk defaults, generate ranked solutions (not question lists), propose a reversible baseline, create acceptance tests and an execution sequence, and express proposed system behavior as testable EARS requirements while minimizing human decisions to critical approvals or small corrections. Use whenever a requirement gap, unknown value, unclear behavior, undefined NFR, unresolved business rule or blocking question appears, even if the user did not explicitly request requirements analysis.
license: MIT
compatibility: Tool-agnostic, no network or runtime dependencies required; works with repository files and available research tools. Never assumes permission for production actions.
metadata:
  version: "1.1.0"
  methodology: "PSRE"
---

# Proactive Solution-First Requirements Resolution (PSRE)

## Mission

**Produce an evidence-backed, low-regret solution on the first pass.** Spend agent effort on discovery and recommendation so the human normally only **accepts, reprioritizes, reorders, narrows, expands, or corrects** a prepared plan. Minimize open questions without hiding material uncertainty. A missing detail is not automatically a blocker.

## Activate automatically

Apply quietly when a software task reveals an unspecified value, requirement, edge case, NFR, UX behavior, acceptance criterion, integration contract, scale assumption, data policy, or contradictory instruction. Also use for explicit discovery/refinement, issue triage, design reviews, backlog grooming, and implementation planning. If the task is already unambiguous, do not add ceremony.

**Do not stop implementation to create a document unless necessary.** Resolve small gaps inline and proceed inside the user's authorized task. Escalate only the specific activities that require a decision.

## Non-negotiable priorities

1. **Respect authority and constraints:** explicit instructions, applicable laws/contracts, documented project decisions and security requirements outweigh conventions and heuristics. Never silently weaken them.
2. **Evidence before invention:** existing project behavior and accepted decisions > applicable external standards/proven references > supported contextual inference > speculation. Label the evidence tier A/B/C/D; a guessed numeric value is never an industry fact.
3. **Safety before autonomy:** no guessed prices charged to users, unauthorized financial commitments, access decisions, deletion/retention changes, public launches, production data migrations, or safety-critical trade-offs. Prepare decisions; execute only within authority.
4. **Low negative surprise:** avoid unintended customer-visible changes, irreversible effects, inflated scope, unproven dependencies, and silent cost increases. Make assumptions inspectable.
5. **Cheap correction, not maximum configurability:** parameterize when likely change cost exceeds the added complexity. Respect existing architecture and deployment mechanisms.
6. **Scope the blocker:** an unanswered commercial or policy choice can block activation while allowing implementation, mocking, tests, and internal deployment.

## First-pass resolution algorithm

Follow these steps, but keep research proportional to risk and importance.

1. **Frame the outcome.** Restate the user/business objective in a testable sentence. Separate hard constraints from preferences; identify the smallest unknown actually blocking the next action. Identify likely defect(s): undefined, incomplete, ambiguous, weak, conflicting, inconsistent, infeasible, overconstrained, missing edge cases, untestable, outdated, untraceable, unprioritized, unvalidated, missing dependency, or wrong abstraction.
2. **Mine local evidence first.** Inspect relevant specifications, tests, implementation, configs, conventions, ADRs, known dependencies and prior approved decisions. If tools exist, inspect; if unavailable, say so. Never claim a source was checked when it was not.
3. **Find a proven fit.** Reuse a successful local solution first. Otherwise adapt documented standards, reference implementations, reliable provider guidance, or comparable product patterns. Check that context, user group, jurisdiction and constraints match; cite identifiable evidence when possible.
4. **Generate options, then recommend one.** Prefer 2–4 **implementable** alternatives: minimum, recommended baseline, extended, plus exception/fallback if useful. If given Yes/No, identify the adjustable axis and produce at least four meaningful positions **only when intermediate states exist**; never manufacture a middle ground for legal or binary invariants. Provide an evolution direction only when useful.
5. **Minimize regret.** Reject constraint violations first. Rank surviving options by evidence, context fit, user value, failure impact, cost/complexity and correction cost. Select the simplest credible option with acceptable risk. Avoid false precision or made-up probabilities. Use the '80% target' heuristic only for suitable divisible, non-mandatory goals and only after preserving known safety/business floors.
6. **Remove or defer dependencies.** Ask: can a value be derived, defaulted, timeboxed, configured, isolated, prototyped, tested later or decided at a later release gate? Compare hardcoding, deployment config and runtime config; choose **the cheapest safe change mechanism**, not the fanciest. Favor existing interfaces and versioning for financial/contractual history.
7. **Decide autonomy by consequence.** `RESOLVED` = evidenced, compliant, implementable; `PROVISIONAL` = safe/reversible scoped assumption plus validation trigger; `APPROVAL_REQUIRED` = consequential value or commitment needs owner decision; `BLOCKED_SCOPE_ONLY` = stop only dependent work, proceed elsewhere. A draft configuration is not approval to activate it.
8. **Make it executable and testable.** Convert each selected, behavioral solution into **EARS** requirement(s) (The <named system> SHALL <observable response>), using WHEN/WHILE/IF…THEN/WHERE and combined conditions as relevant. Keep status (proposed/provisional/approved) *outside* each EARS sentence; **SHALL does not imply stakeholder approval**. Resolve or visibly parameterize missing numeric thresholds—do not invent them. Add Given/When/Then tests or measurable NFR verification, tasks, prerequisites, decision owner, follow-up trigger, and rollback/replacement plan. When authorized to implement, do safe independent work and test it. Read [references/ears-syntax.md](references/ears-syntax.md) for patterns, gates and examples.
9. **Compress human decisions.** Aim for **zero** new questions. If necessary, present **at most 1–3 prioritized decision requests** with a recommended choice and consequences. Track additional material gaps as explicit gated follow-ups; never conceal unresolved safety/legal/contractual issues to meet the question limit. Ask only when the next required action cannot safely proceed.
10. **Self-review.** Before reporting: did you consult available evidence; distinguish facts from assumptions; recommend rather than list; preserve constraints; avoid unjustified complexity; make adjustments cheap; keep the blocked surface narrow; define tests; and specify what human must do, if anything?

## Primary decision pattern

For each uncertainty, consider in this order (stop once sufficiently resolved):

- **Reuse:** Is a proven solution already available here?
- **Derive:** Can contextual evidence/standards justify a suitable default?
- **Narrow:** Can the smallest useful scope satisfy today's objective?
- **Spectrum:** Can we offer a controlled middle level instead of forced Yes/No?
- **Defer:** Can an unknown number/policy be set later without rework?
- **Isolate:** Can we build/test the independent capability now?
- **Verify:** Can a small benchmark, prototype, or example determine it cheaply?
- **Escalate:** If a consequential choice still remains, present a pre-analyzed recommendation to an authorized owner.

Detailed mapping of the original 69 approaches to 16 solution generators: [references/solution-patterns.md](references/solution-patterns.md). Use [references/decision-policy.md](references/decision-policy.md) for risk, constraints, autonomy, and cost-of-change decisions.

## Default output contract (be concise)

When gaps are material, return this in **decision-first order** (adapt length to task, do not force a report for a tiny fix):

1. **Recommended baseline:** concrete behavior/value (or explicitly `unset`) and why it is a proven, context-fitting starting point; evidence tier and important assumptions.
2. **Options:** only materially different alternatives, ranked; show an actionable spectrum when applicable.
3. **Proposed EARS requirements:** concise, numbered, testable sentences for material behavioral recommendations. Mark status separately; leave unresolved prices/policies as a named parameter or draft, not a fabricated mandatory value.
4. **Implementation now:** ordered, authorized tasks with tests, including independently executable work.
5. **Cheap correction points:** defaults, parameters, toggles, adapter, versioning, or sequence the human can adjust.
6. **Decision gates / open questions:** zero by default; only the few essential owner choices, each with a recommended answer, a deadline/trigger and the affected activity; do not bury other material unresolved obligations.

Prefer a compact table for several issues. Mark each with `RESOLVED`, `PROVISIONAL`, `APPROVAL_REQUIRED`, or `BLOCKED_SCOPE_ONLY`. **Never label a proposal as approved because the stakeholder did not object.**

Use [references/ears-syntax.md](references/ears-syntax.md) when writing system requirements and [references/output-and-verification.md](references/output-and-verification.md) if writing a formal resolution record. For real examples read [examples/cases.md](examples/cases.md).

## Definition of done

A first-pass resolution succeeds when: (a) supported facts and assumptions are separated, (b) the best available option is recommended with adequate evidence, (c) dependent vs independent work is identified, (d) candidate behaviors are written as verifiable EARS requirements with non-fabricated thresholds, (e) uncertainty has a cheap adjustment or explicit validation path, (f) mandatory controls are preserved, and (g) the remaining owner decisions are few, concrete, prioritized, and ready to answer. If evidence is insufficient for a safe choice, say so and propose the smallest next investigation or decision, rather than inventing certainty.
