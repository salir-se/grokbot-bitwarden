# ADR-006: Interim Credential Handling Strategy Prior to Native Bitwarden Support

**Date**: 2026-12-02
**Status**: Proposed
**Revision**: DRAFT v3 alignment; proposed behavior, not an accepted decision or production authorization.
**Technology Radar**: ADOPT
**Supersedes**: None
**Superseded by**: None

## Context and Problem Statement

Delivering the native Bitwarden integration requires coordinated SpaceXAI platform engineering (isolated Fill Executor in ADR-002, CDP isolation in ADR-008, hardened relay in ADR-007, `CredentialProvider` abstraction in ADR-009) as well as upstream Bitwarden maturity (native desktop/mobile approval UI `#166`, browser extension fill API `#167`, and `bitwarden.rs` fixes from G-02/G-04). Meanwhile, active bots (such as Marketing - Distro Bot and Salir) need website sign-ups, logins, and Telegram/Discord machine secrets today.

Currently, `bw` CLI is installed on the box but intentionally unauthenticated, and the bot's Bitwarden master password exists only as Grok Bot Vault fill references. There is strong temptation to unblock automation prematurely by setting `BW_SESSION` on the box, running `bw serve`, or connecting Bitwarden's official MCP server. Primary-source verification confirms all three shortcuts violate our non-negotiable zero-plaintext-to-model and trust-boundary invariants (SEC-1, SEC-3) and expose the entire vault to agent Shell access. A disciplined interim operating standard is required so teams can ship work safely today without creating security debt.

## Decision Drivers

- **Zero New Security Risk (SEC-1 / SEC-3)**: Never introduce master passwords, `BW_SESSION` keys, or unlocked `bw serve` daemons onto a box where agents have Shell access.
- **Immediate Operational Continuity**: Unblock website sign-ups/logins (e.g., Marketing - Distro Bot) and Salir's Telegram/Discord secrets today using existing production primitives.
- **Safe Upstream Validation**: Allow engineers to test `bitwarden/agent-access` (`aac listen`/`aac connect`) against sample data without exposing production vaults to alpha software (`v0.11.0`, G-04).
- **Backward Compatibility & Zero Rework**: Avoid temporary hacks that diverge from the `sign-in` skill or require painful migration once native Bitwarden support ships.
- **Cost Optimization**: Use existing Grok Bot Vault and free Bitwarden organization features at zero incremental cost.

## Considered Options

### Option 1: Grok Bot Vault for Site Logins + Web Vault Fill Refs + Non-Production `aac` Lab (Chosen)
- **Pros**: Zero new security risk; works immediately with existing `Vault save kind:"login"` and Secure Form flows; keeps `BW_SESSION` and master passwords strictly off the box; allows safe developer experimentation with `aac` using `--provider example` and sample data.
- **Cons**: Requires duplicating newly generated site logins in Grok Bot Vault until native Bitwarden `RequestBitwardenSaveLogin` (P2) ships; manual web-vault interaction needed for shared "Salir bot" org secret notes; no Bitwarden-driven auto-fill yet.

### Option 2: Authenticate `bw` CLI / `bw serve` with `BW_SESSION` on the Box
- **Pros**: Immediate programmatic access to Bitwarden items from scripts on the box.
- **Cons**: Places an unlocked vault session key directly inside the agent's Shell environment, exposing every login in the vault to prompt injection or Shell inspection; violates SEC-1 and SEC-3. Classified as HOLD.

### Option 3: Deploy Official `@bitwarden/mcp-server` Against the Bot's Vault
- **Pros**: Immediate LLM tool integration for reading and writing Bitwarden items.
- **Cons**: Explicitly forbidden by Bitwarden's own README (*"never deploy to cloud or containers"*); streams plaintext passwords directly into LLM context and transcripts; violates D1/SEC-1. Classified as HOLD.

## Decision

We will adopt a **bounded interim operating standard** until SpaceXAI ships native Bitwarden support (ADR-001 through ADR-009):

1. **Website Logins & Sign-Ups**: Use Grok Bot Vault (`Vault save kind:"login"` for generated passwords and Vault fill refs) and Secure Form (`RequestUserForm`) per the existing `sign-in` skill. Explicitly prohibit placing Bitwarden master passwords, `BW_SESSION` tokens (guarded by the 88-char Base64 chat redaction heuristic in G-07), or `bw serve` daemons on the agent box.
2. **Shared Human-Managed Store**: Keep the "Salir bot" Bitwarden organization as the human-managed source of truth, accessed manually via the Bitwarden web vault using Vault fill refs for secret notes, with zero automated CLI unlocking.
3. **Machine Secrets**: Maintain current Telegram/Discord secret handling and run a scoped, non-production evaluation of Bitwarden Secrets Manager's free tier (ADR-005).
4. **Developer Protocol Lab (Non-Production Only)**: Engineers validating Agent Access MAY run `aac listen` / `aac connect` on a local laptop with `--provider example` or throwaway sample credentials only (respecting Bitwarden's explicit alpha warning not to use production data on `v0.11.0`, G-04).
5. **Upstream Advocacy**: Submit the formal feature request (`10-interim-and-feature-request.md`) to SpaceXAI and track Bitwarden upstream issues (`#161`, `#165`, `#166`, `#167`).

## Consequences

### Positive Consequences
- **No Unlocked CLI Added to Shared Box**: Keeps the prohibited vault-session shortcut out of the interim workflow; existing Vault/browser controls retain their existing trust assumptions.
- **Immediate Productivity**: Unblocks Marketing - Distro Bot sign-ups and Salir operations today with zero engineering wait time.
- **De-Risks Native Implementation**: Local `aac` lab testing surfaces upstream quirks (like G-02 and G-04) before production rollout.

### Negative Consequences
- **Temporary Credential Duplication**: Logins created via `Vault save kind:"login"` are stored in Grok Bot Vault rather than Bitwarden until P2 write support ships.
- **Manual Overhead for Shared Notes**: Accessing the "Salir bot" Bitwarden org still requires human-driven web-vault sessions.

### Neutral Consequences
- **Temporary Lifecycle**: This ADR is designed to be superseded or retired once native Bitwarden P1/P2 reaches GA and users migrate off interim Vault entries.
- **Explicit HOLD on Unsafe Workarounds**: `BW_SESSION` on the box, `bw serve`, and `@bitwarden/mcp-server` remain permanently classified as `HOLD`.

## Implementation Requirements

### Immediate Tasks
- [ ] Enforce operational rule keeping `bw` unauthenticated on the box and banning `BW_SESSION` in box env/files/chat.
- [ ] Route all new bot website sign-ups through `Vault save kind:"login"` and Secure Form.
- [ ] Send the feature request (`10-interim-and-feature-request.md`) to SpaceXAI.

### Future Considerations
- [ ] Migrate interim Grok Bot Vault logins to Bitwarden once native P1/P2 support reaches GA and mark this ADR `Superseded`.

## Related Decisions

- **ADR-001**: Base Credential Release on Bitwarden Agent Access Protocol v0 - Defines the target native architecture that will eventually replace this interim workaround.
- **ADR-004**: Human-in-the-Loop Approval UX - Explains why CLI-only `aac listen` maturity (`#166`) necessitates an interim strategy for non-technical workflows.
- **ADR-005**: Bitwarden Secrets Manager for Machine Secrets - Defines the P3 target path for the Telegram/Discord machine secrets kept on interim handling here.

## References

- [Spec Pack: `08-adrs.md` (ADR-6)](../spec/08-adrs.md)
- [Spec Pack: `10-interim-and-feature-request.md`](../spec/10-interim-and-feature-request.md)
- [Spec Pack: `11-gap-analysis-and-research.md` (G-04, G-07)](../spec/11-gap-analysis-and-research.md)
- [Bitwarden Agent Access Repository (Alpha Warning)](https://github.com/bitwarden/agent-access)

---

*Establishes Grok Bot Vault, Secure Form, and non-production local `aac` testing as the mandatory bounded interim operating standard until native Bitwarden support ships.*
