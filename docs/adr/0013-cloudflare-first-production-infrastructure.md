# ADR-013: Cloudflare-First Production Infrastructure (Workers, Durable Objects WebSocket Hibernation, D1, KV)

**Date**: 2026-12-02
**Status**: Accepted
**Technology Radar**: ADOPT
**Supersedes**: None (refines deployment target for ADR-007, ADR-011, and WA-REL-02/WA-COST-03/WA-SUS-01)
**Superseded by**: None

## Context and Problem Statement

Earlier deployment sizing (`ADR-007`, `WA-REL-02`, `WA-PERF-02`, `WA-COST-03`, `WA-SUS-01`) assumed a traditional Kubernetes + Load Balancer + Multi-AZ Valkey/Redis + PostgreSQL stack for `ap-relay`, metadata storage, and the Track 2 MCP companion plugin. That topology introduces:
- Operational overhead (managing multi-AZ pods, Valkey clusters, NAT Gateways, and HPA scaling).
- High idle cost and energy waste from maintaining persistent 45 s WebSocket keepalives (`WA-SUS-01`).
- Split-brain and cross-pod Pub/Sub routing complexity for stateful WebSockets (`WA-REL-02`, `WA-PERF-02`).

Choosing **Cloudflare Infrastructure** as the primary cloud platform solves these problems natively using **Workers + Durable Objects (WebSocket Hibernation API) + D1 + KV**, while also aligning 1:1 with our **100% Bun + TypeScript** (`ADR-010`) and **Local-First single-laptop** (`ADR-011`) architecture (`wrangler dev` emulates Workers, Durable Objects, D1, and KV locally on one laptop, and D1 shares the SQLite dialect with `bun:sqlite`).

## Decision Drivers

- **Zero-Idle WebSocket Efficiency (`WA-SUS-01`, `WA-COST-03`)**: Durable Objects WebSocket Hibernation holds idle connections open at zero compute charge and answers ping/pong frames via `setWebSocketAutoResponse()` without waking the isolate.
- **Eliminate Stateful Relay SPOF Without Valkey (`WA-REL-02`, `WA-PERF-02`)**: Addressing each `UserClient` fingerprint to a single globally unique Durable Object (`idFromName(fingerprint)`) gives strongly consistent `Send` routing, built-in `<= 5` fan-out enforcement (`ctx.getWebSockets()`), and instant `PeerStatus` (`ADR-007`) with zero Redis/Valkey cluster management.
- **Regional Data Residency (`NFR-12`)**: Durable Objects and D1 support explicit EU/US jurisdiction hints (`jurisdiction: "eu"`), matching regional residency requirements.
- **Local-First Single-Laptop Parity (`ADR-011`)**: `wrangler dev` + `bun:sqlite` run the exact same TypeScript Worker/Durable Object code locally without cloud credentials.
- **Ultra-Low Unit Economics (`WA-COST-01`, `WA-COST-06`)**: Scales to zero for Track 2 public MCP plugins (`~$5–$25/mo`) and cuts Track 1 relay costs at 10k connections from `~$400–$750/mo` to `~$15–$50/mo`.

## Considered Options

### Option 1: Cloudflare-First Primary Infrastructure (Workers + Durable Objects + D1 + KV + External KMS for GA) (Chosen)
- **Pros**: Native WebSocket Hibernation (solves `WA-SUS-01`); zero Valkey/Redis cluster (solves `WA-REL-02`/`WA-PERF-02`); built-in global Anycast DDoS/WAF + TLS 1.3; SQLite parity between local `bun:sqlite` and Cloudflare D1; `wrangler dev` single-laptop emulation; native Streamable HTTP Workers for Track 2 MCP plugin; dramatic cost reduction.
- **Cons**: Cloudflare does not provide a general-purpose FIPS 140-3 HSM CMK API like AWS KMS (requires external KMS over HTTPS for GA HSM-backed `ADR-003` envelope encryption); **Fill Executor's browser CDP driver (`ADR-002`/`ADR-008`) still cannot run on Cloudflare Workers** because it must attach to the Firecracker microVM's host-only Unix CDP socket; Durable Objects are subject to Cloudflare platform limits (1 MiB WebSocket message limit — well above `MAX_NOISE_MESSAGE_SIZE` 65,535 B).

### Option 2: Kubernetes + Managed Valkey + Managed PostgreSQL (AWS/GCP)
- **Pros**: Full control over Linux namespaces, `mlock`, and native AWS/GCP KMS IAM roles in one VPC.
- **Cons**: High baseline cost (`$150–$750/mo`), operational burden of Valkey HA + pod draining + NAT egress, and wasted idle compute for keepalives.

## Decision

We adopt **Cloudflare Infrastructure as our primary cloud platform** for all edge, relay, metadata, and Track 2 MCP workloads, while explicitly preserving the host-side boundary for the Track 1 Fill Executor:

| Component | Cloudflare Service | Local-First Equivalent (`ADR-011`) | Notes / Limits |
|-----------|-------------------|------------------------------------|----------------|
| **Hardened `ap-relay` (`ADR-007`)** | **Cloudflare Workers + Durable Objects** (WebSocket Hibernation API) | `Bun.serve` / `wrangler dev` | 1 Durable Object per `UserClient` fingerprint (`idFromName(fp)`). `setWebSocketAutoResponse()` for keepalive; `ctx.getWebSockets()` caps fan-out `<= 5` and serves private `PeerStatus` via Service Binding / mTLS (`WA-SEC-03`). EU/US jurisdiction supported (`NFR-12`). |
| **Track 2 MCP Companion (`packages/mcp-plugin`)** | **Cloudflare Workers** (Streamable HTTP + `ui://` MCP App) | `bun run` / `wrangler dev` | Scales to zero (`$5/mo` Workers Paid). Custom domain HTTPS (`https://mcp.<domain>/mcp`). Note: use direct Workers deployment (not `*.trycloudflare.com` quick tunnels) in staging/prod. |
| **Metadata & Audit Store (`§7.2`)** | **Cloudflare D1** (SQLite, regional) | `bun:sqlite` / `wrangler d1 --local` | Exact SQLite dialect parity with local laptop dev. Scheduled Cron Trigger purges `credential_audit` (> 90 d) and `credential_grant` (> 30 d). Separate `revoked_connection_ids` table (`WA-SEC-05`). |
| **OAuth DCR / Rate-Limit Cache** | **Cloudflare KV** + **Durable Object Rate Limiter** | In-memory Map / `wrangler dev` | Stores OAuth 2.1 DCR clients, `/.well-known/oauth-*` metadata, and `NFR-6` sliding-window counters. |
| **Edge Security & Ingress** | **Cloudflare WAF + DDoS + TLS 1.3 + mTLS / Access** | `127.0.0.1` local TLS | Enforces per-IP connection caps (`<= 20/IP`), `65,535 B` payload ceiling, and mTLS on private executor `PeerStatus` endpoints. |
| **Key Management (`ADR-003`)** | **Cloudflare Secrets Store** (Beta) → **External Cloud KMS (AWS/GCP KMS via HTTPS)** (GA HSM) | `LocalDevKms` (`GROKBOT_ENV=development` only) | Wraps per-connection DEKs; 1 regional CMK (`$1/mo`), 0 KMS calls on 24 h Noise rekeys (`WA-COST-02`). |
| **Observability (`WA-OPS-02`)** | **Workers Observability (`[observability]` + traces) + Tail Worker Redaction Scrubber**; optional external **Axiom** via native Cloudflare OTLP Destination | Local console / OTel (`@opentelemetry/api`) | Vendor-neutral `@opentelemetry/api` in code with `SEC-1` allow-list (`gen_ai.conversation.id`, `gen_ai.tool.call.id`); stay on Cloudflare built-in observability by default, attach **Axiom** over OTLP/HTTP when external retention/alerting is needed. |
| **Track 1 Fill Executor (`ADR-002`, `ADR-008`)** | **NOT on Workers** — stays on **SpaceXSI Firecracker host daemon** (or Cloudflare Containers for standalone E2E labs) | Local Bun process + `/tmp/grokbot-dev-cdp.sock` | Must attach directly to the box browser's host-only Unix CDP socket (`ADR-008`); connects outbound to Cloudflare `ap-relay` via `wss://` + mTLS. |

## Consequences

### Positive Consequences
- **Solves 4 Well-Architected High-Risk Gaps at Once**: Eliminates Valkey HA (`WA-REL-02`/`WA-PERF-02`), cuts idle keepalive energy/cost (`WA-SUS-01`/`WA-COST-03`), and caps fan-out egress natively inside each Durable Object (`WA-COST-04`).
- **SQLite 1:1 Local-to-Prod Parity**: `bun:sqlite` locally matches Cloudflare D1 in production with zero ORM/dialect translation.
- **Single-Vendor Edge Security**: Global Anycast DDoS/WAF, TLS 1.3, and EU/US jurisdiction out of the box.
- **Minimal Monthly Burn**: ~$15–$50/mo for Beta/GA relay + ~$5–$25/mo for Track 2 MCP plugin.

### Negative Consequences
- **Cloudflare Platform Coupling for `ap-relay`**: Durable Objects API is Cloudflare-specific; mitigated by keeping core Protocol v0 routing/presence logic in pure TypeScript (`packages/common` + `packages/ap-relay/src/core/`) behind a thin `RelayTransport` adapter so `Bun.serve` remains a drop-in self-hosted fallback.
- **External KMS Needed for FIPS HSM**: Production GA HSM-backed CMK (`ADR-003`) requires an HTTPS callout to AWS/GCP KMS (only on pairing and cold start, since DEKs are cached in RAM).
- **Fill Executor Remains Host-Side**: Browser CDP isolation (`ADR-008`) cannot move to Cloudflare Workers.

## Implementation Requirements

### Immediate Tasks
- [ ] Keep `packages/ap-relay` split into pure-TS protocol core + two thin adapters: `Bun.serve` (local laptop / self-hosted) and `Cloudflare Worker + Durable Object` (`wrangler.toml`).
- [ ] Add `wrangler` to `package.json` devDependencies (or `mise.toml`) when scaffolding `packages/ap-relay` and `packages/mcp-plugin`.
- [ ] Configure D1 migrations in `migrations/` compatible with both `bun:sqlite` and Cloudflare D1.
- [ ] Add a Tail Worker redaction scrubber (`SEC-1`) before enabling production log export.

## Related ADRs
- [ADR-007](./0007-self-hosted-hardened-ap-relay-with-presence.md) — `ap-relay` presence & rate-limiting requirements realized via Durable Objects.
- [ADR-008](./0008-browser-cdp-control-plane-isolation.md) — Explains why Fill Executor remains host-side while relay/control plane run on Cloudflare.
- [ADR-010](./0010-polyglot-monorepo-structure.md) — Bun + TypeScript monorepo.
- [ADR-011](./0011-local-first-single-laptop-runtime.md) — Local-first `bun:sqlite` + `wrangler dev` laptop parity.
- [ADR-012](./0012-github-actions-cicd-and-release-cycle.md) — GitHub Actions CI/CD deployment via `wrangler deploy`.
