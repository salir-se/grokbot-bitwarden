# Operator secret schema

Encrypted operator secrets live at the repository root as `.env.{environment}.enc.json`. This directory is the plaintext schema only.

| Root file | What it holds | Who loads it |
| --- | --- | --- |
| `.env.global.enc.json` | `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_MASTER_API_TOKEN`, `NPM_PUBLISH_TOKEN`, `TFSTATE_ENCRYPTION_PASSPHRASE` | `.mise.toml` for every environment |
| `.env.staging.enc.json` | `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_D1_DATABASE_ID`, `CLOUDFLARE_STATUS_KV_ID`, `WEB_PUSH_PUBLIC_KEY`, `WEB_PUSH_PRIVATE_KEY`, `WEB_PUSH_SUBJECT`, optional `GROK_ROUTINE_WEBHOOK` (verified [routine configuration](../packages/mcp-plugin/README.md#optional-grok-bot-routine)), `MCP_ADMIN_TOKEN` for `salir.one` | default mise env (`staging`) |
| `.env.production.enc.json` | `CLOUDFLARE_API_TOKEN` for `salir.se` | `MISE_ENV=production` |
| `.env.ci.enc.json` | Secrets shared with every GitHub Actions pipeline | `.mise.toml`, together with the global file |

`CLOUDFLARE_MASTER_API_TOKEN` is the OpenTofu admin credential copied from Salir. Wrangler does not read it. Wrangler reads `CLOUDFLARE_API_TOKEN` plus the account id. OpenTofu creates the staging and production tokens and `scripts/cf-token-seal.ts` stores new values back into those two files. See [infra/cloudflare/README.md](../infra/cloudflare/README.md).

`NPM_PUBLISH_TOKEN` is global. npm trusted publishing does not read it.

`.env.ci.enc.json` starts with no secret keys. Add a pipeline secret with `sops .env.ci.enc.json`. GitHub Actions decrypts it with the `SOPS_AGE_KEY` repository secret. Do not put the age private key in that file.

The private age key for this checkout is git-ignored `.secrets/age.key`. `.sops.yaml` encrypts the root files to the Salir recipient.

```bash
bun run check:secrets
sops .env.global.enc.json
sops .env.staging.enc.json
sops .env.production.enc.json
sops .env.ci.enc.json
```

Never print decrypted values. `secrets/example.json` is placeholders only.
