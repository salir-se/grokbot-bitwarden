# `@grokbot-bitwarden/mcp-plugin`

Track 2 **Public Streamable HTTP MCP Companion** hosted on **Cloudflare Workers** ([`ADR-013`](../../docs/adr/0013-cloudflare-first-production-infrastructure.md), [`docs/analysis/grokbot-platform-integration-analysis.md`](../../docs/analysis/grokbot-platform-integration-analysis.md)).

## Responsibilities

1. **Strictly Non-Secret Companion Scope**: Provides Bitwarden onboarding guidance, pairing status checks, and non-secret workflow helpers for public Grok Bot / Cursor Plugin users.
2. **Explicit Boundary**: Never receives, stores, or returns plaintext passwords, TOTP seeds, or raw `BW_SESSION` keys (`SEC-1`, `SEC-5`). Native zero-plaintext browser autofill belongs exclusively to Track 1 (`packages/fill-executor`).

## Architecture Overview (C4 Component View)

```mermaid
flowchart TB
  classDef edge fill:#F38020,stroke:#B85B0E,color:#FFFFFF
  classDef comp fill:#85BBF0,stroke:#5D82A8,color:#000000
  classDef ext fill:#999999,stroke:#6B6B6B,color:#FFFFFF

  AGENT["[External] Grok Bot / Cursor MCP Client"]:::ext

  subgraph MCP["Container: packages/mcp-plugin (Cloudflare Worker)"]
    HTTP["[Component] Streamable HTTP MCP Endpoint\n/health, /mcp"]:::edge
    GUARD["[Component] SEC-5 Token Redactor\n(@grokbot-bitwarden/common)"]:::comp
  end

  AGENT <-->|"HTTPS Streamable HTTP MCP"| HTTP
  HTTP --> GUARD
```

## How We Test It

```bash
bun test packages/mcp-plugin
wrangler dev --config packages/mcp-plugin/wrangler.toml
```
