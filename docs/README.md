# Documentation Index — Grok Bot Bitwarden Integration

All project documentation lives under `docs/`:

## 1. Specification Pack (`docs/spec/`)
- [Specification Overview](spec/README.md) — Implementer brief, constraints, assumptions register, glossary
- [01 — References](spec/01-references.md)
- [02 — Current State](spec/02-current-state.md)
- [03 — PRD](spec/03-prd.md)
- [04 — Requirements (FR / NFR / SEC)](spec/04-requirements.md)
- [05 — User Stories & Acceptance Criteria](spec/05-user-stories-acceptance.md)
- [06 — Tool Contracts & JSON Schemas](spec/06-tool-contracts.md)
- [07 — Architecture, Data Model, Flows & Invariants](spec/07-architecture.md)
- [08 — ADRs (Summary)](spec/08-adrs.md)
- [09 — Test Plan & Definition of Done](spec/09-test-plan.md)
- [10 — Interim Plan & Feature Request](spec/10-interim-and-feature-request.md)
- [11 — Gap Analysis & Primary-Source Research (G-01..G-21)](spec/11-gap-analysis-and-research.md)
- [Single-File Full Specification (v2)](bitwarden-grokbot-spec.md)

## 2. Architecture Decision Records (`docs/adr/`)
Extracted and structured via the `adr-architect` skill:
- [ADR Index, Technology Radar & Dependency Graph](adr/README.md)
- `ADR-001` through `ADR-009` (all 6 explicit ADRs enriched with v2 gap remediations + 3 triggered architectural ADRs for self-hosted `ap-relay`, browser CDP isolation, and `CredentialProvider` abstraction)

## 3. Requirements & Specification Brainstorming Analysis (`docs/brainstorming/`)
Generated via the `brainstorming-orchestrator` skill:
- [Executive Summary & Session Snapshot](brainstorming/README.md)
- [01 — Session State, Idea Tree & 7-Layer Analysis](brainstorming/01-session-state-and-idea-tree.md)
- [02 — Deep Analysis, Pre-Mortem & Security Stress-Tests](brainstorming/02-deep-analysis-and-stress-tests.md)
- [03 — MVP Slicing, Phased Roadmap & Open Decisions](brainstorming/03-mvp-slicing-roadmap-and-decisions.md)

## 4. Platform Integration Analysis (`docs/analysis/`)
- [Grok Bot Platform Integration Analysis](analysis/grokbot-platform-integration-analysis.md) — Analysis of `Grokbot Application Integration Specification.pdf` (1Password Nitro Enclave partner model vs. public MCP + Cursor Plugin framework and direct impact on `grokbot-bitwarden`)
