# 8. Architecture Decision Records

**Primary journey decision:** [Proposed ADR-029](../adr/0029-browser-session-primary-and-local-cli-access.md) records browser-session temporary access as default and a local CLI for optional persistent availability. The owner selected the product journey; source/account/receiver and approval/lifecycle qualification remains pending. Earlier CLI-first onboarding and exclusively metadata-only future planning do not override this new design.

Status: **DRAFT v4 target alignment**. ADR-001–009 remain Proposed; ADR-010–014 are Accepted and their bodies remain immutable. [Proposed ADR-015](../adr/0015-authenticated-relay-connection-gateways.md) was delivered by the merged relay PR #11. [Proposed ADR-016](../adr/0016-extension-backed-approved-item-autofill.md) records the user-requested restricted receiver/opaque controller direction; capability contracts and production activation remain unapproved. On acceptance it supersedes only affected host-secret/raw-input and raw discovery-mapping clauses of the accepted decisions. The [ADR index](../adr/README.md) is the complete status authority.

Current target: the extension receiver owns Agent Access Noise decryption, transient approved items and actual fill/cleanup; the host Fill Controller holds opaque grants/receipts only. Private CDP reaches the extension worker and trusted metadata but never credential values or password typing. [Section 13](13-extension-autofill-profile.md) owns the profile, limits and capability evidence. Historical F1-first reasoning below is explicitly identified where replaced. The former secret-bearing host interface is removed by the local sealed implementation in section 13.7; production platform/approval and actual fill remain gated.
---
## ADR-1: Base the integration on Bitwarden Agent Access (not MCP server, `bw serve`, or Secrets Manager)

**Context.** Four Bitwarden mechanisms could back an agent integration:
- Official MCP server [V https://github.com/bitwarden/mcp-server]: wraps `bw` with `BW_SESSION` and optional org API key; returns vault items and passwords **to the model**; README: local-only, "never deploy to cloud or containers". Cannot satisfy D1/D2.
- `bw serve` Vault Management API [V https://bitwarden.com/help/cli/#serve]: localhost REST, needs unlocked session (master password or `BW_SESSION`); returns plaintext to the caller; no approval concept. Cannot satisfy D1/D2; session secret must live on the machine (SEC risk).
- Personal API key (`BW_CLIENTID/SECRET`) [V]: logs in but does not unlock: "Your API key is not a substitute for your master password". Headless use still needs the master password or a session key.
- Secrets Manager [V]: machine secrets with access tokens and `bws`; no website-login autofill/approval model; separate product (free: 2 users, 3 projects, 3 machine accounts [V]).
- Agent Access [V https://github.com/bitwarden/agent-access]: E2E-encrypted tunnel, JIT per-credential request, human-in-the-loop approval, open protocol/SDK, `aac connect --domain/--id`, `aac run` env injection. Alpha. Returns plaintext to the **RemoteClient** (by design) but never the whole vault.

**Decision.** Use Agent Access protocol v0 as the transport for credential release. The target restricted extension receiver implements the RemoteClient using qualified browser-safe pinned protocol code. Existing Bun protocol tests do not prove Chromium/MV3 execution; PR-08a must establish that capability. Do not use the MCP server, `bw serve`, or personal API keys for the agent path.

**Consequences.** (+) Designed for D1 (with ADR-2/8) and D6; open and auditable. D2 remains blocked for production until a reviewed UserClient arrangement enforces fresh human approval; stock v0 response receipt cannot prove that. (+) Provider-agnostic protocol (Dashlane contributed [V]). (-) Alpha: breaking changes (R-1) so pin and wrap. (-) Needs a relay (D-1) and a UserClient with approval UI (D-2). (-) No writes/structured errors yet (D-3).

**Alternatives rejected.** MCP server (leaks secrets to the model); `bw serve` wrapper (needs master password/session on a box where agents have shell; no per-item approval); Secrets Manager (wrong product for website logins; kept for machine secrets, ADR-5).

---
## ADR-2: Restricted extension receiver and opaque host Fill Controller

**Historical v3 baseline (replaced).** F1 placed approved plaintext and a TTL grant vault in a host executor which typed over raw CDP, reserving F2 for a future extension API. That ordering is no longer the target. Its claim of shipping with stock Agent Access did not establish the required fresh-approval or browser-security gates. F2 also cannot imply plaintext is absent from all Grok Bot infrastructure: the managed browser/extension remain within it.

**Current proposed direction.** Follow [ADR-016](../adr/0016-extension-backed-approved-item-autofill.md): a restricted receiver is Agent Access RemoteClient/decryptor and transient secret owner; the Bun host controller uses only authenticated opaque commands/grants and bounded outcomes/cleanup receipts. Keep existing public tools, exact origin/document/frame binding, original TTL and independent sign-in verification. No automatic raw-CDP, CLI-stdout or full-vault-extension fallback exists.

**Consequences.** Host credential handling is removed from the planned orchestration API, while extension installation/coexistence, browser-safe codec/MV3 lifetime, private artifact/channel identity and receiver-only key bootstrap become explicit PR-08a qualification work. Unsupported capability returns `FEATURE_UNAVAILABLE`; unverified approval returns `APPROVAL_POLICY_UNVERIFIED`. Sample receiver/contracts can proceed without waiting indefinitely for stock issue #167, while real-vault native activation remains off.

---
## ADR-3: Receiver-bound key bootstrap and recovery

**Historical v3 placement (replaced).** The host executor previously held KMS unwrap permission and active RemoteClient identity/Noise keys. Moving fill into a browser does not automatically solve receiver-only key custody, persistence or MV3 restart.

**Current proposed direction.** [The revised key record](../adr/0003-kms-envelope-encryption-pairing-session-keys.md) retains encrypted per-connection key envelopes, CAS, post-handshake PSK erasure, regional storage and desync/re-pairing behavior, but requires a reviewed receiver-bound bootstrap path. Bind key envelopes to owner/connection/purpose/version; verify external authority and secure token ingress before keys can reach the managed receiver. A mutable D1 row is not unwrap authorization. Controller/backend receive no approved-item plaintext.

**Recovery and cleanup.** Fence new work immediately on revoke; verify live cleanup within the existing deadline or report pending and preserve only minimal encrypted recovery material needed to finish revocation. Live row deletion is not backup destruction. Restore requires independent authoritative revocation evidence outside the snapshot; unavailable evidence fences use. Receiver/controller restart invalidates old grants and request IDs without reconstructing persisted credential payloads. Production bootstrap and recovery remain Gates B/C, not implemented capabilities.

---
## ADR-4: Approval UX

**Context.** Approval must be on a device the agent cannot control; protocol v0 lets UserClient "surface the request to the user (or to a policy engine)" [V] but has no purpose metadata (open item [V]).

**Decision.**
1. Approval happens in the Bitwarden UserClient (CLI today, native Bitwarden app when available). Grok Bot never offers approve buttons for credential release.
2. Grok Bot shows a companion chat card ("Waiting for approval in Bitwarden for <host>: <reason>") with Cancel; plain text only (SEC-14). This compensates for missing purpose metadata.
3. Request batches up to 5 are sent as separate protocol requests (the protocol is one-request/one-response [V]) so each is approved individually; the companion card shows progress `n of m`.
4. Request Bitwarden to add a `purpose` field (open item) and to render `goal`/`reason`; once available, populate it (<=140/100 chars).
5. Default timeout 180 s; no auto-retry; deny is final for the task (agent must not re-ask).
6. Unattended approval policy is not offered by Grok Bot; only if Bitwarden implements a policy engine (P3).

**Consequences.** (+) Out-of-band decision boundary. Stock `aac listen` timed auto-approval conflicts with fresh-human consent: production activation stays blocked under ADR-004, while sample-only protocol tests can proceed. (-) Routines needing logins stall unless user present. (-) UX depends on Bitwarden client maturity.

**Alternatives.** Approve in Grok Bot UI (rejected: approval must be where the vault is unlocked and on a separate device); auto-approve by domain (rejected: violates SEC-2).

---
## ADR-5: Secrets Manager for machine secrets (not website logins)

**Context.** Salir needs Telegram/Discord secrets in headless jobs. Secrets Manager provides machine accounts and access tokens [V], free for 2 users/3 projects/3 machine accounts [V]; separate product, enabled per organization (owner/admin), not part of the free Password Manager org automatically (must be activated, FAQ [V]).

**Decision.** P3: add an optional "machine secrets" provider facet (`SecretsManagerProvider`) for separately reviewed isolated routines, with scoped machine-secret references and their own secret-isolation evidence. Historical `bws run`-style env injection is a candidate mechanism, not proof of secrecy on a shared agent box. `BWS_ACCESS_TOKEN` custody needs its own reviewed runtime design. This is separate from the Agent Access login flow.

**Consequences.** (+) Truly headless for service credentials; revocable tokens with expiry [V]. (-) Extra product to activate; licensing/limits; not a replacement for logins.

**Alternatives.** Keep secrets in Grok Bot Vault or `.env` (status quo); use `bw` items (needs unlock).

---
## ADR-6: Interim workaround before native support

**Context.** Native integration requires SpaceXAI work and Bitwarden maturity. Today: `bw` is installed but unauthenticated on the box; the bot's master password exists only as Vault fill refs; Marketing - Distro Bot needs site accounts now.

**Decision.** Until native support ships:
1. Website logins/sign-ups: use Grok Bot Vault (`Vault save kind:"login"` generates and stores; fill refs). Do not put master passwords or `BW_SESSION` on the box.
2. Bitwarden remains the human-managed shared store ("Salir bot" org) accessed through the web vault with fill refs, for reading/writing secret notes; no automation of unlock.
3. Machine secrets: keep current Telegram/Discord handling; evaluate Secrets Manager trial (ADR-5).
4. Optional lab (not production): run `aac listen`/`aac connect` on a laptop to validate protocol and example provider (`--provider example`) for developer testing only, with sample data (Bitwarden advises not to use production data in alpha [V]).
5. Send the feature request (file 10).

**Consequences.** (+) Avoids adding unlocked CLI/session-token access to the shared box. (-) No Bitwarden-driven auto-fill; manual approvals via existing paths.


## ADR-7..ADR-9 and v4 precedence

These summaries do not supersede the full proposed ADRs or the canonical contracts in [06](06-tool-contracts.md) and [07](07-architecture.md).

| ADR | Proposed decision | Unclosed validation gate |
|-----|-------------------|--------------------------|
| [ADR-007](../adr/0007-self-hosted-hardened-ap-relay-with-presence.md) | Harden self-hosted relay; use only the managed presence profile v1 in §7.8. | Exact profile/ACL/correlation/freshness and pinned-stock-client compatibility proof. No guessed upstream capability. |
| [ADR-008](../adr/0008-browser-cdp-control-plane-isolation.md) | Isolated browser/extension control, opaque host controller and authenticated filtered broker; observation exclusion before receiver input and quarantine for unverified cleanup. | Real-topology isolation and post-failure DOM/accessibility/screenshot tests. |
| [ADR-009](../adr/0009-credential-provider-abstraction-and-dispatch.md) | Shared provider dispatch with authenticated grant ownership, per-grant/per-browser exclusion, and observable async lifecycle. | Cross-user/conversation rejection, concurrent fill, uncertain submission, and existing-provider regression tests. |

ADR-001–009 remain Proposed; Accepted ADR-010–014 are not reclassified by this summary. Brainstorming scope changes are alternatives until accepted explicitly; they do not promote TOTP to MVP or reduce NFR-7's 10k target by themselves.
