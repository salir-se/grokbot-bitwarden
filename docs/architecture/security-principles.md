# Security Principles

How we keep `grokbot-bitwarden` in good security shape — the north-star practices for meeting **OWASP
ASVS 5.0** and passing **Google CASA Tier 2**, while enforcing the project's hard zero-plaintext-to-LLM
boundary ([`04-requirements.md`](../spec/04-requirements.md) `SEC-1..SEC-19`). These are defaults, not
aspirations: a change that violates one needs an ADR in [`docs/adr/`](../adr/README.md) explaining why.

Each principle pairs the **rule** with the **vetted control to reuse** and the **anti-pattern**. For the
complete requirement-to-control matrix, see the
[Security Principle Catalogue](./security-principle-catalogue.md). For environment and secret-loading
contracts, see [Environment Configuration](./environment-configuration.md). For security verification
gates (`T-SEC-01..19`), see [Testing Strategy](./testing-strategy.md) and
[`09-test-plan.md`](../spec/09-test-plan.md).

---

## 1. Centralize and reuse vetted controls

Security controls are simple, centralized, and reused — never re-implemented per service, worker, or
package.

- **Reuse the kit, don't roll your own.** `packages/common` is the shared security toolbox:
  - `SecretBytes` (`packages/common/src/secret.ts`) for non-serializable in-memory secret buffers with
    explicit `.zeroize()` wiping (`toString()` and `toJSON()` return `"[REDACTED]"`).
  - `redactLeakedTokens` (`packages/common/src/redaction.ts`) for detecting and scrubbing burned
    129-char `PskToken` values, 11-char Rendezvous codes, and 88-char `BW_SESSION` tokens before they
    reach transcripts or the LLM (`SEC-5`, `T-SEC-03`).
  - Opaque prefixed ULIDs (`packages/common/src/ids.ts` — `bwc_`, `bwr_`, `bwg_`, `bwa_`) so Bitwarden
    vault item IDs never cross into Grok Bot metadata or tool outputs (`SEC-1`).
  - Canonical `KeychainError`, `ERROR_CODES`, and `NEXT_ACTIONS` (`packages/common/src/errors.ts`) so
    every failure path maps to a stable, non-leaking contract (`06-tool-contracts.md`, `NFR-8`).
  - Shared `arktype` DTO validators with `'+': 'reject'` at every boundary to refuse unknown fields and
    block credential leakage across the Fill Executor ↔ backend seam (`SEC-12`, `T-SEC-18`).
- **One access and dispatch mechanism.** All credential providers sit behind `CredentialProvider`
  ([ADR-0009](../adr/0009-credential-provider-abstraction-and-dispatch.md)), with `FillCredential`
  dispatching strictly by `entry_id` prefix (`bwg_` → Bitwarden). Authorization and ownership checks
  live in shared middleware/guards in the Tool Service and Fill Executor — never ad-hoc per handler.
- **Anti-pattern:** copy-pasting a regex redactor, raw `Uint8Array`/string secret handling, an error JSON
  formatter, or an unchecked `JSON.parse(...) as T` cast into a worker or service. If a control is
  needed twice, it belongs in `packages/common`.

## 2. Validate input, encode output — at a trusted layer

- **Parse, don't trust.** Every request boundary — tool inputs, HTTP/Worker routes, Durable Object RPCs,
  relay frames, and Fill Executor metadata responses — validates with **`arktype`** using `'+': 'reject'`
  so unknown fields are refused (mass-assignment and metadata-smuggling defense, `SEC-12`, `T-SEC-02`,
  `T-SEC-18`). Type casts prove nothing.
- **Safe APIs only.** Database access uses parameterized queries (`bun:sqlite` / Cloudflare D1 prepared
  statements or parameterized query builders) — never string-concatenated SQL. No `eval` or
  `new Function`. The Fill Executor never exposes a DOM accessor or browser CDP socket to the agent
  (`SEC-3`, `SEC-8`, [ADR-0008](../adr/0008-browser-cdp-control-plane-isolation.md)).
- **Server-side and executor-side are the source of truth.** Client/UI validation on the Connect card or
  Settings page is UX only; the backend and Fill Executor re-validate every origin, scheme (`https:`
  only, no IP literals or `data:`/`file:`/`about:`), eTLD+1 registrable domain (`SEC-6`, `SEC-7`),
  visible enabled `type="password"` input, and same-origin HTTPS `POST` form destination (`SEC-18`,
  `T-SEC-16`) before typing a single character.
- **Encode and fence untrusted text.** All `purpose`/`goal`/`reason` strings shown in approval cards or
  UserClient prompts are rendered as length-limited plain text with no markup or links (`SEC-14`).
  Content from web pages is untrusted and cannot cause `RequestBitwardenLogins` for a different host
  than the active tab (`SEC-13`, `T-SEC-06`) or authorize retry after a user denial (`FR-27`,
  `T-SEC-19`).

## 3. Authorize granularly — least privilege, deny by default

- **Owner and scope from authenticated runtime context, never from tool arguments (`SEC-16`).** Every
  operation referencing a connection or grant derives `user_id`, `conversation_id`, and `agent_id` from
  authenticated runtime context — never from tool-supplied IDs alone:
  - Connection access requires the owning `user_id`.
  - Grant access (`FillCredential`, `repick`, cancel, selection) additionally requires the originating
    `conversation_id` and `agent_id`.
  - On authorization failure, return `GRANT_GONE` (for grants) or `NOT_CONNECTED` (for connections)
    without revealing whether another owner's resource exists (`T-SEC-14`).
- **Separate human owner actions from agent capabilities.** Agents can request logins and invoke
  `FillCredential`, but cannot change `preferred_provider` (`FR-6`), cannot resume a denial-paused
  connection (`SEC-11`), cannot bypass fresh human approval (`SEC-2`), and cannot authorize retry after
  an `APPROVAL_DENIED` decision (`FR-27`).
- **Least-privilege mTLS and process isolation.** The self-hosted `ap-relay` presence extension
  ([ADR-0007](../adr/0007-self-hosted-hardened-ap-relay-with-presence.md)) authenticates the Provider
  service with dedicated mTLS client certificates restricted to the read-only `PeerStatus` endpoint —
  it cannot read Noise payloads or impersonate a peer. The Fill Executor runs in an isolated trust
  domain unreachable from the agent's Shell (`/proc`, `ptrace`, sockets, env) and browser CDP
  (`SEC-3`, `T-SEC-05`, `T-SEC-05b`).
- **Deny by default and fail closed.**
  - Feature flag `credential_provider_bitwarden` defaults to OFF (per-user + global kill switch, `FR-1`)
    and fails closed with `FEATURE_DISABLED`.
  - Native real-vault activation remains disabled unless the UserClient profile enforces and validates
    fresh human approval (`SEC-2`); requests hitting an unverified profile fail closed with
    `APPROVAL_POLICY_UNVERIFIED` (`T-SEC-17`).
  - Unrecognized TOTP formats fail closed with `TOTP_UNAVAILABLE` (`FR-17`); unknown Agent Access
    protocol message types are dropped and counted (`NFR-11`).

## 4. Manage secrets and cryptography conservatively

- **Vault infrastructure secrets; never commit them.** Local, staging, and production infrastructure
  secrets live in **`sops` + `age`** encrypted files (`secrets/*.enc.json`, decrypted via
  `.secrets/age.key` and `mise` tasks; verified by `scripts/check-sops-secrets.ts` — see
  [Environment Configuration](./environment-configuration.md)). Never commit plaintext `.env` files,
  private keys, or tokens to source, build output, or logs.
- **Use modern, vetted cryptographic primitives.**
  - Bitwarden Agent Access transport uses **`Noise_NNpsk2`** with **`XChaCha20-Poly1305`** AEAD and
    audited **`@noble/*`** primitives in TypeScript (or pinned Rust crates on the UserClient/relay side)
    ([ADR-0001](../adr/0001-agent-access-protocol-transport.md)). No ECB, no weak padding, no custom
    ciphers. CSPRNG (`crypto.getRandomValues`) is used for all nonces, keys, and ULID entropy.
  - Long-term connection secrets (identity private key seed, PSK, persisted Noise state) are protected
    with **KMS DEK envelope encryption** per connection
    ([ADR-0003](../adr/0003-kms-envelope-encryption-pairing-session-keys.md), `SEC-4`) and stored in a
    dedicated key child row destroyed on disconnect (`T-DAT-01`, `T-DAT-02`).
- **Zero plaintext to the LLM (`SEC-1`) and bounded RAM lifetime (`FR-9`, `SEC-10`).** Usernames,
  passwords, TOTP secrets/codes, notes, item IDs, and item titles never enter prompts, tool results,
  chat cards, audit logs, metrics, traces, or DB rows. In the Fill Executor, credentials live exclusively
  inside `SecretBytes` buffers with a strict TTL (default 300 s, max 900 s) and are zeroized on
  use-complete, TTL expiry, disconnect, or process shutdown (`T-SEC-01`, `T-SEC-09`). Pairing tokens are
  write-only in the Connect card (`SEC-4`, `SEC-5`).
- **TLS and mTLS always, no fallback.** Enforce TLS 1.2+ (prefer TLS 1.3) on all external and internal
  hops (`wss://` to `ap-relay`, HTTPS to Cloudflare Workers/edge, mTLS between backend ↔ Fill Executor
  and Provider ↔ `ap-relay` `PeerStatus` per `SEC-9`). Never fill credentials on non-HTTPS origins
  (`SEC-6`, `SEC-18`).

## 5. Harden configuration and dependencies

- **Config is a validated contract.** Parse every environment variable at startup through `arktype`
  schemas ([Environment Configuration](./environment-configuration.md)); fail fast on missing or
  malformed values; startup diagnostics name the variable key, never its secret value.
- **Enforce rate limits and protocol ceilings explicitly.** Rate limiting is required and fail-closed on
  every sensitive path (`NFR-6`): max 5 logins/request, max 3 pending requests/connection, max 20
  `credential-request`s/connection/hour, max 60 `FillCredential`/user/hour, and the denial-storm
  circuit breaker (`SEC-11`, `T-SEC-13`). The hardened `ap-relay` enforces per-IP connection limits,
  per-fingerprint message rates, and `MAX_NOISE_MESSAGE_SIZE` (65,535 B) (`ADR-0007`).
- **Own your supply chain.**
  - Deterministic installs via `bun install --frozen-lockfile` in CI
    ([ADR-0012](../adr/0012-github-actions-cicd-and-release-cycle.md)).
  - `bun audit --audit-level=critical` hard-gates every PR on Critical CVEs; High/Moderate findings are
    surfaced in CI and tracked to remediation.
  - Permissive-license gate via `bun run check:licenses` (`scripts/check-licenses.ts`) blocks copyleft
    dependencies (`GPL`, `AGPL`, `LGPL`) across the workspace.
  - Upstream Agent Access SDK / `aac` binaries are pinned by exact commit hash, reviewed, and built
    reproducibly (`SEC-15`, `T-SEC-12`).
- **Leak nothing.** No debug endpoints, stack traces, version banners, or raw internal errors in
  production. All browser inspection channels (screenshots, DOM, accessibility tree) are masked by the
  Browser Broker before the first credential keystroke and stay masked until filled values are cleared
  or the document is discarded (`SEC-8`, `T-SEC-10`, `T-SEC-15`).

## 6. Fail safe; log security events without leaking

- **One error contract.** Every tool and service boundary returns `KeychainError` (`code`, generic
  `message`, `retryable`, `retry_after_s`, `next_action`, allow-listed `details`) — never raw
  exceptions, stack traces, SQL errors, or foreign-owner existence signals (`NFR-8`, `SEC-16`). When a
  submit's outcome is uncertain (lost ack or executor crash), consume the grant and return
  `SUBMISSION_UNKNOWN` with `retryable: false` and `next_action: "ask_user"` (`SEC-19`, `T-FIL-10`).
- **Fail closed on cleanup and disconnect.** If executor cleanup cannot be verified within the 5 s
  disconnect deadline, fence further use immediately, report cleanup pending, and fire an operational
  alert — never claim verified erasure (`FR-13`, `T-REV-05`). On Fill Executor restart, reconcile
  previously pending/granted metadata to terminal unavailable states and abandon old request IDs
  without re-requesting credentials (`FR-26`, `T-EXP-04`).
- **High-signal, allow-listed structured logs and audit trails.** Every connect, disconnect, request,
  approve/deny, fill attempt, denial pause/resume, and revocation is recorded in structured logs and the
  90-day user-visible audit log (`FR-20`, `NFR-9`) using **allow-listed fields only** (timestamp,
  `agent_id`, `conversation_id`, website host, `entry_id`, outcome, `error_code`). Before emitting
  metadata, the Fill Executor runs a local canary/held-value scrubber (`SEC-12`, `T-SEC-18`); the
  backend independently enforces the metadata-only `arktype` schema.

## 7. Build security into the SDLC

- **Threat-model design changes upfront.** Capture security-relevant decisions as ADRs in
  [`docs/adr/`](../adr/README.md) and maintain the data-flow invariants (`INV-1..10`) in
  [`07-architecture.md`](../spec/07-architecture.md) and [`04-requirements.md`](../spec/04-requirements.md).
- **Security stories carry negative constraints.** Acceptance criteria explicitly state what must *not*
  happen (e.g., cross-tenant grant access returns `GRANT_GONE`, prompt injection cannot redirect origin,
  canary bytes appear 0 times across all captured artifacts). See
  [`05-user-stories-acceptance.md`](../spec/05-user-stories-acceptance.md).
- **Test security at the right level.** Every security requirement maps to an automated release-blocking
  gate (`T-SEC-01..19`) in [`09-test-plan.md`](../spec/09-test-plan.md) and
  [Testing Strategy](./testing-strategy.md) — covering canary leak scans, schema fuzzing, token-in-chat
  redaction, replay/MITM, executor & CDP isolation, host/form binding, approval policy enforcement, and
  local output scrubbing.
- **Zero High/Critical findings before release.** Before any production rollout or CASA/ASVS assessment,
  resolve every High and Critical finding from `bun audit`, DAST/pen-test of the fill path and executor
  isolation (`09-test-plan.md` §9.8), and `T-SEC-01..19`. Waivers cannot silently weaken `SEC-1` or
  `SEC-2`.

## 8. Change security safely (expand → migrate → contract)

Security changes ship under the same backward-compatibility discipline as schema and tool contract
changes (`NFR-14`, [`06-tool-contracts.md`](../spec/06-tool-contracts.md)):

- **Additive first, never break 1Password or existing clients.** `FillCredential` with a 1Password
  `entry_id` and no new fields remains byte-for-byte unchanged (`09-test-plan.md` §9.6). Database
  migrations are additive, and rollback is flipping `credential_provider_bitwarden` OFF without data
  loss (`09-test-plan.md` §9.9).
- **Key and protocol rotation without cliff edges.** KMS DEK rotation, `Noise_NNpsk2` rekeying across
  24 h boundaries, and relay presence upgrades follow expand → migrate → contract: accept both old and
  new key versions or protocol capabilities during transition, verify canary/soak telemetry, then
  retire the old version.
- **Staged rollout with kill switch.** Roll out behind `credential_provider_bitwarden` in stages
  (Stage 0 internal owner account → Stage 1 opt-in beta → 1% → 10% → 100%). The kill switch immediately
  blocks new requests and zeroizes active in-memory grants while preserving paired connections unless
  the user explicitly disconnects.
