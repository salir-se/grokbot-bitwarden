# ADR-001: Base Credential Release on Bitwarden Agent Access Protocol v0

**Date**: 2026-12-02
**Status**: Proposed
**Revision**: DRAFT v3 alignment; proposed behavior, not an accepted decision or production authorization.
**Technology Radar**: TRIAL
**Supersedes**: None
**Superseded by**: In part by Proposed [ADR-029](0029-browser-session-primary-and-local-cli-access.md) for CLI-first onboarding, only for its access-coordination profile; no acceptance implied.

## Context and Problem Statement

Grok Bot needs to integrate Bitwarden as a second native credential provider alongside 1Password so users can let autonomous agents sign into websites without pasting passwords into chat, duplicating logins in the Grok Bot Vault, or re-entering credentials in a Secure Form on every run. The integration must enforce a hard security boundary: the LLM/agent must never observe a username, password, TOTP secret/code, or vault session key, and every credential release must require fresh, per-item human approval on a user-controlled device.

Evaluating Bitwarden's ecosystem reveals five distinct integration mechanisms with sharply different security and operational properties: the official Bitwarden MCP server (`@bitwarden/mcp-server`), the local `bw serve` Vault Management REST API, personal API keys (`BW_CLIENTID`/`BW_CLIENTSECRET`), Bitwarden Secrets Manager (`bws`), and the open-source Bitwarden Agent Access protocol (`bitwarden/agent-access`, Apache-2.0). Primary-source verification against `bitwarden/agent-access` (latest release `v0.11.0`, commit `51275627`) confirms that Agent Access is the only mechanism engineered for end-to-end encrypted (Noise NNpsk2 with XChaCha20-Poly1305), just-in-time, human-approved credential release without exposing the user's vault server or master password to Grok Bot.

However, Agent Access protocol v0 is an early alpha with concrete operational and implementation gaps uncovered during specification auditing: `bitwarden.rs` in `aac listen` returns only `uris[0]` (affecting multi-URI items, G-02), maps ambiguous matches and post-unlock vault locks to `NotFound` (G-02), returns raw `login.totp` strings rather than pre-computed codes (G-03 — which fortunately makes TOTP work on Free Bitwarden accounts without Premium), allows multi-device UserClient fan-out without deduplication (G-05), keeps `seen_nonces` in memory across a 24-hour `MAX_MESSAGE_AGE` replay window (G-06), and has an upstream client timeout hang bug (`#161`, G-04). Any adoption decision must wrap and constrain these alpha behaviors defensively.

## Decision Drivers

- **Zero Plaintext to Model (D1 / SEC-1)**: No credential value, TOTP seed/code, vault item ID, or session secret may ever reach the LLM context, tool outputs, logs, or transcripts.
- **Per-Item Human Approval (D2 / SEC-2)**: Every credential release must be explicitly approved just-in-time on a user-controlled device; no standing "approve all" or unlocked vault on the agent box.
- **Security and Operational Control**: Grok Bot must never touch the user's Bitwarden vault server (US cloud, EU cloud, or self-hosted) or store Bitwarden master passwords/`BW_SESSION` keys.
- **1Password UX Parity (D6)**: Tool surfaces, error codes, and approval semantics must mirror 1Password for Agents so existing skills (`sign-in`) and agents need minimal changes.
- **Compatibility & Cost Optimization (NFR-10 / A-9)**: Must work for Free Bitwarden accounts (including TOTP via `bw get item`), EU cloud, and self-hosted Vaultwarden/Bitwarden without paid-tier requirements.
- **Alpha Maturity Containment (D5 / R-1)**: Protocol v0 is unstable; Grok Bot must isolate upstream churn behind a pinned SDK and an internal transport abstraction.

## Considered Options

### Option 1: Bitwarden Agent Access Protocol v0 via Pinned Rust SDK (Chosen)
- **Pros**: End-to-end encrypted Noise NNpsk2 tunnel between RemoteClient and UserClient; UserClient-side approval decision (fresh human interaction requires the ADR-004 release gate); Grok Bot never contacts the user's vault server (works automatically for US/EU/self-hosted and Free accounts); Apache-2.0 open-source protocol with multi-vendor interest (Dashlane contributor).
- **Cons**: Early alpha (`v0.11.0`, stalled >3 months); lacks write operations (`credential-create`), structured error enums, and purpose metadata; `aac listen` has `uris[0]` and `NotFound` mapping quirks (G-02); requires a production-hardened relay (ADR-007) and a Grok Bot-side Fill Executor (ADR-002).

### Option 2: Official Bitwarden MCP Server (`bitwarden/mcp-server`)
- **Pros**: Officially released by Bitwarden; wraps `bw` CLI and Public API with ready-made MCP tool definitions; supports full vault CRUD immediately.
- **Cons**: Returns plaintext passwords and vault items directly to the LLM (violates D1/SEC-1); requires an unlocked `BW_SESSION` on the host; official README explicitly warns *"local-only — never deploy to cloud or containers"*; no per-item human approval model.

### Option 3: `bw serve` Vault Management REST API + Personal API Key
- **Pros**: Mature, stable Bitwarden CLI capability; supports item search, CRUD, password generation, and TOTP (`bw get totp` on Premium).
- **Cons**: Personal API keys (`BW_CLIENTID`/`BW_CLIENTSECRET`) only log in and **cannot unlock** a vault without the master password or `BW_SESSION`; hosting an unlocked `bw serve` daemon on a box where agents have Shell access violates D1/D2/SEC-3; exposes the entire vault to any caller that reaches localhost:8087.

### Option 4: Bitwarden Secrets Manager (`bws` / SDK)
- **Pros**: Production-ready, headless-friendly machine accounts with revocable `BWS_ACCESS_TOKEN` credentials and project-level scoping.
- **Cons**: Separate paid/freemium product (Free: 2 users, 3 projects, 3 machine accounts) designed for CI/CD and service secrets, not personal website logins; lacks browser autofill URI semantics and interactive human approval. (Deferred to ADR-005 for P3 machine secrets only.)

## Decision

We will adopt **Bitwarden Agent Access protocol v0** as the sole credential-release transport for the native Bitwarden login integration, embedding the Apache-2.0 Rust SDK (`bitwarden/agent-access`, pinned by exact commit hash) inside Grok Bot's isolated Fill Executor (ADR-002) behind an internal `AgentAccessTransport` wrapper interface.

To contain protocol v0 alpha limitations and the gaps verified in primary-source research (G-02 through G-08), the transport wrapper will enforce six mandatory guardrails:
1. **Protocol Pinning & Allow-Listing (NFR-11, SEC-15)**: Pin protocol version `v0` and allow-list only `handshake-init`, `handshake-response`, `credential-request`, and `credential-response`; drop and count unknown message types.
2. **Independent Application Timeouts (NFR-4, G-04/#161)**: Enforce the 180 s default (30–600 s configurable) approval timeout inside the Fill Executor (`tokio::time::timeout`), independent of `ap-client` SDK timeouts.
3. **First-Terminal-Response-Wins Deduplication (G-05)**: Because the relay fans out `Send` frames to all UserClient devices sharing a fingerprint, remove `proto_request_id` from the active pending map on the first terminal response and immediately zeroize/drop any subsequent duplicate frames.
4. **Application-Layer Replay Guard (G-06)**: Because `seen_nonces` is in-memory only and `MAX_MESSAGE_AGE` is 86,400 s (24 h past; `CLOCK_SKEW_TOLERANCE` is 60 s future), reject and zeroize any `credential-response` whose `requestId` is not in the live in-memory pending map (closing post-restart replay).
5. **Fail-Closed Optional Fields & Error Mapping (G-08, §7.3.3)**: Tolerate any subset of optional `CredentialResponse` fields, but fail closed (`HOST_MISMATCH`) if both `uri` and `domain` are absent, and fail closed (`FILL_FAILED`) if `password` is null in `auto`/`password_only` mode. Map v0 free-form error strings via deterministic substring rules until Bitwarden ships structured error enums.
6. **P2 Free-Account TOTP Support (G-03, FR-17)**: Because `bitwarden.rs` returns raw `login.totp` from `bw get item` (working on Free accounts), classify and compute RFC 6238 codes in the Fill Executor for `otpauth://`, bare Base32 secrets, 6–8 digit codes, and `steam://`, failing closed with `TOTP_UNAVAILABLE` on unrecognized strings.

```rust
// Conceptual boundary isolating upstream bitwarden/agent-access alpha churn
pub trait AgentAccessTransport: Send + Sync {
    async fn pair_psk(&self, relay_url: &Url, token: SecretPskToken) -> Result<PairedSession, TransportError>;
    async fn request_credential(
        &self,
        session: &ConnectionId,
        request_id: Uuid,
        query: CredentialQuery,
        timeout: Duration, // Enforced independently of ap-client (#161)
    ) -> Result<ZeroizingCredential, TransportError>;
}
```

## Consequences

### Positive Consequences
- **Conditional Security Fit**: D1 depends on verified ADR-002/008 isolation. D2 remains a release gate under ADR-004: stock protocol v0 permits UserClient policy decisions and does not prove a fresh human prompt. Encryption alone does not establish approval provenance.
- **Universal Bitwarden Compatibility**: Works across US cloud, EU cloud, self-hosted Bitwarden/Vaultwarden, and Free accounts (including TOTP extraction per G-03) with zero server-URL configuration in Grok Bot.
- **Future Multi-Provider Leverage**: Protocol v0 is open and Apache-2.0 licensed with Dashlane participation, aligning with ADR-009's provider abstraction.
- **Zero Cost for Protocol/SDK**: Apache-2.0 license permits embedding and self-hosting without licensing fees.

### Negative Consequences
- **Alpha Protocol Churn Risk (R-1)**: Breaking changes in `bitwarden/agent-access` require maintaining our `AgentAccessTransport` adapter and running contract tests against the upstream `example` provider.
- **Degraded Edge Cases on `aac` v0.11.0 (G-02)**: Multi-URI Bitwarden items across different registrable domains fail `SEC-7` because `bitwarden.rs` returns only `uris[0]`; multi-match ambiguity and post-unlock vault locks degrade to `CREDENTIAL_NOT_FOUND` until upstream switches from `bw get item` to `bw list items`.
- **Missing v0 Capabilities (D-3)**: Credential creation (`RequestBitwardenSaveLogin`, P2), structured error enums, and native approval purpose metadata are unavailable in v0 and require interim workarounds (ADR-004, ADR-006).
- **Linux ARM64 Gap (`#165`)**: Users on Linux ARM64 have no prebuilt `aac` binary and must build from source.

### Neutral Consequences
- **No Vault-Server Network Dependency**: `provider_connection.server_env` remains `NULL`/reserved because vault connectivity is strictly a UserClient responsibility.
- **MCP Server & `bw serve` Classified as HOLD**: Neither mechanism will be used for Grok Bot's agent credential path.

## Implementation Requirements

### Immediate Tasks
- [ ] Pin `bitwarden/agent-access` Rust crates by exact git commit hash and audit dependencies (SEC-15).
- [ ] Implement `AgentAccessTransport` wrapper with independent `tokio::time::timeout` (NFR-4), message-type allow-list (NFR-11), and first-terminal-response-wins map (G-05).
- [ ] Implement v0 free-form error string mapper (§7.3.3) and fail-closed optional-field validator (G-08).
- [ ] Add contract test suite running against the upstream `example` provider and replay/duplicate-frame unit tests (T-SEC-04).

### Future Considerations
- [ ] Upgrade `AgentAccessTransport` when Bitwarden ships structured error enums, `purpose` metadata, and `credential-create` (D-3, P2).
- [ ] Contribute or track upstream fixes for `bitwarden.rs` multi-URI matching, `bw list items` ambiguity detection, and `aac` Linux ARM64 releases (`#165`).
- [ ] Promote from `TRIAL` to `ADOPT` once protocol reaches v1 stability and production telemetry meets >= 90% approval-to-fill reliability.

## Related Decisions

- **ADR-002**: Isolated Fill Executor Behind FillBackend Interface - Executes the Agent Access `RemoteClient` and fills credentials into the browser without LLM exposure.
- **ADR-003**: KMS Envelope Encryption for Pairing and Noise Session Keys - Secures the Ed25519 identity key, PSK, and persisted Noise transport state required by Agent Access.
- **ADR-004**: Human-in-the-Loop Approval UX - Compensates for Agent Access v0's missing `purpose` metadata and CLI-only `aac listen` approval UI.
- **ADR-005**: Bitwarden Secrets Manager for Machine Secrets - Handles headless machine secrets that are out of scope for Agent Access website logins.
- **ADR-006**: Interim Credential Handling Strategy - Bridges the gap while Agent Access and native Bitwarden UserClients mature.
- **ADR-007**: Self-Hosted Hardened `ap-relay` with Peer-Presence Extension - Provides the production WebSocket relay required by Agent Access v0.
- **ADR-009**: Multi-Provider `CredentialProvider` Abstraction - Integrates `BitwardenProvider` (backed by Agent Access) alongside 1Password.

## References

- [Bitwarden Agent Access Repository](https://github.com/bitwarden/agent-access)
- [Agent Access Protocol v0 Specification](https://github.com/bitwarden/agent-access/blob/main/protocol-v0.md)
- [Agent Access `bitwarden.rs` Provider Implementation](https://github.com/bitwarden/agent-access/blob/main/crates/ap-cli/src/providers/bitwarden.rs)
- [Introducing Bitwarden Agent Access SDK (2026-03-24)](https://bitwarden.com/blog/introducing-agent-access-sdk/)
- [Bitwarden Official MCP Server](https://github.com/bitwarden/mcp-server)
- [Bitwarden CLI & `bw serve`](https://bitwarden.com/help/cli/)
- [Spec Pack: `08-adrs.md` (ADR-1) and `11-gap-analysis-and-research.md` (G-02..G-08)](../spec/11-gap-analysis-and-research.md)

---

*Establishes Bitwarden Agent Access protocol v0 (behind a pinned, hardened transport wrapper) as the exclusive transport for just-in-time, human-approved website login release.*
