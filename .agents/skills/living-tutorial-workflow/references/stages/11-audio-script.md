# Stage 11 — Audio Script

## Inputs
Narrative and scene contracts; technique plan; brand voice.

## Questions to resolve (investigate first)
Does each sentence advance meaning or emotional experience? Why now? Does it sound like speech? What can an expert learn while routine clicks occur? Can a listener recover context without screen? How are meaningful results spoken?

## Decision algorithm
Write the whole story as if telling it to one person. Hide the shot list. Introduce the person's goal, why it matters and the question the ending will answer. Explain the decision that changes what happens next. Let the listener hear the consequence. For direct help, give the answer early and explain how to verify it.

Read the draft aloud or play the local voice track when available. Vary sentence length, mark breaths and pauses, and cut lines that simply repeat the previous thought. Preserve essential control names, choices and location changes. Once the spoken story works, map it back to scene IDs and add cues, performance directions and caption breaks.

## Listener test

Review the narration in order, without the title card, captions, shot list or UI. If an audio draft exists, play it with the screen off. If only a transcript is available, label the check as a text review. Keep two separate findings.

| What to check | Evidence to record |
|---|---|
| Story | Retell the goal and why it matters. Identify a line that explains a choice, surprise or insight and the closing line that answers the opening question. Explain why the result matters to the person. |
| Procedure, when promised | Reconstruct the starting point, who acts, the consequential choices, their effects and the observable proof. Give written equivalents for impractical strings. |

Try removing the visual directions and every “then I click” line. If the remaining words could describe almost any feature, rewrite the story before filming. Restore the instructions needed to reproduce the outcome. Never invent stakes, testimonials or a failure to make the story interesting.

For example, a demo could open with “Did I pay that invoice already?” A useful turn is “The search showed two copies. Only one had a payment date.” The ending earns its place with “It cleared on Tuesday. I can answer my accountant.” Use these lines only as an illustration of cause and payoff. The actual story needs its own evidence.

If the ending promises a benefit for someone else, identify what the product can do today and what still depends on future work. Collecting an example alone cannot establish that the next attempt will succeed.

## Output
audio-script.json (per-scene text, performance, pronunciation, cues, standalone_summary, duration_estimate).

## Exit gate
Record the listener's retelling and any repairs in the existing decision log. Carry the relevant lines or draft timecodes into the independent [editorial review](../validation/editorial-tests.md). A complete procedure can still fail the story check.

## Rollback
08/09 for story issue; 10 for gimmick; revise narration.

## Field-test extension (v1.4)
Apply FT04, FT11. Reconstruct the procedure from transcript alone: name page, menu, control, setting, scroll landmark, state change and context switch; explain optionality before entry. Use exact written equivalents for impractical strings. Maintain pronunciation guide, use local draft voice when available; premium voice only after review/authorization. Include spoken completion statements for milestones, never before observed proof. Run a transcript-only check.

## FT15 music planning
Read `references/principles/soundtrack-and-mixing.md`. Plan approved soundtrack reuse, instrumental preference, speech priority, fades, loops and silence. Do not invent track approval; use silence when appropriate. Supply decisions for stage 13 `music_plan`.
