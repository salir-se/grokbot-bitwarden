# Tool-agnostic local production adapter

This is a protocol, not a shipped recorder. Discover project tools and use only their actual supported interfaces. Record every relevant command/action and result in a redacted operation log. If tools are missing, produce actionable plans rather than claiming production.

## Capability mapping

- App runner: existing safe local/demo startup, target route, version, feature flag, fixture, auth context.
- Browser automation: existing Playwright/Cypress or manual authorized control; verify state with selectors/assertions, not coordinate guesses. Use test fixture and stable viewport. Prefer existing approved screen recorder or browser capture. Browser recordings may omit sound or produce multiple separate clips; inspect rather than assume.
- Voice: permitted local recording, user-approved TTS or available local synthesis. Do not assume an external TTS service is approved to receive content. Generate voice in modular scene clips; preserve pronunciation guide, performance notes and raw tracks. If voice cannot be made, an explicitly labeled silent animatic may satisfy preview only, not video.
- Editing: discover local timeline editor/FFmpeg or other utilities; assemble narration, actual footage, purposeful cues and captions. Keep editable source/timeline or reproducible edit recipe. Avoid fake UI, misleading cuts, visible credentials. Do not time-compress footage if speed itself is the claim unless transparently labeled and separately measured.

## Procedure

1. Preflight: clean authorized sandbox, fixture/reset strategy, redaction, network boundaries, readable target viewport, disabled notifications, capture paths. Test recording a short sample, inspect audio and visual readability before full capture. Do not change product code without permission.
2. Capture: execute shot/capture plan in dependency order. Save raw clips named by scene ID and take; record input/exit state, action log, timestamps, assertion results and evidence ID. Stop on divergence; diagnose safely or update script. Avoid editing away material prerequisites or failure conditions.
3. Voice: render or record exact approved narration with notes; listen for pronunciation, clipping, monotony and misleading emphasis. Store actual duration, file hash, and revisions. Use subtitles from final spoken content, not stale draft.
4. Edit: align cues and narration to actual event timestamps; adjust durations from real assets. Preserve visual holds, explicit input cues, and clean transitions. Retain layered assets. Export captions (SRT/VTT), transcript, chapters and final metadata; create optional written steps/fixture link. No automatic external upload.
5. QC: inspect beginning, end, every key state/claim, cuts, captions, audio intelligibility, mobile readability and privacy. Play the full render at normal speed and review actual audio independently (silent preview is an explicit exception). Scan all decoded frames and inspect every scene boundary and flagged interval. If required inspection is unavailable, block media readiness. Probe duration/streams, detect clipping and missing tracks with available tools, verify file existence and hashes. Report what was actually observed, not merely planned. A tool metadata check is not a listening or visual review.
6. Save `production-report.json`: mode, tool versions, operation log, actual output files (role/path/hash), gate results for capture fidelity, audio, timing, captions, readability, privacy, playback; explicit not-tested findings and blockers. Mark preview/video ready only when applicable checks pass. If blocked, keep raw assets and script with exact next step.

Production targets (adapt to platform and language): clear natural speech, captions, stable readable interface, clean foreground voice, local 1080p or higher if supported. Consider 4K source for crop, 30 fps for normal UI, and platform-appropriate loudness (e.g. -14 to -16 LUFS as initial targets), not universal requirements. Use actual media inspection; never invent performance measurements.

## Field-tested production extension
Follow FT06–FT14 and the field review checklist. Read the actual resolved production profile and reference environment. Keep draft and final voice separate, measure actual per-scene timing, and regenerate timeline/captions after a voice change. Record full-frame scan coverage, flagged frame inspection, each boundary, actual full playback and separate audio review in `render-review.json`. The reviewed media hash must equal the delivered media asset hash. Record revised segments and adjacent scene checks. No premium/external voice use without necessary authorization; no publication. Distinguish readiness from human approval; keep approved/published revision-specific records only when actually authorized/observed.

## Soundtrack extension (FT15)
Apply `soundtrack-and-mixing.md`. Resolve `experience-plan.json.music_plan` before editing, preserve separate source and mix automation, verify speech dominance and music transitions on the actual export, then fill `render-review.json.music_review`. G18 and P13 are blocking checks. No music is a valid explicit decision. Retiming/review follows any soundtrack, voice or edit change.
