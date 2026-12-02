# Frameworks Reference

Educational guide to all brainstorming, analysis, and decision-making frameworks used in this skill.

## Table of Contents

1. [Problem Analysis Frameworks](#problem-analysis-frameworks)
   - [5W1H](#5w1h-who-what-when-where-why-how)
   - [JTBD (Jobs To Be Done)](#jtbd-jobs-to-be-done)
   - [HMW (How Might We)](#hmw-how-might-we)
   - [5 Whys](#5-whys-root-cause-analysis)
   - [Fishbone (Ishikawa)](#fishbone-ishikawa-diagram)
2. [Ideation Frameworks](#ideation-frameworks)
   - [SCAMPER](#scamper)
   - [Six Thinking Hats](#six-thinking-hats-de-bono)
   - [Brainstorming Rules](#brainstorming-rules-osborn)
   - [Brainwriting](#brainwriting)
   - [Crazy 8s](#crazy-8s)
3. [Evaluation Frameworks](#evaluation-frameworks)
   - [Impact/Effort Matrix](#impacteffort-matrix)
   - [Force Field Analysis](#force-field-analysis-tug-of-war)
   - [Two-Way Door / One-Way Door](#two-way-door--one-way-door)
   - [Now/Next/Later](#nownextlater)
4. [Execution Frameworks](#execution-frameworks)
   - [Phased Decomposition](#phased-decomposition)
   - [Tier-Based Testing](#tier-based-testing)
   - [Decision Gates](#decision-gates)
   - [ADR (Architecture Decision Records)](#adr-architecture-decision-records)
5. [Creative Enhancement (Thinkertoys)](#creative-enhancement-thinkertoys)
   - [Slice & Dice](#slice--dice-attribute-listing)
   - [Cherry Split](#cherry-split-fractionation)
   - [Disney Method](#disney-method-dreamerrealistcritic)
   - [Murder Board](#murder-board)

---

## Problem Analysis Frameworks

### 5W1H (Who, What, When, Where, Why, How)

**Purpose:** Frame problems completely before solving them.

**The Framework:**
| Question | What It Uncovers |
|----------|------------------|
| **Who** | Who is affected? Who causes it? Who should solve it? |
| **What** | What is happening? What's the observable symptom? |
| **When** | When does it occur? Frequency? Duration? |
| **Where** | Where does it happen? Physical/digital location? |
| **Why** | Why does it matter? Business impact? |
| **How** | How does it work today? Current process? |

**Example:**
```
Problem: "Users don't complete onboarding"

Who:    New users (first 7 days), especially mobile users
What:   65% drop-off before completing setup
When:   Occurs at email verification step (step 3 of 5)
Where:  Mobile app (iOS worse than Android)
Why:    Blocks feature discovery, reduces activation, impacts revenue
How:    Current flow: signup → profile → email verify → preferences → done
```

**When to Use:** At the start of any problem analysis to ensure you understand the full context before jumping to solutions.

**Analogy:** Like a journalist gathering facts before writing a story—you need the complete picture first.

---

### JTBD (Jobs To Be Done)

**Purpose:** Understand what users are really trying to accomplish, not just what they say they want.

**The Framework:**
```
When I'm in [SITUATION], I want to [MOTIVATION], so I can [OUTCOME].
```

**Core Insight:** People don't buy products; they "hire" them to do jobs. A user doesn't want a drill—they want a hole. They don't want a hole—they want to hang a picture. They don't want to hang a picture—they want their home to feel personal.

**Example:**
```
Surface level: "I want better onboarding"
JTBD reframe: "When I'm a new user exploring an unfamiliar app,
              I want to quickly understand what value I'll get,
              so I can decide if this tool is worth my time."
```

**Levels of Jobs:**
- **Functional:** The practical task (hang a picture)
- **Emotional:** How they want to feel (proud of my home)
- **Social:** How they want to be perceived (good taste)

**When to Use:** When reframing user requests to understand underlying motivation. Especially useful when users propose solutions instead of describing problems.

**Analogy:** Like asking "why do you need a ladder?" instead of just selling them a ladder. Maybe they need to change a lightbulb—and a longer pole might be safer.

---

### HMW (How Might We)

**Purpose:** Convert problem statements into optimistic, actionable brainstorming prompts.

**The Framework:**
```
"How might we [desired outcome] without [constraint/negative]?"
```

**Rules:**
- Start with "How might we..." (not "How can we..." which implies a single answer)
- Make it specific enough to be actionable
- Make it broad enough to allow multiple solutions
- Include constraints to focus ideation

**Example Transformation:**
```
Problem:   "Users drop off at email verification"
Too broad: "How might we improve onboarding?"
Too narrow: "How might we send better verification emails?"
Just right: "How might we confirm user identity without interrupting their flow?"
```

**HMW Variations:**
```
Standard:     "How might we reduce onboarding friction?"
Amplify good: "How might we make onboarding so valuable users want more?"
Remove bad:   "How might we eliminate steps users skip anyway?"
Opposite:     "How might we make NOT onboarding acceptable?"
Analogy:      "How might we onboard like a video game tutorial?"
```

**When to Use:** After problem analysis (5W1H, JTBD) but before ideation (SCAMPER, brainstorming). It's the bridge from "what's wrong" to "let's fix it."

**Analogy:** Like framing a photo—it doesn't create the image, but it focuses attention on what matters.

---

### 5 Whys (Root Cause Analysis)

**Purpose:** Dig past symptoms to find the actual root cause of a problem.

**The Framework:**
Ask "Why?" five times (or until you reach a root cause you can actually fix).

**Example:**
```
Problem: Mobile onboarding completion is 65%

Why 1: Why is completion low?
→ Users drop off at email verification step

Why 2: Why do they drop off at email verification?
→ They don't understand why email is needed

Why 3: Why don't they understand?
→ The purpose isn't clearly communicated

Why 4: Why isn't it communicated clearly?
→ No UX review process exists; team prioritizes speed

Why 5: Why does the team prioritize speed over clarity?
→ Success metrics reward feature velocity, not user success

Root cause: Incentive structure rewards shipping over quality
```

**Depth Levels:**
| Level | Type | Example | Fix Type |
|-------|------|---------|----------|
| 1 | Symptom | Low completion | Optimize |
| 2 | Pattern | Drop-off at step 3 | Redesign step |
| 3 | Structure | Poor communication | Add process |
| 4 | System | No review process | Change workflow |
| 5 | Incentive | Wrong metrics | Change culture |

**Common Mistakes:**
- Stopping too early (fixing symptoms, not causes)
- Going too deep (can't actually change incentives)
- Single branch (problems often have multiple causes)

**When to Use:** When you suspect the stated problem is actually a symptom of something deeper. Essential before committing significant resources.

**Analogy:** Like a doctor asking "where does it hurt?" vs. "what's causing the pain?" Treating symptoms (painkillers) vs. treating causes (surgery) have very different outcomes.

---

### Fishbone (Ishikawa) Diagram

**Purpose:** Systematically categorize potential causes of a problem.

**The Framework:**
```
                    ┌─── People ───┐
                    │              │
        ┌─── Process ───┐    ┌─── Tools ───┐
        │               │    │             │
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━▶ PROBLEM
        │               │    │             │
        └─── Environment ─┘  └─── Policy ───┘
                    │              │
                    └─── Materials ─┘
```

**Standard Categories (6Ms for Manufacturing):**
- **Man** (People): Skills, training, motivation, communication
- **Machine** (Tools): Equipment, software, technology
- **Method** (Process): Procedures, workflows, standards
- **Material**: Inputs, data quality, dependencies
- **Measurement**: Metrics, monitoring, feedback
- **Mother Nature** (Environment): External factors, market conditions

**Tech/Product Categories:**
- **People**: Team skills, user behavior, stakeholder alignment
- **Process**: Workflows, approvals, handoffs
- **Technology**: Architecture, infrastructure, integrations
- **Data**: Quality, availability, accuracy
- **Environment**: Market, competition, regulations

**When to Use:** When a problem has multiple potential causes and you need to systematically explore all categories. Great for team workshops.

**Analogy:** Like organizing a crime investigation board—grouping evidence by category helps you see patterns you'd miss looking at individual clues.

---

## Ideation Frameworks

### SCAMPER

**Purpose:** Generate variations and improvements on existing ideas/solutions.

**The Framework:**
| Letter | Technique | Prompt |
|--------|-----------|--------|
| **S** | Substitute | What can we replace? Different material, person, process? |
| **C** | Combine | What can we merge? Combine features, steps, purposes? |
| **A** | Adapt | What can we copy from elsewhere? Different industry, product? |
| **M** | Modify | What can we change? Size, shape, color, frequency? |
| **P** | Put to other use | What else could this do? Different context, user, purpose? |
| **E** | Eliminate | What can we remove? Simplify, reduce, cut? |
| **R** | Reverse | What if we flip it? Opposite order, direction, logic? |

**Example: Improving Email Verification**
```
Substitute:  Replace email with phone number or social login
Combine:     Verify email AND set preferences in same step
Adapt:       Copy Slack's "magic link" passwordless approach
Modify:      Make verification optional (grace period)
Put to use:  Use verification to also personalize content
Eliminate:   Remove verification entirely (verify later)
Reverse:     Let users use app first, verify to unlock features
```

**When to Use:** When you have an existing solution and need variations. Not for completely new ideas—SCAMPER works best when you have something to modify.

**Analogy:** Like a chef's technique for creating new dishes—take something that works and systematically vary each ingredient/method.

---

### Six Thinking Hats (de Bono)

**Purpose:** Explore ideas from multiple perspectives without unproductive debate.

**The Framework:**
| Hat | Color | Perspective | Questions |
|-----|-------|-------------|-----------|
| ⚪ | White | Facts | What data do we have? What's missing? |
| ❤️ | Red | Emotions | What's my gut reaction? How do users feel? |
| ⚫ | Black | Risks | What could go wrong? What are the dangers? |
| 💛 | Yellow | Benefits | What's the value? Best case scenario? |
| 💚 | Green | Creativity | What alternatives exist? What's unconventional? |
| 🔵 | Blue | Process | Where are we? What's next? |

**How It Works:**
Everyone wears the same hat at the same time. No arguing—just contribute from that perspective.

```
Idea: "Skip email verification, use app immediately"

⚪ White (Facts):
   - 35% of users never verify email
   - Verified users have 2x retention
   - Competitors allow immediate access

❤️ Red (Emotions):
   - Users feel frustrated by friction
   - Team nervous about fraud risk
   - Feels modern and user-friendly

⚫ Black (Risks):
   - Can't recover accounts without email
   - Spam/bot accounts increase
   - Compliance may require verification

💛 Yellow (Benefits):
   - Higher completion rate
   - Faster time-to-value
   - Competitive advantage

💚 Green (Creativity):
   - Verify later via in-app prompt
   - Gamify: "Complete profile for bonus"
   - Progressive verification (features unlock)

🔵 Blue (Process):
   - Need data on fraud risk
   - Test with 10% of users
   - Decision in 2 weeks
```

**When to Use:** In group sessions when you want balanced evaluation. Prevents dominant personalities from steering and ensures risks/benefits both get airtime.

**Analogy:** Like actors playing roles—everyone gets to be the optimist, the critic, and the dreamer without it being "their" position.

---

### Brainstorming Rules (Osborn)

**Purpose:** Maximize idea quantity and quality in group ideation.

**The Four Rules:**
1. **Defer judgment** - No criticism during ideation. "Yes, and..." not "Yes, but..."
2. **Go for quantity** - More ideas = more chances for good ones. Aim for 100, not 10.
3. **Welcome wild ideas** - Crazy ideas can spark practical ones. No idea is too weird.
4. **Build on others' ideas** - Combine and improve. "What if we also..." "Building on that..."

**Facilitation Tips:**
```
DO:
✓ Set a timer (constraints boost creativity)
✓ Capture everything visibly (whiteboard, sticky notes)
✓ Encourage "+1" and "and also..." contributions
✓ Save evaluation for later (separate session)

DON'T:
✗ Allow "that won't work" or "we tried that"
✗ Let one person dominate
✗ Discuss feasibility during ideation
✗ Stop when ideas slow down (push through the dip)
```

**Quantity Targets:**
| Session Length | Target Ideas |
|----------------|--------------|
| 15 minutes | 30-50 |
| 30 minutes | 60-100 |
| 60 minutes | 100-150 |

**When to Use:** At the start of any ideation session. These rules should be stated explicitly before beginning.

**Analogy:** Like improv comedy rules—"yes, and..." keeps the scene going; "no, but..." kills it.

---

### Brainwriting

**Purpose:** Generate ideas in parallel without social pressure or dominant voices.

**The Framework:**
1. Everyone writes 3 ideas on paper (3 minutes)
2. Pass paper to the right
3. Read others' ideas, add 3 more building on them (3 minutes)
4. Repeat until papers return to original author
5. Collect all ideas, review as group

**Variations:**
- **6-3-5 Method**: 6 people, 3 ideas each, 5 rounds = 108 ideas in 30 minutes
- **Digital**: Use shared doc with sections per person
- **Async**: Collect ideas over 24 hours, then synthesize

**Advantages over Verbal Brainstorming:**
| Verbal | Brainwriting |
|--------|--------------|
| Loud voices dominate | Equal participation |
| One idea at a time | Parallel generation |
| Social pressure to conform | Private ideation |
| Anchoring on first ideas | Fresh perspectives each round |

**When to Use:** When you have mixed personalities (introverts/extroverts), remote teams, or want higher idea volume.

**Analogy:** Like a writer's room where everyone drafts separately, then shares—you get unique perspectives before groupthink sets in.

---

### Crazy 8s

**Purpose:** Rapid idea generation through time pressure.

**The Framework:**
1. Fold paper into 8 sections
2. Set timer for 8 minutes
3. Sketch/write one idea per section (1 minute each)
4. No pausing, no erasing—keep moving
5. Share and discuss best ideas

**Why It Works:**
- Time pressure bypasses self-censorship
- Physical constraint (small boxes) forces simplicity
- Multiple ideas prevent attachment to first one
- Visual format enables quick sharing

**Tips:**
```
- Don't aim for perfection—aim for variety
- Words, sketches, diagrams all valid
- If stuck, vary one element of previous idea
- Ugly drawings are fine—clarity matters
```

**When to Use:** Early exploration when you need volume over quality. Great warm-up exercise before deeper ideation.

**Analogy:** Like speed dating for ideas—you meet many quickly, then decide who deserves more time.

---

## Evaluation Frameworks

### Impact/Effort Matrix

**Purpose:** Prioritize ideas by their return on investment.

**The Framework:**
```
        HIGH IMPACT
             │
    Big      │      Quick
    Bets     │      Wins ⭐
             │
─────────────┼─────────────
             │
    Avoid    │      Fill
    ❌       │      (if time)
             │
        LOW IMPACT
             
    HIGH EFFORT ←──→ LOW EFFORT
```

**Quadrant Definitions:**
| Quadrant | Impact | Effort | Decision |
|----------|--------|--------|----------|
| Quick Wins | High | Low | Do first |
| Big Bets | High | High | Plan carefully |
| Fill | Low | Low | Do if capacity |
| Avoid | Low | High | Don't do |

**Scoring Guide:**
```
Impact (1-10):
  1-3: Marginal improvement
  4-6: Noticeable improvement
  7-8: Significant improvement
  9-10: Transformative

Effort (1-10):
  1-2: Hours
  3-4: Days
  5-6: Weeks
  7-8: Months
  9-10: Quarters/blocked
```

**When to Use:** After ideation to prioritize what to pursue. Essential before committing resources.

**Analogy:** Like a financial portfolio—you want some quick wins (dividends) and some big bets (growth stocks), but avoid high-cost low-return investments.

---

### Force Field Analysis (Tug-of-War)

**Purpose:** Understand forces helping and hindering success.

**The Framework:**
```
DRIVING FORCES (+)          RESTRAINING FORCES (-)
────────────────────────────────────────────────────
User demand         →  ←    Technical debt
Revenue potential   →  ←    Team capacity
Competitive pressure→  ←    Regulatory risk
Leadership support  →  ←    Integration complexity
────────────────────────────────────────────────────
                  GOAL
```

**Process:**
1. Define the goal/change
2. List all driving forces (pushing toward success)
3. List all restraining forces (pushing against success)
4. Rate strength of each (1-5)
5. Identify which forces can be strengthened/weakened
6. Plan actions to shift the balance

**Strategy:**
```
To increase chance of success:
1. STRENGTHEN driving forces (add new ones, amplify existing)
2. WEAKEN restraining forces (remove blockers, mitigate risks)
3. CONVERT neutral parties to supporters

Often easier to reduce restraining forces than increase driving forces.
```

**When to Use:** When evaluating feasibility of initiatives, especially those requiring organizational change.

**Analogy:** Like analyzing a football play—you need to understand both offensive (driving) and defensive (restraining) forces to predict the outcome.

---

### Two-Way Door / One-Way Door

**Purpose:** Calibrate decision-making effort to decision reversibility.

**The Framework (from Amazon):**

| Type | Reversibility | Decision Speed | Examples |
|------|---------------|----------------|----------|
| **Two-Way Door** | Easy to undo | Fast, delegate | Feature flags, A/B tests, pricing experiments |
| **One-Way Door** | Hard/impossible to undo | Slow, careful | Architecture changes, hiring, public commitments |

**Decision Process:**
```
Two-Way Door (Type 2):
- Make quickly with available information
- Delegate to capable individuals/teams
- Learn by doing, iterate
- "Disagree and commit" is fine

One-Way Door (Type 1):
- Require thorough analysis
- Escalate to senior decision-makers
- Seek diverse input
- Don't rush—cost of being wrong is high
```

**Common Mistake:**
Treating two-way doors as one-way doors (analysis paralysis on reversible decisions).

**When to Use:** When deciding how much rigor to apply to a decision. Quick heuristic to avoid over/under-investing in decision-making.

**Analogy:** Like deciding what to wear—choosing a shirt is two-way (change later), but a tattoo is one-way (permanent).

---

### Now/Next/Later

**Purpose:** Time-horizon prioritization without false precision.

**The Framework:**
| Horizon | Timeframe | Criteria | Commitment |
|---------|-----------|----------|------------|
| **Now** | This sprint/week | Urgent AND important | Committed |
| **Next** | Next 2-4 weeks | Important, planned | Tentative |
| **Later** | Backlog | Good ideas, not urgent | Flexible |

**Rules:**
```
NOW:
- Limited slots (2-3 items max)
- Clear definition of done
- Resources allocated

NEXT:
- Prepared and refined
- Dependencies identified
- Ready when Now completes

LATER:
- Captured, not forgotten
- Reviewed periodically
- May never happen (and that's okay)
```

**Benefits:**
- Avoids false precision of numbered priorities
- Acknowledges uncertainty increases with time
- Creates natural staging for work
- Reduces re-prioritization overhead

**When to Use:** For roadmap discussions, sprint planning, personal task management. Anywhere you need to prioritize without over-committing.

**Analogy:** Like packing for a trip—some things go in your carry-on (Now), some in checked luggage (Next), some stay home (Later).

---

## Execution Frameworks

### Phased Decomposition

**Purpose:** Break large initiatives into manageable, measurable chunks.

**The Framework:**
```
PHASE 1 (Quick Wins): 1-2 weeks
├── Segment A: Low risk, validates direction
├── Segment B: Builds on A
└── Gate: [Metric threshold] → GO/PAUSE/NO-GO

PHASE 2 (Core): 2-4 weeks
├── Segment C: Main value delivery
├── Segment D: Requires C success
└── Gate: [Metric threshold] → GO/PAUSE/NO-GO

PHASE 3 (Optional): 4+ weeks
├── Segment E: Enhanced capability
└── Gate: Only if Phase 2 ROI justifies
```

**Segment Definition:**
Each segment needs:
- **Effort estimate** (days/weeks)
- **Cost estimate** (capital/resources)
- **Risk estimate** (% likelihood of failure)
- **Impact estimate** (value if succeeds)
- **Prerequisites** (what must succeed first)
- **Unlocks** (what this enables)

**Sequencing Strategies:**
| Strategy | Approach | When to Use |
|----------|----------|-------------|
| Low-Risk First | Quick wins build momentum | Team needs confidence |
| High-Risk First | Fail fast, learn early | Uncertain feasibility |
| Dependency-Driven | Critical path first | Complex interdependencies |

**When to Use:** For any initiative estimated at more than 2 weeks of effort.

**Analogy:** Like climbing a mountain in stages—base camp, then higher camps, with decision points at each about whether to continue.

---

### Tier-Based Testing

**Purpose:** Match validation effort to decision stakes.

**The Framework:**
| Tier | Duration | Cost | Confidence | Methods |
|------|----------|------|------------|---------|
| **1** | Hours | <$2K | 60-70% | Analytics review, 5 user interviews, existing data |
| **2** | Days | $2-10K | 75-85% | Prototype testing, 50+ survey, limited A/B (10%, 1 week) |
| **3** | Weeks | $10-100K | 85-95% | Full A/B test (25%+), cohort analysis, multi-variant |
| **4** | Months | >$100K | 95%+ | Long-term monitoring, large-scale measurement |

**Tier Selection Logic:**
```
If assumption is wrong, what's the cost?
├── Low cost (<$10K waste) → Tier 1 sufficient
├── Medium cost ($10-100K) → Tier 2 required
├── High cost ($100K+) → Tier 3 required
└── Critical (company risk) → Tier 4 required
```

**Example Application:**
```
Assumption: "Users want to skip email verification"

Tier 1 (4 hours): Review existing skip rate data, interview 5 users
Result: 60% confidence users would use skip option

Tier 2 (3 days): Build mockup, test with 20 users
Result: 80% said they'd prefer to skip

Tier 3 (2 weeks): A/B test with 10% of users
Result: 92% confidence skip improves completion

Decision: Proceed with full rollout
```

**When to Use:** Before committing significant resources to any initiative based on assumptions.

**Analogy:** Like a doctor ordering tests—a simple blood test before an MRI before exploratory surgery. Match the diagnostic effort to the treatment stakes.

---

### Decision Gates

**Purpose:** Create explicit checkpoints with clear criteria for continuing or pivoting.

**The Framework:**
```
GATE STRUCTURE:
┌─────────────────────────────────────────────┐
│ Gate N: [Name]                              │
│ Timing: [When evaluated]                    │
│ Metric: [What's measured]                   │
│ ✅ GO:     [threshold] → [action]           │
│ ⏳ PAUSE:  [threshold] → [action]           │
│ ❌ NO-GO:  [threshold] → [action]           │
│ Owner: [Who decides]                        │
│ Escalation: [If unclear]                    │
└─────────────────────────────────────────────┘
```

**Example Gates:**
```
Gate 1 (Day 1): Is feature being used?
  Metric: Click rate on new element
  ✅ GO: >60% → Continue monitoring
  ⏳ PAUSE: 40-60% → Investigate UX
  ❌ NO-GO: <40% → Disable, redesign

Gate 2 (Week 1): Any negative effects?
  Metric: Session duration, support tickets
  ✅ GO: Stable/improving → Proceed to Phase 2
  ❌ NO-GO: Degraded → Rollback immediately

Gate 3 (Week 2): Target metric improving?
  Metric: Primary KPI (e.g., activation rate)
  ✅ GO: +15% → Expand rollout
  ⏳ PAUSE: +5-15% → Debug, extend test
  ❌ NO-GO: <5% or negative → Pivot
```

**Gate Design Principles:**
1. Define BEFORE starting (not after seeing results)
2. Use objective, measurable criteria
3. Include all three outcomes (GO/PAUSE/NO-GO)
4. Assign clear decision owner
5. Set escalation path for ambiguous results

**When to Use:** At every phase transition. No phase should start without knowing how you'll decide if it worked.

**Analogy:** Like a pilot's checklist before takeoff—you don't decide in the moment whether to proceed; you defined the criteria in advance.

---

### ADR (Architecture Decision Records)

**Purpose:** Document decisions and their context for future reference.

**The Framework:**
```markdown
# ADR-NNN: [Title]

## Status
Proposed | Accepted | Deprecated | Superseded by ADR-XXX

## Context
What is the issue that we're seeing that motivates this decision?

## Decision
What is the change that we're proposing and/or doing?

## Alternatives Considered
What other options did we evaluate?

### Option A: [Name]
- Pros: ...
- Cons: ...

### Option B: [Name]
- Pros: ...
- Cons: ...

## Consequences
What becomes easier or more difficult because of this change?

### Positive
- ...

### Negative
- ...

### Risks
- ...
```

**Why ADRs Matter:**
```
Without ADRs:
- "Why did we build it this way?" → Nobody remembers
- New team members repeat old mistakes
- Decisions get relitigated endlessly

With ADRs:
- Context preserved for future reference
- Onboarding accelerated
- Decision rationale clear when revisiting
```

**When to Write an ADR:**
- Significant architectural choices
- Technology selections
- Process changes
- Strategic direction shifts
- Any decision that might be questioned later

**When to Use:** Before implementing any significant decision. The discipline of writing clarifies thinking.

**Analogy:** Like a ship's log—you record decisions and conditions so future navigators understand why you chose that route.

---

## Creative Enhancement (Thinkertoys)

These techniques from Michael Michalko's "Thinkertoys" help generate novel solutions.

### Slice & Dice (Attribute Listing)

**Purpose:** Break ideas into attributes, then systematically vary each.

**The Framework:**
1. List all attributes of the idea/product/process
2. For each attribute, list variations
3. Combine variations in new ways

**Attribute Categories:**
- **Descriptive**: Structure, substance, material, color, shape
- **Process**: Steps, stages, inputs, outputs, timing
- **Social**: Roles, responsibilities, relationships
- **Economic**: Cost, price, value, ROI
- **Functional**: Purpose, capability, performance

**Example: Improving Onboarding Email**
```
Attributes:
├── Timing: Immediate → 5 min delay → 1 hour → Next day
├── Sender: System → CEO → Product manager → Another user
├── Format: Plain text → HTML → Video → Interactive
├── Content: Verification → Tutorial → Social proof → Incentive
├── Channel: Email → SMS → Push notification → In-app
└── Length: One sentence → Paragraph → Full page

New combinations:
- Video from CEO sent 5 minutes after signup (personal, not immediate)
- SMS verification with tutorial link (faster, different channel)
- Interactive in-app verification with incentive (gamified)
```

**When to Use:** When you have an existing solution and want to explore variations systematically.

**Analogy:** Like a chef deconstructing a dish into ingredients, then reimagining each element.

---

### Cherry Split (Fractionation)

**Purpose:** Split problems/solutions into parts, solve each independently, then recombine.

**The Framework:**
1. Split the challenge into 2-3 independent parts
2. Generate solutions for each part separately
3. Combine solutions in unexpected ways
4. Test combinations that weren't obvious initially

**Example: "Improve User Retention"**
```
Split into:
├── A: Get users to return (engagement)
├── B: Give users value when they return (utility)
└── C: Make leaving costly (switching cost)

Solutions for A: Notifications, email campaigns, social features
Solutions for B: Better content, personalization, new features
Solutions for C: Data portability (or lack of), network effects, habit formation

Unexpected combinations:
- B + C: Make the VALUE so unique they can't get it elsewhere (not lock-in, but uniqueness)
- A + B: Notify users about personalized value (not generic "come back")
- All three: Social features that create unique value and network effects
```

**When to Use:** When a problem feels too big to solve directly. Split it, solve pieces, recombine.

**Analogy:** Like solving a jigsaw puzzle—easier to complete sections separately, then join them.

---

### Disney Method (Dreamer/Realist/Critic)

**Purpose:** Develop ideas through three distinct thinking modes.

**The Framework:**

| Role | Mindset | Questions |
|------|---------|-----------|
| **Dreamer** | Anything is possible | What if we could...? In an ideal world...? |
| **Realist** | Make it practical | How would we actually build this? What resources? |
| **Critic** | Find the holes | What could go wrong? What are we missing? |

**Process:**
```
PHASE 1 - Dreamer (no constraints):
"Imagine onboarding is so good users PAY for it"
"What if onboarding took 10 seconds?"
"What if there was no onboarding—app just knows you?"

PHASE 2 - Realist (make it buildable):
"We could use progressive profiling over time"
"Social login + LinkedIn data = instant personalization"
"AI analysis of first actions to customize experience"

PHASE 3 - Critic (stress test):
"Privacy concerns with LinkedIn data"
"AI personalization needs training data we don't have"
"Progressive profiling delays value delivery"

Iterate until a robust solution emerges.
```

**Key Rule:** Keep roles separate. Critiquing during dreaming kills creativity; dreaming during critique wastes time.

**When to Use:** When developing ideas beyond the initial concept. Great for taking half-formed ideas to implementation-ready plans.

**Analogy:** Like a film production—writers dream, producers make it practical, test audiences find holes.

---

### Murder Board

**Purpose:** Stress-test ideas through structured criticism before commitment.

**The Framework:**
Assemble a team to find every possible flaw in an idea:

```
MURDER BOARD AGENDA:

1. Presenter explains idea (10 min, no interruptions)

2. Clarifying questions only (5 min)
   - No criticism yet
   - Just ensure understanding

3. Attack phase (20 min)
   - Find every flaw, risk, gap
   - No defending allowed
   - Presenter takes notes silently

4. Survival assessment (10 min)
   - Which criticisms are fatal?
   - Which are addressable?
   - Is the idea worth saving?

5. Rebuild (if survived) (15 min)
   - Address fatal flaws
   - Strengthen weak points
   - Presenter can speak again
```

**Attack Categories:**
- **Assumptions**: What are we assuming that might be wrong?
- **Risks**: What could go wrong in execution?
- **Competition**: How will competitors respond?
- **Resources**: Do we have what we need?
- **Timing**: Is now the right time?
- **Opportunity cost**: What are we NOT doing by pursuing this?

**When to Use:** Before major resource commitments. Especially valuable for ideas that have internal champions who may be blind to flaws.

**Analogy:** Like a thesis defense—if your idea can survive rigorous criticism, it's probably sound. If not, better to know now.

---

## Framework Selection Guide

**For understanding problems:**
- Start with **5W1H** (complete picture)
- Reframe with **JTBD** (user motivation)
- Dig deeper with **5 Whys** (root cause)
- Categorize causes with **Fishbone** (systematic)

**For generating ideas:**
- Convert to **HMW** questions (actionable prompts)
- Apply **SCAMPER** to existing solutions
- Use **Six Hats** in groups (multiple perspectives)
- Try **Brainwriting** for equal participation
- Use **Crazy 8s** for rapid quantity

**For evaluating options:**
- Map on **Impact/Effort Matrix** (prioritize)
- Analyze **Force Field** (feasibility)
- Classify as **Two-Way/One-Way Door** (reversibility)
- Sequence with **Now/Next/Later** (timing)

**For executing:**
- Break down with **Phased Decomposition**
- Validate with **Tier-Based Testing**
- Monitor through **Decision Gates**
- Document with **ADRs**

**For creative enhancement:**
- Vary with **Slice & Dice** (attributes)
- Split with **Cherry Split** (fractionation)
- Develop with **Disney Method** (roles)
- Stress-test with **Murder Board** (criticism)
