# ADR-048: Token-protected notification diagnostics

**Date**: 2026-12-06
**Status**: Proposed; owner roadmap selected, implementation authorized; activation pending
**Technology Radar**: TRIAL
**Supersedes**: None
**Superseded by**: None

## Context and Problem Statement

The operator can already test Web Push using a connection handle and the normal MCP decision-request tool. Manual troubleshooting usually starts from an access-page link instead. Resolving that private link in a client would duplicate room state and expose connection metadata unnecessarily. The owner selected a token-protected Worker REST endpoint that resolves the link internally, with a small script that only calls that API.

An operator diagnostic must not turn a private address into browser admission, create notification consent, unlock a vault or authorize credentials. Request creation, provider acceptance and physical-device receipt remain distinct observations.

## Decision Drivers

- Reuse the current Web Push sender, opaque intent resolver, account revision and request quotas.
- Keep operator credentials separate from MCP OAuth, browser cookies, VAPID keys and vault material.
- Authenticate before resolving any private session and fail closed when no token is configured.
- Keep the feature small: one diagnostic endpoint, no general notification broadcast or user-management API.

## Considered Options

### Option 1: Resolve links inside a token-protected Worker endpoint (Chosen)

One operator credential protects `/admin/*`; one endpoint creates a clearly labelled decision-only test. This keeps private room resolution on the server and exercises normal notifications. Its drawback is an environment-wide operator capability and consumption of ordinary request quotas.

### Option 2: Resolve the page URL in the developer script

This could reuse the current connection-handle script, but requires either privileged room data in the client or a second API. It increases client coupling and exposes metadata without improving notification evidence.

### Option 3: Add a separate push-only diagnostic intent lifecycle

A separate lifecycle could avoid a test decision row and request quotas. It would duplicate intent persistence, click routing, expiry and reset fencing. That cost is unnecessary for the requested diagnostic; it remains a future option if test requests become a demonstrated operational problem.

## Decision

Serve `POST /admin/notifications/test` with `Authorization: Bearer <MCP_ADMIN_TOKEN>` and exactly `{pageUrl}`. A dedicated per-environment operator secret gates every `/admin` route before body parsing or room lookup. Valid configured tokens contain 32–256 base64url characters; provision 32 random bytes as unpadded base64url. Bounded header parsing and constant-time SHA-256 digest comparison avoid comparing a credential character by character. Missing or invalid configuration returns fixed HTTP 503; missing, malformed or wrong authorization returns fixed HTTP 401. There is no browser CORS grant or token in any URL.

Accept at most 1,024 actual body bytes and only the canonical `https://gbb.salir.one/pair/s.<session>` form without normalization, credentials, query, fragment or extra fields. Never fetch the submitted URL. Construct a clean internal Worker-to-room command containing only its session identifier; discard external authorization, cookies and internal headers. Public `/pair/*` forwarding continues stripping the internal privilege header.

The room requires a completed active or suspended binding, an unexpired session, configured Web Push and at least one opted-in admitted browser registration at the current account revision. It resolves the link locally and invokes the existing decision-only request path for `https://example.com`, with the reason `Developer notification test. No credentials are requested or released.` No hosted fill request or vault operation is created. All currently subscribed admitted copies may be notified. A suspended binding remains pending; an active owner allowance yields informational activity. Existing limits remain three pending requests, twenty requests per hour and an original 180-second request lifetime.

Return HTTP 202 with `{requestState, notificationDelivery:"not_verified", providerDelivery}` after request acceptance and bounded parallel provider sends. The operator-only providerDelivery contains aggregate accepted/gone/failed counts, HTTP status counts and fixed failure-classification counts; it contains no endpoint, response body, private URL or per-device identifier. Normal requests retain asynchronous `waitUntil` delivery and do not expose this diagnostic. Provider acceptance and device receipt remain separate observations. Fixed failures do not expose tokens, links, subscriptions or provider bodies. Reset, opt-out, stale revisions and expiry retain existing send/click fences. The response is never cacheable.

The developer script reads the private URL from stdin and `MCP_ADMIN_TOKEN` from its environment, makes one REST call, disables redirects, bounds its input and uses a ten-second request deadline. It does not retry an uncertain result. The existing MCP connection-handle probe remains compatible.

## Consequences

- The diagnostic exercises the deployed notification path without granting extra vault or browser authority.
- The operator token can target every eligible connection in its environment; rotate it after suspected exposure and never distribute it to end users or agents.
- A test appears in normal activity, may ask for a decision, consumes normal quotas and can remain for three minutes. Prefer disposable connections; Deny or expiry has no credential effect.
- No schema migration, dependency or feature flag is introduced. Absent token configuration keeps the API disabled.
- Implementation does not activate staging. Provision the environment-specific SOPS secret and Worker binding before deployment, then separately record provider/device evidence using an explicitly chosen disposable connection.

## Implementation Requirements

- Test authentication before lookup, exact input/byte limits, clean internal forwarding and both public routing layers.
- Test bound/opted-in requirements, background requests, informational allowances, request limits, private intent resolution, expiry, mixed provider outcomes and private failure redaction.
- Test stale application-server subscription keys and explicit replacement under existing consent/revision fences. Verify native Chrome notification records in foreground/background and permission refusal without stubbing showNotification; synthetic event arrival remains separate from real-provider and physical-device receipt.
- Exercise the actual CLI over loopback HTTP through the host Worker and room with a captured push port; retain its synthetic provider boundary.
- Run normal formatting, typechecking, coverage, documentation, license, SOPS and dependency-audit checks before pushing.

## Related Decisions

- [Cloudflare hosting](0013-cloudflare-first-production-infrastructure.md) keeps the ingress and room on Workers and Durable Objects.
- [Mobile continuity and opt-in Web Push](0040-mobile-confirmation-and-opt-in-web-push.md) owns subscriptions, opaque intents, admission and separate delivery evidence.
- [Hosted allowances and account discovery](0045-hosted-fill-allowances-and-account-discovery.md) keeps actual credential permission separate from decision-only tests.
