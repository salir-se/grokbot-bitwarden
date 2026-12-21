# ADR-053: Deliver the Chrome receiver to the Web Store from release tags

**Date**: 2026-12-21
**Status**: Proposed; owner requested implementation
**Technology Radar**: TRIAL
**Supersedes**: None
**Superseded by**: None

## Context and Problem Statement

The receiver was first published on the [Chrome Web Store](https://chromewebstore.google.com/detail/grok-bot-bitwarden-receiv/nnladafkbldkdndnelahofmgkdcldipd) by hand, as version 0.2.0. Three days later `main` was at 0.2.3 and recognized many more sign-in pages, while store users still had 0.2.0. The owner asked for CI to deliver the latest releases to the store.

## Decision Drivers

- A release should reach store users without a manual upload.
- A person decides when a release happens. A merge to `main` alone should not change what users run.
- The extension fills passwords, so store access must not depend on a stored key or share a runner with third-party packages.
- Google reviews every submission. CI must not discard a review in progress.

## Considered Options

### Option 1: Deliver from every release tag (Chosen)

- **Pros**: Reuses the tag that a person already creates for the binaries and npm; the tagged source has passed the full gate; the package can be traced to one commit.
- **Cons**: The store follows releases, not `main`, so the ZIP on the install page can be newer.

### Option 2: Deliver after every successful staging deployment

- **Pros**: The store follows `main` most closely.
- **Cons**: Each merged version bump would go to users without a release decision, and frequent submissions would collide with reviews.

### Option 3: Keep uploading by hand

- **Pros**: No store access from CI.
- **Cons**: This is how the store fell behind, and nothing links the uploaded file to a verified commit.

## Decision

[**Release · 0 Create tag**](../../.github/workflows/release-tag.yml) also dispatches [`webstore-release.yml`](../../.github/workflows/webstore-release.yml), **Release · 2c Publish Chrome extension**. It verifies the tagged source, packages the receiver without any publishing identity, and hands the ZIP and its receipt to a separate job. That job installs no dependencies. It checks the commit and hash, then uses version 2 of the Chrome Web Store API.

- **No stored key.** The job exchanges its GitHub identity for a ten-minute Google token that can only manage Web Store items.
- **Only newer versions are sent.** The receiver has its own version. A release that does not raise it succeeds and changes nothing.
- **Approval by Google publishes it.** The submission uses `DEFAULT_PUBLISH`. The listing keeps the visibility chosen in the dashboard.
- **CI never cancels or replaces a review.** If an older version is still in review, awaits publication, or the listing was taken down, the run fails and says what to do.

## Consequences

### Positive Consequences

- Every release tag carries its receiver to store users, from a verified commit.
- A leaked repository secret cannot publish an extension, because no store secret exists.

### Negative Consequences

- The owner must apply the [OpenTofu setup](../../infra/google/webstore/main.tf) and add its service account in the store dashboard once. Until then every tag shows a failed 2c run. The binaries and npm are unaffected.
- A release made during a review has to be retried by hand.
- Google does not document this keyless exchange for the store. It documents service account impersonation, which produces the same kind of token. The first real run has to confirm it.

### Neutral Consequences

- The ZIP on the install page still follows `main`. The setup prompt offers both.

## Related Decisions

- [ADR-049](0049-validated-ci-release-tags.md): validated CI release tags.
- [ADR-051](0051-staged-npm-publication-for-every-release-tag.md): npm publication from the same tags.

## References

- [Setup and recovery](../architecture/chrome-web-store-publishing.md)
- [Chrome Web Store API](https://developer.chrome.com/docs/webstore/using-api)
- [Service accounts for the Chrome Web Store API](https://developer.chrome.com/docs/webstore/service-accounts)
