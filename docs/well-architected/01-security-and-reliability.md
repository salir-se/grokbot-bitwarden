# Well-Architected Framework Review: Security & Reliability Pillars

**Project:** `grokbot-bitwarden` (Bitwarden Native Credential-Provider Integration for Grok Bot)  
**Review Scope:** Security Pillar & Reliability Pillar (Track 1 First-Party Native Integration, v3 Draft Spec & `ADR-001`–`ADR-014`, aligned with **`ADR-013` Cloudflare-First Infrastructure**)  
**Date:** 2026-12-02  
**Methodology:** Cloud-Agnostic Well-Architected Framework mapped to **Cloudflare Workers + Durable Objects + D1 + KV + Cloudflare Access** (`ADR-013`) + **Host-Side Firecracker Fill Executor** (`ADR-008`)  
**Effort Scale:** **Low** = hours/days · **Medium** = days/weeks · **High** = weeks/months  
**Trade-Off Priority Order:** Safety → Security → Reliability → Compliance → Cost → Performance → Sustainability

---

## 1. Executive Summary

The `grokbot-bitwarden` design pack demonstrates strong security-by-design fundamentals—most notably zero-plaintext-to-model invariants (`INV-1..10`), KMS envelope encryption (`ADR-003`), self-hosted relay hardening (`ADR-007`), and host-side browser CDP control-plane isolation (`ADR-008`). Compared to 1Password for Agents, Bitwarden unlocks major capabilities (Free accounts, EU cloud, self-hosted/Vaultwarden, shared org vaults), but introduces a materially larger SpaceXSI trust surface because approved plaintext credentials transiently reside in the Fill Executor (`ADR-002` F1) rather than being injected solely by an attested enclave + partner browser extension.

This review identifies **18 concrete architectural gaps** across Security (**10**) and Reliability (**8**):

| Pillar | High Risk | Medium Risk | Low Risk | Total | Top Release-Blocking Themes |
|--------|-----------|-------------|----------|-------|-----------------------------|
| **Security** | 6 | 3 | 1 | **10** | Shared Firecracker microVM cookie blast radius (`WA-SEC-02`), internal mTLS/broker auth (`WA-SEC-04`), unauthenticated `PeerStatus` oracle (`WA-SEC-03`), backup crypto-erasure (`WA-SEC-05`), supply-chain/AGPLv3/approval-cache gap (`WA-SEC-06`), hardware enclave gap vs. 1Password (`WA-SEC-01`) |
| **Reliability** | 4 | 3 | 1 | **8** | Missing per-flow SLO/RTO/RPO (`WA-REL-01`), stateful `ap-relay` SPOF & multi-node routing (`WA-REL-02`), Fill Executor shard split-brain causing Noise desync (`WA-REL-03`), missing circuit breakers & `#161` SDK hang isolation (`WA-REL-04`) |

> [!IMPORTANT]
> **Hard MVP Launch Gates (Cloudflare-Aligned per `ADR-013`):** Do not enable `credential_provider_bitwarden` in production until `WA-SEC-02` (cross-bot cookie isolation policy/mitigation), `WA-SEC-03` (`PeerStatus` Cloudflare Access mTLS + Ed25519 paired-tuple auth scoping), `WA-SEC-04` (mTLS/workload identity for Fill Executor & CDP broker), `WA-SEC-05` (D1 Time Travel restore-exclusion via `revoked_connection_ids` + KMS erasure sign-off), `WA-REL-02` (**Cloudflare Workers + Durable Objects WebSocket Hibernation** `ap-relay` eliminating single-node SPOF), `WA-REL-03` (single-owner shard lease for Fill Executor), and `WA-REL-04` (hard SDK timeouts + circuit breakers) are closed and verified in CI/staging.

---

## 2. Workload Overview & Trust / Fault Boundaries

```mermaid
flowchart TB
  subgraph UNTRUSTED["Untrusted Zone: Shared User Firecracker MicroVM"]
    LLM["Agent / LLM + Skills"]
    OTHER["Other Personal Bots\n(Shared /workspace & browser sessions)"]
    CU["computerUse Subagent"]
  end

  subgraph CONTROL["Control Plane: Cloudflare Workers + D1 + KV (ADR-013)"]
    TS["Tool Service (cursor.keychain)"]
    BP["BitwardenProvider\n(Metadata Only)"]
    DB[("Cloudflare D1 (SQLite)\nprovider_connection / grant / audit / revoked_ids")]
    KV["Cloudflare KV\n(Cached Status + Rate Limits)"]
    KMS["Regional Cloud KMS"]
  end

  subgraph DATA["Isolated Data Plane: Host / Enclave Trust Domain (ADR-008)"]
    BROKER["Filtered computerUse RPC Broker\n(Masking + CDP Filter)"]
    FE["Fill Executor Shard (Bun)\n(RemoteClient + SecretBytes RAM + CDP Driver)"]
    BR["Box Browser\n(Isolated PID/Net/Mount NS)"]
  end

  subgraph EDGE["Cloudflare Edge & External Dependencies (ADR-013)"]
    RELAY["Cloudflare Workers + Durable Objects\nap-relay (WebSocket Hibernation + Access mTLS + Rate Limits)"]
    UC["Bitwarden UserClient (aac listen)\n(User Device)"]
    VS[("Bitwarden Vault Server\nUS / EU / Self-Hosted")]
  end

  LLM --> TS --> BP
  BP --> DB
  BP --> KV
  BP <-->|"Cloudflare Access mTLS + Allow-Listed Schema"| FE
  FE -->|"kms:Decrypt (Cold Start Only)"| KMS
  FE <-->|"Host-Only Unix Socket (CDP)"| BR
  CU --> BROKER --> BR
  OTHER -.->|"Shared Browser Cookies\n(WA-SEC-02 Blast Radius)"| BR
  FE <-->|"WSS + Noise NNpsk2 E2E"| RELAY <-->|"WSS + Noise NNpsk2 E2E"| UC <--> VS
```

---

## 3. Security Pillar Review

### 3.1 Thematic Security Assessment

1. **Zero Trust & Identity Foundation:** The architecture separates `BitwardenProvider` (metadata) from `Fill Executor` (secrets) and restricts `kms:Decrypt` to the Fill Executor workload identity (`ADR-003`). However, Zero Trust is incomplete at three internal/edge boundaries: (a) `BitwardenProvider ↔ Fill Executor` and `computerUse ↔ Filtered RPC Broker` lack specified short-lived mTLS/workload-identity authentication and per-call authorization proofs (`WA-SEC-04`); (b) `ap-relay`'s new `PeerStatus(fingerprint)` frame lacks caller authorization scoping (`WA-SEC-03`); and (c) Ed25519 `RemoteClient` identities have no in-protocol rotation (`WA-SEC-08`).
2. **Cryptographic Boundaries:** Noise NNpsk2 with XChaCha20-Poly1305 and 24-hour rekeying keeps the relay cryptographically blind, and deleting `psk_enc` post-handshake strengthens forward secrecy (`ADR-003`). Remaining cryptographic gaps include: (a) DB backups retain wrapped key material and could reactivate disconnected sessions upon restore (`WA-SEC-05`); (b) `seen_nonces` is RAM-only while `MAX_MESSAGE_AGE` is 24 h (`WA-SEC-07`); and (c) `aac listen` returns raw TOTP master seeds rather than ephemeral 30 s codes (`WA-SEC-10`).
3. **Shared Firecracker MicroVM Blast Radius & CDP Isolation (`ADR-008`):** `ADR-008` properly closes `G-09` (blocking `localhost:9222` and `/proc/<browser_pid>` from the agent Shell). However, `grokbot-platform-integration-analysis.md` confirms that **all personal Bots of a single user share one Firecracker microVM and browser session**. Even if plaintext passwords never leak during fill, any other personal Bot (or prompt-injected Bot) on that user's account inherits authenticated session cookies immediately after `FillCredential` succeeds (`WA-SEC-02`).
4. **Confidential Computing Gap vs. 1Password (AWS Nitro Enclave):** 1Password for Agents decrypts items inside an **AWS Nitro Enclave** (Rust, attested via PCR0/PCR1/PCR2 + Rekor transparency log) and injects them via the 1Password browser extension—meaning SpaceXSI host memory never holds plaintext. Bitwarden MVP (`ADR-002` F1) holds plaintext in standard Fill Executor RAM, exposing credentials to host-kernel/hypervisor compromise and privileged insiders (`WA-SEC-01`).
5. **Supply-Chain & Legal/Licensing Security:** `bitwarden/agent-access` is Apache-2.0 (compliant with Marketplace and SpaceXSI proprietary integration rules), whereas `bitwarden/clients` and `bitwarden/server` are AGPLv3/GPLv3 (strictly prohibited). Upstream `bitwarden/agent-access` is stalled at `v0.11.0` (last commit Aug 2026) with unresolved reliability/security bugs (`#161`, `#162`) and an in-memory `ApprovalCache` (`AutoApprove`) in `aac listen` that undermines `SEC-2`'s fresh-human-approval assumption (`WA-SEC-06`).
6. **Incident Response & Canary Detection:** CI canary testing (`T-SEC-01`) and Fill Executor value-aware output scrubbing (`SEC-12`) are strong shift-left controls, but production anomaly detection (`SEC-11` has an undefined threshold `N`), continuous prod canary detection, forensic clean-room procedures, and security game days are not yet specified (`WA-SEC-09`).

---

### 3.2 Security Gap Register (`WA-SEC-01` – `WA-SEC-10`)

| ID | Gap Title | Risk | Effort | Well-Architected Mapping (`references/security.md`) |
|----|-----------|------|--------|-----------------------------------------------------|
| **WA-SEC-01** | No hardware confidential computing / attested enclave for Fill Executor F1 (gap vs. 1Password Nitro Enclave) | **High** | **High** | *Protect confidentiality*, *Apply security at all layers*; Data protection; AWS Nitro Enclaves / Azure Confidential VMs / GCP Confidential Space |
| **WA-SEC-02** | Shared Firecracker microVM cross-Bot authenticated browser session & cookie blast radius | **High** | **Medium** | *Adopt zero trust*, *Bulkhead / Segmentation*; Infrastructure protection; Workload isolation |
| **WA-SEC-03** | Unscoped `PeerStatus(fingerprint)` presence oracle & relay caller authorization gap (`ADR-007`) | **High** | **Medium** | *Adopt zero trust*, *Implement a strong identity foundation*; Gatekeeper pattern; Network security |
| **WA-SEC-04** | Unspecified mTLS / workload identity & per-call authorization on `BitwardenProvider ↔ Fill Executor` and `computerUse` broker | **High** | **Medium** | *Adopt zero trust*, *Protect integrity*; Identity and access management (auto-rotating machine credentials) |
| **WA-SEC-05** | Backup cryptographic erasure & restore-reactivation gap for disconnected connections (`ADR-003`) | **High** | **Medium** | *Protect confidentiality*; Data protection (secure key lifecycle & automated data lifecycle management) |
| **WA-SEC-06** | Stalled upstream `bitwarden/agent-access`, AGPLv3 contamination risk, and `AutoApprove` bypassing `SEC-2` | **High** | **Medium** | *Protect integrity*, *Shift left*; Application security (centralised dependency management, signed artefacts) |
| **WA-SEC-07** | Post-restart 24-hour Noise replay window (`seen_nonces` RAM-only; `last_seen_timestamp` deferred) | **Medium** | **Low** | *Apply security at all layers*, *Protect integrity*; Data protection |
| **WA-SEC-08** | No Ed25519 `RemoteClient` identity key rotation in protocol v0 (`ADR-003`) | **Medium** | **Low** | *Implement a strong identity foundation* (eliminate long-term static credentials); Key management |
| **WA-SEC-09** | Undefined `SEC-11` denial-storm threshold `N`, missing IR playbooks, forensic clean-room, and prod canary detection | **Medium** | **Low** | *Prepare for security events*, *Automate security best practices*; Detection & Incident response |
| **WA-SEC-10** | Raw TOTP master-seed handling in Fill Executor (`G-03`) & fail-closed regression risk | **Low** | **Low** | *Protect confidentiality*, *Shift left*; Data protection & Application security |

---

### 3.3 Detailed Security Findings & Concrete Remediations

#### `WA-SEC-01` — Confidential Computing / Enclave Gap vs. 1Password (`High` Risk · `High` Effort)
- **Gap:** Unlike 1Password for Agents (which decrypts inside an attested AWS Nitro Enclave and fills via extension), `ADR-002` F1 holds plaintext passwords and TOTP seeds in standard Fill Executor RAM. `PR_SET_DUMPABLE=0` and `mlock` mitigate unprivileged process inspection but do not protect against host-OS root compromise, hypervisor memory scraping, or privileged operator debugging.
- **Concrete Remediation:**
  1. **MVP (Short-Term):** Harden Fill Executor hosts as immutable, SSH-less, minimal-kernel nodes with strict RBAC (zero interactive prod access), memory-encrypted instance families (AMD SEV-SNP / Intel TDX where available), and signed DPA/privacy disclosure (`G-13`) explicitly scoping ephemeral RAM handling.
  2. **Post-MVP (P2/P3):** Either (a) migrate Fill Executor's `RemoteClient` + Noise decryption + credential buffer into an **attested Confidential VM / AWS Nitro Enclave** (binding KMS `kms:Decrypt` policy directly to enclave PCR0/PCR1/PCR2 attestation documents via `kms:RecipientAttestation:PCR0`), or (b) migrate to **`ADR-002` F2** (Bitwarden extension autofill) once `bitwarden/agent-access#167` ships.
- **Best-Practice Mapping:** *Protect confidentiality* ("keep people away from data"), *Infrastructure protection* (hardened immutable images, zero interactive access). **Cloud Tooling:** AWS Nitro Enclaves + KMS attestation policy / Azure Confidential VMs + Managed HSM / GCP Confidential Space + Cloud KMS.

#### `WA-SEC-02` — Shared Firecracker MicroVM Cross-Bot Session Blast Radius (`High` Risk · `Medium` Effort)
- **Gap:** `grokbot-platform-integration-analysis.md` (§3.1, §4.1) confirms all personal Bots of one user share a single Firecracker microVM and browser session. While `ADR-008` isolates CDP during `FillCredential`, once Bitwarden signs Bot A into a sensitive site (e.g., cloud console, banking, email), Bot B (or a prompt-injected routine running on the same account) immediately inherits those active browser session cookies.
- **Concrete Remediation:**
  1. **Browser Profile Partitioning:** Launch isolated Chromium user-data directories / browser contexts per `agent_id` (or per `conversation_id` for Bitwarden-authenticated sessions) inside the host-isolated browser namespace (`ADR-008`), so cookies minted by a Bitwarden fill are never shared across unrelated Bots.
  2. **Session Hygiene:** Auto-clear ephemeral browser cookies/storage for Bitwarden-filled origins on conversation end or Disconnect (mirroring `INV-3`), unless the user explicitly opts into persistent sessions for a named Bot.
  3. **Test Gate:** Extend `T-SEC-05b` with a cross-Bot cookie-isolation test verifying Bot B cannot read cookies/localStorage created by Bot A's `FillCredential`.
- **Best-Practice Mapping:** *Adopt zero trust* ("assume breach"), *Bulkhead / Segmentation* ("isolate components so a breach in one doesn't cascade").

#### `WA-SEC-03` — Unscoped `PeerStatus` Presence Oracle on `ap-relay` (`High` Risk · `Medium` Effort)
- **Gap:** `ADR-007` adds `PeerStatus(fingerprint) -> PeerStatusResponse { online: bool }` to `ap-relay`, but does not restrict *who* can query *which* fingerprint. Any client authenticated to the public `wss://` relay could probe arbitrary UserClient SHA-256 fingerprints to track user online/offline activity or enumerate active Bitwarden users.
- **Concrete Remediation:**
  1. **Restrict `PeerStatus` to Authorized Executors Only:** Require Fill Executors to authenticate to `ap-relay` over a dedicated private/mTLS internal listener (or present a short-lived signed service token) for `PeerStatus` queries; reject `PeerStatus` frames on the public internet-facing UserClient listener.
  2. **Pair-Scoped Presence:** Prefer `DeliveryFailed { destination, reason: "offline" }` on an authenticated `Send` or bind `PeerStatus` to previously observed `(remote_client_fp, user_client_fp)` pairs so even a compromised executor cannot enumerate arbitrary users.
  3. **Edge Protection:** Place `ap-relay` behind L7 WAF/DDoS protection with TLS 1.3 and strict WebSocket upgrade rate limits.
- **Best-Practice Mapping:** *Adopt zero trust*, *Gatekeeper* pattern, *Network security*. **Cloud Tooling:** AWS WAF + Shield / Azure Front Door WAF / GCP Cloud Armor.

#### `WA-SEC-04` — Internal Trust-Boundary Authentication (`BitwardenProvider ↔ Fill Executor` & `computerUse` Broker) (`High` Risk · `Medium` Effort)
- **Gap:** `SEC-9` requires authenticated/encrypted executor ↔ backend traffic, and `ADR-008` introduces a filtered `computerUse` RPC broker, but neither specifies how workload identities are issued/rotated or how per-call grant authorization is cryptographically bound. A lateral attacker in `BitwardenProvider` could invoke `FillCredential` for another user's `entry_id` if authorization relies solely on unverified request parameters.
- **Concrete Remediation:**
  1. **Short-Lived Workload mTLS:** Enforce SPIFFE/SPIRE or cloud-native workload identity mTLS with ≤ 24 h cert rotation on `BitwardenProvider ↔ Fill Executor` and `computerUse ↔ Filtered RPC Broker`.
  2. **Signed Capability Token (Valet Key):** Have `Tool Service` / `BitwardenProvider` pass a short-lived, HMAC/Ed25519-signed capability token binding `(user_id, conversation_id, agent_id, entry_id, expected_origin, target_browser_id, exp)` that the Fill Executor verifies before decrypting or typing.
  3. **Broker Fail-Closed Masking:** Enforce an explicit CDP command allow-list in the `computerUse` broker (blocking `Runtime.evaluate`, `DOM.getOuterHTML` on password/username nodes, `Debugger.*`, `Network.getResponseBody`) and require positive ack of active fill-window masking before `Fill Executor` types.
- **Best-Practice Mapping:** *Implement a strong identity foundation* (auto-rotating machine credentials), *Valet Key* & *Gatekeeper* patterns. **Cloud Tooling:** AWS IAM Roles Anywhere / Azure Managed Identities / GCP Workload Identity.

#### `WA-SEC-05` — Backup Cryptographic Erasure & Restore-Reactivation Gap (`High` Risk · `Medium` Effort)
- **Gap:** `ADR-003` honestly flags that deleting `remote_identity_enc`/`noise_state_enc` from the primary DB within ≤ 5 s on Disconnect does *not* erase database backups, and restoring a PITR snapshot could resurrect disconnected credentials.
- **Concrete Remediation:**
  1. **Append-Only Revocation Registry:** Maintain a separate, non-rolled-back `revoked_connection_ids` ledger (or external KMS/SSM/DynamoDB/Spanner revocation set) checked by Fill Executor on every cold start; any `connection_id` present in the revocation set is permanently refused even after a DB restore.
  2. **Per-Tenant / Periodic KMS Key Rotation + Crypto-Shredding Policy:** Document backup retention ceiling (e.g., ≤ 30 days) with encrypted backups and separate KMS key policies; obtain formal Security Owner sign-off on backup retention vs. FR-13 5 s live-revocation SLA before GA.
- **Best-Practice Mapping:** *Protect confidentiality*, *Data protection* (secure key management, automated data lifecycle). **Cloud Tooling:** AWS KMS + AWS Backup Vault Lock / Azure Key Vault + Immutable Vault / GCP Cloud KMS + Bucket Lock.

#### `WA-SEC-06` — Supply-Chain Stagnation, AGPLv3 Risk & `AutoApprove` Gap (`High` Risk · `Medium` Effort)
- **Gap:** `bitwarden/agent-access` is pinned at `v0.11.0` with no upstream commits for > 3 months (`G-04`), creating unpatched CVE exposure. Additionally, `aac listen` already includes an in-memory `ApprovalCache` (`AutoApprove { minutes }`), meaning receiving a `credential-response` does not prove fresh per-item human consent (`SEC-2`). Finally, accidental copying of code from `bitwarden/clients` or `bitwarden/server` (AGPLv3) would violate SpaceXSI/Marketplace licensing.
- **Concrete Remediation:**
  1. **Automated Supply-Chain Controls:** Pin all `bitwarden/agent-access` Rust crates by exact Git commit SHA in `Cargo.lock`; run `cargo-deny` (enforcing **Apache-2.0 / MIT / BSD allow-list**, hard-failing on any GPL/AGPL/LGPL dependency), `cargo-audit`, and CycloneDX/SPDX SBOM generation + SLSA/Sigstore artifact signing in CI (`T-SEC-12`).
  2. **Internal Fork Security SLA:** Establish an internal security-patch ownership policy for SpaceXSI's vendored `ap-relay` / `ap-client` fork (24 h triage for Critical CVEs, 7 d patch SLA) independent of upstream Bitwarden release cadence.
  3. **Align `SEC-2` Disclosure:** Document that `SEC-2` enforces *Grok Bot never auto-approves or caches credentials beyond TTL*, while UserClient-side approval policy (`AutoApprove` in `aac listen`) is explicitly controlled by the user.
- **Best-Practice Mapping:** *Protect integrity* (signed artefacts), *Shift left*, *Application security* (centralised dependency management, vulnerability tracking).

#### `WA-SEC-07` — Post-Restart 24-Hour Noise Replay Window (`Medium` Risk · `Low` Effort)
- **Gap:** `ap-noise` keeps `seen_nonces` in RAM only (`G-06`), while `MAX_MESSAGE_AGE` is 86,400 s (24 h). After an executor restart, a compromised relay can replay captured `TransportPacket`s from the last 24 hours. `ADR-003` defers `last_seen_timestamp` persistence to "Future Considerations."
- **Concrete Remediation:** Promote `last_seen_timestamp` high-water mark persistence to **MVP** in `provider_connection` (updated asynchronously alongside `noise_state_enc` on every received frame or rekey), and reject any post-restart frame with `timestamp <= last_seen_timestamp - CLOCK_SKEW_TOLERANCE` in addition to the active `proto_request_id` map guard.
- **Best-Practice Mapping:** *Apply security at all layers* (defense in depth), *Protect integrity*.

#### `WA-SEC-08` — No Ed25519 Identity Key Rotation (`Medium` Risk · `Low` Effort)
- **Gap:** Protocol v0 has no in-protocol Ed25519 identity key rotation (`ADR-003`), leaving `remote_identity_enc` static for the entire lifetime of a pairing.
- **Concrete Remediation:** Enforce a configurable maximum pairing age policy (e.g., 180–365 days advisory re-pair prompt, or immediate forced revocation on security incident) and track `paired_at` age in observability metrics until Protocol v1 adds key rotation.
- **Best-Practice Mapping:** *Implement a strong identity foundation* (eliminate indefinite static credentials).

#### `WA-SEC-09` — Anomaly Detection Thresholds, IR Playbooks & Prod Canary Detection (`Medium` Risk · `Low` Effort)
- **Gap:** `SEC-11` requires pausing a connection after "`> N` denied requests in 10 min" without specifying `N`, recovery unlock flow, or alerting. Furthermore, `09-test-plan.md` defines `T-SEC-01` only for CI, lacking production secret-leak detection, incident response playbooks, and security game days.
- **Concrete Remediation:**
  1. Fix concrete `SEC-11` thresholds: **`N = 5` denials in 10 min** → auto-pause connection (`paused_anomaly`), emit high-priority user notification + SIEM alert, require explicit user resume in Settings UI.
  2. Deploy a **synthetic canary account** in staging/prod running hourly Connect → Approve → Fill → Disconnect with rotating canary passwords (`CNRY-*`), alerting immediately if any canary string appears in log/trace/metric sinks (DLP/Macie/GuardDuty-equivalent).
  3. Author and test **3 Security IR Playbooks** before GA: (a) Suspected Fill Executor compromise (global kill switch + KMS key disable + forced grant zeroization), (b) Suspected `ap-relay` compromise/DoS, (c) Secret-leak-in-transcript containment (chat redaction + token burn + user rotation notice).
- **Best-Practice Mapping:** *Prepare for security events*, *Detection* (centralised logs, correlated alerts, automated remediation), *Incident response* (tested playbooks, forensic clean rooms, game days). **Cloud Tooling:** AWS GuardDuty + Security Hub + Macie / Azure Defender + Sentinel / GCP Security Command Center + DLP.

#### `WA-SEC-10` — Raw TOTP Master-Seed Exposure Risk in Fill Executor (`Low` Risk · `Low` Effort)
- **Gap:** `G-03` revealed `aac listen` returns raw `login.totp` seeds (Bare Base32 / `otpauth://` / `steam://`), meaning Fill Executor temporarily holds long-lived 2FA master secrets rather than single-use 30 s codes.
- **Concrete Remediation:** Inside Fill Executor, compute the 6–8 digit RFC 6238 code immediately upon receipt (or on `totp_only` invocation), wrap the raw seed in a `Zeroizing<Vec<u8>>` buffer that is scrubbed immediately after code derivation (or on TTL expiry), and enforce strict unit/fuzz tests on the `FR-17` fail-closed classifier (`TOTP_UNAVAILABLE`) so a raw seed can never be typed into a web form.
- **Best-Practice Mapping:** *Protect confidentiality*, *Shift left*.

---

## 4. Reliability Pillar Review

### 4.1 Per-Flow SLO / SLI / RTO / RPO Targets

Per `references/reliability.md`, reliability targets MUST be defined **per user flow**, explicitly accounting for external dependencies outside SpaceXSI's control (user's local `aac listen` process, user's Bitwarden vault server, third-party login websites).

| User Flow | Availability SLO (30-day) | Latency SLI / Target | Error Budget (30-day) | RTO | RPO | External / Soft Dependencies |
|-----------|---------------------------|----------------------|-----------------------|-----|-----|------------------------------|
| **1. Connect (PSK Pairing)** | **99.5%** (excluding user-side `aac` errors) | Pairing handshake p95 ≤ 3 s; card render p95 ≤ 500 ms | 3.6 h | ≤ 15 min | **0** (durable on `connected` commit) | User's `aac listen`, regional KMS, `ap-relay` |
| **2. Status (`GetCredentialProviderStatus`)** | **99.95%** | p95 ≤ 300 ms (`NFR-3`), p99 ≤ 600 ms (cached, zero UserClient RTT) | 21.6 min | ≤ 5 min | ≤ 45 s (cached heartbeat/presence staleness) | None on hot path (DB/cache + relay presence cache) |
| **3. Request + Approve (`RequestBitwardenLogins`)** | **99.5%** (Grok Bot + Relay path; excludes user denial/offline) | Approval-to-executor receipt p95 ≤ 2 s (`NFR-1`); hard timeout 180 s (`NFR-4`) | 3.6 h | ≤ 15 min | **0** for audit/grant metadata; volatile for pending RAM map | User's `aac listen`, Bitwarden vault server, human latency |
| **4. Fill (`FillCredential`)** | **99.5%** (infra path); **≥ 90%** form-submit success across target sites | p95 ≤ 4 s, hard timeout 15 s (`NFR-2`) | 3.6 h | ≤ 10 min | N/A (ephemeral in-memory grant; re-approve on crash) | Box browser, CDP broker, destination website DOM/SPA |
| **5. Disconnect / Revoke** | **99.95%** (security-critical path) | End-to-end key & grant destruction ≤ 5 s (`FR-13`) | 21.6 min | ≤ 5 min | **0** (durable revocation ledger) | Primary DB, Fill Executor (async tombstoning if shard unreachable) |

> [!NOTE]
> **Critical-Path vs. Degradable Flows:** **Disconnect/Revoke** and **Status** are Tier-1 critical paths (99.95%) because Disconnect is a security control and Status gates every sign-in routing decision (including 1Password and Secure Form). **Request+Approve** and **Fill** are Tier-2 (99.5%) because the `sign-in` skill provides immediate graceful degradation to **Secure Form** on any Bitwarden failure (`FR-15`).

---

### 4.2 Failure Mode Analysis (FMA)

| # | Component / Failure Mode | Probability | User Impact | Detection Signal | Mitigation & Self-Healing | Residual Risk |
|---|--------------------------|-------------|-------------|------------------|---------------------------|---------------|
| **FMA-1** | **SpaceXSI `ap-relay` outage** (node crash, AZ failure, DDoS, or network partition) | Medium | High — new approvals fail; `user_client_online` unknown | WS disconnect spike, `relay_unavailable_rate`, Prometheus `up == 0` | Multi-AZ active-active `ap-relay` cluster behind L4/L7 LB with cross-node routing backplane (`WA-REL-02`); Fill Executor reconnects with jittered exponential backoff (1–60 s); connections transition `connected → degraded`; `RequestBitwardenLogins` fails fast with `RELAY_UNAVAILABLE` → agent falls back to Secure Form. | Brief reconnect blip (5–15 s) during AZ failover; in-flight unacknowledged `Send` frames require retry/timeout. |
| **FMA-2** | **Regional Cloud KMS outage / throttling** | Low | Medium (cold-start) / Low (live) | `kms_decrypt_errors_total`, elevated KMS p99 latency | **Static stability:** live Fill Executor shards serve active connections from in-memory Noise cache with zero KMS calls (`ADR-003`). Cold-start/new pairings hit circuit breaker (`WA-REL-04`) and return `INTERNAL` (`retryable: true`, `next_action: "retry_after"`) without transitioning to `revoked`. | New pairings and newly-restarted shards cannot establish connections until KMS recovers. |
| **FMA-3** | **Fill Executor crash / OOM / rolling deploy** | Medium | Medium — active in-memory grants lost (`GRANT_GONE`) | Pod restart/OOMKill alert, health-check failure, `grant_gone_rate` | Graceful drain on deploy (stop accepting new requests, drain active fills/approvals up to 30 s); single-owner shard lease (`WA-REL-03`) transfers `connection_id` to healthy pod; Noise session auto-recovers from `noise_state_enc` in DB; lost grants return `GRANT_GONE` → agent re-requests or uses Secure Form. | Active unconsumed grants are intentionally volatile (`INV-3`); user must re-approve if crash occurs mid-flow. |
| **FMA-4** | **UserClient offline / locked / `aac` TUI crash / `bitwarden.rs` cached-session bug (`G-02`) / multi-device fan-out (`G-05`)** | High | Medium — approval cannot complete | `PeerStatus: offline`, `DeliveryFailed`, `approval_timeout_rate`, `duplicate_response_dropped` | `ap-relay` `PeerStatus`/`DeliveryFailed` returns immediate `USER_CLIENT_OFFLINE` (< 300 ms via cached status); first-terminal-response-wins deduplicates multi-device fan-out (`G-05`); independent 180 s executor timer prevents infinite wait; agent falls back to Secure Form (`FR-15`). | On stock external relays without `PeerStatus`, offline UserClient degrades to 180 s `APPROVAL_TIMEOUT`; `aac` v0.11.0 cached-session lock bug maps to `CREDENTIAL_NOT_FOUND` (`G-02`). |
| **FMA-5** | **Noise `Desynchronized`** (rekey gap > 1,024 intervals, DB rollback, split-brain write, or `aac` `#162` host-reboot `request_id` mismatch) | Low–Medium | High — connection permanently broken until re-pair | `noise_desync_total`, `revoked{reason="noise_desync"}` | Prevent split-brain via single-owner shard lease + optimistic concurrency (`version` column on `noise_state_enc`, `WA-REL-03`); on genuine `Desynchronized`, transition cleanly to `revoked` (`reconnect_required`), zeroize grants, notify user in Settings/card to re-pair (`G-11`). | Manual user re-pairing required because `psk_enc` is erased post-handshake (`ADR-003`). |
| **FMA-6** | **Browser SPA hang / late hydration / redirect / CDP broker stall / `ap-client` SDK hang (`#161`)** | High | Medium — fill times out or fails | `fill_timeout_total`, `cdp_broker_error_rate`, `no_login_form_rate` | 5 s `MutationObserver` wait + 15 s hard `FillCredential` timeout (`NFR-2`); independent `tokio::time::timeout` wrapping every `ap-client` call (`#161`, `WA-REL-04`); origin revalidation rejects redirects (`HOST_MISMATCH`); uncertain submit is never auto-retried (`ADR-002`); CDP broker circuit breaker + tab health probe (`WA-REL-08`). | Complex custom/canvas/cross-origin-iframe login forms return `UNSUPPORTED_PAGE` / `NO_LOGIN_FORM` → user hand-off or Secure Form. |

---

### 4.3 Fault Isolation, Bulkheads & Graceful Degradation

1. **Control-Plane vs. Data-Plane Separation (Static Stability):**
   - **Data Plane:** Live `Fill Executor ↔ ap-relay ↔ UserClient` WebSocket tunnels + in-memory decrypted Noise state + host-local CDP fill path. Must operate without synchronous calls to KMS or non-critical control-plane services.
   - **Control Plane:** `BitwardenProvider`, `provider_connection` CRUD, KMS decrypt on cold start, Settings UI, Audit writer.
   - **Rule:** If KMS or Audit-log indexing degrades, live Data Plane connections stay healthy; audit writes should buffer/queue asynchronously (with bounded drop-to-DLQ only if storage is down, alerting immediately) rather than blocking `Disconnect`.
2. **Bulkhead Partitioning:**
   - **Executor Shards (Cells):** Partition Fill Executor horizontally by `hash(connection_id) % N` with strict single-owner lease (`WA-REL-03`) so a crash or noisy neighbor affects at most `1/N` of regional connections.
   - **Per-Connection & Per-User Concurrency Caps (`NFR-6`):** Max 3 pending requests/connection, max 5 logins/request, max 20 `credential-request`/h/connection, max 60 `FillCredential`/h/user, enforced at both `BitwardenProvider` and `ap-relay`.
   - **Provider Bulkhead (`ADR-009`):** `BitwardenProvider` executes in an isolated worker pool/circuit breaker so a Bitwarden outage cannot degrade `OnePasswordProvider` or `Vault` flows (`NFR-14`).
3. **Graceful Degradation Ladder:**
   - Level 0 (Nominal): Bitwarden SpaceXSI relay with `PeerStatus` + isolated Fill Executor.
   - Level 1 (External stock relay): `user_client_online: null`; `degraded` reflects relay WS health only (`ADR-007`).
   - Level 2 (KMS transient outage): Live connections continue via RAM Noise cache; cold starts return `INTERNAL (retryable: true)`.
   - Level 3 (Bitwarden / Relay / UserClient unavailable): Deterministic error code + `next_action: "use_secure_form"` (`FR-15`) → agent seamlessly falls back to Secure Form or live hand-over.
   - Level 4 (Emergency Kill Switch): `credential_provider_bitwarden = false` disables new requests and zeroizes all active grants while preserving paired DB rows for rapid recovery (`09-test-plan.md` §9.9).

---

### 4.4 Reliability Gap Register (`WA-REL-01` – `WA-REL-08`)

| ID | Gap Title | Risk | Effort | Well-Architected Mapping (`references/reliability.md`) |
|----|-----------|------|--------|-------------------------------------------------------|
| **WA-REL-01** | Missing per-flow SLO, SLI, error budget, RTO, and RPO targets | **High** | **Low** | *Design for business requirements* (per-flow targets, RTO/RPO, external dependencies) |
| **WA-REL-02** | Stateful `ap-relay` SPOF: missing multi-AZ topology, cross-node routing/presence backplane, and graceful drain | **High** | **Medium** | *Design for resilience* (multi-AZ redundancy), *Bulkhead isolation*, *Health endpoint monitoring* |
| **WA-REL-03** | Fill Executor sharding lacks single-owner lease & optimistic concurrency, risking Noise state split-brain (`Desynchronized`) | **High** | **Medium** | *Workload architecture* (idempotency, state consistency), *Design for recovery*, *Bulkhead isolation* |
| **WA-REL-04** | Missing circuit breakers, backpressure, and hard `tokio::time::timeout` wrapper around `ap-client` (`#161` hang) | **High** | **Low** | *Circuit breaker*, *Throttling*, *Retry with exponential backoff*, *Design for resilience* |
| **WA-REL-05** | Cold-start KMS recovery thundering herd & bimodal failover behavior after KMS/relay recovery | **Medium** | **Medium** | *Static stability*, *Do constant work*, *Queue-based load levelling* |
| **WA-REL-06** | Unrecoverable Noise `Desynchronized` & upstream `aac` `#162` reboot desync lack proactive user notification | **Medium** | **Low** | *Design for operations* (actionable alerts), *Graceful degradation* |
| **WA-REL-07** | Under-specified Chaos Engineering & Game-Day plan (no hypotheses, blast-radius guardrails, or restore drills) | **Medium** | **Low** | *Failure management* (chaos engineering, game days, periodic recovery drills) |
| **WA-REL-08** | Missing health-check / self-healing probe for filtered `computerUse` CDP broker & hung browser renderers | **Low** | **Low** | *Health endpoint monitoring*, *Self-healing* |

---

### 4.5 Detailed Reliability Findings & Concrete Remediations

#### `WA-REL-01` — Per-Flow SLO / SLI / RTO / RPO Targets (`High` Risk · `Low` Effort)
- **Gap:** `04-requirements.md` specifies latency NFRs and scale (10k connections/region) but omits per-flow availability SLOs, error budgets, RTO, and RPO. Without per-flow SLOs, alerting thresholds and multi-AZ investments cannot be justified or measured.
- **Concrete Remediation:** Adopt the per-flow SLO/SLI/RTO/RPO table in **§4.1** into `04-requirements.md` and wire multi-window burn-rate alerts (e.g., 2% error-budget burn in 1 h = page; 5% in 6 h = ticket) into Prometheus/Grafana (`NFR-9`).
- **Best-Practice Mapping:** *Design for business requirements*, *Drive decisions using data*.

#### `WA-REL-02` — Multi-AZ `ap-relay` HA, Cross-Node Presence & Graceful Drain (`High` Risk · `Medium` Effort)
- **Gap:** Stock `ap-relay` routes WebSockets via an in-memory map on a single process. Running ≥ 2 replicas across AZs for 10k connections/region (`NFR-7`) breaks `Send` delivery and `PeerStatus` whenever the `Fill Executor` connects to Node A and the `UserClient` connects to Node B.
- **Concrete Remediation:**
  1. Deploy `ap-relay` across **≥ 3 Availability Zones** per region behind an L4/L7 WebSocket-capable load balancer with `/healthz` (liveness) and `/readyz` (readiness).
  2. Add a lightweight regional **Redis Cluster / NATS JetStream** pub/sub + presence registry so any `ap-relay` node can route `Send` frames to the node holding `destination`'s WebSocket and answer `PeerStatus` accurately across nodes (or route deterministically via consistent hashing on `fingerprint` at the edge proxy).
  3. Implement **graceful shutdown draining**: on `SIGTERM`, mark `/readyz` unhealthy, send WebSocket `Close(1001 Going Away)` with jittered stagger (0–30 s) so clients reconnect smoothly without a reconnect storm.
- **Best-Practice Mapping:** *Deploy across multiple locations*, *Health endpoint monitoring*, *Scale horizontally*. **Cloud Tooling:** AWS NLB/ALB + ElastiCache / Azure Load Balancer + Redis / GCP Cloud Load Balancing + Memorystore.

#### `WA-REL-03` — Fill Executor Single-Owner Shard Lease & Optimistic Concurrency (`High` Risk · `Medium` Effort)
- **Gap:** `NFR-7` states Fill Executor is horizontally shardable by `connection_id`, but Noise `PersistentTransportState` has monotonically advancing 24-hour rekey counters. If two Fill Executor pods temporarily own the same `connection_id` during a rolling deploy or network partition, concurrent writes to `noise_state_enc` will desynchronize the Noise counter and permanently revoke the user's connection (`E-11`).
- **Concrete Remediation:**
  1. Enforce **single-owner shard leases** (e.g., Kubernetes StatefulSet / consistent-hash ring backed by etcd/DB lease with fencing token) so at most one Fill Executor pod holds an active WebSocket per `connection_id`.
  2. Add an **optimistic concurrency `state_version bigint` column** to `provider_connection`; `UPDATE ... SET noise_state_enc = ..., state_version = state_version + 1 WHERE connection_id = $1 AND state_version = $2`. On version conflict, immediately close the stale pod's WebSocket without overwriting DB state.
  3. On pod shutdown, drain in-flight `FillCredential` calls (up to 15 s) before releasing the shard lease.
- **Best-Practice Mapping:** *Make mutating operations idempotent*, *Bulkhead isolation*, *Design for recovery*.

#### `WA-REL-04` — Circuit Breakers, Backpressure & `ap-client` `#161` Hang Isolation (`High` Risk · `Low` Effort)
- **Gap:** Upstream issue `#161` causes `ap-client` to hang indefinitely when a relay accepts TCP/WS but stops responding. Without independent timeouts and circuit breakers around `ap-client`, KMS, and CDP, a single stalled dependency can exhaust Fill Executor worker pools and file descriptors.
- **Concrete Remediation:**
  1. Wrap **every** `ap-client` handshake and `credential-request` future in an independent `tokio::time::timeout` (handshake ≤ 15 s; approval ≤ `NFR-4` 180 s) that drops the inner future and cleans up state on expiry.
  2. Add **circuit breakers** (open after 5 consecutive failures or > 50% error rate over 30 s; half-open probe every 15 s) on: (a) Fill Executor → Regional KMS cold-start calls, (b) Fill Executor → `ap-relay` reconnect loops, and (c) Fill Executor → CDP broker.
  3. Enforce bounded internal channels/queues with explicit load shedding (`RELAY_UNAVAILABLE` / `INTERNAL` with `retryable: true`) rather than unbounded memory growth.
- **Best-Practice Mapping:** *Circuit breaker*, *Throttling*, *Design for resilience*.

#### `WA-REL-05` — Thundering Herd Prevention on KMS / Relay Recovery (`Medium` Risk · `Medium` Effort)
- **Gap:** When a regional KMS or `ap-relay` outage recovers, up to 10,000 connections attempting simultaneous WebSocket reconnects and `kms:Decrypt` calls can trigger KMS API throttling (`ThrottlingException`) and cascading reconnect failures (bimodal behavior).
- **Concrete Remediation:**
  1. Apply **full jitter** to all reconnect and KMS retry backoffs (`sleep = random(0, min(60s, base * 2^attempt))`).
  2. Rate-limit cold-start connection hydration per Fill Executor shard (e.g., token bucket of 50 `kms:Decrypt`/s/shard) and monitor regional KMS TPS quotas (`Foundations`: know and monitor service quotas).
  3. Lazy-hydrate `noise_state_enc` on first activity or staggered background sweep rather than eagerly decrypting all 10k idle connections at pod boot.
- **Best-Practice Mapping:** *Static stability*, *Do constant work*, *Know your service quotas/limits*, *Retry with exponential backoff*.

#### `WA-REL-06` — Proactive Notification on `noise_desync` / `aac` `#162` (`Medium` Risk · `Low` Effort)
- **Gap:** When a connection transitions to `revoked` (`noise_desync` or 3 consecutive auth failures from `#162`), the user only discovers the outage on their next agent login attempt.
- **Concrete Remediation:** Emit a non-secret out-of-band notification (Settings badge / email / in-app banner) whenever a connection transitions to `revoked` (`reconnect_required`), explaining that Bitwarden needs a 30-second re-pair and linking directly to Settings > Connect apps > Bitwarden.
- **Best-Practice Mapping:** *Design for operations* (prioritised, actionable alerts).

#### `WA-REL-07` — Formal Chaos Engineering & Game-Day Plan (`Medium` Risk · `Low` Effort)
- **Gap:** `09-test-plan.md` §9.1 lists four chaos scenarios in one line without steady-state hypotheses, abort conditions, DB backup/restore drills, or a recurring cadence.
- **Concrete Remediation:** Adopt the structured Chaos & Game-Day Plan in **§4.6** below, automate Scenarios C-1 through C-5 in staging CI/nightly runs, and run quarterly live Game Days (including backup-restore + revocation-ledger verification).
- **Best-Practice Mapping:** *Improve through game days and chaos engineering*, *Back up all data; test restore regularly*. **Cloud Tooling:** AWS Fault Injection Simulator / Azure Chaos Studio / LitmusChaos.

#### `WA-REL-08` — CDP Broker Health Probe & Renderer Self-Healing (`Low` Risk · `Low` Effort)
- **Gap:** If the box browser's Chromium renderer hangs or the filtered `computerUse` CDP broker deadlocks during a fill, `FillCredential` times out at 15 s without an automated self-healing path to recycle the unhealthy browser process.
- **Concrete Remediation:** Expose a lightweight `/healthz` probe on the filtered `computerUse` broker (verifying CDP Unix socket responsiveness) and trigger automated browser-context recycling after 2 consecutive `FILL_FAILED` / CDP-timeout errors on the same box (never retrying an uncertain submission automatically per `ADR-002`).
- **Best-Practice Mapping:** *Health endpoint monitoring*, *Self-healing*.

---

### 4.6 Chaos Engineering & Game-Day Plan

All chaos experiments run first in **Staging (with `login-lab` + Fake UserClient + fault-injection proxy)** and then in **Canary Production (≤ 1% traffic, synthetic canary accounts)** with automated abort if `Disconnect` p95 > 5 s, `Status` availability < 99.5%, or any canary secret appears in logs.

| ID | Fault Scenario | Steady-State Hypothesis | Injection Mechanism | Success / Recovery Criteria |
|----|----------------|------------------------|---------------------|-----------------------------|
| **C-1** | **Single-AZ `ap-relay` kill** | Active connections reconnect to surviving AZs; `Status` remains ≥ 99.95%. | Terminate 1 AZ's `ap-relay` pods (AWS FIS / Chaos Studio / `kubectl delete`). | Reconnect completes within ≤ 30 s with jitter; zero `revoked` transitions; `PeerStatus` accurate across remaining AZs. |
| **C-2** | **Regional KMS blackhole (10 min)** | Live paired connections continue approving & filling normally (static stability). | Drop/503 egress to KMS endpoint from Fill Executor subnet. | 100% of live connections succeed via RAM Noise cache; cold-start requests return `INTERNAL (retryable: true)` within ≤ 2 s; zero false `revoked` states. |
| **C-3** | **Fill Executor OOMKill mid-grant & mid-fill** | Shard lease transfers cleanly; Noise state recovers without desync. | `SIGKILL` active Fill Executor pod while 10 grants are `pending`/`granted`. | Surviving pod acquires lease ≤ 10 s; old grants return `GRANT_GONE`; new requests succeed on recovered Noise state; 0 canary leaks in crash artifacts (`T-SEC-01`). |
| **C-4** | **Relay silent-drop / hang (`#161`) & frame replay (`T-SEC-04`)** | Executor enforces 180 s timeout without resource leak; replayed frames dropped. | Fault-injection proxy blackholes frames after WS accept, then replays captured `TransportPacket`s after executor restart. | Request terminates at 180 s with `APPROVAL_TIMEOUT`; zero leaked tasks/FDs; replayed frames dropped (`replay_dropped_total` increments). |
| **C-5** | **DB PITR restore after Disconnect (`WA-SEC-05`)** | Restored backup cannot reactivate a disconnected connection. | Disconnect canary connection, restore DB snapshot taken 5 min prior, restart Fill Executor. | Revocation ledger blocks re-hydration; connection stays `disconnected` and cannot send `credential-request`. |
| **C-6** | **Quarterly Game Day (Security + Reliability)** | On-call executes Emergency Kill Switch & `ap-relay` regional failover within RTO. | Live tabletop + staging drill rotating on-call engineers. | Kill switch zeroes all grants within ≤ 5 s; `sign-in` skill seamlessly routes 100% of users to Secure Form; post-mortem updates runbooks within 5 business days. |

---

## 5. Architectural Trade-Off Analysis

| Trade-Off Axis | Decision in `grokbot-bitwarden` | Pillar Favored | Pillar Traded | Validation & Revisit Trigger |
|----------------|---------------------------------|----------------|---------------|------------------------------|
| **Security vs. Reliability** | Erase `psk_enc` immediately after pairing (`ADR-003`) | **Security** (forward secrecy) | **Reliability** (`noise_desync` requires manual user re-pair) | **Appropriate** (Security > Reliability). Mitigate probability via `WA-REL-03` single-owner shard leases. Revisit if Protocol v1 adds automated re-key recovery. |
| **Security vs. Speed-to-Market / Cost** | Ship isolated Fill Executor F1 (`ADR-002`) before Nitro Enclave or F2 extension | **Speed-to-Market / Cost** | **Security** (transient plaintext in SpaceXSI RAM vs. 1Password enclave) | **Conditionally Appropriate** *only* with `ADR-008` CDP isolation, `WA-SEC-02` cookie partitioning, and signed DPA. Revisit at P2 (Nitro Enclave) or when `bitwarden/agent-access#167` ships (F2). |
| **Reliability vs. Simplicity / Cost** | Self-host multi-AZ hardened `ap-relay` with Redis/NATS backplane (`ADR-007`, `WA-REL-02`) | **Reliability & Security** (SLA, rate limits, `PeerStatus`) | **Simplicity & Cost** (24/7 ops + fork rebase) | **Mandatory** because `wss://ap.lesspassword.dev` is explicitly non-production (`G-04`). Revisit if Bitwarden launches an SLA-backed production relay. |
| **Security vs. Usability** | Mandatory fresh per-login JIT approval in `aac listen` CLI (`ADR-004`) | **Security** (human consent, 300 s TTL vs. 1Password 30 d) | **Usability** (CLI friction, no unattended routines in MVP) | **Appropriate** for MVP technical beta. Revisit when Bitwarden ships native desktop/mobile UI (`#166`) and P3 Secrets Manager (`ADR-005`). |

---

## 6. Prioritized Improvement Roadmap

| Phase | Target Window | Gap IDs to Close | Success Gate |
|-------|---------------|------------------|--------------|
| **Phase 0: MVP Release Blockers** | Pre-Stage 0 (Internal) | `WA-SEC-02`, `WA-SEC-03`, `WA-SEC-04`, `WA-SEC-05`, `WA-SEC-06`, `WA-REL-01`, `WA-REL-02`, `WA-REL-03`, `WA-REL-04` | All `T-SEC-01..13` + cross-Bot cookie test green; `cargo-deny` clean; multi-AZ `ap-relay` & shard-lease chaos tests (`C-1..C-5`) green; Security Owner sign-off on backup policy & DPA. |
| **Phase 1: Beta Hardening** | Stage 1 (1%–10% Opt-In Beta) | `WA-SEC-07`, `WA-SEC-09`, `WA-REL-05`, `WA-REL-06`, `WA-REL-07`, `WA-REL-08` | Prod synthetic canary running; `SEC-11` (`N=5/10m`) live; 3 IR playbooks + first Game Day (`C-6`) completed; SLO burn-rate dashboards live. |
| **Phase 2: Parity & Scale** | P2 / GA (100%) | `WA-SEC-01`, `WA-SEC-08`, `WA-SEC-10` | Nitro Enclave / Confidential VM attestation for Fill Executor (or migration to `ADR-002` F2 if `#167` ships); P2 TOTP fail-closed fuzz suite green; identity rotation policy enforced. |
