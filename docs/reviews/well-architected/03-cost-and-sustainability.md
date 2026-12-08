# Well-Architected Framework Review: Cost Optimization & Sustainability

**Project:** `grokbot-bitwarden` (Bitwarden Native Credential-Provider Integration for Grok Bot)  
**Review Date:** 2026-12-02  
**Pillars Covered:** Cost Optimization (`WA-COST-*`), Sustainability (`WA-SUS-*`)  
**Scope Reviewed:**
- Product & Requirements: `docs/spec/03-prd.md`, `docs/spec/04-requirements.md`, `docs/spec/07-architecture.md`, `docs/spec/11-gap-analysis-and-research.md`
- Architecture Decisions: `docs/adr/README.md`, `docs/adr/0003-kms-envelope-encryption-pairing-session-keys.md`, `docs/adr/0007-self-hosted-hardened-ap-relay-with-presence.md`
- Platform & Roadmap: `docs/analysis/grokbot-platform-integration-analysis.md`, `docs/archive/brainstorming/03-mvp-slicing-roadmap-and-decisions.md`
- Framework Reference: `.agents/skills/well-architected/SKILL.md`, `references/cost-optimization.md`, `references/sustainability.md`

---

## 1. Executive Summary

The `grokbot-bitwarden` design demonstrates strong security engineering (`INV-1..10`, `ADR-003`, `ADR-008`) and several inherently efficient architectural choices — most notably selecting **Rust** for both the isolated `Fill Executor` and the self-hosted `ap-relay`, keeping `GetCredentialProviderStatus` cached (`NFR-3`), and recommending a right-sized **500–1,000 connection Technical Beta** before investing in 10k-connection sharding (`R-04/B`).

However, the specification pack currently lacks **FinOps governance, unit-economics modeling, storage lifecycle automation, and energy-efficiency controls**. Because Bitwarden integration is a **zero-direct-revenue platform capability** (Grok Bot Marketplace mandates free distribution; `NFR-10` guarantees Free Bitwarden account compatibility), unbounded infrastructure costs (e.g., per-connection KMS misimplementation, always-on idle WebSocket fleets, unpartitioned PostgreSQL audit tables, or multi-device relay fan-out amplification) directly erode platform margin and generate unnecessary carbon emissions.

### Risk Summary Matrix

| Pillar | High Risk | Medium Risk | Low Risk | Total Gaps |
|--------|-----------|-------------|----------|------------|
| **Cost Optimization** (`WA-COST-*`) | 4 | 2 | 0 | **6** |
| **Sustainability** (`WA-SUS-*`) | 1 | 3 | 1 | **5** |
| **Total** | **5** | **5** | **1** | **11** |

### Findings Index

| ID | Pillar | Title | Risk | Effort | Target Gate |
|----|--------|-------|------|--------|-------------|
| **WA-COST-01** | Cost Optimization | Absence of Unit Economics, FinOps Ownership, and Cost Attribution Tagging | **High** | Low | Gate 0 / Phase 1 |
| **WA-COST-02** | Cost Optimization | Ambiguous KMS Key Granularity & Unbounded KMS API Costs on Rekey / Cold-Start | **High** | Low | Phase 1 |
| **WA-COST-03** | Cost Optimization | Persistent WebSocket Fleet Right-Sizing, Undecided Executor Topology, and Idle Over-Provisioning | **High** | Medium | Gate 0 / Phase 1 |
| **WA-COST-04** | Cost Optimization | Self-Hosted `ap-relay` Fan-Out Egress Amplification, Missing Device Caps, and Absent FinOps Guardrails | **High** | Medium | Phase 1 |
| **WA-COST-05** | Cost Optimization | Unpartitioned PostgreSQL Tables and Unautomated Storage Lifecycle for Audit & Grant Retention | **Medium** | Medium | Phase 1 |
| **WA-COST-06** | Cost Optimization | Marketplace Free-Distribution Economics & Zero-Direct-Revenue Cost-Ceiling Governance | **Medium** | Low | Gate 0 / Gate 2 |
| **WA-SUS-01** | Sustainability | Always-On 45 s WebSocket Keepalives Causing Idle Fleet & Downstream Client Energy Waste | **High** | Medium | Phase 1 / P2 |
| **WA-SUS-02** | Sustainability | Unspecified ARM64 Compute Target & Missing Utilization Density Targets for Rust Services | **Medium** | Low | Phase 1 |
| **WA-SUS-03** | Sustainability | Unbounded Telemetry Cardinality, Polling Churn, and Backup/Storage Data Hygiene | **Medium** | Low | Phase 1 |
| **WA-SUS-04** | Sustainability | Cross-Region Traffic Mismatch & Absence of Carbon-Aware Regional Relay Placement | **Medium** | Medium | Phase 1 / P2 |
| **WA-SUS-05** | Sustainability | Missing Sustainability KPIs and Pre-Production / Soak-Test Environment Efficiency Controls | **Low** | Low | Phase 1 / Gate 2 |

---

## 2. Illustrative Unit Economics & Infrastructure Cost Model (Cloudflare-First vs. Legacy AWS Baseline)

Per [`ADR-013`](../../adr/0013-cloudflare-first-production-infrastructure.md), the **adopted production baseline** replaces always-on `ap-relay` compute, Valkey/Redis HA, cross-AZ NAT egress, and managed PostgreSQL with **Cloudflare Workers + Durable Objects (WebSocket Hibernation API) + D1 (SQLite) + KV**, while keeping only the pooled `Fill Executor` host-side (`ADR-008`).

### Adopted Cloudflare-First Cost Model (`ADR-013`) vs. Legacy AWS Baseline

| Cost Component | Cloudflare-First Beta (1k conn) | Cloudflare-First GA (10k conn) | Legacy AWS Baseline (1k / 10k) | Primary Savings / Risk Driver |
|---|---:|---:|---:|---|
| **`ap-relay` WebSocket Relay** | **\$5–\$15 / mo** *(Workers Paid + DO WebSocket Hibernation)* | **\$25–\$60 / mo** *(DO requests/duration only on active frames)* | ~\$55 / ~\$160 / mo *(2–3× ARM64 pods + NLB)* | **DO Hibernation API** drops idle WebSocket CPU/RAM billing to \$0 (`WA-SUS-01`). |
| **Metadata, Grants & Audit DB** | **\$0–\$5 / mo** *(Cloudflare D1 SQLite included quota)* | **\$5–\$15 / mo** *(D1 rows read/written + Cron purge)* | ~\$15 / ~\$60 / mo *(Managed PostgreSQL + IOPS)* | Zero idle DB compute; batched Cron purge prevents storage bloat (`WA-COST-05`). |
| **Status Cache & Rate Limiting** | **\$0–\$5 / mo** *(Cloudflare KV + Workers Rate Limiting)* | **\$5–\$10 / mo** *(KV edge reads)* | Included in Redis/Valkey HA (+\$40–\$120/mo) | Eliminates Valkey HA cluster completely. |
| **Internet & Cross-AZ Egress** | **\$0 / mo** *(Cloudflare zero egress fees)* | **\$0 / mo** *(Cloudflare zero egress fees)* | ~\$10 / ~\$95 / mo *(AWS NAT + egress)* | Still enforce `<= 5` conns/fingerprint fan-out cap (`WA-COST-04`) to bound DO request count. |
| **Cloud KMS (1 Regional CMK + Cached DEKs)** | **~\$1.50 / mo** | **~\$5 / mo** | ~\$1.50 / ~\$5 / mo | **Warning (`WA-COST-02`):** Never provision 1 CMK/connection (\$10k/mo trap). |
| **Observability** | **\$0–\$10 / mo** *(Workers Observability / Logpush)* | **\$15–\$35 / mo** *(Axiom/Grafana OTLP)* | ~\$20 / ~\$80 / mo | Strict `SEC-1` allow-list + low-cardinality metrics (`WA-SUS-03`). |
| **Host-Side `Fill Executor` (`ADR-008`)** | Amortized on existing Firecracker hosts (~\$5–\$15/mo incremental) | Amortized on existing Firecracker hosts (~\$30–\$60/mo incremental) | ~\$75 / ~\$300 / mo *(dedicated pool)* | Pooled Bun daemon on `linux/arm64` hosts; zero per-box sidecar overhead (`WA-COST-03`). |
| **Estimated Monthly Total** | **~\$15–\$50 / mo** | **~\$85–\$185 / mo** | **~\$176 / ~\$700 / mo** | **~70–80% cost reduction** and near-zero idle energy waste (`WA-SUS-01`). |
| **Unit Cost / Active Connection / Mo** | **~\$0.015–\$0.05 / conn / mo** | **~\$0.009–\$0.019 / conn / mo** | ~\$0.18 / ~\$0.07 / conn / mo | Easily clears `<= \$0.10/conn/mo` GA FinOps ceiling (`WA-COST-01`). |

> **Key Takeaway (`ADR-013`):** Adopting **Cloudflare Workers + Durable Objects (WebSocket Hibernation) + D1 + KV** cuts monthly infrastructure cost by **~70–80%** (from ~\$176/mo → **~\$15–\$50/mo** in Beta; ~\$700/mo → **~\$85–\$185/mo** at 10k GA) AND directly resolves the **38.4M idle keepalive frame / energy-waste gap (`WA-SUS-01`)** because hibernated Durable Objects consume zero CPU/RAM between real credential requests. The detailed AWS-equivalent breakdown in Sections 3–4 below is retained as the cloud-agnostic worst-case reference baseline.

---

## 3. Cost Optimization Pillar Review

### Existing Strengths
- **Open-Source Reuse (`ADR-007`):** Forking/hardening Apache-2.0 `crates/ap-relay` avoids building a proprietary relay protocol from scratch and eliminates software licensing fees.
- **MVP Scope Right-Sizing (`03-mvp-slicing-roadmap-and-decisions.md` `R-04/B`):** Deferring 10k-connection horizontal sharding until Beta approaches 500 concurrent connections saves 2–3 weeks of engineering effort and avoids premature infrastructure over-provisioning.
- **Reuse of Regional Primary DB + Cloud KMS (`ADR-003` Option 1 vs Option 4):** Correctly rejected operating a dedicated HashiCorp Vault cluster per region, saving substantial undifferentiated infrastructure and operational overhead.
- **Cached Status Reads (`FR-2`, `NFR-3`):** Avoiding live network round-trips to `UserClient` on every `GetCredentialProviderStatus` call eliminates unnecessary relay traffic and compute churn.

---

### Detailed Cost Optimization Findings

#### WA-COST-01: Absence of Unit Economics, FinOps Ownership, and Cost Attribution Tagging
- **Risk Rating:** High
- **Effort:** Low (hours/days)
- **Affected Docs:** `docs/spec/03-prd.md` (§3.6 Success metrics), `docs/spec/04-requirements.md` (`NFR-9`), `docs/archive/brainstorming/03-mvp-slicing-roadmap-and-decisions.md` (Gate 2)
- **Gap Description:**  
  `03-prd.md` §3.6 defines security, UX, latency, and support KPIs, and Gate 2 defines Beta go/no-go thresholds, but **no cost or unit-economics metrics exist anywhere in the specification**. There is no defined FinOps owner, no cost-per-active-connection or cost-per-fill target, and no mandatory resource tagging schema to attribute spend across `ap-relay`, `Fill Executor`, `BitwardenProvider`, regional KMS keys, DB storage, and egress. Without attribution, SpaceXSI cannot measure whether the free Bitwarden integration remains economically viable as adoption scales.
- **Concrete Remediation:**
  1. Add two FinOps KPIs to `03-prd.md` §3.6 and Gate 2 Beta exit criteria:
     - **Unit cost per active connection:** target `<= $0.25/connection/month` in Beta (500–1k), `<= $0.10/connection/month` at GA (10k/region).
     - **Unit cost per completed login fill:** target `<= $0.002/fill` in Beta, `<= $0.001/fill` at GA.
  2. Enforce a mandatory IaC tagging policy on every cloud resource provisioned for this workload: `workload=bitwarden-provider`, `component={ap-relay|fill-executor|kms|db|observability}`, `env={dev|beta|prod}`, `region=<region>`, `cost-center=grokbot-platform`.
  3. Assign a named engineering FinOps owner to review weekly Beta cost-per-connection trends via cloud billing reports (`AWS Cost Explorer` / `GCP Billing Reports` / `Azure Cost Management`).
- **Best-Practice Mapping (`references/cost-optimization.md`):**
  - *Design Principle 1 — Implement Cloud Financial Management*
  - *Design Principle 3 — Measure overall efficiency* (unit economics: cost per transaction, cost per user)
  - *Design Principle 5 — Analyse and attribute expenditure* (consistent resource tagging and workload attribution)
  - *Key Practice Area — Expenditure and usage awareness*

---

#### WA-COST-02: Ambiguous KMS Key Granularity & Unbounded KMS API Costs on Rekey / Cold-Start
- **Risk Rating:** High
- **Effort:** Low (hours/days)
- **Affected Docs:** `docs/spec/04-requirements.md` (`SEC-4`), `docs/spec/07-architecture.md` (§7.2, `E-11`, `E-12`), `docs/adr/0003-kms-envelope-encryption-pairing-session-keys.md`
- **Gap Description:**  
  Three cost-sensitive ambiguities exist in the KMS envelope encryption design:
  1. **CMK vs. DEK Ambiguity:** `SEC-4` states secrets *"are stored encrypted with a KMS-managed key, per connection"*, whereas `ADR-003` specifies *"envelope encryption with a per-connection data encryption key (DEK) wrapped by regional cloud KMS."* If implemented literally per `SEC-4` as **one KMS CMK per connection**, KMS key-rental alone costs **\$10,000/month** at 10k connections (vs. **\$1/month** for a single regional CMK wrapping 10k per-connection DEKs).
  2. **24-Hour Noise Rekey Churn (`E-11`):** Noise sessions automatically rekey every 24 hours, requiring `noise_state_enc` updates in PostgreSQL. `ADR-003` does not specify whether `Fill Executor` caches the unwrapped per-connection DEK in zeroized RAM to re-encrypt updated `noise_state_enc` locally (0 KMS calls), or calls `kms:GenerateDataKey` / `kms:Encrypt` on every rekey or state flush.
  3. **Rolling-Deploy Cold-Start Spike (`E-12`):** On executor deployment or autoscaling, eagerly decrypting all 10k connections at startup triggers a burst of 10k simultaneous `kms:Decrypt` calls, risking both KMS API cost spikes and `ThrottlingException` cascading retries.
- **Concrete Remediation:**
  1. Clarify `SEC-4` and `ADR-003` explicitly: provision **1 regional KMS CMK per region** (rotated annually via cloud KMS automatic rotation) that wraps **1 unique 256-bit DEK per `provider_connection`** generated once at pairing (`kms:GenerateDataKey`).
  2. Store the KMS-wrapped DEK (`dek_enc bytea`) alongside `remote_identity_enc` and `noise_state_enc`. Inside `Fill Executor`, unwrap `dek_enc` once per connection load via `kms:Decrypt`, hold the DEK in a `zeroize`-protected memory buffer while the connection is active, and perform all 24 h Noise rekey persistence writes locally using AEAD (AES-256-GCM or XChaCha20-Poly1305) with **zero additional KMS API calls**.
  3. Implement **jittered/lazy cold-start decryption**: unwrap `dek_enc` either lazily on first user/session activity or with staggered rate-limited batching (e.g., max 100 `kms:Decrypt`/s per shard) during rolling restarts to avoid KMS throttling and retry storms.
- **Best-Practice Mapping (`references/cost-optimization.md`):**
  - *Design Principle 2 — Adopt a consumption model*
  - *Key Practice Area — Cost-effective resources* (evaluate cost during service selection and API usage)
  - *Key Practice Area — Manage demand and supply* (throttling and buffering to smooth spikes)

---

#### WA-COST-03: Persistent WebSocket Fleet Right-Sizing, Undecided Executor Topology, and Idle Over-Provisioning
- **Risk Rating:** High
- **Effort:** Medium (days/weeks)
- **Affected Docs:** `docs/spec/04-requirements.md` (`NFR-7`), `docs/adr/0007-self-hosted-hardened-ap-relay-with-presence.md`, `docs/archive/brainstorming/03-mvp-slicing-roadmap-and-decisions.md` (`R-04/B`, `D-Q3`)
- **Gap Description:**  
  1. **Topology Cost Explosion Risk (`D-Q3`):** `03-mvp-slicing-roadmap-and-decisions.md` (`D-Q3`) leaves the Fill Executor deployment model unresolved between a *"per-box host-side sidecar"* and a *"tightly isolated single-region service."* Spawning a dedicated always-on Rust Fill Executor process + persistent WebSocket per user Firecracker microVM (even when the user's bots are idle 23 hours/day) multiplies memory overhead and prevents statistical multiplexing across users.
  2. **Beta vs. GA Capacity Mismatch (`NFR-7` vs. `R-04/B`):** `NFR-7` and `ADR-007` target 10k connections/region, while Beta is capped at 500–1,000 connections. No auto-scaling policies (min/max replicas, target connection/CPU thresholds) are defined, creating a risk of provisioning 10k-scale infrastructure for a 500-user Beta.
  3. **Missing Pricing-Model Strategy:** No guidance exists on using **On-Demand** during Beta (demand discovery), transitioning steady-state `ap-relay` and `Fill Executor` base capacity to **Savings Plans / Committed Use Discounts (60–75% savings)** once Beta stabilizes, or running **Spot/Preemptible** instances and off-hours shutdown schedules for dev/staging and `login-lab` CI environments (~75% savings).
- **Concrete Remediation:**
  1. Resolve `D-Q3` in favor of a **horizontally sharded, multi-tenant isolated Fill Executor service pool** (strictly isolated from agent microVMs per `ADR-008`, connecting to the target box's host-side CDP Unix socket/broker on demand during `FillCredential`), rather than an always-on sidecar per user microVM.
  2. Define explicit right-sizing tiers in `NFR-7` and `ADR-007`:
     - **Beta tier (<= 1,000 conn):** 2× small ARM64 instances (HA across 2 AZs) for `ap-relay` and 2× for `Fill Executor`; horizontal auto-scaling triggered at 65% CPU or 70% connection capacity.
     - **GA tier (10,000 conn/region):** Auto-scaled shard pool keyed by `connection_id` with base capacity covered by 1-year Compute Savings Plans / CUDs and burst capacity on On-Demand.
  3. Enforce automated schedule-based shutdown (e.g., 12 h/day weekdays only) and Spot/Preemptible compute for dev, staging, and `login-lab` test environments.
- **Best-Practice Mapping (`references/cost-optimization.md`):**
  - *Design Principle 2 — Adopt a consumption model* (shut down dev/test when not in use; pay for what you use)
  - *Key Practice Area — Cost-effective resources* (right-sizing from actual utilization; On-Demand vs. Committed vs. Spot pricing models)
  - *Design Pattern — Auto-scaling, Reserved capacity, Right-sizing*

---

#### WA-COST-04: Self-Hosted `ap-relay` Fan-Out Egress Amplification, Missing Device Caps, and Absent FinOps Guardrails
- **Risk Rating:** High
- **Effort:** Medium (days/weeks)
- **Affected Docs:** `docs/adr/0007-self-hosted-hardened-ap-relay-with-presence.md`, `docs/spec/04-requirements.md` (`NFR-6`), `docs/spec/11-gap-analysis-and-research.md` (`G-05`, `G-14`)
- **Gap Description:**  
  `ADR-007` adds per-IP connection limits, per-fingerprint message rate limits, and `MAX_NOISE_MESSAGE_SIZE` (65,535 B) enforcement, but leaves three major cost-amplification and FinOps gaps:
  1. **Multi-Device Fan-Out Cost Amplification (`G-05`):** `protocol-v0.md` §3.3 allows multiple simultaneous connections per fingerprint and fans out `Send` frames to all of them. `ADR-007` sets no **max concurrent connections per fingerprint** cap. A misconfigured client loop or distributed botnet opening hundreds of sockets per fingerprint can amplify relay egress bandwidth and memory linearly (up to `N × 65,535 B` per message).
  2. **Unplanned Data Transfer / Cross-AZ Egress Costs:** Neither `ADR-007` nor `07-architecture.md` specifies AZ-aware routing or private VPC/loopback connectivity between `Fill Executor` and `ap-relay`. Routing Executor-to-Relay traffic over public IPs or NAT Gateways incurs unnecessary NAT processing (\$0.045/GB) and cross-AZ transfer (\$0.02/GB round-trip) charges.
  3. **Zero FinOps Guardrails:** No cloud budget alerts, spend caps, or egress anomaly alarms are specified for the self-hosted relay cluster.
- **Concrete Remediation:**
  1. Add strict relay-side cost-DoS caps to `ADR-007`:
     - **Max concurrent connections per identity fingerprint:** `<= 5` (evict oldest idle socket on overflow).
     - **Max concurrent connections per source IP:** `<= 20` (configurable allow-list for corporate NATs).
     - **Strict `CLIENT_INACTIVITY_TIMEOUT` reaper** and per-connection write-buffer memory cap (`<= 256 KB`), dropping slow readers immediately.
  2. Route `Fill Executor <-> ap-relay` traffic over **private VPC internal endpoints with AZ-local preference** (never via public NAT Gateways), reserving public internet egress strictly for `UserClient <-> ap-relay`.
  3. Configure automated cloud **Budget Alerts** (50%, 80%, 100% of monthly forecast) and egress-rate anomaly alerts (`> 2×` 7-day rolling baseline) routed to the FinOps owner and on-call channel.
- **Best-Practice Mapping (`references/cost-optimization.md`):**
  - *Key Practice Area — Expenditure and usage awareness* (implement cost controls and spending limits)
  - *Key Practice Area — Cost-effective resources* (plan for data transfer charges — small architectural changes drastically reduce egress costs)
  - *Key Practice Area — Manage demand and supply* (throttling to protect against abuse and smooth demand)

---

#### WA-COST-05: Unpartitioned PostgreSQL Tables and Unautomated Storage Lifecycle for Audit & Grant Retention
- **Risk Rating:** Medium
- **Effort:** Medium (days/weeks)
- **Affected Docs:** `docs/spec/07-architecture.md` (§7.2 Data model), `docs/spec/04-requirements.md` (`FR-20`)
- **Gap Description:**  
  `07-architecture.md` §7.2 states *"Retention: audit 90 days; grants metadata 30 days; connection rows deleted within 24 h of disconnect (tombstone row with ids only, 30 days, for audit joins)."* However:
  1. Both `credential_audit` (`bigserial PRIMARY KEY`) and `credential_grant` are defined as **unpartitioned** tables. Performing bulk `DELETE` operations on unpartitioned append-heavy tables causes heavy WAL generation, autovacuum IOPS spikes, dead-tuple bloat, and inflated disk/backup storage costs.
  2. `credential_audit` has **no index on `(user_id, at)` or `(at)`**, meaning both the Settings UI audit view (`FR-13`) and retention cleanup would trigger costly sequential table scans.
  3. No automated purge scheduler (e.g., `pg_partman`, scheduled cron job, or DB TTL policy) is specified for the 90-day audit, 30-day grant, 24 h disconnect, or 30-day tombstone lifecycle.
- **Concrete Remediation:**
  1. Convert `credential_audit` and `credential_grant` to **native PostgreSQL time-based range partitions** (`PARTITION BY RANGE (at)` / `PARTITION BY RANGE (requested_at)`, weekly or monthly partitions, including the partition key in the primary key).
  2. Automate retention via **`pg_partman` (or scheduled partition-drop job)**: dropping an expired partition (`DROP TABLE`) is an instant metadata operation with near-zero WAL, zero vacuum bloat, and immediate storage reclamation.
  3. Add composite index `CREATE INDEX ON credential_audit (user_id, at DESC)` for efficient Settings UI pagination without full scans.
  4. Implement a lightweight daily reaper job to purge `disconnected` `provider_connection` rows (> 24 h) and tombstones (> 30 d), verifying storage reclamation in monthly FinOps reviews.
- **Best-Practice Mapping (`references/cost-optimization.md`):**
  - *Key Practice Area — Expenditure and usage awareness* (track resources through their lifecycle; decommission unused resources)
  - *Key Practice Area — Optimise over time* (automate expensive manual operations)

---

#### WA-COST-06: Marketplace Free-Distribution Economics & Zero-Direct-Revenue Cost-Ceiling Governance
- **Risk Rating:** Medium
- **Effort:** Low (hours/days)
- **Affected Docs:** `docs/analysis/grokbot-platform-integration-analysis.md` (§1, §3.4, §4), `docs/spec/03-prd.md` (`G3`), `docs/spec/04-requirements.md` (`NFR-10`)
- **Gap Description:**  
  Two platform economic constraints create unaddressed financial exposure:
  1. **Track 1 (First-Party Native Provider):** `G3` / `NFR-10` guarantees compatibility with Free Bitwarden accounts with no paid plan requirement, meaning SpaceXSI absorbs 100% of `ap-relay`, `Fill Executor`, KMS, DB, and on-call costs inside Grok Bot's base subscription margin. Without an explicit cost-ceiling gate before scaling from Beta (500–1k) to GA (10k+/region), growth in free-tier users could create unbudgeted infrastructure drag.
  2. **Track 2 (Optional Public Companion Plugin by `salir-se`):** `grokbot-platform-integration-analysis.md` §3.4 confirms that Grok Bot Marketplace **strictly enforces free distribution only** (and permissive OSS licenses only). If `salir-se` publishes a hosted Streamable HTTP MCP companion server on the Marketplace, there is no revenue path to fund always-on server hosting, creating an unbounded hosting-cost liability if adoption grows.
- **Concrete Remediation:**
  1. **For Track 1 (SpaceXSI):** Formalize Bitwarden integration as a **retention/differentiation cost center** (unlocking EU/self-hosted/shared-vault users that 1Password for Agents cannot serve per `grokbot-platform-integration-analysis.md` §2) with a hard Gate 2 budget cap (`<= $0.10/active-connection/month` at GA) and automatic kill-switch/rate-limit protection if abuse spikes spend.
  2. **For Track 2 (`salir-se` Companion Plugin, if pursued):** Mandate a **scale-to-zero serverless architecture** (e.g., Cloudflare Workers / AWS Lambda / Cloud Run with zero min-instances) + strict per-user daily invocation quotas, OR ship a **BYO-endpoint / self-hosted Docker template** so the community maintainer never absorbs unbounded always-on hosting costs.
- **Best-Practice Mapping (`references/cost-optimization.md`):**
  - *Design Principle 1 — Implement Cloud Financial Management* (partnership between finance/product and engineering; budgets and forecasts)
  - *Design Principle 4 — Stop spending on undifferentiated heavy lifting* (use managed/serverless services)
  - *Design Pattern — Serverless* (pay per invocation eliminates idle resource costs)

---

## 4. Sustainability Pillar Review

### Existing Strengths
- **Rust Native Compute (`03-mvp-slicing-roadmap-and-decisions.md` `D-Q3`, `ADR-007`):** Choosing Rust for both `Fill Executor` and `ap-relay` eliminates garbage-collection CPU overhead and minimizes per-connection memory, directly advancing the *sustainability–performance virtuous cycle*.
- **Zero-Vault-Polling Architecture (`A-4`):** Grok Bot never contacts Bitwarden vault servers or syncs encrypted vault blobs; only the single approved credential transits the network on demand.
- **Strict Data Minimization (`INV-1`, `ADR-003`):** Discarding `notes` immediately, erasing `psk_enc` post-handshake, and forbidding storage of credential values, usernames, or item titles keeps database records compact and avoids unnecessary storage energy.
- **Regional Residency Foundation (`NFR-12`, `FR-22`):** Supporting regional `relay_url` configuration already provides the architectural hook needed for low-hop, carbon-aware regional placement.

---

### Detailed Sustainability Findings

#### WA-SUS-01: Always-On 45 s WebSocket Keepalives Causing Idle Fleet & Downstream Client Energy Waste
- **Risk Rating:** High
- **Effort:** Medium (days/weeks)
- **Affected Docs:** `docs/spec/04-requirements.md` (`NFR-5`, `FR-2`), `docs/adr/0007-self-hosted-hardened-ap-relay-with-presence.md`, `docs/spec/07-architecture.md` (§7.4.1)
- **Gap Description:**  
  `NFR-5` mandates a WebSocket keepalive every **45 seconds** (to stay under stock `ap-relay`'s `CLIENT_INACTIVITY_TIMEOUT = 120 s`) for **every connected pairing, 24/7**. At 10,000 connections per region:
  - Both legs (`Fill Executor <-> ap-relay` and `UserClient <-> ap-relay`) generate **~444 wakeups/second** (**~38.4 million keepalive frames/day/region**) even when >95% of users have no active Grok Bot conversation or login request.
  - **Server-side waste:** `Fill Executor` maintains 10,000 persistent TLS/WebSocket sessions and Noise states in RAM 24/7 solely to know if a peer is online.
  - **Downstream client energy waste:** Because `UserClient` (`aac listen` on laptops today, and future mobile/desktop apps per `#166`) must send/receive a ping every 45 s, it prevents laptop NICs and mobile cellular/Wi-Fi radios from entering low-power sleep states (radio tail-energy drain), degrading battery life and increasing end-user energy consumption.
- **Concrete Remediation:**
  1. **Decouple Executor WebSocket Lifecycle from Idle Users (On-Demand Wakeup):** Instead of holding 10k always-on `Fill Executor <-> ap-relay` WebSockets 24/7, have `Fill Executor` open/maintain its relay WebSocket **only when the user has an active Grok Bot session/routine** (closing cleanly after e.g. 15 minutes of inactivity, while keeping `noise_state_enc` persisted). For `GetCredentialProviderStatus` (`NFR-3`), `BitwardenProvider` queries `ap-relay`'s lightweight internal HTTP/gRPC `PeerStatus(fingerprint)` cache directly — preserving `<= 300 ms` cached status with **>80% fewer active Executor sockets**.
  2. **Adaptive Keepalive & Raised Idle Timeout on Self-Hosted `ap-relay` (`ADR-007`):** Because SpaceXSI operates its own `ap-relay`, increase `CLIENT_INACTIVITY_TIMEOUT` from `120 s` to `300–600 s` and allow adaptive keepalive intervals: `45 s` during active login/routine sessions, backing off to `180–240 s` during idle periods (reducing keepalive traffic and client radio wakeups by **75–80%**).
  3. **Propose Push/Wakeup for Protocol v1 (`#166`):** When contributing to `bitwarden/agent-access` v1, advocate for OS push notifications (APNs/FCM) to wake mobile UserClients on demand rather than requiring persistent background WebSockets.
- **Best-Practice Mapping (`references/sustainability.md`):**
  - *Design Principle 3 — Maximise utilisation* (reduce idle resources and processing)
  - *Design Principle 6 — Reduce downstream impact* (reduce energy required for customers' devices)
  - *Key Practice Area — Alignment to demand* (identify periods of low/no utilization and scale down)

---

#### WA-SUS-02: Unspecified ARM64 Compute Target & Missing Utilization Density Targets for Rust Services
- **Risk Rating:** Medium
- **Effort:** Low (hours/days)
- **Affected Docs:** `docs/adr/0007-self-hosted-hardened-ap-relay-with-presence.md`, `docs/spec/04-requirements.md` (`NFR-7`, `NFR-10`), `docs/archive/brainstorming/03-mvp-slicing-roadmap-and-decisions.md` (`D-Q3`)
- **Gap Description:**  
  Although both `ap-relay` and `Fill Executor` are written in Rust (which compiles cleanly to `aarch64`), neither `ADR-007` nor `07-architecture.md` specifies **ARM64 energy-efficient compute** (AWS Graviton, Azure Ampere, GCP Tau/C3A). Defaulting to x86_64 instances wastes ~40–60% more energy per unit of network/crypto work and costs ~20% more. Furthermore, no **host utilization density target** is defined; running over-provisioned nodes at 15–20% CPU utilization incurs disproportionate baseline server power consumption compared to consolidated right-sized nodes running at 55–70% utilization.
- **Concrete Remediation:**
  1. Standardize CI/CD builds for `ap-relay` and `Fill Executor` on **`linux/arm64`** (`aarch64-unknown-linux-musl` or minimal distroless `glibc` images) and mandate ARM64 compute families (e.g., AWS Graviton `c7g`/`t4g`, Azure Ampere `Dpsv5`, or GCP `C3A`/`Tau`) in IaC.
  2. Set explicit efficiency & density benchmarks during Phase 1 load testing:
     - `ap-relay` memory footprint: `<= 50 KiB` per active WebSocket connection (500 MiB total RAM for 10k connections).
     - Target steady-state CPU utilization band: **55%–70%** (autoscale-out at >70%, scale-in at <35% sustained for 10 min) to avoid low-utilization host sprawl while preserving latency SLOs (`NFR-1` <= 2 s).
  3. Enable Rust LTO (`lto = "thin"`) and hardware crypto acceleration (`aes`/`pmull` on ARMv8) in release profiles to minimize CPU cycles per Noise XChaCha20-Poly1305 / Ed25519 operation.
- **Best-Practice Mapping (`references/sustainability.md`):**
  - *Design Principle 3 — Maximise utilisation* (one host at 60% is more efficient than two at 30%)
  - *Design Principle 4 — Anticipate and adopt efficient offerings*
  - *Key Practice Area — Hardware and services* (adopt ARM-based instances: Graviton, Ampere, Tau)

---

#### WA-SUS-03: Unbounded Telemetry Cardinality, Polling Churn, and Backup/Storage Data Hygiene
- **Risk Rating:** Medium
- **Effort:** Low (hours/days)
- **Affected Docs:** `docs/spec/04-requirements.md` (`NFR-9`), `docs/adr/0003-kms-envelope-encryption-pairing-session-keys.md`, `docs/adr/0007-self-hosted-hardened-ap-relay-with-presence.md`
- **Gap Description:**  
  Three data-and-telemetry hygiene gaps introduce silent compute and storage waste:
  1. **`PeerStatus` Polling Churn (`ADR-007`):** `ADR-007` defines a request-response `PeerStatus(fingerprint)` frame but does not prohibit periodic polling from `Fill Executor`. Polling `PeerStatus` every 30–60 s across 10k connections adds millions of unnecessary frames/day on top of WebSocket keepalives.
  2. **Observability Cardinality & Retention (`NFR-9`):** Prometheus metrics and structured logs have no defined retention TTL or label-cardinality guardrails. Attaching unbounded IDs (`connection_id`, `conversation_id`, `user_id`) as Prometheus labels explodes time-series storage and RAM; retaining verbose debug logs indefinitely wastes storage energy.
  3. **Backup Bloat & Unresolved Retention (`ADR-003`):** `ADR-003` defers backup retention/exclusion policy. Retaining full long-term snapshots of high-churn `credential_grant` metadata and disconnected `provider_connection` rows duplicates ephemeral data across backup tiers unnecessarily.
- **Concrete Remediation:**
  1. Make `ap-relay` presence **event-driven / push-based** (`PeerStatusChanged { fingerprint, online }` emitted only on connect/disconnect transitions) or **strictly on-demand** when `GetCredentialProviderStatus` misses a short TTL cache — zero periodic `PeerStatus` polling.
  2. Add explicit observability hygiene rules to `NFR-9`:
     - Restrict Prometheus labels strictly to low-cardinality enums (`provider`, `state`, `outcome`, `error_code`, `region`); prohibit `user_id`, `connection_id`, `entry_id`, or `conversation_id` in metric labels (keep those in structured logs/traces only).
     - Set tiered log/metric retention: hot structured logs 14–30 days, compressed cold/archival only if required for compliance; Prometheus high-res metrics 15 days.
  3. Exclude ephemeral/short-lived tables (`credential_grant` or staging/tombstone tables) from long-term archival backups where compliance permits, and align database backup retention with the 90-day `credential_audit` ceiling (`FR-20`).
- **Best-Practice Mapping (`references/sustainability.md`):**
  - *Key Practice Area — Data management* (classify data, automate lifecycle policies, only back up data with business value or compliance requirements, minimise data movement)
  - *Key Practice Area — Software and architecture* (choose data access patterns that minimise resource usage)

---

#### WA-SUS-04: Cross-Region Traffic Mismatch & Absence of Carbon-Aware Regional Relay Placement
- **Risk Rating:** Medium
- **Effort:** Medium (days/weeks)
- **Affected Docs:** `docs/spec/04-requirements.md` (`NFR-12`, `FR-22`), `docs/adr/0007-self-hosted-hardened-ap-relay-with-presence.md`, `docs/analysis/grokbot-platform-integration-analysis.md` (§2, §3.1)
- **Gap Description:**  
  1. **Cross-Oceanic Network Hops:** `grokbot-platform-integration-analysis.md` §3.1 reveals that user Firecracker microVMs are currently **US-hosted**, while Bitwarden's primary competitive advantage (§2) is serving **EU cloud (`bitwarden.eu`) and global self-hosted users**. If `ap-relay` is deployed in EU while `Fill Executor` runs in US (or vice versa), every keepalive and Noise payload traverses trans-Atlantic links, increasing both latency and network-infrastructure energy consumption.
  2. **No Carbon-Intensity Region Criteria:** `NFR-12` and `ADR-007` mention regional deployment solely for data residency, with no consideration of regional grid **carbon intensity** (carbon-free energy percentage, CFE %) when choosing which cloud regions host `ap-relay` and `Fill Executor` clusters.
- **Concrete Remediation:**
  1. **Co-locate `ap-relay` and `Fill Executor` per Grok Bot region** so the high-frequency internal control leg stays local, and assign users to the nearest low-carbon regional pair as Grok Bot expands beyond US-only microVMs (for Beta while microVMs are US-only, deploy the initial `ap-relay` + `Fill Executor` pair in a **low-carbon US region** such as `us-west-2` / Oregon or `us-central1` / Iowa where hydro/wind CFE % is high, rather than carbon-heavy default regions).
  2. When launching EU regional infrastructure (`NFR-12`), prioritize low-carbon EU regions (e.g., `eu-north-1` / Stockholm, `europe-west1` / Belgium, or `francecentral`) using cloud provider sustainability data (`GCP Carbon-free energy %`, `AWS Customer Carbon Footprint Tool`, `Azure Emissions Impact Dashboard`).
  3. Document region-selection carbon criteria in `ADR-007` alongside latency and residency requirements.
- **Best-Practice Mapping (`references/sustainability.md`):**
  - *Key Practice Area — Region selection* (consider carbon intensity of energy grid powering each region)
  - *Key Practice Area — Alignment to demand* (optimise geographic placement to reduce network distance for users)
  - *Key Practice Area — Data management* (minimise data movement across networks)

---

#### WA-SUS-05: Missing Sustainability KPIs and Pre-Production / Soak-Test Environment Efficiency Controls
- **Risk Rating:** Low
- **Effort:** Low (hours/days)
- **Affected Docs:** `docs/spec/03-prd.md` (§3.6), `docs/archive/brainstorming/03-mvp-slicing-roadmap-and-decisions.md` (Phase 1 / Gate 1)
- **Gap Description:**  
  1. No sustainability proxy KPIs are tracked alongside operational metrics, making it impossible to verify whether scaling from 1k to 10k connections reduces **impact intensity per fill** rather than scaling emissions linearly.
  2. Gate 1 requires continuous `login-lab` + Fake UserClient CI runs and a **24-hour rekey soak test**, yet no policy mandates ephemeral test teardown, Spot/Preemptible runners, or hibernation of pre-production `ap-relay` / `Fill Executor` environments outside working hours.
- **Concrete Remediation:**
  1. Track two lightweight **sustainability proxy KPIs** in the Grafana/FinOps dashboard (derived directly from existing Prometheus + cloud billing/carbon APIs):
     - **Compute intensity:** `vCPU-milliseconds per completed login fill` (target downward trend across releases).
     - **Network intensity:** `KiB transferred per active connection-day` (tracks keepalive and fan-out efficiency).
  2. Configure pre-production environments (`dev`, `staging`, `login-lab`) to:
     - Run on **Spot/Preemptible ARM64** instances.
     - Automatically **scale to zero / hibernate** outside active engineering hours and tear down ephemeral soak-test stacks immediately after the 24 h rekey test completes.
  3. Review provider carbon-footprint reports (`AWS CCFT` / `GCP Carbon Footprint` / `Azure Emissions Dashboard`) during annual Well-Architected reviews.
- **Best-Practice Mapping (`references/sustainability.md`):**
  - *Design Principle 1 — Understand your impact* (establish KPIs per unit of work)
  - *Design Principle 2 — Establish sustainability goals* (scaling reduces impact intensity, not linear increase)
  - *Key Practice Area — Process and culture* (schedule pre-production availability, hibernation, Spot/preemptible instances)

---

## 5. Cross-Pillar Trade-Off Analysis

Per the Well-Architected priority hierarchy (**Safety → Security → Reliability → Compliance → Cost → Performance → Sustainability**), the following intentional trade-offs are **validated and preserved** — cost or sustainability optimizations MUST NOT weaken them:

| Trade-Off | Decision | Rationale |
|-----------|----------|-----------|
| **Security vs. Cost (`ADR-008`, `ADR-002`)** | **Favor Security** | Running an isolated Fill Executor and host-only CDP control-plane broker costs more compute and engineering effort than an in-container agent script, but is a non-negotiable security boundary (`INV-2`, `T-SEC-05b`). |
| **Security vs. Cost/Performance (`ADR-003`)** | **Favor Security** | Per-connection KMS envelope encryption and post-handshake PSK deletion add KMS setup and manual re-pairing on desync (`G-11`), but strictly bound database compromise blast radius. Mitigated economically via regional CMK + RAM-cached DEKs (`WA-COST-02`). |
| **Reliability vs. Cost/Sustainability (`ADR-007`)** | **Balanced** | Running a minimum 2-instance multi-AZ HA pair for `ap-relay` and `Fill Executor` during Beta (~500 conn) lowers utilization slightly vs. a single node, which is acceptable to eliminate SPOF (`R-5`). Right-sizing to small ARM64 instances (`WA-COST-03`, `WA-SUS-02`) keeps the HA floor under ~\$130/mo. |
| **Latency vs. Sustainability (`WA-SUS-01`)** | **Balanced** | Moving `Fill Executor <-> ap-relay` to on-demand WebSocket wakeup adds ~100–250 ms TLS/Ed25519 reconnect overhead on the first login of a new session, which sits well inside the `NFR-1` (2 s) and `NFR-2` (4 s) budgets while eliminating >80% of idle fleet socket energy. |

---

## 6. Prioritized Remediation Roadmap

Aligned with the execution gates in `docs/archive/brainstorming/03-mvp-slicing-roadmap-and-decisions.md`:

### Gate 0 / Pre-Phase 1 (Immediate Design Locks — 1–2 Days)
1. **`WA-COST-03` (`D-Q3`):** Lock Fill Executor topology to a **pooled, isolated multi-tenant service** (not always-on per-box sidecars) and confirm Beta sizing (500–1k conn, 2× small ARM64 HA).
2. **`WA-COST-01` & `WA-COST-06`:** Add unit-economics KPIs (`<= $0.25/conn/mo` Beta, `<= $0.10/conn/mo` GA) to `03-prd.md` §3.6 and Gate 2 criteria; define mandatory IaC cost-allocation tags and FinOps owner.
3. **`WA-SUS-04`:** Select a low-carbon US region for Beta `ap-relay` + `Fill Executor` co-location (matching US-hosted microVMs).

### Phase 1 (Core Pipe & Infrastructure Build — Before Gate 1)
4. **`WA-COST-02`:** Implement **1 regional KMS CMK + per-connection DEK** with zeroized in-memory DEK caching across 24 h Noise rekeys and staggered cold-start decryption.
5. **`WA-COST-04`:** Add `max_connections_per_fingerprint <= 5`, per-IP caps, slow-reader write-buffer caps, private VPC AZ-local Executor-to-Relay routing, and cloud budget/egress anomaly alerts to `ADR-007`.
6. **`WA-COST-05`:** Implement PostgreSQL time-based range partitioning (`credential_audit`, `credential_grant`), `(user_id, at DESC)` index, and automated partition-drop + disconnect/tombstone reaper jobs.
7. **`WA-SUS-02` & `WA-SUS-03`:** Target `linux/arm64` (Graviton/Ampere/Tau) for `ap-relay` and `Fill Executor`; enforce low-cardinality Prometheus label allow-list, log retention TTLs, and push/on-demand `PeerStatus` (no polling).
8. **`WA-SUS-05`:** Run `login-lab` and 24 h soak tests on ephemeral Spot/Preemptible ARM64 runners with automatic teardown.

### Phase 2 / P2 (Post-Beta Expansion & GA Scaling — Before 10k/Region)
9. **`WA-SUS-01`:** Implement on-demand `Fill Executor <-> ap-relay` WebSocket wakeup (with HTTP/gRPC `PeerStatus` cache for `GetCredentialProviderStatus`) and adaptive idle keepalives (`300–600 s` `CLIENT_INACTIVITY_TIMEOUT` on self-hosted `ap-relay`).
10. **`WA-COST-03` & `WA-SUS-04`:** Purchase 1-year Savings Plans / Committed Use Discounts for steady-state GA base capacity; deploy low-carbon EU regional `ap-relay` + `Fill Executor` pair when EU microVMs launch.
11. **`WA-COST-06`:** If a Track 2 public Marketplace companion plugin is built by `salir-se`, enforce scale-to-zero serverless hosting + strict per-user quotas or BYO-endpoint deployment.
