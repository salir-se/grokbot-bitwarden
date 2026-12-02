# Architecture & Hosting Ownership Map

Date: 2026-12-02.
This document makes explicit **where each piece of our monorepo code runs**, **who hosts it**, and **where plaintext secrets are allowed vs. forbidden** across Production (Cloudflare-first, `ADR-013`), Track 1 (SpaceXSI first-party), Track 2 (`salir-se` public plugin), and Local-First laptop development (`ADR-011`).

---

## 1. Production Architecture & Hosting Boundaries

```mermaid
flowchart TB
  subgraph USER["1. User Device & Bitwarden (Hosted by User / Bitwarden)"]
    UC["Bitwarden UserClient (aac listen + bw CLI) - External"]
    VS[("Bitwarden Vault Server (US / EU / Self-Hosted) - External")]
    UC <-->|"Vault Sync (TLS)"| VS
  end

  subgraph CF["2. Cloudflare Edge (Hosted by salir-se / Operator - ADR-013) [OUR CODE]"]
    WAF["Cloudflare WAF + TLS 1.3 + mTLS"]
    RELAY["OUR CODE: packages/ap-relay (Worker + Durable Objects WebSocket Hibernation)"]
    MCP["OUR CODE: packages/mcp-plugin (Track 2 Public Streamable HTTP MCP + ui:// App)"]
    D1[("Cloudflare D1 (SQLite: connections, grants, audit, revoked_ids)")]
    KV[("Cloudflare KV (OAuth DCR + rate limits)")]
    TAIL["OUR CODE: Tail Worker (SEC-1 Redaction Scrubber -> OTel)"]
    WAF --> RELAY
    WAF --> MCP
    RELAY --- D1
    MCP --- KV
    RELAY -.-> TAIL
    MCP -.-> TAIL
  end

  subgraph KMS_ZONE["3. External Key Management (AWS / GCP KMS - GA HSM)"]
    KMS["1 Regional CMK (Wraps per-connection DEKs, ADR-003)"]
  end

  subgraph SPACEXSI["4. SpaceXSI / Grok Bot Cloud (Hosted by SpaceXSI - Track 1 First-Party)"]
    subgraph BACKEND["Grok Bot Control Plane (Metadata Only - Zero Plaintext)"]
      TS["cursor.keychain Tool Service + BitwardenProvider (OUR SPEC / SpaceXSI)"]
    end

    subgraph FCHOST["Firecracker Host - Isolated Trust Domain (ADR-008)"]
      FE["OUR CODE: packages/fill-executor (Host Daemon - ONLY Plaintext RAM, Uint8Array TTL)"]
      BROKER["Filtered computerUse RPC Broker (Masks Passwords)"]
    end

    subgraph MICROVM["Shared User Firecracker MicroVM (Untrusted for Secrets)"]
      LLM["Grok Bot Agent / LLM + computerUse"]
      SHELL["Agent Shell (Blocked from FE RAM & CDP)"]
      CHROME["Managed Chromium (Per-agent_id Contexts)"]
    end

    LLM -->|"Tool Calls (entry_id only)"| TS
    TS <-->|"gRPC + mTLS (Metadata Only)"| FE
    FE -->|"Host-Only Unix Socket CDP (Fill + Submit)"| CHROME
    LLM <-->|"Screenshots / Clicks"| BROKER
    BROKER <--> CHROME
  end

  UC <-->|"E2E Noise_NNpsk2 over WSS (Ciphertext Only)"| WAF
  FE <-->|"E2E Noise_NNpsk2 over WSS + mTLS PeerStatus"| WAF
  TS -.->|"Track 2 Only: Streamable HTTP + OAuth 2.1 (Non-Secret)"| WAF
  FE <-->|"HTTPS DEK Wrap / Unwrap (Cold Start Only)"| KMS
```

---

## 2. Local-First Single-Laptop Architecture (`ADR-011`)

Every package in our monorepo runs locally on **one developer laptop** with zero cloud accounts:

```mermaid
flowchart LR
  subgraph LAPTOP["Developer Laptop (mise + Bun 1.4.5 - Zero Cloud Required)"]
    FUC["OUR CODE: packages/fake-user-client (Scriptable FUC)"]
    RELAY_L["OUR CODE: packages/ap-relay (Bun.serve or wrangler dev)"]
    FE_L["OUR CODE: packages/fill-executor (LocalDevKms + bun:sqlite)"]
    LAB["OUR CODE: packages/login-lab (Local HTTPS Test Site)"]
    MCP_L["OUR CODE: packages/mcp-plugin (Local Streamable HTTP)"]
    E2E["OUR CODE: packages/e2e-tests (Flashwright + T-SEC-01 Canary)"]
    COMPOSE[("Optional Tier 1: infra/compose.local.yaml (Postgres 16 + Valkey 8)")]

    FUC <-->|"Noise_NNpsk2 WS"| RELAY_L
    RELAY_L <-->|"Noise_NNpsk2 WS"| FE_L
    FE_L -->|"Unix Socket CDP"| LAB
    E2E --> LAB
    E2E --> FE_L
    FE_L -.-> COMPOSE
  end
```

---

## 3. Code Ownership & Hosting Matrix

| Monorepo Package / Component | Our Code? | Who Hosts It in Production? | Holds Plaintext Passwords? | Track |
|------------------------------|-----------|-----------------------------|----------------------------|-------|
| `packages/common` | **Yes** | Bundled into `ap-relay`, `fill-executor`, `mcp-plugin` | `SecretBytes` helper only (in `fill-executor`) | Track 1 & 2 |
| `packages/ap-relay` | **Yes** | **Cloudflare Workers + Durable Objects** (`salir-se` or SpaceXSI) | **No** (sees Noise ciphertext only) | Track 1 |
| `packages/mcp-plugin` | **Yes** | **Cloudflare Workers** (`salir-se`, public Marketplace) | **No** (non-secret companion / OAuth metadata) | Track 2 |
| `packages/fill-executor` | **Yes** (proposed) | **SpaceXSI Firecracker Host** (outside microVM, `ADR-008`) | **Yes — transiently in `Uint8Array` RAM only** (`<= 300 s` TTL, zeroized) | Track 1 |
| `packages/fake-user-client` | **Yes** | Local laptop / GitHub Actions CI only | Canary test credentials only | Dev / CI |
| `packages/login-lab` | **Yes** | Local laptop / GitHub Actions CI only | Canary test site only | Dev / CI |
| `packages/e2e-tests` (Flashwright) | **Yes** | Local laptop / GitHub Actions CI only | Canary leak assertions (`T-SEC-01`) | Dev / CI |
| `cursor.keychain` (`BitwardenProvider`) | Spec only | **SpaceXSI** (Grok Bot Backend) | **No** (opaque `bwg_` grant IDs only) | Track 1 |
| Bitwarden `UserClient` (`aac listen` / `bw`) | External (`bitwarden/agent-access`) | **End User's Device** (macOS / Linux / Windows) | **Yes** (unlocked vault, human approval) | Track 1 |
| Bitwarden Vault Server | External | **Bitwarden Cloud (US/EU) or User Self-Hosted** | Encrypted vault only | Track 1 |
| Cloud KMS (1 Regional CMK) | Managed Service | **AWS KMS / GCP KMS** (or Cloudflare Secrets Store in Beta) | Wraps DEKs only (never sees passwords) | Track 1 |
