# ADR-012: Optimal-Speed GitHub Actions CI/CD and Clean Release Cycle

**Date**: 2026-12-02
**Status**: Accepted
**Technology Radar**: ADOPT
**Supersedes**: None
**Superseded by**: In part by Accepted [ADR-031](0031-independent-test-pyramid-jobs-and-timing-evidence.md) for the single test-step execution arrangement only.

## Context and Problem Statement

With the monorepo standardized on **Bun + TypeScript** and **`mise`** (`ADR-010`, `ADR-011`), our CI/CD pipeline can achieve dramatically faster feedback loops (`< 45 s` on PRs) while still enforcing strict security, permissive-license, contract, and reproducible release gates (`WA-OPS-01`, `WA-SEC-06`).

## Decision Drivers

- **Sub-Minute PR Feedback**: Doc-only PRs complete in `< 20 s`; full code PRs (native `bun fmt --check` + `bun check` + `bun test` + `bun audit` + license/SOPS gates) complete in `< 30–45 s`.
- **Zero Drift Between Local & CI**: CI installs the exact same tool versions from `mise.toml` via `jdx/mise-action` and runs the exact same `mise run ...` tasks developers run locally.
- **Clean, Automated Release Cycle**: Conventional Commits + `release-please` automate SemVer bumps, `CHANGELOG.md`, GitHub Releases, standalone compiled `bun build --compile` binaries (`linux-arm64`, `linux-x64`), CycloneDX SBOMs, and GitHub Artifact Attestations (SLSA).
- **Supply-Chain & Security Hard Gates**: Frozen lockfile (`bun install --frozen-lockfile`), permissive-license gate (hard-fail on GPL/AGPL/LGPL), least-privilege `permissions:`, and Dependabot.

## Considered Options

### Option 1: Path-Filtered GitHub Actions + `jdx/mise-action` + Bun + `release-please` (Chosen)
- **Pros**: Native to GitHub; `dorny/paths-filter` skips code checks on doc-only PRs; `jdx/mise-action` caches tools from `mise.toml`; `bun` install + Biome + `tsc` + `bun test` finishes in seconds; `release-please` delivers a clean, reviewable Release PR → tag → GitHub Release + signed artifacts.
- **Cons**: Requires Conventional Commit PR titles (`feat:`, `fix:`, `docs:`, `chore:`) and squash merges on `main`.

### Option 2: Unfiltered Monolithic CI + Manual Tagging
- **Pros**: Minimal initial YAML.
- **Cons**: Wastes runner minutes on doc edits; manual changelogs and inconsistent release artifacts.

## Decision

We will implement a **tiered, path-filtered GitHub Actions CI/CD pipeline** backed by `mise.toml` and **`release-please`**:

### 1. Tiered CI Workflows
- **Workflow 1 — PR Fast Gate (`.github/workflows/ci.yml`, target `< 60 s`):**
  - `concurrency: { group: ci-${{ github.ref }}, cancel-in-progress: true }`.
  - **`changes` job** (`dorny/paths-filter`): detects changes in `docs`, `code` (`packages/`, `schemas/`, `package.json`, `bun.lock`, `biome.json`, `tsconfig*.json`, `mise.toml`).
  - **`docs-check`** (always fast, `< 20 s`): validates zero broken local Markdown links across `docs/` and valid JSON in `schemas/`.
  - **`code-check`** (runs when `code` changed): installs tools via `jdx/mise-action` (`mise.toml`), runs `bun install --frozen-lockfile`, `mise run lint` (Biome), `mise run typecheck` (`tsc --noEmit`), `mise run test` (`bun test`), and permissive-license check (hard-fail on GPL/AGPL/LGPL).
- **Workflow 2 — E2E & Integration (`.github/workflows/e2e.yml`, on `main` push + `run-e2e` PR label + nightly):**
  - Boots `infra/compose.local.yaml` (`ADR-011`) and runs **Flashwright** browser E2E (`login-lab`), `T-SEC-05b` CDP isolation, and `aac` v0.11.0 interop tests.
- **Workflow 3 — Release Automation (`.github/workflows/release.yml`):**
  - Runs `googleapis/release-please-action` on `main` using `release-please-config.json`.
  - On release tag creation, builds standalone `bun build --compile` binaries (`linux-arm64`, `linux-x64`), generates SBOM, attaches SLSA build provenance (`actions/attest-build-provenance`), and uploads to the GitHub Release.

### 2. GitHub Repository Hygiene & Local Git Hooks
- **Local Git Hooks (`lefthook` via `mise.toml` + `lefthook.yml`)**: `pre-commit` automatically formats/lints staged files (`stage_fixed: true`), runs strict TypeScript typechecks, `bun test`, and docs link checks; `pre-push` enforces the full quality gate (lint, typecheck, test, docs links, permissive-license audit) before code reaches GitHub.
- `.github/dependabot.yml` enabled for `npm` (Bun `package.json`) and `github-actions` (weekly).
- Branch protection on `main`: require PR, passing `ci` status checks, and squash merge with Conventional Commit PR titles.

## Consequences

### Positive Consequences
- Identical local (`mise run check`) and CI commands eliminate "works on my machine" drift.
- Sub-minute PR feedback keeps iteration fast and GitHub Actions cost minimal.
- Clean, automated, auditable GitHub Releases with zero manual changelog editing.

### Negative Consequences
- Contributors must follow Conventional Commits for PR titles and install `mise` (one-line installer) for pinned tooling.

## Implementation Requirements

### Immediate Tasks
- [x] Create `.github/workflows/ci.yml`, `.github/workflows/e2e.yml`, `.github/workflows/release.yml`, `release-please-config.json`, `.release-please-manifest.json`, and `.github/dependabot.yml`.
- [ ] Expand `.github/workflows/e2e.yml` with `packages/login-lab` + Flashwright browser fill + `aac` v0.11.0 interop tests as packages land.
- [ ] Enable GitHub branch protection on `main` requiring `docs-check` and `code-check`.

## Related ADRs
- [ADR-010](./0010-polyglot-monorepo-structure.md) — Bun + TypeScript monorepo layout.
- [ADR-011](./0011-local-first-single-laptop-runtime.md) — Local-first `mise` tasks reused directly in CI.
