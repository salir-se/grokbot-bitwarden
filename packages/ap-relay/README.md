# `@salir/gbb-ap-relay`

Cloudflare Worker relay for the **Track 1 native provider**. PR-04 implements signed upstream-v0 authentication and blind opaque-payload forwarding. Real-vault production activation remains disabled; authenticated private presence and retention Cron belong to PR-05.

## Responsibilities and protocol boundary

The public Worker accepts WebSocket upgrades at `/ws` or `/`, plus read-only `/health`. Each connection receives a random 32-byte challenge. The relay verifies the released client's COSE-wrapped Ed25519 response and derives its fingerprint from the raw public key. A URL fingerprint or supplied `source` never establishes identity; forwarded sources come from authenticated state.

The wire reference is [upstream v0.11.0 commit `3b000d1`](https://github.com/bitwarden/agent-access/tree/3b000d15af71be5ddcf8893b099f3a66d386be9d): outer frames are JSON text with numeric byte arrays; COSE identity/proof fields contain CBOR. The pinned implementation uses `crv=-8` and signs the raw challenge rather than a standard COSE Sig_structure. Those quirks are intentional compatibility requirements. The checked-in auth vector is independently source-derived, not captured from a live `aac` run.

Only opaque payloads are forwarded. No Noise keys, credentials, payloads, or raw frames are logged or persisted. An offline destination receives the stock protocol's silent-drop behavior. Binary WebSocket frames, unsupported messages and rendezvous requests are rejected; PSK-token pairing does not require relay rendezvous operations.

## Architecture overview

```mermaid
flowchart LR
  C["UserClient / RemoteClient"] --> W["Worker: /ws + /health"]
  W --> G["Connection gateway DO\nOne hibernating socket"]
  G --> IP["IP admission DO\nShared caps + counters"]
  G --> S["Sender fingerprint DO\nVerified membership + rate"]
  S --> D["Destination fingerprint DO\nAt most five registrations"]
  D --> R["Recipient gateway DO"]
  R --> P["Recipient peer"]
```

The extra gateway preserves the released shared URL because identity is unknown at upgrade time; the socket cannot migrate to its fingerprint coordinator afterward. Fingerprint coordinators retain the accepted `idFromName(fingerprint)` topology. See [the gateway design and trade-offs](../../docs/adr/0015-authenticated-relay-connection-gateways.md). Binding-only routes cannot be reached through the public Worker. This internal boundary trusts deployed Cloudflare code and does not survive account-admin code replacement by itself.

## Bounds and lifecycle

- Opaque decoded payload: **1–65,535 bytes**. JSON envelope: **263,164 UTF-8 bytes**; the larger allowance covers numeric-byte encoding and routing metadata. `/health` reports both limits.
- At most **5 sockets per fingerprint**, **20 per IP**, including unauthenticated sockets in the IP count.
- Challenge response deadline: **5 seconds**, checked on messages and by a persisted alarm.
- **Provisional deployment defaults:** 60 connection admissions/IP/minute, 600 protocol messages/IP/minute and 120 protocol messages/fingerprint/minute. These fixed windows start with the first counted event; they are relay abuse limits, not the provider's 20 credential-requests/hour policy.
- A connection retains at most 16 pending client messages (including the active one); overflow and oversized envelopes are rejected before queueing. This provisional abuse bound limits raw-frame retention while coordinator calls stall; internal deliveries remain reentrant.
- Authentication is complete only after fingerprint registration finishes within the original five-second deadline. Async verification/admission/registration recheck current socket state; late registrations are released, closed attachments stay terminal, and admission failures close accepted sockets with a fixed failure response.
- Attachments preserve verified identity/deadline/authentication completion; coordinator storage preserves membership and budgets. Clock-controlled tests reconstruct both classes with that state. Temporary binding failures retain uncertain slots; confirmed closed sockets are removed, and healthy fan-out continues after one recipient fails.

No timers prevent hibernation after authentication. Native WebSocket ping/pong is handled by Cloudflare. Actual host idle eviction/resumption and production capacity/latency remain unverified. Gateway allocation precedes IP admission; production WAF and billing controls remain an activation prerequisite. Earlier topology cost estimates are not validated here.

## How it is tested

```bash
# Unit/protocol plus real Wrangler/workerd Worker/DO outcome tests
bun test packages/ap-relay --coverage

# Explicit local-only execution; no cloud credentials or remote deployment
wrangler dev --config packages/ap-relay/wrangler.toml --var APP_ENV:local

# Bundle validation without deploying
wrangler deploy --dry-run --config packages/ap-relay/wrangler.toml
```

Wrangler/workerd exercises the actual Worker and DO handlers for standard-URL signed authentication, cross-fingerprint delivery/source-spoof rejection, a maximum-size payload, and five-socket fan-out/reconnect. Unit tests cover malformed/late auth, replay, IP/fingerprint budget persistence, reconstructed attachments, abnormal close and dead-recipient cleanup. They use synthetic keys/payloads only.

The Workers compatibility date is `2025-07-01`, supported by the local workerd runtime. Wrangler is the existing mise-managed CLI tool, not a bundled runtime dependency; the test harness starts a real local Worker and removes its temporary state afterward. Wrangler defaults `APP_ENV` to `production`, whose upgrade route returns 503; only an explicit local override enables sample relay execution. D1/KV placeholder bindings are unused by this slice. No remote deployment, real `aac` session, or live-vault test is claimed.

The repository intentionally does not depend on Miniflare: current versions pull non-permitted native/image or renderer dependencies. The existing Wrangler operator-tool boundary provides real workerd integration without weakening repository dependency-license enforcement.
