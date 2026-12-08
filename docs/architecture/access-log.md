# Tab-local access-log export

The owner can stop vault access first and download observations afterwards. **Your access log** is independent of the connected-only settings card. The same control is available on an expired page, where the entrypoint runs only the local exporter: no socket, unlock controller or source is created.

The journal lives in this page's tab sessionStorage, with an in-memory fallback. Refresh, reconnect and Bitwarden Disconnect retain it; different paired page addresses use different keys. It does not restore access, share history with other tabs/devices, or add server retention. Browser session restoration can retain sessionStorage, so this is not a secure-erasure guarantee on tab close. Download before ending the tab session. The downloaded file contains website-activity metadata and remains under the owner's control.

## JSONL version 1

The first line has `type: "access_log"`, `version: 1`, `scope: "this_tab"`, UTC `exported_at`, `dropped_events`, `refresh_retention` and the fixed evidence/continuity descriptions. Every following line is one object containing:

The [canonical JSON Schema](../../schemas/access-log-line.schema.json) describes each line, with the header first and observations following it.

| Field | Meaning |
| --- | --- |
| `sequence`, `observed_at` | Tab observation order and local-clock UTC timestamp; not a trusted service audit clock. |
| `event`, `state` | Fixed connection, transport, allowance, request, fill, disconnect or observation status. |
| `request_ref` | Export-local number correlating request/decision/fill observations; null for global observations. |
| `origin` | Destination HTTPS origin, or null when the tab never observed that request's destination. No URL path, query, fragment or user information. |
| `fields_requested`, `fields_filled` | Arrays containing only username/password/totp role names, never values. |
| `approval` | Manual or allowance mode observed for the request, or null when unknown/not applicable. |
| `expires_at` | Observed timed allowance expiry in UTC, otherwise null. |

Unchanged snapshots are deduplicated. The ring retains the latest 1,000 events and counts dropped entries. A new page observation marks each initialization; transport loss is recorded, and interrupted preparing/releasing/delivering operations receive `outcome_unconfirmed` observations. A receipt arriving without its earlier request records unknown destination/requested roles rather than guessing. Historical observations remain historical if a later receipt clarifies them.

Retained data is bounded and validated with exact keys and fixed enums before reuse. Invalid/oversized history is replaced with a `history_unavailable` marker. Storage errors use fixed visible feedback and leave in-memory export available. Only internal public request identities support correlation/deduplication; they are omitted from the downloaded JSONL. Free text, vault/account identities, private links, source keys and credential/ciphertext payloads never enter journal values. The sessionStorage key uses the existing per-room scoping convention; it is not exported.

## Evidence limits and tests

This journal reports what the tab observed. It does not cover activity while that tab was offline, certify server completeness or resist tampering by the device owner. Approval does not prove release or input. A `filled` receipt reports field input, not submission or sign-in. Disconnect ends future authority and cannot recall previous input or existing website sessions.

Run `bun test packages/mcp-plugin/test/access-log.test.ts packages/mcp-plugin/test/pairing-socket.test.ts` for retention, privacy, bounds and integration. Run `bun test packages/mcp-plugin/test/pairing-page.browser.test.ts --test-name-pattern 'access-log download'` for actual desktop/mobile-width Chrome downloads, reload/disconnect/expiry continuity and read-only expiry behavior with stand-in room metadata. No new dependency, permission, endpoint or server migration is required. The package's existing [component architecture and test entrypoints](../../packages/mcp-plugin/README.md) remain unchanged.
