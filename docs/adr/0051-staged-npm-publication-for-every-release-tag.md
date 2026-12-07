# ADR-051: Stage npm packages from CI at every release tag

**Date**: 2026-12-07
**Status**: Proposed; owner approved implementation
**Technology Radar**: TRIAL
**Supersedes**: In part [ADR-030](0030-npm-trusted-publishing.md), only its clauses that the hosted job publishes directly with `npm publish`, runs only for a stable `vX.Y.Z` tag, and leaves staging to a maintainer machine
**Superseded by**: None

## Context and Problem Statement

`v0.1.0-rc.3` was tagged and published as a GitHub Release, but npm showed no version of the three public companion packages. Two things stopped it:

- [ADR-030](0030-npm-trusted-publishing.md) lets the npm workflow run only for a stable `vX.Y.Z` tag, so a release candidate never reaches npm.
- [ADR-049](0049-validated-ci-release-tags.md) has tags created by a workflow, and a tag created with the workflow token starts no push-triggered workflow. So even a stable tag would wait for a maintainer to start the npm workflow by hand.

The owner asked for npm publication to happen automatically, with each version waiting on npmjs.com for approval.

## Decision Drivers

- Every release tag, candidate or stable, should reach npm without a manual dispatch.
- npm versions cannot be overwritten or reused, so a person still decides what becomes installable.
- Release candidates must not become the default install.
- No stored npm token: keep the OIDC trusted publisher from ADR-030.

## Considered Options

### Option 1: Stage every tag from CI; a maintainer approves (Chosen)

- **Pros**: Automatic from the tag; the smoke-tested CI tarball is the one approved; nothing is installable until a 2FA approval; npm allows staging for every trusted publisher, so the grant can drop direct publishing.
- **Cons**: Each version needs a maintainer to approve it on npmjs.com.

### Option 2: Stage candidates, publish stable versions directly

- **Pros**: Stable releases need no extra click.
- **Cons**: A stable tag would make an irreversible publication with no second look. The owner chose to review every version.

### Option 3: Keep the stable-only, manually dispatched workflow

- **Pros**: No change.
- **Cons**: Candidates never reach npm, and stable versions still need a manual dispatch.

## Decision

[**Release · 0 Create tag**](../../.github/workflows/release-tag.yml) dispatches `npm-release.yml` at every tag it creates, next to Release · 2a. The npm workflow accepts `vX.Y.Z` and `vX.Y.Z-rc.N` (positive `N` without a leading zero). It still verifies the tagged source, builds and smoke-tests the three tarballs, then runs `npm stage publish` for each with `--access public` and a dist-tag: `next` for a candidate, `latest` for a stable version. It never runs `npm publish`. A maintainer approves the staged versions on npmjs.com under **Staged Packages**, or with `npm stage approve`, with 2FA.

Provenance stays as in ADR-030: on when the run's own ref is the tag, which includes the dispatch from Release · 0. A tag created before this change, such as `v0.1.0-rc.3`, carries an older workflow that refuses candidates; it is staged once from `main`, without provenance.

## Consequences

### Positive Consequences

- **No forgotten publication**: every release tag ends in staged npm versions.
- **Human gate kept**: nothing becomes installable without a maintainer's 2FA approval.
- **Safe default install**: candidates sit under `next`, so `npm install` keeps giving the latest stable version.

### Negative Consequences

- **Approval chore**: three staged versions per tag wait for a maintainer; batch approval on npmjs.com takes one 2FA challenge.
- **Older tags lose provenance**: staging a pre-existing tag from `main` records no provenance.

### Neutral Consequences

- **Grant**: the trusted publisher needs no direct-publish permission; staging is always allowed.

## Related Decisions

- [ADR-030](0030-npm-trusted-publishing.md): OIDC trusted publishing, partly superseded here.
- [ADR-049](0049-validated-ci-release-tags.md): validated CI release tags, which now also start npm staging.

## References

- [npm staged publishing](https://docs.npmjs.com/staged-publishing/)
- [npm trusted publishers](https://docs.npmjs.com/trusted-publishers/)
- [npm trusted publishing runbook](../architecture/npm-trusted-publishing.md)
