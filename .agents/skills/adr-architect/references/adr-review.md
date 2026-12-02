# ADR Collection Review Process

## When to Trigger a Review

**Periodic**: Every quarter, or when the collection reaches a new multiple of 5 ADRs (5, 10, 15...).

**Event-driven triggers**:
- New team member onboarding (fresh eyes catch staleness)
- Major project milestone or release
- User says "review our ADRs", "are our ADRs up to date", "ADR health check"
- After creating 3+ ADRs in quick succession (consistency risk)
- When an ADR is referenced in conversation and seems outdated

## Review Checklist

Apply this checklist to each ADR in the collection. For collections of 8+ ADRs, group into parallel batches of 3-4.

### 1. Document Completeness
- [ ] Document is not truncated (verify final section ends properly, not mid-sentence)
- [ ] All standard sections present: Context, Decision Drivers, Options, Decision, Consequences, Implementation, Related Decisions, References
- [ ] Implementation checklist items reflect actual status (no false checkmarks)
- [ ] Footer summary line exists

### 2. Template Consistency
- [ ] Header format matches across collection (Date, Status, Technology Radar, Supersedes, Superseded by)
- [ ] Section headers use standardized names ("Context and Problem Statement" not just "Context")
- [ ] Decision Drivers formatted consistently (bolded names with descriptions)
- [ ] Consequences split into Positive/Negative/Neutral subsections

### 3. Content Quality
- [ ] Context explains forces and WHY, not just WHAT
- [ ] 3+ genuine alternatives with real pros/cons (no strawmen)
- [ ] Negative consequences are honest and specific (not hedged with "might" or "could")
- [ ] Impacts quantified where possible (performance numbers, cost estimates, timeline)
- [ ] Active voice throughout ("We will" not "It was decided")
- [ ] No outdated implementation status (checked items that aren't actually done)

### 4. Cross-Reference Integrity
- [ ] Related Decisions section exists and is populated
- [ ] All referenced ADR numbers actually exist
- [ ] Bidirectional: if ADR-005 references ADR-004, ADR-004 should reference ADR-005
- [ ] ADR dependency graph in README matches actual references

### 5. Technology Radar Alignment
- [ ] Every ADR has `**Technology Radar**: {RING}` in header
- [ ] Ring classification matches current project reality (not stale)
- [ ] HOLD items have migration path documented or referenced
- [ ] TRIAL items have success criteria for promotion to ADOPT

## Common Issues and Fixes

These issues were discovered during actual ADR reviews on this project:

| Issue | How to Detect | Fix |
|-------|--------------|-----|
| **Truncated content** | Last section ends mid-sentence or lacks closing | Complete the section, add missing subsections |
| **Inconsistent template** | Early ADRs (001, 002) use older format | Add missing sections (Decision Drivers, Related Decisions) |
| **Inaccurate tool counts** | "8 tools" claimed but only 4 documented | Update count to match documented tools |
| **Missing Technology Radar** | No radar classification in header | Add based on current maturity assessment |
| **Missing Related Decisions** | No cross-references to other ADRs | Analyze dependencies, add bidirectional links |
| **Strawman alternatives** | Options listed with obviously bad pros/cons | Rewrite with genuine trade-off analysis |
| **Stale implementation status** | Checkboxes marked done but work not completed | Audit against actual project state |
| **Terminology drift** | Same concept called different names across ADRs | Standardize on one term, update all instances |

## README Enhancement Checklist

After reviewing individual ADRs, update the collection README (`docs/adr/README.md`):

### Required Sections

**1. ADR Index** (basic link list — likely already exists)
```markdown
- [ADR-001: Project Structure](./0001-project-structure.md)
- [ADR-002: Astro Web Framework](./0002-astro-web-framework.md)
...
```

**2. Technology Radar Summary Table**
```markdown
| ADR | Technology | Ring |
|-----|-----------|------|
| ADR-001 | Bun, Monorepo, Biome | ADOPT |
| ADR-002 | Astro, Tailwind CSS v4 | ADOPT |
| ADR-004 | Pulumi, Cloudflare Workers | TRIAL |
...
```

**3. Y-Statement Summaries**
One-line summary per ADR using the Y-statement pattern. These let stakeholders scan the entire architecture in 2 minutes.

**4. ADR Dependency Graph**
ASCII visualization showing relationships. Copy from the current graph in `adr-graph.md` reference.

## Parallel Review Workflow

For collections of 8+ ADRs, batch the review:

**Batch 1 — Template & Structure**: Check all headers, section names, and completeness across the collection. This catches format inconsistencies.

**Batch 2 — Content Quality**: Review context sections, alternatives quality, and consequence honesty. This catches intellectual shortcuts.

**Batch 3 — Cross-References & Radar**: Verify all inter-ADR links are bidirectional and technology radar classifications are current.

**Batch 4 — README & Navigation**: Update summary tables, dependency graph, and ensure the collection entry point is comprehensive.

## Review Output

After completing a review, produce a brief changelog documenting:
- Number of ADRs reviewed
- Issues found per category (completeness, consistency, quality, cross-refs, radar)
- Changes made
- Items deferred for user decision

Format: Short markdown document, not an ADR itself. Reviews are operational, not architectural.
