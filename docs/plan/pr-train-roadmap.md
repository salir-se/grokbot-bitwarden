# PR-Train Implementation Roadmap (`v0.1.0-rc.1`)

**Status:** v3 train approved on 2026-12-02; v4 extension direction requested by the user. Revised capability contracts and production activation remain proposed. Completed PR IDs are retained; this is not approval to deploy.
**Working Agreements:** [`AGENTS.md`](../../AGENTS.md)
**Target Release Candidate:** `v0.1.0-rc.1` (Track 1 Native Provider Stack + Track 2 Public Cloudflare MCP Companion)

---

## 1. Retained Decisions and Requested Target Revision

The original raw-CDP/host-plaintext decision is replaced by the requested target in [section 13](../spec/13-extension-autofill-profile.md) and [Proposed ADR-016](../adr/0016-extension-backed-approved-item-autofill.md). Accepted ADR bodies stay immutable; on acceptance, ADR-016 supersedes only affected clauses. Preserve unrelated Bun, local-first, CI, Cloudflare and metadata-discovery choices.

1. **Unified RC Scope:** Deliver **Track 1** (`ap-relay` + `fill-executor` + `e2e-tests`) and **Track 2** (`mcp-plugin`) together using the original 12 numbered steps plus the explicitly added PR-08a capability proof toward `v0.1.0-rc.1`. Real-vault production activation remains gated behind the feature flag (`credential_provider_bitwarden`, default off) until external fresh-human approval attestation and SpaceXSI platform boundaries are verified.
2. **Real GitHub PR per Step:** Each PR lives on its own branch (`feat/pr-NN-<slug>`), opens a real GitHub Pull Request via `gh pr create`, passes CI + user review, and merges to `main` before dependent PRs branch off it.
3. **Protocol v0 Interop Strategy (`PR-02`):** Implement the `Noise_NNpsk2_25519_ChaChaPoly_SHA256` handshake plus pinned custom `XChaCha20-Poly1305` transport and CBOR using permissive-licensed `@noble/*` primitives validated against checked-in deterministic golden test vectors from upstream `bitwarden/agent-access` v0.11.0, plus an optional local `aac` smoke test when the binary is present (keeping CI 100% native Bun with zero Rust toolchain overhead).
4. **Local-First Cloudflare Development (Wave 2):** Develop and test `ap-relay` and `mcp-plugin` 100% locally via the approved `wrangler dev` CLI boundary plus `wrangler deploy --dry-run` in CI until Cloudflare Account ID, D1, and KV IDs are provisioned for staging.
5. **Extension Receiver and Opaque Host Controller (`PR-08a` / `PR-08` / `PR-09`):** The restricted managed extension is Agent Access `RemoteClient`, approved-item decryptor and transient secret owner. The host `packages/fill-executor` remains a Bun Fill Controller using opaque grants/receipts only. Its private CDP can control the extension worker and trusted browser metadata, never carry credentials or type passwords. Bun builds/tests host and browser-safe TypeScript; the MV3 extension executes in Chromium without Bun/Node globals. No automatic host-plaintext fallback.
6. **Immediate Coverage & Discovery Inclusion:** Enforce the **>= 85% line/function coverage hard floor** (target **>= 95%**) in `bun run verify` and CI `code-check` immediately, and include opt-in two-stage metadata discovery (`SearchBitwardenItems` / `PR-10`) inside `v0.1.0-rc.1`.

---

## 2. PR Dependency Graph

```mermaid
flowchart LR
  subgraph W1["Wave 1: Core Security, Crypto & Storage"]
    PR01["PR-01\nOrigin/eTLD+1, TOTP,\nSchema Validators"]
    PR02["PR-02\nNoise NNpsk2 + CBOR\n& Golden Vectors"]
    PR03["PR-03\nD1/SQLite Repo &\nRetention Queries"]
  end

  subgraph W2["Wave 2: Cloudflare Edge (ADR-013)"]
    PR04["PR-04\nap-relay Durable Object\nWebSocket Hibernation"]
    PR05["PR-05\nAuthenticated PeerStatus\n& Retention Cron"]
    PR06["PR-06\nTrack 2 mcp-plugin\nStreamable HTTP"]
  end

  subgraph W3["Wave 3: Restricted Receiver, Controller and Harnesses (ADR-016)"]
    PR07["PR-07\nFakeUserClient (FUC)\n& login-lab Fixtures"]
    PR08A["PR-08a\nCapability, browser codec\n& key-bootstrap proof"]
    PR08["PR-08\nReceiver protocol + keys\n& opaque grant lifecycle"]
    PR09["PR-09\nExtension fill + receipts\n& Broker observation control"]
  end

  subgraph W4["Wave 4: Discovery, Canary E2E & RC"]
    PR10["PR-10\nSearchBitwardenItems\n(ADR-014 / US-16)"]
    PR11["PR-11\nFull Canary & Security\nRegression E2E Suite"]
    PR12["PR-12\nOTel, Runbooks &\nv0.1.0-rc.1 Gate"]
  end

  PR01 --> PR02 --> PR03
  PR03 --> PR04 --> PR05
  PR01 --> PR06
  PR02 --> PR07 --> PR08A --> PR08 --> PR09
  PR03 --> PR08A
  PR05 --> PR10
  PR09 --> PR10 --> PR11 --> PR12
  PR06 --> PR12
```

---

## 3. Detailed PR Train Specification

Every PR follows **strong TDD with BDD (`// Given` / `// When` / `// Then`)**, enforces **>= 85% coverage (target >= 95%)**, updates PRD + User Stories in the same PR for any user-visible change, registers cleanup issues for any new feature flag, and passes `bun run format && bun run verify` locally before pushing.

### Wave 1 — Core Security, Crypto & Storage Primitives

#### `PR-01` — `feat/pr-01-common-origin-totp-validators`
- **Packages:** `packages/common`
- **Deliverables:**
  - Strict HTTPS origin normalizer & eTLD+1 registrable-domain matcher (rejects non-HTTPS, IP literals, `data:`/`file:`/`about:`, embedded userinfo, malformed ports).
  - RFC 6238 TOTP URI/seed classifier & 6-digit code generator using `SecretBytes` (never logs or returns raw seeds).
  - Runtime schema validators synced to [`schemas/*.schema.json`](../../schemas/README.md).
- **Tests:** BDD unit + contract tests (`>= 95%` coverage), negative origin/scheme/TOTP-seed-zeroization cases.

#### `PR-02` — `feat/pr-02-protocol-v0-noise-cbor`
- **Packages:** `packages/common`
- **Deliverables:**
  - Agent Access Protocol v0 wire codec: `Noise_NNpsk2_25519_ChaChaPoly_SHA256` handshake, pinned custom `XChaCha20-Poly1305` transport, Ed25519 identity/challenge signing, and deterministic CBOR framing via permissive-licensed `@noble/*` packages.
  - Checked-in golden test vectors aligned to upstream `bitwarden/agent-access` v0.11.0 + optional local `aac` smoke test when `AAC_BIN` is set.
- **Tests:** Golden-vector contract tests, replay/nonce rejection, malformed CBOR rejection, `SecretBytes` zeroization checks.

#### `PR-03` — `feat/pr-03-d1-sqlite-repository`
- **Packages:** `packages/common`, `migrations/`
- **Deliverables:**
  - Adopt **Drizzle ORM (`drizzle-orm`, Apache-2.0) + Drizzle Kit (`drizzle-kit`, MIT)** following [`docs/architecture/database-migrations.md`](../architecture/database-migrations.md): define the canonical SQLite/D1 schema in TypeScript (`drizzle-orm/sqlite-core`), configure `drizzle.config.ts` targeting `migrations/`, and generate/verify immutable SQL migrations.
  - Typed SQLite/D1 repository (`drizzle-orm/bun-sqlite` locally, `drizzle-orm/d1` on Cloudflare Workers) for `provider_connection`, `connection_key_material`, `credential_grant`, `credential_notification`, `credential_audit`, and `revoked_connection_ids`.
  - Optimistic concurrency (`state_version`) preventing Noise split-brain, transactional notification outbox writes, revocation tombstone fencing, and batched 90-day audit / 30-day grant retention purges.
- **Tests:** In-memory `bun:sqlite` + Drizzle integration tests covering migrations, concurrent transitions, revocation restore fencing, and batched purges.

---

### Wave 2 — Cloudflare Edge Infrastructure

#### `PR-04` — `feat/pr-04-ap-relay-durable-object`
- **Packages:** `packages/ap-relay`
- **Deliverables:**
  - `PeerRelayDurableObject` using Cloudflare WebSocket Hibernation API to forward `Noise_NNpsk2` ciphertext frames blindly.
  - Frame size guard (`65,535 B`), per-IP / per-fingerprint rate limiting, and `<= 5` concurrent connections per fingerprint fan-out cap.
- **Tests:** Unit + actual local `wrangler dev`/workerd integration tests for blind forwarding, frame-size rejection, and fan-out caps.

#### `PR-05` — `feat/pr-05-ap-relay-presence-and-cron`
- **Status:** Merged as [#15](https://github.com/salir-se/grokbot-bitwarden/pull/15), main `8bd27b8`.
- **Packages:** `packages/ap-relay`
- **Deliverables:**
  - Private controller HTTP registration/revocation authenticated by Cloudflare runtime mTLS metadata plus per-controller Ed25519 signatures and configured owner scope. The unchanged §7.8 `PeerStatus` query/response remains on the authenticated receiver WebSocket, scoped to that receiver's paired UserClient/connection/epoch/session; no public HTTP fingerprint lookup is introduced.
  - Daily Cloudflare Cron Trigger executing one bounded native D1 repository retention batch and updating KV retention-job timestamp/counts; daily KV health is not the 45-second receiver presence cache or authorization.
- **Tests:** Dummy-tenant negative auth tests (Executor A cannot query UserClient B's presence) and Cron purge integration tests.

#### `PR-06` — `feat/pr-06-mcp-plugin-streamable-http`
- **Packages:** `packages/mcp-plugin`
- **Deliverables:**
  - Track 2 non-secret Streamable HTTP MCP endpoints on Cloudflare Workers (pairing guidance, connection status check, `SEC-5` leaked-token redaction on all inputs/outputs).
- **Tests:** Contract, smoke, and leaked-token redaction tests (`T-SEC-03`).

---

### Wave 3 — Restricted Extension Receiver, Opaque Host Controller and Local Harnesses

#### `PR-07` — `feat/pr-07-fake-user-client-and-login-lab`
- **Packages:** `packages/fake-user-client` (new, with C4 `README.md`), `packages/login-lab` (new, with C4 `README.md`)
- **Deliverables:**
  - Deterministic `FakeUserClient` (`FUC`) supporting approve, deny, timeout, locked, ambiguous, and `credential-discover` modes over `ap-relay`.
  - Local `login-lab` test site with standard login, multi-step SPA, TOTP, cross-origin iframe, GET-method form, and prompt-injection traps.
- **Tests:** Fixture smoke tests verifying every `login-lab` trap route and `FUC` response mode.

#### `PR-08a` — Capability, browser protocol and key-bootstrap proof (new bounded prerequisite)
- **Status:** Merged as [#16](https://github.com/salir-se/grokbot-bitwarden/pull/16), main `32c5a1b`; local synthetic qualification only. Preserve existing PR-08/09 IDs.
- **Delivered boundary:** buildable `@salir/gbb-browser-receiver`, browser-safe codec, actual Chromium/workerd encrypted sample flow, numeric tab identity and forced MV3 stop/start. All production bootstrap and fill remain refused. [Capability matrix](../spec/13-extension-autofill-profile.md#136-pr-08a-capability-evidence-and-unavailable-production-surfaces) records remaining gates; this is not completed hosted/Grok qualification.
- **Packages:** browser-safe `packages/common` imports, `packages/fill-executor` controller adapter and a proposed managed MV3 receiver artifact; any new package must have a C4 README.
- **Deliverables:**
  - Prove hosted-browser extension install/update/coexistence, private worker control, actual Chrome tab IDs vs CDP target IDs, receiver artifact/session identity and restart behavior using disposable sample items.
  - Prove pinned PSK/Noise/CBOR code runs in Chromium without Bun/Node globals, interoperates with the local relay and survives the documented MV3 lifetime model.
  - Define secure token ingress, receiver-only session-key bootstrap, externally administered key authority and authenticated controller channel. A manifest name/extension ID is not attestation.
  - Define internal capabilities/request/status/fill/revoke operations and bounded correlated receipts. Stock unsupported capabilities fail closed; a reviewed project-owned receiver is an alternative to waiting for upstream #167, not an already supported stock API.
- **Tests/evidence:** browser build/import test; real managed-browser sample smoke; wrong-build/owner/browser/epoch/channel negatives; fresh-approval cache/replay negatives; prototype key custody and restart/revoke evidence.
- **Exit:** record supported and unsupported capabilities and remaining Gates A–C. A failed production capability leaves native activation off but does not stop sample-only contract/receiver work or enable F1 fallback.

#### `PR-08` — Receiver protocol, key bootstrap and opaque grants (revised original step)
- **Status:** Merged as [#21](https://github.com/salir-se/grokbot-bitwarden/pull/21) at `be926209`, with full combined local gates and exact-main CI green. Functional local sample qualification only; production activation remains gated.
- **Bounded local delivery:** standalone opaque controller + independent Browser Host/authority, random recipient-sealed bootstrap, durable checkpoint/PSK retirement, short live-use leases, request reservation/epoch-bound wire IDs, transient grants, owner-managed denial policy and metadata-first revoke. [ADR-020](../adr/0020-independent-receiver-enrollment-and-live-leases.md) records the provisional local mechanism and production limits.
- **Packages:** `packages/fill-executor` host controller, browser receiver artifact and shared browser-safe protocol contracts.
- **Deliverables:**
  - Receiver owns Agent Access transport, approved-item decryption and transient memory. Controller/backend receive only opaque request/grant references, absolute expiry and allow-listed state/outcomes.
  - Implement the qualified key bootstrap/envelope mechanism with owner/connection/purpose/version binding, secure PSK ingress and independent authoritative restore/revocation fences. Preserve CAS, encrypted key-row lifecycle and immutable migrations; add fields only through generated additive migrations.
  - Correlate owner/conversation/agent/browser/receiver epoch/request/entry/revision. Bound status polling, stop on final decisions, enforce denial policy and fresh approval per release.
  - Receiver-only grants expire at original TTL (default 300 s, maximum 900 s); restart fences old grants/request IDs without reconstructing secrets from storage. Preserve one approved item's same-workflow intermediate stages only within that original TTL.
  - Replace the legacy host-plaintext `FillBackend` export and stub-only test with functional opaque controller ports. Real browser/process outcomes qualify only the local boundaries; production identity/approval and PR-09 input remain gated.
- **Tests:** BDD channel/capability contracts, real receiver protocol tests, cross-owner/epoch/replay negatives, approval policy, worker restart, TTL, remote cleanup outage and restored-DB independent authority tests.

#### `PR-09` — Extension fill and Browser Broker observation control (revised original step)
- **Packages:** managed receiver, `packages/fill-executor` controller/broker and `packages/e2e-tests`.
- **Deliverables:**
  - Extension fills via opaque operations, checking exact HTTPS origin, document/frame generation, safe password fields and form destination before each input/submit. Host private CDP never carries or types credential values.
  - Controller persists unique operation intent before dispatch; receiver deduplicates operations and returns bounded outcomes/cleanup receipts. Lost acknowledgment consumes the grant and returns `SUBMISSION_UNKNOWN` without replay.
  - Independent authority records a metadata-only pre-effect witness before signing the exact operation permit; restoring the appDB from before fill cannot erase possible-submission evidence. Canonical public `site`, `login`/`submit:true` defaults and exact outputs stay unchanged; stage selection and predecessor chaining remain private.
  - Broker excludes concurrent agent input and screenshot/DOM/accessibility/event observation. After possible input, maintain withholding through exact receiver continuation and verify final target discard; cleanup uncertainty or worker loss remains quarantined.
  - Local qualification uses fresh selected-origin targets with verified network/CSP policy before first navigation. After possible input, raw observations remain withheld; retain the exact fenced username/password workflow only until final target discard. This is not qualification of normal Grok Bot post-login browsing continuity; the [local fill decision](../adr/0023-local-receiver-fill-and-independent-effect-witness.md) records that limit.
- **Tests:** actual receiver plus Flashwright/login-lab: happy path, SPA/multi-step, same-origin frame and unsafe destination cases, navigation/focus/revoke/expiry races, concurrent observations/fills, submit-false residue and lost receipt/restart. `submitted` stays separate from site authentication success.
- **Local progress:** the actual compiled authority/controller/Browser Host HTTPS journey qualifies native/AJAX/delayed forms, original-TTL continuation, signature refusal and pre-operation app snapshot restore. Actual same-origin child frames, bounded open/nested Shadow DOM and frame/shadow combinations are covered with unsafe ancestor/overlay/focus negatives. The frozen Broker separately proves actual quiescence, echo exclusion, cancellation and quarantine. Targeted native qualification passed 96 assertions; reciprocal review found no additional confirmed material issue. Combined latest-main full gates passed 473 tests / 3,318 assertions with one optional health skip; root closure and normal hooks remain required. No production activation is inferred.

---

### Wave 4 — Two-Stage Discovery, Canary E2E & Release Candidate

#### `PR-10` — `feat/pr-10-search-bitwarden-items`
- **Packages:** receiver/controller, `packages/common`, independent `packages/key-authority`, managed `packages/fake-user-client` fixture and `docs/spec/`
- **Deliverables:**
  - Opt-in per-connection (`allow_item_name_discovery`, default `false`) `SearchBitwardenItems` returning ephemeral `bwi_<ULID>` handles (`<= 300 s`, max 10 items, `<= 30` queries/h, control-char sanitized `name`, registrable `hosts[]` only) wired into `RequestBitwardenLogins` (`item_ref`) with `FEATURE_UNAVAILABLE` fallback on stock Protocol v0.
  - Feature-flag cleanup/graduation issue for `allow_item_name_discovery`: [#26](https://github.com/salir-se/grokbot-bitwarden/issues/26); consent never becomes automatic.
  - Local managed implementation uses our versioned profile with independently persisted policy/quota and receiver-only raw IDs. Stock v0 remains unsupported with zero speculative extension traffic; scripted fixture decisions keep verified-human/production capabilities false. See [the evidence handoff](pr10-discovery-module-handoff.md).
- **Tests:** Full BDD acceptance tests covering `AC-16.1..AC-16.5`, with actual encrypted managed traffic, durable policy/quota and compiled browser/HTTPS selection-to-fill canary outcomes. Local fixture decisions do not close real-human approval gates.

#### `PR-11` — `feat/pr-11-canary-e2e-security-suite`
- **Packages:** `packages/e2e-tests`
- **Deliverables:**
  - Full automated security regression suite through the actual restricted receiver and private controller/broker channel against self-hosted Vaultwarden + `login-lab` + `FUC` + Flashwright: canary password/TOTP zero-leak verification across tool outputs, logs, DB, and transcripts (`T-SEC-01`), prompt-injection host-mismatch trap (`T-SEC-06`), denial-pause rate limiting (`SEC-11`), and `APPROVAL_POLICY_UNVERIFIED` gate verification (`SEC-2`).
- **Tests:** Full local browser/receiver canary outcome suite plus CI `e2e.yml`; include real pinned-client limitations, MV3 suspension/restart, request/status stop conditions, wrong receiver/epoch, lost acknowledgments and cleanup quarantine. Native activation still needs independent fresh-approval evidence; fake approvals are not a bypass.

#### `PR-12` — `feat/pr-12-observability-runbooks-rc1`
- **Packages:** `packages/ap-relay`, `packages/fill-executor`, `docs/runbooks/`, `.github/workflows/`
- **Deliverables:**
  - `SEC-1`-safe Tail Worker / OpenTelemetry structured telemetry (`gen_ai.conversation.id`, `gen_ai.tool.call.id`), SLO burn-rate alert configs, and the 5 operational runbooks (`RB-RELAY-01`, `RB-DESYNC-01`, `RB-CANARY-01`, `RB-KILL-01`, `RB-KMS-01`).
  - Receiver unavailable/version mismatch, artifact/channel integrity, key-bootstrap failure, remote revocation, extension recovery and emergency-stop runbooks; publish capability/support matrix and unresolved activation evidence.
  - Verified `wrangler deploy --dry-run` in CI and registered cleanup issue for `credential_provider_bitwarden`.
- **Outcome:** Capability-qualified repository candidate, explicitly distinguishing sample-only support from production-approved profiles, ready for `release-please` to cut **`v0.1.0-rc.1`**.

## 4. Existing PR checkpoint

Merged original steps: PR-01 ([#6](https://github.com/salir-se/grokbot-bitwarden/pull/6)), PR-06 ([#7](https://github.com/salir-se/grokbot-bitwarden/pull/7)) and PR-07 ([#5](https://github.com/salir-se/grokbot-bitwarden/pull/5)). Also merged after independent bug hunts, regression fixes, normal hooks and full verification: PR-02 [#8](https://github.com/salir-se/grokbot-bitwarden/pull/8), PR-03 [#10](https://github.com/salir-se/grokbot-bitwarden/pull/10), PR-04 [#11](https://github.com/salir-se/grokbot-bitwarden/pull/11), and independent connection guide [#9](https://github.com/salir-se/grokbot-bitwarden/pull/9). PR-05 [#15](https://github.com/salir-se/grokbot-bitwarden/pull/15) (`8bd27b8`) and PR-08a [#16](https://github.com/salir-se/grokbot-bitwarden/pull/16) (`32c5a1b`) are also merged. Infrastructure safeguards subsequently merged as [#17](https://github.com/salir-se/grokbot-bitwarden/pull/17) (`18e7d54`, qualified offline scanner hooks), [#14](https://github.com/salir-se/grokbot-bitwarden/pull/14) (`b46cd11`, verified artifact promotion) and [#18](https://github.com/salir-se/grokbot-bitwarden/pull/18) (`681cf72`, isolated promotion setup). PR-08 subsequently merged as [#21](https://github.com/salir-se/grokbot-bitwarden/pull/21) at `be926209`, followed by the standalone runtime inventory/evidence documentation in [#22](https://github.com/salir-se/grokbot-bitwarden/pull/22) and [#23](https://github.com/salir-se/grokbot-bitwarden/pull/23), main `2631fb2`. PR-09 is the local fill slice under final integration/qualification; PR-10/11/12 remain planned, with no future PR URL inferred. See [HANDOFF](HANDOFF.md) for combined-tree assurance, exact-commit CI and publication checkpoints.
