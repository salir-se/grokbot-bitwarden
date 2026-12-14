# npm trusted publishing for the public companion

[Candidate proposals](release-candidates.md) · [ADR-030](../adr/0030-npm-trusted-publishing.md) · [ADR-051](../adr/0051-staged-npm-publication-for-every-release-tag.md) · [Workflow](../../.github/workflows/npm-release.yml)

The first public registry publication covers three packages.

| Package | What the tarball smoke verifies |
| --- | --- |
| `@salir/grokbot-bitwarden-mcp` | The extracted plugin bundle passes its contract and reports the package identity. [Configure the reserved endpoint](../../plugins/grok-bitwarden/README.md#configure-the-connector-before-use) before connecting. |
| `@salir/grokbot-bitwarden-extension` | A permission-free Manifest V3 descriptor loads with the correct version. Website discovery and filling require the [separate trusted staging receiver](../../packages/browser-receiver/README.md#hosted-enrollment-artifact-and-protected-input-components). |
| `@salir/grokbot-bitwarden-cli` | The CLI prints its published version. Its [decision-only Preview](../../packages/cli/README.md) requires separate operator enablement. |

GitHub Actions stages the smoke-tested tarballs on npm with OpenID Connect at every release tag. A maintainer must approve the staged version on npmjs.com with 2FA before anyone can install it. The job requests `id-token: write` on a GitHub-hosted `ubuntu-24.04` runner, uses Node 24 and npm CLI 12.2.3, and builds with the repository's pinned Bun. It reads no stored npm token and performs no `npm login`.

`bun run deploy:staging` publishes Workers `grokbot-bitwarden-ap-relay-staging` and `grokbot-bitwarden-mcp-plugin-staging` from a maintainer machine. `.github/workflows/deploy.yml` publishes that same pair from `main` when `environment` is `staging` and `dry_run` is false. Presence stays empty and the Tail Worker stays detached.

```mermaid
flowchart TD
  tag[Release · 0 dispatch at a new tag, a tag push, or a dispatch for an existing tag] --> accept[Accept vX.Y.Z or vX.Y.Z-rc.N]
  accept --> verify[Verify the tagged source with the shared verify workflow]
  verify --> pack[Build mcp, extension, and cli tarballs]
  pack --> smoke[Smoke-test those tarballs]
  smoke --> stage[Stage them with GitHub OIDC: next for rc.N, latest for stable]
  stage --> approve[A maintainer approves on npmjs.com with 2FA]
```

This workflow leaves the candidate PR workflow and `credential_provider_bitwarden` on their existing gates. Every release tag stages the three packages above; approval on npmjs.com publishes them. Staging Workers are published separately by `bun run deploy:staging` and by `deploy.yml`. The [candidate policy](release-candidates.md) still requires a reviewed policy revision before calling the product generally available.

## Configure npm once

A package maintainer opens npm access settings for each of `@salir/grokbot-bitwarden-mcp`, `@salir/grokbot-bitwarden-extension`, and `@salir/grokbot-bitwarden-cli`, and authorizes this GitHub Actions trusted publisher with interactive 2FA:

| Setting | Value |
| --- | --- |
| Organization or user | `salir-se` |
| Repository | `grokbot-bitwarden` |
| Workflow filename | `npm-release.yml` |
| Environment | Leave empty |
| Allowed actions | Staging (`npm stage publish`) is always allowed and is all the workflow needs. Leave direct publishing and dist-tag management off |

Complete the first successful publication within two days of creating the grant, or create the grant again. The generated manifest repository URL remains `git+https://github.com/salir-se/grokbot-bitwarden.git`. See [npm trusted publishers](https://docs.npmjs.com/trusted-publishers/).

npm trusted publishing currently excludes self-hosted runners. `npm whoami` does not show whether the OIDC grant is in place. A grant for another repository or another workflow filename cannot publish this package.

## Publish

1. Land the companion version in `package.json` and `plugins/grok-bitwarden/.cursor-plugin/plugin.json` through a reviewed change. Run `bun run verify`.
2. Create the tag with [**Release · 0 Create tag**](release-candidates.md#release-tags). It starts this workflow at the new tag on its own, for a candidate `vX.Y.Z-rc.N` and for a stable `vX.Y.Z`. A tag created by the workflow token starts no push-triggered workflow, which is why Release · 0 dispatches this one. A tag pushed by a person still starts it directly.
3. Follow the [npm release workflow](https://github.com/salir-se/grokbot-bitwarden/actions/workflows/npm-release.yml) (**Release · 2b Publish npm** in the Actions tab). The `Tag` job accepts `vX.Y.Z` and `vX.Y.Z-rc.N` and chooses the dist-tag: `next` for a candidate, `latest` for a stable version. The shared [`verify-source.yml`](../../.github/workflows/verify-source.yml) runs `bun run verify` against the tag. The npm job then checks the version, runs `bun run build:public-packages -- --version "$VERSION"`, runs `bun run smoke:public-packages`, and stages those exact tarballs:

   ```bash
   npm stage publish ".output/public-npm/mcp/package/salir-grokbot-bitwarden-mcp-$VERSION.tgz" --access public --tag "$DIST_TAG"
   ```

4. Approve the three staged versions on npmjs.com under **Staged Packages** (one 2FA challenge covers a batch), or with `npm stage approve <stage-id>`. Reject a stage you do not want with `npm stage reject <stage-id>`. npm versions cannot be overwritten, so review before approving.

`NPM_CONFIG_PROVENANCE` is on when the run's own ref is the published tag: a dispatch from Release · 0, a tag push, or a dispatch with `--ref` set to that tag.

## Recover an existing tag

A tag made before this workflow staged candidates, such as `v0.1.0-rc.3`, carries an older copy that refuses it. Stage it with the copy on `main`:

```bash
gh workflow run npm-release.yml --ref main -f tag=v0.1.0-rc.3
```

A dispatch from `main` leaves provenance unset: npm would record the dispatch commit, which is newer than the checked-out tag. Dispatch with `--ref <tag>` instead whenever the tag's own copy of this workflow can stage it.

## Stage a package by hand

The workflow above uses [npm staged publishing](https://docs.npmjs.com/staged-publishing/). To stage from a maintainer machine instead, for example when CI is unavailable, use npm CLI 12.2.3, Node 24, and interactive 2FA. From the intended source:

```bash
bun install --frozen-lockfile
bun run build:public-packages -- --version <version>
bun run smoke:public-packages
npm login
npm stage publish ".output/public-npm/mcp/package/salir-grokbot-bitwarden-mcp-<version>.tgz" --access public --tag next
npm stage publish ".output/public-npm/extension/package/salir-grokbot-bitwarden-extension-<version>.tgz" --access public --tag next
npm stage publish ".output/public-npm/cli/package/salir-grokbot-bitwarden-cli-<version>.tgz" --access public --tag next
```

Record the stage ID. Inspect it, then approve or reject it with interactive 2FA:

```bash
npm stage view <stage-id>
npm stage download <stage-id>
npm stage approve <stage-id>
npm stage reject <stage-id>
```

A stage is unpublished until approval succeeds. `npm stage list`, `view`, `approve` and `reject` need interactive authentication; OIDC can only stage.

## Verify publication

```bash
npm view @salir/grokbot-bitwarden-mcp@0.1.0 version dist.integrity dist.tarball --json
npm view @salir/grokbot-bitwarden-extension@0.1.0 version dist.integrity dist.tarball --json
npm view @salir/grokbot-bitwarden-cli@0.1.0 version dist.integrity dist.tarball --json
```

Compare the registry integrity with the smoke-tested tarball. For a tag-triggered publication, confirm provenance on npm. Build logs alone do not prove registry delivery.

If authentication fails, check the trusted-publisher fields, the hosted runner, `id-token: write`, and npm CLI 12.2.3. If a version is missing from npm, look under **Staged Packages** first: it may be waiting for approval.
