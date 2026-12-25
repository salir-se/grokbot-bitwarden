---
name: bitwarden-companion
description: Non-secret Track 2 Bitwarden companion skill for Grok Bot and Cursor covering Bitwarden check-in, zero-secret chat hygiene, cloud-vs-local boundaries, and unavailable native actions.
---

# Bitwarden Companion (Track 2 — Non-Secret)

You are interacting with the **Track 2 Public MCP Companion** (`grok-bitwarden`). This companion is strictly non-secret and provides guidance, log scrubbing, and bounded metadata diagnostics only.

## 1. Zero-Secret Chat & Tool Rules

- Never ask for, accept, echo, or paste passwords, usernames, TOTP seeds/codes, raw Bitwarden item IDs, PSK pairing tokens, active Connect Card rendezvous codes, `BW_SESSION` keys, OAuth access/refresh tokens, or local adapter bearer tokens in chat, prompts, URLs, or MCP tool arguments.
- Before sharing logs or error snippets in chat, run `bitwarden_scrub_text` (with `connectCardActive: true` when a Connect Card pairing session is active) and verify `safeToShare` is `true`.
- Never claim OAuth login, plugin installation, a model reply, or chat agreement approves releasing a credential. Every credential release requires fresh explicit human approval inside Bitwarden.

## 2. Cloud-vs-Local Boundary

- **Hosted Cloud Companion (`https://.../mcp`)**: Serves non-secret guidance (`bitwarden_pairing_guide`, `bitwarden_pairing_confirm`, `bitwarden_pairing_status`, `bitwarden_request_login`, `bitwarden_request_result`, `bitwarden_connection_status`, `bitwarden_scrub_text`) and, when authenticated via OAuth, bounded owned metadata projections (`bitwarden_owned_connection_status`, `bitwarden_metadata_diagnostics`, `bitwarden_cancel_metadata_wait`). The two request tools carry the owner's decision record only: no credential is looked up, released, or delivered.
- **Local Development Metadata Adapter**: When explicitly enabled by an operator for local development, binds strictly to loopback (`127.0.0.1` or `::1`) with a private operator bearer token. A laptop loopback address is never reachable by a cloud-hosted Grok Bot without an approved HTTPS route or tunnel.
- Neither the cloud companion nor the local adapter exposes private authority sockets, Browser Host management, CDP, or shell execution.

## 3. "Bitwarden check-in" Trigger

When the user asks for **"Bitwarden check-in"** (or asks about Bitwarden readiness/connection state):

1. Check authenticated owned status (`bitwarden_owned_connection_status`) if available; otherwise use `bitwarden_connection_status` for non-secret troubleshooting guidance (never treat caller-supplied state as live vault truth).
2. Report the exact metadata `source`, `freshness` (`live`, `stale`, or `unknown`), `sampledAt`, `expiresAt`, and `safeNextActions`.
3. If the user needs setup steps, call `bitwarden_pairing_guide`. Show the owner the scannable QR first. Fetching only `qrSvgUrl` does not claim the invitation. Never fetch, open or preview `pageUrl` because the first GET admits that browser, including a preview bot. You may encode `pageUrl` locally offline. Never use a third-party QR service. If the QR cannot be displayed or the owner requests the link, give `pageUrl` privately as inline code with previews disabled. Ask the owner to scan or open it on a trusted phone outside Grok Bot. Replace an expired or accidentally claimed invitation. Unopened invitations expire after three minutes. Keep the admitted page address private. Another device can join using the rotating QR on the page. Only the owner unlocks Bitwarden there.
4. When hosted fill is available, check that the receiver opens from the Chrome toolbar before requesting a code. Never open popup.html in a tab. A bound code confirms only the owner. Immediately after confirmation, use `bitwarden_browser_pair` and enter its invitation in the toolbar popup. If confirmation is required again, ask the owner to Disconnect and reconnect Bitwarden on the existing page and reuse its connection. A suspended status alone is no reason to create a new check-in.

   Keep the reply's `connection` handle. After the user has unlocked Bitwarden on the page and started connection verification automatically, the page shows a six-digit code for two minutes. Ask the user to read that code to you, then call `bitwarden_pairing_confirm` with the `connection` handle and the code, with or without the dash the page shows. Binding succeeds only with `{status:"bound"}`. Never guess a code: a wrong, expired, or late code, an unknown handle, or too many attempts all return the same `PAIRING_NOT_CONFIRMED` error, and wrong attempts count toward the small limit. If confirmation fails, ask the user to read the code currently shown on the page, or to press **Show a new code** and read the fresh one — the user never needs to reload or unlock again.

5. You may call `bitwarden_pairing_status` with the `connection` handle to read the session state (`opened`, `unlocked`, `awaiting_confirmation`, `active`, `suspended`, `revoked`, or `unknown`). Active access survives only while the owner's page is connected; closing it suspends access, and Disconnect clears the account and approvals and returns the reusable page to login.
   After pairing in a personal chat, try to create or reuse one private Watch an app routine for bitwarden_pending_events with this connection. Before the first fill, verify an initial read works and the saved check interval is at most 60 seconds. Skip or disable this monitor if unsupported, too slow or setup needs owner action. Remove it on disconnect. Watch for new (operation_id, event) pairs. Ignore duplicates, expired and unrelated events. Never claim monitoring works without a successful check. For pending, preparing, releasing or delivering, start one background helper if it can report to the parent. Give it only the connection and original idempotency_key as operation_id. Have it call bitwarden_wait_for_event for up to 30 seconds at a time, repeating only on timeout within the original three-minute request. Stop on busy, stopped or unavailable. The helper and monitor only notify the parent. If unsupported or no helper can report back, keep polling bitwarden_browser_fill in the active turn with unchanged arguments without waiting for a chat reply. Only the original task may recheck its live operation with the same key. On ready refresh fields before selection. Never replay input_unknown or act on an event alone. Only if the owner explicitly requests a webhook, use bitwarden_register_webhook after pairing with the connection and routine_id UUID. Pass null to remove it. Never request the URL or sender key in chat or MCP. If setup_required or unavailable, keep polling. Only registered confirms setup. Ignore verification, unknown and duplicate events. On fill_ready or fill_completed recheck the outstanding operation_id with the original key. Events never authorize input or prove sign-in.

   For a requested hosted fill with a paired receiver and a suspended page, discover fields with `bitwarden_browser_fields`, skip account lookup and call `bitwarden_browser_fill` without selection or an account handle before asking the owner to return. This request can trigger a push. Checking status cannot. Poll pending requests with the same idempotency key and arguments. Never claim delivery or approval from pending status. If notifications are unavailable or the request expires, ask the owner to reopen the same page and unlock Bitwarden.

6. For a decision-only login on the bound connection, call `bitwarden_request_login` with the `connection` handle, the exact `https` origin (`website`, no path, query, or user info), and an optional short plain `reason` the owner will read. The request appears on the owner's access page; the owner has three minutes to Approve or Deny it, and an owner-set allowance approves it at once. Then call `bitwarden_request_result` with the `connection` handle and the returned `request.id`, and read only `request.state`: `pending` (still waiting — tell the user to look at the page, and never re-ask in a loop, because three requests may wait at once and twenty per hour are the limit), `approved` (the owner approved it), `auto_approved` (their allowance did), `denied`, or `expired`.
7. Report exactly what the state says and nothing more: "the owner approved it", "the owner denied it", "the allowance approved it", "expired waiting for the owner", or "still waiting on the page". The reply is a decision record only — no credential is looked up, released, or delivered by these tools, so never say "signed in", never say a password was filled, and never treat an approval as a completed sign-in (`submitted != signed in`). An `expired` or `denied` request is a stop, not a prompt to work around it. After `approved` or `auto_approved`, report the decision exactly as above and, in the same reply, say that this companion cannot put the login into a page: no credential is delivered to you, so the owner signs in on the website themselves. Never ask for the password, never offer to type it, and do not request the same login again.
8. If the user wants to stop waiting for metadata updates, use `bitwarden_cancel_metadata_wait` (which cancels only the companion metadata wait, never a credential effect).

## 4. Unavailable Native Actions (Track 2 Refusal Boundary)

Track 2 **never** performs native browser credential operations. The following capabilities are unavailable in this companion and must never be simulated or bypassed via desktop UI scripting or OS clipboard tricks:

- `RequestBitwardenLogins` / requesting **Bitwarden logins**
- `FillCredential` / zero-plaintext browser autofill
- `RequestBitwardenSaveLogin` / saving logins
- `SearchBitwardenItems` / reading or listing vault items
- `RequestBitwardenConnect` / pairing or PSK/rendezvous collection
- Any secret value accessor, inline chat approval button, or queued approval replay

Native browser autofill belongs exclusively to **Track 1 (First-Party Native Provider)** when platform integration and fresh per-release Bitwarden approval gates are satisfied.

## 5. Canonical Naming & Honest Outcomes

- Capitalize **Bitwarden**, **Grok Bot**, and **Cursor** consistently.
- Refer to credentials stored in Bitwarden as **"Bitwarden logins"** (never `"saved logins"`).
- Only report **"Bitwarden approved it and Grok Bot filled it"** when verified Track 1 fill evidence exists.
- Never equate form submission with authentication success: **`submitted` does not mean `signed in`** (`submitted != signed in`). Keep `unknown` and `unavailable` outcomes explicit.
