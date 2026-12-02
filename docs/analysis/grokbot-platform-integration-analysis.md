# Grok Bot Platform Integration Analysis (from `Grokbot Application Integration Specification.pdf`)

Date: 2026-12-02.
Source: `.inbox/Grokbot Application Integration Specification.pdf` (21 pages, Google Docs export, current through December 2026).

---

## 1. Executive Summary

The platform specification reveals a **fundamental architectural split** in Grok Bot that directly governs what **SpaceXSI (first-party)** vs. **external developers (`salir-se` / community)** can build for Bitwarden:

1. **Privileged First-Party Partner Integrations (1Password for Agents model):**
   - **Not** built on MCP or public plugins.
   - Wired directly into Grok Bot's native sign-in hierarchy (`Vault` → `1Password` → `Secure Form` → live hand-over) and its managed Chromium browser inside the user's Firecracker microVM.
   - **No public SDK/API exists** for third-party developers to register native browser-autofill credential providers.
   - Therefore, our full native Bitwarden specification (`docs/spec/`, `ADR-001`..`ADR-009`) is strictly a **Track 1: First-Party / Partner Proposal** for SpaceXSI + Bitwarden.

2. **Public Developer Integrations (MCP + Cursor/Agent Plugin model):**
   - Built on **Cursor's shared connector backend, OAuth 2.1 plumbing, and per-user US-hosted Firecracker microVM**.
   - Combines a **Remote Streamable HTTP MCP server** (with `elicitation/create` and sandboxed `ui://` Interactive MCP Apps) + a **Plugin bundle** (`.cursor-plugin/plugin.json` or `plugin.json`, `mcp.json`, `skills/<name>/SKILL.md`).
   - Distributable immediately as a custom connector or via `grok.com/marketplace/submit-a-plugin` across Grok Bot, Cursor IDE, and Grok.
   - **Crucial limitation for Bitwarden:** Public MCP tool results return to the LLM context (violating `SEC-1` zero-plaintext-to-model for passwords), so a public plugin **cannot replicate zero-plaintext browser autofill**—but it **can** deliver a valid **Track 2 companion plugin** (pairing/status `ui://` cards, non-secret vault/org triage, or Secrets Manager metadata/env-injection workflows).

---

## 2. Deep-Dive: How 1Password for Agents Actually Works (vs. Bitwarden Spec)

The PDF documents the exact 4-layer architecture of 1Password for Agents (announced Oct 22, 2026; Partner preview with SpaceXSI/Grok Bot, Meta/Muse, Town):

| Layer | 1Password for Agents (Verified from PDF) | Bitwarden Integration (`docs/spec/` v2) | Competitive / Architectural Delta |
|-------|------------------------------------------|-----------------------------------------|-----------------------------------|
| **1. Pairing & Key Splitting** | OAuth 2.0 (RFC 9700); user device generates connection keyset encrypted with integration key; SpaceXSI gets integration key, 1Password servers never possess it. | Agent Access Protocol v0 `Noise_NNpsk2` with 129-char PSK token; KMS envelope-encrypted in SpaceXSI DB (`ADR-003`). | Both keep relay/cloud servers blind to plaintext. |
| **2. Local Approval** | Unlocked 1Password 8.12.42+ (macOS/Win/Linux/iOS/Android) + Grok Bot Desktop 0.75+ / Mobile 1.16+. **Approvals expire after 30 days.** | `aac listen` CLI TUI today (`#166` open for desktop/mobile). Per-login JIT approval with 300 s (max 900 s) memory TTL (`ADR-004`). | 1Password has far better native UX today; Bitwarden's JIT TTL is tighter than 1Password's 30-day approval window. |
| **3. Vault Scope & Regions** | **Personal / Private vaults ONLY.** Shared vaults, Business/Team accounts, passkeys, SSO, `1password.eu`, and `1password.ca` are **unsupported**. | **Free accounts, US & EU cloud, self-hosted (incl. Vaultwarden), and shared/org vaults ALL work** (`A-4`, `A-9`, `G-03`). | **Major Bitwarden differentiator:** Bitwarden unlocks EU, self-hosted, free-tier, and shared org vaults that 1Password for Agents does not support. |
| **4. Decryption & Fill** | **AWS Nitro Enclave** (Rust, attested via PCR0/PCR1/PCR2 + Rekor transparency log, `Noise_NX_25519_ChaChaPoly_SHA256`) decrypts item and delivers E2E to **1Password browser extension** inside Grok Bot's hosted Chromium. | Isolated SpaceXAI **Fill Executor** (`ADR-002` F1) drives box browser via isolated host-side CDP (`ADR-008`), with F2 slot for future Bitwarden extension (`#167`). | 1Password achieves true zero-plaintext in Grok Bot infra via Nitro Enclave + partner extension; Bitwarden MVP requires SpaceXAI Fill Executor + strict CDP isolation (`ADR-008`). |

---

## 3. Public Developer Platform Specification (Summary of Hard Constraints)

If building a public Grok Bot integration (Track 2 plugin / MCP connector), the following platform contracts from the PDF are mandatory:

### 3.1 Runtime & Networking
- **Default Transport:** Remote **Streamable HTTP** (`HTTP + SSE` legacy fallback only; `stdio` runs inside the user's shared Firecracker microVM and **cannot** render `ui://` MCP Apps).
- **Egress IPs:** Static shared egress ranges published at `https://cursor.com/docs/ips.json`.
- **Local Dev Tunneling:** Cloud servers reject `localhost` / RFC 1918 IPs. Use `ngrok http <port>` or Cloudflare quick tunnels (`*.trycloudflare.com` — **note:** Cloudflare quick tunnels break legacy SSE).
- **MicroVM Blast Radius:** All personal Bots of a single user share **one US-hosted Firecracker microVM** (shared `/workspace`, browser sessions, and `stdio` MCPs). Team Bots run on a separate dedicated computer.

### 3.2 OAuth 2.1 & Token Isolation
- **Token Storage:** OAuth access/refresh tokens stay strictly on **Cursor's connector backend** (never on the microVM). Refresh tokens are mandatory for multi-day tasks and scheduled routines.
- **Discovery Endpoints (unauthenticated):** `/.well-known/oauth-protected-resource` (RFC 9728) and `/.well-known/oauth-authorization-server` (advertising S256 PKCE, `"none"` auth method, RFC 8707 resource indicators, and DCR `registration_endpoint`).
- **Client Identification:** Supports DCR, CIMD (`https://cursor.com/oauth/mcp-client.json` — caveat: serves a ~12 KB CSP header), or pre-registered static `auth` block in `mcp.json` (no `redirect_uri` override).
- **Required Callback URIs:**
  - Grok Bot / Cloud / Web: `https://www.cursor.com/agents/mcp/oauth/callback` (must include `www.`)
  - Cursor Desktop (modern): `http://localhost:8787/callback`
  - Cursor Desktop / Legacy DCR: `cursor://anysphere.cursor-mcp/oauth/callback`
- **Static Auth Caveat:** Accept `Authorization: Bearer <token>` (not only `x-api-key`, which triggers OAuth negotiation in Grok Build).

### 3.3 MCP Primitives & Interactive `ui://` Apps
- **Supported:** `tools/list`, `tools/call` (`structuredContent`, `outputSchema`, `readOnlyHint`, `_meta.ui.visibility: ["app"]`), `elicitation/create` (in-chat confirm/form + URL-mode), `resources/read` (exclusively for `ui://` `text/html;profile=mcp-app` up to 8 MiB).
- **Unsupported:** `prompts/list` / `prompts/get` (use `SKILL.md` instead), `sampling/createMessage`, `resources/list` browsing, `resources/subscribe` / webhooks (planned post-beta).
- **`ui://` Sandbox & Gating:** Sandboxed iframe (`allow-scripts`), `_meta.ui.csp` (`https://` / `wss://` domains), inline-only (`displayMode: "inline"`). App-initiated `tools/call` scoped to originating server + `_meta.ui.visibility: ["app"]`; `readOnlyHint: true` runs without click; mutating calls, `ui/message` (prefill only, never auto-send), and `ui/open-link` require a recent user click.
- **Observability:** `params._meta` carries `gen_ai.conversation.id` (64-char) and `gen_ai.tool.call.id`.

### 3.4 Packaging, Testing & Marketplace Rules
- **Formats:** Open-standard Agent Plugin (`plugin.json` at root) or Cursor Plugin (`.cursor-plugin/plugin.json` with `variables` JSON Schema). Always put `mcp.json` at plugin root and use `${CURSOR_PLUGIN_ROOT}` (not `${PLUGIN_ROOT}`) for bundled executables.
- **Local Testing Caveat:** Grok Bot does **not** load `~/.cursor/plugins/local`; test live via custom remote HTTPS connector in Grok Bot Desktop (`Connect apps → Add a custom connector`) + Developer mode (`View logs`), and validate manifest packaging in Cursor IDE.
- **Deep Links:**
  - Public install: `https://x.ai/bot/plugin/<plugin-id>`
  - Team-private install: `grokbot://app/v1/plugin/add?id=<plugin-id>`
  - Prefilled prompt: `grokbot://app/v1/prompt?id=<bot-id>&text=<url-encoded>`
- **Marketplace Submission (`grok.com/marketplace/submit-a-plugin`) Legal Hard Gates:**
  - **Free distribution only** (external SaaS accounts remain separate).
  - **Permissive open-source licenses ONLY (MIT, BSD, Apache 2.0)** — **GPL, AGPL, and LGPL are strictly prohibited!**
  - **No AI/ML training** on Plugin Data; no selling/transferring Plugin Data; security disclosures to `legal@cursor.com`; Cursor brand rule ("Cursor", never "Cursor AI").

---

## 4. Direct Impact on Our `grokbot-bitwarden` Project

Cross-referencing this PDF against our specification (`docs/spec/`), ADRs (`docs/adr/`), and brainstorming analysis (`docs/brainstorming/`) yields **6 concrete updates and strategic conclusions**:

1. **Validates & Elevates `ADR-008` (Browser CDP Isolation) to Non-Negotiable:**
   - The PDF confirms that **all personal Bots of one user share a single Firecracker microVM** (including `/workspace`, browser sessions, and `stdio` MCPs).
   - Anything stored or exposed inside the microVM is accessible to every personal Bot on the account. Therefore, **Fill Executor (`ADR-002`) and browser CDP control-plane isolation (`ADR-008`) MUST live outside the agent-accessible microVM boundary** (host-side / Cursor connector backend).

2. **Strengthens the Business Case for Bitwarden in the Feature Request (`docs/spec/10-interim-and-feature-request.md`):**
   - 1Password for Agents **does not support** EU/CA regions (`1password.eu`/`1password.ca`), shared vaults, Business/Team accounts, or self-hosted vaults.
   - Bitwarden Agent Access natively supports **US cloud, EU cloud, self-hosted, free accounts, and shared org vaults** — making Bitwarden a high-value complement rather than a redundant duplicate of 1Password.

3. **Confirms License Compatibility (`ADR-001` & `ADR-007`):**
   - Marketplace terms **strictly ban GPL/AGPL/LGPL**.
   - `bitwarden/agent-access` (including `ap-relay`, `ap-noise`, `ap-client`) is **Apache-2.0** (compliant!).
   - Any code copied from `bitwarden/clients` or `bitwarden/server` (AGPLv3/GPLv3) is **strictly disqualified** from any Marketplace plugin or SpaceXSI proprietary integration.

4. **Clarifies Two-Track Strategy (First-Party vs. Public Plugin):**
   - **Track 1 (First-Party Native Provider — `docs/spec/`):** Requires SpaceXSI engineering + Bitwarden partnership (cannot be built via public MCP/plugin APIs).
   - **Track 2 (Optional Public Companion Plugin):** `salir-se` *could* build a public Apache-2.0/MIT Cursor/Grok Bot plugin (Streamable HTTP MCP + `ui://` pairing/audit card + `SKILL.md`) for **non-secret** Bitwarden workflows or Bitwarden Secrets Manager management, **without** ever returning plaintext passwords to the LLM.

5. **Runtime Guardrail Alignment (`Auto Review` & Routine Timeouts):**
   - Grok Bot's **Auto Review** inspects every tool call and separates direct user messages from web/email content (reinforcing `SEC-13` prompt-injection resilience).
   - Scheduled routine approval cards expire at **30 minutes** natively in Grok Bot (compared to our 180 s `NFR-4` approval timeout — worth documenting that Bitwarden's 180 s timeout sits safely inside Grok Bot's 30-minute routine window).
   - Capture `params._meta["gen_ai.conversation.id"]` and `params._meta["gen_ai.tool.call.id"]` in audit logs (`FR-20`, `credential_audit`) for end-to-end OpenTelemetry correlation.

6. **Terminology Note:**
   - The PDF consistently uses **"SpaceXSI"** (and notes OAuth screens identify the app as **Cursor**, routing through `www.cursor.com`). Our spec pack uses "SpaceXAI" — align naming before sending the formal feature request (`10-interim-and-feature-request.md`).
