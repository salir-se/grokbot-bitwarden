# 6. Tool contracts

Status: **DRAFT v4 proposal**. New rules below are proposed contract repairs, not evidence of implementation or approval. Strict SEC-2 remains a release gate; protocol v0 alone does not prove that a response followed a fresh human prompt. [Chapter 13](13-extension-autofill-profile.md) defines the target receiver/controller boundary; the plaintext `FillBackend` interface is now removed and section 13.7 records the bounded local opaque-controller implementation; production/fill capabilities remain gated. Public tools, schemas, identifiers and phase placement remain unchanged. The retained schema description that says “inside the executor” denotes secure receiver-side processing in this profile, never credential values inside the host controller.

Namespace: `cursor.keychain` (same as 1Password). JSON Schema draft 2020-12. All tool results are JSON objects. Tools mirror 1Password names; new ones are marked **NEW**; changed ones are **EXTENDED** (additive, backward compatible).

| Tool | Status | Mirrors |
|------|--------|---------|
| `GetCredentialProviderStatus` | EXTENDED | itself |
| `RequestBitwardenConnect` | NEW | `RequestOnePasswordConnect` |
| `SetBitwardenPreference` | NEW | `SetOnePasswordPreference` |
| `SearchBitwardenItems` (P2, ADR-014) | NEW | *(none — opt-in metadata-only discovery)* |
| `RequestBitwardenLogins` | NEW | `RequestOnePasswordLogins` |
| `FillCredential` | EXTENDED | itself (dispatch by `entry_id` prefix) |
| `RequestBitwardenSaveLogin` (P2) | NEW | `Vault save kind:"login"` (generate) |
| (no tool) Disconnect | settings UI only | 1Password disconnect |

## 6.0 Common result envelope and errors

Every result is one of:

```text
{ "ok": true, "...": "tool-specific" }
{ "ok": false, "error": { "code": "APPROVAL_DENIED", "message": "string, no secrets", "retryable": false, "next_action": "use_secure_form" } }
```

Schema for the error object:

```json
{
  "$id": "grokbot:keychain/error",
  "type": "object",
  "required": ["code", "message", "retryable", "next_action"],
  "additionalProperties": false,
  "properties": {
    "code": { "$ref": "grokbot:keychain/error-code" },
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
| `FEATURE_UNAVAILABLE` | Reviewed receiver/capability absent, or P2 write capability absent | no | use_secure_form (native); use_vault_save_login (P2 write) |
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
| `CREDENTIAL_AMBIGUOUS` | Several matches and no selection possible; retry with keywords | yes | retry |
| `HOST_MISMATCH` | Active page / credential URI origin differs from grant | no | navigate_to_form |
| `GRANT_GONE` | Unknown, consumed, or receiver lost it | no | re_request_logins |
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
| `FILL_IN_PROGRESS` | Another operation owns this grant or browser | yes | none |
| `SUBMISSION_UNKNOWN` | Submission may have happened; automatic replay is unsafe | no | ask_user |
| `APPROVAL_POLICY_UNVERIFIED` | Fresh per-release human approval cannot be established for the configured client | no | use_secure_form |

### 6.0.1 Authenticated execution context (proposed)

The Tool Service supplies `user_id`, `conversation_id`, `agent_id`, and `browser_id` from the authenticated runtime, never from tool parameters or page content. Grant operations are scoped to that exact tuple; an opaque `entry_id` is not authorization. A grant outside that tuple returns `GRANT_GONE` without host, state, owner, or existence details. A connection outside `user_id` returns `NOT_CONNECTED`. One authoritative transport/key epoch belongs to the user/connection; authenticated isolated receiver subcontexts bind each request/grant to its full tuple without copying transport state or invalidating another context. The Fill Controller and receiver repeat these checks over the authenticated private channel. Chrome tab IDs, document generations and receiver/subcontext identities come from trusted runtime/browser metadata, never model arguments. Settings operations require the signed-in connection owner; they are not agent tools. A pending disconnect fences all subcontexts' requests and fills with `CONNECTION_REVOKED`; Settings shows cleanup pending and never claims verified erasure until acknowledgment.

Status: **PROVISIONAL** (contract design; validation in the test plan).
- **CT-AUTH-1:** When a caller supplies a grant outside its authenticated execution context, the Tool Service shall reject the operation with `GRANT_GONE` before issuing a protocol request or browser input.
- **CT-SECRET-1:** Before returning a receipt, the Extension Credential Receiver shall validate its allow-listed metadata against credential values it holds and replace a rejected result with the constant `INTERNAL` error.

Value-aware filtering runs inside the receiver, before zeroization, and includes its errors and callbacks. The controller and backend apply schema/field allow-lists only; no plaintext values or comparison dictionary cross the receiver boundary. This filter is defense in depth, not a promise to detect arbitrary encodings or page-reflected content. Stock v0 clients with unverified approval policy return `APPROVAL_POLICY_UNVERIFIED` for real-vault requests; fake-client/sample-data tests can run with an explicit test fixture policy, never a production bypass.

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
          "paused_until": { "type": ["string", "null"], "format": "date-time", "description": "Denial-protection pause for new requests only; null when inactive." },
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
`degraded`, paused, or approval-policy-unverified Bitwarden is not a candidate (`guidance:unavailable` for the latter two). Instructions identify the actual cause: peer offline -> open the UserClient or use Secure Form; relay unavailable -> wait/retry or use Secure Form; denial pause -> owner Settings/remaining pause; unverified approval policy -> Secure Form because the configured client is unsupported. Do not describe a pause or unverified policy as an offline app. Unknown presence on a healthy stock relay is not proof of offline status.

## 6.2 RequestBitwardenConnect (NEW)

The retained native tool schema below is unchanged. For the primary journey its Connect surface routes to the owner webpage; the separately versioned access-coordination MCP profile must define and qualify its own setup/status contract before implementation. This native schema is not an implemented public MCP login tool.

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
Errors: `FEATURE_DISABLED`, `INVALID_ARGUMENT`, `RATE_LIMITED` (card offered > 1 per conversation). An explicit retry after failed pairing reuses the owner-bound `unconnected` metadata row with new keys and pairing generation. MVP permits one active Bitwarden connection per user: a concurrent/repeated Connect reuses the pending card/connection; a degraded connection is repaired or disconnected rather than creating a second pairing. Explicit user retry after a failed card is permitted and does not count as another unsolicited offer. A declined/not-using preference is enforced server-side for unsolicited offers; a direct owner setup request may still open the card.
Resume event (system message to agent, not a tool result): `{"type":"credential_provider_connected","provider":"bitwarden","connection_id":"bwc_..."}` or `{"type":"credential_provider_connect_failed","provider":"bitwarden","code":"PAIRING_FAILED"}`.

Primary Connect UI requirements: title "Connect Bitwarden"; open the owner access page, unlock Bitwarden there, confirm both sides of the same receiving-account/source/receiver/scope challenge, then show that access requires the page to remain connected. Offer **Use local CLI for persistent availability** as an explicit alternative. Do not require installing a CLI or copying a pairing token in temporary mode. Explain fresh per-release approval, the displayed original credential expiry and source-lease cutoff, receiver-only destination plaintext and bounded abrupt-loss semantics. Native PSK-token field/manual-start cases below and in US-1 are retained technical adapter compatibility scenarios; they do not define default onboarding. This UI is a proposed surface, not a shipped Connect card or qualified Bitwarden consent integration.

## 6.3 SetBitwardenPreference (NEW)

Input: `{ "type":"object", "required":["declined"], "additionalProperties":false, "properties": { "declined": {"type":"boolean"}, "uses_bitwarden": {"type":"boolean", "description":"Record that the user says they use Bitwarden (enables offering Connect)."} } }`
Output: `{ "ok": true, "declined": boolean, "uses_bitwarden": boolean }`. Per user, not per device. Connecting clears `declined`. Errors: `FEATURE_DISABLED`, `INVALID_ARGUMENT`.

## 6.3a SearchBitwardenItems (NEW, P2, ADR-014)

Description: *Search the user's connected Bitwarden vault for login item names and registrable hosts matching a query (Stage 1 metadata discovery). Requires per-connection opt-in (`allow_item_name_discovery: true`) and a UserClient supporting the managed `credential-discover` extension. Never returns usernames, passwords, TOTP, notes, custom fields, URI paths/queries, or raw Bitwarden item IDs. Pass a returned `item_ref` into `RequestBitwardenLogins` to request explicit human permission (`SEC-2`) to use that credential on a specific web page.*

Input:
```json
{
  "type": "object",
  "required": ["query"],
  "additionalProperties": false,
  "properties": {
    "query": {
      "type": "string",
      "minLength": 2,
      "maxLength": 80,
      "description": "Search term (service name or domain fragment). Wildcards and empty queries are rejected."
    },
    "connection_id": { "type": "string", "pattern": "^bwc_[0-9A-HJKMNP-TV-Z]{26}$" },
    "limit": { "type": "integer", "minimum": 1, "maximum": 10, "default": 5 }
  }
}
```

Output:
```json
{
  "type": "object",
  "required": ["ok", "items", "truncated"],
  "additionalProperties": false,
  "properties": {
    "ok": { "const": true },
    "items": {
      "type": "array",
      "maxItems": 10,
      "items": {
        "type": "object",
        "required": ["item_ref", "name", "hosts"],
        "additionalProperties": false,
        "properties": {
          "item_ref": {
            "type": "string",
            "pattern": "^bwi_[0-9A-HJKMNP-TV-Z]{26}$",
            "description": "Ephemeral opaque handle (TTL <= 300 s) bound to (user, conversation, agent, connection)."
          },
          "name": { "type": "string", "minLength": 1, "maxLength": 120 },
          "hosts": {
            "type": "array",
            "maxItems": 5,
            "items": { "type": "string", "maxLength": 253 }
          }
        }
      }
    },
    "truncated": { "type": "boolean" }
  }
}
```

Rate limit: `<= 30` queries/hour/connection. Errors: `FEATURE_DISABLED` (opt-in off), `FEATURE_UNAVAILABLE` (stock Protocol v0 UserClient lacks `credential-discover`), `INVALID_ARGUMENT`, `NOT_CONNECTED`, `CONNECTION_AMBIGUOUS`, `USER_CLIENT_OFFLINE`, `USER_CLIENT_LOCKED`, `RATE_LIMITED`.

Local managed qualification (2026-12-02): the native controller maps this existing tool contract to ordinary `{operation:"search",context_ref,input}`. Trusted owner management must select our explicitly versioned paired-peer profile; no stock discovery API is claimed or probed. The receiver alone retains raw mappings and produces the existing public output. The public MCP companion remains unchanged. A selected request uses `item_ref`; pending-request deduplication includes that opaque selection, so two accounts on the same origin cannot share one pending grant. Unsupported `keywords`/`repick` refuse before pending-intent reuse. See [the private managed contract](07-architecture.md#79-local-managed-discovery-profile) and [US-23](05-user-stories-acceptance.md#us-23-local-managed-metadata-discovery-and-exact-item-selection-p2-rc1-local-qualification). Real human approval remains gated; local fixtures retain unverified-human/production capabilities false.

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
          "item_ref": { "type": "string", "pattern": "^bwi_[0-9A-HJKMNP-TV-Z]{26}$",
                        "description": "Optional opaque item reference from SearchBitwardenItems (ADR-014). Still requires fresh explicit human approval (SEC-2) and exact origin verification (SEC-6/SEC-7)." },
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
Each valid login binds the authenticated browser and agent context at creation. `website` outputs contain the normalized origin only. Reject userinfo, fragments containing secrets, malformed ports, and forbidden hosts before logging; validate URL semantics beyond the schema pattern.

Partial failure rule: if some logins fail validation (e.g. one host mismatch) the call still returns `ok:true` with those grants in `state:"error"`; if **all** fail return `ok:false` with the first error.

Approval note (mandatory per-grant state-change notification; never wait for the rest of the batch; MUST contain no secrets):
```json
{
  "type": "object",
  "required": ["type", "provider", "request_id", "event_id", "results"],
  "additionalProperties": false,
  "properties": {
    "type": { "const": "credential_approval" },
    "provider": { "const": "bitwarden" },
    "request_id": { "type": "string" },
    "event_id": { "type": "string", "description": "Opaque durable notification id for delivery deduplication." },
    "results": {
      "type": "array",
      "items": {
        "type": "object",
        "required": ["entry_id", "website", "state", "revision"],
        "allOf": [{ "if": { "properties": { "state": { "const": "granted" } }, "required": ["state"] }, "then": { "required": ["expires_at"] } }],
        "additionalProperties": false,
        "properties": {
          "entry_id": { "type": "string" },
          "website": { "type": "string" },
          "state": { "enum": ["granted", "denied", "timed_out", "not_found", "ambiguous", "cancelled", "error", "expired", "revoked", "consumed"] },
          "revision": { "type": "integer", "minimum": 1 },
          "expires_at": { "type": "string", "format": "date-time", "description": "Absolute server deadline; required by the behavioral contract when state is granted." },
          "expires_in_s": { "type": "integer", "minimum": 0, "description": "Advisory remaining time at dispatch; never authorization to fill." },
          "error_code": { "$ref": "grokbot:keychain/error-code" }
        }
      }
    }
  }
}
```
Notification delivery is at least once. Persist the grant state/revision and metadata-only outbox event in one DB transaction; deliver only to the authenticated originating conversation/agent, deduplicate `event_id`, and ignore lower/equal revisions per grant. Recheck state and absolute expiry before dispatch: replace a stale `granted` event with the current `expired`/`revoked`/`consumed` snapshot at its newer revision; never extend TTL for delivery. A granted result includes `expires_at`; `expires_in_s` is advisory remaining time at dispatch. Immediately before resuming the agent, the trusted receiving runtime rechecks current grant state/expiry against server time and suppresses a stale granted announcement. The model never uses a relative countdown as authorization. On authoritative receiver transport or connection-controller restart fence every subcontext in the old transport epoch; loss of only one isolated operation subcontext/browser fences only that context. Reconcile affected in-flight grants with an unresolved persisted submission intent as `consumed` (`SUBMISSION_UNKNOWN`); reconcile other lost granted credentials as `revoked` (`GRANT_GONE`) and abandoned pending requests as `error` (`GRANT_GONE`), then enqueue those updates; do not silently resend. A final batch summary is optional and contains current states only. No notification is sent into an ended conversation; state/audit cleanup still occurs.

A previous `APPROVAL_DENIED` for this origin in the same authenticated task blocks re-request before any protocol send unless the Tool Service has a new direct owner-message authorization for that retry. Agent text, page content, repick and keyword changes do not clear denial.

An `id` query for `repick:false` may reuse a previously approved item only while its credential ID is still inside a live receiver grant in this same authenticated context. After consume/expiry/restart, any owner-authorized new request uses domain/search and fresh selection; never persist vault item IDs to preserve this optimization. Reusing an item selector never reuses approval or authorizes another release.

Behavioural rules: duplicate websites in one call -> `INVALID_ARGUMENT`. `repick:true` only discards matching grants in the same authenticated context before requesting anew and **bypasses** the 30 s idempotency window (G-19). Request sending is idempotent per `(user_id, conversation_id, agent_id, browser_id, connection_id, website_origin, keywords_hash, 30 s)` window: a repeat call within the window while pending returns the same `entry_id`. Each such request is additionally fenced to its receiver epoch; the same public request arguments cannot reactivate an abandoned epoch. Controller status checks use the project-owned `getRequestStatus` adapter, not an invented upstream status endpoint; they stop on final states and never trigger another credential release.

## 6.5 FillCredential (EXTENDED)

Description addendum: *entry_id values starting `bwg_` are Bitwarden grants: Grok Bot's secure fill component, not you, types the login into the active tab and submits. You never receive a username, password, or code, and learn only whether the fill was submitted. Submitted is not signed in, so check the page afterwards.*

Canonical public input (the checked-in [schema](../../schemas/fill-credential.schema.json) and validator own this wire shape):
```json
{
  "type": "object",
  "required": ["entry_id", "site"],
  "additionalProperties": false,
  "properties": {
    "entry_id": { "type": "string", "minLength": 1, "maxLength": 64 },
    "site": { "type": "string", "format": "uri", "pattern": "^https://" },
    "mode": { "enum": ["login", "totp_only", "fill_new_password"], "default": "login" },
    "submit": { "type": "boolean", "default": true }
  }
}
```
Output:
```json
{
  "type": "object",
  "required": ["ok", "submitted", "fields_filled"],
  "additionalProperties": false,
  "properties": {
    "ok": { "const": true },
    "submitted": { "type": "boolean" },
    "fields_filled": { "type": "array", "items": { "enum": ["username", "password", "totp"] } }
  }
}
```
The earlier `auto`/`username_only`/`password_only`, public `complete`, and extra output fields were a draft extension proposal conflicting with the canonical schema; they are not public parameters or implemented compatibility aliases. Login stage selection and same-item continuation belong to the private receiver workflow. `totp_only` and `fill_new_password` remain P2 schema values and are unavailable in the local PR-09 login slice; no phase capability is promoted by this clarification.
Execution contract (proposed normative order; Bitwarden path only):
1. Authenticate and authorize the context in 6.0.1, then resolve owner-scoped durable grant metadata without contacting the receiver or releasing credentials. An owner-authorized `SUBMISSION_UNKNOWN` returns that same non-retryable error with `ask_user` before capability, epoch, expiry or generic consumed checks, including when the receiver is missing, incompatible or restarted. Otherwise return `GRANT_GONE` if missing/consumed/revoked or from an old receiver epoch, `GRANT_EXPIRED` if expired, and `GRANT_PENDING` if pending/pending_creation. Before permitting new/live native work, validate the managed receiver's initialized/restricted capability profile: missing/incompatible capability returns `FEATURE_UNAVAILABLE` with `use_secure_form`; unverified fresh approval returns `APPROVAL_POLICY_UNVERIFIED`. Validate mode/kind without requesting plaintext.
2. Atomically claim the grant operation and exclusive authenticated browser control; contention returns `FILL_IN_PROGRESS` without input or queuing. Bind a unique operation to receiver session/epoch, real Chrome tab ID, document generation, frame and exact HTTPS grant origin. `site` is a hint, never authority. Commit durable operation intent before dispatch. Agent input/navigation waits or fails while the fill owns control; reconnect cannot silently substitute a receiver or target.
3. Establish screenshot, DOM, accessibility-tree, event and value-attribute observation exclusion **before** locating/focusing fields or permitting receiver input. Password inputs remain masked outside fill windows. Keep every filled field sensitive until confirmed cleared or its document is destroyed; withhold observations if masking cannot be guaranteed. A private CDP channel may reach the extension worker and trusted tab metadata, but never carries credential values or raw host typing commands.
4. The receiver independently checks grant/owner/epoch/absolute expiry and target document before each input and submit. Method picker/SSO-only pages return `UNSUPPORTED_PAGE`. Receiver-internal field selection uses autocomplete, types, labels and open Shadow DOM (G-12); password/confirmation input requires visible enabled `type="password"` targets. Reject ambiguous, hidden, readonly or non-password targets; refuse cross-origin/non-HTTPS form actions (`HOST_MISMATCH`/`INSECURE_ORIGIN`) and GET credential submission (`UNSUPPORTED_PAGE`) before insertion. Revalidate focus and document identity instead of following a changed active target.
5. The receiver fills internally from its already approved transient item; the controller dispatches only an opaque `fillGrantedLogin` operation. The controller records durable potential-submission intent before dispatching a submitting operation, and the receiver records its operation's input/submit progress before those effects. Persist/return bounded acknowledgment metadata only. Replayed operation IDs return a recorded outcome or an unavailable result without another input/submit. If submission may have occurred but acknowledgment is lost, consume/discard the grant and return `SUBMISSION_UNKNOWN`/`ask_user` without automatic retry. `submitted:true` means an acknowledged submission action, never successful website authentication. Internal operation/receipt field schemas require their implementation contract; they add no model-facing parameters here.
6. The receiver clears inserted credential values before returning browser control after success, `submit:false`, known submission failure or timeout. `submitted:false` is a known no-submit outcome. If cleanup is unconfirmed, withhold inspection and return `FILL_FAILED` unless submission uncertainty requires `SUBMISSION_UNKNOWN`; receiver loss requires quarantine/discard of that browser context. A clean, acknowledged username-only stage may privately retain the same released item for the next password stage of this one origin-bound workflow under its original absolute TTL. Password/login completion, `submit:false`, uncertainty or unsafe input consumes/discards the item. There is no public completion flag, renewed deadline or another credential release.
7. Filter receipt metadata in the receiver before discarding values; controller/backend independently validate allowed fields. Apply expiry/disconnect/conversation-end cancellation before further input. A valid pre-input rejection preserves the grant. Release ownership only after verified cleanup or quarantine/discard makes agent control safe; clearing owned input fields alone is not a claim that arbitrary page copies or process memory were erased. Return field names and allowed outcomes only; perform any site-specific signed-in verification afterward through a qualified redacted observation path as a separate task.

Status: **PROVISIONAL** (technical design; no runtime validation claimed).
- **CT-FILL-1:** While a fill operation owns a browser, the browser broker shall reject competing credential fills with `FILL_IN_PROGRESS` before they emit input.
- **CT-FILL-2:** If the pinned document changes before credential input, then the Extension Credential Receiver shall stop the operation without typing into the replacement document.
- **CT-SUBMIT-1:** If submission acknowledgement is lost after dispatch may have occurred, then the Fill Controller shall return `SUBMISSION_UNKNOWN` without replaying submission.
- **CT-NOTIFY-1:** When a grant changes state, the notification service shall enqueue its state and revision without waiting for other grants in the batch.

## 6.6 RequestBitwardenSaveLogin (NEW, P2; requires D-3)

Input:
```json
{
  "type": "object",
  "oneOf": [
    { "required": ["site", "username_ref"], "not": { "required": ["regenerate_for"] } },
    { "required": ["regenerate_for"], "not": { "anyOf": [{ "required": ["site"] }, { "required": ["username_ref"] }, { "required": ["password_rules"] }, { "required": ["title"] }, { "required": ["collection_hint"] }, { "required": ["connection_id"] }] } }
  ],
  "additionalProperties": false,
  "properties": {
    "site": { "type": "string", "pattern": "^https://", "maxLength": 2083, "description": "The https sign-up page." },
    "username_ref": { "type": "string", "minLength": 1, "description": "Opaque owner/conversation-bound Secure Form field reference, resolved only inside the executor; no username value enters tool arguments. This secure ingress adapter is proposed and requires platform capability validation." },
    "title": { "type": "string", "minLength": 1, "maxLength": 80, "description": "Non-secret proposed title; defaults to host. Never returned to the model from a vault response." },
    "password_rules": {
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
    "regenerate_for": { "type": "string", "pattern": "^bwg_", "description": "Replacement allowed only before any submission intent exists; otherwise SIGNUP_ALREADY_COMPLETED (conservative, not proof of account creation)." },
    "connection_id": { "type": "string" }
  }
}
```
Output schema:
```json
{
  "type": "object",
  "required": ["ok", "request_id", "entry_id", "state"],
  "additionalProperties": false,
  "properties": {
    "ok": { "const": true },
    "request_id": { "type": "string", "pattern": "^bwr_[0-9A-HJKMNP-TV-Z]{26}$" },
    "entry_id": { "type": "string", "pattern": "^bwg_[0-9A-HJKMNP-TV-Z]{26}$" },
    "state": { "const": "pending_creation" }
  }
}
```
Asynchronous save note schema (delivery/authorization/revision rules in 6.4 apply):
```json
{
  "type": "object",
  "required": ["type", "provider", "request_id", "event_id", "entry_id", "revision", "state"],
  "additionalProperties": false,
  "properties": {
    "type": { "const": "credential_save_result" },
    "provider": { "const": "bitwarden" },
    "request_id": { "type": "string" },
    "event_id": { "type": "string" },
    "entry_id": { "type": "string" },
    "revision": { "type": "integer", "minimum": 1 },
    "state": { "enum": ["created", "denied", "timed_out", "cancelled", "error"] },
    "error_code": { "$ref": "grokbot:keychain/error-code" }
  }
}
```
 The save event uses `created` as a vault-write outcome; the associated `kind:new_login` grant moves `pending_creation -> granted`, so `FillCredential` uses the ordinary granted-state checks. A denial/timeout/error discards the generated value in the receiver; no generated value reaches the controller.

`regenerate_for` is an alternative input containing only that field. Authorize the metadata first. If any submission intent is recorded, return `SIGNUP_ALREADY_COMPLETED` before generic consumed/expired handling and ask the user to verify account state. The code means regeneration is unsafe, not that Grok Bot proved account creation. Otherwise resolve the owner-bound site, secure username reference, and generation rules from the still-live unsubmitted grant, never from new model parameters; a consumed/expired/lost grant returns `GRANT_GONE`/`GRANT_EXPIRED`. Replacing an unsubmitted vault item requires a separately approved update/create capability and fresh human approval; if unavailable return `FEATURE_UNAVAILABLE`, retaining the previous item. Never delete or overwrite a usable credential based only on an agent-reported page rejection.

Password policy equals the generator semantics at https://bitwarden.com/help/generator/ (length/classes); implemented locally in the receiver using a CSPRNG (no agent input of any password).

## 6.7 `sign-in` skill change (normative text delta)

Replace step 2 ("1Password") with:

> 2. Password manager: at a username-and-password login that no saved Vault login fits, call `GetCredentialProviderStatus`. Follow its `route`:
>    - `use_provider:onepassword` -> `RequestOnePasswordLogins` then `FillCredential`.
>    - `use_provider:bitwarden` -> wait for any login redirect to settle on the actual sign-in form URL (G-12), then `RequestBitwardenLogins` then `FillCredential`. Wait for the approval note; do not call `FillCredential` on a pending `entry_id`. On `APPROVAL_DENIED`, `APPROVAL_TIMEOUT`, `USER_CLIENT_OFFLINE`, `USER_CLIENT_LOCKED`, `CREDENTIAL_NOT_FOUND`, or `APPROVAL_POLICY_UNVERIFIED`, go to step 3. On `FILL_IN_PROGRESS`, await the current fill result rather than issuing another fill; on `SUBMISSION_UNKNOWN`, inspect the page through the redacted browser view and ask the user before starting another sign-in attempt.
>    - `offer_connect:<provider>` -> offer the matching Connect card once, only if the user told you they use it.
>    - `secure_form` -> step 3.
>    Never mention a provider the user has not said they use. To the user say "Bitwarden approved it and Grok Bot filled it".

Sign-up step: "Signing up where the user lets you pick the password": if Bitwarden is connected and `RequestBitwardenSaveLogin` is available (P2) use it; else `Vault save kind:"login"` as today.

One-time codes: add "when Bitwarden filled the code (`mode:totp_only`) you are done".

`vault` skill: line "try 1Password next when it is connected" becomes "try the connected password manager next, as the `sign-in` skill says".

## 6.8 Settings and card UI contract (non-tool)
- Settings > Connect apps: row "Bitwarden" with states Not connected / Connected / Reconnect needed; actions Connect, Disconnect; detail pane shows label, paired date, last used, audit list, relay URL (advanced), pairing method. Use plain text "Bitwarden" (never "BitWarden") and a generic vault/key icon until Bitwarden trademark/logo clearance (D-6, G-13) is obtained; include attribution *"Bitwarden is a trademark of Bitwarden, Inc."*
- Owner-only Settings operation `setPreferredProvider{preferred_provider:null|"onepassword"|"bitwarden"}` atomically clears the user's previous preference and sets at most one new preference. This operation is not exposed as an agent tool. If the preferred provider is unusable, routing still selects another usable candidate. `SetBitwardenPreference` remains limited to declined/uses flags.
- Denial protection is orthogonal to connection state: `paused_until` prevents new credential requests using `RATE_LIMITED`, `next_action:retry_after`, and `retry_after_s`; existing granted fills retain normal TTL/authorization checks. **PROVISIONAL test/default candidate, owner approval required before activation:** fifth `APPROVAL_DENIED` decision in a sliding 600 s window pauses requests for 600 s. Other failures do not count. Expiry clears the pause; owner Settings Resume clears the window/pause and audits the action. Agent retry never resumes it early.
- Cancel targets explicit request/grant IDs in the owner's authenticated receiver subcontext/conversation, is idempotent, abandons only their pending protocol IDs, and instructs the receiver to discard/revoke the still-live granted members of that request. It does not rotate the connection's authoritative transport epoch, transfer ownership or invalidate another subcontext's grants; whole-connection disconnect/revoke fences every subcontext. It cannot undo completed submission or a remote vault release. No cancellation protocol message is invented for v0.
- Deep link `grokbot://app/v1/plugin/native?id=bitwarden`.
- Chat companion card while pending: "Waiting for your approval in Bitwarden for <host> (reason: <reason>)" with Cancel, timer to timeout. Plain text only (SEC-14).

## 6.9 Shared schemas

Register the two absolute `$id` schemas in 6.0 and below before validating references in other schema blocks. No unresolved local `$defs` reference is implied. `ErrorCode` contains exactly the catalogue strings:

```json
{
  "$id": "grokbot:keychain/error-code",
  "type": "string",
  "enum": [
    "FEATURE_DISABLED",
    "FEATURE_UNAVAILABLE",
    "INVALID_ARGUMENT",
    "INSECURE_ORIGIN",
    "NOT_CONNECTED",
    "CONNECTION_REVOKED",
    "CONNECTION_AMBIGUOUS",
    "PAIRING_FAILED",
    "RELAY_UNAVAILABLE",
    "USER_CLIENT_OFFLINE",
    "USER_CLIENT_LOCKED",
    "APPROVAL_DENIED",
    "APPROVAL_TIMEOUT",
    "CREDENTIAL_NOT_FOUND",
    "CREDENTIAL_AMBIGUOUS",
    "HOST_MISMATCH",
    "GRANT_GONE",
    "GRANT_EXPIRED",
    "GRANT_PENDING",
    "PAGE_NOT_ACTIVE",
    "UNSUPPORTED_PAGE",
    "NO_LOGIN_FORM",
    "FILL_FAILED",
    "TOTP_UNAVAILABLE",
    "RATE_LIMITED",
    "SIGNUP_ALREADY_COMPLETED",
    "PROTOCOL_ERROR",
    "INTERNAL",
    "FILL_IN_PROGRESS",
    "SUBMISSION_UNKNOWN",
    "APPROVAL_POLICY_UNVERIFIED"
  ]
}
```
 IDs are ULID (Crockford base32, 26 chars) with prefixes: `bwc_` connection, `bwr_` request, `bwg_` grant, `bwi_` item reference (ADR-014), `bwa_` audit event.

## Proposed companion integration transport and authority boundary

The [authenticated companion design](../architecture/grok-companion-integration.md) adds packaging, transport authentication and safe account metadata around Track 2. Existing `bitwarden_pairing_guide`, `bitwarden_pairing_confirm`, `bitwarden_pairing_status`, `bitwarden_request_login`, `bitwarden_request_result`, `bitwarden_connection_status` and `bitwarden_scrub_text` remain the current implemented companion surface. The two binding tools ([ADR-035](../adr/0035-two-sided-binding-confirmation-code.md)) carry strict schemas — `connection` matches `^c\.[0-9a-z]{22}$`, `code` matches `^[0-9]{6}$` — and reach the page room only through the Worker's internal route, whose header a public client can never send. `bitwarden_pairing_confirm` returns exactly `{status:"bound"}` or one indistinguishable `PAIRING_NOT_CONFIRMED` error for every refused confirmation; `bitwarden_pairing_status` returns exactly `{state}` with `unknown` for handles no session holds. The two request tools ([ADR-037](../adr/0037-owner-verified-login-requests-and-approval-modes.md)) put the owner's access page in the loop: `bitwarden_request_login` takes `{connection, website, reason?}` — `website` an `https:` origin without user info, path, query, or fragment, `reason` optional plain text of at most 200 characters — and `bitwarden_request_result` takes `{connection, request}` with the opaque `r.` handle; both return exactly `{request: {id, website, reason, state}}` with the state one of `pending`, `auto_approved`, `approved`, `denied`, or `expired`. The record is the decision only: no credential is looked up, released, or delivered, an allowance of the owner's chosen mode skips only the prompt, unknown handles and unknown ids answer one indistinguishable `REQUEST_NOT_FOUND`, a session in another state answers `SESSION_NOT_ACTIVE` naming that state alone, and the pending and hourly limits answer a fixed `LOGIN_REQUEST_LIMITED`. This document does not add a public MCP wrapper for native `RequestBitwardenLogins`, `FillCredential`, save, target selection, enrollment or key management. Their existing Track 1 schemas, semantic defaults and native activation gates are unchanged.

A future live-status implementation derives the owner from a verified principal and returns only a closed state/capability/freshness/next-action projection consistent with provider-status restrictions. It distinguishes `guidanceOnly` from verified live data; unavailable or stale sources remain unknown. Developer diagnostics expose fixed component/error categories, not raw app transcripts, browser content, file contents, configuration values or upstream errors. Optional metadata progress/wait cancellation reuses the existing outbox/event revision semantics without creating or cancelling credential effects.

No new protected wire schema is implemented by this planning change. Each implementation slice must add its canonical JSON Schema and positive/negative contract tests before advertising the new DTO. Client-supplied `user_id`, `_meta`, `clientInfo`, conversation, agent, browser, epoch, MCP session or idempotency ID is not a trusted native identity assertion. The required complete native binding must come from the qualified runtime; absence refuses privileged forwarding.

Public health and synthetic guidance may remain anonymous. Protected account tools require validated authorization on every request under the selected compatible MCP/OAuth profile, with fixed transport failures. Tokens are held by private client/runtime authentication storage, never request arguments, model-visible results, logs, query strings or bundled configuration. Native pairing tokens do not enter this channel even after OAuth succeeds. If the host lacks a qualified secure pairing surface, return guidance/unavailability rather than a paste-to-chat/CLI fallback.

The current MCP wire version remains pinned until compatibility testing explicitly changes it; reviewing newer authorization guidance does not upgrade the implementation. A signed delivery capability or webhook receipt can establish only the permitted delivery event, never a Bitwarden approval. The existing exact origin, original TTL, per-release human approval, receiver-only plaintext, pre-effect witness, terminal uncertainty and observation controls apply unchanged.

## Proposed primary access-coordination profile

The [primary browser-session/local-CLI design](../architecture/browser-session-access.md) extends future MCP coordination beyond the earlier metadata-only lane. This section does not add a tool or change an existing schema. The three current companion tools and metadata-only profile continue to refuse native commands. Before implementation, freeze a distinct versioned access-coordination contract with the following authority boundaries; do not broaden metadata-only tools by accepting extra arguments.

| Surface | Permitted operation / output | Required authority |
| --- | --- | --- |
| Secure owner page | Vault login/unlock, two-sided connection confirmation, explicit mode choice, fresh item-release decision and Disconnect | Authenticated owner plus same-challenge receiving-account/source/receiver/scope binding; secrets never enter MCP or chat |
| Access-session status | Current mode, active/suspended/disconnected state, bounded freshness/expiry and fixed next actions | Authenticated owning principal; an opaque session reference is not authorization |
| Scoped login intent / wait / cancellation | Correlated opaque intent and bounded approval/delivery/submission outcomes, never credential values | Current source generation/lease, exact owner/native operation context and independently enrolled receiver; cancellation never claims reversal of a completed effect |
| Private source transport | Source-signed liveness/release proof and sealed individually approved item | Current confirmed page or CLI source; exact request/receiver/context binding, freshness and replay protection |
| Receiver/controller | Existing opaque grant, exact-origin fill intent and bounded receipt | Existing independent receiver/bootstrap/operation permit, current source lease and preserved effect witness; never a public private-control proxy |

Revalidate ownership, source generation and lease after awaited work and before projection/effect. Old session IDs, reconnects, second tabs and stale source messages cannot transfer authority. Missing source/receiver/context returns an existing bounded unavailable error; an unqualified approval profile retains `APPROVAL_POLICY_UNVERIFIED`. No new error codes, public tool names, transport-version changes or schemas are registered by this design. Definition of exact fields, bytes/depth/item/rate/deadline limits, secure enrollment and supported authentication profile is required before that profile is enabled. Two-sided connection confirmation does not create per-release approval or independently prove a native browser context.

## 6.10 Protected extension input capability

Status: separately gated implementation components; live Grok Bot host integration remains unqualified. The default public companion does not advertise this tool. [The delivery decision](../adr/0038-owner-signed-extension-delivery.md) and [implementation checkpoint](../plan/extension-delivery-implementation.md) retain the missing source/receiver live transport, host adapter, durable journal and observation-exclusion qualification.

`bitwarden_fill_request` requires `companion:fill:request`, authenticated trusted conversation/agent/browser context and a private `ExtensionFillPort`. Its canonical input/output are in [the extension fill schema](../../schemas/extension-fill-request.schema.json). Input contains exactly `connection`, `request`, `website`, `mode` (`login`, `username`, `password`, `totp`) and `idempotency_key`. The website is an exact HTTPS origin. The model supplies neither credential values, raw item identifiers, selectors, browser/tab identity, nor authorization evidence.

The private coordinator binds one approved request to its enrolled source/receiver and actual browser target, reserves a durable idempotency record before dispatch, and routes only an owner-signed sealed item. Output contains exactly `state` (`filled`, `unavailable`, `refused`, `input_unknown`) and `fields_filled` (bounded username/password/TOTP roles). No ciphertext, password, TOTP, raw item ID or host diagnostic appears in MCP output. An uncertain input result is terminal for automatic retries. This operation does not submit a form and does not establish website sign-in. Existing decision-record tool schemas remain unchanged.


### Owner account-card lifecycle

The private owner-page WebSocket accepts `account.disconnect` for reusable account reset, distinct from terminal `disconnect`. Every updated page command carries the current nonnegative safe-integer `accountRevision`, supplied by state snapshots; legacy commands without it mean zero. Account reset increments the persisted revision, clears binding/account/challenge/allowances/requests and returns to `opened`. Commands from another revision are refused. This metadata never grants credential release; the page's source controller must still hold the current keys. The UI starts `bind` after explicit successful local unlock and keeps the confirmation code owner-read.


## 6.11 Staging hosted trusted-browser tools

These tools are exposed only under `APP_ENV=staging` and remain separate from the protected extension port above. [Single-code enrollment](../adr/0043-single-code-enrollment-and-shared-connection-status.md) trusts Grok Bot and the hosted control plane, including first-recipient selection. It supplies no extension/host attestation or independent malicious-agent/service protection. Credentials remain absent from our MCP/chat surface; destination scripts and privileged browser tools can observe filled values.

| Tool | Input and bounded output | Authority and sequence |
| --- | --- | --- |
| `bitwarden_browser_pair` | Exactly `connection`. Returns `waiting_browser` with one invitation and `expires_at_ms`; `waiting_confirmation`/`paired` with public `fingerprint`; or `unavailable`/`confirmation_required` containing **only `state`**. | Successful six-digit acceptance creates one grant lasting 120 seconds from acceptance. Give its invitation to our extension; automatic receipt/pin validation and own-key acknowledgement finish binding. Retries reuse the invitation/deadline. Public fingerprints are identity metadata, not instructions for a second human comparison. Missing/spent/expired authority or receiver replacement requires a fresh code, currently by Disconnect and reconnecting Bitwarden. |
| `bitwarden_browser_fields` | Exactly `connection`, exact HTTPS `website` origin. Returns `ready` with bounded discovery candidates, or `unavailable`. Candidates contain opaque frame/field handles and kind/role hints, never values, selectors or labels. Optional `human_check: true` means a bot check replaced the page. That frame has no fields. | Discover current fields before requesting a fill. For `human_check`, ask the owner to complete the check in the hosted browser, then discover again. Handles last thirty seconds and are bound to actual browser target metadata; changed or unsupported targets refuse. |
| `bitwarden_browser_teach` | Exactly `connection`, exact HTTPS `website` origin and `point` containing integer `x` and `y` in 0–65535 and `role` from `username`, `password`, `totp`. Only `username` accepts optional `review: "owner"`. | Use top-level viewport CSS pixels. With owner review, wait up to 30 seconds for an access-page decision. On `retry_allowed`, rediscover immediately and request a new manually approved `login` fill. Without review, require popup opt-in and return only `highlighted` for local review. Either mode may return `unavailable`. Stop on refusal. Never replay automatically. Sharing is a private owner decision. Reject any MCP sharing parameter. Neither the decision nor a pattern appears in the tool result. |
| `bitwarden_browser_cleanup` | Exactly `connection`, canonical HTTPS origin `website` and UUID `idempotency_key`. Returns only `pending`, `cleared`, `cleanup_failed`, `not_managed` or `unavailable`. | Requests early removal of an already managed site. Retry the same key. No enumeration, wildcard, policy controls or extension of access. Only `cleared` confirms local browser cleanup. |
| `bitwarden_pending_events` | Exactly `connection`. Returns `state` and `events` with only `operation_id` and `event` (`fill_ready` or `fill_completed`). | Hosted staging only. Non-consuming snapshot of current events before original intent expiry. Deduplicate by operation and event. |
| `bitwarden_wait_for_event` | `connection`, `operation_id` (original idempotency UUID), optional integer `timeout_seconds` (1–30, default 30). | Hosted staging only. One matching event on `ok`. Empty events on `timeout`, `busy`, `stopped` or `unavailable`. Only timeout permits another wait within the original deadline. Never authorizes input. |
| `bitwarden_register_webhook` | Exactly `connection` and `routine_id` (UUID to opt in, JSON null to remove). Returns `registered`, `removed`, `receiver_not_paired`, `source_required`, `setup_required`, `verifying`, `verification_failed` or `unavailable`. | Staging only. Only on explicit request, the unlocked source privately verifies the exact api2.cursor.sh automation webhook for that UUID via HTTP 200 on an event-only `verification` probe. Operator-provisioned destinations remain supported. Never accept a URL, key, headers or message body from MCP. The outbound fill JSON has only `event` (`fill_ready` or `fill_completed`) and `operation_id`. Recheck the existing operation. |
| `bitwarden_browser_fill` | `connection`, optional integer `wait_ms` (0–3000, default 2000 with selection and 3000 otherwise, 0 for immediate status), exact HTTPS `website`, `mode` (`login`, `username`, `password`, `totp`), UUID `idempotency_key`, optional bounded `reason`, optional UUID `account_handle`, optional opaque `selection` (`discovery_id`, `frame_handle`, requested role/field handles). Returns only operation/request handles, fixed state and `fields_filled`. | First call without selection requests local item choice/Allow fill unless an explicit current hosted fill allowance applies. Ambiguity returns `needs_account`; discover accounts and retry with a selected handle and a fresh key. Poll the same key; after readiness, refresh fields and commit exact handles. Human intent lasts at most 180 seconds; final delivery binding at most five seconds. `input_unknown` forbids automatic replay with a new key. `filled` is input, never successful authentication. |

The raw receiver invitation is a one-use enrollment capability intentionally delivered through the trusted agent, not a vault/session key or release approval. The control plane retains it only for retry until use, expiry or reset. Strict grant/receipt validators and contract tests in [the canonical internal hosted module](../../packages/common/src/hosted-delivery.ts) bind confirmation identity, connection, account revision, exact receiver key/epoch and original expiry; they are not a new public JSON-schema lane. Source/recipient private keys and raw vault item IDs are never protocol fields.

The source selects locally under [supported saved URI policies](../adr/0044-saved-uri-policy-for-owner-selected-logins.md) and requires every requested field in that same item. Final delivery is still exact-origin/target-bound. Owner-only chooser text may include a username to distinguish equal names, but hosted commands/results contain no usernames, item names/IDs, URI paths or credential values. Fresh local Allow fill is mandatory without an explicit current hosted fill allowance. Legacy decision allowances require re-enabling; shared Connected alone grants nothing and passive copies hold no release keys. Account Disconnect advances the revision and clears all copies of that connection without affecting unrelated connections.

### Website account discovery and automatic status

`bitwarden_browser_accounts` accepts exactly `{connection, website}` with an exact HTTPS origin. It returns `{state:"ready", count, accounts:[{account_handle,label,fields_available}], expires_at_ms}` or `{state:"unavailable"}`. Count equals the bounded list length (at most twenty); handles are UUIDs with at most three minutes of source-local lifetime. Labels default to Account 1, Account 2, etc.; only owner-entered non-secret aliases may replace them. The protocol never derives these labels from credential fields or item titles. This method neither releases nor approves credentials.

A fill's optional account_handle is part of its immutable idempotency fingerprint and must refer to the current source, exact website and eligible requested fields. Changing it under the same key refuses. Automatic operations bind the current allowance revision; Stop/expiry invalidates unused authority. Read-only automatic activity and informational push do not introduce approval endpoints. The existing notification resolver remains `{path, requestId}` and only focuses a current request. See the [owner-approved staging consent refinement](../adr/0045-hosted-fill-allowances-and-account-discovery.md).

### Website cleanup control

The admitted owner page uses private `browser.sessions` commands bound to the current account revision and source generation. Only an unlocked owner can enable cleanup or register an additional active HTTPS application after single sign-on. Each site has a separate opaque public ID for selecting it for cleanup. The browser receives a separate random ticket in the private control channel. The fixed `POST /pair/receiver-cleanup` route accepts only an extension-origin request with that ticket and a registration, poll, early cleanup request, failure or completion action. It returns only a fixed state. This deletion-only capability survives pairing loss without granting access to the vault or other sessions.

## Website approvals on staging

Each hosted fill still requires a separate operation. Reuse a current account handle when several logins match. With [website approvals](../reference/feature-flags/hosted-site-approvals.md) enabled, the unlocked page can approve subsequent matching operations locally. The caller cannot create a permission or infer one from a previous successful fill.
