# ADR-049: Release tags created by a validated CI workflow

**Date**: 2026-12-07
**Status**: Proposed; owner approved implementation
**Technology Radar**: TRIAL
**Supersedes**: In part [ADR-021](0021-proposal-only-release-candidate-policy.md), only its clause that release automation never creates a tag
**Superseded by**: None

## Context and Problem Statement

The first candidate, `0.1.0-rc.1`, is merged on `main` and every CI lane is green, but no `v0.1.0-rc.1` tag exists. [ADR-021](0021-proposal-only-release-candidate-policy.md) keeps release automation proposal-only: the candidate workflow opens a draft pull request and never tags, so a person was expected to push the tag by hand. Agent sessions cannot do that here: the session proxy answers both a Git tag push and the REST tag/ref API with HTTP 403. A hand-made tag also has no check that its version matches the manifests, that it is newer than the tags before it, or that it does not collide with a tag on another line.

The owner asked for release tags to be created by a CI workflow that validates the version first, including for hotfix branches.

## Decision Drivers

- Only commits that already passed the full CI result can be tagged.
- A version is tagged once, and a commit gets at most one release version.
- An older commit never gets a higher version than a newer commit on the same line, and a hotfix never leapfrogs the next release line.
- Least privilege: one job holds `contents: write`, and it runs no repository code.
- Keep the existing tag-push behaviour of the release build, and keep publication a human decision.

## Considered Options

### Option 1: A dispatched workflow with a pure policy script (Chosen)

`Release · 0 Create tag` runs the policy from `main`'s own checkout, checks the commit's CI result, creates an annotated tag through the GitHub API in a job without a checkout, then dispatches the release build at the new tag.

### Option 2: Keep tagging manual

Nothing validates a hand-made tag, and the agent session cannot create one at all.

### Option 3: Let release-please create tags and releases

This changes the reviewed proposal-only command boundary of ADR-021 and its tests, and release-please has no hotfix-line rule.

## Decision

Add `.github/workflows/release-tag.yml` (**Release · 0 Create tag**), started only by `workflow_dispatch` from `main`, with inputs `ref` (`main`, `hotfix/NAME` or a full commit SHA), an optional `version` (default: `package.json` at that commit) and `dry_run`.

`scripts/release-tag-policy.ts` decides. Its core is pure and receives the existing `v*` tags, both manifests at the commit, the `origin/main` and `origin/hotfix/*` heads and an ancestry relation. Checks run in this order and the first failure is reported as one code:

1. The version is plain SemVer 2.0 (`X.Y.Z` or `X.Y.Z-prerelease`, no `v`, no build metadata). Precedence is implemented in the script, so `0.1.0-rc.1 < 0.1.0-rc.2 < 0.1.0-rc.10 < 0.1.0`.
2. It equals the root `package.json` version and the Grok companion `plugin.json` version at the commit.
3. The tag does not exist, and the commit carries no other `v*` tag.
4. The commit is reachable from `origin/main` or an `origin/hotfix/*` branch.
5. For every existing tag: a tag on an older commit of the same history has a lower version, and a tag on a newer commit that contains this one has a higher version.
6. A hotfix commit not on `main` continues the highest tag in its history (its base). It may not reach or pass any newer release line's tag that is not in its history, and it keeps the base's major.minor.

The `validate` job (contents and checks read-only) also requires the latest `CI result · all lanes + combined coverage` check run for the commit to have succeeded. `CI · Checks` now also runs on `hotfix/*` pushes and pull requests, so hotfix commits get that result. The `tag` job alone holds `contents: write`, re-checks that the tag is still absent and creates the tag object and ref. A tag created with the workflow token starts no push-triggered workflow, so the `assemble` job (`actions: write`) dispatches `Release · 2a Assemble binaries` at the new tag. Under dispatch the tag is the run's own ref and commit, so the release build, its provenance builder id and its draft release work exactly as on a tag push, and the push trigger stays unchanged. A draft for a prerelease tag is marked as a prerelease. Publication of the draft stays a human step.

`Release · 2b Publish npm` is not dispatched automatically. Whether npm trusted publishing accepts a run dispatched by the workflow token is not verified, and an npm version cannot be withdrawn. For a stable tag a maintainer dispatches it with *Use workflow from* set to that tag. npm provenance is now requested whenever the run's own ref is the published tag, so that dispatch keeps provenance.

## Consequences

### Positive Consequences

- Every release tag is checked against the manifests, every existing tag and the CI result before it exists.
- Hotfix lines from `hotfix/*` branches are supported without version conflicts.
- Agents and maintainers use the same reviewed path, and a dry run shows the decision without writing.

### Negative Consequences

- GitHub Actions must be allowed to create tags with the workflow token. A tag ruleset that blocks the token would make the `tag` job fail.
- A dispatched release build uses the workflow file at the tagged commit. Tags on commits older than this decision, such as `v0.1.0-rc.1`, get the older draft step that does not mark prereleases; mark those when reviewing the draft.
- Stable npm publication stays a separate manual dispatch.

### Neutral Consequences

- Tags pushed by hand still trigger the release build and npm workflows as before. This decision does not block them; it gives the validated path.
- No feature flag or dependency is added.

## Implementation Requirements

- Test every rule with positive and negative cases, diverged hotfix scenarios, prerelease ordering and a real Git repository with annotated and lightweight tags.
- Test the workflow structure: dispatch-only trigger, SHA-pinned actions, per-job permissions, dry-run gating, inputs only through environment variables, and the unchanged tag-push trigger of the release build.

## Related Decisions

- [Proposal-only candidate policy](0021-proposal-only-release-candidate-policy.md) still governs how candidate pull requests are proposed.
- [CI/CD and release cycle](0012-github-actions-cicd-and-release-cycle.md) keeps release-please and GitHub Actions.
- [npm trusted publishing](0030-npm-trusted-publishing.md) keeps the workflow file name and OIDC publication.

## References

- [Release candidates and tags runbook](../architecture/release-candidates.md#release-tags)
- [CI/CD map](../architecture/ci-cd.md)
- [Semantic Versioning 2.0.0](https://semver.org/spec/v2.0.0.html)
