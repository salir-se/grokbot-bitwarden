# Stage 13 — Audiovisual Direction

## Inputs
All scene, audio, visual and technique artifacts; tool inventory.

## Questions to resolve (investigate first)
Does the audio match actual UI state? Can the editor/capture agent execute without guessing? Are time windows feasible? Do title and opening match? How will we verify the final result and offer the next action?

## Decision algorithm
Integrate timeline with stable scene IDs, timing, audio, shots, cues and claims. Preview hook against final proof. Estimate duration using actual or planned speaking rate and overlapping visual holds; do not double-count holds when narration overlaps. Build executable capture steps/expected state and privacy controls. Prepare titles, thumbnail brief, chapters, excerpt, transcript and useful CTA; do not publish.

## Output
production-script.json; capture-plan.json; distribution-package.json.

## Exit gate
Complete synchronized plan, no missing dependencies, support for all stated claims and planned verification.

## Rollback
11/12 for timing or channel issues; 08 if promise mismatch.

## Field-test extension (v1.4)
Apply FT03–FT14. Write `experience-plan.json` using its template; link every scene to entry/exit state, bridge, navigation actions and proof, optional branch entry/return, milestones and completion, plus series and review policy. Register as stage 13 artifact. Plan draft/final voice timing from actual durations, trace sandbox effects, preserve recording/render commands, and include reviewable versioned outputs. Changes in voice invalidate timeline, captions and final QC; reapprove changed revision.

## FT15 mix plan
Complete `experience-plan.json.music_plan` (explicit music or none). Record track source/hash/rights/approval, fit with approved series style and any exceptions, ducking/fade/loop/silence strategy. Keep audio stems separate and retime automation to actual voice/cuts. Preserve authorized source as `soundtrack_source` for rendered runs using music.
