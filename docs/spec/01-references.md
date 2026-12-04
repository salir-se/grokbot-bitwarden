# 1. Reference documentation

The original reference tables retain HTTP checks recorded on 2026-12-02; status 200 unless noted. Links that returned 404 were dropped (listed below). Section 1.10 adds the extension-flow research provenance and its limits; it does not extend the earlier HTTP-success claim to every new link.

## 1.1 Bitwarden: agent credential access (primary basis)

| Source | URL | Why it matters |
|--------|-----|----------------|
| Agent Access repo (README, CLI `aac`, SDKs) | https://github.com/bitwarden/agent-access | Open protocol + CLI + Rust SDK; `aac listen`/`connect`/`run`; Python/WASM/Rust examples; demo relay |
| Agent Access Protocol v0 (draft) | https://github.com/bitwarden/agent-access/blob/main/protocol-v0.md | Noise NNpsk2 tunnel, relay, pairing (rendezvous/PSK), CredentialRequest/Response, open items |
| Agent Access SECURITY.md | https://github.com/bitwarden/agent-access/blob/main/SECURITY.md | Disclosure channel (HackerOne) |
| Agent Access CONTRIBUTING / crate structure | https://github.com/bitwarden/agent-access/blob/main/CONTRIBUTING.md | Dev setup, crates, relay |
| Agent Access examples | https://github.com/bitwarden/agent-access/tree/main/examples | Python UniFFI, JS/WASM, Rust remote, OpenClaw skill |
| Agent Access `bitwarden.rs` provider | https://github.com/bitwarden/agent-access/blob/main/crates/ap-cli/src/providers/bitwarden.rs | Uses `bw get item` (raw `login.totp`, `uris.first()`, `notes: None`, 88-char `BW_SESSION` heuristic) |
| Agent Access `listen.rs` | https://github.com/bitwarden/agent-access/blob/main/crates/ap-cli/src/command/listen.rs | Interactive TUI `ApprovalCache` (`AutoApprove { minutes }`) |
| Agent Access `ap-relay` README | https://github.com/bitwarden/agent-access/blob/main/crates/ap-relay/README.md | Explicitly *"not hardened for production"*; default relay `wss://ap.lesspassword.dev` |
| Agent Access LICENSE | https://github.com/bitwarden/agent-access/blob/main/LICENSE.txt | Apache License 2.0 |
| Agent Access issues & releases | https://github.com/bitwarden/agent-access/issues | `v0.11.0` (2026-03-21); open issues #147–#149, #156, #161–#167 |
| Announcement blog (24 Mar 2026) | https://bitwarden.com/blog/introducing-agent-access-sdk/ | JIT, E2E, human-in-the-loop, alpha status |
| Bitwarden 2026 roadmap | https://bitwarden.com/blog/bitwarden-2026-product-roundup/ | Agent Access listed as March alpha |

## 1.2 Bitwarden: MCP, CLI, local APIs

| Source | URL | Notes |
|--------|-----|-------|
| Official MCP server | https://github.com/bitwarden/mcp-server | Wraps `bw` + Public API; returns secrets to the model; local-only warning |
| MCP server announcement | https://bitwarden.com/blog/bitwarden-mcp-server/ | Local-first; recommends local LLM |
| Password Manager CLI (incl. `serve`, session keys) | https://bitwarden.com/help/cli/ | `BW_SESSION`, `bw unlock`, `bw serve` (localhost:8087, origin protection) |
| `bw serve` anchor | https://bitwarden.com/help/cli/#serve | |
| Vault Management API (REST via `bw serve`) | https://bitwarden.com/help/vault-management-api/ | Item CRUD, generate, totp |
| CLI auth via personal API key | https://bitwarden.com/help/personal-api-key/ | `BW_CLIENTID`/`BW_CLIENTSECRET` log in but do **not** unlock |
| Vault timeout | https://bitwarden.com/help/vault-timeout/ | Auto-lock behaviour affecting UserClient availability |
| Two-step login | https://bitwarden.com/help/two-step-login/ | 2FA at `bw login` |
| Change client environment (self-hosted/EU URL) | https://bitwarden.com/help/change-client-environment/ | Server URL config on the UserClient |
| Server geographies (US/EU) | https://bitwarden.com/help/server-geographies/ | |
| Self-host an organization | https://bitwarden.com/help/self-host-an-organization/ | |
| Install on-premise (Linux) | https://bitwarden.com/help/install-on-premise-linux/ | |
| Data storage / encryption overview | https://bitwarden.com/help/data-storage/ | |

## 1.3 Bitwarden: Public API and organizations

| Source | URL | Notes |
|--------|-----|-------|
| Public API (org management only; not vault items) | https://bitwarden.com/help/public-api/ | Teams/Enterprise only; OAuth2 client credentials, `api.organization` scope |
| Organizations quick start (free org: 2 users, 2 collections) | https://bitwarden.com/help/getting-started-organizations/ | Invite -> Accept -> Confirm |
| Collections | https://bitwarden.com/help/about-collections/ | |
| Event logs | https://bitwarden.com/help/event-logs/ | Paid plans; relevant to audit |

## 1.4 Bitwarden: Secrets Manager (machine secrets, separate product)

| Source | URL |
|--------|-----|
| Overview | https://bitwarden.com/help/secrets-manager-overview/ |
| Quick start | https://bitwarden.com/help/secrets-manager-quick-start/ |
| Plans (Free: 2 users, 3 projects, 3 machine accounts) | https://bitwarden.com/help/secrets-manager-plans/ |
| Machine accounts | https://bitwarden.com/help/machine-accounts/ |
| Access tokens (`BWS_ACCESS_TOKEN`) | https://bitwarden.com/help/access-tokens/ |
| `bws` CLI | https://bitwarden.com/help/secrets-manager-cli/ |
| SDKs | https://bitwarden.com/help/secrets-manager-sdk/ |
| SDK repos | https://github.com/bitwarden/sdk-sm , https://github.com/bitwarden/sdk |

## 1.5 Bitwarden: browser extension, generator, TOTP, passkeys, security

| Source | URL |
|--------|-----|
| Browser auto-fill | https://bitwarden.com/help/auto-fill-browser/ |
| URI match detection | https://bitwarden.com/help/uri-match-detection/ |
| Password generator | https://bitwarden.com/help/generator/ |
| Integrated authenticator (TOTP) | https://bitwarden.com/help/integrated-authenticator/ |
| Storing passkeys | https://bitwarden.com/help/storing-passkeys/ |
| Log in and unlock with passkeys | https://bitwarden.com/help/login-with-passkeys/ |
| Passkey two-step login | https://bitwarden.com/help/setup-two-step-login-fido/ |
| Passkeys for decryption (PRF) | https://contributing.bitwarden.com/architecture/deep-dives/passkeys/implementations/relying-party/prf |
| SSH agent (future analogue of agent access) | https://bitwarden.com/help/ssh-agent/ |
| Security white paper | https://bitwarden.com/help/bitwarden-security-white-paper/ |
| Security FAQs | https://bitwarden.com/help/security-faqs/ |
| Clients source (browser ext, desktop, CLI) | https://github.com/bitwarden/clients |
| Server source | https://github.com/bitwarden/server |
| Pricing | https://bitwarden.com/pricing/ |
| Brand & Trademark Guidelines | https://bitwarden.com/brand/ | Open-source license ≠ trademark license; no logo without written agreement; "Bitwarden" capitalization |

## 1.6 1Password (for contrast / mirroring)

| Source | URL | Notes |
|--------|-----|-------|
| Introducing 1Password for Agents (22 Oct 2026; names Grok Bot as an integration) | https://1password.com/blog/1password-for-ai-agents | Agent proves identity with its own key; user approves on own device; Agentic Autofill fills, agent never sees secret |
| Third-party explainer of the same flow | https://unloc.tools/resource/1password-for-agents | Secondary source |
| 1Password developer docs / SDKs | https://developer.1password.com/docs/sdks/ | Plaintext-returning SDKs: contrast |
| Service accounts | https://developer.1password.com/docs/service-accounts/ | Headless token model: contrast |
| Connect server | https://developer.1password.com/docs/connect/ | Self-hosted REST: contrast |
| Developer support hub | https://support.1password.com/developer/ | |

## 1.7 Protocol and platform

| Source | URL |
|--------|-----|
| Model Context Protocol spec (2025-06-18) | https://modelcontextprotocol.io/specification/2025-06-18 |
| MCP tools section | https://modelcontextprotocol.io/specification/2025-06-18/server/tools |

## 1.8 Grok Bot internal references (read this session, not public)
- Tool schemas for `cursor.keychain`: GetCredentialProviderStatus, RequestOnePasswordConnect, RequestOnePasswordLogins, SetOnePasswordPreference, FillCredential, Vault (saved at `/cursor/stores/user/grok-bot/agents/8f2a0515-bf5c-4d79-a9dd-9cb2e4ce6ae7/assets/01M8T1EHCZE1QP19BQK09JBRDQ.txt`). Reproduced in essence in `02-current-state.md`.
- Skills `sign-in` and `vault`.

## 1.9 Dropped / not verifiable
| URL | Result |
|-----|--------|
| https://bitwarden.com/help/using-bitwarden-browser-extension/ | 404, dropped |
| https://bitwarden.com/help/organization-api-key/ | 404, dropped (org API key is described on the Public API page) |
| https://bitwarden.com/help/rate-limits/ | 404, dropped. Rate limits for Bitwarden services are therefore **not verified**; treated as A-10 in NFR-6 |
| https://bitwarden.com/help/passkeys/ | 404, dropped (use storing-passkeys) |
| https://bitwarden.com/help/bitwarden-send/ | 404, dropped |
| https://bitwarden.com/help/about-vault-items/ | 404, dropped |
| https://1password.com/product/autofill/ | 404, dropped |
| https://www.npmjs.com/package/@bitwarden/mcp-server | 403 to automated fetch; not verified, dropped (package name is confirmed by the repo's package.json) |

## 1.10 Extension-backed approval/fill references (2026-12-02)

| Source | Reference | What it supports / limit |
| --- | --- | --- |
| Official 1Password partner-preview extension API | [Extension API](https://www.1password.dev/agentic-autofill/partners/extension-api) | Reference initialization, restricted mode, request/status and opaque-reference fill operations. The [static research report](../analysis/extension-autofill-reference-analysis.md) records inspection provenance; this research pass could not reopen the API page through the web reader. It is not a Bitwarden API or native Grok Bot registration contract. |
| Official Browserbase integration guide | [Agentic Autofill](https://docs.browserbase.com/integrations/1password/agentic-autofill) | Rechecked 2026-12-02: extension-worker control over CDP, correlated approval/status, opaque entry reference, real Chrome tab ID and separate website destination checking. Its 1Password OAuth/key setup is provider-specific and not a Bitwarden requirement. Hosted upload/config examples do not prove Grok Bot compatibility. |
| Bell source, immutable revision | [bell-stack at b68d31789a8e2277ca23723df7dbe914a7063ec9](https://github.com/browserbase/bell-stack/tree/b68d31789a8e2277ca23723df7dbe914a7063ec9), [bridge](https://github.com/browserbase/bell-stack/blob/b68d31789a8e2277ca23723df7dbe914a7063ec9/server/onepassword/extension.ts), [login lifecycle](https://github.com/browserbase/bell-stack/blob/b68d31789a8e2277ca23723df7dbe914a7063ec9/server/onepassword/login.ts), [status](https://github.com/browserbase/bell-stack/blob/b68d31789a8e2277ca23723df7dbe914a7063ec9/docs/onepassword.md) | Pinned source analysis records verified-owner/request-entry correlation, encrypted opaque references, durable fill intent and guarded browser operations. Its personal integration remained disabled pending hosted extension coexistence/live proof at this revision; source tests do not establish production support. |
| Local bounded static inspection | [Extension Autofill Reference Analysis](../analysis/extension-autofill-reference-analysis.md) | 1Password Nightly 8.12.50.10, extension ID `gejiddohjgogedgjnonbofjigllpkmbf`, CRX SHA-256 `7849f22bcbebfed37d9693d6f9e162ec2b0f54dead451c2971022a0ac5047c44`; hashed member/byte anchors and Bell provenance. No third-party code execution, account connection, independent CRX signature verification, full heap-erasure or all-path cleanup proof. Proprietary implementation is not copied. |
| Current proposed adaptation | [Section 13](13-extension-autofill-profile.md), [ADR-016](../adr/0016-extension-backed-approved-item-autofill.md), [revised PR train](../plan/pr-train-roadmap.md) | Bitwarden PSK/Noise receiver, opaque host controller and capability/key-bootstrap gates. Project-owned internal operation names are proposals; stock Bitwarden extension support is not established by these references. |
