# Cloudflare Wrangler tokens (OpenTofu)

OpenTofu creates two account API tokens and seals their values into the root SOPS files that mise loads for Wrangler.

| Deployment           | Zone        | SOPS file                  | Mise                     |
| -------------------- | ----------- | -------------------------- | ------------------------ |
| `grokbot-staging`    | `salir.one` | `.env.staging.enc.json`    | default (`.miserc.toml`) |
| `grokbot-production` | `salir.se`  | `.env.production.enc.json` | `MISE_ENV=production`    |

The admin credential is `CLOUDFLARE_MASTER_API_TOKEN` in `.env.global.enc.json`, copied from Salir's global operator file. It is the token OpenTofu uses to create the other two. It is not a Wrangler token. Wrangler reads `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`.

OpenTofu is a required tool, pinned to `1.12.6` in `.mise.toml`. Run it only through `mise run tofu`. That task turns on state encryption and refuses to start when `TFSTATE_ENCRYPTION_PASSPHRASE` or, for plan and apply, the master token is missing.

## Create

`mise run tofu -- apply` creates a token that is not already in state. Cloudflare returns the secret only on that create. The task writes it into `.env.staging.enc.json` or `.env.production.enc.json` and does not print it. State is the gitignored file `.secrets/cloudflare-tokens.tfstate`, encrypted with the passphrase in `.env.global.enc.json`.

This does not import Salir's standing tokens and does not use Salir's remote state.

Confirm the plan before accepting it. Account grants can deploy any Worker on the account. The zone grant is pinned to one zone id, never `zone.*`.

## Rotate

1. Bump `expires_on` for that deployment in `accounts/grokbot/main.tf`.
2. Replace only that token, then seal the new value:

```bash
mise run tofu -- apply -replace='module.token_set.cloudflare_account_token.standing["grokbot-staging"]'
mise run tofu -- apply -replace='module.token_set.cloudflare_account_token.standing["grokbot-production"]'
```

A successful apply seals whichever output values are non-empty. The other environment file stays as it is. Revoke the previous token in the Cloudflare dashboard after Wrangler has used the new one.

## Drift

```bash
mise run tofu -- plan
mise run tofu -- output standing_grants
```

`standing_grants` is names only. Do not run `tofu output token_values` in a shared log. `mise run tofu -- seal` copies values already in state into the SOPS files without printing them.

DNS write is not on these tokens. This repo's Wrangler config does not manage DNS records.
