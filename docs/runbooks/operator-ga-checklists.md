# Operator GA and deployment execution checklists

**Current source candidate:** `0.1.0-rc.4`, reviewed for the release-readiness train on 2026-12-09. This checklist separates repository evidence from actions that require live infrastructure, accounts or release authorization. An unchecked item is not completed by a unit test, a source version or a successful dry-run.

**Related documents:** [scoped release-readiness verification](../reviews/security-audit/release-readiness-2026-12-09.md), [verified Worker promotion](verified-worker-promotion.md), [Track 2 live verification](track2-companion-deployment-and-grok-verification.md), [capability matrix](capability-support-matrix.md), [licensing and attribution](../architecture/licensing-and-attribution.md).

## Repository evidence and candidate status

- [x] The root package and release manifest identify source candidate `0.1.0-rc.4`; this is not evidence that every package/endpoint is published at that version.
- [x] The default companion, explicit staging trusted-browser profile and gated protected native profile have separate [connection instructions](../guides/grokbot-connection-guide.md) and trust statements.
- [x] Browser admission is documented as a per-room Secure, HttpOnly, SameSite=Lax `__Host-` cookie with one-time thirty-second invitations and a fixed ten-minute unfinished-setup deadline; a copied long-lived URL alone cannot admit another browser.
- [x] Feature-flag tracking records exist for the native provider ([issue #24](https://github.com/salir-se/grokbot-bitwarden/issues/24), [graduation checklist](../reference/feature-flags/credential-provider-bitwarden.md)) and optional item-name discovery ([issue #26](https://github.com/salir-se/grokbot-bitwarden/issues/26), [graduation checklist](../reference/feature-flags/allow-item-name-discovery.md)). Their existence does not close activation gates.
- [ ] Keep the decision-only CLI Preview off by default. Its typed configuration, server gate and [graduation issue #148](https://github.com/salir-se/grokbot-bitwarden/issues/148) are registered; support qualification and an owner decision in the [local CLI graduation checklist](../reference/feature-flags/local-cli-source.md) remain required before enabling or removing the gate.
- [ ] Retain exact-commit integrated `bun run format && bun run verify` and `bun run audit` evidence after the train is assembled. Record test-layer outcomes, combined line/function coverage and all skips or gaps. The local pairing burst checks limits. Record full browser concurrency, regional load and soak qualification separately.
- [x] [CI qualification](../architecture/ci-cd.md#inside-each-workflow) requires every selected lane, including documentation. The browser lane and shared release verification require separate hosted and private actor journeys against disposable Vaultwarden. Both run locally without Grok Bot. The hosted command requires a passing [Keycloak and relying-party journey](../analysis/public-release-journeys.md).

The [scoped verification report](../reviews/security-audit/release-readiness-2026-12-09.md) records the source fixes under this train and their remaining qualification limits. It is not approval to deploy, publish a tag or enable native credentials.

## Cloudflare infrastructure and promotion

Complete these steps separately for staging and production. Select exactly one `MISE_ENV`; a fresh local checkout selects neither operator profile. See the [environment separation rule and its purpose](../architecture/environment-and-secrets.md#never-combine-staging-and-production).

- [ ] Provision D1 (`grokbot-bitwarden-db-staging` / `grokbot-bitwarden-db-production`) and record its jurisdiction choice and GitHub Environment ID. Verify the required data residency rather than inferring it from a hostname.
- [ ] Apply all immutable D1 migrations, including the additive grant-query indexes in this train, before promoting the corresponding Worker. Retain the applied migration list; never rewrite the initial migration.

  ```bash
  MISE_ENV=staging mise exec -- wrangler d1 migrations apply grokbot-bitwarden-db-staging --remote
  ```

  The [separate migration procedure](verified-worker-promotion.md#separate-sql-migration-procedure) explains why bundle promotion does not apply schema changes.
- [ ] Provision `STATUS_KV` and record its ID. It stores retention-job health, never peer authorization or live presence. Confirm the scheduled retention job drains eligible rows beyond one batch and observe failure/invalidation behavior with representative staging data.
- [ ] Configure edge mTLS for `POST /control/presence`. Verify that Cloudflare supplies the validated certificate fingerprint and configure exact `PRESENCE_AUDIENCE` plus the public controller-key/certificate/user map. Verify registered-owner and nonce rejection at the live control boundary without collecting credential material.
- [ ] Provision operator secrets in the root SOPS-encrypted environment files. Keep staging/production keys separate and application credentials out of evidence/logs. External KMS identities remain separate qualification work; local development authority is not a hosted KMS substitute.
- [ ] Run **Deploy · Cloudflare Workers** with `dry_run=true` on the exact reviewed source/manifest, inspect the generated target configuration, obtain the configured environment review, then perform explicitly authorized promotion. Staging enables the companion's hosted tools; production must not acquire them implicitly. The relay remains fail-closed under production runtime settings.
- [ ] Verify on the promoted build that the install site's static requests pass through the Worker and carry CSP, anti-framing, no-sniff and no-referrer headers; the site has no workers.dev fallback. Probe the companion `/health`, OAuth discovery, `/pair` and relay routing separately.
- [ ] Confirm request-URL invocation logs are disabled for the companion and relay and that no other tracing/proxy sink retains access-page tokens, cookies or vault relay bodies/headers. Source configuration does not prove the live logging policy.
- [ ] Deploy/attach the standalone Tail Worker to both runtime Workers and verify sanitized OTLP batching, alert routing and failure handling. Load the [burn-rate rules](../../infra/alerts/slo-burn-rate.json), then exercise the [canary alert procedure](RB-CANARY-01.md) using disposable fixtures only. Do not copy real secrets into telemetry to test redaction.

## GitHub repository and environment governance

Verify live settings before releasing; files in the repository express intent rather than proof of those settings.

Run `bun scripts/github-governance.ts` locally with your existing GitHub CLI access. It makes read-only requests to `salir-se/grokbot-bitwarden` and reports the main commit, [named CI checks](../architecture/ci-cd.md#required-status-checks), owner and team eligibility, bot permissions and environment reviews. It compares the live ownership file with the local checkout. Exit 0 means the inspected controls passed, 1 means a confirmed gap, and 2 means inconclusive evidence only. Resolve any `unknown` entries even alongside confirmed gaps. Inspect administrator bypass policies and the actual release run separately. The [combined Actions setting](../architecture/release-candidates.md#operator-steps-before-enabling-proposal-writes) affects both PR creation and approval. The command changes no settings.

- [ ] Verify the maintainer, security and platform teams named in `.github/CODEOWNERS` exist and can review the protected paths.
- [ ] Require reviewed pull requests on `main`, code-owner review, all applicable static/test/documentation checks and restricted force-push/deletion permissions. Record exact required check names and branch/ruleset configuration.
- [ ] Confirm GitHub Actions cannot approve its own pull requests and that staging/production environments require reviewers with self-review prevented. The promotion verifier checks that environment rule, but the live API result still needs evidence.
- [ ] Inspect the exact commit’s `Gate`, `Docs` and `browser` checks before tagging. Confirm the browser job actually ran both Docker journeys and retain the results. This matters for earlier commits that predate the workflow change.

## Native activation gates remain open

Keep `CREDENTIAL_PROVIDER_BITWARDEN_ENABLED=false` in staging/production until all protected-native requirements have signed-off evidence. The staging trusted-browser preview is a separate profile and cannot supply this sign-off.

- [ ] **Platform and product:** record the actual SpaceXSI/Broker registration contract, managed-browser extension installation/coexistence, private channel identity and supported receiver lifecycle. A plugin manifest, extension ZIP or local fixture is insufficient.
- [ ] **Fresh human approval:** qualify a real pinned Bitwarden `UserClient` path that requires explicit approval for each protected release and rejects unverified cached approval. The [approval requirements](../spec/04-requirements.md) retain this gate independently of staging allowances.
- [ ] **Browser isolation and interoperability:** qualify the host/agent CDP separation, receiver-only secret ownership, exact origin/field/grant fencing, concurrent context cancellation, restart and uncertain-submit recovery on the actual managed host. Synthetic successful input does not establish model-observation exclusion.
- [ ] **Independent authority and data recovery:** provision/verify the selected external KMS and administrator policies, data residency and privacy obligations, independent revocation across D1 restore, cleanup uncertainty and measured live-loss behavior. A same-UID local Unix socket is not verified peer identity or production isolation.
- [ ] **Retained evidence and clock failure:** follow the [authority recovery procedure](../../packages/key-authority/README.md). Do not clear the discovery clock fence or delete enrollment/revocation/fill witnesses to bypass the row cap. A cap consisting entirely of safety evidence still refuses new work; resumption requires independently fresh provisioning and reconciliation, not restoration of old grants.

## Attribution, artifact qualification and publication

- [ ] Resolve the five development skill bundles' missing original grants before distributing those files in source copies/archives, or exclude them. They are outside explicit application package inputs; that does not license their redistribution. Retain the two existing MIT grants and use the [skill inventory](../../.agents/skills/README.md).
- [ ] Obtain permission/terms for the supplied Grok Bot artwork and its site derivatives, and establish the plugin-logo source/grant, or replace/remove affected assets before publication. The [asset inventory](../architecture/licensing-and-attribution.md) records the affected consumers; dependency-license green is not artwork clearance.
- [ ] Run exact-source assembly for both `linux-x64` and `linux-arm64`. Verify binaries, receiver/plugin ZIP inventories, license/notice files, SPDX/CycloneDX SBOMs, checksums and target-specific Bun provenance, including the actual arm64 runtime digest.
- [ ] Complete the pinned Bun 1.4.5 native inventory, applicable license texts, corresponding-source/relink materials and retention evidence required by the [standalone distribution qualification](../adr/0022-standalone-runtime-distribution-policy.md). Adding notice files does not close that gate.
- [ ] Inspect each public npm tarball and plugin configuration: exact version, numeric Chrome manifest version/full `version_name`, intended entry points, no credentials and no unresolved `.example` endpoint presented as a deployed service. A package descriptor is not a functioning persistent CLI or protected receiver.
- [ ] Run the real-account Track 2 smoke with disposable accounts and record profile, client/build identity, admission, authentication where configured, tool discovery, owner isolation, source liveness and cancellation. Record staging receiver install/enrollment/input separately from form submission and successful website authentication. No proof is supplied by a made-up-account rejection alone.
- [ ] After all applicable candidate or GA gates pass and release authorization is given, create the approved exact-SHA tag and publish only the qualified artifacts and required retention material. Source candidate `0.1.0-rc.4` does not authorize a `v0.1.0` GA tag or marketplace submission.
