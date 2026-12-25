# CI/CD map: what runs, when, and why

[Testing strategy](testing-strategy.md) · [Candidate proposals](release-candidates.md) · [npm trusted publishing](npm-trusted-publishing.md) · [Chrome Web Store publishing](chrome-web-store-publishing.md) · [Workflows](../../.github/workflows/)

Every workflow name starts with its phase, so the Actions tab lists them in pipeline order:

| Workflow (Actions tab name) | File | Trigger | What it produces |
| --- | --- | --- | --- |
| **CI · Checks** | `ci.yml` | Pull request to `main`, a stacked `train/*` or a `hotfix/*` branch, push to `main` or a `hotfix/*` branch, manual and nightly | Docs, static checks including quick coverage, and offline sign-in forms. Nightly and manual runs add all nine layers and combined coverage. Scheduled runs also check mutation detection |
| **CI · E2E** | `e2e.yml` | Nightly 03:00 UTC, manual, or the `run-e2e` label on a pull request | End-to-end evidence against local Vaultwarden + pinned Chrome |
| **Release · 0 Create tag** | `release-tag.yml` | Manual, from `main` only | One validated annotated `v*` tag on a `main` or `hotfix/*` commit with successful checks, then dispatches of 2a, 2b and 2c at that tag |
| **Release · 1 Candidate PR** | `release.yml` | Push to `main` | A **draft** pull request bumping to the next `0.1.0-rc.N`. No tag, no release |
| **Release · 2a Assemble binaries** | `release-assembly.yml` | Push of any `v*` tag, dispatch at the tag by 0, manual | Linux x64/arm64 binaries, ZIPs, SBOMs, checksums, provenance, ADR-0022 retention bundle; on tags a draft GitHub Release with seven files (one ZIP per audience) and generated notes |
| **Release · 2b Publish npm** | `npm-release.yml` | Dispatch from Release · 0 at every new tag, push of a `v*` tag by a person, manual dispatch for an existing tag | Three public npm packages, staged with OIDC for a maintainer's 2FA approval |
| **Release · 2c Publish Chrome extension** | `webstore-release.yml` | Dispatch from Release · 0 at every new tag, push of a `v*` tag by a person, manual dispatch on a tag | A newer Chrome receiver submitted to its Web Store item; Google's approval publishes it |
| **Deploy · Cloudflare Workers** | `deploy.yml` | Successful main push CI, manual staging redeployment from main, or stable tag assembly | Staging publishes Workers, the site and receiver at `gbb.salir.one`. Production publishes Workers for verified main releases once provisioned. |
| **Shared · Verify source** | `verify-source.yml` | Called by 2a, 2b, 2c and the Worker deploy | Quick verification at the staging SHA. Release and production use `bun run verify:full` and both disposable vault journeys at the exact source |

## How a change travels

```mermaid
flowchart LR
  pr[Pull request] --> checks[CI · Checks]
  label[run-e2e label / nightly] --> e2e[CI · E2E]
  checks -->|merge| main[(main)]
  main --> checks
  main --> rc[Release · 1 Candidate PR]
  rc -->|human merges draft PR| main
  main -->|human dispatches| create[Release · 0 Create tag]
  create -->|validated| tag{{v* tag}}
  create -->|dispatch at the tag| assemble[Release · 2a Assemble binaries]
  create -->|dispatch at the tag| npm[Release · 2b Publish npm]
  create -->|dispatch at the tag| store[Release · 2c Publish Chrome extension]
  assemble --> verify[Shared · Verify source]
  npm --> verify
  store --> verify
  deploy --> verify
  main -->|green push CI to staging| deploy[Deploy · Cloudflare Workers]
  assemble -->|stable main tag to production| deploy
```

**Release · 0 Create tag** creates tags after its checks pass. Cloudflare delivery is automatic. Maintainers can also [redeploy the current main commit to staging](../runbooks/verified-worker-promotion.md#redeploy-staging). Publishing the draft GitHub Release and approving staged npm packages remain separate. Google's review decides when a submitted Chrome receiver goes live.

## Inside each workflow

Each workflow file starts with a comment that shows its job graph. Summary:

- **CI · Checks** runs quick tests with independent coverage in the Static job. The Forms job replays [saved sign-in forms](../../packages/browser-receiver/test/login-forms/README.md) offline in the pinned Chrome whenever code changes. No workflow job here opens a real website. Paths selects documentation and code checks for pull requests. Pushes require both. The nightly run at 02:17 UTC and manual checks also require the nine-layer matrix and its combined coverage. Scheduled runs alone require the [mutation experiment](testing-strategy.md#nightly-mutation-testing) to complete with all audited faults detected. The experiment runs in parallel and contributes no coverage. A separate concurrency group keeps a push from cancelling nightly qualification. Only a green main push can start automatic staging delivery.
- **Preview** runs after a successful `Gate` on same-repository pull requests. It checks out the PR head, builds and smoke-tests the three public companion tarballs, then uploads them together to [pkg.pr.new](https://github.com/stackblitz-labs/pkg.pr.new). The GitHub App needs access to this repository. Use the Bun or npm commands in its updated PR comment and verify the commit before installing. The package version stays unchanged across commits, so use the commit URL to identify a build. Treat previews as unreviewed PR code and test with disposable data. Forks, pushes and manual runs skip publication.
- **CI · E2E**, the nightly or manual **CI · Checks** browser lane and full **Shared · Verify source** each run two [disposable vault journeys](testing-strategy.md#hosted-delivery-tests-run-the-smallest-relevant-slice-first) separately from the ordinary test layers. The hosted journey drives MCP, a local Worker, the owner page and Chrome receiver without Grok Bot. It also requires a successful OpenID Connect exchange through digest-pinned Keycloak and an authenticated application response. The actor journey uses a private test driver. Both require digest-pinned Docker Chrome and Vaultwarden. They establish local fixture behavior only. Deployed staging, Bitwarden Cloud, real Grok Bot and third-party website compatibility require separate evidence.
- **CI · E2E** also checks the previous stable Keycloak release, two stock Dex forms and two releases each of Okta Sign-In Widget and Auth0 Lock. The [provider results](../analysis/public-release-journeys.md) distinguish discovery, local input and session verification. Public account entry pages stay outside CI.
- **Release · 0 Create tag** runs the [release tag policy](release-candidates.md#release-tags) from `main`'s own checkout. `Validate` requires successful `Gate`, `Docs` and `browser` checks on the exact commit so a partially selected pull request cannot qualify it. `Tag` alone has `contents: write` and creates the annotated tag through the GitHub API without checking out code. `Mark` updates the merged candidate's release labels. Tags created with the workflow token start no push-triggered workflow, so `Assemble` dispatches 2a, 2b and 2c at the tag. `dry_run` stops after `Validate`.
- **Release · 1 Candidate PR:** `Policy` qualifies the pinned release-please offline, freezes the next candidate and dry-runs it read-only. `Proposal` is a fresh job with write identity that materializes only three reviewed helper files from the workflow commit and never loads arbitrary project code. See [the runbook](release-candidates.md).
- **Release · 2a Assemble binaries** verifies the source, checks notices and default-off native activation, then builds and smoke-tests Linux x64 and arm64 binaries. Assembly produces ZIPs, provenance, checksums, retention materials and release notes. For a dry assembly, dispatch from a branch with the tag blank and publication off. Packaging reads the version from `package.json`. A draft requires a matching existing tag pointing to the assembled commit.
- **Release · 2b Publish npm:** `Tag` accepts `vX.Y.Z` (dist-tag `latest`) or `vX.Y.Z-rc.N` (dist-tag `next`) → `Verify` → `Stage` builds, smoke-tests and stages with `npm stage publish`. Nothing is installable until a maintainer approves the staged versions on npmjs.com with 2FA. The file name `npm-release.yml` is part of the npm trusted-publisher grant: do not rename it.
- **Release · 2c Publish Chrome extension:** `Verify` → `Package` builds the ZIP and receipt without store access → `Store` checks the commit and hash, then uploads and submits a newer version. `Store` installs no dependencies and gets a ten-minute Google token from its GitHub identity. It changes nothing when the store already has the version, and fails when an older one is still in review. The environment name `chrome-web-store` is part of the Google grant: do not rename it. See [setup and recovery](chrome-web-store-publishing.md).
- **Deploy · Cloudflare Workers** runs its policy from `main` and rebuilds the exact triggering commit. Verification covers migrations, browser journeys and the full local gate. The isolated dry run and publication check the same source, manifest and files. Only publication can use Cloudflare credentials. Staging then checks the deployed receiver receipt, hosted journey and desktop and mobile layouts. See [the promotion runbook](../runbooks/verified-worker-promotion.md#install-site-in-the-artifact).

## Conventions

- **One toolchain preamble.** Jobs that check out the repository use [`setup-bun-workspace`](../../.github/actions/setup-bun-workspace/action.yml): pinned mise tools, the Bun download cache and `bun install --frozen-lockfile`. Jobs that hold `contents: write`, `id-token: write` or build deployable bundles turn both caches off, so no restored state reaches them. The deploy `Dryrun` and `Promote` jobs are the exception: they check out a single file, the promotion verifier, and install nothing from the repository (see the next point).
- **Logic lives in scripts.** Multi-line programs belong in `scripts/` or `scripts/ci/`, with direct behavioral tests in `scripts/test/`. The release proposal's [candidate adapter](../../scripts/ci/release-candidate.ts), [input verifier](../../scripts/ci/verify-release-tool-inputs.py) and [download helper](../../scripts/ci/fetch-release-tool-inputs.sh) are separate files. The write job materializes only that explicit allowlist from the workflow's own commit, keeps checkout credentials unpersisted, uses built-in imports, and invokes Bun with package installation and environment-file loading disabled from its isolated tool directory. No arbitrary target-commit source, hooks or repository dependencies execute with write identity. The small literal toolchain configuration remains workflow wiring. `scripts/test/ci-workflows.test.ts` rejects embedded Bun/Python programs, and release-workflow tests enforce the trusted-file/import boundary.
  The promotion verifier used to be a second inline exception. It now lives in [`scripts/ci/promotion-verifier.ts`](../../scripts/ci/promotion-verifier.ts). `Dryrun` and `Promote` check out exactly that file from the workflow's own commit (`github.sha`, so it is trusted exactly as much as the workflow file was), without keeping the checkout token, and run it with `bun --no-install --no-env-file`. Bun is safe to run here for three reasons. First, its version is pinned through mise in the workflow-written tool directory, next to Node and Wrangler, so it is never taken from the repository or the artifact. Second, `--no-install` turns off Bun's automatic download of npm packages and `--no-env-file` turns off `.env` loading; the step also runs from that tool directory, which holds no `package.json`, `bunfig.toml` or `.env`. Third, the script imports only `node:` built-ins, never an npm package, repository module or relative file, and a test enforces that. They never install dependencies, run bundles or touch any other repository code, so the Cloudflare token still never shares a runner with repository dependencies or tests. `scripts/test/worker-promotion.test.ts` checks both jobs for this.
- **Failures say what broke.** Scripts print a plain-language reason. The credentialed release adapter prints one fixed code and never upstream output ([codes](release-candidates.md#failure-codes)). Run pages carry a job-summary table written by `scripts/ci/job-summary.ts`.
- **Names.** A workflow name is `<Phase> · <what>`. Every displayed job name is one word, such as `Policy`, `Gate` or `Stage`; descriptions belong in step names and workflow comments. Test jobs use the one-word matrix layer name. GitHub may append its own matrix context to `Build` checks. Job IDs and workflow names/files remain stable.

## Required status checks

Branch protection refers to checks by job name. These are the current names:

| Check | Previous name |
| --- | --- |
| `Gate` | `CI result · all lanes + combined coverage` |
| `Static` | `Static · format, types, audits, licenses, SOPS, workflows` |
| `<layer>` (`unit`, `contract`, etc.) | `Tests · <layer>` |
| `Docs` | `Docs · links, Mermaid & package READMEs` |

Update the repository's required checks whenever a job name in this table changes.

## Run the same checks locally

```bash
bun scripts/ci/provision-docker-chromium.ts
docker compose -f infra/compose.local.yaml pull vaultwarden
bun run format && bun run verify
bun scripts/ci/provision-keycloak.ts
bun run test:docker-oidc
bun run test:docker-vault
```

```bash
actionlint
```

Workflow structure tests run in the `tooling` test layer: `bun run test:tooling`.
