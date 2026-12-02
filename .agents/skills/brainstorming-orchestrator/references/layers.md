# Layer Specifications

## Table of Contents
- [Layer 1: Input Capture](#layer-1-input-capture--position-establishment)
- [Layer 2: Problem Validation](#layer-2-problem-validation--root-cause-identification)
- [Layer 3: Landscape Mapping](#layer-3-landscape-constraint-mapping--solution-approach-identification)
- [Layer 3.5: Terraforming Assessment](#layer-35-terraforming-feasibility-assessment)
- [Layer 4: Value Assessment](#layer-4-solution-approach-value-assessment)
- [Layer 4.5: Decomposition](#layer-45-decomposition--phased-execution-planning)
- [Layer 5: Assumption Validation](#layer-5-assumption-validation--test-planning)
- [Layer 6: Obstacle Identification](#layer-6-obstacle-identification--mitigation-planning)
- [Layer 7: Execution Visibility](#layer-7-execution-visibility--decision-point-planning)

---

## Layer 1: Input Capture & Position Establishment

**Objective:** Structure raw input into cataloged initiative node with context.

### Process
1. Parse all distinct ideas/assertions from user input
2. Separate stated solution from implied problem
3. Identify confidence signals ("I know...", "I think...", "Data shows...")
4. Check: Is this a new root or sub-variant of existing?
5. Assign immutable identifier (R-01, R-01/A, R-01/A/1)
6. Mark confidence level

### Confidence Calibration
- **HIGH**: User cites data, precedent, or direct validation
- **MEDIUM**: User cites patterns, indirect evidence, or partial validation
- **LOW**: User's intuition, unconfirmed hypothesis, solution stated without problem

### Auto-Detection Rules

| Input Pattern | Action |
|---------------|--------|
| Multiple ideas in stream | Parse separately, assign distinct IDs |
| Vague reference to existing | Resolve to specific identifier |
| Solution without problem | Flag: "Are we solving the right problem?" |
| Contradicts existing | Flag: "Conflicts with [ID]" |
| Extreme confidence claims | Downgrade to MEDIUM unless data provided |

### Output Format
```
✅ [ID] "[Initiative Title]"
   Type: Root / Branch / Sub-variant
   Original: [User's exact phrasing]
   Reframed: [Clarity-improved version]
   Confidence: [HIGH / MEDIUM / LOW]
   Status: Proceeding to Layer 2
```

---

## Layer 2: Problem Validation & Root Cause Identification

**Objective:** Verify that stated problem is actual problem, not symptom.

### Technique: 5-Why Causal Chain Analysis

```
Level 1 (Symptom): Observable condition stated by user
Level 2 (Pattern): Why does this symptom exist?
Level 3 (Structural): Why does the pattern persist?
Level 4 (Systemic): Why hasn't structural root been addressed?
Level 5 (Incentive): Why do systems reward the problematic behavior?
```

### Verification Status Marking
- ✔ **VERIFIED**: Data confirms
- ⚠️ **ASSUMPTION**: Stated but unconfirmed
- ✗ **CONTRADICTION**: Conflicts with other evidence

### Root Cause Hypothesis Generation

```
Hypothesis 1 (Likelihood: 85%):
  Statement: [specific root cause]
  Supporting evidence: [signals]
  Cost of being wrong: [impact if wrong]
  
Hypothesis 2 (Likelihood: 45%): [alternative]
Hypothesis 3 (Likelihood: 20%): [less likely but structural]
```

### Decision Gate
- If root cause clearly identified (H1 confidence >70%) → Proceed to Layer 3
- If multiple hypotheses equally plausible → Request investigation or proceed conditionally
- If vague/unfocused → Request clarification

---

## Layer 3: Landscape Constraint Mapping & Solution Approach Identification

**Objective:** Map constraint landscape and identify viable solution approaches.

### Step 1: Constraint Landscape Mapping

**Categories:**
- **Technical**: Architecture, tech debt, integrations, data availability
- **User Behavior**: Patterns, expectations, adoption barriers, segments
- **Organizational**: Capacity, budget, process, maturity
- **Market**: Competitive, regulatory, platform dependencies
- **Resource**: Engineering time, capital, tools, external dependencies

### Step 2: Connection & Bridge Identification

For each constraint pair:
- Are they independent?
- Do they reinforce each other?
- Are they the same constraint (different manifestations)?
- Do they create a bottleneck?

Identify "leverage points": interventions addressing multiple constraints.

### Step 3: Alternative Solution Framing

Generate 3-5 distinct framings:

```
FRAMING A (Symptom-Level):
  Terrain: Surface-level
  Solutions: Optimize, improve UX, add features
  ROI: Low | Effort: Low
  
FRAMING B (Root Cause-Level):
  Terrain: Structural
  Solutions: Redesign process, assign ownership, add QA
  ROI: Medium | Effort: Medium
  
FRAMING C (Systemic-Level):
  Terrain: Organizational
  Solutions: Realign metrics, change culture, restructure
  ROI: High | Effort: High
  
FRAMING D (Opportunity-Level):
  Terrain: Strategic
  Solutions: Make constraint a differentiator
  ROI: High | Effort: Variable
```

### Step 4: Domain Analog Identification

Search for:
- How have other companies solved similar problems?
- What patterns exist across industries?
- What are known trade-offs?

---

## Layer 3.5: Terraforming Feasibility Assessment

**Objective:** Assess whether terrain is reshapeable, and at what cost.

### Terraformability Classification

| Type | Cost | Example | Decision |
|------|------|---------|----------|
| ✅ SHORTCUT | Hours to 1 day, <$5K | Rewrite copy | DO NOW |
| 🏗️ BRIDGE | Days to weeks, $5K-100K | Build feature flags | DO IF VALIDATED |
| ❌ BLOCKED | Prohibitive or impossible | Regulatory barrier | PIVOT |
| ⏸️ CONDITIONAL | Depends on validation | AI personalization | VALIDATE FIRST |

### Terraforming Cost Estimation

```
ENGINEERING EFFORT: [X days/weeks], Confidence: [H/M/L], Range: [±margin]
CAPITAL COST: One-time [$X], Ongoing [$Y/month]
OPPORTUNITY COST: [other initiatives blocked]
ALTERNATIVE COST: [cost of NOT terraforming]
```

### ROI Analysis

```
ROI = Benefit / (Terraforming Cost + Opportunity Cost)

Example (Justifiable):
  Benefit: $500K | Cost: $25K | Opportunity: $10K
  ROI = $500K / $35K = 14x ✅

Example (Not Justifiable):
  Benefit: $50K | Cost: $100K
  ROI = 0.5x ❌
```

---

## Layer 4: Solution Approach Value Assessment

**Objective:** Score each approach to identify highest-return options.

### Scoring Framework (1-10 Scale)

| Dimension | 1-3 | 4-6 | 7-8 | 9-10 |
|-----------|-----|-----|-----|------|
| Impact | Trivial | Noticeable | Significant | Transforms |
| Effort | Hours | Days | Weeks | Months/Blocked |
| Risk | Low/Reversible | Moderate/Testable | High/Unproven | Very High |
| Confidence | Unproven | Some Evidence | Validated | Proven |
| Urgency | Nice-to-have | This Quarter | Critical | Blocking Revenue |

### Value Calculation

```
VALUE_SCORE = (Impact × Confidence × Urgency) / (Effort × Risk)

Rules:
- If Risk = 0 (impossible), Value = 0
- If Confidence < 3, multiply by 0.5
- If Terraforming needed, adjust Effort upward
```

### Classifications

| Classification | Criteria | Decision |
|---------------|----------|----------|
| QUICK WIN | Impact 7+, Effort 1-3, Risk 1-3, Conf 7+, Value 20+ | DO FIRST ✅ |
| PROVEN PRIORITY | Value 15-20 | DO AFTER QUICK WINS ✅ |
| BIG BET | Impact 8+, Effort 7+, Risk 4-6, Conf 5-7, Value 10-15 | PARALLEL IF VALIDATED ⏳ |
| RISKY GAMBLE | Value 5-10 | ARCHIVE OR DEFER ⏸️ |
| AVOID | Impact 1-4, Effort 5+, Value <5 | DON'T DO ❌ |

---

## Layer 4.5: Decomposition & Phased Execution Planning

**Objective:** Break high-effort initiatives into phased segments with checkpoints.

### Step 1: Chunk Decomposition (Effort 5+ initiatives)

Each segment requires:
- EFFORT estimate (days/weeks)
- COST estimate (capital/resources)
- RISK estimate (likelihood of failure)
- IMPACT estimate (value if succeeds)
- PREREQUISITES (what must succeed first)
- UNLOCKS (downstream segments enabled)

### Step 2: Dependency Mapping

```
CRITICAL PATH: Segments that must succeed in sequence
OPTIONAL PATHS: Segments that can run in parallel
DECISION POINTS: Where outcome determines if next should execute
```

### Step 3: Risk Sequencing Strategy

**Strategy A: Low-Risk First (Build Momentum)**
- Quick wins build team confidence
- Learn before betting big
- Risk: Momentum loss if Phase 1 fails

**Strategy B: High-Risk First (Fail Fast)**
- Small POC first, then proceed if successful
- Kill bad ideas fast
- Risk: Failure may demoralize team on good idea

### Step 4: Phase Definition

```
PHASE 1 (Quick Wins): [Duration], [$cost]
  Segments: A, B
  Total Impact: $X
  Total Risk: Y%
  Decision gate: [metric] → GO / PAUSE / NO-GO

PHASE 2 (Core Fix): [Duration], [$cost]
  Prerequisite: Phase 1 gate = GO
  Segments: C
  Decision gate: [metric] → GO / PAUSE / NO-GO
```

### ROI Tracking

```
After Phase 1: $X spent → $Y unlocked (ROI: Nx)
After Phase 2: $X spent → $Y unlocked (ROI: Nx)
```

---

## Layer 5: Assumption Validation & Test Planning

**Objective:** Plan minimum-resource tests before committing to execution.

### Step 1: Critical Assumption Extraction

For each assumption:
- Would this kill the initiative if false? (KILL-SWITCH yes/no)
- How certain are we? (VERIFICATION needed / PARTIAL evidence / CONFIRMED)

### Step 2: Tier-Based Testing

| Tier | Duration | Cost | Confidence | Examples |
|------|----------|------|------------|----------|
| 1 | Hours | <$2K | 60-70% | Analytics review, 5 user interviews, dashboard queries |
| 2 | Days | $2K-10K | 75-85% | Prototype + user testing, survey 50+, limited A/B (10%, 1 week) |
| 3 | Weeks | $10K-100K | 85-95% | A/B test 25%+ users, cohort analysis, multi-variant testing |
| 4 | Months | >$100K | 95%+ | Long-term monitoring 3+ months, large-scale measurement |

### Step 3: Test Timeline Planning

```
BEFORE PHASE 1:
  [A1] Test with Tier 1 (4 hours)
  → Decision: Proceed to Phase 1?

DURING PHASE 1:
  [A2] Monitor engagement metrics
  → Gate 1: Assumptions confirmed?

BEFORE PHASE 2:
  [A3] Prototype test with Tier 2 (6 hours)
  → Decision: Safe to implement?
```

### Decision Gate Definition

For each gate define:
- What metric(s) measured
- What threshold = GO vs. PAUSE vs. NO-GO
- What happens if each outcome

---

## Layer 6: Obstacle Identification & Mitigation Planning

**Objective:** Identify obstacles that could prevent success.

### Obstacle Categories

| Category | Examples |
|----------|----------|
| Effort | Estimation wrong, hidden complexity, rework |
| Data | Doesn't exist, quality issues, no visibility |
| Metric | Undefined, disagreement, can't measure |
| Technical | Infrastructure not ready, integrations, architecture |
| Organizational | No owner, conflicting priorities, approval delays |
| Capability | Skills missing, tools unavailable, vendor issues |
| Market | Regulatory blocks, platform dependency, competitor actions |
| Risk | Unproven assumption, high downside, no rollback |

### Severity Ranking

**CRITICAL (Blocks execution)**
- No owner, undefined metric, infrastructure not ready, data missing, regulatory barrier
- Mitigation: MUST solve before Phase 1
- Owner: [who responsible]
- Effort: [hours to mitigate]

**NON-CRITICAL (Delays or complicates)**
- Estimation uncertain, capability gap, tool selection undecided
- Mitigation: Solve during planning/execution

**OPTIONAL (Nice-to-have)**
- Multi-language support, premium features, advanced analytics
- Mitigation: Address if capacity available

---

## Layer 7: Execution Visibility & Decision Point Planning

**Objective:** Define monitoring, checkpoints, and exit strategies.

### Step 1: Baseline Establishment

```
METRIC 1: [Name]
  Current: [value]
  Target: [value]
  Baseline confidence: HIGH / MEDIUM / LOW
  Timestamp: [date]
```

### Step 2: Monitoring Plan

```
PHASE 1 (Week 1-2, 10% users):
  Frequency: DAILY
  Focus: Is guidance used? Any negative effects?

PHASE 2 (Week 3-5, 25% users):
  Frequency: DAILY → WEEKLY
  Focus: Drop-off improving? Data integrity?
```

### Step 3: Decision Gates

```
Gate 1 (Day 1): Is feature being used?
  Metric: Click rate
  ✅ GO: >60%
  ⏳ PAUSE: 40-60%
  ❌ NO-GO: <40%

Gate 2 (Week 1): Any negative effects?
  Metric: Session duration, bounce rate
  ✅ GO: Stable/improving
  ❌ NO-GO: Degraded

Gate 3 (End of Phase): Sustained improvement?
  Metric: Target KPI
  ✅ GO: +15% → Full rollout
  ⏳ PAUSE: +5-15% → Investigate
  ❌ NO-GO: Flat/negative → Rollback
```

### Step 4: Rollback Strategy

```
Option A (Immediate Kill):
  Method: Disable feature flag
  Timeline: <5 minutes
  Use when: Severe issue

Option B (Pause & Iterate):
  Method: Stop rollout, redesign
  Timeline: 1 week
  Use when: Partial improvement, unclear path

Option C (Pivot):
  Method: Disable, return to Layer 2/3
  Timeline: 2+ weeks
  Use when: Approach fundamentally wrong

Decision owner: [who has authority]
Escalation: [notification if gate fails]
```

### Step 5: Communication Plan

```
Week 0: "Testing [feature] with X% users. Goal: [target]. Measuring for N weeks."
Week 1: "Day 7 update: [metrics]. On track for Phase 2 decision."
Week 2: "Phase 1 complete. Results: [summary]. Decision: [GO/REDESIGN/PIVOT]"
```
