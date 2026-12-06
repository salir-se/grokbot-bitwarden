# Stage 07 — Creative Selection

## Inputs
Candidates; scoring model; recent creative fingerprints; constraints.

## Questions to resolve (investigate first)
Which story best combines qualified appeal, clarity, emotion, originality, learning, proof, audio and brand value? What must be rejected and why? Is it too similar to recent stories? Is the required capture achievable?

## Decision algorithm
Apply truth/feasibility screen before scoring. Score 0–4 with explicit evidence/reason and unknowns; do not invent confidence. Compare alternatives and use recent history before choosing. Prefer fit over novelty for its own sake; direct help can skip ambitious story. Record rejected candidates and why. Choose one concept and a fallback.

## Output
creative-brief.json (selected_id, fallback_id, selection_rationale, comparative_scores, rejected, assumptions, memory_status).

## Exit gate
Selected candidate exists, evidence supports core premise, choice justified and constraints satisfied.

## Rollback
06 if alternatives shallow; 01 if proof unavailable.
