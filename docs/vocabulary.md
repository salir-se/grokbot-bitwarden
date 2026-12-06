# Grok Bot Bitwarden Vocabulary — project memory index

Canonical names and meanings for documentation, code, UI copy, prompts, tests, and operational tooling in `salir-se/grokbot-bitwarden`.
Adapted from `salir-se/salir` (`docs/salir-vocabulary.md`). Detailed topic shards are loaded **only when relevant**.
This index and its topic files form one naming authority. Schemas ([`06-tool-contracts.md`](./spec/06-tool-contracts.md)) and ADRs ([`docs/adr/`](./adr/README.md)) own wire shapes and behavior.

## Load in this order

1. **Read this index** before editing specs, code, UI copy, or tests. Keep its naming rules in context.
2. **Load only the relevant topic(s) below before using or changing domain terms.** Skip unrelated topics; do not load the entire directory.
3. **Resolve ambiguous or overloaded wording** with the [canonical collision map](./vocabulary/collisions.md).
4. **Read the governing source linked by that topic** when the task concerns schemas, permissions, or lifecycle state machines.
5. **Verify implementation claims against current code, schemas, and feature flags.** Vocabulary is a naming authority, not proof that a Proposed ADR or flag-gated capability is implemented or approved for production.

Keep this index **under 8,000 characters**; use ordinary Markdown links only.

## Topic lookup

| Order | Load when the task concerns | Vocabulary |
|---|---|---|
| 1 | Vault Owner, Agent / LLM, `computerUse`, SpaceXSI, Grok Bot, Bitwarden, Salir, Track 1 vs Track 2, Activation Gates A–C, approval mode, allowance | [Product, people, and delivery tracks](./vocabulary/product-and-tracks.md) |
| 2 | Agent Access Protocol v0, `UserClient`, `RemoteClient`, `ap-relay`, Durable Objects, `Noise_NNpsk2`, `PskToken`, `RendezvousCode`, `PeerStatus`, `noise_desync` | [Protocol, cryptography, and relay](./vocabulary/protocol-and-relay.md) |
| 3 | `CredentialProvider`, `BitwardenProvider`, Grok Bot Vault, Connection (`bwc_`), Request (`bwr_`), Grant (`bwg_`), Item Reference (`bwi_`), Audit (`bwa_`), Fill Controller, Extension Credential Receiver, historical Fill Executor/`FillBackend` (F1/F2), Companion Card, `SecretBytes` | [Providers, grants, and browser fill](./vocabulary/providers-grants-and-fill.md) |
| 4 | `APP_ENV`, `CONFIG_PROFILE`, `.secrets/age.key`, root `*.enc.json`, `.env.example.d/*.env`, Cloudflare D1/KV, Vaultwarden E2E, FUC, `login-lab`, Flashwright, Outcome Test | [Infrastructure, environments, and testing](./vocabulary/infra-and-testing.md) |
| Lookup | Overloaded terms (`vault`, `token`, `secret`, `client`, `relay`, `submitted`, `erased`, `skip`) | [Canonical collision map](./vocabulary/collisions.md) |

## Naming rules always in force

- **Brand capitalization:** Always write **Bitwarden** (capital B, lowercase w — never `BitWarden`), **Grok Bot**, **1Password**, **Cursor** (never `Cursor AI`), and **SpaceXSI** (canonical platform owner; `SpaceXAI` appears only in historical v1 drafts).
- **User-facing sign-in copy:** Call Bitwarden credentials **"Bitwarden logins"** (never `"saved logins"`, which refers to Grok Bot Vault). Report fills as **"Bitwarden approved it and Grok Bot filled it"**. Never report `"signed in"` from `FillCredential` — **`submitted` is not `signed in`**.
- **Opaque handles only:** `entry_id` (`bwg_<ULID>`) is a Grok Bot **Grant handle** and `item_ref` (`bwi_<ULID>`) is an ephemeral **Item Reference** (`ADR-014`); neither is a Bitwarden vault item ID (`credentialId`). Never expose `credentialId`, usernames, passwords, TOTP seeds, notes, or URI paths/queries to the LLM (`SEC-1`, `SEC-20`).
- **Separate secret domains:** Never conflate **end-user credentials** (target: transient restricted extension receiver memory, TTL-bound, never persisted as payloads) with **operator infrastructure secrets** (Cloudflare and npm tokens encrypted in root `*.enc.json` via `sops` + `.secrets/age.key`).
- **Distinguish tracks:** Always state whether a capability belongs to **Track 1 (First-Party Native Provider)** or **Track 2 (Public MCP Companion Plugin)**. Never imply a public MCP plugin can perform zero-plaintext native browser autofill.
- **No silent renames:** Preserve existing wire, DB, and tool contract identifiers (`06-tool-contracts.md`, `07-architecture.md`) unless changed via an approved `expand → migrate → contract` migration.

## Vocabulary feedback loop

Repository learning means **reviewed changes to these files**, not hidden memory:

1. Detect candidate terms from adopted specs, ADRs, code, or user decisions.
2. Check existing topic shards and the collision map first; reuse canonical terms.
3. Add or update entries **in the owning topic shard** with meaning, nearest confusing alternative, and governing source.
4. Keep [collisions.md](./vocabulary/collisions.md) aligned whenever an alias or boundary changes.
5. Unapproved brainstorming options, fixtures, and unverified inferences are not domain facts until explicitly adopted.

The [v4 extension profile](./spec/13-extension-autofill-profile.md) places Agent Access decryption and approved-item memory in the restricted receiver; the host package `fill-executor` becomes an opaque Fill Controller. Existing secret-bearing stubs are implementation debt. Bun remains the host/build/test toolchain; extension runtime is Chromium MV3 without Bun/Node globals.

Governing starting points: [Spec Overview](./spec/README.md), [Tool Contracts](./spec/06-tool-contracts.md), [Architecture](./spec/07-architecture.md), [ADR Index](./adr/README.md), [C4 Hosting Map](./architecture-hosting-map.md).

The selected [primary access journey](./architecture/browser-session-access.md) uses **temporary browser-session access** by default and **persistent local CLI availability** as an explicit option. Load [product source-mode terms](./vocabulary/product-and-tracks.md#primary-access-source-modes) for source sessions, two-sided confirmation and the proposed access-coordination MCP profile. These source-mode terms do not weaken the existing receiver, secret-exclusion or fresh per-release approval boundaries.

The [single-code enrollment](./adr/0043-single-code-enrollment-and-shared-connection-status.md) and [saved-URI policy](./adr/0044-saved-uri-policy-for-owner-selected-logins.md) refine the staging journey without changing protected native gates. The [staging hosted trusted-browser profile](./adr/0042-staging-hosted-owner-extension-transport.md) is a separate assurance profile: selected credentials remain absent from our MCP surface, but the agent browser/runtime and destination page are trusted. Load [hosted fill terms](./vocabulary/providers-grants-and-fill.md#hosted-selected-item-delivery) and [evidence levels](./vocabulary/infra-and-testing.md#hosted-delivery-evidence-levels) before describing it as paired, approved, filled or E2E-qualified. Existing native protected-input gates remain intact.
