# Track 2 Companion Deployment & Grok Bot Verification Runbook

**Applies to:** `packages/mcp-plugin` (`grokbot-bitwarden-mcp-plugin`), `packages/ap-relay/src/tail-worker.ts`, and `plugins/grok-bitwarden`
**Related docs:** [Capability Support Matrix](./capability-support-matrix.md) · [Verified Worker Promotion](./verified-worker-promotion.md) · [PR-14 Plan](../archive/plan/pr14-grok-companion-integration.md)

---

## 1. Purpose and Track 2 Trust Boundary

This runbook governs deployment and live smoke verification of the **Track 2 Public MCP Companion** (`grokbot-bitwarden-mcp-plugin`). Because the public MCP endpoint is reachable by external AI hosts (**Grok Bot**, **Cursor**), it enforces strict non-secret invariants ([Proposed ADR-028](../adr/0028-authenticated-grok-companion-integration.md), [`GCI-01`–`GCI-14`](../spec/04-requirements.md#44-grok-bot-companion-integration-requirements)):

- Public unauthenticated requests expose **only** the 3 guidance/scrubbing tools (`bitwarden_pairing_guide`, `bitwarden_connection_status`, `bitwarden_scrub_text`).
- Owned live metadata tools (`bitwarden_owned_connection_status`, `bitwarden_metadata_diagnostics`, `bitwarden_cancel_metadata_wait`) require a valid OAuth 2.1 bearer token (`HTTP 401`/`403` fail-closed before reading metadata, with post-await recheck).
- Native credential operations (`RequestBitwardenLogins`, `FillCredential`, `RequestBitwardenSaveLogin`, `SearchBitwardenItems`, pairing/PSK collection) are **refused unconditionally** (`NATIVE_OPERATION_FORBIDDEN`).
- Installing or verifying Track 2 **never** enables `CREDENTIAL_PROVIDER_BITWARDEN_ENABLED` or unlocks Track 1 native browser autofill.

---

## 2. Pre-Deployment Verification

1. Run local workspace checks before promotion:
   ```bash
   bun install --frozen-lockfile
   bun run format:check
   bun run typecheck
   bun test packages/mcp-plugin
   (cd packages/mcp-plugin && WRANGLER_SEND_METRICS=false wrangler deploy --dry-run)
   ```
2. If `mcp:doctor` is available in the target branch, run preflight validation against the plugin bundle and local endpoint:
   ```bash
   bun run mcp:doctor --json
   ```

---

## 3. OAuth Provider & Worker Environment Provisioning

Before deploying `grokbot-bitwarden-mcp-plugin` to `staging` or `production`, provision the protected resource metadata and OAuth 2.1 provider:

1. **Configure OAuth 2.1 Authorization Server (PKCE + Resource Indicators):**
   - Register the canonical MCP resource origin (`MCP_RESOURCE_ORIGIN`, e.g., `https://mcp.grokbot-bitwarden.example`) with exact redirect URIs for Grok Bot / Cursor.
   - Define least-privilege scopes: `companion:status:read` (health/status/diagnostics) and `companion:wait:cancel` (bounded metadata wait cancellation only).
   - Ensure the issuer publishes JWKS at `MCP_OAUTH_JWKS_URL` (or supply `MCP_OAUTH_PUBLIC_KEY_JWK` via SOPS-encrypted environment secrets).
2. **Configure `mcp-plugin` Worker bindings & vars:**
   - `APP_ENV="production"` (via verified [`deploy.yml`](../../.github/workflows/deploy.yml) promotion)
   - `MCP_OAUTH_ISSUER`: exact HTTPS issuer URL
   - `MCP_RESOURCE_ORIGIN`: exact HTTPS origin of the `/mcp` deployment
   - `MCP_OAUTH_JWKS_URL` or `MCP_OAUTH_PUBLIC_KEY_JWK`: signature verification material
   - Optional `MCP_COMPANION_METADATA_SERVICE` service binding and `MCP_IDEMPOTENCY_DO` Durable Object binding (without these, owned tools fail closed with `SOURCE_UNAVAILABLE` rather than fabricating data).
   - **Never** use `*.trycloudflare.com` quick tunnels in staging or production ([ADR-013](../adr/0013-cloudflare-first-production-infrastructure.md)).

---

## 4. Worker Promotion & Tail Worker Attachment

1. Promote `ap-relay` and `mcp-plugin` through **Deploy · Cloudflare Workers** ([`.github/workflows/deploy.yml`](../../.github/workflows/deploy.yml)) following [Verified Worker Promotion](./verified-worker-promotion.md):
   - Staging follows green push CI on main. Production follows successful assembly of a stable tag on a verified main commit. Both run an automatic dry run and publish the verified artifact.
   - A `staging` run also publishes the install site (`grokbot-bitwarden-install-staging`, `https://gbb.salir.one`) from the same source, after the companion it forwards to. A `production` run does not publish the site.
2. Deploy and attach the standalone `SEC-1` Tail Worker (`packages/ap-relay/src/tail-worker.ts`) as a Tail Consumer on `grokbot-bitwarden-mcp-plugin-<environment>` (see [RB-RELAY-01 §4.C](./RB-RELAY-01.md#c-deploying-and-attaching-the-standalone-tail-worker)).
3. Verify HTTP security headers on live endpoints:
   - `GET https://<mcp-host>/health` returns HTTP `200`, `Cache-Control: no-store`, `X-Content-Type-Options: nosniff`.
   - `GET https://<mcp-host>/.well-known/oauth-protected-resource` returns valid resource metadata with `Cache-Control: no-store`.
   - `GET https://<mcp-host>/health?probe=1` returns fixed HTTP `400` (query-string restriction).

---

## 5. Live Grok Bot Account Smoke Verification (`T-GCI-14`)

Perform this smoke check using a dedicated test Grok Bot account (keep test credentials outside Git and evidence logs):

1. **Install plugin / register `/mcp` connector:**
   - Add the headerless URL (`https://<mcp-host>/mcp?client=grokbot`) in Grok Bot / Cursor. Confirm `mcp.json` contains **zero** static `Authorization` headers or tokens.
2. **Unauthenticated discovery:**
   - Call `initialize` and `tools/list` without OAuth credentials; confirm `protocolVersion` negotiation, `instructions`, and **exactly 7 public tools**.
3. **OAuth consent & authenticated discovery:**
   - Complete the OAuth 2.1 PKCE login flow; confirm `tools/list` now exposes all 6 Track 2 tools with `annotations` (`readOnlyHint`, `destructiveHint`, `idempotentHint`, `openWorldHint`).
4. **Owned status & wait cancellation:**
   - Invoke `bitwarden_owned_connection_status` -> verify `nativeAutofillAvailable: false`, `source`, `sampledAt`, `expiresAt`, and `freshness`.
   - Invoke `bitwarden_metadata_diagnostics` and `bitwarden_cancel_metadata_wait` with an `idempotency_key`; confirm `MISSING_TRUSTED_CONTEXT` fails closed if server `trustedContext` is absent, or succeeds cleanly when trusted context is bound, and never leaks secrets.
5. **Negative & cross-owner checks:**
   - Confirm a second Grok Bot account cannot inspect the first account's metadata (`GCI-03`).
   - Confirm invoking `RequestBitwardenLogins` or `FillCredential` returns `NATIVE_OPERATION_FORBIDDEN` with zero browser or credential side effects (`GCI-05`).
   - Confirm pasting a synthetic canary PSK (`64hex_64hex`) into `bitwarden_pairing_guide` returns `LEAKED_TOKEN_REJECTED` (`-32602`) and triggers [RB-CANARY-01](./RB-CANARY-01.md) telemetry scrubbing if logged.
6. **Record non-secret evidence:**
   - Capture host/client version, `source_sha`, manifest SHA-256, tool names, and sanitized pass/fail outcomes. Explicitly record that Track 1 native autofill and production activation remain **OFF** (`CREDENTIAL_PROVIDER_BITWARDEN_ENABLED=false`).
