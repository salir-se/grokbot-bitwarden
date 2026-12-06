# Stage map and dataflow

The same decision process is used for each feature; the output is not a fixed scene sequence. Each stage file defines questions to answer from available evidence, not questions automatically presented to the user.

| Stage | Principal output (relative to run root) | Depends on | Responsible role |
|---|---|---|---|
| 01 Feature discovery | feature-facts.json, evidence.json, capabilities.json, reference-environment.json | request | feature analyst |
| 02 Audience discovery | audience-profile.json, production-profile.json | 01 | audience researcher |
| 03 Value mining | value-map.json | 01,02 | value miner |
| 04 Distribution discovery | distribution-brief.json | 02,03 | distribution strategist |
| 05 Emotional design | emotional-design.json | 02,03,04 | creative director |
| 06 Story generation | story-candidates.json | 01–05 | story generator |
| 07 Creative selection | creative-brief.json | 05,06, memory | creative director |
| 08 Narrative architecture | narrative-contract.json | 07 | narrative architect |
| 09 Scene decomposition | scene-graph.json | 01,08 | scene composer |
| 10 Technique selection | technique-plan.json | 05,09, libraries, memory | technique selector |
| 11 Audio script | audio-script.json | 08–10 | audio writer/voice director |
| 12 Visual narrative | visual-storyboard.json | 01,09–11 | visual director |
| 13 Audiovisual direction | production-script.json, capture-plan.json, distribution-package.json, experience-plan.json | 09–12 | script integrator |
| 14 Validation | validation-report.json | 01–13 | independent critics |
| 15 Diversity review | diversity-review.json, creative-fingerprint.json | 06–14, memory | brand/diversity reviewer |
| 16 Learning loop | feedback-analysis.json | genuine reviewer or audience feedback | learning analyst |

`run.json` and `decision-log.json` are written throughout. Use `assets/templates/` for skeletons. `assets/schemas/` validates core cross-stage artifacts; other outputs are specified by the stage's required fields and template. All times in seconds; IDs stable within run. In video/preview modes additionally produce `production-report.json`, `render-review.json`, media assets, editable project/timeline or equivalent, captions, and QC evidence. Do not create empty fake media files.

## Global gates

Factual support and proof integrity are nonnegotiable. Audio-first, coherent and interesting storytelling, practical learning and genuine brand trust are distinct objectives. The audience may intentionally stop early when a how-to answer is found; do not equate completion with success. See `references/validation/quality-gates.json` for applicability, `references/validation/editorial-tests.md` for methods and `references/validation/scoring-model.json` for optional concept comparison.

## Rollback

A weak premise -> stages 02–07; weak causal logic -> 08–09; inappropriate devices -> 10; unnatural speech -> 11; visual necessity/legibility -> 12; timing mismatch -> 13; truth/feature drift -> 01 and dependent stages. Changes after stage 15 reopen stage 14 and the diversity check. Production issues can require a script revision, not just editing. Stage 16 never fabricates feedback; if no genuine feedback is available, defer.

FT15: discover music during audience/emotional design, plan it during audio and A/V direction, record `experience-plan.json.music_plan` at 13, verify G18 at 14 and P13 on actual media with `render-review.json.music_review`; preserve lessons at 16.
