# RB-CANARY-01: Canary Scrubber Hit & Burned Token Incident Response

**Alert rules covered:** `ALERT-CANARY-SCRUBBER-HIT` (immediate page, see [SLO Burn-Rate Alert Rules](../../infra/alerts/slo-burn-rate.json))
**Applies to:** All services (`ap-relay`, `mcp-plugin`, `fill-executor`, `browser-receiver`, `key-authority`, Tail Worker)

---

## 1. Purpose and Governing Boundaries

No end-user credential secret (username, password, TOTP seed/code, notes, custom fields, raw Bitwarden `credentialId`, URI paths/queries) or pairing/session token (`PskToken`, `RendezvousCode`, `BW_SESSION`, OAuth bearer tokens) may ever appear in tool outputs, chat transcripts, logs, traces, metrics, or databases ([`SEC-1`, `SEC-5`, `SEC-12`](../spec/04-requirements.md#43-security-requirements-sec)). Any scrubber hit in production telemetry (`canary_scrubber_triggered`) or any leaked pairing token (`LEAKED_TOKEN_REJECTED`) is treated as a **Severity-1 security incident** requiring immediate containment.

---

## 2. Trigger

- **Immediate Page (`count >= 1` in 1m):** `ALERT-CANARY-SCRUBBER-HIT` — Tail Worker (`packages/ap-relay/src/tail-worker.ts`) or `emitTelemetry` (`packages/common/src/telemetry.ts`) emitted `canary_scrubber_triggered` (`drop_reason: "tail_scrubber_redaction"` or `"tail_exception_redacted"`), or `mcp-plugin` / `fill-executor` logged `LEAKED_TOKEN_REJECTED`.

---

## 3. Triage Steps (First 5 Minutes)

1. **Page and contain without copying raw secrets:**
   - **Never copy, paste, or echo suspected secret strings into Slack, GitHub issues, PRs, or chat.**
   - Inspect only sanitized telemetry fields (`service`, `timestamp`, `connection_id`, `request_id`, `gen_ai.conversation.id`, `drop_reason`, `error_code`).
2. **Classify what triggered the scrubber:**
   - **End-user pairing/session token (`PskToken`, `RendezvousCode`, `BW_SESSION`):** User or caller pasted pairing material into chat, tool input, or an exception path (`SEC-5`).
   - **Canary or credential material in logs/exceptions (`tail_scrubber_redaction` / `tail_exception_redacted`):** A code path logged an unredacted object, URL userinfo, `otpauth://` URI, or exception stack containing sensitive bytes (`SEC-1`, `SEC-12`).
   - **Operator infrastructure token (`Bearer ...` / `xaat-...`):** An operator credential entered an unallowlisted log path.
3. **Verify redaction effectiveness:**
   - Confirm the Tail Worker stripped the raw log/exception and emitted only `[REDACTED_*]` or the fixed `canary_scrubber_triggered` envelope to Axiom/OTLP.
   - Check whether Cloudflare Workers Built-in Observability (`[observability]`) or upstream traces captured raw text prior to the Tail Worker.

---

## 4. Recovery & Containment Actions

1. **If Track 1 Native Provider is active (`credential_provider_bitwarden=true`):**
   - Execute [RB-KILL-01](./RB-KILL-01.md) immediately if the leak originated inside `fill-executor`, `browser-receiver`, `key-authority`, or `ap-relay` rather than an external user pasting a token into `bitwarden_scrub_text`.
2. **Burn and rotate exposed pairing/session tokens (`SEC-5`):**
   - For any `connection_id` associated with a leaked `PskToken`, `RendezvousCode`, or `BW_SESSION`, revoke the connection immediately via Settings / `/control/presence` (`action: "revoke"`), fence the epoch, delete connection key material, and require fresh pairing with a newly generated token.
3. **Rotate exposed infrastructure/OAuth credentials:**
   - If an `AXIOM_API_TOKEN`, `CLOUDFLARE_API_TOKEN`, `MCP_LOCAL_ADAPTER_TOKEN`, or OAuth secret was implicated, revoke and rotate it per [Environment & Secrets](../architecture/environment-and-secrets.md#rotation-protocol) using `sops .env.staging.enc.json` or `sops .env.production.enc.json`.
4. **Purge downstream observability retention if unredacted upstream logs exist:**
   - Check Cloudflare dashboard logs / Axiom dataset for any window prior to Tail Worker scrubbing and purge affected records per data-retention controls.
5. **Prevent recurrence (Fix → Prevent → Audit):**
   - Identify the emitting module, patch the root cause so raw objects/errors are never logged, and add a targeted regression test with synthetic canary `CNRY-*` / `JBSWY3DPEHPK3PXP` fixtures (`T-SEC-01`, `T-SEC-03`).

---

## 5. Verification

- Confirm zero occurrences of the leaked pattern remain in `STATUS_KV`, D1 audit tables, Axiom datasets, or tool outputs.
- Confirm affected connections are in `revoked` / `disconnected` state (`FR-13`) and any rotated operator tokens pass `bun run check:secrets`.
- Run `bun test packages/common/test/telemetry.test.ts packages/ap-relay/test/telemetry.test.ts` and `packages/e2e-tests` security canary suites before re-enabling traffic.
