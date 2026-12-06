# Soundtrack and audio-mixing policy — FT15

Music supports the story; intelligible speech comes first. This policy applies to both preview and final production. Music is optional, not a required storytelling device. A quiet lesson may be the best fit. Do not select a track merely to fill silence.

## Discover and choose (stages 02, 05, 11)

1. Search authorized project brand assets, previous demos, editable timelines and approved soundtrack records. Identify the actual track, series style and scope of existing approval. A track in an old video is not automatically licensed for reuse or new distribution; verify rights, attribution obligations and relevant platform/territory restrictions. Do not extract music from a mixed published video as a substitute for an authorized clean source.
2. Prefer reusing the approved existing demo soundtrack when it fits the story, including its mood, tempo and intensity. If unsuitable, unavailable or rights are unclear, record the reason; use another authorized stylistically consistent track or no music. Never purchase, download from an unapproved provider or transfer content externally without required authorization.
3. Prefer instrumental music without distracting vocals. Consider spoken-word intelligibility, tonal density and emotional fit; reject distracting vocal or melodic competition. If a noninstrumental choice is justified, document the reason and verify that no distracting vocals compete with narration. Preserve a recognizable musical style across a series without requiring the same track in every video.
4. Store the chosen track's source locator, SHA-256, approval and rights evidence, style, attribution and choice rationale in the run's `experience-plan.json` (`music_plan`). Store project-wide approved choices in authorized project-scoped state, not the skill. No approved track? Explicitly plan silence rather than inventing approval.

## Plan and mix (stages 11, 13 and production)

- Keep narration and music as separate editable tracks. Plan cue entry/exit, silence, fades, loop boundaries and ducking relative to actual voice clips. Use gain automation, sidechain ducking or manual keyframes. Lower the bed before or during narration and restore it gradually where appropriate. Avoid pumping, abrupt volume jumps, and loud transitions. Prefer muting music in dense explanations, critical warnings, or passages requiring concentration.
- Speech must be clearly dominant throughout narration, including quiet syllables, transitions, and on typical small speakers. As an optional initial mixing heuristic, try a music bed about 20 dB below speech during spoken passages, using comparable measurements on the separate post-gain stems over the same voiced interval. This is not a mandatory loudness target, a universal optimum, or evidence of intelligibility. Adjust by actual listening. Integrated final-export LUFS does not measure speech-to-music separation.
- Use smooth fades and natural loop points; use crossfades where needed to prevent audible seams, clipping and distracting rhythmic discontinuities. Do not impose a fixed fade duration. Keep deliberate silence. Prefer an instrumental bed and no competing music rather than forcing it through every scene.
- Regenerate ducking envelopes, cue times and fades when the voice, cuts or timeline change. Preserve source, music edit/gain settings, render recipe and relevant licenses/attributions; archive the authorized source locally as `soundtrack_source` in production-report assets (if rights prohibit copying it into the run, use no music or report the blocker rather than copying without permission).

## Review actual export (stage 14 and production)

Listen to the complete current mixed export with focus on speech dominance, all music entry/exit points, loop seams, every change in ducking, and vocal competition. Review low-energy narration as well as loud passages; spot-check a typical playback device when available and disclose what could not be tested. Inspect separate stems and levels with available tools where useful, record method and intervals if measured. Do not claim measurements from estimates. Listen separately to the voice as required by FT11/FT12. Verify series fit against approved references and rights/attribution. Record the chosen track hash, reviewed media hash and voice/timing identity, results and evidence in `render-review.json` (`music_review`). If music is omitted, explicitly confirm the rendered export contains no background music (system sounds are separate). An explicitly silent preview may have approved music without narration; speech checks are then inapplicable only. A change to soundtrack, mix, voice or edit invalidates prior mix QC and approval for affected export. Do not assert listening checks if unavailable. Block media readiness until actual review passes; fix music mix or remove the soundtrack.

## Decision rules

| Condition | Decision |
|---|---|
| Approved existing demo track fits | Reuse the authorized clean source |
| Existing track unsuitable or unavailable | Explain why; choose approved compatible alternative or silence |
| Rights/approval unverified | Do not use the track |
| Dense instruction or distracting vocals | Lower/mute music or replace track |
| Audible seam or pumping | Repair fades/loops/ducking and re-review |
| Different voice or cut | Rebuild automation and inspect new export |

Use G18 for the plan and P13 for the actual mix. These are editorial requirements supported by structural checks, not automatic perceptual measurements.
