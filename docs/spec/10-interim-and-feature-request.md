# 10. Interim plan (no SpaceXAI work) and feature request

## 10.1 What to do now (no implementation, low risk)
1. **Keep the current split**: website logins/sign-ups via Grok Bot Vault (generated passwords + fill refs); Bitwarden "Salir bot" org stays the shared human-managed store (web vault, fill refs for the bot account sign-in).
2. **Do not** install the Bitwarden MCP server or run `bw serve` with a persistent session on the shared box: they return secrets to the model or need a master password/session key where agents have shell access (see ADR-1).
3. **Do not** authenticate `bw` or place even a short-lived `BW_SESSION` in the shared agent box. For protocol experiments use only sample credentials on a separate developer-controlled device; production CLI execution requires its own approved isolated runner design (ADR-6).
4. **Machine secrets** (Discord/Telegram): continue with current handling; when ready, evaluate Bitwarden Secrets Manager free tier (3 machine accounts) with an access token delivered only to routines via env injection (ADR-5).
5. **Developer lab** (optional, later, no production data): clone `bitwarden/agent-access`, run `aac listen --provider example` and `aac connect --domain example.com --output json` to see the protocol, as a reference for the implementer.
6. **Track upstream**: watch `bitwarden/agent-access` releases and the open items (structured errors, purpose metadata, writes).
7. Ask Marketing - Distro Bot to continue using `Vault save kind:"login"` for the listing-site accounts (mcp.so, DevHunt, Uneed, AlternativeTo, OpenAlternative).

## 10.2 Feature request to SpaceXAI (text Oleksandr can send)

> **Subject: Feature request: native Bitwarden credential provider for Grok Bot (parity with 1Password)**
>
> Hi team,
>
> I'm a Grok Bot user who keeps logins in Bitwarden (including a shared organization used by my bots). I'd like a native Bitwarden integration that mirrors the 1Password one: a Connect card, per-login approval in Bitwarden, and a fill into the box browser where the agent only learns whether it was submitted.
>
> Why now: Bitwarden published the open Agent Access protocol and CLI in March 2026 (https://github.com/bitwarden/agent-access, https://bitwarden.com/blog/introducing-agent-access-sdk/). It provides just-in-time, end-to-end encrypted, human-approved credential release without exposing the vault, which fits Grok Bot's model. 1Password's agent integration (https://1password.com/blog/1password-for-ai-agents) already lists Grok Bot.
>
> What I'm asking for (full spec attached: spec pack at `bitwarden-grokbot-spec.md`, including gap analysis in section 11):
> 1. New provider `bitwarden` in `cursor.keychain`: `RequestBitwardenConnect`, `RequestBitwardenLogins`, `SetBitwardenPreference`, and Bitwarden support in `GetCredentialProviderStatus` and `FillCredential` (additive, backward-compatible).
> 2. A Grok Bot-side fill component (Agent Access RemoteClient) that is isolated from the agent, keeps credentials in memory only, binds fills to the exact https origin, and never returns secrets to the model.
> 3. Settings > Connect apps > Bitwarden with connection state, audit log, and Disconnect.
> 4. Updated `sign-in` skill order: saved Vault login, then the connected password manager (1Password or Bitwarden), then Secure Form, then hand-over.
> 5. Phase 2: save generated sign-up passwords into Bitwarden, and TOTP fill (needs Bitwarden Agent Access write support).
>
> Questions: Is there a production Agent Access relay you can operate or Bitwarden will host? Can you approach Bitwarden about a native approval prompt and a browser-extension fill API, so plaintext never needs to pass through Grok Bot infrastructure?
>
> Thanks, Oleksandr

(Draft only. Nothing has been sent.)
