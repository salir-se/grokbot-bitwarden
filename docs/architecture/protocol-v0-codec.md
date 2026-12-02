# Agent Access v0 codec and verification boundary

The shared codec implements the **classical** wire profile at Bitwarden Agent Access tag
`v0.11.0`, commit `3b000d15af71be5ddcf8893b099f3a66d386be9d`. This is an internal Track 1
primitive, also usable for public-key relay authentication. It does not activate a native provider,
prove fresh human approval, implement a relay service, or expose credentials as agent tool results.

## Exact upstream profile

The released source, rather than a newer `main` document, controls the codec:

- The two-message handshake is `Noise_NNpsk2_25519_ChaChaPoly_SHA256`, with 12-byte ChaChaPoly
  nonces. After Noise Split, the upstream custom transport uses **XChaCha20-Poly1305** with random
  24-byte nonces. Calling the handshake XChaChaPoly would produce different handshake keys.
- Serde handshake packets are CBOR maps in declared field order. Message and cipher-suite enums
  serialize as strings; notably the release's classical suite is spelled
  `ClassicalNNpsk2_25519_XChaCha20Poly1035`. That spelling is a wire identifier, not a local rename.
- Rust `Vec<u8>` and fixed byte arrays serialize as CBOR integer arrays. COSE public-key,
  protected-header, payload and signature fields use CBOR **byte strings**. The codec keeps those
  types distinct. Deterministic output means fixed serde declaration order, not sorting map keys
  into a different canonical order. Incoming definite maps can arrive in another order.
- Relay WebSocket messages and application envelopes are JSON. Handshake/transport CBOR is
  base64 inside the four application envelope kinds. Encrypted credential request/response
  plaintext is application JSON; this codec only accepts/returns its bytes through `SecretBytes`.
- The release encodes EdDSA `-8` into both the COSE algorithm and curve fields. Its untagged
  COSE_Sign1 container holds an Ed25519 signature over the **raw 32-byte challenge**, not the COSE
  Sig_structure. This implementation preserves the release's quirks and checks that exact profile;
  it is not a general-purpose standards-compliant COSE signing API. Identity addressing is SHA256
  of the raw 32-byte public key, not of its COSE serialization.
- The source at this tag calls relay crates `ap-proxy-*`. Newer project documentation uses
  `ap-relay`; the name difference does not authorize changing the released wire format.

Primary sources: [handshake](https://github.com/bitwarden/agent-access/blob/3b000d15af71be5ddcf8893b099f3a66d386be9d/crates/ap-noise/src/handshake.rs),
[packet encoding](https://github.com/bitwarden/agent-access/blob/3b000d15af71be5ddcf8893b099f3a66d386be9d/crates/ap-noise/src/packet.rs),
[transport](https://github.com/bitwarden/agent-access/blob/3b000d15af71be5ddcf8893b099f3a66d386be9d/crates/ap-noise/src/transport.rs),
[identity/challenge](https://github.com/bitwarden/agent-access/blob/3b000d15af71be5ddcf8893b099f3a66d386be9d/crates/ap-proxy-protocol/src/auth.rs),
[JSON WebSocket client](https://github.com/bitwarden/agent-access/blob/3b000d15af71be5ddcf8893b099f3a66d386be9d/crates/ap-proxy-client/src/protocol_client.rs).

## Owned state and failure behavior

`NoiseHandshake` consumes two ordered message exchanges and returns `NoiseTransport`. It copies
its PSK and ephemeral key into owned secret buffers, destroys those buffers after Split or
failed authentication, and exposes only redacted object representations. `finish()` is single-use.
The six-hex handshake fingerprint remains available for a future user verification screen; it
must never be treated as evidence of credential approval.

`NoiseTransport.encrypt()` accepts a caller-owned `SecretBytes`; the caller retains responsibility
for zeroizing that input. `decrypt()` and `saveState()` return separately owned `SecretBytes` that
the caller must zeroize. `zeroize()` disables further use of the handshake/transport. Runtime
primitives come from exact MIT-licensed `@noble/ciphers`, `@noble/curves`, and `@noble/hashes`
versions in the lockfile. Explicit buffer wiping reduces lifetime; JavaScript garbage collection
and cryptographic-library temporaries are **not** a proof of process-wide memory erasure. Host
isolation, core-dump restrictions and canary memory tests remain the Fill Executor's obligations.

Packet processing enforces a 65,535-byte encoded-frame ceiling, safe integer counters/timestamps,
16-level CBOR nesting ceiling, exact known shapes, no duplicate keys or trailing CBOR, and no
unknown application message kinds. Flat application envelopes require literal unescaped ASCII
field names and enum/base64/hex values; escaped spellings are refused so a hidden duplicate
discriminator cannot be interpreted differently by peers. Definite CBOR integers, strings, arrays, maps, byte strings,
booleans and null are supported; tags, floating-point, indefinite values and values outside the
safe JS integer range are rejected. Validation errors contain only constant protocol error codes.
A separate outer relay must enforce its own complete JSON WebSocket frame ceiling.

The transport follows the upstream 24-hour age limit, 60-second future tolerance, 24-hour rekey
interval and maximum receive ratchet gap of 1,024. It retains one preceding ratchet key for
out-of-order multi-device replies. Forged packets do not consume a nonce or advance receive keys:
key/replay state changes only after authentication. Send catch-up is also capped at 1,024
intervals to avoid unbounded work on a clock jump. An all-`ff` nonce is reserved for rekeying.
The receiver prunes old authenticated nonce history; callers still enforce connection rate limits.

Upstream persistent state deliberately omits replay history. Restoring it does **not** prevent a
captured ciphertext from decrypting again. The later application transport must accept only
responses belonging to live in-memory pending request IDs, enforce executor fencing, and persist
state through the repository's version checks. Never treat restored crypto state as a live Grant.

## Reproducible verification and honest limits

The checked-in [vectors](../../packages/common/test/fixtures/protocol-v0-vectors.json) are
**independently derived from the pinned source**, not exported by upstream or captured from a
running `aac`. The separate [offline oracle](../../packages/common/test/fixtures/generate-protocol-v0-vectors.ts)
uses system Node/OpenSSL X25519, ChaChaPoly, Ed25519, HMAC and SHA256, plus independently written
HChaCha20 and CBOR code. It imports no production codec or `@noble` code. Synthetic secrets are
public test fixtures, never production vault data. The [provenance manifest](../../packages/common/test/fixtures/protocol-v0-provenance.json)
records the source, generator, vector digests and generating runtime versions.

Runtime and test drivers remain native Bun; CI also executes the pinned released `aac` binary as
a black-box interoperability peer, without installing a Rust toolchain or executing Node. Fixture
regeneration is a separate offline maintainer operation using an already installed system Node
because Bun 1.4.5's `node:crypto` does not provide `chacha20-poly1305`:

```bash
node --experimental-strip-types packages/common/test/fixtures/generate-protocol-v0-vectors.ts
```

After an intentional oracle change, independently review its source against the pinned source,
update the generator/vector digests in the provenance manifest, and run the Bun contract tests.
Changing expected bytes merely to match the production implementation is not validation.

```bash
bun test packages/common/test/protocol.test.ts
bun run format
bun run verify
bun run audit
```

An optional **integration**, rather than unit, test runs when `AAC_BIN` points to a separately
installed `aac` **0.11.0**. It starts an ephemeral localhost fake relay, verifies the CLI's actual
COSE authentication, completes the PSK handshake, and exchanges one synthetic credential over
the encrypted transport. It uses an isolated temporary XDG config directory, enforces an outer
process timeout, discards captured stdout/stderr, and removes local state afterward:

```bash
AAC_BIN=/absolute/path/to/aac bun test packages/common/test/protocol.aac.integration.test.ts
```

When `AAC_BIN` is absent locally, that integration test is **skipped**. The full CI code gate
downloads the official Linux x86-64 release archive, checks the pinned SHA-256
`a05b35bcc2cb9c87bc32c2ffaf83a1e8f29ac32590e609621f92e8b94d86e368` before extracting the
single executable, and requires the actual exchange to pass. The archive digest was verified
against [the v0.11.0 release asset metadata](https://api.github.com/repos/bitwarden/agent-access/releases/tags/v0.11.0).
On 2026-12-02 the local released-binary exchange passed all seven assertions. This qualifies the
codec against a real released RemoteClient through a synthetic relay/responder; it does not
establish real-relay or UserClient browser interoperability. Independent binary signature
verification was not performed. No test here
satisfies the separate fresh-human-approval or SpaceXSI browser-isolation production gates.
