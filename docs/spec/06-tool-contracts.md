# 6. Tool contracts

Namespace: `cursor.keychain` (same as 1Password). JSON Schema draft 2020-12. All tool results are JSON objects. Tools mirror 1Password names; new ones are marked **NEW**; changed ones are **EXTENDED** (additive, backward compatible).

| Tool | Status | Mirrors |
|------|--------|---------|
| `GetCredentialProviderStatus` | EXTENDED | itself |
| `RequestBitwardenConnect` | NEW | `RequestOnePasswordConnect` |
| `SetBitwardenPreference` | NEW | `SetOnePasswordPreference` |
| `RequestBitwardenLogins` | NEW | `RequestOnePasswordLogins` |
| `FillCredential` | EXTENDED | itself (dispatch by `entry_id` prefix) |
| `RequestBitwardenSaveLogin` (P2) | NEW | `Vault save kind:"login"` (generate) |
| (no tool) Disconnect | settings UI only | 1Password disconnect |

## 6.0 Common result envelope and errors

Every result is one of:

```json
{ "ok": true, "...": "tool-specific" }
{ "ok": false, "error": { "code": "APPROVAL_DENIED", "message": "string, no secrets", "retryable": false, "next_action": "use_secure_form" } }
```

Schema for the error object (`$id: grokbot:keychain/error`):

```json
{
  "type": "object",
  "required": ["code", "message", "retryable", "next_action"],
  "additionalProperties": false,
  "properties": {
    "code": { "$ref": "#/$defs/ErrorCode" },
    "message": { "type": "string", "maxLength": 300 },
    "retryable": { "type": "boolean" },
    "retry_after_s": { "type": "integer", "minimum": 1 },
    "next_action": {
      "enum": ["retry", "retry_after", "re_request_logins", "use_secure_form", "request_connect",
               "reconnect", "wait_user_client", "navigate_to_form", "request_box_help",
               "use_vault_save_login", "ask_user", "none"]
    },
    "details": { "type": "object", "additionalProperties": { "type": ["string", "number", "boolean"] }, "maxProperties": 8 }
  }
}
```

`details` MUST NOT contain usernames, item ids, titles, URIs with paths/queries, or key material (SEC-1). Allowed: `connection_label`, `website_host`, `entry_id`, `state`.

### Error code catalogue (`ErrorCode`)

| Code | Meaning | retryable | default next_action |
|------|---------|-----------|---------------------|
| `FEATURE_DISABLED` | Flag off for this user | no | use_secure_form |
| `FEATURE_UNAVAILABLE` | Needs Bitwarden capability not yet present (P2 writes) | no | use_vault_save_login |
| `INVALID_ARGUMENT` | Schema/limit violation | no | none |
| `INSECURE_ORIGIN` | Not https / forbidden scheme / IP literal | no | none |
| `NOT_CONNECTED` | No connection | no | request_connect |
| `CONNECTION_REVOKED` | Revoked by user/Bitwarden or repeated auth failures | no | reconnect |
| `CONNECTION_AMBIGUOUS` | Several connections, none chosen | no | ask_user |
| `PAIRING_FAILED` | Bad/expired token, handshake failed | yes | request_connect |
| `RELAY_UNAVAILABLE` | Cannot reach relay | yes | retry_after |
| `USER_CLIENT_OFFLINE` | Peer not connected to relay | yes | wait_user_client |
| `USER_CLIENT_LOCKED` | Vault locked in UserClient | yes | wait_user_client |
| `APPROVAL_DENIED` | User rejected | no | use_secure_form |
| `APPROVAL_TIMEOUT` | No decision within timeout | yes | use_secure_form |
| `CREDENTIAL_NOT_FOUND` | No matching item | no | use_secure_form |
| `CREDENTIAL_AMBIGUOUS` | Several matches and no selection possible | yes | retry (with keywords) |
| `HOST_MISMATCH` | Active page / credential URI origin differs from grant | no | navigate_to_form |
| `GRANT_GONE` | Unknown, consumed, or executor lost it | no | re_request_logins |
| `GRANT_EXPIRED` | TTL passed | no | re_request_logins |
| `GRANT_PENDING` | Approval still pending | yes | none |
| `PAGE_NOT_ACTIVE` | Sign-in page not the active tab | yes | navigate_to_form |
| `UNSUPPORTED_PAGE` | Method picker / SSO-only / passkey-only page | no | request_box_help |
| `NO_LOGIN_FORM` | No fillable form found | yes | navigate_to_form |
| `FILL_FAILED` | Browser/automation error | yes | retry |
| `TOTP_UNAVAILABLE` | Credential lacks TOTP | no | use_secure_form |
| `RATE_LIMITED` | NFR-6 exceeded | yes | retry_after |
| `SIGNUP_ALREADY_COMPLETED` | Regeneration refused after sign-up completed | no | ask_user |
| `PROTOCOL_ERROR` | Malformed/unknown message, version mismatch | yes | use_secure_form |
| `INTERNAL` | Unexpected | yes | use_secure_form |

## 6.1 GetCredentialProviderStatus (EXTENDED)

Description (to copy into the tool): *Check how to handle the login on the site you are on. Mandatory at a direct username/password sign-in to an existing account, after checking the user's vault and before any in-chat form. Returns routing guidance and connection health only, never credential values, item titles or sites, or tokens. Read-only. Not for the Grok Bot vault; use Vault list.*

Input: unchanged `{}` (`additionalProperties:false`).

Output schema:

```json
{
  "type": "object",
  "required": ["ok", "route", "providers", "instructions"],
  "additionalProperties": false,
  "properties": {
    "ok": { "const": true },
    "route": {
      "description": "Single recommended next step.",
      "enum": ["use_provider:bitwarden", "use_provider:onepassword", "offer_connect:bitwarden", "offer_connect:onepassword", "secure_form"]
    },
    "providers": {
      "type": "array",
      "items": {
        "type": "object",
        "required": ["provider", "state", "guidance"],
        "additionalProperties": false,
        "properties": {
          "provider": { "enum": ["onepassword", "bitwarden"] },
          "state": { "enum": ["not_connected", "connected", "degraded", "reconnect_required", "declined", "disabled"] },
          "guidance": { "enum": ["use", "offer_connect", "do_not_offer", "wait_user_client", "reconnect", "unavailable"] },
          "user_client_online": { "type": ["boolean", "null"], "description": "null when relay does not support peer presence (G-01)." },
          "requires_human_approval": { "type": "boolean", "description": "true for Bitwarden MVP; used to warn routine authors (AC-12.4, G-20)." },
          "connections": {
            "type": "array",
            "maxItems": 5,
            "items": {
              "type": "object",
              "required": ["connection_id", "label", "state"],
              "additionalProperties": false,
              "properties": {
                "connection_id": { "type": "string", "pattern": "^bwc_[0-9A-HJKMNP-TV-Z]{26}$" },
                "label": { "type": "string", "maxLength": 40 },
                "state": { "enum": ["connected", "degraded", "revoked"] },
                "last_seen_age_s": { "type": ["integer", "null"], "minimum": 0 }
              }
            }
          }
        }
      }
    },
    "instructions": { "type": "string", "maxLength": 600, "description": "Plain-language routing text for the agent. No secrets." }
  }
}
```

Routing algorithm (normative):
1. Drop providers with `state in {disabled}`.
2. Candidates = providers with `guidance == "use"`. If one -> `use_provider:<it>`. If two -> use per-user `preferred_provider` if set, else `onepassword` (existing behaviour), tie-breaker documented in `instructions`.
3. Else if a provider has `guidance == "offer_connect"` and the user has said they use it (stored per-user flag `uses_<provider>`), -> `offer_connect:<provider>`.
4. Else `secure_form`.
`degraded` Bitwarden (UserClient offline) is not a candidate; `instructions` MUST say "Bitwarden is connected but the user's Bitwarden app is offline; ask the user to open it, or use the Secure Form".

## 6.2 RequestBitwardenConnect (NEW)

Description: *Put a Connect Bitwarden card below your message: an optional shortcut that lets the user's Bitwarden logins fill on Grok Bot's computer after they approve each one in Bitwarden. Call only when GetCredentialProviderStatus says you may offer it and the user told you they use Bitwarden, or when the user asks to set up Bitwarden; offer once. When the user asks to disconnect, don't call this tool; point to Settings > Connect apps > Bitwarden > Disconnect. Tell the user the card is optional and they can type the login instead (RequestUserForm). Never paste a pairing token in chat. This does not end your turn; you are resumed automatically when they connect, then call GetCredentialProviderStatus again. When the user says they don't use Bitwarden call SetBitwardenPreference with declined true.*

Input:
```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "label": { "type": "string", "minLength": 1, "maxLength": 40, "description": "Optional display name, e.g. 'Personal'. Default 'Bitwarden'." },
    "pairing": { "enum": ["psk_token", "rendezvous"], "default": "psk_token", "description": "rendezvous is P2." }
  }
}
```
Output:
```json
{
  "type": "object",
  "required": ["ok", "status"],
  "additionalProperties": false,
  "properties": {
    "ok": { "const": true },
    "status": { "enum": ["card_shown", "already_connected"] },
    "connection_id": { "type": "string" },
    "message": { "type": "string", "maxLength": 300 }
  }
}
```
Errors: `FEATURE_DISABLED`, `INVALID_ARGUMENT`, `RATE_LIMITED` (card offered > 1 per conversation).
Resume event (system message to agent, not a tool result): `{"type":"credential_provider_connected","provider":"bitwarden","connection_id":"bwc_..."}` or `{"type":"credential_provider_connect_failed","provider":"bitwarden","code":"PAIRING_FAILED"}`.

Card content requirements (UI): title "Connect Bitwarden"; steps 1) install/open Bitwarden Agent Access client (`aac listen` today), 2) copy the pairing token it prints, 3) paste into the secure field; disclosure text: "Grok Bot's secure fill component receives a login only after you approve it in Bitwarden, keeps it in memory for up to 5 minutes, and never shows it to the AI."

## 6.3 SetBitwardenPreference (NEW)

Input: `{ "type":"object", "required":["declined"], "additionalProperties":false, "properties": { "declined": {"type":"boolean"}, "uses_bitwarden": {"type":"boolean", "description":"Record that the user says they use Bitwarden (enables offering Connect)."} } }`
Output: `{ "ok": true, "declined": boolean, "uses_bitwarden": boolean }`. Per user, not per device. Connecting clears `declined`. Errors: `FEATURE_DISABLED`, `INVALID_ARGUMENT`.

## 6.4 RequestBitwardenLogins (NEW)

Description: *Ask Bitwarden for the user's logins: everything the task needs, up to five at once. First open the sign-in page in the box browser. Grok Bot sends each request through Agent Access, the user approves each one in Bitwarden, and you are told which logins were granted, by entry_id, never a username or password. Then call FillCredential with that entry_id on each sign-in page. Write goal and reason in the user's language with no names, account identifiers, or secrets. To the user call these their Bitwarden logins and say Bitwarden approved it and Grok Bot filled it; never "saved login".*

Input:
```json
{
  "type": "object",
  "required": ["goal", "logins"],
  "additionalProperties": false,
  "properties": {
    "goal": { "type": "string", "minLength": 1, "maxLength": 140 },
    "connection_id": { "type": "string", "pattern": "^bwc_[0-9A-HJKMNP-TV-Z]{26}$" },
    "logins": {
      "type": "array", "minItems": 1, "maxItems": 5,
      "items": {
        "type": "object",
        "required": ["website", "reason"],
        "additionalProperties": false,
        "properties": {
          "website": { "type": "string", "format": "uri", "pattern": "^https://", "minLength": 9, "maxLength": 2083,
                       "description": "Absolute https URL of the sign-in page. Fill is bound to this exact origin." },
          "reason": { "type": "string", "minLength": 1, "maxLength": 100 },
          "keywords": { "type": "array", "minItems": 1, "maxItems": 5, "items": { "type": "string", "minLength": 1, "maxLength": 50 } },
          "repick": { "type": "boolean", "default": false }
        }
      }
    }
  }
}
```
Output (immediate):
```json
{
  "type": "object",
  "required": ["ok", "request_id", "status", "grants"],
  "additionalProperties": false,
  "properties": {
    "ok": { "const": true },
    "request_id": { "type": "string", "pattern": "^bwr_[0-9A-HJKMNP-TV-Z]{26}$" },
    "status": { "enum": ["pending_approval"] },
    "approval_timeout_s": { "type": "integer" },
    "grants": {
      "type": "array", "minItems": 1, "maxItems": 5,
      "items": {
        "type": "object",
        "required": ["entry_id", "website", "state"],
        "additionalProperties": false,
        "properties": {
          "entry_id": { "type": "string", "pattern": "^bwg_[0-9A-HJKMNP-TV-Z]{26}$" },
          "website": { "type": "string" },
          "state": { "enum": ["pending", "error"] },
          "error": { "$ref": "grokbot:keychain/error" }
        }
      }
    }
  }
}
```
Partial failure rule: if some logins fail validation (e.g. one host mismatch) the call still returns `ok:true` with those grants in `state:"error"`; if **all** fail return `ok:false` with the first error.

Approval note (asynchronous message delivered to the agent when every grant is terminal, or on each change if the runtime supports streaming; MUST contain no secrets):
```json
{
  "type": "object",
  "required": ["type", "provider", "request_id", "results"],
  "additionalProperties": false,
  "properties": {
    "type": { "const": "credential_approval" },
    "provider": { "const": "bitwarden" },
    "request_id": { "type": "string" },
    "results": {
      "type": "array",
      "items": {
        "type": "object",
        "required": ["entry_id", "website", "state"],
        "additionalProperties": false,
        "properties": {
          "entry_id": { "type": "string" },
          "website": { "type": "string" },
          "state": { "enum": ["granted", "denied", "timed_out", "not_found", "ambiguous", "cancelled", "error"] },
          "expires_in_s": { "type": "integer", "description": "present when granted" },
          "error_code": { "$ref": "#/$defs/ErrorCode" }
        }
      }
    }
  }
}
```
Behavioural rules: duplicate websites in one call -> `INVALID_ARGUMENT`. `repick:true` for a website with an existing grant discards it first and **bypasses** the 30 s idempotency window (G-19). Request sending is idempotent per `(conversation_id, website_origin, keywords_hash, 30 s)` window: a repeat call within the window while pending returns the same `entry_id`.

## 6.5 FillCredential (EXTENDED)

Description addendum: *entry_id values starting `bwg_` are Bitwarden grants: Grok Bot's secure fill component, not you, types the login into the active tab and submits. You never receive a username, password, or code, and learn only whether the fill was submitted. Submitted is not signed in, so check the page afterwards.*

Input (new fields optional; defaults reproduce current behaviour):
```json
{
  "type": "object",
  "required": ["entry_id"],
  "additionalProperties": false,
  "properties": {
    "entry_id": { "type": "string", "minLength": 1 },
    "site": { "type": "string", "description": "Exact URL computerUse reports for the open sign-in page." },
    "mode": { "enum": ["auto", "username_only", "password_only", "totp_only", "fill_new_password"], "default": "auto" },
    "submit": { "type": "boolean", "default": true },
    "complete": { "type": "boolean", "default": true, "description": "Zeroize the credential after this fill. Defaults to true for auto/fill_new_password; ignored (kept granted) for username_only unless explicitly needed. Set true on the final step (password_only/totp_only) to zeroize (G-18)." }
  }
}
```
Output:
```json
{
  "type": "object",
  "required": ["ok", "submitted"],
  "additionalProperties": false,
  "properties": {
    "ok": { "const": true },
    "submitted": { "type": "boolean" },
    "fields_filled": { "type": "array", "items": { "enum": ["username", "password", "totp", "confirm_password"] } },
    "page_origin": { "type": "string", "description": "origin only, no path/query" },
    "grant_state": { "enum": ["granted", "consumed"] },
    "note": { "type": "string", "maxLength": 200, "description": "e.g. 'Submitted is not signed in; check the page.'" }
  }
}
```
Execution contract (normative):
1. Resolve grant; `GRANT_GONE` if missing/consumed; `GRANT_EXPIRED` if past TTL; `GRANT_PENDING` if pending. Verify `mode` matches grant `kind` (e.g., `fill_new_password` requires `kind:"new_login"`; mismatch -> `INVALID_ARGUMENT`, G-21). Verify required credential fields exist (e.g., missing `password` in `auto`/`password_only` -> `FILL_FAILED`, G-08).
2. Read active tab URL via browser hook (not from `site` alone; `site` is a hint/disambiguator). Verify SEC-6 (`HOST_MISMATCH` / `INSECURE_ORIGIN` / `PAGE_NOT_ACTIVE`).
3. Detect page type; method picker/SSO-only -> `UNSUPPORTED_PAGE`.
4. Locate fields by autocomplete attributes (`username`, `current-password`, `new-password`, `one-time-code`), input types, labels; top frame (and same-origin iframes) including open Shadow DOM roots (G-12).
5. Type via CDP `Input.insertText` on focused elements (or native `HTMLInputElement.prototype.value` setter + bubbling `input`/`change` events for React/Vue/Angular controlled inputs, G-12) and submit via submit button, else Enter.
6. If `complete` is true and `mode` is not `username_only`: zeroize and set `consumed` (G-18).
7. Mask during fill: set a "fill-in-progress" flag so screenshot/DOM-snapshot hooks blank the form fields for the agent.
8. Return result with names only.

## 6.6 RequestBitwardenSaveLogin (NEW, P2; requires D-3)

Input:
```json
{
  "type": "object",
  "required": ["site", "username"],
  "additionalProperties": false,
  "properties": {
    "site": { "type": "string", "pattern": "^https://", "maxLength": 2083, "description": "The https sign-up page." },
    "username": { "type": "string", "minLength": 1, "maxLength": 254 },
    "title": { "type": "string", "minLength": 1, "maxLength": 80, "description": "Defaults to host." },
    "password": {
      "type": "object", "additionalProperties": false,
      "properties": {
        "length": { "type": "integer", "minimum": 8, "maximum": 64, "default": 16 },
        "lowercase": { "type": "boolean", "default": true },
        "uppercase": { "type": "boolean", "default": true },
        "digits": { "type": "boolean", "default": true },
        "symbols": { "type": "boolean", "default": true }
      }
    },
    "collection_hint": { "type": "string", "maxLength": 60, "description": "Shown to the user as a suggestion; user picks in Bitwarden." },
    "regenerate_for": { "type": "string", "pattern": "^bwg_", "description": "Only when the page rejected the password before the account exists." },
    "connection_id": { "type": "string" }
  }
}
```
Output: `{ "ok": true, "request_id": "bwr_...", "entry_id": "bwg_...", "state": "pending_creation" | "created" }` plus asynchronous note `{"type":"credential_save_result","entry_id","state":"created"|"denied"|"timed_out"|"error","error_code"?}`. Password policy equals the generator semantics at https://bitwarden.com/help/generator/ (length/classes); implemented locally in the executor using a CSPRNG (no agent input of any password).

## 6.7 `sign-in` skill change (normative text delta)

Replace step 2 ("1Password") with:

> 2. Password manager: at a username-and-password login that no saved Vault login fits, call `GetCredentialProviderStatus`. Follow its `route`:
>    - `use_provider:onepassword` -> `RequestOnePasswordLogins` then `FillCredential`.
>    - `use_provider:bitwarden` -> wait for any login redirect to settle on the actual sign-in form URL (G-12), then `RequestBitwardenLogins` then `FillCredential`. Wait for the approval note; do not call `FillCredential` on a pending `entry_id`. On `APPROVAL_DENIED`, `APPROVAL_TIMEOUT`, `USER_CLIENT_OFFLINE`, `USER_CLIENT_LOCKED`, or `CREDENTIAL_NOT_FOUND`, go to step 3.
>    - `offer_connect:<provider>` -> offer the matching Connect card once, only if the user told you they use it.
>    - `secure_form` -> step 3.
>    Never mention a provider the user has not said they use. To the user say "Bitwarden approved it and Grok Bot filled it".

Sign-up step: "Signing up where the user lets you pick the password": if Bitwarden is connected and `RequestBitwardenSaveLogin` is available (P2) use it; else `Vault save kind:"login"` as today.

One-time codes: add "when Bitwarden filled the code (`mode:totp_only`) you are done".

`vault` skill: line "try 1Password next when it is connected" becomes "try the connected password manager next, as the `sign-in` skill says".

## 6.8 Settings and card UI contract (non-tool)
- Settings > Connect apps: row "Bitwarden" with states Not connected / Connected / Reconnect needed; actions Connect, Disconnect; detail pane shows label, paired date, last used, audit list, relay URL (advanced), pairing method. Use plain text "Bitwarden" (never "BitWarden") and a generic vault/key icon until Bitwarden trademark/logo clearance (D-6, G-13) is obtained; include attribution *"Bitwarden is a trademark of Bitwarden, Inc."*
- Deep link `grokbot://app/v1/plugin/native?id=bitwarden`.
- Chat companion card while pending: "Waiting for your approval in Bitwarden for <host> (reason: <reason>)" with Cancel, timer to timeout. Plain text only (SEC-14).

## 6.9 Shared `$defs`
`ErrorCode` is the string enum of every code in the table in 6.0 (exactly those strings). IDs are ULID (Crockford base32, 26 chars) with prefixes: `bwc_` connection, `bwr_` request, `bwg_` grant, `bwa_` audit event.
