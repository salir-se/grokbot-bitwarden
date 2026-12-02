# Vocabulary — Protocol, Cryptography, and Relay

| Term | Canonical Meaning | Nearest Confusing Alternative | Governing Source |
|---|---|---|---|
| **Agent Access Protocol v0** | Open E2E-encrypted, user-mediated, just-in-time credential exchange protocol (`bitwarden/agent-access`, Apache-2.0). Transport is `Noise_NNpsk2` over a WebSocket relay. | Bitwarden MCP Server (`@bitwarden/mcp-server`, returns plaintext to LLM — **HOLD**) | [`ADR-001`](../adr/0001-agent-access-protocol-transport.md) |
| **`UserClient`** | Bitwarden-side peer running on the Vault Owner's device (`aac listen` CLI TUI wrapping `bw` today; native desktop/mobile app tracked in `#166`). Holds the unlocked vault and prompts the human. | `RemoteClient` (Grok Bot-side requester) | [`01-references.md`](../spec/01-references.md) |
| **`RemoteClient`** | Target restricted Extension Credential Receiver in managed Chromium: initiates `Noise_NNpsk2`, sends credential requests and decrypts approved items in transient receiver memory. The host Fill Controller uses opaque commands only; current host interfaces are implementation debt, not this profile. | `UserClient` or opaque host controller | [Extension profile](../spec/13-extension-autofill-profile.md) |
| **`ap-relay`** | Hardened WebSocket relay (`packages/ap-relay`, Cloudflare Workers + Durable Objects WebSocket Hibernation per `ADR-013`). Authenticates Ed25519 identities, routes opaque Noise ciphertext by fingerprint, caps fan-out `<= 5`, and serves mTLS `PeerStatus`. | Stock demo relay (`wss://ap.lesspassword.dev` — **HOLD**, non-production) | [`ADR-007`](../adr/0007-self-hosted-hardened-ap-relay-with-presence.md), [`ADR-013`](../adr/0013-cloudflare-first-production-infrastructure.md) |
| **`PskToken`** | 129-character pairing token (`hex(32B psk) + "_" + hex(32B fingerprint)`, `^[0-9a-fA-F]{64}_[0-9a-fA-F]{64}$`). Default pairing mode; closes rendezvous MITM; deleted after handshake (`ADR-003`). | `RendezvousCode` (11-char code, P2) or `BW_SESSION` (88-char Base64) | [`11-gap-analysis-and-research.md`](../spec/11-gap-analysis-and-research.md) (G-07) |
| **`RendezvousCode`** | 11-character human-readable pairing code (`[A-Z0-9]{3}-[A-Z0-9]{3}-[A-Z0-9]{3}`, 300 s TTL, single-use, P2). Requires mandatory 6-hex `HandshakeFingerprint` comparison. | `PskToken` | [`04-requirements.md`](../spec/04-requirements.md) (FR-4) |
| **`IdentityFingerprint`** | `SHA256(public_key_bytes)` encoded as 64 hex chars; relay addressing key for a peer's long-term Ed25519 identity. | `HandshakeFingerprint` (6-hex MITM check) | [`07-architecture.md`](../spec/07-architecture.md) |
| **`PersistentTransportState`** | CBOR-encoded Noise session keys and rekey counters stored envelope-encrypted in `connection_key_material` so connections survive restarts without re-pairing. | In-memory `seen_nonces` (never persisted) | [`ADR-003`](../adr/0003-kms-envelope-encryption-pairing-session-keys.md) |
| **`PeerStatus`** | Executor-only private mTLS presence query on our hardened `ap-relay` (`§7.8`) returning whether a paired `UserClient` fingerprint currently holds an active WebSocket. | Stock relay WS ping/pong (checks only FE ↔ Relay, not peer presence) | [`ADR-007`](../adr/0007-self-hosted-hardened-ap-relay-with-presence.md) |
| **`noise_desync`** | Unrecoverable Noise rekey counter divergence (`c < recv_rekey_counter` or gap `> MAX_REKEY_GAP` 1,024 intervals); transitions connection to `revoked` (`reconnect_required`). | Transient `degraded` (auto-recovers on reconnect) | [`07-architecture.md`](../spec/07-architecture.md) (E-11) |

## Released classical crypto profile

The shared codec pins Agent Access `v0.11.0` to commit
`3b000d15af71be5ddcf8893b099f3a66d386be9d`. Its handshake is
`Noise_NNpsk2_25519_ChaChaPoly_SHA256`; **XChaCha20-Poly1305** is the custom post-handshake
transport, not the handshake cipher. Preserve the release's enum spelling and COSE quirks at
the wire boundary. [Codec verification record](../architecture/protocol-v0-codec.md) explains
the exact profile and the difference between independent vectors and real-client interoperability.
