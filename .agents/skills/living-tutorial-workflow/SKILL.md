---
name: living-tutorial-workflow
description: Create, revise, or produce engaging audio-first software tutorial videos, feature demos, educational product stories, screencasts, storyboards, and voiceover scripts from repository evidence. Use when asked to turn a feature, issue, pull request, or user workflow into a distinctive, shareable video; discover source, tests, UI, recording and editing tools autonomously, choose storytelling techniques by intended effect, and validate scripts and actual media. Not for routine code implementation or ordinary text-only help unless video planning is requested.
compatibility: Requires access to the relevant project for evidence-backed work. Shell and Python 3.9+ are optional for mechanical validation; local demo, capture, voice and editing tools are needed for actual video output. No particular agent harness or external service is required.
metadata:
  version: "1.4.1"
  framework-version: "1.0.0"
---

# Living Tutorial Workflow

Start with the task someone wants finished. Tell a story a listener can follow with the screen off. Use the screen to show how it works and prove the result.

## Choose where to start

| Request | Start here | Hand back |
|---|---|---|
| New tutorial or feature demo | 1. Find the job | A reviewed local video by default |
| Scenario or voiceover for review first | 1–3. Prepare the story | The narration, proof plan and any requested storyboard or audio sample. Pause before recording when requested. |
| Approved scenario | 4. Plan the shots | Reuse the approved revision. Check the evidence and carry forward the agreed wording, format and constraints. |
| Revise an existing cut | Earliest step affected | Preserve the earlier version. Recheck everything the change affects. |

These five steps group the [16 stage contracts](references/WORKFLOW.md). A checkpoint can be shared as a draft. The [run contract](references/ORCHESTRATOR.md) defines readiness for `script`, `preview` and `video`. Apply each stage’s exit test and register its actual outputs. Read linked material as needed.

## 1. Find the job and the proof

- Resolve the project, feature, requested mode and constraints. Prefer one authorized, registered [tutorial-creator](references/SUBAGENT.md) when available. Otherwise run here. Never register or recursively delegate on launch.
- Use [project state](references/PROJECT_STATE.md), [discovery](references/principles/autonomous-discovery.md) and [foundational rules](references/principles/foundational-rules.md). Inspect the source, tests, flags, UI, previous videos and project production tools. Prefer documented project commands and output locations. Check that the selected recipe supports the requested story.
- Keep `SKILL_ROOT` read-only during production. Start or resume one `RUN_DIR` under the project or the requested destination. Default to `artifacts/tutorials/<feature>/<run-id>/`. Maintain [run.json](assets/templates/run.json) and [decision-log.json](assets/templates/decision-log.json) there. Preserve the active product revision, local changes and the user's decisions.
- Verify [behavior](references/stages/01-feature-discovery.md) in an authorized isolated environment. Record what you observed, its scope and source. Separate documentation, inference and unknowns. Keep credentials and personal data out of captures, logs and artifacts.
- Identify the [audience](references/stages/02-audience-discovery.md), [human value](references/stages/03-value-mining.md) and [distribution context](references/stages/04-distribution-discovery.md). Use the product language or English. Assume first-time viewers for public tutorials. Resolve the [production profile](assets/templates/production-profile.json) and [field rules](references/principles/field-tested-production.md).

**Checkpoint.** Complete one sentence. “Someone needs ___ because ___, and we’ll know they succeeded when ___.”

## 2. Choose a story

Decide what the viewer should [feel](references/stages/05-emotional-design.md). Explore [different premises](references/stages/06-story-generation.md), including a direct approach. [Choose](references/stages/07-creative-selection.md) one that the evidence supports. Respect an existing approved premise.

Map the [opening question and payoff](references/stages/08-narrative-architecture.md), then the [scene dependencies](references/stages/09-scene-decomposition.md). Pick [techniques](references/stages/10-technique-selection.md) only where they help. Avoid manufactured conflict. Give urgent answers promptly.

**Checkpoint.** Explain why each decision follows from the one before. If the sequence only describes clicks, revisit the reason for each action.

## 3. Hear the story before filming

Write the [narration](references/stages/11-audio-script.md) as one conversation. Read it straight through with screen directions hidden. Use a local draft voice when available. Let natural speech and pauses set the timing within the user's constraints.

**Checkpoint.** Apply the [listener test](references/stages/11-audio-script.md#listener-test). Check the story and the procedure separately. Record the opening question, turning point, answer and any repair in the existing review evidence. If the user requested approval, present the exact revision and wait at the agreed checkpoint. Reuse approval already given for that scope.

## 4. Plan the shots and record

- Give each [shot](references/stages/12-visual-narrative.md) a purpose. For product videos, show the product name or recognizable brand in the first frame while the story begins. Show prerequisites, meaningful choices and the verified destination. Label simulations and reenactments. Use [audio-first cues](references/principles/audio-first.md) to give viewers time to look.
- Assemble the [timed script and capture plan](references/stages/13-audiovisual-direction.md). Choose approved music or silence using the [soundtrack policy](references/principles/soundtrack-and-mixing.md). Check [truth and clarity](references/stages/14-validation.md) and [creative diversity](references/stages/15-diversity-review.md). Repair blocking findings before capture.
- For `script`, deliver the validated script, storyboard, capture plan and distribution package. For `preview` or `video`, follow the [production adapter](references/principles/production-adapter.md). Use safe fixtures, exclude secrets before capture, preserve editable sources and align the actual voice, actions, holds and captions. Retiming and fresh checks follow a voice or edit change.

## 5. Check the export and hand it back

Apply the [editorial tests](references/validation/editorial-tests.md), [quality gates](references/validation/quality-gates.json) and [media review](references/validation/field-review.md). Review the final audio separately. Inspect all decoded frames mechanically, key states and boundaries visually, and the complete export at normal speed. Record the actual methods, coverage, findings and file hash. Mark missing checks untested.

With Python available, run the structural check using resolved paths. Optional `jsonschema` adds schema checks.

```sh
python3 -B "$SKILL_ROOT/scripts/validate_run.py" "$RUN_DIR"
```

A successful validator checks structure. Story quality needs editorial judgment. An audience claim needs [real feedback](references/stages/16-learning-loop.md). Defer that stage if none exists.

Lead with the requested artifact. Link useful companions, explain what was demonstrated and flag assumptions, simulations, unverified claims and remaining blockers. Preserve partial work when blocked. Keep drafts and working files separate from the deliverable.

## Boundaries and references

Follow project permissions. Ask only for unresolved consequential choices or required authorization. Never assume permission to change product code, access live data, install dependencies, spend money, use a real person's voice likeness, upload project content, send messages, deploy or publish. Approval to record covers that recording only.

Use the [resource index](references/RESOURCE_INDEX.md), [source map](references/SOURCE_MAP.md) and [research index](references/research/README.md) to locate specific material. The [synthetic example](assets/examples/synthetic-run/run.json) illustrates artifact structure only.
