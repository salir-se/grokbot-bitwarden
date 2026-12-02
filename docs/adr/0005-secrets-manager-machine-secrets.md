# ADR-005: Bitwarden Secrets Manager for Headless Machine Secrets (P3)

**Date**: 2026-12-02
**Status**: Proposed
**Revision**: DRAFT v3 alignment; proposed behavior, not an accepted decision or production authorization.
**Technology Radar**: ASSESS
**Supersedes**: None
**Superseded by**: None

## Context and Problem Statement

While ADR-001 through ADR-004 solve interactive website login sign-ins via human-approved Bitwarden Agent Access, autonomous bots and scheduled routines (such as the Salir bot's Telegram and Discord integrations) also require non-interactive, headless access to machine secrets (API tokens, bot tokens, webhook secrets). Routing machine secrets through Agent Access is an architectural mismatch: Agent Access requires a human to approve every release (ADR-004) and returns website-login schemas rather than scoped infrastructure secrets. Conversely, leaving machine secrets in `.env` files on the box or duplicating them in the Grok Bot Vault sacrifices centralized rotation, expiration, and organization-level access control.

Bitwarden offers a separate product — **Bitwarden Secrets Manager** (`bws` CLI and official Rust/Python/JS SDKs) — specifically designed for headless workloads using revocable machine accounts and expiring `BWS_ACCESS_TOKEN` credentials. Secrets Manager has a free tier (2 users, 3 projects, 3 machine accounts) but is not automatically included in a free Password Manager organization; it must be explicitly activated by an organization owner/admin. Because MVP focuses strictly on website logins (P1), machine-secret integration belongs in P3 as an isolated provider facet so it does not complicate or delay MVP delivery.

## Decision Drivers

- **Headless Routine Capability (D3)**: Scheduled and background jobs need reliable, unattended access to service tokens without stalling on human approval prompts.
- **Zero Plaintext to Model (D1 / SEC-1)**: Even for machine secrets, tokens must be injected into approved execution environments (`bws run`-style) and never returned in LLM-visible tool outputs.
- **Least-Privilege & Revocability (G4)**: Machine accounts scoped to specific Secrets Manager projects with expiring, independently revocable `BWS_ACCESS_TOKEN` credentials minimize blast radius.
- **Clean Domain Separation**: Keep machine-secret infrastructure strictly decoupled from website-login Agent Access flows so neither product's constraints pollute the other.
- **Cost Optimization**: Leverage the Secrets Manager free tier (2 users, 3 projects, 3 machine accounts) for small deployments while transparently surfacing tier limits for larger orgs.

## Considered Options

### Option 1: Dedicated P3 `SecretsManagerProvider` Facet with `bws run`-Style Env Injection (Chosen)
- **Pros**: Purpose-built for headless machine secrets; supports revocable, expiring `BWS_ACCESS_TOKEN` credentials and project-level scoping; keeps secrets out of LLM context via runtime environment injection; cleanly deferred to P3 without delaying MVP website logins.
- **Cons**: Requires activating a separate Bitwarden product per organization; free tier caps at 2 users, 3 projects, and 3 machine accounts; adds a second Bitwarden SDK (`bitwarden/sdk-sm`) to maintain in P3.

### Option 2: Reuse Bitwarden Password Manager CLI (`bw`) for Machine Secrets
- **Pros**: Single product and single vault for both website logins and API tokens; no Secrets Manager activation needed.
- **Cons**: Requires keeping an unlocked `BW_SESSION` or master password on the headless server (personal API keys cannot unlock a vault); exposes the entire Password Manager vault rather than project-scoped machine secrets; violates SEC-3/SEC-4.

### Option 3: Keep Machine Secrets Permanently in Grok Bot Vault or Local `.env` Files
- **Pros**: Zero integration effort; works today for existing Telegram/Discord bots.
- **Cons**: Duplicates secrets outside Bitwarden (breaks single source of truth); lacks Bitwarden org-level audit, token expiration, and project scoping. (Retained only as the interim path in ADR-006.)

## Decision

We will defer headless machine-secret support to **Phase 3 (P3)** as a separate provider facet, **`SecretsManagerProvider`**, completely decoupled from the Agent Access website-login pipeline (ADR-001).

In P3, `SecretsManagerProvider` will expose a narrow tool surface (`GetMachineSecretRef`) that resolves opaque secret references and injects values directly into approved routine process environments (`bws run`-style) inside the isolated execution boundary, never returning secret values to the LLM. The organization's `BWS_ACCESS_TOKEN` will be stored using the same regional cloud KMS envelope encryption pattern established in ADR-003, with explicit UI controls for token rotation and revocation.

This remains a proposed isolated-runner design, not a property of public MCP or the shared agent microVM. Env injection is prohibited into agent-readable or agent-modifiable processes. The runner must use operator-controlled approved executables, isolated PID/mount namespaces, designated service egress, and allow-listed metadata output; shared-shell env inspection or arbitrary script execution cannot satisfy zero model exposure. Validate this runner boundary before any real secret injection.

```typescript
// P3 boundary — strictly separate from Agent Access website login grants
export interface SecretsManagerProvider {
  resolveAndInject(req: {
    secretRefId: string;   // Opaque reference; never returns plaintext to LLM
    targetEnvVar: string;
    routineRunId: string;
  }): Promise<{ ok: true; injected: true } | { ok: false; errorCode: string }>;
}
```

## Consequences

### Positive Consequences
- **True Headless Automation**: Unblocks scheduled routines (e.g., Telegram/Discord bots) with revocable, expiring machine tokens and project-scoped least privilege.
- **Protects MVP Scope**: Keeps P1 focused on Agent Access website logins without introducing a second Bitwarden product dependency upfront.
- **Consistent Security Posture**: Reuses ADR-003 KMS envelope encryption and preserves D1 (zero plaintext in LLM context).

### Negative Consequences
- **Additional Product & Licensing Friction**: Organizations must explicitly activate Bitwarden Secrets Manager; deployments exceeding 3 projects or 3 machine accounts incur paid Secrets Manager licensing.
- **Delayed Headless Relief**: Teams needing centralized Bitwarden management for bot tokens must continue using the interim approach (ADR-006) until P3 ships.
- **Second SDK Surface**: P3 introduces `bitwarden/sdk-sm` alongside `bitwarden/agent-access`.

### Neutral Consequences
- **No Impact on Website Logins**: Website autofill remains exclusively on Agent Access (ADR-001) and `FillBackend` (ADR-002).
- **ASSESS Radar Ring**: Remains in `ASSESS` until P1/P2 ship and a pilot with the Salir bot validates free-tier ergonomics and SDK stability.

## Implementation Requirements

### Immediate Tasks
- [ ] Document the architectural separation between website logins (Agent Access) and machine secrets (Secrets Manager) in user-facing Bitwarden integration docs.
- [ ] Run a non-production evaluation of Bitwarden Secrets Manager free tier (2 users / 3 projects / 3 machine accounts) for Salir's Telegram/Discord tokens (linked to ADR-006).

### Future Considerations
- [ ] Design P3 `GetMachineSecretRef` tool contract and isolated routine env-injection runner.
- [ ] Reuse ADR-003 KMS envelope encryption for `BWS_ACCESS_TOKEN` storage and Settings UI rotation/revocation.
- [ ] Promote from `ASSESS` to `TRIAL` after P1/P2 GA and successful Salir pilot.

## Related Decisions

- **ADR-001**: Base Credential Release on Bitwarden Agent Access Protocol v0 - Establishes why Secrets Manager is rejected for website logins and kept separate.
- **ADR-003**: KMS Envelope Encryption for Pairing and Noise Session Keys - Provides the exact encryption pattern reused to store `BWS_ACCESS_TOKEN`.
- **ADR-006**: Interim Credential Handling Strategy - Defines how Telegram/Discord machine secrets are handled prior to P3.

## References

- [Bitwarden Secrets Manager Overview](https://bitwarden.com/help/secrets-manager-overview/)
- [Bitwarden Secrets Manager Plans & Limits](https://bitwarden.com/help/secrets-manager-plans/)
- [Bitwarden Machine Accounts & Access Tokens](https://bitwarden.com/help/access-tokens/)
- [Bitwarden Secrets Manager SDK (`bitwarden/sdk-sm`)](https://github.com/bitwarden/sdk-sm)
- [Spec Pack: `08-adrs.md` (ADR-5) and `03-prd.md` (§3.5 Phase P3)](../spec/08-adrs.md)

---

*Establishes Bitwarden Secrets Manager as a decoupled P3 provider facet for headless machine secrets via environment injection, keeping website logins strictly on Agent Access.*
