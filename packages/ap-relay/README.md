# `@grokbot-bitwarden/ap-relay`

Hardened **Cloudflare Workers + Durable Objects (WebSocket Hibernation API)** relay for Bitwarden Agent Access Protocol v0 ([`ADR-007`](../../docs/adr/0007-self-hosted-hardened-ap-relay-with-presence.md), [`ADR-013`](../../docs/adr/0013-cloudflare-first-production-infrastructure.md)).

## Responsibilities

1. **Cryptographically Blind WebSocket Relay**: Routes `Noise_NNpsk2` (`XChaCha20-Poly1305`) ciphertext frames between `Fill Executor` (`RemoteClient`) and `Bitwarden UserClient` (`aac listen`) without ever decrypting payloads.
2. **Managed Peer-Presence (`PeerStatus`, `G-01`, `NV-02`)**: Tracks online `UserClient` sockets per Durable Object shard and serves authenticated presence queries strictly scoped to paired `(executor, user_client)` tuples via Cloudflare Access mTLS + Ed25519 signing.
3. **Abuse & Egress Guardrails (`G-14`, `WA-COST-04`)**: Enforces `MAX_NOISE_MESSAGE_BYTES` (`65,535 B`), per-IP / per-fingerprint rate limits, and `<= 5` concurrent connections per fingerprint.
4. **D1 Metadata & Retention Cron (`ADR-013`)**: Hosts the scheduled Cloudflare Cron Trigger for batched 90-day audit / 30-day grant retention purges (`docs/architecture/database-migrations.md`).

## Architecture Overview (C4 Component View)

```mermaid
flowchart TB
  classDef edge fill:#F38020,stroke:#B85B0E,color:#FFFFFF
  classDef comp fill:#85BBF0,stroke:#5D82A8,color:#000000
  classDef ext fill:#999999,stroke:#6B6B6B,color:#FFFFFF

  FE["[Container] packages/fill-executor\nHost-Side Bun Daemon"]:::ext
  UC["[External] Bitwarden UserClient\n(aac listen on User Device)"]:::ext

  subgraph RELAY["Container: packages/ap-relay (Cloudflare Worker + Durable Objects)"]
    GW["[Component] Worker Edge Router\n/health, /ws, /presence (Access mTLS)"]:::edge
    DO["[Component] PeerRelayDurableObject\nWebSocket Hibernation + Frame Guard (65,535 B)"]:::comp
    CRON["[Component] Retention Cron\nBatched D1 Purges"]:::comp
    D1[("Cloudflare D1\nMetadata + Audit + Revoked IDs")]:::comp
    KV["Cloudflare KV\nCached Status"]:::comp
  end

  FE <-->|"WSS + Noise NNpsk2 E2E"| GW
  UC <-->|"WSS + Noise NNpsk2 E2E"| GW
  GW --> DO
  GW --> KV
  CRON --> D1
```

## How We Test It

```bash
# Unit tests for frame guards and edge router
bun test packages/ap-relay

# Local Cloudflare Workers + Durable Objects dev server (zero cloud account needed)
wrangler dev --config packages/ap-relay/wrangler.toml
```
