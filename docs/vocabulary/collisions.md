# Canonical Collision Map

Quick lookup for overloaded or easily confused terms across `grokbot-bitwarden`. Always qualify these words using the canonical term.

| Ambiguous Word | Meanings in This Project | Canonical Term to Use | Owning Topic |
|---|---|---|---|
| **vault** | (1) User's Bitwarden vault; (2) Grok Bot's built-in Vault (`Vault` tool); (3) restricted receiver's transient approved-item memory | **Bitwarden Vault** / **Grok Bot Vault** / **Receiver Grant Memory** | [providers-grants-and-fill.md](./providers-grants-and-fill.md) |
| **secret** | (1) End-user password/TOTP released via Agent Access; (2) Operator/CI Cloudflare or Axiom API token | **User Credential** (transient receiver memory, never host-controller plaintext or persistent payload storage) vs. **Operator Infra Secret** (`secrets/*.enc.json`) | [infra-and-testing.md](./infra-and-testing.md) |
| **token** | (1) 129-char Agent Access PSK pairing token; (2) 88-char `BW_SESSION`; (3) OAuth 2.1 access/refresh token; (4) Cloudflare/Axiom API token; (5) short-lived GitHub OIDC identity for npm trusted publishing | **`PskToken`** / **`BW_SESSION`** / **OAuth token** / **`CLOUDFLARE_API_TOKEN`** / **npm trusted publisher** | [protocol-and-relay.md](./protocol-and-relay.md) |
| **client** | (1) Bitwarden-side peer holding the vault; (2) Grok Bot-side peer requesting credentials | **`UserClient`** vs. **`RemoteClient`** (target: restricted receiver) | [protocol-and-relay.md](./protocol-and-relay.md) |
| **relay** | (1) Bitwarden's non-prod demo relay `wss://ap.lesspassword.dev`; (2) Our hardened Cloudflare Durable Objects relay | **Demo relay (HOLD)** vs. **Hardened `ap-relay`** | [protocol-and-relay.md](./protocol-and-relay.md) |
| **saved login** | Grok Bot Vault login (`Vault save kind:"login"`), NOT a Bitwarden login | **"Grok Bot Vault login"** vs. **"Bitwarden login"** | [providers-grants-and-fill.md](./providers-grants-and-fill.md) |
| **submitted** | Form submission attempted by `FillCredential` (`submitted: true`); does NOT prove authentication succeeded | **`submitted`** (agent must still verify page state for **`signed in`**) | [providers-grants-and-fill.md](./providers-grants-and-fill.md) |
| **erased / deleted** | (1) `<= 5 s` live DB key removal & RAM zeroization on Disconnect; (2) Historical backup / D1 Time Travel snapshots | **Live cleanup/fencing** vs. **Backup retention + independent revocation authority** | [database-migrations.md](../architecture/database-migrations.md) |
| **SpaceXAI** | Historical spelling in v1 spec drafts | **SpaceXSI** (canonical platform name from official platform spec) | [product-and-tracks.md](./product-and-tracks.md) |
| **BitWarden** | Incorrect capitalization (violates Bitwarden Brand Guidelines) | **Bitwarden** (capital B, lowercase w) | [`11-gap-analysis-and-research.md`](../spec/11-gap-analysis-and-research.md) (G-13) |
| **skip** | A test asserting a guard, fallback, or refusal | **Refusal/guard test** (never counts as an **Outcome Test**) | [testing-strategy.md](../architecture/testing-strategy.md) |
| **env** | (1) Runtime location (`local`, `ci`); (2) Target resource profile (`local`, `staging`, `production`) | **`APP_ENV`** vs. **`CONFIG_PROFILE`** | [infra-and-testing.md](./infra-and-testing.md) |
| **handoff** | (1) 30-second browser invitation that admits another browser to the access page (`handoffCode` in the room); (2) one-time code that moves the source from the page to the local CLI | **Browser invitation** vs. **CLI handoff code** | [product-and-tracks.md](./product-and-tracks.md#primary-access-source-modes) |
| **lease** | (1) Server-observed source liveness (five seconds after the last accepted heartbeat); (2) proposed source-signed live lease checked by the receiver (BSA-05); (3) receiver live-use leases of ADR-020 | **Source lease** vs. **source-signed live lease** vs. **receiver live lease** | [product-and-tracks.md](./product-and-tracks.md#primary-access-source-modes) |

**CDP control is not credential transport:** the host controller may use private CDP for trusted metadata/extension-worker operations; credential values and password typing stay in the restricted receiver. An opaque host Grant is not a host credential cache. See the [extension profile](../spec/13-extension-autofill-profile.md).

## Hosted profile distinctions

| Overloaded wording | Use instead | Boundary |
| --- | --- | --- |
| **approved** | **Decision record approved** or **fresh local Allow fill** | A stored/server decision or active allowance cannot authorize hosted credential encryption. |
| **paired** | **Receiver fingerprint confirmed** or **current source accepted** | Remembering public receiver identity does not retain vault keys, signing authority or per-fill consent. |
| **secure / protected fill** | **Trusted-browser hosted input** or **protected native receiver input** | The hosted profile trusts the agent runtime/destination DOM; the native profile retains independent observation controls. |
| **E2E passed** | **Component**, **actor Docker**, **hosted Docker**, **deployed staging**, or **physical phone/Grok** evidence | Every report names what really ran and which backends/identities/gestures were fixtures. |

The [staging hosted decision](../adr/0042-staging-hosted-owner-extension-transport.md) owns these refinements. They do not rename native wire handles or relax the protected profile.
