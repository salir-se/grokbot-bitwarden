# ADR-030: npm trusted publishing for the public companion

**Date**: 2026-12-03
**Status**: Proposed
**Technology Radar**: TRIAL
**Supersedes**: None
**Superseded by**: In part by Proposed [ADR-051](0051-staged-npm-publication-for-every-release-tag.md): the hosted job now stages every release tag, candidates included, for maintainer approval instead of publishing a stable tag directly

## Context and Problem Statement

The public Track 2 companion in `plugins/grok-bitwarden` is the package people can install. The monorepo root stays `private: true`, and the native controller binaries stay behind the standalone-runtime qualification. A stored npm token in CI would be a long-lived credential with permission to publish any package that token can reach. npm's current automation guidance is OpenID Connect trusted publishing, or a staged publish that a maintainer approves with 2FA.

[ADR-021](0021-proposal-only-release-candidate-policy.md) still limits the candidate workflow to draft `0.1.0-rc.N` proposals. A reviewed policy revision governs stable product graduation. This decision adds a separate publication path for the mcp, browser extension, and cli packages. It does not edit that candidate decision, create a tag, deploy Workers, or enable `credential_provider_bitwarden`.

## Decision Drivers

- **No stored publish credential**: The workflow holds no npm token and reads no repository secret for publication.
- **Exact artifact**: The job publishes the tarball it just smoke-tested, from the checked-out tag.
- **Track boundary**: The tarball is the public companion and the Apache-2.0 license. Secrets, key authority, and native binaries stay out.
- **Candidate policy**: Draft RC proposals remain in `.github/workflows/release.yml`.
- **Hosted identity**: npm trusted publishing requires a GitHub-hosted runner and `id-token: write`.
- **Maintainer control**: The npm grant is bound to one repository and one workflow filename, and the first publication is a human-configured step.
- **Provenance honesty**: Automatic provenance is attached on a tag push. A manual recovery of an older tag does not claim that attestation, because npm would record the dispatch commit.

## Considered Options

### Option 1: GitHub Actions OIDC trusted publishing (Chosen)

- **Pros**: Short-lived identity, no stored npm token, provenance on a real tag push, and the grant cannot be reused by another workflow filename.
- **Cons**: A maintainer must create the npm grant with 2FA, the first publication has a two-day window, and self-hosted runners cannot use this grant. Pushing a stable tag publishes the companion, so that push stays a reviewed maintainer act.

### Option 2: A stored granular npm token

- **Pros**: Familiar automation, and it can run on a self-hosted runner.
- **Cons**: The token is a long-lived secret. It can outlive the workflow that was meant to hold it, and it is the credential class npm is retiring for unattended publish.

### Option 3: Local npm stage plus interactive 2FA only

- **Pros**: A person inspects every candidate before it becomes public. No CI identity is required.
- **Cons**: Publication depends on a laptop session. There is no repeatable recovery for an existing tag, and the smoke-tested CI tarball is not the artifact that gets approved unless the maintainer repeats the pack.

## Decision

We will publish `@salir/grokbot-bitwarden-mcp`, `@salir/grokbot-bitwarden-extension`, and `@salir/grokbot-bitwarden-cli` from `.github/workflows/npm-release.yml`. The workflow triggers on a stable `vX.Y.Z` tag push and on `workflow_dispatch` with an existing tag. It checks the tag grammar, checks out that tag, runs `bun run verify`, rebuilds the three packages with Bun, smoke-tests the tarballs, and runs `npm publish` of those tarballs with `--access public --tag latest`.

The publish job permissions are `contents: read` and `id-token: write`. `NPM_CONFIG_PROVENANCE` is set only when the event is `push`. The job environment stays empty so the npm grant matches an empty environment name. Node is 24 and the npm CLI is 12.2.3. Bun comes from the repository `mise` pin through the same pinned `mise-action` as CI. Checkout and third-party actions stay pinned by commit.

The generated manifest omits `private`, sets `publishConfig.access` to `public`, and records `git+https://github.com/salir-se/grokbot-bitwarden.git`. The pack refuses secret directories, native controller binaries, private-key text, and a stored npm token assignment. The plugin contract runs against the extracted tarball.

Local staging remains available for a prerelease or for a machine where OIDC is unavailable. It is not an extra step in the hosted job.

## Consequences

### Positive Consequences

- **Short-lived publish identity**: A stolen workflow log does not contain an npm token that can publish later.
- **Bounded package**: Installers receive the public companion, and the private monorepo is not the published package.
- **Recoverable tag**: An existing tag can be published again only when that version is still absent from the registry, without moving the tag.

### Negative Consequences

- **Human grant**: Publication fails until a maintainer saves the trusted-publisher settings and completes a publish within two days.
- **Stable tag is the publish act**: The workflow will publish if a matching stable tag is pushed. ADR-021 still requires a reviewed policy revision before that graduation. This file does not authorize pushing `v0.1.0` by itself.
- **Dispatch provenance**: A manual recovery has no automatic npm provenance, because the attestation would name the newer workflow commit.

### Neutral Consequences

- **Separate from Workers**: Cloudflare publication stays on its own promotion workflow and token.
- **Registry names**: The packed filenames are `salir-grokbot-bitwarden-mcp-$VERSION.tgz`, `salir-grokbot-bitwarden-extension-$VERSION.tgz`, and `salir-grokbot-bitwarden-cli-$VERSION.tgz`.

## Implementation Requirements

### Immediate Tasks

- [x] Add the hosted workflow, the pack and smoke commands, and tests for the tag grammar, OIDC permissions, and tarball contract.
- [ ] A maintainer authorizes `salir-se` / `grokbot-bitwarden` / `npm-release.yml` with an empty environment and direct publishing.
- [ ] A reviewed candidate-policy revision decides when a stable tag may be pushed.

### Future Considerations

- [ ] Retire any maintainer-local npm token after one real OIDC publication succeeds.
- [ ] Record the registry integrity next to the smoke-tested tarball for the published version.

## Related Decisions

- **[ADR-012](0012-github-actions-cicd-and-release-cycle.md)**: CI remains the verification gate. This workflow runs that gate on the tag before publication.
- **[ADR-018](0018-verified-worker-artifact-promotion.md)**: Worker promotion stays a separate credentialed path.
- **[ADR-021](0021-proposal-only-release-candidate-policy.md)**: Draft RC proposals stay proposal-only. This decision does not revise stable graduation.
- **[ADR-022](0022-standalone-runtime-distribution-policy.md)**: Native binaries remain unpublished by this package.
- **[ADR-028](0028-authenticated-grok-companion-integration.md)**: The published bits are the non-secret companion.
- **[ADR-031](0031-independent-test-pyramid-jobs-and-timing-evidence.md)**: The tag verification uses the repository test gate.

## References

- [npm trusted publishers](https://docs.npmjs.com/trusted-publishers/)
- [npm staged publishing](https://docs.npmjs.com/staged-publishing/)
- [Public companion runbook](../architecture/npm-trusted-publishing.md)

---

*The public Track 2 companion publishes from a smoke-tested tarball with GitHub OIDC, and the candidate workflow stays proposal-only.*
