# ADR-018: Verify Worker artifacts before isolated credentialed promotion

**Date**: 2026-12-02
**Status**: Proposed; implementation prepares local verification and workflow boundaries, not deployment authorization.
**Technology Radar**: TRIAL
**Supersedes**: None; adds a release-security boundary alongside immutable Accepted ADR-012/013.
**Superseded by**: None

## Context and Problem Statement

The previous manual deployment job installed repository dependencies and ran application tests before receiving a Cloudflare token in a later step of the same job. A malicious dependency or test could leave a background process to capture that later token. A step-scoped secret is insufficient isolation from earlier code on the same runner. The same workflow also applied remote D1 migrations implicitly before publishing.

The repository now has real Worker bundles and immutable SQLite/D1 migrations, but no production accounts/resources or native approval capability are established by those foundations. Build/promotion work must preserve native activation OFF and cannot silently turn migration or cloud deployment into a side effect of verification.

## Decision Drivers

- Keep production deployment identity away from repository install/build/test execution.
- Bind the reviewed source and bundle bytes to an exact SHA and digest.
- Accept only fixed files, not artifact-supplied configuration or build hooks.
- Validate environment identifiers and existing protection before real publication.
- Use existing Bun and pinned Wrangler, without new project dependencies.
- Preserve explicit migration review, native activation gates and honest dry-run evidence.

## Considered Options

1. **Credentialless build and fresh promotion runner (chosen):** keeps repository execution separate from Cloudflare identity; adds manifest/config validation and operator review.
2. **Token only in the final step of the original job:** simple but earlier code still shares the runner and can persist; rejected.
3. **Build from source again inside promotion:** avoids artifact transfer but executes repository dependencies with access to the privileged runner; rejected.

## Decision

A credentialless job checks out the selected immutable source SHA, installs frozen dependencies, runs the full gate and unfiltered audit, and bundles the two real Workers with Wrangler `4.170.0`. It uploads only `ap-relay.mjs`, `mcp-plugin.mjs` and a bounded manifest containing source SHA, Wrangler version, exact filenames, lengths and SHA-256 digests.

Separate fresh GitHub-hosted jobs handle dry-run and real promotion. Dry-run has no deployment environment or environment variables/secrets and uses synthetic IDs; only real publication attaches the selected protected environment. Both share workflow-owned YAML-anchored validation/tool steps, with no merge keys or artifact-provided workflow code. Each has no source checkout, repository dependency install, test execution or artifact-supplied scripts. Workflow-owned Python verifies the same-run artifact, its expected manifest digest, fixed file set, regular-file/path constraints, sizes and hashes. **Amendment (2026-12-14).** Publication now requires a main-only GitHub environment, the triggering SHA, automatic dry-run digest and non-placeholder environment identifiers. Successful main push CI triggers staging. Successful stable release assembly for a commit verified on main triggers provisioned production. The workflow rechecks the live ref and deployment policy in place of manual dispatch and reviewer approval. An environment label alone is not protection evidence.

The workflow generates fixed configs from reviewed templates and selected GitHub Environment variables. It installs pinned Wrangler through the pinned mise action in an empty tool directory with no cache or repository config. `--no-bundle` publishes the exact verified files. The Cloudflare token is exposed only to the final publication step. Default dry-run needs no Cloudflare credentials; missing resource IDs use marked synthetic IDs for local validation. Every generated config sets `APP_ENV=production`, retaining the current native activation refusal.

Shared setup materializes the fixed Node `26.14.0` / Wrangler `4.170.0` configuration in that actual execution directory and scopes persisted trust to it. The action retains `env:false`; its inline configuration input is omitted because the pinned implementation writes that file in the workspace despite a different execution directory. A real hosted dry-run exposed this mismatch before publication. Local regression checks actual directory-based tool selection, and isolated fresh-install qualification executes both real no-bundle dry-runs without credentials.

**Amendment (2026-12-07): staging install site.** The same artifact now also carries the public install site, built in the credentialless job as the staging variant of the exact source: `install-site.mjs` (its routing Worker, bundled by Bun) and `install-assets/` (static files). Manifest format `2` adds a sorted list of every asset's path, length and SHA-256; the verifier walks that directory without following links and requires the files on disk to equal the list exactly. The workflow-owned site config mirrors `sites/gbb/wrangler.toml` (assets rules, `MCP` service binding to the companion, `gbb.salir.one` custom domain) and is generated for `staging` only, because production has no reviewed site domain. It sets no `APP_ENV`: the site Worker only forwards companion paths and serves static files. Deploy order is relay, companion, then site. The [promotion runbook](../runbooks/verified-worker-promotion.md#install-site-in-the-artifact) lists the exact checks.

**Amendment (2026-12-07): verifier moved into a reviewed script.** The Python verifier was inline in `deploy.yml`, so the dry-run and promotion jobs needed no checkout at all. At the owner's request it is now TypeScript in `scripts/ci/promotion-verifier.ts`, with the same checks and the same single generic refusal, where it can be read, reviewed and tested as an ordinary file. This replaces the earlier statements that those jobs have no source checkout and that Python performs the verification: each job now checks out exactly that one file, using sparse checkout, at the workflow's own commit (`github.sha`) and without persisting credentials, then runs it with `bun --no-install --no-env-file`. The trust in the code is the same as before, because the file comes from the same commit as the workflow that used to embed it. Bun is safe to run here for three reasons. First, its version is pinned through mise in the workflow-written tool directory, next to Node and Wrangler, so it is never taken from the repository or the artifact. Second, `--no-install` turns off Bun's automatic download of npm packages and `--no-env-file` turns off `.env` loading; the step also runs from that tool directory, which holds no `package.json`, `bunfig.toml` or `.env`. Third, the script imports only `node:` built-ins, never an npm package, repository module or relative file, and a test enforces it. The jobs still install no repository dependencies and run no bundles, tests or other repository code before or after the Cloudflare token is available.

Worker and D1 names are explicitly environment-suffixed. This does not rename existing resources or migrate data; operators must verify/provision the intended target before real publication. Remote SQL migration is removed from this workflow. The [promotion/migration runbook](../runbooks/verified-worker-promotion.md) requires separately reviewed additive SQL, recovery/bookmark evidence and an explicit migration operation before compatible code promotion. Durable Object class migration declarations remain fixed deployment metadata.

## Consequences

Repository application/dependency/test code cannot share the runner that later receives the Cloudflare token. Digests provide byte identity, not proof that reviewed source is benign; an administrator or malicious trusted tool can still defeat the boundary. Protected-environment and scoped-token setup remain administrator responsibilities. GitHub-hosted runners, pinned official actions, mise, the pinned Bun and Wrangler remain trusted infrastructure.

This PR prepares Worker promotion only. It does not implement native receiver fill, a standalone controller binary, RC packaging, production deployment, account settings, migration execution or first-public-release completion. The integrated PR-05 template preserves all three relay DOs, their additive migrations, daily retention Cron and D1/KV. Presence trust defaults deny; optional roots come only from the selected protected environment after strict schema/HTTPS validation. Credentialless dry-run always emits no presence authority. Runtime edge mTLS provisioning remains a separate gate.

## Implementation Requirements and Evidence

- [ ] Keep actual workflow verifier tests for good, tampered, foreign-SHA, unsafe-ID, extra-file, symlink/path escape, duplicate and wrong-size artifacts.
- [ ] Build actual Workers and pass the same verifier plus generated-config no-bundle dry-runs locally.
- [ ] Run normal formatting, full verification, unfiltered audit, actionlint and Git hooks.
- [ ] Before publication, review exact source/digest, environment protection, selected bindings, migration prerequisites and scoped Cloudflare token.

## Related Decisions

- [Cloudflare hosting](0013-cloudflare-first-production-infrastructure.md) remains the infrastructure baseline.
- [CI and releases](0012-github-actions-cicd-and-release-cycle.md) remains immutable; this record adds promotion isolation.
- [Extension secret boundary](0016-extension-backed-approved-item-autofill.md) and [profile 13](../spec/13-extension-autofill-profile.md) retain independent native activation gates.
