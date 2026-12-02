# Well-Architected Framework Review — `grokbot-bitwarden`

Date: 2026-12-02.
Framework: Cloud-agnostic Well-Architected Framework (`well-architected` skill, synthesizing AWS, Azure, and Google Cloud best practices).
Scope: Full architectural review of `docs/spec/` (v2), `docs/adr/` (`ADR-001`..`ADR-009`), `docs/brainstorming/`, and `docs/analysis/grokbot-platform-integration-analysis.md`.

---

## 1. Workload & Critical User Flows

- **Workload:** Native Bitwarden credential-provider integration (`bitwarden` in `cursor.keychain`) for SpaceXSI's Grok Bot, built on Bitwarden Agent Access Protocol v0 (`Noise_NNpsk2`), a SpaceXSI-operated hardened `ap-relay`, a Rust `Fill Executor` (host-side, isolated from the shared Firecracker microVM), and the existing Grok Bot backend (`BitwardenProvider`, `CredentialProvider` registry, regional DB, KMS).
- **Critical Flows:**
  1. **F1 — Status Check (`GetCredentialProviderStatus`)**: Synchronous hot-path routing check (`p95 <= 300 ms`, SLO `99.95%`).
  2. **F2 — Connect (`RequestBitwardenConnect`)**: One-time 129-char PSK pairing handshake over `ap-relay` (`SLO 99.5%`).
  3. **F3 — Request & Approve (`RequestBitwardenLogins`)**: Async batch (1–5 logins) E2E-encrypted `credential-request` → human approval in `aac listen` → executor RAM (`p95 <= 2 s` post-approval, `SLO 99.5%`, Secure Form fallback).
  4. **F4 — Fill & Submit (`FillCredential`)**: Isolated host-side CDP form fill + submit + zeroize (`p95 <= 4 s`, `SLO 99.5%`).
  5. **F5 — Disconnect / Revoke (Settings UI)**: Cryptographic key & in-memory grant destruction (`<= 5 s`, `SLO 99.95%`).

---

## 2. Six-Pillar Review Scorecard

| Pillar | Detailed Report | Total Gaps | High | Medium | Low | Readiness Verdict |
|--------|-----------------|------------|------|--------|-----|-------------------|
| **1. Security** | [01-security-and-reliability.md](01-security-and-reliability.md) | 10 (`WA-SEC-01..10`) | 6 | 3 | 1 | **Not Ready for Prod** — Blocked on `ADR-008` CDP isolation, shared-microVM cross-Bot cookie blast radius (`WA-SEC-02`), and `PeerStatus` scoping (`WA-SEC-03`). |
| **2. Reliability** | [01-security-and-reliability.md](01-security-and-reliability.md) | 8 (`WA-REL-01..08`) | 4 | 4 | 0 | **Needs Hardening** — Stock `ap-relay` is a single-node in-memory SPOF (`WA-REL-02`); Fill Executor needs shard fencing (`WA-REL-03`) and `#161` timeouts (`WA-REL-04`). |
| **3. Operational Excellence** | [02-operational-excellence-and-performance.md](02-operational-excellence-and-performance.md) | 7 (`WA-OPS-01..07`) | 4 | 3 | 0 | **Needs Foundations** — Missing IaC, deterministic Rust builds + `cargo deny` GPL gate (`WA-OPS-01`), OTel correlation/redaction (`WA-OPS-02`), burn-rate alerts (`WA-OPS-03`), and 5 incident runbooks (`WA-OPS-04`). |
| **4. Performance Efficiency** | [02-operational-excellence-and-performance.md](02-operational-excellence-and-performance.md) | 7 (`WA-PERF-01..07`) | 4 | 3 | 0 | **Actionable Fixes** — `E-3` 5 s SPA wait contradicts `NFR-2` 4 s p95 (`WA-PERF-01`); missing DB indexes & partitioning (`WA-PERF-03`); unresolved Executor topology (`WA-PERF-04`). |
| **5. Cost Optimization** | [03-cost-and-sustainability.md](03-cost-and-sustainability.md) | 6 (`WA-COST-01..06`) | 4 | 2 | 0 | **Needs Guardrails** — Clarify 1 regional KMS CMK + per-conn DEK caching (`WA-COST-02`), cap fan-out egress (`WA-COST-04`), define unit economics (`WA-COST-01`), lock pooled Executor (`WA-COST-03`). |
| **6. Sustainability** | [03-cost-and-sustainability.md](03-cost-and-sustainability.md) | 5 (`WA-SUS-01..05`) | 1 | 3 | 1 | **Optimizable** — 45 s always-on keepalives waste ~38.4M frames/day at 10k conns (`WA-SUS-01`); deploy Rust services on `linux/arm64` in low-carbon regions (`WA-SUS-02`, `WA-SUS-04`). |
| **TOTAL** | — | **43 Gaps** | **23** | **18** | **2** | **Proceed via Gate 0 → Phase 1 Hardening** |

---

## 3. Cross-Pillar Trade-Off Matrix

Using the Well-Architected precedence order (**Safety → Security → Reliability → Compliance → Cost → Performance → Sustainability**):

| Architectural Decision | Winning Pillar(s) | Traded-Off Pillar(s) | Resolution / Convergent Design |
|------------------------|-------------------|----------------------|--------------------------------|
| **Per-Firecracker-Host Pooled Rust Fill Executor Daemon** (`WA-PERF-04`, `WA-COST-03`, `WA-SUS-02`) | Security (`ADR-008` Unix-socket CDP), Performance (`0 ms` local CDP), Cost & Sustainability (~15 MB base + ~50 KiB/conn on ARM64) | Operational Simplicity (host-daemon lifecycle vs stateless pods) | **Recommended (`ADR-010`):** Eliminates per-box sidecar RAM bloat AND avoids cross-host CDP networking while keeping strict host/microVM isolation. |
| **1 Regional KMS CMK + RAM-Cached Per-Connection DEK** (`WA-COST-02`, `WA-REL-05`, `ADR-003`) | Cost (`$1/mo` vs `$10k/mo` CMK cost, 0 KMS calls on 24 h rekey), Reliability (survives transient KMS outages) | Security (DEK lives in zeroized executor RAM while socket is active) | **Accepted:** Mitigated by `mlock`/`PR_SET_DUMPABLE=0`, zeroization on disconnect/shutdown, and `revoked_connection_ids` ledger (`WA-SEC-05`). |
| **Multi-AZ `ap-relay` + Redis/NATS Backplane** (`WA-REL-02`, `WA-PERF-02`, `WA-COST-04`) | Reliability (eliminates single-node SPOF), Performance (scales past single pod to 10k/region) | Cost & Simplicity (adds managed Redis/NATS + cross-pod pub/sub) | **Required for Beta HA:** Start with 2–3 small ARM64 `ap-relay` pods + single-region managed Redis; enforce `<= 5` conns/fingerprint fan-out cap to bound egress. |
| **On-Demand Executor Wakeup + Adaptive 180–240 s Keepalive** (`WA-SUS-01`, `WA-COST-03`) | Sustainability & Cost (cuts idle keepalive frames by 4–6×, lets user mobile/laptop radios sleep) | Performance (minor cold-wakeup latency on first request after idle) | **Recommended:** Use internal `ap-relay` `PeerStatus` cache for `<= 300 ms` `GetCredentialProviderStatus` so Executor sockets only wake on active tasks. |
| **Confidential Computing (Nitro Enclave) vs. Hardened Host F1** (`WA-SEC-01`, `ADR-002`) | Speed-to-Market & Cost (ship Technical Beta on SSH-less hardened hosts + signed DPA) | Security (no hardware PCR attestation in MVP unlike 1Password) | **Phased:** Ship MVP only with Gate 0 CDP + cross-Bot cookie isolation (`WA-SEC-02`); evaluate Nitro Enclave or Bitwarden Extension F2 (`#167`) for GA/P2. |
| **Per-Agent Chromium Browser Contexts** (`WA-SEC-02`) | Security (prevents other personal Bots in the shared Firecracker microVM from stealing Bitwarden-filled cookies) | Memory / UX (higher Chromium RAM per active agent context; no cross-Bot session reuse) | **Required before GA:** Security cannot be traded off; auto-clear Bitwarden-filled session cookies on conversation end or Disconnect. |

---

## 4. Top-10 Prioritized Pre-MVP Blockers & Remediation Plan

### Gate 0 — Architecture & Security Validation (Before Phase 1 Code)
1. **`WA-SEC-04` + `ADR-008` (Security | High):** Prove host-only CDP Unix socket isolation (`T-SEC-05b`) + short-lived mTLS workload identity (`BitwardenProvider ↔ Fill Executor`) + signed per-call capability tokens.
2. **`WA-SEC-02` (Security | High):** Design per-`agent_id`/`conversation_id` Chromium browser context isolation inside the shared Firecracker microVM so other personal Bots cannot inherit Bitwarden-filled cookies.
3. **`WA-PERF-04` + `WA-COST-03` (Perf/Cost | High):** Lock Fill Executor topology (`D-Q3`) as a **per-Firecracker-host pooled Rust daemon** (`ADR-010`) on `linux/arm64`.
4. **`WA-COST-02` (Cost | High):** Clarify `ADR-003` / `SEC-4` to mandate **1 regional KMS CMK** wrapping per-connection DEKs cached in zeroized executor RAM (eliminates `$10k/mo` CMK trap and rekey KMS spikes).

### Phase 1 — Core Implementation Hardening (Before Internal Stage 0)
5. **`WA-REL-02` + `WA-PERF-02` + `WA-SEC-03` + `WA-COST-04` (Rel/Perf/Sec/Cost | High):** Build `ap-relay` HA with Redis presence/pub-sub across AZs, restrict `PeerStatus` to private mTLS executor listener scoped to paired tuples, and cap fan-out at `<= 5` connections/fingerprint.
6. **`WA-REL-03` + `WA-REL-04` (Reliability | High):** Add optimistic concurrency `state_version` + shard lease fencing on `provider_connection` (prevents Noise `Desynchronized` split-brain), and wrap all `ap-client` calls in independent `tokio::time::timeout` + circuit breakers (`#161`).
7. **`WA-PERF-01` + `WA-PERF-03` (Performance | High):** Cap `E-3` `MutationObserver` wait at `2.5 s` (resolves `NFR-2` `<= 4 s` p95 conflict), partition `credential_audit` (90 d) and `credential_grant` (30 d) via `pg_partman`, and add missing composite/partial indexes.
8. **`WA-OPS-01` + `WA-SEC-06` (Ops/Sec | High):** Provision IaC (Terraform/Helm), deterministic `--locked` Rust builds, SBOM, and CI `cargo deny` gate (hard-fail on GPL/AGPL/LGPL per Marketplace rules).

### Gate 1 — Operational Readiness (Before Technical Beta Stage 1)
9. **`WA-OPS-02` + `WA-OPS-03` + `WA-OPS-04` (Ops | High):** Wire OTel `gen_ai.conversation.id` + `gen_ai.tool.call.id` + redaction scrubber, multi-window SLO burn-rate alerts + P0 `SEC-12` canary alert, and 5 tested runbooks (`RB-RELAY-01`, `RB-DESYNC-01`, `RB-CANARY-01`, `RB-KILL-01`, `RB-KMS-01`).
10. **`WA-COST-01` + `WA-SUS-01` + `WA-SEC-05` (Cost/Sus/Sec | High):** Add unit-economics KPIs (`<= $0.25/conn/mo` Beta), implement adaptive keepalives (`180–240 s`) + on-demand executor wakeup, and deploy the append-only `revoked_connection_ids` ledger for PITR backup safety.

---

## 5. Pillar Reports
- [01 — Security & Reliability Review](01-security-and-reliability.md) (`WA-SEC-01..10`, `WA-REL-01..08`, Per-Flow SLOs, Failure Mode Analysis, Chaos Plan)
- [02 — Operational Excellence & Performance Efficiency Review](02-operational-excellence-and-performance.md) (`WA-OPS-01..07`, `WA-PERF-01..07`, Latency Budgets, DB Indexing & Partitioning, Load Test Suite)
- [03 — Cost Optimization & Sustainability Review](03-cost-and-sustainability.md) (`WA-COST-01..06`, `WA-SUS-01..05`, Unit Economics, KMS & Egress Modeling, ARM64 & Keepalive Efficiency)
