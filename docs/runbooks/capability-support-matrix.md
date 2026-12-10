# Capability & Support Matrix (`v0.1.0`)

**Status:** Canonical repository boundary reference (`main` / `v0.1.0` readiness)
**Vocabulary authority:** [`docs/vocabulary/README.md`](../vocabulary/README.md)
**Governing specs:** [`04-requirements.md`](../spec/04-requirements.md) · [`12-requirements-resolution.md`](../spec/12-requirements-resolution.md) · [`13-extension-autofill-profile.md`](../spec/13-extension-autofill-profile.md) · [Proposed ADR-028](../adr/0028-authenticated-grok-companion-integration.md)

---

## 1. Track Separation Summary

`grokbot-bitwarden` enforces a strict architectural separation between **Track 2 (Public MCP Companion Plugin)** and **Track 1 (First-Party Native Provider)**:

- **Track 2 (`packages/mcp-plugin`)** is a strictly **non-secret** Streamable HTTP companion for **Grok Bot** and **Cursor**. It provides pairing guidance, leaked-token text scrubbing (`SEC-5`), and authenticated owner-scoped live connection/metadata diagnostics plus bounded metadata-wait cancellation (`GCI-01`–`GCI-14`). It **never** holds vault secrets, never collects PSK/rendezvous tokens, never requests credentials, and never performs native browser autofill.
- **Track 1 (`packages/ap-relay`, `packages/fill-executor`, `packages/browser-receiver`, `packages/key-authority`)** implements the zero-plaintext-to-LLM Agent Access Protocol v0 tunnel and restricted MV3 Extension Credential Receiver for **Bitwarden logins** ("Bitwarden approved it and Grok Bot filled it"; **`submitted` is not `signed in`**).
- **Local sample qualification vs. Production Gates A–C:** Passing local tests with `FakeUserClient` (`FUC`), `login-lab`, and local KMS proves protocol and isolation mechanics on synthetic canary data (`CNRY-*`), **not** production readiness. Production native activation remains gated behind `CREDENTIAL_PROVIDER_BITWARDEN_ENABLED=false` until **Gates A–C** close (`#166`, `#167`, external FIPS 140-3 HSM Cloud KMS, and `NV-01..04`).

---

## 2. Capability Matrix

| Capability / Surface | Track | Phase | Local Sample / Repo Status | Production GA Status | Blocking Gate / Fail-Closed Behavior |
|---|---|---|---|---|---|
| **Public MCP guidance & scrubbing** (`bitwarden_pairing_guide`, `bitwarden_connection_status`, `bitwarden_scrub_text`) | Track 2 | MVP | **Supported** (unit/HTTP/contract tested in `packages/mcp-plugin`) | **Ready** once deployed per [Track 2 Deployment Runbook](./track2-companion-deployment-and-grok-verification.md) | No native secret access; `LEAKED_TOKEN_REJECTED` (`-32602`) on leaked tokens |
| **Authenticated owned MCP metadata** (`bitwarden_owned_connection_status`, `bitwarden_metadata_diagnostics`, `bitwarden_cancel_metadata_wait`) | Track 2 | MVP (`PR-14b`) | **Implemented / tested** via OAuth + `MetadataPort` fixtures | **Requires operator OAuth + metadata service provisioning & `T-GCI-14` Grok smoke** | Unauthenticated -> `HTTP 401`; missing scope -> `HTTP 403`; missing server `trustedContext` -> `MISSING_TRUSTED_CONTEXT` |
| **Loopback-only local metadata adapter** (`127.0.0.1` / `::1`) | Track 2 | Dev (`PR-14c`) | **Supported** (`MCP_LOCAL_ADAPTER_ENABLED=false` default) | **Dev-only** (never bound publicly or to `0.0.0.0`) | Strict `Host`/`Origin`/bearer checks; zero CDP/Broker/Shell access |
| **Native operations via Track 2 MCP** (`RequestBitwardenLogins`, `FillCredential`, `RequestBitwardenSaveLogin`, `SearchBitwardenItems`, pairing/PSK) | Track 2 | Forbidden (`GCI-05`) | **Explicitly refused** | **Permanently forbidden on Track 2** | Returns `NATIVE_OPERATION_FORBIDDEN` (`isError: true`, `isSafeToRetry: false`) |
| **`ap-relay` blind Noise forwarding & DO WebSocket Hibernation** | Track 1 | MVP (`PR-04`) | **Qualified locally** (`wrangler dev` + `aac` golden vectors) | **Blocked for native prod** (`APP_ENV=production` returns `503` on `/ws`) | Gates A–C; requires provisioned D1/KV/WAF and `APP_ENV` activation |
| **Managed presence (`/control/presence` mTLS + Ed25519) & daily retention Cron** | Track 1 | MVP (`PR-05`) | **Qualified locally** (synthetic mTLS/Ed25519 + D1 purge) | **Requires operator env provisioning & Gates A–C** | Empty `PRESENCE_AUDIENCE`/`PRESENCE_CONTROLLERS` fail closed (`403`) |
| **Native login request & restricted MV3 extension fill** (`RequestBitwardenLogins`, `FillCredential mode:"login"`) | Track 1 | MVP (`PR-08`–`PR-11`) | **Local sample qualified only** (`FUC` + `login-lab` + Chromium CfT) | **DISABLED (`CREDENTIAL_PROVIDER_BITWARDEN_ENABLED=false`)** | **Gate A** (`#166`, `#167` / SpaceXSI platform), **Gate B** (`NV-01..04` fresh approval, `PR-11`, `PR-13`), **Gate C** (external KMS, recovery) -> `FEATURE_DISABLED` / `APPROVAL_POLICY_UNVERIFIED` |
| **Metadata-only item discovery** (`SearchBitwardenItems`, `bwi_<ULID>`) | Track 1 | P2 (`PR-10`) | **Local managed fixture only** (`allow_item_name_discovery: false` default) | **DISABLED** (unsupported on stock `aac` v0.11.0 -> `FEATURE_UNAVAILABLE`) | Requires managed `credential-discover` UserClient + Gates A–C + [issue #26](../reference/feature-flags/allow-item-name-discovery.md) |
| **TOTP autofill** (`FillCredential mode:"totp_only"`) | Track 1 | P2 (`FR-17`) | Classifier unit-tested (`packages/common`) | **Unqualified / Disabled** | Returns `TOTP_UNAVAILABLE` / `FEATURE_UNAVAILABLE` in MVP login slice |
| **Sign-up / save login to Bitwarden** (`RequestBitwardenSaveLogin`) | Track 1 | P2 (`FR-16`) | Contract defined only | **Blocked** (requires Bitwarden Protocol v0/P2 write extension `D-3`) | Returns `FEATURE_UNAVAILABLE` (`next_action: use_vault_save_login`) |
| **Multi-connection & scoped policies** (`FR-18`, `FR-19`) | Track 1 | P2 / P3 | Schema/ID support only | **Deferred** (MVP supports 1 active connection per user) | Future phase after MVP Gates A–C |

---

## 3. Unresolved Track 1 Production Gates (Gates A–C)

| Gate | Blocker / Requirement | Reference | Current Evidence Status |
|---|---|---|---|
| **Gate A (Platform Baseline)** | SpaceXSI Firecracker host / Browser Broker API commitment + Bitwarden native approval UI (`#166`) & remote fill (`#167`) or approved first-party receiver profile | [`12-requirements-resolution.md`](../spec/12-requirements-resolution.md), [`11-gap-analysis-and-research.md`](../spec/11-gap-analysis-and-research.md) | Open — local sample harness only (`FUC` + local CfT) |
| **Gate B (Security & Interop)** | Fresh explicit human approval attestation (`NV-01`..`NV-04`, proving stock `aac listen` timed auto-approval cache is disabled/enforced), receiver channel attestation, real-client interop, `PR-11` & `PR-13` qualification | [`04-requirements.md` `SEC-2`](../spec/04-requirements.md), [`testing-strategy.md`](../architecture/testing-strategy.md) | Open — `APPROVAL_POLICY_UNVERIFIED` enforced against unverified profiles |
| **Gate C (Data, KMS & Recovery)** | External FIPS 140-3 HSM Cloud KMS (`ADR-0003`), data residency (`NFR-12`), DPA/privacy sign-off, 5 s live cleanup (`FR-13`), D1 backup restore reconciliation (`RB-KMS-01`) | [`RB-KMS-01`](./RB-KMS-01.md), [`ADR-0003`](../adr/0003-kms-envelope-encryption-pairing-session-keys.md) | Open — `LocalDevKms` hard-rejected in production |

## Optional decision-only CLI Preview

The [persistent CLI implementation](../../packages/cli/README.md) is behind `LOCAL_CLI_SOURCE_ENABLED=false` by default. Local unit/contract, PTY and packed Docker checks cover page handoff, classic unlock, decisions, approval modes and lifecycle bounds. They do not establish real Bitwarden Cloud profiles, other operating systems/terminals, production, credential delivery or registry publication. Graduation/removal is tracked in [issue #148](https://github.com/salir-se/grokbot-bitwarden/issues/148).
