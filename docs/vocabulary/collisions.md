# Canonical Collision Map

Quick lookup for overloaded or easily confused terms across `grokbot-bitwarden`. Always qualify these words using the canonical term.

| Ambiguous Word | Meanings in This Project | Canonical Term to Use | Owning Topic |
|---|---|---|---|
| **vault** | (1) User's Bitwarden vault; (2) Grok Bot's built-in Vault (`Vault` tool); (3) Fill Executor's in-memory TTL grant map | **Bitwarden Vault** / **Grok Bot Vault** / **In-Memory Grant Vault** | [providers-grants-and-fill.md](./providers-grants-and-fill.md) |
| **secret** | (1) End-user password/TOTP released via Agent Access; (2) Operator/CI Cloudflare or Axiom API token | **User Credential** (in-memory `SecretBytes`, never in DB/git) vs. **Operator Infra Secret** (`secrets/*.enc.json`) | [infra-and-testing.md](./infra-and-testing.md) |
| **token** | (1) 129-char Agent Access PSK pairing token; (2) 88-char `BW_SESSION`; (3) OAuth 2.1 access/refresh token; (4) Cloudflare/Axiom API token | **`PskToken`** / **`BW_SESSION`** / **OAuth token** / **`CLOUDFLARE_API_TOKEN`** | [protocol-and-relay.md](./protocol-and-relay.md) |
| **client** | (1) Bitwarden-side peer holding the vault; (2) Grok Bot-side peer requesting credentials | **`UserClient`** vs. **`RemoteClient`** | [protocol-and-relay.md](./protocol-and-relay.md) |
| **relay** | (1) Bitwarden's non-prod demo relay `wss://ap.lesspassword.dev`; (2) Our hardened Cloudflare Durable Objects relay | **Demo relay (HOLD)** vs. **Hardened `ap-relay`** | [protocol-and-relay.md](./protocol-and-relay.md) |
| **saved login** | Grok Bot Vault login (`Vault save kind:"login"`), NOT a Bitwarden login | **"Grok Bot Vault login"** vs. **"Bitwarden login"** | [providers-grants-and-fill.md](./providers-grants-and-fill.md) |
| **submitted** | Form submission attempted by `FillCredential` (`submitted: true`); does NOT prove authentication succeeded | **`submitted`** (agent must still verify page state for **`signed in`**) | [providers-grants-and-fill.md](./providers-grants-and-fill.md) |
| **erased / deleted** | (1) `<= 5 s` live DB key removal & RAM zeroization on Disconnect; (2) Historical backup / D1 Time Travel snapshots | **Live erasure** vs. **Backup retention + `revoked_connection_ids` ledger** | [database-migrations.md](../architecture/database-migrations.md) |
| **SpaceXAI** | Historical spelling in v1 spec drafts | **SpaceXSI** (canonical platform name from official platform spec) | [product-and-tracks.md](./product-and-tracks.md) |
| **BitWarden** | Incorrect capitalization (violates Bitwarden Brand Guidelines) | **Bitwarden** (capital B, lowercase w) | [`11-gap-analysis-and-research.md`](../spec/11-gap-analysis-and-research.md) (G-13) |
| **skip** | A test asserting a guard, fallback, or refusal | **Refusal/guard test** (never counts as an **Outcome Test**) | [testing-strategy.md](../architecture/testing-strategy.md) |
| **env** | (1) Runtime location (`local`, `ci`); (2) Target resource profile (`local`, `staging`, `production`) | **`APP_ENV`** vs. **`CONFIG_PROFILE`** | [infra-and-testing.md](./infra-and-testing.md) |
