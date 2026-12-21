# Environment Configuration Principles

Configuration must be predictable for developers, maintainers, and operators. The default path is
always **local execution** (`ADR-011`), with explicit opt-in for shared or protected Cloudflare and
KMS resources.

This document is the canonical reference for how `grokbot-bitwarden` declares, validates, classifies,
masks, and migrates configuration across the Bun + TypeScript monorepo (`ADR-010`), Cloudflare
Workers / Durable Objects / D1 / KV edge services (`ADR-013`), the opaque host Fill Controller and restricted managed Chromium receiver
([extension profile](../spec/13-extension-autofill-profile.md)), and GitHub Actions CI/CD (`ADR-012`). It ties together the project's configuration and
infrastructure ADRs:

- **[ADR-003](../adr/0003-kms-envelope-encryption-pairing-session-keys.md)** — KMS envelope encryption (`LocalDevKms` vs. Cloud KMS) and pairing session keys
- **[ADR-007](../adr/0007-self-hosted-hardened-ap-relay-with-presence.md)** — hardened `ap-relay` with managed presence
- **[ADR-008](../adr/0008-browser-cdp-control-plane-isolation.md)** — browser/extension private control and observation isolation
- **[ADR-010](../adr/0010-polyglot-monorepo-structure.md)** — Bun + TypeScript monorepo managed by `mise`
- **[ADR-011](../adr/0011-local-first-single-laptop-runtime.md)** — local-first single-laptop execution (`bun:sqlite`, `wrangler dev`, optional local Vaultwarden E2E)
- **[ADR-012](../adr/0012-github-actions-cicd-and-release-cycle.md)** — path-filtered GitHub Actions CI/CD and `release-please`
- **[ADR-013](../adr/0013-cloudflare-first-production-infrastructure.md)** — Cloudflare-first production infrastructure (Workers, Durable Objects, D1, KV, Axiom OTLP)

> **Security boundary (`SEC-1`..`SEC-4`).** Environment configuration and `secrets/*.enc.json` govern
> **operator and CI infrastructure configuration only** (Cloudflare, Axiom OTLP, Cloud KMS key
> references, deploy tokens, relay/MCP endpoints). End-user Bitwarden vault credentials, master
> passwords, TOTP secrets, and pairing secrets **never** enter environment variables, `.env` files,
> or `secrets/*.enc.json`.

> Companion operational runbook (where secrets live, how to switch environments, SOPS/age workflows,
> rotation, and CI decryption): **[environment-and-secrets.md](./environment-and-secrets.md)** and
> **[secrets/README.md](../../secrets/README.md)**. This doc is the *rules*; those docs are the
> *mechanics*.

## Extension target qualification (2026-12-02)

The [requested v4 profile](../spec/13-extension-autofill-profile.md) makes the restricted receiver the Noise endpoint and transient credential owner; the host controller is opaque. Bun remains build/test/host tooling, while the MV3 artifact runs in Chromium. Current config/interface stubs are not an implementation of this boundary. Qualified browser loading/coexistence, private worker control, MV3 lifetime, browser-safe protocol imports, artifact/session identity and receiver-only key bootstrap precede production schedule commitments.

Keep native activation off for missing receiver capabilities (`FEATURE_UNAVAILABLE`) or unverified fresh approval (`APPROVAL_POLICY_UNVERIFIED`). No configuration default may silently select raw-CDP F1, CLI credential output or an unlocked full-vault extension. Sample-only fixtures proceed independently of upstream API delivery dates. Historical environment validation reports retain their original scope; this revision does not certify a production receiver, KMS identity or restore procedure.

## Environment Model

`grokbot-bitwarden` supports five environment classes — four resource profiles plus the **`ci`**
automation runtime:

| Environment | Purpose | Lifetime | Rule | In `grokbot-bitwarden` |
|---|---|---|---|---|
| `local` | Developer-run `ap-relay`, `mcp-plugin` (`wrangler dev`), `fill-executor`, `login-lab`, CLIs, local Vaultwarden E2E | Per developer | Default for every command (`ADR-011`) | `mise.toml` default (`GROKBOT_ENV=development`); `wrangler dev`; `bun:sqlite`; `LocalDevKms` |
| `staging` | Production-like Cloudflare Workers + Durable Objects + D1 + KV validation | Long-lived | Explicitly selected, isolated from prod | `MISE_ENV=staging`; `.env.staging.enc.json`; staging Cloudflare Worker / D1 / KV bindings |
| `preview` | Per-PR Worker / MCP companion deployment for temporary validation | Per PR/build | Disposable, uniquely identified | Cloudflare Workers preview deployment (`wrangler versions upload` / PR-numbered preview) |
| `production` | Live user-facing `ap-relay`, `mcp-plugin`, and Fill Executor host daemon | Long-lived | Explicit, protected, never inferred | `MISE_ENV=production`; `.env.production.enc.json`; `GROKBOT_ENV=production`; Cloud KMS required (`LocalDevKms` hard-rejected) |
| `ci` | Automated PR gates, Flashwright E2E, `aac` interop, and release/deploy orchestration | Per workflow run | A runtime context, **not** a resource profile — selects a profile per job; never invents a prod fallback | GitHub Actions (`ADR-012`); `.github/workflows/{ci,e2e,release}.yml`; carries CI-only secrets (Cloudflare deploy token, SOPS age key) |

**Runtime vs. resource profile.** Keep *where the process runs* separate from *which resource
profile it may use*:

```env
APP_ENV=local        # where the process is running
CONFIG_PROFILE=local # which resource profile it is allowed to use
```

Local execution against staging-like resources must be explicit:

```env
APP_ENV=local
CONFIG_PROFILE=staging
```

Local execution must **never** silently target production resources.

`ci` is a runtime (`APP_ENV=ci`), not a resource profile: each CI job selects the `CONFIG_PROFILE`
it needs — `local`/disposable for unit, security canary (`T-SEC-01`), and Vaultwarden E2E tests,
`preview` for PR preview verification, and `staging`/`production` only for deploy and smoke-test
jobs that explicitly target them. CI also carries variables that exist **nowhere else** (scope
`ci-only`) — e.g. per-environment `WORKER_SECRETS_AGE_KEY` or `SOPS_AGE_KEY` and release signing
credentials — which live in GitHub Environment Secrets, never in a Worker runtime or client UI
bundle.

> **Current-state alignment.** [`.miserc.toml`](../../.miserc.toml) sets no default `MISE_ENV`, so
> a plain checkout stays on `CONFIG_PROFILE=local`. `MISE_ENV=staging` keeps `APP_ENV=local` and sets `CONFIG_PROFILE=staging`, and it loads the Cloudflare
> API token copied from Salir `salir.one`. `MISE_ENV=production` sets `APP_ENV=production` and
> `CONFIG_PROFILE=production`, and it loads the token copied from Salir `salir.se`. The shared
> account id, OpenTofu admin token, npm token, and state passphrase are in `.env.global.enc.json`.
> Direct `bun` test commands stay on the local profile
> unless the shell already exported mise's environment.

## Recommended Tooling

Prefer standard project tooling over ad-hoc machine setup. These tools *deliver and protect*
configuration; they do not replace the configuration contract. `.env.example.d/*.env` remains the
registry, and TypeScript + `arktype` validation remain the runtime safety gate.

- **`mise`** ([`mise.toml`](../../.mise.toml), `ADR-010`/`ADR-011`) for pinned tool/runtime versions
  (`bun`, `lefthook`, `sops`, `age`, `wrangler`, OpenTofu `1.12.6`, and `gcloud` outside CI) and env bootstrap, so developers and GitHub Actions
  (`jdx/mise-action`, `ADR-012`) use identical versions and env-loading shapes.
- **sops + age** for encrypted operator secret files, with the project-unique key outside git at
  `.secrets/age.key`. Where those files live, how they are decrypted in CI and how they are rotated
  is the topic of [Environment & Secrets](./environment-and-secrets.md) and
  [`secrets/README.md`](../../secrets/README.md).
- **Provider-agnostic app code.** Keep the migration path to another secret backend (e.g. `fnox`,
  Cloudflare Secrets Store, external KMS) open by never coupling application code to a single vault
  delivery mechanism. App code consumes validated env config — it never invokes `sops`, `age`, or
  `mise` directly.

## Where Each Kind Of Value Lives

| Layer | Purpose | Where | Sensitivity |
|---|---|---|---|
| `wrangler.toml` `[env.<env>]` | Static per-Worker config (routes, Durable Object bindings, D1/KV IDs, non-secret vars, EU/US jurisdiction hints) | Repo, plain TOML | Non-secret |
| `.env.example.d/*.env` | Canonical configuration registry (metadata, sensitivity, scope, owner, defaults) | Repo, plain text | Non-secret (placeholders only) |
| GitHub Vars (per Environment) | Non-secret CI/deploy parameters that vary per environment | GitHub UI | Non-secret |
| GitHub Secrets (per Environment) | `ci-only` secrets — `SOPS_AGE_KEY` / `WORKER_SECRETS_AGE_KEY`, deploy/release tokens | GitHub UI, per Environment | Secret |
| `.env.global.enc.json`, `.env.staging.enc.json`, `.env.production.enc.json`, `.env.ci.enc.json` | SOPS + age encrypted operator secret store. `.env.ci.enc.json` is the set shared with GitHub Actions. | Repo root, SOPS-encrypted JSON | Secret |
| `.secrets/age.key` | Local project-unique `age` private key | Developer machine (git-ignored) | Secret |

When adding a new per-environment value:
- **Is it an end-user Bitwarden credential?** → **Stop.** Never put it in env vars, `wrangler.toml`,
  GitHub Secrets, or root `*.enc.json` (`SEC-1`..`SEC-4`).
- **Is it an operator/Worker secret?** → Document in `.env.example.d/*.env`, add placeholder to
  `secrets/example.json`, seal real values in `.env.global.enc.json` or the matching environment file
  (and GitHub Environment Secrets only if `ci-only`). How to encrypt, deploy and rotate it is in
  [Environment & Secrets](./environment-and-secrets.md).
- **Is it a static per-Worker binding/route/non-secret var?** → `wrangler.toml` `[env.<env>]` +
  `.env.example.d/*.env`.
- **Is it a non-secret CI parameter?** → GitHub Environment Vars + `.env.example.d/*.env`.

## Principles

### 1. Local Executable First

Every workflow must be runnable from a local checkout before it depends on hosted Cloudflare or
Cloud KMS infrastructure (`ADR-011`); prefer `wrangler dev`, `bun:sqlite`, `LocalDevKms`,
`fake-user-client`, `login-lab`, and the optional local Vaultwarden container (`mise run dev:e2e`).
The default environment is always `local`. No script, Worker handler, Durable Object, host Fill Controller or receiver
daemon, migration, or test may *infer* staging or production from missing configuration.

### 2. `.env.example.d/*.env` Is The Configuration Registry

Every environment variable must be declared first in `.env.example.d/*.env` — **including
Cloudflare Worker (`wrangler.toml`) vars/secrets, opaque Fill Controller settings and reviewed receiver capability/bootstrap settings, Axiom OTLP
settings, and CI-only tokens.** Code must not introduce a new variable unless it is documented
there. A root `.env.example` (when present) is a comment-only index and shared format guide;
declarations live only in the owning topic file (e.g. `.env.example.d/cloudflare.env`,
`.env.example.d/relay.env`, `.env.example.d/executor.env`, `.env.example.d/observability.env`),
never in the index or duplicated across multiple files.

A registry validator discovers all `.env` files under `.env.example.d/` and checks metadata
completeness, duplicate declarations, and coverage against Worker secrets, CI secrets, and
`secrets/*.enc.json` keys. Topic files document configuration; they do not change `mise`/`sops`
runtime loading. Each entry carries:

```env
# VARIABLE: AXIOM_API_TOKEN
# Description: Axiom OTLP ingest token for redacted telemetry export (ADR-013, SEC-1).
# Required: staging, production
# Sensitivity: secret
# Scope: per-environment
# Owner: Platform
# Default: none
AXIOM_API_TOKEN=
```

### 3. Sensitivity Is Explicit

| Sensitivity | Meaning | Handling |
|---|---|---|
| `public` | Safe for browser/`ui://` MCP App exposure and logs | May be exposed to client-facing UI or public `/.well-known/*` metadata |
| `internal` | Not secret, but operationally private (e.g. account IDs, dataset names, Unix socket paths) | Avoid unnecessary external exposure |
| `sensitive` | Private operational value (e.g. internal service endpoints, KMS key ARNs/resource names) | Do not log the full value |
| `secret` | Credential, token, API key, signing/wrapping credential, mTLS private key | Never log or commit a real value |

Secrets live only in root `.env.global.enc.json`, `.env.staging.enc.json`, `.env.production.enc.json`, and `.env.ci.enc.json` (SOPS-encrypted), Cloudflare Worker Secrets / Secrets
Store, or GitHub Environment Secrets — registry topic files and [`secrets/example.json`](../../secrets/example.json)
hold placeholders only. End-user Bitwarden vault credentials are outside this table entirely: they
are never stored as configuration (`SEC-1`..`SEC-4`).

### 4. Scope Is Explicit

| Scope | Meaning |
|---|---|
| `global` | Same value valid for all environments (stored in `.env.global.enc.json` if secret) |
| `per-environment` | Each environment needs its own value (`dev`, `staging`, `prod`) |
| `local-only` | Only valid for local execution (e.g. `E2E_VAULTWARDEN_URL`, `/tmp/grokbot-dev-cdp.sock`) |
| `preview-only` | Generated for a temporary PR/build preview Worker |
| `production-only` | Only valid in production (e.g. production Cloud KMS CMK URI, production EU/US jurisdiction pins) |
| `ci-only` | Shared by GitHub Actions pipelines and stored in `.env.ci.enc.json`. The age private key (`SOPS_AGE_KEY`) stays a GitHub secret so Actions can decrypt that file. Never a Worker runtime value. |

When in doubt, use `per-environment`.

### 5. Runtime Config Is Typed And Validated

Application code accesses configuration through typed modules in `packages/common` (or the owning
package's config module), not scattered `process.env`, `Bun.env`, or `env.*` reads. Validate at the
configuration boundary with **`arktype`**, normalizing raw strings into typed values before the rest
of the application uses them.

- **Cloudflare Workers (`packages/ap-relay`, `packages/mcp-plugin`)** — use a shared typed-config
  helper (`validateEnvConfig(schema, env)` / `requireEnvConfig(schema, raw, surface)`) that parses,
  normalizes, and collects *every* problem in one pass.
  - Validate once per isolate and attach the typed config to request context; run after `/health`
    and before application routes.
  - Env schemas are normal `arktype` object schemas **without `'+': 'reject'`** — the Cloudflare
    Workers runtime injects Durable Object namespaces, D1 databases, KV namespaces, Service
    Bindings, and platform keys beyond scalar vars, so undeclared keys must pass through. Validate
    scalar configuration via `arktype`; validate platform *bindings* via `/health` probes.
- **Host-side Fill Controller (`packages/fill-executor`)** — validate private browser/worker channel, trusted receiver build/protocol profile, browser/session epoch, capability policy and any configured external key-authority references before opening privileged channels. Private CDP controls the extension worker and trusted metadata only; no password typing or credential values are configuration inputs.
- **Restricted MV3 receiver** — build and validate browser-safe public configuration without assuming `Bun.env`, `process.env` or Node modules exist. Receiver capabilities and key bootstrap require authenticated context/artifact/channel verification, not a model-supplied extension ID. Long-lived session material requires reviewed secure ingress and context-bound encrypted recovery; no credential payload, vault unlock session or master password belongs in extension storage or environment files.
- **Track 2 MCP `ui://` client assets (`packages/mcp-plugin`)** — centralize any public build-time
  configuration in one typed module; never read ambient env vars ad hoc inside UI components.
- **Scripts / CLIs (`scripts/*`, D1 migrations)** — call `requireEnvConfig` at entry so they fail
  before mutating anything.

### 6. Fail Fast With Actionable Errors

Missing or invalid configuration must fail at startup, command entry, or script initialization —
never halfway through a D1 migration, Noise handshake, KMS unwrap, or `wrangler deploy`. Errors must
name the offending variable and the remediation, and must **never print secret values** (`SEC-1`).
Report all detected problems together when practical (`validateEnvConfig` returns the full list;
`requireEnvConfig` throws `EnvConfigError` carrying it). Each executable surface verifies its own
config:

- Cloudflare Workers (`ap-relay`, `mcp-plugin`)
- Host-side opaque Fill Controller daemon (`fill-executor`)
- D1 migration & local seed scripts
- Scheduled Cron Triggers (audit/grant retention purges per `ADR-013`)
- CI/CD helper scripts (`scripts/*`)

**Rollout discipline (safe deployment).** When introducing a new Worker config schema to an already
deployed service, start the guard in `observe` mode: real deployments validate and shadow-log gaps
(masked), while keeping prior behavior. Promote to `enforce` once logs show zero divergence.

### 7. Staging Is Optional But Explicit

Staging is a validation target, not a default local profile. Pointing a local run at staging
resources must make intent explicit (`APP_ENV=local` + `CONFIG_PROFILE=staging` or
`MISE_ENV=staging`) and remain documented and reversible.

### 8. Preview Is Disposable

Preview environments are temporary PR/build Worker deployments with a unique identifier:

```env
APP_ENV=preview
PREVIEW_ID=pr-123
```

Preview resources must be isolated (preview Worker version/route, isolated D1/KV bindings, unique
hostname). Preview must not share production D1 databases, KV namespaces, Cloud KMS keys, mTLS
trust roots, or write-capable secrets unless explicitly approved.

### 9. Production Is Guarded

Production requires explicit `APP_ENV=production` + `CONFIG_PROFILE=production` (and
`GROKBOT_ENV=production` while the legacy alias exists).

- Production D1 database IDs, KMS key URIs, and secrets must be rejected when the runtime claims
  `local`, `staging`, or `preview`.
- Local-only adapters (`LocalDevKms`, plaintext `ws://` relay, `E2E_VAULTWARDEN_URL`) must
  **hard-fail** whenever `APP_ENV=production` or `CONFIG_PROFILE=production` (`ADR-011`, `ADR-003`).
- No code path may use production endpoints, accounts, or keys as a fallback.

### 10. Build-Time And Runtime Config Are Separate

Client-facing values (e.g. Track 2 `ui://` MCP App public metadata or OAuth `/.well-known/*`
discovery URLs) are intentionally marked `public` and separated from server/Worker runtime secrets.
Server-only secrets (`CLOUDFLARE_API_TOKEN`, `AXIOM_API_TOKEN`, KMS credentials, mTLS keys, OAuth
client secrets) must never be bundled into any browser-delivered HTML/JS asset. When a build tool
inlines public variables, read them only as explicit static member accesses inside a single typed
config module — never via dynamic indexing — and verify the bundle contains zero secret strings in
CI.

### 11. Naming Encodes Meaning

Use predictable suffixes and include units: `_URL`, `_BASE_URL`, `_TOKEN`, `_SECRET`, `_ENABLED`,
`_TIMEOUT_SECONDS`, `_TTL_MINUTES`, `_MAX`, `_JSON`, `_PATH`. Booleans are the strings `true` /
`false`. Duration variables include their unit in the name.

Variable names are **environment-neutral** — never suffix a variable name with `_DEV`, `_STAGING`,
or `_PRODUCTION`. A credential keeps one canonical name (e.g. `CLOUDFLARE_API_TOKEN`,
`AXIOM_API_TOKEN`) everywhere; the active environment (`.env.staging.enc.json`, `.env.production.enc.json`, or the GitHub
Environment) supplies the environment-specific value. Never create `*_DEV`, `*_STAGING`, or
`*_PRODUCTION`-suffixed variables.

### 12. No Hidden Defaults For Dangerous Values

Safe local defaults are fine for low-risk local-only values (e.g. `127.0.0.1` loopback bind port or
`/tmp/grokbot-dev-cdp.sock` when `APP_ENV=local`). Dangerous values must be explicit and **must
not** have a hidden shared-environment default: Cloudflare account IDs, D1 database IDs, Cloud KMS
key URIs, OAuth client secrets, mTLS private keys, API tokens, Axiom ingest tokens, or production
hostnames. If a value can mutate shared state or weaken cryptographic boundaries, it gets no
implicit default.

### 13. Config Changes Require Three Updates

A new variable is incomplete until all three exist:

1. `.env.example.d/*.env` metadata entry (and `secrets/example.json` placeholder if it is a secret).
2. `arktype` schema + typed accessor in the owning package (`packages/common` or service package).
3. Validation / lint test coverage (`bun test` + `mise run secrets:check`).

### 14. Deprecation Is Managed

Deprecated variables are marked in `.env.example.d/*.env`, mapped in **one** config module (never
scattered aliases in feature code), and removed only after a documented migration window.

### 15. Tests Must Not Touch Shared Databases Or Cloud Resources

Automated tests (`mise run test`, `bun test`) default to in-memory / local disposable resources
(`bun:sqlite` in-memory/temp files, `LocalDevKms`, `Bun.serve` loopback relay, `fake-user-client`).
Real-vault E2E tests (`mise run test:e2e`) target only the local disposable Vaultwarden container
(`127.0.0.1:8088`, `infra/compose.local.yaml`). Test setup must reject staging or production
Cloudflare/KMS/D1 targets.

### 16. CI/CD Pre-Verifies Configuration

CI/CD validates required configuration **before** build, D1 migration, `wrangler deploy`,
smoke-test, or release promotion (`ADR-012`). Preflight must verify:

- all files under `secrets/` (except `README.md` and `example.json`) are SOPS-encrypted
  (`mise run secrets:check`)
- required variables exist for the target environment (validated against the same `arktype` schema
  where practical)
- secret variables are present without printing their values
- `APP_ENV` + `CONFIG_PROFILE` combinations are allowed; production deploys select `production`
  explicitly
- preview deploys include a unique `PREVIEW_ID`
- target Cloudflare account, D1 database, and KMS key URI match the intended environment

Preflight failures stop the pipeline before any mutating action.

### 17. Secrets Are Masked But Identifiable

Sensitive and secret values are masked in logs, diagnostics, and validation output so an operator
can tell *which* value loaded without revealing it — aligned with `SEC-1` (zero plaintext secret
emission) and the Tail Worker redaction scrubber (`ADR-013`):

```text
CLOUDFLARE_API_TOKEN=cfat_...9f2a
AXIOM_API_TOKEN=xaat-...4c1b
KMS_KEY_URI=gcp-kms://projects/grokbot-prod/locations/europe-west1/keyRings/ap/cryptoKeys/dek-wrap
```

Rules:
- Show a short prefix + suffix for opaque tokens only when length allows (redact completely if short).
- Preserve non-secret structure (scheme, host, region, key resource path) while redacting any
  embedded credentials, passwords, or query tokens.
- Mask JSON secret values recursively.
- Keep masking deterministic so diagnostic output compares cleanly across runs.
- Never mask end-user Bitwarden credentials partially — end-user credentials must never reach logs
  or diagnostics at all (`SEC-1`, `T-SEC-01` canary check).

### 18. Runtime Dependencies Are Declared

Every external runtime dependency is visible from configuration and operations docs without reading
feature code. Each deployable service (`ap-relay`, `mcp-plugin`, `fill-executor`) and the managed receiver capability profile must declare its
required bindings/external dependencies and expose a health check (`GET /health` for Workers, local
health probe for `fill-executor`) that returns `503` when a required dependency (e.g. D1, Durable
Object binding, Cloud KMS) is unreachable, while keeping optional integrations (e.g. external Axiom
OTLP export) degraded-safe rather than taking core flows down. Adding a new required dependency
means updating the config registry, the health check, and CI preflight.

### 19. Secrets Are Deploy-Time Dependencies

Secret changes must be compatible with independently deployed components (e.g. `ap-relay` Worker vs.
host-side opaque `fill-executor` controllers and separately versioned receiver artifacts). Never commit or log secrets. Validate required secrets before
build, migration, deploy, smoke-test, and promotion. Use dual-secret / key-ring rotation windows
when old and new versions overlap (for example, mTLS client CA rotation or Cloud KMS key version
rotation under `ADR-003`). Do not remove an old secret until no deployed Worker, Cron Trigger, or
host daemon needs it. Missing-secret handling fails fast with the variable name and remediation, not
a late upstream auth failure.

## Configuration Migration Rules

Variable changes are handled like database migrations: **expand → migrate → contract**. Never
rename, remove, repurpose, or tighten a variable in one step while deployed Workers, host daemons,
CI workflows, or developer laptops may still depend on the old shape.

- **Rename** — expand (accept both, new wins, masked deprecation warning on old) → migrate (update
  GitHub Secrets/Vars, `secrets/*.enc.json`, `wrangler.toml`, docs) → contract (drop old). Never
  rename + remove in one PR.
- **Drop** — expand (no longer required, harmless if present) → migrate (deploy everywhere, verify no
  reads remain) → contract (remove from `.env.example.d/*.env`, `secrets/*.enc.json`, GitHub
  Settings). Do not delete CI/CD vars before all deployed code stops reading them.
- **Change meaning** — never reuse a name for a new meaning; add a new variable.
- **Change type/format** — support both temporarily if parsing is simple, else add a new variable;
  typed config prefers the new format and warns on the old.
- **Change sensitivity** — internal/server → `public` needs explicit security review; raising to
  `sensitive`/`secret` needs masking + SOPS/secret-store handling + log cleanup before rollout.
- **Rotate secrets** — dual-read / key-ring so old and new overlap; switch producers, verify health
  and canary checks, then remove the old value after the rollback window.

**Hard safety rules:**
- Never rename and remove a variable in one PR.
- Never change a default from local-safe to a shared/staging/preview/production value.
- Never make production a fallback.
- Never expose server secrets in client-delivered bundles.
- Centralize compatibility aliases at the config boundary.
- Never delete CI/CD variables before all deployed code stops reading them.
- Never reuse a variable name for a new meaning.
- Never tighten validation so it rejects currently-deployed valid configuration without a migration
  window.

## Review Checklist

Before merging a configuration change, verify:

- [ ] the default path is still local execution (`ADR-011`)
- [ ] `.env.example.d/*.env` documents the variable (description, sensitivity, scope, owner, default)
- [ ] `arktype` validates and normalizes it at the config boundary
- [ ] runtime self-checks produce actionable remediation messages (zero secret values printed)
- [ ] CI/CD preflight validates required vars and runs `mise run secrets:check` before mutating steps
- [ ] secret diagnostics use smart masking and never reveal full values (`SEC-1`)
- [ ] end-user Bitwarden credentials cannot enter env vars or `secrets/*.enc.json` (`SEC-1`..`SEC-4`)
- [ ] server-only secrets cannot enter client-delivered UI bundles
- [ ] staging and production require explicit selection (`APP_ENV` + `CONFIG_PROFILE`)
- [ ] `LocalDevKms` and local-only adapters hard-fail in `production`
- [ ] preview resources are isolated and disposable
- [ ] runtime dependencies are declared in health checks and reflected in CI preflight
- [ ] secret rotation is compatible with old and new deployed versions
- [ ] tests cannot touch shared or production Cloudflare/KMS resources by accident

## Local discovery opt-in registration

The existing `allow_item_name_discovery` consent defaults to false. In the local managed profile its authoritative realization is independent key-authority owner management: `setDiscoveryPolicy` takes the exact owner/connection, `profile:"gbb-managed-discovery-v1"`, `enabled` and `expected_revision`. There is no ordinary HTTP policy setter, environment boolean or model command that grants consent. A D1/application copy is metadata only and cannot authorize peer traffic or reset quota. Enabling binds the actual paired fingerprint; a different peer needs explicit trusted reconfiguration.

The custom profile, signed five-second checks and persistent 30-attempt/hour ledger require qualification before graduation. [Issue #26](https://github.com/salir-se/grokbot-bitwarden/issues/26) tracks removal/graduation and permanent explicit consent, not automatic activation; its evidence checklist is in the [flag registration](../reference/feature-flags/allow-item-name-discovery.md). Real-vault approval, hosted compatibility and production remain off. Unknown/stock profiles fail unavailable without speculative probes; explicitly disabled configured profiles fail disabled.
