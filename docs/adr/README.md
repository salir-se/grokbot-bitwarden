# Architecture Decision Records (ADRs)

This directory contains the Architecture Decision Records for the **Bitwarden Native Credential-Provider Integration for Grok Bot** (DRAFT v3 alignment). Each ADR captures the architectural forces, considered alternatives, chosen decision, honest trade-offs, and implementation tasks behind the system's design.

## 1. ADR Index

| ADR | Title | Status | Date | Scope |
|-----|-------|--------|------|-------|
| [ADR-001](./0001-agent-access-protocol-transport.md) | Base Credential Release on Bitwarden Agent Access Protocol v0 | Proposed | 2026-12-02 | Core Transport & Security |
| [ADR-002](./0002-fill-executor-and-backend-abstraction.md) | Isolated Fill Executor Behind FillBackend Interface with F2 Extension Migration Path | Proposed | 2026-12-02 | Browser Fill & Trust Boundary |
| [ADR-003](./0003-kms-envelope-encryption-pairing-session-keys.md) | KMS Envelope Encryption for Pairing and Noise Session Keys | Proposed | 2026-12-02 | Key Management & Resilience |
| [ADR-004](./0004-human-in-the-loop-approval-ux.md) | Human-in-the-Loop Approval UX via Bitwarden UserClient and Companion Card | Proposed | 2026-12-02 | Approval UX & Routines |
| [ADR-005](./0005-secrets-manager-machine-secrets.md) | Bitwarden Secrets Manager for Headless Machine Secrets (P3) | Proposed | 2026-12-02 | P3 Machine Secrets |
| [ADR-006](./0006-interim-workaround-pre-native-integration.md) | Interim Credential Handling Strategy Prior to Native Bitwarden Support | Proposed | 2026-12-02 | Interim Operations |
| [ADR-007](./0007-self-hosted-hardened-ap-relay-with-presence.md) | Self-Hosted Hardened `ap-relay` with Peer-Presence Extension and Rate Limiting | Proposed | 2026-12-02 | Relay Infrastructure (G-01/G-04/G-14) |
| [ADR-008](./0008-browser-cdp-control-plane-isolation.md) | Box Browser CDP Control-Plane Isolation from Agent Shell | Proposed | 2026-12-02 | Sandbox Security Gate (G-09) |
| [ADR-009](./0009-credential-provider-abstraction-and-dispatch.md) | Multi-Provider `CredentialProvider` Abstraction and `entry_id` Prefix Dispatch | Proposed | 2026-12-02 | Tool Service & Extensibility |
| [ADR-010](./0010-polyglot-monorepo-structure.md) | Single-Language Bun + TypeScript Monorepo Managed by `mise` | Accepted | 2026-12-02 | Repository & Workspace Structure |
| [ADR-011](./0011-local-first-single-laptop-runtime.md) | Local-First Single-Laptop Execution Architecture | Accepted | 2026-12-02 | Local Dev & Runtime Parity |
| [ADR-012](./0012-github-actions-cicd-and-release-cycle.md) | Optimal-Speed GitHub Actions CI/CD and Clean Release Cycle | Accepted | 2026-12-02 | CI/CD, Security Gates & Releases |
| [ADR-013](./0013-cloudflare-first-production-infrastructure.md) | Cloudflare-First Production Infrastructure (Workers, Durable Objects WebSocket Hibernation, D1, KV) | Accepted | 2026-12-02 | Primary Cloud Infrastructure |
| [ADR-014](./0014-metadata-discovery-vs-permission-gated-secret-release.md) | Two-Stage Metadata Discovery (`SearchBitwardenItems`) vs. Permission-Gated Secret Release (`SEC-2` / `US-16`) | Accepted | 2026-12-02 | Discovery & Permission Boundary |
| [ADR-015](./0015-authenticated-relay-connection-gateways.md) | Hibernating Connection Gateways Before Fingerprint Routing | Proposed | 2026-12-02 | Relay protocol compatibility and socket ownership |

## 2. Technology Radar Summary

| ADR | Technology / Pattern | Ring | Notes / Watch Items |
|-----|----------------------|------|---------------------|
| ADR-001 | Bitwarden Agent Access Protocol v0 & Rust SDK (`v0.11.0`, Apache-2.0) | **TRIAL** | Pin by commit hash; wrap behind `AgentAccessTransport`; track `bitwarden.rs` fixes & v1 protocol. (`@bitwarden/mcp-server` & `bw serve` for agent path are **HOLD**.) |
| ADR-002 | Isolated Fill Executor (F1) + `FillBackend` Interface (CDP `Input.insertText`) | **TRIAL** | Hard-gated on ADR-008 CDP isolation & DPA review; migrate to Bitwarden extension fill (F2, `#167`) when available. |
| ADR-003 | Regional Cloud KMS Envelope Encryption + PostgreSQL | **ADOPT** | Proven production pattern; delete `psk_enc` post-handshake; cache Noise state in RAM across transient KMS faults. |
| ADR-004 | Bitwarden `UserClient` Out-of-Band Approval + Plain-Text Companion Card | **TRIAL** | MVP relies on `aac listen` CLI TUI; track native desktop/mobile UI (`#166`) and upstream `purpose` metadata. |
| ADR-005 | Bitwarden Secrets Manager (`bws` / `bitwarden/sdk-sm`) | **ASSESS** | Deferred to P3; evaluate free tier (2 users / 3 projects / 3 machine accounts) with Salir bot first. |
| ADR-006 | Grok Bot Vault (`Vault save kind:"login"`) + Web Vault Fill Refs | **ADOPT** | Interim standard without shared-box CLI unlock until P1/P2 GA. (`BW_SESSION` on box is **HOLD**.) |
| ADR-007 | Self-Hosted Hardened `ap-relay` (Apache-2.0) + managed presence profile v1 | **TRIAL** | Baseline MVP relay; adds presence & rate limiting. (Stock `wss://ap.lesspassword.dev` demo relay is **HOLD**.) |
| ADR-008 | Host-Isolated Browser Namespace + Filtered `computerUse` RPC Broker | **ADOPT** | Mandatory security gate (`T-SEC-05b`) for ADR-002 F1. (Agent-reachable `localhost:9222` CDP is **HOLD**.) |
| ADR-009 | `CredentialProvider` Registry + `bwg_` `entry_id` Prefix Dispatch | **ADOPT** | Backward-compatible multi-provider boundary mirroring 1Password and supporting future providers (e.g., Dashlane). |
| ADR-010 | Bun + TypeScript Monorepo + `mise` (100% Native Bun Tooling) | **ADOPT** | Single runtime (`bun`), native `bun fmt` / `bun check` / `bun test` / `bun audit`, `mise.toml` tool/task manager, zero Biome/`tsc`, mandatory C4 `README.md` per package, `Uint8Array.fill(0)` zeroization. |
| ADR-011 | Local-First Execution (`mise` tasks + `bun:sqlite` / Docker Compose + Adapter Traits) | **ADOPT** | Full stack runnable on one laptop (Tier 0 zero-Docker `< 2 s` + Tier 1 Compose Postgres/Valkey); `LocalDevKms` hard-blocked in production. |
| ADR-012 | Path-Filtered GitHub Actions + `jdx/mise-action` + Bun + `release-please` | **ADOPT** | `< 20 s` doc PRs, `< 60 s` code PRs, permissive-license hard-fail, automated SemVer releases + compiled binaries + SBOM/SLSA provenance. |
| ADR-013 | Cloudflare Workers + Durable Objects (WebSocket Hibernation) + D1 + KV | **ADOPT** | Primary cloud infra for `ap-relay`, metadata/audit (D1 = SQLite parity with `bun:sqlite`), and Track 2 MCP plugin; eliminates Valkey HA and idle keepalive cost. Fill Executor stays host-side (`ADR-008`). |
| ADR-014 | Two-Stage Opt-In Metadata Discovery (`SearchBitwardenItems` + `bwi_` `item_ref`) | **TRIAL** | Separates opt-in item-name/host lookup (Stage 1) from `SEC-2` explicit human approval + single-use Grant fill (Stage 2). Requires managed `credential-discover` extension; returns `FEATURE_UNAVAILABLE` on stock Protocol v0. |
| ADR-015 | Per-connection hibernating gateway + per-fingerprint coordinator | **TRIAL** | Preserves shared upstream URL; local-only; actor/hop cost and deployed eviction require validation. |

## 3. Y-Statement Summaries

- **ADR-001**: In the context of enabling Grok Bot agents to sign into websites using Bitwarden logins, facing strict zero-plaintext-to-model and per-item human approval requirements, we decided for **Bitwarden Agent Access protocol v0 behind a pinned `AgentAccessTransport` wrapper** to achieve E2E-encrypted, vault-server-agnostic JIT credential release (working on Free/EU/self-hosted accounts), accepting alpha protocol churn and `aac` v0.11.0 edge-case limitations.
- **ADR-002**: In the context of injecting approved Bitwarden credentials into the box browser without exposing secrets to the LLM, facing the absence of a Bitwarden browser-extension remote-fill API (`#167`), we decided for an **isolated, memory-only Fill Executor (F1) behind a `FillBackend` interface** to unblock MVP delivery with a zero-contract-change migration path to F2, accepting an expanded Grok Bot trust surface, DPA disclosure requirements, and SPA form-heuristic maintenance.
- **ADR-003**: In the context of persisting Agent Access Ed25519 identity keys, transient PSKs, and 24-hour rekeying Noise transport state across executor restarts, facing zero-agent-exposure and regional residency constraints, we decided for **per-connection regional cloud KMS envelope encryption decrypted solely inside the Fill Executor** to achieve restart durability with minimal blast radius and <= 5 s live revocation; backup policy separately gated, accepting a KMS dependency and manual re-pairing on Noise desynchronization after PSK deletion.
- **ADR-004**: In the context of authorizing each credential release without protocol v0 `purpose` metadata or native mobile/desktop Bitwarden approval apps (`#166`), facing strict out-of-band human-in-the-loop security requirements, we decided for **Bitwarden UserClient approval paired with a plain-text Grok Bot companion card** to preserve tamper-resistant human consent and task visibility, accepting CLI-only sample experimentation and a production gate until fresh-human approval can be enforced.
- **ADR-005**: In the context of supplying Telegram/Discord tokens and service credentials to unattended headless routines, facing Agent Access's mandatory human-approval model, we decided for a **decoupled P3 `SecretsManagerProvider` facet using Bitwarden Secrets Manager (`bws run`-style env injection)** to achieve revocable, project-scoped headless automation without LLM exposure, accepting a separate Bitwarden product activation, free-tier caps, and deferral until P3.
- **ADR-006**: In the context of supporting active bots (Marketing - Distro Bot, Salir) before native Bitwarden integration ships, facing the security risk of placing `BW_SESSION` or `@bitwarden/mcp-server` on the agent box, we decided for **Grok Bot Vault logins, manual web-vault fill refs, and non-production local `aac` labs** to maintain immediate operational continuity with zero new security risk, accepting temporary credential duplication and manual shared-note access.
- **ADR-007**: In the context of routing Agent Access traffic reliably while supporting cached `user_client_online` status and immediate `USER_CLIENT_OFFLINE` errors, facing a non-production default demo relay (`wss://ap.lesspassword.dev`) that lacks rate limiting and silently drops offline-peer frames (G-01/G-04/G-14), we decided for a **SpaceXAI-operated, hardened Apache-2.0 `ap-relay` with backwards-compatible managed presence profile v1 extensions** to achieve production availability, abuse protection, and immediate offline detection without forking `aac listen`, accepting relay operational ownership and an extra `--relay` CLI flag for MVP users.
- **ADR-008**: In the context of executing CDP-based credential fills from the isolated Fill Executor (ADR-002), facing the critical threat that an agent Shell in the same container could attach to `localhost:9222` and intercept plaintext passwords (G-09), we decided for **strict namespace and host-only Unix socket isolation of the box browser's CDP control plane with a filtered `computerUse` RPC broker** to enforce INV-2 end-to-end and gate release on `T-SEC-05b`, accepting sandbox runtime refactoring and reduced in-container debugging convenience.
- **ADR-009**: In the context of adding Bitwarden alongside 1Password in `cursor.keychain` without regressing existing tools or skills, facing multi-provider routing ambiguity and future provider extensibility (e.g., Dashlane), we decided for a **`CredentialProvider` registry interface, `bwg_` `entry_id` prefix dispatch in `FillCredential`, and deterministic status routing** to achieve zero-regression 1Password parity and clean extensibility, accepting provider-specific `Request<Provider>*` tool names and strict prefix discipline.
- **ADR-010**: In the context of coordinating Rust core crates (`ap-relay`, `fill-executor`, `fake-user-client`), TypeScript packages (`login-lab`, `mcp-plugin`, E2E), shared schemas/Protobuf, and specs, facing contract drift and license-governance risk, we decided for a **single polyglot monorepo (Cargo + pnpm workspaces)** to achieve atomic cross-layer PRs and unified permissive-license enforcement, accepting disciplined CI path filtering.
- **ADR-011**: In the context of developing and testing a cloud-KMS/multi-AZ-relay/browser-CDP security stack, facing high onboarding friction if cloud accounts are required locally, we decided for a **local-first single-laptop architecture using pluggable `KmsProvider`/`RelayBackplane` traits and `justfile` + Docker Compose** to achieve `< 15 s` zero-cloud local E2E execution while compile-time gating (`--no-default-features`) dev mocks out of production binaries.
- **ADR-012**: In the context of building, testing, and releasing a polyglot security monorepo on GitHub, facing slow Rust rebuilds and strict supply-chain/license requirements, we decided for **tiered path-filtered GitHub Actions (`rust-cache`, `cargo-nextest`, `cargo-deny`) with `release-please` SemVer releases, SBOMs, and SLSA provenance** to achieve sub-5-minute PR feedback and auditable, repeatable releases, accepting Conventional Commit PR discipline.
- **ADR-013**: In the context of operating `ap-relay`, metadata/audit storage, and the Track 2 MCP plugin in production, facing multi-AZ Valkey complexity, idle WebSocket keepalive waste (`WA-SUS-01`), and cost ceilings (`WA-COST-01`), we decided for **Cloudflare Workers + Durable Objects (WebSocket Hibernation) + D1 + KV as primary infrastructure** to eliminate Valkey/LB overhead and achieve SQLite local-to-prod parity at ~$15–$50/mo, accepting a thin Cloudflare adapter layer and keeping the Track 1 Fill Executor on the Firecracker host (`ADR-008`).
- **ADR-014**: In the context of letting a Grok Bot user ask the agent to find a Bitwarden login by name and use it on a specific web page (`US-16`), facing both `SEC-1` (zero secret exposure) and `SEC-2` (mandatory human approval before secret release), we decided for **two-stage metadata-only discovery (`SearchBitwardenItems`, opt-in per connection, returning only `{ item_ref: "bwi_<ULID>", name, hosts[] }`) decoupled from permission-gated `RequestBitwardenLogins` + `FillCredential`** to support natural name-based lookup without ever exposing secrets or raw `credentialId`s, accepting a `FEATURE_UNAVAILABLE` fallback on stock Protocol v0 `aac listen` until the managed `credential-discover` extension is present.

- **ADR-015**: In the context of authenticating standard relay URLs before a fingerprint is known, we propose hibernating connection gateways plus fingerprint coordinators to preserve released-client compatibility, accepting additional actors and forwarding hops. ADR-015 refines ADR-013 and depends on ADR-007 transport hardening.

## 4. ADR Dependency Graph

```text
ADR-001 (Agent Access Protocol v0 Transport)
│   Core protocol foundation for Bitwarden credential release
│
├──→ ADR-002 (Isolated Fill Executor & FillBackend Interface)
│    ├── Hard-gated by: ADR-008 (Box Browser CDP Control-Plane Isolation)
│    ├── Decrypts via:  ADR-003 (KMS Envelope Encryption)
│    ├── Authorized by: ADR-004 (Human-in-the-Loop Approval UX)
│    └── Dispatched by: ADR-009 (CredentialProvider Registry & bwg_ Prefix)
│
├──→ ADR-003 (KMS Envelope Encryption for Pairing & Noise Keys)
│    ├── Used by: ADR-002 (Fill Executor exclusive decrypt + RAM cache)
│    ├── Auth to: ADR-007 (Self-Hosted ap-relay Ed25519 auth)
│    └── Reused:  ADR-005 (P3 Secrets Manager BWS_ACCESS_TOKEN)
│
├──→ ADR-004 (Human-in-the-Loop Approval UX)
│    ├── Enforced by: ADR-002 (180 s timer & zeroization on cancel/deny)
│    ├── Presence by: ADR-007 (managed relay presence profile v1)
│    ├── Surfaced by: ADR-009 (requires_human_approval & cancelled state)
│    └── Bridged by:  ADR-006 (Interim strategy until native UI #166)
│
├──→ ADR-005 (Bitwarden Secrets Manager for Machine Secrets — P3)
│    ├── Key storage: ADR-003 (KMS envelope encryption)
│    └── Interim via: ADR-006 (Current Telegram/Discord handling)
│
├──→ ADR-006 (Interim Credential Handling Strategy)
│    └── Superseded upon GA of: ADR-001, ADR-004, ADR-005
│
├──→ ADR-007 (Self-Hosted Hardened ap-relay with Peer-Presence)
│    ├── Carries:     ADR-001 (Noise NNpsk2 ciphertext frames)
│    ├── Auth key:    ADR-003 (Ed25519 identity)
│    ├── Feeds UX:    ADR-004 (USER_CLIENT_OFFLINE feedback)
│    └── Reports to:  ADR-009 (GetCredentialProviderStatus user_client_online)
│
└──→ ADR-009 (CredentialProvider Abstraction & entry_id Dispatch)
     ├── Registers:   ADR-001 / BitwardenProvider + OnePasswordProvider
     ├── Calls:       ADR-002 (FillBackend via bwg_ prefix)
     ├── Exposes:     ADR-004 & ADR-007 (status, approval notes, presence)
     └── Protected:   ADR-008 (CDP isolation across all providers)

Engineering & Delivery Foundations (Accepted):
ADR-010 (Bun + TypeScript Monorepo managed by mise)
├──→ ADR-011 (Local-First Single-Laptop Execution via bun:sqlite + wrangler dev + Compose)
├──→ ADR-012 (Path-Filtered GitHub Actions CI/CD + lefthook + release-please)
└──→ ADR-013 (Cloudflare-First Production Infra: Workers + Durable Objects + D1 + KV)

Discovery & Permission Boundary (Accepted):
ADR-014 (Two-Stage Metadata Discovery vs. Permission-Gated Secret Release)
├── Preserves: ADR-001 (Protocol v0 + managed credential-discover extension), ADR-004 (SEC-2 human approval)
└── Feeds:     ADR-009 (SearchBitwardenItems + optional item_ref in RequestBitwardenLogins)

Relay URL compatibility (Proposed):
ADR-015 (Hibernating Connection Gateways) -> ADR-013 (Fingerprint Coordinators)
└── Preserves: ADR-007 (Authenticated opaque forwarding and fan-out bounds)
```

---

*Next available ADR number: **ADR-016**. Follow the [`adr-architect`](../../.agents/skills/adr-architect/SKILL.md) skill conventions when adding or superseding records.*


**v3 interpretation:** Technology Radar labels describe proposed technology choices; they do not accept these ADRs or authorize launch. Fresh-human approval, real browser isolation, native platform participation, managed relay compatibility, and backup/restore policy remain the activation gates in the [PRD](../spec/03-prd.md#310-delivery-gates-and-proposed-baseline).
