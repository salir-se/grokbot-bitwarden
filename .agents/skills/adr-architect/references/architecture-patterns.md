# Architecture Patterns & Code-to-ADR Bridge

## When Code Decisions Become Architecture Decisions

Use the **blast radius test** from `adr-triggers.md` as the primary mechanism. Quick summary:

### Code-Level (NO ADR needed)
- Changes scoped to a single file or single package internals
- Utility library choices for one package only
- Bug fixes, performance tuning, minor dependency updates

### Architecture-Level (ADR NEEDED)
- Changes affecting multiple packages or the whole monorepo
- Introducing a new package, framework, runtime, or major library
- Establishing patterns that all packages must follow
- Promoting a local convention to a monorepo-wide standard
- Modifying the build pipeline, deployment process, or CI/CD structure

### Gray Zone (SUGGEST ADR, let user decide)
- New shared dependency (test: "would removing it require 3+ package changes?")
- TypeScript config changes to the shared base
- New root-level scripts intended for all developers
- Development environment changes requiring new system dependencies

## Established Architecture Patterns

These patterns are codified across the project's ADRs. Reference them when creating new ADRs to maintain consistency.

### Pattern: Centralized Shared + Per-Project Isolation
**Source**: ADR-004 (IaC), ADR-009 (DI)
**Structure**: Shared logic lives in `/deploy/` or `/packages/contracts/`, while each sub-project maintains its own specific configuration in local directories.
**Analogy**: Like a franchise — corporate provides the playbook, each location customizes the menu.

```
Shared (template):     /deploy/src/resources/  or  /packages/contracts/
Per-project (custom):  /web/artfulbits.se/infra/  or  /services/apis/src/providers/
```

### Pattern: Dual Execution Strategy
**Source**: ADR-006 (Validation), ADR-004 (Wrangler vs Pulumi)
**Structure**: Fast path for development, comprehensive path for CI/production.
**Analogy**: Like a quick health check vs. a full annual physical.

| Context | Fast Path | Comprehensive Path |
|---------|-----------|-------------------|
| Validation | Git hook (<30s) | Monthly CI report |
| Deployment | Wrangler (dev/staging) | Pulumi (production) |
| Testing | `bun test --watch` | Full CI pipeline |

### Pattern: Token-Based Boundaries
**Source**: ADR-009 (DI with needle-di)
**Structure**: Packages declare interfaces and tokens in `@ab-se/contracts`. Implementations registered at bootstrap. NoOp defaults enable isolated development.
**Analogy**: Like electrical outlets — the plug shape (token) is standardized, the appliance (implementation) can vary.

```typescript
// contracts/src/tokens.ts — the "plug shape"
export const LOGGER_TOKEN = token<Logger>('logger');

// logging/src/index.ts — the "appliance"
@injectable()
export class ConsoleLogger implements Logger { /* real */ }

// contracts/src/test-doubles/logger.noop.ts — the "test plug"
export class NoOpLogger implements Logger { /* does nothing */ }
```

### Pattern: Environment Mirroring
**Source**: ADR-007 (Docker), ADR-004 (IaC), ADR-008 (DevContainer)
**Structure**: Local development mirrors production: same subdomains, SSL/TLS, service routing.

| Aspect | Local (ADR-007) | Staging (ADR-004) | Production (ADR-004) |
|--------|----------------|-------------------|---------------------|
| Domain | `*.local.dev` | `*.artfulbits.one` | `artfulbits.se` |
| SSL | Caddy self-signed | Cloudflare managed | Cloudflare managed |
| Routing | Docker labels | DNS subdomains | DNS apex |

### Pattern: Script-Over-YAML
**Source**: ADR-008 (CI/CD), ADR-004 (deployment scripts)
**Structure**: Business logic lives in Bash/TypeScript scripts, not embedded in YAML configs. YAML only orchestrates.
**Analogy**: Like separating a recipe (script) from the oven settings (YAML).

```yaml
# .gitlab-ci.yml — just orchestration
test:
  script: ci/scripts/test.sh  # Logic lives HERE

# NOT this:
test:
  script:
    - bun install
    - turbo test
    - echo "generate coverage..."
    # 50 lines of inline logic
```

### Pattern: Demo as Living Documentation
**Source**: ADR-009 (DI demo.ts files)
**Structure**: Each library package includes a `demo.ts` that bootstraps the DI container and exercises the public API. Serves as both documentation and smoke test.

```bash
# Developer runs to understand any package:
cd packages/logging && bun run demo
```

## Anti-Patterns to Flag

When reviewing or creating ADRs, flag these known anti-patterns:

| Anti-Pattern | Signal | Correct Pattern | Source |
|-------------|--------|-----------------|--------|
| **Over-engineering** | K8s, complex orchestration for small scale | Simple Docker Compose | ADR-004, 007 |
| **Platform lock-in** | Using beta/preview features in production | Stable APIs with abstraction | ADR-005 |
| **YAML sprawl** | Business logic embedded in CI configs | Script-based pipeline pattern | ADR-008 |
| **Config fragmentation** | Per-package unique configurations | Unified standards from root | ADR-003 |
| **Manual enforcement** | Relying on code review for standards | Automated validation tools | ADR-006 |
| **Direct coupling** | Importing concrete classes across packages | Token-based DI boundaries | ADR-009 |
| **Push and pray** | Testing CI only by pushing to remote | Local CI with gitlab-ci-local | ADR-008 |

## Decision Tree for New Technology

When evaluating a new technology for the project:

```
1. Does it have TypeScript types/SDK?
   NO → HOLD (unless no alternative exists)
   YES ↓

2. Does it work with Bun runtime?
   NO → Can it run via Node.js compatibility?
        NO → HOLD
        YES → ASSESS (document limitation)
   YES ↓

3. Does it fit free-tier / small business budget?
   NO → Is there a cheaper alternative?
        YES → Evaluate alternative first
        NO → ASSESS with cost projection
   YES ↓

4. Can it be replicated in template projects?
   NO → Is it project-specific? Document why
   YES ↓

5. Does the team have skills for it?
   NO → Is learning cost justified?
        NO → Consider alternatives with existing skills
        YES → TRIAL with training plan
   YES → ADOPT candidate

6. Final check: Does it replace something in HOLD?
   YES → Document migration path in ADR
   NO → Document coexistence strategy
```
