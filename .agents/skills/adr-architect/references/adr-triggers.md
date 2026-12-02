# ADR Trigger Guide: When Daily Work Becomes Architecture

## The Blast Radius Test

The single most reliable indicator for "does this need an ADR?" is **blast radius** — how many packages, developers, or environments does this change affect?

```
Single file     → Code decision    → No ADR
Single package  → Package decision → Usually no ADR
Multiple pkgs   → Cross-cutting    → Probably ADR
Whole monorepo  → Architectural    → Definitely ADR
Beyond monorepo → Strategic        → ADR + stakeholder review
```

**The monorepo promotion question**: If something gets promoted from a single package to the whole monorepo, that's a **definite ADR trigger**. The moment a local decision becomes a shared standard, it needs documented rationale because it now constrains every future package.

Analogy: a developer picking a chair for their own desk is a personal choice. The office manager standardizing chairs for the entire floor needs to explain why — that's the ADR.

## Trigger Categories

### Category 1: New ADR Required

These changes always need a new ADR, regardless of how small they feel in the moment.

**Tool/Framework Adoption**
- Adding a new build tool, linter, or formatter to root config
- Adopting a new framework for web, API, or CLI applications
- Introducing a runtime dependency that all packages will use
- Example from project: Biome replacing ESLint+Prettier (ADR-001), Astro replacing Gatsby (ADR-002)

**Infrastructure Changes**
- New cloud provider or service (database, CDN, auth)
- New deployment target or environment
- Changing the CI/CD pipeline structure
- Example from project: Pulumi for IaC (ADR-004), Turso for coordination (ADR-005)

**Structural Reorganization**
- Creating a new top-level directory category (apps/, services/, packages/)
- Splitting or merging packages
- Changing the package namespace or scoping strategy
- Example from project: entire monorepo structure (ADR-001)

**Pattern Establishment**
- Defining a new pattern that all packages must follow
- Establishing a new convention for configuration, testing, or deployment
- Introducing architectural patterns like DI, event-driven, or CQRS
- Example from project: package config standards (ADR-003), DI with needle-di (ADR-009)

**Monorepo-Wide Promotion**
- A tool proven in one package gets added to root `package.json`
- A TypeScript config change propagates from one `tsconfig.json` to the shared base
- A validation rule moves from one package's lint config to the monorepo-wide config
- A development workflow pattern becomes required for all packages (git hooks, scripts)
- A testing strategy becomes the standard across packages

**Why promotion always needs an ADR**: When something works locally in one package, it's validated against one context. Promoting it monorepo-wide means it must work for ALL contexts — different package types (libraries, services, web apps, CLIs), different developer workflows, different CI environments. The ADR captures why the promotion is justified and what trade-offs were accepted.

### Category 2: ADR Update or Supersession

These changes don't need a brand-new ADR but signal that an existing ADR's implementation or status has shifted.

**Significant version upgrades**
- Major version bump of a core tool (Bun 1.x → 2.x, TypeScript 5.x → 6.x)
- Migration to a new API version of a cloud service
- When upgrade changes behavior documented in existing ADR

**Decision reversal or evolution**
- Abandoning a tool that was in TRIAL (radar demotion)
- Promoting a tool from TRIAL to ADOPT (radar promotion)
- Switching deployment strategy within the same provider

**Scope expansion**
- Extending an existing pattern to cover new package types
- Adding new environments beyond what the original ADR planned

**Action**: Create a new ADR that supersedes the original. Reference what changed and why.

### Category 3: No ADR Needed (but document somewhere)

These changes are real work but don't cross the architecture threshold.

**Package-internal decisions**
- Choosing a utility library for one package only
- Internal refactoring that doesn't change package APIs
- Performance optimization within a single service
- Adding tests or improving coverage

**Configuration tweaks**
- Adjusting timeout values or retry counts
- Tuning Docker resource limits for development
- Minor CI/CD pipeline speed optimizations

**Dependency maintenance**
- Patch and minor version updates
- Replacing a utility function with an equivalent one
- Adding type definitions (@types/* packages)

**Bug fixes and feature work**
- Fixing a deployment script bug
- Adding a new API endpoint to an existing service
- Implementing a UI component within an established pattern

**Where to document**: PR description, commit messages, package CHANGELOG, or inline code comments. Not every decision needs an ADR — only architecturally significant ones.

### Category 4: Gray Zone (Ask the Developer)

When you detect these patterns, present the question rather than assuming:

**New shared dependency** (depends on coupling)
- If it's a utility like `lodash` — probably no ADR
- If it's an ORM, HTTP client, or state management — probably ADR
- Test: "Would removing this dependency require changes in 3+ packages?"

**TypeScript config changes** (depends on scope)
- Changing `strict` mode in base config — ADR (affects all packages)
- Adding a path alias in one package — no ADR
- Changing compilation target — ADR if monorepo-wide

**New script in root package.json** (depends on intent)
- One-off utility script — no ADR
- New validation step added to git hooks — likely ADR
- New deployment command — likely ADR

**Development environment changes** (depends on team impact)
- Adding a VS Code extension recommendation — no ADR
- Requiring a new system dependency (Docker, specific Node version) — ADR
- Changing the local development setup process — ADR

## Conversation Detection Patterns

When monitoring conversations, map phrases to trigger categories:

### Definite ADR phrases
- "Let's standardize on..." / "Every package should..."
- "I want to add X to the root package.json"
- "We should switch from X to Y across the project"
- "I'm adding a new package/service/app to the monorepo"
- "Let's change how we deploy/test/build"
- "This pattern worked well, let's use it everywhere"
- "We need a new environment for..."

### Probable ADR phrases
- "I think we should upgrade to major version X"
- "This tool isn't working, let's try something else"
- "Can we change the TypeScript config to..."
- "What if we restructured the packages to..."
- "Should we add this to the git hooks?"

### Clarification needed phrases
- "I'm adding a new dependency" (to one package or all?)
- "I want to change the configuration" (which config? how broad?)
- "Let's refactor this" (internal or cross-package?)
- "We need a better approach to X" (pattern change or implementation detail?)

### Suggest response template
When a gray zone trigger is detected:

> "This change to {what} would affect {scope}. Given that it touches {N packages / the root config / all developers}, it might be worth capturing as ADR-{next}. The key question is: will a future developer need to understand WHY this choice was made? Want me to draft it?"

## The 3-Question Quick Test

For any change, ask these three questions. If 2+ answers are "yes", it needs an ADR:

1. **Would reverting this require coordinated changes across multiple packages?**
   (Tests blast radius)

2. **Would a new team member ask "why did we do it this way?"**
   (Tests decision opacity)

3. **Does this constrain future technical choices?**
   (Tests architectural significance)

Examples:
- Adding Syncpack to git hooks: revert = multi-package (yes), why = yes, constrains = yes → **ADR**
- Fixing a typo in a config file: no, no, no → **No ADR**
- Adding lodash to one package: no, no, no → **No ADR**
- Promoting a test pattern to all packages: yes, yes, yes → **ADR**
- Major version bump of TypeScript: yes, maybe, yes → **ADR**
