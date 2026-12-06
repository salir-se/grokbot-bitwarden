# Stage 09 — Scene Decomposition

## Inputs
Narrative contract; feature workflow; scene library.

## Questions to resolve (investigate first)
What changes in viewer knowledge, emotion, expectation, attention, competence or brand perception? What event causes it? What prerequisites and actual product states exist? Which scenes can merge/delete? What happens before and after?

## Decision algorithm
Work backward from the promised result, then choose presentation order. Build scene IDs, dependency links, state transitions, purpose, claim IDs and promise open/close IDs. Include procedural Context/Action/Result/Interpretation where appropriate. Preserve prerequisite order; flashbacks must not break reproducibility. Select meaningful scene type and initial duration estimate.

## Output
scene-graph.json (scenes with id, type, purpose, before, after, depends_on, claim_ids, opens, closes; order).

## Exit gate
All required dependencies covered; every scene earns its place; no unresolved promised loop.

## Rollback
08 if causal spine fails; 01 if action unknown.

## Field-test extension (v1.4)
Apply FT03, FT05, FT07, FT08. Establish ordered real application states (route/page/context); include clicks, scrolls, redirects, entry/return paths. A preview must reset into the starting state explicitly. Plan optional branches and complete workflow proof. Identify meaningful milestones (approximately three for multi-step procedural tutorials); use profile defaults, not arbitrary progress rewards.
