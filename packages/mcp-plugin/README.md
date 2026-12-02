# `@salir/gbb-mcp-plugin`

Track 2 **Public Streamable HTTP MCP Companion** hosted on **Cloudflare Workers** ([`ADR-013`](../../docs/adr/0013-cloudflare-first-production-infrastructure.md), [`docs/analysis/grokbot-platform-integration-analysis.md`](../../docs/analysis/grokbot-platform-integration-analysis.md)).

Add the Worker's HTTPS `/mcp` URL as a Grok Bot custom connector; there is no plugin archive or live service URL supplied here. For a laptop instance, use an HTTPS tunnel. See the [connection guide](../../docs/grokbot-connection-guide.md) for setup, hosting, publication, and the native-provider boundary. The current endpoint has no authentication, OAuth service, interactive Connect Card, or live-vault status lookup; use synthetic non-secret inputs only.

## Responsibilities

1. **Strictly Non-Secret Companion Scope**: Provides Bitwarden onboarding guidance, pairing status checks, and diagnostic log scrubbing for public Grok Bot / Cursor MCP clients.
2. **Explicit Boundary**: Never receives, stores, or returns plaintext passwords, TOTP seeds, or raw `BW_SESSION` keys (`SEC-1`, `SEC-5`). Native zero-plaintext browser autofill belongs exclusively to Track 1 (`packages/fill-executor`).
3. **Automatic Leaked-Token Protection (`SEC-5` / `T-SEC-03`)**: Every input argument and serialized HTTP response passes through `redactLeakedTokens` from `@salir/gbb-common`. Requests smuggling `psk_token`, `bw_session`, or active `rendezvous_code` values are rejected without echoing raw tokens.

## Endpoints

- `GET /health` — Returns non-secret Track 2 health metadata (`service: "mcp-plugin"`, `secretHandling: "none"`).
- `POST /mcp` — Streamable HTTP JSON-RPC 2.0 MCP endpoint (`protocolVersion: "2025-03-26"`) supporting `initialize`, `notifications/initialized`, `ping`, `tools/list`, and `tools/call`. Non-POST requests return `405 Method Not Allowed`.

Request bodies are limited to **65,536 actual UTF-8 bytes**, including the JSON envelope. The Worker counts streamed bytes before JSON parsing, cancels oversized uploads, and returns a fixed `413` error without echoing the request. Missing or misleading `Content-Length` does not bypass the limit. Unreadable or invalid UTF-8 bodies return a fixed `400` error.

## Companion MCP Tools

1. **`bitwarden_pairing_guide`**: Returns step-by-step instructions for pairing Bitwarden Agent Access (`aac listen`) with Grok Bot via the Connect Card without pasting secrets into chat.
2. **`bitwarden_connection_status`**: Returns structured non-secret status guidance (`unpaired`, `paired`, `locked`, `offline`, `noise_desync`) clarifying that Track 1 native provider is required for zero-plaintext autofill and listing safe next actions.
3. **`bitwarden_scrub_text`**: Runs `redactLeakedTokens` on user-provided diagnostic text (with optional `connectCardActive`) and returns redacted text plus `matchedKinds` so users and agents can verify logs are clean before sharing.

## Architecture Overview (C4 Component View)

```mermaid
flowchart TB
  classDef edge fill:#F38020,stroke:#B85B0E,color:#FFFFFF
  classDef comp fill:#85BBF0,stroke:#5D82A8,color:#000000
  classDef ext fill:#999999,stroke:#6B6B6B,color:#FFFFFF

  AGENT["[External] Grok Bot / Cursor MCP Client"]:::ext

  subgraph MCP["Container: packages/mcp-plugin (Cloudflare Worker)"]
    HTTP["[Component] Streamable HTTP MCP Endpoint\n/health, POST /mcp"]:::edge
    TOOLS["[Component] Non-Secret Companion Tools\npairing_guide, connection_status, scrub_text"]:::comp
    GUARD["[Component] SEC-5 Token Redactor\n(@salir/gbb-common)"]:::comp
  end

  AGENT <-->|"HTTPS Streamable HTTP MCP"| HTTP
  HTTP --> TOOLS
  HTTP --> GUARD
  TOOLS --> GUARD
```

## How We Test It

```bash
# Run unit, contract, and T-SEC-03 security tests with coverage
bun test packages/mcp-plugin --coverage

# Run full workspace verification gate (format, typecheck, tests, docs/Mermaid, licenses, secrets)
bun run format && bun run verify

# Run locally with Wrangler
wrangler dev --config packages/mcp-plugin/wrangler.toml
```
