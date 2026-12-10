# ADR-021: Proposal-only release candidate policy

**Date**: 2026-12-02
**Status**: Proposed — owner-requested preparation; no publication, permission change or native activation is authorized by implementation.
**Superseded by**: In part by Proposed [ADR-049](0049-validated-ci-release-tags.md), only for the clause that release automation never creates a tag; candidate proposals are unchanged.

## Context

The roadmap targets the first public candidate `v0.1.0-rc.1`, but the initial release manifest invents a prior `0.1.0` and the existing action proposes `0.1.1`. There are no published releases or tags in the verified starting state. GitHub currently prohibits bot-created PRs despite the workflow's requested write permissions. A working candidate asset pipeline is still absent.

The actual pinned release-please 17.6.0 library honors human `Release-As` footers and mutable merged-PR override bodies over prerelease versioning. The existing pinned action's manifest/config path and deprecated `manifest-pr` CLI fail to forward a workflow-owned release override. Configuration flags alone therefore cannot establish a candidate-only guarantee.

## Decision

Retain release-please and the accepted CI/release architecture; do not edit the accepted decision's body. Initialize an empty release manifest and enforce only canonical `0.1.0-rc.N` versions, with the first counter one. Use prerelease versioning, draft/prerelease configuration and draft PRs. Human version directives and unsupported config/manifest shapes fail closed. A reviewed future policy must govern stable graduation or another version window.

Use the supported pinned `release-pr` CLI with manifest/config flags and an internal, validated `--release-as` candidate. The workflow-owned value freezes only proposal strategy; it is not permission to accept human overrides. Actual upstream CLI tests must show it wins over both a stable commit footer and stable merged-PR override text. No GitHub Release/tag command runs. Configuration flags alone are not a hard publication guard; proposal-only command selection is mandatory. This deliberately does not claim to bind future release creation from already merged PR or tag metadata.

Separate read-only repository qualification from a fresh write job. The latter materializes only the explicitly allowlisted, self-contained release helpers from the workflow's own commit, with no persisted checkout credentials. It never loads arbitrary target-commit source, project configuration, hooks, tests or lifecycle scripts. The helpers use built-in libraries only, fetch only the source-SHA-bound external tool manifest/lock, and validate reviewed exact hashes, regular-file set and size bounds before installing pinned Bun and a frozen production dependency tree without identity. Bun runs from the isolated tool directory with package auto-install and environment-file loading disabled; only the final CLI step receives the token. Both CLI streams are privately drained and errors remain failures. Trusted API reads reject stale main and independently validate the next counter from its source-bound manifest before invocation; upstream writes are not an atomic main-branch lock and proposals still require current-source review.

The lock is isolated outside app workspaces and does not change application licensing or artifacts. Preserve and inspect the [exact external-tool inventory](../../tools/release-please/README.md), including its permissive non-app-allowlist terms and SPDX data. This narrow treatment applies to the already-adopted release automation component only. It neither approves new application dependencies nor establishes notices for a compiled Bun runtime.

## Consequences and limits

The bot may still fail to create a PR while GitHub's repository setting disallows it; preparation must not mask that failure or silently change settings. The root package's development version does not establish a release. Proposal counters advance only when a reviewed candidate proposal records its version in the manifest.

Publishing remains blocked until complete native binary/platform/extension assets, integrity/provenance/notices, smoke/canary outcomes and artifact promotion are implemented and reviewed. Production native activation retains every existing fresh-human-approval, receiver/bootstrap, browser isolation and operator evidence gate. There is no new product feature flag.

## Validation and operator handoff

The initial config/manifest fails the real pinned upstream first-candidate assertion; the revised policy passes it. Actual 17.6.0 schema/strategy/CLI tests prove first and next RCs across fix/feature/breaking inputs, draft proposals, and precedence over the two stable override sources against synthetic SCM. Workflow tests execute its real input-verification, download and CLI helper files directly, constrain the exact workflow-commit file/import allowlist, and reject tampered/extra/symlink inputs, invalid source/counters, moved source and upstream failures while withholding diagnostics. All local formatting, coverage, docs, license, SOPS, audit and hook gates remain mandatory.

See the [operator runbook](../architecture/release-candidates.md) for the read-only verified GitHub restriction, local commands, recovery and publication/graduation gates. This preparation performs no real proposal, release, tag, deployment or account mutation.

## Qualified dependency refresh on 2026-12-06

The owner authorized fixing the isolated CI audit. The original 17.6.0 lock now reproduces a glob advisory through code-suggester. Release-please 17.12.0 removes that dependency, so the exact tool/schema pins and workflow-owned input hashes are updated together rather than overriding glob's incompatible major API or weakening the audit. The [current qualification and inventory](../../tools/release-please/README.md#ci-audit-remediation-2026-12-06) retains the same candidate-only contract, draft/override protections, Bun-only execution and fresh-job write boundary. This refresh does not authorize publication or change release policy.
