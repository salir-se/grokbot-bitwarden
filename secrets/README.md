# Encrypted Secrets (`sops` + `age`)

All deploy/CI secrets (Cloudflare API tokens, Axiom tokens, OAuth client secrets) stored in this repository live under `secrets/` and **MUST be encrypted with `sops` + `age`** using `.sops.yaml`.

> **Important:** User Bitwarden credentials are **never** stored here (see `SEC-1`..`SEC-4`). This directory is strictly for operator/CI infrastructure secrets (Cloudflare, Axiom, staging/prod deploy tokens).

## Quick Start (One-Time Setup)

1. **Generate your personal `age` keypair** (stored outside the repo at `~/.config/sops/age/keys.txt`):
   ```bash
   mise run secrets:keygen
   ```
2. **Generate a dedicated CI `age` keypair** and store its private key (`AGE-SECRET-KEY-1...`) as a single GitHub Actions secret named `SOPS_AGE_KEY`.
3. **Add both public keys (`age1...`)** to [`.sops.yaml`](../.sops.yaml) (comma-separated under `age:`).
4. **Create and encrypt an environment file** (copy from `example.env`):
   ```bash
   cp secrets/example.env secrets/prod.enc.env
   # edit secrets/prod.enc.env with real values, then encrypt in-place:
   sops -e -i secrets/prod.enc.env
   ```
5. **Edit encrypted secrets safely:**
   ```bash
   sops secrets/prod.enc.env
   ```
6. **Use in GitHub Actions or locally (including native `mise` auto-decryption):**
   ```bash
   # One-off command with decrypted env (never writes plaintext to disk):
   sops exec-env secrets/prod.enc.env 'bunx wrangler deploy'

   # Or auto-load via mise.toml ([env] _.file = "secrets/dev.enc.env") — mise natively
   # detects SOPS envelopes and decrypts them with your ~/.config/sops/age/keys.txt!
   ```

## Guardrails
- `lefthook` `pre-commit` automatically runs `scripts/check-sops-secrets.ts` and **blocks committing any unencrypted file under `secrets/`** (except `README.md` and `example.*`).
- `.gitignore` blocks `*.age`, `age-key*.txt`, and `secrets/*.plain.*` / `secrets/*.decrypted.*`.
