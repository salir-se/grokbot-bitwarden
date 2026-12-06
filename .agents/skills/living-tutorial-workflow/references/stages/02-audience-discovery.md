# Stage 02 — Audience Discovery

## Inputs
Feature facts; project audience docs; brand; existing content.

## Questions to resolve (investigate first)
Who has the direct job? Who solves a similar job using alternatives? Who might care from professional curiosity? What do they already know, fear, enjoy and expect? What is the functional, emotional, social, intellectual, aspirational and entertainment job? Is this work-time retrieval or discovery?

## Decision algorithm
Infer audience from documented positioning and usage. Tag audience assumptions. Choose primary viewer and secondary relevant audience. Define starting state and observable outcome. Select format (how-to, tutorial, demo, explainer, onboarding, reference, walkthrough); if no video advantage, recommend shorter help or text rather than force a story.

## Output
audience-profile.json (primary, secondary, jobs, prior_knowledge, intent, format, learning_outcome, assumptions).

## Exit gate
One primary audience and a concrete observable promise; secondary audience does not undermine primary task.

## Rollback
01 if facts lacking; narrow target or ask only if incompatible goals matter.

## Field-test extension (v1.4)
Apply FT01–FT02. Default to no prior product experience for general public procedural tutorials. Assume standalone arrival, determine entry path, recommend a practical default, explain alternatives by effort/capabilities/limits/responsibility. Record explicit advanced/reference exceptions. Resolve `production-profile.json` from template and authorized project rules; register it as a stage 02 artifact.

## FT15 soundtrack discovery
Resolve the production profile soundtrack defaults and discover approved series/demo music, or record that none was found. Do not assume approval from prior use.
