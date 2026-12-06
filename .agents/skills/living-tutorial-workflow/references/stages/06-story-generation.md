# Stage 06 — Story Generation

## Inputs
Feature evidence; audience, value, distribution, emotion briefs; memory.

## Questions to resolve (investigate first)
What genuinely different stories are latent in the feature? Which perspectives, questions, forms, or contrasts produce distinct concepts? Which are interesting without the brand name? What does each require as proof?

## Decision algorithm
Generate at least three genuinely different candidates by default (five for substantive public video), including a quiet/direct alternative. Use narrative library and real facts. Vary premise, question, engine, not just titles. For very small reference tasks one candidate may suffice with explicit rationale. Reject fabricated conflict. Record evidence gaps, cost, learning fit, sharing trigger, and brand effect for each.

## Output
story-candidates.json (candidates with stable IDs, title, premise, angle, pattern, emotion, central_question, evidence_ids, proof_plan, risk, share_trigger).

## Exit gate
Candidates differ semantically; each is feasible or labeled rejected/unverified.

## Rollback
03–05 if stories lack value or honest stakes.
