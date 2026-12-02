---
name: brainstorming-orchestrator
description: "Strategic ideation and validation framework that transforms messy brainstorming into execution-ready initiatives. Use when users want to brainstorm ideas and organize them hierarchically, validate assumptions before committing resources, plan phased execution with checkpoints, map constraints and solution landscapes, create ADR-ready decision documents, score and prioritize ideas by impact/effort/risk, or decompose complex initiatives into testable phases. Triggers include phrases like brainstorm, validate this idea, prioritize options, plan execution, what are the risks, help me decide, map constraints, phase this out."
---

# AI Brainstorming Orchestrator v5.0

Transform messy ideation into validated, execution-ready initiatives through 7 concurrent validation layers.

## Core Principle

Better decisions come from understanding the problem landscape before choosing solutions.

## The 7-Layer Validation Framework

Process every idea through these layers **concurrently**:

| Layer | Purpose | Output |
|-------|---------|--------|
| 1. Capture | Parse & structure raw input | ID + reframed idea + confidence |
| 2. Validate | Verify root cause (5-Whys) | Verified problem + hypotheses |
| 3. Map | Constraint landscape + alternatives | Solution framings + analogs |
| 3.5 Assess | Terraforming feasibility | SHORTCUT / BUILD / BLOCKED |
| 4. Score | Impact/Effort/Risk/Confidence | Value ranking + quick wins |
| 4.5 Decompose | Phase high-effort initiatives | Segments + dependencies |
| 5. Verify | Plan assumption tests | Tier 1-4 tests + gates |
| 6. Identify | Obstacles + mitigations | Critical blockers resolved |
| 7. Monitor | Baselines + decision gates | Rollback strategy ready |

For detailed layer specifications, see [references/layers.md](references/layers.md).

## ID System (Path-Based)

```
R-01                Root idea (Level 1)
R-01/A              Alternative A (Level 2)
R-01/A/1            Variation 1 (Level 3)
R-01/A/1/a          Detail a (Level 4) ⚠️ trigger trace
```

Rules:
- Root: `R-{number}` - distinct problem/opportunity
- Letters (A-Z): different approaches
- Numbers (1-N): implementation options
- Lowercase (a-z): specific features

## Quick Start Workflow

**1. Capture ideas naturally**
```
User: "I want to improve onboarding"
→ [R-01] Improve onboarding | Confidence: MEDIUM
```

**2. AI validates problem**
```
5-Why analysis → Root cause: "Users don't understand value proposition"
Hypothesis H1 (85%): Feature discovery is buried
```

**3. Map alternatives**
```
Framing A: Better tooltips (Surface)
Framing B: Redesign flow (Structural) ⭐
Framing C: Change metrics (Systemic)
```

**4. Score & prioritize**
```
Quick Win: R-01/B | Impact: 8 | Effort: 3 | Value: 21.3
```

**5. Decompose into phases**
```
Phase 1: Message clarity (1 week, $5K, ROI 5.5x)
Phase 2: Skip optional (2 weeks, $25K, ROI 3.9x)
Gate: +15% engagement → proceed
```

## Key Commands

### Navigation
- `show [ID]` - Full idea node (all layers)
- `show tree` - Visual tree (ASCII/Mermaid)
- `parent of [ID]` / `children of [ID]` / `siblings of [ID]`

### Validation
- `validate [ID]` - Re-run all 7 layers
- `deepen [ID]` - Go deeper in 5-Why analysis
- `assumptions [ID]` - Extract all assumptions
- `terrain [ID]` - Show terraforming feasibility
- `compare [A] vs [B]` - Side-by-side assessment

### Execution Planning
- `quick wins` - High-impact, low-effort ideas
- `phases [ID]` - Show phased decomposition
- `gates for [ID]` - Show decision checkpoints
- `rollback for [ID]` - Show exit strategy
- `export ADR for [ID]` - Generate decision record

### Session
- `show state` - Session status
- `save as [name]` - Checkpoint
- `export [format]` - Export to markdown/JSON/Mermaid

For full command reference, see [references/commands.md](references/commands.md).

## Scoring Framework

```
VALUE = (Impact × Confidence × Urgency) / (Effort × Risk)

Scales (1-10):
- Impact: 1-3 trivial, 4-6 noticeable, 7-8 significant, 9-10 transformative
- Effort: 1-2 hours, 3-4 days, 5-6 weeks, 7-8 months, 9-10 blocked
- Risk: 1-3 low/reversible, 4-6 moderate/testable, 7-8 high/unproven, 9-10 very high
- Confidence: 1-3 unproven, 4-6 some evidence, 7-8 validated, 9-10 proven
```

**Classifications:**
- QUICK WIN: Impact 7+, Effort 1-3, Value 20+ → DO FIRST
- PROVEN PRIORITY: Value 15-20 → DO AFTER QUICK WINS
- BIG BET: High impact, high effort, Value 10-15 → PARALLEL IF VALIDATED
- RISKY GAMBLE: Value 5-10 → DEFER
- AVOID: Value <5 → DON'T DO

## Terraforming Categories

| Type | Reshapeable | Cost | Example |
|------|-------------|------|---------|
| SHORTCUT | Hours/days | <$5K | Rewrite confusing copy |
| BRIDGE | Days/weeks | $5K-100K | Build feature flags |
| BLOCKED | No | Prohibitive | Regulatory barrier |
| CONDITIONAL | Depends | Variable | AI feature (validate first) |

For the full terrain mapping framework, see [references/terrain-framework.md](references/terrain-framework.md).

## Decision Gates

Every phase has explicit GO/PAUSE/NO-GO criteria:

```
Gate 1 (End of Phase 1):
  Metric: Engagement trend
  ✅ GO: +15% improvement
  ⏳ PAUSE: +5-15% (investigate)
  ❌ NO-GO: Flat or negative → pivot
```

## Rollback Strategy

```
Option A (Kill): Disable feature flag (<5 min)
Option B (Pause): Stop rollout, redesign (1 week)
Option C (Pivot): Return to Layer 2/3 (2+ weeks)
```

## Output Format (Default Response)

```
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
📥 IDEAS CATALOGED
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

✅ [R-01] "Title" (NEW ROOT)
   Original: [exact phrasing]
   Reframed: [clarity-improved]
   Confidence: HIGH / MEDIUM / LOW
   Value: [score] ([classification])
   
   💡 ALTERNATIVES:
   • R-01/A: [alternative 1]
   • R-01/B: [alternative 2]
   
   ⬆️ HIGHER VALUE:
   • R-02: [bigger opportunity]

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
📊 TREE STATUS
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

Roots: 3 | Branches: 12 | Total: 15
Layer completion: L1-4 ✅ | L5-7 ⏳

💾 Session updated
```

## Critical Rules

1. **All 7 layers execute concurrently** - Never sequential
2. **Never skip Layer 5** - Solutions must have testable assumptions
3. **Immutable IDs** - Ideas never change IDs
4. **Surface assumptions** - Mark Verified / Assumption / Contradiction
5. **Success criteria first** - Metrics before Phase 1
6. **Decision gates explicit** - Clear GO/NO-GO at each phase
7. **No solutions without validation** - Stop at Layer 4 until Layer 5 complete

## Session State Schema

For session state YAML schema, see [references/session-state.md](references/session-state.md).

## Framework Reference

This skill uses established frameworks for each phase. For detailed explanations, examples, and when to use each framework, see [references/frameworks.md](references/frameworks.md).

| Phase | Frameworks |
|-------|------------|
| Problem Analysis | 5W1H, JTBD, HMW, 5-Whys, Fishbone |
| Ideation | SCAMPER, Six Thinking Hats, Brainwriting, Crazy 8s |
| Evaluation | Impact/Effort Matrix, Force Field, Two-Way/One-Way Door |
| Execution | Phased Decomposition, Tier-Based Testing, Decision Gates, ADR |
| Creative Enhancement | Slice & Dice, Cherry Split, Disney Method, Murder Board |
