---
name: adr-architect
description: "Architecture Decision Record (ADR) creation, review, and auto-detection for TypeScript monorepo projects. AUTOMATICALLY TRIGGER when user implies ANY architectural decision. Core mechanism: BLAST RADIUS — changes affecting multiple packages or the whole monorepo need an ADR. Trigger on: monorepo-wide promotions ('use this everywhere', 'standardize on', 'every package should', 'add to root config'), technology choices ('switch to X', 'replace Y with Z', 'adopt'), structural changes ('new package', 'split', 'reorganize'), infrastructure ('deploy with', 'new environment'), tooling ('add to git hooks', 'change CI/CD'), pattern establishment ('use DI', 'this pattern worked, use it everywhere'). Also trigger on 'create ADR', 'review our ADRs', 'document this decision', or ADR number references. Proactively suggest ADRs when conversations reveal architectural decisions."
---

# ADR Architect Skill

Create, refine, and auto-detect Architecture Decision Records following the project's established ADR conventions.

## Core Philosophy

> "Why is more important than how" — Second Law of Software Architecture

ADRs capture the **reasoning** behind decisions, not implementation details. Every ADR is a conversation with future developers explaining what forces were at play and why a particular path was chosen.

## When to Activate

### The Blast Radius Test

The core trigger mechanism is **blast radius** — how broadly does this change affect the monorepo?

| Blast Radius | Scope | ADR? |
|-------------|-------|------|
| Single file | Code decision | No |
| Single package | Package-internal | Usually no |
| Multiple packages | Cross-cutting | Probably yes |
| Whole monorepo | Architectural | Definitely yes |
| Beyond monorepo | Strategic | ADR + stakeholder review |

**Critical rule — monorepo-wide promotion always needs an ADR**: When a tool, pattern, config, or convention that worked in one package gets promoted to the whole monorepo, it crosses the architecture threshold. The ADR captures why the promotion is justified and what trade-offs all packages now accept.

### The 3-Question Quick Test

For any change, if 2+ answers are "yes", suggest an ADR:

1. **Would reverting require coordinated changes across multiple packages?**
2. **Would a new team member ask "why did we do it this way?"**
3. **Does this constrain future technical choices?**

### Automatic Detection (PROACTIVE)

Monitor conversations for these trigger phrases and suggest:

> "This change to {what} affects {scope}. Want me to draft ADR-{next_number} to capture the rationale?"

**Definite ADR triggers**:
- "Let's standardize on..." / "Every package should..."
- "Add X to the root package.json" / "Use it everywhere"
- "Switch from X to Y across the project"
- "New package/service/app in the monorepo"
- "Change how we deploy/test/build"
- "This pattern worked well, let's use it everywhere"
- "New environment for..."

**Probable ADR triggers** (suggest with reasoning):
- Major version upgrade of a core tool
- Replacing a tool that isn't working
- Changing monorepo-wide TypeScript/build config
- Adding a new step to git hooks or CI pipeline

**Gray zone** (ask, don't assume):
- New dependency (one package or all?)
- Configuration change (local or root?)
- Refactoring (internal or cross-package?)

For the complete trigger taxonomy with daily-work scenarios and examples from this project, read `references/adr-triggers.md`.

### Explicit Requests

When user directly asks to create/update an ADR, proceed immediately.

## ADR Numbering and Status

Before creating any ADR, check existing ADRs to determine the next number. The project uses sequential numbering: `ADR-001`, `ADR-002`, etc.

**Status lifecycle**: `Proposed` → `Accepted` → (`Deprecated` | `Superseded by ADR-XXX`)

**Immutability rule**: Never edit accepted ADRs. Create new ADRs that supersede old ones.

## ADR Template

Use this exact structure, adapted from the project's established patterns:

```markdown
# ADR-{NNN}: {Descriptive Title}

**Date**: {YYYY-MM-DD}
**Status**: {Proposed|Accepted|Deprecated|Superseded}
**Technology Radar**: {ADOPT|TRIAL|ASSESS|HOLD}
**Supersedes**: {None|ADR-NNN}
**Superseded by**: {None|ADR-NNN}

## Context and Problem Statement

{2-4 paragraphs describing:
- What architectural challenge we face
- Business and technical forces driving the decision
- Integration points with existing architecture (reference related ADRs)
- Constraints: team skills, budget, timeline, existing tech stack}

## Decision Drivers

- **{Driver Name}**: {One-line explanation of why this matters}
{List 5-8 key drivers, bolded names with descriptions}

## Considered Options

### Option 1: {Name} (Chosen)
- **Pros**: {Key advantages}
- **Cons**: {Key disadvantages}

### Option 2: {Name}
- **Pros**: {Key advantages}
- **Cons**: {Key disadvantages}

### Option 3: {Name}
- **Pros**: {Key advantages}
- **Cons**: {Key disadvantages}

{Minimum 3 options. For each: name, pros, cons. Keep concise.}

## Decision

We will {active voice decision statement}.

{2-3 paragraphs explaining:
- What was chosen and primary rationale
- How it integrates with existing architecture
- Key configuration or implementation approach}

{Include relevant code/config snippets if they clarify the decision}

## Consequences

### Positive Consequences
- **{Benefit}**: {Explanation with quantified impact where possible}

### Negative Consequences
- **{Trade-off}**: {Honest assessment of downsides}

### Neutral Consequences
- **{Observation}**: {Changes that are neither positive nor negative}

## Implementation Requirements

### Immediate Tasks
- [ ] {Concrete, actionable task}

### Future Considerations
- [ ] {Tasks dependent on this decision succeeding}

## Related Decisions

- **ADR-{NNN}**: {Title} - {How it relates}
{Link to all ADRs that this decision connects with}

## References

- [{Resource title}]({URL})
{External docs, tutorials, specs that informed the decision}

---

*{One-line summary of what this ADR establishes for the project.}*
```

## Writing Guidelines

### Voice and Tone
- **Active voice** for decisions: "We will adopt X" not "X was adopted"
- **Value-neutral context**: Describe forces without bias before revealing the decision
- **Honest consequences**: Every decision has trade-offs. If you can't find negatives, you haven't thought hard enough
- **Future-developer empathy**: Write for someone joining the team in 2 years

### Content Standards
- **Context section**: Must explain WHY the decision was needed, not just WHAT was decided
- **Alternatives**: Minimum 3 options with genuine pros/cons (not strawmen)
- **Consequences**: Balance positive/negative. Include neutral observations
- **Decision drivers**: Reflect the project's recurring themes (see reference file)
- **Quantify impacts**: Use numbers where possible (performance, cost, timeline)

### Project-Specific Patterns

These recurring decision drivers appear across the project's ADR collection. Apply them when relevant:

- **Template Reusability**: Can this decision be replicated for customer business projects?
- **Minimalistic Cost**: Does this optimize for small business budget constraints?
- **Developer Experience**: Does this simplify onboarding and daily workflows?
- **TypeScript-First**: Does this align with the TypeScript-native approach?
- **Bun Compatibility**: Does this work with Bun runtime and package management?
- **Cloudflare Integration**: Does this fit the Cloudflare-first hosting strategy?
- **Monorepo Coherence**: Does this respect the shared infrastructure pattern?

### Cross-Reference Rules

Every new ADR must reference related existing ADRs. The current ADR graph:

```
ADR-001 (Monorepo Structure) ← foundation for all
├── ADR-002 (Astro Web Framework) → deploys via ADR-004
├── ADR-003 (Package Config Standards) → enforced by ADR-006
├── ADR-004 (Infrastructure as Code) → uses ADR-005 for coordination
│   └── ADR-005 (Turso DB for CI/CD) → coordinates ADR-004 deployments
├── ADR-006 (Validation Toolchain) → validates ADR-003 standards
├── ADR-007 (Docker Local Dev) → mirrors ADR-004 production patterns
├── ADR-008 (DevContainer CI Testing) → tests ADR-006 + ADR-003 locally
└── ADR-009 (DI with needle-di) → abstracts ADR-005, refactors ADR-004
```

For detailed cross-reference guidance, read `references/adr-graph.md`.
For architecture patterns and the code-to-ADR decision tree, read `references/architecture-patterns.md`.

## Summary Formats

When asked to summarize existing ADRs, choose format based on audience:

### Y-Statement (Executive)
> "In the context of {use case}, facing {concern}, we decided for {option} to achieve {quality}, accepting {downside}."

### Quick Reference (Dashboard)
```
# ADR-{NNN}: {Title}
**Status**: {status} | **Date**: {date}
**Problem**: {one sentence}
**Decision**: {one sentence with rationale}
**Impact**: {2-3 key consequences}
```

### MADR Minimal (Team)
Standard template with Context, Options, Outcome, and Key Consequences sections.

For complete summary format specifications, read `references/summary-formats.md`.

## Technology Radar Integration

When creating ADRs, classify technologies using the project's radar rings:

| Ring | Meaning | Example from project |
|------|---------|---------------------|
| **ADOPT** | Confident, production use | TypeScript, Astro, Biome, Cloudflare Workers |
| **TRIAL** | Experimenting, promising | Pulumi, Turso, Bun Runtime, TurboRepo |
| **ASSESS** | Worth exploring | Multi-cloud, Blue/Green deployments |
| **HOLD** | Moving away from | Gatsby, NPM, ESLint+Prettier, Terraform, K8s |

New ADRs should note where their technology choices land on the radar.

## Quality Checklist

Before finalizing any ADR, verify:

- [ ] **Why before how**: Context explains forces, not just solution
- [ ] **3+ genuine alternatives**: No strawman options
- [ ] **Honest trade-offs**: Negative consequences are real, not hedged
- [ ] **Related ADRs linked**: Cross-references to existing decisions
- [ ] **Decision drivers listed**: At least 5 concrete drivers
- [ ] **Active voice**: "We will" not "It was decided"
- [ ] **Quantified impacts**: Numbers where possible
- [ ] **Implementation tasks**: Concrete, actionable items
- [ ] **Template themes checked**: Reusability, cost, DX considered
- [ ] **Status correct**: Proposed for new, Accepted after review
- [ ] **Technology Radar**: Ring classification in header matches maturity

## Reviewing Existing ADRs

ADR collections degrade over time — truncated documents, stale implementation status, missing cross-references, inconsistent templates. Trigger a review when:

- Collection reaches a new multiple of 5 ADRs
- New team member is onboarding
- User asks to audit or review the ADR collection
- After creating 3+ ADRs in quick succession

**Review scope**: Document completeness, template consistency, content quality, cross-reference integrity, and Technology Radar alignment.

For the complete review checklist and parallel workflow for large collections, read `references/adr-review.md`.

## Maintaining the ADR README

After creating or reviewing ADRs, update `docs/adr/README.md` with:

1. **ADR Index**: Link list to all documents
2. **Technology Radar Table**: ADR number → Technology → Ring
3. **Y-Statement Summaries**: One-line executive summary per ADR
4. **Dependency Graph**: ASCII visualization of ADR relationships

These four sections let a newcomer understand the entire architecture in under 5 minutes without opening any individual ADR.
