# 8. Architecture Decision Records

Status of all ADRs: **Proposed — DRAFT v3 alignment** (for SpaceXAI/implementer confirmation). Each lists decision drivers: D1 zero plaintext to model; D2 per-item human approval; D3 headless-agent reality (agents have no human at the keyboard); D4 build effort; D5 Bitwarden maturity; D6 parity with 1Password UX.

---
## ADR-1: Base the integration on Bitwarden Agent Access (not MCP server, `bw serve`, or Secrets Manager)

**Context.** Four Bitwarden mechanisms could back an agent integration:
- Official MCP server [V https://github.com/bitwarden/mcp-server]: wraps `bw` with `BW_SESSION` and optional org API key; returns vault items and passwords **to the model**; README: local-only, "never deploy to cloud or containers". Cannot satisfy D1/D2.
- `bw serve` Vault Management API [V https://bitwarden.com/help/cli/#serve]: localhost REST, needs unlocked session (master password or `BW_SESSION`); returns plaintext to the caller; no approval concept. Cannot satisfy D1/D2; session secret must live on the machine (SEC risk).
- Personal API key (`BW_CLIENTID/SECRET`) [V]: logs in but does not unlock: "Your API key is not a substitute for your master password". Headless use still needs the master password or a session key.
- Secrets Manager [V]: machine secrets with access tokens and `bws`; no website-login autofill/approval model; separate product (free: 2 users, 3 projects, 3 machine accounts [V]).
- Agent Access [V https://github.com/bitwarden/agent-access]: E2E-encrypted tunnel, JIT per-credential request, human-in-the-loop approval, open protocol/SDK, `aac connect --domain/--id`, `aac run` env injection. Alpha. Returns plaintext to the **RemoteClient** (by design) but never the whole vault.

**Decision.** Use Agent Access protocol v0 as the transport for credential release. Grok Bot implements a RemoteClient (Fill Executor) using the Rust SDK (via UniFFI/WASM/sidecar). Do not use the MCP server, `bw serve`, or personal API keys for the agent path.

**Consequences.** (+) Designed for D1 (with ADR-2/8) and D6; open and auditable. D2 remains blocked for production until a reviewed UserClient arrangement enforces fresh human approval; stock v0 response receipt cannot prove that. (+) Provider-agnostic protocol (Dashlane contributed [V]). (-) Alpha: breaking changes (R-1) so pin and wrap. (-) Needs a relay (D-1) and a UserClient with approval UI (D-2). (-) No writes/structured errors yet (D-3).

**Alternatives rejected.** MCP server (leaks secrets to the model); `bw serve` wrapper (needs master password/session on a box where agents have shell; no per-item approval); Secrets Manager (wrong product for website logins; kept for machine secrets, ADR-5).

---
## ADR-2: Fill via a Grok Bot-controlled Fill Executor now; migrate to Bitwarden's own browser-extension fill if/when available

**Context.** For 1Password, 1Password's own extension in the box browser performs fill+submit; the agent learns only "submitted" [D]. Agent Access hands credentials to the *RemoteClient*, not to a browser extension. Bitwarden's extension autofill [V https://bitwarden.com/help/auto-fill-browser/] is user-initiated; no remote "fill item X for agent" API is known (A-6). Options:
- F1: Fill Executor (Grok Bot component, non-LLM) receives credential via Agent Access and types it via CDP/content script; memory-only, TTL, isolated.
- F2: Bitwarden extension in box browser receives an approved fill command and fills itself (true parity; plaintext never in Grok Bot infra). Not available [A-6].
- F3: Give the credential to the computerUse subagent (LLM) to type. Rejected: leaks to model.
- F4: Environment injection (`aac run`) into a process for CLI/API logins. Rejected for the shared agent box; sample-only experiments may run on a developer-controlled device. A production isolated runner is separate P3 work (ADR-5).

**Decision.** Implement F1 behind an interface `FillBackend` with a second implementation slot for F2 (tracking `bitwarden/agent-access#167`). Disclose plainly in the Connect card and docs that Grok Bot's fill component briefly handles the credential (differs from 1Password). Ship F1 only if A-1 is validated — including isolating the box browser's CDP control plane from the agent Shell (G-09).

**Consequences.** (+) Works with today's Agent Access. (+) Clean upgrade path to F2. (-) Larger trust surface than 1Password; needs security review, isolation, masking (SEC-3/8, INV-2/9). (-) Fill heuristics (forms, SPA, multi-step) are Grok Bot's to maintain.

---
## ADR-3: Where pairing and session keys live

**Context.** RemoteClient identity key (Ed25519, no rotation protocol in v0 [V]), PSK, and persisted Noise transport state allow re-establishing sessions; they must survive executor restarts but must never be readable by agents. Rekey every 24 h [V].

**Decision.** Store per connection: identity seed, (transient) PSK, Noise state as envelope-encrypted blobs in the connection store; data key wrapped by cloud KMS with per-region key; decrypted only inside the Fill Executor. The backend (BitwardenProvider) holds only ciphertext + metadata. PSK deleted after successful pairing. Never place keys in the box filesystem, environment variables, memory/notes, or the Grok Bot Vault. Not stored on the user's computers. Disconnect removes live keys/grants within the existing 5 s bound by deleting the `provider_connection_key` child and disabling the connection; metadata retention follows §7.2. Backup erasure is not claimed and requires an approved restore/retention policy. Key rotation: re-pair (no in-protocol identity rotation).

**Consequences.** (+) Reduces blast radius; consistent with SEC-4. (-) KMS dependency and per-connection key management; executor needs decrypt permission. (-) No identity rotation until protocol adds it.

**Alternatives.** Keep session in executor RAM only (loses connection on restart: bad UX); store on user's device (agent runs server-side, impossible); put in Bitwarden vault (circular, needs unlock).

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

**Decision.** P3: add an optional "machine secrets" provider facet (`SecretsManagerProvider`) mapping tool `GetMachineSecretRef` -> env injection into approved routines (`bws run`-style), never returned to the model. Token (`BWS_ACCESS_TOKEN`) stored like ADR-3. This is separate from the Agent Access login flow.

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


## ADR-7..ADR-9 and v3 precedence

These summaries do not supersede the full proposed ADRs or the canonical contracts in [06](06-tool-contracts.md) and [07](07-architecture.md).

| ADR | Proposed decision | Unclosed validation gate |
|-----|-------------------|--------------------------|
| [ADR-007](../adr/0007-self-hosted-hardened-ap-relay-with-presence.md) | Harden self-hosted relay; use only the managed presence profile v1 in §7.8. | Exact profile/ACL/correlation/freshness and pinned-stock-client compatibility proof. No guessed upstream capability. |
| [ADR-008](../adr/0008-browser-cdp-control-plane-isolation.md) | Host-isolated browser/CDP; authenticated filtered broker; masking active before input and retained for residual values. | Real-topology isolation and post-failure DOM/accessibility/screenshot tests. |
| [ADR-009](../adr/0009-credential-provider-abstraction-and-dispatch.md) | Shared provider dispatch with authenticated grant ownership, per-grant/per-browser exclusion, and observable async lifecycle. | Cross-user/conversation rejection, concurrent fill, uncertain submission, and existing-provider regression tests. |

The full ADRs remain Proposed. Brainstorming scope changes are alternatives until accepted explicitly; they do not promote TOTP to MVP or reduce NFR-7's 10k target by themselves.
