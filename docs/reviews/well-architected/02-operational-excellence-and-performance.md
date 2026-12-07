# Well-Architected Review: Operational Excellence & Performance Efficiency

**Project:** `grokbot-bitwarden` (Native Bitwarden Credential-Provider Integration for Grok Bot)  
**Review Date:** 2026-12-02  
**Pillars Covered:** Operational Excellence, Performance Efficiency  
**Framework Baseline:** Cloud-Agnostic Well-Architected Framework mapped to **Cloudflare-First Production Infrastructure (`ADR-013`)** + **Bun/TypeScript Monorepo (`ADR-010`)**  
**Reviewed Artifacts:**
- `docs/spec/04-requirements.md`, `06-tool-contracts.md`, `07-architecture.md`, `09-test-plan.md`, `11-gap-analysis-and-research.md`
- `docs/adr/README.md`, `0002`, `0007`, `0009`, `0010`, `0012`, `0013`, `0014`
- `docs/architecture/database-migrations.md`, `docs/architecture/hosting-map.md`
- `docs/analysis/grokbot-platform-integration-analysis.md`
- `docs/archive/brainstorming/03-mvp-slicing-roadmap-and-decisions.md`

> [!NOTE]
> **Cloudflare-First Adoption (`ADR-013`):** Where detailed gap sections below reference historical v2 Rust/PostgreSQL/Redis/Prometheus examples, the **adopted implementation baseline** uses:
> - **IaC & Builds (`WA-OPS-01`):** `wrangler.toml` + Cloudflare Terraform Provider + Bun (`bun install --frozen-lockfile`, `bun fmt`, `bun check`, `bun test`, `bun audit`, `scripts/check-licenses.ts`, `scripts/check-sops-secrets.ts`) via `mise` and GitHub Actions (`ADR-010`, `ADR-012`).
> - **Observability & Alerting (`WA-OPS-02`, `WA-OPS-03`):** **Cloudflare Workers Observability + Tail Workers + Logpush** exporting OTLP with `SEC-1` allow-list scrubbing to Axiom/Grafana; zero self-hosted Prometheus/OTel Collector ops.
> - **Relay & DB Performance (`WA-PERF-02`, `WA-PERF-03`):** **Cloudflare Workers + Durable Objects (WebSocket Hibernation)** sharded per peer fingerprint (replacing multi-AZ `ap-relay` + Redis pub/sub), **Cloudflare KV** for `< 10 ms` `GetCredentialProviderStatus` reads (`NFR-3`), and **Cloudflare D1 (SQLite)** composite indexes + **Cloudflare Cron Trigger** batched retention purges (replacing `pg_partman`).
> - **Host-Side Fill Executor (`WA-PERF-04`):** Remains a pooled Bun daemon on the Firecracker host (`ADR-008`) for `0 ms` local Unix-socket CDP.

---

## 1. Executive Summary

The `grokbot-bitwarden` specification demonstrates strong foundational engineering around security invariants (`INV-1..10`), 1Password backward compatibility (`ADR-009`), and pragmatic MVP slicing (`03-mvp-slicing-roadmap-and-decisions.md`). However, reviewing the architecture against the **Operational Excellence** and **Performance Efficiency** pillars reveals **14 concrete architectural and operational gaps** (**8 High-risk**, **6 Medium-risk**).

Because the project elevates a **self-hosted, forked `ap-relay`** (`ADR-007`) and a **privileged, memory-only Rust Fill Executor** (`ADR-002`) into the MVP critical path, operational readiness and tail-latency engineering are no longer optional polish—they directly determine whether the integration can survive production traffic without silent hangs, thundering-herd outages, or database contention.

### Pillar Scorecard

| Pillar | High Risk | Medium Risk | Low Risk | Readiness Assessment |
|--------|-----------|-------------|----------|----------------------|
| **Operational Excellence** | 4 | 3 | 0 | **Not Ready for Beta** — Missing IaC/build reproducibility, OTel correlation schema, SLO burn-rate alerts, and incident runbooks for newly owned `ap-relay` & Fill Executor. |
| **Performance Efficiency** | 4 | 3 | 0 | **Not Ready for Scale** — Unallocated latency budgets (5 s SPA wait vs. 4 s p95 fill), single-node `ap-relay` bottleneck, missing hot-path DB indexes & audit partitioning, and 100-conn test ceiling. |
| **Total** | **8** | **6** | **0** | **Action Required:** Resolve 6 High-risk items before Phase 1 exit (Gate 1); resolve remaining 2 High-risk scale items before GA (> 1k connections). |

### Critical User Flows Under Review

Per the Well-Architected Framework (*"Define reliability, performance, and cost targets per user flow, not as generic system-wide numbers"*), this review anchors on four critical flows:

1. **Flow F1 — Cached Status & Routing (`GetCredentialProviderStatus`):** Hot-path call on every login encounter; target **p95 <= 300 ms** (`NFR-3`), zero network round-trip to `UserClient` (`FR-2`).
2. **Flow F2 — Pairing & Disconnect (`RequestBitwardenConnect` / Settings Disconnect):** Interactive PSK Noise `NNpsk2` handshake + KMS envelope persistence (`ADR-003`); disconnect & zeroization target **<= 5 s** (`FR-13`).
3. **Flow F3 — Request & Approval Delivery (`RequestBitwardenLogins` -> `UserClient` -> Fill Executor):** Asynchronous E2E encrypted request/response over `ap-relay`; target **Approval -> Executor p95 <= 2 s** (`NFR-1`), independent timeout **180 s** (`NFR-4`).
4. **Flow F4 — Browser Form Fill (`FillCredential`):** Isolated Rust Fill Executor -> host-side CDP -> box browser form submission; target **p95 <= 4 s**, hard timeout **15 s** (`NFR-2`).

---

## 2. Operational Excellence Pillar Review

### 2.1 Findings Summary Matrix

| ID | Risk | Effort | Title | Best-Practice Mapping | Target Phase |
|----|------|--------|-------|-----------------------|--------------|
| **WA-OPS-01** | **High** | Medium | Missing IaC, Reproducible Build Pipeline, and Fork-Drift Governance for `ap-relay` & Fill Executor | OE Principle 3 (*Automate safely*), Prepare (*IaC, CI/CD, patch management*), Universal #4 | Phase 1 (Gate 1) |
| **WA-OPS-02** | **High** | Medium | Incomplete OpenTelemetry Correlation & Redaction-Safe Telemetry Schema Enforcement | OE Principle 2 (*Observability for actionable insights*), Prepare (*Distributed tracing*) | Phase 1 (Gate 1) |
| **WA-OPS-03** | **High** | Low | Absence of Multi-Window SLO Burn-Rate Alerting & Alert-to-Runbook Mapping | OE Principle 2 (*Alert on meaningful conditions*), OE Principle 9 (*Operational readiness*), Operate | Phase 1 (Gate 1) |
| **WA-OPS-04** | **High** | Medium | Missing Incident Runbooks & Playbooks (Relay Outage, Noise Desync Storm, Canary Leak, Kill Switch, KMS) | OE Principle 5 (*Refine ops procedures*), Operate (*Incident management & escalation*) | Phase 1 (Gate 1) |
| **WA-OPS-05** | **Medium** | Low | Incomplete Feature-Flag Governance, Automated Rollback Triggers & WebSocket Drain Procedures | OE Principle 4 (*Frequent, small, reversible changes*), Pattern (*Canary / Blue-Green*) | Phase 1 / Phase 2 |
| **WA-OPS-06** | **Medium** | Medium | Missing Operational Readiness Review (ORR) Gate, Game Days & Post-Incident Feedback Loop | OE Principle 6 (*Anticipate failure*), OE Principle 7 (*Learn from events*), Prepare (*ORR*) | Phase 2 (Gate 2) |
| **WA-OPS-07** | **Medium** | Low | Undefined Component Ownership, On-Call Escalation & Upstream CVE/Patch SLA (`agent-access`) | OE Principle 1 (*Organise teams*), Organisation (*Identified owner, risk registry*) | Phase 0 / Phase 1 |

---

### 2.2 Detailed Findings — Operational Excellence

#### WA-OPS-01: Missing IaC, Reproducible Build Pipeline, and Fork-Drift Governance for `ap-relay` & Fill Executor
- **Risk:** High | **Effort:** Medium
- **Affected Specs/ADRs:** `04-requirements.md` (`SEC-15`, `NFR-12`), `09-test-plan.md` (`T-SEC-12`), `ADR-007`
- **Best-Practice Mapping:** `operational-excellence.md` — Principle 3 (*Automate safely: Define workload and operations as code*), Prepare (*Use version control, configuration management, CI/CD, multiple environments, patch management*).
- **Gap Analysis:**
  - `ADR-007` promotes a **SpaceXAI-operated, forked Apache-2.0 `ap-relay`** to baseline MVP infrastructure, and `ADR-002` introduces a privileged **Rust Fill Executor** handling transient plaintext credentials and KMS keys.
  - While `SEC-15` requires the Agent Access SDK to be pinned by commit/hash and built reproducibly, the design pack specifies **no Infrastructure-as-Code (IaC)** for regional `ap-relay` clusters, TLS 1.3 ingress, KMS key policies, PostgreSQL schema migrations, or isolated Fill Executor namespaces/cgroups.
  - There is no defined build-reproducibility mechanism (e.g., locked `Cargo.lock`, pinned Rust toolchain, `--locked`, SLSA provenance / container image digest pinning, CycloneDX/SPDX SBOM generation in CI) and no policy for rebasing `ap-relay` extensions (`PeerStatus`, `DeliveryFailed`, rate limiting) against upstream `bitwarden/agent-access` commits without introducing drift or license contamination (GPL/AGPL from `bitwarden/clients` is strictly banned per `grokbot-platform-integration-analysis.md` §4.3).
- **Concrete Remediation:**
  1. **Define all workload infrastructure as IaC** (Terraform/OpenTofu + Helm/Kustomize) across `dev`, `staging`, and `prod` (per region for `NFR-12`), including KMS CMKs with least-privilege IAM policies restricting decrypt exclusively to the Fill Executor workload identity, PostgreSQL additive migration jobs, and `ap-relay` TLS 1.3 + NetworkPolicy manifests.
  2. **Enforce deterministic Rust builds in CI:** Pin `rust-toolchain.toml`, require `cargo build --release --locked --offline` against a vendored or checksum-verified registry, emit an SBOM (`cargo auditable` + `syft`), enforce `cargo deny` (blocking GPL/AGPL/LGPL crates and unpatched advisories), and sign container images (Cosign/SLSA Level 2+).
  3. **Maintain `ap-relay` extensions as an isolated patchset/crate** (wrapping upstream `ap-relay` as a pinned git submodule or Cargo dependency by exact SHA) so upstream rebases are mechanical and auditable in CI.

---

#### WA-OPS-02: Incomplete OpenTelemetry Correlation & Redaction-Safe Telemetry Schema Enforcement
- **Risk:** High | **Effort:** Medium
- **Affected Specs/ADRs:** `04-requirements.md` (`FR-20`, `NFR-9`, `SEC-1`), `07-architecture.md` (`§7.2`, `§7.6`), `grokbot-platform-integration-analysis.md` (`§3.3`, `§4.5`)
- **Best-Practice Mapping:** `operational-excellence.md` — Principle 2 (*Implement observability for actionable insights: Correlate telemetry for end-to-end insights*), Prepare (*Implement application, user experience, and dependency telemetry; distributed tracing*).
- **Gap Analysis:**
  - `grokbot-platform-integration-analysis.md` §3.3 & §4.5 explicitly identify Grok Bot's platform correlation attributes (`gen_ai.conversation.id` [64-char] and `gen_ai.tool.call.id`), and Grok Bot's tool telemetry tracks server execution latency (`cursor.grok_bot.mcp.server_duration_ms` / keychain tool duration). However, `07-architecture.md` §7.2 (`credential_audit`) and `NFR-9` do **not** wire these OpenTelemetry semantic attributes across the `Tool Service -> BitwardenProvider -> Fill Executor -> ap-relay` boundary.
  - Specifically: (a) `credential_audit` lacks `gen_ai_tool_call_id` and `trace_id`, breaking correlation between user-facing audit rows and distributed traces; (b) `NFR-9` mandates *"allow-listed fields only"* for structured logs, but does not define an **OTel Collector / SDK redaction processor** or compile-time typed log schema to guarantee `SEC-1`/`INV-1` cannot be violated by an accidental `tracing::debug!("{:?}", credential)` or HTTP URL path/userinfo (`https://user:pass@host`) leak; (c) no cardinality bounds are defined for Prometheus metric labels (putting `connection_id`, `entry_id`, or `website_host` on Prometheus counters will blow up time-series cardinality at 10k connections).
- **Concrete Remediation:**
  1. **Standardize W3C TraceContext + GenAI OTel Attributes** across `Tool Service`, `BitwardenProvider`, `Fill Executor`, and `ap-relay`:
     - Propagate `traceparent` on backend <-> executor RPCs and carry `gen_ai.conversation.id` and `gen_ai.tool.call.id` on all spans and audit rows (add `tool_call_id text NULL` and `trace_id text NULL` to `credential_audit`).
     - Emit standardized duration histograms: `cursor.grok_bot.mcp.server_duration_ms` (or `grokbot.keychain.tool_duration_ms` aligned with platform naming) tagged strictly with low-cardinality attributes: `{provider, tool, outcome, error_code}`.
  2. **Enforce Compile-Time & Collector-Level Redaction:**
     - In Rust (`Fill Executor`), wrap all secret structs in custom `SecretString` / `Zeroizing<Vec<u8>>` types implementing `Debug`/`Display` as `"[REDACTED]"` and forbidding `serde::Serialize` (making accidental serialization to logs or traces a compile-time error).
     - Deploy an OTel Collector `attributes`/`redaction` processor with a strict **allow-list** of span/log attributes (`provider`, `state`, `error_code`, `fields_filled`, `website_host` [host-only, no path/query/userinfo], `gen_ai.conversation.id`, `gen_ai.tool.call.id`, `request_id`, `entry_id`, `connection_id`) and regex scrubbing for `PskToken`, `RendezvousCode`, and `BW_SESSION` (`G-07`).
  3. **Enforce Metric Cardinality Limits:** Forbid `user_id`, `connection_id`, `entry_id`, `conversation_id`, and `website_host` as Prometheus metric labels; emit high-cardinality dimensions exclusively in traces and structured logs/audit rows.

---

#### WA-OPS-03: Absence of Multi-Window SLO Burn-Rate Alerting & Alert-to-Runbook Mapping
- **Risk:** High | **Effort:** Low
- **Affected Specs/ADRs:** `04-requirements.md` (`NFR-1..5`, `NFR-9`), `09-test-plan.md` (`§9.8`), `ADR-007`
- **Best-Practice Mapping:** `operational-excellence.md` — Principle 2 (*Alert on meaningful operational conditions, not noise*), Principle 9 (*Define SLOs*), Operate (*Create actionable alerts — every alert should have a documented response*).
- **Gap Analysis:**
  - `09-test-plan.md` §9.8 lists generic alert topics (*"heartbeat loss rate, revoke rate, fill failure rate, executor memory"*) without numeric SLOs, error budgets, burn-rate windows, severity tiers, or paging criteria.
  - Raw rate alerts (e.g., *"fill failure rate > 5%"*) cause severe alert fatigue during low-volume Beta traffic (e.g., 1 failed fill out of 5 requests triggers a page) while missing slow-burning degradations (e.g., 2% steady relay drops exhausting a 99.9% monthly error budget).
  - Crucially, there is no **P0 security/canary alert** for `SEC-12` output-scrubber triggers or unexpected state-machine transitions (`§7.4.1`: *"any other transition is a bug and MUST raise an alert"*).
- **Concrete Remediation:**
  Define formal per-flow SLOs and **Google SRE multi-window, multi-burn-rate alerts** (each bound to a specific runbook URL):

| Flow / Signal | SLO Target (30-day) | Fast Burn (Page / P1) | Slow Burn (Ticket / P2) | Runbook |
|---------------|---------------------|-----------------------|-------------------------|---------|
| **F1: Status Latency & Availability** | 99.9% ok & <= 300 ms | 14.4x burn (5m & 1h) | 3x burn (6h & 24h) | `RB-STATUS-01` |
| **F3: Relay Delivery & Approval Path** | 99.5% non-infra-error & <= 2 s | 14.4x burn (5m & 1h) | 3x burn (6h & 24h) | `RB-RELAY-01` |
| **F4: Fill Execution Success** | >= 90% submitted on supported sites & <= 4 s p95 | 14.4x burn (15m & 2h, min 20 reqs) | 3x burn (6h & 24h) | `RB-FILL-01` |
| **Noise Desync / Revoke Spike** | < 0.5% connections/day `noise_desync` | > 1% active conns in 15m (min 5) | > 0.5% over 6h | `RB-DESYNC-01` |
| **SEC-12 Output Scrubber / Canary Hit** | **0 events** (hard invariant) | **>= 1 event in 1m (P0 Page + Auto-Kill evaluation)** | N/A | `RB-CANARY-01` |
| **Invalid State Transition (`§7.4.1`)** | **0 events** | >= 1 event in 5m (P1) | N/A | `RB-STATE-01` |

---

#### WA-OPS-04: Missing Incident Runbooks & Playbooks for Critical Failure Modes
- **Risk:** High | **Effort:** Medium
- **Affected Specs/ADRs:** `07-architecture.md` (`E-11`, `E-12`, `§7.4.1`), `09-test-plan.md` (`§9.8`, `§9.9`), `03-mvp-slicing-roadmap-and-decisions.md` (`§3 Rollback Playbook`)
- **Best-Practice Mapping:** `operational-excellence.md` — Principle 5 (*Use runbooks for standard procedures and playbooks for investigation*), Operate (*Event, incident, and problem management; customer communication plans*).
- **Gap Analysis:**
  - `09-test-plan.md` §9.8 checks off *"runbook, on-call alerts"* in Definition of Done, and `03-mvp-slicing-roadmap-and-decisions.md` sketches a 3-line rollback playbook, but **no executable runbooks exist** for the five highest-impact failure modes unique to this architecture:
    1. **Relay Outage (`ap-relay` regional failure):** How on-call verifies whether `ap-relay` or upstream `UserClient` is down, fails over DNS/NLB, and prevents a reconnect storm from tripping per-IP rate limits (`G-14`).
    2. **Noise Desync Storm (`E-11` / `G-11`):** Because `ADR-003` deletes `psk_enc` after pairing, a DB point-in-time rollback or executor state-persistence bug can trigger mass `Desynchronized -> revoked (noise_desync)` transitions, forcing every affected user to re-pair manually. On-call needs a playbook to halt rollout immediately before state corruption spreads, identify affected `connection_id`s, and send user comms.
    3. **Canary / `SEC-12` Secret-Leak Alert:** Exact P0 containment steps when the output scrubber triggers or a production canary detects a leak: immediate kill switch (`credential_provider_bitwarden = false`), log/trace quarantine, legal/security escalation (`legal@cursor.com` per platform rules), and forensic preservation **without** dumping Fill Executor RAM (`INV-10`).
    4. **Emergency Kill Switch Execution & Verification:** Exact CLI/flag command to flip `credential_provider_bitwarden = false`, verification query confirming Fill Executor in-memory grant count drops to `0` within 5 s (`FR-13`), and confirmation that `GetCredentialProviderStatus` routes to `onepassword`/`secure_form`.
    5. **KMS Outage / Cold-Start Degradation (`G-11`):** Distinguishing transient KMS errors (live connections survive via RAM cache) from cold-start failures (`INTERNAL`, `retryable: true`) and verifying connections are **not** erroneously transitioned to `revoked`.
- **Concrete Remediation:**
  Author version-controlled runbooks in `docs/runbooks/` (linked directly in Prometheus/Alertmanager annotations) covering all five scenarios above, with: (a) Triage queries (OTel/PromQL), (b) Decision tree (Pause vs. Kill vs. Failover), (c) Exact verified commands, (d) Customer communication templates (aligned with Bitwarden trademark rules `G-13`), and (e) Post-incident verification steps.

---

#### WA-OPS-05: Incomplete Feature-Flag Governance, Automated Rollback Triggers & WebSocket Drain Procedures
- **Risk:** Medium | **Effort:** Low
- **Affected Specs/ADRs:** `04-requirements.md` (`FR-1`, `NFR-5`), `09-test-plan.md` (`§9.8`, `§9.9`), `03-mvp-slicing-roadmap-and-decisions.md` (`§3`)
- **Best-Practice Mapping:** `operational-excellence.md` — Principle 4 (*Make frequent, small, reversible changes: canary, blue-green, progressive rollout, automatic rollback*), Pattern (*Blue-Green / Canary Deployment*).
- **Gap Analysis:**
  - `FR-1` defines a single boolean flag `credential_provider_bitwarden` (per-user + global kill switch), whereas `03-mvp-slicing-roadmap-and-decisions.md` §3 Rollback Option B requires **independently disabling `offer_connect:bitwarden` for new users while keeping existing Beta connections working**. A single boolean flag cannot express Option B cleanly!
  - `§9.8` specifies staged rollout (`owner -> 1% -> 10% -> 100%`) but defines **no automated canary analysis (ACA)** or automatic rollback webhook when `Gate 2` NO-GO thresholds are breached (e.g., `SEC-12` hit >= 1 or Fill p95 > 8 s).
  - Neither `ADR-007` (`ap-relay`) nor `ADR-002` (`Fill Executor`) specifies a **graceful WebSocket & in-flight grant drain procedure** during rolling deployments. Terminating a Fill Executor pod abruptly drops all active in-memory grants (`E-12 -> GRANT_GONE`), breaking active user logins during routine deploys.
- **Concrete Remediation:**
  1. **Split feature flags cleanly:**
     - `credential_provider_bitwarden_enabled` (global kill switch + cohort targeting; off = zeroize all grants immediately, reject all new requests).
     - `credential_provider_bitwarden_offer_connect` (controls new Connect card offers; allows Option B pause without disrupting existing paired users).
     - `credential_provider_bitwarden_totp_enabled` (gates P2/promoted TOTP fill independently).
  2. **Automate deployment rollback:** Wire Argo Rollouts / Flagger (or platform CD) to abort and roll back `Fill Executor` and `ap-relay` canary deploys automatically if 5xx error rate > 1%, `FillCredential` p95 > 4 s, or `noise_desync` count > 0 during a 15-minute canary bake.
  3. **Implement graceful drain (`SIGTERM`):**
     - On `Fill Executor` `SIGTERM`: stop accepting new `RequestBitwardenLogins`, drain active `pending`/`granted` entries up to a bounded grace window (e.g., 60–90 s or until active grants complete), flush persisted `noise_state_enc`, zeroize remaining RAM, then exit.
     - On `ap-relay` `SIGTERM`: stop accepting new WS handshakes, send WebSocket `Close(1001 Going Away)` in staggered batches (e.g., 5% of connections/second) so clients reconnect smoothly across remaining healthy nodes without a reconnect storm.

---

#### WA-OPS-06: Missing Operational Readiness Review (ORR) Gate, Game Days & Post-Incident Feedback Loop
- **Risk:** Medium | **Effort:** Medium
- **Affected Specs/ADRs:** `09-test-plan.md` (`§9.1`, `§9.8`), `03-mvp-slicing-roadmap-and-decisions.md` (`§3`)
- **Best-Practice Mapping:** `operational-excellence.md` — Principle 6 (*Anticipate failure*), Principle 7 (*Learn from all operational events*), Prepare (*ORR*), Evolve (*Continuous improvement, feedback loops from operations back to design*).
- **Gap Analysis:**
  - `09-test-plan.md` §9.1 includes automated CI chaos tests (relay kill, peer drop, executor restart, KMS error), which is good for unit/integration verification, but there is **no pre-production Operational Readiness Review (ORR)** checklist beyond security tests, **no scheduled game days** testing human on-call response (e.g., practicing the `RB-CANARY-01` kill switch or `RB-RELAY-01` failover in staging), and **no blameless post-incident review (PIR) loop** feeding operational metrics (like top SPA fill failure domains or `aac listen` disconnect rates) back into engineering backlog prioritization.
- **Concrete Remediation:**
  1. **Add an ORR Sign-Off to Gate 1:** Require verified IaC drift-free staging deploy, live dashboards, tested alert routing to PagerDuty/Slack, and dry-run execution of the emergency kill switch (< 5 min SLA verified with stopwatch) before Stage 0 dogfood.
  2. **Schedule Quarterly Game Days** (first game day before Stage 1 Beta): (a) kill primary `ap-relay` pod under synthetic 500-connection load; (b) inject KMS `AccessDenied` for 10 min; (c) trigger synthetic `SEC-12` canary alert and measure MTTD (target < 2 min) and MTTR/kill-switch execution (target < 5 min).
  3. **Establish a Bi-Weekly Operational Review & Blameless PIR Process:** Review Beta KPIs (`03-mvp-slicing-roadmap-and-decisions.md` §3 Gate 2 table), classify top `FILL_FAILED` / `NO_LOGIN_FORM` failure categories (domain-anonymized), and mandate a blameless PIR with tracked action items for any P0/P1 incident or Gate 2 PAUSE event.

---

#### WA-OPS-07: Undefined Component Ownership, Escalation Paths & Upstream Dependency CVE SLA
- **Risk:** Medium | **Effort:** Low
- **Affected Specs/ADRs:** `04-requirements.md` (`SEC-15`), `11-gap-analysis-and-research.md` (`G-04`), `ADR-007`, `03-mvp-slicing-roadmap-and-decisions.md` (`§4`)
- **Best-Practice Mapping:** `operational-excellence.md` — Principle 1 (*Organise teams around business outcomes*), Organisation (*Ensure every component, process, and procedure has an identified owner; evaluate threat landscape and manage risks in a risk registry*).
- **Gap Analysis:**
  - The architecture spans four distinct ownership domains: (1) `cursor.keychain` Tool Service & `CredentialProvider` registry, (2) Isolated Rust Fill Executor & box browser CDP isolation (`ADR-008`), (3) Regional `ap-relay` infrastructure (`ADR-007`), and (4) Upstream `bitwarden/agent-access` fork/pin (`G-04`, stalled since Aug 2026).
  - No single team/on-call rotation is explicitly assigned to each component, nor is there a defined **CVE / security-patch SLA** for vendored Rust crates (`ap-noise`, `ap-client`, `ap-relay`, `tokio`, `tungstenite`, `rustls`) or a contingency trigger if `bitwarden/agent-access` remains unmaintained.
- **Concrete Remediation:**
  1. **Publish a Component Ownership Matrix** in the repo (`CODEOWNERS` + ORR doc) assigning a primary owner team, Slack/PagerDuty escalation target, and security contact for each of the four domains.
  2. **Define Dependency & CVE Patch SLAs:** Automated `cargo audit` / Dependabot daily checks; Critical CVEs in `ap-relay` or `Fill Executor` patched within 24 h (High within 7 d); formal quarterly review of upstream `bitwarden/agent-access` health (if 0 security/protocol commits for 6+ months, trigger Architecture Review for maintaining an internal SpaceXSI fork or pivoting per Rollback Option C).

---

## 3. Performance Efficiency Pillar Review

### 3.1 Per-Flow Latency Budget Decomposition

The specification defines end-to-end p95 targets (`NFR-1`, `NFR-2`, `NFR-3`), but **never decomposes them into per-hop budgets**. Without hop budgets, a single slow component (such as a 5 s `MutationObserver` wait or a cold KMS call) silently violates the flow SLO.

| Flow | Spec Target | Recommended Per-Hop p95 Budget Breakdown | Current Bottleneck / Risk |
|------|-------------|------------------------------------------|---------------------------|
| **F1: `GetCredentialProviderStatus`** | **p95 <= 300 ms** (`NFR-3`) | Auth & validation: 20 ms<br/>DB read (`provider_connection` + `provider_preference`) or Redis cache: 30 ms<br/>Provider router + serialization: 15 ms<br/>Network/RPC overhead: 35 ms<br/>**Total: 100 ms** (200 ms headroom) | Missing `(user_id, state)` index (`WA-PERF-03`); synchronous status fan-out if `OnePasswordProvider` is slow. |
| **F3: Approval -> Executor** | **p95 <= 2,000 ms** (`NFR-1`) | `UserClient` -> `ap-relay` WAN RTT: 150 ms<br/>`ap-relay` routing (incl. cross-node hop): 50 ms<br/>`ap-relay` -> Fill Executor WAN/VPC: 50 ms<br/>Noise decrypt + `SEC-7` eTLD+1 check + RAM store: 10 ms<br/>Executor -> Backend RPC + DB grant update + audit write: 150 ms<br/>Approval note delivery to agent runtime: 150 ms<br/>**Total: 560 ms** (1,440 ms headroom for high-RTT EU/global users) | Cross-region `UserClient` <-> relay latency (`WA-PERF-02`); cold-start KMS decrypt if session evicted (`WA-PERF-06`). |
| **F4: `FillCredential`** | **p95 <= 4,000 ms**; hard timeout **15 s** (`NFR-2`) | Tool Service validation + dispatch: 40 ms<br/>Backend -> Fill Executor RPC: 30 ms<br/>CDP active-tab origin check + frame tree + masking lock: 120 ms<br/>DOM / Shadow-DOM form discovery (fast path): 150 ms *(late SPA wait up to 2,500 ms adaptive)*<br/>CDP focus + `Input.insertText` + submit: 250 ms<br/>Zeroize + DB `consumed` + audit write + response: 110 ms<br/>**Total: 700 ms fast path / 3,200 ms SPA path** | **CRITICAL CONFLICT (`WA-PERF-01`):** `E-3` allows a **5,000 ms** `MutationObserver` wait, which by itself exceeds the **4,000 ms p95** budget! |

---

### 3.2 Findings Summary Matrix

| ID | Risk | Effort | Title | Best-Practice Mapping | Target Phase |
|----|------|--------|-------|-----------------------|--------------|
| **WA-PERF-01** | **High** | Medium | Unallocated Per-Hop Latency Budgets & 5 s `MutationObserver` Conflict with 4 s p95 `FillCredential` Target | PE Principle 4 (*Experiment & measure*), Architecture selection (*Benchmarks*), Process (*KPIs*) | Phase 1 (Gate 1) |
| **WA-PERF-02** | **High** | High | Unspecified Multi-Instance `ap-relay` Horizontal Scaling & Cross-Node WebSocket / `PeerStatus` Routing | PE Principle 6 (*Design to scale out*), Principle 7 (*Partition around limits*), Networking | Phase 1 (Design) / Post-Beta (10k) |
| **WA-PERF-03** | **High** | Medium | Missing Hot-Path DB Indexes & Unpartitioned `credential_audit` / `credential_grant` Tables | PE Principle 5 (*Mechanical sympathy*), Principle 7 (*Partition around limits*), Data management | Phase 1 (Gate 1) |
| **WA-PERF-04** | **High** | Medium | Unresolved Fill Executor Deployment Topology & Runtime Overhead (Rust Native Sidecar vs. Sharded Service) | PE Principle 5 (*Mechanical sympathy*), Compute (*Select compute type based on workload shape*) | Phase 0 / Phase 1 |
| **WA-PERF-05** | **Medium** | Medium | Unbounded CDP Round-Trips, Open Shadow-DOM Traversal Cost & Target-Serialization Contention | PE Principle 5 (*Mechanical sympathy*), Principle 8 (*Minimize coordination*) | Phase 1 (Gate 1) |
| **WA-PERF-06** | **Medium** | Low | Missing Heartbeat / Reconnect Jitter & KMS DEK Caching Controls Creating Thundering-Herd Storms | PE Principle 8 (*Minimize coordination*), Data management (*In-memory caching*) | Phase 1 (Gate 1) |
| **WA-PERF-07** | **Medium** | Medium | Inadequate Load-Testing Methodology (100-Conn Ceiling vs. 10k `NFR-7`) & Missing CI Perf Gates | PE Principle 4 (*Experiment more often*), Process (*Automate load testing; metrics per build*) | Phase 1 / Phase 2 |

---

### 3.3 Detailed Findings — Performance Efficiency

#### WA-PERF-01: Unallocated Per-Hop Latency Budgets & 5 s `MutationObserver` Conflict with 4 s p95 `FillCredential` Target
- **Risk:** High | **Effort:** Medium
- **Affected Specs/ADRs:** `04-requirements.md` (`NFR-1`, `NFR-2`, `NFR-3`), `07-architecture.md` (`E-3`), `ADR-002`
- **Best-Practice Mapping:** `performance-efficiency.md` — Principle 4 (*Experiment more often: Measure before committing*), Process and culture (*Establish KPIs that capture both technical and business metrics*).
- **Gap Analysis:**
  - `NFR-2` requires `FillCredential` **p95 <= 4 s** (hard timeout 15 s), while `07-architecture.md` `E-3` and `ADR-002` specify waiting **up to 5 s via `MutationObserver`** for late-rendering SPA login forms. If > 5% of real-world SPA pages trigger a full 5 s wait (or fail with `NO_LOGIN_FORM` at 5 s), `NFR-2` is mathematically guaranteed to fail.
  - Additionally, `GetCredentialProviderStatus` (`NFR-3`, <= 300 ms) aggregates *all* enabled providers (`OnePasswordProvider` + `BitwardenProvider`). If `OnePasswordProvider.getStatus()` performs a slow DB or upstream call sequentially rather than concurrently with bounded timeouts, it can breach `NFR-3` for Bitwarden users as well.
  - Finally, `ADR-002` requires serializing fills per grant and browser target, and `NFR-1` (Approval -> Executor <= 2 s) does not account for synchronous DB writes (`credential_grant` + `credential_audit`) or cross-region RTT when a European user connects to a US-hosted Firecracker microVM (`grokbot-platform-integration-analysis.md` §3.1 notes personal microVMs are US-hosted!).
- **Concrete Remediation:**
  1. **Tune `E-3` SPA form-wait timeout to 2.5 s** (with immediate resolution on first matching visible login form via `MutationObserver`, plus an initial synchronous DOM scan before attaching the observer so static/already-rendered pages incur 0 ms wait). Keep the 15 s hard timeout for full CDP/browser recovery only.
  2. **Parallelize `GetCredentialProviderStatus` provider fan-out** (`Promise.allSettled` with a 150 ms per-provider soft budget) and serve `BitwardenProvider.getStatus()` from a short-TTL regional cache (e.g., 5–10 s Redis/in-memory cache invalidated immediately on connect/disconnect/presence change) so p95 stays < 100 ms.
  3. **Decouple non-critical `credential_audit` writes from the synchronous fill/approval critical path** only where durability permits—or better, batch `credential_grant` state update + `credential_audit` insert in a **single PostgreSQL transaction** (1 DB RTT instead of 2).
  4. **Instrument per-hop span timings** matching Section 3.1 so regressions are immediately attributable to WAN, relay, DB, or CDP.

---

#### WA-PERF-02: Unspecified Multi-Instance `ap-relay` Horizontal Scaling & Cross-Node WebSocket / `PeerStatus` Routing
- **Risk:** High | **Effort:** High
- **Affected Specs/ADRs:** `04-requirements.md` (`NFR-5`, `NFR-7`), `ADR-007`, `03-mvp-slicing-roadmap-and-decisions.md` (`§2`)
- **Best-Practice Mapping:** `performance-efficiency.md` — Principle 6 (*Design to scale out: Avoid session stickiness; identify bottlenecks*), Principle 7 (*Partition around limits*), Networking (*Load balancing*).
- **Gap Analysis:**
  - `NFR-7` requires **10,000 concurrent connections per region** (20,000 WebSockets total: 10k `Fill Executor` + 10k `UserClient` peers, plus multi-device fan-out per `G-05`), and `ADR-007` requires horizontal scaling of `ap-relay` alongside `PeerStatus` and `DeliveryFailed`.
  - **Architectural Blind Spot:** Stock Apache-2.0 `crates/ap-relay` stores connected WebSockets in a **single-process in-memory map** (`HashMap<Fingerprint, Vec<Sender>>`). If you simply deploy 2+ replicas of `ap-relay` behind a load balancer for HA or horizontal scale:
    - `UserClient` (fingerprint `F`) lands on Pod A, while `Fill Executor` lands on Pod B.
    - When `Fill Executor` sends `Send { destination: F }` or `PeerStatus(F)` to Pod B, Pod B's local map does not contain `F`, so it **falsely returns `DeliveryFailed(offline)` / `online: false`**!
  - Even for Technical Beta (500–1,000 connections), running a single `ap-relay` replica creates a Single Point of Failure (SPOF) during rolling deploys and node patches.
- **Concrete Remediation:**
  1. **Design Multi-Node `ap-relay` Routing (Redis Pub/Sub + Presence Hash) from Day 1 (HA >= 2 replicas):**
     - On `UserClient` WebSocket connect/disconnect, `ap-relay` updates a lightweight Redis presence key `ap:presence:<fingerprint>:<pod_id>` (with TTL = 150 s, refreshed on 45 s keepalive).
     - `PeerStatus(fingerprint)` checks local map first (0 ms), then Redis `SCARD` / `EXISTS` (~1–2 ms) — enabling accurate cross-node presence across any number of replicas.
     - `Send { destination, payload }` checks local map first; if destination is on remote pod(s), publishes the opaque ciphertext envelope (<= 65,535 B) to Redis Pub/Sub (or NATS) channel `ap:pod:<target_pod_id>`, which delivers it to the local WebSocket(s). If no pod holds `destination`, immediately return `DeliveryFailed { reason: "offline" }`.
  2. **Tune Linux & Rust WebSocket Limits for 10k+ Connections:** Set `ulimit -n >= 65536`, tune `net.core.somaxconn`, `tcp_tw_reuse`, and `tokio` worker threads; cap per-connection outbound WebSocket send buffers (e.g., 256 KB / 8 frames) so a slow `UserClient` cannot OOM the relay pod.
  3. **Regional Relay Placement (`PE Principle 2 — Go global in minutes`):** Deploy `ap-relay` in both US and EU regions (matching `FR-22` / `NFR-12`) to cut WAN RTT for European Bitwarden users by 100–160 ms per round-trip.

---

#### WA-PERF-03: Missing Hot-Path DB Indexes & Unpartitioned `credential_audit` / `credential_grant` Tables
- **Risk:** High | **Effort:** Medium
- **Affected Specs/ADRs:** `04-requirements.md` (`FR-2`, `FR-13`, `FR-20`, `NFR-3`, `NFR-6`, `NFR-7`), `07-architecture.md` (`§7.2`), `11-gap-analysis-and-research.md` (`G-19`)
- **Best-Practice Mapping:** `performance-efficiency.md` — Principle 5 (*Consider mechanical sympathy*), Principle 7 (*Partition around limits*), Data management (*Optimise query performance through indexing, query design*).
- **Gap Analysis:**
  Direct inspection of the DDL in `07-architecture.md` §7.2 reveals **five concrete database performance defects**:
  1. **`credential_audit` has ZERO secondary indexes and NO partitioning:** `FR-13`/`FR-20` require Settings UI queries ordered by time per user/connection, and 90-day retention requires deleting expired rows. Without a composite index on `(user_id, at DESC)` and time-range partitioning on `at`, UI queries perform full sequential scans and daily `DELETE FROM credential_audit WHERE at < ...` jobs cause massive WAL amplification, autovacuum churn, and table bloat.
  2. **`provider_connection` lacks a lookup index on `(user_id, state)`:** `GetCredentialProviderStatus` (`NFR-3` <= 300 ms) queries active connections by `user_id` on every sign-in. The existing partial unique index `(user_id, label) WHERE state <> 'disconnected'` does not cover `state` efficiently for status/reaper queries (`WHERE state IN ('connected','degraded') AND last_seen_at < ...`).
  3. **`credential_grant` lacks rate-limit and idempotency indexes:** `NFR-6` enforces max 3 pending grants/connection, max 20 requests/hour/connection, and max 60 fills/hour/user; `G-19` enforces a 30 s idempotency window on `(conversation_id, website_origin, keywords_hash)`. None of these queries are supported by the current two indexes (`(conversation_id)` and `(state, expires_at)`), and `keywords_hash` is **missing from the table DDL altogether**!
  4. **30-day `credential_grant` retention purge:** Like `credential_audit`, deleting 30-day-old grants without range partitioning on `requested_at` will fragment indexes on a high-churn table.
  5. **Missing `gen_ai_tool_call_id` / `trace_id` on `credential_audit`:** Prevents O(1) incident correlation (`WA-OPS-02`).
- **Concrete Remediation:**
  Update `07-architecture.md` §7.2 DDL with the following indexes, missing columns, and declarative range partitioning:
  ```sql
  -- 1. provider_connection: hot-path status + heartbeat reaper
  CREATE INDEX idx_provider_connection_user_active
    ON provider_connection (user_id, state)
    WHERE state <> 'disconnected';
  CREATE INDEX idx_provider_connection_heartbeat
    ON provider_connection (state, last_seen_at)
    WHERE state IN ('connected', 'degraded');

  -- 2. credential_grant: add missing keywords_hash (G-19) + NFR-6 rate-limit & idempotency indexes
  ALTER TABLE credential_grant ADD COLUMN keywords_hash text NULL;
  CREATE INDEX idx_credential_grant_conn_pending
    ON credential_grant (connection_id)
    WHERE state = 'pending';
  CREATE INDEX idx_credential_grant_conn_rate
    ON credential_grant (connection_id, requested_at DESC);
  CREATE INDEX idx_credential_grant_user_fills
    ON credential_grant (user_id, consumed_at DESC)
    WHERE consumed_at IS NOT NULL;
  CREATE INDEX idx_credential_grant_idempotency
    ON credential_grant (conversation_id, website_origin, keywords_hash, requested_at DESC)
    WHERE state = 'pending';

  -- 3. credential_audit: monthly/weekly declarative range partitioning on `at` (instant DROP PARTITION for 90-day retention)
  -- Primary key becomes (at, event_id); add correlation columns + UI query indexes:
  -- ALTER TABLE credential_audit ADD COLUMN tool_call_id text NULL, ADD COLUMN trace_id text NULL;
  CREATE INDEX idx_credential_audit_user_at
    ON credential_audit (user_id, at DESC);
  CREATE INDEX idx_credential_audit_conn_at
    ON credential_audit (connection_id, at DESC)
    WHERE connection_id IS NOT NULL;
  ```
  - Pair declarative weekly/monthly partitioning (managed via `pg_partman` or IaC cron) on `credential_audit` (90-day retention = `DROP TABLE` partitions > 90 d with zero vacuum/WAL overhead) and `credential_grant` (30-day retention).
  - Enforce `NFR-6` hot-path rate limits (20/hr/conn, 60/hr/user) in **Redis sliding-window counters** (O(1), < 1 ms) rather than running `COUNT(*)` against PostgreSQL on every tool call.

---

#### WA-PERF-04: Unresolved Fill Executor Deployment Topology & Runtime Overhead (Rust Native vs. FFI/Sidecar)
- **Risk:** High | **Effort:** Medium
- **Affected Specs/ADRs:** `04-requirements.md` (`NFR-7`), `07-architecture.md` (`§7.1`), `ADR-002`, `03-mvp-slicing-roadmap-and-decisions.md` (`D-Q3`), `grokbot-platform-integration-analysis.md` (`§3.1`, `§4.1`)
- **Best-Practice Mapping:** `performance-efficiency.md` — Principle 5 (*Consider mechanical sympathy: Choose compute based on workload shape*), Compute (*Select compute type based on workload characteristics; right-size compute resources*).
- **Gap Analysis:**
  - There is an **unresolved architectural contradiction** between two deployment topologies across the docs:
    1. `04-requirements.md` (`NFR-7`) and `07-architecture.md` (§7.1) describe a **horizontally sharded regional service** (`executor horizontally shardable by connection_id`, 10k connections/region).
    2. `03-mvp-slicing-roadmap-and-decisions.md` (`D-Q3`) recommends a **Rust per-box host-side sidecar** (co-located on the Firecracker host next to each user's microVM to reach the host-only CDP Unix socket required by `ADR-008`).
  - **Runtime & Overhead Implications:**
    - **Why Rust native `ap-client` is strongly superior to Node/Go + FFI:** Embedding `ap-client` / `ap-noise` natively in Rust avoids C-ABI/NAPI FFI boundary copies (which risk leaving unzeroized plaintext copies in V8/Go GC heaps, violating `T-SEC-09`), eliminates GC pause spikes during `FillCredential`, and keeps idle RSS footprint to **~8–15 MB** per process (vs. 60–120 MB for Node/V8).
    - **Why Topology Choice Matters for Latency & Scale:** If deployed as a **central regional service**, the Fill Executor cannot connect directly to a host-only CDP Unix socket (`ADR-008`) without an authenticated host-side CDP tunnel/proxy (adding an extra network hop + TLS termination per CDP command!). Conversely, if deployed as a **per-box host-side sidecar** that holds the `ap-relay` WebSocket, connections drop whenever a user's Firecracker microVM hibernates/migrates, breaking `GetCredentialProviderStatus` cached presence (`FR-2`)!
- **Concrete Remediation:**
  1. **Lock Rust (`tokio` + native `ap-client` + `zeroize` + `chromiumoxide`/raw async CDP)** as the Fill Executor runtime — do **not** use Node/TypeScript + Rust FFI for any process that touches credential plaintext.
  2. **Resolve the Topology Split cleanly into a Two-Tier Split (or Hybrid Host-Agent):**
     - **Option A (Recommended for MVP -> 10k Scale — Sharded Regional `AgentAccess Session Service` + Thin Host-Side `CDP Fill Driver`? NO — `SEC-9` forbids credentials crossing a process boundary other than executor <-> browser!):**
     - **Therefore, to satisfy BOTH `SEC-9` and `ADR-008` without extra plaintext hops:** Run the **Rust Fill Executor as a host-level multi-tenant daemon (one Rust process per Firecracker host node, NOT per microVM)** OR **per-active-microVM host-side sidecar** with a lightweight regional `Presence/Router`!
     - Specifically: A **per-Firecracker-host Rust Fill Executor daemon** (handling all microVMs on that physical host, isolated in a dedicated host UID/namespace with direct access to each microVM's host-only CDP Unix socket) gives: (a) **0 ms network hop to CDP Unix sockets** (`ADR-008`), (b) **~15 MB base RAM + ~50 KB per active connection** (100x lower memory than per-VM sidecars), (c) strict `SEC-9` compliance (plaintext stays in one Rust process until typed into CDP), and (d) horizontal scaling automatically proportional to Firecracker host count (`NFR-7`). Record this decision as **ADR-010**.

---

#### WA-PERF-05: Unbounded CDP Round-Trips, Open Shadow-DOM Traversal Cost & Target-Serialization Contention
- **Risk:** Medium | **Effort:** Medium
- **Affected Specs/ADRs:** `06-tool-contracts.md` (`§6.5`), `07-architecture.md` (`E-3`, `E-5`), `11-gap-analysis-and-research.md` (`G-12`), `ADR-002`
- **Best-Practice Mapping:** `performance-efficiency.md` — Principle 5 (*Mechanical sympathy*), Principle 8 (*Minimize coordination*).
- **Gap Analysis:**
  - `06-tool-contracts.md` §6.5 and `ADR-002` require: (1) reading active tab URL, (2) checking frame hierarchy (top frame + same-origin iframes), (3) recursively traversing open Shadow DOM roots (`G-12`), (4) detecting method pickers/SSO-only pages, (5) activating fill-window masking, (6) focusing inputs and typing via CDP `Input.insertText` (or native setter fallback), and (7) submitting.
  - Implementing DOM/Shadow-DOM discovery via multiple sequential CDP `DOM.getDocument` / `DOM.querySelectorAll` / `DOM.describeNode` calls over IPC creates **15–40+ serial CDP round-trips** on complex SPAs (e.g., AWS Console, Okta, Salesforce), easily consuming 800–2,000 ms before a single character is typed.
  - Furthermore, an unconstrained recursive Shadow-DOM walker (`document.querySelectorAll('*')`) on a large DOM (10,000+ nodes) blocks the browser main thread for 100–300 ms per mutation callback during `MutationObserver` waits.
- **Concrete Remediation:**
  1. **Collapse DOM Discovery into a Single Isolated-World CDP `Runtime.callFunctionOn` / `Page.createIsolatedWorld` Evaluation:**
     - Execute one bounded script in an **isolated CDP execution world** (invisible to page JS and agent) that returns a structured descriptor of candidate form inputs (bounding box, `autocomplete`, `type`, `maxlength`, frame ID, method-picker heuristics) in **1 CDP round-trip** instead of 20+.
  2. **Bound Shadow-DOM Traversal & Debounce `MutationObserver`:**
     - Limit recursive Shadow-DOM traversal to `maxDepth = 6` and `maxNodesVisited = 5000`; skip non-interactive subtrees (`<svg>`, `<style>`, `<script>`, `<table>` with > 200 rows).
     - Debounce `MutationObserver` callbacks (50 ms) and observe only `{ childList: true, subtree: true }` (never `attributes` across the whole document).
  3. **Use `Input.insertText` for Atomic Field Entry:** Prefer a single `Input.insertText` call per field (1 CDP RTT) over per-character `Input.dispatchKeyEvent` loops (which add 16–64 RTTs for a 16–64 char password).
  4. **Scope Target Serialization Lock Tightly:** Hold the per-browser-target fill mutex (`ADR-002`) strictly for the fill+submit window (<= 4 s) with a hard lock timeout so a stuck tab cannot starve other tabs.

---

#### WA-PERF-06: Missing Heartbeat / Reconnect Jitter & KMS DEK Caching Controls Creating Thundering-Herd Storms
- **Risk:** Medium | **Effort:** Low
- **Affected Specs/ADRs:** `04-requirements.md` (`NFR-5`, `NFR-7`), `07-architecture.md` (`§7.4.1`), `11-gap-analysis-and-research.md` (`G-11`), `ADR-003`, `ADR-007`
- **Best-Practice Mapping:** `performance-efficiency.md` — Principle 8 (*Minimize coordination*), Data management (*Implement caching strategies: in-memory cache*).
- **Gap Analysis:**
  - `NFR-5` specifies a fixed **45 s WebSocket keepalive** and **1..60 s exponential reconnect backoff**, but does **not** mandate randomized **jitter**. At 10k connections/region, a regional `ap-relay` restart or network blip causes all 10k `Fill Executor` connections and 10k `UserClient`s to reconnect in lockstep at `t+1 s, t+2 s, t+4 s...`, overwhelming TLS handshakes, Ed25519 signature verification, and per-IP rate limiters (`G-14`).
  - Similarly, `ADR-003` encrypts each connection's `remote_identity_enc` and `noise_state_enc` with a **per-connection KMS-wrapped DEK**. During a cold-start or host failover of 1,000+ connections, calling Cloud KMS `Decrypt` synchronously for every connection simultaneously can hit regional KMS API RPS quotas (e.g., AWS KMS `Decrypt` shared quota), causing cascading `INTERNAL` errors (`G-11`) and multi-second latency spikes.
- **Concrete Remediation:**
  1. **Mandate Full Jitter on Keepalives and Reconnects:**
     - WebSocket keepalive interval: `45 s ± 10%` (`40.5–49.5 s`) per connection.
     - Reconnect backoff: AWS-style **Full Jitter** (`random(0, min(60s, 1s * 2^attempt))`).
  2. **Lazy-Load & Cache Decrypted KMS DEKs with Bounded Concurrency:**
     - Keep decrypted Noise transport state + DEK in Fill Executor RAM for the lifetime of the live WebSocket (`G-11`, avoiding repeated KMS calls on every `credential-request`).
     - On cold-start, load/decrypt `noise_state_enc` **lazily on first connection activity or paced via a token-bucket semaphore** (e.g., max 50 concurrent KMS `Decrypt` calls per executor node) so a node restart never saturates regional KMS quotas.
  3. **Exclude Known Fill Executor Egress IPs from `ap-relay` Per-IP Rate Limits:** Because thousands of `Fill Executor` WebSockets originate from a small set of SpaceXSI NAT/host IPs, `ap-relay`'s per-IP connection cap (`G-14`) MUST distinguish authenticated internal `Fill Executor` egress CIDRs (governed by per-fingerprint limits) from public `UserClient` IPs (governed by strict per-IP caps).

---

#### WA-PERF-07: Inadequate Load-Testing Methodology (100-Conn Ceiling vs. 10k `NFR-7`) & Missing CI Performance Gates
- **Risk:** Medium | **Effort:** Medium
- **Affected Specs/ADRs:** `04-requirements.md` (`NFR-1..3`, `NFR-6`, `NFR-7`), `09-test-plan.md` (`§9.1`, `§9.5`)
- **Best-Practice Mapping:** `performance-efficiency.md` — Principle 4 (*Experiment more often*), Process and culture (*Automate load testing as part of the release pipeline; make performance metrics visible per build version*).
- **Gap Analysis:**
  - `09-test-plan.md` §9.5 specifies load testing at **100 concurrent connections** with 200 ms think time. This is **5x–10x below Technical Beta capacity** (500–1,000 connections) and **100x below `NFR-7`** (10,000 connections/region).
  - The test plan does **not** test: (a) multi-instance `ap-relay` cross-node routing latency under 10k concurrent WebSockets, (b) `ap-relay` pod restart / reconnect storm recovery time, (c) PostgreSQL query latency with 90 days of `credential_audit` rows (~10M+ rows at scale), (d) concurrent CDP fills across multiple Chromium tabs/microVMs on one host, or (e) automated per-build performance regression tracking in CI.
- **Concrete Remediation:**
  1. **Define a 3-Tier Load-Testing Suite (k6 + Rust Synthetic `FUC` Swarm):**
     - **Tier 1 — CI Per-PR Smoke Benchmark (5 min):** 100 concurrent connections + `login-lab` CDP fill benchmark; fail CI if `GetCredentialProviderStatus` p95 > 200 ms, `FillCredential` p95 > 2.5 s (fast path), or Fill Executor RSS growth indicates a memory leak. Track p50/p95/p99 per commit SHA.
     - **Tier 2 — Pre-Beta Scale & Soak Test (Gate 1 / Staging):** 1,500 concurrent connections (1.5x Beta cap), 24 h soak across a Noise rekey boundary (`E-11`), plus `ap-relay` rolling-restart storm test and 1M-row seeded `credential_audit` DB benchmark.
     - **Tier 3 — Pre-GA Regional Scale Certification (Post-Beta, before lifting 500-conn cap):** 12,000 concurrent connections (1.2x `NFR-7`) across multi-node `ap-relay` + Redis Pub/Sub, verifying p95 `NFR-1` <= 2 s, `NFR-2` <= 4 s, `NFR-3` <= 300 ms, and `NFR-6` rate-limit enforcement under abuse flood.

---

## 4. Architectural Trade-Offs Assessed

Per the Well-Architected Framework (*"Document where you are intentionally favouring one pillar over another"*), the following pillar tensions are explicit in `grokbot-bitwarden`:

| Tension Point | Chosen Trade-Off | Validation & Guardrail |
|---------------|------------------|------------------------|
| **Security vs. Performance (`ADR-002` / `ADR-008`)** | Isolating the Fill Executor and CDP control plane on a host-only Unix socket + activating screenshot/DOM masking adds ~120 ms overhead per fill, and zeroizing RAM on every completion prevents credential caching. | **Appropriate** (Security > Performance per framework priority order). Guardrail: keep per-hop CDP budget <= 400 ms via single-eval isolated-world discovery (`WA-PERF-05`). |
| **Security vs. Operational Excellence (`ADR-003` / `G-11`)** | Deleting `psk_enc` immediately after pairing prevents replay/re-pairing from a stolen DB snapshot, but makes Noise `Desynchronized` unrecoverable without manual user re-pairing. | **Appropriate** for MVP, provided `RB-DESYNC-01` runbook (`WA-OPS-04`) and strict DB backup/rollback guards prevent mass desync storms. |
| **Operational Excellence vs. Speed (`ADR-007`)** | Self-hosting hardened `ap-relay` adds 24/7 operational ownership and fork maintenance compared to using Bitwarden's demo relay. | **Mandatory** — stock demo relay is explicitly non-production (`G-04`) and breaks `user_client_online` (`G-01`). Mitigate via IaC + isolated extension crate (`WA-OPS-01`). |
| **Performance vs. Cost (`03-mvp-slicing` / `WA-PERF-02`)** | Deferring 10k-connection sharding until Post-Beta saves 2–3 weeks and initial infra cost, while running 2 HA `ap-relay` replicas + Redis Pub/Sub adds modest baseline cost. | **Appropriate** — 2 HA replicas avoid SPOF and validate cross-node routing early without over-provisioning for 10k connections on Day 1. |

---

## 5. Prioritized Improvement Plan

| Priority | Phase / Gate | Gap IDs | Action Summary | Success Criteria |
|----------|--------------|---------|----------------|------------------|
| **P0** | **Phase 0 (Gate 0)** | `WA-PERF-04`, `WA-OPS-07` | Lock Rust Fill Executor runtime & per-Firecracker-host daemon topology (author **ADR-010**); assign `CODEOWNERS` & CVE SLAs. | ADR-010 approved; Gate 0 `T-SEC-05/05b` passes on target host-socket topology. |
| **P1** | **Phase 1 (Gate 1 — MVP Blocker)** | `WA-OPS-01`, `WA-OPS-02`, `WA-OPS-03`, `WA-OPS-04`, `WA-PERF-01`, `WA-PERF-03`, `WA-PERF-05`, `WA-PERF-06` | (1) IaC + deterministic Rust builds + SBOM; (2) OTel `gen_ai.*` correlation + compile-time redaction; (3) Multi-window burn-rate alerts; (4) 5 core runbooks; (5) 2.5 s SPA wait + parallel status + single-eval CDP; (6) Hot-path DB indexes + partitioned `credential_audit`; (7) Keepalive/reconnect jitter + KMS concurrency cap + internal CIDR rate-limit carve-out. | All Gate 1 tests green; ORR dry-run kill switch < 5 min; CI Tier 1 perf benchmark passes (`NFR-1..3`). |
| **P1** | **Phase 1 -> Phase 2** | `WA-OPS-05`, `WA-PERF-02` (HA), `WA-PERF-07` (Tier 2) | Split feature flags (`enabled`, `offer_connect`, `totp`); graceful `SIGTERM` drain; deploy 2-replica `ap-relay` + Redis presence/Pub/Sub; run 1,500-conn + 24 h rekey soak test. | Zero `GRANT_GONE` during rolling deploy; 1,500-conn soak passes with 0 leaks and p95 within SLO. |
| **P2** | **Phase 2 (Gate 2 -> GA)** | `WA-OPS-06`, `WA-PERF-02` (10k), `WA-PERF-07` (Tier 3) | Run first staged Game Day (relay kill, KMS deny, canary alert); establish bi-weekly ops review & PIR loop; run 12,000-conn regional certification test before lifting 500-conn Beta cap. | Game Day MTTD < 2 min / MTTR < 5 min; 12k-conn regional load test passes `NFR-1..3`, `NFR-6`, `NFR-7`. |
