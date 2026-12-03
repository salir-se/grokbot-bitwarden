# Environment & Secrets

> **Principles vs. mechanics.** This doc is the operational runbook — *where* secrets live and *how*
> to switch environments, decrypt in CI, rotate, and debug. The *rules* that govern how every
> variable is declared, classified, validated, masked, and migrated are in
> [environment-configuration.md](./environment-configuration.md). Read that before adding or
> changing a variable.

> **Hard security boundary (`SEC-1`..`SEC-4`).** Root `*.enc.json` files and `mise` environment files
> store **operator and CI infrastructure secrets only** (Cloudflare account/API tokens, Axiom OTLP
> ingest tokens, Cloud KMS configuration, deploy tokens). End-user Bitwarden vault credentials,
> master passwords, TOTP secrets, and pairing session keys are **never** stored here.

**`mise`** ([`.mise.toml`](../../.mise.toml), `ADR-010`, `ADR-011`) manages pinned tool versions
(`bun`, `lefthook`, `sops`, `age`, `wrangler`, and OpenTofu `1.12.6`) and loads SOPS-encrypted
JSON secrets automatically. This checkout's private age key is `.secrets/age.key`.

## Secret Files & Layout

### Offline secret scanning in Git hooks

Run `mise install` then `mise run hooks:install` to install/activate Gitleaks 8.30.1, TruffleHog 3.100.1 and qualified Lefthook 2.1.1 with the normal hooks. The owner explicitly requested both scanners. [The proposed development-tool decision](../adr/0019-offline-secret-scanners-in-git-hooks.md) records why TruffleHog is a narrowly scoped, external AGPL-3.0 executable: never import, bundle or redistribute it with the application/extension; the permissive dependency gate is unchanged.

Lefthook is pinned because 2.2.4 rejected an unborn partial commit while trying to stash unstaged changes before any job; the same installed-hook contract passes with 2.1.1 under CI settings. Upgrade only after requalifying partial staging, temporary indexes, diagnostic privacy and fail-fast behavior; keep the standard installer and every check.

Pre-commit is sequential and fail-fast. A private native-Bun formatter reads changed staged TS/JS/JSON paths internally, formats their Git blobs with the repository configuration/relative paths, and writes the result to the same Git index. It honors temporary indexes and configured ignores. It updates regular working-tree files only when their original bytes still match the staged blob and no path component is a symlink; partial unstaged edits are preserved. No raw filename arguments or formatter diagnostics reach Lefthook output. The scanner then inspects only added/copied/modified/type-changed index blobs; unchanged tracked files, deletions and untracked/unstaged bytes are excluded. Renames scan as additions and unborn branches work. Pre-push runs both scanners first in a sequential fail-fast hook before application checks and consumes Git’s actual ref-update stdin; every outgoing changed blob, merge-parent comparison, commit message and tag annotation is scanned. New branches scan all reachable history. Deleted refs add no content; missing remote ancestry, shallow history, unsupported submodules/conflicts and non-commit tag targets fail closed. Fetch complete history explicitly before retrying. Failed formatting/scanning prevents all later application checks from running.

Both scanners keep provider detection rules and disregard inline/repository ignore shortcuts. TruffleHog receives `--no-verification --no-update --no-verification-cache`; unverified and unknown findings block alongside verified results. No hook checks a candidate against a provider. Candidate-bearing scanner stdout/stderr is captured privately and never forwarded. Only fixed clean/blocked/error status, file count and scanner counts are printed, so even a credential in a filename or commit subject cannot leak through diagnostics.

Snapshots are private directories under `TMPDIR` (system temporary-directory fallback), cleaned on every exit. Git symlinks are scanned as regular target-text blobs rather than followed. Reviewed allowances in [`scripts/secret-scanner-allowlist.json`](../../scripts/secret-scanner-allowlist.json) require exact scanner + rule + repository path + candidate digest. They cover only public upstream hashes, published deterministic crypto vectors and explicit userinfo rejection examples; no directory or arbitrary test-file exemption exists. Historical paths are explicit. Changes need fresh provenance review.

If blocked, inspect your index/outgoing history privately, without copying candidate values into logs, chat, issues or PRs. Rotate/revoke any real credential first. Remove it from the staged content and each outgoing commit before retrying; a later deletion does not remove a historical exposure. If the remote object is missing, fetch the remote explicitly and retry the normal hook. Install the exact pinned scanners if missing/mismatched; scanner/tool failures must be corrected rather than bypassed. A public fixture allowance requires evidence that the exact value is already public or synthetic, followed by review of its narrow rule/path/digest entry.


Application checks use a small allowlisted wrapper for the existing format/type/test/docs/license/SOPS/actionlint commands. It drains and discards both diagnostic streams and reports only a fixed check name/status, with a ten-minute execution bound and fail-closed exit/signal handling. This also protects unstaged values: index/history scanners can correctly pass while a later working-tree check fails on an unstaged credential-bearing literal. No arbitrary command or bypass interface exists. Ordinary manual Bun/actionlint commands remain available for private investigation; never paste candidate-bearing diagnostics into shared logs or chat.

The existing SOPS guard continues validating encrypted infrastructure files. Scanner success does not replace SOPS, runtime redaction, canary checks or fresh Bitwarden approval.

Committed encrypted secret files live at the repository root as SOPS-encrypted JSON
(`.env.global.enc.json`, `.env.staging.enc.json`, `.env.production.enc.json`, `.env.ci.enc.json`), governed by [`.sops.yaml`](../../.sops.yaml)
and guarded by `bun run check:secrets` (`scripts/check-sops-secrets.ts` in `lefthook` `pre-commit`/`pre-push`
and CI). [`secrets/README.md`](../../secrets/README.md) is the plaintext schema. OpenTofu creates the
Wrangler tokens: [infra/cloudflare/README.md](../../infra/cloudflare/README.md).

```text
.secrets/age.key           → age private key (git-ignored, chmod 600)
.miserc.toml               → default MISE_ENV=staging
.mise.toml                 → shared tools, OpenTofu 1.12.6, .env.global.enc.json, and .env.ci.enc.json (redacted)
.mise.staging.toml         → staging profile: .env.staging.enc.json
.mise.production.toml      → production profile: .env.production.enc.json
```

| File | Purpose | Contains (operator/CI infra only — never end-user Bitwarden creds) |
|---|---|---|
| [`secrets/example.json`](../../secrets/example.json) | Plaintext schema template (committed) | Placeholder keys only — never real values |
| `.env.global.enc.json` | Same value in every environment | `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_MASTER_API_TOKEN` (OpenTofu admin), `NPM_PUBLISH_TOKEN`, `TFSTATE_ENCRYPTION_PASSPHRASE` |
| `.env.staging.enc.json` | Staging (`salir.one`) | `CLOUDFLARE_API_TOKEN` for Wrangler |
| `.env.production.enc.json` | Production (`salir.se`) | `CLOUDFLARE_API_TOKEN` for Wrangler |
| `.env.ci.enc.json` | Shared by every GitHub Actions pipeline | Secrets the workflows decrypt with `SOPS_AGE_KEY`. No per-environment Wrangler token. |

### `age` key (`.secrets/age.key`)

The private `age` identity stays inside the git-ignored `.secrets/` directory, never in
`~/.config/sops/age/keys.txt`. This checkout uses the Salir identity at `.secrets/age.key`.
Its public recipient is `age14vsptrmj2w0fh8mqa0el7xgq9ej9cenkfxh7hr9lx0c5wpr0442quv8sxe`, which
is the recipient in [`.sops.yaml`](../../.sops.yaml):

- [`.mise.toml`](../../.mise.toml) points SOPS at that file with `sops.age_key_file` and `SOPS_AGE_KEY_FILE`.
- Bootstrap a new keypair with:
  ```bash
  mise run secrets:keygen
  ```
- Register the printed public key (`age1...`) in [`.sops.yaml`](../../.sops.yaml) under
  `creation_rules` (`path_regex: ^\.env\.(global|staging|production|ci)\.enc\.json$`).
- Never commit `.secrets/` or any plaintext key file.

## Worker Secrets as Code & CI Decryption

For Cloudflare Workers (`packages/ap-relay`, `packages/mcp-plugin`, `ADR-013`), the environment's
SOPS file (`.env.staging.enc.json` or `.env.production.enc.json`) is the versioned source of Worker
secrets rather than manually clicking in the Cloudflare dashboard:

1. **Per-environment CI recipient.** Each GitHub Environment (`staging`, `production`) holds a
   dedicated CI-only `age` private key (`SOPS_AGE_KEY` or `WORKER_SECRETS_AGE_KEY`) that is a
   recipient only of that environment's encrypted file (`.env.staging.enc.json` or
   `.env.production.enc.json`) — never a staging key with access to `.env.production.enc.json`.
2. **Process-scoped decryption + atomic deploy.** The deploy step decrypts the target file with
   pinned `sops` using a process-scoped `SOPS_AGE_KEY` (never leaving `MISE_SOPS_AGE_KEY` exported
   in the ambient shell), registers GitHub Actions log masks (`::add-mask::`) for every decrypted
   scalar value, and deploys atomically with:
   ```bash
   wrangler deploy --secrets-file <decrypted-ephemeral-json>
   ```
   This guarantees the very first deploy of a new Worker carries its required secrets without a
   window of missing configuration, and the ephemeral secrets file is shredded/deleted immediately
   after `wrangler deploy` exits.
3. **Strip AGE identities before subprocesses.** Before invoking `wrangler`, `bun test`, Flashwright
   browser tests, verification scripts, or any third-party tool, **strip all AGE private identity
   variables and key-file/command aliases** from the subprocess environment:
   ```bash
   env -u SOPS_AGE_KEY -u SOPS_AGE_KEY_FILE -u SOPS_AGE_KEY_CMD \
       -u MISE_SOPS_AGE_KEY -u MISE_SOPS_AGE_KEY_FILE -u AGE_SECRET_KEY \
       -- <command>
   ```
   - Workflow preflight receives only a Boolean key-presence signal; tool setup (`jdx/mise-action`)
     does not receive the private key.
   - Only the narrow local decryption step receives `SOPS_AGE_KEY`.
   - Never copy a human developer's `.secrets/age.key` into CI; provision dedicated CI identities and
     list them explicitly in [`.sops.yaml`](../../.sops.yaml).

## Cloud / Ephemeral Agent Sessions

In headless or cloud agent sessions where `.secrets/age.key` does not exist on disk, the runtime
may supply an `age` private identity via `AGE_SECRET_KEY` (verify presence with
`printenv AGE_SECRET_KEY >/dev/null && echo set`; never print the value).

- Install pinned repo tools via `mise install`. If a scoped session `GITHUB_TOKEN` / `GH_TOKEN`
  returns `403` when `mise` fetches third-party tool releases, unset the scoped tokens during
  installation:
  ```bash
  env -u GITHUB_TOKEN -u GH_TOKEN -u MISE_GITHUB_TOKEN mise install
  export MISE_AUTO_INSTALL=0
  ```
- Pass the identity strictly to the `sops` / `mise` step that needs it (and strip it before any
  untrusted subprocesses):
  ```bash
  MISE_SOPS_AGE_KEY="$AGE_SECRET_KEY" mise exec -- sh -c 'test -n "$CLOUDFLARE_ACCOUNT_ID" && echo "secrets loaded"'
  ```
- Never echo, log, commit, or write decrypted secrets into the repository checkout.

## Switching Environments

[`.miserc.toml`](../../.miserc.toml) sets `env = ["staging"]`, so a normal `mise exec` loads staging.
Staging carries the `salir.one` Cloudflare API token in `.env.staging.enc.json`. `APP_ENV` stays
`local` and `CONFIG_PROFILE` is `staging`. Production carries the `salir.se` token in
`.env.production.enc.json` and is selected explicitly. `.env.global.enc.json` loads the account id, the OpenTofu
admin token, the npm token, and the state passphrase in both profiles. Unit tests, security
canaries, and local Vaultwarden E2E still run through direct `bun` commands and do not require
these tokens. Never print `CLOUDFLARE_MASTER_API_TOKEN`, `NPM_PUBLISH_TOKEN`, or
`TFSTATE_ENCRYPTION_PASSPHRASE`.

```bash
# Default — staging (salir.one), set by .miserc.toml
mise exec -- printenv APP_ENV CONFIG_PROFILE

# Production (salir.se)
MISE_ENV=production mise exec -- printenv APP_ENV CONFIG_PROFILE

# Same production selection through mise's env flag
mise -E production exec -- printenv APP_ENV CONFIG_PROFILE
```

Never print `CLOUDFLARE_API_TOKEN` or `CLOUDFLARE_ACCOUNT_ID`. Confirm only that they are present.

`mise` config precedence, highest to lowest:
`mise.{MISE_ENV}.local.toml` > `mise.local.toml` > `mise.{MISE_ENV}.toml` > `mise.toml`.
`.miserc.toml` selects `staging` when `MISE_ENV` is unset. Override with `-E <env>` / `--env <env>` or `MISE_ENV=<env>`.

### Environment-Neutral Variable Names

**Variable names are environment-neutral — never suffix a variable name with the environment.**
A credential keeps ONE canonical name (e.g. `CLOUDFLARE_API_TOKEN`, `AXIOM_API_TOKEN`,
`KMS_KEY_URI`) everywhere; the active environment selects which SOPS file supplies its value
(`.env.staging.enc.json` or `.env.production.enc.json`). Never create
`*_DEV`, `*_STAGING`, or `*_PRODUCTION`-suffixed variables.

New secret placement:
- Global / account-wide (identical in every environment) → `.env.global.enc.json`
- Shared with every GitHub Actions pipeline → `.env.ci.enc.json`
- Staging only → `.env.staging.enc.json`
- Production only → `.env.production.enc.json`

### Never Combine `staging` and `production`

**Never combine environments to "get both sets of secrets."** Because variable names are
environment-neutral and `.env.staging.enc.json` / `.env.production.enc.json` are mutually
exclusive, a process can hold only ONE value per credential at a time (e.g. `CLOUDFLARE_API_TOKEN`
exists in both environment files under the same name). Running `MISE_ENV=staging,production`
loads both and **production silently wins every collision**, risking accidental mutation of
production Cloudflare Workers, D1 databases, or KMS keys.

Any script or operator workflow that must touch both staging and production **must** run once per
environment as separate processes (`MISE_ENV=staging mise exec -- …`, then
`MISE_ENV=production mise exec -- …`), never by combining environments.

## Editing & Rotating Secrets

### Create or edit a SOPS secret file

```bash
# Edit an existing encrypted file in-place (re-encrypts on save)
sops .env.global.enc.json
sops .env.staging.enc.json
sops .env.production.enc.json

# Verify root encrypted files and the secrets/ schema directory before committing
bun run check:secrets
```

### Re-keying after adding or removing an `age` recipient

Whenever a developer or CI `age` public key is added to or removed from [`.sops.yaml`](../../.sops.yaml),
re-encrypt all affected files:

```bash
sops updatekeys .env.global.enc.json
sops updatekeys .env.staging.enc.json
sops updatekeys .env.production.enc.json
```

When removing a compromised or departing key, rotate the **underlying secret values** (Cloudflare
API tokens, Axiom tokens, KMS credentials) in addition to running `sops updatekeys`, because the old
key could decrypt historical git commits.

### Rotation Protocol

1. **Generate or issue the new credential** at the upstream provider. For the Wrangler tokens,
   bump `expires_on` and run `mise run tofu -- apply -replace=...` as described in
   [infra/cloudflare/README.md](../../infra/cloudflare/README.md). That command stores the new
   value in `.env.staging.enc.json` or `.env.production.enc.json`.
2. **Update any other matching root `*.enc.json`** via `sops <file>.enc.json` (and update
   any CI-only GitHub Environment Secret if the credential is `ci-only`).
3. **Roll out staging first**, deploy via `wrangler deploy --secrets-file`, and verify `GET /health`
   and `T-SEC-01` redaction checks before touching production.
4. **Revoke the old credential** only after confirming no running Worker, Cron Trigger, or host-side
   Fill Executor still depends on it (dual-read / overlap window).

## Cloudflare, D1, KMS & Observability Operations

### Local-First vs. Cloudflare Environments

- **Local (`APP_ENV=local`, `CONFIG_PROFILE=local`):**
  - `wrangler dev` emulates Workers, Durable Objects, D1 (`wrangler d1 --local`), and KV locally with
    zero cloud credentials (`ADR-011`, `ADR-013`).
  - `fill-executor` uses `LocalDevKms` (ephemeral 32-byte `Uint8Array` in RAM) and `/tmp/grokbot-dev-cdp.sock`.
  - Real-vault E2E uses local Vaultwarden (`mise run dev:e2e`, `E2E_VAULTWARDEN_URL=http://127.0.0.1:8088`).
- **Staging / Production (`MISE_ENV=staging` or `MISE_ENV=production`):**
  - D1 migrations target the explicitly selected environment only:
    ```bash
    MISE_ENV=staging mise exec -- wrangler d1 migrations apply <db-name> --remote --env staging
    MISE_ENV=production mise exec -- wrangler d1 migrations apply <db-name> --remote --env production
    ```
  - **Key Management (`ADR-003`, `ADR-013`):** Beta may use Cloudflare Secrets Store; GA requires an
    external FIPS 140-3 HSM-backed Cloud KMS (AWS/GCP KMS over HTTPS) for DEK wrapping. `LocalDevKms`
    is hard-rejected whenever `APP_ENV=production` or `GROKBOT_ENV=production`.
  - **Observability (`ADR-013`):** Workers Observability + Tail Worker redaction scrubber (`SEC-1`)
    are enabled by default; Axiom OTLP export (`AXIOM_API_TOKEN`, `AXIOM_DATASET`) is optional and
    must degrade gracefully without breaking `ap-relay` or `mcp-plugin`.

### Configuration Layering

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
  (and GitHub Environment Secrets only if `ci-only`).
- **Is it a static per-Worker binding/route/non-secret var?** → `wrangler.toml` `[env.<env>]` +
  `.env.example.d/*.env`.
- **Is it a non-secret CI parameter?** → GitHub Environment Vars + `.env.example.d/*.env`.

## Related Documentation & ADRs

- [Environment Configuration Principles](./environment-configuration.md) — canonical rules for
  declaration, validation, masking, and migration
- [`secrets/README.md`](../../secrets/README.md) — quick-start SOPS + age bootstrap and guardrails
- [ADR-003: KMS Envelope Encryption & Pairing Session Keys](../adr/0003-kms-envelope-encryption-pairing-session-keys.md)
- [ADR-010: Single-Language Bun + TypeScript Monorepo Managed by `mise`](../adr/0010-polyglot-monorepo-structure.md)
- [ADR-011: Local-First Single-Laptop Execution Architecture](../adr/0011-local-first-single-laptop-runtime.md)
- [ADR-012: Optimal-Speed GitHub Actions CI/CD and Clean Release Cycle](../adr/0012-github-actions-cicd-and-release-cycle.md)
- [ADR-013: Cloudflare-First Production Infrastructure](../adr/0013-cloudflare-first-production-infrastructure.md)
