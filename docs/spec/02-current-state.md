# 2. Current-state analysis

## 2.0 Dated extension-flow findings and current implementation boundary (2026-12-02)

The original tool/skill analysis below records documented Grok Bot behavior and explicitly marked protocol inferences. The new [bounded static inspection and pinned Bell analysis](../analysis/extension-autofill-reference-analysis.md) add evidence for initialization/restricted mode → request → human approval → status → opaque granted reference → extension fill → bounded receipt → separate website verification. They do not prove stock Bitwarden APIs, managed Grok Bot extension loading, fresh per-release approval, complete memory erasure or all-path cleanup.

The user-requested [v4 target](13-extension-autofill-profile.md) now puts the Agent Access `RemoteClient`, approved-item Noise decryption and transient credentials inside a restricted managed Chromium receiver. The host `fill-executor` package becomes an opaque Fill Controller with private worker/metadata control; it never carries credential values or performs raw password typing. The extension/browser remain Grok Bot infrastructure. Bitwarden retains PSK/Noise; 1Password's OAuth/enclave cryptography and approval-reuse policy are not imported.

Current runtime interfaces still accept secret-bearing fill arguments and contain no working restricted receiver. Protocol/repository/relay foundation PRs and the public non-secret MCP companion are not native autofill. PR-08a first qualifies browser-safe protocol execution, extension lifecycle/coexistence, private channel/artifact identity and receiver-only key bootstrap with disposable items. Missing capabilities fail closed; no automatic F1 or full-vault-extension fallback exists. Real-vault activation remains off under Gates A–C.

The account/setup observations in section 2.2 are a historical session snapshot, not an instruction to connect a personal vault or execute third-party artifacts. Current feasibility and approval requirements take precedence over its earlier proposed next-target suggestions.

## 2.1 The 1Password integration in Grok Bot

### Documented ([D]: from tool schemas and the `sign-in` / `vault` skills)

Namespace `cursor.keychain`. Tools:

| Tool | Behaviour (as documented) |
|------|---------------------------|
| `GetCredentialProviderStatus` | No input. Mandatory at a direct username/password sign-in to an existing account, after checking the Grok Bot Vault and before any in-chat form. Returns **routing guidance and connection health only**, never credential values, item titles/sites, or tokens. Read-only, needs no permission. Covers password managers only, not the Grok Bot Vault. |
| `RequestOnePasswordConnect` | No input. Shows a "Connect 1Password" card (optional shortcut). Call only when status says it may be offered and the user said they use 1Password, or the user asks to set it up. Offer once. If already connected, no card. Does not end the turn; the agent is resumed automatically after connect. Desktop: opens 1Password in the user's browser to sign in and approve Grok Bot. Phone: connects in the 1Password app. Disconnect is done by the user in Grok Bot settings (`grokbot://app/v1/plugin/native?id=onepassword`) or on 1Password's side (`https://start.1password.com/integrations`). |
| `SetOnePasswordPreference` | `{declined: boolean}`. Per user, not per device. `declined:true` => logins go to the in-chat Secure Form and the Connect card is no longer suggested. Connecting clears it. |
| `RequestOnePasswordLogins` | `{goal (<=140 chars), logins[1..5]: {website (https URL, <=2083, fill bound to this exact host), reason (<=100), keywords? (1..5 strings <=50), repick?}}`. Browser must already be on the sign-in page. Grok Bot sends the request to 1Password; the user **picks exact items and approves in 1Password**; the agent is told which logins were granted **by `entry_id`**, never username/password. |
| `FillCredential` | `{entry_id, site?}`. Fills **and submits** a granted login into the sign-in page open in the box browser. Needs the sign-in page to be the active tab; pages that first ask to pick a method (e.g. "Continue with Google") are unsupported. "1Password's own extension performs the fill": the agent never receives username, password, or OTP, and learns only whether the fill was **submitted** ("Submitted is not signed in"). If the entry_id is from a request still awaiting approval, wait for the approval note. If "the grant is gone", call RequestOnePasswordLogins again. |
| `Vault` (not a provider) | Grok Bot's own vault: contacts, cards, logins; `save kind:"login"` generates a password for a sign-up and the agent never sees it; fill references like `vault_<id>_password` are given to the computerUse subagent. `use_on_page` handles `domain_not_allowed`. |

### Sign-in order today ([D], skill `sign-in`)
1. Saved Grok Bot Vault login -> fill via computerUse with fill references.
2. 1Password: at a username/password login with no vault login, call `GetCredentialProviderStatus`; if connected follow it; if not, offer Connect only if the user told us they use 1Password.
3. Secure Form (`RequestUserForm`).
4. `request_box_help` (hand over screen) for SSO, passkey, captcha, QR, etc.
Sign-up where the user lets the agent pick the password: `Vault save kind:"login"` (vault generates). One-time codes: "when 1Password filled the code, you are done".

### Architecture summary (documented vs inferred)

```mermaid
sequenceDiagram
  participant U as User (1Password app)
  participant A as Agent (LLM)
  participant G as Grok Bot backend
  participant B as Box browser + 1Password extension
  participant P as 1Password
  A->>G: GetCredentialProviderStatus
  G-->>A: guidance (connected)  [D]
  A->>G: RequestOnePasswordLogins(goal, logins[])  [D]
  G->>P: request (agent identity)  [A: protocol internals]
  P->>U: approve/pick items  [D]
  U-->>P: approve
  P-->>G: granted entry_ids  [D]
  G-->>A: approval note: entry_ids only  [D]
  A->>G: FillCredential(entry_id, site)  [D]
  G->>B: trigger 1Password extension fill+submit  [D]
  B-->>G: submitted / not  [D]
  G-->>A: submitted:true|false  [D]
```

| Aspect | Status |
|--------|--------|
| Connect via card, user signs in and approves Grok Bot in 1Password (browser on desktop, app on phone) | [D] |
| Per-login approval by user inside 1Password, up to 5 per request, batched up front | [D] |
| Agent gets `entry_id` only; never secrets | [D] |
| Fill executed by 1Password's own extension in box browser; agent learns only "submitted" | [D] (also captured in the initial product brief) |
| Fill bound to exact host of `website` | [D] |
| Preference stored per user, cleared on connect | [D] |
| Connection is per Grok Bot user (not per device) | [D] ("per user, not per device") for the preference; connection scope [A] |
| Underlying mechanism = 1Password for Agents / agent identity key + approval + Agentic Autofill, **not** Connect server/service account/SDK (those return plaintext) | [A], supported by https://1password.com/blog/1password-for-ai-agents |
| Where grant state and tokens are stored | Unknown [A]; spec defines its own in `07-architecture.md` |

## 2.2 Example bot / Bitwarden setup (sanitized research snapshot)

| Fact | Detail |
|------|--------|
| Bot's Bitwarden account | `bot-account@example.com`; master password exists **only** as an example Grok Bot Vault login entry (fill refs `vault_<id>_username` / `vault_<id>_password`); neither the user nor the agent can read it |
| Organization | `"Example bot"` (free plan: 2 seats; owner = the bot account; member = the vault owner with Manage on collection `"Example bot"`). Bitwarden limits a user to Owner/Admin of one free org |
| Used for | Storing shared non-personal machine secrets (for example, chat or API integration tokens) |
| Access path today | Web vault in the box browser, signed in via web vault during early research (legacy non-MFA workaround superseded by this spec) |
| `bw` CLI on box | Installed (2026.6.0) at `$HOME/.local/bin/bw`; **not logged in**, no session, no API key stored |
| Other agents | Example task automation bots want to register accounts on listing sites; today the safe route is Vault `save kind:"login"` |
| Gaps this spec closes | Agents cannot use Bitwarden items for site logins; no per-item approval flow; no audit; Bitwarden-stored secrets cannot be filled without the web UI |

Implications: (a) the bot account is a headless identity; Agent Access needs a human-approved UserClient, so a headless bot vault cannot be used unattended (see ADR-6, story US-12); (b) the owner's personal vault is the natural first Agent Access target (their device runs the UserClient); (c) a shared organization collection is a good scoped test fixture for P3 collection scoping.
