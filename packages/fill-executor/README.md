# `@salir/gbb-fill-executor`

Functional **local opaque host controller**, with a separately supervised Browser Host mode. The managed receiver owns Agent Access `RemoteClient`, live keys and transient approved items. The controller reserves requests, commits metadata/checkpoint pointers and returns opaque grant state; it has no credential accessor or password-typing API. The previous `FillBackend.fill(request, credential: SecretBytes)` stub is removed. Form input and observation exclusion remain PR-09, and every production profile remains refused.

```mermaid
flowchart LR
  M["Independent trusted supervisor\nSeparate management pipes"] --> A["Key authority process\nIndependent encrypted ledger"]
  M --> B["Browser Host process\nArtifact/owner pin and private Chromium pipe"]
  M --> C["Opaque controller process\nIntent, context, state and outbox"]
  C -->|"Bounded authenticated Unix commands"| B
  C <-->|"Signed sealed capsules, leases and checkpoints"| A
  C --> D["Application SQLite\nDiagnostic metadata only"]
  B -->|"Fixed private command facade"| E["MV3 receiver\nNonexportable recipient and transient items"]
  E <-->|"Pinned authenticated Noise ciphertext"| R["Local Worker/DO relay"]
  R <-->|"Opaque frames"| U["Sample UserClient\nPairing material held outside controller"]
```

One user/connection owns one transport epoch. Trusted management creates independent conversation/agent/browser contexts; ordinary requests use their opaque context reference. Grants and notifications check the full tuple. GRANTED projection also checks the trusted receiver approval/identity/original-expiry witness after the final awaited read and rechecks the deadline immediately before return; application writes cannot create or extend approval. Confirmed cancellation of one context does not rotate another context's transport. Context/grant fences commit before remote teardown; uncertain cancellation reports cleanup pending and fences the whole local connection/stops renewal, preserving possible submission as terminal uncertainty. Receiver readiness requires independently committed checkpoint acknowledgment plus a live lease of at most five seconds. The controller renews every two seconds; receiver monotonic expiry fences controller/authority loss. An application backup cannot recreate authority keys or authorize a pointer by itself.

`src/controller.ts` implements connect/request/status/events/ackEvent/cancel/disconnect and honest health. `fill` remains unavailable, except that an owner-authorized durable `SUBMISSION_UNKNOWN` lookup reports uncertainty without replay. Request reservation stores the actual epoch/context-derived wire UUID before dispatch. A private `host_intent_id` cannot select another context's wire correlation. Final decisions stop polling; transient credentials remain only in the receiver. After controller replacement, owner-bound terminal outbox metadata can be recovered without a live grant; orphaned pending/granted rows are fenced, possible submission remains terminal uncertainty, and another context’s live polling failure cannot strand safe terminal notifications. Duplicate pending requests reuse their handle. Explicit denial blocks automatic same-conversation/origin retry; separate management can authorize one retry for 30 seconds or resume a denial pause, neither of which authorizes credential release itself.

`src/browser-host.ts` verifies worker SHA-256 and restricted manifest before loading Chromium. Management alone obtains the recipient offer and enrolls a replacement worker; ordinary callers cannot select roots, recipients, arbitrary JavaScript or CDP methods. The ordinary socket uses a private-pipe bearer capability plus `host_instance_id`, full owner/epoch checks, 8-KiB streamed command limit and at most 16 pending operations. Normal Chromium commands have a five-second deadline; bootstrap's driver margin surrounds the receiver's five-second connect deadline, with a six-second complete host request budget. These deadlines do not remove uncertain-delivery handling.

Unix permissions and bearer capabilities do not prove peer UID or protect against the same UID/root. The Browser Host retains privileged DevTools power, so this is not cryptographic confidentiality from that host or proof of isolation from Grok Bot agent Shell. Production mTLS/platform attestation, authenticated authority identities, real PSK ingress and fresh human approval remain gates. No synthetic, raw host typing, CLI-stdout or full-vault fallback exists.

## Build and local process contract

```bash
bun run packages/fill-executor/build.ts
packages/fill-executor/dist/gbb-controller --help
```

The standalone binary embeds the canonical immutable migration SQL; it can run from empty scratch without system Bun or source files. Local compilation does not authorize redistribution of the embedded Bun runtime: its full license inventory/distribution policy is a separate release gate.

A trusted supervisor launches `start` or `browser-host` with `--local --state-dir <private-dir> --socket <private-socket>`, supplying inherited read FD 3 and write FD 4. Management uses bounded sequential NDJSON with integer request `id`. The first operation is `configure`; unsupported production environments, existing sockets, unsafe directories and unknown configuration fields fail closed. There is no account-connecting command that silently selects a fixture key.

- Controller configuration: `profile`, `user_id`, `connection_id`, `enrollment_ref`, `artifact_sha256`, public `authority:{socket,configuration}` and opaque `broker:{socket,token,host_instance_id}`. Private configuration contains no PSK or live session key.
- Browser Host configuration: extension/profile paths, artifact SHA, authority ID, fixed user/connection and Chromium path. Only its management pipe supports `prepareEnrollment`.
- Controller management: `openContext`, `authorizeRetry`, `resumeRequests`, `shutdown`. These are trusted-owner/local supervisor operations, never model-facing authorization claims.
- Controller ordinary POST `/command`: bearer capability, exact `{controller_instance_id,command}`. Browser Host uses exact `{host_instance_id,command}`. Only allow-listed metadata operations are accepted.
- Separate compiled `status` and `shutdown` clients take `--local --socket <path>` and receive their access capability through inherited FD 3, not argv/stdout. Readiness stdout contains fixed role metadata; management capabilities go only to FD 4.

The independent [key authority](../key-authority/README.md) has its own management/ledger/root. Application SQLite contains only request, state, audit/outbox and additive `receiver_session` metadata. Disconnect durably revokes locally before remote cleanup; unresolved cleanup remains explicit. Abrupt crashes may leave a Unix socket path: remove it only after independently confirming its owning process is gone; ordinary startup does not replace an existing socket.

## Verification

```bash
bun test packages/fill-executor
bun test packages/fill-executor/test/native-journey.integration.test.ts
bun run format
bun run verify
bun run audit
```

The required native outcome compiles actual authority/controller/Browser Host binaries and runs them as separate processes with empty PATH against actual Chromium and Wrangler/workerd. It proves randomized bootstrap, approve/deny/cancel, real lease expiry after controller crash, independent enrollment and same-Noise recovery, old response rejection, unavailable fill and disconnect. It scans ordinary IPC/logs/application SQLite for sample credentials, raw item identifiers and PSK. Child outcome evidence is distinct from in-process coverage. Deterministic tests exercise grant TTL, checkpoint loss, owner/epoch/replay negatives, denial policy and remote cleanup outage. Browser tests require Chromium and do not silently skip.

No local test establishes real UserClient/vault approval, installed Grok Bot behavior, natural idle suspension, observation-safe input or real site authentication. See the [local profile](../../docs/spec/13-extension-autofill-profile.md#137-functional-local-sealed-profile) and [enrollment decision](../../docs/adr/0020-independent-receiver-enrollment-and-live-leases.md).
