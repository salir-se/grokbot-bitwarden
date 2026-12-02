# Encrypted Project Secrets (`mise` + `sops` + `age`)

- **Local private keys & plaintext secrets:** stored strictly inside **`.secrets/`** (git-ignored; never committed).
- **Project-unique `age` key:** stored at **`.secrets/age.key`** (not shared across user profile or other repos). `mise.toml` sets `SOPS_AGE_KEY_FILE` and `MISE_SOPS_AGE_KEY_FILE` to `{{config_root}}/.secrets/age.key` automatically.
- **Committed encrypted secrets:** stored as **JSON** under **`secrets/*.enc.json`** (e.g., `secrets/dev.enc.json`, `secrets/prod.enc.json`).

> **Important:** End-user Bitwarden credentials are **never** stored here (`SEC-1`..`SEC-4`). This directory is strictly for operator/CI infrastructure secrets (Cloudflare, Axiom, deploy tokens).

## Quick Start

1. **Generate the project-unique `age` keypair:**
   ```bash
   mise run secrets:keygen
   ```
   This creates `.secrets/age.key` (`chmod 600`) and prints the public key (`age1...`).
2. **Add the public key (`age1...`) to [`.sops.yaml`](../.sops.yaml).**
3. **Create and encrypt a JSON secrets file** (from `secrets/example.json`):
   ```bash
   cp secrets/example.json secrets/dev.enc.json
   # edit secrets/dev.enc.json with real values, then encrypt in-place:
   sops -e -i secrets/dev.enc.json
   ```
4. **Edit encrypted JSON secrets in-place:**
   ```bash
   sops secrets/dev.enc.json
   ```
5. **Automatic terminal loading via `mise`:**
   - `mise.toml` configures `_.file = { path = "secrets/dev.enc.json", redact = true }`, so entering the repo automatically decrypts `secrets/dev.enc.json` into your shell for `wrangler`, `tofu`, etc. while redacting values from `mise` output.
   - In GitHub Actions, store the private key in repository secret `SOPS_AGE_KEY` and run `sops exec-env secrets/prod.enc.json '<command>'`.

## Guardrails
- `.gitignore` excludes `.secrets/` completely.
- `lefthook` `pre-commit` & `pre-push` run `scripts/check-sops-secrets.ts`, blocking any unencrypted file under `secrets/` (except `README.md` and `example.json`).
