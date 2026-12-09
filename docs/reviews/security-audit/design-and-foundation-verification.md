# Security Audit & Design Verification Report

> Historical snapshot from 2026-12-02. Runtime packages now exist; its unimplemented-runtime statements and open-gate descriptions are not a current readiness assessment. See the [2026-12-09 scoped release-readiness follow-up](release-readiness-2026-12-09.md) for revalidation and remaining evidence gaps.

**Methodology:** [`cloudflare/security-audit-skill`](https://github.com/cloudflare/security-audit-skill) (MIT, installed in [`.agents/skills/security-audit/`](../../../.agents/skills/security-audit/SKILL.md)) — **Guidance / Focused Design & Foundation Verification Mode**.
**Date:** 2026-12-02
**Reviewed Commit:** `f4f534e` (`main`)
**Selected Domain Companions:**
- `AI-AND-LLM.md` (agent tool boundaries, `ADR-014` metadata discovery, action-confirmation binding)
- `PROTOCOLS-RPC-AND-MESSAGING.md` (Agent Access Protocol v0, `credential-discover`, `ap-relay` presence)
- `CLOUD-AND-DEPLOYMENT.md` (Cloudflare Workers/DO/D1/KV `ADR-013`, Firecracker Fill Executor `ADR-008`, `.mise.toml` / `.sops.yaml`)
- `DATA-ISOLATION-AND-LIFECYCLE.md` (tenant/owner binding, `SecretBytes` zeroization, D1 Time Travel restore vs. revocation)
- `SUPPLY-CHAIN-AND-RELEASE.md` (GitHub Actions CI/E2E/Release, Docker Compose, SOPS & license gates)

> **Scope & Partial-Coverage Notice:** Runtime service packages (`packages/ap-relay`, `packages/fill-executor`, `packages/mcp-plugin`) are not implemented yet. This verification audits (1) all active in-repo code, scripts, and CI/CD workflows, and (2) the specification and ADR architecture (`docs/spec/*`, `docs/adr/0001..0014`). Following `cloudflare/security-audit-skill` rules, **only `confirmed` source-grounded defects receive severity**; unresolved deployment/runtime/protocol dependencies are recorded as **`needs_validation` with no severity**, and this audit does not modify target source.

---

## 1. Executive Summary

| Classification | Count | Status | Summary |
|---|---:|---|---|
| **`confirmed` (Medium)** | 3 | **All Remediated** | `FIND-01` (`SecretBytes` ES `#buffer` + `[Symbol.for("nodejs.util.inspect.custom")]`); `FIND-02` (`BW_SESSION` `+`/`/` lookaround + case-insensitive rendezvous redaction); `FIND-03` (`check-sops-secrets.ts` recursive leaf-value validation, root-relative allowlist, `dot: true`). |
| **`confirmed` (Low)** | 1 | **Remediated** | `FIND-04` (all GitHub Actions pinned to 40-char commit SHAs; `vaultwarden/server:alpine` pinned to immutable `@sha256:` digest; Dependabot enabled). |
| **`needs_validation`** *(no severity)* | 4 | **Open Gates** | Protocol v0 `SEC-2` fresh-human approval attestation (`RES-01`); Cloudflare Worker `PeerStatus` Fill Executor authentication & tenant scoping; org-vault indirect prompt injection hardening in `SearchBitwardenItems` `name` field (`ADR-014`); D1 Time Travel restore vs. KMS key-destruction propagation SLA. |

---

## 2. Confirmed Findings (In-Repo Code, Scripts & CI)

### FIND-01 — `SecretBytes` leaks raw secret bytes through `Bun.inspect` / `console.log`
- **Status:** `confirmed` | **Severity:** **Medium**
- **Domain:** `DATA-ISOLATION-AND-LIFECYCLE.md` (*Analytics, logs, traces, and diagnostics as alternate readers*)
- **Source:** [`packages/common/src/secret.ts:6-53`](../../../packages/common/src/secret.ts#L6-L53)
- **Trust Boundary & Impact:**
  - *Intended control:* `SEC-1` / `INV-3` / `ADR-010` — `SecretBytes` must never serialize secret material into logs, error formatters, or diagnostics.
  - *Boundary failure:* `SecretBytes` overrides `toString()` and `toJSON()`, but omits `[Symbol.for("nodejs.util.inspect.custom")]()` (and `Bun.inspect.custom`). Any structured logger, error handler, or `console.log(secret)` in Bun/Node inspects the private `buffer: Uint8Array` field directly and prints the raw ASCII bytes of the password/key.
- **Bounded Local Reproduction:**
  ```bash
  bun -e 'import { SecretBytes } from "./packages/common/src/index.ts"; console.log(Bun.inspect(SecretBytes.fromUtf8("CNRY-inspect-leak-test")));'
  ```
  *Observed output:* `buffer: Uint8Array(22) [ 67, 78, 82, 89, 45, 105, ... ]` (plaintext canary bytes exposed).
- **Smallest Effective Fix:**
  - Implement `[Symbol.for("nodejs.util.inspect.custom")](): string { return "[REDACTED]"; }` on `SecretBytes` and store the backing `Uint8Array` in a true ES private field (`#buffer`, `#wiped`) so object property enumeration / `Object.keys` / `Bun.inspect` cannot access it.
  - Add a regression test in [`packages/common/test/common.test.ts`](../../../packages/common/test/common.test.ts) asserting `!Bun.inspect(secret).includes("67, 78")` and `Bun.inspect(secret) === "[REDACTED]"`.

---

### FIND-02 — `SEC-5` leaked-token redactor misses valid `BW_SESSION` keys starting with `+`/`/` and lowercase rendezvous codes
- **Status:** `confirmed` | **Severity:** **Medium**
- **Domain:** `DATA-ISOLATION-AND-LIFECYCLE.md` & `AI-AND-LLM.md` (*Sensitive context extraction*)
- **Source:** [`packages/common/src/redaction.ts:5-7`](../../../packages/common/src/redaction.ts#L5-L7)
- **Trust Boundary & Impact:**
  - *Intended control:* `SEC-5` (`G-07`, `T-SEC-03`) — detect and redact accidentally pasted `BW_SESSION` (88-char Base64) and `RendezvousCode` (`XXX-XXX-XXX`) before they enter transcripts, logs, or model context.
  - *Boundary failure 1:* `BW_SESSION_RE = /\b[A-Za-z0-9+/]{86}==/g` requires a word boundary `\b` before the first Base64 character. Because `+` and `/` are non-word characters (`\W`), any real 64-byte `BW_SESSION` key whose first Base64 character is `+` or `/` (probability `2/64 = 3.125%`) preceded by `=` or whitespace (`\W`) fails `\b` and passes unredacted.
  - *Boundary failure 2:* `RENDEZVOUS_CODE_RE = /\b[A-Z0-9]{3}-[A-Z0-9]{3}-[A-Z0-9]{3}\b/g` is case-sensitive; a user pasting `abc-123-xyz` while the connect card is active bypasses redaction.
- **Bounded Local Reproduction:**
  ```bash
  bun -e 'import { redactLeakedTokens } from "./packages/common/src/index.ts"; console.log(redactLeakedTokens(`BW_SESSION=+${"A".repeat(85)}==`).matched, redactLeakedTokens("code abc-123-xyz", { connectCardActive: true }).matched);'
  ```
  *Observed output:* `false false`.
- **Smallest Effective Fix:**
  - Replace `\b` on `BW_SESSION_RE` with explicit Base64 boundary lookaround: `/(?<![A-Za-z0-9+/])[A-Za-z0-9+/]{86}==(?![A-Za-z0-9+/=])/g`.
  - Make `RENDEZVOUS_CODE_RE` case-insensitive (`/\b[A-Za-z0-9]{3}-[A-Za-z0-9]{3}-[A-Za-z0-9]{3}\b/g`).
  - Add regression tests in [`packages/common/test/common.test.ts`](../../../packages/common/test/common.test.ts) covering `+`/`/`-prefixed `BW_SESSION` and lowercase rendezvous codes.

---

### FIND-03 — `scripts/check-sops-secrets.ts` permits partial plaintext secrets inside `*.enc.json`, subdir basename bypasses, and hidden dotfiles
- **Status:** `confirmed` | **Severity:** **Medium**
- **Domain:** `SUPPLY-CHAIN-AND-RELEASE.md` (*Build-context inclusion*) & `CLOUD-AND-DEPLOYMENT.md` (*Secret exposure across workload boundaries*)
- **Source:** [`scripts/check-sops-secrets.ts:7,17-40`](../../../scripts/check-sops-secrets.ts#L7-L40)
- **Trust Boundary & Impact:**
  - *Intended control:* Pre-commit (`lefthook`) and CI (`ci.yml`) gate preventing plaintext operator secrets from ever being committed under `secrets/`.
  - *Boundary failure 1 (Partial encryption):* Line 36 checks `content.includes("ENC[AES256_GCM,")` anywhere in the file rather than validating every leaf value outside the `sops` metadata key. A developer who edits `secrets/prod.enc.json` manually and adds `"CLOUDFLARE_API_TOKEN": "plaintext-token"` alongside one encrypted key passes `secrets:check` and commits a live credential.
  - *Boundary failure 2 (Basename skip):* `ALLOWED_PLAINTEXT` matches `relPath.split("/").pop()`, skipping any nested `secrets/prod/example.json`.
  - *Boundary failure 3 (Hidden dotfiles):* `glob.scan({ cwd: SECRETS_DIR })` omits `dot: true`, so `secrets/.env` or `secrets/.prod.json` is not scanned at all.
- **Smallest Effective Fix:**
  - Scan with `glob.scan({ cwd: SECRETS_DIR, dot: true })`.
  - Match `ALLOWED_PLAINTEXT` against exact root-relative `relPath` (`"README.md"`, `"example.json"`), never basename.
  - Recursively walk every property of `parsed` except top-level `"sops"` and assert every non-empty scalar leaf matches `/^ENC\[AES256_GCM,.*\]$/` (reject unencrypted strings/numbers/booleans).

---

### FIND-04 — Mutable major tags in GitHub Actions (including write-privileged `release.yml`) and mutable Vaultwarden Docker tag
- **Status:** `confirmed` | **Severity:** **Low**
- **Domain:** `SUPPLY-CHAIN-AND-RELEASE.md` (*Mutable and unbound build inputs*, *Automation identity overreach*)
- **Source:** [`.github/workflows/ci.yml:24-25,50-51,63-68`](../../../.github/workflows/ci.yml#L24-L68), [`.github/workflows/e2e.yml:33-40`](../../../.github/workflows/e2e.yml#L33-L40), [`.github/workflows/release.yml:7-20`](../../../.github/workflows/release.yml#L7-L20), [`infra/compose.local.yaml:9`](../../../infra/compose.local.yaml#L9)
- **Trust Boundary & Impact:**
  - *Intended control:* Immutable supply-chain provenance (`ADR-012`, `SEC-15`).
  - *Boundary failure:* Workflows pin third-party actions (`dorny/paths-filter@v4`, `jdx/mise-action@v4`, `googleapis/release-please-action@v5`, `actions/checkout@v7`, `actions/cache@v6`) by mutable major version tags rather than full 40-char commit SHAs. In `release.yml` (which holds `contents: write` and `pull-requests: write` on `main`), an upstream tag compromise directly gains repository write and release authority. Similarly, `infra/compose.local.yaml` pulls mutable `vaultwarden/server:alpine` in `e2e.yml`.
- **Smallest Effective Fix:**
  - Pin all GitHub Actions `uses:` references to full 40-character commit SHAs with trailing version comments (e.g., `googleapis/release-please-action@<sha> # v5`), and pin `vaultwarden/server:alpine@sha256:<digest>` in `infra/compose.local.yaml`.

---

## 3. Design & Architecture Verification (`needs_validation` — No Severity Assigned)

Per `cloudflare/security-audit-skill` rules, the following boundaries are architecturally sound in intent, but depend on unimplemented runtime code, external protocol extensions, or hosted cloud policy and therefore remain **`needs_validation`**:

### NV-01 — Protocol v0 fresh-human approval attestation (`SEC-2` / `RES-01`)
- **Domain:** `PROTOCOLS-RPC-AND-MESSAGING.md` (*Envelope and payload identity mismatch*) & `AI-AND-LLM.md` (*Action-confirmation and approval binding*)
- **Governing Docs:** [`docs/spec/04-requirements.md`](../../spec/04-requirements.md) (`SEC-2`), [`docs/spec/12-requirements-resolution.md`](../../spec/12-requirements-resolution.md) (`RES-01`)
- **Missing Fact / Blocker:** Stock `bitwarden/agent-access` (`aac listen` v0.11.0) includes an in-memory `ApprovalCache` (`AutoApprove { minutes }`) and Protocol v0 wire frames do not carry cryptographic proof of a fresh human prompt.
- **Validation Plan:** Keep production real-vault activation blocked (`APPROVAL_POLICY_UNVERIFIED`) until a pinned, reviewed UserClient profile disables timed/standing auto-approval and negative tests verify cached auto-approval is rejected.

### NV-02 — Cloudflare Durable Object `PeerStatus` endpoint authentication & tenant scoping (`ADR-007` / `ADR-013`)
- **Domain:** `CLOUD-AND-DEPLOYMENT.md` (*Trusted-proxy and mesh identity bypass*) & `PROTOCOLS-RPC-AND-MESSAGING.md` (*Peer identity to application-principal confusion*)
- **Governing Docs:** [`docs/adr/0007-self-hosted-hardened-ap-relay-with-presence.md`](../../adr/0007-self-hosted-hardened-ap-relay-with-presence.md), [`docs/adr/0013-cloudflare-first-production-infrastructure.md`](../../adr/0013-cloudflare-first-production-infrastructure.md)
- **Missing Fact / Blocker:** `packages/ap-relay` is not implemented yet. If the managed `PeerStatus` query route accepts unauthenticated requests or a shared static bearer token without verifying that the requesting Fill Executor's Ed25519 identity is paired with the queried `UserClient` fingerprint, any compromised executor or external caller could probe arbitrary users' online presence (cross-tenant oracle).
- **Validation Plan:** When implementing `packages/ap-relay`, require per-executor Ed25519 request signing (or Cloudflare Access mTLS service token + paired-fingerprint binding in Durable Object state) and add a dummy-tenant negative test proving Executor A cannot query UserClient B's presence.

### NV-03 — Indirect prompt injection via shared-organization vault item `name` in `SearchBitwardenItems` (`ADR-014` / `US-16`)
- **Domain:** `AI-AND-LLM.md` (*Indirect injection through retrieved or ingested content* & *Action-confirmation and approval binding*)
- **Governing Docs:** [`docs/adr/0014-metadata-discovery-vs-permission-gated-secret-release.md`](../../adr/0014-metadata-discovery-vs-permission-gated-secret-release.md), [`docs/spec/06-tool-contracts.md`](../../spec/06-tool-contracts.md) (`§6.3a`)
- **Missing Fact / Blocker:** `SearchBitwardenItems` returns login item `name` strings into LLM context. In a shared Bitwarden organization collection, a lower-trust org member who can edit an item's display name could embed prompt-injection text. Existing deterministic controls (`SEC-2` human approval, `SEC-6`/`SEC-7` exact origin + eTLD+1 match, `SEC-13` active-tab host binding, `AC-16.5`) prevent silent credential release to an attacker origin, but runtime sanitization of `name` is not yet implemented.
- **Validation Plan:** When implementing `SearchBitwardenItems`, strip ASCII/Unicode control characters and newlines from `name`, enforce `<= 120` chars, and verify via `AC-16.5` that an attacker-influenced `item_ref` cannot bypass `SEC-6`/`SEC-7` origin validation or `SEC-2` approval.

### NV-04 — Cloudflare D1 Time Travel restore vs. KMS key-destruction propagation (`SEC-10`)
- **Domain:** `DATA-ISOLATION-AND-LIFECYCLE.md` (*Restore reintroduces invalid state*)
- **Governing Docs:** [`docs/architecture/database-migrations.md`](../../architecture/database-migrations.md), [`docs/adr/0003-kms-envelope-encryption-pairing-session-keys.md`](../../adr/0003-kms-envelope-encryption-pairing-session-keys.md)
- **Missing Fact / Blocker:** `database-migrations.md` mandates `revoked_connection_ids` + KMS key destruction so D1 Time Travel cannot resurrect a revoked connection, but hosted D1 restore + KMS propagation latency (`<= 5 s`) cannot be observed until staging infrastructure is deployed.
- **Validation Plan:** Run a staging restore drill verifying that a revoked `bwc_` connection restored via D1 Time Travel fails closed on both `revoked_connection_ids` lookup and KMS decrypt.

---

## 4. Verified Strong Design Controls (No Defect Found)

The following trust boundaries in the current specification and ADRs pass `cloudflare/security-audit-skill` boundary review cleanly:
- **Two-Stage Discovery vs. Permission-Gated Release (`ADR-014`, `FR-28`, `SEC-20`, `US-16`):** Cleanly separates opt-in metadata lookup (`bwi_` `item_ref`, max 10 results, no secrets/raw `credentialId`) from explicit human approval (`SEC-2`) and single-use Grant fill (`bwg_`, `<= 300 s`, zeroized on fill).
- **Host-Side Fill Executor + CDP Namespace Isolation (`ADR-002`, `ADR-008`, `SEC-3`, `T-SEC-05b`):** Correctly keeps plaintext browser fill out of Cloudflare Workers and isolates browser CDP from the agent's Shell namespace.
- **Owner/Conversation/Agent Grant Binding (`SEC-16`, `AC-15.4`):** Tool-supplied `entry_id` / `item_ref` / `connection_id` alone never authorizes access; authenticated runtime context is required at every hop.
- **No-Secrets-In-Git Architecture (`ADR-011`, `docs/architecture/environment-and-secrets.md`):** Project-unique `.secrets/age.key` (git-ignored) + `secrets/*.enc.json` (SOPS) cleanly separates end-user vault credentials from operator infra secrets.
