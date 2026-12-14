# `grok-bitwarden` Companion Plugin Bundle

Thin Track 2 **Public MCP Companion** package (`qualificationStatus: "unqualified"`, `track: "track2_public_mcp_companion"`) for **Grok Bot** and **Cursor**.

> **Boundary Notice:** This package is strictly non-secret (`secretHandling: "none"`). It connects only to the hosted `packages/mcp-plugin` Streamable HTTP `/mcp` endpoint and **never** enables Track 1 native browser autofill, vault item discovery, credential release, or pairing secret collection.

The public npm package name for this bundle is `@salir/grokbot-bitwarden-mcp`. The packed tarball adds the Apache-2.0 license and project attribution beside these files. The release ZIP also includes the generated third-party notices.

## Configure the connector before use

Replace the reserved `.example` address in your local copy of `mcp.json` with the HTTPS endpoint supplied by your trusted operator. Keep the `/mcp` path and use `?client=grokbot` for Grok Bot or `?client=cursor` for Cursor. Keep credentials and authentication headers out of this file. The npm entry point reports the package identity only. Your operator must run the companion service separately.

## Bundle Layout

```text
plugins/grok-bitwarden/
├── .cursor-plugin/
│   └── plugin.json                        # Version-locked manifest (0.1.0, unqualified)
├── mcp.json                               # Headerless URL-only MCP connector definition
├── assets/
│   └── logo.png                           # Generic vault/key PNG icon (no Bitwarden trademark)
├── skills/
│   └── bitwarden-companion/
│       └── SKILL.md                       # <150-line Track 2 companion skill instructions
└── README.md
```

## Architecture Overview (C4 Component View)

```mermaid
flowchart TB
  classDef client fill:#4A6FA5,stroke:#334E78,color:#FFFFFF
  classDef bundle fill:#2E7D6B,stroke:#1F574A,color:#FFFFFF
  classDef edge fill:#F38020,stroke:#B85B0E,color:#FFFFFF

  HOST["[External] Grok Bot / Cursor Host"]:::client

  subgraph BUNDLE["Plugin Bundle: plugins/grok-bitwarden (Track 2 Unqualified)"]
    MANIFEST["[Artifact] .cursor-plugin/plugin.json\nversion 0.1.0, track2_public_mcp_companion"]:::bundle
    MCPCFG["[Artifact] mcp.json\nHeaderless HTTPS /mcp URL only"]:::bundle
    SKILL["[Artifact] SKILL.md\nZero-secret & unavailable-native rules"]:::bundle
  end

  WORKER["[Container] packages/mcp-plugin\nCloudflare Worker (/mcp, /health)"]:::edge

  HOST -->|"Reads manifest, skill, URL"| MANIFEST
  MANIFEST --> MCPCFG
  MANIFEST --> SKILL
  HOST <-->|"HTTPS Streamable HTTP MCP (no embedded secrets)"| WORKER
```

## Validation & Preflight

```bash
# Validate plugin bundle layout, version lockstep, <150-line SKILL.md, zero secrets, and R4 invariants
bun run check:plugin

# From the repository root, check setup and optionally probe your configured HTTPS endpoint
bun run mcp:doctor --json
bun run mcp:doctor --endpoint "$(jq -r '.mcpServers["bitwarden-companion"].url' plugins/grok-bitwarden/mcp.json)" --json
```
