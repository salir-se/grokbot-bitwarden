# C4 Architecture & Hosting Ownership Map

Date: 2026-12-02.
Visualized using the **C4 Model** (Level 1 System Context, Level 2 Container, Level 3 Component, and Deployment View) rendered in standard Mermaid `flowchart` syntax with C4 color coding for universal GitHub and IDE compatibility.

**C4 Legend:**
- **Dark Blue (`person`)**: Human Actor / Persona
- **Blue (`our_sys` / `our_container`)**: **OUR CODE** (built in this `salir-se/grokbot-bitwarden` monorepo)
- **Slate Gray (`ext_sys`)**: External System / Third-Party Platform (Bitwarden, SpaceXSI, AWS/GCP KMS)

---

## C4 Level 1 — System Context Diagram

Shows the actors, our Bitwarden Agent Access integration system, and external systems at the highest level.

```mermaid
flowchart TB
  classDef person fill:#08427B,stroke:#052E56,color:#FFFFFF
  classDef our_sys fill:#1168BD,stroke:#0B4884,color:#FFFFFF
  classDef ext_sys fill:#999999,stroke:#6B6B6B,color:#FFFFFF

  OWNER["[Person] Vault Owner / Developer\nApproves logins in Bitwarden, manages settings"]:::person
  AGENT["[External System] Grok Bot Agent (LLM + computerUse)\nHosted by SpaceXSI; requests logins by opaque entry_id only"]:::ext_sys

  OUR_SYS["[Software System] Grok Bot Bitwarden Integration\nOUR CODE: E2E relay, isolated Fill Executor, Track 2 MCP companion"]:::our_sys

  BW_CLIENT["[External System] Bitwarden UserClient (aac listen + bw)\nHosted on User Device; unlocks vault and prompts human"]:::ext_sys
  BW_VAULT["[External System] Bitwarden Vault Server\nHosted by Bitwarden (US/EU) or User Self-Hosted"]:::ext_sys
  KMS["[External System] Cloud KMS (AWS / GCP)\n1 Regional CMK wrapping per-connection DEKs"]:::ext_sys
  TARGET_SITE["[External System] Target Sign-In Website\nHTTPS login form opened in Grok Bot Chromium"]:::ext_sys

  OWNER -->|"Pairs once & manages audit/disconnect (HTTPS)"| OUR_SYS
  OWNER -->|"Approves/denies each login (CLI / App)"| BW_CLIENT
  AGENT -->|"Tool calls: status, request, fill (entry_id only)"| OUR_SYS
  OUR_SYS <-->|"Noise_NNpsk2 E2E ciphertext (WSS)"| BW_CLIENT
  BW_CLIENT <-->|"Encrypted vault sync (HTTPS)"| BW_VAULT
  OUR_SYS <-->|"Wrap/unwrap DEK on cold start (HTTPS)"| KMS
  OUR_SYS -->|"Fills & submits form via isolated CDP (HTTPS)"| TARGET_SITE
```

---

## C4 Level 2 — Container Diagram (Code Ownership & Hosting Boundaries)

Zooms into our system to show every deployable container, which monorepo package builds it, and **who hosts it**.

```mermaid
flowchart TB
  classDef person fill:#08427B,stroke:#052E56,color:#FFFFFF
  classDef our_container fill:#438DD5,stroke:#2E6295,color:#FFFFFF
  classDef our_db fill:#2B6CB0,stroke:#1A4971,color:#FFFFFF
  classDef ext_sys fill:#999999,stroke:#6B6B6B,color:#FFFFFF

  OWNER["[Person] Vault Owner"]:::person

  subgraph USER_HOST["Hosting Boundary: User Device (User-Owned)"]
    UC["[External Container] Bitwarden UserClient\naac listen + bw CLI"]:::ext_sys
  end

  subgraph CF_HOST["Hosting Boundary: Cloudflare Edge (Hosted by salir-se / Operator - ADR-013)"]
    WAF["[Managed] Cloudflare WAF / TLS 1.3 / mTLS"]:::ext_sys
    RELAY["[Container - OUR CODE] packages/ap-relay\nCloudflare Worker + Durable Objects (WebSocket Hibernation)\nCiphertext relay, <=5 fan-out, mTLS PeerStatus"]:::our_container
    MCP["[Container - OUR CODE] packages/mcp-plugin\nCloudflare Worker (Track 2 Public Streamable HTTP MCP + ui://)"]:::our_container
    D1[("[Database] Cloudflare D1 (SQLite)\nconnections, grants, audit, revoked_ids")]:::our_db
    KV[("[Store] Cloudflare KV\nOAuth 2.1 DCR + rate limits")]:::our_db
    TAIL["[Container - OUR CODE] Tail Worker\nSEC-1 Redaction Scrubber -> OTel OTLP"]:::our_container
  end

  subgraph KMS_HOST["Hosting Boundary: External KMS (AWS / GCP)"]
    KMS["[External Service] Regional KMS CMK\nWraps per-connection DEKs (ADR-003)"]:::ext_sys
  end

  subgraph SPACEXSI_HOST["Hosting Boundary: SpaceXSI Cloud (Hosted by SpaceXSI - Track 1 First-Party)"]
    TS["[External Container] Grok Bot Tool Service\ncursor.keychain + BitwardenProvider (Metadata Only)"]:::ext_sys

    subgraph ISOLATED["Firecracker Host (Isolated from Agent Shell - ADR-008)"]
      FE["[Container - OUR CODE] packages/fill-executor\nBun Host Daemon: ONLY Plaintext RAM (Uint8Array TTL)"]:::our_container
      BROKER["[External Container] Filtered computerUse Broker\nMasks password fields in screenshots/DOM"]:::ext_sys
    end

    subgraph MICROVM["Shared User Firecracker MicroVM (Untrusted for Secrets)"]
      LLM["[External Container] Grok Bot LLM + Agent Shell\nZero access to FE RAM or CDP socket"]:::ext_sys
      CHROME["[External Container] Managed Chromium\nPer-agent_id Browser Contexts (WA-SEC-02)"]:::ext_sys
    end
  end

  OWNER -->|"Approve login"| UC
  UC <-->|"Noise_NNpsk2 WSS (Ciphertext)"| WAF
  WAF --> RELAY
  WAF --> MCP
  RELAY --- D1
  MCP --- KV
  RELAY -.-> TAIL
  MCP -.-> TAIL
  FE <-->|"Noise_NNpsk2 WSS + mTLS PeerStatus"| WAF
  FE <-->|"DEK unwrap (Cold Start)"| KMS
  LLM -->|"Tool calls (bwg_ entry_id only)"| TS
  TS <-->|"gRPC + mTLS (Metadata Only)"| FE
  TS -.->|"Track 2: Streamable HTTP + OAuth 2.1"| WAF
  FE -->|"Host-Only Unix Socket CDP (Fill + Submit)"| CHROME
  LLM <-->|"Screenshots / Clicks"| BROKER
  BROKER <--> CHROME
```

---

## C4 Level 3 — Component Diagram (Inside `packages/ap-relay` & `packages/fill-executor`)

Shows internal components of our two core TypeScript/Bun containers and how `packages/common` is shared across both.

```mermaid
flowchart LR
  classDef comp fill:#85BBF0,stroke:#5D82A8,color:#000000
  classDef shared fill:#438DD5,stroke:#2E6295,color:#FFFFFF
  classDef ext fill:#999999,stroke:#6B6B6B,color:#FFFFFF

  subgraph COMMON["Shared Library: packages/common (Bun / TS)"]
    IDS["Prefixed ULIDs\nbwc_ / bwr_ / bwg_ / bwa_"]:::shared
    SECRET["SecretBytes\nUint8Array + .zeroize()"]:::shared
    REDACT["Token Redactor\nSEC-5 PSK / Rendezvous / BW_SESSION"]:::shared
    NOISE["Protocol v0 Core\nNoise_NNpsk2 + XChaCha20 + CBOR (@noble/*)"]:::shared
    TOTP["TOTP RFC 6238\notpauth:// + Base32 classifier"]:::shared
  end

  subgraph RELAY_BOX["Container: packages/ap-relay"]
    AUTH["Relay Auth Handler\nCOSE_Sign1 Ed25519 challenge"]:::comp
    DO_HUB["Durable Object Hub (or Bun.serve)\n1 DO per fingerprint, <=5 fan-out"]:::comp
    PRES["mTLS PeerStatus API\nExecutor-only presence + rate limiter"]:::comp
    AUTH --> DO_HUB
    PRES --> DO_HUB
  end

  subgraph FE_BOX["Container: packages/fill-executor"]
    RPC["mTLS RPC Server\nOwnership + state_version check"]:::comp
    VAULT["In-Memory Grant Vault\nSecretBytes + TTL timer + zeroize()"]:::comp
    KMS_AD["KmsProvider Adapter\nLocalDevKms / CloudKms + DEK RAM cache"]:::comp
    CDP["Isolated CDP Fill Driver\nExact-origin + eTLD+1 + Input.insertText"]:::comp
    SCRUB["Executor Output Scrubber\nSEC-12 value-aware check"]:::comp

    RPC --> VAULT
    RPC --> KMS_AD
    VAULT --> CDP
    CDP --> SCRUB
  end

  CHROME["Managed Chromium (Unix Socket CDP)"]:::ext
  DO_HUB <-->|"Noise_NNpsk2 WSS"| VAULT
  CDP -->|"Host-only Unix Socket"| CHROME
  NOISE -.-> DO_HUB
  NOISE -.-> VAULT
  SECRET -.-> VAULT
  TOTP -.-> CDP
  IDS -.-> RPC
  REDACT -.-> SCRUB
```

---

## C4 Deployment View — Local-First Single Laptop (`ADR-011`)

Shows how **100% of our code** deploys and runs locally on a single developer laptop via `mise` + `bun` with zero cloud accounts.

```mermaid
flowchart TB
  classDef node fill:#E8F4FD,stroke:#2E6295,color:#000000
  classDef our_container fill:#438DD5,stroke:#2E6295,color:#FFFFFF
  classDef db fill:#2B6CB0,stroke:#1A4971,color:#FFFFFF

  subgraph LAPTOP["Deployment Node: Developer Laptop (macOS / Linux, mise + Bun 1.4.5)"]
    subgraph TIER0["Tier 0: Native Zero-Docker Process Group (mise run test / dev)"]
      FUC["packages/fake-user-client\nScriptable Protocol v0 FUC"]:::our_container
      RELAY_L["packages/ap-relay\nBun.serve or wrangler dev"]:::our_container
      FE_L["packages/fill-executor\nLocalDevKms + bun:sqlite"]:::our_container
      LAB["packages/login-lab\nLocal HTTPS Test Site"]:::our_container
      MCP_L["packages/mcp-plugin\nLocal Streamable HTTP MCP"]:::our_container
      E2E["packages/e2e-tests\nFlashwright + T-SEC-01 Canary"]:::our_container
    end

    subgraph TIER1["Tier 1 (Optional): infra/compose.local.yaml (127.0.0.1 only)"]
      PG[("PostgreSQL 16 Alpine\n127.0.0.1:5432")]:::db
      VK[("Valkey 8 Alpine\n127.0.0.1:6379")]:::db
      VW[("Vaultwarden Alpine (profile: e2e)\nSelf-Hosted Test Vault 127.0.0.1:8088")]:::db
    end

    FUC <-->|"Noise_NNpsk2 WS"| RELAY_L
    RELAY_L <-->|"Noise_NNpsk2 WS"| FE_L
    FE_L -->|"Unix Socket CDP"| LAB
    E2E --> LAB
    E2E --> FE_L
    FE_L -.-> PG
    RELAY_L -.-> VK
    FUC -.->|"Real bw CLI E2E (dev:e2e)"| VW
  end
```

---

## Ownership & Hosting Matrix

| Monorepo Package / Component | Our Code? | Production Host | Holds Plaintext Passwords? | Track |
|------------------------------|-----------|-----------------|----------------------------|-------|
| `packages/common` | **Yes** | Bundled into `ap-relay`, `fill-executor`, `mcp-plugin` | `SecretBytes` helper only (inside `fill-executor`) | Track 1 & 2 |
| `packages/ap-relay` | **Yes** | **Cloudflare Workers + Durable Objects** (`salir-se` / Operator) | **No** (Noise ciphertext only) | Track 1 |
| `packages/mcp-plugin` | **Yes** | **Cloudflare Workers** (`salir-se`, public Marketplace) | **No** (non-secret companion / OAuth metadata) | Track 2 |
| `packages/fill-executor` | **Yes** (proposed) | **SpaceXSI Firecracker Host** (outside microVM, `ADR-008`) | **Yes — transiently in `Uint8Array` RAM only** (`<= 300 s`, zeroized) | Track 1 |
| `packages/fake-user-client` | **Yes** | Developer Laptop / GitHub Actions CI only | Canary test credentials only | Dev / CI |
| `packages/login-lab` | **Yes** | Developer Laptop / GitHub Actions CI only | Canary test site only | Dev / CI |
| `packages/e2e-tests` (Flashwright) | **Yes** | Developer Laptop / GitHub Actions CI only | Canary leak assertions (`T-SEC-01`) | Dev / CI |
| `cursor.keychain` (`BitwardenProvider`) | Spec only | **SpaceXSI** (Grok Bot Control Plane) | **No** (opaque `bwg_` grant IDs only) | Track 1 |
| Bitwarden `UserClient` (`aac listen` / `bw`) | External (`bitwarden/agent-access`) | **End User's Device** (macOS / Linux / Windows) | **Yes** (unlocked vault + human approval) | Track 1 |
| Bitwarden Vault Server | External | **Bitwarden Cloud (US/EU) or User Self-Hosted** | Encrypted vault only | Track 1 |
| Cloud KMS (1 Regional CMK) | Managed Service | **AWS KMS / GCP KMS** (or Cloudflare Secrets Store in Beta) | Wraps DEKs only (never sees passwords) | Track 1 |
