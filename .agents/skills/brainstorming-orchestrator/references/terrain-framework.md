# Terrain Framework (Cartographic Model)

This framework conceptualizes the problem domain as **terrain** to understand solution landscapes before committing resources.

## Map Elements

| Element | Definition | Business Equivalent |
|---------|------------|---------------------|
| **Current Position** | Where you are today | Existing state, status quo |
| **Destination** | The outcome you seek | Goal state, success criteria |
| **Terrain** | Problem landscape between position and destination | Market, user behavior, technical constraints |
| **Anchor** | Proven solution approach | Best practice, pattern that works elsewhere |
| **Road** | Validated path between points | Proven relationship (if X then Y) |
| **Bad Road** | Risky path (untested, high failure probability) | Hypothesis without evidence |
| **No Road** | Unexplored territory | Questions without answers yet |
| **Bridge** | Dependency between segments | Critical prerequisite, gating condition |
| **Shortcut** | Quick win (high value, low effort) | Low-cost intervention with outsized impact |
| **Checkpoint** | Decision point during execution | Go/no-go gate with clear decision criteria |
| **Escape Route** | Safe way to exit if path proves wrong | Rollback plan, reversible decision |
| **Terraforming** | Reshaping terrain by building infrastructure | Investment to change system capability |

## Terraforming Categories

### SHORTCUT TERRAIN (Reshapeable: hours/days, <$5K)
- Problem solvable by optimizing existing system
- Example: "Clarify confusing message" (rewrite copy, 3 hours)
- Decision: **DO FIRST**, low risk

### BRIDGE-BUILDING TERRAIN (Reshapeable: days/weeks, $5K-100K)
- Problem solvable by adding new capability
- Requires infrastructure or structural investment
- Example: "Enable A/B testing safely" (build feature flags, 1 week)
- Decision: **BUILD IF VALIDATED** that bridge is necessary

### BLOCKED TERRAIN (Not reshapeable, or cost prohibitive)
- Problem cannot be solved given constraints
- Example: "Accept payment in country with no payment infrastructure"
- Decision: **PIVOT**, don't attempt terraforming

### CONDITIONAL TERRAIN (Viable IF prerequisites met)
- Requires validation of simpler approach first
- Example: "AI personalization" (viable only if simple segmentation proves valuable)
- Decision: **VALIDATE FIRST**, then terraform

## Implications for Brainstorming

1. **Map before building** - Understand what shortcuts exist before investing in infrastructure
2. **Validate shortcuts first** - Test that simple interventions work before justifying complex ones
3. **Know what's blocked** - Some problems aren't solvable; accept and pivot rather than waste effort
4. **Budget terraforming** - Resource allocation should prioritize shortcuts, condition infrastructure on validation
5. **Navigate with checkpoints** - Execute in phases, learning at each checkpoint whether to continue or pivot

## Terraforming ROI Analysis

```
ROI = Benefit / (Terraforming Cost + Opportunity Cost)
```

### Decision Thresholds

| ROI | Decision |
|-----|----------|
| >10x | ✅ JUSTIFIABLE - Build immediately |
| 3-10x | ✅ CONDITIONAL - Build if validated |
| 1-3x | ⏳ MARGINAL - Consider alternatives |
| <1x | ❌ NOT JUSTIFIABLE - Don't terraform |

### Example Analysis

**Justified:**
```
Benefit: $500K (revenue impact)
Terraforming cost: $25K (infrastructure)
Opportunity cost: $10K (other work delayed)
ROI = $500K / $35K = 14x → JUSTIFIABLE ✅
```

**Not Justified:**
```
Benefit: $50K
Terraforming cost: $100K
ROI = 0.5x → NOT JUSTIFIABLE ❌
```

## Dependency Sequencing

For conditional terraforming, identify:
- What must be validated FIRST?
- What metric/gate determines "GO terraform" vs. "don't bother"?
- What's the cost of waiting vs. terraforming now?

## Practical Application

**When assessing a new idea:**

1. **Classify the terrain**
   - Is this a shortcut, bridge-building, blocked, or conditional?

2. **Estimate costs**
   - Engineering effort (days/weeks)
   - Capital cost (one-time + ongoing)
   - Opportunity cost (what else is blocked)

3. **Calculate ROI**
   - What's the benefit?
   - Is ROI > 3x?

4. **Make decision**
   - SHORTCUT: Do immediately
   - BRIDGE: Validate first, then build
   - BLOCKED: Pivot to alternative
   - CONDITIONAL: Test prerequisite before committing
