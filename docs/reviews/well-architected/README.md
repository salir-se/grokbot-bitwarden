# Well-Architected Framework Review — `grokbot-bitwarden`

Date: 2026-12-02 (updated for **`ADR-010` Bun/TypeScript Monorepo** and **`ADR-013` Cloudflare-First Production Infrastructure**).
Framework: Cloud-agnostic Well-Architected Framework (`well-architected` skill, mapped to **Cloudflare-First** primitives per [`ADR-013`](../../adr/0013-cloudflare-first-production-infrastructure.md)).
Scope: Full architectural review of `docs/spec/` (v3), `docs/adr/` (`ADR-001`..`ADR-014`), `docs/architecture/hosting-map.md`, `docs/archive/brainstorming/`, and `docs/analysis/grokbot-platform-integration-analysis.md`.

---

## 1. Workload, Critical User Flows & Cloudflare-First Infrastructure Mapping

- **Workload:** Native Bitwarden credential-provider integration (`bitwarden` in `cursor.keychain`) for SpaceXSI's Grok Bot, built on Bitwarden Agent Access Protocol v0 (`Noise_NNpsk2`), a **Cloudflare Workers + Durable Objects** hardened `ap-relay` (`ADR-013`), **Cloudflare D1 (SQLite) + KV** for metadata/audit/status, a **host-side Bun `Fill Executor`** isolated from the shared Firecracker microVM (`ADR-008`, `ADR-010`), and Regional Cloud KMS for envelope encryption (`ADR-003`).
- **Critical Flows:**
  1. **F1 — Status Check (`GetCredentialProviderStatus`)**: Synchronous hot-path routing check served from **Cloudflare KV / D1** (`p95 <= 300 ms`, SLO `99.95%`).
  2. **F2 — Connect (`RequestBitwardenConnect`)**: One-time 129-char PSK pairing handshake over **Cloudflare Durable Objects `ap-relay`** (`SLO 99.5%`).
  3. **F3 — Request & Approve (`RequestBitwardenLogins` + optional `SearchBitwardenItems` per `ADR-014`)**: Async batch (1–5 logins) E2E-encrypted `credential-request` → human approval in `aac listen` → executor RAM (`p95 <= 2 s` post-approval, `SLO 99.5%`, Secure Form fallback).
  4. **F4 — Fill & Submit (`FillCredential`)**: Isolated host-side CDP form fill + submit + zeroize (`p95 <= 4 s`, `SLO 99.5%`).
  5. **F5 — Disconnect / Revoke (Settings UI)**: Cryptographic key & in-memory grant destruction + `revoked_connection_ids` D1 tombstone (`<= 5 s`, `SLO 99.95%`).

### Cloudflare-First Infrastructure Mapping (`ADR-013`)

| Workload Layer | Legacy / Generic Cloud Baseline | Cloudflare-First Alternative (`ADR-013`) | Well-Architected Impact |
|---|---|---|---|
| **`ap-relay` WebSocket Relay** (`packages/ap-relay`) | Multi-AZ stateful pods + NLB + Redis/Valkey HA pub/sub | **Cloudflare Workers + Durable Objects (WebSocket Hibernation API)** | Eliminates single-node SPOF (`WA-REL-02`), eliminates Valkey HA cluster & cross-AZ egress (`WA-COST-04`), and drops idle WebSocket CPU/RAM to zero (`WA-SUS-01`). |
| **Metadata, Grants & Audit Store** | Regional PostgreSQL HA + `pg_partman` | **Cloudflare D1 (SQLite)** + **D1 Time Travel** + **Cron Trigger** batched retention purges | 100% SQLite parity with local `bun:sqlite` (`ADR-011`), zero idle DB compute (`WA-COST-05`), rollback-safe `expand → migrate → contract` + `revoked_connection_ids` (`WA-SEC-05`). |
| **Status Cache & Edge Rate Limits** | Redis / Valkey cluster | **Cloudflare KV** + **Cloudflare Workers Rate Limiting API / WAF** | Sub-10 ms global/regional status reads (`NFR-3`), DDoS + per-IP / per-fingerprint abuse protection (`G-14`, `WA-COST-04`). |
| **Relay ↔ Fill Executor Auth** | Self-managed internal mTLS PKI | **Cloudflare Access (mTLS / Service Tokens)** + per-executor **Ed25519 request signing** | Scopes `PeerStatus` strictly to paired `(executor, user_client)` tuples (`WA-SEC-03`, `WA-SEC-04`, `NV-02`). |
| **Observability & Audit Export** | Self-hosted Prometheus + OTel Collector | **Cloudflare Workers Observability + Tail Workers + Logpush** (OTLP to Axiom/Grafana with `SEC-1` allow-list scrubber) | Zero collector ops (`WA-OPS-02`), native `SEC-1` field scrubbing before export, burn-rate alerts (`WA-OPS-03`). |
| **Track 2 MCP Companion** (`packages/mcp-plugin`) | Containerized Node/Rust service | **Cloudflare Workers (Streamable HTTP MCP)** | Zero cold-start edge deployment; strictly non-secret companion scope (`ADR-013`). |
| **IaC & Runtime Toolchain** | Terraform + Helm + Cargo | **`wrangler.toml` / Cloudflare Terraform Provider** + **Bun (`bun fmt`/`check`/`test`/`audit`)** + `mise` + `sops`/`age` | Reproducible, zero-Docker local parity (`WA-OPS-01`, `ADR-010`, `ADR-012`). |
| **Track 1 `Fill Executor` (`ADR-008`)** | Host-side daemon | **Stays Host-Side on Firecracker Host** (pooled Bun daemon + host-only Unix-socket CDP + Regional Cloud KMS) | **Hard architectural boundary:** Cloudflare Workers cannot hold a local Unix socket to the Firecracker box browser; Fill Executor stays on the SpaceXSI host (`ADR-008`) and connects outbound over WSS to Cloudflare `ap-relay`. |

---

## 2. Six-Pillar Review Scorecard (Cloudflare-Aligned)

| Pillar | Detailed Report | Total Gaps | High | Medium | Low | Readiness Verdict (Post-`ADR-013`) |
|--------|-----------------|------------|------|--------|-----|------------------------------------|
| **1. Security** | [01-security-and-reliability.md](01-security-and-reliability.md) | 10 (`WA-SEC-01..10`) | 6 | 3 | 1 | **Not Ready for Prod** — Blocked on `ADR-008` CDP isolation, shared-microVM cross-Bot cookie blast radius (`WA-SEC-02`), and Cloudflare Access + Ed25519 `PeerStatus` scoping (`WA-SEC-03`). |
| **2. Reliability** | [01-security-and-reliability.md](01-security-and-reliability.md) | 8 (`WA-REL-01..08`) | 4 | 4 | 0 | **Improved by `ADR-013`** — Durable Objects eliminate `ap-relay` single-node SPOF (`WA-REL-02`); Fill Executor still needs shard fencing (`WA-REL-03`) and independent timeouts (`WA-REL-04`). |
| **3. Operational Excellence** | [02-operational-excellence-and-performance.md](02-operational-excellence-and-performance.md) | 7 (`WA-OPS-01..07`) | 4 | 3 | 0 | **Needs Foundations** — Define `wrangler.toml` / Cloudflare IaC (`WA-OPS-01`), Tail Worker OTel correlation/redaction (`WA-OPS-02`), burn-rate alerts (`WA-OPS-03`), and 5 incident runbooks (`WA-OPS-04`). |
| **4. Performance Efficiency** | [02-operational-excellence-and-performance.md](02-operational-excellence-and-performance.md) | 7 (`WA-PERF-01..07`) | 4 | 3 | 0 | **Actionable Fixes** — `E-3` 5 s SPA wait contradicts `NFR-2` 4 s p95 (`WA-PERF-01`); add D1 composite indexes + Cron purge (`WA-PERF-03`); lock pooled host-side Executor (`WA-PERF-04`). |
| **5. Cost Optimization** | [03-cost-and-sustainability.md](03-cost-and-sustainability.md) | 6 (`WA-COST-01..06`) | 4 | 2 | 0 | **Dramatically Reduced by `ADR-013`** — Cloudflare Workers/DO/D1/KV cuts Beta infra from ~\$176/mo (AWS baseline) to **~\$15–\$50/mo**; still enforce 1 regional KMS CMK + cached DEKs (`WA-COST-02`) and fan-out caps (`WA-COST-04`). |
| **6. Sustainability** | [03-cost-and-sustainability.md](03-cost-and-sustainability.md) | 5 (`WA-SUS-01..05`) | 1 | 3 | 1 | **Major Win via DO Hibernation** — Durable Objects WebSocket Hibernation eliminates idle compute waste (`WA-SUS-01`); run host-side Bun Fill Executor on `linux/arm64` in low-carbon regions (`WA-SUS-02`, `WA-SUS-04`). |
| **TOTAL** | — | **43 Gaps** | **23** | **18** | **2** | **Proceed via Gate 0 → Phase 1 Hardening (`ADR-013` Baseline)** |

---

## 3. Cross-Pillar Trade-Off Matrix (Cloudflare-First)

Using the Well-Architected precedence order (**Safety → Security → Reliability → Compliance → Cost → Performance → Sustainability**):

| Architectural Decision | Winning Pillar(s) | Traded-Off Pillar(s) | Resolution / Convergent Design |
|------------------------|-------------------|----------------------|--------------------------------|
| **Cloudflare Workers + Durable Objects (WebSocket Hibernation) for `ap-relay`** (`ADR-013`, `WA-REL-02`, `WA-PERF-02`, `WA-SUS-01`) | Reliability (built-in regional failover, zero Valkey SPOF), Cost (~10× cheaper than multi-AZ pods + Valkey), Sustainability (0 idle CPU/RAM) | Portability (thin DO adapter layer) | **Accepted (`ADR-013`):** Keep protocol logic in pure TypeScript (`packages/ap-relay`) behind a thin Durable Object Hibernation adapter; cap fan-out at `<= 5` conns/fingerprint (`WA-COST-04`). |
| **Cloudflare D1 (SQLite) + KV + Cron Retention** (`ADR-013`, `WA-COST-05`, `WA-PERF-03`) | Cost (zero idle DB cost), DX/Parity (`bun:sqlite` locally = D1 in prod), Performance (`< 10 ms` KV status reads) | Write throughput at massive scale (single-writer per D1 DB) | **Accepted (`ADR-013`):** Regional D1 databases match `NFR-12` data residency; enforce `expand → migrate → contract` + `revoked_connection_ids` for D1 Time Travel safety (`WA-SEC-05`). |
| **Per-Firecracker-Host Pooled Bun Fill Executor Daemon** (`ADR-008`, `ADR-010`, `WA-PERF-04`, `WA-COST-03`) | Security (`ADR-008` Unix-socket CDP), Performance (`0 ms` local CDP), Cost & Sustainability (single pooled daemon on `linux/arm64`) | Operational Simplicity (host-daemon lifecycle outside Cloudflare) | **Accepted (`ADR-008`, `ADR-013`):** Cannot run on Cloudflare Workers because it requires local Unix-socket CDP to the Firecracker box browser; authenticates outbound to Cloudflare `ap-relay` via Access mTLS + Ed25519. |
| **1 Regional KMS CMK + RAM-Cached Per-Connection DEK** (`WA-COST-02`, `WA-REL-05`, `ADR-003`) | Cost (`$1/mo` vs `$10k/mo` CMK cost, 0 KMS calls on 24 h rekey), Reliability (survives transient KMS outages) | Security (DEK lives in zeroized `SecretBytes` RAM while socket is active) | **Accepted:** Mitigated by `SecretBytes.zeroize()`, `PR_SET_DUMPABLE=0`, and D1 `revoked_connection_ids` ledger (`WA-SEC-05`). |
| **Confidential Computing (Nitro Enclave) vs. Hardened Host F1** (`WA-SEC-01`, `ADR-002`) | Speed-to-Market & Cost (ship Technical Beta on SSH-less hardened hosts + signed DPA) | Security (no hardware PCR attestation in MVP unlike 1Password) | **Phased:** Ship MVP only with Gate 0 CDP + cross-Bot cookie isolation (`WA-SEC-02`); evaluate Nitro Enclave or Bitwarden Extension F2 (`#167`) for GA/P2. |
| **Per-Agent Chromium Browser Contexts** (`WA-SEC-02`) | Security (prevents other personal Bots in the shared Firecracker microVM from stealing Bitwarden-filled cookies) | Memory / UX (higher Chromium RAM per active agent context; no cross-Bot session reuse) | **Required before GA:** Security cannot be traded off; auto-clear Bitwarden-filled session cookies on conversation end or Disconnect. |

---

## 4. Top-10 Prioritized Pre-MVP Blockers & Remediation Plan (Cloudflare-Aligned)

### Gate 0 — Architecture & Security Validation (Before Phase 1 Code)
1. **`WA-SEC-04` + `ADR-008` (Security | High):** Prove host-only CDP Unix socket isolation (`T-SEC-05b`) + **Cloudflare Access mTLS / Service Tokens** + Ed25519 signed requests (`BitwardenProvider ↔ Fill Executor ↔ Cloudflare ap-relay`).
2. **`WA-SEC-02` (Security | High):** Design per-`agent_id`/`conversation_id` Chromium browser context isolation inside the shared Firecracker microVM so other personal Bots cannot inherit Bitwarden-filled cookies.
3. **`WA-PERF-04` + `WA-COST-03` (Perf/Cost | High):** Lock Fill Executor topology (`D-Q3`) as a **per-Firecracker-host pooled Bun daemon** (`ADR-010`) on `linux/arm64`.
4. **`WA-COST-02` (Cost | High):** Clarify `ADR-003` / `SEC-4` to mandate **1 regional KMS CMK** wrapping per-connection DEKs cached in zeroized `SecretBytes` RAM (eliminates `$10k/mo` CMK trap and rekey KMS spikes).

### Phase 1 — Core Implementation Hardening (Before Internal Stage 0)
5. **`WA-REL-02` + `WA-PERF-02` + `WA-SEC-03` + `WA-COST-04` (Rel/Perf/Sec/Cost | High):** Implement `packages/ap-relay` on **Cloudflare Workers + Durable Objects (WebSocket Hibernation)**, authenticate `PeerStatus` via Cloudflare Access + per-executor Ed25519 signature scoped to paired tuples (`NV-02`), and enforce **Workers Rate Limiting** + `<= 5` connections/fingerprint fan-out cap.
6. **`WA-REL-03` + `WA-REL-04` (Reliability | High):** Add optimistic concurrency `state_version` + shard lease fencing on D1 `provider_connection` (prevents Noise `Desynchronized` split-brain), and wrap all `AgentAccessTransport` calls in independent timeouts + circuit breakers (`#161`).
7. **`WA-PERF-01` + `WA-PERF-03` (Performance | High):** Cap `E-3` `MutationObserver` wait at `2.5 s` (resolves `NFR-2` `<= 4 s` p95 conflict), add D1 composite/partial indexes, and deploy a **Cloudflare Cron Trigger** for batched 90 d audit / 30 d grant retention purges (`database-migrations.md`).
8. **`WA-OPS-01` + `WA-SEC-06` (Ops/Sec | High):** Provision **Cloudflare IaC (`wrangler.toml` / Cloudflare Terraform Provider)**, deterministic `bun install --frozen-lockfile` builds, SBOM, and CI `check:licenses` + `bun audit` + `secrets:check` gates (`ADR-012`).

### Gate 1 — Operational Readiness (Before Technical Beta Stage 1)
9. **`WA-OPS-02` + `WA-OPS-03` + `WA-OPS-04` (Ops | High):** Wire **Cloudflare Tail Workers + Logpush** OTel correlation (`gen_ai.conversation.id`, `gen_ai.tool.call.id`) with `SEC-1` allow-list scrubbing, multi-window SLO burn-rate alerts + P0 `SEC-12` canary alert, and 5 tested runbooks (`RB-RELAY-01`, `RB-DESYNC-01`, `RB-CANARY-01`, `RB-KILL-01`, `RB-KMS-01`).
10. **`WA-COST-01` + `WA-SUS-01` + `WA-SEC-05` (Cost/Sus/Sec | High):** Track Cloudflare Workers/DO/D1/KV unit economics (`<= $0.10/conn/mo` Beta), verify **DO WebSocket Hibernation** idle CPU/RAM savings (`WA-SUS-01`), and validate D1 Time Travel restore safety against the append-only `revoked_connection_ids` ledger (`NV-04`).

---

## 5. Pillar Reports
- [01 — Security & Reliability Review](01-security-and-reliability.md) (`WA-SEC-01..10`, `WA-REL-01..08`, Per-Flow SLOs, Failure Mode Analysis, Chaos Plan — aligned with Cloudflare Workers/DO/D1/Access)
- [02 — Operational Excellence & Performance Efficiency Review](02-operational-excellence-and-performance.md) (`WA-OPS-01..07`, `WA-PERF-01..07`, Latency Budgets, D1 Indexing & Cron Retention, Load Test Suite)
- [03 — Cost Optimization & Sustainability Review](03-cost-and-sustainability.md) (`WA-COST-01..06`, `WA-SUS-01..05`, Cloudflare vs. AWS Unit Economics, KMS & Egress Modeling, DO WebSocket Hibernation & ARM64 Efficiency)
