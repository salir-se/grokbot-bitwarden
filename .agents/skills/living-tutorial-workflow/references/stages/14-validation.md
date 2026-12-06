# Stage 14 — Validation

## Inputs
All preceding artifacts; quality gates; editorial tests.

## Questions to resolve (investigate first)
Is the story truthful, understandable, compelling, audio-independent, reproducible, safe, accessible and shareable? What would a skeptic find weak? What can be tested now versus only with real media or viewers?

## Decision algorithm
Review in independent role passes; record evidence, severity, blocking flag, affected gate, owner and fix. Mechanical checks plus editorial critique; no invented human reactions. Repair earliest stage and rerun downstream checks. Mark script gates pass/fail/not_tested/not_applicable with reason; actual production gates are separate. Unresolved blocking issue prevents readiness.

## Output
validation-report.json (gates, findings, review scopes, untested limitations).

## Exit gate
All applicable blocking script gates pass; pending human audience metrics are labeled hypotheses/not tested.

## Rollback
Route issue to source stage; repeat validation after changes.

## Field-test extension (v1.4)
Apply FT01–FT15 via `references/validation/field-review.md`. Independent scenario reviewer traces real workflow against evidence; a distinct review pass is a disclosed fallback. Reconstruct narration without visuals and check exact path, initial choices, branches, proof and style. Record all applicable new G13–G18 gates. Media review is separate; P08–P13 require actual render-review evidence, not planned checks.

## FT15 soundtrack quality
G18: review soundtrack plan and verify selection/rights when used. P13: review actual final mix, speech dominance, ducking, fades, loops, vocal distraction, series fit and exact revision. Record `music_review`; no-music exports require confirmation of absence, not an automatic pass. Re-review changes.
