# An Evidence-Based Playbook for Software Tutorial Videos

> Converted from the supplied An Evidence-Based Playbook for Software Tutorial Videos.pdf (16 pages). Source-page anchors preserve provenance. Tables are editable Markdown; diagrams are linked WebP assets. External claims and citations are reproduced from the supplied research, not independently verified.

<a id="page-1"></a>

<!-- Source page 1 -->

# An Evidence-Based Playbook for Software Tutorial Videos

## Executive synthesis

The strongest software tutorials are not miniature lectures. They are task environments in which the viewer sees a meaningful goal, understands why it matters, observes a small number of actions and system responses, and reaches a visible proof that the job is complete. Research specific to software training repeatedly emphasizes task previews, faithful demonstrations of the real interface, synchronized narration, learner control, attention cues, short segments, review, and support for practice. Well-designed software videos have produced better immediate performance and retention than conventional paper tutorials in controlled studies, although the evidence base is still much smaller than the broader multimedia-learning literature. [1]

The broader learning-science evidence points in the same direction. Multimedia works best when extraneous material is removed, related words and visuals are synchronized, important elements are signaled, complex material is segmented, and novices receive enough pre-training to recognize the entities they are about to manipulate. An overview of 29 reviews covering 1,189 studies and 78,177 participants found significant benefits for multiple multimedia-design principles, with particularly useful evidence for signaling, spatial/temporal contiguity, coherence and segmentation; a 2025 meta-analysis likewise found that effects vary by learning outcome and context rather than behaving as universal laws. [2]

That leads to a practical operating rule:

Design the tutorial backward from the user’s successful task, not forward from the product’s features. Show the minimum context required to understand the task, demonstrate one meaningful action at a time, expose the resulting system state, and finish with proof plus a next independent action.

This also resolves an apparent conflict in video-production advice. Guo, Kim and Rubin's analysis of 6.9 million MOOC viewing sessions found much higher engagement with short videos and reported median engagement of no more than roughly six minutes; however, their dependent measures were viewing behavior and subsequent problem attempts, not learning itself. Therefore “six minutes” should be treated as an engagement observation, not a universal educational limit. Longer tutorials can work when the job genuinely requires them, provided the material is internally segmented and navigable. [3]

The distinction between engagement and learning is critical. Fast cuts, motion, personality, music and novelty may increase watch time without improving transfer. Conversely, pauses, practice, repetition and deliberate error analysis may reduce passive completion rates while improving durable competence. A 2025 meta-analysis of 54 video-learning studies found that active-learning interventions improved retention, comprehension and transfer, although they also modestly increased cognitive load. [4]

---

<a id="page-2"></a>

<!-- Source page 2 -->

I would therefore optimize software tutorials in this order:

task success → transfer → retention → findability → completion/engagement → production polish.

A beautiful tutorial that viewers finish but cannot use is a failed tutorial.

## Audience intent, JTBD, and choosing the right kind of video

Jobs to Be Done is useful here, but it should be treated as a product and audience-framing heuristic, not as a proven theory of instructional cognition. Christensen's formulation focuses on the circumstances that cause people to “hire” a product or solution for progress they are trying to make, including functional, emotional and social dimensions. That makes JTBD particularly useful before scripting: it forces the tutorial producer to distinguish what the product can do from what the viewer actually came to accomplish. [5]

A useful tutorial-JTBD statement is:

When [situation/trigger] , I need to [make progress] , so that [desired outcome] , without [risk, anxiety, cost or constraint] .

For example, weak framing is “Learn Cloudflare Workers environment variables.” Better framing is: “When I need to deploy the same Worker to staging and production, I want to separate configuration from source code so I can promote the build safely without editing code between environments.” That statement immediately tells you what to show, what can be omitted, what the success state is, and which failure deserves treatment.

JTBD also helps distinguish several video forms that are routinely conflated. The distinction parallels the Diátaxis documentation model, which separates learning-oriented tutorials, goal-oriented how-to guides, information-oriented reference and understanding-oriented explanation. Google’s technical-writing guidance similarly recommends task-focused structure, prerequisites, progressive disclosure, narrative in longer tutorials and breaking large tutorials into manageable parts. [6]

| Format | Viewer’s dominant question | Best structure | Typical scope | Success criterion |
| --- | --- | --- | --- | --- |
| How-to / task screencast | “How do I accomplish X right now?” | Goal → prerequisites → actions → verification → edge case | One job | User completes the real task |
| Tutorial | “Teach me enough to become capable.” | Goal → guided example → explanation → practice → transfer | Connected set of skills | User can do a related task independently |
| Conceptual explainer | “How does this work?” | Problem → mental model → example → implications | One conceptual model | Viewer predicts/ explains behavior |

---

<a id="page-3"></a>

<!-- Source page 3 -->

| Format | Viewer’s dominant question | Best structure | Typical scope | Success criterion |
| --- | --- | --- | --- | --- |
| Product demo | “Why should I care?” | Pain → transformation → proof → differentiator → CTA | Selected capabilities | Viewer understands value / decides next step |
| Onboarding | “What do I need to succeed first?” | First meaningful outcome → contextual guidance → next milestone | Initial journey | User reaches activation milestone |
| Reference video | “Where is the thing I already know I need?” | Highly indexed demonstration | Narrow operation | Fast retrieval |
| Developer walkthrough | “How do the pieces fit together?” | Architecture → incremental build → tests → failure → extension | System or workflow | Viewer can modify or extend the solution |

A major implication is that onboarding should rarely become a long upfront feature tour. Nielsen Norman Group argues that users commonly skip or forget push-style onboarding because the information arrives before the relevant task; contextual “pull” help appearing when the user encounters the need reduces memorization requirements. Their Figma and Photoshop examples illustrate the principle: reveal instruction where the corresponding feature is being used. That is practitioner UX guidance rather than a controlled instructional-video result, but it aligns well with limited working memory and progressive disclosure. [7]

Before storyboarding, create a one-line intent contract:

“After this video, a [specific user] in [specific starting state] can [observable task] under [relevant constraint] , and can verify success by [observable proof] .”

If that sentence contains “understands,” “learns about,” or “becomes familiar with,” it is not yet operational enough. Replace it with something the learner can do, explain, debug, predict or modify.

## Story architecture, hooks, scenes and transitions

Traditional storytelling advice often overfits software instruction. A tutorial does not need manufactured drama; it needs goal tension. The viewer already brings a problem. The strongest hook normally makes that problem and its payoff concrete rather than teasing information.

For a short task video, the narrative arc is:

---

<a id="page-4"></a>

<!-- Source page 4 -->

Desired result → friction → path → execution → proof → recovery/extension.

For a conceptual or developer tutorial, a stronger arc is:

Problem → naïve model → failure/constraint → improved mental model → implementation → test → variation.

That second pattern works because the “story” is not a character arc but a change in the learner’s explanatory model. Worked-example research is especially relevant for novice programmers: worked examples reduce the need for unguided means–ends search, and recent programming studies have found benefits when examples are paired with metacognitive scaffolding or guided self-explanation. [8]

The scene is the fundamental unit

Treat each scene as a single cognitive transaction:

Question → action → system response → interpretation.

A good scene therefore answers one question such as:

“Where do I configure this?” “What value belongs here?” “What changed when I clicked Deploy?” “How do I know the token is actually being used?” “What does this error mean?”

The 2013 and 2022 van der Meij software-video guidelines support this action-oriented design: make demonstrations easy to follow and mimic, connect user actions with system reactions, preview the task, support the transient nature of video and review the task afterward. [9]

A reusable scene card looks like this:

| Field | Question to answer |
| --- | --- |
| Learner state entering | What does the viewer already know/see? |
| Micro-goal | What one thing will be accomplished? |
| Visual focus | Exactly what region/object matters? |
| Narration | What meaning cannot be inferred from the screen alone? |
| Action | What input is performed? |
| System response | What visibly changes? |
| Interpretation | Why does that response matter? |
| Proof | What confirms success? |

---

<a id="page-5"></a>

<!-- Source page 5 -->

| Field | Question to answer |
| --- | --- |
| Failure branch | What common deviation is worth teaching? |
| Exit state | What new state can the next scene assume? |

A transition should normally occur when one of three things changes: the learner’s goal, the workspace/ context, or the abstraction level. Cutting merely because five seconds have passed adds motion without meaning.

Use verbal transitions that expose structure:

“Now that the secret exists, we need to make it available to the Worker.”

“Configuration is finished. The next question is whether the runtime can actually read it.”

“That works locally. Deployment adds one constraint.”

These are instructional signals. Signaling is supported by both multimedia-learning synthesis and experimental literature because it helps learners identify the organization and essential material. [10]

The best hooks show the destination

For task-oriented content, begin with the finished state whenever it can be shown quickly:

0:00–0:08: “By the end of this, the same build will run against separate staging and production configuration.”

Show the result.

0:08–0:18: “The mistake we want to avoid is committing those values into the repository.”

Show the problematic state briefly.

0:18: begin the procedure.

This is a practitioner synthesis of task previewing, relevance and goal orientation. Task previews were specifically associated with better outcomes in software-training research. [11]

Avoid the familiar sequence of logo animation → presenter biography → agenda → product history → “before we begin.” Coherence research strongly favors removing interesting but instructionally irrelevant material when cognitive resources are scarce. [12]

---

<a id="page-6"></a>

<!-- Source page 6 -->

## Cognitive load, narration, pacing and screen choreography

Software screencasts pose an unusually difficult multimedia problem because the screen already contains dense visual information. Menus, labels, editor chrome, source code, notifications and cursor motion all compete for attention. The producer’s job is therefore not to add visual interest but to control attentional bandwidth.

The most reliable principles are these.

Synchronize words with actions. Describe an action as it happens or immediately before it. Separate narration and visuals force the learner to hold one representation in working memory while waiting for the other. Temporal and spatial contiguity have substantial support across multimedia-learning research. [13]

Narrate meaning rather than pixels. The narration “Click Settings, then Environment Variables, then Add” contributes little if those actions are obvious on screen. Better narration is “Keep the API key outside the deployment artifact; the environment binding lets the same code run with different secrets.” Then use cursor motion or subtle highlighting to indicate the controls. This follows coherence and signaling rather than redundant verbalization. [14]

But do narrate visual information that accessibility depends on. WCAG 2.2 requires captions for prerecorded synchronized media at Level A and audio description of important visual information at Level AA when that information is not already conveyed in audio. A strong software-tutorial script therefore naturally says what state changed rather than relying on “as you can see.” If the main narration already communicates all essential visual information, W3C notes that separate audio description may be unnecessary. [15]

Signal before you move. If the viewer should watch a panel on the right, move or highlight attention there before the state change occurs. Use zoom, spotlighting, cursor positioning or temporary annotation sparingly. Signaling has positive meta-analytic evidence, while gratuitous motion violates coherence. [16]

Freeze when explanation is harder than action. Do not keep typing, scrolling or navigating while explaining architecture, causality or a subtle code invariant. Motion consumes attention. Stop the interface, explain the model, then resume.

Keep the pointer intentional. Cursor wandering communicates false signals. Park it away from meaningful controls while talking; move it deliberately when indicating the next interaction.

Edit latency, not cognition. Remove build waits, login delays and dead navigation. Do not remove the pause required to see a result, read an error, or understand why the next action follows.

Use learner-controlled segmentation whenever feasible. Mayer's segmenting work found better transfer when complex multimedia was broken into learner-paced chunks, and later reviews find segmentation particularly useful for complex/system-paced material. Chapters, pause points, code checkpoints and independent clips all provide control. [17]

---

<a id="page-7"></a>

<!-- Source page 7 -->

How fast should narration be?

There is no defensible universal words-per-minute target. Guo et al. observed greater MOOC engagement with faster-speaking instructors within their corpus, whose mean speaking rate was about 156 words per minute, but this was correlational engagement data rather than a randomized learning experiment. Use energy and concision rather than artificially accelerating speech. [18]

A better pacing rule is:

one semantic proposition per visual event.

If the screen changes three times during one sentence, the choreography is probably too fast. If the screen remains unchanged for 30 seconds while narration discusses five abstractions, introduce a diagram, code highlight, state table or other representation that carries instructional meaning.

Presenter on screen or not?

Research does not justify “always show the face.” A 2023 meta-analysis found instructor presence beneficial for retention and affective/social outcomes but not consistently for transfer, while a systematic review found mixed cognitive results and recommended strategic rather than continuous instructor presence. A 2024 meta-analysis found modest retention and transfer benefits from meaningful instructor gestures, especially deictic gestures that direct attention. [19]

For software video, a useful compromise is:

Presenter visible: opening motivation, architectural explanation, transitions, summary.

Presenter hidden: dense UI manipulation, code entry, debugging.

The screen is instructional material; do not permanently sacrifice 20–30% of it merely to maintain a talking head.

Captions are a special case of redundancy

Classic multimedia work can find disadvantages when identical printed narration competes with narrated visuals, but the boundary conditions matter. Reviews have found inconsistent support for a simple “never duplicate speech as text” rule in instructional video, while meta-analytic work finds strong benefits from captions for second-language learners. Accessibility requirements independently justify captions. Therefore do not burn full narration transcripts into the visual field; provide selectable synchronized captions that viewers can enable. [20]

W3C additionally recommends transcripts and notes that interactive transcripts can serve as navigation, allowing a user to jump directly to the relevant moment. That is particularly valuable for software how-to content, which is often revisited as reference rather than watched linearly. [21]

---

<a id="page-8"></a>

<!-- Source page 8 -->

## Short how-tos versus longer conceptual and developer tutorials

Short and long videos should not be the same structure stretched to different durations.

Short task-focused videos

A short how-to exists under time pressure. The viewer usually has the product open and wants to get unstuck. The correct optimization is retrieval and execution, not cinematic engagement.

A strong two-to-five-minute structure is:

| Time | Function |
| --- | --- |
| 0:00–0:10 | Show successful outcome |
| 0:10–0:25 | State prerequisites / constraint |
| 0:25–0:40 | Preview the path |
| 0:40–2:30 | Demonstrate atomic actions |
| 2:30–3:00 | Verify success |
| 3:00–3:30 | Show one high-frequency failure |
| final 15–30 s | Recap and point to adjacent job |

The purpose of the error scene is not completeness. It is to teach the diagnostic boundary around the successful procedure. Google’s technical-writing guidance similarly recommends examples and anti- examples and explicitly warns tutorial authors to “point out dragons”—places where users are likely to encounter trouble. [22]

Longer conceptual or developer tutorials

A developer tutorial needs to form a reusable mental model, not merely reproduce keystrokes. It should therefore alternate:

model → worked example → checkpoint → variation.

Programming research supports worked examples for novices, and self-explanation prompts can improve transfer. A tutorial might therefore stop after a code change and ask: “Before running this, what status code do you expect and why?” That question is more educationally useful than “Ready? Let’s continue.” [23]

For a 30–60 minute developer tutorial, think of the video as a course composed of independently meaningful chapters:

1. Outcome and architecture.

2. Minimal vertical slice.

3. First successful run.

---

<a id="page-9"></a>

<!-- Source page 9 -->

4. Explain what just worked.

5. Add one constraint.

6. Encounter a realistic failure.

7. Diagnose using observable evidence.

8. Repair.

9. Extend the implementation.

10.

Independent challenge.

The underlying pedagogical unit should still remain small. Guo et al.’s engagement findings and broader video reviews both support short internal segments even when the total learning experience is longer. [24]

Error recovery deserves much more attention in developer videos than it usually receives. A “perfect path” can teach imitation while leaving the viewer unable to reason when their environment differs. Showing a carefully chosen failure reveals causal structure: what symptom appears, which evidence matters, which tempting explanation is wrong, and how the diagnosis narrows.

However, avoid turning every video into a debugging catalog. Complexity should be progressive; progressive disclosure is useful precisely because advanced or infrequent information can be deferred until it becomes relevant. [25]

## Reusable storyboard, script templates and annotated examples

Master storyboard template

| Time | Job / learner question | Screen state | Visual action | Narration purpose | Signal | Proof / checkpoint |
| --- | --- | --- | --- | --- | --- | --- |
| 0:00 | Why should I care? | Finished result | Show outcome | State payoff | Highlight result | Outcome visible |
| 0:10 | Am I in the right place? | Starting state | Reveal prerequisites | Establish assumptions | Labels/ chapter | Viewer can match state |
| 0:25 | What is the path? | Overview | Preview 2–4 steps | Build mental map | Step names | Path understood |
| … | What do I do now? | Relevant UI | One action | Explain intent | Cursor/ zoom | State changes |
| … | Why did that happen? | Result | Pause | Interpret response | Highlight result | Causal link |
| … | How do I know it worked? | Verification | Run/test | Define success | Success cue | Observable proof |

---

<a id="page-10"></a>

<!-- Source page 10 -->

| Time | Job / learner question | Screen state | Visual action | Narration purpose | Signal | Proof / checkpoint |
| --- | --- | --- | --- | --- | --- | --- |
| … | What if mine fails? | Error state | Reproduce issue | Teach diagnostic | Error highlight | Repair succeeds |
| final | Can I do this again? | Summary | Minimal recap | Generalize | Checklist | Transfer prompt |

Script syntax

A production-friendly script should separate speech from screen choreography:

VISUAL: Open wrangler.toml . Highlight the environment block. NARRATION: “The code stays identical between environments. Only the binding changes.” ACTION: Change API_HOST . PAUSE: 1.5 s on changed value. NARRATION: “That separation is what lets us promote the same artifact rather than rebuilding it for production.” CHECK: Deploy staging and show request result.

This prevents the common production failure where the editor must infer what the screen should be doing from prose written only for the voice actor.

Annotated short example: “Configure a staging environment”

0:00–0:08 — outcome. Show staging and production returning different hostnames from the same code revision. “We’re going to deploy one build twice, with configuration deciding which backend it calls.”

0:08–0:20 — risk. Briefly show a hard-coded production URL. “If this value lives in source code, changing environment means changing the artifact.”

0:20–0:35 — map. “We’ll create the staging binding, deploy it, then verify which backend answered.”

0:35–1:20 — action scene. Navigate to environment configuration. Avoid explaining unrelated settings. Highlight only the binding field.

1:20–1:40 — interpretation. Freeze. “The important distinction is that this value belongs to the deployment environment, not to the application logic.”

1:40–2:15 — deployment. Run the command. Cut most network latency but retain the final deployment result.

2:15–2:40 — proof. Send request. Highlight returned environment identifier. “That response is our proof that the staging binding was injected.”

---

<a id="page-11"></a>

<!-- Source page 11 -->

2:40–3:10 — failure. Show the common “binding undefined” symptom. “If you see this, first verify that you deployed the named environment rather than the default one.”

3:10–3:25 — transfer. “Now create production yourself using the same artifact and a different binding.”

The design uses task previewing, action–response coupling, signaling, coherence, observable verification and a transfer prompt, all supported to varying degrees by software-training studies and broader multimedia-learning research. [26]

Annotated longer developer example: “Build authentication middleware”

0:00–0:30 — visible end state. Show an authenticated request succeeding and an unauthenticated request returning 401 .

0:30–2:00 — architecture. Static diagram: request → middleware → token verification → handler. Introduce only the entities required for the first implementation. Pre-training on key components is supported when novices face complex material. [27]

2:00–7:00 — minimal vertical slice. Implement the smallest version that distinguishes “token exists” from “token missing.” Run it.

7:00–9:00 — explain. Stop typing. Trace one request through the code. Ask the viewer to predict which branch executes before revealing the result.

9:00–15:00 — real verification. Add signature validation. Show the test first, then implementation.

15:00–18:00 — deliberate failure. Use an expired token. Inspect the error. Distinguish authentication failure from transport failure.

18:00–25:00 — refactor. Separate token parsing from authorization. Explain why the new structure makes policy extensible.

25:00–30:00 — transfer challenge. “Add a role check so /admin accepts only users with the admin claim.” Provide a pause/chapter boundary before the solution.

This “worked example → prediction → variation” approach aligns with evidence on worked examples, self- explanation and active video learning better than a continuous 30-minute code-along. [28]

## Production, accessibility, evaluation and tradeoffs

Production quality matters most when it improves legibility, audio intelligibility, navigation or credibility. Guo et al. actually found that informal presentations could outperform expensive studio-style presentations on engagement; their findings argue against equating production budget with instructional value. [29]

---

<a id="page-12"></a>

<!-- Source page 12 -->

For software tutorials, pre-production has much higher leverage than cinematic polish because errors in structure become expensive once screen recording, narration and code states are synchronized. The software-video literature explicitly treats title/findability, task preview, demonstration structure, learner control and review as design concerns rather than post-production cosmetics. [30]

A practical production and evaluation checklist is:

- Intent: one explicit audience; one primary JTBD; starting state defined; observable end state defined.
- Format: tutorial/how-to/demo/onboarding/explanation chosen deliberately rather than mixed accidentally.
- Scope: every scene supports the primary job; tangents are cut or linked separately.
- Preview: viewer sees the result and route early.
- Scene design: each scene has one micro-goal, one relevant action sequence and a visible state change.
- Narration: explains intent, causality, constraints and interpretation rather than merely reading UI labels.
- Choreography: narration and action are synchronized; pointer is deliberate; unnecessary motion is removed.
- Signaling: highlights, zooms or annotations identify essential information without becoming decoration.
- Pacing: latency is edited; cognitive pauses remain; chapters or pause points exist for complex material.
- Examples: realistic data and states; at least one representative failure when diagnostic knowledge matters.
- Developer content: code is runnable; dependencies and versions are explicit; intermediate checkpoints work independently.
- Transfer: viewer must eventually predict, modify, reproduce or solve rather than only watch.
- Accessibility: accurate captions; essential visual information spoken or described; transcript supplied where practical; keyboard-accessible player and navigation.
- QA: fresh machine/account/environment test; no hidden setup; no credentials or personal data visible.
- Measurement: task completion, errors, assistance, time, transfer and retention are measured separately from video views and completion.
- Maintenance: UI/version/date identified; source or sample project versioned; stale videos detectable and replaceable.

Accessibility should enter during scripting rather than being bolted on afterward. W3C specifically recommends planning captions, transcripts and visual descriptions from the start because integrated description is easier to produce when it is part of the main script. [31]

Measure the job, not the video

ISO defines usability in terms of effectiveness, efficiency and satisfaction in a specified context of use. For a tutorial, that gives a much stronger evaluation model than views or likes: Did the target user accomplish the target job, how efficiently, with what errors, and with what experience? [32]

---

<a id="page-13"></a>

<!-- Source page 13 -->

A useful evaluation ladder is:

| Level | Question | Metric |
| --- | --- | --- |
| Discovery | Did the right audience find it? | Search CTR, qualified starts |
| Engagement | Did they remain long enough to encounter instruction? | Chapter reach, abandonment |
| Guided success | Can they complete the task while using it? | Completion rate, errors, help requests |
| Independent success | Can they repeat the task without it? | Unassisted completion, time, errors |
| Transfer | Can they solve a variation? | Novel-task completion |
| Retention | Can they still do it later? | Delayed task/recall |
| Product outcome | Did it improve the real user journey? | Activation, support deflection, successful deployment, etc. |

The HEART framework provides a useful complementary distinction between happiness, engagement, adoption, retention and task success and explicitly maps goals to signals and metrics. Crucially, it does not treat engagement as synonymous with task success. [33]

For qualitative evaluation, observe where users pause, rewind, scrub, misclick, misinterpret system feedback or leave the video to search elsewhere. For quantitative usability work, success rate, time on task, errors and satisfaction are conventional measures, but time-on-task should be collected carefully because open-ended product analytics can be contaminated by interruptions and ambiguous start/end points. [34]

Delayed measurement matters when the goal is learning rather than immediate task support. Retrieval- practice studies with video have found advantages on delayed recall even when repeated studying can look better immediately, and software-training studies have explicitly measured retention after delays. [35]

The important tradeoffs

Shorter vs complete. Short video improves findability and often engagement, but arbitrary truncation can destroy the mental model. Prefer modular completeness: several self-contained chapters rather than a single rushed clip. [36]

Perfect path vs realistic errors. Perfect demonstrations reduce extraneous complexity; error recovery improves diagnostic transfer. Use the perfect path first, then one or two errors with high probability or high consequence.

Narration vs on-screen text. Narration frees visual space, but captions are essential for accessibility and valuable in many environments. Keep instructional labels brief and provide selectable captions rather than duplicating paragraphs on screen. [37]

---

<a id="page-14"></a>

<!-- Source page 14 -->

Code-along vs worked example. Code-alongs feel active but can degenerate into copying. Worked examples reduce novice load; predictions, completion tasks and modifications convert observation into active learning. [38]

Presenter personality vs screen space. Human presence can help affect and retention, but not necessarily transfer. Use the presenter when social presence or conceptual explanation adds value; give the full screen to dense procedural work. [39]

Polish vs maintainability. Highly composited videos are expensive to update when interfaces change. For rapidly evolving developer products, a clean screencast, modular chapters, separate diagrams and versioned sample code are often more sustainable than elaborate motion graphics. This is a production heuristic derived from the maintenance characteristics of software instruction rather than a settled empirical result.

The resulting design philosophy is simple: a software tutorial is successful when the learner can make progress in the product, understand the consequential state changes, recover from likely deviations and eventually operate without the video. Watch time is useful evidence that the tutorial had an opportunity to teach; it is not the outcome being optimized. [40]

- References 1: [Eight guidelines for the design of instructional videos for software training](https://research.utwente.nl/en/publications/eight-guidelines-for-the-design-of-instructional-videos-for-softw/?utm_source=chatgpt.com)
- References 2, 13, 16: [Multimedia Design for Learning: An Overview of Reviews With Meta-Meta-Analysis](https://journals.sagepub.com/doi/10.3102/00346543211052329?utm_source=chatgpt.com)
- References 3, 24, 29, 40: [How Video Production Affects Student Engagement:](https://juhokim.com/files/LAS2014-Engagement.pdf?utm_source=chatgpt.com)
- References 4: [Active learning strategies in video learning: A meta-analysis](https://www.sciencedirect.com/science/article/pii/S1747938X25000454?utm_source=chatgpt.com)
- References 5: [Know Your Customers’ “Jobs to Be Done”](https://hbr.org/2016/09/know-your-customers-jobs-to-be-done?utm_source=chatgpt.com)
- References 6: [Applying Diátaxis - Diátaxis](https://www.diataxis.fr/application/?utm_source=chatgpt.com)
- References 7: [Onboarding Tutorials vs. Contextual Help - NN/G](https://www.nngroup.com/articles/onboarding-tutorials/?lm=cloud-storage&pt=article&utm_source=chatgpt.com)
- References 8, 23, 38: [The Effects of Worked-Out Example and Metacognitive Scaffolding on Problem-Solving Programming](https://journals.sagepub.com/doi/10.1177/07356331231174454?utm_source=chatgpt.com)
- References 9: [Applied Theory](https://ris.utwente.nl/ws/portalfiles/portal/6827789/s4.pdf?utm_source=chatgpt.com)

---

<a id="page-15"></a>

<!-- Source page 15 -->

- References 10, 12, 14: [Principles for Reducing Extraneous Processing in Multimedia Learning: Coherence, Signaling, Redundancy, Spatial Contiguity, and Temporal Contiguity Principles](https://www.cambridge.org/core/books/abs/cambridge-handbook-of-multimedia-learning/principles-for-reducing-extraneous-processing-in-multimedia-learning-coherence-signaling-redundancy-spatial-contiguity-and-temporal-contiguity-principles/CD5B7AE1279A9AB81F8EEBB53DBEC86E?utm_source=chatgpt.com)
- References 11: [A comparison of paper-based and video tutorials for software learning](https://www.sciencedirect.com/science/article/pii/S0360131514001353?utm_source=chatgpt.com)
- References 15: [Web Content Accessibility Guidelines (WCAG) 2.2](https://www.w3.org/TR/2023/CR-WCAG22-20230124/?utm_source=chatgpt.com)
- References 17: [Multimedia Learning](https://www.cambridge.org/core/books/multimedia-learning/7A62F072A71289E1E262980CB026A3F9/listing?utm_source=chatgpt.com)
- References 18: [How Video Production Affects Student Engagement](https://doczz.net/doc/731922/how-video-production-affects-student-engagement?utm_source=chatgpt.com)
- References 19, 39: [The instructor presence effect and its moderators in instructional video: A series of meta-analyses](https://www.sciencedirect.com/science/article/pii/S1747938X2300057X?utm_source=chatgpt.com)
- References 20: [Improving instructional video design: a systematic review](https://research.monash.edu/en/publications/improving-instructional-video-design-a-systematic-review/?utm_source=chatgpt.com)
- References 21: [Transcripts | Web Accessibility Initiative (WAI) | W3C](https://www.w3.org/WAI/media/av/transcripts/?utm_source=chatgpt.com)
- References 22: [Summary of Technical Writing Two | Google for Developers](https://developers.google.com/tech-writing/course-summaries/two?utm_source=chatgpt.com)
- References 25: [Progressive Disclosure - NN/G](https://www.nngroup.com/articles/progressive-disclosure/?trk=article-ssr-frontend-pulse_little-text-block&utm_source=chatgpt.com)
- References 26, 30: [Eleven Guidelines for the Design of Instructional Videos for Software Training](https://research.utwente.nl/en/publications/eleven-guidelines-for-the-design-of-instructional-videos-for-soft/?utm_source=chatgpt.com)
- References 27: [Principles for Managing Essential Processing in Multimedia Learning : Segmenting, Pretraining, and Modality Principles](https://www.cambridge.org/core/books/abs/cambridge-handbook-of-multimedia-learning/principles-for-managing-essential-processing-in-multimedia-learning-segmenting-pretraining-and-modality-principles/4110A2275F6DCD02DAB1F8B37BA7E5CE?utm_source=chatgpt.com)
- References 28: [Effects of Worked Examples with Explanation Types and Learner Motivation on Cognitive Load and Programming Problem-Solving Performance.](https://eric.ed.gov/?id=EJ1476162&utm_source=chatgpt.com)
- References 31: [Planning Audio and Video Media | Web Accessibility Initiative (WAI) | W3C](https://www.w3.org/WAI/media/av/planning/?utm_source=chatgpt.com)
- References 32: [ISO 9241-11:2018 - Ergonomics of human-system interaction — Part 11: Usability: Definitions and concepts](https://www.iso.org/standard/63500.html?utm_source=chatgpt.com)

---

<a id="page-16"></a>

<!-- Source page 16 -->

- References 33: [Measuring the User Experience on a Large Scale: User-Centered Metrics for Web Applications](https://research.google/pubs/measuring-the-user-experience-on-a-large-scale-user-centered-metrics-for-web-applications/?utm_source=chatgpt.com)
- References 34: [Usability 101: Introduction to Usability - NN/G](https://www.nngroup.com/articles/usability-101-introduction-to-usability/?utm_source=chatgpt.com)
- References 35: [Observing the Testing Effect using Coursera Video-Recorded Lectures: A Preliminary Study](https://pmc.ncbi.nlm.nih.gov/articles/PMC4731506/?utm_source=chatgpt.com)
- References 36: [How video production affects student engagement: An empirical study of MOOC videos](https://www.researchgate.net/publication/262393281_How_video_production_affects_student_engagement_An_empirical_study_of_MOOC_videos?utm_source=chatgpt.com)
- References 37: [Understanding Success Criterion 1.2.2: Captions (Prerecorded) | WAI | W3C](https://www.w3.org/WAI/WCAG22/Understanding/captions-prerecorded?utm_source=chatgpt.com)
