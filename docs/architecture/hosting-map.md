# C4 Architecture & Hosting Ownership Map

**Primary product entry:** [browser-session access and optional local CLI](browser-session-access.md). The owner webpage is the default vault client; the optional CLI supplies persistent availability. Cloudflare hosts the webpage/authenticated MCP and source-session routing, without vault-unlocking keys. The diagrams below describe the retained native destination/control-plane boundary. Browser source, account binding and native installation/continuation remain unqualified.

Date: 2026-12-02. **Proposed native target**, based on the [extension-backed approved-item profile](../spec/13-extension-autofill-profile.md) and [proposed receiver boundary decision](../adr/0016-extension-backed-approved-item-autofill.md). Native autofill is not implemented. Existing protocol, metadata repository, relay and non-secret companion foundations do not establish browser isolation or fresh human approval.

The restricted Extension Credential Receiver terminates Agent Access, decrypts one approved item, and performs input and cleanup inside the managed browser. The host Fill Controller (`packages/fill-executor`) carries only opaque operations and receipts. Its current secret-bearing `FillBackend` contract remains a legacy stub awaiting migration. Accepted foundation decisions retain their historical text; the proposed decision identifies the specific changes required before activation.

## C4 Level 1 — System Context

```mermaid
flowchart TB
  OWNER["Vault Owner"] -->|"Fresh approval for every item release"| UC["Bitwarden UserClient on owner device"]
  AGENT["Grok Bot agent"] -->|"Opaque tools only"| CONTROL["Host Fill Controller"]
  CONTROL -->|"Opaque intent and receipt"| RECEIVER["Restricted Extension Credential Receiver"]
  UC <-->|"Agent Access encrypted transport"| RELAY["Cloudflare blind relay"]
  RELAY <-->|"Ciphertext"| RECEIVER
  RECEIVER -->|"Approved input and submission"| SITE["Destination website"]
  UC <-->|"Encrypted vault sync"| VAULT["Bitwarden or self-hosted vault"]
```

The destination page and website necessarily receive inserted values. Receiver storage cannot eliminate malicious page behavior, compromised browser/host software or theft of authenticated website sessions. Agent exclusion and restricted outbound access require platform enforcement; an extension permission setting alone is insufficient.

## C4 Level 2 — Containers and Hosting

```mermaid
flowchart TB
  subgraph OWNER_DEVICE["Owner device"]
    UC["Bitwarden UserClient"]
  end
  subgraph CLOUDFLARE["Operator Cloudflare account"]
    RELAY["ap-relay Worker and Durable Objects"]
    MCP["mcp-plugin non-secret HTTP companion"]
    META[("D1 and KV metadata / encrypted key envelopes")]
    RELAY --- META
  end
  subgraph PLATFORM["Platform-controlled isolated browser environment"]
    CONTROL["Host Fill Controller"]
    BROKER["Filtered BrowserBroker"]
    RECEIVER["Restricted receiver service worker and content scripts"]
    PAGE["Managed login page"]
    CONTROL -->|"Authenticated opaque operations"| RECEIVER
    RECEIVER -->|"Origin and document bound input"| PAGE
    BROKER -->|"Masked observations and gated actions"| PAGE
  end
  AGENT["Untrusted agent shell / LLM"] -->|"Opaque keychain requests"| CONTROL
  AGENT <-->|"Filtered computerUse"| BROKER
  AGENT -->|"Synthetic non-secret guidance"| MCP
  UC <-->|"Ciphertext"| RELAY
  RECEIVER <-->|"Ciphertext"| RELAY
  AUTHORITY["Independent key and revocation authority"] -.->|"Fenced receiver-only bootstrap"| RECEIVER
  CONTROL -.->|"Metadata and encrypted material only"| META
```

The browser, profile files, extension worker inspection and private control endpoint must be inaccessible to the agent. Cloudflare cannot be the sole trust authority for real-vault key bootstrap or restore revocation if the threat model includes account compromise. The exact KMS-to-receiver channel and supported browser runtime are capability-proof work, not working infrastructure. Never pass an unwrapped session key through the controller to bridge an unsupported runtime.

## C4 Level 3 — Receiver and Controller Components

```mermaid
flowchart LR
  subgraph CONTROLLER["packages/fill-executor target"]
    TOOL["Owner and conversation authorization"] --> META["Metadata CAS and durable receipts"]
    META --> BRIDGE["Opaque receiver adapter"]
    BRIDGE --> FENCE["Browser lease and operation fencing"]
  end
  subgraph RECEIVER["Managed receiver target"]
    ENDPOINT["Agent Access RemoteClient"] --> ITEMS["Transient approved-item memory and raw-ID map"]
    ITEMS --> FILL["Origin, document and field checks"]
    FILL --> INPUT["Single-dispatch input and optional submit"]
    INPUT --> CLEANUP["Masking, cleanup or quarantine"]
    CLEANUP --> RECEIPT["Allow-listed opaque receipt"]
  end
  BRIDGE -->|"Opaque grant and operation IDs"| FILL
  RECEIPT -->|"No credential values or raw IDs"| META
  COMMON["packages/common wire codec, IDs and SecretBytes"] -.-> ENDPOINT
```

Web-compatible protocol and secret lifecycle must be proven in the actual receiver runtime. Current Bun helper success is not proof of MV3 compatibility. Receiver suspension/restart invalidates volatile keys and approved items; unknown cleanup quarantines the browser. Durable uncertain submission survives receiver loss and must still return `SUBMISSION_UNKNOWN` before suggesting another submission path.

## C4 Level 3 — Trust Domains and Tool-Service Components

The component view behind [spec chapter 7.1](../spec/07-architecture.md#71-components): which trust domain each component sits in, and what crosses between them.

```mermaid
flowchart LR
  subgraph AG["Agent trust domain - untrusted for secrets"]
    LLM[Agent / LLM]
    SK[computerUse subagent]
  end
  subgraph CF["Cloudflare metadata and companion plane"]
    TS["Tool Service - cursor.keychain"]
    PR[CredentialProvider registry]
    BP[BitwardenProvider]
    CS[(Connection and encrypted key envelopes)]
    GS[(Grant metadata and outbox)]
    AU[(Audit Log)]
    CARD[Card / Settings UI]
    RELAY[[Blind WebSocket relay]]
  end
  subgraph HOST["Trusted host control plane"]
    FC[Fill Controller]
    BROKER[Browser Broker - observation exclusion]
  end
  subgraph BR["Managed browser - agent cannot access private profile/control"]
    RX[Restricted Extension Credential Receiver]
    MEM[(Transient approved items and raw mappings)]
    PAGE[Bound page document and frame]
  end
  KMS[External key authority - bootstrap gated]
  UC["Owner UserClient - vault unlock and fresh approval"]
  VS[(Bitwarden server - US / EU / self-hosted)]
  LLM --> TS
  SK --> BROKER
  TS --> PR --> BP
  BP --> CS
  BP --> GS
  BP --> AU
  CARD --> BP
  BP <-->|Opaque operations and metadata| FC
  FC <-->|Authenticated private commands and receipts| RX
  FC --> BROKER
  BROKER --> PAGE
  RX <--> MEM
  RX -->|Receiver internal fill and cleanup| PAGE
  RX <-->|Noise ciphertext| RELAY
  RELAY <-->|Noise ciphertext| UC
  UC <--> VS
  KMS -.->|Reviewed receiver only key delivery| RX
```

## Local Development and Verification

```mermaid
flowchart TB
  subgraph LAPTOP["Developer laptop: pinned mise and Bun toolchain"]
    FUC["FakeUserClient with canary items"] <-->|"Encrypted fixture traffic"| RELAY["Local Wrangler relay"]
    RELAY <-->|"Planned receiver integration"| RECEIVER["Managed local browser receiver"]
    CONTROL["Local controller and SQLite"] -->|"Opaque commands"| RECEIVER
    RECEIVER --> LAB["login-lab synthetic website"]
    E2E["Flashwright and canary traps"] --> LAB
    E2E --> CONTROL
    MCP["Local MCP Worker"] --> TUNNEL["Optional public HTTPS tunnel"]
  end
```

Only existing fixtures and foundations are runnable today. The receiver/controller/browser arrows are planned tests, not a local native integration command. Optional self-hosted Vaultwarden runs via `infra/compose.local.yaml`; live vault tests require the explicit fixture environment. A public HTTPS tunnel enables custom MCP reachability with synthetic data; it does not register a native provider, authenticate the current endpoint or authorize browser control.

## Ownership and Plaintext Matrix

| Component | Owner / host | Plaintext credential exposure |
|---|---|---|
| `packages/common` | Project; bundled per runtime | Codec/helpers only; secret operations confined to trusted receiver in target |
| `packages/ap-relay` | Operator Cloudflare Workers + Durable Objects | Ciphertext only |
| D1 / KV | Operator Cloudflare account | Metadata and encrypted key envelopes only; not independent authority |
| `packages/mcp-plugin` | Operator Worker or local Wrangler | Non-secret guidance; current unauthenticated endpoint accepts synthetic data only |
| `packages/fill-executor` | Platform isolated host | Target: opaque controller only; current interface is a legacy stub |
| Extension Credential Receiver | Project-managed artifact in platform-controlled browser | Approved item and raw-ID map in volatile memory; DOM input and cleanup |
| BrowserBroker | Platform | Must gate observations/actions while secret-bearing DOM exists |
| Destination page and website | Website owner | Receives inserted values and resulting authenticated session |
| Bitwarden UserClient | Vault owner device | Unlocked vault and explicit release approval |
| Bitwarden vault server | Bitwarden or owner-hosted | Encrypted vault storage |
| Independent key / revocation authority | Separately controlled operator/platform authority | Wrapped material and fenced bootstrap; exact receiver binding still to prove |
| FakeUserClient, login-lab, E2E | Development / CI | Synthetic canaries only |

The [implementation roadmap](../plan/pr-train-roadmap.md) starts with capability proof, then receiver transport and opaque controller migration, extension fill and broker exclusion, and real receiver canary/restart/revocation tests. Native activation stays off until platform, security and data-handling evidence closes the [release gates](../spec/12-requirements-resolution.md).
