# Authenticated Grok Bot companion integration

**Primary-journey update:** [browser-session access with optional local CLI](browser-session-access.md) is now the selected product direction. The metadata-only companion below remains a limited profile. Its blanket future restriction on login coordination does not define the new proposed authenticated access-coordination profile, which requires separate schemas, two-sided source/account binding, fresh approval and qualified receiver/context before any sealed item delivery. No current tool gains new authority.

**Status:** Proposed implementation design, 2026-12-03. This documentation authorizes no runtime deployment, connector installation, public listing, notification delivery or native activation. The existing public companion is still guidance-only. The paused implementation work remains paused.

## Evidence and selected baseline

The [six-project source review](../analysis/grok-integration-reference-review.md) supports thin plugin packaging, explicit cloud/local boundaries, owner-scoped metadata operations, durable delivery and cautious attention UX. Its observations concern pinned source, not a successful installation in our Grok Bot account. The [proposed decision](../adr/0028-authenticated-grok-companion-integration.md) records the alternatives; [the implementation plan](../archive/plan/pr14-grok-companion-integration.md) stages qualification.

Nessie supplies a Cursor-compatible plugin manifest, HTTP MCP configuration and skill; its OAuth server is outside that repository. Codex Gateway supplies a local authenticated server, not a deployed cloud-to-local route or native browser capability. Telegram supplies actual Worker/DO delivery logic; its reply capabilities are not approval tokens. Discord's owner policy is useful but its retries do not prove exactly-once effects. The desktop projects operate the macOS Grok Bot UI in the opposite direction and use heuristic delivery observations. Their Accessibility/clipboard/cache access is not credential authority.

## Three independent authorities

| Authority | Permitted evidence and action | What it cannot establish |
| --- | --- | --- |
| Companion authentication | Verified account principal, intended resource and operation scope; read approved owned metadata | Bitwarden pairing, fresh release approval, native actor/browser identity or receiver privileges |
| Metadata delivery | Current server-bound event/revision/destination and bounded delivery receipt | Human reading, a fresh Bitwarden approval, credential release or website authentication |
| Native credential release | Existing qualified runtime/context, origin/epoch binding and independently validated fresh Bitwarden-side human decision | A standing grant from OAuth, chat, a skill instruction, a webhook receipt or an AX click |

Every new credential release retains fresh human approval in Bitwarden. Agent Access v0 cannot by itself distinguish cached approval; that limitation remains an activation gate. Local scripted decisions keep `production:false` and `fresh_approval_verified:false`. A signed notification is not a new approval attestation.

## Surface and routing

The first implementation keeps the existing guide/status/scrub tools and adds only reviewed owned live health/status, fixed diagnostics and metadata-task progress. Cancelling a metadata wait/subscription does not cancel or retract a native credential effect. No MCP login-request/fill/save, vault-value, native management, browser-target selection, arbitrary command, Shell, clipboard or CDP endpoint is added.

```mermaid
flowchart LR
  G["Grok Bot MCP client"] -->|"Private transport authentication"| M["Companion resource server"]
  M -->|"Owner-scoped metadata only"| D["Metadata service and existing outbox"]
  M -->|"Reviewed route and fixed metadata operations"| L["Local metadata facade"]
  L -->|"Health and status projection only"| C["Existing controller"]
  N["Qualified native platform context"] -->|"Existing Track 1 operations"| C
  C -->|"Opaque commands and receipts"| R["Restricted receiver"]
  B["Bitwarden UserClient and human approval"] -->|"Existing encrypted Agent Access transport"| R
  R -->|"Receiver-only credential input"| W["Bound browser target"]
```

The local facade is separate from the existing private Broker/authority management sockets. It must not be a generic proxy for their dispatch methods. The encrypted credential relay is not a generic metadata-command tunnel. A remote/cloud MCP client needs an actually reachable reviewed HTTPS route; binding a service to loopback does not provide that route. No service URL, OAuth client ID or marketplace listing is created by a manifest.

The initial protected status response is aggregate connection metadata consistent with provider-status restrictions: state, freshness, approved capability flags and fixed next actions. It excludes usernames, item names/sites, vault IDs, fingerprints, keys and tokens. Native request/event details require their existing full trusted context, not account ownership alone. If that context cannot be established, the service stays at aggregate metadata and refuses privileged forwarding. `clientInfo`, `_meta`, MCP session IDs and caller-supplied actor fields cannot manufacture native identity.

## Authentication and compatibility

Hosted account data requires server-enforced authentication and authorization on every protected request. Select and record a tested MCP transport/auth profile before enabling it. The [MCP HTTP authorization reference](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization) distinguishes the resource server from the authorization server. Its protected-resource discovery, issuer/resource validation and bearer handling inform the design; they do not prove our current client compatibility. The existing MCP wire version remains unchanged until an explicit tested migration.

Use a reviewed authorization component/provider rather than inventing OAuth cryptography. Verify issuer, intended resource/audience, expiry and scope; bind authorization-code state/PKCE and exact registered redirects under the selected profile. Ignore caller-controlled forwarding/Host headers when selecting the trusted resource origin. Reject invalid authentication before reading owned data and recheck current authorization/expiry after awaited reads before projecting protected results; insufficient scope is refused without revealing a foreign resource. Public health and synthetic guidance remain account-free.

Access/refresh tokens and bridge/webhook bearer credentials remain in private client/runtime authentication storage, never model-facing arguments/results, repository manifests, ordinary logs or URL query tokens. Authorization codes may traverse only the selected OAuth protocol's exact registered callback/token exchange with state/PKCE protection; callback queries are not diagnostics or model content. This narrow protocol allowance never applies to Bitwarden pairing, PSK, vault/session values or delivery bearer tokens. Operator secrets retain existing SOPS policy; private client settings must not be replaced with committed plaintext configuration.

The developer adapter binds explicit loopback addresses (`127.0.0.1` and/or `::1`), requires its private capability on every request, validates the configured Host/port and allowed Origin when present, and rejects unknown operations. It accepts no ambient cookie authorization or wildcard browser Origin. Restart/revocation fences the old adapter instance/capability. HTTPS deployment/tunnel, authentication and route ownership need separate evidence for cloud use; the diagram is not that evidence.

## Lifecycle, notifications and truthful UX

Reuse existing context/intent/revision, outbox, audit and acknowledgement primitives instead of adding a second credential job engine. The integration can project an operation's state only when that projection is authorized. A notification never creates a grant or makes an old grant current. Reconnect, wait cancellation and delivery retry preserve the original expiry, independent revocation/effect witness and terminal possible-submission outcome. No uncertain effect is retried automatically.

UI evidence remains separate: connector authenticated; paired; approval requested/pending; fresh Bitwarden decision independently verified; receiver input/submission confirmed; destination authentication verified separately. Delivery states include pending, delivered and unknown. A webhook HTTP success, disappeared button, transcript prefix match or restored clipboard does not advance credential approval/completion. Stale or conflicting observations remain unconfirmed. Password/code forms hand off to a qualified secure surface; a missing surface returns guidance/unavailability, never a request to paste secrets.

Notifications are an optional later phase, disabled until separately configured and qualified. Destinations and event revisions are server-bound to the authenticated owner and relevant context. A permitted group does not authorize every sender; owner and destination checks are required independently. Delivery capabilities are short-lived, private to adapters and bounded by the existing operation deadline. They can authorize only metadata delivery, not approval. Deduplication survives restart; ambiguous delivery does not cause another credential request, prompt or fill. No numeric TTL or delivery SLA is copied from a reference project without a reviewed local policy.

## Preserved native and release requirements

Credentials stay inside the permitted UserClient/receiver/browser-fill boundary; the controller, relay, backend, companion and LLM receive only their approved metadata. The receiver rejects held-value collisions before emission, and each next boundary independently reconstructs its allowlist without a credential dictionary. Raw browser/AX/screenshots/title/console/network/clipboard access is never a fallback after possible input. Original TTL, exact-origin checks, independent pre-effect witnesses, quarantine and `SUBMISSION_UNKNOWN` remain enforced.

Multi-site batches, concurrent isolated contexts and usable post-login continuation remain product requirements. The single-managed-target/final-discard local proof does not satisfy those broader requirements. Real Grok Bot native installation/private channel/observation/Shell isolation and fresh UserClient approval need separate evidence. Plugin installation, OAuth success, passing companion smoke, local browser proof and binary/runtime distribution qualification are distinct gates.

The traceable proposed requirements, acceptance criteria and planned tests are [GCI-01 through GCI-14](../spec/04-requirements.md#44-grok-bot-companion-integration-requirements), [US-25](../spec/05-user-stories-acceptance.md#us-25-install-and-use-an-authenticated-non-secret-grok-bot-companion-proposed) and [the integration test matrix](../spec/09-test-plan.md#companion-integration-qualification--proposed). No new feature flag is activated by this design; any implementation flag needs configuration/docs and a cleanup/graduation issue before enablement.
