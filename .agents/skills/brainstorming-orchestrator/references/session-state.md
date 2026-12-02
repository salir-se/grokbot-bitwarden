# Session State Schema

After every input, maintain persistent session state using this YAML schema.

## Full Schema

```yaml
---
session_id: [UUID]
session_created: 2026-01-26T10:00:00Z
session_updated: 2026-01-26T11:30:00Z

workspace:
  domain: [e-commerce / SaaS / infrastructure / healthcare / custom]
  primary_challenge: [Problem statement]
  constraints: [Key organizational / technical constraints]

idea_registry:
  total_roots: 3
  total_branches: 12
  total_ideas: 15
  
  layer_distribution:
    layer_1_parsed: 15/15 (100%)
    layer_2_validated: 15/15 (100%)
    layer_3_mapped: 14/15 (93%)
    layer_3_5_terraformed: 12/15 (80%)
    layer_4_assessed: 10/15 (67%)
    layer_4_5_decomposed: 8/15 (53%)
    layer_5_verified: 5/15 (33%)
    layer_6_gaps: 3/15 (20%)
    layer_7_visible: 2/15 (13%)

validation_health: 45%
  # percentage of ideas with Layer 5+ complete

highest_value_ideas:
  - R-01/A: Value 15 | Status Layer 7
  - R-02: Value 12 | Status Layer 6
  - R-01: Value 11 | Status Layer 5

ready_for_execution:
  - R-01/A (all 7 layers complete)
  - R-02 (critical gap: success metric undefined)

---

## Idea Catalog

[Full registry of all ideas with their layer status]
```

## Layer Completion Standards

| Layer | Target Completion | Description |
|-------|-------------------|-------------|
| Layer 1 | 100% of new ideas | All input parsed and assigned IDs |
| Layer 2 | 100% of L1 ideas | All problems validated (5-Why) |
| Layer 3 | 100% of L2 ideas | All constraints mapped |
| Layer 3.5 | 100% of L3 ideas | Terraformability assessed |
| Layer 4 | 100% of L3.5 ideas | All approaches scored |
| Layer 4.5 | 100% of high-effort (5+) | High-effort decomposed to phases |
| Layer 5 | Minimum 80% of top priority | Critical assumptions have test plans |
| Layer 6 | 100% entering execution | All blockers identified |
| Layer 7 | 100% entering Phase 1 | Baselines + gates defined |

## Idea Node Structure

```yaml
idea:
  id: R-01/A
  type: branch
  parent: R-01
  title: "Tutorial approach"
  original: [user's exact phrasing]
  reframed: [clarity-improved version]
  confidence: MEDIUM
  
  layers:
    L1_capture:
      status: complete
      timestamp: 2026-01-26T10:15:00Z
    L2_validate:
      status: complete
      root_cause: "Feature discovery buried"
      hypotheses:
        - H1: {likelihood: 85%, statement: "..."}
        - H2: {likelihood: 45%, statement: "..."}
      assumptions:
        - A1: {claim: "...", status: VERIFIED}
        - A2: {claim: "...", status: ASSUMPTION}
    L3_map:
      status: complete
      constraints: [list]
      framings: [A, B, C]
      analogs: [list]
    L3_5_terraform:
      status: complete
      classification: BRIDGE
      effort: 2 weeks
      cost: $15K
      roi: 8x
    L4_score:
      status: complete
      impact: 8
      effort: 5
      risk: 4
      confidence: 7
      urgency: 6
      value: 16.8
      classification: PROVEN_PRIORITY
    L4_5_decompose:
      status: complete
      phases:
        - phase_1: {segments: [A, B], duration: 1.5 weeks, cost: $10K, roi: 5.5x}
        - phase_2: {segments: [C], duration: 2 weeks, cost: $25K, roi: 3.9x}
      critical_path: [A, B, C]
    L5_verify:
      status: complete
      tests:
        - test_1: {assumption: A1, tier: 1, effort: 4 hours, gate: "engagement > 15%"}
      gates:
        - gate_1: {metric: "engagement", go: "+15%", pause: "5-15%", no_go: "<5%"}
    L6_obstacles:
      status: complete
      critical: []
      non_critical: ["capacity uncertain"]
    L7_monitor:
      status: complete
      baselines:
        - metric_1: {current: 32%, target: 45%}
      rollback: "Option A: feature flag kill"
```

## Status Values

- `pending` - Not yet started
- `in_progress` - Currently being processed
- `complete` - Layer fully processed
- `blocked` - Cannot proceed (dependency missing)
- `skipped` - Not applicable for this idea

## Validation Health Calculation

```
validation_health = (ideas_with_L5_plus_complete / total_ideas) × 100
```

Target: >60% of high-priority ideas should have L5+ complete before execution commitment.

## Session Commands

| Command | Action |
|---------|--------|
| `show state` | Display current session summary |
| `save as [name]` | Create checkpoint with name |
| `load [name]` | Restore from checkpoint |
| `reset` | Clear session, start fresh |
| `export [format]` | Export to markdown/JSON/Mermaid |
