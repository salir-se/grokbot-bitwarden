# Tool Contract JSON Schemas (`schemas/`)

Canonical JSON Schema (Draft 2020-12) definitions extracted from [`docs/spec/06-tool-contracts.md`](../docs/spec/06-tool-contracts.md) and [`ADR-014`](../docs/adr/0014-metadata-discovery-vs-permission-gated-secret-release.md).

## Files

- [`error-code.schema.json`](./error-code.schema.json) — `grokbot:keychain/error-code` (`ERROR_CODES`)
- [`error.schema.json`](./error.schema.json) — `grokbot:keychain/error` (`KeychainError`)
- [`search-bitwarden-items.schema.json`](./search-bitwarden-items.schema.json) — `SearchBitwardenItems` Stage 1 metadata discovery (`ADR-014`, `FR-28`, `SEC-20`)
- [`request-bitwarden-logins.schema.json`](./request-bitwarden-logins.schema.json) — `RequestBitwardenLogins` Stage 2 approval request (`§6.4`)
- [`fill-credential.schema.json`](./fill-credential.schema.json) — `FillCredential` dispatch contract (`§6.5`)
- [`extension-fill-request.schema.json`](./extension-fill-request.schema.json) — Separately scoped `bitwarden_fill_request` input and bounded input-state output; the default public companion does not advertise this unactivated host integration.
- [`access-log-line.schema.json`](./access-log-line.schema.json) — Version-one owner-downloadable JSONL header/event fields. `packages/mcp-plugin/test/access-log.contract.test.ts` checks emitted keys, version, evidence and enums against this contract.

Tool schemas are verified against `@salir/gbb-common` constants (`ERROR_CODES`, `NEXT_ACTIONS`, `ID_PREFIXES`) in `packages/common/test/schemas.test.ts` on every `mise run check`.
