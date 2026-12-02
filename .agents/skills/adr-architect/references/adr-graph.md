# ADR Cross-Reference Graph

## Dependency Map

This document tracks how ADRs relate to each other. Every new ADR must reference this graph to maintain architectural traceability.

## Current ADR Registry

| ADR | Title | Status | Date | Key Technology |
|-----|-------|--------|------|----------------|
| 001 | Monorepo Project Structure | Accepted | 2025-08-01 | Bun, Yarn, Biome, Husky |
| 002 | Astro Web Framework | Accepted | 2025-08-02 | Astro, React, Tailwind CSS |
| 003 | Package Configuration Standards | Accepted | 2025-08-03 | TSC, TypeScript References |
| 004 | Infrastructure as Code | Accepted | 2025-08-07 | Pulumi, Cloudflare, MISE |
| 005 | Remote DB for CI/CD Coordination | Accepted | 2025-08-11 | Turso, Drizzle ORM |
| 006 | Validation & Maintenance Toolchain | Accepted | 2025-08-17 | Syncpack, Knip, Manypkg |
| 007 | Docker Local Development | Accepted | 2025-08-23 | Docker, Caddy, Colima |
| 008 | DevContainer CI/CD Testing | Accepted | 2025-01-07 | gitlab-ci-local, Alpine |
| 009 | Dependency Injection with needle-di | Proposed | 2025-01-08 | needle-di v1.1.0, ES2022 decorators |

## Relationship Types

- **Foundation**: ADR provides base architecture that others build upon
- **Deploys via**: ADR uses another ADR's deployment mechanisms
- **Enforced by**: ADR's standards are validated by another ADR's tooling
- **Coordinates**: ADR provides coordination mechanisms for another
- **Mirrors**: ADR's local setup mirrors another ADR's production patterns
- **Tests**: ADR provides testing infrastructure for another's outputs

## Directed Graph

```
ADR-001 (Monorepo Structure)
│   Foundation for ALL subsequent ADRs
│
├──→ ADR-002 (Astro Web Framework)
│    ├── Deploys via: ADR-004 (Cloudflare adapter)
│    └── Tested by: ADR-008 (CI build pipeline)
│
├──→ ADR-003 (Package Config Standards)
│    ├── Enforced by: ADR-006 (Syncpack, Manypkg validation)
│    ├── Tested by: ADR-008 (CI lint/test pipeline)
│    └── Built on: ADR-001 (Bun, TypeScript base)
│
├──→ ADR-004 (Infrastructure as Code)
│    ├── Coordinates via: ADR-005 (Turso deployment locks)
│    ├── Mirrored by: ADR-007 (local Docker environment)
│    ├── Framework from: ADR-002 (Astro Cloudflare adapter)
│    └── Config from: ADR-003 (TypeScript build settings)
│
├──→ ADR-005 (Turso DB for CI/CD)
│    ├── Supports: ADR-004 (deployment lock management)
│    └── Local dev: ADR-007 (Docker-based Turso server)
│
├──→ ADR-006 (Validation Toolchain)
│    ├── Enforces: ADR-003 (package config standards)
│    ├── Integrates: ADR-001 (Husky git hooks)
│    └── Tested by: ADR-008 (CI validation pipeline)
│
├──→ ADR-007 (Docker Local Development)
│    ├── Mirrors: ADR-004 (production deployment patterns)
│    ├── Supports: ADR-002 (Astro dev server)
│    ├── Hosts: ADR-005 (local Turso database)
│    └── Base for: ADR-008 (DevContainer extends Docker)
│
└──→ ADR-008 (DevContainer CI Testing)
     ├── Tests: ADR-006 (validation toolchain in CI)
     ├── Validates: ADR-003 (package configs in CI)
     ├── Extends: ADR-007 (Docker infrastructure)
     └── Integrates: ADR-001 (Bun + TurboRepo in Alpine)

└──→ ADR-009 (Dependency Injection with needle-di)
     ├── Extends: ADR-001 (@ab-se/contracts package in monorepo)
     ├── Requires: ADR-003 (ES2022 TypeScript target, package exports)
     ├── Abstracts: ADR-005 (Turso DB through DI tokens)
     ├── Refactors: ADR-004 (deployment services as injectables)
     ├── Validated by: ADR-006 (toolchain checks DI patterns)
     └── Tested via: ADR-008 (CI runs demo.ts smoke tests)
```

## Common Cross-Reference Patterns

When creating a new ADR, check these common relationship patterns:

### If your ADR introduces a new tool or library:
- Reference ADR-001 for monorepo integration approach
- Reference ADR-003 for package configuration impact
- Reference ADR-006 for validation toolchain integration
- Consider ADR-008 for CI/CD testing requirements

### If your ADR affects deployment:
- Reference ADR-004 for Infrastructure as Code patterns
- Reference ADR-005 for deployment coordination locks
- Reference ADR-007 for local development parity
- Reference ADR-002 if web deployment is involved

### If your ADR changes development workflow:
- Reference ADR-001 for git hooks and tooling
- Reference ADR-007 for local environment impact
- Reference ADR-008 for CI testing impact
- Reference ADR-006 for validation integration

### If your ADR introduces a database or data store:
- Reference ADR-005 for Turso patterns and precedent
- Reference ADR-004 for infrastructure provisioning
- Reference ADR-007 for local Docker setup

## Determining Next ADR Number

The next available ADR number is: **ADR-010** (or higher if ADR-010 already exists).

Always check the `docs/adr/` directory for the latest number before creating.
