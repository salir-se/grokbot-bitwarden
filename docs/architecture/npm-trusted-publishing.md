# npm trusted publishing for the public companion

[Candidate proposals](release-candidates.md) · [ADR-030](../adr/0030-npm-trusted-publishing.md) · [Workflow](../../.github/workflows/npm-release.yml)

The first public registry publication is three packages: `@salir/grokbot-bitwarden-mcp`, `@salir/grokbot-bitwarden-extension`, and `@salir/grokbot-bitwarden-cli`. The mcp tarball contains `plugins/grok-bitwarden`, a non-secret descriptor, and the Apache-2.0 `LICENSE`. The extension tarball is a Manifest V3 package. The cli tarball prints its published version. GitHub Actions publishes the smoke-tested tarballs with OpenID Connect. The job requests `id-token: write` on a GitHub-hosted `ubuntu-24.04` runner, uses Node 24 and npm CLI 12.2.3, and builds with the repository's pinned Bun. It reads no stored npm token and performs no `npm login`.

`bun run deploy:staging` publishes Workers `grokbot-bitwarden-ap-relay-staging` and `grokbot-bitwarden-mcp-plugin-staging` from a maintainer machine. `.github/workflows/deploy.yml` publishes that same pair from `main` when `environment` is `staging` and `dry_run` is false. Presence stays empty and the Tail Worker stays detached.

```mermaid
flowchart TD
  tag[Stable tag push or dispatch for an existing tag] --> accept[Accept only vX.Y.Z]
  accept --> verify[Verify the tagged source with the shared verify workflow]
  verify --> pack[Build mcp, extension, and cli tarballs]
  pack --> smoke[Smoke-test those tarballs]
  smoke --> publish[Publish them with GitHub OIDC]
```

This workflow leaves draft `0.1.0-rc.N` proposals and `credential_provider_bitwarden` on their existing gates. Pushing a stable tag, or dispatching this workflow for one, publishes the three packages above. Staging Workers are published separately by `bun run deploy:staging` and by `deploy.yml`. The [candidate policy](release-candidates.md) still requires a reviewed policy revision before calling the product generally available.

## Configure npm once

A package maintainer opens npm access settings for each of `@salir/grokbot-bitwarden-mcp`, `@salir/grokbot-bitwarden-extension`, and `@salir/grokbot-bitwarden-cli`, and authorizes this GitHub Actions trusted publisher with interactive 2FA:

| Setting | Value |
| --- | --- |
| Organization or user | `salir-se` |
| Repository | `grokbot-bitwarden` |
| Workflow filename | `npm-release.yml` |
| Environment | Leave empty |
| Allowed actions | Direct publishing. A stage-only grant is insufficient |

Complete the first successful publication within two days of creating the grant, or create the grant again. The generated manifest repository URL remains `git+https://github.com/salir-se/grokbot-bitwarden.git`. See [npm trusted publishers](https://docs.npmjs.com/trusted-publishers/).

npm trusted publishing currently excludes self-hosted runners. `npm whoami` does not show whether the OIDC grant is in place. A grant for another repository or another workflow filename cannot publish this package.

## Publish

1. Land the companion version in `package.json` and `plugins/grok-bitwarden/.cursor-plugin/plugin.json` through a reviewed change. Run `bun run verify`.
2. After the [candidate policy](release-candidates.md) allows that stable version, create the tag with [**Release · 0 Create tag**](release-candidates.md#release-tags), then dispatch this workflow on the new tag. Example for a future `0.1.0`:

   ```bash
   gh workflow run release-tag.yml --ref main -f ref=main -f version=0.1.0
   gh workflow run npm-release.yml --ref v0.1.0 -f tag=v0.1.0
   ```

   A tag created by that workflow does not trigger this one, because GitHub starts no push workflow for tags made with the workflow token. A tag pushed by a person still does.

3. Follow the [npm release workflow](https://github.com/salir-se/grokbot-bitwarden/actions/workflows/npm-release.yml) (**Release · 2b Publish npm** in the Actions tab). The `Tag` job accepts only `vX.Y.Z`, then the shared [`verify-source.yml`](../../.github/workflows/verify-source.yml) runs `bun run verify` against the tag. The npm job then checks the version, runs `bun run build:public-packages -- --version "$VERSION"`, runs `bun run smoke:public-packages -- --version "$VERSION"`, and publishes those exact tarballs:

   ```bash
   npm publish "salir-grokbot-bitwarden-$VERSION.tgz" --access public --tag latest
   ```

`NPM_CONFIG_PROVENANCE` is on when the run's own ref is the published tag: a tag push, or a dispatch with `--ref` set to that tag. The command belongs in the OIDC job.

## Recover an existing tag

When this workflow is on `main` and the trusted publisher is configured, an unpublished npm version can be built from its existing tag:

```bash
gh workflow run npm-release.yml --ref main -f tag=v0.1.0
```

Confirm that the selected version is the one intended for `latest` before dispatching. npm versions cannot be overwritten. A dispatch from `main` leaves provenance unset: npm would record the dispatch commit, which is newer than the checked-out tag. Dispatch with `--ref v0.1.0` instead to keep provenance; this needs the tag's own copy of this workflow to be able to publish.

## Stage a package for human approval

Use [npm staged publishing](https://docs.npmjs.com/staged-publishing/) when a maintainer reviews a candidate locally, including a prerelease. Use npm CLI 12.2.3, Node 24, and interactive 2FA. From the intended source:

```bash
bun install --frozen-lockfile
bun run build:public-packages -- --version 0.1.0-rc.1
bun run smoke:public-packages -- --version 0.1.0-rc.1
cd .output/grokbot-bitwarden-npm/package
npm login
npm stage publish ./salir-grokbot-bitwarden-0.1.0-rc.1.tgz --access public --tag next
```

Record the stage ID. Inspect it, then approve or reject it with interactive 2FA:

```bash
npm stage view <stage-id>
npm stage download <stage-id>
npm stage approve <stage-id>
npm stage reject <stage-id>
```

A stage is unpublished until approval succeeds. The hosted workflow uses direct OIDC publication. Staging is the local alternative.

## Verify publication

```bash
npm view @salir/grokbot-bitwarden-mcp@0.1.0 version dist.integrity dist.tarball --json
npm view @salir/grokbot-bitwarden-extension@0.1.0 version dist.integrity dist.tarball --json
npm view @salir/grokbot-bitwarden-cli@0.1.0 version dist.integrity dist.tarball --json
```

Compare the registry integrity with the smoke-tested tarball. For a tag-triggered publication, confirm provenance on npm. Build logs alone do not prove registry delivery.

If authentication fails, check the trusted-publisher fields, direct-publish permission, the hosted runner, `id-token: write`, and npm CLI 12.2.3. `E_STAGE_REQUIRED` means the credential can stage and cannot publish directly; use the staging procedure above.
