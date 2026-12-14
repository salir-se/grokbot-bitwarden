# Editorial and audience tests

Perform separate review passes. Each finding needs a stable ID, exact location/evidence, severity, blocking flag, affected gate, owner stage, and concrete repair. A model can simulate perspectives, but cannot claim a human test occurred. If tools cannot inspect actual audio/video, record not_tested. Script gates can use text-based review and planned proof; actual video gates require actual media.

| Test | Method | Pass signal / limit |
|---|---|---|
| Evidence audit | Match every asserted claim to ledger and environment | Specific support; reject inferred/unknown claims presented as facts |
| Promise map | Match title, thumbnail, opening, promise IDs, scenes and closure | Every promised value delivered without artificial delay |
| First sentence / bridge | Read scene opening/closing lines in sequence | Causal continuity; no unexplained context switch |
| Delete scene | Remove each questionable scene | Loss of relevant narrative, emotional, educational or brand value justifies keeping it |
| Black Screen | Run the [listener test](../stages/11-audio-script.md#listener-test) on the current revision. Hide all visuals. | Record the listener’s retelling and the procedural path separately. Cite the line that explains why an action matters and the line that resolves the original goal. |
| Podcast | Listen to the draft or read the script aloud. Identify a moment that sounds like a checklist, an unexplained action or a rushed turn. | Record the method and line or timecode, any edit and its recheck. Review the actual final voice separately. Word alignment and loudness measurements alone cannot establish conversational delivery. |
| Glance | Follow only signaled visual events | Cue before event, processing time, spoken meaning |
| Interruption | Skip a short passage and check recovery at next anchor | Can rejoin without constant recaps |
| Expert / novice | Examine two attention plans and prerequisites | Experts can skip known steps; novices have enough support |
| Boredom | Identify routine and low-value intervals | Replace, compress, or justify; no manufactured stimulation |
| Unbranded / share | Remove name mentally; write one-sentence share reason | Story useful or interesting independently; reference-only exception possible |
| Authenticity | Read aloud, check specificity and claims | No canned AI phrasing, fake emotion, testimonials or exaggerated product value |
| Reproduce | Fresh safe account/fixture, exact actions, expected states | Observe success when possible; otherwise mark limitations rather than assert execution |
| Accessibility | Check captions, descriptions, focus, contrast and device fit | Script plan and actual final inspection tracked separately |
| Recall / transfer | Ask consenting actual viewers later to retell or solve variation | Record sample and outcome; cannot be inferred from script |
| Share / affinity | Ask viewers for reason to recommend or brand association | Distinguish intention, actual behavior and sample limits |

Editorial scoring is optional; use the 0–4 anchored model as comparison, not readiness. Do not let high appeal compensate for a hard gate failure. Use actual watch analytics only after publication; peaks can mean confusion or interest, early exits can mean task success. Avoid causal claims from uncontrolled comparisons.

## Field regressions
Run `references/validation/field-review.md` as part of scenario and actual-media passes. Add narration-only procedure reconstruction, standalone opening and beginner default review, navigation/branch return trace, reference-environment parity, full workflow proof, milestone truth and numbering, device frame/overlay inspection, measured voice timing, full decoded-frame scan and boundary checks, full normal-speed playback, and revision-specific review/handoff. A textual check cannot replace actual media inspection.
