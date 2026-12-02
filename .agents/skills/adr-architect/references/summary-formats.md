# ADR Summary Formats Reference

## Format Selection Guide

| Audience | Format | Length | When to Use |
|----------|--------|--------|-------------|
| Executive / Stakeholder | Y-Statement | 1-2 sentences | Quick briefings, email updates |
| Team (daily reference) | Quick Reference | ~10 lines | README dashboards, sprint planning |
| New team member | MADR Minimal | ~30 lines | Onboarding docs, wiki pages |
| Full review | Complete ADR | Full document | Architecture reviews, audits |

## Y-Statement Format

**Template**:
> "In the context of {use case/challenge}, facing {primary concern/constraint}, we decided for {chosen option} to achieve {primary quality attribute}, accepting {key trade-off}."

**Examples from project ADRs**:

**ADR-001**:
> "In the context of a multi-application TypeScript project requiring shared code and consistent tooling, facing the need for scalable structure with efficient dependency management, we decided for a monorepo with Bun/Yarn to achieve atomic cross-component changes and unified developer experience, accepting increased repository size and CI/CD complexity."

**ADR-002**:
> "In the context of migrating a company website from Gatsby's declining ecosystem, facing the need for static-first performance while leveraging existing React/TypeScript skills, we decided for Astro's islands architecture to achieve zero-JS-by-default performance with selective hydration, accepting a smaller plugin ecosystem and Astro-specific learning curve."

**ADR-004**:
> "In the context of managing multi-environment deployments for a small business monorepo, facing the need for TypeScript-native IaC with template reusability, we decided for a hybrid Pulumi architecture with centralized shared logic and per-sub-project isolation to achieve consistent deployment patterns and cost-effective scaling, accepting Pulumi learning curve and initial setup complexity."

**ADR-005**:
> "In the context of preventing concurrent deployment conflicts across monorepo sub-projects, facing the need for business-controlled deployment freezes and audit trails, we decided for Turso SQLite-on-cloud to achieve atomic lock operations with comprehensive deployment history, accepting an external service dependency on a relatively new platform."

## Quick Reference Format

**Template**:
```markdown
# ADR-{NNN}: {Title}
**Status**: {status} | **Date**: {date}

**Problem**: {One sentence describing the architectural challenge}

**Decision**: {One sentence: what was chosen + primary rationale}

**Impact**:
- ✓ {Top positive consequence}
- ✓ {Second positive consequence}
- ✗ {Top negative consequence}

**Alternatives**: {Comma-separated list of rejected options}
```

**Example — ADR-007**:
```markdown
# ADR-007: Docker-based Local Development Environment
**Status**: Accepted | **Date**: 2025-08-23

**Problem**: Multiple services competing for ports with no HTTPS support, creating platform-specific development inconsistencies.

**Decision**: Docker Compose with Caddy reverse proxy for automatic subdomain routing and SSL/TLS, with cross-platform bootstrap scripts.

**Impact**:
- ✓ Eliminates port conflicts via *.local.dev subdomain routing
- ✓ Development-production parity with local HTTPS
- ✗ Docker dependency adds platform complexity and resource consumption

**Alternatives**: nginx-proxy, platform-specific dev servers, Traefik, Kubernetes (minikube)
```

## MADR Minimal Format

**Template**:
```markdown
# {Short Descriptive Title}

## Context and Problem Statement
{2-3 sentences: what challenge, key constraints, integration points}

## Considered Options
- {Option 1 - chosen}
- {Option 2}
- {Option 3}

## Decision Outcome
Chosen option: "{Option 1}", because {1-2 sentence justification}.

## Key Consequences
- **Positive**: {Primary benefits}
- **Negative**: {Main trade-offs}
```

**Example — ADR-006**:
```markdown
# Monorepo Validation and Maintenance Toolchain

## Context and Problem Statement
Our growing monorepo needs automated validation to prevent version drift, dead code accumulation, and package boundary violations. Manual enforcement becomes impractical beyond 10+ packages with multiple contributors.

## Considered Options
- Comprehensive toolchain (Syncpack, Manypkg, Knip, NCU)
- Custom validation scripts
- Minimal validation (Syncpack only)
- IDE-based validation only

## Decision Outcome
Chosen option: "Comprehensive toolchain", because specialized tools provide complete coverage of monorepo validation needs while integrating with existing Bun/TypeScript workflow and Husky git hooks.

## Key Consequences
- **Positive**: Automated quality assurance, early problem detection, scalable enforcement, security via dependency analysis
- **Negative**: Four additional tool dependencies, initial configuration investment, alpha tool risk (Syncpack)
```

## Technology Radar Summary Format

When summarizing ADRs for technology radar updates:

```markdown
### {Technology Name} — {ADOPT|TRIAL|ASSESS|HOLD}
*Source: ADR-{NNN}*
- **What**: {One line description}
- **Why**: {Decision rationale in one line}
- **Status**: {Current adoption state}
- **Watch**: {Key risk or evolution to monitor}
```

**Example**:
```markdown
### Turso (SQLite-on-cloud) — TRIAL
*Source: ADR-005*
- **What**: Cloud-hosted SQLite for CI/CD deployment coordination and lock management
- **Why**: Cost-effective (free tier sufficient), TypeScript-native, SQLite-compatible for local dev
- **Status**: Implementing for deployment lock management, monitoring reliability
- **Watch**: Service maturity, Cloudflare D1 as potential future alternative
```
