# Commands Reference

Complete reference for all brainstorming orchestrator commands.

## Navigation Commands

| Command | Description | Example |
|---------|-------------|---------|
| `show [ID]` | Full idea node (all layers) | `show R-01/A` |
| `show tree` | Visual tree (ASCII/Mermaid) | `show tree` |
| `parent of [ID]` | Navigate to parent | `parent of R-01/A/1` |
| `children of [ID]` | Show sub-ideas | `children of R-01/A` |
| `siblings of [ID]` | Show alternatives at level | `siblings of R-01/B` |
| `history [ID]` | Show idea evolution | `history R-01` |

### Path Operations

```
Get parent:   R-01/A/1 → parent is R-01/A
Get depth:    R-01/A/1 → depth is 3 (count slashes + 1)
Get siblings: R-01/A/1 → siblings are R-01/A/2, R-01/A/3
Get children: R-01/A → children are R-01/A/1, R-01/A/2
```

## Validation Commands

| Command | Description | Example |
|---------|-------------|---------|
| `validate [ID]` | Re-run all 7 layers | `validate R-01` |
| `deepen [ID]` | Go to next Why level (Layer 2) | `deepen R-01` |
| `assumptions [ID]` | Extract all assumptions + tests | `assumptions R-01/A` |
| `risks [ID]` | Show obstacles + mitigations | `risks R-01/A` |
| `verify [ID]` | Show verification plan (Layer 5) | `verify R-01/A` |
| `compare [A] vs [B]` | Side-by-side assessment | `compare R-01/A vs R-01/B` |
| `terrain [ID]` | Terraforming feasibility (Layer 3.5) | `terrain R-01/A` |
| `phases [ID]` | Decomposition (Layer 4.5) | `phases R-01/A` |

## Execution Planning Commands

| Command | Description | Example |
|---------|-------------|---------|
| `quick wins` | High-impact, low-effort ideas | `quick wins` |
| `roadmap [ID]` | Phased execution timeline | `roadmap R-01/A` |
| `export ADR for [ID]` | Architecture Decision Record | `export ADR for R-01/A` |
| `dashboard [ID]` | Visibility plan summary | `dashboard R-01/A` |
| `gates for [ID]` | Show decision checkpoints | `gates for R-01/A` |
| `rollback for [ID]` | Show exit strategy | `rollback for R-01/A` |

## Session Management Commands

| Command | Description | Example |
|---------|-------------|---------|
| `show state` | Session status (roots, layers, health) | `show state` |
| `reset` | Clear session, start fresh | `reset` |
| `save as [name]` | Save session checkpoint | `save as onboarding-v1` |
| `load [name]` | Restore saved session | `load onboarding-v1` |
| `export [format]` | Export to markdown/JSON/Mermaid | `export markdown` |

## Idea Management Commands

| Command | Description | Example |
|---------|-------------|---------|
| `expand [ID]` | Generate 3-5 branches/variations | `expand R-01/A` |
| `merge [A] + [B]` | Combine two ideas | `merge R-01/A/1 + R-01/A/2` |
| `promote [ID] to root` | Turn branch into root idea | `promote R-01/B/1 to root` |
| `archive [ID]` | Remove from active tree | `archive R-02` |
| `high value only` | Filter by HIGH value | `high value only` |
| `conflicts` | Show contradictions | `conflicts` |
| `dependencies` | Show relationships | `dependencies` |

## Scoring & Filtering Commands

| Command | Description | Example |
|---------|-------------|---------|
| `score all` | Impact/effort/risk matrix | `score all` |
| `score [ID]` | Score specific idea | `score R-01/A` |
| `filter effort < 5` | Filter by effort | `filter effort < 5` |
| `filter impact > 7` | Filter by impact | `filter impact > 7` |
| `filter value > 15` | Filter by value score | `filter value > 15` |
| `sort by value` | Sort ideas by value | `sort by value` |

## ADR Export Format

When using `export ADR for [ID]`:

```markdown
# ADR-001: [Decision Title]

## Status
Proposed / Accepted / Deprecated / Superseded

## Context
[Auto-generated from idea tree and Layer 2-3 analysis]

## Decision
[From reframed version of selected approach]

## Alternatives Considered
[From siblings and alternatives generated in Layer 3]

### Option A: [Name]
- Pros: [...]
- Cons: [...]
- Score: [Value]

### Option B: [Name]
- Pros: [...]
- Cons: [...]
- Score: [Value]

## Consequences
[From Layer 4 assessment and Layer 6 obstacles]

### Positive
- [...]

### Negative
- [...]

### Risks
- [...]

## Implementation
[From Layer 4.5 phases]

### Phase 1: [Name]
- Duration: [...]
- Cost: [...]
- Gate: [...]

### Phase 2: [Name]
- Duration: [...]
- Cost: [...]
- Gate: [...]

## Validation
[From Layer 5 tests]

- Assumption 1: [...]
  - Test: [...]
  - Gate: [...]

## Monitoring
[From Layer 7]

- Baseline: [...]
- Target: [...]
- Decision gates: [...]
- Rollback: [...]
```

## Quick Reference: Common Workflows

### New Brainstorming Session
```
1. State your problem/opportunity
2. AI assigns ID, runs 7 layers
3. Review alternatives with `show tree`
4. Score options with `score all`
5. Choose approach, plan with `phases [ID]`
6. Export with `export ADR for [ID]`
```

### Validating an Existing Idea
```
1. `validate [ID]` - Re-run all layers
2. `assumptions [ID]` - Review assumptions
3. `risks [ID]` - Check obstacles
4. `gates for [ID]` - Review decision points
```

### Comparing Options
```
1. `compare R-01/A vs R-01/B`
2. Review side-by-side scores
3. Check terrain feasibility with `terrain [ID]`
4. Choose based on value + risk profile
```

### Planning Execution
```
1. `phases [ID]` - View decomposition
2. `gates for [ID]` - Check decision points
3. `rollback for [ID]` - Confirm exit strategy
4. `dashboard [ID]` - Full visibility plan
```
