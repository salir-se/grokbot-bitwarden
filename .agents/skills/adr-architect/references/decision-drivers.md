# Recurring Decision Drivers

## Overview

These drivers appear repeatedly across the project's ADR collection. When creating new ADRs, evaluate the decision against these themes and include the relevant ones in the Decision Drivers section.

## Primary Drivers (appear in 5+ ADRs)

### Developer Experience (DX)
**Appears in**: ADR-001, 003, 004, 005, 006, 007, 008
**Pattern**: Every decision prioritizes reducing friction for developers — from onboarding to daily workflow to debugging.
**Key questions**:
- Does this reduce setup time for new developers?
- Does this simplify the daily development loop?
- Does this provide clear, fast feedback?

### Template Reusability
**Appears in**: ADR-001, 004, 005, 007, 008
**Pattern**: The entire monorepo serves as a reusable template for customer business projects. Decisions must be cloneable.
**Key questions**:
- Can this be replicated for a new customer project in under a day?
- Does this introduce dependencies that won't work in other contexts?
- Is the configuration self-documenting enough for template users?

### Cost Optimization / Minimalistic Cost
**Appears in**: ADR-002, 004, 005, 006, 007
**Pattern**: Small business budget constraints drive preference for free tiers, static hosting, and minimal infrastructure.
**Key questions**:
- Does this fit within free tier limits?
- What's the cost at x2, x5, x10, x100 scale?
- Does this reduce operational expenses vs. alternatives?

### TypeScript-First / Monorepo Coherence
**Appears in**: ADR-001, 003, 004, 005, 006, 008
**Pattern**: All tooling must be TypeScript-native or TypeScript-compatible. The monorepo shares a unified TypeScript configuration.
**Key questions**:
- Does this have TypeScript types and SDK?
- Does this integrate with the TSC build pipeline?
- Does this respect the @ab-se namespace and package standards?

## Secondary Drivers (appear in 3-4 ADRs)

### Cross-Platform Consistency
**Appears in**: ADR-001, 007, 008
**Pattern**: Development environment works identically on macOS (Colima) and Windows 11 (WSL2).
**Apply when**: Decision affects local development setup or tooling.

### Security and Operational Control
**Appears in**: ADR-004, 005, 006
**Pattern**: Role-based access, audit trails, secrets management via MISE, deployment locks.
**Apply when**: Decision affects deployment, access control, or data handling.

### Build Performance / Scalability
**Appears in**: ADR-001, 003, 006
**Pattern**: Incremental builds, TurboRepo caching, Bun performance optimizations.
**Apply when**: Decision affects build times or CI/CD pipeline duration.

### Development-Production Parity
**Appears in**: ADR-004, 007, 008
**Pattern**: Local environment should mirror production as closely as possible (SSL, subdomains, service routing).
**Apply when**: Decision affects environment configuration.

## Tertiary Drivers (appear in 1-2 ADRs but architecturally significant)

### Ecosystem Maturity
**Lesson from ADR-002**: Gatsby's declining community drove migration to Astro.
**Apply when**: Adopting new technology — assess community health and longevity.

### Team Skill Leverage
**Lesson from ADR-002**: React/TypeScript expertise influenced Astro over SvelteKit.
**Apply when**: Technology choice requires new skills vs. leveraging existing ones.

### CI/CD Agnostic
**Lesson from ADR-004**: Architecture supports GitLab/Jenkins per sub-project.
**Apply when**: Decision could create CI/CD platform lock-in.

### Multi-Cloud Flexibility
**Lesson from ADR-004**: Cloudflare-first but with provider abstraction layers.
**Apply when**: Decision creates cloud provider coupling.

## Anti-Patterns to Avoid

Based on rejected options across ADRs:

| Anti-Pattern | Example | Why Rejected |
|-------------|---------|--------------|
| Over-engineering | Kubernetes for small business (ADR-004) | Complexity exceeds scale |
| Platform lock-in | Cloudflare D1 in beta (ADR-005) | Maturity risk |
| Skill gap creation | SvelteKit adoption (ADR-002) | No team expertise |
| Tool fragmentation | Per-package configs (ADR-003) | Inconsistent DX |
| Manual enforcement | IDE-only validation (ADR-006) | Doesn't scale |

## Decision Driver Template

When listing drivers in a new ADR, use this format:

```markdown
## Decision Drivers

- **Developer Experience**: {How this affects daily development workflow}
- **Template Reusability**: {Whether this can be cloned for customer projects}
- **Cost Optimization**: {Budget impact and scaling cost projection}
- **TypeScript-First**: {Integration with TypeScript toolchain}
- **{Domain-specific driver}**: {Specific to this decision's context}
- **{Domain-specific driver}**: {Specific to this decision's context}
```

Aim for 5-8 drivers. The first 3-4 should be from the recurring themes above. The remaining 2-4 should be specific to the decision at hand.
