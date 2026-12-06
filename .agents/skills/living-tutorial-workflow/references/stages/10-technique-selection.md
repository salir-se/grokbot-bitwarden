# Stage 10 — Technique Selection

## Inputs
Scene graph; desired effects; libraries; audience; memory.

## Questions to resolve (investigate first)
What is the intended effect of this scene? Is a technique actually necessary? Which prerequisites are present? What can fail or compete for attention? How does this relate to prior content? What evidence or observable test would validate it?

## Decision algorithm
Filter technique cards by intended effect, scope, prerequisites and contraindications. Check pairwise compatibility, cognitive demand and adjacent scenes. Prefer minimal set; no default device quota. Record rejected alternatives and expected validation. Treat impact as hypothesis. Avoid open loops without payoffs, irrelevant jokes, loud music over dense voice, and forced novelty.

## Output
technique-plan.json (scene_id, effect, selected technique_ids, rationale, prerequisites, conflicts, test, rejected alternatives).

## Exit gate
Every device has a reason and support; conflicts resolved or explicitly documented.

## Rollback
09 if scene purpose unclear; 05 if effect unrealistic.
