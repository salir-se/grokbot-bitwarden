# ADR-014: Two-Stage Metadata Discovery (`name` + `host`) vs. Permission-Gated Secret Release

**Date**: 2026-12-02
**Status**: Accepted
**Technology Radar**: TRIAL
**Supersedes**: None (refines `SEC-1` item-title restriction and `README.md` out-of-scope note)
**Superseded by**: None

## Context and Problem Statement

In DRAFT v1–v3, `SEC-1` prohibited exposing Bitwarden item titles (`name`) to the LLM at all. While maximally conservative, this prevents a core user workflow (**US-16**):

> *"As a Grok Bot user, I want to ask Grok Bot to find credentials in my Bitwarden vault and use them for a specific web page, without Grok Bot accessing any secret values until I grant explicit permission."*

Without metadata-only discovery, the agent cannot disambiguate between multiple logins for the same domain (e.g., `"GitHub — Personal"` vs. `"GitHub — Salir Bot"`), confirm whether a credential exists before navigating, or let the user pick by name in conversation.

However, unrestricted vault listing introduces real privacy and security risks: dumping an entire vault's titles into the LLM leaks sensitive personal entries (banking, healthcare, private services) and widens prompt-injection targets.

## Decision Drivers

- **Natural User Discovery (`US-16`)**: Users must be able to ask Grok Bot to find a Bitwarden login by name/site and apply it to a specific web page.
- **Zero Plaintext Secrets Without Special Permission (`SEC-1`, `SEC-2`)**: Reading item names MUST NEVER grant access to usernames, passwords, TOTP seeds/codes, notes, custom fields, or raw Bitwarden `credentialId` values. Releasing and filling any secret still requires explicit per-item human approval (`RequestBitwardenLogins` → `UserClient` approval → `FillCredential`).
- **Privacy & Prompt-Injection Minimization (`SEC-20`)**: Avoid full-vault dumps; enforce opt-in per connection, query-scoped search (`<= 10` results), and optional collection scoping.
- **Protocol v0 Reality**: Stock `bitwarden/agent-access` Protocol v0 (`v0.11.0`) has no metadata-only discovery frame yet (`protocol-v0.md` §5 only has `credential-request` / `credential-response`), so discovery requires either a managed protocol extension (`credential-discover`) or Track 2 companion support.

## Considered Options

### Option 1: Two-Stage Opt-In Query-Scoped Metadata Discovery (`SearchBitwardenItems`) + Explicit Permission Gate (Chosen)
- **Pros**: Satisfies `US-16` cleanly; separates **catalog visibility** (`bwi_<ULID>` opaque `item_ref`, `name`, `hosts[]`) from **secret release** (`RequestBitwardenLogins` + human approval); never exposes usernames, passwords, TOTP, notes, or raw `credentialId`; caps results (`<= 10`) and requires explicit connection opt-in (`allow_item_name_discovery: true`) to protect privacy.
- **Cons**: Requires a protocol extension (`credential-discover`) beyond stock Agent Access Protocol v0 (degrades cleanly to `FEATURE_UNAVAILABLE` on stock v0 `aac listen`); item names themselves may contain sensitive hints if users put secrets in item titles (mitigated by opt-in, collection scoping, and UI warning).

### Option 2: Keep Zero Item-Name Visibility (Original v1–v3 Rule)
- **Pros**: Zero title metadata ever enters LLM context.
- **Cons**: Blocks `US-16`; agent cannot help the user find or disambiguate logins before requesting approval.

### Option 3: Full Vault Export / Listing to LLM
- **Pros**: Simple to implement.
- **Cons**: Severe privacy leak (exposes unrelated banking/medical titles to the LLM context) and huge prompt-injection surface. Rejected.

## Decision

We adopt a **Two-Stage Discovery + Special-Permission Release** model:

1. **Stage 1 — Read-Only Metadata Discovery (`SearchBitwardenItems`, `FR-28`, `SEC-20`):**
   - Returns **ONLY** `{ item_ref: "bwi_<ULID>", name: string, hosts: string[] }` (max 10 results per query, rate-limited).
   - **Strictly excluded:** `username`, `password`, `totp`, `notes`, `custom_fields`, full URI paths/queries, and raw Bitwarden `credentialId` (mapped internally inside Fill Executor, expires with conversation).
   - **Gated by opt-in:** Requires `allow_item_name_discovery: true` on the connection (default `false`; configurable in Settings, with clear warning not to store secrets in item names) and optional collection allow-list (`P3`).
   - **Protocol degradation:** Uses managed `credential-discover` frame when supported by the `UserClient`; returns `FEATURE_UNAVAILABLE` on stock Protocol v0 clients so the agent falls back to `RequestBitwardenLogins` by `website`.
2. **Stage 2 — Special Permission for Secret Release (`RequestBitwardenLogins` + `FillCredential`):**
   - Agent passes `item_ref` (`bwi_<ULID>`) + target `website` (`https://...`) to `RequestBitwardenLogins`.
   - Fill Executor resolves `item_ref` → `credentialId` internally and sends a standard `credential-request` requiring **explicit human approval in Bitwarden (`SEC-2`)**.
   - Single-use, short-lived Grant (`bwg_<ULID>`, `<= 300 s` TTL, zeroized on fill) and exact-origin binding (`SEC-6`) remain 100% unchanged.

## Consequences

### Positive Consequences
- Unlocks `US-16` (*"find my credentials in Bitwarden and use them on this page"*) with zero compromise on password/TOTP/username secrecy.
- Eliminates multi-account ambiguity before popping an approval prompt in Bitwarden.

### Negative Consequences
- Refines `SEC-1`: item `name` and registrable `hosts[]` are now explicitly allowed in `SearchBitwardenItems` results when the user opts in; all credential secrets and usernames remain strictly forbidden.
- Requires a `credential-discover` extension on the `UserClient` side (not present in stock `aac` v0.11.0).

## Implementation Requirements

### Immediate Tasks
- [x] Add `US-16` (`AC-16.1..16.5`), `FR-28`, `SEC-20`, and `SearchBitwardenItems` contract (`bwi_<ULID>`) to the specification pack.
- [ ] Add `bwi_` (`item_ref`) prefix to `packages/common/src/ids.ts`.
- [ ] Implement `credential-discover` handler in `packages/fake-user-client` and Fill Executor with opt-in & rate-limit enforcement.

## Related ADRs
- [ADR-001](./0001-agent-access-protocol-transport.md) — Base Agent Access Protocol v0 (extended by `credential-discover`).
- [ADR-004](./0004-human-in-the-loop-approval-ux.md) — Special permission (explicit human approval) remains mandatory for Stage 2 secret release.
- [ADR-009](./0009-credential-provider-abstraction-and-dispatch.md) — `cursor.keychain` tool surface (`SearchBitwardenItems`).
