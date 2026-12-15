# Verified Worker promotion and migration prerequisites

This workflow prepares Cloudflare Worker artifacts. It does not complete the standalone binary/extension release or authorize native credential access. Native activation remains OFF (`APP_ENV=production` in the current relay). No account, secret, resource or deployment is created by local tests.

## Local verification

Use the pinned toolchain and exact repository checkout:

```bash
bun install --frozen-lockfile
bun run format
bun run verify
bun audit
actionlint
```

The integration test builds both real Workers with Wrangler `4.170.0` and the staging install site, feeds their fixed-file manifest through the exact verifier the deployment workflow runs ([`scripts/ci/promotion-verifier.ts`](../../scripts/ci/promotion-verifier.ts)), with the same Bun flags, and dry-runs its generated configs using `--no-bundle`. Adversarial verifier tests cover substitution, SHA/digest mismatch, extra files/build hooks, symlinks, path escape, duplicate entries, length mismatches and unsafe environment identifiers, plus missing, extra, hidden, tampered, symlinked, unsorted or traversing site assets and an older manifest format. `scripts/test/install-site-artifact.test.ts` builds the real site without Wrangler and checks that the builder and the verifier agree. No application code is executed by the promotion job; it reads and uploads reviewed bundles through trusted Wrangler. The only repository file the dry-run and promote jobs check out is that verifier. They take it from the workflow's own commit with a sparse checkout that keeps no token, and run it with `bun --no-install --no-env-file`. Bun is safe to run here for three reasons. First, its version is pinned through mise in the workflow-written tool directory, next to Node and Wrangler, so it is never taken from the repository or the artifact. Second, `--no-install` turns off Bun's automatic download of npm packages and `--no-env-file` turns off `.env` loading; the step also runs from that tool directory, which holds no `package.json`, `bunfig.toml` or `.env`. Third, the script imports only `node:` built-ins, never an npm package, repository module or relative file, and a test enforces that. A test fails if either job gains another checkout, the shared Bun setup, `bunx`, `bun install`, an npm or mise command, or any Python.

## Redeploy staging

Open **Actions → Deploy · Cloudflare Workers → Run workflow**, select `main` and click **Run workflow**. The equivalent CLI command is `gh workflow run deploy.yml --ref main`. This starts a full staging deployment, including publication and smoke checks. There is no production or commit input.

The selected commit must still be the tip of `main`, and its latest **CI · Checks** push run must have succeeded. If that run failed, fix the failure or rerun the original push checks. Starting **CI · Checks** manually cannot qualify a commit. If staging has advanced, start a new Deploy run from `main`. Retrying an older Smoke job keeps its original expected receiver revision.

## Automatic delivery

[Deploy · Cloudflare Workers](../../.github/workflows/deploy.yml) runs after successful CI or release assembly. The [routing policy](../../scripts/ci/delivery.ts) runs on the default branch. Pull requests, forks, failed checks and manual CI runs cannot authorize delivery.

The job summary records the source, manifest SHA-256, environment and tool version. The artifact contains three standalone bundles (`ap-relay.mjs`, `mcp-plugin.mjs`, `install-site.mjs`), `install-assets/` and `manifest.json`. The promotion runner ignores artifact-supplied configuration and build hooks.
- Production follows successful release assembly at a stable `vX.Y.Z` tag, including assembly started by the release tag workflow. The tag must match the package version and resolve to the assembled commit, which must be on main and have passed push CI there. Main may have advanced. Prereleases are excluded. An absent production environment skips delivery without creating it.
- The [shared verification workflow](../../.github/workflows/verify-source.yml) checks the triggering SHA. Staging uses quick tests including migrations after green main CI. Production requires full coverage and Docker journeys. Build performs an unfiltered audit and uploads one immutable artifact. An isolated dry run uses synthetic IDs and no deployment credentials. The subsequent publication job independently checks the same artifact and digest. The manual staging path uses these same checks. Automatic delivery requires no operator action.

Record the full source SHA, manifest SHA-256, environment, tool version and dry-run results from the summary. Review the source and artifact identities; a checksum does not certify malicious code as safe. The artifact contains exactly three standalone `.mjs` files (`ap-relay.mjs`, `mcp-plugin.mjs`, `install-site.mjs`), the `install-assets/` directory and `manifest.json`; no configurations, package manifests or build hooks are consumed. Identical reviewed sources must produce the same manifest digest before publication; differences require investigation and a new review, not a bypass.

### Install site in the artifact

The build job also produces the public install site (`sites/gbb`) from the same source: `buildSite(<source SHA>, { staging: true })` writes the staging variant (setup prompt, footer stamp and receiver download bound to that SHA) into `install-assets/`, and its routing Worker (`sites/gbb/src/worker.ts`) is bundled by Bun into one self-contained `install-site.mjs`. Manifest format `2` lists every asset by relative path, length and SHA-256, sorted by path. The verifier walks `install-assets/` without following links and requires:

- only plain directories and regular files, each name starting with a letter or digit (so no hidden or `_headers`/`_redirects` control files) and at most four path segments deep;
- the files on disk to equal the listed paths exactly, with no empty or unlisted directories, and every length and digest to match;
- `index.html` and `404.html` to be present, at most 256 assets of at most 10 MB each, 50 MB in total, and a manifest of at most 64 KiB.

For `staging` only, the verifier writes `install-site.json`, which mirrors [`sites/gbb/wrangler.toml`](../../sites/gbb/wrangler.toml): Worker `grokbot-bitwarden-install-staging`, the same compatibility date and `workers_dev`, the `ASSETS` binding with the same 404, trailing-slash and Worker-first path rules, the `MCP` service binding to `grokbot-bitwarden-mcp-plugin-staging`, and the `gbb.salir.one` custom domain. A test compares the generated config with that file, so the two cannot drift silently. Production has no reviewed install-site domain, so a `production` run gets no site config, says so in its summary and deploy log, and refuses to publish anything if a site config appears there. The deploy order is `ap-relay`, `mcp-plugin`, then the install site, because the site forwards `/mcp`, `/pair/*`, `/vault/*` and `/admin` to the companion.

The fresh toolchain pins Node `26.14.0`, Wrangler `4.170.0` and Bun `1.4.5` (the repository's `.mise.toml` version); it is installed before the verifier runs. Shared trusted setup writes `mise.toml` directly in the toolchain directory used by installation and final execution, and persists trust for that directory only. Keep the mise action's `env:false`: tools resolve through its shims without exporting repository environment. The pinned action's inline configuration input writes in the workspace instead of its requested execution directory; using that input here caused a real hosted dry-run to finish installation with no selected tools and then fail with `wrangler: command not found`. The regression executes the actual setup from a separate empty workspace and verifies selection in the toolchain directory.

## Real publication prerequisites

An owner must provision the target GitHub Environment and Cloudflare resources deliberately. This runbook does not configure them:

- Configure exactly one custom deployment rule for the branch `main`. Leave reviewers, wait timers and other approval gates disabled. The deployment workflow runs from main even for a tagged ancestor. The verifier checks the live branch policy list and rejects wildcard, tag or extra entries.
- Environment variables `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_D1_DATABASE_ID` and `CLOUDFLARE_STATUS_KV_ID` identify the reviewed account and resources. Missing, malformed and all-zero IDs fail real publication.
- Optional selected-environment variables `PRESENCE_AUDIENCE` and `PRESENCE_CONTROLLERS` provision the relay's [private controller trust contract](../spec/07-architecture.md#78-managed-relay-presence-profile-v1). Configure both together or neither: the audience must be an exact canonical HTTPS origin; each controller has only a standard-base64 32-byte public Ed25519 key, 64-lowercase-hex runtime certificate fingerprint and exact allowed user IDs. Unknown/private-key fields, duplicate JSON keys, malformed values and incomplete pairs fail verification. Missing configuration emits `""` / `"{}"` and denies all new registrations. These are configuration roots, not artifact content or end-user pairing secrets; operator private keys/certificates remain separately protected. Owner-list provisioning scale and 10k capacity remain unmeasured.
- Environment secret `CLOUDFLARE_API_TOKEN` is scoped to the required Worker publication permissions. It is not available during build, artifact verification or dry-run.
- Worker names are `grokbot-bitwarden-ap-relay-<environment>` and `grokbot-bitwarden-mcp-plugin-<environment>`; the D1 config name is `grokbot-bitwarden-db-<environment>`. Verify existing resource ownership and routing explicitly. This naming change never implicitly renames a live Worker/database, copies existing data or changes customer traffic.
- For `staging`, the install site publishes as `grokbot-bitwarden-install-staging` with the `gbb.salir.one` custom domain. `CLOUDFLARE_ACCOUNT_ID` must be the account that already owns that Worker and the `salir.one` zone (the local fallback config pins the same account), and the staging `CLOUDFLARE_API_TOKEN` additionally needs permission to upload static assets and manage that custom domain. Without it the site step fails after both other Workers have already published.
- Any required SQL migration has completed the independently reviewed procedure below. Native browser, fresh approval, key authority, privacy and residency gates remain open unless separately closed with evidence.

The publication job checks the live ref, main-only policy, source SHA and dry-run manifest digest before publishing. A fresh runner installs the pinned Node/Wrangler tools in the workflow-owned directory, with no repository config/install/test/cache; the only repository file it checks out is the promotion verifier. Workflow-generated configs contain no build hooks and `--no-bundle` uses the verified bytes. A partially successful publication is possible (for example the relay and companion updated but the staging site not): inspect deployment results before retrying and keep native access disabled. There is no cross-Worker atomic deployment or automatic rollback claim.

## Separate SQL migration procedure

Worker publication never runs `wrangler d1 migrations apply`. Before a schema-dependent release, an operator must:

1. Review the exact immutable additive SQL, canonical Drizzle schema diff, duplicate-data preflight and migration replay tests. Never rewrite applied `0001` or other migration history.
2. Verify account, environment and D1 identity; record the current recovery/Time Travel bookmark and independently authoritative revocation fence. A restored local tombstone table alone cannot establish that a pairing is active.
3. Test the migration and compatible old/new application behavior locally and in the reviewed staging environment. Confirm retention does not delete active grants or revocation evidence.
4. Execute the reviewed migration as a separate explicitly authorized operation with narrowly scoped identity, capture success/failure evidence, and verify resulting schema/metadata before promoting code. Publication approval does not implicitly authorize this operation.
5. On failure, fence use and follow the reviewed recovery procedure. Never restore an old snapshot into active credential use without independent revocation reconciliation.

## Capability/template updates

The fixed promotion config preserves all three merged relay Durable Objects (`PeerRelayDurableObject`, `ConnectionGatewayDurableObject`, `PresenceBindingDurableObject`) and migrations (`v1`, `v2-connection-gateway`, `v3-presence-binding`), D1/KV and the implemented daily `0 4 * * *` retention Cron. Retention job health is separate from live peer presence. Dry-run always emits empty presence authority and never reads protected-environment trust variables; publication validates only the selected environment's configured roots. Real Cloudflare edge mTLS/certificate policy remains separately unverified. Review all future binding/migration/compatibility-date changes with this workflow-owned deployment template and tests in the same PR; never load artifact-supplied configuration. Native upgrades remain disabled.
