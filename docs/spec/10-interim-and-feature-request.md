# 10. Interim plan and native extension-flow feature request

## 10.1 What to do now (no implementation, low risk)
1. **Keep the current split**: website logins/sign-ups via Grok Bot Vault (generated passwords + fill refs); Bitwarden "Salir bot" org stays the shared human-managed store (web vault, fill refs for the bot account sign-in).
2. **Do not** install the Bitwarden MCP server or run `bw serve` with a persistent session on the shared box: they return secrets to the model or need a master password/session key where agents have shell access (see ADR-1).
3. **Do not** authenticate `bw` or place even a short-lived `BW_SESSION` in the shared agent box. For protocol experiments use only sample credentials on a separate developer-controlled device; production CLI execution requires its own approved isolated runner design (ADR-6).
4. **Machine secrets** (Discord/Telegram): continue with current handling; when ready, evaluate Bitwarden Secrets Manager free tier (3 machine accounts) only under a separately reviewed isolated-runner design (P3); do not place a vault session or machine-secret token in the shared agent box as a substitute for native approval.
5. **Developer lab** (optional, later, no production data): clone `bitwarden/agent-access`, run `aac listen --provider example` and `aac connect --domain example.com --output json` to see the protocol, as a reference for the implementer.
6. **Track upstream**: watch `bitwarden/agent-access` releases and the open items (structured errors, purpose metadata, writes).
7. Ask Marketing - Distro Bot to continue using `Vault save kind:"login"` for the listing-site accounts (mcp.so, DevHunt, Uneed, AlternativeTo, OpenAlternative).

## 10.2 Requested flow revision (2026-12-02)

The [extension profile](13-extension-autofill-profile.md) replaces the earlier F1-first proposal. Current safe platform Vault/Secure Form paths remain independent. Sample-only managed receiver work may prove capabilities, but the public MCP companion does not install a native provider, enable extension loading or approve releases. Native requests require a restricted receiver and fresh human approval; no missing capability silently falls back to host plaintext, CLI stdout or a full unlocked vault extension.

## 10.3 Feature request to SpaceXSI (text Oleksandr can send)

> **Subject: Feature request: native Bitwarden credential provider for Grok Bot (parity with 1Password)**
>
> Hi team,
>
> I'm a Grok Bot user who keeps logins in Bitwarden (including a shared organization used by my bots). I'd like a native Bitwarden integration that mirrors the 1Password one: a Connect card, per-login approval in Bitwarden, and a fill into the box browser where the agent only learns whether it was submitted.
>
> Why now: Bitwarden published the open Agent Access protocol and CLI in March 2026 (https://github.com/bitwarden/agent-access, https://bitwarden.com/blog/introducing-agent-access-sdk/). It provides just-in-time, end-to-end encrypted, human-approved credential release without exposing the vault, which fits Grok Bot's model. 1Password's agent integration (https://1password.com/blog/1password-for-ai-agents) already lists Grok Bot.
>
> What I'm asking for (full spec attached: spec pack at `bitwarden-grokbot-spec.md`, including bounded reference evidence and the requested extension profile in section 13):
> 1. New provider `bitwarden` in `cursor.keychain`: `RequestBitwardenConnect`, `RequestBitwardenLogins`, `SetBitwardenPreference`, and Bitwarden support in `GetCredentialProviderStatus` and `FillCredential` (additive, backward-compatible).
> 2. A restricted managed browser extension receiver acting as Agent Access RemoteClient: it decrypts only freshly approved items, keeps them transient, and fills/cleans the exact bound tab/document/origin. A trusted host Fill Controller sends opaque commands and receives bounded grant/outcome/cleanup receipts; its private CDP can control the worker but never carries credential values or types passwords. Browser observations stay excluded until safe cleanup or context discard.
> 3. Settings > Connect apps > Bitwarden with connection state, audit log, and Disconnect.
> 4. Updated `sign-in` skill order: saved Vault login, then the connected password manager (1Password or Bitwarden), then Secure Form, then hand-over.
> 5. First qualify managed extension loading/coexistence/update, private channel/artifact identity, browser-safe PSK/Noise code, MV3 lifetime and receiver-only key bootstrap with sample items. Preserve fresh approval per release, original grant TTL and no automatic uncertain resubmit. Phase 2 retains TOTP and generated-password save, with creation separately gated on write support.
>
> Please confirm platform-owned integration access, supported private extension controls and the relay/key-bootstrap/security evidence needed for activation. We can develop a project-owned sample receiver while checking supported Bitwarden options, without inventing stock APIs or waiting indefinitely for issue #167. The extension remains inside hosted Grok Bot infrastructure; the promise is no plaintext in host orchestration/backend/model, not absence from the destination browser. Missing capabilities or unverified fresh approval keep native activation off.
>
> Thanks, Oleksandr

(Draft only. Nothing has been sent.)
