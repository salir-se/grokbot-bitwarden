# Candidate proposal policy and operator runbook

The first candidate was **`v0.1.0-rc.1`**. Its release pull request (#57) merged to `main` on 2026-12-07, and `v0.1.0-rc.1` through `v0.1.0-rc.3` have since been tagged through the separate, validated [**Release · 0 Create tag**](#release-tags) workflow, while `.release-please-manifest.json` and `CHANGELOG.md` track the latest merged candidate (`0.1.0-rc.4`). Publication of stable releases remains a separate human step. Before the first candidate the manifest was empty, meaning no recorded release; an earlier manifest's `0.1.0` was a fictional released baseline. The current policy permits only `0.1.0-rc.N` with a canonical positive integer counter; it rejects stable versions, other windows, unsafe counters and human `Release-As` overrides. The root package's development version is not evidence that a release exists.

The [proposed candidate decision](../adr/0021-proposal-only-release-candidate-policy.md) refines the accepted CI/release architecture without editing its immutable record. The current workflow **only creates or updates a draft release pull request**. It has no tag/GitHub Release creation step. Invoking only the qualified `release-pr` command establishes this boundary; configuration flags alone do not. No native binary, extension ZIP or production profile is published by this slice. Publishing and version graduation require separate artifact-pipeline qualification and review.

## What the workflow does

1. A read-only job checks out the exact main event SHA with complete history. It qualifies the actual locked release-please 17.12.0 schemas and CLI offline, checks the configuration/manifest and reachable commit messages, and reads merged-main PR override blocks that correspond to that history. Unknown or incomplete input fails closed. Human/configuration `Release-As` directives are rejected; ordinary prose outside an upstream override block is not interpreted as a PR version directive.
2. The job computes the first RC from `{}`, or the next counter from the manifest's previous RC, then runs the actual supported CLI in dry-run mode with read-only identity. The frozen candidate is passed through `--release-as` only as a workflow-owned proposal input. Direct action manifest mode and the deprecated `manifest-pr` command in this pinned version do not forward that binding, so neither is used.
3. A fresh job materializes only three reviewed helpers from the workflow's exact `github.sha`, with a pinned sparse checkout and no persisted credentials: [the candidate adapter](../../scripts/ci/release-candidate.ts), [the input verifier](../../scripts/ci/verify-release-tool-inputs.py), and [the download helper](../../scripts/ci/fetch-release-tool-inputs.sh). It never loads arbitrary target-commit code or project configuration. The download helper fetches only the external tool's source-bound manifest/lock; the verifier retains exact hashes, regular-file/set and size checks. Verification runs before the literal Bun 1.4.5 configuration is written into the separate tool directory. Pinned tool installation remains frozen, production-only, script-free and credentialless, with action environment loading disabled. Later Bun invocations run from that isolated directory; both adapter and actual release-please CLI use `--no-install --no-env-file` and no Node fallback. The adapter imports only built-ins and the Python verifier uses only the standard library. The final CLI step alone receives write identity. Both output streams are privately drained; only fixed success or [failure codes](#failure-codes) are emitted.
4. Immediately before either CLI invocation, trusted API reads must confirm that `main` still has the event SHA and independently derive the next counter from the manifest at that exact SHA. A forged read-job candidate is rejected even when it matches the RC grammar. A moved source fails and requires a fresh run. The upstream PR mutation is not an atomic main-branch lock; reviewers must still verify the current source and candidate before merging any proposal. The CLI entry is `release-pr`, never the tag/release command.

The counter advances when a reviewed candidate proposal is merged and records its version in the manifest, not on every workflow run. Repeated runs against the same manifest propose the same next RC. This internal binding proves proposal-version behavior only; it does not secure future release creation from already merged release-PR bodies or tag metadata.

## Operator steps before enabling proposal writes

- Run `bun run format && bun run verify` and the separate full-history `bun run check:release-policy` gate, install the isolated tool with its frozen lock and ignored scripts, run `bun run qualify:release-please`, and run an unfiltered audit from `tools/release-please`. The explicit CI/release lane performs full-history policy validation, offline qualification and the isolated tool audit. General local verification checks the static policy through tests and does not require full Git history or GitHub metadata. Inspect the [tool inventory and integrity boundary](../../tools/release-please/README.md); the application's license gate is unchanged.
- Inspect the workflow run's exact source SHA and the candidate. Keep the first manifest `{}` until a reviewed proposal records a candidate; do not seed a stable version to make the bot appear initialized. Do not insert `Release-As` into config, commits or merged-PR override blocks. A blocked historical directive requires explicit policy review, not a bypass.
- A read-only check on 14 December 2026 in Stockholm reported default workflow permissions of **read** and `can_approve_pull_request_reviews=true`. The December 2 check had found the latter disabled. Recheck the [workflow permission setting](https://github.com/salir-se/grokbot-bitwarden/settings/actions) before relying on automation. Allowing a bot to create pull requests also permits approval when its token has the relevant write permission. Require independent human review and resolve the [repository governance gaps](../analysis/public-release-journeys.md#repository-settings) before release.
- Inspect any existing `release-please--branches--main` branch after prior failed jobs. Branch creation/update can have succeeded before PR creation was denied. Do not treat that branch as a published release or delete unrelated changes automatically.
- Keep the default workflow permission read. Review the combined bot permission and its use by each workflow. Verify a real draft candidate PR and its changes before considering it mergeable. No release PR is merged and no account setting is changed by this preparation task.

## Before merging a candidate PR

The candidate PR changes only the root `package.json`, the manifest and `CHANGELOG.md`. Two other files must carry the same version, and CI checks both: the Grok companion manifest `plugins/grok-bitwarden/.cursor-plugin/plugin.json` and the generated `packaging/adr-0022/THIRD_PARTY_NOTICES.txt`. GitHub does not run workflows on a PR opened with the workflow token, so the candidate PR shows no checks and the mismatch only appears on `main` after the merge. This happened with `0.1.0-rc.1`. On the candidate branch, set the plugin manifest version, run `bun run scripts/generate-sbom.ts --write-notices`, and run `bun run verify` locally before merging. Teaching release-please to bump these files would change the strict proposal policy above, so it needs its own reviewed change.

## Remaining publication and graduation gates

Before publishing any GitHub Release or public candidate asset, implement and qualify the complete standalone binary entry/packaging, supported platform matrix, extension ZIP, integrity/provenance/notices, artifact smoke/canary outcomes and release-asset promotion. The embedded Bun runtime needs a separate reviewed distribution-policy decision plus qualified native-component notices/source/relink materials; a passing npm license gate does not close that artifact requirement. Bind the actual artifact source/version/digests and independently validate the pinned upstream release-creation behavior, including adversarial merged-PR/tag metadata. A future release job must explicitly select draft/prerelease behavior and enforce the candidate window; configuration flags alone are not proof.

Keep Cloudflare build/verification separate from credentialed promotion, and apply reviewed D1 migrations through the dedicated operator procedure. Candidate proposals do not provision resources, deploy Workers, apply SQL or approve real-vault use. Production native activation remains blocked on the existing fresh-human-approval, receiver/bootstrap, browser isolation and operator evidence gates. Sample-only local proof can continue.

A stable version, a different version window or automated release creation requires an explicit reviewed policy revision with tests, not a human version override. No feature flag is added by this policy.

The public Track 2 companion has a separate [npm trusted publishing](npm-trusted-publishing.md) workflow, `.github/workflows/npm-release.yml`. A maintainer authorizes `salir-se/grokbot-bitwarden` and that workflow filename on npm. [**Release · 0 Create tag**](#release-tags) starts it at every new tag; it stages the three smoke-tested packages on npm (`next` for a candidate, `latest` for a stable version), and a maintainer approves them on npmjs.com with 2FA ([ADR-051](../adr/0051-staged-npm-publication-for-every-release-tag.md)). This candidate workflow, Worker promotion, and `credential_provider_bitwarden` stay as they are.

## Release tags

Release tags are created only by **Release · 0 Create tag** (`.github/workflows/release-tag.yml`), never by hand from an agent session and never by the candidate workflow. The decision is recorded in [ADR-049](../adr/0049-validated-ci-release-tags.md), which replaces only the never-tags clause of the candidate decision.

### Procedure

1. Merge the reviewed candidate (or release) pull request. Wait until `Gate`, `Docs` and `browser` all succeed on the merge commit.
2. In the Actions tab run **Release · 0 Create tag** from `main`. Inputs: `ref` is `main`, a `hotfix/NAME` branch or a full 40-character commit SHA; `version` is optional and defaults to the `package.json` version at that commit; tick `dry_run` to see the decision without writing anything.
   ```bash
   gh workflow run release-tag.yml --ref main -f ref=main -f dry_run=true
   gh workflow run release-tag.yml --ref main -f ref=main
   ```
3. The run validates, creates the annotated tag `vX.Y.Z[-pre]` on the exact commit, and dispatches **Release · 2a Assemble binaries**, **Release · 2b Publish npm** and **Release · 2c Publish Chrome extension** at that tag. Watch all three runs.
4. Review the draft GitHub Release it creates. A prerelease tag gives a draft marked as a prerelease (tags on commits from before this workflow, such as `v0.1.0-rc.1`, get the older draft step, so tick *Set as a pre-release* by hand). Publishing the draft is a human decision.
5. Approve the three staged npm versions on npmjs.com under **Staged Packages**, with 2FA. Release · 2b stages them and never publishes directly, because npm publication cannot be undone ([runbook](npm-trusted-publishing.md#publish)).
6. Read the summary of Release · 2c. If the receiver version is newer than the store's, it was submitted and goes live when Google approves it ([runbook](chrome-web-store-publishing.md)).

The policy code always comes from `main`: the workflow refuses to run from another branch and reads the tagged commit's manifests with Git instead of running its code. Only the `tag` job can write contents; it checks out nothing and calls the GitHub API only. One run at a time is allowed (`concurrency: release-tag`), and the job checks again that the tag is absent right before creating it.

### Rules

The tag `vV` may be created on commit C only if all of the following hold, checked in this order:

- **V is plain SemVer 2.0:** `X.Y.Z` or `X.Y.Z-prerelease`, with no `v` and no build metadata. Prerelease order follows SemVer: numeric identifiers compare as numbers and sort below text, so `0.1.0-rc.1 < 0.1.0-rc.2 < 0.1.0-rc.10 < 0.1.0`.
- **The manifests agree:** the root `package.json` and `plugins/grok-bitwarden/.cursor-plugin/plugin.json` at C both carry V.
- **One tag per version, one version per commit:** `vV` does not exist anywhere, and C carries no other `v*` tag. A commit that needs a new version needs a new commit, normally the next candidate pull request.
- **Allowed sources:** C is reachable from `origin/main` or from an `origin/hotfix/*` branch. A commit on `main` is treated as `main` even if a hotfix branch also contains it.
- **Versions follow history:** every existing tag on an older commit in C's history has a lower version, and every existing tag on a newer commit that contains C has a higher version. An older commit can never get a higher version than a newer one on the same line.
- **Hotfix lines:** for a commit that is only on a `hotfix/*` branch, the base is the highest tag in its history (none means `HOTFIX_NO_BASE`). V may not reach or pass the tag of a newer release line that is not in its history, and V keeps the base's major.minor. Prereleases such as `0.1.1-rc.1` are allowed on the same terms.
- **CI passed.** The latest `Gate`, `Docs` and `browser` checks for C must all succeed. The [aggregate gate](ci-cd.md#inside-each-workflow) accepts explicit path exclusions on pull requests. Requiring both named lanes at tag time excludes partial reviews. Pushes to `main` and `hotfix/*` run all lanes.

`v*` tags that are not SemVer still count for the first two tag rules but cannot be ordered, so they are ignored by the history rules.

### Hotfix example

`main` has `v0.1.0` and later `v0.2.0`. A fix is needed for 0.1 users:

```bash
git switch -c hotfix/0.1 v0.1.0
# cherry-pick or write the fix, set package.json and plugin.json to 0.1.1, regenerate notices
git push -u origin hotfix/0.1   # CI · Checks runs on the push
```

Then run **Release · 0 Create tag** with `ref` set to `hotfix/0.1`. `v0.1.1` or `v0.1.1-rc.1` is allowed. `v0.2.1` is refused with `HOTFIX_LEAPFROG` (it passes `v0.2.0`), and `v0.1.0-rc.5` with `NOT_GREATER_THAN_ANCESTOR`. Once `v0.1.1` is tagged on the branch, the next fix on it must be above `v0.1.1`.

### Release tag codes

The policy prints `release-tag-policy: ALLOWED vV at <sha> from <source>` or one `release-tag-policy: ERROR <CODE>` line, plus an error annotation on the runner.

| Code | What stopped the tag | What to do |
| --- | --- | --- |
| `INVALID_REF` | `ref` is not `main`, `hotfix/NAME` or a full commit SHA in the repository | Pass one of those |
| `INVALID_VERSION` | The version is not plain SemVer 2.0 | Drop the `v` and any `+build` part |
| `VERSION_MISMATCH` | The version differs from `package.json` or `plugin.json` at the commit | Land the version bump first, or leave `version` empty |
| `TAG_EXISTS` | The tag already exists | Choose the next version |
| `COMMIT_ALREADY_TAGGED` | The commit already has a release tag | Tag a new commit |
| `SOURCE_NOT_ALLOWED` | The commit is on neither `main` nor a `hotfix/*` branch | Merge it or push it to a `hotfix/*` branch |
| `NOT_GREATER_THAN_ANCESTOR` | An older commit in its history has an equal or higher tag | Choose a higher version |
| `OLDER_COMMIT_HIGHER_VERSION` | A newer commit containing it has an equal or lower tag | Choose a lower version or tag the newer commit |
| `HOTFIX_NO_BASE` | The hotfix history has no release tag | Branch the hotfix from a release tag |
| `HOTFIX_LEAPFROG` | The hotfix version reaches a newer line's tag | Stay below that tag |
| `HOTFIX_LINE` | The hotfix version leaves the base's major.minor | Use the base's major.minor |
| `CI_NOT_GREEN` | The commit has no successful CI result | Wait for or fix `CI · Checks` on that commit |

If the `tag` job fails with HTTP 403, check that GitHub Actions may create tags with the workflow token (Settings → Actions → General → *Workflow permissions*) and that no tag ruleset blocks it.

### Candidate PR labels after tagging

release-please opens no new candidate PR while an earlier merged candidate PR still carries the `autorelease: pending` label. Its own release step would swap that label for `autorelease: tagged`, but this repository creates tags only through **Release · 0 Create tag**. So that workflow's `mark-candidate` job makes the swap once the tag exists, for merged candidate PRs whose title ends with `release <version>`. It only calls the GitHub API. Before this job existed, `0.1.0-rc.1` stayed pending and blocked the `rc.2` proposal until the label was changed by hand.

### Release asset names

The release page publishes one file per audience, not every build output. The merge (`scripts/ci/merge-release-bundle.ts`) still writes the full flat bundle, about 25 files with unique names, and that bundle stays the retained evidence (workflow artifacts `release-assembly-*` and `adr-0022-retention-bundle-*`). Then `scripts/ci/package-release-assets.ts` packages it into the seven published files:

| File | Contents |
| --- | --- |
| `gbb-<version>-linux-x64.zip` | Folder `gbb-<version>-linux-x64/` with `gbb-controller` and `gbb-authority` (mode 0755), `LICENSE`, `THIRD_PARTY_NOTICES.txt` |
| `gbb-<version>-linux-arm64.zip` | The same for arm64 |
| `gbb-browser-receiver-<version>.zip` | Local synthetic Chromium receiver for testing. Credential filling is disabled. The [trusted staging receiver](../../packages/browser-receiver/README.md#hosted-enrollment-artifact-and-protected-input-components) has separate distribution and a matching build receipt. |
| `grok-bitwarden-plugin-<version>.zip` | The Grok Bot companion plugin. Configure the [reserved endpoint](../../plugins/grok-bitwarden/README.md#configure-the-connector-before-use) before connecting. |
| `gbb-<version>-compliance.zip` | Every other bundle file: SBOMs, artifact inventories, the ADR-0022 runtime-source and relink records, and the bundle's own `CHECKSUMS.sha256` and provenance |
| `gbb-<version>.intoto.jsonl` | Provenance with the bundle's build parameters; its subjects are the five ZIPs |
| `SHA256SUMS` | Checksums of the six files above; `sha256sum --check --ignore-missing SHA256SUMS` verifies a download folder as it is |

Every archive is a ZIP because it opens on every operating system without extra tools. The ZIPs come from the same reproducible writer as the extension (`scripts/deterministic-zip.ts`: sorted entries, fixed timestamps), so packaging the same bundle twice gives identical bytes. The title (`Grok Bot Bitwarden v<version>`) and Markdown notes come from `scripts/ci/release-notes.ts`: a release-candidate warning, this version's `CHANGELOG.md` section, a downloads table and the verify command. A version with no changelog section stops the draft. GitHub adds its own "Source code" archives to every release; no workflow can remove them.

Unique names still matter: the `v0.1.0-rc.1` assembly uploaded `linux-x64/gbb-controller` and `linux-arm64/gbb-controller` under one name and stopped before the x64 binaries arrived. The merge refuses a duplicate name, and every published name carries its version and, where it differs, its architecture.

## Failure codes

The adapter that runs release-please (in both jobs of `release.yml`, shown as **Release · 1 Candidate PR**) hides upstream output, because that output can contain the token. Instead, every failure prints exactly one code. On the runner the code also appears as an error annotation and as a line in the job summary.

| Code | What stopped the proposal | What to do |
| --- | --- | --- |
| `INPUT` | A workflow input failed validation: the candidate, source SHA, repository or dry-run flag | Check the `Policy` job's frozen candidate; rerun on current `main` |
| `TOOL` | The installed release-please is missing or is not the pinned 17.12.0 | Review `tools/release-please` and the workflow's input hashes |
| `GITHUB_API` | A GitHub API read failed (the `main` ref or `.release-please-manifest.json`) | Rerun; if it repeats, check the token's read permissions |
| `STALE_SOURCE` | `main` moved after this run started | Nothing: the newer push's run proposes instead |
| `MANIFEST` | The manifest is not `{}` or a single `0.1.0-rc.N` entry | Restore a reviewed manifest in a normal PR |
| `COUNTER` | The frozen candidate is not the next RC after the manifest | Rerun; a repeat means the policy job and the manifest disagree, so review both |
| `CLI_PR_CREATE_FORBIDDEN` | GitHub refused to let Actions open the pull request. The branch may already be pushed | An admin enables **Allow GitHub Actions to create and approve pull requests** (Settings → Actions → General), then the failed job is rerun. See the operator steps above |
| `CLI` | release-please failed for another reason | Run the same command privately with your own credentials (see below) |
| `UNEXPECTED` | An error outside the checks above, for example a network failure | Rerun; if it repeats, debug privately |

## Evidence and recovery

Local tests run the actual trusted setup in separate workspace/toolchain directories with isolated global mise state and a private `GITHUB_ENV`, then use the real manager to confirm the exact pin resolves from the tool directory. They execute the actual helper files directly, including successful/failed downloads through a network-free stand-in, tampered hashes, extra files, symlinks, invalid SHA/counters, a forged next-counter output, moved source, upstream errors and output privacy. Wiring tests constrain the helper checkout to the exact three-file allowlist at the workflow commit and constrain runtime imports to built-in libraries. The upstream qualifier uses the real 17.12.0 parser, manifest/strategy and package updater with synthetic SCM boundaries, proving `rc.1`, `rc.2` for fix/feature/breaking inputs, draft proposals, and RC precedence over two stable override sources. No GitHub writes are performed by those tests.

A failed policy, fetch, audit, schema qualification or CLI operation blocks the proposal. Inspect ordinary manual commands privately; do not paste token-bearing upstream diagnostics. For stale source, rerun at current main. For tool changes, review the lock/inventory and update both hashes in the reviewed input-verification helper before qualification. For an unexpected proposal version, leave it draft, restore the reviewed policy in a normal PR, and rerun checks. Do not publish, merge or rewrite release history as automatic recovery.

### Qualified tool refresh after the isolated audit failure

The owner requested remediation of the failing CI audit on 2026-12-06. The isolated tool now pins release-please 17.12.0, whose published dependency tree removes code-suggester and its vulnerable glob dependency. The [tool inventory and remediation rationale](../../tools/release-please/README.md#ci-audit-remediation-2026-12-06) records clean frozen full/production audits and the unchanged external-tool license terms. Tool manifest/lock digests, exact CLI version checking and the pinned schema move together; candidate-only behavior and the fresh write job's identity boundary are unchanged. The real offline qualifier and tamper/adapter tests must pass before publishing this update. No Node fallback, audit exemption or application-license exception is introduced.
