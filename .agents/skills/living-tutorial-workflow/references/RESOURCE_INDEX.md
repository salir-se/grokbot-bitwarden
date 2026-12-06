# Resource index

Resolve every path below from the installed skill directory (`SKILL_ROOT`). Read only what the current stage needs. The main entry point is `SKILL.md`.

| Purpose | Path |
|---|---|
| Orchestration and rollback | `references/ORCHESTRATOR.md` |
| Stage dataflow | `references/WORKFLOW.md` |
| State isolation | `references/PROJECT_STATE.md` |
| Stage contracts | `references/stages/01-feature-discovery.md` through `16-learning-loop.md` (see SKILL.md for exact filenames) |
| Foundational rules | `references/principles/foundational-rules.md` |
| Discovery and escalation | `references/principles/autonomous-discovery.md` |
| Audio-first | `references/principles/audio-first.md` |
| Emotion | `references/principles/emotional-design.md` |
| Cognitive design | `references/principles/cognitive-design.md` |
| Brand | `references/principles/brand-integrity.md` |
| Media production | `references/principles/production-adapter.md` |
| Narrative models | `references/libraries/narrative-patterns.json` |
| Emotional arcs | `references/libraries/emotional-arcs.json` |
| Scene grammar | `references/libraries/scene-types.json` |
| Technique cards | `references/libraries/storytelling-techniques.json` |
| Compatibility | `references/libraries/technique-compatibility.json` |
| Visual cues | `references/libraries/attention-triggers.json` |
| Shot grammar | `references/libraries/shot-types.json` |
| Bridges | `references/libraries/transitions.json` |
| Anti-patterns | `references/libraries/anti-patterns.json` |
| Blocking gates | `references/validation/quality-gates.json` |
| Independent reviews | `references/validation/editorial-tests.md` |
| Concept scoring | `references/validation/scoring-model.json` |
| Structured contracts | `assets/schemas/` |
| Artifact skeletons | `assets/templates/` |
| Product context seeds | `assets/product-context/` |
| Editorial memory seeds | `assets/memory/` |
| Fictional example | `assets/examples/synthetic-run/` |
| Research provenance | `references/SOURCE_MAP.md` and `references/research/README.md` (Markdown, optional WebP figures; use only for specific research questions) |
| Research page/figure index | `references/research/manifest.json` (read page-specific ranges) |
| Structural validator | `scripts/validate_run.py` |
| Regression tests | `scripts/self_test.py` |
| Optional Python dependency | `scripts/requirements.txt` |

All generated artifacts use run-relative paths as defined by the original contracts. Do not confuse bundled JSON examples with actual project evidence.

## Optional dedicated sub-agent

- `references/SUBAGENT.md` — registration, parent handoff and fallback.
- `agents/tutorial-creator.md` — canonical specialized role.
- `agents/claude-code/tutorial-creator.md`, `agents/codex/tutorial-creator.toml`, `agents/opencode/tutorial-creator.md` — native definitions.
- `scripts/install_agent.py` and `scripts/test_agent_install.py` — registration and offline tests.

## Field-tested production (v1.4)
- `references/principles/field-tested-production.md` — FT01–FT14, mandatory decision rules and conditional defaults.
- `references/validation/field-review.md` — scenario/render regression checklist.
- `references/FIELD_FEEDBACK_TRACE.md` — traceability from reported field feedback to implementation.
- `assets/templates/production-profile.json` — project-overridable production defaults.
- `assets/templates/reference-environment.json` — reference account and evidence template.
- `assets/templates/experience-plan.json`, `assets/templates/render-review.json` — structured continuity/milestone and media-review records.
- `scripts/test_field_contracts.py` — field contract regression tests.

## Soundtrack policy (v1.4.1)
- `references/principles/soundtrack-and-mixing.md` — FT15, discovery, mixing, review.
- `scripts/music_contracts.py` and `scripts/test_music_contracts.py` — soundtrack metadata validation.
- `music_plan` and `music_review` in existing experience/render templates; no new renderer dependency.
