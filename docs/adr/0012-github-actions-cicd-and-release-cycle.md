# ADR-012: Optimal-Speed GitHub Actions CI/CD and Clean Release Cycle

**Date**: 2026-12-02
**Status**: Accepted
**Technology Radar**: ADOPT
**Supersedes**: None
**Superseded by**: None

## Context and Problem Statement

A polyglot monorepo (`ADR-010`) containing Rust crates (`ap-relay`, `fill-executor`, `fake-user-client`), TypeScript packages (`login-lab`, `mcp-plugin`, Playwright E2E), JSON Schemas, and extensive Markdown documentation can quickly suffer from slow, expensive CI pipelines (15–30+ min Rust rebuilds on every doc edit) and ad-hoc, error-prone manual releases if not engineered for speed and reproducibility from day one.

Additionally, this project has hard security and compliance gates:
- Zero GPL/AGPL/LGPL dependencies (`WA-SEC-06`, Marketplace rules).
- Deterministic `--locked` Rust builds, SBOM generation, and container signing (`WA-OPS-01`).
- Multi-tier test plan (`09-test-plan.md`): fast unit/contract/canary tests on every PR vs. heavier browser E2E and k6 soak tests.

## Decision Drivers

- **Sub-5-Minute PR Feedback**: Fast checks (docs/links, lint, unit, contract, security audit) must complete in `< 3–5 min` on PRs; doc-only PRs must finish in `< 30 s`.
- **Zero Wasted Compute**: Path-based job filtering and aggressive dependency/compiler caching avoid rebuilding unchanged ecosystems.
- **Clean, Automated Release Cycle**: Semantic versioning, automated changelogs, reproducible multi-arch (`linux/arm64`, `linux/amd64`) artifacts, CycloneDX SBOMs, and GitHub Releases following GitHub best practices.
- **Supply-Chain & Security Hard Gates**: `cargo-deny` (license + CVE), `cargo-audit`, `--locked` builds, pinned GitHub Actions by commit SHA, and least-privilege `GITHUB_TOKEN` permissions.

## Considered Options

### Option 1: Path-Filtered GitHub Actions + `cargo-nextest`/`rust-cache` + `release-please` (Chosen)
- **Pros**: Native to GitHub; path filtering (`dorny/paths-filter`) skips Rust/Node jobs on doc-only PRs; `Swatinem/rust-cache` + `cargo-nextest` + `sccache` cut Rust CI times by 60–80%; `release-please` automates Conventional Commits → SemVer → `CHANGELOG.md` → GitHub Releases cleanly with a reviewable Release PR; easy SBOM + SLSA provenance + GHCR publishing.
- **Cons**: Requires team discipline on Conventional Commits (`feat:`, `fix:`, `docs:`, `chore:`) and maintaining `release-please-config.json`.

### Option 2: Monolithic Single-Job CI + Manual Git Tagging
- **Pros**: Simple initial YAML.
- **Cons**: Rebuilds Rust + Node + Playwright on every README edit; slow PR turnaround; manual changelogs and inconsistent release artifacts.

## Decision

We will implement a **tiered, path-filtered GitHub Actions CI/CD pipeline** and an **automated Conventional Commits release cycle** built on GitHub best practices:

### 1. Tiered CI Workflows (Optimal Execution Time)
- **Workflow 1 — PR Fast Gate (`.github/workflows/ci.yml`, target `< 4 min`):**
  - `concurrency: { group: ci-${{ github.ref }}, cancel-in-progress: true }` (cancels superseded PR runs immediately).
  - **`changes` job** (`dorny/paths-filter`): detects changes in `docs`, `rust`, `ts`, `contracts` (`schemas/`, `proto/`).
  - **`docs-check`** (always fast, `< 30 s`): validates zero broken local Markdown links and JSON Schema syntax.
  - **`rust-ci`** (only if `rust` or `contracts` changed): `cargo fmt --check`, `cargo clippy --all-targets -- -D warnings`, `cargo nextest run --locked` (unit, protocol, FUC, `T-SEC-01` canary), plus `cargo check --no-default-features` (verifies prod build excludes `local-dev`, `ADR-011`). Cached via `Swatinem/rust-cache`.
  - **`ts-ci`** (only if `ts` or `contracts` changed): `pnpm install --frozen-lockfile`, typecheck, lint, unit & schema contract tests. Cached via `actions/setup-node` (`cache: pnpm`).
  - **`security-supply-chain`** (if `rust` or `ts` changed): `cargo-deny check` (hard-fails on any GPL/AGPL/LGPL license or unpatched advisory) + `pnpm audit --prod`.
- **Workflow 2 — E2E & Integration (`.github/workflows/e2e.yml`, on `main` push + PR label `run-e2e` + nightly):**
  - Boots `infra/compose.local.yaml` (`ADR-011`) and runs Playwright browser E2E (`login-lab`), `T-SEC-05b` CDP isolation, and `T-SEC-04` replay tests.
- **Workflow 3 — Nightly Load & Soak (`.github/workflows/soak.yml`, scheduled / manual `workflow_dispatch`):**
  - Runs k6 load suite (`WA-PERF-07`) and 24 h Noise rekey soak tests against staging/ephemeral runners.

### 2. Clean GitHub Release Cycle
- **Branch & Commit Hygiene:** Protected `main` branch (require PR + passing CI + squash merge), Conventional Commits (`feat`, `fix`, `docs`, `chore`, `refactor`, `test`, `ci`) enforced on PR titles.
- **Automated Releases via `release-please` (`.github/workflows/release.yml`):**
  - Maintains an auto-updated Release PR aggregating Conventional Commits into `CHANGELOG.md` and SemVer bumps (`Cargo.toml` / `package.json`).
  - Merging the Release PR creates a signed Git tag (`vX.Y.Z`) and GitHub Release, triggering artifact builds:
    - Deterministic `--locked --no-default-features` multi-arch (`linux/arm64`, `linux/amd64`) distroless container images for `ap-relay` and `fill-executor` pushed to `ghcr.io/salir-se/grokbot-bitwarden/*`.
    - CycloneDX SBOM (`cargo-cyclonedx`) + GitHub Artifact Attestations (`actions/attest-build-provenance`, SLSA Level 2+).
- **Workflow Security Hygiene:** All third-party GitHub Actions pinned to full 40-char commit SHAs, explicit least-privilege `permissions:` per job, and Dependabot enabled for `cargo`, `npm`, and `github-actions`.

## Consequences

### Positive Consequences
- Doc-only PRs merge in `< 30 s`; Rust/TS PRs get full lint + test + license-audit feedback in `< 4 min`.
- Zero manual changelog or tagging errors; every release has reproducible multi-arch images, SBOM, and provenance attestation.
- Automatic GPL/AGPL/LGPL blocking protects Marketplace eligibility (`WA-SEC-06`).

### Negative Consequences
- Requires squash-merge + Conventional Commit PR titles for accurate `release-please` changelogs.
- Multi-arch `linux/arm64` + `linux/amd64` Docker builds run on release tags (using native GitHub ARM64 runners to avoid slow QEMU emulation).

## Implementation Requirements

### Immediate Tasks
- [ ] Add `.github/workflows/ci.yml` with path filters, `docs-check` (link + schema validator), and placeholder hooks for `rust-ci`, `ts-ci`, and `security-supply-chain`.
- [ ] Add `.github/workflows/release.yml` (`release-please`) + `release-please-config.json` + `.github/dependabot.yml`.
- [ ] Enable GitHub branch protection on `main` (require PR, passing `ci` status checks, squash merge).

## Related ADRs
- [ADR-010](./0010-polyglot-monorepo-structure.md) — Monorepo paths mapped to CI path filters.
- [ADR-011](./0011-local-first-single-laptop-runtime.md) — CI verifies `--no-default-features` prod builds and runs `compose.local.yaml` in E2E.
- [ADR-001](./0001-agent-access-protocol-transport.md), [ADR-007](./0007-self-hosted-hardened-ap-relay-with-presence.md).
