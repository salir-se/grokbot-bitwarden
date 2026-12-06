# Orchestrator: run contract

## Inputs and modes

Required: feature or unambiguous task, accessible project context. Everything else can be discovered or defaulted. Record the provenance of every explicit constraint and assumption. If the feature itself cannot be determined, stop only feature-dependent work and ask one focused question. Modes: `script` (no media required), `preview` (local preview target), `video` (locally rendered, reviewed video target). No publishing mode in v1.

## State machine

`discovery -> creative_design -> script_composition -> validation -> production (optional) -> ready -> learning_loop (after genuine review or audience feedback)`.

Run manifest status: `in_progress`, `blocked`, `needs_review`, `script_ready`, `preview_ready`, `video_ready`. The first 15 stages are required for every ready state; stage 16 is deferred until genuine reviewer or audience feedback exists. The manifest tracks stage status (`pending`, `in_progress`, `passed`, `blocked`, `deferred`), revision, artifact paths and blockers. Ready means the requested mode's gates passed; `script_ready` is also a useful milestone, but do not use it as final status for an unfinished video-mode run. Keep `blocked` with the script milestone recorded if rendering cannot proceed. Never treat a synthetic fixture as production evidence.

## Execution loop

```text
read framework and project instructions
resolve feature, mode and constraints; create run directory and manifest
load product profile, brand DNA, prior content if available
for stage 01..15:
  load stage contract and relevant libraries
  inspect available evidence; retrieve missing evidence safely
  apply decisions; write artifact and decision log
  if gate cannot pass:
    classify issue as fixable / material unknown / permission / capability
    if fixable: repair earliest affected stage and invalidate dependent stages
    if nonblocking: log assumption and use reversible default
    if blocking: record blocker, continue independent work, ask only if human can resolve
  save manifest and gate status after each stage
if script editorial gates pass:
  if mode=script: mark script_ready
  else: follow capture/production adapter; validate output and actual media
  if requested mode deliverable not possible: mark blocked, preserve script
when genuine reviewer or audience feedback is supplied: run 16, distinguish sources, and update authorized editorial memory
```

For revisions, keep earlier artifacts in a revision directory or version control; do not lose reviewer findings. Reopen affected stages and recompute downstream contracts (including proof, title, audio/visual timing and final checks). By default allow two repair cycles per blocker, then report why it remains unresolved and request human input only if useful. Do not churn to optimize an arbitrary score. The operator can extend the budget explicitly.

## Decision log

Every material choice: decision ID, stage, choice, alternatives, rationale, evidence IDs, assumptions, confidence, reversible flag. Record omitted techniques too when they were plausible. Independent review must receive the full issue details (severity, blocking, evidence, owner, requested change), not just aggregate scores. Keep unresolved items visible.

## Outputs and stage dependencies

See `references/WORKFLOW.md`. Canonical output filenames use JSON to simplify tooling. Markdown is welcome for rich creative notes; JSON artifacts remain the source of truth. A stage gate is editorial acceptance, not proof of audience response. For conditional stages, mark not applicable with a reason instead of inventing content.

## Local production adapter

Read `references/principles/production-adapter.md`. Discover existing tools and record capabilities. Plan capture from real UI or labeled synthetic demo, execute safe actions only, store observed state and media hashes, then align narration, captions, visuals and output. Inspect audio separately, all decoded frames via recorded scan coverage, key states and every scene boundary visually, subtitles, actual UI states and full normal-speed final playback. Record render-review.json; samples alone are not full-frame coverage. If you cannot listen/view, report which review was not performed and keep the appropriate gate unresolved. Never invent tool calls or filenames.

## Final report

Summarize: feature and audience, selected story and sharing trigger, intended emotional/brand effect, completed assets and their paths, proof and limitations, review outcome, decisions without human input, actual media QC, remaining tasks. Distinguish predicted creative quality, observed product behavior, and measured viewer response. Do not send or publish files externally.

## Installed skill boundary

Resolve resource paths from `SKILL_ROOT` and generated paths from `RUN_DIR`. Read `references/PROJECT_STATE.md` before loading or updating project context and memory. The installed skill is read-only during runs; it is not the project root.

## Field-test readiness and revision lifecycle
Read FT01–FT15; stage 01 adds reference-environment.json, stage 02 adds production-profile.json, stage 13 adds experience-plan.json. Media readiness requires render-review.json and P08–P13 in addition to original assets/gates. Draft → reviewed → human-approved → published is a separate per-video editorial lifecycle, not the run status. A changed voice or media hash invalidates dependent timing, review and approval. Return approved-for-review local paths, not uploads; no publishing mode. For an older run reopen affected stages and revalidate instead of inventing new gate evidence.

FT15: an altered soundtrack, voice or timeline invalidates music mix QC and affected delivery approval. Reopen 11/13/14 as needed, update music plan, automation and render review; validate G18/P13. Do not auto-pass migrated runs.
